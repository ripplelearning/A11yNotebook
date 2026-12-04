import { describe, expect, it } from 'vitest';
import {
  entriesToFileMetadata,
  fileMetadataToEntries,
  isEmptyFileMetadata,
  normalizeFileMetadata,
  type FileMetadataRecord,
} from '../shared/file-metadata';

describe('normalizeFileMetadata', () => {
  it('accepts tags and scalar/list fields, trimming and deduping tags', () => {
    expect(
      normalizeFileMetadata({
        tags: [' Research ', 'research', 'PDF'],
        fields: { author: ' Sam ', topics: ['a11y', ' wcag '] },
      }),
    ).toEqual({
      tags: ['Research', 'PDF'],
      fields: { author: 'Sam', topics: ['a11y', 'wcag'] },
    });
  });

  it('defaults missing tags and fields to empty', () => {
    expect(normalizeFileMetadata({})).toEqual({ tags: [], fields: {} });
    expect(normalizeFileMetadata(null)).toBeNull();
    expect(normalizeFileMetadata([])).toBeNull();
    expect(normalizeFileMetadata('tags')).toBeNull();
  });

  it('rejects malformed records', () => {
    expect(normalizeFileMetadata({ tags: 'research' })).toBeNull();
    expect(normalizeFileMetadata({ tags: [1] })).toBeNull();
    expect(normalizeFileMetadata({ tags: [''] })).toBeNull();
    expect(normalizeFileMetadata({ fields: { 'bad key': 'x' } })).toBeNull();
    expect(normalizeFileMetadata({ fields: { count: 5 } })).toBeNull();
    expect(normalizeFileMetadata({ fields: { topics: [1] } })).toBeNull();
    expect(normalizeFileMetadata({ fields: { note: 'x'.repeat(2001) } })).toBeNull();
  });
});

describe('file metadata rows', () => {
  it('round trips a record through dialog rows', () => {
    const record: FileMetadataRecord = {
      tags: ['research', 'pdf'],
      fields: { author: 'Sam', topics: ['a11y', 'wcag'] },
    };
    const entries = fileMetadataToEntries(record);
    expect(entries[0]).toEqual({ key: 'tags', kind: 'list', value: '', items: ['research', 'pdf'] });
    expect(entriesToFileMetadata(entries)).toEqual(record);
  });

  it('omits the tags row for a record without tags and drops empty list items', () => {
    expect(fileMetadataToEntries({ tags: [], fields: { author: 'Sam' } })).toEqual([
      { key: 'author', kind: 'scalar', value: 'Sam', items: [] },
    ]);
    expect(entriesToFileMetadata([{ key: 'tags', kind: 'list', value: '', items: ['a', ' ', 'b'] }])).toEqual({
      tags: ['a', 'b'],
      fields: {},
    });
  });

  it('reports an empty record', () => {
    expect(isEmptyFileMetadata({ tags: [], fields: {} })).toBe(true);
    expect(isEmptyFileMetadata({ tags: ['x'], fields: {} })).toBe(false);
    expect(isEmptyFileMetadata({ tags: [], fields: { author: 'Sam' } })).toBe(false);
  });
});
