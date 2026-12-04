import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import NoteMetadataDialog from '../renderer/components/NoteMetadataDialog';
import { fileMetadataToEntries } from '../shared/file-metadata';

afterEach(() => cleanup());

describe('note metadata dialog suggestions', () => {
  it('suggests library field names and values, and preserves scalar types on apply', () => {
    const onApply = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Note"
        content={'---\nstatus: draft\ncount: 5\n---\n# Hello\n'}
        libraryTags={[]}
        libraryFields={{ status: ['done', 'draft'], author: ['Sam'] }}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );
    // Value suggestions exclude the value already on the note.
    expect(screen.queryByRole('button', { name: 'Use draft' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Use done' }));
    expect(screen.getByLabelText('status')).toHaveValue('done');
    // Field suggestions exclude fields already on the note.
    expect(screen.queryByRole('button', { name: 'Use status' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Use author' }));
    expect(screen.getByLabelText('New field name')).toHaveValue('author');
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    expect(onApply).toHaveBeenCalledTimes(1);
    const applied = onApply.mock.calls[0][0] as string;
    expect(applied).toContain('status: done');
    expect(applied).toContain('count: 5');
    expect(applied).not.toContain('count: "5"');
  });
});

describe('note metadata dialog for files without front matter', () => {
  it('edits a sidecar record through onApplyRecord and shows its tags for editing', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Guide.pdf"
        title="Tags and metadata — Guide.pdf"
        initialEntries={fileMetadataToEntries({ tags: ['research'], fields: { author: 'Sam' } })}
        libraryTags={['research', 'captured']}
        libraryFields={{ author: ['Sam', 'Jo'] }}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Tags and metadata — Guide.pdf' })).toBeTruthy();
    expect(screen.getByLabelText('tags')).toHaveValue('research');
    expect(screen.getByLabelText('author')).toHaveValue('Sam');
    fireEvent.change(screen.getByLabelText('tags'), { target: { value: 'research, captured' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    expect(onApplyRecord).toHaveBeenCalledTimes(1);
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    const tagsRow = applied.find((row) => row.key === 'tags');
    expect(tagsRow?.items).toEqual(['research', 'captured']);
  });
});
