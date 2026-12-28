/**
 * The fixed grid header-assignment shortcuts, shared by the spreadsheet
 * grid and the Cognitive Tools grid editor so both assign headers the
 * same way:
 *
 * - Alt+Shift+C adds or removes the current row as a header row
 *   (the column headers), matching the C of the screen-reader
 *   column-header command it replaces.
 * - Alt+Shift+R adds or removes the current column as a header
 *   column (the row headers), matching the R of the row-header
 *   command.
 *
 * The keys are the same on Windows and Mac. Matching is by physical key
 * (`event.code`), not by the typed character: on Mac, Option+Shift+C
 * types "Ç" and Option+Shift+R types "‰", so a character match would
 * never fire there. When an event carries no code at all (some virtual
 * keyboards), the typed letter stands in. Ctrl or Meta held means a
 * different shortcut, never this one; plain Alt+C, plain Shift+C (a
 * capital letter being typed), and every other key return null.
 *
 * The shortcuts are grid-local and fixed: each grid handles them only
 * while its own cells have focus and no cell edit is open, so they
 * never steal keys from a note, a text field, or a dialog, and they
 * are not remappable in Settings.
 */

type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>;

/** Which header assignment a keydown asks for, or null when it asks for none. */
export function headerAssignmentForKey(event: KeyLike): 'row' | 'column' | null {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return null;
  if (event.code === 'KeyC') return 'row';
  if (event.code === 'KeyR') return 'column';
  if (!event.code) {
    const key = event.key.toLowerCase();
    if (key === 'c') return 'row';
    if (key === 'r') return 'column';
  }
  return null;
}
