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
  pressShortcut,
  seedLibrary,
  statusLine,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * Smart capitalization and auto-spell-check while typing: a typed
 * sentence start capitalizes and the letter is announced, a lone "i"
 * becomes "I", misspellings are underlined while typing (in the source
 * overlay and in rich text, where the span also carries
 * aria-invalid), and the underlines never reach the stored file.
 * Both settings are on by default and can be turned off.
 */

async function launchSeededApp(
  noteContent: string,
): Promise<{ app: ElectronApplication; page: Page; paths: SeedPaths }> {
  const paths = seedLibrary([{ name: 'Seeded', files: [{ name: 'Typing.md', content: noteContent }] }]);
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  await openNotebook(page, 'Seeded');
  await openGridEntry(page, 'Typing.md');
  await expect(page.getByRole('heading', { name: 'Typing', level: 1 })).toBeVisible({ timeout: 30000 });
  return { app, page, paths };
}

async function openSourceEditor(page: Page) {
  await pressShortcut(page, 'Control+E');
  const editor = page.getByRole('textbox', { name: 'Markdown source' });
  await expect(editor).toBeVisible({ timeout: 30000 });
  await editor.click();
  await page.keyboard.press('Control+End');
  return editor;
}

test('typing a sentence capitalizes its first letter and announces it', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp('# Typing\n\n');
  try {
    const editor = await openSourceEditor(page);
    await page.keyboard.type('h');
    await expect(statusLine(page)).toContainText('H', { timeout: 5000 });
    await page.keyboard.type('ello. world');
    await expect(editor).toHaveValue('# Typing\n\nHello. World', { timeout: 10000 });
  } finally {
    await closeApp(app, paths);
  }
});

test('a lone "i" is capitalized when the word is completed', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp('# Typing\n\n');
  try {
    const editor = await openSourceEditor(page);
    await page.keyboard.type('i met i ');
    await expect(editor).toHaveValue('# Typing\n\nI met I ', { timeout: 10000 });
  } finally {
    await closeApp(app, paths);
  }
});

test('a misspelling is underlined while typing and never reaches the stored file', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp('# Typing\n\n');
  try {
    const editor = await openSourceEditor(page);
    await page.keyboard.type('say teh ');
    await expect(editor).toHaveValue('# Typing\n\nSay teh ', { timeout: 10000 });
    await expect(page.locator('span.typing-issue-spelling', { hasText: 'teh' })).toBeVisible({
      timeout: 10000,
    });
    const notePath = path.join(paths.libraryDir, 'Seeded', 'Typing.md');
    await expect.poll(() => readFileSync(notePath, 'utf8'), { timeout: 30000 }).toContain('Say teh');
    expect(readFileSync(notePath, 'utf8')).not.toContain('typing-issue');
  } finally {
    await closeApp(app, paths);
  }
});

test('rich text capitalizes a sentence and marks a misspelling with aria-invalid', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp('# Typing\n\nFirst sentence.\n');
  try {
    await pressShortcut(page, 'Control+E');
    await page.getByRole('button', { name: 'Rich text' }).click();
    const editor = page.getByRole('textbox', { name: 'Rich text editor' });
    await expect(editor).toBeVisible({ timeout: 30000 });
    // Put the caret at the end of the last paragraph, the way a
    // keyboard user lands there with End or Control+End — not at the
    // editor root between blocks, where the browser wraps typed text
    // in a new paragraph of its own.
    await page.evaluate(() => {
      const richText = document.querySelector('.rich-text-editor') as HTMLElement | null;
      if (!richText) return;
      const lastBlock = richText.querySelector('p:last-of-type') ?? richText;
      const range = document.createRange();
      range.selectNodeContents(lastBlock);
      range.collapse(false);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      richText.focus();
    });
    await page.keyboard.type(' hello teh ');
    await expect(editor).toContainText('Hello', { timeout: 10000 });
    await expect(
      page.locator('span.typing-issue-spelling[aria-invalid="spelling"]', { hasText: 'teh' }),
    ).toBeVisible({ timeout: 10000 });
    const notePath = path.join(paths.libraryDir, 'Seeded', 'Typing.md');
    await expect.poll(() => readFileSync(notePath, 'utf8'), { timeout: 30000 }).toContain('Hello');
    expect(readFileSync(notePath, 'utf8')).not.toContain('typing-issue');
  } finally {
    await closeApp(app, paths);
  }
});

test('turning auto-capitalization off in Settings leaves typed text alone', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp('# Typing\n\n');
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      if ((await page.getByRole('dialog', { name: 'Settings' }).count()) > 0) break;
      await pressShortcut(page, 'Control+Alt+S');
      await page.waitForTimeout(500);
    }
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await page.getByRole('checkbox', { name: 'Auto-capitalization while typing' }).uncheck();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // The note is already open (launchSeededApp opened it); the
    // setting takes effect for the next edit.
    const editor = await openSourceEditor(page);
    await page.keyboard.type('hello');
    await expect(editor).toHaveValue('# Typing\n\nhello', { timeout: 10000 });
  } finally {
    await closeApp(app, paths);
  }
});
