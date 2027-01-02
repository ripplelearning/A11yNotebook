import DetailsView, { type DetailsViewProps } from '../../components/DetailsView';
import { assetTypeLabelForPath, isRootCognitiveAssetPath } from '../../../shared/assets';
import type { VaultEntry } from '../../../shared/types';

type NotesFilesScreenProps = Omit<DetailsViewProps, 'label' | 'items' | 'emptyMessage'> & {
  entries: readonly VaultEntry[];
  hasLibrary: boolean;
  notebookPath?: string;
  creationDisabled?: boolean;
  title?: string;
  onNewNote?: () => void;
  onNewFromTemplate?: () => void;
  showCommandButtons?: boolean;
  /**
   * Show the library-root cognitive tools grid below the notebook grid.
   * The main Notes and Files view shows it; the navigation-pane copy
   * does not, so the offer and the second grid appear once.
   */
  showRootAssets?: boolean;
  /** The move offer for root cognitive tools; absent when declined or no notebook exists. */
  rootAssetMoveOffer?: {
    onMove: () => void;
    onDismiss: () => void;
  };
};

function flatten(entries: readonly VaultEntry[]): VaultEntry[] {
  return entries.flatMap((entry) => [entry, ...flatten(entry.children ?? [])]);
}

/**
 * Type labels in the Notes and Files grid. A cognitive tool reads with
 * its short type name ("Grid", "Flashcards", "Outline", "Mind map")
 * through the shared asset registry, so the grid, Favorites, search,
 * and announcements never disagree. A notebook row nested inside the
 * displayed notebook is a "Sub-section", not "Notebook". Everything
 * else keeps its own Type.
 */
const notesFilesTypeLabel = (item: VaultEntry): string | undefined =>
  assetTypeLabelForPath(item.path) ?? (item.kind === 'notebook' ? 'Sub-section' : undefined);

export default function NotesFilesScreen({
  entries,
  hasLibrary,
  notebookPath,
  creationDisabled,
  title = 'Notes and Files',
  onNewNote,
  onNewFromTemplate,
  showCommandButtons = true,
  showRootAssets = true,
  rootAssetMoveOffer,
  ...details
}: NotesFilesScreenProps) {
  // Notebooks are silos: without a selected notebook this view shows
  // nothing at all. Cross-notebook discovery happens through global
  // search, never by browsing an everything-in-the-library list.
  // A notebook shows its own notes and files plus the notebooks inside
  // it; a sub-notebook's notes only appear when that sub-notebook is
  // opened, so a note is never listed under two notebooks at once.
  const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
  const all = flatten(entries);
  const notesAndFiles = notebookPath ? all.filter((entry) => parentOf(entry.path) === notebookPath) : [];
  // Cognitive tools at the library root belong to no notebook, so no
  // notebook grid can show them. They get their own labeled grid here
  // instead of appearing inside every notebook or nowhere at all.
  const rootAssets = showRootAssets && hasLibrary ? all.filter((entry) => isRootCognitiveAssetPath(entry.path)) : [];
  return (
    <section aria-labelledby="notes-files-heading">
      <h2 id="notes-files-heading" tabIndex={-1}>
        {title}
      </h2>
      {showCommandButtons && (
        <>
          <button
            type="button"
            disabled={!hasLibrary || creationDisabled || !notebookPath || !onNewNote}
            onClick={onNewNote}
          >
            New note
          </button>
          <button
            type="button"
            disabled={!hasLibrary || creationDisabled || !notebookPath || !onNewFromTemplate}
            onClick={onNewFromTemplate}
          >
            New note from template
          </button>
        </>
      )}
      {!hasLibrary ? (
        <p>Open a library and select a notebook to create notes.</p>
      ) : !notebookPath ? (
        <p>
          Select a notebook to see its notes and files. Each notebook shows its own notes and files, plus the notebooks
          inside it.
        </p>
      ) : null}
      {notebookPath ? <p>Items in {notebookPath}</p> : null}
      <DetailsView
        {...details}
        label="Notes and files"
        items={notesAndFiles}
        columns={['name', 'kind', 'created', 'updated']}
        typeLabelOverride={notesFilesTypeLabel}
        emptyMessage={
          !hasLibrary
            ? 'Open a library to view notes and files.'
            : notebookPath
              ? 'No notes or files in this notebook.'
              : 'Select a notebook to view its notes and files.'
        }
      />
      {rootAssets.length ? (
        <section aria-labelledby="root-assets-heading">
          <h3 id="root-assets-heading" tabIndex={-1}>
            Library root cognitive tools
          </h3>
          {rootAssetMoveOffer ? (
            <div role="region" aria-label="Move library root cognitive tools">
              <p>
                {rootAssets.length === 1
                  ? '1 cognitive tool is at the library root, in no notebook. Move it into a notebook so it sits with your other notes and files, or keep it at the library root.'
                  : `${rootAssets.length} cognitive tools are at the library root, in no notebook. Move them into a notebook so they sit with your other notes and files, or keep them at the library root.`}
              </p>
              <button type="button" onClick={rootAssetMoveOffer.onMove}>
                {rootAssets.length === 1 ? 'Move it to a notebook…' : 'Move them to a notebook…'}
              </button>
              <button type="button" onClick={rootAssetMoveOffer.onDismiss}>
                Keep at the library root
              </button>
            </div>
          ) : null}
          <DetailsView
            {...details}
            label="Library root cognitive tools"
            items={rootAssets}
            columns={['name', 'kind', 'created', 'updated']}
            typeLabelOverride={notesFilesTypeLabel}
            emptyMessage="No cognitive tools at the library root."
          />
        </section>
      ) : null}
    </section>
  );
}
