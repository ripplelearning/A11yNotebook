import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  closeApp,
  copyFileToClipboard,
  dismissTutorial,
  launchApp,
  openNotebook,
  pressShortcut,
  seedLibrary,
  statusLine,
  switchView,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * Area I of the 1.9.28 fix batch: cut, copy, and paste for everything in
 * Notes and Files as well as entire notebooks, via the context menu and
 * Ctrl+X / Ctrl+C / Ctrl+V — the same clipboard model as the Organize
 * Library dialog (cut moves on paste, copy duplicates under a
 * non-clashing name, protected items block a move), applied immediately
 * instead of staged.
 */

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
}

async function launchClipboardApp(options?: { trashable?: boolean }): Promise<LaunchedApp> {
  // Undoing a copy paste deletes the duplicate to the Recycle Bin, and
  // trashing refuses some mounts (a tmpfs /tmp): a test that undoes a
  // copy seeds under the home directory, where trashing works, instead
  // of the temp dir — the same technique templates-save-as-template
  // uses for its discard test.
  const baseDir = options?.trashable ? mkdtempSync(path.join(homedir(), 'a11y-e2e-clipboard-')) : undefined;
  const paths = seedLibrary([
    {
      name: 'Research',
      files: [
        { name: 'Idea.md', content: '# Idea\n\nThe idea.\n' },
        { name: 'Report.txt', content: 'The report.\n' },
      ],
    },
    { name: 'Archive', files: [{ name: 'Archived.md', content: '# Archived\n\nOld note.\n' }] },
  ], baseDir);
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  // Every vault:move goes through relocate(), which shows a native
  // confirmation dialog (dialog.showMessageBox) that Playwright cannot
  // click and that blocks the IPC handler until answered. Stub it to
  // auto-confirm ("Move and repair links", response 0) — the same
  // technique nesting-verify.spec.ts uses.
  await app.evaluate(({ dialog }) => {
    (dialog as unknown as { showMessageBox: unknown }).showMessageBox = async () => ({
      response: 0,
      checkboxChecked: false,
    });
  });
  return { app, page, paths };
}

async function focusCell(page: Page, name: string) {
  const cell = page.getByRole('gridcell', { name, exact: true });
  await expect(cell).toBeVisible({ timeout: 30000 });
  await cell.click();
  await expect(cell).toBeFocused();
  return cell;
}

test('cutting a note and pasting it into another notebook moves it on disk', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Research' }).count());
    await openNotebook(page, 'Research');
    await focusCell(page, 'Idea.md');
    await pressShortcut(page, 'Control+X');
    await expect(statusLine(page)).toContainText('Cut Idea.md. Paste into a notebook to move it.');

    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await openNotebook(page, 'Archive');
    await focusCell(page, 'Archived.md');
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Moved Idea.md into Archive.');

    expect(existsSync(path.join(paths.libraryDir, 'Archive', 'Idea.md'))).toBe(true);
    expect(existsSync(path.join(paths.libraryDir, 'Research', 'Idea.md'))).toBe(false);
    await expect(page.getByRole('gridcell', { name: 'Idea.md', exact: true })).toBeVisible({ timeout: 10000 });
  } finally {
    await closeApp(app, paths);
  }
});

test('copying a note and pasting it duplicates it under a name that does not clash', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Research' }).count());
    await openNotebook(page, 'Research');
    await focusCell(page, 'Idea.md');
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied Idea.md. Paste into a notebook to duplicate it.');

    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await openNotebook(page, 'Archive');
    await focusCell(page, 'Archived.md');
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Copied Idea.md as Idea copy.md into Archive.');

    expect(existsSync(path.join(paths.libraryDir, 'Research', 'Idea.md'))).toBe(true);
    expect(existsSync(path.join(paths.libraryDir, 'Archive', 'Idea copy.md'))).toBe(true);
    await expect(page.getByRole('gridcell', { name: 'Idea copy.md', exact: true })).toBeVisible({
      timeout: 10000,
    });
  } finally {
    await closeApp(app, paths);
  }
});

test('the context menu offers Cut, Copy, and Paste, with Paste unavailable until something is cut', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Research' }).count());
    await openNotebook(page, 'Research');
    const cell = await focusCell(page, 'Idea.md');
    await cell.click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible({ timeout: 5000 });
    expect(await menu.getAttribute('aria-label')).toBe('Actions for Idea.md');
    await expect(menu.getByRole('menuitem', { name: 'Cut' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Paste' })).toHaveAttribute('aria-disabled', 'true');
    await menu.getByRole('menuitem', { name: 'Cut' }).click();
    await expect(statusLine(page)).toContainText('Cut Idea.md. Paste into a notebook to move it.');

    await cell.click({ button: 'right' });
    const reopened = page.getByRole('menu');
    await expect(reopened).toBeVisible({ timeout: 5000 });
    await expect(reopened.getByRole('menuitem', { name: 'Paste' })).toHaveAttribute('aria-disabled', 'false');
    await reopened.getByRole('menuitem', { name: 'Paste' }).click();
    // Pasting back into the notebook the note already sits in is a no-op.
    await expect(statusLine(page)).toContainText('Already in Research.');
  } finally {
    await closeApp(app, paths);
  }
});

test('cutting a whole notebook and pasting it into another notebook moves the notebook on disk', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Research' }).count());
    await focusCell(page, 'Research');
    await pressShortcut(page, 'Control+X');
    await expect(statusLine(page)).toContainText('Cut Research. Paste into a notebook to move it.');

    await focusCell(page, 'Archive');
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Moved Research into Archive.');

    expect(existsSync(path.join(paths.libraryDir, 'Archive', 'Research', 'Idea.md'))).toBe(true);
    expect(existsSync(path.join(paths.libraryDir, 'Research'))).toBe(false);
  } finally {
    await closeApp(app, paths);
  }
});

test('pasting with an empty clipboard says nothing to paste', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Research' }).count());
    await openNotebook(page, 'Research');
    await focusCell(page, 'Idea.md');
    // The grid now lets Ctrl+V through to the panel paste handler when
    // the entry clipboard is empty, so the answer depends on the system
    // clipboard: clear it right before pasting, or a file left there by
    // a test in another worker would paste instead of saying nothing.
    await app.evaluate(({ clipboard }) => clipboard.clear());
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Nothing to paste. Cut or copy an item first.');
  } finally {
    await closeApp(app, paths);
  }
});

test('Ctrl+Z after a cut paste moves the note back', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Research' }).count());
    await openNotebook(page, 'Research');
    await focusCell(page, 'Idea.md');
    await pressShortcut(page, 'Control+X');
    await expect(statusLine(page)).toContainText('Cut Idea.md. Paste into a notebook to move it.');

    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await openNotebook(page, 'Archive');
    await focusCell(page, 'Archived.md');
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Moved Idea.md into Archive.');
    expect(existsSync(path.join(paths.libraryDir, 'Archive', 'Idea.md'))).toBe(true);

    // Focus is on the pasted row in the grid: Ctrl+Z reverses the move.
    await pressShortcut(page, 'Control+Z');
    await expect(statusLine(page)).toContainText('Moved Idea.md back to Research.', { timeout: 30000 });
    expect(existsSync(path.join(paths.libraryDir, 'Research', 'Idea.md'))).toBe(true);
    expect(existsSync(path.join(paths.libraryDir, 'Archive', 'Idea.md'))).toBe(false);
  } finally {
    await closeApp(app, paths);
  }
});

test('Ctrl+Z after a copy paste removes the duplicate', async () => {
  const { app, page, paths } = await launchClipboardApp({ trashable: true });
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Research' }).count());
    await openNotebook(page, 'Research');
    await focusCell(page, 'Idea.md');
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied Idea.md. Paste into a notebook to duplicate it.');

    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await openNotebook(page, 'Archive');
    await focusCell(page, 'Archived.md');
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Copied Idea.md as Idea copy.md into Archive.');
    expect(existsSync(path.join(paths.libraryDir, 'Archive', 'Idea copy.md'))).toBe(true);

    // Focus is on the pasted row in the grid: Ctrl+Z removes the duplicate.
    await pressShortcut(page, 'Control+Z');
    await expect(statusLine(page)).toContainText('Undid the paste: removed the copy of Idea.md.', {
      timeout: 30000,
    });
    expect(existsSync(path.join(paths.libraryDir, 'Archive', 'Idea copy.md'))).toBe(false);
    expect(existsSync(path.join(paths.libraryDir, 'Research', 'Idea.md'))).toBe(true);
  } finally {
    await closeApp(app, paths);
  }
});

/**
 * Read the system clipboard back through the main process and return the
 * file payload the app wrote there, or undefined when the clipboard
 * carries no file payload yet. The platform format is text/uri-list on
 * Windows and Linux and NSFilenamesPboardType on macOS; the read side
 * surfaces raw platform formats under the osclipboard form, so the match
 * is on the format name inside the type string rather than on the exact
 * type. A FileNameW buffer is never written any more — Chromium parses
 * one as a bare filename list — but a raw one is still decoded as
 * UTF-16LE if it ever appears; the plist and uri-list are UTF-8 text.
 */
async function readSystemClipboardFiles(app: ElectronApplication): Promise<string | undefined> {
  const formats = await app.evaluate(async ({ clipboard }) => {
    const found: Record<string, string> = {};
    const items = await clipboard.read();
    for (const item of items) {
      for (const type of item.types) {
        const blob = await item.getType(type);
        if (!blob) continue;
        const buffer = Buffer.from(await blob.arrayBuffer());
        found[type] = type.includes('FileNameW') ? buffer.toString('utf16le') : buffer.toString('utf8');
      }
    }
    return found;
  });
  const wanted =
    process.platform === 'win32'
      ? 'text/uri-list'
      : process.platform === 'darwin'
        ? 'NSFilenamesPboardType'
        : 'text/uri-list';
  // Chromium normalizes file clipboard data to text/uri-list when it is
  // read back through the async Clipboard API, so on macOS the raw
  // format name never appears in the read-back types even though the
  // write put the plist on the clipboard. Fall back to the normalized
  // form; the content check below still proves the payload carries the
  // copied file's path. The exact raw bytes are covered by the unit
  // tests instead.
  const entry =
    Object.entries(formats).find(([type]) => type.includes(wanted)) ??
    Object.entries(formats).find(([type]) => type.includes('text/uri-list'));
  return entry?.[1];
}

test('copying and cutting a note places the file on the system clipboard', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Research' }).count());
    await openNotebook(page, 'Research');
    await focusCell(page, 'Idea.md');
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied Idea.md. Paste into a notebook to duplicate it.');
    // The copy writes the system clipboard through a fire-and-forget
    // IPC call, so the payload lands after the announcement: poll until
    // it is there instead of reading once and racing the write.
    await expect
      .poll(async () => (await readSystemClipboardFiles(app)) ?? '', { timeout: 30000 })
      .toContain('Idea.md');
    const copied = (await readSystemClipboardFiles(app)) ?? '';
    expect(copied).toContain('Research');
    expect(copied).toContain('Idea.md');

    await focusCell(page, 'Report.txt');
    await pressShortcut(page, 'Control+X');
    await expect(statusLine(page)).toContainText('Cut Report.txt. Paste into a notebook to move it.');
    await expect
      .poll(async () => (await readSystemClipboardFiles(app)) ?? '', { timeout: 30000 })
      .toContain('Report.txt');
    const cut = (await readSystemClipboardFiles(app)) ?? '';
    expect(cut).toContain('Research');
    expect(cut).toContain('Report.txt');
    expect(cut).not.toContain('Idea.md');
  } finally {
    await closeApp(app, paths);
  }
});

test('pasting a file copied in the file manager from grid focus imports it', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    const fixtureDir = path.join(paths.baseDir, 'fixtures');
    mkdirSync(fixtureDir, { recursive: true });
    const fixturePath = path.join(fixtureDir, 'Outside.txt');
    writeFileSync(fixturePath, 'Quarterly report contents.\n', 'utf8');
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Research' }).count());
    await openNotebook(page, 'Research');
    await copyFileToClipboard(app, fixturePath);
    // Focus is on a grid row, not the panel: the grid used to swallow
    // Ctrl+V with an empty entry clipboard, so the file never reached
    // the panel paste handler.
    await focusCell(page, 'Idea.md');
    await pressShortcut(page, 'Control+V');
    const dialog = page.getByRole('dialog', { name: 'Import file' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /Make a copy/ })).toBeChecked();
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('Outside.txt');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByRole('gridcell', { name: 'Outside.txt' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Pasted Outside.txt into Research.');
  } finally {
    await closeApp(app, paths);
  }
});
