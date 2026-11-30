import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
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
 * TEMPORARY PROBE (Area C, 1.9.31): capture the exact DOM/accessibility
 * state after a bookmark landing in reading mode, for list activation
 * vs Ctrl+Alt+J, for a plain paragraph line, a task line, and a list
 * item line. Tristen reports JAWS enters forms/editing mode on a
 * list-activated landing in reading mode; this probe identifies what
 * element actually takes focus and how Chromium exposes it.
 */

const FILLER = Array.from(
  { length: 14 },
  (_, i) => `Filler paragraph ${i + 1} to make the note long enough to scroll.\n`,
).join('\n');

const NOTE_CONTENT =
  '# Field Notes\n' +
  '\n' +
  'Intro paragraph at the top of the note.\n' +
  '\n' +
  FILLER +
  '\n' +
  '## Setup\n' +
  '\n' +
  'Setup details here. Follow these steps first.\n' +
  '\n' +
  '- [ ] First setup task to complete.\n' +
  '- Plain setup list item to read.\n' +
  '\n' +
  FILLER +
  '\n' +
  '## Usage\n' +
  '\n' +
  'Usage details here. This is the section to bookmark.\n' +
  '\n' +
  FILLER +
  '\n' +
  '## Reference\n' +
  '\n' +
  'Reference details here. Look things up here.\n' +
  '\n' +
  FILLER +
  '\n' +
  '## Appendix\n' +
  '\n' +
  'Appendix details here. This is the last section.\n' +
  '\n' +
  FILLER;

function seedLongLibrary(): SeedPaths {
  return seedLibrary([{ name: 'Seeded', files: [{ name: 'Field Notes.md', content: NOTE_CONTENT }] }]);
}

async function launchSeededApp(paths: SeedPaths): Promise<{ app: ElectronApplication; page: Page; paths: SeedPaths }> {
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  return { app, page, paths };
}

async function openNote(page: Page): Promise<void> {
  await openNotebook(page, 'Seeded');
  await openGridEntry(page, 'Field Notes.md');
  await expect(page.getByRole('heading', { name: 'Field Notes', level: 1 })).toBeVisible({ timeout: 30000 });
}

async function placeReadingSelection(page: Page, text: string, offset = 1): Promise<void> {
  await page.evaluate(
    ({ wanted, at }) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      let node: Text | null;
      while ((node = walker.nextNode() as Text | null)) {
        if (node.data.includes(wanted)) nodes.push(node);
      }
      const target = nodes[0];
      if (!target) throw new Error(`Reading text not found: ${wanted}`);
      const range = document.createRange();
      range.setStart(target, Math.min(at, target.data.length - 1));
      range.collapse(true);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    },
    { wanted: text, at: offset },
  );
}

interface FocusDump {
  tag: string;
  role: string | null;
  tabindex: string | null;
  text: string;
  outer: string;
  isContentEditable: boolean;
  editableAncestor: string | null;
  selection: string;
  selectionAnchorParentTag: string;
}

async function dumpFocus(page: Page): Promise<FocusDump> {
  const dom = await page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    const selection = window.getSelection();
    const anchorParent = selection?.anchorNode?.parentElement;
    const editableAncestor = active?.closest(
      'input, textarea, select, [contenteditable="true"], [role="textbox"]',
    ) as HTMLElement | null;
    return {
      tag: active?.tagName ?? '',
      role: active?.getAttribute('role'),
      tabindex: active?.getAttribute('tabindex'),
      text: (active?.textContent ?? '').slice(0, 120),
      outer: (active?.outerHTML ?? '').slice(0, 300),
      isContentEditable: active?.isContentEditable ?? false,
      editableAncestor: editableAncestor ? `${editableAncestor.tagName}[${editableAncestor.getAttribute('role') ?? ''}]` : null,
      selection: selection?.toString() ?? '',
      selectionAnchorParentTag: anchorParent?.tagName ?? '',
    };
  });
  // Accessibility-tree role for the focused element, from the DOM:
  // Chromium exposes a plain <p>/<li>/<h2> with its implicit role
  // (paragraph/listitem/heading); the probe records the tag and any
  // explicit role, which is what JAWS's heuristics key on.
  return dom;
}

async function bookmarkCurrentHeading(page: Page, expectedName: string): Promise<void> {
  await pressShortcut(page, 'Control+Alt+H');
  const nameDialog = page.getByRole('dialog', { name: 'Name bookmark' });
  await expect(nameDialog).toBeVisible();
  await expect(nameDialog.getByLabel('Bookmark name')).toHaveValue(expectedName);
  await nameDialog.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(nameDialog).toBeHidden({ timeout: 30000 });
}

async function bookmarkCurrentPosition(page: Page, shortName: string): Promise<void> {
  await pressShortcut(page, 'Control+Alt+B');
  const nameDialog = page.getByRole('dialog', { name: 'Name bookmark' });
  await expect(nameDialog).toBeVisible();
  await nameDialog.getByLabel('Bookmark name').fill(shortName);
  await nameDialog.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(nameDialog).toBeHidden({ timeout: 30000 });
}

async function moveToSection(page: Page, text: string): Promise<void> {
  const paragraph = page.locator('p', { hasText: text }).first();
  await expect(paragraph).toBeVisible({ timeout: 30000 });
  await paragraph.scrollIntoViewIfNeeded();
  await paragraph.click({ position: { x: 10, y: 8 } });
  await placeReadingSelection(page, text);
  await page.waitForTimeout(1000);
}

async function activateListBookmark(page: Page, buttonName: string | RegExp): Promise<void> {
  const bookmarkButton = page.getByRole('button', { name: buttonName });
  await expect(bookmarkButton).toBeVisible({ timeout: 30000 });
  await bookmarkButton.focus();
  await expect(bookmarkButton).toBeFocused();
  await page.keyboard.press('Enter');
}

test('probe: list activation onto a plain paragraph line', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp(seedLongLibrary());
  try {
    await openNote(page);
    await placeReadingSelection(page, 'Reference details here.');
    await bookmarkCurrentPosition(page, 'Reference details');
    await moveToSection(page, 'Appendix details here.');
    await activateListBookmark(page, 'Reference details (position)');
    await expect(statusLine(page)).toContainText('Jumped to Reference.', { timeout: 30000 });
    await page.waitForTimeout(1500);
    const dump = await dumpFocus(page);
    console.log('PARAGRAPH-LINE LIST ACTIVATION:', JSON.stringify(dump, null, 2));
  } finally {
    await closeApp(app, paths);
  }
});

test('probe: Ctrl+Alt+J onto a plain paragraph line', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp(seedLongLibrary());
  try {
    await openNote(page);
    await placeReadingSelection(page, 'Usage details here.');
    await bookmarkCurrentHeading(page, 'Usage');
    await placeReadingSelection(page, 'Reference details here.');
    await bookmarkCurrentPosition(page, 'Reference details');
    await moveToSection(page, 'Appendix details here.');
    // From Appendix, J wraps to the first bookmark (Usage heading), then again to Reference.
    await pressShortcut(page, 'Control+Alt+J');
    await expect(statusLine(page)).toContainText('Jumped to Usage.', { timeout: 30000 });
    const headingDump = await dumpFocus(page);
    console.log('HEADING Ctrl+Alt+J:', JSON.stringify(headingDump, null, 2));
    await pressShortcut(page, 'Control+Alt+J');
    await expect(statusLine(page)).toContainText('Jumped to Reference.', { timeout: 30000 });
    await page.waitForTimeout(1500);
    const lineDump = await dumpFocus(page);
    console.log('PARAGRAPH-LINE Ctrl+Alt+J:', JSON.stringify(lineDump, null, 2));
  } finally {
    await closeApp(app, paths);
  }
});

test('probe: list activation onto a task line and a plain list item line', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp(seedLongLibrary());
  try {
    await openNote(page);
    await placeReadingSelection(page, 'First setup task to complete.');
    await bookmarkCurrentPosition(page, 'Setup task spot');
    await placeReadingSelection(page, 'Plain setup list item to read.');
    await bookmarkCurrentPosition(page, 'Setup list spot');
    await moveToSection(page, 'Appendix details here.');
    await activateListBookmark(page, 'Setup task spot (position)');
    await expect(statusLine(page)).toContainText('Jumped to Setup.', { timeout: 30000 });
    await page.waitForTimeout(1500);
    const taskDump = await dumpFocus(page);
    console.log('TASK-LINE LIST ACTIVATION:', JSON.stringify(taskDump, null, 2));
    await activateListBookmark(page, 'Setup list spot (position)');
    await expect(statusLine(page)).toContainText('Jumped to Setup.', { timeout: 30000 });
    await page.waitForTimeout(1500);
    const listDump = await dumpFocus(page);
    console.log('LIST-ITEM-LINE LIST ACTIVATION:', JSON.stringify(listDump, null, 2));
  } finally {
    await closeApp(app, paths);
  }
});

test('probe: position bookmark set mid-paragraph lands where', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp(seedLongLibrary());
  try {
    await openNote(page);
    // Caret in the middle of the Reference paragraph (inside "Look things up here.").
    await placeReadingSelection(page, 'Look things up here.', 6);
    await bookmarkCurrentPosition(page, 'Mid reference');
    await moveToSection(page, 'Appendix details here.');
    await activateListBookmark(page, 'Mid reference (position)');
    await expect(statusLine(page)).toContainText('Jumped to Reference.', { timeout: 30000 });
    await page.waitForTimeout(1500);
    const dump = await dumpFocus(page);
    console.log('MID-PARAGRAPH LIST ACTIVATION:', JSON.stringify(dump, null, 2));
    const stored = await page.evaluate(() =>
      window.a11yNotebook?.vault
        .getBookmarks()
        .then((all) => all.filter((b) => b.name === 'Mid reference')),
    );
    console.log('STORED MID-PARAGRAPH BOOKMARK:', JSON.stringify(stored));
  } finally {
    await closeApp(app, paths);
  }
});
