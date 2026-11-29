import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import type { NotebookBridge } from '../shared/bridge';
import type { MenuCommand } from '../shared/ipc';
import type { VaultInfo } from '../shared/types';
import type { VaultChangedEvent } from '../shared/search';
import type { VaultReminderEvent } from '../shared/reminders';
import { DEFAULT_SETTINGS } from '../shared/settings';
import { vaultExtensions } from './vault-extensions';
import { openTreeLeaf } from './library-navigation';

afterEach(() => {
  delete window.a11yNotebook;
  vi.useRealTimers();
});

/**
 * Setup modeled on vault-feature-workflow.test.tsx, with two changes:
 * the autosave delay is the real 900 ms, and saveNote stays in flight
 * until resolveSaves() is called, so the test can hold a manual save
 * open across the autosave deadline.
 */
function setup() {
  let content = '# Note\n\ntext';
  let unlocked = true;
  const changedListeners = new Set<(event: VaultChangedEvent) => void>();
  let menuListener: (command: MenuCommand) => void = () => undefined;
  let lock: () => void = () => undefined;
  const reminderListeners = new Set<(event: VaultReminderEvent) => void>();
  const saveNoteResolvers: Array<() => void> = [];
  // Models IPC latency for disk reads: while held, readNote stays
  // in flight, so a disk check the watcher triggered can still be
  // running when more keystrokes land — as in the real app, where
  // the check crosses two IPC round trips.
  let readsHeld = false;
  const readResolvers: Array<() => void> = [];
  const vault: VaultInfo = {
    name: 'Study',
    path: '/study',
    entries: [
      {
        name: 'Note.md',
        path: 'Note.md',
        kind: 'note',
        provenance: 'created',
      },
    ],
  };
  const bridge: NotebookBridge = {
    vault: {
      ...vaultExtensions(),
      open: vi.fn(async () => vault),
      get: vi.fn(async () => vault),
      readNote: vi.fn(async () => {
        if (readsHeld) {
          await new Promise<void>((resolve) => readResolvers.push(resolve));
        }
        return content;
      }),
      saveNote: vi.fn(async (_path: string, value: string, expected?: string) => {
        // Models the main process faithfully: the baseline check
        // rejects a write whose expected content no longer matches
        // the disk, the rename lands (and the watcher reports it)
        // before the IPC resolves — the search-index rebuild holds
        // the promise open past the watcher event.
        if (expected !== undefined && expected !== content) {
          throw new Error('Note changed on disk. Resolve the conflict before saving.');
        }
        content = value;
        changedListeners.forEach((callback) =>
          callback({ vaultPath: '/study', paths: ['Note.md'], changedAt: Date.now() }),
        );
        return new Promise<void>((resolve) => {
          saveNoteResolvers.push(resolve);
        });
      }),
      createNote: vi.fn(async () => vault),
      createSpreadsheet: vi.fn(async () => vault),
      createNotebook: vi.fn(async () => vault),
      rename: vi.fn(async () => vault),
      delete: vi.fn(async () => vault),
      deletePermanently: vi.fn(async () => vault),
      reveal: vi.fn(async () => undefined),
      openExternal: vi.fn(async () => undefined),
      openUrl: vi.fn(async () => undefined),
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
      getSettings: vi.fn(async () => ({
        ...DEFAULT_SETTINGS,
        showCommandButtons: true,
        autosaveDelay: 900,
        reminderAlerts: false,
        noteEditLockMinutes: 0,
      })),
      getSecurityStatus: vi.fn(async () => ({
        enabled: false,
        locked: !unlocked,
        recoveryAvailable: false,
      })),
      unlockVault: vi.fn(async () => {
        unlocked = true;
        return vault;
      }),
      onSecurityLocked: (callback) => {
        lock = callback;
        return () => undefined;
      },
      onReminder: (callback) => {
        reminderListeners.add(callback);
        return () => {
          reminderListeners.delete(callback);
        };
      },
      onChanged: (callback) => {
        changedListeners.add(callback);
        return () => {
          changedListeners.delete(callback);
        };
      },
      search: vi.fn(async () => [
        {
          path: 'Note.md',
          title: 'Note',
          kind: 'note' as const,
          provenance: 'created' as const,
          notebook: '',
          tags: [],
          modified: '2026-10-03',
          snippet: 'matching text',
          score: 1,
        },
      ]),
    },
    updater: {
      check: vi.fn(async () => undefined),
      download: vi.fn(async () => undefined),
      installNow: vi.fn(async () => undefined),
      onStatus: () => () => undefined,
    },
    onMenuCommand: (callback) => {
      menuListener = callback;
      return () => {
        menuListener = () => undefined;
      };
    },
  };
  window.a11yNotebook = bridge;
  render(<App />);
  return {
    bridge,
    vault,
    menu: (command: MenuCommand) => act(() => menuListener(command)),
    lock: () => lock(),
    reminder: (event: VaultReminderEvent) => reminderListeners.forEach((callback) => callback(event)),
    readContent: () => content,
    holdReads: () => {
      readsHeld = true;
    },
    releaseReads: () => {
      readsHeld = false;
      readResolvers.splice(0).forEach((resolve) => resolve());
    },
    writeExternal: (value: string) => {
      content = value;
      changedListeners.forEach((callback) =>
        callback({ vaultPath: '/study', paths: ['Note.md'], changedAt: Date.now() }),
      );
    },
    resolveSaves: () => {
      saveNoteResolvers.splice(0).forEach((resolve) => resolve());
    },
  };
}

async function editNote() {
  await screen.findByRole('heading', { name: 'Study' });
  await openTreeLeaf(/Note\.md/);
  await screen.findByRole('heading', { name: 'Note', level: 2 });
  fireEvent.keyDown(document.body, { key: 'e', ctrlKey: true });
  return screen.findByRole('textbox', { name: 'Markdown source' });
}

describe('autosave/manual-save race', () => {
  it('a manual save just before the autosave deadline cancels the pending autosave', async () => {
    const { bridge, resolveSaves } = setup();
    const editor = await editNote();
    vi.useFakeTimers();
    fireEvent.change(editor, { target: { value: 'edited' } });
    await vi.advanceTimersByTimeAsync(800);
    fireEvent.keyDown(editor, { key: 's', ctrlKey: true });
    // The manual save is still in flight: its saveNote promise is
    // deferred, so the note has not re-rendered as saved yet and the
    // autosave effect's cleanup has not run.
    await vi.advanceTimersByTimeAsync(200);
    // Past the 900 ms autosave deadline. Without the fix the stale
    // autosave fires here and saveNote is called a second time with
    // the pre-save baseline, which the main process would reject as
    // "Note changed on disk".
    expect(bridge.vault.saveNote).toHaveBeenCalledTimes(1);
    expect(bridge.vault.saveNote).toHaveBeenCalledWith('Note.md', 'edited', '# Note\n\ntext');
    // Let the manual save finish and confirm it reports success with
    // no conflict dialog.
    await act(async () => {
      resolveSaves();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole('dialog', { name: 'Note changed on disk' })).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('Status bar')).getByRole('status')).toHaveTextContent('Saved Note.');
  });

  it('an autosave in flight does not turn the app’s own write into a conflict', async () => {
    const { bridge, resolveSaves, holdReads, releaseReads } = setup();
    const editor = await editNote();
    vi.useFakeTimers();
    fireEvent.change(editor, { target: { value: 'first edit' } });
    holdReads();
    await vi.advanceTimersByTimeAsync(900);
    // The autosave fired and its write landed on disk, but the save
    // is still in flight: the main-process index rebuild holds the
    // IPC open past the watcher event, and the disk check it
    // triggered is still waiting on its read.
    expect(bridge.vault.saveNote).toHaveBeenCalledTimes(1);
    // More keystrokes land while the save — and the disk check — are
    // still in flight.
    fireEvent.change(editor, { target: { value: 'first edit more' } });
    await act(async () => {
      releaseReads();
      await vi.advanceTimersByTimeAsync(150);
    });
    // The watcher reported the app's own write in the meantime; it
    // must not raise a conflict while the save that made it is still
    // pending.
    expect(screen.queryByRole('dialog', { name: 'Note changed on disk' })).not.toBeInTheDocument();
    await act(async () => {
      resolveSaves();
      await vi.advanceTimersByTimeAsync(0);
    });
    // The follow-up autosave for the remaining edits fires with the
    // fresh baseline and succeeds.
    await vi.advanceTimersByTimeAsync(900);
    expect(bridge.vault.saveNote).toHaveBeenCalledTimes(2);
    expect(bridge.vault.saveNote).toHaveBeenLastCalledWith('Note.md', 'first edit more', 'first edit');
    await act(async () => {
      resolveSaves();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole('dialog', { name: 'Note changed on disk' })).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('Status bar')).getByRole('status')).toHaveTextContent('Saved Note.');
  });

  it('a second autosave does not fire with the stale baseline while the first is in flight', async () => {
    const { bridge, resolveSaves } = setup();
    const editor = await editNote();
    vi.useFakeTimers();
    fireEvent.change(editor, { target: { value: 'first edit' } });
    await vi.advanceTimersByTimeAsync(900);
    expect(bridge.vault.saveNote).toHaveBeenCalledTimes(1);
    fireEvent.change(editor, { target: { value: 'first edit more' } });
    // Past the next autosave deadline while the first save is still
    // in flight: without the fix the second save fires with the
    // pre-save baseline and the main process rejects it as "Note
    // changed on disk".
    await vi.advanceTimersByTimeAsync(900);
    expect(bridge.vault.saveNote).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Note changed on disk' })).not.toBeInTheDocument();
    await act(async () => {
      resolveSaves();
      await vi.advanceTimersByTimeAsync(0);
    });
    await vi.advanceTimersByTimeAsync(900);
    expect(bridge.vault.saveNote).toHaveBeenCalledTimes(2);
    expect(bridge.vault.saveNote).toHaveBeenLastCalledWith('Note.md', 'first edit more', 'first edit');
    await act(async () => {
      resolveSaves();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole('dialog', { name: 'Note changed on disk' })).not.toBeInTheDocument();
  });

  it('a manual save waits for an in-flight autosave instead of racing it', async () => {
    const { bridge, resolveSaves } = setup();
    const editor = await editNote();
    vi.useFakeTimers();
    fireEvent.change(editor, { target: { value: 'first edit' } });
    await vi.advanceTimersByTimeAsync(900);
    expect(bridge.vault.saveNote).toHaveBeenCalledTimes(1);
    fireEvent.change(editor, { target: { value: 'first edit more' } });
    fireEvent.keyDown(editor, { key: 's', ctrlKey: true });
    // The manual save waits for the autosave: no second save fires yet.
    await vi.advanceTimersByTimeAsync(0);
    expect(bridge.vault.saveNote).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveSaves();
      await vi.advanceTimersByTimeAsync(0);
    });
    // The waited manual save now runs with the fresh baseline.
    expect(bridge.vault.saveNote).toHaveBeenCalledTimes(2);
    expect(bridge.vault.saveNote).toHaveBeenLastCalledWith('Note.md', 'first edit more', 'first edit');
    await act(async () => {
      resolveSaves();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole('dialog', { name: 'Note changed on disk' })).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('Status bar')).getByRole('status')).toHaveTextContent('Saved Note.');
  });

  it('a genuine outside edit still raises the conflict dialog', async () => {
    const { writeExternal } = setup();
    const editor = await editNote();
    vi.useFakeTimers();
    fireEvent.change(editor, { target: { value: 'my unsaved edits' } });
    await act(async () => {
      writeExternal('changed by another program');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole('dialog', { name: 'Note changed on disk' })).toBeInTheDocument();
  });
});
