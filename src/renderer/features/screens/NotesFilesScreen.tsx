import DetailsView, { type DetailsViewProps } from '../../components/DetailsView';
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
};

function flatten(entries: readonly VaultEntry[]): VaultEntry[] {
  return entries.flatMap((entry) => [entry, ...flatten(entry.children ?? [])]);
}

/**
 * In the Notes and Files grid every notebook row is a notebook nested
 * inside the displayed notebook, so its Type is "Sub-section", not
 * "Notebook": the pasted notebook is a sub-folder of the root notebook,
 * and the label says so where the user meets it. Notes, files, links,
 * and spreadsheets keep their own Type.
 */
const subSectionTypeLabel = (item: VaultEntry): string | undefined =>
  item.kind === 'notebook' ? 'Sub-section' : undefined;

export default function NotesFilesScreen({
  entries,
  hasLibrary,
  notebookPath,
  creationDisabled,
  title = 'Notes and Files',
  onNewNote,
  onNewFromTemplate,
  showCommandButtons = true,
  ...details
}: NotesFilesScreenProps) {
  // Notebooks are silos: without a selected notebook this view shows
  // nothing at all. Cross-notebook discovery happens through global
  // search, never by browsing an everything-in-the-library list.
  // A notebook shows its own notes and files plus the notebooks inside
  // it; a sub-notebook's notes only appear when that sub-notebook is
  // opened, so a note is never listed under two notebooks at once.
  const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
  const notesAndFiles = notebookPath
    ? flatten(entries).filter((entry) => parentOf(entry.path) === notebookPath)
    : [];
  return (
    <section aria-labelledby="notes-files-heading">
      <h2 id="notes-files-heading">{title}</h2>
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
          Select a notebook to see its notes and files. Each notebook shows its own notes and files, plus the
          notebooks inside it.
        </p>
      ) : null}
      {notebookPath ? <p>Items in {notebookPath}</p> : null}
      <DetailsView
        {...details}
        label="Notes and files"
        items={notesAndFiles}
        columns={['name', 'kind', 'created']}
        typeLabelOverride={subSectionTypeLabel}
        emptyMessage={
          !hasLibrary
            ? 'Open a library to view notes and files.'
            : notebookPath
              ? 'No notes or files in this notebook.'
              : 'Select a notebook to view its notes and files.'
        }
      />
    </section>
  );
}
