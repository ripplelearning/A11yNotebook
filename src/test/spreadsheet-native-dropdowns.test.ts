// @vitest-environment node
import { read as readSheetJs, utils as sheetJsUtils } from 'xlsx';
import { describe, expect, it } from 'vitest';
import { parseXlsxWorkbook } from '../../electron/vault/xlsx-parser';
import { writeXlsxWorkbook, writeXlsxWorkbookFresh } from '../../electron/vault/xlsx-writer';
import { parseOdsWorkbook } from '../../electron/vault/ods-parser';
import { writeOdsWorkbook } from '../../electron/vault/ods-writer';
import { readZipEntries } from '../../electron/vault/zip-archive';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';
import { zip } from './test-zip';

// 1.9.42 native dropdown validation: every list works in Excel and
// Google Sheets (inline where it fits, a hidden lists sheet for
// long/comma/quote lists), existing native validation is read and
// never destroyed on save, and the hidden sheet never shows as a
// user sheet. ODS carries the same lists as content validation for
// LibreOffice.

const mainNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relNs = 'http://schemas.openxmlformats.org/package/2006/relationships';
const relsNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function definition(options: string[], defaultValue = 'Select') {
  return { options, defaultValue };
}

function xlsxFixture(sheetXml: string, extra: Record<string, string> = {}): Buffer {
  return zip({
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    'xl/workbook.xml': `<workbook xmlns="${mainNs}" xmlns:r="${relsNs}"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${relNs}"><Relationship Id="rId1" Type="${relsNs}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': sheetXml,
    ...extra,
  });
}

const budgetSheetXml =
  `<worksheet xmlns="${mainNs}"><sheetData>` +
  '<row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c><c r="B1" t="inlineStr"><is><t>Status</t></is></c></row>' +
  '<row r="2"><c r="A2" t="inlineStr"><is><t>Rent</t></is></c><c r="B2" t="inlineStr"><is><t>Open</t></is></c></row>' +
  '</sheetData></worksheet>';

describe('xlsx native dropdown validation', () => {
  it('writes inline, long, comma, and quote lists natively and reads them back', () => {
    const longOptions = Array.from({ length: 40 }, (_, index) => `Option number ${index + 1} with some text`);
    const workbook: SpreadsheetWorkbook = {
      sourceFormat: 'xlsx',
      dropdownsInFile: true,
      sheets: [
        {
          name: 'Budget',
          rows: [
            [{ text: 'Item' }, { text: 'Status' }, { text: 'Kind' }, { text: 'Size' }],
            [{ text: 'Rent' }, { text: 'Open' }, { text: '' }, { text: '' }],
            [{ text: 'Food' }, { text: '' }, { text: '' }, { text: '' }],
          ],
          mergedCells: [],
          columnWidths: [],
          dropdowns: {
            '1:1': definition(['Open', 'Done'], 'Status'),
            '2:1': definition(['Open', 'Done'], 'Status'),
            '1:2': definition(['Yes, definitely', 'No, never', 'Say "maybe"']),
            '1:3': definition(longOptions),
          },
        },
      ],
      unsupportedFeatures: [],
      truncated: false,
    };
    const written = writeXlsxWorkbookFresh(workbook);
    const entries = readZipEntries(written, 'XLSX');
    const sheetXml = entries.get('xl/worksheets/sheet1.xml')!.bytes.toString('utf8');
    // The short list is inline; same-list cells share one element.
    expect(sheetXml).toContain('<dataValidations');
    expect(sheetXml).toContain('sqref="B2 B3"');
    expect(sheetXml).toContain('<formula1>"Open,Done"</formula1>');
    // Comma/quote and long lists point at the hidden lists sheet.
    expect(sheetXml).toContain("'_A11yNotebookDropdownLists'!$A$");
    const workbookXml = entries.get('xl/workbook.xml')!.bytes.toString('utf8');
    expect(workbookXml).toContain('name="_A11yNotebookDropdownLists"');
    expect(workbookXml).toContain('state="veryHidden"');
    expect(workbookXml).toContain('name="_A11yNotebookDropdowns"');
    expect(workbookXml).toContain('name="_A11yList1"');
    const listsXml = entries.get('xl/worksheets/sheet2.xml')!.bytes.toString('utf8');
    expect(listsXml).toContain('Yes, definitely');
    expect(listsXml).toContain('Say &quot;maybe&quot;');
    expect(listsXml).toContain('Option number 40 with some text');

    const reread = parseXlsxWorkbook(written);
    // The hidden lists sheet is not a user sheet.
    expect(reread.sheets.map((sheet) => sheet.name)).toEqual(['Budget']);
    expect(reread.dropdownsInFile).toBe(true);
    expect(reread.sheets[0].rows[1][1].text).toBe('Open');
    expect(reread.sheets[0].dropdowns?.['1:1']?.options).toEqual(['Open', 'Done']);
    expect(reread.sheets[0].dropdowns?.['2:1']?.options).toEqual(['Open', 'Done']);
    expect(reread.sheets[0].dropdowns?.['1:2']?.options).toEqual(['Yes, definitely', 'No, never', 'Say "maybe"']);
    expect(reread.sheets[0].dropdowns?.['1:3']?.options).toEqual(longOptions);
    // An independent reader opens the package and sees the values.
    const independent = readSheetJs(written, { type: 'buffer' });
    const values = sheetJsUtils.sheet_to_json(independent.Sheets['Budget'], { header: 1 }) as unknown[][];
    expect(values[1][0]).toBe('Rent');
    expect(values[1][1]).toBe('Open');
  });

  it('adds the hidden sheet to an existing package and removes it when unmanaged', () => {
    const original = xlsxFixture(budgetSheetXml);
    const workbook = parseXlsxWorkbook(original);
    workbook.sheets[0].dropdowns = { '1:1': definition(['Open', 'Done'], 'Status') };
    workbook.dropdownsInFile = true;
    const written = writeXlsxWorkbook(original, workbook);
    const reread = parseXlsxWorkbook(written);
    expect(reread.sheets).toHaveLength(1);
    expect(reread.dropdownsInFile).toBe(true);
    expect(reread.sheets[0].dropdowns?.['1:1']?.options).toEqual(['Open', 'Done']);
    expect(reread.sheets[0].rows[1][1].text).toBe('Open');

    // Removing the last dropdown while managed keeps the marker, so
    // the removal sticks and no sidecar entry can resurrect it.
    reread.sheets[0].dropdowns = undefined;
    const emptied = writeXlsxWorkbook(written, reread);
    const rereadEmpty = parseXlsxWorkbook(emptied);
    expect(rereadEmpty.sheets).toHaveLength(1);
    expect(rereadEmpty.dropdownsInFile).toBe(true);
    expect(rereadEmpty.sheets[0].dropdowns).toBeUndefined();

    // An unmanaged workbook with no dropdowns strips the marker
    // sheet and its defined names back out of the package.
    rereadEmpty.dropdownsInFile = false;
    const stripped = writeXlsxWorkbook(emptied, rereadEmpty);
    const entries = readZipEntries(stripped, 'XLSX');
    expect([...entries.keys()].filter((path) => path.startsWith('xl/worksheets/'))).toEqual([
      'xl/worksheets/sheet1.xml',
    ]);
    const workbookXml = entries.get('xl/workbook.xml')!.bytes.toString('utf8');
    expect(workbookXml).not.toContain('_A11yNotebookDropdownLists');
    expect(workbookXml).not.toContain('_A11yNotebookDropdowns');
    const rereadStripped = parseXlsxWorkbook(stripped);
    expect(rereadStripped.dropdownsInFile).toBeUndefined();
    expect(rereadStripped.sheets[0].rows[1][1].text).toBe('Open');
  });

  it('reads existing inline, same-sheet range, defined-name, and multi-ref validation', () => {
    const sheetXml =
      `<worksheet xmlns="${mainNs}"><sheetData>` +
      '<row r="1"><c r="A1" t="inlineStr"><is><t>Open</t></is></c><c r="B1" t="inlineStr"><is><t>Status</t></is></c></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>Done</t></is></c><c r="B2" t="inlineStr"><is><t>Open</t></is></c></row>' +
      '</sheetData>' +
      '<dataValidations count="4">' +
      '<dataValidation type="list" allowBlank="1" sqref="B2"><formula1>"Yes,No"</formula1></dataValidation>' +
      '<dataValidation type="list" allowBlank="1" sqref="C2 C3:D3"><formula1>$A$1:$A$2</formula1></dataValidation>' +
      '<dataValidation type="list" allowBlank="1" sqref="E2"><formula1>StatusList</formula1></dataValidation>' +
      '<dataValidation type="whole" operator="between" allowBlank="1" sqref="F2"><formula1>1</formula1><formula2>10</formula2></dataValidation>' +
      '</dataValidations></worksheet>';
    const original = zip({
      '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
      'xl/workbook.xml': `<workbook xmlns="${mainNs}" xmlns:r="${relsNs}"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="StatusList">Budget!$A$1:$A$2</definedName></definedNames></workbook>`,
      'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${relNs}"><Relationship Id="rId1" Type="${relsNs}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      'xl/worksheets/sheet1.xml': sheetXml,
    });
    const workbook = parseXlsxWorkbook(original);
    const dropdowns = workbook.sheets[0].dropdowns ?? {};
    expect(dropdowns['1:1']?.options).toEqual(['Yes', 'No']);
    expect(dropdowns['1:2']?.options).toEqual(['Open', 'Done']);
    expect(dropdowns['2:2']?.options).toEqual(['Open', 'Done']);
    expect(dropdowns['2:3']?.options).toEqual(['Open', 'Done']);
    expect(dropdowns['1:4']?.options).toEqual(['Open', 'Done']);
    // The whole-number rule is not modeled, but it is preserved.
    expect(workbook.sheets[0].preservedValidations?.join('')).toContain('type="whole"');

    // Saving re-emits the modeled lists and the preserved rule, and
    // the user's own defined name survives.
    workbook.dropdownsInFile = true;
    const written = writeXlsxWorkbook(original, workbook);
    const entries = readZipEntries(written, 'XLSX');
    const writtenSheet = entries.get('xl/worksheets/sheet1.xml')!.bytes.toString('utf8');
    expect(writtenSheet).toContain('type="whole"');
    expect(writtenSheet).toContain('<formula1>"Yes,No"</formula1>');
    expect(entries.get('xl/workbook.xml')!.bytes.toString('utf8')).toContain('name="StatusList"');
    const reread = parseXlsxWorkbook(written);
    expect(reread.sheets[0].dropdowns?.['1:1']?.options).toEqual(['Yes', 'No']);
    expect(reread.sheets[0].preservedValidations?.join('')).toContain('type="whole"');
  });

  it('keeps a visible user sheet that holds the lists name, using a suffixed hidden sheet', () => {
    const workbook: SpreadsheetWorkbook = {
      sourceFormat: 'xlsx',
      dropdownsInFile: true,
      sheets: [
        {
          name: '_A11yNotebookDropdownLists',
          rows: [[{ text: 'Mine' }]],
          mergedCells: [],
          columnWidths: [],
          dropdowns: { '0:1': definition(['A, B', 'C']) },
        },
      ],
      unsupportedFeatures: [],
      truncated: false,
    };
    const written = writeXlsxWorkbookFresh(workbook);
    const reread = parseXlsxWorkbook(written);
    expect(reread.sheets.map((sheet) => sheet.name)).toEqual(['_A11yNotebookDropdownLists']);
    expect(reread.sheets[0].rows[0][0].text).toBe('Mine');
    expect(reread.sheets[0].dropdowns?.['0:1']?.options).toEqual(['A, B', 'C']);
  });
});

const officeNs = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
const tableNs = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';
const textNs = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const styleNs = 'urn:oasis:names:tc:opendocument:xmlns:style:1.0';

function odsFixture(spreadsheetInner: string): Buffer {
  return zip({
    'content.xml':
      `<office:document-content xmlns:office="${officeNs}" xmlns:table="${tableNs}" xmlns:text="${textNs}" xmlns:style="${styleNs}" office:version="1.2">` +
      '<office:automatic-styles/>' +
      `<office:body><office:spreadsheet>${spreadsheetInner}</office:spreadsheet></office:body></office:document-content>`,
  });
}

const budgetTable =
  '<table:table table:name="Budget">' +
  '<table:table-row>' +
  '<table:table-cell office:value-type="string"><text:p>Item</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="string"><text:p>Status</text:p></table:table-cell>' +
  '</table:table-row>' +
  '<table:table-row>' +
  '<table:table-cell office:value-type="string"><text:p>Rent</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="string"><text:p>Open</text:p></table:table-cell>' +
  '</table:table-row>' +
  '</table:table>';

describe('ods native dropdown validation', () => {
  it('writes content validation and a hidden lists table, and reads them back', () => {
    const original = odsFixture(budgetTable);
    const workbook = parseOdsWorkbook(original);
    workbook.dropdownsInFile = true;
    workbook.sheets[0].dropdowns = {
      '1:1': definition(['Open', 'Done'], 'Status'),
      '1:2': definition(['Yes, definitely', 'Say "maybe"']),
      // An unchosen dropdown past the data, and a line-break option
      // that must ride the hidden table as a range.
      '4:1': definition(['First line\nsecond line', 'Plain']),
    };
    const written = writeOdsWorkbook(original, workbook);
    const content = readZipEntries(written, 'ODS').get('content.xml')!.bytes.toString('utf8');
    expect(content).toContain('<table:content-validations>');
    expect(content).toContain('cell-content-is-in-list(&quot;Open&quot;;&quot;Done&quot;)');
    expect(content).toContain('table:content-validation-name="a11y-dropdown-1"');
    expect(content).toContain('table:display="false"');
    expect(content).toContain('xmlns:oooc=');

    const reread = parseOdsWorkbook(written);
    expect(reread.sheets.map((sheet) => sheet.name)).toEqual(['Budget']);
    expect(reread.dropdownsInFile).toBe(true);
    expect(reread.sheets[0].rows[1][1].text).toBe('Open');
    expect(reread.sheets[0].dropdowns?.['1:1']?.options).toEqual(['Open', 'Done']);
    expect(reread.sheets[0].dropdowns?.['1:2']?.options).toEqual(['Yes, definitely', 'Say "maybe"']);
    expect(reread.sheets[0].dropdowns?.['4:1']?.options).toEqual(['First line\nsecond line', 'Plain']);
  });

  it('reads existing inline and range validation and preserves unmodeled rules', () => {
    const original = odsFixture(
      '<table:content-validations>' +
        '<table:content-validation table:name="val1" table:condition="oooc:cell-content-is-in-list(&quot;Yes&quot;;&quot;No&quot;)" table:allow-empty-cell="true" table:display-list="unsorted"/>' +
        '<table:content-validation table:name="val2" table:condition="oooc:cell-content-is-in-list($Budget.$A$1:$A$2)" table:allow-empty-cell="true" table:display-list="unsorted"/>' +
        '<table:content-validation table:name="val3" table:condition="oooc:cell-content-is-whole-number() and cell-content()&gt;0" table:allow-empty-cell="true"/>' +
        '</table:content-validations>' +
        '<table:table table:name="Budget">' +
        '<table:table-row>' +
        '<table:table-cell office:value-type="string"><text:p>Open</text:p></table:table-cell>' +
        '<table:table-cell table:content-validation-name="val1" office:value-type="string"><text:p>Yes</text:p></table:table-cell>' +
        '<table:table-cell table:content-validation-name="val3" office:value-type="float" office:value="3"><text:p>3</text:p></table:table-cell>' +
        '</table:table-row>' +
        '<table:table-row>' +
        '<table:table-cell office:value-type="string"><text:p>Done</text:p></table:table-cell>' +
        '<table:table-cell table:content-validation-name="val2" office:value-type="string"><text:p>Open</text:p></table:table-cell>' +
        '</table:table-row>' +
        '</table:table>',
    );
    const workbook = parseOdsWorkbook(original);
    expect(workbook.sheets[0].dropdowns?.['0:1']?.options).toEqual(['Yes', 'No']);
    expect(workbook.sheets[0].dropdowns?.['1:1']?.options).toEqual(['Open', 'Done']);
    expect(workbook.sheets[0].rows[0][2].validationName).toBe('val3');
    expect(workbook.sheets[0].preservedValidations?.join('')).toContain('val3');

    workbook.dropdownsInFile = true;
    const written = writeOdsWorkbook(original, workbook);
    const content = readZipEntries(written, 'ODS').get('content.xml')!.bytes.toString('utf8');
    expect(content).toContain('table:name="val3"');
    expect(content).toContain('table:content-validation-name="val3"');
    const reread = parseOdsWorkbook(written);
    expect(reread.sheets[0].dropdowns?.['0:1']?.options).toEqual(['Yes', 'No']);
    expect(reread.sheets[0].dropdowns?.['1:1']?.options).toEqual(['Open', 'Done']);
    expect(reread.sheets[0].rows[0][2].validationName).toBe('val3');
  });
});
