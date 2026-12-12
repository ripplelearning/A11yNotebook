import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Modal from '../renderer/components/Modal';

function renderModal(onDefault: () => void) {
  return render(
    <Modal titleId="test-dialog-title" title="Software update" onClose={vi.fn()}>
      <button type="button" data-default onClick={onDefault}>
        Download
      </button>
      <button type="button">Not now</button>
      <label>
        Name
        <input aria-label="Name" />
      </label>
    </Modal>,
  );
}

describe('Modal dialog title and default button', () => {
  it('names the dialog in the window title while open and restores it on close', () => {
    document.title = 'Files | My Library | A11y Notebook';
    const { unmount } = renderModal(vi.fn());
    expect(document.title).toBe('Software update | A11y Notebook');
    unmount();
    expect(document.title).toBe('Files | My Library | A11y Notebook');
  });

  it('activates the default button on Enter from a neutral element', () => {
    const onDefault = vi.fn();
    renderModal(onDefault);
    const dialog = screen.getByRole('dialog', { name: 'Software update' });
    fireEvent.keyDown(dialog, { key: 'Enter' });
    expect(onDefault).toHaveBeenCalledTimes(1);
  });

  it('does not activate the default button on Enter inside a text field', () => {
    const onDefault = vi.fn();
    renderModal(onDefault);
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Enter' });
    expect(onDefault).not.toHaveBeenCalled();
  });

  it('skips a disabled data-autofocus target and focuses the first focusable element instead', () => {
    // A disabled control cannot take focus: focusing it is a no-op, so the
    // dialog would open without focus ever entering it and a screen reader
    // would never announce it.
    render(
      <Modal titleId="test-dialog-title" title="Software update" onClose={vi.fn()}>
        <button type="button" data-autofocus disabled>
          Download
        </button>
        <button type="button">Not now</button>
      </Modal>,
    );
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Not now' }));
  });

  it('still honours an enabled data-autofocus target', () => {
    render(
      <Modal titleId="test-dialog-title" title="Software update" onClose={vi.fn()}>
        <button type="button">Not now</button>
        <button type="button" data-autofocus>
          Download
        </button>
      </Modal>,
    );
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Download' }));
  });
});

describe('Modal focus trap when the focused control vanishes', () => {
  it('pulls focus back inside when the focused row button is removed', async () => {
    function Removable() {
      const [rows, setRows] = useState(['Plan', 'Meeting']);
      return (
        <Modal titleId="trap-title" title="Manage Favorites" onClose={vi.fn()}>
          {rows.map((row) => (
            <button
              key={row}
              type="button"
              onClick={() => setRows((current) => current.filter((item) => item !== row))}
            >
              Remove {row}
            </button>
          ))}
          <button type="button">Apply</button>
        </Modal>
      );
    }
    render(<Removable />);
    const remove = screen.getByRole('button', { name: 'Remove Plan' });
    remove.focus();
    expect(document.activeElement).toBe(remove);
    fireEvent.click(remove);
    expect(screen.queryByRole('button', { name: 'Remove Plan' })).toBeNull();
    // Focus must not strand on <body> while the dialog stays open.
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('pulls focus back inside when the focused button disables itself', async () => {
    function SelfDisabling() {
      const [added, setAdded] = useState(false);
      return (
        <Modal titleId="trap-title-2" title="Manage Favorites" onClose={vi.fn()}>
          <button type="button" disabled={added} onClick={() => setAdded(true)}>
            Add item
          </button>
          <button type="button">Apply</button>
        </Modal>
      );
    }
    render(<SelfDisabling />);
    const add = screen.getByRole('button', { name: 'Add item' });
    add.focus();
    fireEvent.click(add);
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });
});

