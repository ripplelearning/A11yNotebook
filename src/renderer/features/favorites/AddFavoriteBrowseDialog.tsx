import { useMemo, useState } from 'react';
import { groupFavoriteBrowseEntries, type FavoriteBrowseItem } from '../../../shared/favorite-browse';
import type { VaultEntry } from '../../../shared/types';
import Modal from '../../components/Modal';

interface AddFavoriteBrowseDialogProps {
  /** Every library item that can be a favorite, flattened. */
  entries: VaultEntry[];
  /** Paths already in Favorites (the Manage dialog's staged list, or the saved list). */
  stagedPaths: ReadonlySet<string>;
  /**
   * 'staged': the Manage Favorites browse dialog — already-favorites
   * are shown checked and disabled, and confirming stages the checked
   * items into Manage's list for Apply there.
   * 'direct': the Favorites view's Ctrl+N Add Favorites dialog —
   * already-favorites are hidden entirely (empty groups dropped),
   * and confirming saves immediately.
   */
  mode: 'staged' | 'direct';
  onCancel: () => void;
  onConfirm: (items: FavoriteBrowseItem[]) => void | Promise<void>;
}

/**
 * Browse dialog for adding favorites: every item in the library,
 * grouped by type under headings, each with a checkbox so several
 * favorites can be added at once. Focus returns to the opener either
 * way, through the Modal stack's focus restore.
 *
 * Staged mode (stacked over Manage Favorites): confirming stages the
 * checked items into Manage's list — nothing is saved until Apply
 * there, and Cancel here (or Escape) returns to Manage with nothing
 * staged. An item already in the staged list is shown checked and
 * disabled, labelled ", already a favorite": checked says it is a
 * favorite, and disabled means unchecking here can never silently
 * unfavorite it — removal stays in Manage Favorites, where it asks
 * first.
 *
 * Direct mode (Ctrl+N in the Favorites view): items already in
 * Favorites are not shown at all, and confirming saves right away.
 * A failed save keeps the dialog open with the checked items intact
 * and an alert saying so, instead of closing as if it had worked.
 */
export default function AddFavoriteBrowseDialog({
  entries,
  stagedPaths,
  mode,
  onCancel,
  onConfirm,
}: AddFavoriteBrowseDialogProps) {
  const direct = mode === 'direct';
  const allGroups = useMemo(() => groupFavoriteBrowseEntries(entries), [entries]);
  const groups = useMemo(
    () =>
      allGroups
        .map((group) =>
          direct ? { ...group, items: group.items.filter((item) => !stagedPaths.has(item.path)) } : group,
        )
        .filter((group) => group.items.length > 0),
    [allGroups, direct, stagedPaths],
  );
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const firstCheckablePath = groups.flatMap((group) => group.items).find((item) => !stagedPaths.has(item.path))?.path;

  const toggle = (path: string, isChecked: boolean) => {
    setChecked((current) => {
      const next = new Set(current);
      if (isChecked) next.add(path);
      else next.delete(path);
      return next;
    });
  };

  const confirm = async () => {
    // Group order, then each group's sort — the order the items were
    // listed in, which is also the shortcut assignment order.
    const items = groups
      .flatMap((group) => group.items)
      .filter((item) => checked.has(item.path) && !stagedPaths.has(item.path));
    if (!items.length || saving) return;
    setSaving(true);
    setError('');
    try {
      await onConfirm(items);
    } catch {
      // The parent closes the dialog only on success, so landing here
      // means nothing was saved: say so and keep the checked items.
      setError('Could not add the selected items to Favorites. Nothing was saved. Try again.');
      setSaving(false);
    }
  };

  const nothingToAdd = groups.length === 0;
  const libraryEmpty = allGroups.every((group) => group.items.length === 0);

  return (
    <Modal
      titleId="add-favorite-heading"
      title={direct ? 'Add Favorites' : 'Add Favorite'}
      describedBy="add-favorite-instructions"
      onClose={onCancel}
    >
      <p id="add-favorite-instructions">
        {direct
          ? 'Choose items to add to Favorites. Items already in Favorites are not shown. Adding saves immediately.'
          : 'Choose items to add to Favorites. Items already in Favorites are checked and cannot be changed here. Adding stages the items in Manage Favorites; choose Apply there to save.'}
      </p>
      {nothingToAdd ? (
        <p>
          {direct && !libraryEmpty
            ? 'Everything in this library is already in Favorites.'
            : 'There is nothing in this library to add to Favorites yet.'}
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.heading}>
            <h3>{group.heading}</h3>
            <ul className="plain-list" role="list">
              {group.items.map((item) => {
                const alreadyFavorite = !direct && stagedPaths.has(item.path);
                return (
                  <li key={item.path}>
                    <label>
                      <input
                        type="checkbox"
                        checked={alreadyFavorite || checked.has(item.path)}
                        disabled={alreadyFavorite}
                        data-autofocus={item.path === firstCheckablePath ? true : undefined}
                        onChange={(event) => toggle(item.path, event.target.checked)}
                      />{' '}
                      {alreadyFavorite ? `${item.label}, already a favorite` : item.label}
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
      {error ? <p role="alert">{error}</p> : null}
      {/* Not disabled while saving: disabling the focused button would
          drop focus and the modal trap would yank it to the first
          checkbox mid-save. confirm() itself ignores re-entry. */}
      <button type="button" onClick={() => void confirm()} disabled={checked.size === 0}>
        Add selected to Favorites
      </button>
      <button type="button" onClick={onCancel} data-autofocus={firstCheckablePath === undefined ? true : undefined}>
        Cancel
      </button>
    </Modal>
  );
}
