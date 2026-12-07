/**
 * System clipboard text through the main process.
 *
 * The renderer's own clipboard API is denied by the main-process
 * permission handler (only audio-only microphone capture is granted),
 * so `navigator.clipboard.readText` / `writeText` always reject in the
 * packaged app — a context-menu Cut, Copy, or Paste that calls them
 * directly fails with "Clipboard access is unavailable." and copies or
 * pastes nothing. The main process owns the clipboard instead
 * (`window.a11yNotebook.clipboard`, see src/shared/bridge.ts), so use
 * that first and fall back to the renderer API only where there is no
 * bridge (unit tests, environments without the preload script). The
 * spreadsheet uses the same bridge-first shape locally; this module is
 * the shared version for the editor context menu.
 */

/** Replace the system clipboard's text. False when neither route works. */
export async function writeSystemClipboardText(value: string): Promise<boolean> {
  const bridge = window.a11yNotebook?.clipboard;
  if (bridge) {
    try {
      await bridge.writeText(value);
      return true;
    } catch {
      return false;
    }
  }
  try {
    if (!navigator.clipboard) return false;
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

/** Plain text currently on the system clipboard, or null when it cannot be read. */
export async function readSystemClipboardText(): Promise<string | null> {
  const bridge = window.a11yNotebook?.clipboard;
  if (bridge) {
    try {
      return await bridge.readText();
    } catch {
      return null;
    }
  }
  try {
    if (!navigator.clipboard) return null;
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}
