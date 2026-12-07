import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { existsSync } from 'node:fs';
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
 * Area E of the 1.9.34 fix batch: the 1.9.33 retest found that copying
 * one notebook into another worked, but arrowing through the pasted-into
 * notebook's grid moved into the pasted notebook with no way back to
 * the root. Tristen's design: the pasted notebook becomes a sub-folder
 * of the root notebook with Type "Sub-section"; arrowing through the
 * root grid lists the root items plus the sub-section and never
 * auto-enters it; Enter opens the sub-section; Alt+LeftArrow closes it
 * and returns focus to the root grid with the sub-section focused.
 *
 * On disk nothing changes: a pasted notebook was already a nested
 * notebook folder (kind "notebook"), so notebooks pasted by 1.9.33
 * already have the shape this navigation expects — no migration.
 */

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
}

async function launchSubSectionApp(): Promise<LaunchedApp> {
  const paths = seedLibrary([
    {
      name: 'Research',
      files: [{ name: 'Idea.md', content: '# Idea\n\nThe idea.\n' }],
    },
    { name: 'Archive', files: [{ name: 'Archived.md', content: '# Archived\n\nOld note.\n' }] },
    { name: 'Target', files: [{ name: 'Kept.md', content: '# Kept\n\nKept note.\n' }] },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  // A cut is a move, and every in-library move goes through relocate(),
  // which shows a native confirmation dialog (dialog.showMessageBox)
  // that Playwright cannot click and that blocks the IPC handler until
  // answered. Stub it to auto-confirm ("Move and repair links",
  // response 0) — the same technique cut-copy-paste-locations.spec.ts
  // uses.
  await app.evaluate(({ dialog }) => {
    (dialog as unknown as { showMessageBox: unknown }).showMessageBox = async () => ({
      response: 0,
      checkboxChecked: false,
    });
  });
  return { app, page, paths };
}

async function launchSubSectionFocusApp(): Promise<LaunchedApp> {
  // Like launchSubSectionApp, but the sub-section is NOT the first row
  // of the root grid — "A note.md" sorts before "Archive copy" — and
  // the sub-section holds two notes, so landing on the last row is
  // distinguishable from landing on the first. The 1.9.34 retest found
  // that Enter on a sub-section landed focus at the bottom of the
  // grid; this seed reproduces that shape.
  const paths = seedLibrary([
    {
      name: 'Research',
      files: [{ name: 'A note.md', content: '# A note\n\nThe note.\n' }],
    },
    {
      name: 'Archive',
      files: [
        { name: 'Archived.md', content: '# Archived\n\nOld note.\n' },
        { name: 'Zebra.md', content: '# Zebra\n\nLast note.\n' },
      ],
    },
    { name: 'Target', files: [{ name: 'Kept.md', content: '# Kept\n\nKept note.\n' }] },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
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

/** Paste the clipboard into the open notebook with no row focused. */
async function pasteIntoOpenNotebook(page: Page) {
  const header = page.getByRole('columnheader', { name: 'Name' });
  await expect(header).toBeVisible({ timeout: 30000 });
  await header.click();
  await pressShortcut(page, 'Control+V');
}

function subSectionRow(page: Page, name: string) {
  return page.getByRole('row', { name: new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+Sub-section`) });
}

async function expectRootGrid(page: Page, notebookPath: string) {
  await expect(page.getByText(`Items in ${notebookPath}`, { exact: true })).toBeVisible({ timeout: 30000 });
}

test('arrowing through the root grid never auto-enters a pasted sub-section; Enter opens it, Alt+LeftArrow closes it', async () => {
  const { app, page, paths } = await launchSubSectionApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await focusCell(page, 'Archive');
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied Archive. Paste into a notebook to duplicate it.');

    await openNotebook(page, 'Research');
    await pasteIntoOpenNotebook(page);
    await expect(statusLine(page)).toContainText('Copied Archive as Archive copy into Research.');
    expect(existsSync(path.join(paths.libraryDir, 'Research', 'Archive copy', 'Archived.md'))).toBe(true);

    // The pasted notebook is a sub-folder of Research with Type
    // "Sub-section"; its notes are not listed in the root grid.
    await expect(subSectionRow(page, 'Archive copy')).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('gridcell', { name: 'Idea.md', exact: true })).toBeVisible();
    await expect(page.getByRole('gridcell', { name: 'Archived.md', exact: true })).toHaveCount(0);

    // Arrowing onto the sub-section and back must stay in the root
    // grid: this was the trap — focus-select used to enter it.
    await focusCell(page, 'Archive copy');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('gridcell', { name: 'Idea.md', exact: true })).toBeFocused();
    await expectRootGrid(page, 'Research');
    await expect(page.getByRole('gridcell', { name: 'Archived.md', exact: true })).toHaveCount(0);
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('gridcell', { name: 'Archive copy', exact: true })).toBeFocused();
    await expectRootGrid(page, 'Research');

    // Enter opens the sub-section in the grid.
    await page.keyboard.press('Enter');
    await expectRootGrid(page, 'Research/Archive copy');
    await expect(page.getByRole('gridcell', { name: 'Archived.md', exact: true })).toBeVisible();
    await expect(page.getByRole('gridcell', { name: 'Idea.md', exact: true })).toHaveCount(0);

    // Alt+LeftArrow closes it and returns focus to the root grid with
    // the sub-section focused.
    await page.keyboard.press('Alt+ArrowLeft');
    await expectRootGrid(page, 'Research');
    await expect(page.getByRole('gridcell', { name: 'Archive copy', exact: true })).toBeFocused();
    await expect(statusLine(page)).toContainText('Closed Archive copy, back in Research.');
    await expect(page.getByRole('gridcell', { name: 'Idea.md', exact: true })).toBeVisible();
  } finally {
    await closeApp(app, paths);
  }
});

test('Enter on a sub-section lands focus on its first row, not the last', async () => {
  const { app, page, paths } = await launchSubSectionFocusApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await focusCell(page, 'Archive');
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied Archive. Paste into a notebook to duplicate it.');

    await openNotebook(page, 'Research');
    await pasteIntoOpenNotebook(page);
    await expect(statusLine(page)).toContainText('Copied Archive as Archive copy into Research.');
    expect(existsSync(path.join(paths.libraryDir, 'Research', 'Archive copy', 'Archived.md'))).toBe(true);

    // "A note.md" sorts before "Archive copy", so the sub-section is
    // the last row of the root grid: the 1.9.34 shape, where its row
    // index clamped to the last row of the sub-section.
    await focusCell(page, 'Archive copy');
    await page.keyboard.press('Enter');
    await expectRootGrid(page, 'Research/Archive copy');
    await expect(page.getByRole('gridcell', { name: 'Archived.md', exact: true })).toBeVisible();
    await expect(page.getByRole('gridcell', { name: 'Archived.md', exact: true })).toBeFocused();
    await expect(page.getByRole('gridcell', { name: 'Zebra.md', exact: true })).not.toBeFocused();

    // The Alt+LeftArrow close path still returns focus to the
    // sub-section row in the root grid.
    await page.keyboard.press('Alt+ArrowLeft');
    await expectRootGrid(page, 'Research');
    await expect(page.getByRole('gridcell', { name: 'Archive copy', exact: true })).toBeFocused();
    await expect(statusLine(page)).toContainText('Closed Archive copy, back in Research.');
  } finally {
    await closeApp(app, paths);
  }
});

test('a sub-section pasted into another notebook nests one level deeper and still closes', async () => {
  const { app, page, paths } = await launchSubSectionApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await focusCell(page, 'Archive');
    await pressShortcut(page, 'Control+C');
    await openNotebook(page, 'Research');
    await pasteIntoOpenNotebook(page);
    await expect(statusLine(page)).toContainText('Copied Archive as Archive copy into Research.');

    // Copy the sub-section itself and paste it into Target: it stays a
    // sub-section there, one level deeper, with its contents intact. A
    // copy always gains " copy" (nonCollidingCopyName), so the pasted
    // sub-section is "Archive copy copy".
    await focusCell(page, 'Archive copy');
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied Archive copy. Paste into a notebook to duplicate it.');
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Target' }).count());
    await openNotebook(page, 'Target');
    await pasteIntoOpenNotebook(page);
    await expect(statusLine(page)).toContainText('Copied Archive copy as Archive copy copy into Target.');
    expect(existsSync(path.join(paths.libraryDir, 'Target', 'Archive copy copy', 'Archived.md'))).toBe(true);
    await expect(subSectionRow(page, 'Archive copy copy')).toBeVisible({ timeout: 30000 });

    await focusCell(page, 'Archive copy copy');
    await page.keyboard.press('Enter');
    await expectRootGrid(page, 'Target/Archive copy copy');
    await expect(page.getByRole('gridcell', { name: 'Archived.md', exact: true })).toBeVisible();

    await page.keyboard.press('Alt+ArrowLeft');
    await expectRootGrid(page, 'Target');
    await expect(page.getByRole('gridcell', { name: 'Archive copy copy', exact: true })).toBeFocused();
    await expect(statusLine(page)).toContainText('Closed Archive copy copy, back in Target.');
  } finally {
    await closeApp(app, paths);
  }
});

test('cutting a notebook into another notebook moves it as a sub-section', async () => {
  const { app, page, paths } = await launchSubSectionApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await focusCell(page, 'Archive');
    await pressShortcut(page, 'Control+X');
    await expect(statusLine(page)).toContainText('Cut Archive. Paste into a notebook to move it.');

    await openNotebook(page, 'Research');
    await pasteIntoOpenNotebook(page);
    await expect(statusLine(page)).toContainText('Moved Archive into Research.');
    expect(existsSync(path.join(paths.libraryDir, 'Research', 'Archive', 'Archived.md'))).toBe(true);
    expect(existsSync(path.join(paths.libraryDir, 'Archive'))).toBe(false);
    await expect(subSectionRow(page, 'Archive')).toBeVisible({ timeout: 30000 });

    await focusCell(page, 'Archive');
    await page.keyboard.press('Enter');
    await expectRootGrid(page, 'Research/Archive');
    await expect(page.getByRole('gridcell', { name: 'Archived.md', exact: true })).toBeVisible();

    await page.keyboard.press('Alt+ArrowLeft');
    await expectRootGrid(page, 'Research');
    await expect(page.getByRole('gridcell', { name: 'Archive', exact: true })).toBeFocused();
    await expect(statusLine(page)).toContainText('Closed Archive, back in Research.');
  } finally {
    await closeApp(app, paths);
  }
});
