import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import {
  clickNativeMenuItem,
  closeApp,
  dismissTutorial,
  launchApp,
  openGridEntry,
  openNotebook,
  seedLibrary,
  statusLine,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * Reading-mode attach (1.9.33 retest): the Insert menu had no Attachment
 * option while a note was in reading mode, and activating an attached
 * PDF's link reported "Missing note" for a filename with spaces and &.
 * Attaching from reading mode appends the reference to the end of the
 * note, and the link opens the PDF in the same library.
 */

const PDF_NAME = 'BettyRubbleCertificate Of CompletionCert&456.pdf';

async function launchAttachmentApp(): Promise<{ app: ElectronApplication; page: Page; paths: SeedPaths }> {
  const pdf = readFileSync(path.join(__dirname, 'fixtures', 'ocr-image-only.pdf'));
  const paths = seedLibrary([
    {
      name: 'Seeded',
      files: [
        { name: 'Note.md', content: '# Note\n\nSome text.\n' },
        { name: PDF_NAME, content: pdf },
      ],
    },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeVisible({ timeout: 30000 });
  await dismissTutorial(page);
  await openNotebook(page, 'Seeded');
  await openGridEntry(page, 'Note.md');
  await expect(page.getByRole('heading', { name: 'Note', level: 1 })).toBeVisible({ timeout: 30000 });
  return { app, page, paths };
}

test('Insert menu attaches a PDF from reading mode and its link opens the PDF', async () => {
  const { app, page, paths } = await launchAttachmentApp();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    // Reading mode, not edit mode: no source editor is shown.
    await expect(page.getByRole('textbox', { name: 'Markdown source' })).toHaveCount(0);
    // The real Insert menu item, the one Tristen found missing: it is
    // enabled in reading mode now and opens the dialog.
    await clickNativeMenuItem(app, 'insert-attachment');
    const dialog = page.getByRole('dialog', { name: 'Insert image or attachment' });
    await expect(dialog).toBeVisible({ timeout: 30000 });
    await dialog.getByLabel('Library attachment').selectOption(`Seeded/${PDF_NAME}`);
    await dialog.getByLabel('Link text').fill('Certificate');
    await dialog.getByRole('button', { name: 'Insert attachment' }).click();
    await expect(statusLine(page)).toContainText('Attachment reference added to the end of the note.');
    // The appended reference renders as a link in the reading view.
    const link = page.getByRole('link', { name: 'Certificate', exact: true });
    await expect(link).toBeVisible({ timeout: 30000 });
    // Autosave persists the note and refreshes the link index; only
    // then can the link resolve.
    await expect(statusLine(page)).toContainText('Saved Note.', { timeout: 30000 });
    await page.waitForTimeout(1000);
    await link.click();
    await expect(page.getByRole('tab', { name: PDF_NAME })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).not.toContainText('Missing note');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
