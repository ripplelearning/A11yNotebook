import { describe, expect, it } from 'vitest';
import {
  buildMergedCellMap,
  cellReference,
  clampPosition,
  describeCell,
  describeSelection,
  detectHeaderColumn,
  detectHeaderRow,
  headerCellId,
  headerCellIdentity,
  headerDescription,
  headerFlags,
  headersForCell,
  isCellInSelection,
  moveActive,
  moveBlock,
  movePage,
  moveToEdge,
  normalizeSelection,
  parseTabSeparated,
  resolveHeaders,
  resolvePosition,
  selectionCellCount,
  serializeRange,
  type GridSelection,
} from '../shared/spreadsheet-grid';

const BOUNDS = { rowCount: 5, columnCount: 4 };
const EMPTY_MERGED = buildMergedCellMap([]);

function selection(row: number, column: number): GridSelection {
  return { anchor: { row, column }, active: { row, column } };
}

describe('merged cell map', () => {
  it('records anchors and covered cells, and ignores bad ranges', () => {
    const map = buildMergedCellMap(['A1:B2', 'D4', 'bogus']);
    expect(map.anchors.get('0:0')).toEqual({ anchor: { row: 0, column: 0 }, rowSpan: 2, columnSpan: 2 });
    expect(map.covered.get('0:1')).toEqual({ row: 0, column: 0 });
    expect(map.covered.get('1:1')).toEqual({ row: 0, column: 0 });
    expect(map.covered.has('0:0')).toBe(false);
    expect(map.anchors.get('3:3')).toEqual({ anchor: { row: 3, column: 3 }, rowSpan: 1, columnSpan: 1 });
    expect(map.anchors.size).toBe(2);
  });

  it('resolves a covered cell to its anchor and leaves other cells alone', () => {
    const map = buildMergedCellMap(['B2:C3']);
    expect(resolvePosition(map, 2, 2)).toEqual({ row: 1, column: 1 });
    expect(resolvePosition(map, 1, 1)).toEqual({ row: 1, column: 1 });
    expect(resolvePosition(map, 0, 0)).toEqual({ row: 0, column: 0 });
  });
});

describe('clamping', () => {
  it('clamps to the used rectangle and to 0,0 for an empty sheet', () => {
    expect(clampPosition(9, 9, BOUNDS)).toEqual({ row: 4, column: 3 });
    expect(clampPosition(-2, -1, BOUNDS)).toEqual({ row: 0, column: 0 });
    expect(clampPosition(3, 3, { rowCount: 0, columnCount: 0 })).toEqual({ row: 0, column: 0 });
  });
});

describe('arrow movement', () => {
  it('moves one cell and collapses the selection', () => {
    expect(moveActive(selection(1, 1), 'right', BOUNDS, EMPTY_MERGED, false)).toEqual(selection(1, 2));
    expect(moveActive(selection(1, 1), 'up', BOUNDS, EMPTY_MERGED, false)).toEqual(selection(0, 1));
  });

  it('stops at the edges instead of leaving the sheet', () => {
    expect(moveActive(selection(0, 0), 'up', BOUNDS, EMPTY_MERGED, false)).toEqual(selection(0, 0));
    expect(moveActive(selection(4, 3), 'right', BOUNDS, EMPTY_MERGED, false)).toEqual(selection(4, 3));
  });

  it('keeps the anchor when extending, and collapses it on a plain move', () => {
    const extended = moveActive(selection(1, 1), 'right', BOUNDS, EMPTY_MERGED, true);
    expect(extended).toEqual({ anchor: { row: 1, column: 1 }, active: { row: 1, column: 2 } });
    const collapsed = moveActive(extended, 'down', BOUNDS, EMPTY_MERGED, false);
    expect(collapsed).toEqual(selection(2, 2));
  });

  it('skips over merged cells instead of stopping on a covered cell', () => {
    const map = buildMergedCellMap(['A1:B1', 'C2:C3']);
    // Right from the A1:B1 anchor lands on C1, past the span.
    expect(moveActive(selection(0, 0), 'right', BOUNDS, map, false)).toEqual(selection(0, 2));
    // Left from C1 lands on the A1 anchor, not on covered B1.
    expect(moveActive(selection(0, 2), 'left', BOUNDS, map, false)).toEqual(selection(0, 0));
    // Down from the C2:C3 anchor lands on C4, past the span.
    expect(moveActive(selection(1, 2), 'down', BOUNDS, map, false)).toEqual(selection(3, 2));
    // Down into the merge from above lands on its anchor.
    expect(moveActive(selection(0, 2), 'down', BOUNDS, map, false)).toEqual(selection(1, 2));
  });
});

describe('edge and page movement', () => {
  it('jumps within the row and to the first and last cells of the bounds', () => {
    expect(moveToEdge(selection(2, 2), 'home', BOUNDS, EMPTY_MERGED, false)).toEqual(selection(2, 0));
    expect(moveToEdge(selection(2, 2), 'end', BOUNDS, EMPTY_MERGED, false)).toEqual(selection(2, 3));
    expect(moveToEdge(selection(2, 2), 'first-cell', BOUNDS, EMPTY_MERGED, false)).toEqual(selection(0, 0));
    expect(moveToEdge(selection(2, 2), 'last-cell', BOUNDS, EMPTY_MERGED, false)).toEqual(selection(4, 3));
  });

  it('moves by the visible page and clamps at the ends', () => {
    expect(movePage(selection(0, 1), 'down', 2, BOUNDS, EMPTY_MERGED, false)).toEqual(selection(2, 1));
    expect(movePage(selection(4, 1), 'down', 2, BOUNDS, EMPTY_MERGED, false)).toEqual(selection(4, 1));
    expect(movePage(selection(1, 1), 'up', 2, BOUNDS, EMPTY_MERGED, false)).toEqual(selection(0, 1));
  });
});

describe('selection shape', () => {
  it('normalizes a backwards range and counts its cells', () => {
    const range = normalizeSelection({ anchor: { row: 3, column: 3 }, active: { row: 1, column: 1 } });
    expect(range).toEqual({ startRow: 1, endRow: 3, startColumn: 1, endColumn: 3 });
    expect(selectionCellCount({ anchor: { row: 3, column: 3 }, active: { row: 1, column: 1 } })).toBe(9);
    expect(isCellInSelection({ anchor: { row: 1, column: 1 }, active: { row: 3, column: 3 } }, 2, 2)).toBe(true);
    expect(isCellInSelection({ anchor: { row: 1, column: 1 }, active: { row: 3, column: 3 } }, 0, 0)).toBe(false);
  });
});

describe('block jumps', () => {
  // Row 1: A, B, C filled. Row 2: B, C filled. Row 3: empty. Row 4: A filled. Row 5: empty.
  const filled = new Set(['0:0', '0:1', '0:2', '1:1', '1:2', '3:0']);
  const isNonEmpty = (row: number, column: number) => filled.has(`${row}:${column}`);

  it('lands on the end of the current block when the neighbour is filled', () => {
    expect(moveBlock(selection(0, 0), 'right', BOUNDS, EMPTY_MERGED, isNonEmpty, false)).toEqual(selection(0, 2));
    expect(moveBlock(selection(1, 1), 'right', BOUNDS, EMPTY_MERGED, isNonEmpty, false)).toEqual(selection(1, 2));
    expect(moveBlock(selection(0, 2), 'left', BOUNDS, EMPTY_MERGED, isNonEmpty, false)).toEqual(selection(0, 0));
  });

  it('lands on the start of the next block past a gap, or the edge when there is none', () => {
    expect(moveBlock(selection(0, 0), 'down', BOUNDS, EMPTY_MERGED, isNonEmpty, false)).toEqual(selection(3, 0));
    expect(moveBlock(selection(0, 2), 'right', BOUNDS, EMPTY_MERGED, isNonEmpty, false)).toEqual(selection(0, 3));
    expect(moveBlock(selection(3, 0), 'down', BOUNDS, EMPTY_MERGED, isNonEmpty, false)).toEqual(selection(4, 0));
    expect(moveBlock(selection(4, 3), 'up', BOUNDS, EMPTY_MERGED, isNonEmpty, false)).toEqual(selection(0, 3));
  });

  it('lands on the first filled cell from an empty cell', () => {
    expect(moveBlock(selection(1, 0), 'right', BOUNDS, EMPTY_MERGED, isNonEmpty, false)).toEqual(selection(1, 1));
    expect(moveBlock(selection(0, 3), 'left', BOUNDS, EMPTY_MERGED, isNonEmpty, false)).toEqual(selection(0, 2));
  });

  it('stays put at the edge and keeps the anchor when extending', () => {
    expect(moveBlock(selection(0, 3), 'right', BOUNDS, EMPTY_MERGED, isNonEmpty, false)).toEqual(selection(0, 3));
    expect(moveBlock(selection(0, 0), 'right', BOUNDS, EMPTY_MERGED, isNonEmpty, true)).toEqual({
      anchor: { row: 0, column: 0 },
      active: { row: 0, column: 2 },
    });
  });

  it('steps past a merged anchor instead of landing on a covered cell', () => {
    const map = buildMergedCellMap(['A1:B1']);
    const mergedFilled = (row: number, column: number) => row === 0 && (column === 0 || column === 2);
    expect(moveBlock(selection(0, 0), 'right', BOUNDS, map, mergedFilled, false)).toEqual(selection(0, 2));
  });
});

describe('accessible names', () => {
  it('names a plain cell, an empty cell, and a formula cell value first, then the coordinate', () => {
    expect(describeCell(0, 0, { text: 'Rent' }, EMPTY_MERGED)).toBe('Rent, A1');
    expect(describeCell(1, 1, { text: '' }, EMPTY_MERGED)).toBe('empty, B2');
    expect(describeCell(2, 1, { text: '1500', formula: 'SUM(B1:B2)' }, EMPTY_MERGED)).toBe('1500, B3, formula');
  });

  it('says how far a merged cell spans, after the coordinate', () => {
    const map = buildMergedCellMap(['A1:B2', 'D1:E1', 'A4:A5']);
    expect(describeCell(0, 0, { text: 'Title' }, map)).toBe('Title, A1, merged across 2 columns and 2 rows');
    expect(describeCell(0, 3, { text: 'Head' }, map)).toBe('Head, D1, merged across 2 columns');
    expect(describeCell(3, 0, { text: 'Notes' }, map)).toBe('Notes, A4, merged across 2 rows');
  });

  it('describes a single cell and a range in plain language', () => {
    expect(describeSelection(selection(1, 1))).toBe('B2');
    expect(describeSelection({ anchor: { row: 1, column: 1 }, active: { row: 3, column: 3 } })).toBe(
      'B2 to D4, 3 rows by 3 columns',
    );
    expect(describeSelection({ anchor: { row: 0, column: 0 }, active: { row: 0, column: 2 } })).toBe(
      'A1 to C1, 1 row by 3 columns',
    );
  });

  it('names cells past Z with Excel-style letters, never restarting at A', () => {
    // The 1.9.34 retest: a Tab-grown column past the 50-column blank
    // sheet must read AY1, AZ1, BA1 — the letters continue past Z so a
    // coordinate is never ambiguous with an earlier column.
    expect(cellReference(0, 26)).toBe('AA1');
    expect(cellReference(0, 27)).toBe('AB1');
    expect(cellReference(0, 50)).toBe('AY1');
    expect(cellReference(0, 51)).toBe('AZ1');
    expect(cellReference(0, 52)).toBe('BA1');
    expect(cellReference(0, 53)).toBe('BB1');
    expect(cellReference(0, 702)).toBe('AAA1');
    expect(cellReference(0, 703)).toBe('AAB1');
    expect(describeCell(0, 26, { text: '' }, EMPTY_MERGED)).toBe('empty, AA1');
    expect(describeCell(0, 50, { text: '' }, EMPTY_MERGED)).toBe('empty, AY1');
    expect(describeCell(0, 52, { text: 'Total' }, EMPTY_MERGED)).toBe('Total, BA1');
    expect(describeCell(0, 702, { text: '' }, EMPTY_MERGED)).toBe('empty, AAA1');
    expect(describeSelection({ anchor: { row: 0, column: 25 }, active: { row: 0, column: 27 } })).toBe(
      'Z1 to AB1, 1 row by 3 columns',
    );
    expect(describeSelection({ anchor: { row: 0, column: 49 }, active: { row: 0, column: 52 } })).toBe(
      'AX1 to BA1, 1 row by 4 columns',
    );
  });
});

describe('header detection', () => {
  // A sheet like Tristen's: row 1 labels the columns, column A labels
  // the rows, and the data starts below and beside them.
  const rows = [
    [{ text: 'SC ID' }, { text: 'Conformance Level' }, { text: 'Note' }],
    [{ text: '1.1.1 Non-text Content' }, { text: 'Pass' }, { text: '' }],
    [{ text: '1.2.1 Audio-only' }, { text: '' }, { text: '' }],
  ];

  it('detects the first row and column holding any text', () => {
    expect(detectHeaderRow(rows)).toBe(0);
    expect(detectHeaderColumn(rows)).toBe(0);
  });

  it('skips leading empty rows and columns, and whitespace-only cells do not count', () => {
    const sparse = [
      [{ text: '' }, { text: '  ' }],
      [{ text: '' }, { text: 'Head' }],
      [{ text: 'Side' }, { text: '' }],
    ];
    expect(detectHeaderRow(sparse)).toBe(1);
    expect(detectHeaderColumn(sparse)).toBe(0);
    expect(detectHeaderRow([])).toBeUndefined();
    expect(detectHeaderColumn([[{ text: '' }, { text: ' ' }]])).toBeUndefined();
  });

  it('prefers a re-assigned header row and column, and falls back to automatic when one no longer exists', () => {
    expect(resolveHeaders(rows, { row: 2, column: 1 })).toEqual({ headerRow: 2, headerColumn: 1 });
    expect(resolveHeaders(rows, { row: 9, column: 9 })).toEqual({ headerRow: 0, headerColumn: 0 });
    expect(resolveHeaders(rows, {})).toEqual({ headerRow: 0, headerColumn: 0 });
    expect(resolveHeaders([], { row: 0, column: 0 })).toEqual({ headerRow: undefined, headerColumn: undefined });
  });

  it('identifies header-row cells as column headers, header-column cells as row headers, and the corner as both', () => {
    expect(headerFlags(0, 0, 0, 1)).toEqual({ columnHeader: true, rowHeader: false });
    expect(headerFlags(0, 0, 1, 0)).toEqual({ columnHeader: false, rowHeader: true });
    expect(headerFlags(0, 0, 0, 0)).toEqual({ columnHeader: true, rowHeader: true });
    expect(headerFlags(0, 0, 1, 1)).toEqual({ columnHeader: false, rowHeader: false });
    expect(headerDescription(0, 0, 0, 1)).toBe('Column header');
    expect(headerDescription(0, 0, 1, 0)).toBe('Row header');
    expect(headerDescription(0, 0, 0, 0)).toBe('Column header, Row header');
    expect(headerDescription(0, 0, 1, 1)).toBeUndefined();
    expect(headerDescription(undefined, undefined, 0, 0)).toBeUndefined();
  });

  it('gives header cells a columnheader or rowheader role and id, with the corner as a columnheader', () => {
    expect(headerCellIdentity(0, 0, 0, 1, 'grid')).toEqual({
      role: 'columnheader',
      id: 'grid-column-header-1',
    });
    expect(headerCellIdentity(0, 0, 1, 0, 'grid')).toEqual({
      role: 'rowheader',
      id: 'grid-row-header-1',
    });
    expect(headerCellIdentity(0, 0, 0, 0, 'grid')).toEqual({
      role: 'columnheader',
      id: 'grid-column-header-0',
    });
    expect(headerCellIdentity(0, 0, 1, 1, 'grid')).toBeNull();
    expect(headerCellIdentity(undefined, undefined, 0, 0, 'grid')).toBeNull();
    expect(headerCellId('column', 2, 'grid')).toBe('grid-column-header-2');
    expect(headerCellId('row', 2, 'grid')).toBe('grid-row-header-2');
  });

  it('points each data cell at the header cells that head it, through the corner for the other direction', () => {
    // A data cell points at its column header and its row header.
    expect(headersForCell(1, 1, 0, 0, 'grid')).toBe('grid-column-header-1 grid-row-header-1');
    expect(headersForCell(2, 0, 0, 0, 'grid')).toBe('grid-column-header-0');
    expect(headersForCell(0, 2, 0, 0, 'grid')).toBe('grid-column-header-0');
    // The corner heads both directions, so it points nowhere.
    expect(headersForCell(0, 0, 0, 0, 'grid')).toBeUndefined();
    // With no header column, only the column header is pointed at.
    expect(headersForCell(1, 1, 0, undefined, 'grid')).toBe('grid-column-header-1');
    expect(headersForCell(0, 1, 0, undefined, 'grid')).toBeUndefined();
    // With no headers at all, nothing is pointed at.
    expect(headersForCell(1, 1, undefined, undefined, 'grid')).toBeUndefined();
  });
});

describe('tab-separated copy and paste', () => {
  const grid: string[][] = [
    ['Rent', '1200', ''],
    ['Food', '300', 'Note'],
  ];
  const getText = (row: number, column: number) => grid[row]?.[column] ?? '';

  it('serializes a range with tabs and newlines, keeping empty fields', () => {
    expect(serializeRange(selection(0, 0), getText)).toBe('Rent');
    expect(serializeRange({ anchor: { row: 0, column: 0 }, active: { row: 0, column: 2 } }, getText)).toBe(
      'Rent\t1200\t',
    );
    expect(serializeRange({ anchor: { row: 0, column: 0 }, active: { row: 1, column: 1 } }, getText)).toBe(
      'Rent\t1200\nFood\t300',
    );
    // A backwards selection serializes in reading order.
    expect(serializeRange({ anchor: { row: 1, column: 1 }, active: { row: 0, column: 0 } }, getText)).toBe(
      'Rent\t1200\nFood\t300',
    );
  });

  it('parses tab-separated text, dropping one trailing terminator but keeping inner gaps', () => {
    expect(parseTabSeparated('Rent\t1200\nFood\t300')).toEqual([
      ['Rent', '1200'],
      ['Food', '300'],
    ]);
    expect(parseTabSeparated('Rent\t1200\r\nFood\t300\r\n')).toEqual([
      ['Rent', '1200'],
      ['Food', '300'],
    ]);
    expect(parseTabSeparated('A\t\tC\n\nD\tE\tF')).toEqual([
      ['A', '', 'C'],
      [''],
      ['D', 'E', 'F'],
    ]);
    expect(parseTabSeparated('Only')).toEqual([['Only']]);
  });

  it('round-trips a range through serialize and parse', () => {
    const range = { anchor: { row: 0, column: 0 }, active: { row: 1, column: 2 } };
    expect(parseTabSeparated(serializeRange(range, getText))).toEqual([
      ['Rent', '1200', ''],
      ['Food', '300', 'Note'],
    ]);
  });
});
