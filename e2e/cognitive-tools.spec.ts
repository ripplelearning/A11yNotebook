import { test, expect } from '@playwright/test';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  openNotebook,
  pressShortcut,
  seedHeaderSpeech,
  seedLibrary,
  statusLine,
  switchView,
  waitForApp,
} from './helpers';

// Area G (1.9.38): a Grid is created as a .grid.md file in the chosen
// notebook, shows in Notes and Files with type Grid, root cognitive
// tools are grid-visible with a move offer, and Alt+Shift+C/R assign
// headers in a Cognitive Tools grid.
test('Grid creation saves .grid.md in the current notebook and root tools can move', async () => {
  const paths = seedLibrary([
    { name: 'Recipes', files: [{ name: 'Plan.md', content: '# Plan\n' }] },
    { name: 'Templates', files: [{ name: 'Meeting.md', content: '# Meeting\n' }] },
  ]);
  seedHeaderSpeech(paths, 'standard');
  writeFileSync(
    path.join(paths.libraryDir, 'Loose.grid.md'),
    '| Name | Count |\n| --- | --- |\n| Alpha | 1 |\n',
    'utf8',
  );
  const { app, page } = await launchApp(paths.userDataDir);
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await openNotebook(page, 'Recipes');

    // The root Grid is visible in its own grid, with the move offer.
    const rootGrid = page.getByRole('grid', { name: 'Library root cognitive tools' });
    await expect(rootGrid.getByRole('gridcell', { name: 'Loose.grid.md' })).toBeVisible({ timeout: 30000 });
    await expect(rootGrid.getByRole('gridcell', { name: 'Grid', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Move it to a notebook…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Move library root cognitive tools' });
    await expect(dialog.getByLabel('Destination notebook')).toHaveValue('Recipes');
    await expect(dialog.getByLabel('Destination notebook')).toBeFocused();
    await dialog.getByRole('button', { name: 'Move', exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30000 });
    await expect(statusLine(page)).toHaveText('Moved 1 cognitive tool from the library root to Recipes.', {
      timeout: 10000,
    });
    expect(existsSync(path.join(paths.libraryDir, 'Recipes', 'Loose.grid.md'))).toBe(true);
    expect(existsSync(path.join(paths.libraryDir, 'Loose.grid.md'))).toBe(false);

    // Create a Grid: Save in preselects the current notebook.
    await switchView(page, 'Control+7', async () => page.getByRole('heading', { name: /Cognitive Tools/ }).count());
    await pressShortcut(page, 'Control+N');
    const typeSelect = page.getByRole('combobox', { name: 'New asset type' });
    await expect(typeSelect).toBeFocused();
    await typeSelect.selectOption('markdown-grid');
    await page.getByRole('textbox', { name: 'New asset name' }).fill('Shopping');
    await expect(page.getByRole('combobox', { name: 'Save in' })).toHaveValue('Recipes');
    await page.getByRole('button', { name: 'Create asset' }).click();
    await expect(statusLine(page)).toHaveText('Created Grid "Shopping" in Recipes.', { timeout: 10000 });
    expect(existsSync(path.join(paths.libraryDir, 'Recipes', 'Shopping.grid.md'))).toBe(true);
    await expect(page.getByRole('combobox', { name: 'Asset file' })).toBeFocused();

    // Alt+Shift+R adds column B as a header column in the Cognitive
    // grid; column A is already the automatic header column (1.9.45).
    // The confirmation lands in the grid's polite confirmation
    // region, cleared immediately and set ~450 ms after focus
    // returns so it queues behind the cell readout (December 28,
    // 2026 retest: the assertive region was cancelled by it).
    const header = page.getByRole('columnheader', { name: 'Column 2: Column 2' });
    await header.click();
    await pressShortcut(page, 'Alt+Shift+R');
    await expect(
      page.getByRole('region', { name: 'Grid editor' }).locator('span[aria-live="polite"][aria-atomic="true"]'),
    ).toHaveText('Column B is now a header column. Header columns are columns A and B.', { timeout: 10000 });

    // Back in Notes and Files, both Grids show type Grid.
    await switchView(page, 'Control+3', async () =>
      page.getByRole('tabpanel').getByRole('grid', { name: 'Notes and files' }).count(),
    );
    const grid = page.getByRole('tabpanel').getByRole('grid', { name: 'Notes and files' });
    await expect(grid.getByRole('gridcell', { name: 'Shopping.grid.md' })).toBeVisible({ timeout: 30000 });
    await expect(grid.getByRole('gridcell', { name: 'Loose.grid.md' })).toBeVisible();
    await expect(grid.getByRole('gridcell', { name: 'Grid', exact: true })).toHaveCount(2);
  } finally {
    await closeApp(app, paths);
  }
});
