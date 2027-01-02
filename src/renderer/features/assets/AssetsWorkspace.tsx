import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import {
  assetTypes,
  cognitiveAssetInfoForPath,
  createAssetRegistry,
  parseOutline,
  parseMindMap,
  parseFlashcards,
  parseGridMarkdown,
  serializeOutline,
  serializeMindMap,
  serializeGridMarkdown,
  type OutlineNode,
  type GridData,
  type CardSchedule,
} from '../../../shared/assets';
import type { VaultAsset } from '../../../shared/asset-bridge';
import type { AssetDraft, AssetDraftRecovery } from '../../../shared/asset-drafts';
import { OutlineEditor, MindMapEditor, GridEditor, FlashcardReview } from './index';
import type { HeaderSpeechMode } from '../../../shared/spreadsheet-grid';

/** One place a new cognitive tool can be saved: a notebook, a sub-section, Templates, or the library root (path ''). */
export interface AssetSaveLocation {
  path: string;
  label: string;
}

interface Props {
  title?: string;
  /**
   * The workspace heading, focused when the Cognitive Tools view opens
   * from the keyboard (Ctrl+7): the heading mounts with the view, so
   * its name is never the previous view's name, unlike the tab panel's
   * aria-label, which changes in the same commit as the focus move
   * and can be announced stale by the screen reader.
   */
  headingRef?: RefObject<HTMLHeadingElement>;
  paths: string[];
  initialPath?: string;
  refresh: () => Promise<void>;
  announce: (message: string) => void;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  selectionVersion?: number;
  creationRequestVersion?: number;
  /** Save locations offered for a new asset, library root first. */
  saveLocations?: AssetSaveLocation[];
  /** The current notebook's path, preselected as the save location. */
  defaultSaveLocation?: string;
  /** Reports the asset currently open in the workspace, so the app can favorite it (with its type). */
  onCurrentAsset?: (asset: { path: string; type: string } | null) => void;
  /**
   * The app's Ctrl+S (save-current-note) calls the save-current
   * function registered here whenever an asset is open in this
   * workspace, whichever tab is showing: a Grid opened from Notes
   * and Files stays mounted (hidden) when another view is selected,
   * and Ctrl+S must still save it instead of falling through in
   * silence (December 30, 2026 retest).
   */
  assetSaveRef?: MutableRefObject<(() => Promise<void>) | null>;
  /**
   * Save confirmations (saved / already saved / cannot save) go
   * through the app's polite confirmation announcer — cleared
   * immediately, set after ~450 ms — not the 50 ms status announcer,
   * whose pending message a later command cancels and whose
   * stale-write guard drops when another status write lands first.
   * The app renders that region outside this workspace, so it still
   * announces while the workspace is hidden behind another view.
   * Falls back to `announce` when no confirmation announcer is wired.
   */
  announceSaveConfirmation?: (message: string) => void;
  /** Grid header speech from Settings; concise unless standard is chosen. */
  headerSpeech?: HeaderSpeechMode;
  /**
   * The "Show command/action buttons in the UI" setting, passed to
   * the Grid editor's button strip. Defaults to shown; the app
   * passes the resolved setting.
   */
  showCommandButtons?: boolean;
}

const registry = createAssetRegistry(assetTypes);

/** The parse error for structured asset source, or null when it parses cleanly. */
function structuredParseError(type: VaultAsset['type'], content: string): string | null {
  try {
    if (type === 'outline') parseOutline(content);
    else if (type === 'mindmap') parseMindMap(content);
    else if (type === 'markdown-grid') parseGridMarkdown(content);
    return null;
  } catch (failure) {
    return (failure as Error).message;
  }
}
const STARTERS: Record<string, { extension: string; source: string }> = {
  outline: { extension: '.outline.md', source: '- First item\n' },
  mindmap: { extension: '.mindmap.json', source: '{"id":"root","text":"Main idea","children":[]}\n' },
  flashcards: { extension: '.cards.md', source: 'Question :: Answer\n' },
  // A new Grid is a Markdown grid file; '.csv' stays a spreadsheet.
  'markdown-grid': { extension: '.grid.md', source: '| Column 1 | Column 2 |\n| --- | --- |\n| | |\n' },
};

export default function AssetsWorkspace({
  title = 'Cognitive tools',
  headingRef,
  paths,
  initialPath,
  refresh,
  announce,
  onDirty,
  onBusy,
  selectionVersion,
  creationRequestVersion = 0,
  saveLocations = [{ path: '', label: 'Library root' }],
  defaultSaveLocation = '',
  onCurrentAsset,
  assetSaveRef,
  announceSaveConfirmation,
  headerSpeech,
  showCommandButtons,
}: Props) {
  const announceSave = announceSaveConfirmation ?? announce;
  const [path, setPath] = useState(initialPath ?? '');
  const [asset, setAsset] = useState<VaultAsset | null>(null);
  const [outline, setOutline] = useState<OutlineNode[]>([]);
  const [mindmap, setMindmap] = useState<OutlineNode>({ id: 'root', text: 'Main idea', children: [] });
  const [grid, setGrid] = useState<GridData>({ columns: ['Column 1'], rows: [['']] });
  const [schedules, setSchedules] = useState<Record<string, CardSchedule>>({});
  const [newType, setNewType] = useState('outline');
  const [name, setName] = useState('');
  const [saveLocation, setSaveLocation] = useState(defaultSaveLocation);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deckSource, setDeckSource] = useState('');
  const [reviewReady, setReviewReady] = useState(false);
  const [recovery, setRecovery] = useState<AssetDraftRecovery | null>(null);
  const [compare, setCompare] = useState(false);
  const [sourceRecovery, setSourceRecovery] = useState<{ text: string } | null>(null);
  const [draftParseError, setDraftParseError] = useState('');
  const [checkpointStatus, setCheckpointStatus] = useState('');
  const [restoredConflict, setRestoredConflict] = useState(false);
  const session = useRef(0);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const discoveredDraft = useRef('');
  const returnToEditor = useRef(false);
  const newTypeRef = useRef<HTMLSelectElement>(null);
  const assetFileRef = useRef<HTMLSelectElement>(null);
  // The open grid's commit function, registered by GridEditor: a
  // save commits the open cell edit through here first, because the
  // editor text is local to the grid until it commits and the grid
  // state here still holds the cell's old text.
  const gridCommitRef = useRef<(() => { value: GridData; changed: boolean }) | null>(null);
  // The last content this workspace actually wrote, by path. A
  // Ctrl+S landing in the tail of a save — after the write, while
  // the refresh and draft re-read still hold busy — must hear
  // "already saved", not "busy" or a second write: the dirty flag
  // and the asset snapshot in the save closure can both lag the
  // write, but this ref is set the moment the write lands.
  const lastSavedRef = useRef<{ path: string; content: string } | null>(null);
  // The save currently in flight, if any. A Ctrl+S landing while
  // the write itself is still crossing to disk — after the file
  // changed, before this workspace hears the write landed — has
  // content identical to the in-flight content: it announces
  // "already saved" and marks the flight, so the save's own
  // "saved" does not supersede that wording when it lands. Without
  // this, the final wording depended on which side of the write's
  // completion the press fell (Ubuntu CI, December 30, 2026).
  const inFlightSaveRef = useRef<{ path: string; content: string; tailAnnounced: boolean } | null>(null);
  const pendingAssetFileFocus = useRef('');
  // After creating an asset, focus lands on the Asset file select
  // naming the new file — but only once that file has loaded, since
  // the select is disabled while busy and focusing it earlier would
  // drop focus to the body when loading disables it again.
  useEffect(() => {
    if (!busy && pendingAssetFileFocus.current && asset?.path === pendingAssetFileFocus.current) {
      pendingAssetFileFocus.current = '';
      assetFileRef.current?.focus();
    }
  }, [asset, busy]);
  // The save location follows the current notebook until the user
  // picks a different one; a fresh creation request (Ctrl+N here)
  // preselects the current notebook again.
  const lastDefaultSaveLocation = useRef(defaultSaveLocation);
  useEffect(() => {
    if (saveLocation === lastDefaultSaveLocation.current) setSaveLocation(defaultSaveLocation);
    lastDefaultSaveLocation.current = defaultSaveLocation;
  }, [defaultSaveLocation, saveLocation]);
  const seenCreationRequest = useRef(0);
  useEffect(() => {
    if (creationRequestVersion && creationRequestVersion !== seenCreationRequest.current) {
      seenCreationRequest.current = creationRequestVersion;
      setSaveLocation(defaultSaveLocation);
      newTypeRef.current?.focus();
    }
  }, [creationRequestVersion, defaultSaveLocation]);
  useEffect(() => {
    if (busy) return;
    if (recovery?.draft) {
      const identity = `${recovery.draft.path}:${recovery.draft.revision}`;
      if (discoveredDraft.current !== identity) {
        discoveredDraft.current = identity;
        restoreButton.current?.focus();
        announce(`Unsaved asset checkpoint from ${recovery.draft.updatedAt} found. Restore, discard, or compare it.`);
      }
    } else if (returnToEditor.current) {
      returnToEditor.current = false;
      const target =
        editor.current?.querySelector<HTMLElement>('textarea:not(:disabled), input:not(:disabled)') ??
        editor.current?.querySelector<HTMLElement>('button:not(:disabled)');
      const details = target?.closest('details');
      if (details) details.open = true;
      target?.focus();
    }
  }, [busy, recovery, announce]);
  const loadContent = useCallback((value: VaultAsset) => {
    if (value.type === 'outline') setOutline(parseOutline(value.content));
    if (value.type === 'mindmap') setMindmap(parseMindMap(value.content));
    if (value.type === 'markdown-grid') setGrid(parseGridMarkdown(value.content));
    if (value.type === 'flashcards') setDeckSource(value.content);
  }, []);

  /** Enter source recovery mode with the given raw structured source text. */
  const enterSourceRecovery = (text: string) => {
    setSourceRecovery({ text });
    setDirty(true);
    setReviewReady(false);
    setCompare(false);
    setDraftParseError('');
    returnToEditor.current = true;
    announce(
      'Recovery mode: edit the source text until it is valid, then open it in the structured editor or save the source text.',
    );
  };
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => onBusy(busy), [busy, onBusy]);
  useEffect(() => {
    if (initialPath) setPath(initialPath);
  }, [initialPath, selectionVersion]);

  useEffect(() => {
    if (!path) {
      setAsset(null);
      return;
    }
    let cancelled = false;
    session.current += 1;
    setBusy(true);
    setReviewReady(false);
    setAsset(null);
    setRecovery(null);
    discoveredDraft.current = '';
    returnToEditor.current = false;
    setCompare(false);
    setRestoredConflict(false);
    setSourceRecovery(null);
    setDraftParseError('');
    setCheckpointStatus('');
    void window
      .a11yNotebook!.vault.readAsset(path)
      .then(async (value) => {
        if (cancelled) return;
        try {
          loadContent(value);
        } catch {
          // A malformed structured file opens in source recovery mode
          // instead of failing: the raw text stays editable and fixable.
          setSourceRecovery({ text: value.content });
          announce('This file could not be opened in the structured editor. Recovery mode shows its source text.');
        }
        if (value.type === 'flashcards') {
          setDeckSource(value.content);
          const stored = await window.a11yNotebook!.vault.getFlashcardSchedules(path);
          if (cancelled) return;
          setSchedules(stored);
          setReviewReady(true);
        }
        // The editor renders only once the recovery-draft check has
        // also resolved. Rendering it as soon as the asset read lands
        // put a focusable, navigable grid on screen while busy still
        // made it read-only: arrows moved, but Enter growth, typing,
        // and Tab growth were silently swallowed until the draft read
        // finished (PR #362 CI, where that read lagged behind the
        // arrow keys on a slow runner). A draft-read failure must not
        // keep the file closed, so it falls back to recovery off.
        let recoverable: AssetDraftRecovery | undefined;
        let draftReadFailed = false;
        try {
          recoverable = await window.a11yNotebook!.vault.readAssetDraft?.(path);
        } catch (failure) {
          draftReadFailed = true;
          if (!cancelled) setError((failure as Error).message);
        }
        if (cancelled) return;
        setRecovery(recoverable ?? { enabled: false, token: '', draft: null });
        setAsset(value);
        setDirty(false);
        if (!draftReadFailed) setError('');
      })
      .catch((failure: Error) => {
        if (!cancelled) setError(failure.message);
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
      session.current += 1;
    };
  }, [path, loadContent, announce]);

  useEffect(() => {
    onCurrentAsset?.(asset ? { path: asset.path, type: asset.type } : null);
  }, [asset, onCurrentAsset]);

  const source = sourceRecovery
    ? sourceRecovery.text
    : asset?.type === 'outline'
      ? serializeOutline(outline)
      : asset?.type === 'mindmap'
        ? serializeMindMap(mindmap)
        : asset?.type === 'markdown-grid'
          ? serializeGridMarkdown(grid)
          : deckSource;
  useEffect(() => {
    if (!asset || !dirty || busy || !recovery?.enabled || recovery.draft) return;
    const generation = session.current;
    setCheckpointStatus('Encrypted checkpoint pending.');
    const timer = setTimeout(() => {
      void window.a11yNotebook!.vault.checkpointAssetDraft!(
        {
          path: asset.path,
          type: asset.type,
          baselineContent: asset.content,
          content: source,
        },
        recovery.token,
      )
        .then(() => {
          if (session.current === generation) setCheckpointStatus('Encrypted checkpoint saved.');
        })
        .catch((failure: Error) => {
          if (session.current === generation) setCheckpointStatus(`Checkpoint failed: ${failure.message}`);
        });
    }, 750);
    return () => clearTimeout(timer);
  }, [asset, dirty, busy, recovery, source]);

  const discardRecovery = async (draft: AssetDraft) => {
    if (!asset || !recovery || busy) return;
    const generation = session.current;
    setBusy(true);
    try {
      await window.a11yNotebook!.vault.discardAssetDraft!(asset.path, draft.revision, recovery.token);
      if (session.current !== generation) return;
      const next = await window.a11yNotebook!.vault.readAssetDraft!(asset.path);
      if (session.current !== generation) return;
      setRecovery(next);
      returnToEditor.current = true;
      setCompare(false);
      setDraftParseError('');
      announce('Recovered draft discarded. The source file was not changed.');
    } catch (failure) {
      if (session.current === generation) setError((failure as Error).message);
    } finally {
      if (session.current === generation) setBusy(false);
    }
  };
  const discardEdits = async () => {
    if (!asset || busy) return;
    session.current += 1;
    const generation = session.current;
    setBusy(true);
    try {
      const latest = await window.a11yNotebook!.vault.readAssetDraft?.(asset.path);
      if (session.current !== generation) return;
      if (latest?.draft)
        await window.a11yNotebook!.vault.discardAssetDraft!(asset.path, latest.draft.revision, latest.token);
      if (session.current !== generation) return;
      const next = latest?.enabled ? await window.a11yNotebook!.vault.readAssetDraft!(asset.path) : latest;
      if (session.current !== generation) return;
      try {
        loadContent(asset);
        setSourceRecovery(null);
      } catch {
        // The file on disk is itself malformed: stay in recovery mode
        // with the on-disk text restored.
        setSourceRecovery({ text: asset.content });
      }
      setDirty(false);
      setRestoredConflict(false);
      setReviewReady(asset.type === 'flashcards');
      setCheckpointStatus('');
      setRecovery(next ?? recovery);
      announce('Unsaved changes and their checkpoint discarded. Source file unchanged.');
    } catch (failure) {
      if (session.current === generation) setError((failure as Error).message);
    } finally {
      if (session.current === generation) setBusy(false);
    }
  };

  const save = async (content: string): Promise<void> => {
    if (!asset || busy || recovery?.draft) return;
    session.current += 1;
    const saveGeneration = session.current;
    const flight = { path: asset.path, content, tailAnnounced: false };
    inFlightSaveRef.current = flight;
    setBusy(true);
    if (asset.type === 'flashcards') setReviewReady(false);
    try {
      await window.a11yNotebook!.vault.saveAsset(asset.path, content, asset.content);
      lastSavedRef.current = { path: asset.path, content };
      if (session.current !== saveGeneration) return;
      setAsset({ ...asset, content });
      setDirty(false);
      setRestoredConflict(false);
      // Announce the moment the write lands, before the refresh and
      // draft re-read below hold busy through the tail of the save.
      // Announcing after that tail was the intermittent wrong-wording
      // race: a Ctrl+S in the tail queued "already saved" first, then
      // this save's late "saved" superseded it before delivery, so the
      // final wording depended on refresh timing. Announced here, a
      // tail Ctrl+S queues its "already saved" after this message and
      // is the last word, every time.
      if (!flight.tailAnnounced) {
        const info = cognitiveAssetInfoForPath(asset.path);
        announceSave(info ? `${info.typeLabel} "${info.name}" saved.` : 'Cognitive asset saved.');
      }
      if (asset.type === 'flashcards') {
        setDeckSource(content);
        setSchedules(await window.a11yNotebook!.vault.getFlashcardSchedules(asset.path));
        setReviewReady(true);
      }
      await refresh();
      const nextRecovery = await window.a11yNotebook!.vault.readAssetDraft?.(asset.path);
      if (session.current !== saveGeneration) return;
      if (nextRecovery) setRecovery(nextRecovery);
      setCheckpointStatus('');
    } catch (failure) {
      if (session.current !== saveGeneration) return;
      setError((failure as Error).message);
      const info = cognitiveAssetInfoForPath(asset.path);
      announceSave(
        info ? `Could not save ${info.typeLabel} "${info.name}".` : 'Could not save this cognitive asset.',
      );
      try {
        const nextRecovery = await window.a11yNotebook!.vault.readAssetDraft?.(asset.path);
        if (nextRecovery && session.current === saveGeneration) setRecovery({ ...nextRecovery, draft: null });
      } catch {
        // A failed protected-store read must not turn into plaintext draft persistence.
      }
    } finally {
      if (inFlightSaveRef.current === flight) inFlightSaveRef.current = null;
      if (session.current === saveGeneration) setBusy(false);
    }
  };

  /**
   * Ctrl+S for the open asset, from whichever view is showing.
   * Every outcome is announced through the polite confirmation
   * announcer (~450 ms, see the prop) — never silence: the existing
   * saved message after a write, an explicit already-saved when
   * there is nothing to write, and an explicit cannot-save while
   * busy or while a recovered draft is waiting. Committing an open
   * grid edit returns focus to the cell first, so the confirmation
   * queues behind the cell readout instead of racing it.
   */
  const saveCurrent = async (): Promise<void> => {
    if (!asset) {
      announceSave(busy ? 'Cannot save yet: it is busy.' : 'Cannot save: choose a cognitive tool first.');
      return;
    }
    const info = cognitiveAssetInfoForPath(asset.path);
    const name = info ? `${info.typeLabel} "${info.name}"` : 'This cognitive asset';
    if (recovery?.draft) {
      announceSave(`Cannot save ${name} yet: restore or discard the recovered draft first.`);
      return;
    }
    // Commit an open grid cell edit before saving, and save the
    // committed grid: the workspace grid state still holds the
    // cell's old text until the commit lands.
    let content = source;
    let commitChanged = false;
    if (!sourceRecovery && asset.type === 'markdown-grid' && gridCommitRef.current) {
      const committed = gridCommitRef.current();
      commitChanged = committed.changed;
      content = serializeGridMarkdown(committed.value);
    }
    // Content equality is the ground truth for "already saved": a
    // dirty flag can lag a just-finished save (or an edit that was
    // typed back to the saved text), and re-writing identical
    // content would announce "saved" for a clean Ctrl+S. This check
    // runs before the busy check, against the last content actually
    // written as well as the asset snapshot: a Ctrl+S in the tail
    // of a save, while the refresh still holds busy, is clean and
    // must say so instead of "busy" (the December 29, 2026 Ubuntu
    // CI failure of the Grid Ctrl+S end-to-end test, twice, and on
    // main before it).
    const lastSaved = lastSavedRef.current;
    if (
      (!dirty && !commitChanged) ||
      content === asset.content ||
      (lastSaved?.path === asset.path && content === lastSaved.content)
    ) {
      if (dirty) setDirty(false);
      announceSave(`${name} is already saved.`);
      return;
    }
    if (busy) {
      const flight = inFlightSaveRef.current;
      if (flight && flight.path === asset.path && flight.content === content) {
        flight.tailAnnounced = true;
        announceSave(`${name} is already saved.`);
      } else {
        announceSave(`Cannot save ${name} yet: it is busy.`);
      }
      return;
    }
    await save(content);
  };

  // Register save-current for the app's Ctrl+S; re-registered every
  // render so the closure always sees the current asset and edits.
  // A layout effect, so the fresh closure is in place before paint
  // and before the app syncs the Save menu's enabled state from the
  // same render — a Ctrl+S in between must not run a stale closure
  // that still thinks the asset is dirty.
  useLayoutEffect(() => {
    if (!assetSaveRef) return;
    assetSaveRef.current = saveCurrent;
    return () => {
      assetSaveRef.current = null;
    };
  });
  const recoveryError = sourceRecovery && asset ? structuredParseError(asset.type, sourceRecovery.text) : null;

  return (
    <section aria-labelledby="assets-heading">
      <h2 id="assets-heading" ref={headingRef} tabIndex={-1}>
        {title}
      </h2>
      <p>
        Save changes before switching files or closing this view. Encrypted checkpoints require opted-in metadata
        protection; the latest edits within 750 milliseconds may be lost.
      </p>
      {recovery && !recovery.enabled ? <p>Encrypted recovery is off. Unsaved changes stay only in this view.</p> : null}
      {checkpointStatus ? <p role="status">{checkpointStatus}</p> : null}
      {recovery?.draft && asset ? (
        <section role="region" aria-labelledby="asset-recovery-heading">
          <h3 id="asset-recovery-heading">Recover unsaved asset changes</h3>
          <p>
            Checkpoint from {recovery.draft.updatedAt}. Restore changes only in the editor; saving is a separate action.
          </p>
          {recovery.draft.baselineContent !== asset.content ? (
            <p role="alert">
              Conflict: the source file changed since this checkpoint. Compare before restoring. Nothing will be
              overwritten automatically.
            </p>
          ) : null}
          <button
            ref={restoreButton}
            disabled={busy}
            onClick={() => {
              try {
                loadContent({ ...asset, content: recovery.draft!.content });
                setRestoredConflict(recovery.draft!.baselineContent !== asset.content);
                setDirty(true);
                setReviewReady(false);
                setRecovery({ ...recovery, draft: null });
                returnToEditor.current = true;
                setCompare(false);
                announce('Draft restored as unsaved changes. The source file was not changed.');
              } catch (failure) {
                setDraftParseError((failure as Error).message);
                setError(
                  `Draft source is incomplete: ${(failure as Error).message} Compare it, or restore it as source text to fix it in recovery mode.`,
                );
                setCompare(true);
              }
            }}
          >
            Restore as unsaved changes
          </button>
          {draftParseError ? (
            <button
              disabled={busy}
              onClick={() => {
                const draft = recovery.draft!;
                setRestoredConflict(draft.baselineContent !== asset.content);
                setRecovery({ ...recovery, draft: null });
                enterSourceRecovery(draft.content);
              }}
            >
              Restore as source text
            </button>
          ) : null}
          <button disabled={busy} onClick={() => void discardRecovery(recovery.draft!)}>
            Discard recovered draft
          </button>
          <button disabled={busy} aria-expanded={compare} onClick={() => setCompare(!compare)}>
            Compare recovered draft
          </button>
          {compare ? (
            <div>
              <label>
                Checkpoint baseline
                <textarea readOnly value={recovery.draft.baselineContent} />
              </label>
              <label>
                Current source
                <textarea readOnly value={asset.content} />
              </label>
              <label>
                Recovered unsaved source
                <textarea readOnly value={recovery.draft.content} />
              </label>
            </div>
          ) : null}
        </section>
      ) : null}
      <label>
        Asset file
        <select
          ref={assetFileRef}
          disabled={busy || dirty}
          value={path}
          onChange={(event) => setPath(event.target.value)}
        >
          <option value="">Choose an asset</option>
          {paths
            .filter((relative) => registry.resolve(relative))
            .map((relative) => (
              <option key={relative}>{relative}</option>
            ))}
        </select>
      </label>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || dirty) return;
          if (!name.trim() || /[\\/:*?"<>|]/.test(name) || name === '.' || name === '..') {
            setError('Enter a valid filename without separators or reserved characters.');
            return;
          }
          const starter = STARTERS[newType];
          const location = saveLocations.some((candidate) => candidate.path === saveLocation) ? saveLocation : '';
          const relative = location
            ? `${location}/${name.trim()}${starter.extension}`
            : `${name.trim()}${starter.extension}`;
          const typeLabel = assetTypes.find((type) => type.id === newType)?.label ?? 'Cognitive asset';
          const createdName = name.trim();
          setBusy(true);
          void window
            .a11yNotebook!.vault.createAsset(relative, starter.source)
            .then(async () => {
              await refresh();
              setPath(relative);
              setName('');
              setError('');
              announce(
                location
                  ? `Created ${typeLabel} "${createdName}" in ${location}.`
                  : `Created ${typeLabel} "${createdName}" at the library root.`,
              );
              pendingAssetFileFocus.current = relative;
            })
            .catch((failure: Error) => setError(failure.message))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          New asset type
          <select
            ref={newTypeRef}
            disabled={busy || dirty}
            value={newType}
            onChange={(event) => setNewType(event.target.value)}
          >
            {assetTypes.map((type) => (
              <option key={type.id} value={type.id}>
                {type.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          New asset name
          <input
            disabled={busy || dirty}
            maxLength={150}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          Save in
          <select
            disabled={busy || dirty}
            value={saveLocations.some((candidate) => candidate.path === saveLocation) ? saveLocation : ''}
            onChange={(event) => setSaveLocation(event.target.value)}
          >
            {saveLocations.map((location) => (
              <option key={location.path} value={location.path}>
                {location.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={busy || dirty}>
          Create asset
        </button>
      </form>
      {error ? <p role="alert">{error}</p> : null}
      {dirty ? (
        <div>
          <p>Unsaved asset changes.</p>
          <button disabled={busy} onClick={() => void discardEdits()}>
            Discard unsaved asset changes
          </button>
        </div>
      ) : null}
      {restoredConflict ? (
        <p role="alert">
          Restored draft conflicts with the checkpoint baseline. Your explicit save will replace the current source only
          if it has not changed again. Review your changes first.
        </p>
      ) : null}
      <div ref={editor} aria-busy={busy}>
        {sourceRecovery && asset ? (
          <section role="region" aria-labelledby="asset-source-recovery-heading">
            <h3 id="asset-source-recovery-heading">Source recovery mode</h3>
            <p>
              This structured content could not be parsed, so the structured editor cannot open it. Edit the source text
              directly; checkpoints keep protecting your edits, and nothing is written to the file until you save.
            </p>
            <label>
              Asset source
              <textarea
                value={sourceRecovery.text}
                disabled={busy}
                rows={16}
                onChange={(event) => {
                  setSourceRecovery({ text: event.target.value });
                  setDirty(true);
                }}
              />
            </label>
            {recoveryError ? (
              <p role="alert">Still not valid: {recoveryError}</p>
            ) : (
              <p role="status">This source is valid. You can open it in the structured editor.</p>
            )}
            <button
              type="button"
              disabled={busy || !!recoveryError}
              onClick={() => {
                try {
                  loadContent({ ...asset, content: sourceRecovery.text });
                  setSourceRecovery(null);
                  announce('Opened in the structured editor as unsaved changes.');
                } catch (failure) {
                  setError((failure as Error).message);
                }
              }}
            >
              Open in structured editor
            </button>{' '}
            <button type="button" disabled={busy} onClick={() => save(sourceRecovery.text)}>
              Save source text
            </button>
          </section>
        ) : null}
        {!sourceRecovery && asset?.type === 'outline' ? (
          <OutlineEditor
            value={outline}
            readOnly={busy || !!recovery?.draft}
            onChange={(value) => {
              setOutline(value);
              setDirty(true);
            }}
            onSave={save}
          />
        ) : null}
        {!sourceRecovery && asset?.type === 'mindmap' ? (
          <MindMapEditor
            value={mindmap}
            readOnly={busy || !!recovery?.draft}
            onChange={(value) => {
              setMindmap(value);
              setDirty(true);
            }}
            onSave={save}
            onExportOutline={(content) => {
              if (busy) return;
              setBusy(true);
              const relative = asset.path.replace(/\.mindmap\.json$/i, '.outline.md');
              void window
                .a11yNotebook!.vault.createAsset(relative, content)
                .then(refresh)
                .then(() => announce('Mind map exported as a Markdown outline.'))
                .catch((failure: Error) => setError(failure.message))
                .finally(() => setBusy(false));
            }}
          />
        ) : null}
        {!sourceRecovery && asset?.type === 'markdown-grid' ? (
          <GridEditor
            value={grid}
            path={asset.path}
            openRequestVersion={selectionVersion}
            announce={announce}
            commitEditRef={gridCommitRef}
            headerSpeech={headerSpeech}
            showCommandButtons={showCommandButtons}
            format="markdown"
            readOnly={busy || !!recovery?.draft}
            onChange={(value) => {
              setGrid(value);
              setDirty(true);
            }}
            onSave={(source) => save(source)}
          />
        ) : null}
        {asset?.type === 'flashcards' && reviewReady && !dirty && !recovery?.draft ? (
          <FlashcardReview
            key={`${asset.path}:${asset.content}`}
            cards={parseFlashcards(asset.content)}
            schedules={schedules}
            announce={announce}
            onSchedule={async (id, schedule) => {
              setBusy(true);
              try {
                await window.a11yNotebook!.vault.saveFlashcardSchedule(asset.path, id, schedule, asset.content);
                setSchedules((stored) => ({ ...stored, [id]: schedule }));
              } finally {
                setBusy(false);
              }
            }}
          />
        ) : null}
        {asset?.type === 'flashcards' ? (
          <details>
            <summary>Edit flashcard deck source</summary>
            <label>
              Flashcard deck source
              <textarea
                disabled={busy || !!recovery?.draft}
                value={deckSource}
                onChange={(event) => {
                  setDeckSource(event.target.value);
                  setDirty(true);
                }}
              />
            </label>
            <button type="button" disabled={busy || !!recovery?.draft} onClick={() => save(deckSource)}>
              Save flashcard deck
            </button>
          </details>
        ) : null}
      </div>
      {asset?.type === 'outline' ? (
        <details>
          <summary>Markdown outline source</summary>
          <pre>{serializeOutline(outline)}</pre>
        </details>
      ) : null}
    </section>
  );
}
