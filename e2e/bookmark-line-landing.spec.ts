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
 * Bookmarks list / Ctrl+Alt+J landing onto a POSITION bookmark's line
 * (Area C, 1.9.31): the 1.9.30 retest verdict is that a list-activated
 * landing moves focus to the bookmarked position, BUT JAWS goes into
 * forms/editing mode even though there is nothing to edit in reading
 * mode. The cause, verified by probe: the line landing focused the
 * line's own block element — a <p tabindex="-1"> for a paragraph, and
 * a <li tabindex="-1"> for a list or task line (a task line's <li>
 * even contains the task checkbox input). A focusable list item is a
 * documented JAWS trigger (it reads it as a listbox and enters focus
 * mode); a focusable paragraph likewise engages forms mode in reading
 * mode. The fix lands DOM focus on the line's containing heading —
 * the reading-mode-appropriate target resume and heading jumps already
 * use — while the DOM selection, which is what the screen reader's
 * virtual cursor follows, still lands on the exact bookmarked line
 * (re-selected after focus lands, so it is the most recent move).
 *
 * The contract asserted here, for both list activation and Ctrl+Alt+J:
 * the focused element is the containing heading, and the selection is
 * the bookmarked line's first words — never the heading's text, never
 * a <p> or <li>. A line before the first heading has no containing
 * heading, so it falls back to its own element; that edge is asserted
 * separately.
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

// A note whose first line sits before any heading: the line has no
// containing heading to take focus.
const INTRO_FIRST_CONTENT =
  'Opening line before any heading in this note.\n' +
  '\n' +
  '# Titled Note\n' +
  '\n' +
  '## First Section\n' +
  '\n' +
  'First section body text here.\n' +
  '\n' +
  FILLER;

function seedLongLibrary(): SeedPaths {
  return seedLibrary([{ name: 'Seeded', files: [{ name: 'Field Notes.md', content: NOTE_CONTENT }] }]);
}

function seedIntroFirstLibrary(): SeedPaths {
  return seedLibrary([{ name: 'Seeded', files: [{ name: 'Intro First.md', content: INTRO_FIRST_CONTENT }] }]);
}

async function launchSeededApp(paths: SeedPaths): Promise<{ app: ElectronApplication; page: Page; paths: SeedPaths }> {
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  return { app, page, paths };
}

async function openNote(page: Page, name = 'Field Notes.md'): Promise<void> {
  await openNotebook(page, 'Seeded');
  await openGridEntry(page, name);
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

async function readingJumpState(page: Page) {
  return page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    return {
      tag: active?.tagName ?? '',
      text: active?.textContent ?? '',
      selection: window.getSelection()?.toString() ?? '',
    };
  });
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

/**
 * Focus is on the containing heading and the selection is the
 * bookmarked line's first words — and it stays that way: no drift
 * back to the line element, the top of the note, or the saved reading
 * position.
 */
async function expectHeadingFocusLineSelection(
  page: Page,
  expected: { tag: string; text: string; selection: string },
  expectedStatus: string,
): Promise<void> {
  await expect.poll(() => readingJumpState(page), { timeout: 10000 }).toEqual(expected);
  await expect(statusLine(page)).toContainText(expectedStatus, { timeout: 30000 });
  const start = Date.now();
  while (Date.now() - start < 3000) {
    expect(await readingJumpState(page)).toEqual(expected);
    await page.waitForTimeout(250);
  }
}

test('list activation onto a paragraph line focuses the heading, selection stays on the line', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp(seedLongLibrary());
  try {
    await openNote(page);
    await placeReadingSelection(page, 'Reference details here.');
    await bookmarkCurrentPosition(page, 'Reference details');
    await moveToSection(page, 'Appendix details here.');
    await activateListBookmark(page, 'Reference details (position)');
    await expectHeadingFocusLineSelection(
      page,
      { tag: 'H2', text: 'Reference', selection: 'Reference details here.' },
      'Jumped to Reference.',
    );
  } finally {
    await closeApp(app, paths);
  }
});

test('Ctrl+Alt+J onto a paragraph line focuses the heading, selection stays on the line', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp(seedLongLibrary());
  try {
    await openNote(page);
    await placeReadingSelection(page, 'Usage details here.');
    await bookmarkCurrentHeading(page, 'Usage');
    await placeReadingSelection(page, 'Reference details here.');
    await bookmarkCurrentPosition(page, 'Reference details');
    await moveToSection(page, 'Appendix details here.');
    await pressShortcut(page, 'Control+Alt+J');
    await expectHeadingFocusLineSelection(
      page,
      { tag: 'H2', text: 'Usage', selection: 'Usage' },
      'Jumped to Usage.',
    );
    await pressShortcut(page, 'Control+Alt+J');
    await expectHeadingFocusLineSelection(
      page,
      { tag: 'H2', text: 'Reference', selection: 'Reference details here.' },
      'Jumped to Reference details.',
    );
    // Cycling on wraps to the heading bookmark again.
    await pressShortcut(page, 'Control+Alt+J');
    await expectHeadingFocusLineSelection(
      page,
      { tag: 'H2', text: 'Usage', selection: 'Usage' },
      'Jumped to Usage.',
    );
  } finally {
    await closeApp(app, paths);
  }
});

test('list activation onto a task line and a list-item line never focuses the list item', async () => {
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
    await expectHeadingFocusLineSelection(
      page,
      { tag: 'H2', text: 'Setup', selection: 'First setup task' },
      'Jumped to Setup.',
    );
    await activateListBookmark(page, 'Setup list spot (position)');
    await expectHeadingFocusLineSelection(
      page,
      { tag: 'H2', text: 'Setup', selection: 'Plain setup list' },
      'Jumped to Setup.',
    );
  } finally {
    await closeApp(app, paths);
  }
});

test('position bookmark set mid-paragraph lands its selection on the line, focus on its heading', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp(seedLongLibrary());
  try {
    await openNote(page);
    // Caret in the middle of the Reference paragraph (inside "Look
    // things up here."): the stored anchor is the line's start, and
    // the jump's selection is the line's first words — not the
    // heading before it.
    await placeReadingSelection(page, 'Look things up here.', 6);
    await bookmarkCurrentPosition(page, 'Mid reference');
    const stored = await page.evaluate(() =>
      window.a11yNotebook?.vault.getBookmarks().then((all) => all.filter((b) => b.name === 'Mid reference')),
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.anchor).toEqual({
      kind: 'offset',
      offset: NOTE_CONTENT.indexOf('Reference details here.'),
    });
    await moveToSection(page, 'Appendix details here.');
    await activateListBookmark(page, 'Mid reference (position)');
    await expectHeadingFocusLineSelection(
      page,
      { tag: 'H2', text: 'Reference', selection: 'Reference details here.' },
      'Jumped to Reference.',
    );
  } finally {
    await closeApp(app, paths);
  }
});

test('a line before the first heading falls back to its own element', async () => {
  test.setTimeout(180000);
  const { app, page, paths } = await launchSeededApp(seedIntroFirstLibrary());
  try {
    await openNotebook(page, 'Seeded');
    await openGridEntry(page, 'Intro First.md');
    await expect(page.getByRole('heading', { name: 'Titled Note', level: 1 })).toBeVisible({ timeout: 30000 });
    await placeReadingSelection(page, 'Opening line before any heading');
    await bookmarkCurrentPosition(page, 'Opening spot');
    await placeReadingSelection(page, 'First section body text here.');
    await page.waitForTimeout(1000);
    await activateListBookmark(page, 'Opening spot (position)');
    // No heading precedes the line, so there is no heading to take
    // focus: the line's own element does, with the selection on it.
    await expectHeadingFocusLineSelection(
      page,
      { tag: 'P', text: 'Opening line before any heading in this note.', selection: 'Opening line before' },
      'Jumped to the bookmarked place.',
    );
  } finally {
    await closeApp(app, paths);
  }
});
