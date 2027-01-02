import { expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { buildSystemClipboardPayload } from '../src/shared/system-clipboard';

/**
 * Dismiss the first-run Welcome Tutorial if it is open. The tour opens
 * on a fresh profile (or after an update, when the stored version is
 * older) and its modal blocks command shortcuts and makes the rest of
 * the shell inert, so every spec must dismiss it before interacting
 * with the app. Clicking Close is the real user path; closing also
 * records the current version, so the tour does not reopen in the same
 * profile.
 *
 * The tour opens shortly after launch once no library switch is in
 * flight, so wait briefly for it to appear instead of assuming it is
 * already there. If it never appears (already suppressed or seen),
 * this is a no-op.
 */
export async function dismissTutorial(page: Page): Promise<void> {
  const tutorial = page.getByRole('dialog', { name: 'Welcome Tutorial' });
  try {
    await tutorial.waitFor({ state: 'visible', timeout: 10000 });
  } catch {
    return;
  }
  await tutorial.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(tutorial).toHaveCount(0);
}

export interface SeedFile {
  name: string;
  content: string | Uint8Array;
}

export interface SeedNotebook {
  name: string;
  files: SeedFile[];
}

export interface SeedPaths {
  libraryDir: string;
  userDataDir: string;
  baseDir: string;
}

/**
 * The platform temp dir, canonicalized. On macOS tmpdir() returns a path
 * under /var/folders/…, and /var is a symlink to /private/var, so any
 * path built on it traverses a symlink. The app rejects symlink ancestors
 * on import (electron/vault/import.ts: assertNoSymlinks), so E2E fixtures
 * handed to Import must live under the canonical path instead. realpathSync
 * is a no-op where the temp dir holds no symlink (Linux /tmp, Windows),
 * so this changes nothing on those platforms.
 */
export function canonicalTempDir(): string {
  return realpathSync(tmpdir());
}

/**
 * Seed a throwaway library on disk and point a fresh user-data dir at it,
 * so the app launches with the library open exactly as a returning user
 * would. Notes (Markdown/HTML/text) are recorded as app-created in the
 * provenance sidecar, keyed the way the app keys them (SHA-256 of the
 * file's device, inode, and birth time); without that record the app
 * treats a note as an external file and opens an "Open external file"
 * dialog instead. Attachments (.csv, .xlsx, .pdf, .epub, …) need no
 * provenance record: the vault scan picks them up as attachments.
 *
 * The library lives under the platform temp dir by default. Pass
 * `baseDir` to seed elsewhere: deleting a note moves it to the Recycle
 * Bin, and some mounts (a tmpfs /tmp) refuse trashing, so a test that
 * deletes a note seeds under a trashable folder instead.
 */
export function seedLibrary(notebooks: SeedNotebook[], baseDir?: string): SeedPaths {
  const base = baseDir ?? mkdtempSync(path.join(canonicalTempDir(), 'a11y-e2e-verify-'));
  const libraryDir = path.join(base, 'library');
  const userDataDir = path.join(base, 'user-data');
  mkdirSync(path.join(libraryDir, '.a11ynotebook'), { recursive: true });
  mkdirSync(userDataDir, { recursive: true });
  const provenance: Record<string, string> = {};
  for (const notebook of notebooks) {
    const notebookDir = path.join(libraryDir, notebook.name);
    mkdirSync(notebookDir, { recursive: true });
    for (const file of notebook.files) {
      const filePath = path.join(notebookDir, file.name);
      writeFileSync(filePath, file.content);
      if (/\.(md|html?|txt)$/i.test(file.name)) {
        const stat = statSync(filePath);
        if (!stat.isFile() || stat.ino <= 0 || stat.birthtimeMs <= 0) {
          throw new Error(`Seed note ${file.name} has no usable file identity for provenance.`);
        }
        const identity = createHash('sha256').update(`${stat.dev}:${stat.ino}:${stat.birthtimeMs}`).digest('hex');
        provenance[identity] = 'created';
      }
    }
  }
  writeFileSync(
    path.join(libraryDir, '.a11ynotebook', 'provenance.json'),
    JSON.stringify({ version: 1, records: provenance }, null, 2),
    'utf8',
  );
  const now = new Date();
  writeFileSync(
    path.join(userDataDir, 'recent-vault.json'),
    JSON.stringify(
      {
        lastOpened: libraryDir,
        recent: [{ path: libraryDir, name: 'library', lastOpenedAt: now.toISOString() }],
      },
      null,
      2,
    ),
    'utf8',
  );
  return { libraryDir, userDataDir, baseDir: base };
}

/**
 * Seed the header speech setting (1.9.44) in the user-data settings
 * mirror, the fallback the app reads when the library has no
 * settings file of its own. Specs written against the pre-1.9.44
 * header markup seed 'standard'; the concise default needs no seed.
 * The file carries only the fields validateSettings requires, so
 * every other setting takes its default.
 */
export function seedHeaderSpeech(paths: SeedPaths, mode: 'concise' | 'standard'): void {
  seedSettings(paths, { headerSpeech: mode });
}

/**
 * Seed settings overrides (header speech, command buttons) in the
 * same user-data settings mirror seedHeaderSpeech writes. The file
 * carries only the fields validateSettings requires plus the
 * overrides, so every other setting takes its default — in
 * particular showCommandButtons defaults to false, so the Grid and
 * spreadsheet button strips are hidden unless a spec seeds true.
 */
export function seedSettings(
  paths: SeedPaths,
  overrides: { headerSpeech?: 'concise' | 'standard'; showCommandButtons?: boolean },
): void {
  writeFileSync(
    path.join(paths.userDataDir, 'settings.json'),
    JSON.stringify({ autosaveDelay: 900, theme: 'dark', fontSize: 16, shortcuts: {}, ...overrides }, null, 2),
    'utf8',
  );
}

/**
 * Launch the app. No executablePath is passed: Playwright defaults to
 * node_modules/.bin/electron, the electron package's own launcher, which
 * resolves the per-platform binary (electron.exe on Windows) and downloads
 * it on demand if the postinstall step skipped it. A hardcoded
 * node_modules/electron/dist/electron path is missing on Windows (no .exe)
 * and breaks whenever the binary was never downloaded.
 *
 * `extraArgs` adds Chromium/Electron flags for one test: the dictation
 * tests pass the fake-media flags so getUserMedia succeeds without a
 * real microphone.
 */
export async function launchApp(userDataDir: string, extraArgs: string[] = []): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: ['.', '--no-sandbox', '--disable-gpu', `--user-data-dir=${userDataDir}`, ...extraArgs],
  });
  const page = await app.firstWindow();
  return { app, page };
}

export async function closeApp(app: ElectronApplication | null, paths: SeedPaths): Promise<void> {
  await app?.close();
  try {
    rmSync(paths.baseDir, { recursive: true, force: true });
  } catch {
    // Best effort: a leftover temp dir never fails the test.
  }
}

/**
 * Wait for the app shell to render. Cold Vite compile can lag the first
 * render well past the default 5s expect timeout, so use the full 30s.
 *
 * On the Windows CI runner the renderer module load intermittently
 * stalls outright: the static index.html title is there but the shell
 * never paints (a blank window for the full 30s, in a different spec
 * each run, while the launches before and after it load fine). That
 * load is never retried by the app, so reload once and wait again —
 * a genuinely broken shell stays blank after the reload and still
 * fails here, and no test state exists yet at launch to lose.
 */
export async function waitForApp(page: Page): Promise<void> {
  await expect(page).toHaveTitle(/A11y Notebook/);
  const banner = page.getByRole('banner', { name: 'Application header' });
  try {
    await expect(banner).toBeVisible({ timeout: 20000 });
  } catch {
    await page.reload();
    await expect(page).toHaveTitle(/A11y Notebook/);
    await expect(banner).toBeVisible({ timeout: 30000 });
  }
}

/** The footer status line, where the app reports saves, jumps, and errors. */
export function statusLine(page: Page) {
  return page.getByRole('contentinfo', { name: 'Status bar' }).getByRole('status');
}

/**
 * The app-level save confirmation region: Grid and spreadsheet
 * saved / already saved / cannot save announce here (polite,
 * ~450 ms), not in the status bar, since 1.9.44 Area C.
 */
export function saveConfirmation(page: Page) {
  return page.getByTestId('save-confirmation');
}

/**
 * Microphone picker (1.9.31): when more than one microphone is
 * available, starting dictation asks which one to use. The
 * fake-device flags list two fake inputs, so the picker appears in
 * E2E — choose the first (preselected) microphone and continue. With
 * a single microphone the picker never appears and this returns
 * once the wait expires, so callers must not rely on it starting
 * dictation by itself.
 */
export async function chooseMicrophoneIfAsked(page: Page): Promise<void> {
  const picker = page.getByRole('dialog', { name: 'Choose a microphone' });
  try {
    await picker.waitFor({ state: 'visible', timeout: 5000 });
  } catch {
    return;
  }
  await picker.getByRole('button', { name: 'Use this microphone' }).click();
}

/**
 * The platform's Ctrl-equivalent modifier for app shortcuts: on macOS the
 * app listens for Command (Meta) where the shortcut string says Ctrl
 * (src/shared/command-registry.ts: on Mac the Ctrl slot is event.metaKey,
 * and a physical Ctrl press never triggers a command). Playwright's
 * keyboard.press sends exactly the modifiers named, so a literal
 * 'Control+…' press on macOS reaches the app but matches nothing — that
 * is why 9 of 15 E2E tests failed the first time they ran on macOS
 * (release 1.9.15). Alt and Shift stay as named; never send Control and
 * Meta together — the app requires the other modifier clear on Mac.
 *
 * One exception: 'Control+Home' is not an app shortcut. In the bookmark
 * test it is the browser's native "caret to start of document" in a
 * textarea, and on macOS that binding is Command+Up, so it maps to
 * 'Meta+ArrowUp' instead of the mechanical 'Meta+Home'.
 */
export function platformShortcut(shortcut: string): string {
  if (process.platform !== 'darwin') return shortcut;
  if (shortcut === 'Control+Home') return 'Meta+ArrowUp';
  return shortcut.replace(/^Control(?=\+|$)/, 'Meta');
}

/** Press a shortcut string, translated to the platform's modifier. */
export async function pressShortcut(page: Page, shortcut: string): Promise<void> {
  await page.keyboard.press(platformShortcut(shortcut));
}

/**
 * View shortcuts race the keydown listener attaching after mount, so
 * retry the switch until the view's content actually appears.
 */
export async function switchView(page: Page, shortcut: string, content: () => Promise<number>): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt++) {
    if ((await content()) > 0) return;
    await page.keyboard.press(platformShortcut(shortcut));
    await page.waitForTimeout(500);
  }
  expect(await content()).toBeGreaterThan(0);
}

/**
 * Put a real file on the OS clipboard, the way Explorer or Finder does
 * when the user copies a file: the app's paste handler reads it back
 * through the paste event's files and Electron's getPathForFile. The
 * clipboard format is per-platform: Windows and Linux take the
 * text/uri-list of file:// URLs (Chromium maps it to a real CF_HDROP
 * on Windows), and macOS takes the filenames pasteboard type. This Electron version's clipboard API writes
 * ClipboardItems (no writeBuffer), so each format is written as one
 * item under its platform MIME type. The formats are verified by the
 * paste E2E spec on each platform's CI runner.
 *
 * The Windows payload is built through the same shared builder the app
 * uses to copy a library item (src/shared/system-clipboard.ts), so the
 * staged copy is byte-for-byte what the app writes: a text/uri-list
 * that Electron maps to a real CF_HDROP. A hand-rolled FileNameW
 * buffer must not be staged here: Chromium parses it as a bare
 * filename list, so a DROPFILES struct stages a first "file" of
 * %14 and the paste finds nothing.
 */
export async function copyFileToClipboard(app: ElectronApplication, filePath: string): Promise<void> {
  const win32Payload =
    process.platform === 'win32' ? buildSystemClipboardPayload([filePath], 'win32') : null;
  if (win32Payload && win32Payload.format !== 'text/uri-list') {
    throw new Error('Expected a text/uri-list payload.');
  }
  await app.evaluate(
    ({ clipboard, ClipboardItem }, { file, win32UriList }: { file: string; win32UriList: string | null }) => {
      if (process.platform === 'win32') {
        return clipboard.write([new ClipboardItem({ 'text/uri-list': win32UriList ?? '' })]);
      }
      if (process.platform === 'darwin') {
        const escaped = file.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        const plist =
          '<?xml version="1.0" encoding="UTF-8"?>\n' +
          '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
          `<plist version="1.0">\n<array>\n<string>${escaped}</string>\n</array>\n</plist>\n`;
        return clipboard.write([new ClipboardItem({ NSFilenamesPboardType: plist })]);
      }
      return clipboard.write([new ClipboardItem({ 'text/uri-list': `file://${file}\r\n` })]);
    },
    { file: filePath, win32UriList: win32Payload ? win32Payload.data : null },
  );
}

/**
 * Open a notebook from the Notes & Files grid (double-click its row), which
 * selects it and switches to Notes & Files for that notebook. `name` is
 * the leaf name shown in the row; `notebookPath` is the full relative path
 * shown in the "Items in …" text (they differ for nested notebooks).
 *
 * The double-click is retried once: a watcher-driven re-render can shift
 * the grid between the locator resolving and the click landing, so the
 * click can open a neighbouring notebook instead (seen twice on Windows
 * CI, both times at the second openNotebook call of the silo test). The
 * wrong notebook appears immediately, so a short first wait is enough to
 * tell a misdirected click from a slow render; on retry the Notebooks
 * grid is shown again first, because after a misdirected click the grid
 * holds the wrong notebook's files, not the notebook list.
 */
export async function openNotebook(page: Page, name: string, notebookPath: string = name): Promise<void> {
  // A nested notebook shows Type "Sub-section" in the Notes & Files grid
  // and "Notebook" in the Notebooks grid, so the row matches either.
  const row = page.getByRole('row', {
    name: new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+(notebook|Sub-section)`),
  });
  const items = page.getByText(`Items in ${notebookPath}`, { exact: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(row).toBeVisible({ timeout: 30000 });
    await row.dblclick();
    try {
      await expect(items).toBeVisible({ timeout: attempt === 0 ? 5000 : 30000 });
      return;
    } catch (error) {
      if (attempt === 1) throw error;
      await switchView(page, 'Control+2', async () => row.count());
    }
  }
}

/** Open a row in the Notes & Files grid by its file name. */
export async function openGridEntry(page: Page, name: string): Promise<void> {
  const cell = page.getByRole('gridcell', { name, exact: true });
  await expect(cell).toBeVisible({ timeout: 30000 });
  await cell.dblclick();
}

/**
 * Run a command through the command palette (Ctrl+Shift+P), the user path
 * for commands with no default shortcut. The palette filters by label;
 * the button is matched exactly so "New note" does not pick
 * "New note from template".
 */
export async function runPaletteCommand(page: Page, label: string): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt++) {
    if ((await page.getByRole('dialog', { name: 'Command palette' }).count()) > 0) break;
    await pressShortcut(page, 'Control+Shift+P');
    await page.waitForTimeout(500);
  }
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await palette.getByPlaceholder('Search Command Palette').fill(label);
  await palette.getByRole('button', { name: label, exact: true }).click();
}

/**
 * Click a native application-menu item by registry id, from the main
 * process — the same dispatch path a user clicking the menu takes.
 * Playwright cannot click native menus directly, so the item is found in
 * the real application menu (top level or one submenu deep) and its click
 * handler is invoked.
 */
export async function clickNativeMenuItem(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(async ({ Menu }, menuId) => {
    const menu = Menu.getApplicationMenu();
    const all = (menu?.items ?? []).flatMap((item) => (item.submenu ? item.submenu.items : [item]));
    all.find((item) => item.id === menuId)?.click();
  }, id);
}

/** Read a native application-menu item's state from the main process. */
export async function nativeMenuItemState(
  app: ElectronApplication,
  id: string,
): Promise<{ found: boolean; enabled: boolean; label?: string }> {
  return app.evaluate(async ({ Menu }, menuId) => {
    const menu = Menu.getApplicationMenu();
    const all = (menu?.items ?? []).flatMap((item) => (item.submenu ? item.submenu.items : [item]));
    const target = all.find((item) => item.id === menuId);
    return { found: Boolean(target), enabled: target?.enabled ?? false, label: target?.label };
  }, id);
}
