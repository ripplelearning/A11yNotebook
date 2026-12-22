import { Fragment, useId, useRef, useState } from 'react';
import Modal from '../../components/Modal';
import type { ImportChoice, ImportPending } from '../../../shared/alius';
import { importAsOptions, type ImportAsType } from '../../../shared/import-types';

export type ImportDialogChoice = ImportChoice | 'cancel';

interface Props {
  pending: ImportPending;
  onChoice: (choice: ImportDialogChoice, name?: string, importAs?: ImportAsType) => void;
}

/** Plain-language sentence for a file with only one import-as type. */
function singleTypeSentence(type: ImportAsType): string {
  switch (type) {
    case 'note':
      return 'It will import as a note you can read and edit.';
    case 'file':
      return 'It will import as a file.';
    case 'spreadsheet':
      return 'It will import as a spreadsheet you can open and edit.';
    case 'other':
      return 'It will be kept as it is.';
  }
}

/**
 * Copy or Alius prompt, shown for every import: the user always chooses,
 * with no "don't ask again" checkbox and no remembered default. Every
 * import — file picker, in-library, and pasted files alike — also asks
 * for the file name, starting from the name the import would take
 * unchanged, so accepting the dialog as-is imports exactly as before.
 * When the file can be imported more than one way, the dialog also asks
 * whether to import it as a note, a file, or a spreadsheet; the first
 * choice is the usual automatic conversion.
 */
export default function ImportAliusDialog({ pending, onChoice }: Props) {
  const descriptionId = useId();
  const errorId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [choice, setChoice] = useState<ImportChoice>('copy');
  // A pending import always names its source, but a caller that hands
  // the dialog something else must not crash the app: an unknown name
  // simply offers the single "other" type.
  const options = importAsOptions(pending.sourceName ?? '');
  const [importAs, setImportAs] = useState<ImportAsType>(options[0].type);
  const [name, setName] = useState(pending.destinationName);
  const [error, setError] = useState('');
  /** Switching the import-as type re-points the file name at the new type's extension. */
  const chooseImportAs = (type: ImportAsType) => {
    setImportAs(type);
    const option = options.find((item) => item.type === type);
    if (!option) return;
    // A cleared name falls back to the name the import would have
    // taken unchanged, never to a made-up one.
    const stem =
      name.trim().replace(/\.[^.]*$/, '') || pending.destinationName.replace(/\.[^.]*$/, '') || 'Imported file';
    setName(`${stem}${option.extension}`);
  };
  return (
    <Modal title="Import file" titleId="import-choice-title" onClose={() => onChoice('cancel')}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = name.trim();
          // An empty name keeps the name the import would have taken
          // unchanged; only characters a file name cannot hold stop
          // the import, with the reason announced and focus returned
          // to the textbox so it can be fixed in place.
          if (trimmed && (/[\\/:*?"<>|]/.test(trimmed) || trimmed === '.' || trimmed === '..')) {
            setError('Enter a file name without separators or reserved characters.');
            nameInputRef.current?.focus();
            nameInputRef.current?.select();
            return;
          }
          onChoice(choice, trimmed || pending.destinationName, importAs);
        }}
      >
        <p>You are importing “{pending.sourceName}”. How should it be stored in the library?</p>
        {options.length > 1 ? (
          <fieldset>
            <legend>Import as</legend>
            {options.map((option) => (
              <Fragment key={option.type}>
                <label>
                  <input
                    type="radio"
                    name="import-as"
                    value={option.type}
                    checked={importAs === option.type}
                    // When the file can import more than one way, focus
                    // opens on the checked Import As option — not the
                    // File name textbox below — so the first thing heard
                    // is the choice that decides what the file becomes.
                    // The marker follows the checked option, so the
                    // dialog's focus recovery also returns there. The
                    // description is tied to the radio so it is spoken
                    // with the option, not left as silent page text.
                    data-autofocus={importAs === option.type || undefined}
                    aria-describedby={`${descriptionId}-import-as-${option.type}`}
                    onChange={() => chooseImportAs(option.type)}
                  />
                  {option.label}
                </label>
                <p id={`${descriptionId}-import-as-${option.type}`}>{option.description}</p>
              </Fragment>
            ))}
          </fieldset>
        ) : (
          <p>{singleTypeSentence(options[0].type)}</p>
        )}
        <fieldset>
          <legend>Import choice</legend>
          <label>
            <input
              type="radio"
              name="import-choice"
              value="copy"
              checked={choice === 'copy'}
              aria-describedby={`${descriptionId}-import-choice-copy`}
              onChange={() => setChoice('copy')}
            />
            Make a copy
          </label>
          <p id={`${descriptionId}-import-choice-copy`}>
            A separate copy is stored in the library. The original file is left unchanged.
          </p>
          <label>
            <input
              type="radio"
              name="import-choice"
              value="alius"
              checked={choice === 'alius'}
              aria-describedby={`${descriptionId}-import-choice-alius`}
              onChange={() => setChoice('alius')}
            />
            Create an Alius
          </label>
          <p id={`${descriptionId}-import-choice-alius`}>
            A shortcut to the original file is stored in the library. The original stays where it is and can still be
            opened and edited in the app.
          </p>
          {pending.libraryEncrypted ? (
            <p>The library is encrypted, but the original file itself is not encrypted.</p>
          ) : null}
        </fieldset>
        <label>
          File name
          {/* Single-type files open with focus in the File name
              textbox; with an Import As choice, the checked option
              above takes focus instead. */}
          <input
            ref={nameInputRef}
            data-autofocus={options.length > 1 ? undefined : true}
            value={name}
            maxLength={200}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setName(event.target.value);
              if (error) setError('');
            }}
          />
        </label>
        {error ? (
          <p id={errorId} role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit">Import</button>
        <button type="button" onClick={() => onChoice('cancel')}>
          Cancel
        </button>
      </form>
    </Modal>
  );
}
