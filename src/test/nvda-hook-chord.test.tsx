import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';
import type { NvdaHookChordKind } from '../shared/nvda-hook';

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
  ],
  unsupportedFeatures: [],
  truncated: false,
};

function stubBridge(vaultOverrides: Record<string, unknown> = {}, bridgeOverrides: Record<string, unknown> = {}) {
  vi.stubGlobal('a11yNotebook', {
    vault: {
      readSpreadsheet: vi.fn(async () => structuredClone(workbook)),
      saveSpreadsheet: vi.fn(async () => undefined),
      saveSpreadsheetAsXlsx: vi.fn(async () => 'Budget.xlsx'),
      ...vaultOverrides,
    },
    ...bridgeOverrides,
  });
}

function renderSheet() {
  const announce = vi.fn();
  const { unmount } = render(
    <AttachmentView
      preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
      alt=""
      onSaveAlt={vi.fn()}
      onExternal={vi.fn()}
      announce={announce}
      onSpreadsheetFileCreated={vi.fn()}
    />,
  );
  return { announce, unmount };
}

/** What the screen reader hears after a cell's name: its header role, if any. */
function cellDescription(name: string): string | undefined {
  const cell = screen.getByLabelText(name);
  const ids = cell.getAttribute('aria-describedby');
  if (!ids) return undefined;
  return ids
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(', ');
}

describe('NVDA chord hook in the spreadsheet', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('assigns the header row for the active cell on the column chord', async () => {
    // A holder, not a plain variable: assigning the captured callback
    // inside the subscription would leave TypeScript narrowing a plain
    // variable to its initial null at the call below.
    const chordHandler: { current: ((kind: NvdaHookChordKind) => void) | null } = { current: null };
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubBridge(
      { saveSpreadsheetHeaders },
      {
        onNvdaHookChord: (callback: (kind: NvdaHookChordKind) => void) => {
          chordHandler.current = callback;
          return () => {
            chordHandler.current = null;
          };
        },
      },
    );
    const { announce } = renderSheet();
    const b2 = await screen.findByLabelText('300, B2');
    fireEvent.click(b2);
    expect(document.activeElement).toHaveAttribute('aria-label', '300, B2');
    // The chord arrives from the main process, not from a DOM event,
    // so the call that triggers the state update needs act().
    act(() => {
      chordHandler.current?.('column');
    });
    expect(announce).toHaveBeenCalledWith('Row 2 is now the header row.');
    expect(saveSpreadsheetHeaders).toHaveBeenCalledWith('Sheets/Budget.xlsx', {
      Budget: { row: 1 },
    });
    // Row 2 is the header row now; column A is still the automatic header column.
    expect(cellDescription('300, B2')).toBe('Column header');
    expect(cellDescription('Food, A2')).toBe('Column header, Row header');
    expect(cellDescription('Rent, A1')).toBe('Row header');
    // The chord never starts an edit: no editor input appears.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('assigns the header column for the active cell on the row chord', async () => {
    const chordHandler: { current: ((kind: NvdaHookChordKind) => void) | null } = { current: null };
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubBridge(
      { saveSpreadsheetHeaders },
      {
        onNvdaHookChord: (callback: (kind: NvdaHookChordKind) => void) => {
          chordHandler.current = callback;
          return () => {
            chordHandler.current = null;
          };
        },
      },
    );
    const { announce } = renderSheet();
    const c1 = await screen.findByLabelText('Note, C1');
    fireEvent.click(c1);
    expect(document.activeElement).toHaveAttribute('aria-label', 'Note, C1');
    // The chord arrives from the main process, not from a DOM event,
    // so the call that triggers the state update needs act().
    act(() => {
      chordHandler.current?.('row');
    });
    expect(announce).toHaveBeenCalledWith('Column C is now the header column.');
    expect(saveSpreadsheetHeaders).toHaveBeenCalledWith('Sheets/Budget.xlsx', {
      Budget: { column: 2 },
    });
    expect(cellDescription('Note, C1')).toBe('Column header, Row header');
    expect(cellDescription('empty, C2')).toBe('Row header');
    expect(cellDescription('Food, A2')).toBeUndefined();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('stops listening when the spreadsheet closes', async () => {
    const chordHandler: { current: ((kind: NvdaHookChordKind) => void) | null } = { current: null };
    stubBridge(
      {},
      {
        onNvdaHookChord: (callback: (kind: NvdaHookChordKind) => void) => {
          chordHandler.current = callback;
          return () => {
            chordHandler.current = null;
          };
        },
      },
    );
    const { unmount } = renderSheet();
    await screen.findByLabelText('Rent, A1');
    expect(chordHandler.current).not.toBeNull();
    unmount();
    // The effect cleanup ran the unsubscribe the bridge returned.
    expect(chordHandler.current).toBeNull();
  });

  it('does nothing when the bridge has no chord subscription', async () => {
    stubBridge();
    const { announce } = renderSheet();
    await screen.findByLabelText('Rent, A1');
    expect(announce).not.toHaveBeenCalled();
  });
});
