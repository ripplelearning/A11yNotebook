import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';
import {
  filterDropdownOptions,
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
// duplicates).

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

function renderSheet() {
  const announce = vi.fn();
  const result = render(
    <AttachmentView
      preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
      alt=""
      onSaveAlt={vi.fn()}
      onExternal={vi.fn()}
      announce={announce}
      onSpreadsheetFileCreated={vi.fn()}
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

describe('spreadsheet header structure', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('exposes only the sheet headers: visual letters and numbers are presentation', async () => {
    stubVault();
    renderSheet();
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
    // Header cells are native th elements with scope: the semantics
    // Chromium computes header association from.
    expect(grid.querySelectorAll('th')).toHaveLength(5);
    expect(screen.getByLabelText('Status, B1').tagName).toBe('TH');
    expect(screen.getByLabelText('Status, B1')).toHaveAttribute('scope', 'col');
    expect(screen.getByLabelText('Rent, A2')).toHaveAttribute('scope', 'row');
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
    expect(screen.getByLabelText('Open, B3, has dropdown')).toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute('aria-label', 'Open, B3, has dropdown');
    // The header row and the dropdown shifted with their cells.
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { rows: [2], row: 2, dropdowns: { '2:1': ['Open', 'Done'] } },
    });
    expect(screen.getByLabelText('Rent, A3').tagName).toBe('TH');
    expect(screen.getByLabelText('Rent, A3')).toHaveAttribute('scope', 'col');
    // Undo restores the cells, the assignments, and the selection.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(screen.getByLabelText('Open, B2, has dropdown')).toBeInTheDocument());
    expect(document.activeElement).toHaveAttribute('aria-label', 'Open, B2, has dropdown');
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { rows: [1], row: 1, dropdowns: { '1:1': ['Open', 'Done'] } },
    });
    // Redo lands back on the shifted cell.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Z', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(screen.getByLabelText('Open, B3, has dropdown')).toBeInTheDocument());
    expect(document.activeElement).toHaveAttribute('aria-label', 'Open, B3, has dropdown');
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
    expect(screen.getByLabelText('Open, C2, has dropdown')).toBeInTheDocument();
    // Focus followed the original content to column C.
    expect(document.activeElement).toHaveAttribute('aria-label', 'Open, C2, has dropdown');
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { columns: [2], column: 2, dropdowns: { '1:2': ['Open', 'Done'] } },
    });
    // Undo lands back on the original cell.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(screen.getByLabelText('Open, B2, has dropdown')).toBeInTheDocument());
    expect(document.activeElement).toHaveAttribute('aria-label', 'Open, B2, has dropdown');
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
    const first = within(dialog).getByLabelText(/Option 1/);
    expect(document.activeElement).toBe(first);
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
      Budget: { dropdowns: { '1:1': ['Open', 'Done', 'Deferred'] } },
    });
    // The cell announces it has a dropdown, with the key to open it.
    const cell = screen.getByLabelText('Open, B2, has dropdown');
    const describedBy = cell.getAttribute('aria-describedby') ?? '';
    const description = describedBy
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(', ');
    expect(description).toContain('Has a dropdown. Press Alt+Down Arrow to choose a value.');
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
    await expectConfirmation('Done selected for cell B2.');
    expect(screen.getByLabelText('Done, B2, has dropdown')).toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute('aria-label', 'Done, B2, has dropdown');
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
    expect(document.activeElement).toHaveAttribute('aria-label', 'Open, B2, has dropdown');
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

  it('edits and removes a dropdown from the context menu; Delete keeps it, clearing only the value', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubVault({
      getSpreadsheetHeaders: vi.fn(async () => ({
        Budget: { dropdowns: { '1:1': ['Open', 'Done'] } },
      })),
      saveSpreadsheetHeaders,
    });
    renderSheet();
    const cell = await screen.findByLabelText('Open, B2, has dropdown');
    // Delete clears the value; the dropdown stays.
    fireEvent.click(cell);
    fireEvent.keyDown(cell, { key: 'Delete' });
    const cleared = await screen.findByLabelText('empty, B2, has dropdown');
    const menu = openMenu(cleared);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Edit dropdown' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit dropdown for cell B2' });
    expect(within(dialog).getByLabelText(/Option 1/)).toHaveValue('Open');
    fireEvent.change(within(dialog).getByLabelText(/Option 2/), { target: { value: 'Closed' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save dropdown' }));
    await expectConfirmation('Dropdown updated for cell B2 with 2 options. Press Alt+Down Arrow to choose a value.');
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { dropdowns: { '1:1': ['Open', 'Closed'] } },
    });
    const menu2 = openMenu(screen.getByLabelText('empty, B2, has dropdown'));
    fireEvent.click(within(menu2).getByRole('menuitem', { name: 'Remove dropdown' }));
    await expectConfirmation('Dropdown removed from cell B2.');
    expect(screen.getByLabelText('empty, B2')).toBeInTheDocument();
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {});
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
    expect(screen.getByLabelText('Open, C3, has dropdown')).toBeInTheDocument();
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: {
        dropdowns: { '1:1': ['Open', 'Done'], '1:2': ['Open', 'Done'], '2:2': ['Open', 'Done'] },
      },
    });
    // Undo removes the pasted values and their dropdowns together.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(screen.getByLabelText('empty, C2')).toBeInTheDocument());
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { dropdowns: { '1:1': ['Open', 'Done'] } },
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
  it('normalizes options and stored dropdowns', () => {
    expect(normalizeDropdownOptions([' Yes ', '', 'yes', 'No'])).toEqual(['Yes', 'No']);
    expect(normalizeSpreadsheetDropdowns({ '1:1': ['A'], bad: ['B'], '2:2': [] })).toEqual({
      '1:1': ['A'],
    });
    expect(normalizeSpreadsheetDropdowns({})).toBeUndefined();
    expect(normalizeHeaderOverrides({ dropdowns: { '0:0': ['A', 'B'] } })).toEqual({
      dropdowns: { '0:0': ['A', 'B'] },
    });
    expect(isEmptyHeaderOverrides({ dropdowns: { '0:0': ['A'] } })).toBe(false);
    expect(isEmptyHeaderOverrides({})).toBe(true);
  });

  it('shifts dropdowns on insert and delete, and filters by prefix', () => {
    const dropdowns = { '1:1': ['Open'], '3:0': ['Done'] };
    expect(shiftDropdownsForInsert(dropdowns, 'row', 1)).toEqual({ '2:1': ['Open'], '4:0': ['Done'] });
    expect(shiftDropdownsForInsert(dropdowns, 'column', 1)).toEqual({ '1:2': ['Open'], '3:0': ['Done'] });
    expect(shiftDropdownsForDelete(dropdowns, 'row', 1)).toEqual({ '2:0': ['Done'] });
    expect(filterDropdownOptions(['Open', 'Done', 'Deferred'], 'de')).toEqual(['Deferred']);
    expect(filterDropdownOptions(['Open', 'Done'], '')).toEqual(['Open', 'Done']);
  });
});
