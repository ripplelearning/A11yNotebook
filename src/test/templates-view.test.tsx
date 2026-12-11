import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import type { NotebookBridge } from '../shared/bridge';
import type { MenuCommand } from '../shared/ipc';
import type { VaultInfo, VaultTask } from '../shared/types';
import { DEFAULT_SETTINGS, type NotebookSettings } from '../shared/settings';
import { vaultExtensions } from './vault-extensions';

afterEach(() => {
  delete window.a11yNotebook;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const contents: Record<string, string> = {
  'Templates/Daily.md': '# {{title}}\n\n{{date}}\n',
  'Templates/Meeting.md': '# {{title}}\n\nNotebook: {{notebook}}\n',
  'Templates/Work/Report.md': '# {{title}}\n\nNotebook: {{notebook}}\nClient: {{Client Name}}\n',
};

function setup() {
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
        children: [
          { name: 'Daily.md', path: 'Templates/Daily.md', kind: 'note', provenance: 'created' },
          { name: 'Meeting.md', path: 'Templates/Meeting.md', kind: 'note', provenance: 'created' },
          {
            name: 'Work',
            path: 'Templates/Work',
            kind: 'notebook',
            children: [{ name: 'Report.md', path: 'Templates/Work/Report.md', kind: 'note', provenance: 'created' }],
          },
        ],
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
      getSettings: vi.fn(
        async () => ({ ...DEFAULT_SETTINGS, showCommandButtons: true, templatesSeeded: true }) as NotebookSettings,
      ),
      getTasks: vi.fn(async () => [] as VaultTask[]),
      getLinkIndex: vi.fn(async () => ({ links: [] })),
      getBookmarks: vi.fn(async () => []),
      getFavorites: vi.fn(async () => []),
      getReminders: vi.fn(async () => []),
      search: vi.fn(async () => []),
      isNoteEncrypted: vi.fn(async () => false),
      onSecurityLocked: vi.fn(() => () => {}),
      readNote: vi.fn(async (path: string) => contents[path] ?? '# Plan\n'),
      saveNote: vi.fn(async () => {}),
      createNote: vi.fn(async () => vault),
      createNotebook: vi.fn(async () => vault),
      openWith: vi.fn(async () => ({ cancelled: false })),
      importEntry: vi.fn(),
      adoptEncrypted: vi.fn(),
    },
  };
  window.a11yNotebook = bridge as unknown as NotebookBridge;
  window.localStorage.setItem('a11y-notebook.tutorial', JSON.stringify({ suppressed: true, lastVersionSeen: '' }));
  render(<App />);
  return { bridge, menu: (command: MenuCommand) => act(() => menuListener?.(command)) };
}

function shortcut(key: string, extra = {}) {
  fireEvent.keyDown(document.body, { key, ctrlKey: true, ...extra });
}

function statusText() {
  return within(screen.getByLabelText('Status bar')).getByRole('status').textContent;
}

async function expectTemplatesView() {
  const heading = await within(screen.getByRole('tabpanel')).findByRole('heading', {
    name: 'Templates in Study',
  });
  return heading;
}

describe('templates view', () => {
  it('Ctrl+9 opens Templates, announces it, and lists built-ins and nested templates flat with folder path', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('9');
    const heading = await expectTemplatesView();
    await waitFor(() => expect(statusText()).toBe('Templates'), { timeout: 10000 });
    expect(document.activeElement).toBe(heading);
    // Daily is a seeded built-in: included like any other template file.
    expect(screen.getByRole('button', { name: 'Daily — Template' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Meeting — Template' })).toBeInTheDocument();
    // Nested templates list flat, with the folder path spoken.
    expect(screen.getByRole('button', { name: 'Report — Template — Templates/Work' })).toBeInTheDocument();
  });

  it('is reachable from Contents, where Templates and Notebooks counts both include the Templates folder', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('0');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Contents in Study' });
    // Research + Templates + Templates/Work: the Templates folder stays
    // in the Notebooks count as well as having its own entry.
    expect(screen.getByRole('button', { name: 'Notebooks (3)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Templates (3)' }));
    await expectTemplatesView();
    await waitFor(() => expect(statusText()).toBe('Templates'), { timeout: 10000 });
  });

  it('is reachable from the View menu', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    const viewGroup = screen.getByRole('group', { name: 'View' });
    fireEvent.click(within(viewGroup).getByRole('button', { name: 'Templates view' }));
    await expectTemplatesView();
    await waitFor(() => expect(statusText()).toBe('Templates'), { timeout: 10000 });
  });

  it('is reachable from the Command Palette', async () => {
    const { menu } = setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    menu('command-search');
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search Command Palette' }), {
      target: { value: 'Templates view' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Templates view' }));
    await expectTemplatesView();
    await waitFor(() => expect(statusText()).toBe('Templates'), { timeout: 10000 });
  });

  it('activating a template creates a new note from that template, pre-selected, outside the Templates folder', async () => {
    const { bridge } = setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('9');
    await expectTemplatesView();
    // Enter on a focused button is a click; the nested template is the
    // one that must come up pre-selected, not the first in the list.
    fireEvent.click(screen.getByRole('button', { name: 'Report — Template — Templates/Work' }));
    const dialog = await screen.findByRole('dialog', { name: 'New note from template' });
    expect(within(dialog).getByLabelText('Template')).toHaveValue('user:Templates/Work/Report.md');
    // The new note starts at the library root, never in Templates.
    expect(within(dialog).getByLabelText('Notebook')).toHaveValue('');
    fireEvent.change(within(dialog).getByLabelText('Notebook'), { target: { value: 'Research' } });
    fireEvent.change(within(dialog).getByLabelText('Note title'), { target: { value: 'Quarterly report' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create note' }));
    await waitFor(() => expect(bridge.vault.createNote).toHaveBeenCalled(), { timeout: 10000 });
    const [path, content] = bridge.vault.createNote.mock.calls[0] as unknown as [string, string];
    expect(path).toBe('Research/Quarterly report.md');
    // Only {{notebook}} auto-fills; every other field stays fillable.
    expect(content).toContain('Notebook: Research');
    expect(content).toContain('{{title}}');
    expect(content).toContain('{{Client Name}}');
  });

  it('"Edit template" on the context menu opens the template itself in editing mode', async () => {
    const { bridge } = setup();
    await screen.findByRole('heading', { name: 'Study' }, { timeout: 10000 });
    shortcut('9');
    await expectTemplatesView();
    const meeting = screen.getByRole('button', { name: 'Meeting — Template' });
    meeting.focus();
    fireEvent.keyDown(meeting, { key: 'F10', shiftKey: true });
    const menu = await screen.findByRole('menu', { name: 'Actions for Meeting.md' });
    expect(within(menu).getByRole('menuitem', { name: /New note from template/ })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Edit template/ }));
    await waitFor(
      () => expect(bridge.vault.readNote.mock.calls.some((call) => call[0] === 'Templates/Meeting.md')).toBe(true),
      { timeout: 10000 },
    );
    // Editing mode: the template's own source is the textbox, and no
    // new-note dialog opened.
    expect(await screen.findByRole('textbox', { name: 'Markdown source' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'New note from template' })).toBeNull();
    await waitFor(() => expect(statusText()).toBe('Editing template Meeting.'), { timeout: 10000 });
  });
});
