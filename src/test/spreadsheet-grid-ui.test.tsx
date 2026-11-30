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
    const a1 = screen.getByLabelText('Row 1, column A, Rent');
    expect(a1).toHaveAttribute('tabindex', '0');
    expect(a1.getAttribute('role')).toBe('gridcell');
    expect(screen.getByLabelText('Row 1, column B, 1200')).toHaveAttribute('tabindex', '-1');
    expect(screen.getByLabelText('Row 3, column B, formula, 1500')).toBeInTheDocument();
  });

  it('moves the active cell with arrow keys, Home, End, and Ctrl+Home/Ctrl+End', async () => {
    stubVault();
    renderSheet();
    const a1 = await screen.findByLabelText('Row 1, column A, Rent');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'ArrowRight' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column B, 1200');
    fireEvent.keyDown(activeCell(), { key: 'ArrowDown' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 2, column B, 300');
    fireEvent.keyDown(activeCell(), { key: 'End' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 2, column C, empty');
    fireEvent.keyDown(activeCell(), { key: 'Home' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 2, column A, Food');
    fireEvent.keyDown(activeCell(), { key: 'End', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 3, column C, empty');
    fireEvent.keyDown(activeCell(), { key: 'Home', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column A, Rent');
    // Arrow keys stop at the edges instead of leaving the sheet.
    fireEvent.keyDown(activeCell(), { key: 'ArrowUp' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column A, Rent');
  });

  it('moves by page and wraps Tab across rows', async () => {
    stubVault();
    renderSheet();
    const a1 = await screen.findByLabelText('Row 1, column A, Rent');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'PageDown' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 3, column A, Total');
    fireEvent.keyDown(activeCell(), { key: 'PageUp' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column A, Rent');
    fireEvent.keyDown(activeCell(), { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column B, 1200');
    fireEvent.keyDown(activeCell(), { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column C, Note');
    fireEvent.keyDown(activeCell(), { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 2, column A, Food');
    fireEvent.keyDown(activeCell(), { key: 'Tab', shiftKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column C, Note');
  });

  it('extends a range with Shift+arrows and announces its size', async () => {
    stubVault();
    const { announce } = renderSheet();
    const a1 = await screen.findByLabelText('Row 1, column A, Rent');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'ArrowRight', shiftKey: true });
    expect(screen.getByLabelText('Row 1, column A, Rent')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Row 1, column B, 1200')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Row 1, column C, Note')).toHaveAttribute('aria-selected', 'false');
    expect(announce).toHaveBeenCalledWith('A1 to B1, 1 row by 2 columns');
    fireEvent.keyDown(activeCell(), { key: 'ArrowDown', shiftKey: true });
    expect(announce).toHaveBeenCalledWith('A1 to B2, 2 rows by 2 columns');
    // A plain arrow collapses the range back to one cell.
    fireEvent.keyDown(activeCell(), { key: 'ArrowDown' });
    expect(screen.getByLabelText('Row 3, column B, formula, 1500')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Row 1, column A, Rent')).toHaveAttribute('aria-selected', 'false');
  });

  it('clicking sets the active cell and Shift+click extends the range', async () => {
    stubVault();
    renderSheet();
    const b2 = await screen.findByLabelText('Row 2, column B, 300');
    fireEvent.click(b2);
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 2, column B, 300');
    const c3 = screen.getByLabelText('Row 3, column C, empty');
    fireEvent.click(c3, { shiftKey: true });
    expect(screen.getByLabelText('Row 2, column B, 300')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Row 3, column C, empty')).toHaveAttribute('aria-selected', 'true');
  });

  it('edits with F2, commits with Enter and moves down, cancels with Escape', async () => {
    stubVault();
    renderSheet();
    const b1 = await screen.findByLabelText('Row 1, column B, 1200');
    fireEvent.click(b1);
    fireEvent.keyDown(b1, { key: 'F2' });
    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('1200');
    fireEvent.change(input, { target: { value: '1300' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByLabelText('Row 1, column B, 1300')).toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 2, column B, 300');
    // Escape restores the prior value.
    fireEvent.keyDown(activeCell(), { key: 'F2' });
    const second = screen.getByRole('textbox');
    fireEvent.change(second, { target: { value: '9999' } });
    fireEvent.keyDown(second, { key: 'Escape' });
    expect(screen.getByLabelText('Row 2, column B, 300')).toBeInTheDocument();
    expect(screen.queryByLabelText('Row 2, column B, 9999')).not.toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 2, column B, 300');
  });

  it('typing starts editing with that character, and blur commits', async () => {
    stubVault();
    renderSheet();
    const a1 = await screen.findByLabelText('Row 1, column A, Rent');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'x' });
    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('x');
    fireEvent.change(input, { target: { value: 'xray' } });
    fireEvent.blur(input);
    expect(screen.getByLabelText('Row 1, column A, xray')).toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column A, xray');
  });

  it('double-click edits, and Enter moves down while Shift+Enter moves up', async () => {
    stubVault();
    renderSheet();
    const a2 = await screen.findByLabelText('Row 2, column A, Food');
    fireEvent.doubleClick(a2);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Snacks' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(screen.getByLabelText('Row 2, column A, Snacks')).toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column A, Rent');
  });

  it('announces merged cells and skips covered cells', async () => {
    stubVault();
    renderSheet();
    await screen.findByLabelText('Row 1, column A, Rent');
    fireEvent.change(screen.getByLabelText('Sheet'), { target: { value: '1' } });
    const title = await screen.findByLabelText('Row 1, column A, merged across 2 columns, Title');
    expect(title).toHaveAttribute('colspan', '2');
    expect(screen.queryByLabelText('Row 1, column B, empty')).not.toBeInTheDocument();
    title.focus();
    fireEvent.keyDown(title, { key: 'ArrowDown' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 2, column A, empty');
    // Right from the merged anchor has nowhere to go on a two-column sheet.
    fireEvent.keyDown(activeCell(), { key: 'ArrowUp' });
    fireEvent.keyDown(activeCell(), { key: 'ArrowRight' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Row 1, column A, merged across 2 columns, Title');
  });

  it('switches sheets through the registered sheet API', async () => {
    stubVault();
    const { announce, sheetRef } = renderSheet();
    await screen.findByLabelText('Row 1, column A, Rent');
    expect(sheetRef.current).not.toBeNull();
    expect(sheetRef.current?.nextSheet()).toBe(true);
    expect(await screen.findByLabelText('Row 1, column A, merged across 2 columns, Title')).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Sheet Merged.');
    expect(sheetRef.current?.nextSheet()).toBe(true);
    expect(await screen.findByLabelText('Row 1, column A, Only')).toBeInTheDocument();
    expect(sheetRef.current?.nextSheet()).toBe(true);
    expect(await screen.findByLabelText('Row 1, column A, Rent')).toBeInTheDocument();
    expect(sheetRef.current?.previousSheet()).toBe(true);
    expect(await screen.findByLabelText('Row 1, column A, Only')).toBeInTheDocument();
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
    await screen.findByLabelText('Row 1, column A, x');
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
    render(
      <AttachmentView
        preview={{ path, kind: '.a11ysheet', text: '' }}
        alt=""
        onSaveAlt={vi.fn()}
        onExternal={vi.fn()}
        announce={announce}
        onSpreadsheetFileCreated={vi.fn()}
      />,
    );
    return { announce };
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

  it('moves focus back to the active cell when the hidden tab is shown again', async () => {
    // The attachment tab stays mounted while another tab is shown, so
    // reopening a spreadsheet never remounts it: the view watches its
    // own visibility and refocuses when it is shown again.
    const captured: { callback: IntersectionObserverCallback | null } = { callback: null };
    class MockIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        captured.callback = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal(
      'IntersectionObserver',
      MockIntersectionObserver as unknown as typeof IntersectionObserver,
    );
    renderBlank();
    const a1 = await screen.findByLabelText('Row 1, column A, empty');
    expect(a1).toHaveFocus();
    // The tab is hidden while another tab is shown and focus leaves
    // the grid; showing the tab again moves focus back to the cell.
    a1.blur();
    expect(a1).not.toHaveFocus();
    const observer = null as unknown as IntersectionObserver;
    captured.callback?.([{ isIntersecting: false } as IntersectionObserverEntry], observer);
    captured.callback?.([{ isIntersecting: true } as IntersectionObserverEntry], observer);
    expect(a1).toHaveFocus();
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
