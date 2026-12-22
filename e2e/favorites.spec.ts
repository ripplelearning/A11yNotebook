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
  test('Ctrl+Alt+F adds a favorite with an auto-assigned shortcut, Ctrl+8 lists it, and Alt+1 opens it', async () => {
    const { app, page, paths } = await launchFavoritesApp();
    try {
      await selectGridNote(page, 'Research', 'Plan.md');
      await pressShortcut(page, 'Control+Alt+F');
      await expect(statusLine(page)).toHaveText('Added Plan to Favorites, shortcut Alt+1.', {
        timeout: 10000,
      });
      // The grid now speaks the favorite suffix for the item.
      await expect(page.getByRole('gridcell', { name: 'Plan.md, favorite, Alt+1' })).toBeVisible();

      await openFavoritesView(page);
      await expect(page.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ })).toBeVisible();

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
      await expect(statusLine(page)).toHaveText('Added Plan to Favorites, shortcut Alt+1.', {
        timeout: 10000,
      });

      await openFavoritesView(page);
      await page.getByRole('button', { name: 'Manage Favorites' }).click();
      const dialog = page.getByRole('dialog', { name: 'Manage Favorites' });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel('Name for Plan').fill('Weekly plan');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toHaveCount(0);
      // Cancel discarded the rename.
      await expect(page.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ })).toBeVisible();

      await page.getByRole('button', { name: 'Manage Favorites' }).click();
      const dialog2 = page.getByRole('dialog', { name: 'Manage Favorites' });
      await dialog2.getByLabel('Name for Plan').fill('Weekly plan');
      await dialog2.getByRole('button', { name: 'Apply' }).click();
      await expect(dialog2).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Weekly plan \(Alt\+1\) — Note/ })).toBeVisible();
    } finally {
      await closeApp(app, paths);
    }
  });

  test('Manage dialog delete asks first, and a template favorite creates a new note', async () => {
    const { app, page, paths } = await launchFavoritesApp();
    try {
      await selectGridNote(page, 'Research', 'Plan.md');
      await pressShortcut(page, 'Control+Alt+F');
      await expect(statusLine(page)).toHaveText('Added Plan to Favorites, shortcut Alt+1.', {
        timeout: 10000,
      });
      await selectGridNote(page, 'Templates', 'Meeting.md');
      await pressShortcut(page, 'Control+Alt+F');
      await expect(statusLine(page)).toHaveText('Added Meeting to Favorites, shortcut Alt+2.', {
        timeout: 10000,
      });

      await openFavoritesView(page);
      // A template favorite opens the new-note-from-template dialog.
      await page.getByRole('button', { name: /Meeting \(Alt\+2\) — Note/ }).click();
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
      await expect(page.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ })).toBeVisible();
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
      // The seeded shortcut-less favorite is backfilled with Alt+1.
      await expect(page.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ })).toBeVisible();
      await expect(page.getByRole('button', { name: /Gone/ })).toHaveCount(0);
    } finally {
      await closeApp(app, paths);
    }
  });

  test('command palette adds the selected item and opens Manage Favorites', async () => {
    const { app, page, paths } = await launchFavoritesApp();
    try {
      await selectGridNote(page, 'Research', 'Plan.md');
      await pressShortcut(page, 'Control+Shift+P');
      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await expect(palette).toBeVisible({ timeout: 10000 });
      await palette.getByRole('searchbox', { name: 'Search Command Palette' }).fill('Favorites');
      // No dead context-menu duplicate in the palette.
      await expect(palette.getByRole('button', { name: 'Add selected item to Favorites' })).toHaveCount(0);
      await expect(palette.getByRole('button', { name: 'Add to Favorites', exact: true })).toBeVisible();
      await expect(palette.getByRole('button', { name: 'Manage Favorites', exact: true })).toBeVisible();
      await palette.getByRole('button', { name: 'Add to Favorites', exact: true }).click();
      await expect(statusLine(page)).toHaveText('Added Plan to Favorites, shortcut Alt+1.', {
        timeout: 10000,
      });

      await pressShortcut(page, 'Control+Shift+P');
      const palette2 = page.getByRole('dialog', { name: 'Command palette' });
      await palette2.getByRole('searchbox', { name: 'Search Command Palette' }).fill('Manage Favorites');
      await palette2.getByRole('button', { name: 'Manage Favorites', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Manage Favorites' });
      await expect(dialog).toBeVisible({ timeout: 10000 });
      await expect(dialog.getByLabel('Name for Plan')).toBeVisible();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toHaveCount(0);
    } finally {
      await closeApp(app, paths);
    }
  });

  test('Add Favorite browse stages several, announces, Apply persists, already-favorited marked', async () => {
    const { app, page, paths } = await launchFavoritesApp();
    try {
      await openFavoritesView(page);
      await page.getByRole('button', { name: 'Manage Favorites' }).click();
      const dialog = page.getByRole('dialog', { name: 'Manage Favorites' });
      await expect(dialog).toBeVisible();
      const addButton = dialog.getByRole('button', { name: 'Add Favorite…' });
      await addButton.click();
      const browse = page.getByRole('dialog', { name: 'Add Favorite' });
      await expect(browse).toBeVisible();
      await expect(browse.getByRole('heading', { name: 'Notes' })).toBeVisible();
      await expect(browse.getByRole('heading', { name: 'Templates' })).toBeVisible();
      // Focus lands on the first checkable item.
      await expect(
        browse.getByRole('checkbox', { name: 'Research — Notebook — Library root' }),
      ).toBeFocused();
      await browse.getByRole('checkbox', { name: 'Plan — Note — Research' }).check();
      await browse.getByRole('checkbox', { name: 'Meeting — Template — Templates' }).check();
      await browse.getByRole('button', { name: 'Add selected to Favorites' }).click();
      await expect(browse).toHaveCount(0);
      await expect(dialog.getByRole('status')).toHaveText(
        'Added Plan to Favorites, shortcut Alt+1. Added Meeting to Favorites, shortcut Alt+2. ' +
          'Choose Apply to save.',
      );
      await expect(dialog.getByLabel('Shortcut for Plan')).toHaveValue('Alt+1');
      await expect(dialog.getByLabel('Shortcut for Meeting')).toHaveValue('Alt+2');
      // Focus returned to the Add Favorite… button in Manage.
      await expect(addButton).toBeFocused();

      // Reopening browse marks the staged items as already favorites,
      // checked and disabled; Escape returns to Manage staging nothing.
      await addButton.click();
      const browse2 = page.getByRole('dialog', { name: 'Add Favorite' });
      const planBox = browse2.getByRole('checkbox', {
        name: 'Plan — Note — Research, already a favorite',
      });
      await expect(planBox).toBeChecked();
      await expect(planBox).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(browse2).toHaveCount(0);
      await expect(addButton).toBeFocused();

      await dialog.getByRole('button', { name: 'Apply' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ })).toBeVisible();
      await expect(page.getByRole('button', { name: /Meeting \(Alt\+2\) — Note/ })).toBeVisible();
    } finally {
      await closeApp(app, paths);
    }
  });

  test('Ctrl+N adds favorites immediately with already-favorites hidden, and the favorite context menu removes without asking', async () => {
    const { app, page, paths } = await launchFavoritesApp([
      {
        id: 'plan',
        path: 'Research/Plan.md',
        kind: 'note',
        name: 'Plan',
        shortcut: 'Alt+1',
        order: 0,
        created: '2026-12-08T00:00:00.000Z',
      },
    ]);
    try {
      await openFavoritesView(page);
      const plan = page.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ });
      await expect(plan).toBeVisible();
      await plan.focus();
      await pressShortcut(page, 'Control+N');
      const dialog = page.getByRole('dialog', { name: 'Add Favorites' });
      await expect(dialog).toBeVisible({ timeout: 10000 });
      // Plan is already a favorite: it is not listed at all.
      await expect(dialog.getByRole('checkbox', { name: /Plan/ })).toHaveCount(0);
      await dialog.getByRole('checkbox', { name: 'Meeting — Template — Templates' }).check();
      await dialog.getByRole('button', { name: 'Add selected to Favorites' }).click();
      // Saved immediately: no Manage dialog or Apply step, and the
      // announcement names the auto-assigned shortcut.
      await expect(dialog).toHaveCount(0);
      await expect(statusLine(page)).toHaveText('Added Meeting to Favorites, shortcut Alt+2.', {
        timeout: 10000,
      });
      const meeting = page.getByRole('button', { name: /Meeting \(Alt\+2\) — Note/ });
      await expect(meeting).toBeVisible();
      await expect(plan).toBeFocused();

      // Shift+F10 on a favorite opens the short menu only.
      await plan.focus();
      await page.keyboard.press('Shift+F10');
      const menu = page.getByRole('menu', { name: 'Actions for Plan' });
      await expect(menu).toBeVisible({ timeout: 5000 });
      await expect(menu.getByRole('menuitem')).toHaveText(['Open', 'Remove Favorite', 'Manage Favorites']);
      // Remove Favorite is immediate: no native confirmation appears,
      // the announcement names the removal, and focus lands on the
      // next favorite.
      await menu.getByRole('menuitem', { name: 'Remove Favorite' }).click();
      await expect(statusLine(page)).toHaveText('Removed Plan from Favorites.', { timeout: 10000 });
      await expect(page.getByRole('button', { name: /Plan/ })).toHaveCount(0);
      await expect(meeting).toBeFocused();
    } finally {
      await closeApp(app, paths);
    }
  });

  test('Manage delete with keyboard keeps focus inside, Apply removes, and Ctrl+number works after', async () => {
    const { app, page, paths } = await launchFavoritesApp();
    try {
      await selectGridNote(page, 'Research', 'Plan.md');
      await pressShortcut(page, 'Control+Alt+F');
      await expect(statusLine(page)).toHaveText('Added Plan to Favorites, shortcut Alt+1.', {
        timeout: 10000,
      });
      await selectGridNote(page, 'Templates', 'Meeting.md');
      await pressShortcut(page, 'Control+Alt+F');
      await expect(statusLine(page)).toHaveText('Added Meeting to Favorites, shortcut Alt+2.', {
        timeout: 10000,
      });

      await openFavoritesView(page);
      await page.getByRole('button', { name: 'Manage Favorites' }).click();
      const dialog = page.getByRole('dialog', { name: 'Manage Favorites' });
      await expect(dialog).toBeVisible();
      page.on('dialog', (nativeDialog) => nativeDialog.accept());
      const remove = dialog.getByRole('button', { name: 'Remove Plan' });
      await remove.focus();
      await page.keyboard.press('Enter');
      // The dialog stays open and focus lands on the next Remove button.
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Remove Meeting' })).toBeFocused();
      await expect(dialog.getByRole('status')).toHaveText(
        'Removed Plan from Favorites. Choose Apply to save.',
      );
      await dialog.getByRole('button', { name: 'Apply' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Plan/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Meeting \(Alt\+2\) — Note/ })).toBeVisible();

      // Ctrl+number view switching works again after the dialog closes.
      await switchView(page, 'Control+2', async () =>
        page.getByRole('gridcell', { name: 'Research', exact: true }).count(),
      );
      await openFavoritesView(page);
    } finally {
      await closeApp(app, paths);
    }
  });
});
