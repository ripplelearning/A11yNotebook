import { describe, expect, it } from 'vitest';
import { buildSystemClipboardPayload, fileUrlForPath } from '../shared/system-clipboard';

describe('buildSystemClipboardPayload', () => {
  it('returns null with no files', () => {
    expect(buildSystemClipboardPayload([], 'win32')).toBeNull();
    expect(buildSystemClipboardPayload([], 'darwin')).toBeNull();
    expect(buildSystemClipboardPayload([], 'linux')).toBeNull();
  });

  it('encodes a Windows file as a DROPFILES struct followed by a double-NUL-terminated UTF-16LE path list', () => {
    const payload = buildSystemClipboardPayload(['C:\\Study\\Research\\Idea.md'], 'win32');
    expect(payload?.format).toBe('FileNameW');
    if (payload?.format !== 'FileNameW') throw new Error('Expected a FileNameW payload.');
    // The 20-byte DROPFILES header: pFiles is the offset of the file
    // list, pt is the unused drop point, fNC is false, fWide is true
    // for UTF-16LE paths. Explorer's DragQueryFile reads pFiles from
    // these bytes, so a bare path list with no header pastes nothing.
    expect(payload.data.readUInt32LE(0)).toBe(20);
    expect(payload.data.readUInt32LE(4)).toBe(0);
    expect(payload.data.readUInt32LE(8)).toBe(0);
    expect(payload.data.readUInt32LE(12)).toBe(0);
    expect(payload.data.readUInt32LE(16)).toBe(1);
    expect(payload.data.subarray(20)).toEqual(Buffer.from('C:\\Study\\Research\\Idea.md\0\0', 'utf16le'));
  });

  it('reads the Windows payload back the way DragQueryFile does', () => {
    const payload = buildSystemClipboardPayload(['C:\\A.txt', 'C:\\B.txt'], 'win32');
    expect(payload?.format).toBe('FileNameW');
    if (payload?.format !== 'FileNameW') throw new Error('Expected a FileNameW payload.');
    const pFiles = payload.data.readUInt32LE(0);
    const fWide = payload.data.readUInt32LE(16);
    expect(fWide).toBe(1);
    const list = payload.data.subarray(pFiles).toString('utf16le').split('\0').filter(Boolean);
    expect(list).toEqual(['C:\\A.txt', 'C:\\B.txt']);
    // The list ends with a double NUL, not a single one.
    expect(payload.data.subarray(payload.data.length - 4)).toEqual(Buffer.from('\0\0', 'utf16le'));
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
