import { assetTypeLabelForPath } from './assets';
import type { VaultFavorite } from './types';

/** Keyboard slots a favorite may claim: Alt+0 through Alt+9. */
export const FAVORITE_SHORTCUT_SLOTS: readonly string[] = [
  'Alt+0',
  'Alt+1',
  'Alt+2',
  'Alt+3',
  'Alt+4',
  'Alt+5',
  'Alt+6',
  'Alt+7',
  'Alt+8',
  'Alt+9',
];

export function isFavoriteShortcutSlot(value: unknown): value is string {
  return typeof value === 'string' && (FAVORITE_SHORTCUT_SLOTS as readonly string[]).includes(value);
}

/**
 * Display name for a favorite's target type in the list and Manage
 * dialog. The path settles a cognitive tool's label through the shared
 * asset registry, so a favorite saved before asset types were recorded
 * still reads "Grid" or "Flashcards", and a '.csv' Grid sheet from an
 * earlier version reads "CSV": it is a spreadsheet now.
 */
export function favoriteTypeLabel(favorite: VaultFavorite): string {
  const assetLabel = assetTypeLabelForPath(favorite.path);
  if (assetLabel) return assetLabel;
  if (/\.csv$/i.test(favorite.path)) return 'CSV';
  if (favorite.assetType === 'grid' || favorite.assetType === 'markdown-grid') return 'Grid';
  if (favorite.assetType === 'flashcards') return 'Flashcards';
  if (favorite.assetType === 'outline') return 'Outline';
  if (favorite.assetType === 'mindmap') return 'Mind map';
  switch (favorite.kind) {
    case 'notebook':
      return 'Notebook';
    case 'note':
      return 'Note';
    case 'attachment':
      return 'File';
    case 'link':
      return 'Link';
    case 'webpage':
      return 'Webpage';
    default:
      return 'Item';
  }
}

/** Favorites in display order: explicit order first, then creation time. */
export function sortFavorites(favorites: VaultFavorite[]): VaultFavorite[] {
  return [...favorites].sort((a, b) => a.order - b.order || a.created.localeCompare(b.created));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate and normalize one raw favorite record from storage. Returns null
 * for records that are not favorites at all (missing id/path/name), so a
 * hand-edited file can never crash the list.
 */
export function normalizeFavorite(raw: unknown): VaultFavorite | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  if (typeof raw.path !== 'string' || !raw.path) return null;
  if (typeof raw.name !== 'string' || !raw.name.trim()) return null;
  if (
    raw.kind !== 'notebook' &&
    raw.kind !== 'note' &&
    raw.kind !== 'attachment' &&
    raw.kind !== 'link' &&
    raw.kind !== 'webpage'
  )
    return null;
  if (typeof raw.order !== 'number' || !Number.isFinite(raw.order)) return null;
  if (typeof raw.created !== 'string' || !raw.created) return null;
  const favorite: VaultFavorite = {
    id: raw.id,
    path: raw.path,
    kind: raw.kind,
    name: raw.name.trim().slice(0, 200),
    order: raw.order,
    created: raw.created,
  };
  if (typeof raw.note === 'string' && raw.note.trim()) favorite.note = raw.note.trim().slice(0, 500);
  if (isFavoriteShortcutSlot(raw.shortcut)) favorite.shortcut = raw.shortcut;
  if (
    typeof raw.assetType === 'string' &&
    (raw.assetType === 'grid' ||
      raw.assetType === 'markdown-grid' ||
      raw.assetType === 'flashcards' ||
      raw.assetType === 'outline' ||
      raw.assetType === 'mindmap')
  )
    favorite.assetType = raw.assetType;
  return favorite;
}

/**
 * Validate a whole favorites list the way the service accepts it: every
 * record normalizes, paths are unique, and no two favorites claim the same
 * shortcut slot. Returns the normalized list, or null when the list is
 * not acceptable as a whole.
 */
export function validateFavoritesList(raw: unknown): VaultFavorite[] | null {
  if (!Array.isArray(raw)) return null;
  const favorites: VaultFavorite[] = [];
  const paths = new Set<string>();
  const slots = new Set<string>();
  for (const item of raw) {
    const favorite = normalizeFavorite(item);
    if (!favorite) return null;
    if (paths.has(favorite.path)) return null;
    paths.add(favorite.path);
    if (favorite.shortcut) {
      if (slots.has(favorite.shortcut)) return null;
      slots.add(favorite.shortcut);
    }
    favorites.push(favorite);
  }
  return favorites;
}

/** The next free order value for a favorite appended to this list. */
export function nextFavoriteOrder(favorites: VaultFavorite[]): number {
  return favorites.reduce((max, favorite) => Math.max(max, favorite.order), -1) + 1;
}
