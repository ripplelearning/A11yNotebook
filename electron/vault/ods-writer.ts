import { readZipEntries } from './zip-archive';
import { escapeXml, writeZipEntries } from './zip-write';
import {
  formatSerialDateIso,
  parseCellReference,
  type SpreadsheetCell,
  type SpreadsheetSheet,
  type SpreadsheetWorkbook,
} from '../../src/shared/spreadsheet';
import {
  DROPDOWN_LISTS_SHEET_NAME,
  dropdownKey,
  normalizeSpreadsheetDropdowns,
  parseDropdownKey,
} from '../../src/shared/spreadsheet-dropdowns';

function invalid(message: string): never {
  throw new Error(message);
}

interface PlannedList {
  options: string[];
  /** The content-validation name cells reference. */
  name: string;
  /** The table:condition value naming the list. */
  condition: string;
  /** 1-based rows on the hidden lists table, for a range-backed list. */
  startRow?: number;
  endRow?: number;
}

interface DropdownPlan {
  lists: PlannedList[];
  /** Validation name by JSON-encoded option list. */
  nameByList: Map<string, string>;
}

const LISTS_TABLE_STYLE = 'a11y-dropdown-lists';

/**
 * Plan how every dropdown list is written as ODS content
 * validation. Most lists go inline in the condition
 * (`oooc:cell-content-is-in-list("Open";"Done")` — semicolons
 * separate the strings, so commas and quotes in options are fine,
 * quotes doubled). A list whose options hold line breaks, which an
 * attribute cannot carry, goes on the hidden lists table instead
 * and the condition names that range. LibreOffice reads both
 * forms; Excel's ODS support does not read in-list validation at
 * all, and Google Sheets' ODS import of it is uncertain — the
 * sidecar still carries the lists for this app either way.
 */
function planDropdownLists(workbook: SpreadsheetWorkbook, listsTableName: string): DropdownPlan {
  const preservedNames = new Set<string>();
  for (const sheet of workbook.sheets) {
    for (const fragment of sheet.preservedValidations ?? []) {
      const name = /table:name="([^"]+)"/.exec(fragment)?.[1];
      if (name) preservedNames.add(name);
    }
  }
  const lists: PlannedList[] = [];
  const nameByList = new Map<string, string>();
  let nextRow = 2;
  let nameNumber = 1;
  for (const sheet of workbook.sheets) {
    const dropdowns = normalizeSpreadsheetDropdowns(sheet.dropdowns);
    if (!dropdowns) continue;
    for (const definition of Object.values(dropdowns)) {
      const key = JSON.stringify(definition.options);
      if (nameByList.has(key)) continue;
      while (preservedNames.has(`a11y-dropdown-${nameNumber}`)) nameNumber += 1;
      const name = `a11y-dropdown-${nameNumber}`;
      nameNumber += 1;
      if (definition.options.every((option) => !/[\n\r]/.test(option))) {
        const entries = definition.options.map((option) => `"${option.replace(/"/g, '""')}"`).join(';');
        lists.push({ options: definition.options, name, condition: `oooc:cell-content-is-in-list(${entries})` });
      } else {
        const startRow = nextRow;
        const endRow = nextRow + definition.options.length - 1;
        nextRow = endRow + 2;
        lists.push({
          options: definition.options,
          name,
          condition: `oooc:cell-content-is-in-list($${listsTableName}.$A$${startRow}:$A$${endRow})`,
          startRow,
          endRow,
        });
      }
      nameByList.set(key, name);
    }
  }
  return { lists, nameByList };
}

function workbookHasDropdowns(workbook: SpreadsheetWorkbook): boolean {
  return workbook.sheets.some((sheet) => normalizeSpreadsheetDropdowns(sheet.dropdowns) !== undefined);
}

/** The lists table name to use: a name no user sheet holds. */
function chooseListsTableName(workbook: SpreadsheetWorkbook): string {
  const taken = new Set(workbook.sheets.map((sheet) => sheet.name.toLowerCase()));
  if (!taken.has(DROPDOWN_LISTS_SHEET_NAME.toLowerCase())) return DROPDOWN_LISTS_SHEET_NAME;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${DROPDOWN_LISTS_SHEET_NAME}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/** Validation name for one cell: its dropdown's, else a preserved one it carries. */
function validationNameAt(
  sheet: SpreadsheetSheet,
  plan: DropdownPlan,
  row: number,
  column: number,
): string | undefined {
  const definition = normalizeSpreadsheetDropdowns(sheet.dropdowns)?.[dropdownKey(row, column)];
  if (definition) return plan.nameByList.get(JSON.stringify(definition.options));
  return sheet.rows[row]?.[column]?.validationName;
}

function contentValidationsXml(workbook: SpreadsheetWorkbook, plan: DropdownPlan): string {
  const definitions: string[] = plan.lists.map(
    (list) =>
      `<table:content-validation table:name="${escapeXml(list.name)}" table:condition="${escapeXml(list.condition)}" table:allow-empty-cell="true" table:display-list="unsorted"/>`,
  );
  const seen = new Set<string>();
  for (const sheet of workbook.sheets) {
    for (const fragment of sheet.preservedValidations ?? []) {
      if (fragment.length > 20000 || !/^<table:content-validation[\s>]/.test(fragment) || fragment.includes('<!')) {
        continue;
      }
      if (seen.has(fragment)) continue;
      seen.add(fragment);
      definitions.push(fragment);
    }
  }
  if (definitions.length === 0) return '';
  return `<table:content-validations>${definitions.join('')}</table:content-validations>`;
}

/**
 * The hidden lists table: a marker row, then each range-backed list
 * stacked in column A. Written whenever the file carries native
 * dropdown storage, even with no range-backed list, because its
 * presence is the marker that the file — not the sidecar — is
 * authoritative for which dropdowns exist.
 */
function listsTableXml(plan: DropdownPlan, listsTableName: string): string {
  const rows: string[] = [
    '<table:table-row><table:table-cell office:value-type="string"><text:p>A11yNotebook dropdown lists</text:p></table:table-cell></table:table-row>',
  ];
  for (const list of plan.lists) {
    if (list.startRow === undefined) continue;
    list.options.forEach((option, index) => {
      rows.push(
        `<table:table-row><table:table-cell office:value-type="string">${textParagraphs(option)}</table:table-cell></table:table-row>`,
      );
      // A blank separator row between stacked lists keeps each
      // range exactly its own options.
      if (index === list.options.length - 1) rows.push('<table:table-row><table:table-cell/></table:table-row>');
    });
  }
  return `<table:table table:name="${escapeXml(listsTableName)}" table:style-name="${LISTS_TABLE_STYLE}">${rows.join('')}</table:table>`;
}

function textParagraphs(text: string): string {
  return text
    .split('\n')
    .map((line) => `<text:p>${escapeXml(line)}</text:p>`)
    .join('');
}

function coveredPositions(sheet: SpreadsheetSheet): Set<string> {
  const covered = new Set<string>();
  for (const range of sheet.mergedCells) {
    const [start, end] = range.split(':');
    const from = parseCellReference(start);
    const to = end ? parseCellReference(end) : from;
    if (!from || !to) continue;
    for (let row = from.row; row <= to.row; row += 1) {
      for (let column = from.column; column <= to.column; column += 1) {
        if (row !== from.row || column !== from.column) covered.add(`${row}:${column}`);
      }
    }
  }
  return covered;
}

function spanOf(sheet: SpreadsheetSheet, column: number, row: number): { columns: number; rows: number } {
  for (const range of sheet.mergedCells) {
    const [start, end] = range.split(':');
    const from = parseCellReference(start);
    const to = end ? parseCellReference(end) : from;
    if (!from || !to) continue;
    if (from.column === column && from.row === row) {
      return { columns: to.column - from.column + 1, rows: to.row - from.row + 1 };
    }
  }
  return { columns: 1, rows: 1 };
}

function cellXml(
  cell: SpreadsheetCell,
  sheet: SpreadsheetSheet,
  column: number,
  row: number,
  validationName?: string,
): string {
  const style = cell.styleName ? ` table:style-name="${escapeXml(cell.styleName)}"` : '';
  const span = spanOf(sheet, column, row);
  const spanAttrs =
    (span.columns > 1 ? ` table:number-columns-spanned="${span.columns}"` : '') +
    (span.rows > 1 ? ` table:number-rows-spanned="${span.rows}"` : '');
  const formula = cell.formula ? ` table:formula="of:=${escapeXml(cell.formula)}"` : '';
  const validation = validationName ? ` table:content-validation-name="${escapeXml(validationName)}"` : '';
  if (typeof cell.value === 'boolean') {
    return `<table:table-cell${style}${spanAttrs}${formula}${validation} office:value-type="boolean" office:boolean-value="${cell.value ? 'true' : 'false'}">${textParagraphs(cell.text)}</table:table-cell>`;
  }
  if (typeof cell.value === 'number') {
    // A numeric cell whose display text is not the number itself holds a date.
    if (cell.text !== String(cell.value)) {
      // The file's date-value stays ISO; the displayed text is cell.text.
      const dateValue = formatSerialDateIso(cell.value).slice(0, 10);
      return `<table:table-cell${style}${spanAttrs}${formula}${validation} office:value-type="date" office:date-value="${dateValue}">${textParagraphs(cell.text)}</table:table-cell>`;
    }
    return `<table:table-cell${style}${spanAttrs}${formula}${validation} office:value-type="float" office:value="${cell.value}">${textParagraphs(cell.text)}</table:table-cell>`;
  }
  if (cell.text === '') return `<table:table-cell${style}${spanAttrs}${validation}/>`;
  return `<table:table-cell${style}${spanAttrs}${formula}${validation} office:value-type="string">${textParagraphs(cell.text)}</table:table-cell>`;
}

function tableXml(sheet: SpreadsheetSheet, plan: DropdownPlan): string {
  const covered = coveredPositions(sheet);
  // A dropdown on an otherwise empty cell past the data still needs
  // a cell element to carry its validation name, so the table
  // extends to cover every dropdown cell.
  let columnCount = sheet.rows.reduce((max, row) => Math.max(max, row.length), 0);
  let rowCount = sheet.rows.length;
  const dropdowns = normalizeSpreadsheetDropdowns(sheet.dropdowns);
  if (dropdowns) {
    for (const key of Object.keys(dropdowns)) {
      const position = parseDropdownKey(key);
      if (!position) continue;
      columnCount = Math.max(columnCount, position.column + 1);
      rowCount = Math.max(rowCount, position.row + 1);
    }
  }
  const parts: string[] = [];
  parts.push(`<table:table table:name="${escapeXml(sheet.name)}">`);
  for (let column = 0; column < columnCount; column += 1) {
    const width = sheet.columnWidths.find((entry) => entry.index === column);
    parts.push(width ? `<table:table-column table:style-name="a11y-col-${column + 1}"/>` : '<table:table-column/>');
  }
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const row = sheet.rows[rowIndex] ?? [];
    parts.push('<table:table-row>');
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      if (covered.has(`${rowIndex}:${columnIndex}`)) {
        parts.push('<table:covered-table-cell/>');
      } else {
        parts.push(
          cellXml(
            row[columnIndex] ?? { text: '' },
            sheet,
            columnIndex,
            rowIndex,
            validationNameAt(sheet, plan, rowIndex, columnIndex),
          ),
        );
      }
    }
    parts.push('</table:table-row>');
  }
  parts.push('</table:table>');
  return parts.join('');
}

function columnStylesXml(sheet: SpreadsheetSheet): string {
  return sheet.columnWidths
    .map(
      ({ index, width }) =>
        `<style:style style:name="a11y-col-${index + 1}" style:family="table-column"><style:table-column-properties style:column-width="${width}cm"/></style:style>`,
    )
    .join('');
}

/**
 * Save a workbook back into its .ods package: only content.xml changes.
 * The original automatic styles, settings, and other parts pass through
 * untouched; the spreadsheet tables are regenerated from the model and
 * column-width styles are appended to the automatic styles.
 */
export function writeOdsWorkbook(originalBytes: Buffer, workbook: SpreadsheetWorkbook): Buffer {
  if (workbook.sourceFormat !== 'ods') invalid('ODS saving requires an ods workbook.');
  const entries = readZipEntries(originalBytes, 'ODS');
  const contentEntry = entries.get('content.xml');
  if (!contentEntry) invalid('The ODS part content.xml is missing.');
  const content = contentEntry.bytes.toString('utf8');
  const spreadsheetStart = content.indexOf('<office:spreadsheet');
  const spreadsheetEnd = content.indexOf('</office:spreadsheet>');
  if (spreadsheetStart < 0 || spreadsheetEnd < 0) invalid('The ODS file contains no spreadsheet.');
  const spreadsheetOpenEnd = content.indexOf('>', spreadsheetStart);
  if (spreadsheetOpenEnd < 0 || spreadsheetOpenEnd > spreadsheetEnd)
    invalid('The ODS spreadsheet element is malformed.');
  const managed = workbook.dropdownsInFile === true || workbookHasDropdowns(workbook);
  const listsTableName = chooseListsTableName(workbook);
  const plan = managed ? planDropdownLists(workbook, listsTableName) : { lists: [], nameByList: new Map() };
  // Content validations come before the tables in the spreadsheet
  // element; the hidden lists table comes last.
  const tables =
    contentValidationsXml(workbook, plan) +
    workbook.sheets.map((sheet) => tableXml(sheet, plan)).join('') +
    (managed ? listsTableXml(plan, listsTableName) : '');
  let updated = content.slice(0, spreadsheetOpenEnd + 1) + tables + content.slice(spreadsheetEnd);
  // The oooc: prefix in validation conditions must be declared.
  if (plan.lists.length > 0 && !updated.includes('xmlns:oooc=')) {
    const rootStart = updated.indexOf('<office:document-content');
    const rootEnd = rootStart >= 0 ? updated.indexOf('>', rootStart) : -1;
    if (rootEnd >= 0) {
      updated = updated.slice(0, rootEnd) + ' xmlns:oooc="http://openoffice.org/2004/calc"' + updated.slice(rootEnd);
    }
  }
  const listsStyle =
    managed && !updated.includes(`style:name="${LISTS_TABLE_STYLE}"`)
      ? `<style:style style:name="${LISTS_TABLE_STYLE}" style:family="table"><style:table-properties table:display="false"/></style:style>`
      : '';
  const columnStyles = workbook.sheets.map(columnStylesXml).join('') + listsStyle;
  if (columnStyles) {
    const stylesClose = updated.indexOf('</office:automatic-styles>');
    const selfClosing = /<office:automatic-styles\s*\/>/.exec(updated);
    if (stylesClose >= 0) {
      updated = updated.slice(0, stylesClose) + columnStyles + updated.slice(stylesClose);
    } else if (selfClosing) {
      updated =
        updated.slice(0, selfClosing.index) +
        `<office:automatic-styles>${columnStyles}</office:automatic-styles>` +
        updated.slice(selfClosing.index + selfClosing[0].length);
    } else {
      const bodyStart = updated.indexOf('<office:body');
      if (bodyStart >= 0) {
        updated =
          updated.slice(0, bodyStart) +
          `<office:automatic-styles>${columnStyles}</office:automatic-styles>` +
          updated.slice(bodyStart);
      }
    }
  }
  entries.set('content.xml', { path: 'content.xml', bytes: Buffer.from(updated, 'utf8') });
  return writeZipEntries(entries);
}
