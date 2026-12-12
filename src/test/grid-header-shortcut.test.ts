import { describe, expect, it } from 'vitest';
import { headerAssignmentForKey } from '../renderer/utils/grid-header-shortcut';

function key(overrides: Partial<KeyboardEvent> = {}) {
  return {
    key: 'C',
    code: 'KeyC',
    altKey: true,
    shiftKey: true,
    ctrlKey: false,
    metaKey: false,
    ...overrides,
  };
}

describe('grid header assignment shortcuts', () => {
  it('Alt+Shift+C assigns the header row and Alt+Shift+R the header column', () => {
    expect(headerAssignmentForKey(key())).toBe('row');
    expect(headerAssignmentForKey(key({ key: 'R', code: 'KeyR' }))).toBe('column');
  });

  it('matches the physical key, so Mac Option+Shift assigns despite typing Ç and ‰', () => {
    expect(headerAssignmentForKey(key({ key: 'Ç', code: 'KeyC' }))).toBe('row');
    expect(headerAssignmentForKey(key({ key: '‰', code: 'KeyR' }))).toBe('column');
  });

  it('falls back to the typed letter only when the event has no code', () => {
    expect(headerAssignmentForKey(key({ key: 'c', code: '' }))).toBe('row');
    expect(headerAssignmentForKey(key({ key: 'R', code: '' }))).toBe('column');
    expect(headerAssignmentForKey(key({ key: 'Ç', code: '' }))).toBeNull();
  });

  it('never takes a capital being typed, Alt alone, or a Ctrl/Meta combination', () => {
    // Plain Shift+C is typing a capital letter.
    expect(headerAssignmentForKey(key({ altKey: false }))).toBeNull();
    expect(headerAssignmentForKey(key({ shiftKey: false }))).toBeNull();
    expect(headerAssignmentForKey(key({ ctrlKey: true }))).toBeNull();
    expect(headerAssignmentForKey(key({ metaKey: true }))).toBeNull();
    expect(headerAssignmentForKey(key({ key: 'X', code: 'KeyX' }))).toBeNull();
  });
});
