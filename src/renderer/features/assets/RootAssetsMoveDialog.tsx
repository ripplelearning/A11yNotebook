import { useState } from 'react';
import Modal from '../../components/Modal';
import type { AssetSaveLocation } from './AssetsWorkspace';

interface Props {
  /** How many library-root cognitive tools will move. */
  count: number;
  /** Destination notebooks and sub-sections, Templates included; never the library root. */
  destinations: AssetSaveLocation[];
  /** The current notebook, preselected when it is a destination. */
  defaultDestination?: string;
  onMove: (destination: string) => Promise<void>;
  onClose: () => void;
}

/**
 * Move every library-root cognitive tool into one notebook. Focus
 * lands on the Destination notebook select, preselected to the
 * current notebook; Escape or Cancel closes without moving anything,
 * and focus returns to the button that opened the dialog.
 */
export default function RootAssetsMoveDialog({ count, destinations, defaultDestination = '', onMove, onClose }: Props) {
  const [destination, setDestination] = useState(
    destinations.some((candidate) => candidate.path === defaultDestination)
      ? defaultDestination
      : (destinations[0]?.path ?? ''),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal title="Move library root cognitive tools" titleId="root-assets-move-title" onClose={onClose}>
      <h2 id="root-assets-move-title">Move library root cognitive tools</h2>
      <p>
        {count === 1
          ? 'The cognitive tool at the library root will move into the notebook you choose. Its name and contents do not change.'
          : `The ${count} cognitive tools at the library root will move into the notebook you choose. Their names and contents do not change.`}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!destination || busy) return;
          setBusy(true);
          void onMove(destination)
            .then(onClose)
            .catch((failure: Error) => {
              setError(failure.message);
              setBusy(false);
            });
        }}
      >
        <label>
          Destination notebook
          <select
            data-autofocus
            value={destination}
            disabled={busy}
            onChange={(event) => setDestination(event.target.value)}
          >
            {destinations.map((candidate) => (
              <option key={candidate.path} value={candidate.path}>
                {candidate.label}
              </option>
            ))}
          </select>
        </label>
        {error ? <p role="alert">{error}</p> : null}
        <button type="submit" data-default disabled={busy || !destination}>
          Move
        </button>
        <button type="button" onClick={onClose} disabled={busy}>
          Cancel
        </button>
      </form>
    </Modal>
  );
}
