import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GridEditor from '../renderer/features/assets/GridEditor';
import type { GridData } from '../shared/assets';

// 1.9.41: the Cognitive Tools Grid gets full spreadsheet keyboard
// parity — type-to-edit, Enter to the next row's first column, Space-first-in-a-header
// sorts, Delete clears, Tab moves, copy/paste, undo, the cell context
// menu with insert row/column, and focus into the grid on open.
// 1.9.44: rendered with standard header speech, since these tests
// query header roles and static cell names; the concise default's
// labels are pinned in header-speech-1944.test.tsx.

const INITIAL: GridData = {
  columns: ['Name', 'Count', 'City'],
  rows: [
    ['Beta', '2', 'York'],
    ['Alpha', '1', 'Bath'],
  ],
};

function Harness({
  announce,
  path,
  openRequestVersion,
  initial = INITIAL,
}: {
  announce?: (message: string) => void;
  path?: string;
  openRequestVersion?: number;
  initial?: GridData;
}) {
  const [value, setValue] = useState<GridData>(initial);
  return (
    <GridEditor
      headerSpeech="standard"
      value={value}
      onChange={setValue}
      path={path}
      openRequestVersion={openRequestVersion}
      announce={announce}
      format="markdown"
    />
  );
}

function cell(name: string) {
  // Column A is the automatic header column, so its data cells are
  // rowheaders in standard mode; other data cells are gridcells.
  return screen.queryByRole('rowheader', { name }) ?? screen.getByRole('gridcell', { name });
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.a11yNotebook;
});

describe('Grid spreadsheet keyboard parity (1.9.41)', () => {
  it('typing starts editing seeded with the character, capitals included', () => {
    render(<Harness />);
    const beta = cell('Beta');
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'Z', shiftKey: true });
    const editor = screen.getByRole('textbox', { name: 'Edit row 1, column 1' });
    expect(editor).toHaveFocus();
    expect(editor).toHaveValue('Z');
    fireEvent.change(editor, { target: { value: 'Zulu' } });
    // Enter commits and moves to the first column of the next row.
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(cell('Zulu')).toBeInTheDocument();
    expect(cell('Alpha')).toHaveFocus();
  });

  it('a leaked screen-reader chord does not type, but Shift+letter does', () => {
    render(<Harness />);
    const beta = cell('Beta');
    act(() => beta.focus());
    // NVDA+Shift+C: the Insert modifier press reaches the page first.
    fireEvent.keyDown(window, { key: 'Insert' });
    fireEvent.keyDown(beta, { key: 'C', shiftKey: true });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.keyUp(window, { key: 'Insert' });
    // Plain Shift+C is typing a capital.
    fireEvent.keyDown(beta, { key: 'C', shiftKey: true });
    expect(screen.getByRole('textbox', { name: 'Edit row 1, column 1' })).toHaveValue('C');
  });

  it('Enter in navigation moves to the first column of the next row, growing at the bottom', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    const count = cell('2');
    act(() => count.focus());
    fireEvent.keyDown(count, { key: 'Enter' });
    expect(cell('Alpha')).toHaveFocus();
    fireEvent.keyDown(cell('Alpha'), { key: 'Enter' });
    // A new empty row was added and focus is in its first cell.
    expect(screen.getByRole('grid')).toHaveAttribute('aria-rowcount', '4');
    // 1.9.44: growth announcements are suppressed so they cannot
    // race the landing cell readout.
    expect(announce).not.toHaveBeenCalledWith('Row 4 added.');
    expect(document.activeElement).toHaveAttribute('data-row', '3');
    expect(document.activeElement).toHaveAttribute('data-column', '0');
  });

  it('F2 edit Enter moves to the next row; typing edit arrow commits and leaves; F2 arrows stay', () => {
    render(<Harness />);
    const beta = cell('Beta');
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'F2' });
    let editor = screen.getByRole('textbox', { name: 'Edit row 1, column 1' });
    expect(editor).toHaveValue('Beta');
    fireEvent.keyDown(editor, { key: 'ArrowRight' });
    expect(screen.getByRole('textbox', { name: 'Edit row 1, column 1' })).toBeInTheDocument();
    fireEvent.keyDown(editor, { key: 'Escape' });
    expect(cell('Beta')).toHaveFocus();
    fireEvent.keyDown(cell('Beta'), { key: 'x' });
    editor = screen.getByRole('textbox', { name: 'Edit row 1, column 1' });
    fireEvent.keyDown(editor, { key: 'ArrowRight' });
    expect(cell('x')).toBeInTheDocument();
    expect(cell('2')).toHaveFocus();
  });

  it('Space first in a column header sorts by that column and announces; Space elsewhere types', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    const header = screen.getByRole('columnheader', { name: 'Column 1: Name' });
    act(() => header.focus());
    fireEvent.keyDown(header, { key: ' ' });
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).getByRole('rowheader', { name: 'Alpha' })).toBeInTheDocument();
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Sorted by column A, Name, ascending.'));
    // Space again toggles to descending.
    fireEvent.keyDown(header, { key: ' ' });
    expect(header).toHaveAttribute('aria-sort', 'descending');
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Sorted by column A, Name, descending.'));
    // Space in a data cell types a space. (Beta is a row header —
    // column A automatic — so Space there sorts; see the next test.)
    const count = cell('2');
    act(() => count.focus());
    fireEvent.keyDown(count, { key: ' ' });
    expect(screen.getByRole('textbox', { name: 'Edit row 1, column 2' })).toHaveValue(' ');
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    // Space while editing types a space too (native textarea behavior:
    // the editor stays open and no sort happens).
    fireEvent.keyDown(cell('Beta'), { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'Edit row 1, column 1' });
    fireEvent.keyDown(editor, { key: ' ' });
    expect(screen.getByRole('textbox', { name: 'Edit row 1, column 1' })).toBeInTheDocument();
    expect(header).toHaveAttribute('aria-sort', 'descending');
  });

  it('Space first in a row header sorts the columns by that row', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    // Column A is the automatic header column, so Beta/Alpha are
    // row headers with no assignment step.
    const rowHeader = screen.getByRole('rowheader', { name: 'Beta' });
    act(() => rowHeader.focus());
    expect(rowHeader).toHaveFocus();
    fireEvent.keyDown(rowHeader, { key: ' ' });
    // Columns reorder by the Beta row (Beta, 2, York): Count, Name, City.
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Sorted by row 2, Beta, ascending.'));
    expect(screen.getByRole('columnheader', { name: 'Column 1: Count' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Column 2: Name' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Column 3: City' })).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    expect(
      within(rows[2])
        .getAllByRole('gridcell')
        .map((c) => c.textContent),
    ).toEqual(['Alpha', 'Bath']);
  });

  it('Delete and Backspace clear the selection; undo and redo restore it', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    const beta = cell('Beta');
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'Delete' });
    expect(screen.queryByRole('rowheader', { name: 'Beta' })).not.toBeInTheDocument();
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Cleared A2.'));
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(cell('Beta')).toBeInTheDocument();
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Undid the last grid change.'));
    fireEvent.keyDown(cell('Beta'), { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole('rowheader', { name: 'Beta' })).not.toBeInTheDocument();
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Redid the grid change.'));
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(cell('Beta'), { key: 'Backspace' });
    expect(screen.queryByRole('rowheader', { name: 'Beta' })).not.toBeInTheDocument();
  });

  it('Tab moves between cells and grows a column at the right edge', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    const beta = cell('Beta');
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'Tab' });
    expect(cell('2')).toHaveFocus();
    fireEvent.keyDown(cell('2'), { key: 'Tab', shiftKey: true });
    expect(cell('Beta')).toHaveFocus();
    const york = cell('York');
    act(() => york.focus());
    fireEvent.keyDown(york, { key: 'Tab' });
    expect(screen.getByRole('grid')).toHaveAttribute('aria-colcount', '4');
    expect(announce).not.toHaveBeenCalledWith('Column D added.');
    expect(document.activeElement).toHaveAttribute('data-column', '3');
    expect(document.activeElement).toHaveAttribute('data-row', '1');
  });

  it('Shift+Arrow extends the selection and announces the range; Ctrl+A selects all', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    const beta = cell('Beta');
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'ArrowRight', shiftKey: true });
    expect(cell('2')).toHaveAttribute('aria-selected', 'true');
    expect(cell('Beta')).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(announce).toHaveBeenCalledWith('A2 to B2, 1 row by 2 columns'));
    fireEvent.keyDown(cell('2'), { key: 'a', ctrlKey: true });
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Entire grid selected. A1 to C3, 3 rows by 3 columns.'));
  });

  it('copy, cut, and paste round-trip through the clipboard bridge', async () => {
    const announce = vi.fn();
    let clipboard = '';
    const writeText = vi.fn(async (text: string) => {
      clipboard = text;
    });
    vi.stubGlobal('a11yNotebook', {
      clipboard: { writeText, readText: vi.fn(async () => clipboard) },
    });
    render(<Harness announce={announce} />);
    const beta = cell('Beta');
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(cell('2'), { key: 'c', ctrlKey: true });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Beta\t2'));
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Copied A2 to B2.'));
    const alpha = cell('Alpha');
    act(() => alpha.focus());
    fireEvent.keyDown(alpha, { key: 'v', ctrlKey: true });
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Pasted A3 to B3.'));
    const rows = screen.getAllByRole('row');
    expect(within(rows[2]).getByRole('rowheader', { name: 'Beta' })).toBeInTheDocument();
    // Cut clears and is undoable.
    const pasted = within(rows[2]).getByRole('rowheader', { name: 'Beta' });
    fireEvent.click(pasted);
    fireEvent.keyDown(pasted, { key: 'x', ctrlKey: true });
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Cut A3.'));
    expect(within(screen.getAllByRole('row')[2]).queryByRole('rowheader', { name: 'Beta' })).not.toBeInTheDocument();
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(within(screen.getAllByRole('row')[2]).getByRole('rowheader', { name: 'Beta' })).toBeInTheDocument();
  });

  it('paste grows the grid to fit and announces the pasted range', async () => {
    const announce = vi.fn();
    vi.stubGlobal('a11yNotebook', {
      clipboard: {
        writeText: vi.fn(async () => undefined),
        readText: vi.fn(async () => 'One\tTwo\tThree\tFour\nFive\tSix\tSeven\tEight'),
      },
    });
    render(<Harness announce={announce} initial={{ columns: ['Name'], rows: [['Beta']] }} />);
    const beta = cell('Beta');
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'v', ctrlKey: true });
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Pasted A2 to D3.'));
    expect(screen.getByRole('grid')).toHaveAttribute('aria-colcount', '4');
    expect(screen.getByRole('grid')).toHaveAttribute('aria-rowcount', '3');
    expect(cell('Eight')).toBeInTheDocument();
  });

  it('the cell menu sets headers, resets them, and returns focus to the cell', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    const beta = cell('Beta');
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Grid cell actions' });
    expect(within(menu).getByRole('menuitem', { name: 'Set row 2 as header row' })).toHaveFocus();
    expect(within(menu).getByRole('menuitem', { name: 'Remove column A as header column' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Reset automatic headers' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(within(menu).getByRole('menuitem', { name: 'Insert row above' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Insert column to the left' })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Set row 2 as header row' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Beta' })).toHaveFocus();
    expect(await screen.findByText('Row 2 is now a header row. Header rows are rows 1 and 2.')).toBeInTheDocument();
    // Reset from the menu restores the columns row as header row.
    fireEvent.keyDown(screen.getByRole('columnheader', { name: 'Beta' }), { key: 'ContextMenu' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset automatic headers' }));
    expect(screen.getByRole('columnheader', { name: 'Column 1: Name' })).toBeInTheDocument();
    expect(cell('Beta')).toHaveFocus();
    expect(await screen.findByText('Automatic headers restored.')).toBeInTheDocument();
  });

  it('right-click opens the cell menu for that cell; Escape returns focus', () => {
    render(<Harness />);
    fireEvent.contextMenu(cell('1'), { clientX: 10, clientY: 10 });
    expect(screen.getByRole('menuitem', { name: 'Set row 3 as header row' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Set column B as header column' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(cell('1')).toHaveFocus();
  });

  it('Insert row above shifts content and headers down, focus follows the content, and undoes', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    // Assign row 2 as header row first: inserting above it must move
    // the assignment with its content.
    const beta = cell('Beta');
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'C', code: 'KeyC', altKey: true, shiftKey: true });
    expect(await screen.findByText('Row 2 is now a header row. Header rows are rows 1 and 2.')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('columnheader', { name: 'Beta' }), { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert row above' }));
    expect(await screen.findByText('Inserted row above')).toBeInTheDocument();
    expect(screen.getByRole('grid')).toHaveAttribute('aria-rowcount', '4');
    // Beta's row is row 3 now and still a header row.
    expect(screen.getByRole('columnheader', { name: 'Beta' })).toBeInTheDocument();
    // Focus followed the original content to row 3, never landing on
    // the new empty row 2.
    expect(document.activeElement).toHaveAttribute('data-row', '2');
    expect(document.activeElement).toHaveAttribute('data-column', '0');
    // Undo removes the inserted row and restores the header row.
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(screen.getByRole('grid')).toHaveAttribute('aria-rowcount', '3');
    expect(screen.getByRole('columnheader', { name: 'Beta' })).toBeInTheDocument();
  });

  it('Insert column to the left shifts content and headers right, focus follows, and undoes', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    // Column A is the automatic header column; inserting left of it
    // keeps the header with Beta's content in column B.
    const beta = screen.getByRole('rowheader', { name: 'Beta' });
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert column to the left' }));
    expect(await screen.findByText('Inserted column to the left')).toBeInTheDocument();
    expect(screen.getByRole('grid')).toHaveAttribute('aria-colcount', '4');
    // Beta moved to column B, is still the row header, and focus
    // followed it there.
    expect(screen.getByRole('rowheader', { name: 'Beta' })).toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute('data-column', '1');
    expect(document.activeElement).toHaveAttribute('data-row', '1');
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(screen.getByRole('grid')).toHaveAttribute('aria-colcount', '3');
    expect(screen.getByRole('rowheader', { name: 'Beta' })).toBeInTheDocument();
  });

  it('inserting above the columns row keeps the old headers as a header row, not silently demoted', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    const header = screen.getByRole('columnheader', { name: 'Column 1: Name' });
    act(() => header.focus());
    fireEvent.keyDown(header, { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert row above' }));
    expect(await screen.findByText('Inserted row above')).toBeInTheDocument();
    // The new empty row 1 is the structural columns row but not a
    // header row; the old headers, now row 2, stay header cells.
    expect(screen.queryByRole('columnheader', { name: 'Column 1: Empty' })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument();
    // Focus followed the original header cell to row 2.
    expect(document.activeElement).toHaveAttribute('data-row', '1');
  });

  it('header assignment remounts the cell as a th and restores focus to it', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    const beta = cell('Beta');
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'C', code: 'KeyC', altKey: true, shiftKey: true });
    // The td became a th (native header semantics), and focus was
    // restored to the new element at the same coordinates.
    const header = screen.getByRole('columnheader', { name: 'Beta' });
    expect(header.tagName).toBe('TH');
    expect(document.activeElement).toBe(header);
    expect(await screen.findByText('Row 2 is now a header row. Header rows are rows 1 and 2.')).toBeInTheDocument();
  });

  it('opening a grid file focuses the first cell once; a save does not steal it back', () => {
    const { rerender } = render(<Harness path="Recipes/Plan.grid.md" />);
    expect(screen.getByRole('columnheader', { name: 'Column 1: Name' })).toHaveFocus();
    const beta = cell('Beta');
    act(() => beta.focus());
    // A save/reload for the same path re-renders with the same path:
    // focus stays where the user put it.
    rerender(<Harness path="Recipes/Plan.grid.md" />);
    expect(cell('Beta')).toHaveFocus();
    // Reopening the same grid from Notes and Files bumps the open
    // request version and lands focus in the first cell again.
    rerender(<Harness path="Recipes/Plan.grid.md" openRequestVersion={1} />);
    expect(screen.getByRole('columnheader', { name: 'Column 1: Name' })).toHaveFocus();
  });

  it('undo with nothing to undo announces instead of failing silently', async () => {
    const announce = vi.fn();
    render(<Harness announce={announce} />);
    const beta = cell('Beta');
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Nothing to undo in the grid.'));
  });
});
