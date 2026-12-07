import { describe, expect, it, vi } from 'vitest';
import { AudioRecorder, type RecorderLike, type RecorderStream } from './recorder';

class FakeRecorder implements RecorderLike {
  readonly mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: { error?: { message?: string } }) => void) | null = null;
  started = false;
  stopped = false;
  paused = false;
  pauseCalls = 0;
  resumeCalls = 0;

  constructor(mimeType: string) {
    this.mimeType = mimeType;
  }

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.stopped = true;
    this.ondataavailable?.({ data: new Blob(['hello'], { type: 'audio/webm' }) });
    this.onstop?.();
  }

  pause(): void {
    this.paused = true;
    this.pauseCalls += 1;
  }

  resume(): void {
    this.paused = false;
    this.resumeCalls += 1;
  }
}

function makeRecorder() {
  let fake: FakeRecorder | null = null;
  const tracks = [{ stop: vi.fn() }];
  const stream: RecorderStream = { getTracks: () => tracks };
  const finished = vi.fn();
  const failed = vi.fn();
  const recorder = new AudioRecorder(
    {
      getUserMedia: async () => stream,
      createRecorder: (_stream, options) => {
        fake = new FakeRecorder(options.mimeType);
        return fake;
      },
      isTypeSupported: (mime) => mime === 'audio/webm;codecs=opus',
    },
    finished,
    failed,
  );
  return { recorder, finished, failed, tracks, getFake: () => fake };
}

describe('AudioRecorder', () => {
  it('records and delivers a blob with the picked mime type on stop', async () => {
    const { recorder, finished, tracks } = makeRecorder();
    await recorder.start();
    expect(recorder.status).toBe('recording');
    recorder.stop();
    expect(recorder.status).toBe('stopped');
    expect(finished).toHaveBeenCalledTimes(1);
    const recording = finished.mock.calls[0][0];
    expect(recording.extension).toBe('.webm');
    expect(recording.blob.size).toBeGreaterThan(0);
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it('records from the chosen microphone when a device is set', async () => {
    // The microphone dialog and Settings pass the chosen deviceId
    // through as an exact constraint; the default microphone is used
    // when none is set.
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    const recorder = new AudioRecorder(
      {
        getUserMedia,
        audioConstraint: { deviceId: { exact: 'mic-2' } },
        createRecorder: () => new FakeRecorder('audio/webm'),
        isTypeSupported: () => true,
      },
      vi.fn(),
      vi.fn(),
    );
    await recorder.start();
    expect(recorder.status).toBe('recording');
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'mic-2' } } });
  });

  it('ignores a second start while recording', async () => {
    const { recorder, getFake } = makeRecorder();
    await recorder.start();
    await recorder.start();
    expect(getFake()?.started).toBe(true);
    expect(recorder.status).toBe('recording');
  });

  it('reports a microphone failure without starting', async () => {
    const failed = vi.fn();
    const recorder = new AudioRecorder(
      {
        getUserMedia: async () => {
          throw new Error('Permission denied');
        },
        createRecorder: () => {
          throw new Error('unreachable');
        },
        isTypeSupported: () => true,
      },
      vi.fn(),
      failed,
    );
    await recorder.start();
    expect(recorder.status).toBe('error');
    expect(failed).toHaveBeenCalledWith('Permission denied', 'Error');
  });

  it('passes the error name through so a blocked microphone can be told apart', async () => {
    const failed = vi.fn();
    const recorder = new AudioRecorder(
      {
        getUserMedia: async () => {
          throw new DOMException('Permission denied', 'NotAllowedError');
        },
        createRecorder: () => {
          throw new Error('unreachable');
        },
        isTypeSupported: () => true,
      },
      vi.fn(),
      failed,
    );
    await recorder.start();
    expect(recorder.status).toBe('error');
    expect(failed).toHaveBeenCalledWith('Permission denied', 'NotAllowedError');
  });

  it('pauses and resumes the microphone without ending the recording', async () => {
    const { recorder, finished, getFake } = makeRecorder();
    await recorder.start();
    expect(recorder.pause()).toBe(true);
    expect(recorder.paused).toBe(true);
    expect(getFake()?.pauseCalls).toBe(1);
    // A second pause while already muted is a no-op, not a second pause.
    expect(recorder.pause()).toBe(false);
    expect(getFake()?.pauseCalls).toBe(1);
    expect(recorder.resume()).toBe(true);
    expect(recorder.paused).toBe(false);
    expect(getFake()?.resumeCalls).toBe(1);
    expect(recorder.resume()).toBe(false);
    expect(getFake()?.resumeCalls).toBe(1);
    recorder.stop();
    expect(finished).toHaveBeenCalledTimes(1);
    expect(recorder.status).toBe('stopped');
  });

  it('does not pause or resume when nothing is recording', async () => {
    const { recorder } = makeRecorder();
    expect(recorder.pause()).toBe(false);
    expect(recorder.resume()).toBe(false);
    expect(recorder.paused).toBe(false);
  });

  it('stops while muted and still delivers the recording', async () => {
    const { recorder, finished, getFake } = makeRecorder();
    await recorder.start();
    expect(recorder.pause()).toBe(true);
    recorder.stop();
    expect(getFake()?.stopped).toBe(true);
    expect(finished).toHaveBeenCalledTimes(1);
    expect(recorder.status).toBe('stopped');
    expect(recorder.paused).toBe(false);
  });

  it('drops the recording when stopped with discard, and still releases the microphone', async () => {
    const { recorder, finished, tracks } = makeRecorder();
    await recorder.start();
    recorder.stop({ discardFinishedRecording: true });
    expect(finished).not.toHaveBeenCalled();
    expect(recorder.status).toBe('stopped');
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it('delivers the recording when stopped without discard', async () => {
    const { recorder, finished } = makeRecorder();
    await recorder.start();
    recorder.stop();
    expect(finished).toHaveBeenCalledTimes(1);
  });

  it('reports a recorder error and stops the tracks', async () => {
    const { recorder, failed, tracks, getFake } = makeRecorder();
    await recorder.start();
    getFake()?.onerror?.({ error: { message: 'Device lost' } });
    expect(recorder.status).toBe('error');
    expect(failed).toHaveBeenCalledWith('Device lost');
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it('reports a throwing recorder constructor instead of letting start() reject', async () => {
    const failed = vi.fn();
    const finished = vi.fn();
    const tracks = [{ stop: vi.fn() }];
    const recorder = new AudioRecorder(
      {
        getUserMedia: async () => ({ getTracks: () => tracks }),
        createRecorder: () => {
          throw new Error('Recorder could not be created.');
        },
        isTypeSupported: () => true,
      },
      finished,
      failed,
    );
    // Before the guard, this await rejected: the caller awaited it
    // with no catch, so the failure was an unhandled rejection with no
    // announcement and the microphone stayed held.
    await recorder.start();
    expect(recorder.status).toBe('error');
    expect(failed).toHaveBeenCalledWith('Recorder could not be created.', 'Error');
    expect(finished).not.toHaveBeenCalled();
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it('delivers the whole recording on stop', async () => {
    // No live slices: everything arrives only on stop, as one Blob
    // covering the whole recording. (Live slices were removed in
    // 1.9.35: a MediaRecorder timeslice after the first carries no
    // WebM header and cannot be decoded on its own.)
    const { recorder, finished, getFake } = makeRecorder();
    await recorder.start();
    expect(getFake()?.started).toBe(true);
    recorder.stop();
    expect(finished).toHaveBeenCalledTimes(1);
    expect(finished.mock.calls[0][0].blob.size).toBeGreaterThan(0);
  });
});
