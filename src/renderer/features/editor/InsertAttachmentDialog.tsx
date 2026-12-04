import { useEffect, useRef, useState } from 'react';
import Modal from '../../components/Modal';
import { applyTextEdit, insertionEdit } from './formatting';
import type { RefObject } from 'react';

export function relativeReference(source: string, target: string) {
  const from = source.split('/').slice(0, -1);
  const to = target.split('/');
  while (from.length && from[0] === to[0]) {
    from.shift();
    to.shift();
  }
  return [...from.map(() => '..'), ...to.map(encodeURIComponent)].join('/');
}

const IMAGE_PATTERN = /\.(?:png|jpe?g|gif|webp|bmp)$/i;

export default function InsertAttachmentDialog({
  paths,
  notePath,
  textareaRef,
  onChange,
  onClose,
  announce,
  readingMode = false,
  onAppend,
  getStoredAlt,
  onSaveAlt,
}: {
  paths: string[];
  notePath: string;
  textareaRef: RefObject<HTMLTextAreaElement>;
  onChange: (content: string) => void;
  onClose: () => void;
  announce: (message: string) => void;
  /**
   * Reading mode has no editor caret, so the reference is appended to
   * the end of the note through onAppend instead of inserted at the
   * caret. The dialog is otherwise the same: choose a library file and
   * describe it.
   */
  readingMode?: boolean;
  onAppend?: (reference: string) => void;
  /** Description already stored for a picture (image-alts store), shown for editing when present. */
  getStoredAlt?: (path: string) => Promise<string>;
  /** Keep the picture's stored description in step with the inserted reference. */
  onSaveAlt?: (path: string, alt: string) => Promise<void>;
}) {
  const [path, setPath] = useState(paths[0] ?? '');
  const [label, setLabel] = useState('');
  const [selection] = useState(() => ({
    content: textareaRef.current?.value,
    start: textareaRef.current?.selectionStart ?? 0,
    end: textareaRef.current?.selectionEnd ?? 0,
  }));
  const [error, setError] = useState('');
  const getStoredAltRef = useRef(getStoredAlt);
  getStoredAltRef.current = getStoredAlt;
  const isImage = IMAGE_PATTERN.test(path);
  // The description belongs to the chosen file: switching files resets
  // it, and a picture that already has a stored description shows it
  // in the editable box instead of asking for a fresh one.
  useEffect(() => {
    let cancelled = false;
    const stored = getStoredAltRef.current;
    if (!stored || !IMAGE_PATTERN.test(path)) {
      setLabel('');
      return;
    }
    void stored(path)
      .then((alt) => {
        if (!cancelled) setLabel(alt);
      })
      .catch(() => {
        if (!cancelled) setLabel('');
      });
    return () => {
      cancelled = true;
    };
  }, [path]);
  return (
    <Modal title="Insert image or attachment" titleId="insert-attachment-title" onClose={onClose}>
      <p>Import new files into a notebook first, then choose one of the library attachments here.</p>
      {readingMode ? <p>The reference is added to the end of the note.</p> : null}
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!readingMode) {
            const textarea = textareaRef.current;
            if (!textarea || textarea.value !== selection.content) {
              setError('The note changed. Cancel and try again.');
              return;
            }
          }
          if (!path || !label.trim()) {
            setError('Choose a file and enter its description.');
            return;
          }
          const image = IMAGE_PATTERN.test(path);
          const escaped = label.trim().replace(/[\\[\]]/g, '\\$&');
          const reference = `${image ? '!' : ''}[${escaped}](${relativeReference(notePath, path)})`;
          if (image && onSaveAlt) {
            try {
              await onSaveAlt(path, label.trim());
            } catch {
              announce('Attachment inserted, but its description could not be saved for next time.');
            }
          }
          onClose();
          if (readingMode) {
            onAppend?.(reference);
            announce('Attachment reference added to the end of the note.');
            return;
          }
          requestAnimationFrame(() => {
            const textarea = textareaRef.current;
            if (!textarea || textarea.value !== selection.content) return;
            applyTextEdit(textarea, insertionEdit(selection.start, selection.end, reference), onChange);
            announce('Attachment reference inserted.');
          });
        }}
      >
        <label>
          Library attachment
          <select data-autofocus value={path} onChange={(event) => setPath(event.target.value)}>
            {paths.map((relative) => (
              <option key={relative}>{relative}</option>
            ))}
          </select>
        </label>
        <label>
          {isImage ? 'Image alternative text' : 'Link text'}
          <input required value={label} maxLength={2000} onChange={(event) => setLabel(event.target.value)} />
        </label>
        {error ? <p role="alert">{error}</p> : null}
        <button type="submit" disabled={!paths.length}>
          Insert attachment
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </form>
    </Modal>
  );
}
