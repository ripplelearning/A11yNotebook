import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import { getCommandById, getContextMenuCommands } from '../shared/command-registry';
import type { NotebookBridge } from '../shared/bridge';
import type { VaultEntry, VaultInfo } from '../shared/types';
import { vaultExtensions } from './vault-extensions';

afterEach(() => {
  delete window.a11yNotebook;
});

function researchEntry(): VaultEntry {
  return {
    name: 'Research',
    path: 'Research',
    kind: 'notebook',
    children: [
      { name: 'Idea.md', path: 'Research/Idea.md', kind: 'note', provenance: 'created' },
      { name: 'Report.txt', path: 'Research/Report.txt', kind: 'note', provenance: 'imported' },
      { name: 'Locked.md', path: 'Research/Locked.md', kind: 'note', provenance: 'created', protected: true },
    ],
  };
}

function archiveEntry(): VaultEntry {
  return {
    name: 'Archive',
    path: 'Archive',
    kind: 'notebook',
    children: [{ name: 'Archived.md', path: 'Archive/Archived.md', kind: 'note', provenance: 'created' }],
  };
}

function libraryVault(): VaultInfo {
  return {
    name: 'Study',
    path: 'C:/Study',
    entries: [researchEntry(), archiveEntry(), { name: 'Root.md', path: 'Root.md', kind: 'note', provenance: 'created' }],
  };
}

function renderLibrary() {
  const vault = libraryVault();
  let menuListener: ((command: string) => void) | undefined;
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
      // Panel paste reads OS-copied files through these; the empty
      // clipboard test stages an empty paste event, so they stay unused.
      getPathForFile: vi.fn(() => ''),
      pasteInspect: vi.fn(async () => ({ kind: 'file', name: '', folders: [], files: [] })),
      // Ctrl+V with an empty entry clipboard reads the system
      // clipboard in the main process instead of waiting for the
      // native paste event (1.9.34 Explorer-paste regression).
      readSystemClipboard: vi.fn(async () => ({ paths: [], text: '', html: '' })),
      pasteFileStart: vi.fn(),
      pasteFileComplete: vi.fn(),
      copyEntryToSystemClipboard: vi.fn(async () => ({ path: 'C:/Study/Research/Idea.md' })),
      onSecurityLocked: vi.fn(() => () => undefined),
      unlockVault: vi.fn(async () => vault),
    },
    onMenuCommand: (callback: (command: string) => void) => {
      menuListener = callback;
      return () => {
        menuListener = undefined;
      };
    },
  } as unknown as NotebookBridge;
  window.a11yNotebook = bridge;
  window.localStorage.setItem('a11y-notebook.tutorial', JSON.stringify({ suppressed: true, lastVersionSeen: '' }));
  render(<App />);
  return { vault, bridge, menu: (command: string) => act(() => menuListener?.(command)) };
}

function navigate(shortcut: string) {
  fireEvent.keyDown(document, { key: shortcut, ctrlKey: true });
}

function openNotebook(name: string) {
  navigate('2');
  fireEvent.keyDown(screen.getByRole('gridcell', { name }), { key: 'Enter' });
  expect(screen.getByText(`Items in ${name}`)).toBeInTheDocument();
}

function secondLibrary(): VaultInfo {
  return {
    name: 'Second',
    path: 'D:/Second',
    entries: [
      {
        name: 'Target',
        path: 'Target',
        kind: 'notebook',
        children: [{ name: 'Kept.md', path: 'Target/Kept.md', kind: 'note', provenance: 'created' }],
      },
    ],
  };
}

/** A second library on a different drive, for cross-library paste tests. */
function renderTwoLibraries() {
  const vault = libraryVault();
  const other = secondLibrary();
  let menuListener: ((command: string) => void) | undefined;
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
      open: vi.fn(async () => other),
      pasteEntryFromLibrary: vi.fn(),
      getSecurityStatus: vi.fn(async () => ({ enabled: false, locked: false, recoveryAvailable: false })),
      getTasks: vi.fn(async () => []),
      getLinkIndex: vi.fn(async () => ({ links: [] })),
      getBookmarks: vi.fn(async () => []),
      isNoteEncrypted: vi.fn(async () => false),
      readNote: vi.fn(async () => '# Idea'),
      readAttachment: vi.fn(async () => ({ path: 'Research/Report.txt', text: 'Report', kind: 'text' })),
      rename: vi.fn(),
      delete: vi.fn(),
      onSecurityLocked: vi.fn(() => () => undefined),
      unlockVault: vi.fn(async () => vault),
    },
    onMenuCommand: (callback: (command: string) => void) => {
      menuListener = callback;
      return () => {
        menuListener = undefined;
      };
    },
  } as unknown as NotebookBridge;
  window.a11yNotebook = bridge;
  window.localStorage.setItem('a11y-notebook.tutorial', JSON.stringify({ suppressed: true, lastVersionSeen: '' }));
  render(<App />);
  return { vault, other, bridge, menu: (command: string) => act(() => menuListener?.(command)) };
}

function pasteEntryFromLibraryMock(bridge: NotebookBridge) {
  return vi.mocked(
    (bridge.vault as unknown as { pasteEntryFromLibrary: (...args: unknown[]) => Promise<VaultInfo> })
      .pasteEntryFromLibrary,
  );
}

function focusCell(name: string) {
  const cell = screen.getByRole('gridcell', { name });
  cell.focus();
  return cell;
}

function pressGridKey(cell: HTMLElement, key: string) {
  fireEvent.keyDown(cell, { key, ctrlKey: true });
}

describe('library entry clipboard', () => {
  it('registers cut, copy, and paste for library items without global shortcuts', () => {
    // The grid keys are handled where the grid has focus, exactly like
    // the Organize Library dialog's tree: no registry shortcut means
    // the global handler never steals Ctrl+X, Ctrl+C, or Ctrl+V from
    // text editing, the calendar, or a spreadsheet.
    for (const [id, label] of [
      ['library-cut', 'Cut selected item'],
      ['library-copy', 'Copy selected item'],
      ['library-paste', 'Paste item'],
    ] as const) {
      const command = getCommandById(id);
      expect(command?.label).toBe(label);
      expect(command?.shortcut).toBeUndefined();
      expect(command?.contexts).toEqual(['tree-note', 'tree-folder', 'attachment', 'link']);
    }
    expect(getContextMenuCommands('tree-note').map(({ id }) => id)).toEqual(
      expect.arrayContaining(['library-cut', 'library-copy', 'library-paste']),
    );
    expect(getContextMenuCommands('tree-folder').map(({ id }) => id)).toEqual(
      expect.arrayContaining(['library-cut', 'library-copy', 'library-paste']),
    );
    expect(getContextMenuCommands('attachment').map(({ id }) => id)).toEqual(
      expect.arrayContaining(['library-cut', 'library-copy', 'library-paste']),
    );
    expect(getContextMenuCommands('link').map(({ id }) => id)).toEqual(
      expect.arrayContaining(['library-cut', 'library-copy', 'library-paste']),
    );
    // Editor text keeps its own cut, copy, and paste: the library
    // commands never appear in the editor menu.
    expect(getContextMenuCommands('editor-selection', true).map(({ id }) => id)).not.toEqual(
      expect.arrayContaining(['library-cut', 'library-copy', 'library-paste']),
    );
  });

  it('cuts a note and pastes it into another notebook, moving it', async () => {
    const { vault, bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    const movedVault: VaultInfo = {
      ...vault,
      entries: [
        {
          name: 'Research',
          path: 'Research',
          kind: 'notebook',
          children: [
            { name: 'Report.txt', path: 'Research/Report.txt', kind: 'note', provenance: 'imported' },
            { name: 'Locked.md', path: 'Research/Locked.md', kind: 'note', provenance: 'created', protected: true },
          ],
        },
        {
          name: 'Archive',
          path: 'Archive',
          kind: 'notebook',
          children: [
            { name: 'Archived.md', path: 'Archive/Archived.md', kind: 'note', provenance: 'created' },
            { name: 'Idea.md', path: 'Archive/Idea.md', kind: 'note', provenance: 'created' },
          ],
        },
        { name: 'Root.md', path: 'Root.md', kind: 'note', provenance: 'created' },
      ],
    };
    vi.mocked(bridge.vault.move).mockResolvedValue(movedVault);

    openNotebook('Research');
    pressGridKey(focusCell('Idea.md'), 'x');
    expect(await screen.findAllByText(/Cut Idea\.md\. Paste into a notebook to move it\./)).not.toHaveLength(0);
    openNotebook('Archive');
    pressGridKey(focusCell('Archived.md'), 'v');
    await waitFor(() => expect(bridge.vault.move).toHaveBeenCalledWith('Research/Idea.md', 'Archive/Idea.md'));
    expect(await screen.findAllByText(/Moved Idea\.md into Archive\./)).not.toHaveLength(0);
    expect(screen.getByRole('gridcell', { name: 'Idea.md' })).toBeInTheDocument();
  });

  it('copies a note and pastes a duplicate under a name that does not clash', async () => {
    const { vault, bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    const copiedVault: VaultInfo = {
      ...vault,
      entries: [
        researchEntry(),
        {
          name: 'Archive',
          path: 'Archive',
          kind: 'notebook',
          children: [
            { name: 'Archived.md', path: 'Archive/Archived.md', kind: 'note', provenance: 'created' },
            { name: 'Idea copy.md', path: 'Archive/Idea copy.md', kind: 'note', provenance: 'created' },
          ],
        },
        { name: 'Root.md', path: 'Root.md', kind: 'note', provenance: 'created' },
      ],
    };
    vi.mocked(bridge.vault.copyEntry!).mockResolvedValue(copiedVault);

    openNotebook('Research');
    pressGridKey(focusCell('Idea.md'), 'c');
    expect(await screen.findAllByText(/Copied Idea\.md\. Paste into a notebook to duplicate it\./)).not.toHaveLength(
      0,
    );
    openNotebook('Archive');
    pressGridKey(focusCell('Archived.md'), 'v');
    await waitFor(() =>
      expect(bridge.vault.copyEntry).toHaveBeenCalledWith('Research/Idea.md', 'Archive/Idea copy.md'),
    );
    expect(await screen.findAllByText(/Copied Idea\.md as Idea copy\.md into Archive\./)).not.toHaveLength(0);
    expect(screen.getByRole('gridcell', { name: 'Idea copy.md' })).toBeInTheDocument();
  });

  it('cuts a whole notebook and pastes it into another notebook', async () => {
    const { vault, bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    // Archive holds no protected item, so the whole notebook can move.
    const movedVault: VaultInfo = {
      ...vault,
      entries: [
        {
          name: 'Research',
          path: 'Research',
          kind: 'notebook',
          children: [
            { name: 'Idea.md', path: 'Research/Idea.md', kind: 'note', provenance: 'created' },
            { name: 'Report.txt', path: 'Research/Report.txt', kind: 'note', provenance: 'imported' },
            { name: 'Locked.md', path: 'Research/Locked.md', kind: 'note', provenance: 'created', protected: true },
            {
              name: 'Archive',
              path: 'Research/Archive',
              kind: 'notebook',
              children: [{ name: 'Archived.md', path: 'Research/Archive/Archived.md', kind: 'note', provenance: 'created' }],
            },
          ],
        },
        { name: 'Root.md', path: 'Root.md', kind: 'note', provenance: 'created' },
      ],
    };
    vi.mocked(bridge.vault.move).mockResolvedValue(movedVault);

    navigate('2');
    pressGridKey(focusCell('Archive'), 'x');
    expect(await screen.findAllByText(/Cut Archive\. Paste into a notebook to move it\./)).not.toHaveLength(0);
    pressGridKey(focusCell('Research'), 'v');
    await waitFor(() => expect(bridge.vault.move).toHaveBeenCalledWith('Archive', 'Research/Archive'));
    expect(await screen.findAllByText(/Moved Archive into Research\./)).not.toHaveLength(0);
  });

  it('says nothing to paste when the entry clipboard is empty', async () => {
    renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    openNotebook('Research');
    // With no entry clipboard the grid lets Ctrl+V through to the panel
    // paste handler, so the "nothing to paste" message arrives on a real
    // paste event with an empty clipboard, not on the key itself.
    fireEvent.paste(focusCell('Idea.md'), {
      clipboardData: { files: [], getData: () => '' },
    });
    expect(await screen.findAllByText(/Nothing to paste\. Cut or copy an item first\./)).not.toHaveLength(0);
  });

  it('pastes an Explorer-copied file from the grid with Ctrl+V when the entry clipboard is empty', async () => {
    const { vault, bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    openNotebook('Research');
    // The 1.9.34 regression: a real Ctrl+V from grid focus never
    // delivered the native paste event, so an Explorer-copied file
    // silently did nothing. The key now reads the system clipboard in
    // the main process instead of waiting for the event.
    vi.mocked(bridge.vault.readSystemClipboard!).mockResolvedValue({
      paths: ['C:/Outside/Report.txt'],
      text: '',
      html: '',
    });
    vi.mocked(bridge.vault.pasteFileStart!).mockResolvedValue({
      source: 'C:/Outside/Report.txt',
      sourceInLibrary: false,
      notebookPath: 'Research',
      destinationName: 'Report.txt',
      sourceName: 'Report.txt',
      libraryEncrypted: false,
    });
    const pastedVault: VaultInfo = {
      ...vault,
      entries: [
        {
          name: 'Research',
          path: 'Research',
          kind: 'notebook',
          children: [
            { name: 'Idea.md', path: 'Research/Idea.md', kind: 'note', provenance: 'created' },
            { name: 'Report.txt', path: 'Research/Report.txt', kind: 'note', provenance: 'imported' },
            { name: 'Locked.md', path: 'Research/Locked.md', kind: 'note', provenance: 'created', protected: true },
          ],
        },
        archiveEntry(),
        { name: 'Root.md', path: 'Root.md', kind: 'note', provenance: 'created' },
      ],
    };
    vi.mocked(bridge.vault.pasteFileComplete!).mockResolvedValue({
      vault: pastedVault,
      path: 'Research/Report.txt',
    });
    pressGridKey(focusCell('Idea.md'), 'v');
    const dialog = await screen.findByRole('dialog', { name: 'Import file' });
    expect(within(dialog).getByRole('radio', { name: /Make a copy/ })).toBeChecked();
    expect(within(dialog).getByRole('textbox', { name: 'File name' })).toHaveValue('Report.txt');
    await waitFor(() =>
      expect(bridge.vault.pasteFileStart).toHaveBeenCalledWith('C:/Outside/Report.txt', 'Research'),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import' }));
    expect(await screen.findAllByText(/Pasted Report\.txt into Research\./)).not.toHaveLength(0);
    expect(screen.getByRole('gridcell', { name: 'Report.txt' })).toBeInTheDocument();
  });

  it('says nothing to paste on Ctrl+V when both clipboards are empty', async () => {
    const { bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    openNotebook('Research');
    vi.mocked(bridge.vault.readSystemClipboard!).mockResolvedValue({ paths: [], text: '', html: '' });
    pressGridKey(focusCell('Idea.md'), 'v');
    expect(await screen.findAllByText(/Nothing to paste\. Cut or copy an item first\./)).not.toHaveLength(0);
    expect(bridge.vault.pasteFileStart).not.toHaveBeenCalled();
  });

  it('places cut and copied items on the system clipboard as files', async () => {
    const { bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    openNotebook('Research');
    pressGridKey(focusCell('Idea.md'), 'c');
    await waitFor(() =>
      expect(bridge.vault.copyEntryToSystemClipboard).toHaveBeenCalledWith('Research/Idea.md'),
    );
    pressGridKey(focusCell('Report.txt'), 'x');
    await waitFor(() =>
      expect(bridge.vault.copyEntryToSystemClipboard).toHaveBeenCalledWith('Research/Report.txt'),
    );
  });

  it('a failed system copy announces the failure and keeps the in-app copy', async () => {
    const { vault, bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    vi.mocked(bridge.vault.copyEntryToSystemClipboard!).mockRejectedValue(
      new Error('Clipboard unavailable.'),
    );
    const copiedVault: VaultInfo = {
      ...vault,
      entries: [
        researchEntry(),
        {
          name: 'Archive',
          path: 'Archive',
          kind: 'notebook',
          children: [
            { name: 'Archived.md', path: 'Archive/Archived.md', kind: 'note', provenance: 'created' },
            { name: 'Idea copy.md', path: 'Archive/Idea copy.md', kind: 'note', provenance: 'created' },
          ],
        },
        { name: 'Root.md', path: 'Root.md', kind: 'note', provenance: 'created' },
      ],
    };
    vi.mocked(bridge.vault.copyEntry!).mockResolvedValue(copiedVault);

    openNotebook('Research');
    pressGridKey(focusCell('Idea.md'), 'c');
    expect(
      await screen.findAllByText(
        /Copied Idea\.md in the app, but the file could not be placed on the system clipboard\./,
      ),
    ).not.toHaveLength(0);
    openNotebook('Archive');
    pressGridKey(focusCell('Archived.md'), 'v');
    await waitFor(() =>
      expect(bridge.vault.copyEntry).toHaveBeenCalledWith('Research/Idea.md', 'Archive/Idea copy.md'),
    );
    expect(await screen.findAllByText(/Copied Idea\.md as Idea copy\.md into Archive\./)).not.toHaveLength(0);
  });

  it('refuses to paste a cut item back into its own notebook', async () => {
    const { bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    openNotebook('Research');
    pressGridKey(focusCell('Idea.md'), 'x');
    pressGridKey(focusCell('Report.txt'), 'v');
    expect(await screen.findAllByText(/Already in Research\./)).not.toHaveLength(0);
    expect(bridge.vault.move).not.toHaveBeenCalled();
  });

  it('blocks pasting a cut protected note until it is unprotected, then moves it', async () => {
    const { vault, bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    const movedVault: VaultInfo = {
      ...vault,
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
          children: [
            { name: 'Archived.md', path: 'Archive/Archived.md', kind: 'note', provenance: 'created' },
            { name: 'Locked.md', path: 'Archive/Locked.md', kind: 'note', provenance: 'created' },
          ],
        },
        { name: 'Root.md', path: 'Root.md', kind: 'note', provenance: 'created' },
      ],
    };
    vi.mocked(bridge.vault.setProtection!).mockResolvedValue(vault);
    vi.mocked(bridge.vault.move).mockResolvedValue(movedVault);

    openNotebook('Research');
    pressGridKey(focusCell('Locked.md'), 'x');
    openNotebook('Archive');
    pressGridKey(focusCell('Archived.md'), 'v');
    const dialog = await screen.findByRole('dialog', { name: 'Protected item' });
    expect(bridge.vault.move).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Protected item' })).not.toBeInTheDocument());
    expect(bridge.vault.move).not.toHaveBeenCalled();

    pressGridKey(focusCell('Archived.md'), 'v');
    const retry = await screen.findByRole('dialog', { name: 'Protected item' });
    fireEvent.click(within(retry).getByRole('button', { name: 'Unprotect' }));
    await waitFor(() => expect(bridge.vault.setProtection).toHaveBeenCalledWith('Research/Locked.md', false));
    await waitFor(() => expect(bridge.vault.move).toHaveBeenCalledWith('Research/Locked.md', 'Archive/Locked.md'));
    expect(await screen.findAllByText(/Moved Locked\.md into Archive\./)).not.toHaveLength(0);
  });

  it('offers Cut, Copy, and Paste in a note menu, with Paste unavailable until something is cut or copied', async () => {
    const { bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    openNotebook('Research');
    const idea = focusCell('Idea.md');
    fireEvent.contextMenu(idea, { clientX: 12, clientY: 24 });
    const menu = screen.getByRole('menu', { name: 'Actions for Idea.md' });
    expect(within(menu).getByRole('menuitem', { name: 'Cut' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Copy' })).toBeInTheDocument();
    const paste = within(menu).getByRole('menuitem', { name: 'Paste' });
    expect(paste).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Cut' }));
    expect(await screen.findAllByText(/Cut Idea\.md\. Paste into a notebook to move it\./)).not.toHaveLength(0);

    fireEvent.contextMenu(focusCell('Idea.md'), { clientX: 12, clientY: 24 });
    const reopened = screen.getByRole('menu', { name: 'Actions for Idea.md' });
    expect(within(reopened).getByRole('menuitem', { name: 'Paste' })).toHaveAttribute('aria-disabled', 'false');
    fireEvent.click(within(reopened).getByRole('menuitem', { name: 'Paste' }));
    expect(await screen.findAllByText(/Already in Research\./)).not.toHaveLength(0);
    expect(bridge.vault.move).not.toHaveBeenCalled();
  });

  it('pasting a copied notebook from the open notebook grid while a note is open lands in that notebook', async () => {
    // 1.9.30 retest (b): copying a notebook and pasting into another
    // notebook's Notes and Files grid pasted into the Notebooks view
    // instead. With a note open, the grid lives in the navigation pane
    // and the open notebook is neither the tree selection nor the
    // selected tab, so the old target resolution fell through to the
    // Library root.
    const { vault, bridge } = renderLibrary();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    const copiedVault: VaultInfo = {
      ...vault,
      entries: [
        {
          ...researchEntry(),
          children: [
            ...(researchEntry().children ?? []),
            {
              name: 'Archive copy',
              path: 'Research/Archive copy',
              kind: 'notebook',
              children: [
                { name: 'Archived.md', path: 'Research/Archive copy/Archived.md', kind: 'note', provenance: 'created' },
              ],
            },
          ],
        },
        archiveEntry(),
        { name: 'Root.md', path: 'Root.md', kind: 'note', provenance: 'created' },
      ],
    };
    vi.mocked(bridge.vault.copyEntry!).mockResolvedValue(copiedVault);

    navigate('2');
    pressGridKey(focusCell('Archive'), 'c');
    expect(await screen.findAllByText(/Copied Archive\. Paste into a notebook to duplicate it\./)).not.toHaveLength(
      0,
    );
    openNotebook('Research');
    fireEvent.keyDown(focusCell('Idea.md'), { key: 'Enter' });
    await screen.findByRole('tab', { name: /Idea/ });
    // Paste with no row focused: the grid header names no item.
    fireEvent.keyDown(screen.getByRole('grid', { name: 'Notes and files' }), { key: 'v', ctrlKey: true });
    await waitFor(() =>
      expect(bridge.vault.copyEntry).toHaveBeenCalledWith('Archive', 'Research/Archive copy'),
    );
    expect(await screen.findAllByText(/Copied Archive as Archive copy into Research\./)).not.toHaveLength(0);
  });

  it('copies a note into another library on a different drive instead of rejecting the paste', async () => {
    // 1.9.30 retest (a): copying a note and pasting it into a folder in
    // another library failed — the clipboard was validated against the
    // library now open, which does not contain the copied item.
    const { other, bridge, menu } = renderTwoLibraries();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    const pastedVault: VaultInfo = {
      ...other,
      entries: [
        {
          name: 'Target',
          path: 'Target',
          kind: 'notebook',
          children: [
            { name: 'Kept.md', path: 'Target/Kept.md', kind: 'note', provenance: 'created' },
            { name: 'Idea copy.md', path: 'Target/Idea copy.md', kind: 'note', provenance: 'created' },
          ],
        },
      ],
    };
    pasteEntryFromLibraryMock(bridge).mockResolvedValue(pastedVault);

    openNotebook('Research');
    pressGridKey(focusCell('Idea.md'), 'c');
    expect(await screen.findAllByText(/Copied Idea\.md\. Paste into a notebook to duplicate it\./)).not.toHaveLength(
      0,
    );
    menu('open-vault');
    await screen.findByRole('heading', { name: 'Second', level: 2 });
    openNotebook('Target');
    pressGridKey(focusCell('Kept.md'), 'v');
    await waitFor(() =>
      expect(pasteEntryFromLibraryMock(bridge)).toHaveBeenCalledWith(
        'C:/Study',
        'Research/Idea.md',
        'Target/Idea copy.md',
        'copy',
      ),
    );
    expect(await screen.findAllByText(/Copied Idea\.md as Idea copy\.md into Target\./)).not.toHaveLength(0);
    expect(bridge.vault.copyEntry).not.toHaveBeenCalled();
  });

  it('cuts a notebook and pastes it into another library, moving it across libraries', async () => {
    // 1.9.30 retest (c): cutting a notebook and pasting into a different
    // library failed with "The cut or copied item is no longer in the
    // library."
    const { other, bridge, menu } = renderTwoLibraries();
    await screen.findByRole('heading', { name: 'Study', level: 2 });
    const pastedVault: VaultInfo = {
      ...other,
      entries: [
        {
          name: 'Target',
          path: 'Target',
          kind: 'notebook',
          children: [
            { name: 'Kept.md', path: 'Target/Kept.md', kind: 'note', provenance: 'created' },
            {
              name: 'Archive',
              path: 'Target/Archive',
              kind: 'notebook',
              children: [{ name: 'Archived.md', path: 'Target/Archive/Archived.md', kind: 'note', provenance: 'created' }],
            },
          ],
        },
      ],
    };
    pasteEntryFromLibraryMock(bridge).mockResolvedValue(pastedVault);

    navigate('2');
    pressGridKey(focusCell('Archive'), 'x');
    expect(await screen.findAllByText(/Cut Archive\. Paste into a notebook to move it\./)).not.toHaveLength(0);
    menu('open-vault');
    await screen.findByRole('heading', { name: 'Second', level: 2 });
    openNotebook('Target');
    pressGridKey(focusCell('Kept.md'), 'v');
    await waitFor(() =>
      expect(pasteEntryFromLibraryMock(bridge)).toHaveBeenCalledWith(
        'C:/Study',
        'Archive',
        'Target/Archive',
        'cut',
      ),
    );
    expect(await screen.findAllByText(/Moved Archive into Target\./)).not.toHaveLength(0);
    expect(bridge.vault.move).not.toHaveBeenCalled();
  });
});
