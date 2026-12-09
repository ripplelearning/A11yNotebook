// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startNvdaHook, type NvdaHookNativeBinding } from '../../electron/nvda-hook/index';
import type { NvdaHookChordKind } from '../shared/nvda-hook';

function createFakeBinding(overrides: Partial<NvdaHookNativeBinding> = {}) {
  let installed = false;
  let dispatch: ((kind: NvdaHookChordKind) => void) | null = null;
  const calls = { install: 0, reinstall: 0, uninstall: 0 };
  const installArgs: Array<{ handle: Buffer | undefined }> = [];
  const binding: NvdaHookNativeBinding = {
    install(callback, windowHandle) {
      calls.install += 1;
      installArgs.push({ handle: windowHandle });
      dispatch = callback;
      installed = true;
      return true;
    },
    uninstall() {
      calls.uninstall += 1;
      installed = false;
      dispatch = null;
    },
    reinstall(callback) {
      calls.reinstall += 1;
      dispatch = callback;
      installed = true;
      return true;
    },
    getStatus: () => ({ installed, events: 3, lastEventAgeMs: 100, chords: 1, suppressed: 1 }),
    ...overrides,
  };
  return {
    binding,
    calls,
    installArgs,
    isInstalled: () => installed,
    setInstalled: (value: boolean) => {
      installed = value;
    },
    fire: (kind: NvdaHookChordKind) => dispatch?.(kind),
  };
}

describe('NVDA chord hook wrapper', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does nothing on Mac and Linux, and never loads the native module', () => {
    const loadNative = vi.fn(() => null);
    const onChord = vi.fn();
    for (const platform of ['darwin', 'linux']) {
      const hook = startNvdaHook({ platform, loadNative, onChord, reinstallIntervalMs: 0 });
      expect(hook.available).toBe(false);
      expect(hook.status()).toEqual({
        available: false,
        installed: false,
        platform,
        reason: 'unsupported-platform',
      });
      expect(hook.reinstall()).toBe(false);
      hook.stop();
    }
    expect(loadNative).not.toHaveBeenCalled();
    expect(onChord).not.toHaveBeenCalled();
  });

  it('reports a failed load instead of throwing', () => {
    const hook = startNvdaHook({
      platform: 'win32',
      loadNative: () => {
        throw new Error('missing dll');
      },
      onChord: vi.fn(),
      reinstallIntervalMs: 0,
    });
    expect(hook.available).toBe(false);
    expect(hook.status().reason).toBe('load-failed');
    hook.stop();
  });

  it('reports a missing binary as not built', () => {
    const hook = startNvdaHook({
      platform: 'win32',
      loadNative: () => null,
      onChord: vi.fn(),
      reinstallIntervalMs: 0,
    });
    expect(hook.available).toBe(false);
    expect(hook.status().reason).toBe('not-built');
    hook.stop();
  });

  it('reports a failed install instead of throwing', () => {
    const fake = createFakeBinding({
      install: () => false,
    });
    const hook = startNvdaHook({
      platform: 'win32',
      loadNative: () => fake.binding,
      onChord: vi.fn(),
      reinstallIntervalMs: 0,
    });
    expect(hook.available).toBe(false);
    expect(hook.status().reason).toBe('install-failed');
    hook.stop();
  });

  it('dispatches both chords and reports the native counters', () => {
    const fake = createFakeBinding();
    const onChord = vi.fn();
    const handle = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const hook = startNvdaHook({
      platform: 'win32',
      loadNative: () => fake.binding,
      onChord,
      windowHandle: handle,
      reinstallIntervalMs: 0,
    });
    expect(hook.available).toBe(true);
    expect(fake.installArgs).toEqual([{ handle }]);
    expect(hook.status()).toEqual({
      available: true,
      installed: true,
      platform: 'win32',
      reason: null,
      events: 3,
      lastEventAgeMs: 100,
      chords: 1,
      suppressed: 1,
    });
    fake.fire('column');
    fake.fire('row');
    expect(onChord).toHaveBeenCalledTimes(2);
    expect(onChord).toHaveBeenNthCalledWith(1, 'column');
    expect(onChord).toHaveBeenNthCalledWith(2, 'row');
    hook.stop();
  });

  it('re-installs on the watchdog timer', () => {
    vi.useFakeTimers();
    const fake = createFakeBinding();
    const hook = startNvdaHook({
      platform: 'win32',
      loadNative: () => fake.binding,
      onChord: vi.fn(),
      reinstallIntervalMs: 1000,
    });
    expect(fake.calls.reinstall).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(fake.calls.reinstall).toBe(1);
    vi.advanceTimersByTime(2000);
    expect(fake.calls.reinstall).toBe(3);
    hook.stop();
    vi.advanceTimersByTime(5000);
    expect(fake.calls.reinstall).toBe(3);
  });

  it('re-installs when the window regains focus, and stops watching on stop', () => {
    const fake = createFakeBinding();
    const focusHandler: { current: (() => void) | null } = { current: null };
    const unsubscribe = vi.fn();
    const hook = startNvdaHook({
      platform: 'win32',
      loadNative: () => fake.binding,
      onChord: vi.fn(),
      onWindowFocus: (reinstall) => {
        focusHandler.current = reinstall;
        return unsubscribe;
      },
      reinstallIntervalMs: 0,
    });
    expect(focusHandler.current).not.toBeNull();
    focusHandler.current?.();
    expect(fake.calls.reinstall).toBe(1);
    hook.stop();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(fake.calls.uninstall).toBe(1);
    focusHandler.current?.();
    expect(fake.calls.reinstall).toBe(1);
  });

  it('keeps retrying after a failed re-install, and never dispatches after stop', () => {
    vi.useFakeTimers();
    const fake = createFakeBinding();
    const onChord = vi.fn();
    let failuresLeft = 1;
    fake.binding.reinstall = () => {
      fake.calls.reinstall += 1;
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        return false;
      }
      fake.setInstalled(true);
      return true;
    };
    const hook = startNvdaHook({
      platform: 'win32',
      loadNative: () => fake.binding,
      onChord,
      reinstallIntervalMs: 1000,
    });
    expect(hook.reinstall()).toBe(false);
    expect(fake.calls.reinstall).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(fake.calls.reinstall).toBe(2);
    expect(hook.status().installed).toBe(true);
    // A chord dispatched after stop never reaches the renderer.
    hook.stop();
    fake.fire('column');
    expect(onChord).not.toHaveBeenCalled();
  });
});
