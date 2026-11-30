import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
  switchView,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * Area E of the 1.9.31 fix batch: cut, copy, and paste across locations.
 * The 1.9.30 retest found (a) a note could not be copied into a folder in
 * another library (on another drive), (b) copying a notebook and pasting
 * it into another notebook's Notes and Files grid pasted into the
 * Notebooks view instead, and (c) cutting a notebook and pasting it into
 * a different library failed with "The cut or copied item is no longer
 * in the library."
 *
 * Cross-drive copy is exercised as cross-library copy into a second
 * library seeded in a separate temp folder: same mechanism (the transfer
 * reads the source library's folder and writes into the open one), but
 * CI has no second drive to put it on.
 */

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
}

async function launchClipboardApp(): Promise<LaunchedApp> {
  const paths = seedLibrary([
    {
      name: 'Research',
      files: [
        { name: 'Idea.md', content: '# Idea\n\nThe idea.\n' },
        { name: 'Report.txt', content: 'The report.\n' },
      ],
    },
    { name: 'Archive', files: [{ name: 'Archived.md', content: '# Archived\n\nOld note.\n' }] },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  // Every in-library vault:move goes through relocate(), which shows a
  // native confirmation dialog (dialog.showMessageBox) that Playwright
  // cannot click and that blocks the IPC handler until answered. Stub it
  // to auto-confirm ("Move and repair links", response 0) — the same
  // technique nesting-verify.spec.ts uses.
  await app.evaluate(({ dialog }) => {
    (dialog as unknown as { showMessageBox: unknown }).showMessageBox = async () => ({
      response: 0,
      checkboxChecked: false,
    });
  });
  return { app, page, paths };
}

async function focusCell(page: Page, name: string) {
  const cell = page.getByRole('gridcell', { name, exact: true });
  await expect(cell).toBeVisible({ timeout: 30000 });
  await cell.click();
  await expect(cell).toBeFocused();
  return cell;
}

interface TwoLibraries {
  app: ElectronApplication;
  page: Page;
  first: SeedPaths;
  second: SeedPaths;
}

/**
 * Launch with two libraries: the first open, the second listed as a
 * recent library. The second library lives in its own temp folder, like
 * a library on another drive. Its folder is renamed so its name is not
 * the same 'library' as the first.
 */
async function launchTwoLibraryApp(): Promise<TwoLibraries> {
  const first = seedLibrary([
    {
      name: 'Research',
      files: [{ name: 'Idea.md', content: '# Idea\n\nThe idea.\n' }],
    },
    { name: 'Archive', files: [{ name: 'Archived.md', content: '# Archived\n\nOld note.\n' }] },
  ]);
  const secondBase = mkdtempSync(path.join(tmpdir(), 'a11y-e2e-verify-'));
  const secondSeeded = seedLibrary(
    [{ name: 'Target', files: [{ name: 'Kept.md', content: '# Kept\n\nKept note.\n' }] }],
    secondBase,
  );
  const secondLibraryDir = path.join(secondBase, 'second-library');
  renameSync(secondSeeded.libraryDir, secondLibraryDir);
  const second: SeedPaths = { ...secondSeeded, libraryDir: secondLibraryDir };
  const now = new Date().toISOString();
  writeFileSync(
    path.join(first.userDataDir, 'recent-vault.json'),
    JSON.stringify(
      {
        lastOpened: first.libraryDir,
        recent: [
          { path: first.libraryDir, name: 'library', lastOpenedAt: now },
          { path: second.libraryDir, name: 'second-library', lastOpenedAt: now },
        ],
      },
      null,
      2,
    ),
    'utf8',
  );
  const { app, page } = await launchApp(first.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  await app.evaluate(({ dialog }) => {
    (dialog as unknown as { showMessageBox: unknown }).showMessageBox = async () => ({
      response: 0,
      checkboxChecked: false,
    });
  });
  return { app, page, first, second };
}

async function openRecentLibrary(page: Page, name: string) {
  await switchView(page, 'Control+1', async () => page.getByRole('gridcell', { name, exact: true }).count());
  const row = page.getByRole('row', { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
  await expect(row).toBeVisible({ timeout: 30000 });
  await row.dblclick();
  await expect(statusLine(page)).toContainText(`Opened library ${name}.`, { timeout: 30000 });
}

async function closeTwoLibraryApp(app: ElectronApplication | null, first: SeedPaths, second: SeedPaths) {
  await closeApp(app, first);
  try {
    rmSync(second.baseDir, { recursive: true, force: true });
  } catch {
    // Best effort: a leftover temp dir never fails the test.
  }
}

test('copying a notebook and pasting it from the open notebook grid lands in that notebook', async () => {
  const { app, page, paths } = await launchClipboardApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await focusCell(page, 'Archive');
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied Archive. Paste into a notebook to duplicate it.');

    await openNotebook(page, 'Research');
    await openGridEntry(page, 'Idea.md');
    // The note is open, so the Notes and Files grid lives in the
    // navigation pane. Paste with no row focused: the grid header names
    // no item, so the paste must go to the notebook whose grid is
    // showing — Research — not to the Library root.
    const header = page.getByRole('columnheader', { name: 'Name' });
    await expect(header).toBeVisible({ timeout: 30000 });
    await header.click();
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Copied Archive as Archive copy into Research.');

    expect(existsSync(path.join(paths.libraryDir, 'Research', 'Archive copy', 'Archived.md'))).toBe(true);
    expect(existsSync(path.join(paths.libraryDir, 'Archive copy'))).toBe(false);
  } finally {
    await closeApp(app, paths);
  }
});

test('copying a note and pasting it into another library duplicates it there', async () => {
  const { app, page, first, second } = await launchTwoLibraryApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Research' }).count());
    await openNotebook(page, 'Research');
    await focusCell(page, 'Idea.md');
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied Idea.md. Paste into a notebook to duplicate it.');

    await openRecentLibrary(page, 'second-library');
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Target' }).count());
    await openNotebook(page, 'Target');
    await focusCell(page, 'Kept.md');
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Copied Idea.md as Idea copy.md into Target.');

    expect(existsSync(path.join(second.libraryDir, 'Target', 'Idea copy.md'))).toBe(true);
    expect(existsSync(path.join(first.libraryDir, 'Research', 'Idea.md'))).toBe(true);
  } finally {
    await closeTwoLibraryApp(app, first, second);
  }
});

test('cutting a notebook and pasting it into another library moves it across libraries', async () => {
  const { app, page, first, second } = await launchTwoLibraryApp();
  try {
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await focusCell(page, 'Archive');
    await pressShortcut(page, 'Control+X');
    await expect(statusLine(page)).toContainText('Cut Archive. Paste into a notebook to move it.');

    await openRecentLibrary(page, 'second-library');
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Target' }).count());
    await openNotebook(page, 'Target');
    await focusCell(page, 'Kept.md');
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Moved Archive into Target.');

    expect(existsSync(path.join(second.libraryDir, 'Target', 'Archive', 'Archived.md'))).toBe(true);
    expect(existsSync(path.join(first.libraryDir, 'Archive'))).toBe(false);
  } finally {
    await closeTwoLibraryApp(app, first, second);
  }
});
