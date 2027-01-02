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
  seedHeaderSpeech,
  seedLibrary,
  statusLine,
  waitForApp,
} from './helpers';

/**
 * 1.9.42 Area A keyboard specs: multiple tables per sheet (header
 * rows separated by a blank row), describedby headers, polite
 * delayed focus-first confirmations with the sequence asserted, and
 * insert focus following the original content. Whether NVDA speaks
 * the headers and confirmations stays Tristen's manual retest; these
 * assert the DOM, focus, and timing mechanisms speech depends on.
 */

function buildTwoTableWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const budget = XLSX.utils.aoa_to_sheet([
    ['Item', 'Cost'],
    ['Rent', '1200'],
    ['', ''],
    ['Month', 'Total'],
    ['January', '1500'],
  ]);
  XLSX.utils.book_append_sheet(wb, budget, 'Budget');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function cell(page: Page, name: string) {
  return page
    .getByRole('gridcell', { name, exact: true })
    .or(page.getByRole('columnheader', { name, exact: true }))
    .or(page.getByRole('rowheader', { name, exact: true }));
}

async function cellDescription(page: Page, name: string): Promise<string> {
  const describedBy = await cell(page, name).getAttribute('aria-describedby');
  if (!describedBy) return '';
  const texts: string[] = [];
  for (const id of describedBy.split(' ')) {
    texts.push((await page.locator(`[id="${id}"]`).textContent()) ?? '');
  }
  return texts.join(', ');
}

function confirmationRegion(page: Page) {
  return page.locator('span[aria-live="polite"][aria-atomic="true"]');
}

test('spreadsheet: second table header row, described headers, confirmation sequence, insert focus', async () => {
  const paths = seedLibrary([{ name: 'Data', files: [{ name: 'Budget.xlsx', content: buildTwoTableWorkbook() }] }]);
  seedHeaderSpeech(paths, 'standard');
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await openNotebook(page, 'Data');
    await openGridEntry(page, 'Budget.xlsx');
    await expect(page.locator('table caption')).toContainText('Budget — 5 rows', { timeout: 30000 });
    await expect(cell(page, 'Item, A1')).toBeFocused({ timeout: 30000 });

    // Two tables from the start: header cells are native th with no
    // scope, so the first table's headers cannot claim the second
    // table's cells; describedby names each cell's own headers.
    const grid = page.getByRole('grid', { name: 'Budget — 5 rows' });
    await expect(grid.locator('th')).not.toHaveCount(0);
    await expect(grid.locator('th[scope]')).toHaveCount(0);

    // Record focus and confirmation-region mutations with timestamps
    // so the sequence (focus first, clear, set ~450 ms later) is
    // asserted, not just the eventual text.
    await page.evaluate(() => {
      const log: { time: number; kind: string; text: string }[] = [];
      (window as unknown as { __headerLog: typeof log }).__headerLog = log;
      document.addEventListener(
        'focusin',
        (event) => {
          const target = event.target as HTMLElement;
          log.push({ time: performance.now(), kind: 'focus', text: target.getAttribute('aria-label') ?? '' });
        },
        true,
      );
      const region = document.querySelector('span[aria-live="polite"][aria-atomic="true"]');
      if (region) {
        new MutationObserver(() => {
          log.push({ time: performance.now(), kind: 'region', text: region.textContent ?? '' });
        }).observe(region, { childList: true, characterData: true, subtree: true });
      }
    });

    // Arrow to the second table's header row and assign it.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, 'Month, A4')).toBeFocused();
    await pressShortcut(page, 'Alt+Shift+KeyC');
    await expect(confirmationRegion(page)).toHaveText('Row 4 is now a header row. Header rows are rows 1 and 4.', {
      timeout: 30000,
    });
    await expect(cell(page, 'Month, A4')).toBeFocused();

    const log = await page.evaluate(
      () => (window as unknown as { __headerLog: { time: number; kind: string; text: string }[] }).__headerLog,
    );
    const setEntry = log.find((entry) => entry.kind === 'region' && entry.text.includes('Row 4 is now'));
    expect(setEntry).toBeDefined();
    const clearEntry = [...log].reverse().find((entry) => entry.kind === 'region' && entry.text === '');
    // Focus landed on the remounted header cell before the region
    // text was set, and the set came at least 400 ms after the clear.
    const focusEntry = log.find(
      (entry) => entry.kind === 'focus' && entry.text === 'Month, A4' && entry.time <= (setEntry?.time ?? 0),
    );
    expect(focusEntry).toBeDefined();
    if (clearEntry && setEntry) {
      expect(setEntry.time - clearEntry.time).toBeGreaterThanOrEqual(400);
    }

    // Multi-table: no scope anywhere, each cell described by its
    // own table's headers, separator row described by coordinates.
    await expect(grid.locator('th[scope]')).toHaveCount(0);
    await expect(grid.locator('[headers]')).toHaveCount(0);
    expect(await cellDescription(page, '1500, B5')).toContain('Column header: Total');
    expect(await cellDescription(page, '1200, B2')).toContain('Column header: Cost');
    expect(await cellDescription(page, 'empty, B3')).toBe('Column B, Row 3');

    // Insert row above the January row: focus follows the content.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, '1500, B5')).toBeFocused();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Spreadsheet cell actions' });
    await expect(menu.getByRole('menuitem', { name: 'Insert row above' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(confirmationRegion(page)).toHaveText('Inserted row above', { timeout: 30000 });
    await expect(cell(page, '1500, B6')).toBeFocused();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('grid: second header row gates Space-sort, removal announces', async () => {
  const source = '| Item | Cost |\n| --- | --- |\n| Rent | 1200 |\n|  |  |\n| Month | Total |\n| January | 1500 |\n';
  const paths = seedLibrary([{ name: 'Recipes', files: [{ name: 'Plan.grid.md', content: source }] }]);
  seedHeaderSpeech(paths, 'standard');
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
    await expect(editor.getByRole('columnheader', { name: 'Column 1: Item' })).toBeFocused({ timeout: 30000 });

    // Assign the second table's header row (row 4 of the grid).
    for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowDown');
    // Month is in column A, the automatic header column (1.9.45),
    // so in standard mode it is a rowheader before row 4 is assigned.
    await expect(editor.getByRole('rowheader', { name: 'Month' })).toBeFocused();
    await pressShortcut(page, 'Alt+Shift+KeyC');
    await expect(editor.locator('span[aria-live="polite"][aria-atomic="true"]')).toHaveText(
      'Row 4 is now a header row. Header rows are rows 1 and 4.',
      { timeout: 30000 },
    );
    await expect(editor.getByRole('columnheader', { name: 'Month' })).toBeFocused();

    // Space-sort is gated with the reason, so it cannot scramble the
    // other table.
    for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowUp');
    await expect(editor.getByRole('columnheader', { name: 'Column 1: Item' })).toBeFocused();
    await page.keyboard.press('Space');
    await expect(statusLine(page)).toContainText('Sorting is unavailable', { timeout: 30000 });

    // Removing the extra header row announces the removal.
    for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowDown');
    await expect(editor.getByRole('columnheader', { name: 'Month' })).toBeFocused();
    await pressShortcut(page, 'Alt+Shift+KeyC');
    await expect(editor.locator('span[aria-live="polite"][aria-atomic="true"]')).toHaveText(
      'Row 4 is no longer a header row. Row 1 is the header row.',
      { timeout: 30000 },
    );
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
