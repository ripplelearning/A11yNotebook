import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import DetailsView from '../renderer/components/DetailsView';
import NotebooksScreen from '../renderer/features/screens/NotebooksScreen';
import NotesFilesScreen from '../renderer/features/screens/NotesFilesScreen';
import VaultTree from '../renderer/features/vault/VaultTree';
import type { NotebookBridge } from '../shared/bridge';
import type { MenuCommand } from '../shared/ipc';
import type { VaultEntry, VaultInfo } from '../shared/types';
import { vaultExtensions } from './vault-extensions';

afterEach(() => {
  delete window.a11yNotebook;
});

const items: VaultEntry[] = [
  { name: 'Beta.md', path: 'Research/Beta.md', kind: 'note' },
  { name: 'Report.pdf', path: 'Research/Report.pdf', kind: 'attachment' },
  { name: 'Alpha.md', path: 'Research/Alpha.md', kind: 'note' },
];

function renderDetails(overrides: Partial<ComponentProps<typeof DetailsView>> = {}) {
  const onSelect = vi.fn();
  const onOpen = vi.fn();
  const onRename = vi.fn();
  const onDelete = vi.fn();
  const onContextMenu = vi.fn();
  render(
    <DetailsView
      label="Notebook items"
      items={items}
      selectedPath={null}
      onSelect={onSelect}
      onOpen={onOpen}
      onRename={onRename}
      onDelete={onDelete}
      onContextMenu={onContextMenu}
      {...overrides}
    />,
  );
  return { onSelect, onOpen, onRename, onDelete, onContextMenu };
}

function renderLibrary() {
  const vault: VaultInfo = {
    name: 'Study',
    path: 'C:/Study',
    entries: [
      {
        name: 'Research',
        path: 'Research',
        kind: 'notebook',
        children: [
          { name: 'Idea.md', path: 'Research/Idea.md', kind: 'note', provenance: 'created' },
          { name: 'Report.txt', path: 'Research/Report.txt', kind: 'note', provenance: 'imported' },
        ],
      },
      {
        name: 'Archive',
        path: 'Archive',
        kind: 'notebook',
        children: [{ name: 'Archived.md', path: 'Archive/Archived.md', kind: 'note', provenance: 'created' }],
      },
      { name: 'Root.md', path: 'Root.md', kind: 'note', provenance: 'created' },
    ],
  };
  let menuListener: ((command: MenuCommand) => void) | undefined;
  const bridge = {
    updater: {
      check: vi.fn(async () => undefined),
      download: vi.fn(async () => undefined),
      installNow: vi.fn(async () => undefined),
      onStatus: vi.fn(() => () => undefined),
    },
    vault: {
      ...vaultExtensions(),
      get: vi.fn(async () => vault),
      getSecurityStatus: vi.fn(async () => ({ enabled: false, locked: false, recoveryAvailable: false })),
      getTasks: vi.fn(async () => []),
      getLinkIndex: vi.fn(async () => ({ links: [] })),
      getBookmarks: vi.fn(async () => []),
      isNoteEncrypted: vi.fn(async () => false),
      readNote: vi.fn(async () => '# Idea'),
      readAttachment: vi.fn(async () => ({ path: 'Research/Report.txt', text: 'Report', kind: 'text' })),
      rename: vi.fn(),
      delete: vi.fn(),
      open: vi.fn(),
      onSecurityLocked: vi.fn(() => () => undefined),
      unlockVault: vi.fn(async () => vault),
    },
    onMenuCommand: (callback: (command: MenuCommand) => void) => {
      menuListener = callback;
      return () => {
        menuListener = undefined;
      };
    },
  } as unknown as NotebookBridge;
  window.a11yNotebook = bridge;
  // Tests in this file clear localStorage to reset search scope; without
  // the suppression the guided tour would open over the app on render and
  // swallow the keyboard shortcuts these tests use to navigate.
  window.localStorage.setItem('a11y-notebook.tutorial', JSON.stringify({ suppressed: true, lastVersionSeen: '' }));
  render(<App />);
  return { vault, bridge, menu: (command: MenuCommand) => act(() => menuListener?.(command)) };
}

function navigate(shortcut: string) {
  fireEvent.keyDown(document, { key: shortcut, ctrlKey: true });
}

async function openSearchDialog() {
  const button = screen.getByRole('button', { name: 'Search' });
  // jsdom does not move focus on click; focus the invoker first so the
  // dialog's focus restore has somewhere to return to, as a real
  // keyboard or mouse activation would.
  button.focus();
  fireEvent.click(button);
  const dialog = await screen.findByRole('dialog', { name: 'Search' });
  return { dialog, input: within(dialog).getByRole('combobox', { name: 'Global search' }) };
}

function expectResearchContext() {
  expect(screen.getByText('Items in Research')).toBeInTheDocument();
  const grid = screen.getByRole('grid', { name: 'Notes and files' });
  expect(within(grid).getByRole('gridcell', { name: 'Idea.md' })).toBeInTheDocument();
  expect(within(grid).getByRole('gridcell', { name: 'Report.txt' })).toBeInTheDocument();
  expect(within(grid).queryByRole('gridcell', { name: 'Archived.md' })).not.toBeInTheDocument();
  expect(within(grid).queryByRole('gridcell', { name: 'Root.md' })).not.toBeInTheDocument();
}

describe('accessible details view', () => {
  it('shows the real file type for attachments instead of the generic Attachment label', () => {
    renderDetails({
      items: [
        { name: 'Guide.epub', path: 'Research/Guide.epub', kind: 'attachment' },
        { name: 'Report.docx', path: 'Research/Report.docx', kind: 'attachment' },
        { name: 'Budget.xlsx', path: 'Research/Budget.xlsx', kind: 'attachment' },
        { name: 'Data.csv', path: 'Research/Data.csv', kind: 'attachment' },
        { name: 'Deck.pptx', path: 'Research/Deck.pptx', kind: 'attachment' },
        { name: 'Odd.xyz', path: 'Research/Odd.xyz', kind: 'attachment' },
        { name: 'Note.md', path: 'Research/Note.md', kind: 'note' },
      ],
    });
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    expect(within(grid).getByRole('gridcell', { name: 'ePub' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: 'Word document' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: 'Excel spreadsheet' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: 'CSV' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: 'PowerPoint presentation' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: 'Attachment' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: 'note' })).toBeInTheDocument();
  });

  it('exposes a labelled grid and supports arrow navigation and Home/End jumps to the first/last row', () => {
    renderDetails();
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    const alpha = within(grid).getByRole('gridcell', { name: 'Alpha.md' });
    const beta = within(grid).getByRole('gridcell', { name: 'Beta.md' });
    const betaType = within(screen.getByRole('row', { name: /Beta\.md/ })).getByRole('gridcell', { name: 'note' });
    const alphaType = within(screen.getAllByRole('row')[1]).getByRole('gridcell', { name: 'note' });
    const reportType = within(grid).getByRole('gridcell', { name: 'PDF' });

    alpha.focus();
    fireEvent.keyDown(alpha, { key: 'ArrowDown' });
    expect(beta).toHaveFocus();
    fireEvent.keyDown(beta, { key: 'ArrowRight' });
    expect(betaType).toHaveFocus();
    fireEvent.keyDown(betaType, { key: 'Home' });
    expect(alphaType).toHaveFocus();
    fireEvent.keyDown(alphaType, { key: 'End' });
    expect(reportType).toHaveFocus();
    fireEvent.keyDown(reportType, { key: 'Home', ctrlKey: true });
    expect(alphaType).toHaveFocus();
    fireEvent.keyDown(alphaType, { key: 'End', ctrlKey: true });
    expect(reportType).toHaveFocus();
  });

  it('closes the sub-section on Alt+LeftArrow instead of moving to the previous column', () => {
    const onCloseSubSection = vi.fn(() => true);
    renderDetails({ onCloseSubSection });
    const betaType = within(screen.getByRole('row', { name: /Beta\.md/ })).getByRole('gridcell', { name: 'note' });

    betaType.focus();
    // preventDefault means the key was consumed by the closer.
    expect(fireEvent.keyDown(betaType, { key: 'ArrowLeft', altKey: true })).toBe(false);
    expect(onCloseSubSection).toHaveBeenCalledTimes(1);
    expect(betaType).toHaveFocus();
  });

  it('closes the sub-section on Alt+LeftArrow from a column header', () => {
    const onCloseSubSection = vi.fn(() => true);
    renderDetails({ onCloseSubSection });
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    const type = within(grid).getByRole('columnheader', { name: 'Type' });

    type.focus();
    expect(fireEvent.keyDown(type, { key: 'ArrowLeft', altKey: true })).toBe(false);
    expect(onCloseSubSection).toHaveBeenCalledTimes(1);
    expect(type).toHaveFocus();
  });

  it('leaves Alt+LeftArrow for Back in history when the closer reports no sub-section to close', () => {
    const onCloseSubSection = vi.fn(() => false);
    renderDetails({ onCloseSubSection });
    const betaType = within(screen.getByRole('row', { name: /Beta\.md/ })).getByRole('gridcell', { name: 'note' });

    betaType.focus();
    // Not prevented: the key bubbles to the global Back in history command.
    expect(fireEvent.keyDown(betaType, { key: 'ArrowLeft', altKey: true })).toBe(true);
    expect(onCloseSubSection).toHaveBeenCalledTimes(1);
    expect(betaType).toHaveFocus();
  });

  it('moves to the previous column on Alt+LeftArrow without a sub-section closer', () => {
    renderDetails();
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    const beta = within(grid).getByRole('gridcell', { name: 'Beta.md' });
    const betaType = within(screen.getByRole('row', { name: /Beta\.md/ })).getByRole('gridcell', { name: 'note' });

    betaType.focus();
    fireEvent.keyDown(betaType, { key: 'ArrowLeft', altKey: true });
    expect(beta).toHaveFocus();
  });

  it('jumps to the next item whose name starts with a typed letter, wrapping and cycling', () => {
    renderDetails();
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    const alpha = within(grid).getByRole('gridcell', { name: 'Alpha.md' });
    const beta = within(grid).getByRole('gridcell', { name: 'Beta.md' });
    const report = within(grid).getByRole('gridcell', { name: 'Report.pdf' });

    alpha.focus();
    fireEvent.keyDown(alpha, { key: 'r' });
    expect(report).toHaveFocus();
    // Wraps past the end back to the first match.
    fireEvent.keyDown(report, { key: 'b' });
    expect(beta).toHaveFocus();
    // The only 'b' item is the focused one, so pressing it again stays put.
    fireEvent.keyDown(beta, { key: 'b' });
    expect(beta).toHaveFocus();
    // Uppercase matches too; a letter with no match and a modified key do nothing.
    fireEvent.keyDown(beta, { key: 'R' });
    expect(report).toHaveFocus();
    fireEvent.keyDown(report, { key: 'z' });
    expect(report).toHaveFocus();
    fireEvent.keyDown(report, { key: 'a', ctrlKey: true });
    expect(report).toHaveFocus();
  });

  it('a shifted letter jumps type-ahead, but an NVDA-modifier chord never does', () => {
    renderDetails();
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    const alpha = within(grid).getByRole('gridcell', { name: 'Alpha.md' });
    const report = within(grid).getByRole('gridcell', { name: 'Report.pdf' });

    alpha.focus();
    // A shifted letter is typing, not a chord: Shift+R jumps to the
    // first "r" item, Report.pdf.
    fireEvent.keyDown(alpha, { key: 'R', shiftKey: true });
    expect(report).toHaveFocus();
    // Where the NVDA modifier key itself reaches the page, holding it
    // plus a plain letter is a chord too, not a jump.
    fireEvent.keyDown(window, { key: 'Insert' });
    fireEvent.keyDown(report, { key: 'r' });
    expect(report).toHaveFocus();
    fireEvent.keyUp(window, { key: 'Insert' });
    // Releasing the modifier restores type-ahead.
    fireEvent.keyDown(report, { key: 'b' });
    expect(within(grid).getByRole('gridcell', { name: 'Beta.md' })).toHaveFocus();
  });

  it('keeps one tab stop and includes sortable headers in grid keyboard navigation', () => {
    renderDetails();
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    const alpha = within(grid).getByRole('gridcell', { name: 'Alpha.md' });
    const name = within(grid).getByRole('columnheader', { name: 'Name' });
    const type = within(grid).getByRole('columnheader', { name: 'Type' });

    expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    alpha.focus();
    fireEvent.keyDown(alpha, { key: 'ArrowUp' });
    expect(name).toHaveFocus();
    fireEvent.keyDown(name, { key: 'ArrowRight' });
    expect(type).toHaveFocus();
    fireEvent.keyDown(type, { key: 'ArrowDown' });
    expect(within(screen.getAllByRole('row')[1]).getByRole('gridcell', { name: 'note' })).toHaveFocus();
    fireEvent.keyDown(within(screen.getAllByRole('row')[1]).getByRole('gridcell', { name: 'note' }), {
      key: 'ArrowUp',
    });
    expect(type).toHaveFocus();
    fireEvent.keyDown(type, { key: ' ' });
    expect(type).toHaveAttribute('aria-sort', 'ascending');
    expect(
      within(grid)
        .getAllByRole('button')
        .every((button) => button.tabIndex === -1),
    ).toBe(true);
  });

  it('sorts by name and retains selection by stable item identity', () => {
    renderDetails({ selectedPath: 'Research/Beta.md' });
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    const nameHeader = within(grid).getByRole('button', { name: 'Name' });
    const rowNames = () =>
      within(grid)
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('gridcell')[0].textContent);

    expect(rowNames()).toEqual(['Alpha.md', 'Beta.md', 'Report.pdf']);
    nameHeader.focus();
    fireEvent.click(nameHeader);
    expect(rowNames()).toEqual(['Report.pdf', 'Beta.md', 'Alpha.md']);
    expect(nameHeader).toHaveFocus();
    expect(within(grid).getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'descending');
    expect(within(grid).getAllByRole('row')[2]).toHaveAttribute('aria-selected', 'true');
  });

  it('activates, renames, selects with Space, and opens pointer and keyboard context menus', () => {
    const { onSelect, onOpen, onRename, onContextMenu } = renderDetails();
    const alpha = screen.getByRole('gridcell', { name: 'Alpha.md' });

    fireEvent.click(alpha);
    expect(alpha).toHaveFocus();
    fireEvent.keyDown(alpha, { key: ' ' });
    fireEvent.keyDown(alpha, { key: 'Enter' });
    fireEvent.keyDown(alpha, { key: 'F2' });
    fireEvent.contextMenu(alpha, { clientX: 12, clientY: 24 });
    fireEvent.keyDown(alpha, { key: 'ContextMenu' });
    fireEvent.keyDown(alpha, { key: 'F10', shiftKey: true });

    expect(onSelect).toHaveBeenCalledWith(items[2]);
    expect(onOpen).toHaveBeenCalledWith(items[2]);
    expect(onRename).toHaveBeenCalledWith(items[2]);
    expect(onContextMenu).toHaveBeenCalledTimes(3);
    expect(onContextMenu.mock.calls[0][0]).toEqual(items[2]);
    expect(onContextMenu.mock.calls[0][2]).toEqual({ x: 12, y: 24 });
    expect(onContextMenu.mock.calls[1][0]).toEqual(items[2]);
    expect(onContextMenu.mock.calls[2][0]).toEqual(items[2]);
  });

  it('deletes the focused item with the Delete key', () => {
    const { onDelete } = renderDetails();
    const alpha = screen.getByRole('gridcell', { name: 'Alpha.md' });
    alpha.focus();
    fireEvent.keyDown(alpha, { key: 'Delete' });
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith(items[2]);
  });

  it('routes Shift+Delete to the permanent handler, not the trash handler', () => {
    const onDelete = vi.fn();
    const onDeletePermanent = vi.fn();
    renderDetails({ onDelete, onDeletePermanent });
    const alpha = screen.getByRole('gridcell', { name: 'Alpha.md' });
    alpha.focus();
    fireEvent.keyDown(alpha, { key: 'Delete', shiftKey: true });
    expect(onDeletePermanent).toHaveBeenCalledTimes(1);
    expect(onDeletePermanent).toHaveBeenCalledWith(items[2]);
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('cuts, copies, and pastes the focused item with Ctrl+X, Ctrl+C, and Ctrl+V', () => {
    const onCut = vi.fn();
    const onCopy = vi.fn();
    const onPaste = vi.fn();
    renderDetails({ onCut, onCopy, onPaste });
    const alpha = screen.getByRole('gridcell', { name: 'Alpha.md' });
    alpha.focus();
    fireEvent.keyDown(alpha, { key: 'x', ctrlKey: true });
    expect(onCut).toHaveBeenCalledTimes(1);
    expect(onCut).toHaveBeenCalledWith(items[2]);
    fireEvent.keyDown(alpha, { key: 'c', ctrlKey: true });
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onCopy).toHaveBeenCalledWith(items[2]);
    fireEvent.keyDown(alpha, { key: 'v', ctrlKey: true });
    expect(onPaste).toHaveBeenCalledTimes(1);
    expect(onPaste).toHaveBeenCalledWith(items[2]);
    // A bare letter is type-ahead, not a cut: the clipboard stays untouched.
    fireEvent.keyDown(alpha, { key: 'x' });
    expect(onCut).toHaveBeenCalledTimes(1);
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onPaste).toHaveBeenCalledTimes(1);
  });

  it('pastes into the current notebook from a header when no row has focus', () => {
    const onPaste = vi.fn();
    renderDetails({ onPaste });
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    const nameHeader = within(grid).getByRole('columnheader', { name: 'Name' });
    nameHeader.focus();
    fireEvent.keyDown(nameHeader, { key: 'v', ctrlKey: true });
    expect(onPaste).toHaveBeenCalledTimes(1);
    expect(onPaste).toHaveBeenCalledWith(undefined);
  });

  it('moves focus to a nearby item if the focused identity is removed', () => {
    const { rerender } = render(
      <DetailsView label="Notebook items" items={items} selectedPath={null} onSelect={vi.fn()} onOpen={vi.fn()} />,
    );
    const beta = screen.getByRole('gridcell', { name: 'Beta.md' });
    beta.focus();
    rerender(
      <DetailsView
        label="Notebook items"
        items={items.filter((item) => item.path !== 'Research/Beta.md')}
        selectedPath={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByRole('gridcell', { name: 'Report.pdf' })).toHaveFocus();
  });

  it('lands focus on the first row when the whole list is replaced, as when a sub-section opens', () => {
    // The sub-section row sits last in the parent grid; without the
    // fix its stale row index clamps to the last row of the new list,
    // so focus lands at the bottom of the sub-section instead of the
    // top. A 1.9.34 retest finding.
    const parentItems: VaultEntry[] = [
      { name: 'A note.md', path: 'Research/A note.md', kind: 'note' },
      { name: 'Archive copy', path: 'Research/Archive copy', kind: 'notebook' },
    ];
    const childItems: VaultEntry[] = [
      { name: 'Archived.md', path: 'Research/Archive copy/Archived.md', kind: 'note' },
      { name: 'Zebra.md', path: 'Research/Archive copy/Zebra.md', kind: 'note' },
    ];
    const { rerender } = render(
      <DetailsView
        label="Notebook items"
        items={parentItems}
        selectedPath={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    const subSection = screen.getByRole('gridcell', { name: 'Archive copy' });
    subSection.focus();
    rerender(
      <DetailsView
        label="Notebook items"
        items={childItems}
        selectedPath={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByRole('gridcell', { name: 'Archived.md' })).toHaveFocus();
    expect(screen.getByRole('gridcell', { name: 'Zebra.md' })).not.toHaveFocus();
  });

  it('recovers tree focus after removal without stealing focus from another view', () => {
    const entries: VaultEntry[] = [
      { name: 'Research', path: 'Research', kind: 'notebook' },
      { name: 'Archive', path: 'Archive', kind: 'notebook' },
    ];
    const props = {
      selectedPath: null,
      onSelect: vi.fn(),
      onOpen: vi.fn(),
      onRename: vi.fn(),
      onDelete: vi.fn(),
    };
    const { rerender } = render(
      <>
        <button>Other view</button>
        <VaultTree {...props} entries={entries} />
      </>,
    );
    act(() => screen.getByRole('treeitem', { name: /Research/ }).focus());
    rerender(
      <>
        <button>Other view</button>
        <VaultTree {...props} entries={entries.slice(1)} />
      </>,
    );
    expect(screen.getByRole('treeitem', { name: /Archive/ })).toHaveFocus();
    const otherView = screen.getByRole('button', { name: 'Other view' });
    act(() => otherView.focus());
    props.onSelect.mockClear();
    rerender(
      <>
        <button>Other view</button>
        <VaultTree {...props} entries={entries.slice(0, 1)} />
      </>,
    );
    expect(otherView).toHaveFocus();
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it('wires notebook and notes/files screens to filtered detail grids', () => {
    const entries: VaultEntry[] = [
      {
        name: 'Research',
        path: 'Research',
        kind: 'notebook',
        children: [{ name: 'Idea.md', path: 'Research/Idea.md', kind: 'note' }],
      },
      { name: 'Archive', path: 'Archive', kind: 'notebook' },
    ];
    const screenProps = {
      entries,
      hasLibrary: true,
      selectedPath: null,
      onSelect: vi.fn(),
      onOpen: vi.fn(),
    };
    const { rerender } = render(<NotebooksScreen {...screenProps} />);
    expect(screen.getByRole('grid', { name: 'Notebooks' })).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: 'Research' })).toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Idea.md' })).not.toBeInTheDocument();

    rerender(<NotesFilesScreen {...screenProps} notebookPath="Research" />);
    expect(screen.getByRole('grid', { name: 'Notes and files' })).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: 'Idea.md' })).toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Archive' })).not.toBeInTheDocument();
  });

  it('shows Type "Task" only for notes created as tasks', () => {
    const taskItems: VaultEntry[] = [
      { name: 'Buy milk.md', path: 'Research/Buy milk.md', kind: 'note', provenance: 'task' },
      // A plain note that merely contains a checkbox task line is still a note.
      { name: 'Checklist.md', path: 'Research/Checklist.md', kind: 'note', provenance: 'created' },
      { name: 'Plain.md', path: 'Research/Plain.md', kind: 'note', provenance: 'created' },
    ];
    renderDetails({ items: taskItems });
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    expect(within(grid).getByRole('gridcell', { name: 'Task' })).toBeInTheDocument();
    expect(within(grid).getAllByRole('gridcell', { name: 'note' })).toHaveLength(2);
  });

  it('shows Type "Webpage" for a captured webpage file, not "note" or "Web page"', () => {
    const webpageItems: VaultEntry[] = [
      { name: 'Research-abc12345.webpage.html', path: 'Research/Research-abc12345.webpage.html', kind: 'webpage' },
      { name: 'Note.md', path: 'Research/Note.md', kind: 'note' },
    ];
    renderDetails({ items: webpageItems });
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    expect(within(grid).getByRole('gridcell', { name: 'Webpage' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: 'note' })).toBeInTheDocument();
    expect(within(grid).queryByRole('gridcell', { name: 'Web page' })).not.toBeInTheDocument();
  });

  it('sorts by Type with the same header interaction as sorting by Name', () => {    const typedItems: VaultEntry[] = [
      { name: 'Zed.md', path: 'Research/Zed.md', kind: 'note' },
      { name: 'Page.webpage.html', path: 'Research/Page.webpage.html', kind: 'webpage' },
      { name: 'Data.csv', path: 'Research/Data.csv', kind: 'attachment' },
    ];
    renderDetails({ items: typedItems });
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    const typeHeader = within(grid).getByRole('button', { name: 'Type' });
    const rowNames = () =>
      within(grid)
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('gridcell')[0].textContent);

    // Default sort is by Name.
    expect(rowNames()).toEqual(['Data.csv', 'Page.webpage.html', 'Zed.md']);
    typeHeader.focus();
    fireEvent.click(typeHeader);
    expect(within(grid).getByRole('columnheader', { name: 'Type' })).toHaveAttribute('aria-sort', 'ascending');
    expect(rowNames()).toEqual(['Data.csv', 'Zed.md', 'Page.webpage.html']);
    fireEvent.click(typeHeader);
    expect(within(grid).getByRole('columnheader', { name: 'Type' })).toHaveAttribute('aria-sort', 'descending');
    expect(rowNames()).toEqual(['Page.webpage.html', 'Zed.md', 'Data.csv']);
    // Keyboard: Enter on the focused Type header sorts again.
    const typeColumn = within(grid).getByRole('columnheader', { name: 'Type' });
    typeColumn.focus();
    fireEvent.keyDown(typeColumn, { key: 'Enter' });
    expect(within(grid).getByRole('columnheader', { name: 'Type' })).toHaveAttribute('aria-sort', 'ascending');
    expect(rowNames()).toEqual(['Data.csv', 'Zed.md', 'Page.webpage.html']);
  });

  it('shows a Date Created column to the right of Type with MM/DD/YYYY dates and sorts by it', () => {
    // Noon UTC, so the local date is the same day in every timezone the
    // app runs in.
    const datedItems: VaultEntry[] = [
      { name: 'Newer.md', path: 'Research/Newer.md', kind: 'note', createdMs: Date.UTC(2026, 10, 30, 12, 0, 0) },
      { name: 'Older.md', path: 'Research/Older.md', kind: 'note', createdMs: Date.UTC(2026, 10, 28, 12, 0, 0) },
      { name: 'Unknown.md', path: 'Research/Unknown.md', kind: 'note' },
    ];
    renderDetails({ items: datedItems, columns: ['name', 'kind', 'created'] });
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    // Three columns need a three-track row template: with the default
    // two-track template the Date Created cell wraps onto a second
    // line, doubling every row's height and shifting rows under the
    // pointer (which misdirected double-clicks in the silo E2E test).
    expect(grid).toHaveClass('details-view--three-columns');
    expect(within(grid).getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Name',
      'Type',
      'Date Created',
    ]);
    expect(within(grid).getByRole('gridcell', { name: '11/30/2026' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: '11/28/2026' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: 'Unknown' })).toBeInTheDocument();
    const rowNames = () =>
      within(grid)
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('gridcell')[0].textContent);
    // Default sort is by Name.
    expect(rowNames()).toEqual(['Newer.md', 'Older.md', 'Unknown.md']);
    const createdHeader = within(grid).getByRole('button', { name: 'Date Created' });
    createdHeader.focus();
    fireEvent.click(createdHeader);
    expect(within(grid).getByRole('columnheader', { name: 'Date Created' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    expect(rowNames()).toEqual(['Older.md', 'Newer.md', 'Unknown.md']);
    fireEvent.click(createdHeader);
    expect(within(grid).getByRole('columnheader', { name: 'Date Created' })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    expect(rowNames()).toEqual(['Unknown.md', 'Newer.md', 'Older.md']);
  });

  it('shows the Date Created and Last Updated columns in the Notes and Files grid', () => {
    const entries: VaultEntry[] = [
      {
        name: 'Research',
        path: 'Research',
        kind: 'notebook',
        children: [
          {
            name: 'Idea.md',
            path: 'Research/Idea.md',
            kind: 'note',
            createdMs: Date.UTC(2026, 10, 30, 12, 0, 0),
            modifiedMs: Date.UTC(2026, 11, 2, 12, 0, 0),
          },
        ],
      },
    ];
    render(
      <NotesFilesScreen
        entries={entries}
        hasLibrary
        notebookPath="Research"
        selectedPath={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    const grid = screen.getByRole('grid', { name: 'Notes and files' });
    // Last Updated sits directly right of Date Created.
    expect(within(grid).getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Name',
      'Type',
      'Date Created',
      'Last Updated',
    ]);
    expect(within(grid).getByRole('gridcell', { name: '11/30/2026' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: '12/02/2026' })).toBeInTheDocument();
  });

  it('shows a Last Updated column right of Date Created with MM/DD/YYYY dates and the same sorting', () => {
    const datedItems: VaultEntry[] = [
      {
        name: 'Newer.md',
        path: 'Research/Newer.md',
        kind: 'note',
        createdMs: Date.UTC(2026, 10, 30, 12, 0, 0),
        modifiedMs: Date.UTC(2026, 11, 5, 12, 0, 0),
      },
      {
        name: 'Older.md',
        path: 'Research/Older.md',
        kind: 'note',
        createdMs: Date.UTC(2026, 10, 28, 12, 0, 0),
        modifiedMs: Date.UTC(2026, 11, 1, 12, 0, 0),
      },
      { name: 'Unknown.md', path: 'Research/Unknown.md', kind: 'note' },
    ];
    renderDetails({ items: datedItems, columns: ['name', 'kind', 'created', 'updated'] });
    const grid = screen.getByRole('grid', { name: 'Notebook items' });
    // Four columns need a four-track row template: with the
    // three-track template the Last Updated cell wraps onto a second
    // line, doubling every row's height.
    expect(grid).toHaveClass('details-view--four-columns');
    expect(grid).toHaveAttribute('aria-colcount', '4');
    expect(within(grid).getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Name',
      'Type',
      'Date Created',
      'Last Updated',
    ]);
    expect(within(grid).getByRole('gridcell', { name: '12/05/2026' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: '12/01/2026' })).toBeInTheDocument();
    // Both date cells of the undated row read Unknown.
    expect(within(grid).getAllByRole('gridcell', { name: 'Unknown' })).toHaveLength(2);
    const rowNames = () =>
      within(grid)
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('gridcell')[0].textContent);
    expect(rowNames()).toEqual(['Newer.md', 'Older.md', 'Unknown.md']);
    const updatedHeader = within(grid).getByRole('button', { name: 'Last Updated' });
    fireEvent.click(updatedHeader);
    expect(within(grid).getByRole('columnheader', { name: 'Last Updated' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    expect(rowNames()).toEqual(['Older.md', 'Newer.md', 'Unknown.md']);
    fireEvent.click(updatedHeader);
    expect(within(grid).getByRole('columnheader', { name: 'Last Updated' })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    expect(rowNames()).toEqual(['Unknown.md', 'Newer.md', 'Older.md']);
    // Keyboard: Enter on the focused Last Updated header sorts again,
    // the same options Date Created offers.
    const updatedColumn = within(grid).getByRole('columnheader', { name: 'Last Updated' });
    updatedColumn.focus();
    fireEvent.keyDown(updatedColumn, { key: 'Enter' });
    expect(updatedColumn).toHaveAttribute('aria-sort', 'ascending');
    expect(rowNames()).toEqual(['Older.md', 'Newer.md', 'Unknown.md']);
  });

  it('shows nothing in notes and files until a notebook is selected (notebook silo)', () => {
    const entries: VaultEntry[] = [
      {
        name: 'Research',
        path: 'Research',
        kind: 'notebook',
        children: [{ name: 'Idea.md', path: 'Research/Idea.md', kind: 'note' }],
      },
      {
        name: 'Archive',
        path: 'Archive',
        kind: 'notebook',
        children: [{ name: 'Old.md', path: 'Archive/Old.md', kind: 'note' }],
      },
      { name: 'Root.md', path: 'Root.md', kind: 'note' },
    ];
    const screenProps = {
      entries,
      hasLibrary: true,
      selectedPath: null,
      onSelect: vi.fn(),
      onOpen: vi.fn(),
    };
    render(<NotesFilesScreen {...screenProps} notebookPath={undefined} />);
    expect(screen.getByRole('grid', { name: 'Notes and files' })).toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Idea.md' })).not.toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Old.md' })).not.toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Root.md' })).not.toBeInTheDocument();
    expect(screen.getByText(/Select a notebook to see its notes and files/)).toBeInTheDocument();
  });

  it("shows a notebook its own notes plus its sub-notebooks, never a sub-notebook's notes", () => {
    const entries: VaultEntry[] = [
      {
        name: 'Archive',
        path: 'Archive',
        kind: 'notebook',
        children: [
          { name: 'Old.md', path: 'Archive/Old.md', kind: 'note' },
          {
            name: 'Interview Instructions',
            path: 'Archive/Interview Instructions',
            kind: 'notebook',
            children: [{ name: 'Guide.md', path: 'Archive/Interview Instructions/Guide.md', kind: 'note' }],
          },
        ],
      },
    ];
    const screenProps = {
      entries,
      hasLibrary: true,
      selectedPath: null,
      onSelect: vi.fn(),
      onOpen: vi.fn(),
    };
    const { rerender } = render(<NotesFilesScreen {...screenProps} notebookPath="Archive" />);
    expect(screen.getByRole('grid', { name: 'Notes and files' })).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: 'Old.md' })).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: 'Interview Instructions' })).toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Guide.md' })).not.toBeInTheDocument();

    rerender(<NotesFilesScreen {...screenProps} notebookPath="Archive/Interview Instructions" />);
    expect(screen.getByRole('gridcell', { name: 'Guide.md' })).toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Old.md' })).not.toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Interview Instructions' })).not.toBeInTheDocument();
  });

  it('labels a pasted notebook "Sub-section" in the root notebook grid, never "Notebook"', () => {
    // A notebook pasted into another lands as a nested notebook folder
    // on disk; the root grid lists it as a sub-folder of the root
    // notebook with Type "Sub-section", while the root note keeps its
    // own Type and the sub-section's notes stay hidden until it opens.
    const entries: VaultEntry[] = [
      {
        name: 'Research',
        path: 'Research',
        kind: 'notebook',
        children: [
          { name: 'Idea.md', path: 'Research/Idea.md', kind: 'note' },
          {
            name: 'Archive copy',
            path: 'Research/Archive copy',
            kind: 'notebook',
            children: [{ name: 'Archived.md', path: 'Research/Archive copy/Archived.md', kind: 'note' }],
          },
        ],
      },
    ];
    const screenProps = {
      entries,
      hasLibrary: true,
      selectedPath: null,
      onSelect: vi.fn(),
      onOpen: vi.fn(),
    };
    render(<NotesFilesScreen {...screenProps} notebookPath="Research" />);
    const grid = screen.getByRole('grid', { name: 'Notes and files' });
    expect(within(grid).getByRole('gridcell', { name: 'Sub-section' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: 'note' })).toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Archived.md' })).not.toBeInTheDocument();
    // The Notebooks view has no displayed parent, so the same nested
    // notebook still reads "Notebook" there.
    render(<NotebooksScreen entries={entries} hasLibrary selectedPath={null} onSelect={vi.fn()} onOpen={vi.fn()} />);
    const notebooksGrid = screen.getByRole('grid', { name: 'Notebooks' });
    expect(within(notebooksGrid).getByRole('gridcell', { name: 'Archive copy' })).toBeInTheDocument();
    expect(within(notebooksGrid).queryByRole('gridcell', { name: 'Sub-section' })).not.toBeInTheDocument();
  });

  it('moves focus into the notebooks grid when opening a library', async () => {
    const { vault, bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    vi.mocked(bridge.vault.open).mockResolvedValue({ ...vault, name: 'Other', path: 'C:/Other' });
    navigate('o');
    await screen.findByRole('heading', { name: 'Other', level: 2 });
    const grid = screen.getByRole('grid', { name: 'Notebooks' });
    // The first column header: focusing a body cell would select its
    // notebook, so the open-landing focus target is the header.
    expect(document.activeElement).toBe(within(grid).getAllByRole('columnheader')[0]);
  });

  it('searches the whole library by default and announces the scope', async () => {
    window.localStorage.clear();
    const { bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    const { input } = await openSearchDialog();
    expect(screen.getByRole('radio', { name: 'Whole library' })).toBeChecked();
    fireEvent.change(input, { target: { value: 'Idea' } });
    await waitFor(() => expect(bridge.vault.search).toHaveBeenCalledWith({ text: 'Idea', limit: 100 }));
    expect(await screen.findByText(/0 results shown \(up to 100\) in Whole library\./)).toBeInTheDocument();
  });

  it('puts the search box first in the search dialog with scope controls right after it', async () => {
    window.localStorage.clear();
    renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    const { dialog, input } = await openSearchDialog();
    const scope = within(dialog).getByRole('group', { name: 'Search scope' });
    expect(input.compareDocumentPosition(scope) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('disables the Search button with no library open', async () => {
    window.localStorage.clear();
    window.localStorage.setItem('a11y-notebook.tutorial', JSON.stringify({ suppressed: true, lastVersionSeen: '' }));
    const bridge = {
      updater: {
        check: vi.fn(async () => undefined),
        download: vi.fn(async () => undefined),
        installNow: vi.fn(async () => undefined),
        onStatus: vi.fn(() => () => undefined),
      },
      vault: {
        ...vaultExtensions(),
        get: vi.fn(async () => null),
        getSecurityStatus: vi.fn(async () => ({ enabled: false, locked: false, recoveryAvailable: false })),
        getTasks: vi.fn(async () => []),
        getLinkIndex: vi.fn(async () => ({ links: [] })),
        getBookmarks: vi.fn(async () => []),
        isNoteEncrypted: vi.fn(async () => false),
        onSecurityLocked: vi.fn(() => () => undefined),
      },
      onMenuCommand: vi.fn(() => () => undefined),
    } as unknown as NotebookBridge;
    window.a11yNotebook = bridge;
    render(<App />);
    const button = await screen.findByRole('button', { name: 'Search' });
    expect(button).toBeDisabled();
    expect(screen.queryByRole('group', { name: 'Search scope' })).not.toBeInTheDocument();
  });

  it('keeps the open tabs outside the main landmark', async () => {
    window.localStorage.clear();
    renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    const main = screen.getByRole('main', { name: 'Main content' });
    expect(main).toContainElement(screen.getByRole('tabpanel'));
    expect(main).not.toContainElement(screen.getByRole('tablist', { name: 'Open tabs' }));
  });

  it('searches only the selected notebook in current-notebook scope and remembers the scope', async () => {
    window.localStorage.clear();
    const { bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    navigate('2');
    fireEvent.keyDown(screen.getByRole('gridcell', { name: 'Research' }), { key: 'Enter' });
    expectResearchContext();
    const { input } = await openSearchDialog();
    fireEvent.click(screen.getByRole('radio', { name: 'Current notebook: Research' }));
    expect(window.localStorage.getItem('a11y-notebook.search-scope')).toBe('current');
    fireEvent.change(input, { target: { value: 'Idea' } });
    await waitFor(() =>
      expect(bridge.vault.search).toHaveBeenCalledWith({ text: 'Idea', notebook: 'Research', limit: 100 }),
    );
    expect(
      await screen.findByText(/0 results shown \(up to 100\) in Current notebook: Research\./),
    ).toBeInTheDocument();
  });

  it('backs up the library from the File menu and announces the result', async () => {
    window.localStorage.clear();
    const { bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    const backup = vi.fn(async () => ({ cancelled: false, path: 'C:/Backups/Study backup', files: 3, bytes: 42 }));
    (bridge.vault as unknown as { backupLibrary: unknown }).backupLibrary = backup;
    fireEvent.click(screen.getByRole('button', { name: 'Back up library' }));
    await waitFor(() => expect(backup).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.getAllByText(/Library backup complete: 3 files copied to C:\/Backups\/Study backup\./).length,
      ).toBeGreaterThan(0),
    );
  });

  it('does not search the whole library when current-notebook scope has no notebook selected', async () => {
    window.localStorage.clear();
    const { bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    const { input } = await openSearchDialog();
    fireEvent.click(screen.getByRole('radio', { name: 'Current notebook (none selected)' }));
    fireEvent.change(input, { target: { value: 'Idea' } });
    await waitFor(() =>
      expect(
        screen.getAllByText('Select a notebook to search it, or switch search scope to Whole library.').length,
      ).toBeGreaterThan(0),
    );
    expect(bridge.vault.search).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'Idea.md', path: 'Research/Idea.md', heading: 'Idea' },
    { name: 'Report.txt', path: 'Research/Report.txt', heading: 'Report' },
  ])('preserves notebook context when selecting and opening $name', async ({ name, path, heading }) => {
    const { bridge, menu } = renderLibrary();

    await screen.findByRole('heading', { name: 'Study', level: 2 });
    menu('show-contents');
    expect(screen.getByRole('heading', { name: 'Contents in Study' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Libraries (1)' }));
    expect(within(screen.getByRole('tabpanel')).getByRole('heading', { name: 'Study' })).toBeInTheDocument();
    expect(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Open library' })).toBeInTheDocument();

    menu('show-notebooks');
    const notebooks = screen.getByRole('grid', { name: 'Notebooks' });
    const research = within(notebooks).getByRole('gridcell', { name: 'Research' });
    fireEvent.keyDown(research, { key: 'ContextMenu' });
    const contextMenu = screen.getByRole('menu', { name: 'Actions for Research' });
    fireEvent.keyDown(contextMenu, { key: 'Escape' });
    expect(research).toHaveFocus();
    fireEvent.keyDown(research, { key: 'Enter' });

    const notesFiles = await screen.findByRole('grid', { name: 'Notes and files' });
    expectResearchContext();
    const item = within(notesFiles).getByRole('gridcell', { name });
    item.focus();
    fireEvent.keyDown(item, { key: ' ' });
    expectResearchContext();
    expect(item.closest('[role="row"]')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(item, { key: 'Enter' });
    expect(await screen.findByRole('heading', { name: heading, level: 2 })).toBeInTheDocument();
    expect(bridge.vault.readNote).toHaveBeenCalledWith(path, undefined);

    navigate('3');
    expectResearchContext();
    menu('refresh-links');
    await waitFor(() => expect(bridge.vault.get).toHaveBeenCalledTimes(2));
    expectResearchContext();
    navigate('0');
    expect(screen.getByRole('heading', { name: 'Contents in Study' })).toBeInTheDocument();
    navigate('1');
    expect(within(screen.getByRole('tabpanel')).getByRole('heading', { name: 'Study' })).toBeInTheDocument();
    navigate('2');
    expect(screen.getByRole('heading', { name: 'Notebooks in Study' })).toBeInTheDocument();
    navigate('3');
    expectResearchContext();
    fireEvent.keyDown(document, { key: 'p', ctrlKey: true, shiftKey: true });
    const palette = screen.getByRole('dialog', { name: 'Command palette' });
    expect(within(palette).getByRole('searchbox', { name: 'Search Command Palette' })).toHaveFocus();
    fireEvent.change(within(palette).getByRole('searchbox'), { target: { value: 'show-notes-files' } });
    fireEvent.click(within(palette).getByRole('button', { name: 'Notes & Files' }));
    expectResearchContext();

    navigate('2');
    const archive = screen.getByRole('gridcell', { name: 'Archive' });
    archive.focus();
    fireEvent.keyDown(archive, { key: ' ' });
    navigate('3');
    expect(screen.getByText('Items in Archive')).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: 'Archived.md' })).toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Idea.md' })).not.toBeInTheDocument();
  });

  it('moves back and forward through browsing history with Alt+Arrow keys', async () => {
    renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });

    // At the start of history there is nowhere to go back to.
    fireEvent.keyDown(document, { key: 'ArrowLeft', altKey: true });
    expect(screen.getAllByText('Nothing to go back to.').length).toBeGreaterThan(0);

    navigate('2');
    expect(screen.getByRole('heading', { name: 'Notebooks in Study' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('gridcell', { name: 'Research' }), { key: 'Enter' });
    expectResearchContext();

    fireEvent.keyDown(document, { key: 'ArrowLeft', altKey: true });
    expect(screen.getByRole('heading', { name: 'Notebooks in Study' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'ArrowRight', altKey: true });
    expectResearchContext();

    // A fresh navigation after going back truncates the forward stack.
    fireEvent.keyDown(document, { key: 'ArrowLeft', altKey: true });
    expect(screen.getByRole('heading', { name: 'Notebooks in Study' })).toBeInTheDocument();
    navigate('0');
    expect(screen.getByRole('heading', { name: 'Contents in Study' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'ArrowRight', altKey: true });
    expect(screen.getAllByText('Nothing to go forward to.').length).toBeGreaterThan(0);
  });

  it.each([
    { action: 'rename', cancelled: false, watcherRefresh: false },
    { action: 'move', cancelled: false, watcherRefresh: false },
    { action: 'rename', cancelled: true, watcherRefresh: false },
    { action: 'move', cancelled: true, watcherRefresh: false },
    { action: 'rename', cancelled: false, watcherRefresh: true },
    { action: 'move', cancelled: false, watcherRefresh: true },
  ] as const)(
    'updates notebook context after $action (cancelled: $cancelled, watcher refresh: $watcherRefresh)',
    async ({ action, cancelled, watcherRefresh }) => {
      const { vault, bridge } = renderLibrary();
      await screen.findByRole('heading', { name: 'Study', level: 2 });
      navigate('2');
      const research = screen.getByRole('gridcell', { name: 'Research' });
      research.focus();
      const destination = action === 'rename' ? 'Renamed' : 'Archive/Research';
      const remap = (entry: VaultEntry): VaultEntry => ({
        ...entry,
        path: entry.path.replace(/^Research/, destination),
        name: entry.path === 'Research' && action === 'rename' ? 'Renamed' : entry.name,
        children: entry.children?.map(remap),
      });
      const researchEntry = remap(vault.entries[0]);
      const updated: VaultInfo = {
        ...vault,
        entries: [
          ...(action === 'rename' ? [researchEntry] : []),
          {
            ...vault.entries[1],
            children: [...(vault.entries[1].children ?? []), ...(action === 'move' ? [researchEntry] : [])],
          },
          vault.entries[2],
        ],
      };
      vi.mocked(bridge.vault.rename).mockResolvedValue(cancelled ? vault : updated);
      vi.mocked(bridge.vault.move).mockResolvedValue(cancelled ? vault : updated);
      let finishRelocation!: (value: VaultInfo) => void;
      if (watcherRefresh)
        vi.mocked(bridge.vault[action]).mockReturnValue(
          new Promise<VaultInfo>((resolve) => {
            finishRelocation = resolve;
          }),
        );
      if (action === 'rename') {
        fireEvent.keyDown(research, { key: 'F2' });
        fireEvent.change(screen.getByRole('textbox', { name: 'New Name' }), { target: { value: 'Renamed' } });
      } else {
        fireEvent.keyDown(research, { key: 'F10', shiftKey: true });
        fireEvent.click(screen.getByRole('menuitem', { name: 'Move selected item' }));
        fireEvent.change(screen.getByRole('combobox', { name: 'Destination notebook' }), {
          target: { value: 'Archive' },
        });
      }
      const title = action === 'rename' ? 'Rename item' : 'Move item';
      fireEvent.click(screen.getByRole('button', { name: title }));
      if (watcherRefresh) {
        vi.mocked(bridge.vault.get).mockResolvedValue(updated);
        const changed = vi.mocked(bridge.vault.onChanged).mock.calls[0][0];
        await act(async () => changed({ vaultPath: vault.path, paths: ['Research', destination] }));
        await waitFor(() => expect(bridge.vault.get).toHaveBeenCalledTimes(2));
        await act(async () => finishRelocation(updated));
      }
      await waitFor(() => expect(screen.queryByRole('dialog', { name: title })).not.toBeInTheDocument());
      expect(bridge.vault[action]).toHaveBeenCalledWith('Research', action === 'rename' ? 'Renamed' : destination);
      navigate('3');
      if (cancelled) expectResearchContext();
      else {
        expect(screen.getByText(`Items in ${destination}`)).toBeInTheDocument();
        expect(screen.getByRole('gridcell', { name: 'Idea.md' })).toBeInTheDocument();
        expect(screen.queryByRole('gridcell', { name: 'Archived.md' })).not.toBeInTheDocument();
        expect(screen.queryByRole('gridcell', { name: 'Root.md' })).not.toBeInTheDocument();
      }
    },
  );

  it.each([false, true])(
    'cleans up context on deletion without losing it on cancellation (cancelled: %s)',
    async (cancelled) => {
      const { vault, bridge } = renderLibrary();
      await screen.findByRole('heading', { name: 'Study', level: 2 });
      navigate('2');
      const research = screen.getByRole('gridcell', { name: 'Research' });
      research.focus();
      vi.mocked(bridge.vault.delete).mockResolvedValue(
        cancelled ? vault : { ...vault, entries: vault.entries.filter((entry) => entry.path !== 'Research') },
      );
      fireEvent.keyDown(research, { key: 'ContextMenu' });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete selected item' }));
      await waitFor(() => expect(bridge.vault.delete).toHaveBeenCalledWith('Research'));
      await waitFor(() => expect(screen.queryByRole('gridcell', { name: 'Research' }) !== null).toBe(cancelled));
      navigate('3');
      if (cancelled) expectResearchContext();
      else {
        // Deleting the selected notebook moves the context to the
        // remaining notebook: the view is siloed to Archive now.
        expect(screen.queryByText('Items in Research')).not.toBeInTheDocument();
        expect(screen.getByText('Items in Archive')).toBeInTheDocument();
        const grid = screen.getByRole('grid', { name: 'Notes and files' });
        expect(within(grid).getByRole('gridcell', { name: 'Archived.md' })).toBeInTheDocument();
        expect(within(grid).queryByRole('gridcell', { name: 'Idea.md' })).not.toBeInTheDocument();
      }
    },
  );

  it('clears notebook context when opening another library even if it has the same notebook path', async () => {
    const { vault, bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    navigate('2');
    fireEvent.keyDown(screen.getByRole('gridcell', { name: 'Research' }), { key: 'Enter' });
    expectResearchContext();
    vi.mocked(bridge.vault.open).mockResolvedValue({ ...vault, name: 'Other', path: 'C:/Other' });
    navigate('o');
    await screen.findByRole('heading', { name: 'Other', level: 2 });
    navigate('3');
    expect(screen.queryByText('Items in Research')).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('grid', { name: 'Notes and files' })).queryByRole('gridcell', { name: 'Archived.md' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Select a notebook to see its notes and files/)).toBeInTheDocument();
  });

  it('clears notebook context when the library is locked', async () => {
    const { bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    navigate('2');
    fireEvent.keyDown(screen.getByRole('gridcell', { name: 'Research' }), { key: 'Enter' });
    expectResearchContext();
    const locked = vi.mocked(bridge.vault.onSecurityLocked!).mock.calls[0][0];
    act(() => locked());
    await waitFor(() => expect(screen.queryByText('Items in Research')).not.toBeInTheDocument());
    expect(screen.queryByRole('grid', { name: 'Notes and files' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Library password'), { target: { value: 'test-unlock-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock library' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Library locked' })).not.toBeInTheDocument());
    navigate('3');
    expect(screen.queryByText('Items in Research')).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('grid', { name: 'Notes and files' })).queryByRole('gridcell', { name: 'Archived.md' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Select a notebook to see its notes and files/)).toBeInTheDocument();
  });

  it.each([
    { change: 'removed', source: 'refresh' },
    { change: 'replaced by a file', source: 'refresh' },
    { change: 'removed', source: 'watcher' },
  ] as const)('clears notebook context when notebook is $change ($source)', async ({ change, source }) => {
    const { vault, bridge, menu } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    navigate('2');
    fireEvent.keyDown(screen.getByRole('gridcell', { name: 'Research' }), { key: 'Enter' });
    expectResearchContext();

    vi.mocked(bridge.vault.get).mockResolvedValue({
      ...vault,
      entries: [
        ...vault.entries.filter((entry) => entry.path !== 'Research'),
        ...(change === 'replaced by a file'
          ? [{ name: 'Research', path: 'Research', kind: 'attachment' as const }]
          : []),
      ],
    });
    if (source === 'refresh') menu('refresh-links');
    else {
      const changed = vi.mocked(bridge.vault.onChanged).mock.calls[0][0];
      await act(async () => changed({ vaultPath: vault.path, paths: ['Research'] }));
    }
    await waitFor(() => expect(screen.queryByText('Items in Research')).not.toBeInTheDocument());
    expect(
      within(screen.getByRole('grid', { name: 'Notes and files' })).queryByRole('gridcell', { name: 'Archived.md' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Select a notebook to see its notes and files/)).toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Idea.md' })).not.toBeInTheDocument();
  });

  it('opens the Insert Link dialog with Ctrl+K in the editor', async () => {
    const { menu } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    menu('show-notebooks');
    const notebooks = screen.getByRole('grid', { name: 'Notebooks' });
    fireEvent.keyDown(within(notebooks).getByRole('gridcell', { name: 'Research' }), { key: 'Enter' });
    const notesFiles = await screen.findByRole('grid', { name: 'Notes and files' });
    const item = within(notesFiles).getByRole('gridcell', { name: 'Idea.md' });
    item.focus();
    fireEvent.keyDown(item, { key: 'Enter' });
    expect(await screen.findByRole('heading', { name: 'Idea', level: 2 })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'e', ctrlKey: true });
    const editor = await screen.findByRole('textbox', { name: 'Markdown source' });
    fireEvent.keyDown(editor, { key: 'k', ctrlKey: true });
    expect(await screen.findByRole('dialog', { name: 'Insert link' })).toBeInTheDocument();
  });

  it('titles the window with the current view and the open notebook in the notebook views', async () => {
    const { menu } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    // With no notebook open, the notebook views omit the middle segment
    // instead of naming the library or leaving it empty.
    menu('show-notes-files');
    expect(document.title).toBe('Notes & Files | A11y Notebook');
    menu('show-tasks');
    expect(await screen.findByRole('table', { name: 'Tasks in Study' })).toBeInTheDocument();
    expect(document.title).toBe('Tasks | A11y Notebook');
    menu('show-assets');
    expect(document.title).toBe('Cognitive Tools | A11y Notebook');
    menu('show-calendar');
    expect(document.title).toBe('Calendar | A11y Notebook');
    menu('show-reminders');
    expect(document.title).toBe('Reminders | A11y Notebook');
    // Open the Research notebook: each notebook view now names it.
    menu('show-notebooks');
    const notebooks = screen.getByRole('grid', { name: 'Notebooks' });
    fireEvent.keyDown(within(notebooks).getByRole('gridcell', { name: 'Research' }), { key: 'Enter' });
    expect(document.title).toBe('Notes & Files | Research | A11y Notebook');
    menu('show-tasks');
    expect(document.title).toBe('Tasks | Research | A11y Notebook');
    menu('show-assets');
    expect(document.title).toBe('Cognitive Tools | Research | A11y Notebook');
    menu('show-calendar');
    expect(document.title).toBe('Calendar | Research | A11y Notebook');
    menu('show-reminders');
    expect(document.title).toBe('Reminders | Research | A11y Notebook');
    // The Libraries, Notebooks, and Contents views keep naming the library.
    menu('show-notebooks');
    expect(document.title).toBe('Notebooks | Study | A11y Notebook');
    menu('show-contents');
    expect(document.title).toBe('Contents | Study | A11y Notebook');
    menu('show-libraries');
    expect(document.title).toBe('Libraries | Study | A11y Notebook');
  });
});
