import { describe, expect, it, vi } from 'vitest';
import { LocalTranscriber, type Transcriber, type TranscriptionDeps } from './transcription';

function makeEngine(deps: Partial<TranscriptionDeps> = {}) {
  const createPipeline = vi.fn<TranscriptionDeps['createPipeline']>(
    async () => async () => ({ text: '  Hello world.  ' }),
  );
  const decodeAudio = vi.fn(async () => new Float32Array([0.1, 0.2, 0.3]));
  const engine = new LocalTranscriber({
    createPipeline,
    decodeAudio,
    ...deps,
  });
  return { engine, createPipeline, decodeAudio };
}

describe('LocalTranscriber', () => {
  it('loads the smaller model on WebGPU and reports progress', async () => {
    const { engine, createPipeline } = makeEngine();
    const progress = vi.fn();
    await engine.ensureModel('smaller', progress);
    expect(engine.status).toBe('ready');
    expect(engine.loadedModelId).toBe('onnx-community/whisper-base');
    expect(createPipeline).toHaveBeenCalledTimes(1);
    expect(createPipeline.mock.calls[0][1]).toBe('onnx-community/whisper-base');
    expect(createPipeline.mock.calls[0][2].device).toBe('webgpu');
  });

  it('reports per-file download progress with the file name', async () => {
    // The app announces download milestones from this report, so the
    // file name must travel with the fraction: without it the app
    // cannot tell one file's 50% from the next file starting over.
    const createPipeline = vi.fn<TranscriptionDeps['createPipeline']>(
      async (_task, _model, options) => {
        options.progress_callback?.({ status: 'progress', file: 'config.json', progress: 100 });
        options.progress_callback?.({ status: 'done', file: 'config.json' });
        options.progress_callback?.({ status: 'progress', file: 'onnx/encoder_model.onnx', progress: 50 });
        const transcribe: Transcriber = async () => ({ text: 'hi' });
        return transcribe;
      },
    );
    const { engine } = makeEngine({ createPipeline });
    const progress = vi.fn();
    await engine.ensureModel('smaller', progress);
    expect(progress).toHaveBeenCalledWith({ fraction: 1, file: 'config.json' });
    expect(progress).toHaveBeenCalledWith({ fraction: 0.5, file: 'onnx/encoder_model.onnx' });
    expect(progress).toHaveBeenCalledWith({ fraction: 1, file: 'config.json' });
  });

  it('loads the larger model when asked', async () => {
    const { engine } = makeEngine();
    await engine.ensureModel('larger');
    expect(engine.loadedModelId).toBe('onnx-community/whisper-small');
  });

  it('does not reload a model that is already loaded', async () => {
    const { engine, createPipeline } = makeEngine();
    await engine.ensureModel('smaller');
    await engine.ensureModel('smaller');
    expect(createPipeline).toHaveBeenCalledTimes(1);
  });

  it('falls back to WASM when WebGPU is unavailable', async () => {
    const createPipeline = vi.fn<TranscriptionDeps['createPipeline']>(
      async (_task, _model, options) => {
        if (options.device === 'webgpu') throw new Error('WebGPU is not available.');
        const transcribe: Transcriber = async () => ({ text: 'hi' });
        return transcribe;
      },
    );
    const { engine } = makeEngine({ createPipeline });
    await engine.ensureModel('smaller');
    expect(engine.status).toBe('ready');
    expect(createPipeline).toHaveBeenCalledTimes(2);
    expect(createPipeline.mock.calls[1][2].device).toBe('wasm');
  });

  it('transcribes audio and trims the result', async () => {
    const { engine, decodeAudio, createPipeline } = makeEngine();
    const blob = new Blob(['audio'], { type: 'audio/webm' });
    const text = await engine.transcribe(blob, 'smaller');
    expect(text).toBe('Hello world.');
    expect(decodeAudio).toHaveBeenCalledWith(blob);
    expect(createPipeline).toHaveBeenCalledTimes(1);
    expect(engine.status).toBe('ready');
  });

  it('reports an error when transcription fails', async () => {
    const { engine } = makeEngine({
      createPipeline: async () => async () => {
        throw new Error('Inference failed.');
      },
    });
    await expect(engine.transcribe(new Blob(['x']), 'smaller')).rejects.toThrow('Inference failed.');
    expect(engine.status).toBe('error');
  });

  it('transcribes as English, so short clips are not misdetected as another language', async () => {
    // Whisper auto-detects the language on every call, and on a
    // short clip — a live dictation chunk, a brief audio note — that
    // detection is unreliable and a wrong guess produces garbage
    // instead of words. The app's interface is English, so the call
    // says so instead of leaving it to detection.
    const transcribe = vi.fn<Transcriber>(async () => ({ text: 'hi' }));
    const { engine } = makeEngine({
      createPipeline: async () => transcribe,
    });
    await engine.transcribe(new Blob(['x']), 'larger');
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(transcribe).toHaveBeenCalledWith(expect.any(Float32Array), {
      language: 'english',
      task: 'transcribe',
    });
  });
});
