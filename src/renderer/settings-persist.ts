import type { NotebookSettings } from '../shared/settings';

/**
 * Serialized settings saves that cannot wipe each other's changes.
 *
 * Every save writes the whole settings object, so two overlapping saves
 * must chain: the second builds on the settings the first one left,
 * never on a snapshot captured before the first. The queue alone does
 * not guarantee that if the base comes from React state — a queued
 * save runs in a microtask right after the save ahead of it resolves,
 * before React has re-rendered with that save's settings, so a base
 * read from the rendered state is still the pre-save snapshot. That is
 * how choosing a transcription model could be lost: a background save
 * (recording that the built-in templates seeded, the last notebook, an
 * automatic backup) queued behind the model choice built its settings
 * from the snapshot without the model and overwrote it in memory and
 * on disk, so the next Alt+Ctrl+D opened the model chooser again
 * instead of retrying the microphone.
 *
 * The persister therefore keeps the chain itself: the settings the
 * last successful save produced (or the settings adopted from a load)
 * are the base for the next save, updated synchronously inside the
 * queue, independent of render timing. A failed save does not advance
 * the chain and never blocks the saves behind it.
 */
export interface SettingsPersister {
  /** Queue one settings update; resolves false when the save failed. */
  persist(update: (prev: NotebookSettings) => NotebookSettings): Promise<boolean>;
  /**
   * Token for a settings load starting now. Pass it to adoptLoaded
   * when the load resolves so a snapshot read before an in-session
   * save cannot become the chain base and undo that save.
   */
  loadToken(): number;
  /**
   * Adopt settings loaded from disk as the chain base. Returns false
   * (and changes nothing) when a save landed after the load started:
   * the loaded snapshot predates that save.
   */
  adoptLoaded(value: NotebookSettings, token: number): boolean;
}

export function createSettingsPersister(options: {
  /** Base for the first save, before any save or load has chained. */
  getBase: () => NotebookSettings;
  save: (next: NotebookSettings) => Promise<void>;
  onSaved: (next: NotebookSettings) => void;
}): SettingsPersister {
  let queue: Promise<unknown> = Promise.resolve();
  let chain: NotebookSettings | null = null;
  let savesLanded = 0;
  return {
    persist(update) {
      const run = queue.then(async () => {
        const next = update(chain ?? options.getBase());
        await options.save(next);
        // Advance the chain before the next queued save can run: this
        // assignment, not a React render, is what the next save builds
        // on.
        chain = next;
        savesLanded += 1;
        options.onSaved(next);
      });
      queue = run.catch(() => undefined);
      return run.then(
        () => true,
        () => false,
      );
    },
    loadToken() {
      return savesLanded;
    },
    adoptLoaded(value, token) {
      if (savesLanded !== token) return false;
      chain = value;
      return true;
    },
  };
}
