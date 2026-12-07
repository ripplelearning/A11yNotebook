import { describe, expect, it } from 'vitest';
import { buildSystemClipboardPayload, fileUrlForPath } from '../shared/system-clipboard';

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
