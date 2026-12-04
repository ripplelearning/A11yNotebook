import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import TypingOverlay, { mirrorSegments } from '../renderer/features/vault/typing-overlay';
import type { SpellingIssue } from '../shared/spelling';

const issues: SpellingIssue[] = [
  { type: 'spelling', start: 6, end: 9, text: 'teh', suggestions: [] },
  { type: 'grammar', start: 16, end: 17, text: 'i', suggestions: ['I'], explanation: 'Capitalize "i".' },
];

describe('mirrorSegments', () => {
  it('splits text at issue and selection boundaries', () => {
    const segments = mirrorSegments('hello teh world i am', issues, { start: 0, end: 5 });
    expect(segments.map((segment) => segment.text).join('')).toBe('hello teh world i am');
    expect(segments.find((segment) => segment.text === 'teh')?.issueType).toBe('spelling');
    expect(segments.find((segment) => segment.text === 'i')?.issueType).toBe('grammar');
    expect(segments.find((segment) => segment.text === 'hello')?.selected).toBe(true);
    expect(segments.find((segment) => segment.text === 'teh')?.selected).toBe(false);
  });

  it('returns one plain segment for text with no issues or selection', () => {
    expect(mirrorSegments('plain text', [], null)).toEqual([
      { text: 'plain text', issueType: null, selected: false },
    ]);
  });

  it('returns no segments for empty text', () => {
    expect(mirrorSegments('', [], null)).toEqual([]);
  });
});

describe('TypingOverlay', () => {
  it('underlines issue words and marks the selection', () => {
    const mirrorRef = createRef<HTMLDivElement>();
    render(
      <TypingOverlay mirrorRef={mirrorRef} text="hello teh world i am" issues={issues} selection={{ start: 0, end: 5 }} />,
    );
    const mirror = screen.getByText('teh').parentElement as HTMLElement;
    expect(mirror.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText('teh')).toHaveClass('typing-issue-spelling');
    expect(screen.getByText('i')).toHaveClass('typing-issue-grammar');
    expect(screen.getByText('hello')).toHaveClass('typing-overlay-selection');
    expect(screen.getByText('world')).not.toHaveClass('typing-overlay-selection');
  });
});
