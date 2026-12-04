import { useState } from 'react';
import Modal from '../../components/Modal';
import {
  DEFAULT_TRANSCRIPTION_MODEL_ID,
  TRANSCRIPTION_MODELS,
  type TranscriptionModelOption,
} from '../../../shared/audio';

interface TranscriptionModelDialogProps {
  onDownload: (optionId: TranscriptionModelOption['id']) => void;
  onCancel: () => void;
  /**
   * Why the dialog is asking again: a saved choice that never
   * finished downloading re-opens the chooser instead of dictating
   * with a model that is not there.
   */
  notice?: string;
}

/**
 * First-use transcription choice: the smaller or the larger Whisper
 * model, with the larger preselected — it is noticeably more accurate.
 * Both are free, both download once and then run on the
 * machine, and both keep audio local. The radio group states each
 * model's size and the key difference, so the choice is made on
 * facts, not on a model name alone. Download is first and default.
 */
export function TranscriptionModelDialog({ onDownload, onCancel, notice }: TranscriptionModelDialogProps) {
  const [selected, setSelected] = useState<TranscriptionModelOption['id']>(
    DEFAULT_TRANSCRIPTION_MODEL_ID,
  );
  return (
    <Modal title="Choose a transcription model" titleId="transcription-model-title" onClose={onCancel}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onDownload(selected);
        }}
      >
        <p>
          Transcription runs on your machine, so your audio never leaves it. The model downloads
          once and is kept for later transcriptions. You can change the model later in Settings.
        </p>
        {notice ? <p>{notice}</p> : null}
        <fieldset>
          <legend>Transcription model</legend>
          {TRANSCRIPTION_MODELS.map((option) => (
            <label key={option.id}>
              <input
                type="radio"
                name="transcription-model"
                value={option.id}
                checked={selected === option.id}
                onChange={() => setSelected(option.id)}
              />
              {option.label} — {option.size}. {option.summary}
            </label>
          ))}
        </fieldset>
        <button type="submit" data-default>
          Download model
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </form>
    </Modal>
  );
}
