import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import type { NotebookBridge } from '../shared/bridge';
import type { MenuCommand } from '../shared/ipc';
import type { VaultFavorite, VaultInfo, VaultTask } from '../shared/types';
import { DEFAULT_SETTINGS, type NotebookSettings } from '../shared/settings';
import { vaultExtensions } from './vault-extensions';

afterEach(() => {
  delete window.a11yNotebook;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const planFavorite: VaultFavorite = {
  id: 'fav-1',
  path: 'Research/Plan.md',
  kind: 'note',
  name: 'Plan',
  shortcut: 'Alt+1',
  order: 0,
  created: '2026-12-08T00:00:00.000Z',
};

const templateFavorite: VaultFavorite = {
  id: 'fav-2',
  path: 'Templates/Meeting.md',
  kind: 'note',
  name: 'Meeting',
  order: 1,
  created: '2026-12-08T00:00:00.000Z',
};

function setup(favorites: VaultFavorite[] = [planFavorite]) {
  const vault: VaultInfo = {
    path: '/study',
    name: 'Study',
    entries: [
      {
        name: 'Research',
        path: 'Research',
        kind: 'notebook',
        children: [{ name: 'Plan.md', path: 'Research/Plan.md', kind: 'note', provenance: 'created' }],
      },
      {
        name: 'Templates',
        path: 'Templates',
        kind: 'notebook',
        children: [{ name: 'Meeting.md', path: 'Templates/Meeting.md', kind: 'note', provenance: 'created' }],
      },
    ],
  };
  let menuListener: ((command: MenuCommand) => void) | undefined;
  const bridge = {
    updater: {
      check: vi.fn(),
      download: vi.fn(),
      installNow: vi.fn(),
      onStatus: vi.fn(() => () => {}),
    },
    onMenuCommand: (callback: (command: MenuCommand) => void) => {
      menuListener = callback;
      return () => {
        menuListener = undefined;
      };
    },
    vault: {
      ...vaultExtensions(),
      get: vi.fn(async () => vault),
      open: vi.fn(async () => vault),
      createLibrary: vi.fn(async () => ({ name: 'New library', path: '/new', entries: [] })),
      getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS, showCommandButtons: true }) as NotebookSettings),
      getTasks: vi.fn(async () => [] as VaultTask[]),
      getLinkIndex: vi.fn(async () => ({ links: [] })),
      getBookmarks: vi.fn(async () => []),
      getFavorites: vi.fn(async () => favorites),
      saveFavorites: vi.fn(async (staged: VaultFavorite[]) => staged),
      getReminders: vi.fn(async () => []),
      search: vi.fn(async () => []),
      isNoteEncrypted: vi.fn(async () => false),
      onSecurityLocked: vi.fn(() => () => {}),
      readNote: vi.fn(async (path: string) => (path === 'Templates/Meeting.md' ? '# Meeting\n' : '# Plan\n')),
      saveNote: vi.fn(async () => {}),
      createNote: vi.fn(async () => vault),
      createNotebook: vi.fn(async () => vault),
      openWith: vi.fn(async () => ({ cancelled: false })),
      importEntry: vi.fn(),
      adoptEncrypted: vi.fn(),
    },
  };
  window.a11yNotebook = bridge as unknown as NotebookBridge;
  window.localStorage.setItem(
    'a11y-notebook.tutorial',
    JSON.stringify({ suppressed: true, lastVersionSeen: '' }),
  );
  render(<App />);
  return { bridge, menu: (command: MenuCommand) => act(() => menuListener?.(command)) };
}

function shortcut(key: string, extra = {}) {
  fireEvent.keyDown(document.body, { key, ctrlKey: true, ...extra });
}

function statusText() {
  return within(screen.getByLabelText('Status bar')).getByRole('status').textContent;
}

async function openFavoritesView() {
  await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
  shortcut('8');
  await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Favorites in Study' });
}

describe('favorites view', () => {
  it('Ctrl+8 opens the Favorites view and announces Favorites', async () => {
    setup();
    await openFavoritesView();
    await waitFor(() => expect(statusText()).toBe('Favorites'), { timeout: 10000 });
    expect(document.activeElement).toBe(
      within(screen.getByRole('tabpanel')).getByRole('heading', { name: 'Favorites in Study' }),
    );
    expect(screen.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ })).toBeInTheDocument();
  });

  it('shows the empty state when there are no favorites', async () => {
    setup([]);
    await openFavoritesView();
    expect(screen.getByText(/No favorites yet/)).toBeInTheDocument();
  });

  it('Alt+1 opens the favorite note', async () => {
    const { bridge } = setup();
    await openFavoritesView();
    fireEvent.keyDown(document.body, { key: '1', altKey: true });
    await waitFor(
      () => expect(bridge.vault.readNote.mock.calls.some((call) => call[0] === 'Research/Plan.md')).toBe(true),
      { timeout: 10000 },
    );
    await waitFor(() => expect(statusText()).toBe('Opened Plan.'), { timeout: 10000 });
  });

  it('Alt+digit does not fire while editing text', async () => {
    const { bridge } = setup();
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ }));
    await waitFor(
      () => expect(bridge.vault.readNote.mock.calls.some((call) => call[0] === 'Research/Plan.md')).toBe(true),
      { timeout: 10000 },
    );
    // Switch the open note to edit mode: its source is a textbox, where
    // Option+digit types a character on macOS and Alt+digit must never
    // open a favorite.
    fireEvent.keyDown(document.body, { key: 'e', ctrlKey: true });
    const editor = await screen.findByRole('textbox', { name: 'Markdown source' });
    bridge.vault.readNote.mockClear();
    fireEvent.keyDown(editor, { key: '1', altKey: true });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(bridge.vault.readNote).not.toHaveBeenCalled();
  });

  it('opening a template favorite opens the new-note-from-template dialog', async () => {
    const { bridge } = setup([templateFavorite]);
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: /Meeting — Note/ }));
    await waitFor(
      () => expect(bridge.vault.readNote).toHaveBeenCalledWith('Templates/Meeting.md'),
      { timeout: 10000 },
    );
    await screen.findByRole('dialog', { name: 'New note from template' });
  });

  it('Manage dialog stages a rename: Apply saves, Cancel discards', async () => {
    const { bridge } = setup();
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    const nameInput = within(dialog).getByLabelText('Name for Plan');
    fireEvent.change(nameInput, { target: { value: 'Weekly plan' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(
      () =>
        expect(bridge.vault.saveFavorites).toHaveBeenCalledWith([
          expect.objectContaining({ id: 'fav-1', name: 'Weekly plan' }),
        ]),
      { timeout: 10000 },
    );
  });

  it('Manage dialog Cancel does not save', async () => {
    const { bridge } = setup();
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    fireEvent.change(within(dialog).getByLabelText('Name for Plan'), { target: { value: 'Changed' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Manage Favorites' })).toBeNull(), {
      timeout: 10000,
    });
    expect(bridge.vault.saveFavorites).not.toHaveBeenCalled();
  });

  it('Manage dialog delete asks first, then stages the removal for Apply', async () => {
    const { bridge } = setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Plan' }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(within(dialog).queryByLabelText('Name for Plan')).toBeNull();
    // Nothing writes until Apply.
    expect(bridge.vault.saveFavorites).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(bridge.vault.saveFavorites).toHaveBeenCalledWith([]), { timeout: 10000 });
  });

  it('Manage dialog delete cancelled keeps the favorite', async () => {
    const { bridge } = setup();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Plan' }));
    expect(within(dialog).getByLabelText('Name for Plan')).toBeInTheDocument();
    expect(bridge.vault.saveFavorites).not.toHaveBeenCalled();
  });

  it('Manage dialog slot assignment moves the slot from the previous holder', async () => {
    const { bridge } = setup([
      planFavorite,
      { ...templateFavorite, shortcut: 'Alt+2' },
    ]);
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    const slotSelect = within(dialog).getByLabelText('Shortcut for Meeting');
    fireEvent.change(slotSelect, { target: { value: 'Alt+1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(bridge.vault.saveFavorites).toHaveBeenCalled(), { timeout: 10000 });
    const saved = bridge.vault.saveFavorites.mock.calls[0][0] as VaultFavorite[];
    expect(saved.find((favorite) => favorite.id === 'fav-1')?.shortcut).toBeUndefined();
    expect(saved.find((favorite) => favorite.id === 'fav-2')?.shortcut).toBe('Alt+1');
  });
});
