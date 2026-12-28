// Cell dropdowns for spreadsheets: a cell can carry a fixed list of
// options the user picks from (Alt+Down Arrow in the grid), instead of
// typing a free value, plus a Default Value label shown and spoken
// while no option has been chosen.
//
// Where a definition lives depends on the format. XLSX, .a11ysheet,
// and ODS files carry the option list natively (data validation), so
// the list also works in Excel, Google Sheets, and LibreOffice; the
// writers emit a hidden lists sheet/table as a marker once a file has
// held dropdowns, which is how the reader knows the file — not the
// sidecar — is authoritative for which dropdowns exist (a dropdown
// removed in another program must not come back from a stale
// sidecar). CSV has no validation at all and .xls is read-only until
// it is saved as .xlsx, so for those the
// `.a11ynotebook/spreadsheet-headers.json` sidecar is the store. The
// sidecar also keeps every definition for every format, because the
// Default Value has no native equivalent: externally the cell is
// simply blank until a value is chosen, and the label is restored
// from the sidecar when the file reopens here.
//
// A sheet's dropdowns are a map from "row:column" (0-based) to the
// definition for that cell. Pure functions only, so the view, the
// sidecar validation, the file parsers/writers, and the tests share
// one definition of how dropdowns move when rows or columns are
// inserted or deleted, and how a copied dropdown pastes.

/** One cell's dropdown: the options, and the label shown before a choice. */
export interface DropdownDefinition {
  options: string[];
  /**
   * Display-only label shown and spoken while the cell holds no
   * chosen value ("Select", "Status", …). Never stored as cell text,
   * so copy, external programs, and validation see the real (empty)
   * value. A blank entry in the dialog becomes "Select".
   */
  defaultValue: string;
}

/** One sheet's dropdown definitions, keyed by "row:column" (0-based). */
export type SpreadsheetDropdowns = Record<string, DropdownDefinition>;

export const MAX_DROPDOWNS_PER_SHEET = 10000;
export const MAX_DROPDOWN_OPTIONS = 200;
export const MAX_DROPDOWN_OPTION_LENGTH = 500;
export const MAX_DROPDOWN_DEFAULT_LENGTH = 500;
/** The Default Value a blank dialog field (or a legacy list) gets. */
export const DEFAULT_DROPDOWN_VALUE = 'Select';
/**
 * The hidden sheet/table the XLSX and ODS writers keep option lists
 * that do not fit inline in, and whose presence marks the file as
 * carrying native dropdown storage. It is never shown as a user
 * sheet. A visible user sheet with this name is left alone: the
 * writers then use a suffixed name and the marker defined name
 * (XLSX) points at it.
 */
export const DROPDOWN_LISTS_SHEET_NAME = '_A11yNotebookDropdownLists';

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

/** Clean a Default Value: trimmed, capped, and blank becomes "Select". */
export function normalizeDropdownDefaultValue(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_DROPDOWN_VALUE;
  const trimmed = value.trim().slice(0, MAX_DROPDOWN_DEFAULT_LENGTH);
  return trimmed === '' ? DEFAULT_DROPDOWN_VALUE : trimmed;
}

/**
 * Validate an unknown value into one dropdown definition, or
 * undefined when it holds no usable option. The legacy stored shape
 * — a bare option array, from before Default Value existed —
 * migrates to a definition whose default is "Select".
 */
export function normalizeDropdownDefinition(value: unknown): DropdownDefinition | undefined {
  if (Array.isArray(value)) {
    const options = normalizeDropdownOptions(value);
    return options.length > 0 ? { options, defaultValue: DEFAULT_DROPDOWN_VALUE } : undefined;
  }
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const options = normalizeDropdownOptions(record.options);
  if (options.length === 0) return undefined;
  return { options, defaultValue: normalizeDropdownDefaultValue(record.defaultValue) };
}

export function cloneDropdownDefinition(definition: DropdownDefinition): DropdownDefinition {
  return { options: [...definition.options], defaultValue: definition.defaultValue };
}

export function cloneSpreadsheetDropdowns(
  dropdowns: SpreadsheetDropdowns | undefined,
): SpreadsheetDropdowns | undefined {
  if (!dropdowns) return undefined;
  const next: SpreadsheetDropdowns = {};
  for (const [key, definition] of Object.entries(dropdowns)) next[key] = cloneDropdownDefinition(definition);
  return Object.keys(next).length > 0 ? next : undefined;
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
  for (const [key, definition] of entries) {
    if (!parseDropdownKey(key)) continue;
    const cleaned = normalizeDropdownDefinition(definition);
    if (!cleaned) continue;
    dropdowns[key] = cleaned;
  }
  return Object.keys(dropdowns).length > 0 ? dropdowns : undefined;
}

export function dropdownAt(
  dropdowns: SpreadsheetDropdowns | undefined,
  row: number,
  column: number,
): DropdownDefinition | undefined {
  return dropdowns?.[dropdownKey(row, column)];
}

export function dropdownOptionsAt(
  dropdowns: SpreadsheetDropdowns | undefined,
  row: number,
  column: number,
): string[] | undefined {
  return dropdownAt(dropdowns, row, column)?.options;
}

/** Set (or, with no definition, remove) one cell's dropdown. Returns a new map, or undefined when empty. */
export function withDropdown(
  dropdowns: SpreadsheetDropdowns | undefined,
  row: number,
  column: number,
  definition: DropdownDefinition | undefined,
): SpreadsheetDropdowns | undefined {
  const next: SpreadsheetDropdowns = { ...dropdowns };
  const cleaned = definition ? normalizeDropdownDefinition(definition) : undefined;
  if (!cleaned) delete next[dropdownKey(row, column)];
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
  for (const [key, definition] of Object.entries(dropdowns)) {
    const position = parseDropdownKey(key);
    if (!position) continue;
    const row = axis === 'row' && position.row >= index ? position.row + 1 : position.row;
    const column = axis === 'column' && position.column >= index ? position.column + 1 : position.column;
    next[dropdownKey(row, column)] = definition;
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
  for (const [key, definition] of Object.entries(dropdowns)) {
    const position = parseDropdownKey(key);
    if (!position) continue;
    if (axis === 'row' && position.row === index) continue;
    if (axis === 'column' && position.column === index) continue;
    const row = axis === 'row' && position.row > index ? position.row - 1 : position.row;
    const column = axis === 'column' && position.column > index ? position.column - 1 : position.column;
    next[dropdownKey(row, column)] = definition;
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

/**
 * The dropdowns in force when a sheet opens, from the file's native
 * validation and the sidecar.
 *
 * Once a file carries native dropdown storage (the hidden lists
 * sheet/table the writers emit — `nativeManaged`), the file is
 * authoritative for which dropdowns exist and what their options
 * are: a dropdown removed or edited in Excel or Google Sheets stays
 * removed or edited, and the sidecar only supplies the Default Value
 * label (which has no native form) for a cell that still has a
 * dropdown. Before that marker exists the sidecar may hold dropdowns
 * an older version stored there alone, so sidecar-only cells are
 * kept (they migrate into the file on the next save) while a native
 * list on the same cell wins for the options. CSV and .xls have no
 * native lists at all, so the sidecar simply stands.
 */
export function mergeDropdownDefinitions(
  nativeInput: SpreadsheetDropdowns | undefined,
  sidecarInput: SpreadsheetDropdowns | undefined,
  nativeManaged: boolean,
): SpreadsheetDropdowns | undefined {
  // Normalize both sides first: a sidecar written before Default
  // Value existed holds bare option arrays, and they migrate here
  // even if the store that read them did not normalize.
  const native = normalizeSpreadsheetDropdowns(nativeInput);
  const sidecar = normalizeSpreadsheetDropdowns(sidecarInput);
  const merged: SpreadsheetDropdowns = {};
  if (!nativeManaged && sidecar) {
    for (const [key, definition] of Object.entries(sidecar)) merged[key] = cloneDropdownDefinition(definition);
  }
  if (native) {
    for (const [key, definition] of Object.entries(native)) {
      const stored = sidecar?.[key];
      merged[key] = {
        options: [...definition.options],
        defaultValue: stored ? stored.defaultValue : definition.defaultValue,
      };
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}
