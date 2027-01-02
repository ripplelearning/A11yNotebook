import { test, expect } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  openGridEntry,
  openNotebook,
  seedLibrary,
  seedSettings,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * 1.9.45 Area C item 6: the "Show command/action buttons in the UI"
 * setting reaches the Grid editor and the spreadsheet. Checked, both
 * button strips show in the real app. Unchecked is the default: the
 * spreadsheet strip's absence and Ctrl+S saving in its place are
 * pinned in spreadsheet-grid.spec.ts and verification.spec.ts, and
 * the Grid strip's absence plus the surviving cell menu in
 * src/test/command-buttons-1945.test.tsx.
 */

const GRID_SOURCE = '| Name | Count |\n| --- | --- |\n| Beta | 2 |\n| Alpha | 1 |\n';
const CSV_SOURCE = 'Item,Amount\nRent,1200\nFood,300\n';

async function launchChecked(): Promise<{
  app: ElectronApplication;
  page: Awaited<ReturnType<typeof launchApp>>['page'];
  paths: SeedPaths;
  pageErrors: string[];
}> {
  const paths = seedLibrary([
    { name: 'Recipes', files: [{ name: 'Plan.grid.md', content: GRID_SOURCE }] },
    { name: 'Data', files: [{ name: 'Budget.csv', content: CSV_SOURCE }] },
  ]);
  seedSettings(paths, { headerSpeech: 'standard', showCommandButtons: true });
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await waitForApp(page);
  await dismissTutorial(page);
  return { app, page, paths, pageErrors };
}

test('checked: the Grid editor shows its command buttons', async () => {
  const { app, page, paths, pageErrors } = await launchChecked();
  try {
    await openNotebook(page, 'Recipes');
    await openGridEntry(page, 'Plan.grid.md');
    await expect(page.getByRole('grid', { name: 'Editable grid' })).toBeVisible({ timeout: 30000 });
    for (const name of ['Add row', 'Delete selected row', 'Add column', 'Delete selected column', 'Save grid']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible({ timeout: 30000 });
    }
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('checked: the spreadsheet shows its command buttons', async () => {
  const { app, page, paths, pageErrors } = await launchChecked();
  try {
    await openNotebook(page, 'Data');
    await openGridEntry(page, 'Budget.csv');
    await expect(page.getByRole('button', { name: 'Save spreadsheet (Ctrl+S)' })).toBeVisible({
      timeout: 30000,
    });
    await expect(page.getByRole('button', { name: 'Add row', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add column', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Delete row \d+$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Delete column [A-Z]+$/ })).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
