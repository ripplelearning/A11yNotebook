/**
 * Spoken confirmations for TEXT cut, copy, and paste.
 *
 * Library items (notes, files, notebooks) announce through their own
 * handlers in App.tsx, and the spreadsheet announces in-sheet operations
 * itself, but text in a note editor had no announcement at all: keyboard
 * cut/copy/paste is native browser behavior, the context menu writes the
 * clipboard directly, and the native Edit menu performs the action with
 * no app code involved. The December 2026 retest of shipped 1.9.34
 * reported that JAWS and NVDA never said "Copied", "Cut", or "Pasted"
 * anywhere in the app — text editing is where cut/copy/paste happens
 * most, and it was entirely silent.
 *
 * These listeners watch the real clipboard events, so every path is
 * covered at once — keyboard, context menu, and the native Edit menu —
 * without intercepting the edit itself (nothing here prevents the
 * default action). Library grids and the spreadsheet keep their own
 * announcements: the grids preventDefault the keys so no clipboard event
 * fires there, and the spreadsheet's cell selection is not a DOM text
 * selection, so these listeners stay silent for both. Panel pastes of
 * files and pictures target a non-editable panel and announce through
 * their own handler instead.
 */

/** Longest copied/cut/pasted text named in a confirmation. */
const PREVIEW_MAX_LENGTH = 60;

/**
 * Collapse the text to one line and shorten it for speech: a pasted
 * paragraph is confirmed by its opening words, not read back in full.
 * Returns '' when there is nothing to name.
 */
export function clipboardPreview(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  return collapsed.length > PREVIEW_MAX_LENGTH
    ? `${collapsed.slice(0, PREVIEW_MAX_LENGTH - 1)}…`
    : collapsed;
}

function selectedText(target: EventTarget | null): string {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    return target.value.slice(target.selectionStart ?? 0, target.selectionEnd ?? 0);
  }
  return window.getSelection()?.toString() ?? '';
}

function isEditable(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && target.type !== 'checkbox') ||
    target.isContentEditable
  );
}

/** The library grids own their clipboard keys and announce themselves. */
function isInLibraryGrid(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest('.details-view'));
}

/**
 * Announce text cut/copy/paste through the shared announcer. Returns a
 * cleanup that removes the listeners.
 */
export function registerTextClipboardAnnouncements(announce: (message: string) => void): () => void {
  const onCopy = (event: ClipboardEvent) => {
    if (isInLibraryGrid(event.target)) return;
    const preview = clipboardPreview(selectedText(event.target));
    if (!preview) return;
    announce(`Copied "${preview}".`);
  };
  const onCut = (event: ClipboardEvent) => {
    if (isInLibraryGrid(event.target)) return;
    const preview = clipboardPreview(selectedText(event.target));
    if (!preview) return;
    announce(`Cut "${preview}".`);
  };
  const onPaste = (event: ClipboardEvent) => {
    // Only an editable target is really pasting text: a paste aimed at
    // a grid or panel is a file or picture paste, which announces
    // through its own handler, and a paste into a reading view inserts
    // nothing, so announcing it would be a lie.
    if (!isEditable(event.target) || isInLibraryGrid(event.target)) return;
    const data = event.clipboardData;
    if (!data) return;
    // A picture paste carries files: the editor stores the picture
    // through its own flow instead of inserting text.
    if (data.files.length > 0) return;
    const preview = clipboardPreview(data.getData('text/plain'));
    if (!preview) return;
    announce(`Pasted "${preview}".`);
  };
  window.addEventListener('copy', onCopy);
  window.addEventListener('cut', onCut);
  window.addEventListener('paste', onPaste);
  return () => {
    window.removeEventListener('copy', onCopy);
    window.removeEventListener('cut', onCut);
    window.removeEventListener('paste', onPaste);
  };
}
