import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';

// Regression tests for the 1.9.37 retest verdict: Shift+Insert+C and
// Shift+Insert+R did nothing in a spreadsheet. Header assignment is
// now Alt+Shift+C (current row becomes the header row) and
// Alt+Shift+R (current column becomes the header column), grid-local
// and the same on Windows and Mac; the Windows keyboard hook that
// caught the NVDA chords is gone.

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

function stubBridge(vaultOverrides: Record<string, unknown> = {}) {
  vi.stubGlobal('a11yNotebook', {
    vault: {
      readSpreadsheet: vi.fn(async () => structuredClone(workbook)),
      saveSpreadsheet: vi.fn(async () => undefined),
      saveSpreadsheetAsXlsx: vi.fn(async () => 'Budget.xlsx'),
      ...vaultOverrides,
    },
  });
}

function renderSheet() {
  const announce = vi.fn();
  render(
    <AttachmentView
      preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
      alt=""
      onSaveAlt={vi.fn()}
      onExternal={vi.fn()}
      announce={announce}
      onSpreadsheetFileCreated={vi.fn()}
    />,
  );
  return { announce };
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

/** Header confirmations land in the assertive region, delayed past the cell readout. */
async function expectAssertive(message: string) {
  const region = await screen.findByText(message);
  expect(region).toHaveAttribute('aria-live', 'assertive');
}

const altShiftC = { key: 'C', code: 'KeyC', altKey: true, shiftKey: true };
const altShiftR = { key: 'R', code: 'KeyR', altKey: true, shiftKey: true };

describe('Alt+Shift header shortcuts in the spreadsheet', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('Alt+Shift+C makes the current row the header row, announces, and saves it', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubBridge({ saveSpreadsheetHeaders });
    renderSheet();
    const b2 = await screen.findByLabelText('300, B2');
    fireEvent.click(b2);
    expect(document.activeElement).toHaveAttribute('aria-label', '300, B2');
    fireEvent.keyDown(b2, altShiftC);
    await expectAssertive('Row 2 is now the header row.');
    expect(saveSpreadsheetHeaders).toHaveBeenCalledWith('Sheets/Budget.xlsx', {
      Budget: { row: 1 },
    });
    // Row 2 is the header row now; column A is still the automatic header column.
    expect(cellDescription('300, B2')).toBe('Column header');
    expect(cellDescription('Food, A2')).toBe('Column header, Row header');
    expect(cellDescription('Rent, A1')).toBe('Row header');
    // The shortcut never starts an edit: no editor input appears, and
    // focus stays on the cell.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute('aria-label', '300, B2');
  });

  it('Alt+Shift+R makes the current column the header column, announces, and saves it', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubBridge({ saveSpreadsheetHeaders });
    renderSheet();
    const c1 = await screen.findByLabelText('Note, C1');
    fireEvent.click(c1);
    fireEvent.keyDown(c1, altShiftR);
    await expectAssertive('Column C is now the header column.');
    expect(saveSpreadsheetHeaders).toHaveBeenCalledWith('Sheets/Budget.xlsx', {
      Budget: { column: 2 },
    });
    expect(cellDescription('Note, C1')).toBe('Column header, Row header');
    expect(cellDescription('empty, C2')).toBe('Row header');
    expect(cellDescription('Food, A2')).toBeUndefined();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('assigns on Mac-shaped events, where Option+Shift types Ç and ‰', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubBridge({ saveSpreadsheetHeaders });
    renderSheet();
    const b2 = await screen.findByLabelText('300, B2');
    fireEvent.click(b2);
    fireEvent.keyDown(b2, { key: 'Ç', code: 'KeyC', altKey: true, shiftKey: true });
    await expectAssertive('Row 2 is now the header row.');
    fireEvent.keyDown(b2, { key: '‰', code: 'KeyR', altKey: true, shiftKey: true });
    await expectAssertive('Column B is now the header column.');
    expect(saveSpreadsheetHeaders).toHaveBeenLastCalledWith('Sheets/Budget.xlsx', {
      Budget: { row: 1, column: 1 },
    });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('plain Shift+C still types a capital, and Alt+C or Ctrl+Alt+Shift+C assign nothing', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubBridge({ saveSpreadsheetHeaders });
    const { announce } = renderSheet();
    const a1 = await screen.findByLabelText('Rent, A1');
    fireEvent.click(a1);
    fireEvent.keyDown(a1, { key: 'C', code: 'KeyC', altKey: true });
    fireEvent.keyDown(a1, { ...altShiftC, ctrlKey: true });
    expect(announce).not.toHaveBeenCalled();
    expect(saveSpreadsheetHeaders).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    // Typing a capital is just Shift+letter: it starts editing with it.
    fireEvent.keyDown(a1, { key: 'C', code: 'KeyC', shiftKey: true });
    expect(screen.getByRole('textbox', { name: 'Rent, A1' })).toHaveValue('C');
  });

  it('does nothing while a cell edit is open', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubBridge({ saveSpreadsheetHeaders });
    const { announce } = renderSheet();
    const b2 = await screen.findByLabelText('300, B2');
    fireEvent.click(b2);
    fireEvent.keyDown(b2, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: '300, B2' });
    fireEvent.keyDown(editor, altShiftC);
    fireEvent.keyDown(editor, altShiftR);
    expect(announce).not.toHaveBeenCalled();
    expect(saveSpreadsheetHeaders).not.toHaveBeenCalled();
    // The edit is still open and untouched.
    expect(screen.getByRole('textbox', { name: '300, B2' })).toHaveValue('300');
  });

  it('does nothing when the spreadsheet grid does not have focus', async () => {
    const saveSpreadsheetHeaders = vi.fn(async () => undefined);
    stubBridge({ saveSpreadsheetHeaders });
    const { announce } = renderSheet();
    await screen.findByLabelText('Rent, A1');
    const save = screen.getByRole('button', { name: /Save spreadsheet/ });
    save.focus();
    fireEvent.keyDown(save, altShiftC);
    fireEvent.keyDown(save, altShiftR);
    expect(announce).not.toHaveBeenCalled();
    expect(saveSpreadsheetHeaders).not.toHaveBeenCalled();
  });
});
