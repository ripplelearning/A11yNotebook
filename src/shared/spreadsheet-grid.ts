// Shared spreadsheet grid model: navigation, selection, and the
// accessible names for cells. Pure functions with no DOM dependency, so
// the unit tests exercise the same movement the view uses.
//
// Coordinates are 0-based: row 0 is row 1 on screen, column 0 is A.
// The selection is an anchor (where a range started) plus the active
// cell (where it ends); a plain move collapses both to the new cell.
import { columnLabel, parseCellReference, type SpreadsheetCell } from './spreadsheet';
import type { SpreadsheetDropdowns } from './spreadsheet-dropdowns';

export interface GridPosition {
  row: number;
  column: number;
}

export interface GridSelection {
  anchor: GridPosition;
  active: GridPosition;
}

export interface GridBounds {
  rowCount: number;
  columnCount: number;
}

export interface MergedRange {
  anchor: GridPosition;
  rowSpan: number;
  columnSpan: number;
}

/** Merged-range lookup built from a sheet's mergedCells list. */
export interface MergedCellMap {
  /** Merged range by "row:column" key of its anchor cell. */
  anchors: Map<string, MergedRange>;
  /** Anchor position by "row:column" key of every covered (non-anchor) cell. */
  covered: Map<string, GridPosition>;
}

function key(row: number, column: number): string {
  return `${row}:${column}`;
}

export function buildMergedCellMap(mergedCells: string[]): MergedCellMap {
  const anchors = new Map<string, MergedRange>();
  const covered = new Map<string, GridPosition>();
  for (const range of mergedCells) {
    const [start, end] = range.split(':');
    const from = parseCellReference(start);
    const to = end ? parseCellReference(end) : from;
    if (!from || !to) continue;
    const anchor = { row: from.row, column: from.column };
    anchors.set(key(from.row, from.column), {
      anchor,
      rowSpan: to.row - from.row + 1,
      columnSpan: to.column - from.column + 1,
    });
    for (let row = from.row; row <= to.row; row += 1) {
      for (let column = from.column; column <= to.column; column += 1) {
        if (row !== from.row || column !== from.column) covered.set(key(row, column), anchor);
      }
    }
  }
  return { anchors, covered };
}

/** The merged range anchored at this cell, when the cell is an anchor. */
export function mergedRangeAt(map: MergedCellMap, row: number, column: number): MergedRange | undefined {
  return map.anchors.get(key(row, column));
}

/** A covered cell resolves to its merge anchor; any other cell resolves to itself. */
export function resolvePosition(map: MergedCellMap, row: number, column: number): GridPosition {
  return map.covered.get(key(row, column)) ?? { row, column };
}

export function clampPosition(row: number, column: number, bounds: GridBounds): GridPosition {
  return {
    row: Math.max(0, Math.min(row, Math.max(0, bounds.rowCount - 1))),
    column: Math.max(0, Math.min(column, Math.max(0, bounds.columnCount - 1))),
  };
}

export function normalizeSelection(selection: GridSelection): {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
} {
  return {
    startRow: Math.min(selection.anchor.row, selection.active.row),
    endRow: Math.max(selection.anchor.row, selection.active.row),
    startColumn: Math.min(selection.anchor.column, selection.active.column),
    endColumn: Math.max(selection.anchor.column, selection.active.column),
  };
}

export function isCellInSelection(selection: GridSelection, row: number, column: number): boolean {
  const range = normalizeSelection(selection);
  return row >= range.startRow && row <= range.endRow && column >= range.startColumn && column <= range.endColumn;
}

export function selectionCellCount(selection: GridSelection): number {
  const range = normalizeSelection(selection);
  return (range.endRow - range.startRow + 1) * (range.endColumn - range.startColumn + 1);
}

/**
 * One step from the active cell. Moving right from a merged anchor
 * lands past its span; moving into a merged range lands on its anchor,
 * so the cursor never stops on a covered cell.
 */
export function moveActive(
  selection: GridSelection,
  direction: 'up' | 'down' | 'left' | 'right',
  bounds: GridBounds,
  merged: MergedCellMap,
  extend: boolean,
): GridSelection {
  const current = resolvePosition(merged, selection.active.row, selection.active.column);
  let row = current.row;
  let column = current.column;
  if (direction === 'up') row -= 1;
  if (direction === 'down') {
    const span = mergedRangeAt(merged, current.row, current.column)?.rowSpan ?? 1;
    row = current.row + span;
  }
  if (direction === 'left') column -= 1;
  if (direction === 'right') {
    const span = mergedRangeAt(merged, current.row, current.column)?.columnSpan ?? 1;
    column = current.column + span;
  }
  const clamped = clampPosition(row, column, bounds);
  const next = resolvePosition(merged, clamped.row, clamped.column);
  return {
    anchor: extend ? selection.anchor : next,
    active: next,
  };
}

/** Home/End jump within the row; Ctrl+Home/Ctrl+End jump to the first/last cell of the given bounds. */
export function moveToEdge(
  selection: GridSelection,
  edge: 'home' | 'end' | 'first-cell' | 'last-cell',
  bounds: GridBounds,
  merged: MergedCellMap,
  extend: boolean,
): GridSelection {
  const current = resolvePosition(merged, selection.active.row, selection.active.column);
  let next: GridPosition;
  if (edge === 'home') next = { row: current.row, column: 0 };
  else if (edge === 'end') next = { row: current.row, column: Math.max(0, bounds.columnCount - 1) };
  else if (edge === 'first-cell') next = { row: 0, column: 0 };
  else next = { row: Math.max(0, bounds.rowCount - 1), column: Math.max(0, bounds.columnCount - 1) };
  const clamped = clampPosition(next.row, next.column, bounds);
  next = resolvePosition(merged, clamped.row, clamped.column);
  return {
    anchor: extend ? selection.anchor : next,
    active: next,
  };
}

/** PageUp/PageDown move by the visible page, keeping the column. */
export function movePage(
  selection: GridSelection,
  direction: 'up' | 'down',
  pageSize: number,
  bounds: GridBounds,
  merged: MergedCellMap,
  extend: boolean,
): GridSelection {
  const current = resolvePosition(merged, selection.active.row, selection.active.column);
  const step = Math.max(1, pageSize);
  const clamped = clampPosition(
    current.row + (direction === 'down' ? step : -step),
    current.column,
    bounds,
  );
  const next = resolvePosition(merged, clamped.row, clamped.column);
  return {
    anchor: extend ? selection.anchor : next,
    active: next,
  };
}

/** One step in a direction, span-aware like moveActive: from a merged anchor it lands past the span; into a merge it lands on the anchor. */
function stepPosition(
  position: GridPosition,
  direction: 'up' | 'down' | 'left' | 'right',
  bounds: GridBounds,
  merged: MergedCellMap,
): GridPosition {
  return moveActive({ anchor: position, active: position }, direction, bounds, merged, false).active;
}

/**
 * Ctrl+Arrow block jump: from a filled cell with a filled neighbour, land
 * on the last filled cell of the block; otherwise land on the first
 * filled cell past the gap, or the edge when there is none. A filled
 * cell is whatever the caller's predicate says (the view passes the
 * cell's text); merged cells are judged by their anchor.
 */
export function moveBlock(
  selection: GridSelection,
  direction: 'up' | 'down' | 'left' | 'right',
  bounds: GridBounds,
  merged: MergedCellMap,
  isNonEmpty: (row: number, column: number) => boolean,
  extend: boolean,
): GridSelection {
  const current = resolvePosition(merged, selection.active.row, selection.active.column);
  const adjacent = stepPosition(current, direction, bounds, merged);
  if (adjacent.row === current.row && adjacent.column === current.column) {
    return { anchor: extend ? selection.anchor : current, active: current };
  }
  let next: GridPosition;
  if (isNonEmpty(current.row, current.column) && isNonEmpty(adjacent.row, adjacent.column)) {
    // End of the current block: walk while the next cell is filled.
    next = adjacent;
    for (;;) {
      const after = stepPosition(next, direction, bounds, merged);
      if ((after.row === next.row && after.column === next.column) || !isNonEmpty(after.row, after.column)) break;
      next = after;
    }
  } else {
    // First filled cell past the gap, or the edge when there is none.
    next = adjacent;
    for (;;) {
      if (isNonEmpty(next.row, next.column)) break;
      const after = stepPosition(next, direction, bounds, merged);
      if (after.row === next.row && after.column === next.column) break;
      next = after;
    }
  }
  const landed = resolvePosition(merged, next.row, next.column);
  return {
    anchor: extend ? selection.anchor : landed,
    active: landed,
  };
}

/** A1-style reference for a 0-based position: { row: 1, column: 1 } -> "B2". */
export function cellReference(row: number, column: number): string {
  return `${columnLabel(column)}${row + 1}`;
}

/**
 * A header re-assignment from the grid's context menu: one row, one
 * column, or neither. The sheet's cell dropdowns ride in the same
 * per-sheet record (and the same sidecar file) so one store carries
 * everything the grid remembers about a sheet; see
 * spreadsheet-dropdowns.ts.
 */
export interface HeaderOverrides {
  row?: number;
  column?: number;
  dropdowns?: SpreadsheetDropdowns;
}

function hasText(cell: SpreadsheetCell | undefined): boolean {
  return Boolean(cell && cell.text.trim() !== '');
}

/**
 * The first row holding any text: the sheet's automatic column-header
 * row. Undefined when no cell in the sheet holds text.
 */
export function detectHeaderRow(rows: SpreadsheetCell[][]): number | undefined {
  for (let row = 0; row < rows.length; row += 1) {
    if ((rows[row] ?? []).some((cell) => hasText(cell))) return row;
  }
  return undefined;
}

/**
 * The first column holding any text: the sheet's automatic row-header
 * column. Undefined when no cell in the sheet holds text.
 */
export function detectHeaderColumn(rows: SpreadsheetCell[][]): number | undefined {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  for (let column = 0; column < width; column += 1) {
    if (rows.some((row) => hasText(row[column]))) return column;
  }
  return undefined;
}

/**
 * The header row and column in force: a context-menu re-assignment wins
 * when it still points at a row or column the sheet has; otherwise the
 * automatic first row or column with text stands.
 */
export function resolveHeaders(
  rows: SpreadsheetCell[][],
  overrides: HeaderOverrides,
): { headerRow: number | undefined; headerColumn: number | undefined } {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const rowValid =
    overrides.row !== undefined && Number.isInteger(overrides.row) && overrides.row >= 0 && overrides.row < rows.length;
  const columnValid =
    overrides.column !== undefined &&
    Number.isInteger(overrides.column) &&
    overrides.column >= 0 &&
    overrides.column < width;
  return {
    headerRow: rowValid ? overrides.row : detectHeaderRow(rows),
    headerColumn: columnValid ? overrides.column : detectHeaderColumn(rows),
  };
}

/** Whether this cell is in the header row, the header column, or both. */
export function headerFlags(
  headerRow: number | undefined,
  headerColumn: number | undefined,
  row: number,
  column: number,
): { columnHeader: boolean; rowHeader: boolean } {
  return {
    columnHeader: headerRow !== undefined && row === headerRow,
    rowHeader: headerColumn !== undefined && column === headerColumn,
  };
}

/**
 * What a screen reader hears for a header cell, after its name: the
 * header row's cells are column headers, the header column's cells are
 * row headers, and the corner cell is both.
 */
export function headerDescription(
  headerRow: number | undefined,
  headerColumn: number | undefined,
  row: number,
  column: number,
): string | undefined {
  const flags = headerFlags(headerRow, headerColumn, row, column);
  if (flags.columnHeader && flags.rowHeader) return 'Column header, Row header';
  if (flags.columnHeader) return 'Column header';
  if (flags.rowHeader) return 'Row header';
  return undefined;
}

/**
 * The id of the header cell for one column or one row, inside one
 * grid: the column header for column C lives in the header row, the
 * row header for row R lives in the header column. The corner cell
 * carries the column-header id for its column, so it is the column
 * header for column 1 and the row header for row 1 through that one
 * id — a cell has only one id, and the column side wins because the
 * retest's example is navigating down column 1.
 */
export function headerCellId(kind: 'column' | 'row', index: number, idPrefix: string): string {
  return `${idPrefix}-${kind}-header-${index}`;
}

/**
 * The header role for a cell in the header row or header column, with
 * the id a data cell points at: header-row cells are column headers,
 * header-column cells are row headers, and the corner cell is a
 * column header. Null for an ordinary data cell. The cell stays a
 * td — only its role changes — so re-assigning the headers never
 * replaces the focused element and drops focus: a th would unmount
 * the td underneath the user's focus. The letter header row and
 * row-number column stay visual only (aria-hidden in the view) —
 * these are the sheet's own headers, so a screen reader announces
 * their text when the user enters a cell they head.
 */
export function headerCellIdentity(
  headerRow: number | undefined,
  headerColumn: number | undefined,
  row: number,
  column: number,
  idPrefix: string,
): { role: 'columnheader' | 'rowheader'; id: string } | null {
  const flags = headerFlags(headerRow, headerColumn, row, column);
  if (!flags.columnHeader && !flags.rowHeader) return null;
  if (flags.columnHeader) {
    return { role: 'columnheader', id: headerCellId('column', column, idPrefix) };
  }
  return { role: 'rowheader', id: headerCellId('row', row, idPrefix) };
}

/**
 * The `headers` value for a cell: the ids of the column header and
 * row header cells that head it, so a screen reader announces the
 * header text on entering the cell. A header cell points at the
 * corner for its other direction (a header-row cell's row header is
 * the corner, a header-column cell's column header is the corner);
 * the corner itself heads both directions, so it points nowhere.
 * Undefined when the sheet has no headers, or for the corner cell.
 */
export function headersForCell(
  row: number,
  column: number,
  headerRow: number | undefined,
  headerColumn: number | undefined,
  idPrefix: string,
): string | undefined {
  const ids: string[] = [];
  if (headerRow !== undefined && row !== headerRow) {
    ids.push(headerCellId('column', column, idPrefix));
  }
  if (headerColumn !== undefined && column !== headerColumn) {
    ids.push(
      row === headerRow
        ? headerCellId('column', headerColumn, idPrefix)
        : headerCellId('row', row, idPrefix),
    );
  }
  return ids.length > 0 ? ids.join(' ') : undefined;
}

/**
 * The accessible name for a cell, value first and coordinate second:
 * "Rent, A1" or "1500, B3, formula". A merged anchor adds how far it
 * spans, after the coordinate. The value leads so a screen reader user
 * hears what the cell holds before where it sits.
 */
export function describeCell(
  row: number,
  column: number,
  cell: SpreadsheetCell | undefined,
  merged: MergedCellMap,
): string {
  const span = mergedRangeAt(merged, row, column);
  const mergeNote =
    span === undefined
      ? ''
      : span.rowSpan > 1 && span.columnSpan > 1
        ? `, merged across ${span.columnSpan} columns and ${span.rowSpan} rows`
        : span.columnSpan > 1
          ? `, merged across ${span.columnSpan} columns`
          : span.rowSpan > 1
            ? `, merged across ${span.rowSpan} rows`
            : '';
  return `${cell?.text || 'empty'}, ${cellReference(row, column)}${mergeNote}${cell?.formula ? ', formula' : ''}`;
}

/** Plain-language selection: "B2", or "B2 to D4, 3 rows by 3 columns". */
export function describeSelection(selection: GridSelection): string {
  const range = normalizeSelection(selection);
  const rows = range.endRow - range.startRow + 1;
  const columns = range.endColumn - range.startColumn + 1;
  if (rows === 1 && columns === 1) return cellReference(range.startRow, range.startColumn);
  return `${cellReference(range.startRow, range.startColumn)} to ${cellReference(range.endRow, range.endColumn)}, ${rows} ${rows === 1 ? 'row' : 'rows'} by ${columns} ${columns === 1 ? 'column' : 'columns'}`;
}

/**
 * Serialize a selection as tab-separated values, the format Excel and
 * Google Sheets put on the clipboard: columns separated by tabs, rows
 * by newlines. Empty cells serialize as empty fields so the shape
 * round-trips.
 */
export function serializeRange(
  selection: GridSelection,
  getText: (row: number, column: number) => string,
): string {
  const range = normalizeSelection(selection);
  const lines: string[] = [];
  for (let row = range.startRow; row <= range.endRow; row += 1) {
    const fields: string[] = [];
    for (let column = range.startColumn; column <= range.endColumn; column += 1) {
      fields.push(getText(row, column));
    }
    lines.push(fields.join('\t'));
  }
  return lines.join('\n');
}

/**
 * Parse tab-separated clipboard text back into rows: lines split on
 * any newline form, fields on tabs. One trailing empty line — the
 * terminator a spreadsheet copy leaves behind — is dropped; empty
 * rows anywhere else are kept, so gaps in the pasted block survive.
 */
export function parseTabSeparated(text: string): string[][] {
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => line.split('\t'));
}
