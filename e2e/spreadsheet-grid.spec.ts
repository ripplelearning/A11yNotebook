import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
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
  type SeedPaths,
} from './helpers';

/**
 * Spreadsheet grid model, end to end: keyboard navigation, selection,
 * editing, and sheet switching in the real app against a seeded library.
 * Screen-reader announcements and virtual-cursor position cannot be
 * checked here; Tristen's manual retest remains the only check for those.
 *
 * Seeded library layout:
 * - Data/Budget.xlsx — two sheets: Budget (3 rows, one formula cell)
 *   and Notes (one row, A1 merged across two columns).
 */

/** Two-sheet workbook: Budget with a formula cell, Notes with a merge. */
function buildWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const budget = XLSX.utils.aoa_to_sheet([
    ['Rent', 1200],
    ['Food', 300],
    ['Total', { t: 'n', f: 'SUM(B1:B2)', v: 1500 }],
  ]);
  XLSX.utils.book_append_sheet(wb, budget, 'Budget');
  const notes = XLSX.utils.aoa_to_sheet([['Title', '']]);
  notes['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
  XLSX.utils.book_append_sheet(wb, notes, 'Notes');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
  pageErrors: string[];
}

async function launchGridApp(): Promise<LaunchedApp> {
  const paths = seedLibrary([{ name: 'Data', files: [{ name: 'Budget.xlsx', content: buildWorkbook() }] }]);
  seedHeaderSpeech(paths, 'standard');
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await waitForApp(page);
  await dismissTutorial(page);
  await openNotebook(page, 'Data');
  await openGridEntry(page, 'Budget.xlsx');
  await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
  return { app, page, paths, pageErrors };
}

/**
 * A spreadsheet cell by its accessible name. Header cells are real
 * columnheaders and rowheaders, so the lookup spans all three roles;
 * the name ("[contents], C1") is unique per cell either way.
 */
function cell(page: Page, name: string) {
  return page
    .getByRole('gridcell', { name, exact: true })
    .or(page.getByRole('columnheader', { name, exact: true }))
    .or(page.getByRole('rowheader', { name, exact: true }));
}

/** The header description announced for a cell, read through its aria-describedby ids. */
async function cellDescription(page: Page, name: string): Promise<string> {
  const describedBy = await cell(page, name).getAttribute('aria-describedby');
  if (!describedBy) return '';
  const texts: string[] = [];
  for (const id of describedBy.split(' ')) {
    texts.push((await page.locator(`[id="${id}"]`).textContent()) ?? '');
  }
  return texts.join(', ');
}

/**
 * Ctrl+Home/Ctrl+End are grid-local keys, not registry commands, so they
 * are pressed literally — but on macOS the app reads the Command key
 * where a shortcut says Ctrl, and this grid handler accepts either.
 */
async function pressGridEdge(page: Page, key: 'Home' | 'End') {
  await page.keyboard.press(process.platform === 'darwin' ? `Meta+${key}` : `Control+${key}`);
}

test('arrow keys move the active cell and Home, End, and paging jump', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const a1 = cell(page, 'Rent, A1');
    await a1.click();
    await expect(a1).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, '1200, B1')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, '300, B2')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(cell(page, 'Food, A2')).toBeFocused();
    await page.keyboard.press('End');
    await expect(cell(page, '300, B2')).toBeFocused();
    await pressGridEdge(page, 'End');
    await expect(cell(page, '1500, B3, formula')).toBeFocused();
    await pressGridEdge(page, 'Home');
    await expect(cell(page, 'Rent, A1')).toBeFocused();
    await page.keyboard.press('PageDown');
    await expect(cell(page, 'Total, A3')).toBeFocused();
    await page.keyboard.press('PageUp');
    await expect(cell(page, 'Rent, A1')).toBeFocused();
    // Arrow keys stop at the edges instead of leaving the sheet.
    await page.keyboard.press('ArrowUp');
    await expect(cell(page, 'Rent, A1')).toBeFocused();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Shift+arrows extend the selection and announce its size', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const a1 = cell(page, 'Rent, A1');
    await a1.click();
    await page.keyboard.press('Shift+ArrowRight');
    await expect(cell(page, 'Rent, A1')).toHaveAttribute('aria-selected', 'true');
    await expect(cell(page, '1200, B1')).toHaveAttribute('aria-selected', 'true');
    await expect(cell(page, 'Food, A2')).toHaveAttribute('aria-selected', 'false');
    await expect(statusLine(page)).toContainText('A1 to B1, 1 row by 2 columns', { timeout: 30000 });
    await page.keyboard.press('Shift+ArrowDown');
    await expect(statusLine(page)).toContainText('A1 to B2, 2 rows by 2 columns', { timeout: 30000 });
    // A plain arrow collapses the range back to one cell.
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, '1500, B3, formula')).toHaveAttribute('aria-selected', 'true');
    await expect(cell(page, 'Rent, A1')).toHaveAttribute('aria-selected', 'false');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('F2 edits, Enter commits to the first column of the next row, Escape cancels, typing starts editing', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const b1 = cell(page, '1200, B1');
    await b1.click();
    await page.keyboard.press('F2');
    const editor = page.getByRole('textbox', { name: '1200, B1' });
    await expect(editor).toBeVisible();
    await expect(editor).toHaveValue('1200');
    await editor.fill('1300');
    await page.keyboard.press('Enter');
    await expect(cell(page, '1300, B1')).toBeVisible();
    await expect(cell(page, 'Food, A2')).toBeFocused();
    // Escape restores the prior value.
    await page.keyboard.press('F2');
    const second = page.getByRole('textbox', { name: 'Food, A2' });
    await second.fill('9999');
    await page.keyboard.press('Escape');
    await expect(cell(page, 'Food, A2')).toBeVisible();
    await expect(cell(page, '9999, A2')).toHaveCount(0);
    await expect(cell(page, 'Food, A2')).toBeFocused();
    // Typing a character starts editing with that character.
    await cell(page, 'Rent, A1').click();
    await page.keyboard.press('x');
    const typed = page.getByRole('textbox', { name: 'Rent, A1' });
    await expect(typed).toHaveValue('x');
    await page.keyboard.press('Escape');
    await expect(cell(page, 'Rent, A1')).toBeVisible();
    // The committed edit survives a save back to disk. The
    // spreadsheet button strip is hidden by default (the "Show
    // command/action buttons" setting is off), so Ctrl+S saves.
    await expect(page.getByRole('button', { name: 'Save spreadsheet (Ctrl+S)' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add row' })).toHaveCount(0);
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Saved Budget.xlsx.', { timeout: 30000 });
    const saved = parseXlsxWorkbook(readFileSync(path.join(paths.libraryDir, 'Data', 'Budget.xlsx')));
    expect(saved.sheets[0].rows[0][1].text).toBe('1300');
    expect(saved.sheets[0].rows[1][1].text).toBe('300');
    expect(saved.sheets[0].rows[0][0].text).toBe('Rent');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('capital letters type into a cell, while screen-reader chords never do', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const a1 = cell(page, 'Rent, A1');
    await a1.click();
    await expect(a1).toBeFocused();
    // Typing a capital is just Shift+letter — no NVDA key involved —
    // so it starts editing with the capital, including the C and R
    // that the NVDA header commands use with the Insert key held.
    // (Shift+KeyC, not Shift+c: Playwright injects the unshifted key
    // for a single-character name, so only the physical-key form
    // delivers a real capital to the page.)
    await page.keyboard.press('Shift+KeyC');
    await expect(page.getByRole('textbox', { name: 'Rent, A1' })).toHaveValue('C');
    await page.keyboard.press('Escape');
    await expect(cell(page, 'Rent, A1')).toBeFocused();
    await page.keyboard.press('Shift+KeyR');
    await expect(page.getByRole('textbox', { name: 'Rent, A1' })).toHaveValue('R');
    await page.keyboard.press('Escape');
    await expect(cell(page, 'Rent, A1')).toBeFocused();
    // NVDA+Shift+C and NVDA+Shift+R have no binding in a web page, so
    // in focus mode NVDA passes them through. The chord includes the
    // Insert (NVDA) key, so holding it plus a shifted letter is a
    // chord, not typing — the grid must leave the cell alone.
    await page.keyboard.down('Insert');
    await page.keyboard.press('Shift+KeyC');
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(cell(page, 'Rent, A1')).toBeFocused();
    await page.keyboard.press('Shift+KeyR');
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(cell(page, 'Rent, A1')).toBeFocused();
    await page.keyboard.press('c');
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(cell(page, 'Rent, A1')).toBeFocused();
    await page.keyboard.up('Insert');
    // Releasing the modifier restores typing. A shifted symbol is
    // covered in the unit tests instead: Playwright's injected
    // Shift+digit delivers key "4" with shiftKey set, not the "$" a
    // real keyboard produces, so the E2E harness cannot assert the
    // shifted-symbol case.
    await page.keyboard.press('c');
    const typed = page.getByRole('textbox', { name: 'Rent, A1' });
    await expect(typed).toHaveValue('c');
    await page.keyboard.press('Escape');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Alt+Shift+C and Alt+Shift+R assign the header row and column', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    // Regression for the 1.9.37 retest: Shift+Insert+C/R did nothing.
    // Alt+Shift+C adds the current row as a header row and
    // Alt+Shift+R adds the current column as a header column,
    // keeping the automatic headers, with the same announcements as
    // the cell context menu.
    const b2 = cell(page, '300, B2');
    await b2.click();
    await expect(b2).toBeFocused();
    await pressShortcut(page, 'Alt+Shift+KeyC');
    await expect(page.locator('span[aria-live="polite"][aria-atomic="true"]')).toContainText(
      'Row 2 is now a header row. Header rows are rows 1 and 2.',
      { timeout: 30000 },
    );
    expect(await cellDescription(page, '300, B2')).toBe('Column header, Row header: Food');
    expect(await cellDescription(page, '1200, B1')).toBe('Column header, Row header: Rent');
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(cell(page, '300, B2')).toBeFocused();
    await pressShortcut(page, 'Alt+Shift+KeyR');
    await expect(page.locator('span[aria-live="polite"][aria-atomic="true"]')).toContainText(
      'Column B is now a header column. Header columns are columns A and B.',
      { timeout: 30000 },
    );
    expect(await cellDescription(page, '300, B2')).toBe('Column header, Row header');
    expect(await cellDescription(page, 'Food, A2')).toBe('Column header, Row header');
    await expect(page.getByRole('textbox')).toHaveCount(0);
    // While a cell edit is open the shortcuts do nothing: the editor
    // keeps its text and the headers stay where they were.
    await page.keyboard.press('F2');
    const editor = page.getByRole('textbox', { name: '300, B2' });
    await expect(editor).toBeFocused();
    await pressShortcut(page, 'Alt+Shift+KeyC');
    await expect(editor).toHaveValue('300');
    await page.keyboard.press('Escape');
    expect(await cellDescription(page, '300, B2')).toBe('Column header, Row header');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Ctrl+PageDown and Ctrl+PageUp switch sheets', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const a1 = cell(page, 'Rent, A1');
    await a1.click();
    await pressShortcut(page, 'Control+PageDown');
    await expect(page.locator('table caption')).toContainText('Notes — 1 row', { timeout: 30000 });
    const title = cell(page, 'Title, A1, merged across 2 columns');
    await expect(title).toBeVisible();
    await expect(title).toHaveAttribute('colspan', '2');
    await expect(statusLine(page)).toContainText('Sheet Notes.', { timeout: 30000 });
    await pressShortcut(page, 'Control+PageUp');
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    await expect(statusLine(page)).toContainText('Sheet Budget.', { timeout: 30000 });
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Ctrl+arrows jump across blocks of filled cells', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const a1 = cell(page, 'Rent, A1');
    await a1.click();
    await expect(a1).toBeFocused();
    // Row 1 is fully filled, so Ctrl+Right lands on the end of the block.
    await pressShortcut(page, 'Control+ArrowRight');
    await expect(cell(page, '1200, B1')).toBeFocused();
    // Past the block there is nothing filled, so Ctrl+Right stays at the edge.
    await pressShortcut(page, 'Control+ArrowRight');
    await expect(cell(page, '1200, B1')).toBeFocused();
    // Column A is fully filled, so Ctrl+Down lands on the end of the block.
    await pressShortcut(page, 'Control+ArrowLeft');
    await expect(cell(page, 'Rent, A1')).toBeFocused();
    await pressShortcut(page, 'Control+ArrowDown');
    await expect(cell(page, 'Total, A3')).toBeFocused();
    await pressShortcut(page, 'Control+ArrowUp');
    await expect(cell(page, 'Rent, A1')).toBeFocused();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Ctrl+Z undoes a committed spreadsheet edit, Ctrl+Shift+Z redoes it', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const b1 = cell(page, '1200, B1');
    await b1.click();
    await page.keyboard.press('F2');
    const editor = page.getByRole('textbox', { name: '1200, B1' });
    await editor.fill('1300');
    await page.keyboard.press('Enter');
    await expect(cell(page, '1300, B1')).toBeVisible();
    await pressShortcut(page, 'Control+Z');
    await expect(cell(page, '1200, B1')).toBeVisible();
    await expect(cell(page, '1300, B1')).toHaveCount(0);
    await expect(statusLine(page)).toContainText('Undid the last spreadsheet change.');
    await pressShortcut(page, 'Control+Shift+Z');
    await expect(cell(page, '1300, B1')).toBeVisible();
    await expect(statusLine(page)).toContainText('Redid the spreadsheet change.');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('letter and number headers are not announced, and the header row and column are identified', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const grid = page.getByRole('grid', { name: 'Budget — 3 rows' });
    // The letter header row and the row-number column are visual only:
    // their thead is aria-hidden, so the letters and numbers never
    // reach a screen reader. The sheet's own headers are real
    // columnheaders and rowheaders: row 1 heads the columns, column
    // A heads the rows, the corner cell is the column header for
    // column A.
    await expect(grid.locator('thead')).toHaveAttribute('aria-hidden', 'true');
    await expect(grid.getByRole('columnheader')).toHaveCount(2);
    await expect(grid.getByRole('rowheader')).toHaveCount(2);
    await expect(grid.locator('thead')).toContainText('B');
    // The first row and column with text are the headers.
    expect(await cellDescription(page, 'Rent, A1')).toBe('Column header, Row header');
    expect(await cellDescription(page, '1200, B1')).toBe('Column header, Row header: Rent');
    expect(await cellDescription(page, 'Food, A2')).toBe('Row header, Column header: Rent');
    // Each data cell describes the headers that head it, so the
    // screen reader announces the header text on entering the cell.
    // No scope and no headers attribute anywhere.
    expect(await cellDescription(page, '300, B2')).toBe('Column header: 1200, Row header: Food');
    expect(await cellDescription(page, '1500, B3, formula')).toBe('Column header: 1200, Row header: Total');
    await expect(grid.locator('th[scope]')).toHaveCount(0);
    await expect(grid.locator('[headers]')).toHaveCount(0);
    // Shift+F10 opens the cell menu for the focused cell — and only
    // that menu, not the app's own context menu underneath.
    const b2 = cell(page, '300, B2');
    await b2.click();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Spreadsheet cell actions' });
    await expect(menu).toBeVisible();
    await expect(page.getByRole('menu')).toHaveCount(1);
    await expect(menu.getByRole('menuitem', { name: 'Set row 2 as header row' })).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Set row 2 as header row' }).click();
    await expect(page.locator('span[aria-live="polite"][aria-atomic="true"]')).toContainText(
      'Row 2 is now a header row. Header rows are rows 1 and 2.',
      { timeout: 30000 },
    );
    expect(await cellDescription(page, '300, B2')).toBe('Column header, Row header: Food');
    expect(await cellDescription(page, '1200, B1')).toBe('Column header, Row header: Rent');
    expect(await cellDescription(page, 'Rent, A1')).toBe('Column header, Row header');
    await expect(menu).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('a header re-assignment survives closing and reopening the file', async () => {
  const paths = seedLibrary([{ name: 'Data', files: [{ name: 'Budget.xlsx', content: buildWorkbook() }] }]);
  seedHeaderSpeech(paths, 'standard');
  let { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await openNotebook(page, 'Data');
    await openGridEntry(page, 'Budget.xlsx');
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    const b2 = cell(page, '300, B2');
    await b2.click();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Spreadsheet cell actions' });
    await menu.getByRole('menuitem', { name: 'Set row 2 as header row' }).click();
    await expect(page.locator('span[aria-live="polite"][aria-atomic="true"]')).toContainText(
      'Row 2 is now a header row. Header rows are rows 1 and 2.',
      { timeout: 30000 },
    );
    expect(await cellDescription(page, '300, B2')).toBe('Column header, Row header: Food');
    // The assignment is stored in the library sidecar, not just in
    // memory: the write is fire-and-forget, so poll for the file.
    const sidecar = path.join(paths.libraryDir, '.a11ynotebook', 'spreadsheet-headers.json');
    await expect
      .poll(
        () => {
          try {
            return JSON.parse(readFileSync(sidecar, 'utf8')) as unknown;
          } catch {
            return null;
          }
        },
        { timeout: 30000 },
      )
      .toEqual({ 'Data/Budget.xlsx': { Budget: { rows: [0, 1], row: 0 } } });
    // A real restart, not page.reload: a second reload in one session
    // leaves the renderer blank in this harness.
    await app.close();
    ({ app, page } = await launchApp(paths.userDataDir));
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await waitForApp(page);
    await dismissTutorial(page);
    // The relaunch may restore the Data notebook view already, so
    // switch to Notes and Files and only open the notebook when the
    // library root is showing: when the view is restored there is no
    // "Data" notebook row to double-click.
    await pressShortcut(page, 'Control+3');
    const mainGrid = page.getByRole('tabpanel').getByRole('grid', { name: 'Notes and files' });
    await expect(mainGrid).toBeVisible({ timeout: 30000 });
    if ((await page.getByText('Items in Data', { exact: true }).count()) === 0) {
      await openNotebook(page, 'Data');
    }
    await openGridEntry(page, 'Budget.xlsx');
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    expect(await cellDescription(page, '300, B2')).toBe('Column header, Row header: Food');
    expect(await cellDescription(page, 'Rent, A1')).toBe('Column header, Row header');
    expect(await cellDescription(page, '1200, B1')).toBe('Column header, Row header: Rent');
    // Two header rows: headers are described and neither scope nor
    // the headers attribute appears.
    await expect(page.getByRole('grid', { name: 'Budget — 3 rows' }).locator('th[scope], [headers]')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Tab in the last column adds a column, Enter moves to the first column of the next row', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const b1 = cell(page, '1200, B1');
    await b1.click();
    await expect(b1).toBeFocused();
    // B1 is the last column, so Tab grows a column instead of wrapping.
    await page.keyboard.press('Tab');
    await expect(cell(page, 'empty, C1')).toBeFocused();
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows');
    // Enter in navigation mode moves to the first column of the next row.
    await page.keyboard.press('Enter');
    await expect(cell(page, 'Food, A2')).toBeFocused();
    // Ctrl+End now reaches the last displayed cell, Ctrl+Home the first.
    await pressGridEdge(page, 'End');
    await expect(cell(page, 'empty, C3')).toBeFocused();
    await pressGridEdge(page, 'Home');
    await expect(cell(page, 'Rent, A1')).toBeFocused();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Tab-grown columns past 50 keep Excel-style letters and never restart at A', async () => {
  // The 1.9.34 retest: a Tab-grown column past the blank sheet's 50
  // columns spoke its coordinate as A1 again. Column letters continue
  // past Z — AY, AZ, BA — so a grown column's coordinate is its own
  // from the moment it is created, in navigation mode and from the
  // editor, and the Z-to-AA boundary names the same way.
  // One launch plus a spreadsheet create is slow on a cold runner.
  test.setTimeout(240000);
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
    await openNotebook(page, 'Research');
    await runPaletteCommand(page, 'New note');
    const dialog = page.getByRole('dialog', { name: 'New note' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('New Note Name').fill('Wide');
    await dialog.getByLabel('Note format').selectOption('spreadsheet');
    await dialog.getByRole('button', { name: 'New note', exact: true }).click();
    await expect(statusLine(page)).toContainText('Spreadsheet created.', { timeout: 30000 });
    const grid = page.getByRole('grid', { name: 'Sheet1 — 50 rows' });
    await expect(grid).toBeVisible({ timeout: 30000 });

    // AX1 is the last column of the blank 50-column sheet (index 49).
    const ax1 = cell(page, 'empty, AX1');
    await ax1.click();
    await expect(ax1).toBeFocused();
    // The grown column states its own position: the 1.9.34 retest heard
    // the new column spoken as if it were A1 again, while its label
    // was already right — the position a screen reader infers from the
    // DOM is what restarted, so the grid and its cells carry explicit
    // spreadsheet indexes (A1 is row 1, column 1).
    await expect(grid).toHaveAttribute('aria-rowcount', '50');
    await expect(grid).toHaveAttribute('aria-colcount', '50');
    await expect(ax1).toHaveAttribute('aria-colindex', '50');
    // Tab grows a column and moves into it: AY1, then AZ1, then BA1 —
    // never A1 again.
    await page.keyboard.press('Tab');
    await expect(cell(page, 'empty, AY1')).toBeFocused();
    await expect(cell(page, 'empty, AY1')).toHaveAttribute('aria-colindex', '51');
    await expect(grid).toHaveAttribute('aria-colcount', '51');
    // 1.9.44: growth announcements are suppressed so they
    // cannot race the landing cell readout.
    await expect(statusLine(page)).not.toContainText('Column AY added.');
    await page.keyboard.press('Tab');
    await expect(cell(page, 'empty, AZ1')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(cell(page, 'empty, BA1')).toBeFocused();
    // 1.9.44: growth announcements are suppressed so they
    // cannot race the landing cell readout.
    await expect(statusLine(page)).not.toContainText('Column BA added.');
    // The header row spells the new letters too.
    const headers = await grid.locator('thead td').allTextContents();
    expect(headers.slice(-3)).toEqual(['AY', 'AZ', 'BA']);

    // The editor path grows the same way: type in the last column and
    // Tab commits and grows, with the value kept behind.
    const ba1 = cell(page, 'empty, BA1');
    await ba1.click();
    await page.keyboard.press('x');
    await expect(page.getByRole('textbox', { name: 'empty, BA1' })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(cell(page, 'empty, BB1')).toBeFocused();
    await expect(cell(page, 'x, BA1')).toBeVisible();
    // 1.9.44: growth announcements are suppressed so they
    // cannot race the landing cell readout.
    await expect(statusLine(page)).not.toContainText('Column BB added.');

    // The Z-to-AA boundary names the same way inside the sheet.
    const z1 = cell(page, 'empty, Z1');
    await z1.click();
    await page.keyboard.press('Tab');
    await expect(cell(page, 'empty, AA1')).toBeFocused();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Ctrl+A selects the whole sheet and Delete clears a cell, undoable with Ctrl+Z', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const a1 = cell(page, 'Rent, A1');
    await a1.click();
    await pressShortcut(page, 'Control+A');
    await expect(cell(page, '1500, B3, formula')).toHaveAttribute('aria-selected', 'true');
    await expect(cell(page, 'Rent, A1')).toHaveAttribute('aria-selected', 'true');
    await expect(statusLine(page)).toContainText('Entire sheet selected. A1 to B3, 3 rows by 2 columns.', {
      timeout: 30000,
    });
    const b1 = cell(page, '1200, B1');
    await b1.click();
    await page.keyboard.press('Delete');
    await expect(cell(page, 'empty, B1')).toBeVisible();
    await expect(statusLine(page)).toContainText('Cleared B1.', { timeout: 30000 });
    await pressShortcut(page, 'Control+Z');
    await expect(cell(page, '1200, B1')).toBeVisible();
    await expect(statusLine(page)).toContainText('Undid the last spreadsheet change.');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Ctrl+C, Ctrl+X, and Ctrl+V copy, cut, and paste inside the sheet', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const a1 = cell(page, 'Rent, A1');
    await a1.click();
    await expect(a1).toBeFocused();
    await page.keyboard.press('Shift+ArrowRight');
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied A1 to B1.', { timeout: 30000 });
    // The copy reaches the system clipboard as tab-separated values.
    const clipboardText = await app.evaluate(({ clipboard }) => clipboard.readText());
    expect(clipboardText).toBe('Rent\t1200');
    // Paste the range at A3, replacing the Total row.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, 'Total, A3')).toBeFocused();
    await pressShortcut(page, 'Control+V');
    await expect(cell(page, 'Rent, A3')).toBeVisible();
    await expect(cell(page, '1200, B3')).toBeVisible();
    await expect(statusLine(page)).toContainText('Pasted A3 to B3.', { timeout: 30000 });
    // The paste is undoable.
    await pressShortcut(page, 'Control+Z');
    await expect(cell(page, 'Total, A3')).toBeVisible();
    await expect(cell(page, '1500, B3, formula')).toBeVisible();
    // Cut B1 and paste it into a new column grown with Tab.
    const b1 = cell(page, '1200, B1');
    await b1.click();
    await pressShortcut(page, 'Control+X');
    await expect(cell(page, 'empty, B1')).toBeVisible();
    await expect(statusLine(page)).toContainText('Cut B1.', { timeout: 30000 });
    await page.keyboard.press('Tab');
    await expect(cell(page, 'empty, C1')).toBeFocused();
    await pressShortcut(page, 'Control+V');
    await expect(cell(page, '1200, C1')).toBeVisible();
    // The cut and paste survive a save back to disk. Ctrl+S saves;
    // the button strip is hidden while the setting is off.
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Saved Budget.xlsx.', { timeout: 30000 });
    const saved = parseXlsxWorkbook(readFileSync(path.join(paths.libraryDir, 'Data', 'Budget.xlsx')));
    expect(saved.sheets[0].rows[0][1].text).toBe('');
    expect(saved.sheets[0].rows[0][2].text).toBe('1200');
    expect(saved.sheets[0].rows[2][0].text).toBe('Total');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('an arrow key after typing commits and leaves the cell; F2 keeps arrows for editing', async () => {
  const { app, page, paths, pageErrors } = await launchGridApp();
  try {
    const a1 = cell(page, 'Rent, A1');
    await a1.click();
    await expect(a1).toBeFocused();
    await page.keyboard.press('x');
    const typed = page.getByRole('textbox', { name: 'Rent, A1' });
    await expect(typed).toHaveValue('x');
    await typed.fill('xray');
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, 'xray, A1')).toBeVisible();
    await expect(cell(page, '1200, B1')).toBeFocused();
    // F2 edits the same way, but the arrow moves the caret inside the
    // input and the cell stays in edit mode.
    await page.keyboard.press('F2');
    const editor = page.getByRole('textbox', { name: '1200, B1' });
    await expect(editor).toHaveValue('1200');
    await page.keyboard.press('ArrowLeft');
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue('1200');
    await page.keyboard.press('Escape');
    await expect(cell(page, '1200, B1')).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
