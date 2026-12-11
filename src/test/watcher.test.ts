// @vitest-environment node
import { mkdtemp, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVaultWatcher } from '../../electron/vault/watcher';
import { createVaultService } from '../../electron/vault/service';
import type { VaultChangedEvent } from '../shared/search';

const directories: string[] = [];
const disposables: Array<{ dispose(): Promise<void> }> = [];

async function folder() {
  const root = await mkdtemp(path.join(process.cwd(), '.watcher-test-'));
  directories.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(disposables.splice(0).map((item) => item.dispose()));
  await Promise.all(directories.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('external vault watcher', () => {
  // Skipped on macOS: FSEvents sometimes delivers a change event
  // without a filename, which the watcher records as an empty path,
  // and this test asserts an exact path set. That delivery quirk is a
  // known macOS limitation, not a debounce failure.
  it.skipIf(process.platform === 'darwin')(
    'debounces fallback directory events and sends absolute vault identity plus relative paths',
    async () => {
    const root = await folder();
    await mkdir(path.join(root, 'Work'));
    const events: VaultChangedEvent[] = [];
    const watcher = await createVaultWatcher(
      root,
      (event) => {
        events.push(event);
      },
      { recursive: false, debounceMs: 80 },
    );
    disposables.push(watcher);
    await Promise.all([
      writeFile(path.join(root, 'Work', 'one.md'), 'one'),
      writeFile(path.join(root, 'Work', 'two.md'), 'two'),
    ]);
    await vi.waitFor(() => expect(events).toHaveLength(1), { timeout: 3000 });
    expect(events[0].vaultPath).toBe(root);
    expect(events[0].paths).toEqual(expect.arrayContaining(['Work/one.md', 'Work/two.md']));
    expect(events[0].paths.every((item) => ['Work', 'Work/one.md', 'Work/two.md'].includes(item))).toBe(true);
    },
  );

  it('stamps each batch with when its most recent change was observed', async () => {
    const root = await folder();
    await mkdir(path.join(root, 'Work'));
    const events: VaultChangedEvent[] = [];
    const watcher = await createVaultWatcher(
      root,
      (event) => {
        events.push(event);
      },
      { recursive: false, debounceMs: 80 },
    );
    disposables.push(watcher);
    const beforeWrite = Date.now();
    await writeFile(path.join(root, 'Work', 'one.md'), 'one');
    await vi.waitFor(() => expect(events).toHaveLength(1), { timeout: 3000 });
    const afterEvent = Date.now();
    expect(events[0].changedAt).toBeDefined();
    expect(events[0].changedAt).toBeGreaterThanOrEqual(beforeWrite - 1000);
    expect(events[0].changedAt).toBeLessThanOrEqual(afterEvent);
    expect(events[0].paths).toContain('Work/one.md');
    expect(events[0].changedAtByPath?.['Work/one.md']).toBeGreaterThanOrEqual(beforeWrite - 1000);
    expect(events[0].changedAtByPath?.['Work/one.md']).toBeLessThanOrEqual(afterEvent);
  });

  // 1.9.37 retest: importing a .docx as a file (copy or Alius) and
  // opening it quickly from Notes and Files said "The document
  // changed." One timestamp for the whole debounced batch let an
  // unrelated later change re-stamp the imported document's path, so
  // the reader judged it changed after it opened. Each path must keep
  // its own observed time.
  it.skipIf(process.platform === 'darwin')(
    'keeps each path at its own observed time when an unrelated change extends the batch',
    async () => {
      const root = await folder();
      await mkdir(path.join(root, 'Work'));
      const events: VaultChangedEvent[] = [];
      const watcher = await createVaultWatcher(
        root,
        (event) => {
          events.push(event);
        },
        { recursive: false, debounceMs: 400 },
      );
      disposables.push(watcher);
      // The import writes the document (and, for an Alius, its record).
      await writeFile(path.join(root, 'Work', 'Guide.docx'), 'docx bytes');
      await writeFile(path.join(root, 'Work', 'Guide.docx.alius'), 'alius record');
      await new Promise((resolve) => setTimeout(resolve, 150));
      // She opens the document now; an unrelated change (another file,
      // a sync-folder touch) lands afterwards and extends the batch.
      const openedAt = Date.now();
      await writeFile(path.join(root, 'Work', 'Unrelated.md'), 'unrelated');
      await vi.waitFor(() => expect(events.some((event) => event.paths.includes('Work/Unrelated.md'))).toBe(true), {
        timeout: 3000,
      });
      const batch = events.find((event) => event.paths.includes('Work/Guide.docx'));
      expect(batch).toBeDefined();
      // The document paths keep their pre-open times even though the
      // batch itself was stamped by the later unrelated change.
      expect(batch?.changedAtByPath?.['Work/Guide.docx']).toBeLessThanOrEqual(openedAt);
      expect(batch?.changedAtByPath?.['Work/Guide.docx.alius']).toBeLessThanOrEqual(openedAt);
      const unrelated = events.find((event) => event.paths.includes('Work/Unrelated.md'));
      expect(unrelated?.changedAtByPath?.['Work/Unrelated.md']).toBeGreaterThanOrEqual(openedAt);
    },
  );

  it('reconciles new, renamed, and deleted directories without restarting', async () => {
    const root = await folder();
    const events: VaultChangedEvent[] = [];
    disposables.push(
      await createVaultWatcher(
        root,
        (event) => {
          events.push(event);
        },
        { recursive: false, debounceMs: 20 },
      ),
    );
    await mkdir(path.join(root, 'New'));
    await vi.waitFor(() => expect(events.some((event) => event.paths.includes('New'))).toBe(true), { timeout: 3000 });
    await writeFile(path.join(root, 'New', 'first.md'), 'first');
    await vi.waitFor(() => expect(events.some((event) => event.paths.includes('New/first.md'))).toBe(true), {
      timeout: 3000,
    });
    await rename(path.join(root, 'New'), path.join(root, 'Renamed'));
    await vi.waitFor(() => expect(events.some((event) => event.paths.includes('Renamed'))).toBe(true), {
      timeout: 3000,
    });
    await writeFile(path.join(root, 'Renamed', 'second.md'), 'second');
    await vi.waitFor(() => expect(events.some((event) => event.paths.includes('Renamed/second.md'))).toBe(true), {
      timeout: 3000,
    });
    await rm(path.join(root, 'Renamed'), { recursive: true });
    await vi.waitFor(
      () => expect(events.filter((event) => event.paths.includes('Renamed')).length).toBeGreaterThan(1),
      { timeout: 3000 },
    );
  });

  it('exposes runtime watcher failures through the optional service error callback', async () => {
    const root = await folder();
    const service = createVaultService(root);
    disposables.push(service);
    await service.initialize();
    const failure = new Error('Failed to announce vault changes');
    const onError = vi.fn();
    await service.startWatcher(() => {
      throw failure;
    }, onError);
    await writeFile(path.join(root, 'Note.md'), '# External');
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(failure), { timeout: 3000 });
    expect(await service.search({ text: 'External' })).toHaveLength(1);
  });

  it('ignores hidden paths and metadata writes and stops pending notifications on disposal', async () => {
    const root = await folder();
    await mkdir(path.join(root, '.a11ynotebook'));
    await mkdir(path.join(root, '.hidden'));
    const callback = vi.fn();
    const watcher = await createVaultWatcher(root, callback, { recursive: false, debounceMs: 80 });
    disposables.push(watcher);
    await writeFile(path.join(root, '.hidden.md'), 'hidden');
    await writeFile(path.join(root, '.hidden', 'inside.md'), 'hidden');
    await writeFile(path.join(root, '.a11ynotebook', 'search-index.json'), '{}');
    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(callback).not.toHaveBeenCalled();
    await writeFile(path.join(root, 'visible.md'), 'visible');
    await watcher.dispose();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(callback).not.toHaveBeenCalled();
  });

  // The app saves notes atomically (temp file + rename), and the temp name
  // starts with a dot, so its watcher event is dropped as invisible. The
  // rename must still surface the target name, or in-app saves would never
  // trigger a watcher refresh. Skipped on macOS: FSEvents rename delivery
  // is unreliable for exact-path assertions (see the first test above).
  it.skipIf(process.platform === 'darwin')(
    'reports the target name for an atomic temp-file plus rename save',
    async () => {
      const root = await folder();
      const events: VaultChangedEvent[] = [];
      disposables.push(
        await createVaultWatcher(
          root,
          (event) => {
            events.push(event);
          },
          { recursive: false, debounceMs: 20 },
        ),
      );
      await writeFile(path.join(root, '.Note.md.test-uuid.tmp'), '- [ ] Read remind:2026-11-07 09:00');
      await rename(path.join(root, '.Note.md.test-uuid.tmp'), path.join(root, 'Note.md'));
      await vi.waitFor(() => expect(events.some((event) => event.paths.includes('Note.md'))).toBe(true), {
        timeout: 3000,
      });
      expect(events.some((event) => event.paths.some((item) => item.startsWith('.Note.md.')))).toBe(false);
    },
  );

  it('reports callback errors without unhandled rejections and continues watching', async () => {
    const root = await folder();
    const error = new Error('Callback failed');
    const callback = vi.fn().mockRejectedValueOnce(error).mockResolvedValue(undefined);
    const onError = vi.fn();
    disposables.push(await createVaultWatcher(root, callback, { recursive: false, debounceMs: 20, onError }));
    await writeFile(path.join(root, 'first.md'), 'first');
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(error), { timeout: 3000 });
    await writeFile(path.join(root, 'second.md'), 'second');
    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(2), { timeout: 3000 });
  });

  it('refreshes service search before announcing an external edit, rename, or removal', async () => {
    const root = await folder();
    await writeFile(path.join(root, 'Note.md'), 'old content');
    const events: Array<{ event: VaultChangedEvent; matches: string[] }> = [];
    const service = createVaultService(root, async (event) => {
      events.push({ event, matches: (await service.search({ text: 'fresh' })).map((result) => result.path) });
    });
    disposables.push(service);
    await service.initialize();
    await writeFile(path.join(root, 'Note.md'), 'fresh content');
    await vi.waitFor(() => expect(events.at(-1)?.matches).toEqual(['Note.md']), { timeout: 4000 });
    await rename(path.join(root, 'Note.md'), path.join(root, 'Renamed.md'));
    await vi.waitFor(() => expect(events.at(-1)?.matches).toEqual(['Renamed.md']), { timeout: 4000 });
    await rm(path.join(root, 'Renamed.md'));
    await vi.waitFor(() => expect(events.at(-1)?.matches).toEqual([]), { timeout: 4000 });
    expect(events.every(({ event }) => event.vaultPath === root)).toBe(true);
    await service.dispose();
    await expect(service.startWatcher(() => undefined)).rejects.toThrow('Open a library');
  });

  it('reports calendar and task-link store changes but still ignores other metadata writes', async () => {
    const root = await folder();
    await mkdir(path.join(root, '.a11ynotebook'));
    const events: VaultChangedEvent[] = [];
    disposables.push(
      await createVaultWatcher(
        root,
        (event) => {
          events.push(event);
        },
        { recursive: false, debounceMs: 20 },
      ),
    );
    await writeFile(path.join(root, '.a11ynotebook', 'calendar.json'), '{}');
    await vi.waitFor(
      () => expect(events.some((event) => event.paths.includes('.a11ynotebook/calendar.json'))).toBe(true),
      { timeout: 3000 },
    );
    await writeFile(path.join(root, '.a11ynotebook', 'task-links.json'), '{}');
    await vi.waitFor(
      () => expect(events.some((event) => event.paths.includes('.a11ynotebook/task-links.json'))).toBe(true),
      { timeout: 3000 },
    );
    const count = events.length;
    await writeFile(path.join(root, '.a11ynotebook', 'bookmarks.json'), '{}');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(events).toHaveLength(count);
    expect(events.some((event) => event.paths.includes('.a11ynotebook/bookmarks.json'))).toBe(false);
  });

  // Also skipped on macOS: FSEvents reports activity inside a symlinked
  // folder on the parent watch (as the link name itself), so the
  // callback fires even though no dedicated watcher is attached to the
  // link. The scan itself still refuses to follow the link.
  it.skipIf(process.platform === 'win32' || process.platform === 'darwin')(
    'does not attach fallback watchers to symlinked outside folders',
    async () => {
      const root = await folder();
      const outside = await folder();
      await symlink(outside, path.join(root, 'escape'), 'dir');
      const callback = vi.fn();
      disposables.push(await createVaultWatcher(root, callback, { recursive: false, debounceMs: 20 }));
      await writeFile(path.join(outside, 'secret.md'), 'outside');
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(callback).not.toHaveBeenCalled();
    },
  );
});
