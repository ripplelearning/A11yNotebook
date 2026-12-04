// @vitest-environment node
import type { IpcMainInvokeEvent } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS } from '../shared/ipc';

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, value?: unknown) => Promise<unknown>>(),
  clipboardText: '',
}));

vi.mock('electron', () => ({
  app: {
    getPath: () => '/clipboard-test',
    isPackaged: true,
    requestSingleInstanceLock: () => false,
    quit: vi.fn(),
    on: vi.fn(),
  },
  clipboard: {
    readText: vi.fn(() => mock.clipboardText),
    writeText: vi.fn((text: string) => {
      mock.clipboardText = text;
    }),
  },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  ipcMain: {
    handle: (channel: string, handler: (event: IpcMainInvokeEvent, value?: unknown) => Promise<unknown>) =>
      mock.handlers.set(channel, handler),
  },
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
  contextBridge: { exposeInMainWorld: vi.fn() },
}));
vi.mock('../../electron/menu', () => ({ buildApplicationMenu: vi.fn() }));
vi.mock('../../electron/updater', () => ({ setupUpdater: vi.fn() }));
vi.mock('../../electron/vault/ipc', () => ({ setupVaultIpc: vi.fn() }));

import { setupClipboardIpc } from '../../electron/main';

const event = {} as IpcMainInvokeEvent;

beforeEach(() => {
  mock.handlers.clear();
  mock.clipboardText = '';
});

describe('clipboard IPC', () => {
  it('reads and writes the system clipboard for a trusted sender', async () => {
    setupClipboardIpc(() => true);
    const write = mock.handlers.get(IPC_CHANNELS.clipboardWriteText);
    const read = mock.handlers.get(IPC_CHANNELS.clipboardReadText);
    expect(write).toBeDefined();
    expect(read).toBeDefined();
    await write!(event, 'Rent\t1200');
    expect(mock.clipboardText).toBe('Rent\t1200');
    await expect(read!(event)).resolves.toBe('Rent\t1200');
  });

  it('rejects untrusted senders and non-string writes', async () => {
    setupClipboardIpc(() => false);
    const write = mock.handlers.get(IPC_CHANNELS.clipboardWriteText);
    const read = mock.handlers.get(IPC_CHANNELS.clipboardReadText);
    expect(write).toBeDefined();
    expect(read).toBeDefined();
    await expect(write!(event, 'x')).rejects.toThrow('Untrusted clipboard request.');
    await expect(read!(event)).rejects.toThrow('Untrusted clipboard request.');
    setupClipboardIpc(() => true);
    const trustedWrite = mock.handlers.get(IPC_CHANNELS.clipboardWriteText);
    await expect(trustedWrite!(event, 42)).rejects.toThrow('Clipboard text must be a string.');
  });
});
