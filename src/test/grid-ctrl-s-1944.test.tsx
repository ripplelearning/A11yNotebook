import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AssetsWorkspace from '../renderer/features/assets/AssetsWorkspace';
import AttachmentView from '../renderer/features/previews/AttachmentView';
import type { NotebookBridge } from '../shared/bridge';
import type { SpreadsheetWorkbook } from '../shared/spreadsheet';
import { vaultExtensions } from './vault-extensions';

// 1.9.44 Area C: Grid Ctrl+S spoke nothing when the grid was opened
// from Notes and Files, and save confirmations intermittently landed
// with the wrong wording. The routing fix (Ctrl+S reaches the open
// asset from any view) is covered end to end in
// e2e/grid-save-enter-1942.spec.ts; these tests pin the confirmation
// path: saved / already saved / cannot save go through the polite
// confirmation announcer (~450 ms), not the 50 ms status announcer a
// later command cancels, and "saved" is announced when the write
// lands — before the refresh tail — so a Ctrl+S in that tail queues
// "already saved" after it and is the last word. The spreadsheet
// preview had the same silence when clean; it announces too.

const GRID_SOURCE = '| Name | Count | City |\n| --- | --- | --- |\n| Beta | 2 | York |\n| Alpha | 1 | Bath |\n';

afterEach(() => {
  delete window.a11yNotebook;
  vi.unstubAllGlobals();
});

function setupWorkspace(options: { refresh?: () => Promise<void> } = {}) {
  const vault = vaultExtensions();
  vault.readAsset.mockResolvedValue({ path: 'Plan.grid.md', type: 'markdown-grid', content: GRID_SOURCE });
  const readAssetDraft = vi.fn(async () => ({ enabled: true, token: 'token', draft: null }));
  window.a11yNotebook = { vault: { ...vault, readAssetDraft } } as unknown as NotebookBridge;
  const announce = vi.fn();
  const announceSaveConfirmation = vi.fn();
  const assetSaveRef = { current: null as (() => Promise<void>) | null };
  render(
    <AssetsWorkspace
      paths={['Plan.grid.md']}
      initialPath="Plan.grid.md"
      refresh={options.refresh ?? vi.fn(async () => undefined)}
      announce={announce}
      announceSaveConfirmation={announceSaveConfirmation}
      headerSpeech="standard"
      onDirty={vi.fn()}
      onBusy={vi.fn()}
      assetSaveRef={assetSaveRef}
    />,
  );
  return { vault, announce, announceSaveConfirmation, assetSaveRef };
}

async function openGrid() {
  const beta = await screen.findByRole('rowheader', { name: 'Beta' });
  await waitFor(() =>
    expect(screen.getByRole('grid', { name: 'Editable grid' })).toHaveAttribute('aria-readonly', 'false'),
  );
  return beta;
}

describe('Grid save confirmations (1.9.44 Area C)', () => {
  it('routes already-saved through the confirmation announcer, every press', async () => {
    const { vault, announce, announceSaveConfirmation, assetSaveRef } = setupWorkspace();
    await openGrid();
    await act(async () => {
      await assetSaveRef.current!();
    });
    await act(async () => {
      await assetSaveRef.current!();
    });
    // Both presses announce (the confirmation announcer clears and
    // re-sets, so the repeat is spoken too), and neither goes
    // through the status announcer a later command would cancel.
    expect(announceSaveConfirmation.mock.calls).toEqual([
      ['Grid "Plan" is already saved.'],
      ['Grid "Plan" is already saved.'],
    ]);
    expect(announce).not.toHaveBeenCalledWith(expect.stringContaining('already saved'));
    expect(vault.saveAsset).not.toHaveBeenCalled();
  });

  it('commits an open edit, saves, and confirms through the confirmation announcer', async () => {
    const { vault, announceSaveConfirmation, assetSaveRef } = setupWorkspace();
    const beta = await openGrid();
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'F2' });
    const editor = screen.getByRole('textbox', { name: 'Edit row 1, column 1' });
    fireEvent.change(editor, { target: { value: 'Gamma' } });
    await act(async () => {
      await assetSaveRef.current!();
    });
    expect(vault.saveAsset).toHaveBeenCalledWith(
      'Plan.grid.md',
      expect.stringContaining('| Gamma | 2 | York |'),
      GRID_SOURCE,
    );
    expect(screen.getByRole('rowheader', { name: 'Gamma' })).toHaveFocus();
    expect(announceSaveConfirmation).toHaveBeenCalledWith('Grid "Plan" saved.');
  });

  it('announces saved at the write, so a tail Ctrl+S already-saved is the last word', async () => {
    // The write lands, then refresh hangs: busy stays true through
    // the tail. "Saved" must already be announced before the tail
    // Ctrl+S, and the tail press must queue "already saved" after
    // it — announcing "saved" after the refresh let it supersede
    // the tail message, so the final wording depended on timing
    // (the intermittent already-saved race).
    let releaseRefresh: () => void = () => undefined;
    const refresh = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseRefresh = resolve;
        }),
    );
    const { vault, announceSaveConfirmation, assetSaveRef } = setupWorkspace({ refresh });
    const beta = await openGrid();
    act(() => beta.focus());
    fireEvent.keyDown(beta, { key: 'Delete' });
    let firstSave: Promise<void> | undefined;
    act(() => {
      firstSave = assetSaveRef.current!();
    });
    await waitFor(() => expect(vault.saveAsset).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    // Before the refresh tail ends, the saved confirmation is out.
    expect(announceSaveConfirmation.mock.calls).toEqual([['Grid "Plan" saved.']]);
    await act(async () => {
      await assetSaveRef.current!();
    });
    expect(announceSaveConfirmation.mock.calls).toEqual([['Grid "Plan" saved.'], ['Grid "Plan" is already saved.']]);
    expect(vault.saveAsset).toHaveBeenCalledTimes(1);
    await act(async () => {
      releaseRefresh();
      await firstSave;
    });
    // Nothing after the tail overwrites the already-saved wording.
    expect(announceSaveConfirmation.mock.calls).toEqual([['Grid "Plan" saved.'], ['Grid "Plan" is already saved.']]);
  });

  it('announces already saved for a Ctrl+S during the write itself, and saved does not supersede it', async () => {
    // The write is still in flight: the content being written is
    // the current content, so the second press is already saved.
    // The first save must not then announce "saved" over it — that
    // ordering made the final wording depend on which side of the
    // write's completion the press fell (Ubuntu CI, 12/30/2026).
    const { vault, announceSaveConfirmation, assetSaveRef } = setupWorkspace();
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
    await waitFor(() => expect(vault.saveAsset).toHaveBeenCalledTimes(1));
    await act(async () => {
      await assetSaveRef.current!();
    });
    expect(announceSaveConfirmation.mock.calls).toEqual([['Grid "Plan" is already saved.']]);
    await act(async () => {
      releaseSave();
      await firstSave;
    });
    expect(announceSaveConfirmation.mock.calls).toEqual([['Grid "Plan" is already saved.']]);
    expect(vault.saveAsset).toHaveBeenCalledTimes(1);
  });
});

const WORKBOOK: SpreadsheetWorkbook = {
  sourceFormat: 'xlsx',
  sheets: [
    {
      name: 'Budget',
      rows: [
        [{ text: 'Rent' }, { text: '1200', value: 1200 }],
        [{ text: 'Food' }, { text: '300', value: 300 }],
      ],
      mergedCells: [],
      columnWidths: [],
    },
  ],
  unsupportedFeatures: [],
  truncated: false,
};

function setupSpreadsheet(options: { holdLoad?: boolean } = {}) {
  const saveSpreadsheet = vi.fn(async () => undefined);
  vi.stubGlobal('a11yNotebook', {
    vault: {
      readSpreadsheet: vi.fn(async () => {
        if (options.holdLoad) await new Promise<void>(() => undefined);
        return structuredClone(WORKBOOK);
      }),
      saveSpreadsheet,
      saveSpreadsheetAsXlsx: vi.fn(async () => 'Budget.xlsx'),
    },
  });
  const announce = vi.fn();
  const announceSaveConfirmation = vi.fn();
  const saveRef = { current: null as (() => Promise<void>) | null };
  render(
    <AttachmentView
      preview={{ path: 'Sheets/Budget.xlsx', kind: '.xlsx', text: '' }}
      alt=""
      onSaveAlt={vi.fn()}
      onExternal={vi.fn()}
      announce={announce}
      announceSaveConfirmation={announceSaveConfirmation}
      spreadsheetSaveRef={saveRef}
      onSpreadsheetFileCreated={vi.fn()}
    />,
  );
  return { announce, announceSaveConfirmation, saveRef, saveSpreadsheet };
}

describe('spreadsheet save confirmations (1.9.44 Area C)', () => {
  it('announces already saved when clean instead of staying silent', async () => {
    const { announce, announceSaveConfirmation, saveRef, saveSpreadsheet } = setupSpreadsheet();
    await screen.findByRole('grid', { name: 'Budget — 2 rows' });
    await act(async () => {
      await saveRef.current!();
    });
    expect(announceSaveConfirmation).toHaveBeenCalledWith('Budget.xlsx is already saved.');
    expect(announce).not.toHaveBeenCalledWith(expect.stringContaining('already saved'));
    expect(saveSpreadsheet).not.toHaveBeenCalled();
  });

  it('announces cannot-save before the workbook has loaded', async () => {
    const { announceSaveConfirmation, saveRef } = setupSpreadsheet({ holdLoad: true });
    // The save function registers on mount, before the workbook
    // read resolves: Ctrl+S here used to return in silence.
    await waitFor(() => expect(saveRef.current).not.toBeNull());
    await act(async () => {
      await saveRef.current!();
    });
    expect(announceSaveConfirmation).toHaveBeenCalledWith('Cannot save Budget.xlsx yet: it has not finished loading.');
  });
});
