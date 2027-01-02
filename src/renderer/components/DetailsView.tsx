import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { attachmentTypeLabel } from '../../shared/attachments';
import { isAliusPath } from '../../shared/alius';
import { isLeakedScreenReaderChord } from '../utils/screen-reader-keys';
import type { VaultEntry } from '../../shared/types';

export interface DetailsViewItem {
  name: string;
  path: string;
  kind: string;
  /** Creation marker: a note created as a task renders as Type "Task". */
  provenance?: 'created' | 'imported' | 'task' | 'unknown';
  /** Absolute path of the original file, for Alius records only. */
  aliusTarget?: string;
  /** True when an Alius record's original file cannot be found. */
  aliusBroken?: boolean;
  /** Creation time in milliseconds, from the filesystem birthtime; null or missing when unknown. */
  createdMs?: number | null;
  /** Last-updated time in milliseconds, from the filesystem mtime; null or missing when unknown. */
  modifiedMs?: number | null;
}

/**
 * A creation or last-updated timestamp as MM/DD/YYYY in local time,
 * the app's standing date format; "Unknown" when the filesystem
 * reported no such time.
 */
export function formatCreatedDate(milliseconds: number | null | undefined): string {
  if (!milliseconds) return 'Unknown';
  const date = new Date(milliseconds);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${month}/${day}/${date.getFullYear()}`;
}

type Column = 'name' | 'kind' | 'path' | 'created' | 'updated';
type Sort = { column: Column; direction: 'ascending' | 'descending' };

export interface DetailsViewProps<T extends DetailsViewItem = VaultEntry> {
  label: string;
  items: readonly T[];
  selectedPath: string | null;
  onSelect: (entry: T) => void;
  onOpen: (entry: T) => void;
  onRename?: (entry: T) => void;
  onDelete?: (entry: T) => void;
  /** Shift+Delete handler; without it, Shift+Delete falls back to onDelete. */
  onDeletePermanent?: (entry: T) => void;
  /** Library entry clipboard: Ctrl+X cuts, Ctrl+C copies, Ctrl+V pastes. */
  onCut?: (entry: T) => void;
  onCopy?: (entry: T) => void;
  /** Paste target is the focused item when there is one; without a focused row the paste goes to the view's current notebook.
   * When no paste handler is passed, Ctrl+V falls through to the
   * app-level key handler, which reads the system clipboard in the
   * main process — a file copied in the file manager then pastes into
   * the library instead of being swallowed by the grid. The native
   * paste event alone cannot be relied on: a real keypress from grid
   * focus never delivers it (1.9.34 retest). */
  onPaste?: (entry: T | undefined) => void;
  /**
   * Override the Type label for an item; return undefined to use the
   * default. The Notes and Files grid shows a notebook nested inside
   * the displayed notebook as "Sub-section".
   */
  typeLabelOverride?: (item: T) => string | undefined;
  /**
   * Suffix spoken after the item's name in the Name cell and shown as
   * the cell's tooltip (for example ", favorite, Alt+1"); return
   * undefined for no suffix. The visible name, sorting, and type-ahead
   * never include it.
   */
  itemNameSuffix?: (item: T) => string | undefined;
  /**
   * Close the sub-section the grid is showing, for Alt+LeftArrow in the
   * Notes and Files grid. Return true when a sub-section was closed;
   * returning false lets the key reach the global Back in history
   * command instead. Without this handler Alt+LeftArrow keeps its
   * grid meaning (previous column), as in the Notebooks grid.
   */
  onCloseSubSection?: () => boolean;
  onContextMenu?: (entry: T, invoker: HTMLElement, pointer?: { x: number; y: number }) => void;
  emptyMessage?: string;
  /** Columns to display; defaults to Name and Type, the notebooks and notes grids. */
  columns?: readonly Column[];
}

const DEFAULT_COLUMNS: readonly Column[] = ['name', 'kind'];
const CONTEXTS = {
  notebook: 'tree-folder',
  note: 'tree-note',
  attachment: 'attachment',
  link: 'link',
  // A captured webpage is a file, so its rows get the file menu: open,
  // open in an external app, reveal, delete, protect, and properties.
  webpage: 'attachment',
} as const;

const cellKey = (path: string, column: Column) => `${path}\0${column}`;

/** A note created as a task (dialog or Quick Task) shows Type "Task". Any
 * other note — including one that merely contains a checkbox task line —
 * shows its kind. A captured webpage file shows Type "Webpage". An
 * attachment shows its real file type ("PDF", "Word document") instead of
 * the generic "Attachment". An Alius record shows Type "Alius", with
 * "(broken)" when its original cannot be found. A typeLabelOverride, when
 * it names a label, wins over all of these. */
const typeLabel = <T extends DetailsViewItem>(
  item: T,
  override?: (item: T) => string | undefined,
) =>
  override?.(item) ??
  (item.kind === 'note' && item.provenance === 'task'
    ? 'Task'
    : item.kind === 'webpage'
      ? 'Webpage'
      : isAliusPath(item.path)
      ? item.aliusBroken
        ? 'Alius (broken)'
        : 'Alius'
      : item.kind === 'attachment'
        ? attachmentTypeLabel(item.path)
        : item.kind);

export default function DetailsView<T extends DetailsViewItem>({
  label,
  items,
  selectedPath,
  onSelect,
  onOpen,
  onRename,
  onDelete,
  onDeletePermanent,
  onCut,
  onCopy,
  onPaste,
  typeLabelOverride,
  itemNameSuffix,
  onCloseSubSection,
  onContextMenu,
  emptyMessage = 'No items to display.',
  columns = DEFAULT_COLUMNS,
}: DetailsViewProps<T>) {
  const [sort, setSort] = useState<Sort>({ column: 'name', direction: 'ascending' });
  const [focusedPath, setFocusedPath] = useState<string | null>(items[0]?.path ?? null);
  const [focusedColumn, setFocusedColumn] = useState<Column>('name');
  const cells = useRef(new Map<string, HTMLDivElement>());
  const headers = useRef(new Map<Column, HTMLDivElement>());
  const grid = useRef<HTMLDivElement>(null);
  const gridHadFocus = useRef(false);
  const previousIndex = useRef(0);
  // Paths of the items from the previous render, so the focus fallback
  // below can tell a wholesale list swap from a removal.
  const previousPathsRef = useRef<ReadonlySet<string> | null>(null);

  const sortedItems = useMemo(() => {
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const value = (item: T, column: Column) =>
      column === 'name'
        ? item.name
        : column === 'path'
          ? item.path
          : column === 'created'
            ? formatCreatedDate(item.createdMs)
            : column === 'updated'
              ? formatCreatedDate(item.modifiedMs)
              : typeLabel(item, typeLabelOverride);
    return [...items].sort((left, right) => {
      if (sort.column === 'created' || sort.column === 'updated') {
        // Dates sort by time, not by their MM/DD/YYYY text: a missing
        // date sorts last ascending, first descending, like any other
        // value reversed by a second click on the header. Date
        // Created and Last Updated offer the same sorting options.
        const dateMs = (item: T) => (sort.column === 'created' ? item.createdMs : item.modifiedMs);
        const first = dateMs(left) ?? Number.POSITIVE_INFINITY;
        const second = dateMs(right) ?? Number.POSITIVE_INFINITY;
        return (first - second) * (sort.direction === 'ascending' ? 1 : -1) || left.path.localeCompare(right.path);
      }
      const first = value(left, sort.column);
      const second = value(right, sort.column);
      return (
        collator.compare(first, second) * (sort.direction === 'ascending' ? 1 : -1) ||
        left.path.localeCompare(right.path)
      );
    });
  }, [items, sort, typeLabelOverride]);

  const foundIndex = focusedPath ? sortedItems.findIndex((item) => item.path === focusedPath) : -1;
  // When the focused row is gone, where focus lands depends on what
  // changed. A removal (delete, rename) keeps most items, so clamping
  // the old row index keeps focus near where it was. A wholesale swap
  // — opening a sub-section replaces the whole list with its children,
  // and switching notebooks or libraries does the same — shares no
  // items with the old list, and the old row index means nothing in
  // the new list: clamping it lands on the last row, so land on the
  // first row instead.
  const listReplaced =
    previousPathsRef.current !== null &&
    sortedItems.length > 0 &&
    !sortedItems.some((item) => previousPathsRef.current?.has(item.path));
  const fallbackIndex = listReplaced ? 0 : Math.min(previousIndex.current, sortedItems.length - 1);
  const activeIndex = focusedPath === null ? -1 : foundIndex >= 0 ? foundIndex : fallbackIndex;
  const activeItem = activeIndex >= 0 ? sortedItems[activeIndex] : undefined;
  const activePath = activeItem?.path ?? null;

  useEffect(() => {
    if (activePath !== focusedPath) {
      setFocusedPath(activePath);
      if (gridHadFocus.current && activePath) {
        cells.current.get(cellKey(activePath, focusedColumn))?.focus();
      }
    }
    if (activeIndex >= 0) previousIndex.current = activeIndex;
  }, [activeIndex, activePath, focusedColumn, focusedPath]);

  // Remember this render's item paths after the reconciliation above
  // has read the previous render's set, so the next render can tell a
  // list swap from a removal. Declared after that effect on purpose:
  // effects run in declaration order.
  useEffect(() => {
    previousPathsRef.current = new Set(sortedItems.map((item) => item.path));
  });

  useEffect(() => {
    const updateFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !grid.current?.contains(event.target)) {
        gridHadFocus.current = false;
      }
    };
    document.addEventListener('focusin', updateFocus);
    return () => document.removeEventListener('focusin', updateFocus);
  }, []);

  const focusCell = (index: number, column: Column) => {
    const item = sortedItems[index];
    if (!item) return;
    previousIndex.current = index;
    setFocusedPath(item.path);
    setFocusedColumn(column);
    cells.current.get(cellKey(item.path, column))?.focus();
  };

  const focusHeader = (column: Column) => {
    setFocusedPath(null);
    setFocusedColumn(column);
    headers.current.get(column)?.focus();
  };

  const select = (item: T) => {
    setFocusedPath(item.path);
    onSelect(item);
  };

  const openContextMenu = (item: T, invoker: HTMLElement, pointer?: { x: number; y: number }) => {
    if (!onContextMenu) return;
    select(item);
    onContextMenu(item, invoker, pointer);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>, item: T, index: number) => {
    // Alt+LeftArrow closes the sub-section the grid is showing, when this
    // grid has a closer (the Notes and Files grid). A close that reports
    // false — a top-level notebook has no parent to close into — leaves
    // the key un-prevented, so it reaches the global Back in history
    // command. Without a closer, Alt+LeftArrow keeps its plain grid
    // meaning below (previous column).
    if (event.altKey && event.key === 'ArrowLeft' && onCloseSubSection) {
      if (onCloseSubSection()) event.preventDefault();
      return;
    }
    const columnIndex = columns.indexOf(focusedColumn);
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusCell(Math.min(index + 1, sortedItems.length - 1), focusedColumn);
        return;
      case 'ArrowUp':
        event.preventDefault();
        if (index === 0) focusHeader(focusedColumn);
        else focusCell(index - 1, focusedColumn);
        return;
      case 'ArrowRight':
        event.preventDefault();
        focusCell(index, columns[Math.min(columnIndex + 1, columns.length - 1)] ?? focusedColumn);
        return;
      case 'ArrowLeft':
        event.preventDefault();
        focusCell(index, columns[Math.max(columnIndex - 1, 0)] ?? focusedColumn);
        return;
      case 'Home':
      case 'End':
        event.preventDefault();
        focusCell(
          event.key === 'Home' ? 0 : sortedItems.length - 1,
          focusedColumn,
        );
        return;
      case 'Enter':
        event.preventDefault();
        onOpen(item);
        return;
      case 'F2':
        if (onRename) {
          event.preventDefault();
          onRename(item);
        }
        return;
      case 'Delete':
        event.preventDefault();
        // Shift+Delete is permanent delete, mirroring the operating system
        // convention; without a permanent handler it falls back to trash.
        // preventDefault also keeps the app-wide Shift+Delete handler from
        // firing a second delete for the same keypress.
        if (event.shiftKey && onDeletePermanent) onDeletePermanent(item);
        else if (onDelete) onDelete(item);
        return;
      case ' ':
        event.preventDefault();
        select(item);
        return;
      case 'ContextMenu':
      case 'F10':
        if (event.key === 'F10' && !event.shiftKey) return;
        if (onContextMenu) {
          event.preventDefault();
          event.stopPropagation();
          openContextMenu(item, event.currentTarget);
        }
        return;
      default: {
        // Type-ahead: a single printable character jumps to the next item
        // whose name starts with it, searching in sorted order from the
        // row after the focused one and wrapping around, so repeated
        // presses cycle through every match. Mirrors VaultTree. A leaked
        // screen-reader chord never jumps: NVDA+Shift+C and NVDA+Shift+R
        // have no binding in a web page, so in focus mode NVDA passes
        // them through — but only a character typed while the NVDA
        // modifier (Insert or CapsLock) is held counts as a chord; a
        // shifted letter on its own is typing, and it jumps like a
        // plain letter. See utils/screen-reader-keys.
        if (
          event.key.length === 1 &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.metaKey &&
          !isLeakedScreenReaderChord(event)
        ) {
          event.preventDefault();
          const query = event.key.toLocaleLowerCase();
          const candidate = [...sortedItems.slice(index + 1), ...sortedItems.slice(0, index + 1)].find(
            (entry) => entry.name.toLocaleLowerCase().startsWith(query),
          );
          if (candidate) focusCell(sortedItems.indexOf(candidate), focusedColumn);
        }
        return;
      }
    }
  };

  const handleHeaderKeyDown = (event: KeyboardEvent<HTMLDivElement>, column: Column) => {
    // Alt+LeftArrow on a column header closes the sub-section too, like
    // on a body cell; a refused close still falls through to Back in
    // history rather than moving to the previous header.
    if (event.altKey && event.key === 'ArrowLeft' && onCloseSubSection) {
      if (onCloseSubSection()) event.preventDefault();
      return;
    }
    const columnIndex = columns.indexOf(column);
    switch (event.key) {
      case 'ArrowLeft':
        event.preventDefault();
        focusHeader(columns[Math.max(columnIndex - 1, 0)] ?? column);
        break;
      case 'ArrowRight':
        event.preventDefault();
        focusHeader(columns[Math.min(columnIndex + 1, columns.length - 1)] ?? column);
        break;
      case 'ArrowDown':
        if (sortedItems.length) {
          event.preventDefault();
          focusCell(0, column);
        }
        break;
      case 'Home':
      case 'End':
        event.preventDefault();
        focusHeader(columns[event.key === 'Home' ? 0 : columns.length - 1] ?? column);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        toggleSort(column);
        break;
      default:
    }
  };

  const toggleSort = (column: Column) => {
    setSort((current) => ({
      column,
      direction: current.column === column && current.direction === 'ascending' ? 'descending' : 'ascending',
    }));
  };

  const handleGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Library entry clipboard, handled here at the grid level so it works
    // from a body cell, a header, or an empty grid — mirroring VaultTree,
    // which owns Ctrl+X, Ctrl+C, and Ctrl+V for the Organize Library
    // dialog tree. Cell handlers run first and preventDefault the keys
    // they own, so a key already handled never reaches this handler. A
    // cut or copy needs a focused row; a paste without one goes to the
    // view's current notebook, so an empty notebook can still receive a
    // pasted item.
    if (event.defaultPrevented) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const key = event.key.toLowerCase();
      // The focused cell names its item; a header or the empty-grid cell
      // names none, so a paste from there goes to the view's current
      // notebook. Reading the item off the event target keeps the cut
      // on the row the user is actually on, rather than on whichever
      // row the focus state last recorded.
      const target = event.target instanceof HTMLElement ? event.target.closest('[data-path]') : null;
      const path = target instanceof HTMLElement ? target.dataset.path : undefined;
      const item = path ? sortedItems.find((entry) => entry.path === path) : undefined;
      if (key === 'x' && onCut && item) {
        event.preventDefault();
        onCut(item);
        return;
      }
      if (key === 'c' && onCopy && item) {
        event.preventDefault();
        onCopy(item);
        return;
      }
      if (key === 'v' && onPaste) {
        event.preventDefault();
        onPaste(item);
      }
    }
  };

  return (
    <div
      ref={grid}
      className={
        columns.length >= 4
          ? 'details-view details-view--four-columns'
          : columns.length === 3
            ? 'details-view details-view--three-columns'
            : 'details-view'
      }
      role="grid"
      aria-label={label}
      aria-rowcount={sortedItems.length + 1}
      aria-colcount={columns.length}
      aria-multiselectable="false"
      onKeyDown={handleGridKeyDown}
    >
      <div role="row" aria-rowindex={1}>
        {columns.map((column) => (
          <div
            key={column}
            ref={(element) => {
              if (element) headers.current.set(column, element);
              else headers.current.delete(column);
            }}
            role="columnheader"
            aria-colindex={columns.indexOf(column) + 1}
            aria-sort={sort.column === column ? sort.direction : 'none'}
            tabIndex={focusedPath === null && focusedColumn === column ? 0 : -1}
            onFocus={() => {
              gridHadFocus.current = true;
              setFocusedPath(null);
              setFocusedColumn(column);
            }}
            onKeyDown={(event) => handleHeaderKeyDown(event, column)}
          >
            <button type="button" tabIndex={-1} onClick={() => toggleSort(column)}>
              {column === 'name'
                ? 'Name'
                : column === 'path'
                  ? 'Path'
                  : column === 'created'
                    ? 'Date Created'
                    : column === 'updated'
                      ? 'Last Updated'
                      : 'Type'}
            </button>
          </div>
        ))}
      </div>
      {sortedItems.length ? (
        sortedItems.map((item, index) => (
          <div
            key={item.path}
            role="row"
            aria-rowindex={index + 2}
            aria-selected={selectedPath === item.path}
            onContextMenu={(event) => {
              if (!onContextMenu) return;
              event.preventDefault();
              event.stopPropagation();
              const target = event.target instanceof HTMLElement ? event.target : event.currentTarget;
              openContextMenu(item, target, { x: event.clientX, y: event.clientY });
            }}
          >
            {columns.map((column, columnIndex) => (
              <div
                key={column}
                ref={(element) => {
                  const key = cellKey(item.path, column);
                  if (element) cells.current.set(key, element);
                  else cells.current.delete(key);
                }}
                role="gridcell"
                aria-colindex={columnIndex + 1}
                aria-label={
                  column === 'name' && itemNameSuffix?.(item)
                    ? `${item.name}${itemNameSuffix(item)}`
                    : undefined
                }
                title={
                  column === 'name' && itemNameSuffix?.(item)
                    ? `${item.name}${itemNameSuffix(item)}`
                    : undefined
                }
                data-context={CONTEXTS[item.kind as keyof typeof CONTEXTS]}
                data-path={item.path}
                tabIndex={activePath === item.path && focusedColumn === column ? 0 : -1}
                onFocus={() => {
                  gridHadFocus.current = true;
                  previousIndex.current = index;
                  setFocusedPath(item.path);
                  setFocusedColumn(column);
                  select(item);
                }}
                onClick={(event) => {
                  previousIndex.current = index;
                  setFocusedPath(item.path);
                  setFocusedColumn(column);
                  if (event.currentTarget === document.activeElement) select(item);
                  else event.currentTarget.focus();
                }}
                onDoubleClick={() => onOpen(item)}
                onKeyDown={(event) => handleKeyDown(event, item, index)}
              >
                {column === 'name' ? (
                  <>
                    {item.name}
                    {itemNameSuffix?.(item) ? (
                      <span className="sr-only">{itemNameSuffix(item)}</span>
                    ) : null}
                  </>
                ) : column === 'path'
                    ? item.path
                    : column === 'created'
                      ? formatCreatedDate(item.createdMs)
                      : column === 'updated'
                        ? formatCreatedDate(item.modifiedMs)
                        : typeLabel(item, typeLabelOverride)}
              </div>
            ))}
          </div>
        ))
      ) : (
        <div role="row" aria-rowindex={2}>
          <div role="gridcell" aria-colspan={columns.length} tabIndex={-1}>
            {emptyMessage}
          </div>
        </div>
      )}
    </div>
  );
}
