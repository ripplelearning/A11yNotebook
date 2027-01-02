import type { Dispatch, SetStateAction } from 'react';

/**
 * A status announcer that re-announces identical messages and never
 * silently drops a confirmation.
 *
 * A polite live region only speaks when its text changes, so setting the
 * same message twice in a row stays silent: every auto-created task line
 * announces the identical word "task", and only the first one was ever
 * heard. Clearing the region first and re-setting the message after a
 * short delay makes every call announce, even when the message matches
 * the previous one.
 *
 * The delayed set also lands after any focus or caret move from the same
 * interaction: a live-region update in the same tick as a focus change is
 * announced only sometimes, because the screen reader is busy announcing
 * the new focus.
 *
 * Two earlier behaviors dropped confirmations outright, and the December
 * 2026 retest of shipped 1.9.34 reported that cut/copy/paste confirmations
 * were never spoken at all:
 *
 * - The announcer cleared the region and re-set after 50 ms for EVERY
 *   message, even a fresh one. A screen reader that samples the region
 *   slower than that gap can coalesce the clear and the set into no
 *   change at all, and a second announcement of the same message (copy
 *   the same item twice) is exactly the case the clear is for. So the
 *   clear now happens only when the message repeats the last one
 *   delivered, and the re-set then waits longer (100 ms) so the empty
 *   state is observable. A fresh message is set directly: the text
 *   change itself is what announces.
 * - The timer fired once and gave up when a dialog or menu was in the
 *   document. A cut/copy/paste confirmation is the answer to a user
 *   action, so it is retried while a dialog or menu is open (up to about
 *   2 seconds, then delivered anyway) instead of being dropped.
 *
 * One thing the announcer must never do is overwrite a NEWER status
 * write with a stale announcement: a pending announcement whose timer
 * fires after a direct status write (a Ctrl+Tab title, an undo
 * confirmation) would put old text back in the region. The caller
 * passes a reader for the region text (the second argument); the
 * announcer records the text when the announcement is queued, and drops
 * the pending one if the region has changed since — the newer write
 * wins. An announcement queued AFTER a write still delivers, because
 * the write is already in the recorded text. Without a reader the
 * announcer cannot tell, so it delivers unconditionally, as before.
 *
 * The reader is render-lagged: it reads a ref that React updates only
 * when the component re-renders, so a write made just before an
 * announcement is queued may not show in the reader until after the
 * announcement's timer fires. The announcer's own earlier delivery is
 * the usual case — navigating twice in quick succession queues the
 * second announcement while the first delivery is still unrendered, so
 * the recorded base is stale and the re-render landing in between
 * looks like a newer write. The announcer therefore also records the
 * last text it wrote itself: if the region now holds exactly that,
 * nothing newer wrote to it, and the pending announcement still
 * delivers. A genuinely newer direct write holds different text from
 * both the base and the announcer's last write, and still drops.
 */
export type StatusAnnouncer = ((message: string) => void) & { cancel: () => void };

/** Delay before a fresh message lands, so it follows any focus move. */
const SETTLE_DELAY_MS = 50;
/** Delay before a repeated message lands, so the clear is observable. */
const REPEAT_DELAY_MS = 100;
/** How often a blocked announcement retries while a dialog/menu is open. */
const BLOCKED_RETRY_MS = 100;
/** Retries before a still-blocked announcement is delivered anyway. */
const BLOCKED_MAX_RETRIES = 20;

export function createStatusAnnouncer(
  setMessage: Dispatch<SetStateAction<string>>,
  getCurrent?: () => string,
): StatusAnnouncer {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let lastDelivered = '';
  /** The last text this announcer itself passed to setMessage, if any. */
  let lastWritten: string | null = null;
  let pending: { message: string; generation: number; blockedRetries: number; base: string | null } | null =
    null;

  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(deliver, delay);
  };

  const deliver = () => {
    const current = pending;
    if (!current || current.generation !== generation) return;
    // A status write that landed after this announcement was queued is
    // newer than it: delivering now would overwrite the newer message
    // with a stale one. Drop the pending announcement instead. The base
    // is the region text recorded when the announcement was queued —
    // after our own clear for a repeat, before it for a fresh message —
    // so an announcement queued after a write still delivers: the write
    // is already in the base. The reader is render-lagged, so a change
    // to exactly the text this announcer itself last wrote is not a
    // newer write at all: it is the announcer's own earlier delivery
    // finally rendering, and the pending announcement still delivers.
    if (current.base !== null && getCurrent) {
      const now = getCurrent();
      if (now !== current.base && now !== lastWritten) {
        pending = null;
        return;
      }
    }
    // Do not announce over an open dialog or menu: the screen reader is
    // busy with it, and the announcement would be lost. But retry instead
    // of dropping: a dialog or menu is transient, and a confirmation the
    // user never hears is worse than one that arrives a moment late.
    if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) {
      if (current.blockedRetries < BLOCKED_MAX_RETRIES) {
        current.blockedRetries += 1;
        schedule(BLOCKED_RETRY_MS);
        return;
      }
      // Still blocked after about 2 seconds: deliver anyway. A late
      // confirmation beats one the user never hears.
    }
    pending = null;
    const writtenBefore = lastWritten;
    lastDelivered = current.message;
    lastWritten = current.message;
    if (current.base === null) {
      setMessage(current.message);
    } else {
      // The reader check above can still miss a direct write that is
      // queued in React state but has not rendered yet: the reader
      // shows the old text, so the guard passes, and a plain set would
      // land after the newer write in the update queue and overwrite
      // it (PR #362 CI: a pending "Notes and Files in Seeded"
      // navigation announcement, held back while the paste dialog was
      // open, overwrote the paste confirmation). A functional update
      // is applied against the latest queued value, so it sees that
      // write even before it renders and leaves it standing. App also
      // updates its reader ref synchronously on every direct write;
      // this is the backstop for any write that bypasses it.
      const { base, message } = current;
      setMessage((previous) =>
        previous !== base && previous !== writtenBefore && previous !== message ? previous : message,
      );
    }
  };

  const announce = ((message: string) => {
    generation += 1;
    // Only a repeated message needs the region cleared first: a fresh
    // message already changes the text, which is what announces.
    const repeat = message === lastDelivered;
    if (repeat) {
      setMessage('');
      lastWritten = '';
    }
    pending = {
      message,
      generation,
      blockedRetries: 0,
      base: getCurrent ? (repeat ? '' : getCurrent()) : null,
    };
    schedule(repeat ? REPEAT_DELAY_MS : SETTLE_DELAY_MS);
  }) as StatusAnnouncer;
  announce.cancel = () => {
    generation += 1;
    pending = null;
    clearTimeout(timer);
  };
  return announce;
}
