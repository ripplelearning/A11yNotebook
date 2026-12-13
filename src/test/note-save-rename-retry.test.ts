// @vitest-environment node
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVaultService } from '../../electron/vault/service';

// Saving a note replaces the note file by renaming a staging file over
// it, and on Windows that rename can be refused for a moment while
// another process holds the note open (indexer, antivirus, sync
// client). That is how "Apply metadata" intermittently failed with
// "Could not save the note metadata" on the Windows release runner
// while the sidecar metadata write — which already retried — passed.
// Fail the rename a controlled number of times to prove the note save
// retries lock errors instead of failing at once, and still fails
// honestly when the lock never clears.
const fault = vi.hoisted(() => ({ failuresLeft: 0, code: 'EPERM', calls: 0 }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      fault.calls += 1;
      if (fault.failuresLeft > 0) {
        fault.failuresLeft -= 1;
        throw Object.assign(new Error(`mock rename refused (${fault.code})`), { code: fault.code });
      }
      return actual.rename(...args);
    },
  };
});

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});
beforeEach(() => {
  fault.failuresLeft = 0;
  fault.code = 'EPERM';
  fault.calls = 0;
});

async function openServiceWithNote() {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'a11y-note-rename-retry-'));
  folders.push(folder);
  const service = createVaultService(folder);
  await service.initialize();
  await service.createFolder('Seeded');
  await service.createNote('Seeded/Note.md');
  const original = '---\ntags:\n  - research\nauthor: Sam\n---\n# Hello\n\nBody text.\n';
  await service.saveNote('Seeded/Note.md', original);
  fault.calls = 0;
  return { folder, service, original };
}

describe('note saves under a transient file lock', () => {
  it('retries a refused rename once and still saves the note', async () => {
    const { folder, service, original } = await openServiceWithNote();
    const updated = original.replace('research', 'fieldwork').replace('Sam', 'Jo');
    fault.failuresLeft = 1;
    await service.saveNote('Seeded/Note.md', updated, original);
    expect(await readFile(path.join(folder, 'Seeded', 'Note.md'), 'utf8')).toBe(updated);
    // No staging file is left beside the note.
    expect((await readdir(path.join(folder, 'Seeded'))).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('gives up after repeated refusals and leaves the note unchanged', async () => {
    const { folder, service, original } = await openServiceWithNote();
    fault.failuresLeft = 10;
    await expect(service.saveNote('Seeded/Note.md', '# Changed\n', original)).rejects.toMatchObject({
      code: 'EPERM',
    });
    expect(await readFile(path.join(folder, 'Seeded', 'Note.md'), 'utf8')).toBe(original);
    expect((await readdir(path.join(folder, 'Seeded'))).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('does not retry a refusal that is not a lock error', async () => {
    const { service, original } = await openServiceWithNote();
    fault.failuresLeft = 1;
    fault.code = 'ENOENT';
    const callsBefore = fault.calls;
    await expect(service.saveNote('Seeded/Note.md', '# Changed\n', original)).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(fault.calls - callsBefore).toBe(1);
  });
});
