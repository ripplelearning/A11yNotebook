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
 * What the main process reads back from the OS clipboard when the user
 * pastes: the file paths on it (if any), plus any text, HTML, or
 * picture. The renderer asks for this through the bridge instead of
 * waiting for a native `paste` event: a real Ctrl+V from grid focus
 * never delivers that event (1.9.34 retest), so the grid paste reads
 * the clipboard directly. The picture arrives as a base64 PNG; the
 * renderer turns it into a File for the picture-paste flow.
 */
export interface SystemClipboardContents {
  paths: string[];
  text: string;
  html: string;
  imagePng?: string;
}

/**
 * The file paths in a Windows FileNameW (CF_HDROP) buffer. A real
 * Explorer copy writes the DROPFILES struct — a 20-byte header (pFiles
 * at 0, fWide at 16) followed by a double-NUL-terminated list — so
 * read the list from the pFiles offset in the header's encoding. Some
 * writers still put the bare NUL-separated UTF-16LE list with no
 * header on the clipboard (the app's own 1.9.34 copy did), so a buffer
 * whose first four bytes are not a plausible offset falls back to
 * reading the whole buffer as that bare list.
 */
export function parseDropFilesPayload(data: Buffer): string[] {
  if (data.length >= 20) {
    const pFiles = data.readUInt32LE(0);
    const fWide = data.readUInt32LE(16);
    // A real DROPFILES header puts the list right after its 20-byte
    // struct; the bound also keeps a bare list whose first bytes
    // happen to read as a huge offset (a path starting 'C:\...' reads
    // as 0x003A0043) from being mistaken for one.
    if (pFiles >= 20 && pFiles <= 4096 && pFiles < data.length) {
      const body = data.subarray(pFiles);
      const text = fWide ? body.toString('utf16le') : body.toString('latin1');
      return text.split('\0').filter((entry) => entry.length > 0);
    }
  }
  if (data.length === 0) return [];
  return data
    .toString('utf16le')
    .split('\0')
    .filter((entry) => entry.length > 0);
}

function unescapePlistText(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal: string) => String.fromCodePoint(Number.parseInt(decimal, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * The file paths in a macOS NSFilenamesPboardType plist: the text of
 * every <string> element, with XML entities unescaped.
 */
export function parseFilenamesPlist(text: string): string[] {
  const paths: string[] = [];
  for (const match of text.matchAll(/<string>([\s\S]*?)<\/string>/g)) {
    const value = unescapePlistText(match[1]);
    if (value) paths.push(value);
  }
  return paths;
}

/**
 * A file:// URL from a text/uri-list line back to a filesystem path:
 * the host part is empty for local files, so strip the `file://`
 * prefix (and a leading slash before a Windows drive letter), then
 * percent-decode each line. A line that does not decode keeps its raw
 * form rather than dropping the file.
 */
export function fileUrlToPath(url: string): string {
  let path = url.startsWith('file://') ? url.slice('file://'.length) : url;
  if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * The MIME prefix Electron 44 uses for a raw platform clipboard
 * format: `electron application/osclipboard;format="<name>"`. A raw
 * format is never surfaced under its bare name, so a check for
 * `FileNameW` alone can never match a real Explorer copy's
 * FileNameW — it arrives under this prefix.
 */
export const OS_CLIPBOARD_MIME_PREFIX = 'electron application/osclipboard';

/**
 * The platform format name inside an `electron
 * application/osclipboard` MIME
 * (`electron application/osclipboard;format="<name>"`), or null when
 * the MIME is not a raw platform format.
 */
export function parseOsClipboardFormatName(mime: string): string | null {
  const prefix = `${OS_CLIPBOARD_MIME_PREFIX};format="`;
  if (!mime.startsWith(prefix) || !mime.endsWith('"')) return null;
  const name = mime.slice(prefix.length, -1);
  return name ? name : null;
}

/**
 * Whether a clipboard line names a file outright: an absolute Windows
 * drive or UNC path, an absolute POSIX path, or a file:// URL.
 */
function isAbsolutePathLine(line: string): boolean {
  return (
    /^[A-Za-z]:[\\/]/.test(line) || line.startsWith('\\\\') || line.startsWith('/') || line.startsWith('file://')
  );
}

/**
 * The file paths in plain clipboard text — the last resort when a
 * file-manager copy surfaces as text only. Returns the paths only
 * when EVERY non-empty line is an absolute path or a file:// URL;
 * anything else (a sentence, a mixed list, a relative path) returns
 * null, so genuine text is never mistaken for files. The caller
 * still checks each path exists before pasting it.
 */
export function parsePlainTextPaths(text: string): string[] | null {
  const lines = text
    .split(/\r\n|\n|\r/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (!lines.length) return null;
  const paths: string[] = [];
  for (const line of lines) {
    if (!isAbsolutePathLine(line)) return null;
    paths.push(line.startsWith('file://') ? fileUrlToPath(line) : line);
  }
  return paths;
}

/**
 * The file paths in a text/uri-list clipboard (what a Linux file
 * manager writes, and the fallback on every platform): one file:// URL
 * per line, `#` lines are comments.
 */
export function parseUriList(text: string): string[] {
  const paths: string[] = [];
  for (const line of text.split(/\r\n|\n|\r/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const path = fileUrlToPath(trimmed);
    if (path) paths.push(path);
  }
  return paths;
}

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
