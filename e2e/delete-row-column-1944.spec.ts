import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import * as XLSX from 'xlsx';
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
  saveConfirmation,
  seedHeaderSpeech,
  seedLibrary,
  waitForApp,
} from './helpers';

/**
 * 1.9.44 Area B: Delete row / Delete column on the cell context
 * menu, keyboard driven, in a spreadsheet and a Cognitive Tools
 * Grid alike. Focus lands on the cell below (or right), the polite
 * confirmation follows, undo and redo are exact, and the deleted
 * shape is what saves. Cells are located by data-row/data-column
 * and text, not accessible name, so this spec does not depend on
 * the exact cell speech format. Standard header speech is seeded
 * because aria-rowcount/aria-colcount render only in that mode;
 * concise grids omit them (1.9.44 Area A). Whether NVDA speaks the readout
 * and confirmation stays Tristen's manual retest.
 */

function buildWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const budget = XLSX.utils.aoa_to_sheet([
    ['Item', 'Cost', 'Note'],
    ['Rent', '1200', 'x'],
    ['Food', '300', 'y'],
    ['Travel', '900', 'z'],
  ]);
  XLSX.utils.book_append_sheet(wb, budget, 'Budget');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function confirmation(page: Page, text: string) {
  return page.locator('span[aria-live="polite"][aria-atomic="true"]').filter({ hasText: text });
}

test('spreadsheet: Delete row from the cell menu by keyboard, undo, redo, and save', async () => {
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
    // The grid's accessible name carries its row count, which the
    // delete changes; match the shape, not the count.
    const grid = page.getByRole('grid', { name: /^Budget — \d+ rows$/ });
    await expect(grid).toBeVisible({ timeout: 30000 });
    const cellAt = (row: number, column: number) => grid.locator(`[data-row="${row}"][data-column="${column}"]`);
    await expect(cellAt(0, 0)).toBeFocused({ timeout: 30000 });

    // To Food's Cost cell, then Delete row from the menu by keyboard:
    // Insert row above is first, Delete row is two items down.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(cellAt(2, 1)).toBeFocused();
    await expect(cellAt(2, 1)).toHaveText('300');
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Spreadsheet cell actions' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Delete row' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    // Travel shifted up into Food's place; focus landed below the
    // deleted row, and the confirmation followed.
    await expect(grid).toHaveAttribute('aria-rowcount', '3');
    await expect(cellAt(2, 0)).toHaveText('Travel');
    await expect(cellAt(2, 1)).toBeFocused();
    await expect(cellAt(2, 1)).toHaveText('900');
    await expect(confirmation(page, 'Deleted row 3.')).toHaveText('Deleted row 3.', { timeout: 10000 });

    // Undo restores the row and the selection; redo reapplies.
    await pressShortcut(page, 'Control+Z');
    await expect(grid).toHaveAttribute('aria-rowcount', '4');
    await expect(cellAt(2, 1)).toBeFocused();
    await expect(cellAt(2, 1)).toHaveText('300');
    await pressShortcut(page, 'Control+Shift+Z');
    await expect(grid).toHaveAttribute('aria-rowcount', '3');
    await expect(cellAt(2, 1)).toHaveText('900');

    // The deleted shape is what saves to disk.
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Saved Budget.xlsx.', { timeout: 30000 });
    await expect
      .poll(
        () => {
          const saved = parseXlsxWorkbook(readFileSync(path.join(paths.libraryDir, 'Data', 'Budget.xlsx')));
          return saved.sheets[0].rows.map((row) => row.map((cell) => cell.text));
        },
        { timeout: 30000 },
      )
      .toEqual([
        ['Item', 'Cost', 'Note'],
        ['Rent', '1200', 'x'],
        ['Travel', '900', 'z'],
      ]);
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

const GRID_SOURCE =
  '| Name | Count | City |\n| --- | --- | --- |\n| Beta | 2 | York |\n| Alpha | 1 | Bath |\n| Gamma | 3 | Kent |\n';

test('grid: Delete row and Delete column from the cell menu by keyboard, row 1 guard, undo, and save', async () => {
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
    const cellAt = (row: number, column: number) => grid.locator(`[data-row="${row}"][data-column="${column}"]`);
    await expect(cellAt(0, 0)).toBeFocused({ timeout: 30000 });
    const gridConfirmation = page
      .getByRole('region', { name: 'Grid editor' })
      .locator('span[aria-live="polite"][aria-atomic="true"]');

    // Row 1 is the structural columns row: Delete row there says so
    // and changes nothing, focus back on the header cell.
    await page.keyboard.press('Shift+F10');
    let menu = page.getByRole('menu', { name: 'Grid cell actions' });
    await expect(menu).toBeVisible();
    for (let step = 0; step < 5; step += 1) await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Delete row' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(grid).toHaveAttribute('aria-rowcount', '4');
    await expect(cellAt(0, 0)).toBeFocused();
    await expect(gridConfirmation).toHaveText('Row 1 holds the column headers and cannot be deleted.', {
      timeout: 10000,
    });

    // Delete Alpha's row from its Count cell: End reaches Delete
    // column, ArrowUp steps to Delete row.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(cellAt(2, 1)).toBeFocused();
    await expect(cellAt(2, 1)).toHaveText('1');
    await page.keyboard.press('Shift+F10');
    menu = page.getByRole('menu', { name: 'Grid cell actions' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('End');
    await expect(menu.getByRole('menuitem', { name: 'Delete column' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(menu.getByRole('menuitem', { name: 'Delete row' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(grid).toHaveAttribute('aria-rowcount', '3');
    await expect(cellAt(2, 0)).toHaveText('Gamma');
    await expect(cellAt(2, 1)).toBeFocused();
    await expect(cellAt(2, 1)).toHaveText('3');
    await expect(gridConfirmation).toHaveText('Deleted row 3.', { timeout: 10000 });

    // Undo restores Alpha and the selection; redo reapplies.
    await pressShortcut(page, 'Control+Z');
    await expect(grid).toHaveAttribute('aria-rowcount', '4');
    await expect(cellAt(2, 1)).toHaveText('1');
    await pressShortcut(page, 'Control+Shift+Z');
    await expect(grid).toHaveAttribute('aria-rowcount', '3');
    await expect(cellAt(2, 1)).toHaveText('3');

    // Delete column A, the automatic header column: the
    // confirmation says it was a header column (1.9.45). Undo
    // restores it before the Count delete below.
    await page.keyboard.press('ArrowLeft');
    await expect(cellAt(2, 0)).toBeFocused();
    await expect(cellAt(2, 0)).toHaveText('Gamma');
    await page.keyboard.press('Shift+F10');
    menu = page.getByRole('menu', { name: 'Grid cell actions' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('End');
    await expect(menu.getByRole('menuitem', { name: 'Delete column' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(grid).toHaveAttribute('aria-colcount', '2');
    await expect(gridConfirmation).toHaveText('Deleted column 1, which was a header column.', {
      timeout: 10000,
    });
    await pressShortcut(page, 'Control+Z');
    await expect(grid).toHaveAttribute('aria-colcount', '3');
    // Undo restores the selection the delete was invoked from.
    await expect(cellAt(2, 0)).toBeFocused();

    // Delete the Count column from its header cell; focus lands
    // right, on the City header, and the confirmation names the
    // column by number.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(cellAt(0, 1)).toBeFocused();
    await page.keyboard.press('Shift+F10');
    menu = page.getByRole('menu', { name: 'Grid cell actions' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('End');
    await expect(menu.getByRole('menuitem', { name: 'Delete column' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(grid).toHaveAttribute('aria-colcount', '2');
    await expect(cellAt(0, 1)).toBeFocused();
    await expect(cellAt(0, 1)).toHaveText(/City/);
    await expect(gridConfirmation).toHaveText('Deleted column 2.', { timeout: 10000 });

    // The deleted shape is what saves to disk.
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Grid "Plan" saved.', { timeout: 30000 });
    await expect
      .poll(() => readFileSync(path.join(paths.libraryDir, 'Recipes', 'Plan.grid.md'), 'utf8'), { timeout: 30000 })
      .toContain('| Gamma | Kent |');
    const savedGrid = readFileSync(path.join(paths.libraryDir, 'Recipes', 'Plan.grid.md'), 'utf8');
    expect(savedGrid).toContain('| Name | City |');
    expect(savedGrid).not.toContain('Alpha');
    expect(savedGrid).not.toContain('Count');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
