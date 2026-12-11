// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createVaultService } from '../../electron/vault/service';

let temporaryDirectory = '';

async function openService() {
  temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'a11y-favorites-'));
  const service = createVaultService(temporaryDirectory);
  await service.initialize();
  return service;
}

afterEach(async () => {
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
});

describe('favorites service', () => {
  it('starts empty and adds a note favorite with its kind and default name', async () => {
    const service = await openService();
    expect(await service.getFavorites()).toEqual([]);
    await service.createNote('Research/Ideas.md');
    const favorites = await service.addFavorite('Research/Ideas.md');
    expect(favorites).toHaveLength(1);
    expect(favorites[0]).toMatchObject({ path: 'Research/Ideas.md', kind: 'note', name: 'Ideas' });
    expect(favorites[0].id).toBeTruthy();
    expect(favorites[0].order).toBe(0);
    expect(favorites[0].created).toBeTruthy();
  });

  it('adds any item type: notebook, link, webpage, file, and spreadsheet', async () => {
    const service = await openService();
    await service.createFolder('Research');
    await service.createNote('Research/Ideas.md');
    await writeFile(path.join(temporaryDirectory, 'Research', 'data.csv'), 'A,B\n1,2\n', 'utf8');
    await writeFile(
      path.join(temporaryDirectory, 'Research', 'Doc.url'),
      '[InternetShortcut]\nURL=https://example.com\n',
      'utf8',
    );
    const favorites = await service.addFavorite('Research');
    expect(favorites[0]).toMatchObject({ path: 'Research', kind: 'notebook', name: 'Research' });
    await service.addFavorite('Research/data.csv');
    await service.addFavorite('Research/Doc.url');
    const all = await service.getFavorites();
    expect(all.map((favorite) => [favorite.path, favorite.kind])).toEqual([
      ['Research', 'notebook'],
      ['Research/data.csv', 'attachment'],
      ['Research/Doc.url', 'link'],
    ]);
  });

  it('is idempotent per path and keeps the original favorite', async () => {
    const service = await openService();
    await service.createNote('Ideas.md');
    const first = await service.addFavorite('Ideas.md', 'My ideas');
    const second = await service.addFavorite('Ideas.md', 'Other name');
    expect(second).toEqual(first);
    expect(second[0].name).toBe('My ideas');
  });

  it('toggles a favorite off and on', async () => {
    const service = await openService();
    await service.createNote('Ideas.md');
    const added = await service.toggleFavorite('Ideas.md');
    expect(added).toHaveLength(1);
    const removed = await service.toggleFavorite('Ideas.md');
    expect(removed).toEqual([]);
    expect(await service.getFavorites()).toEqual([]);
  });

  it('rejects adding a favorite for a missing target', async () => {
    const service = await openService();
    await expect(service.addFavorite('Missing.md')).rejects.toThrow();
  });

  it('drops a favorite whose target was deleted', async () => {
    const service = await openService();
    await service.createNote('Ideas.md');
    await service.addFavorite('Ideas.md');
    await rm(path.join(temporaryDirectory, 'Ideas.md'));
    expect(await service.getFavorites()).toEqual([]);
  });

  it('updates name and note, and moves a claimed shortcut slot', async () => {
    const service = await openService();
    await service.createNote('A.md');
    await service.createNote('B.md');
    await service.addFavorite('A.md');
    await service.addFavorite('B.md');
    let favorites = await service.updateFavorite((await service.getFavorites())[0].id, {
      name: 'Alpha',
      note: 'Read weekly',
      shortcut: 'Alt+3',
    });
    expect(favorites[0]).toMatchObject({ name: 'Alpha', note: 'Read weekly', shortcut: 'Alt+3' });
    favorites = await service.updateFavorite(favorites[1].id, { shortcut: 'Alt+3' });
    expect(favorites.find((favorite) => favorite.path === 'B.md')).toMatchObject({ shortcut: 'Alt+3' });
    expect(favorites.find((favorite) => favorite.path === 'A.md')?.shortcut).toBeUndefined();
    favorites = await service.updateFavorite(favorites[1].id, { shortcut: '' });
    expect(favorites.find((favorite) => favorite.path === 'B.md')?.shortcut).toBeUndefined();
  });

  it('rejects an invalid shortcut slot', async () => {
    const service = await openService();
    await service.createNote('A.md');
    const favorites = await service.addFavorite('A.md');
    await expect(service.updateFavorite(favorites[0].id, { shortcut: 'Ctrl+3' })).rejects.toThrow(
      'Alt+0 through Alt+9',
    );
  });

  it('saves a staged list and rejects a list with a duplicate slot or a missing target', async () => {
    const service = await openService();
    await service.createNote('A.md');
    await service.createNote('B.md');
    await service.addFavorite('A.md');
    const favorites = await service.addFavorite('B.md');
    const staged = favorites.map((favorite) => ({ ...favorite }));
    staged[0].shortcut = 'Alt+1';
    staged[1].shortcut = 'Alt+2';
    staged.reverse();
    const saved = await service.saveFavorites(staged);
    expect(saved.map((favorite) => favorite.path)).toEqual(['B.md', 'A.md']);
    expect(saved[1].shortcut).toBe('Alt+1');
    const duplicateSlot = staged.map((favorite) => ({ ...favorite, shortcut: 'Alt+1' }));
    await expect(service.saveFavorites(duplicateSlot)).rejects.toThrow('invalid');
    const missingTarget = [...staged, { ...staged[0], id: 'other', path: 'Missing.md', shortcut: undefined }];
    await expect(service.saveFavorites(missingTarget)).rejects.toThrow('no longer exists');
  });

  it('rewrites favorite paths and the auto-derived name on rename', async () => {
    const service = await openService();
    await service.createFolder('Research');
    await service.createNote('Research/Ideas.md');
    await service.addFavorite('Research/Ideas.md');
    await service.addFavorite('Research');
    await service.renameEntry('Research', 'Study');
    const favorites = await service.getFavorites();
    expect(favorites.map((favorite) => [favorite.path, favorite.name])).toEqual([
      ['Study/Ideas.md', 'Ideas'],
      ['Study', 'Study'],
    ]);
  });

  it('keeps a custom name on rename', async () => {
    const service = await openService();
    await service.createNote('Ideas.md');
    const favorites = await service.addFavorite('Ideas.md', 'My ideas');
    await service.renameEntry('Ideas.md', 'Thoughts.md');
    const next = await service.getFavorites();
    expect(next[0]).toMatchObject({ path: 'Thoughts.md', name: 'My ideas' });
    expect(next[0].id).toBe(favorites[0].id);
  });

  it('stores a cognitive-tool asset type on the record', async () => {
    const service = await openService();
    await service.createNote('Deck.cards.md');
    const favorites = await service.addFavorite('Deck.cards.md', undefined, undefined, 'flashcards');
    expect(favorites[0]).toMatchObject({ kind: 'note', assetType: 'flashcards' });
  });

  it('derives the asset type and name from the path on every add path', async () => {
    const service = await openService();
    await service.createNote('Recipes/Plan.grid.md');
    // No asset type passed, as the grid context menu and toggle do.
    const favorites = await service.addFavorite('Recipes/Plan.grid.md');
    expect(favorites[0]).toMatchObject({ name: 'Plan', assetType: 'markdown-grid' });
    await service.createNote('Deck.cards.md');
    const toggled = await service.toggleFavorite('Deck.cards.md');
    expect(toggled.at(-1)).toMatchObject({ name: 'Deck', assetType: 'flashcards' });
  });

  it('never stores a csv favorite as a Grid', async () => {
    const service = await openService();
    await writeFile(path.join(temporaryDirectory, 'Budget.csv'), 'A,B\n1,2\n', 'utf8');
    const favorites = await service.addFavorite('Budget.csv', undefined, undefined, 'grid');
    expect(favorites[0]).toMatchObject({ name: 'Budget', kind: 'attachment' });
    expect(favorites[0].assetType).toBeUndefined();
  });
});
