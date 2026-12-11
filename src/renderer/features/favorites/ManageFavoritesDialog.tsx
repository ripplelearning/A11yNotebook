import { useMemo, useState } from 'react';
import type { VaultEntry, VaultFavorite } from '../../../shared/types';
import {
  FAVORITE_SHORTCUT_SLOTS,
  favoriteTypeLabel,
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
 * shortcut slot (Alt+0..Alt+9, picked from a list), moved up or down,
 * opened, or removed (with confirmation first). The selected library
 * item or open cognitive-tool asset can be added from here too.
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

  const ordered = useMemo(() => sortFavorites(staged), [staged]);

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
    const favorite: VaultFavorite = {
      id: crypto.randomUUID(),
      path: selectedTarget.path,
      kind: selectedTarget.kind,
      name: libraryItemDisplayName(selectedTarget.path),
      ...(selectedTarget.assetType ? { assetType: selectedTarget.assetType } : {}),
      order: nextFavoriteOrder(staged),
      created: new Date().toISOString(),
    };
    setStaged((current) => [...current, favorite]);
  };

  const updateRow = (id: string, patch: Partial<VaultFavorite>) => {
    setStaged((current) => current.map((favorite) => (favorite.id === id ? { ...favorite, ...patch } : favorite)));
  };

  const assignSlot = (id: string, slot: string) => {
    // A slot claimed by another favorite moves: the other favorite
    // loses the slot, mirroring the service's move semantics.
    setStaged((current) =>
      current.map((favorite) => {
        if (favorite.id === id) {
          if (!slot) {
            const rest = { ...favorite };
            delete rest.shortcut;
            return rest;
          }
          return { ...favorite, shortcut: slot };
        }
        if (slot && favorite.shortcut === slot) {
          const rest = { ...favorite };
          delete rest.shortcut;
          return rest;
        }
        return favorite;
      }),
    );
  };

  const moveRow = (id: string, direction: -1 | 1) => {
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
    setStaged((current) => current.filter((item) => item.id !== favorite.id));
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
      <h2 id="manage-favorites-heading">Manage Favorites</h2>
      <p>
        Changes apply when you choose Apply. Cancel discards them. More than ten favorites are allowed; a favorite
        without a shortcut still opens from the Favorites view.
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
              <button type="button" onClick={() => moveRow(favorite.id, -1)} disabled={index === 0}>
                Move up
              </button>
              <button type="button" onClick={() => moveRow(favorite.id, 1)} disabled={index === ordered.length - 1}>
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
              <button type="button" onClick={() => removeRow(favorite)}>
                Remove {favorite.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error ? <p role="alert">{error}</p> : null}
      <button type="button" onClick={() => void apply()} disabled={saving}>
        Apply
      </button>
      <button type="button" onClick={onClose}>
        Cancel
      </button>
    </Modal>
  );
}
