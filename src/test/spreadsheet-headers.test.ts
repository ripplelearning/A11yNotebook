import { describe, expect, it } from 'vitest';
import {
  copySpreadsheetHeadersStore,
  gridHeaderSheetName,
  isEmptyHeaderOverrides,
  isEmptySpreadsheetHeadersBySheet,
  normalizeHeaderOverrides,
  normalizeSpreadsheetHeaders,
  normalizeSpreadsheetHeadersBySheet,
} from '../shared/spreadsheet-headers';

describe('spreadsheet header persistence', () => {
  it('normalizes one sheet’s overrides, dropping unknown keys and bad indexes', () => {
    expect(normalizeHeaderOverrides({ row: 1, column: 2 })).toEqual({ rows: [1], row: 1, columns: [2], column: 2 });
    expect(normalizeHeaderOverrides({ row: 1 })).toEqual({ rows: [1], row: 1 });
    expect(normalizeHeaderOverrides({ column: 0 })).toEqual({ columns: [0], column: 0 });
    expect(normalizeHeaderOverrides({})).toEqual({});
    expect(normalizeHeaderOverrides({ row: 1, column: 2, note: 'x' })).toEqual({
      rows: [1],
      row: 1,
      columns: [2],
      column: 2,
    });
    expect(normalizeHeaderOverrides({ row: -1, column: 2 })).toEqual({ columns: [2], column: 2 });
    expect(normalizeHeaderOverrides({ row: 1.5, column: 'B' })).toEqual({});
    expect(normalizeHeaderOverrides(null)).toBeNull();
    expect(normalizeHeaderOverrides('row 2')).toBeNull();
    expect(normalizeHeaderOverrides([])).toBeNull();
  });

  it('knows when an override assigns nothing', () => {
    expect(isEmptyHeaderOverrides({})).toBe(true);
    expect(isEmptyHeaderOverrides({ row: 1 })).toBe(false);
    expect(isEmptyHeaderOverrides({ column: 0 })).toBe(false);
    // Explicit none is information: it must survive storage.
    expect(isEmptyHeaderOverrides({ rows: [] })).toBe(false);
    expect(isEmptyHeaderOverrides({ columns: [] })).toBe(false);
  });

  it('migrates a legacy single header to its set and dual-writes the first entry', () => {
    // Several tables: the set is the record, and the legacy field
    // carries the first table's header for an older build.
    expect(normalizeHeaderOverrides({ rows: [4, 0, 4], columns: [2] })).toEqual({
      rows: [0, 4],
      row: 0,
      columns: [2],
      column: 2,
    });
    // The set wins over a stale legacy field.
    expect(normalizeHeaderOverrides({ rows: [3], row: 0 })).toEqual({ rows: [3], row: 3 });
    // Explicit none stays explicit none, with no legacy field.
    expect(normalizeHeaderOverrides({ rows: [], columns: [] })).toEqual({ rows: [], columns: [] });
    // Bad entries drop out of a set; a non-array set is dropped.
    expect(normalizeHeaderOverrides({ rows: [1, -1, 'x', 1.5] })).toEqual({ rows: [1], row: 1 });
    expect(normalizeHeaderOverrides({ rows: 'x' })).toEqual({});
    // An explicit-none sheet is kept in the per-sheet map.
    expect(normalizeSpreadsheetHeadersBySheet({ Budget: { rows: [] } })).toEqual({ Budget: { rows: [] } });
  });

  it('normalizes one file’s per-sheet map, dropping empty and invalid sheets but keeping the rest', () => {
    expect(normalizeSpreadsheetHeadersBySheet({ Budget: { row: 1 }, Notes: { column: 2 } })).toEqual({
      Budget: { rows: [1], row: 1 },
      Notes: { columns: [2], column: 2 },
    });
    expect(
      normalizeSpreadsheetHeadersBySheet({ Budget: { row: 1 }, Empty: {}, Bad: { row: -1 }, AlsoBad: 'nope' }),
    ).toEqual({ Budget: { rows: [1], row: 1 } });
    expect(normalizeSpreadsheetHeadersBySheet({ '  ': { row: 1 } })).toEqual({});
    expect(normalizeSpreadsheetHeadersBySheet(null)).toBeNull();
    expect(normalizeSpreadsheetHeadersBySheet([])).toBeNull();
  });

  it('normalizes the whole sidecar, and a corrupt value becomes an empty store instead of failing the load', () => {
    expect(
      normalizeSpreadsheetHeaders({
        'Data/Budget.xlsx': { Budget: { row: 1 } },
        'Data/Other.xlsx': { Only: { column: 0 } },
      }),
    ).toEqual({
      'Data/Budget.xlsx': { Budget: { rows: [1], row: 1 } },
      'Data/Other.xlsx': { Only: { columns: [0], column: 0 } },
    });
    expect(normalizeSpreadsheetHeaders({ 'Data/Budget.xlsx': { Budget: {} } })).toEqual({});
    expect(normalizeSpreadsheetHeaders(null)).toEqual({});
    expect(normalizeSpreadsheetHeaders('corrupt')).toEqual({});
    expect(normalizeSpreadsheetHeaders([])).toEqual({});
  });

  it('knows when a file’s per-sheet map holds nothing worth storing', () => {
    expect(isEmptySpreadsheetHeadersBySheet({})).toBe(true);
    expect(isEmptySpreadsheetHeadersBySheet({ Budget: { row: 1 } })).toBe(false);
  });
  it('duplicates header assignments and dropdowns onto a copied spreadsheet, deep-copied', () => {
    const store = {
      'Data/Budget.xlsx': { Budget: { row: 1, column: 0, dropdowns: { '1:1': { options: ['Open', 'Done'], defaultValue: 'Status' } } } },
      'Data/Other.xlsx': { Only: { column: 2 } },
    };
    const next = copySpreadsheetHeadersStore(store, 'Data/Budget.xlsx', 'Data/Budget copy.xlsx');
    expect(next).toEqual({
      ...store,
      'Data/Budget copy.xlsx': { Budget: { row: 1, column: 0, dropdowns: { '1:1': { options: ['Open', 'Done'], defaultValue: 'Status' } } } },
    });
    // The duplicate is deep: editing it must not leak into the source.
    next!['Data/Budget copy.xlsx'].Budget.dropdowns!['1:1'].options.push('Later');
    expect(store['Data/Budget.xlsx'].Budget.dropdowns['1:1'].options).toEqual(['Open', 'Done']);
  });

  it('re-keys a renamed CSV or grid copy to its new sheet name', () => {
    const store = { 'Data/Budget.csv': { Budget: { row: 2, dropdowns: { '2:0': { options: ['Yes', 'No'], defaultValue: 'Select' } } } } };
    expect(copySpreadsheetHeadersStore(store, 'Data/Budget.csv', 'Archive/Budget copy.csv')).toEqual({
      ...store,
      'Archive/Budget copy.csv': { 'Budget copy': { row: 2, dropdowns: { '2:0': { options: ['Yes', 'No'], defaultValue: 'Select' } } } },
    });
    const gridStore = { 'Plan.grid.md': { Plan: { column: 0 } } };
    expect(copySpreadsheetHeadersStore(gridStore, 'Plan.grid.md', 'Plan copy.grid.md')).toEqual({
      ...gridStore,
      'Plan copy.grid.md': { 'Plan copy': { column: 0 } },
    });
  });

  it('duplicates every entry under a copied folder, and reports no entry as null', () => {
    const store = {
      'Data/Budget.csv': { Budget: { row: 1 } },
      'Data/Nested/Notes.xlsx': { Notes: { column: 1 } },
      'Elsewhere.xlsx': { Sheet: { row: 0 } },
    };
    expect(copySpreadsheetHeadersStore(store, 'Data', 'Data copy')).toEqual({
      ...store,
      'Data copy/Budget.csv': { Budget: { row: 1 } },
      'Data copy/Nested/Notes.xlsx': { Notes: { column: 1 } },
    });
    expect(copySpreadsheetHeadersStore(store, 'Missing.xlsx', 'Copy.xlsx')).toBeNull();
    expect(copySpreadsheetHeadersStore({}, 'Data/Budget.csv', 'Copy.csv')).toBeNull();
  });

  it('keys a Cognitive Tools grid assignment by base name, matching the CSV sheet name', () => {
    expect(gridHeaderSheetName('Data/Budget.csv')).toBe('Budget');
    expect(gridHeaderSheetName('Data/Budget.grid.md')).toBe('Budget');
    expect(gridHeaderSheetName('Budget.GRID.MD')).toBe('Budget');
    expect(gridHeaderSheetName('Data/My Grid.csv')).toBe('My Grid');
    expect(gridHeaderSheetName('Data/.csv')).toBe('Sheet');
  });
});
