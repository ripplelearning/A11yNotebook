import type { AppMode, FocusRegion, FocusTarget } from './types';

export type CommandId =
  | 'navigate-back'
  | 'navigate-forward'
  | 'show-contents'
  | 'show-libraries'
  | 'show-notebooks'
  | 'show-notes-files'
  | 'organize-library'
  | 'open-vault'
  | 'new-contextual'
  | 'new-notebook'
  | 'new-library'
  | 'backup-library'
  | 'new-note'
  | 'import-file'
  | 'open-selected-external'
  | 'new-task'
  | 'quick-task'
  | 'add-link'
  | 'edit-link'
  | 'alius-locate'
  | 'dictate'
  | 'toggle-dictation-microphone'
  | 'record-audio-note'
  | 'new-asset'
  | 'context-open-with'
  | 'context-open-with-default'
  | 'save-current-note'
  | 'edit-undo'
  | 'edit-redo'
  | 'show-tasks'
  | 'toggle-bookmark'
  | 'bookmark-heading-at-cursor'
  | 'bookmark-position-at-cursor'
  | 'bookmark-jump-next'
  | 'spreadsheet-next-sheet'
  | 'spreadsheet-previous-sheet'
  | 'toggle-focus-mode'
  | 'edit-note-metadata'
  | 'close-current-tab'
  | 'toggle-read-only-mode'
  | 'enable-reading-mode'
  | 'find-in-document'
  | 'find-next'
  | 'find-previous'
  | 'toggle-right-pane'
  | 'focus-search'
  | 'command-search'
  | 'refresh-links'
  | 'repair-broken-links'
  | 'show-keyboard-shortcuts'
  | 'show-user-guide'
  | 'check-for-updates'
  | 'show-about'
  | 'show-feedback'
  | 'show-tutorial'
  | 'show-whats-new'
  | 'show-settings'
  | 'check-spelling-grammar'
  | 'open-thesaurus'
  | 'new-from-template'
  | 'save-as-template'
  | 'annotate-selection'
  | 'annotate-pdf-selection'
  | 'annotate-current-semantic-element'
  | 'show-reminders'
  | 'create-reminder'
  | 'show-calendar'
  | 'show-assets'
  | 'show-favorites'
  | 'show-templates'
  | 'context-edit-template'
  | 'add-to-favorites'
  | 'manage-favorites'
  | 'context-favorite'
  | 'context-remove-favorite'
  | 'format-bold'
  | 'format-italic'
  | 'format-heading1'
  | 'format-heading2'
  | 'format-heading3'
  | 'format-heading4'
  | 'format-heading5'
  | 'format-heading6'
  | 'format-bullet'
  | 'format-numbered'
  | 'format-checkbox'
  | 'format-quote'
  | 'format-code'
  | 'insert-link'
  | 'insert-table'
  | 'insert-math'
  | 'insert-checklist'
  | 'insert-attachment'
  | 'open-citation-generator'
  | 'open-bibliography'
  | 'context-open'
  | 'context-rename'
  | 'context-move'
  | 'context-delete'
  | 'context-delete-library'
  | 'context-reveal'
  | 'context-bookmark'
  | 'context-new-note'
  | 'context-protect'
  | 'context-properties'
  | 'context-email-item'
  | 'context-close-tab'
  | 'context-close-other-tabs'
  | 'context-pin-tab'
  | 'context-cut'
  | 'context-copy'
  | 'context-paste'
  | 'library-cut'
  | 'library-copy'
  | 'library-paste'
  | 'context-open-external'
  | 'context-copy-link'
  | 'context-toggle-task'
  | 'context-set-due-date'
  | 'context-set-priority'
  | 'context-open-source'
  | 'context-link-task-note'
  | 'context-link-task-file'
  | 'context-link-task-notebook'
  | 'context-encrypt-note'
  | 'export-current-note'
  | 'capture-webpage'
  | 'import-file'
  | 'reveal-selected'
  | 'open-selected-external'
  | 'encrypt-current-note'
  | 'convert-current-note'
  | 'convert-note-to-outline';

export type MenuContext =
  | 'general'
  | 'tree-note'
  | 'tree-folder'
  | 'tab'
  | 'editor-selection'
  | 'reader-link'
  | 'task-row'
  | 'search-result'
  | 'link'
  | 'annotation'
  | 'reminder'
  | 'attachment'
  | 'document-preview'
  | 'pdf-selection'
  | 'library'
  | 'favorite'
  | 'pdf-semantic';

export type CommandActionContext = {
  mode: AppMode;
  rightPaneOpen: boolean;
  setMode: (value: AppMode) => void;
  setRightPaneOpen: (value: boolean) => void;
  setCommandPaletteOpen: (value: boolean) => void;
  setSelectedTab: (value: string) => void;
  saveNote: () => void;
  showTasks: () => void;
  /** Mute or unmute the microphone during an active dictation session. */
  toggleDictationMicrophone?: () => void;
  toggleBookmark: () => void;
  bookmarkHeadingAtCursor: () => void;
  bookmarkPositionAtCursor: () => void;
  /** Jump to the next bookmark after the cursor in the open note or PDF. */
  jumpToNextBookmark: () => void;
  /** Switch sheets in the open spreadsheet; false when none is open. */
  nextSpreadsheetSheet?: () => boolean;
  previousSpreadsheetSheet?: () => boolean;
  /** Move keyboard focus to a region or control of the shell. */
  focusTarget: (target: FocusTarget) => void;
  checkForUpdates: () => void;
  showKeyboardShortcuts: () => void;
  showUserGuide: () => void;
  showAbout: () => void;
  showFeedback: () => void;
  showTutorial: () => void;
  showWhatsNew: () => void;
  startFind: () => void;
  repeatFind: (direction: 'next' | 'prev') => string | undefined;
  navigateBack?: () => void;
  navigateForward?: () => void;
  showContents?: () => void;
  showLibraries?: () => void;
  showNotebooks?: () => void;
  showNotesFiles?: () => void;
  showAssets?: () => void;
  showSettings?: () => void;
  openVault?: () => void;
  newNotebook?: () => void;
  newContextual?: () => void;
  newLibrary?: () => void;
  newNote?: () => void;
  newTask?: () => void;
  newAsset?: () => void;
  exportCurrentNote?: () => void;
};

export type CommandDefinition = {
  id: CommandId;
  label: string;
  aliases?: readonly string[];
  description: string;
  shortcut?: string;
  /**
   * macOS-only default: when defined, it replaces `shortcut` on macOS.
   * An empty string means unassigned on macOS (the user can still assign
   * a binding in Settings). When undefined, `shortcut` applies everywhere.
   * Defaults are resolved at read time, never persisted, so a Mac-only
   * empty default can never disable the binding on another platform.
   */
  macShortcut?: string;
  shortcutAliases?: readonly string[];
  contexts?: readonly MenuContext[];
  requiresSelection?: boolean;
  /**
   * Context-menu only: the handler needs the menu's target item, so
   * the command palette must not list it. Listing these made palette
   * entries that closed the palette and did nothing ("Command not
   * recognized"), shadowing the working general command — the
   * 1.9.37 palette Favorites failure.
   */
  contextOnly?: boolean;
};

export type KeyboardShortcutDefinition = {
  commandId: CommandId;
  label: string;
  shortcut: string;
};

export const COMMANDS: CommandDefinition[] = [
  {
    id: 'new-contextual',
    label: 'New in current view',
    description: 'Create an item in the current view.',
    shortcut: 'Ctrl+N',
    contexts: ['general'],
  },
  { id: 'new-library', label: 'New library', description: 'Create a new local library.', contexts: ['general'] },
  {
    id: 'backup-library',
    label: 'Back up library',
    description: 'Copy the whole library, including its metadata, to a new folder you choose.',
    shortcut: 'Ctrl+Shift+B',
    contexts: ['general'],
  },
  { id: 'new-note', label: 'New note', description: 'Create a note in the selected notebook.', contexts: ['general'] },
  {
    id: 'open-selected-external',
    label: 'Open in external app',
    description: 'Open the selected library file in its default application.',
    shortcut: 'Ctrl+Shift+O',
    contexts: ['general'],
  },
  {
    id: 'quick-task',
    label: 'Quick Task',
    description: 'Open a Quick Task dialog to add a task to the current library and notebook.',
    shortcut: 'Ctrl+Q',
    macShortcut: '',
    contexts: ['general'],
  },
  {
    id: 'add-link',
    label: 'Add link',
    description: 'Add a link to a web page as an item in the current notebook; opening it shows the page in the default browser.',
    shortcut: 'Ctrl+Alt+L',
    contexts: ['general'],
  },
  {
    id: 'dictate',
    label: 'Dictate',
    description: 'Start or stop dictation; transcribed text is inserted at the cursor.',
    shortcut: 'Ctrl+Alt+D',
    contexts: ['general'],
  },
  {
    id: 'toggle-dictation-microphone',
    label: 'Mute or unmute microphone while dictating',
    description:
      'Turn the microphone off or on while dictation is active. Does nothing when dictation is not active.',
    shortcut: 'F9',
    contexts: ['general'],
  },
  {
    id: 'record-audio-note',
    label: 'Record audio note',
    description: 'Record an audio note into the current notebook; it can be played back and transcribed.',
    contexts: ['general'],
  },
  {
    id: 'new-asset',
    label: 'New cognitive tool',
    description: 'Choose a cognitive tool type and create it.',
    contexts: ['general'],
  },
  {
    id: 'show-contents',
    label: 'Contents view',
    description: 'Show the contents overview.',
    shortcut: 'Ctrl+0',
    contexts: ['general'],
  },
  {
    id: 'show-libraries',
    label: 'Libraries',
    description: 'Show and manage libraries.',
    shortcut: 'Ctrl+1',
    contexts: ['general'],
  },
  {
    id: 'show-notebooks',
    label: 'Notebooks',
    description: 'Show and manage notebooks in the current library.',
    shortcut: 'Ctrl+2',
    contexts: ['general'],
  },
  {
    id: 'show-notes-files',
    label: 'Notes & Files',
    description: 'Show and manage notes and files.',
    shortcut: 'Ctrl+3',
    contexts: ['general'],
  },
  {
    id: 'organize-library',
    label: 'Organize library',
    description: 'Open the Organize Library dialog to arrange notebooks, notes, and files.',
    shortcut: 'Ctrl+Shift+V',
    contexts: ['general'],
  },
  {
    id: 'navigate-back',
    label: 'Back in history',
    description: 'Go back to the previous view in browsing history.',
    shortcut: 'Alt+ArrowLeft',
    contexts: ['general'],
  },
  {
    id: 'navigate-forward',
    label: 'Forward in history',
    description: 'Go forward to the next view in browsing history.',
    shortcut: 'Alt+ArrowRight',
    contexts: ['general'],
  },
  {
    id: 'context-open', contextOnly: true,
    label: 'Open selected item',
    description: 'Open the focused item.',
    contexts: ['tree-note', 'search-result', 'annotation', 'reminder', 'reader-link', 'document-preview', 'link', 'favorite'],
  },
  {
    id: 'edit-link',
    label: 'Edit link',
    description: 'Change the selected link title or web address.',
    contexts: ['link'],
  },
  {
    id: 'alius-locate', contextOnly: true,
    label: 'Locate the file',
    description: 'Choose the original file again for a broken Alius.',
    // No contexts: a plain link must never see this. App.tsx injects it
    // into the menu for broken Alius records only.
    contexts: [],
  },
  {
    // Registry order is menu order: Import file sits right after Open so
    // note menus keep Open first, as they did when the managed-copy
    // command held this slot.
    id: 'import-file',
    label: 'Import file',
    description:
      'Import a file into the library. Without a selected library file it opens a file picker for a file from outside the library; on a selected library file it imports a managed copy of that file. The original file is kept.',
    shortcut: 'Ctrl+Shift+I',
    contexts: ['general', 'tree-note', 'attachment', 'document-preview', 'search-result'],
  },
  {
    id: 'context-open-with', contextOnly: true,
    label: 'Open With…',
    description: 'Choose an external application for this file.',
    contexts: ['tree-note', 'attachment'],
  },
  {
    id: 'context-open-with-default', contextOnly: true,
    label: 'Choose default application…',
    description: 'Choose the Windows default application for this file type.',
    contexts: ['tree-note', 'attachment'],
  },
  {
    id: 'context-rename', contextOnly: true,
    label: 'Rename selected item',
    description: 'Rename the selected library item.',
    contexts: ['tree-note', 'tree-folder', 'link'],
  },
  {
    id: 'context-move', contextOnly: true,
    label: 'Move selected item',
    description: 'Move the selected library item.',
    contexts: ['tree-note', 'tree-folder', 'link'],
  },
  {
    id: 'context-delete', contextOnly: true,
    label: 'Delete selected item',
    description: 'Delete the selected library item.',
    contexts: ['tree-note', 'tree-folder', 'attachment', 'annotation', 'reminder', 'link'],
  },
  {
    id: 'context-delete-library', contextOnly: true,
    label: 'Delete library',
    description: 'Delete the selected library and everything inside it.',
    contexts: ['library'],
  },
  {
    id: 'context-reveal',
    label: 'Reveal this item in Explorer',
    description: 'Reveal the selected library item.',
    contexts: ['tree-note', 'tree-folder', 'attachment', 'tab', 'link'],
  },
  {
    id: 'context-bookmark', contextOnly: true,
    label: 'Bookmark selected note',
    description: 'Toggle a bookmark for the selected note.',
    contexts: ['tree-note'],
  },
  {
    id: 'context-favorite', contextOnly: true,
    label: 'Add selected item to Favorites',
    description: 'Add the selected item to Favorites.',
    contexts: ['tree-note', 'tree-folder', 'attachment', 'link', 'search-result'],
  },
  {
    // Favorites view only: the short menu there is Open, Remove
    // Favorite, Manage Favorites. Removal is immediate, with no
    // confirmation; the item itself is never deleted.
    id: 'context-remove-favorite', contextOnly: true,
    label: 'Remove Favorite',
    description: 'Remove this item from Favorites. The item itself is kept.',
    contexts: ['favorite'],
  },
  {
    id: 'context-new-note', contextOnly: true,
    label: 'New note in this notebook',
    description: 'Create a note in this notebook.',
    contexts: ['tree-folder'],
  },
  {
    id: 'context-protect', contextOnly: true,
    label: 'Protect selected item',
    description: 'Prevent renaming, moving, deleting, or editing this item until it is unprotected.',
    contexts: ['tree-note', 'tree-folder', 'attachment', 'link'],
  },
  {
    id: 'context-properties', contextOnly: true,
    label: 'Properties',
    description: 'Show details and counts for the selected item.',
    contexts: ['tree-note', 'tree-folder', 'attachment', 'link'],
  },
  {
    id: 'context-email-item', contextOnly: true,
    label: 'Send to email',
    description: 'Open a new email in the default mail app with this file attached.',
    contexts: ['tree-note', 'attachment', 'link'],
  },
  { id: 'context-close-tab', contextOnly: true, label: 'Close tab', description: 'Close this tab.', contexts: ['tab'] },
  {
    id: 'context-close-other-tabs', contextOnly: true,
    label: 'Close other tabs',
    description: 'Close all other unpinned tabs.',
    contexts: ['tab'],
  },
  {
    id: 'context-pin-tab', contextOnly: true,
    label: 'Pin tab',
    description: 'Keep this tab open when closing other tabs.',
    contexts: ['tab'],
  },
  {
    id: 'context-cut', contextOnly: true,
    label: 'Cut',
    description: 'Cut the selected text.',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'context-copy', contextOnly: true,
    label: 'Copy',
    description: 'Copy the selected text.',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  { id: 'context-paste', contextOnly: true, label: 'Paste', description: 'Paste text into the editor.', contexts: ['editor-selection'] },
  {
    // Library entry clipboard for the Notes and Files and Notebooks
    // grids, mirroring the Organize Library dialog's model: cutting and
    // pasting moves an item, copying and pasting duplicates it. These
    // carry no registry shortcut on purpose: the grid handles Ctrl+X,
    // Ctrl+C, and Ctrl+V where it has focus, exactly like the dialog's
    // tree, so the global handler never steals those keys from text
    // editing, the calendar, or a spreadsheet. The menu shows the keys
    // (App.tsx adds them for display), and the shortcuts document lists
    // them under the Details grid navigation keys.
    id: 'library-cut',
    label: 'Cut selected item',
    description: 'Cut the selected note, file, link, or notebook so pasting it elsewhere moves it.',
    contexts: ['tree-note', 'tree-folder', 'attachment', 'link'],
  },
  {
    id: 'library-copy',
    label: 'Copy selected item',
    description: 'Copy the selected note, file, link, or notebook so pasting it elsewhere duplicates it.',
    contexts: ['tree-note', 'tree-folder', 'attachment', 'link'],
  },
  {
    id: 'library-paste',
    label: 'Paste item',
    description: 'Paste the cut or copied item here.',
    contexts: ['tree-note', 'tree-folder', 'attachment', 'link'],
  },
  {
    id: 'context-open-external', contextOnly: true,
    label: 'Open external link',
    description: 'Open the link in the default application.',
    contexts: ['reader-link', 'attachment', 'document-preview'],
  },
  { id: 'context-copy-link', contextOnly: true, label: 'Copy link', description: 'Copy the link address.', contexts: ['reader-link'] },
  {
    id: 'context-toggle-task', contextOnly: true,
    label: 'Toggle task',
    description: 'Change the task completion state.',
    contexts: ['task-row'],
  },
  {
    id: 'context-set-due-date', contextOnly: true,
    label: 'Set due date',
    description: 'Set a due date, due time, and optional reminder for this task.',
    contexts: ['task-row'],
  },
  {
    id: 'context-set-priority', contextOnly: true,
    label: 'Set priority',
    description: 'Set this task priority, and manage the priority options.',
    contexts: ['task-row'],
  },
  {
    id: 'context-open-source', contextOnly: true,
    label: 'Open source note',
    description: 'Open the note containing this task.',
    contexts: ['task-row'],
  },
  {
    id: 'context-link-task-note', contextOnly: true,
    label: 'Link to note',
    description: 'Link this task to a note.',
    contexts: ['task-row'],
  },
  {
    id: 'context-link-task-file', contextOnly: true,
    label: 'Link to file',
    description: 'Link this task to a file.',
    contexts: ['task-row'],
  },
  {
    id: 'context-link-task-notebook', contextOnly: true,
    label: 'Link to Notebook',
    description: 'Link this task to a notebook.',
    contexts: ['task-row'],
  },
  {
    id: 'context-encrypt-note', contextOnly: true,
    label: 'Encrypt this note',
    description: 'Protect this note with a separate password.',
    contexts: ['tree-note', 'editor-selection'],
  },
  {
    id: 'export-current-note',
    label: 'Export note…',
    description: 'Export a note as standalone HTML or Markdown. From a note menu it exports that note; otherwise it exports the current note.',
    shortcut: 'Ctrl+Shift+X',
    contexts: ['general', 'tree-note', 'tab'],
  },
  { id: 'capture-webpage', label: 'Capture webpage…', description: 'Save a webpage into the current library.', shortcut: 'Ctrl+Shift+W' },
  { id: 'reveal-selected', label: 'Reveal selected item in Explorer', description: 'Reveal the selected item.', shortcut: 'Ctrl+Shift+E' },
  {
    id: 'encrypt-current-note',
    label: 'Encrypt current note…',
    description: 'Protect the active note with a password.',
    shortcut: 'Ctrl+Shift+Y',
  },
  {
    id: 'convert-current-note',
    label: 'Convert current note to another format…',
    description: 'Create a Markdown or HTML copy of the active note.',
    shortcut: 'Ctrl+Shift+F',
  },
  {
    id: 'convert-note-to-outline',
    label: 'Convert current note to outline…',
    description: 'Create an outline asset from the active Markdown note, keeping its heading structure.',
    shortcut: 'Ctrl+Shift+G',
  },
  {
    id: 'insert-attachment',
    label: 'Insert image or attachment',
    description: 'Attach a library file to the open note, in reading or edit mode.',
    shortcut: 'Ctrl+Shift+M',
  },
  {
    id: 'open-citation-generator',
    label: 'Citation generator…',
    description: 'Create a bibliography entry for a source, by hand or from its DOI, ISBN, or web address.',
    shortcut: 'Ctrl+Shift+C',
    contexts: ['general'],
  },
  {
    id: 'open-bibliography',
    label: 'Bibliography…',
    description: 'View, edit, and insert citations from this notebook’s bibliography.',
    shortcut: 'Ctrl+Shift+J',
    contexts: ['general'],
  },
  {
    id: 'show-settings',
    label: 'Settings',
    description: 'Customize autosave, appearance, and keyboard shortcuts.',
    shortcut: 'Ctrl+Alt+S',
  },
  {
    id: 'check-spelling-grammar',
    label: 'Spelling and Grammar Check',
    description: 'Check the current note for spelling and grammar issues.',
    shortcut: 'F7',
  },
  {
    id: 'open-thesaurus',
    label: 'Thesaurus',
    description: 'Look up synonyms for the selected word.',
    shortcut: 'Shift+F7',
  },
  {
    id: 'new-from-template',
    label: 'New note from template',
    description: 'Choose a built-in or library template.',
    shortcut: 'Ctrl+Shift+N',
  },
  {
    id: 'save-as-template',
    label: 'Save note as template…',
    description: 'Save the open note as a template in the Templates folder.',
    shortcut: 'Ctrl+Shift+S',
  },
  {
    id: 'annotate-selection',
    label: 'Annotate selection',
    description: 'Highlight selected reading text with a label and comment.',
    shortcut: 'Ctrl+Shift+A',
  },
  {
    id: 'annotate-pdf-selection',
    label: 'Annotate PDF selection',
    description: 'Add a note to selected PDF text.',
    shortcut: 'Ctrl+Alt+A',
    contexts: ['pdf-selection', 'pdf-semantic'],
    requiresSelection: true,
  },
  {
    id: 'annotate-current-semantic-element',
    label: 'Annotate this paragraph/heading/cell',
    description: 'Add a note to the focused semantic element in PDF accessible text.',
    shortcut: 'Ctrl+Alt+P',
    contexts: ['pdf-semantic'],
  },
  {
    id: 'show-reminders',
    label: 'Open Reminders',
    description: 'Show reminders and the grouped agenda.',
    shortcut: 'Ctrl+6',
    shortcutAliases: ['Ctrl+Shift+R'],
  },
  {
    // Beside Create reminder: in a grid context menu these are the two
    // "make something from this item" actions, and keeping them together
    // at the end leaves Open selected item first, so Enter on a freshly
    // opened menu still opens the item instead of starting a task.
    id: 'new-task',
    label: 'New task',
    description: 'Add a persisted task to an associated note.',
    contexts: ['general', 'tree-note', 'attachment', 'link'],
  },
  {
    id: 'create-reminder',
    label: 'Create reminder',
    description: 'Open the Create reminder dialog.',
    contexts: ['general', 'tree-note', 'attachment', 'link'],
  },
  {
    id: 'show-calendar',
    label: 'Calendar',
    description: 'View and manage appointments in the agenda and month grid.',
    shortcut: 'Ctrl+5',
  },
  {
    id: 'show-assets',
    label: 'Cognitive tools',
    aliases: ['Cognitive Assets'],
    description: 'Edit outlines, mind maps, tables, and review flashcards.',
    shortcut: 'Ctrl+7',
    contexts: ['general'],
  },
  {
    id: 'show-favorites',
    label: 'Favorites view',
    description: 'Show the Favorites list.',
    shortcut: 'Ctrl+8',
    contexts: ['general'],
  },
  {
    id: 'show-templates',
    label: 'Templates view',
    description: 'Show the Templates list. Activating a template creates a new note from it.',
    shortcut: 'Ctrl+9',
    contexts: ['general'],
  },
  {
    // No contexts: this only appears on a template's context menu in
    // the Templates view, where App.tsx injects it (like the Alius
    // actions), so other notes never see it.
    id: 'context-edit-template',
    label: 'Edit template',
    description: 'Open this template itself for editing, instead of creating a note from it.',
    contexts: [],
  },
  {
    id: 'format-bold',
    label: 'Bold',
    description: 'Format the editor selection as bold.',
    shortcut: 'Ctrl+B',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-italic',
    label: 'Italic',
    description: 'Format the editor selection as italic.',
    shortcut: 'Ctrl+I',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-heading1',
    label: 'Heading 1',
    description: 'Format selected lines as level-one headings.',
    shortcut: 'Ctrl+Alt+1',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-heading2',
    label: 'Heading 2',
    description: 'Format selected lines as level-two headings.',
    shortcut: 'Ctrl+Alt+2',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-heading3',
    label: 'Heading 3',
    description: 'Format selected lines as level-three headings.',
    shortcut: 'Ctrl+Alt+3',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-heading4',
    label: 'Heading 4',
    description: 'Format selected lines as level-four headings.',
    shortcut: 'Ctrl+Alt+4',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-heading5',
    label: 'Heading 5',
    description: 'Format selected lines as level-five headings.',
    shortcut: 'Ctrl+Alt+5',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-heading6',
    label: 'Heading 6',
    description: 'Format selected lines as level-six headings.',
    shortcut: 'Ctrl+Alt+6',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-bullet',
    label: 'Bulleted list',
    description: 'Format selected lines as a bullet list.',
    shortcut: 'Ctrl+Alt+8',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-numbered',
    label: 'Numbered list',
    description: 'Format selected lines as a numbered list.',
    shortcut: 'Ctrl+Alt+7',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-checkbox',
    label: 'Checkbox list',
    description: 'Format selected lines as checkbox tasks.',
    shortcut: 'Ctrl+Alt+9',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-quote',
    label: 'Quote',
    description: 'Format selected lines as a quote.',
    shortcut: 'Ctrl+Alt+Q',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'format-code',
    label: 'Code block',
    description: 'Wrap selected text in a fenced code block.',
    shortcut: 'Ctrl+Alt+C',
    contexts: ['editor-selection'],
    requiresSelection: true,
  },
  {
    id: 'insert-link',
    label: 'Insert link',
    description: 'Insert a web or wiki link with a labelled dialog.',
    shortcut: 'Ctrl+Shift+L',
    shortcutAliases: ['Ctrl+K'],
    contexts: ['editor-selection'],
  },
  {
    id: 'insert-table',
    label: 'Insert table',
    description: 'Choose Markdown table rows and columns.',
    shortcut: 'Ctrl+Alt+T',
    contexts: ['editor-selection'],
  },
  {
    id: 'insert-math',
    label: 'Insert math',
    description: 'Show the Mathematics toolbar to type ASCII math and insert it as MathML.',
    shortcut: 'Alt+=',
    contexts: ['editor-selection'],
  },
  {
    id: 'insert-checklist',
    label: 'Insert checklist',
    description: 'Insert a checklist that stays out of the Tasks view.',
    contexts: ['editor-selection'],
  },
  {
    id: 'open-vault',
    label: 'Open library',
    aliases: ['Open library'],
    description: 'Select and open a library from local storage.',
    shortcut: 'Ctrl+O',
    contexts: ['general'],
  },
  {
    id: 'new-notebook',
    label: 'New notebook',
    description: 'Create a new notebook entry within the current library.',
    contexts: ['general', 'tree-folder'],
  },
  {
    id: 'save-current-note',
    label: 'Save note',
    description: 'Save changes to the active Markdown note, spreadsheet, or cognitive tool.',
    shortcut: 'Ctrl+S',
  },
  {
    id: 'edit-undo',
    label: 'Undo edit (recorded history)',
    description:
      'Undo the last edit in the active note from the recorded edit history. This is the guaranteed fallback when the editor’s native undo stack is unavailable (for example after tool edits); the Edit menu keeps the native Undo, and Ctrl+Z stays a reserved native editing key.',
  },
  {
    id: 'edit-redo',
    label: 'Redo edit (recorded history)',
    description:
      'Redo the last undone edit in the active note from the recorded edit history, when the editor’s native redo is unavailable.',
  },
  {
    id: 'show-tasks',
    label: 'Tasks',
    description: 'Show and manage note-associated tasks.',
    shortcut: 'Ctrl+4',
    contexts: ['general'],
  },
  {
    id: 'toggle-bookmark',
    label: 'Toggle note bookmark',
    description: 'Add or remove a bookmark for the active note.',
    shortcut: 'Ctrl+D',
  },
  {
    id: 'add-to-favorites',
    label: 'Add to Favorites',
    description: 'Add the selected item to Favorites.',
    shortcut: 'Ctrl+Alt+F',
    contexts: ['general'],
  },
  {
    id: 'manage-favorites',
    label: 'Manage Favorites',
    description: 'Rename, reorder, assign shortcuts to, or remove favorites.',
    contexts: ['general', 'favorite'],
  },
  {
    id: 'bookmark-heading-at-cursor',
    label: 'Bookmark heading at cursor',
    description:
      'Save the heading at or before the cursor as a bookmark. Heading bookmarks are for notes: in a PDF, press Ctrl+Alt+B to bookmark the current page and spot instead. Press Ctrl+Alt+J to jump to the next bookmark.',
    shortcut: 'Ctrl+Alt+H',
  },
  {
    id: 'bookmark-position-at-cursor',
    label: 'Bookmark position at cursor',
    description:
      'Save the exact cursor position as a bookmark, not just its heading. In a PDF, save the current page and spot instead. Press Ctrl+Alt+J to jump to the next bookmark.',
    shortcut: 'Ctrl+Alt+B',
  },
  {
    id: 'bookmark-jump-next',
    label: 'Jump to next bookmark',
    description:
      'Jump to the next bookmark after the cursor in the open note or PDF, wrapping to the first bookmark when past the last. In a PDF, jumps to the next bookmarked page and spot.',
    shortcut: 'Ctrl+Alt+J',
  },
  {
    id: 'spreadsheet-next-sheet',
    label: 'Next spreadsheet sheet',
    description: 'Switch to the next sheet in the open spreadsheet, wrapping to the first sheet.',
    shortcut: 'Ctrl+PageDown',
    contexts: ['general'],
  },
  {
    id: 'spreadsheet-previous-sheet',
    label: 'Previous spreadsheet sheet',
    description: 'Switch to the previous sheet in the open spreadsheet, wrapping to the last sheet.',
    shortcut: 'Ctrl+PageUp',
    contexts: ['general'],
  },
  {
    id: 'toggle-focus-mode',
    label: 'Toggle Focus Mode',
    description: 'Show only the title, menu, search, and document. Press F11 again to restore the full layout.',
    shortcut: 'F11',
  },
  {
    id: 'edit-note-metadata',
    label: 'Edit tags and metadata…',
    description:
      'View and edit tags and metadata for the selected file. Markdown and text notes keep theirs as YAML front matter in the note; every other file type — captured web pages, HTML notes, PDFs, spreadsheets, images — keeps them alongside the file. Numbers, booleans, and null keep their type instead of becoming quoted text.',
    shortcut: 'Ctrl+M',
    contexts: ['tree-note', 'attachment', 'link'],
  },
  { id: 'close-current-tab', label: 'Close current item', description: 'Close the active tab, notebook, or library.', shortcut: 'Ctrl+W' },
  {
    id: 'toggle-read-only-mode',
    label: 'Toggle read-only/edit mode',
    description: 'Switch between read-only and edit mode.',
    shortcut: 'Ctrl+E',
  },
  {
    id: 'enable-reading-mode',
    label: 'Enable reading mode',
    description: 'Switch the current note to reading mode.',
    shortcut: 'Ctrl+R',
  },
  {
    id: 'find-in-document',
    label: 'Find in document',
    description: 'Search within the current note or document.',
    shortcut: 'Ctrl+F',
  },
  {
    id: 'find-next',
    label: 'Find next match',
    description: 'Move to the next match of the last search.',
    shortcut: 'F3',
  },
  {
    id: 'find-previous',
    label: 'Find previous match',
    description: 'Move to the previous match of the last search.',
    shortcut: 'Shift+F3',
  },
  {
    id: 'toggle-right-pane',
    label: 'Toggle right pane',
    description: 'Show or hide the right information pane.',
    shortcut: 'F8',
  },
  {
    id: 'focus-search',
    label: 'Open search',
    aliases: ['Focus search'],
    description: 'Open the search dialog.',
    shortcut: 'Alt+Q',
    contexts: ['general'],
  },
  {
    id: 'command-search',
    label: 'Command Palette',
    aliases: ['Open command search'],
    description: 'Open the command palette to run key commands.',
    shortcut: 'Ctrl+Shift+P',
    contexts: ['general'],
  },
  {
    id: 'refresh-links',
    label: 'Refresh links',
    description: 'Rescan the library and rebuild local links and backlinks.',
    shortcut: 'F5',
  },
  {
    id: 'repair-broken-links',
    label: 'Repair broken links',
    description: 'List links that point at missing notes, and create the missing note or retarget each link.',
  },
  {
    id: 'show-keyboard-shortcuts',
    label: 'Keyboard Shortcuts',
    description: 'Display keyboard shortcuts and navigation help.',
  },
  {
    id: 'show-user-guide',
    label: 'User Guide',
    description: 'Open the full, searchable User Guide, including the current keyboard shortcuts.',
    shortcut: 'F1',
  },
  {
    id: 'check-for-updates',
    label: 'Check for Updates',
    description: 'Check the A11y Notebook GitHub releases for a newer version and install it.',
    shortcut: 'Ctrl+Shift+U',
  },
  {
    id: 'show-about',
    label: 'About A11y Notebook',
    description: 'Show the application name, version, and repository link.',
    shortcut: 'Ctrl+Shift+H',
  },
  {
    id: 'show-feedback',
    label: 'Provide Feedback…',
    description:
      'Send feedback about A11y Notebook. Only the message you type is sent; no notes, files, or library content are included.',
  },
  {
    id: 'show-tutorial',
    label: 'Tutorial',
    description: 'Show the guided tour of A11y Notebook.',
  },
  {
    id: 'show-whats-new',
    label: "What's New",
    description: 'Show what changed in this version of A11y Notebook.',
  },
];

/** Pane order used by F6 (forward) and Shift+F6 (backward). */
export const FOCUS_REGION_ORDER: readonly FocusRegion[] = ['navigation', 'tabs', 'main', 'right-pane', 'status'];

export function getCommandById(commandId: CommandId) {
  return COMMANDS.find((command) => command.id === commandId);
}

/** Commands the command palette may list: every command whose handler
 * does not need a context-menu target. */
export function getPaletteCommands(): CommandDefinition[] {
  return COMMANDS.filter((command) => !command.contextOnly);
}

export function getContextMenuCommands(context: MenuContext, hasSelection = false) {
  return COMMANDS.filter(
    (command) =>
      command.contexts?.includes(context) &&
      (!command.requiresSelection || hasSelection || context === 'editor-selection'),
  );
}

/**
 * The alternate bindings in effect for a command: a settings override
 * replaces the registry alias, and an empty override disables it. Alternate
 * bindings are editable in Settings exactly like primary shortcuts.
 */
export function effectiveShortcutAliases(
  command: CommandDefinition,
  aliasShortcuts: Partial<Record<CommandId, string>> = {},
): string[] {
  if (Object.prototype.hasOwnProperty.call(aliasShortcuts, command.id)) {
    const override = aliasShortcuts[command.id];
    return override ? [override] : [];
  }
  return [...(command.shortcutAliases ?? [])];
}

/**
 * A command's default primary shortcut on a platform: the macOS-only
 * default when defined, otherwise the shared default. Returns undefined
 * when the command has no default binding on that platform.
 */
export function defaultShortcut(command: CommandDefinition, isMac = false): string | undefined {
  if (isMac && command.macShortcut !== undefined) {
    return command.macShortcut || undefined;
  }
  return command.shortcut;
}

/** Every binding in effect for a command: its primary shortcut plus its alternates. */
export function effectiveCommandShortcuts(
  command: CommandDefinition,
  shortcuts: Partial<Record<CommandId, string>> = {},
  aliasShortcuts: Partial<Record<CommandId, string>> = {},
  isMac = false,
): string[] {
  const primary = shortcuts[command.id] ?? defaultShortcut(command, isMac);
  const aliases = effectiveShortcutAliases(command, aliasShortcuts).filter((alias) => alias !== primary);
  return primary ? [primary, ...aliases] : aliases;
}

export function getKeyboardShortcuts(
  shortcuts: Partial<Record<CommandId, string>> = {},
  aliasShortcuts: Partial<Record<CommandId, string>> = {},
  isMac = false,
): KeyboardShortcutDefinition[] {
  return COMMANDS.flatMap((command) => {
    const shortcut = shortcuts[command.id] ?? defaultShortcut(command, isMac);
    if (!shortcut) return [];
    return [
      { commandId: command.id, label: command.label, shortcut },
      ...effectiveShortcutAliases(command, aliasShortcuts)
        .filter((alias) => alias !== shortcut)
        .map((alias) => ({
          commandId: command.id,
          label: command.label,
          shortcut: alias,
        })),
    ];
  });
}

/**
 * Return the next focus region in the given direction, skipping regions that are
 * not currently available (for example, the right pane when it is hidden).
 */
export function cycleFocusRegions(
  current: FocusRegion,
  direction: 'forward' | 'backward' = 'forward',
  available: readonly FocusRegion[] = FOCUS_REGION_ORDER,
): FocusRegion {
  const order = FOCUS_REGION_ORDER;
  const step = direction === 'forward' ? 1 : -1;
  const start = order.indexOf(current);
  for (let offset = 1; offset <= order.length; offset += 1) {
    const candidate = order[(start + step * offset + order.length * 2) % order.length];
    if (available.includes(candidate)) {
      return candidate;
    }
  }
  return current;
}

type ShortcutKeyEvent = { key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean };

/** Check whether a keyboard event matches a shortcut string such as "Ctrl+K" or "F9". */
export function matchesShortcut(event: ShortcutKeyEvent, shortcut: string, isMac = false): boolean {
  const parts = shortcut.split('+').map((part) => part.trim().toLowerCase());
  const key = parts.pop();
  if (!key) {
    return false;
  }
  // On macOS, Command is the Ctrl equivalent: a physical Ctrl press never
  // triggers a command, so VoiceOver's Ctrl+Option modifier can never
  // fire one by accident. Option maps to Alt as usual.
  const ctrlKey = isMac ? event.metaKey : event.ctrlKey;
  const otherModifierClear = isMac ? !event.ctrlKey : !event.metaKey;
  return (
    event.key.toLowerCase() === key &&
    ctrlKey === parts.includes('ctrl') &&
    event.altKey === parts.includes('alt') &&
    event.shiftKey === parts.includes('shift') &&
    otherModifierClear
  );
}

/** Convert "Ctrl+K" into the aria-keyshortcuts format "Control+K". */
export function toAriaKeyShortcut(shortcut: string): string {
  return shortcut.replace(/\bCtrl\b/g, 'Control');
}

/** Render a stored Ctrl/Alt shortcut for macOS display: Ctrl → Command, Alt → Option. */
export function toMacShortcut(shortcut: string): string {
  return shortcut.replace(/\bCtrl\b/g, 'Command').replace(/\bAlt\b/g, 'Option');
}

/** Convert "Ctrl+K" into the macOS aria-keyshortcuts format "Meta+K". */
export function toMacAriaKeyShortcut(shortcut: string): string {
  return shortcut.replace(/\bCtrl\b/g, 'Meta');
}

/**
 * Run a command. Returns a message for the status bar live region, or undefined when
 * the result is already conveyed another way (for example, by moving focus).
 */
export function dispatchCommand(commandId: CommandId, context: CommandActionContext): string | undefined {
  switch (commandId) {
    case 'new-contextual':
      context.newContextual?.();
      return undefined;
    case 'new-library':
      context.newLibrary?.();
      return undefined;
    case 'new-note':
      context.newNote?.();
      return undefined;
    case 'new-task':
      context.newTask?.();
      return undefined;
    case 'new-asset':
      context.newAsset?.();
      return undefined;
    case 'navigate-back':
      context.navigateBack?.();
      return undefined;
    case 'navigate-forward':
      context.navigateForward?.();
      return undefined;
    case 'show-contents':
      if (context.showContents) {
        context.showContents();
      } else {
        context.setSelectedTab('contents');
      }
      return undefined;
    case 'show-libraries':
      if (context.showLibraries) {
        context.showLibraries();
      } else {
        context.setSelectedTab('libraries');
      }
      return undefined;
    case 'show-notebooks':
      if (context.showNotebooks) {
        context.showNotebooks();
      } else {
        context.setSelectedTab('notebooks');
      }
      return undefined;
    case 'show-notes-files':
      if (context.showNotesFiles) {
        context.showNotesFiles();
      } else {
        context.setSelectedTab('notes-files');
      }
      return undefined;
    case 'show-settings':
      context.showSettings?.();
      return undefined;
    case 'open-vault':
      if (context.openVault) {
        context.openVault();
        return undefined;
      }
      return 'Open library dialog ready.';
    case 'new-notebook':
      if (context.newNotebook) {
        context.newNotebook();
        return undefined;
      }
      return 'New notebook created in the current library.';
    case 'save-current-note':
      context.saveNote();
      return undefined;
    case 'show-tasks':
      context.showTasks();
      return undefined;
    case 'show-assets':
      if (context.showAssets) {
        context.showAssets();
      } else {
        context.setSelectedTab('assets');
      }
      return undefined;
    case 'export-current-note':
      if (context.exportCurrentNote) {
        context.exportCurrentNote();
        return undefined;
      }
      return 'Export note dialog ready.';
    case 'toggle-bookmark':
      context.toggleBookmark();
      return undefined;
    case 'bookmark-heading-at-cursor':
      context.bookmarkHeadingAtCursor();
      return undefined;
    case 'bookmark-position-at-cursor':
      context.bookmarkPositionAtCursor();
      return undefined;
    case 'bookmark-jump-next':
      context.jumpToNextBookmark();
      return undefined;
    case 'spreadsheet-next-sheet':
      return context.nextSpreadsheetSheet?.() ? undefined : 'Open a spreadsheet to switch sheets.';
    case 'spreadsheet-previous-sheet':
      return context.previousSpreadsheetSheet?.() ? undefined : 'Open a spreadsheet to switch sheets.';
    case 'close-current-tab':
      context.setSelectedTab('notes-files');
      return 'Current tab closed.';
    case 'toggle-read-only-mode': {
      const nextMode: AppMode = context.mode === 'read-only' ? 'edit' : 'read-only';
      context.setMode(nextMode);
      return `Mode switched to ${nextMode}.`;
    }
    case 'enable-reading-mode': {
      context.setMode('read-only');
      return 'Reading mode enabled.';
    }
    case 'find-in-document': {
      context.startFind();
      return undefined;
    }
    case 'find-next': {
      return context.repeatFind('next');
    }
    case 'find-previous': {
      return context.repeatFind('prev');
    }
    case 'toggle-right-pane': {
      const nextState = !context.rightPaneOpen;
      context.setRightPaneOpen(nextState);
      return nextState ? 'Right pane opened.' : 'Right pane closed.';
    }
    case 'toggle-dictation-microphone': {
      context.toggleDictationMicrophone?.();
      return undefined;
    }
    case 'focus-search':
      context.focusTarget('search');
      return undefined;
    case 'command-search':
      context.setCommandPaletteOpen(true);
      return undefined;
    case 'refresh-links':
      return 'Library and links refreshed.';
    case 'show-keyboard-shortcuts':
      context.showKeyboardShortcuts();
      return undefined;
    case 'show-user-guide':
      context.showUserGuide();
      return undefined;
    case 'check-for-updates':
      context.checkForUpdates();
      return undefined;
    case 'show-about':
      context.showAbout();
      return undefined;
    case 'show-feedback':
      context.showFeedback();
      return undefined;
    case 'show-tutorial':
      context.showTutorial();
      return undefined;
    case 'show-whats-new':
      context.showWhatsNew();
      return undefined;
    default:
      return 'Command not recognized.';
  }
}
