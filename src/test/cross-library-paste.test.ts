import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createVaultService } from '../../electron/vault/service';

/**
 * Area E of the 1.9.31 fix batch: cut/copy/paste across libraries.
 * The 1.9.30 retest found (a) a note could not be copied into a folder in
 * another library (on another drive), and (c) cutting a notebook and
 * pasting it into a different library failed with "The cut or copied item
 * is no longer in the library." The clipboard holds a reference into the
 * source library, so the transfer has to read from the source library's
 * folder and write into the open one — moving the files across library
 * folders, copy-then-delete for a cut so it works across drives too
 * (rename cannot cross devices).
 */

describe('cross-library paste', () => {
  let sourceDir = '';
  let destinationDir = '';
  let source: ReturnType<typeof createVaultService>;
  let destination: ReturnType<typeof createVaultService>;

  beforeEach(async () => {
    sourceDir = await mkdtemp(path.join(os.tmpdir(), 'a11y-cross-source-'));
    destinationDir = await mkdtemp(path.join(os.tmpdir(), 'a11y-cross-destination-'));
    source = createVaultService(sourceDir);
    destination = createVaultService(destinationDir);
    await source.initialize();
    await destination.initialize();
    await source.createFolder('Research');
    await source.createNote('Research/Idea.md', '# Idea\n\nThe idea.\n');
    await source.createFolder('Archive');
    await source.createNote('Archive/Archived.md', '# Archived\n\nOld note.\n');
    await destination.createFolder('Target');
    await destination.createNote('Target/Kept.md', '# Kept\n\nKept note.\n');
  });

  afterEach(async () => {
    await source?.dispose();
    await destination?.dispose();
    await rm(sourceDir, { recursive: true, force: true });
    await rm(destinationDir, { recursive: true, force: true });
  });

  it('copies a note from another library, leaving the original in place', async () => {
    const updated = await destination.pasteEntryFromLibrary(
      sourceDir,
      'Research/Idea.md',
      'Target/Idea copy.md',
      'copy',
    );
    expect(existsSync(path.join(destinationDir, 'Target', 'Idea copy.md'))).toBe(true);
    expect(await readNote(destinationDir, 'Target/Idea copy.md')).toBe('# Idea\n\nThe idea.\n');
    expect(existsSync(path.join(sourceDir, 'Research', 'Idea.md'))).toBe(true);
    const target = updated.entries.find((entry) => entry.path === 'Target');
    expect(target?.children?.some((entry) => entry.path === 'Target/Idea copy.md')).toBe(true);
  });

  it('cuts a whole notebook into another library, moving it across library folders', async () => {
    const updated = await destination.pasteEntryFromLibrary(sourceDir, 'Archive', 'Target/Archive', 'cut');
    expect(existsSync(path.join(destinationDir, 'Target', 'Archive', 'Archived.md'))).toBe(true);
    expect(existsSync(path.join(sourceDir, 'Archive'))).toBe(false);
    const target = updated.entries.find((entry) => entry.path === 'Target');
    expect(target?.children?.some((entry) => entry.path === 'Target/Archive')).toBe(true);
    // The source library's own view no longer lists the moved notebook.
    expect((await source.getVault()).entries.some((entry) => entry.path === 'Archive')).toBe(false);
  });

  it('drops the moved note from the source library bookmarks when cutting across libraries', async () => {
    await source.addBookmark('Research/Idea.md', { kind: 'heading', text: 'Idea', occurrence: 1 });
    expect(await source.getBookmarks()).toHaveLength(1);
    await destination.pasteEntryFromLibrary(sourceDir, 'Research/Idea.md', 'Target/Idea.md', 'cut');
    expect(await source.getBookmarks()).toHaveLength(0);
  });

  it('refuses a paste when the source item is gone from its library', async () => {
    await expect(
      destination.pasteEntryFromLibrary(sourceDir, 'Research/Missing.md', 'Target/Missing.md', 'copy'),
    ).rejects.toThrow('The cut or copied item is no longer in the library.');
    expect(existsSync(path.join(destinationDir, 'Target', 'Missing.md'))).toBe(false);
  });

  it('refuses to copy a whole-library-encrypted file into another library', async () => {
    // A whole-library container decrypts only with its own library's
    // key, so its bytes would be unreadable in the destination library.
    await writeFile(path.join(sourceDir, 'Research', 'Locked.bin'), Buffer.from('A11YLIB1container-bytes'));
    await expect(
      destination.pasteEntryFromLibrary(sourceDir, 'Research/Locked.bin', 'Target/Locked.bin', 'copy'),
    ).rejects.toThrow('encrypted');
    expect(existsSync(path.join(destinationDir, 'Target', 'Locked.bin'))).toBe(false);
  });

  async function readNote(libraryDir: string, relative: string): Promise<string> {
    const { readFile } = await import('node:fs/promises');
    return readFile(path.join(libraryDir, ...relative.split('/')), 'utf8');
  }
});
