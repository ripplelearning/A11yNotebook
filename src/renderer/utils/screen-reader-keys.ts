/**
 * Screen-reader modifier chords that leak into the page.
 *
 * NVDA's modifier key is Insert or CapsLock (NVDA+Shift+C sets the column
 * headers, NVDA+Shift+R the row headers). Those commands only exist for
 * Microsoft Word and Excel: in a web page or an Electron app NVDA has no
 * binding for them, so in focus mode — which a grid switches NVDA into —
 * NVDA passes the chord through to the page. The page then sees an
 * ordinary shifted letter, and a grid that starts editing on any typed
 * character turns it into a typed "c" or "r" in the active cell.
 *
 * A leaked chord is only ever treated as one when the NVDA modifier is
 * actually held down. That is the whole point of the chord: NVDA+Shift+C
 * and NVDA+Shift+R include the Insert (or CapsLock) key, while typing a
 * capital letter is just Shift+letter, with no NVDA key involved. The
 * two are different key presses and must be told apart — an earlier
 * version of this helper also matched a shifted letter on its own, which
 * made every capital first letter in a cell need F2 first. It must not:
 * a shifted letter with no screen-reader modifier held is typing.
 *
 * The modifier key is tracked here from window keydown/keyup: when NVDA
 * passes a chord through, the modifier press reaches the page along
 * with the letter, so the tracker sees it held at the moment the letter
 * arrives. (If a reader's hook ever swallowed the modifier press
 * entirely, the chord would be indistinguishable from typing a capital,
 * and only a retest with that reader could tell us — see the caveat on
 * isLeakedScreenReaderChord.)
 */

type KeyLike = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>;

let trackingInstalled = false;
let insertHeld = false;
let capsLockHeld = false;

function onTrackKeyDown(event: KeyboardEvent): void {
  if (event.repeat) return;
  if (event.key === 'Insert') insertHeld = true;
  else if (event.key === 'CapsLock') capsLockHeld = true;
}

function onTrackKeyUp(event: KeyboardEvent): void {
  if (event.key === 'Insert') insertHeld = false;
  else if (event.key === 'CapsLock') capsLockHeld = false;
}

function onTrackReset(): void {
  // A missed keyup (focus left the window while the key was held) must
  // not leave the grid ignoring letters forever.
  insertHeld = false;
  capsLockHeld = false;
}

function ensureScreenReaderKeyTracking(): void {
  if (trackingInstalled || typeof window === 'undefined') return;
  trackingInstalled = true;
  window.addEventListener('keydown', onTrackKeyDown);
  window.addEventListener('keyup', onTrackKeyUp);
  window.addEventListener('blur', onTrackReset);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) onTrackReset();
  });
}

/**
 * Whether the Insert or CapsLock key is physically held down right now.
 * This is the signal isLeakedScreenReaderChord gates on: a leaked
 * NVDA+Shift+C / NVDA+Shift+R chord reaches the page with its modifier
 * held, while typing a capital is just Shift+letter with no NVDA key.
 */
export function isScreenReaderModifierHeld(): boolean {
  ensureScreenReaderKeyTracking();
  return insertHeld || capsLockHeld;
}

/**
 * Whether this keydown is a screen-reader modifier chord that leaked
 * through to the page, and the app must not act on it: no typing into a
 * cell, no type-ahead jump, no grid command. True only for a printable
 * character typed while Insert or CapsLock — the NVDA modifier — is
 * held down. A shifted letter on its own is NOT a chord: it is how a
 * capital letter is typed, and it must type normally. False for app
 * shortcuts (Ctrl, Meta, or Alt held) and for non-printable keys, so the
 * grid's own Shift+arrow, Ctrl+Z, and Ctrl+Shift+Z handling is
 * unaffected.
 *
 * Caveat: this rests on the NVDA modifier press reaching the page when
 * the chord is passed through. If a reader's hook swallowed the modifier
 * press entirely, its chord would arrive as a bare shifted letter and
 * this helper could not tell it from typing a capital — that can only
 * be settled by retesting with the reader itself.
 */
export function isLeakedScreenReaderChord(event: KeyLike): boolean {
  ensureScreenReaderKeyTracking();
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.key.length !== 1) return false;
  return insertHeld || capsLockHeld;
}
