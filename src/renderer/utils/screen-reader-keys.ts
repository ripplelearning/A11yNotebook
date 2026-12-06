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
 * The modifier itself cannot be read off the letter's key event: NVDA's
 * low-level keyboard hook swallows a single press of its modifier key
 * (pressing it twice sends it through instead), so the page never sees
 * an Insert or CapsLock keydown for a real NVDA chord, and there is no
 * "Insert held" flag on a KeyboardEvent. Two shapes are visible instead,
 * and this helper catches both:
 *
 * - the modifier key IS seen held down (no screen reader running, the
 *   double-press pass-through, or another screen reader that lets the
 *   modifier through): tracked here from window keydown/keyup.
 * - a shifted letter with no Ctrl, Meta, or Alt held: the exact shape of
 *   a leaked NVDA+Shift+letter chord. Shifted digits and symbols are
 *   left alone — no screen-reader command uses them, and cells do start
 *   with "$100" or "50%".
 *
 * A shifted letter is also how a capital first letter is typed, so the
 * trade is deliberate: in the grid, a capital first letter now needs F2
 * (or a double-click) before typing, while plain letters, digits, and
 * shifted symbols still start editing directly. Once the cell editor is
 * open, typing is untouched — the editor is a text input, and shifted
 * letters must type there. Type-ahead only matches case-insensitively,
 * so ignoring a shifted letter there costs nothing: a plain "c" jumps
 * to the same item "C" would have.
 */

type KeyLike = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>;

const LETTER = /^\p{L}$/u;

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
 * With a screen reader running this is usually false even mid-chord —
 * the reader's hook swallows the modifier press — so callers must not
 * rely on this alone; see isLeakedScreenReaderChord.
 */
export function isScreenReaderModifierHeld(): boolean {
  ensureScreenReaderKeyTracking();
  return insertHeld || capsLockHeld;
}

/**
 * Whether this keydown is a screen-reader modifier chord that leaked
 * through to the page, and the app must not act on it: no typing into a
 * cell, no type-ahead jump, no grid command. True for a printable
 * character typed while Insert or CapsLock is held, and for a shifted
 * letter — the NVDA+Shift+C / NVDA+Shift+R shape — whose modifier the
 * page can never see. False for app shortcuts (Ctrl, Meta, or Alt held)
 * and for non-printable keys, so the grid's own Shift+arrow, Ctrl+Z,
 * and Ctrl+Shift+Z handling is unaffected.
 */
export function isLeakedScreenReaderChord(event: KeyLike): boolean {
  ensureScreenReaderKeyTracking();
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.key.length !== 1) return false;
  if (insertHeld || capsLockHeld) return true;
  return event.shiftKey && LETTER.test(event.key);
}
