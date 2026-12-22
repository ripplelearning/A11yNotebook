import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import {
  parseFrontMatter,
  serializeFrontMatter,
  suggestKeys,
  suggestTags,
  suggestValues,
  type FrontMatterDocument,
  type FrontMatterEntry,
  type ScalarType,
} from '../../shared/front-matter';
import { extractHashtags } from '../../shared/tags';

/**
 * How long an announcement waits before its text lands in the live
 * region. Adding or removing a tag also moves focus (to the New tag
 * field, the next tag, and so on), and NVDA speaks that focus change
 * first: an announcement set in the same tick was spoken over by the
 * focus announcement and never heard (1.9.40 retest). Clearing the
 * region at once and setting the text after this delay lets the
 * focus announcement finish, then the polite region follows it.
 * Assertive would only invert the problem, interrupting the focus
 * announcement instead.
 */
const ANNOUNCE_DELAY_MS = 400;

interface NoteMetadataDialogProps {
  noteTitle: string;
  /** Front-matter source; required unless initialEntries is set. */
  content?: string;
  /**
   * Rows to edit instead of front matter, for files that cannot carry
   * it (captured web pages, HTML notes, attachments): the record is
   * applied through onApplyRecord instead of rewritten into content.
   */
  initialEntries?: FrontMatterEntry[];
  /**
   * Tags the file itself carries — hashtags in a captured page's
   * text, put there by the original author. The dialog cannot rewrite
   * them out of the file, so removing one records it in
   * removedFileTags instead, and the index hides it.
   */
  fileTags?: string[];
  /** File tags already removed in an earlier edit. */
  removedFileTags?: string[];
  /** Overrides the default `Note metadata — ${noteTitle}` title. */
  title?: string;
  libraryTags: string[];
  /** Library field names with their values; suggestions are hidden when absent. */
  libraryFields?: Record<string, string[]>;
  /** Note apply: the rewritten content, plus the body hashtags the
   * user removed, to store beside the note (its text is not edited). */
  onApply?: (content: string, removedTags?: string[]) => void;
  onApplyRecord?: (entries: FrontMatterEntry[], removedTags?: string[]) => void;
  onClose: () => void;
}

interface Row {
  key: string;
  kind: 'scalar' | 'list';
  /** Scalar value when kind is 'scalar'. */
  text: string;
  /** List items when kind is 'list': each item has its own field. */
  items: string[];
  raw?: string;
  scalarType?: ScalarType;
}

function toRows(entries: FrontMatterEntry[]): Row[] {
  return entries.map((entry) => {
    if (entry.kind === 'list') {
      return { key: entry.key, kind: 'list' as const, text: '', items: [...entry.items] };
    }
    // Tags written as one comma-separated scalar (`tags: a, b`) are
    // still tags: expose them as a list so each tag can be edited and
    // removed on its own, exactly like a bracketed or block list.
    if (entry.key.toLowerCase() === 'tags') {
      return {
        key: entry.key,
        kind: 'list' as const,
        text: '',
        items: entry.value
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item.length > 0),
      };
    }
    return { key: entry.key, kind: 'scalar' as const, text: entry.value, items: [], raw: entry.raw, scalarType: entry.scalarType };
  });
}

function toEntries(rows: Row[]): FrontMatterEntry[] {
  return rows.map((row) =>
    row.kind === 'list'
      ? {
          key: row.key,
          kind: 'list' as const,
          value: '',
          items: row.items.map((item) => item.trim()).filter((item) => item.length > 0),
        }
      : {
          key: row.key,
          kind: 'scalar' as const,
          value: row.text,
          items: [],
          raw: row.raw,
          scalarType: row.scalarType,
        },
  );
}

/**
 * Structured editor for a note's YAML front matter. Only the bounded
 * subset from shared/front-matter is editable; richer blocks are shown
 * read-only with the reason rather than risk mangling them. Scalars keep
 * their YAML type (numbers, booleans, and null stay unquoted), and field
 * names and values suggest from what the library already uses.
 *
 * A list row — tags, or any list-valued field — shows one field per
 * item, each with its own remove button, instead of one comma-separated
 * string: editing or removing a single tag must not need caret surgery
 * inside a joined list. Removals and additions are announced in a live
 * region (delayed, so the announcement follows the focus move instead
 * of being spoken over by it), and focus moves to the next field so a
 * screen reader user is never stranded when the control they used
 * disappears.
 *
 * Tags the file itself carries (hashtags in a captured page's text)
 * are shown in their own group with the same remove treatment: the
 * dialog cannot rewrite them out of the file, so a removal is
 * recorded and the search index hides the tag instead.
 */
export default function NoteMetadataDialog({
  noteTitle,
  content,
  initialEntries,
  fileTags: fileTagsProp,
  removedFileTags = [],
  title,
  libraryTags,
  libraryFields = {},
  onApply,
  onApplyRecord,
  onClose,
}: NoteMetadataDialogProps) {
  const titleId = useId();
  const groupLabelIdBase = useId();
  // A sidecar record has no front-matter block to parse or to fail
  // parsing: its rows are the record, always editable.
  const document = useMemo(
    (): FrontMatterDocument =>
      initialEntries
        ? { supported: true, entries: initialEntries, body: '', hadFrontMatter: false }
        : parseFrontMatter(content ?? ''),
    [content, initialEntries],
  );
  // A note's own tags are the hashtags in its body: they show beside
  // the front-matter tags and hide the same way a captured page's
  // author tags do, without editing the note text. Files without
  // front matter get theirs from the index through the prop.
  const fileTags = fileTagsProp ?? (initialEntries ? [] : extractHashtags(document.body));
  const [rows, setRows] = useState<Row[]>(() => toRows(document.entries));
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [error, setError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  // File tags the user removed, lowercased: the record the index
  // hides them from. Starts from the earlier removals, if any.
  const [removedFileTagsState, setRemovedFileTagsState] = useState<string[]>(() => [
    ...new Set(removedFileTags.map((tag) => tag.toLocaleLowerCase())),
  ]);
  // New-item text per list row, keyed by row index.
  const [newItemTexts, setNewItemTexts] = useState<Record<number, string>>({});
  const inputRefs = useRef(new Map<string, HTMLInputElement>());
  const fileTagButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const newKeyInputRef = useRef<HTMLInputElement>(null);
  const applyButtonRef = useRef<HTMLButtonElement>(null);
  const announceTimerRef = useRef<number | undefined>(undefined);

  /**
   * Announce in the dialog's polite live region, delayed so the
   * announcement follows — instead of being spoken over by — the
   * focus move from the same action. The region clears immediately
   * (so a repeated message still announces) and the text lands after
   * ANNOUNCE_DELAY_MS. A newer announcement replaces a pending one:
   * removing several tags in quick succession speaks only the last.
   */
  const announce = useCallback((message: string) => {
    window.clearTimeout(announceTimerRef.current);
    setAnnouncement('');
    announceTimerRef.current = window.setTimeout(() => setAnnouncement(message), ANNOUNCE_DELAY_MS);
  }, []);

  // A pending announcement must not fire after the dialog closes.
  useEffect(() => () => window.clearTimeout(announceTimerRef.current), []);

  const focusInput = (key: string) => {
    // State updates land after this event handler returns, so focus
    // after a tick: the replacement field exists by then.
    window.setTimeout(() => inputRefs.current.get(key)?.focus(), 0);
  };

  const tagsRowIndex = rows.findIndex((row) => row.key.toLowerCase() === 'tags');
  const tagsRow = tagsRowIndex === -1 ? undefined : rows[tagsRowIndex];
  const currentTags = tagsRow && tagsRow.kind === 'list' ? tagsRow.items : [];
  // File tags still showing: the file's own tags minus the removed
  // ones, each with its own remove button below.
  const visibleFileTags = fileTags.filter(
    (tag) => !removedFileTagsState.some((removed) => removed === tag.toLocaleLowerCase()),
  );
  const removedFileTagsShown = removedFileTagsState.filter((removed) =>
    fileTags.some((tag) => tag.toLocaleLowerCase() === removed),
  );
  // Suggestions never offer a tag already showing on this file —
  // neither a front-matter/sidecar tag nor a visible file tag, which
  // would only duplicate it. A hidden (removed) file tag stays in
  // the suggestions on purpose: picking it brings it back.
  const suggestions = suggestTags(
    [...libraryTags, ...removedFileTagsState],
    [...currentTags, ...visibleFileTags],
  );
  const removeFileTag = (tag: string) => {
    const lowered = tag.toLocaleLowerCase();
    const remaining = visibleFileTags.filter((item) => item.toLocaleLowerCase() !== lowered);
    setRemovedFileTagsState((current) =>
      current.some((item) => item === lowered) ? current : [...current, lowered],
    );
    // The same tag can also sit in the tags row (added earlier, or in
    // the front matter): removing the file tag alone would leave it
    // showing, so the row copy goes too.
    if (tagsRowIndex !== -1) {
      setRows((current) =>
        current.map((row, i) =>
          i === tagsRowIndex
            ? { ...row, items: row.items.filter((item) => item.trim().toLocaleLowerCase() !== lowered) }
            : row,
        ),
      );
    }
    announce(`Removed tag ${tag}.`);
    // Focus the next file tag's remove button, or the Tags group's
    // add field when none remain.
    window.setTimeout(() => {
      const next = remaining[0];
      if (next) {
        fileTagButtonRefs.current.get(next.toLocaleLowerCase())?.focus();
      } else if (tagsRowIndex === -1) {
        const addField = inputRefs.current.get('row:-1:add');
        if (addField) addField.focus();
        else applyButtonRef.current?.focus();
      } else {
        inputRefs.current.get(`row:${tagsRowIndex}:add`)?.focus();
      }
    }, 0);
  };

  /** Adding a tag with the same name shows a removed file tag again. */
  const unremoveFileTag = (tag: string) => {
    const lowered = tag.trim().toLocaleLowerCase();
    if (!lowered) return;
    setRemovedFileTagsState((current) => current.filter((item) => item !== lowered));
  };

  const updateRow = (index: number, text: string) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, text } : row)));

  const updateItem = (rowIndex: number, itemIndex: number, value: string) =>
    setRows((current) =>
      current.map((row, i) =>
        i === rowIndex ? { ...row, items: row.items.map((item, j) => (j === itemIndex ? value : item)) } : row,
      ),
    );

  const describeItem = (row: Row, item: string): string =>
    row.key.toLowerCase() === 'tags' ? `tag ${item}` : `${item} in ${row.key}`;

  const removeItem = (rowIndex: number, itemIndex: number) => {
    const row = rows[rowIndex];
    if (!row) return;
    const removed = row.items[itemIndex] ?? '';
    const remaining = row.items.filter((_, j) => j !== itemIndex);
    setRows((current) =>
      current.map((currentRow, i) => (i === rowIndex ? { ...currentRow, items: remaining } : currentRow)),
    );
    // Removing tags one by one must hide a same-name file tag too,
    // exactly as remove-all does — otherwise the author tag is still
    // showing after its row copy is removed.
    const lowered = removed.trim().toLocaleLowerCase();
    if (
      row.key.toLowerCase() === 'tags' &&
      lowered &&
      visibleFileTags.some((tag) => tag.toLocaleLowerCase() === lowered)
    ) {
      setRemovedFileTagsState((current) => (current.includes(lowered) ? current : [...current, lowered]));
    }
    announce(
      removed.trim()
        ? `Removed ${describeItem(row, removed.trim())}.`
        : `Removed an empty ${row.key.toLowerCase() === 'tags' ? 'tag' : `${row.key} value`}.`,
    );
    // Focus the item that slides into the removed one's place, the
    // previous one, or the row's add field when none remain.
    if (remaining.length === 0) focusInput(`row:${rowIndex}:add`);
    else focusInput(`row:${rowIndex}:item:${Math.min(itemIndex, remaining.length - 1)}`);
  };

  const addItem = (rowIndex: number, value: string) => {
    const cleaned = value.trim();
    if (!cleaned) return;
    const row = rows[rowIndex];
    if (!row) return;
    if (
      row.key.toLowerCase() === 'tags' &&
      (row.items.some((item) => item.toLowerCase() === cleaned.toLowerCase()) ||
        visibleFileTags.some((tag) => tag.toLowerCase() === cleaned.toLowerCase()))
    ) {
      setError(`The tag "${cleaned}" is already on this file.`);
      return;
    }
    setError('');
    // A tag added with the same name as a removed file tag shows
    // that file tag again.
    if (row.key.toLowerCase() === 'tags') unremoveFileTag(cleaned);
    setRows((current) =>
      current.map((currentRow, i) =>
        i === rowIndex ? { ...currentRow, items: [...currentRow.items, cleaned] } : currentRow,
      ),
    );
    setNewItemTexts((current) => ({ ...current, [rowIndex]: '' }));
    announce(`Added ${describeItem(row, cleaned)}.`);
    // Land focus on the row's add field (the New tag field for tags),
    // ready for the next entry. Without this, adding from a
    // suggestion button unmounted that button and focus fell to the
    // body, leaving the modal's recovery to pull it to the first
    // focusable control — and that stray focus announcement spoke
    // over the "Added tag" one.
    focusInput(`row:${rowIndex}:add`);
  };

  /**
   * Remove every tag showing on this file: the tags row (front matter
   * or sidecar) and the tags the file itself carries. Offered
   * whenever any tag is showing — including a captured page whose
   * only tags are the author's, with no tags row at all, which used
   * to have no remove-all button.
   */
  const removeAllTags = () => {
    const hidden = visibleFileTags.map((tag) => tag.toLocaleLowerCase());
    if (hidden.length > 0) {
      setRemovedFileTagsState((current) => [...current, ...hidden.filter((tag) => !current.includes(tag))]);
    }
    announce(
      hidden.length > 0
        ? `Removed all tags. Hidden ${hidden.length === 1 ? '1 tag' : `${hidden.length} tags`} from the file.`
        : 'Removed all tags.',
    );
    if (tagsRowIndex !== -1) {
      setRows((current) => current.filter((_, i) => i !== tagsRowIndex));
    }
    // Focus the Tags group's add field, which is where adding a tag
    // after remove-all starts. A note whose front matter cannot be
    // edited here has no add field; Apply is the next step there.
    window.setTimeout(() => {
      const addField = inputRefs.current.get('row:-1:add');
      if (addField) addField.focus();
      else applyButtonRef.current?.focus();
    }, 0);
  };

  /**
   * The removed tags to store on Apply. A tag that is also in the
   * tags row at Apply time is showing on purpose — re-added by hand
   * in the front matter, say — so it must not stay recorded removed,
   * or the index would hide the very tag the dialog shows.
   */
  const removedTagsToStore = () => {
    const showing = new Set(currentTags.map((tag) => tag.trim().toLocaleLowerCase()));
    return removedFileTagsState.filter((tag) => !showing.has(tag));
  };

  const removeRow = (index: number) => {
    const row = rows[index];
    if (!row) return;
    // "Remove all tags" also hides the tags the file itself carries:
    // the sidecar tags row is only half the tags — the author hashtags
    // in the page text are removed through removedFileTagsState, and
    // remove-all never touched that record, so the author tags came
    // straight back in the Tags list after remove-all plus Add tag
    // (1.9.36 retest). The file itself is not changed; the tags are
    // hidden from the Tags list, and adding a tag with the same name
    // shows it again.
    if (row.key.toLowerCase() === 'tags') {
      removeAllTags();
      return;
    } else {
      announce(`Removed field ${row.key}.`);
    }
    setRows((current) => current.filter((_, i) => i !== index));
    // Focus the next row's first field, the previous row's, or the new
    // field name when no rows remain.
    if (rows.length <= 1) {
      window.setTimeout(() => newKeyInputRef.current?.focus(), 0);
    } else if (index < rows.length - 1) {
      const next = rows[index + 1];
      focusInput(next.kind === 'list' ? `row:${index}:item:0` : `row:${index}:scalar`);
    } else {
      const previous = rows[index - 1];
      focusInput(
        previous.kind === 'list'
          ? `row:${index - 1}:item:${Math.max(previous.items.length - 1, 0)}`
          : `row:${index - 1}:scalar`,
      );
    }
  };

  const addTag = (tag: string) => {
    const cleaned = tag.trim();
    if (!cleaned) return;
    if (visibleFileTags.some((item) => item.toLowerCase() === cleaned.toLowerCase())) {
      setError(`The tag "${cleaned}" is already on this file.`);
      return;
    }
    setError('');
    if (tagsRowIndex === -1) {
      unremoveFileTag(cleaned);
      // The new tags row lands after the existing rows; its New tag
      // field is where focus goes, as in addItem.
      const newRowIndex = rows.length;
      setRows((current) => [...current, { key: 'tags', kind: 'list', text: '', items: [cleaned] }]);
      setNewItemTexts((current) => ({ ...current, [-1]: '' }));
      announce(`Added tag ${cleaned}.`);
      focusInput(`row:${newRowIndex}:add`);
    } else {
      addItem(tagsRowIndex, cleaned);
    }
  };

  /** Apply a suggested value: replace a scalar, append to a list. */
  const addValue = (index: number, value: string) => {
    const row = rows[index];
    if (row.kind === 'list') {
      addItem(index, value);
    } else {
      updateRow(index, value);
    }
  };

  const keySuggestions = suggestKeys(
    libraryFields,
    rows.map((row) => row.key),
  ).filter((key) =>
    newKey.trim() ? key.toLowerCase().startsWith(newKey.trim().toLowerCase()) : true,
  );

  const addField = () => {
    const key = newKey.trim();
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(key)) {
      setError('Enter a field name using letters, numbers, dashes, or underscores.');
      return;
    }
    if (rows.some((row) => row.key.toLowerCase() === key.toLowerCase())) {
      setError(`The field "${key}" already exists. Edit it above instead.`);
      return;
    }
    setError('');
    if (key.toLowerCase() === 'tags') {
      for (const item of newValue.split(',')) unremoveFileTag(item);
    }
    setRows((current) => [
      ...current,
      key.toLowerCase() === 'tags'
        ? {
            key,
            kind: 'list' as const,
            text: '',
            items: newValue
              .split(',')
              .map((item) => item.trim())
              .filter((item) => item.length > 0),
          }
        : { key, kind: 'scalar' as const, text: newValue, items: [] },
    ]);
    setNewKey('');
    setNewValue('');
    announce(`Added field ${key}.`);
  };

  const fileTagsGroup =
    fileTags.length || removedFileTagsShown.length ? (
      <div role="group" aria-labelledby={`${groupLabelIdBase}-file-tags`}>
        <span id={`${groupLabelIdBase}-file-tags`}>Tags from the file</span>
        <p>
          These tags come from the file itself. Removing one hides it from the Tags list; the file is not changed.
        </p>
        {visibleFileTags.length === 0 ? <p>No tags from the file are showing.</p> : null}
        {visibleFileTags.map((tag) => (
          <div key={tag}>
            <span>#{tag}</span>{' '}
            <button
              type="button"
              ref={(element) => {
                if (element) fileTagButtonRefs.current.set(tag.toLocaleLowerCase(), element);
                else fileTagButtonRefs.current.delete(tag.toLocaleLowerCase());
              }}
              onClick={() => removeFileTag(tag)}
              aria-label={`Remove tag ${tag}`}
            >
              Remove tag {tag}
            </button>
          </div>
        ))}
        {removedFileTagsShown.length ? (
          <p>
            Removed from the file: {removedFileTagsShown.map((tag) => `#${tag}`).join(', ')}. Add a tag with the
            same name to show it again.
          </p>
        ) : null}
        {tagsRowIndex === -1 && visibleFileTags.length ? (
          <button type="button" onClick={removeAllTags}>
            Remove all tags
          </button>
        ) : null}
      </div>
    ) : null;

  return (
    <Modal titleId={titleId} title={title ?? `Note metadata — ${noteTitle}`} onClose={onClose}>
      {error ? <p role="alert">{error}</p> : null}
      <p role="status">{announcement}</p>
      {!document.supported ? (
        <>
          <p>
            This note’s front matter can’t be edited here: {document.unsupportedReason} You can still edit it
            directly in the note source.
          </p>
          {fileTagsGroup ? (
            <>
              <p>The hashtags in the note itself can still be hidden here.</p>
              {fileTagsGroup}
              <div>
                <button
                  type="button"
                  ref={applyButtonRef}
                  onClick={() => onApply?.(content ?? '', removedTagsToStore())}
                >
                  Apply metadata
                </button>{' '}
                <button type="button" onClick={onClose}>
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <button type="button" onClick={onClose}>
              Close
            </button>
          )}
        </>
      ) : (
        <>
          {rows.length === 0 ? (
            <p>
              {initialEntries
                ? 'This file has no tags or metadata fields yet. Add one below.'
                : 'This note has no front-matter fields yet. Add one below.'}
            </p>
          ) : null}
          {rows.map((row, index) => {
            const isTags = row.key.toLowerCase() === 'tags';
            const rowValues =
              row.kind === 'list'
                ? row.items.map((item) => item.trim()).filter((item) => item.length > 0)
                : [row.text.trim()].filter((item) => item.length > 0);
            const valueSuggestions = isTags ? [] : suggestValues(libraryFields, row.key, rowValues);
            if (row.kind === 'list') {
              const groupLabel = isTags ? 'Tags' : row.key;
              const groupLabelId = `${groupLabelIdBase}-${index}`;
              const itemLabel = (itemIndex: number) =>
                isTags ? `Tag ${itemIndex + 1}` : `${row.key} ${itemIndex + 1}`;
              return (
                <div key={`${row.key}-${index}`} role="group" aria-labelledby={groupLabelId}>
                  <span id={groupLabelId}>{groupLabel}</span>
                  {row.items.length === 0 ? (
                    <p>No {isTags ? 'tags' : 'values'} yet. Add one below.</p>
                  ) : null}
                  {row.items.map((item, itemIndex) => (
                    <div key={`${row.key}-${index}-${itemIndex}`}>
                      <label>
                        {itemLabel(itemIndex)}
                        <input
                          ref={(element) => {
                            if (element) inputRefs.current.set(`row:${index}:item:${itemIndex}`, element);
                            else inputRefs.current.delete(`row:${index}:item:${itemIndex}`);
                          }}
                          value={item}
                          onChange={(event) => updateItem(index, itemIndex, event.target.value)}
                        />
                      </label>{' '}
                      <button
                        type="button"
                        onClick={() => removeItem(index, itemIndex)}
                        aria-label={`Remove ${describeItem(row, item.trim() || itemLabel(itemIndex))}`}
                      >
                        Remove {item.trim() ? describeItem(row, item.trim()) : itemLabel(itemIndex)}
                      </button>
                    </div>
                  ))}
                  <div>
                    <label>
                      {isTags ? 'New tag' : `New ${row.key} value`}
                      <input
                        ref={(element) => {
                          if (element) inputRefs.current.set(`row:${index}:add`, element);
                          else inputRefs.current.delete(`row:${index}:add`);
                        }}
                        value={newItemTexts[index] ?? ''}
                        onChange={(event) =>
                          setNewItemTexts((current) => ({ ...current, [index]: event.target.value }))
                        }
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            addItem(index, newItemTexts[index] ?? '');
                          }
                        }}
                      />
                    </label>{' '}
                    <button type="button" onClick={() => addItem(index, newItemTexts[index] ?? '')}>
                      {isTags ? 'Add tag' : `Add to ${row.key}`}
                    </button>
                  </div>
                  <p>
                    Each {isTags ? 'tag' : 'value'} has its own field. Empty{' '}
                    {isTags ? 'tags' : 'values'} are dropped when you apply.
                  </p>
                  {isTags && suggestions.length ? (
                    <div>
                      <span>Suggested tags: </span>
                      {suggestions.map((tag) => (
                        <button key={tag} type="button" onClick={() => addTag(tag)}>
                          Add {tag}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {!isTags && valueSuggestions.length ? (
                    <div>
                      <span>Suggested values: </span>
                      {valueSuggestions.map((value) => (
                        <button key={value} type="button" onClick={() => addValue(index, value)}>
                          Add {value}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <button type="button" onClick={() => removeRow(index)}>
                    Remove {isTags ? 'all tags' : row.key}
                  </button>
                </div>
              );
            }
            return (
              <div key={`${row.key}-${index}`}>
                <label>
                  {row.key}
                  <input
                    ref={(element) => {
                      if (element) inputRefs.current.set(`row:${index}:scalar`, element);
                      else inputRefs.current.delete(`row:${index}:scalar`);
                    }}
                    value={row.text}
                    onChange={(event) => updateRow(index, event.target.value)}
                  />
                </label>{' '}
                <button type="button" onClick={() => removeRow(index)}>
                  Remove {row.key}
                </button>
                {!isTags && valueSuggestions.length ? (
                  <div>
                    <span>Suggested values: </span>
                    {valueSuggestions.map((value) => (
                      <button key={value} type="button" onClick={() => addValue(index, value)}>
                        Use {value}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
          {fileTagsGroup}
          {tagsRowIndex === -1 ? (
            <div role="group" aria-labelledby={`${groupLabelIdBase}-empty`}>
              <span id={`${groupLabelIdBase}-empty`}>Tags</span>
              <p>{visibleFileTags.length ? 'Add a tag below.' : 'No tags yet. Add one below.'}</p>
              <div>
                <label>
                  New tag
                  <input
                    ref={(element) => {
                      if (element) inputRefs.current.set('row:-1:add', element);
                      else inputRefs.current.delete('row:-1:add');
                    }}
                    value={newItemTexts[-1] ?? ''}
                    onChange={(event) =>
                      setNewItemTexts((current) => ({ ...current, [-1]: event.target.value }))
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        addTag(newItemTexts[-1] ?? '');
                      }
                    }}
                  />
                </label>{' '}
                <button type="button" onClick={() => addTag(newItemTexts[-1] ?? '')}>
                  Add tag
                </button>
              </div>
              {suggestions.length ? (
                <div>
                  <span>Suggested tags: </span>
                  {suggestions.map((tag) => (
                    <button key={tag} type="button" onClick={() => addTag(tag)}>
                      Add {tag}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          <div>
            <label>
              New field name
              <input
                ref={newKeyInputRef}
                value={newKey}
                onChange={(event) => setNewKey(event.target.value)}
              />
            </label>
            <label>
              New field value
              <input value={newValue} onChange={(event) => setNewValue(event.target.value)} />
            </label>
            <button type="button" onClick={addField}>
              Add field
            </button>
            {keySuggestions.length ? (
              <div>
                <span>Suggested fields: </span>
                {keySuggestions.map((key) => (
                  <button key={key} type="button" onClick={() => setNewKey(key)}>
                    Use {key}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div>
            <button
              type="button"
              ref={applyButtonRef}
              onClick={() => {
                if (onApplyRecord) onApplyRecord(toEntries(rows), removedTagsToStore());
                else onApply?.(serializeFrontMatter(toEntries(rows), document.body), removedTagsToStore());
              }}
            >
              Apply metadata
            </button>{' '}
            <button type="button" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
