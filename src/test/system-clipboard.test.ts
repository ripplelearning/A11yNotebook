import { describe, expect, it } from 'vitest';
import { buildSystemClipboardPayload, fileUrlForPath } from '../shared/system-clipboard';

describe('buildSystemClipboardPayload', () => {
  it('returns null with no files', () => {
    expect(buildSystemClipboardPayload([], 'win32')).toBeNull();
    expect(buildSystemClipboardPayload([], 'darwin')).toBeNull();
    expect(buildSystemClipboardPayload([], 'linux')).toBeNull();
  });

  it('encodes a Windows file as a NUL-terminated UTF-16LE FileNameW buffer', () => {
    const payload = buildSystemClipboardPayload(['C:\\Study\\Research\\Idea.md'], 'win32');
    expect(payload?.format).toBe('FileNameW');
    if (payload?.format !== 'FileNameW') throw new Error('Expected a FileNameW payload.');
    // The same construction the paste E2E helper uses to stage an
    // Explorer copy: the path plus one NUL, UTF-16LE.
    expect(payload.data).toEqual(Buffer.from('C:\\Study\\Research\\Idea.md\0', 'utf16le'));
  });

  it('separates several Windows files with NULs', () => {
    const payload = buildSystemClipboardPayload(['C:\\A.txt', 'C:\\B.txt'], 'win32');
    expect(payload?.format).toBe('FileNameW');
    if (payload?.format !== 'FileNameW') throw new Error('Expected a FileNameW payload.');
    expect(payload.data).toEqual(Buffer.from('C:\\A.txt\0C:\\B.txt\0', 'utf16le'));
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
