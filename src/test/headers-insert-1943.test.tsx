import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import GridEditor from '../renderer/features/assets/GridEditor';
import type { GridData } from '../shared/assets';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';

// 1.9.43: universal describedby header speech with changed-only
// filtering (the December 29, 2026 retest: column headers still not
// spoken through native scope in single-table sheets, while the
// multi-table describedby path passed), empty headers spoken by
// coordinate, and the Cognitive Grid insert-column regression
// contract. Speech itself is Tristen's screen-reader retest; these
// tests pin the DOM description present at the moment focus lands,
// which is what the screen reader reads. Since 1.9.44 this
// describedby contract is the standard header-speech setting, so
// the harnesses below select it explicitly; the concise default
// is pinned in header-speech-1944.test.tsx.

function describedText(cell: HTMLElement): string {
  return (cell.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? `missing:${id}`)
    .join(', ');
}

const budgetWorkbook: SpreadsheetWorkbook = {
  sourceFormat: 'xlsx',
  sheets: [
    {
      name: 'Budget',
      rows: [
        [{ text: 'Item' }, { text: 'Cost' }, { text: 'Note' }],
        [{ text: 'Rent' }, { text: '1200' }, { text: 'x' }],
        [{ text: 'Food' }, { text: '300' }, { text: 'y' }],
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
      onSpreadsheetFileCreated={vi.fn()}
      headerSpeech="standard"
    />,
  );
}

describe('single-table spreadsheet describedby headers (1.9.43)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('describes every data cell with both headers, with no scope and no headers attribute', async () => {
    stubSheetVault();
    renderSheet();
    const grid = await screen.findByRole('grid', { name: 'Budget — 3 rows' });
    expect(grid.querySelectorAll('th[scope]')).toHaveLength(0);
    expect(grid.querySelectorAll('[headers]')).toHaveLength(0);
    expect(describedText(screen.getByLabelText('1200, B2'))).toBe('Column header: Cost, Row header: Rent');
    expect(describedText(screen.getByLabelText('x, C2'))).toBe('Column header: Note, Row header: Rent');
    expect(describedText(screen.getByLabelText('300, B3'))).toBe('Column header: Cost, Row header: Food');
    expect(describedText(screen.getByLabelText('y, C3'))).toBe('Column header: Note, Row header: Food');
    // Header cells: flag plus perpendicular header only.
    expect(describedText(screen.getByLabelText('Cost, B1'))).toBe('Column header, Row header: Item');
    expect(describedText(screen.getByLabelText('Rent, A2'))).toBe('Row header, Column header: Item');
    expect(describedText(screen.getByLabelText('Item, A1'))).toBe('Column header, Row header');
  });

  it('speaks only the changed header on a move, already in the DOM when focus lands', async () => {
    stubSheetVault();
    renderSheet();
    const a1 = await screen.findByLabelText('Item, A1');
    // Record the description at the moment each focusin fires: if
    // the baseline were updated after focus moved, these would read
    // both headers (or a stale subset) instead of the changed one.
    const landed: string[] = [];
    const listener = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      if (target.dataset?.row !== undefined) {
        landed.push(`${target.getAttribute('aria-label')} :: ${describedText(target)}`);
      }
    };
    document.addEventListener('focusin', listener, true);
    try {
      act(() => a1.focus());
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
      expect(document.activeElement).toHaveAttribute('aria-label', 'Cost, B1');
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
      expect(document.activeElement).toHaveAttribute('aria-label', '1200, B2');
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
      expect(document.activeElement).toHaveAttribute('aria-label', 'x, C2');
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
      expect(document.activeElement).toHaveAttribute('aria-label', 'y, C3');
      // Diagonal through Enter: first column of the next row.
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
      fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
      expect(document.activeElement).toHaveAttribute('aria-label', 'Food, A3');
    } finally {
      document.removeEventListener('focusin', listener, true);
    }
    // A1 already had focus from opening, so no focusin fires for it.
    expect(landed).toEqual([
      'Cost, B1 :: Column header',
      '1200, B2 :: Row header: Rent',
      'x, C2 :: Column header: Note',
      'y, C3 :: Row header: Food',
      'x, C2 :: Row header: Rent',
      'Food, A3 :: Row header, Column header: Item',
    ]);
  });

  it('describes both headers on a click, on Ctrl+End, and on re-entering the grid', async () => {
    stubSheetVault();
    renderSheet();
    await screen.findByLabelText('Item, A1');
    const c3 = screen.getByLabelText('y, C3');
    fireEvent.click(c3);
    expect(document.activeElement).toBe(c3);
    expect(describedText(c3)).toBe('Column header: Note, Row header: Food');
    // Ctrl+Home is a jump: both axes describe (the corner's flags).
    fireEvent.keyDown(c3, { key: 'Home', ctrlKey: true });
    expect(document.activeElement).toHaveAttribute('aria-label', 'Item, A1');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header, Row header');
    // Ctrl+End lands on the last cell with both headers.
    fireEvent.keyDown(document.activeElement!, { key: 'End', ctrlKey: true });
    expect(document.activeElement).toHaveAttribute('aria-label', 'y, C3');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header: Note, Row header: Food');
    // Leaving the grid and coming back is a first focus: both
    // headers again, not the changed-only subset from before.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header: Cost');
    const active = document.activeElement as HTMLElement;
    act(() => screen.getByRole('button', { name: 'Add row' }).focus());
    act(() => active.focus());
    expect(describedText(active)).toBe('Column header: Cost, Row header: Food');
  });

  it('speaks an empty header by its coordinate', async () => {
    const book: SpreadsheetWorkbook = {
      sourceFormat: 'xlsx',
      sheets: [
        {
          name: 'Budget',
          rows: [
            [{ text: 'Item' }, { text: '' }],
            [{ text: 'Rent' }, { text: '1200' }],
          ],
          mergedCells: [],
          columnWidths: [],
        },
      ],
      unsupportedFeatures: [],
      truncated: false,
    };
    stubSheetVault({}, book);
    renderSheet();
    const b2 = await screen.findByLabelText('1200, B2');
    expect(describedText(b2)).toBe('Column header: B1, Row header: Rent');
    fireEvent.click(screen.getByLabelText('Rent, A2'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toHaveAttribute('aria-label', '1200, B2');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header: B1');
  });

  it('keeps dropdown text after the headers, changed-only included', async () => {
    stubSheetVault({
      getSpreadsheetHeaders: vi.fn(async () => ({
        Budget: { dropdowns: { '1:1': { options: ['Open', 'Done'], defaultValue: 'Select' } } },
      })),
    });
    renderSheet();
    const b2 = await screen.findByLabelText('1200, B2, has dropdown');
    fireEvent.click(b2);
    expect(describedText(b2)).toBe(
      'Column header: Cost, Row header: Rent, Has a dropdown. Press Alt+Down Arrow to choose a value.',
    );
    fireEvent.click(screen.getByLabelText('Rent, A2'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toHaveAttribute('aria-label', '1200, B2, has dropdown');
    expect(describedText(document.activeElement as HTMLElement)).toBe(
      'Column header: Cost, Has a dropdown. Press Alt+Down Arrow to choose a value.',
    );
  });

  it('the editor input inherits the cell description', async () => {
    stubSheetVault();
    renderSheet();
    const b2 = await screen.findByLabelText('1200, B2');
    fireEvent.click(b2);
    fireEvent.keyDown(b2, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: '1200, B2' });
    expect(describedText(editor)).toBe('Column header: Cost, Row header: Rent');
  });

  it('inserting a blank column withholds the row header across it and speaks coordinates', async () => {
    stubSheetVault();
    renderSheet();
    const b2 = await screen.findByLabelText('1200, B2');
    fireEvent.click(b2);
    fireEvent.keyDown(b2, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Spreadsheet cell actions' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Insert column to the left' }));
    // Focus followed the content to C2. The blank column B is a
    // separator: the row header association is withheld across it
    // and the row coordinate speaks instead.
    const c2 = await screen.findByLabelText('1200, C2');
    expect(document.activeElement).toBe(c2);
    expect(describedText(c2)).toBe('Column header: Cost, Row 2');
    // Arrowing into the blank separator column speaks its letter.
    fireEvent.keyDown(c2, { key: 'ArrowLeft' });
    expect(document.activeElement).toHaveAttribute('aria-label', 'empty, B2');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column B');
    // And back right, the column header speaks again.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toHaveAttribute('aria-label', '1200, C2');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header: Cost');
  });
});

function GridHarness({
  initial,
  path,
  announce,
}: {
  initial: GridData;
  path?: string;
  announce?: (message: string) => void;
}) {
  const [value, setValue] = useState<GridData>(initial);
  return (
    <GridEditor
      value={value}
      onChange={setValue}
      path={path}
      announce={announce}
      format="markdown"
      headerSpeech="standard"
    />
  );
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

function gridMatrix(container: HTMLElement): string[][] {
  const cells = Array.from(container.querySelectorAll<HTMLElement>('td[data-row], th[data-row]'));
  const rowCount = Math.max(...cells.map((cell) => Number(cell.dataset.row))) + 1;
  const columnCount = Math.max(...cells.map((cell) => Number(cell.dataset.column))) + 1;
  const matrix: string[][] = Array.from({ length: rowCount }, () => Array.from({ length: columnCount }, () => '?'));
  for (const cell of cells) {
    const text = (cell.textContent ?? '').replace('Sort', '').trim();
    // The structural header row renders an empty header as "Empty".
    matrix[Number(cell.dataset.row)][Number(cell.dataset.column)] =
      text === '\u00a0' || (cell.dataset.row === '0' && text === 'Empty') ? '' : text;
  }
  return matrix;
}

describe('single-table Cognitive Grid describedby headers (1.9.43)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.a11yNotebook;
  });

  function stubGridHeaders(overrides: Record<string, unknown> = {}) {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    vi.stubGlobal('a11yNotebook', {
      vault: {
        getSpreadsheetHeaders: vi.fn(async () => ({ Budget: { columns: [0] } })),
        saveSpreadsheetHeaders,
        ...overrides,
      },
    });
    return saveSpreadsheetHeaders;
  }

  it('describes every data cell with both headers, with no scope and no headers attribute', async () => {
    stubGridHeaders();
    const { container } = render(<GridHarness initial={GRID} path="Data/Budget.csv" />);
    // Stored header column A arrives: Beta becomes a row header.
    expect(await screen.findByRole('rowheader', { name: 'Beta' })).toBeInTheDocument();
    const grid = screen.getByRole('grid');
    expect(grid.querySelectorAll('th[scope]')).toHaveLength(0);
    expect(grid.querySelectorAll('[headers]')).toHaveLength(0);
    expect(describedText(screen.getByRole('gridcell', { name: '2' }))).toBe('Column header: Count, Row header: Beta');
    expect(describedText(screen.getByRole('gridcell', { name: 'Hull' }))).toBe(
      'Column header: City, Row header: Delta',
    );
    expect(describedText(screen.getByRole('columnheader', { name: 'Column 2: Count' }))).toBe(
      'Column header, Row header: Name',
    );
    expect(describedText(screen.getByRole('rowheader', { name: 'Beta' }))).toBe('Row header, Column header: Name');
    expect(container.querySelectorAll('th')).not.toHaveLength(0);
  });

  it('speaks only the changed header on a move, already in the DOM when focus lands', async () => {
    stubGridHeaders();
    render(<GridHarness initial={GRID} path="Data/Budget.csv" />);
    await screen.findByRole('rowheader', { name: 'Beta' });
    const landed: string[] = [];
    const listener = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      if (target.dataset?.row !== undefined) {
        landed.push(`${target.dataset.row}:${target.dataset.column} :: ${describedText(target)}`);
      }
    };
    document.addEventListener('focusin', listener, true);
    try {
      const beta = screen.getByRole('rowheader', { name: 'Beta' });
      act(() => beta.focus());
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    } finally {
      document.removeEventListener('focusin', listener, true);
    }
    expect(landed).toEqual([
      '1:0 :: Row header, Column header: Name',
      '1:1 :: Column header: Count',
      '2:1 :: Row header: Alpha',
      '2:2 :: Column header: City',
      '3:2 :: Row header: Gamma',
    ]);
  });

  it('describes both headers on a click and on Ctrl+End; the editor textarea inherits the description', async () => {
    stubGridHeaders();
    render(<GridHarness initial={GRID} path="Data/Budget.csv" />);
    await screen.findByRole('rowheader', { name: 'Beta' });
    const hull = screen.getByRole('gridcell', { name: 'Hull' });
    fireEvent.click(hull);
    expect(document.activeElement).toBe(hull);
    expect(describedText(hull)).toBe('Column header: City, Row header: Delta');
    fireEvent.keyDown(hull, { key: 'Home', ctrlKey: true });
    expect(document.activeElement).toHaveAttribute('data-row', '0');
    fireEvent.keyDown(document.activeElement!, { key: 'End', ctrlKey: true });
    expect(document.activeElement).toHaveAttribute('data-row', '4');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header: City, Row header: Delta');
    // F2: the textarea carries the same description as the cell.
    fireEvent.keyDown(document.activeElement!, { key: 'F2' });
    const editor = screen.getByRole('textbox');
    expect(describedText(editor)).toBe('Column header: City, Row header: Delta');
  });

  it('speaks an empty column header by its coordinate', async () => {
    render(
      <GridHarness
        initial={{
          columns: ['Item', ''],
          rows: [['Rent', '1200']],
        }}
      />,
    );
    const cell = screen.getByRole('gridcell', { name: '1200' });
    // Column A is the automatic header column, so both axes
    // describe — the column axis by coordinate, since B1 is empty.
    expect(describedText(cell)).toBe('Column header: B1, Row header: Rent');
    fireEvent.click(cell);
    expect(describedText(cell)).toBe('Column header: B1, Row header: Rent');
  });
});

describe('Cognitive Grid insert column regression (1.9.43)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.a11yNotebook;
  });

  it('shifts every row, the header column, and aria-colindex; undo and redo are exact', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    vi.stubGlobal('a11yNotebook', {
      vault: {
        getSpreadsheetHeaders: vi.fn(async () => ({ Budget: { columns: [0] } })),
        saveSpreadsheetHeaders,
      },
    });
    const { container } = render(<GridHarness initial={GRID} path="Data/Budget.csv" />);
    await screen.findByRole('rowheader', { name: 'Beta' });
    const before = gridMatrix(container);
    expect(before).toEqual([
      ['Name', 'Count', 'City'],
      ['Beta', '2', 'York'],
      ['Alpha', '1', 'Bath'],
      ['Gamma', '3', 'Kent'],
      ['Delta', '4', 'Hull'],
    ]);
    // Focus mid-grid, below the top rows: Gamma's Count cell.
    const gammaCount = screen.getByRole('gridcell', { name: '3' });
    act(() => gammaCount.focus());
    fireEvent.keyDown(gammaCount, { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert column to the left' }));
    expect(await screen.findByText('Inserted column to the left')).toBeInTheDocument();
    // Every row shifted, including the rows below the focused cell.
    expect(gridMatrix(container)).toEqual([
      ['Name', '', 'Count', 'City'],
      ['Beta', '', '2', 'York'],
      ['Alpha', '', '1', 'Bath'],
      ['Gamma', '', '3', 'Kent'],
      ['Delta', '', '4', 'Hull'],
    ]);
    // Positions state themselves: shifted cells carry their new
    // aria-colindex, below the focus row included.
    expect(screen.getByRole('gridcell', { name: 'Hull' })).toHaveAttribute('aria-colindex', '4');
    expect(screen.getByRole('gridcell', { name: 'Hull' })).toHaveAttribute('data-column', '3');
    expect(screen.getByRole('columnheader', { name: 'Column 3: Count' })).toHaveAttribute('aria-colindex', '3');
    // The header column stayed with its content in column A.
    expect(screen.getByRole('rowheader', { name: 'Delta' })).toHaveAttribute('data-column', '0');
    // Focus followed the original content; the blank separator
    // column withholds the row header, so the row coordinate speaks.
    expect(document.activeElement).toHaveAttribute('data-row', '3');
    expect(document.activeElement).toHaveAttribute('data-column', '2');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header: Count, Row 4');
    // Undo restores the exact prior grid and selection.
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(gridMatrix(container)).toEqual(before);
    expect(document.activeElement).toHaveAttribute('data-row', '3');
    expect(document.activeElement).toHaveAttribute('data-column', '1');
    expect(screen.getByRole('rowheader', { name: 'Delta' })).toBeInTheDocument();
    // Redo reapplies the insert exactly.
    fireEvent.keyDown(document.activeElement!, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(gridMatrix(container)).toEqual([
      ['Name', '', 'Count', 'City'],
      ['Beta', '', '2', 'York'],
      ['Alpha', '', '1', 'Bath'],
      ['Gamma', '', '3', 'Kent'],
      ['Delta', '', '4', 'Hull'],
    ]);
    expect(document.activeElement).toHaveAttribute('data-column', '2');
  });

  it('inserts left of the last column and shifts empty rows below without breaking shape', () => {
    const initial: GridData = {
      columns: ['Name', 'Count', 'City'],
      rows: [
        ['Beta', '2', 'York'],
        ['', '', ''],
        ['Alpha', '1', 'Bath'],
      ],
    };
    const { container } = render(<GridHarness initial={initial} />);
    const york = screen.getByRole('gridcell', { name: 'York' });
    act(() => york.focus());
    fireEvent.keyDown(york, { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert column to the left' }));
    expect(gridMatrix(container)).toEqual([
      ['Name', 'Count', '', 'City'],
      ['Beta', '2', '', 'York'],
      ['', '', '', ''],
      ['Alpha', '1', '', 'Bath'],
    ]);
    expect(screen.getByRole('grid')).toHaveAttribute('aria-colcount', '4');
    expect(document.activeElement).toHaveAttribute('data-column', '3');
  });

  it('shifts sidecar dropdowns on insert and delete, like the spreadsheet', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    vi.stubGlobal('a11yNotebook', {
      vault: {
        getSpreadsheetHeaders: vi.fn(async () => ({
          Budget: {
            columns: [0],
            dropdowns: {
              '1:0': { options: ['Open'], defaultValue: 'Select' },
              '2:1': { options: ['Done'], defaultValue: 'Select' },
              '3:2': { options: ['Kent'], defaultValue: 'Select' },
            },
          },
        })),
        saveSpreadsheetHeaders,
      },
    });
    render(<GridHarness initial={GRID} path="Data/Budget.csv" />);
    await screen.findByRole('rowheader', { name: 'Beta' });
    // Insert a column left of Count from Alpha's Count cell: the
    // dropdowns at and right of column B shift right with their
    // cells; the one in column A stays.
    const alphaCount = screen.getByRole('gridcell', { name: '1' });
    act(() => alphaCount.focus());
    fireEvent.keyDown(alphaCount, { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert column to the left' }));
    await waitFor(() =>
      expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Data/Budget.csv', {
        Budget: {
          columns: [0],
          column: 0,
          dropdowns: {
            '1:0': { options: ['Open'], defaultValue: 'Select' },
            '2:2': { options: ['Done'], defaultValue: 'Select' },
            '3:3': { options: ['Kent'], defaultValue: 'Select' },
          },
        },
      }),
    );
    // Insert a row above Gamma: dropdowns at and below row 4 shift
    // down. Focus is on Alpha's Count, now column C; arrow down to
    // Gamma's Count first.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert row above' }));
    await waitFor(() =>
      expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Data/Budget.csv', {
        Budget: {
          columns: [0],
          column: 0,
          dropdowns: {
            '1:0': { options: ['Open'], defaultValue: 'Select' },
            '2:2': { options: ['Done'], defaultValue: 'Select' },
            '4:3': { options: ['Kent'], defaultValue: 'Select' },
          },
        },
      }),
    );
    // Delete the selected column (Count, column C): its dropdown
    // goes with it and the one right of it shifts back.
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected column' }));
    await waitFor(() =>
      expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Data/Budget.csv', {
        Budget: {
          columns: [0],
          column: 0,
          dropdowns: {
            '1:0': { options: ['Open'], defaultValue: 'Select' },
            '4:2': { options: ['Kent'], defaultValue: 'Select' },
          },
        },
      }),
    );
    // Delete the inserted blank row: deleting it shifts the
    // dropdown below back up.
    const blankRowCell = document.querySelector<HTMLElement>('td[data-row="3"][data-column="1"]');
    expect(blankRowCell).not.toBeNull();
    fireEvent.click(blankRowCell!);
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected row' }));
    await waitFor(() =>
      expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Data/Budget.csv', {
        Budget: {
          columns: [0],
          column: 0,
          dropdowns: {
            '1:0': { options: ['Open'], defaultValue: 'Select' },
            '3:2': { options: ['Kent'], defaultValue: 'Select' },
          },
        },
      }),
    );
  });
});
