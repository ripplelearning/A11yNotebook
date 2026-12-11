import { describe, expect, it } from 'vitest';
import {
  gridHeaderSheetName,
  isEmptyHeaderOverrides,
  isEmptySpreadsheetHeadersBySheet,
  normalizeHeaderOverrides,
  normalizeSpreadsheetHeaders,
  normalizeSpreadsheetHeadersBySheet,
} from '../shared/spreadsheet-headers';

describe('spreadsheet header persistence', () => {
  it('normalizes one sheet’s overrides, dropping unknown keys and bad indexes', () => {
    expect(normalizeHeaderOverrides({ row: 1, column: 2 })).toEqual({ row: 1, column: 2 });
    expect(normalizeHeaderOverrides({ row: 1 })).toEqual({ row: 1 });
    expect(normalizeHeaderOverrides({ column: 0 })).toEqual({ column: 0 });
    expect(normalizeHeaderOverrides({})).toEqual({});
    expect(normalizeHeaderOverrides({ row: 1, column: 2, note: 'x' })).toEqual({ row: 1, column: 2 });
    expect(normalizeHeaderOverrides({ row: -1, column: 2 })).toEqual({ column: 2 });
    expect(normalizeHeaderOverrides({ row: 1.5, column: 'B' })).toEqual({});
    expect(normalizeHeaderOverrides(null)).toBeNull();
    expect(normalizeHeaderOverrides('row 2')).toBeNull();
    expect(normalizeHeaderOverrides([])).toBeNull();
  });

  it('knows when an override assigns nothing', () => {
    expect(isEmptyHeaderOverrides({})).toBe(true);
    expect(isEmptyHeaderOverrides({ row: 1 })).toBe(false);
    expect(isEmptyHeaderOverrides({ column: 0 })).toBe(false);
  });

  it('normalizes one file’s per-sheet map, dropping empty and invalid sheets but keeping the rest', () => {
    expect(normalizeSpreadsheetHeadersBySheet({ Budget: { row: 1 }, Notes: { column: 2 } })).toEqual({
      Budget: { row: 1 },
      Notes: { column: 2 },
    });
    expect(
      normalizeSpreadsheetHeadersBySheet({ Budget: { row: 1 }, Empty: {}, Bad: { row: -1 }, AlsoBad: 'nope' }),
    ).toEqual({ Budget: { row: 1 } });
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
      'Data/Budget.xlsx': { Budget: { row: 1 } },
      'Data/Other.xlsx': { Only: { column: 0 } },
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
  it('keys a Cognitive Tools grid assignment by base name, matching the CSV sheet name', () => {
    expect(gridHeaderSheetName('Data/Budget.csv')).toBe('Budget');
    expect(gridHeaderSheetName('Data/Budget.grid.md')).toBe('Budget');
    expect(gridHeaderSheetName('Budget.GRID.MD')).toBe('Budget');
    expect(gridHeaderSheetName('Data/My Grid.csv')).toBe('My Grid');
    expect(gridHeaderSheetName('Data/.csv')).toBe('Sheet');
  });
});
