import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import type { NotebookBridge } from '../shared/bridge';
import type { VaultInfo } from '../shared/types';
import { vaultExtensions } from './vault-extensions';

const library: VaultInfo = {
  name: 'Study',
  path: 'C:/Study',
  entries: [
    {
      name: 'Research',
      path: 'Research',
      kind: 'notebook',
      children: [
        { name: 'Managed.md', path: 'Research/Managed.md', kind: 'note', provenance: 'created' },
        { name: 'Imported.md', path: 'Research/Imported.md', kind: 'note', provenance: 'imported' },
        { name: 'Outside.md', path: 'Research/Outside.md', kind: 'note', provenance: 'unknown' },
      ],
    },
  ],
};

function installBridge() {
  const bridge: NotebookBridge = {
    updater: {
      check: vi.fn(),
      download: vi.fn(),
      installNow: vi.fn(),
      onStatus: vi.fn(() => () => undefined),
    },
    onMenuCommand: vi.fn(() => () => undefined),
    vault: {
      ...vaultExtensions(),
      open: vi.fn(async () => library),
      get: vi.fn(async () => library),
      readNote: vi.fn(async () => '# Inside'),
      saveNote: vi.fn(),
      createNotebook: vi.fn(async () => library),
      createNote: vi.fn(async () => library),
      createSpreadsheet: vi.fn(async () => library),
      rename: vi.fn(async () => library),
      delete: vi.fn(async () => library),
      deletePermanently: vi.fn(async () => library),
      reveal: vi.fn(),
      openExternal: vi.fn(),
      openUrl: vi.fn(),
      importFile: vi.fn(async () => null),
      getTasks: vi.fn(async () => []),
      toggleTask: vi.fn(async () => []),
      getLinkIndex: vi.fn(async () => ({ links: [] })),
      getBookmarks: vi.fn(async () => []),
      lookupThesaurus: vi.fn(async () => []),
      getBibliography: vi.fn(async () => []),
      saveBibliography: vi.fn(async () => []),
      getCalendar: vi.fn(async () => []),
      saveCalendar: vi.fn(async (appointments) => appointments),
      fetchCitationMetadata: vi.fn(async () => ({})),
      toggleBookmark: vi.fn(async () => []),
      addBookmark: vi.fn(async () => []),
      removeBookmark: vi.fn(async () => []),
    },
  };
  window.a11yNotebook = bridge;
  return bridge;
}

async function showFiles() {
  await screen.findByRole('heading', { name: 'Study' });
  fireEvent.keyDown(await screen.findByRole('gridcell', { name: 'Research' }), { key: 'Enter' });
  fireEvent.keyDown(document.body, { ctrlKey: true, key: '3' });
  return screen.findByRole('grid', { name: 'Notes and files' });
}

afterEach(() => {
  delete window.a11yNotebook;
  vi.restoreAllMocks();
});

describe('provenance-aware row activation', () => {
  it.each(['Managed.md', 'Imported.md'])('opens %s internally without a chooser', async (name) => {
    const bridge = installBridge();
    render(<App />);
    const grid = await showFiles();
    fireEvent.keyDown(within(grid).getByRole('gridcell', { name }), { key: 'Enter' });
    await screen.findByRole('heading', { name: name.replace('.md', ''), level: 2 });
    expect(bridge.vault.readNote).toHaveBeenCalledWith(`Research/${name}`, undefined);
    expect(screen.queryByRole('dialog', { name: 'Open external file' })).not.toBeInTheDocument();
    expect(bridge.vault.openExternal).not.toHaveBeenCalled();
  });

  it('opens an unknown Markdown file inside the library without a chooser', async () => {
    const bridge = installBridge();
    render(<App />);
    const grid = await showFiles();
    fireEvent.keyDown(within(grid).getByRole('gridcell', { name: 'Outside.md' }), { key: 'Enter' });
    await screen.findByRole('heading', { name: 'Outside', level: 2 });
    expect(bridge.vault.readNote).toHaveBeenCalledWith('Research/Outside.md', undefined);
    expect(screen.queryByRole('dialog', { name: 'Open external file' })).not.toBeInTheDocument();
    expect(bridge.vault.openExternal).not.toHaveBeenCalled();
  });

  it('imports a separate copy without opening the returned destination, leaving the original unopened', async () => {
    const bridge = installBridge();
    const copy = {
      name: 'Outside imported.md',
      path: 'Research/Outside imported.md',
      kind: 'note' as const,
      provenance: 'imported' as const,
    };
    const importedLibrary = {
      ...library,
      entries: [{ ...library.entries[0], children: [...library.entries[0].children!, copy] }],
    };
    const pending = {
      source: 'Research/Outside.md',
      sourceInLibrary: true,
      notebookPath: 'Research',
      destinationName: 'Outside imported.md',
      sourceName: 'Outside.md',
      libraryEncrypted: false,
    };
    vi.mocked(bridge.vault.importEntry!).mockResolvedValue(pending);
    vi.mocked(bridge.vault.importComplete!).mockResolvedValue({ vault: importedLibrary, path: copy.path });
    render(<App />);
    const grid = await showFiles();
    const row = within(grid).getByRole('gridcell', { name: 'Outside.md' });
    fireEvent.contextMenu(row);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Import file' }));
    await screen.findByRole('dialog', { name: 'Import file' });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    // The copy lands in the grid, but never opens automatically — the
    // user opens it when ready.
    await waitFor(() =>
      expect(screen.getByLabelText('Status bar')).toHaveTextContent(
        'Document imported as an editable note. The original file was kept.',
      ),
    );
    await screen.findByRole('gridcell', { name: 'Outside imported.md' });
    expect(screen.queryByRole('heading', { name: 'Outside imported', level: 2 })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Outside imported' })).not.toBeInTheDocument();
    expect(bridge.vault.importEntry).toHaveBeenCalledWith('Research/Outside.md');
    expect(bridge.vault.importComplete).toHaveBeenCalledWith(pending, 'copy', 'note', 'Outside imported.md');
    expect(bridge.vault.readNote).not.toHaveBeenCalledWith(copy.path, undefined);
    expect(bridge.vault.readNote).not.toHaveBeenCalledWith('Research/Outside.md', undefined);
  });

  it('opens the file picker from a context menu opened without a library entry', async () => {
    const bridge = installBridge();
    render(<App />);
    const grid = await showFiles();
    fireEvent.contextMenu(grid);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Import file' }));
    await waitFor(() => expect(bridge.vault.importFile).toHaveBeenCalledWith('Research'));
    expect(bridge.vault.importEntry).not.toHaveBeenCalled();
  });

  it('does not reopen imported content if the library locks while import is pending', async () => {
    const bridge = installBridge();
    let lock!: () => void;
    bridge.vault.onSecurityLocked = (callback) => {
      lock = callback;
      return () => undefined;
    };
    let finish!: (value: Awaited<ReturnType<NonNullable<typeof bridge.vault.importEntry>>>) => void;
    vi.mocked(bridge.vault.importEntry!).mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    render(<App />);
    const grid = await showFiles();
    const row = within(grid).getByRole('gridcell', { name: 'Outside.md' });
    fireEvent.contextMenu(row);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Import file' }));
    await act(async () => lock());
    await act(async () =>
      finish({
        source: 'Research/Outside.md',
        sourceInLibrary: true,
        notebookPath: 'Research',
        destinationName: 'Outside imported.md',
        sourceName: 'Outside.md',
        libraryEncrypted: false,
      }),
    );
    expect(bridge.vault.readNote).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Open external file' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Status bar')).toHaveTextContent('Library locked.');
  });

  it('keeps the password-unlock flow available for a legacy encrypted note without provenance', async () => {
    const bridge = installBridge();
    bridge.vault.isNoteEncrypted = vi.fn(async () => true);
    bridge.vault.adoptEncrypted = vi.fn(async () => ({
      ...library,
      entries: [
        {
          ...library.entries[0],
          children: library.entries[0].children!.map((entry) =>
            entry.path === 'Research/Outside.md' ? { ...entry, provenance: 'imported' as const } : entry,
          ),
        },
      ],
    }));
    vi.mocked(bridge.vault.readNote).mockRejectedValueOnce(new Error('Enter this note’s password.'));
    render(<App />);
    const grid = await showFiles();
    fireEvent.keyDown(within(grid).getByRole('gridcell', { name: 'Outside.md' }), { key: 'Enter' });
    const dialog = await screen.findByRole('dialog', { name: 'Unlock encrypted note' });
    expect(screen.queryByRole('dialog', { name: 'Open external file' })).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Note password'), {
      target: { value: 'test-note-passphrase' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unlock note' }));
    await screen.findByRole('heading', { name: 'Outside', level: 2 });
    expect(bridge.vault.readNote).toHaveBeenCalledWith('Research/Outside.md', 'test-note-passphrase');
    expect(bridge.vault.importEntry).not.toHaveBeenCalled();
  });

  it('does not expose unknown assets in the direct Cognitive Tools editing selector', async () => {
    const bridge = installBridge();
    const assets: VaultInfo = {
      ...library,
      entries: [
        ...library.entries,
        { name: 'Outside.outline.md', path: 'Outside.outline.md', kind: 'note', provenance: 'unknown' },
        { name: 'Inside.outline.md', path: 'Inside.outline.md', kind: 'note', provenance: 'created' },
      ],
    };
    vi.mocked(bridge.vault.get).mockResolvedValue(assets);
    render(<App />);
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.keyDown(document.body, { key: '7', ctrlKey: true });
    const selector = await screen.findByRole('combobox', { name: 'Asset file' });
    expect(within(selector).queryByRole('option', { name: 'Outside.outline.md' })).not.toBeInTheDocument();
    expect(within(selector).getByRole('option', { name: 'Inside.outline.md' })).toBeInTheDocument();
    expect(bridge.vault.readAsset).not.toHaveBeenCalled();
  });
});
