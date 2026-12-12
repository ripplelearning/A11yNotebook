import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import path from 'node:path';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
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
 *
 * 1.9.34 retest: adding worked, but existing tags and metadata could
 * not be edited or removed. Each tag now has its own field and remove
 * button, each metadata field its own remove button, and removals are
 * announced — so the tests below cover add → edit → remove for both
 * tags and a metadata field, and verify the result survives an app
 * relaunch.
 *
 * 1.9.35 retest: removing ALL tags from a captured web page did not
 * stick in the Tags list. The index had merged the sidecar tags onto
 * the cached document once and never took them back, and the page's
 * own tags (hashtags in the text, put there by the original author)
 * never appeared in the dialog at all. The remove-all test below
 * covers both: sidecar tags and author tags removed in the dialog,
 * the Tags list empty afterwards, and still empty after a relaunch.
 *
 * 1.9.36 retest: remove-all STILL did not stick — the 1.9.36 test
 * above used the per-tag remove buttons, which do record the author
 * tags, while "Remove all tags" only dropped the sidecar tags row
 * and never recorded the author tags at all. The 1.9.37 test below
 * uses her exact steps instead: "Remove all tags", then Add tag,
 * then Apply, then the Tags list, including after a relaunch.
 */

async function launchMetadataApp(): Promise<{ app: ElectronApplication; page: Page; paths: SeedPaths }> {
  const pdf = readFileSync(path.join(__dirname, 'fixtures', 'ocr-image-only.pdf'));
  const paths = seedLibrary([
    {
      name: 'Seeded',
      files: [
        { name: 'Page.webpage.html', content: '<h1>Captured page</h1><p>Some text.</p>' },
        { name: 'Guide.pdf', content: pdf },
        {
          name: 'Note.md',
          content: '---\ntags:\n  - research\n  - captured\nauthor: Sam\n---\n# Hello\n\nBody text.\n',
        },
      ],
    },
  ]);
  // An existing sidecar record for the PDF, so edit/remove start from
  // saved values rather than from an empty dialog.
  writeFileSync(
    path.join(paths.libraryDir, '.a11ynotebook', 'file-metadata.json'),
    JSON.stringify(
      {
        'Seeded/Guide.pdf': { tags: ['research', 'captured'], fields: { author: 'Sam' } },
      },
      null,
      2,
    ),
    'utf8',
  );
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeVisible({ timeout: 30000 });
  await dismissTutorial(page);
  await openNotebook(page, 'Seeded');
  return { app, page, paths };
}

/** Relaunch against the same library and user data: a reload check. */
async function relaunchMetadataApp(paths: SeedPaths): Promise<{ app: ElectronApplication; page: Page }> {
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  // A relaunch restores the last notebook directly ("Items in
  // Seeded"), so the notebook row may already be open: wait for
  // either the restored notebook grid or the library root, and only
  // double-click into the notebook from the root.
  const items = page.getByText('Items in Seeded', { exact: true });
  const cell = page.getByRole('gridcell', { name: 'Seeded' });
  await expect(items.or(cell)).toBeVisible({ timeout: 30000 });
  if ((await items.count()) === 0) {
    await openNotebook(page, 'Seeded');
  }
  return { app, page };
}

async function openFileMetadata(page: Page, fileName: string, dialogName: string): Promise<void> {
  const cell = page.getByRole('gridcell', { name: fileName, exact: true });
  await expect(cell).toBeVisible({ timeout: 30000 });
  await cell.click();
  await expect(cell).toBeFocused();
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible({ timeout: 5000 });
  await page.getByRole('menuitem', { name: 'Edit tags and metadata…' }).click();
  await expect(page.getByRole('dialog', { name: dialogName })).toBeVisible({ timeout: 30000 });
}

test('a captured web page gets tags from the grid context menu and keeps them', async () => {
  const { app, page, paths } = await launchMetadataApp();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await openFileMetadata(page, 'Page.webpage.html', 'Tags and metadata — Page.webpage.html');
    const dialog = page.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await expect(dialog.getByText('This file has no tags or metadata fields yet.')).toBeVisible();
    await dialog.getByLabel('New tag').fill('captured');
    await dialog.getByRole('button', { name: 'Add tag' }).click();
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('captured');
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('File metadata updated.');
    // Reopening the same file shows the saved tags: the record is
    // stored beside the file, not only in the dialog.
    await openFileMetadata(page, 'Page.webpage.html', 'Tags and metadata — Page.webpage.html');
    const reopened = page.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await expect(reopened.getByLabel('Tag 1')).toHaveValue('captured');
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
    await dialog.getByLabel('New tag').fill('captured');
    await dialog.getByRole('button', { name: 'Add tag' }).click();
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('File metadata updated.');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Ctrl+M on an open PDF edits and removes tags and fields with the keyboard', async () => {
  const { app, page, paths } = await launchMetadataApp();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await openGridEntry(page, 'Guide.pdf');
    await expect(page.getByRole('button', { name: 'OCR this file' }).first()).toBeVisible({ timeout: 30000 });
    await pressShortcut(page, 'Control+M');
    const dialog = page.getByRole('dialog', { name: 'Tags and metadata — Guide.pdf' });
    await expect(dialog).toBeVisible({ timeout: 30000 });
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('research');
    await expect(dialog.getByLabel('Tag 2')).toHaveValue('captured');
    // Keyboard-only edit: select all in the first tag box and retype.
    await dialog.getByLabel('Tag 1').click();
    await pressShortcut(page, 'Control+a');
    await page.keyboard.type('fieldwork');
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('fieldwork');
    // Keyboard-only remove of the author field.
    await dialog.getByRole('button', { name: 'Remove author' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog.getByLabel('author')).toHaveCount(0);
    await expect(dialog.getByRole('status')).toContainText('Removed field author.');
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('File metadata updated.');
    // Reopen with Ctrl+M while the PDF is still open.
    await pressShortcut(page, 'Control+M');
    const reopened = page.getByRole('dialog', { name: 'Tags and metadata — Guide.pdf' });
    await expect(reopened).toBeVisible({ timeout: 30000 });
    await expect(reopened.getByLabel('Tag 1')).toHaveValue('fieldwork');
    await expect(reopened.getByLabel('Tag 2')).toHaveValue('captured');
    await expect(reopened.getByLabel('author')).toHaveCount(0);
    await reopened.getByRole('button', { name: 'Cancel' }).click();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('sidecar tags and fields survive add, edit, remove, and an app relaunch', async () => {
  const launched = await launchMetadataApp();
  const { app, paths } = launched;
  let { page } = launched;
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  let app2: ElectronApplication | null = null;
  try {
    // Edit: rename the first tag, change the author.
    await openFileMetadata(page, 'Guide.pdf', 'Tags and metadata — Guide.pdf');
    let dialog = page.getByRole('dialog', { name: 'Tags and metadata — Guide.pdf' });
    await dialog.getByLabel('Tag 1').fill('fieldwork');
    await dialog.getByLabel('author').fill('Jo');
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('File metadata updated.');
    // Reopen: the edit persisted.
    await openFileMetadata(page, 'Guide.pdf', 'Tags and metadata — Guide.pdf');
    dialog = page.getByRole('dialog', { name: 'Tags and metadata — Guide.pdf' });
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('fieldwork');
    await expect(dialog.getByLabel('Tag 2')).toHaveValue('captured');
    await expect(dialog.getByLabel('author')).toHaveValue('Jo');
    // Remove one tag and the field; keep the other tag.
    await dialog.getByRole('button', { name: 'Remove tag captured' }).click();
    await expect(dialog.getByRole('status')).toContainText('Removed tag captured.');
    await dialog.getByRole('button', { name: 'Remove author' }).click();
    await expect(dialog.getByRole('status')).toContainText('Removed field author.');
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('File metadata updated.');
    // Relaunch the app: the removal must survive the reload, and the
    // kept tag must still be there.
    await app.close();
    ({ app: app2, page: page } = await relaunchMetadataApp(paths));
    await openFileMetadata(page, 'Guide.pdf', 'Tags and metadata — Guide.pdf');
    dialog = page.getByRole('dialog', { name: 'Tags and metadata — Guide.pdf' });
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('fieldwork');
    await expect(dialog.getByLabel('Tag 2')).toHaveCount(0);
    await expect(dialog.getByLabel('author')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(pageErrors).toEqual([]);
  } finally {
    try {
      await closeApp(app2 ?? app, paths);
    } catch {
      rmSync(paths.baseDir, { recursive: true, force: true });
    }
  }
});

/** A library with only one captured page, so the Tags list is exactly its tags. */
async function launchRemoveAllApp(): Promise<{ app: ElectronApplication; page: Page; paths: SeedPaths }> {
  const paths = seedLibrary([
    {
      name: 'Seeded',
      files: [
        {
          name: 'Page.webpage.html',
          content: '<h1>Captured page</h1><p>Some #authorOne #authorTwo text.</p>',
        },
      ],
    },
  ]);
  writeFileSync(
    path.join(paths.libraryDir, '.a11ynotebook', 'file-metadata.json'),
    JSON.stringify(
      {
        'Seeded/Page.webpage.html': { tags: ['research'], fields: {} },
      },
      null,
      2,
    ),
    'utf8',
  );
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeVisible({ timeout: 30000 });
  await dismissTutorial(page);
  await openNotebook(page, 'Seeded');
  return { app, page, paths };
}

test('removing all tags from a captured web page clears the Tags list across a relaunch', async () => {
  const launched = await launchRemoveAllApp();
  const { app, paths } = launched;
  let { page } = launched;
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  let app2: ElectronApplication | null = null;
  try {
    const tagsSection = page.locator('section[aria-label="Tags"]');
    await expect(tagsSection.getByRole('button', { name: '#research' })).toBeVisible({ timeout: 30000 });
    await expect(tagsSection.getByRole('button', { name: '#authorone' })).toBeVisible();
    await expect(tagsSection.getByRole('button', { name: '#authortwo' })).toBeVisible();
    // Remove the sidecar tag and both author tags from the page text.
    await openFileMetadata(page, 'Page.webpage.html', 'Tags and metadata — Page.webpage.html');
    let dialog = page.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('research');
    await dialog.getByRole('button', { name: 'Remove tag research' }).click();
    await expect(dialog.getByRole('status')).toContainText('Removed tag research.');
    await dialog.getByRole('button', { name: 'Remove tag authorone' }).click();
    await expect(dialog.getByRole('status')).toContainText('Removed tag authorone.');
    await dialog.getByRole('button', { name: 'Remove tag authortwo' }).click();
    await expect(dialog.getByRole('status')).toContainText('Removed tag authortwo.');
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('File metadata updated.');
    // The Tags list is empty at once: the section only renders when
    // there is a tag to show.
    await expect(tagsSection).toHaveCount(0);
    // The removal is stored: the record keeps the hidden author
    // tags so they stay hidden, with no tags of its own left.
    const saved = JSON.parse(
      readFileSync(path.join(paths.libraryDir, '.a11ynotebook', 'file-metadata.json'), 'utf8'),
    ) as Record<string, { tags: string[]; removedTags: string[] }>;
    expect(saved['Seeded/Page.webpage.html'].tags).toEqual([]);
    expect(saved['Seeded/Page.webpage.html'].removedTags).toEqual(['authorone', 'authortwo']);
    // Relaunch: the Tags list is still empty, and reopening the
    // dialog shows the removal rather than the tags.
    await app.close();
    ({ app: app2, page: page } = await relaunchMetadataApp(paths));
    await expect(page.locator('section[aria-label="Tags"]')).toHaveCount(0);
    await openFileMetadata(page, 'Page.webpage.html', 'Tags and metadata — Page.webpage.html');
    dialog = page.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await expect(dialog.getByLabel('Tag 1')).toHaveCount(0);
    await expect(dialog.getByText('Removed from the file: #authorone, #authortwo.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('section[aria-label="Tags"]')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  } finally {
    try {
      await closeApp(app2 ?? app, paths);
    } catch {
      rmSync(paths.baseDir, { recursive: true, force: true });
    }
  }
});

test('remove-all plus Add tag keeps author tags out of the Tags list across a relaunch', async () => {
  const launched = await launchRemoveAllApp();
  const { app, paths } = launched;
  let { page } = launched;
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  let app2: ElectronApplication | null = null;
  try {
    const tagsSection = page.locator('section[aria-label="Tags"]');
    await expect(tagsSection.getByRole('button', { name: '#research' })).toBeVisible({ timeout: 30000 });
    await expect(tagsSection.getByRole('button', { name: '#authorone' })).toBeVisible();
    await expect(tagsSection.getByRole('button', { name: '#authortwo' })).toBeVisible();
    // Her exact steps: "Remove all tags", then Add tag, then Apply.
    // Remove-all must record the author tags as removed too, not
    // only drop the sidecar tags row.
    await openFileMetadata(page, 'Page.webpage.html', 'Tags and metadata — Page.webpage.html');
    let dialog = page.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('research');
    await dialog.getByRole('button', { name: 'Remove all tags' }).click();
    await expect(dialog.getByRole('status')).toContainText('Removed all tags. Hidden 2 tags from the file.');
    await expect(dialog.getByText('Removed from the file: #authorone, #authortwo.')).toBeVisible();
    await dialog.getByLabel('New tag').fill('fresh');
    await dialog.getByRole('button', { name: 'Add tag' }).click();
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('fresh');
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('File metadata updated.');
    // The Tags list shows only the tag added after remove-all.
    await expect(tagsSection.getByRole('button', { name: '#fresh' })).toBeVisible({ timeout: 30000 });
    await expect(tagsSection.getByRole('button', { name: '#research' })).toHaveCount(0);
    await expect(tagsSection.getByRole('button', { name: '#authorone' })).toHaveCount(0);
    await expect(tagsSection.getByRole('button', { name: '#authortwo' })).toHaveCount(0);
    // The removal is stored: the record keeps the hidden author
    // tags so they stay hidden, beside the tag added afterwards.
    const saved = JSON.parse(
      readFileSync(path.join(paths.libraryDir, '.a11ynotebook', 'file-metadata.json'), 'utf8'),
    ) as Record<string, { tags: string[]; removedTags: string[] }>;
    expect(saved['Seeded/Page.webpage.html'].tags).toEqual(['fresh']);
    expect(saved['Seeded/Page.webpage.html'].removedTags).toEqual(['authorone', 'authortwo']);
    // Relaunch: the Tags list still shows only the added tag, and
    // reopening the dialog shows the removal rather than the tags.
    await app.close();
    ({ app: app2, page: page } = await relaunchMetadataApp(paths));
    const relaunchedTags = page.locator('section[aria-label="Tags"]');
    await expect(relaunchedTags.getByRole('button', { name: '#fresh' })).toBeVisible({ timeout: 30000 });
    await expect(relaunchedTags.getByRole('button', { name: '#authorone' })).toHaveCount(0);
    await expect(relaunchedTags.getByRole('button', { name: '#authortwo' })).toHaveCount(0);
    await openFileMetadata(page, 'Page.webpage.html', 'Tags and metadata — Page.webpage.html');
    dialog = page.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('fresh');
    await expect(dialog.getByText('Removed from the file: #authorone, #authortwo.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(relaunchedTags.getByRole('button', { name: '#fresh' })).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    try {
      await closeApp(app2 ?? app, paths);
    } catch {
      rmSync(paths.baseDir, { recursive: true, force: true });
    }
  }
});

test('note front-matter tags and fields survive add, edit, remove, and an app relaunch', async () => {
  const launched = await launchMetadataApp();
  const { app, paths } = launched;
  let { page } = launched;
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  let app2: ElectronApplication | null = null;
  try {
    // Edit: rename the first tag, change the author.
    await openFileMetadata(page, 'Note.md', 'Note metadata — Note.md');
    let dialog = page.getByRole('dialog', { name: 'Note metadata — Note.md' });
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('research');
    await expect(dialog.getByLabel('Tag 2')).toHaveValue('captured');
    await dialog.getByLabel('Tag 1').fill('fieldwork');
    await dialog.getByLabel('author').fill('Jo');
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('Note metadata updated.');
    // Reopen: the edit persisted.
    await openFileMetadata(page, 'Note.md', 'Note metadata — Note.md');
    dialog = page.getByRole('dialog', { name: 'Note metadata — Note.md' });
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('fieldwork');
    await expect(dialog.getByLabel('Tag 2')).toHaveValue('captured');
    await expect(dialog.getByLabel('author')).toHaveValue('Jo');
    // Remove one tag and the field; keep the other tag.
    await dialog.getByRole('button', { name: 'Remove tag captured' }).click();
    await dialog.getByRole('button', { name: 'Remove author' }).click();
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('Note metadata updated.');
    // Relaunch the app: the removal must survive the reload.
    await app.close();
    ({ app: app2, page: page } = await relaunchMetadataApp(paths));
    await openFileMetadata(page, 'Note.md', 'Note metadata — Note.md');
    dialog = page.getByRole('dialog', { name: 'Note metadata — Note.md' });
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('fieldwork');
    await expect(dialog.getByLabel('Tag 2')).toHaveCount(0);
    await expect(dialog.getByLabel('author')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(pageErrors).toEqual([]);
  } finally {
    try {
      await closeApp(app2 ?? app, paths);
    } catch {
      rmSync(paths.baseDir, { recursive: true, force: true });
    }
  }
});

test('remove-all on an author-tags-only captured page clears the current notebook Tags list (1.9.38)', async () => {
  // Her 1.9.37 steps redone on a captured page whose only tags are
  // the author's: no sidecar tags row, so there was no Remove all
  // tags button at all. A second notebook's tag must not appear in
  // this notebook's Tags list either.
  const paths = seedLibrary([
    {
      name: 'Seeded',
      files: [
        {
          name: 'Page.webpage.html',
          content: '<h1>Captured page</h1><p>Some #authorOne #authorTwo text.</p>',
        },
      ],
    },
    { name: 'Other', files: [{ name: 'Memo.md', content: 'Memo #othertag.\n' }] },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  let app2: ElectronApplication | null = null;
  let currentPage = page;
  try {
    await waitForApp(currentPage);
    await expect(currentPage.getByRole('gridcell', { name: 'Seeded' })).toBeVisible({ timeout: 30000 });
    await dismissTutorial(currentPage);
    await openNotebook(currentPage, 'Seeded');
    const tagsSection = currentPage.locator('section[aria-label="Tags"]');
    await expect(tagsSection.getByRole('button', { name: '#authorone' })).toBeVisible({ timeout: 30000 });
    await expect(tagsSection.getByRole('button', { name: '#authortwo' })).toBeVisible();
    await expect(tagsSection.getByRole('button', { name: '#othertag' })).toHaveCount(0);
    await openFileMetadata(currentPage, 'Page.webpage.html', 'Tags and metadata — Page.webpage.html');
    let dialog = currentPage.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await dialog.getByRole('button', { name: 'Remove all tags' }).click();
    await expect(dialog.getByRole('status')).toContainText('Removed all tags. Hidden 2 tags from the file.');
    await dialog.getByLabel('New tag').fill('fresh');
    await dialog.getByRole('button', { name: 'Add tag' }).click();
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(currentPage)).toContainText('File metadata updated.');
    await expect(tagsSection.getByRole('button', { name: '#fresh' })).toBeVisible({ timeout: 30000 });
    await expect(tagsSection.getByRole('button', { name: '#authorone' })).toHaveCount(0);
    await expect(tagsSection.getByRole('button', { name: '#authortwo' })).toHaveCount(0);
    const saved = JSON.parse(
      readFileSync(path.join(paths.libraryDir, '.a11ynotebook', 'file-metadata.json'), 'utf8'),
    ) as Record<string, { tags: string[]; removedTags: string[] }>;
    expect(saved['Seeded/Page.webpage.html'].tags).toEqual(['fresh']);
    expect(saved['Seeded/Page.webpage.html'].removedTags).toEqual(['authorone', 'authortwo']);
    await app.close();
    ({ app: app2, page: currentPage } = await relaunchMetadataApp(paths));
    const relaunchedTags = currentPage.locator('section[aria-label="Tags"]');
    await expect(relaunchedTags.getByRole('button', { name: '#fresh' })).toBeVisible({ timeout: 30000 });
    await expect(relaunchedTags.getByRole('button', { name: '#authorone' })).toHaveCount(0);
    await expect(relaunchedTags.getByRole('button', { name: '#othertag' })).toHaveCount(0);
    await openFileMetadata(currentPage, 'Page.webpage.html', 'Tags and metadata — Page.webpage.html');
    dialog = currentPage.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await expect(dialog.getByText('Removed from the file: #authorone, #authortwo.')).toBeVisible();
    // Hidden tags stay in the suggestions; picking one brings it back.
    await dialog.getByRole('button', { name: 'Add authorone' }).click();
    await expect(dialog.getByLabel('Tag 2')).toHaveValue('authorone');
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(currentPage)).toContainText('File metadata updated.');
    await expect(relaunchedTags.getByRole('button', { name: '#authorone' })).toBeVisible({ timeout: 30000 });
    expect(pageErrors).toEqual([]);
  } finally {
    try {
      await closeApp(app2 ?? app, paths);
    } catch {
      rmSync(paths.baseDir, { recursive: true, force: true });
    }
  }
});

test('remove-all on a note hides its body hashtags without editing the note (1.9.38)', async () => {
  const paths = seedLibrary([
    {
      name: 'Seeded',
      files: [
        {
          name: 'Note.md',
          content: '---\ntags: [research]\n---\nBody with #bodyTag and #other.\n',
        },
      ],
    },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await waitForApp(page);
    await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeVisible({ timeout: 30000 });
    await dismissTutorial(page);
    await openNotebook(page, 'Seeded');
    const tagsSection = page.locator('section[aria-label="Tags"]');
    await expect(tagsSection.getByRole('button', { name: '#research' })).toBeVisible({ timeout: 30000 });
    await expect(tagsSection.getByRole('button', { name: '#bodytag' })).toBeVisible();
    await openFileMetadata(page, 'Note.md', 'Note metadata — Note.md');
    const dialog = page.getByRole('dialog', { name: 'Note metadata — Note.md' });
    await expect(dialog.getByRole('button', { name: 'Remove tag bodytag' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Remove all tags' }).click();
    await expect(dialog.getByRole('status')).toContainText('Removed all tags. Hidden 2 tags from the file.');
    await dialog.getByRole('button', { name: 'Apply metadata' }).click();
    await expect(statusLine(page)).toContainText('Note metadata updated.');
    await expect(tagsSection).toHaveCount(0, { timeout: 30000 });
    // The note text still carries its hashtags; only the front
    // matter changed, and the removals are stored beside the note.
    const noteOnDisk = readFileSync(path.join(paths.libraryDir, 'Seeded', 'Note.md'), 'utf8');
    expect(noteOnDisk).toContain('Body with #bodyTag and #other.');
    expect(noteOnDisk).not.toContain('research');
    const saved = JSON.parse(
      readFileSync(path.join(paths.libraryDir, '.a11ynotebook', 'file-metadata.json'), 'utf8'),
    ) as Record<string, { tags: string[]; removedTags: string[] }>;
    expect(saved['Seeded/Note.md'].removedTags).toEqual(['bodytag', 'other']);
    expect(pageErrors).toEqual([]);
  } finally {
    try {
      await closeApp(app, paths);
    } catch {
      rmSync(paths.baseDir, { recursive: true, force: true });
    }
  }
});
