// Tags and metadata for library files that cannot carry YAML front
// matter: captured web pages, HTML notes, PDFs, ePubs, spreadsheets,
// images, and every other file type. Markdown and plain-text notes keep
// front matter in the note itself; everything else keeps its record
// here, in the library's `.a11ynotebook/file-metadata.json` sidecar,
// keyed by library-relative path — the same path-keyed sidecar shape
// as the image descriptions store. A record's rows reuse the
// front-matter row model (a `tags` list plus arbitrary fields), so the
// metadata dialog edits both stores with one UI.
//
// A captured page can also carry tags of its own — hashtags in the
// page text, put there by the original author — which the dialog
// cannot rewrite out of the file. `removedTags` lists the file's own
// tags the user removed in the dialog: the search index hides them,
// so a removal sticks in the Tags list even though the page text
// still contains them. Adding the same tag again un-removes it.

import type { FrontMatterEntry } from './front-matter';

/** The sidecar file holding every file's tags and metadata. */
export const FILE_METADATA_FILENAME = 'file-metadata.json';

/** Tags and fields stored for one library file. */
export interface FileMetadataRecord {
  tags: string[];
  fields: Record<string, string | string[]>;
  /**
   * The file's own tags the user removed: matched lowercased against
   * the tags the file itself carries, and hidden by the search index.
   */
  removedTags: string[];
}

const MAX_TAGS = 100;
const MAX_TAG_LENGTH = 100;
const MAX_FIELDS = 100;
const MAX_VALUE_LENGTH = 2000;
const MAX_LIST_ITEMS = 100;
const FIELD_KEY_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

function cleanTag(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/^#/, '');
  return cleaned.length > 0 && cleaned.length <= MAX_TAG_LENGTH ? cleaned : null;
}

function cleanStringValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  return cleaned.length <= MAX_VALUE_LENGTH ? cleaned : null;
}

/**
 * Validate and normalize an unknown value into a record, or null when
 * it is not a record at all. Unknown keys are dropped; a tags list
 * keeps its first casing and drops duplicates case-insensitively.
 */
export function normalizeFileMetadata(value: unknown): FileMetadataRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const tags: string[] = [];
  if (record.tags !== undefined) {
    if (!Array.isArray(record.tags) || record.tags.length > MAX_TAGS) return null;
    const seen = new Set<string>();
    for (const tag of record.tags) {
      const cleaned = cleanTag(tag);
      if (cleaned === null) return null;
      const lowered = cleaned.toLocaleLowerCase();
      if (seen.has(lowered)) continue;
      seen.add(lowered);
      tags.push(cleaned);
    }
  }
  // Removed file tags are match keys only, so they are stored
  // lowercased; an unknown or malformed list rejects the record,
  // exactly like a malformed tags list.
  const removedTags: string[] = [];
  if (record.removedTags !== undefined) {
    if (!Array.isArray(record.removedTags) || record.removedTags.length > MAX_TAGS) return null;
    const seen = new Set<string>();
    for (const tag of record.removedTags) {
      const cleaned = cleanTag(tag);
      if (cleaned === null) return null;
      const lowered = cleaned.toLocaleLowerCase();
      if (seen.has(lowered)) continue;
      seen.add(lowered);
      removedTags.push(lowered);
    }
  }
  const fields: Record<string, string | string[]> = {};
  if (record.fields !== undefined) {
    if (!record.fields || typeof record.fields !== 'object' || Array.isArray(record.fields)) return null;
    const entries = Object.entries(record.fields as Record<string, unknown>);
    if (entries.length > MAX_FIELDS) return null;
    for (const [key, fieldValue] of entries) {
      if (!FIELD_KEY_PATTERN.test(key)) return null;
      if (typeof fieldValue === 'string') {
        const cleaned = cleanStringValue(fieldValue);
        if (cleaned === null) return null;
        fields[key] = cleaned;
      } else if (Array.isArray(fieldValue)) {
        if (fieldValue.length > MAX_LIST_ITEMS) return null;
        const items: string[] = [];
        for (const item of fieldValue) {
          const cleaned = cleanStringValue(item);
          if (cleaned === null) return null;
          items.push(cleaned);
        }
        fields[key] = items;
      } else {
        return null;
      }
    }
  }
  return { tags, fields, removedTags };
}

/**
 * True when a record holds nothing worth storing — including a
 * removal: a record that only hides file tags must still be stored,
 * or the removal would be lost and the tags would come back.
 */
export function isEmptyFileMetadata(record: FileMetadataRecord): boolean {
  return record.tags.length === 0 && Object.keys(record.fields).length === 0 && record.removedTags.length === 0;
}

/**
 * A record as dialog rows: the `tags` list first, then one row per
 * field. List-valued fields stay lists; scalar fields stay scalars.
 */
export function fileMetadataToEntries(record: FileMetadataRecord): FrontMatterEntry[] {
  const entries: FrontMatterEntry[] = [];
  if (record.tags.length) entries.push({ key: 'tags', kind: 'list', value: '', items: [...record.tags] });
  for (const key of Object.keys(record.fields).sort()) {
    const value = record.fields[key];
    entries.push(
      Array.isArray(value)
        ? { key, kind: 'list', value: '', items: [...value] }
        : { key, kind: 'scalar', value, items: [] },
    );
  }
  return entries;
}

/** Dialog rows back into a record: the `tags` row becomes the tag list. */
export function entriesToFileMetadata(entries: FrontMatterEntry[]): FileMetadataRecord {
  const tags: string[] = [];
  const fields: Record<string, string | string[]> = {};
  for (const entry of entries) {
    if (entry.key.toLocaleLowerCase() === 'tags') {
      for (const item of entry.kind === 'list' ? entry.items : [entry.value]) {
        const cleaned = cleanTag(item);
        if (cleaned !== null && !tags.some((tag) => tag.toLocaleLowerCase() === cleaned.toLocaleLowerCase()))
          tags.push(cleaned);
      }
      continue;
    }
    fields[entry.key] =
      entry.kind === 'list'
        ? entry.items.map((item) => item.trim()).filter((item) => item.length > 0)
        : entry.value;
  }
  // Rows never carry file-tag removals: the dialog passes those beside
  // the entries, and the caller attaches them to the saved record.
  return { tags, fields, removedTags: [] };
}
