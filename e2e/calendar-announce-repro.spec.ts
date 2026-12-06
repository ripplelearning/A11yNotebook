import { test, expect, _electron as electron } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { canonicalTempDir, dismissTutorial, pressShortcut, statusLine } from './helpers';

interface SeedPaths {
  libraryDir: string;
  userDataDir: string;
}

function localDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function localOffsetString(date: Date): string {
  const minutes = -date.getTimezoneOffset();
  const sign = minutes >= 0 ? '+' : '-';
  const absolute = Math.abs(minutes);
  return `${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
}

function seedLibrary(): SeedPaths {
  const base = mkdtempSync(path.join(canonicalTempDir(), 'a11y-e2e-calann-'));
  const libraryDir = path.join(base, 'library');
  const userDataDir = path.join(base, 'user-data');
  mkdirSync(path.join(libraryDir, 'Seeded'), { recursive: true });
  mkdirSync(path.join(libraryDir, '.a11ynotebook'), { recursive: true });
  mkdirSync(userDataDir, { recursive: true });
  const notePath = path.join(libraryDir, 'Seeded', 'Seeded note.md');
  writeFileSync(notePath, '# Seeded note\n\nA seeded note for end-to-end tests.\n', 'utf8');
  const noteStat = statSync(notePath);
  const noteIdentity = createHash('sha256')
    .update(`${noteStat.dev}:${noteStat.ino}:${noteStat.birthtimeMs}`)
    .digest('hex');
  writeFileSync(
    path.join(libraryDir, '.a11ynotebook', 'provenance.json'),
    JSON.stringify({ version: 1, records: { [noteIdentity]: 'created' } }, null, 2),
    'utf8',
  );
  const now = new Date();
  writeFileSync(
    path.join(libraryDir, '.a11ynotebook', 'calendar.json'),
    JSON.stringify(
      {
        version: 1,
        appointments: [
          {
            id: 'seed-appt-1',
            title: 'Seeded dentist appointment',
            start: `${localDateString(now)}T10:00:00${localOffsetString(now)}`,
            allDay: false,
            location: 'Seeded clinic',
          },
        ],
      },
      null,
      2,
    ),
    'utf8',
  );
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
  return { libraryDir, userDataDir };
}

async function closeApp(app: ElectronApplication | null, paths: SeedPaths) {
  await app?.close();
  try {
    rmSync(path.dirname(paths.libraryDir), { recursive: true, force: true });
  } catch {
    // Best effort: a leftover temp dir never fails the test.
  }
}

test('REPRO: Ctrl+5 from the Notes and Files grid announces Calendar', async () => {
  let app: ElectronApplication | null = null;
  const paths = seedLibrary();
  try {
    app = await electron.launch({
      args: ['.', '--no-sandbox', '--disable-gpu', `--user-data-dir=${paths.userDataDir}`],
    });
    const page = await app.firstWindow();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));

    await expect(page).toHaveTitle(/A11y Notebook/);
    await expect(page.getByRole('banner', { name: 'Application header' })).toBeVisible({
      timeout: 30000,
    });
    await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeVisible({ timeout: 30000 });
    await dismissTutorial(page);

    // Open the Seeded notebook into its Notes and Files grid.
    const notebookRow = page.getByRole('row', { name: /Seeded\s+notebook/ });
    await expect(notebookRow).toBeVisible();
    await notebookRow.dblclick();
    const noteCell = page.getByRole('gridcell', { name: 'Seeded note.md' });
    await expect(noteCell).toBeVisible({ timeout: 30000 });
    // Focus a grid cell, as Tristen would be when pressing Ctrl+5.
    await noteCell.click();
    await expect(noteCell).toBeFocused();

    const before = await statusLine(page).textContent();
    // eslint-disable-next-line no-console
    console.log('STATUS BEFORE CTRL+5:', JSON.stringify(before));

    await pressShortcut(page, 'Control+5');
    await expect(page.getByText('Seeded dentist appointment', { exact: true })).toBeVisible({
      timeout: 30000,
    });
    // Let the 50ms status announcer land, then sample repeatedly: the
    // live region must settle on Calendar, not flicker back.
    await page.waitForTimeout(500);
    const samples: (string | null)[] = [];
    for (let i = 0; i < 5; i++) {
      samples.push(await statusLine(page).textContent());
      await page.waitForTimeout(200);
    }
    // eslint-disable-next-line no-console
    console.log('STATUS SAMPLES AFTER CTRL+5:', JSON.stringify(samples));
    const focus = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return null;
      return {
        tag: el.tagName,
        role: el.getAttribute('role'),
        ariaLabel: el.getAttribute('aria-label'),
        text: (el.textContent ?? '').slice(0, 80),
      };
    });
    // eslint-disable-next-line no-console
    console.log('FOCUSED AFTER CTRL+5:', JSON.stringify(focus));
    const panelName = await page.getByRole('tabpanel').getAttribute('aria-label');
    // eslint-disable-next-line no-console
    console.log('TABPANEL aria-label:', JSON.stringify(panelName));

    expect(samples[samples.length - 1]).toBe('Calendar');
    expect(focus?.role).toBe('tabpanel');
    expect(focus?.ariaLabel).toBe('Calendar in library');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
