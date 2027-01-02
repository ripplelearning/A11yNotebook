import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import GridEditor from '../renderer/features/assets/GridEditor';
import type { GridData } from '../shared/assets';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';

// 1.9.44 Area B: Delete row / Delete column on the cell context
// menu, in spreadsheets and Cognitive Tools Grid sheets alike,
// reusing the toolbar delete logic: headers and dropdowns shift
// with their content, undo restores data, assignments, and
// selection, focus lands on the cell below or to the right (above
// or to the left at the edge), and a polite confirmation follows
// the landing cell's readout. Speech itself is Tristen's
// screen-reader retest; these tests pin the DOM, focus, sidecar,
// and confirmation text.

const budgetWorkbook: SpreadsheetWorkbook = {
  sourceFormat: 'xlsx',
  sheets: [
    {
      name: 'Budget',
      rows: [
        [{ text: 'Item' }, { text: 'Cost' }, { text: 'Note' }],
        [{ text: 'Rent' }, { text: '1200' }, { text: 'x' }],
        [{ text: 'Food' }, { text: '300' }, { text: 'y' }],
        [{ text: 'Travel' }, { text: '900' }, { text: 'z' }],
      ],
      mergedCells: [],
      columnWidths: [],
    },
  ],
  unsupportedFeatures: [],
  truncated: false,
};

function stubSheetVault(overrides: Record<string, unknown> = {}, book: SpreadsheetWorkbook = budgetWorkbook) {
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
  return render(
    <AttachmentView
      preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
      alt=""
      onSaveAlt={vi.fn()}
      onExternal={vi.fn()}
      announce={vi.fn()}
      headerSpeech="standard"
      onSpreadsheetFileCreated={vi.fn()}
    />,
  );
}

/** Open the cell menu for a focused spreadsheet cell, by keyboard. */
function openSheetMenu(cell: HTMLElement) {
  act(() => cell.focus());
  fireEvent.keyDown(cell, { key: 'F10', shiftKey: true });
  return screen.getByRole('menu', { name: 'Spreadsheet cell actions' });
}

describe('spreadsheet Delete row / Delete column context menu (1.9.44)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.a11yNotebook;
  });

  it('offers Delete row and Delete column beside the insert items', async () => {
    stubSheetVault();
    renderSheet();
    const menu = openSheetMenu(await screen.findByLabelText('1200, B2'));
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(names.slice(0, 4)).toEqual(['Insert row above', 'Insert column to the left', 'Delete row', 'Delete column']);
  });

  it('deletes a row by keyboard: headers and dropdowns shift, focus lands below, undo and redo are exact, save writes it', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    const stored = {
      Budget: {
        rows: [0, 3],
        columns: [0],
        dropdowns: {
          '1:1': { options: ['Open'], defaultValue: 'Select' },
          '2:1': { options: ['Done'], defaultValue: 'Select' },
          '3:2': { options: ['Kent'], defaultValue: 'Select' },
        },
      },
    };
    stubSheetVault({
      getSpreadsheetHeaders: vi.fn(async () => structuredClone(stored)),
      saveSpreadsheetHeaders,
    });
    renderSheet();
    const menu = openSheetMenu(await screen.findByLabelText('300, B3, has dropdown'));
    // Keyboard only: first item focused, ArrowDown to Delete row, Enter.
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: 'Insert row above' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: 'Delete row' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    // Food's row is gone; Travel shifted up into its place and focus
    // landed on the cell below the deleted one, now at B3.
    expect(screen.queryByLabelText('Food, A3')).not.toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute('aria-label', '900, B3');
    expect(await screen.findByText('Deleted row 3.')).toBeInTheDocument();
    // The Travel header row shifted up with its content, the deleted
    // row's dropdown went with it, and the one below shifted up.
    await waitFor(() =>
      expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
        Budget: {
          rows: [0, 2],
          row: 0,
          columns: [0],
          column: 0,
          dropdowns: {
            '1:1': { options: ['Open'], defaultValue: 'Select' },
            '2:2': { options: ['Kent'], defaultValue: 'Select' },
          },
        },
      }),
    );
    // Undo restores the data, the assignments, and the selection.
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(document.activeElement).toHaveAttribute('aria-label', '300, B3, has dropdown');
    expect(screen.getByLabelText('Travel, A4')).toBeInTheDocument();
    await waitFor(() =>
      expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
        Budget: {
          rows: [0, 3],
          row: 0,
          columns: [0],
          column: 0,
          dropdowns: {
            '1:1': { options: ['Open'], defaultValue: 'Select' },
            '2:1': { options: ['Done'], defaultValue: 'Select' },
            '3:2': { options: ['Kent'], defaultValue: 'Select' },
          },
        },
      }),
    );
    // Redo reapplies the delete and lands below again.
    fireEvent.keyDown(document.activeElement!, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(screen.queryByLabelText('Food, A3')).not.toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute('aria-label', '900, B3');
    // The delete marked the workbook dirty, and saving writes the
    // shifted rows and dropdown definitions.
    const saveButton = screen.getByRole('button', { name: 'Save spreadsheet (Ctrl+S)' });
    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);
    await waitFor(() => expect(window.a11yNotebook!.vault.saveSpreadsheet).toHaveBeenCalled());
    const saved = (window.a11yNotebook!.vault.saveSpreadsheet as ReturnType<typeof vi.fn>).mock
      .calls[0][1] as SpreadsheetWorkbook;
    expect(saved.sheets[0].rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ['Item', 'Cost', 'Note'],
      ['Rent', '1200', 'x'],
      ['Travel', '900', 'z'],
    ]);
    expect(Object.keys(saved.sheets[0].dropdowns ?? {}).sort()).toEqual(['1:1', '2:2']);
  });

  it('deletes a column, lands right, and undoes and redoes', async () => {
    stubSheetVault();
    renderSheet();
    const menu = openSheetMenu(await screen.findByLabelText('1200, B2'));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete column' }));
    expect(screen.queryByLabelText('Cost, B1')).not.toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute('aria-label', 'x, B2');
    expect(await screen.findByText('Deleted column B.')).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(document.activeElement).toHaveAttribute('aria-label', '1200, B2');
    fireEvent.keyDown(document.activeElement!, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(document.activeElement).toHaveAttribute('aria-label', 'x, B2');
  });

  it('lands above at the last row and left at the last column', async () => {
    stubSheetVault();
    renderSheet();
    let menu = openSheetMenu(await screen.findByLabelText('Travel, A4'));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete row' }));
    expect(document.activeElement).toHaveAttribute('aria-label', 'Food, A3');
    expect(await screen.findByText('Deleted row 4.')).toBeInTheDocument();
    menu = openSheetMenu(screen.getByLabelText('y, C3'));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete column' }));
    expect(document.activeElement).toHaveAttribute('aria-label', '300, B3');
    expect(await screen.findByText('Deleted column C.')).toBeInTheDocument();
  });

  it('names a deleted header row and header column in the confirmation', async () => {
    stubSheetVault();
    renderSheet();
    let menu = openSheetMenu(await screen.findByLabelText('Cost, B1'));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete row' }));
    expect(document.activeElement).toHaveAttribute('aria-label', '1200, B1');
    expect(await screen.findByText('Deleted row 1, which was a header row.')).toBeInTheDocument();
    // Rent is the header row now; column A is still the header column.
    menu = openSheetMenu(screen.getByLabelText('Rent, A1'));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete column' }));
    expect(document.activeElement).toHaveAttribute('aria-label', '1200, A1');
    expect(await screen.findByText('Deleted column A, which was a header column.')).toBeInTheDocument();
  });

  it('refuses to delete the only row or the only column, and changes nothing', async () => {
    const oneRow: SpreadsheetWorkbook = {
      ...budgetWorkbook,
      sheets: [{ name: 'Budget', rows: [[{ text: 'Item' }, { text: 'Cost' }]], mergedCells: [], columnWidths: [] }],
    };
    stubSheetVault({}, oneRow);
    const first = renderSheet();
    let menu = openSheetMenu(await screen.findByLabelText('Cost, B1'));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete row' }));
    expect(document.activeElement).toHaveAttribute('aria-label', 'Cost, B1');
    expect(await screen.findByText('Cannot delete the only row in the sheet.')).toBeInTheDocument();
    expect(screen.getByLabelText('Item, A1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save spreadsheet (Ctrl+S)' })).toBeDisabled();
    first.unmount();

    const oneColumn: SpreadsheetWorkbook = {
      ...budgetWorkbook,
      sheets: [
        {
          name: 'Budget',
          rows: [[{ text: 'Item' }], [{ text: 'Rent' }]],
          mergedCells: [],
          columnWidths: [],
        },
      ],
    };
    stubSheetVault({}, oneColumn);
    renderSheet();
    menu = openSheetMenu(await screen.findByLabelText('Rent, A2'));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete column' }));
    expect(document.activeElement).toHaveAttribute('aria-label', 'Rent, A2');
    expect(await screen.findByText('Cannot delete the only column in the sheet.')).toBeInTheDocument();
    expect(screen.getByLabelText('Item, A1')).toBeInTheDocument();
  });
});

const GRID: GridData = {
  columns: ['Name', 'Count', 'City'],
  rows: [
    ['Beta', '2', 'York'],
    ['Alpha', '1', 'Bath'],
    ['Gamma', '3', 'Kent'],
  ],
};

function GridHarness({
  initial,
  path,
  onSave,
  readOnly,
}: {
  initial: GridData;
  path?: string;
  onSave?: (source: string, format: 'csv' | 'markdown') => void;
  readOnly?: boolean;
}) {
  const [value, setValue] = useState<GridData>(initial);
  return (
    <GridEditor
      headerSpeech="standard"
      value={value}
      onChange={setValue}
      path={path}
      onSave={onSave}
      readOnly={readOnly}
    />
  );
}

function gridMatrix(container: HTMLElement): string[][] {
  return Array.from(container.querySelectorAll('table tr')).map((row) =>
    Array.from(row.querySelectorAll('td, th')).map((cell) => cell.textContent?.replace('Sort', '').trim() ?? ''),
  );
}

function openGridMenu(cell: HTMLElement) {
  act(() => cell.focus());
  fireEvent.keyDown(cell, { key: 'F10', shiftKey: true });
  return screen.getByRole('menu', { name: 'Grid cell actions' });
}

describe('Cognitive Grid Delete row / Delete column context menu (1.9.44)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.a11yNotebook;
  });

  it('offers Delete row and Delete column beside the insert items', () => {
    render(<GridHarness initial={GRID} />);
    const menu = openGridMenu(screen.getByRole('gridcell', { name: '1' }));
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(names.slice(-4)).toEqual(['Insert row above', 'Insert column to the left', 'Delete row', 'Delete column']);
  });

  it('deletes a row by keyboard, lands below, undoes and redoes, and saves the shifted grid', async () => {
    const save = vi.fn();
    const { container } = render(<GridHarness initial={GRID} onSave={save} />);
    const menu = openGridMenu(screen.getByRole('gridcell', { name: '1' }));
    // Keyboard only: End reaches the last item, ArrowUp steps to
    // Delete row, Enter activates it.
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: 'Delete column' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: 'Delete row' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(gridMatrix(container)).toEqual([
      ['Name', 'Count', 'City'],
      ['Beta', '2', 'York'],
      ['Gamma', '3', 'Kent'],
    ]);
    // Focus landed on the cell below the deleted one, Gamma's Count.
    expect(document.activeElement).toHaveAttribute('data-row', '2');
    expect(document.activeElement).toHaveAttribute('data-column', '1');
    expect(document.activeElement).toHaveTextContent('3');
    expect(await screen.findByText('Deleted row 3.')).toBeInTheDocument();
    // Undo restores the grid and the selection; redo reapplies.
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(gridMatrix(container)).toEqual([
      ['Name', 'Count', 'City'],
      ['Beta', '2', 'York'],
      ['Alpha', '1', 'Bath'],
      ['Gamma', '3', 'Kent'],
    ]);
    expect(document.activeElement).toHaveTextContent('1');
    fireEvent.keyDown(document.activeElement!, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(document.activeElement).toHaveTextContent('3');
    // The shifted grid is what saves.
    fireEvent.click(screen.getByRole('button', { name: 'Save grid' }));
    expect(save).toHaveBeenLastCalledWith('Name,Count,City\r\nBeta,2,York\r\nGamma,3,Kent\r\n', 'csv');
  });

  it('deletes a column by number, lands right, and undoes', async () => {
    const { container } = render(<GridHarness initial={GRID} />);
    const menu = openGridMenu(screen.getByRole('columnheader', { name: 'Column 2: Count' }));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete column' }));
    expect(gridMatrix(container)).toEqual([
      ['Name', 'City'],
      ['Beta', 'York'],
      ['Alpha', 'Bath'],
      ['Gamma', 'Kent'],
    ]);
    expect(document.activeElement).toHaveAttribute('data-row', '0');
    expect(document.activeElement).toHaveAttribute('data-column', '1');
    expect(await screen.findByText('Deleted column 2.')).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(gridMatrix(container)[0]).toEqual(['Name', 'Count', 'City']);
    expect(document.activeElement).toHaveAttribute('data-column', '1');
  });

  it('lands above at the last row and left at the last column', async () => {
    render(<GridHarness initial={GRID} />);
    let menu = openGridMenu(screen.getByRole('gridcell', { name: 'Kent' }));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete row' }));
    expect(document.activeElement).toHaveTextContent('Bath');
    expect(document.activeElement).toHaveAttribute('data-row', '2');
    expect(await screen.findByText('Deleted row 4.')).toBeInTheDocument();
    menu = openGridMenu(screen.getByRole('gridcell', { name: 'York' }));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete column' }));
    expect(document.activeElement).toHaveTextContent('2');
    expect(document.activeElement).toHaveAttribute('data-column', '1');
    expect(await screen.findByText('Deleted column 3.')).toBeInTheDocument();
  });

  it('shifts sidecar headers and dropdowns on delete, names a deleted header row, and undo restores them', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    vi.stubGlobal('a11yNotebook', {
      vault: {
        getSpreadsheetHeaders: vi.fn(async () => ({
          Budget: {
            rows: [0, 2],
            columns: [0],
            dropdowns: {
              '1:1': { options: ['Open'], defaultValue: 'Select' },
              '2:1': { options: ['Done'], defaultValue: 'Select' },
              '3:2': { options: ['Kent'], defaultValue: 'Select' },
            },
          },
        })),
        saveSpreadsheetHeaders,
      },
    });
    render(<GridHarness initial={GRID} path="Data/Budget.csv" />);
    await screen.findByRole('columnheader', { name: 'Alpha' });
    // Alpha's row is an assigned header row; deleting it removes
    // that entry, its dropdown goes with it, and Gamma's dropdown
    // shifts up.
    const menu = openGridMenu(screen.getByRole('columnheader', { name: '1' }));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete row' }));
    expect(await screen.findByText('Deleted row 3, which was a header row.')).toBeInTheDocument();
    await waitFor(() =>
      expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Data/Budget.csv', {
        Budget: {
          rows: [0],
          row: 0,
          columns: [0],
          column: 0,
          dropdowns: {
            '1:1': { options: ['Open'], defaultValue: 'Select' },
            '2:2': { options: ['Kent'], defaultValue: 'Select' },
          },
        },
      }),
    );
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    await screen.findByRole('columnheader', { name: 'Alpha' });
    await waitFor(() =>
      expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Data/Budget.csv', {
        Budget: {
          rows: [0, 2],
          row: 0,
          columns: [0],
          column: 0,
          dropdowns: {
            '1:1': { options: ['Open'], defaultValue: 'Select' },
            '2:1': { options: ['Done'], defaultValue: 'Select' },
            '3:2': { options: ['Kent'], defaultValue: 'Select' },
          },
        },
      }),
    );
  });

  it('refuses to delete row 1, the structural columns row, and changes nothing', async () => {
    const { container } = render(<GridHarness initial={GRID} />);
    const header = screen.getByRole('columnheader', { name: 'Column 1: Name' });
    const menu = openGridMenu(header);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete row' }));
    expect(gridMatrix(container)).toEqual([
      ['Name', 'Count', 'City'],
      ['Beta', '2', 'York'],
      ['Alpha', '1', 'Bath'],
      ['Gamma', '3', 'Kent'],
    ]);
    expect(document.activeElement).toBe(header);
    expect(await screen.findByText('Row 1 holds the column headers and cannot be deleted.')).toBeInTheDocument();
  });

  it('refuses to delete the only column, and read-only delete items do nothing', async () => {
    const change = vi.fn();
    const { rerender } = render(<GridEditor value={{ columns: ['Only'], rows: [['Alpha']] }} onChange={change} />);
    let menu = openGridMenu(screen.getByRole('gridcell', { name: 'Alpha, row 1, column 1' }));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete column' }));
    expect(change).not.toHaveBeenCalled();
    expect(await screen.findByText('Cannot delete the only column in the grid.')).toBeInTheDocument();

    rerender(<GridEditor value={GRID} onChange={change} readOnly />);
    menu = openGridMenu(screen.getByRole('gridcell', { name: '1, row 2, column 2' }));
    const deleteRow = within(menu).getByRole('menuitem', { name: 'Delete row' });
    expect(deleteRow).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(deleteRow);
    expect(change).not.toHaveBeenCalled();
    expect(screen.getByRole('gridcell', { name: 'Alpha, row 2, column 1' })).toBeInTheDocument();
  });
});
