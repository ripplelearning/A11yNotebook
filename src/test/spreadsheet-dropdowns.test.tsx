import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';
import type { HeaderSpeechMode } from '../shared/spreadsheet-grid';
import {
  filterDropdownOptions,
  mergeDropdownDefinitions,
  normalizeDropdownDefinition,
  normalizeDropdownOptions,
  normalizeSpreadsheetDropdowns,
  shiftDropdownsForDelete,
  shiftDropdownsForInsert,
} from '../shared/spreadsheet-dropdowns';
import { isEmptyHeaderOverrides, normalizeHeaderOverrides } from '../shared/spreadsheet-headers';

// Spreadsheet batch: native header structure, polite delayed
// confirmations, Insert row above / Insert column to the left with
// focus following the original content, and cell dropdowns
// (create/edit/remove, Alt+Down Arrow to choose, copy/paste
// duplicates). 1.9.42: Default Value labels, Delete removes the
// dropdown while Backspace only clears its value, and native
// validation merging with the sidecar on open.

const workbook: SpreadsheetWorkbook = {
  sourceFormat: 'xlsx',
  sheets: [
    {
      name: 'Budget',
      rows: [
        [{ text: 'Item' }, { text: 'Status' }, { text: 'Note' }],
        [{ text: 'Rent' }, { text: 'Open' }, { text: '' }],
        [{ text: 'Food' }, { text: 'Done' }, { text: '' }],
      ],
      mergedCells: [],
      columnWidths: [],
    },
  ],
  unsupportedFeatures: [],
  truncated: false,
};

function stubVault(overrides: Record<string, unknown> = {}, book: SpreadsheetWorkbook = workbook) {
  vi.stubGlobal('a11yNotebook', {
    vault: {
      readSpreadsheet: vi.fn(async () => structuredClone(book)),
      saveSpreadsheet: vi.fn(async () => undefined),
      saveSpreadsheetAsXlsx: vi.fn(async () => 'Budget.xlsx'),
      ...overrides,
    },
  });
}

function renderSheet(headerSpeech?: HeaderSpeechMode) {
  const announce = vi.fn();
  const result = render(
    <AttachmentView
      preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
      alt=""
      onSaveAlt={vi.fn()}
      onExternal={vi.fn()}
      announce={announce}
      onSpreadsheetFileCreated={vi.fn()}
      headerSpeech={headerSpeech}
    />,
  );
  return { announce, ...result };
}

async function expectConfirmation(message: string) {
  const region = await screen.findByText(message);
  expect(region).toHaveAttribute('role', 'status');
  expect(region).toHaveAttribute('aria-live', 'polite');
}

function openMenu(cell: HTMLElement) {
  fireEvent.click(cell);
  fireEvent.keyDown(cell, { key: 'F10', shiftKey: true });
  return screen.getByRole('menu', { name: 'Spreadsheet cell actions' });
}

describe('spreadsheet header structure (standard header speech)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('exposes only the sheet headers: visual letters and numbers are presentation', async () => {
    stubVault();
    renderSheet('standard');
    await screen.findByLabelText('Item, A1');
    const grid = screen.getByRole('grid');
    expect(grid).toHaveAttribute('aria-rowcount', '3');
    expect(grid).toHaveAttribute('aria-colcount', '3');
    // The only columnheaders are the sheet's own header row; the
    // visual letter row contributes none.
    const columnHeaders = within(grid).getAllByRole('columnheader');
    expect(columnHeaders.map((cell) => cell.getAttribute('aria-label'))).toEqual([
      'Item, A1',
      'Status, B1',
      'Note, C1',
    ]);
    expect(
      within(grid)
        .getAllByRole('rowheader')
        .map((cell) => cell.getAttribute('aria-label')),
    ).toEqual(['Rent, A2', 'Food, A3']);
    // Header cells are native th elements with header roles but no
    // scope, and no cell carries a headers attribute: header speech
    // is the aria-describedby mechanism on every sheet.
    expect(grid.querySelectorAll('th')).toHaveLength(5);
    expect(grid.querySelectorAll('th[scope]')).toHaveLength(0);
    expect(grid.querySelectorAll('[headers]')).toHaveLength(0);
    expect(screen.getByLabelText('Status, B1').tagName).toBe('TH');
    // Every cell, header cells included, carries its spreadsheet
    // coordinate as aria-colindex; rows carry aria-rowindex.
    expect(screen.getByLabelText('Status, B1')).toHaveAttribute('aria-colindex', '2');
    expect(screen.getByLabelText('Rent, A2')).toHaveAttribute('aria-colindex', '1');
    expect(screen.getByLabelText('Open, B2')).toHaveAttribute('aria-colindex', '2');
    const rows = within(grid).getAllByRole('row');
    expect(rows.map((row) => row.getAttribute('aria-rowindex'))).toEqual(['1', '2', '3']);
  });

  it('announces honestly when a header assignment points past the sheet data', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    const blank: SpreadsheetWorkbook = {
      sourceFormat: 'xlsx',
      sheets: [{ name: 'Sheet1', rows: [], mergedCells: [], columnWidths: [] }],
      unsupportedFeatures: [],
      truncated: false,
    };
    stubVault({ saveSpreadsheetHeaders }, blank);
    renderSheet();
    const a1 = await screen.findByLabelText('empty, A1');
    fireEvent.click(a1);
    fireEvent.keyDown(a1, { key: 'C', code: 'KeyC', altKey: true, shiftKey: true });
    await expectConfirmation(
      'Row 1 cannot be a header row yet, because the sheet has no data in that row. Type something in the sheet first, then assign the header row.',
    );
    expect(saveSpreadsheetHeaders).not.toHaveBeenCalled();
    fireEvent.keyDown(a1, { key: 'R', code: 'KeyR', altKey: true, shiftKey: true });
    await expectConfirmation(
      'Column A cannot be a header column yet, because the sheet has no data in that column. Type something in the sheet first, then assign the header column.',
    );
    expect(saveSpreadsheetHeaders).not.toHaveBeenCalled();
  });
});

describe('insert row above and column to the left', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('inserts a row above, shifts content, headers, and dropdowns, and undoes cleanly', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubVault({
      getSpreadsheetHeaders: vi.fn(async () => ({
        Budget: { row: 1, dropdowns: { '1:1': ['Open', 'Done'] } },
      })),
      saveSpreadsheetHeaders,
    });
    renderSheet();
    const b2 = await screen.findByLabelText('Open, B2, has dropdown');
    const menu = openMenu(b2);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Insert row above' }));
    await expectConfirmation('Inserted row above');
    // Content moved down and focus followed it: still on the Open
    // cell, now B3, never on the new empty row.
    expect(
      screen.getByLabelText('Open, B3, has dropdown. Press Alt+Down Arrow to choose a value.'),
    ).toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute(
      'aria-label',
      'Open, B3, has dropdown. Press Alt+Down Arrow to choose a value.',
    );
    // The header row and the dropdown shifted with their cells.
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { rows: [2], row: 2, dropdowns: { '2:1': { options: ['Open', 'Done'], defaultValue: 'Select' } } },
    });
    expect(screen.getByLabelText('Rent, A3').tagName).toBe('TD');
    expect(screen.getByLabelText('Rent, A3')).not.toHaveAttribute('scope');
    // Undo restores the cells, the assignments, and the selection.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'z', ctrlKey: true });
    await waitFor(() =>
      expect(
        screen.getByLabelText('Open, B2, has dropdown. Press Alt+Down Arrow to choose a value.'),
      ).toBeInTheDocument(),
    );
    expect(document.activeElement).toHaveAttribute(
      'aria-label',
      'Open, B2, has dropdown. Press Alt+Down Arrow to choose a value.',
    );
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { rows: [1], row: 1, dropdowns: { '1:1': { options: ['Open', 'Done'], defaultValue: 'Select' } } },
    });
    // Redo lands back on the shifted cell.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Z', ctrlKey: true, shiftKey: true });
    await waitFor(() =>
      expect(
        screen.getByLabelText('Open, B3, has dropdown. Press Alt+Down Arrow to choose a value.'),
      ).toBeInTheDocument(),
    );
    expect(document.activeElement).toHaveAttribute(
      'aria-label',
      'Open, B3, has dropdown. Press Alt+Down Arrow to choose a value.',
    );
  });

  it('inserts a column to the left and shifts the header column and dropdowns', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubVault({
      getSpreadsheetHeaders: vi.fn(async () => ({
        Budget: { column: 1, dropdowns: { '1:1': ['Open', 'Done'] } },
      })),
      saveSpreadsheetHeaders,
    });
    renderSheet();
    const b2 = await screen.findByLabelText('Open, B2, has dropdown');
    const menu = openMenu(b2);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Insert column to the left' }));
    await expectConfirmation('Inserted column to the left');
    expect(
      screen.getByLabelText('Open, C2, has dropdown. Press Alt+Down Arrow to choose a value.'),
    ).toBeInTheDocument();
    // Focus followed the original content to column C.
    expect(document.activeElement).toHaveAttribute(
      'aria-label',
      'Open, C2, has dropdown. Press Alt+Down Arrow to choose a value.',
    );
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { columns: [2], column: 2, dropdowns: { '1:2': { options: ['Open', 'Done'], defaultValue: 'Select' } } },
    });
    // Undo lands back on the original cell.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'z', ctrlKey: true });
    await waitFor(() =>
      expect(
        screen.getByLabelText('Open, B2, has dropdown. Press Alt+Down Arrow to choose a value.'),
      ).toBeInTheDocument(),
    );
    expect(document.activeElement).toHaveAttribute(
      'aria-label',
      'Open, B2, has dropdown. Press Alt+Down Arrow to choose a value.',
    );
  });
});

describe('cell dropdowns', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });

  it('creates a dropdown in the dialog, persists it, and chooses with Alt+Down Arrow', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubVault({ saveSpreadsheetHeaders });
    renderSheet();
    const b2 = await screen.findByLabelText('Open, B2');
    const menu = openMenu(b2);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Create dropdown' }));
    const dialog = screen.getByRole('dialog', { name: 'Create dropdown for cell B2' });
    // Default Value is the first field and takes focus first.
    const defaultField = within(dialog).getByLabelText(/Default Value/);
    expect(document.activeElement).toBe(defaultField);
    fireEvent.change(defaultField, { target: { value: 'Status' } });
    const first = within(dialog).getByLabelText(/Option 1/);
    fireEvent.change(first, { target: { value: 'Open' } });
    fireEvent.change(within(dialog).getByLabelText(/Option 2/), { target: { value: 'Done' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add option' }));
    const third = within(dialog).getByLabelText(/Option 3/);
    expect(document.activeElement).toBe(third);
    fireEvent.change(third, { target: { value: 'Deferred' } });
    // Removing an option field works by keyboard-operable button.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove option 3' }));
    expect(within(dialog).queryByLabelText(/Option 3/)).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add option' }));
    fireEvent.change(within(dialog).getByLabelText(/Option 3/), { target: { value: 'Deferred' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create dropdown' }));
    await expectConfirmation('Dropdown created for cell B2 with 3 options. Press Alt+Down Arrow to choose a value.');
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { dropdowns: { '1:1': { options: ['Open', 'Done', 'Deferred'], defaultValue: 'Status' } } },
    });
    // Creating a dropdown marks the workbook dirty, so Ctrl+S writes
    // the native validation into the file.
    expect(screen.getByRole('button', { name: /Save spreadsheet/ })).toBeEnabled();
    // The cell announces it has a dropdown, with the key to open
    // it, folded into its concise name; no description follows.
    const cell = screen.getByLabelText('Rent, Open, B2, has dropdown. Press Alt+Down Arrow to choose a value.');
    expect(cell).not.toHaveAttribute('aria-describedby');
    expect(document.activeElement).toBe(cell);
    // Alt+Down Arrow opens the list; typing filters by prefix.
    fireEvent.keyDown(cell, { key: 'ArrowDown', altKey: true });
    const list = screen.getByRole('listbox', { name: /Choose a value for cell B2/ });
    expect(document.activeElement).toBe(list);
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Open', 'Done', 'Deferred']);
    fireEvent.keyDown(list, { key: 'd' });
    fireEvent.keyDown(list, { key: 'e' });
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Deferred']);
    expect(list.getAttribute('aria-label')).toContain('starting with de');
    fireEvent.keyDown(list, { key: 'Backspace' });
    fireEvent.keyDown(list, { key: 'Backspace' });
    expect(within(list).getAllByRole('option')).toHaveLength(3);
    // Arrow keys move, Enter selects, focus returns, choice announced.
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'Enter' });
    const chosen = await screen.findByText('Done selected for cell B2.');
    expect(chosen).toHaveAttribute('aria-live', 'assertive');
    expect(
      screen.getByLabelText('Rent, Done, B2, has dropdown. Press Alt+Down Arrow to choose a value.'),
    ).toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute(
      'aria-label',
      'Rent, Done, B2, has dropdown. Press Alt+Down Arrow to choose a value.',
    );
  });

  it('Escape cancels the list, and typing or F2 on a dropdown cell opens the list instead of editing', async () => {
    stubVault({
      getSpreadsheetHeaders: vi.fn(async () => ({
        Budget: { dropdowns: { '1:1': ['Open', 'Done'] } },
      })),
    });
    renderSheet();
    const cell = await screen.findByLabelText('Open, B2, has dropdown');
    fireEvent.click(cell);
    fireEvent.keyDown(cell, { key: 'ArrowDown', altKey: true });
    const list = screen.getByRole('listbox');
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute(
      'aria-label',
      'Rent, Open, B2, has dropdown. Press Alt+Down Arrow to choose a value.',
    );
    // No custom typed value: typing opens the filtered list.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'D', shiftKey: true });
    const filtered = screen.getByRole('listbox');
    expect(
      within(filtered)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Done']);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.keyDown(filtered, { key: 'Escape' });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'F2' });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('Backspace clears the value keeping the dropdown; edit changes the default; Delete removes both', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubVault({
      getSpreadsheetHeaders: vi.fn(async () => ({
        Budget: { dropdowns: { '1:1': ['Open', 'Done'] } },
      })),
      saveSpreadsheetHeaders,
    });
    renderSheet();
    const cell = await screen.findByLabelText('Open, B2, has dropdown');
    // Backspace clears the value; the dropdown stays and its Default
    // Value label (Select, migrated from the legacy list) is spoken
    // in place of "empty".
    fireEvent.click(cell);
    fireEvent.keyDown(cell, { key: 'Backspace' });
    const cleared = await screen.findByLabelText(
      'Rent, Select, B2, has dropdown. Press Alt+Down Arrow to choose a value.',
    );
    expect(cleared.textContent).toBe('Select');
    await expectConfirmation('Cleared B2.');
    const menu = openMenu(cleared);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Edit dropdown' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit dropdown for cell B2' });
    // The Default Value field is first, focused, and preserves the
    // current label for editing.
    const defaultField = within(dialog).getByLabelText(/Default Value/);
    expect(document.activeElement).toBe(defaultField);
    expect(defaultField).toHaveValue('Select');
    fireEvent.change(defaultField, { target: { value: 'Status' } });
    expect(within(dialog).getByLabelText(/Option 1/)).toHaveValue('Open');
    fireEvent.change(within(dialog).getByLabelText(/Option 2/), { target: { value: 'Closed' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save dropdown' }));
    await expectConfirmation('Dropdown updated for cell B2 with 2 options. Press Alt+Down Arrow to choose a value.');
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { dropdowns: { '1:1': { options: ['Open', 'Closed'], defaultValue: 'Status' } } },
    });
    expect(
      screen.getByLabelText('Rent, Status, B2, has dropdown. Press Alt+Down Arrow to choose a value.'),
    ).toBeInTheDocument();
    // Delete on the already-empty dropdown cell removes the dropdown
    // itself, in one undoable step.
    const statusCell = screen.getByLabelText('Rent, Status, B2, has dropdown. Press Alt+Down Arrow to choose a value.');
    fireEvent.click(statusCell);
    fireEvent.keyDown(statusCell, { key: 'Delete' });
    await expectConfirmation('Dropdown removed from cell B2.');
    expect(screen.getByLabelText('Rent, empty, B2')).toBeInTheDocument();
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {});
    expect(screen.getByRole('button', { name: /Save spreadsheet/ })).toBeEnabled();
    // One Ctrl+Z brings the dropdown and its label back together.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'z', ctrlKey: true });
    await waitFor(() =>
      expect(
        screen.getByLabelText('Rent, Status, B2, has dropdown. Press Alt+Down Arrow to choose a value.'),
      ).toBeInTheDocument(),
    );
    // Remove from the context menu still works and announces politely.
    const menu2 = openMenu(
      screen.getByLabelText('Rent, Status, B2, has dropdown. Press Alt+Down Arrow to choose a value.'),
    );
    fireEvent.click(within(menu2).getByRole('menuitem', { name: 'Remove dropdown' }));
    await expectConfirmation('Dropdown removed from cell B2.');
    expect(screen.getByLabelText('Rent, empty, B2')).toBeInTheDocument();
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {});
  });

  it('Delete over a range removes its dropdowns and clears plain cells; Backspace keeps dropdowns', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubVault({
      getSpreadsheetHeaders: vi.fn(async () => ({
        Budget: {
          dropdowns: {
            '1:1': { options: ['Open', 'Done'], defaultValue: 'Status' },
            '2:1': { options: ['Open', 'Done'], defaultValue: 'Status' },
          },
        },
      })),
      saveSpreadsheetHeaders,
    });
    renderSheet();
    const b2 = await screen.findByLabelText('Open, B2, has dropdown');
    // Select B2:B3 and Backspace: values clear, dropdowns stay, the
    // default label shows.
    fireEvent.click(b2);
    fireEvent.keyDown(b2, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Backspace' });
    await screen.findByLabelText('Status, B2, has dropdown');
    expect(
      screen.getByLabelText('Food, Status, B3, has dropdown. Press Alt+Down Arrow to choose a value.'),
    ).toBeInTheDocument();
    // Undo restores both values in one step.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'z', ctrlKey: true });
    await screen.findByLabelText('Open, B2, has dropdown');
    expect(
      screen.getByLabelText('Food, Done, B3, has dropdown. Press Alt+Down Arrow to choose a value.'),
    ).toBeInTheDocument();
    // Select A2:B3 (a plain cell and two dropdown cells) and Delete:
    // dropdowns are removed, plain cells clear, one announcement.
    const a2 = screen.getByLabelText('Rent, A2');
    fireEvent.click(a2);
    fireEvent.keyDown(a2, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Delete' });
    await expectConfirmation('Cleared A2 to B3 and removed 2 dropdowns.');
    expect(screen.getByLabelText('empty, A2')).toBeInTheDocument();
    expect(screen.getByLabelText('empty, B2')).toBeInTheDocument();
    // B3 is the active cell in the now-blank trailing row, so its
    // concise name keeps the column header (1.9.45).
    expect(screen.getByLabelText('Status, empty, B3')).toBeInTheDocument();
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {});
    // One undo restores values and dropdowns together.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'z', ctrlKey: true });
    await screen.findByLabelText('Open, B2, has dropdown');
    expect(screen.getByLabelText('Rent, A2')).toBeInTheDocument();
    expect(
      screen.getByLabelText('Food, Done, B3, has dropdown. Press Alt+Down Arrow to choose a value.'),
    ).toBeInTheDocument();
  });

  it('a blank Default Value becomes Select, and copy carries the underlying value only', async () => {
    let clipboardText = 'sentinel';
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn(async (value: string) => {
          clipboardText = value;
        }),
        readText: vi.fn(async () => clipboardText),
      },
      configurable: true,
    });
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubVault({ saveSpreadsheetHeaders });
    renderSheet();
    const c2 = await screen.findByLabelText('empty, C2');
    const menu = openMenu(c2);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Create dropdown' }));
    const dialog = screen.getByRole('dialog', { name: 'Create dropdown for cell C2' });
    // Leave Default Value blank.
    fireEvent.change(within(dialog).getByLabelText(/Option 1/), { target: { value: 'Yes' } });
    fireEvent.change(within(dialog).getByLabelText(/Option 2/), { target: { value: 'No' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create dropdown' }));
    await expectConfirmation('Dropdown created for cell C2 with 2 options. Press Alt+Down Arrow to choose a value.');
    const cell = screen.getByLabelText('Rent, Select, C2, has dropdown. Press Alt+Down Arrow to choose a value.');
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { dropdowns: { '1:2': { options: ['Yes', 'No'], defaultValue: 'Select' } } },
    });
    // The external clipboard gets the underlying (empty) value, never
    // the display label.
    fireEvent.click(cell);
    fireEvent.keyDown(cell, { key: 'c', ctrlKey: true });
    await waitFor(() => expect(clipboardText).toBe(''));
    // Pasting inside the spreadsheet duplicates the definition,
    // label included.
    const c3 = screen.getByLabelText('empty, C3');
    fireEvent.click(c3);
    fireEvent.keyDown(c3, { key: 'v', ctrlKey: true });
    await screen.findByLabelText('Food, Select, C3, has dropdown. Press Alt+Down Arrow to choose a value.');
  });

  it('cut moves the dropdown and its Default Value to the pasted cell', async () => {
    let clipboardText = '';
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn(async (value: string) => {
          clipboardText = value;
        }),
        readText: vi.fn(async () => clipboardText),
      },
      configurable: true,
    });
    stubVault({
      getSpreadsheetHeaders: vi.fn(async () => ({
        Budget: { dropdowns: { '1:1': { options: ['Open', 'Done'], defaultValue: 'Status' } } },
      })),
    });
    renderSheet();
    const cell = await screen.findByLabelText('Open, B2, has dropdown');
    fireEvent.click(cell);
    fireEvent.keyDown(cell, { key: 'x', ctrlKey: true });
    await screen.findByLabelText('Rent, empty, B2');
    const c2 = screen.getByLabelText('empty, C2');
    fireEvent.click(c2);
    fireEvent.keyDown(c2, { key: 'v', ctrlKey: true });
    await screen.findByLabelText('Rent, Open, C2, has dropdown. Press Alt+Down Arrow to choose a value.');
    // The label travelled too: Backspace shows Status, not Select.
    const pasted = screen.getByLabelText('Rent, Open, C2, has dropdown. Press Alt+Down Arrow to choose a value.');
    fireEvent.click(pasted);
    fireEvent.keyDown(pasted, { key: 'Backspace' });
    await screen.findByLabelText('Rent, Status, C2, has dropdown. Press Alt+Down Arrow to choose a value.');
  });

  it('native validation wins over a stale sidecar once the file carries dropdown storage', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    const nativeBook: SpreadsheetWorkbook = {
      ...workbook,
      dropdownsInFile: true,
      sheets: [
        {
          ...workbook.sheets[0],
          dropdowns: { '1:1': { options: ['Open', 'Done'], defaultValue: 'Select' } },
        },
      ],
    };
    stubVault(
      {
        getSpreadsheetHeaders: vi.fn(async () => ({
          Budget: {
            dropdowns: {
              // Still in the file: its label comes from the sidecar.
              '1:1': { options: ['Open', 'Done'], defaultValue: 'Status' },
              // Removed in another program: must not come back.
              '2:1': { options: ['Open', 'Done'], defaultValue: 'Status' },
            },
          },
        })),
        saveSpreadsheetHeaders,
      },
      nativeBook,
    );
    renderSheet();
    await screen.findByLabelText('Open, B2, has dropdown');
    expect(screen.getByLabelText('Done, B3')).toBeInTheDocument();
    expect(screen.queryByLabelText('Done, B3, has dropdown')).not.toBeInTheDocument();
    // The stale entry is cleaned out of the sidecar on open.
    await waitFor(() =>
      expect(saveSpreadsheetHeaders).toHaveBeenCalledWith('Sheets/Budget.xlsx', {
        Budget: { dropdowns: { '1:1': { options: ['Open', 'Done'], defaultValue: 'Status' } } },
      }),
    );
  });

  it('copying a dropdown cell and pasting into a selected range duplicates the dropdown', async () => {
    let clipboardText = '';
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn(async (value: string) => {
          clipboardText = value;
        }),
        readText: vi.fn(async () => clipboardText),
      },
      configurable: true,
    });
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubVault({
      getSpreadsheetHeaders: vi.fn(async () => ({
        Budget: { dropdowns: { '1:1': ['Open', 'Done'] } },
      })),
      saveSpreadsheetHeaders,
    });
    renderSheet();
    const cell = await screen.findByLabelText('Open, B2, has dropdown');
    fireEvent.click(cell);
    fireEvent.keyDown(cell, { key: 'c', ctrlKey: true });
    await waitFor(() => expect(clipboardText).toBe('Open'));
    // Select C2:C3 and paste: the single copied cell fills the range,
    // dropdown included.
    const c2 = screen.getByLabelText('empty, C2');
    fireEvent.click(c2);
    fireEvent.keyDown(c2, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'v', ctrlKey: true });
    await screen.findByLabelText('Open, C2, has dropdown');
    expect(
      screen.getByLabelText('Food, Open, C3, has dropdown. Press Alt+Down Arrow to choose a value.'),
    ).toBeInTheDocument();
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: {
        dropdowns: {
          '1:1': { options: ['Open', 'Done'], defaultValue: 'Select' },
          '1:2': { options: ['Open', 'Done'], defaultValue: 'Select' },
          '2:2': { options: ['Open', 'Done'], defaultValue: 'Select' },
        },
      },
    });
    // Undo removes the pasted values and their dropdowns together.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(screen.getByLabelText('empty, C2')).toBeInTheDocument());
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { dropdowns: { '1:1': { options: ['Open', 'Done'], defaultValue: 'Select' } } },
    });
  });

  it('restores dropdowns from the sidecar on open', async () => {
    stubVault({
      getSpreadsheetHeaders: vi.fn(async () => ({
        Budget: { dropdowns: { '2:1': ['Open', 'Done'] } },
      })),
    });
    renderSheet();
    expect(await screen.findByLabelText('Done, B3, has dropdown')).toBeInTheDocument();
  });
});

describe('dropdown model', () => {
  it('normalizes options, definitions, and stored dropdowns, migrating legacy arrays', () => {
    expect(normalizeDropdownOptions([' Yes ', '', 'yes', 'No'])).toEqual(['Yes', 'No']);
    // A legacy bare option array migrates to a definition whose
    // Default Value is Select.
    expect(normalizeDropdownDefinition(['Open', 'Done'])).toEqual({
      options: ['Open', 'Done'],
      defaultValue: 'Select',
    });
    expect(normalizeDropdownDefinition({ options: ['Open'], defaultValue: '  Status  ' })).toEqual({
      options: ['Open'],
      defaultValue: 'Status',
    });
    // A blank Default Value becomes Select.
    expect(normalizeDropdownDefinition({ options: ['Open'], defaultValue: '   ' })).toEqual({
      options: ['Open'],
      defaultValue: 'Select',
    });
    expect(normalizeDropdownDefinition({ options: [] })).toBeUndefined();
    expect(normalizeSpreadsheetDropdowns({ '1:1': ['A'], bad: ['B'], '2:2': [] })).toEqual({
      '1:1': { options: ['A'], defaultValue: 'Select' },
    });
    expect(normalizeSpreadsheetDropdowns({})).toBeUndefined();
    expect(normalizeHeaderOverrides({ dropdowns: { '0:0': ['A', 'B'] } })).toEqual({
      dropdowns: { '0:0': { options: ['A', 'B'], defaultValue: 'Select' } },
    });
    expect(isEmptyHeaderOverrides({ dropdowns: { '0:0': { options: ['A'], defaultValue: 'Select' } } })).toBe(false);
    expect(isEmptyHeaderOverrides({})).toBe(true);
  });

  it('shifts dropdowns on insert and delete, and filters by prefix', () => {
    const dropdowns = {
      '1:1': { options: ['Open'], defaultValue: 'Status' },
      '3:0': { options: ['Done'], defaultValue: 'Select' },
    };
    expect(shiftDropdownsForInsert(dropdowns, 'row', 1)).toEqual({
      '2:1': { options: ['Open'], defaultValue: 'Status' },
      '4:0': { options: ['Done'], defaultValue: 'Select' },
    });
    expect(shiftDropdownsForInsert(dropdowns, 'column', 1)).toEqual({
      '1:2': { options: ['Open'], defaultValue: 'Status' },
      '3:0': { options: ['Done'], defaultValue: 'Select' },
    });
    expect(shiftDropdownsForDelete(dropdowns, 'row', 1)).toEqual({
      '2:0': { options: ['Done'], defaultValue: 'Select' },
    });
    expect(filterDropdownOptions(['Open', 'Done', 'Deferred'], 'de')).toEqual(['Deferred']);
    expect(filterDropdownOptions(['Open', 'Done'], '')).toEqual(['Open', 'Done']);
  });

  it('merges native and sidecar definitions with the file authoritative once managed', () => {
    const native = { '1:1': { options: ['Open', 'Closed'], defaultValue: 'Select' } };
    const sidecar = {
      '1:1': { options: ['Open', 'Done'], defaultValue: 'Status' },
      '2:1': { options: ['Open', 'Done'], defaultValue: 'Status' },
    };
    // Managed file: native options win, the sidecar supplies only
    // the label, and a sidecar-only cell (removed externally) is gone.
    expect(mergeDropdownDefinitions(native, sidecar, true)).toEqual({
      '1:1': { options: ['Open', 'Closed'], defaultValue: 'Status' },
    });
    expect(mergeDropdownDefinitions(undefined, sidecar, true)).toBeUndefined();
    // Unmanaged file: sidecar-only dropdowns survive to migrate on
    // the next save; a native list on the same cell wins its options.
    expect(mergeDropdownDefinitions(native, sidecar, false)).toEqual({
      '1:1': { options: ['Open', 'Closed'], defaultValue: 'Status' },
      '2:1': { options: ['Open', 'Done'], defaultValue: 'Status' },
    });
    // No native lists at all (CSV): the sidecar stands.
    expect(mergeDropdownDefinitions(undefined, sidecar, false)).toEqual(sidecar);
  });
});
