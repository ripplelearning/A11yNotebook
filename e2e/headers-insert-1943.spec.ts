import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import * as XLSX from 'xlsx';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  openGridEntry,
  openNotebook,
  pressShortcut,
  seedHeaderSpeech,
  seedLibrary,
  saveConfirmation,
  switchView,
  waitForApp,
} from './helpers';

/**
 * 1.9.43: single-table sheets and grids describe their headers
 * through aria-describedby — the mechanism that spoke in the
 * December 29, 2026 retest, where native th/scope did not — with
 * only the changed header described on a move, both on a click or
 * jump, and no scope or headers attribute anywhere. Plus the Grid
 * Insert column to the left regression contract: every row shifts,
 * including below the focused cell, and the shifted shape is what
 * saves and reopens. Whether NVDA speaks the descriptions stays
 * Tristen's manual retest; these assert the DOM and focus.
 */

function buildWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const budget = XLSX.utils.aoa_to_sheet([
    ['Item', 'Cost', 'Note'],
    ['Rent', '1200', 'x'],
    ['Food', '300', 'y'],
  ]);
  XLSX.utils.book_append_sheet(wb, budget, 'Budget');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function sheetCell(page: Page, name: string) {
  return page
    .getByRole('gridcell', { name, exact: true })
    .or(page.getByRole('columnheader', { name, exact: true }))
    .or(page.getByRole('rowheader', { name, exact: true }));
}

function gridCell(page: Page, name: string) {
  const editor = page.getByRole('region', { name: 'Grid editor' });
  return editor
    .getByRole('gridcell', { name, exact: true })
    .or(editor.getByRole('columnheader', { name, exact: true }))
    .or(editor.getByRole('rowheader', { name, exact: true }));
}

async function descriptionOf(locator: ReturnType<typeof sheetCell>, page: Page): Promise<string> {
  const describedBy = await locator.getAttribute('aria-describedby');
  if (!describedBy) return '';
  const texts: string[] = [];
  for (const id of describedBy.split(' ')) {
    texts.push((await page.locator(`[id="${id}"]`).textContent()) ?? '');
  }
  return texts.join(', ');
}

test('spreadsheet single table: describedby headers, changed-only moves, both on click and jump', async () => {
  const paths = seedLibrary([{ name: 'Data', files: [{ name: 'Budget.xlsx', content: buildWorkbook() }] }]);
  seedHeaderSpeech(paths, 'standard');
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await openNotebook(page, 'Data');
    await openGridEntry(page, 'Budget.xlsx');
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    await expect(sheetCell(page, 'Item, A1')).toBeFocused({ timeout: 30000 });

    const grid = page.getByRole('grid', { name: 'Budget — 3 rows' });
    await expect(grid.locator('th[scope]')).toHaveCount(0);
    await expect(grid.locator('[headers]')).toHaveCount(0);
    // Every data cell describes both its headers before focus moves.
    expect(await descriptionOf(sheetCell(page, '1200, B2'), page)).toBe('Column header: Cost, Row header: Rent');
    expect(await descriptionOf(sheetCell(page, 'y, C3'), page)).toBe('Column header: Note, Row header: Food');

    // Across speaks the new column header only; down, the new row
    // header only. The description is read after focus lands, and
    // the unit suite pins that it was already correct at focusin.
    await page.keyboard.press('ArrowRight');
    await expect(sheetCell(page, 'Cost, B1')).toBeFocused();
    expect(await descriptionOf(sheetCell(page, 'Cost, B1'), page)).toBe('Column header');
    await page.keyboard.press('ArrowDown');
    await expect(sheetCell(page, '1200, B2')).toBeFocused();
    expect(await descriptionOf(sheetCell(page, '1200, B2'), page)).toBe('Row header: Rent');
    await page.keyboard.press('ArrowRight');
    await expect(sheetCell(page, 'x, C2')).toBeFocused();
    expect(await descriptionOf(sheetCell(page, 'x, C2'), page)).toBe('Column header: Note');
    await page.keyboard.press('ArrowDown');
    await expect(sheetCell(page, 'y, C3')).toBeFocused();
    expect(await descriptionOf(sheetCell(page, 'y, C3'), page)).toBe('Row header: Food');

    // A click is a fresh arrival: both headers.
    await sheetCell(page, '300, B3').click();
    await expect(sheetCell(page, '300, B3')).toBeFocused();
    expect(await descriptionOf(sheetCell(page, '300, B3'), page)).toBe('Column header: Cost, Row header: Food');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

const GRID_SOURCE =
  '| Name | Count | City |\n| --- | --- | --- |\n| Beta | 2 | York |\n| Alpha | 1 | Bath |\n| Gamma | 3 | Kent |\n| Delta | 4 | Hull |\n';

test('grid single table: describedby headers, insert column shifts every row and saves the shifted shape', async () => {
  const paths = seedLibrary([{ name: 'Recipes', files: [{ name: 'Plan.grid.md', content: GRID_SOURCE }] }]);
  seedHeaderSpeech(paths, 'standard');
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await openNotebook(page, 'Recipes');
    await openGridEntry(page, 'Plan.grid.md');
    const grid = page.getByRole('grid', { name: 'Editable grid' });
    await expect(grid).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('columnheader', { name: 'Column 1: Name' })).toBeFocused({ timeout: 30000 });
    await expect(grid).toHaveAttribute('aria-readonly', 'false', { timeout: 30000 });

    // Assign column A as the header column, then check the contract.
    await page.keyboard.press('ArrowDown');
    await expect(gridCell(page, 'Beta')).toBeFocused();
    await pressShortcut(page, 'Alt+Shift+KeyR');
    await expect(
      page.getByRole('region', { name: 'Grid editor' }).locator('span[aria-live="polite"][aria-atomic="true"]'),
    ).toHaveText('Column A is now the header column.', { timeout: 10000 });
    await expect(grid.locator('th[scope]')).toHaveCount(0);
    await expect(grid.locator('[headers]')).toHaveCount(0);
    expect(await descriptionOf(gridCell(page, '2'), page)).toBe('Column header: Count, Row header: Beta');
    expect(await descriptionOf(gridCell(page, 'Hull'), page)).toBe('Column header: City, Row header: Delta');

    // Changed-only: across speaks Count only, down speaks Alpha only.
    await page.keyboard.press('ArrowRight');
    await expect(gridCell(page, '2')).toBeFocused();
    expect(await descriptionOf(gridCell(page, '2'), page)).toBe('Column header: Count');
    await page.keyboard.press('ArrowDown');
    await expect(gridCell(page, '1')).toBeFocused();
    expect(await descriptionOf(gridCell(page, '1'), page)).toBe('Row header: Alpha');

    // Insert a column to the left of Count from Gamma's Count cell,
    // mid-grid: every row shifts, including Delta below the focus.
    await page.keyboard.press('ArrowDown');
    await expect(gridCell(page, '3')).toBeFocused();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Grid cell actions' });
    await expect(menu).toBeVisible();
    // End reaches Delete column (the last item since 1.9.44); step
    // up past Delete row to Insert column to the left.
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(menu.getByRole('menuitem', { name: 'Insert column to the left' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(
      page.getByRole('region', { name: 'Grid editor' }).locator('span[aria-live="polite"][aria-atomic="true"]'),
    ).toHaveText('Inserted column to the left', { timeout: 10000 });
    await expect(grid).toHaveAttribute('aria-colcount', '4');
    const cellAt = (row: number, column: number) => grid.locator(`[data-row="${row}"][data-column="${column}"]`);
    await expect(cellAt(0, 2)).toHaveText(/Count/);
    await expect(cellAt(1, 2)).toHaveText('2');
    await expect(cellAt(2, 2)).toHaveText('1');
    await expect(cellAt(3, 2)).toHaveText('3');
    await expect(cellAt(4, 2)).toHaveText('4');
    await expect(cellAt(4, 3)).toHaveText('Hull');
    await expect(cellAt(4, 3)).toHaveAttribute('aria-colindex', '4');
    await expect(cellAt(3, 2)).toBeFocused();
    // The blank separator column withholds the row header across it;
    // the row coordinate speaks instead.
    expect(await descriptionOf(cellAt(3, 2) as ReturnType<typeof sheetCell>, page)).toBe('Column header: Count, Row 4');

    // Save, then reopen from Notes and Files: the persisted shape is
    // the shifted one, below-row content included.
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Grid "Plan" saved.', { timeout: 30000 });
    await expect
      .poll(() => readFileSync(path.join(paths.libraryDir, 'Recipes', 'Plan.grid.md'), 'utf8'), { timeout: 30000 })
      .toContain('| Delta |  | 4 | Hull |');
    await switchView(page, 'Control+3', async () =>
      page.getByRole('tabpanel').getByRole('grid', { name: 'Notes and files' }).count(),
    );
    const entry = page
      .getByRole('tabpanel')
      .getByRole('grid', { name: 'Notes and files' })
      .getByRole('gridcell', { name: 'Plan.grid.md', exact: true });
    await expect(entry).toBeVisible({ timeout: 30000 });
    await entry.focus();
    await page.keyboard.press('Enter');
    await expect(grid).toBeVisible({ timeout: 30000 });
    await expect(grid).toHaveAttribute('aria-colcount', '4', { timeout: 30000 });
    await expect(cellAt(4, 3)).toHaveText('Hull');
    await expect(cellAt(4, 2)).toHaveText('4');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
