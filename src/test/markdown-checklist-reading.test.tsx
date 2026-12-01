import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import MarkdownDocument from '../renderer/features/vault/MarkdownDocument';

function renderReading(
  content: string,
  handlers: {
    onToggleMarkdownTask?: (line: number) => void;
    onToggleMarkdownChecklist?: (line: number) => void;
  } = {},
) {
  render(
    <MarkdownDocument
      content={content}
      mode="read-only"
      format="markdown"
      links={[]}
      onChange={vi.fn()}
      onNavigate={() => undefined}
      onToggleMarkdownTask={handlers.onToggleMarkdownTask}
      onToggleMarkdownChecklist={handlers.onToggleMarkdownChecklist}
    />,
  );
}

describe('markdown checklist checkboxes in reading view', () => {
  it('renders a bare [ ] line as a checkbox, not literal bracket text', () => {
    renderReading('[ ] Buy milk');
    const box = screen.getByRole('checkbox') as HTMLInputElement;
    expect(box).not.toBeChecked();
    expect(box.disabled).toBe(true);
    expect(box).toHaveAccessibleName('Checklist item');
    expect(document.body.textContent).not.toContain('[ ]');
    expect(document.body.textContent).toContain('Buy milk');
  });

  it('renders a checked [x] line as a checked checkbox', () => {
    renderReading('[x] Buy eggs');
    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(document.body.textContent).not.toContain('[x]');
  });

  it('accepts an uppercase X marker', () => {
    renderReading('[X] Buy eggs');
    expect(screen.getByRole('checkbox')).toBeChecked();
  });

  it('names each checkbox with the text on its own line', () => {
    const onToggle = vi.fn();
    renderReading('[ ] Buy milk\n[x] Buy eggs', { onToggleMarkdownChecklist: onToggle });
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toHaveAccessibleName('Mark complete: Buy milk');
    expect(boxes[1]).toHaveAccessibleName('Mark incomplete: Buy eggs');
  });

  it('names a checkbox by the line text even when the line has formatting', () => {
    renderReading('[ ] Buy **milk**', { onToggleMarkdownChecklist: vi.fn() });
    expect(screen.getByRole('checkbox')).toHaveAccessibleName('Mark complete: Buy milk');
  });

  it('enables checkboxes with their source lines when a toggle handler is provided', () => {
    const onToggle = vi.fn();
    renderReading('[ ] Buy milk\n[ ] Buy bread\n[x] Buy eggs', { onToggleMarkdownChecklist: onToggle });
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes).toHaveLength(3);
    expect(boxes[0].disabled).toBe(false);
    fireEvent.click(boxes[0]);
    expect(onToggle).toHaveBeenCalledWith(1);
    fireEvent.click(boxes[1]);
    expect(onToggle).toHaveBeenCalledWith(2);
    fireEvent.click(boxes[2]);
    expect(onToggle).toHaveBeenCalledWith(3);
  });

  it('maps checklist lines across other content in document order', () => {
    const onToggle = vi.fn();
    renderReading('Intro paragraph.\n\n[ ] First item\n\n- [ ] A real task\n\n[ ] Second item', {
      onToggleMarkdownChecklist: onToggle,
    });
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes).toHaveLength(3);
    fireEvent.click(boxes[2]);
    expect(onToggle).toHaveBeenCalledWith(7);
  });

  it('leaves task lines to the task machinery, not the checklist one', () => {
    const onToggleTask = vi.fn();
    const onToggleChecklist = vi.fn();
    renderReading('[ ] Buy milk\n- [ ] Call the store', {
      onToggleMarkdownTask: onToggleTask,
      onToggleMarkdownChecklist: onToggleChecklist,
    });
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toHaveAccessibleName('Mark complete: Buy milk');
    expect(boxes[1]).toHaveAccessibleName('Mark complete: Call the store');
    fireEvent.click(boxes[0]);
    expect(onToggleChecklist).toHaveBeenCalledWith(1);
    expect(onToggleTask).not.toHaveBeenCalled();
    fireEvent.click(boxes[1]);
    expect(onToggleTask).toHaveBeenCalledWith(2);
    expect(onToggleChecklist).toHaveBeenCalledTimes(1);
  });

  it('does not convert [ ] lines inside a fenced code block', () => {
    const onToggle = vi.fn();
    renderReading('```\n[ ] fenced\n```\n[ ] real', { onToggleMarkdownChecklist: onToggle });
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes).toHaveLength(1);
    fireEvent.click(boxes[0]);
    expect(onToggle).toHaveBeenCalledWith(4);
    expect(document.body.textContent).toContain('[ ] fenced');
  });

  it('does not convert [ ] lines inside a blockquote', () => {
    renderReading('> [ ] quoted\n\n[ ] real', { onToggleMarkdownChecklist: vi.fn() });
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toHaveAccessibleName('Mark complete: real');
    expect(document.body.textContent).toContain('[ ] quoted');
  });

  it('does not convert [ ] lines inside a list item', () => {
    renderReading('- item\n  [ ] nested\n\n[ ] real', { onToggleMarkdownChecklist: vi.fn() });
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toHaveAccessibleName('Mark complete: real');
  });

  it('converts an empty [ ] line with the fallback name', () => {
    const onToggle = vi.fn();
    renderReading('[ ] \n[ ] Buy milk', { onToggleMarkdownChecklist: onToggle });
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toHaveAccessibleName('Checklist item');
    expect(boxes[1]).toHaveAccessibleName('Mark complete: Buy milk');
    fireEvent.click(boxes[0]);
    expect(onToggle).toHaveBeenCalledWith(1);
  });

  it('leaves brackets later in the line alone', () => {
    renderReading('see [ ] later');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(document.body.textContent).toContain('see [ ] later');
  });

  it('does not convert a line whose marker has no space after it', () => {
    renderReading('[ ]Buy milk');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
