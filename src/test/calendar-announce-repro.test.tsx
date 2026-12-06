import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import type { NotebookBridge } from '../shared/bridge';
import type { MenuCommand } from '../shared/ipc';
import type { VaultEntry, VaultInfo, VaultTask } from '../shared/types';
import { DEFAULT_SETTINGS, type NotebookSettings } from '../shared/settings';
import { vaultExtensions } from './vault-extensions';

afterEach(() => {
  delete window.a11yNotebook;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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
      isNoteEncrypted: vi.fn(async () => false),
      onSecurityLocked: vi.fn(() => () => {}),
      readNote: vi.fn(async () => '# Plan\n'),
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
  return { menu: (command: MenuCommand) => act(() => menuListener?.(command)) };
}

function shortcut(key: string, extra = {}) {
  fireEvent.keyDown(document.body, { key, ctrlKey: true, ...extra });
}

function statusText() {
  return within(screen.getByLabelText('Status bar')).getByRole('status').textContent;
}

async function sampleStatus(label: string, ms: number) {
  const samples: (string | null)[] = [];
  const start = Date.now();
  while (Date.now() - start < ms) {
    samples.push(statusText());
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  // eslint-disable-next-line no-console
  console.log(label, JSON.stringify(samples));
  return samples;
}

describe('calendar announce repro', () => {
  it('status sequence across Ctrl+5 when the bar already says Notes and Files in Research', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' });
    // Navigate by shortcut so the status bar holds the notes-files label,
    // exactly as in Tristen's real flow before she presses Ctrl+5.
    shortcut('2');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Notebooks in Study' });
    fireEvent.keyDown(await screen.findByRole('gridcell', { name: 'Research' }), { key: 'Enter' });
    await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Notes and Files in Research',
    });
    await waitFor(() => expect(statusText()).toBe('Notes and Files in Research'));
    const cell = within(screen.getByRole('tabpanel')).getByRole('gridcell', { name: 'Plan.md' });
    cell.focus();
    expect(cell).toHaveFocus();

    shortcut('5');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Calendar in Study' });
    const samples = await sampleStatus('STATUS SAMPLES AFTER CTRL+5:', 400);
    // eslint-disable-next-line no-console
    console.log(
      'FOCUSED AFTER CTRL+5:',
      JSON.stringify({
        tag: document.activeElement?.tagName,
        role: document.activeElement?.getAttribute('role'),
        ariaLabel: document.activeElement?.getAttribute('aria-label'),
      }),
    );
    expect(samples[samples.length - 1]).toBe('Calendar');
    expect(document.activeElement).toBe(screen.getByRole('tabpanel', { name: 'Calendar in Study' }));
  });

  it('menu command show-calendar announces Calendar too', async () => {
    const { menu } = setup();
    await screen.findByRole('heading', { name: 'Study' });
    shortcut('3');
    await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Notes and Files in Study',
    });
    menu('show-calendar');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Calendar in Study' });
    const samples = await sampleStatus('STATUS SAMPLES AFTER MENU show-calendar:', 400);
    expect(samples[samples.length - 1]).toBe('Calendar');
  });
});
