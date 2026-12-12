import { useEffect, useId, useRef, useState } from 'react';
import { moveGridFocus, serializeCsv, serializeGridMarkdown, sortGrid, type GridData } from '../../../shared/assets';
import { columnLabel } from '../../../shared/spreadsheet';
import { headerCellIdentity, headersForCell, type HeaderOverrides } from '../../../shared/spreadsheet-grid';
import {
  gridHeaderSheetName,
  isEmptyHeaderOverrides,
  type SpreadsheetHeadersBySheet,
} from '../../../shared/spreadsheet-headers';
import { headerAssignmentForKey } from '../../utils/grid-header-shortcut';

export interface GridEditorProps {
  value: GridData;
  onChange: (value: GridData) => void;
  onSave?: (source: string, format: 'csv' | 'markdown') => void;
  format?: 'csv' | 'markdown';
  readOnly?: boolean;
  /**
   * The library-relative path of the grid file, when it is one. Header
   * assignments (Alt+Shift+C / Alt+Shift+R) persist for this path in
   * the same sidecar spreadsheet headers use, so they survive closing
   * and reopening — and for a `.csv` grid they are the same assignment
   * the spreadsheet view shows for that file. Without a path, an
   * assignment lasts only while the editor is open.
   */
  path?: string;
  /** Announces a header assignment, in the spreadsheet's own wording. */
  announce?: (message: string) => void;
}

export default function GridEditor({
  value,
  onChange,
  onSave,
  format: defaultFormat,
  readOnly = false,
  path,
  announce,
}: GridEditorProps) {
  const [active, setActive] = useState({ row: 0, column: 0 });
  const [editing, setEditing] = useState<{ row: number; column: number; text: string }>();
  const [sort, setSort] = useState<{ column: number; direction: 'ascending' | 'descending' }>();
  const [format, setFormat] = useState<'csv' | 'markdown'>(defaultFormat ?? 'csv');
  const cells = useRef(new Map<string, HTMLTableCellElement>());
  const ignoreBlur = useRef(false);
  const pendingFocus = useRef(false);
  // The header row and column in force. The columns row (row 1) is the
  // header row until Alt+Shift+C assigns another row, exactly as a
  // spreadsheet's automatic headers stand until re-assigned; there is
  // no header column until Alt+Shift+R assigns one. An assignment
  // that no longer points at a row or column the grid has (rows or
  // columns deleted since) falls back the same way.
  const [headerOverrides, setHeaderOverrides] = useState<HeaderOverrides>({});
  const storedHeadersRef = useRef<SpreadsheetHeadersBySheet>({});
  const assignedBeforeLoadRef = useRef(false);
  const headersLoadRef = useRef<Promise<unknown> | null>(null);
  const headerDescriptionId = useId();
  const columnHeaderId = `${headerDescriptionId}-column-header`;
  const rowHeaderId = `${headerDescriptionId}-row-header`;
  const headerCellIdPrefix = `${headerDescriptionId}-header-cell`;
  const headerRow =
    headerOverrides.row !== undefined && headerOverrides.row < value.rows.length + 1 ? headerOverrides.row : 0;
  const headerColumn =
    headerOverrides.column !== undefined && headerOverrides.column < value.columns.length
      ? headerOverrides.column
      : undefined;
  const loadedPathRef = useRef(path);
  useEffect(() => {
    // A different grid file starts from its own stored assignment.
    if (loadedPathRef.current !== path) {
      loadedPathRef.current = path;
      setHeaderOverrides({});
      storedHeadersRef.current = {};
      assignedBeforeLoadRef.current = false;
    }
    if (!path) return;
    let cancelled = false;
    const bridge = window.a11yNotebook?.vault;
    const load = (bridge?.getSpreadsheetHeaders?.(path).catch(() => null) ?? Promise.resolve(null)).then((stored) => {
      if (cancelled || !stored) return;
      storedHeadersRef.current = stored;
      // An assignment made before the stored one arrived wins: the
      // load must not silently undo the keypress the user just made.
      if (!assignedBeforeLoadRef.current) {
        setHeaderOverrides(stored[gridHeaderSheetName(path)] ?? {});
      }
    });
    headersLoadRef.current = load;
    return () => {
      cancelled = true;
    };
  }, [path]);
  const assignHeaders = (next: HeaderOverrides, message: string) => {
    assignedBeforeLoadRef.current = true;
    setHeaderOverrides(next);
    // Header cells change element (th/td) when the assignment moves,
    // which replaces the focused cell; put focus back on the same
    // coordinates once the new cells render.
    pendingFocus.current = true;
    announce?.(message);
    if (!path) return;
    const saveHeaders = window.a11yNotebook?.vault?.saveSpreadsheetHeaders;
    if (!saveHeaders) return;
    // Wait for the stored assignment to arrive before writing, so an
    // assignment made in the first moments cannot wipe another
    // sheet's stored entry for this file.
    void (headersLoadRef.current ?? Promise.resolve()).then(() => {
      const bySheet: SpreadsheetHeadersBySheet = { ...storedHeadersRef.current };
      const sheetName = gridHeaderSheetName(path);
      if (isEmptyHeaderOverrides(next)) delete bySheet[sheetName];
      else bySheet[sheetName] = next;
      storedHeadersRef.current = bySheet;
      return saveHeaders(path, bySheet);
    }).catch(() => {
      announce?.('The header setting could not be saved. It will last only until this file is closed.');
    });
  };
  useEffect(() => {
    if (readOnly) setEditing(undefined);
  }, [readOnly]);
  useEffect(() => {
    if (defaultFormat) setFormat(defaultFormat);
  }, [defaultFormat]);
  const position = moveGridFocus(active.row, active.column, '', value.rows.length + 1, value.columns.length);
  const key = (row: number, column: number) => `${row}:${column}`;
  useEffect(() => {
    if (pendingFocus.current) {
      cells.current.get(key(position.row, position.column))?.focus();
      pendingFocus.current = false;
    }
  }, [editing, position.row, position.column, value, headerOverrides]);
  const focus = (row: number, column: number) => {
    setActive({ row, column });
    cells.current.get(key(row, column))?.focus();
  };
  const change = (next: GridData) => {
    setSort(undefined);
    onChange(next);
  };
  const commit = () => {
    if (!editing || readOnly) return;
    const next = { columns: [...value.columns], rows: value.rows.map((row) => [...row]) };
    if (editing.row === 0) next.columns[editing.column] = editing.text;
    else if (next.rows[editing.row - 1]) next.rows[editing.row - 1][editing.column] = editing.text;
    change(next);
    setEditing(undefined);
  };
  const sortColumn = (column: number) => {
    if (readOnly) return;
    const direction = sort?.column === column && sort.direction === 'ascending' ? 'descending' : 'ascending';
    setSort({ column, direction });
    onChange(sortGrid(value, column, direction));
  };
  const renderCell = (text: string, row: number, column: number) => {
    // A header cell is a real th with its header role, and every data
    // cell points at the header cells that head it through its headers
    // attribute, so a screen reader announces the header text on
    // entering the cell — the same identification the spreadsheet grid
    // gives its headers. The description adds "Column header" or "Row
    // header" after the cell's own name.
    const identity = headerCellIdentity(headerRow, headerColumn, row, column, headerCellIdPrefix);
    const Component = identity ? 'th' : 'td';
    const isEditing = !readOnly && editing?.row === row && editing.column === column;
    const describedBy =
      row === headerRow || column === headerColumn
        ? [row === headerRow ? columnHeaderId : '', column === headerColumn ? rowHeaderId : '']
            .filter(Boolean)
            .join(' ')
        : undefined;
    return (
      <Component
        key={column}
        role={identity?.role ?? 'gridcell'}
        id={identity?.id}
        headers={headersForCell(row, column, headerRow, headerColumn, headerCellIdPrefix)}
        scope={identity ? (identity.role === 'columnheader' ? 'col' : 'row') : undefined}
        aria-colindex={column + 1}
        aria-label={row === 0 ? `Column ${column + 1}: ${text || 'Empty'}` : undefined}
        aria-describedby={describedBy}
        aria-sort={row === 0 && headerRow === 0 ? (sort?.column === column ? sort.direction : 'none') : undefined}
        ref={(element) => {
          if (element) cells.current.set(key(row, column), element);
          else cells.current.delete(key(row, column));
        }}
        tabIndex={position.row === row && position.column === column ? 0 : -1}
        onFocus={(event) => {
          if (event.target === event.currentTarget) setActive({ row, column });
        }}
        onClick={() => {
          if (!isEditing) focus(row, column);
        }}
        onKeyDown={(event) => {
          // While a cell edit is open its textarea owns the keys, so
          // the header shortcuts never fire mid-edit; and this handler
          // only runs for the focused cell, so they never fire when
          // the grid does not have focus. Alt+Shift+C makes this row
          // the header row, Alt+Shift+R makes this column the header
          // column — the same keys, assignment, and announcement as
          // in a spreadsheet, matched by physical key so Mac
          // Option+Shift assigns too.
          if (isEditing || event.target !== event.currentTarget) return;
          const headerAssignment = headerAssignmentForKey(event);
          if (headerAssignment === 'row') {
            event.preventDefault();
            event.stopPropagation();
            assignHeaders({ ...headerOverrides, row }, `Row ${row + 1} is now the header row.`);
            return;
          }
          if (headerAssignment === 'column') {
            event.preventDefault();
            event.stopPropagation();
            assignHeaders(
              { ...headerOverrides, column },
              `Column ${columnLabel(column)} is now the header column.`,
            );
            return;
          }
          if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
            event.preventDefault();
            const next = moveGridFocus(row, column, event.key, value.rows.length + 1, value.columns.length);
            focus(next.row, next.column);
          } else if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            focus(
              event.ctrlKey ? (event.key === 'Home' ? 0 : value.rows.length) : row,
              event.key === 'Home' ? 0 : value.columns.length - 1,
            );
          } else if ((event.key === 'Enter' || event.key === 'F2') && !readOnly) {
            event.preventDefault();
            ignoreBlur.current = false;
            setEditing({ row, column, text });
          } else if (event.key === ' ' && row === 0) {
            event.preventDefault();
            sortColumn(column);
          }
        }}
      >
        {isEditing ? (
          <textarea
            autoFocus
            rows={2}
            aria-label={`Edit row ${row === 0 ? 'header' : row}, column ${column + 1}`}
            value={editing.text}
            onChange={(event) => setEditing({ ...editing, text: event.target.value })}
            onBlur={() => {
              if (!ignoreBlur.current) commit();
              ignoreBlur.current = false;
            }}
            onKeyDown={(event) => {
              if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Escape') {
                event.preventDefault();
                ignoreBlur.current = true;
                pendingFocus.current = true;
                if (event.key === 'Enter') commit();
                else setEditing(undefined);
              }
              event.stopPropagation();
            }}
          />
        ) : row === 0 ? (
          <>
            {text || 'Empty'}
            {!readOnly && (
              <button
                type="button"
                tabIndex={-1}
                aria-label={`Sort column ${column + 1}: ${text || 'Empty'}`}
                onClick={(event) => {
                  event.stopPropagation();
                  sortColumn(column);
                }}
              >
                Sort
              </button>
            )}
          </>
        ) : (
          <span style={{ whiteSpace: 'pre-wrap' }}>{text || '\u00a0'}</span>
        )}
      </Component>
    );
  };
  return (
    <section aria-label="Grid editor">
      <span id={columnHeaderId} className="visually-hidden">
        Column header
      </span>
      <span id={rowHeaderId} className="visually-hidden">
        Row header
      </span>
      <p>
        Arrow keys move between cells. Enter edits or saves an edit; Shift+Enter adds a line, Escape cancels. Space
        sorts a header. Alt+Shift+C makes the current row the header row; Alt+Shift+R makes the current column the
        header column.
      </p>
      <table
        role="grid"
        aria-label="Editable grid"
        aria-readonly={readOnly}
        aria-rowcount={value.rows.length + 1}
        aria-colcount={value.columns.length}
      >
        <thead>
          <tr role="row" aria-rowindex={1}>
            {value.columns.map((text, column) => renderCell(text, 0, column))}
          </tr>
        </thead>
        <tbody>
          {value.rows.map((row, index) => (
            <tr key={index} role="row" aria-rowindex={index + 2}>
              {row.map((text, column) => renderCell(text, index + 1, column))}
            </tr>
          ))}
        </tbody>
      </table>
      {!readOnly && (
        <div>
          <button
            type="button"
            onClick={() => change({ ...value, rows: [...value.rows, value.columns.map(() => '')] })}
          >
            Add row
          </button>
          <button
            type="button"
            disabled={position.row === 0}
            onClick={() => {
              change({ ...value, rows: value.rows.filter((_, index) => index !== position.row - 1) });
              setActive({ ...position, row: Math.max(0, position.row - 1) });
            }}
          >
            Delete selected row
          </button>
          <button
            type="button"
            onClick={() =>
              change({
                columns: [...value.columns, `Column ${value.columns.length + 1}`],
                rows: value.rows.map((row) => [...row, '']),
              })
            }
          >
            Add column
          </button>
          <button
            type="button"
            disabled={value.columns.length <= 1}
            onClick={() => {
              change({
                columns: value.columns.filter((_, index) => index !== position.column),
                rows: value.rows.map((row) => row.filter((_, index) => index !== position.column)),
              });
              setActive({ ...position, column: Math.max(0, position.column - 1) });
            }}
          >
            Delete selected column
          </button>
          {onSave && (
            <>
              {/* A fixed format (a Grid file is always Markdown) needs
                  no chooser; offering CSV there only invites an error. */}
              {defaultFormat === undefined ? (
                <label>
                  Grid save format
                  <select value={format} onChange={(event) => setFormat(event.target.value as 'csv' | 'markdown')}>
                    <option value="csv">CSV</option>
                    <option value="markdown">Markdown</option>
                  </select>
                </label>
              ) : null}
              <button
                type="button"
                onClick={() => onSave(format === 'csv' ? serializeCsv(value) : serializeGridMarkdown(value), format)}
              >
                Save grid
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
