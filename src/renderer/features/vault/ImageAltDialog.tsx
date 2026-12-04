import { useState } from 'react';
import Modal from '../../components/Modal';

interface Props {
  /** Description the source already provides, or the file-name fallback when it provides none. */
  initialAlt: string;
  fileName: string;
  onSubmit: (alt: string) => void;
  onClose: () => void;
}

/**
 * Ask for a pasted picture's description before it is stored. The
 * description is shown in an editable box when the source already
 * provides one (copied HTML alt text) and asked for when it does not.
 * A picture without a description is stripped by the note sanitizer,
 * so the description is required: accepting the suggested file-name
 * text keeps the picture instead of silently losing it.
 */
export default function ImageAltDialog({ initialAlt, fileName, onSubmit, onClose }: Props) {
  const [alt, setAlt] = useState(initialAlt);
  const [error, setError] = useState('');
  return (
    <Modal title="Describe the pasted picture" titleId="image-alt-title" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!alt.trim()) {
            setError('Enter a description for the picture. Pictures need a description so screen readers can announce them.');
            return;
          }
          onSubmit(alt.trim());
        }}
      >
        <p>
          Pasting “{fileName}” into the note. The description is saved with the picture and used when the
          picture is inserted into a note.
        </p>
        <label>
          Image description
          <input data-autofocus value={alt} maxLength={2000} onChange={(event) => setAlt(event.target.value)} />
        </label>
        {error ? <p role="alert">{error}</p> : null}
        <button type="submit" data-default>
          Paste picture
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </form>
    </Modal>
  );
}
