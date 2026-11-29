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
    pressGridKey(focusCell('Idea.md'), 'v');
    expect(await screen.findAllByText(/Nothing to paste\. Cut or copy an item first\./)).not.toHaveLength(0);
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
});
