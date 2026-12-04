/**
 * Microphone recording for audio notes and dictation.
 *
 * The browser's MediaRecorder is wrapped in a small state machine
 * so the UI can announce recording, stopping, and failure in plain
 * language, and so tests can drive it with a fake recorder instead
 * of a real microphone. The recorded Blob is handed to the caller,
 * which saves it through the main-process bridge; this module never
 * touches the filesystem.
 */
import {
  pickRecordingMimeType,
  recordingExtension,
  type MicrophoneAudioConstraint,
  type MicrophoneConstraints,
} from '../../../shared/audio';

export type RecorderStatus = 'idle' | 'recording' | 'stopped' | 'error';

export interface RecorderStream {
  getTracks(): { stop(): void }[];
}

export interface RecorderLike {
  readonly mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((event: { error?: { message?: string } }) => void) | null;
  /**
   * Start recording. A timeslice asks the recorder to emit the audio
   * recorded so far that often, as dataavailable events, instead of
   * delivering everything only on stop — the mechanism live
   * dictation uses so words can be transcribed while the user is
   * still speaking.
   */
  start(timesliceMs?: number): void;
  stop(): void;
  /** Pause capture without ending the recording; resume() picks it back up. */
  pause(): void;
  /** Resume capture after pause(). */
  resume(): void;
}

export interface RecorderDeps {
  getUserMedia(constraints: MicrophoneConstraints): Promise<RecorderStream>;
  createRecorder(
    stream: RecorderStream,
    options: { mimeType: string },
  ): RecorderLike;
  isTypeSupported(mimeType: string): boolean;
  /**
   * Which microphone to record from: true for the default, or an exact
   * deviceId chosen in the microphone dialog or Settings. Defaults to
   * the default microphone.
   */
  audioConstraint?: MicrophoneAudioConstraint;
}

export interface FinishedRecording {
  blob: Blob;
  extension: string;
  mimeType: string;
}

/**
 * Options for one recording. A timeslice with an onChunk callback
 * turns the recorder into a live source: each slice of audio is
 * handed over as it is recorded, while the finished Blob on stop
 * still covers the whole recording. Without them the recorder
 * behaves as before — everything arrives only on stop.
 */
export interface RecorderStartOptions {
  timesliceMs?: number;
  onChunk?: (chunk: Blob) => void;
}

/**
 * Read a thrown value's message and name by shape. getUserMedia
 * rejects with a DOMException, which is not an Error in every
 * environment (jsdom included), so `instanceof Error` alone would
 * drop both fields and every denial would look like a generic
 * "Microphone is unavailable."
 */
function thrownErrorDetails(error: unknown, fallbackMessage: string): { message: string; name?: string } {
  if (typeof error === 'object' && error !== null) {
    const maybe = error as { message?: unknown; name?: unknown };
    if (typeof maybe.message === 'string') {
      return {
        message: maybe.message,
        name: typeof maybe.name === 'string' ? maybe.name : undefined,
      };
    }
  }
  return { message: fallbackMessage };
}

/**
 * Record one segment. Call start() once, then stop(); the finished
 * Blob arrives through onFinished. A failed start (no microphone,
 * permission denied, unsupported browser) reports through onError
 * with the browser's message kept for the status line and the error
 * name (for example 'NotAllowedError') so the caller can tell a
 * blocked microphone from any other failure.
 *
 * pause() mutes the microphone without ending the session: while
 * paused no audio is captured, and resume() picks the same recording
 * back up. The finished Blob covers only the unmuted parts — the
 * paused gap leaves no silence in it — so transcription just reads
 * what was actually spoken. stop({ discardFinishedRecording: true })
 * ends the recording without delivering it, for sessions that ended
 * somewhere the recording no longer belongs (the note was closed, or
 * the user left it); the microphone is still released.
 */
export class AudioRecorder {
  private recorder: RecorderLike | null = null;
  private stream: RecorderStream | null = null;
  private chunks: Blob[] = [];
  private mimeType = '';
  private discardOnFinish = false;
  private onChunk: ((chunk: Blob) => void) | null = null;
  status: RecorderStatus = 'idle';
  /** True while the microphone is muted with pause() during a recording. */
  paused = false;

  constructor(
    private readonly deps: RecorderDeps,
    private readonly onFinished: (recording: FinishedRecording) => void,
    private readonly onError: (message: string, name?: string) => void,
  ) {}

  async start(options?: RecorderStartOptions): Promise<void> {
    if (this.status === 'recording') return;
    this.chunks = [];
    this.paused = false;
    this.discardOnFinish = false;
    this.onChunk = options?.onChunk ?? null;
    let stream: RecorderStream;
    try {
      stream = await this.deps.getUserMedia({ audio: this.deps.audioConstraint ?? true });
    } catch (error) {
      this.status = 'error';
      const details = thrownErrorDetails(error, 'Microphone is unavailable.');
      this.onError(details.message, details.name);
      return;
    }
    this.stream = stream;
    this.mimeType = pickRecordingMimeType(this.deps.isTypeSupported);
    // The recorder constructor can throw (an unsupported stream, a
    // browser that cannot create a recorder for it), and start() used
    // to let that escape: the caller awaited it with no catch, so the
    // failure was an unhandled rejection with no announcement and the
    // microphone stayed held. Report it like any other start failure
    // instead, so the caller can announce it and offer a retry.
    let recorder: RecorderLike;
    try {
      recorder = this.deps.createRecorder(stream, { mimeType: this.mimeType });
    } catch (error) {
      this.stopTracks();
      this.status = 'error';
      const details = thrownErrorDetails(error, 'Recording could not start.');
      this.onError(details.message, details.name);
      return;
    }
    this.recorder = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data.size === 0) return;
      this.chunks.push(event.data);
      // The final slice arrives with stop(), before onstop: handing
      // it over here, like every other slice, means the caller sees
      // the whole recording as slices and the finished Blob is only
      // a fallback for a recording that never produced a slice.
      this.onChunk?.(event.data);
    };
    recorder.onstop = () => {
      this.stopTracks();
      this.status = 'stopped';
      this.paused = false;
      this.onChunk = null;
      if (this.discardOnFinish) {
        this.discardOnFinish = false;
        return;
      }
      this.onFinished({
        blob: new Blob(this.chunks, { type: this.mimeType || undefined }),
        extension: recordingExtension(this.mimeType),
        mimeType: this.mimeType,
      });
    };
    recorder.onerror = (event) => {
      this.stopTracks();
      this.status = 'error';
      this.paused = false;
      this.onChunk = null;
      this.onError(event.error?.message ?? 'Recording failed.');
    };
    try {
      recorder.start(options?.timesliceMs);
      this.status = 'recording';
    } catch (error) {
      this.stopTracks();
      this.status = 'error';
      const details = thrownErrorDetails(error, 'Recording could not start.');
      this.onError(details.message, details.name);
    }
  }

  stop(options?: { discardFinishedRecording?: boolean }): void {
    if (this.status !== 'recording' || !this.recorder) return;
    this.discardOnFinish = options?.discardFinishedRecording ?? false;
    try {
      this.recorder.stop();
    } catch {
      this.stopTracks();
      this.status = 'error';
      this.paused = false;
      this.onError('Recording could not stop.');
    }
  }

  /**
   * Mute the microphone without ending the session. Returns false
   * when there is nothing recording to mute, so the caller can leave
   * the announced state alone instead of claiming a change.
   */
  pause(): boolean {
    if (this.status !== 'recording' || this.paused || !this.recorder) return false;
    try {
      this.recorder.pause();
    } catch {
      return false;
    }
    this.paused = true;
    return true;
  }

  /**
   * Turn the microphone back on after pause(). Returns false when
   * there is nothing muted to resume.
   */
  resume(): boolean {
    if (this.status !== 'recording' || !this.paused || !this.recorder) return false;
    try {
      this.recorder.resume();
    } catch {
      return false;
    }
    this.paused = false;
    return true;
  }

  private stopTracks(): void {
    for (const track of this.stream?.getTracks() ?? []) {
      try {
        track.stop();
      } catch {
        // A track that is already stopped is fine to ignore.
      }
    }
    this.stream = null;
  }
}
