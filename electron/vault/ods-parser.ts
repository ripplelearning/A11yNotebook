import { XMLSerializer, type Element as XmlElement } from '@xmldom/xmldom';
import { childElements, descendants, paragraphText, parseXml } from './office-xml';
import { readZipEntries, type ZipEntry } from './zip-archive';
import {
  columnIndex,
  columnLabel,
  emptyCell,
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

const LABEL = 'ODS';
const MAX_SHEETS = 100;
const MAX_ROWS = 10_000;
const MAX_COLUMNS = 256;
const MAX_CELLS = 500_000;

function invalid(message: string): never {
  throw new Error(message);
}

function attr(element: XmlElement, name: string): string {
  return element.getAttribute(name) || '';
}

function repeatCount(element: XmlElement, name: string, max: number): number {
  const raw = Number(element.getAttribute(name));
  if (!Number.isInteger(raw) || raw < 1) return 1;
  return Math.min(raw, max);
}

function cellText(cell: XmlElement): string {
  const paragraphs = childElements(cell, 'p');
  return paragraphs.map(paragraphText).join('\n');
}

interface OdsState {
  cells: number;
  truncated: boolean;
  truncationReason?: string;
}

function parseCell(
  cell: XmlElement,
  column: number,
  row: number,
  sheet: SpreadsheetSheet,
  state: OdsState,
  validationNames: Map<string, string>,
): void {
  const valueType = attr(cell, 'office:value-type');
  const formulaAttr = attr(cell, 'table:formula');
  const formula = formulaAttr ? formulaAttr.replace(/^[^:]*:=/, '') : undefined;
  const result: SpreadsheetCell = { text: cellText(cell) };
  if (formula) result.formula = formula;
  const styleName = attr(cell, 'table:style-name');
  if (styleName) result.styleName = styleName;

  if (valueType === 'float' || valueType === 'percentage' || valueType === 'currency') {
    const numeric = Number(attr(cell, 'office:value'));
    if (!Number.isNaN(numeric)) {
      result.value = numeric;
      if (result.text === '') result.text = String(numeric);
    }
  } else if (valueType === 'boolean') {
    const booleanValue = attr(cell, 'office:boolean-value') === 'true';
    result.value = booleanValue;
    result.text = booleanValue ? 'TRUE' : 'FALSE';
  } else if (valueType === 'date') {
    const dateValue = attr(cell, 'office:date-value');
    if (dateValue) {
      const datePart = dateValue.slice(0, 10);
      const timePart = dateValue.length > 11 ? dateValue.slice(11, 16) : '';
      // The file stores ISO; the app shows MM/DD/YYYY.
      const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
      const display = iso ? `${iso[2]}/${iso[3]}/${iso[1]}` : datePart;
      result.text = timePart && timePart !== '00:00' ? `${display} ${timePart}` : display;
    }
  } else if (valueType === 'time') {
    result.text = attr(cell, 'office:time-value') || result.text;
  }

  const columnSpan = repeatCount(cell, 'table:number-columns-spanned', MAX_COLUMNS);
  const rowSpan = repeatCount(cell, 'table:number-rows-spanned', MAX_ROWS);
  if (columnSpan > 1 || rowSpan > 1) {
    const endColumn = column + columnSpan - 1;
    const endRow = row + rowSpan - 1;
    sheet.mergedCells.push(`${columnLabel(column)}${row + 1}:${columnLabel(endColumn)}${endRow + 1}`);
  }

  const validationName = attr(cell, 'table:content-validation-name');
  const repeats = repeatCount(cell, 'table:number-columns-repeated', MAX_COLUMNS - column);
  for (let offset = 0; offset < repeats; offset += 1) {
    const targetColumn = column + offset;
    if (targetColumn >= MAX_COLUMNS) {
      state.truncated = true;
      state.truncationReason = `The spreadsheet was truncated at ${MAX_COLUMNS} columns.`;
      return;
    }
    const targetRow = sheet.rows[row];
    while (targetRow.length <= targetColumn) targetRow.push(emptyCell());
    // Repeated cells share the value; only the first carries a merge.
    targetRow[targetColumn] = offset === 0 ? result : { text: result.text, value: result.value };
    if (validationName) validationNames.set(dropdownKey(row, targetColumn), validationName);
    state.cells += 1;
    if (state.cells > MAX_CELLS) {
      state.truncated = true;
      state.truncationReason = `The spreadsheet was truncated at ${MAX_CELLS.toLocaleString()} cells.`;
      return;
    }
  }
}

function parseTable(
  table: XmlElement,
  name: string,
  columnWidths: Map<string, number>,
  state: OdsState,
  validationNames: Map<string, string>,
): SpreadsheetSheet {
  const sheet: SpreadsheetSheet = { name, rows: [], mergedCells: [], columnWidths: [] };
  const columns = childElements(table, 'table-column');
  columns.forEach((columnElement, index) => {
    const styleName = columnElement.getAttribute('table:style-name') || '';
    const width = columnWidths.get(styleName);
    if (width !== undefined) sheet.columnWidths.push({ index, width });
  });

  let rowIndex = 0;
  for (const rowElement of childElements(table, 'table-row')) {
    const rowRepeats = repeatCount(rowElement, 'table:number-rows-repeated', MAX_ROWS - rowIndex);
    for (let repeat = 0; repeat < rowRepeats; repeat += 1) {
      if (rowIndex >= MAX_ROWS) {
        state.truncated = true;
        state.truncationReason = `The spreadsheet was truncated at ${MAX_ROWS.toLocaleString()} rows.`;
        break;
      }
      sheet.rows.push([]);
      let columnIndex = 0;
      for (const cellElement of childElements(rowElement, 'table-cell')) {
        if (state.truncated) break;
        parseCell(cellElement, columnIndex, rowIndex, sheet, state, validationNames);
        columnIndex += repeatCount(cellElement, 'table:number-columns-repeated', MAX_COLUMNS - columnIndex);
      }
      for (const cellElement of childElements(rowElement, 'covered-table-cell')) {
        if (state.truncated) break;
        columnIndex += repeatCount(cellElement, 'table:number-columns-repeated', MAX_COLUMNS - columnIndex);
      }
      rowIndex += 1;
      if (state.truncated) break;
    }
    if (state.truncated) break;
  }

  // Trim trailing empty rows and columns.
  let lastRow = sheet.rows.length;
  while (lastRow > 0 && sheet.rows[lastRow - 1].every((cell) => cell.text === '')) lastRow -= 1;
  let lastColumn = 0;
  for (let index = 0; index < lastRow; index += 1) {
    for (let column = 0; column < sheet.rows[index].length; column += 1) {
      if (sheet.rows[index][column].text !== '') lastColumn = Math.max(lastColumn, column + 1);
    }
  }
  sheet.rows = sheet.rows.slice(0, lastRow).map((row) => row.slice(0, lastColumn));
  return sheet;
}

function parseColumnWidths(entries: Map<string, ZipEntry>): Map<string, number> {
  const widths = new Map<string, number>();
  const document = parseXml(entries, 'content.xml', LABEL);
  if (!document || !document.documentElement) return widths;
  const styles = descendants(document.documentElement, 'automatic-styles', LABEL, 10)[0];
  if (!styles) return widths;
  for (const style of childElements(styles, 'style')) {
    if (style.getAttribute('style:family') !== 'table-column') continue;
    const name = style.getAttribute('style:name') || '';
    const properties = childElements(style, 'table-column-properties')[0];
    const widthAttr = properties?.getAttribute('style:column-width') || '';
    const match = /^([\d.]+)cm$/.exec(widthAttr);
    if (name && match) widths.set(name, Number(match[1]));
  }
  return widths;
}

/** Table style names whose table-properties hide the table. */
function parseHiddenTableStyles(entries: Map<string, ZipEntry>): Set<string> {
  const hidden = new Set<string>();
  const document = parseXml(entries, 'content.xml', LABEL);
  if (!document || !document.documentElement) return hidden;
  const styles = descendants(document.documentElement, 'automatic-styles', LABEL, 10)[0];
  if (!styles) return hidden;
  for (const style of childElements(styles, 'style')) {
    if (style.getAttribute('style:family') !== 'table') continue;
    const name = style.getAttribute('style:name') || '';
    const properties = childElements(style, 'table-properties')[0];
    if (name && properties?.getAttribute('table:display') === 'false') hidden.add(name);
  }
  return hidden;
}

interface OdsRangeReference {
  sheet: string;
  startRow: number;
  startColumn: number;
  endRow: number;
  endColumn: number;
}

/**
 * Parse an ODS cell range as a validation condition writes it:
 * `$Budget.$A$1:$A$3`, `Budget.A1:A3`, `'My Sheet'.$A$1:$A$3`, or a
 * bare `$A$1:$A$3` on the current sheet. Null for anything else.
 */
function parseOdsRangeReference(reference: string, currentSheet: string): OdsRangeReference | null {
  let rest = reference.trim();
  let sheet = currentSheet;
  const quoted = /^'((?:[^']|'')+)'\.(.*)$/.exec(rest);
  if (quoted) {
    sheet = quoted[1].replace(/''/g, "'");
    rest = quoted[2];
  } else {
    const sheetMatch = /^\$?([A-Za-z0-9_]+)\.(.*)$/.exec(rest);
    // A leading $A$1 is a cell, not a sheet: only treat the first
    // segment as a sheet when what follows still parses as a cell.
    if (sheetMatch && /^\$?[A-Za-z]{1,3}\$?\d+/.test(sheetMatch[2])) {
      sheet = sheetMatch[1];
      rest = sheetMatch[2];
    }
  }
  const parts = rest.split(':');
  if (parts.length > 2) return null;
  const parsePart = (part: string): { row: number; column: number } | null => {
    // The end of a range may repeat the sheet: $Budget.$A$1:$Budget.$A$3.
    const cellPart = part.includes('.') ? part.slice(part.lastIndexOf('.') + 1) : part;
    const match = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(cellPart.trim());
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

/**
 * The option list a content-validation condition names, when it is a
 * list condition: inline `"Open";"Done"` strings, or a cell range.
 * Null for every other condition, which the caller preserves
 * unmodeled.
 */
function optionsFromCondition(
  condition: string,
  currentSheet: string,
  rowsBySheet: Map<string, SpreadsheetCell[][]>,
): string[] | null {
  const match = /^(?:[A-Za-z]+:)?cell-content-is-in-list\((.*)\)$/s.exec(condition.trim());
  if (!match) return null;
  const inner = match[1].trim();
  if (inner.startsWith('"')) {
    const values: string[] = [];
    let index = 0;
    while (index < inner.length) {
      if (inner[index] === ';' || inner[index] === ' ') {
        index += 1;
        continue;
      }
      if (inner[index] !== '"') return null;
      let value = '';
      index += 1;
      let closed = false;
      while (index < inner.length) {
        if (inner[index] === '"') {
          if (inner[index + 1] === '"') {
            value += '"';
            index += 2;
          } else {
            closed = true;
            index += 1;
            break;
          }
        } else {
          value += inner[index];
          index += 1;
        }
      }
      if (!closed) return null;
      values.push(value);
    }
    const options = normalizeDropdownOptions(values);
    return options.length > 0 ? options : null;
  }
  const range = parseOdsRangeReference(inner, currentSheet);
  if (!range) return null;
  const rows = rowsBySheet.get(range.sheet);
  if (!rows) return null;
  const cells = (range.endRow - range.startRow + 1) * (range.endColumn - range.startColumn + 1);
  if (cells > 10000) return null;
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

export function parseOdsWorkbook(bytes: Buffer): SpreadsheetWorkbook {
  const entries = readZipEntries(bytes, LABEL);
  const document = parseXml(entries, 'content.xml', LABEL);
  if (!document || !document.documentElement) invalid(`The ${LABEL} part content.xml is missing.`);
  const body = descendants(document.documentElement, 'body', LABEL, 10)[0];
  const spreadsheet = body ? childElements(body, 'spreadsheet')[0] : undefined;
  if (!spreadsheet) invalid(`The ${LABEL} file contains no spreadsheet.`);
  const tables = childElements(spreadsheet, 'table');
  if (!tables.length) invalid(`The ${LABEL} workbook contains no sheets.`);
  if (tables.length > MAX_SHEETS) invalid(`The ${LABEL} workbook exceeds the ${MAX_SHEETS} sheet limit.`);

  // Content-validation definitions by name, with their raw XML for
  // the ones that are not modeled as dropdowns.
  const definitions = new Map<string, { condition: string; raw: string }>();
  const serializer = new XMLSerializer();
  const validationsElement = childElements(spreadsheet, 'content-validations')[0];
  if (validationsElement) {
    for (const definition of childElements(validationsElement, 'content-validation')) {
      const name = definition.getAttribute('table:name') || '';
      if (!name) continue;
      definitions.set(name, {
        condition: definition.getAttribute('table:condition') || '',
        raw: serializer.serializeToString(definition),
      });
    }
  }

  const columnWidths = parseColumnWidths(entries);
  const hiddenTableStyles = parseHiddenTableStyles(entries);
  const state: OdsState = { cells: 0, truncated: false };
  const workbook: SpreadsheetWorkbook = {
    sourceFormat: 'ods',
    sheets: [],
    unsupportedFeatures: [],
    truncated: false,
  };
  // Parse every table first, the hidden dropdown-lists table
  // included, so a validation range can resolve against any of them.
  // The lists table is storage, not a user sheet: it never appears
  // in the workbook, and its presence marks the file as carrying
  // native dropdown storage.
  interface ParsedTable {
    sheet: SpreadsheetSheet;
    validationNames: Map<string, string>;
    isDropdownLists: boolean;
  }
  const parsedTables: ParsedTable[] = [];
  const rowsBySheet = new Map<string, SpreadsheetCell[][]>();
  for (const table of tables) {
    const name = table.getAttribute('table:name') || 'Sheet';
    const styleName = table.getAttribute('table:style-name') || '';
    const isDropdownLists =
      new RegExp(`^${DROPDOWN_LISTS_SHEET_NAME}\\d*$`).test(name) && hiddenTableStyles.has(styleName);
    const validationNames = new Map<string, string>();
    const tableState = isDropdownLists ? { cells: 0, truncated: false } : state;
    const sheet = parseTable(table, name, columnWidths, tableState, validationNames);
    parsedTables.push({ sheet, validationNames, isDropdownLists });
    if (!rowsBySheet.has(name)) rowsBySheet.set(name, sheet.rows);
    if (state.truncated && !isDropdownLists) break;
  }
  const userTables = parsedTables.filter((table) => !table.isDropdownLists);
  if (!userTables.length) invalid(`The ${LABEL} workbook contains no sheets.`);
  if (parsedTables.some((table) => table.isDropdownLists)) workbook.dropdownsInFile = true;

  const referencedDefinitions = new Set<string>();
  for (const { sheet, validationNames } of userTables) {
    const dropdowns: SpreadsheetDropdowns = {};
    const preserved: string[] = [];
    for (const [key, validationName] of validationNames) {
      referencedDefinitions.add(validationName);
      const definition = definitions.get(validationName);
      const options = definition ? optionsFromCondition(definition.condition, sheet.name, rowsBySheet) : null;
      if (options) {
        dropdowns[key] = { options: [...options], defaultValue: DEFAULT_DROPDOWN_VALUE };
      } else {
        // Validation this app does not model: the cell keeps naming
        // it and the definition is preserved for the writer, so
        // saving never destroys it.
        const position = /^(\d+):(\d+)$/.exec(key);
        const cell = position ? sheet.rows[Number(position[1])]?.[Number(position[2])] : undefined;
        if (cell) cell.validationName = validationName;
        if (definition && !preserved.includes(definition.raw)) preserved.push(definition.raw);
      }
    }
    if (Object.keys(dropdowns).length > 0) sheet.dropdowns = dropdowns;
    if (preserved.length > 0) sheet.preservedValidations = preserved;
    workbook.sheets.push(sheet);
  }
  // An unmodeled definition no cell references is still preserved,
  // on the first sheet, rather than destroyed on save.
  const firstSheet = workbook.sheets[0];
  if (firstSheet) {
    for (const [name, definition] of definitions) {
      if (referencedDefinitions.has(name)) continue;
      if (optionsFromCondition(definition.condition, firstSheet.name, rowsBySheet)) continue;
      firstSheet.preservedValidations = [...(firstSheet.preservedValidations ?? []), definition.raw];
    }
  }
  workbook.truncated = state.truncated;
  if (state.truncationReason) workbook.truncationReason = state.truncationReason;
  return workbook;
}
