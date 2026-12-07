import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  openGridEntry,
  openNotebook,
  pressShortcut,
  seedLibrary,
  statusLine,
  switchView,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * Area F of the 1.9.35 fix batch: spoken cut/copy/paste confirmations.
 * The December 2026 retest of shipped 1.9.34 reported that JAWS and
 * NVDA never said "Copied [name]", "Cut [name]", or "Pasted [name]"
 * anywhere in the app, although PR #301 claimed the shared announcer
 * covered them. The live region is the observable seam: a screen
 * reader speaks a polite live-region change, so these tests assert the
 * region receives the confirmation after each operation, via the
 * keyboard and via the context menu, for library items and for text in
 * a note editor (which had no announcement at all before this fix).
 */

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
}

async function launchClipboardApp(): Promise<LaunchedApp> {
  const paths = seedLibrary([
    {
      name: 'Research',
      files: [
        { name: 'Idea.md', content: '# Idea\n\nThe idea.\n' },
        { name: 'Report.txt', content: 'The report.\n' },
      ],
    },
    { name: 'Archive', files: [{ name: 'Archived.md', content: '# Archived\n\nOld note.\n' }] },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  // A cut paste moves through relocate(), which shows a native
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

async function openResearch(page: Page) {
  await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Research' }).count());
  await openNotebook(page, 'Research');
}

async function openArchive(page: Page) {
  await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
  await openNotebook(page, 'Archive');
}

test('grid keyboard cut, copy, and paste announce in the live region', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    await openResearch(page);
    await focusCell(page, 'Idea.md');
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied Idea.md. Paste into a notebook to duplicate it.');

    await pressShortcut(page, 'Control+X');
    await expect(statusLine(page)).toContainText('Cut Idea.md. Paste into a notebook to move it.');

    await openArchive(page);
    await focusCell(page, 'Archived.md');
    await pressShortcut(page, 'Control+V');
    // The move itself takes seconds (native confirmation, file move,
    // link repair), and the confirmation only lands once it completes.
    await expect(statusLine(page)).toContainText('Moved Idea.md into Archive.', { timeout: 30000 });
    expect(existsSync(path.join(paths.libraryDir, 'Archive', 'Idea.md'))).toBe(true);
    expect(existsSync(path.join(paths.libraryDir, 'Research', 'Idea.md'))).toBe(false);
  } finally {
    await closeApp(app, paths);
  }
});

test('grid context-menu cut, copy, and paste announce in the live region', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    await openResearch(page);
    const cell = await focusCell(page, 'Idea.md');
    await cell.click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible({ timeout: 5000 });
    await menu.getByRole('menuitem', { name: 'Copy' }).click();
    await expect(statusLine(page)).toContainText('Copied Idea.md. Paste into a notebook to duplicate it.');

    await cell.click({ button: 'right' });
    const reopened = page.getByRole('menu');
    await expect(reopened).toBeVisible({ timeout: 5000 });
    await reopened.getByRole('menuitem', { name: 'Cut' }).click();
    await expect(statusLine(page)).toContainText('Cut Idea.md. Paste into a notebook to move it.');

    await openArchive(page);
    const dest = await focusCell(page, 'Archived.md');
    await dest.click({ button: 'right' });
    const pasteMenu = page.getByRole('menu');
    await expect(pasteMenu).toBeVisible({ timeout: 5000 });
    await pasteMenu.getByRole('menuitem', { name: 'Paste' }).click();
    await expect(statusLine(page)).toContainText('Moved Idea.md into Archive.', { timeout: 30000 });
    expect(existsSync(path.join(paths.libraryDir, 'Archive', 'Idea.md'))).toBe(true);
  } finally {
    await closeApp(app, paths);
  }
});

test('editor text cut, copy, and paste announce in the live region, keyboard and context menu', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    await openResearch(page);
    await openGridEntry(page, 'Idea.md');
    await expect(page.getByRole('heading', { name: 'Idea', level: 1 })).toBeVisible({ timeout: 30000 });
    await pressShortcut(page, 'Control+E');
    const editor = page.getByRole('textbox', { name: 'Markdown source' });
    await expect(editor).toBeVisible({ timeout: 30000 });
    await editor.click();
    await pressShortcut(page, 'Control+A');
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied "# Idea The idea.".');

    await pressShortcut(page, 'Control+X');
    await expect(statusLine(page)).toContainText('Cut "# Idea The idea.".');
    await expect(editor).toHaveValue('');

    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Pasted "# Idea The idea.".');
    await expect(editor).toHaveValue('# Idea\n\nThe idea.\n');

    // Context menu: copy names the selected words, paste names the pasted words.
    await pressShortcut(page, 'Control+A');
    await editor.click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible({ timeout: 5000 });
    await menu.getByRole('menuitem', { name: 'Copy' }).click();
    await expect(statusLine(page)).toContainText('Copied "# Idea The idea.".');

    await editor.press('End');
    await editor.click({ button: 'right' });
    const pasteMenu = page.getByRole('menu');
    await expect(pasteMenu).toBeVisible({ timeout: 5000 });
    await pasteMenu.getByRole('menuitem', { name: 'Paste' }).click();
    await expect(statusLine(page)).toContainText('Pasted "# Idea The idea.".');
  } finally {
    await closeApp(app, paths);
  }
});
