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
  seedLibrary,
  statusLine,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * Tags and metadata for all file types (1.9.33 retest): a captured web
 * page had no way to edit tags or metadata at all. The grid context
 * menu offers it for every file type, and the record is stored beside
 * the file, so reopening the dialog shows the saved tags.
 */

async function launchMetadataApp(): Promise<{ app: ElectronApplication; page: Page; paths: SeedPaths }> {
  const pdf = readFileSync(path.join(__dirname, 'fixtures', 'ocr-image-only.pdf'));
  const paths = seedLibrary([
    {
      name: 'Seeded',
      files: [
        { name: 'Page.webpage.html', content: '<h1>Captured page</h1><p>Some text.</p>' },
        { name: 'Guide.pdf', content: pdf },
      ],
    },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeVisible({ timeout: 30000 });
  await dismissTutorial(page);
  await openNotebook(page, 'Seeded');
  return { app, page, paths };
}

async function openFileMetadata(page: Page, fileName: string): Promise<void> {
  const cell = page.getByRole('gridcell', { name: fileName, exact: true });
  await expect(cell).toBeVisible({ timeout: 30000 });
  await cell.click();
  await expect(cell).toBeFocused();
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible({ timeout: 5000 });
  await page.getByRole('menuitem', { name: 'Edit tags and metadata…' }).click();
  await expect(
    page.getByRole('dialog', { name: `Tags and metadata — ${fileName}` }),
  ).toBeVisible({ timeout: 30000 });
}

test('a captured web page gets tags from the grid context menu and keeps them', async () => {
  const { app, page, paths } = await launchMetadataApp();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await openFileMetadata(page, 'Page.webpage.html');
    const dialog = page.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await expect(dialog.getByText('This file has no tags or metadata fields yet.')).toBeVisible();
    await dialog.getByLabel('New field name').fill('tags');
    await dialog.getByLabel('New field value').fill('captured');
    await dialog.getByRole('button', { name: 'Add field' }).click();
    await expect(dialog.getByLabel('tags')).toHaveValue('captured');
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('File metadata updated.');
    // Reopening the same file shows the saved tags: the record is
    // stored beside the file, not only in the dialog.
    await openFileMetadata(page, 'Page.webpage.html');
    const reopened = page.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await expect(reopened.getByLabel('tags')).toHaveValue('captured');
    await reopened.getByRole('button', { name: 'Cancel' }).click();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Ctrl+M edits tags for an open captured web page', async () => {
  const { app, page, paths } = await launchMetadataApp();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await openGridEntry(page, 'Page.webpage.html');
    await expect(page.getByRole('heading', { name: 'Captured page', level: 1 })).toBeVisible({ timeout: 30000 });
    await pressShortcut(page, 'Control+M');
    const dialog = page.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await expect(dialog).toBeVisible({ timeout: 30000 });
    await dialog.getByLabel('New field name').fill('tags');
    await dialog.getByLabel('New field value').fill('captured');
    await dialog.getByRole('button', { name: 'Add field' }).click();
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('File metadata updated.');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
