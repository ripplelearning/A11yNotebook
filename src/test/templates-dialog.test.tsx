import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILT_IN_TEMPLATES } from '../shared/templates';
import NewFromTemplateDialog from '../renderer/features/templates/NewFromTemplateDialog';

afterEach(cleanup);

describe('new note from template dialog', () => {
  it('provides native selectors and a live read-only preview then creates expanded content', async () => {
    const onCreate = vi.fn();
    const onClose = vi.fn();
    render(
      <NewFromTemplateDialog
        notebooks={[{ path: 'Work', name: 'Work' }]}
        onCreate={onCreate}
        onClose={onClose}
        templates={BUILT_IN_TEMPLATES}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'New note from template' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Template' })).toHaveFocus();
    fireEvent.change(screen.getByRole('combobox', { name: 'Template' }), { target: { value: 'meeting' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Note title' }), { target: { value: 'Planning' } });
    const preview = screen.getByRole('textbox', { name: 'Markdown preview' }) as HTMLTextAreaElement;
    expect(preview.readOnly).toBe(true);
    // Only {{notebook}} fills in at creation; the rest stay as fillable
    // markers, and the editing cursor lands at the end of the note.
    expect(preview.value).toContain('# {{title}}');
    expect(preview.value).toContain('{{cursor}}');
    fireEvent.click(screen.getByRole('button', { name: 'Create note' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onCreate).toHaveBeenCalledWith('Work/Planning.md', preview.value, expect.any(Number), undefined);
    expect(onCreate.mock.calls[0][2]).toBe(preview.value.length);
  });

  it('rejects invalid titles and displays host filesystem errors without closing', async () => {
    const onClose = vi.fn();
    const onCreate = vi.fn().mockRejectedValue(new Error('A note with this name already exists.'));
    render(
      <NewFromTemplateDialog
        notebooks={[{ path: '', name: 'Library root' }]}
        templates={BUILT_IN_TEMPLATES}
        onCreate={onCreate}
        onClose={onClose}
      />,
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Note title' }), { target: { value: '../escape' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create note' }));
    expect(screen.getByRole('alert')).toHaveTextContent('path separators');
    expect(onCreate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Note title' }), { target: { value: 'Valid.md' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create note' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('already exists'));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Create note' })).toBeEnabled();
  });

  it('includes user templates supplied by the host and permits Escape to cancel', () => {
    const onClose = vi.fn();
    render(
      <NewFromTemplateDialog
        notebooks={[{ path: 'Notes', name: 'Notes' }]}
        templates={[{ id: 'custom', name: 'Custom', content: '{{title}}{{cursor}} end' }]}
        onCreate={vi.fn()}
        onClose={onClose}
      />,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Template' }), { target: { value: 'custom' } });
    expect(screen.getByRole('textbox', { name: 'Markdown preview' })).toHaveValue('{{title}}{{cursor}} end');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Note title' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('converts a built-in template to safe HTML and uses the HTML extension', async () => {
    const onCreate = vi.fn();
    render(
      <NewFromTemplateDialog
        notebooks={[{ path: 'Notes', name: 'Notes' }]}
        onCreate={onCreate}
        onClose={vi.fn()}
        templates={BUILT_IN_TEMPLATES}
      />,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Output format' }), { target: { value: 'html' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Note title' }), { target: { value: 'Daily plan' } });
    const preview = screen.getByRole('textbox', { name: 'HTML preview' }) as HTMLTextAreaElement;
    // Only {{notebook}} fills in at creation; the title marker stays for
    // the reading view's fillable field.
    expect(preview.value).toContain('<h1>{{title}}</h1>');
    expect(preview.value).toContain('data-a11y-task-complete="false"');
    expect(preview.value).toContain('{{cursor}}');
    fireEvent.click(screen.getByRole('button', { name: 'Create note' }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(onCreate).toHaveBeenCalledWith('Notes/Daily plan.html', preview.value, expect.any(Number), undefined);
    // The editing cursor lands at the end of the converted template
    // content: the marker sits in the last paragraph, so only its
    // closing tag follows the cursor.
    expect(preview.value.slice(0, onCreate.mock.calls[0][2])).toContain('Notes');
    expect(preview.value.length - (onCreate.mock.calls[0][2] as number)).toBeLessThanOrEqual(5);
  });

  it('passes a user template library path so the new note can remember its source', async () => {
    const onCreate = vi.fn();
    render(
      <NewFromTemplateDialog
        notebooks={[{ path: 'Notes', name: 'Notes' }]}
        templates={[
          { id: 'user:Templates/Intake.md', name: 'Intake', content: 'Client: {{Client Name}}{{cursor}}' },
        ]}
        onCreate={onCreate}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Template' }), {
      target: { value: 'user:Templates/Intake.md' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Note title' }), { target: { value: 'Intake one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create note' }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
    expect(onCreate).toHaveBeenCalledWith(
      'Notes/Intake one.md',
      'Client: {{Client Name}}{{cursor}}',
      expect.any(Number),
      'Templates/Intake.md',
    );
    expect(onCreate.mock.calls[0][2]).toBe('Client: {{Client Name}}{{cursor}}'.length);
  });

  it('sanitizes custom HTML templates and keeps the Markdown default', () => {
    render(
      <NewFromTemplateDialog
        notebooks={[{ path: '', name: 'Library root' }]}
        templates={[
          {
            id: 'custom-html',
            name: 'Custom HTML',
            format: 'html',
            content: '<h1>{{title}}</h1><script>unsafe()</script><p>{{cursor}}</p>',
          },
        ]}
        onCreate={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Template' }), { target: { value: 'custom-html' } });
    const preview = screen.getByRole('textbox', { name: 'Markdown preview' }) as HTMLTextAreaElement;
    // The title marker survives into the Markdown preview (braces
    // escaped by the HTML-to-Markdown conversion, as literal braces are).
    expect(preview.value).toContain('# \\{\\{title\\}\\}');
    expect(preview.value).toContain('\\{\\{cursor\\}\\}');
    expect(preview.value).not.toContain('unsafe()');
    expect(screen.getByRole('combobox', { name: 'Output format' })).toHaveValue('markdown');
  });

  it('disables creation when there are no notebooks', () => {
    render(
      <NewFromTemplateDialog
        notebooks={[]}
        templates={BUILT_IN_TEMPLATES}
        onCreate={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Create note' })).toBeDisabled();
  });

  it('lists only the library templates and explains an empty Templates folder', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <NewFromTemplateDialog
        notebooks={[{ path: 'Notes', name: 'Notes' }]}
        templates={[{ id: 'custom', name: 'Custom', content: '{{title}}{{cursor}} end' }]}
        onCreate={vi.fn()}
        onClose={onClose}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Template' })).toHaveValue('custom');
    expect(screen.queryByRole('option', { name: 'Daily' })).not.toBeInTheDocument();
    rerender(
      <NewFromTemplateDialog
        notebooks={[{ path: 'Notes', name: 'Notes' }]}
        templates={[]}
        onCreate={vi.fn()}
        onClose={onClose}
      />,
    );
    expect(screen.getByText(/No templates in this library yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create note' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
