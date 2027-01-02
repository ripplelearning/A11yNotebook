// Shared spreadsheet grid model: navigation, selection, and the
// accessible names for cells. Pure functions with no DOM dependency, so
// the unit tests exercise the same movement the view uses.
//
// Coordinates are 0-based: row 0 is row 1 on screen, column 0 is A.
// The selection is an anchor (where a range started) plus the active
// cell (where it ends); a plain move collapses both to the new cell.
import { columnLabel, parseCellReference, type SpreadsheetCell } from './spreadsheet';
import { cloneSpreadsheetDropdowns, type SpreadsheetDropdowns } from './spreadsheet-dropdowns';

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
  const clamped = clampPosition(current.row + (direction === 'down' ? step : -step), current.column, bounds);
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
 * A header re-assignment from the grid's context menu: header row and
 * column SETS, because one sheet can hold several tables separated by
 * a blank row or column, each with its own header row or column. The
 * legacy single `row` / `column` fields are dual-written as the first
 * entry of each set, so an older build opening the same sidecar still
 * sees the first table's headers; reading a legacy record migrates it
 * to the set form. An explicit empty set (`rows: []`) means "no header
 * rows, do not auto-detect" and is distinct from the field being
 * absent, which leaves the automatic header in force. The sheet's
 * cell dropdowns ride in the same per-sheet record (and the same
 * sidecar file) so one store carries everything the grid remembers
 * about a sheet; see spreadsheet-dropdowns.ts.
 */
export interface HeaderOverrides {
  /** Legacy single header row: dual-written as `rows[0]`. */
  row?: number;
  /** Legacy single header column: dual-written as `columns[0]`. */
  column?: number;
  /** Header row set; `[]` is explicit none. Absent means automatic. */
  rows?: number[];
  /** Header column set; `[]` is explicit none. Absent means automatic. */
  columns?: number[];
  dropdowns?: SpreadsheetDropdowns;
}

function cleanHeaderSet(values: number[] | undefined, legacy: number | undefined): number[] | undefined {
  if (values !== undefined) {
    return [...new Set(values.filter((value) => Number.isInteger(value) && value >= 0))].sort((a, b) => a - b);
  }
  if (legacy !== undefined && Number.isInteger(legacy) && legacy >= 0) return [legacy];
  return undefined;
}

/**
 * The canonical form of an overrides record: sets sorted and
 * de-duplicated, a legacy single migrated into its set, and the
 * legacy fields dual-written as each set's first entry. An axis with
 * no assignment at all stays absent (automatic); an explicit empty
 * set stays empty (explicit none).
 */
export function canonicalHeaderOverrides(overrides: HeaderOverrides): HeaderOverrides {
  const rows = cleanHeaderSet(overrides.rows, overrides.row);
  const columns = cleanHeaderSet(overrides.columns, overrides.column);
  const next: HeaderOverrides = {};
  if (rows !== undefined) {
    next.rows = rows;
    if (rows.length > 0) next.row = rows[0];
  }
  if (columns !== undefined) {
    next.columns = columns;
    if (columns.length > 0) next.column = columns[0];
  }
  if (overrides.dropdowns !== undefined) next.dropdowns = overrides.dropdowns;
  return next;
}

/** A deep copy: sets and dropdown option lists are copied, never shared. */
export function cloneHeaderOverrides(overrides: HeaderOverrides): HeaderOverrides {
  const next = canonicalHeaderOverrides(overrides);
  if (next.rows) next.rows = [...next.rows];
  if (next.columns) next.columns = [...next.columns];
  next.dropdowns = cloneSpreadsheetDropdowns(next.dropdowns);
  return next;
}

/** True when either axis carries an explicit assignment (explicit none counts). */
export function hasExplicitHeaders(overrides: HeaderOverrides): boolean {
  return (
    overrides.rows !== undefined ||
    overrides.columns !== undefined ||
    overrides.row !== undefined ||
    overrides.column !== undefined
  );
}

/** Reset to automatic headers on both axes, keeping the sheet's dropdowns. */
export function resetHeaderOverrides(overrides: HeaderOverrides): HeaderOverrides {
  return overrides.dropdowns ? { dropdowns: overrides.dropdowns } : {};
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

function resolveAxis(
  set: number[] | undefined,
  legacy: number | undefined,
  limit: number,
  automatic: number | undefined,
): number[] {
  const fallback = automatic !== undefined && automatic < limit ? [automatic] : [];
  if (set !== undefined) {
    const valid = cleanHeaderSet(set, undefined)!.filter((value) => value < limit);
    // An explicit empty set is explicit none: no auto-detection. A
    // non-empty set that no longer points at anything the sheet has
    // (the content was removed outside the app) falls back to the
    // automatic header, as the single-header model always did.
    if (set.length > 0 && valid.length === 0) return fallback;
    return valid;
  }
  if (legacy !== undefined) {
    return Number.isInteger(legacy) && legacy >= 0 && legacy < limit ? [legacy] : fallback;
  }
  return fallback;
}

/**
 * The header row and column sets in force. A spreadsheet auto-detects
 * the first row and column with text; a Cognitive Tools grid's
 * structural columns row (row 1) is its automatic header row and
 * column A is its automatic header column (January 1, 2027 decision:
 * a grid speaks its row headers without Alt+Shift+R first, like a
 * spreadsheet). An explicit assignment wins over the automatic
 * header on its own axis only: Alt+Shift+R on column A removes it
 * (an explicit empty set, preserved until reset or re-assignment),
 * and Alt+Shift+R on another column adds that column alongside A.
 */
export function resolveHeaderSets(
  rows: SpreadsheetCell[][],
  overrides: HeaderOverrides,
  mode: 'spreadsheet' | 'grid' = 'spreadsheet',
): { headerRows: number[]; headerColumns: number[] } {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  return {
    headerRows: resolveAxis(
      overrides.rows,
      overrides.row,
      rows.length,
      mode === 'grid' ? (rows.length > 0 ? 0 : undefined) : detectHeaderRow(rows),
    ),
    headerColumns: resolveAxis(
      overrides.columns,
      overrides.column,
      width,
      mode === 'grid' ? (width > 0 ? 0 : undefined) : detectHeaderColumn(rows),
    ),
  };
}

/**
 * The single header row and column in force, for callers that only
 * need the first table's headers. Kept for compatibility; new code
 * uses resolveHeaderSets / buildHeaderContext.
 */
export function resolveHeaders(
  rows: SpreadsheetCell[][],
  overrides: HeaderOverrides,
): { headerRow: number | undefined; headerColumn: number | undefined } {
  const { headerRows, headerColumns } = resolveHeaderSets(rows, overrides);
  return { headerRow: headerRows[0], headerColumn: headerColumns[0] };
}

/**
 * Everything header rendering and resolution need for one sheet: the
 * header sets in force and which rows and columns are blank
 * separators between tables.
 *
 * A blank row or column (no text anywhere in it, and not itself an
 * assigned header — an assigned empty interior row is a header, not a
 * separator) separates two tables when content sits beyond it. A
 * blank row with no text below it is a trailing blank row, not a
 * separator: it still belongs to the table above it, so its cells
 * keep their column headers ("Cost, empty, B4" — January 1, 2027
 * decision; the 1.9.44 retest heard only "empty, A4" across such a
 * row). A cell's column header is the nearest header row at or above
 * it in its own segment, its row header the nearest header column at
 * or left of it in its segment; separator cells have no headers, a
 * header cell has only its perpendicular header, and an intersection
 * cell has neither.
 *
 * Header speech is the aria-describedby mechanism on every sheet,
 * single-table and multi-table alike: each cell's computed headers
 * are described ("Column header: Cost, Row header: Rent"), and
 * header cells render as `th` with a columnheader/rowheader role but
 * WITHOUT `scope`, and no cell carries a `headers` attribute. The
 * December 29, 2026 retest was a clean A/B inside one build: the
 * multi-table describedby path spoke its headers and the
 * single-table native `th` + `scope` path did not speak column
 * headers in row 2 and below, for the third release. Withholding
 * scope and headers everywhere also prevents double-speak where
 * native association does work, and keeps Windows and Mac behavior
 * the same. See headerDescriptionIdsIn for the changed-only rule
 * that keeps a move from repeating the header that did not change.
 */
export interface HeaderContext {
  headerRows: number[];
  headerColumns: number[];
  isBlankRow: (row: number) => boolean;
  isBlankColumn: (column: number) => boolean;
  /**
   * A blank row with no text below it (rows past the model's end
   * count): the trailing blank row under a table, whose cells keep
   * their column headers, as opposed to a blank separator row with
   * another table below it, whose cells have no headers.
   */
  isTrailingBlankRow: (row: number) => boolean;
}

export function buildHeaderContext(
  rows: SpreadsheetCell[][],
  overrides: HeaderOverrides,
  mode: 'spreadsheet' | 'grid' = 'spreadsheet',
): HeaderContext {
  const { headerRows, headerColumns } = resolveHeaderSets(rows, overrides, mode);
  const headerRowSet = new Set(headerRows);
  const headerColumnSet = new Set(headerColumns);
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const isBlankRow = (row: number): boolean => {
    if (headerRowSet.has(row)) return false;
    if (row < 0 || row >= rows.length) return true;
    return !(rows[row] ?? []).some((cell) => hasText(cell));
  };
  const isBlankColumn = (column: number): boolean => {
    if (headerColumnSet.has(column)) return false;
    if (column < 0 || column >= width) return true;
    return !rows.some((row) => hasText(row[column]));
  };
  const lastTextRow = rows.reduce((last, row, index) => ((row ?? []).some((cell) => hasText(cell)) ? index : last), -1);
  const isTrailingBlankRow = (row: number): boolean => row > lastTextRow && isBlankRow(row);
  return { headerRows, headerColumns, isBlankRow, isBlankColumn, isTrailingBlankRow };
}

/** Whether this cell is in a header row, a header column, or both. */
export function headerFlagsIn(
  context: HeaderContext,
  row: number,
  column: number,
): { columnHeader: boolean; rowHeader: boolean } {
  return {
    columnHeader: context.headerRows.includes(row),
    rowHeader: context.headerColumns.includes(column),
  };
}

/** Single-header form of headerFlagsIn, kept for compatibility. */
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
 * What a screen reader hears for a header cell, after its name: a
 * header row's cells are column headers, a header column's cells are
 * row headers, and an intersection cell is both.
 */
export function headerDescriptionIn(context: HeaderContext, row: number, column: number): string | undefined {
  const flags = headerFlagsIn(context, row, column);
  if (flags.columnHeader && flags.rowHeader) return 'Column header, Row header';
  if (flags.columnHeader) return 'Column header';
  if (flags.rowHeader) return 'Row header';
  return undefined;
}

/** Single-header form of headerDescriptionIn, kept for compatibility. */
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
 * The id of one header cell inside one grid, encoding both
 * coordinates: with several tables, a column has a header cell in
 * each table's header row, so a column-only id would collide.
 */
export function headerCellCoordinateId(row: number, column: number, idPrefix: string): string {
  return `${idPrefix}-header-${row}-${column}`;
}

/** Legacy single-header id form, kept for compatibility. */
export function headerCellId(kind: 'column' | 'row', index: number, idPrefix: string): string {
  return `${idPrefix}-${kind}-header-${index}`;
}

/**
 * The header identity of a cell: header-row cells render as a `th`
 * with the columnheader role, header-column cells as a `th` with the
 * rowheader role, and an intersection (corner) cell as a columnheader.
 * No `scope` is emitted on any sheet: header speech comes from the
 * aria-describedby mechanism (see buildHeaderContext), and scope
 * would double-speak where native association works. Null for an
 * ordinary data cell.
 */
export function headerCellIdentityIn(
  context: HeaderContext,
  row: number,
  column: number,
  idPrefix: string,
): { role: 'columnheader' | 'rowheader'; id: string } | null {
  const flags = headerFlagsIn(context, row, column);
  if (!flags.columnHeader && !flags.rowHeader) return null;
  return {
    role: flags.columnHeader ? 'columnheader' : 'rowheader',
    id: headerCellCoordinateId(row, column, idPrefix),
  };
}

/** Single-header form of headerCellIdentityIn, kept for compatibility. */
export function headerCellIdentity(
  headerRow: number | undefined,
  headerColumn: number | undefined,
  row: number,
  column: number,
  idPrefix: string,
): { role: 'columnheader' | 'rowheader'; id: string } | null {
  const flags = headerFlags(headerRow, headerColumn, row, column);
  if (!flags.columnHeader && !flags.rowHeader) return null;
  return {
    role: flags.columnHeader ? 'columnheader' : 'rowheader',
    id: headerCellId(flags.columnHeader ? 'column' : 'row', flags.columnHeader ? column : row, idPrefix),
  };
}

/**
 * The header cells that head one cell, by segment: the nearest
 * header row above in the same segment and the nearest header column
 * to the left in the same segment. Separator cells get neither, a
 * header cell gets only its perpendicular header, and an
 * intersection cell gets neither. Cells above the first header row
 * or left of the first header column get no header on that axis. A
 * trailing blank row is not a separator (see buildHeaderContext):
 * its cells keep their column header, and get no row header, because
 * the row-header cell itself is empty.
 */
export function computedHeadersForCell(
  context: HeaderContext,
  row: number,
  column: number,
): { columnHeader?: GridPosition; rowHeader?: GridPosition } {
  const flags = headerFlagsIn(context, row, column);
  if (flags.columnHeader && flags.rowHeader) return {};
  const nearestRow = (): GridPosition | undefined => {
    let best: number | undefined;
    for (const headerRow of context.headerRows) {
      if (headerRow < row && (best === undefined || headerRow > best)) best = headerRow;
    }
    if (best === undefined) return undefined;
    for (let between = best + 1; between < row; between += 1) {
      // A blank separator row withholds the header; a trailing
      // blank row does not — further trailing rows below the table
      // still belong to it.
      if (context.isBlankRow(between) && !context.isTrailingBlankRow(between)) return undefined;
    }
    return { row: best, column };
  };
  const nearestColumn = (): GridPosition | undefined => {
    let best: number | undefined;
    for (const headerColumn of context.headerColumns) {
      if (headerColumn < column && (best === undefined || headerColumn > best)) best = headerColumn;
    }
    if (best === undefined) return undefined;
    for (let between = best + 1; between < column; between += 1) {
      if (context.isBlankColumn(between)) return undefined;
    }
    return { row, column: best };
  };
  if (flags.columnHeader) {
    return context.isBlankColumn(column) ? {} : { rowHeader: nearestColumn() };
  }
  if (flags.rowHeader) {
    return context.isBlankRow(row) && !context.isTrailingBlankRow(row) ? {} : { columnHeader: nearestRow() };
  }
  if (context.isBlankColumn(column)) return {};
  if (context.isBlankRow(row)) {
    return context.isTrailingBlankRow(row) ? { columnHeader: nearestRow() } : {};
  }
  return { columnHeader: nearestRow(), rowHeader: nearestColumn() };
}

function headerDescriptionSpanId(kind: 'column' | 'row', row: number, column: number, idPrefix: string): string {
  return `${idPrefix}-desc-${kind}-${row}-${column}`;
}

function coordinateDescriptionSpanId(kind: 'column' | 'row', index: number, idPrefix: string): string {
  return `${idPrefix}-desc-${kind}-coordinate-${index}`;
}

/**
 * What one axis of a cell's description says: its computed header
 * cell, or — for a data cell whose header association is withheld
 * (a blank separator between it and the header, a separator cell
 * itself, or a cell above/left of the first header) while headers
 * exist on that axis — the cell's own coordinate on that axis
 * ("Column C" / "Row 3"), so crossing a separator or moving in the
 * segment right of a freshly inserted blank column still speaks
 * where the cell sits instead of going silent. Header cells get no
 * coordinate fallback: perpendicular header only, as
 * computedHeadersForCell resolves it. An axis with no headers at
 * all (explicit none) describes nothing on that axis. A trailing
 * blank row's cells describe their column header only: the row
 * axis has no header to name (its header cell is empty) and a
 * "Row 4" coordinate fallback after "Column header: Cost" would
 * only repeat where the cell's own name already puts it.
 */
type AxisDescription = { kind: 'header'; position: GridPosition } | { kind: 'coordinate'; index: number } | undefined;

function axisDescriptions(
  context: HeaderContext,
  row: number,
  column: number,
): { column: AxisDescription; row: AxisDescription } {
  const flags = headerFlagsIn(context, row, column);
  const computed = computedHeadersForCell(context, row, column);
  const isHeaderCell = flags.columnHeader || flags.rowHeader;
  return {
    column: computed.columnHeader
      ? { kind: 'header', position: computed.columnHeader }
      : !isHeaderCell && context.headerRows.length > 0
        ? { kind: 'coordinate', index: column }
        : undefined,
    row: computed.rowHeader
      ? { kind: 'header', position: computed.rowHeader }
      : !isHeaderCell && context.headerColumns.length > 0 && !context.isTrailingBlankRow(row)
        ? { kind: 'coordinate', index: row }
        : undefined,
  };
}

function sameAxisDescription(a: AxisDescription, b: AxisDescription): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind === 'header' && b.kind === 'header'
    ? a.position.row === b.position.row && a.position.column === b.position.column
    : a.kind === 'coordinate' && b.kind === 'coordinate' && a.index === b.index;
}

/**
 * The aria-describedby ids naming a cell's headers, on every sheet:
 * column axis first, then row axis, pointing at the spans
 * headerDescriptionSpans renders. An empty header cell still
 * describes, by its own coordinate ("Column header: B1"), so a move
 * under a blank header is never silent about which column it is in.
 *
 * Changed-only speech: `previous` is the cell focus came from, or
 * null/undefined when focus is arriving fresh (first focus into the
 * grid, opening, a click, a jump the caller marks as fresh) — then
 * both axes describe. On a move, an axis describes only when it
 * changed: moving across speaks the new column header only, moving
 * down the new row header only, a diagonal move both. An axis also
 * describes when its header identity changed under the same
 * coordinate — moving down into a second table speaks its new
 * column header, moving across into a side-by-side table its new
 * row header, and crossing a blank separator speaks the coordinate
 * fallback that replaced the withheld header. Entering the data
 * from a header cell does not repeat the header just heard: moving
 * right from a row header speaks the column header only, moving
 * down from a column header the row header only. One exception: a
 * trailing blank row's column header describes on every arrival,
 * including moving down into it, because that row has no row header
 * to speak and the column header is the only header it has. The
 * caller must
 * have this description in the DOM before focus lands on the cell,
 * or the screen reader reads a stale or missing description; the
 * views render every non-active cell with both axes and the active
 * cell against its baseline, and move focus only after that commit.
 */
export function headerDescriptionIdsIn(
  context: HeaderContext,
  row: number,
  column: number,
  idPrefix: string,
  previous?: GridPosition | null,
): string[] {
  const current = axisDescriptions(context, row, column);
  const before = previous ? axisDescriptions(context, previous.row, previous.column) : undefined;
  const includeColumn =
    current.column !== undefined &&
    (!previous ||
      previous.column !== column ||
      context.isTrailingBlankRow(row) ||
      (before?.column !== undefined && !sameAxisDescription(before.column, current.column)));
  const includeRow =
    current.row !== undefined &&
    (!previous || previous.row !== row || (before?.row !== undefined && !sameAxisDescription(before.row, current.row)));
  const ids: string[] = [];
  if (includeColumn && current.column) {
    ids.push(
      current.column.kind === 'header'
        ? headerDescriptionSpanId('column', current.column.position.row, column, idPrefix)
        : coordinateDescriptionSpanId('column', column, idPrefix),
    );
  }
  if (includeRow && current.row) {
    ids.push(
      current.row.kind === 'header'
        ? headerDescriptionSpanId('row', row, current.row.position.column, idPrefix)
        : coordinateDescriptionSpanId('row', row, idPrefix),
    );
  }
  return ids;
}

/**
 * The visually hidden spans every sheet renders so each cell's
 * describedby can name its segment's headers: "Column header: Cost"
 * for every header-row cell, "Row header: January" for every
 * header-column cell — by coordinate ("Column header: B1") when the
 * header cell is empty — plus one coordinate span per column
 * ("Column C") and per row ("Row 3") for the withheld-association
 * fallback axisDescriptions describes.
 */
export function headerDescriptionSpans(
  context: HeaderContext,
  rowCount: number,
  columnCount: number,
  idPrefix: string,
  getText: (row: number, column: number) => string,
): { id: string; text: string }[] {
  const spans: { id: string; text: string }[] = [];
  for (const headerRow of context.headerRows) {
    for (let column = 0; column < columnCount; column += 1) {
      const text = getText(headerRow, column).trim();
      spans.push({
        id: headerDescriptionSpanId('column', headerRow, column, idPrefix),
        text: `Column header: ${text || cellReference(headerRow, column)}`,
      });
    }
  }
  for (const headerColumn of context.headerColumns) {
    for (let row = 0; row < rowCount; row += 1) {
      const text = getText(row, headerColumn).trim();
      spans.push({
        id: headerDescriptionSpanId('row', row, headerColumn, idPrefix),
        text: `Row header: ${text || cellReference(row, headerColumn)}`,
      });
    }
  }
  if (context.headerRows.length > 0) {
    for (let column = 0; column < columnCount; column += 1) {
      spans.push({
        id: coordinateDescriptionSpanId('column', column, idPrefix),
        text: `Column ${columnLabel(column)}`,
      });
    }
  }
  if (context.headerColumns.length > 0) {
    for (let row = 0; row < rowCount; row += 1) {
      spans.push({ id: coordinateDescriptionSpanId('row', row, idPrefix), text: `Row ${row + 1}` });
    }
  }
  return spans;
}

/** How cells speak their headers; see conciseCellLabel and the Settings option. */
export type HeaderSpeechMode = 'concise' | 'standard';

export interface ConciseCellLabelOptions {
  surface: 'spreadsheet' | 'grid';
  /**
   * The cell focus came from, or null/undefined for a fresh arrival
   * (first focus, a click, a jump, a dialog return). The same
   * baseline the standard mode's changed-only description uses.
   */
  previous?: GridPosition | null;
  /** Display text when it differs from the stored text (a dropdown's Default Value label). */
  valueText?: string;
  /** Extra fragments after the position, e.g. 'formula' or a merged-span note. */
  notes?: string[];
  /** The cell has a dropdown: the instruction folds into the name. */
  dropdown?: boolean;
  /** Grid sort state for a header cell, folded into its name in place of aria-sort. */
  sortDirection?: 'ascending' | 'descending';
}

/**
 * The concise accessible name for the focused cell (the default
 * header speech since 1.9.44): the header that changed, then the
 * value, then where the cell sits — "Cost, 1200, B2" moving across
 * a spreadsheet, "Food, 300, B3" moving down, "City, Bath, column
 * 3" across a Cognitive Grid (Name, Count, City), "Delta, 4, row 4"
 * down one. The
 * December 30, 2026 retest found the standard name + description +
 * native role/position stack far too verbose, in the wrong order,
 * and sometimes stale; a single computed name cannot go stale
 * against itself, and describedby could never put the header first.
 * In this mode every cell is a plain gridcell with no header
 * description and no row/column indexes, so nothing else speaks —
 * though a screen reader may still infer a position from the table
 * structure itself, which markup alone cannot reliably suppress.
 *
 * The rules, from the retest examples:
 * - Only the axis that changed speaks its header. An axis whose
 *   header identity changed under the same coordinate (moving into
 *   a second table) speaks too; a header cell focus just left never
 *   repeats, because its text was the value just heard.
 * - A diagonal move changed both axes, so both headers speak, row
 *   header first. A fresh arrival speaks the row header only (the
 *   column header when there is no row header), row first per the
 *   jump example: "Rent, 1200, B2, has dropdown. Press Alt+Down
 *   Arrow to choose a value."
 * - An empty header speaks no fragment at all: "1200, B2" across,
 *   "1200, column 2" in a grid. A blank separator cell (another
 *   table below it) is "empty, B3". A blank data cell keeps its
 *   changed header: "Cost, empty, B2". A trailing blank row below
 *   the table keeps its column header on every arrival, across and
 *   down alike — "Item, empty, A4", "Cost, empty, B4", "Note,
 *   empty, C4" — because that row has no row header of its own to
 *   speak; the January 1, 2027 retest heard only "empty, A4" with
 *   the coordinate stuck as she arrowed across it.
 * - A header cell itself is its value and position, with no role
 *   text and no perpendicular header: "Cost, B1", "Rent, A2",
 *   "City, column 3", "Delta, row 4". The one exception is landing
 *   on a spreadsheet row header with the row changed — Enter to
 *   the first column of the next row above all — which is "Food,
 *   row 3": the value is the header, so it speaks once, with the
 *   row number instead of the coordinate. An empty or non-header
 *   first-column landing keeps the plain form: "empty, A3".
 * - Grid row numbers count data rows from 1 (the structural header
 *   row is not numbered), matching the editor's "Edit row N" name;
 *   a fresh or diagonal grid arrival states both row and column,
 *   since neither axis is known from the move.
 * - A dropdown's instruction folds into the name on every arrival,
 *   and a grid header's sort state folds in as "sorted ascending"
 *   in place of the aria-sort a plain gridcell cannot carry.
 *
 * Only the active cell carries this dynamic name; non-active cells
 * keep a static aria-label ("1200, B2" in a spreadsheet, "2, row 1,
 * column 2" in a grid) for browse mode, so the active name mutates
 * an existing label instead of appearing from nothing in the focus
 * commit — the January 1, 2027 grid retest, where non-active grid
 * cells had no label at all, heard no headers. The views commit the
 * active name before focus lands so a click or jump never reads the
 * static one.
 */
export function conciseCellLabel(
  context: HeaderContext,
  row: number,
  column: number,
  getText: (row: number, column: number) => string,
  options: ConciseCellLabelOptions,
): string {
  const { surface, previous } = options;
  const flags = headerFlagsIn(context, row, column);
  const isHeaderCell = flags.columnHeader || flags.rowHeader;
  const value = (options.valueText ?? getText(row, column)).trim() || 'empty';
  const computed = computedHeadersForCell(context, row, column);
  const columnHeaderText = computed.columnHeader
    ? getText(computed.columnHeader.row, computed.columnHeader.column).trim()
    : '';
  const rowHeaderText = computed.rowHeader ? getText(computed.rowHeader.row, computed.rowHeader.column).trim() : '';
  const gridRow = Math.max(row, 1);
  const finish = (fragments: string[]): string => {
    let label = fragments.join(', ');
    if (options.sortDirection) label += `, sorted ${options.sortDirection}`;
    for (const note of options.notes ?? []) label += `, ${note}`;
    if (options.dropdown) label += ', has dropdown. Press Alt+Down Arrow to choose a value.';
    return label;
  };
  const fresh = !previous || (previous.row === row && previous.column === column);
  const rowChanged = Boolean(previous && previous.row !== row);
  const columnChanged = Boolean(previous && previous.column !== column);
  const trailingBlankRow = context.isTrailingBlankRow(row);
  if (isHeaderCell) {
    if (
      surface === 'spreadsheet' &&
      flags.rowHeader &&
      !flags.columnHeader &&
      previous &&
      previous.row !== row &&
      !context.isBlankRow(row)
    ) {
      return finish([value, `row ${row + 1}`]);
    }
    if (trailingBlankRow && columnHeaderText !== '') {
      // The empty row-header cell of a trailing blank row speaks
      // its column header, like the rest of that row: "Item, empty,
      // A4" in a spreadsheet, "Name, empty, row 5" in a grid.
      const position =
        surface === 'spreadsheet'
          ? [cellReference(row, column)]
          : fresh || (rowChanged && columnChanged)
            ? [`row ${gridRow}`, `column ${column + 1}`]
            : columnChanged
              ? [`column ${column + 1}`]
              : [`row ${gridRow}`];
      return finish([columnHeaderText, value, ...position]);
    }
    const position =
      surface === 'spreadsheet'
        ? cellReference(row, column)
        : flags.columnHeader || row === 0
          ? `column ${column + 1}`
          : `row ${gridRow}`;
    return finish([value, position]);
  }
  let includeColumn = false;
  let includeRow = false;
  if (fresh) {
    // Row header first and only, per the jump example; the column
    // header stands in when the cell has no row header to speak.
    includeRow = rowHeaderText !== '';
    includeColumn = !includeRow && columnHeaderText !== '';
  } else if (previous) {
    const before = axisDescriptions(context, previous.row, previous.column);
    const current = axisDescriptions(context, row, column);
    const columnIdentityChanged = !sameAxisDescription(before.column, current.column);
    const rowIdentityChanged = !sameAxisDescription(before.row, current.row);
    const leftColumnHeader =
      computed.columnHeader !== undefined &&
      computed.columnHeader.row === previous.row &&
      computed.columnHeader.column === previous.column;
    const leftRowHeader =
      computed.rowHeader !== undefined &&
      computed.rowHeader.row === previous.row &&
      computed.rowHeader.column === previous.column;
    includeColumn = columnHeaderText !== '' && (columnChanged || columnIdentityChanged) && !leftColumnHeader;
    includeRow = rowHeaderText !== '' && (rowChanged || rowIdentityChanged) && !leftRowHeader;
  }
  if (trailingBlankRow) {
    // No row header exists on this row, so the column header speaks
    // on every arrival, including moving down into the row.
    includeColumn = columnHeaderText !== '';
    includeRow = false;
  }
  const headers: string[] = [];
  if (includeRow && includeColumn) headers.push(rowHeaderText, columnHeaderText);
  else if (includeRow) headers.push(rowHeaderText);
  else if (includeColumn) headers.push(columnHeaderText);
  let position: string[];
  if (surface === 'spreadsheet') {
    position = [cellReference(row, column)];
  } else if (fresh || (rowChanged && columnChanged)) {
    position = [`row ${gridRow}`, `column ${column + 1}`];
  } else if (columnChanged || (includeColumn && !rowChanged)) {
    position = [`column ${column + 1}`];
  } else {
    position = [`row ${gridRow}`];
  }
  return finish([...headers, value, ...position]);
}

/**
 * Toggle one header row or column. Assigning ADDS to the set,
 * keeping the existing headers: the currently resolved set — which
 * materializes the automatic header of this axis on the first
 * assignment, so existing headers are never silently stripped —
 * plus the new entry. Pressing the shortcut again on a header row or
 * column removes just that entry, leaving an explicit set (possibly
 * explicit none). The other axis is untouched: its automatic header
 * is not materialized. Dropdowns ride along unchanged.
 */
export function toggleHeaderAssignment(
  overrides: HeaderOverrides,
  axis: 'row' | 'column',
  index: number,
  resolved: number[],
): { overrides: HeaderOverrides; added: boolean; result: number[] } {
  const added = !resolved.includes(index);
  const result = added ? [...resolved, index].sort((a, b) => a - b) : resolved.filter((value) => value !== index);
  const next = canonicalHeaderOverrides(overrides);
  if (axis === 'row') {
    next.rows = result;
    if (result.length > 0) next.row = result[0];
    else delete next.row;
  } else {
    next.columns = result;
    if (result.length > 0) next.column = result[0];
    else delete next.column;
  }
  return { overrides: next, added, result };
}

function joinLabels(labels: string[]): string {
  if (labels.length <= 1) return labels[0] ?? '';
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/**
 * The spoken confirmation for a header toggle, listing the header
 * rows or columns now in force so a multi-table assignment is clear:
 * "Row 5 is now a header row. Header rows are rows 1 and 5." /
 * "Row 5 is no longer a header row. Row 1 is the header row." /
 * "Column B is no longer a header column. There are no header
 * columns."
 */
export function headerAssignmentAnnouncement(
  axis: 'row' | 'column',
  index: number,
  added: boolean,
  result: number[],
): string {
  const label = (value: number) => (axis === 'row' ? `${value + 1}` : columnLabel(value));
  const noun = axis === 'row' ? 'header row' : 'header column';
  const subject = axis === 'row' ? `Row ${label(index)}` : `Column ${label(index)}`;
  const first = added ? `${subject} is now a ${noun}.` : `${subject} is no longer a ${noun}.`;
  if (result.length === 0) return `${first} There are no ${noun}s.`;
  if (result.length === 1) {
    const only = axis === 'row' ? `Row ${label(result[0])}` : `Column ${label(result[0])}`;
    return added && result[0] === index ? `${subject} is now the ${noun}.` : `${first} ${only} is the ${noun}.`;
  }
  const list = axis === 'row' ? `rows ${joinLabels(result.map(label))}` : `columns ${joinLabels(result.map(label))}`;
  return `${first} ${axis === 'row' ? 'Header rows' : 'Header columns'} are ${list}.`;
}

/**
 * Move the header sets with their content when a row or column is
 * inserted or deleted. An insertion at or above a header shifts it
 * with its content; deleting a header line removes just that entry.
 * When a deletion removes the last explicit header on an axis, the
 * axis returns to automatic (the content is gone, the user did not
 * toggle headers off); an explicit-none set stays explicit none.
 * An unset axis stays unset, so an automatic header follows the
 * content on its own.
 */
export function shiftHeaderOverrides(
  overrides: HeaderOverrides,
  axis: 'row' | 'column',
  index: number,
  kind: 'insert' | 'delete',
): HeaderOverrides {
  const next = canonicalHeaderOverrides(overrides);
  const set = axis === 'row' ? next.rows : next.columns;
  if (set === undefined) return next;
  const shifted =
    kind === 'insert'
      ? set.map((value) => (value >= index ? value + 1 : value))
      : set.filter((value) => value !== index).map((value) => (value > index ? value - 1 : value));
  const result = kind === 'delete' && set.length > 0 && shifted.length === 0 ? undefined : shifted;
  if (axis === 'row') {
    if (result === undefined) {
      delete next.rows;
      delete next.row;
    } else {
      next.rows = result;
      if (result.length > 0) next.row = result[0];
      else delete next.row;
    }
  } else {
    if (result === undefined) {
      delete next.columns;
      delete next.column;
    } else {
      next.columns = result;
      if (result.length > 0) next.column = result[0];
      else delete next.column;
    }
  }
  return next;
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
export function serializeRange(selection: GridSelection, getText: (row: number, column: number) => string): string {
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
