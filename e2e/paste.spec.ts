import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import path from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { zip } from '../src/test/test-zip';
import { buildSystemClipboardPayload, fileUrlForPath } from '../src/shared/system-clipboard';
import {
  closeApp,
  copyFileToClipboard,
  dismissTutorial,
  launchApp,
  openGridEntry,
  openNotebook,
  pressShortcut,
  seedLibrary,
  statusLine,
  switchView,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * Guided paste end-to-end pass: clipboard text, HTML, pictures, and
 * whole files pasted into a notebook go through the guided flow — the
 * note-or-attachment, format, and name questions for content, and the
 * copy-or-Alius plus file-name questions for whole files — instead of
 * landing silently. Clipboard content is written with the Async
 * Clipboard API in the renderer (the same API the app's editor paste
 * already relies on); whole files are put on the OS clipboard the way
 * Explorer or Finder does, through the main-process clipboard module.
 */

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
  pageErrors: string[];
}

async function launchPasteApp(): Promise<LaunchedApp> {
  const paths = seedLibrary([
    {
      name: 'Seeded',
      files: [
        { name: 'Seeded note.md', content: '# Seeded note\n' },
        { name: 'Page.html', content: '<h1>Page</h1><p>Some text.</p>' },
      ],
    },
    { name: 'Second', files: [] },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await waitForApp(page);
  await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeVisible({ timeout: 30000 });
  await dismissTutorial(page);
  return { app, page, paths, pageErrors };
}

/** Click the panel (not a row or an editor) so Ctrl+V reaches the panel paste handler. */
async function focusPanel(page: Page): Promise<void> {
  await page.getByText(/Items in /, { exact: false }).first().click();
}

/**
 * Clipboard writes for the paste scenarios go through the main-process
 * clipboard module: the app blocks every renderer permission request
 * (electron/main.ts), so the Async Clipboard API is denied in the
 * renderer and cannot stage the clipboard. Writing from the main
 * process is the same clipboard a user copy lands on.
 */
async function writeTextClipboard(app: ElectronApplication, text: string): Promise<void> {
  await app.evaluate(({ clipboard }, value) => clipboard.writeText(value), text);
}

async function writeHtmlClipboard(app: ElectronApplication, html: string, plain: string): Promise<void> {
  await app.evaluate(
    ({ clipboard, ClipboardItem }, { htmlValue, plainValue }) =>
      clipboard.write([new ClipboardItem({ 'text/html': htmlValue, 'text/plain': plainValue })]),
    { htmlValue: html, plainValue: plain },
  );
}

/** A 1x1 red PNG, for the picture-paste scenario. */
async function writeImageClipboard(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ clipboard, ClipboardItem }) => {
    const base64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    return clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]);
  });
}

/**
 * What a browser puts on the clipboard for "Copy image": the picture
 * bytes plus HTML carrying the <img> tag (and its alt text, when the
 * source provides one) — and, for a figure, its caption.
 */
async function writeWebImageClipboard(app: ElectronApplication, html: string, plain?: string): Promise<void> {
  await app.evaluate(
    ({ clipboard, ClipboardItem }, { htmlValue, plainValue }) => {
      const base64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const types: Record<string, Blob> = {
        'image/png': new Blob([bytes], { type: 'image/png' }),
        'text/html': new Blob([htmlValue], { type: 'text/html' }),
      };
      if (plainValue !== undefined) types['text/plain'] = new Blob([plainValue], { type: 'text/plain' });
      return clipboard.write([new ClipboardItem(types)]);
    },
    { htmlValue: html, plainValue: plain },
  );
}

function pasteDialog(page: Page) {
  return page.getByRole('dialog', { name: 'Paste into notebook' });
}

test('paste text as a markdown note, named from its first line', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page } = launched;
    await openNotebook(page, 'Seeded');
    await writeTextClipboard(app, 'Shopping list\n- milk\n- bread');
    await focusPanel(page);
    await pressShortcut(page, 'Control+V');
    const dialog = pasteDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('Shopping list');
    await expect(dialog.getByLabel('Format')).toHaveValue('markdown');
    await dialog.getByRole('button', { name: 'Paste' }).click();
    await expect(statusLine(page)).toContainText('Pasted Shopping list.md into Seeded.', { timeout: 30000 });
    // No auto-open: the note lands in the grid and is not opened.
    await expect(page.getByRole('gridcell', { name: 'Shopping list.md' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Shopping list' })).toHaveCount(0);
    await expect(page.getByText('milk', { exact: true })).toHaveCount(0);
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste HTML as a rich-text note, keeping its heading', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page } = launched;
    await openNotebook(page, 'Seeded');
    await writeHtmlClipboard(app, '<h1>Meeting notes</h1><p>Decisions from today.</p>', 'Meeting notes');
    await focusPanel(page);
    await pressShortcut(page, 'Control+V');
    const dialog = pasteDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Format')).toHaveValue('html');
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('Meeting notes');
    await dialog.getByRole('button', { name: 'Paste' }).click();
    await expect(statusLine(page)).toContainText('Pasted Meeting notes.html into Seeded.', { timeout: 30000 });
    // No auto-open: the note lands in the grid and is not opened.
    await expect(page.getByRole('gridcell', { name: 'Meeting notes.html' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Meeting notes' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Meeting notes', level: 1 })).toHaveCount(0);
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste structured HTML as markdown, converting headings, lists, and tables', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page } = launched;
    await openNotebook(page, 'Seeded');
    await writeHtmlClipboard(
      app,
      '<h1>Guide</h1><ul><li>First step</li><li>Second step</li></ul>' +
        '<table><tr><th>Name</th><th>Value</th></tr><tr><td>Alpha</td><td>1</td></tr></table>',
      'Guide',
    );
    await focusPanel(page);
    await pressShortcut(page, 'Control+V');
    const dialog = pasteDialog(page);
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Format').selectOption('markdown');
    await dialog.getByRole('button', { name: 'Paste' }).click();
    await expect(statusLine(page)).toContainText('Pasted Guide.md into Seeded.', { timeout: 30000 });
    // No auto-open: the note lands in the grid and is not opened.
    await expect(page.getByRole('gridcell', { name: 'Guide.md' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Guide' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Guide', level: 1 })).toHaveCount(0);
    await expect(page.getByText('First step', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Alpha', { exact: true })).toHaveCount(0);
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste text as plain text', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page } = launched;
    await openNotebook(page, 'Seeded');
    await writeTextClipboard(app, 'Quick reminder\nCall back tomorrow.');
    await focusPanel(page);
    await pressShortcut(page, 'Control+V');
    const dialog = pasteDialog(page);
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Format').selectOption('txt');
    await dialog.getByRole('button', { name: 'Paste' }).click();
    await expect(statusLine(page)).toContainText('Pasted Quick reminder.txt into Seeded.', { timeout: 30000 });
    // No auto-open: the note lands in the grid and is not opened.
    await expect(page.getByRole('gridcell', { name: 'Quick reminder.txt' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Quick reminder' })).toHaveCount(0);
    await expect(page.getByText('Call back tomorrow.')).toHaveCount(0);
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste a whole file as a copy, through the copy-or-Alius prompt', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    const fixtureDir = path.join(paths.baseDir, 'fixtures');
    mkdirSync(fixtureDir, { recursive: true });
    const fixturePath = path.join(fixtureDir, 'Report.txt');
    writeFileSync(fixturePath, 'Quarterly report contents.\n', 'utf8');
    await openNotebook(page, 'Seeded');
    await copyFileToClipboard(app, fixturePath);
    await focusPanel(page);
    await pressShortcut(page, 'Control+V');
    const dialog = page.getByRole('dialog', { name: 'Import file' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /Make a copy/ })).toBeChecked();
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('Report.txt');
    // A plain-text file has only one import-as type, so the dialog states
    // it instead of asking: no Import as group appears.
    await expect(dialog.getByRole('group', { name: 'Import as' })).toHaveCount(0);
    await expect(dialog.getByText('It will import as a note you can read and edit.')).toBeVisible();
    // Single-type file: opening focus stays in the File name textbox.
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByRole('gridcell', { name: 'Report.txt' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Pasted Report.txt into Seeded.');
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

/**
 * Focus a grid row exactly as a keyboard user does: clicking the cell
 * focuses it (DetailsView onClick focuses currentTarget), so the
 * Ctrl+V below arrives with grid focus rather than panel focus.
 */
async function focusGridRow(page: Page, name: string): Promise<void> {
  const cell = page.getByRole('gridcell', { name });
  await cell.click();
  await expect(cell).toBeFocused();
}

/** A minimal valid .docx, built with the shared test ZIP builder. */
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

test('paste an Explorer-copied .txt file from grid focus', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    const fixtureDir = path.join(paths.baseDir, 'fixtures');
    mkdirSync(fixtureDir, { recursive: true });
    const fixturePath = path.join(fixtureDir, 'Report.txt');
    writeFileSync(fixturePath, 'Quarterly report contents.\n', 'utf8');
    await openNotebook(page, 'Seeded');
    await copyFileToClipboard(app, fixturePath);
    // 1.9.34 retest regression: pasting from Explorer into the Notes
    // and Files grid did nothing — the native paste event never
    // arrived for a real keypress from grid focus. Ctrl+V now reads
    // the system clipboard in the main process instead.
    await focusGridRow(page, 'Seeded note.md');
    await pressShortcut(page, 'Control+V');
    const dialog = page.getByRole('dialog', { name: 'Import file' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /Make a copy/ })).toBeChecked();
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('Report.txt');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByRole('gridcell', { name: 'Report.txt' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Pasted Report.txt into Seeded.');
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste an Explorer-copied .docx file from grid focus', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    const fixtureDir = path.join(paths.baseDir, 'fixtures');
    mkdirSync(fixtureDir, { recursive: true });
    const fixturePath = path.join(fixtureDir, 'Typing Speeds.docx');
    writeFileSync(fixturePath, typingSpeedsDocx());
    await openNotebook(page, 'Seeded');
    await copyFileToClipboard(app, fixturePath);
    await focusGridRow(page, 'Seeded note.md');
    await pressShortcut(page, 'Control+V');
    const dialog = page.getByRole('dialog', { name: 'Import file' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /Make a copy/ })).toBeChecked();
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('Typing Speeds.docx');
    // A Word document asks how to import it: a file by default, or a
    // note holding the extracted text.
    await expect(dialog.getByRole('radio', { name: /^File$/ })).toBeChecked();
    await expect(dialog.getByRole('radio', { name: /^Note$/ })).toBeVisible();
    // 1.9.37 retest: with an Import As choice, the dialog opens with
    // focus on the checked Import As option, not the File name textbox.
    await expect(dialog.getByRole('radio', { name: /^File$/ })).toBeFocused();
    await expect(dialog.getByRole('textbox', { name: 'File name' })).not.toBeFocused();
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByRole('gridcell', { name: 'Typing Speeds.docx' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Pasted Typing Speeds.docx into Seeded.');
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste an Explorer-copied .docx file as a note, extracting its text', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    const fixtureDir = path.join(paths.baseDir, 'fixtures');
    mkdirSync(fixtureDir, { recursive: true });
    const fixturePath = path.join(fixtureDir, 'Typing Speeds.docx');
    writeFileSync(fixturePath, typingSpeedsDocx());
    await openNotebook(page, 'Seeded');
    await copyFileToClipboard(app, fixturePath);
    await focusGridRow(page, 'Seeded note.md');
    await pressShortcut(page, 'Control+V');
    const dialog = page.getByRole('dialog', { name: 'Import file' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: /^Note$/ }).click();
    // The file name follows the chosen type: a note takes the .txt extension.
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('Typing Speeds.txt');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByRole('gridcell', { name: 'Typing Speeds.txt' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Pasted Typing Speeds.txt into Seeded.');
    expect(readFileSync(path.join(paths.libraryDir, 'Seeded', 'Typing Speeds.txt'), 'utf8')).toBe(
      'Typing speeds vary widely.',
    );
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste an Explorer-copied .csv file as a note instead of a spreadsheet', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    const fixtureDir = path.join(paths.baseDir, 'fixtures');
    mkdirSync(fixtureDir, { recursive: true });
    const fixturePath = path.join(fixtureDir, 'Data.csv');
    writeFileSync(fixturePath, 'Name,Value\nAlpha,1\n', 'utf8');
    await openNotebook(page, 'Seeded');
    await copyFileToClipboard(app, fixturePath);
    await focusGridRow(page, 'Seeded note.md');
    await pressShortcut(page, 'Control+V');
    const dialog = page.getByRole('dialog', { name: 'Import file' });
    await expect(dialog).toBeVisible();
    // A CSV file defaults to a spreadsheet; the note choice keeps its contents as text.
    await expect(dialog.getByRole('radio', { name: /^Spreadsheet$/ })).toBeChecked();
    await dialog.getByRole('radio', { name: /^Note$/ }).click();
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('Data.txt');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByRole('gridcell', { name: 'Data.txt' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Pasted Data.txt into Seeded.');
    expect(readFileSync(path.join(paths.libraryDir, 'Seeded', 'Data.txt'), 'utf8')).toBe('Name,Value\nAlpha,1\n');
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

/**
 * Stage a clipboard shaped like a real Explorer copy: the file list
 * as text/uri-list when `includeUriList` is true, the plain path as
 * text, the raw FileNameW bytes, and the shell formats Explorer
 * writes alongside them. The earlier paste tests staged only a bare
 * text/uri-list, so a real Explorer clipboard — whose uri-list
 * normalization the read cannot rely on — never reached the handler
 * in a test.
 */
async function writeExplorerStyleClipboard(
  app: ElectronApplication,
  filePath: string,
  includeUriList: boolean,
): Promise<void> {
  const fileNameWBase64 = Buffer.from(`${filePath}\0`, 'utf16le').toString('base64');
  // The uri list is the platform payload when it is one (Windows,
  // Linux); on macOS the payload is a plist, so build the uri list
  // from the path instead.
  const payload = buildSystemClipboardPayload([filePath], process.platform);
  const uriList = includeUriList
    ? (payload?.format === 'text/uri-list' ? payload.data : `${fileUrlForPath(filePath)}\r\n`)
    : null;
  await app.evaluate(
    ({ clipboard, ClipboardItem }, { file, fileNameW, uri }) => {
      const bytes = Uint8Array.from(atob(fileNameW), (character) => character.charCodeAt(0));
      const dropEffect = new Uint8Array([1, 0, 0, 0]);
      const idList = new Uint8Array([0x14, 0, 0, 0, 1, 0, 0, 0]);
      const types: Record<string, Blob> = {
        'text/plain': new Blob([file], { type: 'text/plain' }),
        'electron application/osclipboard;format="FileNameW"': new Blob([bytes]),
        'electron application/osclipboard;format="Preferred DropEffect"': new Blob([dropEffect]),
        'electron application/osclipboard;format="Shell IDList Array"': new Blob([idList]),
      };
      if (uri) types['text/uri-list'] = new Blob([uri], { type: 'text/uri-list' });
      return clipboard.write([new ClipboardItem(types)]);
    },
    { file: filePath, fileNameW: fileNameWBase64, uri: uriList },
  );
}

test('paste an Explorer-copied .txt file from grid focus with a multi-format clipboard', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    const fixtureDir = path.join(paths.baseDir, 'fixtures');
    mkdirSync(fixtureDir, { recursive: true });
    const fixturePath = path.join(fixtureDir, 'Report.txt');
    writeFileSync(fixturePath, 'Quarterly report contents.\n', 'utf8');
    await openNotebook(page, 'Seeded');
    // A real Explorer copy carries shell formats alongside the uri
    // list; the read must survive them and still find the file.
    await writeExplorerStyleClipboard(app, fixturePath, true);
    await focusGridRow(page, 'Seeded note.md');
    await pressShortcut(page, 'Control+V');
    const dialog = page.getByRole('dialog', { name: 'Import file' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /Make a copy/ })).toBeChecked();
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('Report.txt');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByRole('gridcell', { name: 'Report.txt' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Pasted Report.txt into Seeded.');
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste an Explorer-copied .txt file from grid focus when the uri-list is missing', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    const fixtureDir = path.join(paths.baseDir, 'fixtures');
    mkdirSync(fixtureDir, { recursive: true });
    const fixturePath = path.join(fixtureDir, 'Report.txt');
    writeFileSync(fixturePath, 'Quarterly report contents.\n', 'utf8');
    await openNotebook(page, 'Seeded');
    // 1.9.35 retest regression: a real Explorer copy still pasted
    // nothing. The read trusted only the text/uri-list normalization;
    // when that yields nothing for a real Explorer copy, the raw
    // FileNameW bytes are the file list.
    await writeExplorerStyleClipboard(app, fixturePath, false);
    await focusGridRow(page, 'Seeded note.md');
    await pressShortcut(page, 'Control+V');
    const dialog = page.getByRole('dialog', { name: 'Import file' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /Make a copy/ })).toBeChecked();
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('Report.txt');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByRole('gridcell', { name: 'Report.txt' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Pasted Report.txt into Seeded.');
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste a whole file as an Alius, keeping the original', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    const fixtureDir = path.join(paths.baseDir, 'fixtures');
    mkdirSync(fixtureDir, { recursive: true });
    const fixturePath = path.join(fixtureDir, 'Report.txt');
    writeFileSync(fixturePath, 'Quarterly report contents.\n', 'utf8');
    await openNotebook(page, 'Seeded');
    await copyFileToClipboard(app, fixturePath);
    await focusPanel(page);
    await pressShortcut(page, 'Control+V');
    const dialog = page.getByRole('dialog', { name: 'Import file' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel(/Create an Alius/).click();
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(page.getByRole('gridcell', { name: 'Report.txt.alius' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Imported Report.txt as an Alius. The original file was kept.');
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste with no notebook selected asks which notebook to use', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page } = launched;
    // No notebook is opened: the Notebooks grid is showing, and no
    // notebook is selected.
    await page.getByRole('heading', { name: 'Notebooks' }).click();
    await writeTextClipboard(app, 'Loose thought\nWorth keeping.');
    await pressShortcut(page, 'Control+V');
    const picker = page.getByRole('dialog', { name: 'Choose a notebook' });
    await expect(picker).toBeVisible();
    await picker.getByLabel('Second', { exact: true }).click();
    await picker.getByRole('button', { name: 'Paste here' }).click();
    const dialog = pasteDialog(page);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Paste' }).click();
    await expect(statusLine(page)).toContainText('Pasted Loose thought.md into Second.', { timeout: 30000 });
    // The note landed in Second: open that notebook and find it there.
    await switchView(page, 'Control+2', async () =>
      page.getByRole('row', { name: /Second\s+notebook/ }).count(),
    );
    await openNotebook(page, 'Second');
    await expect(page.getByRole('gridcell', { name: 'Loose thought.md' })).toBeVisible({ timeout: 30000 });
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste a picture as an attachment, keeping its description', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page } = launched;
    await openNotebook(page, 'Seeded');
    await writeImageClipboard(app);
    await focusPanel(page);
    await pressShortcut(page, 'Control+V');
    const dialog = pasteDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('Pasted image');
    await dialog.getByRole('textbox', { name: /Alt text/ }).fill('A red dot');
    await dialog.getByRole('button', { name: 'Paste' }).click();
    await expect(page.getByRole('gridcell', { name: 'Pasted image.png' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Pasted Pasted image.png into Seeded.');
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste dialog opens with focus on the New Note radio, not the file name', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page } = launched;
    await openNotebook(page, 'Seeded');
    await writeTextClipboard(app, 'Shopping list\n- milk\n- bread');
    await focusPanel(page);
    await pressShortcut(page, 'Control+V');
    const dialog = pasteDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: 'New note' })).toBeFocused();
    await expect(dialog.getByRole('textbox', { name: 'File name' })).not.toBeFocused();
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste a web-copied picture keeps the alt text the source provides', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    await openNotebook(page, 'Seeded');
    await writeWebImageClipboard(
      app,
      '<html><body><!--StartFragment-->' +
        '<img src="https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Example.jpg/320px-Example.jpg" alt="A red dot on white">' +
        '<!--EndFragment--></body></html>',
      'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Example.jpg/320px-Example.jpg',
    );
    await focusPanel(page);
    await pressShortcut(page, 'Control+V');
    const dialog = pasteDialog(page);
    await expect(dialog).toBeVisible();
    // The alt text arrives pre-filled from the copied image: the user
    // keeps it by pasting, and the stored picture carries it.
    await expect(dialog.getByRole('textbox', { name: /Alt text/ })).toHaveValue('A red dot on white');
    await dialog.getByRole('button', { name: 'Paste' }).click();
    await expect(page.getByRole('gridcell', { name: 'Pasted image.png' })).toBeVisible({ timeout: 30000 });
    await expect(statusLine(page)).toContainText('Pasted Pasted image.png into Seeded.');
    await openGridEntry(page, 'Pasted image.png');
    const savedAlt = page.getByRole('textbox', { name: /Image description/ });
    await expect(savedAlt).toBeVisible({ timeout: 30000 });
    await expect(savedAlt).toHaveValue('A red dot on white');
    expect(readFileSync(path.join(paths.libraryDir, 'Seeded', 'Pasted image.png')).length).toBeGreaterThan(0);
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste a web-copied picture without alt text keeps its figure caption', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page } = launched;
    await openNotebook(page, 'Seeded');
    await writeWebImageClipboard(
      app,
      '<html><body><!--StartFragment-->' +
        '<figure><img src="https://example.com/dot.jpg">' +
        '<figcaption>A red dot, captioned</figcaption></figure>' +
        '<!--EndFragment--></body></html>',
    );
    await focusPanel(page);
    await pressShortcut(page, 'Control+V');
    const dialog = pasteDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: /Alt text/ })).toHaveValue('A red dot, captioned');
    await dialog.getByRole('button', { name: 'Paste' }).click();
    await expect(page.getByRole('gridcell', { name: 'Pasted image.png' })).toBeVisible({ timeout: 30000 });
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste a web-copied picture into an open Markdown note inserts it inline', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    await openNotebook(page, 'Seeded');
    await openGridEntry(page, 'Seeded note.md');
    await expect(page.getByRole('heading', { name: 'Seeded note', level: 1 })).toBeVisible({ timeout: 30000 });
    await pressShortcut(page, 'Control+E');
    const editor = page.getByRole('textbox', { name: 'Markdown source' });
    await expect(editor).toBeVisible({ timeout: 30000 });
    await editor.click();
    await writeWebImageClipboard(
      app,
      '<html><body><!--StartFragment-->' +
        '<img src="https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Example.jpg/320px-Example.jpg" alt="A red dot on white">' +
        '<!--EndFragment--></body></html>',
    );
    await pressShortcut(page, 'Control+V');
    await expect(editor).toHaveValue(/!\[A red dot on white\]\(Pasted%20image\.png\)/, { timeout: 30000 });
    await pressShortcut(page, 'Control+S');
    await expect(statusLine(page)).toContainText('Saved Seeded note.', { timeout: 30000 });
    // The picture survives the save: the note file holds the inline
    // image reference with its description, and the reading view shows it.
    const saved = readFileSync(path.join(paths.libraryDir, 'Seeded', 'Seeded note.md'), 'utf8');
    expect(saved).toContain('![A red dot on white](Pasted%20image.png)');
    expect(readFileSync(path.join(paths.libraryDir, 'Seeded', 'Pasted image.png')).length).toBeGreaterThan(0);
    await pressShortcut(page, 'Control+E');
    await expect(statusLine(page)).toContainText('Mode switched to read-only.', { timeout: 30000 });
    await expect(page.getByRole('img', { name: 'A red dot on white' })).toBeVisible({ timeout: 30000 });
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('insert an image into a Markdown note with the toolbar', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { page, paths } = launched;
    // A picture already in the notebook, for the toolbar to insert.
    const dotPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    writeFileSync(path.join(paths.libraryDir, 'Seeded', 'Dot.png'), dotPng);
    await openNotebook(page, 'Seeded');
    await openGridEntry(page, 'Seeded note.md');
    await expect(page.getByRole('heading', { name: 'Seeded note', level: 1 })).toBeVisible({ timeout: 30000 });
    await pressShortcut(page, 'Control+E');
    await page.getByRole('button', { name: 'Rich text', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Rich text editor' });
    await expect(editor).toBeVisible({ timeout: 30000 });
    await editor.click();
    await page
      .getByRole('toolbar', { name: 'Rich text formatting' })
      .getByRole('button', { name: 'Insert image' })
      .click();
    // The toolbar asks in the app's own dialog (the native prompt it
    // used to ask with does not work in Electron), with the picture's
    // description required.
    const dialog = page.getByRole('dialog', { name: 'Insert image' });
    await expect(dialog).toBeVisible({ timeout: 30000 });
    await dialog.getByLabel('Library image path').fill('Dot.png');
    await dialog.getByLabel('Image description').fill('A red dot');
    await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
    // The inserted picture is written back as a note-relative Markdown
    // reference with its description, not the internal library URL.
    await page.getByRole('button', { name: 'Plain source', exact: true }).click();
    const source = page.getByRole('textbox', { name: 'Markdown source' });
    await expect(source).toHaveValue(/!\[A red dot\]\(Dot\.png\)/, { timeout: 30000 });
    await pressShortcut(page, 'Control+S');
    await expect(statusLine(page)).toContainText('Saved Seeded note.', { timeout: 30000 });
    const saved = readFileSync(path.join(paths.libraryDir, 'Seeded', 'Seeded note.md'), 'utf8');
    expect(saved).toContain('![A red dot](Dot.png)');
    await pressShortcut(page, 'Control+E');
    await expect(statusLine(page)).toContainText('Mode switched to read-only.', { timeout: 30000 });
    await expect(page.getByRole('img', { name: 'A red dot' })).toBeVisible({ timeout: 30000 });
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste a web-copied picture into an open HTML note in source mode inserts it inline', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    await openNotebook(page, 'Seeded');
    await openGridEntry(page, 'Page.html');
    await expect(page.getByRole('heading', { name: 'Page', level: 1 })).toBeVisible({ timeout: 30000 });
    await pressShortcut(page, 'Control+E');
    // HTML notes open in Plain source by default: this is the view a
    // paste into an open HTML note lands in, and it used to swallow a
    // picture paste entirely (the source textarea only handled
    // Markdown). No switch to Rich text here, deliberately.
    const editor = page.getByRole('textbox', { name: 'HTML source' });
    await expect(editor).toBeVisible({ timeout: 30000 });
    await editor.click();
    await writeWebImageClipboard(
      app,
      '<html><body><!--StartFragment-->' +
        '<img src="https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Example.jpg/320px-Example.jpg" alt="A red dot on white">' +
        '<!--EndFragment--></body></html>',
    );
    await pressShortcut(page, 'Control+V');
    await expect(editor).toHaveValue(/<img[^>]*alt="A red dot on white"[^>]*>/, { timeout: 30000 });
    await expect(editor).toHaveValue(/vault-file:\/\/attachment\/Seeded\/Pasted%20image\.png/);
    await pressShortcut(page, 'Control+S');
    await expect(statusLine(page)).toContainText('Saved Page.', { timeout: 30000 });
    // The picture survives the save: the note file holds the inline
    // image with its description, and the reading view shows it.
    const saved = readFileSync(path.join(paths.libraryDir, 'Seeded', 'Page.html'), 'utf8');
    expect(saved).toContain('alt="A red dot on white"');
    expect(saved).toContain('vault-file://attachment/Seeded/Pasted%20image.png');
    expect(readFileSync(path.join(paths.libraryDir, 'Seeded', 'Pasted image.png')).length).toBeGreaterThan(0);
    await pressShortcut(page, 'Control+E');
    await expect(statusLine(page)).toContainText('Mode switched to read-only.', { timeout: 30000 });
    await expect(page.getByRole('img', { name: 'A red dot on white' })).toBeVisible({ timeout: 30000 });
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});

test('paste a web-copied picture into an open HTML note inserts it inline', async () => {
  let launched: LaunchedApp | null = null;
  try {
    launched = await launchPasteApp();
    const { app, page, paths } = launched;
    await openNotebook(page, 'Seeded');
    await openGridEntry(page, 'Page.html');
    await expect(page.getByRole('heading', { name: 'Page', level: 1 })).toBeVisible({ timeout: 30000 });
    await pressShortcut(page, 'Control+E');
    await page.getByRole('button', { name: 'Rich text', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Rich text editor' });
    await expect(editor).toBeVisible({ timeout: 30000 });
    await editor.click();
    await writeWebImageClipboard(
      app,
      '<html><body><!--StartFragment-->' +
        '<img src="https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Example.jpg/320px-Example.jpg" alt="A red dot on white">' +
        '<!--EndFragment--></body></html>',
    );
    await pressShortcut(page, 'Control+V');
    const inserted = editor.locator('img[alt="A red dot on white"]');
    await expect(inserted).toHaveCount(1, { timeout: 30000 });
    await expect(inserted).toHaveAttribute('src', /vault-file:\/\/attachment\/Seeded\/Pasted%20image\.png/);
    await pressShortcut(page, 'Control+S');
    await expect(statusLine(page)).toContainText('Saved Page.', { timeout: 30000 });
    // The picture survives the save: the note file holds the inline
    // image with its description, and the reading view shows it.
    const saved = readFileSync(path.join(paths.libraryDir, 'Seeded', 'Page.html'), 'utf8');
    expect(saved).toContain('alt="A red dot on white"');
    expect(saved).toContain('vault-file://attachment/Seeded/Pasted%20image.png');
    await pressShortcut(page, 'Control+E');
    await expect(statusLine(page)).toContainText('Mode switched to read-only.', { timeout: 30000 });
    await expect(page.getByRole('img', { name: 'A red dot on white' })).toBeVisible({ timeout: 30000 });
    expect(launched.pageErrors).toEqual([]);
  } finally {
    if (launched) await closeApp(launched.app, launched.paths);
  }
});
