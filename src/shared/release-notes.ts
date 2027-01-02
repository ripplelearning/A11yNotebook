/**
 * What's New notes, split by release version.
 *
 * The What's New dialog (Help menu) and the startup tutorial's last page
 * render ONLY the running version's entry, through
 * getReleaseNotesForVersion(__APP_VERSION__). Older entries are history:
 * they stay in this file so the full record is kept in one place, but the
 * dialog never shows them.
 *
 * Convention for each release — add ONE new entry at the end of
 * RELEASE_NOTES_BY_VERSION, with the new version number and ONLY that
 * release's items, alongside docs/releases/vX.md (the release workflow
 * publishes that file as the GitHub release body). Never add items to an
 * older entry, move an item between entries, or edit an older entry's
 * wording to describe a newer change: an entry must keep describing
 * exactly what its version shipped. A reworded item stays with the version
 * that introduced the feature (for example the PDF-bookmarks item below,
 * reworded in 1.9.22, stays in 1.9.21).
 *
 * One exception: a release that re-ships a previous release which never
 * reached one platform repeats that release's "What's new" items in its
 * own entry, because it is the first release to deliver those new features
 * to those users. 1.9.29 shipped Windows-only, so the 1.9.30 entry repeats
 * 1.9.29's three "What's new" items alongside 1.9.30's own change. The
 * 1.9.29 "What changed" fixes stay under 1.9.29 only. (The full history
 * aggregate below de-duplicates repeated items.)
 *
 * If a release ships with no user-visible changes, add an entry with empty
 * sections rather than reusing an older version's entry: the dialog then
 * correctly shows nothing new instead of showing another version's changes.
 */
export type ReleaseNotesSection = { heading: string; items: string[] };

export type ReleaseNotesEntry = { version: string; sections: ReleaseNotesSection[] };

export const RELEASE_NOTES_BY_VERSION: ReleaseNotesEntry[] = [
  {
    version: '1.9.18',
    sections: [
      {
        heading: "What's new",
        items: [
          'Insert link now works in the rich-text editor: an accessible dialog asks for the address and the link text, instead of a prompt that silently did nothing.',
          'Pictures can now be pasted or inserted into Markdown notes, keeping their description; the Insert image toolbar works there too.',
          'Nothing opens automatically after an import or a paste any more — pasted folders join Libraries without switching to them, and imported or pasted notes wait until you open them.',
          'Help now has Tutorial and What’s New entries, and the startup tutorial’s checkbox reads “Show the tutorial after each update”.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Alius Word documents open in the app again; downloading a filled PDF no longer fails on rich-text fields; ePub books open again; bookmark jumps work in Markdown notes.',
          'The “Install on Exit” update option is removed: it silently did nothing, so the downloaded state now offers Restart and install or Close.',
          'The paste dialog starts on the New note versus File attachment choice, and pasted pictures keep their alt text and captions.',
        ],
      },
    ],
  },
  {
    version: '1.9.19',
    sections: [
      {
        heading: 'What changed',
        items: [
          'Moving to the next section of an ePub book no longer shows the new chapter under the old section heading: stale reader reports about the section being left are now ignored.',
        ],
      },
    ],
  },
  {
    version: '1.9.20',
    sections: [
      {
        heading: 'What changed',
        items: [
          'Protected PDFs can now be imported as read-only managed documents, and pasting a picture into an open HTML note now inserts it inline with its description.',
          'Pasted or captured items no longer open on their own, and pasting works from the navigation-pane grid too.',
          'Saving a note by hand no longer triggers a spurious “Note changed on disk” message from the pending autosave.',
        ],
      },
    ],
  },
  {
    version: '1.9.21',
    sections: [
      {
        heading: "What's new",
        items: [
          'A new “OCR this file” button recognizes text on-device only, for open ePubs and PDFs, and only for pages or sections with no extractable text.',
          'PDFs can now be bookmarked at the page and the spot on it, under the same Bookmarks heading as notes, and a PDF view choice switches between Paginated view and Continuous view.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'ePub sections now show their real chapter titles instead of a long code, and a book opens on its first section with text instead of its cover.',
          'The title bar now names the open notebook in Notes and Files, Tasks, Cognitive Tools, Calendar, and Reminders views.',
          'Shift+F10 and the Applications key now open the same context menu in the Notes and Files grid, and “Saved PDF notes…” is a semantic heading with Note buttons in the PDF text that jump to each note.',
          'Search results now show reminder times in local time, and bookmark jumps move focus to the bookmarked location in Markdown notes.',
          'Ctrl+Alt+B sets a position bookmark, Ctrl+Alt+H sets a heading bookmark, and Ctrl+Alt+J jumps to the next bookmark, wrapping to the first — in notes and in PDFs.',
        ],
      },
    ],
  },
  {
    version: '1.9.22',
    sections: [
      {
        heading: "What's new",
        items: [
          'Pressing F1 now opens the full, searchable User Guide in the app, with an interactive table of contents and a Keyboard shortcuts section that is always current.',
          'Deleting a recurring appointment now offers “Delete this appointment only” alongside “Delete the whole series”. Deleting one occurrence removes it in the app only — it stays on Google, Outlook, or Apple calendars.',
          'The context menu on a link now offers “Create reminder”, opening the new reminder dialog with that link already linked to the reminder.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'OCR now runs in the installed app: the packaged security policy used to block the text-recognition worker, the WebAssembly it needs, and ePub pages, so OCR answered “OCR could not run” and ePub sections reported no text. The OCR dialog is also announced properly when it opens, with focus moving into it.',
          'Bookmark jumps in Markdown notes now land on the exact bookmarked line, and the Bookmarks list stays scoped to the open file even after switching to another view while the file is still open in a tab.',
          'The PDF view control is now a radio group — Paginated view or Continuous view, exactly one checked — and the Previous and Next Page buttons only appear in Paginated view.',
          'Activating any command from the command palette now dismisses the palette and moves focus into whatever the command opened; Escape fully dismisses it.',
        ],
      },
    ],
  },
  {
    version: '1.9.23',
    sections: [
      {
        heading: "What's new",
        items: [
          'Save any open note as a template with Ctrl+Shift+S: a dialog asks for the template name, prefilled with the note’s title, and whether to copy the note into the Templates folder or create the template and discard the original. If a template with that name already exists, it asks whether to replace it.',
          'Every library now has a Templates folder holding all templates, including the five built-in templates — Daily, Meeting, Project, Reading, Lecture — copied in as editable notes. Existing libraries get them the first time they are opened after this update, and a deleted built-in stays deleted.',
          'Templates can have fillable textboxes: write {{Name}} in a template and it renders as a textbox with that name as its accessible name, filled in from read-only mode. Saving bakes the values into the note text, and the filled note keeps a link to its template with a button for a fresh fillable copy.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'A note created from a template still opens in editing mode; switch to reading mode to fill it.',
          'Filling in a template itself never changes the template: saving offers a filled copy instead, and asks for the format, location, and name.',
          'Duplicate field names in a template stay independent and get numbered accessible names, like "Client Name 1" and "Client Name 2".',
          'A manual save can no longer be silently dropped while a disk check is running.',
          'The User Guide is rewritten in plain, friendly language for the average user, and restructured: first an Introduction to A11y Notebook, its features, capabilities, and common uses; then the user interface and how to navigate it using a keyboard; then the accessibility features and accessibility settings and how to access them. The Keyboard Shortcuts section no longer shows a visible HTML comment.',
          'All date fields now use MM/DD/YYYY: the Due Date and Reminder Date fields in the New Task dialog and the Date field in the Create Reminder dialog, including their labels and error messages. The User Guide Tasks section no longer gives dates as YYYY-MM-DD.',
          'The Link to box in the Create Reminder dialog now offers a Link option.',
          'In an ePub, activating a Jump to annotation button now moves your focus to the spot in the book where the annotation was inserted.',
          'When a file or note is open, the title bar now reads "[FileName] | [NotebookName] | [LibraryName] | A11y Notebook".',
          'In Continuous view, navigating by heading with a screen reader now moves through each heading and page of the PDF.',
          'Jumping to a bookmark in a Markdown note now moves programmatic focus and the virtual cursor to the exact bookmarked location, in reading mode and in editing mode — not to the heading before it — whether you jump with Ctrl+Alt+J or activate the bookmark from the Bookmarks list. Ctrl+Alt+J jumps to the next bookmark; it no longer sets one.',
          'From the Notes and Files grid, the context menu on a selected note, link, or file now offers Create Task, opening the New Task dialog with the selected item linked to the task.',
          'Pressing Escape in search now clears the search text and removes the search results from the display.',
        ],
      },
    ],
  },
  {
    version: '1.9.24',
    sections: [
      {
        heading: "What's new",
        items: [
          'Ctrl+N in Tasks, the New task button, the command palette, and Create Task in the Notes and Files grid all open the same New Task dialog now. The “Associate with” box lists notes, files, links, and notebooks — never templates.',
          'PDFs now open in Continuous view by default; pick Paginated view instead and that choice is remembered for the next PDF.',
          'Activating a PDF annotation now moves your focus to the exact spot in the PDF where the annotation was inserted, and selects the annotated text. The annotations list sits under an “Annotations” heading.',
          'Search is now a button that opens an accessible search dialog, with autocomplete suggestions, optional filters, and results. Escape closes it, and activating a result moves focus to the result’s location.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'The User Guide’s first three sections are now Introduction, then UI + keyboard navigation, then accessibility features and settings — and the UI section lists the view shortcuts Ctrl+4, Ctrl+5, Ctrl+7, and Ctrl+0.',
          'The Bookmarks list keeps its list semantics with the bullet markers hidden, so activating a bookmark from the list lands on the bookmark.',
          'Typing a date filter as MM/DD/YYYY no longer makes search fail with no results.',
          'In Continuous view, the page heading now follows the landed page after an annotation or bookmark jump.',
          'With two dialogs open at once, only the top dialog holds focus now, and closing it returns focus correctly.',
        ],
      },
    ],
  },
  {
    version: '1.9.26',
    sections: [
      {
        heading: "What's new",
        items: [
          'Capture a webpage as a Markdown Note, an HTML Note, or a Webpage File: the dialog offers all three formats, and a Webpage File shows Type "Webpage" in the grid and always opens read-only.',
          'Dictation is here: press Alt+Ctrl+D to start dictating into a note. If the microphone is blocked, an announced dialog explains how to allow it and offers Retry. While dictating, F9 mutes and unmutes the microphone; F8 now toggles the right pane.',
          'The reading view of a template now shows its built-in fields filled in as a preview: the template’s own title, its notebook, and today’s date, time, and weekday.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'The New Note From Template dialog now starts with focus in the Template picker, and the New Task dialog starts with focus in the "Associate with" box.',
          'A task associated with a note, file, or link now lives in Tasks and only links to the item — associating never changes the item. Existing checkbox tasks keep working.',
          'Activating a bookmark from the Bookmarks list now moves focus to the bookmark’s exact spot in the note.',
          'Task lines in a note exported to HTML are now real, enabled checkboxes you can check and uncheck in the browser.',
          'Capturing a webpage as an HTML Note or a Webpage File no longer drops the article text on pages with heavy scripts.',
          'Emailing a note now opens an editable draft in your mail app instead of a read-only message.',
          'A template stays in the "new note from template" picker even after its file was replaced by a cloud sync.',
          'Choosing a transcription model can no longer be silently undone by a settings save racing it.',
        ],
      },
    ],
  },
  {
    version: '1.9.27',
    sections: [
      {
        heading: 'What changed',
        items: [
          'Copying the built-in templates into a library’s Templates folder now retries a few times when a copy fails, one template at a time, so a slow start no longer leaves the folder empty — and a copying failure no longer leaves a stale error in the status line.',
        ],
      },
    ],
  },
  {
    version: '1.9.28',
    sections: [
      {
        heading: 'What changed',
        items: [
          'Reopening a note and immediately activating a bookmark from the Bookmarks list now lands on the bookmark: the saved reading position no longer restores while the bookmark button has focus and steals it away, so the activation fires as expected.',
        ],
      },
    ],
  },
  {
    version: '1.9.29',
    sections: [
      {
        heading: "What's new",
        items: [
          'Spreadsheets now behave like a grid: arrow keys move cell to cell, Home and End jump across a row, Page Up and Page Down move by screen, F2 edits, typing starts editing, Enter commits and moves down, Escape cancels, and Shift+arrows selects a range. Ctrl+Page Up and Ctrl+Page Down switch sheets, and the grid announces each cell’s row and column.',
          'Spreadsheet is now a choice when you create a new note: a blank spreadsheet with one empty sheet, in the notebook you have selected, opening straight into the spreadsheet view.',
          'Cut, copy, and paste now work for notes, files, links, and whole notebooks in the Notes and Files and Notebooks views — from the context menu or with Ctrl+X, Ctrl+C, and Ctrl+V. Cutting moves, copying duplicates under a new name, and protected items block a move.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'The reading position now follows where you actually read: moving focus or the selection records the heading you are on, and jumping to a bookmark records its heading — so closing and reopening a note lands on the new position instead of an old one.',
          'Activating a bookmark from the Bookmarks list now consistently moves focus to the bookmarked spot.',
          'The built-in templates now seed into a new library’s Templates folder: a library with no settings of its own no longer inherits another library’s “already seeded” flag.',
          'Only {{notebook}} fills itself in now: {{title}}, {{date}}, {{time}}, {{weekday}}, {{cursor}}, and every other field are fillable textboxes with accessible names, and a note created from a template opens with the cursor at the end.',
          'Captured webpages now keep their headings as real headings in Markdown notes, ask whether to download images (Yes saves them to a Web Assets folder in the notebook; No describes each image as [Image: alt text or file name] and downloads nothing), and no longer create a Capture folder.',
          'Dictation now transcribes in the installed app: the packaged security policy no longer blocks the transcription model download, a saved model choice that never downloaded re-opens the model chooser, and a failed transcription keeps the recording and offers Retry transcription or Discard recording.',
          'The Tasks view lists tasks again: one unreadable note in the library no longer blanks the whole task list, and the same fix covers the link index.',
          'The app’s own saves no longer raise a spurious “Note changed on disk” message while you are editing; task schedule and priority changes now wait while a note has unsaved edits.',
          'Exported task checkboxes are now labeled with their item text and shown without bullets.',
        ],
      },
    ],
  },
  {
    version: '1.9.30',
    sections: [
      {
        heading: "What's new",
        items: [
          // Repeated from 1.9.29: that release shipped Windows-only, so
          // 1.9.30 is the first release to deliver these new features to
          // Mac users. See the convention note at the top of this file.
          'Spreadsheets now behave like a grid: arrow keys move cell to cell, Home and End jump across a row, Page Up and Page Down move by screen, F2 edits, typing starts editing, Enter commits and moves down, Escape cancels, and Shift+arrows selects a range. Ctrl+Page Up and Ctrl+Page Down switch sheets, and the grid announces each cell’s row and column.',
          'Spreadsheet is now a choice when you create a new note: a blank spreadsheet with one empty sheet, in the notebook you have selected, opening straight into the spreadsheet view.',
          'Cut, copy, and paste now work for notes, files, links, and whole notebooks in the Notes and Files and Notebooks views — from the context menu or with Ctrl+X, Ctrl+C, and Ctrl+V. Cutting moves, copying duplicates under a new name, and protected items block a move.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'The Mac build ships again: 1.9.29 was Windows-only because its Mac release build failed on an end-to-end test that pressed the Quick Task shortcut, which has no Mac binding by design — the test now opens Quick Task from the command palette.',
        ],
      },
    ],
  },
  {
    version: '1.9.31',
    sections: [
      {
        heading: "What's new",
        items: [
          'Dictation asks which microphone to use when there is more than one, and announces download progress while a transcription model downloads.',
          'Cut, copy, and paste now work across libraries and drives: copy a note into another folder or drive, paste a notebook into another notebook to make it a sub-notebook, or move a notebook into a different library.',
          'Spreadsheet notes now use a generic .a11ysheet extension and the Type column shows "Spreadsheet". A new spreadsheet starts with 50 rows and 50 columns; Tab in the last column adds another column and Enter in the last row adds another row.',
          'The Notes and Files grid has a Date Created column, to the right of Type, in MM/DD/YYYY and sortable.',
          'Spreadsheet cells now announce value first, then position — "SC ID, A1".',
          'Undo (Ctrl+Z) works in spreadsheets again, and Ctrl+ArrowKey jumps to the previous or next block of text in a row or column.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Dictation transcribes in the installed app again. The packaged build’s security policy blocked the download of the transcription runtime itself, so dictation worked in development and never in the shipped build. A failed download now re-opens the model chooser instead of silently keeping a choice that never downloaded.',
          'Dialog-created tasks no longer create a Tasks notebook or folder. Tasks live in the Tasks view; the only tasks that also exist elsewhere are the ones you create in a Markdown note.',
          'Activating a bookmark from the Bookmarks list in a Markdown note now lands focus on the containing heading, so the screen reader stays in reading mode instead of switching to forms mode, while the selection still lands on the exact bookmarked line. A position bookmark jump lands on the exact bookmarked spot, not the heading before it.',
          'What’s New (Help menu and the tutorial’s last page) now shows only the current version’s changes, not every change since 1.9.17.',
          'Opening a spreadsheet note with Enter now moves keyboard focus to the beginning of the spreadsheet, like any other note type.',
        ],
      },
    ],
  },
  // 1.9.31's release build failed on two tutorial tests before anything
  // was published, so no 1.9.31 build ever reached users. 1.9.32 re-ships
  // the same user-visible changes (the 1.9.30 precedent) so What's New in
  // the version users install shows the real fixes.
  {
    version: '1.9.32',
    sections: [
      {
        heading: "What's new",
        items: [
          'Dictation asks which microphone to use when there is more than one, and announces download progress while a transcription model downloads.',
          'Cut, copy, and paste now work across libraries and drives: copy a note into another folder or drive, paste a notebook into another notebook to make it a sub-notebook, or move a notebook into a different library.',
          'Spreadsheet notes now use a generic .a11ysheet extension and the Type column shows "Spreadsheet". A new spreadsheet starts with 50 rows and 50 columns; Tab in the last column adds another column and Enter in the last row adds another row.',
          'The Notes and Files grid has a Date Created column, to the right of Type, in MM/DD/YYYY and sortable.',
          'Spreadsheet cells now announce value first, then position — "SC ID, A1".',
          'Undo (Ctrl+Z) works in spreadsheets again, and Ctrl+ArrowKey jumps to the previous or next block of text in a row or column.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Dictation transcribes in the installed app again. The packaged build’s security policy blocked the download of the transcription runtime itself, so dictation worked in development and never in the shipped build. A failed download now re-opens the model chooser instead of silently keeping a choice that never downloaded.',
          'Dialog-created tasks no longer create a Tasks notebook or folder. Tasks live in the Tasks view; the only tasks that also exist elsewhere are the ones you create in a Markdown note.',
          'Activating a bookmark from the Bookmarks list in a Markdown note now lands focus on the containing heading, so the screen reader stays in reading mode instead of switching to forms mode, while the selection still lands on the exact bookmarked line. A position bookmark jump lands on the exact bookmarked spot, not the heading before it.',
          'What’s New (Help menu and the tutorial’s last page) now shows only the current version’s changes, not every change since 1.9.17.',
          'Opening a spreadsheet note with Enter now moves keyboard focus to the beginning of the spreadsheet, like any other note type.',
        ],
      },
    ],
  },
  // 1.9.31's and 1.9.32's release builds both failed before anything was
  // published, so no 1.9.31 or 1.9.32 build ever reached users. 1.9.33
  // re-ships the same user-visible changes (the 1.9.30 precedent) so
  // What's New in the version users install shows the real fixes.
  {
    version: '1.9.33',
    sections: [
      {
        heading: "What's new",
        items: [
          'Dictation asks which microphone to use when there is more than one, and announces download progress while a transcription model downloads.',
          'Cut, copy, and paste now work across libraries and drives: copy a note into another folder or drive, paste a notebook into another notebook to make it a sub-notebook, or move a notebook into a different library.',
          'Spreadsheet notes now use a generic .a11ysheet extension and the Type column shows "Spreadsheet". A new spreadsheet starts with 50 rows and 50 columns; Tab in the last column adds another column and Enter in the last row adds another row.',
          'The Notes and Files grid has a Date Created column, to the right of Type, in MM/DD/YYYY and sortable.',
          'Spreadsheet cells now announce value first, then position — "SC ID, A1".',
          'Undo (Ctrl+Z) works in spreadsheets again, and Ctrl+ArrowKey jumps to the previous or next block of text in a row or column.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Dictation transcribes in the installed app again. The packaged build’s security policy blocked the download of the transcription runtime itself, so dictation worked in development and never in the shipped build. A failed download now re-opens the model chooser instead of silently keeping a choice that never downloaded.',
          'Dialog-created tasks no longer create a Tasks notebook or folder. Tasks live in the Tasks view; the only tasks that also exist elsewhere are the ones you create in a Markdown note.',
          'Activating a bookmark from the Bookmarks list in a Markdown note now lands focus on the containing heading, so the screen reader stays in reading mode instead of switching to forms mode, while the selection still lands on the exact bookmarked line. A position bookmark jump lands on the exact bookmarked spot, not the heading before it.',
          'What’s New (Help menu and the tutorial’s last page) now shows only the current version’s changes, not every change since 1.9.17.',
          'Opening a spreadsheet note with Enter now moves keyboard focus to the beginning of the spreadsheet, like any other note type.',
        ],
      },
    ],
  },
  // 1.9.34 fixes the 1.9.33 retest findings. Items that revisit 1.9.33
  // topics are worded as new work on those topics, not repeats: 1.9.33
  // re-shipped the 1.9.31/1.9.32 fixes verbatim after those tags burned,
  // which is why its "What Changed" section read as old changes — there
  // was no rendering defect in 1.9.33.
  {
    version: '1.9.34',
    sections: [
      {
        heading: "What's new",
        items: [
          'Dictation transcribes live now: words appear in ~10-second chunks while you dictate, instead of only after stopping. The larger model is now the default, and the language is pinned to English.',
          'Spreadsheet keys work like Excel and Google Sheets: Tab in the last column grows a column; Ctrl+Home and Ctrl+End jump to the start and end of the sheet; Delete or Backspace clears the focused cell or range; Ctrl+A selects the whole sheet; Enter in navigation mode moves to the first column of the next row; cut, copy, and paste work inside spreadsheets.',
          'Spreadsheet cells now announce exactly "[contents], C1" — the extra "C column 4" is gone. The first row and first column containing text become the header row and column, re-assignable from the context menu.',
          'Cut and copy now place the real file on the system clipboard: it pastes into File Explorer folders and Drive folders, attaches when pasted into an email message, and pasting from Explorer into the app works. Screen readers announce "Copied [item name]", "Cut [item name]", or "Pasted [item name]".',
          'A notebook pasted into another now appears as Type "Sub-section" in the root grid; arrowing never enters it on its own — Enter opens it, and Alt+LeftArrow closes it and returns focus to the sub-section.',
          'Cognitive Tools is now Ctrl+7, with Calendar on Ctrl+5 and Reminders on Ctrl+6.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'In spreadsheets, typing then an arrow key commits the edit and moves; with F2 editing, arrow keys move the caret and stay editing; Enter saves and moves down; Tab and Shift+Tab save and move across the row.',
          'Calendar announces when opened from its shortcut (Ctrl+5).',
          'Insert Attachment now works from reading mode, not just editing mode.',
          'The attached-PDF "Missing note" error for filenames with spaces or & is fixed; attaching an image asks for alt text; tags and metadata are editable for all file types.',
          'What’s New: the "What Changed" rendering is hardened to show only the current version’s changes.',
        ],
      },
    ],
  },
  // 1.9.35 fixes the 1.9.34 retest findings. Items that revisit 1.9.34
  // topics are worded as new work on those topics, not repeats. It also
  // announces two features merged earlier: bare-[ ] checklists (merged
  // Dec 1) and smart capitalization with auto-spell-check while typing
  // (merged Dec 3), neither of which was in an earlier release's notes.
  {
    version: '1.9.35',
    sections: [
      {
        heading: "What's new",
        items: [
          'Dictation transcribes the whole recording once on stop again, with the larger model, and the "dictation started"/"dictation stopped" and "microphone on"/"microphone off" announcements are back. The 1.9.34 live-chunk transcription dropped words, so it is reverted.',
          'Tab-grown spreadsheet columns now get Excel-style letters past Z (AA, AB, and so on), so the spoken coordinate never restarts at A1; Ctrl+A announces "Entire sheet selected"; the header row and column text is announced when you move into a cell; and header assignments now persist for each sheet across sessions.',
          'Pasting a note into a Google Drive folder in File Explorer works now, screen readers announce "Copied [item name]", "Cut [item name]", or "Pasted [item name]", and pasting files from Explorer into the app works again.',
          'Checklists are here: bare [ ] lines in a note become checkboxes you can check in reading mode, with the state saved — and they never become tasks.',
          'Smart capitalization and auto-spell-check while you type are on by default in Settings under "General editing and autosave": the first letter of a new sentence and a lone "i" are capitalized, and misspelled words and grammar issues are underlined while you type.',
          'NVDA header commands work in spreadsheets again: NVDA+Shift+C and NVDA+Shift+R no longer type into the cell. To type a capital first letter in a cell, press F2 first.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Sub-sections open with keyboard focus on the first row of the Notes and Files grid, not the bottom.',
          'Calendar announces itself after its focus move when opened from its shortcut (Ctrl+5).',
          'Tags and metadata can now be edited and removed (Ctrl+M), not just added.',
          'The higher pitch for a capitalized letter comes from the screen reader’s own capital setting — the app announces the capital but cannot force the pitch. In plain-text notes the underlines are visual-only and F7 reviews them; in rich text they are exposed to the screen reader.',
        ],
      },
    ],
  },
  // 1.9.36 fixes the 1.9.35 retest findings. All four items revisit
  // 1.9.35 fixes that did not change her retest result, and are worded
  // as re-fixes.
  {
    version: '1.9.36',
    sections: [
      {
        heading: "What's new",
        items: [
          'Pasting .docx and .txt files from File Explorer into the app works again. The 1.9.35 fix read only Chromium’s text/uri-list form of the clipboard; a real Explorer copy carries the file list in several formats at once, and the app now reads the raw FileNameW format too.',
          'Typing a capital letter directly (Shift+letter) works in spreadsheet cells again. Only a chord with the Insert/NVDA key held is treated as a screen-reader command; the 1.9.35 fix blocked every Shift+letter, which made capitals need F2 first.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Pressing Ctrl+5 now lands focus on the Calendar view’s own heading, so NVDA announces "Calendar" instead of the previous view’s name. The 1.9.35 fix re-timed the announcement, but the spoken name came from the focused element’s old label, not the live region.',
          'Removing tags now sticks. The Tags list and the metadata dialog now read from the same source, and tags that came with a captured webpage can be removed from the dialog; removed tags stay removed after relaunch. On the first launch of 1.9.36 the search cache is rebuilt, so tags removed in 1.9.35 that still show will disappear on that rebuild; author tags stay hidden only once re-removed in the dialog.',
        ],
      },
    ],
  },
  // 1.9.37 fixes the 1.9.36 retest findings and adds Favorites. All
  // four fixes revisit 1.9.36 fixes that did not change her retest
  // result, and are worded as re-fixes. Favorites is new.
  {
    version: '1.9.37',
    sections: [
      {
        heading: "What's new",
        items: [
          'Favorites are here: mark any notebook, sub-section, note, file, template, link, spreadsheet, captured webpage, Grid sheet, or flashcard deck as a favorite, and open it from the Favorites tab (Ctrl+8) or the Favorites section in Contents. Alt+Ctrl+F favorites the selected item, Alt+0–Alt+9 open favorites whose shortcuts are assigned by picking a slot from a list in the Manage Favorites dialog, where changes are staged like Organize Library. A favorite carries a name plus an optional note; opening a template favorite creates a new note from it; a deleted favorite’s target vanishes silently; deleting a favorite asks for confirmation first.',
          'The Import dialog now asks how to import a pasted or imported file when it can be imported more than one way — a .docx as a file or a note, a .doc or .rtf as a note or a file, a .csv as a spreadsheet or a note — with today’s automatic conversion as the default. The copy-versus-Alius choice is unchanged.',
          'NVDA’s Shift-Insert-C and Shift-Insert-R now assign the header row and column in spreadsheets again (Windows only). A low-level keyboard hook in the main process catches the chords before NVDA swallows the Insert key; plain Shift+letter still types capitals. Settings shows the hook’s live status, and it never records what is typed.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Pressing Ctrl+6, Ctrl+7, or Ctrl+0 now lands focus on the newly focused view’s own heading, so the screen reader announces Reminders, Cognitive Tools, or Contents instead of the previous view’s name. Ctrl+5 already did this for the Calendar in 1.9.36.',
          '“Remove all tags” in the metadata dialog now also hides the file’s own tags, including tags that came with a captured webpage. The dialog hides them; it never edits the page text. Tags removed in 1.9.35 stay hidden only once re-removed in the dialog.',
        ],
      },
    ],
  },
  // 1.9.38 re-fixes the 1.9.37 retest findings (import focus, docx
  // reading, tags remove-all, Favorites add/delete, view
  // announcements) and adds the Templates screen, the Add Favorite
  // browse dialog, Cognitive Tools save locations, and Alt+Shift
  // header shortcuts replacing the removed keyboard hook.
  {
    version: '1.9.38',
    sections: [
      {
        heading: "What's new",
        items: [
          'Alt+Shift+C makes the current row the header row and Alt+Shift+R makes the current column the header column, in spreadsheets and in Cognitive Tools Grid sheets alike, announcing “Row N is now the header row.” or “Column X is now the header column.” The shortcuts are fixed, work the same on Windows and Mac, and only work while the grid has focus and no cell edit is open; capital letters stay typable in all cells. The Windows keyboard hook from 1.9.37 is removed, so Shift+Insert+C and Shift+Insert+R type “C” and “R” again — use Alt+Shift+C and Alt+Shift+R instead.',
          'Templates have their own screen (Ctrl+9), also reachable from Contents (“Templates (n)”), the View menu, and the command palette (“Templates view”). Every template is listed, built-ins included, nested templates flat with their folder path spoken (“Name — Template — Templates/Work”); Enter on a template creates a new note from it, and “Edit template” on its context menu opens the template itself for editing. The Templates folder stays in the Notebooks grid and count too.',
          'Manage Favorites now has an “Add Favorite…” browse button, replacing “Add selected item”: check several items at once, grouped as Notebooks, Notes, Files, Links, Webpages, Templates, and Cognitive tools, with items that are already favorites shown checked, disabled, and marked “, already a favorite”. “Add selected to Favorites” stages them like the rest of Manage Favorites, announcing each with its shortcut and “Choose Apply to save.”; Apply announces “Favorites saved.”',
          'Creating a Cognitive Tools asset now asks where to save it: “Save in” offers the Library root, any notebook or sub-section, and the Templates folder, with the current notebook preselected, and creation announces, for example, Created Grid "Plan" in Recipes. Saved assets appear in the Notes and Files grid with the short type names Grid and Flashcards (Outline and Mind map likewise).',
          'New Grid sheets are Markdown grid files (.grid.md), and .csv is a spreadsheet everywhere. Existing .csv Grid sheets are not converted: they now open as spreadsheets, by extension, exactly like any other .csv file.',
          'Cognitive tools saved at the library root now appear in their own “Library root cognitive tools” grid in Notes and Files, with a one-time offer to move them into a notebook (“Move them to a notebook…”); choosing “Keep at the library root” is remembered for that library and the offer is not shown again there.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Re-fix: when a pasted or imported file can import more than one way, the Import dialog now opens with focus on the checked Import As option — not the File name textbox — and the option’s description is spoken with it; the Make a copy / Create an Alius descriptions are spoken too. Single-type files keep their previous opening focus.',
          'Re-fix: a .docx imported as a file opens and reads normally again, instead of saying “The document changed. Reopen it to continue reading.” If the document genuinely changes on disk while it is open, that message now comes with a “Reopen document” button, focused so it can be activated at once; reopening reloads the document and lands focus on its heading. Nothing reloads automatically.',
          'Re-fix: “Remove all tags” is offered whenever any tags are showing, including a captured webpage whose only tags are the author’s own, and removing all tags now sticks — it also hides hashtags in a note’s body without ever editing the note text. Announcements say, for example, “Removed all tags. Hidden 2 tags from the file.” The Tags list now shows the current notebook only, sub-sections included, instead of the whole library; hidden tags stay in the suggestions, and picking one brings it back.',
          'Re-fix: adding a favorite from Manage Favorites and from the command palette (“Add to Favorites” and “Manage Favorites”) works again, and adding announces the shortcut, for example “Added Plan to Favorites, shortcut Alt+1.” Shortcuts are now assigned automatically — the lowest free slot, Alt+1 through Alt+9 then Alt+0, reusing freed slots and never duplicating one — including a backfill for existing favorites that had no shortcut; a favorite deliberately set to “No shortcut” keeps having none, and when all ten slots are taken the announcement is just “Added Plan to Favorites.”',
          'Favorited items now read with a suffix in the Notes and Files and Notebooks grids — “Plan, favorite, Alt+1”, or “Plan, favorite” with no shortcut — while non-favorites display exactly as before. Re-fix: deleting a favorite in Manage Favorites now lands focus on the next favorite’s Remove button (the previous one’s at the end of the list, Apply when none remain), the removal stages for Apply, and Ctrl+number view shortcuts keep working afterward.',
          'Bullet and number markers in front of buttons and links are removed across the app; the lists themselves, and their announcements (“list, 5 items” and each item’s position), are kept. Text lists in notes and the User Guide keep their markers.',
          'Re-fix: Ctrl+1, Ctrl+2, Ctrl+3, and Ctrl+4 now announce the view they land on, with its context — “Libraries in [library]”, “Notebooks in [library]”, “Notes and Files in [notebook]”, “Tasks in [library]” — and focus lands in that view’s grid on the selected row, matching Ctrl+0, Ctrl+5, Ctrl+6, Ctrl+7, Ctrl+8, and Ctrl+9.',
          'The native View menu now includes Favorites view, which was missing, alongside Templates view.',
        ],
      },
    ],
  },
  // 1.9.38 was tagged but its release build failed before anything was
  // published — the generated keyboard-shortcuts document check caught
  // hand-added Alt+Shift lines the generator did not emit — so no
  // 1.9.38 build ever reached users. 1.9.39 re-ships the same
  // user-visible changes (the 1.9.33 precedent), plus the bookmark
  // naming-dialog selection fix below.
  {
    version: '1.9.39',
    sections: [
      {
        heading: "What's new",
        items: [
          'Alt+Shift+C makes the current row the header row and Alt+Shift+R makes the current column the header column, in spreadsheets and in Cognitive Tools Grid sheets alike, announcing “Row N is now the header row.” or “Column X is now the header column.” The shortcuts are fixed, work the same on Windows and Mac, and only work while the grid has focus and no cell edit is open; capital letters stay typable in all cells. The Windows keyboard hook from 1.9.37 is removed, so Shift+Insert+C and Shift+Insert+R type “C” and “R” again — use Alt+Shift+C and Alt+Shift+R instead.',
          'Templates have their own screen (Ctrl+9), also reachable from Contents (“Templates (n)”), the View menu, and the command palette (“Templates view”). Every template is listed, built-ins included, nested templates flat with their folder path spoken (“Name — Template — Templates/Work”); Enter on a template creates a new note from it, and “Edit template” on its context menu opens the template itself for editing. The Templates folder stays in the Notebooks grid and count too.',
          'Manage Favorites now has an “Add Favorite…” browse button, replacing “Add selected item”: check several items at once, grouped as Notebooks, Notes, Files, Links, Webpages, Templates, and Cognitive tools, with items that are already favorites shown checked, disabled, and marked “, already a favorite”. “Add selected to Favorites” stages them like the rest of Manage Favorites, announcing each with its shortcut and “Choose Apply to save.”; Apply announces “Favorites saved.”',
          'Creating a Cognitive Tools asset now asks where to save it: “Save in” offers the Library root, any notebook or sub-section, and the Templates folder, with the current notebook preselected, and creation announces, for example, Created Grid "Plan" in Recipes. Saved assets appear in the Notes and Files grid with the short type names Grid and Flashcards (Outline and Mind map likewise).',
          'New Grid sheets are Markdown grid files (.grid.md), and .csv is a spreadsheet everywhere. Existing .csv Grid sheets are not converted: they now open as spreadsheets, by extension, exactly like any other .csv file.',
          'Cognitive tools saved at the library root now appear in their own “Library root cognitive tools” grid in Notes and Files, with a one-time offer to move them into a notebook (“Move them to a notebook…”); choosing “Keep at the library root” is remembered for that library and the offer is not shown again there.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Re-fix: when a pasted or imported file can import more than one way, the Import dialog now opens with focus on the checked Import As option — not the File name textbox — and the option’s description is spoken with it; the Make a copy / Create an Alius descriptions are spoken too. Single-type files keep their previous opening focus.',
          'Re-fix: a .docx imported as a file opens and reads normally again, instead of saying “The document changed. Reopen it to continue reading.” If the document genuinely changes on disk while it is open, that message now comes with a “Reopen document” button, focused so it can be activated at once; reopening reloads the document and lands focus on its heading. Nothing reloads automatically.',
          'Re-fix: “Remove all tags” is offered whenever any tags are showing, including a captured webpage whose only tags are the author’s own, and removing all tags now sticks — it also hides hashtags in a note’s body without ever editing the note text. Announcements say, for example, “Removed all tags. Hidden 2 tags from the file.” The Tags list now shows the current notebook only, sub-sections included, instead of the whole library; hidden tags stay in the suggestions, and picking one brings it back.',
          'Re-fix: adding a favorite from Manage Favorites and from the command palette (“Add to Favorites” and “Manage Favorites”) works again, and adding announces the shortcut, for example “Added Plan to Favorites, shortcut Alt+1.” Shortcuts are now assigned automatically — the lowest free slot, Alt+1 through Alt+9 then Alt+0, reusing freed slots and never duplicating one — including a backfill for existing favorites that had no shortcut; a favorite deliberately set to “No shortcut” keeps having none, and when all ten slots are taken the announcement is just “Added Plan to Favorites.”',
          'Favorited items now read with a suffix in the Notes and Files and Notebooks grids — “Plan, favorite, Alt+1”, or “Plan, favorite” with no shortcut — while non-favorites display exactly as before. Re-fix: deleting a favorite in Manage Favorites now lands focus on the next favorite’s Remove button (the previous one’s at the end of the list, Apply when none remain), the removal stages for Apply, and Ctrl+number view shortcuts keep working afterward.',
          'Bullet and number markers in front of buttons and links are removed across the app; the lists themselves, and their announcements (“list, 5 items” and each item’s position), are kept. Text lists in notes and the User Guide keep their markers.',
          'Re-fix: Ctrl+1, Ctrl+2, Ctrl+3, and Ctrl+4 now announce the view they land on, with its context — “Libraries in [library]”, “Notebooks in [library]”, “Notes and Files in [notebook]”, “Tasks in [library]” — and focus lands in that view’s grid on the selected row, matching Ctrl+0, Ctrl+5, Ctrl+6, Ctrl+7, Ctrl+8, and Ctrl+9.',
          'The native View menu now includes Favorites view, which was missing, alongside Templates view.',
          'Setting a second bookmark from the same reading position now reliably suggests that line again. Closing the bookmark naming dialog could intermittently lose the reader’s place, so the second set suggested the first heading and would have stored the top of the note.',
        ],
      },
    ],
  },
  // 1.9.38's and 1.9.39's release builds both failed before anything
  // was published, so no 1.9.38 or 1.9.39 build ever reached users.
  // 1.9.40 re-ships the same user-visible changes (the 1.9.33
  // precedent), plus the two save-reliability fixes at the end of
  // "What changed": Windows rename-lock retry on note saves, and
  // chained settings saves so a background save cannot wipe the
  // transcription model choice.
  {
    version: '1.9.40',
    sections: [
      {
        heading: "What's new",
        items: [
          'Alt+Shift+C makes the current row the header row and Alt+Shift+R makes the current column the header column, in spreadsheets and in Cognitive Tools Grid sheets alike, announcing “Row N is now the header row.” or “Column X is now the header column.” The shortcuts are fixed, work the same on Windows and Mac, and only work while the grid has focus and no cell edit is open; capital letters stay typable in all cells. The Windows keyboard hook from 1.9.37 is removed, so Shift+Insert+C and Shift+Insert+R type “C” and “R” again — use Alt+Shift+C and Alt+Shift+R instead.',
          'Templates have their own screen (Ctrl+9), also reachable from Contents (“Templates (n)”), the View menu, and the command palette (“Templates view”). Every template is listed, built-ins included, nested templates flat with their folder path spoken (“Name — Template — Templates/Work”); Enter on a template creates a new note from it, and “Edit template” on its context menu opens the template itself for editing. The Templates folder stays in the Notebooks grid and count too.',
          'Manage Favorites now has an “Add Favorite…” browse button, replacing “Add selected item”: check several items at once, grouped as Notebooks, Notes, Files, Links, Webpages, Templates, and Cognitive tools, with items that are already favorites shown checked, disabled, and marked “, already a favorite”. “Add selected to Favorites” stages them like the rest of Manage Favorites, announcing each with its shortcut and “Choose Apply to save.”; Apply announces “Favorites saved.”',
          'Creating a Cognitive Tools asset now asks where to save it: “Save in” offers the Library root, any notebook or sub-section, and the Templates folder, with the current notebook preselected, and creation announces, for example, Created Grid "Plan" in Recipes. Saved assets appear in the Notes and Files grid with the short type names Grid and Flashcards (Outline and Mind map likewise).',
          'New Grid sheets are Markdown grid files (.grid.md), and .csv is a spreadsheet everywhere. Existing .csv Grid sheets are not converted: they now open as spreadsheets, by extension, exactly like any other .csv file.',
          'Cognitive tools saved at the library root now appear in their own “Library root cognitive tools” grid in Notes and Files, with a one-time offer to move them into a notebook (“Move them to a notebook…”); choosing “Keep at the library root” is remembered for that library and the offer is not shown again there.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Re-fix: when a pasted or imported file can import more than one way, the Import dialog now opens with focus on the checked Import As option — not the File name textbox — and the option’s description is spoken with it; the Make a copy / Create an Alius descriptions are spoken too. Single-type files keep their previous opening focus.',
          'Re-fix: a .docx imported as a file opens and reads normally again, instead of saying “The document changed. Reopen it to continue reading.” If the document genuinely changes on disk while it is open, that message now comes with a “Reopen document” button, focused so it can be activated at once; reopening reloads the document and lands focus on its heading. Nothing reloads automatically.',
          'Re-fix: “Remove all tags” is offered whenever any tags are showing, including a captured webpage whose only tags are the author’s own, and removing all tags now sticks — it also hides hashtags in a note’s body without ever editing the note text. Announcements say, for example, “Removed all tags. Hidden 2 tags from the file.” The Tags list now shows the current notebook only, sub-sections included, instead of the whole library; hidden tags stay in the suggestions, and picking one brings it back.',
          'Re-fix: adding a favorite from Manage Favorites and from the command palette (“Add to Favorites” and “Manage Favorites”) works again, and adding announces the shortcut, for example “Added Plan to Favorites, shortcut Alt+1.” Shortcuts are now assigned automatically — the lowest free slot, Alt+1 through Alt+9 then Alt+0, reusing freed slots and never duplicating one — including a backfill for existing favorites that had no shortcut; a favorite deliberately set to “No shortcut” keeps having none, and when all ten slots are taken the announcement is just “Added Plan to Favorites.”',
          'Favorited items now read with a suffix in the Notes and Files and Notebooks grids — “Plan, favorite, Alt+1”, or “Plan, favorite” with no shortcut — while non-favorites display exactly as before. Re-fix: deleting a favorite in Manage Favorites now lands focus on the next favorite’s Remove button (the previous one’s at the end of the list, Apply when none remain), the removal stages for Apply, and Ctrl+number view shortcuts keep working afterward.',
          'Bullet and number markers in front of buttons and links are removed across the app; the lists themselves, and their announcements (“list, 5 items” and each item’s position), are kept. Text lists in notes and the User Guide keep their markers.',
          'Re-fix: Ctrl+1, Ctrl+2, Ctrl+3, and Ctrl+4 now announce the view they land on, with its context — “Libraries in [library]”, “Notebooks in [library]”, “Notes and Files in [notebook]”, “Tasks in [library]” — and focus lands in that view’s grid on the selected row, matching Ctrl+0, Ctrl+5, Ctrl+6, Ctrl+7, Ctrl+8, and Ctrl+9.',
          'The native View menu now includes Favorites view, which was missing, alongside Templates view.',
          'Setting a second bookmark from the same reading position now reliably suggests that line again. Closing the bookmark naming dialog could intermittently lose the reader’s place, so the second set suggested the first heading and would have stored the top of the note.',
          'Saving a note no longer fails with “Could not save the note metadata” when Windows briefly locks the note file — for example while a sync client, an indexer, or an antivirus scan has it open. Note saves, autosave and metadata saves included, now retry briefly instead of giving up at once; a file that stays locked still reports the failure.',
          'Choosing a transcription model now sticks. A background settings save could wipe the choice, so Alt+Ctrl+D asked you to choose a model again; settings saves are now chained so a later save can no longer overwrite the model choice.',
        ],
      },
    ],
  },
  {
    version: '1.9.41',
    sections: [
      {
        heading: "What's new",
        items: [
          'Spreadsheet cells can now have dropdown lists: Create dropdown, Edit dropdown, and Remove dropdown are on the cell context menu, with a dialog for the options. Alt+Down Arrow opens the list, typing filters it by prefix, and the value must be chosen from the list. Copying a cell duplicates its dropdown, cutting moves it, and Delete clears the value while keeping the dropdown; a cell with a dropdown announces that it has one. The lists survive saving and reopening .xlsx, .ods, .csv, .xls, and .a11ysheet files. Limitation, plainly: dropdown lists live in A11yNotebook’s own sidecar data and are visible only inside A11yNotebook — other spreadsheet programs show the chosen value, not the list, because no native .xlsx or .ods validation is written.',
          'Insert row above and Insert column to the left are now on the context menu in spreadsheets and in Cognitive Tools Grid sheets alike. Header assignments and dropdowns shift with the inserted row or column, and the insertion can be undone.',
          'Cognitive Tools Grid sheets now have full spreadsheet keyboard parity: type in any cell (capital letters included), Enter moves down, F2 or typing edits, Delete and Backspace clear, Tab and Shift+Tab move between cells, copy and paste work, and changes can be undone. Alt+Shift+C and Alt+Shift+R assign the header row and column with an audible confirmation, the context menu can set and reset headers and insert rows and columns, pressing Space first in a header cell sorts by that column or row (Space while editing types a space), and focus moves into the grid when it opens.',
          'Favorites now have a short context menu — Open, Remove Favorite, and Manage Favorites — and removing a favorite there takes effect immediately, with an announcement and focus landing on a sensible item. Ctrl+N in Favorites opens Add Favorites showing only items that are not already favorites; additions save immediately and are announced with their shortcuts.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Re-fix: spreadsheet header assignment. Alt+Shift+C assigns the header row and Alt+Shift+R assigns the header column, and the confirmation is now assertive and delayed so it is heard instead of being spoken over. Column headers are recognizable again — the visual letter and number cells no longer masquerade as headers — assigning a header beyond the data announces that honestly, and capital letters stay typable with Shift+letter.',
          'Re-fix: every import now has an editable File name textbox, not only pasted files; earlier wording implying otherwise was wrong. When a file can import only one way, focus starts in the File name textbox; when it can import more than one way, focus starts on the Import As choice. An invalid name is announced with focus returned to the textbox, and clearing the name keeps the usual name.',
          'Re-fix: “Added tag” and “Removed tag” announcements are now delayed so they are no longer spoken over by focus announcements.',
          'Re-fix: Ctrl+1, Ctrl+2, Ctrl+3, and Ctrl+4 view focus now lands reliably even when the view’s rows arrive late, as could happen in Tasks.',
        ],
      },
    ],
  },
  {
    version: '1.9.42',
    sections: [
      {
        heading: "What's new",
        items: [
          'A sheet can now hold more than one table: assigning a header row or column below or beyond a blank separator row or column adds it and keeps the existing headers, so each table keeps its own headers. Empty interior rows and columns can be assigned as headers. Pressing Alt+Shift+C or Alt+Shift+R again on a header row or column removes that header, with an announcement such as “Row 5 is no longer a header row. Row 1 is the header row.” The context menu names the toggle, and Reset returns all tables to automatic headers.',
          'Spreadsheet dropdowns now have a Default Value: it is the first field in the Create/Edit dropdown dialog and receives focus first, and it is shown and spoken for the cell while no option has been chosen, for example “Status, B2, has dropdown”. Leaving it blank uses “Select”. Backspace on a dropdown cell clears the chosen value and keeps the dropdown, showing the Default Value again; Delete removes the dropdown itself as well as its value. Both work over a selected range and can be undone.',
          'Dropdown lists are now written into .xlsx and .a11ysheet files as native data validation, so they also work in Excel and Google Sheets — every list, including long lists and options containing commas or quotes, which are stored on a hidden lists sheet in the file. .ods files carry native validation for LibreOffice. Limits, plainly: CSV has no native form, so CSV lists remain inside A11yNotebook only; .xls lists stay in A11yNotebook until the file is saved as .xlsx; Excel does not read the .ods in-list validation and Google Sheets’ .ods import of it is uncertain; and the Default Value label has no native equivalent, so other programs show the cell blank until a value is chosen, while the label is kept in A11yNotebook’s sidecar data and restored on reopen here. A dropdown removed or edited in Excel or Google Sheets stays removed or edited when the file is reopened here.',
          'Ctrl+S now saves in Cognitive Tools, including Grid sheets: an open cell edit is committed first, and saving announces the result — including an explicit message when the grid is already saved or cannot be saved yet, instead of silence.',
          'Enter now moves to the first column of the next row consistently, whether you are navigating or finishing an edit, in both spreadsheets and Cognitive Tools Grid sheets. Enter in the last row adds a row and lands in its first cell. Shift+Enter still adds a line inside a Grid cell, and in a spreadsheet still commits and moves up.',
          'Copying a spreadsheet or Grid file inside the library now copies its header assignments and dropdowns with it, including every file under a copied folder. Copying in from outside the library does not carry that sidecar data, because it lives with the source library.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Re-fix: column headers. In 1.9.41 row headers were spoken while navigating but column headers were not, in spreadsheets or Cognitive Tools Grid sheets. Header cells are now native table header cells with column or row scope, the markup screen readers use to associate a cell with its headers. On a sheet with more than one table, each cell instead names exactly its own table’s headers, so headers from another table are not spoken and nothing is spoken twice. This still needs screen-reader retest of this shipped build; speech is not claimed verified.',
          'Re-fix: confirmations that were not heard. Header assignment and removal, Insert row above / Insert column to the left, and dropdown created, updated, and removed confirmations were often not spoken in 1.9.41. They now use a polite, delayed announcement queued after focus returns to the cell, so the confirmation follows the cell readout instead of racing it. The chosen dropdown value announcement is unchanged.',
          'Re-fix: Insert row above and Insert column to the left. Focus now stays with the cell you invoked the command from, which shifts down or right, instead of landing in the new empty row or column, and the announcements are simply “Inserted row above” and “Inserted column to the left”, in spreadsheets and Grid sheets alike. Undo and redo land on the right cell, and inserting above Grid row 1 keeps the old headers as a header row.',
          'Re-fix: saving a spreadsheet with Ctrl+S while a cell edit is open now commits the edit first and saves the committed sheet, instead of possibly saving before the edit landed. Creating, editing, or removing a dropdown also marks the workbook changed, so Ctrl+S writes the file.',
          'Sorting a Cognitive Tools Grid is now gated to the single-table shape: while row 1 is not the only header row, or there are multiple header columns, Space-sort and the Sort buttons announce that sorting is unavailable because it could move another table, instead of scrambling both tables. Resetting Grid headers no longer wipes dropdowns shared with the spreadsheet view.',
        ],
      },
    ],
  },
  {
    version: '1.9.43',
    sections: [
      {
        heading: "What's new",
        items: [
          'Only the header that changed is described when you move: moving across describes the new column header, moving down describes the new row header, and moving diagonally describes both. First focus, opening a sheet or Grid, clicking a cell, Ctrl+Home, Ctrl+End, and returning from a menu or dialog describe both headers. An empty header speaks its cell coordinates instead of going silent, for example “Column B” or “Row 2”.',
          'Dropdowns in a Cognitive Tools Grid now move with their cells: inserting or deleting a row or column shifts the dropdown definitions stored with the Grid the same way the cell values shift, matching spreadsheets, instead of leaving a dropdown behind on the cell that moved into its old position.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Re-fix: column headers, third attempt. In 1.9.40, 1.9.41, and 1.9.42, native header association did not reach NVDA speech: row headers were spoken while navigating in row 2 and below, but column headers still were not, in spreadsheets or Cognitive Tools Grid sheets. Every cell now describes its computed headers through the described-header mechanism that passed the 1.9.42 multiple-table retest, on single-table and multiple-table sheets and Grids alike, with the native association withheld so nothing is spoken twice. This still needs screen-reader retest of this shipped build; speech is not claimed verified.',
          'Grid Insert column to the left: regression tests now pin that every row shifts right, including rows below the focused cell, with exact undo and redo, and that the shifted shape is what gets saved. The tests proved the cell data already shifted in every row, so no insert-logic change was needed; Grid dropdowns now shift with insert and delete as well.',
          'Re-fix: Grid Ctrl+S already-saved announcement. Pressing Ctrl+S again in the tail of a Grid save, after the file was written but while the post-save refresh was still finishing, could announce that it was busy or write again and announce “saved” instead of “already saved”. That Ctrl+S now announces already saved with no second write, while a Ctrl+S during a save with unsaved changes still announces that it is busy.',
        ],
      },
    ],
  },
  // 1.9.44 re-fixes the 1.9.43 retest findings: headers were spoken
  // but too verbosely, in the wrong order, sometimes stale. Concise
  // header speech (her exact formats) is the default with a setting
  // back to standard table semantics; Delete row/column joins the
  // context menu; Grid Ctrl+S from Notes and Files is re-fixed.
  {
    version: '1.9.44',
    sections: [
      {
        heading: "What's new",
        items: [
          'Re-fix: concise header speech is now the default in spreadsheets and Cognitive Tools Grid sheets. Only the header that changed is spoken, and it is spoken first: moving across a spreadsheet row says, for example, "Cost, $1200, B2", then "Note, X, C2"; Enter to the first column of the next row says "Food, row 3"; moving across a Grid says "City, Bath, column 2" and moving down says "Delta, 4, row 4". An empty header adds no header fragment — "1200, B2" — a blank separator cell says "empty, B3", and a dropdown cell adds "has dropdown. Press Alt+Down Arrow to choose a value." after the position. The "row header" and "column header" labels and the previous cell’s header are gone from these readouts. This still needs screen-reader retest of this shipped build; speech is not claimed verified.',
          'Settings can switch header speech back: "Spreadsheet and grid header speech" offers Concise and Standard table headers, and Standard reproduces the 1.9.43 behavior. The tradeoff, plainly: in Concise mode cells are plain grid cells, so browse-mode table navigation and screen-reader header commands lose their header markup; Standard table headers keeps that markup, with the longer speech that comes with it.',
          'Delete row and Delete column are now on the cell context menu in both spreadsheets and Cognitive Tools Grid sheets, directly after Insert row above and Insert column to the left. Deleting shifts header assignments and dropdowns with their content, lands focus on the cell below or to the right (above or to the left at the edge), and confirms, for example, "Deleted row 3.", "Deleted column B." in a spreadsheet, or "Deleted column 2." in a Grid. Undo restores the delete in one step.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'The growth announcement is removed: Enter in the last row or Tab in the last column no longer announces "Row N added." or "Column added" over the landing cell’s readout, in either header speech mode. The landing readout states the new position; the Add row and Add column button confirmations remain.',
          'Re-fix: Grid Ctrl+S from Notes and Files. A Grid opened from Notes and Files spoke nothing on Ctrl+S — and did not save — because saving was routed by the selected view instead of by what is open. Ctrl+S now saves the open Grid from any view, commits an open cell edit first, and announces saved, already saved, or cannot save yet instead of silence. The already-saved wording is deterministic: a Ctrl+S in the tail of a save announces already saved as the last word, with no second write.',
        ],
      },
    ],
  },
  // 1.9.45 re-fixes the 1.9.44 retest findings: Grid headers not
  // spoken in concise mode, blank-row cells losing their column
  // headers, Grid Delete missing its header suffix, and Ctrl+S
  // silence on both surfaces; plus the Last Updated column and the
  // command-buttons setting reaching the Grid/spreadsheet strips.
  {
    version: '1.9.45',
    sections: [
      {
        heading: "What's new",
        items: [
          'Notes and Files has a Last Updated column directly to the right of Date Created. It shows when each item was last changed, as MM/DD/YYYY, and sorts the same way as Date Created: activate the header to sort by it. A sub-section’s Last Updated date is the folder’s own: it changes when items are added, removed, or renamed inside it, not when an item inside it is edited. An Alius record shows its original file’s last-updated date, or the record’s own date when the original cannot be found.',
          'The "Show command/action buttons in the UI" setting now controls the Cognitive Tools Grid and spreadsheet button strips too. Unchecked, the Grid editor’s Add row, Delete selected row, Add column, Delete selected column, and Save grid buttons and the spreadsheet’s Save, Add row, Add column, Delete row, and Delete column buttons are hidden; checked, they are shown. The same actions stay on the cell context menu and the keyboard either way, including Ctrl+S to save. The setting is off by default, including for older settings files.',
          'A Cognitive Tools Grid now gets column A as an automatic header column, matching spreadsheets: row 1 and column A are headers with no assignment needed. Alt+Shift+R on column A removes the automatic header column, and pressing it on another column makes that column a header column instead; an explicit removal is remembered for that Grid and stays until headers are reset. If a Grid from an earlier version still speaks no row headers, its saved header assignment may say explicitly that there is no header column — resetting its headers restores the automatic column A.',
        ],
      },
      {
        heading: 'What changed',
        items: [
          'Re-fix: Grid headers in concise mode. In the 1.9.44 retest, Grid column and row headers were not spoken at all. Two causes: a Grid had no automatic header column, so moving down had no row header to speak, and Grid cells only received their concise label when they took focus, instead of carrying a static label beforehand the way spreadsheet cells do. Column A is now the automatic header column and every Grid data cell carries its static concise label before focus, so moving across says, for example, "City, Bath, column 3" and moving down says "Delta, 4, row 4". This still needs screen-reader retest of this shipped build; speech is not claimed verified.',
          'Re-fix: blank rows below spreadsheet and Grid data. In the 1.9.44 retest, moving across the blank row below the data spoke "empty" with a stuck coordinate and no column headers. A trailing blank row now keeps its column headers and each cell speaks its own coordinate: "Cost, empty, B4", then "Note, empty, C4". A blank separator row with another table below it still has no headers, so a separator cell still says "empty, B4" with its own coordinate.',
          'Re-fix: Grid Delete now says when the deleted line was a header. Deleting column A confirms "Deleted column 1, which was a header column.", and deleting an assigned header row below row 1 adds ", which was a header row". Deleting a non-header line carries no suffix, and Grid row 1, the structural columns row, still cannot be deleted.',
          'Re-fix: Ctrl+S silence in spreadsheets and Grids. In the 1.9.44 retest, Ctrl+S spoke no "saved" or "already saved" on either surface. Three menus could swallow the keystroke before it reached the save command — the spreadsheet cell menu, the app context menu, and the spreadsheet dropdown list — and one save path fell through in silence when there was nothing to save. All three menus now let Ctrl+S through, a Ctrl+S with nothing open announces "Cannot save: nothing is open to save.", and the save-confirmation live region now sits inside the main tab panel, matching the placement of the delete confirmations that were heard. A second Ctrl+S after saving announces that the file is already saved instead of staying silent.',
          'Two races found by this release’s own testing are fixed: a Grid could render and take focus while its recovery-draft check still held it read-only, so Enter in the last row silently failed to grow a row on a slow machine — the editor now renders only once that check resolves; and a pending navigation announcement held back by the paste dialog could overwrite the paste confirmation — status writes now update the announcer immediately, with a delivery check as a backstop.',
        ],
      },
    ],
  },
];

/**
 * The sections for one released version, in file order. Returns an empty
 * list when the version has no entry, so the dialog shows no stale notes
 * instead of another version's changes.
 */
export function getReleaseNotesForVersion(version: string): ReleaseNotesSection[] {
  return RELEASE_NOTES_BY_VERSION.find((entry) => entry.version === version)?.sections ?? [];
}

/**
 * Every entry across all versions, merged by heading in version order.
 * An item repeated in a later entry (see the re-ship convention above) is
 * kept only at its first appearance, so the history holds each change once.
 * Kept for history and for any consumer that needs the full record; the
 * What's New dialog and the tutorial must use getReleaseNotesForVersion
 * instead, so they never show older versions' changes.
 */
export const RELEASE_NOTES_SECTIONS: ReleaseNotesSection[] = (() => {
  const merged = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const entry of RELEASE_NOTES_BY_VERSION) {
    for (const section of entry.sections) {
      const items = merged.get(section.heading) ?? [];
      for (const item of section.items) {
        if (!seen.has(item)) {
          seen.add(item);
          items.push(item);
        }
      }
      merged.set(section.heading, items);
    }
  }
  return [...merged.entries()].map(([heading, items]) => ({ heading, items }));
})();
