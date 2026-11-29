import Modal from '../../components/Modal';

/**
 * Why a dictation transcription failed: the model could not be
 * downloaded ('download'), or the model loaded but the recording
 * could not be transcribed ('transcribe').
 */
export type DictationTranscribeFailureKind = 'download' | 'transcribe';

interface DictationTranscribeFailedDialogProps {
  kind: DictationTranscribeFailureKind;
  /** The underlying error message, when one was reported. */
  detail?: string;
  onRetry: () => void;
  onDiscard: () => void;
}

/**
 * Dictation recorded words, but nothing was transcribed — and the
 * recording is still here. A status line used to be the whole story:
 * the failure was generic ("Dictation could not be transcribed"),
 * the recording was dropped, and the only way back was to speak
 * everything again. This dialog names what failed, keeps the
 * recording, and offers Retry transcription — which re-runs the
 * download and the transcription without speaking again — or Discard
 * recording.
 */
export function DictationTranscribeFailedDialog({
  kind,
  detail,
  onRetry,
  onDiscard,
}: DictationTranscribeFailedDialogProps) {
  const title =
    kind === 'download'
      ? 'The transcription model could not be downloaded'
      : 'Dictation could not be transcribed';
  return (
    <Modal
      role="alertdialog"
      title={title}
      titleId="dictation-transcribe-failed-title"
      describedBy="dictation-transcribe-failed-description"
      onClose={onDiscard}
    >
      <div id="dictation-transcribe-failed-description">
        {kind === 'download' ? (
          <p>
            Your words were recorded, but the transcription model could not be downloaded, so
            nothing was transcribed. Your recording is kept. Check that this computer is online,
            then choose Retry transcription to try again without speaking again.
          </p>
        ) : (
          <p>
            Your words were recorded, but they could not be transcribed. Your recording is kept.
            Choose Retry transcription to try again without speaking again, or Discard recording
            to delete it.
          </p>
        )}
        {detail ? <p>Details: {detail}</p> : null}
      </div>
      <button data-autofocus data-default type="button" onClick={onRetry}>
        Retry transcription
      </button>
      <button type="button" onClick={onDiscard}>
        Discard recording
      </button>
    </Modal>
  );
}
