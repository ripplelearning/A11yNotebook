import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AssetsWorkspace from '../renderer/features/assets/AssetsWorkspace';
import GridEditor from '../renderer/features/assets/GridEditor';
import NotesFilesScreen from '../renderer/features/screens/NotesFilesScreen';
import { cognitiveAssetInfoForPath, isRootCognitiveAssetPath, libraryItemDisplayName } from '../shared/assets';
import { favoriteTypeLabel } from '../shared/favorites';
import { importAsOptions } from '../shared/import-types';
import type { NotebookBridge } from '../shared/bridge';
import type { VaultEntry, VaultFavorite } from '../shared/types';
import { vaultExtensions } from './vault-extensions';

afterEach(() => {
  delete window.a11yNotebook;
});

const LOCATIONS = [
  { path: '', label: 'Library root' },
  { path: 'Recipes', label: 'Recipes' },
  { path: 'Recipes/Desserts', label: 'Recipes/Desserts' },
  { path: 'Templates', label: 'Templates' },
];

function setupWorkspace() {
  const vault = vaultExtensions();
  vault.createAsset.mockResolvedValue({ name: 'Library', path: '/library', entries: [] });
  vault.readAsset.mockImplementation(async (path: string) => ({
    path,
    type: path.endsWith('.cards.md') ? 'flashcards' : 'markdown-grid',
    content: path.endsWith('.cards.md') ? 'Question :: Answer\n' : '| Column 1 | Column 2 |\n| --- | --- |\n| | |\n',
  }));
  window.a11yNotebook = { vault } as unknown as NotebookBridge;
  const announce = vi.fn();
  render(
    <AssetsWorkspace
      paths={[]}
      refresh={vi.fn(async () => undefined)}
      announce={announce}
      onDirty={vi.fn()}
      onBusy={vi.fn()}
      saveLocations={LOCATIONS}
      defaultSaveLocation="Recipes"
    />,
  );
  return { vault, announce };
}

describe('cognitive tool type identity (1.9.38 Area G)', () => {
  it('names Grid and Flashcards from the path, and never calls a csv a Grid', () => {
    expect(cognitiveAssetInfoForPath('Recipes/Plan.grid.md')).toMatchObject({
      assetType: 'markdown-grid',
      typeLabel: 'Grid',
      extension: '.grid.md',
      name: 'Plan',
    });
    expect(cognitiveAssetInfoForPath('Recipes/Deck.cards.md')).toMatchObject({
      assetType: 'flashcards',
      typeLabel: 'Flashcards',
      name: 'Deck',
    });
    expect(cognitiveAssetInfoForPath('Recipes/Budget.csv')).toBeNull();
    expect(libraryItemDisplayName('Recipes/Plan.grid.md')).toBe('Plan');
    expect(isRootCognitiveAssetPath('Plan.grid.md')).toBe(true);
    expect(isRootCognitiveAssetPath('Recipes/Plan.grid.md')).toBe(false);
    expect(isRootCognitiveAssetPath('Budget.csv')).toBe(false);
  });

  it('labels favorites from the path, including legacy records', () => {
    const favorite = (patch: Partial<VaultFavorite>): VaultFavorite => ({
      id: '1',
      path: 'Ideas.md',
      kind: 'note',
      name: 'Ideas',
      order: 0,
      created: '2026-12-11T00:00:00.000Z',
      ...patch,
    });
    expect(favoriteTypeLabel(favorite({ path: 'Recipes/Plan.grid.md' }))).toBe('Grid');
    expect(favoriteTypeLabel(favorite({ path: 'Recipes/Deck.cards.md' }))).toBe('Flashcards');
    // A Grid sheet made as .csv by an earlier version is a spreadsheet now.
    expect(favoriteTypeLabel(favorite({ path: 'Budget.csv', kind: 'attachment', assetType: 'grid' }))).toBe('CSV');
  });

  it('imports a Grid as a Grid, keeping its compound extension', () => {
    expect(importAsOptions('Plan.grid.md')).toEqual([
      {
        type: 'other',
        label: 'Grid',
        description: 'Keep it as a cognitive tool: it opens as Grid in Cognitive Tools.',
        extension: '.grid.md',
      },
    ]);
    expect(importAsOptions('Deck.cards.md')[0]).toMatchObject({ label: 'Flashcards', extension: '.cards.md' });
    expect(importAsOptions('Budget.csv')[0]).toMatchObject({ type: 'spreadsheet', label: 'Spreadsheet' });
  });
});

describe('creating a cognitive tool with a save location', () => {
  it('creates a Grid as .grid.md in the preselected current notebook', async () => {
    const { vault, announce } = setupWorkspace();
    expect(screen.getByRole('combobox', { name: 'Save in' })).toHaveValue('Recipes');
    expect(
      within(screen.getByRole('combobox', { name: 'New asset type' }))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Outline', 'Mind map', 'Flashcards', 'Grid']);
    fireEvent.change(screen.getByRole('combobox', { name: 'New asset type' }), {
      target: { value: 'markdown-grid' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'New asset name' }), { target: { value: 'Plan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create asset' }));
    await waitFor(() =>
      expect(vault.createAsset).toHaveBeenCalledWith(
        'Recipes/Plan.grid.md',
        '| Column 1 | Column 2 |\n| --- | --- |\n| | |\n',
      ),
    );
    expect(announce).toHaveBeenCalledWith('Created Grid "Plan" in Recipes.');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Asset file' })).toHaveFocus());
  });

  it.each([
    ['Templates', 'Templates/Deck.cards.md', 'Created Flashcards "Deck" in Templates.'],
    ['', 'Deck.cards.md', 'Created Flashcards "Deck" at the library root.'],
    ['Recipes/Desserts', 'Recipes/Desserts/Deck.cards.md', 'Created Flashcards "Deck" in Recipes/Desserts.'],
  ])('saves Flashcards in %s when chosen', async (location, path, announcement) => {
    const { vault, announce } = setupWorkspace();
    fireEvent.change(screen.getByRole('combobox', { name: 'New asset type' }), {
      target: { value: 'flashcards' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'New asset name' }), { target: { value: 'Deck' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Save in' }), { target: { value: location } });
    fireEvent.click(screen.getByRole('button', { name: 'Create asset' }));
    await waitFor(() => expect(vault.createAsset).toHaveBeenCalledWith(path, 'Question :: Answer\n'));
    expect(announce).toHaveBeenCalledWith(announcement);
  });
});

describe('Notes and Files grid presence', () => {
  const entries: VaultEntry[] = [
    {
      name: 'Recipes',
      path: 'Recipes',
      kind: 'notebook',
      children: [
        { name: 'Plan.grid.md', path: 'Recipes/Plan.grid.md', kind: 'note', provenance: 'created' },
        { name: 'Deck.cards.md', path: 'Recipes/Deck.cards.md', kind: 'note', provenance: 'created' },
        { name: 'Budget.csv', path: 'Recipes/Budget.csv', kind: 'attachment', provenance: 'created' },
      ],
    },
    { name: 'Loose.grid.md', path: 'Loose.grid.md', kind: 'note', provenance: 'created' },
  ];

  it('shows Grid and Flashcards types, csv as CSV, and root tools in their own grid with a move offer', () => {
    const onMove = vi.fn();
    const onDismiss = vi.fn();
    render(
      <NotesFilesScreen
        entries={entries}
        hasLibrary
        notebookPath="Recipes"
        selectedPath={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        rootAssetMoveOffer={{ onMove, onDismiss }}
      />,
    );
    const grid = screen.getByRole('grid', { name: 'Notes and files' });
    expect(within(grid).getByRole('gridcell', { name: 'Grid' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: 'Flashcards' })).toBeInTheDocument();
    expect(within(grid).getByRole('gridcell', { name: 'CSV' })).toBeInTheDocument();
    const rootGrid = screen.getByRole('grid', { name: 'Library root cognitive tools' });
    expect(within(rootGrid).getByRole('gridcell', { name: 'Loose.grid.md' })).toBeInTheDocument();
    expect(within(rootGrid).getByRole('gridcell', { name: 'Grid' })).toBeInTheDocument();
    expect(screen.getByText(/1 cognitive tool is at the library root, in no notebook/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep at the library root' }));
    expect(onDismiss).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Move it to a notebook…' }));
    expect(onMove).toHaveBeenCalledOnce();
  });

  it('keeps root tools grid-visible after the offer is declined', () => {
    render(
      <NotesFilesScreen
        entries={entries}
        hasLibrary
        notebookPath="Recipes"
        selectedPath={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByRole('grid', { name: 'Library root cognitive tools' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep at the library root' })).not.toBeInTheDocument();
  });
});

describe('Grid header assignment', () => {
  it('Alt+Shift+C and Alt+Shift+R assign headers and announce them', () => {
    const announce = vi.fn();
    const onHeaderOverridesChange = vi.fn();
    render(
      <GridEditor
        value={{
          columns: ['Name', 'Count'],
          rows: [
            ['Alpha', '1'],
            ['Beta', '2'],
          ],
        }}
        onChange={vi.fn()}
        format="markdown"
        announce={announce}
        onHeaderOverridesChange={onHeaderOverridesChange}
      />,
    );
    const beta = screen.getByRole('gridcell', { name: 'Beta' });
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'C', code: 'KeyC', altKey: true, shiftKey: true });
    expect(onHeaderOverridesChange).toHaveBeenLastCalledWith({ row: 2 });
    expect(announce).toHaveBeenLastCalledWith('Row 3 is now the header row.');
    expect(screen.getByRole('columnheader', { name: 'Beta' })).toBeInTheDocument();
    expect(beta).toHaveFocus();

    const two = screen.getByRole('columnheader', { name: '2' });
    act(() => two.focus());
    fireEvent.keyDown(two, { key: 'R', code: 'KeyR', altKey: true, shiftKey: true });
    expect(onHeaderOverridesChange).toHaveBeenLastCalledWith({ row: 2, column: 1 });
    expect(announce).toHaveBeenLastCalledWith('Column B is now the header column.');
    expect(screen.getByRole('rowheader', { name: '1' })).toBeInTheDocument();
  });

  it('does nothing while editing a cell', () => {
    const announce = vi.fn();
    render(
      <GridEditor
        value={{ columns: ['Name'], rows: [['Alpha']] }}
        onChange={vi.fn()}
        format="markdown"
        announce={announce}
      />,
    );
    const alpha = screen.getByRole('gridcell', { name: 'Alpha' });
    act(() => alpha.focus());
    fireEvent.keyDown(alpha, { key: 'Enter' });
    const editor = screen.getByRole('textbox', { name: 'Edit row 1, column 1' });
    fireEvent.keyDown(editor, { key: 'C', code: 'KeyC', altKey: true, shiftKey: true });
    expect(announce).not.toHaveBeenCalled();
    expect(screen.getByRole('columnheader', { name: 'Column 1: Name' })).toBeInTheDocument();
  });
});
