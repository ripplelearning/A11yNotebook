// Shared spreadsheet model: workbooks read from XLSX, ODS, CSV, and XLS,
// edited in the attachment preview, and saved back to the same file.
// The model carries just enough of the original file (per-cell style
// indexes, merged ranges, column widths) for the writers to save back
// without dropping the spreadsheet's structure.
import type { SpreadsheetDropdowns } from './spreadsheet-dropdowns';

export interface SpreadsheetCell {
  /** Display text: the formula's cached value, the formatted number or date, or the raw text. */
  text: string;
  /** Raw numeric or boolean value when the cell holds one. */
  value?: number | boolean;
  /** Formula text without the leading '=', when the cell holds a formula. */
  formula?: string;
  /** Original cell style index, preserved on save. */
  styleIndex?: number;
  /** Original ODS cell style name, preserved on save. */
  styleName?: string;
  /**
   * ODS content-validation name for validation this app does not model
   * as a dropdown (a whole-number rule, say), preserved on save so
   * saving never silently destroys it. Modeled dropdowns do not use
   * this: they ride in the sheet's dropdowns and are re-emitted from
   * there.
   */
  validationName?: string;
}

export interface SpreadsheetSheet {
  name: string;
  /** Rectangular grid; trailing empty rows and columns are trimmed on read. */
  rows: SpreadsheetCell[][];
  /** Merged ranges as A1 references, e.g. 'A1:B2'. */
  mergedCells: string[];
  columnWidths: Array<{ index: number; width: number }>;
  /**
   * The sheet's cell dropdowns, keyed by "row:column". The parsers
   * fill this from the file's native list validation; the view fills
   * it from its working definitions when saving, and the writers emit
   * it back as native validation (XLSX/ODS) so the lists work in
   * other spreadsheet programs. CSV ignores it (sidecar only).
   */
  dropdowns?: SpreadsheetDropdowns;
  /**
   * Raw XML for native validation this app does not model as a
   * dropdown — XLSX `<dataValidation>` elements, ODS
   * `<table:content-validation>` definitions — captured on read and
   * re-emitted verbatim on save, so saving a file never destroys
   * validation the app does not understand. The references inside are
   * not adjusted when rows or columns move; that is the honest limit
   * of preserving what is not modeled.
   */
  preservedValidations?: string[];
}

export type SpreadsheetSourceFormat = 'xlsx' | 'ods' | 'csv' | 'xls';

/**
 * The file extension for a spreadsheet note created in the app. The
 * file's bytes are still a minimal .xlsx package — only the name is
 * generic — so the app reads it through the xlsx parser and writer,
 * and an existing .xlsx spreadsheet keeps opening unchanged.
 */
export const SPREADSHEET_NOTE_EXTENSION = '.a11ysheet';

/**
 * The size caps every spreadsheet surface shares: the parsers enforce
 * them on read, the save validation enforces them on write, and the
 * grid enforces them when Tab or Enter grows the sheet.
 */
export const SPREADSHEET_MAX_ROWS = 10_000;
export const SPREADSHEET_MAX_COLUMNS = 256;
export const SPREADSHEET_MAX_CELLS = 500_000;

/** True for any path the spreadsheet view opens: xlsx, ods, csv, xls, or a native .a11ysheet note. */
export function isSpreadsheetPath(value: string): boolean {
  return /\.(?:xlsx|ods|csv|xls|a11ysheet)$/i.test(value);
}

export interface SpreadsheetWorkbook {
  sourceFormat: SpreadsheetSourceFormat;
  sheets: SpreadsheetSheet[];
  unsupportedFeatures: string[];
  truncated: boolean;
  truncationReason?: string;
  /**
   * True when the file itself carries native dropdown storage (the
   * hidden lists sheet/table the writers emit once a file has held
   * dropdowns). The file is then authoritative for which dropdowns
   * exist — one removed in another program must not return from the
   * sidecar — and the writers keep the marker even when the last
   * dropdown is removed, so that removal also sticks. See
   * mergeDropdownDefinitions in spreadsheet-dropdowns.ts.
   */
  dropdownsInFile?: boolean;
}

export function emptyCell(): SpreadsheetCell {
  return { text: '' };
}

/**
 * A brand-new spreadsheet: one blank sheet, no rows, ready to open in
 * the spreadsheet view. The fresh-package writer turns this into a
 * minimal .xlsx file.
 */
export function blankSpreadsheetWorkbook(): SpreadsheetWorkbook {
  return {
    sourceFormat: 'xlsx',
    sheets: [{ name: 'Sheet1', rows: [], mergedCells: [], columnWidths: [] }],
    unsupportedFeatures: [],
    truncated: false,
  };
}

/** 0-based column index to spreadsheet letters: 0 -> A, 25 -> Z, 26 -> AA. */
export function columnLabel(index: number): string {
  let label = '';
  let value = index;
  do {
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return label;
}

/** Spreadsheet letters to a 0-based column index: A -> 0, Z -> 25, AA -> 26. */
export function columnIndex(label: string): number {
  let index = 0;
  for (const character of label.toUpperCase()) {
    index = index * 26 + (character.charCodeAt(0) - 64);
  }
  return index - 1;
}

/** Split an A1 cell reference such as 'B2' into a 0-based column and row. */
export function parseCellReference(reference: string): { column: number; row: number } | undefined {
  const match = /^([A-Za-z]+)(\d+)$/.exec(reference);
  if (!match) return undefined;
  return { column: columnIndex(match[1]), row: Number(match[2]) - 1 };
}

/** Excel serial date (1 = 1900-01-01) to a UTC date. Serial 60 is Excel's nonexistent 1900-02-29; it renders as 1900-02-28. */
export function serialToDate(serial: number): Date {
  return new Date(Math.round((serial - 25569) * 86400 * 1000));
}

/**
 * Display a serial date as the user sees it: MM/DD/YYYY, with a
 * HH:MM time when the serial carries one. The file writers keep their
 * own ISO form (formatSerialDateIso) because the file formats require
 * it; this is only the text shown in the app.
 */
export function formatSerialDate(serial: number): string {
  const date = serialToDate(serial);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hasTime = Math.abs(serial - Math.floor(serial)) > 0.0000001;
  if (!hasTime) return `${month}/${day}/${year}`;
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${month}/${day}/${year} ${hours}:${minutes}`;
}

/** The ISO form of a serial date, for file writers (ODS date-value). */
export function formatSerialDateIso(serial: number): string {
  const date = serialToDate(serial);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hasTime = Math.abs(serial - Math.floor(serial)) > 0.0000001;
  if (!hasTime) return `${year}-${month}-${day}`;
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}`;
}

function dateTextToSerial(text: string): number | undefined {
  const trimmed = text.trim();
  // Accept the MM/DD/YYYY the user types as well as the YYYY-MM-DD
  // the files store; both may carry an optional HH:MM time.
  const display = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{2}):(\d{2}))?$/.exec(trimmed);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/.exec(trimmed);
  const match = display ?? iso;
  if (!match) return undefined;
  const year = Number(display ? match[3] : match[1]);
  const month = Number(display ? match[1] : match[2]);
  const day = Number(display ? match[2] : match[3]);
  const hour = Number(match[4] ?? 0);
  const minute = Number(match[5] ?? 0);
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59) return undefined;
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
  // Date.UTC silently rolls impossible dates over (February 30 becomes
  // March 2); only accept it when the parts round-trip.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  const serial = date.getTime() / 86400000 + 25569;
  return Number.isFinite(serial) && serial >= 0 ? serial : undefined;
}

/**
 * Apply a typed edit to a cell. Editing replaces any formula with the
 * typed value. Numbers and TRUE/FALSE become typed values; a
 * MM/DD/YYYY (or YYYY-MM-DD) date typed into a cell that already held
 * a date keeps the cell a date (serial value plus its style) instead
 * of becoming text.
 */
export function applyCellEdit(cell: SpreadsheetCell, text: string): SpreadsheetCell {
  const trimmed = text.trim();
  const next: SpreadsheetCell = { text };
  if (cell.styleIndex !== undefined) next.styleIndex = cell.styleIndex;
  if (cell.styleName !== undefined) next.styleName = cell.styleName;
  if (trimmed === '') return next;
  if (/^(TRUE|FALSE)$/i.test(trimmed)) {
    next.value = trimmed.toUpperCase() === 'TRUE';
    next.text = next.value ? 'TRUE' : 'FALSE';
    return next;
  }
  const numeric = Number(trimmed);
  if (trimmed !== '' && !Number.isNaN(numeric)) {
    next.value = numeric;
    return next;
  }
  if (typeof cell.value === 'number' && cell.text !== String(cell.value)) {
    const serial = dateTextToSerial(trimmed);
    if (serial !== undefined) {
      next.value = serial;
      next.text = formatSerialDate(serial);
      return next;
    }
  }
  return next;
}
