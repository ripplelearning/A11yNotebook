import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { closeApp, dismissTutorial, launchApp, openNotebook, pressShortcut, seedLibrary, switchView, waitForApp, type SeedPaths } from './helpers';

/**
 * Regression test for the PR #287 Windows CI failure: the tree-note
 * context menu has ~20 items, so on a short window it is taller than
 * the viewport and the bottom items ('Create reminder',
 * 'Edit tags and metadata…') sat outside the viewport, where no mouse
 * click could reach them.
 * The menu is now capped at the viewport height and scrolls inside
 * itself, and keyboard focus scrolls the focused item into view.
 */

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
}

async function launchSmallGridApp(): Promise<LaunchedApp> {
  const paths = seedLibrary([
    {
      name: 'Archive',
      files: [
        { name: 'Guide.md', content: '# Guide\n\nArchive guide.\n' },
        { name: 'Report.csv', content: 'a,b\n1,2\n' },
        { name: 'Example.url', content: '[InternetShortcut]\nURL=https://example.com\n' },
      ],
    },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  // Shorter than the ~740px the full tree-note menu needs: on the
  // default window the menu fits and this overflow is never exercised.
  await page.setViewportSize({ width: 1024, height: 600 });
  await waitForApp(page);
  await dismissTutorial(page);
  await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
  await openNotebook(page, 'Archive');
  const cell = page.getByRole('gridcell', { name: 'Guide.md', exact: true });
  await expect(cell).toBeVisible({ timeout: 30000 });
  await cell.click();
  await expect(cell).toBeFocused();
  await cell.click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible({ timeout: 5000 });
  return { app, page, paths };
}

test('short window: the bottom menu item is reachable by mouse click', async () => {
  const { app, page, paths } = await launchSmallGridApp();
  try {
    const viewportHeight = await page.evaluate(() => window.innerHeight);
    const menuBox = await page.getByRole('menu').boundingBox();
    expect(menuBox).not.toBeNull();
    // The menu stays inside the window instead of overflowing it.
    expect(menuBox!.y).toBeGreaterThanOrEqual(0);
    expect(menuBox!.y + menuBox!.height).toBeLessThanOrEqual(viewportHeight);
    await page.getByRole('menuitem', { name: 'Create task' }).click();
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await expect(dialog).toBeVisible({ timeout: 5000 });
  } finally {
    await closeApp(app, paths);
  }
});

test('short window: End focuses the last item and scrolls it into view', async () => {
  const { app, page, paths } = await launchSmallGridApp();
  try {
    await pressShortcut(page, 'End');
    const last = page.getByRole('menuitem', { name: 'Edit tags and metadata…' });
    await expect(last).toBeFocused();
    const viewportHeight = await page.evaluate(() => window.innerHeight);
    const itemBox = await last.boundingBox();
    expect(itemBox).not.toBeNull();
    expect(itemBox!.y).toBeGreaterThanOrEqual(0);
    expect(itemBox!.y + itemBox!.height).toBeLessThanOrEqual(viewportHeight);
  } finally {
    await closeApp(app, paths);
  }
});
