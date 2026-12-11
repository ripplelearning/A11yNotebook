// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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

describe('favorites auto-assignment, staged adds, and backfill', () => {
  it('auto-assigns Alt+1, Alt+2 on add and reuses a freed slot', async () => {
    const service = await openService();
    await service.createNote('A.md');
    await service.createNote('B.md');
    await service.createNote('C.md');
    expect((await service.addFavorite('A.md'))[0].shortcut).toBe('Alt+1');
    const two = await service.addFavorite('B.md');
    expect(two.find((favorite) => favorite.path === 'B.md')?.shortcut).toBe('Alt+2');
    await service.toggleFavorite('A.md');
    const three = await service.addFavorite('C.md');
    expect(three.find((favorite) => favorite.path === 'C.md')?.shortcut).toBe('Alt+1');
    expect(new Set(three.map((favorite) => favorite.shortcut)).size).toBe(three.length);
  });

  it('adds an eleventh favorite without a shortcut when all ten slots are taken', async () => {
    const service = await openService();
    for (let index = 0; index < 11; index += 1) {
      await service.createNote(`N${index}.md`);
      await service.addFavorite(`N${index}.md`);
    }
    const favorites = await service.getFavorites();
    expect(favorites).toHaveLength(11);
    expect(favorites.map((favorite) => favorite.shortcut)).toEqual([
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
      undefined,
    ]);
  });

  it('saves a staged favorite that is new to the list when its target exists', async () => {
    // Her Manage-dialog steps: stage an add, then Apply. The staged
    // record is not in the old favorites list, but its target exists,
    // so the save must accept it (and recompute its kind).
    const service = await openService();
    await service.createFolder('Research');
    await service.createNote('Research/Plan.md');
    const staged = [
      {
        id: 'staged-1',
        path: 'Research/Plan.md',
        kind: 'attachment' as const,
        name: 'Plan',
        shortcut: 'Alt+1',
        order: 0,
        created: '2026-12-11T00:00:00.000Z',
      },
    ];
    const saved = await service.saveFavorites(staged);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ path: 'Research/Plan.md', kind: 'note', shortcut: 'Alt+1' });
    expect(await service.getFavorites()).toEqual(saved);
  });

  it('derives the asset type from the path for staged adds on save', async () => {
    // Manage-dialog staged adds: the path settles the type, as on the
    // direct add path — a '.grid.md' row is a Grid even when the
    // staged record carried no type, and a '.csv' row never keeps a
    // stale 'grid' type.
    const service = await openService();
    await service.createFolder('Recipes');
    await service.createNote('Recipes/Plan.grid.md');
    await writeFile(path.join(temporaryDirectory, 'Budget.csv'), 'A,B\n1,2\n', 'utf8');
    const staged = [
      {
        id: 'staged-grid',
        path: 'Recipes/Plan.grid.md',
        kind: 'note' as const,
        name: 'Plan',
        shortcut: 'Alt+1',
        order: 0,
        created: '2026-12-11T00:00:00.000Z',
      },
      {
        id: 'staged-csv',
        path: 'Budget.csv',
        kind: 'attachment' as const,
        name: 'Budget',
        assetType: 'grid',
        shortcut: 'Alt+2',
        order: 1,
        created: '2026-12-11T00:00:00.000Z',
      },
    ];
    const saved = await service.saveFavorites(staged);
    expect(saved.find((favorite) => favorite.path === 'Recipes/Plan.grid.md')).toMatchObject({
      assetType: 'markdown-grid',
      shortcut: 'Alt+1',
    });
    const csv = saved.find((favorite) => favorite.path === 'Budget.csv');
    expect(csv).toMatchObject({ kind: 'attachment', shortcut: 'Alt+2' });
    expect(csv?.assetType).toBeUndefined();
  });

  it('backfills existing shortcut-less favorites on first access and persists it', async () => {
    const service = await openService();
    await service.createNote('A.md');
    await service.createNote('B.md');
    await service.createNote('C.md');
    // A pre-auto-assignment favorites file: B already holds Alt+2, C
    // was deliberately left without a shortcut.
    const seeded = [
      { id: 'a', path: 'A.md', kind: 'note', name: 'A', order: 0, created: '2026-12-08T00:00:00.000Z' },
      {
        id: 'b',
        path: 'B.md',
        kind: 'note',
        name: 'B',
        shortcut: 'Alt+2',
        order: 1,
        created: '2026-12-08T00:00:00.000Z',
      },
      {
        id: 'c',
        path: 'C.md',
        kind: 'note',
        name: 'C',
        noShortcut: true,
        order: 2,
        created: '2026-12-08T00:00:00.000Z',
      },
    ];
    await mkdir(path.join(temporaryDirectory, '.a11ynotebook'), { recursive: true });
    await writeFile(
      path.join(temporaryDirectory, '.a11ynotebook', 'favorites.json'),
      JSON.stringify(seeded, null, 2),
      'utf8',
    );
    const favorites = await service.getFavorites();
    expect(favorites.find((favorite) => favorite.id === 'a')?.shortcut).toBe('Alt+1');
    expect(favorites.find((favorite) => favorite.id === 'b')?.shortcut).toBe('Alt+2');
    expect(favorites.find((favorite) => favorite.id === 'c')?.shortcut).toBeUndefined();
    const persisted = JSON.parse(
      await readFile(path.join(temporaryDirectory, '.a11ynotebook', 'favorites.json'), 'utf8'),
    ) as Array<{ id: string; shortcut?: string }>;
    expect(persisted.find((favorite) => favorite.id === 'a')?.shortcut).toBe('Alt+1');
  });

  it('keeps an explicitly cleared shortcut cleared across reads', async () => {
    const service = await openService();
    await service.createNote('A.md');
    const added = await service.addFavorite('A.md');
    expect(added[0].shortcut).toBe('Alt+1');
    await service.updateFavorite(added[0].id, { shortcut: '' });
    expect((await service.getFavorites())[0].shortcut).toBeUndefined();
  });
});
