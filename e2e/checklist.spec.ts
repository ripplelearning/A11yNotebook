import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  openGridEntry,
  openNotebook,
  seedLibrary,
  statusLine,
  switchView,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * Bare `[ ]` / `[x]` lines are checklists, not tasks: in reading mode
 * each line renders as a checkbox named by its own line's text,
 * toggling it flips the marker in the file, and the items never
 * appear in the Tasks view — only the real `- [ ]` task line does.
 */

const NOTE_CONTENT =
  '# Shopping\n' +
  '\n' +
  '[ ] Buy milk\n' +
  '[ ] Buy bread\n' +
  '[x] Buy eggs\n' +
  '\n' +
  '- [ ] Call the store\n';

async function launchSeededApp(): Promise<{ app: ElectronApplication; page: Page; paths: SeedPaths }> {
  const paths = seedLibrary([{ name: 'Seeded', files: [{ name: 'Shopping.md', content: NOTE_CONTENT }] }]);
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  await openNotebook(page, 'Seeded');
  await openGridEntry(page, 'Shopping.md');
  await expect(page.getByRole('heading', { name: 'Shopping', level: 1 })).toBeVisible({ timeout: 30000 });
  return { app, page, paths };
}

test('bare bracket lines toggle in place and never appear in the Tasks view', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp();
  try {
    // Each checklist line is a checkbox named by its own line's text;
    // the real task line keeps its own checkbox too.
    const milk = page.getByRole('checkbox', { name: 'Mark complete: Buy milk', exact: true });
    await expect(milk).toBeVisible({ timeout: 30000 });
    await expect(milk).not.toBeChecked();
    await expect(
      page.getByRole('checkbox', { name: 'Mark incomplete: Buy eggs', exact: true }),
    ).toBeChecked();
    await expect(
      page.getByRole('checkbox', { name: 'Mark complete: Call the store', exact: true }),
    ).toBeVisible();

    // Toggling the checklist item flips its marker in the file.
    await milk.click();
    await expect(
      page.getByRole('checkbox', { name: 'Mark incomplete: Buy milk', exact: true }),
    ).toBeChecked({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Checklist item marked complete.', { timeout: 5000 });
    const notePath = path.join(paths.libraryDir, 'Seeded', 'Shopping.md');
    await expect.poll(() => readFileSync(notePath, 'utf8'), { timeout: 30000 }).toContain('[x] Buy milk');
    expect(readFileSync(notePath, 'utf8')).toContain('- [ ] Call the store');

    // The Tasks view shows only the real task, never the checklist items.
    await switchView(page, 'Control+4', async () =>
      page.getByRole('checkbox', { name: 'Call the store', exact: true }).count(),
    );
    await expect(page.getByRole('checkbox', { name: 'Call the store', exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect(page.getByRole('checkbox', { name: 'Buy milk', exact: true })).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: 'Buy bread', exact: true })).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: 'Buy eggs', exact: true })).toHaveCount(0);
  } finally {
    await closeApp(app, paths);
  }
});
