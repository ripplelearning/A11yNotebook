import { test, expect } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { closeApp, dismissTutorial, launchApp, seedLibrary, waitForApp, type SeedPaths } from './helpers';

/**
 * A new library must seed its own built-in templates even when an
 * earlier library in the same profile already seeded. The shared
 * global settings mirror carries the earlier library's templatesSeeded
 * flag, and a new library has no settings file of its own, so the
 * first open used to read the stale flag and skip seeding entirely —
 * the Templates folder never appeared in the Notebooks view.
 */
test('a new library seeds its built-ins after an earlier library seeded', async () => {
  // Two app launches plus seeding on a slow VM need more than the
  // 90 s default test timeout.
  test.setTimeout(240_000);
  let app: ElectronApplication | null = null;
  const paths: SeedPaths = seedLibrary([
    { name: 'Notes', files: [{ name: 'Scratch.md', content: '# Scratch\n' }] },
  ]);
  const libraryB = path.join(paths.baseDir, 'library-b');
  try {
    // First library: open it so seeding runs and the seeded flag is
    // recorded, in the library's settings and the shared global mirror.
    let launched = await launchApp(paths.userDataDir);
    app = launched.app;
    await waitForApp(launched.page);
    await expect(launched.page.getByRole('gridcell', { name: 'Templates' })).toBeVisible({ timeout: 30000 });
    await dismissTutorial(launched.page);
    await expect
      .poll(
        () => {
          try {
            return (JSON.parse(readFileSync(path.join(paths.userDataDir, 'settings.json'), 'utf8')) as {
              templatesSeeded?: boolean;
            }).templatesSeeded;
          } catch {
            return undefined;
          }
        },
        { timeout: 30000 },
      )
      .toBe(true);
    await app.close();
    app = null;

    // Second library: a fresh, empty folder, opened next in the same
    // profile — the state Tristen was in when the Templates folder
    // never appeared in the Notebooks view.
    mkdirSync(libraryB, { recursive: true });
    const now = new Date();
    writeFileSync(
      path.join(paths.userDataDir, 'recent-vault.json'),
      JSON.stringify(
        {
          lastOpened: libraryB,
          recent: [{ path: libraryB, name: 'library-b', lastOpenedAt: now.toISOString() }],
        },
        null,
        2,
      ),
      'utf8',
    );
    launched = await launchApp(paths.userDataDir);
    app = launched.app;
    const page = launched.page;
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await waitForApp(page);
    await dismissTutorial(page);
    // The relaunch opened the new library, not the first one: the
    // header names it.
    await expect(page.getByText('No note open / library-b', { exact: true })).toBeVisible({
      timeout: 30000,
    });

    // The new library seeds its own built-ins: the Templates notebook
    // appears and the five built-in copies land on disk. The grid can
    // show the folder as soon as the watcher sees the directory, before
    // the last copy lands, so wait for the files rather than assuming
    // the first sighting means seeding finished.
    await expect(page.getByRole('gridcell', { name: 'Templates' })).toBeVisible({ timeout: 30000 });
    await expect
      .poll(
        () =>
          ['Daily', 'Meeting', 'Project', 'Reading', 'Lecture'].every((name) =>
            existsSync(path.join(libraryB, 'Templates', `${name}.md`)),
          ),
        { timeout: 30000 },
      )
      .toBe(true);

    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
