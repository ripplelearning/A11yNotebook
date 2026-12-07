import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { isLeakedScreenReaderChord, isScreenReaderModifierHeld } from '../renderer/utils/screen-reader-keys';

function chord(init: KeyboardEventInit): KeyboardEvent {
  return new window.KeyboardEvent('keydown', init);
}

describe('screen-reader modifier chords', () => {
  afterEach(() => {
    // Never let a held modifier leak into the next test.
    fireEvent.keyUp(window, { key: 'Insert' });
    fireEvent.keyUp(window, { key: 'CapsLock' });
    window.dispatchEvent(new window.Event('blur'));
  });

  it('a plain letter is typing, not a chord', () => {
    expect(isLeakedScreenReaderChord(chord({ key: 'c' }))).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: 'x' }))).toBe(false);
  });

  it('a shifted letter with no screen-reader modifier held is typing, not a chord', () => {
    // Typing a capital is just Shift+letter: NVDA+Shift+C and
    // NVDA+Shift+R include the Insert (NVDA) key, so a shifted letter
    // with no modifier held must type normally in a cell.
    expect(isLeakedScreenReaderChord(chord({ key: 'C', shiftKey: true }))).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: 'R', shiftKey: true }))).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: 'Z', shiftKey: true }))).toBe(false);
  });

  it('a shifted letter typed while Insert or CapsLock is held is a chord', () => {
    // Shift+Insert+C and Shift+Insert+R are the NVDA header commands:
    // the modifier is held, so the letter must never type.
    fireEvent.keyDown(window, { key: 'Insert' });
    expect(isLeakedScreenReaderChord(chord({ key: 'C', shiftKey: true }))).toBe(true);
    expect(isLeakedScreenReaderChord(chord({ key: 'R', shiftKey: true }))).toBe(true);
    fireEvent.keyUp(window, { key: 'Insert' });
    expect(isLeakedScreenReaderChord(chord({ key: 'C', shiftKey: true }))).toBe(false);
    fireEvent.keyDown(window, { key: 'CapsLock' });
    expect(isLeakedScreenReaderChord(chord({ key: 'C', shiftKey: true }))).toBe(true);
    fireEvent.keyUp(window, { key: 'CapsLock' });
    expect(isLeakedScreenReaderChord(chord({ key: 'C', shiftKey: true }))).toBe(false);
  });

  it('a shifted symbol or digit is not a screen-reader command', () => {
    expect(isLeakedScreenReaderChord(chord({ key: '$', shiftKey: true }))).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: '%', shiftKey: true }))).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: '5' }))).toBe(false);
  });

  it('non-printable keys and app shortcuts are not chords', () => {
    expect(isLeakedScreenReaderChord(chord({ key: 'ArrowDown' }))).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: 'ArrowDown', shiftKey: true }))).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: 'C', shiftKey: true, ctrlKey: true }))).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: 'C', shiftKey: true, metaKey: true }))).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: 'C', shiftKey: true, altKey: true }))).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: 'c', ctrlKey: true }))).toBe(false);
  });

  it('a letter typed while Insert is held is a chord', () => {
    expect(isScreenReaderModifierHeld()).toBe(false);
    fireEvent.keyDown(window, { key: 'Insert' });
    expect(isScreenReaderModifierHeld()).toBe(true);
    expect(isLeakedScreenReaderChord(chord({ key: 'c' }))).toBe(true);
    expect(isLeakedScreenReaderChord(chord({ key: '5' }))).toBe(true);
    fireEvent.keyUp(window, { key: 'Insert' });
    expect(isScreenReaderModifierHeld()).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: 'c' }))).toBe(false);
  });

  it('a letter typed while CapsLock is held is a chord, but CapsLock locked on is not', () => {
    fireEvent.keyDown(window, { key: 'CapsLock' });
    expect(isScreenReaderModifierHeld()).toBe(true);
    expect(isLeakedScreenReaderChord(chord({ key: 'c' }))).toBe(true);
    fireEvent.keyUp(window, { key: 'CapsLock' });
    expect(isScreenReaderModifierHeld()).toBe(false);
    // CapsLock toggled on is a lock state, not a held modifier: typing
    // still works. The held-key tracker only answers while the key is
    // physically down.
    expect(isLeakedScreenReaderChord(chord({ key: 'c' }))).toBe(false);
  });

  it('a repeated Insert keydown alone does not latch the modifier', () => {
    fireEvent.keyDown(window, { key: 'Insert', repeat: true });
    expect(isScreenReaderModifierHeld()).toBe(false);
  });

  it('losing focus releases a stuck modifier', () => {
    fireEvent.keyDown(window, { key: 'Insert' });
    expect(isScreenReaderModifierHeld()).toBe(true);
    window.dispatchEvent(new window.Event('blur'));
    expect(isScreenReaderModifierHeld()).toBe(false);
    expect(isLeakedScreenReaderChord(chord({ key: 'c' }))).toBe(false);
  });
});
