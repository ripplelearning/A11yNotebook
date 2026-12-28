import { XMLSerializer, type Document as XmlDocument } from '@xmldom/xmldom';
import { readZipEntries, type ZipEntry } from './zip-archive';
import { escapeXml, writeZipEntries } from './zip-write';
import { childElements, parseXml } from './office-xml';
import {
  DROPDOWN_LIST_DEFINED_NAME_PREFIX,
  DROPDOWN_MARKER_DEFINED_NAME,
  xlsxSheetParts,
  type XlsxSheetPart,
} from './xlsx-parser';
import {
  columnLabel,
  type SpreadsheetCell,
  type SpreadsheetSheet,
  type SpreadsheetWorkbook,
} from '../../src/shared/spreadsheet';
import {
  DROPDOWN_LISTS_SHEET_NAME,
  normalizeSpreadsheetDropdowns,
  parseDropdownKey,
} from '../../src/shared/spreadsheet-dropdowns';

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELS_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const WORKSHEET_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
/** Excel caps an inline list formula at 255 characters. */
const MAX_INLINE_LIST_FORMULA = 255;

function invalid(message: string): never {
  throw new Error(message);
}

/** Escape element text: quotes stay literal, as Excel writes them in a list formula. */
function escapeXmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function cellXml(cell: SpreadsheetCell, column: number, row: number): string {
  const ref = `${columnLabel(column)}${row + 1}`;
  const style = cell.styleIndex !== undefined ? ` s="${cell.styleIndex}"` : '';
  if (cell.formula) {
    const cached =
      typeof cell.value === 'number'
        ? String(cell.value)
        : typeof cell.value === 'boolean'
          ? '1'
          : escapeXml(cell.text);
    return `<c r="${ref}"${style}><f>${escapeXml(cell.formula)}</f><v>${cached}</v></c>`;
  }
  if (typeof cell.value === 'boolean') {
    return `<c r="${ref}"${style} t="b"><v>${cell.value ? '1' : '0'}</v></c>`;
  }
  if (typeof cell.value === 'number') {
    return `<c r="${ref}"${style}><v>${String(cell.value)}</v></c>`;
  }
  if (cell.text === '') return '';
  const preserve = /^\s|\s$|\n/.test(cell.text) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}"${style} t="inlineStr"><is><t${preserve}>${escapeXml(cell.text)}</t></is></c>`;
}

interface PlannedList {
  options: string[];
  /** The validation formula: an inline list, or a range on the hidden lists sheet. */
  formula: string;
  /** Defined name for a hidden-sheet list; inline lists have none. */
  definedName?: string;
  /** 1-based rows the list occupies on the hidden sheet, when it has one. */
  startRow?: number;
  endRow?: number;
}

interface DropdownPlan {
  /** Distinct option lists across the workbook, in first-seen order. */
  lists: PlannedList[];
  /** Validation formula by JSON-encoded option list. */
  formulaByList: Map<string, string>;
}

/** A sheet name as a formula reference: always quoted, quotes doubled. */
function quotedSheetName(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

/**
 * Plan how every dropdown list in the workbook is written natively.
 * A list that fits inline (the whole `"Open,Done"` formula within
 * Excel's 255 characters, and no option holding a comma, quote, or
 * line break the inline form cannot carry) is written inline. Every
 * other list — long, or with commas or quotes in its options — goes
 * on the hidden lists sheet, stacked in column A under a marker row,
 * and the validation points at that range (with a hidden defined
 * name for the same range), so every list works in Excel and Google
 * Sheets, not only the short ones.
 */
function planDropdownLists(workbook: SpreadsheetWorkbook, listsSheetName: string): DropdownPlan {
  const lists: PlannedList[] = [];
  const formulaByList = new Map<string, string>();
  let nextRow = 2;
  for (const sheet of workbook.sheets) {
    const dropdowns = normalizeSpreadsheetDropdowns(sheet.dropdowns);
    if (!dropdowns) continue;
    for (const definition of Object.values(dropdowns)) {
      const key = JSON.stringify(definition.options);
      if (formulaByList.has(key)) continue;
      const inline = `"${definition.options.join(',')}"`;
      const fitsInline =
        inline.length <= MAX_INLINE_LIST_FORMULA && definition.options.every((option) => !/[",\n\r]/.test(option));
      if (fitsInline) {
        lists.push({ options: definition.options, formula: inline });
        formulaByList.set(key, inline);
      } else {
        const startRow = nextRow;
        const endRow = nextRow + definition.options.length - 1;
        nextRow = endRow + 2;
        const formula = `${quotedSheetName(listsSheetName)}!$A$${startRow}:$A$${endRow}`;
        lists.push({
          options: definition.options,
          formula,
          definedName: `${DROPDOWN_LIST_DEFINED_NAME_PREFIX}${lists.filter((list) => list.definedName).length + 1}`,
          startRow,
          endRow,
        });
        formulaByList.set(key, formula);
      }
    }
  }
  return { lists, formulaByList };
}

function workbookHasDropdowns(workbook: SpreadsheetWorkbook): boolean {
  return workbook.sheets.some((sheet) => normalizeSpreadsheetDropdowns(sheet.dropdowns) !== undefined);
}

/**
 * A preserved validation fragment safe to re-emit into a regenerated
 * worksheet: a plain dataValidation element in the default
 * namespace. Fragments leaning on extension prefixes the regenerated
 * sheet does not declare are dropped rather than written back
 * broken — the honest limit of preserving what is not modeled.
 */
function preservedValidationXml(fragment: string): string | null {
  if (fragment.length > 20000 || !/^<dataValidation[\s>]/.test(fragment) || fragment.includes('<!')) return null;
  const stripped = fragment.replace(/\sxmlns(?::[A-Za-z0-9_]+)?="[^"]*"/g, '');
  if (/<\/?[A-Za-z0-9_]+:/.test(stripped) || /\s(?!xml:)[A-Za-z0-9_]+:[A-Za-z0-9_]+="/.test(stripped)) return null;
  return stripped;
}

/**
 * The dataValidations element for one sheet: the modeled dropdowns
 * grouped by list (one element per list, its cells as sqref
 * references in chunks), plus any preserved unmodeled validation
 * re-emitted verbatim.
 */
function dataValidationsXml(sheet: SpreadsheetSheet, plan: DropdownPlan): string {
  const elements: string[] = [];
  const dropdowns = normalizeSpreadsheetDropdowns(sheet.dropdowns);
  if (dropdowns) {
    const cellsByFormula = new Map<string, Array<{ row: number; column: number }>>();
    for (const [key, definition] of Object.entries(dropdowns)) {
      const position = parseDropdownKey(key);
      const formula = plan.formulaByList.get(JSON.stringify(definition.options));
      if (!position || !formula) continue;
      const cells = cellsByFormula.get(formula) ?? [];
      cells.push(position);
      cellsByFormula.set(formula, cells);
    }
    for (const [formula, cells] of cellsByFormula) {
      cells.sort((a, b) => a.row - b.row || a.column - b.column);
      for (let index = 0; index < cells.length; index += 50) {
        const sqref = cells
          .slice(index, index + 50)
          .map((cell) => `${columnLabel(cell.column)}${cell.row + 1}`)
          .join(' ');
        elements.push(
          `<dataValidation type="list" allowBlank="1" sqref="${sqref}"><formula1>${escapeXmlText(formula)}</formula1></dataValidation>`,
        );
      }
    }
  }
  for (const fragment of sheet.preservedValidations ?? []) {
    const xml = preservedValidationXml(fragment);
    if (xml) elements.push(xml);
  }
  if (elements.length === 0) return '';
  return `<dataValidations count="${elements.length}">${elements.join('')}</dataValidations>`;
}

/**
 * The hidden lists sheet: a marker row naming what the sheet is,
 * then each range-backed list stacked in column A. It is written
 * even when every list fits inline (or none is left), because its
 * presence is the marker that the file carries native dropdown
 * storage and is authoritative over the sidecar.
 */
function listsSheetXml(plan: DropdownPlan): string {
  const rows: string[] = ['<row r="1"><c r="A1" t="inlineStr"><is><t>A11yNotebook dropdown lists</t></is></c></row>'];
  for (const list of plan.lists) {
    if (list.startRow === undefined) continue;
    list.options.forEach((option, index) => {
      const row = (list.startRow ?? 2) + index;
      const preserve = /^\s|\s$|\n/.test(option) ? ' xml:space="preserve"' : '';
      rows.push(
        `<row r="${row}"><c r="A${row}" t="inlineStr"><is><t${preserve}>${escapeXml(option)}</t></is></c></row>`,
      );
    });
  }
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="${NS}" xmlns:r="${RELS_NS}"><dimension ref="A1"/>` +
    `<sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
    `<sheetData>${rows.join('')}</sheetData></worksheet>`
  );
}

/** The lists sheet name to use: the existing one, else a name no user sheet holds. */
function chooseListsSheetName(workbook: SpreadsheetWorkbook, existing: XlsxSheetPart | undefined): string {
  if (existing) return existing.name;
  const taken = new Set(workbook.sheets.map((sheet) => sheet.name.toLowerCase()));
  if (!taken.has(DROPDOWN_LISTS_SHEET_NAME.toLowerCase())) return DROPDOWN_LISTS_SHEET_NAME;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${DROPDOWN_LISTS_SHEET_NAME}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function sheetXml(sheet: SpreadsheetSheet, plan: DropdownPlan): string {
  let lastRow = -1;
  let lastColumn = -1;
  sheet.rows.forEach((row, rowIndex) => {
    row.forEach((cell, columnIndex) => {
      if (cell.text !== '' || cell.value !== undefined || cell.formula) {
        lastRow = Math.max(lastRow, rowIndex);
        lastColumn = Math.max(lastColumn, columnIndex);
      }
    });
  });
  const dimension = lastRow < 0 ? 'A1' : `A1:${columnLabel(lastColumn)}${lastRow + 1}`;
  const parts: string[] = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`);
  parts.push(`<worksheet xmlns="${NS}" xmlns:r="${RELS_NS}">`);
  parts.push(`<dimension ref="${dimension}"/>`);
  parts.push(`<sheetViews><sheetView workbookViewId="0"/></sheetViews>`);
  parts.push(`<sheetFormatPr defaultRowHeight="15"/>`);
  if (sheet.columnWidths.length) {
    const cols = sheet.columnWidths
      .map(({ index, width }) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
      .join('');
    parts.push(`<cols>${cols}</cols>`);
  }
  parts.push('<sheetData>');
  sheet.rows.forEach((row, rowIndex) => {
    const cells = row
      .map((cell, columnIndex) => cellXml(cell, columnIndex, rowIndex))
      .filter((xml) => xml !== '')
      .join('');
    if (cells) parts.push(`<row r="${rowIndex + 1}">${cells}</row>`);
  });
  parts.push('</sheetData>');
  if (sheet.mergedCells.length) {
    const merges = sheet.mergedCells.map((ref) => `<mergeCell ref="${escapeXml(ref)}"/>`).join('');
    parts.push(`<mergeCells count="${sheet.mergedCells.length}">${merges}</mergeCells>`);
  }
  // dataValidations follows mergeCells in the worksheet sequence.
  const validations = dataValidationsXml(sheet, plan);
  if (validations) parts.push(validations);
  parts.push('</worksheet>');
  return parts.join('');
}

function serializePart(document: XmlDocument): Buffer {
  const text = new XMLSerializer().serializeToString(document);
  return Buffer.from(
    text.startsWith('<?xml') ? text : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${text}`,
    'utf8',
  );
}

function setEntry(entries: Map<string, ZipEntry>, path: string, bytes: Buffer): void {
  entries.set(path, { path, bytes });
}

/**
 * Bring the package's workbook part in line with the dropdown plan:
 * the hidden lists sheet and its defined names exist exactly when
 * the file carries native dropdown storage. Adding the sheet also
 * adds its relationship and content-type override; removing it
 * (the last dropdown undone before the file ever carried one, say)
 * takes all three back out. Other defined names, sheets, and parts
 * are untouched. A plain save of a file with no dropdowns and no
 * marker leaves workbook.xml byte-identical.
 */
function reconcileDropdownPackage(
  entries: Map<string, ZipEntry>,
  parts: XlsxSheetPart[],
  workbook: SpreadsheetWorkbook,
  plan: DropdownPlan,
  managed: boolean,
  listsSheetName: string,
): void {
  const existingPart = parts.find((part) => part.isDropdownLists);
  if (!managed && !existingPart) {
    // Still drop a stray marker/list defined name an external edit
    // may have left without its sheet, so it cannot mark the file
    // managed on the next open.
    const document = parseXml(entries, 'xl/workbook.xml', 'XLSX', false);
    const root = document?.documentElement;
    if (!document || !root) return;
    const container = childElements(root, 'definedNames')[0];
    if (!container) return;
    let changed = false;
    for (const definedName of childElements(container, 'definedName')) {
      const name = definedName.getAttribute('name') ?? '';
      if (name === DROPDOWN_MARKER_DEFINED_NAME || name.startsWith(DROPDOWN_LIST_DEFINED_NAME_PREFIX)) {
        container.removeChild(definedName);
        changed = true;
      }
    }
    if (changed) {
      if (childElements(container).length === 0) root.removeChild(container);
      setEntry(entries, 'xl/workbook.xml', serializePart(document));
    }
    return;
  }

  const document = parseXml(entries, 'xl/workbook.xml', 'XLSX');
  const root = document?.documentElement;
  if (!document || !root) invalid('The XLSX part xl/workbook.xml is missing.');
  const sheetsElement = childElements(root, 'sheets')[0];
  if (!sheetsElement) invalid('The XLSX workbook contains no sheets.');
  const sheetElements = childElements(sheetsElement, 'sheet');
  const existingElement = existingPart
    ? sheetElements.find((element) => element.getAttribute('name') === existingPart.name)
    : undefined;

  const refreshDefinedNames = (include: boolean): void => {
    let container = childElements(root, 'definedNames')[0];
    if (container) {
      for (const definedName of childElements(container, 'definedName')) {
        const name = definedName.getAttribute('name') ?? '';
        if (name === DROPDOWN_MARKER_DEFINED_NAME || name.startsWith(DROPDOWN_LIST_DEFINED_NAME_PREFIX)) {
          container.removeChild(definedName);
        }
      }
    }
    if (!include) {
      if (container && childElements(container).length === 0) root.removeChild(container);
      return;
    }
    if (!container) {
      container = document.createElementNS(NS, 'definedNames');
      // definedNames follows sheets (and externalReferences) in the
      // workbook sequence, before calcPr and the rest.
      const externalReferences = childElements(root, 'externalReferences')[0];
      const after = externalReferences ?? sheetsElement;
      root.insertBefore(container, after.nextSibling);
    }
    const addName = (name: string, formula: string): void => {
      const definedName = document.createElementNS(NS, 'definedName');
      definedName.setAttribute('name', name);
      definedName.setAttribute('hidden', '1');
      definedName.appendChild(document.createTextNode(formula));
      container.appendChild(definedName);
    };
    addName(DROPDOWN_MARKER_DEFINED_NAME, `${quotedSheetName(listsSheetName)}!$A$1`);
    for (const list of plan.lists) {
      if (list.definedName && list.startRow !== undefined && list.endRow !== undefined) {
        addName(list.definedName, `${quotedSheetName(listsSheetName)}!$A$${list.startRow}:$A$${list.endRow}`);
      }
    }
  };

  if (!managed) {
    // Remove the lists sheet and everything that points at it.
    if (existingPart && existingElement) {
      sheetsElement.removeChild(existingElement);
      const relId = existingElement.getAttributeNS(RELS_NS, 'id') || existingElement.getAttribute('r:id') || '';
      const relsDocument = parseXml(entries, 'xl/_rels/workbook.xml.rels', 'XLSX', false);
      if (relsDocument?.documentElement && relId) {
        for (const rel of childElements(relsDocument.documentElement, 'Relationship')) {
          if (rel.getAttribute('Id') === relId) relsDocument.documentElement.removeChild(rel);
        }
        setEntry(entries, 'xl/_rels/workbook.xml.rels', serializePart(relsDocument));
      }
      const typesDocument = parseXml(entries, '[Content_Types].xml', 'XLSX', false);
      if (typesDocument?.documentElement) {
        for (const override of childElements(typesDocument.documentElement, 'Override')) {
          if (override.getAttribute('PartName') === `/${existingPart.partPath}`) {
            typesDocument.documentElement.removeChild(override);
          }
        }
        setEntry(entries, '[Content_Types].xml', serializePart(typesDocument));
      }
      entries.delete(existingPart.partPath);
    }
    refreshDefinedNames(false);
    setEntry(entries, 'xl/workbook.xml', serializePart(document));
    return;
  }

  if (existingPart && existingElement) {
    existingElement.setAttribute('state', 'veryHidden');
    setEntry(entries, existingPart.partPath, Buffer.from(listsSheetXml(plan), 'utf8'));
  } else {
    // Create the hidden lists sheet: a fresh worksheet part, its
    // relationship, and its content-type override.
    let partNumber = 1;
    while (entries.has(`xl/worksheets/sheet${partNumber}.xml`)) partNumber += 1;
    const partPath = `xl/worksheets/sheet${partNumber}.xml`;

    let relsDocument = parseXml(entries, 'xl/_rels/workbook.xml.rels', 'XLSX', false);
    if (!relsDocument?.documentElement) {
      // A workbook without relationships was already unreadable by
      // Excel; rebuild them for the sheets being saved so the new
      // sheet does not make it worse.
      const relsEntries = new Map<string, ZipEntry>([
        [
          'xl/_rels/workbook.xml.rels',
          {
            path: 'xl/_rels/workbook.xml.rels',
            bytes: Buffer.from(
              `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PACKAGE_RELS_NS}"></Relationships>`,
              'utf8',
            ),
          },
        ],
      ]);
      relsDocument = parseXml(relsEntries, 'xl/_rels/workbook.xml.rels', 'XLSX');
      const relsRoot = relsDocument!.documentElement!;
      workbook.sheets.forEach((sheet, index) => {
        const part = parts.filter((entry) => !entry.isDropdownLists)[index];
        const element = sheetElements.find((entry) => entry.getAttribute('name') === sheet.name);
        if (!part || !element) return;
        const id = `rId${index + 1}`;
        element.setAttributeNS(RELS_NS, 'r:id', id);
        const rel = relsDocument!.createElementNS(PACKAGE_RELS_NS, 'Relationship');
        rel.setAttribute('Id', id);
        rel.setAttribute('Type', `${RELS_NS}/worksheet`);
        rel.setAttribute('Target', part.partPath.replace(/^xl\//, ''));
        relsRoot.appendChild(rel);
      });
    }
    const relsRoot = relsDocument!.documentElement!;
    const usedRelIds = new Set(childElements(relsRoot, 'Relationship').map((rel) => rel.getAttribute('Id') ?? ''));
    let relNumber = 1;
    while (usedRelIds.has(`rId${relNumber}`)) relNumber += 1;
    const relId = `rId${relNumber}`;
    const relationship = relsDocument!.createElementNS(PACKAGE_RELS_NS, 'Relationship');
    relationship.setAttribute('Id', relId);
    relationship.setAttribute('Type', `${RELS_NS}/worksheet`);
    relationship.setAttribute('Target', partPath.replace(/^xl\//, ''));
    relsRoot.appendChild(relationship);
    setEntry(entries, 'xl/_rels/workbook.xml.rels', serializePart(relsDocument!));

    let typesDocument = parseXml(entries, '[Content_Types].xml', 'XLSX', false);
    if (!typesDocument?.documentElement) {
      const typesEntries = new Map<string, ZipEntry>([
        [
          '[Content_Types].xml',
          {
            path: '[Content_Types].xml',
            bytes: Buffer.from(
              `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${CONTENT_TYPES_NS}">` +
                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
                '<Default Extension="xml" ContentType="application/xml"/>' +
                '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
                '</Types>',
              'utf8',
            ),
          },
        ],
      ]);
      typesDocument = parseXml(typesEntries, '[Content_Types].xml', 'XLSX');
    }
    const typesRoot = typesDocument!.documentElement!;
    const hasOverride = childElements(typesRoot, 'Override').some(
      (override) => override.getAttribute('PartName') === `/${partPath}`,
    );
    if (!hasOverride) {
      const override = typesDocument!.createElementNS(CONTENT_TYPES_NS, 'Override');
      override.setAttribute('PartName', `/${partPath}`);
      override.setAttribute('ContentType', WORKSHEET_CONTENT_TYPE);
      typesRoot.appendChild(override);
    }
    setEntry(entries, '[Content_Types].xml', serializePart(typesDocument!));

    const sheetId =
      sheetElements.reduce((max, element) => Math.max(max, Number(element.getAttribute('sheetId')) || 0), 0) + 1;
    const sheetElement = document.createElementNS(NS, 'sheet');
    sheetElement.setAttribute('name', listsSheetName);
    sheetElement.setAttribute('sheetId', String(sheetId));
    sheetElement.setAttribute('state', 'veryHidden');
    sheetElement.setAttributeNS(RELS_NS, 'r:id', relId);
    sheetsElement.appendChild(sheetElement);
    setEntry(entries, partPath, Buffer.from(listsSheetXml(plan), 'utf8'));
  }
  refreshDefinedNames(true);
  setEntry(entries, 'xl/workbook.xml', serializePart(document));
}

/**
 * Save a workbook back into its .xlsx package: every worksheet part is
 * regenerated from the model and every other part passes through
 * untouched, so styles, images, and charts survive. Edited string cells
 * are written inline, so the shared-strings part is reset to empty.
 * Also used for .xls save-as-.xlsx: the caller supplies the .xls bytes
 * read as a workbook and a fresh minimal package is built instead.
 */
export function writeXlsxWorkbook(originalBytes: Buffer, workbook: SpreadsheetWorkbook): Buffer {
  if (workbook.sourceFormat !== 'xlsx') {
    invalid('XLSX saving requires an xlsx workbook.');
  }
  const entries = readZipEntries(originalBytes, 'XLSX');
  const parts = xlsxSheetParts(entries);
  const userParts = parts.filter((part) => !part.isDropdownLists);
  if (userParts.length !== workbook.sheets.length) {
    invalid('The spreadsheet changed shape since it was opened. Save is not possible.');
  }
  const managed = workbook.dropdownsInFile === true || workbookHasDropdowns(workbook);
  const listsSheetName = chooseListsSheetName(
    workbook,
    parts.find((part) => part.isDropdownLists),
  );
  const plan = managed ? planDropdownLists(workbook, listsSheetName) : { lists: [], formulaByList: new Map() };
  userParts.forEach((part, index) => {
    entries.set(part.partPath, {
      path: part.partPath,
      bytes: Buffer.from(sheetXml(workbook.sheets[index], plan), 'utf8'),
    });
  });
  reconcileDropdownPackage(entries, parts, workbook, plan, managed, listsSheetName);
  const sharedStrings = entries.get('xl/sharedStrings.xml');
  if (sharedStrings) {
    entries.set('xl/sharedStrings.xml', {
      path: 'xl/sharedStrings.xml',
      bytes: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="${NS}" count="0" uniqueCount="0"/>`,
        'utf8',
      ),
    });
  }
  return writeZipEntries(entries);
}

/**
 * Minimal .xlsx package built from a workbook model: used for an .xls
 * workbook saved as .xlsx, and for a brand-new spreadsheet, where the
 * caller supplies the model directly instead of reading one from disk.
 */
export function writeXlsxWorkbookFresh(workbook: SpreadsheetWorkbook): Buffer {
  if (workbook.sourceFormat !== 'xls' && workbook.sourceFormat !== 'xlsx')
    invalid('Fresh XLSX packages are only built from xls or xlsx workbooks.');
  const managed = workbook.dropdownsInFile === true || workbookHasDropdowns(workbook);
  const listsSheetName = chooseListsSheetName(workbook, undefined);
  const plan = managed ? planDropdownLists(workbook, listsSheetName) : { lists: [], formulaByList: new Map() };
  const sheetCount = workbook.sheets.length + (managed ? 1 : 0);
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    Array.from(
      { length: sheetCount },
      (_, index) =>
        `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    ).join('') +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `</Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;
  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    Array.from(
      { length: sheetCount },
      (_, index) =>
        `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
    ).join('') +
    `<Relationship Id="rId${sheetCount + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;
  const definedNames = managed
    ? '<definedNames>' +
      `<definedName name="${DROPDOWN_MARKER_DEFINED_NAME}" hidden="1">${escapeXml(`${quotedSheetName(listsSheetName)}!$A$1`)}</definedName>` +
      plan.lists
        .filter((list) => list.definedName && list.startRow !== undefined && list.endRow !== undefined)
        .map(
          (list) =>
            `<definedName name="${list.definedName}" hidden="1">${escapeXml(`${quotedSheetName(listsSheetName)}!$A$${list.startRow}:$A$${list.endRow}`)}</definedName>`,
        )
        .join('') +
      '</definedNames>'
    : '';
  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="${NS}" xmlns:r="${RELS_NS}"><sheets>` +
    workbook.sheets
      .map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
      .join('') +
    (managed
      ? `<sheet name="${escapeXml(listsSheetName)}" sheetId="${workbook.sheets.length + 1}" state="veryHidden" r:id="rId${workbook.sheets.length + 1}"/>`
      : '') +
    `</sheets>${definedNames}</workbook>`;
  const styles =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="${NS}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const entries = new Map<string, { path: string; bytes: Buffer }>();
  const add = (path: string, text: string) => entries.set(path, { path, bytes: Buffer.from(text, 'utf8') });
  add('[Content_Types].xml', contentTypes);
  add('_rels/.rels', rels);
  add('xl/workbook.xml', workbookXml);
  add('xl/_rels/workbook.xml.rels', workbookRels);
  add('xl/styles.xml', styles);
  workbook.sheets.forEach((sheet, index) => {
    add(`xl/worksheets/sheet${index + 1}.xml`, sheetXml(sheet, plan));
  });
  if (managed) add(`xl/worksheets/sheet${workbook.sheets.length + 1}.xml`, listsSheetXml(plan));
  return writeZipEntries(entries);
}
