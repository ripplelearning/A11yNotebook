import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import path from 'node:path';
import { readFileSync } from 'node:fs';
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
  type SeedPaths,
} from './helpers';

/**
 * 1.9.45 Area B, end to end in the real app: Ctrl+S was silent in
 * both the spreadsheet and the Cognitive Grid on the January 1,
 * 2027 retest, with no way to tell whether the edit had landed.
 * - The spreadsheet cell menu swallowed Ctrl+S (the Grid menu
 *   already let it through): with the menu open, Ctrl+S now saves,
 *   the edit reaches disk, and a second Ctrl+S announces already
 *   saved. Same for the Grid cell menu.
 * - Ctrl+S with nothing open announces cannot-save instead of
 *   falling through in silence.
 * - The save-confirmation region renders inside the tabpanel in
 *   main content, the placement of the delete confirmations that
 *   are heard, not outside <main> before the menu bar.
 * Whether a screen reader speaks these confirmations stays
 * Tristen's manual retest; these specs settle key routing, region
 * placement, announced text, and what lands on disk.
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
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await waitForApp(page);
  await dismissTutorial(page);
  return { app, page, paths, pageErrors };
}

test('Ctrl+S with nothing open announces cannot-save; the save region lives in the tabpanel', async () => {
  const { app, page, paths, pageErrors } = await launchSeeded();
  try {
    // Placement parity with the heard delete confirmations.
    await expect(page.getByRole('tabpanel').getByTestId('save-confirmation')).toHaveCount(1);
    await expect(page.getByRole('main').getByTestId('save-confirmation')).toHaveCount(1);

    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Cannot save: nothing is open to save.', {
      timeout: 30000,
    });
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('spreadsheet Ctrl+S with the cell menu open saves to disk, then announces already saved', async () => {
  const { app, page, paths, pageErrors } = await launchSeeded();
  try {
    await openNotebook(page, 'Data');
    await openGridEntry(page, 'Budget.csv');
    const amount = page.getByRole('gridcell', { name: '1200, B2', exact: true });
    await expect(amount).toBeVisible({ timeout: 30000 });

    // Make the sheet dirty, then open the cell menu: Ctrl+S there
    // used to stop in the menu — no save, no announcement.
    await amount.click();
    await page.keyboard.press('F2');
    const editor = page.getByRole('textbox', { name: '1200, B2' });
    await editor.fill('1300');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('gridcell', { name: '1300, B2', exact: true })).toBeVisible({
      timeout: 30000,
    });
    await page.getByRole('gridcell', { name: '1300, B2', exact: true }).click();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu', { name: 'Spreadsheet cell actions' })).toBeVisible({
      timeout: 30000,
    });

    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Saved Budget.csv.', { timeout: 30000 });
    await expect
      .poll(() => readFileSync(path.join(paths.libraryDir, 'Data', 'Budget.csv'), 'utf8'), { timeout: 30000 })
      .toContain('Rent,1300,Open');

    // The menu is still open; a second Ctrl+S announces already
    // saved in the live region instead of staying silent.
    await expect(page.getByRole('menu', { name: 'Spreadsheet cell actions' })).toBeVisible();
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Budget.csv is already saved.', { timeout: 30000 });
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Grid Ctrl+S with the cell menu open saves to disk, then announces already saved', async () => {
  const { app, page, paths, pageErrors } = await launchSeeded();
  try {
    await openNotebook(page, 'Recipes');
    await openGridEntry(page, 'Plan.grid.md');
    const editor = page.getByRole('region', { name: 'Grid editor' });
    // Standard header speech (seeded above): column A is the automatic
    // header column (1.9.45 Area A), so its cells are row headers.
    const beta = editor.getByRole('rowheader', { name: 'Beta', exact: true });
    await expect(beta).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('grid', { name: 'Editable grid' })).toHaveAttribute('aria-readonly', 'false', {
      timeout: 30000,
    });

    await beta.click();
    await page.keyboard.press('F2');
    const cellEditor = page.getByRole('textbox', { name: 'Edit row 1, column 1' });
    await cellEditor.fill('Gamma');
    await page.keyboard.press('Enter');
    const gamma = editor.getByRole('rowheader', { name: 'Gamma', exact: true });
    await expect(gamma).toBeVisible({ timeout: 30000 });
    await gamma.click();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu', { name: 'Grid cell actions' })).toBeVisible({ timeout: 30000 });

    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Grid "Plan" saved.', { timeout: 30000 });
    await expect
      .poll(() => readFileSync(path.join(paths.libraryDir, 'Recipes', 'Plan.grid.md'), 'utf8'), { timeout: 30000 })
      .toContain('| Gamma | 2 | York |');

    await expect(page.getByRole('menu', { name: 'Grid cell actions' })).toBeVisible();
    await pressShortcut(page, 'Control+S');
    await expect(saveConfirmation(page)).toContainText('Grid "Plan" is already saved.', { timeout: 30000 });
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
