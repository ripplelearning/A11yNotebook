import { fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import GlobalContextMenu from '../renderer/components/GlobalContextMenu';
import { getContextMenuCommands } from '../shared/command-registry';

function MenuHarness({ onSelect }: { onSelect: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const invoker = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(true), []);
  return (
    <>
      <button ref={invoker} id="invoker">
        Open actions
      </button>
      {open && invoker.current ? (
        <GlobalContextMenu
          commands={getContextMenuCommands('tree-note')}
          label="Actions for Note.md"
          x={20}
          y={30}
          invoker={invoker.current}
          disabled={new Set(['context-encrypt-note'])}
          onClose={() => setOpen(false)}
          onSelect={onSelect}
        />
      ) : null}
    </>
  );
}

describe('global context menu', () => {
  it('supports arrow navigation, Home/End, type-ahead, disabled items, and Escape focus return', () => {
    const onSelect = vi.fn();
    render(<MenuHarness onSelect={onSelect} />);
    const menu = screen.getByRole('menu', { name: 'Actions for Note.md' });
    const items = within(menu).getAllByRole('menuitem');
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(items[1], { key: 'End' });
    expect(items.at(-1)).toHaveFocus();
    fireEvent.keyDown(items.at(-1)!, { key: 'Home' });
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(items[0], { key: 'r' });
    fireEvent.keyDown(document.activeElement!, { key: 'e' });
    fireEvent.keyDown(document.activeElement!, { key: 'v' });
    expect(within(menu).getByRole('menuitem', { name: 'Reveal this item in Explorer' })).toHaveFocus();

    const disabled = within(menu).getByRole('menuitem', { name: 'Encrypt this note' });
    expect(disabled).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(disabled);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open actions' })).toHaveFocus();
  });

  it('type-ahead never jumps on a shifted letter or an NVDA-modifier chord', () => {
    const onSelect = vi.fn();
    render(<MenuHarness onSelect={onSelect} />);
    const menu = screen.getByRole('menu', { name: 'Actions for Note.md' });
    const items = within(menu).getAllByRole('menuitem');
    expect(items[0]).toHaveFocus();
    // NVDA+Shift+R leaks through as a shifted letter: it must not jump.
    fireEvent.keyDown(items[0], { key: 'R', shiftKey: true });
    expect(items[0]).toHaveFocus();
    // Where the NVDA modifier key itself reaches the page, holding it
    // plus a plain letter is a chord too, not a jump.
    fireEvent.keyDown(window, { key: 'Insert' });
    fireEvent.keyDown(items[0], { key: 'r' });
    expect(items[0]).toHaveFocus();
    fireEvent.keyUp(window, { key: 'Insert' });
    // Releasing the modifier restores type-ahead to the first "r" item.
    fireEvent.keyDown(items[0], { key: 'r' });
    expect(document.activeElement).not.toBe(items[0]);
    expect(document.activeElement?.textContent).toMatch(/^r/i);
  });

  it.each(['Enter', ' '])('activates the focused command with %s and returns focus', (key) => {
    const onSelect = vi.fn();
    render(<MenuHarness onSelect={onSelect} />);
    const menu = screen.getByRole('menu', { name: 'Actions for Note.md' });
    const first = within(menu).getByRole('menuitem', { name: 'Open selected item' });
    fireEvent.keyDown(first, { key });
    expect(onSelect).toHaveBeenCalledWith('context-open');
    expect(screen.getByRole('button', { name: 'Open actions' })).toHaveFocus();
  });

  it('scrolls a keyboard-focused item into view inside a capped menu', () => {
    // jsdom does no layout, so stand in for a menu taller than the
    // viewport: 100px of visible height, 40px-spaced 36px-tall items.
    const onSelect = vi.fn();
    render(<MenuHarness onSelect={onSelect} />);
    const menu = screen.getByRole('menu', { name: 'Actions for Note.md' });
    const items = within(menu).getAllByRole('menuitem');
    Object.defineProperty(menu, 'clientHeight', { value: 100, configurable: true });
    items.forEach((item, index) => {
      Object.defineProperty(item, 'offsetTop', { value: index * 40, configurable: true });
      Object.defineProperty(item, 'offsetHeight', { value: 36, configurable: true });
    });
    // End jumps to the last item, which starts below the visible area.
    fireEvent.keyDown(items[0], { key: 'End' });
    expect(items.at(-1)).toHaveFocus();
    expect(menu.scrollTop).toBe((items.length - 1) * 40 + 36 - 100);
    // Home returns to the first item, which scrolls back to the top.
    fireEvent.keyDown(items.at(-1)!, { key: 'Home' });
    expect(items[0]).toHaveFocus();
    expect(menu.scrollTop).toBe(0);
    // ArrowDown past the visible area scrolls just enough to reveal it.
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    fireEvent.keyDown(items[1], { key: 'ArrowDown' });
    expect(items[2]).toHaveFocus();
    expect(menu.scrollTop).toBe(2 * 40 + 36 - 100);
  });
});
