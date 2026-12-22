import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import type { NotebookBridge } from '../shared/bridge';
import type { MenuCommand } from '../shared/ipc';
import type { VaultEntry, VaultFavorite, VaultInfo, VaultTask } from '../shared/types';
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

function setup(
  favorites: VaultFavorite[] = [planFavorite],
  addResult?: VaultFavorite[],
  entries?: VaultEntry[],
) {
  const vault: VaultInfo = {
    path: '/study',
    name: 'Study',
    entries: entries ?? [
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
      removeFavorite: vi.fn(async (id: string) => favorites.filter((favorite) => favorite.id !== id)),
      addFavorite: vi.fn(async () => addResult ?? favorites),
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

async function selectPlanInGrid() {
  await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
  shortcut('2');
  const notebook = await screen.findByRole('gridcell', { name: 'Research' }, { timeout: 10000 });
  fireEvent.click(notebook);
  fireEvent.keyDown(notebook, { key: 'Enter' });
  const cell = await screen.findByRole('gridcell', { name: /Plan\.md/ }, { timeout: 10000 });
  fireEvent.click(cell);
  return cell;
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

  it('Ctrl+Alt+F announces the added favorite with its auto-assigned shortcut', async () => {
    const { bridge } = setup([], [planFavorite]);
    await selectPlanInGrid();
    fireEvent.keyDown(document.body, { key: 'f', ctrlKey: true, altKey: true });
    await waitFor(() => expect(bridge.vault.addFavorite).toHaveBeenCalled(), { timeout: 10000 });
    await waitFor(() => expect(statusText()).toBe('Added Plan to Favorites, shortcut Alt+1.'), {
      timeout: 10000,
    });
  });

  it('palette lists Add to Favorites and Manage Favorites, with no dead duplicate, and add works', async () => {
    const { bridge, menu } = setup([], [planFavorite]);
    await selectPlanInGrid();
    menu('command-search');
    const palette = await screen.findByRole('dialog', { name: 'Command palette' });
    fireEvent.change(within(palette).getByRole('searchbox', { name: 'Search Command Palette' }), {
      target: { value: 'Favorites' },
    });
    expect(within(palette).queryByRole('button', { name: 'Add selected item to Favorites' })).toBeNull();
    expect(within(palette).getByRole('button', { name: 'Add to Favorites' })).toBeInTheDocument();
    expect(within(palette).getByRole('button', { name: 'Manage Favorites' })).toBeInTheDocument();
    fireEvent.click(within(palette).getByRole('button', { name: 'Add to Favorites' }));
    await waitFor(() => expect(bridge.vault.addFavorite).toHaveBeenCalled(), { timeout: 10000 });
    await waitFor(() => expect(statusText()).toBe('Added Plan to Favorites, shortcut Alt+1.'), {
      timeout: 10000,
    });
  });

  it('Add Favorite browse stages several across groups, announces, and Apply saves them', async () => {
    const { bridge } = setup([], undefined, [
      {
        name: 'Research',
        path: 'Research',
        kind: 'notebook',
        children: [
          { name: 'Plan.md', path: 'Research/Plan.md', kind: 'note', provenance: 'created' },
          { name: 'Budget.xlsx', path: 'Research/Budget.xlsx', kind: 'attachment' },
          { name: 'Example.url', path: 'Research/Example.url', kind: 'link' },
          { name: 'Article.webpage.html', path: 'Research/Article.webpage.html', kind: 'webpage' },
          { name: 'Scores.grid.md', path: 'Research/Scores.grid.md', kind: 'note', provenance: 'created' },
        ],
      },
      {
        name: 'Templates',
        path: 'Templates',
        kind: 'notebook',
        children: [{ name: 'Meeting.md', path: 'Templates/Meeting.md', kind: 'note', provenance: 'created' }],
      },
      { name: 'Deck.cards.md', path: 'Deck.cards.md', kind: 'note', provenance: 'created' },
    ]);
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    // The browse button is the only add path in Manage Favorites.
    expect(within(dialog).queryByRole('button', { name: /Add .* to Favorites/ })).toBeNull();
    const addButton = within(dialog).getByRole('button', { name: 'Add Favorite…' });
    addButton.focus();
    fireEvent.click(addButton);
    const browse = await screen.findByRole('dialog', { name: 'Add Favorite' });
    // Group headings in order; every group here has items.
    expect(
      within(browse)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['Notebooks', 'Notes', 'Files', 'Links', 'Webpages', 'Templates', 'Cognitive tools']);
    // Focus lands on the first checkable item.
    expect(document.activeElement).toBe(
      within(browse).getByRole('checkbox', { name: 'Research — Notebook — Library root' }),
    );
    // Check several across groups: a note, a template, and a Grid.
    fireEvent.click(within(browse).getByRole('checkbox', { name: 'Plan — Note — Research' }));
    fireEvent.click(within(browse).getByRole('checkbox', { name: 'Meeting — Template — Templates' }));
    fireEvent.click(within(browse).getByRole('checkbox', { name: 'Scores — Grid — Research' }));
    expect(within(browse).getByRole('checkbox', { name: 'Deck — Flashcards — Library root' })).toBeInTheDocument();
    fireEvent.click(within(browse).getByRole('button', { name: 'Add selected to Favorites' }));
    // Back in Manage: staged with auto-assigned shortcuts in group
    // order, announced, focus returned to the Add Favorite… button,
    // and nothing saved until Apply.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Favorite' })).toBeNull(), {
      timeout: 10000,
    });
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      'Added Plan to Favorites, shortcut Alt+1. Added Meeting to Favorites, shortcut Alt+2. ' +
        'Added Scores to Favorites, shortcut Alt+3. Choose Apply to save.',
    );
    expect(within(dialog).getByLabelText('Shortcut for Plan')).toHaveValue('Alt+1');
    expect(within(dialog).getByLabelText('Shortcut for Meeting')).toHaveValue('Alt+2');
    expect(within(dialog).getByLabelText('Shortcut for Scores')).toHaveValue('Alt+3');
    expect(document.activeElement).toBe(addButton);
    expect(bridge.vault.saveFavorites).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(bridge.vault.saveFavorites).toHaveBeenCalled(), { timeout: 10000 });
    const saved = bridge.vault.saveFavorites.mock.calls[0][0] as VaultFavorite[];
    expect(saved.map((favorite) => [favorite.path, favorite.shortcut])).toEqual([
      ['Research/Plan.md', 'Alt+1'],
      ['Templates/Meeting.md', 'Alt+2'],
      ['Research/Scores.grid.md', 'Alt+3'],
    ]);
    expect(saved.find((favorite) => favorite.name === 'Scores')?.assetType).toBe('markdown-grid');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Manage Favorites' })).toBeNull(), {
      timeout: 10000,
    });
    await waitFor(() => expect(statusText()).toBe('Favorites saved.'), { timeout: 10000 });
  });

  it('browse marks already-favorited items checked and disabled, and stages only the rest', async () => {
    const { bridge } = setup([planFavorite]);
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Favorite…' }));
    const browse = await screen.findByRole('dialog', { name: 'Add Favorite' });
    const plan = within(browse).getByRole('checkbox', {
      name: 'Plan — Note — Research, already a favorite',
    });
    expect(plan).toBeChecked();
    expect(plan).toBeDisabled();
    // Empty groups are omitted: no Files, Links, Webpages, or Cognitive tools here.
    expect(
      within(browse)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['Notebooks', 'Notes', 'Templates']);
    fireEvent.click(within(browse).getByRole('checkbox', { name: 'Meeting — Template — Templates' }));
    fireEvent.click(within(browse).getByRole('button', { name: 'Add selected to Favorites' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Favorite' })).toBeNull(), {
      timeout: 10000,
    });
    // Plan keeps Alt+1; the staged Meeting takes the next free slot.
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      'Added Meeting to Favorites, shortcut Alt+2. Choose Apply to save.',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(bridge.vault.saveFavorites).toHaveBeenCalled(), { timeout: 10000 });
    const saved = bridge.vault.saveFavorites.mock.calls[0][0] as VaultFavorite[];
    expect(saved.map((favorite) => favorite.path)).toEqual(['Research/Plan.md', 'Templates/Meeting.md']);
  });

  it('browse Cancel and Escape stage nothing and return focus to Manage; Manage Cancel discards', async () => {
    const { bridge } = setup([]);
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    const addButton = within(dialog).getByRole('button', { name: 'Add Favorite…' });

    addButton.focus();
    fireEvent.click(addButton);
    let browse = await screen.findByRole('dialog', { name: 'Add Favorite' });
    fireEvent.click(within(browse).getByRole('checkbox', { name: 'Plan — Note — Research' }));
    fireEvent.click(within(browse).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Favorite' })).toBeNull(), {
      timeout: 10000,
    });
    expect(within(dialog).queryByLabelText('Name for Plan')).toBeNull();
    expect(document.activeElement).toBe(addButton);

    fireEvent.click(addButton);
    browse = await screen.findByRole('dialog', { name: 'Add Favorite' });
    fireEvent.click(within(browse).getByRole('checkbox', { name: 'Plan — Note — Research' }));
    fireEvent.keyDown(browse, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Favorite' })).toBeNull(), {
      timeout: 10000,
    });
    expect(within(dialog).queryByLabelText('Name for Plan')).toBeNull();
    expect(document.activeElement).toBe(addButton);

    // Stage one for real, then Manage Cancel discards it unsaved.
    fireEvent.click(addButton);
    browse = await screen.findByRole('dialog', { name: 'Add Favorite' });
    fireEvent.click(within(browse).getByRole('checkbox', { name: 'Plan — Note — Research' }));
    fireEvent.click(within(browse).getByRole('button', { name: 'Add selected to Favorites' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Favorite' })).toBeNull(), {
      timeout: 10000,
    });
    expect(within(dialog).getByLabelText('Name for Plan')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Manage Favorites' })).toBeNull(), {
      timeout: 10000,
    });
    expect(bridge.vault.saveFavorites).not.toHaveBeenCalled();
  });

  it('browse on an empty library says so and Cancel returns focus to Manage', async () => {
    setup([], undefined, []);
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    const addButton = within(dialog).getByRole('button', { name: 'Add Favorite…' });
    addButton.focus();
    fireEvent.click(addButton);
    const browse = await screen.findByRole('dialog', { name: 'Add Favorite' });
    expect(
      within(browse).getByText('There is nothing in this library to add to Favorites yet.'),
    ).toBeInTheDocument();
    expect(within(browse).getByRole('button', { name: 'Add selected to Favorites' })).toBeDisabled();
    expect(document.activeElement).toBe(within(browse).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(browse).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Favorite' })).toBeNull(), {
      timeout: 10000,
    });
    expect(document.activeElement).toBe(addButton);
  });

  it('Manage delete lands focus on the next Remove button, Apply persists, Ctrl+number works after', async () => {
    const { bridge } = setup([planFavorite, { ...templateFavorite, shortcut: 'Alt+2' }]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    const remove = within(dialog).getByRole('button', { name: 'Remove Plan' });
    remove.focus();
    fireEvent.click(remove);
    // Dialog stays open, focus inside on the next favorite's Remove.
    expect(screen.getByRole('dialog', { name: 'Manage Favorites' })).toBeInTheDocument();
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      'Removed Plan from Favorites. Choose Apply to save.',
    );
    await waitFor(
      () => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Remove Meeting' })),
      { timeout: 10000 },
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(
      () =>
        expect(bridge.vault.saveFavorites).toHaveBeenCalledWith([
          expect.objectContaining({ id: 'fav-2' }),
        ]),
      { timeout: 10000 },
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Manage Favorites' })).toBeNull(), {
      timeout: 10000,
    });
    shortcut('2');
    await screen.findByRole('heading', { name: /Notebooks in Study/ }, { timeout: 10000 });
    shortcut('8');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Favorites in Study' });
  });

  it('Manage delete of the only favorite lands focus on Apply', async () => {
    setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await openFavoritesView();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    const remove = within(dialog).getByRole('button', { name: 'Remove Plan' });
    remove.focus();
    fireEvent.click(remove);
    await waitFor(
      () => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Apply' })),
      { timeout: 10000 },
    );
  });

  it('Shift+F10 on a favorite opens the short menu: Open, Remove Favorite, Manage Favorites', async () => {
    setup([planFavorite, { ...templateFavorite, shortcut: 'Alt+2' }]);
    await openFavoritesView();
    const plan = screen.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ });
    plan.focus();
    fireEvent.keyDown(plan, { key: 'F10', shiftKey: true });
    const menu = await screen.findByRole('menu', { name: 'Actions for Plan' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Open', 'Remove Favorite', 'Manage Favorites']);
    // Escape closes the menu and focus returns to the favorite.
    fireEvent.keyDown(within(menu).getByRole('menuitem', { name: 'Open' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull(), { timeout: 10000 });
    expect(document.activeElement).toBe(plan);
  });

  it('the Menu key and right-click open the same short favorite menu', async () => {
    setup();
    await openFavoritesView();
    const plan = screen.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ });
    plan.focus();
    fireEvent.keyDown(plan, { key: 'ContextMenu' });
    let menu = await screen.findByRole('menu', { name: 'Actions for Plan' });
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(3);
    fireEvent.keyDown(within(menu).getByRole('menuitem', { name: 'Open' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull(), { timeout: 10000 });

    fireEvent.contextMenu(plan, { clientX: 10, clientY: 10 });
    menu = await screen.findByRole('menu', { name: 'Actions for Plan' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Open', 'Remove Favorite', 'Manage Favorites']);
  });

  it('Open on the favorite context menu opens the favorite', async () => {
    const { bridge } = setup();
    await openFavoritesView();
    const plan = screen.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ });
    plan.focus();
    fireEvent.keyDown(plan, { key: 'F10', shiftKey: true });
    const menu = await screen.findByRole('menu', { name: 'Actions for Plan' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Open' }));
    await waitFor(
      () => expect(bridge.vault.readNote.mock.calls.some((call) => call[0] === 'Research/Plan.md')).toBe(true),
      { timeout: 10000 },
    );
    await waitFor(() => expect(statusText()).toBe('Opened Plan.'), { timeout: 10000 });
  });

  it('Manage Favorites on the favorite context menu opens the Manage dialog', async () => {
    setup();
    await openFavoritesView();
    const plan = screen.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ });
    plan.focus();
    fireEvent.keyDown(plan, { key: 'F10', shiftKey: true });
    const menu = await screen.findByRole('menu', { name: 'Actions for Plan' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Manage Favorites' }));
    const dialog = await screen.findByRole('dialog', { name: 'Manage Favorites' });
    expect(within(dialog).getByLabelText('Name for Plan')).toBeInTheDocument();
  });

  it('Remove Favorite removes immediately without confirmation, announces, and focuses the next favorite', async () => {
    const { bridge } = setup([planFavorite, { ...templateFavorite, shortcut: 'Alt+2' }]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await openFavoritesView();
    const plan = screen.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ });
    plan.focus();
    fireEvent.keyDown(plan, { key: 'F10', shiftKey: true });
    const menu = await screen.findByRole('menu', { name: 'Actions for Plan' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Remove Favorite' }));
    await waitFor(() => expect(bridge.vault.removeFavorite).toHaveBeenCalledWith('fav-1'), {
      timeout: 10000,
    });
    expect(confirmSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Plan \(Alt\+1\)/ })).toBeNull(), {
      timeout: 10000,
    });
    await waitFor(() => expect(statusText()).toBe('Removed Plan from Favorites.'), { timeout: 10000 });
    await waitFor(
      () => expect(document.activeElement).toBe(screen.getByRole('button', { name: /Meeting \(Alt\+2\) — Note/ })),
      { timeout: 10000 },
    );
  });

  it('Remove Favorite on the last favorite focuses the previous favorite', async () => {
    setup([planFavorite, { ...templateFavorite, shortcut: 'Alt+2' }]);
    await openFavoritesView();
    const meeting = screen.getByRole('button', { name: /Meeting \(Alt\+2\) — Note/ });
    meeting.focus();
    fireEvent.keyDown(meeting, { key: 'F10', shiftKey: true });
    const menu = await screen.findByRole('menu', { name: 'Actions for Meeting' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Remove Favorite' }));
    await waitFor(() => expect(statusText()).toBe('Removed Meeting from Favorites.'), { timeout: 10000 });
    await waitFor(
      () => expect(document.activeElement).toBe(screen.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ })),
      { timeout: 10000 },
    );
  });

  it('Remove Favorite on the only favorite focuses Manage Favorites and shows the empty state', async () => {
    setup();
    await openFavoritesView();
    const plan = screen.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ });
    plan.focus();
    fireEvent.keyDown(plan, { key: 'F10', shiftKey: true });
    const menu = await screen.findByRole('menu', { name: 'Actions for Plan' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Remove Favorite' }));
    await waitFor(() => expect(statusText()).toBe('Removed Plan from Favorites.'), { timeout: 10000 });
    expect(screen.getByText(/No favorites yet/)).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Manage Favorites' })), {
      timeout: 10000,
    });
  });

  it('Ctrl+N in Favorites opens Add Favorites with already-favorites hidden, and saves immediately', async () => {
    const { bridge } = setup();
    await openFavoritesView();
    const plan = screen.getByRole('button', { name: /Plan \(Alt\+1\) — Note/ });
    plan.focus();
    shortcut('n');
    const dialog = await screen.findByRole('dialog', { name: 'Add Favorites' });
    expect(within(dialog).getByText(/Items already in Favorites are not shown/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Adding saves immediately/)).toBeInTheDocument();
    // Plan is already a favorite: hidden entirely, and its Notes group
    // is dropped. No checked/disabled already-a-favorite rows here.
    expect(within(dialog).queryByRole('checkbox', { name: /Plan/ })).toBeNull();
    expect(
      within(dialog)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['Notebooks', 'Templates']);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Research — Notebook — Library root' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Meeting — Template — Templates' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add selected to Favorites' }));
    // Saved right away — no Manage dialog, no Apply step.
    await waitFor(() => expect(bridge.vault.saveFavorites).toHaveBeenCalled(), { timeout: 10000 });
    const saved = bridge.vault.saveFavorites.mock.calls[0][0] as VaultFavorite[];
    expect(saved.map((favorite) => [favorite.path, favorite.shortcut])).toEqual([
      ['Research/Plan.md', 'Alt+1'],
      ['Research', 'Alt+2'],
      ['Templates/Meeting.md', 'Alt+3'],
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Favorites' })).toBeNull(), {
      timeout: 10000,
    });
    expect(screen.queryByRole('dialog', { name: 'Manage Favorites' })).toBeNull();
    await waitFor(
      () =>
        expect(statusText()).toBe(
          'Added Research to Favorites, shortcut Alt+2. Added Meeting to Favorites, shortcut Alt+3.',
        ),
      { timeout: 10000 },
    );
    // The new favorites are in the list, and focus returned to Plan.
    expect(screen.getByRole('button', { name: /Research \(Alt\+2\) — Notebook/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Meeting \(Alt\+3\) — Note/ })).toBeInTheDocument();
    expect(document.activeElement).toBe(plan);
  });

  it('Ctrl+N Add Favorites says everything is already favorited when nothing is left to add', async () => {
    setup([{ ...planFavorite, path: 'Plan.md' }], undefined, [
      { name: 'Plan.md', path: 'Plan.md', kind: 'note', provenance: 'created' },
    ]);
    await openFavoritesView();
    shortcut('n');
    const dialog = await screen.findByRole('dialog', { name: 'Add Favorites' });
    expect(within(dialog).getByText('Everything in this library is already in Favorites.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Add selected to Favorites' })).toBeDisabled();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Favorites' })).toBeNull(), {
      timeout: 10000,
    });
  });

  it('Ctrl+N Add Favorites announces no shortcut when all ten slots are taken', async () => {
    const slots = ['Alt+1', 'Alt+2', 'Alt+3', 'Alt+4', 'Alt+5', 'Alt+6', 'Alt+7', 'Alt+8', 'Alt+9', 'Alt+0'];
    const full = slots.map((shortcut, index) => ({
      id: `fav-full-${index}`,
      path: `Other/Item${index}.md`,
      kind: 'note' as const,
      name: `Item${index}`,
      shortcut,
      order: index,
      created: '2026-12-08T00:00:00.000Z',
    }));
    const { bridge } = setup(full);
    await openFavoritesView();
    shortcut('n');
    const dialog = await screen.findByRole('dialog', { name: 'Add Favorites' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Plan — Note — Research' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add selected to Favorites' }));
    await waitFor(() => expect(bridge.vault.saveFavorites).toHaveBeenCalled(), { timeout: 10000 });
    const saved = bridge.vault.saveFavorites.mock.calls[0][0] as VaultFavorite[];
    expect(saved.find((favorite) => favorite.path === 'Research/Plan.md')?.shortcut).toBeUndefined();
    await waitFor(() => expect(statusText()).toBe('Added Plan to Favorites.'), { timeout: 10000 });
  });

  it('a failed Ctrl+N save keeps Add Favorites open with the selection and an alert', async () => {
    const { bridge } = setup();
    await openFavoritesView();
    shortcut('n');
    const dialog = await screen.findByRole('dialog', { name: 'Add Favorites' });
    const meeting = within(dialog).getByRole('checkbox', { name: 'Meeting — Template — Templates' });
    fireEvent.click(meeting);
    bridge.vault.saveFavorites.mockRejectedValueOnce(new Error('disk full'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add selected to Favorites' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Nothing was saved/);
    expect(screen.getByRole('dialog', { name: 'Add Favorites' })).toBeInTheDocument();
    expect(meeting).toBeChecked();
    // Retrying with a working save closes the dialog and announces.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add selected to Favorites' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Favorites' })).toBeNull(), {
      timeout: 10000,
    });
    await waitFor(() => expect(statusText()).toBe('Added Meeting to Favorites, shortcut Alt+2.'), { timeout: 10000 });
  });

  it('Ctrl+N outside Favorites keeps the current-view behavior', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('2');
    await screen.findByRole('heading', { name: /Notebooks in Study/ }, { timeout: 10000 });
    shortcut('n');
    expect(await screen.findByRole('dialog', { name: 'New notebook' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Add Favorites' })).toBeNull();
  });

  it('grids speak the favorite suffix with tooltip; non-favorites are unchanged', async () => {
    setup([
      planFavorite,
      {
        id: 'fav-3',
        path: 'Research',
        kind: 'notebook',
        name: 'Research',
        shortcut: 'Alt+2',
        order: 1,
        created: '2026-12-08T00:00:00.000Z',
      },
    ]);
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('2');
    const notebookCell = await screen.findByRole(
      'gridcell',
      { name: 'Research, favorite, Alt+2' },
      { timeout: 10000 },
    );
    expect(notebookCell).toHaveAttribute('title', 'Research, favorite, Alt+2');
    const templatesCell = screen.getByRole('gridcell', { name: 'Templates' });
    expect(templatesCell).not.toHaveAttribute('title');
    fireEvent.click(notebookCell);
    fireEvent.keyDown(notebookCell, { key: 'Enter' });
    const planCell = await screen.findByRole(
      'gridcell',
      { name: 'Plan.md, favorite, Alt+1' },
      { timeout: 10000 },
    );
    expect(planCell).toHaveAttribute('title', 'Plan.md, favorite, Alt+1');
  });
});
