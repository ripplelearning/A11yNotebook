import { test, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import {
  closeApp,
  dismissTutorial,
  launchApp,
  pressShortcut,
  seedHeaderSpeech,
  seedLibrary,
  statusLine,
  switchView,
  waitForApp,
  type SeedPaths,
} from './helpers';

/**
 * 1.9.41 retest, Cognitive Grid items G1-G7 plus insert-in-grid I4,
 * driven keyboard-only in the real app. The unit suite
 * (src/test/grid-parity-1941.test.tsx) covers the same logic through
 * fireEvent; these specs settle what only the real app can: opening
 * from Notes and Files lands focus in the grid, real Shift+letter
 * keystrokes type capitals, Space while editing inserts a space, the
 * system clipboard bridge round-trips, and the live-region text the
 * confirmations actually land in. Whether a screen reader speaks a
 * confirmation, or speaks it over the cell, cannot be checked here;
 * that stays Tristen's manual retest.
 *
 * Seeded grid (Recipes/Plan.grid.md):
 *   Name  | Count | City
 *   Beta  | 2     | York
 *   Alpha | 1     | Bath
 * Row 1 is the automatic header row and column A the automatic
 * header column (1.9.45); Alt+Shift+R removes or re-adds it.
 */

const GRID_SOURCE = '| Name | Count | City |\n| --- | --- | --- |\n| Beta | 2 | York |\n| Alpha | 1 | Bath |\n';

interface LaunchedGrid {
  app: ElectronApplication;
  page: Page;
  paths: SeedPaths;
  pageErrors: string[];
}

/**
 * Open the seeded grid from Notes and Files with Enter, the keyboard
 * path: focus the notebook row, Enter, focus the grid file, Enter.
 * G1 is asserted here for every test: with no Tab press anywhere,
 * focus lands on the grid's first cell. The grid must also be out of
 * its loading read-only state before a test types into it.
 */
async function launchGrid(): Promise<LaunchedGrid> {
  const paths = seedLibrary([{ name: 'Recipes', files: [{ name: 'Plan.grid.md', content: GRID_SOURCE }] }]);
  seedHeaderSpeech(paths, 'standard');
  const { app, page } = await launchApp(paths.userDataDir);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await waitForApp(page);
  await expect(page.getByRole('gridcell', { name: 'Recipes', exact: true })).toBeVisible({ timeout: 30000 });
  await dismissTutorial(page);
  await page.getByRole('gridcell', { name: 'Recipes', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Items in Recipes', { exact: true })).toBeVisible({ timeout: 30000 });
  const entry = page
    .getByRole('tabpanel')
    .getByRole('grid', { name: 'Notes and files' })
    .getByRole('gridcell', { name: 'Plan.grid.md', exact: true });
  await expect(entry).toBeVisible({ timeout: 30000 });
  await entry.focus();
  await page.keyboard.press('Enter');
  const grid = page.getByRole('grid', { name: 'Editable grid' });
  await expect(grid).toBeVisible({ timeout: 30000 });
  // G1: focus is in the grid, on the first cell, without tabbing.
  await expect(page.getByRole('columnheader', { name: 'Column 1: Name' })).toBeFocused({ timeout: 30000 });
  await expect(grid).toHaveAttribute('aria-readonly', 'false', { timeout: 30000 });
  return { app, page, paths, pageErrors };
}

/** A grid cell by accessible name, whatever header role it currently carries. */
function cell(page: Page, name: string) {
  const editor = page.getByRole('region', { name: 'Grid editor' });
  return editor
    .getByRole('gridcell', { name, exact: true })
    .or(editor.getByRole('columnheader', { name, exact: true }))
    .or(editor.getByRole('rowheader', { name, exact: true }));
}

/** A grid cell by position (0-based; row 0 is the columns row), for empty cells. */
function cellAt(page: Page, row: number, column: number) {
  return page.getByRole('grid', { name: 'Editable grid' }).locator(`[data-row="${row}"][data-column="${column}"]`);
}

/** The grid's polite confirmation region, where header and insert confirmations land. */
function confirmationRegion(page: Page) {
  return page.getByRole('region', { name: 'Grid editor' }).locator('span[aria-live="polite"][aria-atomic="true"]');
}

test('G1-G3: opening from Notes and Files focuses the first cell; typing (capitals included) and F2 edit; Enter moves to the next row', async () => {
  const { app, page, paths, pageErrors } = await launchGrid();
  try {
    // G1, reopening: move off the first cell, go back to Notes and
    // Files, and open the same grid again — focus lands on the first
    // cell again, still with no Tab press.
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, 'Beta')).toBeFocused();
    await switchView(page, 'Control+3', async () =>
      page.getByRole('tabpanel').getByRole('grid', { name: 'Notes and files' }).count(),
    );
    const entry = page
      .getByRole('tabpanel')
      .getByRole('grid', { name: 'Notes and files' })
      .getByRole('gridcell', { name: 'Plan.grid.md', exact: true });
    await expect(entry).toBeVisible({ timeout: 30000 });
    await entry.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('columnheader', { name: 'Column 1: Name' })).toBeFocused({ timeout: 30000 });

    // G2: typing in a data cell starts editing seeded with the typed
    // character, no F2. A capital is Shift+letter (Shift+KeyZ, not
    // Shift+z: Playwright injects the unshifted key for a
    // single-character name, so only the physical-key form delivers a
    // real capital).
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, 'Beta')).toBeFocused();
    await page.keyboard.press('Shift+KeyZ');
    const editor = page.getByRole('textbox', { name: 'Edit row 1, column 1' });
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue('Z');
    await page.keyboard.press('End');
    await page.keyboard.type('ulu');
    await expect(editor).toHaveValue('Zulu');
    // G3: Enter commits the edit and moves to the first column of the next row.
    await page.keyboard.press('Enter');
    await expect(cell(page, 'Zulu')).toBeVisible();
    await expect(cell(page, 'Alpha')).toBeFocused();

    // G2, lowercase seed, then Escape cancels back to the cell.
    await page.keyboard.press('q');
    await expect(page.getByRole('textbox', { name: 'Edit row 2, column 1' })).toHaveValue('q');
    await page.keyboard.press('Escape');
    await expect(cell(page, 'Alpha')).toBeFocused();

    // G3: F2 edits the current cell with its full text; Enter commits
    // and moves to the first column of the next row.
    await page.keyboard.press('ArrowUp');
    await expect(cell(page, 'Zulu')).toBeFocused();
    await page.keyboard.press('F2');
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue('Zulu');
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'Zulu!')).toBeVisible();
    await expect(cell(page, 'Alpha')).toBeFocused();

    // G3: Enter in navigation moves down to the first column of the
    // next row (spreadsheet parity), from B2 to A3 here.
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, '2')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cell(page, 'Alpha')).toBeFocused();

    // G2: the header row types too — any cell, not just data cells.
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('columnheader', { name: 'Column 1: Name' })).toBeFocused();
    await page.keyboard.press('x');
    const headerEditor = page.getByRole('textbox', { name: 'Edit row header, column 1' });
    await expect(headerEditor).toBeFocused();
    await expect(headerEditor).toHaveValue('x');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('columnheader', { name: 'Column 1: Name' })).toBeFocused();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('G4: Delete and Backspace clear, Tab and Shift+Tab move, Ctrl+C and Ctrl+V copy and paste, Ctrl+Z undoes', async () => {
  const { app, page, paths, pageErrors } = await launchGrid();
  try {
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, 'Beta')).toBeFocused();

    // Tab moves right, Shift+Tab moves back.
    await page.keyboard.press('Tab');
    await expect(cell(page, '2')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(cell(page, 'Beta')).toBeFocused();

    // Ctrl+C copies through the real system clipboard bridge.
    await pressShortcut(page, 'Control+C');
    await expect(statusLine(page)).toContainText('Copied A2.', { timeout: 30000 });
    const clipboardText = await app.evaluate(({ clipboard }) => clipboard.readText());
    expect(clipboardText).toBe('Beta');

    // Ctrl+V pastes at the focused cell, replacing Bath.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, 'Bath')).toBeFocused();
    await pressShortcut(page, 'Control+V');
    await expect(statusLine(page)).toContainText('Pasted C3.', { timeout: 30000 });
    await expect(cellAt(page, 2, 2)).toHaveText('Beta');
    await expect(cellAt(page, 2, 2)).toBeFocused();

    // Ctrl+Z undoes the paste.
    await pressShortcut(page, 'Control+Z');
    await expect(statusLine(page)).toContainText('Undid the last grid change.', { timeout: 30000 });
    await expect(cell(page, 'Bath')).toBeVisible();
    await expect(cell(page, 'Bath')).toBeFocused();

    // Delete clears the focused cell; Ctrl+Z restores it.
    await page.keyboard.press('Delete');
    await expect(statusLine(page)).toContainText('Cleared C3.', { timeout: 30000 });
    await expect(cell(page, 'Bath')).toHaveCount(0);
    await expect(cellAt(page, 2, 2)).toBeFocused();
    await pressShortcut(page, 'Control+Z');
    await expect(cell(page, 'Bath')).toBeVisible();

    // Backspace clears too; Ctrl+Z restores it.
    await page.keyboard.press('ArrowLeft');
    await expect(cell(page, '1')).toBeFocused();
    await page.keyboard.press('Backspace');
    await expect(statusLine(page)).toContainText('Cleared B3.', { timeout: 30000 });
    await expect(cell(page, '1')).toHaveCount(0);
    await pressShortcut(page, 'Control+Z');
    await expect(statusLine(page)).toContainText('Undid the last grid change.', { timeout: 30000 });
    await expect(cell(page, '1')).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('G5, G6, I4: Alt+Shift+C/R assign headers, the Shift+F10 menu sets and resets headers and inserts a row and column, focus returns to the cell', async () => {
  const { app, page, paths, pageErrors } = await launchGrid();
  try {
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, 'Beta')).toBeFocused();

    // G5: Alt+Shift+C adds row 2 as a header row, keeping row 1,
    // with the spreadsheet's confirmation in the polite live region,
    // and focus stays on the same cell (now a th column header).
    // Whether it is spoken after the cell is Tristen's to judge; the
    // region text and the unmoved focus are what Playwright can settle.
    await pressShortcut(page, 'Alt+Shift+KeyC');
    await expect(confirmationRegion(page)).toHaveText('Row 2 is now a header row. Header rows are rows 1 and 2.', {
      timeout: 10000,
    });
    await expect(
      page.getByRole('region', { name: 'Grid editor' }).getByRole('columnheader', { name: 'Beta' }),
    ).toBeFocused();
    await expect(page.getByRole('region', { name: 'Grid editor' }).getByRole('textbox')).toHaveCount(0);

    // G5: Alt+Shift+R on column A removes the automatic header
    // column, same shape. (Before 1.9.45 this assigned it.)
    await pressShortcut(page, 'Alt+Shift+KeyR');
    await expect(confirmationRegion(page)).toHaveText(
      'Column A is no longer a header column. There are no header columns.',
      { timeout: 10000 },
    );
    await expect(cell(page, 'Beta')).toBeFocused();
    await expect(page.getByRole('region', { name: 'Grid editor' }).getByRole('textbox')).toHaveCount(0);

    // G6: Shift+F10 opens only the grid cell menu, first item focused,
    // with all five items named for the focused cell.
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Grid cell actions' });
    await expect(menu).toBeVisible();
    await expect(page.getByRole('menu')).toHaveCount(1);
    await expect(menu.getByRole('menuitem', { name: 'Remove row 2 as header row' })).toBeFocused();
    await expect(menu.getByRole('menuitem', { name: 'Set column A as header column' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Reset automatic headers' })).toHaveAttribute(
      'aria-disabled',
      'false',
    );
    await expect(menu.getByRole('menuitem', { name: 'Insert row above' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Insert column to the left' })).toBeVisible();

    // G6: Reset automatic headers from the menu, by keyboard, returns
    // focus to the cell and confirms politely.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Reset automatic headers' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(confirmationRegion(page)).toHaveText('Automatic headers restored.', { timeout: 10000 });
    await expect(cell(page, 'Beta')).toBeFocused();
    await expect(page.getByRole('columnheader', { name: 'Column 1: Name' })).toBeVisible();

    // G6: Remove column A as header column from the menu, then set
    // it again; Beta becomes the row header and focus returns to it.
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Remove column A as header column' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(confirmationRegion(page)).toHaveText(
      'Column A is no longer a header column. There are no header columns.',
      { timeout: 10000 },
    );
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Set column A as header column' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(confirmationRegion(page)).toHaveText('Column A is now the header column.', { timeout: 10000 });
    await expect(
      page.getByRole('region', { name: 'Grid editor' }).getByRole('rowheader', { name: 'Beta' }),
    ).toBeFocused();

    // I4: Insert row above from the menu. Content shifts down, the
    // header column assignment stays with its column, focus follows
    // Beta to row 3, and the confirmation is polite.
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Insert row above' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(confirmationRegion(page)).toHaveText('Inserted row above', { timeout: 10000 });
    const grid = page.getByRole('grid', { name: 'Editable grid' });
    await expect(grid).toHaveAttribute('aria-rowcount', '4');
    await expect(cellAt(page, 2, 0)).toBeFocused();
    await expect(cellAt(page, 2, 0)).toHaveText('Beta');
    await expect(
      page.getByRole('region', { name: 'Grid editor' }).getByRole('rowheader', { name: 'Beta' }),
    ).toBeVisible();

    // I4: Insert column to the left from the menu (End reaches
    // Delete column, the last item since 1.9.44; step up past
    // Delete row). Content and the header column shift right, focus
    // follows Beta to column B, confirmation polite.
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(menu.getByRole('menuitem', { name: 'Insert column to the left' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(confirmationRegion(page)).toHaveText('Inserted column to the left', { timeout: 10000 });
    await expect(grid).toHaveAttribute('aria-colcount', '4');
    await expect(cellAt(page, 2, 1)).toBeFocused();
    await expect(cellAt(page, 2, 1)).toHaveText('Beta');
    await expect(
      page.getByRole('region', { name: 'Grid editor' }).getByRole('rowheader', { name: 'Beta' }),
    ).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Column 2: Name' })).toBeVisible();

    // Both insertions undo as single steps.
    await pressShortcut(page, 'Control+Z');
    await expect(grid).toHaveAttribute('aria-colcount', '3');
    await expect(cellAt(page, 2, 0)).toBeFocused();
    await pressShortcut(page, 'Control+Z');
    await expect(grid).toHaveAttribute('aria-rowcount', '3');
    await expect(
      page.getByRole('region', { name: 'Grid editor' }).getByRole('rowheader', { name: 'Beta' }),
    ).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});

test('G7: Space first in a header cell sorts by that header and announces it; Space elsewhere and while editing types a space', async () => {
  const { app, page, paths, pageErrors } = await launchGrid();
  try {
    // Space in the Name column header sorts the rows by column A,
    // ascending first, and announces the sort in the status line.
    const nameHeader = page.getByRole('columnheader', { name: 'Column 1: Name' });
    await expect(nameHeader).toBeFocused();
    await page.keyboard.press('Space');
    await expect(nameHeader).toHaveAttribute('aria-sort', 'ascending');
    await expect(statusLine(page)).toContainText('Sorted by column A, Name, ascending.', { timeout: 30000 });
    await expect(cellAt(page, 1, 0)).toHaveText('Alpha');
    await expect(cellAt(page, 2, 0)).toHaveText('Beta');
    await expect(nameHeader).toBeFocused();

    // Space again toggles to descending.
    await page.keyboard.press('Space');
    await expect(nameHeader).toHaveAttribute('aria-sort', 'descending');
    await expect(statusLine(page)).toContainText('Sorted by column A, Name, descending.', { timeout: 30000 });
    await expect(cellAt(page, 1, 0)).toHaveText('Beta');
    await expect(cellAt(page, 2, 0)).toHaveText('Alpha');

    // Space in a non-header cell types a space instead of sorting.
    // (Beta is a row header now, so use its Count cell.)
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, '2')).toBeFocused();
    await page.keyboard.press('Space');
    const editor = page.getByRole('textbox', { name: 'Edit row 1, column 2' });
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue(' ');
    await page.keyboard.press('Escape');
    await expect(cell(page, '2')).toBeFocused();
    await expect(nameHeader).toHaveAttribute('aria-sort', 'descending');

    // Space while editing types a space into the edit; no sort, and
    // Escape leaves the cell unchanged.
    await page.keyboard.press('ArrowLeft');
    await expect(cell(page, 'Beta')).toBeFocused();
    await page.keyboard.press('F2');
    const betaEditor = page.getByRole('textbox', { name: 'Edit row 1, column 1' });
    await expect(betaEditor).toBeFocused();
    await expect(betaEditor).toHaveValue('Beta');
    await page.keyboard.press('End');
    await page.keyboard.press('Space');
    await expect(betaEditor).toBeFocused();
    await expect(betaEditor).toHaveValue('Beta ');
    await page.keyboard.press('Escape');
    await expect(cell(page, 'Beta')).toBeFocused();
    await expect(nameHeader).toHaveAttribute('aria-sort', 'descending');

    // Space first in a row header sorts the columns by that row:
    // column A is automatic, so Beta already heads row 2, and Space
    // on Beta orders the columns by Beta, 2, York.
    await expect(
      page.getByRole('region', { name: 'Grid editor' }).getByRole('rowheader', { name: 'Beta' }),
    ).toBeFocused();
    await page.keyboard.press('Space');
    await expect(statusLine(page)).toContainText('Sorted by row 2, Beta, ascending.', { timeout: 30000 });
    await expect(page.getByRole('columnheader', { name: 'Column 1: Count' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Column 2: Name' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Column 3: City' })).toBeVisible();
    // Focus stays on the row header cell position, which now holds
    // the Count value and carries the ascending sort.
    await expect(cellAt(page, 1, 0)).toHaveText('2');
    await expect(cellAt(page, 1, 0)).toBeFocused();
    await expect(cellAt(page, 1, 0)).toHaveAttribute('aria-sort', 'ascending');
    expect(pageErrors).toEqual([]);
  } finally {
    await closeApp(app, paths);
  }
});
