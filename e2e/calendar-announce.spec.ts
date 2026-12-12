import { test, expect } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  openNotebook,
  pressShortcut,
  seedLibrary,
  statusLine,
  waitForApp,
} from './helpers';

/**
 * Ctrl+5 announces the Calendar (1.9.34 retest, still open in 1.9.35):
 * pressing it from the Notes and Files grid opened the Calendar view,
 * but NVDA announced "Notes and files in [notebook]" — the focus
 * announcement, not the live region. The tab panel is one persistent
 * element whose aria-label changes in the same commit as the focus
 * move onto it, and the screen reader announced its pre-change name;
 * the live region already said "Calendar", which is why re-timing the
 * announcement (PR #314) and the announcer guard (PR #322) changed
 * nothing. The fix lands focus on the Calendar view's own heading,
 * which mounts with the view, so its name is the Calendar's. The
 * status line must settle on "Calendar" and focus must be the
 * Calendar heading, not the tab panel. Ctrl+6 Reminders and Ctrl+7
 * Cognitive Tools are checked too — they share the view-switch path.
 */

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

test('Ctrl+5 from the Notes and Files grid announces Calendar, not the grid', async () => {
  let app: ElectronApplication | null = null;
  const paths = seedLibrary([
    { name: 'Seeded', files: [{ name: 'Seeded note.md', content: '# Seeded note\n\nA seeded note.\n' }] },
  ]);
  // One appointment today, so the Calendar view renders real content.
  const now = new Date();
  writeFileSync(
    path.join(paths.libraryDir, '.a11ynotebook', 'calendar.json'),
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
  try {
    ({ app } = await launchApp(paths.userDataDir));
    const page = await app.firstWindow();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));

    await waitForApp(page);
    await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeVisible({ timeout: 30000 });
    await dismissTutorial(page);

    await openNotebook(page, 'Seeded');
    const noteCell = page.getByRole('gridcell', { name: 'Seeded note.md' });
    await expect(noteCell).toBeVisible({ timeout: 30000 });
    // Focus a grid cell, as Tristen would be when pressing Ctrl+5.
    await noteCell.click();
    await expect(noteCell).toBeFocused();
    await expect(statusLine(page)).toHaveText('Notes and Files in Seeded', { timeout: 30000 });

    await pressShortcut(page, 'Control+5');
    await expect(page.getByText('Seeded dentist appointment', { exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect(statusLine(page)).toHaveText('Calendar', { timeout: 30000 });
    // Focus lands on the Calendar view's own heading, which mounts with
    // the view — never on the tab panel, whose aria-label changes in the
    // same commit as the focus move and was announced stale.
    await expect(page.getByRole('heading', { name: 'Calendar in library' })).toBeFocused();
    await expect(page.getByRole('tabpanel', { name: 'Calendar in library' })).not.toBeFocused();

    // The same view switch works for Reminders, Cognitive Tools, and
    // Contents: focus lands on each view's own heading, never on the
    // tab panel, and the status line settles on the view's name.
    // In 1.9.36 Ctrl+6/7/0 never moved focus at all, so NVDA
    // announced nothing about the new view.
    await pressShortcut(page, 'Control+6');
    await expect(statusLine(page)).toHaveText('Reminders', { timeout: 30000 });
    await expect(page.getByRole('heading', { name: 'Reminders in library' })).toBeFocused();
    await expect(page.getByRole('tabpanel', { name: 'Reminders in library' })).not.toBeFocused();
    await pressShortcut(page, 'Control+7');
    await expect(statusLine(page)).toHaveText('Cognitive Tools', { timeout: 30000 });
    await expect(page.getByRole('heading', { name: 'Cognitive Tools in library' })).toBeFocused();
    await expect(page.getByRole('tabpanel', { name: 'Cognitive Tools in library' })).not.toBeFocused();
    await pressShortcut(page, 'Control+0');
    await expect(statusLine(page)).toHaveText('Contents', { timeout: 30000 });
    await expect(page.getByRole('heading', { name: 'Contents in library' })).toBeFocused();
    await expect(page.getByRole('tabpanel', { name: 'Contents in library' })).not.toBeFocused();

    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('Ctrl+1/2/3/4 land in the grid and announce the view; button lists have no markers', async () => {
  let app: ElectronApplication | null = null;
  const paths = seedLibrary([
    { name: 'Seeded', files: [{ name: 'Seeded note.md', content: '# Seeded note\n\nA seeded note.\n' }] },
  ]);
  try {
    ({ app } = await launchApp(paths.userDataDir));
    const page = await app.firstWindow();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));

    await waitForApp(page);
    await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeVisible({ timeout: 30000 });
    await dismissTutorial(page);

    // Ctrl+1 Libraries: focus in the grid, view announced with context.
    await pressShortcut(page, 'Control+1');
    await expect(statusLine(page)).toHaveText('Libraries in library', { timeout: 30000 });
    // The focused cell, not a name lookup: on Windows the recent
    // libraries can list the same library twice under path spellings
    // that differ only in case (RUNNER~1 vs runneradmin), so a
    // name-only locator is ambiguous even though focus landed right.
    await expect(page.locator('[role="gridcell"]:focus')).toHaveText('library');

    // Ctrl+2 Notebooks.
    await pressShortcut(page, 'Control+2');
    await expect(statusLine(page)).toHaveText('Notebooks in library', { timeout: 30000 });
    await expect(page.getByRole('gridcell', { name: 'Seeded' })).toBeFocused();

    // Open the notebook, leave for the Calendar, and return with
    // Ctrl+3: the announcement includes the notebook name and focus
    // is back in the Notes and Files grid, never on the tab panel.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('gridcell', { name: 'Seeded note.md' })).toBeVisible({
      timeout: 30000,
    });
    await pressShortcut(page, 'Control+5');
    await expect(statusLine(page)).toHaveText('Calendar', { timeout: 30000 });
    await pressShortcut(page, 'Control+3');
    await expect(statusLine(page)).toHaveText('Notes and Files in Seeded', { timeout: 30000 });
    await expect(page.getByRole('gridcell', { name: 'Seeded note.md' })).toBeFocused();
    await expect(
      page.getByRole('tabpanel', { name: 'Notes and Files in Seeded' }),
    ).not.toBeFocused();

    // Ctrl+4 Tasks: focus lands on the first task row (the seeded
    // built-in templates contribute checkbox tasks) and the view is
    // announced with its library context.
    await pressShortcut(page, 'Control+4');
    await expect(statusLine(page)).toHaveText('Tasks in library', { timeout: 30000 });
    await expect(page.locator('[data-context="task-row"]').first()).toBeFocused();

    // Bullets: the Contents section buttons are a list with list
    // semantics kept and no marker — computed list-style-type is
    // none in Chromium, so no bullet is exposed to the
    // accessibility tree in front of the buttons.
    await pressShortcut(page, 'Control+0');
    await expect(statusLine(page)).toHaveText('Contents', { timeout: 30000 });
    const list = page.getByRole('tabpanel').getByRole('list');
    await expect(list).toBeVisible({ timeout: 30000 });
    await expect(list.getByRole('listitem')).toHaveCount(5);
    await expect(list.getByRole('button', { name: /^Templates \(\d+\)$/ })).toBeVisible();
    await expect(list).toHaveCSS('list-style-type', 'none');
    const markerContent = await list.evaluate((element) => {
      const item = element.querySelector('li');
      return item ? getComputedStyle(item, '::marker').content : null;
    });
    expect(markerContent).toBe('none');

    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
