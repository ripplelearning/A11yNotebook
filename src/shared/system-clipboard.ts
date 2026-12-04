/**
 * The OS clipboard payload for copying files, in the per-platform format
 * a file manager writes when the user copies a file: Windows takes the
 * FileNameW buffer (CF_HDROP), macOS the filenames pasteboard type, and
 * Linux a text/uri-list of file:// URLs. The construction mirrors the
 * paste E2E helper (e2e/helpers.ts: copyFileToClipboard), which stages
 * an Explorer/Finder copy the same way and is verified by the paste
 * specs on each platform's CI runner.
 *
 * Pure string/Buffer work only, so the renderer-side tests can cover it
 * without Electron: the main process turns the payload into one
 * ClipboardItem and writes it.
 */

export type SystemClipboardPayload =
  | { format: 'FileNameW'; data: Buffer }
  | { format: 'NSFilenamesPboardType'; data: string }
  | { format: 'text/uri-list'; data: string };

function escapePlistText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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
    // UTF-16LE file names, each NUL-terminated.
    return { format: 'FileNameW', data: Buffer.from(`${filePaths.join('\0')}\0`, 'utf16le') };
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
