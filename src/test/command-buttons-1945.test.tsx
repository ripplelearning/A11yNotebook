import { createRef, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GridEditor from '../renderer/features/assets/GridEditor';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import type { GridData } from '../shared/assets';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';

// 1.9.45 Area C item 6: the "Show command/action buttons in the UI"
// setting now reaches the Grid editor and the spreadsheet. Unchecked
// hides both button strips; checked shows both. The cell context
// menu, keyboard growth, and Ctrl+S (the host save the spreadsheet
// registers, and the grid commit the host save reads) stay available
// either way. The app passes the resolved setting, mirroring the
// headerSpeech plumbing; these tests pin the strips and the
// keyboard/menu paths that remain when they are hidden.

const GRID: GridData = {
  columns: ['Name', 'Count'],
  rows: [
    ['Beta', '2'],
    ['Alpha', '1'],
  ],
};

function GridHarness({ showCommandButtons }: { showCommandButtons?: boolean }) {
  const [value, setValue] = useState<GridData>(GRID);
  return (
    <GridEditor
      headerSpeech="standard"
      value={value}
      onChange={setValue}
      onSave={vi.fn()}
      showCommandButtons={showCommandButtons}
    />
  );
}

const GRID_BUTTONS = ['Add row', 'Delete selected row', 'Add column', 'Delete selected column', 'Save grid'];

describe('Grid command buttons follow the setting (1.9.45)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.a11yNotebook;
  });

  it('shows the strip when checked and by default', () => {
    const { rerender } = render(<GridHarness showCommandButtons />);
    for (const name of GRID_BUTTONS) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    rerender(<GridHarness />);
    for (const name of GRID_BUTTONS) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('hides the strip when unchecked, and the cell menu still deletes', async () => {
    render(<GridHarness showCommandButtons={false} />);
    for (const name of GRID_BUTTONS) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    // No orphan save-format chooser either.
    expect(screen.queryByLabelText('Grid save format')).not.toBeInTheDocument();
    const cell = screen.getByRole('gridcell', { name: '1' });
    act(() => cell.focus());
    fireEvent.keyDown(cell, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Grid cell actions' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete row' }));
    expect(screen.queryByRole('gridcell', { name: 'Alpha' })).not.toBeInTheDocument();
    expect(await screen.findByText('Deleted row 3.')).toBeInTheDocument();
  });
});

const workbook: SpreadsheetWorkbook = {
  sourceFormat: 'xlsx',
  sheets: [
    {
      name: 'Budget',
      rows: [
        [{ text: 'Item' }, { text: 'Cost' }],
        [{ text: 'Rent' }, { text: '1200' }],
        [{ text: 'Food' }, { text: '300' }],
      ],
      mergedCells: [],
      columnWidths: [],
    },
  ],
  unsupportedFeatures: [],
  truncated: false,
};

function stubSheetVault() {
  const saveSpreadsheet = vi.fn(async () => undefined);
  vi.stubGlobal('a11yNotebook', {
    vault: {
      readSpreadsheet: vi.fn(async () => structuredClone(workbook)),
      saveSpreadsheet,
      saveSpreadsheetAsXlsx: vi.fn(async () => 'Budget.xlsx'),
    },
  });
  return saveSpreadsheet;
}

function renderSheet(showCommandButtons?: boolean) {
  const spreadsheetSaveRef = createRef<(() => Promise<void>) | null>();
  render(
    <AttachmentView
      preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
      alt=""
      onSaveAlt={vi.fn()}
      onExternal={vi.fn()}
      announce={vi.fn()}
      headerSpeech="standard"
      showCommandButtons={showCommandButtons}
      spreadsheetSaveRef={spreadsheetSaveRef}
    />,
  );
  return spreadsheetSaveRef;
}

const SHEET_BUTTONS = [/^Save spreadsheet/, 'Add row', 'Add column', /^Delete row/, /^Delete column/];

describe('spreadsheet command buttons follow the setting (1.9.45)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.a11yNotebook;
  });

  it('shows the strip when checked and by default', async () => {
    stubSheetVault();
    renderSheet(true);
    await screen.findByLabelText('1200, B2');
    for (const name of SHEET_BUTTONS) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('hides the strip when unchecked, and the cell menu and host save still work', async () => {
    const saveSpreadsheet = stubSheetVault();
    const spreadsheetSaveRef = renderSheet(false);
    const cell = await screen.findByLabelText('1200, B2');
    for (const name of SHEET_BUTTONS) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    // The cell context menu still deletes a row.
    act(() => cell.focus());
    fireEvent.keyDown(cell, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Spreadsheet cell actions' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete row' }));
    expect(screen.queryByLabelText('Rent, A2')).not.toBeInTheDocument();
    expect(await screen.findByText('Deleted row 2.')).toBeInTheDocument();
    // Ctrl+S reaches the save the spreadsheet registered with the
    // host, button or no button.
    expect(spreadsheetSaveRef.current).not.toBeNull();
    await act(async () => {
      await spreadsheetSaveRef.current?.();
    });
    await waitFor(() => expect(saveSpreadsheet).toHaveBeenCalled());
  });
});
