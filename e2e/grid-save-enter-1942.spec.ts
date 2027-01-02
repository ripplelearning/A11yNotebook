import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  nativeMenuItemState,
  openGridEntry,
  openNotebook,
  pressShortcut,
  saveConfirmation,
  seedHeaderSpeech,
  seedLibrary,
  statusLine,
  switchView,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * 1.9.42 Area C, end to end in the real app:
 * - Ctrl+S saves a Cognitive Tools Grid: clean announces already
 *   saved, dirty saves, and an edit still open in a cell is
 *   committed first so the typed text is what reaches disk.
 * - Enter from a cell editor (Grid and spreadsheet) lands in the
 *   first column of the next row, growing a row at the bottom.
 * - Ctrl+S mid-edit in a spreadsheet commits before saving.
 * - Copying a spreadsheet file duplicates its header/dropdown
 *   sidecar entry, re-keyed for the renamed CSV.
 * Whether a screen reader speaks these confirmations stays
 * Tristen's manual retest; these specs settle focus, status text,
 * and what lands on disk.
 *
 * 1.9.44 Area C: a Grid opened from Notes and Files spoke nothing
 * on Ctrl+S (December 30, 2026 retest) — routing gated on the
 * Cognitive Tools tab while the workspace stayed mounted hidden
 * behind Notes and Files. Save confirmations now land in the
 * app-level confirmation region (polite, ~450 ms), not the status
 * bar, and Ctrl+S saves the open Grid from Notes and Files too.
 */

const GRID_SOURCE = '| Name | Count | City |\n| --- | --- | --- |\n| Beta | 2 | York |\n| Alpha | 1 | Bath |\n';
const CSV_SOURCE = 'Item,Amount,Status\nRent,1200,Open\nFood,300,Done\n';

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
  pageErrors: string[];
}

async function launchSeeded(): Promise<LaunchedApp> {
  const paths = seedLibrary([
    { name: 'Recipes', files: [{ name: 'Plan.grid.md', content: GRID_SOURCE }] },
    { name: 'Data', files: [{ name: 'Budget.csv', content: CSV_SOURCE }] },
  ]);
  seedHeaderSpeech(paths, 'standard');
  // A header assignment and a dropdown for the CSV, as a previous
  // session would have stored them in the sidecar.
  writeFileSync(
    path.join(paths.libraryDir, '.a11ynotebook', 'spreadsheet-headers.json'),
    JSON.stringify({
      'Data/Budget.csv': { Budget: { row: 0, column: 0, dropdowns: { '1:2': ['Open', 'Done'] } } },
    }),
    'utf8',
  );
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await waitForApp(page);
  await dismissTutorial(page);
  return { app, page, paths, pageErrors };
}

/** A Grid cell by accessible name, whatever header role it carries. */
function gridCell(page: Page, name: string) {
  const editor = page.getByRole('region', { name: 'Grid editor' });
  return editor
    .getByRole('gridcell', { name, exact: true })
    .or(editor.getByRole('columnheader', { name, exact: true }))
    .or(editor.getByRole('rowheader', { name, exact: true }));
}

/** A spreadsheet cell by its accessible name, spanning header roles. */
function sheetCell(page: Page, name: string) {
  return page
    .getByRole('gridcell', { name, exact: true })
    .or(page.getByRole('columnheader', { name, exact: true }))
    .or(page.getByRole('rowheader', { name, exact: true }));
}

test('Grid Ctrl+S: clean announces already saved, dirty saves, open edit commits first; editor Enter goes to the next row', async () => {
  const { app, page, paths, pageErrors } = await launchSeeded();
  try {
    await openNotebook(page, 'Recipes');
    await openGridEntry(page, 'Plan.grid.md');
    const grid = page.getByRole('grid', { name: 'Editable grid' });
    await expect(grid).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('columnheader', { name: 'Column 1: Name' })).toBeFocused({ timeout: 30000 });
    await expect(grid).toHaveAttribute('aria-readonly', 'false', { timeout: 30000 });
    // 1.9.45: the Grid button strip is hidden while the "Show
    // command/action buttons" setting is off (its default); Ctrl+S
    // below is the save path that remains.
    await expect(page.getByRole('button', { name: 'Save grid' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add row' })).toHaveCount(0);

    // Clean: Ctrl+S says so instead of staying silent, and the
    // native Save menu item is disabled while there is nothing to save.
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Grid "Plan" is already saved.', { timeout: 30000 });
    await expect
      .poll(async () => (await nativeMenuItemState(app, 'save-current-note')).enabled, { timeout: 30000 })
      .toBe(false);

    // Editor Enter from Count commits and lands in the first column
    // of the next row.
    await gridCell(page, '2').click();
    await page.keyboard.press('F2');
    const countEditor = page.getByRole('textbox', { name: 'Edit row 1, column 2' });
    await countEditor.fill('5');
    await page.keyboard.press('Enter');
    await expect(gridCell(page, '5')).toBeVisible();
    await expect(gridCell(page, 'Alpha')).toBeFocused();

    // Dirty: the Save command is enabled, and Ctrl+S writes the grid.
    await expect
      .poll(async () => (await nativeMenuItemState(app, 'save-current-note')).enabled, { timeout: 30000 })
      .toBe(true);
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Grid "Plan" saved.', { timeout: 30000 });
    expect(readFileSync(path.join(paths.libraryDir, 'Recipes', 'Plan.grid.md'), 'utf8')).toContain(
      '| Beta | 5 | York |',
    );

    // An edit still open in the cell: Ctrl+S commits it first, so
    // Gamma — not the old Beta — reaches disk, and focus returns
    // to the cell.
    await gridCell(page, 'Beta').click();
    await page.keyboard.press('F2');
    const betaEditor = page.getByRole('textbox', { name: 'Edit row 1, column 1' });
    await betaEditor.fill('Gamma');
    await pressShortcut(page, 'Control+S');
    await expect(gridCell(page, 'Gamma')).toBeFocused();
    // The status line still holds the previous save's identical
    // message, so poll the file itself for the committed text.
    await expect
      .poll(() => readFileSync(path.join(paths.libraryDir, 'Recipes', 'Plan.grid.md'), 'utf8'), { timeout: 30000 })
      .toContain('| Gamma | 5 | York |');
    await expect(saveConfirmation(page)).toContainText('Grid "Plan" saved.', { timeout: 30000 });

    // 1.9.44: make the grid dirty, go back to Notes and Files (the
    // workspace stays mounted hidden), and Ctrl+S there must save
    // the open Grid and announce it — this was the December 30,
    // 2026 silence. A second Ctrl+S there announces already saved.
    await gridCell(page, 'Gamma').click();
    await page.keyboard.press('F2');
    const gammaEditor = page.getByRole('textbox', { name: 'Edit row 1, column 1' });
    await gammaEditor.fill('Delta');
    await page.keyboard.press('Enter');
    await switchView(page, 'Control+3', async () =>
      page.getByRole('tabpanel').getByRole('grid', { name: 'Notes and files' }).count(),
    );
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Grid "Plan" saved.', { timeout: 30000 });
    await expect
      .poll(() => readFileSync(path.join(paths.libraryDir, 'Recipes', 'Plan.grid.md'), 'utf8'), { timeout: 30000 })
      .toContain('| Delta | 5 | York |');
    await expect
      .poll(async () => (await nativeMenuItemState(app, 'save-current-note')).enabled, { timeout: 30000 })
      .toBe(false);
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Grid "Plan" is already saved.', { timeout: 30000 });

    // Clean again after the save, still in Notes and Files: the Save
    // command disables (it tracks the open Grid, not the tab), and
    // Ctrl+S announces already saved.
    await expect
      .poll(async () => (await nativeMenuItemState(app, 'save-current-note')).enabled, { timeout: 30000 })
      .toBe(false);
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Grid "Plan" is already saved.', { timeout: 30000 });
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('spreadsheet Ctrl+S mid-edit commits first, editor Enter goes to the next row, and a file copy keeps headers and dropdowns', async () => {
  const { app, page, paths, pageErrors } = await launchSeeded();
  try {
    await openNotebook(page, 'Data');
    await openGridEntry(page, 'Budget.csv');
    await expect(sheetCell(page, 'Rent, A2')).toBeVisible({ timeout: 30000 });

    // Clean: Ctrl+S announces already saved instead of the silence
    // a clean spreadsheet used to return (1.9.44 Area C).
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Budget.csv is already saved.', { timeout: 30000 });

    // Ctrl+S with the edit still open writes the typed value.
    await sheetCell(page, '1200, B2').click();
    await page.keyboard.press('F2');
    const amountEditor = page.getByRole('textbox', { name: '1200, B2' });
    await amountEditor.fill('1300');
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Saved Budget.csv.', { timeout: 30000 });
    await expect(sheetCell(page, '1300, B2')).toBeFocused();
    expect(readFileSync(path.join(paths.libraryDir, 'Data', 'Budget.csv'), 'utf8')).toContain('Rent,1300,Open');

    // Editor Enter from B2 lands in the first column of the next row.
    await page.keyboard.press('F2');
    const secondEditor = page.getByRole('textbox', { name: '1300, B2' });
    await secondEditor.fill('1400');
    await page.keyboard.press('Enter');
    await expect(sheetCell(page, '1400, B2')).toBeVisible();
    await expect(sheetCell(page, 'Food, A3')).toBeFocused();

    // Editor Enter in the last row grows a row and lands in A4.
    await sheetCell(page, '300, B3').click();
    await page.keyboard.press('F2');
    const lastEditor = page.getByRole('textbox', { name: '300, B3' });
    await lastEditor.fill('350');
    await page.keyboard.press('Enter');
    await expect(sheetCell(page, 'empty, A4')).toBeFocused();
    // 1.9.44: growth announcements are suppressed so they
    // cannot race the landing cell readout.
    await expect(statusLine(page)).not.toContainText('Row 4 added.');
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Saved Budget.csv.', { timeout: 30000 });

    // Copy the file in Notes and Files: the duplicate keeps the
    // header assignment and dropdown, re-keyed to its new name.
    await switchView(page, 'Control+3', async () =>
      page.getByRole('tabpanel').getByRole('grid', { name: 'Notes and files' }).count(),
    );
    const entry = page
      .getByRole('tabpanel')
      .getByRole('grid', { name: 'Notes and files' })
      .getByRole('gridcell', { name: 'Budget.csv', exact: true });
    await expect(entry).toBeVisible({ timeout: 30000 });
    await entry.click();
    await expect(entry).toBeFocused();
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied Budget.csv.', { timeout: 30000 });
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Copied Budget.csv as Budget copy.csv into Data.', {
      timeout: 30000,
    });
    const sidecar = JSON.parse(
      readFileSync(path.join(paths.libraryDir, '.a11ynotebook', 'spreadsheet-headers.json'), 'utf8'),
    ) as Record<string, unknown>;
    // The copy carries the header sets (rows/columns) with the
    // legacy row/column dual-written for older builds, and the
    // seeded legacy option array migrates to a definition object
    // with the default label on its way through the copy.
    expect(sidecar['Data/Budget copy.csv']).toEqual({
      'Budget copy': {
        row: 0,
        rows: [0],
        column: 0,
        columns: [0],
        dropdowns: { '1:2': { options: ['Open', 'Done'], defaultValue: 'Select' } },
      },
    });

    // The copied dropdown works in the duplicate.
    await openGridEntry(page, 'Budget copy.csv');
    await expect(sheetCell(page, 'Open, C2, has dropdown')).toBeVisible({ timeout: 30000 });
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
