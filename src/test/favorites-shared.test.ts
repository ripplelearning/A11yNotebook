import { describe, expect, it } from 'vitest';
import {
  FAVORITE_SHORTCUT_SLOTS,
  favoriteTypeLabel,
  isFavoriteShortcutSlot,
  nextFavoriteOrder,
  normalizeFavorite,
  sortFavorites,
  validateFavoritesList,
} from '../shared/favorites';
import type { VaultFavorite } from '../shared/types';

const favorite = (patch: Partial<VaultFavorite> = {}): VaultFavorite => ({
  id: '1',
  path: 'Ideas.md',
  kind: 'note',
  name: 'Ideas',
  order: 0,
  created: '2026-12-08T00:00:00.000Z',
  ...patch,
});

describe('favorites shared helpers', () => {
  it('offers exactly the Alt+0..Alt+9 slots', () => {
    expect(FAVORITE_SHORTCUT_SLOTS).toEqual([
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
    ]);
    expect(isFavoriteShortcutSlot('Alt+3')).toBe(true);
    expect(isFavoriteShortcutSlot('Ctrl+3')).toBe(false);
    expect(isFavoriteShortcutSlot('Alt+10')).toBe(false);
  });

  it('labels every target type, including cognitive-tool assets', () => {
    expect(favoriteTypeLabel(favorite())).toBe('Note');
    expect(favoriteTypeLabel(favorite({ kind: 'notebook' }))).toBe('Notebook');
    expect(favoriteTypeLabel(favorite({ kind: 'attachment' }))).toBe('File');
    expect(favoriteTypeLabel(favorite({ kind: 'link' }))).toBe('Link');
    expect(favoriteTypeLabel(favorite({ kind: 'webpage' }))).toBe('Webpage');
    expect(favoriteTypeLabel(favorite({ assetType: 'grid' }))).toBe('Grid');
    expect(favoriteTypeLabel(favorite({ assetType: 'markdown-grid' }))).toBe('Grid');
    expect(favoriteTypeLabel(favorite({ assetType: 'flashcards' }))).toBe('Flashcards');
    expect(favoriteTypeLabel(favorite({ assetType: 'outline' }))).toBe('Outline');
    expect(favoriteTypeLabel(favorite({ assetType: 'mindmap' }))).toBe('Mind map');
  });

  it('sorts by order then creation time', () => {
    const later = favorite({ id: '2', order: 0, created: '2026-12-08T01:00:00.000Z' });
    const earlier = favorite({ id: '1', order: 0, created: '2026-12-08T00:00:00.000Z' });
    const third = favorite({ id: '3', order: 1, created: '2026-12-07T00:00:00.000Z' });
    expect(sortFavorites([third, later, earlier]).map((item) => item.id)).toEqual(['1', '2', '3']);
  });

  it('normalizes a raw record and drops malformed ones', () => {
    expect(normalizeFavorite(favorite({ name: '  Ideas  ', note: '  weekly  ' }))).toMatchObject({
      name: 'Ideas',
      note: 'weekly',
    });
    expect(normalizeFavorite(favorite({ shortcut: 'Ctrl+3' }))).toMatchObject({ name: 'Ideas' });
    expect(normalizeFavorite(favorite({ shortcut: 'Ctrl+3' }))?.shortcut).toBeUndefined();
    expect(normalizeFavorite({ id: '1', path: 'A.md' })).toBeNull();
    expect(normalizeFavorite({ ...favorite(), kind: 'folder' })).toBeNull();
    expect(normalizeFavorite(null)).toBeNull();
  });

  it('validates a whole list: unique paths and unique slots', () => {
    const list = [favorite(), favorite({ id: '2', path: 'B.md', order: 1, shortcut: 'Alt+1' })];
    expect(validateFavoritesList(list)).toHaveLength(2);
    expect(validateFavoritesList([favorite(), favorite({ id: '2', path: 'Ideas.md' })])).toBeNull();
    expect(
      validateFavoritesList([
        favorite({ shortcut: 'Alt+1' }),
        favorite({ id: '2', path: 'B.md', order: 1, shortcut: 'Alt+1' }),
      ]),
    ).toBeNull();
    expect(validateFavoritesList({})).toBeNull();
  });

  it('computes the next order value', () => {
    expect(nextFavoriteOrder([])).toBe(0);
    expect(nextFavoriteOrder([favorite({ order: 2 }), favorite({ order: 5 })])).toBe(6);
  });
});
