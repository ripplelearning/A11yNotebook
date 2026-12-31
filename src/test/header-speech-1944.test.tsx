import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import GridEditor from '../renderer/features/assets/GridEditor';
import SettingsDialog from '../renderer/features/settings/SettingsDialog';
import type { GridData } from '../shared/assets';
import { DEFAULT_SETTINGS, validateSettings } from '../shared/settings';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';
import { buildHeaderContext, conciseCellLabel, type HeaderSpeechMode } from '../shared/spreadsheet-grid';

// 1.9.44 Area A: concise header speech is the default on both
// surfaces, with a Settings option back to standard table
// semantics. The December 30, 2026 retest heard the standard stack
// (name + described headers + native role/position) as far too
// verbose, in the wrong order, and sometimes stale, and gave the
// exact formats pinned here. Speech itself is Tristen's
// screen-reader retest; these tests pin the accessible name and
// markup present at the moment focus lands, which is what the
// screen reader reads.

function describedText(cell: HTMLElement): string {
  return (cell.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? `missing:${id}`)
    .join(', ');
}

function activeLabel(): string | null {
  return document.activeElement?.getAttribute('aria-label') ?? null;
}

function press(key: string, init: KeyboardEventInit = {}) {
  fireEvent.keyDown(document.activeElement!, { key, ...init });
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

function renderSheet(headerSpeech?: HeaderSpeechMode, announce = vi.fn()) {
  return render(
    <AttachmentView
      preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
      alt=""
      onSaveAlt={vi.fn()}
      onExternal={vi.fn()}
      announce={announce}
      headerSpeech={headerSpeech}
      onSpreadsheetFileCreated={vi.fn()}
    />,
  );
}

describe('header speech setting (1.9.44)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('defaults to concise for new and existing settings files, and persists standard', () => {
    expect(DEFAULT_SETTINGS.headerSpeech).toBe('concise');
    // A settings file written before the option existed has no
    // headerSpeech field: existing users get concise too.
    expect(validateSettings({ autosaveDelay: 900, theme: 'dark', fontSize: 16, shortcuts: {} }).headerSpeech).toBe(
      'concise',
    );
    expect(validateSettings({ ...DEFAULT_SETTINGS, headerSpeech: 'standard' }).headerSpeech).toBe('standard');
    expect(() => validateSettings({ ...DEFAULT_SETTINGS, headerSpeech: 'verbose' as never })).toThrow(
      'Invalid settings values.',
    );
  });

  it('offers the choice in Settings with the tradeoff stated, and saves it', async () => {
    const onSave = vi.fn<(settings: typeof DEFAULT_SETTINGS) => Promise<void>>(async () => undefined);
    render(<SettingsDialog settings={DEFAULT_SETTINGS} onSave={onSave} onClose={vi.fn()} />);
    const select = screen.getByLabelText('Spreadsheet and grid header speech');
    expect(select).toHaveValue('concise');
    expect(screen.getByRole('option', { name: 'Concise' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Standard table headers' })).toBeInTheDocument();
    expect(screen.getByText(/browse-mode table navigation/)).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'standard' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0]).toMatchObject({ headerSpeech: 'standard' });
  });
});

describe('concise spreadsheet header speech (default)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('speaks the changed header first, exactly, on plain grid cells', async () => {
    stubSheetVault();
    const { container } = renderSheet();
    const a1 = await screen.findByLabelText('Item, A1');
    const grid = screen.getByRole('grid', { name: 'Budget — 3 rows' });
    // Plain grid cells everywhere: no header roles, no described
    // headers, no indexes or counts for a reader to append.
    expect(container.querySelectorAll('th')).toHaveLength(0);
    expect(grid).not.toHaveAttribute('aria-rowcount');
    expect(grid).not.toHaveAttribute('aria-colcount');
    expect(grid.querySelectorAll('[aria-describedby]')).toHaveLength(0);
    expect(grid.querySelectorAll('[aria-colindex], [aria-rowindex]')).toHaveLength(0);
    expect(a1).toHaveAttribute('role', 'gridcell');
    act(() => a1.focus());
    expect(activeLabel()).toBe('Item, A1');
    press('ArrowRight');
    expect(activeLabel()).toBe('Cost, B1');
    press('ArrowDown');
    expect(activeLabel()).toBe('Rent, 1200, B2');
    press('ArrowLeft');
    expect(activeLabel()).toBe('Rent, A2');
    // Across: the new column header, the value, the coordinate.
    press('ArrowRight');
    expect(activeLabel()).toBe('Cost, 1200, B2');
    // Down: the new row header, the value, the coordinate.
    press('ArrowDown');
    expect(activeLabel()).toBe('Food, 300, B3');
    press('ArrowRight');
    expect(activeLabel()).toBe('Note, y, C3');
    press('ArrowUp');
    expect(activeLabel()).toBe('Rent, x, C2');
    // Enter to the first column of the next row, landing on the
    // row header itself: the header once, with its row number.
    press('Enter');
    expect(activeLabel()).toBe('Food, row 3');
    // A fresh arrival (click) speaks the row header only.
    fireEvent.click(screen.getByLabelText('1200, B2'));
    expect(activeLabel()).toBe('Rent, 1200, B2');
    // Ctrl+End is a jump: row header first, like the click.
    press('End', { ctrlKey: true });
    expect(activeLabel()).toBe('Food, y, C3');
    press('Home', { ctrlKey: true });
    expect(activeLabel()).toBe('Item, A1');
  });

  it('speaks no fragment for an empty header, and a blank separator by coordinate', async () => {
    const book: SpreadsheetWorkbook = {
      sourceFormat: 'xlsx',
      sheets: [
        {
          name: 'Budget',
          rows: [
            [{ text: 'Item' }, { text: '' }],
            [{ text: 'Rent' }, { text: '1200' }],
            [{ text: '' }, { text: '' }],
            [{ text: 'Month' }, { text: 'Total' }],
            [{ text: 'January' }, { text: '1500' }],
          ],
          mergedCells: [],
          columnWidths: [],
        },
      ],
      unsupportedFeatures: [],
      truncated: false,
    };
    stubSheetVault({ getSpreadsheetHeaders: vi.fn(async () => ({ Budget: { rows: [0, 3], columns: [0] } })) }, book);
    renderSheet();
    const a2 = await screen.findByLabelText('Rent, A2');
    fireEvent.click(a2);
    press('ArrowRight');
    expect(activeLabel()).toBe('1200, B2');
    press('ArrowDown');
    expect(activeLabel()).toBe('empty, B3');
    press('ArrowDown');
    expect(activeLabel()).toBe('Total, B4');
    press('ArrowDown');
    expect(activeLabel()).toBe('January, 1500, B5');
  });

  it('folds the dropdown instruction into the name, across and on a jump', async () => {
    stubSheetVault({
      getSpreadsheetHeaders: vi.fn(async () => ({
        Budget: { dropdowns: { '1:1': { options: ['Open', 'Done'], defaultValue: 'Select' } } },
      })),
    });
    renderSheet();
    const a2 = await screen.findByLabelText('Rent, A2');
    fireEvent.click(a2);
    press('ArrowRight');
    expect(activeLabel()).toBe('Cost, 1200, B2, has dropdown. Press Alt+Down Arrow to choose a value.');
    expect(document.activeElement).not.toHaveAttribute('aria-describedby');
    // A jump arrival on the same cell speaks the row header first.
    fireEvent.click(document.activeElement!);
    expect(activeLabel()).toBe('Rent, 1200, B2, has dropdown. Press Alt+Down Arrow to choose a value.');
  });

  it('growing by Enter or Tab lands silently, with no added-row announcement racing the readout', async () => {
    const announce = vi.fn();
    stubSheetVault();
    renderSheet(undefined, announce);
    const c3 = await screen.findByLabelText('y, C3');
    fireEvent.click(c3);
    press('Enter');
    expect(activeLabel()).toBe('empty, A4');
    expect(announce).not.toHaveBeenCalledWith(expect.stringContaining('added'));
    // Tab in the last column grows a column the same quiet way.
    press('ArrowUp');
    fireEvent.click(screen.getByLabelText('y, C3'));
    press('Tab');
    expect(activeLabel()).toBe('empty, D3');
    expect(announce).not.toHaveBeenCalledWith(expect.stringContaining('added'));
  });

  it('the editor input carries the concise name and no description', async () => {
    stubSheetVault();
    renderSheet();
    const a2 = await screen.findByLabelText('Rent, A2');
    fireEvent.click(a2);
    press('ArrowRight');
    press('F2');
    const editor = screen.getByRole('textbox', { name: 'Cost, 1200, B2' });
    expect(editor).not.toHaveAttribute('aria-describedby');
  });
});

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
  path,
  announce,
  headerSpeech,
}: {
  initial?: GridData;
  path?: string;
  announce?: (message: string) => void;
  headerSpeech?: HeaderSpeechMode;
}) {
  const [value, setValue] = useState<GridData>(initial);
  return (
    <GridEditor
      value={value}
      onChange={setValue}
      path={path}
      announce={announce}
      format="markdown"
      headerSpeech={headerSpeech}
    />
  );
}

function stubGridHeaders() {
  vi.stubGlobal('a11yNotebook', {
    vault: {
      getSpreadsheetHeaders: vi.fn(async () => ({ Budget: { columns: [0] } })),
      saveSpreadsheetHeaders: vi.fn(async () => undefined),
    },
  });
}

describe('concise Cognitive Grid header speech (default)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.a11yNotebook;
  });

  it('speaks the changed header first with column and row numbers, on plain grid cells', async () => {
    stubGridHeaders();
    const { container } = render(<GridHarness path="Data/Budget.csv" />);
    // The stored header column arrives; Beta is a plain grid cell.
    await waitFor(() =>
      expect(container.querySelector('[data-row="1"][data-column="0"]')).toHaveClass('spreadsheet-header-cell'),
    );
    const grid = screen.getByRole('grid');
    expect(container.querySelectorAll('th')).toHaveLength(0);
    expect(grid).not.toHaveAttribute('aria-rowcount');
    expect(grid).not.toHaveAttribute('aria-colcount');
    expect(grid.querySelectorAll('[aria-describedby]')).toHaveLength(0);
    expect(grid.querySelectorAll('[aria-colindex], [aria-rowindex], [aria-sort]')).toHaveLength(0);
    const name = screen.getByLabelText('Name, column 1');
    act(() => name.focus());
    expect(activeLabel()).toBe('Name, column 1');
    press('ArrowRight');
    expect(activeLabel()).toBe('Count, column 2');
    press('ArrowDown');
    expect(activeLabel()).toBe('Beta, 2, row 1');
    press('ArrowDown');
    expect(activeLabel()).toBe('Alpha, 1, row 2');
    // Across: the new column header, the value, the column number.
    press('ArrowRight');
    expect(activeLabel()).toBe('City, Bath, column 3');
    press('ArrowLeft');
    expect(activeLabel()).toBe('Count, 1, column 2');
    // Down: the new row header, the value, the row number.
    press('ArrowDown');
    expect(activeLabel()).toBe('Gamma, 3, row 3');
    press('ArrowDown');
    expect(activeLabel()).toBe('Delta, 4, row 4');
    // Enter to the first column of the next row wraps to the top
    // row's header here only via growth; from Gamma's row it lands
    // on Delta's row header.
    press('ArrowUp');
    press('Enter');
    expect(activeLabel()).toBe('Delta, row 4');
    // A fresh arrival states the row header, then row and column.
    fireEvent.click(screen.getByRole('gridcell', { name: 'Hull' }));
    expect(activeLabel()).toBe('Delta, Hull, row 4, column 3');
    press('Home', { ctrlKey: true });
    expect(activeLabel()).toBe('Name, column 1');
  });

  it('matches the retest example verbatim: City, Bath, column 2', async () => {
    stubGridHeaders();
    const { container } = render(
      <GridHarness
        initial={{
          columns: ['Name', 'City'],
          rows: [
            ['Beta', 'York'],
            ['Alpha', 'Bath'],
          ],
        }}
        path="Data/Budget.csv"
      />,
    );
    await waitFor(() =>
      expect(container.querySelector('[data-row="1"][data-column="0"]')).toHaveClass('spreadsheet-header-cell'),
    );
    fireEvent.click(screen.getByRole('gridcell', { name: 'Alpha' }));
    press('ArrowRight');
    expect(activeLabel()).toBe('City, Bath, column 2');
  });

  it('speaks no fragment for an empty column header', async () => {
    render(<GridHarness initial={{ columns: ['Item', ''], rows: [['Rent', '1200']] }} />);
    const item = screen.getByLabelText('Item, column 1');
    act(() => item.focus());
    press('ArrowDown');
    expect(activeLabel()).toBe('Rent, row 1');
    press('ArrowRight');
    expect(activeLabel()).toBe('1200, column 2');
  });

  it('folds sort state into the header name in place of aria-sort', async () => {
    stubGridHeaders();
    const { container } = render(<GridHarness path="Data/Budget.csv" />);
    await waitFor(() =>
      expect(container.querySelector('[data-row="1"][data-column="0"]')).toHaveClass('spreadsheet-header-cell'),
    );
    const city = screen.getByLabelText('Column 3: City');
    fireEvent.click(city);
    expect(activeLabel()).toBe('City, column 3');
    press(' ');
    expect(activeLabel()).toBe('City, column 3, sorted ascending');
    expect(document.activeElement).not.toHaveAttribute('aria-sort');
    press(' ');
    expect(activeLabel()).toBe('City, column 3, sorted descending');
  });

  it('growing by Enter lands silently, with no added-row announcement', async () => {
    const announce = vi.fn();
    stubGridHeaders();
    const { container } = render(<GridHarness path="Data/Budget.csv" announce={announce} />);
    await waitFor(() =>
      expect(container.querySelector('[data-row="1"][data-column="0"]')).toHaveClass('spreadsheet-header-cell'),
    );
    fireEvent.click(screen.getByRole('gridcell', { name: 'Hull' }));
    press('Enter');
    expect(activeLabel()).toBe('empty, row 5');
    await waitFor(() => expect(announce).not.toHaveBeenCalledWith(expect.stringContaining('added')));
  });
});

describe('standard table headers (the setting)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.a11yNotebook;
  });

  it('reproduces the 1.9.43 spreadsheet markup and descriptions', async () => {
    stubSheetVault();
    renderSheet('standard');
    const b2 = await screen.findByLabelText('1200, B2');
    const grid = screen.getByRole('grid', { name: 'Budget — 3 rows' });
    expect(grid).toHaveAttribute('aria-rowcount', '3');
    expect(b2).toHaveAttribute('aria-colindex', '2');
    expect(describedText(b2)).toBe('Column header: Cost, Row header: Rent');
    expect(screen.getByRole('columnheader', { name: 'Cost, B1' })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'Rent, A2' })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Rent, A2'));
    press('ArrowRight');
    expect(activeLabel()).toBe('1200, B2');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header: Cost');
  });

  it('reproduces the 1.9.43 grid markup, descriptions, and aria-sort', async () => {
    stubGridHeaders();
    render(<GridHarness path="Data/Budget.csv" headerSpeech="standard" />);
    expect(await screen.findByRole('rowheader', { name: 'Beta' })).toBeInTheDocument();
    const count = screen.getByRole('columnheader', { name: 'Column 2: Count' });
    expect(count).toHaveAttribute('aria-sort', 'none');
    expect(count).toHaveAttribute('aria-colindex', '2');
    expect(describedText(screen.getByRole('gridcell', { name: '2' }))).toBe('Column header: Count, Row header: Beta');
    fireEvent.click(screen.getByRole('rowheader', { name: 'Beta' }));
    press('ArrowRight');
    expect(describedText(document.activeElement as HTMLElement)).toBe('Column header: Count');
  });
});

describe('conciseCellLabel gaps', () => {
  const rows = [
    [{ text: 'Item' }, { text: 'Cost' }, { text: 'Note' }],
    [{ text: 'Rent' }, { text: '1200' }, { text: 'x' }],
    [{ text: 'Food' }, { text: '300' }, { text: 'y' }],
  ];
  const context = buildHeaderContext(rows, {});
  const getText = (row: number, column: number) => rows[row]?.[column]?.text ?? '';

  it('a diagonal move speaks both changed headers, row first', () => {
    expect(conciseCellLabel(context, 2, 1, getText, { surface: 'spreadsheet', previous: { row: 1, column: 2 } })).toBe(
      'Food, Cost, 300, B3',
    );
    expect(conciseCellLabel(context, 2, 1, getText, { surface: 'grid', previous: { row: 1, column: 2 } })).toBe(
      'Food, Cost, 300, row 2, column 2',
    );
  });

  it('a fresh arrival with no row header falls back to the column header', () => {
    const noRowHeader = buildHeaderContext(rows, { columns: [] });
    expect(conciseCellLabel(noRowHeader, 1, 1, getText, { surface: 'spreadsheet', previous: null })).toBe(
      'Cost, 1200, B2',
    );
  });

  it('Enter landing on an empty or non-header first-column cell keeps the plain form', () => {
    const emptyFirst = [
      [{ text: 'Item' }, { text: 'Cost' }],
      [{ text: 'Rent' }, { text: '1200' }],
      [{ text: '' }, { text: '300' }],
    ];
    const emptyContext = buildHeaderContext(emptyFirst, {});
    const emptyText = (row: number, column: number) => emptyFirst[row]?.[column]?.text ?? '';
    // The first column is the header column but this header is
    // empty and its row has data: the row number still speaks.
    expect(
      conciseCellLabel(emptyContext, 2, 0, emptyText, { surface: 'spreadsheet', previous: { row: 1, column: 1 } }),
    ).toBe('empty, row 3');
    // No header column at all: the changed column header speaks
    // with the plain value and coordinate.
    const noHeaderColumn = buildHeaderContext(rows, { columns: [] });
    expect(
      conciseCellLabel(noHeaderColumn, 2, 0, getText, { surface: 'spreadsheet', previous: { row: 1, column: 2 } }),
    ).toBe('Item, Food, A3');
  });
});
