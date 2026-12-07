import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import MarkdownDocument from '../renderer/features/vault/MarkdownDocument';
import VaultTree from '../renderer/features/vault/VaultTree';
import ItemDialog, { type ItemDialogRequest } from '../renderer/features/vault/ItemDialog';
import type { VaultEntry, VaultLink } from '../shared/types';

const entries: VaultEntry[] = [
  {
    name: 'Research',
    path: 'Research',
    kind: 'notebook',
    children: [{ name: 'Idea.md', path: 'Research/Idea.md', kind: 'note' }],
  },
];

function RenameTree({ onRename }: { onRename: (path: string, name: string) => void }) {
  const [request, setRequest] = useState<ItemDialogRequest | null>(null);
  return (
    <>
      <VaultTree
        entries={entries}
        selectedPath={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onRename={(path) => setRequest({ action: 'rename', path, name: path })}
        onDelete={vi.fn()}
      />
      {request ? (
        <ItemDialog
          request={request}
          notebooks={[]}
          onSubmit={async (name) => onRename(request.path!, name)}
          onClose={() => setRequest(null)}
        />
      ) : null}
    </>
  );
}

describe('accessible vault tree', () => {
  it('expands, moves focus with arrows, and opens a note with Enter', () => {
    const onOpen = vi.fn();
    render(
      <VaultTree
        entries={entries}
        selectedPath={null}
        onSelect={vi.fn()}
        onOpen={onOpen}
        onRename={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const folder = screen.getByRole('treeitem', { name: /Research/ });
    fireEvent.keyDown(folder, { key: 'ArrowRight' });
    expect(folder).toHaveAttribute('aria-expanded', 'true');
    const note = screen.getByRole('treeitem', { name: /Idea.md/ });
    fireEvent.keyDown(note, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledWith(entries[0].children?.[0]);
  });

  it('renames an item through a focused dialog and restores focus after submission', async () => {
    const onRename = vi.fn();
    render(<RenameTree onRename={onRename} />);
    const item = screen.getByRole('treeitem', { name: /Research/ });
    item.focus();
    fireEvent.keyDown(item, { key: 'F2' });

    const dialog = screen.getByRole('dialog', { name: 'Rename item' });
    const input = screen.getByRole('textbox', { name: 'New Name' });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: '  Archive  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename item' }));

    expect(onRename).toHaveBeenCalledWith('Research', 'Archive');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(item).toHaveFocus();
    expect(dialog).not.toBeInTheDocument();
  });

  it('cancels renaming without changing the item and restores focus', () => {
    const onRename = vi.fn();
    render(<RenameTree onRename={onRename} />);
    const item = screen.getByRole('treeitem', { name: /Research/ });
    item.focus();
    fireEvent.keyDown(item, { key: 'F2' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(item).toHaveFocus();
  });

  it('type-ahead jumps on a plain letter but never on a shifted letter or an NVDA-modifier chord', () => {
    render(
      <VaultTree
        entries={entries}
        selectedPath={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onRename={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const folder = screen.getByRole('treeitem', { name: /Research/ });
    folder.focus();
    fireEvent.keyDown(folder, { key: 'ArrowRight' });
    expect(folder).toHaveAttribute('aria-expanded', 'true');
    const note = screen.getByRole('treeitem', { name: /Idea.md/ });
    // NVDA+Shift+I leaks through as a shifted letter: it must not jump.
    fireEvent.keyDown(folder, { key: 'I', shiftKey: true });
    expect(folder).toHaveFocus();
    // Where the NVDA modifier key itself reaches the page, holding it
    // plus a plain letter is a chord too, not a jump.
    fireEvent.keyDown(window, { key: 'Insert' });
    fireEvent.keyDown(folder, { key: 'i' });
    expect(folder).toHaveFocus();
    fireEvent.keyUp(window, { key: 'Insert' });
    // Releasing the modifier restores type-ahead.
    fireEvent.keyDown(folder, { key: 'i' });
    expect(note).toHaveFocus();
  });
});

describe('item dialog naming', () => {
  it('labels the new-note field for what is being named and titles the window while open', () => {
    const originalTitle = document.title;
    const { unmount } = render(
      <ItemDialog
        request={{ action: 'new-note' }}
        notebooks={[]}
        onSubmit={vi.fn(async () => undefined)}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'New note' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'New Note Name' })).toHaveFocus();
    expect(document.title).toBe('New note | A11y Notebook');
    unmount();
    expect(document.title).toBe(originalTitle);
  });

  it('labels the new-notebook field for what is being named', () => {
    render(
      <ItemDialog
        request={{ action: 'new-notebook' }}
        notebooks={[]}
        onSubmit={vi.fn(async () => undefined)}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('textbox', { name: 'New Notebook Name' })).toBeInTheDocument();
    expect(document.title).toBe('New notebook | A11y Notebook');
  });

  it('offers the Library root by default for a new notebook, with the selected notebook as an option', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <ItemDialog
        request={{ action: 'new-notebook', currentNotebook: 'Archive' }}
        notebooks={['Archive']}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />,
    );
    const location = screen.getByRole('combobox', { name: 'Location' });
    expect(location).toHaveValue('');
    expect(within(location).getByRole('option', { name: 'Library root' })).toBeInTheDocument();
    expect(within(location).getByRole('option', { name: 'Inside Archive' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'New Notebook Name' }), {
      target: { value: 'Interview Instructions' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'New notebook' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('Interview Instructions', '', 'markdown'));
  });

  it('passes the chosen parent notebook when the location is changed', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <ItemDialog
        request={{ action: 'new-notebook', currentNotebook: 'Archive' }}
        notebooks={['Archive']}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Location' }), { target: { value: 'Archive' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'New Notebook Name' }), {
      target: { value: 'Sub' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'New notebook' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('Sub', 'Archive', 'markdown'));
  });

  it('offers only the Library root when no notebook is selected', () => {
    render(
      <ItemDialog
        request={{ action: 'new-notebook' }}
        notebooks={[]}
        onSubmit={vi.fn(async () => undefined)}
        onClose={vi.fn()}
      />,
    );
    const location = screen.getByRole('combobox', { name: 'Location' });
    expect(within(location).getAllByRole('option')).toHaveLength(1);
    expect(within(location).getByRole('option', { name: 'Library root' })).toBeInTheDocument();
  });
});

describe('Markdown document', () => {
  it('renders headings semantically and removes raw executable HTML', () => {
    const { container } = render(
      <MarkdownDocument
        content={'# Note\n\n<script>alert(1)</script>\n\n**Safe**'}
        mode="read-only"
        links={[]}
        onChange={vi.fn()}
        onNavigate={vi.fn()}
        onOpenExternal={vi.fn()}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Note', level: 1 })).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container).toHaveTextContent('Safe');
  });

  it('uses a native textarea for Markdown editing', () => {
    render(
      <MarkdownDocument
        content="# Note"
        mode="edit"
        links={[]}
        onChange={vi.fn()}
        onNavigate={vi.fn()}
        onOpenExternal={vi.fn()}
      />,
    );
    expect(screen.getByRole('textbox', { name: 'Markdown source' })).toHaveValue('# Note');
  });

  it('renders HTML notes without executable content or remote images', () => {
    const { container } = render(
      <MarkdownDocument
        content={
          '<h1>Safe</h1><script>alert(1)</script><img src="https://example.com/image.png" alt="remote"><img src="photo.png" alt="local photo">'
        }
        mode="read-only"
        format="html"
        notePath="Research/Note.html"
        links={[]}
        onChange={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Safe' })).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toHaveAttribute('src', 'vault-file://attachment/Research/photo.png');
  });

  it('provides HTML source and rich-text editing modes with a single-tab-stop toolbar', () => {
    render(
      <MarkdownDocument
        content="<p>Safe</p>"
        mode="edit"
        format="html"
        notePath="Note.html"
        links={[]}
        onChange={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );
    expect(screen.getByRole('textbox', { name: 'HTML source' })).toHaveValue('<p>Safe</p>');
    fireEvent.click(screen.getByRole('button', { name: 'Rich text' }));
    expect(screen.getByRole('textbox', { name: 'Rich text editor' })).toHaveAttribute('aria-multiline', 'true');
    const toolbar = screen.getByRole('toolbar', { name: 'Rich text formatting' });
    expect(
      within(toolbar)
        .getAllByRole('button')
        .filter((button) => button.tabIndex === 0),
    ).toHaveLength(1);
  });

  it('marks unresolved wiki links and routes internal link activation to the host', () => {
    const onNavigate = vi.fn();
    const onOpenExternal = vi.fn();
    const links: VaultLink[] = [
      { sourcePath: 'Start.md', targetTitle: 'Known', targetPath: 'Known.md', resolved: true, attachment: false },
    ];
    render(
      <MarkdownDocument
        content="[[Known]] and [[Missing]]"
        mode="read-only"
        links={links}
        onChange={vi.fn()}
        onNavigate={onNavigate}
        onOpenExternal={onOpenExternal}
      />,
    );
    const known = screen.getByRole('link', { name: 'Known' });
    expect(screen.getByRole('link', { name: 'Missing, missing note' })).toHaveClass('missing-note');
    fireEvent.click(known);
    expect(onNavigate).toHaveBeenCalledWith('#wiki:Known');
  });

  it('routes external URLs separately and leaves same-document fragments alone', () => {
    const onNavigate = vi.fn();
    const onOpenExternal = vi.fn();
    render(
      <MarkdownDocument
        content="[Web](https://example.com) [Email](mailto:help@example.com) [Section](#section)"
        mode="read-only"
        links={[]}
        onChange={vi.fn()}
        onNavigate={onNavigate}
        onOpenExternal={onOpenExternal}
      />,
    );

    fireEvent.click(screen.getByRole('link', { name: 'Web' }));
    fireEvent.click(screen.getByRole('link', { name: 'Email' }));
    const fragment = screen.getByRole('link', { name: 'Section' });
    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    fragment.dispatchEvent(clickEvent);

    expect(onOpenExternal).toHaveBeenNthCalledWith(1, 'https://example.com');
    expect(onOpenExternal).toHaveBeenNthCalledWith(2, 'mailto:help@example.com');
    expect(onNavigate).not.toHaveBeenCalled();
    expect(clickEvent.defaultPrevented).toBe(false);
  });
});
