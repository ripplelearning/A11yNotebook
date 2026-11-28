import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sanitizeHtmlFragment, standaloneHtml } from '../electron/vault/html-sanitize';
import { canonicalTempDir, dismissTutorial, launchApp } from './helpers';

/**
 * Area H (1.9.28 retest item 13): an exported Markdown checklist
 * opened in the browser must read each checkbox as its task text, not
 * "checklist item", and the task items must have no bullets. The
 * exported document is produced by the real export sanitizer from the
 * HTML the Markdown conversion emits for Tristen's exact checklist,
 * then opened in Electron's Chromium — the same engine family as the
 * browser she opened it in — in its own window, so the app window's
 * navigation guard (which keeps the app on its own pages) is never
 * involved. The native save dialog cannot be driven, so the file is
 * written by the test; the point under test is the exported file in a
 * real browser engine (accessible name, computed bullet style, label
 * click), not the dialog.
 */
test('exported checkboxes are labeled by their task text and have no bullets', async () => {
  const converted =
    '<ul><li data-a11y-task-id="task-1234abcd" data-a11y-task-complete="false">Another task1</li>' +
    '<li data-a11y-task-id="task-5678efgh" data-a11y-task-complete="true">Another Task2</li></ul>';
  const doc = standaloneHtml('Tasks', sanitizeHtmlFragment(converted, { renderTaskControls: true }));
  const base = mkdtempSync(path.join(canonicalTempDir(), 'a11y-export-checkboxes-'));
  const file = path.join(base, 'tasks.html');
  writeFileSync(file, doc);
  const { app, page } = await launchApp(path.join(base, 'user-data'));
  try {
    await dismissTutorial(page);
    const [exportPage] = await Promise.all([
      app.waitForEvent('window'),
      app.evaluate(async ({ BrowserWindow }, filePath) => {
        const win = new BrowserWindow({ width: 900, height: 600 });
        await win.loadFile(filePath);
      }, file),
    ]);

    // Accessible name: each checkbox is found by its task text, and
    // nothing on the page is named the generic "Checklist item".
    const first = exportPage.getByLabel('Another task1', { exact: true });
    await expect(first).toHaveRole('checkbox');
    await expect(first).not.toBeChecked();
    const second = exportPage.getByLabel('Another Task2', { exact: true });
    await expect(second).toBeChecked();
    await expect(exportPage.getByLabel('Checklist item', { exact: true })).toHaveCount(0);

    // No bullets: the task-list rule applies in a real browser engine
    // (the style element is admitted by the document's CSP hash).
    const items = exportPage.locator('li.task-list-item');
    await expect(items).toHaveCount(2);
    for (const item of await items.all()) {
      await expect(item).toHaveCSS('list-style-type', 'none');
    }

    // Clicking the label text toggles the checkbox.
    await exportPage.getByText('Another task1', { exact: true }).click();
    await expect(first).toBeChecked();
    await exportPage.getByText('Another task1', { exact: true }).click();
    await expect(first).not.toBeChecked();
  } finally {
    await app.close();
    rmSync(base, { recursive: true, force: true });
  }
});
