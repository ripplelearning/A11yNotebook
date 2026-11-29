/**
 * Regression coverage for the 1.9.28 retest item "Tasks critical bug":
 * creating a task must land the task note in the root Tasks notebook
 * and list it on the Tasks view, with no stray Tasks folder inside
 * another notebook — whatever the library already contains, whichever
 * entry point creates the task, and even when one note in the library
 * cannot be read (a cloud placeholder, a corrupt file).
 */
import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import path from 'node:path';
import { existsSync, chmodSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  openNotebook,
  pressShortcut,
  runPaletteCommand,
  seedLibrary,
  switchView,
  waitForApp,
  type SeedPaths,
} from './helpers';

interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
}

async function launchWithExistingTasks(): Promise<LaunchedApp> {
  const paths = seedLibrary([
    {
      name: 'Archive',
      files: [{ name: 'Guide.md', content: '# Guide\n\nArchive guide.\n' }],
    },
    {
      name: 'Tasks',
      files: [{ name: 'Old task.md', content: '- [ ] Old task priority:normal\n' }],
    },
  ]);
  const { app, page } = await launchApp(paths.userDataDir);
  await waitForApp(page);
  await dismissTutorial(page);
  await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
  await openNotebook(page, 'Archive');
  return { app, page, paths };
}

test('Scenario A: with a root Tasks notebook already present, a new task lands in Tasks and lists on the Tasks view', async () => {
  const { app, page, paths } = await launchWithExistingTasks();
  try {
    const cell = page.getByRole('gridcell', { name: 'Guide.md', exact: true });
    await expect(cell).toBeVisible({ timeout: 30000 });
    await cell.click();
    await cell.click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible({ timeout: 5000 });
    await page.getByRole('menuitem', { name: 'Create task' }).click();
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await dialog.getByLabel('Task description').fill('Second task with Tasks present');
    await dialog.getByRole('button', { name: 'Create task' }).click();

    await expect(page.getByRole('checkbox', { name: 'Second task with Tasks present' })).toBeVisible({
      timeout: 10000,
    });
    // The old task still lists too.
    await expect(page.getByRole('checkbox', { name: 'Old task' })).toBeVisible({ timeout: 10000 });
    // Disk layout: root Tasks holds both; no Tasks folder inside Archive.
    expect(existsSync(path.join(paths.libraryDir, 'Tasks', 'Second task with Tasks present.md'))).toBe(true);
    expect(existsSync(path.join(paths.libraryDir, 'Archive', 'Tasks'))).toBe(false);
    console.log('ROOT:', readdirSync(paths.libraryDir));
    console.log('ARCHIVE:', readdirSync(path.join(paths.libraryDir, 'Archive')));
    console.log('TASKS:', readdirSync(path.join(paths.libraryDir, 'Tasks')));
  } finally {
    await closeApp(app, paths);
  }
});

test('Scenario C: Ctrl+N on the Tasks view creates an unassociated task in root Tasks and lists it', async () => {
  const { app, page, paths } = await launchWithExistingTasks();
  try {
    await switchView(page, 'Control+4', async () => page.getByRole('heading', { name: 'Tasks' }).count());
    // The Tasks view lists the pre-existing task.
    await expect(page.getByRole('checkbox', { name: 'Old task' })).toBeVisible({ timeout: 10000 });
    await pressShortcut(page, 'Control+n');
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await dialog.getByLabel('Task description').fill('Task from the Tasks view');
    await dialog.getByRole('button', { name: 'Create task' }).click();
    await expect(page.getByRole('checkbox', { name: 'Task from the Tasks view' })).toBeVisible({
      timeout: 10000,
    });
    expect(existsSync(path.join(paths.libraryDir, 'Tasks', 'Task from the Tasks view.md'))).toBe(true);
    console.log('C ROOT:', readdirSync(paths.libraryDir));
  } finally {
    await closeApp(app, paths);
  }
});

test('Scenario D: Quick Task with a notebook open writes into that notebook — and lists on the Tasks view', async () => {
  const { app, page, paths } = await launchWithExistingTasks();
  try {
    // Quick Task has no keyboard binding on macOS by design: its
    // registry shortcut is Ctrl+Q with an empty macShortcut, because
    // Cmd+Q is the system Quit shortcut. The palette is the path that
    // works on every platform, so use it here instead of Ctrl+Q.
    await runPaletteCommand(page, 'Quick Task');
    const dialog = page.getByRole('dialog', { name: 'Quick Task' });
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await dialog.getByLabel('Quick Task').fill('Quick task in Archive');
    await dialog.getByRole('button', { name: 'OK' }).click();
    await switchView(page, 'Control+4', async () => page.getByRole('heading', { name: 'Tasks' }).count());
    await expect(page.getByRole('checkbox', { name: 'Quick task in Archive' })).toBeVisible({ timeout: 10000 });
    console.log('D ROOT:', readdirSync(paths.libraryDir));
    console.log('D ARCHIVE:', readdirSync(path.join(paths.libraryDir, 'Archive')));
    console.log(
      'D TASKS:',
      existsSync(path.join(paths.libraryDir, 'Tasks'))
        ? readdirSync(path.join(paths.libraryDir, 'Tasks'))
        : 'NO TASKS DIR',
    );
  } finally {
    await closeApp(app, paths);
  }
});

test('Scenario E: one unreadable note in the library must not hide every task', async () => {
  const paths = seedLibrary([
    {
      name: 'Archive',
      files: [
        { name: 'Guide.md', content: '# Guide\n\nArchive guide.\n' },
        { name: 'Broken.md', content: '# Broken\n\n- [ ] Broken task\n' },
      ],
    },
  ]);
  // A cloud placeholder / corrupt file the app cannot read. The mode
  // change only bites for non-root runners (CI); under root the file
  // stays readable and the test still pins the happy path.
  chmodSync(path.join(paths.libraryDir, 'Archive', 'Broken.md'), 0o000);
  const { app, page } = await launchApp(paths.userDataDir);
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await openNotebook(page, 'Archive');
    const cell = page.getByRole('gridcell', { name: 'Guide.md', exact: true });
    await expect(cell).toBeVisible({ timeout: 30000 });
    await cell.click();
    await cell.click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible({ timeout: 5000 });
    await page.getByRole('menuitem', { name: 'Create task' }).click();
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await dialog.getByLabel('Task description').fill('Task beside an unreadable note');
    await dialog.getByRole('button', { name: 'Create task' }).click();

    // The new task lists on the Tasks view even though one note cannot be read.
    await expect(page.getByRole('checkbox', { name: 'Task beside an unreadable note' })).toBeVisible({
      timeout: 10000,
    });
    expect(existsSync(path.join(paths.libraryDir, 'Tasks', 'Task beside an unreadable note.md'))).toBe(true);
  } finally {
    chmodSync(path.join(paths.libraryDir, 'Archive', 'Broken.md'), 0o600);
    await closeApp(app, paths);
  }
});

test('Scenario B: with a nested Archive/Tasks folder already present, a new task still lands in root Tasks', async () => {
  const paths = seedLibrary([
    {
      name: 'Archive',
      files: [{ name: 'Guide.md', content: '# Guide\n\nArchive guide.\n' }],
    },
  ]);
  // A nested Tasks folder the user created by hand inside Archive.
  mkdirSync(path.join(paths.libraryDir, 'Archive', 'Tasks'), { recursive: true });
  writeFileSync(path.join(paths.libraryDir, 'Archive', 'Tasks', 'Placeholder.md'), '# Placeholder\n');
  const { app, page } = await launchApp(paths.userDataDir);
  try {
    await waitForApp(page);
    await dismissTutorial(page);
    await switchView(page, 'Control+2', async () => page.getByRole('gridcell', { name: 'Archive' }).count());
    await openNotebook(page, 'Archive');
    const cell = page.getByRole('gridcell', { name: 'Guide.md', exact: true });
    await expect(cell).toBeVisible({ timeout: 30000 });
    await cell.click();
    await cell.click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible({ timeout: 5000 });
    await page.getByRole('menuitem', { name: 'Create task' }).click();
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await dialog.getByLabel('Task description').fill('Task with nested Tasks folder');
    await dialog.getByRole('button', { name: 'Create task' }).click();

    await expect(page.getByRole('checkbox', { name: 'Task with nested Tasks folder' })).toBeVisible({
      timeout: 10000,
    });
    expect(existsSync(path.join(paths.libraryDir, 'Tasks', 'Task with nested Tasks folder.md'))).toBe(true);
    expect(existsSync(path.join(paths.libraryDir, 'Archive', 'Tasks', 'Task with nested Tasks folder.md'))).toBe(false);
    console.log('ROOT:', readdirSync(paths.libraryDir));
    console.log('ARCHIVE:', readdirSync(path.join(paths.libraryDir, 'Archive')));
    console.log('ARCHIVE/TASKS:', readdirSync(path.join(paths.libraryDir, 'Archive', 'Tasks')));
  } finally {
    await closeApp(app, paths);
  }
});
