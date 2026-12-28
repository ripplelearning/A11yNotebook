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
  if (next.dropdowns) {
    next.dropdowns = Object.fromEntries(
      Object.entries(next.dropdowns).map(([key, options]) => [key, [...options]]),
    );
  }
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
 * structural columns row (row 1) is its automatic header row and it
 * has no automatic header column. An explicit assignment wins over
 * the automatic header on its own axis only.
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
      mode === 'grid' ? undefined : detectHeaderColumn(rows),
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
 * header sets in force, which rows and columns are blank separators
 * between tables, and whether native `th` + `scope` association is
 * exact for this sheet.
 *
 * A blank row or column (no text anywhere in it, and not itself an
 * assigned header — an assigned empty interior row is a header, not a
 * separator) separates two tables. A cell's column header is the
 * nearest header row at or above it in its own segment, its row
 * header the nearest header column at or left of it in its segment;
 * separator cells have no headers, a header cell has only its
 * perpendicular header, and an intersection cell has neither.
 *
 * `scopeSafe` is false when `scope` would over-associate: more than
 * one header row or column, or a blank separator with more table
 * below or right of a header. Chromium computes header association
 * from `th` + `scope` and ignores the `headers` attribute, and
 * `scope` has no range limit, so in a multi-table sheet a lower
 * table's cells would also associate with the upper table's headers.
 * Multi-table sheets therefore render header cells as `th` WITHOUT
 * `scope` and give each cell its computed headers as an
 * aria-describedby naming them ("Column header: Rent"), which speaks
 * exactly the segment's headers. Single-table sheets keep native
 * `th` + `scope` plus the `headers` attribute, and no describedby
 * header text, so headers never double-speak.
 */
export interface HeaderContext {
  headerRows: number[];
  headerColumns: number[];
  scopeSafe: boolean;
  isBlankRow: (row: number) => boolean;
  isBlankColumn: (column: number) => boolean;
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
  let scopeSafe = headerRows.length <= 1 && headerColumns.length <= 1;
  if (scopeSafe && headerRows.length === 1) {
    for (let row = headerRows[0] + 1; row < rows.length; row += 1) {
      if (!isBlankRow(row)) continue;
      // A separator below the header with more table under it: scope
      // would carry the header across the blank row into that table.
      for (let below = row + 1; below < rows.length; below += 1) {
        if (!isBlankRow(below)) scopeSafe = false;
      }
    }
  }
  if (scopeSafe && headerColumns.length === 1) {
    for (let column = headerColumns[0] + 1; column < width; column += 1) {
      if (!isBlankColumn(column)) continue;
      for (let right = column + 1; right < width; right += 1) {
        if (!isBlankColumn(right)) scopeSafe = false;
      }
    }
  }
  return { headerRows, headerColumns, scopeSafe, isBlankRow, isBlankColumn };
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
export function headerDescriptionIn(
  context: HeaderContext,
  row: number,
  column: number,
): string | undefined {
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
 * The native header identity of a cell: header-row cells render as
 * `<th scope="col">`, header-column cells as `<th scope="row">`, and
 * an intersection (corner) cell as `<th scope="col">`. Native table
 * semantics are what Chromium uses to compute the header association
 * a screen reader announces; a td with a header role never enrolls
 * in that scan, which is why column headers were not spoken before
 * 1.9.42. In a multi-table sheet the scope is withheld (see
 * HeaderContext.scopeSafe) and the computed headers are described
 * instead. Null for an ordinary data cell.
 */
export function headerCellIdentityIn(
  context: HeaderContext,
  row: number,
  column: number,
  idPrefix: string,
): { scope: 'col' | 'row' | undefined; role: 'columnheader' | 'rowheader'; id: string } | null {
  const flags = headerFlagsIn(context, row, column);
  if (!flags.columnHeader && !flags.rowHeader) return null;
  const role = flags.columnHeader ? 'columnheader' : 'rowheader';
  return {
    scope: context.scopeSafe ? (flags.columnHeader ? 'col' : 'row') : undefined,
    role,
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
 * or left of the first header column get no header on that axis.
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
      if (context.isBlankRow(between)) return undefined;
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
    return context.isBlankRow(row) ? {} : { columnHeader: nearestRow() };
  }
  if (context.isBlankRow(row) || context.isBlankColumn(column)) return {};
  return { columnHeader: nearestRow(), rowHeader: nearestColumn() };
}

/**
 * The `headers` value for a cell: the ids of the header cells that
 * head it, for the engines that honor the attribute (Firefox,
 * Safari). Undefined in a multi-table sheet, where the computed
 * headers are described instead so they cannot double-speak, and
 * undefined when the cell has no headers.
 */
export function headersForCellIn(
  context: HeaderContext,
  row: number,
  column: number,
  idPrefix: string,
): string | undefined {
  if (!context.scopeSafe) return undefined;
  const computed = computedHeadersForCell(context, row, column);
  const ids: string[] = [];
  if (computed.columnHeader) ids.push(headerCellCoordinateId(computed.columnHeader.row, column, idPrefix));
  if (computed.rowHeader) ids.push(headerCellCoordinateId(row, computed.rowHeader.column, idPrefix));
  return ids.length > 0 ? ids.join(' ') : undefined;
}

/** Single-header form of headersForCellIn, kept for compatibility. */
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

function headerDescriptionSpanId(kind: 'column' | 'row', row: number, column: number, idPrefix: string): string {
  return `${idPrefix}-desc-${kind}-${row}-${column}`;
}

/**
 * The aria-describedby ids naming a cell's computed headers in a
 * multi-table sheet, where scope is withheld: one id per header with
 * text, pointing at the spans headerDescriptionSpans renders. Empty
 * in a single-table sheet, where native scope association speaks the
 * headers and a description would double-speak them.
 */
export function headerDescriptionIdsIn(
  context: HeaderContext,
  row: number,
  column: number,
  idPrefix: string,
  getText: (row: number, column: number) => string,
): string[] {
  if (context.scopeSafe) return [];
  const computed = computedHeadersForCell(context, row, column);
  const ids: string[] = [];
  if (computed.columnHeader && getText(computed.columnHeader.row, column).trim() !== '') {
    ids.push(headerDescriptionSpanId('column', computed.columnHeader.row, column, idPrefix));
  }
  if (computed.rowHeader && getText(row, computed.rowHeader.column).trim() !== '') {
    ids.push(headerDescriptionSpanId('row', row, computed.rowHeader.column, idPrefix));
  }
  return ids;
}

/**
 * The visually hidden spans a multi-table sheet renders so each
 * cell's describedby can name its segment's headers: "Column header:
 * Rent" for every header-row cell with text, "Row header: January"
 * for every header-column cell with text. Empty in a single-table
 * sheet.
 */
export function headerDescriptionSpans(
  context: HeaderContext,
  rowCount: number,
  columnCount: number,
  idPrefix: string,
  getText: (row: number, column: number) => string,
): { id: string; text: string }[] {
  if (context.scopeSafe) return [];
  const spans: { id: string; text: string }[] = [];
  for (const headerRow of context.headerRows) {
    for (let column = 0; column < columnCount; column += 1) {
      const text = getText(headerRow, column).trim();
      if (text !== '') {
        spans.push({ id: headerDescriptionSpanId('column', headerRow, column, idPrefix), text: `Column header: ${text}` });
      }
    }
  }
  for (const headerColumn of context.headerColumns) {
    for (let row = 0; row < rowCount; row += 1) {
      const text = getText(row, headerColumn).trim();
      if (text !== '') {
        spans.push({ id: headerDescriptionSpanId('row', row, headerColumn, idPrefix), text: `Row header: ${text}` });
      }
    }
  }
  return spans;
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
  const result = added
    ? [...resolved, index].sort((a, b) => a - b)
    : resolved.filter((value) => value !== index);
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
    return added && result[0] === index
      ? `${subject} is now the ${noun}.`
      : `${first} ${only} is the ${noun}.`;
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
