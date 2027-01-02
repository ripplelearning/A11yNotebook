import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import GlobalContextMenu from '../renderer/components/GlobalContextMenu';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import { SpreadsheetDropdownList } from '../renderer/features/previews/SpreadsheetDropdown';
import { getContextMenuCommands } from '../shared/command-registry';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';

// 1.9.45 Area B: Ctrl+S was silent in both the spreadsheet and the
// Cognitive Grid on the January 1, 2027 retest. Two definite bugs
// and one placement suspect, pinned here:
// - the spreadsheet cell menu stopped every key, Ctrl+S included
//   (the Grid cell menu already exempted it), and the app context
//   menu and the spreadsheet dropdown list did the same;
// - saveActiveNote fell through in silence when nothing took the
//   save, instead of announcing cannot-save;
// - the save-confirmation live region sat outside <main>, before
//   the menu bar, while the delete confirmations Tristen hears
//   render inside the tabpanel. The region now renders inside the
//   tabpanel, still always mounted and never hidden.
// Speech itself stays Tristen's retest; these tests settle key
// routing, region placement, and the announced text.

afterEach(() => {
  cleanup();
  delete window.a11yNotebook;
  vi.unstubAllGlobals();
});

/** Keys that reach the window, where the app's Ctrl+S handler lives. */
function windowKeys() {
  const seen: string[] = [];
  const listener = (event: KeyboardEvent) => {
    seen.push(event.key);
  };
  window.addEventListener('keydown', listener);
  return { seen, stop: () => window.removeEventListener('keydown', listener) };
}

const WORKBOOK: SpreadsheetWorkbook = {
  sourceFormat: 'xlsx',
  sheets: [
    {
      name: 'Budget',
      rows: [
        [{ text: 'Item' }, { text: 'Amount', value: 0 }],
        [{ text: 'Rent' }, { text: '1200', value: 1200 }],
      ],
      mergedCells: [],
      columnWidths: [],
    },
  ],
  unsupportedFeatures: [],
  truncated: false,
};

describe('Ctrl+S reaches the app save command with a menu open (1.9.45 Area B)', () => {
  it('spreadsheet cell menu lets Ctrl+S through and keeps other keys', async () => {
    vi.stubGlobal('a11yNotebook', {
      vault: {
        readSpreadsheet: vi.fn(async () => structuredClone(WORKBOOK)),
        saveSpreadsheet: vi.fn(async () => undefined),
        saveSpreadsheetAsXlsx: vi.fn(async () => 'Budget.xlsx'),
      },
    });
    render(
      <AttachmentView
        preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
        alt=""
        onSaveAlt={vi.fn()}
        onExternal={vi.fn()}
        announce={vi.fn()}
        announceSaveConfirmation={vi.fn()}
        spreadsheetSaveRef={{ current: null }}
        onSpreadsheetFileCreated={vi.fn()}
      />,
    );
    const cell = await screen.findByLabelText('1200, B2');
    cell.focus();
    fireEvent.keyDown(cell, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Spreadsheet cell actions' });
    const first = within(menu).getAllByRole('menuitem')[0]!;
    const keys = windowKeys();
    try {
      fireEvent.keyDown(first, { key: 's', ctrlKey: true });
      fireEvent.keyDown(first, { key: 'S', ctrlKey: true, shiftKey: true });
      // Menu keys still stay in the menu.
      fireEvent.keyDown(first, { key: 'ArrowDown' });
      fireEvent.keyDown(first, { key: 'x' });
    } finally {
      keys.stop();
    }
    expect(keys.seen).toEqual(['s', 'S']);
  });

  it('app context menu lets Ctrl+S through and keeps other keys', () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const invoker = useRef<HTMLButtonElement>(null);
      useEffect(() => setOpen(true), []);
      return (
        <>
          <button ref={invoker} type="button">
            Open actions
          </button>
          {open && invoker.current ? (
            <GlobalContextMenu
              commands={getContextMenuCommands('tree-note')}
              label="Actions for Note.md"
              x={20}
              y={30}
              invoker={invoker.current}
              disabled={new Set()}
              onClose={() => setOpen(false)}
              onSelect={vi.fn()}
            />
          ) : null}
        </>
      );
    }
    render(<Harness />);
    const menu = screen.getByRole('menu', { name: 'Actions for Note.md' });
    const first = within(menu).getAllByRole('menuitem')[0]!;
    const keys = windowKeys();
    try {
      fireEvent.keyDown(first, { key: 's', ctrlKey: true });
      fireEvent.keyDown(first, { key: 'ArrowDown' });
    } finally {
      keys.stop();
    }
    expect(keys.seen).toEqual(['s']);
  });

  it('spreadsheet dropdown list lets Ctrl+S through and keeps other keys', () => {
    render(
      <SpreadsheetDropdownList
        cellReference="C2"
        options={['Open', 'Done']}
        currentValue="Open"
        onSelect={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const list = screen.getByRole('listbox');
    const keys = windowKeys();
    try {
      fireEvent.keyDown(list, { key: 's', ctrlKey: true });
      fireEvent.keyDown(list, { key: 'ArrowDown' });
    } finally {
      keys.stop();
    }
    expect(keys.seen).toEqual(['s']);
  });
});

describe('save confirmation region and cannot-save (1.9.45 Area B)', () => {
  it('renders the save region inside the tabpanel in main content', () => {
    render(<App />);
    const region = screen.getByTestId('save-confirmation');
    // Placement parity with the heard delete confirmations, which
    // render inside the Grid/spreadsheet sections in this panel —
    // and a direct child of the panel, so no hidden workspace or
    // Focus Mode chrome can hide it.
    expect(region.closest('[role="tabpanel"]')).not.toBeNull();
    expect(region.closest('main')).not.toBeNull();
    expect(region.parentElement).toBe(region.closest('[role="tabpanel"]'));
    expect(region).toHaveAttribute('role', 'status');
    expect(region).toHaveAttribute('aria-live', 'polite');
  });

  it('announces cannot-save when Ctrl+S has nothing to save', async () => {
    render(<App />);
    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true });
    // The polite confirmation announcer sets the text after ~450 ms.
    await waitFor(
      () => expect(screen.getByTestId('save-confirmation')).toHaveTextContent('Cannot save: nothing is open to save.'),
      { timeout: 3000 },
    );
  });
});
