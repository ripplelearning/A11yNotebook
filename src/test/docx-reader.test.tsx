import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DocxReader from '../renderer/features/previews/DocxReader';
import type { NotebookBridge } from '../shared/bridge';
import type { DocxStructure } from '../shared/docx';

const structure: DocxStructure = {
  title: 'Accessible guide',
  author: 'A11y Notebook',
  blocks: [
    { kind: 'paragraph', text: 'Introduction', headingLevel: 1, runs: [{ text: 'Introduction' }] },
    { kind: 'paragraph', text: 'Find this paragraph', runs: [{ text: 'Find this paragraph' }] },
    {
      kind: 'paragraph',
      text: 'A safe link',
      runs: [{ text: 'A safe link', link: 'https://example.org/guide' }],
    },
    {
      kind: 'table',
      rows: [
        {
          cells: [
            { paragraphs: [{ kind: 'paragraph', text: 'Cell one', runs: [{ text: 'Cell one' }] }] },
            { paragraphs: [{ kind: 'paragraph', text: 'Cell two', runs: [{ text: 'Cell two' }] }] },
          ],
        },
      ],
    },
  ],
  headings: [{ level: 1, text: 'Introduction', blockIndex: 0 }],
  links: [{ text: 'A safe link', target: 'https://example.org/guide', blockIndex: 2 }],
  sectionCount: 1,
  unsupportedFeatures: [],
  truncated: false,
};

afterEach(() => {
  delete window.a11yNotebook;
});

describe('DOCX semantic reader', () => {
  it('supports outline, search, bookmarks, safe link activation, and keyboard table-cell navigation', async () => {
    let onLock: (() => void) | undefined;
    const openUrl = vi.fn(async () => undefined);
    const toggleBookmark = vi.fn(async () => [
      { id: 'Guide.docx', path: 'Guide.docx', title: 'Accessible guide', created: '2026-01-01T00:00:00.000Z' },
    ]);
    window.a11yNotebook = {
      vault: {
        readDocxStructure: vi.fn(async () => structure),
        getBookmarks: vi.fn(async () => []),
        toggleBookmark,
        openUrl,
        onSecurityLocked: (callback: () => void) => {
          onLock = callback;
          return () => {
            onLock = undefined;
          };
        },
        onChanged: vi.fn(() => () => undefined),
      },
    } as unknown as NotebookBridge;

    render(<DocxReader path="Guide.docx" />);
    expect(await screen.findByRole('heading', { name: 'Accessible guide' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Introduction' }));
    expect(screen.getByLabelText('DOCX reading position')).toHaveTextContent('1 of 4');
    fireEvent.click(screen.getByRole('button', { name: 'Next section' }));
    expect(screen.getByLabelText('DOCX reading position')).toHaveTextContent('2 of 4');

    fireEvent.change(screen.getByRole('textbox', { name: 'Find in DOCX' }), { target: { value: 'find this' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go to match in section 2' }));
    expect(screen.getByLabelText('DOCX reading position')).toHaveTextContent('2 of 4');

    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'DOCX links' })).getByRole('button', { name: 'A safe link' }),
    );
    expect(openUrl).toHaveBeenCalledWith('https://example.org/guide');
    fireEvent.click(screen.getByRole('button', { name: 'Bookmark DOCX' }));
    await waitFor(() => expect(toggleBookmark).toHaveBeenCalledWith('Guide.docx'));
    expect(screen.getByRole('button', { name: 'Remove DOCX bookmark' })).toBeInTheDocument();

    const cells = within(screen.getByRole('table')).getAllByRole('cell');
    cells[0].focus();
    fireEvent.keyDown(cells[0], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(cells[1]);

    act(() => onLock?.());
    expect(await screen.findByRole('alert')).toHaveTextContent('library was locked');
    expect(screen.queryByText('Find this paragraph')).not.toBeInTheDocument();
  });

  it('ignores a change observed before the load started, but reports one observed after it', async () => {
    let onChanged: ((event: { paths: string[]; changedAt?: number }) => void) | undefined;
    window.a11yNotebook = {
      vault: {
        readDocxStructure: vi.fn(async () => structure),
        getBookmarks: vi.fn(async () => []),
        onSecurityLocked: () => () => undefined,
        onChanged: (callback: (event: { paths: string[]; changedAt?: number }) => void) => {
          onChanged = callback;
          return () => {
            onChanged = undefined;
          };
        },
      },
    } as unknown as NotebookBridge;

    render(<DocxReader path="Guide.docx" />);
    expect(await screen.findByRole('heading', { name: 'Accessible guide' })).toBeInTheDocument();

    // The import's own write, observed before this load started and
    // delivered late by the watcher's debounce: the load already read
    // the post-import content, so no "document changed" error.
    act(() => onChanged?.({ paths: ['Guide.docx'], changedAt: Date.now() - 5000 }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Find this paragraph')).toBeInTheDocument();

    // A change observed after the load started is a real external
    // change: the reader reports it and clears the document.
    act(() => onChanged?.({ paths: ['Guide.docx'], changedAt: Date.now() }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The document changed. Reopen it to continue reading.');
    expect(screen.queryByText('Find this paragraph')).not.toBeInTheDocument();
  });

  // 1.9.37 retest, her exact steps: import a .docx as a file, open it
  // quickly from Notes and Files — it said "The document changed" and
  // the contents were unreadable. The watcher's batch was extended by
  // an unrelated later change, re-stamping the whole batch after the
  // open; the document's own path time predates the open, so the
  // contents must stay readable. Covers a copy and an Alius record.
  it.each(['Guide.docx', 'Guide.docx.alius'])(
    'stays readable when an unrelated change extends the import batch (%s)',
    async (path) => {
      let onChanged:
        | ((event: { paths: string[]; changedAt?: number; changedAtByPath?: Record<string, number> }) => void)
        | undefined;
      window.a11yNotebook = {
        vault: {
          readDocxStructure: vi.fn(async () => structure),
          getBookmarks: vi.fn(async () => []),
          onSecurityLocked: () => () => undefined,
          onChanged: (
            callback: (event: {
              paths: string[];
              changedAt?: number;
              changedAtByPath?: Record<string, number>;
            }) => void,
          ) => {
            onChanged = callback;
            return () => {
              onChanged = undefined;
            };
          },
        },
      } as unknown as NotebookBridge;

      render(<DocxReader path={path} />);
      expect(await screen.findByRole('heading', { name: 'Accessible guide' })).toBeInTheDocument();

      const now = Date.now();
      act(() =>
        onChanged?.({
          paths: [path, 'Unrelated.md'],
          // The batch stamp is the unrelated change, after the open.
          changedAt: now,
          changedAtByPath: { [path]: now - 5000, 'Unrelated.md': now },
        }),
      );
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByText('Find this paragraph')).toBeInTheDocument();
    },
  );

  it('offers a focused Reopen button on a genuine change and reloads in place', async () => {
    let onChanged:
      ((event: { paths: string[]; changedAt?: number; changedAtByPath?: Record<string, number> }) => void) | undefined;
    const readDocxStructure = vi.fn(async () => structure);
    window.a11yNotebook = {
      vault: {
        readDocxStructure,
        getBookmarks: vi.fn(async () => []),
        onSecurityLocked: () => () => undefined,
        onChanged: (
          callback: (event: { paths: string[]; changedAt?: number; changedAtByPath?: Record<string, number> }) => void,
        ) => {
          onChanged = callback;
          return () => {
            onChanged = undefined;
          };
        },
      },
    } as unknown as NotebookBridge;

    render(<DocxReader path="Guide.docx" />);
    expect(await screen.findByRole('heading', { name: 'Accessible guide' })).toBeInTheDocument();
    expect(readDocxStructure).toHaveBeenCalledTimes(1);

    // The document itself changes on disk after the open: no silent
    // reload and no silent keep-old — the message, with focus landed
    // on the Reopen button so Enter reopens.
    const now = Date.now();
    act(() =>
      onChanged?.({
        paths: ['Guide.docx'],
        changedAt: now,
        changedAtByPath: { 'Guide.docx': now },
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('The document changed. Reopen it to continue reading.');
    expect(screen.queryByText('Find this paragraph')).not.toBeInTheDocument();
    const reopen = screen.getByRole('button', { name: 'Reopen document' });
    expect(reopen).toHaveFocus();
    expect(readDocxStructure).toHaveBeenCalledTimes(1);

    fireEvent.click(reopen);
    expect(await screen.findByText('Find this paragraph')).toBeInTheDocument();
    expect(readDocxStructure).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // Focus lands on the document heading, announcing the title.
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Accessible guide' })).toHaveFocus());
  });

  it('treats a whole-library change timed after the load as a genuine change', async () => {
    let onChanged:
      ((event: { paths: string[]; changedAt?: number; changedAtByPath?: Record<string, number> }) => void) | undefined;
    window.a11yNotebook = {
      vault: {
        readDocxStructure: vi.fn(async () => structure),
        getBookmarks: vi.fn(async () => []),
        onSecurityLocked: () => () => undefined,
        onChanged: (
          callback: (event: { paths: string[]; changedAt?: number; changedAtByPath?: Record<string, number> }) => void,
        ) => {
          onChanged = callback;
          return () => {
            onChanged = undefined;
          };
        },
      },
    } as unknown as NotebookBridge;

    render(<DocxReader path="Guide.docx" />);
    expect(await screen.findByRole('heading', { name: 'Accessible guide' })).toBeInTheDocument();

    // Empty paths, observed before the load: already reflected.
    act(() => onChanged?.({ paths: [], changedAt: Date.now() - 5000, changedAtByPath: { '': Date.now() - 5000 } }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Find this paragraph')).toBeInTheDocument();

    act(() => onChanged?.({ paths: [], changedAt: Date.now(), changedAtByPath: { '': Date.now() } }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The document changed. Reopen it to continue reading.');
    expect(screen.getByRole('button', { name: 'Reopen document' })).toHaveFocus();
  });
});
