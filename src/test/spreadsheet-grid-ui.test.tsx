import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import { blankSpreadsheetWorkbook, type SpreadsheetWorkbook } from '../shared/spreadsheet';

const workbook: SpreadsheetWorkbook = {
  sourceFormat: 'xlsx',
  sheets: [
    {
      name: 'Budget',
      rows: [
        [{ text: 'Rent' }, { text: '1200', value: 1200 }, { text: 'Note' }],
        [{ text: 'Food' }, { text: '300', value: 300 }, { text: '' }],
        [{ text: 'Total' }, { text: '1500', value: 1500, formula: 'SUM(B1:B2)' }, { text: '' }],
      ],
      mergedCells: [],
      columnWidths: [],
    },
    {
      name: 'Merged',
      rows: [
        [{ text: 'Title' }, { text: '' }],
        [{ text: '' }, { text: 'x' }],
      ],
      mergedCells: ['A1:B1'],
      columnWidths: [],
    },
    { name: 'Third', rows: [[{ text: 'Only' }]], mergedCells: [], columnWidths: [] },
  ],
  unsupportedFeatures: [],
  truncated: false,
};

function stubVault(overrides: Record<string, unknown> = {}) {
  vi.stubGlobal('a11yNotebook', {
    vault: {
      readSpreadsheet: vi.fn(async () => structuredClone(workbook)),
      saveSpreadsheet: vi.fn(async () => undefined),
      saveSpreadsheetAsXlsx: vi.fn(async () => 'Budget.xlsx'),
      ...overrides,
    },
  });
}

function renderSheet() {
  const announce = vi.fn();
  const sheetRef = { current: null as { nextSheet: () => boolean; previousSheet: () => boolean } | null };
  render(
    <AttachmentView
      preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
      alt=""
      onSaveAlt={vi.fn()}
      onExternal={vi.fn()}
      announce={announce}
      spreadsheetSheetRef={sheetRef}
      onSpreadsheetFileCreated={vi.fn()}
    />,
  );
  return { announce, sheetRef };
}

function activeCell() {
  return document.activeElement as HTMLElement;
}

describe('spreadsheet grid', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('renders a grid with roving tabindex and labelled cells', async () => {
    stubVault();
    renderSheet();
    expect(await screen.findByRole('grid', { name: 'Budget — 3 rows' })).toBeInTheDocument();
    const a1 = screen.getByLabelText('Rent, A1');
    expect(a1).toHaveAttribute('tabindex', '0');
    expect(a1.getAttribute('role')).toBe('gridcell');
    expect(screen.getByLabelText('1200, B1')).toHaveAttribute('tabindex', '-1');
    expect(screen.getByLabelText('1500, B3, formula')).toBeInTheDocument();
  });

  it('moves the active cell with arrow keys, Home, End, and Ctrl+Home/Ctrl+End', async () => {
    stubVault();
    renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'ArrowRight' });
    expect(activeCell()).toHaveAttribute('aria-label', '1200, B1');
    fireEvent.keyDown(activeCell(), { key: 'ArrowDown' });
    expect(activeCell()).toHaveAttribute('aria-label', '300, B2');
    fireEvent.keyDown(activeCell(), { key: 'End' });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, C2');
    fireEvent.keyDown(activeCell(), { key: 'Home' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Food, A2');
    fireEvent.keyDown(activeCell(), { key: 'End', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, C3');
    fireEvent.keyDown(activeCell(), { key: 'Home', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
    // Arrow keys stop at the edges instead of leaving the sheet.
    fireEvent.keyDown(activeCell(), { key: 'ArrowUp' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
  });

  it('moves by page and wraps Tab across rows', async () => {
    stubVault();
    renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'PageDown' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Total, A3');
    fireEvent.keyDown(activeCell(), { key: 'PageUp' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
    fireEvent.keyDown(activeCell(), { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', '1200, B1');
    fireEvent.keyDown(activeCell(), { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, C1');
    fireEvent.keyDown(activeCell(), { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Food, A2');
    fireEvent.keyDown(activeCell(), { key: 'Tab', shiftKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, C1');
  });

  it('extends a range with Shift+arrows and announces its size', async () => {
    stubVault();
    const { announce } = renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'ArrowRight', shiftKey: true });
    expect(screen.getByLabelText('Rent, A1')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('1200, B1')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Note, C1')).toHaveAttribute('aria-selected', 'false');
    expect(announce).toHaveBeenCalledWith('A1 to B1, 1 row by 2 columns');
    fireEvent.keyDown(activeCell(), { key: 'ArrowDown', shiftKey: true });
    expect(announce).toHaveBeenCalledWith('A1 to B2, 2 rows by 2 columns');
    // A plain arrow collapses the range back to one cell.
    fireEvent.keyDown(activeCell(), { key: 'ArrowDown' });
    expect(screen.getByLabelText('1500, B3, formula')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Rent, A1')).toHaveAttribute('aria-selected', 'false');
  });

  it('clicking sets the active cell and Shift+click extends the range', async () => {
    stubVault();
    renderSheet();
    const b2 = await screen.findByLabelText('300, B2');
    fireEvent.click(b2);
    expect(activeCell()).toHaveAttribute('aria-label', '300, B2');
    const c3 = screen.getByLabelText('empty, C3');
    fireEvent.click(c3, { shiftKey: true });
    expect(screen.getByLabelText('300, B2')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('empty, C3')).toHaveAttribute('aria-selected', 'true');
  });

  it('edits with F2, commits with Enter and moves down, cancels with Escape', async () => {
    stubVault();
    renderSheet();
    const b1 = await screen.findByLabelText('1200, B1');
    fireEvent.click(b1);
    fireEvent.keyDown(b1, { key: 'F2' });
    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('1200');
    fireEvent.change(input, { target: { value: '1300' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByLabelText('1300, B1')).toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', '300, B2');
    // Escape restores the prior value.
    fireEvent.keyDown(activeCell(), { key: 'F2' });
    const second = screen.getByRole('textbox');
    fireEvent.change(second, { target: { value: '9999' } });
    fireEvent.keyDown(second, { key: 'Escape' });
    expect(screen.getByLabelText('300, B2')).toBeInTheDocument();
    expect(screen.queryByLabelText('9999, B2')).not.toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', '300, B2');
  });

  it('typing starts editing with that character, and blur commits', async () => {
    stubVault();
    renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'x' });
    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('x');
    fireEvent.change(input, { target: { value: 'xray' } });
    fireEvent.blur(input);
    expect(screen.getByLabelText('xray, A1')).toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', 'xray, A1');
  });

  it('double-click edits, and Enter moves down while Shift+Enter moves up', async () => {
    stubVault();
    renderSheet();
    const a2 = await screen.findByLabelText('Food, A2');
    fireEvent.doubleClick(a2);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Snacks' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(screen.getByLabelText('Snacks, A2')).toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
  });

  it('announces merged cells and skips covered cells', async () => {
    stubVault();
    renderSheet();
    await screen.findByLabelText('Rent, A1');
    fireEvent.change(screen.getByLabelText('Sheet'), { target: { value: '1' } });
    const title = await screen.findByLabelText('Title, A1, merged across 2 columns');
    expect(title).toHaveAttribute('colspan', '2');
    expect(screen.queryByLabelText('empty, B1')).not.toBeInTheDocument();
    title.focus();
    fireEvent.keyDown(title, { key: 'ArrowDown' });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, A2');
    // Right from the merged anchor has nowhere to go on a two-column sheet.
    fireEvent.keyDown(activeCell(), { key: 'ArrowUp' });
    fireEvent.keyDown(activeCell(), { key: 'ArrowRight' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Title, A1, merged across 2 columns');
  });

  it('jumps across blocks of filled cells with Ctrl+arrows', async () => {
    stubVault();
    const { announce } = renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    // Row 1 is fully filled, so Ctrl+Right lands on the end of the block.
    fireEvent.keyDown(a1, { key: 'ArrowRight', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, C1');
    // Past the block there is nothing filled, so Ctrl+Right stays at the edge.
    fireEvent.keyDown(activeCell(), { key: 'ArrowRight', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, C1');
    // Column A is fully filled, so Ctrl+Down lands on the end of the block.
    fireEvent.keyDown(activeCell(), { key: 'ArrowLeft', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
    fireEvent.keyDown(activeCell(), { key: 'ArrowDown', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Total, A3');
    // From the empty C2, Ctrl+Up lands on the first filled cell above.
    fireEvent.keyDown(activeCell(), { key: 'ArrowUp' });
    fireEvent.keyDown(activeCell(), { key: 'ArrowRight' });
    fireEvent.keyDown(activeCell(), { key: 'ArrowRight' });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, C2');
    fireEvent.keyDown(activeCell(), { key: 'ArrowUp', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, C1');
    // Ctrl+Shift+Arrow extends the selection across the block.
    fireEvent.keyDown(activeCell(), { key: 'ArrowLeft', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
    fireEvent.keyDown(activeCell(), { key: 'ArrowRight', ctrlKey: true, shiftKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, C1');
    expect(announce).toHaveBeenCalledWith('A1 to C1, 1 row by 3 columns');
  });

  it('undoes a committed edit with Ctrl+Z and redoes it with Ctrl+Shift+Z', async () => {
    stubVault();
    const { announce } = renderSheet();
    const b1 = await screen.findByLabelText('1200, B1');
    fireEvent.click(b1);
    fireEvent.keyDown(b1, { key: 'F2' });
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '1300' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByLabelText('1300, B1')).toBeInTheDocument();
    fireEvent.keyDown(activeCell(), { key: 'z', ctrlKey: true });
    expect(screen.getByLabelText('1200, B1')).toBeInTheDocument();
    expect(screen.queryByLabelText('1300, B1')).not.toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Undid the last spreadsheet change.');
    fireEvent.keyDown(activeCell(), { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(screen.getByLabelText('1300, B1')).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Redid the spreadsheet change.');
  });

  it('says so when there is nothing to undo, and a cancelled edit records nothing', async () => {
    stubVault();
    const { announce } = renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'z', ctrlKey: true });
    expect(announce).toHaveBeenCalledWith('Nothing to undo in the spreadsheet.');
    fireEvent.keyDown(a1, { key: 'F2' });
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Changed' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByLabelText('Rent, A1')).toBeInTheDocument();
    fireEvent.keyDown(activeCell(), { key: 'z', ctrlKey: true });
    expect(announce).toHaveBeenCalledTimes(2);
    expect(announce).toHaveBeenLastCalledWith('Nothing to undo in the spreadsheet.');
  });

  it('undoes an added row', async () => {
    stubVault();
    const { announce } = renderSheet();
    await screen.findByLabelText('Rent, A1');
    expect(screen.getByRole('grid', { name: 'Budget — 3 rows' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    expect(screen.getByRole('grid', { name: 'Budget — 4 rows' })).toBeInTheDocument();
    const a1 = screen.getByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'z', ctrlKey: true });
    expect(screen.getByRole('grid', { name: 'Budget — 3 rows' })).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Undid the last spreadsheet change.');
  });

  it('switches sheets through the registered sheet API', async () => {
    stubVault();
    const { announce, sheetRef } = renderSheet();
    await screen.findByLabelText('Rent, A1');
    expect(sheetRef.current).not.toBeNull();
    expect(sheetRef.current?.nextSheet()).toBe(true);
    expect(await screen.findByLabelText('Title, A1, merged across 2 columns')).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Sheet Merged.');
    expect(sheetRef.current?.nextSheet()).toBe(true);
    expect(await screen.findByLabelText('Only, A1')).toBeInTheDocument();
    expect(sheetRef.current?.nextSheet()).toBe(true);
    expect(await screen.findByLabelText('Rent, A1')).toBeInTheDocument();
    expect(sheetRef.current?.previousSheet()).toBe(true);
    expect(await screen.findByLabelText('Only, A1')).toBeInTheDocument();
  });
});

describe('spreadsheet sheet API with one sheet', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('says so instead of switching', async () => {
    const single: SpreadsheetWorkbook = {
      sourceFormat: 'xlsx',
      sheets: [{ name: 'Only', rows: [[{ text: 'x' }]], mergedCells: [], columnWidths: [] }],
      unsupportedFeatures: [],
      truncated: false,
    };
    vi.stubGlobal('a11yNotebook', {
      vault: {
        readSpreadsheet: vi.fn(async () => structuredClone(single)),
        saveSpreadsheet: vi.fn(async () => undefined),
        saveSpreadsheetAsXlsx: vi.fn(async () => 'Only.xlsx'),
      },
    });
    const announce = vi.fn();
    const sheetRef = { current: null as { nextSheet: () => boolean; previousSheet: () => boolean } | null };
    render(
      <AttachmentView
        preview={{ path: 'Sheets/Only.xlsx', kind: '.xlsx', text: '' }}
        alt=""
        onSaveAlt={vi.fn()}
        onExternal={vi.fn()}
        announce={announce}
        spreadsheetSheetRef={sheetRef}
        onSpreadsheetFileCreated={vi.fn()}
      />,
    );
    await screen.findByLabelText('x, A1');
    expect(sheetRef.current?.nextSheet()).toBe(true);
    expect(announce).toHaveBeenCalledWith('This workbook has only one sheet.');
  });
});

describe('blank spreadsheet note', () => {
  afterEach(() => vi.unstubAllGlobals());

  function renderBlank(path = 'Sheets/Blank.a11ysheet') {
    vi.stubGlobal('a11yNotebook', {
      vault: {
        readSpreadsheet: vi.fn(async () => blankSpreadsheetWorkbook()),
        saveSpreadsheet: vi.fn(async () => undefined),
        saveSpreadsheetAsXlsx: vi.fn(async () => 'Blank.xlsx'),
      },
    });
    const announce = vi.fn();
    const rendered = render(
      <AttachmentView
        preview={{ path, kind: '.a11ysheet', text: '' }}
        alt=""
        onSaveAlt={vi.fn()}
        onExternal={vi.fn()}
        announce={announce}
        onSpreadsheetFileCreated={vi.fn()}
      />,
    );
    return { announce, unmount: rendered.unmount };
  }

  it('routes a .a11ysheet preview to the spreadsheet view', async () => {
    vi.stubGlobal('a11yNotebook', {
      vault: {
        readSpreadsheet: vi.fn(async () => structuredClone(workbook)),
        saveSpreadsheet: vi.fn(async () => undefined),
        saveSpreadsheetAsXlsx: vi.fn(async () => 'Budget.xlsx'),
      },
    });
    render(
      <AttachmentView
        preview={{ path: 'Sheets/Budget.a11ysheet', kind: '.a11ysheet', text: '' }}
        alt=""
        onSaveAlt={vi.fn()}
        onExternal={vi.fn()}
        announce={vi.fn()}
        onSpreadsheetFileCreated={vi.fn()}
      />,
    );
    expect(await screen.findByRole('grid', { name: 'Budget — 3 rows' })).toBeInTheDocument();
  });

  it('moves focus to the first cell when a spreadsheet opens', async () => {
    stubVault();
    renderSheet();
    await screen.findByRole('grid', { name: 'Budget — 3 rows' });
    expect(screen.getByLabelText('Row 1, column A, Rent')).toHaveFocus();
  });

  it('moves focus to the first cell again when a spreadsheet is reopened after a remount', async () => {
    // Inactive tabs unmount, so reopening remounts the view and the
    // load-time focus runs again: focus returns to the first cell
    // instead of staying in the Notes and Files grid.
    const { unmount } = renderBlank();
    const first = await screen.findByLabelText('Row 1, column A, empty');
    expect(first).toHaveFocus();
    first.blur();
    expect(first).not.toHaveFocus();
    unmount();
    renderBlank();
    expect(await screen.findByLabelText('Row 1, column A, empty')).toHaveFocus();
  });

  it('opens a blank sheet as 50 rows by 50 columns with focus on the first cell', async () => {
    renderBlank();
    const grid = await screen.findByRole('grid', { name: 'Sheet1 — 50 rows' });
    expect(within(grid).getByRole('columnheader', { name: 'AX' })).toBeInTheDocument();
    expect(screen.getByLabelText('Row 50, column AX, empty')).toBeInTheDocument();
    expect(screen.getByLabelText('Row 1, column A, empty')).toHaveFocus();
  });

  it('Tab in the last column adds a column and moves into it', async () => {
    renderBlank();
    const last = await screen.findByLabelText('Row 50, column AX, empty');
    fireEvent.click(last);
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 50, column AY, empty');
    expect(screen.getByRole('columnheader', { name: 'AY' })).toBeInTheDocument();
  });

  it('Enter in the last row adds a row and moves down into it', async () => {
    renderBlank();
    const last = await screen.findByLabelText('Row 50, column AX, empty');
    fireEvent.click(last);
    fireEvent.keyDown(last, { key: 'Enter' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 51, column AX, empty');
    expect(await screen.findByRole('grid', { name: 'Sheet1 — 51 rows' })).toBeInTheDocument();
  });

  it('Tab and Enter grow the sheet from the cell editor too', async () => {
    renderBlank();
    const last = await screen.findByLabelText('Row 50, column AX, empty');
    fireEvent.click(last);
    fireEvent.keyDown(last, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'Row 50, column AX, empty' });
    fireEvent.change(editor, { target: { value: '99' } });
    fireEvent.keyDown(editor, { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 50, column AY, empty');
    expect(screen.getByLabelText('Row 50, column AX, 99')).toBeInTheDocument();

    const newLast = screen.getByLabelText('Row 50, column AY, empty');
    fireEvent.click(newLast);
    fireEvent.keyDown(newLast, { key: 'F2' });
    const secondEditor = screen.getByRole('textbox', { name: 'Row 50, column AY, empty' });
    fireEvent.change(secondEditor, { target: { value: '7' } });
    fireEvent.keyDown(secondEditor, { key: 'Enter' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 51, column AY, empty');
    expect(screen.getByLabelText('Row 50, column AY, 7')).toBeInTheDocument();
  });

  it('End reaches the last displayed column while Ctrl+End reaches the last used cell', async () => {
    renderBlank();
    const a1 = await screen.findByLabelText('Row 1, column A, empty');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'End' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column AX, empty');
    fireEvent.keyDown(activeCell(), { key: 'End', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column A, empty');
  });
});
