import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import TutorialDialog from '../renderer/components/TutorialDialog';
import { getReleaseNotesForVersion, RELEASE_NOTES_BY_VERSION } from '../shared/release-notes';

describe('Tutorial dialog', () => {
  it('moves focus to the new page heading and announces the page change after Next', () => {
    const { container } = render(<TutorialDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Libraries and notebooks' }));
    expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent(
      'Page 2 of 6: Libraries and notebooks',
    );
  });

  it('orders the bottom controls Next, Previous, checkbox, Close', () => {
    render(<TutorialDialog onClose={vi.fn()} />);
    const next = screen.getByRole('button', { name: 'Next' });
    const previous = screen.getByRole('button', { name: 'Previous' });
    const checkbox = screen.getByRole('checkbox', { name: 'Show the tutorial after each update' });
    const close = screen.getByRole('button', { name: 'Close' });
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(next, previous)).toBe(true);
    expect(follows(previous, checkbox)).toBe(true);
    expect(follows(checkbox, close)).toBe(true);
  });

  it('shows only the last page in What\'s New mode, with no navigation or checkbox', () => {
    render(<TutorialDialog whatsNewOnly onClose={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: "What's New" })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /What's new in version/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Welcome to A11y Notebook' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Previous' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('starts checked for showing after updates and writes suppressed=false when checked', () => {
    window.localStorage.setItem(
      'a11y-notebook.tutorial',
      JSON.stringify({ suppressed: true, lastVersionSeen: '9.9.9-test' }),
    );
    render(<TutorialDialog onClose={vi.fn()} />);
    const checkbox = screen.getByRole('checkbox', { name: 'Show the tutorial after each update' });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(JSON.parse(window.localStorage.getItem('a11y-notebook.tutorial') ?? '{}').suppressed).toBe(false);
  });

  it('names the dialog in the window title while open and restores it on close', () => {
    document.title = 'Files | My Library | A11y Notebook';
    const { unmount } = render(<TutorialDialog onClose={vi.fn()} />);
    expect(document.title).toBe('Welcome Tutorial | A11y Notebook');
    unmount();
    expect(document.title).toBe('Files | My Library | A11y Notebook');
  });

  it('ends with a release-notes page for the current version only', () => {
    render(<TutorialDialog onClose={vi.fn()} />);
    for (let step = 0; step < 5; step += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }
    expect(screen.getByRole('heading', { name: /What's new in version/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'What changed' })).toBeInTheDocument();
    // Only the running version's entries: 1.9.33 re-ships 1.9.31's fixes
    // (1.9.31's and 1.9.32's release builds both failed before publishing,
    // so no 1.9.31 or 1.9.32 build ever reached users).
    expect(screen.getByText(/Dictation asks which microphone/)).toBeInTheDocument();
    expect(screen.getByText(/Cut, copy, and paste now work across libraries and drives/)).toBeInTheDocument();
    expect(screen.getByText(/Spreadsheet notes now use a generic/)).toBeInTheDocument();
    expect(screen.getByText(/Date Created column, to the right of Type/)).toBeInTheDocument();
    expect(screen.getByText(/Spreadsheet cells now announce value first/)).toBeInTheDocument();
    expect(screen.getByText(/Undo \(Ctrl\+Z\) works in spreadsheets again/)).toBeInTheDocument();
    expect(screen.getByText(/Dictation transcribes in the installed app again/)).toBeInTheDocument();
    expect(screen.getByText(/Dialog-created tasks no longer create a Tasks notebook/)).toBeInTheDocument();
    expect(screen.getByText(/Activating a bookmark from the Bookmarks list/)).toBeInTheDocument();
    expect(screen.getByText(/only the current version’s changes/)).toBeInTheDocument();
    expect(screen.getByText(/Opening a spreadsheet note with Enter/)).toBeInTheDocument();
    // Nothing from an older version leaks in.
    expect(screen.queryByText(/Insert link now works/)).not.toBeInTheDocument();
    expect(screen.queryByText(/The Tasks view lists tasks again/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Finish' })).toBeInTheDocument();
  });

  it("shows only the current version's entries in What's New mode", () => {
    render(<TutorialDialog whatsNewOnly onClose={vi.fn()} />);
    expect(screen.getByText(/Dictation asks which microphone/)).toBeInTheDocument();
    expect(screen.getByText(/Spreadsheet cells now announce value first/)).toBeInTheDocument();
    expect(screen.queryByText(/Insert link now works/)).not.toBeInTheDocument();
    expect(screen.queryByText(/The Mac build ships again/)).not.toBeInTheDocument();
  });

  it("'What changed' lists exactly the current version's fixes — no older version's", () => {
    // Tristen's 1.9.33 retest verdict: the "What Changed" section still
    // showed old changes from previous versions, while "What's New" was
    // fixed. Pin the section per version, not just by spot-checking two
    // old items: the rendered list must equal this version's "What
    // changed" items, and no item that belongs only to an older
    // version's "What changed" section may appear.
    render(<TutorialDialog whatsNewOnly onClose={vi.fn()} />);
    const section = screen.getByRole('heading', { name: 'What changed' }).closest('section');
    expect(section).not.toBeNull();
    const shown = [...(section?.querySelectorAll('li') ?? [])].map((item) => item.textContent ?? '');
    const expected =
      getReleaseNotesForVersion(__APP_VERSION__).find((entry) => entry.heading === 'What changed')?.items ?? [];
    expect(shown).toEqual(expected);
    const olderOnly = RELEASE_NOTES_BY_VERSION.filter((entry) => entry.version !== __APP_VERSION__)
      .flatMap((entry) => entry.sections)
      .filter((entry) => entry.heading === 'What changed')
      .flatMap((entry) => entry.items)
      .filter((item) => !expected.includes(item));
    for (const item of olderOnly) {
      expect(shown).not.toContain(item);
    }
  });

  it("'What changed' follows the running version, not a stale snapshot", () => {
    // The release-notes page is built at render time from the running
    // version: with an older version running, the dialog must show that
    // version's "What changed" only — 1.9.30's single Mac-build item,
    // none of the current version's fixes.
    vi.stubGlobal('__APP_VERSION__', '1.9.30');
    try {
      render(<TutorialDialog whatsNewOnly onClose={vi.fn()} />);
      const section = screen.getByRole('heading', { name: 'What changed' }).closest('section');
      expect(section).not.toBeNull();
      const shown = [...(section?.querySelectorAll('li') ?? [])].map((item) => item.textContent ?? '');
      expect(shown).toEqual([
        'The Mac build ships again: 1.9.29 was Windows-only because its Mac release build failed on an end-to-end test that pressed the Quick Task shortcut, which has no Mac binding by design — the test now opens Quick Task from the command palette.',
      ]);
      expect(screen.queryByText(/Dictation transcribes in the installed app again/)).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
