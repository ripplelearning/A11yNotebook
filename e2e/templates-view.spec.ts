import { test, expect } from '@playwright/test';
import { closeApp, dismissTutorial, launchApp, seedLibrary, statusLine, switchView, waitForApp } from './helpers';

test.describe('templates view', () => {
  test('Contents and Ctrl+9 reach Templates; Enter creates from the template; Edit template opens it', async () => {
    const paths = seedLibrary([
      { name: 'Research', files: [{ name: 'Plan.md', content: '# Plan\n' }] },
      {
        name: 'Templates/Work',
        files: [
          {
            name: 'Report.md',
            content: '# {{title}}\n\nNotebook: {{notebook}}\nClient: {{Client Name}}\n',
          },
        ],
      },
    ]);
    const { app, page } = await launchApp(paths.userDataDir);
    try {
      await waitForApp(page);
      await dismissTutorial(page);

      // Reachable from Contents.
      await switchView(page, 'Control+0', async () => page.getByRole('heading', { name: /Contents in/ }).count());
      await page.getByRole('button', { name: /^Templates \(\d+\)$/ }).click();
      await expect(page.getByRole('heading', { name: /Templates in/ })).toBeVisible({ timeout: 10000 });
      await expect(statusLine(page)).toHaveText('Templates', { timeout: 10000 });

      // Built-in templates are seeded as files and listed; the nested
      // template lists flat with its folder path.
      await expect(page.getByRole('button', { name: 'Daily — Template' })).toBeVisible({ timeout: 10000 });
      const report = page.getByRole('button', { name: 'Report — Template — Templates/Work' });
      await expect(report).toBeVisible();

      // Enter on a template creates a new note from that template.
      await report.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'New note from template' });
      await expect(dialog).toBeVisible({ timeout: 10000 });
      await expect(dialog.getByLabel('Template')).toHaveValue('user:Templates/Work/Report.md');
      await dialog.getByLabel('Notebook').selectOption('Research');
      await dialog.getByLabel('Note title').fill('Quarterly report');
      await dialog.getByRole('button', { name: 'Create note' }).click();
      await expect(page.getByRole('tab', { name: 'Quarterly report' })).toBeVisible({ timeout: 10000 });
      await expect(statusLine(page)).toHaveText('Note created from template.', { timeout: 10000 });

      // Back to Templates with Ctrl+9 (focus leaves the editor first:
      // view shortcuts do not fire while editing text).
      await page.getByRole('tab', { name: 'Quarterly report' }).click();
      await switchView(page, 'Control+9', async () => page.getByRole('heading', { name: /Templates in/ }).count());
      await expect(statusLine(page)).toHaveText('Templates', { timeout: 10000 });

      // "Edit template" on the context menu opens the template itself.
      const daily = page.getByRole('button', { name: 'Daily — Template' });
      await daily.focus();
      await page.keyboard.press('Shift+F10');
      const menu = page.getByRole('menu', { name: 'Actions for Daily.md' });
      await expect(menu).toBeVisible({ timeout: 5000 });
      await expect(menu.getByRole('menuitem', { name: /New note from template/ })).toBeVisible();
      await page.keyboard.press('ArrowDown');
      await expect(menu.getByRole('menuitem', { name: /Edit template/ })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('textbox', { name: 'Markdown source' })).toBeVisible({ timeout: 10000 });
      await expect(statusLine(page)).toHaveText('Editing template Daily.', { timeout: 10000 });
    } finally {
      await closeApp(app, paths);
    }
  });
});
