import { useRef, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import { createStatusAnnouncer, type StatusAnnouncer } from '../renderer/status-announcer';
import { blankSpreadsheetWorkbook, type SpreadsheetWorkbook } from '../shared/spreadsheet';
import type { HeaderSpeechMode } from '../shared/spreadsheet-grid';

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

function renderSheet(headerSpeech?: HeaderSpeechMode) {
  const announce = vi.fn();
  const sheetRef = { current: null as { nextSheet: () => boolean; previousSheet: () => boolean } | null };
  const saveRef = { current: null as (() => Promise<void>) | null };
  const { unmount } = render(
    <AttachmentView
      preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
      alt=""
      onSaveAlt={vi.fn()}
      onExternal={vi.fn()}
      announce={announce}
      spreadsheetSaveRef={saveRef}
      spreadsheetSheetRef={sheetRef}
      onSpreadsheetFileCreated={vi.fn()}
      headerSpeech={headerSpeech}
    />,
  );
  return { announce, sheetRef, saveRef, unmount };
}

/**
 * The same sheet wired to the real shared announcer and a live region,
 * the way App.tsx wires it: the announcer clears the region and sets
 * the message after a short delay, so a mocked announce cannot prove
 * the message survives that path.
 */
function renderSheetWithRealAnnouncer() {
  function Harness() {
    const [message, setMessage] = useState('Ready');
    const announcerRef = useRef<StatusAnnouncer | null>(null);
    if (announcerRef.current === null) {
      announcerRef.current = createStatusAnnouncer(setMessage);
    }
    return (
      <>
        <p role="status">{message}</p>
        <AttachmentView
          preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
          alt=""
          onSaveAlt={vi.fn()}
          onExternal={vi.fn()}
          announce={announcerRef.current}
          onSpreadsheetFileCreated={vi.fn()}
        />
      </>
    );
  }
  render(<Harness />);
  return { status: screen.getByRole('status') };
}

function activeCell() {
  return document.activeElement as HTMLElement;
}

// jsdom has no system clipboard, so copy/paste tests that exercise
// the clipboard path stub one in; the afterEach below removes it.
function stubWorkingClipboard() {
  let text = '';
  const clipboard = {
    writeText: vi.fn(async (value: string) => {
      text = value;
    }),
    readText: vi.fn(async () => text),
  };
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
  return clipboard;
}

/** Confirmations land in a polite role="status" region, set ~450 ms after focus returns. */
async function expectConfirmation(message: string) {
  const region = await screen.findByText(message);
  expect(region).toHaveAttribute('role', 'status');
  expect(region).toHaveAttribute('aria-live', 'polite');
}

describe('spreadsheet grid', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });

  it('renders a grid with roving tabindex and labelled cells', async () => {
    stubVault();
    renderSheet();
    expect(await screen.findByRole('grid', { name: 'Budget — 3 rows' })).toBeInTheDocument();
    const a1 = screen.getByLabelText('Rent, A1');
    expect(a1).toHaveAttribute('tabindex', '0');
    // Concise header speech (the default): the corner cell is a
    // plain grid cell like every other, keeping only its bold
    // header styling; the changed header folds into the name.
    expect(a1.tagName).toBe('TD');
    expect(a1).toHaveAttribute('role', 'gridcell');
    expect(a1).toHaveClass('spreadsheet-header-cell');
    expect(screen.getByLabelText('300, B2').getAttribute('role')).toBe('gridcell');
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
    expect(activeCell()).toHaveAttribute('aria-label', 'Food, 300, B2');
    fireEvent.keyDown(activeCell(), { key: 'End' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, empty, C2');
    fireEvent.keyDown(activeCell(), { key: 'Home' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Food, A2');
    fireEvent.keyDown(activeCell(), { key: 'End', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Total, empty, C3');
    fireEvent.keyDown(activeCell(), { key: 'Home', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
    // Arrow keys stop at the edges instead of leaving the sheet.
    fireEvent.keyDown(activeCell(), { key: 'ArrowUp' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
  });

  it('moves by page, and Tab in the last column adds a column instead of wrapping', async () => {
    stubVault();
    renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'PageDown' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Total, row 3');
    fireEvent.keyDown(activeCell(), { key: 'PageUp' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
    fireEvent.keyDown(activeCell(), { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', '1200, B1');
    fireEvent.keyDown(activeCell(), { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, C1');
    // Tab in the last column grows the sheet; it no longer wraps to
    // the next row's first cell.
    fireEvent.keyDown(activeCell(), { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, D1');
    // The new column's letter is visual only (hidden from assistive
    // technology), so assert its text rather than a header role.
    const grid = screen.getByRole('grid', { name: 'Budget — 3 rows' });
    expect(within(grid).getByText('D')).toBeInTheDocument();
    fireEvent.keyDown(activeCell(), { key: 'Tab', shiftKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, C1');
  });

  it('Enter moves to the first column of the next row', async () => {
    stubVault();
    renderSheet();
    const b1 = await screen.findByLabelText('1200, B1');
    b1.focus();
    fireEvent.keyDown(b1, { key: 'Enter' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Food, row 2');
    fireEvent.keyDown(activeCell(), { key: 'Enter' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Total, row 3');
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
    expect(screen.getByLabelText('Total, 1500, B3, formula')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Rent, A1')).toHaveAttribute('aria-selected', 'false');
  });

  it('selects the whole sheet with Ctrl+A and announces its size', async () => {
    stubVault();
    const { announce } = renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'a', ctrlKey: true });
    expect(screen.getByLabelText('Rent, A1')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('1500, B3, formula')).toHaveAttribute('aria-selected', 'true');
    expect(announce).toHaveBeenCalledWith('Entire sheet selected. A1 to C3, 3 rows by 3 columns.');
  });

  it('Ctrl+A reaches the status live region through the shared announcer and stays there', async () => {
    // The mocked announce above only proves the grid calls announce.
    // This wires the real announcer (the one the app passes in) to a
    // live region and proves the Ctrl+A message lands in it and is not
    // cleared or overwritten afterwards: that is the path Tristen
    // heard nothing on in the 1.9.34 retest.
    stubVault();
    const { status } = renderSheetWithRealAnnouncer();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'a', ctrlKey: true });
    await vi.waitFor(() => expect(status).toHaveTextContent('Entire sheet selected. A1 to C3, 3 rows by 3 columns.'));
    // The announcement is the last status write of the interaction:
    // nothing after it clears or replaces it before a screen reader
    // can read it.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(status).toHaveTextContent('Entire sheet selected. A1 to C3, 3 rows by 3 columns.');
  });

  it('Delete clears the focused cell and Ctrl+Z restores it; Backspace clears too', async () => {
    stubVault();
    const { announce } = renderSheet();
    const b1 = await screen.findByLabelText('1200, B1');
    fireEvent.click(b1);
    fireEvent.keyDown(b1, { key: 'Delete' });
    expect(screen.getByLabelText('empty, B1')).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Cleared B1.');
    fireEvent.keyDown(activeCell(), { key: 'z', ctrlKey: true });
    expect(screen.getByLabelText('1200, B1')).toBeInTheDocument();
    const a1 = screen.getByLabelText('Rent, A1');
    fireEvent.click(a1);
    fireEvent.keyDown(a1, { key: 'Backspace' });
    expect(screen.getByLabelText('empty, A1')).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Cleared A1.');
    // Deleting an already-empty cell says so instead of recording an undo step.
    const c2 = screen.getByLabelText('empty, C2');
    fireEvent.click(c2);
    fireEvent.keyDown(c2, { key: 'Delete' });
    expect(announce).toHaveBeenCalledWith('C2 is already empty.');
  });

  it('Delete clears a selected range', async () => {
    stubVault();
    const { announce } = renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(activeCell(), { key: 'Delete' });
    expect(screen.getByLabelText('empty, A1')).toBeInTheDocument();
    expect(screen.getByLabelText('empty, B1')).toBeInTheDocument();
    expect(screen.getByLabelText('Note, C1')).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Cleared A1 to B1.');
  });

  it('copies and pastes cells inside the sheet', async () => {
    stubWorkingClipboard();
    stubVault();
    const { announce } = renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(activeCell(), { key: 'c', ctrlKey: true });
    await vi.waitFor(() => expect(announce).toHaveBeenCalledWith('Copied A1 to B1.'));
    // A plain arrow collapses the range; move to A3 and paste there.
    fireEvent.keyDown(activeCell(), { key: 'ArrowDown' });
    fireEvent.keyDown(activeCell(), { key: 'ArrowLeft' });
    fireEvent.keyDown(activeCell(), { key: 'ArrowDown' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Total, row 3');
    fireEvent.keyDown(activeCell(), { key: 'v', ctrlKey: true });
    expect(await screen.findByLabelText('Rent, A3')).toBeInTheDocument();
    expect(screen.getByLabelText('Rent, 1200, B3')).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Pasted A3 to B3.');
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, 1200, B3');
    // The paste is undoable.
    fireEvent.keyDown(activeCell(), { key: 'z', ctrlKey: true });
    expect(screen.getByLabelText('Total, A3')).toBeInTheDocument();
    expect(screen.getByLabelText('1500, B3, formula')).toBeInTheDocument();
  });

  it('cuts a cell and pastes it elsewhere', async () => {
    stubWorkingClipboard();
    stubVault();
    const { announce } = renderSheet();
    const b1 = await screen.findByLabelText('1200, B1');
    fireEvent.click(b1);
    fireEvent.keyDown(b1, { key: 'x', ctrlKey: true });
    expect(await screen.findByLabelText('empty, B1')).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Cut B1.');
    const c3 = screen.getByLabelText('empty, C3');
    fireEvent.click(c3);
    fireEvent.keyDown(c3, { key: 'v', ctrlKey: true });
    expect(await screen.findByLabelText('Total, 1200, C3')).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Pasted C3.');
  });

  it('copies through the main-process clipboard bridge when it is present', async () => {
    stubVault();
    const written: string[] = [];
    (window.a11yNotebook as unknown as Record<string, unknown>).clipboard = {
      writeText: vi.fn(async (text: string) => {
        written.push(text);
      }),
      readText: vi.fn(async () => written.at(-1) ?? ''),
    };
    const { announce } = renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'c', ctrlKey: true });
    await vi.waitFor(() => expect(announce).toHaveBeenCalledWith('Copied A1.'));
    expect(written).toEqual(['Rent']);
    // Paste it back at A2 through the bridge.
    fireEvent.keyDown(activeCell(), { key: 'ArrowDown' });
    fireEvent.keyDown(activeCell(), { key: 'v', ctrlKey: true });
    expect(await screen.findByLabelText('Rent, A2')).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Pasted A2.');
  });

  it('copies and pastes through the in-app fallback when the system clipboard is unavailable', async () => {
    stubVault();
    const { announce } = renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'c', ctrlKey: true });
    await vi.waitFor(() =>
      expect(announce).toHaveBeenCalledWith(
        'Copied A1. The system clipboard is unavailable, so this copy can only be pasted inside this spreadsheet.',
      ),
    );
    fireEvent.keyDown(activeCell(), { key: 'ArrowDown' });
    fireEvent.keyDown(activeCell(), { key: 'v', ctrlKey: true });
    expect(await screen.findByLabelText('Rent, A2')).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith('Pasted A2.');
  });

  it('pastes with nothing copied says so', async () => {
    stubVault();
    const { announce } = renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'v', ctrlKey: true });
    await vi.waitFor(() => expect(announce).toHaveBeenCalledWith('Nothing to paste.'));
    expect(screen.getByLabelText('Rent, A1')).toBeInTheDocument();
  });

  it('an arrow key after typing commits and leaves the cell, while F2 keeps the arrows for editing', async () => {
    stubVault();
    renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'x' });
    const typed = screen.getByRole('textbox');
    expect(typed).toHaveValue('x');
    fireEvent.change(typed, { target: { value: 'xray' } });
    fireEvent.keyDown(typed, { key: 'ArrowRight' });
    expect(screen.getByLabelText('xray, A1')).toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', '1200, B1');
    // F2 opens the same cell for editing; the arrow moves the caret
    // inside the input instead of leaving the cell.
    fireEvent.keyDown(activeCell(), { key: 'F2' });
    const f2Editor = screen.getByRole('textbox');
    expect(f2Editor).toHaveValue('1200');
    fireEvent.keyDown(f2Editor, { key: 'ArrowLeft' });
    expect(screen.getByRole('textbox')).toBe(f2Editor);
    expect(document.activeElement).toBe(f2Editor);
    // The editing cell renders as a td until commit, so the editor
    // and its caret never remount; in concise mode it is a plain
    // grid cell before, during, and after the edit.
    expect(screen.getByRole('gridcell', { name: '1200, B1' })).toBeInTheDocument();
    fireEvent.keyDown(f2Editor, { key: 'Escape' });
    expect(screen.getByRole('gridcell', { name: '1200, B1' })).toBeInTheDocument();
  });

  it('Tab and Shift+Tab in the editor save and move to the next and previous cells', async () => {
    stubVault();
    renderSheet();
    const b1 = await screen.findByLabelText('1200, B1');
    fireEvent.click(b1);
    fireEvent.keyDown(b1, { key: 'F2' });
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '1300' } });
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(screen.getByLabelText('1300, B1')).toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, C1');
    fireEvent.keyDown(activeCell(), { key: 'F2' });
    const second = screen.getByRole('textbox');
    fireEvent.change(second, { target: { value: 'Memo' } });
    fireEvent.keyDown(second, { key: 'Tab', shiftKey: true });
    expect(screen.getByLabelText('Memo, C1')).toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', '1300, B1');
  });

  it('clicking sets the active cell and Shift+click extends the range', async () => {
    stubVault();
    renderSheet();
    const b2 = await screen.findByLabelText('300, B2');
    fireEvent.click(b2);
    expect(activeCell()).toHaveAttribute('aria-label', 'Food, 300, B2');
    const c3 = screen.getByLabelText('empty, C3');
    fireEvent.click(c3, { shiftKey: true });
    expect(screen.getByLabelText('300, B2')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Total, empty, C3')).toHaveAttribute('aria-selected', 'true');
  });

  it('edits with F2, commits with Enter to the first column of the next row, cancels with Escape', async () => {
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
    // Enter from the editor lands where navigation Enter lands:
    // the first column of the next row, not the cell below.
    expect(activeCell()).toHaveAttribute('aria-label', 'Food, row 2');
    // Escape restores the prior value.
    fireEvent.keyDown(activeCell(), { key: 'F2' });
    const second = screen.getByRole('textbox');
    fireEvent.change(second, { target: { value: '9999' } });
    fireEvent.keyDown(second, { key: 'Escape' });
    expect(screen.getByLabelText('Food, row 2')).toBeInTheDocument();
    expect(screen.queryByLabelText('9999, A2')).not.toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', 'Food, row 2');
  });

  it('Enter from the editor in the last row grows a row and lands in its first cell', async () => {
    stubVault();
    const { announce } = renderSheet();
    const b3 = await screen.findByLabelText('1500, B3, formula');
    fireEvent.click(b3);
    fireEvent.keyDown(b3, { key: 'F2' });
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '1600' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByLabelText('1600, B3')).toBeInTheDocument();
    // The grown trailing blank row keeps its column header (1.9.45).
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, empty, A4');
    // No growth announcement races the landing readout (1.9.44).
    expect(announce).not.toHaveBeenCalledWith('Row 4 added.');
    // One undo step removes the edit and the grown row's content.
    fireEvent.keyDown(activeCell(), { key: 'z', ctrlKey: true });
    expect(screen.getByLabelText('Total, 1500, B3, formula')).toBeInTheDocument();
    expect(screen.queryByLabelText('1600, B3')).not.toBeInTheDocument();
  });

  it('Ctrl+S mid-edit commits the edit first and saves the committed text', async () => {
    stubVault();
    const { announce, saveRef } = renderSheet();
    const b1 = await screen.findByLabelText('1200, B1');
    fireEvent.click(b1);
    fireEvent.keyDown(b1, { key: 'F2' });
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '1300' } });
    // The edit is still open and nothing else has dirtied the sheet:
    // the save must commit it and write 1300, not the old 1200.
    await act(async () => {
      await saveRef.current!();
    });
    const saveSpreadsheet = window.a11yNotebook!.vault.saveSpreadsheet as ReturnType<typeof vi.fn>;
    expect(saveSpreadsheet).toHaveBeenCalledTimes(1);
    const saved = saveSpreadsheet.mock.calls[0][1] as SpreadsheetWorkbook;
    expect(saved.sheets[0].rows[0][1].text).toBe('1300');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByLabelText('1300, B1')).toHaveFocus();
    expect(announce).toHaveBeenCalledWith('Saved Budget.xlsx.');
  });

  it('Ctrl+S with an unchanged open edit on a clean sheet writes nothing', async () => {
    stubVault();
    const { saveRef } = renderSheet();
    const b1 = await screen.findByLabelText('1200, B1');
    fireEvent.click(b1);
    fireEvent.keyDown(b1, { key: 'F2' });
    expect(screen.getByRole('textbox')).toHaveValue('1200');
    await act(async () => {
      await saveRef.current!();
    });
    expect(window.a11yNotebook!.vault.saveSpreadsheet).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByLabelText('1200, B1')).toHaveFocus();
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

  it('a shifted letter types a capital in the cell', async () => {
    stubVault();
    renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    // Typing a capital is just Shift+letter — no NVDA key involved —
    // so it starts editing with the capital, including the C and R
    // that the NVDA header commands use with the Insert key held.
    fireEvent.keyDown(a1, { key: 'C', shiftKey: true });
    expect(screen.getByRole('textbox')).toHaveValue('C');
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    const a1Again = screen.getByLabelText('Rent, A1');
    a1Again.focus();
    fireEvent.keyDown(a1Again, { key: 'R', shiftKey: true });
    expect(screen.getByRole('textbox')).toHaveValue('R');
  });

  it('an NVDA-modifier chord never starts editing', async () => {
    stubVault();
    renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    // NVDA+Shift+C and NVDA+Shift+R have no binding in a web page, so
    // in focus mode NVDA passes them through. The chord includes the
    // Insert (NVDA) key, so holding it plus a shifted letter is a
    // chord, not typing — the grid must leave the cell alone.
    fireEvent.keyDown(window, { key: 'Insert' });
    fireEvent.keyDown(a1, { key: 'C', shiftKey: true });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
    fireEvent.keyDown(a1, { key: 'R', shiftKey: true });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
    fireEvent.keyDown(a1, { key: 'c' });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.keyUp(window, { key: 'Insert' });
    // Releasing the modifier restores typing, and a shifted symbol —
    // no screen-reader command uses one — still starts editing.
    fireEvent.keyDown(a1, { key: 'c' });
    const typed = screen.getByRole('textbox');
    expect(typed).toHaveValue('c');
    fireEvent.keyDown(typed, { key: 'Escape' });
    const a1Again = screen.getByLabelText('Rent, A1');
    a1Again.focus();
    fireEvent.keyDown(a1Again, { key: '$', shiftKey: true });
    expect(screen.getByRole('textbox')).toHaveValue('$');
  });

  it('double-click edits, and Shift+Enter commits and moves up', async () => {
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
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, row 2');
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
    expect(activeCell()).toHaveAttribute('aria-label', 'Total, row 3');
    // From the empty C2, Ctrl+Up lands on the first filled cell above.
    fireEvent.keyDown(activeCell(), { key: 'ArrowUp' });
    fireEvent.keyDown(activeCell(), { key: 'ArrowRight' });
    fireEvent.keyDown(activeCell(), { key: 'ArrowRight' });
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, empty, C2');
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

describe('spreadsheet headers (standard header speech)', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** The header description a screen reader announces for a cell, or undefined when it has none. */
  function cellDescription(name: string): string | undefined {
    const cell = screen.getByLabelText(name);
    const ids = cell.getAttribute('aria-describedby');
    if (!ids) return undefined;
    return ids
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(', ');
  }

  it('hides the letter header row and row-number column from assistive technology, and exposes the sheet’s own headers', async () => {
    stubVault();
    renderSheet('standard');
    const grid = await screen.findByRole('grid', { name: 'Budget — 3 rows' });
    // The letter header row and the row-number column are visual only:
    // their thead and row-number cells are aria-hidden, so a screen
    // reader never hears a letter or number on top of a cell's own
    // coordinate.
    expect(grid.querySelector('thead')).toHaveAttribute('aria-hidden', 'true');
    expect(within(grid).getByText('C')).toBeInTheDocument();
    expect(within(grid).getByText('1')).toBeInTheDocument();
    // The sheet's own headers are real columnheaders and rowheaders:
    // row 1 heads the columns, column A heads the rows, the corner
    // cell is the column header for column A.
    expect(within(grid).getAllByRole('columnheader')).toHaveLength(3);
    expect(within(grid).getAllByRole('rowheader')).toHaveLength(2);
    // Header contract: header cells are th elements with header
    // roles and no scope, data cells are td, and no cell carries a
    // headers attribute — describedby names the headers instead.
    for (const header of within(grid).getAllByRole('columnheader')) {
      expect(header.tagName).toBe('TH');
      expect(header).not.toHaveAttribute('scope');
    }
    for (const header of within(grid).getAllByRole('rowheader')) {
      expect(header.tagName).toBe('TH');
      expect(header).not.toHaveAttribute('scope');
    }
    expect(screen.getByLabelText('300, B2').tagName).toBe('TD');
    expect(grid.querySelectorAll('[headers]')).toHaveLength(0);
    // A body cell describes both its headers, column then row.
    expect(cellDescription('300, B2')).toBe('Column header: 1200, Row header: Food');
    expect(screen.getByLabelText('300, B2')).toHaveAttribute('aria-label', '300, B2');
  });

  it('describes each data cell with the headers that head it, so the header text is announced on entering the cell', async () => {
    stubVault();
    renderSheet('standard');
    await screen.findByLabelText('Rent, A1');
    // A data cell describes its column header, then its row header.
    expect(cellDescription('300, B2')).toBe('Column header: 1200, Row header: Food');
    expect(cellDescription('1500, B3, formula')).toBe('Column header: 1200, Row header: Total');
    // A header cell describes only its perpendicular header, after
    // its own flag; the corner describes neither.
    expect(cellDescription('1200, B1')).toBe('Column header, Row header: Rent');
    expect(cellDescription('Food, A2')).toBe('Row header, Column header: Rent');
    expect(cellDescription('Rent, A1')).toBe('Column header, Row header');
  });

  it('detects the first text row and column as headers and identifies them to the screen reader', async () => {
    stubVault();
    renderSheet('standard');
    await screen.findByLabelText('Rent, A1');
    // Header row 1, header column A: the corner cell is both.
    expect(cellDescription('Rent, A1')).toBe('Column header, Row header');
    expect(cellDescription('1200, B1')).toBe('Column header, Row header: Rent');
    expect(cellDescription('Note, C1')).toBe('Column header, Row header: Rent');
    expect(cellDescription('Food, A2')).toBe('Row header, Column header: Rent');
    expect(cellDescription('Total, A3')).toBe('Row header, Column header: Rent');
    expect(cellDescription('300, B2')).toBe('Column header: 1200, Row header: Food');
    expect(cellDescription('1500, B3, formula')).toBe('Column header: 1200, Row header: Total');
    // Header cells are bold as well as announced.
    expect(screen.getByLabelText('Rent, A1')).toHaveClass('spreadsheet-header-cell');
    expect(screen.getByLabelText('300, B2')).not.toHaveClass('spreadsheet-header-cell');
  });

  it('re-assigns the header row from the keyboard context menu', async () => {
    stubVault();
    renderSheet('standard');
    const b2 = await screen.findByLabelText('300, B2');
    b2.focus();
    fireEvent.keyDown(b2, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Spreadsheet cell actions' });
    expect(within(menu).getByRole('menuitem', { name: 'Set row 2 as header row' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Set column B as header column' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Reset automatic headers' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    // The first item (Insert row above) has focus; activate the
    // header item with Enter.
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: 'Insert row above' }));
    const setHeader = within(menu).getByRole('menuitem', { name: 'Set row 2 as header row' });
    setHeader.focus();
    fireEvent.keyDown(setHeader, { key: 'Enter' });
    expect(screen.queryByRole('menu', { name: 'Spreadsheet cell actions' })).not.toBeInTheDocument();
    await expectConfirmation('Row 2 is now a header row. Header rows are rows 1 and 2.');
    // Row 2 is a header row now and row 1 stays one; column A is
    // still the automatic header column.
    expect(cellDescription('Food, A2')).toBe('Column header, Row header');
    expect(cellDescription('300, B2')).toBe('Column header, Row header: Food');
    expect(cellDescription('Rent, A1')).toBe('Column header, Row header');
    expect(cellDescription('1200, B1')).toBe('Column header, Row header: Rent');
    // Focus returns to the cell the menu was opened for.
    expect(activeCell()).toHaveAttribute('aria-label', '300, B2');
  });

  it('re-assigns the header column from the right-click menu and resets to automatic', async () => {
    stubVault();
    renderSheet('standard');
    const c1 = await screen.findByLabelText('Note, C1');
    fireEvent.contextMenu(c1, { clientX: 40, clientY: 60 });
    const menu = screen.getByRole('menu', { name: 'Spreadsheet cell actions' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Set column C as header column' }));
    await expectConfirmation('Column C is now a header column. Header columns are columns A and C.');
    expect(cellDescription('Note, C1')).toBe('Column header, Row header');
    expect(cellDescription('empty, C2')).toBe('Row header, Column header: Note');
    expect(cellDescription('Food, A2')).toBe('Row header, Column header: Rent');
    expect(activeCell()).toHaveAttribute('aria-label', 'Note, C1');
    // Reset restores the automatic first row and column with text.
    fireEvent.click(screen.getByLabelText('empty, C2'));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'F10', shiftKey: true });
    const second = screen.getByRole('menu', { name: 'Spreadsheet cell actions' });
    const reset = within(second).getByRole('menuitem', { name: 'Reset automatic headers' });
    expect(reset).toHaveAttribute('aria-disabled', 'false');
    fireEvent.click(reset);
    await expectConfirmation('Automatic headers restored.');
    expect(cellDescription('Note, C1')).toBe('Column header, Row header: Rent');
    expect(cellDescription('empty, C2')).toBe('Column header: Note, Row header: Food');
    expect(cellDescription('Food, A2')).toBe('Row header, Column header: Rent');
  });

  it('Escape closes the cell menu and returns focus to the cell', async () => {
    stubVault();
    renderSheet('standard');
    const a1 = await screen.findByLabelText('Rent, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'F10', shiftKey: true });
    expect(screen.getByRole('menu', { name: 'Spreadsheet cell actions' })).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Spreadsheet cell actions' })).not.toBeInTheDocument();
    expect(activeCell()).toHaveAttribute('aria-label', 'Rent, A1');
  });

  it('keeps each sheet’s header re-assignment when switching sheets', async () => {
    stubVault();
    renderSheet('standard');
    await screen.findByLabelText('Rent, A1');
    const b2 = screen.getByLabelText('300, B2');
    fireEvent.click(b2);
    fireEvent.keyDown(b2, { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Set row 2 as header row' }));
    expect(cellDescription('300, B2')).toBe('Column header, Row header: Food');
    fireEvent.change(screen.getByLabelText('Sheet'), { target: { value: '1' } });
    await screen.findByLabelText('Title, A1, merged across 2 columns');
    expect(cellDescription('Title, A1, merged across 2 columns')).toBe('Column header, Row header');
    fireEvent.change(screen.getByLabelText('Sheet'), { target: { value: '0' } });
    await screen.findByLabelText('Rent, A1');
    expect(cellDescription('300, B2')).toBe('Column header, Row header: Food');
    expect(cellDescription('1200, B1')).toBe('Column header, Row header: Rent');
  });

  it('restores a stored header assignment on open, and saves a new assignment for the next open', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubVault({
      getSpreadsheetHeaders: vi.fn(async () => ({ Budget: { row: 1 } })),
      saveSpreadsheetHeaders,
    });
    const { unmount } = renderSheet('standard');
    // The stored assignment is in force from the open: row 2 is the
    // header row, column A is still the automatic header column.
    await screen.findByLabelText('Rent, A1');
    expect(cellDescription('300, B2')).toBe('Column header, Row header: Food');
    expect(cellDescription('Rent, A1')).toBe('Row header');
    // B1 is above the stored header row: its row header heads it,
    // and the column axis falls back to its coordinate.
    expect(cellDescription('1200, B1')).toBe('Column B, Row header: Rent');
    // Re-assigning the header column saves the whole per-sheet map.
    const c1 = screen.getByLabelText('Note, C1');
    fireEvent.contextMenu(c1, { clientX: 40, clientY: 60 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Set column C as header column' }));
    await expectConfirmation('Column C is now a header column. Header columns are columns A and C.');
    expect(saveSpreadsheetHeaders).toHaveBeenCalledWith('Sheets/Budget.xlsx', {
      Budget: { rows: [1], row: 1, columns: [0, 2], column: 0 },
    });
    // Closing and reopening the file restores the saved assignment:
    // row 2 heads the columns, column C heads the rows.
    unmount();
    stubVault({
      getSpreadsheetHeaders: vi.fn(async () => ({ Budget: { row: 1, column: 2 } })),
      saveSpreadsheetHeaders: vi.fn(async () => undefined),
    });
    renderSheet('standard');
    await screen.findByLabelText('Rent, A1');
    expect(cellDescription('Note, C1')).toBe('Row header');
    expect(cellDescription('empty, C2')).toBe('Column header, Row header');
    expect(cellDescription('Food, A2')).toBe('Column header');
    // B1 is above the header row and left of the header column, so
    // neither heads it; both axes fall back to coordinates.
    expect(cellDescription('1200, B1')).toBe('Column B, Row 1');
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

  function renderBlank(path = 'Sheets/Blank.a11ysheet', headerSpeech?: HeaderSpeechMode) {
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
        headerSpeech={headerSpeech}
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
    // The first cell exists in the DOM before the load-time focus effect
    // runs (a deferred useEffect), so wait for focus instead of asserting
    // it synchronously: under load the cell is found while focus is still
    // on <body> and the assertion flakes.
    await waitFor(() => expect(screen.getByLabelText('Rent, A1')).toHaveFocus(), { timeout: 10000 });
  });

  it('moves focus to the first cell again when a spreadsheet is reopened after a remount', async () => {
    // Inactive tabs unmount, so reopening remounts the view and the
    // load-time focus runs again: focus returns to the first cell
    // instead of staying in the Notes and Files grid.
    const { unmount } = renderBlank();
    const first = await screen.findByLabelText('empty, A1');
    await waitFor(() => expect(first).toHaveFocus(), { timeout: 10000 });
    first.blur();
    expect(first).not.toHaveFocus();
    unmount();
    renderBlank();
    const reopened = await screen.findByLabelText('empty, A1');
    await waitFor(() => expect(reopened).toHaveFocus(), { timeout: 10000 });
  });

  it('opens a blank sheet as 50 rows by 50 columns with focus on the first cell', async () => {
    renderBlank();
    const grid = await screen.findByRole('grid', { name: 'Sheet1 — 50 rows' });
    // The column letters still show on screen, but they are hidden from
    // assistive technology (see the headers tests below).
    expect(within(grid).getByText('AX')).toBeInTheDocument();
    expect(screen.getByLabelText('empty, AX50')).toBeInTheDocument();
    // Same deferred load-time focus effect as the tests above: the A1
    // cell is in the DOM before focus lands on it.
    await waitFor(() => expect(screen.getByLabelText('empty, A1')).toHaveFocus(), { timeout: 10000 });
  });

  it('Tab in the last column adds a column and moves into it', async () => {
    renderBlank();
    const last = await screen.findByLabelText('empty, AX50');
    fireEvent.click(last);
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, AY50');
    expect(screen.getByText('AY')).toBeInTheDocument();
  });

  it('a Tab-grown column states its own position instead of restarting at the first column', async () => {
    // The 1.9.34 retest: a Tab-grown column past the blank sheet's 50
    // columns was spoken as if it were A1 again. The cell's label was
    // already right ("empty, AY1"), so the position a screen reader
    // infers from the DOM is what restarted: the letter/number header
    // row and column are hidden from assistive technology and the
    // column is added dynamically, so in standard header speech
    // every row and cell states its own spreadsheet position and
    // the grid states its own size. Concise mode omits the indexes
    // (the name carries the coordinate; see header-speech-1944).
    renderBlank('Sheets/Blank.a11ysheet', 'standard');
    const grid = await screen.findByRole('grid', { name: 'Sheet1 — 50 rows' });
    expect(grid).toHaveAttribute('aria-rowcount', '50');
    expect(grid).toHaveAttribute('aria-colcount', '50');
    expect(screen.getByLabelText('empty, A1')).toHaveAttribute('aria-colindex', '1');
    expect(screen.getByLabelText('empty, AX50')).toHaveAttribute('aria-colindex', '50');
    expect(screen.getByLabelText('empty, AX50').closest('[role="row"]')).toHaveAttribute('aria-rowindex', '50');
    const last = screen.getByLabelText('empty, AX50');
    fireEvent.click(last);
    fireEvent.keyDown(last, { key: 'Tab' });
    const grown = screen.getByLabelText('empty, AY50');
    expect(grown).toHaveFocus();
    expect(grown).toHaveAttribute('aria-colindex', '51');
    expect(grown.closest('[role="row"]')).toHaveAttribute('aria-rowindex', '50');
    expect(grid).toHaveAttribute('aria-colcount', '51');
    expect(grid).toHaveAttribute('aria-rowcount', '50');
  });

  it('Enter in the last row adds a row and moves into its first cell', async () => {
    renderBlank();
    const last = await screen.findByLabelText('empty, AX50');
    fireEvent.click(last);
    fireEvent.keyDown(last, { key: 'Enter' });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, A51');
    expect(await screen.findByRole('grid', { name: 'Sheet1 — 51 rows' })).toBeInTheDocument();
  });

  it('Ctrl+A selects the whole blank sheet', async () => {
    renderBlank();
    const a1 = await screen.findByLabelText('empty, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'a', ctrlKey: true });
    expect(screen.getByLabelText('empty, AX50')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('empty, A1')).toHaveAttribute('aria-selected', 'true');
  });

  it('Tab in the last column of the editor adds a column and moves into it', async () => {
    renderBlank();
    const last = await screen.findByLabelText('empty, AX1');
    fireEvent.click(last);
    fireEvent.keyDown(last, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'empty, AX1' });
    fireEvent.change(editor, { target: { value: '9' } });
    fireEvent.keyDown(editor, { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, AY1');
    expect(screen.getByLabelText('9, AX1')).toBeInTheDocument();
    // The new column's letter is visual only (hidden from assistive
    // technology), so assert its text rather than a header role.
    const grid = screen.getByRole('grid', { name: 'Sheet1 — 50 rows' });
    expect(within(grid).getByText('AY')).toBeInTheDocument();
  });

  it('Tab and Enter grow the sheet from the cell editor too', async () => {
    renderBlank();
    const last = await screen.findByLabelText('empty, AX50');
    fireEvent.click(last);
    fireEvent.keyDown(last, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'empty, AX50' });
    fireEvent.change(editor, { target: { value: '99' } });
    fireEvent.keyDown(editor, { key: 'Tab' });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, AY50');
    expect(screen.getByLabelText('99, AX50')).toBeInTheDocument();

    const newLast = screen.getByLabelText('empty, AY50');
    fireEvent.click(newLast);
    fireEvent.keyDown(newLast, { key: 'F2' });
    const secondEditor = screen.getByRole('textbox', { name: 'empty, AY50' });
    fireEvent.change(secondEditor, { target: { value: '7' } });
    fireEvent.keyDown(secondEditor, { key: 'Enter' });
    // Enter grows the row and lands in its first column.
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, A51');
    expect(screen.getByLabelText('7, AY50')).toBeInTheDocument();
  });

  it('End reaches the last displayed column while Ctrl+End reaches the last displayed cell', async () => {
    renderBlank();
    const a1 = await screen.findByLabelText('empty, A1');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'End' });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, AX1');
    fireEvent.keyDown(activeCell(), { key: 'End', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, AX50');
    fireEvent.keyDown(activeCell(), { key: 'Home', ctrlKey: true });
    expect(activeCell()).toHaveAttribute('aria-label', 'empty, A1');
  });
});
