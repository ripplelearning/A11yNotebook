import { describe, expect, it } from 'vitest';
import {
  buildHeaderContext,
  buildMergedCellMap,
  canonicalHeaderOverrides,
  cloneHeaderOverrides,
  computedHeadersForCell,
  headerAssignmentAnnouncement,
  headerCellCoordinateId,
  headerCellIdentityIn,
  headerDescriptionIdsIn,
  headerDescriptionSpans,
  resetHeaderOverrides,
  resolveHeaderSets,
  shiftHeaderOverrides,
  toggleHeaderAssignment,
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
});

describe('multiple tables per sheet', () => {
  // Two tables separated by a blank row: row 1 heads rows 2-3, row 5
  // heads row 6. Column A labels the rows of the first table.
  const cells = (grid: string[][]) => grid.map((row) => row.map((text) => ({ text })));
  const twoTables = cells([
    ['Item', 'Cost'],
    ['Rent', '1200'],
    ['Food', '300'],
    ['', ''],
    ['Month', 'Total'],
    ['January', '1500'],
  ]);

  it('resolves header sets: explicit wins, explicit none suppresses auto-detection, legacy migrates', () => {
    expect(resolveHeaderSets(twoTables, {})).toEqual({ headerRows: [0], headerColumns: [0] });
    expect(resolveHeaderSets(twoTables, { rows: [0, 4], columns: [0] })).toEqual({
      headerRows: [0, 4],
      headerColumns: [0],
    });
    expect(resolveHeaderSets(twoTables, { rows: [], columns: [] })).toEqual({
      headerRows: [],
      headerColumns: [],
    });
    expect(resolveHeaderSets(twoTables, { row: 4 })).toEqual({ headerRows: [4], headerColumns: [0] });
    // A set pointing past the sheet falls back to automatic, as the
    // single-header model did; an explicit empty set does not.
    expect(resolveHeaderSets(twoTables, { rows: [99] }).headerRows).toEqual([0]);
    // Grid mode: row 1 is the automatic header row and column A the
    // automatic header column. Explicit none on one axis leaves the
    // other axis automatic; explicit none on both suppresses both.
    expect(resolveHeaderSets(twoTables, {}, 'grid')).toEqual({ headerRows: [0], headerColumns: [0] });
    expect(resolveHeaderSets(twoTables, { rows: [] }, 'grid')).toEqual({ headerRows: [], headerColumns: [0] });
    expect(resolveHeaderSets(twoTables, { columns: [] }, 'grid')).toEqual({ headerRows: [0], headerColumns: [] });
    expect(resolveHeaderSets(twoTables, { rows: [], columns: [] }, 'grid')).toEqual({
      headerRows: [],
      headerColumns: [],
    });
    // An explicit header column replaces the automatic one.
    expect(resolveHeaderSets(twoTables, { columns: [1] }, 'grid')).toEqual({ headerRows: [0], headerColumns: [1] });
  });

  it('canonicalizes with dual-write and deep-clones sets and dropdowns', () => {
    expect(canonicalHeaderOverrides({ row: 2, columns: [3, 1] })).toEqual({
      rows: [2],
      row: 2,
      columns: [1, 3],
      column: 1,
    });
    expect(canonicalHeaderOverrides({ rows: [] })).toEqual({ rows: [] });
    const original = { rows: [0, 4], row: 0, dropdowns: { '1:1': { options: ['Open'], defaultValue: 'Select' } } };
    const clone = cloneHeaderOverrides(original);
    clone.rows!.push(9);
    clone.dropdowns!['1:1'].options.push('Done');
    expect(original.rows).toEqual([0, 4]);
    expect(original.dropdowns['1:1'].options).toEqual(['Open']);
    expect(resetHeaderOverrides(original)).toEqual({
      dropdowns: { '1:1': { options: ['Open'], defaultValue: 'Select' } },
    });
  });

  it('resolves each cell to the nearest header in its own segment', () => {
    const context = buildHeaderContext(twoTables, { rows: [0, 4], columns: [0] });
    // First table data: row 1 and column A head it.
    expect(computedHeadersForCell(context, 1, 1)).toEqual({
      columnHeader: { row: 0, column: 1 },
      rowHeader: { row: 1, column: 0 },
    });
    // Second table data: row 5 heads it, not row 1 across the blank row.
    expect(computedHeadersForCell(context, 5, 1)).toEqual({
      columnHeader: { row: 4, column: 1 },
      rowHeader: { row: 5, column: 0 },
    });
    // The blank separator row has no headers.
    expect(computedHeadersForCell(context, 3, 1)).toEqual({});
    // A header cell gets only its perpendicular header; the
    // intersection gets neither.
    expect(computedHeadersForCell(context, 4, 1)).toEqual({ rowHeader: { row: 4, column: 0 } });
    expect(computedHeadersForCell(context, 5, 0)).toEqual({ columnHeader: { row: 4, column: 0 } });
    expect(computedHeadersForCell(context, 0, 0)).toEqual({});
    expect(computedHeadersForCell(context, 4, 0)).toEqual({});
  });

  it('describes headers on single- and multi-table sheets alike, with no scope identity', () => {
    // The December 29, 2026 retest A/B: describedby spoke, native
    // scope association did not. Header identity therefore carries
    // role and id only — no scope on any sheet — and every data
    // cell describes its computed headers.
    const single = buildHeaderContext(twoTables.slice(0, 3), {});
    expect(headerCellIdentityIn(single, 0, 1, 'g')).toEqual({
      role: 'columnheader',
      id: 'g-header-0-1',
    });
    expect(headerCellIdentityIn(single, 1, 0, 'g')).toEqual({
      role: 'rowheader',
      id: 'g-header-1-0',
    });
    expect(headerCellIdentityIn(single, 0, 0, 'g')).toEqual({ role: 'columnheader', id: 'g-header-0-0' });
    const getText = (row: number, column: number) => twoTables[row]?.[column]?.text ?? '';
    expect(headerDescriptionIdsIn(single, 1, 1, 'g', null)).toEqual(['g-desc-column-0-1', 'g-desc-row-1-0']);
    const singleSpans = headerDescriptionSpans(single, 3, 2, 'g', getText);
    expect(singleSpans).toContainEqual({ id: 'g-desc-column-0-1', text: 'Column header: Cost' });
    expect(singleSpans).toContainEqual({ id: 'g-desc-row-1-0', text: 'Row header: Rent' });
    // One header row but a second table below a blank row: the
    // lower table's cells describe the coordinate fallback for the
    // withheld column association, never the first table's header
    // across the separator.
    const over = buildHeaderContext(twoTables, { rows: [0], columns: [0] });
    expect(headerDescriptionIdsIn(over, 1, 1, 'g', null)).toEqual(['g-desc-column-0-1', 'g-desc-row-1-0']);
    expect(headerDescriptionIdsIn(over, 5, 1, 'g', null)).toEqual(['g-desc-column-coordinate-1', 'g-desc-row-5-0']);
    // The blank separator row describes its coordinates.
    expect(headerDescriptionIdsIn(over, 3, 1, 'g', null)).toEqual([
      'g-desc-column-coordinate-1',
      'g-desc-row-coordinate-3',
    ]);
    const spans = headerDescriptionSpans(over, 6, 2, 'g', getText);
    expect(spans).toContainEqual({ id: 'g-desc-column-0-1', text: 'Column header: Cost' });
    expect(spans).toContainEqual({ id: 'g-desc-row-1-0', text: 'Row header: Rent' });
    expect(spans).toContainEqual({ id: 'g-desc-column-coordinate-1', text: 'Column B' });
    expect(spans).toContainEqual({ id: 'g-desc-row-coordinate-3', text: 'Row 4' });
  });

  it('treats an assigned empty interior row as a header, not a separator', () => {
    const grid = cells([
      ['Item', 'Cost'],
      ['Rent', '1200'],
      ['', ''],
      ['Food', '300'],
    ]);
    const context = buildHeaderContext(grid, { rows: [0, 2], columns: [] });
    expect(context.isBlankRow(2)).toBe(false);
    expect(computedHeadersForCell(context, 3, 1)).toEqual({ columnHeader: { row: 2, column: 1 } });
    expect(headerCellIdentityIn(context, 2, 1, 'g')?.role).toBe('columnheader');
  });

  it('nearest header wins when two headers share one segment', () => {
    const grid = cells([
      ['Item', 'Cost'],
      ['Rent', '1200'],
      ['Subtotal', '1200'],
      ['Food', '300'],
    ]);
    const context = buildHeaderContext(grid, { rows: [0, 2], columns: [] });
    expect(computedHeadersForCell(context, 1, 1).columnHeader).toEqual({ row: 0, column: 1 });
    expect(computedHeadersForCell(context, 3, 1).columnHeader).toEqual({ row: 2, column: 1 });
    // Cells above the first header row have no column header.
    const below = buildHeaderContext(grid, { rows: [2], columns: [] });
    expect(computedHeadersForCell(below, 1, 1)).toEqual({});
  });

  it('side-by-side tables: a blank column separates header columns', () => {
    const grid = cells([
      ['Item', 'Cost', '', 'Month', 'Total'],
      ['Rent', '1200', '', 'January', '1500'],
    ]);
    const context = buildHeaderContext(grid, { rows: [0], columns: [0, 3] });
    expect(computedHeadersForCell(context, 1, 4)).toEqual({
      columnHeader: { row: 0, column: 4 },
      rowHeader: { row: 1, column: 3 },
    });
    expect(computedHeadersForCell(context, 1, 2)).toEqual({});
    expect(headerCellCoordinateId(0, 4, 'g')).toBe('g-header-0-4');
  });

  it('toggle adds keeping existing headers, materializes the automatic header, and removes on repeat', () => {
    // First assignment materializes the automatic row 1 so it is not stripped.
    const added = toggleHeaderAssignment({}, 'row', 4, [0]);
    expect(added).toEqual({ overrides: { rows: [0, 4], row: 0 }, added: true, result: [0, 4] });
    // The other axis is not materialized.
    expect(added.overrides.columns).toBeUndefined();
    // Pressing again on a header row removes just that one.
    const removed = toggleHeaderAssignment(added.overrides, 'row', 4, [0, 4]);
    expect(removed).toEqual({ overrides: { rows: [0], row: 0 }, added: false, result: [0] });
    // Removing the last header leaves explicit none, not automatic.
    const none = toggleHeaderAssignment(removed.overrides, 'row', 0, [0]);
    expect(none.overrides).toEqual({ rows: [] });
    expect(resolveHeaderSets(twoTables, none.overrides).headerRows).toEqual([]);
    // Dropdowns ride along.
    const withDropdowns = toggleHeaderAssignment(
      { dropdowns: { '1:1': { options: ['Open'], defaultValue: 'Select' } } },
      'column',
      1,
      [0],
    );
    expect(withDropdowns.overrides).toEqual({
      columns: [0, 1],
      column: 0,
      dropdowns: { '1:1': { options: ['Open'], defaultValue: 'Select' } },
    });
  });

  it('announces add and remove listing the headers in force', () => {
    expect(headerAssignmentAnnouncement('row', 4, true, [0, 4])).toBe(
      'Row 5 is now a header row. Header rows are rows 1 and 5.',
    );
    expect(headerAssignmentAnnouncement('row', 0, true, [0])).toBe('Row 1 is now the header row.');
    expect(headerAssignmentAnnouncement('row', 4, false, [0])).toBe(
      'Row 5 is no longer a header row. Row 1 is the header row.',
    );
    expect(headerAssignmentAnnouncement('row', 0, false, [])).toBe(
      'Row 1 is no longer a header row. There are no header rows.',
    );
    expect(headerAssignmentAnnouncement('column', 1, true, [0, 1])).toBe(
      'Column B is now a header column. Header columns are columns A and B.',
    );
    expect(headerAssignmentAnnouncement('column', 1, false, [0, 2])).toBe(
      'Column B is no longer a header column. Header columns are columns A and C.',
    );
    expect(headerAssignmentAnnouncement('column', 0, false, [])).toBe(
      'Column A is no longer a header column. There are no header columns.',
    );
  });

  it('shifts sets on insert and delete at every position', () => {
    const overrides = { rows: [0, 4], row: 0, columns: [0, 3], column: 0 };
    expect(shiftHeaderOverrides(overrides, 'row', 0, 'insert')).toEqual({
      rows: [1, 5],
      row: 1,
      columns: [0, 3],
      column: 0,
    });
    expect(shiftHeaderOverrides(overrides, 'row', 4, 'insert').rows).toEqual([0, 5]);
    expect(shiftHeaderOverrides(overrides, 'column', 1, 'delete').columns).toEqual([0, 2]);
    // Deleting a header line removes just that entry.
    expect(shiftHeaderOverrides(overrides, 'row', 4, 'delete').rows).toEqual([0]);
    // Deleting the last explicit header returns the axis to automatic.
    expect(shiftHeaderOverrides({ rows: [2], row: 2 }, 'row', 2, 'delete')).toEqual({});
    // Explicit none stays explicit none; unset stays unset.
    expect(shiftHeaderOverrides({ rows: [] }, 'row', 0, 'insert')).toEqual({ rows: [] });
    expect(shiftHeaderOverrides({}, 'row', 0, 'insert')).toEqual({});
    expect(shiftHeaderOverrides({ rows: [] }, 'row', 0, 'delete')).toEqual({ rows: [] });
  });
});

describe('changed-only header descriptions', () => {
  const cells = (grid: string[][]) => grid.map((row) => row.map((text) => ({ text })));
  const budget = cells([
    ['Item', 'Cost', 'Note'],
    ['Rent', '1200', 'x'],
    ['Food', '300', 'y'],
  ]);
  const context = buildHeaderContext(budget, {});
  const described = (
    ctx: ReturnType<typeof buildHeaderContext>,
    grid: ReturnType<typeof cells>,
    row: number,
    column: number,
    previous: { row: number; column: number } | null,
  ): string[] => {
    const spans = new Map(
      headerDescriptionSpans(ctx, grid.length, grid[0]?.length ?? 0, 'g', (r, c) => grid[r]?.[c]?.text ?? '').map(
        (span) => [span.id, span.text],
      ),
    );
    return headerDescriptionIdsIn(ctx, row, column, 'g', previous).map((id) => spans.get(id) ?? `missing:${id}`);
  };
  const at = (row: number, column: number) => ({ row, column });

  it('speaks only the header that changed: across, down, diagonal, first focus', () => {
    // Across: new column header only.
    expect(described(context, budget, 1, 2, at(1, 1))).toEqual(['Column header: Note']);
    expect(described(context, budget, 1, 1, at(1, 0))).toEqual(['Column header: Cost']);
    // Down: new row header only.
    expect(described(context, budget, 2, 1, at(1, 1))).toEqual(['Row header: Food']);
    // Diagonal: both changed.
    expect(described(context, budget, 2, 2, at(1, 1))).toEqual(['Column header: Note', 'Row header: Food']);
    // First focus / fresh arrival: both.
    expect(described(context, budget, 1, 1, null)).toEqual(['Column header: Cost', 'Row header: Rent']);
    // No move: nothing changed.
    expect(described(context, budget, 1, 1, at(1, 1))).toEqual([]);
    // Entering the data from a header does not repeat that header.
    expect(described(context, budget, 1, 1, at(0, 1))).toEqual(['Row header: Rent']);
    expect(described(context, budget, 1, 1, at(1, 0))).toEqual(['Column header: Cost']);
    // Moving along a header line: the perpendicular header is
    // unchanged, so only the flag span in the view describes it.
    expect(described(context, budget, 0, 1, at(0, 0))).toEqual([]);
    expect(described(context, budget, 1, 0, at(0, 0))).toEqual([]);
    // A header cell arriving fresh describes its perpendicular header.
    expect(described(context, budget, 0, 1, null)).toEqual(['Row header: Item']);
    expect(described(context, budget, 1, 0, null)).toEqual(['Column header: Item']);
    expect(described(context, budget, 0, 0, null)).toEqual([]);
  });

  it('speaks the header cell coordinate for an empty header', () => {
    const emptyColumn = cells([
      ['Item', ''],
      ['Rent', '1200'],
    ]);
    const columnContext = buildHeaderContext(emptyColumn, {});
    expect(described(columnContext, emptyColumn, 1, 1, null)).toEqual(['Column header: B1', 'Row header: Rent']);
    expect(described(columnContext, emptyColumn, 1, 1, at(1, 0))).toEqual(['Column header: B1']);
    const emptyRow = cells([
      ['Item', 'Cost'],
      ['', '1200'],
    ]);
    const rowContext = buildHeaderContext(emptyRow, {});
    expect(described(rowContext, emptyRow, 1, 1, null)).toEqual(['Column header: Cost', 'Row header: A2']);
    expect(described(rowContext, emptyRow, 1, 1, at(0, 1))).toEqual(['Row header: A2']);
  });

  it('speaks a new segment header identity even on a single-axis jump', () => {
    const twoTables = cells([
      ['Item', 'Cost'],
      ['Rent', '1200'],
      ['', ''],
      ['Month', 'Total'],
      ['January', '1500'],
    ]);
    const multi = buildHeaderContext(twoTables, { rows: [0, 3], columns: [0] });
    // Same column, second table: both headers are new identities.
    expect(described(multi, twoTables, 4, 1, at(1, 1))).toEqual(['Column header: Total', 'Row header: January']);
    // Down through the separator: coordinates on the separator row,
    // then the second table's row header entering its header row.
    expect(described(multi, twoTables, 2, 1, at(1, 1))).toEqual(['Column B', 'Row 3']);
    expect(described(multi, twoTables, 3, 1, at(2, 1))).toEqual(['Row header: Month']);
    expect(described(multi, twoTables, 4, 1, at(3, 1))).toEqual(['Row header: January']);
    const sideBySide = cells([
      ['Item', 'Cost', '', 'Month', 'Total'],
      ['Rent', '1200', '', 'January', '1500'],
    ]);
    const side = buildHeaderContext(sideBySide, { rows: [0], columns: [0, 3] });
    // Same row, side-by-side table: both headers are new identities.
    expect(described(side, sideBySide, 1, 4, at(1, 1))).toEqual(['Column header: Total', 'Row header: January']);
  });

  it('withholds association across an inserted blank column and speaks coordinates instead', () => {
    // The shape after Insert column to the left of Cost: the blank
    // column B is a separator, so cells in column C keep their
    // column header but lose the row header association until the
    // blank column is filled or assigned. The row coordinate speaks
    // instead, so moving there is never silent about the row.
    const inserted = cells([
      ['Item', '', 'Cost'],
      ['Rent', '', '1200'],
      ['Food', '', '300'],
    ]);
    const ctx = buildHeaderContext(inserted, {});
    expect(described(ctx, inserted, 1, 2, null)).toEqual(['Column header: Cost', 'Row 2']);
    expect(described(ctx, inserted, 1, 1, at(1, 0))).toEqual(['Column B']);
    expect(described(ctx, inserted, 1, 2, at(1, 1))).toEqual(['Column header: Cost']);
    expect(described(ctx, inserted, 2, 2, at(1, 2))).toEqual(['Row 3']);
    // Filling the blank column ends the separation: the row header
    // association returns.
    const filled = cells([
      ['Item', 'Qty', 'Cost'],
      ['Rent', '1', '1200'],
    ]);
    const filledContext = buildHeaderContext(filled, {});
    expect(described(filledContext, filled, 1, 2, null)).toEqual(['Column header: Cost', 'Row header: Rent']);
  });

  it('describes nothing on an axis with no headers', () => {
    const none = buildHeaderContext(budget, { rows: [], columns: [] });
    expect(described(none, budget, 1, 1, null)).toEqual([]);
    const rowOnly = buildHeaderContext(budget, { rows: [0], columns: [] });
    expect(described(rowOnly, budget, 1, 1, null)).toEqual(['Column header: Cost']);
    // Down with no row-header axis: the column header did not
    // change, so nothing describes.
    expect(described(rowOnly, budget, 2, 1, at(1, 1))).toEqual([]);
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
    expect(parseTabSeparated('A\t\tC\n\nD\tE\tF')).toEqual([['A', '', 'C'], [''], ['D', 'E', 'F']]);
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
