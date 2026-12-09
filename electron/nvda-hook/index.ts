// The Windows-only NVDA chord hook, main-process side.
//
// NVDA swallows the Insert key in its own low-level hook, so the
// renderer page never sees the modifier of a Shift-Insert-C/R chord
// and a page-side tracker cannot tell the chord from typing a capital.
// The native module (nvda_hook.cc) installs the app's own low-level
// hook, which runs before NVDA's when the app started after NVDA,
// sees the raw Insert press, suppresses the C/R keydown, and hands
// the chord here for dispatch to the renderer by IPC.
//
// This wrapper owns the parts that must not live in native code:
//  - Windows-only loading. Any other platform, a missing binary, or
//    a failed install degrades to "unavailable" — the chord is simply
//    not detected, capitals keep typing, and the cell context menu
//    still assigns headers. Never a crash, never a hang.
//  - The re-hook watchdog. If NVDA restarts after the app, NVDA's
//    hook becomes newest and this hook goes blind; Windows can also
//    silently remove a hook whose procedure overruns its time budget.
//    Both failures are silent and invisible from the hook itself, so
//    the watchdog re-installs on a timer and whenever the app window
//    regains focus. Reinstalling puts a fresh hook in before removing
//    the old one, so there is never a gap. There is no event-flow
//    check: an idle user types nothing, so "no events lately" proves
//    nothing — the timer is the check.
//  - Status for the Settings note and diagnostics.
//
// The native module is required lazily and only on Windows, so Mac
// and Linux never touch it: no build step there, no permission prompt,
// no native code loaded. The loader is injectable so the watchdog and
// dispatch logic are unit-testable without a real binary.

import path from 'node:path';
import type { NvdaHookChordKind, NvdaHookStatus, NvdaHookUnavailableReason } from '../../src/shared/nvda-hook';

/** The native binding's surface, as exposed by nvda_hook.cc. */
export interface NvdaHookNativeBinding {
  install(onChord: (kind: NvdaHookChordKind) => void, windowHandle?: Buffer): boolean;
  uninstall(): void;
  reinstall(onChord: (kind: NvdaHookChordKind) => void, windowHandle?: Buffer): boolean;
  getStatus(): {
    installed: boolean;
    events: number;
    lastEventAgeMs: number;
    chords: number;
    suppressed: number;
  };
}

export interface NvdaHookOptions {
  /** Defaults to process.platform. Injected in tests. */
  platform?: string;
  /** Defaults to requiring the built binary. Injected in tests. */
  loadNative?: () => NvdaHookNativeBinding | null;
  /** Called for every chord the hook dispatches. */
  onChord: (kind: NvdaHookChordKind) => void;
  /**
   * The main window's native handle, for the strict foreground check
   * (only the main window counts, not another window of this process).
   */
  windowHandle?: Buffer | null;
  /**
   * Called with the reinstall function; must return an unsubscribe.
   * The main process wires this to window-focus changes.
   */
  onWindowFocus?: (reinstall: () => void) => () => void;
  /** Watchdog interval; defaults to 30 seconds. 0 disables the timer. */
  reinstallIntervalMs?: number;
}

export interface NvdaHookHandle {
  /** False when the hook is not running (see status().reason). */
  available: boolean;
  /** Current state, for the Settings note and diagnostics. */
  status(): NvdaHookStatus;
  /** Re-install now; the watchdog calls this on its timer and on focus. */
  reinstall(): boolean;
  /** Stop the watchdog and uninstall the hook. */
  stop(): void;
}

const REINSTALL_INTERVAL_MS = 30_000;

/**
 * Where the built binary lives. Next to the compiled wrapper in
 * dist-electron (the build script copies it there, and the packager
 * unpacks it from the archive), falling back to the node-gyp output
 * directory for a developer run.
 */
function nativeCandidates(): string[] {
  return [
    path.join(__dirname, 'nvda_hook.node'),
    path.join(__dirname, '..', '..', '..', 'electron', 'nvda-hook', 'build', 'Release', 'nvda_hook.node'),
  ];
}

function isBinding(value: unknown): value is NvdaHookNativeBinding {
  if (typeof value !== 'object' || value === null) return false;
  const binding = value as Partial<NvdaHookNativeBinding>;
  return (
    typeof binding.install === 'function' &&
    typeof binding.uninstall === 'function' &&
    typeof binding.reinstall === 'function' &&
    typeof binding.getStatus === 'function'
  );
}

function defaultLoadNative(): NvdaHookNativeBinding | null {
  for (const candidate of nativeCandidates()) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const loaded: unknown = require(candidate);
      if (isBinding(loaded)) return loaded;
    } catch (error) {
      // A missing binary is the normal case on a machine that has not
      // run the native build; keep trying the next candidate. Any
      // other load failure is reported the same way below.
      if ((error as NodeJS.ErrnoException)?.code !== 'MODULE_NOT_FOUND') {
        throw error;
      }
    }
  }
  return null;
}

export function startNvdaHook(options: NvdaHookOptions): NvdaHookHandle {
  const platform = options.platform ?? process.platform;
  const loadNative = options.loadNative ?? defaultLoadNative;
  const intervalMs = options.reinstallIntervalMs ?? REINSTALL_INTERVAL_MS;
  let reason: NvdaHookUnavailableReason | null = null;
  let binding: NvdaHookNativeBinding | null = null;
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let unsubscribeFocus: (() => void) | null = null;

  const dispatch = (kind: NvdaHookChordKind) => {
    if (!stopped) options.onChord(kind);
  };

  const status = (): NvdaHookStatus => {
    if (binding) {
      const native = binding.getStatus();
      // "Available" is "installed, as far as we know": Windows can
      // silently remove a hook, which no query can detect — that is
      // what the watchdog timer is for, not this flag.
      return {
        available: native.installed,
        installed: native.installed,
        platform,
        reason: native.installed ? null : reason,
        events: native.events,
        lastEventAgeMs: native.lastEventAgeMs,
        chords: native.chords,
        suppressed: native.suppressed,
      };
    }
    return { available: false, installed: false, platform, reason };
  };

  const reinstall = (): boolean => {
    if (stopped || !binding) return false;
    try {
      const installed = binding.reinstall(dispatch, options.windowHandle ?? undefined);
      if (!installed) reason = 'install-failed';
      else reason = null;
      return installed;
    } catch {
      reason = 'install-failed';
      return false;
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    if (unsubscribeFocus) {
      unsubscribeFocus();
      unsubscribeFocus = null;
    }
    if (binding) {
      try {
        binding.uninstall();
      } catch {
        // Uninstalling at shutdown must never throw.
      }
      binding = null;
    }
  };

  if (platform !== 'win32') {
    reason = 'unsupported-platform';
    return { available: false, status, reinstall, stop };
  }

  try {
    binding = loadNative();
  } catch {
    reason = 'load-failed';
    return { available: false, status, reinstall, stop };
  }
  if (!binding) {
    reason = 'not-built';
    return { available: false, status, reinstall, stop };
  }

  try {
    const installed = binding.install(dispatch, options.windowHandle ?? undefined);
    if (!installed) {
      reason = 'install-failed';
      binding = null;
      return { available: false, status, reinstall, stop };
    }
  } catch {
    reason = 'install-failed';
    binding = null;
    return { available: false, status, reinstall, stop };
  }

  if (intervalMs > 0) {
    timer = setInterval(reinstall, intervalMs);
    timer.unref();
  }
  if (options.onWindowFocus) {
    unsubscribeFocus = options.onWindowFocus(reinstall);
  }

  return { available: true, status, reinstall, stop };
}
