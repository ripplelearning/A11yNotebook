import type { RefObject } from 'react';
import type { VaultFavorite } from '../../../shared/types';
import { favoriteTypeLabel, sortFavorites } from '../../../shared/favorites';

interface FavoritesScreenProps {
  title: string;
  favorites: VaultFavorite[];
  hasLibrary: boolean;
  headingRef: RefObject<HTMLHeadingElement>;
  onOpen: (favorite: VaultFavorite) => void;
  onManage: () => void;
}

/**
 * The Favorites view (Ctrl+8): the list of favorites in display order.
 * Each row opens its target; the Manage button opens the Manage
 * Favorites dialog, where favorites are renamed, reordered, assigned
 * shortcuts, given notes, and removed. A favorite whose target was
 * deleted never reaches this list — the store drops it on read.
 *
 * Each favorite button carries the favorite context markers, so
 * Shift+F10 / the Applications key (and right-click) opens the short
 * favorite menu — Open, Remove Favorite, Manage Favorites — instead
 * of the app-wide general menu. Ctrl+N here opens the Add Favorites
 * dialog (handled in App's contextual-new dispatch).
 */
export default function FavoritesScreen({
  title,
  favorites,
  hasLibrary,
  headingRef,
  onOpen,
  onManage,
}: FavoritesScreenProps) {
  const ordered = sortFavorites(favorites);
  return (
    <section aria-labelledby="favorites-heading">
      <h1 ref={headingRef} tabIndex={-1} id="favorites-heading">
        {title}
      </h1>
      {!hasLibrary ? (
        <p>Open a library before using Favorites.</p>
      ) : ordered.length === 0 ? (
        <p>
          No favorites yet. Press Ctrl+N to add favorites, add one from an item&apos;s context menu, with Ctrl+Alt+F, or
          from the Manage Favorites dialog.
        </p>
      ) : (
        <ul className="plain-list" role="list">
          {ordered.map((favorite) => (
            <li key={favorite.id}>
              <button
                type="button"
                data-context="favorite"
                data-path={favorite.path}
                data-favorite-id={favorite.id}
                onClick={() => onOpen(favorite)}
              >
                {favorite.name}
                {favorite.shortcut ? ` (${favorite.shortcut})` : ''} — {favoriteTypeLabel(favorite)}
                {favorite.note ? ` — ${favorite.note}` : ''}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" id="favorites-manage-button" onClick={onManage} disabled={!hasLibrary}>
        Manage Favorites
      </button>
    </section>
  );
}
