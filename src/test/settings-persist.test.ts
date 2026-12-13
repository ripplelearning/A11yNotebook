import { describe, expect, it } from 'vitest';
import { createSettingsPersister } from '../renderer/settings-persist';
import { DEFAULT_SETTINGS, type NotebookSettings } from '../shared/settings';

// Every settings save writes the whole settings object, so a save
// queued behind another must build on what that save left. Building on
// the rendered React state does not guarantee it: the queued save runs
// before React re-renders with the previous save's settings. That lost
// a just-chosen transcription model when a background save (templates
// seeded, last notebook, automatic backup) queued behind the choice —
// the next Alt+Ctrl+D opened the model chooser again instead of
// retrying the microphone. These tests keep the rendered base stale on
// purpose, exactly as it is between the two saves.
function makePersister() {
  const saved: NotebookSettings[] = [];
  let rendered: NotebookSettings = { ...DEFAULT_SETTINGS };
  let failNextSave = false;
  const persister = createSettingsPersister({
    // The rendered state: only updated when a test explicitly renders,
    // never by the save itself.
    getBase: () => rendered,
    save: async (next) => {
      if (failNextSave) {
        failNextSave = false;
        throw new Error('disk full');
      }
      saved.push(next);
    },
    onSaved: () => undefined,
  });
  return {
    persister,
    saved,
    render: (next: NotebookSettings) => {
      rendered = next;
    },
    failNext: () => {
      failNextSave = true;
    },
  };
}

describe('settings persister', () => {
  it('a save queued behind another builds on it, not on the stale rendered state', async () => {
    const { persister, saved } = makePersister();
    // The model choice and a background save start back to back, before
    // either has rendered.
    const chooseModel = persister.persist((prev) => ({ ...prev, transcriptionModel: 'larger' }));
    const seeded = persister.persist((prev) => ({ ...prev, templatesSeeded: true }));
    await expect(chooseModel).resolves.toBe(true);
    await expect(seeded).resolves.toBe(true);
    expect(saved).toHaveLength(2);
    expect(saved[1].transcriptionModel).toBe('larger');
    expect(saved[1].templatesSeeded).toBe(true);
  });

  it('a failed save does not advance the chain or block the saves behind it', async () => {
    const { persister, saved, failNext } = makePersister();
    failNext();
    await expect(persister.persist((prev) => ({ ...prev, transcriptionModel: 'larger' }))).resolves.toBe(false);
    await expect(persister.persist((prev) => ({ ...prev, templatesSeeded: true }))).resolves.toBe(true);
    expect(saved).toHaveLength(1);
    expect(saved[0].templatesSeeded).toBe(true);
    expect(saved[0].transcriptionModel).toBeUndefined();
  });

  it('loaded settings become the base for the next save', async () => {
    const { persister, saved } = makePersister();
    const loaded: NotebookSettings = { ...DEFAULT_SETTINGS, transcriptionModel: 'smaller' };
    expect(persister.adoptLoaded(loaded, persister.loadToken())).toBe(true);
    await persister.persist((prev) => ({ ...prev, templatesSeeded: true }));
    expect(saved[0].transcriptionModel).toBe('smaller');
    expect(saved[0].templatesSeeded).toBe(true);
  });

  it('a load that resolves after an in-session save does not become the base', async () => {
    const { persister, saved } = makePersister();
    const token = persister.loadToken();
    await persister.persist((prev) => ({ ...prev, transcriptionModel: 'larger' }));
    // The snapshot was read before the model choice was saved.
    const stale: NotebookSettings = { ...DEFAULT_SETTINGS };
    expect(persister.adoptLoaded(stale, token)).toBe(false);
    await persister.persist((prev) => ({ ...prev, templatesSeeded: true }));
    expect(saved[1].transcriptionModel).toBe('larger');
  });
});
