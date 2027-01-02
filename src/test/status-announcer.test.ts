import type { Dispatch, SetStateAction } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createStatusAnnouncer } from '../renderer/status-announcer';

/**
 * A stand-in for React's setState: records every update and applies
 * functional updates against the current value, the way useState does.
 */
function createRecordingSetter(initial: string) {
  let value = initial;
  const seen: string[] = [];
  const set: Dispatch<SetStateAction<string>> = (update) => {
    value = typeof update === 'function' ? update(value) : update;
    seen.push(value);
  };
  return {
    set,
    seen,
    get value() {
      return value;
    },
  };
}

/**
 * A stand-in for React state read through a render-lagged ref, the way
 * App reads statusMessageRef: set() applies immediately, but the reader
 * only sees the new value once flush() runs (the component re-render).
 */
function createLaggedState(initial: string) {
  let value = initial;
  let flushed = initial;
  const seen: string[] = [];
  const set: Dispatch<SetStateAction<string>> = (update) => {
    value = typeof update === 'function' ? update(value) : update;
    seen.push(value);
  };
  return {
    set,
    seen,
    get value() {
      return value;
    },
    get flushed() {
      return flushed;
    },
    flush() {
      flushed = value;
    },
  };
}

describe('createStatusAnnouncer', () => {
  it('sets a fresh message directly after the settle delay, with no clear first', () => {
    vi.useFakeTimers();
    try {
      const state = createRecordingSetter('Ready');
      const announce = createStatusAnnouncer(state.set);

      announce('task');
      expect(state.value).toBe('Ready');
      expect(state.seen).toEqual([]);
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('task');
      expect(state.seen).toEqual(['task']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('re-announces the identical message: clear, then set after the longer repeat delay', () => {
    vi.useFakeTimers();
    try {
      const state = createRecordingSetter('Ready');
      const announce = createStatusAnnouncer(state.set);

      announce('task');
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('task');

      announce('task');
      // Cleared synchronously, so the live region text changes...
      expect(state.value).toBe('');
      // ...and the re-set waits longer than the fresh-message delay, so
      // a screen reader sampling the region can observe the empty state
      // instead of coalescing the clear and the set into no change.
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('');
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('task');

      expect(state.seen).toEqual(['task', '', 'task']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('only the latest call announces when calls come faster than the delay', () => {
    vi.useFakeTimers();
    try {
      const state = createRecordingSetter('Ready');
      const announce = createStatusAnnouncer(state.set);

      announce('first');
      vi.advanceTimersByTime(20);
      announce('second');
      vi.advanceTimersByTime(50);
      expect(state.seen).toEqual(['second']);
      expect(state.value).toBe('second');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a superseded repeat never delivers: only the newer message lands', () => {
    vi.useFakeTimers();
    try {
      const state = createRecordingSetter('Ready');
      const announce = createStatusAnnouncer(state.set);

      announce('task');
      vi.advanceTimersByTime(50);
      announce('task');
      expect(state.value).toBe('');
      announce('other');
      vi.advanceTimersByTime(100);
      expect(state.seen).toEqual(['task', '', 'other']);
      expect(state.value).toBe('other');
    } finally {
      vi.useRealTimers();
    }
  });

  it('defers while a dialog is open and delivers once it closes, instead of dropping', () => {
    vi.useFakeTimers();
    try {
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      document.body.appendChild(dialog);
      try {
        const state = createRecordingSetter('Ready');
        const announce = createStatusAnnouncer(state.set);
        announce('task');
        vi.advanceTimersByTime(500);
        expect(state.value).toBe('Ready');
        expect(state.seen).toEqual([]);
        dialog.remove();
        vi.advanceTimersByTime(100);
        expect(state.value).toBe('task');
        expect(state.seen).toEqual(['task']);
      } finally {
        dialog.remove();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('delivers anyway when a dialog stays open past the retry bound, instead of losing the message', () => {
    vi.useFakeTimers();
    try {
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      document.body.appendChild(dialog);
      try {
        const state = createRecordingSetter('Ready');
        const announce = createStatusAnnouncer(state.set);
        announce('task');
        vi.advanceTimersByTime(2100);
        expect(state.value).toBe('task');
        expect(state.seen).toEqual(['task']);
      } finally {
        dialog.remove();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('defers while a menu is open and delivers once it closes', () => {
    vi.useFakeTimers();
    try {
      const menu = document.createElement('div');
      menu.setAttribute('role', 'menu');
      document.body.appendChild(menu);
      try {
        const state = createRecordingSetter('Ready');
        const announce = createStatusAnnouncer(state.set);
        announce('task');
        vi.advanceTimersByTime(50);
        expect(state.value).toBe('Ready');
        menu.remove();
        vi.advanceTimersByTime(100);
        expect(state.value).toBe('task');
      } finally {
        menu.remove();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('delivers when the reader lags behind the announcer’s own earlier delivery', () => {
    vi.useFakeTimers();
    try {
      // The reader is render-lagged, the way App's statusMessageRef is:
      // a write lands in state immediately, but the reader only sees it
      // once the component re-renders. Navigating twice in quick
      // succession queues the second announcement while the first
      // delivery is still unrendered, so its recorded base is stale —
      // and the re-render landing in between must not look like a newer
      // write, or the second announcement is dropped (the 1.9.35
      // calendar-announce main-CI failure: the region stuck on
      // "Notebooks in Study" instead of "Notes and Files in Research").
      const state = createLaggedState('Opened library Study.');
      const announce = createStatusAnnouncer(state.set, () => state.flushed);
      announce('Notebooks in Study');
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('Notebooks in Study');
      expect(state.flushed).toBe('Opened library Study.');
      announce('Notes and Files in Research');
      state.flush();
      expect(state.flushed).toBe('Notebooks in Study');
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('Notes and Files in Research');
    } finally {
      vi.useRealTimers();
    }
  });

  it('still drops a genuinely newer direct write when the reader lags', () => {
    vi.useFakeTimers();
    try {
      // The same lag, but the intervening write is a direct one the
      // announcer never made: once the render lands, the pending
      // announcement must still drop instead of overwriting it.
      const state = createLaggedState('Ready');
      const announce = createStatusAnnouncer(state.set, () => state.flushed);
      announce('task');
      state.set('Something else');
      state.flush();
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('Something else');
      expect(state.seen).toEqual(['Something else']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a pending announcement when a newer direct write has not rendered yet', () => {
    vi.useFakeTimers();
    try {
      // The PR #362 CI paste failure: a navigation announcement queued
      // before the paste dialog opened was held back by the dialog,
      // the paste then wrote its confirmation directly, and the retry
      // fired before that write rendered — the render-lagged reader
      // still showed the old text, so the guard passed and the stale
      // navigation text overwrote the confirmation. The delivery must
      // check the latest queued value, not only the reader.
      const state = createLaggedState('Ready');
      const announce = createStatusAnnouncer(state.set, () => state.flushed);
      announce('Notes and Files in Seeded');
      state.set('Pasted Pasted image.png into Seeded.');
      // No flush: the direct write is queued but unrendered when the
      // announcement's timer fires.
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('Pasted Pasted image.png into Seeded.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a pending announcement when a newer status write lands during the delay', () => {
    vi.useFakeTimers();
    try {
      const state = createRecordingSetter('Ready');
      // The reader is how the announcer knows a newer write intervened:
      // delivering now would overwrite it with a stale message (a
      // Ctrl+Tab title, an undo confirmation), so the pending one is
      // dropped instead.
      const announce = createStatusAnnouncer(state.set, () => state.value);
      announce('task');
      state.set('Something else');
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('Something else');
      expect(state.seen).toEqual(['Something else']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an announcement queued after a status write still delivers', () => {
    vi.useFakeTimers();
    try {
      const state = createRecordingSetter('Ready');
      const announce = createStatusAnnouncer(state.set, () => state.value);
      state.set('Something else');
      announce('task');
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('task');
      expect(state.seen).toEqual(['Something else', 'task']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a later announcement supersedes a pending one even when a direct write lands in between', () => {
    vi.useFakeTimers();
    try {
      const state = createRecordingSetter('Ready');
      const announce = createStatusAnnouncer(state.set, () => state.value);
      // The closed-app wake focus announces the specific due reminder
      // once its row has focus, after navigating to Reminders. The
      // specific message is queued after the navigation one, so it must
      // be the only announcement that lands — the pending navigation
      // announcement must never overwrite it, whatever a direct write
      // in between did to the region text.
      announce('Reminders');
      state.set('Opened library Study.');
      announce('Due reminder: Take medicine');
      vi.advanceTimersByTime(50);
      expect(state.seen).toEqual(['Opened library Study.', 'Due reminder: Take medicine']);
      expect(state.value).toBe('Due reminder: Take medicine');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a repeated announcement dropped by an intervening write does not lose the next fresh one', () => {
    vi.useFakeTimers();
    try {
      const state = createRecordingSetter('Ready');
      const announce = createStatusAnnouncer(state.set, () => state.value);
      announce('task');
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('task');
      announce('task');
      expect(state.value).toBe('');
      state.set('Something else');
      vi.advanceTimersByTime(100);
      expect(state.value).toBe('Something else');
      announce('other');
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('other');
    } finally {
      vi.useRealTimers();
    }
  });

  it('without a reader the pending announcement still delivers over an intervening write', () => {
    vi.useFakeTimers();
    try {
      const state = createRecordingSetter('Ready');
      const announce = createStatusAnnouncer(state.set);
      announce('task');
      state.set('Something else');
      vi.advanceTimersByTime(50);
      expect(state.value).toBe('task');
      expect(state.seen).toEqual(['Something else', 'task']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancel prevents a pending announcement from firing', () => {
    vi.useFakeTimers();
    try {
      const state = createRecordingSetter('Ready');
      const announce = createStatusAnnouncer(state.set);
      announce('task');
      announce.cancel();
      vi.advanceTimersByTime(100);
      expect(state.value).toBe('Ready');
      expect(state.seen).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
