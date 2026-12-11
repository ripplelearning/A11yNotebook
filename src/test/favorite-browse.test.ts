import { describe, expect, it } from 'vitest';
import {
  favoriteBrowseName,
  groupFavoriteBrowseEntries,
  stageBrowseFavorites,
} from '../shared/favorite-browse';
import type { VaultEntry, VaultFavorite } from '../shared/types';

const entry = (path: string, kind: VaultEntry['kind']): VaultEntry => ({
  name: path.split('/').at(-1)!,
  path,
  kind,
});

const library: VaultEntry[] = [
  entry('Research', 'notebook'),
  entry('Research/Desserts', 'notebook'),
  entry('Templates', 'notebook'),
  entry('Research/Plan.md', 'note'),
  entry('Inbox.md', 'note'),
  entry('Research/Budget.xlsx', 'attachment'),
  entry('Research/Example.url', 'link'),
  entry('Research/Article.webpage.html', 'webpage'),
  entry('Templates/Meeting.md', 'note'),
  entry('Templates/Work/Daily.md', 'note'),
  entry('Research/Scores.grid.md', 'note'),
  entry('Deck.cards.md', 'note'),
  entry('Map.outline.md', 'note'),
  entry('Ideas.mindmap.json', 'attachment'),
];

describe('favorite browse grouping', () => {
  it('groups every item type under its heading, in dialog order', () => {
    const groups = groupFavoriteBrowseEntries(library);
    expect(groups.map((group) => group.heading)).toEqual([
      'Notebooks',
      'Notes',
      'Files',
      'Links',
      'Webpages',
      'Templates',
      'Cognitive tools',
    ]);
    const labels = Object.fromEntries(
      groups.map((group) => [group.heading, group.items.map((item) => item.label)]),
    );
    expect(labels['Notebooks']).toEqual([
      'Research — Notebook — Library root',
      'Templates — Notebook — Library root',
      'Desserts — Notebook — Research',
    ]);
    expect(labels['Notes']).toEqual([
      'Inbox — Note — Library root',
      'Plan — Note — Research',
    ]);
    expect(labels['Files']).toEqual(['Budget — File — Research']);
    expect(labels['Links']).toEqual(['Example — Link — Research']);
    expect(labels['Webpages']).toEqual(['Article — Webpage — Research']);
    // Templates are the Templates screen's definition: nested flat,
    // folder spoken, and not also listed as notes.
    expect(labels['Templates']).toEqual([
      'Meeting — Template — Templates',
      'Daily — Template — Templates/Work',
    ]);
    // Cognitive tools carry their short type names, root assets included.
    expect(labels['Cognitive tools']).toEqual([
      'Deck — Flashcards — Library root',
      'Ideas — Mind map — Library root',
      'Map — Outline — Library root',
      'Scores — Grid — Research',
    ]);
  });

  it('records kind and asset type so opening returns to the right place', () => {
    const items = groupFavoriteBrowseEntries(library).flatMap((group) => group.items);
    const byPath = new Map(items.map((item) => [item.path, item]));
    expect(byPath.get('Research/Scores.grid.md')).toMatchObject({
      kind: 'note',
      assetType: 'markdown-grid',
      name: 'Scores',
    });
    expect(byPath.get('Deck.cards.md')).toMatchObject({ assetType: 'flashcards', name: 'Deck' });
    expect(byPath.get('Templates/Meeting.md')).toMatchObject({ kind: 'note', name: 'Meeting' });
    expect(byPath.get('Templates/Meeting.md')?.assetType).toBeUndefined();
    expect(byPath.get('Research/Article.webpage.html')).toMatchObject({
      kind: 'webpage',
      name: 'Article',
    });
  });

  it('a cognitive asset inside Templates is a cognitive tool, not a template', () => {
    const groups = groupFavoriteBrowseEntries([entry('Templates/Deck.cards.md', 'note')]);
    expect(groups.find((group) => group.heading === 'Templates')?.items).toEqual([]);
    expect(
      groups.find((group) => group.heading === 'Cognitive tools')?.items.map((item) => item.label),
    ).toEqual(['Deck — Flashcards — Templates']);
  });

  it('duplicate labels gain the full path so checkbox names stay unique', () => {
    const groups = groupFavoriteBrowseEntries([
      entry('Research/Plan.md', 'note'),
      entry('Research/Plan.txt', 'note'),
    ]);
    expect(groups.find((group) => group.heading === 'Notes')?.items.map((item) => item.label)).toEqual([
      'Plan — Note — Research (Research/Plan.md)',
      'Plan — Note — Research (Research/Plan.txt)',
    ]);
  });

  it('an empty library has seven empty groups', () => {
    const groups = groupFavoriteBrowseEntries([]);
    expect(groups).toHaveLength(7);
    expect(groups.every((group) => group.items.length === 0)).toBe(true);
  });

  it('strips one extension, compound first, never two', () => {
    expect(favoriteBrowseName(entry('Deck.cards.md', 'note'))).toBe('Deck');
    expect(favoriteBrowseName(entry('Plan.grid.md', 'note'))).toBe('Plan');
    expect(favoriteBrowseName(entry('Article.webpage.html', 'webpage'))).toBe('Article');
    expect(favoriteBrowseName(entry('my.note.md', 'note'))).toBe('my.note');
    expect(favoriteBrowseName(entry('archive.tar.gz', 'attachment'))).toBe('archive.tar');
    expect(favoriteBrowseName(entry('Research', 'notebook'))).toBe('Research');
  });
});

describe('staging browse selections', () => {
  const existing: VaultFavorite = {
    id: 'fav-1',
    path: 'Research/Plan.md',
    kind: 'note',
    name: 'Plan',
    shortcut: 'Alt+2',
    order: 0,
    created: '2026-12-08T00:00:00.000Z',
  };

  it('auto-assigns the lowest free slots in selection order and announces each', () => {
    const items = groupFavoriteBrowseEntries(library)
      .flatMap((group) => group.items)
      .filter((item) =>
        ['Inbox.md', 'Templates/Meeting.md', 'Deck.cards.md'].includes(item.path),
      );
    let id = 0;
    const { next, announcement } = stageBrowseFavorites(
      [existing],
      items,
      () => `new-${++id}`,
      () => '2026-12-11T00:00:00.000Z',
    );
    // Alt+2 is taken, so the staged adds take Alt+1, then Alt+3, Alt+4.
    expect(next.map((favorite) => [favorite.name, favorite.shortcut, favorite.order])).toEqual([
      ['Plan', 'Alt+2', 0],
      ['Inbox', 'Alt+1', 1],
      ['Meeting', 'Alt+3', 2],
      ['Deck', 'Alt+4', 3],
    ]);
    expect(next.find((favorite) => favorite.name === 'Deck')?.assetType).toBe('flashcards');
    expect(announcement).toBe(
      'Added Inbox to Favorites, shortcut Alt+1. ' +
        'Added Meeting to Favorites, shortcut Alt+3. ' +
        'Added Deck to Favorites, shortcut Alt+4. Choose Apply to save.',
    );
  });

  it('skips items already staged and adds without a shortcut when all ten are taken', () => {
    const full: VaultFavorite[] = [
      'Alt+1',
      'Alt+2',
      'Alt+3',
      'Alt+4',
      'Alt+5',
      'Alt+6',
      'Alt+7',
      'Alt+8',
      'Alt+9',
      'Alt+0',
    ].map((shortcut, index) => ({
      id: `fav-${index}`,
      path: `Note ${index}.md`,
      kind: 'note' as const,
      name: `Note ${index}`,
      shortcut,
      order: index,
      created: '2026-12-08T00:00:00.000Z',
    }));
    const items = groupFavoriteBrowseEntries([entry('Inbox.md', 'note'), entry('Note 0.md', 'note')])
      .flatMap((group) => group.items);
    const { next, announcement } = stageBrowseFavorites(
      full,
      items,
      () => 'new',
      () => '2026-12-11T00:00:00.000Z',
    );
    expect(next).toHaveLength(11);
    expect(next.at(-1)).toMatchObject({ name: 'Inbox', order: 10 });
    expect(next.at(-1)?.shortcut).toBeUndefined();
    expect(announcement).toBe('Added Inbox to Favorites. Choose Apply to save.');
  });
});
