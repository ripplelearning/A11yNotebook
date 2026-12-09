import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  openNotebook,
  pressShortcut,
  seedLibrary,
  statusLine,
  switchView,
  waitForApp,
  type SeedPaths,
} from './helpers';

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
}

async function launchFavoritesApp(seedFavorites?: unknown): Promise<LaunchedApp> {
  const paths = seedLibrary([
    { name: 'Research', files: [{ name: 'Plan.md', content: '# Plan\n\nWeekly plan.\n' }] },
    { name: 'Templates', files: [{ name: 'Meeting.md', content: '# Meeting\n\nNotes.\n' }] },
  ]);
  if (seedFavorites !== undefined) {
    writeFileSync(
      path.join(paths.libraryDir, '.a11ynotebook', 'favorites.json'),
      JSON.stringify(seedFavorites, null, 2),
      'utf8',
    );
  }
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  return { app, page, paths };
}

async function selectGridNote(page: Page, notebook: string, note: string): Promise<void> {
  await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: notebook }).count());
  await openNotebook(page, notebook);
  const cell = page.getByRole('gridcell', { name: note, exact: true });
  await expect(cell).toBeVisible({ timeout: 30000 });
  await cell.click();
  await expect(cell).toBeFocused();
}

async function openFavoritesView(page: Page): Promise<void> {
  await switchView(page, 'Control+8', async () =>
    page.getByRole('heading', { name: /Favorites in/ }).count(),
  );
  await expect(page.getByRole('heading', { name: /Favorites in/ })).toBeVisible();
}

test.describe('favorites', () => {
  test('Ctrl+Alt+F adds a favorite, Ctrl+8 lists it, and Alt+digit opens it after a slot is assigned', async () => {
    const { app, page, paths } = await launchFavoritesApp();
    try {
      await selectGridNote(page, 'Research', 'Plan.md');
      await pressShortcut(page, 'Control+Alt+F');
      await expect(statusLine(page)).toHaveText('Added Plan to Favorites.', { timeout: 10000 });

      await openFavoritesView(page);
      await expect(page.getByRole('button', { name: /Plan — Note/ })).toBeVisible();

      // Assign Alt+1 in the Manage dialog, then Alt+1 opens the note.
      await page.getByRole('button', { name: 'Manage Favorites' }).click();
      const dialog = page.getByRole('dialog', { name: 'Manage Favorites' });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel('Shortcut for Plan').selectOption('Alt+1');
      await dialog.getByRole('button', { name: 'Apply' }).click();
      await expect(dialog).toHaveCount(0);

      await pressShortcut(page, 'Alt+1');
      await expect(page.getByRole('tab', { name: 'Plan' })).toBeVisible({ timeout: 10000 });
    } finally {
      await closeApp(app, paths);
    }
  });

  test('context menu adds a favorite, and the Manage dialog stages a rename until Apply', async () => {
    const { app, page, paths } = await launchFavoritesApp();
    try {
      await selectGridNote(page, 'Research', 'Plan.md');
      const cell = page.getByRole('gridcell', { name: 'Plan.md', exact: true });
      await cell.click({ button: 'right' });
      const menu = page.getByRole('menu');
      await expect(menu).toBeVisible({ timeout: 5000 });
      await page.getByRole('menuitem', { name: 'Add selected item to Favorites' }).click();
      await expect(statusLine(page)).toHaveText('Added Plan to Favorites.', { timeout: 10000 });

      await openFavoritesView(page);
      await page.getByRole('button', { name: 'Manage Favorites' }).click();
      const dialog = page.getByRole('dialog', { name: 'Manage Favorites' });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel('Name for Plan').fill('Weekly plan');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toHaveCount(0);
      // Cancel discarded the rename.
      await expect(page.getByRole('button', { name: /Plan — Note/ })).toBeVisible();

      await page.getByRole('button', { name: 'Manage Favorites' }).click();
      const dialog2 = page.getByRole('dialog', { name: 'Manage Favorites' });
      await dialog2.getByLabel('Name for Plan').fill('Weekly plan');
      await dialog2.getByRole('button', { name: 'Apply' }).click();
      await expect(dialog2).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Weekly plan — Note/ })).toBeVisible();
    } finally {
      await closeApp(app, paths);
    }
  });

  test('Manage dialog delete asks first, and a template favorite creates a new note', async () => {
    const { app, page, paths } = await launchFavoritesApp();
    try {
      await selectGridNote(page, 'Research', 'Plan.md');
      await pressShortcut(page, 'Control+Alt+F');
      await expect(statusLine(page)).toHaveText('Added Plan to Favorites.', { timeout: 10000 });
      await selectGridNote(page, 'Templates', 'Meeting.md');
      await pressShortcut(page, 'Control+Alt+F');
      await expect(statusLine(page)).toHaveText('Added Meeting to Favorites.', { timeout: 10000 });

      await openFavoritesView(page);
      // A template favorite opens the new-note-from-template dialog.
      await page.getByRole('button', { name: /Meeting — Note/ }).click();
      const templateDialog = page.getByRole('dialog', { name: 'New note from template' });
      await expect(templateDialog).toBeVisible({ timeout: 10000 });
      await page.keyboard.press('Escape');

      // Delete asks first; cancelling the confirm keeps the favorite.
      await page.getByRole('button', { name: 'Manage Favorites' }).click();
      const dialog = page.getByRole('dialog', { name: 'Manage Favorites' });
      await expect(dialog).toBeVisible();
      page.on('dialog', (nativeDialog) => nativeDialog.dismiss());
      await dialog.getByRole('button', { name: 'Remove Plan' }).click();
      await expect(dialog.getByLabel('Name for Plan')).toBeVisible();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.getByRole('button', { name: /Plan — Note/ })).toBeVisible();
    } finally {
      await closeApp(app, paths);
    }
  });

  test('a favorite whose target was deleted vanishes from the list', async () => {
    const { app, page, paths } = await launchFavoritesApp([
      {
        id: 'live',
        path: 'Research/Plan.md',
        kind: 'note',
        name: 'Plan',
        order: 0,
        created: '2026-12-08T00:00:00.000Z',
      },
      {
        id: 'gone',
        path: 'Gone.md',
        kind: 'note',
        name: 'Gone',
        order: 1,
        created: '2026-12-08T00:00:00.000Z',
      },
    ]);
    try {
      await openFavoritesView(page);
      await expect(page.getByRole('button', { name: /Plan — Note/ })).toBeVisible();
      await expect(page.getByRole('button', { name: /Gone/ })).toHaveCount(0);
    } finally {
      await closeApp(app, paths);
    }
  });
});
