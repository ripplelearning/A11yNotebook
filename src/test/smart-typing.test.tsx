import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import MarkdownDocument from '../renderer/features/vault/MarkdownDocument';
import { stripTypingSpans } from '../renderer/features/vault/RichTextEditor';

function renderStatefulEditor(
  props: { autoCapitalization?: boolean; autoSpellCheckWhileTyping?: boolean } = {},
) {
  const onChange = vi.fn();
  const announce = vi.fn();
  function StatefulEditor() {
    const [value, setValue] = useState('');
    return (
      <MarkdownDocument
        content={value}
        mode="edit"
        format="markdown"
        links={[]}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
        onNavigate={() => undefined}
        announce={announce}
        autoCapitalization={props.autoCapitalization}
        autoSpellCheckWhileTyping={props.autoSpellCheckWhileTyping}
      />
    );
  }
  const utils = render(<StatefulEditor />);
  const area = screen.getByRole('textbox', { name: 'Markdown source' }) as HTMLTextAreaElement;
  return { ...utils, onChange, announce, area };
}

/**
 * Type one character at a time, the way a keyboard does: set the
 * value, put the caret after it, then dispatch the change. A single
 * fireEvent.change with the whole word would put the caret at the
 * start and would not exercise the word-at-the-caret rule.
 */
function typeText(area: HTMLTextAreaElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
  for (const char of text) {
    const next = area.value + char;
    setter?.call(area, next);
    area.setSelectionRange(next.length, next.length);
    fireEvent.change(area);
  }
}

describe('smart capitalization in the source editor', () => {
  it('capitalizes the first letter of a sentence and announces the letter', () => {
    const { area, onChange, announce } = renderStatefulEditor();
    typeText(area, 'hello');
    expect(area.value).toBe('Hello');
    expect(onChange).toHaveBeenCalledWith('Hello');
    expect(announce).toHaveBeenCalledWith('H');
  });

  it('capitalizes a lone "i" when the word is completed by a space', () => {
    const { area, onChange, announce } = renderStatefulEditor();
    typeText(area, 'i met i ');
    expect(area.value).toBe('I met I ');
    expect(onChange).toHaveBeenCalledWith('I met I ');
    expect(announce).toHaveBeenCalledWith('I');
  });

  it('leaves text alone when auto-capitalization is off', () => {
    const { area, onChange, announce } = renderStatefulEditor({ autoCapitalization: false });
    typeText(area, 'hello');
    expect(area.value).toBe('hello');
    expect(onChange).toHaveBeenCalledWith('hello');
    expect(announce).not.toHaveBeenCalled();
  });
});

describe('while-typing spell-check overlay in the source editor', () => {
  it('underlines a misspelling after a pause', async () => {
    const { area } = renderStatefulEditor();
    typeText(area, 'say teh');
    expect(area.value).toBe('Say teh');
    const marked = await screen.findByText('teh', { selector: '.typing-issue-spelling' }, { timeout: 5000 });
    expect(marked).toHaveClass('typing-issue-spelling');
  });

  it('renders no overlay when while-typing spell-check is off', () => {
    renderStatefulEditor({ autoSpellCheckWhileTyping: false });
    expect(document.querySelector('.typing-overlay-mirror')).toBeNull();
  });
});

describe('stripTypingSpans', () => {
  it('removes while-typing spans but keeps their text', () => {
    expect(
      stripTypingSpans(
        '<p>hello <span class="typing-issue typing-issue-spelling" aria-invalid="spelling">teh</span> world</p>',
      ),
    ).toBe('<p>hello teh world</p>');
  });

  it('leaves other markup untouched', () => {
    expect(stripTypingSpans('<p><b>bold</b> and <i>italic</i></p>')).toBe(
      '<p><b>bold</b> and <i>italic</i></p>',
    );
  });
});
