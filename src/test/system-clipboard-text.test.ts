import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { readSystemClipboardText, writeSystemClipboardText } from '../renderer/system-clipboard-text';
import type { NotebookBridge } from '../shared/bridge';

describe('system clipboard text (main-process bridge first)', () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(window.navigator, 'clipboard');
  const originalBridge = window.a11yNotebook;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    window.a11yNotebook = originalBridge;
    if (originalClipboard) Object.defineProperty(window.navigator, 'clipboard', originalClipboard);
    else delete (window.navigator as unknown as { clipboard?: unknown }).clipboard;
  });

  function setBridge(bridge: NotebookBridge['clipboard']) {
    window.a11yNotebook = { ...(originalBridge as NotebookBridge), clipboard: bridge } as NotebookBridge;
  }

  function setNavigatorClipboard(
    clipboard:
      | { readText?: () => Promise<string>; writeText?: (text: string) => Promise<void> }
      | undefined,
  ) {
    if (clipboard === undefined) {
      delete (window.navigator as unknown as { clipboard?: unknown }).clipboard;
    } else {
      Object.defineProperty(window.navigator, 'clipboard', { value: clipboard, configurable: true });
    }
  }

  it('writes through the bridge when one is present, never touching the renderer API', async () => {
    const writeText = vi.fn(async () => undefined);
    const navigatorWrite = vi.fn(async () => undefined);
    setBridge({ readText: vi.fn(async () => ''), writeText });
    setNavigatorClipboard({ writeText: navigatorWrite });
    expect(await writeSystemClipboardText('hello')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
    expect(navigatorWrite).not.toHaveBeenCalled();
  });

  it('reads through the bridge when one is present', async () => {
    const readText = vi.fn(async () => 'from bridge');
    setBridge({ readText, writeText: vi.fn(async () => undefined) });
    expect(await readSystemClipboardText()).toBe('from bridge');
    expect(readText).toHaveBeenCalled();
  });

  it('reports false/null when the bridge throws, instead of falling back to the denied renderer API', async () => {
    setBridge({
      readText: vi.fn(async () => {
        throw new Error('denied');
      }),
      writeText: vi.fn(async () => {
        throw new Error('denied');
      }),
    });
    expect(await writeSystemClipboardText('hello')).toBe(false);
    expect(await readSystemClipboardText()).toBeNull();
  });

  it('falls back to the renderer API when there is no bridge', async () => {
    setBridge(undefined);
    const navigatorWrite = vi.fn(async () => undefined);
    const navigatorRead = vi.fn(async () => 'from navigator');
    setNavigatorClipboard({ writeText: navigatorWrite, readText: navigatorRead });
    expect(await writeSystemClipboardText('hello')).toBe(true);
    expect(navigatorWrite).toHaveBeenCalledWith('hello');
    expect(await readSystemClipboardText()).toBe('from navigator');
  });

  it('reports false/null when there is no bridge and no renderer clipboard API', async () => {
    setBridge(undefined);
    setNavigatorClipboard(undefined);
    expect(await writeSystemClipboardText('hello')).toBe(false);
    expect(await readSystemClipboardText()).toBeNull();
  });
});
