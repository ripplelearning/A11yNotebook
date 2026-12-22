// @vitest-environment node
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS } from '../shared/ipc';
import { encryptNoteWithPassword, encryptRecord, unlockVault } from '../../electron/vault/security';
import { DEFAULT_REMINDER_DEFAULTS } from '../shared/reminder-defaults';
import { DEFAULT_SETTINGS } from '../shared/settings';

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  quit: [] as (() => void)[],
  root: '',
  userData: '',
  confirm: 1,
  failIndexRefreshAt: 0,
  refreshCount: 0,
  disableWatcher: false,
  failReminderWrite: false,
  partialRepairWrite: false,
  failRecentWrite: false,
  failSecurityWriteAt: 0,
  securityWriteCount: 0,
  derivationGate: undefined as undefined | (() => Promise<void>),
  derivedKeys: [] as Buffer[],
  captureGate: undefined as undefined | (() => Promise<void>),
  captureTitle: '.Research',
  captureImages: [] as Array<{ extension: string; bytes: Buffer }>,
  captureExtraUserFile: false,
  attachmentReadGate: undefined as undefined | (() => Promise<void>),
  assetReadGate: undefined as undefined | (() => Promise<void>),
  taskWriteGate: undefined as undefined | (() => Promise<void>),
  securityWriteGate: undefined as undefined | (() => Promise<void>),
  saveDialogGate: undefined as undefined | (() => Promise<void>),
  openDialogGate: undefined as undefined | (() => Promise<void>),
  openSelection: undefined as undefined | string,
  openCanceled: false,
  importConsentGate: undefined as undefined | (() => Promise<void>),
  failAuditWrite: false,
  failProvenanceWrite: false,
  auditWriteGate: undefined as undefined | (() => Promise<void>),
  messages: [] as { title?: string; message?: string; buttons?: string[]; defaultId?: number; cancelId?: number }[],
  savePath: '',
  saveCanceled: false,
  saveOptions: undefined as unknown,
  notificationsSupported: false,
  notifications: [] as { emit: (event: string) => void }[],
  reminderEvents: [] as unknown[],
  protocol: undefined as undefined | ((request: { url: string }) => Promise<Response>),
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readFile: async (...args: Parameters<typeof actual.readFile>) => {
      if (String(args[0]).endsWith('Private.png')) await mock.attachmentReadGate?.();
      if (String(args[0]).endsWith('Plan.outline.md')) await mock.assetReadGate?.();
      return actual.readFile(...args);
    },
    writeFile: async (...args: Parameters<typeof actual.writeFile>) => {
      if (
        mock.captureExtraUserFile &&
        String(args[0]).includes('Web Assets') &&
        path.basename(String(args[0])).startsWith('.import-')
      ) {
        mock.captureExtraUserFile = false;
        await actual.writeFile(path.join(path.dirname(String(args[0])), 'Concurrent-user.txt'), 'Keep this user data');
      }
      if (path.basename(String(args[0])).startsWith('.Topic.md.')) await mock.taskWriteGate?.();
      if (mock.failRecentWrite && String(args[0]).endsWith('recent-vault.json'))
        throw new Error('Recent-vault persistence failed.');
      if (mock.partialRepairWrite && path.basename(String(args[0])).includes('Reference.md')) {
        mock.partialRepairWrite = false;
        await actual.writeFile(args[0], String(args[1]).slice(0, 4), args[2]);
        throw Object.assign(new Error('Partial write: disk full.'), { code: 'ENOSPC' });
      }
      return actual.writeFile(...args);
    },
    rename: async (...args: Parameters<typeof actual.rename>) => {
      if (mock.failProvenanceWrite && String(args[1]).endsWith('provenance.json'))
        throw new Error('Origin metadata write failed');
      if (String(args[1]).endsWith('audit.json')) {
        if (mock.failAuditWrite) throw new Error('Audit storage unavailable.');
        await mock.auditWriteGate?.();
      }
      return actual.rename(...args);
    },
  };
});

vi.mock('../../electron/vault/security', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../electron/vault/security')>();
  return {
    ...actual,
    createVaultSecurityConfig: async (...args: Parameters<typeof actual.createVaultSecurityConfig>) => {
      const result = await actual.createVaultSecurityConfig(...args);
      mock.derivedKeys.push(result.key);
      await mock.derivationGate?.();
      return result;
    },
    unlockVault: async (...args: Parameters<typeof actual.unlockVault>) => {
      const key = await actual.unlockVault(...args);
      mock.derivedKeys.push(key);
      await mock.derivationGate?.();
      return key;
    },
    encryptNoteWithPassword: async (...args: Parameters<typeof actual.encryptNoteWithPassword>) => {
      const result = await actual.encryptNoteWithPassword(...args);
      mock.derivedKeys.push(result.key);
      await mock.derivationGate?.();
      return result;
    },
    unlockPasswordEncryptedNote: async (...args: Parameters<typeof actual.unlockPasswordEncryptedNote>) => {
      const result = await actual.unlockPasswordEncryptedNote(...args);
      mock.derivedKeys.push(result.key);
      await mock.derivationGate?.();
      return result;
    },
  };
});

vi.mock('../../electron/vault/web-capture', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../electron/vault/web-capture')>();
  return {
    ...actual,
    captureWebPage: async (url: string, _prefix?: string, options?: { downloadImages?: boolean }) => {
      actual.validateCaptureUrl(url);
      await mock.captureGate?.();
      return {
        sourceUrl: url,
        title: mock.captureTitle,
        markdown: 'Captured content',
        html: '<h1>Research</h1>',
        images: options?.downloadImages === false ? [] : mock.captureImages,
        omittedImages: 0,
      };
    },
  };
});

vi.mock('electron', () => ({
  app: { getPath: () => mock.userData, on: (_name: string, callback: () => void) => mock.quit.push(callback) },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => mock.handlers.set(channel, handler),
  },
  dialog: {
    showOpenDialog: async () => {
      const selected = mock.openSelection ?? mock.root;
      if (mock.openDialogGate) await mock.openDialogGate();
      return { canceled: mock.openCanceled, filePaths: [selected] };
    },
    showMessageBox: async (options: {
      title?: string;
      message?: string;
      buttons?: string[];
      defaultId?: number;
      cancelId?: number;
    }) => {
      mock.messages.push(options);
      if (options.title === 'Import selected document') await mock.importConsentGate?.();
      return { response: mock.confirm };
    },
    showSaveDialog: async (options: unknown) => {
      mock.saveOptions = options;
      await mock.saveDialogGate?.();
      return { canceled: mock.saveCanceled, filePath: mock.savePath };
    },
  },
  protocol: {
    handle: (_scheme: string, handler: (request: { url: string }) => Promise<Response>) => {
      mock.protocol = handler;
    },
  },
  Notification: class {
    private listeners = new Map<string, () => void>();
    constructor() {
      mock.notifications.push(this);
    }
    on(event: string, callback: () => void) {
      this.listeners.set(event, callback);
    }
    show() {}
    close() {
      this.emit('close');
    }
    emit(event: string) {
      this.listeners.get(event)?.();
    }
    static isSupported() {
      return mock.notificationsSupported;
    }
  },
  shell: {
    showItemInFolder: vi.fn(),
    openPath: vi.fn(async () => ''),
    openExternal: vi.fn(async () => undefined),
    trashItem: vi.fn(async () => undefined),
  },
}));

vi.mock('../../electron/vault/search', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../electron/vault/search')>();
  return {
    ...actual,
    createSearchIndex: (...args: Parameters<typeof actual.createSearchIndex>) => {
      const index = actual.createSearchIndex(...args);
      return {
        ...index,
        refresh: async () => {
          mock.refreshCount += 1;
          if (mock.refreshCount === mock.failIndexRefreshAt) throw new Error('Index write failed after disk mutation.');
          return index.refresh();
        },
      };
    },
  };
});

vi.mock('../../electron/vault/watcher', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../electron/vault/watcher')>();
  return {
    ...actual,
    createVaultWatcher: (...args: Parameters<typeof actual.createVaultWatcher>) =>
      mock.disableWatcher ? Promise.resolve({ dispose: async () => undefined }) : actual.createVaultWatcher(...args),
  };
});

vi.mock('../../electron/vault/metadata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../electron/vault/metadata')>();
  return {
    ...actual,
    createMetadataStore: (...args: Parameters<typeof actual.createMetadataStore>) => {
      const store = actual.createMetadataStore(...args);
      return {
        ...store,
        write: async (name: string, value: unknown) => {
          if (name === 'security.json' && ++mock.securityWriteCount === mock.failSecurityWriteAt) {
            throw new Error('Security metadata write failed.');
          }
          if (name === 'reminders.json' && mock.failReminderWrite) {
            mock.failReminderWrite = false;
            throw new Error('Reminder migration failed.');
          }
          await store.write(name, value);
          if (name === 'security.json') await mock.securityWriteGate?.();
        },
      };
    },
  };
});

let temporary = '';
const trusted = {};
const invoke = (channel: string, ...args: unknown[]) => mock.handlers.get(channel)!(trusted, ...args);

async function reopenWithoutWatcher() {
  mock.disableWatcher = true;
  try {
    await invoke(IPC_CHANNELS.vaultOpen);
  } finally {
    mock.disableWatcher = false;
  }
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(async () => {
  vi.resetModules();
  mock.handlers.clear();
  mock.quit = [];
  mock.confirm = 1;
  mock.failIndexRefreshAt = 0;
  mock.refreshCount = 0;
  mock.failReminderWrite = false;
  mock.partialRepairWrite = false;
  mock.failRecentWrite = false;
  mock.failSecurityWriteAt = 0;
  mock.securityWriteCount = 0;
  mock.derivationGate = undefined;
  mock.derivedKeys = [];
  mock.captureGate = undefined;
  mock.captureTitle = '.Research';
  mock.captureImages = [];
  mock.captureExtraUserFile = false;
  mock.attachmentReadGate = undefined;
  mock.assetReadGate = undefined;
  mock.taskWriteGate = undefined;
  mock.securityWriteGate = undefined;
  mock.saveDialogGate = undefined;
  mock.openDialogGate = undefined;
  mock.openSelection = undefined;
  mock.openCanceled = false;
  mock.importConsentGate = undefined;
  mock.failAuditWrite = false;
  mock.failProvenanceWrite = false;
  mock.auditWriteGate = undefined;
  mock.messages = [];
  mock.saveCanceled = false;
  mock.saveOptions = undefined;
  mock.notificationsSupported = false;
  mock.notifications = [];
  mock.reminderEvents = [];
  temporary = await realpath(await mkdtemp(path.join(os.tmpdir(), 'a11y-ipc-')));
  mock.root = path.join(temporary, 'vault');
  mock.userData = path.join(temporary, 'app');
  await mkdir(mock.root);
  await mkdir(mock.userData);
  mock.savePath = path.join(temporary, 'export.md');
  await mkdir(path.join(mock.root, 'Folder'));
  await writeFile(path.join(mock.root, 'Topic.md'), '# Topic\n\nalpha #research\n');
  await writeFile(path.join(mock.root, 'Reference.md'), '[[Topic|subject]] [Topic](Topic.md)');
  const { setupVaultIpc } = await import('../../electron/vault/ipc');
  setupVaultIpc(
    (event) => event === trusted,
    () => undefined,
    (event) => {
      mock.reminderEvents.push(event);
    },
  );
  await invoke(IPC_CHANNELS.vaultOpen);
});

afterEach(async () => {
  mock.quit.forEach((callback) => callback());
  await new Promise((resolve) => setTimeout(resolve, 30));
  await rm(temporary, { recursive: true, force: true });
});

describe('extended vault IPC integration', () => {
  it('imports an unchanged supported original into a notebook or root and suffixes copies without overwriting', async () => {
    mock.openSelection = path.join(temporary, 'Imported.html');
    const original = '<h1>Original</h1>\r\n<script>retained but not executed by import</script>';
    await writeFile(mock.openSelection, original);
    const pending = await invoke(IPC_CHANNELS.vaultImport, 'Folder');
    const imported = (
      (await invoke(IPC_CHANNELS.vaultImportComplete, pending, 'copy')) as {
        vault: import('../shared/types').VaultInfo;
      }
    ).vault;
    expect(imported.entries.find((entry) => entry.path === 'Folder')?.children?.[0]).toMatchObject({
      path: 'Folder/Imported.html',
      provenance: 'imported',
    });
    expect(await readFile(path.join(mock.root, 'Folder', 'Imported.html'), 'utf8')).toBe(original);
    expect(await readFile(mock.openSelection, 'utf8')).toBe(original);
    const secondPending = await invoke(IPC_CHANNELS.vaultImport, 'Folder');
    await invoke(IPC_CHANNELS.vaultImportComplete, secondPending, 'copy');
    expect(await readFile(path.join(mock.root, 'Folder', 'Imported (imported).html'), 'utf8')).toBe(original);
    const rootPending = await invoke(IPC_CHANNELS.vaultImport, '');
    const rootImport = (
      (await invoke(IPC_CHANNELS.vaultImportComplete, rootPending, 'copy')) as {
        vault: import('../shared/types').VaultInfo;
      }
    ).vault;
    expect(rootImport.entries.find((entry) => entry.path === 'Imported.html')?.provenance).toBe('imported');
    await expect(invoke(IPC_CHANNELS.vaultImport, '../outside')).rejects.toThrow();
    await expect(invoke(IPC_CHANNELS.vaultImport, 'Topic.md')).rejects.toThrow('folder');
  });

  it('explicitly imports existing unknown files as validated sibling copies without reclassifying originals', async () => {
    const original = await readFile(path.join(mock.root, 'Topic.md'), 'utf8');
    const first = (await invoke(IPC_CHANNELS.vaultImportAsNote, 'Topic.md')) as {
      vault: import('../shared/types').VaultInfo;
      path: string;
    };
    expect(first.path).toBe('Topic (imported).md');
    expect(first.vault.entries.find((entry) => entry.path === first.path)?.provenance).toBe('imported');
    expect(first.vault.entries.find((entry) => entry.path === 'Topic.md')?.provenance).toBeUndefined();
    expect(await readFile(path.join(mock.root, first.path), 'utf8')).toBe(original);
    expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).toBe(original);
    const second = (await invoke(IPC_CHANNELS.vaultImportAsNote, 'Topic.md')) as { path: string };
    expect(second.path).toBe('Topic (imported 2).md');
    mock.confirm = 0;
    await expect(invoke(IPC_CHANNELS.vaultImportAsNote, 'Topic.md')).rejects.toThrow('Import cancelled');
    expect(await readdir(mock.root)).not.toContain('Topic (imported 3).md');
    mock.confirm = 1;
    await expect(invoke(IPC_CHANNELS.vaultImportAsNote, '../outside.md')).rejects.toThrow();
    await expect(invoke(IPC_CHANNELS.vaultImportAsNote, path.join(mock.root, 'Topic.md'))).rejects.toThrow();
    await writeFile(path.join(mock.root, 'Legacy.md'), '{"format":"a11ynotebook-encrypted-v1","ciphertext":"private"}');
    await expect(invoke(IPC_CHANNELS.vaultImportAsNote, 'Legacy.md')).rejects.toThrow(
      'Encrypted notes cannot be imported',
    );
    await expect(invoke(IPC_CHANNELS.vaultOpenExternal, 'Legacy.md')).rejects.toThrow('Encrypted notes');
    expect(await readdir(mock.root)).not.toContain('Legacy (imported).md');
  });

  it('imports precisely the selected entry after the copy-or-Alius prompt, with no picker', async () => {
    mock.openDialogGate = () => {
      throw new Error('Selected-entry import must not show a picker');
    };
    const source = await readFile(path.join(mock.root, 'Topic.md'), 'utf8');
    const pending = (await invoke(IPC_CHANNELS.vaultImportEntry, 'Topic.md')) as {
      source: string;
      sourceInLibrary: boolean;
      notebookPath: string;
      destinationName: string;
      sourceName: string;
      libraryEncrypted: boolean;
    };
    expect(pending).toMatchObject({
      source: 'Topic.md',
      sourceInLibrary: true,
      notebookPath: '',
      destinationName: 'Topic.md',
      sourceName: 'Topic.md',
      libraryEncrypted: false,
    });
    expect(await readdir(mock.root)).not.toContain('Topic (imported).md');
    const result = (await invoke(IPC_CHANNELS.vaultImportComplete, pending, 'copy')) as {
      vault: import('../shared/types').VaultInfo;
      path: string;
    };
    expect(result.path).toBe('Topic (imported).md');
    expect(result.vault.entries.find((entry) => entry.path === result.path)?.provenance).toBe('imported');
    expect(await readFile(path.join(mock.root, result.path), 'utf8')).toBe(source);
    expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).toBe(source);
    const handler = mock.handlers.get(IPC_CHANNELS.vaultImportEntry)!;
    await expect(handler({}, 'Topic.md')).rejects.toThrow('Untrusted');
    await expect(invoke(IPC_CHANNELS.vaultImportEntry, '../outside.md')).rejects.toThrow();
    await expect(invoke(IPC_CHANNELS.vaultImportEntry, path.join(mock.root, 'Topic.md'))).rejects.toThrow();
  });

  it('stores a plain import under the typed file name, for a copy and for an Alius', async () => {
    mock.openSelection = path.join(temporary, 'Report.md');
    await writeFile(mock.openSelection, '# Report\n');
    const copyPending = await invoke(IPC_CHANNELS.vaultImport, 'Folder');
    const copied = (await invoke(
      IPC_CHANNELS.vaultImportComplete,
      copyPending,
      'copy',
      'note',
      'Quarterly report.md',
    )) as { path: string };
    expect(copied.path).toBe('Folder/Quarterly report.md');
    expect(await readFile(path.join(mock.root, 'Folder', 'Quarterly report.md'), 'utf8')).toBe('# Report\n');
    expect(await readdir(path.join(mock.root, 'Folder'))).not.toContain('Report.md');
    // The original outside the library keeps its own name and contents.
    expect(await readFile(mock.openSelection, 'utf8')).toBe('# Report\n');

    const aliusPending = await invoke(IPC_CHANNELS.vaultImport, 'Folder');
    const alius = (await invoke(
      IPC_CHANNELS.vaultImportComplete,
      aliusPending,
      'alius',
      'note',
      'Report shortcut.md',
    )) as { path: string };
    expect(alius.path).toBe('Folder/Report shortcut.md.alius');
    expect(JSON.parse(await readFile(path.join(mock.root, alius.path), 'utf8'))).toEqual({
      version: 1,
      target: mock.openSelection,
    });
  });

  it('renames an in-library import and lets the chosen type extension win over the typed one', async () => {
    const entryPending = await invoke(IPC_CHANNELS.vaultImportEntry, 'Topic.md');
    const renamed = (await invoke(
      IPC_CHANNELS.vaultImportComplete,
      entryPending,
      'copy',
      'note',
      'Topic copy.md',
    )) as { path: string };
    // No collision with the original, so no "(imported)" suffix.
    expect(renamed.path).toBe('Topic copy.md');
    expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).toContain('alpha');

    mock.openSelection = path.join(temporary, 'Data.csv');
    await writeFile(mock.openSelection, 'a,b\n1,2\n');
    const csvPending = await invoke(IPC_CHANNELS.vaultImport, 'Folder');
    const asNote = (await invoke(
      IPC_CHANNELS.vaultImportComplete,
      csvPending,
      'copy',
      'note',
      'Data notes.csv',
    )) as { path: string };
    // Imported as a note, so the stored name takes the note extension
    // even though the typed name kept the spreadsheet one.
    expect(asNote.path).toBe('Folder/Data notes.txt');
    expect(await readFile(path.join(mock.root, asNote.path), 'utf8')).toBe('a,b\n1,2\n');
  });

  it('keeps the usual import name when the typed name is empty, and refuses an unusable one', async () => {
    mock.openSelection = path.join(temporary, 'Plain.md');
    await writeFile(mock.openSelection, '# Plain\n');
    const emptyPending = await invoke(IPC_CHANNELS.vaultImport, 'Folder');
    const kept = (await invoke(IPC_CHANNELS.vaultImportComplete, emptyPending, 'copy', 'note', '   ')) as {
      path: string;
    };
    expect(kept.path).toBe('Folder/Plain.md');

    const badPending = await invoke(IPC_CHANNELS.vaultImport, 'Folder');
    await expect(
      invoke(IPC_CHANNELS.vaultImportComplete, badPending, 'copy', 'note', 'Bad/name.md'),
    ).rejects.toThrow('Invalid import request');
    await expect(
      invoke(IPC_CHANNELS.vaultImportComplete, badPending, 'alius', 'note', 'Bad:name.md'),
    ).rejects.toThrow('Invalid import request');
    expect(await readdir(path.join(mock.root, 'Folder'))).not.toContain('Bad');

    // The stem guard still checks the picked file itself: a pending
    // name that no longer matches the source is refused even though
    // the typed destination name is allowed to differ.
    const changedPending = { ...(badPending as object), destinationName: 'Other.md' };
    await expect(
      invoke(IPC_CHANNELS.vaultImportComplete, changedPending, 'copy', 'note', 'Renamed.md'),
    ).rejects.toThrow('The selected file changed');
    expect(await readdir(path.join(mock.root, 'Folder'))).not.toContain('Renamed.md');
  });

  it('revokes a selected-entry import when locking is requested during native consent', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'vault password 123');
    let entered!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    mock.importConsentGate = () => {
      entered();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const importing = invoke(IPC_CHANNELS.vaultImportAsNote, 'Topic.md');
    await ready;
    const locking = invoke(IPC_CHANNELS.vaultSecurityLock);
    release();
    await Promise.all([expect(importing).rejects.toThrow('lock state changed'), locking]);
    expect(await readdir(mock.root)).not.toContain('Topic (imported).md');
  });

  it('handles import cancellation, invalid originals, index failure rollback, and untrusted IPC', async () => {
    mock.openCanceled = true;
    expect(await invoke(IPC_CHANNELS.vaultImport, '')).toBeNull();
    mock.openCanceled = false;
    mock.openSelection = path.join(temporary, 'Invalid.pdf');
    await writeFile(mock.openSelection, 'Not a PDF');
    await expect(invoke(IPC_CHANNELS.vaultImport, '')).rejects.toThrow('PDF');
    mock.openSelection = path.join(temporary, 'Original.md');
    await writeFile(mock.openSelection, '# Original');
    mock.failIndexRefreshAt = mock.refreshCount + 1;
    const pending = await invoke(IPC_CHANNELS.vaultImport, '');
    await expect(invoke(IPC_CHANNELS.vaultImportComplete, pending, 'copy')).rejects.toThrow('Index write failed');
    expect(await readdir(mock.root)).not.toContain('Original.md');
    const handler = mock.handlers.get(IPC_CHANNELS.vaultImport)!;
    await expect(handler({}, '')).rejects.toThrow('Untrusted');
  });

  it('keeps provenance after failed trash and never transfers it to a replacement after deletion', async () => {
    const { shell } = await import('electron');
    mock.openSelection = path.join(temporary, 'Imported.md');
    await writeFile(mock.openSelection, '# Original');
    const importedPending = await invoke(IPC_CHANNELS.vaultImport, '');
    await invoke(IPC_CHANNELS.vaultImportComplete, importedPending, 'copy');
    // Delete is the first (default) button in the confirmation dialog,
    // and Escape maps to the second button, Cancel.
    mock.confirm = 0;
    vi.mocked(shell.trashItem).mockRejectedValueOnce(new Error('Trash unavailable'));
    await expect(invoke(IPC_CHANNELS.vaultDelete, 'Imported.md')).rejects.toThrow('Trash unavailable');
    expect(mock.messages.at(-1)).toMatchObject({
      title: 'Delete item',
      buttons: ['Delete', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    });
    let view = (await invoke(IPC_CHANNELS.vaultGet)) as import('../shared/types').VaultInfo;
    expect(view.entries.find((entry) => entry.path === 'Imported.md')?.provenance).toBe('imported');
    vi.mocked(shell.trashItem).mockImplementationOnce(async (filename) => {
      await rm(filename);
    });
    await invoke(IPC_CHANNELS.vaultDelete, 'Imported.md');
    const originRecords = JSON.parse(
      await readFile(path.join(mock.root, '.a11ynotebook', 'provenance.json'), 'utf8'),
    ).records;
    expect(originRecords).toEqual({});
    await writeFile(path.join(mock.root, 'Imported.md'), '# Replacement');
    view = (await invoke(IPC_CHANNELS.vaultGet)) as import('../shared/types').VaultInfo;
    expect(view.entries.find((entry) => entry.path === 'Imported.md')?.provenance).toBeUndefined();
  });

  it('drops task links to a deleted note, not just links from tasks in it', async () => {
    const { shell } = await import('electron');
    await invoke(IPC_CHANNELS.vaultSaveTaskLinks, [
      { id: 'link-1', taskId: 'Topic.md:1', taskPath: 'Topic.md', kind: 'note', target: 'Reference.md' },
      { id: 'link-2', taskId: 'Topic.md:1', taskPath: 'Topic.md', kind: 'note', target: 'Topic.md' },
    ]);
    // Delete is the first (default) button in the confirmation dialog.
    mock.confirm = 0;
    vi.mocked(shell.trashItem).mockImplementationOnce(async (filename) => {
      await rm(filename);
    });
    await invoke(IPC_CHANNELS.vaultDelete, 'Reference.md');
    expect(await invoke(IPC_CHANNELS.vaultGetTaskLinks)).toEqual([
      { id: 'link-2', taskId: 'Topic.md:1', taskPath: 'Topic.md', kind: 'note', target: 'Topic.md' },
    ]);
  });

  it('does not copy a selected import after a lock during its native dialog', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'vault password 123');
    mock.openSelection = path.join(temporary, 'Original.md');
    await writeFile(mock.openSelection, '# Original');
    let release!: () => void;
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    mock.openDialogGate = () => {
      entered();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const importing = invoke(IPC_CHANNELS.vaultImport, '');
    await ready;
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    release();
    await expect(importing).rejects.toThrow(/Unlock|lock state changed/);
    expect(await readdir(mock.root)).not.toContain('Original.md');
  });

  it('rejects an import selected for a library that changed while its native dialog was open', async () => {
    const originalRoot = mock.root;
    mock.openSelection = path.join(temporary, 'Original.md');
    await writeFile(mock.openSelection, '# Original');
    let release!: () => void;
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    mock.openDialogGate = () => {
      entered();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const importing = invoke(IPC_CHANNELS.vaultImport, '');
    await ready;
    mock.openDialogGate = undefined;
    mock.openSelection = undefined;
    mock.root = path.join(temporary, 'Other library');
    await mkdir(mock.root);
    await invoke(IPC_CHANNELS.vaultOpen);
    release();
    await expect(importing).rejects.toThrow('lock state changed');
    expect(await readdir(originalRoot)).not.toContain('Original.md');
    expect(await readdir(mock.root)).not.toContain('Original.md');
  });

  it('rejects new library creation selected before an explicit lock without creating any folder', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'vault password 123');
    mock.savePath = path.join(temporary, 'Cancelled library');
    let release!: () => void;
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    mock.saveDialogGate = () => {
      entered();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const creating = invoke(IPC_CHANNELS.vaultCreateLibrary);
    await ready;
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    release();
    await expect(creating).rejects.toThrow('lock state changed');
    expect(await readdir(temporary)).not.toContain('Cancelled library');
  });

  it('creates a local library through native name/parent selection without touching existing folders', async () => {
    mock.saveCanceled = true;
    expect(await invoke(IPC_CHANNELS.vaultCreateLibrary)).toBeNull();
    mock.saveCanceled = false;
    mock.savePath = mock.root;
    await expect(invoke(IPC_CHANNELS.vaultCreateLibrary)).rejects.toThrow();
    expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).toContain('# Topic');
    mock.savePath = path.join(temporary, 'New library');
    const created = (await invoke(IPC_CHANNELS.vaultCreateLibrary)) as import('../shared/types').VaultInfo;
    expect(created).toMatchObject({ name: 'New library', path: mock.savePath, entries: [] });
    expect(JSON.parse(await readFile(path.join(mock.userData, 'recent-vault.json'), 'utf8')).lastOpened).toBe(
      mock.savePath,
    );
  });

  it('adds a pasted library to recents without opening it or changing lastOpened', async () => {
    const pasted = path.join(temporary, 'PastedLibrary');
    await mkdir(path.join(pasted, 'Research'), { recursive: true });
    const before = JSON.parse(await readFile(path.join(mock.userData, 'recent-vault.json'), 'utf8')) as {
      lastOpened?: string;
      recent: { path: string }[];
    };
    const added = (await invoke(IPC_CHANNELS.vaultPasteLibraryAdd, pasted)) as {
      path: string;
      name: string;
      lastOpenedAt: string;
    };
    expect(added).toMatchObject({ path: pasted, name: 'PastedLibrary' });
    expect(typeof added.lastOpenedAt).toBe('string');
    const after = JSON.parse(await readFile(path.join(mock.userData, 'recent-vault.json'), 'utf8')) as {
      lastOpened?: string;
      recent: { path: string; name: string }[];
    };
    // The pasted library joins the Libraries list, but the launch
    // restore target stays the library that was already open.
    expect(after.lastOpened).toBe(before.lastOpened);
    expect(after.recent.map((entry) => entry.path)).toContain(pasted);
    const current = (await invoke(IPC_CHANNELS.vaultGet)) as import('../shared/types').VaultInfo | null;
    expect(current?.path).toBe(mock.root);
    await expect(invoke(IPC_CHANNELS.vaultPasteLibraryAdd, path.join(mock.root, 'Topic.md'))).rejects.toThrow(
      'folder',
    );
    await expect(invoke(IPC_CHANNELS.vaultPasteLibraryAdd, path.join(temporary, 'missing'))).rejects.toThrow(
      'folder',
    );
    await expect(mock.handlers.get(IPC_CHANNELS.vaultPasteLibraryAdd)!({}, pasted)).rejects.toThrow('Untrusted');
  });

  it('rolls back a failed new library and keeps the existing library open', async () => {
    mock.savePath = path.join(temporary, 'Failed library');
    mock.failRecentWrite = true;
    await expect(invoke(IPC_CHANNELS.vaultCreateLibrary)).rejects.toThrow('Recent-vault persistence failed');
    expect(await readdir(temporary)).not.toContain('Failed library');
    expect(await invoke(IPC_CHANNELS.vaultReadNote, 'Topic.md')).toContain('# Topic');
  });

  it('preserves imported origin through rename repair, encryption, protection and rollback', async () => {
    mock.confirm = 0;
    mock.openSelection = path.join(temporary, 'Original.md');
    await writeFile(mock.openSelection, '# Original');
    const originPending = await invoke(IPC_CHANNELS.vaultImport, 'Folder');
    await invoke(IPC_CHANNELS.vaultImportComplete, originPending, 'copy');
    await invoke(IPC_CHANNELS.vaultRename, 'Folder/Original.md', 'Renamed.md');
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'vault password 123');
    await invoke(IPC_CHANNELS.vaultNoteEncrypt, 'Folder/Renamed.md', '# Original', 'note password 123');
    let view = (await invoke(IPC_CHANNELS.vaultGet)) as import('../shared/types').VaultInfo;
    expect(view.entries.find((entry) => entry.path === 'Folder')?.children?.[0].provenance).toBe('imported');
    await invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, 'vault password 123');
    await invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, true);
    await invoke(IPC_CHANNELS.vaultMetadataProtectionEnable, { acknowledgeExclusions: true });
    expect(await invoke(IPC_CHANNELS.vaultMetadataProtectionStatus)).toMatchObject({ enabled: true });
    mock.failIndexRefreshAt = mock.refreshCount + 1;
    await expect(invoke(IPC_CHANNELS.vaultMove, 'Folder/Renamed.md', 'Restored.md')).rejects.toThrow();
    view = (await invoke(IPC_CHANNELS.vaultGet)) as import('../shared/types').VaultInfo;
    expect(view.entries.find((entry) => entry.path === 'Folder')?.children?.[0]).toMatchObject({
      path: 'Folder/Renamed.md',
      provenance: 'imported',
    });
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    expect(((await invoke(IPC_CHANNELS.vaultGet)) as import('../shared/types').VaultInfo).entries).toEqual([]);
  });

  it('validates external document handoff and refuses encrypted notes, executables and malformed chooser options', async () => {
    await expect(invoke(IPC_CHANNELS.vaultOpenExternal, '../outside.md')).rejects.toThrow();
    await expect(invoke(IPC_CHANNELS.vaultOpenExternal, path.join(mock.root, 'Topic.md'))).rejects.toThrow();
    await writeFile(path.join(mock.root, 'Program.exe'), 'MZ');
    await expect(invoke(IPC_CHANNELS.vaultOpenExternal, 'Program.exe')).rejects.toThrow('supported');
    await expect(invoke(IPC_CHANNELS.vaultOpenWith, 'Topic.md', { executable: 'danger.exe' })).rejects.toThrow(
      'Invalid',
    );
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'vault password 123');
    await invoke(IPC_CHANNELS.vaultNoteEncrypt, 'Topic.md', '# Topic\n\nalpha #research\n', 'note password 123');
    await expect(invoke(IPC_CHANNELS.vaultOpenExternal, 'Topic.md')).rejects.toThrow('Encrypted notes');
    await expect(invoke(IPC_CHANNELS.vaultOpenWith, 'Topic.md')).rejects.toThrow('Encrypted notes');
    await writeFile(path.join(mock.root, 'Legacy.markdown'), '{"format":"a11ynotebook-encrypted-v1",');
    await expect(invoke(IPC_CHANNELS.vaultOpenExternal, 'Legacy.markdown')).rejects.toThrow('Encrypted notes');
  });

  it('opens only Windows-owned default settings after explicit consent and reports cancellation truthfully', async () => {
    const { shell } = await import('electron');
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    const openSettings = vi.mocked(shell.openExternal);
    openSettings.mockClear();
    try {
      mock.confirm = 0;
      expect(await invoke(IPC_CHANNELS.vaultOpenWith, 'Topic.md', { makeDefault: true })).toEqual({ cancelled: true });
      expect(openSettings).not.toHaveBeenCalled();
      mock.confirm = 1;
      expect(await invoke(IPC_CHANNELS.vaultOpenWith, 'Topic.md', { makeDefault: true })).toEqual({
        cancelled: false,
        settingsOpened: true,
      });

      expect(openSettings).toHaveBeenCalledExactlyOnceWith('ms-settings:defaultapps');
      openSettings.mockRejectedValueOnce(new Error('Windows settings unavailable'));
      await expect(invoke(IPC_CHANNELS.vaultOpenWith, 'Topic.md', { makeDefault: true })).rejects.toThrow(
        'settings unavailable',
      );
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  it('hands external-only Office/text originals to OS applications without treating them as internally importable', async () => {
    const { shell } = await import('electron');
    for (const [extension, expectedError] of [
      ['ppt', 'cannot be read by this app'],
      ['odt', 'no internal importer'],
    ] as const) {
      const relative = `Original.${extension}`;
      const absolute = path.join(mock.root, relative);
      await writeFile(absolute, 'Original external document');
      await invoke(IPC_CHANNELS.vaultOpenExternal, relative);
      expect(shell.openPath).toHaveBeenLastCalledWith(absolute);
      await expect(invoke(IPC_CHANNELS.vaultImportAsNote, relative)).rejects.toThrow(expectedError);
      expect(await readFile(absolute, 'utf8')).toBe('Original external document');
    }
    for (const extension of ['exe', 'ps1', 'cmd', 'js', 'lnk', 'url', 'desktop']) {
      const relative = `Unsafe.${extension}`;
      await writeFile(path.join(mock.root, relative), 'Not allowed');
      await expect(invoke(IPC_CHANNELS.vaultOpenExternal, relative)).rejects.toThrow('not supported');
    }
    if (process.platform !== 'win32') {
      await symlink(path.join(mock.root, 'Original.doc'), path.join(mock.root, 'Link.doc'));
      await expect(invoke(IPC_CHANNELS.vaultOpenExternal, 'Link.doc')).rejects.toThrow('Symbolic links');
    }
  });

  it('marks explicitly captured images and their note imported without changing image bytes', async () => {
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    mock.captureImages = [{ extension: '.png', bytes }];
    const result = (await invoke(IPC_CHANNELS.vaultCaptureWeb, 'https://example.com', 'Folder', 'markdown')) as {
      vault: import('../shared/types').VaultInfo;
      notePath: string;
    };
    const folder = result.vault.entries.find((entry) => entry.path === 'Folder')!;
    const note = folder.children?.find((entry) => entry.path === result.notePath);
    const image = folder.children?.find((entry) => entry.name === 'Web Assets')?.children?.[0];
    expect(note?.provenance).toBe('imported');
    expect(image?.provenance).toBe('imported');
    expect(image?.path).toMatch(/^Folder\/Web Assets\/image-[0-9a-f]{8}-1\.png$/);
    expect(await readFile(path.join(mock.root, image!.path))).toEqual(bytes);
  });

  it('saves a Webpage File capture as a webpage file in the picked notebook', async () => {
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    mock.captureImages = [{ extension: '.png', bytes }];
    const result = (await invoke(IPC_CHANNELS.vaultCaptureWeb, 'https://example.com', 'Folder', 'webpage')) as {
      vault: import('../shared/types').VaultInfo;
      notePath: string;
    };
    // The dot-prefixed mock title sanitizes to "Research", as for notes.
    expect(result.notePath).toMatch(/^Folder\/Research-[0-9a-f]{8}\.webpage\.html$/);
    const folder = result.vault.entries.find((entry) => entry.path === 'Folder')!;
    const page = folder.children?.find((entry) => entry.path === result.notePath);
    expect(page?.kind).toBe('webpage');
    expect(page?.provenance).toBe('imported');
    // The file holds the captured HTML, not a note, and its images sit
    // beside it in the picked notebook's Web Assets folder.
    expect(await readFile(path.join(mock.root, result.notePath), 'utf8')).toBe('<h1>Research</h1>');
    const image = folder.children?.find((entry) => entry.name === 'Web Assets')?.children?.[0];
    expect(image?.provenance).toBe('imported');
    expect(await readFile(path.join(mock.root, image!.path))).toEqual(bytes);
  });

  it('refreshes the index only once when capturing multiple images and their note', async () => {
    await reopenWithoutWatcher();
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    mock.captureImages = Array.from({ length: 3 }, () => ({ extension: '.png', bytes }));
    const before = mock.refreshCount;
    const result = (await invoke(IPC_CHANNELS.vaultCaptureWeb, 'https://example.com', 'Folder', 'markdown')) as {
      vault: import('../shared/types').VaultInfo;
      notePath: string;
    };
    expect(mock.refreshCount - before).toBe(1);
    const folder = result.vault.entries.find((entry) => entry.path === 'Folder')!;
    const images = folder.children?.find((entry) => entry.name === 'Web Assets')?.children;
    expect(images).toHaveLength(3);
    expect(images?.every((entry) => entry.provenance === 'imported')).toBe(true);
    expect(folder.children?.find((entry) => entry.path === result.notePath)?.provenance).toBe('imported');
  });

  it.each(['markdown', 'html', 'webpage'])(
    'downloads no images and creates no Web Assets folder when image downloads are declined (%s)',
    async (format) => {
      const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
      mock.captureImages = [{ extension: '.png', bytes }];
      const result = (await invoke(
        IPC_CHANNELS.vaultCaptureWeb,
        'https://example.com',
        'Folder',
        format,
        false,
      )) as {
        vault: import('../shared/types').VaultInfo;
        notePath: string;
      };
      const folder = result.vault.entries.find((entry) => entry.path === 'Folder')!;
      expect(folder.children?.find((entry) => entry.path === result.notePath)).toBeDefined();
      // Declining downloads must leave no image folder behind at all —
      // neither the new Web Assets folder nor the old per-capture folder.
      expect(folder.children?.find((entry) => entry.name === 'Web Assets')).toBeUndefined();
      expect(folder.children?.find((entry) => entry.name === 'Attachments')).toBeUndefined();
      expect(await readdir(path.join(mock.root, 'Folder'))).toEqual([path.basename(result.notePath)]);
    },
  );

  it('keeps each capture’s images apart in the shared Web Assets folder', async () => {
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    mock.captureImages = [{ extension: '.png', bytes }];
    await invoke(IPC_CHANNELS.vaultCaptureWeb, 'https://example.com', 'Folder', 'markdown');
    await invoke(IPC_CHANNELS.vaultCaptureWeb, 'https://example.com', 'Folder', 'markdown');
    const files = await readdir(path.join(mock.root, 'Folder', 'Web Assets'));
    expect(files).toHaveLength(2);
    expect(new Set(files).size).toBe(2);
    for (const file of files) {
      expect(file).toMatch(/^image-[0-9a-f]{8}-1\.png$/);
      expect(await readFile(path.join(mock.root, 'Folder', 'Web Assets', file))).toEqual(bytes);
    }
  });

  it('rolls back captured images and their origin records when note creation fails', async () => {
    await reopenWithoutWatcher();
    mock.captureImages = [{ extension: '.png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]) }];
    const parent = path.join(mock.root, 'Folder', 'Web Assets');
    await mkdir(parent);
    await writeFile(path.join(parent, 'Keep.txt'), 'Existing user file');
    mock.failIndexRefreshAt = mock.refreshCount + 1;
    await expect(invoke(IPC_CHANNELS.vaultCaptureWeb, 'https://example.com', 'Folder', 'markdown')).rejects.toThrow(
      'Index write failed',
    );
    expect(await readdir(parent)).toEqual(['Keep.txt']);
    expect(await readFile(path.join(parent, 'Keep.txt'), 'utf8')).toBe('Existing user file');
    expect(
      JSON.parse(await readFile(path.join(mock.root, '.a11ynotebook', 'provenance.json'), 'utf8')).records,
    ).toEqual({});
    expect((await readdir(path.join(mock.root, 'Folder'))).filter((name) => name.endsWith('.md'))).toEqual([]);
  });

  it('does not recursively delete concurrent user files during capture rollback', async () => {
    await reopenWithoutWatcher();
    mock.captureImages = [{ extension: '.png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]) }];
    mock.captureExtraUserFile = true;
    mock.failIndexRefreshAt = mock.refreshCount + 1;
    await expect(invoke(IPC_CHANNELS.vaultCaptureWeb, 'https://example.com', 'Folder', 'markdown')).rejects.toThrow(
      'Index write failed',
    );
    const parent = path.join(mock.root, 'Folder', 'Web Assets');
    expect(await readdir(parent)).toEqual(['Concurrent-user.txt']);
    expect(await readFile(path.join(parent, 'Concurrent-user.txt'), 'utf8')).toBe('Keep this user data');
    expect(
      JSON.parse(await readFile(path.join(mock.root, '.a11ynotebook', 'provenance.json'), 'utf8')).records,
    ).toEqual({});
  });

  it('explicitly recovers a legacy vault-encrypted note without modifying ciphertext or requiring export', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'vault password 123');
    const config = JSON.parse(await readFile(path.join(mock.root, '.a11ynotebook', 'security.json'), 'utf8'));
    const key = await unlockVault(config, 'vault password 123');
    const ciphertext = JSON.stringify(encryptRecord(key, 'note', 'legacy-vault-note', '# Legacy secret'));
    key.fill(0);
    await writeFile(path.join(mock.root, 'Legacy.md'), ciphertext);
    const before = (await invoke(IPC_CHANNELS.vaultGet)) as import('../shared/types').VaultInfo;
    expect(before.entries.find((entry) => entry.path === 'Legacy.md')?.provenance).toBeUndefined();
    const recovered = (await invoke(
      IPC_CHANNELS.vaultAdoptEncrypted,
      'Legacy.md',
    )) as import('../shared/types').VaultInfo;
    expect(recovered.entries.find((entry) => entry.path === 'Legacy.md')?.provenance).toBe('imported');
    expect(await readFile(path.join(mock.root, 'Legacy.md'), 'utf8')).toBe(ciphertext);
    expect(await invoke(IPC_CHANNELS.vaultReadNote, 'Legacy.md')).toBe('# Legacy secret');
    const origin = await readFile(path.join(mock.root, '.a11ynotebook', 'provenance.json'), 'utf8');
    expect(origin).not.toMatch(/Legacy|secret|password|ciphertext/);
  });

  it('recovers password-encrypted legacy notes only after consent and successful existing password authentication', async () => {
    const encrypted = await encryptNoteWithPassword(
      'legacy note password',
      '# Per-note secret',
      'legacy-password-note',
    );
    const ciphertext = JSON.stringify(encrypted.record);
    encrypted.key.fill(0);
    await writeFile(path.join(mock.root, 'Legacy.html'), ciphertext);
    mock.confirm = 0;
    expect(await invoke(IPC_CHANNELS.vaultAdoptEncrypted, 'Legacy.html', 'legacy note password')).toBeNull();
    mock.confirm = 1;
    await expect(invoke(IPC_CHANNELS.vaultAdoptEncrypted, 'Legacy.html')).rejects.toThrow('password');
    await expect(invoke(IPC_CHANNELS.vaultAdoptEncrypted, 'Legacy.html', 'incorrect password')).rejects.toThrow();
    const before = (await invoke(IPC_CHANNELS.vaultGet)) as import('../shared/types').VaultInfo;
    expect(before.entries.find((entry) => entry.path === 'Legacy.html')?.provenance).toBeUndefined();
    const recovered = (await invoke(
      IPC_CHANNELS.vaultAdoptEncrypted,
      'Legacy.html',
      'legacy note password',
    )) as import('../shared/types').VaultInfo;
    expect(recovered.entries.find((entry) => entry.path === 'Legacy.html')?.provenance).toBe('imported');
    expect(await invoke(IPC_CHANNELS.vaultReadNote, 'Legacy.html')).toBe('# Per-note secret');
    expect(await readFile(path.join(mock.root, 'Legacy.html'), 'utf8')).toBe(ciphertext);
  });

  it('never adopts plaintext, malformed, foreign-key, changed, or unauthenticated notes', async () => {
    await expect(invoke(IPC_CHANNELS.vaultAdoptEncrypted, 'Topic.md')).rejects.toThrow('Only valid app-encrypted');
    await writeFile(path.join(mock.root, 'Malformed.md'), '{"format":"a11ynotebook-encrypted-v1",');
    await expect(invoke(IPC_CHANNELS.vaultAdoptEncrypted, 'Malformed.md')).rejects.toThrow('Only valid app-encrypted');
    await expect(invoke(IPC_CHANNELS.vaultAdoptEncrypted, '../outside.md')).rejects.toThrow();
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'vault password 123');
    const foreign = JSON.stringify(encryptRecord(Buffer.alloc(32, 7), 'note', 'foreign-note', '# Not authorized'));
    await writeFile(path.join(mock.root, 'Foreign.md'), foreign);
    await expect(invoke(IPC_CHANNELS.vaultAdoptEncrypted, 'Foreign.md')).rejects.toThrow();
    const encrypted = await encryptNoteWithPassword('legacy note password', '# Original', 'changed-note');
    encrypted.key.fill(0);
    await writeFile(path.join(mock.root, 'Changed.md'), JSON.stringify(encrypted.record));
    mock.derivationGate = async () => {
      await writeFile(path.join(mock.root, 'Changed.md'), '# External replacement');
    };
    await expect(invoke(IPC_CHANNELS.vaultAdoptEncrypted, 'Changed.md', 'legacy note password')).rejects.toThrow(
      'changed',
    );
    const view = (await invoke(IPC_CHANNELS.vaultGet)) as import('../shared/types').VaultInfo;
    expect(
      view.entries
        .filter((entry) => ['Topic.md', 'Malformed.md', 'Foreign.md', 'Changed.md'].includes(entry.path))
        .every((entry) => !entry.provenance),
    ).toBe(true);
  });

  it('preserves encrypted originals and wipes temporary keys when adoption metadata fails or locking revokes authentication', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'vault password 123');
    const encrypted = await encryptNoteWithPassword('legacy note password', '# Original secret', 'legacy-failure-note');
    const ciphertext = JSON.stringify(encrypted.record);
    encrypted.key.fill(0);
    await writeFile(path.join(mock.root, 'Legacy.md'), ciphertext);
    mock.failProvenanceWrite = true;
    await expect(invoke(IPC_CHANNELS.vaultAdoptEncrypted, 'Legacy.md', 'legacy note password')).rejects.toThrow(
      'Origin metadata write failed',
    );
    expect(mock.derivedKeys.at(-1)?.every((byte) => byte === 0)).toBe(true);
    expect(await readFile(path.join(mock.root, 'Legacy.md'), 'utf8')).toBe(ciphertext);
    mock.failProvenanceWrite = false;
    await expect(invoke(IPC_CHANNELS.vaultReadNote, 'Legacy.md')).rejects.toThrow('password');
    let entered!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    mock.derivationGate = () => {
      entered();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const recovering = invoke(IPC_CHANNELS.vaultAdoptEncrypted, 'Legacy.md', 'legacy note password');
    await ready;
    const locking = invoke(IPC_CHANNELS.vaultSecurityLock);
    release();
    await Promise.all([expect(recovering).rejects.toThrow('lock state changed'), locking]);
    expect(mock.derivedKeys.at(-1)?.every((byte) => byte === 0)).toBe(true);
    expect(await readFile(path.join(mock.root, 'Legacy.md'), 'utf8')).toBe(ciphertext);
  });

  it.each([true, false])(
    'persists command-button visibility %s through IPC and library reopen',
    async (showCommandButtons) => {
      const settings = { ...DEFAULT_SETTINGS, showCommandButtons };
      await invoke(IPC_CHANNELS.settingsSave, settings);
      expect(JSON.parse(await readFile(path.join(mock.root, '.a11ynotebook', 'settings.json'), 'utf8'))).toMatchObject({
        showCommandButtons,
      });
      await invoke(IPC_CHANNELS.vaultOpen);
      expect(await invoke(IPC_CHANNELS.settingsGet)).toEqual(settings);
    },
  );

  it('persists and reloads reminder settings through IPC and migrates old settings defaults', async () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      reminderAlerts: true,
      reminderSound: true,
      reminderSoundChoice: 'gentle-chime' as const,
      reminderVolume: 35,
    };
    await invoke(IPC_CHANNELS.settingsSave, settings);
    await invoke(IPC_CHANNELS.vaultOpen);
    expect(await invoke(IPC_CHANNELS.settingsGet)).toEqual(settings);
    const persisted = JSON.parse(await readFile(path.join(mock.root, '.a11ynotebook', 'settings.json'), 'utf8'));
    expect(persisted).toEqual(settings);
    await writeFile(
      path.join(mock.root, '.a11ynotebook', 'settings.json'),
      JSON.stringify({ autosaveDelay: 900, theme: 'dark', fontSize: 16, shortcuts: {} }),
    );
    await invoke(IPC_CHANNELS.vaultOpen);
    expect(await invoke(IPC_CHANNELS.settingsGet)).toMatchObject({
      reminderAlerts: false,
      reminderSound: false,
      reminderSoundChoice: 'gentle-chime',
      reminderVolume: 50,
      showCommandButtons: false,
    });
  });
  it('fires a generic in-app reminder with native notifications disabled without creating a native title', async () => {
    mock.notificationsSupported = true;
    await invoke(IPC_CHANNELS.vaultReminderCreate, {
      title: 'Never expose this native title',
      path: 'Topic.md',
      scheduledAt: '2020-01-01 09:00',
      privacy: 'hide-title',
      notification: false,
    });
    expect(mock.reminderEvents).toContainEqual(
      expect.objectContaining({
        type: 'fired',
        reminder: expect.objectContaining({ title: 'Reminder', privacy: 'hide-title' }),
      }),
    );
    expect(mock.notifications).toHaveLength(0);
    expect(
      JSON.stringify(mock.reminderEvents.filter((event) => (event as { type: string }).type === 'fired')),
    ).not.toContain('Never expose this native title');
  });
  it('keeps cognitive checkpoints encrypted, retires saves, follows moves and rejects stale tokens', async () => {
    mock.confirm = 0;
    const relative = 'Plan.outline.md';
    await writeFile(path.join(mock.root, relative), '- Baseline\n');
    expect(await invoke(IPC_CHANNELS.vaultAssetDraftRead, relative)).toMatchObject({ enabled: false, draft: null });
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'draft-fixture-password');
    await invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, 'draft-fixture-password');
    await invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, true);
    await invoke(IPC_CHANNELS.vaultMetadataProtectionEnable, { acknowledgeExclusions: true });
    let recovery = (await invoke(IPC_CHANNELS.vaultAssetDraftRead, relative)) as {
      token: string;
      draft: { revision: string; content: string } | null;
    };
    const input = {
      path: relative,
      type: 'outline',
      baselineContent: '- Baseline\n',
      content: '- Private unsaved text\n',
    };
    await invoke(IPC_CHANNELS.vaultAssetDraftCheckpoint, input, recovery.token);
    const files = await readdir(path.join(mock.root, '.a11ynotebook'));
    for (const filename of files) {
      const bytes = await readFile(path.join(mock.root, '.a11ynotebook', filename), 'utf8');
      expect(bytes).not.toContain('Private unsaved text');
    }
    expect(await readFile(path.join(mock.root, relative), 'utf8')).toBe('- Baseline\n');
    const stale = recovery.token;
    await invoke(IPC_CHANNELS.vaultRename, relative, 'Moved.outline.md');
    await expect(invoke(IPC_CHANNELS.vaultAssetDraftCheckpoint, input, stale)).rejects.toThrow('session changed');
    recovery = (await invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Moved.outline.md')) as typeof recovery;
    expect(recovery.draft?.content).toBe(input.content);
    await invoke(
      IPC_CHANNELS.vaultAssetSave,
      'Moved.outline.md',
      '- Newest edit before debounce\n',
      input.baselineContent,
    );
    expect(await invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Moved.outline.md')).toMatchObject({ draft: null });
    recovery = (await invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Moved.outline.md')) as typeof recovery;
    await invoke(
      IPC_CHANNELS.vaultAssetDraftCheckpoint,
      {
        ...input,
        path: 'Moved.outline.md',
        baselineContent: '- Newest edit before debounce\n',
        content: '- Another unsaved edit\n',
      },
      recovery.token,
    );
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    await expect(invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Moved.outline.md')).rejects.toThrow('Unlock');
    await invoke(IPC_CHANNELS.vaultSecurityUnlock, 'draft-fixture-password');
    await expect(invoke(IPC_CHANNELS.vaultAssetDraftCheckpoint, input, recovery.token)).rejects.toThrow(
      'session changed',
    );
    expect(await invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Moved.outline.md')).toMatchObject({
      draft: { content: '- Another unsaved edit\n' },
    });
    await writeFile(path.join(mock.root, 'Plan.outline.md'), '- Original\n');
    const active = (await invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Plan.outline.md')) as typeof recovery;
    const entered = deferred();
    const blocked = deferred();
    mock.assetReadGate = async () => {
      entered.resolve();
      await blocked.promise;
    };
    const pending = invoke(
      IPC_CHANNELS.vaultAssetDraftCheckpoint,
      {
        path: 'Plan.outline.md',
        type: 'outline',
        baselineContent: '- Original\n',
        content: '- Must not persist\n',
      },
      active.token,
    );
    const rejection = expect(pending).rejects.toThrow();
    await entered.promise;
    const locking = invoke(IPC_CHANNELS.vaultSecurityLock);
    blocked.resolve();
    await rejection;
    await locking;
    mock.assetReadGate = undefined;
    await invoke(IPC_CHANNELS.vaultSecurityUnlock, 'draft-fixture-password');
    expect(await invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Plan.outline.md')).toMatchObject({ draft: null });
    for (const operation of ['discard', 'save', 'reopen'] as const) {
      const current = (await invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Plan.outline.md')) as typeof recovery;
      const originalDraft = (await invoke(
        IPC_CHANNELS.vaultAssetDraftCheckpoint,
        {
          path: 'Plan.outline.md',
          type: 'outline',
          baselineContent: '- Original\n',
          content: '- Retained checkpoint\n',
        },
        current.token,
      )) as { revision: string };
      const waiting = deferred();
      const release = deferred();
      mock.assetReadGate = async () => {
        waiting.resolve();
        await release.promise;
      };
      const oldCheckpoint = invoke(
        IPC_CHANNELS.vaultAssetDraftCheckpoint,
        {
          path: 'Plan.outline.md',
          type: 'outline',
          baselineContent: '- Original\n',
          content: '- Stale replacement\n',
        },
        current.token,
      );
      const rejected = expect(oldCheckpoint).rejects.toThrow('session changed');
      await waiting.promise;
      const mutation =
        operation === 'discard'
          ? invoke(IPC_CHANNELS.vaultAssetDraftDiscard, 'Plan.outline.md', originalDraft.revision, current.token)
          : operation === 'save'
            ? invoke(IPC_CHANNELS.vaultAssetSave, 'Plan.outline.md', '- Original\n', '- Original\n')
            : invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Plan.outline.md');
      mock.assetReadGate = undefined;
      release.resolve();
      await rejected;
      await mutation;
      const after = (await invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Plan.outline.md')) as typeof recovery;
      if (operation === 'reopen') expect(after.draft?.content).toBe('- Retained checkpoint\n');
      else expect(after.draft).toBeNull();
    }
    await writeFile(path.join(mock.root, 'Plan.outline.md'), '- External edit\n');
    await expect(
      invoke(IPC_CHANNELS.vaultAssetSave, 'Plan.outline.md', '- Conflicted unsaved edit\n', '- Original\n'),
    ).rejects.toThrow('changed');
    const conflicted = (await invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Plan.outline.md')) as typeof recovery;
    await invoke(
      IPC_CHANNELS.vaultAssetDraftCheckpoint,
      {
        path: 'Plan.outline.md',
        type: 'outline',
        baselineContent: '- Original\n',
        content: '- Conflicted unsaved edit\n',
      },
      conflicted.token,
    );
    expect(await invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Plan.outline.md')).toMatchObject({
      draft: { baselineContent: '- Original\n', content: '- Conflicted unsaved edit\n' },
    });
    expect(await readFile(path.join(mock.root, 'Plan.outline.md'), 'utf8')).toBe('- External edit\n');
    const { shell } = await import('electron');
    vi.mocked(shell.trashItem).mockImplementationOnce(async (target) => {
      await rm(target);
    });
    // Delete is the first button in the confirmation dialog.
    mock.confirm = 0;
    await invoke(IPC_CHANNELS.vaultDelete, 'Moved.outline.md');
    expect(await invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Moved.outline.md')).toMatchObject({ draft: null });
    const metadataPath = path.join(mock.root, '.a11ynotebook');
    const config = JSON.parse(await readFile(path.join(metadataPath, 'security.json'), 'utf8'));
    await writeFile(
      path.join(metadataPath, 'checkpoints.json'),
      JSON.stringify({
        version: 1,
        drafts: [
          {
            ...input,
            content: '- Untrusted plaintext fallback\n',
          },
        ],
      }),
    );
    await writeFile(
      path.join(metadataPath, `protected-checkpoints-${config.metadataProtection.stores.checkpoints.generation}.json`),
      '{}',
    );
    await expect(invoke(IPC_CHANNELS.vaultAssetDraftRead, 'Plan.outline.md')).rejects.toThrow();
  }, 30_000);

  it('audits security, credentials and cancelled exports without secrets or paths', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'audit-test-password');
    await invoke(IPC_CHANNELS.vaultCredentialsSave, 'sensitive-id', 'sensitive-user', 'sensitive-value');
    await invoke(IPC_CHANNELS.vaultCredentialsRead);
    await invoke(IPC_CHANNELS.vaultCredentialsDelete, 'sensitive-id');
    mock.saveCanceled = true;
    await invoke(IPC_CHANNELS.vaultExportNote, 'Topic.md', 'markdown', 'private-export-body', false);
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    await expect(invoke(IPC_CHANNELS.vaultSecurityUnlock, 'incorrect-test-password')).rejects.toThrow();
    await invoke(IPC_CHANNELS.vaultSecurityUnlock, 'audit-test-password');
    const text = await readFile(path.join(mock.root, '.a11ynotebook', 'audit.json'), 'utf8');
    expect(text).not.toMatch(/audit-test-password|sensitive-|private-export-body|Topic\.md|incorrect-test-password/);
    const log = JSON.parse(text) as { entries: { operation: string; outcome: string }[] };
    expect(log.entries.map(({ operation, outcome }) => [operation, outcome])).toEqual([
      ['protection.setup', 'succeeded'],
      ['credentials.save', 'succeeded'],
      ['credentials.read', 'succeeded'],
      ['credentials.delete', 'succeeded'],
      ['note.export', 'cancelled'],
      ['protection.lock', 'succeeded'],
      ['protection.unlock', 'failed'],
      ['protection.unlock', 'succeeded'],
    ]);
  });

  it('warns of audit failure without hiding a committed credential save or exposing the secret', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'audit-test-password');
    mock.failAuditWrite = true;
    await expect(
      invoke(IPC_CHANNELS.vaultCredentialsSave, 'test-id', 'test-user', 'test-value'),
    ).resolves.toBeUndefined();
    expect(mock.messages.at(-1)).toEqual(
      expect.objectContaining({
        title: 'Audit entry not recorded',
        message: expect.stringContaining('operation succeeded'),
      }),
    );
    mock.failAuditWrite = false;
    expect(await invoke(IPC_CHANNELS.vaultCredentialsRead)).toEqual([
      { id: 'test-id', username: 'test-user', password: 'test-value' },
    ]);
  });

  // Multi-KDF recovery/encrypted-storage cases share the explicit recovery integration budget.
  it('audits recovery preparation, cancellation, migration, password reset and revocation without keys', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'recovery-audit-test-password');
    const discarded = await invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, 'recovery-audit-test-password');
    await invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, false);
    const recoveryKey = await invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, 'recovery-audit-test-password');
    await invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, true);
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    await invoke(IPC_CHANNELS.vaultSecurityRecover, recoveryKey, 'replacement-audit-test-password');
    await invoke(IPC_CHANNELS.vaultSecurityRevokeRecovery, 'replacement-audit-test-password');
    const text = await readFile(path.join(mock.root, '.a11ynotebook', 'audit.json'), 'utf8');
    expect(text).not.toContain(discarded);
    expect(text).not.toContain(recoveryKey);
    expect(text).not.toMatch(/recovery-audit-test-password|replacement-audit-test-password/);
    const log = JSON.parse(text) as { entries: { operation: string; outcome: string }[] };
    expect(log.entries.filter(({ operation }) => operation.startsWith('recovery.'))).toEqual([
      expect.objectContaining({ operation: 'recovery.prepare', outcome: 'succeeded' }),
      expect.objectContaining({ operation: 'recovery.commit', outcome: 'cancelled' }),
      expect.objectContaining({ operation: 'recovery.prepare', outcome: 'succeeded' }),
      expect.objectContaining({ operation: 'recovery.commit', outcome: 'succeeded' }),
      expect.objectContaining({ operation: 'recovery.reset-password', outcome: 'succeeded' }),
      expect.objectContaining({ operation: 'recovery.revoke', outcome: 'succeeded' }),
    ]);
  }, 30_000);

  it('rejects an untrusted audited call without adding an entry', async () => {
    await expect(mock.handlers.get(IPC_CHANNELS.vaultSecuritySetup)!({}, 'test-password')).rejects.toThrow(
      'Untrusted IPC sender',
    );
    await expect(readFile(path.join(mock.root, '.a11ynotebook', 'audit.json'), 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('withholds decrypted credentials if locking occurs during audit persistence', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'audit-test-password');
    await invoke(IPC_CHANNELS.vaultCredentialsSave, 'test-id', 'test-user', 'test-value');
    const started = deferred();
    const resume = deferred();
    mock.auditWriteGate = async () => {
      started.resolve();
      await resume.promise;
    };
    const reading = invoke(IPC_CHANNELS.vaultCredentialsRead);
    await started.promise;
    const locking = invoke(IPC_CHANNELS.vaultSecurityLock);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toMatchObject({ locked: true });
    resume.resolve();
    await expect(reading).rejects.toThrow(/Unlock|withheld/);
    await locking;
  });

  it('rejects a symlink audit destination without following it or undoing protection setup', async () => {
    const outside = path.join(temporary, 'outside.json');
    await writeFile(outside, 'unchanged');
    await symlink(outside, path.join(mock.root, '.a11ynotebook', 'audit.json'));
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'audit-test-password');
    expect(await readFile(outside, 'utf8')).toBe('unchanged');
    expect(mock.messages.at(-1)?.title).toBe('Audit entry not recorded');
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toMatchObject({ enabled: true, locked: false });
  });

  it('rejects export after locking while the save dialog is pending without writing plaintext', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'audit-test-password');
    const started = deferred();
    const resume = deferred();
    mock.saveDialogGate = async () => {
      started.resolve();
      await resume.promise;
    };
    const exportResult = invoke(IPC_CHANNELS.vaultExportNote, 'Topic.md', 'markdown', 'private body', false);
    await started.promise;
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    resume.resolve();
    await expect(exportResult).rejects.toThrow(/Unlock|changed/);
    await expect(readFile(mock.savePath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('reports encryption committed before a failed index refresh rather than claiming no change', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'audit-test-password');
    const content = await invoke(IPC_CHANNELS.vaultReadNote, 'Topic.md');
    mock.failIndexRefreshAt = mock.refreshCount + 1;
    await expect(
      invoke(IPC_CHANNELS.vaultNoteEncrypt, 'Topic.md', content, 'independent-test-password'),
    ).rejects.toThrow('operation committed');
    expect(JSON.parse(await readFile(path.join(mock.root, 'Topic.md'), 'utf8'))).toHaveProperty('ciphertext');
    const log = JSON.parse(await readFile(path.join(mock.root, '.a11ynotebook', 'audit.json'), 'utf8')) as {
      entries: { operation: string; outcome: string }[];
    };
    expect(log.entries.at(-1)).toMatchObject({ operation: 'note.encrypt', outcome: 'committed-with-error' });
  });

  it('persists reminder defaults and applies creation preferences without rewriting existing reminders', async () => {
    const request = { title: 'Meeting', path: 'Topic.md', scheduledAt: '2099-10-05 12:30' };
    const original = await invoke(IPC_CHANNELS.vaultReminderCreate, request);
    const defaults = {
      ...DEFAULT_REMINDER_DEFAULTS,
      time: '12:30',
      privacy: 'hide-title',
      notification: { reminders: false, flashcards: true },
    };
    await invoke(IPC_CHANNELS.vaultReminderDefaultsSet, defaults);
    expect(await invoke(IPC_CHANNELS.vaultReminders)).toEqual(original);
    expect(await invoke(IPC_CHANNELS.vaultReminderCreate, { ...request, title: 'Private' })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: 'Private',
          privacy: 'hide-title',
          notification: false,
        }),
      ]),
    );
    await invoke(IPC_CHANNELS.vaultOpen);
    expect(await invoke(IPC_CHANNELS.vaultReminderDefaultsGet)).toEqual(defaults);
    await expect(invoke(IPC_CHANNELS.vaultReminderDefaultsSet, { ...defaults, time: '25:00' })).rejects.toThrow();
    expect(await invoke(IPC_CHANNELS.vaultReminderDefaultsGet)).toEqual(defaults);
  });

  it('rejects defaults requests from untrusted senders and locked vaults', async () => {
    const channels = [
      IPC_CHANNELS.vaultReminderDefaultsGet,
      IPC_CHANNELS.vaultReminderDefaultsSet,
    ];
    for (const channel of channels) await expect(mock.handlers.get(channel)!({})).rejects.toThrow();
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'phase-five-test-password');
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    for (const channel of channels) await expect(invoke(channel)).rejects.toThrow('Unlock the library');
  });

  it('enforces privacy and notification preferences for task reminders', async () => {
    mock.disableWatcher = true;
    try {
      await invoke(IPC_CHANNELS.vaultOpen);
      await invoke(IPC_CHANNELS.vaultReminderDefaultsSet, {
        ...DEFAULT_REMINDER_DEFAULTS,
        privacy: 'hide-title',
      });

      await writeFile(path.join(mock.root, 'Topic.md'), '- [ ] Private task remind:2020-01-01 09:00');
      await invoke(IPC_CHANNELS.vaultReminders);
      expect(mock.reminderEvents).toContainEqual(
        expect.objectContaining({
          type: 'fired',
          reminder: expect.objectContaining({ title: 'Reminder' }),
        }),
      );
      mock.reminderEvents = [];
      await invoke(IPC_CHANNELS.vaultReminderDefaultsSet, {
        ...DEFAULT_REMINDER_DEFAULTS,
        notification: { reminders: false, flashcards: false },
      });
      await writeFile(path.join(mock.root, 'Topic.md'), '- [ ] Silent task remind:2020-01-02 09:00');
      await invoke(IPC_CHANNELS.vaultReminders);
      expect(mock.reminderEvents).toContainEqual(
        expect.objectContaining({
          type: 'fired',
          reminder: expect.objectContaining({ title: 'Silent task' }),
        }),
      );
      expect(mock.notifications).toEqual([]);
    } finally {
      mock.disableWatcher = false;
    }
  });

  it('collects a task reminder saved to a note without a watcher refresh or reopen', async () => {
    mock.disableWatcher = true;
    try {
      await invoke(IPC_CHANNELS.vaultOpen);
      mock.reminderEvents = [];
      await invoke(
        IPC_CHANNELS.vaultSaveNote,
        'Topic.md',
        '# Topic\n\nalpha #research\n\n- [ ] Read the report remind:2030-01-01 09:00\n',
        '# Topic\n\nalpha #research\n',
      );
      // The save handler refreshes the reminder service itself; no
      // getReminders call (which refreshes on its own) is needed for the
      // reminder to reach the Reminders view.
      await vi.waitFor(
        () =>
          expect(mock.reminderEvents).toContainEqual(
            expect.objectContaining({
              type: 'changed',
              reminders: expect.arrayContaining([
                expect.objectContaining({ title: 'Read the report', path: 'Topic.md' }),
              ]),
            }),
          ),
        { timeout: 3000 },
      );
    } finally {
      mock.disableWatcher = false;
    }
  });

  it('completes standalone reminders and rejects stale Markdown and HTML task completion', async () => {
    mock.disableWatcher = true;
    try {
      await invoke(IPC_CHANNELS.vaultOpen);
      await invoke(IPC_CHANNELS.vaultReminderCreate, {
        title: 'Standalone',
        path: 'Topic.md',
        scheduledAt: '2020-01-01 09:00',
      });
      const standalone = ((await invoke(IPC_CHANNELS.vaultReminders)) as import('../shared/reminders').Reminder[]).find(
        (item) => item.source === 'standalone',
      )!;
      const completed = await invoke(IPC_CHANNELS.vaultReminderComplete, standalone.id);
      expect(completed).toContainEqual(expect.objectContaining({ id: standalone.id, status: 'completed' }));
      for (const [filename, content] of [
        ['Topic.md', '- [ ] Read remind:2020-01-01 09:00'],
        [
          'Topic.html',
          '<ul><li data-a11y-task-id="task-1234" data-a11y-task-complete="false" data-a11y-task-remind="2020-01-01 09:00">Read</li></ul>',
        ],
      ]) {
        await writeFile(path.join(mock.root, filename), content);
        const task = ((await invoke(IPC_CHANNELS.vaultReminders)) as import('../shared/reminders').Reminder[]).find(
          (item) => item.source === 'task' && item.path === filename,
        )!;
        await writeFile(path.join(mock.root, filename), `${content}\nExternal edit`);
        await expect(invoke(IPC_CHANNELS.vaultReminderComplete, task.id, task.revision)).rejects.toThrow('changed');
        expect(await readFile(path.join(mock.root, filename), 'utf8')).toContain(content);
        const fresh = ((await invoke(IPC_CHANNELS.vaultReminders)) as import('../shared/reminders').Reminder[]).find(
          (item) => item.id === task.id,
        )!;
        await invoke(IPC_CHANNELS.vaultReminderComplete, fresh.id, fresh.revision);
        const saved = await readFile(path.join(mock.root, filename), 'utf8');
        expect(saved).toContain(filename.endsWith('.html') ? 'data-a11y-task-complete="true"' : '- [x] Read');
      }
      await expect(mock.handlers.get(IPC_CHANNELS.vaultReminderComplete)!({}, standalone.id)).rejects.toThrow(
        'Untrusted',
      );
      await expect(invoke(IPC_CHANNELS.vaultReminderComplete, { id: standalone.id })).rejects.toThrow('Invalid');
    } finally {
      mock.disableWatcher = false;
    }
  });

  it('rejects reminder completion queued behind locking without completing it', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'phase-five-test-password');
    const created = (await invoke(IPC_CHANNELS.vaultReminderCreate, {
      title: 'Private reminder',
      path: 'Topic.md',
      scheduledAt: '2030-01-01 09:00',
    })) as import('../shared/reminders').Reminder[];
    const reminder = created.find((item) => item.source === 'standalone')!;
    const locking = invoke(IPC_CHANNELS.vaultSecurityLock);
    const completion = invoke(IPC_CHANNELS.vaultReminderComplete, reminder.id);
    await Promise.all([locking, expect(completion).rejects.toThrow(/Unlock|changed/)]);
    await invoke(IPC_CHANNELS.vaultSecurityUnlock, 'phase-five-test-password');
    expect(await invoke(IPC_CHANNELS.vaultReminders)).toContainEqual(
      expect.objectContaining({ id: reminder.id, status: 'pending' }),
    );
  });

  it('rejects reminder completion queued behind a vault switch', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'phase-five-test-password');
    const created = (await invoke(IPC_CHANNELS.vaultReminderCreate, {
      title: 'Old vault reminder',
      path: 'Topic.md',
      scheduledAt: '2030-01-01 09:00',
    })) as import('../shared/reminders').Reminder[];
    const reminder = created.find((item) => item.source === 'standalone')!;
    mock.root = path.join(temporary, 'other-vault');
    await mkdir(mock.root);
    const opening = invoke(IPC_CHANNELS.vaultOpen);
    await Promise.resolve();
    const completion = invoke(IPC_CHANNELS.vaultReminderComplete, reminder.id);
    await Promise.all([opening, expect(completion).rejects.toThrow(/changed/)]);
  });

  it('does not commit a task completion when locking during its staging write', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'phase-five-test-password');
    const original = '- [ ] Private task remind:2030-01-01 09:00\n';
    await writeFile(path.join(mock.root, 'Topic.md'), original);
    const reminders = (await invoke(IPC_CHANNELS.vaultReminders)) as import('../shared/reminders').Reminder[];
    const task = reminders.find((item) => item.source === 'task')!;
    const entered = deferred();
    const release = deferred();
    mock.taskWriteGate = async () => {
      entered.resolve();
      await release.promise;
    };
    const completion = invoke(IPC_CHANNELS.vaultReminderComplete, task.id, task.revision);
    await entered.promise;
    const rejected = expect(completion).rejects.toThrow(/Unlock|changed/);
    const locking = invoke(IPC_CHANNELS.vaultSecurityLock);
    release.resolve();
    await Promise.all([locking, rejected]);
    expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).toBe(original);
  });

  it('preserves the original repaired note if a replacement write fails partially', async () => {
    mock.confirm = 0;
    mock.partialRepairWrite = true;
    await expect(invoke(IPC_CHANNELS.vaultMove, 'Topic.md', 'Folder/New.md')).rejects.toThrow('disk full');
    expect(await readFile(path.join(mock.root, 'Reference.md'), 'utf8')).toBe('[[Topic|subject]] [Topic](Topic.md)');
    expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).toContain('alpha');
    expect((await readdir(mock.root)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
  it('retains the current service when remembering a candidate vault fails', async () => {
    const previous = mock.root;
    mock.root = path.join(temporary, 'other-vault');
    await mkdir(mock.root);
    await writeFile(path.join(mock.root, 'Topic.md'), '# Different vault\n');
    mock.failRecentWrite = true;
    await expect(invoke(IPC_CHANNELS.vaultOpen)).rejects.toThrow('persistence failed');
    await expect(invoke(IPC_CHANNELS.vaultGet)).resolves.toEqual(expect.objectContaining({ path: previous }));
    await expect(invoke(IPC_CHANNELS.vaultReadNote, 'Topic.md')).resolves.toContain('alpha');
  });
  describe('index failure rollback', () => {
    beforeEach(async () => {
      // Background watcher refreshes must not consume the mutation's injected index failure.
      mock.disableWatcher = true;
      await invoke(IPC_CHANNELS.vaultOpen);
      await writeFile(path.join(mock.root, 'Another.md'), '[Topic](Topic.md)');
    });
    afterEach(() => {
      mock.disableWatcher = false;
    });
    it.each([1, 2, 3])('rolls back committed disk mutations when index update %i fails', async (failure) => {
      mock.confirm = 0;
      mock.refreshCount = 0;
      mock.failIndexRefreshAt = failure;
      await expect(invoke(IPC_CHANNELS.vaultMove, 'Topic.md', 'Folder/New.md')).rejects.toThrow('Index write failed');
      expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).toContain('alpha');
      expect(await readFile(path.join(mock.root, 'Reference.md'), 'utf8')).toBe('[[Topic|subject]] [Topic](Topic.md)');
      expect(await readFile(path.join(mock.root, 'Another.md'), 'utf8')).toBe('[Topic](Topic.md)');
      await expect(readFile(path.join(mock.root, 'Folder/New.md'), 'utf8')).rejects.toThrow();
      await expect(invoke(IPC_CHANNELS.vaultSearch, { text: 'alpha' })).resolves.toEqual([
        expect.objectContaining({ path: 'Topic.md' }),
      ]);
      await expect(invoke(IPC_CHANNELS.vaultMove, 'Topic.md', 'Folder/New.md')).resolves.toEqual(
        expect.objectContaining({ path: mock.root }),
      );
      expect(await readFile(path.join(mock.root, 'Reference.md'), 'utf8')).toBe(
        '[[Folder/New|subject]] [Topic](Folder/New.md)',
      );
      expect(await readFile(path.join(mock.root, 'Another.md'), 'utf8')).toBe('[Topic](Folder/New.md)');
      await expect(invoke(IPC_CHANNELS.vaultSearch, { text: 'alpha' })).resolves.toEqual([
        expect.objectContaining({ path: 'Folder/New.md' }),
      ]);
    });
  });
  it('restarts scheduling after migration fails and rollback restores paths', async () => {
    mock.confirm = 0;
    await invoke(IPC_CHANNELS.vaultReminderCreate, {
      title: 'Future',
      path: 'Topic.md',
      scheduledAt: '2099-01-01 09:00',
    });
    mock.failReminderWrite = true;
    await expect(invoke(IPC_CHANNELS.vaultMove, 'Topic.md', 'Folder/New.md')).rejects.toThrow('migration failed');
    expect(await invoke(IPC_CHANNELS.vaultReminders)).toEqual([
      expect.objectContaining({ path: 'Topic.md', status: 'pending' }),
    ]);
    await expect(
      invoke(IPC_CHANNELS.vaultReminderCreate, { title: 'Another', path: 'Topic.md', scheduledAt: '2099-01-02 09:00' }),
    ).resolves.toHaveLength(2);
  });
  it('opens the migrated note when an already displayed notification is clicked', async () => {
    mock.confirm = 0;
    mock.notificationsSupported = true;
    await invoke(IPC_CHANNELS.vaultReminderCreate, {
      title: 'Past',
      path: 'Topic.md',
      scheduledAt: '2000-01-01 09:00',
    });
    expect(mock.notifications).toHaveLength(1);
    await invoke(IPC_CHANNELS.vaultMove, 'Topic.md', 'Folder/New.md');
    mock.notifications[0].emit('click');
    expect(mock.reminderEvents.at(-1)).toEqual(
      expect.objectContaining({
        type: 'open',
        reminder: expect.objectContaining({ path: 'Folder/New.md' }),
      }),
    );
  });
  it('locks a password-protected vault and encrypts notes with note-specific passwords and credentials', async () => {
    const original = await readFile(path.join(mock.root, 'Topic.md'), 'utf8');
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toEqual({
      enabled: true,
      locked: false,
      recoveryAvailable: false,
    });
    await invoke(IPC_CHANNELS.vaultNoteEncrypt, 'Topic.md', original, 'note-specific password');
    const encryptedOnDisk = await readFile(path.join(mock.root, 'Topic.md'), 'utf8');
    expect(encryptedOnDisk).not.toContain('alpha');
    await expect(invoke(IPC_CHANNELS.vaultReadNote, 'Topic.md')).resolves.toBe(original);
    await expect(invoke(IPC_CHANNELS.vaultSearch, { text: 'alpha' })).resolves.toEqual([]);

    await invoke(IPC_CHANNELS.vaultCredentialsSave, 'example', 'alice', 'secret');
    expect(await readFile(path.join(mock.root, '.a11ynotebook', 'credentials.json'), 'utf8')).not.toContain('secret');
    await expect(invoke(IPC_CHANNELS.vaultCredentialsRead)).resolves.toEqual([
      { id: 'example', username: 'alice', password: 'secret' },
    ]);

    await invoke(IPC_CHANNELS.vaultSecurityLock);
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toEqual({
      enabled: true,
      locked: true,
      recoveryAvailable: false,
    });
    expect(((await invoke(IPC_CHANNELS.vaultGet)) as { entries: unknown[] }).entries).toEqual([]);
    await writeFile(path.join(mock.root, 'Private.png'), new Uint8Array([1, 2, 3]));
    const lockedPreview = await mock.protocol!({ url: 'vault-file://attachment/Private.png' });
    expect(lockedPreview.status).toBe(423);
    expect(await lockedPreview.text()).toBe('Library is locked.');
    await expect(invoke(IPC_CHANNELS.vaultReadNote, 'Topic.md')).rejects.toThrow(/Unlock the library/);
    await expect(invoke(IPC_CHANNELS.vaultSecurityUnlock, 'wrong password')).rejects.toThrow(
      /Incorrect library password/,
    );
    const reopened = await invoke(IPC_CHANNELS.vaultSecurityUnlock, 'correct horse battery');
    expect(reopened).toEqual(expect.objectContaining({ path: mock.root }));
    await expect(invoke(IPC_CHANNELS.vaultReadNote, 'Topic.md')).rejects.toThrow(/note’s password/);
    await expect(invoke(IPC_CHANNELS.vaultReadNote, 'Topic.md', 'wrong note password')).rejects.toThrow(
      /Incorrect note password/,
    );
    await expect(invoke(IPC_CHANNELS.vaultReadNote, 'Topic.md', 'note-specific password')).resolves.toBe(original);
    await invoke(IPC_CHANNELS.vaultSaveNote, 'Topic.md', '# Updated\n', original);
    expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).not.toContain('Updated');
    await expect(invoke(IPC_CHANNELS.vaultReadNote, 'Topic.md')).resolves.toBe('# Updated\n');
  }, 30_000);
  it.each([false, true])(
    'serializes concurrent credential saves, reads and deletes (recovery envelope: %s)',
    async (recovery) => {
      await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
      if (recovery) {
        await invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, 'correct horse battery');
        await invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, true);
      }
      await Promise.all([
        invoke(IPC_CHANNELS.vaultCredentialsSave, 'first', 'alice', 'first-secret'),
        invoke(IPC_CHANNELS.vaultCredentialsSave, 'second', 'bob', 'second-secret'),
      ]);
      const saving = invoke(IPC_CHANNELS.vaultCredentialsSave, 'third', 'carol', 'third-secret');
      const deleting = invoke(IPC_CHANNELS.vaultCredentialsDelete, 'first');
      const reading = invoke(IPC_CHANNELS.vaultCredentialsRead);
      await Promise.all([saving, deleting]);
      await expect(reading).resolves.toEqual([
        { id: 'second', username: 'bob', password: 'second-secret' },
        { id: 'third', username: 'carol', password: 'third-secret' },
      ]);
    },
  );

  it('rejects password setup queued for a vault that has since changed', async () => {
    const original = mock.root;
    mock.root = path.join(temporary, 'other-vault');
    await mkdir(mock.root);
    const opening = invoke(IPC_CHANNELS.vaultOpen);
    await Promise.resolve();
    const setup = invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    await Promise.all([opening, expect(setup).rejects.toThrow(/changed/)]);
    for (const root of [original, mock.root])
      await expect(readFile(path.join(root, '.a11ynotebook', 'security.json'), 'utf8')).rejects.toThrow();
  });

  it('keeps password setup on its original vault when a switch is requested during derivation', async () => {
    const original = mock.root;
    const entered = deferred();
    const release = deferred();
    mock.derivationGate = () => {
      entered.resolve();
      return release.promise;
    };
    const setup = invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    await entered.promise;
    mock.root = path.join(temporary, 'other-vault');
    await mkdir(mock.root);
    const opening = invoke(IPC_CHANNELS.vaultOpen);
    release.resolve();
    await Promise.all([setup, opening]);
    expect(JSON.parse(await readFile(path.join(original, '.a11ynotebook', 'security.json'), 'utf8')).version).toBe(2);
    await expect(readFile(path.join(mock.root, '.a11ynotebook', 'security.json'), 'utf8')).rejects.toThrow();
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toMatchObject({ enabled: false, locked: false });
  });

  it('cancels an in-flight unlock on a newer lock request and wipes its derived key', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    const entered = deferred();
    const release = deferred();
    mock.derivationGate = () => {
      entered.resolve();
      return release.promise;
    };
    const unlocking = invoke(IPC_CHANNELS.vaultSecurityUnlock, 'correct horse battery');
    await entered.promise;
    const rejected = expect(unlocking).rejects.toThrow(/changed/);
    const locking = invoke(IPC_CHANNELS.vaultSecurityLock);
    release.resolve();
    await Promise.all([rejected, locking]);
    expect(mock.derivedKeys.at(-1)?.every((byte) => byte === 0)).toBe(true);
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toMatchObject({ enabled: true, locked: true });
  });

  it('does not reinstall a recovery key when locking races with the migration commit', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    await invoke(IPC_CHANNELS.vaultCredentialsSave, 'original', 'alice', 'secret');
    await invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, 'correct horse battery');
    const entered = deferred();
    const release = deferred();
    mock.securityWriteGate = () => {
      entered.resolve();
      return release.promise;
    };
    const acknowledging = invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, true);
    await entered.promise;
    const rejected = expect(acknowledging).rejects.toThrow(/changed/);
    const locking = invoke(IPC_CHANNELS.vaultSecurityLock);
    release.resolve();
    await Promise.all([rejected, locking]);
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toMatchObject({
      enabled: true,
      locked: true,
      recoveryAvailable: true,
    });
    mock.securityWriteGate = undefined;
    await invoke(IPC_CHANNELS.vaultSecurityUnlock, 'correct horse battery');
    await expect(invoke(IPC_CHANNELS.vaultCredentialsRead)).resolves.toEqual([
      { id: 'original', username: 'alice', password: 'secret' },
    ]);
  }, 30_000);

  it.each(['encrypt', 'unlock'])('discards a note key derived after vault locking (%s)', async (action) => {
    const original = await readFile(path.join(mock.root, 'Topic.md'), 'utf8');
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    if (action === 'unlock') {
      await invoke(IPC_CHANNELS.vaultNoteEncrypt, 'Topic.md', original, 'note-specific password');
      await invoke(IPC_CHANNELS.vaultSecurityLock);
      await invoke(IPC_CHANNELS.vaultSecurityUnlock, 'correct horse battery');
    }
    const entered = deferred();
    const release = deferred();
    mock.derivationGate = () => {
      entered.resolve();
      return release.promise;
    };
    const operation =
      action === 'encrypt'
        ? invoke(IPC_CHANNELS.vaultNoteEncrypt, 'Topic.md', original, 'note-specific password')
        : invoke(IPC_CHANNELS.vaultReadNote, 'Topic.md', 'note-specific password');
    await entered.promise;
    const rejected = expect(operation).rejects.toThrow(/Unlock|changed/);
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    release.resolve();
    await rejected;
    expect(mock.derivedKeys.at(-1)?.every((byte) => byte === 0)).toBe(true);
    if (action === 'encrypt') expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).toBe(original);
  });

  it('rejects credential operations queued behind a vault switch', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    await invoke(IPC_CHANNELS.vaultCredentialsSave, 'original', 'alice', 'secret');
    mock.root = path.join(temporary, 'other-vault');
    await mkdir(mock.root);
    const opening = invoke(IPC_CHANNELS.vaultOpen);
    await Promise.resolve();
    const queued = [
      invoke(IPC_CHANNELS.vaultCredentialsRead),
      invoke(IPC_CHANNELS.vaultCredentialsSave, 'wrong-vault', 'bob', 'secret'),
      invoke(IPC_CHANNELS.vaultCredentialsDelete, 'original'),
    ];
    await Promise.all([opening, ...queued.map((operation) => expect(operation).rejects.toThrow(/changed/))]);
    await expect(readFile(path.join(mock.root, '.a11ynotebook', 'credentials.json'), 'utf8')).rejects.toThrow();
  });

  it('does not serve attachment bytes after the vault locks during a read', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    await writeFile(path.join(mock.root, 'Private.png'), Buffer.from('private-image'));
    const entered = deferred();
    const release = deferred();
    mock.attachmentReadGate = () => {
      entered.resolve();
      return release.promise;
    };
    const reading = mock.protocol!({ url: 'vault-file://attachment/Private.png' });
    await entered.promise;
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    release.resolve();
    const response = await reading;
    expect(response.status).toBe(423);
    expect(await response.text()).not.toContain('private-image');
  });

  it.each(['markdown', 'html', 'webpage'])('creates visible capture pages for dot-prefixed titles (%s)', async (format) => {
    for (const title of ['.Research', '. .Research', '.\u00a0.Research', '...']) {
      mock.captureTitle = title;
      const result = (await invoke(IPC_CHANNELS.vaultCaptureWeb, 'https://example.org/', '', format)) as {
        notePath: string;
        vault: { entries: { path: string }[] };
      };
      expect(result.notePath).toMatch(/^(?:Research|Web capture)-.*\.(?:md|html)$/);
      expect(result.vault.entries).toContainEqual(expect.objectContaining({ path: result.notePath }));
    }
  });

  it.each(['lock', 'switch'])('rejects a web capture if vault access changes during download (%s)', async (change) => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    const original = mock.root;
    const entered = deferred();
    const release = deferred();
    mock.captureGate = () => {
      entered.resolve();
      return release.promise;
    };
    const capture = invoke(IPC_CHANNELS.vaultCaptureWeb, 'https://example.org/', '', 'markdown');
    await entered.promise;
    const rejected = expect(capture).rejects.toThrow(/Unlock|changed/);
    if (change === 'lock') await invoke(IPC_CHANNELS.vaultSecurityLock);
    else {
      mock.root = path.join(temporary, 'other-vault');
      await mkdir(mock.root);
      await invoke(IPC_CHANNELS.vaultOpen);
    }
    release.resolve();
    await rejected;
    expect((await readdir(original)).some((name) => name.startsWith('Research-') || name === 'Web Assets')).toBe(
      false,
    );
  });

  it('atomically migrates credentials to a recovery envelope and resets the password without losing legacy notes', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    mock.securityWriteCount = 0;
    await invoke(IPC_CHANNELS.vaultCredentialsSave, 'example', 'alice', 'secret');
    const originalConfig = JSON.parse(
      await readFile(path.join(mock.root, '.a11ynotebook', 'security.json'), 'utf8'),
    ) as Parameters<typeof unlockVault>[0];
    const legacyKey = await unlockVault(originalConfig, 'correct horse battery');
    const encryptedNote = encryptRecord(legacyKey, 'note', 'legacy-note-1', '# Preserved legacy note');
    legacyKey.fill(0);
    await writeFile(path.join(mock.root, 'Legacy.md'), JSON.stringify(encryptedNote));

    await expect(invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, 'wrong password')).rejects.toThrow(
      /Incorrect library password/,
    );
    await invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, 'correct horse battery');
    await invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, false);
    expect(JSON.parse(await readFile(path.join(mock.root, '.a11ynotebook', 'security.json'), 'utf8')).version).toBe(2);
    const recoveryKey = (await invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, 'correct horse battery')) as string;
    await invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, true);

    const recoverableConfig = JSON.parse(
      await readFile(path.join(mock.root, '.a11ynotebook', 'security.json'), 'utf8'),
    ) as { version: number };
    expect(recoverableConfig.version).toBe(3);
    await expect(readFile(path.join(mock.root, '.a11ynotebook', 'credentials.json'), 'utf8')).rejects.toThrow();
    expect(await readFile(path.join(mock.root, '.a11ynotebook', 'security.json'), 'utf8')).not.toContain('secret');
    await expect(invoke(IPC_CHANNELS.vaultCredentialsRead)).resolves.toEqual([
      { id: 'example', username: 'alice', password: 'secret' },
    ]);
    await invoke(IPC_CHANNELS.vaultCredentialsSave, 'secondary', 'bob', 'another secret');
    expect(await invoke(IPC_CHANNELS.vaultCredentialsRead)).toHaveLength(2);
    await invoke(IPC_CHANNELS.vaultCredentialsDelete, 'secondary');
    await expect(invoke(IPC_CHANNELS.vaultCredentialsRead)).resolves.toEqual([
      { id: 'example', username: 'alice', password: 'secret' },
    ]);
    await expect(invoke(IPC_CHANNELS.vaultReadNote, 'Legacy.md')).resolves.toBe('# Preserved legacy note');

    await invoke(IPC_CHANNELS.vaultSecurityLock);
    await expect(invoke(IPC_CHANNELS.vaultSecurityRecover, 'malformed', 'new vault password')).rejects.toThrow();
    await invoke(IPC_CHANNELS.vaultSecurityRecover, recoveryKey, 'new vault password');
    await expect(invoke(IPC_CHANNELS.vaultSecurityUnlock, 'correct horse battery')).rejects.toThrow(
      /Incorrect library password/,
    );
    await expect(invoke(IPC_CHANNELS.vaultCredentialsRead)).resolves.toEqual([
      { id: 'example', username: 'alice', password: 'secret' },
    ]);
    await invoke(IPC_CHANNELS.vaultSaveNote, 'Legacy.md', '# Updated legacy note', '# Preserved legacy note');
    expect(await invoke(IPC_CHANNELS.vaultReadNote, 'Legacy.md')).toBe('# Updated legacy note');
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toEqual({
      enabled: true,
      locked: false,
      recoveryAvailable: true,
    });
    const replacementRecoveryKey = (await invoke(
      IPC_CHANNELS.vaultSecurityPrepareRecovery,
      'new vault password',
    )) as string;
    await invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, true);
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    await expect(invoke(IPC_CHANNELS.vaultSecurityRecover, recoveryKey, 'another password')).rejects.toThrow(
      /Recovery key/,
    );
    await invoke(IPC_CHANNELS.vaultSecurityUnlock, 'new vault password');
    await invoke(IPC_CHANNELS.vaultSecurityRevokeRecovery, 'new vault password');
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toMatchObject({ recoveryAvailable: false });
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    await expect(invoke(IPC_CHANNELS.vaultSecurityRecover, replacementRecoveryKey, 'another password')).rejects.toThrow(
      /not configured/,
    );
    await invoke(IPC_CHANNELS.vaultSecurityUnlock, 'new vault password');
    const protectedRoot = mock.root;
    mock.root = path.join(temporary, 'unprotected-vault');
    await mkdir(mock.root);
    await writeFile(path.join(mock.root, 'Other.md'), 'Other vault');
    await invoke(IPC_CHANNELS.vaultOpen);
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toMatchObject({
      enabled: false,
      locked: false,
      recoveryAvailable: false,
    });
    mock.root = protectedRoot;
    await invoke(IPC_CHANNELS.vaultOpen);
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toMatchObject({
      enabled: true,
      locked: true,
      recoveryAvailable: false,
    });
    await invoke(IPC_CHANNELS.vaultSecurityUnlock, 'new vault password');
    await expect(invoke(IPC_CHANNELS.vaultCredentialsRead)).resolves.toEqual([
      { id: 'example', username: 'alice', password: 'secret' },
    ]);
  }, 30_000);
  it('cleans up credentials saved after recovery preparation', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    const recoveryKey = await invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, 'correct horse battery');
    await invoke(IPC_CHANNELS.vaultCredentialsSave, 'example', 'alice', 'secret');
    await invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, true);
    await expect(readFile(path.join(mock.root, '.a11ynotebook', 'credentials.json'), 'utf8')).rejects.toThrow();
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    await invoke(IPC_CHANNELS.vaultSecurityRecover, recoveryKey, 'new vault password');
    expect(await invoke(IPC_CHANNELS.vaultCredentialsRead)).toEqual([
      { id: 'example', username: 'alice', password: 'secret' },
    ]);
    await invoke(IPC_CHANNELS.vaultCredentialsDelete, 'example');
    expect(await invoke(IPC_CHANNELS.vaultCredentialsRead)).toEqual([]);
  }, 30_000);
  it('keeps the legacy security record and credentials when atomic recovery migration fails', async () => {
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    mock.securityWriteCount = 0;
    await invoke(IPC_CHANNELS.vaultCredentialsSave, 'example', 'alice', 'secret');
    const recoveryKey = await invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, 'correct horse battery');
    mock.failSecurityWriteAt = 1;
    await expect(invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, true)).rejects.toThrow(
      /Security metadata write failed/,
    );
    const config = JSON.parse(await readFile(path.join(mock.root, '.a11ynotebook', 'security.json'), 'utf8'));
    expect(config.version).toBe(2);
    await expect(invoke(IPC_CHANNELS.vaultCredentialsRead)).resolves.toEqual([
      { id: 'example', username: 'alice', password: 'secret' },
    ]);
    await invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, true);
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    await invoke(IPC_CHANNELS.vaultSecurityRecover, recoveryKey, 'new vault password');
    await expect(invoke(IPC_CHANNELS.vaultCredentialsRead)).resolves.toEqual([
      { id: 'example', username: 'alice', password: 'secret' },
    ]);
  }, 30_000);
  it('defers credential-copy cleanup until recovery unlock after an interrupted migration', async () => {
    const oldPassword = 'correct horse battery';
    await invoke(IPC_CHANNELS.vaultSecuritySetup, oldPassword);
    mock.securityWriteCount = 0;
    await invoke(IPC_CHANNELS.vaultCredentialsSave, 'example', 'alice', 'secret');
    const recoveryKey = await invoke(IPC_CHANNELS.vaultSecurityPrepareRecovery, oldPassword);
    mock.failSecurityWriteAt = 2;
    await expect(invoke(IPC_CHANNELS.vaultSecurityAcknowledgeRecovery, true)).rejects.toThrow(/Recovery was committed/);
    const committed = JSON.parse(await readFile(path.join(mock.root, '.a11ynotebook', 'security.json'), 'utf8'));
    expect(committed.version).toBe(3);
    expect(committed.legacyCredentialsCleanupRequired).toBe(true);
    expect(await invoke(IPC_CHANNELS.vaultSecurityStatus)).toMatchObject({ locked: true, recoveryAvailable: true });

    await invoke(IPC_CHANNELS.vaultOpen);
    await expect(readFile(path.join(mock.root, '.a11ynotebook', 'credentials.json'), 'utf8')).rejects.toThrow();
    await invoke(IPC_CHANNELS.vaultSecurityRecover, recoveryKey, 'new vault password');
    await expect(readFile(path.join(mock.root, '.a11ynotebook', 'credentials.json'), 'utf8')).rejects.toThrow();
    await expect(invoke(IPC_CHANNELS.vaultCredentialsRead)).resolves.toEqual([
      { id: 'example', username: 'alice', password: 'secret' },
    ]);
  }, 30_000);
  it('requires explicit consent for protected exports and uses the native save dialog', async () => {
    const original = await readFile(path.join(mock.root, 'Topic.md'), 'utf8');
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'correct horse battery');
    await invoke(IPC_CHANNELS.vaultNoteEncrypt, 'Topic.md', original, 'note-specific password');
    await expect(invoke(IPC_CHANNELS.vaultExportNote, 'Topic.md', 'markdown', original, false)).rejects.toThrow(
      /Explicit consent/,
    );
    await expect(invoke(IPC_CHANNELS.vaultExportNote, 'Topic.md', 'markdown', original, true)).resolves.toEqual({
      cancelled: false,
      omittedImages: 0,
    });
    expect(await readFile(mock.savePath, 'utf8')).toBe(original);
    expect(mock.saveOptions).toEqual(expect.objectContaining({ properties: ['showOverwriteConfirmation'] }));
    expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).not.toContain('alpha');
  });
  it('exports sanitized HTML with embedded local images and preserves the source note', async () => {
    const note = '<h1>Research</h1><script>unsafe()</script><img src="Images/chart.png" alt="Chart">';
    await mkdir(path.join(mock.root, 'Images'));
    await writeFile(path.join(mock.root, 'Images', 'chart.png'), Buffer.from([137, 80, 78, 71]));
    await writeFile(path.join(mock.root, 'Research.html'), note);
    mock.savePath = path.join(temporary, 'research.html');
    await expect(invoke(IPC_CHANNELS.vaultExportNote, 'Research.html', 'html', note, false)).resolves.toEqual({
      cancelled: false,
      omittedImages: 0,
    });
    const output = await readFile(mock.savePath, 'utf8');
    expect(output).toContain('data:image/png;base64,');
    expect(output).toContain('<h1>Research</h1>');
    expect(output).not.toContain('<script');
    expect(await readFile(path.join(mock.root, 'Research.html'), 'utf8')).toBe(note);
  });
  it('does not write when the native export dialog is cancelled', async () => {
    mock.saveCanceled = true;
    await expect(invoke(IPC_CHANNELS.vaultExportNote, 'Topic.md', 'markdown', '# Copy', false)).resolves.toEqual({
      cancelled: true,
      omittedImages: 0,
    });
    await expect(readFile(mock.savePath, 'utf8')).rejects.toThrow();
  });
  it('rejects unsafe web capture destinations and paths before network access', async () => {
    await expect(invoke(IPC_CHANNELS.vaultCaptureWeb, 'http://127.0.0.1/', '', 'markdown')).rejects.toThrow(/HTTPS/);
    await expect(
      invoke(IPC_CHANNELS.vaultCaptureWeb, 'https://example.org/', '../outside', 'markdown'),
    ).rejects.toThrow(/valid inside this library/);
    await expect(invoke(IPC_CHANNELS.vaultCaptureWeb, 42, '', 'markdown')).rejects.toThrow(
      /Invalid web capture request/,
    );
  });
  it('rejects untrusted senders on every registered channel', async () => {
    for (const handler of mock.handlers.values()) await expect(handler({})).rejects.toThrow('Untrusted');
  });
  it('repairs links and migrates annotation paths on a confirmed move', async () => {
    // Move is the first button in the repair dialog.
    mock.confirm = 0;
    const annotation = (await invoke(IPC_CHANNELS.vaultAnnotationAdd, {
      path: 'Topic.md',
      anchor: { quote: 'Topic', prefix: '', suffix: '', start: 0, end: 5 },
      color: 'yellow',
      label: 'Important',
      comment: '',
    })) as { id: string };
    await invoke(IPC_CHANNELS.vaultMove, 'Topic.md', 'Folder/New.md');
    expect(await readFile(path.join(mock.root, 'Reference.md'), 'utf8')).toBe(
      '[[Folder/New|subject]] [Topic](Folder/New.md)',
    );
    expect(await invoke(IPC_CHANNELS.vaultAnnotations, 'Folder/New.md')).toEqual([
      expect.objectContaining({ id: annotation.id, path: 'Folder/New.md' }),
    ]);
    expect(await invoke(IPC_CHANNELS.vaultSearch, { text: 'alpha', tag: 'research' })).toEqual([
      expect.objectContaining({ path: 'Folder/New.md' }),
    ]);
  });
  it('leaves source notes untouched when the repair confirmation is cancelled', async () => {
    // Cancel is the second button in the repair dialog.
    mock.confirm = 1;
    await invoke(IPC_CHANNELS.vaultRename, 'Topic.md', 'New.md');
    expect(await readFile(path.join(mock.root, 'Reference.md'), 'utf8')).toContain('[[Topic|subject]]');
    expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).toContain('alpha');
  });
  it('rejects stale saves and invalid paths without overwriting disk', async () => {
    await expect(invoke(IPC_CHANNELS.vaultSaveNote, 'Topic.md', 'mine', 'old baseline')).rejects.toThrow(
      'changed on disk',
    );
    await expect(invoke(IPC_CHANNELS.vaultMove, 'Topic.md', '../outside.md')).rejects.toThrow();
    await expect(invoke(IPC_CHANNELS.vaultReadAttachment, '../outside.txt')).rejects.toThrow();
    expect(await readFile(path.join(mock.root, 'Topic.md'), 'utf8')).toContain('alpha');
  });
  it('serves validated raster and PDF documents through the protocol', async () => {
    await writeFile(path.join(mock.root, 'Photo.png'), new Uint8Array([1, 2, 3]));
    await writeFile(
      path.join(mock.root, 'Guide.pdf'),
      Buffer.from('%PDF-1.7\n<< /Length 24 >>\nstream\nBT (Guide text) Tj ET\nendstream\n', 'latin1'),
    );
    expect((await mock.protocol!({ url: 'vault-file://attachment/Photo.png' })).status).toBe(200);
    const documentResponse = await mock.protocol!({ url: 'vault-file://attachment/Guide.pdf' });
    expect(documentResponse.status).toBe(200);
    expect(documentResponse.headers.get('Content-Type')).toBe('application/pdf');
    await expect(invoke(IPC_CHANNELS.vaultReadAttachment, 'Guide.pdf')).resolves.toMatchObject({
      kind: '.pdf',
      pages: ['Guide text'],
    });

    expect((await mock.protocol!({ url: 'vault-file://attachment/Topic.md' })).status).toBe(415);
    expect((await mock.protocol!({ url: 'vault-file://attachment/%2e%2e/Photo.png' })).status).toBe(404);
    await symlink(path.join(mock.root, 'Photo.png'), path.join(mock.root, 'Escape.png'));
    expect((await mock.protocol!({ url: 'vault-file://attachment/Escape.png' })).status).toBe(404);
  });
  it('exposes bounded DOCX previews through the typed structure channel', async () => {
    await writeFile(path.join(mock.root, 'Guide.docx'), 'not a DOCX archive');
    await expect(invoke(IPC_CHANNELS.vaultReadAttachment, 'Guide.docx')).resolves.toEqual({
      path: 'Guide.docx',
      kind: '.docx',
      text: '',
    });
    await expect(invoke(IPC_CHANNELS.vaultReadDocxStructure, '../outside.docx')).rejects.toThrow(
      'not valid inside this library',
    );
    await expect(invoke(IPC_CHANNELS.vaultReadDocxStructure, 'Guide.docx')).rejects.toThrow(/malformed|truncated/i);
    await invoke(IPC_CHANNELS.vaultSecuritySetup, 'docx-lock-test-password');
    await invoke(IPC_CHANNELS.vaultSecurityLock);
    await expect(invoke(IPC_CHANNELS.vaultReadDocxStructure, 'Guide.docx')).rejects.toThrow('Unlock the library');
  });
  it('persists assets and schedules but rejects changed-deck ratings', async () => {
    await invoke(IPC_CHANNELS.vaultAssetCreate, 'Study.cards.md', 'Q :: A\n');
    const schedule = { repetitions: 1, interval: 1, ease: 2.5, due: '2026-10-04' };
    await invoke(IPC_CHANNELS.vaultFlashcardsSave, 'Study.cards.md', 'card-1', schedule, 'Q :: A\n');
    expect(await invoke(IPC_CHANNELS.vaultFlashcardsGet, 'Study.cards.md')).toEqual({ 'card-1': schedule });
    await expect(
      invoke(IPC_CHANNELS.vaultFlashcardsSave, 'Study.cards.md', 'card-1', schedule, 'wrong'),
    ).rejects.toThrow('deck changed');
    await expect(invoke(IPC_CHANNELS.vaultAssetSave, 'Study.cards.md', 'invalid', 'Q :: A\n')).rejects.toThrow();
  });
});
