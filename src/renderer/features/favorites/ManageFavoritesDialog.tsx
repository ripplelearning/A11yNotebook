import { useEffect, useMemo, useRef, useState } from 'react';
import type { VaultEntry, VaultFavorite } from '../../../shared/types';
import {
  FAVORITE_SHORTCUT_SLOTS,
  addedToFavoritesMessage,
  favoriteTypeLabel,
  nextAvailableFavoriteShortcut,
  nextFavoriteOrder,
  sortFavorites,
} from '../../../shared/favorites';
import { cognitiveAssetInfoForPath, libraryItemDisplayName } from '../../../shared/assets';
import Modal from '../../components/Modal';

interface ManageFavoritesDialogProps {
  favorites: VaultFavorite[];
  selectedEntry: VaultEntry | null;
  selectedAsset: { path: string; type: string } | null;
  onClose: () => void;
  onApply: (staged: VaultFavorite[]) => Promise<void>;
  onOpen: (favorite: VaultFavorite) => void;
}

/**
 * Manage Favorites: staged edits like Organize Library — nothing writes
 * until Apply. Each row can be renamed, given a note, assigned a
 * shortcut slot (Alt+1..Alt+9, then Alt+0, picked from a list), moved
 * up or down, opened, or removed (with confirmation first). The
 * selected library item or open cognitive-tool asset can be added from
 * here too; a staged add is auto-assigned the lowest free slot against
 * the staged list, so the row shows it and it can be changed or cleared
 * before Apply.
 *
 * Staged add/remove announce in a live region inside the dialog (the
 * shared status announcer would retry behind the open modal) and land
 * focus deliberately: removing a row unmounts its focused Remove
 * button, and the Add button disables itself after staging — both used
 * to eject focus to <body>, stranding the dialog open but unreachable
 * (1.9.37 retest).
 */
export default function ManageFavoritesDialog({
  favorites,
  selectedEntry,
  selectedAsset,
  onClose,
  onApply,
  onOpen,
}: ManageFavoritesDialogProps) {
  const [staged, setStaged] = useState<VaultFavorite[]>(() => sortFavorites(favorites));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [announcement, setAnnouncement] = useState('');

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

  const selectedTarget = useMemo(() => {
    if (selectedEntry)
      return {
        path: selectedEntry.path,
        kind: selectedEntry.kind,
        name: selectedEntry.name,
        assetType: cognitiveAssetInfoForPath(selectedEntry.path)?.assetType,
      };
    if (selectedAsset) {
      const assetKind: VaultFavorite['kind'] = /\.(?:cards|grid|outline)\.md$/i.test(selectedAsset.path)
        ? 'note'
        : 'attachment';
      return {
        path: selectedAsset.path,
        kind: assetKind,
        name: selectedAsset.path.split('/').at(-1) ?? selectedAsset.path,
        assetType: selectedAsset.type,
      };
    }
    return null;
  }, [selectedEntry, selectedAsset]);

  const alreadyFavorite = !!selectedTarget && staged.some((favorite) => favorite.path === selectedTarget.path);

  const addSelected = () => {
    if (!selectedTarget || alreadyFavorite) return;
    // A notebook keeps its whole folder name; a file loses its
    // extension, compound for cognitive tools ('Plan.grid.md' stages
    // and announces as 'Plan', never 'Plan.grid').
    const name = selectedTarget.kind === 'notebook' ? selectedTarget.name : libraryItemDisplayName(selectedTarget.path);
    // Auto-assign against the staged list, which already reflects
    // staged removals and slot moves.
    const shortcut = nextAvailableFavoriteShortcut(staged);
    const favorite: VaultFavorite = {
      id: crypto.randomUUID(),
      path: selectedTarget.path,
      kind: selectedTarget.kind,
      name,
      ...(shortcut ? { shortcut } : {}),
      ...(selectedTarget.assetType ? { assetType: selectedTarget.assetType } : {}),
      order: nextFavoriteOrder(staged),
      created: new Date().toISOString(),
    };
    pendingFocusRef.current = { kind: 'apply' };
    setStaged((current) => [...current, favorite]);
    setAnnouncement(`${addedToFavoritesMessage(name, shortcut)} Choose Apply to save.`);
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
      {selectedTarget && (
        <button type="button" onClick={addSelected} disabled={alreadyFavorite}>
          {alreadyFavorite ? 'Selected item is already a favorite' : `Add ${selectedTarget.name} to Favorites`}
        </button>
      )}
      {ordered.length === 0 ? (
        <p>No favorites yet.</p>
      ) : (
        <ul>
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
    </Modal>
  );
}
