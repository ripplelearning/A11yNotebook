import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AssetsWorkspace from '../renderer/features/assets/AssetsWorkspace';
import GridEditor from '../renderer/features/assets/GridEditor';
import type { GridData } from '../shared/assets';
import type { NotebookBridge } from '../shared/bridge';
import { vaultExtensions } from './vault-extensions';

// 1.9.42 Area C: Ctrl+S saves a Cognitive Tools Grid (committing an
// open cell edit first, with an explicit announcement when clean,
// busy, or blocked by a recovered draft), and Enter from the cell
// editor lands in the first column of the next row, like navigation
// Enter already did.

const GRID_SOURCE = '| Name | Count | City |\n| --- | --- | --- |\n| Beta | 2 | York |\n| Alpha | 1 | Bath |\n';
const INITIAL: GridData = {
  columns: ['Name', 'Count', 'City'],
  rows: [
    ['Beta', '2', 'York'],
    ['Alpha', '1', 'Bath'],
  ],
};

afterEach(() => {
  delete window.a11yNotebook;
});

function setupWorkspace(options: { recoveryDraft?: boolean; refresh?: () => Promise<void> } = {}) {
  const vault = vaultExtensions();
  vault.readAsset.mockResolvedValue({ path: 'Plan.grid.md', type: 'markdown-grid', content: GRID_SOURCE });
  const readAssetDraft = vi.fn(async () => ({
    enabled: true,
    token: 'session',
    draft: options.recoveryDraft
      ? {
          path: 'Plan.grid.md',
          type: 'markdown-grid',
          revision: 'revision',
          updatedAt: '12/28/2026',
          expiresAt: '01/04/2027',
          baselineHash: 'hash',
          baselineContent: GRID_SOURCE,
          content: GRID_SOURCE,
        }
      : null,
  }));
  window.a11yNotebook = { vault: { ...vault, readAssetDraft } } as unknown as NotebookBridge;
  const announce = vi.fn();
  const onDirty = vi.fn();
  const assetSaveRef = { current: null as (() => Promise<void>) | null };
  render(
    <AssetsWorkspace
      paths={['Plan.grid.md']}
      initialPath="Plan.grid.md"
      refresh={options.refresh ?? vi.fn(async () => undefined)}
      announce={announce}
      onDirty={onDirty}
      onBusy={vi.fn()}
      assetSaveRef={assetSaveRef}
    />,
  );
  return { vault, announce, onDirty, assetSaveRef };
}

async function openGrid() {
  const beta = await screen.findByRole('gridcell', { name: 'Beta, row 1, column 1' });
  await waitFor(() =>
    expect(screen.getByRole('grid', { name: 'Editable grid' })).toHaveAttribute('aria-readonly', 'false'),
  );
  return beta;
}

describe('Grid Ctrl+S (save-current)', () => {
  it('announces already saved when clean and writes nothing', async () => {
    const { vault, announce, assetSaveRef } = setupWorkspace();
    await openGrid();
    await act(async () => {
      await assetSaveRef.current!();
    });
    expect(announce).toHaveBeenCalledWith('Grid "Plan" is already saved.');
    expect(vault.saveAsset).not.toHaveBeenCalled();
  });

  it('announces already saved when the edit was typed back to the saved text', async () => {
    const { vault, announce, onDirty, assetSaveRef } = setupWorkspace();
    const beta = await openGrid();
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'Edit row 1, column 1' });
    fireEvent.change(editor, { target: { value: 'Gamma' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    const gamma = screen.getByRole('gridcell', { name: 'Gamma, row 1, column 1' });
    act(() => gamma.focus());
    fireEvent.keyDown(gamma, { key: 'F2' });
    const editorAgain = screen.getByRole('textbox', { name: 'Edit row 1, column 1' });
    fireEvent.change(editorAgain, { target: { value: 'Beta' } });
    fireEvent.keyDown(editorAgain, { key: 'Enter' });
    // The dirty flag is set, but the content equals the saved file:
    // Ctrl+S must say already saved, not rewrite identical content.
    expect(onDirty).toHaveBeenLastCalledWith(true);
    await act(async () => {
      await assetSaveRef.current!();
    });
    expect(announce).toHaveBeenCalledWith('Grid "Plan" is already saved.');
    expect(vault.saveAsset).not.toHaveBeenCalled();
    expect(onDirty).toHaveBeenLastCalledWith(false);
  });

  it('saves a dirty grid and announces the existing saved message', async () => {
    const { vault, announce, onDirty, assetSaveRef } = setupWorkspace();
    const beta = await openGrid();
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'Edit row 1, column 1' });
    fireEvent.change(editor, { target: { value: 'Gamma' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(onDirty).toHaveBeenLastCalledWith(true);
    await act(async () => {
      await assetSaveRef.current!();
    });
    expect(vault.saveAsset).toHaveBeenCalledWith(
      'Plan.grid.md',
      expect.stringContaining('| Gamma | 2 | York |'),
      GRID_SOURCE,
    );
    expect(announce).toHaveBeenCalledWith('Grid "Plan" saved.');
    expect(onDirty).toHaveBeenLastCalledWith(false);
  });

  it('commits an open cell edit before saving, so the typed text is written', async () => {
    const { vault, announce, assetSaveRef } = setupWorkspace();
    const beta = await openGrid();
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'Edit row 1, column 1' });
    fireEvent.change(editor, { target: { value: 'Gamma' } });
    // The edit is still open and the grid was clean before it: the
    // save must commit first and write Gamma, not the old Beta.
    await act(async () => {
      await assetSaveRef.current!();
    });
    expect(vault.saveAsset).toHaveBeenCalledWith(
      'Plan.grid.md',
      expect.stringContaining('| Gamma | 2 | York |'),
      GRID_SOURCE,
    );
    expect(screen.queryByRole('textbox', { name: 'Edit row 1, column 1' })).not.toBeInTheDocument();
    // Concise default: Gamma is in the automatic header column, so
    // its name is the value and its row.
    expect(screen.getByRole('gridcell', { name: 'Gamma, row 1' })).toHaveFocus();
    expect(announce).toHaveBeenCalledWith('Grid "Plan" saved.');
  });

  it('announces cannot-save while a recovered draft is waiting', async () => {
    const { vault, announce, assetSaveRef } = setupWorkspace({ recoveryDraft: true });
    await screen.findByRole('heading', { name: 'Recover unsaved asset changes' });
    await act(async () => {
      await assetSaveRef.current!();
    });
    expect(announce).toHaveBeenCalledWith('Cannot save Grid "Plan" yet: restore or discard the recovered draft first.');
    expect(vault.saveAsset).not.toHaveBeenCalled();
  });

  it('announces already saved for a Ctrl+S in the tail of a save, while the refresh still holds busy', async () => {
    // The write lands, then refresh hangs: busy stays true and the
    // dirty flag has cleared. A second Ctrl+S here heard "it is
    // busy" (or wrote again) on Ubuntu CI; it is clean and must
    // say already saved, with no second write.
    let releaseRefresh: () => void = () => undefined;
    const refresh = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseRefresh = resolve;
        }),
    );
    const { vault, announce, assetSaveRef } = setupWorkspace({ refresh });
    const beta = await openGrid();
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'Delete' });
    let firstSave: Promise<void> | undefined;
    act(() => {
      firstSave = assetSaveRef.current!();
    });
    await waitFor(() => expect(vault.saveAsset).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    await act(async () => {
      await assetSaveRef.current!();
    });
    expect(announce).toHaveBeenCalledWith('Grid "Plan" is already saved.');
    expect(vault.saveAsset).toHaveBeenCalledTimes(1);
    await act(async () => {
      releaseRefresh();
      await firstSave;
    });
    expect(announce).toHaveBeenCalledWith('Grid "Plan" saved.');
  });

  it('announces already saved while a save of the same content is in flight (1.9.44)', async () => {
    // The in-flight write carries exactly the current content, so
    // the second press is already saved, and the first save's
    // "saved" must not supersede that wording when it lands.
    const { vault, announce, assetSaveRef } = setupWorkspace();
    const beta = await openGrid();
    let releaseSave: () => void = () => undefined;
    vault.saveAsset.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          releaseSave = () => resolve(undefined);
        }),
    );
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'Delete' });
    let firstSave: Promise<void> | undefined;
    act(() => {
      firstSave = assetSaveRef.current!();
    });
    await act(async () => {
      await assetSaveRef.current!();
    });
    expect(announce).toHaveBeenCalledWith('Grid "Plan" is already saved.');
    await act(async () => {
      releaseSave();
      await firstSave;
    });
    expect(announce).not.toHaveBeenCalledWith('Grid "Plan" saved.');
  });
});

function GridHarness({ announce }: { announce?: (message: string) => void }) {
  const [value, setValue] = useState<GridData>(INITIAL);
  return <GridEditor headerSpeech="standard" value={value} onChange={setValue} announce={announce} format="markdown" />;
}

describe('Grid Enter from the cell editor', () => {
  it('commits and moves to the first column of the next row', () => {
    render(<GridHarness />);
    const count = screen.getByRole('gridcell', { name: '2' });
    act(() => count.focus());
    fireEvent.keyDown(count, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'Edit row 1, column 2' });
    fireEvent.change(editor, { target: { value: '5' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(screen.getByRole('gridcell', { name: '5' })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'Alpha' })).toHaveFocus();
  });

  it('grows a row at the bottom without a growth announcement, and undoes edit and growth as one step', async () => {
    const announce = vi.fn();
    render(<GridHarness announce={announce} />);
    const bath = screen.getByRole('gridcell', { name: 'Bath' });
    act(() => bath.focus());
    fireEvent.keyDown(bath, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'Edit row 2, column 3' });
    fireEvent.change(editor, { target: { value: 'Bath2' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(screen.getByRole('grid')).toHaveAttribute('aria-rowcount', '4');
    expect(document.activeElement).toHaveAttribute('data-row', '3');
    expect(document.activeElement).toHaveAttribute('data-column', '0');
    // 1.9.44: suppressed so it cannot race the landing readout.
    expect(announce).not.toHaveBeenCalledWith('Row 4 added.');
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(screen.getByRole('grid')).toHaveAttribute('aria-rowcount', '3');
    expect(screen.getByRole('gridcell', { name: 'Bath' })).toBeInTheDocument();
    expect(screen.queryByRole('gridcell', { name: 'Bath2' })).not.toBeInTheDocument();
  });

  it('lets Ctrl+S from the cell editor reach the app save command', () => {
    const onKeyDown = vi.fn();
    function Wrapper() {
      const [value, setValue] = useState<GridData>(INITIAL);
      return (
        <div onKeyDown={onKeyDown}>
          <GridEditor headerSpeech="standard" value={value} onChange={setValue} format="markdown" />
        </div>
      );
    }
    render(<Wrapper />);
    const beta = screen.getByRole('rowheader', { name: 'Beta' });
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'Edit row 1, column 1' });
    onKeyDown.mockClear();
    fireEvent.keyDown(editor, { key: 's', ctrlKey: true });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    // Other editor keys still stop here.
    onKeyDown.mockClear();
    fireEvent.keyDown(editor, { key: 'a', ctrlKey: true });
    expect(onKeyDown).not.toHaveBeenCalled();
  });
});
