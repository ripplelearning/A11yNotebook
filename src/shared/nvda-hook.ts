/**
 * The Windows-only low-level keyboard hook that catches the NVDA header
 * chords (see electron/nvda-hook). Shared by the main process, the
 * preload bridge, and the renderer so all three agree on the payload.
 */

/**
 * Which header assignment an NVDA chord asks for. NVDA+Shift+C sets the
 * column headers — the header row — and NVDA+Shift+R sets the row
 * headers — the header column. The names say what is assigned, not the
 * letter pressed, so the renderer cannot mix the two up.
 */
export type NvdaHookChordKind = 'column' | 'row';

/** Why the hook is not running, for the Settings note and diagnostics. */
export type NvdaHookUnavailableReason =
  'unsupported-platform' | 'not-built' | 'load-failed' | 'install-failed' | 'not-started';

/** What the main process reports about the hook. Counters are present only when the hook is loaded. */
export interface NvdaHookStatus {
  /** False on Mac/Linux (no hook there), when the native module is missing, or when installing failed. */
  available: boolean;
  /** True while the low-level hook is installed. */
  installed: boolean;
  /** process.platform of the main process. */
  platform: string;
  /** Why the hook is not running; null while it is. */
  reason: NvdaHookUnavailableReason | null;
  /** Hook-procedure calls since install, including every keystroke the hook observed. */
  events?: number;
  /** Milliseconds since the hook last observed a keystroke; -1 when it never has. */
  lastEventAgeMs?: number;
  /** Chords dispatched to the renderer since install. */
  chords?: number;
  /** Letter keydowns suppressed (swallowed) since install. */
  suppressed?: number;
}
