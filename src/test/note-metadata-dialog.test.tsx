import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
        initialEntries={fileMetadataToEntries({ tags: ['research'], fields: { author: 'Sam' }, removedTags: [] })}
        libraryTags={['research', 'captured']}
        libraryFields={{ author: ['Sam', 'Jo'] }}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Tags and metadata — Guide.pdf' })).toBeTruthy();
    expect(screen.getByLabelText('Tag 1')).toHaveValue('research');
    expect(screen.getByLabelText('author')).toHaveValue('Sam');
    fireEvent.change(screen.getByLabelText('New tag'), { target: { value: 'captured' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    expect(screen.getByRole('status')).toHaveTextContent('Added tag captured.');
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    expect(onApplyRecord).toHaveBeenCalledTimes(1);
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    const tagsRow = applied.find((row) => row.key === 'tags');
    expect(tagsRow?.items).toEqual(['research', 'captured']);
  });

  it('edits one tag in place without touching the others', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Guide.pdf"
        title="Tags and metadata — Guide.pdf"
        initialEntries={fileMetadataToEntries({
          tags: ['research', 'captured'],
          fields: { author: 'Sam' },
          removedTags: [],
        })}
        libraryTags={[]}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Tag 1'), { target: { value: 'fieldwork' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    expect(applied.find((row) => row.key === 'tags')?.items).toEqual(['fieldwork', 'captured']);
    expect(applied.find((row) => row.key === 'author')).toBeTruthy();
  });

  it('removes one tag with its own button and announces it', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Guide.pdf"
        title="Tags and metadata — Guide.pdf"
        initialEntries={fileMetadataToEntries({
          tags: ['research', 'captured'],
          fields: { author: 'Sam' },
          removedTags: [],
        })}
        libraryTags={[]}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag captured' }));
    expect(screen.getByRole('status')).toHaveTextContent('Removed tag captured.');
    expect(screen.queryByLabelText('Tag 2')).toBeNull();
    expect(screen.getByLabelText('Tag 1')).toHaveValue('research');
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    expect(applied.find((row) => row.key === 'tags')?.items).toEqual(['research']);
  });

  it('removes a metadata field with its own button and announces it', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Guide.pdf"
        title="Tags and metadata — Guide.pdf"
        initialEntries={fileMetadataToEntries({ tags: ['research'], fields: { author: 'Sam' }, removedTags: [] })}
        libraryTags={[]}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove author' }));
    expect(screen.getByRole('status')).toHaveTextContent('Removed field author.');
    expect(screen.queryByLabelText('author')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    expect(applied.some((row) => row.key === 'author')).toBe(false);
    expect(applied.find((row) => row.key === 'tags')?.items).toEqual(['research']);
  });

  it('removes one value from a list-valued field', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Guide.pdf"
        title="Tags and metadata — Guide.pdf"
        initialEntries={fileMetadataToEntries({
          tags: [],
          fields: { topics: ['a11y', 'wcag'] },
          removedTags: [],
        })}
        libraryTags={[]}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove a11y in topics' }));
    expect(screen.getByRole('status')).toHaveTextContent('Removed a11y in topics.');
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    expect(applied.find((row) => row.key === 'topics')?.items).toEqual(['wcag']);
  });

  it('adds the first tag from the empty tags group', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Guide.pdf"
        title="Tags and metadata — Guide.pdf"
        initialEntries={fileMetadataToEntries({ tags: [], fields: { author: 'Sam' }, removedTags: [] })}
        libraryTags={['captured']}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('No tags yet. Add one below.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('New tag'), { target: { value: 'captured' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    expect(screen.getByLabelText('Tag 1')).toHaveValue('captured');
    expect(screen.getByRole('status')).toHaveTextContent('Added tag captured.');
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    expect(applied.find((row) => row.key === 'tags')?.items).toEqual(['captured']);
  });

  it('edits a metadata field value in place', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Guide.pdf"
        title="Tags and metadata — Guide.pdf"
        initialEntries={fileMetadataToEntries({ tags: ['research'], fields: { author: 'Sam' }, removedTags: [] })}
        libraryTags={[]}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('author'), { target: { value: 'Jo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; value?: string }>;
    expect(applied.find((row) => row.key === 'author')?.value).toBe('Jo');
  });

  it('removes a tag the file itself carries and passes it beside the entries', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Page.webpage.html"
        title="Tags and metadata — Page.webpage.html"
        initialEntries={fileMetadataToEntries({ tags: ['research'], fields: {}, removedTags: [] })}
        fileTags={['authortag', 'othertag']}
        libraryTags={['research', 'authortag', 'othertag']}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('Tags from the file')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag authortag' }));
    expect(screen.getByRole('status')).toHaveTextContent('Removed tag authortag.');
    expect(screen.queryByRole('button', { name: 'Remove tag authortag' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove tag othertag' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    expect(onApplyRecord).toHaveBeenCalledTimes(1);
    expect(onApplyRecord.mock.calls[0][1]).toEqual(['authortag']);
  });

  it('shows already-removed file tags and restores one when it is added again', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Page.webpage.html"
        title="Tags and metadata — Page.webpage.html"
        initialEntries={fileMetadataToEntries({ tags: [], fields: {}, removedTags: ['authortag'] })}
        fileTags={['authortag', 'othertag']}
        removedFileTags={['authortag']}
        libraryTags={['othertag']}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Remove tag authortag' })).toBeNull();
    expect(screen.getByText(/Removed from the file: #authortag/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('New tag'), { target: { value: 'authortag' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    expect(screen.getByLabelText('Tag 1')).toHaveValue('authortag');
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    expect(onApplyRecord.mock.calls[0][1]).toEqual([]);
  });

  it('remove-all also hides the tags the file itself carries (1.9.36 retest steps)', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Page.webpage.html"
        title="Tags and metadata — Page.webpage.html"
        initialEntries={fileMetadataToEntries({ tags: ['research'], fields: {}, removedTags: [] })}
        fileTags={['authortag', 'othertag']}
        libraryTags={['research', 'authortag', 'othertag']}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    // Her exact steps: Remove all tags, then Add tag, then Apply.
    // "Remove all tags" used to drop only the sidecar tags row, so
    // the author tags were never recorded removed and came straight
    // back in the Tags list.
    fireEvent.click(screen.getByRole('button', { name: 'Remove all tags' }));
    expect(screen.getByRole('status')).toHaveTextContent('Removed all tags. Hidden 2 tags from the file.');
    expect(screen.getByText(/Removed from the file: #authortag, #othertag./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove tag authortag' })).toBeNull();
    fireEvent.change(screen.getByLabelText('New tag'), { target: { value: 'fresh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    expect(screen.getByLabelText('Tag 1')).toHaveValue('fresh');
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    expect(onApplyRecord).toHaveBeenCalledTimes(1);
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    expect(applied.find((row) => row.key === 'tags')?.items).toEqual(['fresh']);
    expect(onApplyRecord.mock.calls[0][1]).toEqual(['authortag', 'othertag']);
  });

  it('re-adding a removed file tag by name after remove-all shows it again', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Page.webpage.html"
        title="Tags and metadata — Page.webpage.html"
        initialEntries={fileMetadataToEntries({ tags: ['research'], fields: {}, removedTags: [] })}
        fileTags={['authortag', 'othertag']}
        libraryTags={['authortag', 'othertag']}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove all tags' }));
    expect(screen.getByText(/Removed from the file: #authortag, #othertag./)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('New tag'), { target: { value: 'authortag' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    expect(screen.getByLabelText('Tag 1')).toHaveValue('authortag');
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    expect(applied.find((row) => row.key === 'tags')?.items).toEqual(['authortag']);
    expect(onApplyRecord.mock.calls[0][1]).toEqual(['othertag']);
  });

  it('hides the file-tags group when the file carries no tags', () => {
    render(
      <NoteMetadataDialog
        noteTitle="Guide.pdf"
        title="Tags and metadata — Guide.pdf"
        initialEntries={fileMetadataToEntries({ tags: ['research'], fields: {}, removedTags: [] })}
        fileTags={[]}
        libraryTags={['research']}
        onApplyRecord={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByText('Tags from the file')).toBeNull();
  });
});

describe('note metadata dialog for notes with comma-separated tags', () => {
  it('shows each comma-separated tag as its own editable field', () => {
    const onApply = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Note"
        content={'---\ntags: research, captured\nauthor: Sam\n---\n# Hello\n'}
        libraryTags={[]}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Tag 1')).toHaveValue('research');
    expect(screen.getByLabelText('Tag 2')).toHaveValue('captured');
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag captured' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApply.mock.calls[0][0] as string;
    expect(applied).toContain('tags: [research]');
    expect(applied).not.toContain('captured');
    expect(applied).toContain('author: Sam');
  });
});

describe('note metadata dialog row-removal focus', () => {
  it('keeps focus inside the dialog when the focused Remove button unmounts', async () => {
    render(
      <NoteMetadataDialog
        noteTitle="Guide.pdf"
        title="Tags and metadata — Guide.pdf"
        initialEntries={fileMetadataToEntries({
          tags: ['research', 'captured'],
          fields: { author: 'Sam' },
          removedTags: [],
        })}
        libraryTags={[]}
        onApplyRecord={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const remove = screen.getByRole('button', { name: 'Remove author' });
    remove.focus();
    fireEvent.click(remove);
    expect(screen.queryByRole('button', { name: 'Remove author' })).toBeNull();
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });
});


describe('tags remove-all fresh-failure paths (1.9.38 Area C)', () => {
  it('offers Remove all tags when only author tags are showing, with no tags row', async () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Page.webpage.html"
        title="Tags and metadata — Page.webpage.html"
        initialEntries={fileMetadataToEntries({ tags: [], fields: {}, removedTags: [] })}
        fileTags={['authorone', 'authortwo']}
        libraryTags={['authorone', 'authortwo']}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    // Her exact steps on an author-tags-only captured page: there
    // used to be no Remove all tags button at all here.
    fireEvent.click(screen.getByRole('button', { name: 'Remove all tags' }));
    expect(screen.getByRole('status')).toHaveTextContent('Removed all tags. Hidden 2 tags from the file.');
    await waitFor(() => expect(screen.getByLabelText('New tag')).toHaveFocus());
    fireEvent.change(screen.getByLabelText('New tag'), { target: { value: 'fresh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; items?: string[] }>;
    expect(applied.find((row) => row.key === 'tags')?.items).toEqual(['fresh']);
    expect(onApplyRecord.mock.calls[0][1]).toEqual(['authorone', 'authortwo']);
  });

  it('hides a note body hashtag on remove-all without editing the note text', () => {
    const onApply = vi.fn();
    const content = '---\ntags: [research]\n---\nBody with #BodyTag and #other.\n';
    render(
      <NoteMetadataDialog
        noteTitle="Note"
        content={content}
        libraryTags={['research', 'bodytag', 'other']}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Remove tag bodytag' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove all tags' }));
    expect(screen.getByRole('status')).toHaveTextContent('Removed all tags. Hidden 2 tags from the file.');
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApply.mock.calls[0][0] as string;
    // The body — hashtags included — is byte-identical; only the
    // front-matter tags row is gone, and the hashtags are recorded
    // removed beside the note instead.
    expect(applied).toContain('Body with #BodyTag and #other.\n');
    expect(applied).not.toContain('research');
    expect(onApply.mock.calls[0][1]).toEqual(['bodytag', 'other']);
  });

  it('keeps hidden tags in suggestions and picking one brings it back', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Page.webpage.html"
        title="Tags and metadata — Page.webpage.html"
        initialEntries={fileMetadataToEntries({ tags: [], fields: {}, removedTags: ['authortag'] })}
        fileTags={['authortag']}
        removedFileTags={['authortag']}
        libraryTags={[]}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    // The hidden tag is not in the library list (nothing shows it),
    // but it stays suggested so it can be brought back.
    fireEvent.click(screen.getByRole('button', { name: 'Add authortag' }));
    expect(screen.getByLabelText('Tag 1')).toHaveValue('authortag');
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    expect(onApplyRecord.mock.calls[0][1]).toEqual([]);
  });

  it('never suggests a tag already showing from the file', () => {
    render(
      <NoteMetadataDialog
        noteTitle="Page.webpage.html"
        title="Tags and metadata — Page.webpage.html"
        initialEntries={fileMetadataToEntries({ tags: ['research'], fields: {}, removedTags: [] })}
        fileTags={['authortag']}
        libraryTags={['research', 'authortag', 'othertag']}
        onApplyRecord={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Add authortag' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add research' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add othertag' })).toBeTruthy();
    // Typing it by hand is refused the same way.
    fireEvent.change(screen.getByLabelText('New tag'), { target: { value: 'authortag' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    expect(screen.getByRole('alert')).toHaveTextContent('The tag "authortag" is already on this file.');
  });

  it('removing a duplicated tag one by one hides both copies', () => {
    const onApplyRecord = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Page.webpage.html"
        title="Tags and metadata — Page.webpage.html"
        initialEntries={fileMetadataToEntries({ tags: ['authortag'], fields: {}, removedTags: [] })}
        fileTags={['authortag']}
        libraryTags={['authortag']}
        onApplyRecord={onApplyRecord}
        onClose={vi.fn()}
      />,
    );
    // Remove the row copy (first of the two same-named buttons; both
    // remove both copies): the author copy must hide too.
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove tag authortag' })[0]);
    expect(screen.getByText(/Removed from the file: #authortag/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    expect(onApplyRecord.mock.calls[0][1]).toEqual(['authortag']);
  });

  it('a tag re-added in the row is not left recorded removed on Apply', () => {
    const onApply = vi.fn();
    render(
      <NoteMetadataDialog
        noteTitle="Note"
        content={'---\ntags: [bodytag]\n---\nBody #bodytag.\n'}
        removedFileTags={['bodytag']}
        libraryTags={['bodytag']}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    expect(onApply.mock.calls[0][1]).toEqual([]);
  });

  it('hides body hashtags even when the front matter cannot be edited here', async () => {
    const onApply = vi.fn();
    const content = '---\ntags:\n  nested: value\n---\nBody #bodytag.\n';
    render(
      <NoteMetadataDialog noteTitle="Note" content={content} libraryTags={[]} onApply={onApply} onClose={vi.fn()} />,
    );
    expect(screen.getByText(/front matter can’t be edited here/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove all tags' }));
    expect(screen.getByRole('status')).toHaveTextContent('Removed all tags. Hidden 1 tag from the file.');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Apply metadata' })).toHaveFocus());
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    expect(onApply.mock.calls[0][0]).toBe(content);
    expect(onApply.mock.calls[0][1]).toEqual(['bodytag']);
  });
});
