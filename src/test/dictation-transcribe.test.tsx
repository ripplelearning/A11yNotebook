import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../renderer/App';
import type { NotebookBridge } from '../shared/bridge';
import type { MenuCommand } from '../shared/ipc';
import type { VaultInfo } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/settings';
import type { NotebookSettings } from '../shared/settings';
import { vaultExtensions } from './vault-extensions';

/**
 * Dictation transcription (1.9.28 retest): words were spoken with
 * dictation and the microphone on, but nothing was transcribed. The
 * mechanism, verified against a production build: the packaged
 * renderer's Content Security Policy refused the Whisper model
 * download from Hugging Face Hub, so no model could ever load in the
 * shipped build — while development, which injects no CSP, worked.
 * The model choice was saved when picked, the download happens later
 * at transcribe time, and the failure surfaced only as the generic
 * "Dictation could not be transcribed" line, with the recording
 * dropped and no way to retry.
 *
 * The fix: the CSP allows the model hosts; a saved choice whose model
 * never downloaded asks again instead of dictating with no model; a
 * download or transcription failure keeps the recording and opens an
 * announced dialog with Retry transcription; and the words land in
 * the note they were dictated into, at the latest content, not a
 * stale snapshot.
 *
 * The transcriber is mocked at the module boundary: the real one
 * would download a model. The mock records the calls so the tests
 * can show Retry re-running the download and the transcription
 * without speaking again (the microphone is used once).
 */

const transcriberMocks = vi.hoisted(() => ({
  ensureModel: vi.fn<(optionId: string) => Promise<void>>(async () => {}),
  transcribe: vi.fn<(blob: Blob, optionId: string) => Promise<string>>(async () => 'Hello world.'),
}));

vi.mock('../renderer/features/audio/transcription', () => {
  class FakeLocalTranscriber {
    loadedModelId: string | null = null;
    status = 'idle';
    async ensureModel(optionId: string): Promise<void> {
      await transcriberMocks.ensureModel(optionId);
      this.loadedModelId =
        optionId === 'smaller' ? 'onnx-community/whisper-base' : 'onnx-community/whisper-small';
      this.status = 'ready';
    }
    async transcribe(blob: Blob, optionId: string): Promise<string> {
      this.status = 'transcribing';
      const text = await transcriberMocks.transcribe(blob, optionId);
      this.status = 'ready';
      return text;
    }
  }
  return { LocalTranscriber: FakeLocalTranscriber };
});

/** Stand-in for the browser's MediaRecorder: the app drives it through the same calls. */
class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = [];
  static isTypeSupported = () => true;
  readonly mimeType = 'audio/webm';
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: { error?: { message?: string } }) => void) | null = null;

  constructor() {
    FakeMediaRecorder.instances.push(this);
  }

  start() {
    this.state = 'recording';
  }

  stop() {
    this.state = 'inactive';
    // A real MediaRecorder fires onstop asynchronously after stop()
    // returns, so the stop itself finishes — and the app's "Stopping
    // dictation." status lands — before transcription starts. Firing
    // here synchronously would run transcription inside the stop
    // click, so the click's later "Stopping dictation." status would
    // overwrite the transcription's "Downloading..." status in the
    // same batch, and the download announcement would never surface.
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) });
      this.onstop?.();
    });
  }

  pause() {
    this.state = 'paused';
  }

  resume() {
    this.state = 'recording';
  }
}

let mediaDevicesDescriptor: PropertyDescriptor | undefined;

const NOTE_CONTENT = '# Idea\n\nSome text to dictate into.\n';
const OTHER_CONTENT = '# Other\n\nAn unrelated note.\n';

function installBridge(
  getUserMedia: (constraints: { audio: boolean }) => Promise<unknown>,
  settingsOverride: Partial<NotebookSettings> = {},
  entries: { name: string; content: string }[] = [{ name: 'Idea.md', content: NOTE_CONTENT }],
) {
  const vault: VaultInfo = {
    name: 'Study',
    path: '/study',
    entries: entries.map((entry) => ({
      name: entry.name,
      path: entry.name,
      kind: 'note' as const,
      provenance: 'created' as const,
    })),
  };
  const saveSettings = vi.fn(async () => undefined);
  const readNote = vi.fn(async (path: string) => entries.find((entry) => entry.name === path)?.content ?? '');
  const bridge = {
    vault: {
      ...vaultExtensions(),
      open: vi.fn(async () => vault),
      get: vi.fn(async () => vault),
      readNote,
      saveNote: vi.fn(async () => undefined),
      saveSettings,
      getTasks: vi.fn(async () => []),
      getLinkIndex: vi.fn(async () => ({ links: [] })),
      getBookmarks: vi.fn(async () => []),
      getSettings: vi.fn(async () => ({
        ...DEFAULT_SETTINGS,
        autosaveDelay: 0,
        showCommandButtons: true,
        ...settingsOverride,
      })),
    },
    updater: {
      check: vi.fn(),
      download: vi.fn(),
      installNow: vi.fn(),
      onStatus: vi.fn(() => () => undefined),
    },
    setShortcutCaptureActive: vi.fn(),
    onMenuCommand: (callback: (command: MenuCommand) => void) => {
      return () => {
        void callback;
      };
    },
  };
  window.a11yNotebook = bridge as unknown as NotebookBridge;
  mediaDevicesDescriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia },
    configurable: true,
  });
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  return { getUserMedia, saveSettings };
}

beforeEach(() => {
  transcriberMocks.ensureModel.mockReset();
  transcriberMocks.ensureModel.mockImplementation(async () => {});
  transcriberMocks.transcribe.mockReset();
  transcriberMocks.transcribe.mockImplementation(async () => 'Hello world.');
});

afterEach(() => {
  cleanup();
  delete window.a11yNotebook;
  vi.unstubAllGlobals();
  if (mediaDevicesDescriptor) {
    Object.defineProperty(navigator, 'mediaDevices', mediaDevicesDescriptor);
  } else {
    delete (navigator as unknown as Record<string, unknown>).mediaDevices;
  }
  mediaDevicesDescriptor = undefined;
  FakeMediaRecorder.instances = [];
});

async function openNoteInEditMode(): Promise<HTMLTextAreaElement> {
  await screen.findByRole('heading', { name: 'Study' });
  fireEvent.keyDown(document.body, { key: 'V', ctrlKey: true, shiftKey: true });
  fireEvent.click(await screen.findByRole('treeitem', { name: /Idea\.md/ }));
  await screen.findByRole('heading', { name: 'Idea', level: 2 });
  fireEvent.keyDown(document.body, { key: 'e', ctrlKey: true });
  return (await screen.findByRole('textbox', { name: 'Markdown source' })) as HTMLTextAreaElement;
}

async function startDictation(): Promise<FakeMediaRecorder> {
  fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
  await screen.findByRole('button', { name: 'Stop dictation' });
  expect(FakeMediaRecorder.instances).toHaveLength(1);
  const recorder = FakeMediaRecorder.instances[0];
  expect(recorder.state).toBe('recording');
  return recorder;
}

async function stopDictation(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }));
}

/**
 * The status message renders twice (footer status bar and the right
 * pane's "Last action"), so assert on the footer copy — the one a
 * screen reader announces from the live region.
 */
async function expectStatus(text: string): Promise<void> {
  const bar = screen.getByRole('contentinfo', { name: 'Status bar' });
  expect(await within(bar).findByText(text)).toBeInTheDocument();
}

describe('dictation transcription', () => {
  it('inserts the transcribed words on first use and records that the model downloaded', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    const { saveSettings } = installBridge(getUserMedia);
    render(<App />);
    await openNoteInEditMode();

    // No model chosen yet: the chooser asks, with no re-ask notice.
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    const chooser = await screen.findByRole('dialog', { name: 'Choose a transcription model' });
    expect(within(chooser).queryByText(/has not downloaded yet/)).not.toBeInTheDocument();
    fireEvent.click(within(chooser).getByRole('button', { name: 'Download model' }));
    await expectStatus('Dictating. Press Ctrl+Alt+D again to stop, or F9 to turn the microphone off.');

    await stopDictation();
    await expectStatus('Dictation inserted.');
    const textbox = screen.getByRole('textbox', { name: 'Markdown source' }) as HTMLTextAreaElement;
    expect(textbox.value).toContain('Hello world.');
    expect(transcriberMocks.ensureModel).toHaveBeenCalledWith('smaller');
    expect(transcriberMocks.transcribe).toHaveBeenCalledTimes(1);
    // The download is recorded, so the next dictation trusts the choice.
    await vi.waitFor(() =>
      expect(saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({ transcriptionModelsDownloaded: ['smaller'] }),
      ),
    );
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('asks for the model again when the saved choice never downloaded', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(getUserMedia, { transcriptionModel: 'smaller' });
    render(<App />);
    await openNoteInEditMode();

    // The choice is saved from an earlier run, but its files never
    // downloaded: dictating now would record words nothing can
    // transcribe, so the chooser asks again instead.
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    const chooser = await screen.findByRole('dialog', { name: 'Choose a transcription model' });
    expect(
      within(chooser).getByText(/has not downloaded yet/),
    ).toBeInTheDocument();
    fireEvent.click(within(chooser).getByRole('button', { name: 'Download model' }));
    await expectStatus('Dictating. Press Ctrl+Alt+D again to stop, or F9 to turn the microphone off.');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('does not ask again in the same session after the model was chosen and the session ended without a download', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(getUserMedia);
    render(<App />);
    await openNoteInEditMode();

    // No model chosen yet: the chooser asks, with no re-ask notice.
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    const chooser = await screen.findByRole('dialog', { name: 'Choose a transcription model' });
    expect(within(chooser).queryByText(/has not downloaded yet/)).not.toBeInTheDocument();
    fireEvent.click(within(chooser).getByRole('button', { name: 'Download model' }));
    await expectStatus('Dictating. Press Ctrl+Alt+D again to stop, or F9 to turn the microphone off.');

    // Closing the note ends the session and drops the recording, so no
    // transcription starts and the model is never recorded as
    // downloaded — the same state as the November 26 run, but in this
    // session the model was just confirmed.
    fireEvent.keyDown(window, { key: 'w', ctrlKey: true });
    await expectStatus('Dictation stopped. The note was closed, so the recording was not saved.');
    expect(transcriberMocks.transcribe).not.toHaveBeenCalled();

    // Dictating again trusts the choice made in this session: no
    // chooser, straight to the microphone. The re-ask is for a choice
    // saved in an earlier session, not this one.
    await openNoteInEditMode();
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    expect(screen.queryByRole('dialog', { name: 'Choose a transcription model' })).not.toBeInTheDocument();
    await screen.findByRole('button', { name: 'Stop dictation' });
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('keeps the recording when the model download fails, and Retry transcribes without speaking again', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(getUserMedia, {
      transcriptionModel: 'smaller',
      transcriptionModelsDownloaded: ['smaller'],
    });
    transcriberMocks.ensureModel.mockRejectedValueOnce(new Error('Failed to fetch'));
    render(<App />);
    await openNoteInEditMode();
    await startDictation();

    await stopDictation();
    const dialog = await screen.findByRole('alertdialog', {
      name: 'The transcription model could not be downloaded',
    });
    expect(within(dialog).getByText(/Your recording is kept/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Details: Failed to fetch/)).toBeInTheDocument();
    expect(transcriberMocks.transcribe).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry transcription' }));
    await expectStatus('Dictation inserted.');
    const textbox = screen.getByRole('textbox', { name: 'Markdown source' }) as HTMLTextAreaElement;
    expect(textbox.value).toContain('Hello world.');
    // The download was retried; the microphone was not used again.
    expect(transcriberMocks.ensureModel).toHaveBeenCalledTimes(2);
    expect(transcriberMocks.transcribe).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('keeps the recording when transcription fails after the model loads, and Retry inserts it', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(getUserMedia, {
      transcriptionModel: 'smaller',
      transcriptionModelsDownloaded: ['smaller'],
    });
    transcriberMocks.transcribe.mockRejectedValueOnce(new Error('Inference failed.'));
    render(<App />);
    await openNoteInEditMode();
    await startDictation();

    await stopDictation();
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Dictation could not be transcribed',
    });
    expect(within(dialog).getByText(/Your recording is kept/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Details: Inference failed\./)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry transcription' }));
    await expectStatus('Dictation inserted.');
    const textbox = screen.getByRole('textbox', { name: 'Markdown source' }) as HTMLTextAreaElement;
    expect(textbox.value).toContain('Hello world.');
    // The model was already loaded, so only the transcription re-ran.
    expect(transcriberMocks.ensureModel).toHaveBeenCalledTimes(1);
    expect(transcriberMocks.transcribe).toHaveBeenCalledTimes(2);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('discards the recording when the user chooses Discard recording', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(getUserMedia, {
      transcriptionModel: 'smaller',
      transcriptionModelsDownloaded: ['smaller'],
    });
    transcriberMocks.ensureModel.mockRejectedValueOnce(new Error('Failed to fetch'));
    render(<App />);
    await openNoteInEditMode();
    await startDictation();

    await stopDictation();
    const dialog = await screen.findByRole('alertdialog', {
      name: 'The transcription model could not be downloaded',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard recording' }));
    await expectStatus('Recording discarded.');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    const textbox = screen.getByRole('textbox', { name: 'Markdown source' }) as HTMLTextAreaElement;
    expect(textbox.value).not.toContain('Hello world.');
    expect(transcriberMocks.transcribe).not.toHaveBeenCalled();
  });

  it('keeps words typed while the model was downloading', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(getUserMedia, {
      transcriptionModel: 'smaller',
      transcriptionModelsDownloaded: ['smaller'],
    });
    let resolveLoad!: () => void;
    const loadGate = new Promise<void>((resolve) => {
      resolveLoad = resolve;
    });
    transcriberMocks.ensureModel.mockImplementationOnce(() => loadGate);
    render(<App />);
    const textbox = await openNoteInEditMode();
    await startDictation();

    await stopDictation();
    await expectStatus('Downloading the transcription model. This happens once.');
    // The user keeps typing while the download runs.
    fireEvent.change(textbox, { target: { value: `${NOTE_CONTENT} typed words` } });
    expect(textbox.value).toContain('typed words');

    resolveLoad();
    await expectStatus('Dictation inserted.');
    // The typed words survive: the insertion reads the latest content,
    // not the snapshot from when dictation started.
    expect(textbox.value).toContain('typed words');
    expect(textbox.value).toContain('Hello world.');
  });

  it('inserts into the dictated note, not the note switched to while downloading', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(
      getUserMedia,
      {
        transcriptionModel: 'smaller',
        transcriptionModelsDownloaded: ['smaller'],
      },
      [
        { name: 'Idea.md', content: NOTE_CONTENT },
        { name: 'Other.md', content: OTHER_CONTENT },
      ],
    );
    let resolveLoad!: () => void;
    const loadGate = new Promise<void>((resolve) => {
      resolveLoad = resolve;
    });
    transcriberMocks.ensureModel.mockImplementationOnce(() => loadGate);
    render(<App />);
    await openNoteInEditMode();
    await startDictation();

    await stopDictation();
    await expectStatus('Downloading the transcription model. This happens once.');
    // While the download runs, the user opens the other note.
    fireEvent.keyDown(document.body, { key: 'V', ctrlKey: true, shiftKey: true });
    fireEvent.click(await screen.findByRole('treeitem', { name: /Other\.md/ }));
    await screen.findByRole('heading', { name: 'Other', level: 2 });

    resolveLoad();
    await expectStatus('Dictation inserted.');
    // The words went into Idea, not Other.
    fireEvent.keyDown(document.body, { key: 'V', ctrlKey: true, shiftKey: true });
    fireEvent.click(await screen.findByRole('treeitem', { name: /Idea\.md/ }));
    await vi.waitFor(() => {
      const box = screen.queryByRole('textbox', { name: 'Markdown source' });
      if (box) {
        expect((box as HTMLTextAreaElement).value).toContain('Hello world.');
      } else {
        expect(screen.getByText(/Hello world\./)).toBeInTheDocument();
      }
    });
    fireEvent.keyDown(document.body, { key: 'V', ctrlKey: true, shiftKey: true });
    fireEvent.click(await screen.findByRole('treeitem', { name: /Other\.md/ }));
    await screen.findByRole('heading', { name: 'Other', level: 2 });
    expect(screen.queryByText(/Hello world\./)).not.toBeInTheDocument();
  });
});
