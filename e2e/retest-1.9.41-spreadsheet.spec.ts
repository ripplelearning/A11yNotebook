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
  seedLibrary,
  statusLine,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * 1.9.41 retest checklist, spreadsheet items Playwright can settle:
 * header assignment (H1-H4), Insert row above / Insert column to the
 * left with undo/redo (I1-I3), and cell dropdowns (D1-D9). H5
 * (capitals type normally) is already covered end to end by
 * spreadsheet-grid.spec.ts, "capital letters type into a cell, while
 * screen-reader chords never do", so it is not duplicated here.
 *
 * Inside the sheet every step is keyboard-only, the way Tristen drives
 * it: arrows to move, Shift+F10 for the cell menu (arrows + Enter to
 * choose), Tab through the dropdown dialog, Alt+Down Arrow for the
 * option list. Opening the seeded file uses the same helpers as the
 * other spreadsheet specs.
 *
 * What this cannot settle, and stays Tristen's: whether NVDA actually
 * speaks the polite confirmation after the cell readout, and whether
 * it announces the header text on entering a cell. These tests assert
 * the mechanisms those depend on — the live regions' exact text,
 * focus staying on the cell, native th/scope header cells, the
 * headers attribute, and the accessible description. (Updated for
 * 1.9.42: confirmations are polite and delayed with focus first,
 * headers are native th elements, assigning adds a header, pressing
 * again removes it, insert focus follows the original content, the
 * dropdown dialog starts on Default Value, Delete removes the
 * dropdown while Backspace only clears its value, and the list is
 * written into the file as native validation, which D9 checks on
 * disk before the reopen. The chosen-value announcement stays
 * assertive.)
 *
 * Seeded sheet "Budget":
 *   Item | Status | Note
 *   Rent | Open   |
 *   Food | Done   |
 */

function buildWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const budget = XLSX.utils.aoa_to_sheet([
    ['Item', 'Status', 'Note'],
    ['Rent', 'Open', ''],
    ['Food', 'Done', ''],
  ]);
  XLSX.utils.book_append_sheet(wb, budget, 'Budget');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function buildBlankWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), 'Sheet1');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
  pageErrors: string[];
}

async function launchSheetApp(fileName = 'Budget.xlsx', content: Buffer = buildWorkbook()): Promise<LaunchedApp> {
  const paths = seedLibrary([{ name: 'Data', files: [{ name: fileName, content }] }]);
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await waitForApp(page);
  await dismissTutorial(page);
  await openNotebook(page, 'Data');
  await openGridEntry(page, fileName);
  return { app, page, paths, pageErrors };
}

/** A spreadsheet cell by accessible name, across all three cell roles. */
function cell(page: Page, name: string) {
  return page
    .getByRole('gridcell', { name, exact: true })
    .or(page.getByRole('columnheader', { name, exact: true }))
    .or(page.getByRole('rowheader', { name, exact: true }));
}

/** The accessible description of a cell, read through aria-describedby. */
async function cellDescription(page: Page, name: string): Promise<string> {
  const describedBy = await cell(page, name).getAttribute('aria-describedby');
  if (!describedBy) return '';
  const texts: string[] = [];
  for (const id of describedBy.split(' ')) {
    texts.push((await page.locator(`[id="${id}"]`).textContent()) ?? '');
  }
  return texts.join(', ');
}

/** The header cells a cell points at, by text, in headers-attribute order. */
async function cellHeaders(page: Page, name: string): Promise<string[]> {
  const headers = await cell(page, name).getAttribute('headers');
  if (!headers) return [];
  const texts: string[] = [];
  for (const id of headers.split(' ')) {
    texts.push((await page.locator(`[id="${id}"]`).textContent()) ?? '');
  }
  return texts;
}

/**
 * The polite confirmation region. Header assignment and removal,
 * insert, and dropdown confirmations land here (cleared immediately,
 * set ~450 ms after focus returns, so the message queues behind the
 * focused cell's re-announcement); asserting the exact text here is
 * the automatable half of "the confirmation is heard".
 */
async function expectConfirmation(page: Page, message: string): Promise<void> {
  const region = page.locator('span[aria-live="polite"][aria-atomic="true"]');
  await expect(region).toHaveAttribute('role', 'status');
  await expect(region).toHaveText(message, { timeout: 30000 });
}

/**
 * The assertive region the chosen dropdown value lands in: it is the
 * one confirmation that stays assertive, interrupting the cell
 * readout with the value just chosen.
 */
async function expectAssertive(page: Page, message: string): Promise<void> {
  const region = page.locator('span[aria-live="assertive"][aria-atomic="true"]');
  await expect(region).toHaveText(message, { timeout: 30000 });
}

/**
 * Open the cell menu with Shift+F10 and choose an item by keyboard:
 * the menu focuses its first item, ArrowDown moves, Enter chooses.
 */
async function chooseMenuItem(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Spreadsheet cell actions' });
  await expect(menu).toBeVisible();
  await expect(page.getByRole('menu')).toHaveCount(1);
  for (let attempt = 0; attempt < 10; attempt++) {
    const focused = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
    if (focused === name) {
      await page.keyboard.press('Enter');
      await expect(menu).toHaveCount(0);
      return;
    }
    await page.keyboard.press('ArrowDown');
  }
  throw new Error(`Menu item "${name}" was never focused.`);
}

/** Move from A1 to B2 by keyboard and assert focus travelled. */
async function goToB2(page: Page, b2Name: string): Promise<void> {
  await expect(cell(page, 'Item, A1')).toBeFocused({ timeout: 30000 });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(cell(page, b2Name)).toBeFocused();
}

/**
 * Create a dropdown on the focused cell, keyboard-only: Shift+F10,
 * Create dropdown, type the Default Value (first field, first
 * focus), Tab to the options (Tab steps over each Remove button),
 * Add option for fields past the first two, then Tab to Create
 * dropdown and Enter.
 */
async function createDropdown(page: Page, cellRef: string, options: string[], defaultValue = 'Status'): Promise<void> {
  await chooseMenuItem(page, 'Create dropdown');
  const dialog = page.getByRole('dialog', { name: `Create dropdown for cell ${cellRef}` });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Default Value', { exact: true })).toBeFocused();
  await page.keyboard.type(defaultValue);
  await page.keyboard.press('Tab');
  await expect(dialog.getByLabel('Option 1', { exact: true })).toBeFocused();
  for (let index = 0; index < options.length; index++) {
    if (index > 0 && index < 2) {
      // Option field -> its Remove button -> the next option field.
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(dialog.getByLabel(`Option ${index + 1}`, { exact: true })).toBeFocused();
    } else if (index >= 2) {
      // Previous option field -> Remove -> Add option -> Enter lands
      // focus in the new field.
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(dialog.getByRole('button', { name: 'Add option' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(dialog.getByLabel(`Option ${index + 1}`, { exact: true })).toBeFocused();
    }
    await page.keyboard.type(options[index]);
  }
  // Last option field -> Remove -> Add option -> Create dropdown.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Create dropdown' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expectConfirmation(
    page,
    `Dropdown created for cell ${cellRef} with ${options.length} options. Press Alt+Down Arrow to choose a value.`,
  );
}

test('H1/H2/H3: Alt+Shift+C/R toggle row 1 and column A with polite confirmations; native headers head the data cells', async () => {
  const { app, page, paths, pageErrors } = await launchSheetApp();
  try {
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    const a1 = cell(page, 'Item, A1');
    await expect(a1).toBeFocused({ timeout: 30000 });

    // H1: row 1 is already the automatic header row, so Alt+Shift+C
    // removes it and announces the removal; pressing again adds it
    // back. Focus stays on A1 throughout, surviving the td/th
    // remount each toggle causes.
    await pressShortcut(page, 'Alt+Shift+KeyC');
    await expectConfirmation(page, 'Row 1 is no longer a header row. There are no header rows.');
    await expect(a1).toBeFocused();
    await pressShortcut(page, 'Alt+Shift+KeyC');
    await expectConfirmation(page, 'Row 1 is now the header row.');
    await expect(a1).toBeFocused();
    await expect(page.getByRole('textbox')).toHaveCount(0);

    // H2: the same toggle for the automatic header column.
    await pressShortcut(page, 'Alt+Shift+KeyR');
    await expectConfirmation(page, 'Column A is no longer a header column. There are no header columns.');
    await pressShortcut(page, 'Alt+Shift+KeyR');
    await expectConfirmation(page, 'Column A is now the header column.');
    await expect(a1).toBeFocused();
    expect(await cellDescription(page, 'Item, A1')).toBe('Column header, Row header');

    // H3 structure: the only columnheaders/rowheaders are the sheet's
    // own native th elements with scope (visual letters/numbers are
    // aria-hidden presentation), and each data cell points at its
    // headers, so arrowing across meets the column header and
    // arrowing down the row header.
    const grid = page.getByRole('grid', { name: 'Budget — 3 rows' });
    await expect(grid.locator('thead')).toHaveAttribute('aria-hidden', 'true');
    await expect(grid.locator('th')).toHaveCount(5);
    await expect(grid.locator('th[scope="col"]')).toHaveCount(3);
    await expect(grid.locator('th[scope="row"]')).toHaveCount(2);
    await expect(grid.getByRole('columnheader')).toHaveCount(3);
    await expect(grid.getByRole('rowheader')).toHaveCount(2);
    await expect(grid).toHaveAttribute('aria-rowcount', '3');
    await expect(grid).toHaveAttribute('aria-colcount', '3');

    await page.keyboard.press('ArrowRight');
    const b1 = page.getByRole('columnheader', { name: 'Status, B1', exact: true });
    await expect(b1).toBeFocused();
    await expect(b1).toHaveAttribute('aria-colindex', '2');
    expect(await cellDescription(page, 'Status, B1')).toBe('Column header');
    expect(await cellHeaders(page, 'Status, B1')).toEqual(['Item']);

    await page.keyboard.press('ArrowDown');
    const b2 = page.getByRole('gridcell', { name: 'Open, B2', exact: true });
    await expect(b2).toBeFocused();
    expect(await cellHeaders(page, 'Open, B2')).toEqual(['Status', 'Rent']);
    expect(await cellDescription(page, 'Open, B2')).toBe('');

    await page.keyboard.press('ArrowLeft');
    const a2 = page.getByRole('rowheader', { name: 'Rent, A2', exact: true });
    await expect(a2).toBeFocused();
    expect(await cellDescription(page, 'Rent, A2')).toBe('Row header');
    expect(await cellHeaders(page, 'Rent, A2')).toEqual(['Item']);
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('H4: on an empty sheet Alt+Shift+C and Alt+Shift+R say the header cannot be assigned yet', async () => {
  const { app, page, paths, pageErrors } = await launchSheetApp('Blank.xlsx', buildBlankWorkbook());
  try {
    await expect(page.getByRole('grid', { name: 'Sheet1 — 50 rows' })).toBeVisible({ timeout: 30000 });
    const a1 = cell(page, 'empty, A1');
    await expect(a1).toBeFocused({ timeout: 30000 });

    await pressShortcut(page, 'Alt+Shift+KeyC');
    await expectConfirmation(
      page,
      'Row 1 cannot be a header row yet, because the sheet has no data in that row. Type something in the sheet first, then assign the header row.',
    );
    await expect(a1).toBeFocused();
    // No false success: no header description appeared on the cell.
    expect(await cellDescription(page, 'empty, A1')).toBe('');

    await pressShortcut(page, 'Alt+Shift+KeyR');
    await expectConfirmation(
      page,
      'Column A cannot be a header column yet, because the sheet has no data in that column. Type something in the sheet first, then assign the header column.',
    );
    await expect(a1).toBeFocused();
    expect(await cellDescription(page, 'empty, A1')).toBe('');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('I1/I3: Insert row above shifts content, header row, and dropdown down; Ctrl+Z undoes, redo reapplies', async () => {
  const { app, page, paths, pageErrors } = await launchSheetApp();
  try {
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    await goToB2(page, 'Open, B2');
    await createDropdown(page, 'B2', ['Open', 'Done']);
    await expect(cell(page, 'Open, B2, has dropdown')).toBeFocused();
    // Add row 2 as a header row so the insert has a header to shift.
    await pressShortcut(page, 'Alt+Shift+KeyC');
    await expectConfirmation(page, 'Row 2 is now a header row. Header rows are rows 1 and 2.');

    await chooseMenuItem(page, 'Insert row above');
    await expectConfirmation(page, 'Inserted row above');
    // Focus followed the original content to B3, never landing on
    // the new empty row.
    await expect(cell(page, 'Open, B3, has dropdown')).toBeFocused();
    await expect(page.locator('table caption')).toContainText('Budget — 4 rows');
    // Content, dropdown, and header row moved down together.
    await expect(cell(page, 'Open, B3, has dropdown')).toBeVisible();
    expect(await cellDescription(page, 'Open, B3, has dropdown')).toContain('Column header');
    expect(await cellDescription(page, 'Rent, A3')).toContain('Column header');
    expect(await cellDescription(page, 'Item, A1')).toContain('Column header');
    await expect(cell(page, 'Done, B4')).toBeVisible();

    // I3: undo restores cells, header, and dropdown together.
    await pressShortcut(page, 'Control+Z');
    await expect(statusLine(page)).toContainText('Undid the last spreadsheet change.', { timeout: 30000 });
    await expect(cell(page, 'Open, B2, has dropdown')).toBeFocused();
    expect(await cellDescription(page, 'Open, B2, has dropdown')).toContain('Column header');
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows');

    // Redo reapplies the insert and lands back on the shifted cell.
    await pressShortcut(page, 'Control+Shift+Z');
    await expect(statusLine(page)).toContainText('Redid the spreadsheet change.', { timeout: 30000 });
    await expect(cell(page, 'Open, B3, has dropdown')).toBeFocused();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('I2/I3: Insert column to the left shifts content, header column, and dropdown right; undo and redo follow', async () => {
  const { app, page, paths, pageErrors } = await launchSheetApp();
  try {
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    await goToB2(page, 'Open, B2');
    await createDropdown(page, 'B2', ['Open', 'Done']);
    await expect(cell(page, 'Open, B2, has dropdown')).toBeFocused();
    // Add column B as a header column so the insert has one to shift.
    await pressShortcut(page, 'Alt+Shift+KeyR');
    await expectConfirmation(page, 'Column B is now a header column. Header columns are columns A and B.');

    await chooseMenuItem(page, 'Insert column to the left');
    await expectConfirmation(page, 'Inserted column to the left');
    // Focus followed the original content to column C.
    await expect(cell(page, 'Open, C2, has dropdown')).toBeFocused();
    await expect(cell(page, 'Open, C2, has dropdown')).toBeVisible();
    expect(await cellDescription(page, 'Open, C2, has dropdown')).toContain('Row header');
    expect(await cellDescription(page, 'Status, C1')).toContain('Row header');
    await expect(cell(page, 'Note, D1')).toBeVisible();

    await pressShortcut(page, 'Control+Z');
    await expect(statusLine(page)).toContainText('Undid the last spreadsheet change.', { timeout: 30000 });
    await expect(cell(page, 'Open, B2, has dropdown')).toBeFocused();
    expect(await cellDescription(page, 'Open, B2, has dropdown')).toContain('Row header');

    await pressShortcut(page, 'Control+Shift+Z');
    await expect(statusLine(page)).toContainText('Redid the spreadsheet change.', { timeout: 30000 });
    await expect(cell(page, 'Open, C2, has dropdown')).toBeFocused();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('D1-D4: create a dropdown keyboard-only, hear it described, choose with Alt+Down, filter and cancel', async () => {
  const { app, page, paths, pageErrors } = await launchSheetApp();
  try {
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    await goToB2(page, 'Open, B2');

    // D1: dialog adds 3 options keyboard-only; exact announcement and
    // focus back on the cell are asserted in createDropdown.
    await createDropdown(page, 'B2', ['Open', 'Done', 'Deferred']);
    const b2 = cell(page, 'Open, B2, has dropdown');
    await expect(b2).toBeFocused();

    // D2: arrow away and back; the cell's name and description carry
    // the dropdown and its key.
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, 'empty, C2')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(b2).toBeFocused();
    expect(await cellDescription(page, 'Open, B2, has dropdown')).toBe(
      'Has a dropdown. Press Alt+Down Arrow to choose a value.',
    );

    // D3: Alt+Down opens the list on the current value, arrows move
    // the active option, Enter chooses, focus returns, choice is
    // announced in the polite confirmation region.
    await page.keyboard.press('Alt+ArrowDown');
    const list = page.getByRole('listbox', { name: /Choose a value for cell B2/ });
    await expect(list).toBeVisible();
    await expect(list).toBeFocused();
    await expect(list.getByRole('option')).toHaveText(['Open', 'Done', 'Deferred']);
    await expect(list.getByRole('option', { name: 'Open' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(list.getByRole('option', { name: 'Done' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(list).toHaveCount(0);
    await expectAssertive(page, 'Done selected for cell B2.');
    await expect(cell(page, 'Done, B2, has dropdown')).toBeFocused();

    // D4: typing filters by prefix, Backspace widens, Escape cancels
    // with the value unchanged.
    await page.keyboard.press('Alt+ArrowDown');
    await expect(list).toBeVisible();
    await page.keyboard.press('d');
    await page.keyboard.press('e');
    await expect(list.getByRole('option')).toHaveText(['Deferred']);
    await expect(list).toHaveAccessibleName(/starting with de/);
    await page.keyboard.press('Backspace');
    await expect(list.getByRole('option')).toHaveText(['Done', 'Deferred']);
    await page.keyboard.press('Backspace');
    await expect(list.getByRole('option')).toHaveText(['Open', 'Done', 'Deferred']);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(cell(page, 'Done, B2, has dropdown')).toBeFocused();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('D5/D7/D8: typing or F2 opens the list, Backspace keeps the dropdown, Delete removes it, edit and remove announce', async () => {
  const { app, page, paths, pageErrors } = await launchSheetApp();
  try {
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    await goToB2(page, 'Open, B2');
    await createDropdown(page, 'B2', ['Open', 'Done']);
    await expect(cell(page, 'Open, B2, has dropdown')).toBeFocused();

    // D5: a typed character that matches no option opens the filtered
    // list instead of a text editor; Escape leaves the value alone.
    await page.keyboard.press('x');
    const list = page.getByRole('listbox', { name: /Choose a value for cell B2/ });
    await expect(list).toBeVisible();
    await expect(list.getByRole('option')).toHaveText(['No options start with x.']);
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(cell(page, 'Open, B2, has dropdown')).toBeFocused();
    // F2 opens the list too, never the editor.
    await page.keyboard.press('F2');
    await expect(list).toBeVisible();
    await expect(list.getByRole('option')).toHaveText(['Open', 'Done']);
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(cell(page, 'Open, B2, has dropdown')).toBeFocused();

    // D7: Backspace clears the value; the dropdown stays and its
    // Default Value label is spoken in place of "empty".
    await page.keyboard.press('Backspace');
    await expectConfirmation(page, 'Cleared B2.');
    await expect(cell(page, 'Status, B2, has dropdown')).toBeFocused();
    expect(await cellDescription(page, 'Status, B2, has dropdown')).toContain(
      'Has a dropdown. Press Alt+Down Arrow to choose a value.',
    );

    // D8 edit: change option 2 from Done to Closed, keyboard-only.
    await chooseMenuItem(page, 'Edit dropdown');
    const dialog = page.getByRole('dialog', { name: 'Edit dropdown for cell B2' });
    await expect(dialog).toBeVisible();
    // Default Value is first and focused, preserving the label.
    await expect(dialog.getByLabel('Default Value', { exact: true })).toBeFocused();
    await expect(dialog.getByLabel('Default Value', { exact: true })).toHaveValue('Status');
    await page.keyboard.press('Tab');
    await expect(dialog.getByLabel('Option 1', { exact: true })).toBeFocused();
    await expect(dialog.getByLabel('Option 1', { exact: true })).toHaveValue('Open');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(dialog.getByLabel('Option 2', { exact: true })).toBeFocused();
    await expect(dialog.getByLabel('Option 2', { exact: true })).toHaveValue('Done');
    await pressShortcut(page, 'Control+A');
    await page.keyboard.type('Closed');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Save dropdown' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expectConfirmation(
      page,
      'Dropdown updated for cell B2 with 2 options. Press Alt+Down Arrow to choose a value.',
    );
    await expect(cell(page, 'Status, B2, has dropdown')).toBeFocused();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(list.getByRole('option')).toHaveText(['Open', 'Closed']);
    await page.keyboard.press('Escape');

    // Delete removes the dropdown itself (value already clear), and
    // one Ctrl+Z brings it back with its label.
    await page.keyboard.press('Delete');
    await expectConfirmation(page, 'Dropdown removed from cell B2.');
    await expect(cell(page, 'empty, B2')).toBeFocused();
    await pressShortcut(page, 'Control+Z');
    await expect(cell(page, 'Status, B2, has dropdown')).toBeFocused();

    // D8 remove: announcement, and the cell no longer claims one.
    await chooseMenuItem(page, 'Remove dropdown');
    await expectConfirmation(page, 'Dropdown removed from cell B2.');
    await expect(cell(page, 'empty, B2')).toBeFocused();
    expect(await cellDescription(page, 'empty, B2')).toBe('');
    await page.keyboard.press('Alt+ArrowDown');
    await expectConfirmation(page, 'Cell B2 has no dropdown. Use the cell context menu to create one.');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('D6: copying a dropdown cell and pasting into a selected range duplicates a working dropdown', async () => {
  const { app, page, paths, pageErrors } = await launchSheetApp();
  try {
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    await goToB2(page, 'Open, B2');
    await createDropdown(page, 'B2', ['Open', 'Done']);
    await expect(cell(page, 'Open, B2, has dropdown')).toBeFocused();

    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied B2.', { timeout: 30000 });
    // Select C2:C3 and paste: the single copied cell fills the range.
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, 'empty, C2')).toBeFocused();
    await page.keyboard.press('Shift+ArrowDown');
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Pasted C2 to C3.', { timeout: 30000 });
    await expect(cell(page, 'Open, C2, has dropdown')).toBeVisible();
    await expect(cell(page, 'Open, C3, has dropdown')).toBeVisible();
    expect(await cellDescription(page, 'Open, C3, has dropdown')).toContain(
      'Has a dropdown. Press Alt+Down Arrow to choose a value.',
    );

    // The pasted dropdown works: choose Done in C3.
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, 'Open, C3, has dropdown')).toBeFocused();
    await page.keyboard.press('Alt+ArrowDown');
    const list = page.getByRole('listbox', { name: /Choose a value for cell C3/ });
    await expect(list.getByRole('option')).toHaveText(['Open', 'Done']);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expectAssertive(page, 'Done selected for cell C3.');
    await expect(cell(page, 'Done, C3, has dropdown')).toBeFocused();
    // The original is untouched.
    await expect(cell(page, 'Open, B2, has dropdown')).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('D9: a dropdown and its chosen value survive save, close, and reopen', async () => {
  test.setTimeout(240000);
  const paths = seedLibrary([{ name: 'Data', files: [{ name: 'Budget.xlsx', content: buildWorkbook() }] }]);
  let { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await openNotebook(page, 'Data');
    await openGridEntry(page, 'Budget.xlsx');
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    await goToB2(page, 'Open, B2');
    await createDropdown(page, 'B2', ['Open', 'Done', 'Deferred']);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expectAssertive(page, 'Done selected for cell B2.');

    // Save the workbook. The list is written into the file as native
    // validation (checked on disk below); the Default Value label
    // persists in the library sidecar, written fire-and-forget, so
    // poll for it.
    await pressShortcut(page, 'Control+S');
    await expect(statusLine(page)).toContainText('Saved Budget.xlsx.', { timeout: 30000 });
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
      .toEqual({
        'Data/Budget.xlsx': {
          Budget: {
            dropdowns: { '1:1': { options: ['Open', 'Done', 'Deferred'], defaultValue: 'Status' } },
          },
        },
      });
    // The saved file itself carries the list natively, with the
    // hidden lists sheet hidden from the sheet list.
    const saved = parseXlsxWorkbook(readFileSync(path.join(paths.libraryDir, 'Data', 'Budget.xlsx')));
    expect(saved.sheets.map((sheet) => sheet.name)).toEqual(['Budget']);
    expect(saved.dropdownsInFile).toBe(true);
    expect(saved.sheets[0].dropdowns?.['1:1']?.options).toEqual(['Open', 'Done', 'Deferred']);
    expect(saved.sheets[0].rows[1][1].text).toBe('Done');

    // A real restart, then reopen the file from the grid.
    await app.close();
    ({ app, page } = await launchApp(paths.userDataDir));
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await waitForApp(page);
    await dismissTutorial(page);
    await pressShortcut(page, 'Control+3');
    const mainGrid = page.getByRole('tabpanel').getByRole('grid', { name: 'Notes and files' });
    await expect(mainGrid).toBeVisible({ timeout: 30000 });
    if ((await page.getByText('Items in Data', { exact: true }).count()) === 0) {
      await openNotebook(page, 'Data');
    }
    await openGridEntry(page, 'Budget.xlsx');
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });

    await goToB2(page, 'Done, B2, has dropdown');
    expect(await cellDescription(page, 'Done, B2, has dropdown')).toContain(
      'Has a dropdown. Press Alt+Down Arrow to choose a value.',
    );
    await page.keyboard.press('Alt+ArrowDown');
    const list = page.getByRole('listbox', { name: /Choose a value for cell B2/ });
    await expect(list.getByRole('option')).toHaveText(['Open', 'Done', 'Deferred']);
    await expect(list.getByRole('option', { name: 'Done' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Escape');
    await expect(cell(page, 'Done, B2, has dropdown')).toBeFocused();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
