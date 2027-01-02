import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import GridEditor from '../renderer/features/assets/GridEditor';
import type { GridData } from '../shared/assets';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';
import { CONFIRMATION_ANNOUNCE_DELAY_MS, useConfirmationAnnouncer } from '../renderer/utils/use-assertive-announcer';

// 1.9.42 Area A: native th/scope headers, multiple tables per sheet,
// polite delayed focus-first confirmations, and insert focus
// following the original content. Speech itself is verified by
// Tristen's screen-reader retest; these tests pin the DOM inputs and
// the timing/order the mechanism depends on. Since 1.9.44 this
// describedby contract is the standard header-speech setting, so
// the harnesses below select it explicitly; the concise default
// is pinned in header-speech-1944.test.tsx.

describe('confirmation announcer timing and order', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function Harness({ order }: { order: string[] }) {
    const { confirmationMessage, announceConfirmation } = useConfirmationAnnouncer();
    return (
      <div>
        <span role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="region">
          {confirmationMessage}
        </span>
        <button
          type="button"
          onClick={(event) => {
            // The call-site contract: focus returns BEFORE queueing.
            event.currentTarget.focus();
            order.push('focus');
            announceConfirmation('Row 2 is no longer a header row. Row 1 is the header row.');
            order.push('queued');
          }}
        >
          Toggle header
        </button>
      </div>
    );
  }

  it('clears immediately, sets after 450 ms, repeats identical text, and keeps region identity', () => {
    vi.useFakeTimers();
    const order: string[] = [];
    render(<Harness order={order} />);
    const region = screen.getByTestId('region');
    const button = screen.getByRole('button', { name: 'Toggle header' });

    fireEvent.click(button);
    expect(order).toEqual(['focus', 'queued']);
    expect(region.textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(CONFIRMATION_ANNOUNCE_DELAY_MS - 1);
    });
    expect(region.textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(region.textContent).toBe('Row 2 is no longer a header row. Row 1 is the header row.');
    // Same node throughout: the region is never replaced.
    expect(screen.getByTestId('region')).toBe(region);

    // Repeating the identical confirmation clears first, then sets
    // again after the delay, so it announces again.
    fireEvent.click(button);
    expect(region.textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(CONFIRMATION_ANNOUNCE_DELAY_MS);
    });
    expect(region.textContent).toBe('Row 2 is no longer a header row. Row 1 is the header row.');
    expect(CONFIRMATION_ANNOUNCE_DELAY_MS).toBeGreaterThanOrEqual(450);
  });
});

const twoTableWorkbook: SpreadsheetWorkbook = {
  sourceFormat: 'xlsx',
  sheets: [
    {
      name: 'Budget',
      rows: [
        [{ text: 'Item' }, { text: 'Cost' }],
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

function stubSheetVault(overrides: Record<string, unknown> = {}) {
  vi.stubGlobal('a11yNotebook', {
    vault: {
      readSpreadsheet: vi.fn(async () => structuredClone(twoTableWorkbook)),
      saveSpreadsheet: vi.fn(async () => undefined),
      saveSpreadsheetAsXlsx: vi.fn(async () => 'Budget.xlsx'),
      ...overrides,
    },
  });
}

function renderSheet() {
  render(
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

function describedText(cell: HTMLElement): string {
  return (cell.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(', ');
}

describe('multiple tables in the spreadsheet', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('describes each cell with its own table headers and withholds scope', async () => {
    stubSheetVault({
      getSpreadsheetHeaders: vi.fn(async () => ({ Budget: { rows: [0, 3], columns: [0] } })),
    });
    renderSheet();
    const januaryTotal = await screen.findByLabelText('1500, B5');
    // Second table: Month/Total head it, described because scope
    // would also associate the first table's headers across the
    // blank separator row.
    expect(describedText(januaryTotal)).toBe('Column header: Total, Row header: January');
    expect(januaryTotal).not.toHaveAttribute('headers');
    const month = screen.getByLabelText('Month, A4');
    expect(month.tagName).toBe('TH');
    expect(month).not.toHaveAttribute('scope');
    // First table data describes the first table's headers.
    expect(describedText(screen.getByLabelText('1200, B2'))).toBe('Column header: Cost, Row header: Rent');
    // The blank separator row has no headers; it describes its
    // coordinates instead, so crossing it is never silent.
    expect(describedText(screen.getByLabelText('empty, B3'))).toBe('Column B, Row 3');
    // A header cell describes only its perpendicular header.
    expect(describedText(screen.getByLabelText('Total, B4'))).toBe('Column header, Row header: Month');
  });

  it('assigning a second table header row from the keyboard keeps the first', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubSheetVault({ saveSpreadsheetHeaders });
    renderSheet();
    const month = await screen.findByLabelText('Month, A4');
    fireEvent.click(month);
    fireEvent.keyDown(month, { key: 'C', code: 'KeyC', altKey: true, shiftKey: true });
    const region = await screen.findByText('Row 4 is now a header row. Header rows are rows 1 and 4.');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(saveSpreadsheetHeaders).toHaveBeenCalledWith('Sheets/Budget.xlsx', {
      Budget: { rows: [0, 3], row: 0 },
    });
    expect(screen.getByLabelText('Month, A4').tagName).toBe('TH');
    expect(describedText(screen.getByLabelText('1500, B5'))).toContain('Column header: Total');
  });
});

describe('multiple tables in the Cognitive Grid', () => {
  afterEach(() => vi.unstubAllGlobals());

  function GridHarness({ announce, path }: { announce?: (message: string) => void; path?: string }) {
    const [value, setValue] = useState<GridData>({
      columns: ['Item', 'Cost'],
      rows: [
        ['Rent', '1200'],
        ['', ''],
        ['Month', 'Total'],
        ['January', '1500'],
      ],
    });
    return <GridEditor value={value} onChange={setValue} announce={announce} path={path} headerSpeech="standard" />;
  }

  it('adds a second header row, gates Space-sort with the reason, and removes on repeat', async () => {
    const announce = vi.fn();
    render(<GridHarness announce={announce} />);
    const month = screen.getByRole('rowheader', { name: 'Month' });
    fireEvent.click(month);
    fireEvent.keyDown(month, { key: 'C', code: 'KeyC', altKey: true, shiftKey: true });
    expect(await screen.findByText('Row 4 is now a header row. Header rows are rows 1 and 4.')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Month' })).toHaveFocus();
    // The second table's data describes its own headers.
    expect(describedText(screen.getByRole('gridcell', { name: '1500' }))).toContain('Column header: Total');

    // Space-sort would scramble the other table: disabled, reason announced.
    const item = screen.getByRole('columnheader', { name: 'Column 1: Item' });
    fireEvent.click(item);
    fireEvent.keyDown(item, { key: ' ' });
    await waitFor(() => expect(announce).toHaveBeenCalledWith(expect.stringContaining('Sorting is unavailable')));
    // The Sort button is gated the same way.
    announce.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Sort column 1: Item' }));
    await waitFor(() => expect(announce).toHaveBeenCalledWith(expect.stringContaining('Sorting is unavailable')));

    // Pressing Alt+Shift+C again on the header row removes it and
    // announces the removal; sorting works again afterwards.
    const monthHeader = screen.getByRole('columnheader', { name: 'Month' });
    fireEvent.click(monthHeader);
    fireEvent.keyDown(monthHeader, { key: 'C', code: 'KeyC', altKey: true, shiftKey: true });
    expect(await screen.findByText('Row 4 is no longer a header row. Row 1 is the header row.')).toBeInTheDocument();
  });

  it('resetting headers does not wipe shared CSV dropdowns', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    vi.stubGlobal('a11yNotebook', {
      vault: {
        getSpreadsheetHeaders: vi.fn(async () => ({
          Budget: { rows: [0, 1], row: 0, dropdowns: { '1:1': ['Open', 'Done'] } },
        })),
        saveSpreadsheetHeaders,
      },
    });
    render(<GridHarness path="Data/Budget.csv" />);
    // Stored extra header row is in force after the load.
    expect(await screen.findByRole('columnheader', { name: 'Rent' })).toBeInTheDocument();
    const rent = screen.getByRole('columnheader', { name: 'Rent' });
    fireEvent.click(rent);
    fireEvent.keyDown(rent, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Grid cell actions' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Reset automatic headers' }));
    expect(await screen.findByText('Automatic headers restored.')).toBeInTheDocument();
    await waitFor(() =>
      expect(saveSpreadsheetHeaders).toHaveBeenCalledWith('Data/Budget.csv', {
        Budget: { dropdowns: { '1:1': ['Open', 'Done'] } },
      }),
    );
  });
});
