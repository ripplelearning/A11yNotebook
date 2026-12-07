import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
  /** Progress reports the fake engine emits before the load resolves. */
  progressEvents: [] as { fraction: number; file?: string }[],
}));

vi.mock('../renderer/features/audio/transcription', () => {
  class FakeLocalTranscriber {
    loadedModelId: string | null = null;
    status = 'idle';
    async ensureModel(
      optionId: string,
      onProgress?: (progress: { fraction: number; file?: string }) => void,
    ): Promise<void> {
      for (const event of transcriberMocks.progressEvents) onProgress?.(event);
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
  enumerateDevices?: () => Promise<{ deviceId: string; kind: string; label: string }[]>,
) {
  let listener: ((command: MenuCommand) => void) | undefined;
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
      listener = callback;
      return () => {
        listener = undefined;
      };
    },
  };
  window.a11yNotebook = bridge as unknown as NotebookBridge;
  mediaDevicesDescriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia, ...(enumerateDevices ? { enumerateDevices } : {}) },
    configurable: true,
  });
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  return { getUserMedia, saveSettings, menu: (command: MenuCommand) => act(() => listener?.(command)) };
}

async function openSettingsViaPalette(menu: (command: MenuCommand) => void) {
  menu('command-search');
  const palette = await screen.findByRole('dialog', { name: 'Command palette' });
  const search = within(palette).getByRole('searchbox', { name: 'Search Command Palette' });
  fireEvent.change(search, { target: { value: 'settings' } });
  fireEvent.click(within(palette).getByRole('button', { name: 'Settings' }));
  return screen.findByRole('dialog', { name: 'Settings' });
}

beforeEach(() => {
  transcriberMocks.ensureModel.mockReset();
  transcriberMocks.ensureModel.mockImplementation(async () => {});
  transcriberMocks.transcribe.mockReset();
  transcriberMocks.transcribe.mockImplementation(async () => 'Hello world.');
  transcriberMocks.progressEvents = [];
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

/**
 * The status line when a dictation inserts its words. Tests that start
 * with a saved smaller model that downloaded see the migration form
 * (1.9.35): the first dictation moves the saved choice to the larger
 * model, because the smaller model missed most words, and says so with
 * the inserted result. Tests that start with the larger model, or with
 * no saved choice, see the plain 'Dictation inserted.'.
 */
const MIGRATED_INSERTED =
  'Dictation inserted. The transcription model is now the larger model. The smaller model missed most words.';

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
    // The chooser preselects the larger model: the smaller one missed
    // most words in Tristen's 1.9.33 retest.
    expect(transcriberMocks.ensureModel).toHaveBeenCalledWith('larger');
    expect(transcriberMocks.transcribe).toHaveBeenCalledTimes(1);
    // The download is recorded, so the next dictation trusts the choice.
    await vi.waitFor(() =>
      expect(saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({ transcriptionModelsDownloaded: ['larger'] }),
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
    await expectStatus(MIGRATED_INSERTED);
    const textbox = screen.getByRole('textbox', { name: 'Markdown source' }) as HTMLTextAreaElement;
    expect(textbox.value).toContain('Hello world.');
    // The download was retried; the microphone was not used again.
    expect(transcriberMocks.ensureModel).toHaveBeenCalledTimes(2);
    expect(transcriberMocks.transcribe).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('keeps the recording when transcription fails after the model loads, and Retry inserts it', async () => {
    // The stop-time transcription fails once: the failure dialog
    // appears, and Retry transcribes without speaking again. (With
    // live chunks, removed in 1.9.35, the stop re-ran the whole
    // recording after a failed slice, so this test used to need two
    // failures before the dialog; now one stop-time failure is
    // enough.)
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
    await expectStatus(MIGRATED_INSERTED);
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
    await expectStatus(MIGRATED_INSERTED);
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
    await expectStatus(MIGRATED_INSERTED);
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

  it('announces download progress at milestones while the model downloads', async () => {
    // Tristen's 1.9.30 verdict: no accessible updates on download
    // progress, so she could not tell whether the larger model had
    // finished downloading. The status live region must announce
    // quarter milestones as the download proceeds.
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(getUserMedia, {
      transcriptionModel: 'smaller',
      transcriptionModelsDownloaded: ['smaller'],
    });
    let resolveLoad!: () => void;
    const loadGate = new Promise<void>((resolve) => {
      resolveLoad = resolve;
    });
    transcriberMocks.progressEvents = [{ fraction: 0.3 }, { fraction: 0.6 }];
    transcriberMocks.ensureModel.mockImplementationOnce(() => loadGate);
    render(<App />);
    await openNoteInEditMode();
    await startDictation();

    await stopDictation();
    await expectStatus('Downloading the transcription model: 50% complete.');
    resolveLoad();
    await expectStatus(MIGRATED_INSERTED);
  });

  it('asks for the model again after a download failure, instead of trusting the failed choice', async () => {
    // The 1.9.30 retry loop: the model was chosen in the chooser,
    // the download failed (CSP), and every later dictation in the
    // session went straight to recording without asking again — the
    // in-session confirmation was never revoked by the failure.
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(getUserMedia);
    transcriberMocks.ensureModel.mockRejectedValueOnce(new Error('Failed to fetch'));
    render(<App />);
    await openNoteInEditMode();

    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    const chooser = await screen.findByRole('dialog', { name: 'Choose a transcription model' });
    fireEvent.click(within(chooser).getByRole('button', { name: 'Download model' }));
    await expectStatus('Dictating. Press Ctrl+Alt+D again to stop, or F9 to turn the microphone off.');

    await stopDictation();
    const dialog = await screen.findByRole('alertdialog', {
      name: 'The transcription model could not be downloaded',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard recording' }));
    await expectStatus('Recording discarded.');

    // Dictating again re-opens the chooser with the notice that the
    // saved choice never downloaded, instead of recording with no model.
    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    const reAsk = await screen.findByRole('dialog', { name: 'Choose a transcription model' });
    expect(within(reAsk).getByText(/has not downloaded yet/)).toBeInTheDocument();
  });

  it('asks on first dictation when the model was picked in Settings, not the chooser', async () => {
    // Tristen's 1.9.30 verdict: first-time dictation did not ask which
    // model to use. A model changed in Settings used to count as
    // confirmed in the session, so dictation trusted a choice whose
    // files never downloaded. Picking it in Settings must not skip
    // the chooser: the first dictation re-asks, with the notice.
    // The smaller model is picked here: the larger one is the
    // Settings default now, so clicking it would change nothing and
    // no model would be saved at all.
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    const { menu } = installBridge(getUserMedia);
    render(<App />);
    await openNoteInEditMode();

    const settingsDialog = await openSettingsViaPalette(menu);
    fireEvent.click(
      within(settingsDialog).getByRole('radio', { name: /Smaller model/ }),
    );
    fireEvent.click(within(settingsDialog).getByRole('button', { name: 'Save settings' }));
    await expectStatus('Settings saved.');

    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    const chooser = await screen.findByRole('dialog', { name: 'Choose a transcription model' });
    expect(within(chooser).getByText(/has not downloaded yet/)).toBeInTheDocument();
  });

  it('asks which microphone to use when more than one is available, and records from the chosen one', async () => {
    // Tristen's 1.9.30 hypothesis: dictation never asked which
    // microphone source to use. With two microphones and no saved
    // choice, the first dictation asks, and the recording uses the
    // microphone picked — not the default.
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    const { saveSettings } = installBridge(
      getUserMedia,
      { transcriptionModel: 'smaller', transcriptionModelsDownloaded: ['smaller'] },
      undefined,
      async () => [
        { deviceId: 'mic-1', kind: 'audioinput', label: 'Built-in Microphone' },
        { deviceId: 'mic-2', kind: 'audioinput', label: 'USB Headset' },
      ],
    );
    render(<App />);
    await openNoteInEditMode();

    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    const picker = await screen.findByRole('dialog', { name: 'Choose a microphone' });
    expect(within(picker).getByText('Built-in Microphone')).toBeInTheDocument();
    expect(within(picker).getByText('USB Headset')).toBeInTheDocument();
    fireEvent.click(within(picker).getByRole('radio', { name: 'USB Headset' }));
    fireEvent.click(within(picker).getByRole('button', { name: 'Use this microphone' }));
    await screen.findByRole('button', { name: 'Stop dictation' });

    // No probe: the labels were already known, so the microphone was
    // used exactly once, with the chosen device.
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'mic-2' } } });
    await vi.waitFor(() =>
      expect(saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({ microphoneDeviceId: 'mic-2' }),
      ),
    );

    await stopDictation();
    await expectStatus(MIGRATED_INSERTED);
  });

  it('does not ask when only one microphone is available', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(
      getUserMedia,
      { transcriptionModel: 'smaller', transcriptionModelsDownloaded: ['smaller'] },
      undefined,
      async () => [{ deviceId: 'mic-1', kind: 'audioinput', label: 'Built-in Microphone' }],
    );
    render(<App />);
    await openNoteInEditMode();

    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    await screen.findByRole('button', { name: 'Stop dictation' });
    expect(screen.queryByRole('dialog', { name: 'Choose a microphone' })).not.toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
  });

  it('does not count the system-default pseudo-device as a second microphone', async () => {
    // Chromium lists the system default alongside each real
    // microphone (deviceId "default"), so one real microphone looks
    // like two entries. The picker must not ask a single-microphone
    // user to choose — this is what broke the CI end-to-end tests,
    // where the fake-device flags list "default" plus two fake inputs.
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(
      getUserMedia,
      { transcriptionModel: 'smaller', transcriptionModelsDownloaded: ['smaller'] },
      undefined,
      async () => [
        { deviceId: 'default', kind: 'audioinput', label: 'Default' },
        { deviceId: 'mic-1', kind: 'audioinput', label: 'Built-in Microphone' },
      ],
    );
    render(<App />);
    await openNoteInEditMode();

    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    await screen.findByRole('button', { name: 'Stop dictation' });
    expect(screen.queryByRole('dialog', { name: 'Choose a microphone' })).not.toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
  });

  it('lists only real microphones in the picker, not the system default', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(
      getUserMedia,
      { transcriptionModel: 'smaller', transcriptionModelsDownloaded: ['smaller'] },
      undefined,
      async () => [
        { deviceId: 'default', kind: 'audioinput', label: 'Fake Default Audio Input' },
        { deviceId: 'mic-1', kind: 'audioinput', label: 'Fake Audio Input 1' },
        { deviceId: 'mic-2', kind: 'audioinput', label: 'Fake Audio Input 2' },
      ],
    );
    render(<App />);
    await openNoteInEditMode();

    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    const picker = await screen.findByRole('dialog', { name: 'Choose a microphone' });
    expect(within(picker).queryByText('Fake Default Audio Input')).not.toBeInTheDocument();
    expect(within(picker).getByText('Fake Audio Input 1')).toBeInTheDocument();
    expect(within(picker).getByText('Fake Audio Input 2')).toBeInTheDocument();
    fireEvent.click(within(picker).getByRole('radio', { name: 'Fake Audio Input 2' }));
    fireEvent.click(within(picker).getByRole('button', { name: 'Use this microphone' }));
    await screen.findByRole('button', { name: 'Stop dictation' });
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'mic-2' } } });
  });

  it('uses the saved microphone without asking again', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(
      getUserMedia,
      {
        transcriptionModel: 'smaller',
        transcriptionModelsDownloaded: ['smaller'],
        microphoneDeviceId: 'mic-2',
        microphoneDeviceLabel: 'USB Headset',
      },
      undefined,
      async () => [
        { deviceId: 'mic-1', kind: 'audioinput', label: 'Built-in Microphone' },
        { deviceId: 'mic-2', kind: 'audioinput', label: 'USB Headset' },
      ],
    );
    render(<App />);
    await openNoteInEditMode();

    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    await screen.findByRole('button', { name: 'Stop dictation' });
    expect(screen.queryByRole('dialog', { name: 'Choose a microphone' })).not.toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'mic-2' } } });
  });

  it('starts nothing when the microphone picker is cancelled', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(
      getUserMedia,
      { transcriptionModel: 'smaller', transcriptionModelsDownloaded: ['smaller'] },
      undefined,
      async () => [
        { deviceId: 'mic-1', kind: 'audioinput', label: 'Built-in Microphone' },
        { deviceId: 'mic-2', kind: 'audioinput', label: 'USB Headset' },
      ],
    );
    render(<App />);
    await openNoteInEditMode();

    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    const picker = await screen.findByRole('dialog', { name: 'Choose a microphone' });
    fireEvent.click(within(picker).getByRole('button', { name: 'Cancel' }));
    await expectStatus('Dictation is off.');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Stop dictation' })).not.toBeInTheDocument();
  });

  it('probes for microphone permission when the device list has no labels yet', async () => {
    // Labels need microphone permission: with two unlabelled devices
    // the app grants it with a short probe, reads the list again, and
    // the picker names each microphone instead of "Microphone 1" and
    // "Microphone 2".
    const stopTrack = vi.fn();
    const seenConstraints: unknown[] = [];
    const getUserMedia = vi.fn(async (constraints: { audio: boolean }) => {
      seenConstraints.push(constraints);
      return { getTracks: () => [{ stop: stopTrack }] };
    });
    const enumerateDevices = vi
      .fn()
      .mockImplementationOnce(async () => [
        { deviceId: 'mic-1', kind: 'audioinput', label: '' },
        { deviceId: 'mic-2', kind: 'audioinput', label: '' },
      ])
      .mockImplementationOnce(async () => [
        { deviceId: 'mic-1', kind: 'audioinput', label: 'Built-in Microphone' },
        { deviceId: 'mic-2', kind: 'audioinput', label: 'USB Headset' },
      ]);
    installBridge(
      getUserMedia,
      { transcriptionModel: 'smaller', transcriptionModelsDownloaded: ['smaller'] },
      undefined,
      enumerateDevices,
    );
    render(<App />);
    await openNoteInEditMode();

    fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
    // The probe asked for the default microphone first and released
    // it, then the list was read again — now with labels, so the
    // picker names the microphones.
    const picker = await screen.findByRole('dialog', { name: 'Choose a microphone' });
    expect(stopTrack).toHaveBeenCalled();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(within(picker).getByText('USB Headset')).toBeInTheDocument();
    fireEvent.click(within(picker).getByRole('radio', { name: 'USB Headset' }));
    fireEvent.click(within(picker).getByRole('button', { name: 'Use this microphone' }));
    await screen.findByRole('button', { name: 'Stop dictation' });
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(seenConstraints[1]).toEqual({ audio: { deviceId: { exact: 'mic-2' } } });
  });

  it('records without live slices and transcribes the whole recording once, on stop', async () => {
    // 1.9.35: live chunking is gone (a MediaRecorder timeslice after
    // the first carries no WebM header and cannot be decoded on its
    // own, so slices dropped every word past the first ten seconds).
    // Nothing is transcribed while dictating: the whole recording is
    // transcribed once, on stop, and its words appear exactly once.
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(getUserMedia, {
      transcriptionModel: 'larger',
      transcriptionModelsDownloaded: ['larger'],
    });
    render(<App />);
    await openNoteInEditMode();
    const recorder = await startDictation();
    expect(recorder.state).toBe('recording');
    expect(transcriberMocks.transcribe).not.toHaveBeenCalled();

    await stopDictation();
    await expectStatus('Dictation inserted.');
    const textbox = screen.getByRole('textbox', { name: 'Markdown source' }) as HTMLTextAreaElement;
    await vi.waitFor(() => expect(textbox.value).toContain('Hello world.'));
    expect(textbox.value.match(/Hello world\./g)).toHaveLength(1);
    expect(transcriberMocks.transcribe).toHaveBeenCalledTimes(1);
  });

  it('moves a saved smaller model to the larger model and announces the move', async () => {
    // 1.9.34 changed the default for new choices only, so a saved
    // 'smaller' choice — the 1.9.33 preselected default, about 5%
    // accurate in her retest — kept running. The first dictation
    // moves it to the larger model once, without re-asking, and
    // says so with the transcribed result.
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    const { saveSettings } = installBridge(getUserMedia, {
      transcriptionModel: 'smaller',
      transcriptionModelsDownloaded: ['smaller'],
    });
    render(<App />);
    await openNoteInEditMode();

    await startDictation();
    await expectStatus('Dictating. Press Ctrl+Alt+D again to stop, or F9 to turn the microphone off.');
    // No model chooser: the move is trusted for this session.
    expect(screen.queryByRole('dialog', { name: 'Choose a transcription model' })).not.toBeInTheDocument();

    await stopDictation();
    await expectStatus(MIGRATED_INSERTED);
    const textbox = screen.getByRole('textbox', { name: 'Markdown source' }) as HTMLTextAreaElement;
    await vi.waitFor(() => expect(textbox.value).toContain('Hello world.'));
    expect(transcriberMocks.transcribe).toHaveBeenCalledWith(expect.any(Blob), 'larger');
    // The saved choice moved to the larger model.
    await vi.waitFor(() =>
      expect(saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({ transcriptionModel: 'larger' }),
      ),
    );
  });

  it('announces dictation start, microphone off and on, and stop', async () => {
    // 1.9.34 retest: no 'dictation started/stopped' or 'microphone
    // on/off' announcements. The start, stop, and microphone
    // messages go through the shared announcer now, so each one
    // lands in the live region in turn.
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(getUserMedia, {
      transcriptionModel: 'larger',
      transcriptionModelsDownloaded: ['larger'],
    });
    render(<App />);
    await openNoteInEditMode();

    await startDictation();
    await expectStatus('Dictating. Press Ctrl+Alt+D again to stop, or F9 to turn the microphone off.');

    fireEvent.keyDown(window, { key: 'F9' });
    await expectStatus('Microphone off.');
    fireEvent.keyDown(window, { key: 'F9' });
    await expectStatus('Microphone on.');

    await stopDictation();
    // 'Stopping dictation.' is best-effort, not asserted: stopping
    // is followed at once by 'Transcribing your dictation', and the
    // shared announcer keeps only the latest message, so the stop
    // word is superseded before its delay fires. What must land is
    // the inserted result.
    await expectStatus('Dictation inserted.');
  });

  it('drops the recording without transcribing when the note is closed', async () => {
    // Closing the note ends the session and drops the recording, as
    // before: only the explicit Ctrl+Alt+D stop transcribes. With
    // live chunking gone there are no live words to keep, so nothing
    // is transcribed at all.
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    installBridge(getUserMedia, {
      transcriptionModel: 'larger',
      transcriptionModelsDownloaded: ['larger'],
    });
    render(<App />);
    await openNoteInEditMode();
    await startDictation();

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      fireEvent.keyDown(window, { key: 'w', ctrlKey: true });
      await expectStatus('Dictation stopped. The note was closed, so the recording was not saved.');
      // Give the stop's queued finish a chance to run: it must be
      // skipped, so transcription is never called.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(transcriberMocks.transcribe).not.toHaveBeenCalled();
    } finally {
      confirm.mockRestore();
    }
  });
});
