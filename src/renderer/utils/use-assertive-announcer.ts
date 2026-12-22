import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * An assertive live-region announcer for confirmations that must be
 * heard over the focused cell's own re-announcement.
 *
 * The shared status announcer is polite and lands about 50 ms after
 * the action. When the action also returns focus to a grid cell (a
 * header assignment from the context menu, an inserted row, a chosen
 * dropdown value), the screen reader starts announcing the cell, and
 * the polite confirmation queued behind it is spoken over or dropped:
 * the December 22, 2026 retest heard no confirmation at all for
 * Alt+Shift+C / Alt+Shift+R in the spreadsheet.
 *
 * This announcer writes to a dedicated assertive region instead,
 * after a short delay that lets the cell announcement start, so the
 * assertive message interrupts it and is heard. The region is cleared
 * first so repeating the same confirmation announces again.
 *
 * Usage: render the returned message in a visually hidden element
 * with aria-live="assertive" and aria-atomic="true", and call the
 * returned function with the confirmation. Shared so the Cognitive
 * Tools grid can give its header assignments the same audible
 * confirmation as the spreadsheet.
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
    // Clear first: an assertive region only speaks on a text change,
    // so the same confirmation twice in a row needs the empty state
    // in between. The delay then puts the message after the focused
    // cell's re-announcement has started, and assertive interrupts it.
    setAssertiveMessage('');
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setAssertiveMessage(message);
    }, ASSERTIVE_ANNOUNCE_DELAY_MS);
  }, []);

  return { assertiveMessage, announceAssertive };
}
