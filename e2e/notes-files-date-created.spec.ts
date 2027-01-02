import { test, expect } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import { closeApp, dismissTutorial, launchApp, openNotebook, seedLibrary, waitForApp } from './helpers';

/**
 * Date Created and Last Updated columns in the Notes and Files grid:
 * Date Created sits to the right of Type, Last Updated directly to
 * its right; both show MM/DD/YYYY dates (birthtime and mtime) and
 * sort like Name when their headers are activated.
 */
test('the Notes and Files grid shows sortable Date Created and Last Updated columns', async () => {
  let app: ElectronApplication | null = null;
  const paths = seedLibrary([
    {
      name: 'Research',
      files: [
        { name: 'Alpha.md', content: '# Alpha\n' },
        { name: 'Beta.md', content: '# Beta\n' },
      ],
    },
  ]);
  try {
    const launched = await launchApp(paths.userDataDir);
    app = launched.app;
    const page = launched.page;
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await waitForApp(page);
    await dismissTutorial(page);
    await expect(page.getByRole('gridcell', { name: 'Research' })).toBeVisible({ timeout: 30000 });

    await openNotebook(page, 'Research');
    const grid = page.getByRole('grid', { name: 'Notes and files' });
    await expect(grid).toBeVisible({ timeout: 30000 });
    expect(await grid.getByRole('columnheader').allTextContents()).toEqual([
      'Name',
      'Type',
      'Date Created',
      'Last Updated',
    ]);
    const today = new Date();
    const todayText = `${String(today.getMonth() + 1).padStart(2, '0')}/${String(today.getDate()).padStart(2, '0')}/${today.getFullYear()}`;
    await expect(grid.getByRole('gridcell', { name: todayText, exact: true }).first()).toBeVisible({
      timeout: 30000,
    });
    const createdHeader = grid.getByRole('columnheader', { name: 'Date Created' });
    await expect(createdHeader).toHaveAttribute('aria-sort', 'none');
    await grid.getByRole('button', { name: 'Date Created' }).click();
    await expect(createdHeader).toHaveAttribute('aria-sort', 'ascending');
    await grid.getByRole('button', { name: 'Date Created' }).click();
    await expect(createdHeader).toHaveAttribute('aria-sort', 'descending');
    const updatedHeader = grid.getByRole('columnheader', { name: 'Last Updated' });
    await expect(updatedHeader).toHaveAttribute('aria-sort', 'none');
    await grid.getByRole('button', { name: 'Last Updated' }).click();
    await expect(updatedHeader).toHaveAttribute('aria-sort', 'ascending');
    await grid.getByRole('button', { name: 'Last Updated' }).click();
    await expect(updatedHeader).toHaveAttribute('aria-sort', 'descending');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
