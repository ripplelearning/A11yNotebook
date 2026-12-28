import { XMLSerializer, type Element as XmlElement } from '@xmldom/xmldom';
import { childElements, descendants, elementText, parseXml } from './office-xml';
import { readZipEntries, type ZipEntry } from './zip-archive';
import {
  columnIndex,
  emptyCell,
  parseCellReference,
  type SpreadsheetCell,
  type SpreadsheetSheet,
  type SpreadsheetWorkbook,
} from '../../src/shared/spreadsheet';
import {
  DEFAULT_DROPDOWN_VALUE,
  DROPDOWN_LISTS_SHEET_NAME,
  dropdownKey,
  normalizeDropdownOptions,
  type SpreadsheetDropdowns,
} from '../../src/shared/spreadsheet-dropdowns';

const LABEL = 'XLSX';
const RELS_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WORKSHEET_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet';
const MAX_SHEETS = 100;
const MAX_ROWS = 10_000;
const MAX_COLUMNS = 256;
const MAX_CELLS = 500_000;
// Built-in Excel number-format ids that render as dates or times.
const DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function invalid(message: string): never {
  throw new Error(message);
}

function attr(element: XmlElement, name: string): string {
  return element.getAttribute(name) || '';
}

function relId(element: XmlElement): string {
  return element.getAttributeNS(RELS_NS, 'id') || element.getAttribute('r:id') || '';
}

/** Excel serial date (1 = 1900-01-01) to a UTC date. Serial 60 is Excel's nonexistent 1900-02-29; it renders as 1900-02-28. */
function serialToDate(serial: number): Date {
  return new Date(Math.round((serial - 25569) * 86400 * 1000));
}

function formatSerialDate(serial: number): string {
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

function isDateFormat(formatCode: string | undefined, formatId: number): boolean {
  if (DATE_FORMAT_IDS.has(formatId)) return true;
  if (!formatCode) return false;
  // Strip quoted literals and bracket sections such as [$-409] or [Red].
  const code = formatCode.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');
  return /[ymdhs]/i.test(code);
}

interface XlsxStyles {
  /** numFmtId per cellXfs index. */
  formatIds: number[];
  /** Custom format codes by numFmtId. */
  customFormats: Map<number, string>;
}

function parseStyles(entries: Map<string, ZipEntry>): XlsxStyles {
  const styles: XlsxStyles = { formatIds: [], customFormats: new Map() };
  const document = parseXml(entries, 'xl/styles.xml', LABEL, false);
  if (!document || !document.documentElement) return styles;
  for (const numFmt of descendants(document.documentElement, 'numFmt', LABEL)) {
    const id = Number(numFmt.getAttribute('numFmtId'));
    const code = numFmt.getAttribute('formatCode');
    if (Number.isInteger(id) && code) styles.customFormats.set(id, code);
  }
  const cellXfs = descendants(document.documentElement, 'cellXfs', LABEL, 10)[0];
  if (!cellXfs) return styles;
  for (const xf of childElements(cellXfs, 'xf')) {
    const numFmtId = Number(xf.getAttribute('numFmtId'));
    styles.formatIds.push(Number.isInteger(numFmtId) ? numFmtId : 0);
  }
  return styles;
}

function parseSharedStrings(entries: Map<string, ZipEntry>): string[] {
  const document = parseXml(entries, 'xl/sharedStrings.xml', LABEL, false);
  if (!document || !document.documentElement) return [];
  const strings: string[] = [];
  for (const si of childElements(document.documentElement, 'si')) {
    let text = '';
    for (const t of descendants(si, 't', LABEL)) text += t.textContent || '';
    strings.push(text);
  }
  return strings;
}

function parseCell(
  cell: XmlElement,
  sharedStrings: string[],
  styles: XlsxStyles,
): { column: number; value: SpreadsheetCell } | undefined {
  const reference = attr(cell, 'r');
  const parsed = reference ? parseCellReference(reference) : undefined;
  const column = parsed ? parsed.column : -1;
  const type = attr(cell, 't');
  const styleAttr = attr(cell, 's');
  const styleIndex = styleAttr ? Number(styleAttr) : undefined;
  const formulaElement = childElements(cell, 'f')[0];
  const formula = formulaElement ? elementText(formulaElement) : undefined;
  const valueElement = childElements(cell, 'v')[0];
  const rawValue = valueElement ? elementText(valueElement) : '';

  const result: SpreadsheetCell = { text: '' };
  if (formula !== undefined && formula !== '') result.formula = formula;
  if (styleIndex !== undefined && Number.isInteger(styleIndex)) result.styleIndex = styleIndex;

  if (type === 'inlineStr') {
    const isElement = childElements(cell, 'is')[0];
    let text = '';
    if (isElement) for (const t of descendants(isElement, 't', LABEL)) text += t.textContent || '';
    result.text = text;
  } else if (type === 's') {
    const index = Number(rawValue);
    result.text = Number.isInteger(index) && index >= 0 && index < sharedStrings.length ? sharedStrings[index] : '';
  } else if (type === 'str') {
    result.text = rawValue;
  } else if (type === 'b') {
    const booleanValue = rawValue === '1' || rawValue.toLowerCase() === 'true';
    result.value = booleanValue;
    result.text = booleanValue ? 'TRUE' : 'FALSE';
  } else if (type === 'e') {
    result.text = rawValue;
  } else {
    if (rawValue === '') return column >= 0 ? { column, value: result } : undefined;
    const numeric = Number(rawValue);
    if (Number.isNaN(numeric)) {
      result.text = rawValue;
    } else {
      result.value = numeric;
      const formatId = result.styleIndex !== undefined ? (styles.formatIds[result.styleIndex] ?? 0) : 0;
      const formatCode = styles.customFormats.get(formatId);
      result.text = numeric >= 0 && isDateFormat(formatCode, formatId) ? formatSerialDate(numeric) : String(numeric);
    }
  }
  return column >= 0 ? { column, value: result } : undefined;
}

function parseSheet(
  entries: Map<string, ZipEntry>,
  partPath: string,
  name: string,
  sharedStrings: string[],
  styles: XlsxStyles,
  state: { cells: number; truncated: boolean; truncationReason?: string },
): SpreadsheetSheet {
  const sheet: SpreadsheetSheet = { name, rows: [], mergedCells: [], columnWidths: [] };
  const document = parseXml(entries, partPath, LABEL);
  if (!document || !document.documentElement) invalid(`The ${LABEL} part ${partPath} is missing.`);
  const root = document.documentElement;

  const cols = descendants(root, 'cols', LABEL, 10)[0];
  if (cols) {
    for (const col of childElements(cols, 'col')) {
      const min = Number(col.getAttribute('min'));
      const width = Number(col.getAttribute('width'));
      if (Number.isInteger(min) && min >= 1 && Number.isFinite(width)) {
        sheet.columnWidths.push({ index: min - 1, width });
      }
    }
  }

  const mergeCells = descendants(root, 'mergeCells', LABEL, 10)[0];
  if (mergeCells) {
    for (const merge of childElements(mergeCells, 'mergeCell')) {
      const ref = merge.getAttribute('ref');
      if (ref) sheet.mergedCells.push(ref);
    }
  }

  const sheetData = descendants(root, 'sheetData', LABEL, 10)[0];
  if (!sheetData) return sheet;
  const rows: SpreadsheetCell[][] = [];
  let expectedRow = 0;
  for (const rowElement of childElements(sheetData, 'row')) {
    const rowAttr = rowElement.getAttribute('r');
    const rowIndex = rowAttr ? Number(rowAttr) - 1 : expectedRow;
    if (!Number.isInteger(rowIndex) || rowIndex < 0) continue;
    if (rowIndex >= MAX_ROWS) {
      state.truncated = true;
      state.truncationReason = `The spreadsheet was truncated at ${MAX_ROWS.toLocaleString()} rows.`;
      break;
    }
    while (rows.length < rowIndex) rows.push([]);
    const row: SpreadsheetCell[] = [];
    for (const cellElement of childElements(rowElement, 'c')) {
      const parsed = parseCell(cellElement, sharedStrings, styles);
      if (!parsed) continue;
      const { column, value } = parsed;
      if (column < 0 || column >= MAX_COLUMNS) {
        state.truncated = true;
        state.truncationReason = `The spreadsheet was truncated at ${MAX_COLUMNS} columns.`;
        continue;
      }
      while (row.length < column) row.push(emptyCell());
      row[column] = value;
      state.cells += 1;
      if (state.cells > MAX_CELLS) {
        state.truncated = true;
        state.truncationReason = `The spreadsheet was truncated at ${MAX_CELLS.toLocaleString()} cells.`;
        break;
      }
    }
    rows[rowIndex] = row;
    expectedRow = rowIndex + 1;
    if (state.truncated) break;
  }

  // Trim trailing empty rows and columns.
  let lastRow = rows.length;
  while (lastRow > 0 && rows[lastRow - 1].every((cell) => cell.text === '')) lastRow -= 1;
  let lastColumn = 0;
  for (let index = 0; index < lastRow; index += 1) {
    for (let column = 0; column < rows[index].length; column += 1) {
      if (rows[index][column].text !== '') lastColumn = Math.max(lastColumn, column + 1);
    }
  }
  sheet.rows = rows.slice(0, lastRow).map((row) => row.slice(0, lastColumn));
  return sheet;
}

/** The defined name marking a workbook as carrying native dropdown storage. */
export const DROPDOWN_MARKER_DEFINED_NAME = '_A11yNotebookDropdowns';
/** Defined names the writer gives each hidden-sheet option list. */
export const DROPDOWN_LIST_DEFINED_NAME_PREFIX = '_A11yList';
const MAX_VALIDATION_REFS = 1000;
const MAX_VALIDATION_CELLS = 10000;
const MAX_PRESERVED_VALIDATIONS = 1000;

/** Global defined names by name, from the workbook part. */
export function xlsxDefinedNames(entries: Map<string, ZipEntry>): Map<string, string> {
  const names = new Map<string, string>();
  const document = parseXml(entries, 'xl/workbook.xml', LABEL, false);
  if (!document || !document.documentElement) return names;
  for (const definedName of descendants(document.documentElement, 'definedName', LABEL, 10000)) {
    const name = definedName.getAttribute('name');
    // A sheet-local name shadows the global one on its sheet only;
    // resolving those is out of scope, so they are not modeled (the
    // validation that uses one is preserved verbatim instead).
    if (!name || definedName.getAttribute('localSheetId')) continue;
    names.set(name, elementText(definedName).trim());
  }
  return names;
}

interface RangeReference {
  sheet: string;
  startRow: number;
  startColumn: number;
  endRow: number;
  endColumn: number;
}

/**
 * Parse an A1 range reference as a validation formula writes it:
 * `B2`, `$B$2:$B$9`, `Lists!$A$1:$A$3`, `'My Sheet'!$A$1:$A$3`.
 * Null for anything else (whole columns, external workbooks,
 * functions), which the caller preserves unmodeled.
 */
function parseRangeReference(reference: string, currentSheet: string): RangeReference | null {
  let rest = reference.trim().replace(/^=/, '');
  let sheet = currentSheet;
  const quoted = /^'((?:[^']|'')+)'!(.*)$/.exec(rest);
  if (quoted) {
    sheet = quoted[1].replace(/''/g, "'");
    rest = quoted[2];
  } else {
    const bang = rest.indexOf('!');
    if (bang >= 0) {
      sheet = rest.slice(0, bang);
      if (!/^[A-Za-z0-9_.]+$/.test(sheet)) return null;
      rest = rest.slice(bang + 1);
    }
  }
  const parts = rest.split(':');
  if (parts.length > 2) return null;
  const parsePart = (part: string): { row: number; column: number } | null => {
    const match = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(part.trim());
    if (!match) return null;
    return { column: columnIndex(match[1]), row: Number(match[2]) - 1 };
  };
  const start = parsePart(parts[0]);
  const end = parts.length === 2 ? parsePart(parts[1]) : start;
  if (!start || !end || start.row < 0 || end.row < 0) return null;
  return {
    sheet,
    startRow: Math.min(start.row, end.row),
    startColumn: Math.min(start.column, end.column),
    endRow: Math.max(start.row, end.row),
    endColumn: Math.max(start.column, end.column),
  };
}

/** The sheet name a reference points at, or null when it names none. */
function sheetNameFromReference(reference: string): string | null {
  const range = parseRangeReference(reference, '');
  return range && range.sheet !== '' ? range.sheet : null;
}

/**
 * The option list a validation formula names: an inline
 * `"Open,Done"` list, a range on this sheet, the hidden lists
 * sheet, or another sheet, or a defined name for one of those.
 * Null when the formula is anything else (INDIRECT, a function, an
 * external workbook), which the caller preserves unmodeled.
 */
function optionsFromFormula(
  formula: string,
  currentSheet: string,
  rowsBySheet: Map<string, SpreadsheetCell[][]>,
  definedNames: Map<string, string>,
  depth = 0,
): string[] | null {
  const trimmed = formula.trim().replace(/^=/, '');
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    const inner = trimmed.slice(1, -1);
    const options = normalizeDropdownOptions(inner.split(',').map((option) => option.replace(/""/g, '"')));
    return options.length > 0 ? options : null;
  }
  const range = parseRangeReference(trimmed, currentSheet);
  if (range) {
    const rows = rowsBySheet.get(range.sheet);
    if (!rows) return null;
    const cells = (range.endRow - range.startRow + 1) * (range.endColumn - range.startColumn + 1);
    if (cells > MAX_VALIDATION_CELLS) return null;
    const values: string[] = [];
    for (let row = range.startRow; row <= range.endRow; row += 1) {
      for (let column = range.startColumn; column <= range.endColumn; column += 1) {
        const text = rows[row]?.[column]?.text ?? '';
        if (text.trim() !== '') values.push(text);
      }
    }
    const options = normalizeDropdownOptions(values);
    return options.length > 0 ? options : null;
  }
  if (depth < 3 && /^[A-Za-z_\\][A-Za-z0-9_.]*$/.test(trimmed)) {
    const target = definedNames.get(trimmed);
    if (target) return optionsFromFormula(target, currentSheet, rowsBySheet, definedNames, depth + 1);
  }
  return null;
}

/**
 * Expand a validation sqref ("B2 B3:B9") to cell positions, capped:
 * a whole-column or otherwise huge sqref returns null and the
 * validation is preserved unmodeled rather than modeled partially.
 */
function expandSqref(sqref: string): Array<{ row: number; column: number }> | null {
  const refs = sqref.trim().split(/\s+/).filter(Boolean);
  if (refs.length === 0 || refs.length > MAX_VALIDATION_REFS) return null;
  const positions: Array<{ row: number; column: number }> = [];
  for (const ref of refs) {
    const range = parseRangeReference(ref, '');
    if (!range || range.sheet !== '') return null;
    const cells = (range.endRow - range.startRow + 1) * (range.endColumn - range.startColumn + 1);
    if (positions.length + cells > MAX_VALIDATION_CELLS) return null;
    for (let row = range.startRow; row <= range.endRow; row += 1) {
      for (let column = range.startColumn; column <= range.endColumn; column += 1) {
        positions.push({ row, column });
      }
    }
  }
  return positions;
}

/**
 * One sheet's native data validation, split into the list
 * validations modeled as dropdowns and everything else preserved
 * verbatim for the writer to re-emit, so saving never destroys
 * validation the app does not model.
 */
function parseValidations(
  entries: Map<string, ZipEntry>,
  partPath: string,
  sheetName: string,
  rowsBySheet: Map<string, SpreadsheetCell[][]>,
  definedNames: Map<string, string>,
): { dropdowns?: SpreadsheetDropdowns; preservedValidations?: string[] } {
  const document = parseXml(entries, partPath, LABEL, false);
  if (!document || !document.documentElement) return {};
  const container = descendants(document.documentElement, 'dataValidations', LABEL, 10)[0];
  if (!container) return {};
  const dropdowns: SpreadsheetDropdowns = {};
  const preserved: string[] = [];
  const serializer = new XMLSerializer();
  for (const validation of childElements(container, 'dataValidation')) {
    const preserve = () => {
      if (preserved.length < MAX_PRESERVED_VALIDATIONS) preserved.push(serializer.serializeToString(validation));
    };
    if ((validation.getAttribute('type') || '') !== 'list') {
      preserve();
      continue;
    }
    const formula = elementText(childElements(validation, 'formula1')[0]).trim();
    const options = formula ? optionsFromFormula(formula, sheetName, rowsBySheet, definedNames) : null;
    const positions = expandSqref(validation.getAttribute('sqref') || '');
    if (!options || !positions) {
      preserve();
      continue;
    }
    for (const position of positions) {
      if (Object.keys(dropdowns).length >= MAX_VALIDATION_CELLS) break;
      dropdowns[dropdownKey(position.row, position.column)] = {
        options: [...options],
        defaultValue: DEFAULT_DROPDOWN_VALUE,
      };
    }
  }
  return {
    dropdowns: Object.keys(dropdowns).length > 0 ? dropdowns : undefined,
    preservedValidations: preserved.length > 0 ? preserved : undefined,
  };
}

export interface XlsxSheetPart {
  name: string;
  partPath: string;
  /** The sheet element's state: "hidden", "veryHidden", or undefined when visible. */
  state?: string;
  /**
   * True for the hidden sheet holding dropdown option lists (named
   * by the marker defined name, or the standard lists name in a
   * hidden state). It is storage, not a user sheet.
   */
  isDropdownLists?: boolean;
}

/** Ordered sheet names and worksheet part paths for a workbook's entries. */
export function xlsxSheetParts(entries: Map<string, ZipEntry>): XlsxSheetPart[] {
  const workbookDocument = parseXml(entries, 'xl/workbook.xml', LABEL);
  if (!workbookDocument || !workbookDocument.documentElement) invalid(`The ${LABEL} part xl/workbook.xml is missing.`);

  const relsDocument = parseXml(entries, 'xl/_rels/workbook.xml.rels', LABEL, false);
  const relTargets = new Map<string, string>();
  // Relationship ids that point at a part that is not a worksheet (chart
  // sheets, dialog sheets, macro sheets). Those sheets have no worksheet
  // data to read and must not fall through to the positional guess below,
  // where they can collide with a real worksheet's part.
  const nonWorksheetIds = new Set<string>();
  if (relsDocument && relsDocument.documentElement) {
    for (const rel of childElements(relsDocument.documentElement, 'Relationship')) {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      if (!id || !target) continue;
      if (rel.getAttribute('Type') === WORKSHEET_TYPE) {
        relTargets.set(id, target.replace(/^\//, '').replace(/^xl\//, ''));
      } else {
        nonWorksheetIds.add(id);
      }
    }
  }

  const sheetsElement = descendants(workbookDocument.documentElement, 'sheets', LABEL, 10)[0];
  const sheetElements = sheetsElement ? childElements(sheetsElement, 'sheet') : [];
  if (!sheetElements.length) invalid(`The ${LABEL} workbook contains no sheets.`);
  if (sheetElements.length > MAX_SHEETS) invalid(`The ${LABEL} workbook exceeds the ${MAX_SHEETS} sheet limit.`);

  const usedPartPaths = new Set<string>();
  // Worksheet parts present in the package, for sheets whose
  // relationship cannot be resolved (see the second pass below).
  const worksheetParts = [...entries.keys()].filter(
    (path) => path.startsWith('xl/worksheets/') && path.endsWith('.xml'),
  );
  // One slot per <sheet> element, filled in sheet order so the returned
  // parts stay in tab order. A slot stays empty for a skipped
  // non-worksheet sheet.
  const slots: Array<XlsxSheetPart | undefined> = sheetElements.map(() => undefined);
  const unresolved: Array<{ name: string; index: number; state?: string }> = [];
  // The hidden dropdown-lists sheet is identified by the marker
  // defined name when there is one (the writers use a suffixed name
  // when a visible user sheet already holds the standard name), and
  // otherwise by the standard name in a hidden state. A visible
  // sheet with the standard name is the user's own and stays.
  const markerTarget = xlsxDefinedNames(entries).get(DROPDOWN_MARKER_DEFINED_NAME);
  const listsSheetName = markerTarget ? sheetNameFromReference(markerTarget) : null;
  const describe = (name: string, partPath: string, state: string | undefined): XlsxSheetPart => ({
    name,
    partPath,
    state,
    isDropdownLists:
      name === listsSheetName || (name === DROPDOWN_LISTS_SHEET_NAME && (state === 'hidden' || state === 'veryHidden'))
        ? true
        : undefined,
  });
  sheetElements.forEach((sheetElement, index) => {
    const name = sheetElement.getAttribute('name') || 'Sheet';
    const state = sheetElement.getAttribute('state') || undefined;
    const id = relId(sheetElement);
    if (id && nonWorksheetIds.has(id)) return;
    const target = id ? relTargets.get(id) : undefined;
    if (!target) {
      unresolved.push({ name, index, state });
      return;
    }
    const partPath = `xl/${target}`;
    if (usedPartPaths.has(partPath)) invalid(`The ${LABEL} workbook lists the same worksheet twice.`);
    usedPartPaths.add(partPath);
    if (!entries.has(partPath)) invalid(`The ${LABEL} part ${partPath} is missing.`);
    slots[index] = describe(name, partPath, state);
  });

  // Resolve the sheets the relationships could not place. The old code
  // guessed xl/worksheets/sheet${index + 1}.xml inline and checked it
  // against the same set as the resolved parts, so a chart sheet whose
  // relationship was missing from workbook.xml.rels stole the next
  // worksheet's part and the real worksheet then tripped the duplicate
  // check — the workbook was fine, the guess was wrong. A guessed part
  // is only used when it exists and no other sheet claims it. Otherwise
  // the sheet takes the single worksheet part still unclaimed (Excel
  // does not renumber parts when a sheet is deleted, so the numbering
  // can be shifted), and when neither identifies a part the sheet is a
  // non-worksheet sheet the relationships failed to name — its part
  // lives outside xl/worksheets/ — so it is skipped instead of failing
  // the import.
  for (const sheet of unresolved) {
    const guessed = `xl/worksheets/sheet${sheet.index + 1}.xml`;
    if (entries.has(guessed) && !usedPartPaths.has(guessed)) {
      usedPartPaths.add(guessed);
      slots[sheet.index] = describe(sheet.name, guessed, sheet.state);
      continue;
    }
    const unclaimed = worksheetParts.filter((part) => !usedPartPaths.has(part));
    if (unclaimed.length === 1) {
      usedPartPaths.add(unclaimed[0]);
      slots[sheet.index] = describe(sheet.name, unclaimed[0], sheet.state);
      continue;
    }
    if (entries.has(guessed)) continue;
    invalid(`The ${LABEL} part ${guessed} is missing.`);
  }
  const parts = slots.filter((slot): slot is XlsxSheetPart => slot !== undefined);
  if (!parts.length) invalid(`The ${LABEL} workbook contains no worksheets.`);
  return parts;
}

export function parseXlsxWorkbook(bytes: Buffer): SpreadsheetWorkbook {
  const entries = readZipEntries(bytes, LABEL);
  const parts = xlsxSheetParts(entries);
  const sharedStrings = parseSharedStrings(entries);
  const styles = parseStyles(entries);
  const state = { cells: 0, truncated: false, truncationReason: undefined as string | undefined };
  const workbook: SpreadsheetWorkbook = {
    sourceFormat: 'xlsx',
    sheets: [],
    unsupportedFeatures: [],
    truncated: false,
  };
  const userParts = parts.filter((part) => !part.isDropdownLists);
  if (!userParts.length) invalid(`The ${LABEL} workbook contains no worksheets.`);
  // Every sheet's rows, the hidden lists sheet included, so a
  // validation range can resolve against any of them. The lists
  // sheet parses under its own truncation state: its option cells
  // must not eat the user sheets' cell budget.
  const rowsBySheet = new Map<string, SpreadsheetCell[][]>();
  const parsedByPart = new Map<string, SpreadsheetSheet>();
  for (const part of parts) {
    if (part.isDropdownLists) {
      const listsState = { cells: 0, truncated: false, truncationReason: undefined as string | undefined };
      const listsSheet = parseSheet(entries, part.partPath, part.name, sharedStrings, styles, listsState);
      rowsBySheet.set(part.name, listsSheet.rows);
    }
  }
  for (const part of userParts) {
    const sheet = parseSheet(entries, part.partPath, part.name, sharedStrings, styles, state);
    parsedByPart.set(part.partPath, sheet);
    if (!rowsBySheet.has(part.name)) rowsBySheet.set(part.name, sheet.rows);
    workbook.sheets.push(sheet);
    if (state.truncated) break;
  }
  // Native list validation becomes each sheet's dropdowns; the rest
  // is preserved verbatim for the writer. The hidden lists sheet is
  // not a user sheet and never appears in the workbook.
  const definedNames = xlsxDefinedNames(entries);
  if (parts.some((part) => part.isDropdownLists) || definedNames.has(DROPDOWN_MARKER_DEFINED_NAME)) {
    workbook.dropdownsInFile = true;
  }
  for (const part of userParts) {
    const sheet = parsedByPart.get(part.partPath);
    if (!sheet) continue;
    const { dropdowns, preservedValidations } = parseValidations(
      entries,
      part.partPath,
      part.name,
      rowsBySheet,
      definedNames,
    );
    if (dropdowns) sheet.dropdowns = dropdowns;
    if (preservedValidations) sheet.preservedValidations = preservedValidations;
  }
  workbook.truncated = state.truncated;
  if (state.truncationReason) workbook.truncationReason = state.truncationReason;
  return workbook;
}
