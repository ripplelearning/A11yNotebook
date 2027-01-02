import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import * as XLSX from 'xlsx';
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
} from './helpers';

/**
 * 1.9.44 Area A: concise header speech is the default on both
 * surfaces, keyboard-only in the real app. The focused cell's
 * accessible name carries the changed header first; cells are plain
 * grid cells with no header description and no position indexes.
 * Whether NVDA speaks exactly this, with nothing appended, stays
 * Tristen's manual retest; these specs assert the DOM and focus.
 * The standard setting's markup is pinned by the older header specs,
 * which seed standard header speech.
 */

function buildWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const budget = XLSX.utils.aoa_to_sheet([
    ['Item', 'Cost'],
    ['Rent', '1200'],
    ['Food', '300'],
  ]);
  XLSX.utils.book_append_sheet(wb, budget, 'Budget');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function focusedName(page: Page) {
  return page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
}

test('spreadsheet: concise labels across, down, and on Enter, on plain grid cells', async () => {
  const paths = seedLibrary([{ name: 'Data', files: [{ name: 'Budget.xlsx', content: buildWorkbook() }] }]);
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await openNotebook(page, 'Data');
    await openGridEntry(page, 'Budget.xlsx');
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    await expect(page.getByRole('gridcell', { name: 'Item, A1', exact: true })).toBeFocused({ timeout: 30000 });

    const grid = page.getByRole('grid', { name: 'Budget — 3 rows' });
    await expect(grid.locator('th')).toHaveCount(0);
    await expect(grid.locator('[aria-describedby]')).toHaveCount(0);
    await expect(grid.locator('[aria-rowindex], [aria-colindex]')).toHaveCount(0);
    await expect(grid).not.toHaveAttribute('aria-rowcount');
    await expect(grid).not.toHaveAttribute('aria-colcount');

    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedName(page)).toBe('Cost, B1');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => focusedName(page)).toBe('Rent, 1200, B2');
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => focusedName(page)).toBe('Rent, A2');
    // Across: the new column header, the value, the coordinate.
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedName(page)).toBe('Cost, 1200, B2');
    // Down: the new row header, the value, the coordinate.
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => focusedName(page)).toBe('Food, 300, B3');
    // Enter to the first column of the next row grows a row and
    // lands silently: no added-row announcement races the readout.
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect.poll(() => focusedName(page)).toBe('Food, row 3');
    await page.keyboard.press('Enter');
    // The grown trailing blank row keeps its column headers, each
    // cell with its own coordinate (1.9.45).
    await expect.poll(() => focusedName(page)).toBe('Item, empty, A4');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedName(page)).toBe('Cost, empty, B4');
    await expect(statusLine(page)).not.toContainText('added.');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('grid: concise labels with column and row numbers, on plain grid cells', async () => {
  const source = '| Name | Count | City |\n| --- | --- | --- |\n| Beta | 2 | York |\n| Alpha | 1 | Bath |\n';
  const paths = seedLibrary([{ name: 'Recipes', files: [{ name: 'Plan.grid.md', content: source }] }]);
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await waitForApp(page);
    await expect(page.getByRole('gridcell', { name: 'Recipes', exact: true })).toBeVisible({ timeout: 30000 });
    await dismissTutorial(page);
    await page.getByRole('gridcell', { name: 'Recipes', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Items in Recipes', { exact: true })).toBeVisible({ timeout: 30000 });
    const entry = page
      .getByRole('tabpanel')
      .getByRole('grid', { name: 'Notes and files' })
      .getByRole('gridcell', { name: 'Plan.grid.md', exact: true });
    await expect(entry).toBeVisible({ timeout: 30000 });
    await entry.focus();
    await page.keyboard.press('Enter');
    const editor = page.getByRole('region', { name: 'Grid editor' });
    await expect(editor.getByRole('gridcell', { name: 'Name, column 1', exact: true })).toBeFocused({
      timeout: 30000,
    });
    await expect(editor.locator('th')).toHaveCount(0);
    await expect(editor.locator('[aria-describedby]')).toHaveCount(0);
    await expect(editor.locator('[aria-rowindex], [aria-colindex], [aria-sort]')).toHaveCount(0);

    // No assignment step: row 1 and column A are automatic headers
    // (1.9.45), and every data cell already carries a static label.
    await expect(editor.getByRole('gridcell', { name: 'Bath, row 2, column 3', exact: true })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => focusedName(page)).toBe('Beta, row 1');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedName(page)).toBe('Count, 2, column 2');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => focusedName(page)).toBe('Alpha, 1, row 2');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedName(page)).toBe('City, Bath, column 3');
    // Enter grows a trailing blank row at the bottom, lands
    // silently, and the blank row keeps its column header.
    await page.keyboard.press('Enter');
    await expect.poll(() => focusedName(page)).toBe('Name, empty, row 3, column 1');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedName(page)).toBe('Count, empty, column 2');
    await expect(statusLine(page)).not.toContainText('added.');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('settings: standard table headers can be chosen and persists', async () => {
  const paths = seedLibrary([{ name: 'Data', files: [{ name: 'Budget.xlsx', content: buildWorkbook() }] }]);
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    for (let attempt = 0; attempt < 6; attempt++) {
      if ((await page.getByRole('dialog', { name: 'Settings' }).count()) > 0) break;
      await pressShortcut(page, 'Control+Alt+S');
      await page.waitForTimeout(500);
    }
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible({ timeout: 30000 });
    const select = dialog.getByLabel(/Spreadsheet and grid header speech/);
    await expect(select).toHaveValue('concise');
    await select.selectOption('standard');
    await dialog.getByRole('button', { name: 'Save settings' }).click();
    await expect(dialog).toHaveCount(0);

    await openNotebook(page, 'Data');
    await openGridEntry(page, 'Budget.xlsx');
    await expect(page.locator('table caption')).toContainText('Budget — 3 rows', { timeout: 30000 });
    // Standard markup is back: header cells carry header roles.
    await expect(page.getByRole('columnheader', { name: 'Cost, B1', exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect(page.getByRole('rowheader', { name: 'Rent, A2', exact: true })).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
