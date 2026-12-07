/**
 * The OS clipboard payload for copying files, in the per-platform format
 * a file manager writes when the user copies a file: Windows and Linux
 * take a text/uri-list of file:// URLs, macOS the filenames pasteboard
 * type. The paste E2E helper (e2e/helpers.ts: copyFileToClipboard)
 * stages an Explorer/Finder copy through this same builder, so the
 * staged copy is byte-for-byte what the app writes, and is verified by
 * the paste specs on each platform's CI runner.
 *
 * On Windows the payload must be text/uri-list, NOT a hand-rolled
 * FileNameW buffer. Electron maps text/uri-list to the operating
 * system's native "copied files" format — CF_HDROP on Windows — and
 * builds the DROPFILES struct itself, so the copy pastes into File
 * Explorer (including a Drive folder, which takes the same CF_HDROP as
 * any other Explorer folder) and is readable back through Chromium's
 * clipboard as file paths. A FileNameW blob cannot do both jobs: 1.9.34
 * wrote the bare NUL-separated path list, which Chromium parses
 * leniently, so the copy E2E test passed and mail attach worked — but
 * Explorer's DragQueryFile reads pFiles from the first four bytes and
 * found no files, so the paste silently did nothing. Writing a real
 * DROPFILES struct instead (the first attempt at this fix) corrupts
 * the other side: Chromium parses the FileNameW blob as a bare
 * filename list, so the struct's first bytes become the first
 * "filename" — Windows CI read the clipboard back as file:///%14
 * (0x14 is pFiles) and every paste test lost the file. text/uri-list
 * is the one form both sides understand.
 *
 * Pure string work only, so the renderer-side tests can cover it
 * without Electron: the main process turns the payload into one
 * ClipboardItem and writes it.
 */

export type SystemClipboardPayload =
  | { format: 'NSFilenamesPboardType'; data: string }
  | { format: 'text/uri-list'; data: string };

function escapePlistText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * A file:// URL for an absolute Windows path: backslashes become
 * slashes, each segment is percent-encoded, and the drive letter stays
 * unencoded so the URL is file:///C:/... — the form pathToFileURL
 * produces. Encoding the drive letter would give file://C%3A/...,
 * where C%3A reads as the host instead of the drive.
 */
function fileUrlForWindowsPath(filePath: string): string {
  const segments = filePath.replace(/\\/g, '/').split('/');
  if (!/^[A-Za-z]:$/.test(segments[0] ?? '')) return fileUrlForPath(filePath.replace(/\\/g, '/'));
  const encoded = segments
    .map((segment, index) => (index === 0 ? segment : encodeURIComponent(segment)))
    .join('/');
  return `file:///${encoded}`;
}

/**
 * A file:// URL for an absolute path, with each segment percent-encoded
 * (spaces and '#', '?', '%' included) so a file manager reads back the
 * exact path.
 */
export function fileUrlForPath(filePath: string): string {
  const encoded = filePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `file://${encoded}`;
}

/**
 * The clipboard payload for the given files on the given platform, or
 * null when there is nothing to copy. A cut writes the same payload as
 * a copy: no drop-effect format is written, so a file manager pastes a
 * copy by default — the safer default for a cut the user then pastes
 * outside the app — while pasting back inside the app still moves the
 * item through the app's own entry clipboard.
 */
export function buildSystemClipboardPayload(
  filePaths: readonly string[],
  platform: string,
): SystemClipboardPayload | null {
  if (filePaths.length === 0) return null;
  if (platform === 'win32') {
    // Electron maps text/uri-list to CF_HDROP and builds the DROPFILES
    // struct itself (see the module comment: a hand-rolled FileNameW
    // buffer satisfies Explorer or Chromium, never both).
    return {
      format: 'text/uri-list',
      data: `${filePaths.map((file) => fileUrlForWindowsPath(file)).join('\r\n')}\r\n`,
    };
  }
  if (platform === 'darwin') {
    const items = filePaths.map((file) => `<string>${escapePlistText(file)}</string>`).join('\n');
    return {
      format: 'NSFilenamesPboardType',
      data:
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
        `<plist version="1.0">\n<array>\n${items}\n</array>\n</plist>\n`,
    };
  }
  return {
    format: 'text/uri-list',
    data: `${filePaths.map((file) => fileUrlForPath(file)).join('\r\n')}\r\n`,
  };
}
