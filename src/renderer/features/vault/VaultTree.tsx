// Accessible filesystem tree for vault notebooks, Markdown notes, and attachments.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { isLeakedScreenReaderChord } from '../../utils/screen-reader-keys';
import type { VaultEntry } from '../../../shared/types';

interface VaultTreeProps {
  entries: VaultEntry[];
  selectedPath: string | null;
  onSelect: (entry: VaultEntry) => void;
  onOpen: (entry: VaultEntry) => void;
  onRename: (path: string, name?: string) => void;
  onDelete: (path: string) => void;
  /** Shift+Delete handler; without it, Shift+Delete falls back to onDelete. */
  onDeletePermanent?: (path: string) => void;
  /** Organize dialog moves: into the previous / next notebook in tree order. */
  onMovePrevious?: (entry: VaultEntry) => void;
  onMoveNext?: (entry: VaultEntry) => void;
  /** Organize dialog move: out one level, toward the library root. */
  onMoveOut?: (entry: VaultEntry) => void;
  /** Organize dialog node clipboard. */
  onCut?: (entry: VaultEntry) => void;
  onCopy?: (entry: VaultEntry) => void;
  onPaste?: (entry: VaultEntry) => void;
}

interface VisibleEntry {
  entry: VaultEntry;
  level: number;
}

function visibleEntries(entries: VaultEntry[], expanded: Set<string>, level = 1, result: VisibleEntry[] = []) {
  entries.forEach((entry) => {
    result.push({ entry, level });
    if (entry.children?.length && expanded.has(entry.path)) {
      visibleEntries(entry.children, expanded, level + 1, result);
    }
  });
  return result;
}

/** Provides treeview focus, expansion, selection, and the core APG keyboard model. */
export default function VaultTree({
  entries,
  selectedPath,
  onSelect,
  onOpen,
  onRename,
  onDelete,
  onDeletePermanent,
  onMovePrevious,
  onMoveNext,
  onMoveOut,
  onCut,
  onCopy,
  onPaste,
}: VaultTreeProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const itemRefs = useMemo(() => new Map<string, HTMLDivElement>(), []);
  const tree = useRef<HTMLDivElement>(null);
  const treeHadFocus = useRef(false);
  const visible = visibleEntries(entries, expanded);
  const activePath = visible.some(({ entry }) => entry.path === focusedPath)
    ? focusedPath
    : (visible[0]?.entry.path ?? null);

  useEffect(() => {
    if (activePath && treeHadFocus.current) itemRefs.get(activePath)?.focus();
  }, [activePath, itemRefs]);

  useEffect(() => {
    const updateFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !tree.current?.contains(event.target)) {
        treeHadFocus.current = false;
      }
    };
    document.addEventListener('focusin', updateFocus);
    return () => document.removeEventListener('focusin', updateFocus);
  }, []);

  const focus = (path: string) => {
    setFocusedPath(path);
    itemRefs.get(path)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, entry: VaultEntry) => {
    const index = visible.findIndex(({ entry: item }) => item.path === entry.path);
    const isExpanded = expanded.has(entry.path);
    const parentIndex = entry.path.includes('/')
      ? visible.findIndex(({ entry: item }) => item.path === entry.path.slice(0, entry.path.lastIndexOf('/')))
      : -1;
    // Organize dialog moves and node clipboard. These modifier keys are
    // tree-context only: they never fire while editing text, because this
    // handler runs only for treeitem focus.
    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      if (event.key === 'ArrowUp' && !event.shiftKey && onMovePrevious) {
        event.preventDefault();
        onMovePrevious(entry);
        return;
      }
      if (event.key === 'ArrowDown' && !event.shiftKey && onMoveNext) {
        event.preventDefault();
        onMoveNext(entry);
        return;
      }
      if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && event.shiftKey && onMoveOut) {
        event.preventDefault();
        onMoveOut(entry);
        return;
      }
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const key = event.key.toLowerCase();
      if (key === 'x' && onCut) {
        event.preventDefault();
        onCut(entry);
        return;
      }
      if (key === 'c' && onCopy) {
        event.preventDefault();
        onCopy(entry);
        return;
      }
      if (key === 'v' && onPaste) {
        event.preventDefault();
        onPaste(entry);
        return;
      }
    }
    let target: string | undefined;
    switch (event.key) {
      case 'ArrowDown':
        target = visible[Math.min(index + 1, visible.length - 1)]?.entry.path;
        break;
      case 'ArrowUp':
        target = visible[Math.max(index - 1, 0)]?.entry.path;
        break;
      case 'Home':
        target = visible[0]?.entry.path;
        break;
      case 'End':
        target = visible.at(-1)?.entry.path;
        break;
      case 'ArrowRight':
        if (entry.children?.length && !isExpanded) {
          setExpanded((current) => new Set(current).add(entry.path));
        } else if (isExpanded) {
          target = visible[index + 1]?.entry.path;
        }
        break;
      case 'ArrowLeft':
        if (entry.children?.length && isExpanded) {
          setExpanded((current) => {
            const next = new Set(current);
            next.delete(entry.path);
            return next;
          });
        } else if (parentIndex >= 0) {
          target = visible[parentIndex].entry.path;
        }
        break;
      case 'Enter':
        onOpen(entry);
        break;
      case 'F2': {
        onRename(entry.path);
        break;
      }
      case 'Delete':
        event.preventDefault();
        // Shift+Delete is permanent delete. preventDefault also keeps the
        // app-wide Shift+Delete handler from firing a second delete for
        // the same keypress.
        if (event.shiftKey && onDeletePermanent) onDeletePermanent(entry.path);
        else onDelete(entry.path);
        break;
      case '*':
        setExpanded((current) => {
          const next = new Set(current);
          const parent = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : '';
          const siblings = parent
            ? (visible.find(({ entry: item }) => item.path === parent)?.entry.children ?? [])
            : entries;
          siblings.forEach((sibling) => {
            if (sibling.children?.length) next.add(sibling.path);
          });
          return next;
        });
        break;
      default:
        // Type-ahead mirrors DetailsView. A leaked screen-reader chord
        // never jumps: NVDA+Shift+C and NVDA+Shift+R have no binding in
        // a web page, so in focus mode NVDA passes them through — but
        // only a character typed while the NVDA modifier (Insert or
        // CapsLock) is held counts as a chord; a shifted letter on its
        // own is typing, and it jumps like a plain letter.
        // See utils/screen-reader-keys.
        if (
          event.key.length === 1 &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.metaKey &&
          !isLeakedScreenReaderChord(event)
        ) {
          const query = event.key.toLocaleLowerCase();
          const candidate = [...visible.slice(index + 1), ...visible.slice(0, index + 1)].find(({ entry: item }) =>
            item.name.toLocaleLowerCase().startsWith(query),
          );
          target = candidate?.entry.path;
        } else {
          return;
        }
    }
    event.preventDefault();
    if (target) focus(target);
  };

  const render = (items: VaultEntry[], level = 1): ReactNode[] =>
    items.map((entry, index) => {
      const isExpanded = expanded.has(entry.path);
      return (
        <div key={entry.path}>
          <div
            ref={(element) => {
              if (element) itemRefs.set(entry.path, element);
              else itemRefs.delete(entry.path);
            }}
            role="treeitem"
            data-context={
              entry.kind === 'notebook' ? 'tree-folder' : entry.kind === 'note' ? 'tree-note' : 'attachment'
            }
            data-path={entry.path}
            aria-expanded={entry.children?.length ? isExpanded : undefined}
            aria-level={level}
            aria-setsize={items.length}
            aria-posinset={index + 1}
            aria-selected={selectedPath === entry.path}
            tabIndex={activePath === entry.path ? 0 : -1}
            onFocus={() => {
              treeHadFocus.current = true;
              setFocusedPath(entry.path);
              onSelect(entry);
            }}
            onClick={() => {
              setFocusedPath(entry.path);
              onSelect(entry);
              if (entry.children?.length) {
                setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(entry.path)) next.delete(entry.path);
                  else next.add(entry.path);
                  return next;
                });
              } else onOpen(entry);
            }}
            onKeyDown={(event) => onKeyDown(event, entry)}
          >
            {entry.children?.length ? (isExpanded ? '▾ ' : '▸ ') : '　'}
            {entry.name}
            <span className="sr-only">
              , {entry.kind}
              {entry.protected ? ', protected' : ''}
            </span>
          </div>
          {entry.children?.length && isExpanded ? <div role="group">{render(entry.children, level + 1)}</div> : null}
        </div>
      );
    });

  return (
    <>
      <div ref={tree} role="tree" aria-label="Library files">
        {render(entries)}
        {!entries.length ? <p>No files yet. Create a notebook or note to get started.</p> : null}
      </div>
    </>
  );
}
