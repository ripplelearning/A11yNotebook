// Cell dropdowns for spreadsheets: a cell can carry a fixed list of
// options the user picks from (Alt+Down Arrow in the grid), instead of
// typing a free value. Definitions persist in the same
// `.a11ynotebook/spreadsheet-headers.json` sidecar as the header
// re-assignments, keyed by library-relative file path and then sheet
// name, so a dropdown survives closing and reopening for every format
// the spreadsheet view opens (xlsx, ods, csv, xls, .a11ysheet). The
// native formats have their own validation features, but the app's
// writers are custom and CSV has none at all; the sidecar is the one
// store that behaves identically for all of them. The trade-off: a
// dropdown is visible only inside this app — opening the file in
// another spreadsheet program shows the chosen value, not the list.
//
// A sheet's dropdowns are a map from "row:column" (0-based) to the
// option list for that cell. Pure functions only, so the view, the
// sidecar validation, and the tests share one definition of how
// dropdowns move when rows or columns are inserted or deleted, and
// how a copied dropdown pastes.

/** One sheet's dropdown definitions, keyed by "row:column" (0-based). */
export type SpreadsheetDropdowns = Record<string, string[]>;

export const MAX_DROPDOWNS_PER_SHEET = 10000;
export const MAX_DROPDOWN_OPTIONS = 200;
export const MAX_DROPDOWN_OPTION_LENGTH = 500;

export function dropdownKey(row: number, column: number): string {
  return `${row}:${column}`;
}

export function parseDropdownKey(key: string): { row: number; column: number } | null {
  const match = /^(\d+):(\d+)$/.exec(key);
  if (!match) return null;
  const row = Number(match[1]);
  const column = Number(match[2]);
  if (!Number.isSafeInteger(row) || !Number.isSafeInteger(column)) return null;
  return { row, column };
}

/**
 * Clean an option list as typed in the dialog: trim each option, drop
 * blanks, drop duplicates (first spelling wins, compared
 * case-insensitively so "Yes" and "yes" are one choice), cap the
 * count and each option's length.
 */
export function normalizeDropdownOptions(options: unknown): string[] {
  if (!Array.isArray(options)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const option of options) {
    if (typeof option !== 'string') continue;
    const trimmed = option.trim().slice(0, MAX_DROPDOWN_OPTION_LENGTH);
    if (trimmed === '') continue;
    const folded = trimmed.toLowerCase();
    if (seen.has(folded)) continue;
    seen.add(folded);
    cleaned.push(trimmed);
    if (cleaned.length >= MAX_DROPDOWN_OPTIONS) break;
  }
  return cleaned;
}

/**
 * Validate an unknown value into a sheet's dropdown map, or undefined
 * when it holds no usable dropdown. One bad entry never loses the
 * rest: invalid keys and empty option lists are dropped entry by
 * entry, matching how the header sidecar normalizes.
 */
export function normalizeSpreadsheetDropdowns(value: unknown): SpreadsheetDropdowns | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_DROPDOWNS_PER_SHEET) return undefined;
  const dropdowns: SpreadsheetDropdowns = {};
  for (const [key, options] of entries) {
    if (!parseDropdownKey(key)) continue;
    const cleaned = normalizeDropdownOptions(options);
    if (cleaned.length === 0) continue;
    dropdowns[key] = cleaned;
  }
  return Object.keys(dropdowns).length > 0 ? dropdowns : undefined;
}

export function dropdownOptionsAt(
  dropdowns: SpreadsheetDropdowns | undefined,
  row: number,
  column: number,
): string[] | undefined {
  return dropdowns?.[dropdownKey(row, column)];
}

/** Set (or, with no options, remove) one cell's dropdown. Returns a new map, or undefined when empty. */
export function withDropdown(
  dropdowns: SpreadsheetDropdowns | undefined,
  row: number,
  column: number,
  options: string[] | undefined,
): SpreadsheetDropdowns | undefined {
  const next: SpreadsheetDropdowns = { ...dropdowns };
  const cleaned = options ? normalizeDropdownOptions(options) : [];
  if (cleaned.length === 0) delete next[dropdownKey(row, column)];
  else next[dropdownKey(row, column)] = cleaned;
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * Move dropdowns for an inserted row or column: a dropdown at or past
 * the insertion point shifts with the cell content it belongs to.
 */
export function shiftDropdownsForInsert(
  dropdowns: SpreadsheetDropdowns | undefined,
  axis: 'row' | 'column',
  index: number,
): SpreadsheetDropdowns | undefined {
  if (!dropdowns) return undefined;
  const next: SpreadsheetDropdowns = {};
  for (const [key, options] of Object.entries(dropdowns)) {
    const position = parseDropdownKey(key);
    if (!position) continue;
    const row = axis === 'row' && position.row >= index ? position.row + 1 : position.row;
    const column = axis === 'column' && position.column >= index ? position.column + 1 : position.column;
    next[dropdownKey(row, column)] = options;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * Move dropdowns for a deleted row or column: dropdowns on the deleted
 * line go with it, dropdowns past it shift back with their cells.
 */
export function shiftDropdownsForDelete(
  dropdowns: SpreadsheetDropdowns | undefined,
  axis: 'row' | 'column',
  index: number,
): SpreadsheetDropdowns | undefined {
  if (!dropdowns) return undefined;
  const next: SpreadsheetDropdowns = {};
  for (const [key, options] of Object.entries(dropdowns)) {
    const position = parseDropdownKey(key);
    if (!position) continue;
    if (axis === 'row' && position.row === index) continue;
    if (axis === 'column' && position.column === index) continue;
    const row = axis === 'row' && position.row > index ? position.row - 1 : position.row;
    const column = axis === 'column' && position.column > index ? position.column - 1 : position.column;
    next[dropdownKey(row, column)] = options;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * The options a filter string leaves visible in the open list: options
 * starting with the typed characters, case-insensitively. An empty
 * filter shows everything.
 */
export function filterDropdownOptions(options: string[], filter: string): string[] {
  if (filter === '') return options;
  const folded = filter.toLowerCase();
  return options.filter((option) => option.toLowerCase().startsWith(folded));
}
