/**
 * The OS clipboard payload for copying files, in the per-platform format
 * a file manager writes when the user copies a file: Windows takes the
 * FileNameW buffer (CF_HDROP), macOS the filenames pasteboard type, and
 * Linux a text/uri-list of file:// URLs. The paste E2E helper
 * (e2e/helpers.ts: copyFileToClipboard) stages an Explorer/Finder copy
 * through this same builder, so the staged copy is byte-for-byte what
 * the app writes, and is verified by the paste specs on each platform's
 * CI runner.
 *
 * On Windows the FileNameW bytes must be a real CF_HDROP payload: a
 * 20-byte DROPFILES struct (pFiles, the byte offset of the file list;
 * pt, the drop point; fNC; fWide, true for Unicode paths) followed by
 * a double-NUL-terminated list of UTF-16LE paths. 1.9.34 wrote only the
 * bare NUL-separated path list, with no struct and only a single
 * trailing NUL. Chromium's own clipboard read-back parses that lenient
 * string list, so the copy E2E test passed and pasting into an email
 * message attached the file — but File Explorer reads CF_HDROP with
 * DragQueryFile, which takes pFiles from the first four bytes. For a
 * path starting "C:\..." those bytes are 0x003A0043, an offset far past
 * the end of the buffer, so Explorer finds no files and the paste
 * silently does nothing, in a plain folder and in a Drive folder alike.
 * A Drive sync folder takes the same CF_HDROP as any other Explorer
 * folder, so a well-formed payload pastes there too.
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
    // A DROPFILES struct (20 bytes) followed by the file list: each
    // path NUL-terminated, with one extra NUL ending the list. pFiles
    // is the offset of the list from the start of the struct; pt is the
    // drop point, unused for a clipboard copy; fNC is false; fWide is
    // true because the paths are UTF-16LE.
    const header = Buffer.alloc(20);
    header.writeUInt32LE(20, 0); // pFiles
    header.writeUInt32LE(0, 4); // pt.x
    header.writeUInt32LE(0, 8); // pt.y
    header.writeUInt32LE(0, 12); // fNC
    header.writeUInt32LE(1, 16); // fWide
    const fileList = Buffer.from(`${filePaths.join('\0')}\0\0`, 'utf16le');
    return { format: 'FileNameW', data: Buffer.concat([header, fileList]) };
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
