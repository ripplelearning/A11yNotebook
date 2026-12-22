import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Profiler } from 'react';
import App from '../renderer/App';
import type { NotebookBridge } from '../shared/bridge';
import type { TaskLink } from '../shared/task-links';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';
import type { VaultEntry, VaultInfo, VaultTask } from '../shared/types';
import { DEFAULT_SETTINGS, type NotebookSettings } from '../shared/settings';
import { vaultExtensions } from './vault-extensions';
import { openTreeLeaf } from './library-navigation';

afterEach(() => {
  delete window.a11yNotebook;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(
  options: {
    mode?: 'read' | 'edit';
    entries?: VaultEntry[];
    settings?: Partial<NotebookSettings>;
    loadVault?: (vault: VaultInfo) => Promise<VaultInfo | null>;
    loadSettings?: (settings: NotebookSettings) => Promise<NotebookSettings>;
    getSecurityStatus?: NotebookBridge['vault']['getSecurityStatus'];
    onRender?: () => void;
  } = {},
) {
  const vault: VaultInfo = {
    path: '/study',
    name: 'Study',
    entries: options.entries ?? [
      {
        name: 'Research',
        path: 'Research',
        kind: 'notebook',
        children: [
          { name: 'Plan.md', path: 'Research/Plan.md', kind: 'note', provenance: 'created' },
          { name: 'Plan.html', path: 'Research/Plan.html', kind: 'note', provenance: 'imported' },
        ],
      },
    ],
  };
  let source = '# Plan\n';
  const bridge = {
    updater: {
      check: vi.fn(),
      download: vi.fn(),
      installNow: vi.fn(),
      onStatus: vi.fn(() => () => {}),
    },
    onMenuCommand: vi.fn(() => () => {}),
    vault: {
      ...vaultExtensions(),
      get: vi.fn(async () => (options.loadVault ? options.loadVault(vault) : vault)),
      open: vi.fn(async () => vault),
      createLibrary: vi.fn(async () => ({ name: 'New library', path: '/new', entries: [] })),
      getSettings: vi.fn(async () => {
        const settings = {
          ...DEFAULT_SETTINGS,
          showCommandButtons: true,
          ...options.settings,
          defaultNoteOpenMode: options.mode ?? options.settings?.defaultNoteOpenMode ?? 'read',
        } as NotebookSettings;
        return options.loadSettings ? options.loadSettings(settings) : settings;
      }),
      ...(options.getSecurityStatus ? { getSecurityStatus: vi.fn(options.getSecurityStatus) } : {}),
      getTasks: vi.fn(async () => []),
      getLinkIndex: vi.fn(async () => ({ links: [] })),
      getBookmarks: vi.fn(async () => []),
      isNoteEncrypted: vi.fn<(path: string) => Promise<boolean>>(async () => false),
      onSecurityLocked: vi.fn<(callback: () => void) => () => void>(() => () => {}),
      readNote: vi.fn(async () => source),
      saveNote: vi.fn(async (_path: string, content: string) => {
        source = content;
      }),
      createNote: vi.fn(async () => vault),
      createNotebook: vi.fn(async () => vault),
      openWith: vi.fn(async () => ({ cancelled: false })),
      importEntry: vi.fn(),
      adoptEncrypted: vi.fn<(_: string, password?: string) => Promise<VaultInfo | null>>(),
    },
  };
  window.a11yNotebook = bridge as unknown as NotebookBridge;
  render(
    <Profiler id="app" onRender={() => options.onRender?.()}>
      <App />
    </Profiler>,
  );
  return { bridge, vault };
}

function shortcut(key: string, extra = {}) {
  fireEvent.keyDown(document.body, { key, ctrlKey: true, ...extra });
}

async function openNotebookNote(notebook: string, note: string) {
  fireEvent.keyDown(await screen.findByRole('gridcell', { name: notebook }), { key: 'Enter' });
  await within(screen.getByRole('tabpanel')).findByText(`Items in ${notebook}`);
  fireEvent.keyDown(within(screen.getByRole('tabpanel')).getByRole('gridcell', { name: note }), { key: 'Enter' });
}

function openNavGridNote(name: string) {
  const navigation = screen.getByRole('complementary', { name: 'Navigation pane' });
  fireEvent.keyDown(within(navigation).getByRole('gridcell', { name }), { key: 'Enter' });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function newAssociatedTask() {
  shortcut('4');
  fireEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'New task' }));
  return screen.getByRole('dialog', { name: 'New task' });
}

describe('contextual shell document workflows', () => {
  it.each([
    ['0', 'Contents in Study', 'contents-heading'],
    // Ctrl+1/2/3 land focus in the view's grid and Ctrl+4 on the
    // Tasks heading when no tasks are showing (Dec 11, 2026: "Land
    // in the grid, announce the view"), aligning them with the
    // heading-focus views below. Before that decision the table
    // expected 'search' here — focus never moved at all, and the
    // new view was never announced.
    ['1', 'Study', 'grid'],
    ['2', 'Notebooks in Study', 'grid'],
    ['3', 'Notes and Files in Study', 'grid'],
    ['4', 'Tasks in Study', 'tasks-heading'],
    // The Calendar command moves focus into the calendar view by
    // design, onto the Calendar heading (App.tsx show-calendar): the
    // heading mounts with the view, so its name is the Calendar's,
    // unlike the tab panel, whose aria-label changes in the same
    // commit as the focus move and was announced stale. The repeat
    // press itself steals nothing.
    ['5', 'Calendar in Study', 'calendar-heading'],
    // Ctrl+6 (Reminders), Ctrl+7 (Cognitive Tools), and Ctrl+0
    // (Contents) land focus on each view's own heading the same way
    // (1.9.37, Area B): the headings mount with their views, so
    // their names are never the previous view's. Before the fix the
    // table expected 'search' here — focus never moved at all.
    ['6', 'Reminders in Study', 'reminders-heading'],
    ['7', 'Cognitive Tools in Study', 'assets-heading'],
  ])(
    'labels the exact %s destination after render and repeated navigation',
    async (key, heading, focusTarget) => {
      setup();
      await screen.findByRole('heading', { name: 'Study' });
      const search = screen.getByRole('button', { name: 'Search' });
      search.focus();
      shortcut(key);
      await within(screen.getByRole('tabpanel')).findByRole('heading', { name: heading });
      const panel = screen.getByRole('tabpanel', { name: heading });
      const focused = vi.fn();
      const blurred = vi.fn();
      panel.addEventListener('focus', focused);
      panel.addEventListener('blur', blurred);
      shortcut(key);
      await waitFor(() =>
        expect(within(screen.getByLabelText('Status bar')).getByRole('status')).not.toBeEmptyDOMElement(),
      );
      expect(screen.getByRole('tabpanel')).toBe(panel);
      if (focusTarget === 'panel') {
        expect(panel).toHaveFocus();
      } else if (focusTarget === 'grid') {
        // Focus is on a cell inside the view's grid, not left on the
        // Search button and not on the tab panel itself.
        expect(document.activeElement?.getAttribute('role')).toBe('gridcell');
        expect(panel.contains(document.activeElement)).toBe(true);
        expect(search).not.toHaveFocus();
      } else if (focusTarget.endsWith('-heading')) {
        expect(screen.getByRole('heading', { name: heading })).toHaveFocus();
      } else {
        expect(search).toHaveFocus();
      }
      expect(focused).not.toHaveBeenCalled();
      expect(blurred).not.toHaveBeenCalled();
    },
  );

  it('does not intercept IME events or shortcuts while a dialog is open', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' });
    // A restored library lands on Notebooks, so the composing shortcut
    // must leave Notebooks selected.
    expect(screen.getByRole('tab', { name: 'Notebooks' })).toHaveAttribute('aria-selected', 'true');
    shortcut('1', { isComposing: true });
    expect(screen.getByRole('tab', { name: 'Notebooks' })).toHaveAttribute('aria-selected', 'true');
    shortcut('2');
    shortcut('n');
    expect(screen.getByRole('dialog', { name: 'New notebook' })).toBeInTheDocument();
    shortcut('1');
    expect(screen.getByRole('tab', { name: 'Notebooks' })).toHaveAttribute('aria-selected', 'true');
  });

  it('creates a real library from Libraries and never calls the open-library picker', async () => {
    const { bridge } = setup();
    await screen.findByRole('heading', { name: 'Study' });
    shortcut('1');
    shortcut('n');
    await waitFor(() => expect(bridge.vault.createLibrary).toHaveBeenCalledOnce());
    expect(bridge.vault.open).not.toHaveBeenCalled();
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'New library' });
  });

  it('preserves explicit New notebook shortcut semantics while contextual New uses its customized binding', async () => {
    setup({ settings: { shortcuts: { 'new-contextual': 'Ctrl+Alt+N', 'new-notebook': 'Ctrl+N' } } });
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    expect(screen.getByRole('tabpanel', { name: 'Notes and Files in Research' })).toBeInTheDocument();
    shortcut('n');
    expect(screen.getByRole('dialog', { name: 'New notebook' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    shortcut('n', { altKey: true });
    expect(screen.getByRole('dialog', { name: 'New note' })).toBeInTheDocument();
  });

  it.each([false, true] as const)(
    'shows a superseded original in Notes and Files only when Show original files is %s',
    async (showOriginalFiles) => {
      setup({
        entries: [
          {
            name: 'Research',
            path: 'Research',
            kind: 'notebook',
            children: [
              { name: 'Original.md', path: 'Research/Original.md', kind: 'note', superseded: true },
              { name: 'Copy.md', path: 'Research/Copy.md', kind: 'note', provenance: 'imported' },
            ],
          },
        ],
        settings: { showOriginalFiles },
      });
      await screen.findByRole('heading', { name: 'Study' });
      fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
      shortcut('3');
      expect(screen.getByRole('gridcell', { name: 'Copy.md' })).toBeInTheDocument();
      if (showOriginalFiles) {
        expect(screen.getByRole('gridcell', { name: 'Original.md' })).toBeInTheDocument();
      } else {
        expect(screen.queryByRole('gridcell', { name: 'Original.md' })).not.toBeInTheDocument();
      }
    },
  );

  it('closes the open library with Ctrl+W from the Libraries view and focuses the libraries grid', async () => {
    const { bridge } = setup();
    await screen.findByRole('heading', { name: 'Study' });
    shortcut('1');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Study' });
    shortcut('w');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Libraries' });
    expect(
      within(screen.getByLabelText('Status bar')).getByRole('status'),
    ).toHaveTextContent('Closed library Study.');
    await waitFor(() => expect(bridge.vault.forgetLastOpened).toHaveBeenCalled());
    const active = document.activeElement as HTMLElement | null;
    expect(active?.getAttribute('role')).toBe('gridcell');
    expect(screen.getByRole('tabpanel', { name: 'Libraries' })).toContainElement(active);
  });

  it('closes a selected notebook with Ctrl+W and keeps the library open', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Notes and Files in Research',
    });
    shortcut('w');
    expect(
      within(screen.getByLabelText('Status bar')).getByRole('status'),
    ).toHaveTextContent('Closed notebook Research.');
    await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Notes and Files in Study',
    });
    // The library stays open: the notebook is still listed on the Notebooks screen.
    shortcut('2');
    expect(await screen.findByRole('gridcell', { name: 'Research' })).toBeInTheDocument();
  });

  it('opens a library on the Notebooks view', async () => {
    setup({ loadVault: async () => null as never });
    shortcut('1');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Libraries' });
    fireEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Open library' }));
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Notebooks in Study' });
  });

  it('deletes the open library from the grid with Delete-first confirmation and Escape cancelling', async () => {
    const { bridge } = setup();
    await screen.findByRole('heading', { name: 'Study' });
    shortcut('1');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Study' });
    const cell = screen.getByRole('gridcell', { name: 'Study' });
    cell.focus();
    fireEvent.keyDown(cell, { key: 'Delete' });
    const dialog = await screen.findByRole('dialog', { name: 'Delete library' });
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['Delete', 'Cancel']);
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete library' })).not.toBeInTheDocument());
    expect(bridge.vault.deleteLibrary).not.toHaveBeenCalled();
    cell.focus();
    fireEvent.keyDown(cell, { key: 'Delete' });
    const confirm = await screen.findByRole('dialog', { name: 'Delete library' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(bridge.vault.deleteLibrary).toHaveBeenCalledWith('/study'));
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Libraries' });
    expect(
      within(screen.getByLabelText('Status bar')).getByRole('status'),
    ).toHaveTextContent('Deleted library Study.');
  });

  it('offers Delete library from the grid context menu', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' });
    shortcut('1');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Study' });
    fireEvent.contextMenu(screen.getByRole('gridcell', { name: 'Study' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete library' }));
    await screen.findByRole('dialog', { name: 'Delete library' });
  });

  it.each(['settings-first', 'library-first'] as const)(
    'preserves notebook context with deferred initialization (%s)',
    async (ordering) => {
      const library = deferred<void>();
      const initialSettings = deferred<NotebookSettings>();
      const librarySettings = deferred<NotebookSettings>();
      const security = deferred<Awaited<ReturnType<NonNullable<NotebookBridge['vault']['getSecurityStatus']>>>>();
      const customized = {
        ...DEFAULT_SETTINGS,
        shortcuts: { 'new-contextual': 'Ctrl+Alt+N', 'new-notebook': 'Ctrl+N' },
      };
      let settingsCalls = 0;
      const { bridge } = setup({
        loadVault: async (vault) => {
          await library.promise;
          return vault;
        },
        loadSettings: () => (++settingsCalls === 1 ? initialSettings.promise : librarySettings.promise),
        getSecurityStatus: () => security.promise,
      });
      expect(screen.queryByRole('gridcell', { name: 'Research' })).not.toBeInTheDocument();
      if (ordering === 'settings-first') await act(async () => initialSettings.resolve(customized));
      await act(async () => library.resolve());
      const notebook = await screen.findByRole('gridcell', { name: 'Research' });
      fireEvent.click(notebook);
      shortcut('3');
      expect(screen.getByRole('tabpanel', { name: 'Notes and Files in Research' })).toBeInTheDocument();
      await act(async () => {
        librarySettings.resolve(customized);
        security.resolve({ enabled: false, locked: false, recoveryAvailable: false });
      });
      if (ordering === 'library-first') await act(async () => initialSettings.resolve(DEFAULT_SETTINGS));
      expect(notebook.closest('[role="row"]')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('tabpanel', { name: 'Notes and Files in Research' })).toBeInTheDocument();
      const search = screen.getByRole('button', { name: 'Search' });
      search.focus();
      shortcut('n');
      expect(screen.getByRole('dialog', { name: 'New notebook' })).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'New Notebook Name' })).toHaveFocus();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(search).toHaveFocus();
      shortcut('n', { altKey: true });
      const dialog = screen.getByRole('dialog', { name: 'New note' });
      fireEvent.change(within(dialog).getByLabelText('New Note Name'), { target: { value: 'Deferred' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'New note' }));
      await waitFor(() => expect(bridge.vault.createNote).toHaveBeenCalledWith('Research/Deferred.md'));
      expect(bridge.vault.createNotebook).not.toHaveBeenCalled();
    },
  );

  it('retains a notebook selected on the first library commit before passive startup effects', async () => {
    let selected = false;
    setup({
      settings: { shortcuts: { 'new-contextual': 'Ctrl+Alt+N', 'new-notebook': 'Ctrl+N' } },
      onRender: () => {
        const notebook = screen.queryByRole('gridcell', { name: 'Research' });
        if (notebook && !selected) {
          selected = true;
          // Model interaction after commit but before passive library-reset effects.
          notebook.click();
        }
      },
    });
    await screen.findByRole('heading', { name: 'Study' });
    expect(selected).toBe(true);
    expect(
      screen.getByRole('gridcell', { name: 'Research' }).closest('[role="row"]'),
    ).toHaveAttribute('aria-selected', 'true');
    shortcut('3');
    expect(screen.getByRole('tabpanel', { name: 'Notes and Files in Research' })).toBeInTheDocument();
    shortcut('n');
    expect(screen.getByRole('dialog', { name: 'New notebook' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    shortcut('n', { altKey: true });
    expect(screen.getByRole('dialog', { name: 'New note' })).toBeInTheDocument();
  });

  it('keeps contextual New disabled without a notebook after delayed settings load', async () => {
    const settings = deferred<NotebookSettings>();
    setup({ loadSettings: () => settings.promise });
    await screen.findByRole('heading', { name: 'Study' });
    await act(async () =>
      settings.resolve({
        ...DEFAULT_SETTINGS,
        shortcuts: { 'new-contextual': 'Ctrl+Alt+N', 'new-notebook': 'Ctrl+N' },
      }),
    );
    shortcut('3');
    expect(screen.getByRole('tabpanel', { name: 'Notes and Files in Study' })).toBeInTheDocument();
    shortcut('n', { altKey: true });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    shortcut('n');
    expect(screen.getByRole('dialog', { name: 'New notebook' })).toBeInTheDocument();
  });

  it('can disable contextual New without moving its default binding to another command', async () => {
    setup({ settings: { shortcuts: { 'new-contextual': '' } } });
    await screen.findByRole('heading', { name: 'Study' });
    shortcut('3');
    shortcut('n');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('uses notebook context for New note independently of the current file selection', async () => {
    const { bridge } = setup();
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    fireEvent.click(screen.getByRole('gridcell', { name: 'Plan.md' }));
    shortcut('n');
    const dialog = screen.getByRole('dialog', { name: 'New note' });
    fireEvent.change(within(dialog).getByLabelText('New Note Name'), { target: { value: 'Next' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'New note' }));
    await waitFor(() => expect(bridge.vault.createNote).toHaveBeenCalledWith('Research/Next.md'));
  });

  it('creates the task in Tasks and links it to the associated note', async () => {
    const { bridge } = setup();
    await screen.findByRole('heading', { name: 'Study' });
    const saveTaskLinks = wireTaskMocks(bridge);
    const dialog = newAssociatedTask();
    await within(dialog).findByRole('option', { name: 'Research/Plan.md' });
    fireEvent.change(within(dialog).getByLabelText('Associate with'), {
      target: { value: 'Research/Plan.md' },
    });
    fireEvent.change(within(dialog).getByLabelText('Task description'), { target: { value: 'Prepare <review>' } });
    fireEvent.change(within(dialog).getByLabelText('Due date, MM/DD/YYYY'), { target: { value: '11/01/2026' } });
    fireEvent.change(within(dialog).getByLabelText('Priority'), { target: { value: 'high' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    // The task is a new note in hidden task storage, never a line
    // written into the associated note — so the note's content is untouched.
    await waitFor(() =>
      expect(bridge.vault.createTask).toHaveBeenCalledWith({
        text: 'Prepare <review>',
        due: '2026-11-01',
        reminder: '',
        priority: 'high',
      }),
    );
    await waitFor(() =>
      expect(saveTaskLinks).toHaveBeenCalledWith([
        expect.objectContaining({
          kind: 'note',
          target: 'Research/Plan.md',
          taskPath: '.tasks/Prepare <review>.md',
        }),
      ]),
    );
    expect(bridge.vault.saveNote).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('tabpanel')).toHaveFocus();
    const table = await screen.findByRole('table', { name: 'Tasks in Study' });
    expect(within(table).getByRole('checkbox', { name: 'Prepare <review>' })).toBeInTheDocument();
    expect(
      within(table).getByRole('button', { name: 'Open note: Research/Plan.md' }),
    ).toBeInTheDocument();
  });

  it('creates a task without touching an unsaved associated note', async () => {
    const { bridge } = setup({ mode: 'edit' });
    await screen.findByRole('heading', { name: 'Study' });
    await openNotebookNote('Research', 'Plan.md');
    fireEvent.change(await screen.findByRole('textbox', { name: 'Markdown source' }), {
      target: { value: '# Unsaved' },
    });
    wireTaskMocks(bridge);
    const dialog = newAssociatedTask();
    await within(dialog).findByRole('option', { name: 'Research/Plan.md' });
    fireEvent.change(within(dialog).getByLabelText('Task description'), { target: { value: 'Do not overwrite' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    // The associated note is never written to, so unsaved edits in it
    // are no obstacle: the task is created and the note stays as it was.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).not.toBeInTheDocument());
    expect(bridge.vault.saveNote).not.toHaveBeenCalled();
    const table = await screen.findByRole('table', { name: 'Tasks in Study' });
    expect(within(table).getByRole('checkbox', { name: 'Do not overwrite' })).toBeInTheDocument();
  });

  it('offers an encrypted note as an association, since creating a task never writes to it', async () => {
    const { bridge } = setup();
    bridge.vault.isNoteEncrypted.mockResolvedValue(true);
    await screen.findByRole('heading', { name: 'Study' });
    wireTaskMocks(bridge);
    const dialog = newAssociatedTask();
    await within(dialog).findByRole('option', { name: 'Research/Plan.md' });
    fireEvent.change(within(dialog).getByLabelText('Task description'), { target: { value: 'Plan review' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(bridge.vault.createTask).toHaveBeenCalled());
    expect(bridge.vault.readNote).not.toHaveBeenCalled();
    expect(bridge.vault.saveNote).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).not.toBeInTheDocument());
  });

  it('offers ordinary notes as task associations, including notes whose origin record was lost, and excludes templates and cognitive assets', async () => {
    const { bridge } = setup({
      entries: [
        { name: 'Allowed.md', path: 'Allowed.md', kind: 'note', provenance: 'created' },
        { name: 'Secret.html', path: 'Secret.html', kind: 'note', provenance: 'imported' },
        // A note whose origin record was lost — for example, a cloud
        // sync replacing the file — is still an ordinary note in this
        // library and can still be associated with a task.
        { name: 'External.md', path: 'External.md', kind: 'note', provenance: 'unknown' },
        { name: 'Synced.md', path: 'Synced.md', kind: 'note' },
        { name: 'Map.outline.md', path: 'Map.outline.md', kind: 'note', provenance: 'created' },
        { name: 'Deck.cards.md', path: 'Deck.cards.md', kind: 'note', provenance: 'imported' },
        // Templates are not notes: a task can never link to one.
        { name: 'Daily.md', path: 'Templates/Daily.md', kind: 'note', provenance: 'created' },
      ],
    });
    await screen.findByRole('heading', { name: 'Study' });
    const dialog = newAssociatedTask();
    await within(dialog).findByRole('option', { name: 'Allowed.md' });
    const options = within(within(dialog).getByLabelText('Associate with')).getAllByRole('option');
    // An encrypted note can be associated with now: creating a task
    // never writes into it, so encryption no longer excludes it.
    expect(options.map((option) => option.textContent)).toEqual([
      'No association',
      'Allowed.md',
      'Secret.html',
      'External.md',
      'Synced.md',
    ]);
    expect(bridge.vault.readNote).not.toHaveBeenCalled();
  });

  it('reports the created task and its link in the status line', async () => {
    const { bridge } = setup();
    await screen.findByRole('heading', { name: 'Study' });
    wireTaskMocks(bridge);
    const dialog = newAssociatedTask();
    await within(dialog).findByRole('option', { name: 'Research/Plan.md' });
    fireEvent.change(within(dialog).getByLabelText('Associate with'), { target: { value: 'Research/Plan.md' } });
    fireEvent.change(within(dialog).getByLabelText('Task description'), { target: { value: 'Persist once' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(bridge.vault.saveNote).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Status bar')).toHaveTextContent(
      'Task created and linked to Research/Plan.md.',
    );
  });

  it('discards an in-flight note read when the library locks', async () => {
    const { bridge } = setup({ mode: 'edit' });
    await screen.findByRole('heading', { name: 'Study' });
    let resolveRead!: (source: string) => void;
    bridge.vault.readNote.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveRead = resolve;
        }),
    );
    await openNotebookNote('Research', 'Plan.md');
    await act(async () => {
      bridge.vault.onSecurityLocked.mock.calls[0][0]();
      resolveRead('# Must not appear');
    });
    expect(screen.queryByRole('tab', { name: 'Plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Markdown source' })).not.toBeInTheDocument();
    expect(screen.queryByText('Must not appear')).not.toBeInTheDocument();
  });

  it('offers every supported cognitive tool type and focuses its chooser for New', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' });
    shortcut('7');
    shortcut('n');
    const chooser = screen.getByRole('combobox', { name: 'New asset type' });
    await waitFor(() => expect(chooser).toHaveFocus());
    expect(
      within(chooser)
        .getAllByRole('option')
        .map((option) => option.getAttribute('value')),
    ).toEqual(['outline', 'mindmap', 'flashcards', 'markdown-grid']);
  });

  it.each([
    ['outline', '.outline.md', '- First item\n'],
    ['mindmap', '.mindmap.json', '{"id":"root","text":"Main idea","children":[]}\n'],
    ['flashcards', '.cards.md', 'Question :: Answer\n'],
    ['markdown-grid', '.grid.md', '| Column 1 | Column 2 |\n| --- | --- |\n| | |\n'],
  ])('creates and opens a complete %s asset', async (type, extension, content) => {
    const { bridge } = setup();
    bridge.vault.createAsset.mockResolvedValue({ name: 'Study', path: '/study', entries: [] });
    bridge.vault.readAsset.mockResolvedValue({ path: `New${extension}`, type, content });
    await screen.findByRole('heading', { name: 'Study' });
    shortcut('7');
    shortcut('n');
    fireEvent.change(screen.getByRole('combobox', { name: 'New asset type' }), { target: { value: type } });
    fireEvent.change(screen.getByRole('textbox', { name: 'New asset name' }), { target: { value: 'New' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create asset' }));
    await waitFor(() => expect(bridge.vault.createAsset).toHaveBeenCalledWith(`New${extension}`, content));
    await waitFor(() => expect(bridge.vault.readAsset).toHaveBeenCalledWith(`New${extension}`));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('preserves dirty cognitive changes and disables New until they are saved or discarded', async () => {
    const { bridge } = setup({
      entries: [{ name: 'Map.outline.md', path: 'Map.outline.md', kind: 'attachment', provenance: 'created' }],
    });
    bridge.vault.readAsset.mockResolvedValue({ path: 'Map.outline.md', type: 'outline', content: '- First item\n' });
    await screen.findByRole('heading', { name: 'Study' });
    await openTreeLeaf(/Map\.outline\.md/);
    const input = await screen.findByRole('textbox', { name: /Item text/ });
    fireEvent.change(input, { target: { value: 'Unsaved idea' } });
    const panel = screen.getByRole('tabpanel');
    panel.focus();
    const focused = vi.fn();
    panel.addEventListener('focus', focused);
    shortcut('7');
    expect(focused).not.toHaveBeenCalled();
    expect(screen.getByRole('tabpanel')).toBe(panel);
    expect(screen.getByRole('textbox', { name: /Item text/ })).toBe(input);
    expect(input).toHaveValue('Unsaved idea');
    expect(bridge.vault.readAsset).toHaveBeenCalledOnce();
    shortcut('n');
    expect(input).toHaveValue('Unsaved idea');
    expect(screen.getByRole('combobox', { name: 'New asset type' })).toBeDisabled();
    expect(bridge.vault.createAsset).not.toHaveBeenCalled();
  });

  it('restores the note\'s edit mode on tab return without discarding unsaved note edits', async () => {
    const { bridge } = setup({ mode: 'read', settings: { autosaveDelay: 0 } });
    await screen.findByRole('heading', { name: 'Study' });
    await openNotebookNote('Research', 'Plan.md');
    await screen.findByRole('heading', { name: 'Plan', level: 2 });
    shortcut('e');
    fireEvent.change(screen.getByRole('textbox', { name: 'Markdown source' }), { target: { value: '# Unsaved work' } });
    shortcut('3');
    fireEvent.click(screen.getByRole('tab', { name: 'Plan (unsaved)' }));
    // Returning to an open note restores its mode instead of resetting to the default.
    expect(screen.getByRole('textbox', { name: 'Markdown source' })).toHaveValue('# Unsaved work');
    shortcut('e');
    expect(screen.queryByRole('textbox', { name: 'Markdown source' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('tabpanel')).getByRole('heading', { name: 'Unsaved work' })).toBeInTheDocument();
    expect(bridge.vault.saveNote).not.toHaveBeenCalled();
  });

  it.each(['read', 'edit'] as const)(
    'uses the %s preference on open and reopen after close, and retains the note\'s mode on tab switch and repeated open',
    async (mode) => {
      const { bridge } = setup({ mode });
      await screen.findByRole('heading', { name: 'Study' });
      await openNotebookNote('Research', 'Plan.md');
      await screen.findByRole('heading', { name: 'Plan', level: 2 });
      const check = () => expect(!!screen.queryByRole('textbox', { name: 'Markdown source' })).toBe(mode === 'edit');
      const flippedCheck = () =>
        expect(!!screen.queryByRole('textbox', { name: 'Markdown source' })).toBe(mode !== 'edit');
      await waitFor(check);
      shortcut('e');
      shortcut('3');
      fireEvent.click(within(screen.getByRole('tablist')).getByRole('tab', { name: 'Plan' }));
      await waitFor(flippedCheck);
      await act(async () => {
        openNavGridNote('Plan.md');
      });
      await waitFor(flippedCheck);
    expect(bridge.vault.readNote).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Close Plan' }));
    // Closing the open note returns to the Notes and Files grid, focused on
    // the closed note's cell.
    await waitFor(() =>
      expect(
        within(screen.getByRole('grid', { name: 'Notes and files' })).getByRole('gridcell', { name: 'Plan.md' }),
      ).toHaveFocus(),
    );
    fireEvent.keyDown(
      within(screen.getByRole('grid', { name: 'Notes and files' })).getByRole('gridcell', { name: 'Plan.md' }),
      { key: 'Enter' },
    );
    await screen.findByRole('heading', { name: 'Plan', level: 2 });
    await waitFor(check);
    await waitFor(() => expect(bridge.vault.readNote).toHaveBeenCalledTimes(2));
  });

  it('opens missing-provenance library notes and assets natively, and still prompts for unsupported files', async () => {
    const { bridge } = setup({
      entries: [
        { name: 'External.md', path: 'External.md', kind: 'note', provenance: 'unknown' },
        { name: 'External.outline.md', path: 'External.outline.md', kind: 'attachment' },
        { name: 'Archive.zip', path: 'Archive.zip', kind: 'attachment' },
      ],
    });
    await screen.findByRole('heading', { name: 'Study' });
    await openTreeLeaf(/^External\.md/);
    await screen.findByRole('tab', { name: 'External' });
    expect(bridge.vault.readNote).toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Open external file' })).not.toBeInTheDocument();
    bridge.vault.readAsset.mockResolvedValue({ path: 'External.outline.md', type: 'outline', content: '- First item\n' });
    await openTreeLeaf(/^External\.outline\.md/);
    await waitFor(() => expect(bridge.vault.readAsset).toHaveBeenCalledWith('External.outline.md'));
    expect(screen.queryByRole('dialog', { name: 'Open external file' })).not.toBeInTheDocument();
    await openTreeLeaf(/^Archive\.zip/);
    const dialog = await screen.findByRole('dialog', { name: 'Open external file' });
    fireEvent.click(within(dialog).getByRole('button', { name: /Open with/i }));
    await waitFor(() => expect(bridge.vault.openWith).toHaveBeenCalledWith('Archive.zip'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('authenticates legacy encrypted recovery before reading or internally opening its note', async () => {
    const path = 'Legacy.md';
    const { bridge, vault } = setup({ entries: [{ name: path, path, kind: 'note' }] });
    bridge.vault.isNoteEncrypted.mockResolvedValue(true);
    let resolveAdoption!: (value: VaultInfo | null) => void;
    bridge.vault.adoptEncrypted.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAdoption = resolve;
        }),
    );
    await screen.findByRole('heading', { name: 'Study' });
    await openTreeLeaf(/Legacy\.md/);
    await waitFor(() => expect(bridge.vault.adoptEncrypted).toHaveBeenCalledWith(path, undefined));
    expect(bridge.vault.readNote).not.toHaveBeenCalled();
    expect(screen.queryByRole('tab', { name: 'Legacy' })).not.toBeInTheDocument();
    await act(async () =>
      resolveAdoption({ ...vault, entries: [{ name: path, path, kind: 'note', provenance: 'imported' }] }),
    );
    await screen.findByRole('tab', { name: 'Legacy' });
    expect(bridge.vault.readNote).toHaveBeenCalledWith(path, undefined);
    expect(bridge.vault.openWith).not.toHaveBeenCalled();
    expect(bridge.vault.saveNote).not.toHaveBeenCalled();
  });

  it('leaves legacy ciphertext unopened when native recovery consent is cancelled', async () => {
    const { bridge } = setup({ entries: [{ name: 'Legacy.md', path: 'Legacy.md', kind: 'note' }] });
    bridge.vault.isNoteEncrypted.mockResolvedValue(true);
    bridge.vault.adoptEncrypted.mockResolvedValue(null);
    await screen.findByRole('heading', { name: 'Study' });
    await openTreeLeaf(/Legacy\.md/);
    expect(bridge.vault.adoptEncrypted).toHaveBeenCalledOnce();
    expect(bridge.vault.readNote).not.toHaveBeenCalled();
    expect(bridge.vault.openWith).not.toHaveBeenCalled();
    expect(screen.queryByRole('tab', { name: 'Legacy' })).not.toBeInTheDocument();
  });

  it('uses the existing note-password dialog for authenticated legacy recovery', async () => {
    const path = 'Legacy.md';
    const { bridge, vault } = setup({ entries: [{ name: path, path, kind: 'note' }] });
    bridge.vault.isNoteEncrypted.mockResolvedValue(true);
    bridge.vault.adoptEncrypted.mockRejectedValueOnce(new Error('Enter this note’s password to recover it.'));
    bridge.vault.adoptEncrypted.mockResolvedValueOnce({
      ...vault,
      entries: [{ name: path, path, kind: 'note', provenance: 'imported' }],
    });
    await screen.findByRole('heading', { name: 'Study' });
    await openTreeLeaf(/Legacy\.md/);
    const dialog = await screen.findByRole('dialog', { name: 'Unlock encrypted note' });
    expect(bridge.vault.readNote).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('Note password'), { target: { value: 'local-test-password' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unlock note' }));
    await screen.findByRole('tab', { name: 'Legacy' });
    expect(bridge.vault.adoptEncrypted).toHaveBeenLastCalledWith(path, 'local-test-password');
    expect(bridge.vault.readNote).toHaveBeenCalledWith(path, 'local-test-password');
  });

  it('does not read a legacy note if recovery fails to establish managed provenance', async () => {
    const { bridge, vault } = setup({ entries: [{ name: 'Legacy.md', path: 'Legacy.md', kind: 'note' }] });
    bridge.vault.isNoteEncrypted.mockResolvedValue(true);
    bridge.vault.adoptEncrypted.mockResolvedValue(vault);
    await screen.findByRole('heading', { name: 'Study' });
    await openTreeLeaf(/Legacy\.md/);
    expect(bridge.vault.readNote).not.toHaveBeenCalled();
    expect(screen.queryByRole('tab', { name: 'Legacy' })).not.toBeInTheDocument();
  });

  it('ignores authenticated recovery completion after the library locks', async () => {
    const path = 'Legacy.md';
    const { bridge, vault } = setup({ entries: [{ name: path, path, kind: 'note' }] });
    bridge.vault.isNoteEncrypted.mockResolvedValue(true);
    let resolveAdoption!: (value: VaultInfo | null) => void;
    bridge.vault.adoptEncrypted.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAdoption = resolve;
        }),
    );
    await screen.findByRole('heading', { name: 'Study' });
    await openTreeLeaf(/Legacy\.md/);
    await waitFor(() => expect(bridge.vault.adoptEncrypted).toHaveBeenCalledOnce());
    await act(async () => {
      bridge.vault.onSecurityLocked.mock.calls[0][0]();
      resolveAdoption({ ...vault, entries: [{ name: path, path, kind: 'note', provenance: 'imported' }] });
    });
    expect(bridge.vault.readNote).not.toHaveBeenCalled();
    expect(screen.queryByRole('tab', { name: 'Legacy' })).not.toBeInTheDocument();
  });

  it('offers explicit Open With and Windows default application context actions', async () => {
    const { bridge } = setup({
      entries: [
        {
          name: 'Research',
          path: 'Research',
          kind: 'notebook',
          children: [{ name: 'External.md', path: 'Research/External.md', kind: 'attachment', provenance: 'unknown' }],
        },
      ],
    });
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    const entry = screen.getByRole('gridcell', { name: 'External.md' });
    fireEvent.contextMenu(entry);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open With…' }));
    await waitFor(() =>
      expect(bridge.vault.openWith).toHaveBeenCalledWith('Research/External.md', { makeDefault: false }),
    );
    fireEvent.contextMenu(entry);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Choose default application…' }));
    await waitFor(() =>
      expect(bridge.vault.openWith).toHaveBeenCalledWith('Research/External.md', { makeDefault: true }),
    );
  });

  it('keeps non-note views read-only even when the default note preference is Edit', async () => {
    setup({ mode: 'edit' });
    await screen.findByRole('heading', { name: 'Study' });
    for (const key of ['0', '1', '2', '3', '4', '5', '6', '7']) {
      shortcut(key);
      expect(screen.getByLabelText('Status bar')).toHaveTextContent('Mode: read-only');
    }
    shortcut('e');
    expect(screen.getByLabelText('Status bar')).toHaveTextContent('no note editor');
    expect(screen.getByLabelText('Status bar')).toHaveTextContent('Mode: read-only');
  });

  it.each(['pdf', 'docx', 'txt'])(
    'never offers an editor for managed %s previews under default Edit',
    async (extension) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(() => new Promise(() => {})),
      );
      const path = `Guide.${extension}`;
      const { bridge } = setup({
        mode: 'edit',
        entries: [{ name: path, path, kind: 'attachment', provenance: 'imported' }],
      });
      bridge.vault.readAttachment.mockResolvedValue({ path, kind: `.${extension}`, text: 'Read-only preview' });
      await screen.findByRole('heading', { name: 'Study' });
      await openTreeLeaf(new RegExp(`Guide\\.${extension}`));
      await screen.findByRole('tab', { name: path });
      expect(screen.getByLabelText('Status bar')).toHaveTextContent('Mode: read-only');
      shortcut('e');
      expect(screen.getByLabelText('Status bar')).toHaveTextContent('no note editor');
      expect(screen.queryByRole('textbox', { name: 'Markdown source' })).not.toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: 'HTML source' })).not.toBeInTheDocument();
    },
  );

  it('opens a CSV file in the spreadsheet view, not Cognitive Tools', async () => {
    const path = 'Budget.csv';
    const { bridge } = setup({
      entries: [{ name: path, path, kind: 'attachment', provenance: 'imported' }],
    });
    const workbook: SpreadsheetWorkbook = {
      sourceFormat: 'csv',
      sheets: [
        {
          name: 'Budget',
          rows: [[{ text: 'Rent' }, { text: '1200', value: 1200 }]],
          mergedCells: [],
          columnWidths: [],
        },
      ],
      unsupportedFeatures: [],
      truncated: false,
    };
    bridge.vault.readAttachment.mockResolvedValue({ path, kind: '.csv', text: '' });
    bridge.vault.readSpreadsheet.mockResolvedValue(structuredClone(workbook));
    await screen.findByRole('heading', { name: 'Study' });
    await openTreeLeaf(/Budget\.csv/);
    expect(await screen.findByLabelText('Rent, A1')).toBeInTheDocument();
    expect(document.title).not.toContain('Cognitive Tools');
  });

  it('keeps the tab panel labelled when note paths contain spaces and punctuation', async () => {
    setup({ entries: [{ name: 'A plan #1.md', path: 'A plan #1.md', kind: 'note', provenance: 'created' }] });
    await screen.findByRole('heading', { name: 'Study' });
    await openTreeLeaf(/A plan #1\.md/);
    const panel = await screen.findByRole('tabpanel', { name: 'A plan #1' });
    expect(screen.getByRole('tab', { name: 'A plan #1' })).toHaveAttribute('aria-controls', panel.id);
  });

  it('imports a compatible selected document without opening its managed copy', async () => {
    const { bridge, vault } = setup({
      entries: [
        {
          name: 'Research',
          path: 'Research',
          kind: 'notebook',
          children: [{ name: 'External.md', path: 'Research/External.md', kind: 'attachment', provenance: 'unknown' }],
        },
      ],
    });
    const pending = {
      source: 'Research/External.md',
      sourceInLibrary: true,
      notebookPath: 'Research',
      destinationName: 'External (imported).md',
      sourceName: 'External.md',
      libraryEncrypted: false,
    };
    bridge.vault.importEntry.mockResolvedValue(pending);
    bridge.vault.importComplete.mockResolvedValue({
      vault: {
        ...vault,
        entries: [...vault.entries, { name: 'Imported.md', path: 'Imported.md', kind: 'note', provenance: 'imported' }],
      },
      path: 'Imported.md',
    });
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    fireEvent.contextMenu(screen.getByRole('gridcell', { name: 'External.md' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Import file' }));
    await waitFor(() => expect(bridge.vault.importEntry).toHaveBeenCalledWith('Research/External.md'));
    await screen.findByRole('dialog', { name: 'Import file' });
    // An in-library import asks for the file name too, and the typed
    // name is threaded through to finish the import.
    const fileName = screen.getByRole('textbox', { name: 'File name' });
    expect(fileName).toHaveFocus();
    fireEvent.change(fileName, { target: { value: 'External copy.md' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() =>
      expect(bridge.vault.importComplete).toHaveBeenCalledWith(pending, 'copy', 'note', 'External copy.md'),
    );
    // The import finishes in the grid: the managed copy is listed, but
    // never opened automatically — the user opens it when ready.
    await waitFor(() =>
      expect(screen.getByLabelText('Status bar')).toHaveTextContent(
        'Document imported as an editable note. The original file was kept.',
      ),
    );
    expect(bridge.vault.readNote).not.toHaveBeenCalledWith('Imported.md', undefined);
    expect(screen.queryByRole('tab', { name: 'Imported' })).not.toBeInTheDocument();
    expect(bridge.vault.openWith).not.toHaveBeenCalled();
    // No document tab is open, so the notes grid in the main panel —
    // not the navigation pane's document-tab grid — lists the original.
    expect(await screen.findByRole('gridcell', { name: 'External.md' })).toBeInTheDocument();
  });

  it('does not offer import for incompatible files or try to read their bytes', async () => {
    const { bridge } = setup({
      entries: [
        {
          name: 'Research',
          path: 'Research',
          kind: 'notebook',
          children: [{ name: 'Program.exe', path: 'Research/Program.exe', kind: 'attachment', provenance: 'unknown' }],
        },
      ],
    });
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    fireEvent.contextMenu(screen.getByRole('gridcell', { name: 'Program.exe' }));
    expect(screen.queryByRole('menuitem', { name: 'Import file' })).not.toBeInTheDocument();
    expect(bridge.vault.importEntry).not.toHaveBeenCalled();
    expect(bridge.vault.readNote).not.toHaveBeenCalled();
  });

  it('opens a just-created note in Editing mode with the editor focused, even when the default open mode is read', async () => {
    setup({ mode: 'read' });
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    await screen.findByText('Items in Research');
    fireEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'New note' }));
    const dialog = screen.getByRole('dialog', { name: 'New note' });
    fireEvent.change(within(dialog).getByLabelText('New Note Name'), { target: { value: 'Fresh' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'New note' }));
    const editor = await screen.findByLabelText('Markdown source');
    expect(editor).toHaveFocus();
  });

  it('offers Create reminder from the context menu on a file and pre-selects it', async () => {
    const { bridge } = setup({
      entries: [
        {
          name: 'Research',
          path: 'Research',
          kind: 'notebook',
          children: [
            { name: 'Plan.md', path: 'Research/Plan.md', kind: 'note', provenance: 'created' },
            { name: 'Report.pdf', path: 'Research/Report.pdf', kind: 'attachment', provenance: 'imported' },
          ],
        },
      ],
    });
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    fireEvent.contextMenu(screen.getByRole('gridcell', { name: 'Report.pdf' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Create reminder' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create reminder' });
    expect(within(dialog).getByLabelText('Link to')).toHaveValue('file');
    expect(within(dialog).getByLabelText('File')).toHaveValue('Research/Report.pdf');
    fireEvent.change(within(dialog).getByLabelText('Reminder title'), { target: { value: 'Review report' } });
    fireEvent.change(within(dialog).getByLabelText('Date, MM/DD/YYYY'), { target: { value: '11/09/2026' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create reminder' }));
    await waitFor(() =>
      expect(bridge.vault.createReminder).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Review report', path: 'Research/Report.pdf' }),
      ),
    );
  });

  it('offers Create reminder from the context menu on a link and pre-selects it', async () => {
    const { bridge } = setup({
      entries: [
        {
          name: 'Research',
          path: 'Research',
          kind: 'notebook',
          children: [
            { name: 'Plan.md', path: 'Research/Plan.md', kind: 'note', provenance: 'created' },
            { name: 'Example.url', path: 'Research/Example.url', kind: 'link', provenance: 'imported' },
          ],
        },
      ],
    });
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    fireEvent.contextMenu(screen.getByRole('gridcell', { name: 'Example.url' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Create reminder' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create reminder' });
    expect(within(dialog).getByLabelText('Link to')).toHaveValue('link');
    expect(within(dialog).getByLabelText('Link')).toHaveValue('Research/Example.url');
    fireEvent.change(within(dialog).getByLabelText('Reminder title'), { target: { value: 'Check example' } });
    fireEvent.change(within(dialog).getByLabelText('Date, MM/DD/YYYY'), { target: { value: '11/09/2026' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create reminder' }));
    await waitFor(() =>
      expect(bridge.vault.createReminder).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Check example', path: 'Research/Example.url' }),
      ),
    );
  });

  it('offers Create task from the context menu on a note and pre-selects it as the associated note', async () => {
    const { bridge } = setup({
      entries: [
        {
          name: 'Research',
          path: 'Research',
          kind: 'notebook',
          children: [
            { name: 'Plan.md', path: 'Research/Plan.md', kind: 'note', provenance: 'created' },
            { name: 'Report.pdf', path: 'Research/Report.pdf', kind: 'attachment', provenance: 'imported' },
            { name: 'Example.url', path: 'Research/Example.url', kind: 'link', provenance: 'imported' },
          ],
        },
      ],
    });
    wireTaskMocks(bridge);
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    fireEvent.contextMenu(screen.getByRole('gridcell', { name: 'Plan.md' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Create task' }));
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    await waitFor(() =>
      expect(within(dialog).getByLabelText('Associate with')).toHaveValue('Research/Plan.md'),
    );
    fireEvent.change(within(dialog).getByLabelText('Task description'), { target: { value: 'Review the plan' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(bridge.vault.createTask).toHaveBeenCalledWith({
        text: 'Review the plan',
        due: '',
        reminder: '',
        priority: 'medium',
      }),
    );
    // The note itself is never written to: no checkbox line is appended.
    expect(bridge.vault.saveNote).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).not.toBeInTheDocument());
    const table = await screen.findByRole('table', { name: 'Tasks in Study' });
    expect(within(table).getByRole('checkbox', { name: 'Review the plan' })).toBeInTheDocument();
    expect(
      within(table).getByRole('button', { name: 'Open note: Research/Plan.md' }),
    ).toBeInTheDocument();
  });

  it('offers Create task from the context menu on a file and links the created task to it', async () => {
    const { bridge } = setup({
      entries: [
        {
          name: 'Research',
          path: 'Research',
          kind: 'notebook',
          children: [
            { name: 'Plan.md', path: 'Research/Plan.md', kind: 'note', provenance: 'created' },
            { name: 'Report.pdf', path: 'Research/Report.pdf', kind: 'attachment', provenance: 'imported' },
            { name: 'Example.url', path: 'Research/Example.url', kind: 'link', provenance: 'imported' },
          ],
        },
      ],
    });
    const saveTaskLinks = wireTaskMocks(bridge);
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    fireEvent.contextMenu(screen.getByRole('gridcell', { name: 'Report.pdf' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Create task' }));
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    // The task lives in Tasks; the file becomes its link.
    await waitFor(() =>
      expect(within(dialog).getByLabelText('Associate with')).toHaveValue('Research/Report.pdf'),
    );
    expect(
      within(dialog).getByText('Task will be saved in Tasks and linked to Research/Report.pdf.'),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Task description'), { target: { value: 'Check the report' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(saveTaskLinks).toHaveBeenCalledWith([
        expect.objectContaining({ kind: 'file', target: 'Research/Report.pdf', taskPath: '.tasks/Check the report.md' }),
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).not.toBeInTheDocument());
    const table = await screen.findByRole('table', { name: 'Tasks in Study' });
    expect(within(table).getByRole('checkbox', { name: 'Check the report' })).toBeInTheDocument();
    expect(
      within(table).getByRole('button', { name: 'Open file: Research/Report.pdf' }),
    ).toBeInTheDocument();
  });

  it('offers Create task from the context menu on a link and links the created task to it', async () => {
    const { bridge } = setup({
      entries: [
        {
          name: 'Research',
          path: 'Research',
          kind: 'notebook',
          children: [
            { name: 'Plan.md', path: 'Research/Plan.md', kind: 'note', provenance: 'created' },
            { name: 'Report.pdf', path: 'Research/Report.pdf', kind: 'attachment', provenance: 'imported' },
            { name: 'Example.url', path: 'Research/Example.url', kind: 'link', provenance: 'imported' },
          ],
        },
      ],
    });
    const saveTaskLinks = wireTaskMocks(bridge);
    await screen.findByRole('heading', { name: 'Study' });
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    fireEvent.contextMenu(screen.getByRole('gridcell', { name: 'Example.url' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Create task' }));
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    await waitFor(() =>
      expect(within(dialog).getByLabelText('Associate with')).toHaveValue('Research/Example.url'),
    );
    expect(
      within(dialog).getByText('Task will be saved in Tasks and linked to Research/Example.url.'),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Task description'), { target: { value: 'Visit the example' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(saveTaskLinks).toHaveBeenCalledWith([
        expect.objectContaining({
          kind: 'file',
          target: 'Research/Example.url',
          taskPath: '.tasks/Visit the example.md',
        }),
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).not.toBeInTheDocument());
    const table = await screen.findByRole('table', { name: 'Tasks in Study' });
    expect(within(table).getByRole('checkbox', { name: 'Visit the example' })).toBeInTheDocument();
    expect(
      within(table).getByRole('button', { name: 'Open file: Research/Example.url' }),
    ).toBeInTheDocument();
  });
});

/**
 * The task-link bridge methods are not part of the shared setup: the
 * file and link cases need a getTasks that re-reads the note the dialog
 * just saved, so the created task (with its stable id) is what the app
 * links, and a saveTaskLinks that records what was persisted.
 */
function wireTaskMocks(bridge: ReturnType<typeof setup>['bridge']) {
  const mocks = bridge.vault as unknown as Record<string, ReturnType<typeof vi.fn>>;
  // Created task notes live in hidden task storage, one note per task,
  // with a stable id — the same shape the service creates on disk.
  const created: VaultTask[] = [];
  mocks.createTask = vi.fn(
    async (input: {
      notebookPath?: string;
      text: string;
      due?: string;
      reminder?: string;
      priority?: string;
    }): Promise<VaultTask[]> => {
      const task: VaultTask = {
        id: `.tasks/${input.text}.md#test-task-id`,
        taskId: 'test-task-id',
        path: `.tasks/${input.text}.md`,
        line: 1,
        text: input.text,
        complete: false,
        ...(input.due ? { dueDate: input.due } : {}),
        ...(input.priority ? { priority: input.priority } : {}),
        ...(input.reminder ? { remindAt: input.reminder } : {}),
      };
      created.push(task);
      return [...created];
    },
  );
  mocks.getTasks = vi.fn(async () => [...created]);
  mocks.getTaskLinks = vi.fn(async () => []);
  const saveTaskLinks = vi.fn(async (next: TaskLink[]) => next);
  mocks.saveTaskLinks = saveTaskLinks;
  return saveTaskLinks;
}
