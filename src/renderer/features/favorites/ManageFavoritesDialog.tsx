import { useEffect, useMemo, useRef, useState } from 'react';
import type { VaultEntry, VaultFavorite } from '../../../shared/types';
import {
  FAVORITE_SHORTCUT_SLOTS,
  favoriteTypeLabel,
  sortFavorites,
} from '../../../shared/favorites';
import {
  stageBrowseFavorites,
  type FavoriteBrowseItem,
} from '../../../shared/favorite-browse';
import Modal from '../../components/Modal';
import AddFavoriteBrowseDialog from './AddFavoriteBrowseDialog';

interface ManageFavoritesDialogProps {
  favorites: VaultFavorite[];
  /** Every library item that can be a favorite, flattened, for the browse dialog. */
  entries: VaultEntry[];
  onClose: () => void;
  onApply: (staged: VaultFavorite[]) => Promise<void>;
  onOpen: (favorite: VaultFavorite) => void;
}

/**
 * Manage Favorites: staged edits like Organize Library — nothing writes
 * until Apply. Each row can be renamed, given a note, assigned a
 * shortcut slot (Alt+1..Alt+9, then Alt+0, picked from a list), moved
 * up or down, opened, or removed (with confirmation first). Adding
 * happens through the "Add Favorite…" browse dialog, the only add
 * path here: it lists everything in the library grouped by type, and
 * confirming stages the checked items into this list, each
 * auto-assigned the lowest free slot against the staged list, so the
 * row shows it and it can be changed or cleared before Apply.
 *
 * Staged add/remove announce in a live region inside the dialog (the
 * shared status announcer would retry behind the open modal) and land
 * focus deliberately: removing a row unmounts its focused Remove
 * button, which used to eject focus to <body>, stranding the dialog
 * open but unreachable (1.9.37 retest). The browse dialog stacks over
 * this one; closing it returns focus to the "Add Favorite…" button.
 */
export default function ManageFavoritesDialog({
  favorites,
  entries,
  onClose,
  onApply,
  onOpen,
}: ManageFavoritesDialogProps) {
  const [staged, setStaged] = useState<VaultFavorite[]>(() => sortFavorites(favorites));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [browseOpen, setBrowseOpen] = useState(false);

  const ordered = useMemo(() => sortFavorites(staged), [staged]);

  // Where focus lands after the staged list next renders: a row's
  // Remove or Move button by favorite id, or the Apply button.
  const pendingFocusRef = useRef<{ kind: 'remove' | 'move-up' | 'move-down'; id: string } | { kind: 'apply' } | null>(
    null,
  );
  const removeButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const moveUpButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const moveDownButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const applyButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    pendingFocusRef.current = null;
    if (pending.kind === 'apply') {
      applyButtonRef.current?.focus();
    } else if (pending.kind === 'remove') {
      (removeButtonRefs.current.get(pending.id) ?? applyButtonRef.current)?.focus();
    } else {
      const refs = pending.kind === 'move-up' ? moveUpButtonRefs : moveDownButtonRefs;
      const otherRefs = pending.kind === 'move-up' ? moveDownButtonRefs : moveUpButtonRefs;
      const target = refs.current.get(pending.id);
      // The move may have carried the row to the end, disabling the
      // button just used: land on the opposite Move button instead.
      if (target && !target.disabled) target.focus();
      else (otherRefs.current.get(pending.id) ?? applyButtonRef.current)?.focus();
    }
  }, [staged]);

  const stagedPaths = useMemo(() => new Set(staged.map((favorite) => favorite.path)), [staged]);

  const stageBrowseSelection = (items: FavoriteBrowseItem[]) => {
    const { next, announcement: message } = stageBrowseFavorites(
      staged,
      items,
      () => crypto.randomUUID(),
      () => new Date().toISOString(),
    );
    setStaged(next);
    setAnnouncement(message);
    setBrowseOpen(false);
  };

  const updateRow = (id: string, patch: Partial<VaultFavorite>) => {
    setStaged((current) => current.map((favorite) => (favorite.id === id ? { ...favorite, ...patch } : favorite)));
  };

  const assignSlot = (id: string, slot: string) => {
    // A slot claimed by another favorite moves: the other favorite
    // loses the slot, mirroring the service's move semantics. Losing
    // a slot this way, or choosing "No shortcut", is a deliberate
    // shortcut-less state (noShortcut), so backfill never undoes it.
    setStaged((current) =>
      current.map((favorite) => {
        if (favorite.id === id) {
          if (!slot) {
            const rest = { ...favorite, noShortcut: true };
            delete rest.shortcut;
            return rest;
          }
          const next = { ...favorite, shortcut: slot };
          delete next.noShortcut;
          return next;
        }
        if (slot && favorite.shortcut === slot) {
          const rest = { ...favorite, noShortcut: true };
          delete rest.shortcut;
          return rest;
        }
        return favorite;
      }),
    );
  };

  const moveRow = (id: string, direction: -1 | 1) => {
    pendingFocusRef.current = { kind: direction === -1 ? 'move-up' : 'move-down', id };
    setStaged((current) => {
      const sorted = sortFavorites(current);
      const index = sorted.findIndex((favorite) => favorite.id === id);
      const swap = index + direction;
      if (index < 0 || swap < 0 || swap >= sorted.length) return current;
      const next = [...sorted];
      [next[index], next[swap]] = [next[swap], next[index]];
      return next.map((favorite, position) => ({ ...favorite, order: position }));
    });
  };

  const removeRow = (favorite: VaultFavorite) => {
    if (!window.confirm(`Remove "${favorite.name}" from Favorites?`)) return;
    // Focus lands on the next favorite's Remove button; removing the
    // last row lands on the previous favorite's, and removing the
    // only favorite lands on Apply.
    const index = ordered.findIndex((item) => item.id === favorite.id);
    const landing = ordered[index + 1] ?? ordered[index - 1];
    pendingFocusRef.current = landing ? { kind: 'remove', id: landing.id } : { kind: 'apply' };
    setStaged((current) => current.filter((item) => item.id !== favorite.id));
    setAnnouncement(`Removed ${favorite.name} from Favorites. Choose Apply to save.`);
  };

  const apply = async () => {
    setSaving(true);
    setError('');
    try {
      // An emptied name falls back to the favorite's previous name
      // instead of blocking the save.
      const cleaned = staged.map((favorite) => {
        const original = favorites.find((item) => item.id === favorite.id);
        return favorite.name.trim()
          ? { ...favorite, name: favorite.name.trim().slice(0, 200) }
          : { ...favorite, name: original?.name ?? favorite.name };
      });
      await onApply(cleaned);
      onClose();
    } catch {
      setError('Could not save Favorites. Check that every favorite still exists.');
      setSaving(false);
    }
  };

  return (
    <Modal titleId="manage-favorites-heading" title="Manage Favorites" onClose={onClose}>
      <p>
        Changes apply when you choose Apply. Cancel discards them. More than ten favorites are allowed; a favorite
        without a shortcut still opens from the Favorites view.
      </p>
      <p role="status" aria-live="polite">
        {announcement}
      </p>
      <button type="button" onClick={() => setBrowseOpen(true)}>
        Add Favorite…
      </button>
      {ordered.length === 0 ? (
        <p>No favorites yet.</p>
      ) : (
        <ul className="plain-list" role="list">
          {ordered.map((favorite, index) => (
            <li key={favorite.id}>
              <label>
                Name for {favorite.name}
                <input
                  type="text"
                  value={favorite.name}
                  onChange={(event) => updateRow(favorite.id, { name: event.target.value })}
                />
              </label>
              <span>
                {favoriteTypeLabel(favorite)}
                {favorite.shortcut ? `, ${favorite.shortcut}` : ''}
              </span>
              <label>
                Note for {favorite.name}
                <input
                  type="text"
                  value={favorite.note ?? ''}
                  onChange={(event) =>
                    updateRow(favorite.id, event.target.value ? { note: event.target.value } : { note: undefined })
                  }
                />
              </label>
              <label>
                Shortcut for {favorite.name}
                <select
                  value={favorite.shortcut ?? ''}
                  onChange={(event) => assignSlot(favorite.id, event.target.value)}
                >
                  <option value="">No shortcut</option>
                  {FAVORITE_SHORTCUT_SLOTS.map((slot) => (
                    <option key={slot} value={slot}>
                      {slot}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                ref={(element) => {
                  if (element) moveUpButtonRefs.current.set(favorite.id, element);
                  else moveUpButtonRefs.current.delete(favorite.id);
                }}
                onClick={() => moveRow(favorite.id, -1)}
                disabled={index === 0}
              >
                Move up
              </button>
              <button
                type="button"
                ref={(element) => {
                  if (element) moveDownButtonRefs.current.set(favorite.id, element);
                  else moveDownButtonRefs.current.delete(favorite.id);
                }}
                onClick={() => moveRow(favorite.id, 1)}
                disabled={index === ordered.length - 1}
              >
                Move down
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpen(favorite);
                  onClose();
                }}
              >
                Open {favorite.name}
              </button>
              <button
                type="button"
                ref={(element) => {
                  if (element) removeButtonRefs.current.set(favorite.id, element);
                  else removeButtonRefs.current.delete(favorite.id);
                }}
                onClick={() => removeRow(favorite)}
              >
                Remove {favorite.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error ? <p role="alert">{error}</p> : null}
      <button type="button" ref={applyButtonRef} onClick={() => void apply()} disabled={saving}>
        Apply
      </button>
      <button type="button" onClick={onClose}>
        Cancel
      </button>
      {browseOpen ? (
        <AddFavoriteBrowseDialog
          entries={entries}
          stagedPaths={stagedPaths}
          mode="staged"
          onCancel={() => setBrowseOpen(false)}
          onConfirm={stageBrowseSelection}
        />
      ) : null}
    </Modal>
  );
}
