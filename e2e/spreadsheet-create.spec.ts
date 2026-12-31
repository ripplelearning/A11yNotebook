import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { parseXlsxWorkbook } from '../electron/vault/xlsx-parser';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  openGridEntry,
  openNotebook,
  pressShortcut,
  runPaletteCommand,
  seedHeaderSpeech,
  seedLibrary,
  saveConfirmation,
  statusLine,
  waitForApp,
} from './helpers';

/**
 * Spreadsheet as a new note type: the New note dialog offers Spreadsheet
 * (.a11ysheet); creating one makes a blank .a11ysheet file in the
 * selected notebook — its bytes are still a minimal .xlsx package —
 * opens it in the spreadsheet view as a 50-row by 50-column grid,
 * lists it in the grid as Type "Spreadsheet", and round-trips an edit
 * through save, close, and reopen.
 *
 * The dialog has no notebook picker — like every other new note, the
 * spreadsheet lands in the notebook selected when the dialog opens.
 */

async function createSpreadsheet(page: Page, name: string): Promise<void> {
  await runPaletteCommand(page, 'New note');
  const dialog = page.getByRole('dialog', { name: 'New note' });
  await expect(dialog).toBeVisible();
  const options = await dialog.getByLabel('Note format').locator('option').allTextContents();
  expect(options).toEqual(['Markdown (.md)', 'HTML (.html)', 'Plain text (.txt)', 'Spreadsheet (.a11ysheet)']);
  await dialog.getByLabel('New Note Name').fill(name);
  await dialog.getByLabel('Note format').selectOption('spreadsheet');
  await dialog.getByRole('button', { name: 'New note', exact: true }).click();
  await expect(statusLine(page)).toContainText('Spreadsheet created.', { timeout: 30000 });
  await expect(page.getByRole('grid', { name: 'Sheet1 — 50 rows' })).toBeVisible({ timeout: 30000 });
}

test('a spreadsheet created from the dialog opens blank and shows Type Spreadsheet', async () => {
  let app: ElectronApplication | null = null;
  const paths = seedLibrary([{ name: 'Research', files: [{ name: 'Alpha.md', content: '# Alpha\n' }] }]);
  seedHeaderSpeech(paths, 'standard');
  try {
    const launched = await launchApp(paths.userDataDir);
    app = launched.app;
    const page = launched.page;
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await waitForApp(page);
    await dismissTutorial(page);
    await expect(page.getByRole('gridcell', { name: 'Research' })).toBeVisible({ timeout: 30000 });

    await openNotebook(page, 'Research');
    await createSpreadsheet(page, 'Budget');

    // Back to the Notes and Files grid: the new file lists as Type
    // "Spreadsheet" next to its name, with a Date Created column after
    // it showing today's date. The switch must actually reach the
    // main tab: the navigation pane already lists the row while the
    // spreadsheet tab is showing, so a row-count check would return
    // at once without switching.
    await pressShortcut(page, 'Control+3');
    const mainGrid = page.getByRole('tabpanel').getByRole('grid', { name: 'Notes and files' });
    await expect(mainGrid).toBeVisible({ timeout: 30000 });
    const row = page.getByRole('tabpanel').getByRole('row', { name: /Budget\.a11ysheet/ });
    await expect(row).toBeVisible({ timeout: 30000 });
    await expect(row.getByRole('gridcell').nth(1)).toHaveText('Spreadsheet');
    const today = new Date();
    const todayText = `${String(today.getMonth() + 1).padStart(2, '0')}/${String(today.getDate()).padStart(2, '0')}/${today.getFullYear()}`;
    await expect(row.getByRole('gridcell').nth(2)).toHaveText(todayText);
    // The file on disk is a .a11ysheet name over xlsx bytes.
    const parsed = parseXlsxWorkbook(readFileSync(path.join(paths.libraryDir, 'Research', 'Budget.a11ysheet')));
    expect(parsed.sourceFormat).toBe('xlsx');
    expect(parsed.sheets).toHaveLength(1);
    expect(parsed.sheets[0].name).toBe('Sheet1');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('a created spreadsheet round-trips an edit through save, close, and reopen', async () => {
  // Two app launches in one test need more than the default 90s on a
  // cold runner: each launch waits out the first Vite compile.
  test.setTimeout(240000);
  let app: ElectronApplication | null = null;
  const paths = seedLibrary([{ name: 'Research', files: [{ name: 'Alpha.md', content: '# Alpha\n' }] }]);
  seedHeaderSpeech(paths, 'standard');
  try {
    const launched = await launchApp(paths.userDataDir);
    app = launched.app;
    let page = launched.page;
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await waitForApp(page);
    await dismissTutorial(page);
    await expect(page.getByRole('gridcell', { name: 'Research' })).toBeVisible({ timeout: 30000 });

    await openNotebook(page, 'Research');
    await createSpreadsheet(page, 'Budget');

    // A blank sheet already has 50 rows and 50 columns, so the first
    // cell takes the edit directly: click it, press F2, fill the
    // editor, and Tab to commit.
    const cell = page.getByRole('gridcell', { name: 'empty, A1', exact: true });
    await expect(cell).toBeVisible({ timeout: 30000 });
    await cell.click();
    await page.keyboard.press('F2');
    const editor = page.getByRole('textbox', { name: 'empty, A1' });
    await expect(editor).toBeVisible();
    await editor.fill('42');
    await page.keyboard.press('Tab');
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Saved Budget.a11ysheet.', { timeout: 30000 });

    // Close and relaunch against the same library. The new process has
    // no memory of the edit: if the value is still there, the file
    // round-tripped through save and reopen. Tab restore is unreliable
    // across relaunches, so reopen the spreadsheet from the Notes and
    // Files grid either way — that reopen is the round-trip to prove.
    await app.close();
    app = null;
    const relaunched = await launchApp(paths.userDataDir);
    app = relaunched.app;
    page = relaunched.page;
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await waitForApp(page);
    await dismissTutorial(page);
    // The relaunch may or may not restore the attachment tab, so
    // switch explicitly and wait for the main grid before reopening.
    await pressShortcut(page, 'Control+3');
    const mainGrid = page.getByRole('tabpanel').getByRole('grid', { name: 'Notes and files' });
    await expect(mainGrid).toBeVisible({ timeout: 30000 });
    await openGridEntry(page, 'Budget.a11ysheet');
    await expect(
      page.getByRole('columnheader', { name: '42, A1', exact: true }),
    ).toBeVisible({ timeout: 30000 });
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('opening a spreadsheet with Enter moves focus to the first cell', async () => {
  let app: ElectronApplication | null = null;
  const paths = seedLibrary([{ name: 'Research', files: [{ name: 'Alpha.md', content: '# Alpha\n' }] }]);
  seedHeaderSpeech(paths, 'standard');
  try {
    const launched = await launchApp(paths.userDataDir);
    app = launched.app;
    const page = launched.page;
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await waitForApp(page);
    await dismissTutorial(page);
    await expect(page.getByRole('gridcell', { name: 'Research' })).toBeVisible({ timeout: 30000 });

    await openNotebook(page, 'Research');
    await createSpreadsheet(page, 'Budget');

    // Back in the grid, Enter on the spreadsheet row opens it — and
    // focus lands on the first cell, not back in the grid. The switch
    // must actually reach the main tab: the navigation pane already
    // lists the row while the spreadsheet tab is showing, so a
    // row-count check would return at once without switching.
    await pressShortcut(page, 'Control+3');
    const mainGrid = page.getByRole('tabpanel').getByRole('grid', { name: 'Notes and files' });
    await expect(mainGrid).toBeVisible({ timeout: 30000 });
    const cell = page.getByRole('tabpanel').getByRole('gridcell', { name: 'Budget.a11ysheet', exact: true });
    await expect(cell).toBeVisible({ timeout: 30000 });
    await cell.click();
    await page.keyboard.press('Enter');
    const first = page.getByRole('gridcell', { name: 'empty, A1', exact: true });
    await expect(first).toBeVisible({ timeout: 30000 });
    await expect(first).toBeFocused({ timeout: 30000 });
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
