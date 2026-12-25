import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { zip } from '../src/test/test-zip';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  pressShortcut,
  seedLibrary,
  statusLine,
  switchView,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * 1.9.41 retest, shell items Playwright can settle (speech itself is
 * Tristen's): the Import file-name dialog reached from the file picker
 * (Ctrl+Shift+I, native picker stubbed in the main process as in
 * protected-pdf-import.spec.ts), the Ctrl+M tag announcements landing
 * after their delay in the real app, and Favorites removal focus at
 * the end of / past the end of the list plus a multi-item Ctrl+N add.
 *
 * Already covered elsewhere, deliberately not duplicated here:
 * - Favorites Shift+F10 short menu, Remove Favorite to the next item,
 *   Ctrl+N single add, Manage Add Favorite… already-a-favorite staged
 *   until Apply: e2e/favorites.spec.ts; end-of-list, only-favorite,
 *   multi-item announcement, and staged-Cancel variants:
 *   src/test/favorites-view.test.tsx.
 * - Tag announcement delay at 399/400 ms with fake timers:
 *   src/test/note-metadata-dialog.test.tsx ("note metadata dialog
 *   announcement timing (1.9.41)").
 * - Ctrl+1/2/3/4 view announcement + grid/task-row focus:
 *   e2e/calendar-announce.spec.ts.
 * - Import dialog unit behavior (focus, rename, cleared name, invalid
 *   name): src/test/paste-dialogs.test.tsx; the same dialog reached by
 *   pasting a whole file: e2e/paste.spec.ts.
 */

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
  pageErrors: string[];
}

async function launchSeededApp(): Promise<LaunchedApp> {
  const paths = seedLibrary([
    {
      name: 'Seeded',
      files: [
        { name: 'Seeded note.md', content: '# Seeded note\n' },
        { name: 'Page.webpage.html', content: '<h1>Captured page</h1><p>Some text.</p>' },
      ],
    },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await waitForApp(page);
  await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeVisible({ timeout: 30000 });
  await dismissTutorial(page);
  return { app, page, paths, pageErrors };
}

/** Open the Seeded notebook by keyboard: Ctrl+2 lands in the Notebooks grid, Enter opens it. */
async function openSeededNotebook(page: Page): Promise<void> {
  await pressShortcut(page, 'Control+2');
  await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeFocused({ timeout: 30000 });
  await page.keyboard.press('Enter');
  await expect(page.getByText('Items in Seeded', { exact: true })).toBeVisible({ timeout: 30000 });
}

/**
 * Stub Electron's native open-file dialog in the main process so the
 * file-picker import flow can be driven end to end (the established
 * pattern from protected-pdf-import.spec.ts / no-auto-open.spec.ts).
 * The stub must be installed before the Import command runs.
 */
async function stubImportDialog(app: ElectronApplication, filePaths: string[]): Promise<void> {
  await app.evaluate(({ dialog }, paths) => {
    (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = async () => ({
      canceled: false,
      filePaths: paths,
    });
  }, filePaths);
}

function writeFixture(paths: SeedPaths, name: string, content: string | Buffer): string {
  const fixtureDir = path.join(paths.baseDir, 'fixtures');
  mkdirSync(fixtureDir, { recursive: true });
  const fixturePath = path.join(fixtureDir, name);
  writeFileSync(fixturePath, content);
  return fixturePath;
}

/** Ctrl+Shift+I in Notes and Files imports into the open notebook through the picker. */
async function importFromPicker(app: ElectronApplication, page: Page, fixturePath: string) {
  await stubImportDialog(app, [fixturePath]);
  await pressShortcut(page, 'Control+Shift+I');
  const dialog = page.getByRole('dialog', { name: 'Import file' });
  await expect(dialog).toBeVisible({ timeout: 30000 });
  return dialog;
}

/** A minimal valid .docx, built with the shared test ZIP builder (as in paste.spec.ts). */
function typingSpeedsDocx(): Buffer {
  const wordNs = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const relNs = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const typesNs = 'http://schemas.openxmlformats.org/package/2006/content-types';
  const document =
    `<w:document xmlns:w="${wordNs}"><w:body><w:p><w:r><w:t>Typing speeds vary widely.</w:t></w:r></w:p>` +
    `<w:sectPr/></w:body></w:document>`;
  return zip({
    '[Content_Types].xml': `<Types xmlns="${typesNs}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${relNs}"><Relationship Id="doc" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': document,
    'word/styles.xml': `<w:styles xmlns:w="${wordNs}"/>`,
  });
}

test('M1+M4 picker import of a .txt opens in File name, rejects a slash name in place, then imports renamed', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchSeededApp();
    const { app, page, paths } = launched;
    const fixturePath = writeFixture(paths, 'Report.txt', 'Quarterly report contents.\n');
    await openSeededNotebook(page);
    const dialog = await importFromPicker(app, page, fixturePath);

    // Single-type file: no Import As group, the plain sentence instead,
    // and opening focus in the File name textbox holding the usual name.
    await expect(dialog.getByRole('group', { name: 'Import as' })).toHaveCount(0);
    await expect(dialog.getByText('It will import as a note you can read and edit.')).toBeVisible();
    const name = dialog.getByRole('textbox', { name: 'File name' });
    await expect(name).toHaveValue('Report.txt');
    await expect(name).toBeFocused();

    // M4: a slash in the name keeps the dialog open, explains in an
    // alert tied to the textbox, and returns focus to the textbox.
    await pressShortcut(page, 'Control+a');
    await page.keyboard.type('Bad/name.txt');
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('alert')).toHaveText('Enter a file name without separators or reserved characters.');
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(name).toHaveAccessibleDescription('Enter a file name without separators or reserved characters.');
    await expect(page.getByRole('gridcell', { name: 'Bad/name.txt' })).toHaveCount(0);

    // Fixing the name clears the error; Enter imports under the new name.
    await pressShortcut(page, 'Control+a');
    await page.keyboard.type('Renamed report.txt');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('gridcell', { name: 'Renamed report.txt' })).toBeVisible({
      timeout: 30000,
    });
    await expect(statusLine(page)).toHaveText('Imported Renamed report.txt. The original file was kept.', {
      timeout: 30000,
    });
    expect(readFileSync(path.join(paths.libraryDir, 'Seeded', 'Renamed report.txt'), 'utf8')).toBe(
      'Quarterly report contents.\n',
    );
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('M2 picker import of a .docx opens on the checked Import As option and keeps a rename with the chosen extension', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchSeededApp();
    const { app, page, paths } = launched;
    const fixturePath = writeFixture(paths, 'Typing Speeds.docx', typingSpeedsDocx());
    await openSeededNotebook(page);
    const dialog = await importFromPicker(app, page, fixturePath);

    // Multi-type file: File name is present, but opening focus is the
    // checked Import As option (File), not the textbox.
    const name = dialog.getByRole('textbox', { name: 'File name' });
    await expect(name).toHaveValue('Typing Speeds.docx');
    await expect(dialog.getByRole('radio', { name: /^File$/ })).toBeChecked();
    await expect(dialog.getByRole('radio', { name: /^File$/ })).toBeFocused();
    await expect(name).not.toBeFocused();

    // ArrowDown chooses Note; the file name follows to the .txt extension.
    await page.keyboard.press('ArrowDown');
    await expect(dialog.getByRole('radio', { name: /^Note$/ })).toBeChecked();
    await expect(name).toHaveValue('Typing Speeds.txt');

    // Tab order from the Import As group: Import choice, then File name.
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('radio', { name: /Make a copy/ })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(name).toBeFocused();

    // Rename keeps the chosen type's extension; Enter imports the note.
    await pressShortcut(page, 'Control+a');
    await page.keyboard.type('Annual report.txt');
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('gridcell', { name: 'Annual report.txt' })).toBeVisible({
      timeout: 30000,
    });
    await expect(statusLine(page)).toHaveText('Imported Annual report.txt. The original file was kept.', {
      timeout: 30000,
    });
    expect(readFileSync(path.join(paths.libraryDir, 'Seeded', 'Annual report.txt'), 'utf8')).toBe(
      'Typing speeds vary widely.',
    );
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('M3 clearing File name on a picker import uses the usual destination name', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchSeededApp();
    const { app, page, paths } = launched;
    const fixturePath = writeFixture(paths, 'Report.txt', 'Quarterly report contents.\n');
    await openSeededNotebook(page);
    const dialog = await importFromPicker(app, page, fixturePath);

    const name = dialog.getByRole('textbox', { name: 'File name' });
    await expect(name).toBeFocused();
    await pressShortcut(page, 'Control+a');
    await page.keyboard.press('Backspace');
    await expect(name).toHaveValue('');
    await page.keyboard.press('Enter');

    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('gridcell', { name: 'Report.txt' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toHaveText('Imported Report.txt. The original file was kept.', {
      timeout: 30000,
    });
    expect(readFileSync(path.join(paths.libraryDir, 'Seeded', 'Report.txt'), 'utf8')).toBe(
      'Quarterly report contents.\n',
    );
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

interface TagEvent {
  kind: 'enter' | 'focus' | 'status';
  text: string;
  at: number;
}

/**
 * Record, in the page, the Enter keydown, every focus landing, and
 * every change to the metadata dialog's polite live region, with
 * timestamps — so the announcement delay (400 ms in
 * NoteMetadataDialog) and its order after the focus move are checked
 * in the real app, not just with fake timers. Speech is Tristen's.
 */
async function installTagEventRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = window as unknown as { __tagEvents: TagEvent[] };
    store.__tagEvents = [];
    const status = document.querySelector('[role="dialog"] [role="status"]');
    if (!status) throw new Error('Metadata dialog status region not found.');
    new MutationObserver(() => {
      store.__tagEvents.push({ kind: 'status', text: status.textContent ?? '', at: performance.now() });
    }).observe(status, { childList: true, characterData: true, subtree: true });
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Enter') {
          store.__tagEvents.push({ kind: 'enter', text: 'Enter', at: performance.now() });
        }
      },
      true,
    );
    document.addEventListener('focusin', (event) => {
      const element = event.target as HTMLElement;
      const label =
        element.getAttribute('aria-label') ?? element.closest('label')?.textContent ?? element.textContent ?? '';
      store.__tagEvents.push({ kind: 'focus', text: label.trim(), at: performance.now() });
    });
  });
}

async function resetTagEvents(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __tagEvents: TagEvent[] }).__tagEvents = [];
  });
}

async function readTagEvents(page: Page): Promise<TagEvent[]> {
  return page.evaluate(() => (window as unknown as { __tagEvents: TagEvent[] }).__tagEvents);
}

/**
 * The exact announcement text must land at least 300 ms after the
 * Enter that triggered it (the dialog delays 400 ms; 300 leaves timer
 * slack while still failing a synchronous, spoken-over announcement),
 * and, when the action moves focus, after that focus landing.
 */
function expectDelayedAnnouncement(events: TagEvent[], text: string, focusLabel?: string): void {
  const enter = events.find((event) => event.kind === 'enter');
  const status = events.find((event) => event.kind === 'status' && event.text === text);
  expect(enter, `Enter recorded before "${text}"`).toBeTruthy();
  expect(status, `live region received "${text}"`).toBeTruthy();
  expect(status!.at - enter!.at).toBeGreaterThanOrEqual(300);
  if (focusLabel) {
    const focus = events.find((event) => event.kind === 'focus' && event.text === focusLabel && event.at >= enter!.at);
    expect(focus, `focus landed on "${focusLabel}"`).toBeTruthy();
    expect(status!.at).toBeGreaterThan(focus!.at);
  }
}

test('T1+T2 Ctrl+M tag add, remove one, and remove all announce in full after the delay', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchSeededApp();
    const { page } = launched;
    await openSeededNotebook(page);
    const cell = page.getByRole('gridcell', { name: 'Page.webpage.html', exact: true });
    await expect(cell).toBeVisible({ timeout: 30000 });
    await cell.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Captured page', level: 1 })).toBeVisible({
      timeout: 30000,
    });

    await pressShortcut(page, 'Control+M');
    const dialog = page.getByRole('dialog', { name: 'Tags and metadata — Page.webpage.html' });
    await expect(dialog).toBeVisible({ timeout: 30000 });
    await installTagEventRecorder(page);
    const dialogStatus = dialog.getByRole('status');
    const newTag = dialog.getByLabel('New tag');

    // T1: type a tag, Enter. Focus stays/lands in New tag and the
    // announcement arrives whole, after the delay.
    await newTag.focus();
    await page.keyboard.type('captured');
    await resetTagEvents(page);
    await page.keyboard.press('Enter');
    await expect(dialogStatus).toHaveText('Added tag captured.', { timeout: 10000 });
    await expect(newTag).toBeFocused();
    await expect(dialog.getByLabel('Tag 1')).toHaveValue('captured');
    expectDelayedAnnouncement(await readTagEvents(page), 'Added tag captured.');

    // T2, one tag: Remove tag captured moves focus to the New tag
    // field; the announcement follows it, in full, after the delay.
    await dialog.getByRole('button', { name: 'Remove tag captured' }).focus();
    await resetTagEvents(page);
    await page.keyboard.press('Enter');
    await expect(dialogStatus).toHaveText('Removed tag captured.', { timeout: 10000 });
    await expect(newTag).toBeFocused();
    expectDelayedAnnouncement(await readTagEvents(page), 'Removed tag captured.', 'New tag');

    // T2, remove all: add one back, then Remove all tags.
    await newTag.focus();
    await page.keyboard.type('research');
    await page.keyboard.press('Enter');
    await expect(dialogStatus).toHaveText('Added tag research.', { timeout: 10000 });
    await dialog.getByRole('button', { name: 'Remove all tags' }).focus();
    await resetTagEvents(page);
    await page.keyboard.press('Enter');
    await expect(dialogStatus).toHaveText('Removed all tags.', { timeout: 10000 });
    await expect(dialog.getByLabel('New tag')).toBeFocused();
    expectDelayedAnnouncement(await readTagEvents(page), 'Removed all tags.', 'New tag');

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('F2+F3 removing the last then only favorite focuses previous then Manage Favorites; Ctrl+N adds two with named shortcuts', async () => {
  const paths = seedLibrary([
    { name: 'Research', files: [{ name: 'Plan.md', content: '# Plan\n\nWeekly plan.\n' }] },
    { name: 'Templates', files: [{ name: 'Meeting.md', content: '# Meeting\n\nNotes.\n' }] },
  ]);
  writeFileSync(
    path.join(paths.libraryDir, '.a11ynotebook', 'favorites.json'),
    JSON.stringify(
      [
        {
          id: 'plan',
          path: 'Research/Plan.md',
          kind: 'note',
          name: 'Plan',
          shortcut: 'Alt+1',
          order: 0,
          created: '2026-12-08T00:00:00.000Z',
        },
        {
          id: 'meeting',
          path: 'Templates/Meeting.md',
          kind: 'note',
          name: 'Meeting',
          shortcut: 'Alt+2',
          order: 1,
          created: '2026-12-08T00:00:00.000Z',
        },
      ],
      null,
      2,
    ),
    'utf8',
  );
  let app: ElectronApplication | null = null;
  try {
    const launched = await launchApp(paths.userDataDir);
    app = launched.app;
    const page = launched.page;
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await waitForApp(page);
    await dismissTutorial(page);
    await switchView(page, 'Control+8', async () => page.getByRole('heading', { name: /Favorites in/ }).count());

    const plan = page.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ });
    const meeting = page.getByRole('button', { name: /Meeting \(Alt\+2\) — Note/ });
    await expect(plan).toBeVisible({ timeout: 30000 });
    await expect(meeting).toBeVisible();

    // F2 at the end of the list: Shift+F10 short menu, ArrowDown to
    // Remove Favorite, Enter — immediate, announced, focus previous.
    await meeting.focus();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Actions for Meeting' });
    await expect(menu).toBeVisible({ timeout: 5000 });
    await expect(menu.getByRole('menuitem')).toHaveText(['Open', 'Remove Favorite', 'Manage Favorites']);
    await expect(menu.getByRole('menuitem', { name: 'Open' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Remove Favorite' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(statusLine(page)).toHaveText('Removed Meeting from Favorites.', {
      timeout: 10000,
    });
    await expect(meeting).toHaveCount(0);
    await expect(plan).toBeFocused();

    // F2 with none left: focus lands on Manage Favorites, empty state shown.
    await page.keyboard.press('Shift+F10');
    const menu2 = page.getByRole('menu', { name: 'Actions for Plan' });
    await expect(menu2).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(statusLine(page)).toHaveText('Removed Plan from Favorites.', { timeout: 10000 });
    await expect(plan).toHaveCount(0);
    await expect(page.getByText(/No favorites yet/)).toBeVisible();
    const manage = page.getByRole('button', { name: 'Manage Favorites' });
    await expect(manage).toBeFocused();

    // F3: Ctrl+N lists non-favorites; check two by keyboard and add.
    // Group order is Notebooks (Research, Templates), Notes (Plan),
    // Templates (Meeting), so three Tabs reach Meeting.
    await pressShortcut(page, 'Control+N');
    const dialog = page.getByRole('dialog', { name: 'Add Favorites' });
    await expect(dialog).toBeVisible({ timeout: 10000 });
    const researchBox = dialog.getByRole('checkbox', {
      name: 'Research — Notebook — Library root',
    });
    await expect(researchBox).toBeFocused();
    await page.keyboard.press('Space');
    await expect(researchBox).toBeChecked();
    const meetingBox = dialog.getByRole('checkbox', { name: 'Meeting — Template — Templates' });
    // Tab through the groups (built-in templates sit between Plan and
    // Meeting) until Meeting is focused.
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      if (await meetingBox.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(meetingBox).toBeFocused();
    await page.keyboard.press('Space');
    await expect(meetingBox).toBeChecked();

    // Saves immediately: announcement names both items and shortcuts,
    // both appear in the view, focus returns to Manage Favorites.
    await dialog.getByRole('button', { name: 'Add selected to Favorites' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(statusLine(page)).toHaveText(
      'Added Research to Favorites, shortcut Alt+1. Added Meeting to Favorites, shortcut Alt+2.',
      { timeout: 10000 },
    );
    await expect(page.getByRole('button', { name: /Research \(Alt\+1\) — Notebook/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Meeting \(Alt\+2\) — Note/ })).toBeVisible();
    await expect(manage).toBeFocused();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
