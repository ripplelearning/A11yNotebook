/**
 * Smart capitalization for note editing.
 *
 * Applies one small, caret-local correction at a time: the character or
 * word the user just typed. It never rewrites the rest of the note, so a
 * paste, an undo, or a programmatic change passes through untouched
 * except for the word at the caret.
 *
 * Two corrections:
 * - The first letter of a new sentence is capitalized as it is typed
 *   (start of the note, after a sentence-ending mark, after a line
 *   break, or after a list or quote marker at the start of a line).
 * - A lone lowercase "i" is capitalized to "I" when the word is
 *   completed by a space or punctuation.
 *
 * Abbreviations ("e.g.", "Mr.", "Dr.", "U.S.") and initials ("J.")
 * do not end a sentence, and text inside Markdown code spans and
 * fenced blocks is left alone when masking is on.
 */

export interface AutoCapitalizationResult {
  /** The corrected text (exactly one character changed). */
  value: string;
  /** The caret stays where it was; the replacement is the same length. */
  caret: number;
  /** The capital letter that was produced, for the announcement. */
  capitalizedLetter: string;
  /** Index of the character that changed, for editors that patch the DOM. */
  changedIndex: number;
}

const OPENERS = new Set(['"', "'", '(', '[', '{', '“', '‘', '«']);
const CLOSERS = new Set(['"', "'", ')', ']', '}', '”', '’', '»']);

/**
 * Words whose trailing period does not end a sentence. Months and
 * weekdays are included: "Jan. the meeting" is not a new sentence,
 * and missing one capitalization is cheaper than a wrong one.
 */
const ABBREVIATIONS = new Set([
  'e.g',
  'i.e',
  'mr',
  'mrs',
  'ms',
  'dr',
  'vs',
  'etc',
  'u.s',
  'u.k',
  'st',
  'jr',
  'sr',
  'fig',
  'no',
  'approx',
  'dept',
  'al',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
  'mon',
  'tue',
  'tues',
  'wed',
  'thu',
  'thur',
  'thurs',
  'fri',
  'sat',
  'sun',
]);

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z']/.test(char);
}

function isLowerLetter(char: string | undefined): boolean {
  return char !== undefined && /[a-z]/.test(char);
}

/**
 * Does the word starting at `wordStart` begin a sentence? Scans back
 * over opening quotes, spaces, and a closing quote after a sentence
 * mark, then looks for the start of the text, a line break, or a
 * sentence-ending mark (with the abbreviation check for periods).
 */
function startsSentence(text: string, wordStart: number): boolean {
  let i = wordStart;
  // Opening quotes or brackets directly before the word belong to it.
  while (i > 0 && OPENERS.has(text[i - 1])) i -= 1;
  // Spaces between the sentence end and the word.
  while (i > 0 && (text[i - 1] === ' ' || text[i - 1] === '\t')) i -= 1;
  // A closing quote or bracket after the sentence mark, e.g. ." — the
  // space after it was already skipped above, so loop once more.
  while (i > 0 && CLOSERS.has(text[i - 1])) {
    i -= 1;
    while (i > 0 && (text[i - 1] === ' ' || text[i - 1] === '\t')) i -= 1;
  }
  if (i === 0) return true;
  const before = text[i - 1];
  if (before === '\n') return true;
  if (before === '!' || before === '?') return true;
  if (before === '.') {
    // A period ends a sentence unless the word before it is an
    // abbreviation, an initial, or (for a bare number) part of a
    // decimal — decimals have no space after the mark, so they never
    // reach here.
    let k = i - 1;
    const wordEnd = k;
    while (k > 0 && /[A-Za-z.]/.test(text[k - 1])) k -= 1;
    const token = text.slice(k, wordEnd).toLowerCase();
    if (!token) return true;
    if (ABBREVIATIONS.has(token)) return false;
    if (/^[a-z]$/.test(token)) return false;
    return true;
  }
  // First content word on its line, after an optional list or quote
  // marker ("- ", "* ", "1. ", "> "): a new line starts a sentence.
  const lineStart = text.lastIndexOf('\n', wordStart - 1) + 1;
  const prefix = text.slice(lineStart, wordStart).trim();
  if (/^(?:(?:[-*+>]\s*)+|\d+[.)]\s*)$/.test(prefix)) return true;
  return false;
}

function replaceAt(value: string, index: number, replacement: string): string {
  return value.slice(0, index) + replacement + value.slice(index + 1);
}

/**
 * Apply at most one capitalization to the word or character at the
 * caret. `caret` is the position just after the character the user
 * typed. `masked` is the same text with Markdown code spans and fenced
 * blocks blanked out (see maskMarkdownCode in spelling.ts); positions
 * inside masked code are left alone. Returns null when nothing applies.
 */
export function applyAutoCapitalization(
  value: string,
  caret: number,
  masked?: string,
): AutoCapitalizationResult | null {
  if (caret <= 0 || caret > value.length) return null;
  const before = value[caret - 1];

  if (isLowerLetter(before)) {
    // The letter just typed: capitalize it when it opens a word that
    // opens a sentence.
    let wordStart = caret - 1;
    while (wordStart > 0 && isWordChar(value[wordStart - 1])) wordStart -= 1;
    if (wordStart !== caret - 1) return null;
    if (masked && masked[wordStart] === ' ') return null;
    if (!startsSentence(value, wordStart)) return null;
    const letter = before.toUpperCase();
    return {
      value: replaceAt(value, caret - 1, letter),
      caret,
      capitalizedLetter: letter,
      changedIndex: caret - 1,
    };
  }

  // A space or punctuation just completed a word: a lone "i" becomes "I".
  if (before === ' ' || before === '\t' || before === '\n' || '.!?,;:)]}'.includes(before)) {
    let end = caret - 1;
    while (end > 0 && (value[end - 1] === ' ' || value[end - 1] === '\t')) end -= 1;
    // The word ends just before the boundary run; it must be exactly "i".
    const wordEnd = end;
    let wordStart = wordEnd;
    while (wordStart > 0 && isWordChar(value[wordStart - 1])) wordStart -= 1;
    if (wordEnd - wordStart !== 1 || value[wordStart] !== 'i') return null;
    if (masked && masked[wordStart] === ' ') return null;
    return { value: replaceAt(value, wordStart, 'I'), caret, capitalizedLetter: 'I', changedIndex: wordStart };
  }

  return null;
}
