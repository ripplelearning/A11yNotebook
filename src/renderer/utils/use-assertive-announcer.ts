import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A polite confirmation announcer for grid actions that also move
 * focus: header assignment and removal, inserting a row or column,
 * creating, removing, or choosing a dropdown.
 *
 * History, from Tristen's retests: a polite message at ~50 ms was
 * spoken over by the focused cell's re-announcement (1.9.40), and an
 * assertive region set after a fixed 300 ms was cancelled by the
 * focus utterance whose screen-reader processing landed after it —
 * 2 of 8 confirmations heard (1.9.41). Every polite `role="status"`
 * announcement in the same retest was heard, including tags, which
 * clear immediately and set after 400 ms with focus returned first:
 * a polite message queues behind the focus utterance instead of
 * racing it.
 *
 * So this announcer is the tag recipe: the caller returns focus
 * BEFORE queueing, the region clears immediately (in its own render,
 * so repeating the same confirmation announces again), and the text
 * is set after ~450 ms. Confirmations are heard after the cell
 * readout instead of interrupting it — later, but heard. Speech is
 * verified by Tristen's screen-reader retest, not by DOM tests.
 *
 * Usage: render the returned message in a visually hidden element
 * with role="status", aria-live="polite", and aria-atomic="true",
 * return focus to the cell, then call the returned function.
 */
export const CONFIRMATION_ANNOUNCE_DELAY_MS = 450;

export function useConfirmationAnnouncer(): {
  confirmationMessage: string;
  announceConfirmation: (message: string) => void;
} {
  const [confirmationMessage, setConfirmationMessage] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  const announceConfirmation = useCallback((message: string) => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    // Clear first, in its own render: a live region only speaks on a
    // text change, so the same confirmation twice in a row needs the
    // empty state in between. The delay then queues the polite
    // message behind the focused cell's re-announcement.
    setConfirmationMessage('');
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setConfirmationMessage(message);
    }, CONFIRMATION_ANNOUNCE_DELAY_MS);
  }, []);

  return { confirmationMessage, announceConfirmation };
}

/**
 * The assertive announcer, kept for the one confirmation that must
 * interrupt: the chosen dropdown value. Clear immediately, set after
 * ~300 ms so the assertive text change is its own utterance. Render
 * the message in a visually hidden element with
 * aria-live="assertive" and aria-atomic="true". Everything else
 * uses the polite confirmation announcer above.
 */
export const ASSERTIVE_ANNOUNCE_DELAY_MS = 300;

export function useAssertiveAnnouncer(): {
  assertiveMessage: string;
  announceAssertive: (message: string) => void;
} {
  const [assertiveMessage, setAssertiveMessage] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  const announceAssertive = useCallback((message: string) => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    setAssertiveMessage('');
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setAssertiveMessage(message);
    }, ASSERTIVE_ANNOUNCE_DELAY_MS);
  }, []);

  return { assertiveMessage, announceAssertive };
}
