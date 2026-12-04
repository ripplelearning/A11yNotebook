import { describe, expect, it } from 'vitest';
import { applyAutoCapitalization } from '../shared/auto-capitalization';
import { maskMarkdownCode } from '../shared/spelling';

describe('applyAutoCapitalization', () => {
  it('capitalizes the first letter of a note', () => {
    expect(applyAutoCapitalization('hello', 1)).toEqual({
      value: 'Hello',
      caret: 1,
      capitalizedLetter: 'H',
      changedIndex: 0,
    });
  });

  it('capitalizes the first letter after a period, question mark, and exclamation mark', () => {
    expect(applyAutoCapitalization('Hello. world', 8)?.value).toBe('Hello. World');
    expect(applyAutoCapitalization('Really? yes', 9)?.value).toBe('Really? Yes');
    expect(applyAutoCapitalization('Wow! yes', 6)?.value).toBe('Wow! Yes');
  });

  it('does not re-capitalize later letters of a word that already starts with a capital', () => {
    expect(applyAutoCapitalization('He', 2)).toBeNull();
    expect(applyAutoCapitalization('Hello', 5)).toBeNull();
    expect(applyAutoCapitalization('Hello. Wo', 9)).toBeNull();
  });

  it('capitalizes the first letter after a line break', () => {
    expect(applyAutoCapitalization('First line\nsecond', 12)?.value).toBe('First line\nSecond');
  });

  it('capitalizes the first word after a list or quote marker', () => {
    expect(applyAutoCapitalization('- apples', 3)?.value).toBe('- Apples');
    expect(applyAutoCapitalization('1. apples', 4)?.value).toBe('1. Apples');
    expect(applyAutoCapitalization('> apples', 3)?.value).toBe('> Apples');
  });

  it('capitalizes after a closing quote that follows a sentence mark', () => {
    expect(applyAutoCapitalization('He said "hi." she', 15)?.value).toBe('He said "hi." She');
  });

  it('does not capitalize after abbreviations', () => {
    expect(applyAutoCapitalization('see e.g. this', 10)).toBeNull();
    expect(applyAutoCapitalization('met Mr. smith', 9)).toBeNull();
    expect(applyAutoCapitalization('the U.S. army', 10)).toBeNull();
  });

  it('does not capitalize after an initial', () => {
    expect(applyAutoCapitalization('J. smith', 4)).toBeNull();
  });

  it('does not capitalize after a colon', () => {
    expect(applyAutoCapitalization('Note: hello', 7)).toBeNull();
  });

  it('capitalizes a lone i when the word is completed', () => {
    expect(applyAutoCapitalization('i met i ', 8)).toEqual({
      value: 'i met I ',
      caret: 8,
      capitalizedLetter: 'I',
      changedIndex: 6,
    });
    expect(applyAutoCapitalization('i met i.', 8)?.value).toBe('i met I.');
  });

  it('capitalizes a lone i typed at the start of a sentence', () => {
    expect(applyAutoCapitalization('i am', 1)?.value).toBe('I am');
  });

  it('does not capitalize i inside another word', () => {
    expect(applyAutoCapitalization("i'm ", 4)).toBeNull();
    expect(applyAutoCapitalization('hi ', 3)).toBeNull();
  });

  it('leaves already-capital letters and mid-word letters alone', () => {
    expect(applyAutoCapitalization('Hello', 5)).toBeNull();
    expect(applyAutoCapitalization('Hello', 3)).toBeNull();
    expect(applyAutoCapitalization('hello', 0)).toBeNull();
  });

  it('does not touch text inside Markdown code', () => {
    const masked = maskMarkdownCode('Use `i` here');
    expect(applyAutoCapitalization('Use `i` here', 6, masked)).toBeNull();
    const fenced = maskMarkdownCode('```\nhello world\n```');
    expect(applyAutoCapitalization('```\nhello world\n```', 6, fenced)).toBeNull();
  });

  it('still capitalizes outside code', () => {
    const masked = maskMarkdownCode('`code`. hello');
    expect(applyAutoCapitalization('`code`. hello', 9, masked)?.value).toBe('`code`. Hello');
  });
});
