import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { existsSync, mkdtempSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  closeApp,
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
