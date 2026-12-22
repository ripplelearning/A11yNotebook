import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  it('edits a sidecar record through onApplyRecord and shows its tags for editing', async () => {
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
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Added tag captured.'));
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

  it('removes one tag with its own button and announces it', async () => {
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
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Removed tag captured.'));
    expect(screen.queryByLabelText('Tag 2')).toBeNull();
    expect(screen.getByLabelText('Tag 1')).toHaveValue('research');
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    expect(applied.find((row) => row.key === 'tags')?.items).toEqual(['research']);
  });

  it('removes a metadata field with its own button and announces it', async () => {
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
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Removed field author.'));
    expect(screen.queryByLabelText('author')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    expect(applied.some((row) => row.key === 'author')).toBe(false);
    expect(applied.find((row) => row.key === 'tags')?.items).toEqual(['research']);
  });

  it('removes one value from a list-valued field', async () => {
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
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Removed a11y in topics.'));
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; kind: string; items?: string[] }>;
    expect(applied.find((row) => row.key === 'topics')?.items).toEqual(['wcag']);
  });

  it('adds the first tag from the empty tags group', async () => {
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
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Added tag captured.'));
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

  it('removes a tag the file itself carries and passes it beside the entries', async () => {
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
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Removed tag authortag.'));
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

  it('remove-all also hides the tags the file itself carries (1.9.36 retest steps)', async () => {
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
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Removed all tags. Hidden 2 tags from the file.'));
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
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Removed all tags. Hidden 2 tags from the file.'));
    await waitFor(() => expect(screen.getByLabelText('New tag')).toHaveFocus());
    fireEvent.change(screen.getByLabelText('New tag'), { target: { value: 'fresh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    const applied = onApplyRecord.mock.calls[0][0] as Array<{ key: string; items?: string[] }>;
    expect(applied.find((row) => row.key === 'tags')?.items).toEqual(['fresh']);
    expect(onApplyRecord.mock.calls[0][1]).toEqual(['authorone', 'authortwo']);
  });

  it('hides a note body hashtag on remove-all without editing the note text', async () => {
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
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Removed all tags. Hidden 2 tags from the file.'));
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
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Removed all tags. Hidden 1 tag from the file.'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Apply metadata' })).toHaveFocus());
    fireEvent.click(screen.getByRole('button', { name: 'Apply metadata' }));
    expect(onApply.mock.calls[0][0]).toBe(content);
    expect(onApply.mock.calls[0][1]).toEqual(['bodytag']);
  });
});

describe('note metadata dialog announcement timing (1.9.41)', () => {
  // 1.9.40 retest: "Added tag X." / "Removed tag X." were spoken
  // over by the focus announcement from the same action, because the
  // live-region text was set synchronously in the handler that moved
  // focus. The region now clears at once and the text lands 400 ms
  // later, after the focus announcement. NVDA speech itself is
  // user-verified; these tests pin the DOM timing and focus landing.
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const advance = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };

  const statusText = () => screen.getByRole('status').textContent;

  const renderTagsDialog = (tags: string[], libraryTags: string[] = [], fileTags?: string[]) =>
    render(
      <NoteMetadataDialog
        noteTitle="Guide.pdf"
        title="Tags and metadata — Guide.pdf"
        initialEntries={fileMetadataToEntries({ tags, fields: {}, removedTags: [] })}
        fileTags={fileTags}
        libraryTags={libraryTags}
        onApplyRecord={vi.fn()}
        onClose={vi.fn()}
      />,
    );

  it('adding from a suggestion button lands focus on the New tag field and announces after the delay', () => {
    renderTagsDialog(['research'], ['research', 'captured']);
    const suggestion = screen.getByRole('button', { name: 'Add captured' });
    suggestion.focus();
    fireEvent.click(suggestion);
    // The suggestion button unmounts; focus must land on the New tag
    // field explicitly, not fall to the body for modal recovery.
    advance(0);
    expect(screen.getByLabelText('New tag')).toHaveFocus();
    // The region is cleared first and stays empty until the delay
    // passes, so the focus announcement is not spoken over.
    expect(statusText()).toBe('');
    advance(399);
    expect(statusText()).toBe('');
    advance(1);
    expect(statusText()).toBe('Added tag captured.');
  });

  it('adding the first tag with no tags row lands focus on the new New tag field and announces after the delay', () => {
    renderTagsDialog([], ['captured']);
    const suggestion = screen.getByRole('button', { name: 'Add captured' });
    suggestion.focus();
    fireEvent.click(suggestion);
    advance(0);
    expect(screen.getByLabelText('Tag 1')).toHaveValue('captured');
    expect(screen.getByLabelText('New tag')).toHaveFocus();
    expect(statusText()).toBe('');
    advance(400);
    expect(statusText()).toBe('Added tag captured.');
  });

  it('removing one tag clears the region, then announces after the delay', () => {
    renderTagsDialog(['research', 'captured']);
    // Deliver a first announcement so the clear is observable.
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag research' }));
    advance(400);
    expect(statusText()).toBe('Removed tag research.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag captured' }));
    expect(statusText()).toBe('');
    advance(399);
    expect(statusText()).toBe('');
    advance(1);
    expect(statusText()).toBe('Removed tag captured.');
  });

  it('remove-all announces after the delay and lands focus on the New tag field', () => {
    renderTagsDialog(['research'], ['research', 'authortag'], ['authortag']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove all tags' }));
    advance(0);
    expect(screen.getByLabelText('New tag')).toHaveFocus();
    expect(statusText()).toBe('');
    advance(399);
    expect(statusText()).toBe('');
    advance(1);
    expect(statusText()).toBe('Removed all tags. Hidden 1 tag from the file.');
  });

  it('rapid successive removals deliver only the latest announcement', () => {
    renderTagsDialog(['one', 'two', 'three']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag one' }));
    advance(200);
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag two' }));
    // 400 ms after the first removal its announcement would have
    // landed; it was replaced, so the region is still empty.
    advance(200);
    expect(statusText()).toBe('');
    advance(200);
    expect(statusText()).toBe('Removed tag two.');
  });

  it('unmounting cancels a pending announcement', async () => {
    const { unmount } = renderTagsDialog(['research', 'captured']);
    advance(0);
    const baseline = vi.getTimerCount();
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag captured' }));
    // Flush the focus move, modal focus recovery, and mutation
    // observer microtasks; only the announcement timer remains.
    await act(async () => {});
    advance(0);
    await act(async () => {});
    advance(0);
    expect(vi.getTimerCount()).toBe(baseline + 1);
    unmount();
    expect(vi.getTimerCount()).toBe(baseline);
    // Nothing fires after unmount.
    advance(1000);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
