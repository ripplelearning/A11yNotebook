import { describe, expect, it } from 'vitest';
import {
  buildSystemClipboardPayload,
  fileUrlForPath,
  fileUrlToPath,
  parseDropFilesPayload,
  parseFilenamesPlist,
  parseOsClipboardFormatName,
  parsePlainTextPaths,
  parseUriList,
} from '../shared/system-clipboard';

/** A real Explorer CF_HDROP buffer: the 20-byte DROPFILES struct
 * (pFiles 20, pt 0,0, fNC false, fWide true) followed by a
 * double-NUL-terminated UTF-16LE path list. */
function dropFilesBuffer(filePaths: readonly string[]): Buffer {
  const header = Buffer.alloc(20);
  header.writeUInt32LE(20, 0);
  header.writeUInt32LE(1, 16);
  return Buffer.concat([header, Buffer.from(`${filePaths.join('\0')}\0\0`, 'utf16le')]);
}

describe('buildSystemClipboardPayload', () => {
  it('returns null with no files', () => {
    expect(buildSystemClipboardPayload([], 'win32')).toBeNull();
    expect(buildSystemClipboardPayload([], 'darwin')).toBeNull();
    expect(buildSystemClipboardPayload([], 'linux')).toBeNull();
  });

  it('writes Windows files as a CRLF-terminated uri list of file URLs, never FileNameW', () => {
    const payload = buildSystemClipboardPayload(['C:\\Study\\Research\\Idea.md'], 'win32');
    expect(payload?.format).toBe('text/uri-list');
    if (payload?.format !== 'text/uri-list') throw new Error('Expected a uri-list payload.');
    // A hand-rolled FileNameW buffer cannot satisfy both sides: the
    // bare string list pastes nowhere in Explorer, and a DROPFILES
    // struct is parsed by Chromium as a filename list whose first
    // entry is the struct header (Windows CI read it back as
    // file:///%14). Electron maps text/uri-list to a real CF_HDROP.
    expect(payload.data).toBe('file:///C:/Study/Research/Idea.md\r\n');
  });

  it('writes several Windows files as one uri list, percent-encoding each path', () => {
    const payload = buildSystemClipboardPayload(['C:\\A B.txt', 'C:\\D#E.txt'], 'win32');
    expect(payload?.format).toBe('text/uri-list');
    if (payload?.format !== 'text/uri-list') throw new Error('Expected a uri-list payload.');
    expect(payload.data).toBe('file:///C:/A%20B.txt\r\nfile:///C:/D%23E.txt\r\n');
  });

  it('writes macOS files as a filenames plist, escaping XML text', () => {
    const payload = buildSystemClipboardPayload(['/Users/tristen/Notes/A & B <final>.md'], 'darwin');
    expect(payload?.format).toBe('NSFilenamesPboardType');
    if (payload?.format !== 'NSFilenamesPboardType') throw new Error('Expected a plist payload.');
    expect(payload.data).toContain('<string>/Users/tristen/Notes/A &amp; B &lt;final&gt;.md</string>');
    expect(payload.data).toContain('<plist version="1.0">');
  });

  it('writes Linux files as a CRLF-terminated uri list of file URLs', () => {
    const payload = buildSystemClipboardPayload(['/home/tristen/My Notes/Idea #1.md'], 'linux');
    expect(payload?.format).toBe('text/uri-list');
    if (payload?.format !== 'text/uri-list') throw new Error('Expected a uri-list payload.');
    expect(payload.data).toBe('file:///home/tristen/My%20Notes/Idea%20%231.md\r\n');
  });

  it('percent-encodes spaces, hashes, and question marks in file URLs', () => {
    expect(fileUrlForPath('/home/tristen/A B#C?D.md')).toBe('file:///home/tristen/A%20B%23C%3FD.md');
    expect(fileUrlForPath('/home/tristen/plain.md')).toBe('file:///home/tristen/plain.md');
  });
});

describe('parseDropFilesPayload', () => {
  it('reads a real Explorer DROPFILES struct', () => {
    expect(parseDropFilesPayload(dropFilesBuffer(['C:\\Study\\Report.txt', 'C:\\Study\\Notes.docx']))).toEqual([
      'C:\\Study\\Report.txt',
      'C:\\Study\\Notes.docx',
    ]);
  });

  it('reads an ANSI list when fWide is false', () => {
    const header = Buffer.alloc(20);
    header.writeUInt32LE(20, 0);
    const data = Buffer.concat([header, Buffer.from('C:\\A.txt\0C:\\B.txt\0\0', 'latin1')]);
    expect(parseDropFilesPayload(data)).toEqual(['C:\\A.txt', 'C:\\B.txt']);
  });

  it('falls back to a bare NUL-separated UTF-16LE list with no DROPFILES header', () => {
    const bare = Buffer.from('C:\\Study\\Report.txt\0C:\\Study\\Notes.docx\0', 'utf16le');
    expect(parseDropFilesPayload(bare)).toEqual(['C:\\Study\\Report.txt', 'C:\\Study\\Notes.docx']);
  });

  it('reads a single FileNameW path: the bare UTF-16LE list a real Explorer copy writes', () => {
    const bare = Buffer.from('C:\\Users\\Tristen\\Report.txt\0', 'utf16le');
    expect(parseDropFilesPayload(bare)).toEqual(['C:\\Users\\Tristen\\Report.txt']);
  });

  it('returns no paths for an empty buffer', () => {
    expect(parseDropFilesPayload(Buffer.alloc(0))).toEqual([]);
  });
});

describe('parseOsClipboardFormatName', () => {
  it('extracts the raw platform format name from the osclipboard MIME', () => {
    expect(parseOsClipboardFormatName('electron application/osclipboard;format="FileNameW"')).toBe('FileNameW');
    expect(parseOsClipboardFormatName('electron application/osclipboard;format="Shell IDList Array"')).toBe(
      'Shell IDList Array',
    );
    expect(parseOsClipboardFormatName('electron application/osclipboard;format="Preferred DropEffect"')).toBe(
      'Preferred DropEffect',
    );
  });

  it('returns null for plain MIME types and malformed osclipboard MIMEs', () => {
    expect(parseOsClipboardFormatName('FileNameW')).toBeNull();
    expect(parseOsClipboardFormatName('text/uri-list')).toBeNull();
    expect(parseOsClipboardFormatName('electron application/osclipboard;format=""')).toBeNull();
    expect(parseOsClipboardFormatName('electron application/osclipboard')).toBeNull();
    expect(parseOsClipboardFormatName('')).toBeNull();
  });
});

describe('parsePlainTextPaths', () => {
  it('returns Windows drive paths, one per line', () => {
    expect(parsePlainTextPaths('C:\\Study\\Report.txt\r\nC:\\Study\\Notes.docx\r\n')).toEqual([
      'C:\\Study\\Report.txt',
      'C:\\Study\\Notes.docx',
    ]);
  });

  it('returns POSIX paths and converts file:// URLs back to paths', () => {
    expect(parsePlainTextPaths('file:///home/tristen/Report%20one.txt\n/home/tristen/Notes.txt\n')).toEqual([
      '/home/tristen/Report one.txt',
      '/home/tristen/Notes.txt',
    ]);
  });

  it('returns null when any non-empty line is not an absolute path or file URL', () => {
    expect(parsePlainTextPaths('C:\\Study\\Report.txt\r\nSome note about it\r\n')).toBeNull();
    expect(parsePlainTextPaths('Shopping list\n- milk\n')).toBeNull();
    expect(parsePlainTextPaths('relative\\Report.txt\r\n')).toBeNull();
  });

  it('returns null for empty or blank text', () => {
    expect(parsePlainTextPaths('')).toBeNull();
    expect(parsePlainTextPaths('\r\n  \n')).toBeNull();
  });
});

describe('parseFilenamesPlist', () => {
  it('round-trips the macOS plist the app writes, unescaping XML text', () => {
    const payload = buildSystemClipboardPayload(['/Users/tristen/Notes/A & B <final>.md'], 'darwin');
    if (payload?.format !== 'NSFilenamesPboardType') throw new Error('Expected a plist payload.');
    expect(parseFilenamesPlist(payload.data)).toEqual(['/Users/tristen/Notes/A & B <final>.md']);
  });

  it('unescapes numeric entities', () => {
    expect(parseFilenamesPlist('<plist><array><string>/A&#65;B</string></array></plist>')).toEqual(['/AAB']);
  });
});

describe('parseUriList', () => {
  it('round-trips the Linux uri list the app writes', () => {
    const payload = buildSystemClipboardPayload(['/home/tristen/My Notes/Idea #1.md'], 'linux');
    if (payload?.format !== 'text/uri-list') throw new Error('Expected a uri-list payload.');
    expect(parseUriList(payload.data)).toEqual(['/home/tristen/My Notes/Idea #1.md']);
  });

  it('skips comments and blank lines', () => {
    expect(parseUriList('# comment\r\n\r\nfile:///home/a.txt\r\nfile:///home/b.txt\r\n')).toEqual([
      '/home/a.txt',
      '/home/b.txt',
    ]);
  });

  it('turns a Windows file URL back into a drive path', () => {
    expect(fileUrlToPath('file:///C:/Study/Report%20one.txt')).toBe('C:/Study/Report one.txt');
    expect(parseUriList('file:///C:/Study/Report%20one.txt\r\n')).toEqual(['C:/Study/Report one.txt']);
  });

  it('keeps a line whose percent-decoding fails', () => {
    expect(parseUriList('file:///home/%E0%A4%A.txt\r\n')).toEqual(['/home/%E0%A4%A.txt']);
  });
});
