import { describe, expect, it } from 'vitest';
import {
  getReleaseNotesForVersion,
  RELEASE_NOTES_BY_VERSION,
  RELEASE_NOTES_SECTIONS,
} from '../shared/release-notes';

// Tristen's 1.9.30 retest verdict: the What's New dialog (Help menu and
// tutorial last page) showed changes from previous versions. It must show
// only the running version's entries. 1.9.30 re-ships 1.9.29, which was
// Windows-only, so its entries are 1.9.29's three "What's new" items plus
// 1.9.30's own change.
const SPREADSHEET_GRID =
  'Spreadsheets now behave like a grid: arrow keys move cell to cell, Home and End jump across a row, Page Up and Page Down move by screen, F2 edits, typing starts editing, Enter commits and moves down, Escape cancels, and Shift+arrows selects a range. Ctrl+Page Up and Ctrl+Page Down switch sheets, and the grid announces each cell’s row and column.';
const SPREADSHEET_NOTE_TYPE =
  'Spreadsheet is now a choice when you create a new note: a blank spreadsheet with one empty sheet, in the notebook you have selected, opening straight into the spreadsheet view.';
const CUT_COPY_PASTE =
  'Cut, copy, and paste now work for notes, files, links, and whole notebooks in the Notes and Files and Notebooks views — from the context menu or with Ctrl+X, Ctrl+C, and Ctrl+V. Cutting moves, copying duplicates under a new name, and protected items block a move.';
const MAC_BUILD_AGAIN =
  'The Mac build ships again: 1.9.29 was Windows-only because its Mac release build failed on an end-to-end test that pressed the Quick Task shortcut, which has no Mac binding by design — the test now opens Quick Task from the command palette.';

function allItems(sections: { heading: string; items: string[] }[]): string[] {
  return sections.flatMap((section) => section.items);
}

describe('release notes by version', () => {
  it("returns only 1.9.30's entries for 1.9.30: the 1.9.29 new features plus the Mac fix", () => {
    const sections = getReleaseNotesForVersion('1.9.30');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toEqual([
      SPREADSHEET_GRID,
      SPREADSHEET_NOTE_TYPE,
      CUT_COPY_PASTE,
      MAC_BUILD_AGAIN,
    ]);
  });

  it('does not leak older versions into 1.9.30', () => {
    const items = allItems(getReleaseNotesForVersion('1.9.30'));
    // 1.9.18 item.
    expect(items.join('\n')).not.toContain('Insert link now works');
    // 1.9.29 "What changed" items stay under 1.9.29.
    expect(items.join('\n')).not.toContain('The Tasks view lists tasks again');
    expect(items.join('\n')).not.toContain('Dictation now transcribes in the installed app');
    expect(items.join('\n')).not.toContain('Only {{notebook}} fills itself in now');
  });

  it('keeps 1.9.29’s full entry as history', () => {
    const items = allItems(getReleaseNotesForVersion('1.9.29'));
    expect(items).toHaveLength(12);
    expect(items).toContain(SPREADSHEET_GRID);
    expect(items).toContain(CUT_COPY_PASTE);
    expect(items).toContain('The Tasks view lists tasks again: one unreadable note in the library no longer blanks the whole task list, and the same fix covers the link index.');
    expect(items.join('\n')).not.toContain('The Mac build ships again');
  });

  it('keeps the earliest entries as history', () => {
    const items = allItems(getReleaseNotesForVersion('1.9.18'));
    expect(items).toHaveLength(7);
    expect(items).toContain(
      'Insert link now works in the rich-text editor: an accessible dialog asks for the address and the link text, instead of a prompt that silently did nothing.',
    );
  });

  it('returns no sections for a version with no entry, instead of another version’s notes', () => {
    expect(getReleaseNotesForVersion('9.9.9-test')).toEqual([]);
    expect(getReleaseNotesForVersion('1.9.46')).toEqual([]);
  });

  it("returns only 1.9.31's entries for 1.9.31: six new items and five fixes", () => {
    const sections = getReleaseNotesForVersion('1.9.31');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(11);
    expect(allItems(sections)).toContain(
      'Spreadsheet cells now announce value first, then position — "SC ID, A1".',
    );
    expect(allItems(sections)).toContain(
      'Dialog-created tasks no longer create a Tasks notebook or folder. Tasks live in the Tasks view; the only tasks that also exist elsewhere are the ones you create in a Markdown note.',
    );
  });

  it("1.9.32 re-ships 1.9.31's entries: 1.9.31 never published, so the version users install shows the same fixes", () => {
    const sections = getReleaseNotesForVersion('1.9.32');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(11);
    expect(allItems(sections)).toEqual(allItems(getReleaseNotesForVersion('1.9.31')));
  });

  it("1.9.33 re-ships 1.9.31's entries: neither 1.9.31 nor 1.9.32 published, so the version users install shows the same fixes", () => {
    const sections = getReleaseNotesForVersion('1.9.33');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(11);
    expect(allItems(sections)).toEqual(allItems(getReleaseNotesForVersion('1.9.31')));
  });

  it("1.9.34 fixes the 1.9.33 retest findings: six new items and five fixes", () => {
    const sections = getReleaseNotesForVersion('1.9.34');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(11);
    expect(allItems(sections)).toContain(
      'Dictation transcribes live now: words appear in ~10-second chunks while you dictate, instead of only after stopping. The larger model is now the default, and the language is pinned to English.',
    );
    expect(allItems(sections)).toContain(
      'Spreadsheet cells now announce exactly "[contents], C1" — the extra "C column 4" is gone. The first row and first column containing text become the header row and column, re-assignable from the context menu.',
    );
    expect(allItems(sections)).toContain(
      'A notebook pasted into another now appears as Type "Sub-section" in the root grid; arrowing never enters it on its own — Enter opens it, and Alt+LeftArrow closes it and returns focus to the sub-section.',
    );
  });

  it("1.9.35 fixes the 1.9.34 retest findings: six new items and four fixes", () => {
    const sections = getReleaseNotesForVersion('1.9.35');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(10);
    expect(allItems(sections)).toContain(
      'Dictation transcribes the whole recording once on stop again, with the larger model, and the "dictation started"/"dictation stopped" and "microphone on"/"microphone off" announcements are back. The 1.9.34 live-chunk transcription dropped words, so it is reverted.',
    );
    expect(allItems(sections)).toContain(
      'Pasting a note into a Google Drive folder in File Explorer works now, screen readers announce "Copied [item name]", "Cut [item name]", or "Pasted [item name]", and pasting files from Explorer into the app works again.',
    );
    expect(allItems(sections)).toContain(
      'Checklists are here: bare [ ] lines in a note become checkboxes you can check in reading mode, with the state saved — and they never become tasks.',
    );
  });

  it("1.9.36 fixes the 1.9.35 retest findings: two new items and two fixes", () => {
    const sections = getReleaseNotesForVersion('1.9.36');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(4);
    expect(allItems(sections)).toContain(
      'Pasting .docx and .txt files from File Explorer into the app works again. The 1.9.35 fix read only Chromium’s text/uri-list form of the clipboard; a real Explorer copy carries the file list in several formats at once, and the app now reads the raw FileNameW format too.',
    );
    expect(allItems(sections)).toContain(
      'Typing a capital letter directly (Shift+letter) works in spreadsheet cells again. Only a chord with the Insert/NVDA key held is treated as a screen-reader command; the 1.9.35 fix blocked every Shift+letter, which made capitals need F2 first.',
    );
    expect(allItems(sections)).toContain(
      'Removing tags now sticks. The Tags list and the metadata dialog now read from the same source, and tags that came with a captured webpage can be removed from the dialog; removed tags stay removed after relaunch. On the first launch of 1.9.36 the search cache is rebuilt, so tags removed in 1.9.35 that still show will disappear on that rebuild; author tags stay hidden only once re-removed in the dialog.',
    );
  });

  it("1.9.37 fixes the 1.9.36 retest findings and adds Favorites: three new items and two fixes", () => {
    const sections = getReleaseNotesForVersion('1.9.37');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(5);
    expect(allItems(sections)).toContain(
      'Favorites are here: mark any notebook, sub-section, note, file, template, link, spreadsheet, captured webpage, Grid sheet, or flashcard deck as a favorite, and open it from the Favorites tab (Ctrl+8) or the Favorites section in Contents. Alt+Ctrl+F favorites the selected item, Alt+0–Alt+9 open favorites whose shortcuts are assigned by picking a slot from a list in the Manage Favorites dialog, where changes are staged like Organize Library. A favorite carries a name plus an optional note; opening a template favorite creates a new note from it; a deleted favorite’s target vanishes silently; deleting a favorite asks for confirmation first.',
    );
    expect(allItems(sections)).toContain(
      'The Import dialog now asks how to import a pasted or imported file when it can be imported more than one way — a .docx as a file or a note, a .doc or .rtf as a note or a file, a .csv as a spreadsheet or a note — with today’s automatic conversion as the default. The copy-versus-Alius choice is unchanged.',
    );
    expect(allItems(sections)).toContain(
      '“Remove all tags” in the metadata dialog now also hides the file’s own tags, including tags that came with a captured webpage. The dialog hides them; it never edits the page text. Tags removed in 1.9.35 stay hidden only once re-removed in the dialog.',
    );
  });

  it("1.9.38 re-fixes the 1.9.37 retest findings and adds Templates screen, browse add, and Alt+Shift headers: six new items and eight fixes", () => {
    const sections = getReleaseNotesForVersion('1.9.38');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(14);
    expect(allItems(sections).join('\n')).toContain('The Windows keyboard hook from 1.9.37 is removed');
    expect(allItems(sections).join('\n')).toContain('Shift+Insert+C and Shift+Insert+R type');
    expect(allItems(sections).join('\n')).toContain('Existing .csv Grid sheets are not converted');
    expect(allItems(sections).join('\n')).toContain('Templates have their own screen (Ctrl+9)');
    expect(allItems(sections).join('\n')).toContain('Re-fix: “Remove all tags” is offered whenever any tags are showing');
    expect(allItems(sections)).not.toContain(
      'Favorites are here: mark any notebook, sub-section, note, file, template, link, spreadsheet, captured webpage, Grid sheet, or flashcard deck as a favorite, and open it from the Favorites tab (Ctrl+8) or the Favorites section in Contents. Alt+Ctrl+F favorites the selected item, Alt+0–Alt+9 open favorites whose shortcuts are assigned by picking a slot from a list in the Manage Favorites dialog, where changes are staged like Organize Library. A favorite carries a name plus an optional note; opening a template favorite creates a new note from it; a deleted favorite’s target vanishes silently; deleting a favorite asks for confirmation first.',
    );
  });

  it("1.9.39 re-ships the unpublished 1.9.38 batch plus the bookmark selection fix: six new items and nine fixes", () => {
    const sections = getReleaseNotesForVersion('1.9.39');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(15);
    expect(allItems(sections).join('\n')).toContain('The Windows keyboard hook from 1.9.37 is removed');
    expect(allItems(sections).join('\n')).toContain('Shift+Insert+C and Shift+Insert+R type');
    expect(allItems(sections).join('\n')).toContain('Existing .csv Grid sheets are not converted');
    expect(allItems(sections).join('\n')).toContain('Templates have their own screen (Ctrl+9)');
    expect(allItems(sections).join('\n')).toContain('Re-fix: “Remove all tags” is offered whenever any tags are showing');
    expect(allItems(sections).join('\n')).toContain(
      'Setting a second bookmark from the same reading position now reliably suggests that line again.',
    );
  });

  it("1.9.40 re-ships the unpublished 1.9.38/1.9.39 batch plus two save-reliability fixes: six new items and eleven fixes", () => {
    const sections = getReleaseNotesForVersion('1.9.40');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(17);
    expect(allItems(sections).join('\n')).toContain('The Windows keyboard hook from 1.9.37 is removed');
    expect(allItems(sections).join('\n')).toContain('Shift+Insert+C and Shift+Insert+R type');
    expect(allItems(sections).join('\n')).toContain('Existing .csv Grid sheets are not converted');
    expect(allItems(sections).join('\n')).toContain('Templates have their own screen (Ctrl+9)');
    expect(allItems(sections).join('\n')).toContain('Re-fix: “Remove all tags” is offered whenever any tags are showing');
    expect(allItems(sections).join('\n')).toContain(
      'Setting a second bookmark from the same reading position now reliably suggests that line again.',
    );
    expect(allItems(sections).join('\n')).toContain(
      'Saving a note no longer fails with “Could not save the note metadata”',
    );
    expect(allItems(sections).join('\n')).toContain('Choosing a transcription model now sticks.');
  });


  it("1.9.41 re-fixes the 1.9.40 retest findings and adds dropdowns, insert row/column, and Grid parity: four new items and four fixes", () => {
    const sections = getReleaseNotesForVersion('1.9.41');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(8);
    expect(allItems(sections).join('\n')).toContain('Spreadsheet cells can now have dropdown lists');
    expect(allItems(sections).join('\n')).toContain('visible only inside A11yNotebook');
    expect(allItems(sections).join('\n')).toContain('Insert row above and Insert column to the left');
    expect(allItems(sections).join('\n')).toContain('full spreadsheet keyboard parity');
    expect(allItems(sections).join('\n')).toContain('Ctrl+N in Favorites opens Add Favorites');
    expect(allItems(sections).join('\n')).toContain('Re-fix: spreadsheet header assignment');
    expect(allItems(sections).join('\n')).toContain('every import now has an editable File name textbox');
    expect(allItems(sections).join('\n')).toContain('announcements are now delayed');
    expect(allItems(sections).join('\n')).not.toContain('Templates have their own screen');
  });

  it("1.9.42 re-fixes the 1.9.41 retest findings and adds multiple tables, Default Value, native validation, Grid Ctrl+S, and Enter parity: six new items and five changes", () => {
    const sections = getReleaseNotesForVersion('1.9.42');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(11);
    expect(allItems(sections).join('\n')).toContain('more than one table');
    expect(allItems(sections).join('\n')).toContain('Row 5 is no longer a header row');
    expect(allItems(sections).join('\n')).toContain('Default Value');
    expect(allItems(sections).join('\n')).toContain('Leaving it blank uses “Select”');
    expect(allItems(sections).join('\n')).toContain('Backspace on a dropdown cell clears the chosen value and keeps the dropdown');
    expect(allItems(sections).join('\n')).toContain('Delete removes the dropdown itself');
    expect(allItems(sections).join('\n')).toContain('native data validation');
    expect(allItems(sections).join('\n')).toContain('hidden lists sheet');
    expect(allItems(sections).join('\n')).toContain('CSV has no native form');
    expect(allItems(sections).join('\n')).toContain('other programs show the cell blank until a value is chosen');
    expect(allItems(sections).join('\n')).toContain('Ctrl+S now saves in Cognitive Tools');
    expect(allItems(sections).join('\n')).toContain('Enter now moves to the first column of the next row consistently');
    expect(allItems(sections).join('\n')).toContain('copies its header assignments and dropdowns with it');
    expect(allItems(sections).join('\n')).toContain('Re-fix: column headers');
    expect(allItems(sections).join('\n')).toContain('native table header cells with column or row scope');
    expect(allItems(sections).join('\n')).toContain('speech is not claimed verified');
    expect(allItems(sections).join('\n')).toContain('polite, delayed announcement queued after focus returns to the cell');
    expect(allItems(sections).join('\n')).toContain('“Inserted row above” and “Inserted column to the left”');
    expect(allItems(sections).join('\n')).not.toContain('Spreadsheet cells can now have dropdown lists');
  });

  it('1.9.43 re-fixes column headers a third time with described headers, changed-only, and fixes Grid dropdown shift and the Ctrl+S already-saved race: two new items and three changes', () => {
    const sections = getReleaseNotesForVersion('1.9.43');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(5);
    expect(allItems(sections).join('\n')).toContain('Only the header that changed is described when you move');
    expect(allItems(sections).join('\n')).toContain('An empty header speaks its cell coordinates');
    expect(allItems(sections).join('\n')).toContain('Dropdowns in a Cognitive Tools Grid now move with their cells');
    expect(allItems(sections).join('\n')).toContain('Re-fix: column headers, third attempt');
    expect(allItems(sections).join('\n')).toContain('native header association did not reach NVDA speech');
    expect(allItems(sections).join('\n')).toContain('described-header mechanism that passed the 1.9.42 multiple-table retest');
    expect(allItems(sections).join('\n')).toContain('speech is not claimed verified');
    expect(allItems(sections).join('\n')).toContain('every row shifts right, including rows below the focused cell');
    expect(allItems(sections).join('\n')).toContain('no insert-logic change was needed');
    expect(allItems(sections).join('\n')).toContain('Re-fix: Grid Ctrl+S already-saved announcement');
    expect(allItems(sections).join('\n')).toContain('announces already saved with no second write');
    expect(allItems(sections).join('\n')).not.toContain('A sheet can now hold more than one table');
  });

  it('1.9.44 makes concise header speech the default with a standard setting, adds Delete row/column, and re-fixes Grid Ctrl+S from Notes and Files: three new items and two changes', () => {
    const sections = getReleaseNotesForVersion('1.9.44');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(5);
    expect(allItems(sections).join('\n')).toContain('concise header speech is now the default');
    expect(allItems(sections).join('\n')).toContain('"Cost, $1200, B2"');
    expect(allItems(sections).join('\n')).toContain('"Food, row 3"');
    expect(allItems(sections).join('\n')).toContain('"City, Bath, column 2"');
    expect(allItems(sections).join('\n')).toContain('"empty, B3"');
    expect(allItems(sections).join('\n')).toContain('speech is not claimed verified');
    expect(allItems(sections).join('\n')).toContain('Spreadsheet and grid header speech');
    expect(allItems(sections).join('\n')).toContain('browse-mode table navigation');
    expect(allItems(sections).join('\n')).toContain('Delete row and Delete column are now on the cell context menu');
    expect(allItems(sections).join('\n')).toContain('"Deleted column B."');
    expect(allItems(sections).join('\n')).toContain('The growth announcement is removed');
    expect(allItems(sections).join('\n')).toContain('Re-fix: Grid Ctrl+S from Notes and Files');
    expect(allItems(sections).join('\n')).toContain('already-saved wording is deterministic');
    expect(allItems(sections).join('\n')).not.toContain('Only the header that changed is described');
  });

  it('1.9.45 re-fixes Grid headers, blank rows, Grid Delete suffix, and Ctrl+S silence, and adds Last Updated and command-button strips: three new items and five changes', () => {
    const sections = getReleaseNotesForVersion('1.9.45');
    expect(sections.map((section) => section.heading)).toEqual(["What's new", 'What changed']);
    expect(allItems(sections)).toHaveLength(8);
    expect(allItems(sections).join('\n')).toContain('Last Updated column directly to the right of Date Created');
    expect(allItems(sections).join('\n')).toContain('MM/DD/YYYY');
    expect(allItems(sections).join('\n')).toContain('Show command/action buttons in the UI');
    expect(allItems(sections).join('\n')).toContain('column A as an automatic header column');
    expect(allItems(sections).join('\n')).toContain('resetting its headers restores the automatic column A');
    expect(allItems(sections).join('\n')).toContain('Re-fix: Grid headers in concise mode');
    expect(allItems(sections).join('\n')).toContain('"City, Bath, column 3"');
    expect(allItems(sections).join('\n')).toContain('"Delta, 4, row 4"');
    expect(allItems(sections).join('\n')).toContain('speech is not claimed verified');
    expect(allItems(sections).join('\n')).toContain('"Cost, empty, B4"');
    expect(allItems(sections).join('\n')).toContain('blank separator row with another table below it still has no headers');
    expect(allItems(sections).join('\n')).toContain('"Deleted column 1, which was a header column."');
    expect(allItems(sections).join('\n')).toContain('Re-fix: Ctrl+S silence in spreadsheets and Grids');
    expect(allItems(sections).join('\n')).toContain('"Cannot save: nothing is open to save."');
    expect(allItems(sections).join('\n')).toContain('Two races found by this release');
    expect(allItems(sections).join('\n')).not.toContain('concise header speech is now the default');
  });

  it('lists one entry per version, in ascending semver order', () => {
    const versions = RELEASE_NOTES_BY_VERSION.map((entry) => entry.version);
    expect(new Set(versions).size).toBe(versions.length);
    for (const version of versions) {
      expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    }
    const compareVersions = (a: string, b: string): number => {
      const partsA = a.split('.').map(Number);
      const partsB = b.split('.').map(Number);
      for (let index = 0; index < 3; index += 1) {
        if (partsA[index] !== partsB[index]) return partsA[index] - partsB[index];
      }
      return 0;
    };
    expect([...versions].sort(compareVersions)).toEqual(versions);
  });

  it('keeps every historical item in the aggregate, each exactly once', () => {
    const items = allItems(RELEASE_NOTES_SECTIONS);
    expect(items).toHaveLength(171);
    expect(new Set(items).size).toBe(items.length);
    expect(items[0]).toContain('Insert link now works');
    expect(items[items.length - 1]).toContain(
      'Two races found by this release',
    );
    for (const entry of RELEASE_NOTES_BY_VERSION) {
      for (const item of allItems(entry.sections)) {
        expect(items).toContain(item);
      }
    }
  });

  it('has no empty items and no banned "vault" wording', () => {
    for (const entry of RELEASE_NOTES_BY_VERSION) {
      for (const section of entry.sections) {
        expect(["What's new", 'What changed']).toContain(section.heading);
        for (const item of section.items) {
          expect(item.trim()).not.toBe('');
          expect(item.toLowerCase()).not.toContain('vault');
        }
      }
    }
  });
});
