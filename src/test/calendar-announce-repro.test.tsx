import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import type { NotebookBridge } from '../shared/bridge';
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
        children: [
          { name: 'Plan.md', path: 'Research/Plan.md', kind: 'note', provenance: 'created' },
        ],
      },
    ],
  };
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
  render(<App />);
}

function shortcut(key: string, extra = {}) {
  fireEvent.keyDown(document.body, { key, ctrlKey: true, ...extra });
}

function statusText() {
  return within(screen.getByLabelText('Status bar')).getByRole('status').textContent;
}

describe('calendar announce repro', () => {
  it('announces Calendar in the status bar after Ctrl+5 from the notes grid', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' });
    // Open the Research notebook, then go to its Notes and Files grid.
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Research' }));
    shortcut('3');
    await within(screen.getByRole('tabpanel')).findByRole('heading', {
      name: 'Notes and Files in Research',
    });
    // Focus a cell in the Notes and Files grid, as Tristen would be.
    const cell = within(screen.getByRole('tabpanel')).getByRole('gridcell', { name: 'Plan.md' });
    cell.focus();
    expect(cell).toHaveFocus();
    // eslint-disable-next-line no-console
    console.log('BEFORE CTRL+5 status=', JSON.stringify(statusText()));

    shortcut('5');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Calendar in Study' });
    // eslint-disable-next-line no-console
    console.log('AFTER CTRL+5 status=', JSON.stringify(statusText()));
    // eslint-disable-next-line no-console
    console.log(
      'AFTER CTRL+5 activeElement=',
      document.activeElement?.tagName,
      document.activeElement?.getAttribute('role'),
      JSON.stringify(document.activeElement?.getAttribute('aria-label')),
    );
    await waitFor(() => expect(statusText()).toBe('Calendar'));
    expect(document.activeElement).toBe(screen.getByRole('tabpanel', { name: 'Calendar in Study' }));
  });

  it('announces Reminders after Ctrl+6 and Cognitive Tools after Ctrl+7', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Study' });
    shortcut('6');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Reminders in Study' });
    // eslint-disable-next-line no-console
    console.log('AFTER CTRL+6 status=', JSON.stringify(statusText()));
    await waitFor(() => expect(statusText()).toBe('Reminders'));
    shortcut('7');
    await within(screen.getByRole('tabpanel')).findByRole('heading', { name: 'Cognitive Tools in Study' });
    // eslint-disable-next-line no-console
    console.log('AFTER CTRL+7 status=', JSON.stringify(statusText()));
    await waitFor(() => expect(statusText()).toBe('Cognitive Tools'));
  });
});
