import { useState } from 'react';
import Modal from '../../components/Modal';
import { microphoneDisplayLabel, type MicrophoneDevice } from '../../../shared/audio';

interface MicrophoneSourceDialogProps {
  devices: MicrophoneDevice[];
  onChoose: (device: MicrophoneDevice) => void;
  onCancel: () => void;
}

/**
 * Microphone choice, asked the first time dictation starts when more
 * than one microphone is available and none is chosen yet. Until now
 * dictation always recorded from the browser's default microphone
 * with no way to pick another — Tristen's 1.9.30 hypothesis for words
 * never appearing. The radio group names each microphone; when the
 * browser has not reported labels yet, numbered fallbacks keep the
 * list choosable. The choice is saved, so this asks once, and it can
 * be changed later in Settings.
 */
export function MicrophoneSourceDialog({ devices, onChoose, onCancel }: MicrophoneSourceDialogProps) {
  const [selected, setSelected] = useState(devices[0]?.deviceId ?? '');
  return (
    <Modal title="Choose a microphone" titleId="microphone-source-title" onClose={onCancel}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const device = devices.find((candidate) => candidate.deviceId === selected);
          if (device) onChoose(device);
        }}
      >
        <p>
          Dictation records from the microphone you choose. You can change it later in Settings.
        </p>
        <fieldset>
          <legend>Microphone</legend>
          {devices.map((device, index) => (
            <label key={device.deviceId}>
              <input
                type="radio"
                name="microphone-source"
                value={device.deviceId}
                checked={selected === device.deviceId}
                onChange={() => setSelected(device.deviceId)}
              />
              {microphoneDisplayLabel(device, index)}
            </label>
          ))}
        </fieldset>
        <button type="submit" data-default>
          Use this microphone
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </form>
    </Modal>
  );
}
