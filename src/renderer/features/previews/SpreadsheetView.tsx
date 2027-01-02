import { useCallback, useEffect, useId, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  applyCellEdit,
  columnLabel,
  parseCellReference,
  SPREADSHEET_MAX_CELLS,
  SPREADSHEET_MAX_COLUMNS,
  SPREADSHEET_MAX_ROWS,
  type SpreadsheetCell,
  type SpreadsheetWorkbook,
} from '../../../shared/spreadsheet';
import {
  buildHeaderContext,
  buildMergedCellMap,
  cellReference,
  clampPosition,
  cloneHeaderOverrides,
  conciseCellLabel,
  describeCell,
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
  resolvePosition,
  selectionCellCount,
  serializeRange,
  shiftHeaderOverrides,
  toggleHeaderAssignment,
  type GridPosition,
  type GridSelection,
  type HeaderOverrides,
  type HeaderSpeechMode,
} from '../../../shared/spreadsheet-grid';
import { isLeakedScreenReaderChord } from '../../utils/screen-reader-keys';
import { headerAssignmentForKey } from '../../utils/grid-header-shortcut';
import { useAssertiveAnnouncer, useConfirmationAnnouncer } from '../../utils/use-assertive-announcer';
import {
  cloneDropdownDefinition,
  cloneSpreadsheetDropdowns,
  dropdownAt,
  dropdownOptionsAt,
  mergeDropdownDefinitions,
  shiftDropdownsForDelete,
  shiftDropdownsForInsert,
  withDropdown,
  type DropdownDefinition,
} from '../../../shared/spreadsheet-dropdowns';
import { SpreadsheetDropdownDialog, SpreadsheetDropdownList } from './SpreadsheetDropdown';
import { isEmptyHeaderOverrides, type SpreadsheetHeadersBySheet } from '../../../shared/spreadsheet-headers';

export interface SpreadsheetSheetApi {
  /** Switch to the next sheet, wrapping around. False when no spreadsheet is open. */
  nextSheet: () => boolean;
  /** Switch to the previous sheet, wrapping around. False when no spreadsheet is open. */
  previousSheet: () => boolean;
}

/**
 * One spreadsheet undo step: the workbook, sheet, and per-sheet
 * header/dropdown assignments as they were before the change.
 * Assignments ride along because inserting a row, pasting, or editing
 * a dropdown moves them with the cells; undoing the cells without
 * undoing the assignments would leave headers and dropdowns pointing
 * at the wrong cells.
 */
interface SpreadsheetUndoStep {
  workbook: SpreadsheetWorkbook;
  sheetIndex: number;
  headerOverridesBySheet: Map<string, HeaderOverrides>;
  // The selection before the change, so undoing an insert lands back
  // on the cell the user was on, not one row or column off.
  selection: GridSelection;
}

interface Props {
  path: string;
  announce: (message: string) => void;
  /** App's Ctrl+S calls the save function registered here. */
  spreadsheetSaveRef?: MutableRefObject<(() => Promise<void>) | null>;
  /** The open spreadsheet registers its sheet-switching API here; see SpreadsheetSheetApi. */
  spreadsheetSheetRef?: MutableRefObject<SpreadsheetSheetApi | null>;
  /** Called with the new path after an .xls file is saved as .xlsx. */
  onFileCreated?: (relativePath: string) => void;
  /**
   * Save confirmations (saved / already saved / cannot save) go
   * through the app's polite confirmation announcer (~450 ms), not
   * the 50 ms status announcer a later command can cancel. Falls
   * back to `announce` when no confirmation announcer is wired.
   */
  announceSaveConfirmation?: (message: string) => void;
  /**
   * Header speech from Settings: 'concise' (default) folds the
   * changed header into the focused cell's name on plain grid
   * cells; 'standard' keeps header roles and described headers.
   * See conciseCellLabel.
   */
  headerSpeech?: HeaderSpeechMode;
  /**
   * The "Show command/action buttons in the UI" setting. When false,
   * the Save spreadsheet / Add row / Add column / Delete row /
   * Delete column button strip is not rendered; the cell context
   * menu, keyboard growth, and Ctrl+S still reach every one of
   * those actions. Defaults to shown, like the other command-button
   * surfaces; the app passes the resolved setting.
   */
  showCommandButtons?: boolean;
}

function copyWorkbook(workbook: SpreadsheetWorkbook): SpreadsheetWorkbook {
  return {
    ...workbook,
    sheets: workbook.sheets.map((sheet) => ({
      ...sheet,
      rows: sheet.rows.map((row) => row.map((cell) => ({ ...cell }))),
      mergedCells: [...sheet.mergedCells],
      columnWidths: sheet.columnWidths.map((entry) => ({ ...entry })),
      dropdowns: cloneSpreadsheetDropdowns(sheet.dropdowns),
      preservedValidations: sheet.preservedValidations ? [...sheet.preservedValidations] : undefined,
    })),
  };
}

const FIRST_CELL: GridSelection = {
  anchor: { row: 0, column: 0 },
  active: { row: 0, column: 0 },
};

export default function SpreadsheetView({
  path,
  announce,
  spreadsheetSaveRef,
  spreadsheetSheetRef,
  onFileCreated,
  announceSaveConfirmation,
  headerSpeech = 'concise',
  showCommandButtons = true,
}: Props) {
  const announceSave = announceSaveConfirmation ?? announce;
  const concise = headerSpeech === 'concise';
  const [workbook, setWorkbook] = useState<SpreadsheetWorkbook | null>(null);
  const [error, setError] = useState('');
  const [sheetIndex, setSheetIndex] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [selection, setSelection] = useState<GridSelection>(FIRST_CELL);
  // The cell focus came from, for changed-only header speech: in
  // concise mode the active cell's name folds in only the header
  // axis that changed since this baseline; in standard mode its
  // aria-describedby names only that axis, while every other cell
  // describes both axes. Null means focus is arriving fresh
  // (opening, first focus into the grid, a click, Ctrl+Home/
  // Ctrl+End, a menu or dialog return). Navigation sets the
  // baseline and the selection in the same batch, so the new name
  // or description is committed to the DOM before the focus effect
  // moves focus; one updated after focus lands would be read stale
  // or not at all. See conciseCellLabel and headerDescriptionIdsIn.
  const [headerBaseline, setHeaderBaseline] = useState<GridPosition | null>(null);
  const [editing, setEditing] = useState<GridPosition | null>(null);
  const [editText, setEditText] = useState('');
  // How the open edit started: typing a character commits on an arrow
  // key (the arrow leaves the cell), while F2 or double-click keeps
  // the cell in edit mode and the arrows move the caret inside it.
  const [editOrigin, setEditOrigin] = useState<'type' | 'f2' | null>(null);
  const [saving, setSaving] = useState(false);
  // A header re-assignment from the cell context menu, per sheet.
  // Assignments persist in the `.a11ynotebook/spreadsheet-headers.json`
  // sidecar, keyed by sheet name, so a re-assigned header row or
  // column is still in force when the file is closed and reopened;
  // a renamed sheet falls back to the automatic headers. The
  // in-memory map below is that sidecar's entry for this file, keyed
  // the same way, and is written back on every change.
  const [headerOverrides, setHeaderOverrides] = useState<HeaderOverrides>({});
  const headerOverridesRef = useRef(new Map<string, HeaderOverrides>());
  // The cell the context menu was opened for, with its screen position.
  const [cellMenu, setCellMenu] = useState<{ row: number; column: number; x: number; y: number } | null>(null);
  const [cellMenuPosition, setCellMenuPosition] = useState({ x: 0, y: 0 });
  const cellMenuRef = useRef<HTMLDivElement | null>(null);
  // Confirmations for actions that also move focus (header
  // assignment and removal, insert, dropdown created/updated/
  // removed) go through one polite role="status" region, cleared
  // immediately and set after ~450 ms with focus returned first, so
  // the message queues behind the focused cell's re-announcement
  // instead of racing it: the assertive region was cancelled by that
  // utterance and most confirmations were never heard (December 28,
  // 2026 retest). The chosen dropdown value is the exception and
  // stays assertive. See utils/use-assertive-announcer.
  const { confirmationMessage, announceConfirmation } = useConfirmationAnnouncer();
  const { assertiveMessage, announceAssertive } = useAssertiveAnnouncer();
  // The cell whose dropdown is being created/edited in the dialog, and
  // the cell whose dropdown list is open (Alt+Down Arrow).
  const [dropdownDialog, setDropdownDialog] = useState<{ row: number; column: number } | null>(null);
  const [dropdownList, setDropdownList] = useState<{ row: number; column: number } | null>(null);
  const [dropdownFilterSeed, setDropdownFilterSeed] = useState('');
  const headerDescriptionId = useId();
  const columnHeaderId = `${headerDescriptionId}-column-header`;
  const rowHeaderId = `${headerDescriptionId}-row-header`;
  const dropdownDescriptionId = `${headerDescriptionId}-dropdown`;
  // Ids for the sheet's own header cells and their description spans.
  const headerCellIdPrefix = `${headerDescriptionId}-header-cell`;
  const workbookRef = useRef<SpreadsheetWorkbook | null>(null);
  workbookRef.current = workbook;
  // The smallest grid this sheet displays: a sheet that loads empty
  // opens as 50 rows by 50 columns, and Tab/Enter growth raises it, so
  // typing in the first cell never collapses it and growing past the
  // edge always shows the new row or column. The minimum is fixed when
  // the sheet is first seen; a sheet that loads with data keeps its own
  // size, so Home, End, and paging on an existing file still reach the
  // last used cell.
  const [minDisplay, setMinDisplay] = useState({ rows: 0, columns: 0 });
  const minDisplayRef = useRef(new Map<string, { rows: number; columns: number }>());
  // The path whose workbook just loaded and took focus; a workbook
  // reload for the same path (an edit, a save) must not steal focus
  // back to the first cell.
  const focusedPathRef = useRef<string | null>(null);
  const cellRefs = useRef(new Map<string, HTMLTableCellElement>());
  const editorRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const gridHasFocusRef = useRef(false);
  const pendingFocusRef = useRef(false);
  // Undo/redo restoring a step from another sheet sets the selection
  // itself; the sheet-switch reset to A1 must not override it.
  const skipSheetSelectionResetRef = useRef(false);
  const editingRef = useRef<GridPosition | null>(null);
  // The latest commitEdit, for save: save is defined before
  // commitEdit, and a save must commit an open cell edit first or it
  // writes the cell's old text. Assigned on every render below,
  // like apiRef.
  const commitEditForSaveRef = useRef<(() => boolean) | null>(null);
  // In-app copy when the system clipboard is unavailable (the bridge
  // and the renderer API can both be denied): copy stores the
  // tab-separated text here too, and paste falls back to it when
  // reading the system clipboard fails. The system clipboard always
  // wins when it can be read, so text copied in from another app
  // pastes as expected.
  const internalClipboardRef = useRef<string | null>(null);
  // Dropdown definitions copied with the internal clipboard, keyed by
  // offset from the copied range's top-left cell ("rowOffset:columnOffset"),
  // with the copied block's size. Pasting duplicates the dropdowns
  // onto the pasted cells — but only when the pasted text is the text
  // this copy produced, so text copied in from another app never
  // inherits a stale dropdown.
  const internalClipboardDropdownsRef = useRef<{
    text: string;
    rows: number;
    columns: number;
    dropdowns: Map<string, DropdownDefinition>;
  } | null>(null);

  /**
   * Write text to the system clipboard: the main-process bridge first
   * (the renderer's own clipboard API is denied by the permission
   * handler), then the renderer API for environments without the
   * bridge. False when neither is available.
   */
  const writeSystemClipboard = async (value: string): Promise<boolean> => {
    const bridge = window.a11yNotebook?.clipboard;
    if (bridge) {
      try {
        await bridge.writeText(value);
        return true;
      } catch {
        return false;
      }
    }
    try {
      if (!navigator.clipboard) return false;
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return false;
    }
  };

  /** Read text from the system clipboard, or null when it cannot be read. */
  const readSystemClipboard = async (): Promise<string | null> => {
    const bridge = window.a11yNotebook?.clipboard;
    if (bridge) {
      try {
        return await bridge.readText();
      } catch {
        return null;
      }
    }
    try {
      if (!navigator.clipboard) return null;
      return await navigator.clipboard.readText();
    } catch {
      return null;
    }
  };

  /** One undo step: the workbook and sheet as they were before the change. */
  const UNDO_STACK_LIMIT = 50;
  const undoStackRef = useRef<SpreadsheetUndoStep[]>([]);
  const redoStackRef = useRef<SpreadsheetUndoStep[]>([]);

  useEffect(() => {
    let cancelled = false;
    // A different file starts with no undo history.
    undoStackRef.current = [];
    redoStackRef.current = [];
    headerOverridesRef.current.clear();
    setHeaderOverrides({});
    const vault = window.a11yNotebook?.vault;
    if (!vault) {
      setError('The local spreadsheet reader is unavailable.');
      return;
    }
    void Promise.all([
      vault.readSpreadsheet(path),
      // The stored header assignments load alongside the workbook so
      // a re-assigned header row or column is in force from the first
      // render. A missing bridge method (older builds) or a failed
      // read falls back to the automatic headers instead of failing
      // the open: the assignments are a preference, not the data.
      vault.getSpreadsheetHeaders?.(path).catch(() => null) ?? Promise.resolve(null),
    ])
      .then(([loaded, stored]) => {
        if (cancelled) return;
        // The dropdowns in force merge the file's native validation
        // with the sidecar (see mergeDropdownDefinitions): once the
        // file carries native dropdown storage it is authoritative,
        // so a dropdown removed in Excel or Google Sheets does not
        // return from a stale sidecar, and the sidecar only supplies
        // each Default Value label. Before that, sidecar-only
        // dropdowns from an older version are kept and migrate into
        // the file on the next save.
        const bySheet: SpreadsheetHeadersBySheet = {};
        if (stored) {
          for (const [sheetName, overrides] of Object.entries(stored)) bySheet[sheetName] = overrides;
        }
        for (const sheet of loaded.sheets) {
          const merged = mergeDropdownDefinitions(
            sheet.dropdowns,
            stored?.[sheet.name]?.dropdowns,
            loaded.dropdownsInFile === true,
          );
          const overrides: HeaderOverrides = { ...stored?.[sheet.name] };
          if (merged) overrides.dropdowns = merged;
          else delete overrides.dropdowns;
          if (isEmptyHeaderOverrides(overrides)) delete bySheet[sheet.name];
          else bySheet[sheet.name] = overrides;
        }
        for (const [sheetName, overrides] of Object.entries(bySheet)) {
          headerOverridesRef.current.set(sheetName, overrides);
        }
        setHeaderOverrides(bySheet[loaded.sheets[0]?.name ?? ''] ?? {});
        // Write the merged state back when it differs from what was
        // stored — a stale sidecar entry dropped, a legacy option
        // array migrated, a native list's label recorded — so the
        // sidecar never resurrects what the file no longer holds.
        // Only when the stored state actually loaded: a failed read
        // must not wipe it.
        if (stored && JSON.stringify(bySheet) !== JSON.stringify(stored)) {
          void vault.saveSpreadsheetHeaders?.(path, bySheet).catch(() => undefined);
        }
        setWorkbook(loaded);
        setSheetIndex(0);
        setSelection(FIRST_CELL);
        setHeaderBaseline(null);
        setEditing(null);
        editingRef.current = null;
        setEditOrigin(null);
        setDirty(false);
        setError('');
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'This spreadsheet could not be read.');
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  // Fix the empty-sheet minimum for the current sheet the first time
  // it is seen, and move focus to its first cell when it opens —
  // opening a spreadsheet lands in the spreadsheet, like any other
  // note type, instead of leaving focus in the Notes and Files grid.
  useEffect(() => {
    if (!workbook) return;
    const key = `${path}:${sheetIndex}`;
    let entry = minDisplayRef.current.get(key);
    if (!entry) {
      const current = workbook.sheets[sheetIndex];
      const empty = !current || current.rows.every((row) => row.length === 0);
      entry = empty ? { rows: 50, columns: 50 } : { rows: 0, columns: 0 };
      minDisplayRef.current.set(key, entry);
    }
    setMinDisplay(entry);
  }, [workbook, sheetIndex, path]);

  useEffect(() => {
    if (!workbook || focusedPathRef.current === path) return;
    // A blank sheet has no cells until the minimum above renders
    // them, so wait for that render instead of marking focus done:
    // the effect re-runs when the minimum changes.
    const first = cellRefs.current.get('0:0');
    if (!first) return;
    focusedPathRef.current = path;
    gridHasFocusRef.current = true;
    pendingFocusRef.current = true;
    first.focus();
  }, [workbook, path, minDisplay]);

  const save = useCallback(async () => {
    const fileName = path.split('/').at(-1);
    // Every Ctrl+S outcome announces — never silence. A clean
    // spreadsheet used to return here unannounced (the same silence
    // as the Grid from Notes and Files, December 30, 2026), and a
    // save already in flight or a workbook still loading did too.
    // Commit an open cell edit before saving, and save the committed
    // workbook: the editor text is local until it commits, so saving
    // first would write the cell's old text and lose the edit. The
    // commit reports whether it changed anything, because the dirty
    // flag in this closure predates it.
    const commitChanged = editingRef.current ? (commitEditForSaveRef.current?.() ?? false) : false;
    const current = workbookRef.current;
    if (!current) {
      announceSave(`Cannot save ${fileName} yet: it has not finished loading.`);
      return;
    }
    if (!dirty && !commitChanged) {
      announceSave(`${fileName} is already saved.`);
      return;
    }
    if (saving) {
      announceSave(`Cannot save ${fileName} yet: it is busy.`);
      return;
    }
    setSaving(true);
    try {
      // The working dropdown definitions ride into the saved model
      // here, per sheet, so the writers emit them as native
      // validation. The view's own state keeps them in the header
      // overrides (with the sidecar) while editing; this copy is the
      // one place the two meet, so they cannot drift apart mid-edit.
      const toSave = copyWorkbook(current);
      let anyDropdowns = false;
      for (const sheet of toSave.sheets) {
        const definitions = headerOverridesRef.current.get(sheet.name)?.dropdowns;
        sheet.dropdowns = cloneSpreadsheetDropdowns(definitions);
        if (sheet.dropdowns) anyDropdowns = true;
      }
      if (anyDropdowns) toSave.dropdownsInFile = true;
      if (current.sourceFormat === 'xls') {
        const created = await window.a11yNotebook!.vault.saveSpreadsheetAsXlsx(path, toSave);
        setDirty(false);
        announceSave(`Saved as ${created.split('/').at(-1)}. The original .xls file is unchanged.`);
        // The new .xlsx carries the lists natively; record the
        // definitions (their Default Value labels) under its path
        // too, or the labels would reset to Select on reopen.
        const bySheet: SpreadsheetHeadersBySheet = {};
        for (const [sheetName, overrides] of headerOverridesRef.current) {
          if (!isEmptyHeaderOverrides(overrides)) bySheet[sheetName] = overrides;
        }
        if (Object.keys(bySheet).length > 0) {
          void window.a11yNotebook?.vault.saveSpreadsheetHeaders?.(created, bySheet).catch(() => undefined);
        }
        onFileCreated?.(created);
      } else {
        await window.a11yNotebook!.vault.saveSpreadsheet(path, toSave);
        setDirty(false);
        announceSave(`Saved ${fileName}.`);
      }
    } catch (reason) {
      announceSave(
        reason instanceof Error
          ? `Could not save the spreadsheet. ${reason.message}`
          : 'Could not save the spreadsheet.',
      );
    } finally {
      setSaving(false);
    }
  }, [announceSave, dirty, onFileCreated, path, saving]);

  useEffect(() => {
    if (!spreadsheetSaveRef) return;
    spreadsheetSaveRef.current = save;
    return () => {
      spreadsheetSaveRef.current = null;
    };
  }, [save, spreadsheetSaveRef]);

  const sheet = workbook?.sheets[sheetIndex];
  const merged = useMemo(() => buildMergedCellMap(sheet?.mergedCells ?? []), [sheet?.mergedCells]);
  // The header rows and columns in force: the first row and column
  // with text, unless assignments added more header rows or columns
  // for further tables on this sheet (separated by a blank row or
  // column), or removed them. See buildHeaderContext.
  const headerContext = useMemo(() => buildHeaderContext(sheet?.rows ?? [], headerOverrides), [sheet, headerOverrides]);
  // Header identity of the grid as a whole: when it changes, header
  // cells remount between td and th, and the focus effect below
  // restores focus to the active cell after the commit.
  const headerIdentityKey = `${headerContext.headerRows.join(',')}|${headerContext.headerColumns.join(',')}`;
  const modelColumnCount = sheet ? sheet.rows.reduce((max, row) => Math.max(max, row.length), 0) : 0;
  const modelRowCount = sheet ? sheet.rows.length : 0;
  // The displayed grid is the sheet's own size, raised to the
  // per-sheet minimum; the model stays sparse, and the writers drop
  // the empty cells on save.
  const columnCount = Math.max(modelColumnCount, minDisplay.columns);
  const rowCount = Math.max(modelRowCount, minDisplay.rows);
  // Ctrl+Home/Ctrl+End jump to the first/last displayed cell: on a
  // blank sheet the displayed grid is 50 by 50, so the end of the
  // sheet is its bottom-right cell, not the only used cell (A1) —
  // jumping to the last used cell made both keys look dead there.
  const canGrowRow = rowCount < SPREADSHEET_MAX_ROWS && (rowCount + 1) * columnCount <= SPREADSHEET_MAX_CELLS;
  const canGrowColumn = columnCount < SPREADSHEET_MAX_COLUMNS && rowCount * (columnCount + 1) <= SPREADSHEET_MAX_CELLS;

  const normalizeSelectionValue = useCallback(
    (value: GridSelection): GridSelection => {
      const bounds = { rowCount, columnCount };
      const anchor = clampPosition(value.anchor.row, value.anchor.column, bounds);
      const active = clampPosition(value.active.row, value.active.column, bounds);
      return {
        anchor: resolvePosition(merged, anchor.row, anchor.column),
        active: resolvePosition(merged, active.row, active.column),
      };
    },
    [rowCount, columnCount, merged],
  );

  // Row and column deletes can leave the selection past the end of the
  // sheet, or on a cell a merge now covers: pull it back in bounds.
  useEffect(() => {
    setSelection((prev) => {
      const normalized = normalizeSelectionValue(prev);
      if (
        normalized.anchor.row === prev.anchor.row &&
        normalized.anchor.column === prev.anchor.column &&
        normalized.active.row === prev.active.row &&
        normalized.active.column === prev.active.column
      )
        return prev;
      return normalized;
    });
  }, [rowCount, columnCount, normalizeSelectionValue]);

  // A new sheet always starts at A1, unless undo/redo is restoring
  // the selection it recorded for that sheet.
  useEffect(() => {
    if (skipSheetSelectionResetRef.current) {
      skipSheetSelectionResetRef.current = false;
      return;
    }
    setSelection(FIRST_CELL);
    setHeaderBaseline(null);
    setEditing(null);
    editingRef.current = null;
    setEditOrigin(null);
  }, [sheetIndex]);

  // A sheet remembers its own header re-assignment; switching sheets
  // restores each sheet's own, keyed by sheet name. The dependency is
  // the name, not the sheet object: a cell edit replaces the sheet
  // object, and re-reading the overrides on every edit would render
  // the whole grid once more for no change.
  const sheetName = sheet?.name ?? '';
  useEffect(() => {
    setHeaderOverrides(headerOverridesRef.current.get(sheetName) ?? {});
  }, [path, sheetName, sheetIndex]);

  // Keep DOM focus on the active cell while the grid owns focus: arrow
  // moves, commits, and sheet switches all land there. The editor input
  // manages its own focus while it is open.
  useEffect(() => {
    if (editing || cellMenu) return;
    if (!gridHasFocusRef.current && !pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    cellRefs.current.get(`${selection.active.row}:${selection.active.column}`)?.focus();
    // headerIdentityKey and headerSpeech: assigning or removing
    // headers, or switching header speech in Settings, remounts the
    // focused cell between td and th, dropping focus; restoring it
    // here, after the commit, lands on the new element. The editing
    // cell renders as a td until commit, so an open editor and its
    // caret never remount.
  }, [selection, editing, cellMenu, headerIdentityKey, headerSpeech]);

  // The editor input takes focus when it opens, caret at the end.
  useEffect(() => {
    if (!editing) return;
    const input = editorRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [editing]);

  const applySelection = useCallback(
    (
      next: GridSelection,
      announceRange: boolean,
      options: { bothHeaders?: boolean; from?: GridPosition } = {},
    ): GridSelection => {
      const normalized = normalizeSelectionValue(next);
      // Changed-only header speech: record where focus is coming
      // from in the same batch as the selection, so the target
      // cell's name (concise) or description (standard) is correct
      // in the DOM before the focus effect lands focus on it. A
      // move that stays put (an arrow at the edge) leaves the
      // baseline alone, so the focused cell never mutates under
      // it. Fresh arrivals (click, Ctrl+Home/Ctrl+End, select-all)
      // take the fresh-arrival form instead.
      if (options.bothHeaders) {
        setHeaderBaseline(null);
      } else if (
        normalized.active.row !== selection.active.row ||
        normalized.active.column !== selection.active.column
      ) {
        setHeaderBaseline(options.from ?? { ...selection.active });
      }
      setSelection(normalized);
      if (announceRange && selectionCellCount(normalized) > 1) announce(describeSelection(normalized));
      return normalized;
    },
    [announce, normalizeSelectionValue, selection.active],
  );

  /**
   * Write the in-memory header assignments for this file back to the
   * sidecar, so they survive closing and reopening it. A failed write
   * is announced instead of failing silently: the assignment would
   * then last only until the file is closed. Missing bridge support
   * (older builds) keeps the assignment in memory only.
   */
  const persistHeaderOverrides = async () => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.saveSpreadsheetHeaders) return;
    const bySheet: SpreadsheetHeadersBySheet = {};
    for (const [sheetName, overrides] of headerOverridesRef.current) {
      if (!isEmptyHeaderOverrides(overrides)) bySheet[sheetName] = overrides;
    }
    try {
      await bridge.saveSpreadsheetHeaders(path, bySheet);
    } catch {
      announce('The header setting could not be saved. It will last only until this file is closed.');
    }
  };

  const storeHeaderOverrides = (next: HeaderOverrides) => {
    headerOverridesRef.current.set(sheet?.name ?? '', next);
    setHeaderOverrides(next);
    void persistHeaderOverrides();
  };

  /**
   * A dropdown was created, edited, removed, cut, or pasted: the
   * workbook is dirty even when no cell value changed, so Ctrl+S
   * writes the file and the native validation in it, and the file
   * counts as carrying native dropdown storage from here on (the
   * writers keep its marker even if the last dropdown is removed,
   * so an external removal is never undone by the sidecar).
   */
  const markDropdownChange = () => {
    setDirty(true);
    setWorkbook((current) => (current && !current.dropdownsInFile ? { ...current, dropdownsInFile: true } : current));
  };

  const openCellMenu = (row: number, column: number, x: number, y: number) => {
    // Returning from the menu is a fresh arrival.
    setHeaderBaseline(null);
    setCellMenu({ row, column, x, y });
    setSelection({ anchor: { row, column }, active: { row, column } });
  };

  /**
   * Close the cell menu and return focus before any confirmation is
   * queued, so the polite confirmation lands after the cell readout.
   * The default returns focus to the menu's cell; pass a position to
   * focus that cell instead, or null to leave focus to the focus
   * effect — inserting a row or column uses null, so the new empty
   * cell is never transiently focused and announced on the way to
   * the original content.
   */
  const closeCellMenu = (focusTarget?: GridPosition | null) => {
    const menu = cellMenu;
    setCellMenu(null);
    const target = focusTarget === undefined ? menu : focusTarget;
    if (target) {
      // Focus through the effect, after this commit: a menu action
      // that changed the cell (a header toggle, a removed dropdown)
      // must land focus on the new name or description, not read
      // the old one synchronously and mutate under the reader.
      pendingFocusRef.current = true;
      gridHasFocusRef.current = true;
    }
  };

  // Alt+Shift+C / Alt+Shift+R and the cell menu toggle a header row
  // or column: assigning adds it to the header set, keeping the
  // existing headers (several tables per sheet, separated by a blank
  // row or column), and pressing again on a header row or column
  // removes just that one. Both directions announce what changed
  // and which header rows or columns remain. The assignment is
  // guarded honestly: the displayed grid can be larger than the
  // sheet's data (a blank sheet shows 50 by 50), and a header past
  // the data could not survive a reload — so assigning such a row or
  // column says it cannot apply instead of claiming success. An
  // empty row or column inside the data is assignable.
  const setHeaderRow = (row: number) => {
    if (row >= modelRowCount && !headerContext.headerRows.includes(row)) {
      closeCellMenu();
      announceConfirmation(
        `Row ${row + 1} cannot be a header row yet, because the sheet has no data in that row. Type something in the sheet first, then assign the header row.`,
      );
      return;
    }
    const toggled = toggleHeaderAssignment(headerOverrides, 'row', row, headerContext.headerRows);
    storeHeaderOverrides(toggled.overrides);
    closeCellMenu();
    announceConfirmation(headerAssignmentAnnouncement('row', row, toggled.added, toggled.result));
  };

  const setHeaderColumn = (column: number) => {
    if (column >= modelColumnCount && !headerContext.headerColumns.includes(column)) {
      closeCellMenu();
      announceConfirmation(
        `Column ${columnLabel(column)} cannot be a header column yet, because the sheet has no data in that column. Type something in the sheet first, then assign the header column.`,
      );
      return;
    }
    const toggled = toggleHeaderAssignment(headerOverrides, 'column', column, headerContext.headerColumns);
    storeHeaderOverrides(toggled.overrides);
    closeCellMenu();
    announceConfirmation(headerAssignmentAnnouncement('column', column, toggled.added, toggled.result));
  };

  const resetHeaders = () => {
    // Resetting clears every table's headers back to the automatic
    // single header row and column. It keeps the sheet's dropdowns:
    // they share the per-sheet record, but they are not headers.
    storeHeaderOverrides(resetHeaderOverrides(headerOverrides));
    closeCellMenu();
    announceConfirmation('Automatic headers restored.');
  };

  const onCellMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Ctrl+S (and Shift+Ctrl+S, save as template) still reach the
    // app's save command with the menu open, mirroring the Grid cell
    // menu: stopping it here made Ctrl+S silent — no save and no
    // announcement — whenever this menu was open (January 1, 2027
    // retest). Every other key stays here so the app's global
    // handler does not open its own menu underneath.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') return;
    // While the cell menu is open, its keys stay here: the app's global
    // handler must not open its own menu or run a command underneath.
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

  // Opening the menu moves focus to its first item and clamps it into
  // the viewport, like the app's context menu.
  useEffect(() => {
    if (!cellMenu) return;
    const element = cellMenuRef.current;
    const first = element?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus();
    if (element) {
      const bounds = element.getBoundingClientRect();
      setCellMenuPosition({
        x: Math.max(0, Math.min(cellMenu.x, window.innerWidth - bounds.width)),
        y: Math.max(0, Math.min(cellMenu.y, window.innerHeight - bounds.height)),
      });
    }
  }, [cellMenu]);

  /**
   * Apply a workbook change and record the step it replaces, so Ctrl+Z
   * can restore it. Every mutation in this view goes through here; the
   * mutator returns false when it changed nothing, and then nothing is
   * recorded. Before the grid model every cell was a persistent input
   * with native undo; the grid's transient editor has no undo target
   * once an edit commits, so the view keeps its own stack instead.
   */
  const cloneHeaderOverridesBySheet = (): Map<string, HeaderOverrides> =>
    new Map(Array.from(headerOverridesRef.current, ([name, overrides]) => [name, cloneHeaderOverrides(overrides)]));

  /** Record the current state as an undo step. Call before mutating. */
  const pushUndoStep = () => {
    const current = workbookRef.current;
    if (!current) return;
    undoStackRef.current.push({
      workbook: current,
      sheetIndex,
      headerOverridesBySheet: cloneHeaderOverridesBySheet(),
      selection,
    });
    if (undoStackRef.current.length > UNDO_STACK_LIMIT) undoStackRef.current.shift();
    redoStackRef.current = [];
  };

  const restoreHeaderOverrides = (bySheet: Map<string, HeaderOverrides>) => {
    headerOverridesRef.current = new Map(bySheet);
    setHeaderOverrides(bySheet.get(sheet?.name ?? '') ?? {});
    void persistHeaderOverrides();
  };

  const updateWorkbook = (mutate: (next: SpreadsheetWorkbook) => boolean): boolean => {
    const current = workbookRef.current;
    if (!current) return false;
    const next = copyWorkbook(current);
    if (!mutate(next)) return false;
    pushUndoStep();
    // Keep the ref in step synchronously: a save in the same tick
    // (Ctrl+S committing an open edit, then writing) must read the
    // committed workbook, not the pre-commit one the ref held until
    // the next render.
    workbookRef.current = next;
    setWorkbook(next);
    setDirty(true);
    return true;
  };

  const undoSpreadsheet = () => {
    const step = undoStackRef.current.pop();
    if (!step || !workbookRef.current) {
      announce('Nothing to undo in the spreadsheet.');
      return;
    }
    redoStackRef.current.push({
      workbook: workbookRef.current,
      sheetIndex,
      headerOverridesBySheet: cloneHeaderOverridesBySheet(),
      selection,
    });
    setWorkbook(step.workbook);
    if (step.sheetIndex !== sheetIndex) skipSheetSelectionResetRef.current = true;
    setSheetIndex(step.sheetIndex);
    restoreHeaderOverrides(step.headerOverridesBySheet);
    setHeaderBaseline(null);
    setSelection(step.selection);
    setDirty(true);
    pendingFocusRef.current = true;
    announce('Undid the last spreadsheet change.');
  };

  const redoSpreadsheet = () => {
    const step = redoStackRef.current.pop();
    if (!step || !workbookRef.current) {
      announce('Nothing to redo in the spreadsheet.');
      return;
    }
    undoStackRef.current.push({
      workbook: workbookRef.current,
      sheetIndex,
      headerOverridesBySheet: cloneHeaderOverridesBySheet(),
      selection,
    });
    if (undoStackRef.current.length > UNDO_STACK_LIMIT) undoStackRef.current.shift();
    setWorkbook(step.workbook);
    if (step.sheetIndex !== sheetIndex) skipSheetSelectionResetRef.current = true;
    setSheetIndex(step.sheetIndex);
    restoreHeaderOverrides(step.headerOverridesBySheet);
    setHeaderBaseline(null);
    setSelection(step.selection);
    setDirty(true);
    pendingFocusRef.current = true;
    announce('Redid the spreadsheet change.');
  };

  const beginEdit = (row: number, column: number, initialText?: string, origin: 'type' | 'f2' = 'f2') => {
    // A dropdown cell takes its value from the list only — no custom
    // typed value — so editing it opens the list instead of the text
    // editor. A typed character becomes the list's starting filter.
    if (dropdownOptionsAt(headerOverrides.dropdowns, row, column)) {
      setDropdownList({ row, column });
      setDropdownFilterSeed(origin === 'type' ? (initialText ?? '') : '');
      return;
    }
    const cell = sheet?.rows[row]?.[column];
    editingRef.current = { row, column };
    setEditing({ row, column });
    setEditOrigin(origin);
    setEditText(initialText ?? cell?.text ?? '');
  };

  /** "B2", or "B2 to D4" for a range — the short form used in copy, cut, paste, and clear announcements. */
  const describeRange = (range: {
    startRow: number;
    endRow: number;
    startColumn: number;
    endColumn: number;
  }): string => {
    if (range.startRow === range.endRow && range.startColumn === range.endColumn)
      return cellReference(range.startRow, range.startColumn);
    return `${cellReference(range.startRow, range.startColumn)} to ${cellReference(range.endRow, range.endColumn)}`;
  };

  const cellText = (row: number, column: number): string => sheet?.rows[row]?.[column]?.text ?? '';

  /**
   * Copy the selection as tab-separated values; a cut copies and then
   * clears the cells. Both go through the undo stack for the clear,
   * and the copy is announced so a screen reader user hears it worked.
   */
  const copySelection = async (cut: boolean) => {
    if (!sheet) return;
    const range = normalizeSelection(selection);
    const text = serializeRange(selection, cellText);
    internalClipboardRef.current = text;
    // Dropdown definitions copy with the cells, keyed by offset from
    // the range's top-left cell, so pasting duplicates the dropdown
    // on the pasted cell(s). They only apply when the pasted text is
    // this copy's text (see pasteClipboard).
    const copiedDropdowns = new Map<string, DropdownDefinition>();
    for (let row = range.startRow; row <= range.endRow; row += 1) {
      for (let column = range.startColumn; column <= range.endColumn; column += 1) {
        const definition = dropdownAt(headerOverrides.dropdowns, row, column);
        if (definition) {
          copiedDropdowns.set(
            `${row - range.startRow}:${column - range.startColumn}`,
            cloneDropdownDefinition(definition),
          );
        }
      }
    }
    internalClipboardDropdownsRef.current = {
      text,
      rows: range.endRow - range.startRow + 1,
      columns: range.endColumn - range.startColumn + 1,
      dropdowns: copiedDropdowns,
    };
    const wrote = await writeSystemClipboard(text);
    if (cut) {
      const cleared = updateWorkbook((next) => {
        const targetSheet = next.sheets[sheetIndex];
        if (!targetSheet) return false;
        let changed = copiedDropdowns.size > 0;
        for (let row = range.startRow; row <= range.endRow; row += 1) {
          for (let column = range.startColumn; column <= range.endColumn; column += 1) {
            const targetRow = targetSheet.rows[row];
            const current = targetRow?.[column];
            if (current && current.text !== '') {
              targetRow[column] = applyCellEdit(current, '');
              changed = true;
            }
          }
        }
        return changed;
      });
      if (!cleared) {
        announce(`${describeRange(range)} is already empty.`);
        return;
      }
      // A cut moves the dropdown with the value: the source cells
      // lose theirs, and pasting places it on the target. (Backspace,
      // by contrast, clears only the value and keeps the dropdown.)
      if (copiedDropdowns.size > 0) {
        let dropdowns = headerOverrides.dropdowns;
        for (let row = range.startRow; row <= range.endRow; row += 1) {
          for (let column = range.startColumn; column <= range.endColumn; column += 1) {
            dropdowns = withDropdown(dropdowns, row, column, undefined);
          }
        }
        const next: HeaderOverrides = { ...headerOverrides };
        if (dropdowns) next.dropdowns = dropdowns;
        else delete next.dropdowns;
        storeHeaderOverrides(next);
        markDropdownChange();
      }
      announce(
        wrote
          ? `Cut ${describeRange(range)}.`
          : `Cut ${describeRange(range)}. The system clipboard is unavailable, so this cut can only be pasted inside this spreadsheet.`,
      );
      return;
    }
    announce(
      wrote
        ? `Copied ${describeRange(range)}.`
        : `Copied ${describeRange(range)}. The system clipboard is unavailable, so this copy can only be pasted inside this spreadsheet.`,
    );
  };

  /**
   * Paste tab-separated clipboard text, growing the sheet to fit. A
   * single copied cell pasted into a selected range fills the whole
   * range; otherwise the block pastes at the selection's top-left.
   * Dropdowns copied from this spreadsheet duplicate onto the pasted
   * cells when the clipboard text is the copied text.
   */
  const pasteClipboard = async () => {
    if (!sheet) return;
    let text: string | null = await readSystemClipboard();
    if (text === null) text = internalClipboardRef.current;
    // Copying an unchosen dropdown cell puts its underlying empty
    // value on the clipboard; pasting that empty text still
    // duplicates the dropdown, so it is not "nothing to paste".
    const copiedEmptyDropdown =
      text === '' &&
      internalClipboardDropdownsRef.current?.text === '' &&
      internalClipboardDropdownsRef.current.dropdowns.size > 0;
    if (text === null || (text === '' && !copiedEmptyDropdown)) {
      announce('Nothing to paste.');
      return;
    }
    const rows = parseTabSeparated(text);
    const blockRows = rows.length;
    const blockColumns = Math.max(0, ...rows.map((row) => row.length));
    const selected = normalizeSelection(selection);
    const selectedRows = selected.endRow - selected.startRow + 1;
    const selectedColumns = selected.endColumn - selected.startColumn + 1;
    const fillSelection = blockRows === 1 && blockColumns === 1 && (selectedRows > 1 || selectedColumns > 1);
    const pastedRows = fillSelection ? selectedRows : blockRows;
    const pastedColumns = fillSelection ? selectedColumns : blockColumns;
    const startRow = fillSelection ? selected.startRow : selection.active.row;
    const startColumn = fillSelection ? selected.startColumn : selection.active.column;
    const endRow = Math.min(startRow + pastedRows - 1, SPREADSHEET_MAX_ROWS - 1);
    const endColumn = Math.min(startColumn + pastedColumns - 1, SPREADSHEET_MAX_COLUMNS - 1);
    const truncated = endRow < startRow + pastedRows - 1 || endColumn < startColumn + pastedColumns - 1;
    if (endRow + 1 > rowCount || endColumn + 1 > columnCount) {
      const next = {
        rows: Math.max(minDisplay.rows, endRow + 1),
        columns: Math.max(minDisplay.columns, endColumn + 1),
      };
      minDisplayRef.current.set(`${path}:${sheetIndex}`, next);
      setMinDisplay(next);
    }
    const copied = internalClipboardDropdownsRef.current;
    const pasteDropdowns =
      copied && copied.text === text && copied.rows === blockRows && copied.columns === blockColumns
        ? copied.dropdowns
        : null;
    updateWorkbook((next) => {
      const targetSheet = next.sheets[sheetIndex];
      if (!targetSheet) return false;
      while (targetSheet.rows.length <= endRow) targetSheet.rows.push([]);
      for (let offset = 0; offset <= endRow - startRow; offset += 1) {
        const targetRow = targetSheet.rows[startRow + offset];
        if (!targetRow) return false;
        while (targetRow.length <= endColumn) targetRow.push({ text: '' });
        const sourceRow = rows[fillSelection ? 0 : offset];
        if (!sourceRow) continue;
        for (let columnOffset = 0; columnOffset <= endColumn - startColumn; columnOffset += 1) {
          const value = sourceRow[fillSelection ? 0 : columnOffset];
          if (value === undefined) continue;
          targetRow[startColumn + columnOffset] = applyCellEdit(
            targetRow[startColumn + columnOffset] ?? { text: '' },
            value,
          );
        }
      }
      return true;
    });
    if (pasteDropdowns && pasteDropdowns.size > 0) {
      let dropdowns = headerOverrides.dropdowns;
      for (let offset = 0; offset <= endRow - startRow; offset += 1) {
        for (let columnOffset = 0; columnOffset <= endColumn - startColumn; columnOffset += 1) {
          const definition = pasteDropdowns.get(fillSelection ? '0:0' : `${offset}:${columnOffset}`);
          if (definition) {
            dropdowns = withDropdown(dropdowns, startRow + offset, startColumn + columnOffset, definition);
          }
        }
      }
      storeHeaderOverrides({ ...headerOverrides, dropdowns });
      markDropdownChange();
    }
    const pastedRange = {
      startRow,
      endRow,
      startColumn,
      endColumn,
    };
    pendingFocusRef.current = true;
    setHeaderBaseline(null);
    setSelection({ anchor: { row: startRow, column: startColumn }, active: { row: endRow, column: endColumn } });
    announce(
      truncated
        ? `Pasted ${describeRange(pastedRange)}, truncated at the sheet size limit.`
        : `Pasted ${describeRange(pastedRange)}.`,
    );
  };

  /**
   * Clear the selection in navigation mode, undoable via Ctrl+Z.
   * Backspace clears values only: a dropdown stays, and its Default
   * Value label shows again. Delete also removes the dropdown from
   * every cell in the selection that has one — including a dropdown
   * cell that is already empty — while plain cells clear as usual.
   * Either way it is one atomic undo step covering values and
   * definitions together. (In the editor and in the open dropdown
   * list, Backspace keeps its text-editing meaning; those handlers
   * never reach here.)
   */
  const clearSelection = (removeDropdowns: boolean) => {
    if (!sheet) return;
    const range = normalizeSelection(selection);
    let dropdownCount = 0;
    for (let row = range.startRow; row <= range.endRow; row += 1) {
      for (let column = range.startColumn; column <= range.endColumn; column += 1) {
        if (dropdownAt(headerOverrides.dropdowns, row, column)) dropdownCount += 1;
      }
    }
    if (removeDropdowns && dropdownCount > 0) {
      const current = workbookRef.current;
      if (!current) return;
      const nextWorkbook = copyWorkbook(current);
      const targetSheet = nextWorkbook.sheets[sheetIndex];
      if (!targetSheet) return;
      for (let row = range.startRow; row <= range.endRow; row += 1) {
        for (let column = range.startColumn; column <= range.endColumn; column += 1) {
          const targetRow = targetSheet.rows[row];
          const cell = targetRow?.[column];
          if (cell && cell.text !== '') targetRow[column] = applyCellEdit(cell, '');
        }
      }
      let dropdowns = headerOverrides.dropdowns;
      for (let row = range.startRow; row <= range.endRow; row += 1) {
        for (let column = range.startColumn; column <= range.endColumn; column += 1) {
          dropdowns = withDropdown(dropdowns, row, column, undefined);
        }
      }
      // One undo step for the values and the definitions together:
      // record the state before either changes, then apply both.
      pushUndoStep();
      nextWorkbook.dropdownsInFile = true;
      setWorkbook(nextWorkbook);
      const next: HeaderOverrides = { ...headerOverrides };
      if (dropdowns) next.dropdowns = dropdowns;
      else delete next.dropdowns;
      storeHeaderOverrides(next);
      setDirty(true);
      // Focus stays on the cell; the confirmation is polite and
      // delayed past the cell's own re-announcement.
      if (range.startRow === range.endRow && range.startColumn === range.endColumn) {
        announceConfirmation(`Dropdown removed from cell ${cellReference(range.startRow, range.startColumn)}.`);
      } else {
        announceConfirmation(
          `Cleared ${describeRange(range)} and removed ${dropdownCount} ${dropdownCount === 1 ? 'dropdown' : 'dropdowns'}.`,
        );
      }
      return;
    }
    const cleared = updateWorkbook((next) => {
      const targetSheet = next.sheets[sheetIndex];
      if (!targetSheet) return false;
      let changed = false;
      for (let row = range.startRow; row <= range.endRow; row += 1) {
        for (let column = range.startColumn; column <= range.endColumn; column += 1) {
          const targetRow = targetSheet.rows[row];
          const current = targetRow?.[column];
          if (current && current.text !== '') {
            targetRow[column] = applyCellEdit(current, '');
            changed = true;
          }
        }
      }
      return changed;
    });
    const message = cleared ? `Cleared ${describeRange(range)}.` : `${describeRange(range)} is already empty.`;
    // Clearing a dropdown cell's value re-announces the cell with its
    // Default Value label; the confirmation queues politely behind
    // that readout instead of racing it.
    if (dropdownCount > 0) announceConfirmation(message);
    else announce(message);
  };

  // Tab past the last column and Enter past the last row grow the
  // sheet instead of stopping: a new row is a full display-width row
  // of empty cells, and a new column pads every row to the new width
  // (or starts the first row when the sheet has none). Growing raises
  // the displayed minimum too, so the new row or column actually
  // shows even when the model is still smaller than the minimum.
  // Empty cells cost nothing on save — the writers drop them — and
  // the caps above bound the growth.
  const growRow = () => {
    const next = { ...minDisplay, rows: Math.max(minDisplay.rows, rowCount + 1) };
    minDisplayRef.current.set(`${path}:${sheetIndex}`, next);
    setMinDisplay(next);
    setWorkbook((current) => {
      if (!current) return current;
      const nextWorkbook = copyWorkbook(current);
      const rows = nextWorkbook.sheets[sheetIndex]?.rows;
      if (!rows) return current;
      rows.push(Array.from({ length: columnCount }, (): SpreadsheetCell => ({ text: '' })));
      return nextWorkbook;
    });
    setDirty(true);
  };

  const growColumn = () => {
    const next = { ...minDisplay, columns: Math.max(minDisplay.columns, columnCount + 1) };
    minDisplayRef.current.set(`${path}:${sheetIndex}`, next);
    setMinDisplay(next);
    setWorkbook((current) => {
      if (!current) return current;
      const nextWorkbook = copyWorkbook(current);
      const targetSheet = nextWorkbook.sheets[sheetIndex];
      if (!targetSheet) return current;
      if (!targetSheet.rows.length) {
        targetSheet.rows.push(Array.from({ length: columnCount + 1 }, (): SpreadsheetCell => ({ text: '' })));
      } else {
        for (const row of targetSheet.rows) {
          while (row.length <= columnCount) row.push({ text: '' });
        }
      }
      return nextWorkbook;
    });
    setDirty(true);
  };

  /**
   * Commit the open edit and move. Enter ('next-row') lands in the
   * first column of the next row — the same place navigation Enter
   * lands — growing a row at the bottom; Shift+Enter ('up') keeps
   * its commit-and-move-up. Returns whether the commit changed the
   * workbook (the edit, or a grown row or column), so a save that
   * commits first knows there is something to write. The edit and
   * any growth are one undo step: a changed edit records the
   * pre-edit workbook, and growth after an unchanged edit records
   * the pre-growth workbook.
   */
  const commitEdit = (move: 'stay' | 'next-row' | 'up' | GridPosition): boolean => {
    const target = editingRef.current;
    if (!target || !sheet) return false;
    editingRef.current = null;
    setEditing(null);
    setEditOrigin(null);
    const { row, column } = target;
    const text = editText;
    const previous = sheet.rows[row]?.[column];
    const edited = applyCellEdit(previous ?? { text: '' }, text);
    let changed = false;
    if (edited.text !== previous?.text || edited.formula !== previous?.formula || edited.value !== previous?.value) {
      changed = updateWorkbook((next) => {
        const targetSheet = next.sheets[sheetIndex];
        if (!targetSheet) return false;
        while (targetSheet.rows.length <= row) targetSheet.rows.push([]);
        const targetRow = targetSheet.rows[row];
        if (!targetRow) return false;
        while (targetRow.length <= column) targetRow.push({ text: '' });
        targetRow[column] = edited;
        return true;
      });
    }
    pendingFocusRef.current = true;
    if (move === 'stay') return changed;
    // Tab past the last column, or Enter past the last row, grows the
    // sheet instead of stopping; at the size cap the move stays put.
    // A grown move sets the selection directly: the normal path would
    // clamp it back to the old edge, since the grown bounds only exist
    // after the next render.
    if (move === 'next-row' && row === rowCount - 1) {
      if (!canGrowRow) {
        announce('The sheet has reached its size limit.');
        return changed;
      }
      if (!changed) pushUndoStep();
      growRow();
      // No "Row N added" announcement: it raced the landing cell's
      // readout and was heard instead of its header (December 30,
      // 2026 retest). The landing name states the new row. The
      // same suppression applies to every growth move below, in
      // both header-speech modes; the toolbar Add row/Add column
      // buttons keep their confirmations, as focus stays put.
      setHeaderBaseline({ row, column });
      setSelection({ anchor: { row: rowCount, column: 0 }, active: { row: rowCount, column: 0 } });
      return true;
    }
    if (move !== 'next-row' && move !== 'up' && (move.column >= columnCount || move.row >= rowCount)) {
      if ((move.column >= columnCount && !canGrowColumn) || (move.row >= rowCount && !canGrowRow)) {
        announce('The sheet has reached its size limit.');
        return changed;
      }
      if (!changed) pushUndoStep();
      if (move.column >= columnCount) growColumn();
      if (move.row >= rowCount) growRow();
      setHeaderBaseline({ row, column });
      setSelection({ anchor: move, active: move });
      return true;
    }
    const next =
      move === 'next-row'
        ? { row: row + 1, column: 0 }
        : move === 'up'
          ? moveActive(
              { anchor: { row, column }, active: { row, column } },
              'up',
              { rowCount, columnCount },
              merged,
              false,
            ).active
          : move;
    applySelection({ anchor: next, active: next }, false, { from: { row, column } });
    return changed;
  };
  commitEditForSaveRef.current = () => commitEdit('stay');

  // Tab moves to the next cell in the row (or the previous one going
  // backward, wrapping to the previous row's last cell); Tab in the
  // last column grows a column instead of wrapping, so this is only
  // reached for in-row moves. The callers let Tab leave the grid at
  // the very first cell going backward instead.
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

  const cancelEdit = () => {
    if (!editingRef.current) return;
    editingRef.current = null;
    setEditing(null);
    setEditOrigin(null);
    pendingFocusRef.current = true;
  };

  const switchSheet = (delta: number): boolean => {
    const current = workbookRef.current;
    if (!current) return false;
    if (current.sheets.length < 2) {
      announce('This workbook has only one sheet.');
      return true;
    }
    commitEdit('stay');
    const next = (sheetIndex + delta + current.sheets.length) % current.sheets.length;
    const target = current.sheets[next];
    if (!target) return false;
    setSheetIndex(next);
    announce(`Sheet ${target.name}.`);
    return true;
  };

  const nextSheet = () => switchSheet(1);
  const previousSheet = () => switchSheet(-1);

  // The latest closures for the sheet API the app calls through the ref:
  // the ref object itself is registered once, so it must read through here.
  const apiRef = useRef({ commitEdit, nextSheet, previousSheet });
  apiRef.current = { commitEdit, nextSheet, previousSheet };

  useEffect(() => {
    if (!spreadsheetSheetRef) return;
    spreadsheetSheetRef.current = {
      nextSheet: () => apiRef.current.nextSheet(),
      previousSheet: () => apiRef.current.previousSheet(),
    };
    return () => {
      spreadsheetSheetRef.current = null;
    };
  }, [spreadsheetSheetRef]);

  const pageSize = () => {
    const container = scrollRef.current;
    const activeEl = cellRefs.current.get(`${selection.active.row}:${selection.active.column}`);
    const rowHeight = activeEl?.offsetHeight ?? 0;
    if (!container || rowHeight <= 0) return 10;
    return Math.max(1, Math.floor(container.clientHeight / rowHeight));
  };

  const onGridKeyDown = (event: React.KeyboardEvent<HTMLTableElement>) => {
    // The editor input handles its own keys while it is open, so the
    // header shortcuts below never fire mid-edit; and this handler
    // only runs while the grid itself has focus, so they never fire
    // from another view, a text field, or a dialog either.
    if (editing || !sheet) return;
    // Alt+Shift+C toggles the current row as a header row and
    // Alt+Shift+R toggles the current column as a header column —
    // the same assignment (and announcement) as the cell context menu,
    // on the same keys on Windows and Mac. Matching is by physical
    // key, so Mac Option+Shift, which types a different character,
    // still assigns. See utils/grid-header-shortcut.
    const headerAssignment = headerAssignmentForKey(event);
    if (headerAssignment) {
      event.preventDefault();
      event.stopPropagation();
      // The cell focus is on, like the cell menu: focus and selection
      // travel together, but the focused cell is the current one.
      const target = (event.target as HTMLElement).closest<HTMLElement>('td[data-row], th[data-row]');
      const row = target ? Number(target.dataset.row) : selection.active.row;
      const column = target ? Number(target.dataset.column) : selection.active.column;
      if (headerAssignment === 'row') setHeaderRow(row);
      else setHeaderColumn(column);
      return;
    }
    // Alt+Down Arrow opens the focused cell's dropdown list,
    // Excel-style. On a cell with no dropdown it says so, rather than
    // doing nothing silently.
    if (event.altKey && !event.ctrlKey && !event.metaKey && event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      const target = (event.target as HTMLElement).closest<HTMLElement>('td[data-row], th[data-row]');
      const row = target ? Number(target.dataset.row) : selection.active.row;
      const column = target ? Number(target.dataset.column) : selection.active.column;
      if (dropdownOptionsAt(headerOverrides.dropdowns, row, column)) {
        setDropdownFilterSeed('');
        setDropdownList({ row, column });
      } else {
        announceConfirmation(
          `Cell ${cellReference(row, column)} has no dropdown. Use the cell context menu to create one.`,
        );
      }
      return;
    }
    // Shift+F10 and the Applications key open the cell menu for the
    // active cell. This stops here so the app's global handler does not
    // open its own menu underneath.
    if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      event.preventDefault();
      event.stopPropagation();
      // The menu acts on the cell focus is on, not just the selection:
      // focus and selection travel together, but the focused cell is
      // the one the user is looking at.
      const target = (event.target as HTMLElement).closest<HTMLElement>('td[data-row], th[data-row]');
      const row = target ? Number(target.dataset.row) : selection.active.row;
      const column = target ? Number(target.dataset.column) : selection.active.column;
      const activeEl = cellRefs.current.get(`${row}:${column}`);
      const bounds = activeEl?.getBoundingClientRect();
      openCellMenu(row, column, bounds?.left ?? 0, bounds?.bottom ?? 0);
      return;
    }
    // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y undo and redo spreadsheet changes.
    // The app leaves these keys to the grid while its cells have focus:
    // grid cells are not editable, so native undo is a no-op there, and
    // the note-edit timeline must not swallow the key to undo a note
    // edit elsewhere. While the editor input is open, native undo in
    // the input still applies (this handler returns early above).
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'z' || event.key === 'Z')) {
      event.preventDefault();
      if (event.shiftKey) redoSpreadsheet();
      else undoSpreadsheet();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'y' || event.key === 'Y')) {
      event.preventDefault();
      redoSpreadsheet();
      return;
    }
    // Cut, copy, paste, and select-all are grid-local: no registry
    // shortcut owns these keys, and the grid's preventDefault keeps
    // the app-level handler from treating them as library commands.
    // While the editor input is open this handler returns early
    // above, so the input keeps its native text clipboard behavior.
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === 'c') {
        event.preventDefault();
        void copySelection(false);
        return;
      }
      if (key === 'x') {
        event.preventDefault();
        void copySelection(true);
        return;
      }
      if (key === 'v') {
        event.preventDefault();
        void pasteClipboard();
        return;
      }
      if (key === 'a') {
        event.preventDefault();
        // Select-all announces itself by name, through the shared
        // announcer: the bare range the range path announces ("A1 to
        // C3, 3 rows by 3 columns") never says anything was selected,
        // and on a one-cell sheet the range path stays silent
        // entirely, so the whole-sheet announcement is explicit.
        const full = applySelection(
          { anchor: { row: 0, column: 0 }, active: { row: rowCount - 1, column: columnCount - 1 } },
          false,
          { bothHeaders: true },
        );
        announce(`Entire sheet selected. ${describeSelection(full)}.`);
        return;
      }
    }
    const bounds = { rowCount, columnCount };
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
        // Ctrl+Arrow jumps across a block of filled cells to the start
        // or end of the next or previous block; a plain arrow moves one cell.
        const isCellNonEmpty = (row: number, column: number): boolean => {
          const text = sheet.rows[row]?.[column]?.text;
          return Boolean(text && text.trim() !== '');
        };
        const next =
          event.ctrlKey || event.metaKey
            ? moveBlock(selection, direction, bounds, merged, isCellNonEmpty, extend)
            : moveActive(selection, direction, bounds, merged, extend);
        applySelection(next, extend);
        break;
      }
      case 'Home':
      case 'End': {
        event.preventDefault();
        // Plain Home/End reach the displayed row's ends; Ctrl+Home and
        // Ctrl+End reach the first/last displayed cell of the sheet.
        const control = event.ctrlKey || event.metaKey;
        const edge = control
          ? event.key === 'Home'
            ? 'first-cell'
            : 'last-cell'
          : event.key === 'Home'
            ? 'home'
            : 'end';
        applySelection(moveToEdge(selection, edge, bounds, merged, extend), extend, { bothHeaders: control });
        break;
      }
      case 'PageUp':
      case 'PageDown': {
        // Ctrl+PageUp/PageDown switch sheets (a registry command): let
        // those reach the app handler instead of moving a page here.
        if (event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        applySelection(
          movePage(selection, event.key === 'PageDown' ? 'down' : 'up', pageSize(), bounds, merged, extend),
          extend,
        );
        break;
      }
      case 'Enter': {
        // Enter moves to the first column of the next row. Enter in
        // the last row adds a row and moves down into its first cell.
        // Enter from the cell editor commits and lands in the same
        // place — see onEditorKeyDown.
        event.preventDefault();
        if (selection.active.row === rowCount - 1) {
          if (!canGrowRow) {
            announce('The sheet has reached its size limit.');
            break;
          }
          growRow();
          pendingFocusRef.current = true;
          setHeaderBaseline({ ...selection.active });
          setSelection({
            anchor: { row: rowCount, column: 0 },
            active: { row: rowCount, column: 0 },
          });
          break;
        }
        applySelection(
          {
            anchor: { row: selection.active.row + 1, column: 0 },
            active: { row: selection.active.row + 1, column: 0 },
          },
          false,
        );
        break;
      }
      case 'Delete':
      case 'Backspace': {
        // Shift+Delete is permanent delete (an app-level key): leave
        // it alone. A plain Backspace clears the focused cell's
        // value — or every value in a selected range — keeping any
        // dropdown; a plain Delete clears the value and removes the
        // dropdown itself. Ctrl+Z restores either.
        if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        clearSelection(event.key === 'Delete');
        break;
      }
      case 'F2': {
        event.preventDefault();
        beginEdit(selection.active.row, selection.active.column);
        break;
      }
      case 'Tab': {
        // Ctrl+Tab cycles tabs (a registry command): let it reach the app
        // handler instead of moving within the grid.
        if (event.ctrlKey || event.metaKey) return;
        // Tab in the last column adds a column and moves into it, in
        // any row — not just the last one — so Tab never wraps to the
        // next row's first cell. Backward Tab from the first cell
        // leaves the grid the way Tab normally does.
        const { row, column } = selection.active;
        if (!event.shiftKey && column === columnCount - 1) {
          if (!canGrowColumn) {
            event.preventDefault();
            announce('The sheet has reached its size limit.');
            return;
          }
          event.preventDefault();
          growColumn();
          pendingFocusRef.current = true;
          setHeaderBaseline({ ...selection.active });
          setSelection({
            anchor: { row, column: columnCount },
            active: { row, column: columnCount },
          });
          return;
        }
        if (event.shiftKey && row === 0 && column === 0) return;
        event.preventDefault();
        const next = tabTarget(row, column, !event.shiftKey);
        applySelection({ anchor: next, active: next }, false);
        break;
      }
      default: {
        // Typing a character starts editing with that character; an
        // arrow key from such an edit commits and leaves the cell,
        // while an F2 edit keeps the arrows for the caret. A leaked
        // screen-reader chord never starts editing: NVDA+Shift+C and
        // NVDA+Shift+R have no binding in a web page, so in focus mode
        // NVDA passes them through — but those commands include the
        // Insert (NVDA) key, while typing a capital is just
        // Shift+letter, so only a character typed while the NVDA
        // modifier is held (and reaches the page) is treated as a
        // chord. Capital letters therefore type directly, like plain
        // letters, digits, and shifted symbols. Header assignment is
        // Alt+Shift+C / Alt+Shift+R above. See
        // utils/screen-reader-keys.
        if (
          event.key.length === 1 &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          !isLeakedScreenReaderChord(event)
        ) {
          event.preventDefault();
          beginEdit(selection.active.row, selection.active.column, event.key, 'type');
        }
        break;
      }
    }
  };

  const onEditorKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!editing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      // Enter commits and moves to the first column of the next
      // row, like navigation Enter. Shift+Enter keeps its existing
      // commit-and-move-up: it does not conflict with the new Enter,
      // and removing it would take away the only keyboard path that
      // commits and moves up.
      commitEdit(event.shiftKey ? 'up' : 'next-row');
    } else if (
      (event.key === 'ArrowUp' ||
        event.key === 'ArrowDown' ||
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight') &&
      editOrigin === 'type' &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      // An edit started by typing commits on an arrow key and moves
      // focus out of the cell in that direction. An F2 (or
      // double-click) edit keeps the arrows: they move the caret
      // inside the editing area and the cell stays in edit mode.
      event.preventDefault();
      const direction =
        event.key === 'ArrowUp'
          ? 'up'
          : event.key === 'ArrowDown'
            ? 'down'
            : event.key === 'ArrowLeft'
              ? 'left'
              : 'right';
      const next = moveActive(
        { anchor: editing, active: editing },
        direction,
        { rowCount, columnCount },
        merged,
        false,
      ).active;
      commitEdit(next);
    } else if (event.key === 'Tab') {
      // Ctrl+Tab cycles tabs: let it reach the app handler.
      if (event.ctrlKey || event.metaKey) return;
      const first = editing.row === 0 && editing.column === 0;
      // At the edges Tab leaves the editor and the blur commits the edit —
      // except forward Tab from the last column, which grows a column:
      // commitEdit grows when the target is past the last column, and
      // announces the size limit when the sheet cannot grow further.
      if (event.shiftKey && first) return;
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
  };

  const onCellClick = (row: number, column: number, event: React.MouseEvent) => {
    const next = event.shiftKey
      ? { anchor: selection.anchor, active: { row, column } }
      : { anchor: { row, column }, active: { row, column } };
    // A click is a fresh arrival. Focus lands through the effect,
    // after the active cell's fresh-arrival name (concise) or
    // both-headers description (standard) is committed; the
    // mousedown default is prevented on the cell so native focus
    // cannot read the static non-active name first.
    applySelection(next, event.shiftKey, { bothHeaders: true });
    pendingFocusRef.current = true;
    gridHasFocusRef.current = true;
  };

  const addRow = () => {
    if (
      updateWorkbook((next) => {
        const rows = next.sheets[sheetIndex]?.rows;
        if (!rows) return false;
        const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
        rows.push(Array.from({ length: Math.max(width, 1) }, (): SpreadsheetCell => ({ text: '' })));
        return true;
      })
    )
      announce('Row added at the end of the sheet.');
  };

  const addColumn = () => {
    if (
      updateWorkbook((next) => {
        const targetSheet = next.sheets[sheetIndex];
        if (!targetSheet) return false;
        for (const row of targetSheet.rows) row.push({ text: '' });
        if (!targetSheet.rows.length) targetSheet.rows.push([{ text: '' }]);
        return true;
      })
    )
      announce('Column added at the end of the sheet.');
  };

  /**
   * Delete the given row, from the cell menu or the toolbar. Header
   * assignments, dropdowns, and merged ranges shift with their
   * content (a header or dropdown on the deleted row goes with it);
   * the undo step updateWorkbook records holds the data, the
   * assignments, and the selection from before the delete, so Ctrl+Z
   * restores all three and redo reapplies the delete. Selection
   * lands on the cell below, which shifts up into the deleted row's
   * place — or the cell above when the last row is deleted — and
   * from the menu focus follows it there, so its readout speaks
   * before the polite confirmation. The only row in the sheet
   * cannot be deleted, and neither can a displayed row past the
   * sheet's data (a blank sheet shows 50 by 50): both say so and
   * change nothing, instead of deleting some other row.
   */
  const deleteRowAt = (row: number, column: number, fromMenu: boolean) => {
    if (modelRowCount <= 1 || row >= modelRowCount) {
      if (fromMenu) closeCellMenu();
      announceConfirmation(
        modelRowCount === 0
          ? 'This sheet has no rows with data to delete.'
          : modelRowCount === 1
            ? 'Cannot delete the only row in the sheet.'
            : `Row ${row + 1} has no data, so it cannot be deleted.`,
      );
      return;
    }
    const wasHeader = headerContext.headerRows.includes(row);
    const deleted = updateWorkbook((next) => {
      const targetSheet = next.sheets[sheetIndex];
      if (!targetSheet || row >= targetSheet.rows.length) return false;
      targetSheet.rows.splice(row, 1);
      targetSheet.mergedCells = shiftMergedCells(targetSheet.mergedCells, 'row', row, 'delete');
      return true;
    });
    if (!deleted) return;
    shiftAssignments('row', row, 'delete');
    // The widest remaining row bounds the landing column: deleting
    // the widest row can shrink the displayed grid under the cell
    // the menu was opened from. A merged range shifted by the
    // delete can also cover the landing cell; resolve to its anchor.
    const remainingWidth = (sheet?.rows ?? [])
      .filter((_, index) => index !== row)
      .reduce((max, entry) => Math.max(max, entry.length), 0);
    const landing = resolvePosition(
      buildMergedCellMap(shiftMergedCells(sheet?.mergedCells ?? [], 'row', row, 'delete')),
      Math.min(row, modelRowCount - 2),
      Math.min(column, Math.max(0, Math.max(remainingWidth, minDisplay.columns) - 1)),
    );
    setHeaderBaseline(null);
    setSelection({ anchor: landing, active: landing });
    if (fromMenu) {
      pendingFocusRef.current = true;
      closeCellMenu(null);
    }
    announceConfirmation(`Deleted row ${row + 1}${wasHeader ? ', which was a header row' : ''}.`);
  };

  /** Delete the given column; see deleteRowAt. Selection lands right, or left at the edge. */
  const deleteColumnAt = (column: number, row: number, fromMenu: boolean) => {
    if (modelColumnCount <= 1 || column >= modelColumnCount) {
      if (fromMenu) closeCellMenu();
      announceConfirmation(
        modelColumnCount === 0
          ? 'This sheet has no columns with data to delete.'
          : modelColumnCount === 1
            ? 'Cannot delete the only column in the sheet.'
            : `Column ${columnLabel(column)} has no data, so it cannot be deleted.`,
      );
      return;
    }
    const wasHeader = headerContext.headerColumns.includes(column);
    const deleted = updateWorkbook((next) => {
      const targetSheet = next.sheets[sheetIndex];
      if (!targetSheet) return false;
      for (const entry of targetSheet.rows) entry.splice(column, 1);
      targetSheet.mergedCells = shiftMergedCells(targetSheet.mergedCells, 'column', column, 'delete');
      targetSheet.columnWidths = targetSheet.columnWidths
        .filter((entry) => entry.index !== column)
        .map((entry) => (entry.index > column ? { ...entry, index: entry.index - 1 } : entry));
      return true;
    });
    if (!deleted) return;
    shiftAssignments('column', column, 'delete');
    const landing = resolvePosition(
      buildMergedCellMap(shiftMergedCells(sheet?.mergedCells ?? [], 'column', column, 'delete')),
      Math.min(row, Math.max(modelRowCount, minDisplay.rows) - 1),
      Math.min(column, Math.max(modelColumnCount - 1, minDisplay.columns) - 1),
    );
    setHeaderBaseline(null);
    setSelection({ anchor: landing, active: landing });
    if (fromMenu) {
      pendingFocusRef.current = true;
      closeCellMenu(null);
    }
    announceConfirmation(`Deleted column ${columnLabel(column)}${wasHeader ? ', which was a header column' : ''}.`);
  };

  const deleteRow = () => deleteRowAt(selection.active.row, selection.active.column, false);
  const deleteColumn = () => deleteColumnAt(selection.active.column, selection.active.row, false);

  /**
   * Shift merged ranges for an inserted or deleted row/column. An
   * insertion inside a merged range grows it; a deletion inside one
   * shrinks it, and a range entirely on the deleted line goes away.
   */
  const shiftMergedCells = (
    mergedCells: string[],
    axis: 'row' | 'column',
    index: number,
    kind: 'insert' | 'delete',
  ): string[] => {
    const shifted: string[] = [];
    for (const range of mergedCells) {
      const [start, end] = range.split(':');
      const first = start ? parseCellReference(start) : undefined;
      const last = parseCellReference(end ?? start ?? '');
      if (!first || !last) {
        shifted.push(range);
        continue;
      }
      const startAt = axis === 'row' ? first.row : first.column;
      const endAt = axis === 'row' ? last.row : last.column;
      let nextStart = startAt;
      let nextEnd = endAt;
      if (kind === 'insert') {
        if (startAt >= index) nextStart += 1;
        if (endAt >= index) nextEnd += 1;
      } else {
        if (startAt === index && endAt === index) continue;
        if (startAt > index) nextStart -= 1;
        if (endAt >= index) nextEnd -= 1;
        if (nextEnd < nextStart) continue;
      }
      const nextFirst = axis === 'row' ? { ...first, row: nextStart } : { ...first, column: nextStart };
      const nextLast = axis === 'row' ? { ...last, row: nextEnd } : { ...last, column: nextEnd };
      shifted.push(`${cellReference(nextFirst.row, nextFirst.column)}:${cellReference(nextLast.row, nextLast.column)}`);
    }
    return shifted;
  };

  /**
   * Move the current sheet's header sets and dropdowns with their
   * cells when a row or column is inserted or deleted. A header on
   * the deleted line is removed from its set; a header past the
   * change shifts with its content. See shiftHeaderOverrides.
   */
  const shiftAssignments = (axis: 'row' | 'column', index: number, kind: 'insert' | 'delete') => {
    const next = shiftHeaderOverrides(headerOverrides, axis, index, kind);
    next.dropdowns =
      kind === 'insert'
        ? shiftDropdownsForInsert(next.dropdowns, axis, index)
        : shiftDropdownsForDelete(next.dropdowns, axis, index);
    if (!next.dropdowns) delete next.dropdowns;
    storeHeaderOverrides(next);
  };

  /**
   * Insert a blank row above the given row. Focus and selection
   * follow the original content one row down, so the user stays on
   * the cell they were looking at; the new empty row is never
   * transiently focused. Headers, dropdowns, merges, and the undo
   * stack (which records the selection) all move with the content.
   */
  const insertRowAbove = (row: number) => {
    if (!canGrowRow && rowCount >= SPREADSHEET_MAX_ROWS) {
      closeCellMenu();
      announceConfirmation('The sheet has reached its size limit.');
      return;
    }
    const inserted = updateWorkbook((next) => {
      const targetSheet = next.sheets[sheetIndex];
      if (!targetSheet) return false;
      while (targetSheet.rows.length < row) targetSheet.rows.push([]);
      const width = Math.max(
        targetSheet.rows.reduce((max, entry) => Math.max(max, entry.length), 0),
        1,
      );
      targetSheet.rows.splice(
        row,
        0,
        Array.from({ length: width }, (): SpreadsheetCell => ({ text: '' })),
      );
      targetSheet.mergedCells = shiftMergedCells(targetSheet.mergedCells, 'row', row, 'insert');
      return true;
    });
    if (!inserted) return;
    shiftAssignments('row', row, 'insert');
    setHeaderBaseline(null);
    setSelection({
      anchor: { row: row + 1, column: selection.active.column },
      active: { row: row + 1, column: selection.active.column },
    });
    pendingFocusRef.current = true;
    closeCellMenu(null);
    announceConfirmation('Inserted row above');
  };

  /** Insert a blank column to the left of the given column; see insertRowAbove. */
  const insertColumnLeft = (column: number) => {
    if (!canGrowColumn && columnCount >= SPREADSHEET_MAX_COLUMNS) {
      closeCellMenu();
      announceConfirmation('The sheet has reached its size limit.');
      return;
    }
    const inserted = updateWorkbook((next) => {
      const targetSheet = next.sheets[sheetIndex];
      if (!targetSheet) return false;
      if (!targetSheet.rows.length) targetSheet.rows.push([]);
      for (const entry of targetSheet.rows) {
        while (entry.length < column) entry.push({ text: '' });
        entry.splice(column, 0, { text: '' });
      }
      targetSheet.mergedCells = shiftMergedCells(targetSheet.mergedCells, 'column', column, 'insert');
      targetSheet.columnWidths = targetSheet.columnWidths.map((entry) =>
        entry.index >= column ? { ...entry, index: entry.index + 1 } : entry,
      );
      return true;
    });
    if (!inserted) return;
    shiftAssignments('column', column, 'insert');
    setHeaderBaseline(null);
    setSelection({
      anchor: { row: selection.active.row, column: column + 1 },
      active: { row: selection.active.row, column: column + 1 },
    });
    pendingFocusRef.current = true;
    closeCellMenu(null);
    announceConfirmation('Inserted column to the left');
  };

  const focusCell = (row: number, column: number) => {
    // A dialog or dropdown-list return is a fresh arrival. Focus
    // lands through the effect, after the fresh-arrival name or
    // description is committed, never on the static non-active one.
    setHeaderBaseline(null);
    pendingFocusRef.current = true;
    gridHasFocusRef.current = true;
    setSelection({ anchor: { row, column }, active: { row, column } });
  };

  /**
   * Create or replace one cell's dropdown, undoable, persisted in the
   * sidecar, and marking the workbook dirty so Ctrl+S writes the
   * native validation into the file. Focus returns to the cell
   * before the polite confirmation is queued, so the confirmation is
   * heard after the cell readout instead of racing it.
   */
  const saveDropdown = (row: number, column: number, definition: DropdownDefinition) => {
    const existed = dropdownAt(headerOverrides.dropdowns, row, column) !== undefined;
    pushUndoStep();
    storeHeaderOverrides({
      ...headerOverrides,
      dropdowns: withDropdown(headerOverrides.dropdowns, row, column, definition),
    });
    markDropdownChange();
    setDropdownDialog(null);
    focusCell(row, column);
    announceConfirmation(
      `${existed ? 'Dropdown updated' : 'Dropdown created'} for cell ${cellReference(row, column)} with ${definition.options.length} ${definition.options.length === 1 ? 'option' : 'options'}. Press Alt+Down Arrow to choose a value.`,
    );
  };

  const removeDropdown = (row: number, column: number) => {
    pushUndoStep();
    const dropdowns = withDropdown(headerOverrides.dropdowns, row, column, undefined);
    const next: HeaderOverrides = { ...headerOverrides };
    if (dropdowns) next.dropdowns = dropdowns;
    else delete next.dropdowns;
    storeHeaderOverrides(next);
    markDropdownChange();
    // Focus first, then the polite confirmation queues behind the
    // cell readout.
    closeCellMenu();
    announceConfirmation(`Dropdown removed from cell ${cellReference(row, column)}.`);
  };

  /** Put a chosen dropdown value in the cell, undoable like any edit. */
  const chooseDropdownValue = (row: number, column: number, value: string) => {
    setDropdownList(null);
    updateWorkbook((next) => {
      const targetSheet = next.sheets[sheetIndex];
      if (!targetSheet) return false;
      while (targetSheet.rows.length <= row) targetSheet.rows.push([]);
      const targetRow = targetSheet.rows[row];
      if (!targetRow) return false;
      while (targetRow.length <= column) targetRow.push({ text: '' });
      targetRow[column] = applyCellEdit(targetRow[column] ?? { text: '' }, value);
      return true;
    });
    focusCell(row, column);
    announceAssertive(`${value} selected for cell ${cellReference(row, column)}.`);
  };

  if (error) return <p>{error}</p>;
  if (!workbook || !sheet) return <p>Loading spreadsheet…</p>;

  const getCellText = (row: number, column: number): string => sheet.rows[row]?.[column]?.text ?? '';
  // Standard mode describes each cell's computed headers through
  // aria-describedby instead of relying on native scope association,
  // which did not speak column headers in the December 29, 2026
  // retest while this describedby path did. Concise mode renders
  // none of these spans: the changed header is in the active
  // cell's name and nothing else may speak. See conciseCellLabel.
  const headerSpans = concise
    ? []
    : headerDescriptionSpans(headerContext, rowCount, columnCount, headerCellIdPrefix, getCellText);

  return (
    <div>
      {concise ? null : (
        <>
          <span id={columnHeaderId} className="sr-only">
            Column header
          </span>
          <span id={rowHeaderId} className="sr-only">
            Row header
          </span>
          <span id={dropdownDescriptionId} className="sr-only">
            Has a dropdown. Press Alt+Down Arrow to choose a value.
          </span>
          {headerSpans.map((span) => (
            <span key={span.id} id={span.id} className="sr-only">
              {span.text}
            </span>
          ))}
        </>
      )}
      {/*
        Polite confirmations (header assignment and removal, insert,
        dropdown created/updated/removed): cleared immediately and
        set after ~450 ms with focus returned first, so the message
        queues behind the focused cell's re-announcement. The
        assertive region this replaces was cancelled by that
        utterance. See utils/use-assertive-announcer.
      */}
      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {confirmationMessage}
      </span>
      {/* The chosen dropdown value stays assertive. */}
      <span aria-live="assertive" aria-atomic="true" className="sr-only">
        {assertiveMessage}
      </span>
      <p>
        {workbook.sourceFormat === 'xls'
          ? 'This is an older .xls spreadsheet. Saving creates a new .xlsx file; the original is left unchanged.'
          : null}
        {workbook.truncated && workbook.truncationReason ? ` ${workbook.truncationReason}` : null}
      </p>
      {workbook.sheets.length > 1 ? (
        <p>
          <label>
            Sheet{' '}
            <select
              value={sheetIndex}
              onChange={(event) => {
                commitEdit('stay');
                setSheetIndex(Number(event.target.value));
              }}
            >
              {workbook.sheets.map((entry, index) => (
                <option key={entry.name + index} value={index}>
                  {entry.name}
                </option>
              ))}
            </select>
          </label>
        </p>
      ) : null}
      {showCommandButtons ? (
        <p>
          <button type="button" onClick={() => void save()} disabled={(!dirty && !editing) || saving}>
            {saving
              ? 'Saving…'
              : workbook.sourceFormat === 'xls'
                ? 'Save as .xlsx (Ctrl+S)'
                : 'Save spreadsheet (Ctrl+S)'}
          </button>{' '}
          <button type="button" onClick={addRow}>
            Add row
          </button>{' '}
          <button type="button" onClick={addColumn}>
            Add column
          </button>{' '}
          <button type="button" onClick={deleteRow} disabled={modelRowCount <= 1}>
            Delete row {selection.active.row + 1}
          </button>{' '}
          <button type="button" onClick={deleteColumn} disabled={modelColumnCount <= 1}>
            Delete column {columnLabel(selection.active.column)}
          </button>
        </p>
      ) : null}
      {dirty ? <p>Unsaved changes.</p> : null}
      <div
        className="table-scroll"
        ref={scrollRef}
        onFocusCapture={() => {
          gridHasFocusRef.current = true;
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            gridHasFocusRef.current = false;
            // Focus left the grid: the next entry is a first focus
            // and takes the fresh-arrival form, not a changed-only
            // subset measured from a cell the user left long ago.
            setHeaderBaseline(null);
          }
        }}
      >
        {/*
          In standard mode the grid states its own size and every
          cell its own position: the letter/number header row and
          column are hidden from assistive technology, and Tab grows
          columns dynamically, so a screen reader must not infer a
          cell's position from the DOM — a grown column past 50
          would otherwise be announced at the start of the sheet
          again. The indexes are spreadsheet coordinates (A1 is row
          1, column 1), matching the coordinate in each cell's
          label. Concise mode omits the counts and indexes entirely:
          the name already states the coordinate, and the indexes
          are what made NVDA append its own "column 2" after it.
          Every row is rendered (no virtualization), so nothing
          needs the indexes to know where it sits; a screen reader
          may still infer a position from the table structure,
          which markup alone cannot reliably suppress.
        */}
        <table
          role="grid"
          aria-label={`${sheet.name} — ${rowCount} ${rowCount === 1 ? 'row' : 'rows'}`}
          aria-rowcount={concise ? undefined : rowCount}
          aria-colcount={concise ? undefined : columnCount}
          onKeyDown={onGridKeyDown}
          onContextMenu={(event) => {
            // Right-click opens the cell menu for the cell under the
            // pointer. This stops here so the app's global handler does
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
          <caption>
            {sheet.name} — {rowCount} {rowCount === 1 ? 'row' : 'rows'}
          </caption>
          {/*
            The letter header row and the row-number column are visual
            only: they are hidden from assistive technology. Exposed as
            column and row headers, a screen reader announced the column
            letter and its table position after every cell — "SC ID, C1,
            C column 4" — on top of the coordinate the cell's own label
            already carries. The coordinate letters still show on
            screen, and each cell's label still says its coordinate.
          */}
          {/*
            The letter row is plain presentation cells, not headers:
            as real th columnheaders inside an aria-hidden thead they
            still competed with the sheet's own header row, and NVDA
            did not recognize the sheet's column headers underneath
            them (December 22, 2026 retest). Demoted to aria-hidden
            presentation cells, the only columnheaders in the grid are
            the sheet's own, aria-rowcount/aria-colcount count exactly
            the data grid, and every cell's aria-rowindex/aria-colindex
            is its spreadsheet coordinate.
          */}
          <thead aria-hidden="true">
            <tr role="presentation">
              <td role="presentation" aria-hidden="true" />
              {Array.from({ length: columnCount }, (_, column) => (
                <td role="presentation" aria-hidden="true" key={column}>
                  {columnLabel(column)}
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rowCount }, (_, rowIndex) => {
              // Rows and columns past the sheet's own data are empty
              // cells of the displayed grid.
              const row = sheet.rows[rowIndex];
              return (
                <tr key={rowIndex} role="row" aria-rowindex={concise ? undefined : rowIndex + 1}>
                  <td role="presentation" aria-hidden="true">
                    {rowIndex + 1}
                  </td>
                  {Array.from({ length: columnCount }, (_, columnIndex) => {
                    if (merged.covered.has(`${rowIndex}:${columnIndex}`)) return null;
                    const cell = row?.[columnIndex];
                    const span = merged.anchors.get(`${rowIndex}:${columnIndex}`);
                    const inSelection = isCellInSelection(selection, rowIndex, columnIndex);
                    const isActive = selection.active.row === rowIndex && selection.active.column === columnIndex;
                    const label = describeCell(rowIndex, columnIndex, cell, merged);
                    // Standard mode: a header cell is identified
                    // through its description, not its name — the
                    // name stays exactly "[contents], C1" and the
                    // description adds "Column header" or "Row
                    // header" after it. It is also a real
                    // columnheader or rowheader, and every cell
                    // describes the headers that head it through
                    // aria-describedby, changed-only for the active
                    // cell and both axes for every other cell, with
                    // no scope and no headers attribute so nothing
                    // double-speaks. Concise mode: every cell is a
                    // plain gridcell with no description; only the
                    // active cell's name is dynamic, folding in the
                    // changed header ("Cost, 1200, B2"), while
                    // non-active cells keep the static name for
                    // browse mode. The letter header row and
                    // row-number column stay aria-hidden above in
                    // both modes, so their letters and numbers never
                    // add a second readout.
                    const flags = headerFlagsIn(headerContext, rowIndex, columnIndex);
                    const definition = dropdownAt(headerOverrides.dropdowns, rowIndex, columnIndex);
                    const hasDropdown = definition !== undefined;
                    // An unchosen dropdown cell shows and speaks its
                    // Default Value label in place of "empty" — a
                    // display label only; the cell's real value stays
                    // empty, so copy and other programs see blank.
                    const displayText = cell?.text || (definition ? definition.defaultValue : '');
                    const displayLabel =
                      !cell?.text && definition
                        ? describeCell(rowIndex, columnIndex, { ...cell, text: definition.defaultValue }, merged)
                        : label;
                    const staticLabel = hasDropdown ? `${displayLabel}, has dropdown` : displayLabel;
                    const notes: string[] = [];
                    if (span && (span.rowSpan > 1 || span.columnSpan > 1)) {
                      notes.push(
                        span.rowSpan > 1 && span.columnSpan > 1
                          ? `merged across ${span.columnSpan} columns and ${span.rowSpan} rows`
                          : span.columnSpan > 1
                            ? `merged across ${span.columnSpan} columns`
                            : `merged across ${span.rowSpan} rows`,
                      );
                    }
                    if (cell?.formula) notes.push('formula');
                    const cellLabel =
                      concise && isActive
                        ? conciseCellLabel(headerContext, rowIndex, columnIndex, getCellText, {
                            surface: 'spreadsheet',
                            previous: headerBaseline,
                            valueText: displayText,
                            notes,
                            dropdown: hasDropdown,
                          })
                        : staticLabel;
                    const describedBy = concise
                      ? undefined
                      : [
                          flags.columnHeader ? columnHeaderId : '',
                          flags.rowHeader ? rowHeaderId : '',
                          ...headerDescriptionIdsIn(
                            headerContext,
                            rowIndex,
                            columnIndex,
                            headerCellIdPrefix,
                            isActive ? headerBaseline : null,
                          ),
                          hasDropdown ? dropdownDescriptionId : '',
                        ]
                          .filter(Boolean)
                          .join(' ') || undefined;
                    const isEditing = editing?.row === rowIndex && editing?.column === columnIndex;
                    // The editing cell renders as a td until commit,
                    // even when it is a header cell, so the editor
                    // and its caret never remount mid-edit; on commit
                    // it becomes a th again (standard mode) and focus
                    // returns to it. Concise mode has no header
                    // identity at all: plain gridcells everywhere,
                    // header cells keeping only their bold styling.
                    const identity =
                      concise || isEditing
                        ? null
                        : headerCellIdentityIn(headerContext, rowIndex, columnIndex, headerCellIdPrefix);
                    const onCellMouseDown = (event: React.MouseEvent) => {
                      // Keep native mousedown focus from reading the
                      // static non-active name before the click's
                      // fresh-arrival name commits; the click handler
                      // focuses through the effect. The editor input
                      // keeps its own mousedown for caret placement.
                      if (!(event.target as HTMLElement).closest('input')) event.preventDefault();
                    };
                    const contents = isEditing ? (
                      <input
                        ref={editorRef}
                        aria-label={cellLabel}
                        aria-describedby={describedBy}
                        value={editText}
                        onChange={(event) => setEditText(event.target.value)}
                        onKeyDown={onEditorKeyDown}
                        onBlur={() => commitEdit('stay')}
                      />
                    ) : (
                      displayText
                    );
                    const cellRef = (el: HTMLTableCellElement | null) => {
                      if (el) cellRefs.current.set(`${rowIndex}:${columnIndex}`, el);
                      else cellRefs.current.delete(`${rowIndex}:${columnIndex}`);
                    };
                    if (identity) {
                      // A native th with a header role, but no
                      // scope: header speech comes from the
                      // describedby above on every sheet. See
                      // buildHeaderContext.
                      return (
                        <th
                          key={columnIndex}
                          role={identity.role}
                          id={identity.id}
                          tabIndex={isActive ? 0 : -1}
                          aria-selected={inSelection}
                          aria-label={cellLabel}
                          aria-describedby={describedBy}
                          aria-colindex={columnIndex + 1}
                          data-row={rowIndex}
                          data-column={columnIndex}
                          className="spreadsheet-header-cell"
                          colSpan={span?.columnSpan}
                          rowSpan={span?.rowSpan}
                          ref={cellRef}
                          onMouseDown={onCellMouseDown}
                          onClick={(event) => onCellClick(rowIndex, columnIndex, event)}
                          onDoubleClick={() => beginEdit(rowIndex, columnIndex)}
                        >
                          {contents}
                        </th>
                      );
                    }
                    return (
                      <td
                        key={columnIndex}
                        role="gridcell"
                        tabIndex={isActive ? 0 : -1}
                        aria-selected={inSelection}
                        aria-label={cellLabel}
                        aria-describedby={describedBy}
                        aria-colindex={concise ? undefined : columnIndex + 1}
                        data-row={rowIndex}
                        data-column={columnIndex}
                        className={flags.columnHeader || flags.rowHeader ? 'spreadsheet-header-cell' : undefined}
                        colSpan={span?.columnSpan}
                        rowSpan={span?.rowSpan}
                        ref={cellRef}
                        onMouseDown={onCellMouseDown}
                        onClick={(event) => onCellClick(rowIndex, columnIndex, event)}
                        onDoubleClick={() => beginEdit(rowIndex, columnIndex)}
                      >
                        {contents}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {cellMenu ? (
        <div
          ref={cellMenuRef}
          role="menu"
          aria-label="Spreadsheet cell actions"
          className="global-context-menu"
          style={{ left: cellMenuPosition.x, top: cellMenuPosition.y }}
          onKeyDown={onCellMenuKeyDown}
          onBlur={(event) => {
            if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget))
              closeCellMenu();
          }}
        >
          <button type="button" role="menuitem" onClick={() => insertRowAbove(cellMenu.row)}>
            <span>Insert row above</span>
          </button>
          <button type="button" role="menuitem" onClick={() => insertColumnLeft(cellMenu.column)}>
            <span>Insert column to the left</span>
          </button>
          <button type="button" role="menuitem" onClick={() => deleteRowAt(cellMenu.row, cellMenu.column, true)}>
            <span>Delete row</span>
          </button>
          <button type="button" role="menuitem" onClick={() => deleteColumnAt(cellMenu.column, cellMenu.row, true)}>
            <span>Delete column</span>
          </button>
          {dropdownOptionsAt(headerOverrides.dropdowns, cellMenu.row, cellMenu.column) ? (
            <>
              <button
                type="button"
                role="menuitem"
                aria-keyshortcuts="Alt+ArrowDown"
                onClick={() => {
                  const { row, column } = cellMenu;
                  setCellMenu(null);
                  setDropdownDialog({ row, column });
                }}
              >
                <span>Edit dropdown</span>
              </button>
              <button type="button" role="menuitem" onClick={() => removeDropdown(cellMenu.row, cellMenu.column)}>
                <span>Remove dropdown</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const { row, column } = cellMenu;
                setCellMenu(null);
                setDropdownDialog({ row, column });
              }}
            >
              <span>Create dropdown</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            aria-keyshortcuts="Alt+Shift+C"
            onClick={() => setHeaderRow(cellMenu.row)}
          >
            <span>
              {headerContext.headerRows.includes(cellMenu.row)
                ? `Remove row ${cellMenu.row + 1} as header row`
                : `Set row ${cellMenu.row + 1} as header row`}
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            aria-keyshortcuts="Alt+Shift+R"
            onClick={() => setHeaderColumn(cellMenu.column)}
          >
            <span>
              {headerContext.headerColumns.includes(cellMenu.column)
                ? `Remove column ${columnLabel(cellMenu.column)} as header column`
                : `Set column ${columnLabel(cellMenu.column)} as header column`}
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            aria-disabled={!hasExplicitHeaders(headerOverrides)}
            onClick={() => {
              if (!hasExplicitHeaders(headerOverrides)) return;
              resetHeaders();
            }}
          >
            <span>Reset automatic headers</span>
          </button>
        </div>
      ) : null}
      {dropdownDialog ? (
        <SpreadsheetDropdownDialog
          cellReference={cellReference(dropdownDialog.row, dropdownDialog.column)}
          initialOptions={dropdownOptionsAt(headerOverrides.dropdowns, dropdownDialog.row, dropdownDialog.column) ?? []}
          initialDefaultValue={
            dropdownAt(headerOverrides.dropdowns, dropdownDialog.row, dropdownDialog.column)?.defaultValue ?? ''
          }
          onSave={(definition) => saveDropdown(dropdownDialog.row, dropdownDialog.column, definition)}
          onCancel={() => {
            const { row, column } = dropdownDialog;
            setDropdownDialog(null);
            focusCell(row, column);
          }}
        />
      ) : null}
      {dropdownList && dropdownOptionsAt(headerOverrides.dropdowns, dropdownList.row, dropdownList.column) ? (
        <SpreadsheetDropdownList
          cellReference={cellReference(dropdownList.row, dropdownList.column)}
          options={dropdownOptionsAt(headerOverrides.dropdowns, dropdownList.row, dropdownList.column) ?? []}
          currentValue={cellText(dropdownList.row, dropdownList.column)}
          initialFilter={dropdownFilterSeed}
          onSelect={(value) => chooseDropdownValue(dropdownList.row, dropdownList.column, value)}
          onCancel={() => {
            const { row, column } = dropdownList;
            setDropdownList(null);
            focusCell(row, column);
          }}
        />
      ) : null}
    </div>
  );
}
