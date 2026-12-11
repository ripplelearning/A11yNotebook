import { useMemo, useState } from 'react';
import {
  groupFavoriteBrowseEntries,
  type FavoriteBrowseItem,
} from '../../../shared/favorite-browse';
import type { VaultEntry } from '../../../shared/types';
import Modal from '../../components/Modal';

interface AddFavoriteBrowseDialogProps {
  /** Every library item that can be a favorite, flattened. */
  entries: VaultEntry[];
  /** Paths already in the Manage dialog's staged list. */
  stagedPaths: ReadonlySet<string>;
  onCancel: () => void;
  onConfirm: (items: FavoriteBrowseItem[]) => void;
}

/**
 * "Add Favorite…" browse dialog, stacked over Manage Favorites: every
 * item in the library, grouped by type under headings, each with a
 * checkbox so several favorites can be added at once. Confirming
 * stages the checked items into Manage's list — nothing is saved
 * until Apply there, and Cancel here (or Escape) returns to Manage
 * with nothing staged. Focus returns to the "Add Favorite…" button
 * either way, through the Modal stack's focus restore.
 *
 * An item already in the staged list is shown checked and disabled,
 * labelled ", already a favorite": checked says it is a favorite, and
 * disabled means unchecking here can never silently unfavorite it —
 * removal stays in Manage Favorites, where it asks first.
 */
export default function AddFavoriteBrowseDialog({
  entries,
  stagedPaths,
  onCancel,
  onConfirm,
}: AddFavoriteBrowseDialogProps) {
  const groups = useMemo(
    () => groupFavoriteBrowseEntries(entries).filter((group) => group.items.length > 0),
    [entries],
  );
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());

  const firstCheckablePath = groups
    .flatMap((group) => group.items)
    .find((item) => !stagedPaths.has(item.path))?.path;

  const toggle = (path: string, isChecked: boolean) => {
    setChecked((current) => {
      const next = new Set(current);
      if (isChecked) next.add(path);
      else next.delete(path);
      return next;
    });
  };

  const confirm = () => {
    // Group order, then each group's sort — the order the items were
    // listed in, which is also the shortcut assignment order.
    const items = groups
      .flatMap((group) => group.items)
      .filter((item) => checked.has(item.path) && !stagedPaths.has(item.path));
    if (items.length) onConfirm(items);
  };

  return (
    <Modal
      titleId="add-favorite-heading"
      title="Add Favorite"
      describedBy="add-favorite-instructions"
      onClose={onCancel}
    >
      <p id="add-favorite-instructions">
        Choose items to add to Favorites. Items already in Favorites are checked and cannot be changed here.
        Adding stages the items in Manage Favorites; choose Apply there to save.
      </p>
      {groups.length === 0 ? (
        <p>There is nothing in this library to add to Favorites yet.</p>
      ) : (
        groups.map((group) => (
          <section key={group.heading}>
            <h3>{group.heading}</h3>
            <ul className="plain-list" role="list">
              {group.items.map((item) => {
                const alreadyFavorite = stagedPaths.has(item.path);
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
      <button type="button" onClick={confirm} disabled={checked.size === 0}>
        Add selected to Favorites
      </button>
      <button
        type="button"
        onClick={onCancel}
        data-autofocus={firstCheckablePath === undefined ? true : undefined}
      >
        Cancel
      </button>
    </Modal>
  );
}
