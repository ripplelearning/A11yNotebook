import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  insertGridColumnLeft,
  insertGridRowAbove,
  serializeCsv,
  serializeGridMarkdown,
  sortGrid,
  sortGridByRow,
  type GridData,
} from '../../../shared/assets';
import { columnLabel } from '../../../shared/spreadsheet';
import {
  buildHeaderContext,
  buildMergedCellMap,
  canonicalHeaderOverrides,
  cellReference,
  conciseCellLabel,
  clampPosition,
  cloneHeaderOverrides,
  describeSelection,
  hasExplicitHeaders,
  headerAssignmentAnnouncement,
  headerCellIdentityIn,
  headerDescriptionIdsIn,
  headerDescriptionSpans,
  headerFlagsIn,
  isCellInSelection,
  moveActive,
  moveBlock,
  movePage,
  moveToEdge,
  normalizeSelection,
  parseTabSeparated,
  resetHeaderOverrides,
  selectionCellCount,
  serializeRange,
  shiftHeaderOverrides,
  toggleHeaderAssignment,
  type GridPosition,
  type GridSelection,
  type HeaderOverrides,
  type HeaderSpeechMode,
} from '../../../shared/spreadsheet-grid';
import {
  gridHeaderSheetName,
  isEmptyHeaderOverrides,
  type SpreadsheetHeadersBySheet,
} from '../../../shared/spreadsheet-headers';
import { shiftDropdownsForDelete, shiftDropdownsForInsert } from '../../../shared/spreadsheet-dropdowns';
import { headerAssignmentForKey } from '../../utils/grid-header-shortcut';
import { isLeakedScreenReaderChord, isScreenReaderModifierHeld } from '../../utils/screen-reader-keys';
import { readSystemClipboardText, writeSystemClipboardText } from '../../system-clipboard-text';
import { useConfirmationAnnouncer } from '../../utils/use-assertive-announcer';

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
   * assignment lasts only while the editor is open. Opening a grid
   * file also moves focus to its first cell, once per opened path.
   */
  path?: string;
  /**
   * Bumped by the host each time this grid is opened from outside
   * (Notes and Files, Favorites), so reopening the grid that is
   * already open moves focus into its first cell again. Saves and
   * reloads do not bump it and never steal focus.
   */
  openRequestVersion?: number;
  /** Announces grid actions, in the spreadsheet's own wording where one exists. */
  announce?: (message: string) => void;
  /**
   * The host's save (Ctrl+S) registers through here: calling the
   * function commits any open cell edit in place and returns the
   * grid as it stands after the commit, with whether the commit
   * changed anything. The editor text is local until it commits, so
   * a save that read the host's grid state directly would write the
   * cell's old text and lose the edit.
   */
  commitEditRef?: MutableRefObject<(() => { value: GridData; changed: boolean }) | null>;
  /**
   * Header speech from Settings: 'concise' (default) folds the
   * changed header into the focused cell's name on plain grid
   * cells; 'standard' keeps header roles and described headers.
   * See conciseCellLabel.
   */
  headerSpeech?: HeaderSpeechMode;
  /**
   * The "Show command/action buttons in the UI" setting. When false,
   * the Add row / Delete selected row / Add column / Delete selected
   * column / Save grid button strip (and its save-format chooser) is
   * not rendered; the cell context menu, keyboard growth, and Ctrl+S
   * still reach every one of those actions. Defaults to shown, like
   * the other command-button surfaces; the app passes the resolved
   * setting.
   */
  showCommandButtons?: boolean;
}

interface SortState {
  kind: 'column' | 'row';
  index: number;
  direction: 'ascending' | 'descending';
}

/** One grid undo step: the grid, headers, sort, and selection before the change. */
interface GridUndoStep {
  value: GridData;
  headerOverrides: HeaderOverrides;
  sort: SortState | undefined;
  selection: GridSelection;
}

const FIRST_CELL: GridSelection = { anchor: { row: 0, column: 0 }, active: { row: 0, column: 0 } };
// A grid has no merged cells; the shared movement helpers take the
// spreadsheet's merged map, so they get an empty one.
const NO_MERGED_CELLS = buildMergedCellMap([]);
const UNDO_STACK_LIMIT = 50;
/**
 * How long a grid announcement waits before it is handed to the status
 * region. The confirmation must land after any focus move from the
 * same action (returning from the cell menu to the cell), or the
 * screen reader speaks the focused cell over it and the confirmation
 * is never heard — the 1.9.40 retest's header-assignment complaint.
 * This mirrors the settle delay in status-announcer.ts, so the
 * confirmation follows the cell announcement either way the host
 * wires the announce prop.
 */
const ANNOUNCE_SETTLE_MS = 60;

function copyGrid(value: GridData): GridData {
  return { columns: [...value.columns], rows: value.rows.map((row) => [...row]) };
}

export default function GridEditor({
  value,
  onChange,
  onSave,
  format: defaultFormat,
  readOnly = false,
  path,
  openRequestVersion,
  announce,
  commitEditRef,
  headerSpeech = 'concise',
  showCommandButtons = true,
}: GridEditorProps) {
  const concise = headerSpeech === 'concise';
  const [selection, setSelection] = useState<GridSelection>(FIRST_CELL);
  // The cell focus came from, for changed-only header speech: in
  // concise mode the active cell's name folds in only the header
  // axis that changed since this baseline; in standard mode its
  // aria-describedby names only that axis, while every other cell
  // describes both axes. Null means focus is arriving fresh
  // (opening, first focus into the grid, a click, Ctrl+Home/
  // Ctrl+End, a menu return). Navigation sets the baseline and the
  // selection in the same batch, so the new name or description is
  // committed to the DOM before the focus effect moves focus; one
  // updated after focus lands would be read stale or not at all.
  // See conciseCellLabel and headerDescriptionIdsIn.
  const [headerBaseline, setHeaderBaseline] = useState<GridPosition | null>(null);
  const [editing, setEditing] = useState<{
    row: number;
    column: number;
    text: string;
    origin: 'type' | 'f2';
  }>();
  const [sort, setSort] = useState<SortState>();
  const [format, setFormat] = useState<'csv' | 'markdown'>(defaultFormat ?? 'csv');
  // The cell the context menu was opened for, with its screen position.
  const [cellMenu, setCellMenu] = useState<{ row: number; column: number; x: number; y: number } | null>(null);
  const [cellMenuPosition, setCellMenuPosition] = useState({ x: 0, y: 0 });
  // Confirmations for actions that also move focus (header
  // assignment and removal, insert) go through the same polite
  // role="status" region the spreadsheet uses, cleared immediately
  // and set after ~450 ms with focus returned first, so the message
  // queues behind the focused cell's re-announcement: the assertive
  // region was cancelled by that utterance (December 28, 2026
  // retest). See utils/use-assertive-announcer.
  const { confirmationMessage, announceConfirmation } = useConfirmationAnnouncer();
  const cells = useRef(new Map<string, HTMLTableCellElement>());
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const cellMenuRef = useRef<HTMLDivElement | null>(null);
  const ignoreBlur = useRef(false);
  const pendingFocus = useRef(false);
  const gridHasFocus = useRef(false);
  // In-app copy when the system clipboard is unavailable, mirroring
  // the spreadsheet: copy stores the tab-separated text here too, and
  // paste falls back to it when reading the system clipboard fails.
  const internalClipboard = useRef<string | null>(null);
  const undoStack = useRef<GridUndoStep[]>([]);
  const redoStack = useRef<GridUndoStep[]>([]);
  // The last value this editor handed to onChange. A value arriving
  // from outside (discard edits, a reload) is not ours, and the undo
  // history built on the old value must not resurrect it.
  const emittedValue = useRef(value);
  const announceTimer = useRef<ReturnType<typeof setTimeout>>();
  const announceGeneration = useRef(0);
  // The path whose grid already took focus on open; a save or reload
  // for the same path must not steal focus back to the first cell.
  const focusedPath = useRef<string | null>(null);
  const focusedOpenRequest = useRef<number | undefined>(undefined);
  // The header rows and columns in force. The columns row (row 1) is
  // the automatic header row and column A the automatic header
  // column; Alt+Shift+C / Alt+Shift+R add further header rows or
  // columns for further tables (separated by a blank row or column)
  // or remove one — Alt+Shift+R on column A removes the automatic
  // header column until reset or re-assignment. The same sidecar
  // record the spreadsheet view uses for a shared CSV, dropdowns
  // included. See buildHeaderContext.
  const [headerOverrides, setHeaderOverrides] = useState<HeaderOverrides>({});
  const storedHeadersRef = useRef<SpreadsheetHeadersBySheet>({});
  const assignedBeforeLoadRef = useRef(false);
  const headersLoadRef = useRef<Promise<unknown> | null>(null);
  const headerDescriptionId = useId();
  const columnHeaderId = `${headerDescriptionId}-column-header`;
  const rowHeaderId = `${headerDescriptionId}-row-header`;
  const headerCellIdPrefix = `${headerDescriptionId}-header-cell`;
  const rowCount = value.rows.length + 1;
  const columnCount = value.columns.length;
  const bounds = { rowCount, columnCount };
  const headerContext = useMemo(
    () =>
      buildHeaderContext(
        [value.columns, ...value.rows].map((row) => row.map((text) => ({ text }))),
        headerOverrides,
        'grid',
      ),
    [value, headerOverrides],
  );
  const headerRows = headerContext.headerRows;
  const headerColumns = headerContext.headerColumns;
  // When header identity changes, header cells remount between td
  // and th; the focus effect restores focus after the commit.
  const headerIdentityKey = `${headerRows.join(',')}|${headerColumns.join(',')}`;
  const position = clampPosition(selection.active.row, selection.active.column, bounds);
  const key = (row: number, column: number) => `${row}:${column}`;
  const cellText = (row: number, column: number): string =>
    row === 0 ? (value.columns[column] ?? '') : (value.rows[row - 1]?.[column] ?? '');

  /** Announce after the focus move from the same action settles; see ANNOUNCE_SETTLE_MS. */
  const announceGrid = (message: string) => {
    if (!announce) return;
    const generation = ++announceGeneration.current;
    clearTimeout(announceTimer.current);
    announceTimer.current = setTimeout(() => {
      // A newer grid announcement supersedes a pending one, so a stale
      // confirmation never overwrites the answer to the latest action.
      if (generation === announceGeneration.current) announce(message);
    }, ANNOUNCE_SETTLE_MS);
  };
  // Install the screen-reader modifier tracker while the grid is
  // open, so an Insert press that precedes the first typed character
  // is already being tracked when a leaked chord arrives.
  useEffect(() => {
    isScreenReaderModifierHeld();
  }, []);
  useEffect(
    () => () => {
      announceGeneration.current += 1;
      clearTimeout(announceTimer.current);
    },
    [],
  );

  const loadedPathRef = useRef(path);
  useEffect(() => {
    // A different grid file starts from its own stored assignment,
    // selection, and undo history.
    if (loadedPathRef.current !== path) {
      loadedPathRef.current = path;
      setHeaderOverrides({});
      storedHeadersRef.current = {};
      assignedBeforeLoadRef.current = false;
      setHeaderBaseline(null);
      setSelection(FIRST_CELL);
      setEditing(undefined);
      setCellMenu(null);
      setSort(undefined);
      undoStack.current = [];
      redoStack.current = [];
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

  // Opening a grid file lands focus in the grid's first cell, once per
  // opened path — like opening a spreadsheet — instead of leaving
  // focus in the Notes and Files grid. Saves and reloads for the same
  // path never re-steal it. Creating a grid is the one exception the
  // workspace owns: after a create it focuses the Asset file select
  // once loading finishes, which runs after this and wins.
  useEffect(() => {
    if (!path) return;
    if (focusedPath.current === path && focusedOpenRequest.current === openRequestVersion) return;
    const first = cells.current.get('0:0');
    if (!first) return;
    focusedPath.current = path;
    focusedOpenRequest.current = openRequestVersion;
    gridHasFocus.current = true;
    pendingFocus.current = true;
    setHeaderBaseline(null);
    setSelection(FIRST_CELL);
    first.focus();
  }, [path, openRequestVersion, rowCount, columnCount]);

  // A value that did not come from this editor (discarded edits, a
  // reload) invalidates the undo history built on the old value.
  useEffect(() => {
    if (value !== emittedValue.current) {
      emittedValue.current = value;
      undoStack.current = [];
      redoStack.current = [];
      setSort(undefined);
    }
  }, [value]);

  useEffect(() => {
    if (readOnly) setEditing(undefined);
  }, [readOnly]);
  useEffect(() => {
    if (defaultFormat) setFormat(defaultFormat);
  }, [defaultFormat]);

  // Row and column deletes can leave the selection past the end of
  // the grid: pull it back in bounds.
  useEffect(() => {
    setSelection((prev) => {
      const anchor = clampPosition(prev.anchor.row, prev.anchor.column, { rowCount, columnCount });
      const active = clampPosition(prev.active.row, prev.active.column, { rowCount, columnCount });
      if (
        anchor.row === prev.anchor.row &&
        anchor.column === prev.anchor.column &&
        active.row === prev.active.row &&
        active.column === prev.active.column
      )
        return prev;
      return { anchor, active };
    });
  }, [rowCount, columnCount]);

  // Keep DOM focus on the active cell while the grid owns focus:
  // arrow moves, commits, menu actions, and undo all land there. The
  // editor textarea and the cell menu manage their own focus while
  // they are open, and a change made from the buttons below the grid
  // never steals focus back into it.
  useEffect(() => {
    if (editing || cellMenu) return;
    if (!gridHasFocus.current && !pendingFocus.current) return;
    pendingFocus.current = false;
    cells.current.get(key(position.row, position.column))?.focus();
    // headerIdentityKey and headerSpeech: assigning or removing
    // headers, or switching header speech in Settings, remounts the
    // focused cell between td and th, dropping focus. The editing
    // cell renders as a td until commit, so an open editor and its
    // caret never remount.
  }, [selection, editing, cellMenu, position.row, position.column, headerIdentityKey, headerSpeech]);

  // The editor textarea takes focus when it opens, caret at the end.
  const editingRow = editing?.row;
  const editingColumn = editing?.column;
  useEffect(() => {
    if (editingRow === undefined) return;
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
  }, [editingRow, editingColumn]);

  // Opening the menu moves focus to its first item and clamps it into
  // the viewport, like the spreadsheet cell menu.
  useEffect(() => {
    if (!cellMenu) return;
    const element = cellMenuRef.current;
    const first = element?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus();
    if (element) {
      const boundsRect = element.getBoundingClientRect();
      setCellMenuPosition({
        x: Math.max(0, Math.min(cellMenu.x, window.innerWidth - boundsRect.width)),
        y: Math.max(0, Math.min(cellMenu.y, window.innerHeight - boundsRect.height)),
      });
    }
  }, [cellMenu]);

  const persistHeaders = (next: HeaderOverrides) => {
    if (!path) return;
    const saveHeaders = window.a11yNotebook?.vault?.saveSpreadsheetHeaders;
    if (!saveHeaders) return;
    // Wait for the stored assignment to arrive before writing, so an
    // assignment made in the first moments cannot wipe another
    // sheet's stored entry for this file.
    void (headersLoadRef.current ?? Promise.resolve())
      .then(() => {
        const bySheet: SpreadsheetHeadersBySheet = { ...storedHeadersRef.current };
        const sheetName = gridHeaderSheetName(path);
        if (isEmptyHeaderOverrides(next)) delete bySheet[sheetName];
        else bySheet[sheetName] = next;
        storedHeadersRef.current = bySheet;
        return saveHeaders(path, bySheet);
      })
      .catch(() => {
        announceGrid('The header setting could not be saved. It will last only until this file is closed.');
      });
  };

  const storeHeaders = (next: HeaderOverrides) => {
    assignedBeforeLoadRef.current = true;
    setHeaderOverrides(next);
    persistHeaders(next);
  };

  /**
   * Alt+Shift+C / Alt+Shift+R and the cell menu toggle a header row
   * or column: assigning adds it to the header set, keeping the
   * existing headers (several tables per grid, separated by a blank
   * row or column), and pressing again on a header row or column
   * removes just that one. Both directions announce what changed
   * and which header rows or columns remain. Focus returns to the
   * cell before the confirmation is queued; the td/th remount the
   * toggle causes is covered by the focus effect.
   */
  const toggleHeaderRow = (row: number) => {
    const toggled = toggleHeaderAssignment(headerOverrides, 'row', row, headerRows);
    storeHeaders(toggled.overrides);
    closeCellMenu();
    announceConfirmation(headerAssignmentAnnouncement('row', row, toggled.added, toggled.result));
  };

  const toggleHeaderColumn = (column: number) => {
    const toggled = toggleHeaderAssignment(headerOverrides, 'column', column, headerColumns);
    storeHeaders(toggled.overrides);
    closeCellMenu();
    announceConfirmation(headerAssignmentAnnouncement('column', column, toggled.added, toggled.result));
  };

  const resetHeaders = () => {
    // Resetting clears every table's headers back to the automatic
    // row 1 header row and column A header column. It keeps any
    // dropdowns in the shared record: a CSV grid's dropdowns belong
    // to the spreadsheet view of the same file and must not be wiped
    // from here.
    storeHeaders(resetHeaderOverrides(headerOverrides));
    closeCellMenu();
    announceConfirmation('Automatic headers restored.');
  };

  const emit = (next: GridData) => {
    emittedValue.current = next;
    onChange(next);
  };

  /**
   * Apply a grid change and record the step it replaces, so Ctrl+Z
   * can restore it — value, header assignment, sort, and selection
   * together, which is what makes inserting a row or column above a
   * header undoable as one step. Every mutation goes through here.
   */
  const applyChange = (
    next: GridData,
    options: { headerOverrides?: HeaderOverrides; sort?: SortState; selection?: GridSelection } = {},
  ) => {
    undoStack.current.push({ value, headerOverrides: cloneHeaderOverrides(headerOverrides), sort, selection });
    if (undoStack.current.length > UNDO_STACK_LIMIT) undoStack.current.shift();
    redoStack.current = [];
    if (options.headerOverrides !== undefined) {
      assignedBeforeLoadRef.current = true;
      setHeaderOverrides(options.headerOverrides);
      persistHeaders(options.headerOverrides);
    }
    setSort(options.sort);
    if (options.selection) setSelection(options.selection);
    emit(next);
  };

  const restoreStep = (step: GridUndoStep) => {
    if (
      JSON.stringify(canonicalHeaderOverrides(step.headerOverrides)) !==
      JSON.stringify(canonicalHeaderOverrides(headerOverrides))
    ) {
      assignedBeforeLoadRef.current = true;
      setHeaderOverrides(cloneHeaderOverrides(step.headerOverrides));
      persistHeaders(step.headerOverrides);
    }
    setSort(step.sort);
    setHeaderBaseline(null);
    setSelection(step.selection);
    pendingFocus.current = true;
    gridHasFocus.current = true;
    emit(step.value);
  };

  const undoGrid = () => {
    const step = undoStack.current.pop();
    if (!step) {
      announceGrid('Nothing to undo in the grid.');
      return;
    }
    redoStack.current.push({ value, headerOverrides: cloneHeaderOverrides(headerOverrides), sort, selection });
    restoreStep(step);
    announceGrid('Undid the last grid change.');
  };

  const redoGrid = () => {
    const step = redoStack.current.pop();
    if (!step) {
      announceGrid('Nothing to redo in the grid.');
      return;
    }
    undoStack.current.push({ value, headerOverrides: cloneHeaderOverrides(headerOverrides), sort, selection });
    if (undoStack.current.length > UNDO_STACK_LIMIT) undoStack.current.shift();
    restoreStep(step);
    announceGrid('Redid the grid change.');
  };

  const applySelection = (
    next: GridSelection,
    announceRange: boolean,
    options: { bothHeaders?: boolean; from?: GridPosition } = {},
  ) => {
    // Changed-only header speech, batched with the selection so the
    // target name (concise) or description (standard) is in the DOM
    // before focus lands. A move that stays put leaves the baseline
    // alone; fresh arrivals take the fresh-arrival form.
    if (options.bothHeaders) {
      setHeaderBaseline(null);
    } else if (next.active.row !== selection.active.row || next.active.column !== selection.active.column) {
      setHeaderBaseline(options.from ?? { ...selection.active });
    }
    setSelection(next);
    if (announceRange && selectionCellCount(next) > 1) announceGrid(describeSelection(next));
  };

  const beginEdit = (row: number, column: number, initialText?: string, origin: 'type' | 'f2' = 'f2') => {
    if (readOnly) return;
    // Editing a cell focus did not come from (a double-click) is a
    // fresh arrival; editing the active cell keeps its baseline, so
    // the editor inherits exactly the description the cell spoke.
    if (selection.active.row !== row || selection.active.column !== column) setHeaderBaseline(null);
    ignoreBlur.current = false;
    setSelection({ anchor: { row, column }, active: { row, column } });
    setEditing({ row, column, text: initialText ?? cellText(row, column), origin });
  };

  const tabTarget = (row: number, column: number, forward: boolean): GridPosition => {
    if (forward) {
      if (column < columnCount - 1) return { row, column: column + 1 };
      if (row < rowCount - 1) return { row: row + 1, column: 0 };
      return { row, column };
    }
    if (column > 0) return { row, column: column - 1 };
    if (row > 0) return { row: row - 1, column: columnCount - 1 };
    return { row, column };
  };

  /**
   * Commit the open edit and move: Enter moves to the first column
   * of the next row (growing a row at the bottom), Tab moves
   * sideways (growing a column at the right edge), an arrow from a
   * typing edit moves that way. Growth and the edit are one undo
   * step. Returns the grid after the commit and whether it changed,
   * so a save can write the committed text instead of the stale
   * pre-commit value; with no edit open it returns the grid as-is.
   */
  const commitEdit = (move: 'stay' | 'next-row' | GridPosition): { value: GridData; changed: boolean } => {
    if (!editing || readOnly) return { value, changed: false };
    const { row, column, text } = editing;
    const next = copyGrid(value);
    if (row === 0) next.columns[column] = text;
    else if (next.rows[row - 1]) next.rows[row - 1][column] = text;
    let target: GridPosition = { row, column };
    let grew: string | undefined;
    if (move === 'next-row') {
      if (row === rowCount - 1) {
        next.rows.push(next.columns.map(() => ''));
        grew = `Row ${rowCount + 1} added.`;
      }
      target = { row: row + 1, column: 0 };
    } else if (move !== 'stay') {
      target = move;
      if (target.column >= columnCount) {
        next.columns.push(`Column ${columnCount + 1}`);
        for (const cellsRow of next.rows) cellsRow.push('');
        grew = `Column ${columnLabel(target.column)} added.`;
      }
    }
    ignoreBlur.current = true;
    pendingFocus.current = true;
    gridHasFocus.current = true;
    if (target.row !== row || target.column !== column) setHeaderBaseline({ row, column });
    setEditing(undefined);
    const changed = text !== cellText(row, column) || grew !== undefined;
    if (changed) {
      applyChange(next, { selection: { anchor: target, active: target } });
    } else {
      setSelection({ anchor: target, active: target });
    }
    // No "Row N added" / "Column X added" announcement: it raced
    // the landing cell's readout and was heard instead of its
    // header (December 30, 2026 retest). The landing name states
    // the new row or column. The same suppression applies to the
    // Enter and Tab growth moves below, in both header-speech
    // modes; the Add row/Add column buttons keep their
    // confirmations, as focus stays put there.
    return { value: changed ? next : value, changed };
  };

  // The host's save commits through here; re-registered every render
  // so the closure always sees the current edit and grid. A layout
  // effect for the same reason as the workspace's save registration:
  // no Ctrl+S may run a stale commit closure.
  useLayoutEffect(() => {
    if (!commitEditRef) return;
    commitEditRef.current = () => commitEdit('stay');
    return () => {
      commitEditRef.current = null;
    };
  });

  const cancelEdit = () => {
    if (!editing) return;
    ignoreBlur.current = true;
    pendingFocus.current = true;
    gridHasFocus.current = true;
    setSelection({
      anchor: { row: editing.row, column: editing.column },
      active: { row: editing.row, column: editing.column },
    });
    setEditing(undefined);
  };

  // Space-sort is only safe in the classic single-table shape: row 1
  // the only header row, and at most one header column — column A
  // automatic, so Space on a column A cell sorts by that row out of
  // the box, and removing the header column disables row sort until
  // one is assigned again. With extra header rows or columns the
  // grid holds several tables, and sorting every row or column would
  // scramble the other table and move its separator and headers as
  // data, so sorting is disabled with the reason announced until
  // block-scoped sorting exists.
  const canSortByColumn = headerRows.length === 1 && headerRows[0] === 0 && headerColumns.length <= 1;
  const canSortByRow = headerRows.length === 1 && headerRows[0] === 0 && headerColumns.length === 1;
  const sortUnavailableMessage =
    'Sorting is unavailable while row 1 is not the only header row or there are multiple header columns, because sorting could move another table.';

  const sortColumn = (column: number) => {
    if (readOnly) return;
    if (!canSortByColumn) {
      announceGrid(sortUnavailableMessage);
      return;
    }
    const direction =
      sort?.kind === 'column' && sort.index === column && sort.direction === 'ascending' ? 'descending' : 'ascending';
    applyChange(sortGrid(value, column, direction), {
      sort: { kind: 'column', index: column, direction },
    });
    const headerText = value.columns[column];
    announceGrid(`Sorted by column ${columnLabel(column)}${headerText ? `, ${headerText}` : ''}, ${direction}.`);
  };

  const sortRow = (row: number) => {
    if (readOnly) return;
    if (!canSortByRow) {
      announceGrid(sortUnavailableMessage);
      return;
    }
    const direction =
      sort?.kind === 'row' && sort.index === row && sort.direction === 'ascending' ? 'descending' : 'ascending';
    applyChange(sortGridByRow(value, row, direction), { sort: { kind: 'row', index: row, direction } });
    const headerText = headerColumns.length === 1 ? cellText(row, headerColumns[0]) : '';
    announceGrid(`Sorted by row ${row + 1}${headerText ? `, ${headerText}` : ''}, ${direction}.`);
  };

  /** "B2", or "B2 to D4" for a range — copy, cut, paste, and clear announcements. */
  const describeRange = (range: ReturnType<typeof normalizeSelection>): string =>
    range.startRow === range.endRow && range.startColumn === range.endColumn
      ? cellReference(range.startRow, range.startColumn)
      : `${cellReference(range.startRow, range.startColumn)} to ${cellReference(range.endRow, range.endColumn)}`;

  const clearedGrid = (range: ReturnType<typeof normalizeSelection>): { next: GridData; changed: boolean } => {
    const next = copyGrid(value);
    let changed = false;
    for (let row = range.startRow; row <= range.endRow; row += 1) {
      for (let column = range.startColumn; column <= range.endColumn; column += 1) {
        if (row === 0) {
          if (next.columns[column] !== '') changed = true;
          next.columns[column] = '';
        } else if (next.rows[row - 1]) {
          if (next.rows[row - 1][column] !== '') changed = true;
          next.rows[row - 1][column] = '';
        }
      }
    }
    return { next, changed };
  };

  const copySelection = async (cut: boolean) => {
    const range = normalizeSelection(selection);
    const text = serializeRange(selection, cellText);
    internalClipboard.current = text;
    const wrote = await writeSystemClipboardText(text);
    if (cut) {
      const { next, changed } = clearedGrid(range);
      if (!changed) {
        announceGrid(`${describeRange(range)} is already empty.`);
        return;
      }
      applyChange(next);
      announceGrid(
        wrote
          ? `Cut ${describeRange(range)}.`
          : `Cut ${describeRange(range)}. The system clipboard is unavailable, so this cut can only be pasted inside this grid.`,
      );
      return;
    }
    announceGrid(
      wrote
        ? `Copied ${describeRange(range)}.`
        : `Copied ${describeRange(range)}. The system clipboard is unavailable, so this copy can only be pasted inside this grid.`,
    );
  };

  /** Paste tab-separated clipboard text at the active cell, growing the grid to fit. */
  const pasteClipboard = async () => {
    if (readOnly) return;
    let text = await readSystemClipboardText();
    if (text === null) text = internalClipboard.current;
    if (text === null || text === '') {
      announceGrid('Nothing to paste.');
      return;
    }
    const rows = parseTabSeparated(text);
    const pastedColumns = Math.max(0, ...rows.map((row) => row.length));
    const startRow = position.row;
    const startColumn = position.column;
    const endRow = startRow + rows.length - 1;
    const endColumn = startColumn + pastedColumns - 1;
    const next = copyGrid(value);
    while (next.columns.length <= endColumn) {
      next.columns.push('');
      for (const cellsRow of next.rows) cellsRow.push('');
    }
    while (next.rows.length < endRow) next.rows.push(next.columns.map(() => ''));
    rows.forEach((sourceRow, rowOffset) => {
      sourceRow.forEach((cellValue, columnOffset) => {
        const row = startRow + rowOffset;
        const column = startColumn + columnOffset;
        if (row === 0) next.columns[column] = cellValue;
        else next.rows[row - 1][column] = cellValue;
      });
    });
    pendingFocus.current = true;
    gridHasFocus.current = true;
    setHeaderBaseline(null);
    applyChange(next, {
      selection: { anchor: { row: startRow, column: startColumn }, active: { row: endRow, column: endColumn } },
    });
    announceGrid(`Pasted ${describeRange({ startRow, endRow, startColumn, endColumn })}.`);
  };

  const clearSelection = () => {
    if (readOnly) return;
    const range = normalizeSelection(selection);
    const { next, changed } = clearedGrid(range);
    if (changed) applyChange(next);
    announceGrid(changed ? `Cleared ${describeRange(range)}.` : `${describeRange(range)} is already empty.`);
  };

  const openCellMenu = (row: number, column: number, x: number, y: number) => {
    // Returning from the menu is a fresh arrival.
    setHeaderBaseline(null);
    gridHasFocus.current = true;
    setSelection({ anchor: { row, column }, active: { row, column } });
    setCellMenu({ row, column, x, y });
  };

  const closeCellMenu = (returnFocus = true) => {
    const menu = cellMenu;
    setCellMenu(null);
    if (menu && returnFocus) {
      // Focus through the effect, after this commit: a menu action
      // that changed the cell (a header toggle) must land focus on
      // the new name or description, not read the old one
      // synchronously and mutate under the reader.
      pendingFocus.current = true;
      gridHasFocus.current = true;
    }
  };

  /**
   * Header sets and sidecar dropdowns follow their cells when a row
   * or column is inserted or deleted, as in the spreadsheet: a
   * dropdown created in the spreadsheet view of a shared file must
   * not be left pointing at the wrong cell by a grid insert. The
   * comparison that decides whether to persist includes dropdowns,
   * so a shift that moves only dropdowns still saves.
   */
  const shiftedAssignments = (axis: 'row' | 'column', index: number, kind: 'insert' | 'delete'): HeaderOverrides => {
    const shifted = shiftHeaderOverrides(headerOverrides, axis, index, kind);
    shifted.dropdowns =
      kind === 'insert'
        ? shiftDropdownsForInsert(shifted.dropdowns, axis, index)
        : shiftDropdownsForDelete(shifted.dropdowns, axis, index);
    if (!shifted.dropdowns) delete shifted.dropdowns;
    return shifted;
  };

  const assignmentsChanged = (shifted: HeaderOverrides): boolean =>
    JSON.stringify(canonicalHeaderOverrides(shifted)) !== JSON.stringify(canonicalHeaderOverrides(headerOverrides));

  const insertRowAbove = (row: number) => {
    if (readOnly) return;
    // The header sets follow their content down. Inserting above
    // row 1 needs care: the new empty row becomes the structural
    // columns row and the old headers demote to the first data row,
    // so the resolved header rows are materialized shifted down —
    // the old header row stays a header row instead of silently
    // stopping being one, and the new empty row 1 is not a header.
    let shifted = shiftedAssignments('row', row, 'insert');
    if (row === 0 && headerOverrides.rows === undefined && headerOverrides.row === undefined && headerRows.length > 0) {
      shifted = { ...shifted, rows: headerRows.map((headerRow) => headerRow + 1), row: headerRows[0] + 1 };
    }
    const headersChanged = assignmentsChanged(shifted);
    // Focus and selection follow the original content one row down;
    // the menu closes without refocusing the old coordinates, so the
    // new empty row is never transiently announced.
    pendingFocus.current = true;
    gridHasFocus.current = true;
    setHeaderBaseline(null);
    applyChange(insertGridRowAbove(value, row), {
      headerOverrides: headersChanged ? shifted : undefined,
      selection: {
        anchor: { row: row + 1, column: position.column },
        active: { row: row + 1, column: position.column },
      },
    });
    closeCellMenu(false);
    announceConfirmation('Inserted row above');
  };

  const insertColumnLeft = (column: number) => {
    if (readOnly) return;
    // Inserting left of column A: the automatic header column is
    // structural (column A, whatever it holds), so the resolved
    // header columns are materialized shifted right — the old
    // header column stays a header column with its content instead
    // of the new empty column silently becoming the header, the
    // mirror of inserting above row 1.
    let shifted = shiftedAssignments('column', column, 'insert');
    if (
      column === 0 &&
      headerOverrides.columns === undefined &&
      headerOverrides.column === undefined &&
      headerColumns.length > 0
    ) {
      shifted = {
        ...shifted,
        columns: headerColumns.map((headerColumn) => headerColumn + 1),
        column: headerColumns[0] + 1,
      };
    }
    const headersChanged = assignmentsChanged(shifted);
    pendingFocus.current = true;
    gridHasFocus.current = true;
    setHeaderBaseline(null);
    applyChange(insertGridColumnLeft(value, column), {
      headerOverrides: headersChanged ? shifted : undefined,
      selection: {
        anchor: { row: position.row, column: column + 1 },
        active: { row: position.row, column: column + 1 },
      },
    });
    closeCellMenu(false);
    announceConfirmation('Inserted column to the left');
  };

  /**
   * Delete the given row, from the cell menu or the toolbar. Header
   * assignments and sidecar dropdowns shift with their content (a
   * header or dropdown on the deleted row goes with it); the undo
   * step applyChange records holds the grid, the assignments, and
   * the selection from before the delete, so Ctrl+Z restores all
   * three and redo reapplies the delete. Selection lands on the
   * cell below, which shifts up into the deleted row's place — or
   * the cell above when the last row is deleted — and from the menu
   * focus follows it there, so its readout speaks before the polite
   * confirmation. Row 1 is the structural columns row and cannot be
   * deleted, the same guard the toolbar button has always had; it
   * says so and changes nothing, so the ", which was a header row"
   * suffix fires for an assigned header row below row 1, never for
   * row 1 itself. Deleting the last data row is allowed and leaves
   * the columns row.
   */
  const deleteRowAt = (row: number, column: number, fromMenu: boolean) => {
    if (readOnly) return;
    if (row === 0) {
      if (fromMenu) closeCellMenu();
      announceConfirmation('Row 1 holds the column headers and cannot be deleted.');
      return;
    }
    const wasHeader = headerRows.includes(row);
    const next = copyGrid(value);
    next.rows.splice(row - 1, 1);
    const shifted = shiftedAssignments('row', row, 'delete');
    const landing = { row: Math.min(row, rowCount - 2), column: Math.min(column, columnCount - 1) };
    setHeaderBaseline(null);
    if (fromMenu) {
      pendingFocus.current = true;
      gridHasFocus.current = true;
    }
    applyChange(next, {
      headerOverrides: assignmentsChanged(shifted) ? shifted : undefined,
      selection: { anchor: landing, active: landing },
    });
    if (fromMenu) closeCellMenu(false);
    announceConfirmation(`Deleted row ${row + 1}${wasHeader ? ', which was a header row' : ''}.`);
  };

  /**
   * Delete the given column; see deleteRowAt. Selection lands right,
   * or left at the edge. The only column cannot be deleted, the
   * same guard the toolbar button has always had. Column A is
   * deletable and, as the automatic header column, its confirmation
   * carries the ", which was a header column" suffix; the new
   * column A then becomes the automatic header column. The
   * confirmation names the column by number, as Grid speech does.
   */
  const deleteColumnAt = (column: number, row: number, fromMenu: boolean) => {
    if (readOnly) return;
    if (columnCount <= 1) {
      if (fromMenu) closeCellMenu();
      announceConfirmation('Cannot delete the only column in the grid.');
      return;
    }
    const wasHeader = headerColumns.includes(column);
    const next = copyGrid(value);
    next.columns.splice(column, 1);
    for (const cellsRow of next.rows) cellsRow.splice(column, 1);
    const shifted = shiftedAssignments('column', column, 'delete');
    const landing = { row: Math.min(row, rowCount - 1), column: Math.min(column, columnCount - 2) };
    setHeaderBaseline(null);
    if (fromMenu) {
      pendingFocus.current = true;
      gridHasFocus.current = true;
    }
    applyChange(next, {
      headerOverrides: assignmentsChanged(shifted) ? shifted : undefined,
      selection: { anchor: landing, active: landing },
    });
    if (fromMenu) closeCellMenu(false);
    announceConfirmation(`Deleted column ${column + 1}${wasHeader ? ', which was a header column' : ''}.`);
  };

  const onCellMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Ctrl+S (and Shift+Ctrl+S, save as template) still reach the
    // app's save command with the menu open; every other key stays
    // here so the app's global handler does not open its own menu
    // underneath.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') return;
    // While the cell menu is open, its keys stay here: the app's
    // global handler must not open its own menu underneath.
    if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const items = Array.from(cellMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      closeCellMenu();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const activeItem = items[index];
      if (activeItem?.getAttribute('aria-disabled') !== 'true') activeItem?.click();
    }
    event.stopPropagation();
  };

  const onGridKeyDown = (event: React.KeyboardEvent<HTMLTableElement>) => {
    // The editor textarea handles its own keys while it is open, so
    // none of these fire mid-edit; and this handler only runs while
    // the grid itself has focus. The Sort button inside a header
    // cell keeps its own keys too.
    if (editing) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, select, input, textarea')) return;
    const cellElement = target.closest<HTMLElement>('td[data-row], th[data-row]');
    const row = cellElement ? Number(cellElement.dataset.row) : position.row;
    const column = cellElement ? Number(cellElement.dataset.column) : position.column;
    // Alt+Shift+C toggles the current row as a header row and
    // Alt+Shift+R toggles the current column as a header column —
    // the same assignment and announcement as in a spreadsheet,
    // matched by physical key so Mac Option+Shift assigns too.
    const headerAssignment = headerAssignmentForKey(event);
    if (headerAssignment === 'row') {
      event.preventDefault();
      event.stopPropagation();
      toggleHeaderRow(row);
      return;
    }
    if (headerAssignment === 'column') {
      event.preventDefault();
      event.stopPropagation();
      toggleHeaderColumn(column);
      return;
    }
    // Shift+F10 and the Applications key open the cell menu for the
    // focused cell, stopping here so the app's global handler does
    // not open its own menu underneath.
    if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      event.preventDefault();
      event.stopPropagation();
      const boundsRect = cells.current.get(key(row, column))?.getBoundingClientRect();
      openCellMenu(row, column, boundsRect?.left ?? 0, boundsRect?.bottom ?? 0);
      return;
    }
    // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y undo and redo grid changes. The
    // app leaves these keys to a focused grid (table[role="grid"]),
    // so the note-edit timeline never swallows them here.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'z' || event.key === 'Z')) {
      event.preventDefault();
      if (!readOnly) {
        if (event.shiftKey) redoGrid();
        else undoGrid();
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'y' || event.key === 'Y')) {
      event.preventDefault();
      if (!readOnly) redoGrid();
      return;
    }
    // Cut, copy, paste, and select-all are grid-local, mirroring the
    // spreadsheet; the editor textarea keeps native text clipboard
    // behavior while an edit is open.
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const pressed = event.key.toLowerCase();
      if (pressed === 'c') {
        event.preventDefault();
        void copySelection(false);
        return;
      }
      if (pressed === 'x') {
        event.preventDefault();
        if (!readOnly) void copySelection(true);
        return;
      }
      if (pressed === 'v') {
        event.preventDefault();
        void pasteClipboard();
        return;
      }
      if (pressed === 'a') {
        event.preventDefault();
        const full: GridSelection = {
          anchor: { row: 0, column: 0 },
          active: { row: rowCount - 1, column: columnCount - 1 },
        };
        setHeaderBaseline(null);
        setSelection(full);
        announceGrid(`Entire grid selected. ${describeSelection(full)}.`);
        return;
      }
    }
    const extend = event.shiftKey;
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight': {
        event.preventDefault();
        const direction =
          event.key === 'ArrowUp'
            ? 'up'
            : event.key === 'ArrowDown'
              ? 'down'
              : event.key === 'ArrowLeft'
                ? 'left'
                : 'right';
        const isCellNonEmpty = (r: number, c: number) => cellText(r, c).trim() !== '';
        const next =
          event.ctrlKey || event.metaKey
            ? moveBlock(selection, direction, bounds, NO_MERGED_CELLS, isCellNonEmpty, extend)
            : moveActive(selection, direction, bounds, NO_MERGED_CELLS, extend);
        applySelection(next, extend);
        break;
      }
      case 'Home':
      case 'End': {
        event.preventDefault();
        const control = event.ctrlKey || event.metaKey;
        const edge = control
          ? event.key === 'Home'
            ? 'first-cell'
            : 'last-cell'
          : event.key === 'Home'
            ? 'home'
            : 'end';
        applySelection(moveToEdge(selection, edge, bounds, NO_MERGED_CELLS, extend), extend, { bothHeaders: control });
        break;
      }
      case 'PageUp':
      case 'PageDown': {
        if (event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        applySelection(
          movePage(selection, event.key === 'PageDown' ? 'down' : 'up', 10, bounds, NO_MERGED_CELLS, extend),
          extend,
        );
        break;
      }
      case 'Enter': {
        // Enter moves to the first column of the next row, like a
        // spreadsheet; Enter in the last row adds a row and moves
        // into it. Enter from the cell editor commits and lands in
        // the same place — see the editor key handler.
        event.preventDefault();
        if (row === rowCount - 1) {
          if (!readOnly) {
            const next = copyGrid(value);
            next.rows.push(next.columns.map(() => ''));
            setHeaderBaseline({ row, column });
            applyChange(next, {
              selection: { anchor: { row: rowCount, column: 0 }, active: { row: rowCount, column: 0 } },
            });
          }
          break;
        }
        applySelection({ anchor: { row: row + 1, column: 0 }, active: { row: row + 1, column: 0 } }, false);
        break;
      }
      case 'Delete':
      case 'Backspace': {
        // Shift+Delete is permanent delete (an app-level key): leave
        // it alone. A plain Delete or Backspace clears the selection.
        if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        clearSelection();
        break;
      }
      case 'F2': {
        event.preventDefault();
        beginEdit(row, column);
        break;
      }
      case 'Tab': {
        // Ctrl+Tab cycles tabs (a registry command): let it reach the
        // app handler. Backward Tab from the first cell leaves the
        // grid the way Tab normally does; forward Tab in the last
        // column adds a column and moves into it, like a spreadsheet,
        // so Tab never wraps to the next row's first cell from there.
        if (event.ctrlKey || event.metaKey) return;
        if (event.shiftKey && row === 0 && column === 0) return;
        if (!event.shiftKey && column === columnCount - 1) {
          if (readOnly) {
            // Nothing to grow into: move to the next row, or leave
            // the grid from the very last cell.
            if (row === rowCount - 1) return;
            event.preventDefault();
            applySelection({ anchor: { row: row + 1, column: 0 }, active: { row: row + 1, column: 0 } }, false);
            return;
          }
          event.preventDefault();
          const next = copyGrid(value);
          next.columns.push(`Column ${columnCount + 1}`);
          for (const cellsRow of next.rows) cellsRow.push('');
          setHeaderBaseline({ row, column });
          applyChange(next, {
            selection: { anchor: { row, column: columnCount }, active: { row, column: columnCount } },
          });
          return;
        }
        event.preventDefault();
        const next = tabTarget(row, column, !event.shiftKey);
        applySelection({ anchor: next, active: next }, false);
        break;
      }
      default: {
        // Space pressed first in a header cell sorts by that header:
        // a column header sorts the rows by its column, a row header
        // sorts the columns by its row. The corner cell, both at
        // once, sorts by its column. Space anywhere else types, and
        // Space while editing types a space (the editor owns it).
        if (event.key === ' ' && !event.ctrlKey && !event.metaKey && !event.altKey && !readOnly) {
          // Space on row 1 or any header row attempts a column sort,
          // Space on a header column a row sort; with extra headers
          // the sort is gated and the reason announced instead of
          // scrambling another table. See canSortByColumn.
          if (row === 0 || headerRows.includes(row)) {
            event.preventDefault();
            sortColumn(column);
            return;
          }
          if (headerColumns.includes(column)) {
            event.preventDefault();
            sortRow(row);
            return;
          }
        }
        // Typing a character starts editing with that character,
        // seeded into the editor. A leaked screen-reader chord never
        // starts editing: NVDA+Shift+C and NVDA+Shift+R include the
        // Insert (NVDA) key, while typing a capital is just
        // Shift+letter, so capital letters type directly and only a
        // character typed while the NVDA modifier is held is treated
        // as a chord. See utils/screen-reader-keys.
        if (
          event.key.length === 1 &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          !event.nativeEvent.isComposing &&
          !isLeakedScreenReaderChord(event)
        ) {
          event.preventDefault();
          beginEdit(row, column, event.key, 'type');
        }
        break;
      }
    }
  };

  const onEditorKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!editing) return;
    // Ctrl+S (and Shift+Ctrl+S, save as template) reach the app's
    // save command instead of stopping here: the save commits this
    // open edit first, so the typed text is what gets written.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') return;
    if (event.key === 'Enter' && !event.shiftKey) {
      // Enter commits and moves to the first column of the next
      // row, from a typing edit and an F2 edit alike — the same
      // place navigation Enter lands. Shift+Enter keeps the grid's
      // multiline cells: it adds a line instead of the
      // spreadsheet's commit-and-move-up, because a grid cell can
      // hold more than one line.
      event.preventDefault();
      commitEdit('next-row');
    } else if (
      (event.key === 'ArrowUp' ||
        event.key === 'ArrowDown' ||
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight') &&
      editing.origin === 'type' &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      // An edit started by typing commits on an arrow key and moves
      // out of the cell that way; an F2 edit keeps the arrows for
      // the caret inside the cell.
      event.preventDefault();
      const direction =
        event.key === 'ArrowUp'
          ? 'up'
          : event.key === 'ArrowDown'
            ? 'down'
            : event.key === 'ArrowLeft'
              ? 'left'
              : 'right';
      const next = moveActive({ anchor: editing, active: editing }, direction, bounds, NO_MERGED_CELLS, false).active;
      commitEdit(next);
    } else if (event.key === 'Tab') {
      if (event.ctrlKey || event.metaKey) {
        event.stopPropagation();
        return;
      }
      // Backward Tab from the first cell leaves the editor and the
      // blur commits; forward Tab from the last column grows one.
      if (event.shiftKey && editing.row === 0 && editing.column === 0) {
        event.stopPropagation();
        return;
      }
      event.preventDefault();
      commitEdit(
        !event.shiftKey && editing.column === columnCount - 1
          ? { row: editing.row, column: columnCount }
          : tabTarget(editing.row, editing.column, !event.shiftKey),
      );
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelEdit();
    }
    event.stopPropagation();
  };

  const renderCell = (text: string, row: number, column: number) => {
    // Standard mode: a header cell is a native th with a header
    // role but no scope, and every cell describes the headers that
    // head it through aria-describedby — the mechanism that spoke
    // in the December 29, 2026 retest, where native scope
    // association did not — changed-only for the active cell, both
    // axes for every other cell, no scope and no headers attribute
    // so nothing double-speaks. Concise mode: every cell is a plain
    // gridcell with no description and no indexes; only the active
    // cell's name is dynamic, folding in the changed header
    // ("City, Bath, column 3") and a header's sort state, while
    // every non-active data cell keeps a static aria-label ("2, row
    // 1, column 2", "empty, row 5, column 2") for browse mode, so
    // the dynamic name mutates an existing label in the focus commit
    // instead of appearing from nothing — spreadsheet parity, after
    // the January 1, 2027 grid retest heard no headers from cells
    // that carried no label until they took focus. Standard mode
    // keeps the content name plus described headers. The editing
    // cell renders as a td until commit in both modes, so
    // the editor and its caret never remount; the focus effect
    // restores focus after any other td/th remount.
    const isEditing = !readOnly && editing?.row === row && editing.column === column;
    const isActive = position.row === row && position.column === column;
    const identity = concise || isEditing ? null : headerCellIdentityIn(headerContext, row, column, headerCellIdPrefix);
    const flags = headerFlagsIn(headerContext, row, column);
    const describedBy = concise
      ? undefined
      : [
          flags.columnHeader ? columnHeaderId : '',
          flags.rowHeader ? rowHeaderId : '',
          ...headerDescriptionIdsIn(headerContext, row, column, headerCellIdPrefix, isActive ? headerBaseline : null),
        ]
          .filter(Boolean)
          .join(' ') || undefined;
    const ariaSort = concise
      ? undefined
      : identity?.role === 'columnheader' && row === 0
        ? sort?.kind === 'column' && sort.index === column
          ? sort.direction
          : 'none'
        : identity?.role === 'rowheader' && sort?.kind === 'row' && sort.index === row
          ? sort.direction
          : undefined;
    const sortDirection =
      flags.columnHeader && row === 0 && sort?.kind === 'column' && sort.index === column
        ? sort.direction
        : flags.rowHeader && sort?.kind === 'row' && sort.index === row
          ? sort.direction
          : undefined;
    const ariaLabel =
      concise && isActive
        ? conciseCellLabel(headerContext, row, column, cellText, {
            surface: 'grid',
            previous: headerBaseline,
            valueText: text,
            sortDirection,
          })
        : row === 0
          ? `Column ${column + 1}: ${text || 'Empty'}`
          : concise
            ? `${text.trim() || 'empty'}, row ${row}, column ${column + 1}`
            : undefined;
    const CellTag = identity ? 'th' : 'td';
    return (
      <CellTag
        key={column}
        role={identity ? identity.role : 'gridcell'}
        id={identity?.id}
        className={flags.columnHeader || flags.rowHeader ? 'spreadsheet-header-cell' : undefined}
        aria-colindex={concise ? undefined : column + 1}
        aria-selected={isCellInSelection(selection, row, column)}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        aria-sort={ariaSort}
        data-row={row}
        data-column={column}
        ref={(element) => {
          if (element) cells.current.set(key(row, column), element);
          else cells.current.delete(key(row, column));
        }}
        tabIndex={position.row === row && position.column === column ? 0 : -1}
        onMouseDown={(event) => {
          if (!(event.target as HTMLElement).closest('textarea, button')) event.preventDefault();
        }}
        onFocus={(event) => {
          // Focus and selection travel together: however focus
          // arrived on this cell (click, Tab into the grid, a
          // programmatic move), it is the active cell. Moves that
          // already set the selection land on the active cell, so
          // this is a no-op for them and a range survives.
          if (
            event.target === event.currentTarget &&
            (selection.active.row !== row || selection.active.column !== column)
          ) {
            // Focus arrived from outside the navigation model:
            // keeping the baseline null gives the cell its
            // fresh-arrival name or description.
            setHeaderBaseline(null);
            setSelection({ anchor: { row, column }, active: { row, column } });
          }
        }}
        onClick={(event) => {
          if (isEditing) return;
          const next = event.shiftKey
            ? { anchor: selection.anchor, active: { row, column } }
            : { anchor: { row, column }, active: { row, column } };
          // A click is a fresh arrival. Focus lands through the
          // effect, after the fresh-arrival name (concise) or
          // both-headers description (standard) is committed; the
          // mousedown default is prevented on the cell so native
          // focus cannot read the static non-active name first.
          applySelection(next, event.shiftKey, { bothHeaders: true });
          pendingFocus.current = true;
          gridHasFocus.current = true;
        }}
        onDoubleClick={() => beginEdit(row, column)}
      >
        {isEditing ? (
          <textarea
            ref={editorRef}
            autoFocus
            rows={2}
            aria-label={`Edit row ${row === 0 ? 'header' : row}, column ${column + 1}`}
            aria-describedby={describedBy}
            value={editing.text}
            onChange={(event) => setEditing({ ...editing, text: event.target.value })}
            onBlur={() => {
              if (!ignoreBlur.current) commitEdit('stay');
              ignoreBlur.current = false;
            }}
            onKeyDown={onEditorKeyDown}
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
      </CellTag>
    );
  };

  const resetDisabled = !hasExplicitHeaders(headerOverrides);

  return (
    <section aria-label="Grid editor">
      {concise ? null : (
        <>
          <span id={columnHeaderId} className="sr-only">
            Column header
          </span>
          <span id={rowHeaderId} className="sr-only">
            Row header
          </span>
          {headerDescriptionSpans(headerContext, rowCount, columnCount, headerCellIdPrefix, cellText).map((span) => (
            <span key={span.id} id={span.id} className="sr-only">
              {span.text}
            </span>
          ))}
        </>
      )}
      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {confirmationMessage}
      </span>
      <p>
        Arrow keys move between cells; Shift+Arrow selects more cells. Typing or F2 edits a cell; Enter saves an edit
        and moves to the first column of the next row, Shift+Enter adds a line, Escape cancels. Tab moves to the next
        cell. Delete clears the selected cells. Ctrl+S saves the grid. Ctrl+C copies, Ctrl+X cuts, Ctrl+V pastes, Ctrl+Z
        undoes. Space in a header cell sorts by that header. Alt+Shift+C adds or removes the current row as a header
        row; Alt+Shift+R adds or removes the current column as a header column. Shift+F10 opens the cell menu, which
        sets headers and inserts and deletes rows and columns.
      </p>
      <div
        onFocusCapture={() => {
          gridHasFocus.current = true;
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            gridHasFocus.current = false;
            // Focus left the grid: the next entry is a first focus
            // and takes the fresh-arrival form.
            setHeaderBaseline(null);
          }
        }}
      >
        <table
          role="grid"
          aria-label="Editable grid"
          aria-readonly={readOnly}
          aria-rowcount={concise ? undefined : rowCount}
          aria-colcount={concise ? undefined : columnCount}
          onKeyDown={onGridKeyDown}
          onContextMenu={(event) => {
            // Right-click opens the cell menu for the cell under the
            // pointer, stopping here so the app's global handler does
            // not open its own menu underneath.
            if (editing) return;
            const target = (event.target as HTMLElement).closest<HTMLElement>('td[data-row], th[data-row]');
            if (!target) return;
            const row = Number(target.dataset.row);
            const column = Number(target.dataset.column);
            if (!Number.isInteger(row) || !Number.isInteger(column)) return;
            event.preventDefault();
            event.stopPropagation();
            openCellMenu(row, column, event.clientX, event.clientY);
          }}
        >
          <thead>
            <tr role="row" aria-rowindex={concise ? undefined : 1}>
              {value.columns.map((text, column) => renderCell(text, 0, column))}
            </tr>
          </thead>
          <tbody>
            {value.rows.map((row, index) => (
              <tr key={index} role="row" aria-rowindex={concise ? undefined : index + 2}>
                {row.map((text, column) => renderCell(text, index + 1, column))}
              </tr>
            ))}
          </tbody>
        </table>
        {cellMenu ? (
          <div
            ref={cellMenuRef}
            role="menu"
            aria-label="Grid cell actions"
            className="global-context-menu"
            style={{ left: cellMenuPosition.x, top: cellMenuPosition.y }}
            onKeyDown={onCellMenuKeyDown}
            onBlur={(event) => {
              if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget))
                closeCellMenu(false);
            }}
          >
            <button
              type="button"
              role="menuitem"
              aria-keyshortcuts="Alt+Shift+C"
              onClick={() => toggleHeaderRow(cellMenu.row)}
            >
              <span>
                {headerRows.includes(cellMenu.row)
                  ? `Remove row ${cellMenu.row + 1} as header row`
                  : `Set row ${cellMenu.row + 1} as header row`}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              aria-keyshortcuts="Alt+Shift+R"
              onClick={() => toggleHeaderColumn(cellMenu.column)}
            >
              <span>
                {headerColumns.includes(cellMenu.column)
                  ? `Remove column ${columnLabel(cellMenu.column)} as header column`
                  : `Set column ${columnLabel(cellMenu.column)} as header column`}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              aria-disabled={resetDisabled}
              onClick={() => {
                if (resetDisabled) return;
                resetHeaders();
              }}
            >
              <span>Reset automatic headers</span>
            </button>
            <button type="button" role="menuitem" aria-disabled={readOnly} onClick={() => insertRowAbove(cellMenu.row)}>
              <span>Insert row above</span>
            </button>
            <button
              type="button"
              role="menuitem"
              aria-disabled={readOnly}
              onClick={() => insertColumnLeft(cellMenu.column)}
            >
              <span>Insert column to the left</span>
            </button>
            <button
              type="button"
              role="menuitem"
              aria-disabled={readOnly}
              onClick={() => deleteRowAt(cellMenu.row, cellMenu.column, true)}
            >
              <span>Delete row</span>
            </button>
            <button
              type="button"
              role="menuitem"
              aria-disabled={readOnly}
              onClick={() => deleteColumnAt(cellMenu.column, cellMenu.row, true)}
            >
              <span>Delete column</span>
            </button>
          </div>
        ) : null}
      </div>
      {!readOnly && showCommandButtons && (
        <div>
          <button
            type="button"
            onClick={() => {
              const next = copyGrid(value);
              next.rows.push(next.columns.map(() => ''));
              applyChange(next);
              announceGrid('Row added at the end of the grid.');
            }}
          >
            Add row
          </button>
          <button
            type="button"
            disabled={position.row === 0}
            onClick={() => deleteRowAt(position.row, position.column, false)}
          >
            Delete selected row
          </button>
          <button
            type="button"
            onClick={() => {
              const next = copyGrid(value);
              next.columns.push(`Column ${columnCount + 1}`);
              for (const cellsRow of next.rows) cellsRow.push('');
              applyChange(next);
              announceGrid('Column added at the end of the grid.');
            }}
          >
            Add column
          </button>
          <button
            type="button"
            disabled={columnCount <= 1}
            onClick={() => deleteColumnAt(position.column, position.row, false)}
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
                onClick={() => {
                  // Commit an open edit first, so the save writes
                  // the typed text, not the cell's old value.
                  const committed = commitEdit('stay').value;
                  onSave(format === 'csv' ? serializeCsv(committed) : serializeGridMarkdown(committed), format);
                }}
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
