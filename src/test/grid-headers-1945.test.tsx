import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import GridEditor from '../renderer/features/assets/GridEditor';
import type { GridData } from '../shared/assets';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';
import {
  buildHeaderContext,
  computedHeadersForCell,
  conciseCellLabel,
  resolveHeaderSets,
  type HeaderSpeechMode,
} from '../shared/spreadsheet-grid';

// 1.9.45 Area A, from Tristen's January 1, 2027 retest of 1.9.44:
// - Cognitive Grid column and row headers were not spoken. Column A
//   is now the automatic Grid header column (her decision), so no
//   Alt+Shift+R assignment is needed first; Alt+Shift+R still
//   removes column A or adds another column. Every Grid test here
//   starts with no assignment at all — the 1.9.44 tests pre-assigned
//   the header column and masked the failure.
// - Blank trailing-row cells spoke only "empty, A4" with the
//   coordinate stuck. A trailing blank row now keeps its column
//   headers ("Cost, empty, B4"); a blank separator row with another
//   table below it still has no headers.
// - Grid Delete did not say a header row/column was deleted. With
//   column A automatic, deleting it carries the suffix; row 1 stays
//   undeletable, and an assigned header row carries it too.

function activeLabel(): string | null {
  return document.activeElement?.getAttribute('aria-label') ?? null;
}

function press(key: string, init: KeyboardEventInit = {}) {
  fireEvent.keyDown(document.activeElement!, { key, ...init });
}

function describedText(cell: HTMLElement): string {
  return (cell.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? `missing:${id}`)
    .join(', ');
}

const GRID: GridData = {
  columns: ['Name', 'Count', 'City'],
  rows: [
    ['Beta', '2', 'York'],
    ['Alpha', '1', 'Bath'],
    ['Gamma', '3', 'Kent'],
    ['Delta', '4', 'Hull'],
  ],
};

function GridHarness({
  initial = GRID,
  headerSpeech,
  announce,
}: {
  initial?: GridData;
  headerSpeech?: HeaderSpeechMode;
  announce?: (message: string) => void;
}) {
  const [value, setValue] = useState<GridData>(initial);
  return (
    <GridEditor value={value} onChange={setValue} announce={announce} format="markdown" headerSpeech={headerSpeech} />
  );
}

function openMenu(cell: HTMLElement) {
  act(() => cell.focus());
  fireEvent.keyDown(cell, { key: 'F10', shiftKey: true });
  return screen.getByRole('menu', { name: 'Grid cell actions' });
}

describe('automatic Grid header column (model)', () => {
  const rows = [
    [{ text: 'Name' }, { text: 'Count' }, { text: 'City' }],
    [{ text: 'Beta' }, { text: '2' }, { text: 'York' }],
    [{ text: 'Alpha' }, { text: '1' }, { text: 'Bath' }],
  ];

  it('resolves row 1 and column A with no assignment, and honors explicit overrides', () => {
    expect(resolveHeaderSets(rows, {}, 'grid')).toEqual({ headerRows: [0], headerColumns: [0] });
    // Alt+Shift+R removing column A persists as explicit none.
    expect(resolveHeaderSets(rows, { columns: [] }, 'grid')).toEqual({ headerRows: [0], headerColumns: [] });
    // An explicit header column replaces the automatic one.
    expect(resolveHeaderSets(rows, { columns: [1] }, 'grid')).toEqual({ headerRows: [0], headerColumns: [1] });
    expect(resolveHeaderSets(rows, { columns: [0, 2] }, 'grid')).toEqual({ headerRows: [0], headerColumns: [0, 2] });
  });

  it('concise labels need no assignment: City is column 3, Delta heads row 4', () => {
    const context = buildHeaderContext(rows, {}, 'grid');
    const getText = (row: number, column: number) => rows[row]?.[column]?.text ?? '';
    // Across Alpha's row into Bath.
    expect(conciseCellLabel(context, 2, 2, getText, { surface: 'grid', previous: { row: 2, column: 1 } })).toBe(
      'City, Bath, column 3',
    );
    // Down the Count column into Alpha's row.
    expect(conciseCellLabel(context, 2, 1, getText, { surface: 'grid', previous: { row: 1, column: 1 } })).toBe(
      'Alpha, 1, row 2',
    );
  });
});

describe('trailing blank row versus blank separator (model)', () => {
  const budget = [
    [{ text: 'Item' }, { text: 'Cost' }, { text: 'Note' }],
    [{ text: 'Rent' }, { text: '1200' }, { text: 'x' }],
    [{ text: 'Food' }, { text: '300' }, { text: 'y' }],
    [{ text: '' }, { text: '' }, { text: '' }],
  ];
  const getText = (rows: { text: string }[][]) => (row: number, column: number) => rows[row]?.[column]?.text ?? '';

  it('a trailing blank row keeps its column headers, coordinate correct per cell', () => {
    const context = buildHeaderContext(budget, {});
    expect(context.isTrailingBlankRow(3)).toBe(true);
    expect(computedHeadersForCell(context, 3, 1)).toEqual({ columnHeader: { row: 0, column: 1 } });
    // Across the blank row: each column header, then empty, then
    // that cell's own coordinate.
    expect(
      conciseCellLabel(context, 3, 0, getText(budget), { surface: 'spreadsheet', previous: { row: 2, column: 0 } }),
    ).toBe('Item, empty, A4');
    expect(
      conciseCellLabel(context, 3, 1, getText(budget), { surface: 'spreadsheet', previous: { row: 3, column: 0 } }),
    ).toBe('Cost, empty, B4');
    expect(
      conciseCellLabel(context, 3, 2, getText(budget), { surface: 'spreadsheet', previous: { row: 3, column: 1 } }),
    ).toBe('Note, empty, C4');
    // Down into the blank row speaks the column header too, since
    // the row has no row header of its own.
    expect(
      conciseCellLabel(context, 3, 1, getText(budget), { surface: 'spreadsheet', previous: { row: 2, column: 1 } }),
    ).toBe('Cost, empty, B4');
    // Further trailing rows past the model's end keep them as well.
    expect(
      conciseCellLabel(context, 5, 1, getText(budget), { surface: 'spreadsheet', previous: { row: 4, column: 1 } }),
    ).toBe('Cost, empty, B6');
  });

  it('a blank separator row with a table below it still has no headers', () => {
    const twoTables = [
      ...budget,
      [{ text: 'Month' }, { text: 'Total' }, { text: '' }],
      [{ text: 'January' }, { text: '1500' }, { text: '' }],
    ];
    const context = buildHeaderContext(twoTables, { rows: [0, 4], columns: [0] });
    expect(context.isTrailingBlankRow(3)).toBe(false);
    expect(computedHeadersForCell(context, 3, 1)).toEqual({});
    expect(
      conciseCellLabel(context, 3, 1, getText(twoTables), { surface: 'spreadsheet', previous: { row: 2, column: 1 } }),
    ).toBe('empty, B4');
    expect(
      conciseCellLabel(context, 3, 2, getText(twoTables), { surface: 'spreadsheet', previous: { row: 3, column: 1 } }),
    ).toBe('empty, C4');
  });
});

describe('concise Grid headers with no assignment', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.a11yNotebook;
  });

  it('speaks column and row headers across, down, on Enter, and on a fresh arrival', () => {
    render(<GridHarness />);
    const name = screen.getByLabelText('Name, column 1');
    act(() => name.focus());
    press('ArrowDown');
    expect(activeLabel()).toBe('Beta, row 1');
    press('ArrowRight');
    expect(activeLabel()).toBe('Count, 2, column 2');
    press('ArrowDown');
    expect(activeLabel()).toBe('Alpha, 1, row 2');
    // City is the third column of Name/Count/City.
    press('ArrowRight');
    expect(activeLabel()).toBe('City, Bath, column 3');
    press('ArrowDown');
    expect(activeLabel()).toBe('Gamma, Kent, row 3');
    press('ArrowLeft');
    expect(activeLabel()).toBe('Count, 3, column 2');
    press('ArrowDown');
    expect(activeLabel()).toBe('Delta, 4, row 4');
    // Enter lands on the next row's header cell itself.
    press('ArrowUp');
    press('Enter');
    expect(activeLabel()).toBe('Delta, row 4');
    // Fresh arrival: row header, value, row and column.
    fireEvent.click(screen.getByRole('gridcell', { name: 'Bath, row 2, column 3' }));
    expect(activeLabel()).toBe('Alpha, Bath, row 2, column 3');
  });

  it('every data cell carries a static label before it takes focus', () => {
    render(<GridHarness />);
    for (const label of [
      'Beta, row 1, column 1',
      '2, row 1, column 2',
      'York, row 1, column 3',
      'Delta, row 4, column 1',
      'Hull, row 4, column 3',
    ]) {
      expect(screen.getByRole('gridcell', { name: label })).toHaveAttribute('aria-label', label);
    }
  });

  it('a blank trailing row in a grid keeps its column headers', () => {
    render(<GridHarness initial={{ ...GRID, rows: [...GRID.rows, ['', '', '']] }} />);
    fireEvent.click(screen.getByRole('gridcell', { name: 'Hull, row 4, column 3' }));
    press('ArrowDown');
    expect(activeLabel()).toBe('City, empty, row 5');
    press('ArrowLeft');
    expect(activeLabel()).toBe('Count, empty, column 2');
    press('ArrowLeft');
    expect(activeLabel()).toBe('Name, empty, column 1');
    press('ArrowRight');
    expect(activeLabel()).toBe('Count, empty, column 2');
  });

  it('Alt+Shift+R removes column A, and again on column B adds it alongside nothing', async () => {
    render(<GridHarness />);
    const beta = screen.getByRole('gridcell', { name: 'Beta, row 1, column 1' });
    act(() => beta.focus());
    press('R', { code: 'KeyR', altKey: true, shiftKey: true });
    expect(
      await screen.findByText('Column A is no longer a header column. There are no header columns.'),
    ).toBeInTheDocument();
    // Down the Count column speaks no row header now: there is none.
    fireEvent.click(screen.getByRole('gridcell', { name: '2, row 1, column 2' }));
    press('ArrowDown');
    expect(activeLabel()).toBe('1, row 2');
    // Assigning column B makes it the only header column.
    press('R', { code: 'KeyR', altKey: true, shiftKey: true });
    expect(await screen.findByText('Column B is now the header column.')).toBeInTheDocument();
  });

  it('Space on a column A cell sorts by that row with no assignment', async () => {
    const announce = vi.fn();
    render(<GridHarness announce={announce} />);
    const beta = screen.getByRole('gridcell', { name: 'Beta, row 1, column 1' });
    act(() => beta.focus());
    press(' ');
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Sorted by row 2, Beta, ascending.'));
    // Columns reorder by the Beta row (Beta, 2, York): Count, Name, City.
    expect(screen.getByLabelText('Column 1: Count')).toBeInTheDocument();
    expect(screen.getByLabelText('Column 2: Name')).toBeInTheDocument();
  });
});

describe('standard Grid headers with no assignment', () => {
  it('column A cells are rowheaders and data describes both headers', () => {
    render(<GridHarness headerSpeech="standard" />);
    expect(screen.getByRole('rowheader', { name: 'Beta' })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'Delta' })).toBeInTheDocument();
    expect(describedText(screen.getByRole('gridcell', { name: 'Bath' }))).toBe(
      'Column header: City, Row header: Alpha',
    );
    // The corner heads both axes; Count's perpendicular header is Name.
    expect(describedText(screen.getByRole('columnheader', { name: 'Column 1: Name' }))).toContain('Column header');
    expect(describedText(screen.getByRole('columnheader', { name: 'Column 2: Count' }))).toContain('Row header: Name');
  });

  it('a blank trailing row describes its column header on a down move too', () => {
    render(<GridHarness headerSpeech="standard" initial={{ ...GRID, rows: [...GRID.rows, ['', '', '']] }} />);
    const bath = screen.getByRole('gridcell', { name: 'Bath' });
    act(() => bath.focus());
    press('ArrowDown');
    press('ArrowDown');
    press('ArrowDown');
    // Landed in the blank trailing row under City.
    expect(document.activeElement).toHaveAttribute('data-row', '5');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header: City');
  });
});

describe('Grid Delete header suffix', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.a11yNotebook;
  });

  it('deleting column A says it was a header column; the new column A becomes automatic', async () => {
    const { container } = render(<GridHarness headerSpeech="standard" />);
    const menu = openMenu(screen.getByRole('rowheader', { name: 'Beta' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete column' }));
    expect(await screen.findByText('Deleted column 1, which was a header column.')).toBeInTheDocument();
    expect(menu).not.toBeInTheDocument();
    // Count is column A now and its cells are the row headers.
    expect(screen.getByRole('rowheader', { name: '2' })).toBeInTheDocument();
    expect(container.querySelector('[data-row="0"][data-column="0"]')).toHaveTextContent('Count');
  });

  it('deleting a non-header column carries no suffix', async () => {
    render(<GridHarness headerSpeech="standard" />);
    openMenu(screen.getByRole('columnheader', { name: 'Column 2: Count' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete column' }));
    expect(await screen.findByText('Deleted column 2.')).toBeInTheDocument();
  });

  it('row 1 cannot be deleted; an assigned header row below it carries the suffix', async () => {
    render(<GridHarness headerSpeech="standard" />);
    let menu = openMenu(screen.getByRole('columnheader', { name: 'Column 1: Name' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete row' }));
    expect(await screen.findByText('Row 1 holds the column headers and cannot be deleted.')).toBeInTheDocument();
    expect(menu).not.toBeInTheDocument();
    // Assign Alpha's row as a header row, then delete it.
    const alpha = screen.getByRole('rowheader', { name: 'Alpha' });
    act(() => alpha.focus());
    press('C', { code: 'KeyC', altKey: true, shiftKey: true });
    expect(await screen.findByText('Row 3 is now a header row. Header rows are rows 1 and 3.')).toBeInTheDocument();
    menu = openMenu(screen.getByRole('columnheader', { name: 'Alpha' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete row' }));
    expect(await screen.findByText('Deleted row 3, which was a header row.')).toBeInTheDocument();
    expect(menu).not.toBeInTheDocument();
  });

  it('inserting left of column A keeps the header column with its content', async () => {
    render(<GridHarness headerSpeech="standard" />);
    const menu = openMenu(screen.getByRole('rowheader', { name: 'Beta' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert column to the left' }));
    expect(await screen.findByText('Inserted column to the left')).toBeInTheDocument();
    expect(menu).not.toBeInTheDocument();
    // Beta moved to column B and is still the row header; the new
    // empty column A is not a header column.
    const beta = screen.getByRole('rowheader', { name: 'Beta' });
    expect(beta).toHaveAttribute('data-column', '1');
    expect(document.activeElement).toBe(beta);
    // Undo restores column A as the automatic header column.
    press('z', { ctrlKey: true });
    expect(screen.getByRole('rowheader', { name: 'Beta' })).toHaveAttribute('data-column', '0');
  });
});

const budgetWorkbook: SpreadsheetWorkbook = {
  sourceFormat: 'xlsx',
  sheets: [
    {
      name: 'Budget',
      rows: [
        [{ text: 'Item' }, { text: 'Cost' }, { text: 'Note' }],
        [{ text: 'Rent' }, { text: '1200' }, { text: 'x' }],
        [{ text: 'Food' }, { text: '300' }, { text: 'y' }],
        [{ text: '' }, { text: '' }, { text: '' }],
      ],
      mergedCells: [],
      columnWidths: [],
    },
  ],
  unsupportedFeatures: [],
  truncated: false,
};

function renderSheet(headerSpeech?: HeaderSpeechMode) {
  vi.stubGlobal('a11yNotebook', {
    vault: {
      readSpreadsheet: vi.fn(async () => structuredClone(budgetWorkbook)),
      saveSpreadsheet: vi.fn(async () => undefined),
      saveSpreadsheetAsXlsx: vi.fn(async () => 'Budget.xlsx'),
    },
  });
  return render(
    <AttachmentView
      preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
      alt=""
      onSaveAlt={vi.fn()}
      onExternal={vi.fn()}
      announce={vi.fn()}
      headerSpeech={headerSpeech}
      onSpreadsheetFileCreated={vi.fn()}
    />,
  );
}

describe('spreadsheet blank trailing row', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('concise: across and down the blank row, each cell speaks its own header and coordinate', async () => {
    renderSheet();
    const food = await screen.findByLabelText('Food, A3');
    fireEvent.click(food);
    press('ArrowDown');
    expect(activeLabel()).toBe('Item, empty, A4');
    press('ArrowRight');
    expect(activeLabel()).toBe('Cost, empty, B4');
    press('ArrowRight');
    expect(activeLabel()).toBe('Note, empty, C4');
    // Back up and down into the blank row under Cost.
    press('ArrowUp');
    expect(activeLabel()).toBe('Food, y, C3');
    press('ArrowLeft');
    press('ArrowDown');
    expect(activeLabel()).toBe('Cost, empty, B4');
  });

  it('standard: the blank trailing row describes its column header', async () => {
    renderSheet('standard');
    const b3 = await screen.findByLabelText('300, B3');
    fireEvent.click(b3);
    press('ArrowDown');
    expect(activeLabel()).toBe('empty, B4');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header: Cost');
    press('ArrowRight');
    expect(activeLabel()).toBe('empty, C4');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header: Note');
  });
});
