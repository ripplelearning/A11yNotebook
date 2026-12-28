// Header re-assignments for spreadsheets, persisted per sheet so a
// re-assigned header row or column survives closing and reopening the
// file. The store lives in the library's `.a11ynotebook/` sidecar
// folder, next to the file-metadata sidecar, keyed by
// library-relative file path and then by sheet name: a sheet keeps
// its own assignment when sheets are reordered or a sheet is added,
// and a renamed sheet simply falls back to the automatic headers.
// A renamed or moved file keeps its entry through the same key
// remapping the file-metadata sidecar gets on a move.
import { canonicalHeaderOverrides, type HeaderOverrides } from './spreadsheet-grid';
import { normalizeSpreadsheetDropdowns } from './spreadsheet-dropdowns';

/** The sidecar file holding every spreadsheet's header re-assignments. */
export const SPREADSHEET_HEADERS_FILENAME = 'spreadsheet-headers.json';

const MAX_FILES = 1000;
const MAX_SHEETS_PER_FILE = 100;
const MAX_SHEET_NAME_LENGTH = 200;
const MAX_INDEX = 1000000;
const MAX_HEADERS_PER_AXIS = 10000;

/** Header re-assignments for one file, keyed by sheet name. */
export type SpreadsheetHeadersBySheet = Record<string, HeaderOverrides>;

/** The whole sidecar: one entry per library-relative spreadsheet path. */
export type SpreadsheetHeadersStore = Record<string, SpreadsheetHeadersBySheet>;

/**
 * True when an override assigns nothing and carries no dropdowns: it
 * stores no information. A record holding only dropdowns is not
 * empty — resetting the headers must never drop a sheet's dropdowns.
 */
export function isEmptyHeaderOverrides(overrides: HeaderOverrides): boolean {
  // An explicit empty set (rows: [] = no header rows, do not
  // auto-detect) is information and is never empty.
  return (
    overrides.row === undefined &&
    overrides.column === undefined &&
    overrides.rows === undefined &&
    overrides.columns === undefined &&
    (!overrides.dropdowns || Object.keys(overrides.dropdowns).length === 0)
  );
}

function cleanIndex(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_INDEX) return undefined;
  return value;
}

/**
 * One header set from the sidecar: an array of indexes, cleaned,
 * de-duplicated, and sorted. An array that cleans to nothing stays
 * an explicit empty set (explicit none), exactly as written; a
 * non-array is not a set at all and is dropped.
 */
function cleanIndexSet(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cleaned = new Set<number>();
  for (const entry of value) {
    const index = cleanIndex(entry);
    if (index !== undefined) cleaned.add(index);
    if (cleaned.size >= MAX_HEADERS_PER_AXIS) break;
  }
  return [...cleaned].sort((a, b) => a - b);
}

/**
 * Validate and normalize an unknown value into one sheet's overrides,
 * or null when it is not an overrides object at all. Unknown keys
 * are dropped; an out-of-range index is dropped with them, and a
 * sheet whose overrides come back empty is dropped by the caller.
 */
export function normalizeHeaderOverrides(value: unknown): HeaderOverrides | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const overrides: HeaderOverrides = {};
  if (record.row !== undefined) {
    const row = cleanIndex(record.row);
    if (row !== undefined) overrides.row = row;
  }
  if (record.column !== undefined) {
    const column = cleanIndex(record.column);
    if (column !== undefined) overrides.column = column;
  }
  const rows = cleanIndexSet(record.rows);
  if (rows !== undefined) overrides.rows = rows;
  const columns = cleanIndexSet(record.columns);
  if (columns !== undefined) overrides.columns = columns;
  if (record.dropdowns !== undefined) {
    const dropdowns = normalizeSpreadsheetDropdowns(record.dropdowns);
    if (dropdowns !== undefined) overrides.dropdowns = dropdowns;
  }
  // Read migration + dual-write: a legacy single header becomes its
  // set, and each set's first entry is written back as the legacy
  // field so an older build still sees the first table's headers.
  return canonicalHeaderOverrides(overrides);
}

function cleanSheetName(value: string): string | null {
  const cleaned = value.trim();
  return cleaned.length > 0 && cleaned.length <= MAX_SHEET_NAME_LENGTH ? cleaned : null;
}

/**
 * Validate and normalize an unknown value into one file's per-sheet
 * overrides, or null when it is not an object at all. Invalid sheet
 * entries are dropped, never the whole file: one bad entry must not
 * lose every other sheet's assignment.
 */
export function normalizeSpreadsheetHeadersBySheet(value: unknown): SpreadsheetHeadersBySheet | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const entries = Object.entries(record);
  if (entries.length > MAX_SHEETS_PER_FILE) return null;
  const bySheet: SpreadsheetHeadersBySheet = {};
  for (const [name, overrides] of entries) {
    const cleanedName = cleanSheetName(name);
    if (cleanedName === null) continue;
    const normalized = normalizeHeaderOverrides(overrides);
    if (normalized === null || isEmptyHeaderOverrides(normalized)) continue;
    bySheet[cleanedName] = normalized;
  }
  return bySheet;
}

/**
 * Validate and normalize an unknown value into the whole sidecar.
 * A value that is not an object — a corrupt or hand-edited file —
 * normalizes to an empty store, so the file still opens with its
 * automatic headers instead of failing the load.
 */
export function normalizeSpreadsheetHeaders(value: unknown): SpreadsheetHeadersStore {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const entries = Object.entries(record);
  if (entries.length > MAX_FILES) return {};
  const store: SpreadsheetHeadersStore = {};
  for (const [path, bySheet] of entries) {
    if (typeof path !== 'string' || path.trim() === '') continue;
    const normalized = normalizeSpreadsheetHeadersBySheet(bySheet);
    if (normalized === null || Object.keys(normalized).length === 0) continue;
    store[path] = normalized;
  }
  return store;
}

/** True when a file's per-sheet map holds nothing worth storing. */
export function isEmptySpreadsheetHeadersBySheet(bySheet: SpreadsheetHeadersBySheet): boolean {
  return Object.keys(bySheet).length === 0;
}

/**
 * The sheet key a Cognitive Tools grid file stores its header
 * assignment under in this same sidecar: the file's base name without
 * its grid extension. For a `.csv` grid that is exactly the sheet name
 * the spreadsheet reader gives the same file, so a header assignment
 * made in the Cognitive Tools grid is the one the spreadsheet view
 * shows for that CSV, and the other way round. A `.grid.md` grid has
 * no spreadsheet sheet, so its base name is simply its own key.
 */
export function gridHeaderSheetName(relativePath: string): string {
  const base = relativePath.split(/[\\/]/).at(-1) ?? '';
  const name = base.replace(/\.grid\.md$/i, '').replace(/\.(csv|md)$/i, '');
  return name.trim() === '' ? 'Sheet' : name;
}

/**
 * The sidecar with the source entry's assignments duplicated onto
 * the destination, for a file copy: a duplicated spreadsheet keeps
 * its header assignments and dropdowns instead of silently losing
 * them. Copying a folder duplicates every entry under it. The copy
 * is deep, so later edits to one file's assignments never leak into
 * the other's. A `.csv` or `.grid.md` file's single sheet is keyed
 * by the file's base name, so a renamed copy's entry is re-keyed to
 * the new name; other formats key by the sheet names inside the
 * file, which a copy does not change. Returns null when the source
 * has no entry, so the caller can skip the sidecar write.
 */
export function copySpreadsheetHeadersStore(
  store: SpreadsheetHeadersStore,
  sourceRelative: string,
  destinationRelative: string,
): SpreadsheetHeadersStore | null {
  const next: SpreadsheetHeadersStore = { ...store };
  let copied = false;
  for (const [path, bySheet] of Object.entries(store)) {
    if (path !== sourceRelative && !path.startsWith(`${sourceRelative}/`)) continue;
    const destinationPath = destinationRelative + path.slice(sourceRelative.length);
    const duplicate = JSON.parse(JSON.stringify(bySheet)) as SpreadsheetHeadersBySheet;
    if (/\.(csv|grid\.md)$/i.test(path)) {
      const sourceSheet = gridHeaderSheetName(path);
      const destinationSheet = gridHeaderSheetName(destinationPath);
      if (sourceSheet !== destinationSheet && duplicate[sourceSheet]) {
        duplicate[destinationSheet] = duplicate[sourceSheet];
        delete duplicate[sourceSheet];
      }
    }
    next[destinationPath] = duplicate;
    copied = true;
  }
  return copied ? next : null;
}
