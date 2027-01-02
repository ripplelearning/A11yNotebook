import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  type SetStateAction,
} from 'react';
import {
  COMMANDS,
  cycleFocusRegions,
  defaultShortcut,
  dispatchCommand,
  effectiveCommandShortcuts,
  FOCUS_REGION_ORDER,
  getCommandById,
  getContextMenuCommands,
  matchesShortcut,
  toAriaKeyShortcut,
  toMacAriaKeyShortcut,
  type CommandId,
  type MenuContext,
} from '../shared/command-registry';
import {
  closeSubSectionLocation,
  emptyNavigationHistory,
  goBack as historyGoBack,
  goForward as historyGoForward,
  recordLocation as recordHistoryLocation,
  type NavigationHistoryState,
  type NavigationLocation,
} from '../shared/navigation-history';
import { isMenuCommand, type NativeMenuState } from '../shared/ipc';
import { computeWindowTitle, notebookNameForFilePath } from '../shared/window-title';
import type {
  AppMode,
  FocusRegion,
  FocusTarget,
  BookmarkAnchor,
  RecentLibrary,
  VaultBookmark,
  VaultEntry,
  VaultFavorite,
  VaultInfo,
  VaultLink,
  VaultTask,
} from '../shared/types';
import CommandPalette from './components/CommandPalette';
import NoteMetadataDialog from './components/NoteMetadataDialog';
import GlobalContextMenu from './components/GlobalContextMenu';
import { AboutDialog, FeedbackDialog, KeyboardShortcutsDialog } from './components/HelpDialogs';
import UserGuideDialog from './components/UserGuideDialog';
import TutorialDialog, { readTutorialState, writeTutorialState } from './components/TutorialDialog';
import FindDialog, { type FindMatchJump } from './components/FindDialog';
import { findGridFocusTarget, findViewGridFocusTarget } from './grid-focus';
import { createStatusAnnouncer, type StatusAnnouncer } from './status-announcer';
import { useConfirmationAnnouncer } from './utils/use-assertive-announcer';
import { createSettingsPersister, type SettingsPersister } from './settings-persist';
import { addedToFavoritesMessage, favoriteGridSuffix, sortFavorites } from '../shared/favorites';
import { stageBrowseFavorites, type FavoriteBrowseItem } from '../shared/favorite-browse';
import { clipboardPreview, registerTextClipboardAnnouncements } from './text-clipboard-announcer';
import { readSystemClipboardText, writeSystemClipboardText } from './system-clipboard-text';
import UpdateDialog from './components/UpdateDialog';
import MarkdownDocument from './features/vault/MarkdownDocument';
import { sanitizeNoteHtml } from './features/vault/sanitize-html';
import { outlineConversionWarning } from '../shared/outline-conversion';
import {
  headingAnchorAt,
  headingAnchorAtSourceIndex,
  headingAnchorForRenderedText,
  headingSourceIndex,
  headingTextSpan,
  lineSpanAt,
  listHeadings,
  normalizeHeadingText,
  orderBookmarksByOffset,
  readingJumpHeading,
  renderedLineAtOffset,
  resolveBookmarkAnchor,
  sameAnchor,
  sourceOffsetForRenderedSegment,
  surroundingText,
} from '../shared/bookmark-anchors';
import { findAllMatches, findMatchSnippets, matchSnippet } from '../shared/find-text';
import {
  captureDocumentSelection,
  findDomMatches,
  focusReaderSearchBox,
  headingAtElement,
  renderedHeadingAtSelection,
  restoreDocumentSelection,
  selectDomMatch,
  selectElementText,
  selectRenderedLineAt,
  selectionRenderedSegments,
  type CapturedSelection,
} from '../shared/find-dom';
import { updateMarkdownTaskLine } from '../shared/task-line';
import {
  createEditHistory,
  recordEdit,
  redoEdit,
  undoEdit,
  type EditHistory,
  type EditSnapshot,
} from '../shared/edit-history';
import {
  completeTimelineRedo,
  completeTimelineUndo,
  createUndoTimeline,
  purgeTimelineNote,
  recordTimelineAction,
  restoreTimelineRedo,
  restoreTimelineUndo,
  takeTimelineRedo,
  takeTimelineUndo,
} from '../shared/undo-timeline';
import { convertNoteContent, formatConversionWarning } from './features/vault/format-conversion';
import OrganizeLibraryDialog from './features/vault/OrganizeLibraryDialog';
import ItemPropertiesDialog from './features/vault/ItemPropertiesDialog';
import ProtectedItemDialog, { type ProtectedAction } from './features/vault/ProtectedItemDialog';
import {
  baseName,
  findEntryInTree,
  findProtectionBlockInTree,
  nonCollidingCopyName,
  parentPath,
  remapPathAfterOps,
  validateCrossLibraryPaste,
  validateLivePaste,
  type StagedOp,
} from './features/vault/organize-library';
import { useUpdater } from './hooks/useUpdater';
import type { OpenNote } from './features/vault/open-note';
import { useVaultChanges } from './hooks/useVaultChanges';
import ConflictDialog from './features/vault/ConflictDialog';
import DeleteLibraryDialog from './features/screens/DeleteLibraryDialog';
import DeleteGuardDialog from './features/vault/DeleteGuardDialog';
import ItemDialog, { type ItemDialogRequest } from './features/vault/ItemDialog';
import BookmarkNameDialog, { type BookmarkNameRequest } from './features/vault/BookmarkNameDialog';
import SearchDialog from './features/search/SearchDialog';
import type { SearchScope } from './features/search/SearchResults';
import type { VaultSearchQuery, VaultSearchResult } from '../shared/search';
import { normalizeSearchDateFilters, searchTasksRemindersAppointments } from '../shared/search';
import SettingsDialog from './features/settings/SettingsDialog';
import SpellingDialog from './features/vault/SpellingDialog';
import ThesaurusDialog from './features/vault/ThesaurusDialog';
import { BrokenLinksDialog } from './features/vault/BrokenLinksDialog';
import { retargetLinkContent, decodeHrefPath } from '../shared/link-retarget';
import { notePositionFromHeadings } from '../shared/note-reading-position';
import LockedReminderAlerts from './features/reminders/LockedReminderAlerts';
import ReminderAlerts from './features/reminders/ReminderAlerts';
import type { Reminder } from '../shared/reminders';
import { formatTaskDueDate } from '../shared/reminders';
import {
  DEFAULT_SETTINGS,
  formatPriorityName,
  resolvePriorityOptions,
  settingsLoadStatusMessage,
  type NotebookSettings,
} from '../shared/settings';
import AttachmentView from './features/previews/AttachmentView';
import type { PdfBookmarkApi } from './features/previews/DocumentReader';
import type { SpreadsheetSheetApi } from './features/previews/SpreadsheetView';
import type { AttachmentPreview } from '../shared/attachments';
import { AudioRecorder, type FinishedRecording } from './features/audio/recorder';
import { LocalTranscriber, type ModelDownloadProgress } from './features/audio/transcription';
import { TranscriptionModelDialog } from './features/audio/TranscriptionModelDialog';
import { MicrophoneSourceDialog } from './features/audio/MicrophoneSourceDialog';
import { DictationMicBlockedDialog } from './features/audio/DictationMicBlockedDialog';
import {
  DictationTranscribeFailedDialog,
  type DictationTranscribeFailureKind,
} from './features/audio/DictationTranscribeFailedDialog';
import { saveRecording } from './features/audio/save-recording';
import {
  audioInputDevices,
  audioMimeType,
  isAudioPath,
  TRANSCRIPTION_MODELS,
  transcriptNoteContent,
  transcriptPathForAudio,
  type MicrophoneDevice,
  type TranscriptionModelOption,
} from '../shared/audio';
import { isAllowedLinkUrl, parseLinkUrl } from '../shared/links';
import { isAliusPath, type ImportPending } from '../shared/alius';
import type { ImportAsType } from '../shared/import-types';
import { isWebpagePath } from '../shared/webpage';
import {
  entriesToFileMetadata,
  fileMetadataToEntries,
  type FileMetadataRecord,
} from '../shared/file-metadata';
import EditorTools, { type EditorToolsHandle } from './features/editor/EditorTools';
import NewFromTemplateDialog from './features/templates/NewFromTemplateDialog';
import SaveAsTemplateDialog, { type SaveAsTemplateResult } from './features/templates/SaveAsTemplateDialog';
import FilledCopyDialog from './features/templates/FilledCopyDialog';
import TemplatesScreen from './features/templates/TemplatesScreen';
import {
  TEMPLATES_FOLDER,
  expandTemplate,
  listTemplateEntries,
  missingBuiltInTemplates,
  templateDisplayName,
  templateNotePath,
  type NoteTemplate,
} from '../shared/templates';
import {
  fillTemplateFields,
  hasFilledTemplateValues,
  isTemplateNotePath,
  parseTemplateFields,
} from '../shared/template-fields';
import { seedBuiltInTemplates } from '../shared/template-seeding';
import { useAnnotations } from './features/annotations/useAnnotations';
import type { NoteAnnotation } from '../shared/annotations';
import RemindersView from './features/reminders/RemindersView';
import CalendarScreen from './features/calendar/CalendarScreen';
import TaskProgressSummaries from './features/reminders/TaskProgressSummaries';
import NewTaskDialog, { type TaskAssociationOption } from './features/reminders/NewTaskDialog';
import { QuickTaskDialog, QuickTaskLibraryPicker } from './features/reminders/QuickTaskDialog';
import { LinkDialog } from './features/links/LinkDialog';
import TaskScheduleDialog, { type TaskSchedule } from './features/reminders/TaskScheduleDialog';
import CitationDialog from './features/vault/CitationDialog';
import {
  formatBibliographyBlock,
  type BibliographyEntry,
  type CitationStyle,
} from '../shared/citations';
import {
  buildFootnote,
  footnoteEditorHtml,
  insertFootnoteAtCaret,
} from '../shared/footnotes';
import TaskPriorityDialog from './features/reminders/TaskPriorityDialog';
import TaskLinkDialog from './features/reminders/TaskLinkDialog';
import type { TaskLink, TaskLinkKind } from '../shared/task-links';
import { dropLinksToMissingTargets, isTaskStoragePath, reconcileTaskAutoLinks } from '../shared/task-links';
import PasteLibraryDialog, { type PasteLibraryChoice } from './features/vault/PasteLibraryDialog';
import ImportAliusDialog, { type ImportDialogChoice } from './features/vault/ImportAliusDialog';
import PasteOrphanDialog, { type PasteOrphanResult } from './features/vault/PasteOrphanDialog';
import PasteNotebookDialog from './features/vault/PasteNotebookDialog';
import PasteContentDialog, {
  type PasteContentChoice,
  type PasteContentSource,
} from './features/vault/PasteContentDialog';
import ImageAltDialog from './features/vault/ImageAltDialog';
import { htmlPlainText, htmlToMarkdown } from './features/vault/html-to-markdown';
import {
  PASTE_IMAGE_LIMIT_BYTES,
  PASTE_TEXT_LIMIT_BYTES,
  defaultPasteImageName,
  extractPastedImageDescription,
  pasteContentExtension,
  pasteImageExtension,
  plainTextToHtml,
  relativeLibraryPath,
} from '../shared/paste-content';
import { useReminders } from './hooks/useReminders';
import AssetsWorkspace, { type AssetSaveLocation } from './features/assets/AssetsWorkspace';
import RootAssetsMoveDialog from './features/assets/RootAssetsMoveDialog';
import {
  assetTypes,
  cognitiveAssetInfoForPath,
  createAssetRegistry,
  isRootCognitiveAssetPath,
} from '../shared/assets';
import InsertAttachmentDialog from './features/editor/InsertAttachmentDialog';
import Modal from './components/Modal';
import SecurityGate from './features/security/SecurityGate';
import NotePasswordDialog from './features/security/NotePasswordDialog';
import WebCaptureDialog from './features/previews/WebCaptureDialog';
import ExportNoteDialog from './features/vault/ExportNoteDialog';
import { usePdfReadingPreferences } from './hooks/usePdfReadingPreferences';
import ContentsScreen from './features/screens/ContentsScreen';
import LibrariesScreen from './features/screens/LibrariesScreen';
import NotebooksScreen from './features/screens/NotebooksScreen';
import NotesFilesScreen from './features/screens/NotesFilesScreen';
import FavoritesScreen from './features/favorites/FavoritesScreen';
import ManageFavoritesDialog from './features/favorites/ManageFavoritesDialog';
import AddFavoriteBrowseDialog from './features/favorites/AddFavoriteBrowseDialog';
import ExternalFileDialog from './features/vault/ExternalFileDialog';
import { isInternallySupportedPath } from '../shared/file-provenance';
import { SPREADSHEET_NOTE_EXTENSION } from '../shared/spreadsheet';
import { filterHiddenOriginals, supersededPaths } from '../shared/library-views';

type DialogId =
  | 'palette'
  | 'updates'
  | 'shortcuts'
  | 'user-guide'
  | 'about'
  | 'feedback'
  | 'settings'
  | 'template'
  | 'save-as-template'
  | 'filled-copy'
  | 'attachment-insert'
  | 'web-capture'
  | 'note-metadata'
  | 'file-metadata'
  | 'broken-links'
  | 'manage-favorites'
  | 'add-favorites';
type TreeAction = 'new-note' | 'new-template' | 'rename' | 'move' | 'delete' | 'reveal' | 'external' | 'bookmark' | 'favorite';

interface ContextMenuRequest {
  context: MenuContext;
  invoker: HTMLElement;
  x: number;
  y: number;
  path?: string;
  href?: string;
  tabId?: string;
  selection?: string;
  selectionStart?: number;
  selectionEnd?: number;
  selectionRange?: Range;
}

function flattenEntries(entries: VaultEntry[]): VaultEntry[] {
  return entries.flatMap((entry) => [entry, ...flattenEntries(entry.children ?? [])]);
}

function findEntry(entries: VaultEntry[], targetPath: string | null): VaultEntry | undefined {
  for (const entry of entries) {
    if (entry.path === targetPath) return entry;
    const nested = entry.children && findEntry(entry.children, targetPath);
    if (nested) return nested;
  }
  return undefined;
}

function isManagedEntry(entry: VaultEntry): boolean {
  // 'task' notes are created by the app, so they stay managed: they can
  // receive further tasks and show as managed entries elsewhere.
  return entry.provenance === 'created' || entry.provenance === 'imported' || entry.provenance === 'task';
}

function notebookForTask(task: VaultTask) {
  // A task in hidden storage has no notebook folder; the Tasks view
  // still names the collection it lives in.
  if (isTaskStoragePath(task.path)) return 'Tasks';
  return task.path.split('/').slice(0, -1).join('/') || 'Root';
}

const TAB_PANEL_ID = 'main-tabpanel';
const tabDomId = (id: string) => `tab-${encodeURIComponent(id)}`;
const NAVIGATION_SCREENS = [
  { id: 'contents', label: 'Contents' },
  { id: 'libraries', label: 'Libraries' },
  { id: 'notebooks', label: 'Notebooks' },
  { id: 'notes-files', label: 'Notes & Files' },
  { id: 'favorites', label: 'Favorites' },
  { id: 'templates', label: 'Templates' },
] as const;
// Views whose titlebar names the currently open notebook instead of the
// library; the Libraries, Notebooks, and Contents views keep the library.
const NOTEBOOK_TITLE_TABS: ReadonlySet<string> = new Set([
  'notes-files',
  'tasks',
  'assets',
  'calendar',
  'reminders',
]);
const assetRegistry = createAssetRegistry(assetTypes);

const REGION_LABELS: Record<FocusRegion, string> = {
  navigation: 'Navigation pane',
  tabs: 'Tabs',
  main: 'Main content',
  'right-pane': 'Right pane',
  status: 'Status bar',
};

const menuGroups: { label: string; items: CommandId[] }[] = [
  {
    label: 'File',
    items: [
      'open-vault',
      'new-library',
      'backup-library',
      'new-contextual',
      'new-notebook',
      'new-note',
      'add-link',
      'new-from-template',
      'save-current-note',
      'export-current-note',
      'close-current-tab',
    ],
  },
  {
    label: 'Insert',
    items: [
      'insert-link',
      'insert-table',
      'insert-math',
      'insert-attachment',
      'open-citation-generator',
      'open-bibliography',
      'annotate-selection',
    ],
  },
  {
    label: 'Format',
    items: [
      'format-bold',
      'format-italic',
      'format-heading1',
      'format-heading2',
      'format-heading3',
      'format-heading4',
      'format-heading5',
      'format-heading6',
      'format-bullet',
      'format-numbered',
      'format-checkbox',
      'format-quote',
      'format-code',
    ],
  },
  {
    label: 'Tools',
    items: [
      'new-task',
      'new-asset',
      'capture-webpage',
      'import-file',
      'reveal-selected',
      'open-selected-external',
      'toggle-bookmark',
      'bookmark-heading-at-cursor',
      'bookmark-position-at-cursor',
      'edit-note-metadata',
      'encrypt-current-note',
      'convert-current-note',
      'convert-note-to-outline',
      'refresh-links',
      'repair-broken-links',
      'find-in-document',
      'find-next',
      'find-previous',
      'check-spelling-grammar',
      'open-thesaurus',
      'show-reminders',
      'create-reminder',
      'show-calendar',
      'show-settings',
      'command-search',
    ],
  },
  {
    label: 'View',
    items: [
      'show-contents',
      'show-libraries',
      'show-notebooks',
      'show-notes-files',
      'show-favorites',
      'show-templates',
      'organize-library',
      'toggle-right-pane',
      'toggle-read-only-mode',
      'enable-reading-mode',
      'show-assets',
      'focus-search',
    ],
  },
  { label: 'Help', items: ['show-user-guide', 'check-for-updates', 'show-keyboard-shortcuts', 'show-tutorial', 'show-whats-new', 'show-about', 'show-feedback'] },
];

export default function App() {
  usePdfReadingPreferences();
  const [activeRegion, setActiveRegion] = useState<FocusRegion>('navigation');
  const [mode, setMode] = useState<AppMode>('read-only');
  // The mode each still-open note was last in. Cycling tabs must not
  // reset a note to the default open mode: an edited note stays edited
  // when tabbed away from and back to. Entries are pruned when the
  // note closes, so reopening it applies the default again.
  const noteModeRef = useRef<Partial<Record<string, AppMode>>>({});
  // The spreadsheet preview's save function, when one is open: Ctrl+S
  // (save-current-note) calls it when the attachment tab is active.
  const spreadsheetSaveRef = useRef<(() => Promise<void>) | null>(null);
  // The Cognitive Tools workspace's save-current function, when it is
  // mounted: Ctrl+S (save-current-note) calls it whenever an asset is
  // open, whichever view is showing, so a Grid (or outline, mind map,
  // or deck) opened from Notes and Files saves from the keyboard
  // like a note or spreadsheet does.
  const assetSaveRef = useRef<(() => Promise<void>) | null>(null);
  // The open spreadsheet's sheet-switching API, when one is open: the
  // spreadsheet-next-sheet and spreadsheet-previous-sheet commands call
  // it. Kept beside the save ref it mirrors.
  const spreadsheetSheetRef = useRef<SpreadsheetSheetApi | null>(null);
  // The OCR save function, when temporary OCR text is showing in the
  // document reader: Ctrl+S (save-current-note) calls it when the
  // attachment tab is active, writing the recognized text into the file.
  const ocrSaveRef = useRef<(() => Promise<void>) | null>(null);
  // The pending autosave timer, when one is scheduled: a manual save
  // (Ctrl+S, the Save button, the command palette) clears it first, so
  // the autosave can never fire with the pre-save baseline after the
  // manual save has already written the note — that stale-baseline
  // save throws "Note changed on disk".
  const autosaveTimeoutRef = useRef<number | null>(null);
  // Saves in flight per note path: the app's own writes reach the
  // disk before note.saved catches up, and the watcher reports them
  // as external changes — so while a save for a note is in flight,
  // the disk check must not judge that note, and no second save may
  // fire with the pre-save baseline. Every saveNote call that
  // carries a baseline registers here until it settles.
  const pendingNoteSavesRef = useRef(
    new Map<string, { content: string; done: Promise<string | null>; resolve: (settled: string | null) => void }>(),
  );
  const beginNoteSave = useCallback((notePath: string, content: string) => {
    let resolve!: (settled: string | null) => void;
    const done = new Promise<string | null>((fulfill) => {
      resolve = fulfill;
    });
    const entry = { content, done, resolve };
    pendingNoteSavesRef.current.set(notePath, entry);
    return {
      finish: (settledContent: string | null) => {
        if (pendingNoteSavesRef.current.get(notePath) === entry) {
          pendingNoteSavesRef.current.delete(notePath);
        }
        resolve(settledContent);
      },
    };
  }, []);
  // A note save that registers in pendingNoteSavesRef until it
  // settles. The entry is cleared before the returned promise
  // settles, so a catch that re-runs the disk check sees the note
  // unguarded.
  const saveNoteTracked = useCallback(
    (notePath: string, content: string, expectedContent?: string): Promise<void> => {
      const pendingSave = beginNoteSave(notePath, content);
      return window.a11yNotebook!.vault.saveNote(notePath, content, expectedContent).then(
        () => {
          pendingSave.finish(content);
        },
        (error: unknown) => {
          pendingSave.finish(null);
          throw error;
        },
      );
    },
    [beginNoteSave],
  );
  // The content of the save in flight for a note, once it settles:
  // null when there is none, when it fails, or when the wait times
  // out. A waiter re-entering a manual save uses the settled content
  // as its baseline — its own closure's note.saved predates the
  // settled save, because the render carrying the saved update has
  // not flushed yet when the wait resolves.
  const waitForPendingNoteSave = async (notePath: string): Promise<string | null> => {
    const entry = pendingNoteSavesRef.current.get(notePath);
    if (!entry) return null;
    // Bounded like the disk-check wait in saveActiveNote: a save that
    // never settles must not block the next save forever.
    return Promise.race([
      entry.done,
      new Promise<string | null>((resolve) => window.setTimeout(() => resolve(null), 5000)),
    ]);
  };
  // The caret each still-open note was last at, same lifetime as the
  // mode memory: tabbing away and back restores it, closing forgets it.
  const noteCaretRef = useRef<Partial<Record<string, { start: number; end: number }>>>({});
  const currentNoteIdRef = useRef<string | undefined>(undefined);
  // The file open in a tab most recently: switching to a view (Notes &
  // Files, Tasks, ...) leaves the file open in its tab, so the
  // Bookmarks list stays scoped to it instead of falling back to the
  // whole library. Updated only while a file is the current tab.
  const lastOpenFilePathRef = useRef<string | null>(null);
  const [rightPaneOpen, setRightPaneOpen] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [focusAnnouncement, setFocusAnnouncementState] = useState('');
  const focusAnnouncementRef = useRef(focusAnnouncement);
  // The status announcer's stale-write guard reads this ref to tell
  // whether a newer write landed during its delay (see
  // status-announcer.ts). A ref refreshed only at render time lags a
  // direct write that has not rendered yet, so the guard mistook a
  // just-written paste confirmation for no write at all and let a
  // pending navigation announcement overwrite it (PR #362 CI). Every
  // write therefore updates the ref synchronously, before the state
  // update is even queued; the same wrapper guards the status bar
  // message below.
  const setFocusAnnouncement = useCallback<Dispatch<SetStateAction<string>>>((update) => {
    const next =
      typeof update === 'function' ? (update as (previous: string) => string)(focusAnnouncementRef.current) : update;
    focusAnnouncementRef.current = next;
    setFocusAnnouncementState(next);
  }, []);
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;
  // A Focus Mode announcement is transient: clear it once it has had time
  // to be announced, so the footer status message is again the only status
  // region in the normal layout.
  useEffect(() => {
    if (!focusAnnouncement) return undefined;
    const timer = setTimeout(() => setFocusAnnouncement(''), 3000);
    return () => clearTimeout(timer);
  }, [focusAnnouncement, setFocusAnnouncement]);
  const [activeDialog, setActiveDialog] = useState<DialogId | null>(null);
  /** Front-matter target for the metadata dialog: an open note edits in place, a closed one saves on apply. */
  const [metadataTarget, setMetadataTarget] = useState<{
    path: string;
    title: string;
    content: string;
    noteId?: string;
    /** Stored record beside the note: its removed body hashtags. */
    record: FileMetadataRecord;
  } | null>(null);
  /** Sidecar target for the metadata dialog: a file that cannot carry front matter. */
  const [fileMetadataTarget, setFileMetadataTarget] = useState<{
    path: string;
    name: string;
    record: FileMetadataRecord;
    /** Tags the file itself carries, before any sidecar change. */
    fileTags: string[];
  } | null>(null);
  // Source template path per filled note, from the template-links
  // sidecar: null once loaded means the note has no source template.
  const [templateLinksByPath, setTemplateLinksByPath] = useState<Record<string, string | null>>({});
  // Typed {{Name}} field values per open note, in field order. A ref,
  // not state: typing must not re-render (re-rendering replaces the
  // reading view's inputs and would steal focus). Values are read at
  // save time and dropped when the note's content changes or it saves.
  const templateFieldValuesRef = useRef<Record<string, string[]>>({});
  // Latest saveActiveNote, so a save deferred while a disk check drains
  // can re-enter with fresh state (see saveActiveNote).
  const saveActiveNoteRef = useRef<
    (skipCheckWait?: boolean, skipPendingWait?: boolean, settledBaseline?: string) => Promise<void>
  >(async () => {});
  // A filled-in template note awaiting its filled-copy dialog: the baked
  // content and the template it came from.
  const [filledCopyRequest, setFilledCopyRequest] = useState<{
    notePath: string;
    templatePath: string;
    baked: string;
    format: 'markdown' | 'html';
  } | null>(null);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [exportRequest, setExportRequest] = useState<{ path: string; protectedNote: boolean } | null>(null);
  const [searchText, setSearchText] = useState('');
  // The search box lives in the search dialog now: search state only
  // exists while the dialog is open, and closing it clears the search.
  const [searchDialogOpen, setSearchDialogOpen] = useState(false);
  const [statusMessage, setStatusMessageState] = useState('Ready');
  const statusMessageRef = useRef(statusMessage);
  // Synchronous ref, as on setFocusAnnouncement above: the announcer
  // guard must see a direct status write the moment it is made, not
  // once React gets around to rendering it on a slow machine.
  const setStatusMessage = useCallback<Dispatch<SetStateAction<string>>>((update) => {
    const next =
      typeof update === 'function' ? (update as (previous: string) => string)(statusMessageRef.current) : update;
    statusMessageRef.current = next;
    setStatusMessageState(next);
  }, []);
  // One shared announcer for navigation and editor status messages: a
  // fresh message is set after a short delay (so it lands after any
  // focus move), and a repeated message clears the region first so it
  // announces every time, which a plain setStatusMessage cannot do
  // (see status-announcer.ts).
  const announceStatusRef = useRef<StatusAnnouncer | null>(null);
  if (announceStatusRef.current === null) {
    // In Focus Mode the status bar is hidden (display: none), so a live
    // region inside it would never be announced: route the shared
    // announcer to the always-mounted focus-announcement region instead.
    // Cut/copy/paste confirmations were silent in Focus Mode for exactly
    // this reason. The reader tells the announcer what the routed region
    // holds now, so a pending announcement never overwrites a newer
    // status write that landed during its delay (see status-announcer.ts).
    announceStatusRef.current = createStatusAnnouncer(
      (update) => {
        if (focusModeRef.current) setFocusAnnouncement(update);
        else setStatusMessage(update);
      },
      () => (focusModeRef.current ? focusAnnouncementRef.current : statusMessageRef.current),
    );
  }
  const announceStatus = announceStatusRef.current;
  // Save confirmations (Grid and spreadsheet saved / already saved /
  // cannot save) use the polite confirmation announcer — cleared
  // immediately, set after ~450 ms — in its own always-mounted
  // region below, not the 50 ms status announcer: handleCommand
  // cancels a pending status announcement at the start of every
  // command (so a second Ctrl+S could cancel the first save's
  // confirmation), the status announcer's stale-write guard drops
  // its message when another status write lands in the delay, and
  // 50 ms races the focused cell's readout. The region renders as
  // the first child of the tabpanel article — inside main content,
  // like the heard Grid/spreadsheet delete confirmations, but
  // outside the Cognitive Tools workspace, so a Grid saved while
  // Notes and Files is showing still announces — a live region
  // inside the hidden workspace would never be spoken. See the
  // region's render site for the placement history.
  const { confirmationMessage: saveConfirmationMessage, announceConfirmation: announceSaveConfirmation } =
    useConfirmationAnnouncer();
  const focusAnnouncementTimer = useRef<ReturnType<typeof setTimeout>>();
  const announceFocusMode = (message: string) => {
    // Delay past the focus move in toggleFocusMode: a live-region update
    // landing in the same tick as a focus change is announced only
    // sometimes, because the screen reader is busy announcing the new
    // focus. The region stays mounted (see the render below), so this is
    // a text change on an existing region, which announces every time.
    clearTimeout(focusAnnouncementTimer.current);
    focusAnnouncementTimer.current = setTimeout(() => setFocusAnnouncement(message), 50);
  };
  useEffect(
    () => () => {
      announceStatusRef.current?.cancel();
      clearTimeout(focusAnnouncementTimer.current);
    },
    [],
  );
  const [selectedTab, setSelectedTab] = useState('notes-files');
  const [contextMenu, setContextMenu] = useState<ContextMenuRequest | null>(null);
  /**
   * The library entry clipboard for the Notes and Files and Notebooks
   * grids, mirroring the Organize Library dialog's model: a cut entry is
   * moved when pasted, a copied entry is duplicated, and a copy stays on
   * the clipboard for repeated pastes. Unlike the dialog, the grids
   * apply immediately — nothing here is staged. The clipboard also
   * records the library the item was cut or copied from, so pasting
   * after switching libraries can still find it: the source library's
   * folder is where the files live, not the library now open.
   */
  const [entryClipboard, setEntryClipboard] = useState<{
    mode: 'cut' | 'copy';
    path: string;
    libraryPath: string;
  } | null>(null);
  const entryClipboardRef = useRef(entryClipboard);
  entryClipboardRef.current = entryClipboard;
  /**
   * The last entry paste, so Ctrl+Z in the Notes and Files or Notebooks
   * grid can reverse it: a cut moves back, a copy's duplicate is
   * removed. One step only, replaced by a newer paste, cleared when
   * undone or when the library closes. Paste itself is new in 1.9.30,
   * so this undo never existed before — it is the minimal wiring for
   * the Ctrl+Z the grids never had.
   */
  const lastEntryPasteRef = useRef<{
    mode: 'cut' | 'copy';
    sourcePath: string;
    destinationPath: string;
    name: string;
  } | null>(null);
  const [deleteLibraryTarget, setDeleteLibraryTarget] = useState<{ name: string; path: string; permanent: boolean } | null>(null);
  const [deleteGuard, setDeleteGuard] = useState<{
    path: string;
    name: string;
    kind: 'note' | 'notebook';
    permanent: boolean;
    taskCount: number;
  } | null>(null);
  const [pinnedTabs, setPinnedTabs] = useState<Set<string>>(() => new Set());
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [recentLibraries, setRecentLibraries] = useState<RecentLibrary[]>([]);
  const [openNotes, setOpenNotes] = useState<OpenNote[]>([]);
  const [tasks, setTasks] = useState<VaultTask[]>([]);
  const [links, setLinks] = useState<VaultLink[]>([]);
  const [brokenLinkFilter, setBrokenLinkFilter] = useState<string | null>(null);
  const [bookmarks, setBookmarks] = useState<VaultBookmark[]>([]);
  const [favorites, setFavorites] = useState<VaultFavorite[]>([]);
  const [pendingBookmarkAnchor, setPendingBookmarkAnchor] = useState<{
    path: string;
    anchor: BookmarkAnchor;
    nonce: number;
    /** The bookmark's user-chosen name, for the jump announcement. */
    name?: string;
    /** The bookmark's display name, for a jump-to-next announcement. */
    announceName?: string;
  } | null>(null);
  // The last bookmark jump that landed, so switching views after it (or
  // resuming) does not yank the reader back to the saved reading
  // position instead of the bookmarked place. Consumed once by the
  // resume effect, and forgotten when the note is left, so reopening
  // the note resumes normally.
  const bookmarkJumpRef = useRef<{ path: string; anchor: BookmarkAnchor } | null>(null);
  // The heading the reader is on in the current note, and the debounce
  // for writing it as the saved reading position — lifted out of the
  // tracking effect so a bookmark landing, which happens outside that
  // effect, can record the place directly, and so the write still
  // happens when the reader leaves the note from edit mode, where the
  // tracker does not run. The place is recorded together with the
  // position: while its heading is still on screen, a scroll keeps it
  // instead of overwriting it with the scroll-geometry heading (see
  // readingPlaceIfVisible).
  const readingPositionRef = useRef<{ path: string; heading: string; occurrence: number } | null>(null);
  const readingPositionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readerPlaceRef = useRef<{ path: string; heading: string; occurrence: number } | null>(null);
  const saveReadingPositionNow = (position: {
    path: string;
    heading: string;
    occurrence: number;
  }) => {
    void window.a11yNotebook?.vault
      ?.setReadingPosition?.(position.path, { heading: position.heading, occurrence: position.occurrence })
      .catch(() => undefined);
  };
  const recordReadingPosition = (path: string, heading: string, occurrence: number) => {
    const next = { path, heading, occurrence };
    const prev = readingPositionRef.current;
    readerPlaceRef.current = next;
    if (prev && prev.path === path && prev.heading === heading && prev.occurrence === occurrence) return;
    readingPositionRef.current = next;
    if (readingPositionTimerRef.current) clearTimeout(readingPositionTimerRef.current);
    readingPositionTimerRef.current = setTimeout(() => {
      readingPositionTimerRef.current = null;
      const last = readingPositionRef.current;
      if (last) saveReadingPositionNow(last);
    }, 600);
  };
  const flushReadingPosition = (path: string) => {
    if (readingPositionTimerRef.current) {
      clearTimeout(readingPositionTimerRef.current);
      readingPositionTimerRef.current = null;
    }
    const last = readingPositionRef.current;
    if (last && last.path === path) saveReadingPositionNow(last);
  };
  // The { heading, occurrence } of the heading at or before `element`
  // in the reading view — the rendered heading text, the form the
  // tracker stores — for recording where the reader is from DOM focus
  // or the document selection. The occurrence counts same-text headings
  // the way the resume matches them, so a repeated heading reopens on
  // the same one.
  const headingPositionForElement = (
    container: HTMLElement,
    element: HTMLElement,
  ): { heading: string; occurrence: number } | null => {
    const target = headingAtElement(container, element);
    if (!target) return null;
    const heading = target.textContent?.trim() ?? '';
    if (!heading) return null;
    const wanted = normalizeHeadingText(heading);
    const headings = [...container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
    let occurrence = 0;
    for (const candidate of headings) {
      if (candidate === target) break;
      if (normalizeHeadingText(candidate.textContent?.trim() ?? '') === wanted) occurrence += 1;
    }
    return { heading, occurrence };
  };
  // The recorded place, when its heading is still on screen: the reader
  // is still there, even when the heading sits below the top of the
  // viewport — a bookmarked heading near the end of a note never
  // reaches the top, so the scroll geometry would report the section
  // before it instead. Null when the heading has scrolled off screen
  // (the reader moved on) or the note changed, so the scroll geometry
  // takes over.
  const readingPlaceIfVisible = (
    container: HTMLElement,
    path: string,
  ): { heading: string; occurrence: number } | null => {
    const place = readerPlaceRef.current;
    if (!place || place.path !== path) return null;
    const headings = [...container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
    const wanted = normalizeHeadingText(place.heading);
    const matches = headings.filter(
      (heading) => normalizeHeadingText(heading.textContent?.trim() ?? '') === wanted,
    );
    const target = matches[place.occurrence] ?? matches[0];
    if (!target) return null;
    const rect = target.getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= window.innerHeight) return null;
    return { heading: place.heading, occurrence: place.occurrence };
  };
  // Record the heading a bookmark jump landed on as the reading
  // position, so reopening resumes there. The landing is recorded
  // directly — not left to the scroll tracker — because the jumped-to
  // heading can sit below the top of the viewport (near the end of the
  // note), where the scroll geometry would report the section before it
  // instead. A reading-mode landing records the rendered heading it
  // focused; an edit-mode landing has no rendered heading, so it
  // records the anchor's heading from the source.
  const recordJumpLanding = (
    path: string,
    content: string,
    isHtml: boolean,
    anchor: BookmarkAnchor,
    target?: HTMLElement | null,
  ) => {
    const container = annotationTools.documentRef.current;
    if (target && container) {
      const position = headingPositionForElement(container, target);
      if (position) {
        recordReadingPosition(path, position.heading, position.occurrence);
        return;
      }
    }
    const jumpHeading = readingJumpHeading(content, isHtml, anchor);
    if (jumpHeading) recordReadingPosition(path, jumpHeading.text, jumpHeading.occurrence);
  };
  // The reader's document selection while the bookmark naming dialog
  // is open: the dialog destroys it (see restoreDocumentSelection), so
  // it is captured before the dialog opens and put back when the dialog
  // closes, whether the bookmark was saved or the naming was cancelled.
  // Null when the reading position lives in a textarea caret instead
  // (plain-source edit mode), which survives focus changes on its own.
  const bookmarkSelectionRef = useRef<CapturedSelection | null>(null);
  // A bookmark saved, removed, or toggled after a library bookmarks
  // fetch started is newer than the fetched list: applying that fetch
  // would drop it from the list (and from Ctrl+Alt+J) even though the
  // change succeeded. The fetch only applies when nothing changed
  // meanwhile — see the [vault] effect and refreshLinkIndex.
  const bookmarksGenerationRef = useRef(0);
  // A favorite saved, removed, or updated after a library favorites
  // fetch started is newer than the fetched list: applying that fetch
  // would drop it from the list even though the change succeeded. The
  // fetch only applies when nothing changed meanwhile — see the
  // [vault] effect and refreshLinkIndex.
  const favoritesGenerationRef = useRef(0);
  // Fallback undo: one recorded edit history per open note, so undo works
  // even when the textarea's native undo stack is unavailable.
  const editHistoriesRef = useRef(new Map<string, EditHistory>());
  const noteSnapshotsRef = useRef(new Map<string, EditSnapshot>());
  /**
   * Drop the fallback history for a note whose content was replaced
   * from outside the edit flow (an external reload, or a conflict
   * resolved with the disk version): the recorded snapshots no longer
   * chain to the current content, so undoing them would resurrect
   * stale content over newer content.
   */
  const invalidateEditHistory = (id: string) => {
    editHistoriesRef.current.delete(id);
    noteSnapshotsRef.current.delete(id);
    purgeTimelineNote(undoTimelineRef.current, id);
    setHistoryVersion((version) => version + 1);
  };
  /**
   * Bring the fallback snapshot up to content changed by an app action
   * that carries its own undo path (a task toggle, a reminder
   * completion): no history entry is added, but later undos must chain
   * from the new content instead of the stale snapshot.
   */
  const resyncEditSnapshot = (id: string, content: string) => {
    noteSnapshotsRef.current.set(id, {
      content,
      selectionStart: content.length,
      selectionEnd: content.length,
    });
  };
  // Undoable task toggles, newest last. A toggle writes straight to its
  // note file and never enters the note edit history, so without this
  // stack Edit Undo / Ctrl+Z could not reverse an accidental check-off.
  const taskToggleUndoRef = useRef<
    Array<{ path: string; line?: number; taskId?: string; htmlTask: boolean; completeBefore: boolean }>
  >([]);
  // Redo stack for undone toggles, newest last; cleared by any new toggle.
  const taskToggleRedoRef = useRef<typeof taskToggleUndoRef.current>([]);
  // One chronological timeline across edits and toggles: Edit Undo pops
  // the most recent action whatever its kind, instead of draining the
  // edit stack before ever reaching a newer toggle.
  const undoTimelineRef = useRef(createUndoTimeline());
  const [, setHistoryVersion] = useState(0);
  const [taskTabOpen, setTaskTabOpen] = useState(false);
  const [reminderTabOpen, setReminderTabOpen] = useState(false);
  // Closed-app reminder wake focus: the main process records the
  // earliest-due reminder when a wake launch fires, and the renderer
  // reads it once on launch (see the wake focus effects below).
  const [wakeFocus, setWakeFocus] = useState<{ libraryPath: string; reminderId: string } | null>(null);
  const [pendingWakeFocusId, setPendingWakeFocusId] = useState<string | null>(null);
  // A task or reminder opened from a search result: the view to show and
  // the row to focus once it has rendered. Appointments open through a
  // request to the calendar screen instead (it owns its data).
  const [pendingSearchFocus, setPendingSearchFocus] = useState<{
    tab: 'tasks' | 'reminders';
    id: string;
    announce: string;
  } | null>(null);
  const [openAppointmentRequest, setOpenAppointmentRequest] = useState<{ id: string; nonce: number } | null>(null);
  const [calendarTabOpen, setCalendarTabOpen] = useState(false);
  const [assetTabOpen, setAssetTabOpen] = useState(false);
  const [assetInitialPath, setAssetInitialPath] = useState<string | undefined>();
  const [assetDirty, setAssetDirty] = useState(false);
  const [assetBusy, setAssetBusy] = useState(false);
  const [assetSelectionVersion, setAssetSelectionVersion] = useState(0);
  const [assetCreationVersion, setAssetCreationVersion] = useState(0);
  const [rootAssetsMoveOpen, setRootAssetsMoveOpen] = useState(false);
  const rootMoveCompletedRef = useRef(false);
  const [quickTaskStep, setQuickTaskStep] = useState<'library' | 'task' | null>(null);
  type LinkDialogState =
    | { mode: 'add'; notebookPath: string; initialUrl: string; guidance?: string }
    | { mode: 'edit'; path: string; title: string; url: string };
  const [linkDialog, setLinkDialog] = useState<LinkDialogState | null>(null);
  const [dictationActive, setDictationActive] = useState(false);
  const [dictationMuted, setDictationMuted] = useState(false);
  const [transcriptionModelChoiceOpen, setTranscriptionModelChoiceOpen] = useState(false);
  // Why the model chooser is asking again, when it is: a saved choice
  // whose model never downloaded re-opens the chooser instead of
  // dictating with a model that is not there.
  const [transcriptionModelChoiceNotice, setTranscriptionModelChoiceNotice] = useState<string | null>(null);
  // The transcription model the user has (re)confirmed in this session:
  // picked in the model chooser since this library's settings loaded.
  // A confirmed choice is trusted without asking again even though its
  // files have not downloaded yet — the download happens at transcribe
  // time, and a session that ends before any transcription (microphone
  // denied, note closed) is not a reason to ask again. Without this,
  // the blocked-microphone retry (choose a model, microphone denied,
  // Cancel, Alt+Ctrl+D) would open the chooser instead of retrying the
  // microphone, breaking the blocked dialog's "no model choice again"
  // promise. A choice saved only in an earlier session stays
  // unconfirmed, so the re-ask still fires for it; a model picked in
  // Settings never confirms it, and a failed download clears it.
  const transcriptionModelConfirmedRef = useRef<TranscriptionModelOption['id'] | null>(null);
  // A dictation recording whose transcription failed: kept, with the
  // note it was dictated into, so Retry transcription can re-run it
  // without speaking again.
  const dictationFailedRecordingRef = useRef<{
    recording: FinishedRecording;
    modelId: TranscriptionModelOption['id'];
    noteId: string | null;
  } | null>(null);
  const [dictationTranscribeFailed, setDictationTranscribeFailed] = useState<{
    kind: DictationTranscribeFailureKind;
    detail: string;
  } | null>(null);
  // The latest open notes, for insertion paths that run long after the
  // render that started them: dictation transcription finishes minutes
  // after recording started, so reading content from that render's
  // closure would overwrite anything typed in the meantime.
  const openNotesRef = useRef(openNotes);
  openNotesRef.current = openNotes;
  // The model the blocked-microphone dialog retries with: the model was
  // already chosen (and saved in settings), so Retry never asks again.
  const [dictationMicBlockedModel, setDictationMicBlockedModel] = useState<
    TranscriptionModelOption['id'] | null
  >(null);
  // The microphone picker: open when dictation starts with more than
  // one microphone available and none chosen yet. The model the picker
  // is choosing a microphone for, so the pick can start that dictation.
  const [microphoneChoiceOpen, setMicrophoneChoiceOpen] = useState(false);
  const [microphoneChoiceDevices, setMicrophoneChoiceDevices] = useState<MicrophoneDevice[]>([]);
  const dictationMicrophonePendingRef = useRef<TranscriptionModelOption['id'] | null>(null);
  const [audioNoteRecording, setAudioNoteRecording] = useState(false);
  const [transcribingAudio, setTranscribingAudio] = useState(false);
  const dictationRecorderRef = useRef<AudioRecorder | null>(null);
  const dictationTranscriberRef = useRef<LocalTranscriber | null>(null);
  const dictationStartPendingRef = useRef(false);
  /** Set when this session moved the saved model smaller → larger (see migrateSmallerModelToLarger): transcribeRecording announces the move with the inserted result. */
  const dictationModelMigratedRef = useRef(false);
  // The note the active dictation session belongs to: leaving it (note
  // closed, another note or view, reading mode, focus out of the text
  // field) ends the session, so the session can only ever write into
  // the note it started in.
  const dictationNoteIdRef = useRef<string | null>(null);
  const audioNoteRecorderRef = useRef<AudioRecorder | null>(null);
  const transcribePendingRef = useRef<string | null>(null);
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [taskCreateError, setTaskCreateError] = useState('');
  const [taskCreating, setTaskCreating] = useState(false);
  // A task started from a grid context menu carries its selection with
  // it: the selected item becomes the dialog's initial association.
  // It is cleared when the dialog closes, so a later task never
  // inherits a stale selection.
  const [taskInitialOption, setTaskInitialOption] = useState<TaskAssociationOption | undefined>(undefined);
  const [switchingVault, setSwitchingVault] = useState(false);
  const switchingRef = useRef(false);
  const vaultGenerationRef = useRef(0);
  const vaultPathRef = useRef(vault?.path);
  vaultPathRef.current = vault?.path;
  const updateNoteContent = (id: string, content: string, kind?: string) => {
    if (switchingRef.current) return;
    const note = openNotes.find((item) => item.id === id);
    if (note && note.content !== content) {
      // Typed field values belong to the text they were typed against:
      // any content edit drops them rather than baking a stale value
      // into a shifted field.
      delete templateFieldValuesRef.current[note.path];
      const textarea = editorRef.current;
      const caret =
        textarea && document.activeElement === textarea ? (textarea.selectionStart ?? content.length) : content.length;
      const before: EditSnapshot = noteSnapshotsRef.current.get(id) ?? {
        content: note.content,
        selectionStart: caret,
        selectionEnd: caret,
      };
      const after: EditSnapshot = {
        content,
        selectionStart: caret,
        selectionEnd: textarea && document.activeElement === textarea ? (textarea.selectionEnd ?? caret) : caret,
      };
      const editKind = kind ?? (Math.abs(content.length - before.content.length) <= 2 ? 'typing' : 'edit');
      const history = editHistoriesRef.current.get(id) ?? createEditHistory();
      const next = recordEdit(history, before, after, editKind, Date.now());
      if (next !== history) {
        editHistoriesRef.current.set(id, next);
        setHistoryVersion((version) => version + 1);
        // A new undo step joins the timeline (a coalesced typing burst
        // adds no step, so it adds no token); any new action clears redo.
        if (next.past.length > history.past.length) {
          recordTimelineAction(undoTimelineRef.current, { kind: 'edit', noteId: id });
        } else {
          undoTimelineRef.current.redo = [];
        }
      }
      noteSnapshotsRef.current.set(id, after);
    }
    setOpenNotes((items) => items.map((note) => (note.id === id ? { ...note, content } : note)));
  };

  /**
   * Append an attachment reference to the end of a note, for the
   * reading-mode attach flow (no editor caret to insert at). The note
   * becomes unsaved, like any other edit, so autosave persists it.
   */
  const appendAttachmentToNote = (id: string, reference: string) => {
    const note = openNotes.find((item) => item.id === id);
    if (!note || switchingRef.current) return;
    const separator = note.content === '' ? '' : note.content.endsWith('\n') ? '\n' : '\n\n';
    updateNoteContent(id, `${note.content}${separator}${reference}\n`, 'edit');
  };

  /** Apply one recorded undo/redo step to the given note. Returns false when it has none. */
  const applyEditHistoryFor = (noteId: string, direction: 'undo' | 'redo'): boolean => {
    const note = openNotes.find((item) => item.id === noteId);
    const history = note ? editHistoriesRef.current.get(note.id) : undefined;
    if (note && history) {
      const textarea = editorRef.current;
      const snapshot = noteSnapshotsRef.current.get(note.id);
      // Defense in depth: if the recorded snapshot no longer matches
      // the displayed content, the chain is broken (a writer bypassed
      // the history). Refuse the step and drop the history rather than
      // restore stale content over newer content.
      if (snapshot && snapshot.content !== note.content) {
        invalidateEditHistory(note.id);
        return false;
      }
      const current: EditSnapshot = noteSnapshotsRef.current.get(note.id) ?? {
        content: note.content,
        selectionStart: textarea?.selectionStart ?? note.content.length,
        selectionEnd: textarea?.selectionEnd ?? note.content.length,
      };
      const result = direction === 'undo' ? undoEdit(history, current) : redoEdit(history, current);
      if (result) {
        editHistoriesRef.current.set(note.id, result.history);
        noteSnapshotsRef.current.set(note.id, result.snapshot);
        setHistoryVersion((version) => version + 1);
        setOpenNotes((items) =>
          items.map((item) => (item.id === note.id ? { ...item, content: result.snapshot.content } : item)),
        );
        // Caret restore only applies to the active note's editor; an
        // undone edit in another open note still shows as unsaved there.
        if (note.id === selectedTab) {
          requestAnimationFrame(() => {
            const editor = editorRef.current;
            if (editor && document.activeElement === editor) {
              try {
                editor.setSelectionRange(result.snapshot.selectionStart, result.snapshot.selectionEnd);
              } catch {
                // Caret restore is best-effort; the content is restored regardless.
              }
            }
          });
        }
        setStatusMessage(direction === 'undo' ? 'Undid the last edit.' : 'Redid the edit.');
        return true;
      }
    }
    return false;
  };

  const stepEditHistory = async (direction: 'undo' | 'redo') => {
    // The timeline owns the order: the most recent action wins, whether
    // it was a note edit or a task toggle. A token for another open note
    // applies to that note in place (its tab shows the unsaved change).
    const timeline = undoTimelineRef.current;
    const token = direction === 'undo' ? takeTimelineUndo(timeline) : takeTimelineRedo(timeline);
    if (token) {
      if (token.kind === 'edit') {
        if (applyEditHistoryFor(token.noteId, direction)) {
          if (direction === 'undo') completeTimelineUndo(timeline, token);
          else completeTimelineRedo(timeline, token);
          return;
        }
      } else {
        const result = direction === 'undo' ? await undoLastTaskToggle() : await redoLastTaskToggle();
        if (result === 'kept') {
          if (direction === 'undo') restoreTimelineUndo(timeline, token);
          else restoreTimelineRedo(timeline, token);
          return;
        }
        if (result === 'done') {
          if (direction === 'undo') completeTimelineUndo(timeline, token);
          else completeTimelineRedo(timeline, token);
          return;
        }
        if (result === 'dropped') return;
        // 'none' means the toggle stack desynced from the timeline;
        // fall through to the native undo below like an empty timeline.
      }
    }
    // No timeline token: fall back to the native undo so fields outside
    // the note editor keep their standard behavior.
    try {
      document.execCommand(direction);
    } catch {
      // No native undo target (e.g. a non-editor view with nothing to undo).
    }
  };

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y are reserved native editing keys: the
  // Edit menu's native roles own them while the menu is active, and they
  // can never be command shortcuts. When a keypress does reach the
  // renderer (for example while the native menu is disabled), the
  // timeline owns it when it has a step; otherwise it falls through to
  // the native undo untouched. The commands remain the always-available
  // path via the command palette.
  const stepEditHistoryRef = useRef(stepEditHistory);
  stepEditHistoryRef.current = stepEditHistory;
  // The latest undo-last-paste closure; assigned beside runLibraryPaste.
  const undoLastEntryPasteRef = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      const direction =
        key === 'z' && !event.shiftKey ? 'undo' : key === 'z' || key === 'y' ? 'redo' : null;
      if (!direction) return;
      const target = event.target instanceof Element ? event.target : null;
      // A cut or copy just pasted in the Notes and Files or Notebooks
      // grid owns Ctrl+Z there: it reverses that paste (move back, or
      // delete the duplicate) instead of reaching the note-edit
      // timeline. There is no redo for a paste.
      if (
        direction === 'undo' &&
        lastEntryPasteRef.current &&
        !document.querySelector('[role="dialog"], [role="alertdialog"]') &&
        target?.closest('.details-view')
      ) {
        event.preventDefault();
        void undoLastEntryPasteRef.current();
        return;
      }
      // The spreadsheet grid owns Ctrl+Z/Y while its cells have focus:
      // grid cells are not editable, so native undo is a no-op there,
      // and the timeline must not swallow the key to undo a note edit
      // elsewhere. The grid announces when it has nothing to undo.
      if (target?.closest('table[role="grid"]')) return;
      const timeline = undoTimelineRef.current;
      if ((direction === 'undo' ? timeline.undo.length : timeline.redo.length) === 0) return;
      // Inside the note editor, the timeline always owns Ctrl+Z/Y.
      if (editorRef.current && event.target === editorRef.current) {
        event.preventDefault();
        void stepEditHistoryRef.current(direction);
        return;
      }
      // Outside the editor, route to the timeline only where native undo
      // is a no-op: task checkboxes, buttons, grid cells, and other
      // non-editable targets. Text fields keep their native undo, and an
      // open dialog keeps its own keyboard behavior.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (
        target?.closest(
          'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [contenteditable="true"], [role="textbox"]',
        )
      )
        return;
      event.preventDefault();
      void stepEditHistoryRef.current(direction);
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, []);
  const [taskStatusFilter, setTaskStatusFilter] = useState<'all' | 'open' | 'done'>('open');
  const [taskDueFilter, setTaskDueFilter] = useState<'any' | 'today' | 'overdue' | 'upcoming'>('any');
  const [taskPriorityFilter, setTaskPriorityFilter] = useState('all');
  const [taskScheduleDialog, setTaskScheduleDialog] = useState<VaultTask | null>(null);
  const [citationDialog, setCitationDialog] = useState<'generator' | 'bibliography' | null>(null);
  const [taskPriorityDialog, setTaskPriorityDialog] = useState<VaultTask | null>(null);
  const [taskLinks, setTaskLinks] = useState<TaskLink[]>([]);
  const [dismissedTaskAutoLinks, setDismissedTaskAutoLinks] = useState<string[]>([]);
  const [dismissedTaskAutoLinksLoaded, setDismissedTaskAutoLinksLoaded] = useState(false);
  const [taskLinkDialog, setTaskLinkDialog] = useState<{ task: VaultTask; kind: TaskLinkKind } | null>(null);
  const [taskNotebookFilter, setTaskNotebookFilter] = useState('all');
  const [dueAscending, setDueAscending] = useState(true);
  const [priorityAscending, setPriorityAscending] = useState(true);
  const [taskSort, setTaskSort] = useState<'due' | 'priority'>('due');
  const [treeSelection, setTreeSelection] = useState<string | null>(null);
  const [selectedNotebookPath, setSelectedNotebookPath] = useState<string>();
  const [relocatingPath, setRelocatingPath] = useState<string>();
  const [searchResults, setSearchResults] = useState<VaultSearchResult[]>([]);
  // The Tags list shows the current notebook only; suggestions in
  // the metadata dialog still draw on the whole library.
  const [tags, setTags] = useState<string[]>([]);
  const [libraryTags, setLibraryTags] = useState<string[]>([]);
  const selectedNotebookPathRef = useRef(selectedNotebookPath);
  selectedNotebookPathRef.current = selectedNotebookPath;
  const tagsRefreshSequenceRef = useRef(0);
  const refreshTags = useCallback(async () => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge) return;
    // Notebook switches and saves can refresh in quick succession; a
    // slower earlier answer must not overwrite the newer list.
    const sequence = (tagsRefreshSequenceRef.current += 1);
    const [notebookTags, allTags] = await Promise.all([
      bridge.getTags(selectedNotebookPathRef.current ?? ''),
      bridge.getTags(),
    ]);
    if (sequence !== tagsRefreshSequenceRef.current) return;
    // Keep the existing arrays when nothing changed: refreshes fire
    // on every library change, and a fresh array each time would
    // re-render the whole app — enough to disturb a reading-view
    // selection being restored after a dialog closes.
    const sameTags = (current: string[], next: string[]) =>
      current.length === next.length && current.every((tag, index) => tag === next[index]);
    setTags((current) => (sameTags(current, notebookTags) ? current : notebookTags));
    setLibraryTags((current) => (sameTags(current, allTags) ? current : allTags));
  }, []);
  const [metadataIndex, setMetadataIndex] = useState<Record<string, string[]>>({});
  const [searchFilters, setSearchFilters] = useState<Omit<VaultSearchQuery, 'text'>>({});
  const [searchScope, setSearchScope] = useState<SearchScope>(() => {
    try {
      const stored = window.localStorage.getItem('a11y-notebook.search-scope');
      return stored === 'current' ? 'current' : 'library';
    } catch {
      return 'library';
    }
  });
  const [settings, setSettings] = useState<NotebookSettings>(DEFAULT_SETTINGS);
  // The latest settings for settings saves to build on: a save that runs
  // after another save must start from the state that save left, not
  // from the render its caller closed over (see persistSettings).
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [settingsLoadFailed, setSettingsLoadFailed] = useState(false);
  const [settingsVaultPath, setSettingsVaultPath] = useState<string>();
  const [securityEnabled, setSecurityEnabled] = useState(false);
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [securityLocked, setSecurityLocked] = useState(false);
  const navigationHistoryRef = useRef<NavigationHistoryState>(emptyNavigationHistory());

  // Per-library view state, kept in memory for the session: switching away
  // from a library snapshots its open notes, selected tab, notebook, and
  // open task/reminder/calendar tabs, and switching back restores them.
  // Nothing is persisted, so a fresh launch still lands on Notebooks.
  // Unsaved notes block switching, so restored notes are always the saved
  // content; unreadable or locked notes simply stay closed on return.
  interface LibraryUiState {
    openNotePaths: string[];
    selectedTab: string;
    selectedNotebookPath?: string;
    taskTabOpen: boolean;
    reminderTabOpen: boolean;
    calendarTabOpen: boolean;
    pinnedTabs: string[];
  }
  const libraryUiStatesRef = useRef(new Map<string, LibraryUiState>());

  // Keep the current library's snapshot live as the user works, so
  // switching back restores where they were working, not the Libraries
  // picker they switched from: the picker screen itself never overwrites
  // a snapshot. The switch itself only reads the snapshot.
  useEffect(() => {
    if (!vault || selectedTab === 'libraries') return;
    libraryUiStatesRef.current.set(vault.path, {
      openNotePaths: openNotes.map((note) => note.path),
      selectedTab,
      selectedNotebookPath,
      taskTabOpen,
      reminderTabOpen,
      calendarTabOpen,
      pinnedTabs: [...pinnedTabs],
    });
  }, [vault, openNotes, selectedTab, selectedNotebookPath, taskTabOpen, reminderTabOpen, calendarTabOpen, pinnedTabs]);

  // Cross-restart reopen landing: when no in-session snapshot exists,
  // restore the last notebook recorded in this library's settings, so
  // reopening lands on that notebook's Notes and Files. Returns true
  // when a notebook was restored. Anything missing, deleted, or renamed
  // falls through to the caller's landing, unchanged.
  const restorePersistedNotebook = useCallback(async (opened: VaultInfo, generation: number): Promise<boolean> => {
    let lastNotebookPath: string | undefined;
    try {
      lastNotebookPath = (await window.a11yNotebook?.vault.getSettings?.())?.lastNotebookPath;
    } catch {
      return false;
    }
    if (!lastNotebookPath) return false;
    const notebook = findEntry(opened.entries, lastNotebookPath);
    if (notebook?.kind !== 'notebook') return false;
    // A second switch mid-read must not apply stale state to the new library.
    if (generation !== vaultGenerationRef.current || vaultPathRef.current !== opened.path) return false;
    setTreeSelection(lastNotebookPath);
    setSelectedNotebookPath(lastNotebookPath);
    setSelectedTab('notes-files');
    return true;
  }, []);

  const restoreLibraryUiState = useCallback(async (opened: VaultInfo) => {
    const snapshot = libraryUiStatesRef.current.get(opened.path);
    const generation = vaultGenerationRef.current;
    if (!snapshot) {
      await restorePersistedNotebook(opened, generation);
      return;
    }
    const bridge = window.a11yNotebook?.vault;
    const restored: OpenNote[] = [];
    if (bridge?.readNote) {
      for (const notePath of snapshot.openNotePaths) {
        const entry = findEntry(opened.entries, notePath);
        if (!entry || entry.kind !== 'note' || !isManagedEntry(entry)) continue;
        try {
          const loaded = await bridge.readNote(notePath);
          const content = /\.html?$/i.test(notePath) ? sanitizeNoteHtml(loaded, notePath) : loaded;
          restored.push({
            id: notePath,
            path: notePath,
            title: entry.name.replace(/\.(?:md|html|htm|txt)$/i, ''),
            content,
            saved: content,
          });
        } catch {
          // Unreadable or locked notes simply stay closed on return.
        }
      }
    }
    // A second switch mid-restore must not apply stale state to the new library.
    if (generation !== vaultGenerationRef.current || vaultPathRef.current !== opened.path) return;
    if (restored.length) setOpenNotes(restored);
    setTaskTabOpen(snapshot.taskTabOpen);
    setReminderTabOpen(snapshot.reminderTabOpen);
    setCalendarTabOpen(snapshot.calendarTabOpen);
    setPinnedTabs(
      new Set(
        snapshot.pinnedTabs.filter(
          (id) =>
            restored.some((note) => note.id === id) ||
            (id === 'tasks' && snapshot.taskTabOpen) ||
            (id === 'reminders' && snapshot.reminderTabOpen) ||
            (id === 'calendar' && snapshot.calendarTabOpen),
        ),
      ),
    );
    const tabAvailable =
      NAVIGATION_SCREENS.some((screen) => screen.id === snapshot.selectedTab) ||
      (snapshot.selectedTab === 'tasks' && snapshot.taskTabOpen) ||
      (snapshot.selectedTab === 'reminders' && snapshot.reminderTabOpen) ||
      (snapshot.selectedTab === 'calendar' && snapshot.calendarTabOpen) ||
      restored.some((note) => note.id === snapshot.selectedTab);
    if (tabAvailable) setSelectedTab(snapshot.selectedTab);
    if (snapshot.selectedNotebookPath) {
      const notebook = findEntry(opened.entries, snapshot.selectedNotebookPath);
      if (notebook?.kind === 'notebook') setSelectedNotebookPath(snapshot.selectedNotebookPath);
    }
  }, [restorePersistedNotebook]);

  // Save settings only when the last load succeeded: after a failed load
  // the in-memory settings are defaults, and persisting them would
  // overwrite the stored settings file. Returns false when blocked.
  //
  // Saves run through one queue, in the order they started, and each
  // save builds its next settings from the settings the save ahead of
  // it left — never from a snapshot captured before that save. Two
  // overlapping saves used to apply in completion order, so a snapshot
  // captured before a later choice could land after it and wipe that
  // choice, in memory and on disk: choosing a transcription model while
  // the library was still seeding its built-in templates (or recording
  // the last notebook) lost the model, and the next Alt+Ctrl+D opened
  // the model chooser again instead of retrying the microphone. The
  // queue alone did not close that hole: a queued save runs before
  // React re-renders with the previous save's settings, so building on
  // the rendered state still built on the pre-save snapshot. The
  // persister keeps the chain itself, updated synchronously inside the
  // queue (see settings-persist.ts). A failed save never blocks the
  // saves behind it.
  const settingsPersisterRef = useRef<SettingsPersister | null>(null);
  if (!settingsPersisterRef.current) {
    settingsPersisterRef.current = createSettingsPersister({
      getBase: () => settingsRef.current,
      save: (next) => window.a11yNotebook!.vault.saveSettings(next),
      onSaved: (next) => setSettings(next),
    });
  }
  const persistSettings = useCallback(
    async (update: (prev: NotebookSettings) => NotebookSettings): Promise<boolean> => {
      if (settingsLoadFailed) {
        setStatusMessage('Settings did not load, so saving is disabled to protect your stored settings.');
        return false;
      }
      return settingsPersisterRef.current!.persist(update);
    },
    [settingsLoadFailed, setStatusMessage],
  );

  // Record the last notebook in this library's settings as notebooks are
  // selected, so reopening the library after a restart restores it. The
  // write only runs once settings have loaded for this library, so a
  // stale in-memory copy can never overwrite another library's file;
  // navigating back to the Notebooks landing never clears the record,
  // matching the in-session snapshot, which keeps the last notebook too.
  useEffect(() => {
    if (!vault || !selectedNotebookPath || selectedTab === 'libraries') return;
    if (settingsLoadFailed || settingsVaultPath !== vault.path) return;
    if (switchingRef.current) return;
    if (settings.lastNotebookPath === selectedNotebookPath) return;
    void persistSettings((prev) => ({ ...prev, lastNotebookPath: selectedNotebookPath }));
  }, [vault, selectedNotebookPath, selectedTab, settings, settingsVaultPath, settingsLoadFailed, persistSettings]);

  const applyHistoryLocation = (location: NavigationLocation) => {
    if (location.notebookPath) {
      setSelectedNotebookPath(location.notebookPath);
      setTreeSelection(location.notebookPath);
    } else {
      setSelectedNotebookPath(undefined);
    }
    setSelectedTab(location.tab);
    setPendingFocus('main');
  };
  const goBackInHistory = () => {
    const { state, location } = historyGoBack(navigationHistoryRef.current);
    if (!location) {
      setStatusMessage('Nothing to go back to.');
      return;
    }
    navigationHistoryRef.current = state;
    applyHistoryLocation(location);
  };
  const goForwardInHistory = () => {
    const { state, location } = historyGoForward(navigationHistoryRef.current);
    if (!location) {
      setStatusMessage('Nothing to go forward to.');
      return;
    }
    navigationHistoryRef.current = state;
    applyHistoryLocation(location);
  };

  /**
   * Close the sub-section the Notes and Files grid is showing
   * (Alt+LeftArrow): return to the parent notebook's grid with the
   * sub-section row focused. A top-level notebook has no parent to
   * close into, so this reports false and the key falls through to
   * Back in history. The history entry is closed like a step back
   * (see closeSubSectionLocation), so a second Alt+LeftArrow keeps
   * going back instead of re-entering the sub-section just closed.
   * The announcement goes through the existing status live region,
   * the same path other grid actions use.
   */
  const closeSubSection = (): boolean => {
    const child = selectedNotebookPath;
    if (!child || !vault) return false;
    const parent = parentPath(child);
    if (!parent) return false;
    const parentEntry = findEntry(vault.entries, parent);
    if (!parentEntry || parentEntry.kind !== 'notebook') return false;
    const childEntry = findEntry(vault.entries, child);
    navigationHistoryRef.current = closeSubSectionLocation(navigationHistoryRef.current, child, parent);
    setSelectedNotebookPath(parent);
    setSelectedTab('notes-files');
    setTreeSelection(child);
    setPendingGridFocusPath(child);
    setStatusMessage(`Closed ${childEntry?.name ?? baseName(child)}, back in ${parentEntry.name}.`);
    return true;
  };

  // Record browsing locations for Alt+ArrowLeft / Alt+ArrowRight. A
  // location applied by going back or forward equals the entry the
  // history index already points at, and recordLocation treats that
  // as a no-op, so restores never truncate or duplicate the stack.
  useEffect(() => {
    if (!vault || securityLocked) return;
    navigationHistoryRef.current = recordHistoryLocation(navigationHistoryRef.current, {
      tab: selectedTab,
      notebookPath: selectedNotebookPath,
    });
  }, [selectedTab, selectedNotebookPath, vault, securityLocked]);
  const securityLockedRef = useRef(securityLocked);
  securityLockedRef.current = securityLocked;
  const [lockedEditPaths, setLockedEditPaths] = useState<Set<string>>(() => new Set());
  const [encryptedNotePath, setEncryptedNotePath] = useState<string | null>(null);
  const [notePasswordDialog, setNotePasswordDialog] = useState<{
    action: 'encrypt' | 'unlock';
    entry: VaultEntry;
  } | null>(null);
  const [itemDialog, setItemDialog] = useState<ItemDialogRequest | null>(null);
  const [bookmarkNameRequest, setBookmarkNameRequest] = useState<BookmarkNameRequest | null>(null);
  const [organizeOpen, setOrganizeOpen] = useState(false);
  // Opening an item from the Organize dialog closes the dialog, and the
  // dialog's focus restore re-focuses the pre-dialog grid cell — which
  // re-selects that cell's item, overwriting the opened item's selection.
  // Remember the opened path and re-assert it once the dialog has closed.
  const organizeOpenedPathRef = useRef<string | null>(null);
  useEffect(() => {
    if (!organizeOpen && organizeOpenedPathRef.current) {
      const path = organizeOpenedPathRef.current;
      organizeOpenedPathRef.current = null;
      setTreeSelection(path);
    }
  }, [organizeOpen]);
  const [propertiesPath, setPropertiesPath] = useState<string | null>(null);
  const [protectedRequest, setProtectedRequest] = useState<{
    targetPath: string;
    targetName: string;
    blockingPath: string;
    blockingName: string;
    blockingIsTarget: boolean;
    action: ProtectedAction;
  } | null>(null);
  /** A paste held while the Protected dialog asks about its cut source; Unprotect resumes it. */
  const pendingPasteRef = useRef<{ source: string; destination: string } | null>(null);
  const [attachment, setAttachment] = useState<AttachmentPreview | null>(null);
  const [externalFile, setExternalFile] = useState<VaultEntry | null>(null);
  const externalOperationGeneration = useRef(0);
  useEffect(() => {
    externalOperationGeneration.current += 1;
    setExternalFile(null);
  }, [vault?.path, securityLocked]);
  const [imageAlt, setImageAlt] = useState('');
  const [noteAnnotations, setNoteAnnotations] = useState<NoteAnnotation[]>([]);
  const [userTemplates, setUserTemplates] = useState<NoteTemplate[]>([]);
  // The template the New note from template dialog pre-selects (the one
  // activated in the Templates view), and an explicit starting notebook
  // for it: from the Templates view the new note starts at the library
  // root, never inside the Templates folder itself.
  const [initialTemplateId, setInitialTemplateId] = useState<string | undefined>(undefined);
  const [templateInitialNotebookPath, setTemplateInitialNotebookPath] = useState<string | undefined>(undefined);
  const [pendingFocus, setPendingFocus] = useState<FocusTarget | null>(null);
  // A status announcement queued to fire once a pending focus move has
  // landed. A live-region update landing in the same tick as a focus
  // change is announced only sometimes (see status-announcer.ts): the
  // Calendar shortcut used to announce in its keydown handler, before
  // the render and focus move, so on a slow render the update collided
  // with the focus change and Tristen's 1.9.34 retest heard the previous
  // view's name instead of the Calendar. Queueing the announcement here
  // makes it land after the focus move, every time.
  const pendingAnnouncementRef = useRef<string | null>(null);
  // Set when a closed note or file should hand focus back to the Notes and
  // Files grid: the path of the item to focus, or null for the grid's active
  // cell. Undefined means no grid focus is pending.
  const [pendingGridFocusPath, setPendingGridFocusPath] = useState<string | null | undefined>(undefined);
  // Set when a closed library should hand focus to the Libraries grid.
  const [pendingLibraryGridFocus, setPendingLibraryGridFocus] = useState(false);
  // Set when an opened library should hand focus to the Notebooks grid.
  const [pendingNotebooksGridFocus, setPendingNotebooksGridFocus] = useState(false);
  const updater = useUpdater();
  const synchronization = useVaultChanges(
    vault,
    openNotes,
    setOpenNotes,
    setVault,
    setStatusMessage,
    (replacedPath) => invalidateEditHistory(replacedPath),
    pendingNoteSavesRef,
  );
  const { checking: checkingDisk, checkDisk, clearAllConflicts } = synchronization;
  const editorRef = useRef<HTMLTextAreaElement>(null);
  // A note that was just created opens in Editing mode with the editor
  // focused, regardless of the default open mode. The mode effect below
  // would otherwise overwrite that explicit edit mode with the default
  // when the new tab becomes current, and a setTimeout focus loses to
  // the panel-focus effect. These refs are consumed once, after render.
  const forceEditNoteRef = useRef<string | null>(null);
  const pendingEditorFocusRef = useRef<{ path: string; cursor?: number } | null>(null);
  /** Set when the mode toggle asks for edit: the editor takes focus once it renders. */
  const focusEditorOnEditRef = useRef(false);
  const editorToolsRef = useRef<EditorToolsHandle>(null);
  const editLockStart = useRef<{ path: string; timestamp: number } | null>(null);
  const currentNote = openNotes.find((item) => item.id === selectedTab);
  /** The file the current tab shows: the open note, the open attachment, or none when a view is current. */
  const openFilePath = currentNote?.path ?? (selectedTab === 'attachment' ? (attachment?.path ?? null) : null);
  if (openFilePath) lastOpenFilePathRef.current = openFilePath;
  /**
   * The file the Bookmarks list is scoped to. The current tab's file
   * when one is current; otherwise the file most recently open in a
   * tab, so switching to a view while a file is open does not un-scope
   * the list back to the whole library. When that file has since
   * closed, the most recently opened file still open wins; with no
   * file open at all the scope is null and the list shows every
   * bookmark — the only way to jump into a closed file at its bookmark.
   */
  const lastOpenFilePath = lastOpenFilePathRef.current;
  const scopedBookmarkPath =
    openFilePath ??
    (lastOpenFilePath !== null &&
    (openNotes.some((note) => note.path === lastOpenFilePath) || attachment?.path === lastOpenFilePath)
      ? lastOpenFilePath
      : (openNotes.at(-1)?.path ?? attachment?.path ?? null));
  const currentNoteId = currentNote?.id;
  currentNoteIdRef.current = currentNoteId;
  const contextualNewCommand: CommandId =
    selectedTab === 'libraries'
      ? 'new-library'
      : selectedTab === 'notebooks'
        ? 'new-notebook'
        : selectedTab === 'tasks'
          ? 'new-task'
          : selectedTab === 'assets'
            ? 'new-asset'
            : selectedTab === 'reminders'
              ? 'create-reminder'
              : selectedTab === 'templates'
                ? 'new-from-template'
                : // Ctrl+N in Favorites opens Add Favorites; there is no
                  // registry command for it, so Manage Favorites stands
                  // in for the disabled check (a dirty cognitive asset
                  // must not disable adding favorites).
                  selectedTab === 'favorites'
                  ? 'manage-favorites'
                  : 'new-note';
  const currentEditLockKey = currentNote && vault ? `${vault.path}\0${currentNote.path}` : null;
  const currentNoteEditLocked = !!currentEditLockKey && lockedEditPaths.has(currentEditLockKey);
  const currentNoteProtected =
    !!currentNote && !!findEntryInTree(vault?.entries ?? [], currentNote.path)?.protected;
  // A captured webpage file opens in the reader but is never editable:
  // it is a file, not a note, so the read-only rules below treat it like
  // a protected note.
  const currentNoteIsWebpage = !!currentNote && isWebpagePath(currentNote.path);
  const openProtectedRequest = (path: string, action: ProtectedAction) => {
    const entries = vault?.entries ?? [];
    const block = findProtectionBlockInTree(entries, path);
    const entry = findEntryInTree(entries, path);
    setProtectedRequest({
      targetPath: path,
      targetName: entry?.name ?? path.split('/').at(-1) ?? path,
      blockingPath: block?.path ?? path,
      blockingName: block?.name ?? entry?.name ?? path,
      blockingIsTarget: !block || block.path === path,
      action,
    });
  };
  // A filled note's source template, loaded when it becomes current:
  // the reading view offers a fresh fillable copy from that template.
  // A renamed or moved template still resolves, because the sidecar's
  // migratePaths retargets the link with the rename; a deleted template
  // simply has no entry to resolve to.
  const currentNotePath = currentNote?.path;
  useEffect(() => {
    if (!currentNotePath || !window.a11yNotebook?.vault.getTemplateLink) return;
    let cancelled = false;
    void window.a11yNotebook.vault
      .getTemplateLink(currentNotePath)
      .then((link) => {
        if (!cancelled) setTemplateLinksByPath((current) => ({ ...current, [currentNotePath]: link }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [currentNotePath]);
  useEffect(() => {
    const forced = forceEditNoteRef.current;
    if (forced) {
      forceEditNoteRef.current = null;
      if (
        forced === currentNoteId &&
        !securityLocked &&
        !currentNoteEditLocked &&
        !currentNoteProtected &&
        !currentNoteIsWebpage
      ) {
        setMode('edit');
        return;
      }
    }
    // Switching to a view tab never resets a note's mode; the mode is
    // restored when that note becomes current again.
    if (!currentNoteId) return;
    // A locked note (or a security lock) always shows read-only, and the
    // forced mode is never recorded as the note's remembered mode. The
    // remembered entry is forgotten so that unlocking returns to the
    // default mode, exactly as before mode memory existed. A protected
    // note behaves the same way: read-only until it is unprotected. A
    // captured webpage file is read-only the same way: it is a file, and
    // there is no editing it back into a note.
    if (securityLocked || currentNoteEditLocked || currentNoteProtected || currentNoteIsWebpage) {
      delete noteModeRef.current[currentNoteId];
      setMode('read-only');
      return;
    }
    const remembered = noteModeRef.current[currentNoteId];
    if (remembered) {
      setMode(remembered);
      return;
    }
    const next =
      settings.defaultNoteOpenMode === 'edit' &&
      !securityLocked &&
      !currentNoteEditLocked &&
      !currentNoteProtected &&
      !currentNoteIsWebpage
        ? 'edit'
        : 'read-only';
    noteModeRef.current[currentNoteId] = next;
    setMode(next);
  }, [
    selectedTab,
    currentNoteId,
    settings.defaultNoteOpenMode,
    settingsVaultPath,
    securityLocked,
    currentNoteEditLocked,
    currentNoteProtected,
    currentNoteIsWebpage,
  ]);
  useEffect(() => {
    if (
      currentNoteId &&
      !securityLocked &&
      !currentNoteEditLocked &&
      !currentNoteProtected &&
      !currentNoteIsWebpage
    )
      noteModeRef.current[currentNoteId] = mode;
  }, [mode, currentNoteId, securityLocked, currentNoteEditLocked, currentNoteProtected, currentNoteIsWebpage]);
  useEffect(() => {
    const open = new Set(openNotes.map((note) => note.id));
    for (const id of Object.keys(noteModeRef.current)) {
      if (!open.has(id)) delete noteModeRef.current[id];
    }
    for (const id of Object.keys(noteCaretRef.current)) {
      if (!open.has(id)) delete noteCaretRef.current[id];
    }
  }, [openNotes]);
  /**
   * Remember the edit caret on every user caret move, so returning to
   * the note restores it. Capture phase: the select event's bubbling
   * is unreliable, and programmatic caret sets (Find, jumps) record
   * separately because they fire no select event.
   */
  useEffect(() => {
    const saveCaret = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLTextAreaElement) || target !== editorRef.current) return;
      const id = currentNoteIdRef.current;
      if (!id) return;
      noteCaretRef.current[id] = { start: target.selectionStart ?? 0, end: target.selectionEnd ?? 0 };
    };
    document.addEventListener('select', saveCaret, true);
    return () => document.removeEventListener('select', saveCaret, true);
  }, []);
  /**
   * Restore the remembered caret when a note tab becomes current in
   * edit mode. Focus is deliberately not moved: Ctrl+Tab announces
   * only, and the caret is in place when focus enters the editor.
   * A pending editor-focus jump runs after this effect and wins.
   */
  useEffect(() => {
    if (mode !== 'edit' || !currentNoteId) return;
    const caret = noteCaretRef.current[currentNoteId];
    const textarea = editorRef.current;
    if (!caret || !textarea) return;
    const length = textarea.value.length;
    textarea.setSelectionRange(Math.min(caret.start, length), Math.min(caret.end, length));
  }, [selectedTab, currentNoteId, mode]);
  /**
   * Move focus into the editor when the mode toggle switches a note to
   * edit mode. The request is raised only by the toggle command, so tab
   * switches and note opens — which also flip the mode through the
   * remembered-mode restore — never steal focus, and the caret restore
   * above has already run, so the caret is in place when focus lands.
   * The citation dialog's switch-to-edit flips the mode the same way
   * but keeps focus in the dialog: the user is mid-citation there.
   * Rich text has no textarea, so the rich-text editor takes focus when
   * it is the active form.
   */
  useEffect(() => {
    if (!focusEditorOnEditRef.current) return;
    focusEditorOnEditRef.current = false;
    if (mode !== 'edit' || !currentNoteId || citationDialog) return;
    const richEditor = document.querySelector<HTMLElement>('[role="textbox"][aria-label="Rich text editor"]');
    if (richEditor) {
      richEditor.focus();
      return;
    }
    editorRef.current?.focus();
  }, [mode, currentNoteId, citationDialog]);
  const clearEditLock = (path: string) => {
    const key = `${vault?.path ?? ''}\0${path}`;
    setLockedEditPaths((paths) => {
      const updated = new Set(paths);
      updated.delete(key);
      return updated;
    });
  };
  const allEntries = flattenEntries(vault?.entries ?? []);
  // Every template in the library (built-ins included, nested flat),
  // for the Templates view and the Contents count. The Templates folder
  // itself stays in the Notebooks grid and count as before.
  const templateEntries = listTemplateEntries(allEntries, (path) => Boolean(assetRegistry.resolve(path)));
  const notebooks = allEntries.filter((entry) => entry.kind === 'notebook').map((entry) => entry.path);
  // Where a new cognitive tool can be saved: the library root, then
  // every notebook and sub-section by its full path, Templates
  // included. The current notebook is preselected in the form.
  const assetSaveLocations: AssetSaveLocation[] = [
    { path: '', label: 'Library root' },
    ...notebooks.map((path) => ({ path, label: path })),
  ];
  const rootCognitiveAssets = allEntries.filter((entry) => isRootCognitiveAssetPath(entry.path));
  // Notes that can hold a task or be linked to one. Origin records are
  // deliberately NOT required here: a cloud sync that replaces a file
  // gives it a new identity, so its origin record no longer matches and
  // the note would wrongly disappear from the list — in a synced library
  // only freshly created notes (like the seeded templates) would be
  // left. The library scan itself proves the file is a note in this
  // library; cognitive tool files are still excluded, and so are
  // templates, which are not notes.
  const notePaths = allEntries
    .filter(
      (entry) => entry.kind === 'note' && !assetRegistry.resolve(entry.path) && !isTemplateNotePath(entry.path),
    )
    .map((entry) => entry.path);
  // Reminders only link to a note; they never write into it, so they do
  // not need the managed provenance that tasks require. A note whose
  // origin record was lost (for example, a cloud sync replacing the file)
  // can still receive reminders.
  const reminderNotePaths = allEntries
    .filter((entry) => entry.kind === 'note' && !assetRegistry.resolve(entry.path))
    .map((entry) => entry.path);
  const filePaths = allEntries.filter((entry) => entry.kind === 'attachment').map((entry) => entry.path);
  // A reminder can also link to a web link saved in the library: the
  // link's .url entry opens in the browser, like any other file the
  // reminder points at. Links are their own kind in the reminder
  // dialog's Link to picker, not lumped under File. Appointments and
  // task links keep the attachment-only list, so only the reminder
  // dialog sees links here.
  const reminderLinkPaths = allEntries.filter((entry) => entry.kind === 'link').map((entry) => entry.path);
  // Everything one New Task dialog can associate with: notes, files,
  // saved web links, and notebooks. Every one is only ever linked to,
  // never written into, so no note needs an encryption check first.
  const taskAssociationOptions: TaskAssociationOption[] = [
    ...notePaths.map((path) => ({ kind: 'note' as const, path })),
    ...filePaths.map((path) => ({ kind: 'file' as const, path })),
    ...reminderLinkPaths.map((path) => ({ kind: 'link' as const, path })),
    ...notebooks.map((path) => ({ kind: 'notebook' as const, path })),
  ];
  const beginExport = async (relativePath: string) => {
    try {
      const protectedNote = (await window.a11yNotebook?.vault.isNoteEncrypted?.(relativePath)) ?? false;
      setExportRequest({ path: relativePath, protectedNote });
    } catch {
      setStatusMessage('Could not inspect note protection before export.');
    }
  };
  const activeConflict = synchronization.conflicts.find((conflict) =>
    openNotes.some((note) => note.path === conflict.path),
  );
  const annotationTools = useAnnotations({
    path: currentNote?.path ?? null,
    content: currentNote?.content ?? '',
    enabled: mode === 'read-only' && !!currentNote,
    annotations: noteAnnotations,
    bindShortcut: false,
    announce: setStatusMessage,
    onAdd: async (annotation) => {
      const saved = await window.a11yNotebook!.vault.addAnnotation(annotation);
      setNoteAnnotations((items) => [...items, saved]);
    },
    onUpdate: async (id, update) => {
      const saved = await window.a11yNotebook!.vault.updateAnnotation(currentNote!.path, id, update);
      setNoteAnnotations((items) => items.map((item) => (item.id === id ? saved : item)));
    },
    onDelete: async (id) => {
      await window.a11yNotebook!.vault.deleteAnnotation(currentNote!.path, id);
      setNoteAnnotations((items) => items.filter((item) => item.id !== id));
    },
  });

  useEffect(() => {
    if (!(settings.noteEditLockMinutes ?? 0)) return;
    if (!currentNote || currentNote.content === currentNote.saved) {
      editLockStart.current = null;
      return;
    }
    const path = currentNote.path;
    const title = currentNote.title;
    const key = `${vault?.path ?? ''}\0${path}`;
    if (editLockStart.current?.path !== key) editLockStart.current = { path: key, timestamp: Date.now() };
    const remaining = (settings.noteEditLockMinutes ?? 0) * 60_000 - (Date.now() - editLockStart.current.timestamp);
    const timer = window.setTimeout(
      () => {
        setLockedEditPaths((paths) => new Set(paths).add(key));
        setMode('read-only');
        setStatusMessage(`Editing locked for ${title}; save the unsaved changes to continue.`);
      },
      Math.max(0, remaining),
    );
    return () => window.clearTimeout(timer);
  }, [currentNote, settings.noteEditLockMinutes, vault?.path, setStatusMessage]);

  const searchRef = useRef<HTMLInputElement>(null);
  const navigationRef = useRef<HTMLElement>(null);
  const tabListRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const tabPanelRef = useRef<HTMLElement>(null);
  // The views' own headings, focused when a view opens from the
  // keyboard (Ctrl+5 Calendar, Ctrl+6 Reminders, Ctrl+7 Cognitive
  // Tools, Ctrl+0 Contents): a heading mounts with its view, so the
  // name the screen reader announces for it is that view's, never the
  // previous view's. Focusing the tab panel instead kept announcing
  // "Notes and Files in [notebook]": the panel is one persistent
  // element whose aria-label changes in the same commit as the focus
  // move, and the screen reader can announce the pre-change name.
  // The live region already said the new view's name — the focus
  // announcement was the wrong one, which is why PR #314's
  // announcement re-timing and PR #322's announcer guard changed
  // nothing in Tristen's retest. The heading-focus request is set
  // alongside the queued announcement in the show-* commands and
  // consumed by the effect below once the view has rendered. The
  // Calendar got this first (1.9.36, PR #325); Ctrl+6/7/0 shared the
  // same collision through navigateScreen and never moved focus at
  // all, so 1.9.37 (Area B) generalises the same pattern to all
  // four views instead of special-casing another one.
  const calendarHeadingRef = useRef<HTMLHeadingElement>(null);
  const remindersHeadingRef = useRef<HTMLHeadingElement>(null);
  const assetsHeadingRef = useRef<HTMLHeadingElement>(null);
  const contentsHeadingRef = useRef<HTMLHeadingElement>(null);
  // The Favorites view's own heading, focused when Favorites opens
  // from the keyboard (Ctrl+8): the same heading-focus pattern as
  // the other views, so the screen reader announces "Favorites"
  // instead of the tab panel's pre-change name.
  const favoritesHeadingRef = useRef<HTMLHeadingElement>(null);
  // The Templates view's own heading, focused when Templates opens
  // from the keyboard (Ctrl+9): the same heading-focus pattern as
  // Favorites, so the screen reader announces "Templates".
  const templatesHeadingRef = useRef<HTMLHeadingElement>(null);
  const pendingViewHeadingFocusRef = useRef<string | null>(null);
  // Ctrl+1/2/3/4 (Libraries, Notebooks, Notes and Files, Tasks) land
  // focus in the view's grid instead of on its heading — her Dec 11,
  // 2026 decision: "Land in the grid, announce the view", with the
  // notebook name included. The request is state, not a ref like the
  // heading one, so the focus effect also runs on a re-press of the
  // current view's shortcut (selectedTab does not change, but focus
  // may still need to move into the grid, e.g. from the command
  // palette). The queued announcement fires once focus has landed,
  // exactly as on the heading path, so the live-region update never
  // collides with the focus change and the spoken name is the new
  // view's, never the tab panel's pre-change label.
  const [pendingViewGridFocus, setPendingViewGridFocus] = useState<string | null>(null);
  // A grid landing that fell back to the view heading (or the panel)
  // because the view's rows had not loaded yet — Ctrl+4 pressed while
  // the task scan, or the built-in template seeding that creates the
  // first tasks, is still in flight on a slow machine. The landing is
  // completed onto the first row once the rows arrive, but only while
  // focus is still on the fallback the landing left it on and only
  // briefly: a user who has moved on, or rows that arrive much later,
  // must never have focus yanked away.
  const lateGridLandingRef = useRef<{ tab: string; fallback: HTMLElement; at: number } | null>(null);

  /** The heading ref for a view opened with heading focus, or null for views without one. */
  const viewHeadingRef = useCallback((tab: string): RefObject<HTMLHeadingElement> | null => {
    switch (tab) {
      case 'calendar':
        return calendarHeadingRef;
      case 'reminders':
        return remindersHeadingRef;
      case 'assets':
        return assetsHeadingRef;
      case 'contents':
        return contentsHeadingRef;
      case 'favorites':
        return favoritesHeadingRef;
      case 'templates':
        return templatesHeadingRef;
      default:
        return null;
    }
  }, []);
  const rightPaneRef = useRef<HTMLElement>(null);
  const statusRef = useRef<HTMLElement>(null);
  const tabs = [
    ...NAVIGATION_SCREENS.filter((tab) => tab.id === selectedTab),
    ...(taskTabOpen ? [{ id: 'tasks', label: 'Tasks' }] : []),
    ...(reminderTabOpen ? [{ id: 'reminders', label: 'Reminders' }] : []),
    ...(calendarTabOpen ? [{ id: 'calendar', label: 'Calendar' }] : []),
    ...(assetTabOpen ? [{ id: 'assets', label: 'Cognitive tools' }] : []),
    ...(attachment ? [{ id: 'attachment', label: attachment.path.split('/').at(-1) ?? attachment.path }] : []),
    ...openNotes.map((note) => ({
      id: note.id,
      label: `${note.title}${note.content !== note.saved ? ' (unsaved)' : ''}`,
    })),
  ];
  const selectedNotebookName = findEntry(vault?.entries ?? [], selectedNotebookPath ?? null)?.name;
  const libraryContext = vault ? ` in ${vault.name}` : '';
  const viewTitles: Record<string, string> = {
    contents: `Contents${libraryContext}`,
    libraries: vault?.name ?? 'Libraries',
    notebooks: `Notebooks${libraryContext}`,
    'notes-files': selectedNotebookName
      ? `Notes and Files in ${selectedNotebookName}`
      : `Notes and Files${libraryContext}`,
    tasks: `Tasks${libraryContext}`,
    assets: `Cognitive Tools${libraryContext}`,
    reminders: `Reminders${libraryContext}`,
    calendar: `Calendar${libraryContext}`,
    favorites: `Favorites${libraryContext}`,
    templates: `Templates${libraryContext}`,
  };
  const activeViewTitle =
    viewTitles[selectedTab] ?? currentNote?.title ?? tabs.find((tab) => tab.id === selectedTab)?.label ?? 'Welcome';
  /**
   * The Ctrl+Tab cycle: open view tabs, the selected notebook's Notes
   * and Files stop, the attachment, and open notes — in tab-strip
   * order. The generic navigation screens, settings, and dialogs are
   * never stops; a notebook stop exists only while that notebook is
   * selected. Built from live state, so a closed item leaves the
   * cycle at once. Switching tabs only changes selectedTab, so an
   * open note keeps its content, unsaved state, and mode.
   */
  const cycleTabs = [
    ...(selectedNotebookPath ? [{ id: 'notes-files', label: viewTitles['notes-files'] }] : []),
    ...(taskTabOpen ? [{ id: 'tasks', label: 'Tasks' }] : []),
    ...(reminderTabOpen ? [{ id: 'reminders', label: 'Reminders' }] : []),
    ...(calendarTabOpen ? [{ id: 'calendar', label: 'Calendar' }] : []),
    ...(assetTabOpen ? [{ id: 'assets', label: 'Cognitive tools' }] : []),
    ...(attachment ? [{ id: 'attachment', label: attachment.path.split('/').at(-1) ?? attachment.path }] : []),
    ...openNotes.map((note) => ({
      id: note.id,
      label: `${note.title}${note.content !== note.saved ? ' (unsaved)' : ''}`,
    })),
  ];
  const calendarGeneration = vaultGenerationRef.current;
  const reminderState = useReminders(
    securityLocked ? undefined : vault?.path,
    (relative) => {
      if (switchingRef.current) return;
      if (relative === undefined) {
        setSelectedTab('calendar');
        return;
      }
      const entry = findEntry(vault?.entries ?? [], relative);
      if (entry) void openEntry(entry).catch(() => setStatusMessage('Could not open reminder note.'));
      else setStatusMessage('The reminder note is no longer available in this library.');
    },
    setStatusMessage,
  );

  useEffect(() => {
    let cancelled = false;
    setSettingsVaultPath(undefined);
    setSettingsLoadFailed(false);
    if (securityLocked) return;
    // A load that resolves after the user has already chosen a
    // transcription model in this session carries a snapshot read
    // before that choice: applying it as-is would drop the model from
    // settings and clear its in-session confirmation, so the next
    // Alt+Ctrl+D would open the model chooser again instead of
    // retrying the microphone. Keep the confirmed choice over the
    // stale snapshot, and keep it confirmed.
    const confirmedAtLoadStart = transcriptionModelConfirmedRef.current;
    const loadToken = settingsPersisterRef.current!.loadToken();
    void window.a11yNotebook?.vault
      .getSettings?.()
      .then((value) => {
        if (!cancelled) {
          const confirmedDuringLoad =
            transcriptionModelConfirmedRef.current !== null &&
            transcriptionModelConfirmedRef.current !== confirmedAtLoadStart;
          const loaded = confirmedDuringLoad
            ? {
                ...value,
                transcriptionModel: transcriptionModelConfirmedRef.current ?? value.transcriptionModel,
              }
            : value;
          // Adopt as the save chain's base only when no save landed
          // while loading; otherwise the snapshot predates that save
          // and adopting it would undo the save on the next write.
          settingsPersisterRef.current!.adoptLoaded(loaded, loadToken);
          setSettings(loaded);
          setSettingsVaultPath(vault?.path);
          setSettingsLoadFailed(false);
          // A new library (or a fresh launch) starts unconfirmed: only
          // a choice made in this session counts against the re-ask.
          if (!confirmedDuringLoad) transcriptionModelConfirmedRef.current = null;
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setSettingsLoadFailed(true);
          setStatusMessage(settingsLoadStatusMessage(error));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [vault?.path, securityLocked, setStatusMessage]);

  // Seed the built-in templates into this library's Templates folder on
  // first open: new libraries get fresh copies, and existing libraries
  // get any built-in that is missing. The templatesSeeded marker in the
  // library's settings makes this once-per-library, so a built-in copy
  // the user later deletes stays deleted; a failed seed leaves the
  // marker unset and retries on the next open. Seeding is a background
  // task: each copy is retried across passes, and a failure is logged
  // for diagnosis, never written to the shared status line — a stale
  // background error there can be mistaken for a later result.
  const templatesSeededRef = useRef<string | null>(null);
  useEffect(() => {
    if (!vault || securityLocked || settingsLoadFailed) return;
    if (settingsVaultPath !== vault.path) return;
    if (settings.templatesSeeded) return;
    if (templatesSeededRef.current === vault.path) return;
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.createNote || !bridge?.get) return;
    templatesSeededRef.current = vault.path;
    const root = vault.path;
    const generation = vaultGenerationRef.current;
    const missing = missingBuiltInTemplates(allEntries.map((entry) => entry.path));
    const stillCurrent = () =>
      !switchingRef.current && vaultPathRef.current === root && vaultGenerationRef.current === generation;
    void (async () => {
      const result = await seedBuiltInTemplates(missing, allEntries.map((entry) => entry.path), {
        createNote: (relativePath, content) => bridge.createNote(relativePath, content),
        getLibrary: async () => {
          const view = await bridge.get();
          if (!view) throw new Error('Could not read the library.');
          return view;
        },
        isCurrent: stillCurrent,
      });
      if (!stillCurrent()) return;
      // Apply the seeding run's library view only when it is this
      // library's view: a view for another library must never replace
      // the open one (refreshVault path-guards the same way).
      if (result.latestLibrary && result.latestLibrary.path !== root) return;
      if (result.latestLibrary) setVault(result.latestLibrary);
      if (result.allSeeded) void persistSettings((prev) => ({ ...prev, templatesSeeded: true }));
    })();
  }, [vault, securityLocked, settingsLoadFailed, settingsVaultPath, settings, persistSettings, allEntries]);

  useLayoutEffect(() => {
    setSelectedNotebookPath(undefined);
  }, [vault?.path, securityLocked]);

  useEffect(() => {
    if (
      relocatingPath &&
      (selectedNotebookPath === relocatingPath || selectedNotebookPath?.startsWith(`${relocatingPath}/`))
    )
      return;
    setSelectedNotebookPath((current) =>
      current && findEntry(vault?.entries ?? [], current)?.kind === 'notebook' ? current : undefined,
    );
  }, [vault, relocatingPath, selectedNotebookPath]);

  useEffect(() => {
    // The OS Increase Contrast setting wins over the stored theme: when
    // it asks for more contrast, the high-contrast theme renders even
    // though Settings still shows the stored choice. The listener keeps
    // this live when the OS setting changes mid-session. Test and
    // non-browser environments may lack matchMedia entirely.
    const media =
      typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-contrast: more)') : undefined;
    if (!media) {
      document.documentElement.dataset.theme = settings.theme;
      return;
    }
    const applyTheme = () => {
      document.documentElement.dataset.theme = media.matches ? 'high-contrast' : settings.theme;
    };
    applyTheme();
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', applyTheme);
      return () => media.removeEventListener('change', applyTheme);
    }
    if (typeof media.addListener === 'function') {
      media.addListener(applyTheme);
      return () => media.removeListener(applyTheme);
    }
    return;
  }, [settings.theme]);

  useEffect(() => {
    document.documentElement.style.fontSize = `${settings.fontSize}px`;
  }, [settings.fontSize]);

  useEffect(() => {
    window.a11yNotebook?.setZoomFactor?.((settings.zoomPercent ?? 100) / 100);
    document.documentElement.dataset.focusRing = settings.focusRing ?? 'standard';
    document.documentElement.dataset.reducedMotion = settings.reducedMotion ? 'true' : 'false';
  }, [settings.zoomPercent, settings.focusRing, settings.reducedMotion]);

  const autoBackupRunningRef = useRef(false);
  useEffect(() => {
    if (!vault || securityLocked || switchingVault) return;
    if (!settings.autoBackupEnabled) return;
    const runIfDue = async () => {
      if (autoBackupRunningRef.current) return;
      const last = settings.lastAutoBackupAt ? Date.parse(settings.lastAutoBackupAt) : Number.NaN;
      const intervalMs = (settings.autoBackupIntervalDays ?? 7) * 24 * 60 * 60 * 1000;
      if (!Number.isNaN(last) && Date.now() - last < intervalMs) return;
      const create = window.a11yNotebook?.vault.createAutoBackup;
      if (!create) return;
      autoBackupRunningRef.current = true;
      try {
        const result = await create(settings.autoBackupFolder ?? '', settings.autoBackupKeepCount ?? 5);
        if (await persistSettings((prev) => ({ ...prev, lastAutoBackupAt: new Date().toISOString() }))) {
          setStatusMessage(`Automatic backup created (${result.files} files).`);
        }
      } catch {
        setStatusMessage('Automatic backup failed; it will be retried later.');
      } finally {
        autoBackupRunningRef.current = false;
      }
    };
    void runIfDue();
    const timer = window.setInterval(() => void runIfDue(), 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [vault, securityLocked, switchingVault, settings, persistSettings, setStatusMessage]);

  useEffect(() => {
    let cancelled = false;
    setNoteAnnotations([]);
    // The annotation store only accepts Markdown and HTML notes; asking
    // for annotations on a plain-text note is rejected, so skip it
    // instead of reporting a load failure.
    // The success branch is guarded by `cancelled`, and so is the failure
    // branch: a load superseded by opening another note must not report
    // its failure over the new note's state.
    if (currentNote?.path && /\.(?:md|html)$/i.test(currentNote.path))
      void window.a11yNotebook?.vault
        .getAnnotations?.(currentNote.path)
        .then((items) => {
          if (!cancelled) setNoteAnnotations(items);
        })
        .catch(() => {
          if (!cancelled) setStatusMessage('Could not load annotations.');
        });
    return () => {
      cancelled = true;
    };
  }, [currentNote?.path, vault, setStatusMessage]);

  useEffect(() => {
    const status = window.a11yNotebook?.vault.isNoteEncrypted;
    const path = currentNote?.path;
    if (!path || !status) return;
    let cancelled = false;
    void status(path)
      .then((encrypted) => {
        if (!cancelled) setEncryptedNotePath(encrypted ? path : null);
      })
      .catch(() => {
        if (!cancelled) setEncryptedNotePath(null);
      });
    return () => {
      cancelled = true;
    };
  }, [currentNote?.path, vault]);

  useEffect(() => {
    const bridge = window.a11yNotebook;
    const generation = vaultGenerationRef.current;
    if (bridge)
      void bridge.vault
        .get()
        .then((latest) => {
          if (!switchingRef.current && generation === vaultGenerationRef.current) {
            setVault(latest);
            if (latest) setSelectedTab('notebooks');
            else {
              // No library to reopen: land on the Libraries picker itself,
              // so opening a library is keyboard-reachable and announced
              // instead of stranding the user on Notes and Files with
              // nothing open.
              setSelectedTab('libraries');
              setPendingLibraryGridFocus(true);
            }
          }
        })
        .catch(() => {
          setStatusMessage('Could not open the last library.');
          setSelectedTab('libraries');
          setPendingLibraryGridFocus(true);
        });
    if (bridge?.vault.getRecentLibraries)
      void bridge.vault
        .getRecentLibraries()
        .then((recent) => {
          if (generation === vaultGenerationRef.current) setRecentLibraries(recent);
        })
        .catch(() => undefined);
  }, [setStatusMessage]);

  // Fresh-launch reopen landing, first mount only: in-app switches are
  // restored by openLibrary, so this must not run again. A passive
  // effect runs after the vault-change layout effect clears any stale
  // notebook for the new library, so the restored notebook survives;
  // restoring inside the mount promise above would batch with the
  // vault change and be wiped on that render.
  const mountRestoreAppliedRef = useRef(false);
  useEffect(() => {
    if (!vault || mountRestoreAppliedRef.current) return;
    mountRestoreAppliedRef.current = true;
    // Fresh launch only, consulting the persisted value directly: any
    // snapshot for this library at this point is the landing snapshot
    // the snapshot effect just wrote for this same mount, not real
    // navigation state, so going through restoreLibraryUiState would
    // restore the landing and never reach the persisted notebook.
    // In-app switches keep using restoreLibraryUiState, where the
    // lookup happens before the landing snapshot is written.
    void restorePersistedNotebook(vault, vaultGenerationRef.current);
  }, [vault, restorePersistedNotebook]);

  useEffect(() => {
    let cancelled = false;
    const bridge = window.a11yNotebook?.vault;
    if (bridge?.getSecurityStatus) {
      void bridge
        .getSecurityStatus()
        .then((status) => {
          if (!cancelled) {
            setSecurityEnabled(status.enabled);
            setSecurityLocked(status.locked);
            setRecoveryAvailable(status.recoveryAvailable);
          }
        })
        .catch(() => setStatusMessage('Could not read library security status.'));
    }
    return () => {
      cancelled = true;
    };
  }, [vault?.path, setStatusMessage]);

  useEffect(() => {
    const unsubscribe = window.a11yNotebook?.vault.onSecurityLocked?.(() => {
      securityLockedRef.current = true;
      vaultGenerationRef.current += 1;
      setSecurityLocked(true);
      clearAllConflicts();
      setOpenNotes([]);
      setNotePasswordDialog(null);
      setAttachment(null);
      setLockedEditPaths(new Set());
      setNoteAnnotations([]);
      setTasks([]);
      setLinks([]);
      setBookmarks([]);
      setSearchResults([]);
      setSearchText('');
      setSearchFilters({});
      setTags([]);
      setLibraryTags([]);
      setUserTemplates([]);
      setActiveDialog(null);
      setItemDialog(null);
      setTaskDialogOpen(false);
      setTaskCreating(false);
      setContextMenu(null);
      setExportRequest(null);
      setSelectedTab((current) =>
        NAVIGATION_SCREENS.some((screen) => screen.id === current) ||
        ['tasks', 'reminders'].includes(current)
          ? current
          : 'notes-files',
      );
      setPendingFocus(null);
      setAssetTabOpen(false);
      setAssetDirty(false);
      setAssetBusy(false);
      setAssetInitialPath(undefined);
      setMode('read-only');
      setVault((current) => (current ? { ...current, entries: [] } : current));
      setStatusMessage('Library locked. Unlock it to continue.');
    });
    return unsubscribe;
  }, [clearAllConflicts, setStatusMessage]);

  useEffect(() => {
    let lastPing = 0;
    const activity = () => {
      const now = Date.now();
      if (now - lastPing < 30_000) return;
      lastPing = now;
      void window.a11yNotebook?.vault.getSecurityStatus?.().catch(() => undefined);
    };
    window.addEventListener('pointerdown', activity);
    window.addEventListener('keydown', activity);
    return () => {
      window.removeEventListener('pointerdown', activity);
      window.removeEventListener('keydown', activity);
    };
  }, []);

  // Which vault each task dataset was loaded for: reconciliation must
  // only run when the tasks, links, and dismissed list all belong to the
  // current vault, never on stale data left over from a vault switch.
  const taskDataVaultRef = useRef({ tasks: '', links: '', dismissed: '' });
  useEffect(() => {
    let cancelled = false;
    if (!vault || !window.a11yNotebook) {
      setTasks([]);
      return;
    }
    void window.a11yNotebook.vault
      .getTasks()
      .then((items) => {
        if (!cancelled) {
          taskDataVaultRef.current.tasks = vault.path;
          setTasks(items);
        }
      })
      .catch(() => setStatusMessage('Could not load tasks.'));
    void window.a11yNotebook.vault
      .getTaskLinks?.()
      .then((items) => {
        if (!cancelled) {
          taskDataVaultRef.current.links = vault.path;
          setTaskLinks(items);
        }
      })
      .catch(() => undefined);
    const dismissedPromise = window.a11yNotebook.vault.getDismissedTaskAutoLinks?.();
    if (dismissedPromise) {
      void dismissedPromise
        .then((items) => {
          if (!cancelled) {
            taskDataVaultRef.current.dismissed = vault.path;
            setDismissedTaskAutoLinks(items);
            setDismissedTaskAutoLinksLoaded(true);
          }
        })
        .catch(() => {
          // Without the dismissed list, reconciliation would resurrect
          // links the user removed; treat a failed load as an empty list
          // only once the load has settled, so the gate below still waits.
          if (!cancelled) {
            taskDataVaultRef.current.dismissed = vault.path;
            setDismissedTaskAutoLinksLoaded(true);
          }
        });
    } else {
      // No dismissed-list method on this build: reconciliation stays
      // gated (the vault guard above requires a loaded dismissed list),
      // so nothing can resurrect a removed link.
    }
    return () => {
      cancelled = true;
    };
  }, [vault, setStatusMessage]);

  // Every task links to the note it lives in, unless the user removed
  // that link. Reconciling on the task list (not on the links) covers
  // every way a task appears — dialog, Quick Task, or typed into a note
  // — and backfills tasks created before auto-links existed. It runs on
  // tasks only, so saving the links cannot re-trigger it; and it waits
  // for the dismissed list, so a removed link is never resurrected by
  // a refresh that raced the dismissal load.
  const taskLinksRef = useRef(taskLinks);
  taskLinksRef.current = taskLinks;
  const dismissedTaskAutoLinksRef = useRef(dismissedTaskAutoLinks);
  dismissedTaskAutoLinksRef.current = dismissedTaskAutoLinks;
  useEffect(() => {
    if (!vault || !dismissedTaskAutoLinksLoaded) return;
    const loaded = taskDataVaultRef.current;
    if (loaded.tasks !== vault.path || loaded.links !== vault.path || loaded.dismissed !== vault.path) return;
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.saveTaskLinks) return;
    const result = reconcileTaskAutoLinks(tasks, taskLinksRef.current, dismissedTaskAutoLinksRef.current);
    if (!result.changed) return;
    let cancelled = false;
    void bridge
      .saveTaskLinks(result.links)
      .then((saved) => {
        if (!cancelled) setTaskLinks(saved);
      })
      .catch(() => undefined);
    if (result.dismissed.length !== dismissedTaskAutoLinksRef.current.length) {
      const saveDismissed = bridge.saveDismissedTaskAutoLinks?.(result.dismissed);
      if (saveDismissed) {
        void saveDismissed
          .then((saved) => {
            if (!cancelled) setDismissedTaskAutoLinks(saved);
          })
          .catch(() => undefined);
      }
    }
    return () => {
      cancelled = true;
    };
  }, [tasks, vault, dismissedTaskAutoLinksLoaded]);
  // Task links are private metadata, but the Tasks screen displays them,
  // so a cloud-folder change to the task-links store must refresh the
  // Links column the same way calendar changes refresh the Calendar
  // screen. The watcher reports the store path (see watcher.ts); this
  // subscription scopes the refetch to that path so unrelated library
  // changes do not reload the links.
  useEffect(() => {
    if (!vault) return;
    const bridge = window.a11yNotebook?.vault;
    const unsubscribe = bridge?.onChanged?.((event) => {
      if (event.vaultPath !== vault.path) return;
      if (!event.paths.includes('.a11ynotebook/task-links.json')) return;
      void bridge
        .getTaskLinks?.()
        .then((items) => setTaskLinks(items))
        .catch(() => undefined);
    });
    return () => {
      unsubscribe?.();
    };
  }, [vault]);
  useEffect(() => {
    if (!vault) {
      setTags([]);
      setLibraryTags([]);
      return;
    }
    // The list follows the current notebook, so changing notebooks
    // reloads it; a library change (a save, a watcher refresh)
    // reloads it too.
    void refreshTags().catch(() => setStatusMessage('Could not load tags.'));
  }, [vault, selectedNotebookPath, refreshTags, setStatusMessage]);

  useEffect(() => {
    let cancelled = false;
    if (activeDialog !== 'note-metadata' && activeDialog !== 'file-metadata') return;
    // Suggestions are an enhancement: without the index the dialog still edits.
    void window.a11yNotebook?.vault
      .getFrontMatterIndex?.()
      .then((index) => {
        if (!cancelled) setMetadataIndex(index);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeDialog]);

  useEffect(() => {
    let cancelled = false;
    if (!vault || !window.a11yNotebook) {
      setLinks([]);
      setBookmarks([]);
      setFavorites([]);
      return;
    }
    const generationAtFetch = bookmarksGenerationRef.current;
    const favoritesGenerationAtFetch = favoritesGenerationRef.current;
    void Promise.all([
      window.a11yNotebook.vault.getLinkIndex(),
      window.a11yNotebook.vault.getBookmarks(),
      window.a11yNotebook.vault.getFavorites(),
    ])
      .then(([index, savedBookmarks, savedFavorites]) => {
        if (cancelled) return;
        setLinks(index.links);
        // A bookmark changed after this fetch started is newer than
        // the fetched list: applying it would drop the change from
        // the list and from Ctrl+Alt+J even though it succeeded.
        // The local state already holds the change, so skip the
        // stale fetch instead of overwriting it.
        if (bookmarksGenerationRef.current !== generationAtFetch) return;
        setBookmarks(savedBookmarks);
        if (favoritesGenerationRef.current !== favoritesGenerationAtFetch) return;
        setFavorites(savedFavorites);
      })
      .catch(() => setStatusMessage('Could not refresh library links, bookmarks, and favorites.'));
    return () => {
      cancelled = true;
    };
  }, [vault, setStatusMessage]);

  useEffect(() => {
    try {
      window.localStorage.setItem('a11y-notebook.search-scope', searchScope);
    } catch {
      // Search scope is a UI preference; losing it is not an error.
    }
  }, [searchScope]);

  useEffect(() => {
    const bridge = window.a11yNotebook;
    const active = searchText.trim() || Object.values(searchFilters).some(Boolean);
    if (!bridge || !vault || !active) {
      setSearchResults([]);
      return;
    }
    if (searchScope === 'current' && !selectedNotebookPath) {
      setSearchResults([]);
      setStatusMessage('Select a notebook to search it, or switch search scope to Whole library.');
      return;
    }
    let cancelled = false;
    const timeout = window.setTimeout(() => {
      // The date filters are typed as MM/DD/YYYY; convert them to the
      // YYYY-MM-DD the query validator requires, and drop a half-typed
      // or impossible date instead of letting it fail the whole search.
      const queryFilters = normalizeSearchDateFilters(searchFilters);
      const query: VaultSearchQuery =
        searchScope === 'current'
          ? { text: searchText, ...queryFilters, notebook: selectedNotebookPath, limit: 100 }
          : { text: searchText, ...queryFilters, limit: 100 };
      // The file index only knows file kinds: a task, reminder, or
      // appointment kind must never reach it (its validator rejects the
      // kind), so those searches skip the file query entirely.
      const fileKind =
        query.kind === 'task' || query.kind === 'reminder' || query.kind === 'appointment' ? null : query;
      void Promise.all([
        fileKind ? bridge.vault.search(fileKind) : Promise.resolve([] as VaultSearchResult[]),
        bridge.vault.getCalendar?.().catch(() => []) ?? Promise.resolve([]),
      ])
        .then(([fileMatches, appointments]) => {
          if (cancelled) return;
          const extra = searchTasksRemindersAppointments(query, {
            tasks,
            reminders: reminderState.reminders,
            appointments: appointments ?? [],
          });
          const matches = [...fileMatches, ...extra]
            .sort(
              (a, b) =>
                b.score - a.score ||
                a.path.localeCompare(b.path) ||
                a.kind.localeCompare(b.kind) ||
                (a.targetId ?? '').localeCompare(b.targetId ?? ''),
            )
            .slice(0, query.limit ?? 100);
          setSearchResults(matches);
          // The list itself is filtered at render, but the announcement
          // must count what is actually shown.
          const hidden = settings.showOriginalFiles
            ? new Set<string>()
            : supersededPaths(vault?.entries ?? []);
          const visible = matches.filter((match) => !hidden.has(match.path)).length;
          setStatusMessage(
            `${visible} search results shown in ${searchScope === 'current' ? 'the current notebook' : 'the whole library'}.`,
          );
        })
        .catch(() => {
          if (!cancelled) setStatusMessage('Could not query the search index.');
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [
    searchText,
    searchFilters,
    searchScope,
    selectedNotebookPath,
    vault,
    settings.showOriginalFiles,
    tasks,
    reminderState.reminders,
    setStatusMessage,
  ]);

  // Clearing the search empties the text and the filters, so the
  // results leave the display, and announces the change. The text
  // alone is not enough: a filter on its own keeps the search active
  // and the results on screen. Focus is the caller's job: the dialog
  // restores it to the Search button on close, and opening a result
  // moves it to the result instead.
  const clearSearch = () => {
    if (!searchText.trim() && !Object.values(searchFilters).some(Boolean)) return;
    setSearchText('');
    setSearchFilters({});
    setStatusMessage('Search cleared.');
  };

  // The search dialog needs a library: opening it with none just says so.
  const openSearchDialog = () => {
    if (!vault) {
      setStatusMessage('Open a library before searching.');
      return;
    }
    setSearchDialogOpen(true);
  };

  // Closing the dialog with its Close button or Escape clears the
  // search box and the results and closes the dialog, as specified.
  const closeSearchDialog = () => {
    clearSearch();
    setSearchDialogOpen(false);
  };

  // Opening a search result moves focus to where the result points:
  // a task or reminder row in its view, the appointment itself, or
  // the note or file. Unchanged from the inline search box — only
  // the dialog around it is new.
  const openSearchResult = (result: VaultSearchResult) => {
    if (result.kind === 'task' && result.targetId) {
      // The task filters could hide the row (a done task under
      // the Open filter, for example): show everything first,
      // then focus the row once the Tasks view renders.
      setTaskStatusFilter('all');
      setTaskDueFilter('any');
      setTaskPriorityFilter('all');
      setTaskNotebookFilter('all');
      setTaskTabOpen(true);
      navigateScreen('tasks');
      setPendingSearchFocus({ tab: 'tasks', id: result.targetId, announce: `Task: ${result.title}.` });
      return;
    }
    if (result.kind === 'reminder' && result.targetId) {
      const reminder = reminderState.reminders.find((item) => item.id === result.targetId);
      setReminderTabOpen(true);
      navigateScreen('reminders');
      setPendingSearchFocus({
        tab: 'reminders',
        id: result.targetId,
        announce: reminder
          ? `Reminder: ${reminder.title}, ${new Date(reminder.scheduledAt).toLocaleString()}.`
          : `Reminder: ${result.title}.`,
      });
      return;
    }
    if (result.kind === 'appointment' && result.targetId) {
      navigateScreen('calendar');
      setOpenAppointmentRequest({ id: result.targetId, nonce: Date.now() });
      return;
    }
    const entry = vault ? findEntry(vault.entries, result.path) : undefined;
    if (entry) void openEntry(entry).catch(() => setStatusMessage('Could not open the search result.'));
  };

  // Activating a search result clears the search box and results and
  // closes the dialog, then opens the result: focus lands where the
  // result points, not back in the search box.
  const handleSearchResultOpen = (result: VaultSearchResult) => {
    setSearchText('');
    setSearchFilters({});
    setSearchDialogOpen(false);
    openSearchResult(result);
  };

  const availableRegions = FOCUS_REGION_ORDER.filter(
    (region) => (region !== 'right-pane' || rightPaneOpen) && (!focusMode || region === 'main'),
  );

  /** The element that receives focus when a region is entered. */
  const getFocusElement = useCallback(
    (target: FocusTarget): HTMLElement | null => {
      switch (target) {
        case 'search':
          return searchRef.current;
        case 'navigation':
          return navigationRef.current;
        case 'tabs':
          return tabRefs.current[selectedTab] ?? null;
        case 'main':
          return tabPanelRef.current;
        case 'right-pane':
          return rightPaneRef.current;
        case 'status':
          return statusRef.current;
      }
    },
    [selectedTab],
  );

  const focusNow = useCallback(
    (target: FocusTarget) => {
      // In Focus Mode only the document (and the search box, which is not a
      // region) stays visible; a request for a hidden region lands in the
      // document instead of on an element that cannot take focus.
      if (focusModeRef.current && target !== 'main' && target !== 'search') target = 'main';
      if (target === 'search' && !searchDialogOpen) {
        // The search box lives in the search dialog now, so there is no
        // box to focus while it is closed: focusing search opens the
        // dialog, and the dialog focuses its box on open.
        if (!vault) {
          setStatusMessage('Open a library before searching.');
          return false;
        }
        setSearchDialogOpen(true);
        return true;
      }
      const element = getFocusElement(target);
      if (!element) {
        return false;
      }
      if (target === 'main' && document.activeElement === element) element.blur();
      element.focus();
      if (target !== 'search') {
        setActiveRegion(target);
      }
      return true;
    },
    [getFocusElement, searchDialogOpen, vault, setStatusMessage],
  );

  // Focus requests are applied after render so that targets which are about to
  // appear (such as the right pane) exist, and so they run after a closing dialog
  // has restored focus. A queued announcement fires once focus has landed,
  // so the live-region update never collides with the focus change it
  // follows (see pendingAnnouncementRef).
  useEffect(() => {
    if (pendingFocus) {
      focusNow(pendingFocus);
      setPendingFocus(null);
      const announcement = pendingAnnouncementRef.current;
      pendingAnnouncementRef.current = null;
      if (announcement) announceStatus(announcement);
    }
  }, [pendingFocus, focusNow, announceStatus]);

  // A requested view-heading focus lands once the view has rendered:
  // the heading mounts with the view, so focusing it announces the
  // view's own name instead of the tab panel's pre-change name (see
  // viewHeadingRef). When the heading is absent — no library, or a
  // switch in flight — the panel takes focus, as before. The queued
  // announcement fires once focus has landed, so the live-region
  // update never collides with the focus change it follows (see
  // pendingAnnouncementRef). A request for a view that is no longer
  // selected drops its announcement too: a superseded announcement
  // must not overwrite the newer view's name.
  useEffect(() => {
    const requestedTab = pendingViewHeadingFocusRef.current;
    if (!requestedTab) return;
    pendingViewHeadingFocusRef.current = null;
    const announcement = pendingAnnouncementRef.current;
    pendingAnnouncementRef.current = null;
    if (selectedTab !== requestedTab) return;
    const heading = viewHeadingRef(requestedTab)?.current ?? null;
    if (heading) {
      heading.focus();
      setActiveRegion('main');
    } else {
      focusNow('main');
    }
    if (announcement) announceStatus(announcement);
  }, [selectedTab, focusNow, announceStatus, viewHeadingRef]);

  // A requested Ctrl+1/2/3/4 grid landing, once the view has
  // rendered: focus goes to the selected row's cell (or the Tasks
  // table's first row), then the queued announcement names the view
  // with its notebook/library context. Declared after the heading
  // effect and before the auto-focus-grids effect; when that setting
  // is also on, it targets the same cell, so the second focus is a
  // no-op rather than a competing move. A request for a view that is
  // no longer selected drops its announcement too.
  useEffect(() => {
    if (!pendingViewGridFocus) return;
    const requestedTab = pendingViewGridFocus;
    setPendingViewGridFocus(null);
    const announcement = pendingAnnouncementRef.current;
    pendingAnnouncementRef.current = null;
    if (selectedTab !== requestedTab) return;
    const preferredPath =
      requestedTab === 'libraries'
        ? (vault?.path ?? null)
        : requestedTab === 'notebooks'
          ? (selectedNotebookPath ?? treeSelection)
          : requestedTab === 'notes-files'
            ? treeSelection
            : null;
    const target = findViewGridFocusTarget(tabPanelRef.current, requestedTab, preferredPath);
    if (target) {
      target.focus();
      setActiveRegion('main');
      // The heading/panel fallback means the rows were not there yet
      // (or there are none): remember the landing so it can complete
      // onto the first row if rows arrive moments later. A genuinely
      // empty view simply never completes it, and the heading focus
      // plus announcement above stand as the landing.
      const landedInGrid =
        target.dataset.context === 'task-row' || target.getAttribute('role') === 'gridcell';
      lateGridLandingRef.current = landedInGrid
        ? null
        : { tab: requestedTab, fallback: target, at: Date.now() };
    } else {
      lateGridLandingRef.current = null;
      focusNow('main');
    }
    if (announcement) announceStatus(announcement);
  }, [
    pendingViewGridFocus,
    selectedTab,
    vault?.path,
    selectedNotebookPath,
    treeSelection,
    focusNow,
    announceStatus,
  ]);

  // Complete a fallback grid landing (see lateGridLandingRef) once
  // the view's rows arrive: focus moves from the heading/panel the
  // landing left it on to the first row/cell, with no second
  // announcement — the view was already announced at the fallback,
  // and the row's own focus announcement names where focus now is.
  useEffect(() => {
    const late = lateGridLandingRef.current;
    if (!late) return;
    if (selectedTab !== late.tab || Date.now() - late.at > 15000) {
      lateGridLandingRef.current = null;
      return;
    }
    if (document.activeElement !== late.fallback) {
      lateGridLandingRef.current = null;
      return;
    }
    const preferredPath =
      late.tab === 'libraries'
        ? (vault?.path ?? null)
        : late.tab === 'notebooks'
          ? (selectedNotebookPath ?? treeSelection)
          : late.tab === 'notes-files'
            ? treeSelection
            : null;
    const target = findViewGridFocusTarget(tabPanelRef.current, late.tab, preferredPath);
    if (
      target &&
      target !== late.fallback &&
      (target.dataset.context === 'task-row' || target.getAttribute('role') === 'gridcell')
    ) {
      lateGridLandingRef.current = null;
      target.focus();
      setActiveRegion('main');
    }
  }, [tasks, vault, recentLibraries, selectedTab, selectedNotebookPath, treeSelection]);

  // A just-created note takes editor focus once it is actually in Editing
  // mode. Declared after the panel-focus effect above so it wins over the
  // tab-panel focus that opening a note requests. The pending request is
  // kept until the creation dialog has closed, because the dialog's own
  // focus restore runs when it unmounts and would otherwise steal the
  // editor focus back to the dialog's invoker.
  useEffect(() => {
    const pending = pendingEditorFocusRef.current;
    if (!pending) return;
    if (pending.path !== currentNoteId) {
      pendingEditorFocusRef.current = null;
      return;
    }
    if (mode !== 'edit' || !editorRef.current) return;
    editorRef.current.focus();
    if (pending.cursor !== undefined) {
      editorRef.current.setSelectionRange(pending.cursor, pending.cursor);
      noteCaretRef.current[pending.path] = { start: pending.cursor, end: pending.cursor };
    }
    if (!itemDialog && !activeDialog) pendingEditorFocusRef.current = null;
  }, [mode, currentNoteId, itemDialog, activeDialog]);

  // After closing a note or file, focus returns to the Notes and Files grid —
  // to the closed item's cell when it is still listed, otherwise to the grid's
  // active cell. A just-created notebook likewise takes grid focus on its
  // own row in the Notebooks grid: the creation dialog's focus restore
  // returns to the cell that held focus before it opened, and focusing
  // that cell would reselect the old notebook, undoing the new
  // notebook's selection. Runs after render so the grid exists, and
  // after the closing dialog's focus restore, so this landing wins.
  useEffect(() => {
    if (pendingGridFocusPath === undefined) return;
    if (selectedTab !== 'notes-files' && selectedTab !== 'notebooks') {
      setPendingGridFocusPath(undefined);
      return;
    }
    const panel = tabPanelRef.current;
    const cells = panel ? Array.from(panel.querySelectorAll<HTMLElement>('[role="grid"] [role="gridcell"]')) : [];
    const target =
      cells.find((cell) => cell.dataset.path === pendingGridFocusPath && cell.getAttribute('aria-colindex') === '1') ??
      cells.find((cell) => cell.tabIndex === 0) ??
      panel;
    if (target) {
      target.focus();
      setActiveRegion('main');
    }
    setPendingGridFocusPath(undefined);
  }, [pendingGridFocusPath, selectedTab]);

  // After closing a library, focus lands on the Libraries grid itself, not
  // on the Notes and Files view the app used to return to.
  useEffect(() => {
    if (!pendingLibraryGridFocus || selectedTab !== 'libraries') return;
    const panel = tabPanelRef.current;
    const target = panel?.querySelector<HTMLElement>('[role="grid"] [role="gridcell"]') ?? panel;
    if (target) {
      target.focus();
      setActiveRegion('main');
    }
    setPendingLibraryGridFocus(false);
  }, [pendingLibraryGridFocus, selectedTab]);

  // After opening a library, focus lands in the Notebooks grid of the
  // opened library. The target is the grid's first column header, not a
  // body cell: DetailsView selects a notebook when its cell receives
  // focus, which would undo the cleared notebook context a library open
  // is supposed to leave behind, while header focus never selects
  // anything and ArrowDown from the header enters the first row. If the
  // open lands anywhere else (for example the restored last notebook's
  // view), the request does not apply and the flag is dropped instead
  // of yanking focus later. While the library is still switching, the
  // "Opening library" dialog is mounted and its focus trap would yank
  // focus back into the dialog, after which closing the dialog drops
  // focus to the body; so the request waits, without being dropped,
  // until the switch (and the dialog) is finished.
  useEffect(() => {
    if (!pendingNotebooksGridFocus) return;
    if (switchingVault) return;
    if (selectedTab !== 'notebooks') {
      setPendingNotebooksGridFocus(false);
      return;
    }
    const panel = tabPanelRef.current;
    const target = panel?.querySelector<HTMLElement>('[role="grid"] [role="columnheader"]') ?? panel;
    if (target) {
      target.focus();
      setActiveRegion('main');
    }
    setPendingNotebooksGridFocus(false);
  }, [pendingNotebooksGridFocus, selectedTab, switchingVault]);

  // Auto-focus on grids: when the setting is on, switching to a grid
  // view lands keyboard focus in the grid itself, so screen reader
  // users do not have to find and enter it by hand. The first render
  // is not a switch, so opening the app never steals focus, and
  // toggling the setting on while already in a grid view does not
  // yank focus either. Dialogs block the move.
  const previousTabForGridFocusRef = useRef(selectedTab);
  useEffect(() => {
    const previousTab = previousTabForGridFocusRef.current;
    previousTabForGridFocusRef.current = selectedTab;
    if (previousTab === selectedTab) return;
    if (!settings.autoFocusGridsOnViewSwitch) return;
    if (selectedTab !== 'libraries' && selectedTab !== 'notebooks' && selectedTab !== 'notes-files') return;
    if (activeDialog || itemDialog) return;
    const preferredPath =
      selectedTab === 'libraries'
        ? (vault?.path ?? null)
        : selectedTab === 'notebooks'
          ? (selectedNotebookPath ?? treeSelection)
          : treeSelection;
    const target = findGridFocusTarget(tabPanelRef.current, preferredPath);
    if (target) {
      target.focus();
      setActiveRegion('main');
    }
  }, [
    selectedTab,
    settings.autoFocusGridsOnViewSwitch,
    activeDialog,
    itemDialog,
    vault?.path,
    selectedNotebookPath,
    treeSelection,
  ]);

  // Keep the highlighted region in sync when focus moves by mouse or Tab.
  useEffect(() => {
    const containers: [FocusRegion, RefObject<HTMLElement>][] = [
      ['navigation', navigationRef],
      ['tabs', tabListRef],
      ['main', tabPanelRef],
      ['right-pane', rightPaneRef],
      ['status', statusRef],
    ];
    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      const match = containers.find(([, ref]) => ref.current?.contains(target));
      if (match) {
        setActiveRegion(match[0]);
      }
    };
    document.addEventListener('focusin', handleFocusIn);
    return () => document.removeEventListener('focusin', handleFocusIn);
  }, []);

  // On first open, give the window a focused element. With focus left on
  // the body, JAWS reads the whole window top to bottom on open; that
  // started with the 1.9.1 landmark change, which altered what JAWS sees
  // at startup. Focusing the selected tab button announces one element
  // instead. Runs once, only while focus is still on the body and no
  // dialog is open, so it never steals focus from a dialog, a click, or
  // a later focus request.
  const initialFocusTakenRef = useRef(false);
  useEffect(() => {
    if (initialFocusTakenRef.current) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    const button = tabRefs.current[selectedTab];
    if (!button) return;
    initialFocusTakenRef.current = true;
    button.focus();
  }, [selectedTab]);

  // Show the guided tour the first time the app runs after an install or
  // an update, unless the user unchecked "Show the tutorial after each
  // update". The tour waits until no library switch, lock prompt, or
  // password dialog is in flight, so it never stacks on top of another
  // dialog.
  const tutorialDecidedRef = useRef(false);
  useEffect(() => {
    if (tutorialDecidedRef.current) return;
    if (switchingVault || securityLocked || notePasswordDialog) return;
    tutorialDecidedRef.current = true;
    const state = readTutorialState();
    if (state.suppressed) return;
    if (state.lastVersionSeen !== __APP_VERSION__) {
      setTutorialOpen(true);
    }
    writeTutorialState({ suppressed: false, lastVersionSeen: __APP_VERSION__ });
  }, [switchingVault, securityLocked, notePasswordDialog]);

  // If the right pane is hidden while it contains focus, keep focus in the workspace.
  useEffect(() => {
    if (!rightPaneOpen && activeRegion === 'right-pane') {
      if (!document.activeElement || document.activeElement === document.body) {
        setPendingFocus('main');
      } else {
        setActiveRegion('main');
      }
    }
  }, [rightPaneOpen, activeRegion]);

  // Focus Mode ends the moment the focused document stops being the active
  // tab: switching to another view, closing the active note (which returns
  // to the Notes and Files grid), or opening a non-document screen. Opening
  // a different note keeps Focus Mode, because the document view continues.
  useEffect(() => {
    if (focusMode && !openNotes.some((note) => note.id === selectedTab)) {
      setFocusMode(false);
    }
  }, [focusMode, selectedTab, openNotes]);

  const regionContaining = (element: Element | null): FocusRegion | null => {
    if (!element) {
      return null;
    }
    if (navigationRef.current?.contains(element)) return 'navigation';
    if (tabListRef.current?.contains(element)) return 'tabs';
    if (tabPanelRef.current?.contains(element)) return 'main';
    if (rightPaneRef.current?.contains(element)) return 'right-pane';
    if (statusRef.current?.contains(element)) return 'status';
    return null;
  };

  const checkForUpdates = () => {
    setActiveDialog('updates');
    updater.check();
  };

  const selectEntry = (entry: VaultEntry) => {
    setTreeSelection(entry.path);
    if (entry.kind === 'notebook') setSelectedNotebookPath(entry.path);
  };

  /**
   * Selecting a row in the Notes and Files grid only marks the tree
   * selection: arrowing onto a sub-section row must NOT enter it — that
   * was the 1.9.33 retest trap, where the grid swapped to the pasted
   * notebook with no way back. A sub-section opens only on Enter,
   * through openDetailsEntry. The Notebooks view keeps selectEntry,
   * where picking a notebook is the point.
   */
  const selectNotesGridEntry = (entry: VaultEntry) => {
    setTreeSelection(entry.path);
  };

  /** Open a standalone link in the default browser (never inside a note). */
  const openLinkEntry = async (entry: VaultEntry) => {
    const bridge = window.a11yNotebook;
    if (!bridge) return;
    try {
      const preview = await bridge.vault.readAttachment(entry.path);
      const url = parseLinkUrl(preview.text ?? '');
      if (!url || !isAllowedLinkUrl(url)) {
        setStatusMessage('This link has no usable web address. Edit the link to fix the address.');
        return;
      }
      await bridge.vault.openUrl(url);
      setStatusMessage(`Opened ${entry.name} in the default browser.`);
    } catch {
      setStatusMessage('Could not open this link.');
    }
  };

  /** Open the edit dialog for a link, reading its current address from the file. */
  const openEditLinkDialog = async (entry: VaultEntry) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge) return;
    try {
      const preview = await bridge.readAttachment(entry.path);
      const url = parseLinkUrl(preview.text ?? '') ?? '';
      setLinkDialog({ mode: 'edit', path: entry.path, title: entry.name.replace(/\.url$/i, ''), url });
    } catch {
      setStatusMessage('Could not read this link.');
    }
  };

  /** The notebook a new grid item goes into: the selected notebook, or the open Notes & Files notebook. */
  const linkTargetNotebook = (): string | undefined => {
    const selectedEntry = findEntry(vault?.entries ?? [], treeSelection);
    if (selectedEntry?.kind === 'notebook') return selectedEntry.path;
    if (selectedTab === 'notes-files') return selectedNotebookPath || undefined;
    return undefined;
  };

  const openEntry = async (
    entry: VaultEntry,
    notePassword?: string,
    canContinue: () => boolean = () => true,
    onOpened?: () => void,
  ) => {
    const bridge = window.a11yNotebook;
    if (!bridge || switchingRef.current || securityLockedRef.current || !canContinue()) return;
    const root = vaultPathRef.current;
    const generation = vaultGenerationRef.current;
    const canOpen = () =>
      !switchingRef.current &&
      !securityLockedRef.current &&
      vaultPathRef.current === root &&
      vaultGenerationRef.current === generation &&
      canContinue();
    selectEntry(entry);
    // An Alius opens its original: dispatch on the original's type, but
    // keep the record path as the identity for tabs, previews, and saves.
    const isAlius = isAliusPath(entry.path);
    const aliusTarget = isAlius ? entry.aliusTarget : undefined;
    if (isAlius && (!aliusTarget || entry.aliusBroken)) {
      setStatusMessage(
        aliusTarget
          ? `The original file is no longer available at ${aliusTarget}. Locate the file or remove the Alius.`
          : 'This Alius does not point to a valid file. Locate the file or remove the Alius.',
      );
      return;
    }
    const dispatchPath = isAlius ? aliusTarget! : entry.path;
    const dispatchKind = isAlius ? (/\.(?:md|html|htm|txt)$/i.test(dispatchPath) ? 'note' : 'attachment') : entry.kind;
    // A captured webpage file opens in the reader like an HTML note: the
    // attachment preview would strip its images and links. It is a file,
    // though, so it always opens read-only. The path settles it (not the
    // kind), so an Alius of a webpage file behaves the same way.
    const isWebpage = isWebpagePath(dispatchPath);
    if (entry.kind === 'link' && !isAlius) {
      await openLinkEntry(entry);
      return;
    }
    if (entry.kind !== 'notebook' && !isManagedEntry(entry)) {
      const encryptedLegacy =
        entry.kind === 'note' &&
        !assetRegistry.resolve(entry.path) &&
        (await bridge.vault.isNoteEncrypted?.(entry.path));
      if (!canOpen()) return;
      if (encryptedLegacy) {
        if (!bridge.vault.adoptEncrypted) {
          setStatusMessage(
            'Legacy encrypted-note recovery is unavailable. Keep the original encrypted file unchanged.',
          );
          return;
        }
        let adopted: VaultInfo | null;
        try {
          adopted = await bridge.vault.adoptEncrypted(entry.path, notePassword);
        } catch (failure) {
          if (!canOpen()) return;
          if (!notePassword && failure instanceof Error && /note’s password/i.test(failure.message)) {
            setNotePasswordDialog({ action: 'unlock', entry });
            return;
          }
          throw failure;
        }
        if (!canOpen() || !adopted) return;
        const recovered = findEntry(adopted.entries, entry.path);
        if (!recovered || recovered.kind !== 'note' || !isManagedEntry(recovered))
          throw new Error('Encrypted-note authentication did not establish a managed recovery entry.');
        setVault(adopted);
        await openEntry(recovered, notePassword, canContinue, onOpened);
        return;
      }
      // Every entry that reaches this opener already lives inside the
      // library, so a missing origin record must not prompt: records
      // predate the provenance system, and cloud sync can replace a
      // file and drop its identity. Unsupported files still prompt
      // below; legacy encrypted notes were handled above.
      if (!isInternallySupportedPath(dispatchPath)) {
        setExternalFile(entry);
        return;
      }
    }
    if (entry.kind !== 'notebook' && !isInternallySupportedPath(dispatchPath)) {
      setExternalFile(entry);
      return;
    }
    // A cognitive tool opens in Cognitive Tools. A '.csv' file is a
    // spreadsheet everywhere, including a Grid sheet made by an
    // earlier version, so it falls through to the spreadsheet view.
    if (!isAlius && assetRegistry.resolve(dispatchPath)) {
      if (assetDirty || assetBusy) {
        setStatusMessage('Save cognitive asset changes and wait for pending operations before opening another asset.');
        return;
      }
      setAssetInitialPath(entry.path);
      setAssetSelectionVersion((version) => version + 1);
      setAssetTabOpen(true);
      setSelectedTab('assets');
      // A Grid moves focus into its first cell when it opens (and on
      // reopening the same grid, via the selection version), so the
      // panel must not take focus back from it.
      if (!dispatchPath.toLowerCase().endsWith('.grid.md')) setPendingFocus('main');
      return;
    }
    if (dispatchKind === 'attachment') {
      if (/\.(?:txt|csv|html?|pdf|epub|docx|rtf|doc|xlsx|ods|xls|a11ysheet|pptx|odp)$/i.test(dispatchPath)) {
        const preview = await bridge.vault.readAttachment(entry.path);
        if (!canOpen()) return;
        setAttachment(preview);
        setSelectedTab('attachment');
      } else if (/\.(?:png|jpe?g|gif|webp|bmp)$/i.test(dispatchPath)) {
        const alt = await bridge.vault.getImageAlt(entry.path);
        if (!canOpen()) return;
        setImageAlt(alt);
        setAttachment({ path: entry.path, text: '', kind: 'image' });
        setSelectedTab('attachment');
      } else if (isAudioPath(dispatchPath)) {
        if (!canOpen()) return;
        setAttachment({
          path: entry.path,
          text: '',
          kind: dispatchPath.slice(dispatchPath.lastIndexOf('.')).toLowerCase(),
        });
        setSelectedTab('attachment');
      } else {
        setStatusMessage('This attachment has no in-app preview yet. Opening in the external app.');
        await bridge.vault.openExternal(entry.path);
      }
      return;
    }
    if (dispatchKind !== 'note' && !isWebpage) return;
    const existingNote = openNotes.find((item) => item.id === entry.path);
    if (existingNote) {
      onOpened?.();
      // Selecting an already-open note keeps its mode, like switching to
      // its tab: the mode effect restores the remembered mode (or the
      // default when there is none) and enforces read-only for locks.
      setSelectedTab(existingNote.id);
      setPendingFocus('main');
      return;
    }
    let content: string;
    try {
      const loaded = await bridge.vault.readNote(entry.path, notePassword);
      content = /\.html?$/i.test(dispatchPath) ? sanitizeNoteHtml(loaded, entry.path) : loaded;
    } catch (error) {
      if (!canOpen()) return;
      if (!notePassword && error instanceof Error && /note’s password/i.test(error.message)) {
        setNotePasswordDialog({ action: 'unlock', entry });
        return;
      }
      throw error;
    }
    if (!canOpen()) return;
    const note: OpenNote = {
      id: entry.path,
      path: entry.path,
      title: isAlius
        ? (aliusTarget!.split(/[\\/]/).at(-1) ?? entry.name)
            .replace(/\.webpage\.html?$/i, '')
            .replace(/\.(?:md|html|htm|txt)$/i, '')
        : entry.name.replace(/\.webpage\.html?$/i, '').replace(/\.(?:md|html|htm|txt)$/i, ''),
      content,
      saved: content,
      ...(isAlius ? { aliusTarget: aliusTarget! } : {}),
    };
    setOpenNotes((current) =>
      current.some((item) => item.id === note.id)
        ? current.map((item) => (item.id === note.id ? note : item))
        : [...current, note],
    );
    setSelectedTab(note.id);
    setMode(isWebpage ? 'read-only' : settings.defaultNoteOpenMode === 'edit' ? 'edit' : 'read-only');
    setPendingFocus('main');
    onOpened?.();
    setNotePasswordDialog(null);
  };

  const importInternalEntry = async (entry: VaultEntry) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.importEntry || securityLocked || switchingRef.current)
      throw new Error('Open and unlock a library before importing.');
    const root = vaultPathRef.current;
    const generation = externalOperationGeneration.current;
    const pending = await bridge.importEntry(entry.path);
    const isCurrent = () =>
      generation === externalOperationGeneration.current && vaultPathRef.current === root && !switchingRef.current;
    if (!isCurrent() || !pending) return;
    const imported = await completePendingImport(pending, isCurrent);
    if (!isCurrent() || !imported) return;
    if (imported.vault.path !== root) throw new Error('The library changed during import.');
    const copy = findEntry(imported.vault.entries, imported.path);
    if (!copy || copy.provenance !== 'imported')
      throw new Error('The imported copy is unavailable. Refresh the library before opening it.');
    setVault(imported.vault);
    // Imported items never open automatically: the user opens them when
    // ready (Tristen, 1.9.17 retest).
    if (isCurrent())
      setStatusMessage(
        isAliusPath(copy.path)
          ? `Imported ${copy.name.replace(/\.alius$/i, '')} as an Alius. The original file was kept.`
          : `Imported ${entry.name} as ${copy.name}.`,
      );
  };

  const [reminderCreateRequest, setReminderCreateRequest] = useState(0);
  const [reminderCreatePath, setReminderCreatePath] = useState<string | undefined>(undefined);
  const [calendarCreateRequest, setCalendarCreateRequest] = useState(0);
  // A stale create request must not reopen a cancelled dialog when its
  // view remounts: leaving the calendar or reminders view consumes the
  // request, so returning later starts clean. (Opening a create dialog
  // from elsewhere sets the tab and increments in the same render, so
  // the effect below never clears a request that was just issued.)
  useEffect(() => {
    if (selectedTab !== 'calendar') setCalendarCreateRequest(0);
  }, [selectedTab]);
  useEffect(() => {
    if (selectedTab !== 'reminders') setReminderCreateRequest(0);
  }, [selectedTab]);
  const openCreateReminder = (path?: string) => {
    if (!vault || securityLocked) {
      setStatusMessage('Open and unlock a library before creating a reminder.');
      return;
    }
    setSelectedTab('reminders');
    // A path from the context menu pre-selects that note or file in the
    // dialog; any other entry point clears a stale one.
    setReminderCreatePath(path);
    setReminderCreateRequest((value) => value + 1);
  };

  const createNote = async () => {
    if (!vault || !window.a11yNotebook) {
      setStatusMessage('Open a library before creating a note.');
      return;
    }
    if (selectedTab === 'notes-files' && !selectedNotebookPath) {
      setStatusMessage('Select a notebook before creating a note.');
      return;
    }
    if (switchingRef.current || securityLockedRef.current) return;
    if (assetDirty || assetBusy) {
      setStatusMessage('Save cognitive asset changes and wait for pending operations before creating a note.');
      return;
    }
    setItemDialog({ action: 'new-note', path: selectedNotebookPath });
  };

  /**
   * Create a task from the unified New Task dialog. The task lives only
   * in the Tasks view, as its own note in hidden task storage, and only
   * links to the item it was associated with — the associated note, file,
   * or link is never opened for writing, so its content cannot change.
   * A task with no association just lives in Tasks. No Tasks notebook is
   * created: tasks must not appear as a folder anywhere. Tasks already
   * stored as checkbox lines in other notes keep working untouched: they
   * are still parsed from those notes and shown in the Tasks view.
   */
  const createTask = async (
    text: string,
    due: string,
    priority: string,
    reminder = '',
    link?: { kind: TaskLinkKind; target: string },
  ) => {
    if (!vault || switchingRef.current || securityLocked || taskCreating) return;
    const root = vault.path;
    const generation = vaultGenerationRef.current;
    const isCurrent = () =>
      !switchingRef.current &&
      !securityLockedRef.current &&
      vaultPathRef.current === root &&
      vaultGenerationRef.current === generation;
    const bridge = window.a11yNotebook!.vault;
    setTaskCreating(true);
    setTaskCreateError('');
    try {
      if (!bridge.createTask) throw new Error('Task creation is unavailable.');
      const beforeIds = new Set(tasks.map((task) => task.id));
      const created = await bridge.createTask({
        text,
        due,
        reminder: reminder ? reminder.replace('T', ' ') : '',
        priority,
      });
      if (!isCurrent()) return;
      // Exactly one task note is created by the call above, so the new
      // task is the one whose id was not there before. No text match:
      // the parser strips date-like markers from the text.
      const fresh = created.find((task) => !beforeIds.has(task.id));
      if (link && fresh) {
        try {
          await saveTaskLink(fresh, link.kind, link.target);
          setStatusMessage(`Task created and linked to ${link.target}.`);
        } catch {
          // The task itself is saved; only its link failed, so the
          // list still refreshes and the link can be added by hand.
          setStatusMessage(`Task created. The link to ${link.target} could not be saved.`);
        }
      } else {
        setStatusMessage('Task created.');
      }
      setTasks(created);
      // The new notebook and task note are on disk; a refresh that
      // fails must not report the creation itself as failed.
      await refreshVault().catch(() => undefined);
      if (!isCurrent()) return;
      setTaskDialogOpen(false);
      setTaskTabOpen(true);
      setSelectedTab('tasks');
      setPendingFocus('main');
    } catch (failure) {
      setTaskCreateError((failure as Error).message);
    } finally {
      setTaskCreating(false);
    }
  };

  /**
   * The one way to open the New Task dialog, for every entry point:
   * Ctrl+N on the Tasks view, the Tasks view's New task button, the
   * command palette, and the grid context menu's Create task. The
   * selected item, when there is one, becomes the dialog's initial
   * association: the task links to it once created, and the item itself
   * is never changed. From anywhere else there is no selection, so the
   * open note stays the default association — or no association, when
   * no note is open. No note needs checking first: notes no longer hold
   * tasks, so encryption and unsaved changes do not gate the dialog.
   */
  const openNewTaskDialog = (selectionPath?: string) => {
    if (!vault) {
      setStatusMessage('Open a library before creating a task.');
      return;
    }
    setActiveDialog(null);
    setTaskCreateError('');
    const menuEntry = selectionPath ? findEntry(vault?.entries ?? [], selectionPath) : undefined;
    if (menuEntry?.kind === 'note') {
      setTaskInitialOption({ kind: 'note', path: selectionPath ?? '' });
    } else if (menuEntry?.kind === 'attachment' || menuEntry?.kind === 'link' || menuEntry?.kind === 'webpage') {
      setTaskInitialOption({
        kind: menuEntry.kind === 'link' ? 'link' : 'file',
        path: selectionPath ?? '',
      });
    } else {
      setTaskInitialOption(currentNote ? { kind: 'note', path: currentNote.path } : undefined);
    }
    setTaskDialogOpen(true);
  };

  const saveTaskSchedule = async (task: VaultTask, schedule: TaskSchedule) => {
    if (!window.a11yNotebook) return;
    // This write goes to the disk content, not the editor's: refuse
    // while the note holds unsaved edits, like toggleTask does —
    // otherwise the write lands under the editor, the watcher reads
    // it as an outside edit, and the next autosave throws on the
    // stale baseline.
    if (openNotes.some((note) => note.path === task.path && note.content !== note.saved)) {
      setStatusMessage('Save or resolve unsaved note changes before updating this task.');
      return;
    }
    await waitForPendingNoteSave(task.path);
    if (task.htmlTask) {
      if (!window.a11yNotebook.vault.setHtmlTaskSchedule) {
        throw new Error('This build does not support setting a task schedule.');
      }
      const updated = await window.a11yNotebook.vault.setHtmlTaskSchedule(
        task.path,
        task.taskId!,
        schedule,
        task.revision!,
      );
      setTasks(updated);
      const note = openNotes.find((item) => item.path === task.path);
      if (note) {
        const content = await window.a11yNotebook.vault.readNote(task.path);
        // Record the schedule change in the fallback history so it can
        // be undone; then mark it saved.
        updateNoteContent(note.id, content, 'edit');
        setOpenNotes((items) =>
          items.map((item) => (item.id === note.id ? { ...item, saved: content } : item)),
        );
      }
      setStatusMessage('Task due date updated.');
      return;
    }
    const source = await window.a11yNotebook.vault.readNote(task.path);
    if (!task.line) return;
    const lines = source.split(/\r?\n/);
    const line = lines[task.line - 1];
    if (!line) return;
    lines[task.line - 1] = updateMarkdownTaskLine(line, { schedule });
    await saveNoteTracked(task.path, lines.join('\n'), source);
    const note = openNotes.find((item) => item.path === task.path);
    if (note) {
      const content = await window.a11yNotebook.vault.readNote(task.path);
      // Record the schedule change in the fallback history so it can
      // be undone; then mark it saved.
      updateNoteContent(note.id, content, 'edit');
      setOpenNotes((items) => items.map((item) => (item.id === note.id ? { ...item, saved: content } : item)));
    }
    setTasks(await window.a11yNotebook.vault.getTasks());
    setStatusMessage('Task due date updated.');
  };

  const saveTaskPriority = async (task: VaultTask, priority: string) => {
    if (!window.a11yNotebook) return;
    // Same guard as saveTaskSchedule: this write goes to the disk
    // content, not the editor's, so it must not run under unsaved
    // edits.
    if (openNotes.some((note) => note.path === task.path && note.content !== note.saved)) {
      setStatusMessage('Save or resolve unsaved note changes before updating this task.');
      return;
    }
    await waitForPendingNoteSave(task.path);
    if (task.htmlTask) {
      if (!window.a11yNotebook.vault.setHtmlTaskPriority) {
        throw new Error('This build does not support setting a task priority.');
      }
      const updated = await window.a11yNotebook.vault.setHtmlTaskPriority(
        task.path,
        task.taskId!,
        priority,
        task.revision!,
      );
      setTasks(updated);
      const note = openNotes.find((item) => item.path === task.path);
      if (note) {
        const content = await window.a11yNotebook.vault.readNote(task.path);
        // Record the priority change in the fallback history so it can
        // be undone; then mark it saved.
        updateNoteContent(note.id, content, 'edit');
        setOpenNotes((items) =>
          items.map((item) => (item.id === note.id ? { ...item, saved: content } : item)),
        );
      }
      setStatusMessage('Task priority updated.');
      return;
    }
    const source = await window.a11yNotebook.vault.readNote(task.path);
    if (!task.line) return;
    const lines = source.split(/\r?\n/);
    const line = lines[task.line - 1];
    if (!line) return;
    lines[task.line - 1] = updateMarkdownTaskLine(line, { priority });
    await saveNoteTracked(task.path, lines.join('\n'), source);
    const note = openNotes.find((item) => item.path === task.path);
    if (note) {
      const content = await window.a11yNotebook.vault.readNote(task.path);
      // Record the priority change in the fallback history so it can
      // be undone; then mark it saved.
      updateNoteContent(note.id, content, 'edit');
      setOpenNotes((items) => items.map((item) => (item.id === note.id ? { ...item, saved: content } : item)));
    }
    setTasks(await window.a11yNotebook.vault.getTasks());
    setStatusMessage('Task priority updated.');
  };

  const saveTaskLink = async (task: VaultTask, kind: TaskLinkKind, target: string) => {
    if (!window.a11yNotebook?.vault.saveTaskLinks) {
      throw new Error('This build does not support task links.');
    }
    const link: TaskLink = {
      id: `link-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      taskId: task.id,
      taskPath: task.path,
      kind,
      target,
    };
    const next = [...taskLinks.filter((item) => item.id !== link.id), link];
    setTaskLinks(await window.a11yNotebook.vault.saveTaskLinks(next));
    setStatusMessage(`Task linked to ${target}.`);
  };

  const removeTaskLink = async (link: TaskLink) => {
    if (!window.a11yNotebook?.vault.saveTaskLinks) return;
    setTaskLinks(
      await window.a11yNotebook.vault.saveTaskLinks(taskLinks.filter((item) => item.id !== link.id)),
    );
    if (link.auto) {
      // Removing an auto-link is a choice the next refresh must respect,
      // not a gap for reconciliation to fill back in.
      const dismissed = [...new Set([...dismissedTaskAutoLinks, link.taskId])];
      setDismissedTaskAutoLinks(dismissed);
      const saved = window.a11yNotebook.vault.saveDismissedTaskAutoLinks?.(dismissed);
      if (saved) await saved.catch(() => undefined);
    }
    setStatusMessage(`Link to ${link.target} removed.`);
  };

  const openTaskLink = async (link: TaskLink) => {
    const entry = findEntry(vault?.entries ?? [], link.target);
    if (!entry) {
      // The target is gone: drop the dead link instead of leaving it
      // displayed, and say so — opening it again must not repeat the
      // "no longer in the library" message.
      if (window.a11yNotebook?.vault.saveTaskLinks) {
        await removeTaskLink(link);
        setStatusMessage(`The linked ${link.kind} is no longer in the library, so its link was removed.`);
      } else {
        setStatusMessage(`The linked ${link.kind} is no longer in the library.`);
      }
      return;
    }
    if (link.kind === 'notebook') {
      setSelectedNotebookPath(link.target);
      setSelectedTab('notes-files');
      return;
    }
    await openEntry(entry);
  };

  const savePriorityOptions = async (options: string[]) => {
    if (!window.a11yNotebook) return;
    await persistSettings((prev) => ({ ...prev, priorityOptions: options }));
  };

  const [spellingOpen, setSpellingOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  // The last search term survives the dialog closing so F3 can repeat it.
  const findQueryRef = useRef<{ query: string; caseSensitive: boolean } | null>(null);
  // The match position is per document: a new document starts fresh.
  const findPositionRef = useRef<{ docKey: string; position: number } | null>(null);
  // The element Find last made focusable to land on a match, so its
  // temporary tab stop can be removed when the next match takes over.
  const findFocusElRef = useRef<HTMLElement | null>(null);
  const findFocusSetRef = useRef(false);
  /**
   * Focus a rendered match's containing element. A DOM selection alone
   * does not move a screen reader's reading position, so the element
   * itself takes focus (gaining a temporary tab stop only when it has
   * none). Returns false when there is no element to focus.
   */
  const focusDomMatch = (matches: readonly { node: Text }[], position: number): boolean => {
    const match = matches[position];
    const element = match?.node.parentElement;
    if (!element) return false;
    const previous = findFocusElRef.current;
    if (previous && previous !== element && previous.isConnected && findFocusSetRef.current) {
      previous.removeAttribute('tabindex');
    }
    findFocusElRef.current = element;
    findFocusSetRef.current = false;
    if (!element.hasAttribute('tabindex')) {
      element.tabIndex = -1;
      findFocusSetRef.current = true;
    }
    element.focus();
    return true;
  };
  const attachmentRef = useRef<HTMLDivElement>(null);
  /** The open PDF reader's bookmark API (current spot, jump to a spot); null when no PDF reader is mounted. */
  const pdfBookmarkRef = useRef<PdfBookmarkApi | null>(null);

  const isReaderAttachment = (path: string) => /\.(?:pdf|epub|docx)$/i.test(path);
  const isImageAttachment = (path: string) => /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(path);

  /** Advance a match position with wrap-around; an out-of-range position restarts. */
  const advanceFindPosition = (total: number, position: number, direction: 'next' | 'prev'): number => {
    if (position < 0 || position >= total) return direction === 'next' ? 0 : total - 1;
    if (direction === 'next') return position < total - 1 ? position + 1 : 0;
    return position > 0 ? position - 1 : total - 1;
  };

  /** Search the rendered text under root and select the next or previous match. */
  const searchDomRoot = (
    root: HTMLElement,
    docKey: string,
    query: string,
    direction: 'next' | 'prev',
    caseSensitive: boolean,
    moveFocus = false,
  ): string => {
    const matches = findDomMatches(root, query, caseSensitive);
    if (!matches.length) {
      findPositionRef.current = null;
      window.getSelection()?.removeAllRanges();
      return `No matches for "${query}".`;
    }
    const stored = findPositionRef.current;
    const position = advanceFindPosition(
      matches.length,
      stored && stored.docKey === docKey ? stored.position : -1,
      direction,
    );
    selectDomMatch(matches, position);
    findPositionRef.current = { docKey, position };
    // Edit mode focuses the textarea itself; the rendered document needs
    // the same treatment, or a repeat selects a match the keyboard focus
    // never follows. So the repeat path focuses the match's own element,
    // not just the panel around it. Only the dialog-closed repeat path
    // moves focus: while the Find dialog is open, its focus trap owns it.
    if (moveFocus) {
      if (focusDomMatch(matches, position)) {
        // Focusing an element can drop the selection, so re-select the
        // match after focus lands: both must be true at once.
        selectDomMatch(matches, position);
      } else {
        tabPanelRef.current?.focus();
      }
      setActiveRegion('main');
    }
    return `Match ${position + 1} of ${matches.length} for "${query}".`;
  };

  /**
   * Search the active document and move to the next or previous match.
   * Notes search the editor selection in edit mode and the rendered
   * document in reading mode. Text and CSV attachments search their
   * rendered preview; HTML attachments can only be counted, because
   * their preview is a sandboxed frame the app cannot select inside.
   * Returns the status text the Find dialog announces.
   */
  const searchDocument = (
    query: string,
    direction: 'next' | 'prev',
    caseSensitive: boolean,
    moveFocus = false,
  ): string => {
    if (!query) return 'Enter text to find.';
    findQueryRef.current = { query, caseSensitive };
    if (selectedTab === 'attachment' && attachment) {
      if (isImageAttachment(attachment.path)) return 'This image has no text to search.';
      if (isReaderAttachment(attachment.path)) return 'This document has its own search box.';
      if (/\.html?$/i.test(attachment.path)) {
        const template = document.createElement('template');
        template.innerHTML = attachment.text;
        const text = template.content.textContent ?? '';
        const matches = findAllMatches(text, query, caseSensitive);
        if (!matches.length) {
          findPositionRef.current = null;
          return `No matches for "${query}".`;
        }
        const docKey = `attachment:${attachment.path}`;
        const stored = findPositionRef.current;
        const position = advanceFindPosition(
          matches.length,
          stored && stored.docKey === docKey ? stored.position : -1,
          direction,
        );
        findPositionRef.current = { docKey, position };
        return `Match ${position + 1} of ${matches.length} for "${query}".`;
      }
      const root = attachmentRef.current;
      if (!root) return 'The document is not displayed.';
      return searchDomRoot(root, `attachment:${attachment.path}`, query, direction, caseSensitive, moveFocus);
    }
    if (!currentNote) return 'Open a note or document to search within it.';
    if (mode === 'edit') {
      const textarea = editorRef.current;
      const text = textarea?.value ?? currentNote.content;
      const matches = findAllMatches(text, query, caseSensitive);
      if (!matches.length) {
        findPositionRef.current = null;
        return `No matches for "${query}".`;
      }
      const docKey = `note:${currentNote.id}:${mode}`;
      const stored = findPositionRef.current;
      const position = advanceFindPosition(
        matches.length,
        stored && stored.docKey === docKey ? stored.position : -1,
        direction,
      );
      const match = matches[position];
      if (!match) return `No matches for "${query}".`;
      if (textarea) {
        textarea.focus();
        textarea.setSelectionRange(match.index, match.index + match.length);
        noteCaretRef.current[currentNote.id] = { start: match.index, end: match.index + match.length };
      }
      findPositionRef.current = { docKey, position };
      return `Match ${position + 1} of ${matches.length} for "${query}".`;
    }
    const root = annotationTools.documentRef.current;
    if (!root) return 'The note is not displayed.';
    return searchDomRoot(root, `note:${currentNote.id}:${mode}`, query, direction, caseSensitive, moveFocus);
  };

  /**
   * Start finding in the active document. PDF, ePub, and DOCX readers
   * have their own search boxes, so Ctrl+F focuses the box instead of
   * opening the Find dialog. Images have no text to search.
   */
  const startFind = () => {
    if (selectedTab === 'attachment' && attachment) {
      if (isImageAttachment(attachment.path)) {
        setStatusMessage('This image has no text to search.');
        return;
      }
      if (isReaderAttachment(attachment.path)) {
        const root = attachmentRef.current;
        if (root && focusReaderSearchBox(root)) return;
        setStatusMessage('The document search is not ready yet.');
        return;
      }
      setFindOpen(true);
      return;
    }
    if (currentNote) {
      setFindOpen(true);
      return;
    }
    setStatusMessage('Open a note or document to search within it.');
  };

  /**
   * All matches of a query as context snippets, for the Find dialog's
   * match list. Notes in edit mode search the editor text; notes in
   * reading mode and text attachments search the rendered document's
   * text nodes, with the snippet taken from the match's own node (a
   * paragraph is normally one node, so the surrounding words are
   * there). HTML attachments search the extracted text only, since
   * their preview frame cannot be selected inside; reader documents
   * have their own search box and are not listed here.
   */
  const listFindMatches = (query: string, caseSensitive: boolean): string[] => {
    if (!query) return [];
    if (selectedTab === 'attachment' && attachment) {
      if (isImageAttachment(attachment.path) || isReaderAttachment(attachment.path)) return [];
      if (/\.html?$/i.test(attachment.path)) {
        const template = document.createElement('template');
        template.innerHTML = attachment.text;
        return findMatchSnippets(template.content.textContent ?? '', query, caseSensitive);
      }
      const root = attachmentRef.current;
      if (!root) return [];
      return findDomMatches(root, query, caseSensitive).map((match) =>
        matchSnippet(match.node.data, { index: match.start, length: match.length }),
      );
    }
    if (!currentNote) return [];
    if (mode === 'edit') {
      const text = editorRef.current?.value ?? currentNote.content;
      return findMatchSnippets(text, query, caseSensitive);
    }
    const root = annotationTools.documentRef.current;
    if (!root) return [];
    return findDomMatches(root, query, caseSensitive).map((match) =>
      matchSnippet(match.node.data, { index: match.start, length: match.length }),
    );
  };

  /**
   * Move to one listed match by position. The dialog closes after this
   * (the caller handles that when moved is true), and the existing
   * Find-close effect then puts focus in the document at the stored
   * match; edit mode also selects the match text before closing, so
   * focus lands on it. Returns moved false, keeping the dialog open,
   * when the match cannot be moved to from here.
   */
  const jumpToFindMatch = (position: number): FindMatchJump => {
    const storedQuery = findQueryRef.current;
    if (!storedQuery) return { status: 'No previous search. Open Find first.', moved: false };
    const { query, caseSensitive } = storedQuery;
    if (selectedTab === 'attachment' && attachment) {
      if (isImageAttachment(attachment.path)) {
        return { status: 'This image has no text to search.', moved: false };
      }
      if (isReaderAttachment(attachment.path)) {
        return { status: 'This document has its own search box.', moved: false };
      }
      if (/\.html?$/i.test(attachment.path)) {
        return { status: 'This preview cannot be moved to from here.', moved: false };
      }
      const root = attachmentRef.current;
      if (!root) return { status: 'The document is not displayed.', moved: false };
      const matches = findDomMatches(root, query, caseSensitive);
      if (position < 0 || position >= matches.length) {
        return { status: `No matches for "${query}".`, moved: false };
      }
      selectDomMatch(matches, position);
      findPositionRef.current = { docKey: `attachment:${attachment.path}`, position };
      return { status: `Match ${position + 1} of ${matches.length} for "${query}".`, moved: true };
    }
    if (!currentNote) {
      return { status: 'Open a note or document to search within it.', moved: false };
    }
    if (mode === 'edit') {
      const textarea = editorRef.current;
      const text = textarea?.value ?? currentNote.content;
      const matches = findAllMatches(text, query, caseSensitive);
      const match = matches[position];
      if (!match) return { status: `No matches for "${query}".`, moved: false };
      if (textarea) {
        textarea.setSelectionRange(match.index, match.index + match.length);
        noteCaretRef.current[currentNote.id] = { start: match.index, end: match.index + match.length };
      }
      findPositionRef.current = { docKey: `note:${currentNote.id}:${mode}`, position };
      return { status: `Match ${position + 1} of ${matches.length} for "${query}".`, moved: true };
    }
    const root = annotationTools.documentRef.current;
    if (!root) return { status: 'The note is not displayed.', moved: false };
    const matches = findDomMatches(root, query, caseSensitive);
    if (position < 0 || position >= matches.length) {
      return { status: `No matches for "${query}".`, moved: false };
    }
    selectDomMatch(matches, position);
    findPositionRef.current = { docKey: `note:${currentNote.id}:${mode}`, position };
    return { status: `Match ${position + 1} of ${matches.length} for "${query}".`, moved: true };
  };

  /**
   * Repeat the last search after the Find dialog closed (F3 / Shift+F3).
   * Reader documents just refocus their search box; other documents
   * search with the stored term. Returns the status text, or undefined
   * when focus itself is the feedback.
   */
  const repeatFind = (direction: 'next' | 'prev'): string | undefined => {
    const stored = findQueryRef.current;
    if (!stored) return 'No previous search. Open Find first.';
    if (selectedTab === 'attachment' && attachment && isReaderAttachment(attachment.path)) {
      const root = attachmentRef.current;
      if (root && focusReaderSearchBox(root)) return undefined;
      return 'The document search is not ready yet.';
    }
    return searchDocument(stored.query, direction, stored.caseSensitive, true);
  };

  /**
   * Closing Find leaves focus in the document at the match, so the
   * context around it can be read and repeats start from there. The
   * dialog's own focus restore stands when no match is selected. This
   * runs after the dialog unmounts, so it wins over that restore.
   */
  useEffect(() => {
    if (findOpen) return;
    const stored = findPositionRef.current;
    const query = findQueryRef.current;
    if (!stored || !query) return;
    if (selectedTab === 'attachment' && attachment) {
      if (stored.docKey !== `attachment:${attachment.path}`) return;
      const root = attachmentRef.current;
      if (!root) return;
      const matches = findDomMatches(root, query.query, query.caseSensitive);
      if (focusDomMatch(matches, stored.position)) selectDomMatch(matches, stored.position);
      else tabPanelRef.current?.focus();
      return;
    }
    if (!currentNote || stored.docKey !== `note:${currentNote.id}:${mode}`) return;
    if (mode === 'edit') {
      editorRef.current?.focus();
      return;
    }
    const root = annotationTools.documentRef.current;
    if (!root) return;
    const matches = findDomMatches(root, query.query, query.caseSensitive);
    if (focusDomMatch(matches, stored.position)) selectDomMatch(matches, stored.position);
    else tabPanelRef.current?.focus();
    // Runs only on the open/close transition; the values above are from
    // the close render, which is what the focus target must reflect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findOpen]);
  type ThesaurusSelection =
    | { kind: 'plain'; start: number; end: number }
    | { kind: 'rich'; range: Range; element: HTMLElement };
  const [thesaurusRequest, setThesaurusRequest] = useState<{
    word: string;
    selection: ThesaurusSelection | null;
  } | null>(null);

  /** Capture the selected word, if any, before the thesaurus dialog takes focus. */
  const captureThesaurusRequest = () => {
    const textarea = editorRef.current;
    if (textarea && textarea.selectionStart !== textarea.selectionEnd) {
      return {
        word: textarea.value.slice(textarea.selectionStart ?? 0, textarea.selectionEnd ?? 0),
        selection: {
          kind: 'plain' as const,
          start: textarea.selectionStart ?? 0,
          end: textarea.selectionEnd ?? 0,
        },
      };
    }
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed) {
      const anchor = selection.anchorNode;
      const element = (anchor instanceof HTMLElement ? anchor : anchor?.parentElement)?.closest(
        '[contenteditable="true"]',
      ) as HTMLElement | null;
      if (element) {
        return {
          word: selection.toString(),
          selection: { kind: 'rich' as const, range: selection.getRangeAt(0).cloneRange(), element },
        };
      }
    }
    return { word: '', selection: null };
  };

  const replaceThesaurusSelection = (replacement: string) => {
    if (!currentNote || !thesaurusRequest?.selection) return;
    const selection = thesaurusRequest.selection;
    if (selection.kind === 'plain') {
      const content = currentNote.content;
      updateNoteContent(
        currentNote.id,
        content.slice(0, selection.start) + replacement + content.slice(selection.end),
      );
    } else {
      const domSelection = document.getSelection();
      if (domSelection) {
        domSelection.removeAllRanges();
        domSelection.addRange(selection.range);
        document.execCommand('insertText', false, replacement);
        selection.element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      }
    }
    setThesaurusRequest(null);
    setStatusMessage(`Replaced with “${replacement}”.`);
  };

  const addToCustomDictionary = async (word: string) => {
    if (!window.a11yNotebook) return;
    await persistSettings((prev) => ({
      ...prev,
      customDictionary: [...(prev.customDictionary ?? []), word],
    }));
  };

  const refreshVault = async () => {
    const root = vaultPathRef.current;
    const generation = vaultGenerationRef.current;
    const latest = await window.a11yNotebook?.vault.get();
    if (
      latest &&
      latest.path === root &&
      vaultPathRef.current === root &&
      !switchingRef.current &&
      generation === vaultGenerationRef.current
    )
      setVault(latest);
  };

  const [pasteLibraryPrompt, setPasteLibraryPrompt] = useState<{ name: string } | null>(null);
  const pasteLibraryResolver = useRef<((choice: PasteLibraryChoice) => void) | null>(null);
  const [pasteOrphanPrompt, setPasteOrphanPrompt] = useState<{ files: string[] } | null>(null);
  const pasteOrphanResolver = useRef<((result: PasteOrphanResult) => void) | null>(null);
  const [pasteBusy, setPasteBusy] = useState(false);

  const askPasteLibraryChoice = (name: string): Promise<PasteLibraryChoice> =>
    new Promise((resolve) => {
      pasteLibraryResolver.current = resolve;
      setPasteLibraryPrompt({ name });
    });

  const askPasteOrphanChoice = (files: string[]): Promise<PasteOrphanResult> =>
    new Promise((resolve) => {
      pasteOrphanResolver.current = resolve;
      setPasteOrphanPrompt({ files });
    });

  const [importChoicePrompt, setImportChoicePrompt] = useState<ImportPending | null>(null);
  const importChoiceResolver = useRef<
    ((result: { choice: ImportDialogChoice; name?: string; importAs?: ImportAsType }) => void) | null
  >(null);

  /**
   * Ask copy or Alius, the import-as type, and the file name for a
   * pending import — every import asks all three, pasted files
   * included; resolves 'cancel' when the dialog is dismissed.
   */
  const askImportChoice = (
    pending: ImportPending,
  ): Promise<{ choice: ImportDialogChoice; name?: string; importAs?: ImportAsType }> =>
    new Promise((resolve) => {
      importChoiceResolver.current = resolve;
      setImportChoicePrompt(pending);
    });

  const [pasteNotebookPrompt, setPasteNotebookPrompt] = useState<{ notebooks: string[]; current?: string } | null>(
    null,
  );
  const pasteNotebookResolver = useRef<((notebookPath: string | null) => void) | null>(null);
  const [pasteContentPrompt, setPasteContentPrompt] = useState<{
    source: PasteContentSource;
    notebookPath: string;
  } | null>(null);
  const pasteContentResolver = useRef<((choice: PasteContentChoice | null) => void) | null>(null);

  const [imageAltPrompt, setImageAltPrompt] = useState<{ initialAlt: string; fileName: string } | null>(null);
  const imageAltResolver = useRef<((alt: string | null) => void) | null>(null);

  /**
   * Ask for a pasted picture's description before it is stored into a
   * note: the source's description when it has one, shown for editing,
   * or a fresh ask when it has none. Resolves null when cancelled.
   */
  const askImageAlt = (initialAlt: string, fileName: string): Promise<string | null> =>
    new Promise((resolve) => {
      imageAltResolver.current = resolve;
      setImageAltPrompt({ initialAlt, fileName });
    });

  /** Ask which notebook a paste goes into (Q9); resolves null when the dialog is dismissed. */
  const askPasteNotebook = (notebooks: string[], current?: string): Promise<string | null> =>
    new Promise((resolve) => {
      pasteNotebookResolver.current = resolve;
      setPasteNotebookPrompt({ notebooks, current });
    });

  /** Ask the guided paste questions (note or attachment, format, name); resolves null on cancel. */
  const askPasteContentChoice = (
    source: PasteContentSource,
    notebookPath: string,
  ): Promise<PasteContentChoice | null> =>
    new Promise((resolve) => {
      pasteContentResolver.current = resolve;
      setPasteContentPrompt({ source, notebookPath });
    });

  /**
   * Finish a pending import with the user's copy-or-Alius choice. Returns
   * the created item and the updated view, or null when cancelled. The
   * optional currency check runs after the dialog (the library may have
   * changed while it was open) and before anything is written.
   */
  const completePendingImport = async (
    pending: ImportPending,
    isCurrent?: () => boolean,
  ): Promise<{ vault: VaultInfo; path: string } | null> => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.importComplete) {
      setStatusMessage('Finishing this import is unavailable.');
      return null;
    }
    const { choice, name, importAs } = await askImportChoice(pending);
    if (choice === 'cancel') return null;
    if (isCurrent && !isCurrent()) return null;
    return bridge.importComplete(pending, choice, importAs, name);
  };

  /**
   * Add a pasted library to Libraries without opening it (no-auto-open):
   * the library appears in the Libraries view and stays unopened until
   * the user opens it herself. The current library is untouched, so no
   * unsaved-changes guard is needed here.
   */
  const addPastedLibrary = async (libraryPath: string): Promise<boolean> => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.pasteLibraryAdd) {
      setStatusMessage('Adding a pasted library is unavailable.');
      return false;
    }
    try {
      const added = await bridge.pasteLibraryAdd(libraryPath);
      setSelectedTab('libraries');
      setStatusMessage(`Added library ${added.name}. Open it from Libraries when ready.`);
      refreshRecentLibraries();
      return true;
    } catch {
      setStatusMessage('Could not add the pasted library.');
      return false;
    }
  };

  /**
   * Destination notebook for a paste: the selected notebook, or the open
   * Notes & Files notebook. With none selected, ask (Q9) — the notebook
   * the user worked in most recently is offered first.
   */
  const resolvePasteNotebook = async (): Promise<string | null> => {
    if (!vault || securityLocked) {
      setStatusMessage('Open and unlock a library before pasting into it.');
      return null;
    }
    const current = linkTargetNotebook();
    if (current) return current;
    // With a note open, the Notes and Files grid lives in the navigation
    // pane for the open notebook: paste into it without asking, the same
    // as pasting from the Notes and Files tab itself.
    if (selectedNotebookPath && notebooks.includes(selectedNotebookPath)) return selectedNotebookPath;
    if (!notebooks.length) {
      setStatusMessage('Create a notebook first, then paste into it.');
      return null;
    }
    return askPasteNotebook(notebooks, settings.lastNotebookPath);
  };

  /** Paste one whole OS-copied file: validate, ask the import-as type, copy or Alius, and the file name, then finish. */
  const pasteWholeFile = async (source: string): Promise<void> => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.pasteFileStart || !bridge.pasteFileComplete) {
      setStatusMessage('Pasting files is unavailable in this build.');
      return;
    }
    const notebookPath = await resolvePasteNotebook();
    if (!notebookPath) return;
    const pending = await bridge.pasteFileStart(source, notebookPath);
    const { choice, name, importAs } = await askImportChoice(pending);
    if (choice === 'cancel' || !name) return;
    const created = await bridge.pasteFileComplete(pending, choice, name, importAs);
    setVault(created.vault);
    if (isAliusPath(created.path)) {
      setStatusMessage(`Imported ${name} as an Alius. The original file was kept.`);
      return;
    }
    setStatusMessage(`Pasted ${created.path.split('/').at(-1)} into ${notebookPath.split('/').at(-1)}.`);
  };

  /** Store pasted clipboard text or HTML after the guided questions. */
  const pasteClipboardContent = async (html: string, text: string): Promise<void> => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.pasteContent) {
      setStatusMessage('Pasting text is unavailable in this build.');
      return;
    }
    const hasHtml = html.trim().length > 0;
    const raw = hasHtml ? html : text;
    if (new TextEncoder().encode(raw).length > PASTE_TEXT_LIMIT_BYTES) {
      setStatusMessage('The pasted text is larger than 5 MB.');
      return;
    }
    const notebookPath = await resolvePasteNotebook();
    if (!notebookPath) return;
    // One sanitization serves every format: scripts and unsafe content
    // are gone, data-URL images stay for HTML notes, and the Markdown
    // and plain-text forms are derived from the clean HTML.
    const cleanHtml = hasHtml ? sanitizeNoteHtml(html, '', { keepDataImages: true }) : '';
    const plainText = hasHtml ? htmlPlainText(cleanHtml) : text;
    const source: PasteContentSource = {
      kind: hasHtml ? 'html' : 'text',
      text: plainText,
      ...(hasHtml ? { html } : {}),
    };
    const choice = await askPasteContentChoice(source, notebookPath);
    if (!choice) return;
    let stored: string;
    if (choice.format === 'markdown') {
      stored = hasHtml ? htmlToMarkdown(cleanHtml) : text;
      if (!stored.trim()) stored = plainText;
    } else if (choice.format === 'html') {
      stored = hasHtml ? cleanHtml : plainTextToHtml(text);
    } else {
      stored = plainText;
    }
    if (!stored.trim()) {
      setStatusMessage('Nothing to paste.');
      return;
    }
    const fileName = `${choice.name}${pasteContentExtension(choice.format)}`;
    const created = await bridge.pasteContent({
      notebookPath,
      fileName,
      kind: choice.storeAs,
      text: stored,
    });
    setVault(created.vault);
    // Pasted notes never open automatically: the user opens them when
    // ready (Tristen, 1.9.17 retest).
    setStatusMessage(`Pasted ${fileName} into ${notebookPath.split('/').at(-1)}.`);
  };

  /** Store a pasted picture as a picture attachment, keeping its description when the source provides one. */
  const pasteClipboardImage = async (file: File, html: string): Promise<void> => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.pasteContent) {
      setStatusMessage('Pasting pictures is unavailable in this build.');
      return;
    }
    const extension = pasteImageExtension(file.type);
    if (!extension) {
      setStatusMessage('Only PNG, JPEG, GIF, WebP, or BMP pictures can be pasted.');
      return;
    }
    if (file.size > PASTE_IMAGE_LIMIT_BYTES) {
      setStatusMessage('The pasted picture is larger than 20 MB.');
      return;
    }
    const notebookPath = await resolvePasteNotebook();
    if (!notebookPath) return;
    // A picture copied from a page may carry its description in the
    // copied HTML: the <img> alt text, or its figure's caption when the
    // image itself has none. Keep it as the picture's description (Q13).
    const sourceAlt = extractPastedImageDescription(html);
    const source: PasteContentSource = {
      kind: 'image',
      text: '',
      imageMimeType: file.type,
      imageName: file.name || undefined,
      ...(sourceAlt ? { altText: sourceAlt } : {}),
    };
    const choice = await askPasteContentChoice(source, notebookPath);
    if (!choice) return;
    const created = await bridge.pasteContent({
      notebookPath,
      fileName: `${choice.name}${extension}`,
      kind: 'attachment',
      image: await file.arrayBuffer(),
      imageMimeType: file.type,
      ...(choice.altText ? { altText: choice.altText } : {}),
    });
    setVault(created.vault);
    setStatusMessage(`Pasted ${created.path.split('/').at(-1)} into ${notebookPath.split('/').at(-1)}.`);
  };

  /**
   * Store a picture pasted into an open HTML note as an attachment beside
   * the note, and return the inline reference for the editor: the path
   * relative to the note, and the description the source provides (the
   * picture's file name when it provides none, so the inline image keeps
   * a description instead of being stripped as undescribed). Returns null
   * when the picture cannot be stored, after announcing why.
   */
  const insertPastedImageIntoNote = async (
    notePath: string,
    file: File,
    description: string | undefined,
  ): Promise<{ src: string; alt: string } | null> => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.pasteContent) {
      setStatusMessage('Pasting pictures is unavailable in this build.');
      return null;
    }
    const extension = pasteImageExtension(file.type);
    if (!extension) {
      setStatusMessage('Only PNG, JPEG, GIF, WebP, or BMP pictures can be pasted.');
      return null;
    }
    if (file.size > PASTE_IMAGE_LIMIT_BYTES) {
      setStatusMessage('The pasted picture is larger than 20 MB.');
      return null;
    }
    const notebookPath = notePath.split('/').slice(0, -1).join('/');
    if (!notebookPath) {
      setStatusMessage('Could not paste the picture into this note.');
      return null;
    }
    const stem = defaultPasteImageName(file.name);
    // A pasted picture needs a description. When the source already
    // carries one (a web-copied picture, for example), use it as-is
    // so the paste completes without interruption. Only when the
    // source provides none does the paste ask, with the file-name
    // stem as the starting value so accepting it keeps the picture
    // described; cancelling aborts the paste.
    const sourceAlt = description?.trim();
    const alt = sourceAlt
      ? sourceAlt
      : await askImageAlt(stem, file.name || `${stem}${extension}`);
    if (alt === null) {
      setStatusMessage('Image paste cancelled.');
      return null;
    }
    try {
      const created = await bridge.pasteContent({
        notebookPath,
        fileName: `${stem}${extension}`,
        kind: 'attachment',
        image: await file.arrayBuffer(),
        imageMimeType: file.type,
        altText: alt,
      });
      setVault(created.vault);
      const storedName = created.path.split('/').pop() ?? `${stem}${extension}`;
      setStatusMessage(`Pasted ${storedName} into ${notebookPath.split('/').at(-1)}.`);
      return { src: relativeLibraryPath(notebookPath, created.path), alt };
    } catch {
      setStatusMessage('Could not paste the picture.');
      return null;
    }
  };

  /**
   * The Notes and Files grid lives in the navigation pane while a note,
   * attachment, or cognitive tool is open (the main grid is unmounted
   * then, so the two never duplicate). Panel paste is available from
   * that grid too: without this, Ctrl+V with a note open reaches no
   * paste handler at all.
   */
  const notesGridInNavPane =
    !!vault &&
    !securityLocked &&
    (selectedTab === 'attachment' ||
      selectedTab === 'assets' ||
      openNotes.some((note) => note.id === selectedTab));

  /**
   * Paste OS-copied file paths into the current view: a folder becomes
   * a library in Libraries, a notebook in Notebooks, and a file goes
   * through the guided whole-file flow (copy or Alius, then the file
   * name) in Notebooks and Notes and Files. Shared by the native paste
   * event handler below and by the Ctrl+V handler, which reads the
   * paths from the main process instead of the event.
   */
  const pasteSystemFilePaths = async (paths: readonly string[]) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.pasteInspect) {
      setStatusMessage('Pasting files is not available in this build.');
      return;
    }
    for (const source of paths) {
      const info = await bridge.pasteInspect(source);
      if (selectedTab === 'libraries') {
        if (info.kind !== 'folder') {
          setStatusMessage('Only folders can become libraries. Paste files into a notebook instead.');
          continue;
        }
        const choice = await askPasteLibraryChoice(info.name);
        if (choice === 'cancel') continue;
        let libraryPath = source;
        let copied = false;
        if (choice === 'copy') {
          if (!bridge.pasteChooseFolder || !bridge.pasteLibraryCopy) {
            setStatusMessage('Copying a pasted library is unavailable.');
            continue;
          }
          const parent = await bridge.pasteChooseFolder('Paste library — choose where to save the copy');
          if (!parent) continue;
          const result = await bridge.pasteLibraryCopy(source, parent);
          libraryPath = result.path;
          copied = true;
        }
        const libraryInfo = await bridge.pasteInspect(libraryPath);
        if (libraryInfo.files.length) {
          if (!bridge.pasteOrganize) {
            setStatusMessage('Organizing pasted library files is unavailable.');
            continue;
          }
          const result = await askPasteOrphanChoice(libraryInfo.files);
          if (result.mode === 'cancel') {
            setStatusMessage(
              copied
                ? `Paste cancelled. The copy remains at ${libraryPath}; open it from Libraries when ready.`
                : 'Paste cancelled. The original folder was not added as a library.',
            );
            continue;
          }
          await bridge.pasteOrganize(
            libraryPath,
            libraryInfo.files,
            result.mode,
            result.mode === 'one' ? result.notebookName : undefined,
          );
        }
        await addPastedLibrary(libraryPath);
      } else if (selectedTab === 'notebooks') {
        if (!vault || securityLocked) {
          setStatusMessage('Open and unlock a library before pasting into it.');
          continue;
        }
        if (info.kind === 'folder') {
          if (!bridge.pasteNotebook) {
            setStatusMessage('Pasting a folder as a notebook is unavailable.');
            continue;
          }
          const result = await bridge.pasteNotebook(source);
          await refreshVault();
          setStatusMessage(`Pasted folder as notebook ${result.notebook}.`);
        } else {
          await pasteWholeFile(source);
        }
      } else {
        if (!vault || securityLocked) {
          setStatusMessage('Select a notebook in Notes and Files before pasting files.');
          continue;
        }
        if (info.kind !== 'file') {
          setStatusMessage('Only files can be pasted into Notes and Files. Paste folders into Notebooks.');
          continue;
        }
        await pasteWholeFile(source);
      }
    }
  };

  /**
   * Paste into the current panel. OS-copied files and folders keep their
   * existing paths (a folder becomes a notebook or a library); a whole
   * file now goes through the guided flow — validation, copy or Alius,
   * and file name — and clipboard text, HTML, or pictures start the
   * guided content flow instead of being dropped. Editor pastes are
   * untouched: the guard below leaves anything inside an editor alone.
   */
  const handlePanelPaste = async (event: ReactClipboardEvent<HTMLElement>) => {
    if (pasteBusy) return;
    const target = event.target as HTMLElement;
    if (target.closest('[contenteditable="true"], textarea, input, select')) return;
    if (
      selectedTab !== 'libraries' &&
      selectedTab !== 'notebooks' &&
      selectedTab !== 'notes-files' &&
      !notesGridInNavPane
    )
      return;
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.getPathForFile || !bridge.pasteInspect) {
      setStatusMessage('Pasting files is not available in this build.');
      return;
    }
    const files = event.clipboardData?.files;
    // OS-copied files carry a filesystem path; a pasted picture does
    // not, so it falls through to the clipboard-content flow below.
    const paths: string[] = [];
    let pastedImage: File | null = null;
    for (const file of Array.from(files ?? [])) {
      const resolved = bridge.getPathForFile(file);
      if (resolved) paths.push(resolved);
      else if (file.type.startsWith('image/')) pastedImage = file;
    }
    const html = event.clipboardData?.getData('text/html') ?? '';
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (files?.length && !paths.length && !pastedImage) {
      setStatusMessage('Could not read the pasted file paths.');
      return;
    }
    if (!paths.length && !pastedImage && !html.trim() && !text.trim()) {
      // Reaching here means Ctrl+V found nothing to paste: the entry
      // clipboard is empty (the grids only let the key through then) and
      // the system clipboard holds no file, picture, or text.
      announceStatus('Nothing to paste. Cut or copy an item first.');
      return;
    }
    event.preventDefault();
    setPasteBusy(true);
    try {
      if (!paths.length) {
        if (pastedImage) await pasteClipboardImage(pastedImage, html);
        else await pasteClipboardContent(html, text);
        return;
      }
      await pasteSystemFilePaths(paths);
    } catch (failure) {
      setStatusMessage(failure instanceof Error ? failure.message : 'Could not paste.');
    } finally {
      setPasteBusy(false);
    }
  };

  /**
   * Paste from the system clipboard on Ctrl+V with an empty entry
   * clipboard. A real keypress from grid focus never delivers the
   * native `paste` event the panel handler above relies on (1.9.34
   * retest: an Explorer-copied .docx and .txt did nothing), so this
   * reads the clipboard in the main process instead of waiting for
   * the event, then runs the same file, picture, and content flows.
   * The global key handler below calls it only where a paste can
   * land — the Libraries, Notebooks, and Notes and Files views — and
   * never inside an editor, a dialog, or the spreadsheet, whose own
   * Ctrl+V stays untouched.
   */
  const handleSystemClipboardPaste = async () => {
    if (pasteBusy) return;
    if (
      selectedTab !== 'libraries' &&
      selectedTab !== 'notebooks' &&
      selectedTab !== 'notes-files' &&
      !notesGridInNavPane
    )
      return;
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.readSystemClipboard || !bridge.pasteInspect) {
      setStatusMessage('Pasting files is not available in this build.');
      return;
    }
    const contents = await bridge.readSystemClipboard().catch(() => null);
    if (!contents) {
      setStatusMessage('Could not read the clipboard.');
      return;
    }
    if (!contents.paths.length && !contents.imagePng && !contents.html.trim() && !contents.text.trim()) {
      // The entry clipboard is empty (the caller only runs this then)
      // and the system clipboard holds no file, picture, or text.
      announceStatus('Nothing to paste. Cut or copy an item first.');
      return;
    }
    setPasteBusy(true);
    try {
      if (contents.paths.length) {
        await pasteSystemFilePaths(contents.paths);
      } else if (contents.imagePng) {
        // The picture arrives as a base64 PNG; the picture-paste flow
        // takes a File, so rebuild one from the bytes.
        const bytes = Uint8Array.from(atob(contents.imagePng), (character) => character.charCodeAt(0));
        await pasteClipboardImage(
          new File([bytes], 'Pasted image.png', { type: 'image/png' }),
          contents.html,
        );
      } else {
        await pasteClipboardContent(contents.html, contents.text);
      }
    } catch (failure) {
      setStatusMessage(failure instanceof Error ? failure.message : 'Could not paste.');
    } finally {
      setPasteBusy(false);
    }
  };

  const refreshLinkIndex = async () => {
    const root = vaultPathRef.current;
    const generation = vaultGenerationRef.current;
    const bookmarksGenerationAtFetch = bookmarksGenerationRef.current;
    const favoritesGenerationAtFetch = favoritesGenerationRef.current;
    const index = await window.a11yNotebook?.vault.getLinkIndex();
    const savedBookmarks = await window.a11yNotebook?.vault.getBookmarks();
    const savedFavorites = await window.a11yNotebook?.vault.getFavorites();
    if (switchingRef.current || vaultPathRef.current !== root || generation !== vaultGenerationRef.current) return;
    if (index) setLinks(index.links);
    // Same stale-fetch guard as the [vault] effect: a bookmark changed
    // while this refresh was in flight is newer than the fetched list.
    if (savedBookmarks && bookmarksGenerationRef.current === bookmarksGenerationAtFetch)
      setBookmarks(savedBookmarks);
    if (savedFavorites && favoritesGenerationRef.current === favoritesGenerationAtFetch)
      setFavorites(savedFavorites);
  };

  /**
   * Reload task links and drop any whose target no longer exists, so a
   * link to a note deleted outside the app (or before delete-time
   * cleanup existed) disappears on refresh instead of lingering as a
   * dead link. Never prunes when the library tree itself could not be
   * loaded: an empty tree would drop every link.
   */
  const refreshTaskLinks = async () => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.getTaskLinks || !bridge?.get) return;
    try {
      const [items, latest] = await Promise.all([bridge.getTaskLinks(), bridge.get()]);
      if (!latest) return;
      const existing = new Set(flattenEntries(latest.entries ?? []).map((entry) => entry.path));
      const kept = dropLinksToMissingTargets(items, existing);
      if (kept.length !== items.length && bridge.saveTaskLinks) {
        setTaskLinks(await bridge.saveTaskLinks(kept));
      } else {
        setTaskLinks(kept);
      }
    } catch {
      // Keep the displayed links when the reload fails.
    }
  };

  const brokenLinks = links.filter((link) => !link.resolved);

  const createBrokenLinkTarget = async (candidatePath: string) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.createNote) {
      setStatusMessage('Creating notes is unavailable.');
      return;
    }
    try {
      const updated = await bridge.createNote(candidatePath);
      setVault(updated);
      setStatusMessage(`Created ${candidatePath}.`);
      await refreshLinkIndex();
    } catch {
      setStatusMessage(`Could not create ${candidatePath}.`);
    }
  };

  const retargetBrokenLink = async (link: VaultLink, newPath: string) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.readNote || !bridge?.saveNote) {
      setStatusMessage('Editing notes is unavailable.');
      return;
    }
    if (!link.writtenTarget) {
      setStatusMessage('That link could not be retargeted.');
      return;
    }
    const open = openNotes.find((note) => note.path === link.sourcePath);
    if (open && open.content !== open.saved) {
      setStatusMessage(`Save or discard changes in ${link.sourcePath} before retargeting its link.`);
      return;
    }
    try {
      // A save for this note may still be in flight: read the disk
      // only once it has landed, so the retarget builds on the latest
      // content instead of the pre-save baseline.
      await waitForPendingNoteSave(link.sourcePath);
      const before = await bridge.readNote(link.sourcePath);
      const after = retargetLinkContent(before, link.sourcePath, link.writtenTarget, newPath);
      if (after === null) {
        setStatusMessage('That link was already changed.');
        await refreshLinkIndex();
        return;
      }
      await saveNoteTracked(link.sourcePath, after, before);
      if (open) {
        updateNoteContent(open.id, after, 'edit');
        setOpenNotes((items) => items.map((item) => (item.id === open.id ? { ...item, saved: after } : item)));
      }
      setStatusMessage(`Retargeted the link to ${newPath}.`);
      await refreshLinkIndex();
    } catch {
      setStatusMessage('Could not retarget that link.');
    }
  };

  const openLinkTarget = async (href: string) => {
    const currentNote = openNotes.find((item) => item.id === selectedTab);
    if (!currentNote) return;
    let targetTitle = href;
    let targetPath = links.find((link) => link.sourcePath === currentNote.path && link.targetPath === href)?.targetPath;
    if (href.startsWith('#wiki:')) {
      try {
        targetTitle = decodeURIComponent(href.slice('#wiki:'.length));
      } catch {
        targetTitle = href.slice('#wiki:'.length);
      }
      targetPath = links.find(
        (link) =>
          link.sourcePath === currentNote.path &&
          link.targetTitle.toLocaleLowerCase() === targetTitle.toLocaleLowerCase() &&
          link.resolved,
      )?.targetPath;
    } else {
      // Written targets are percent-encoded by the insert dialog
      // (spaces become %20, & becomes %26), while the link index
      // stores the decoded library path: decode each segment before
      // comparing, or an attached file with a space or & in its name
      // reads as missing. A literal % or malformed sequence in a real
      // filename survives the decode untouched, segment by segment.
      const cleanHref = decodeHrefPath(href.split('#')[0].split('?')[0]);
      const base = currentNote.path.includes('/')
        ? currentNote.path.slice(0, currentNote.path.lastIndexOf('/') + 1)
        : '';
      const normalizedParts: string[] = [...base.split('/').filter(Boolean)];
      for (const part of cleanHref.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') normalizedParts.pop();
        else normalizedParts.push(part);
      }
      const candidate = normalizedParts.join('/');
      targetTitle = candidate.split('/').at(-1) ?? candidate;
      const withExtension = /\.[^/]+$/.test(candidate) ? candidate : `${candidate}.md`;
      targetPath = links.find(
        (link) =>
          link.sourcePath === currentNote.path &&
          link.targetPath?.toLocaleLowerCase() === withExtension.toLocaleLowerCase(),
      )?.targetPath;
    }
    if (!targetPath) {
      setStatusMessage(`Missing note: ${targetTitle}.`);
      return;
    }
    const targetEntry = findEntry(vault?.entries ?? [], targetPath);
    if (targetEntry) await openEntry(targetEntry);
  };

  const convertActiveNoteFormat = async () => {
    const note = openNotes.find((item) => item.id === selectedTab);
    const bridge = window.a11yNotebook?.vault;
    if (!note || !bridge) return;
    if (await bridge.isNoteEncrypted?.(note.path)) {
      setStatusMessage('Decrypt this note to a separate unprotected copy before converting it.');
      return;
    }
    const from = /\.html?$/i.test(note.path) ? 'html' : 'markdown';
    const to = from === 'html' ? 'markdown' : 'html';
    const targetPath = note.path.replace(/\.(?:md|html|htm|txt)$/i, to === 'html' ? '.html' : '.md');
    if (!window.confirm(formatConversionWarning(note.content, from, to))) return;
    try {
      const converted = convertNoteContent(note.content, from, to, targetPath);
      const updated = await bridge.createNote(targetPath, converted);
      setVault(updated);
      const created = findEntry(updated.entries, targetPath);
      if (created) await openEntry(created);
      setStatusMessage(`Created ${to.toUpperCase()} copy. The original note was kept.`);
    } catch {
      setStatusMessage('Could not convert this note. Check whether a sibling note already exists.');
    }
  };

  const convertActiveNoteToOutline = async () => {
    const note = openNotes.find((item) => item.id === selectedTab);
    const bridge = window.a11yNotebook?.vault;
    if (!note || !bridge) return;
    if (!/\.md$/i.test(note.path) || /\.(?:outline|cards|grid)\.md$/i.test(note.path)) {
      setStatusMessage('Only Markdown notes can be converted to an outline.');
      return;
    }
    if (await bridge.isNoteEncrypted?.(note.path)) {
      setStatusMessage('Decrypt this note to a separate unprotected copy before converting it.');
      return;
    }
    const targetPath = note.path.replace(/\.md$/i, '.outline.md');
    const { outline, message } = outlineConversionWarning(note.content, targetPath);
    if (!outline) {
      setStatusMessage('This note has no content to convert to an outline.');
      return;
    }
    if (!window.confirm(message)) return;
    try {
      const updated = await bridge.createNote(targetPath, outline);
      setVault(updated);
      const created = findEntry(updated.entries, targetPath);
      if (created) await openEntry(created);
      setStatusMessage('Created outline copy. The original note was kept.');
    } catch {
      setStatusMessage('Could not create the outline. Check whether a sibling outline already exists.');
    }
  };

  const toggleActiveBookmark = async () => {
    const note = openNotes.find((item) => item.id === selectedTab);
    if (!note || !window.a11yNotebook) return;
    try {
      const nextBookmarks = await window.a11yNotebook.vault.toggleBookmark(note.path);
      setBookmarks(nextBookmarks);
      bookmarksGenerationRef.current += 1;
      const isBookmarked = nextBookmarks.some((bookmark) => bookmark.path === note.path);
      setStatusMessage(isBookmarked ? 'Note bookmarked.' : 'Bookmark removed.');
    } catch {
      setStatusMessage('Could not update the bookmark.');
    }
  };

  /**
   * The heading anchor at the reader's position in the rendered
   * document, for bookmarking from reading mode or the rich-text
   * editor, where there is no edit caret. The position is the heading
   * at or before the selection or the focused heading; when the note
   * has just opened and there is no position in the document yet, it
   * is the saved reading position, then the first heading (the top of
   * the note is where reading starts). Returns null only when the
   * reader is before the first heading, or the note has no headings.
   */
  const readingPositionAnchor = async (
    content: string,
    isHtml: boolean,
    path: string,
  ): Promise<Extract<BookmarkAnchor, { kind: 'heading' }> | null> => {
    const richEditor = document.querySelector<HTMLElement>('[role="textbox"][aria-label="Rich text editor"]');
    const root = mode === 'edit' ? richEditor : annotationTools.documentRef.current;
    if (!root) return null;
    const anchorForRenderedHeading = (heading: HTMLElement) => {
      const headings = [...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
      const wanted = normalizeHeadingText(heading.textContent?.trim() ?? '');
      const occurrence = headings
        .filter((candidate) => normalizeHeadingText(candidate.textContent?.trim() ?? '') === wanted)
        .indexOf(heading);
      const byText = headingAnchorForRenderedText(content, isHtml, wanted, Math.max(0, occurrence));
      if (byText) return byText;
      // The heading's text cannot be compared (a footnote reference, an
      // HTML entity, or another form the normalizer does not understand):
      // fall back to its position among the note's headings. The reading
      // view renders headings in source order, so the fallback only
      // applies when the rendered list has the same length as the source
      // list — a note with headings the source scan misses (setext,
      // blockquoted) keeps the old behavior instead of bookmarking the
      // wrong heading.
      const source = listHeadings(content, isHtml);
      const index = headings.indexOf(heading);
      return source.length === headings.length ? headingAnchorAtSourceIndex(content, isHtml, index) : null;
    };
    const { heading, hasPosition } = renderedHeadingAtSelection(root);
    if (heading) return anchorForRenderedHeading(heading);
    // The reader is in the document but before the first heading: the
    // saved position is stale, so there is no heading to bookmark.
    if (hasPosition) return null;
    try {
      const bridge = window.a11yNotebook?.vault;
      const saved = await bridge?.getReadingPosition?.(path);
      if (saved?.heading) {
        const anchor = headingAnchorForRenderedText(content, isHtml, saved.heading, saved.occurrence ?? 0);
        if (anchor) return anchor;
      }
    } catch {
      // A missing reading position just means no saved place to use.
    }
    const first = root.querySelector<HTMLElement>('h1, h2, h3, h4, h5, h6');
    return first ? anchorForRenderedHeading(first) : null;
  };

  // The exact source offset the reader is on in the rendered document:
  // the source line the selection sits in, by in-order alignment of the
  // rendered lines with the source lines. Null when there is no
  // selection in the document (a focused heading, or nothing yet) — the
  // heading-based reading position is the fallback then. The reading
  // position used to be heading-granular only, so a position bookmark
  // set while reading stored the section heading's offset and a jump to
  // it landed on the heading before the bookmarked spot.
  const readingPositionOffset = (content: string, isHtml: boolean): number | null => {
    const richEditor = document.querySelector<HTMLElement>('[role="textbox"][aria-label="Rich text editor"]');
    const root = mode === 'edit' ? richEditor : annotationTools.documentRef.current;
    if (!root) return null;
    const found = selectionRenderedSegments(root);
    if (!found || found.selectedIndex < 0) return null;
    return sourceOffsetForRenderedSegment(content, isHtml, found.segments, found.selectedIndex);
  };

  const addAnchoredBookmark = async (kind: 'heading' | 'position') => {
    const note = openNotes.find((item) => item.id === selectedTab);
    if (!note) {
      // A PDF has no note to anchor on, but it has pages: the position
      // command sets a page-and-spot bookmark there. The heading
      // command has no heading to bookmark in a PDF, so it says so and
      // points at the position command instead of silently setting the
      // same page-and-spot bookmark H and B would both set. The naming
      // prompt is pre-filled with the page, the way a heading bookmark
      // is pre-filled with its heading.
      if (selectedTab === 'attachment' && attachment && /\.pdf$/i.test(attachment.path)) {
        if (kind === 'heading') {
          setStatusMessage(
            'Heading bookmarks are for notes. Press Ctrl+Alt+B to bookmark this page and spot.',
          );
          return;
        }
        const api = pdfBookmarkRef.current;
        if (!api) {
          setStatusMessage('The PDF is not ready yet.');
          return;
        }
        const spot = api.getCurrentSpot();
        if (!spot) {
          setStatusMessage('The PDF is not ready yet.');
          return;
        }
        setBookmarkNameRequest({
          path: attachment.path,
          anchor: { kind: 'page', page: spot.page, offset: spot.offset },
          suggestedName: `Page ${spot.page}`,
        });
        return;
      }
      // The keyboard path reaches this command even when the palette
      // shows it disabled (a preview open, or no note open at all):
      // say so instead of silently doing nothing.
      setStatusMessage('Open a note or PDF to set a bookmark.');
      return;
    }
    if (!window.a11yNotebook) return;
    const isHtml = /\.html?$/i.test(note.path);
    // The edit caret when there is a plain-text editor. Reading mode
    // and the rich-text editor have no textarea, so a caret read there
    // is always 0 — the first heading, or no heading at all — instead
    // of the heading the reader is on. That is why Alt+Ctrl+H stopped
    // creating the bookmark at the cursor: notes open in reading mode
    // by default, so the shortcut usually ran with no edit caret. The
    // reading position is used instead whenever there is no textarea.
    const textareaCaret = editorRef.current?.selectionStart;
    let anchor: BookmarkAnchor;
    let offset: number;
    if (textareaCaret !== undefined) {
      offset = textareaCaret;
      if (kind === 'heading') {
        const headingAnchor = headingAnchorAt(note.content, isHtml, textareaCaret);
        if (!headingAnchor) {
          setStatusMessage('No heading at or before the cursor to bookmark.');
          return;
        }
        anchor = headingAnchor;
      } else {
        anchor = { kind: 'offset', offset: textareaCaret };
      }
    } else {
      const readingAnchor = await readingPositionAnchor(note.content, isHtml, note.path);
      if (kind === 'heading') {
        if (!readingAnchor) {
          setStatusMessage('No heading at or before the cursor to bookmark.');
          return;
        }
        anchor = readingAnchor;
      } else {
        // A position bookmark records the exact line the reader is on,
        // not the section heading: the selection's rendered line maps
        // back to its source line. Only when there is no selection in
        // the document does it fall back to the section heading's
        // offset (the saved reading position, or the top of the note).
        const exact = readingPositionOffset(note.content, isHtml);
        anchor = {
          kind: 'offset',
          offset:
            exact ?? (readingAnchor ? (resolveBookmarkAnchor(note.content, isHtml, readingAnchor) ?? 0) : 0),
        };
      }
      offset = anchor.kind === 'offset' ? anchor.offset : (resolveBookmarkAnchor(note.content, isHtml, anchor) ?? 0);
    }
    // The naming dialog destroys the document selection — its input
    // re-anchors the selection, and unmounting drops it at the end of
    // the document — so capture the reader's place first and put it
    // back when the dialog closes. A plain-text edit caret is not a
    // document selection and survives focus changes on its own, so
    // nothing is captured for it.
    bookmarkSelectionRef.current =
      editorRef.current && mode === 'edit' ? null : captureDocumentSelection();
    if (kind === 'heading') {
      const headingAnchor = anchor as Extract<BookmarkAnchor, { kind: 'heading' }>;
      // The name prompt is pre-filled with the heading as the reader sees
      // it; the user accepts it or types a better name.
      setBookmarkNameRequest({
        path: note.path,
        anchor: headingAnchor,
        suggestedName: normalizeHeadingText(headingAnchor.text),
      });
    } else {
      const context = surroundingText(note.content, offset, 200);
      setBookmarkNameRequest({
        path: note.path,
        anchor,
        suggestedName:
          surroundingText(note.content, offset) ||
          note.path.split('/').pop()?.replace(/\.[^.]+$/, '') ||
          'Bookmark',
        ...(context ? { context } : {}),
      });
    }
  };

  const submitBookmarkName = async (name: string) => {
    const request = bookmarkNameRequest;
    if (!request || !window.a11yNotebook) return;
    try {
      const nextBookmarks = await window.a11yNotebook.vault.addBookmark(
        request.path,
        request.anchor,
        name,
        request.context,
      );
      setBookmarks(nextBookmarks);
      bookmarksGenerationRef.current += 1;
      setStatusMessage(
        request.anchor.kind === 'heading'
          ? `Bookmarked heading "${name}".`
          : request.anchor.kind === 'page'
            ? `Bookmarked "${name}" on page ${request.anchor.page}.`
            : `Bookmarked "${name}".`,
      );
    } catch {
      throw new Error('Could not add the bookmark.');
    }
  };

  const removeBookmarkById = async (id: string) => {
    if (!window.a11yNotebook) return;
    try {
      setBookmarks(await window.a11yNotebook.vault.removeBookmark(id));
      bookmarksGenerationRef.current += 1;
      setStatusMessage('Bookmark removed.');
    } catch {
      setStatusMessage('Could not remove the bookmark.');
    }
  };

  // The cognitive-tool asset currently open in the Assets workspace, if
  // any: the workspace reports it through onCurrentAsset, so
  // add-to-favorites can favorite the open Grid or flashcard deck
  // (with its asset type, so opening the favorite returns to the
  // Assets workspace instead of the spreadsheet or note view).
  const currentAssetRef = useRef<{ path: string; type: string } | null>(null);

  // A favorite is a template when it is a note in the Templates folder
  // (and not a cognitive-tool asset): opening it creates a new note
  // from the template instead of editing the template itself.
  const isTemplateFavorite = (favorite: VaultFavorite) =>
    favorite.kind === 'note' && favorite.path.startsWith('Templates/') && !assetRegistry.resolve(favorite.path);

  /**
   * Load every template's content and open the New note from template
   * dialog, pre-selecting initialPath when given (the template
   * activated in the Templates view). A template is a template because
   * it is a file in the Templates folder; provenance is not required,
   * so a cloud-sync replacement cannot hide it (see
   * listTemplateEntries).
   */
  const openNewNoteFromTemplate = (initialPath?: string) => {
    if (!vault) {
      setStatusMessage('Open a library before using a template.');
      return;
    }
    const root = vault.path;
    void Promise.all(
      templateEntries.map(async (entry) => ({
        id: `user:${entry.path}`,
        name: templateDisplayName(entry.name),
        content: await window.a11yNotebook!.vault.readNote(entry.path),
        format: /\.html?$/i.test(entry.path) ? ('html' as const) : ('markdown' as const),
      })),
    )
      .then((templates) => {
        if (switchingRef.current || vaultPathRef.current !== root) return;
        setUserTemplates(templates);
        setInitialTemplateId(initialPath ? `user:${initialPath}` : undefined);
        setActiveDialog('template');
      })
      .catch(() => setStatusMessage('Could not load templates.'));
  };

  /**
   * Activating a template in the Templates view creates a new note
   * from it, exactly like opening a template favorite. The dialog
   * starts at the library root so the new note never lands inside the
   * Templates folder.
   */
  const createNoteFromTemplateEntry = (entry: VaultEntry) => {
    setTemplateInitialNotebookPath('');
    openNewNoteFromTemplate(entry.path);
  };

  /** "Edit template": open the template itself, in editing mode. */
  const editTemplateEntry = async (entry: VaultEntry) => {
    await openEntry(entry);
    forceEditNoteRef.current = entry.path;
    pendingEditorFocusRef.current = { path: entry.path };
    setMode('edit');
    announceStatus(`Editing template ${templateDisplayName(entry.name)}.`);
  };

  /**
   * Open a favorite and return the announcement for it, or null when
   * nothing announces (a template opens the new-note dialog, which
   * speaks for itself; a deleted target is dropped and reported by the
   * caller). An asset favorite reopens in the Assets workspace; every
   * other type reuses the normal open path for its target.
   */
  const openFavorite = async (favorite: VaultFavorite): Promise<string | null> => {
    if (!vault) return null;
    // The path settles whether this is a cognitive tool: a favorite
    // saved without an asset type still reopens in Cognitive Tools,
    // and a '.csv' Grid favorite from an earlier version opens as the
    // spreadsheet it now is.
    const assetInfo = cognitiveAssetInfoForPath(favorite.path);
    if (assetInfo) {
      setAssetInitialPath(favorite.path);
      setAssetSelectionVersion((version) => version + 1);
      setAssetTabOpen(true);
      setSelectedTab('assets');
      return `Opened ${favorite.name}, ${assetInfo.typeLabel}.`;
    }
    const entry = findEntry(vault.entries, favorite.path);
    if (!entry) {
      // A deleted target vanishes silently: refresh the list so the
      // stale favorite drops, and say so once.
      const saved = await window.a11yNotebook?.vault.getFavorites().catch(() => undefined);
      if (saved) setFavorites(saved);
      announceStatus('This favorite is no longer available.');
      return null;
    }
    if (isTemplateFavorite(favorite)) {
      try {
        const content = await window.a11yNotebook!.vault.readNote(entry.path);
        setInitialTemplateId(undefined);
        setTemplateInitialNotebookPath(undefined);
        setUserTemplates([
          {
            id: `user:${entry.path}`,
            name: entry.name.replace(/\.(?:md|html|htm|txt)$/i, ''),
            content,
            format: /\.html?$/i.test(entry.path) ? ('html' as const) : ('markdown' as const),
          },
        ]);
        setActiveDialog('template');
      } catch {
        announceStatus('Could not load the template.');
      }
      return null;
    }
    await openEntry(entry);
    return `Opened ${favorite.name}.`;
  };

  // Favorited items carry a spoken suffix in the Notes and Files and
  // Notebooks grids ("Plan.md, favorite, Alt+1"), with the same text
  // as the name cell's tooltip; non-favorites display exactly as before.
  const favoriteNameSuffix = (entry: VaultEntry): string | undefined => {
    const favorite = favorites.find((item) => item.path === entry.path);
    return favorite ? favoriteGridSuffix(favorite) : undefined;
  };

  // The item add-to-favorites acts on: the selected library item first,
  // then the open note, then the cognitive-tool asset open in the Assets
  // workspace. Returns the favorite's path and asset type, or null when
  // nothing is selected.
  const selectedFavoriteTarget = (): { path: string; assetType?: string } | null => {
    if (treeSelection)
      return { path: treeSelection, assetType: cognitiveAssetInfoForPath(treeSelection)?.assetType };
    const note = openNotes.find((item) => item.id === selectedTab);
    if (note) return { path: note.path, assetType: cognitiveAssetInfoForPath(note.path)?.assetType };
    if (selectedTab === 'assets' && currentAssetRef.current)
      return { path: currentAssetRef.current.path, assetType: currentAssetRef.current.type };
    return null;
  };

  const addFavoriteForSelection = async () => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge) return;
    if (!vault) {
      announceStatus('Open a library before adding a favorite.');
      return;
    }
    const target = selectedFavoriteTarget();
    if (!target) {
      announceStatus('Select an item before adding it to Favorites.');
      return;
    }
    try {
      const before = favorites.length;
      const next = await bridge.addFavorite(target.path, undefined, undefined, target.assetType);
      favoritesGenerationRef.current += 1;
      setFavorites(next);
      const added = next.find((favorite) => favorite.path === target.path);
      if (next.length === before) announceStatus('Already a favorite.');
      else announceStatus(addedToFavoritesMessage(added?.name ?? 'item', added?.shortcut));
    } catch {
      announceStatus('Could not add the favorite.');
    }
  };

  const toggleFavoriteForEntry = async (entry: VaultEntry) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge) return;
    try {
      const existing = favorites.find((favorite) => favorite.path === entry.path);
      const next = await bridge.toggleFavorite(entry.path);
      favoritesGenerationRef.current += 1;
      setFavorites(next);
      if (existing) announceStatus(`Removed ${existing.name} from Favorites.`);
      else {
        const added = next.find((favorite) => favorite.path === entry.path);
        announceStatus(addedToFavoritesMessage(added?.name ?? entry.name, added?.shortcut));
      }
    } catch {
      announceStatus('Could not change the favorite.');
    }
  };

  // Where focus lands in the Favorites view after a context-menu
  // removal next renders: the next favorite's button, the previous
  // favorite's at the end of the list, or the Manage Favorites button
  // when the list is empty. The removed button unmounts, which would
  // otherwise drop focus to <body> (the menu's own focus restore
  // targets that same removed button).
  const pendingFavoriteFocusRef = useRef<string | 'manage' | null>(null);
  useEffect(() => {
    const pending = pendingFavoriteFocusRef.current;
    if (!pending) return;
    pendingFavoriteFocusRef.current = null;
    if (selectedTab !== 'favorites') return;
    const target =
      pending === 'manage'
        ? (document.getElementById('favorites-manage-button') ?? document.getElementById('favorites-heading'))
        : Array.from(document.querySelectorAll<HTMLElement>('[data-favorite-id]')).find(
            (element) => element.dataset.favoriteId === pending,
          );
    target?.focus();
  }, [favorites, selectedTab]);

  /**
   * Remove Favorite on a favorite's context menu: immediate, no
   * confirmation (Manage Favorites removal still asks first). The
   * freed shortcut slot backfills to a shortcut-less favorite in the
   * store, as every removal does.
   */
  const removeFavoriteFromView = async (favorite: VaultFavorite) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge) return;
    const ordered = sortFavorites(favorites);
    const index = ordered.findIndex((item) => item.id === favorite.id);
    const landing = ordered[index + 1] ?? ordered[index - 1];
    pendingFavoriteFocusRef.current = landing ? landing.id : 'manage';
    try {
      const next = await bridge.removeFavorite(favorite.id);
      favoritesGenerationRef.current += 1;
      setFavorites(next);
      announceStatus(`Removed ${favorite.name} from Favorites.`);
    } catch {
      pendingFavoriteFocusRef.current = null;
      announceStatus('Could not remove the favorite.');
    }
  };

  /**
   * Ctrl+N in the Favorites view: the Add Favorites dialog saves
   * immediately on "Add selected to Favorites" — unlike the Manage
   * Favorites browse dialog, nothing is staged for Apply. Each added
   * favorite is auto-assigned the lowest free shortcut slot, and the
   * announcement names the slots the saved list actually carries
   * (no shortcut wording when all ten slots are taken). A failed
   * save throws back to the dialog, which stays open with the
   * checked items intact.
   */
  const addFavoritesDirectly = async (items: FavoriteBrowseItem[]) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge) throw new Error('Favorites are unavailable.');
    const { next } = stageBrowseFavorites(
      favorites,
      items,
      () => crypto.randomUUID(),
      () => new Date().toISOString(),
    );
    const saved = await bridge.saveFavorites(next);
    favoritesGenerationRef.current += 1;
    setFavorites(saved);
    setActiveDialog(null);
    const messages = items.flatMap((item) => {
      const added = saved.find((favorite) => favorite.path === item.path);
      return added ? [addedToFavoritesMessage(added.name, added.shortcut)] : [];
    });
    if (messages.length) announceStatus(messages.join(' '));
  };

  // Declining the root-assets move offer is remembered for this
  // library only, so the offer never nags on later launches. The root
  // tools stay visible in their grid either way.
  const dismissRootAssetMoveOffer = () => {
    void persistSettings((prev) => ({ ...prev, rootAssetMoveOfferDismissed: true }));
    setStatusMessage(
      'Library root cognitive tools will stay at the library root. This offer will not be shown again for this library.',
    );
    document.getElementById('root-assets-heading')?.focus();
  };

  const moveRootCognitiveAssets = async (destination: string) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.moveRootCognitiveAssets)
      throw new Error('Open a library before moving cognitive tools.');
    // Never move the open asset out from under unsaved edits.
    const blocked = rootCognitiveAssets.filter(
      (entry) => currentAssetRef.current?.path === entry.path && (assetDirty || assetBusy),
    );
    const moving = rootCognitiveAssets.filter((entry) => !blocked.includes(entry));
    const failed = blocked.map((entry) => entry.name);
    let moved = 0;
    if (moving.length) {
      // One confirmed operation for every root tool: the dialog the
      // user just used is the confirmation, so no native dialog asks
      // again per file. Link repair still runs for each file.
      const result = await bridge.moveRootCognitiveAssets(
        moving.map((entry) => entry.path),
        destination,
      );
      setVault(result.vault);
      moved = result.moved.length;
      failed.push(...result.failed);
      for (const path of result.moved) {
        if (currentAssetRef.current?.path === path) {
          setAssetInitialPath(`${destination}/${path}`);
          setAssetSelectionVersion((version) => version + 1);
        }
        if (treeSelection === path) setTreeSelection(`${destination}/${path}`);
      }
    }
    if (moved && failed.length)
      setStatusMessage(
        `Moved ${moved} cognitive ${moved === 1 ? 'tool' : 'tools'} from the library root to ${destination}. Could not move ${failed.join(', ')}.`,
      );
    else if (moved)
      setStatusMessage(
        `Moved ${moved} cognitive ${moved === 1 ? 'tool' : 'tools'} from the library root to ${destination}.`,
      );
    else throw new Error(`Could not move ${failed.join(', ')} to ${destination}.`);
    // The offer and its grid are gone once everything moved; land
    // focus on the Notes and Files heading instead of the body. When
    // some tools remain, their grid heading is the landing.
    rootMoveCompletedRef.current = true;
  };

  // Closing the naming dialog — saved or cancelled — puts the reader's
  // document selection back where it was when the dialog opened, so the
  // next bookmark set, or Ctrl+Alt+J's "current position", reads the
  // line the reader was on instead of falling back to the first heading.
  // The restore runs in an effect after the dialog has unmounted, not
  // here: the Modal's own focus restore (to the previously focused
  // element) runs during unmount, and focusing that element can
  // collapse a selection restored before it — intermittently, which is
  // how a second Ctrl+Alt+B from the same spot sometimes suggested the
  // first heading and would have stored offset 0 (Windows release E2E,
  // 12/11/2026). Restoring after unmount makes the selection the last
  // word, deterministically.
  const closeBookmarkNameDialog = () => {
    setBookmarkNameRequest(null);
  };

  useEffect(() => {
    if (bookmarkNameRequest) return;
    const captured = bookmarkSelectionRef.current;
    if (!captured) return;
    bookmarkSelectionRef.current = null;
    restoreDocumentSelection(captured);
  }, [bookmarkNameRequest]);

  // Jump to the next bookmark after the cursor in the open note or PDF,
  // wrapping to the first bookmark when past the last. A single bookmark
  // jumps to itself; with no bookmarks the jump says so instead of
  // silently doing nothing. The landing reuses the list-activation jump
  // (pendingBookmarkAnchor), so focus, selection, and the announcement
  // behave exactly as they do from the Bookmarks list.
  const jumpToNextBookmark = async () => {
    const note = openNotes.find((item) => item.id === selectedTab);
    if (note) {
      const isHtml = /\.html?$/i.test(note.path);
      const ordered = orderBookmarksByOffset(
        note.content,
        isHtml,
        bookmarks.filter((bookmark) => bookmark.path === note.path),
      );
      if (ordered.length === 0) {
        setStatusMessage('No bookmarks in this note.');
        return;
      }
      // The current position: the edit caret when there is a plain-text
      // editor, otherwise the exact line the reader is on (or the
      // heading at or before the selection, or the saved position when
      // reading has not started). "Next" is after that line, not after
      // its section heading: a bookmark earlier in the same section is
      // behind the reader, not next.
      const textarea = editorRef.current;
      let currentOffset: number;
      let readingAnchor: Extract<BookmarkAnchor, { kind: 'heading' }> | null = null;
      if (textarea && mode === 'edit') {
        currentOffset = textarea.selectionStart;
      } else {
        readingAnchor = await readingPositionAnchor(note.content, isHtml, note.path);
        const exact = readingPositionOffset(note.content, isHtml);
        currentOffset =
          exact ?? (readingAnchor ? (resolveBookmarkAnchor(note.content, isHtml, readingAnchor) ?? 0) : 0);
      }
      // A position bookmark the last jump landed on, when the reader is
      // still on it: in reading mode it lands on its bookmarked line
      // (or its containing heading, when the line cannot be located),
      // and in edit mode its line starts before its offset, so the
      // "next after the position" search below would pick the bookmark
      // just landed on instead of the one after it. A heading bookmark
      // needs no such check: the reading position is its heading, and
      // the edit caret lands past its line start, so the search already
      // moves past it. When the reader is still on the landed position
      // bookmark, the next bookmark is the one after it in document
      // order.
      let target: VaultBookmark | undefined;
      const landed = bookmarkJumpRef.current;
      if (landed && landed.path === note.path && landed.anchor.kind === 'offset') {
        const landedOffset = resolveBookmarkAnchor(note.content, isHtml, landed.anchor);
        const landedIndex = ordered.findIndex((item) => sameAnchor(item.bookmark.anchor, landed.anchor));
        if (landedIndex >= 0 && landedOffset !== null) {
          let stillOn = false;
          if (textarea && mode === 'edit') {
            const span = lineSpanAt(note.content, landedOffset);
            stillOn = !!span && textarea.selectionStart >= span.start && textarea.selectionStart <= span.end;
          } else {
            const selection = window.getSelection();
            const selectionText = selection?.toString().trim() ?? '';
            const landedHeading = headingAnchorAt(note.content, isHtml, landedOffset);
            // The landing selects the bookmarked line's first words
            // (the Find method), so a selection starting that line
            // means the reader is still on the landed bookmark — in
            // the same section, so a same-words line in another
            // section does not count.
            const landedLine = renderedLineAtOffset(note.content, landedOffset);
            const lineText = landedLine?.text ?? '';
            stillOn =
              lineText !== '' &&
              selectionText !== '' &&
              lineText.startsWith(selectionText) &&
              sameAnchor(landedHeading, readingAnchor);
          }
          if (stillOn) target = ordered[(landedIndex + 1) % ordered.length].bookmark;
        }
      }
      if (!target) {
        target = ordered.find((item) => item.offset > currentOffset)?.bookmark ?? ordered[0].bookmark;
      }
      const anchor = target.anchor;
      if (!anchor) return;
      const label = target.name ?? normalizeHeadingText(target.title);
      setPendingBookmarkAnchor({
        path: note.path,
        anchor,
        nonce: Date.now(),
        ...(target.name ? { name: target.name } : {}),
        announceName: label,
      });
      return;
    }
    if (selectedTab === 'attachment' && attachment && /\.pdf$/i.test(attachment.path)) {
      const api = pdfBookmarkRef.current;
      if (!api) {
        setStatusMessage('The PDF is not ready yet.');
        return;
      }
      // A PDF spot is an exact page and offset, so "next" is a plain
      // page-order comparison — no still-on-the-landing check is needed:
      // the landed spot is the current spot, and the next bookmark is
      // strictly after it.
      const current = api.getCurrentSpot();
      if (!current) {
        setStatusMessage('The PDF is not ready yet.');
        return;
      }
      const ordered = bookmarks
        .filter((bookmark) => bookmark.path === attachment.path && bookmark.anchor?.kind === 'page')
        .map((bookmark) => ({
          bookmark,
          anchor: bookmark.anchor as Extract<BookmarkAnchor, { kind: 'page' }>,
        }))
        .sort((a, b) => a.anchor.page - b.anchor.page || a.anchor.offset - b.anchor.offset);
      if (ordered.length === 0) {
        setStatusMessage('No bookmarks in this PDF.');
        return;
      }
      const next =
        ordered.find(
          (item) =>
            item.anchor.page > current.page ||
            (item.anchor.page === current.page && item.anchor.offset > current.offset),
        ) ?? ordered[0];
      const label = next.bookmark.name ?? normalizeHeadingText(next.bookmark.title);
      setPendingBookmarkAnchor({
        path: attachment.path,
        anchor: next.anchor,
        nonce: Date.now(),
        ...(next.bookmark.name ? { name: next.bookmark.name } : {}),
        announceName: label,
      });
      return;
    }
    // The keyboard path reaches this command even when the palette shows
    // it disabled (a preview open, or no note open at all): say so
    // instead of silently doing nothing.
    setStatusMessage('Open a note or PDF to jump to a bookmark.');
  };

  // The rendered heading an anchor points at. The heading at the
  // anchor's source index wins when the rendered list lines up with the
  // source list: its position cannot be confused by two headings that
  // read the same after formatting is stripped (`Hello *world*` and
  // `Hello world` both read `Hello world`, and an occurrence counted
  // one way indexes the wrong one the other way). When the text cannot
  // be compared at all (a footnote reference, an HTML entity, or
  // another form the normalizer does not understand), the position is
  // the only reading — the reading view renders headings in source
  // order. Text matching is the fallback when the lists do not line up
  // (a note with headings the source scan misses: setext, blockquoted).
  const findRenderedHeading = (
    headings: HTMLElement[],
    content: string,
    isHtml: boolean,
    jumpHeading: Extract<BookmarkAnchor, { kind: 'heading' }>,
  ): HTMLElement | null => {
    const wanted = normalizeHeadingText(jumpHeading.text);
    const matches = headings.filter(
      (heading) => normalizeHeadingText(heading.textContent?.trim() ?? '') === wanted,
    );
    const index = headingSourceIndex(content, isHtml, jumpHeading);
    const positioned =
      index !== null && listHeadings(content, isHtml).length === headings.length
        ? (headings[index] ?? null)
        : null;
    if (positioned && normalizeHeadingText(positioned.textContent?.trim() ?? '') === wanted) return positioned;
    return matches[jumpHeading.occurrence] ?? matches[0] ?? positioned;
  };

  // Focus the heading a bookmark points at in the reading view. Returns
  // the focused heading, or null when there is no heading to land on (a
  // position bookmark before the first heading, or a note with no
  // headings). The comparison uses the rendered heading text: an anchor
  // stores the heading as written in source (`Hello *world*`), while the
  // reading view shows it formatted (`Hello world`). When the text
  // cannot be compared at all (a footnote reference, an HTML entity, or
  // another form the normalizer does not understand), the heading is
  // found by its position among the note's headings instead — the
  // reading view renders headings in source order.
  // Focus alone does not move a screen reader's virtual cursor, so the
  // heading's text is selected after focus lands — exactly the way Find
  // selects a match: a range anchored on the heading's own text nodes
  // at an exact character offset. Selecting the whole element
  // (range.selectNodeContents) anchors the selection on the element
  // instead, with no character position for the virtual cursor to
  // follow — that is why jumps moved focus but the reading position
  // stayed put. A heading with no text at all (an image-only heading)
  // has nothing to select, so focus itself is the landing there;
  // a heading with text still needs the live text-node selection.
  // Returns the heading only when the landing is verified.
  const focusBookmarkHeading = (content: string, isHtml: boolean, anchor: BookmarkAnchor): HTMLElement | null => {
    const jumpHeading = readingJumpHeading(content, isHtml, anchor);
    if (!jumpHeading) return null;
    const container = annotationTools.documentRef.current;
    const headings = container
      ? [...container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')]
      : [];
    const target = findRenderedHeading(headings, content, isHtml, jumpHeading);
    if (!target) return null;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus();
    const selected = selectElementText(target);
    try {
      target.scrollIntoView({ block: 'start' });
    } catch {
      // Scrolling is best-effort; the focus landing is what matters.
    }
    const selection = window.getSelection();
    const hasText = (target.textContent?.trim() ?? '') !== '';
    return document.activeElement === target &&
      (!hasText ||
        (selected &&
          !!selection?.anchorNode &&
          selection.anchorNode.nodeType === Node.TEXT_NODE &&
          target.contains(selection.anchorNode)))
      ? target
      : null;
  };

  // Land a bookmark on the exact line it points at in the reading view,
  // the Find way: select the line's first words as a text-node range at
  // the occurrence the source offset identifies, then focus and
  // re-select (focus can drop the selection, as Find's repeat path
  // re-selects after moving focus). A screen reader's virtual cursor
  // follows the selection, not the focus alone — and the selection is
  // re-placed after focus lands, so it is the most recent move — but
  // the focus itself must stay in the document for the cursor to
  // follow it at all.
  //
  // The focus goes to the line's containing heading, not to the line's
  // own element. Focusing the line's element put JAWS into forms mode
  // in reading mode, where there is nothing to edit: a <p> or <li>
  // with a tabindex is a focusable text container, and a focusable
  // list item is read as a listbox (a task line's <li> even contains
  // the task checkbox). The heading is the reading-mode-appropriate
  // focus target — the same one resume and heading jumps already use,
  // and the one that never engages forms mode. Only a line with no
  // heading before it (before the first heading) falls back to its own
  // element: there is no heading to take focus. Returns the focused
  // element, or null when the line cannot be located: the caller falls
  // back to the containing heading. A position bookmark used to land on
  // its containing heading instead, because the heading landing ran
  // first and always succeeded — the jump announced the bookmark's name
  // but moved focus to the heading before the bookmarked spot.
  const focusBookmarkLine = (content: string, isHtml: boolean, anchor: BookmarkAnchor): HTMLElement | null => {
    const container = annotationTools.documentRef.current;
    if (!container) return null;
    const offset = resolveBookmarkAnchor(content, isHtml, anchor);
    if (offset === null) return null;
    const line = renderedLineAtOffset(content, offset);
    if (!line || !line.text) return null;
    if (!selectRenderedLineAt(container, line.text, line.occurrences)) return null;
    const selection = window.getSelection();
    const element = selection?.anchorNode?.parentElement ?? null;
    if (!element || !container.contains(element)) return null;
    // The line stays in view: focus moves to the heading without
    // scrolling, so the line is scrolled into view first.
    try {
      element.scrollIntoView({ block: 'center' });
    } catch {
      // Scrolling is best-effort; the focus landing is what matters.
    }
    // The containing heading takes focus — the reading-mode target
    // that never engages forms mode — unless the line is the heading
    // itself or there is no heading before it, in which case the
    // line's own element does.
    const heading = headingAtElement(container, element);
    const target = heading && heading !== element ? heading : element;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    // Focusing can drop the selection: re-select the line, as Find does
    // after moving focus to a match. The re-selection is the most
    // recent move, so the virtual cursor rests on the bookmarked line
    // while DOM focus rests on its heading.
    if (!selectRenderedLineAt(container, line.text, line.occurrences)) return null;
    const reselected = window.getSelection();
    return document.activeElement === target &&
      !!reselected?.anchorNode &&
      reselected.anchorNode.nodeType === Node.TEXT_NODE &&
      container.contains(reselected.anchorNode)
      ? target
      : null;
  };

  // The reading-mode landing for a bookmark: a position bookmark lands
  // on its exact line; a heading bookmark lands on its heading, falling
  // back to its line when the heading cannot be found. Either way the
  // fallback is the containing heading, never the top of the note.
  const landReadingBookmark = (
    content: string,
    isHtml: boolean,
    anchor: BookmarkAnchor,
  ): HTMLElement | null => {
    if (anchor.kind === 'heading') {
      return focusBookmarkHeading(content, isHtml, anchor) ?? focusBookmarkLine(content, isHtml, anchor);
    }
    return focusBookmarkLine(content, isHtml, anchor) ?? focusBookmarkHeading(content, isHtml, anchor);
  };

  // Move the caret to the bookmarked place in the rich-text editor, which
  // has no textarea: the edit branch of the jump cannot use editorRef.
  // A heading anchor selects the heading's text (a collapsed caret does
  // not move the virtual cursor); a position anchor selects the rendered
  // text of the line at its offset, falling back to the start of the
  // editor only when that line cannot be found. The heading text is
  // selected as a text-node range, the way Find selects a match — a
  // whole-element selection leaves the virtual cursor where it was.
  // Returns true when the editor has focus and a live selection is in place.
  const focusRichTextBookmark = (content: string, isHtml: boolean, anchor: BookmarkAnchor): boolean => {
    const editor = document.querySelector<HTMLElement>('[role="textbox"][aria-label="Rich text editor"]');
    if (!editor) return false;
    editor.focus();
    const selection = window.getSelection();
    if (!selection) return false;
    if (anchor.kind === 'heading') {
      const jumpHeading = readingJumpHeading(content, isHtml, anchor);
      if (!jumpHeading) return false;
      const headings = [...editor.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
      const target = findRenderedHeading(headings, content, isHtml, jumpHeading);
      if (!target) return false;
      // A heading with no text (an image-only heading) has nothing to
      // select: the editor holding focus is the landing.
      if ((target.textContent?.trim() ?? '') === '') return document.activeElement === editor;
      if (!selectElementText(target)) return false;
    } else {
      const offset = resolveBookmarkAnchor(content, isHtml, anchor);
      const line = offset === null ? null : renderedLineAtOffset(content, offset);
      if (!line || !line.text || !selectRenderedLineAt(editor, line.text, line.occurrences)) {
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        return document.activeElement === editor;
      }
    }
    return (
      document.activeElement === editor &&
      selection.rangeCount > 0 &&
      selection.toString().length > 0 &&
      !!selection.anchorNode &&
      editor.contains(selection.anchorNode)
    );
  };

  // A bookmark jump suppresses the next resume only while that note stays
  // open. Leaving the note forgets the jump, so reopening the note
  // resumes normally instead of re-landing on the old bookmark.
  useEffect(() => {
    if (bookmarkJumpRef.current && bookmarkJumpRef.current.path !== currentNote?.path) {
      bookmarkJumpRef.current = null;
    }
  }, [currentNote?.path]);

  // After a bookmark with an anchor is activated, land the caret (edit
  // mode) or focus (reading view) at the anchored place once the note is
  // the current one. The first attempt is deferred a tick: opening a note
  // (or switching to it) can change the mode in a later effect in the
  // same commit, which swaps the editor for the reading view (or the
  // reverse) and destroys whatever the jump just focused — that is how a
  // jump used to land and then lose focus, leaving the reader at the top
  // of the note. The anchor is only cleared once the landing is verified
  // (focus really is on the target), and a landing that cannot be made
  // yet is retried a bounded number of times instead of being dropped.
  useEffect(() => {
    if (!pendingBookmarkAnchor || currentNote?.path !== pendingBookmarkAnchor.path) return;
    const { anchor } = pendingBookmarkAnchor;
    const isHtml = /\.html?$/i.test(currentNote.path);
    const offset = resolveBookmarkAnchor(currentNote.content, isHtml, anchor);
    if (offset === null) {
      setPendingBookmarkAnchor(null);
      setStatusMessage('That bookmarked heading no longer exists in the note.');
      return;
    }
    const path = currentNote.path;
    const content = currentNote.content;
    const jumpHeading = readingJumpHeading(content, isHtml, anchor);
    const headingName = jumpHeading ? normalizeHeadingText(jumpHeading.text) : null;
    // A jump-to-next jump announces its bookmark by name; a list
    // activation announces the heading it landed on, as before.
    const label = pendingBookmarkAnchor.announceName ?? headingName;
    const announce = () =>
      setStatusMessage(label ? `Jumped to ${label}.` : 'Jumped to the bookmarked place.');
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const tryLand = () => {
      if (cancelled) return;
      attempts += 1;
      const textarea = editorRef.current;
      if (textarea && mode === 'edit') {
        textarea.focus();
        // A collapsed caret does not move the virtual cursor: select the
        // heading's text for a heading anchor, or the line at the offset
        // for a position anchor.
        const span = headingTextSpan(content, isHtml, anchor) ?? lineSpanAt(content, offset);
        const start = span?.start ?? offset;
        const end = span?.end ?? offset;
        try {
          textarea.setSelectionRange(start, end);
        } catch {
          // The caret landing is best-effort; the note is open either way.
        }
        if (
          document.activeElement === textarea &&
          textarea.selectionStart === start &&
          textarea.selectionEnd === end
        ) {
          bookmarkJumpRef.current = { path, anchor };
          recordJumpLanding(path, content, isHtml, anchor);
          setPendingBookmarkAnchor(null);
          announce();
          return;
        }
      } else if (mode === 'edit' && focusRichTextBookmark(content, isHtml, anchor)) {
        bookmarkJumpRef.current = { path, anchor };
        recordJumpLanding(path, content, isHtml, anchor);
        setPendingBookmarkAnchor(null);
        announce();
        return;
      } else if (mode !== 'edit') {
        const target = landReadingBookmark(content, isHtml, anchor);
        if (target && document.activeElement === target) {
          bookmarkJumpRef.current = { path, anchor };
          recordJumpLanding(path, content, isHtml, anchor, target);
          setPendingBookmarkAnchor(null);
          announce();
          return;
        }
      }
      if (attempts < 10) {
        timer = setTimeout(tryLand, 50);
        return;
      }
      // The target never became focusable: focus already rests on the
      // note's main region (opening the note requests it), which is the
      // top of the note, so the jump still lands the reader in the note.
      bookmarkJumpRef.current = { path, anchor };
      setPendingBookmarkAnchor(null);
      setStatusMessage('Opened at the bookmarked place.');
    };
    timer = setTimeout(tryLand, 0);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingBookmarkAnchor, currentNote, mode]);

  // Land on a bookmark in the already-open note right now, the Find
  // way: select and focus synchronously instead of going through the
  // pending-anchor effect. The effect path stays for notes that still
  // need opening or switching to. Returns true only when focus and a
  // live selection are both on the bookmarked spot, mirroring the
  // effect's verification; a failed landing returns false so the
  // caller can fall back to the effect's retry loop.
  const landOnBookmarkNow = (note: OpenNote, anchor: BookmarkAnchor): boolean => {
    const isHtml = /\.html?$/i.test(note.path);
    const content = note.content;
    const offset = resolveBookmarkAnchor(content, isHtml, anchor);
    if (offset === null) return false;
    const textarea = editorRef.current;
    if (textarea && mode === 'edit') {
      textarea.focus();
      const span = headingTextSpan(content, isHtml, anchor) ?? lineSpanAt(content, offset);
      const start = span?.start ?? offset;
      const end = span?.end ?? offset;
      try {
        textarea.setSelectionRange(start, end);
      } catch {
        return false;
      }
      if (
        document.activeElement === textarea &&
        textarea.selectionStart === start &&
        textarea.selectionEnd === end
      ) {
        bookmarkJumpRef.current = { path: note.path, anchor };
        recordJumpLanding(note.path, content, isHtml, anchor);
        return true;
      }
      return false;
    }
    if (mode === 'edit' && focusRichTextBookmark(content, isHtml, anchor)) {
      bookmarkJumpRef.current = { path: note.path, anchor };
      recordJumpLanding(note.path, content, isHtml, anchor);
      return true;
    }
    if (mode !== 'edit') {
      const target = landReadingBookmark(content, isHtml, anchor);
      if (target && document.activeElement === target) {
        bookmarkJumpRef.current = { path: note.path, anchor };
        recordJumpLanding(note.path, content, isHtml, anchor, target);
        return true;
      }
      return false;
    }
    return false;
  };

  // Activate a bookmark from the Bookmarks list. When its note is
  // already the current tab, land on it directly (above) instead of
  // routing through openEntry: openEntry re-requests focus in the main
  // region, and for a note whose origin record is gone — a cloud sync
  // replacing the file drops it, so the note reads as unmanaged — that
  // request is issued only after an awaited encryption check, in a
  // later commit than the jump. It lands after the bookmark landing
  // and yanks focus back to the top of the note: the jump announces,
  // the selection sits on the bookmarked text, but programmatic focus
  // rests on the tab panel. Landing directly issues no such request,
  // so there is nothing to race the jump. A direct landing that cannot
  // be made yet (the view still settling) falls back to the
  // pending-anchor effect, still without openEntry — the note is
  // already current, so there is nothing for it to open. Other notes
  // keep the pending-anchor path with openEntry, where the landing is
  // scheduled in the same commit as the focus request and cannot be
  // yanked by it. PDF bookmarks keep that path too: their landing
  // waits on the reader's bookmark API.
  const activateListBookmark = async (bookmark: VaultBookmark): Promise<void> => {
    const entry = findEntry(vault?.entries ?? [], bookmark.path);
    if (!entry) return;
    let anchor = bookmark.anchor ?? null;
    if (!anchor) {
      // A file-level bookmark (the note toggle) has no spot of its
      // own: jump to where reading stopped in that note, the saved
      // reading position, and say so. With no saved position there is
      // nowhere to jump to, so the note simply opens.
      const bridge = window.a11yNotebook?.vault;
      const saved = await bridge?.getReadingPosition?.(bookmark.path).catch(() => null);
      if (saved?.heading) {
        anchor = { kind: 'heading', text: saved.heading, occurrence: saved.occurrence ?? 0 };
      } else {
        void openEntry(entry);
        const label = bookmark.name ?? normalizeHeadingText(bookmark.title);
        setStatusMessage(label ? `Opened ${label}.` : 'Opened the bookmarked note.');
        return;
      }
    }
    if (anchor.kind === 'page') {
      setPendingBookmarkAnchor({
        path: bookmark.path,
        anchor,
        nonce: Date.now(),
        ...(bookmark.name ? { name: bookmark.name } : {}),
      });
      void openEntry(entry);
      return;
    }
    if (currentNote && currentNote.path === bookmark.path) {
      selectEntry(entry);
      if (landOnBookmarkNow(currentNote, anchor)) {
        // The jump announcement, the way the pending-anchor effect
        // announces it: the heading the jump landed under, or the
        // generic message when there is no heading — never the
        // bookmark's stored title (a position bookmark before the
        // first heading has no heading to name).
        const isHtml = /\.html?$/i.test(currentNote.path);
        const jumpHeading = readingJumpHeading(currentNote.content, isHtml, anchor);
        const label = jumpHeading ? normalizeHeadingText(jumpHeading.text) : null;
        setStatusMessage(label ? `Jumped to ${label}.` : 'Jumped to the bookmarked place.');
        return;
      }
      setPendingBookmarkAnchor({
        path: bookmark.path,
        anchor,
        nonce: Date.now(),
        ...(bookmark.name ? { name: bookmark.name } : {}),
      });
      return;
    }
    setPendingBookmarkAnchor({
      path: bookmark.path,
      anchor,
      nonce: Date.now(),
      ...(bookmark.name ? { name: bookmark.name } : {}),
    });
    void openEntry(entry);
  };

  // After a PDF bookmark is activated, land the reader on its page and
  // spot once the PDF is the open attachment. The reader mounts (and
  // registers its bookmark API) after the open, so a missing API is
  // retried a bounded number of times instead of being dropped; the
  // jump itself waits for the page to render inside the reader.
  useEffect(() => {
    if (!pendingBookmarkAnchor || pendingBookmarkAnchor.anchor.kind !== 'page') return;
    const { path, anchor } = pendingBookmarkAnchor;
    if (selectedTab !== 'attachment' || attachment?.path !== path) return;
    const label =
      pendingBookmarkAnchor.announceName ?? pendingBookmarkAnchor.name ?? `Page ${anchor.page}`;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const tryJump = () => {
      if (cancelled) return;
      attempts += 1;
      const api = pdfBookmarkRef.current;
      if (!api) {
        if (attempts < 60) {
          timer = setTimeout(tryJump, 50);
          return;
        }
        setPendingBookmarkAnchor(null);
        setStatusMessage('The PDF could not be opened.');
        return;
      }
      void api.jumpToSpot({ page: anchor.page, offset: anchor.offset }).then((landed) => {
        if (cancelled) return;
        setPendingBookmarkAnchor(null);
        setStatusMessage(landed ? `Jumped to ${label}.` : 'That bookmarked page could not be opened.');
      });
    };
    timer = setTimeout(tryJump, 0);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [pendingBookmarkAnchor, selectedTab, attachment?.path, setStatusMessage]);

  // Resume a note in reading mode at the heading the reader had reached.
  // A bookmark jump takes precedence: when one is pending, this stays out
  // of its way instead of fighting it for the scroll position.
  useEffect(() => {
    if (mode !== 'read-only' || !currentNote || pendingBookmarkAnchor) return;
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.getReadingPosition) return;
    const path = currentNote.path;
    const jumped = bookmarkJumpRef.current;
    if (jumped && jumped.path === path) {
      bookmarkJumpRef.current = null;
      // The reader just landed on a bookmark (or switched views after
      // one): keep the reader at the bookmarked place instead of
      // resuming to the saved reading position. Only when the landing
      // cannot be made does it fall through to the normal resume below.
      const jumpedTarget = landReadingBookmark(
        currentNote.content,
        /\.html?$/i.test(currentNote.path),
        jumped.anchor,
      );
      if (jumpedTarget) {
        setStatusMessage(
          jumped.anchor.kind === 'heading'
            ? `Jumped to ${jumpedTarget.textContent?.trim() ?? 'the bookmarked heading'}.`
            : 'Jumped to the bookmarked place.',
        );
        return;
      }
    }
    let cancelled = false;
    void bridge
      .getReadingPosition(path)
      .then((saved) => {
        if (cancelled || !saved?.heading) return;
        // A bookmark jump that landed while this load was in flight owns
        // the focus now: resuming to the saved position would yank the
        // reader off the bookmarked heading.
        if (bookmarkJumpRef.current?.path === path) return;
        // The reader may have moved on since this note opened — a
        // bookmark activation, a click into the document, or focus on a
        // control such as a Bookmarks-list button. The resume restores
        // where reading stopped last time; it must not yank focus away
        // from what the reader is doing now. It lands only while focus
        // is still where opening the note left it (the tab panel) or
        // nowhere yet.
        const active = document.activeElement as HTMLElement | null;
        if (active && active !== document.body && active !== tabPanelRef.current) return;
        const container = annotationTools.documentRef.current;
        const headings = container ? [...container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')] : [];
        const wanted = normalizeHeadingText(saved.heading);
        const matches = headings.filter(
          (heading) => normalizeHeadingText(heading.textContent?.trim() ?? '') === wanted,
        );
        const target = matches[saved.occurrence ?? 0] ?? matches[0];
        if (target) {
          if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
          target.focus();
          try {
            target.scrollIntoView({ block: 'start' });
          } catch {
            // Scrolling is best-effort; the focus landing is what matters.
          }
          setStatusMessage(`Resumed at ${saved.heading}.`);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, currentNote?.path]);

  // Track the heading reached while reading, and save it (debounced, with
  // a flush when leaving the note) so reopening resumes there. The
  // position is where the reader actually is, not only where the window
  // scrolled to: a bookmark jump lands focus on its heading, and a click
  // or a screen-reader move puts the selection in a section, and either
  // can sit below the top of the viewport — the last heading at or above
  // the viewport top is then the section BEFORE the reader's place, so
  // deriving the position from scroll geometry alone saves the wrong
  // heading and reopening resumes there. Focus and selection moves
  // record the place directly, and a scroll keeps the recorded place
  // while its heading is still on screen instead of overwriting it with
  // the geometry value.
  useEffect(() => {
    if (mode !== 'read-only' || !currentNote) return;
    const path = currentNote.path;
    const onScroll = () => {
      const container = annotationTools.documentRef.current;
      if (!container) return;
      const headings = [...container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')].map((heading) => ({
        text: heading.textContent?.trim() ?? '',
        top: heading.getBoundingClientRect().top,
      }));
      const current = readingPlaceIfVisible(container, path) ?? notePositionFromHeadings(headings);
      if (current) recordReadingPosition(path, current.heading, current.occurrence);
    };
    const onFocusIn = () => {
      const container = annotationTools.documentRef.current;
      if (!container) return;
      const focused = document.activeElement;
      if (!(focused instanceof HTMLElement) || !container.contains(focused) || focused === container) return;
      const position = headingPositionForElement(container, focused);
      if (position) recordReadingPosition(path, position.heading, position.occurrence);
    };
    const onSelectionChange = () => {
      const container = annotationTools.documentRef.current;
      if (!container) return;
      const { heading } = renderedHeadingAtSelection(container);
      if (!heading) return;
      const position = headingPositionForElement(container, heading);
      if (position) recordReadingPosition(path, position.heading, position.occurrence);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('focusin', onFocusIn);
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('selectionchange', onSelectionChange);
      flushReadingPosition(path);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, currentNote?.path]);

  // Drop fallback-undo histories for notes that are no longer open.
  useEffect(() => {
    const openIds = new Set(openNotes.map((note) => note.id));
    for (const id of editHistoriesRef.current.keys()) {
      if (!openIds.has(id)) {
        editHistoriesRef.current.delete(id);
        noteSnapshotsRef.current.delete(id);
        purgeTimelineNote(undoTimelineRef.current, id);
      }
    }
  }, [openNotes]);

  const handleProtectedUnprotect = async () => {
    if (!protectedRequest) return;
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.setProtection) throw new Error('Protection is unavailable.');
    const updated = await bridge.setProtection(protectedRequest.blockingPath, false);
    setVault(updated);
    const request = protectedRequest;
    setProtectedRequest(null);
    if (request.action === 'edit') {
      setMode('edit');
    } else if (request.action === 'rename') {
      renameEntry(request.targetPath, true);
    } else if (request.action === 'move') {
      setItemDialog({ action: 'move', path: request.targetPath });
    } else if (request.action === 'paste-move') {
      const pending = pendingPasteRef.current;
      pendingPasteRef.current = null;
      if (pending) void runLibraryPaste(pending.source, pending.destination, true);
    } else if (request.action === 'delete') {
      void deleteEntry(request.targetPath, true);
    } else if (request.action === 'delete-permanent') {
      void deleteEntryPermanently(request.targetPath, true);
    }
  };

  /**
   * After staged Organize Library changes are applied, remap open notes,
   * the selected tab, the tree selection, and the selected notebook to
   * their new paths, and close tabs whose path is gone. Only notes whose
   * path changed are re-read, so dirty notes are never clobbered; a
   * move or rename commit already refuses to run while any note is dirty.
   */
  const applyOrganizeResult = (ops: StagedOp[], finalVault: VaultInfo, partial: boolean) => {
    // Remap open-note paths synchronously first: the filesystem moves
    // have already committed, so anything that runs on the new vault —
    // the annotations load, the external-change check — must see the new
    // paths, not the stale old ones. The old code re-read every moved
    // note before remapping, so in the window between the new vault
    // landing and the remap the open note still pointed at its old path:
    // the annotations load rejected with ENOENT and "Could not load
    // annotations." overwrote "Staged changes applied.", and the
    // external-change check read the note as deleted and announced a
    // spurious conflict. Content is still re-read asynchronously below;
    // a move never changes content, so the remap never waits on it.
    const remappedNotes = openNotes.map((note) => {
      const nextPath = remapPathAfterOps(note.path, ops);
      if (nextPath === null) return null;
      if (nextPath === note.path) return note;
      return {
        ...note,
        id: nextPath,
        path: nextPath,
        title: nextPath
          .split('/')
          .at(-1)!
          .replace(/\.(?:md|html|htm|txt)$/i, ''),
      };
    });
    setOpenNotes(remappedNotes.filter((note): note is OpenNote => note !== null));
    setSelectedTab((current) => {
      if (!openNotes.some((note) => note.id === current)) return current;
      return remapPathAfterOps(current, ops) ?? 'notes-files';
    });
    setTreeSelection((current) => (current ? remapPathAfterOps(current, ops) : current));
    setSelectedNotebookPath((current) => (current ? (remapPathAfterOps(current, ops) ?? undefined) : current));
    for (const note of openNotes) synchronization.clearConflict(note.path);
    setVault(finalVault);
    setStatusMessage(
      partial
        ? 'Some staged changes applied. The remaining changes are still staged in the Organize Library dialog.'
        : 'Staged changes applied.',
    );
    const bridge = window.a11yNotebook?.vault;
    if (!bridge) return;
    void (async () => {
      const refreshed = await Promise.all(
        openNotes.map(async (note) => {
          const nextPath = remapPathAfterOps(note.path, ops);
          if (nextPath === null) return null;
          if (nextPath === note.path) return note;
          try {
            const content = await bridge.readNote(nextPath);
            return {
              ...note,
              id: nextPath,
              path: nextPath,
              title: nextPath
                .split('/')
                .at(-1)!
                .replace(/\.(?:md|html|htm|txt)$/i, ''),
              content,
              saved: content,
            };
          } catch {
            return {
              ...note,
              id: nextPath,
              path: nextPath,
              title: nextPath.split('/').at(-1) ?? note.title,
            };
          }
        }),
      );
      setOpenNotes(refreshed.filter((note): note is OpenNote => note !== null));
      setSelectedTab((current) => {
        if (!openNotes.some((note) => note.id === current)) return current;
        return remapPathAfterOps(current, ops) ?? 'notes-files';
      });
      setTreeSelection((current) => (current ? remapPathAfterOps(current, ops) : current));
      setSelectedNotebookPath((current) => (current ? (remapPathAfterOps(current, ops) ?? undefined) : current));
      for (const note of openNotes) synchronization.clearConflict(note.path);
    })();
  };

  const deleteEntry = async (entryPath: string, bypassProtection = false, skipTaskGuard = false) => {
    if (!bypassProtection && findProtectionBlockInTree(vault?.entries ?? [], entryPath)) {
      openProtectedRequest(entryPath, 'delete');
      return;
    }
    if (!skipTaskGuard) {
      // Tasks are checklist lines inside notes: deleting a note deletes
      // its tasks with it. Warn first, naming the count, so the loss is
      // never a surprise. A notebook counts the tasks in every note
      // inside it.
      const entry = findEntry(vault?.entries ?? [], entryPath);
      const taskCount = tasks.filter(
        (task) => task.path === entryPath || task.path.startsWith(`${entryPath}/`),
      ).length;
      if (taskCount > 0) {
        setDeleteGuard({
          path: entryPath,
          name: entry?.name ?? entryPath.split('/').at(-1) ?? entryPath,
          kind: entry?.kind === 'notebook' ? 'notebook' : 'note',
          permanent: false,
          taskCount,
        });
        return;
      }
    }
    const affectedNotes = openNotes.filter((item) => item.path === entryPath || item.path.startsWith(`${entryPath}/`));
    if (
      affectedNotes.some((item) => item.content !== item.saved) &&
      !window.confirm('This item contains unsaved note changes. Continue and discard them?')
    ) {
      return;
    }
    try {
      const updated = await window.a11yNotebook?.vault.delete(entryPath);
      if (!updated) return;
      setVault(updated);
      if (findEntry(updated.entries, entryPath)) return;
      setOpenNotes((current) =>
        current.filter((item) => item.path !== entryPath && !item.path.startsWith(`${entryPath}/`)),
      );
      if (affectedNotes.some((item) => item.id === selectedTab)) setSelectedTab('notes-files');
    } catch {
      setStatusMessage('Could not delete the selected item.');
    }
  };

  const deleteEntryPermanently = async (entryPath: string, bypassProtection = false, skipTaskGuard = false) => {
    if (!bypassProtection && findProtectionBlockInTree(vault?.entries ?? [], entryPath)) {
      openProtectedRequest(entryPath, 'delete-permanent');
      return;
    }
    if (!skipTaskGuard) {
      const entry = findEntry(vault?.entries ?? [], entryPath);
      const taskCount = tasks.filter(
        (task) => task.path === entryPath || task.path.startsWith(`${entryPath}/`),
      ).length;
      if (taskCount > 0) {
        setDeleteGuard({
          path: entryPath,
          name: entry?.name ?? entryPath.split('/').at(-1) ?? entryPath,
          kind: entry?.kind === 'notebook' ? 'notebook' : 'note',
          permanent: true,
          taskCount,
        });
        return;
      }
    }
    const affectedNotes = openNotes.filter((item) => item.path === entryPath || item.path.startsWith(`${entryPath}/`));
    const hasUnsavedChanges = affectedNotes.some((item) => item.content !== item.saved);
    try {
      const updated = await window.a11yNotebook?.vault.deletePermanently(entryPath, hasUnsavedChanges);
      if (!updated) return;
      setVault(updated);
      if (findEntry(updated.entries, entryPath)) return;
      setOpenNotes((current) =>
        current.filter((item) => item.path !== entryPath && !item.path.startsWith(`${entryPath}/`)),
      );
      if (affectedNotes.some((item) => item.id === selectedTab)) setSelectedTab('notes-files');
      setStatusMessage('Item permanently deleted.');
    } catch {
      setStatusMessage('Could not delete the selected item.');
    }
  };

  const renameEntry = (entryPath: string, bypassProtection = false) => {
    if (!bypassProtection && findProtectionBlockInTree(vault?.entries ?? [], entryPath)) {
      openProtectedRequest(entryPath, 'rename');
      return;
    }
    setItemDialog({ action: 'rename', path: entryPath, name: entryPath.split('/').at(-1) });
  };

  /**
   * Remap open notes, the selected tab, the tree selection, and the
   * selected notebook after an entry moves from `source` to
   * `destination`, then re-read the moved notes. Shared by the Move and
   * Rename dialog (submitItem) and by cut-and-paste moves: the
   * filesystem move has committed, so the annotations load and the
   * external-change check must see the new paths, not the stale old
   * ones, while the content re-read below awaits — a load for the old
   * path rejects with ENOENT and a missing file reads as an external
   * deletion. A move never changes content, so the synchronous remap
   * lands first and the re-read follows.
   */
  const remapOpenStateAfterMove = async (source: string, destination: string) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge) return;
    const moved = (relative: string) =>
      relative === source || relative.startsWith(`${source}/`) ? destination + relative.slice(source.length) : relative;
    setSelectedNotebookPath((current) => (current ? moved(current) : current));
    // An open cognitive tool follows its file: without this the
    // workspace would keep reading and saving the old path.
    if (currentAssetRef.current && moved(currentAssetRef.current.path) !== currentAssetRef.current.path) {
      setAssetInitialPath(moved(currentAssetRef.current.path));
      setAssetSelectionVersion((version) => version + 1);
    }
    setOpenNotes(
      openNotes.map((note) => {
        const nextPath = moved(note.path);
        if (nextPath === note.path) return note;
        return {
          ...note,
          id: nextPath,
          path: nextPath,
          title: nextPath
            .split('/')
            .at(-1)!
            .replace(/\.(?:md|html|htm|txt)$/i, ''),
        };
      }),
    );
    setSelectedTab(moved(selectedTab));
    setTreeSelection(destination);
    for (const note of openNotes) synchronization.clearConflict(note.path);
    const refreshed = await Promise.all(
      openNotes.map(async (note) => {
        const nextPath = moved(note.path);
        const content = await bridge.readNote(nextPath);
        return {
          ...note,
          id: nextPath,
          path: nextPath,
          title: nextPath
            .split('/')
            .at(-1)!
            .replace(/\.(?:md|html|htm|txt)$/i, ''),
          content,
          saved: content,
        };
      }),
    );
    setOpenNotes(refreshed);
  };

  const submitItem = async (
    name: string,
    notebook: string,
    format: 'markdown' | 'html' | 'txt' | 'spreadsheet' = 'markdown',
  ) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge || !vault || !itemDialog) return;
    const request = itemDialog;
    if (request.action === 'new-note' || request.action === 'new-notebook') {
      const selected = findEntry(vault.entries, treeSelection);
      // A new notebook goes where the dialog's Location picker says —
      // the Library root by default — never silently inside the selected
      // notebook. A new note still goes into the selected notebook.
      const parent =
        request.action === 'new-notebook'
          ? notebook
          : (request.path ??
            selectedNotebookPath ??
            (selected?.kind === 'notebook' ? selected.path : (selected?.path.split('/').slice(0, -1).join('/') ?? '')));
      const leaf =
        request.action === 'new-note'
          ? format === 'spreadsheet'
            ? `${name.replace(/\.a11ysheet$/i, '')}${SPREADSHEET_NOTE_EXTENSION}`
            : `${name.replace(/\.(?:md|html|htm|txt)$/i, '')}.${format === 'html' ? 'html' : format === 'txt' ? 'txt' : 'md'}`
          : name;
      const relative = [parent, leaf].filter(Boolean).join('/');
      setVault(
        request.action === 'new-note'
          ? format === 'spreadsheet'
            ? await bridge.createSpreadsheet(relative)
            : await bridge.createNote(relative)
          : await bridge.createNotebook(relative),
      );
      if (request.action === 'new-notebook') {
        // The new notebook becomes the selected notebook, so its Notes
        // and Files view is one step away. Grid focus lands on its row
        // once the dialog closes (see pendingGridFocusPath).
        setSelectedNotebookPath(relative);
        setTreeSelection(relative);
        setPendingGridFocusPath(relative);
      }
      if (request.action === 'new-note')
        await openEntry(
          format === 'spreadsheet'
            ? { name: leaf, path: relative, kind: 'attachment', provenance: 'created' }
            : { name: leaf, path: relative, kind: 'note', provenance: 'created' },
        );
      if (request.action === 'new-note' && format !== 'spreadsheet') {
        // A note that was just created is created to be written in: it
        // opens in Editing mode with the editor focused, regardless of
        // the default open mode. The refs survive the mode effect that
        // applies the default when the new tab becomes current.
        forceEditNoteRef.current = relative;
        pendingEditorFocusRef.current = { path: relative };
        setMode('edit');
      }
      if (request.action === 'new-notebook') {
        // Announce the full location: previously a notebook could land
        // inside the selected notebook without saying so.
        setStatusMessage(
          parent ? `Notebook created inside ${parent}.` : 'Notebook created in the Library root.',
        );
      } else {
        setStatusMessage(format === 'spreadsheet' ? 'Spreadsheet created.' : 'Note created.');
      }
      return;
    }
    if (openNotes.some((note) => note.content !== note.saved))
      throw new Error('Save or resolve all unsaved notes before moving or repairing links.');
    const source = request.path!;
    if (
      currentAssetRef.current &&
      (currentAssetRef.current.path === source || currentAssetRef.current.path.startsWith(`${source}/`)) &&
      (assetDirty || assetBusy)
    )
      throw new Error('Save cognitive asset changes before moving or renaming it.');
    const parent = request.action === 'rename' ? source.split('/').slice(0, -1).join('/') : notebook;
    const destination = [parent, request.action === 'rename' ? name : source.split('/').at(-1)]
      .filter(Boolean)
      .join('/');
    if (source === destination) throw new Error('Choose a different name or notebook.');
    const moved = (relative: string) =>
      relative === source || relative.startsWith(`${source}/`) ? destination + relative.slice(source.length) : relative;
    let updated: VaultInfo;
    setRelocatingPath(source);
    try {
      updated =
        request.action === 'rename' ? await bridge.rename(source, name) : await bridge.move(source, destination);
      setVault(updated);
      if (!findEntry(updated.entries, source))
        setSelectedNotebookPath((current) => (current ? moved(current) : current));
    } finally {
      setRelocatingPath(undefined);
    }
    if (findEntry(updated.entries, source)) return; // Native confirmation was cancelled.
    await remapOpenStateAfterMove(source, destination);
    setStatusMessage('Item moved and local links repaired.');
  };

  const handleTreeAction = (entry: VaultEntry, action: TreeAction) => {
    selectEntry(entry);
    if (action === 'new-note') setItemDialog({ action: 'new-note' });
    else if (action === 'new-template') handleCommand('new-from-template');
    else if (action === 'rename') renameEntry(entry.path);
    else if (action === 'move') {
      if (findProtectionBlockInTree(vault?.entries ?? [], entry.path)) openProtectedRequest(entry.path, 'move');
      else setItemDialog({ action: 'move', path: entry.path });
    }
    else if (action === 'delete') void deleteEntry(entry.path);
    else if (action === 'bookmark')
      void window.a11yNotebook?.vault
        .toggleBookmark(entry.path)
        .then(setBookmarks)
        .catch(() => setStatusMessage('Could not update bookmark.'));
    else if (action === 'favorite') void toggleFavoriteForEntry(entry);
    else
      void (
        action === 'reveal'
          ? window.a11yNotebook?.vault.reveal(entry.path)
          : window.a11yNotebook?.vault.openExternal(entry.path)
      )?.catch(() => setStatusMessage('Could not open the selected item.'));
  };

  /**
   * The notebook a grid paste goes into, mirroring the Organize Library
   * dialog: a focused notebook is the destination, otherwise the
   * notebook the focused item sits in. With no focused item, the
   * notebook whose Notes and Files grid is showing counts first — the
   * tree selection can name a different notebook (the item just cut or
   * copied, a note opened from another notebook, a restored location),
   * and pasting into the open notebook's grid must land in that
   * notebook, not in the tree selection or at the Library root. Only
   * in the Notebooks view, where no notebook is open, does the selected
   * notebook count; with nothing selected there, the paste goes to the
   * Library root.
   */
  const pasteTargetNotebook = (focusedPath?: string): string => {
    const focused = focusedPath ? findEntry(vault?.entries ?? [], focusedPath) : undefined;
    if (focused?.kind === 'notebook') return focused.path;
    if (focused) return parentPath(focused.path);
    if (selectedTab === 'notes-files' || notesGridInNavPane) return selectedNotebookPath ?? '';
    const selected = findEntry(vault?.entries ?? [], treeSelection);
    if (selected?.kind === 'notebook') return selected.path;
    return '';
  };

  /**
   * Place a cut or copied library item on the system clipboard as a real
   * file, so it can be pasted into a file manager folder, a Drive folder,
   * or an email client. The in-app entry clipboard is set first and is
   * never touched here: if the system copy fails, in-app paste still
   * works and the failure is announced instead of failing silently.
   * The Organize Library dialog does not call this: its cut/copy only
   * stages, and the item is not actually cut or copied until OK.
   */
  const placeEntryOnSystemClipboard = (entry: VaultEntry, mode: 'cut' | 'copy') => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.copyEntryToSystemClipboard) return;
    void bridge.copyEntryToSystemClipboard(entry.path).catch(() => {
      announceStatus(
        `${mode === 'cut' ? 'Cut' : 'Copied'} ${entry.name} in the app, but the file could not be placed on the system clipboard.`,
      );
    });
  };

  const cutLibraryEntry = (entry: VaultEntry) => {
    setEntryClipboard({ mode: 'cut', path: entry.path, libraryPath: vault?.path ?? '' });
    announceStatus(`Cut ${entry.name}. Paste into a notebook to move it.`);
    placeEntryOnSystemClipboard(entry, 'cut');
  };

  const copyLibraryEntry = (entry: VaultEntry) => {
    setEntryClipboard({ mode: 'copy', path: entry.path, libraryPath: vault?.path ?? '' });
    announceStatus(`Copied ${entry.name}. Paste into a notebook to duplicate it.`);
    placeEntryOnSystemClipboard(entry, 'copy');
  };

  /** Strip the Electron IPC wrapper from a bridge error, as the import flow does. */
  const cleanBridgeError = (failure: unknown): string =>
    (failure instanceof Error ? failure.message : '').replace(
      /^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/,
      '',
    );

  /**
   * Paste a cut or copied item from another library into the library now
   * open. The clipboard outlives a library switch, so the item lives in
   * the library it was cut or copied from: the transfer reads the files
   * out of that library's folder and writes them here, moving them
   * across library folders for a cut. The item is never looked up in
   * the library now open, which is what used to reject every
   * cross-library paste as "no longer in the library." Protection is
   * enforced where the item lives, in the main process: cutting a
   * protected item is refused until it is unprotected in its own
   * library, since that library is not open here.
   */
  const runCrossLibraryPaste = async (sourcePath: string, destinationNotebook: string) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge || !vault) return;
    const clipboard = entryClipboardRef.current;
    if (!clipboard || clipboard.path !== sourcePath) {
      announceStatus('Nothing to paste. Cut or copy an item first.');
      return;
    }
    if (!bridge.pasteEntryFromLibrary) {
      announceStatus('Pasting into another library is unavailable in this build.');
      return;
    }
    const entries = vault.entries;
    const check = validateCrossLibraryPaste(entries, destinationNotebook);
    if (check.kind === 'error') {
      announceStatus(check.message);
      return;
    }
    const name =
      clipboard.mode === 'cut'
        ? baseName(sourcePath)
        : nonCollidingCopyName(entries, destinationNotebook, baseName(sourcePath));
    const destination = [destinationNotebook, name].filter(Boolean).join('/');
    const destinationName = destinationNotebook ? baseName(destinationNotebook) : 'Library root';
    // Focus the pasted row only when it lands in the notebook whose
    // Notes and Files grid is open; otherwise the focus request would
    // linger and yank focus on a later visit to that view.
    const focusPasted = selectedTab === 'notes-files' && destinationNotebook === (selectedNotebookPath ?? '');
    try {
      const updated = await bridge.pasteEntryFromLibrary(
        clipboard.libraryPath,
        sourcePath,
        destination,
        clipboard.mode,
      );
      if (!updated) return;
      setVault(updated);
      setTreeSelection(destination);
      if (focusPasted) setPendingGridFocusPath(destination);
      if (clipboard.mode === 'cut') {
        setEntryClipboard(null);
        announceStatus(`Moved ${baseName(sourcePath)} into ${destinationName}.`);
      } else {
        announceStatus(`Copied ${baseName(sourcePath)} as ${name} into ${destinationName}.`);
      }
    } catch (failure) {
      const message = cleanBridgeError(failure);
      if (message === 'The cut or copied item is no longer in the library.') {
        setEntryClipboard(null);
        announceStatus(message);
        return;
      }
      announceStatus(
        message ? `Could not paste ${baseName(sourcePath)}. ${message}` : `Could not paste ${baseName(sourcePath)}.`,
      );
    }
  };

  /**
   * Paste the entry clipboard into a notebook. A cut moves the item
   * (links fixed up, open notes remapped, exactly like the Move dialog);
   * a copy duplicates it under a name that does not clash and stays on
   * the clipboard for repeated pastes. Protection blocks a cut the same
   * way it blocks a move: the Protected dialog offers Unprotect, which
   * resumes this paste once the protection is gone.
   */
  const runLibraryPaste = async (sourcePath: string, destinationNotebook: string, bypassProtection = false) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge || !vault) return;
    const clipboard = entryClipboardRef.current;
    if (!clipboard || clipboard.path !== sourcePath) {
      announceStatus('Nothing to paste. Cut or copy an item first.');
      return;
    }
    const entries = vault.entries;
    if (clipboard.libraryPath && clipboard.libraryPath !== vault.path) {
      await runCrossLibraryPaste(sourcePath, destinationNotebook);
      return;
    }
    const source = findEntry(entries, sourcePath);
    if (!source) {
      setEntryClipboard(null);
      announceStatus('The cut or copied item is no longer in the library.');
      return;
    }
    const check = validateLivePaste(entries, sourcePath, destinationNotebook, clipboard.mode);
    if (check.kind === 'error') {
      announceStatus(check.message);
      return;
    }
    if (check.kind === 'protected') {
      if (bypassProtection) {
        // Protection was just removed; the backend enforces it again below.
      } else {
        pendingPasteRef.current = { source: sourcePath, destination: destinationNotebook };
        openProtectedRequest(sourcePath, 'paste-move');
        return;
      }
    }
    const destinationName = destinationNotebook ? baseName(destinationNotebook) : 'Library root';
    // Focus the pasted row only when it lands in the notebook whose
    // Notes and Files grid is open; otherwise the focus request would
    // linger and yank focus on a later visit to that view.
    const focusPasted = selectedTab === 'notes-files' && destinationNotebook === (selectedNotebookPath ?? '');
    try {
      if (clipboard.mode === 'cut') {
        if (openNotes.some((note) => note.content !== note.saved)) {
          announceStatus('Save or resolve all unsaved notes before moving.');
          return;
        }
        const destination = [destinationNotebook, source.name].filter(Boolean).join('/');
        setRelocatingPath(sourcePath);
        try {
          const updated = await bridge.move(sourcePath, destination);
          if (!updated) return;
          setVault(updated);
          if (findEntry(updated.entries, sourcePath)) return; // Native confirmation was cancelled.
          setEntryClipboard(null);
          await remapOpenStateAfterMove(sourcePath, destination);
          if (focusPasted) setPendingGridFocusPath(destination);
          lastEntryPasteRef.current = { mode: 'cut', sourcePath, destinationPath: destination, name: source.name };
          announceStatus(`Moved ${source.name} into ${destinationName}.`);
        } finally {
          setRelocatingPath(undefined);
        }
      } else {
        if (!bridge.copyEntry) {
          announceStatus('Copying is unavailable.');
          return;
        }
        const name = nonCollidingCopyName(entries, destinationNotebook, source.name);
        const destination = [destinationNotebook, name].filter(Boolean).join('/');
        const updated = await bridge.copyEntry(sourcePath, destination);
        if (!updated) return;
        setVault(updated);
        setTreeSelection(destination);
        if (focusPasted) setPendingGridFocusPath(destination);
        lastEntryPasteRef.current = { mode: 'copy', sourcePath, destinationPath: destination, name: source.name };
        announceStatus(`Copied ${source.name} as ${name} into ${destinationName}.`);
      }
    } catch (failure) {
      const message = cleanBridgeError(failure);
      announceStatus(message ? `Could not paste ${source.name}. ${message}` : `Could not paste ${source.name}.`);
    }
  };

  const pasteLibraryEntry = (focusedPath?: string) => {
    const clipboard = entryClipboardRef.current;
    if (!clipboard) {
      announceStatus('Nothing to paste. Cut or copy an item first.');
      return;
    }
    void runLibraryPaste(clipboard.path, pasteTargetNotebook(focusedPath));
  };

  /**
   * Reverse the last entry paste, for Ctrl+Z in the library grids. A cut
   * moves the item back to where it came from (and the cut goes back on
   * the clipboard, so it can be pasted again); a copy's duplicate is
   * removed to the Recycle Bin, never permanently. When the pasted item
   * or its original notebook is gone, the record is dropped and the
   * undo says so instead of acting on a stale path.
   */
  const undoLastEntryPaste = async (): Promise<void> => {
    const record = lastEntryPasteRef.current;
    const bridge = window.a11yNotebook?.vault;
    if (!record || !bridge || !vault) return;
    const entries = vault.entries;
    if (!findEntry(entries, record.destinationPath)) {
      lastEntryPasteRef.current = null;
      announceStatus('That paste can no longer be undone. The pasted item is gone.');
      return;
    }
    if (record.mode === 'cut') {
      if (openNotes.some((note) => note.content !== note.saved)) {
        announceStatus('Save or resolve all unsaved notes before undoing the move.');
        return;
      }
      const originalParent = parentPath(record.sourcePath);
      if (originalParent && !findEntry(entries, originalParent)) {
        lastEntryPasteRef.current = null;
        announceStatus('That paste can no longer be undone. The notebook it came from is gone.');
        return;
      }
      setRelocatingPath(record.destinationPath);
      try {
        const updated = await bridge.move(record.destinationPath, record.sourcePath);
        if (!updated) return;
        setVault(updated);
        if (findEntry(updated.entries, record.destinationPath)) return; // Native confirmation was cancelled.
        lastEntryPasteRef.current = null;
        await remapOpenStateAfterMove(record.destinationPath, record.sourcePath);
        setEntryClipboard({ mode: 'cut', path: record.sourcePath, libraryPath: vault.path });
        announceStatus(
          `Moved ${record.name} back to ${originalParent ? baseName(originalParent) : 'the library root'}.`,
        );
      } catch (failure) {
        const message = cleanBridgeError(failure);
        announceStatus(message ? `Could not undo the paste. ${message}` : 'Could not undo the paste.');
      } finally {
        setRelocatingPath(undefined);
      }
      return;
    }
    // A copy's duplicate goes with its own tasks (duplicates of the
    // source's); a copy open with unsaved changes refuses instead.
    if (
      openNotes.some(
        (note) =>
          (note.path === record.destinationPath || note.path.startsWith(`${record.destinationPath}/`)) &&
          note.content !== note.saved,
      )
    ) {
      announceStatus('Save or resolve the unsaved changes in the copied item before undoing the paste.');
      return;
    }
    try {
      const updated = await bridge.delete(record.destinationPath);
      if (!updated) return;
      setVault(updated);
      if (findEntry(updated.entries, record.destinationPath)) return;
      lastEntryPasteRef.current = null;
      setOpenNotes((current) =>
        current.filter(
          (item) => item.path !== record.destinationPath && !item.path.startsWith(`${record.destinationPath}/`),
        ),
      );
      announceStatus(`Undid the paste: removed the copy of ${record.name}.`);
    } catch (failure) {
      const message = cleanBridgeError(failure);
      announceStatus(message ? `Could not undo the paste. ${message}` : 'Could not undo the paste.');
    }
  };
  undoLastEntryPasteRef.current = undoLastEntryPaste;

  const openContextMenu = (target: HTMLElement, pointer?: { x: number; y: number }) => {
    if (activeDialog || itemDialog || activeConflict || document.querySelector('[role="dialog"], [role="alertdialog"]'))
      return;
    const link = target.closest<HTMLAnchorElement>('a[href]');
    const marker = target.closest<HTMLElement>('[data-context]');
    const editable = target.closest<HTMLElement>('textarea, input:not([type="checkbox"]), [contenteditable="true"]');
    const context = (
      link ? 'reader-link' : (marker?.dataset.context ?? (editable ? 'editor-selection' : 'general'))
    ) as MenuContext;
    const contextElement = marker ?? link ?? editable ?? target;
    const path = contextElement.dataset.path ?? contextElement.closest<HTMLElement>('[data-path]')?.dataset.path;
    const tabId = contextElement.dataset.tabId ?? contextElement.closest<HTMLElement>('[data-tab-id]')?.dataset.tabId;
    const selection =
      editable instanceof HTMLTextAreaElement || editable instanceof HTMLInputElement
        ? editable.value.slice(editable.selectionStart ?? 0, editable.selectionEnd ?? 0)
        : (document.getSelection()?.toString() ?? '');
    const range = document.getSelection();
    const selectionRange = range && !range.isCollapsed ? range.getRangeAt(0).cloneRange() : undefined;
    const invoker = contextElement.matches(
      'button, a, [role="treeitem"], [role="tab"], textarea, input, [contenteditable="true"], [data-context]',
    )
      ? contextElement
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : contextElement;
    if (invoker === contextElement && contextElement.dataset.context) contextElement.focus();
    if (contextElement.matches('[role="treeitem"]')) {
      invoker.focus();
      if (path) setTreeSelection(path);
    }
    if (tabId) setSelectedTab(tabId);
    const bounds = invoker.getBoundingClientRect();
    setContextMenu({
      context,
      invoker,
      path,
      tabId,
      href: link?.getAttribute('href') ?? undefined,
      selection,
      selectionStart:
        editable instanceof HTMLTextAreaElement || editable instanceof HTMLInputElement
          ? (editable.selectionStart ?? undefined)
          : undefined,
      selectionEnd:
        editable instanceof HTMLTextAreaElement || editable instanceof HTMLInputElement
          ? (editable.selectionEnd ?? undefined)
          : undefined,
      selectionRange,
      x: pointer?.x ?? bounds.left,
      y: pointer?.y ?? bounds.bottom,
    });
  };

  /**
   * Focus Mode (F11): hide every persistent chrome pane except the title
   * header (which holds the search box), the menu bar, and the document
   * itself. It is React state only, never saved to settings, so closing
   * and reopening the app always starts with the full layout. Exiting also
   * happens automatically when the active document stops being the active
   * tab (see the selectedTab effect below), which covers closing the note
   * and switching to another view. Dialogs and context menus are transient
   * overlays, not chrome, so they still open above Focus Mode.
   */
  const toggleFocusMode = () => {
    if (focusMode) {
      setFocusMode(false);
      announceFocusMode('Focus mode off. The full layout is shown again.');
      return;
    }
    if (!currentNote) {
      setStatusMessage('Open a note or file to use Focus mode.');
      return;
    }
    setContextMenu(null);
    setFocusMode(true);
    announceFocusMode(
      'Focus mode on. Only the title, menu, search, and document are shown. Press F11 to exit Focus mode.',
    );
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.closest('.app-header, .menu-bar, .document')) {
      tabPanelRef.current?.focus();
      setActiveRegion('main');
    }
  };

  // Closing a library closes everything inside it: every open note, file,
  // task, reminder, asset, and attachment tab, plus the notebook selection.
  // The app returns to the Libraries view with focus on the libraries grid.
  const closeLibraryState = () => {
    vaultGenerationRef.current += 1;
    lastEntryPasteRef.current = null;
    setVault(null);
    setOpenNotes([]);
    setAttachment(null);
    setAssetTabOpen(false);
    setAssetInitialPath(undefined);
    setAssetDirty(false);
    setTaskTabOpen(false);
    setReminderTabOpen(false);
    setSelectedNotebookPath(undefined);
    setTreeSelection(null);
    setPinnedTabs(new Set());
    setSelectedTab('libraries');
    setPendingLibraryGridFocus(true);
    // A closed library must stay closed across a restart, so forget the
    // last-opened marker (the recents picker keeps the library).
    void window.a11yNotebook?.vault.forgetLastOpened?.().catch(() =>
      setStatusMessage('The library was closed, but it may reopen on next launch.'),
    );
  };

  const closeLibrary = () => {
    if (!vault) {
      setStatusMessage('No library is open.');
      return;
    }
    if (
      assetDirty ||
      assetBusy ||
      openNotes.some((note) => note.content !== note.saved) ||
      activeConflict ||
      switchingRef.current
    ) {
      setStatusMessage('Save or resolve unsaved changes before closing the library.');
      return;
    }
    const name = vault.name;
    closeLibraryState();
    setStatusMessage(`Closed library ${name}.`);
    refreshRecentLibraries();
  };

  // Deleting a library moves its whole folder to the Recycle Bin. The
  // folder is deleted first and the open state closes after, so a failed
  // delete never strands the user without their open library; unsaved
  // changes block the delete exactly like they block closing.
  const confirmDeleteLibrary = async () => {
    const target = deleteLibraryTarget;
    if (!target) return;
    const isOpen = vault?.path === target.path;
    if (
      isOpen &&
      (assetDirty ||
        assetBusy ||
        openNotes.some((note) => note.content !== note.saved) ||
        activeConflict ||
        switchingRef.current)
    ) {
      setStatusMessage('Save or resolve unsaved changes before closing the library.');
      setDeleteLibraryTarget(null);
      return;
    }
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.deleteLibrary) {
      setStatusMessage('Library deletion is unavailable.');
      setDeleteLibraryTarget(null);
      return;
    }
    setDeleteLibraryTarget(null);
    try {
      // Permanent delete is opt-in only: the existing call shape (one
      // argument) keeps meaning "move to the Recycle Bin".
      if (target.permanent) await bridge.deleteLibrary(target.path, true);
      else await bridge.deleteLibrary(target.path);
    } catch (reason) {
      // Surface the reason instead of a generic failure: a refused path
      // ("only a recently opened library") and a trash failure need
      // different next steps, and the user cannot diagnose a silent one.
      setStatusMessage(
        `Could not delete the library${reason instanceof Error ? `: ${reason.message}` : '.'}`,
      );
      return;
    }
    if (isOpen) closeLibraryState();
    setStatusMessage(target.permanent ? `Permanently deleted library ${target.name}.` : `Deleted library ${target.name}.`);
    refreshRecentLibraries();
  };

  const closeContextTab = (tabId: string) => {
    const note = openNotes.find((item) => item.id === tabId);
    // Closing the note or file being read returns to the Notes and Files grid
    // rather than dropping the user on the Welcome screen.
    const returnsToGrid = selectedTab === tabId && (Boolean(note) || tabId === 'attachment');
    const gridReturnPath = note?.path ?? (tabId === 'attachment' ? attachment?.path : undefined);
    if (note) {
      if (note.content !== note.saved && !window.confirm(`Discard unsaved changes to ${note.title}?`)) return;
      setOpenNotes((current) => current.filter((item) => item.id !== tabId));
    } else if (tabId === 'tasks') setTaskTabOpen(false);
    else if (tabId === 'reminders') setReminderTabOpen(false);
    else if (tabId === 'calendar') setCalendarTabOpen(false);
    else if (tabId === 'assets') {
      if (assetBusy) {
        setStatusMessage('Wait for the cognitive asset operation to finish.');
        return;
      }
      if (assetDirty && !window.confirm('Discard unsaved cognitive asset changes?')) return;
      setAssetTabOpen(false);
      setAssetDirty(false);
      setAssetBusy(false);
      setAssetInitialPath(undefined);
    } else if (tabId === 'attachment') setAttachment(null);
    setPinnedTabs((current) => new Set([...current].filter((id) => id !== tabId)));
    if (returnsToGrid) {
      const notebook = findEntry(vault?.entries ?? [], selectedNotebookPath ?? null);
      setSelectedTab('notes-files');
      announceStatus(notebook ? `Notes and Files in ${notebook.name}` : 'Notes and Files');
      setPendingGridFocusPath(gridReturnPath ?? null);
    } else {
      if (selectedTab === tabId) setSelectedTab('notes-files');
      setPendingFocus('tabs');
    }
  };

  const handleContextCommand = async (commandId: CommandId) => {
    const request = contextMenu;
    if (!request) return;
    if (commandId === 'annotate-pdf-selection' || commandId === 'annotate-current-semantic-element') {
      window.setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent(commandId, { detail: { range: request.selectionRange, element: request.invoker } }),
        );
      }, 0);
      return;
    }
    if (commandId === 'context-delete-library' && request.path) {
      const name =
        vault?.path === request.path
          ? vault.name
          : (recentLibraries.find((library) => library.path === request.path)?.name ??
            request.path.split('/').at(-1) ??
            request.path);
      setDeleteLibraryTarget({ name, path: request.path, permanent: false });
      return;
    }
    const entry = request.path ? findEntry(vault?.entries ?? [], request.path) : undefined;
    if (commandId === 'edit-note-metadata' && request.path) {
      // The grid entry, not the open note: a file that is not open
      // edits its tags and metadata without opening it first.
      await openFileMetadataEditor(request.path);
      return;
    }
    if (commandId === 'import-file' && entry && isInternallySupportedPath(entry.path)) {
      const importer = window.a11yNotebook?.vault;
      if (!importer?.importEntry) {
        setStatusMessage('Document import is unavailable.');
        return;
      }
      const root = vaultPathRef.current;
      const generation = vaultGenerationRef.current;
      const isCurrent = () =>
        !switchingRef.current &&
        vaultPathRef.current === root &&
        !securityLockedRef.current &&
        vaultGenerationRef.current === generation;
      try {
        const pending = await importer.importEntry(entry.path);
        if (!isCurrent() || !pending) return;
        const imported = await completePendingImport(pending, isCurrent);
        if (!isCurrent() || !imported) return;
        setVault(imported.vault);
        const created = findEntry(imported.vault.entries, imported.path);
        // Imported items never open automatically: the user opens them
        // when ready (Tristen, 1.9.17 retest).
        if (created && isAliusPath(created.path)) {
          setStatusMessage('Document imported as an Alius. The original file was kept.');
          return;
        }
        const kind =
          created && /\.csv$/i.test(created.path)
            ? 'a spreadsheet'
            : created && assetRegistry.resolve(created.path)
              ? 'a cognitive tool'
              : created?.kind === 'note'
                ? 'an editable note'
                : 'a read-only preview';
        setStatusMessage(`Document imported as ${kind}. The original file was kept.`);
      } catch (failure) {
        if (!securityLockedRef.current && vaultPathRef.current === root && vaultGenerationRef.current === generation)
          setStatusMessage(`Could not import this document: ${(failure as Error).message}`);
      }
    } else if (commandId === 'import-file') {
      // No usable library entry: a menu opened without one, or the entry
      // changed since the menu opened. Fall back to the file-picker import.
      handleCommand('import-file');
      return;
    } else if ((commandId === 'context-open-with' || commandId === 'context-open-with-default') && entry) {
      try {
        const result = await window.a11yNotebook?.vault.openWith?.(entry.path, {
          makeDefault: commandId === 'context-open-with-default',
        });
        if (!result) setStatusMessage('Open With is unavailable.');
        else if (result.settingsOpened) setStatusMessage('Windows default application settings opened.');
      } catch {
        setStatusMessage('Could not open the application chooser.');
      }
    } else if (commandId === 'export-current-note' && entry?.kind === 'note') {
      await beginExport(entry.path);
    } else if (commandId === 'context-open' && request.context === 'reader-link' && request.href) {
      await openLinkTarget(request.href);
    } else if (commandId === 'context-open' && request.context === 'annotation') {
      request.invoker.querySelector<HTMLButtonElement>('button[aria-label^="Jump to annotation"]')?.click();
    } else if (commandId === 'context-delete' && request.context === 'annotation') {
      request.invoker.querySelector<HTMLButtonElement>('button[aria-label^="Delete annotation"]')?.click();
    } else if (commandId === 'context-delete' && request.context === 'reminder') {
      Array.from(request.invoker.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => /dismiss/i.test(button.textContent ?? ''))
        ?.click();
    } else if (
      request.context === 'favorite' &&
      (commandId === 'context-open' || commandId === 'context-remove-favorite')
    ) {
      // The favorite itself, not just its target entry: Open behaves
      // exactly like activating the favorite (a template favorite
      // creates a note, a cognitive-tool favorite opens in Cognitive
      // Tools), and Remove Favorite removes immediately.
      const favorite = favorites.find((item) => item.path === request.path);
      if (!favorite) return;
      if (commandId === 'context-remove-favorite') await removeFavoriteFromView(favorite);
      else {
        const message = await openFavorite(favorite);
        if (message) announceStatus(message);
      }
    } else if (commandId === 'context-edit-template' && entry) {
      await editTemplateEntry(entry);
    } else if (commandId === 'context-open' && entry && selectedTab === 'templates') {
      // In the Templates view, opening a template means creating a
      // note from it (Enter does the same); "Edit template" is the
      // menu item that opens the template itself.
      createNoteFromTemplateEntry(entry);
    } else if (commandId === 'context-open' && entry) {
      await openEntry(entry);
    } else if (commandId === 'context-open-external') {
      if (request.context === 'reader-link' && request.href) await window.a11yNotebook?.vault.openUrl(request.href);
      else if (request.path) await window.a11yNotebook?.vault.openExternal(request.path);
    } else if (commandId === 'context-copy-link' && request.href) {
      // The renderer's own clipboard API is denied by the permission
      // handler: copy through the main-process bridge instead.
      if (await writeSystemClipboardText(request.href)) {
        announceStatus('Link copied.');
      } else {
        announceStatus('Could not copy the link.');
      }
    } else if (commandId === 'context-reveal' && request.context === 'tab' && request.tabId) {
      const note = openNotes.find((item) => item.id === request.tabId);
      if (note) {
        void window.a11yNotebook?.vault
          .reveal(note.path)
          ?.catch(() => setStatusMessage('Could not open the selected item.'));
      } else {
        setStatusMessage('Open a note before revealing it.');
      }
    } else if (commandId === 'context-protect' && entry) {
      const bridge = window.a11yNotebook?.vault;
      if (!bridge?.setProtection) {
        setStatusMessage('Protection is unavailable.');
        return;
      }
      try {
        const updated = await bridge.setProtection(entry.path, !entry.protected);
        setVault(updated);
        setStatusMessage(entry.protected ? `Unprotected ${entry.name}.` : `Protected ${entry.name}.`);
      } catch {
        setStatusMessage('Could not change protection for this item.');
      }
    } else if (commandId === 'context-properties' && entry) {
      setPropertiesPath(entry.path);
    } else if (commandId === 'context-email-item' && entry) {
      if (entry.kind === 'notebook') {
        setStatusMessage('A notebook cannot be attached. Choose a note or file.');
        return;
      }
      const bridge = window.a11yNotebook?.vault;
      if (!bridge?.emailItem) {
        setStatusMessage('Sending by email is unavailable.');
        return;
      }
      try {
        await bridge.emailItem(entry.path);
        setStatusMessage(`Opened a new email with ${entry.name} attached.`);
      } catch {
        setStatusMessage('Could not open the mail app.');
      }
    } else if (commandId === 'edit-link' && entry?.kind === 'link' && !isAliusPath(entry.path)) {
      await openEditLinkDialog(entry);
    } else if (commandId === 'alius-locate' && entry && isAliusPath(entry.path)) {
      const bridge = window.a11yNotebook?.vault;
      if (!bridge?.locateAlius) {
        setStatusMessage('Locating the original file is unavailable.');
        return;
      }
      try {
        const located = await bridge.locateAlius(entry.path);
        if (!located) return;
        setVault(located.vault);
        setStatusMessage('Located the original file. The Alius is available again.');
      } catch {
        setStatusMessage('Could not locate the original file.');
      }
    } else if (
      entry &&
      (request.context.startsWith('tree-') ||
        request.context === 'attachment' ||
        request.context === 'link' ||
        request.context === 'search-result') &&
      [
        'context-rename',
        'context-move',
        'context-delete',
        'context-reveal',
        'context-bookmark',
        'context-favorite',
        'context-new-note',
      ].includes(commandId)
    ) {
      const actions: Partial<Record<CommandId, TreeAction>> = {
        'context-rename': 'rename',
        'context-move': 'move',
        'context-delete': 'delete',
        'context-reveal': 'reveal',
        'context-bookmark': 'bookmark',
        'context-favorite': 'favorite',
        'context-new-note': 'new-note',
      };
      const action = actions[commandId];
      if (action) handleTreeAction(entry, action);
    } else if (commandId === 'context-close-tab' && request.tabId) {
      closeContextTab(request.tabId);
    } else if (commandId === 'context-close-other-tabs' && request.tabId) {
      const retained = (id: string) => id === request.tabId || pinnedTabs.has(id);
      const dirty = openNotes.filter((note) => !retained(note.id) && note.content !== note.saved);
      if (dirty.length && !window.confirm('Discard changes in the other open notes?')) return;
      setOpenNotes((current) => current.filter((note) => retained(note.id)));
      setTaskTabOpen(retained('tasks') && taskTabOpen);
      setReminderTabOpen(retained('reminders') && reminderTabOpen);
      setAssetTabOpen(retained('assets') && assetTabOpen);
      if (!retained('attachment')) setAttachment(null);
      setSelectedTab(request.tabId);
    } else if (commandId === 'context-pin-tab' && request.tabId) {
      setPinnedTabs((current) => {
        const next = new Set(current);
        if (next.has(request.tabId!)) next.delete(request.tabId!);
        else next.add(request.tabId!);
        return next;
      });
    } else if (commandId === 'library-cut' && entry) {
      cutLibraryEntry(entry);
    } else if (commandId === 'library-copy' && entry) {
      copyLibraryEntry(entry);
    } else if (commandId === 'library-paste') {
      pasteLibraryEntry(request.path);
    } else if (commandId === 'context-cut' || commandId === 'context-copy') {
      // The renderer's own clipboard API is denied by the permission
      // handler: write through the main-process bridge instead, or the
      // copy silently fails and only "Clipboard access is unavailable."
      // is ever heard.
      if (!(await writeSystemClipboardText(request.selection ?? ''))) {
        setStatusMessage('Clipboard access is unavailable.');
        return;
      }
      // The clipboard write is programmatic, so no copy/cut event fires
      // for the window listeners: announce here, naming the selected
      // words (the keyboard path announces through those listeners).
      const preview = clipboardPreview(request.selection ?? '');
      if (commandId === 'context-cut') {
        if (request.invoker instanceof HTMLTextAreaElement || request.invoker instanceof HTMLInputElement) {
          request.invoker.setRangeText('', request.selectionStart ?? 0, request.selectionEnd ?? 0, 'start');
          request.invoker.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (request.selectionRange) {
          request.selectionRange.deleteContents();
          request.invoker.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteByCut' }));
        }
        announceStatus(preview ? `Cut "${preview}".` : 'Nothing selected to cut.');
      } else {
        announceStatus(preview ? `Copied "${preview}".` : 'Nothing selected to copy.');
      }
    } else if (commandId === 'context-paste') {
      try {
        request.invoker.focus();
        let pasted = '';
        if (request.invoker instanceof HTMLTextAreaElement || request.invoker instanceof HTMLInputElement) {
          const text = await readSystemClipboardText();
          if (text === null) throw new Error('Clipboard access is unavailable.');
          pasted = text;
          request.invoker.setRangeText(
            text,
            request.selectionStart ?? request.selectionEnd ?? 0,
            request.selectionEnd ?? 0,
            'end',
          );
          request.invoker.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          // The renderer's clipboard-items API is denied by the permission
          // handler like the rest of navigator.clipboard: fall back to
          // plain text through the main-process bridge, so a rich-text
          // paste still pastes the words instead of failing outright.
          let clipboardItems: ClipboardItem[] = [];
          try {
            clipboardItems = await navigator.clipboard.read();
          } catch {
            clipboardItems = [];
          }
          const clipboardItem = clipboardItems[0];
          const contentType = clipboardItem?.types.includes('text/html') ? 'text/html' : 'text/plain';
          const blob = clipboardItem ? await clipboardItem.getType(contentType) : null;
          const bridged = blob ? null : await readSystemClipboardText();
          if (!blob && bridged === null) throw new Error('Clipboard access is unavailable.');
          const value = blob ? await blob.text() : (bridged ?? '');
          const html = contentType === 'text/html';
          pasted = html ? htmlPlainText(value) : value;
          const currentSelection = document.getSelection();
          if (request.selectionRange && currentSelection) {
            const range = request.selectionRange;
            range.deleteContents();
            if (html) {
              const template = document.createElement('template');
              template.innerHTML = sanitizeNoteHtml(value, request.path);
              range.insertNode(template.content);
            } else range.insertNode(document.createTextNode(value));
            range.collapse(false);
            currentSelection.removeAllRanges();
            currentSelection.addRange(range);
            request.invoker.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
          } else
            document.execCommand(
              html ? 'insertHTML' : 'insertText',
              false,
              html ? sanitizeNoteHtml(value, request.path) : value,
            );
        }
        // The paste is programmatic, so no paste event fires for the
        // window listeners: announce here, naming the pasted words.
        const pastedPreview = clipboardPreview(pasted);
        announceStatus(pastedPreview ? `Pasted "${pastedPreview}".` : 'Nothing to paste.');
      } catch {
        setStatusMessage('Clipboard access is unavailable.');
      }
    } else if (
      commandId === 'context-toggle-task' ||
      commandId === 'context-set-due-date' ||
      commandId === 'context-set-priority' ||
      commandId === 'context-open-source' ||
      commandId === 'context-link-task-note' ||
      commandId === 'context-link-task-file' ||
      commandId === 'context-link-task-notebook'
    ) {
      const task = tasks.find(
        (item) =>
          item.path === request.path &&
          (item.taskId
            ? item.taskId === request.invoker.closest<HTMLElement>('[data-task-id]')?.dataset.taskId
            : String(item.line) === request.invoker.closest<HTMLElement>('[data-task-line]')?.dataset.taskLine),
      );
      if (!task || !window.a11yNotebook) return;
      if (commandId === 'context-link-task-note') setTaskLinkDialog({ task, kind: 'note' });
      else if (commandId === 'context-link-task-file') setTaskLinkDialog({ task, kind: 'file' });
      else if (commandId === 'context-link-task-notebook') setTaskLinkDialog({ task, kind: 'notebook' });
      else if (commandId === 'context-toggle-task') await toggleTask(task);
      else if (commandId === 'context-open-source') {
        const source = findEntry(vault?.entries ?? [], task.path);
        if (source) await openEntry(source);
      } else if (commandId === 'context-set-due-date') {
        if (openNotes.some((note) => note.path === task.path && note.content !== note.saved) || activeConflict) {
          setStatusMessage('Save or resolve note changes before changing this task.');
          return;
        }
        setTaskScheduleDialog(task);
      } else {
        if (openNotes.some((note) => note.path === task.path && note.content !== note.saved) || activeConflict) {
          setStatusMessage('Save or resolve note changes before changing this task.');
          return;
        }
        setTaskPriorityDialog(task);
      }
    } else if (commandId === 'context-encrypt-note' && entry?.kind === 'note' && securityEnabled) {
      setNotePasswordDialog({ action: 'encrypt', entry });
    } else if (
      request.invoker.isContentEditable &&
      (commandId.startsWith('format-') || commandId === 'insert-link' || commandId === 'insert-table')
    ) {
      request.invoker.focus();
      const action =
        commandId === 'format-bold'
          ? 'bold'
          : commandId === 'format-italic'
            ? 'italic'
            : commandId === 'format-heading1'
              ? 'h1'
              : commandId === 'format-heading2'
                ? 'h2'
                : commandId === 'format-heading3'
                  ? 'h3'
                  : commandId === 'format-heading4'
                    ? 'h4'
                    : commandId === 'format-heading5'
                      ? 'h5'
                      : commandId === 'format-heading6'
                        ? 'h6'
                        : commandId === 'format-bullet'
                          ? 'insertUnorderedList'
                          : commandId === 'format-numbered'
                            ? 'insertOrderedList'
                            : commandId === 'format-quote'
                              ? 'blockquote'
                              : commandId === 'format-code'
                                ? 'pre'
                                : '';
      if (commandId === 'insert-link') {
        // The link question is asked in the rich-text editor's own
        // dialog: the native prompt this used to ask with does not work
        // here (Electron does not implement window.prompt), so the
        // context-menu button silently did nothing.
        window.dispatchEvent(new CustomEvent('a11y:open-link-dialog'));
      } else if (commandId === 'insert-table') {
        document.execCommand(
          'insertHTML',
          false,
          '<table><thead><tr><th scope="col">Column 1</th><th scope="col">Column 2</th></tr></thead><tbody><tr><td></td><td></td></tr></tbody></table>',
        );
      } else if (/^h[1-6]$/.test(action) || action === 'blockquote' || action === 'pre') {
        document.execCommand('formatBlock', false, action);
      } else if (action) document.execCommand(action);
      request.invoker.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    } else if (commandId.startsWith('format-') || commandId === 'insert-link' || commandId === 'insert-table') {
      handleCommand(commandId);
    } else if (!commandId.startsWith('context-')) {
      handleCommand(commandId);
    }
  };

  const resolveConflict = async (choice: 'mine' | 'disk' | 'copy') => {
    if (!activeConflict || !window.a11yNotebook) return;
    const note = openNotes.find((item) => item.path === activeConflict.path);
    if (!note) return;
    const bridge = window.a11yNotebook.vault;
    if (choice === 'copy') {
      let copyPath: string;
      if (note.aliusTarget) {
        // An Alius note's content lives in the original file, not the
        // record: the copy is a new library note named after the
        // original, in the record's notebook.
        const targetName = note.aliusTarget.split(/[\\/]/).at(-1) ?? 'Note';
        const extension = /\.html?$/i.test(note.aliusTarget) ? '.html' : '.md';
        const base = targetName.replace(/\.(?:md|html|htm|txt)$/i, '') || 'Note';
        const directory = note.path.split('/').slice(0, -1).join('/');
        const copyName = `${base} (conflict copy ${Date.now()})${extension}`;
        copyPath = directory ? `${directory}/${copyName}` : copyName;
      } else {
        const extension = /\.html?$/i.test(note.path) ? '.html' : '.md';
        copyPath = note.path.replace(/\.(?:md|html|htm|txt)$/i, ` (conflict copy ${Date.now()})${extension}`);
      }
      setVault(await bridge.createNote(copyPath, note.content));
      setOpenNotes((items) => items.filter((item) => item.path !== note.path));
      synchronization.clearConflict(note.path);
      await openEntry({ name: copyPath.split('/').at(-1)!, path: copyPath, kind: 'note', provenance: 'created' });
    } else {
      if (activeConflict.disk === null) throw new Error('The disk note was removed. Save a copy instead.');
      const disk = await bridge.readNote(note.path);
      if (disk !== activeConflict.disk) {
        await synchronization.checkDisk(note.path);
        throw new Error('The disk changed again. Review the latest conflict before continuing.');
      }
      const content = choice === 'mine' ? note.content : disk;
      if (choice === 'mine') {
        await saveNoteTracked(note.path, content, disk);
        clearEditLock(note.path);
      }
      // Resolving with the disk version replaces the content the
      // history was recorded against; drop it rather than let undo
      // resurrect the conflicted content. ('Mine' keeps the content,
      // so its history stays valid.)
      if (content !== note.content) invalidateEditHistory(note.id);
      setOpenNotes((items) =>
        items.map((item) => (item.path === note.path ? { ...item, content, saved: content } : item)),
      );
      synchronization.clearConflict(note.path);
    }
    setStatusMessage('Note conflict resolved.');
  };

  /**
   * Template fields on save (hybrid save): typed values are baked into
   * the saved note text — markers replaced by plain filled text, so the
   * note stays searchable and exportable — while fields left blank keep
   * their markers and stay fillable. Returns true when the save was
   * handled here (a baked save, or the filled-copy dialog for a
   * template note), false when the normal save should proceed.
   *
   * A template note itself is never changed by filling: saving it opens
   * the filled-copy dialog instead, asking for format, location, and
   * name. Editing the template happens in editing mode, where the raw
   * {{Name}} markers are plain text.
   */
  const saveTemplateFields = async (note: OpenNote, savedBaseline?: string): Promise<boolean> => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge) return false;
    const format = /\.html?$/i.test(note.path) ? 'html' : /\.md$/i.test(note.path) ? 'markdown' : null;
    if (!format) return false;
    const fields = parseTemplateFields(note.content, format);
    if (!fields.length) return false;
    const values = templateFieldValuesRef.current[note.path] ?? [];
    if (!hasFilledTemplateValues(values)) return false;
    const baked = fillTemplateFields(
      note.content,
      fields.map((field) => {
        const value = values[field.index];
        return value !== undefined && value.trim() !== '' ? value : null;
      }),
      format,
    );
    if (isTemplateNotePath(note.path)) {
      setFilledCopyRequest({ notePath: note.path, templatePath: note.path, baked, format });
      setActiveDialog('filled-copy');
      return true;
    }
    const contentToSave = format === 'html' ? sanitizeNoteHtml(baked, note.path) : baked;
    try {
      await saveNoteTracked(note.path, contentToSave, savedBaseline ?? note.saved);
      setOpenNotes((current) =>
        current.map((item) =>
          item.id === note.id ? { ...item, content: contentToSave, saved: contentToSave } : item,
        ),
      );
      delete templateFieldValuesRef.current[note.path];
      clearEditLock(note.path);
      setStatusMessage(`Saved ${note.title}.`);
      await refreshVault();
      await refreshLinkIndex();
      await refreshTags().catch(() => undefined);
    } catch {
      setStatusMessage(`Could not save ${note.title}.`);
      await synchronization.checkDisk(note.path);
    }
    return true;
  };

  /** Create a fresh fillable copy of the current note's source template. */
  const createFreshCopyFromTemplate = async () => {
    const note = openNotes.find((item) => item.id === selectedTab);
    const bridge = window.a11yNotebook?.vault;
    if (!note || !bridge) return;
    const templatePath = templateLinksByPath[note.path];
    if (!templatePath) return;
    const templateEntry = allEntries.find((entry) => entry.path === templatePath);
    if (!templateEntry) {
      setStatusMessage('The source template is no longer in this library.');
      return;
    }
    try {
      const templateContent = await bridge.readNote(templatePath);
      const directory = note.path.split('/').slice(0, -1).join('/');
      const extension = /\.html?$/i.test(templatePath) ? '.html' : '.md';
      const base = note.title.replace(/\.html?$/i, '').replace(/\.md$/i, '');
      let copyName = `${base} (copy)`;
      let copyPath = directory ? `${directory}/${copyName}${extension}` : `${copyName}${extension}`;
      let copyNumber = 2;
      while (allEntries.some((entry) => entry.path === copyPath)) {
        copyName = `${base} (copy ${copyNumber})`;
        copyPath = directory ? `${directory}/${copyName}${extension}` : `${copyName}${extension}`;
        copyNumber += 1;
      }
      const notebookName = directory.split('/').at(-1) ?? '';
      const expanded = expandTemplate(templateContent, { notebook: notebookName });
      setVault(await bridge.createNote(copyPath, expanded.content));
      await bridge.saveTemplateLink?.(copyPath, templatePath)?.catch(() => undefined);
      setTemplateLinksByPath((current) => ({ ...current, [copyPath]: templatePath }));
      await openEntry({ path: copyPath, name: copyPath.split('/').at(-1)!, kind: 'note', provenance: 'created' });
      setStatusMessage(`Created a fresh fillable copy from ${templateEntry.name}.`);
    } catch {
      setStatusMessage('Could not create a fresh copy from the template.');
    }
  };

  const saveActiveNote = async (
    skipCheckWait = false,
    skipPendingWait = false,
    settledBaseline?: string,
  ): Promise<void> => {
    const note = openNotes.find((item) => item.id === selectedTab);
    if (!note) {
      // Route by what is open, not only by the selected tab. The
      // Cognitive Tools workspace stays mounted (hidden) behind
      // other views, so a Grid opened from Notes and Files is still
      // open while Notes and Files is showing: gating on
      // selectedTab === 'assets' made Ctrl+S there fall through in
      // silence, with no save at all (December 30, 2026 retest).
      // The attachment preview unmounts off its tab, so its save
      // refs are only registered while it shows; they keep priority
      // on that tab, and the open asset takes every other view.
      if (selectedTab === 'attachment' && window.a11yNotebook && spreadsheetSaveRef.current) {
        await spreadsheetSaveRef.current();
      } else if (selectedTab === 'attachment' && window.a11yNotebook && ocrSaveRef.current) {
        await ocrSaveRef.current();
      } else if (
        window.a11yNotebook &&
        assetSaveRef.current &&
        (selectedTab === 'assets' || currentAssetRef.current || assetDirty || assetBusy)
      ) {
        await assetSaveRef.current();
      } else if (window.a11yNotebook && spreadsheetSaveRef.current) {
        await spreadsheetSaveRef.current();
      } else if (window.a11yNotebook && ocrSaveRef.current) {
        await ocrSaveRef.current();
      } else {
        // Nothing above took the save: say so instead of returning
        // in silence. Every Ctrl+S outcome is spoken — saved,
        // already saved, or cannot save — on every surface
        // (January 1, 2027 retest: Ctrl+S silent in both the
        // spreadsheet and the Cognitive Grid, with no way to tell
        // whether the edit had landed).
        announceSaveConfirmation('Cannot save: nothing is open to save.');
      }
      return;
    }
    if (!window.a11yNotebook || activeConflict) {
      announceSaveConfirmation(
        activeConflict
          ? `Cannot save ${note.title} yet: resolve the conflict first.`
          : `Cannot save ${note.title}.`,
      );
      return;
    }
    if (pendingNoteSavesRef.current.has(note.path) && !skipPendingWait) {
      // A save for this note is still in flight (for example an
      // autosave): firing now would send the pre-save baseline, which
      // the main process rejects once the in-flight write lands. Wait
      // for it, then re-enter with fresh state — the same bounded
      // wait-and-retry shape as the disk-check wait below. The
      // re-enter skips the wait, so a save that never settles cannot
      // loop here forever. The settled save's content rides along as
      // the baseline: this closure's note.saved predates it, because
      // the render carrying the saved update has not flushed yet
      // when the wait resolves.
      const settledContent = await waitForPendingNoteSave(note.path);
      window.setTimeout(
        () => void saveActiveNoteRef.current(true, true, settledContent ?? undefined),
        0,
      );
      return;
    }
    if (synchronization.checking && !skipCheckWait) {
      // A manual save that lands while a disk check is in flight (for
      // example, the check queue draining after the built-in templates
      // were seeded on first open) must not vanish silently: wait for
      // the check to settle, then save with fresh state. The wait is
      // bounded, so a check that never settles still saves — the write's
      // baseline check rejects a genuinely conflicting write instead.
      await Promise.race([
        synchronization.whenIdle(),
        new Promise((resolve) => window.setTimeout(resolve, 5000)),
      ]);
      // Re-enter on the next tick, after React has flushed the check's
      // state, so a conflict it found is visible to the retry.
      window.setTimeout(() => void saveActiveNoteRef.current(true), 0);
      return;
    }
    // A filled-in template note saves as a filled copy (or bakes its
    // values into its own text); that path handles the save itself.
    // The baseline is the settled save's content when this save
    // re-entered after waiting for one (see above); otherwise the
    // note's saved content.
    const baseline = settledBaseline ?? note.saved;
    if (await saveTemplateFields(note, baseline)) return;
    // A manual save supersedes any pending autosave: clear its timer
    // now, before the disk write, so the autosave cannot fire during
    // this save with the pre-save baseline and throw "Note changed on
    // disk" once the write has already landed.
    if (autosaveTimeoutRef.current !== null) {
      window.clearTimeout(autosaveTimeoutRef.current);
      autosaveTimeoutRef.current = null;
    }
    const contentToSave = /\.html?$/i.test(note.path) ? sanitizeNoteHtml(note.content, note.path) : note.content;
    try {
      await saveNoteTracked(note.path, contentToSave, baseline);
      setOpenNotes((current) =>
        current.map((item) => (item.id === note.id ? { ...item, saved: contentToSave } : item)),
      );
      clearEditLock(note.path);
      setStatusMessage(`Saved ${note.title}.`);
      await refreshVault();
      await refreshLinkIndex();
    } catch {
      setStatusMessage(`Could not save ${note.title}.`);
      await synchronization.checkDisk(note.path);
    }
  };
  saveActiveNoteRef.current = saveActiveNote;

  const toggleTask = async (task: VaultTask, recordUndo = true) => {
    if (openNotes.some((note) => note.path === task.path && note.content !== note.saved) || activeConflict) {
      setStatusMessage('Save or resolve unsaved note changes before toggling this task.');
      return;
    }
    try {
      const updated = await window.a11yNotebook?.vault.toggleTask(
        task.path,
        task.htmlTask ? task.taskId! : task.line!,
        !task.complete,
        task.revision,
      );
      if (!updated) return;
      if (recordUndo && ((task.htmlTask && task.taskId) || task.line)) {
        taskToggleUndoRef.current.push({
          path: task.path,
          line: task.line,
          taskId: task.taskId,
          htmlTask: !!task.htmlTask,
          completeBefore: task.complete,
        });
        // A new toggle joins the timeline and clears every redo path.
        taskToggleRedoRef.current = [];
        recordTimelineAction(undoTimelineRef.current, { kind: 'toggle' });
      }
      setTasks(updated);
      const nextComplete = !task.complete;
      const note = openNotes.find((item) => item.path === task.path);
      if (note && task.htmlTask) {
        const content = await window.a11yNotebook!.vault.readNote(task.path);
        setOpenNotes((current) =>
          current.map((item) => (item.id === note.id ? { ...item, content, saved: content } : item)),
        );
        // The toggle carries its own undo entry; keep the fallback
        // snapshot chained to the toggled content.
        resyncEditSnapshot(note.id, content);
      } else if (note) {
        if (!task.line) return;
        const lines = note.content.split(/\r?\n/);
        const line = lines[task.line - 1];
        if (line) {
          lines[task.line - 1] = line.replace(/^(\s*[-*+]\s+\[)[ xX](\]\s+)/, `$1${nextComplete ? 'x' : ' '}$2`);
          const content = lines.join('\n');
          setOpenNotes((current) =>
            current.map((item) => (item.id === note.id ? { ...item, content, saved: content } : item)),
          );
          resyncEditSnapshot(note.id, content);
        }
      }
      setStatusMessage(nextComplete ? 'Task marked complete.' : 'Task marked open.');
    } catch {
      setStatusMessage('Could not update the task.');
    }
  };
  /**
   * Flip a bare `[ ]` / `[x]` checklist line in the open note. A
   * checklist line is never a task, so it is not looked up in the
   * Tasks view: the marker on the given 1-based line is flipped
   * directly, through updateNoteContent, so the flip records edit
   * history and is undoable through the normal edit undo. Like
   * toggleTask, it refuses while the note holds unsaved edits or a
   * conflict is active.
   */
  const toggleMarkdownChecklist = (line: number) => {
    if (!currentNote) return;
    if (currentNote.content !== currentNote.saved || activeConflict) {
      setStatusMessage('Save or resolve unsaved note changes before toggling this checklist item.');
      return;
    }
    const lines = currentNote.content.split(/\r?\n/);
    const text = lines[line - 1];
    const match = text ? /^\[([ xX])\]/.exec(text) : null;
    if (!match) return;
    const checked = match[1].toLowerCase() === 'x';
    lines[line - 1] = text.replace(/^\[([ xX])\]/, checked ? '[ ]' : '[x]');
    updateNoteContent(currentNote.id, lines.join('\n'), 'edit');
    setStatusMessage(checked ? 'Checklist item marked open.' : 'Checklist item marked complete.');
  };
  /**
   * Reverse the most recent task toggle. 'done' means the toggle was
   * reversed (and is now redoable); 'kept' means the entry was put back
   * because the note is dirty or the toggle failed, so the caller must
   * restore its timeline token; 'dropped' means the task changed since
   * it was toggled, so the entry is gone and the token is consumed;
   * 'none' means the stack was empty.
   */
  const undoLastTaskToggle = async (): Promise<'done' | 'kept' | 'dropped' | 'none'> => {
    const entry = taskToggleUndoRef.current.pop();
    if (!entry) return 'none';
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.getTasks || !bridge?.toggleTask) {
      taskToggleUndoRef.current.push(entry);
      return 'kept';
    }
    if (
      openNotes.some((note) => note.path === entry.path && note.content !== note.saved) ||
      activeConflict
    ) {
      taskToggleUndoRef.current.push(entry);
      setStatusMessage('Save or resolve unsaved note changes before undoing this task.');
      return 'kept';
    }
    try {
      const current = (await bridge.getTasks()).find((task) =>
        entry.htmlTask ? task.taskId === entry.taskId : task.path === entry.path && task.line === entry.line,
      );
      if (!current || current.complete === entry.completeBefore) {
        setStatusMessage('That task has changed since it was toggled, so it was not undone.');
        return 'dropped';
      }
      await toggleTask(current, false);
      taskToggleRedoRef.current.push(entry);
      setStatusMessage('Undid the task change.');
      return 'done';
    } catch {
      taskToggleUndoRef.current.push(entry);
      setStatusMessage('Could not undo the task change.');
      return 'kept';
    }
  };
  /** Re-apply the most recently undone task toggle; same contract as undo. */
  const redoLastTaskToggle = async (): Promise<'done' | 'kept' | 'dropped' | 'none'> => {
    const entry = taskToggleRedoRef.current.pop();
    if (!entry) return 'none';
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.getTasks || !bridge?.toggleTask) {
      taskToggleRedoRef.current.push(entry);
      return 'kept';
    }
    if (
      openNotes.some((note) => note.path === entry.path && note.content !== note.saved) ||
      activeConflict
    ) {
      taskToggleRedoRef.current.push(entry);
      setStatusMessage('Save or resolve unsaved note changes before redoing this task.');
      return 'kept';
    }
    try {
      const current = (await bridge.getTasks()).find((task) =>
        entry.htmlTask ? task.taskId === entry.taskId : task.path === entry.path && task.line === entry.line,
      );
      if (!current || current.complete === !entry.completeBefore) {
        setStatusMessage('That task has changed since it was toggled, so it was not redone.');
        return 'dropped';
      }
      await toggleTask(current, false);
      taskToggleUndoRef.current.push(entry);
      setStatusMessage('Redid the task change.');
      return 'done';
    } catch {
      taskToggleRedoRef.current.push(entry);
      setStatusMessage('Could not redo the task change.');
      return 'kept';
    }
  };
  const completeReminder = async (reminder: Reminder) => {
    if (
      switchingRef.current ||
      securityLocked ||
      openNotes.some((note) => note.path === reminder.path && note.content !== note.saved) ||
      activeConflict
    ) {
      throw new Error('Save or resolve note changes before completing this reminder.');
    }
    const path = vault?.path;
    const complete = window.a11yNotebook?.vault.completeReminder;
    if (!complete) throw new Error('Reminder completion is unavailable.');
    const updated = await complete(reminder.id, reminder.revision);
    if (vaultPathRef.current !== path || switchingRef.current) return;
    reminderState.setReminders(updated);
    const nextTasks = await window.a11yNotebook!.vault.getTasks();
    if (vaultPathRef.current !== path || switchingRef.current) return;
    setTasks(nextTasks);
    if (
      reminder.source === 'task' &&
      reminder.path !== undefined &&
      openNotes.some((note) => note.path === reminder.path)
    ) {
      const content = await window.a11yNotebook!.vault.readNote(reminder.path);
      if (vaultPathRef.current !== path || switchingRef.current) return;
      setOpenNotes((items) =>
        items.map((note) => (note.path === reminder.path ? { ...note, content, saved: content } : note)),
      );
      // Completing a reminder may rewrite its task line; keep the
      // fallback snapshot chained to the new content.
      resyncEditSnapshot(reminder.path, content);
    }
  };

  useEffect(() => {
    const note = openNotes.find((item) => item.id === selectedTab);
    if (
      !note ||
      note.content === note.saved ||
      !window.a11yNotebook ||
      activeConflict ||
      checkingDisk ||
      !settings.autosaveDelay ||
      itemDialog
    )
      return;
    const contentToSave = /\.html?$/i.test(note.path) ? sanitizeNoteHtml(note.content, note.path) : note.content;
    let timeout: number;
    const fire = () => {
      if (pendingNoteSavesRef.current.has(note.path)) {
        // A save for this note is still in flight: firing now would
        // send the pre-save baseline, which the main process rejects
        // once the in-flight write lands. Wait it out instead — the
        // effect re-runs when the save settles and its saved update
        // lands, scheduling a fresh timer with the new baseline.
        timeout = window.setTimeout(fire, settings.autosaveDelay);
        autosaveTimeoutRef.current = timeout;
        return;
      }
      autosaveTimeoutRef.current = null;
      void saveNoteTracked(note.path, contentToSave, note.saved)
        .then(() => {
          setOpenNotes((current) =>
            current.map((item) => (item.id === note.id ? { ...item, saved: contentToSave } : item)),
          );
          const key = `${vault?.path ?? ''}\0${note.path}`;
          setLockedEditPaths((paths) => {
            const updated = new Set(paths);
            updated.delete(key);
            return updated;
          });
          setStatusMessage(`Saved ${note.title}.`);
          void refreshLinkIndex();
          // A saved note's tags may have changed with its text.
          void refreshTags().catch(() => undefined);
        })
        .catch(() => {
          setStatusMessage(`Could not save ${note.title}.`);
          void checkDisk(note.path);
        });
    };
    timeout = window.setTimeout(fire, settings.autosaveDelay);
    autosaveTimeoutRef.current = timeout;
    return () => {
      window.clearTimeout(timeout);
      if (autosaveTimeoutRef.current === timeout) autosaveTimeoutRef.current = null;
    };
  }, [
    openNotes,
    selectedTab,
    activeConflict,
    checkingDisk,
    checkDisk,
    settings.autosaveDelay,
    itemDialog,
    vault?.path,
    saveNoteTracked,
    refreshTags,
    setStatusMessage,
  ]);

  const navigateScreen = (screen: string) => {
    setSelectedTab(screen);
    const notebook = findEntry(vault?.entries ?? [], selectedNotebookPath ?? null);
    const labels: Record<string, string> = {
      contents: 'Contents',
      libraries: vault?.name ?? 'Libraries',
      notebooks: vault ? `Notebooks in ${vault.name}` : 'Notebooks',
      'notes-files': notebook ? `Notes and Files in ${notebook.name}` : 'Notes and Files',
      tasks: 'Tasks',
      assets: 'Cognitive Tools',
      reminders: 'Reminders',
      calendar: 'Calendar',
      favorites: 'Favorites',
      templates: 'Templates',
    };
    if (labels[screen]) announceStatus(labels[screen]);
  };

  // Open a view from the keyboard (Ctrl+5/6/7/0) and land focus on
  // the view's own heading, announcing the destination once focus has
  // landed — the same pattern for all four views (see the heading
  // refs above). Announce the destination after the focus move, not
  // in the same tick as it: a live-region update colliding with a
  // focus change is announced only sometimes (see
  // status-announcer.ts), and Tristen's 1.9.34 retest heard the
  // previous view's name instead of the Calendar. The focus effect
  // fires the queued announcement once focus has landed. When focus
  // is already where it would land — the panel, or the view's heading
  // from an earlier press — there is no move to wait for, so announce
  // at once, as before. (The heading case matters on a re-press:
  // selectedTab is already the view's, so no render runs and the
  // focus effect would never fire the queued announcement.)
  const openViewWithHeadingFocus = (tab: string, label: string) => {
    setSelectedTab(tab);
    const heading = viewHeadingRef(tab)?.current ?? null;
    if (document.activeElement === tabPanelRef.current || document.activeElement === heading)
      announceStatus(label);
    else {
      pendingAnnouncementRef.current = label;
      pendingViewHeadingFocusRef.current = tab;
    }
  };

  // The name announced when a Ctrl+1/2/3/4 view lands: the view with
  // its context, "Notes and Files in Recipes" — the notebook for
  // Notes and Files, the library for the others. This matches the
  // view's own heading (viewTitles), except Libraries, whose heading
  // is just the library name and would not say which view landed.
  const gridViewAnnouncement = (tab: string): string =>
    tab === 'libraries' ? `Libraries${libraryContext}` : (viewTitles[tab] ?? tab);

  // Open a grid view from the keyboard (Ctrl+1/2/3/4) and land focus
  // in its grid, announcing the view once focus has landed — the
  // grid-view counterpart of openViewWithHeadingFocus, aligning all
  // nine view shortcuts on one announcement path. The announcement
  // is queued, not fired in the same tick as the tab change: focus
  // stays on whatever element held it (often the persistent tab
  // panel, whose aria-label is about to change) until the grid
  // effect moves it, and a live-region update colliding with that
  // move is announced only sometimes. A re-press with focus already
  // in the grid has no move to wait for, so it announces at once and
  // leaves focus on the current cell.
  const openGridView = (tab: string) => {
    const label = gridViewAnnouncement(tab);
    const active = document.activeElement;
    if (
      selectedTab === tab &&
      active instanceof HTMLElement &&
      tabPanelRef.current?.contains(active) &&
      active.closest('[role="grid"], [data-context="task-row"]')
    ) {
      announceStatus(label);
      return;
    }
    pendingAnnouncementRef.current = label;
    setPendingViewGridFocus(tab);
    setSelectedTab(tab);
  };

  const refreshRecentLibraries = () => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.getRecentLibraries) return;
    void bridge
      .getRecentLibraries()
      .then(setRecentLibraries)
      .catch(() => undefined);
  };

  const openLibrary = (create = false, recentPath?: string) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge) return;
    if (recentPath && !bridge.openLibraryPath) {
      setStatusMessage('Opening a recent library is unavailable.');
      return;
    }
    const open = recentPath ? () => bridge.openLibraryPath!(recentPath) : create ? bridge.createLibrary : bridge.open;
    if (!open) {
      setStatusMessage('Library creation is unavailable.');
      return;
    }
    if (
      assetDirty ||
      assetBusy ||
      openNotes.some((note) => note.content !== note.saved) ||
      activeConflict ||
      switchingRef.current
    ) {
      setStatusMessage('Save or resolve unsaved changes before opening another library.');
      return;
    }
    switchingRef.current = true;
    vaultGenerationRef.current += 1;
    setSwitchingVault(true);
    void open()
      .then((opened) => {
        if (opened) {
          vaultPathRef.current = opened.path;
          setVault(opened);
          setOpenNotes([]);
          setNotePasswordDialog(null);
          setAttachment(null);
          setAssetTabOpen(false);
          setAssetInitialPath(undefined);
          setAssetDirty(false);
          setSelectedTab(create ? 'libraries' : 'notebooks');
          if (!create) setPendingNotebooksGridFocus(true);
          setStatusMessage(`${create ? 'Created' : 'Opened'} library ${opened.name}.`);
          refreshRecentLibraries();
          void restoreLibraryUiState(opened);
        }
      })
      .catch(() => setStatusMessage(create ? 'Could not create the library.' : 'Could not open the selected library.'))
      .finally(() => {
        switchingRef.current = false;
        setSwitchingVault(false);
      });
  };

  // When a Quick Task library is picked, the library opens first and the
  // task dialog follows once the open library is in state.
  useEffect(() => {
    if (quickTaskStep === 'library' && vault) {
      setQuickTaskStep('task');
    }
  }, [quickTaskStep, vault]);

  const openLibraryRef = useRef(openLibrary);
  openLibraryRef.current = openLibrary;

  // Read the wake focus target once on launch. The main process serves
  // it one-shot, so a second read returns null; the ref guard also
  // protects against double-invocation in development.
  const wakeFocusReadRef = useRef(false);
  useEffect(() => {
    if (wakeFocusReadRef.current) return;
    wakeFocusReadRef.current = true;
    const bridge = window.a11yNotebook?.vault;
    if (typeof bridge?.reminderWakeFocus !== 'function') return;
    void bridge
      .reminderWakeFocus()
      .then((focus) => {
        if (focus) setWakeFocus(focus);
      })
      .catch(() => undefined);
  }, []);

  // Open the wake target's library when it is not already open. On a
  // fresh wake launch no library is open, so this runs immediately;
  // if the open fails, the target simply stays pending and the user
  // lands on the normal startup view, as before.
  const wakeFocusOpenAttemptedRef = useRef(false);
  useEffect(() => {
    if (!wakeFocus || wakeFocusOpenAttemptedRef.current) return;
    if (vault?.path === wakeFocus.libraryPath) return;
    if (switchingRef.current) return;
    wakeFocusOpenAttemptedRef.current = true;
    openLibraryRef.current(false, wakeFocus.libraryPath);
  }, [wakeFocus, vault]);

  // Once the target library is open, unlocked, and its reminders have
  // loaded, show the Reminders view and queue the row focus. A missing
  // reminder is announced and the target cleared instead of focusing
  // nothing; a locked library simply waits for unlock, and focusing
  // after unlock still works because the target stays pending.
  useEffect(() => {
    if (!wakeFocus || vault?.path !== wakeFocus.libraryPath || securityLocked || !reminderState.loaded) return;
    const target = reminderState.reminders.find((item) => item.id === wakeFocus.reminderId);
    if (!target) {
      setStatusMessage('The due reminder is no longer available.');
      setWakeFocus(null);
      return;
    }
    setReminderTabOpen(true);
    // Navigate without the navigation announcement: the focus effect
    // below announces the specific due reminder once its row has focus,
    // and a 'Reminders' announcement queued here would race it — the
    // announcer's 50 ms timer can fire before the row-focus effect runs
    // on a slow machine, and its stale-write guard then drops the
    // specific message (the guard reads the region through a ref that
    // only updates when React commits a render, so a delivery whose
    // render has not committed yet leaves the guard comparing a stale
    // base). The focus effect announces 'Reminders' instead when the
    // row cannot take focus.
    setSelectedTab('reminders');
    setPendingWakeFocusId(wakeFocus.reminderId);
    setWakeFocus(null);
  }, [wakeFocus, vault, securityLocked, reminderState.loaded, reminderState.reminders, setStatusMessage]);

  // Focus the due reminder's row once the Reminders view has rendered.
  // Rows already carry data-reminder-id and tabIndex -1 in both the
  // agenda and table views. When an alert dialog is already showing
  // the due reminder, it keeps focus instead: focusing a row behind
  // a modal would fight the dialog.
  useEffect(() => {
    if (!pendingWakeFocusId || selectedTab !== 'reminders') return;
    const id = pendingWakeFocusId;
    setPendingWakeFocusId(null);
    if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) {
      // A dialog keeps focus: announce the destination instead of the
      // specific reminder — the dialog itself presents that.
      announceStatus('Reminders');
      return;
    }
    const row = Array.from(document.querySelectorAll('[data-reminder-id]')).find(
      (element) => element.getAttribute('data-reminder-id') === id,
    );
    if (!(row instanceof HTMLElement)) {
      announceStatus('Reminders');
      return;
    }
    row.focus();
    const item = reminderState.reminders.find((entry) => entry.id === id);
    // Announce through the shared announcer, not a direct status write:
    // the delayed set lands after the focus move, so the screen reader
    // hears it instead of the row's own announcement (see
    // status-announcer.ts). The wake effect navigates without
    // announcing, so no navigation announcement competes with this one.
    if (item) announceStatus(`Due reminder: ${item.title}, ${new Date(item.scheduledAt).toLocaleString()}`);
    else announceStatus('Reminders');
  }, [pendingWakeFocusId, selectedTab, reminderState.reminders, announceStatus]);

  // Focus a task or reminder opened from a search result once its view
  // has rendered. Task and reminder rows already carry data-task-id /
  // data-reminder-id and tabIndex -1; the opener resets the task filters
  // first, so the row is present. Like the wake focus above, a dialog
  // already on screen keeps focus instead.
  useEffect(() => {
    if (!pendingSearchFocus || selectedTab !== pendingSearchFocus.tab) return;
    const { tab, id, announce } = pendingSearchFocus;
    setPendingSearchFocus(null);
    if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
    const attribute = tab === 'tasks' ? 'data-task-id' : 'data-reminder-id';
    const row = Array.from(document.querySelectorAll(`[${attribute}]`)).find(
      (element) => element.getAttribute(attribute) === id,
    );
    if (!(row instanceof HTMLElement)) return;
    row.focus();
    setStatusMessage(announce);
  }, [pendingSearchFocus, selectedTab, tasks, reminderState.reminders, setStatusMessage]);

  const createContextual = () => {
    if (selectedTab === 'libraries') {
      openLibrary(true);
      return;
    }
    if (!vault || securityLocked) {
      setStatusMessage('Open and unlock a library before creating an item.');
      return;
    }
    if (selectedTab === 'notebooks') {
      setItemDialog({ action: 'new-notebook', currentNotebook: selectedNotebookPath });
    } else if (selectedTab === 'tasks') {
      // Ctrl+N on the Tasks view opens the same unified New Task dialog
      // as the grid menu and the palette — never a second dialog.
      openNewTaskDialog();
    } else if (selectedTab === 'assets') {
      if (assetBusy || assetDirty) {
        setStatusMessage('Save cognitive asset changes and wait for pending operations before creating another asset.');
        return;
      }
      setAssetCreationVersion((version) => version + 1);
    } else if (selectedTab === 'reminders') {
      openCreateReminder();
    } else if (selectedTab === 'calendar') {
      setCalendarCreateRequest((request) => request + 1);
    } else if (selectedTab === 'templates') {
      // Ctrl+N in the Templates view creates a note from a template,
      // starting at the library root like activating a template there.
      setTemplateInitialNotebookPath('');
      openNewNoteFromTemplate();
    } else if (selectedTab === 'favorites') {
      // Ctrl+N in the Favorites view adds favorites: the Add
      // Favorites dialog lists only items that are not favorites
      // yet and saves immediately on confirm.
      setActiveDialog('add-favorites');
    } else {
      void createNote();
    }
  };

  // Bibliography entries belong to a notebook: the selected notebook, or the
  // notebook holding the current note. Root-level notes have no notebook.
  const citationNotebookPath =
    selectedNotebookPath ??
    (currentNote && currentNote.path.includes('/')
      ? currentNote.path.slice(0, currentNote.path.lastIndexOf('/'))
      : undefined);

  const insertTextIntoNote = (text: string) => {
    if (!currentNote) return;
    if (document.querySelector('.rich-text-editor')) {
      window.dispatchEvent(new CustomEvent('a11y:insert-citation-text', { detail: { text } }));
      return;
    }
    const textarea = editorRef.current;
    if (textarea) {
      const start = textarea.selectionStart ?? currentNote.content.length;
      const end = textarea.selectionEnd ?? start;
      updateNoteContent(
        currentNote.id,
        `${currentNote.content.slice(0, start)}${text}${currentNote.content.slice(end)}`,
      );
      return;
    }
    updateNoteContent(currentNote.id, `${currentNote.content}\n\n${text}`);
  };

  const insertCitationText = (text: string) => {
    insertTextIntoNote(text);
    setCitationDialog(null);
    setStatusMessage('Citation inserted.');
  };

  const insertBibliography = (entries: BibliographyEntry[], style: CitationStyle) => {
    if (!currentNote) return;
    const markup = /\.html?$/i.test(currentNote.path)
      ? 'html'
      : /\.md$/i.test(currentNote.path)
        ? 'markdown'
        : 'plain';
    const text = formatBibliographyBlock(entries, style, markup);
    // In Rich text mode an HTML bibliography must be inserted as HTML, not
    // as text: the plain-text insert would show the paragraph tags on screen.
    if (markup === 'html' && document.querySelector('.rich-text-editor')) {
      window.dispatchEvent(new CustomEvent('a11y:insert-citation-html', { detail: { html: text } }));
      setCitationDialog(null);
      setStatusMessage('Bibliography inserted.');
      return;
    }
    insertTextIntoNote(text);
    setCitationDialog(null);
    setStatusMessage('Bibliography inserted.');
  };

  const insertFootnote = (entry: BibliographyEntry, page?: string) => {
    if (!currentNote) return;
    const markup = /\.html?$/i.test(currentNote.path)
      ? 'html'
      : /\.md$/i.test(currentNote.path)
        ? 'markdown'
        : 'plain';
    if (document.querySelector('.rich-text-editor')) {
      const built = buildFootnote(currentNote.content, markup, entry, page);
      const editorHtml = footnoteEditorHtml(markup, entry, page, built.number, built.shortened);
      window.dispatchEvent(new CustomEvent('a11y:insert-citation-footnote', { detail: editorHtml }));
      setCitationDialog(null);
      setStatusMessage(`Footnote ${built.number} inserted.`);
      return;
    }
    const textarea = editorRef.current;
    const caret = textarea ? (textarea.selectionStart ?? currentNote.content.length) : currentNote.content.length;
    const result = insertFootnoteAtCaret(currentNote.content, markup, entry, page, caret);
    noteCaretRef.current[currentNote.id] = { start: result.caret, end: result.caret };
    updateNoteContent(currentNote.id, result.content, 'edit');
    setCitationDialog(null);
    setStatusMessage(`Footnote ${result.number} inserted.`);
  };

  /**
   * Insert text into a note: at the editor caret when that note is the
   * one being edited, else at the end of the note. The note is named
   * by id, not taken from the render's current note: the transcription
   * that calls this started from an older render, and the user may
   * have moved to another note while the model was downloading, so
   * the words go into the note they were dictated into, not the note
   * that happens to be open now. Reads the latest content for the
   * same reason: typing done while the model was downloading must not
   * be overwritten by a stale snapshot. Returns false when the note
   * is no longer open.
   */
  const insertTextAtCaret = (text: string, noteId: string): boolean => {
    const latest = openNotesRef.current.find((item) => item.id === noteId);
    if (!latest) return false;
    const content = latest.content;
    const editingThisNote = currentNoteIdRef.current === noteId;
    const textarea = editingThisNote ? editorRef.current : null;
    const caret = textarea ? (textarea.selectionStart ?? content.length) : content.length;
    const before = content.slice(0, caret);
    const after = content.slice(caret);
    const separator = before && !/\s$/.test(before) && text ? ' ' : '';
    const inserted = `${separator}${text}`;
    const end = caret + inserted.length;
    noteCaretRef.current[noteId] = { start: end, end };
    updateNoteContent(noteId, `${before}${inserted}${after}`, 'edit');
    if (editingThisNote) {
      requestAnimationFrame(() => {
        const editor = editorRef.current;
        if (editor) {
          editor.focus();
          editor.setSelectionRange(end, end);
        }
      });
    }
    return true;
  };

  /** The chosen model has actually downloaded at least once. A saved choice alone proves nothing: the choice is stored when the user picks it, but the files download later, when transcription first runs. */
  const hasDownloadedTranscriptionModel = (modelId: TranscriptionModelOption['id']): boolean =>
    (settings.transcriptionModelsDownloaded ?? []).includes(modelId);

  /** Record that a model's files have downloaded, so the next dictation trusts the choice instead of asking again. The save is best-effort: a failed save only means asking again next time. */
  const markTranscriptionModelDownloaded = (modelId: TranscriptionModelOption['id']) => {
    if (settingsLoadFailed) return;
    void persistSettings((prev) => {
      const downloaded = prev.transcriptionModelsDownloaded ?? [];
      if (downloaded.includes(modelId)) return prev;
      return { ...prev, transcriptionModelsDownloaded: [...downloaded, modelId] };
    });
  };

  /** The underlying error message for a failure dialog, or '' when none was reported. */
  const errorDetail = (error: unknown): string =>
    error instanceof Error && error.message ? error.message : '';

  /**
   * Announce model-download progress at quarter milestones, through
   * the status live region, so a screen reader user can tell whether
   * the download is moving. The library reports progress per file,
   * not for the whole download, and a new file starts back at 0% —
   * so only the highest fraction seen so far counts, and each
   * milestone is announced once. Reset before each download starts.
   * Completion needs no separate announcement: the download is
   * followed at once by "Transcribing your dictation", and a failure
   * opens the announced failure dialog instead.
   */
  const downloadProgressAnnouncedRef = useRef(0);
  const announceDownloadProgress = (progress: ModelDownloadProgress) => {
    const milestone = Math.floor(progress.fraction * 4) / 4;
    if (milestone > downloadProgressAnnouncedRef.current && milestone < 1) {
      downloadProgressAnnouncedRef.current = milestone;
      setStatusMessage(`Downloading the transcription model: ${Math.round(milestone * 100)}% complete.`);
    }
  };

  /**
   * Download (once) and load the chosen model, announcing progress.
   * The caller handles a failure: the whole-recording path keeps
   * the recording and opens the failure dialog once.
   */
  const ensureDictationModel = async (
    modelId: TranscriptionModelOption['id'],
  ): Promise<LocalTranscriber> => {
    const transcriber = dictationTranscriberRef.current ?? new LocalTranscriber();
    dictationTranscriberRef.current = transcriber;
    // loadedModelId is the Hugging Face model id ('onnx-community/
    // whisper-base'), not the option id ('smaller'): comparing it to
    // the option id could never match, so every transcription
    // announced a download that was not happening.
    const model = TRANSCRIPTION_MODELS.find((option) => option.id === modelId);
    if (transcriber.loadedModelId !== model?.modelId) {
      setStatusMessage('Downloading the transcription model. This happens once.');
      downloadProgressAnnouncedRef.current = 0;
      await transcriber.ensureModel(modelId, announceDownloadProgress);
      markTranscriptionModelDownloaded(modelId);
    }
    return transcriber;
  };

  /**
   * The model could not be downloaded: keep the recording, revoke
   * the in-session confirmation so the next dictation asks again
   * with the notice, and open the announced dialog, which offers
   * Retry transcription (re-running the download without speaking
   * again) or Discard recording.
   */
  const handleDictationDownloadFailure = (
    recording: FinishedRecording,
    modelId: TranscriptionModelOption['id'],
    noteId: string | null,
    error: unknown,
  ) => {
    transcriptionModelConfirmedRef.current = null;
    dictationFailedRecordingRef.current = { recording, modelId, noteId };
    setDictationTranscribeFailed({ kind: 'download', detail: errorDetail(error) });
  };

  /**
   * Transcribe a finished dictation recording, on stop, and insert
   * its words at the caret. Transcription runs on the whole
   * recording, not on live slices: live chunking was tried in 1.9.34
   * and removed in 1.9.35, because a MediaRecorder timeslice after
   * the first carries no WebM header and cannot be decoded on its
   * own — verified in Electron's Chromium, where every slice after
   * the first fails decodeAudioData, so transcribing slices dropped
   * every word past the first ten seconds. The whole recording
   * decodes fine, so stop-time transcription is the accurate path.
   * The result is announced through the shared announcer, not a
   * plain status set: a plain set stays silent when the message
   * matches the previous one, and a live-region update landing in
   * the same tick as the stop keypress or the editor re-focus is
   * announced only sometimes (see status-announcer.ts).
   */
  const transcribeRecording = async (
    recording: FinishedRecording,
    modelId: TranscriptionModelOption['id'],
    noteId: string | null,
  ) => {
    let transcriber: LocalTranscriber;
    try {
      transcriber = await ensureDictationModel(modelId);
    } catch (error) {
      // The download failed, but the words are not lost: keep the
      // recording, and the dialog offers Retry transcription, which
      // re-runs the download without speaking again.
      handleDictationDownloadFailure(recording, modelId, noteId, error);
      return;
    }
    announceStatus('Transcribing your dictation. This runs on your machine.');
    try {
      const text = await transcriber.transcribe(recording.blob, modelId);
      // The model ran, so its files are here — even when it heard
      // nothing. This also covers a model loaded from the cache this
      // session, where the explicit load above was skipped.
      markTranscriptionModelDownloaded(modelId);
      if (!text) {
        announceStatus('Nothing was transcribed. Try speaking closer to the microphone.');
        return;
      }
      if (noteId && insertTextAtCaret(text, noteId)) {
        // A model moved smaller → larger this session says so with
        // the result, so the change is heard, not silent.
        const migrated = dictationModelMigratedRef.current;
        dictationModelMigratedRef.current = false;
        announceStatus(
          migrated
            ? 'Dictation inserted. The transcription model is now the larger model. The smaller model missed most words.'
            : 'Dictation inserted.',
        );
      } else {
        announceStatus(
          'Dictation was transcribed, but the note is no longer open, so it was not inserted.',
        );
      }
    } catch (error) {
      // The model loaded, but this recording could not be transcribed.
      // Keep it: Retry transcription tries again without speaking again.
      dictationFailedRecordingRef.current = { recording, modelId, noteId };
      setDictationTranscribeFailed({ kind: 'transcribe', detail: errorDetail(error) });
    }
  };

  /** An AudioRecorder wired to the real microphone and MediaRecorder. */
  const createRealRecorder = (
    onFinished: (recording: FinishedRecording) => void,
    onError: (message: string, name?: string) => void,
    deviceId?: string,
  ) =>
    new AudioRecorder(
      {
        getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
        audioConstraint: deviceId ? { deviceId: { exact: deviceId } } : undefined,
        createRecorder: (stream, options) => {
          const mediaRecorder = new MediaRecorder(
            stream as MediaStream,
            options.mimeType ? { mimeType: options.mimeType } : undefined,
          );
          const wrapped: {
            mimeType: string;
            ondataavailable: ((event: { data: Blob }) => void) | null;
            onstop: (() => void) | null;
            onerror: ((event: { error?: { message?: string } }) => void) | null;
            start: () => void;
            stop: () => void;
            pause: () => void;
            resume: () => void;
          } = {
            mimeType: mediaRecorder.mimeType,
            ondataavailable: null,
            onstop: null,
            onerror: null,
            start: () => mediaRecorder.start(),
            stop: () => mediaRecorder.stop(),
            pause: () => mediaRecorder.pause(),
            resume: () => mediaRecorder.resume(),
          };
          mediaRecorder.ondataavailable = (event) => wrapped.ondataavailable?.({ data: event.data });
          mediaRecorder.onstop = () => wrapped.onstop?.();
          mediaRecorder.onerror = (event) =>
            wrapped.onerror?.({ error: { message: event.error?.message ?? 'Recording failed.' } });
          return wrapped;
        },
        isTypeSupported: (mimeType) => MediaRecorder.isTypeSupported(mimeType),
      },
      onFinished,
      onError,
    );

  /**
   * Resolve which microphone a dictation records from, then start it.
   * Dictation used to record from the browser's default microphone
   * with no way to pick another — Tristen's 1.9.30 hypothesis for
   * words never appearing. A saved choice is used when that microphone
   * is still present; with more than one microphone and no saved
   * choice, the picker asks. With zero or one microphone there is
   * nothing to choose, so the default is used with no dialog. Device
   * labels need microphone permission, so when every label is empty
   * a short probe grants it (the main process allows audio-only
   * media) and the list is read again — otherwise the picker could
   * only offer "Microphone 1" and "Microphone 2". A denied probe
   * opens the same blocked-microphone dialog a denied recording does.
   */
  const chooseMicrophoneForDictation = async (modelId: TranscriptionModelOption['id']) => {
    const mediaDevices = navigator.mediaDevices;
    const enumerate = mediaDevices?.enumerateDevices?.bind(mediaDevices);
    let devices: MicrophoneDevice[] = [];
    if (enumerate) {
      try {
        devices = audioInputDevices(await enumerate());
      } catch {
        devices = [];
      }
    }
    const savedId = settings.microphoneDeviceId;
    if (savedId && (devices.length === 0 || devices.some((device) => device.deviceId === savedId))) {
      void startDictation(modelId, savedId);
      return;
    }
    if (devices.length > 1) {
      if (devices.every((device) => !device.label) && mediaDevices && enumerate) {
        try {
          const probe = await mediaDevices.getUserMedia({ audio: true });
          for (const track of probe.getTracks()) track.stop();
          devices = audioInputDevices(await enumerate());
        } catch (error) {
          const name = typeof error === 'object' && error !== null
            ? (error as { name?: unknown }).name
            : undefined;
          const message = error instanceof Error ? error.message : '';
          if (name === 'NotAllowedError' || message === 'Permission denied') {
            setDictationMicBlockedModel(modelId);
          } else {
            announceStatus(`Dictation stopped: ${message || 'Microphone is unavailable.'}`);
          }
          return;
        }
      }
      // The list may have shrunk while the probe ran; only ask when
      // there is still more than one microphone to choose from.
      if (devices.length > 1) {
        dictationMicrophonePendingRef.current = modelId;
        setMicrophoneChoiceDevices(devices);
        setMicrophoneChoiceOpen(true);
        return;
      }
    }
    void startDictation(modelId);
  };

  const startDictation = async (
    modelId: TranscriptionModelOption['id'],
    deviceId?: string,
  ) => {
    dictationNoteIdRef.current = currentNote?.id ?? null;
    // Captured, not read from the ref at stop time: a second session
    // started before the first recording finishes would overwrite the
    // ref, and the first words would land in the second note.
    const noteId = dictationNoteIdRef.current;
    const recorder = createRealRecorder(
      (recording) => {
        void transcribeRecording(recording, modelId, noteId);
      },
      (message, errorName) => {
        setDictationActive(false);
        setDictationMuted(false);
        // A blocked microphone used to strand the user with only this
        // status line: no way to retry and no way to find out how to
        // allow it. Open the announced dialog instead, which offers
        // Retry (microphone only, no model choice again) and Cancel.
        if (errorName === 'NotAllowedError' || message === 'Permission denied') {
          setDictationMicBlockedModel(modelId);
          return;
        }
        announceStatus(`Dictation stopped: ${message}`);
      },
      deviceId,
    );
    dictationRecorderRef.current = recorder;
    await recorder.start();
    if (recorder.status === 'recording') {
      setDictationActive(true);
      setDictationMuted(false);
      announceStatus('Dictating. Press Ctrl+Alt+D again to stop, or F9 to turn the microphone off.');
    }
  };

  /**
   * End a dictation session because the user left the editing context
   * (note closed, another note or view, reading mode, focus out of the
   * text field). The recorder stops and the microphone is released, and
   * the partial recording is dropped, not transcribed: inserting it
   * would write into a note the user is no longer editing, or into
   * another note entirely. Only the explicit Alt+Ctrl+D stop
   * transcribes and inserts.
   */
  const endDictationOnTransition = useCallback(
    (reason: 'closed' | 'left') => {
      if (!dictationActive) return;
      // No transcription follows, so a model move this session goes
      // unannounced rather than surfacing on a later dictation.
      dictationModelMigratedRef.current = false;
      dictationRecorderRef.current?.stop({ discardFinishedRecording: true });
      dictationRecorderRef.current = null;
      setDictationActive(false);
      setDictationMuted(false);
      // The ref form, not the announceStatus const: this callback's
      // deps are [dictationActive], and the announcer is ref-stable.
      announceStatusRef.current?.(
        reason === 'closed'
          ? 'Dictation stopped. The note was closed, so the recording was not saved.'
          : 'Dictation stopped. You left the note, so the recording was not saved.',
      );
    },
    [dictationActive],
  );

  // Dictation runs only while the user is actively editing the dictated
  // note's text field. The effect covers the note closing, switching to
  // another note or view (the current note changes), and switching to
  // reading mode; the focusin listener below covers focus leaving the
  // text field while the note stays open. F9 never ends the session.
  useEffect(() => {
    if (!dictationActive) return;
    const noteId = dictationNoteIdRef.current;
    if (!noteId) return;
    if (!openNotes.some((note) => note.id === noteId)) {
      endDictationOnTransition('closed');
      return;
    }
    if (currentNote?.id !== noteId || mode !== 'edit') {
      endDictationOnTransition('left');
    }
  }, [dictationActive, currentNote?.id, mode, openNotes, endDictationOnTransition]);

  // Focus leaving the note's text field ends the session (see the
  // effect above): this listener watches for it. The Dictate/Stop
  // button is exempt — moving focus there is how the user stops with
  // the mouse, and its click transcribes instead of dropping the
  // recording. With no editor mounted the effect above owns the
  // decision, so the listener stays out of it.
  const dictationFocusCheckerRef = useRef<() => void>(() => {});
  dictationFocusCheckerRef.current = () => {
    if (!dictationActive) return;
    const editor = editorRef.current;
    if (!editor) return;
    const target = document.activeElement;
    if (target === editor) return;
    if (target instanceof HTMLElement && target.closest('[data-dictation-toggle]')) return;
    endDictationOnTransition('left');
  };
  useEffect(() => {
    const listener = () => dictationFocusCheckerRef.current();
    window.addEventListener('focusin', listener);
    return () => window.removeEventListener('focusin', listener);
  }, []);

  /**
   * One-time move from the smaller transcription model to the larger
   * one (1.9.35). The smaller model was the preselected default in
   * 1.9.33, so a saved 'smaller' choice is usually the default, not
   * an informed pick — and the 1.9.33 retest found it about 5%
   * accurate. 1.9.34 changed the default for new choices only, so
   * that fix never reached anyone who had already dictated: they
   * kept the smaller model and its missed words. The first dictation
   * after this release moves a saved choice to the larger model —
   * but only when the smaller model actually downloaded: a saved
   * choice whose files never downloaded keeps the re-ask guard
   * instead (the chooser, with its notice).
   * The move is announced when the dictation is transcribed (see
   * transcribeRecording): announcing it here would race the
   * 'Dictating.' announcement, which cancels it — the shared
   * announcer keeps only the latest message. The larger model
   * downloads at transcribe time, as a first-use choice does, so
   * the move is trusted for this session without re-asking. The
   * smaller model stays one tap away in Settings for anyone who
   * prefers it.
   */
  const migrateSmallerModelToLarger = (): TranscriptionModelOption['id'] | undefined => {
    const saved = settingsRef.current.transcriptionModel;
    // Only a smaller model that actually downloaded moves: a saved
    // choice whose files never downloaded keeps the re-ask guard —
    // the chooser, with its notice — instead of silently switching
    // to a model that has not downloaded either.
    if (
      saved !== 'smaller' ||
      !(settingsRef.current.transcriptionModelsDownloaded ?? []).includes('smaller')
    ) {
      return saved;
    }
    void persistSettings((prev) =>
      prev.transcriptionModel === 'smaller' ? { ...prev, transcriptionModel: 'larger' } : prev,
    );
    // Confirmed in this session, like a choice just made in the
    // chooser: dictation goes straight to the microphone instead of
    // re-asking for a model whose files have not downloaded yet.
    transcriptionModelConfirmedRef.current = 'larger';
    dictationModelMigratedRef.current = true;
    return 'larger';
  };

  const toggleDictationMicrophone = () => {
    // F9 does nothing when dictation is not active: no announcement,
    // no state change. The command's description promises this, and a
    // stray F9 press outside dictation must stay silent.
    if (!dictationActive) {
      return;
    }
    const recorder = dictationRecorderRef.current;
    if (!recorder) {
      return;
    }
    if (dictationMuted) {
      if (recorder.resume()) {
        setDictationMuted(false);
        announceStatus('Microphone on.');
      } else {
        announceStatus('The microphone could not be turned back on.');
      }
      return;
    }
    if (recorder.pause()) {
      setDictationMuted(true);
      announceStatus('Microphone off.');
    } else {
      announceStatus('The microphone could not be turned off.');
    }
  };

  const toggleDictation = () => {
    if (dictationActive) {
      dictationRecorderRef.current?.stop();
      setDictationActive(false);
      setDictationMuted(false);
      announceStatus('Stopping dictation.');
      return;
    }
    if (!currentNote || mode !== 'edit') {
      announceStatus('Open a note in edit mode to dictate.');
      return;
    }
    if (currentNoteProtected || currentNoteEditLocked) {
      announceStatus('This note cannot be edited, so dictation is unavailable here.');
      return;
    }
    // A saved smaller model moves to the larger one (see
    // migrateSmallerModelToLarger): the model id below is the
    // effective one for every check that follows, not the stale
    // settings value — the save lands asynchronously.
    const modelId = migrateSmallerModelToLarger();
    if (!modelId) {
      dictationStartPendingRef.current = true;
      setTranscriptionModelChoiceNotice(null);
      setTranscriptionModelChoiceOpen(true);
      return;
    }
    if (
      !hasDownloadedTranscriptionModel(modelId) &&
      transcriptionModelConfirmedRef.current !== modelId
    ) {
      // The choice was saved — on an earlier run, or in Settings —
      // but its files never downloaded, so dictating now would record
      // words nothing can transcribe. Ask again instead of trusting
      // the choice: this is the first dictation that actually runs
      // for a user whose earlier choice never produced a model. A
      // choice (re)confirmed in this session is trusted instead: the
      // blocked-microphone retry and a session ended by closing the
      // note must not ask again.
      dictationStartPendingRef.current = true;
      setTranscriptionModelChoiceNotice(
        'You chose a transcription model before, but it has not downloaded yet. Choose a model again.',
      );
      setTranscriptionModelChoiceOpen(true);
      return;
    }
    void chooseMicrophoneForDictation(modelId);
  };

  const chooseTranscriptionModel = async (optionId: TranscriptionModelOption['id']) => {
    setTranscriptionModelChoiceOpen(false);
    setTranscriptionModelChoiceNotice(null);
    const saved = await persistSettings((prev) => ({ ...prev, transcriptionModel: optionId }));
    if (!saved) return;
    // Confirmed in this session: later dictations trust the choice
    // without asking again, even though its files have not downloaded
    // yet (see transcriptionModelConfirmedRef).
    transcriptionModelConfirmedRef.current = optionId;
    if (dictationStartPendingRef.current) {
      dictationStartPendingRef.current = false;
      if (currentNote && mode === 'edit') void chooseMicrophoneForDictation(optionId);
    }
    const pendingAudio = transcribePendingRef.current;
    if (pendingAudio) {
      transcribePendingRef.current = null;
      void transcribeAudio(pendingAudio);
    }
  };

  /**
   * Retry transcribing the recording a failure dialog kept, without
   * speaking again. The microphone is not touched: the words are
   * already recorded, so this only re-runs the download and the
   * transcription, into the note they were dictated into.
   */
  const retryDictationTranscription = () => {
    const failed = dictationFailedRecordingRef.current;
    dictationFailedRecordingRef.current = null;
    setDictationTranscribeFailed(null);
    if (!failed) return;
    void transcribeRecording(failed.recording, failed.modelId, failed.noteId);
  };

  /** Drop a recording whose transcription failed and close its dialog. */
  const discardDictationTranscription = () => {
    dictationFailedRecordingRef.current = null;
    setDictationTranscribeFailed(null);
    announceStatus('Recording discarded.');
  };

  const saveAudioNote = async (recording: FinishedRecording, notebookPath: string) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.saveAudioRecording) {
      setStatusMessage('Saving audio notes is unavailable in this build.');
      return;
    }
    try {
      const savedPath = await saveRecording(bridge, notebookPath, recording);
      await refreshVault();
      setAttachment({ path: savedPath, text: '', kind: recording.extension });
      setSelectedTab('attachment');
      setStatusMessage('Audio note saved.');
    } catch {
      setStatusMessage('Could not save the audio note.');
    }
  };

  const toggleRecordAudioNote = () => {
    if (audioNoteRecording) {
      audioNoteRecorderRef.current?.stop();
      setAudioNoteRecording(false);
      setStatusMessage('Stopping the recording.');
      return;
    }
    if (!vault) {
      setStatusMessage('Open a library before recording an audio note.');
      return;
    }
    const notebookPath = selectedNotebookPath ?? '';
    const recorder = createRealRecorder(
      (recording) => {
        void saveAudioNote(recording, notebookPath);
      },
      (message) => {
        setAudioNoteRecording(false);
        setStatusMessage(`Recording stopped: ${message}`);
      },
      // Audio notes use the microphone chosen for dictation, when
      // one is chosen; no picker here, the choice is made in
      // dictation or in Settings.
      settings.microphoneDeviceId,
    );
    audioNoteRecorderRef.current = recorder;
    void recorder.start().then(() => {
      if (recorder.status === 'recording') {
        setAudioNoteRecording(true);
        setStatusMessage('Recording audio note. Use the Record audio note command again to stop.');
      }
    });
  };

  /** Path of the transcript note for an audio file, or null when none exists yet. */
  const transcriptForAudio = (audioPath: string): string | null => {
    const candidate = transcriptPathForAudio(audioPath);
    return flattenEntries(vault?.entries ?? []).some((entry) => entry.path === candidate) ? candidate : null;
  };

  const transcribeAudio = async (audioPath: string) => {
    const bridge = window.a11yNotebook?.vault;
    if (!bridge?.readAudioData || !bridge.createNote || !bridge.saveNote) {
      setStatusMessage('Transcription is unavailable in this build.');
      return;
    }
    const modelId = settings.transcriptionModel;
    if (!modelId) {
      transcribePendingRef.current = audioPath;
      setTranscriptionModelChoiceNotice(null);
      setTranscriptionModelChoiceOpen(true);
      return;
    }
    if (
      !hasDownloadedTranscriptionModel(modelId) &&
      transcriptionModelConfirmedRef.current !== modelId
    ) {
      // Same saved-choice-without-a-model as dictation: ask again
      // instead of transcribing with a model that is not there. A
      // choice (re)confirmed in this session is trusted instead.
      transcribePendingRef.current = audioPath;
      setTranscriptionModelChoiceNotice(
        'You chose a transcription model before, but it has not downloaded yet. Choose a model again.',
      );
      setTranscriptionModelChoiceOpen(true);
      return;
    }
    setTranscribingAudio(true);
    setStatusMessage('Transcribing this audio file. This runs on your machine.');
    try {
      const { data } = await bridge.readAudioData(audioPath);
      const transcriber = dictationTranscriberRef.current ?? new LocalTranscriber();
      dictationTranscriberRef.current = transcriber;
      const bytes = new Uint8Array(data);
      const blob = new Blob([bytes.buffer], { type: audioMimeType(audioPath) || 'audio/webm' });
      try {
        downloadProgressAnnouncedRef.current = 0;
        await transcriber.ensureModel(modelId, announceDownloadProgress);
      } catch {
        // The audio file is still there, so the way back is simply to
        // transcribe it again; name the download failure instead of
        // the generic line. The in-session confirmation is revoked
        // too, so the next dictation asks again with the notice
        // instead of trusting a model that is not there.
        transcriptionModelConfirmedRef.current = null;
        setStatusMessage(
          'The transcription model could not be downloaded. Check that this computer is online, then try transcribing again.',
        );
        return;
      }
      markTranscriptionModelDownloaded(modelId);
      const text = await transcriber.transcribe(blob, modelId);
      if (!text) {
        setStatusMessage('Nothing was transcribed from this audio file.');
        return;
      }
      const transcriptPath = transcriptPathForAudio(audioPath);
      const content = transcriptNoteContent(audioPath.split('/').at(-1) ?? audioPath, text);
      if (transcriptForAudio(audioPath)) {
        await bridge.saveNote(transcriptPath, content);
      } else {
        await bridge.createNote(transcriptPath, content);
      }
      await refreshVault();
      setStatusMessage(`Transcript saved as ${transcriptPath.split('/').at(-1)}.`);
    } catch {
      setStatusMessage('Could not transcribe this audio file.');
    } finally {
      setTranscribingAudio(false);
    }
  };

  /**
   * Open the tags-and-metadata editor for one library file. Markdown
   * and text notes edit their YAML front matter (in place when the
   * note is open, saved on apply when it is not); every other file
   * type — captured web pages, HTML notes, PDFs, spreadsheets,
   * images, links — edits its sidecar record instead. A protected
   * note that is not open cannot be read here, so it asks to be
   * opened first.
   */
  const openFileMetadataEditor = async (targetPath: string): Promise<void> => {
    const bridge = window.a11yNotebook?.vault;
    const entry = findEntry(vault?.entries ?? [], targetPath);
    if (!entry || !bridge) {
      setStatusMessage('Select a file before editing its tags and metadata.');
      return;
    }
    if (entry.kind === 'note' && /\.(?:md|txt)$/i.test(targetPath)) {
      const open = openNotes.find((note) => note.id === targetPath);
      let content: string;
      if (open) {
        content = open.content;
      } else if (entry.protected) {
        setStatusMessage('Open the note first to edit its metadata.');
        return;
      } else {
        try {
          content = await bridge.readNote(targetPath);
        } catch {
          setStatusMessage('Open the note first to edit its metadata.');
          return;
        }
      }
      // The note's removed body hashtags live in the record beside
      // it, like a captured page's author tags: hiding them never
      // edits the note text.
      let record: FileMetadataRecord;
      try {
        record = (await bridge.getFileMetadata?.(targetPath)) ?? { tags: [], fields: {}, removedTags: [] };
      } catch {
        setStatusMessage('Could not load this note’s tags and metadata.');
        return;
      }
      setMetadataTarget({ path: targetPath, title: entry.name, content, noteId: open?.id, record });
      setFileMetadataTarget(null);
      setActiveDialog('note-metadata');
      return;
    }
    try {
      const record = (await bridge.getFileMetadata?.(targetPath)) ?? { tags: [], fields: {}, removedTags: [] };
      const fileTags = (await bridge.getFileTags?.(targetPath)) ?? [];
      setFileMetadataTarget({ path: targetPath, name: entry.name, record, fileTags });
      setMetadataTarget(null);
      setActiveDialog('file-metadata');
    } catch {
      setStatusMessage('Could not load this file’s tags and metadata.');
    }
  };

  const handleCommand = (commandId: CommandId) => {
    if (switchingRef.current || securityLockedRef.current) return;
    announceStatus.cancel();
    // A queued post-focus announcement belongs to the command that
    // queued it: a superseding command must not fire a stale one. The
    // view-heading focus request goes with it: a superseding
    // command must not yank focus into another view's heading after the
    // user has moved on.
    pendingAnnouncementRef.current = null;
    pendingViewHeadingFocusRef.current = null;
    setPendingViewGridFocus(null);
    lateGridLandingRef.current = null;
    // While the citation dialog is open, its own view commands still work:
    // they switch the dialog between the generator and the bibliography.
    // Its switch-to-edit action also works: it flips the mode from inside
    // the dialog. Keyboard and menu paths still cannot reach the mode
    // toggle while a dialog is open (their own guards stand), so only the
    // dialog's own action passes here.
    const switchingCitationView =
      citationDialog &&
      (commandId === 'open-citation-generator' || commandId === 'open-bibliography');
    const switchingToEditFromCitation = citationDialog && commandId === 'toggle-read-only-mode';
    if (
      !switchingCitationView &&
      !switchingToEditFromCitation &&
      ((activeDialog && activeDialog !== 'palette') ||
        itemDialog ||
        organizeOpen ||
        taskDialogOpen ||
        quickTaskStep ||
        linkDialog ||
        spellingOpen ||
        thesaurusRequest ||
        citationDialog ||
        externalFile ||
        notePasswordDialog ||
        activeConflict ||
        exportRequest)
    )
      return;
    // Running any command from the palette dismisses the palette first,
    // so the command's own dialog or view can take focus: while the
    // palette's modal is mounted, its focus trap pulls focus back inside
    // it instead of into what the command opened. This is the one
    // palette close for every command — the branches below return early,
    // so a close placed any lower misses some of them (Create reminder
    // was the reported case). The palette-opening command itself is
    // exempt: it re-opens the palette below.
    if (commandId !== 'command-search' && activeDialog === 'palette') setActiveDialog(null);
    if (commandId === 'open-citation-generator' || commandId === 'open-bibliography') {
      if (!currentNote || !citationNotebookPath) {
        setStatusMessage('Open a note in a notebook first.');
        return;
      }
      if (commandId === 'open-citation-generator' && mode !== 'edit' && !citationDialog) {
        setStatusMessage('Open a note in a notebook in edit mode first.');
        return;
      }
      setCitationDialog(commandId === 'open-citation-generator' ? 'generator' : 'bibliography');
      return;
    }
    if (commandId === 'new-contextual') {
      if (activeDialog === 'palette') setActiveDialog(null);
      createContextual();
      return;
    }
    if (commandId === 'new-note') {
      if (activeDialog === 'palette') setActiveDialog(null);
      if (selectedTab === 'reminders') {
        openCreateReminder();
        return;
      }
      void createNote();
      return;
    }
    if (commandId === 'create-reminder') {
      // From a context menu this is the note or file the menu was opened
      // on; from anywhere else there is no path to pre-select.
      openCreateReminder(contextMenu?.path);
      return;
    }
    if (commandId === 'new-task') {
      openNewTaskDialog(contextMenu?.path);
      return;
    }
    if (commandId === 'new-asset') {
      if (!vault || assetDirty || assetBusy) {
        setStatusMessage('Open a library and save cognitive asset changes before creating another tool.');
        return;
      }
      setActiveDialog(null);
      setAssetTabOpen(true);
      setSelectedTab('assets');
      setAssetCreationVersion((version) => version + 1);
      return;
    }
    if (commandId === 'capture-webpage') {
      if (vault && !openNotes.some((note) => note.content !== note.saved)) setActiveDialog('web-capture');
      else setStatusMessage('Save open notes and open a library before capturing a webpage.');
      return;
    }
    if (commandId === 'reveal-selected') {
      if (treeSelection) void window.a11yNotebook?.vault.reveal(treeSelection);
      else setStatusMessage('Select an item before revealing it.');
      return;
    }
    if (commandId === 'library-cut' || commandId === 'library-copy') {
      const entry = findEntry(vault?.entries ?? [], treeSelection);
      if (!entry) {
        setStatusMessage(
          commandId === 'library-cut' ? 'Select an item before cutting it.' : 'Select an item before copying it.',
        );
        return;
      }
      if (commandId === 'library-cut') cutLibraryEntry(entry);
      else copyLibraryEntry(entry);
      return;
    }
    if (commandId === 'library-paste') {
      pasteLibraryEntry();
      return;
    }
    if (commandId === 'encrypt-current-note') {
      if (currentNote && securityEnabled && encryptedNotePath !== currentNote.path) {
        setNotePasswordDialog({
          action: 'encrypt',
          entry: {
            name: currentNote.title,
            path: currentNote.path,
            kind: 'note',
            provenance: 'created',
          },
        });
      }
      return;
    }
    if (commandId === 'convert-current-note') {
      if (currentNote && mode === 'edit' && currentNote.path !== encryptedNotePath) void convertActiveNoteFormat();
      return;
    }
    if (commandId === 'convert-note-to-outline') {
      if (currentNote && currentNote.path !== encryptedNotePath) void convertActiveNoteToOutline();
      return;
    }
    if (commandId === 'insert-attachment') {
      // Reading mode attaches too: the dialog appends the reference to
      // the end of the note. A captured web page is a file, not an
      // editable note, and a protected or edit-locked note cannot take
      // the write, so those stay out.
      if (!currentNote || currentNoteEditLocked || currentNoteProtected || currentNoteIsWebpage) {
        setStatusMessage(
          currentNoteIsWebpage
            ? 'Attachments cannot be added to a captured web page.'
            : 'Open a note first.',
        );
        return;
      }
      setActiveDialog('attachment-insert');
      return;
    }
    if (commandId === 'import-file') {
      // In the Notes and Files view the notebook was already chosen to enter the
      // view, so import into it instead of demanding a fresh tree selection.
      const selectedEntry = findEntry(vault?.entries ?? [], treeSelection);
      const targetNotebook =
        selectedEntry?.kind === 'notebook'
          ? selectedEntry.path
          : selectedTab === 'notes-files'
            ? selectedNotebookPath
            : undefined;
      if (targetNotebook && window.a11yNotebook)
        void window.a11yNotebook.vault
          .importFile(targetNotebook)
          .then(async (updated) => {
            if (!updated) return;
            if ('pointer' in updated) {
              // A Google link-pointer file: offer "Add as link" with the
              // URL read from the file, alongside the guidance for the
              // download-and-import path shown in the dialog.
              setLinkDialog({
                mode: 'add',
                notebookPath: targetNotebook,
                initialUrl: updated.pointer.url,
                guidance: updated.pointer.guidance,
              });
              return;
            }
            if ('pointerFailed' in updated) {
              // The link-pointer file could not be read, so its URL is
              // unknown: still offer "Add as link" with an empty address
              // for the user to paste, alongside the guidance and the
              // specific reason the file could not be read.
              const failed = updated.pointerFailed;
              const code = failed.code ? ` (${failed.code})` : '';
              setLinkDialog({
                mode: 'add',
                notebookPath: targetNotebook,
                initialUrl: '',
                guidance: `${failed.guidance} ${failed.reason}${code} You can still add it as a link: paste the document's web address below.`,
              });
              return;
            }
            const completed = await completePendingImport(updated);
            if (!completed) return;
            setVault(completed.vault);
            const created = findEntry(completed.vault.entries, completed.path);
            // Imported items never open automatically: the user opens
            // them when ready (Tristen, 1.9.17 retest).
            if (created && isAliusPath(created.path)) {
              setStatusMessage(
                `Imported ${created.name.replace(/\.alius$/i, '')} as an Alius. The original file was kept.`,
              );
            } else if (created) {
              setStatusMessage(`Imported ${created.name}. The original file was kept.`);
            }
          })
          .catch((failure) => {
            // Surface the .gdoc and export-guidance messages, not a
            // generic message: the main process throws them for
            // Google Docs link files and for formats the app cannot
            // read, and a generic message hides them. Other import
            // failures keep the generic lead-in but append the real
            // underlying reason (for example the spreadsheet or ZIP
            // error), so a failure is diagnosable. Strip the Electron
            // IPC wrapper first, as in the updater's error cleaning.
            const raw = failure instanceof Error ? failure.message : '';
            const cleaned = raw.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '');
            const isGuidance =
              cleaned.includes('.gdoc') ||
              cleaned.includes('cannot be read by this app') ||
              cleaned.includes('only a link to an online');
            setStatusMessage(
              isGuidance
                ? cleaned
                : cleaned
                  ? `Could not import the selected file. ${cleaned}`
                  : 'Could not import the selected file.',
            );
          });
      else setStatusMessage('Select a notebook before importing a file.');
      return;
    }
    if (commandId === 'open-selected-external') {
      if (isCommandDisabled(commandId) || !treeSelection) {
        setStatusMessage('Select a file before opening it externally.');
        return;
      }
      void window
        .a11yNotebook!.vault.openExternal(treeSelection)
        .catch(() => setStatusMessage('Could not open the selected file externally.'));
      return;
    }
    if (commandId === 'show-settings') {
      setActiveDialog('settings');
      return;
    }
    if (commandId === 'check-spelling-grammar') {
      if (!currentNote || mode !== 'edit' || currentNoteEditLocked) {
        setStatusMessage('Open a note in edit mode first.');
        return;
      }
      setSpellingOpen(true);
      return;
    }
    if (commandId === 'open-thesaurus') {
      if (!currentNote) {
        setStatusMessage('Open a note first.');
        return;
      }
      setThesaurusRequest(captureThesaurusRequest());
      return;
    }
    if (commandId === 'export-current-note') {
      if (currentNote) void beginExport(currentNote.path);
      else setStatusMessage('Open a note before exporting.');
      return;
    }
    if (commandId === 'show-reminders') {
      setReminderTabOpen(true);
      openViewWithHeadingFocus('reminders', 'Reminders');
      return;
    }
    if (commandId === 'show-calendar') {
      if (activeDialog === 'palette') setActiveDialog(null);
      if (!vault || securityLocked || switchingRef.current) {
        setStatusMessage('Open and unlock a library before using the calendar.');
        return;
      }
      setCalendarTabOpen(true);
      openViewWithHeadingFocus('calendar', 'Calendar');
      return;
    }
    if (commandId === 'show-assets') {
      setAssetTabOpen(true);
      openViewWithHeadingFocus('assets', 'Cognitive Tools');
      return;
    }
    if (commandId === 'show-favorites') {
      if (activeDialog === 'palette') setActiveDialog(null);
      if (!vault || securityLocked || switchingRef.current) {
        setStatusMessage('Open and unlock a library before using Favorites.');
        return;
      }
      openViewWithHeadingFocus('favorites', 'Favorites');
      return;
    }
    if (commandId === 'show-templates') {
      if (activeDialog === 'palette') setActiveDialog(null);
      if (!vault || securityLocked || switchingRef.current) {
        setStatusMessage('Open and unlock a library before using Templates.');
        return;
      }
      openViewWithHeadingFocus('templates', 'Templates');
      return;
    }
    if (commandId === 'add-to-favorites') {
      if (activeDialog === 'palette') setActiveDialog(null);
      void addFavoriteForSelection();
      return;
    }
    if (commandId === 'manage-favorites') {
      if (!vault || securityLocked || switchingRef.current) {
        announceStatus('Open and unlock a library before using Favorites.');
        return;
      }
      setActiveDialog('manage-favorites');
      return;
    }
    if (commandId === 'save-as-template') {
      if (!vault) {
        setStatusMessage('Open a library before saving a note as a template.');
        return;
      }
      if (!currentNote) {
        setStatusMessage('Open a note before saving it as a template.');
        return;
      }
      setActiveDialog('save-as-template');
      return;
    }
    if (commandId === 'new-from-template') {
      if (selectedTab === 'notes-files' && !selectedNotebookPath) {
        setStatusMessage('Select a notebook before creating a note from a template.');
        return;
      }
      setTemplateInitialNotebookPath(undefined);
      openNewNoteFromTemplate();
      return;
    }
    if (commandId === 'annotate-selection') {
      annotationTools.begin();
      return;
    }
    if (commandId === 'annotate-pdf-selection' || commandId === 'annotate-current-semantic-element') {
      if (selectedTab !== 'attachment' || !attachment?.path.toLowerCase().endsWith('.pdf')) {
        setStatusMessage('Open a PDF before adding a PDF note.');
        return;
      }
      const path = attachment.path;
      window.setTimeout(() => window.dispatchEvent(new CustomEvent(commandId, { detail: { path } })), 0);
      return;
    }
    if (commandId.startsWith('format-')) {
      if (mode !== 'edit' || !currentNote) {
        setStatusMessage('Open a note in edit mode before formatting.');
        return;
      }
      const action = commandId.slice('format-'.length) as Parameters<EditorToolsHandle['format']>[0];
      editorToolsRef.current?.format(action);
      return;
    }
    if (commandId === 'insert-link' || commandId === 'insert-table') {
      if (mode !== 'edit') {
        setStatusMessage('Switch to edit mode first.');
        return;
      }
      if (commandId === 'insert-link') {
        // In rich-text mode there is no textarea for the Markdown
        // dialog to edit: the rich-text editor asks in its own dialog
        // instead, as the Mathematics toolbar does.
        if (document.querySelector('.rich-text-editor')) {
          window.dispatchEvent(new CustomEvent('a11y:open-link-dialog'));
        } else {
          editorToolsRef.current?.openLink();
        }
      } else editorToolsRef.current?.openTable();
      return;
    }
    if (commandId === 'insert-math') {
      if (mode !== 'edit' || !currentNote) {
        setStatusMessage('Switch to edit mode first.');
        return;
      }
      if (document.querySelector('.rich-text-editor')) {
        window.dispatchEvent(new CustomEvent('a11y:open-math-toolbar'));
        return;
      }
      // Plain-source editing has no rich-text toolbar: insert an empty math
      // template at the cursor (a math code span for Markdown, MathML for
      // HTML) with the caret just inside it, before the closing marker,
      // so the user types only the math itself instead of editing around
      // a prefilled example.
      const textarea = editorRef.current;
      if (!textarea) {
        setStatusMessage('Switch to rich text editing to use the Mathematics toolbar.');
        return;
      }
      const template = /\.html?$/i.test(currentNote.path) ? '<math></math>' : '`math:`';
      const start = textarea.selectionStart ?? currentNote.content.length;
      const end = textarea.selectionEnd ?? start;
      const caret = start + template.length - (template === '`math:`' ? 1 : 7);
      updateNoteContent(
        currentNote.id,
        `${currentNote.content.slice(0, start)}${template}${currentNote.content.slice(end)}`,
      );
      // The controlled textarea re-renders with the new value; place the
      // caret after that render lands, as list continuation does.
      window.setTimeout(() => {
        if (document.contains(textarea)) {
          textarea.focus();
          textarea.setSelectionRange(caret, caret);
        }
      }, 0);
      setStatusMessage('Math template inserted. Type the math inside it.');
      return;
    }
    if (commandId === 'insert-checklist') {
      if (mode !== 'edit' || !currentNote) {
        setStatusMessage('Switch to edit mode first.');
        return;
      }
      if (document.querySelector('.rich-text-editor')) {
        insertTextIntoNote('[ ] \n[ ] \n[ ] ');
        setStatusMessage('Checklist inserted. Type the first item.');
        return;
      }
      // Plain-source editing: insert three empty checklist lines at
      // the caret, starting on their own line, with the caret right
      // after the first `[ ] ` so the first item can be typed at once.
      const textarea = editorRef.current;
      if (!textarea) {
        setStatusMessage('Switch to rich text editing to insert a checklist.');
        return;
      }
      const start = textarea.selectionStart ?? currentNote.content.length;
      const end = textarea.selectionEnd ?? start;
      const before = currentNote.content.slice(0, start);
      const prefix = before && !before.endsWith('\n') ? '\n' : '';
      const insert = `${prefix}[ ] \n[ ] \n[ ] `;
      const caret = start + prefix.length + 4;
      updateNoteContent(currentNote.id, `${before}${insert}${currentNote.content.slice(end)}`, 'edit');
      // The controlled textarea re-renders with the new value; place
      // the caret after that render lands, as list continuation does.
      window.setTimeout(() => {
        if (document.contains(textarea)) {
          textarea.focus();
          textarea.setSelectionRange(caret, caret);
        }
      }, 0);
      setStatusMessage('Checklist inserted. Type the first item.');
      return;
    }
    if (commandId === 'open-vault' || commandId === 'new-library') {
      openLibrary(commandId === 'new-library');
      return;
    }
    if (commandId === 'backup-library') {
      if (!vault || !window.a11yNotebook?.vault.backupLibrary) {
        setStatusMessage('Open a library before backing it up.');
        return;
      }
      void window.a11yNotebook.vault
        .backupLibrary()
        .then((result) => {
          if (result.cancelled) setStatusMessage('Library backup cancelled.');
          else
            setStatusMessage(
              `Library backup complete: ${result.files} files copied to ${result.path}. Open that folder as a library to restore it.`,
            );
        })
        .catch(() => setStatusMessage('Could not back up the library.'));
      return;
    }
    if (commandId === 'new-notebook') {
      if (!vault || !window.a11yNotebook) {
        setStatusMessage('Open a library before creating a notebook.');
        return;
      }
      setItemDialog({ action: 'new-notebook', currentNotebook: selectedNotebookPath });
      return;
    }
    if (commandId === 'edit-note-metadata') {
      const targetPath = currentNote?.path ?? (selectedTab === 'attachment' ? attachment?.path : undefined);
      if (!targetPath) {
        setStatusMessage('Open a file to edit its tags and metadata.');
        return;
      }
      void openFileMetadataEditor(targetPath);
      return;
    }
    if (commandId === 'refresh-links') {
      void refreshVault().then(refreshLinkIndex).then(refreshTaskLinks);
      setStatusMessage('Library and links refreshed.');
      return;
    }
    if (commandId === 'repair-broken-links') {
      setBrokenLinkFilter(null);
      void refreshLinkIndex().then(() => setActiveDialog('broken-links'));
      return;
    }
    if (commandId === 'close-current-tab') {
      // Ctrl+W closes whatever is current: a tab, then the library from the
      // Libraries view, then a selected notebook, then the library from
      // anywhere else. Closing a notebook clears its selection.
      const closableTab = tabs.some(
        (tab) => tab.id === selectedTab && !NAVIGATION_SCREENS.some((screen) => screen.id === tab.id),
      );
      if (closableTab) {
        closeContextTab(selectedTab);
      } else if (selectedTab === 'libraries' && vault) {
        closeLibrary();
      } else if (selectedNotebookPath) {
        const notebookName = findEntry(vault?.entries ?? [], selectedNotebookPath)?.name;
        setSelectedNotebookPath(undefined);
        setTreeSelection(null);
        setStatusMessage(notebookName ? `Closed notebook ${notebookName}.` : 'Notebook closed.');
      } else if (vault) {
        closeLibrary();
      } else {
        setStatusMessage('Nothing to close.');
      }
      return;
    }
    if (commandId === 'toggle-read-only-mode' && !currentNote) {
      setStatusMessage('This view has no note editor. Open a managed Markdown or HTML note to enable editing.');
      return;
    }
    if (commandId === 'enable-reading-mode' && !currentNote) {
      setStatusMessage('Open a note to enable reading mode.');
      return;
    }
    if (commandId === 'find-in-document' && !currentNote && !(selectedTab === 'attachment' && attachment)) {
      setStatusMessage('Open a note or document to search within it.');
      return;
    }
    if (commandId === 'toggle-read-only-mode' && mode === 'read-only' && currentNoteEditLocked) {
      setStatusMessage('Save this note before editing it again.');
      return;
    }
    if (commandId === 'toggle-read-only-mode' && currentNoteIsWebpage) {
      setStatusMessage('A captured webpage is a file, so it always opens read-only.');
      return;
    }
    if (commandId === 'toggle-focus-mode') {
      toggleFocusMode();
      return;
    }
    if (commandId === 'edit-undo' || commandId === 'edit-redo') {
      stepEditHistory(commandId === 'edit-undo' ? 'undo' : 'redo');
      return;
    }
    if (commandId === 'context-reveal') {
      // Context commands need a target, so a shortcut assignment cannot
      // carry one: reveal the selected tree item, or the open note.
      const target = treeSelection ?? currentNote?.path;
      if (target) {
        void window.a11yNotebook?.vault
          .reveal(target)
          ?.catch(() => setStatusMessage('Could not open the selected item.'));
      } else {
        setStatusMessage('Select an item or open a note before revealing it.');
      }
      return;
    }
    if (commandId === 'organize-library') {
      if (!vault) {
        setStatusMessage('Open a library before organizing it.');
        return;
      }
      setOrganizeOpen(true);
      return;
    }
    if (commandId === 'quick-task') {
      if (activeDialog === 'palette') setActiveDialog(null);
      if (!vault) {
        setQuickTaskStep('library');
      } else {
        // The task dialog opens at once, with the text box focused first;
        // when no notebook is open it carries the notebook chooser after
        // the text box, in the same flow, instead of asking first.
        setQuickTaskStep('task');
      }
      return;
    }
    if (commandId === 'add-link') {
      if (activeDialog === 'palette') setActiveDialog(null);
      const notebookPath = linkTargetNotebook();
      if (!notebookPath) {
        setStatusMessage('Select a notebook before adding a link.');
        return;
      }
      setLinkDialog({ mode: 'add', notebookPath, initialUrl: '' });
      return;
    }
    if (commandId === 'edit-link') {
      if (activeDialog === 'palette') setActiveDialog(null);
      const entry = findEntry(vault?.entries ?? [], treeSelection);
      if (!entry || entry.kind !== 'link') {
        setStatusMessage('Select a link to edit it.');
        return;
      }
      if (isAliusPath(entry.path)) {
        setStatusMessage('An Alius has no web address to edit.');
        return;
      }
      void openEditLinkDialog(entry);
      return;
    }
    if (commandId === 'dictate') {
      if (activeDialog === 'palette') setActiveDialog(null);
      toggleDictation();
      return;
    }
    if (commandId === 'record-audio-note') {
      if (activeDialog === 'palette') setActiveDialog(null);
      toggleRecordAudioNote();
      return;
    }
    const result = dispatchCommand(commandId, {
      mode,
      rightPaneOpen,
      setMode: (nextMode) => {
        if (nextMode === 'edit' && currentNoteEditLocked) {
          setStatusMessage('Save this note before editing it again.');
          return;
        }
        if (nextMode === 'edit' && currentNoteProtected && currentNote) {
          openProtectedRequest(currentNote.path, 'edit');
          return;
        }
        // Only the mode toggle asks for edit here (reading mode asks for
        // read-only), so a flip to edit is a user request to start
        // editing: focus the editor once it renders.
        if (nextMode === 'edit' && mode === 'read-only') focusEditorOnEditRef.current = true;
        setMode(nextMode);
      },
      setRightPaneOpen,
      setCommandPaletteOpen: (open) => setActiveDialog(open ? 'palette' : null),
      setSelectedTab,
      newContextual: createContextual,
      navigateBack: goBackInHistory,
      navigateForward: goForwardInHistory,
      showContents: () => openViewWithHeadingFocus('contents', 'Contents'),
      showLibraries: () => openGridView('libraries'),
      showNotebooks: () => openGridView('notebooks'),
      showNotesFiles: () => openGridView('notes-files'),
      saveNote: () => void saveActiveNote(),
      nextSpreadsheetSheet: () => spreadsheetSheetRef.current?.nextSheet() ?? false,
      previousSpreadsheetSheet: () => spreadsheetSheetRef.current?.previousSheet() ?? false,
      showTasks: () => {
        setTaskTabOpen(true);
        openGridView('tasks');
      },
      toggleDictationMicrophone,
      toggleBookmark: () => void toggleActiveBookmark(),
      bookmarkHeadingAtCursor: () => void addAnchoredBookmark('heading'),
      bookmarkPositionAtCursor: () => void addAnchoredBookmark('position'),
      jumpToNextBookmark: () => void jumpToNextBookmark(),
      focusTarget: setPendingFocus,
      checkForUpdates,
      showKeyboardShortcuts: () => setActiveDialog('shortcuts'),
      showUserGuide: () => setActiveDialog('user-guide'),
      showAbout: () => setActiveDialog('about'),
      showFeedback: () => setActiveDialog('feedback'),
      showTutorial: () => setTutorialOpen(true),
      showWhatsNew: () => setWhatsNewOpen(true),
      startFind,
      repeatFind,
    });
    if (result) {
      setStatusMessage(result);
    }
  };

  // On macOS, Command is the Ctrl equivalent for every command shortcut,
  // and a physical Ctrl press never triggers one (VoiceOver's modifier).
  const isMac = window.a11yNotebook?.platform === 'darwin';
  const handleGlobalKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || securityLockedRef.current || event.keyCode === 229) return;
    // Open dialogs manage their own keyboard interaction (Tab trapping and Escape).
    // Exception: while the citation dialog is open, its two view shortcuts
    // (Ctrl+Shift+C / Ctrl+Shift+J, or the user's remapped equivalents) still
    // switch views instead of being swallowed.
    const switchingCitationView =
      citationDialog &&
      (['open-bibliography', 'open-citation-generator'] as const).some((id) => {
        const command = COMMANDS.find((item) => item.id === id);
        return (
          command &&
          effectiveCommandShortcuts(command, settings.shortcuts, settings.shortcutAliases, isMac).some((shortcut) =>
            matchesShortcut(event, shortcut, isMac),
          )
        );
      });
    if (
      !switchingCitationView &&
      (activeDialog ||
        itemDialog ||
        activeConflict ||
        document.querySelector('[role="dialog"], [role="alertdialog"]'))
    ) {
      return;
    }
    if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      event.preventDefault();
      if (document.activeElement instanceof HTMLElement) {
        const selection = document.getSelection();
        const selectedNode = selection?.anchorNode;
        const selectedElement = selectedNode instanceof HTMLElement ? selectedNode : selectedNode?.parentElement;
        const pdfContext = selectedElement?.closest<HTMLElement>('[data-context="pdf-selection"]');
        openContextMenu(
          document.activeElement === document.body && selection && !selection.isCollapsed && pdfContext
            ? pdfContext
            : document.activeElement,
        );
      }
      return;
    }
    if (event.key === 'F6' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      const current = regionContaining(document.activeElement);
      const next = current
        ? cycleFocusRegions(current, event.shiftKey ? 'backward' : 'forward', availableRegions)
        : availableRegions.includes(activeRegion)
          ? activeRegion
          : availableRegions[0];
      focusNow(next);
      return;
    }
    if (event.key === 'Delete' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
      // Shift+Delete is permanent delete, mirroring the operating system
      // convention. It never runs inside a text field, where Shift+Delete
      // cuts text, and the dialog guard above keeps it out of dialogs.
      // The confirmation dialog still appears, with Delete as the first
      // (default) button and Escape cancelling.
      const inTextField =
        event.target instanceof Element &&
        event.target.closest(
          'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [contenteditable="true"], [role="textbox"]',
        );
      if (inTextField || !treeSelection) return;
      event.preventDefault();
      void deleteEntryPermanently(treeSelection);
      return;
    }
    if (event.key === 'Tab' && event.ctrlKey) {
      event.preventDefault();
      if (!cycleTabs.length) {
        setStatusMessage('No open tabs to cycle to.');
        return;
      }
      const currentIndex = cycleTabs.findIndex((tab) => tab.id === selectedTab);
      const nextIndex =
        currentIndex < 0
          ? event.shiftKey
            ? cycleTabs.length - 1
            : 0
          : (currentIndex + (event.shiftKey ? -1 : 1) + cycleTabs.length) % cycleTabs.length;
      setSelectedTab(cycleTabs[nextIndex].id);
      // Switching tabs leaves focus where it was, so the landed-on
      // note or file would otherwise pass silently: announce its title.
      setStatusMessage(cycleTabs[nextIndex].label);
      return;
    }
    if (event.defaultPrevented || event.isComposing) return;
    // Favorite shortcuts (Alt+0..Alt+9) are not registry commands —
    // CommandId is a fixed union over the static COMMANDS list — so
    // they need a dedicated check before the command dispatch. The
    // dialog guard above already keeps them out of dialogs, and the
    // text-field guard keeps them out of editing: on macOS,
    // Option+digit types a character in a text field, and that typed
    // character must win. A screen reader must pass plain Alt+digit
    // through to the page for the shortcut to reach here at all; only
    // a retest can prove NVDA and JAWS do.
    if (
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      /^[0-9]$/.test(event.key) &&
      vault &&
      !securityLockedRef.current
    ) {
      const editing =
        event.target instanceof Element &&
        event.target.closest(
          'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [contenteditable="true"], [role="textbox"]',
        );
      if (!editing) {
        const favorite = favorites.find((item) => item.shortcut === `Alt+${event.key}`);
        if (favorite) {
          event.preventDefault();
          void openFavorite(favorite).then((message) => {
            if (message) announceStatus(message);
          });
          return;
        }
      }
    }
    const command = COMMANDS.find((item) =>
      effectiveCommandShortcuts(item, settings.shortcuts, settings.shortcutAliases, isMac).some((shortcut) =>
        matchesShortcut(event, shortcut, isMac),
      ),
    );
    if (command) {
      const editing =
        event.target instanceof Element &&
        event.target.closest(
          'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [contenteditable="true"], [role="textbox"]',
        );
      if (
        editing &&
        [
          'new-contextual',
          'show-contents',
          'show-libraries',
          'show-notebooks',
          'show-notes-files',
          'show-tasks',
          'show-assets',
          'show-calendar',
          'show-reminders',
          'show-favorites',
          'show-templates',
        ].includes(command.id)
      )
        return;

      event.preventDefault();
      handleCommand(command.id);
      return;
    }

    // Ctrl+V with an empty entry clipboard pastes from the system
    // clipboard (a file copied in Explorer or Finder). The grids own
    // the key while an item is cut or copied — they preventDefault it
    // above the window, so this never runs then — and with no entry
    // clipboard they let it through. The native paste event the panel
    // handler relies on does not arrive for a real keypress from grid
    // focus (1.9.34 retest), so read the clipboard in the main process
    // here instead of waiting for it. Editors keep their own paste:
    // the target guard below leaves text fields alone, dialogs manage
    // their own keys (guarded at the top of this handler), and the
    // spreadsheet grid owns its in-sheet paste.
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'v' &&
      !entryClipboardRef.current
    ) {
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [contenteditable="true"], [role="textbox"]',
        )
      )
        return;
      if (target?.closest('table[role="grid"]')) return;
      event.preventDefault();
      void handleSystemClipboardPaste();
    }
  };

  // Always call the latest handler without re-registering the listener on every render.
  const keyDownHandlerRef = useRef(handleGlobalKeyDown);
  keyDownHandlerRef.current = handleGlobalKeyDown;
  const contextMenuHandlerRef = useRef(openContextMenu);
  contextMenuHandlerRef.current = openContextMenu;
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyDownHandlerRef.current(event);
    const contextListener = (event: MouseEvent) => {
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const target =
        event.target instanceof HTMLElement
          ? event.target
          : event.target instanceof Node
            ? event.target.parentElement
            : null;
      if (!target) return;
      event.preventDefault();
      // A contextmenu event aimed at the open menu itself must not replace
      // it. The keydown handler already opened the menu and focus moved to
      // its first item, so a trailing contextmenu event — the one Windows
      // delivers for the Applications key after the keydown, where
      // Shift+F10 delivers none — targets that focused menu item. The item
      // carries no data-context, so re-opening here derived the 'general'
      // context and swapped the item menu ("Actions for …") for the
      // Application menu. The open menu stays, whichever key opened it.
      if (target.closest('[role="menu"]')) return;
      contextMenuHandlerRef.current(target, { x: event.clientX, y: event.clientY });
    };
    window.addEventListener('keydown', listener);
    window.addEventListener('contextmenu', contextListener);
    return () => {
      window.removeEventListener('keydown', listener);
      window.removeEventListener('contextmenu', contextListener);
    };
  }, []);

  // Spoken confirmations for text cut/copy/paste in note editors: the
  // native clipboard events are the only seam that covers the keyboard,
  // the context menu, and the native Edit menu at once (see
  // text-clipboard-announcer.ts). Library grids and the spreadsheet
  // announce through their own handlers.
  useEffect(() => registerTextClipboardAnnouncements(announceStatus), [announceStatus]);

  // Commands chosen from the native Windows menu.
  const menuCommandHandlerRef = useRef(handleCommand);
  menuCommandHandlerRef.current = handleCommand;
  useEffect(() => {
    const bridge = window.a11yNotebook;
    if (!bridge) {
      return undefined;
    }
    return bridge.onMenuCommand((command) => {
      // Save is exempt from the menu guard (never from the dialog
      // guard): choosing Save from the native File menu while a
      // cell menu is open must save and announce, not vanish in
      // silence — every save outcome is spoken.
      const blocked =
        document.querySelector('[role="dialog"], [role="alertdialog"]') ||
        (command !== 'save-current-note' && document.querySelector('[role="menu"]'));
      if (isMenuCommand(command) && !blocked) {
        menuCommandHandlerRef.current(command);
      }
    });
  }, []);

  // Mirror updater announcements in the status bar. While the update dialog is open
  // it announces them itself, so the status bar is not updated to avoid double speech.
  const activeDialogRef = useRef(activeDialog);
  activeDialogRef.current = activeDialog;
  useEffect(() => {
    if (updater.announcement && activeDialogRef.current !== 'updates') {
      setStatusMessage(updater.announcement);
    }
  }, [updater.announcement, setStatusMessage]);

  const closeDialog = () => setActiveDialog(null);

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowRight':
        nextIndex = (index + 1) % tabs.length;
        break;
      case 'ArrowLeft':
        nextIndex = (index - 1 + tabs.length) % tabs.length;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    setSelectedTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  const today = new Date().toISOString().slice(0, 10);
  const priorityOptions = resolvePriorityOptions(settings);
  const taskNotebooks = [...new Set(tasks.map(notebookForTask))];
  const visibleTasks = tasks
    .filter((task) => taskStatusFilter === 'all' || (taskStatusFilter === 'done') === task.complete)
    .filter((task) => taskNotebookFilter === 'all' || notebookForTask(task) === taskNotebookFilter)
    .filter(
      (task) =>
        taskPriorityFilter === 'all' ||
        (task.priority ?? 'medium').toLowerCase() === taskPriorityFilter.toLowerCase(),
    )
    .filter((task) => {
      if (taskDueFilter === 'any') return true;
      if (taskDueFilter === 'today') return task.dueDate === today;
      if (taskDueFilter === 'overdue') return !task.complete && Boolean(task.dueDate && task.dueDate < today);
      return !task.complete && Boolean(task.dueDate && task.dueDate > today);
    })
    .sort((left, right) => {
      if (taskSort === 'priority') {
        // Options are stored highest first; sorting uses lowest first, unknown values last.
        const order = [...priorityOptions].reverse().map((option) => option.toLowerCase());
        const rank = (priority: string | undefined) => {
          const index = order.indexOf((priority ?? 'medium').toLowerCase());
          return index < 0 ? order.length : index;
        };
        return (rank(left.priority) - rank(right.priority)) * (priorityAscending ? 1 : -1);
      }
      const leftDate = left.dueDate ?? '9999-12-31';
      const rightDate = right.dueDate ?? '9999-12-31';
      return leftDate.localeCompare(rightDate) * (dueAscending ? 1 : -1);
    });
  const openDetailsEntry = (entry: VaultEntry) => {
    if (entry.kind === 'notebook') {
      selectEntry(entry);
      setSelectedTab('notes-files');
      announceStatus(`Notes and Files in ${entry.name}`);
      return;
    }
    void openEntry(entry).catch(() => setStatusMessage('Could not open the selected file.'));
  };
  const isCommandDisabled = (id: CommandId): boolean => {
    if (securityLocked || switchingVault) return true;
    if (id === 'import-file')
      return (
        !window.a11yNotebook ||
        !vault ||
        (findEntry(vault.entries, treeSelection)?.kind !== 'notebook' &&
          !(selectedTab === 'notes-files' && !!selectedNotebookPath))
      );
    if (id === 'add-link')
      return (
        !window.a11yNotebook ||
        !vault ||
        (findEntry(vault.entries, treeSelection)?.kind !== 'notebook' &&
          !(selectedTab === 'notes-files' && !!selectedNotebookPath))
      );
    if (id === 'edit-link') {
      const entry = findEntry(vault?.entries ?? [], treeSelection);
      return !entry || entry.kind !== 'link';
    }
    if (id === 'open-selected-external') {
      const entry = findEntry(vault?.entries ?? [], treeSelection);
      return !window.a11yNotebook || !entry || entry.kind === 'notebook';
    }
    if (id === 'toggle-read-only-mode') return !currentNote || currentNoteEditLocked || currentNoteIsWebpage;
    if (id === 'organize-library') return !vault;
    if (id === 'library-cut' || id === 'library-copy')
      return !window.a11yNotebook || !vault || !treeSelection;
    if (id === 'library-paste') return !window.a11yNotebook || !vault || !entryClipboard;
    if (id === 'enable-reading-mode') return !currentNote;
    if (id === 'find-in-document')
      return !currentNote && !(selectedTab === 'attachment' && attachment);
    if (id === 'edit-undo') {
      return undoTimelineRef.current.undo.length === 0;
    }
    if (id === 'edit-redo') {
      return undoTimelineRef.current.redo.length === 0;
    }
    if (id === 'toggle-bookmark' || id === 'export-current-note') return !currentNote;
    // Bookmarking at the cursor works from the reading position as
    // well as the edit caret, so these are available in either mode.
    // A PDF has no note, but its reader takes the same commands; the
    // jump-to-next command takes them too.
    if (
      id === 'bookmark-heading-at-cursor' ||
      id === 'bookmark-position-at-cursor' ||
      id === 'bookmark-jump-next'
    )
      return !currentNote && !(selectedTab === 'attachment' && attachment && /\.pdf$/i.test(attachment.path));
    if (id === 'toggle-focus-mode') return !currentNote;
    if (id === 'edit-note-metadata')
      return !currentNote && !(selectedTab === 'attachment' && attachment);
    if (id === 'save-current-note') {
      // With an asset open the command saves it from whichever view
      // is showing (see saveActiveNote), so it is enabled while the
      // asset has unsaved changes. Ctrl+S still reaches the
      // workspace when it is clean (the keyboard path does not check
      // this), which is how the already-saved announcement is heard.
      if (!currentNote && (selectedTab === 'assets' || currentAssetRef.current || assetDirty || assetBusy))
        return !assetDirty;
      return !currentNote || (currentNote.content === currentNote.saved && !currentNoteEditLocked);
    }
    if (id === 'close-current-tab')
      return (
        !tabs.some(
          (tab) => tab.id === selectedTab && !NAVIGATION_SCREENS.some((screen) => screen.id === tab.id),
        ) &&
        !vault &&
        !selectedNotebookPath
      );
    if (id === 'toggle-right-pane') return false;
    if (id === 'capture-webpage')
      return !vault || openNotes.some((note) => note.content !== note.saved) || !!activeConflict;
    if (id === 'reveal-selected') return !treeSelection;
    if (id === 'encrypt-current-note')
      return (
        !currentNote ||
        !securityEnabled ||
        encryptedNotePath === currentNote.path ||
        mode !== 'read-only' ||
        currentNote.content !== currentNote.saved
      );
    if (id === 'convert-current-note') return !currentNote || mode !== 'edit' || currentNote.path === encryptedNotePath;
    if (id === 'convert-note-to-outline')
      return (
        !currentNote ||
        currentNote.path === encryptedNotePath ||
        !/\.md$/i.test(currentNote.path) ||
        /\.(?:outline|cards|grid)\.md$/i.test(currentNote.path)
      );
    if (
      id.startsWith('format-') ||
      id === 'insert-link' ||
      id === 'insert-table' ||
      id === 'insert-math'
    )
      return !currentNote || mode !== 'edit' || currentNoteEditLocked;
    // Insert Attachment works in reading mode too (the reference is
    // appended to the end of the note), but not into a captured web
    // page, a protected note, or an edit-locked note.
    if (id === 'insert-attachment')
      return !currentNote || currentNoteEditLocked || currentNoteProtected || currentNoteIsWebpage;
    if (id === 'check-spelling-grammar') return !currentNote || mode !== 'edit' || currentNoteEditLocked;
    if (id === 'open-thesaurus') return !currentNote;
    if (id === 'open-citation-generator')
      return !currentNote || mode !== 'edit' || currentNoteEditLocked || !citationNotebookPath;
    if (id === 'open-bibliography') return !currentNote || !citationNotebookPath;
    if (id === 'new-contextual') return isCommandDisabled(contextualNewCommand);
    if (id === 'create-reminder') return !vault || securityLocked;
    if (['context-open-with', 'context-open-with-default'].includes(id)) return true;
    if (id === 'new-asset') return !vault || assetDirty || assetBusy;
    if (id === 'new-note' || id === 'new-from-template')
      return !vault || assetDirty || assetBusy || (selectedTab === 'notes-files' && !selectedNotebookPath);
    if (
      [
        'new-note',
        'new-notebook',
        'new-from-template',
        'new-task',
        'show-tasks',
        'show-assets',
        'show-notebooks',
        'show-notes-files',
        'backup-library',
        'repair-broken-links',
      ].includes(id)
    )
      return !vault;
    if (id === 'new-library' || id === 'open-vault')
      return assetDirty || assetBusy || !!activeConflict || openNotes.some((note) => note.content !== note.saved);
    return false;
  };
  const downloadPercent = updater.status.state === 'download-progress' ? updater.status.percent : null;
  // Library views show the managed copy, not the original it came from,
  // unless the user turns "Show original files" on. Internal logic keeps
  // using the full vault; only these display lists are filtered.
  const displayEntries = filterHiddenOriginals(vault?.entries ?? [], settings.showOriginalFiles ?? false);
  const hiddenPaths = supersededPaths(vault?.entries ?? []);
  const displaySearchResults = settings.showOriginalFiles
    ? searchResults
    : searchResults.filter((result) => !hiddenPaths.has(result.path));
  const contextEntry = contextMenu?.path ? findEntry(vault?.entries ?? [], contextMenu.path) : undefined;
  const propertiesEntry = propertiesPath ? findEntryInTree(vault?.entries ?? [], propertiesPath) : undefined;
  const baseContextCommands = contextMenu
    ? getContextMenuCommands(contextMenu.context, Boolean(contextMenu.selection))
        .filter((command, index, commands) => commands.findIndex((item) => item.id === command.id) === index)
        .filter(
          (command) =>
            command.id !== 'import-file' ||
              !contextEntry ||
              isInternallySupportedPath(contextEntry.path),
        )
        .filter(
          (command) =>
            // An Alius is a shortcut, not a web link: it has no address
            // to edit.
            command.id !== 'edit-link' || !contextEntry || !isAliusPath(contextEntry.path),
        )
        .map((command) =>
          command.id === 'context-open' && contextMenu.context === 'favorite'
            ? // The Favorites view's short menu reads Open, Remove
              // Favorite, Manage Favorites.
              { ...command, label: 'Open' }
            : command.id === 'context-open' && selectedTab === 'templates'
              ? { ...command, label: 'New note from template' }
            : command.id === 'annotate-pdf-selection'
            ? { ...command, label: 'Add note' }
            : command.id === 'context-pin-tab' && contextMenu.tabId && pinnedTabs.has(contextMenu.tabId)
              ? { ...command, label: 'Unpin tab' }
              : command.id === 'context-protect' && contextEntry?.protected
                ? { ...command, label: 'Unprotect selected item' }
                : command.id === 'context-favorite' &&
                    contextEntry &&
                    favorites.some((favorite) => favorite.path === contextEntry.path)
                  ? { ...command, label: 'Remove from Favorites' }
                  : // The library clipboard commands carry no registry
                  // shortcut (the grid owns the keys), so the menu shows
                  // the short dialog-style labels and the keys instead
                  // of the registry's longer labels.
                  command.id === 'library-cut'
                  ? { ...command, label: 'Cut', shortcut: 'Ctrl+X' }
                  : command.id === 'library-copy'
                    ? { ...command, label: 'Copy', shortcut: 'Ctrl+C' }
                    : command.id === 'library-paste'
                      ? { ...command, label: 'Paste', shortcut: 'Ctrl+V' }
                      : command.id === 'new-task' &&
                          (contextMenu.context === 'tree-note' ||
                            contextMenu.context === 'attachment' ||
                            contextMenu.context === 'link')
                        ? { ...command, label: 'Create task' }
                        : command.id === 'context-delete' &&
                            contextEntry &&
                            isAliusPath(contextEntry.path) &&
                            contextEntry.aliusBroken
                          ? { ...command, label: 'Remove the Alius' }
                          : command,
        )
    : [];
  // Alius records share the link context, but their extra actions live
  // outside the plain-link menu: a broken Alius gets "Locate the file",
  // and any Alius gets "Open With…" for its original. They are injected
  // here, right after "Open selected item", so plain links never see them.
  const contextCommands = (() => {
    if (selectedTab === 'templates' && contextEntry && templateEntries.some((entry) => entry.path === contextEntry.path)) {
      const editTemplate = getCommandById('context-edit-template');
      if (!editTemplate) return baseContextCommands;
      const openIndex = baseContextCommands.findIndex((command) => command.id === 'context-open');
      const at = openIndex >= 0 ? openIndex + 1 : 0;
      return [...baseContextCommands.slice(0, at), editTemplate, ...baseContextCommands.slice(at)];
    }
    if (!contextEntry || !isAliusPath(contextEntry.path)) return baseContextCommands;
    const extra: NonNullable<ReturnType<typeof getCommandById>>[] = [];
    if (contextEntry.aliusBroken) {
      const locate = getCommandById('alius-locate');
      if (locate) extra.push(locate);
    }
    const openWith = getCommandById('context-open-with');
    if (openWith) extra.push(openWith);
    const openWithDefault = getCommandById('context-open-with-default');
    if (openWithDefault) extra.push(openWithDefault);
    if (!extra.length) return baseContextCommands;
    const openIndex = baseContextCommands.findIndex((command) => command.id === 'context-open');
    const at = openIndex >= 0 ? openIndex + 1 : 0;
    return [...baseContextCommands.slice(0, at), ...extra, ...baseContextCommands.slice(at)];
  })();
  const disabledContextCommands = new Set<CommandId>();
  if (
    contextEntry &&
    (!isInternallySupportedPath(contextEntry.path) || !window.a11yNotebook?.vault.importEntry)
  )
    disabledContextCommands.add('import-file');
  if (!window.a11yNotebook?.vault.openWith) {
    disabledContextCommands.add('context-open-with');
    disabledContextCommands.add('context-open-with-default');
  }
  if (contextMenu && !contextMenu.selection)
    contextCommands
      .filter((command) => command.requiresSelection)
      .forEach((command) => disabledContextCommands.add(command.id));
  if (contextMenu?.context === 'tab' && tabs.length <= 1) disabledContextCommands.add('context-close-other-tabs');
  if (contextMenu?.context === 'tab' && !openNotes.some((item) => item.id === contextMenu.tabId))
    disabledContextCommands.add('context-reveal');
  if (contextMenu?.context === 'tree-note' && (!securityEnabled || encryptedNotePath === contextMenu.path))
    disabledContextCommands.add('context-encrypt-note');
  if (!entryClipboard) disabledContextCommands.add('library-paste');
  const contextMenuLabel =
    contextMenu?.context === 'favorite' && contextMenu.path
      ? // The favorite's own name, which may differ from its target's
        // file name after a rename in Manage Favorites.
        `Actions for ${favorites.find((favorite) => favorite.path === contextMenu.path)?.name ?? contextMenu.path.split('/').at(-1)}`
      : contextMenu?.path
        ? `Actions for ${contextMenu.path.split('/').at(-1)}`
    : contextMenu?.tabId
      ? `Actions for ${tabs.find((tab) => tab.id === contextMenu.tabId)?.label ?? contextMenu.tabId}`
      : contextMenu?.context === 'editor-selection'
        ? contextMenu.selection
          ? 'Actions for selected text'
          : 'Editor actions'
        : contextMenu?.context === 'reader-link'
          ? 'Link actions'
          : 'Application actions';
  const nativeMenuBlocked = Boolean(
    activeDialog ||
    itemDialog ||
    taskDialogOpen ||
    externalFile ||
    notePasswordDialog ||
    activeConflict ||
    exportRequest ||
    contextMenu,
  );
  const nativeMenuState: NativeMenuState = {
    enabled: Object.fromEntries(COMMANDS.map(({ id }) => [id, !nativeMenuBlocked && !isCommandDisabled(id)])),
    checked: {
      'toggle-right-pane': rightPaneOpen,
      'toggle-read-only-mode': mode === 'read-only',
      'toggle-focus-mode': focusMode,
      'toggle-bookmark': Boolean(currentNote && bookmarks.some((bookmark) => bookmark.path === currentNote.path)),
    },
  };
  const nativeMenuStateJson = JSON.stringify(nativeMenuState);
  useEffect(() => {
    const setMenuState = window.a11yNotebook?.setMenuState;
    if (setMenuState) setMenuState(JSON.parse(nativeMenuStateJson) as NativeMenuState);
  }, [nativeMenuStateJson]);
  // The titlebar names the current view and the current library, and
  // always ends with the app name, in the form "View | Library | A11y
  // Notebook", so keyboard view switches update it immediately and a
  // screen reader's title-bar shortcut always identifies the app. When a
  // file or note is open, the file takes over in the form
  // "File | Notebook | Library | A11y Notebook" — the notebook is the
  // one containing the open file, derived from its path, so opening a
  // file from search or a bookmark names the right notebook even when
  // another notebook is selected. A file at the library root has no
  // notebook, so its title omits that segment. With no library open,
  // the view and the app name are all there is to show. In the Notes &
  // Files, Tasks, Cognitive Tools, Calendar, and Reminders views the
  // middle segment names the currently open notebook instead of the
  // library, so the title reads "View | Notebook | A11y Notebook"; with
  // no notebook open there the segment is omitted rather than left empty.
  // An open file keeps its title only while it is the selected tab:
  // switching to a view tab falls back to the view title, and closing
  // the file's tab does the same.
  // The open file is the selected tab's note, or the selected tab's
  // attachment (a PDF, ePub, text file, image, or other previewed file);
  // a note's display name is its title, an attachment's is its file name.
  const openFile =
    currentNote && selectedTab === currentNote.id
      ? { name: currentNote.title, path: currentNote.path }
      : selectedTab === 'attachment' && attachment
        ? { name: attachment.path.split('/').at(-1) ?? attachment.path, path: attachment.path }
        : null;
  const openFileNotebookName = openFile
    ? notebookNameForFilePath(vault?.entries ?? [], openFile.path)
    : null;
  const titleView =
    activeDialog === 'settings'
      ? 'Settings'
      : selectedTab === 'libraries'
        ? 'Libraries'
        : selectedTab === 'notebooks'
          ? 'Notebooks'
          : selectedTab === 'notes-files'
            ? 'Notes & Files'
            : selectedTab === 'tasks'
              ? 'Tasks'
              : selectedTab === 'assets'
                ? 'Cognitive Tools'
                : selectedTab === 'contents'
                  ? 'Contents'
                  : selectedTab === 'reminders'
                    ? 'Reminders'
                    : selectedTab === 'calendar'
                        ? 'Calendar'
                        : activeViewTitle;
  // While a dialog is open, the dialog's own Modal owns document.title
  // (it names the dialog, so JAWS Insert+T reads the dialog title).
  // This effect runs after the Modal's effect, so setting a title here
  // would overwrite the dialog title with the view behind it — the
  // Settings-title bug. Yield while any dialog is open; when it closes,
  // this effect reruns (activeDialog changed) and restores the view title.
  useEffect(() => {
    if (activeDialog) return;
    document.title = computeWindowTitle({
      openFileName: openFile?.name ?? null,
      openFileNotebookName,
      libraryName: vault?.name ?? null,
      viewTitle: titleView,
      selectedNotebookName: selectedNotebookName ?? null,
      isNotebookTitleView: NOTEBOOK_TITLE_TABS.has(selectedTab),
    });
  }, [
    titleView,
    openFile?.name,
    openFile?.path,
    openFileNotebookName,
    vault,
    selectedTab,
    activeDialog,
    selectedNotebookName,
  ]);

  const showCommandButtons = !window.a11yNotebook || settings.showCommandButtons === true;

  // The notebook a Quick Task goes to without asking: the notebook whose
  // Notes & Files grid is visibly open. On the landing grid (or any other
  // tab) the remembered notebook path does not count as open, so the task
  // dialog carries the notebook chooser instead.
  const quickTaskNotebookOpen =
    selectedTab === 'notes-files' && selectedNotebookPath ? selectedNotebookPath : undefined;

  return (
    <div
      className={`${showCommandButtons ? 'app-shell' : 'app-shell command-buttons-hidden'}${focusMode ? ' focus-mode' : ''}${focusMode && settings.immersiveFocusMode ? ' immersive-focus-mode' : ''}`}
      aria-label="A11y Notebook application shell"
    >
      {contextMenu ? (
        <GlobalContextMenu
          commands={contextCommands}
          label={contextMenuLabel}
          x={contextMenu.x}
          y={contextMenu.y}
          invoker={contextMenu.invoker}
          disabled={disabledContextCommands}
          onClose={() => setContextMenu(null)}
          onSelect={(command) => void handleContextCommand(command)}
        />
      ) : null}
      {taskDialogOpen ? (
        <NewTaskDialog
          options={taskAssociationOptions}
          initialOption={taskInitialOption}
          busy={taskCreating}
          error={taskCreateError}
          priorityOptions={priorityOptions}
          onCreate={createTask}
          onClose={() => {
            setTaskDialogOpen(false);
            setTaskInitialOption(undefined);
          }}
        />
      ) : null}
      {taskScheduleDialog ? (
        <TaskScheduleDialog
          task={taskScheduleDialog}
          onSave={(schedule) => saveTaskSchedule(taskScheduleDialog, schedule)}
          onClose={() => setTaskScheduleDialog(null)}
        />
      ) : null}
      {citationDialog && citationNotebookPath ? (
        <CitationDialog
          notebookPath={citationNotebookPath}
          initialView={citationDialog}
          onInsertInText={insertCitationText}
          onInsertBibliography={insertBibliography}
          onInsertFootnote={insertFootnote}
          canInsert={mode === 'edit' && !currentNoteEditLocked}
          onSwitchToEdit={
            mode !== 'edit' && !currentNoteEditLocked
              ? () => handleCommand('toggle-read-only-mode')
              : undefined
          }
          onClose={() => setCitationDialog(null)}
        />
      ) : null}
      {taskPriorityDialog ? (
        <TaskPriorityDialog
          task={taskPriorityDialog}
          options={priorityOptions}
          onSave={(priority) => saveTaskPriority(taskPriorityDialog, priority)}
          onOptionsChange={savePriorityOptions}
          onClose={() => setTaskPriorityDialog(null)}
        />
      ) : null}
      {taskLinkDialog ? (
        <TaskLinkDialog
          task={taskLinkDialog.task}
          kind={taskLinkDialog.kind}
          targets={
            taskLinkDialog.kind === 'notebook' ? notebooks : taskLinkDialog.kind === 'note' ? notePaths : filePaths
          }
          onSave={(target) => saveTaskLink(taskLinkDialog.task, taskLinkDialog.kind, target)}
          onClose={() => setTaskLinkDialog(null)}
        />
      ) : null}
      {pasteLibraryPrompt ? (
        <PasteLibraryDialog
          folderName={pasteLibraryPrompt.name}
          onChoice={(choice) => {
            setPasteLibraryPrompt(null);
            pasteLibraryResolver.current?.(choice);
            pasteLibraryResolver.current = null;
          }}
        />
      ) : null}
      {importChoicePrompt ? (
        <ImportAliusDialog
          pending={importChoicePrompt}
          onChoice={(choice, name, importAs) => {
            setImportChoicePrompt(null);
            importChoiceResolver.current?.({ choice, name, importAs });
            importChoiceResolver.current = null;
          }}
        />
      ) : null}
      {pasteNotebookPrompt ? (
        <PasteNotebookDialog
          notebooks={pasteNotebookPrompt.notebooks}
          currentNotebook={pasteNotebookPrompt.current}
          onChoice={(notebookPath) => {
            setPasteNotebookPrompt(null);
            pasteNotebookResolver.current?.(notebookPath);
            pasteNotebookResolver.current = null;
          }}
        />
      ) : null}
      {pasteContentPrompt ? (
        <PasteContentDialog
          source={pasteContentPrompt.source}
          notebookName={pasteContentPrompt.notebookPath.split('/').at(-1) ?? pasteContentPrompt.notebookPath}
          onSubmit={(choice) => {
            setPasteContentPrompt(null);
            pasteContentResolver.current?.(choice);
            pasteContentResolver.current = null;
          }}
          onClose={() => {
            setPasteContentPrompt(null);
            pasteContentResolver.current?.(null);
            pasteContentResolver.current = null;
          }}
        />
      ) : null}
      {pasteOrphanPrompt ? (
        <PasteOrphanDialog
          files={pasteOrphanPrompt.files}
          onChoice={(result) => {
            setPasteOrphanPrompt(null);
            pasteOrphanResolver.current?.(result);
            pasteOrphanResolver.current = null;
          }}
        />
      ) : null}
      {imageAltPrompt ? (
        <ImageAltDialog
          initialAlt={imageAltPrompt.initialAlt}
          fileName={imageAltPrompt.fileName}
          onSubmit={(alt) => {
            setImageAltPrompt(null);
            imageAltResolver.current?.(alt);
            imageAltResolver.current = null;
          }}
          onClose={() => {
            setImageAltPrompt(null);
            imageAltResolver.current?.(null);
            imageAltResolver.current = null;
          }}
        />
      ) : null}
      <header className="app-header" aria-label="Application header">
        <div className="global-search">
          <button
            type="button"
            onClick={openSearchDialog}
            disabled={!vault}
            aria-keyshortcuts={
              [settings.shortcuts['focus-search'] ?? defaultShortcut(getCommandById('focus-search')!, isMac)]
                .filter((shortcut): shortcut is string => Boolean(shortcut))
                .map((shortcut) => (isMac ? toMacAriaKeyShortcut(shortcut) : toAriaKeyShortcut(shortcut)))
                .join(' ') || undefined
            }
          >
            Search
          </button>
        </div>
        <div className="title-block">
          <span className="current-item">
            {currentNote?.title ?? 'No note open'} / {vault?.name ?? 'No library open'}
          </span>
        </div>
      </header>

      {/* Focus Mode announcements live here, not in the status bar: the
          status bar is hidden in Focus Mode, and a display:none live region
          would never be announced. The region stays mounted even when
          empty: a freshly mounted region carrying text is announced only
          sometimes, while a text change on a persistent region announces
          every time. */}
      <p className="sr-only" role="status">
        {focusAnnouncement}
      </p>

      {showCommandButtons && (
        <nav className="menu-bar" aria-label="Main menu">
          {menuGroups.map((group) => {
            const labelId = `menu-group-${group.label.toLowerCase()}`;
            return (
              <div key={group.label} className="menu-group" role="group" aria-labelledby={labelId}>
                <span id={labelId} className="menu-label">
                  {group.label}
                </span>
                {group.items.map((commandId) => {
                  const command = getCommandById(commandId);
                  if (!command) return null;
                  return (
                    <button
                      key={command.id}
                      type="button"
                      className="menu-item"
                      disabled={isCommandDisabled(command.id)}
                      onClick={() => handleCommand(command.id)}
                      aria-keyshortcuts={
                        [settings.shortcuts[command.id] ?? defaultShortcut(command, isMac), ...(command.shortcutAliases ?? [])]
                          .filter((shortcut): shortcut is string => Boolean(shortcut))
                          .map((shortcut) => (isMac ? toMacAriaKeyShortcut(shortcut) : toAriaKeyShortcut(shortcut)))
                          .join(' ') || undefined
                      }
                    >
                      {isMac ? command.label.replace('Explorer', 'Finder') : command.label}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>
      )}

      <div className="workspace">
        <aside
          ref={navigationRef}
          className={activeRegion === 'navigation' ? 'panel active-panel' : 'panel'}
          data-region="navigation"
          aria-label="Navigation pane"
          tabIndex={-1}
          onPaste={(event) => void handlePanelPaste(event)}
        >
          <h2>{vault?.name ?? 'Library'}</h2>
          {showCommandButtons && (
            <div className="vault-actions">
              <button type="button" onClick={() => handleCommand('show-tasks')} disabled={!vault}>
                Open Tasks
              </button>
              <button type="button" onClick={() => void createNote()} disabled={!vault}>
                New note
              </button>
              <button
                type="button"
                onClick={() => handleCommand('add-link')}
                disabled={isCommandDisabled('add-link')}
              >
                Add link
              </button>
              <button type="button" onClick={() => handleCommand('new-notebook')} disabled={!vault}>
                New notebook
              </button>
              <button
                type="button"
                onClick={() => handleCommand('import-file')}
                disabled={isCommandDisabled('import-file')}
              >
                Import file
              </button>
              <button
                type="button"
                onClick={() => treeSelection && void window.a11yNotebook?.vault.reveal(treeSelection)}
                disabled={!treeSelection}
              >
                Reveal in Explorer
              </button>
              <button
                type="button"
                onClick={() => handleCommand('open-selected-external')}
                disabled={isCommandDisabled('open-selected-external')}
              >
                Open in external app
              </button>
            </div>
          )}
          {!vault ? (
            <p>Open a folder as a local library from the File menu.</p>
          ) : null}
          {/* The notes grid stays available while a note or file is open:
          it is the way to open several notes at once without leaving the
          document to go back to the Notes and Files screen. It renders
          only on document tabs, when the main grid is unmounted, so the
          two never duplicate. Focus Mode hides the whole navigation
          pane, which is the one case where the grid hides with a
          document open. */}
          {notesGridInNavPane ? (
            <NotesFilesScreen
              showRootAssets={false}
              showCommandButtons={showCommandButtons}
              title={viewTitles['notes-files']}
              entries={displayEntries}
              hasLibrary={!!vault}
              onNewNote={() => handleCommand('new-note')}
              onNewFromTemplate={() => handleCommand('new-from-template')}
              notebookPath={selectedNotebookPath}
              creationDisabled={securityLocked || switchingVault || !!relocatingPath}
              selectedPath={treeSelection}
              onSelect={selectNotesGridEntry}
              onOpen={openDetailsEntry}
              onCloseSubSection={closeSubSection}
              onRename={(entry) => renameEntry(entry.path)}
              onDelete={(entry) => void deleteEntry(entry.path)}
              onDeletePermanent={(entry) => void deleteEntryPermanently(entry.path)}
              onCut={(entry) => cutLibraryEntry(entry)}
              onCopy={(entry) => copyLibraryEntry(entry)}
              onPaste={entryClipboard ? (entry) => pasteLibraryEntry(entry?.path) : undefined}
              onContextMenu={(_, invoker, pointer) => openContextMenu(invoker, pointer)}
              itemNameSuffix={favoriteNameSuffix}
            />
          ) : null}
          {tags.length ? (
            <section aria-label="Tags">
              <h3>Tags</h3>
              <ul className="plain-list" role="list">
                {tags.map((tag) => (
                  <li key={tag}>
                    <button
                      type="button"
                      onClick={() => {
                        // A tag is a search filter, and search lives in
                        // the dialog now: open it with the tag applied.
                        setSearchFilters((filters) => ({ ...filters, tag }));
                        setSearchDialogOpen(true);
                      }}
                    >
                      #{tag}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>

        <div className="content-panel">
          <div
            ref={tabListRef}
            className={activeRegion === 'tabs' ? 'tab-bar active-panel' : 'tab-bar'}
            data-region="tabs"
            role="tablist"
            aria-label="Open tabs"
          >
            {tabs.map((tab, index) => {
              const selected = selectedTab === tab.id;
              return (
                <div key={tab.id} className="tab-control">
                  <button
                    ref={(element) => {
                      tabRefs.current[tab.id] = element;
                    }}
                    id={tabDomId(tab.id)}
                    data-context="tab"
                    data-tab-id={tab.id}
                    type="button"
                    className={selected ? 'tab active-tab' : 'tab'}
                    role="tab"
                    aria-selected={selected}
                    aria-controls={TAB_PANEL_ID}
                    aria-label={`${tab.label}${pinnedTabs.has(tab.id) ? ', pinned' : ''}`}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => setSelectedTab(tab.id)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                  >
                    {tab.label}
                  </button>
                  {!NAVIGATION_SCREENS.some((screen) => screen.id === tab.id) ? (
                    <button
                      type="button"
                      className="close-tab"
                      aria-label={`Close ${tab.label}`}
                      onClick={() => closeContextTab(tab.id)}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>

          <main aria-label="Main content">
            <article
              ref={tabPanelRef}
              id={TAB_PANEL_ID}
              className={activeRegion === 'main' ? 'document active-panel' : 'document'}
              data-region="main"
              role="tabpanel"
              aria-label={activeViewTitle}
              aria-labelledby={viewTitles[selectedTab] ? undefined : tabDomId(selectedTab)}
              tabIndex={0}
              onPaste={(event) => void handlePanelPaste(event)}
            >
            {/* Save confirmations live inside the tabpanel, as its
                first child — the same main-content placement as the
                Grid and spreadsheet delete confirmations Tristen
                hears, which render inside those editors' sections
                in this panel. The region used to sit outside
                <main>, before the menu bar, and Ctrl+S confirmations
                were silent in both surfaces on the January 1, 2027
                retest while the identical announcer inside the panel
                was heard; placement parity is the A/B fix. As a
                direct child of the article it stays mounted and
                unhidden on every tab — including Notes and Files,
                where the Cognitive Tools workspace below is hidden —
                and in Focus Mode, which hides the panels and status
                bar but never the document. Always mounted, so the
                clear-then-set text change announces every time,
                including repeats. */}
            <p
              className="sr-only"
              role="status"
              aria-live="polite"
              aria-atomic="true"
              data-testid="save-confirmation"
            >
              {saveConfirmationMessage}
            </p>
            {assetTabOpen ? (
              <div hidden={selectedTab !== 'assets'}>
                {vault ? (
                  <AssetsWorkspace
                    title={viewTitles.assets}
                    headingRef={assetsHeadingRef}
                    paths={allEntries
                      // Managed cognitive tools only: an unknown file
                      // that merely ends in an asset extension is not
                      // offered for direct editing until imported. A
                      // '.csv' file never resolves as a cognitive tool.
                      .filter(
                        (entry) =>
                          entry.kind !== 'notebook' && isManagedEntry(entry) && assetRegistry.resolve(entry.path),
                      )
                      .map((entry) => entry.path)}
                    initialPath={assetInitialPath}
                    selectionVersion={assetSelectionVersion}
                    creationRequestVersion={assetCreationVersion}
                    saveLocations={assetSaveLocations}
                    defaultSaveLocation={selectedNotebookPath ?? ''}
                    refresh={refreshVault}
                    // The shared announcer, not a plain status write:
                    // grid confirmations (header assignment, insert,
                    // sort, copy/paste) land in the same tick as a
                    // focus move back to the cell, and a plain write
                    // then is spoken over by the focused cell.
                    announce={announceStatus}
                    announceSaveConfirmation={announceSaveConfirmation}
                    headerSpeech={settings.headerSpeech ?? 'concise'}
                    showCommandButtons={showCommandButtons}
                    assetSaveRef={assetSaveRef}
                    onDirty={setAssetDirty}
                    onBusy={setAssetBusy}
                    onCurrentAsset={(current) => {
                      currentAssetRef.current = current;
                    }}
                  />
                ) : (
                  <section>
                    <h2 ref={assetsHeadingRef} tabIndex={-1}>
                      {viewTitles.assets}
                    </h2>
                    <p>Open a library before creating cognitive tools.</p>
                  </section>
                )}
              </div>
            ) : null}
            {securityLocked || selectedTab === 'assets' ? null : selectedTab === 'contents' ? (
              <ContentsScreen
                vault={vault}
                entries={displayEntries}
                favoriteCount={favorites.length}
                templateCount={templateEntries.length}
                onNavigate={(screen) =>
                  screen === 'favorites'
                    ? openViewWithHeadingFocus('favorites', 'Favorites')
                    : screen === 'templates'
                      ? openViewWithHeadingFocus('templates', 'Templates')
                      : openGridView(screen)
                }
                headingRef={contentsHeadingRef}
              />
            ) : selectedTab === 'libraries' ? (
              <LibrariesScreen
                showCommandButtons={showCommandButtons}
                vault={vault}
                recentLibraries={recentLibraries}
                onOpenLibrary={() => handleCommand('open-vault')}
                onNewLibrary={() => handleCommand('new-library')}
                onOpenRecent={(libraryPath) => openLibrary(false, libraryPath)}
                onDeleteLibrary={(library) => setDeleteLibraryTarget({ ...library, permanent: false })}
                onDeletePermanent={(library) => setDeleteLibraryTarget({ ...library, permanent: true })}
                onLibraryContextMenu={(library, invoker, pointer) => {
                  const bounds = invoker.getBoundingClientRect();
                  setContextMenu({
                    context: 'library',
                    invoker,
                    path: library.path,
                    x: pointer?.x ?? bounds.left,
                    y: pointer?.y ?? bounds.bottom,
                  });
                }}
                disabled={switchingVault || securityLocked}
              />
            ) : selectedTab === 'notebooks' ? (
              <NotebooksScreen
                showCommandButtons={showCommandButtons}
                title={viewTitles.notebooks}
                entries={displayEntries}
                hasLibrary={!!vault}
                onNewNotebook={() => handleCommand('new-notebook')}
                selectedPath={treeSelection}
                onSelect={selectEntry}
                onOpen={openDetailsEntry}
                onRename={(entry) => renameEntry(entry.path)}
                onDelete={(entry) => void deleteEntry(entry.path)}
                onDeletePermanent={(entry) => void deleteEntryPermanently(entry.path)}
                onCut={(entry) => cutLibraryEntry(entry)}
                onCopy={(entry) => copyLibraryEntry(entry)}
                onPaste={entryClipboard ? (entry) => pasteLibraryEntry(entry?.path) : undefined}
                onContextMenu={(_, invoker, pointer) => openContextMenu(invoker, pointer)}
                itemNameSuffix={favoriteNameSuffix}
              />
            ) : selectedTab === 'notes-files' ? (
              <NotesFilesScreen
                showCommandButtons={showCommandButtons}
                title={viewTitles['notes-files']}
                entries={displayEntries}
                hasLibrary={!!vault}
                rootAssetMoveOffer={
                  notebooks.length && !settings.rootAssetMoveOfferDismissed
                    ? {
                        onMove: () => setRootAssetsMoveOpen(true),
                        onDismiss: dismissRootAssetMoveOffer,
                      }
                    : undefined
                }
                onNewNote={() => handleCommand('new-note')}
                onNewFromTemplate={() => handleCommand('new-from-template')}
                notebookPath={selectedNotebookPath}
                creationDisabled={securityLocked || switchingVault || !!relocatingPath}
                selectedPath={treeSelection}
                onSelect={selectNotesGridEntry}
                onOpen={openDetailsEntry}
                onCloseSubSection={closeSubSection}
                onRename={(entry) => renameEntry(entry.path)}
                onDelete={(entry) => void deleteEntry(entry.path)}
                onDeletePermanent={(entry) => void deleteEntryPermanently(entry.path)}
                onCut={(entry) => cutLibraryEntry(entry)}
                onCopy={(entry) => copyLibraryEntry(entry)}
                onPaste={entryClipboard ? (entry) => pasteLibraryEntry(entry?.path) : undefined}
                onContextMenu={(_, invoker, pointer) => openContextMenu(invoker, pointer)}
                itemNameSuffix={favoriteNameSuffix}
              />
            ) : selectedTab === 'favorites' ? (
              <FavoritesScreen
                title={viewTitles.favorites}
                favorites={favorites}
                hasLibrary={!!vault}
                headingRef={favoritesHeadingRef}
                onOpen={async (favorite) => {
                  const message = await openFavorite(favorite);
                  if (message) announceStatus(message);
                }}
                onManage={() => setActiveDialog('manage-favorites')}
              />
            ) : selectedTab === 'templates' ? (
              <TemplatesScreen
                title={viewTitles.templates}
                templates={templateEntries}
                hasLibrary={!!vault}
                headingRef={templatesHeadingRef}
                onCreate={createNoteFromTemplateEntry}
                onNewFromTemplate={() => handleCommand('new-from-template')}
              />
            ) : selectedTab === 'calendar' ? (
              vault && !switchingVault ? (
                <CalendarScreen
                  title={viewTitles.calendar}
                  key={`${vault.path}:${vaultGenerationRef.current}`}
                  vaultPath={vault.path}
                  headingRef={calendarHeadingRef}
                  // Appointment links only open the note, like reminders:
                  // they never write into it, so notes without a managed
                  // provenance record are linkable here too.
                  notePaths={reminderNotePaths}
                  filePaths={filePaths}
                  isCurrent={() =>
                    !switchingRef.current &&
                    vaultPathRef.current === vault.path &&
                    vaultGenerationRef.current === calendarGeneration
                  }
                  announce={setStatusMessage}
                  createRequest={calendarCreateRequest}
                  openRequest={openAppointmentRequest}
                  onOpenEntry={async (relative) => {
                    const entry = findEntry(vault.entries, relative);
                    if (!entry) throw new Error('The linked item is no longer available.');
                    await openEntry(entry);
                  }}
                />
              ) : (
                <p>Open and unlock a library to view the calendar.</p>
              )
            ) : selectedTab === 'reminders' ? (
              <RemindersView
                title={viewTitles.reminders}
                headingRef={remindersHeadingRef}
                reminders={reminderState.reminders}
                notePaths={reminderNotePaths}
                filePaths={filePaths}
                linkPaths={reminderLinkPaths}
                createRequest={reminderCreateRequest}
                initialPath={reminderCreatePath}
                defaults={reminderState.defaults}
                onSaveDefaults={reminderState.saveDefaults}
                onCreate={async (input) => {
                  reminderState.setReminders(await window.a11yNotebook!.vault.createReminder(input));
                  setStatusMessage('Reminder created.');
                }}
                onDismiss={async (id) => {
                  reminderState.setReminders(await window.a11yNotebook!.vault.dismissReminder(id));
                  setStatusMessage('Reminder dismissed.');
                }}
                onSnooze={async (id, duration) => {
                  reminderState.setReminders(await window.a11yNotebook!.vault.snoozeReminder(id, duration));
                  setStatusMessage('Reminder snoozed.');
                }}
                onOpenNote={async (relative) => {
                  const entry = findEntry(vault?.entries ?? [], relative);
                  if (entry) await openEntry(entry);
                }}
                onOpenCalendar={() => setSelectedTab('calendar')}
              />
            ) : selectedTab === 'attachment' && attachment ? (
              <div ref={attachmentRef}>
                <AttachmentView
                  key={attachment.path}
                  preview={attachment}
                  alt={imageAlt}
                  // The shared announcer, not a plain status write: the
                  // spreadsheet's cut/copy/paste confirmations (Area B)
                  // announce through this prop, and a plain write in the
                  // same tick as a focus move is announced only
                  // sometimes. The same prop also carries the
                  // spreadsheet save and image-description messages.
                  announce={announceStatus}
                  onExternal={() =>
                    void window.a11yNotebook?.vault
                      .openExternal(attachment.path)
                      .catch(() => setStatusMessage('Could not open attachment externally.'))
                  }
                  onSaveAlt={async (alt) => {
                    await window.a11yNotebook!.vault.saveImageAlt(attachment.path, alt);
                    setImageAlt(alt);
                  }}
                  onTranscribe={
                    isAudioPath(attachment.path)
                      ? () => void transcribeAudio(attachment.path)
                      : undefined
                  }
                  transcribing={transcribingAudio}
                  transcriptPath={
                    isAudioPath(attachment.path) ? transcriptForAudio(attachment.path) : null
                  }
                  onOpenTranscript={() => {
                    const transcriptPath = transcriptForAudio(attachment.path);
                    if (!transcriptPath) return;
                    const entry = findEntry(vault?.entries ?? [], transcriptPath);
                    if (entry) void openEntry(entry);
                  }}
                  headerSpeech={settings.headerSpeech ?? 'concise'}
                  showCommandButtons={showCommandButtons}
                  spreadsheetSaveRef={spreadsheetSaveRef}
                  spreadsheetSheetRef={spreadsheetSheetRef}
                  ocrSaveRef={ocrSaveRef}
                  announceSaveConfirmation={announceSaveConfirmation}
                  pdfBookmarkRef={pdfBookmarkRef}
                  onSpreadsheetFileCreated={() => {
                    void refreshVault();
                  }}
                />
              </div>
            ) : selectedTab === 'tasks' ? (
              <section aria-labelledby="tasks-heading">
                <h2 id="tasks-heading" tabIndex={-1}>
                  {viewTitles.tasks}
                </h2>
                {showCommandButtons && (
                  <button type="button" disabled={!vault} onClick={() => handleCommand('new-task')}>
                    New task
                  </button>
                )}
                <TaskProgressSummaries tasks={tasks} />
                <p role="status" aria-live="polite">
                  {visibleTasks.length} tasks shown.
                </p>
                <div className="task-filters">
                  <label>
                    Task status
                    <select
                      value={taskStatusFilter}
                      onChange={(event) => {
                        setTaskStatusFilter(event.target.value as typeof taskStatusFilter);
                      }}
                    >
                      <option value="open">Open</option>
                      <option value="done">Done</option>
                      <option value="all">All</option>
                    </select>
                  </label>
                  <label>
                    Due date
                    <select
                      value={taskDueFilter}
                      onChange={(event) => {
                        setTaskDueFilter(event.target.value as typeof taskDueFilter);
                      }}
                    >
                      <option value="any">Any date</option>
                      <option value="today">Due today</option>
                      <option value="overdue">Overdue</option>
                      <option value="upcoming">Upcoming</option>
                    </select>
                  </label>
                  <label>
                    Task priority
                    <select
                      value={taskPriorityFilter}
                      onChange={(event) => setTaskPriorityFilter(event.target.value)}
                    >
                      <option value="all">All priorities</option>
                      {priorityOptions.map((option) => (
                        <option key={option} value={option}>
                          {formatPriorityName(option)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Notebook
                    <select value={taskNotebookFilter} onChange={(event) => setTaskNotebookFilter(event.target.value)}>
                      <option value="all">All notebooks</option>
                      {taskNotebooks.map((notebook) => (
                        <option key={notebook} value={notebook}>
                          {notebook}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="table-scroll">
                  <table>
                    <caption>{vault ? `Tasks in ${vault.name}` : 'Tasks in the open library'}</caption>
                    <thead>
                      <tr>
                        <th scope="col">Task</th>
                        <th scope="col">Notebook</th>
                        <th
                          scope="col"
                          aria-sort={taskSort === 'due' ? (dueAscending ? 'ascending' : 'descending') : 'none'}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setTaskSort('due');
                              setDueAscending((ascending) => !ascending);
                            }}
                          >
                            Due date
                          </button>
                        </th>
                        <th
                          scope="col"
                          aria-sort={
                            taskSort === 'priority' ? (priorityAscending ? 'ascending' : 'descending') : 'none'
                          }
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setTaskSort('priority');
                              setPriorityAscending((ascending) => !ascending);
                            }}
                          >
                            Priority
                          </button>
                        </th>
                        <th scope="col">Links</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleTasks.map((task) => (
                        <tr
                          key={task.id}
                          data-context="task-row"
                          data-path={task.path}
                          data-task-id={task.taskId ?? task.id}
                          data-task-line={task.line}
                          tabIndex={-1}
                        >
                          <th scope="row">
                            <label>
                              <input type="checkbox" checked={task.complete} onChange={() => void toggleTask(task)} />
                              {task.text}
                            </label>
                          </th>
                          <td>{notebookForTask(task)}</td>
                          <td>{formatTaskDueDate(task.dueDate, task.dueTime)}</td>
                          <td>{formatPriorityName(task.priority ?? 'medium')}</td>
                          <td>
                            {taskLinks
                              .filter((link) => link.taskId === task.id)
                              .map((link) => (
                                <span key={link.id}>
                                  <button type="button" onClick={() => void openTaskLink(link)}>
                                    Open {link.kind}: {link.target}
                                  </button>{' '}
                                  <button type="button" onClick={() => void removeTaskLink(link)}>
                                    Remove link to {link.target}
                                  </button>{' '}
                                </span>
                              ))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!visibleTasks.length ? <p>No tasks match these filters.</p> : null}
                </div>
              </section>
            ) : currentNote ? (
              <>
                <h2>{currentNote.title}</h2>
                {showCommandButtons && mode === 'read-only' ? (
                  <button type="button" onClick={() => void toggleActiveBookmark()}>
                    {bookmarks.some((bookmark) => bookmark.path === currentNote.path)
                      ? 'Remove bookmark'
                      : 'Bookmark note'}
                  </button>
                ) : null}
                {mode === 'read-only' && currentNote && templateLinksByPath[currentNote.path] ? (
                  // Not gated on the command-buttons setting: unlike the
                  // Bookmark and Export buttons, this action has no
                  // command-palette equivalent, so hiding it would leave
                  // a filled note with no way to make a fresh copy.
                  allEntries.some((entry) => entry.path === templateLinksByPath[currentNote.path]) ? (
                    <button type="button" onClick={() => void createFreshCopyFromTemplate()}>
                      New fillable copy from this template
                    </button>
                  ) : (
                    <button type="button" disabled>
                      Source template no longer in this library
                    </button>
                  )
                ) : null}
                {mode === 'read-only' && securityEnabled ? (
                  encryptedNotePath === currentNote.path ? (
                    <span role="status">Encrypted note</span>
                  ) : (
                    <button
                      type="button"
                      disabled={currentNote.content !== currentNote.saved}
                      onClick={() => {
                        setNotePasswordDialog({
                          action: 'encrypt',
                          entry: {
                            name: currentNote.title,
                            path: currentNote.path,
                            kind: 'note',
                            provenance: 'created',
                          },
                        });
                      }}
                    >
                      Encrypt note
                    </button>
                  )
                ) : null}
                {showCommandButtons && !focusMode && (
                  <button type="button" onClick={() => void beginExport(currentNote.path)}>
                    Export note…
                  </button>
                )}
                {mode === 'edit' ? (
                  <>
                    {showCommandButtons && !focusMode && (
                      <button type="button" onClick={() => void saveActiveNote()}>
                        Save note
                      </button>
                    )}
                    {!focusMode && (
                      <button
                        type="button"
                        disabled={currentNote.path === encryptedNotePath}
                        onClick={() => void convertActiveNoteFormat()}
                      >
                        Convert to {/\.(?:html)$/i.test(currentNote.path) ? 'Markdown' : 'HTML'} copy…
                      </button>
                    )}
                  </>
                ) : null}
                {currentNoteEditLocked && currentNote.content !== currentNote.saved && !focusMode ? (
                  <button type="button" onClick={() => void saveActiveNote()}>
                    Save locked note changes
                  </button>
                ) : null}
                {mode === 'edit' ? (
                  <>
                    <EditorTools
                      showCommandButtons={showCommandButtons && !focusMode}
                      ref={editorToolsRef}
                      textareaRef={editorRef}
                      bindShortcuts={false}
                      // Wiki links only point at a note; they never write
                      // into it, so every note is linkable, including
                      // legacy notes without an origin record that task
                      // linking must exclude.
                      notePaths={reminderNotePaths}
                      announce={setStatusMessage}
                      onRequestAttachment={() => handleCommand('insert-attachment')}
                      onContentChange={(content) => updateNoteContent(currentNote.id, content)}
                    />
                    {showCommandButtons && !focusMode ? (
                      <>
                        <button type="button" onClick={() => void addAnchoredBookmark('heading')}>
                          Bookmark heading at cursor
                        </button>
                        <button type="button" onClick={() => void addAnchoredBookmark('position')}>
                          Bookmark position at cursor
                        </button>
                        <button
                          type="button"
                          data-dictation-toggle
                          aria-pressed={dictationActive}
                          onClick={() => toggleDictation()}
                        >
                          {dictationActive ? 'Stop dictation' : 'Dictate'}
                        </button>
                      </>
                    ) : null}
                  </>
                ) : !focusMode ? (
                  annotationTools.toolbar
                ) : null}
                <div ref={annotationTools.documentRef}>
                  <MarkdownDocument
                    disabled={switchingVault}
                    notePath={currentNote.path}
                    editorRef={editorRef}
                    content={currentNote.content}
                    format={
                      /\.html?$/i.test(currentNote.path)
                        ? 'html'
                        : /\.txt$/i.test(currentNote.path)
                          ? 'text'
                          : 'markdown'
                    }
                    mode={mode}
                    links={links.filter((link) => link.sourcePath === currentNote.path)}
                    onChange={(content) => updateNoteContent(currentNote.id, content)}
                    announce={announceStatus}
                    autoCapitalization={settings.autoCapitalization ?? true}
                    autoSpellCheckWhileTyping={settings.autoSpellCheckWhileTyping ?? true}
                    customDictionary={settings.customDictionary ?? []}
                    onPasteImage={(notePath, file, description) =>
                      insertPastedImageIntoNote(notePath, file, description)
                    }
                    hideModeToggle={focusMode}
                    onNavigate={(href) => void openLinkTarget(href)}
                    onOpenExternal={(url) => void window.a11yNotebook?.vault.openUrl(url)}
                    htmlTasks={tasks.filter((task) => task.path === currentNote.path && task.htmlTask)}
                    onToggleHtmlTask={(taskId) => {
                      const task = tasks.find(
                        (item) => item.path === currentNote.path && item.htmlTask && item.taskId === taskId,
                      );
                      if (task) void toggleTask(task);
                    }}
                    onToggleMarkdownTask={
                      mode === 'read-only' && !currentNoteProtected && !currentNoteEditLocked && !switchingVault
                        ? (line) => {
                            const task = tasks.find(
                              (item) => item.path === currentNote.path && !item.htmlTask && item.line === line,
                            );
                            if (task) void toggleTask(task);
                          }
                        : undefined
                    }
                    onToggleMarkdownChecklist={
                      mode === 'read-only' && !currentNoteProtected && !currentNoteEditLocked && !switchingVault
                        ? (line) => toggleMarkdownChecklist(line)
                        : undefined
                    }
                    templateFieldValues={templateFieldValuesRef.current[currentNote.path] ?? []}
                    onTemplateFieldChange={
                      mode === 'read-only' && !currentNoteProtected && !currentNoteEditLocked && !switchingVault
                        ? (index, value) => {
                            const values = [...(templateFieldValuesRef.current[currentNote.path] ?? [])];
                            values[index] = value;
                            templateFieldValuesRef.current[currentNote.path] = values;
                          }
                        : undefined
                    }
                  />
                </div>
              </>
            ) : (
              <LibrariesScreen
                showCommandButtons={showCommandButtons}
                vault={vault}
                recentLibraries={recentLibraries}
                onOpenLibrary={() => handleCommand('open-vault')}
                onNewLibrary={() => handleCommand('new-library')}
                onOpenRecent={(libraryPath) => openLibrary(false, libraryPath)}
                onDeleteLibrary={(library) => setDeleteLibraryTarget({ ...library, permanent: false })}
                onDeletePermanent={(library) => setDeleteLibraryTarget({ ...library, permanent: true })}
                onLibraryContextMenu={(library, invoker, pointer) => {
                  const bounds = invoker.getBoundingClientRect();
                  setContextMenu({
                    context: 'library',
                    invoker,
                    path: library.path,
                    x: pointer?.x ?? bounds.left,
                    y: pointer?.y ?? bounds.bottom,
                  });
                }}
                disabled={switchingVault || securityLocked}
              />
            )}
          </article>
        </main>
        </div>

        {rightPaneOpen ? (
          <aside
            ref={rightPaneRef}
            className={activeRegion === 'right-pane' ? 'side-panel active-panel' : 'side-panel'}
            data-region="right-pane"
            aria-label="Right information pane"
            tabIndex={-1}
          >
            <h2>Info</h2>
            <dl>
              <dt>Mode</dt>
              <dd>{mode}</dd>
              <dt>Last action</dt>
              <dd>{statusMessage}</dd>
              <dt>Search</dt>
              <dd>{searchText || 'No active query'}</dd>
            </dl>
            {currentNote ? (
              <>
                {annotationTools.pane}
                <section aria-labelledby="outgoing-links-heading">
                  <h3 id="outgoing-links-heading">Outgoing links</h3>
                  <ul className="plain-list" role="list">
                    {links
                      .filter((link) => link.sourcePath === currentNote.path)
                      .map((link, index) => (
                        <li key={`${link.sourcePath}-${index}`}>
                          {link.resolved && link.targetPath ? (
                            <button type="button" onClick={() => void openLinkTarget(link.targetPath!)}>
                              {link.targetTitle}
                            </button>
                          ) : (
                            <>
                              <span>{link.targetTitle}, missing note</span>{' '}
                              <button
                                type="button"
                                onClick={() => {
                                  setBrokenLinkFilter(link.sourcePath);
                                  setActiveDialog('broken-links');
                                }}
                              >
                                Repair
                              </button>
                            </>
                          )}
                        </li>
                      ))}
                  </ul>
                </section>
                <section aria-labelledby="backlinks-heading">
                  <h3 id="backlinks-heading">Backlinks</h3>
                  <ul className="plain-list" role="list">
                    {links
                      .filter((link) => link.targetPath === currentNote.path)
                      .map((link) => (
                        <li key={`${link.sourcePath}-${link.targetPath}`}>
                          <button
                            type="button"
                            onClick={() => {
                              const entry = findEntry(vault?.entries ?? [], link.sourcePath);
                              if (entry) void openEntry(entry);
                            }}
                          >
                            {link.sourcePath}
                          </button>
                        </li>
                      ))}
                  </ul>
                </section>
              </>
            ) : null}
            <section aria-labelledby="bookmarks-heading">
              <h3 id="bookmarks-heading">Bookmarks</h3>
              {/* The bullets are hidden, but the list stays an unordered
                  list: a screen reader's virtual cursor rests at the
                  start of a list item's line, and a bullet marker there
                  can take the activation instead of the bookmark
                  button — the list then does nothing (1.9.23 retest
                  item 5). With no marker, the button starts the line.
                  role="list" keeps the list announced as a list where
                  hiding the markers would otherwise strip that
                  semantics. */}
              <ul className="plain-list bookmarks-list" role="list">
                {/* Only the scoped file's bookmarks: bookmarks for other
                    files open those files when activated, so listing
                    them here reads as bookmarks of the file on screen.
                    The scope is the current tab's file, or the file most
                    recently open in a tab while a view is current. With
                    no file open there is no file to scope to, so the
                    library's bookmarks show — the list is the only way
                    to jump into a closed file at its bookmark. */}
                {bookmarks
                  .filter((bookmark) => !scopedBookmarkPath || bookmark.path === scopedBookmarkPath)
                  .map((bookmark) => {
                    // A user-chosen name wins; otherwise the title as the
                    // reader sees it (a heading stored from source may
                    // carry Markdown formatting).
                    const label = bookmark.name ?? normalizeHeadingText(bookmark.title);
                    return (
                      <li key={bookmark.id}>
                        <button type="button" onClick={() => void activateListBookmark(bookmark)}>
                          {bookmark.anchor?.kind === 'heading'
                            ? `${label} — ${bookmark.path.split('/').pop()}`
                            : bookmark.anchor?.kind === 'offset'
                              ? `${label} (position)`
                              : bookmark.anchor?.kind === 'page'
                                ? `${label} (Page ${bookmark.anchor.page})${scopedBookmarkPath ? '' : ` — ${bookmark.path.split('/').pop()}`}`
                                : label}
                        </button>{' '}
                        <button type="button" onClick={() => void removeBookmarkById(bookmark.id)}>
                          Remove
                        </button>
                      </li>
                    );
                  })}
              </ul>
            </section>
          </aside>
        ) : null}
      </div>

      <footer ref={statusRef} className="status-bar" data-region="status" aria-label="Status bar" tabIndex={-1}>
        <span className="status-message" role="status" aria-live="polite">
          {statusMessage}
        </span>
        {downloadPercent !== null ? <span>Update download: {downloadPercent}%</span> : null}
        <span>Pane: {REGION_LABELS[activeRegion]}</span>
        <span>Mode: {mode}</span>
      </footer>

      {activeDialog === 'palette' ? (
        <CommandPalette
          shortcuts={settings.shortcuts}
          isMac={isMac}
          isDisabled={isCommandDisabled}
          onRun={handleCommand}
          onClose={closeDialog}
        />
      ) : null}
      {activeDialog === 'shortcuts' ? (
        <KeyboardShortcutsDialog
          shortcuts={settings.shortcuts}
          aliasShortcuts={settings.shortcutAliases}
          isMac={isMac}
          onClose={closeDialog}
        />
      ) : null}
      {activeDialog === 'user-guide' ? (
        <UserGuideDialog
          shortcuts={settings.shortcuts}
          aliasShortcuts={settings.shortcutAliases}
          isMac={isMac}
          onClose={closeDialog}
        />
      ) : null}
      {activeDialog === 'about' ? <AboutDialog onClose={closeDialog} /> : null}
      {activeDialog === 'feedback' ? (
        <FeedbackDialog onClose={closeDialog} announce={setStatusMessage} />
      ) : null}
      {searchDialogOpen ? (
        <SearchDialog
          searchText={searchText}
          onSearchText={setSearchText}
          searchInputRef={searchRef}
          filters={searchFilters}
          onFilters={setSearchFilters}
          notebooks={notebooks}
          results={displaySearchResults}
          active={Boolean(searchText.trim() || Object.values(searchFilters).some(Boolean))}
          scope={searchScope}
          onScope={setSearchScope}
          selectedNotebookPath={selectedNotebookPath}
          selectedNotebookName={selectedNotebookName}
          scopeBlocked={searchScope === 'current' && !selectedNotebookPath}
          onOpen={handleSearchResultOpen}
          onClose={closeSearchDialog}
        />
      ) : null}
      {tutorialOpen ? <TutorialDialog onClose={() => setTutorialOpen(false)} /> : null}
      {whatsNewOpen ? <TutorialDialog whatsNewOnly onClose={() => setWhatsNewOpen(false)} /> : null}
      {vault && !securityLocked && settingsVaultPath === vault.path ? (
        <ReminderAlerts
          key={vault.path}
          vaultPath={vault.path}
          settings={settings}
          blocked={
            !!activeDialog ||
            !!itemDialog ||
            !!notePasswordDialog ||
            !!externalFile ||
            taskDialogOpen ||
            !!activeConflict ||
            switchingRef.current
          }
          onComplete={completeReminder}
          announce={setStatusMessage}
        />
      ) : null}
      {vault && securityLocked && settingsVaultPath === vault.path ? (
        <LockedReminderAlerts
          key={`locked:${vault.path}`}
          vaultPath={vault.path}
          settings={settings}
          announce={setStatusMessage}
        />
      ) : null}
      {activeDialog === 'settings' ? (
        <SettingsDialog
          settings={settings}
          isMac={isMac}
          onShortcutCaptureChange={(active) => window.a11yNotebook?.setShortcutCaptureActive?.(active)}
          securityEnabled={securityEnabled}
          recoveryAvailable={recoveryAvailable}
          onClose={closeDialog}
          onSave={async (value) => {
            if (await persistSettings((prev) => ({ ...prev, ...value }))) {
              // A model picked in Settings is deliberately NOT
              // confirmed in this session: its files have still never
              // downloaded, so the next dictation re-opens the chooser
              // with the notice instead of dictating with no model.
              // Only a choice made in the chooser itself counts
              // against the re-ask (see transcriptionModelConfirmedRef
              // in toggleDictation and chooseTranscriptionModel).
              setStatusMessage('Settings saved.');
            }
          }}
          onSetVaultPassword={async (password) => {
            const setupPassword = window.a11yNotebook?.vault.setupVaultPassword;
            if (!setupPassword) throw new Error('Library security is unavailable.');
            await setupPassword(password);
            setSecurityEnabled(true);
            setSecurityLocked(false);
            setRecoveryAvailable(false);
            setStatusMessage('Library password protection enabled.');
          }}
          onPrepareRecovery={async (password) => {
            const prepare = window.a11yNotebook?.vault.prepareVaultRecovery;
            if (!prepare) throw new Error('Library recovery is unavailable.');
            return prepare(password);
          }}
          onAcknowledgeRecovery={async (acknowledged) => {
            const acknowledge = window.a11yNotebook?.vault.acknowledgeVaultRecovery;
            if (!acknowledge) throw new Error('Library recovery is unavailable.');
            await acknowledge(acknowledged);
            if (acknowledged) {
              setRecoveryAvailable(true);
              setStatusMessage('Library recovery enabled.');
            }
          }}
          onRevokeRecovery={async (password) => {
            const revoke = window.a11yNotebook?.vault.revokeVaultRecovery;
            if (!revoke) throw new Error('Library recovery is unavailable.');
            await revoke(password);
            setRecoveryAvailable(false);
            setStatusMessage('Library recovery revoked.');
          }}
          onRotateDataKey={async (password, recoveryKey) => {
            const rotate = window.a11yNotebook?.vault.rotateVaultDataKey;
            if (!rotate) throw new Error('Data key rotation is unavailable.');
            await rotate(password, recoveryKey);
            setStatusMessage('Data key rotated.');
          }}
          onLockVault={async () => {
            await window.a11yNotebook?.vault.lockVault?.();
            setSecurityLocked(true);
            setOpenNotes([]);
            setNotePasswordDialog(null);
            setAttachment(null);
            setMode('read-only');
          }}
          onSaveCredential={async (id, username, password) => {
            const save = window.a11yNotebook?.vault.saveCredential;
            if (!save) throw new Error('Credential storage is unavailable.');
            await save(id, username, password);
          }}
          onDeleteCredential={async (id) => {
            const remove = window.a11yNotebook?.vault.deleteCredential;
            if (!remove) throw new Error('Credential storage is unavailable.');
            await remove(id);
          }}
        />
      ) : null}
      {spellingOpen && currentNote ? (
        <SpellingDialog
          notePath={currentNote.path}
          content={currentNote.content}
          customWords={settings.customDictionary ?? []}
          onApply={(nextContent) => {
            updateNoteContent(currentNote.id, nextContent);
            setStatusMessage('Spelling and grammar check applied.');
          }}
          onAddToDictionary={(word) => void addToCustomDictionary(word)}
          onClose={() => setSpellingOpen(false)}
        />
      ) : null}
      {findOpen ? (
        <FindDialog
          onClose={() => setFindOpen(false)}
          onSearch={searchDocument}
          onListMatches={listFindMatches}
          onJumpToMatch={jumpToFindMatch}
          initialQuery={findQueryRef.current?.query ?? ''}
          initialCaseSensitive={findQueryRef.current?.caseSensitive ?? false}
        />
      ) : null}
      {thesaurusRequest && currentNote ? (
        <ThesaurusDialog
          initialWord={thesaurusRequest.word}
          canReplace={mode === 'edit' && !currentNoteEditLocked && thesaurusRequest.selection !== null}
          onReplace={replaceThesaurusSelection}
          onClose={() => setThesaurusRequest(null)}
        />
      ) : null}
      {activeDialog === 'broken-links' ? (
        <BrokenLinksDialog
          links={brokenLinkFilter ? brokenLinks.filter((link) => link.sourcePath === brokenLinkFilter) : brokenLinks}
          notes={flattenEntries(vault?.entries ?? [])
            .filter((entry) => entry.kind === 'note')
            .map((entry) => ({
              path: entry.path,
              title: entry.name.replace(/\.(?:md|html|htm|txt)$/i, ''),
            }))}
          entries={vault?.entries ?? []}
          filterSource={brokenLinkFilter}
          onClearFilter={() => setBrokenLinkFilter(null)}
          onCreate={(candidatePath) => void createBrokenLinkTarget(candidatePath)}
          onRetarget={(link, newPath) => void retargetBrokenLink(link, newPath)}
          onClose={closeDialog}
        />
      ) : null}
      {externalFile && !securityLocked ? (
        <ExternalFileDialog
          key={externalFile.path}
          name={externalFile.name}
          canImport={isInternallySupportedPath(externalFile.path) && !!window.a11yNotebook?.vault.importEntry}
          onClose={() => setExternalFile(null)}
          onImport={() => importInternalEntry(externalFile)}
          onOpenWith={async () => {
            const openWith = window.a11yNotebook?.vault.openWith;
            if (!openWith) throw new Error('The system application chooser is unavailable.');
            await openWith(externalFile.path);
          }}
        />
      ) : null}
      {notePasswordDialog ? (
        <NotePasswordDialog
          action={notePasswordDialog.action}
          noteName={notePasswordDialog.entry.name}
          onClose={() => setNotePasswordDialog(null)}
          onSubmit={async (password) => {
            const { action, entry } = notePasswordDialog;
            if (action === 'unlock') {
              await openEntry(entry, password);
              return;
            }
            const encrypt = window.a11yNotebook?.vault.encryptNote;
            if (!encrypt) throw new Error('Note encryption is unavailable.');
            const note = openNotes.find((item) => item.path === entry.path);
            if (!note) throw new Error('This note is no longer open.');
            await encrypt(entry.path, note.saved, password);
            setEncryptedNotePath(entry.path);
            setNotePasswordDialog(null);
            setStatusMessage('Note encrypted.');
          }}
        />
      ) : null}
      {securityLocked ? (
        <SecurityGate
          recoveryAvailable={recoveryAvailable}
          onUnlock={async (password) => {
            const unlock = window.a11yNotebook?.vault.unlockVault;
            if (!unlock) throw new Error('Library security is unavailable.');
            const opened = await unlock(password);
            setVault(opened);
            setSecurityLocked(false);
            setSecurityEnabled(true);
            setStatusMessage('Library unlocked.');
          }}
          onRecover={async (recoveryKey, newPassword) => {
            const recover = window.a11yNotebook?.vault.recoverVault;
            if (!recover) throw new Error('Library recovery is unavailable.');
            const opened = await recover(recoveryKey, newPassword);
            setVault(opened);
            setSecurityLocked(false);
            setSecurityEnabled(true);
            setRecoveryAvailable(true);
            setStatusMessage('Library password reset and library unlocked.');
          }}
        />
      ) : null}
      {activeDialog === 'note-metadata' && metadataTarget ? (
        <NoteMetadataDialog
          noteTitle={metadataTarget.title}
          content={metadataTarget.content}
          removedFileTags={metadataTarget.record.removedTags}
          libraryTags={libraryTags}
          libraryFields={metadataIndex}
          onClose={() => setActiveDialog(null)}
          onApply={async (nextContent, removedTags) => {
            const bridge = window.a11yNotebook?.vault;
            // Removed body hashtags are stored beside the note; the
            // note text itself is never edited to hide them.
            const saveRemovedTags = async () => {
              if (!bridge?.saveFileMetadata) return;
              await bridge.saveFileMetadata(metadataTarget.path, {
                ...metadataTarget.record,
                // A note's tags live in its front matter; any tags
                // left in the record beside it (from an earlier life
                // as another file type) are invisible in the dialog,
                // so keeping them would leave tags showing that
                // remove-all could never clear.
                tags: [],
                removedTags: removedTags ?? [],
              });
            };
            if (metadataTarget.noteId) {
              try {
                await saveRemovedTags();
              } catch {
                setStatusMessage('Could not save the note metadata.');
                return;
              }
              updateNoteContent(metadataTarget.noteId, nextContent);
            } else if (bridge?.saveNote) {
              try {
                await bridge.saveNote(metadataTarget.path, nextContent, metadataTarget.content);
                await saveRemovedTags();
                await refreshVault();
              } catch {
                setStatusMessage('Could not save the note metadata.');
                return;
              }
            }
            // Refresh the Tags list at once: an open note's edit used
            // to leave the list showing the pre-edit tags until an
            // unrelated refresh. The autosave refresh covers the
            // front-matter change landing on disk a moment later.
            await refreshTags().catch(() => undefined);
            setMetadataTarget(null);
            setActiveDialog(null);
            setStatusMessage('Note metadata updated.');
          }}
        />
      ) : null}
      {activeDialog === 'file-metadata' && fileMetadataTarget ? (
        <NoteMetadataDialog
          noteTitle={fileMetadataTarget.name}
          title={`Tags and metadata — ${fileMetadataTarget.name}`}
          initialEntries={fileMetadataToEntries(fileMetadataTarget.record)}
          fileTags={fileMetadataTarget.fileTags}
          removedFileTags={fileMetadataTarget.record.removedTags}
          libraryTags={libraryTags}
          libraryFields={metadataIndex}
          onClose={() => setActiveDialog(null)}
          onApplyRecord={async (entries, removedTags) => {
            const bridge = window.a11yNotebook?.vault;
            if (!bridge?.saveFileMetadata) {
              setStatusMessage('Saving file metadata is unavailable in this build.');
              return;
            }
            try {
              const record = entriesToFileMetadata(entries);
              record.removedTags = removedTags ?? [];
              await bridge.saveFileMetadata(fileMetadataTarget.path, record);
              await refreshTags();
            } catch {
              setStatusMessage('Could not save the file metadata.');
              return;
            }
            setFileMetadataTarget(null);
            setActiveDialog(null);
            setStatusMessage('File metadata updated.');
          }}
        />
      ) : null}
      {activeDialog === 'attachment-insert' && currentNote ? (
        <InsertAttachmentDialog
          paths={allEntries.filter((entry) => entry.kind === 'attachment').map((entry) => entry.path)}
          notePath={currentNote.path}
          textareaRef={editorRef}
          announce={setStatusMessage}
          onClose={closeDialog}
          onChange={(content) => updateNoteContent(currentNote.id, content)}
          readingMode={mode === 'read-only'}
          onAppend={(reference) => appendAttachmentToNote(currentNote.id, reference)}
          getStoredAlt={(attachmentPath) =>
            window.a11yNotebook?.vault.getImageAlt?.(attachmentPath) ?? Promise.resolve('')
          }
          onSaveAlt={(attachmentPath, alt) =>
            window.a11yNotebook?.vault.saveImageAlt?.(attachmentPath, alt) ?? Promise.resolve()
          }
        />
      ) : null}
      {activeDialog === 'web-capture' && vault ? (
        <WebCaptureDialog
          notebooks={[...notebooks.map((relative) => ({ path: relative, name: relative }))]}
          onClose={closeDialog}
          onCapture={async (url, notebookPath, format, downloadImages) => {
            if (openNotes.some((note) => note.content !== note.saved) || activeConflict) {
              throw new Error('Save or resolve note changes before capturing a page.');
            }
            const capture = window.a11yNotebook?.vault.captureWeb;
            if (!capture) throw new Error('Web capture is unavailable.');
            const result = await capture(url, notebookPath, format, downloadImages);
            setVault(result.vault);
            // Captured pages never open automatically: the user opens them
            // when ready (Tristen, 1.9.17 retest).
            const capturedLabel =
              format === 'webpage' ? 'a Webpage File' : format === 'html' ? 'an HTML Note' : 'a Markdown Note';
            const capturedThing = format === 'webpage' ? 'the file' : 'the note';
            setStatusMessage(
              result.omittedImages
                ? `Web page captured as ${capturedLabel}. ${result.omittedImages} image${result.omittedImages === 1 ? ' was' : 's were'} unavailable; ${capturedThing} explains the omissions.`
                : `Web page captured as ${capturedLabel}. Open it from Notes and Files when ready.`,
            );
          }}
        />
      ) : null}
      {activeDialog === 'save-as-template' && currentNote ? (
        <SaveAsTemplateDialog
          initialName={currentNote.title}
          existingNames={allEntries
            .filter((entry) => entry.kind === 'note' && entry.path.startsWith(`${TEMPLATES_FOLDER}/`))
            .map((entry) => entry.name.replace(/\.(?:md|html|htm|txt)$/i, ''))}
          onClose={closeDialog}
          onSave={async ({ name, action, replace }: SaveAsTemplateResult) => {
            const note = currentNote;
            const bridge = window.a11yNotebook?.vault;
            if (!note || !bridge || !vault) throw new Error('No note is open.');
            // The template keeps the open note's format and its current
            // content, including unsaved edits.
            const format = /\.html?$/i.test(note.path) ? ('html' as const) : ('markdown' as const);
            const targetPath = templateNotePath(TEMPLATES_FOLDER, name, format);
            if (findEntry(vault.entries, targetPath)) {
              if (!replace) throw new Error(`A template named “${name}” already exists.`);
              await bridge.saveNote(targetPath, note.content);
              await refreshVault();
            } else {
              setVault(await bridge.createNote(targetPath, note.content));
            }
            if (action === 'discard') {
              // The delete reuses the app's own safeguards: a note with
              // tasks or protection asks first instead of vanishing, and
              // unsaved edits ask too (the template already holds them).
              // The Recycle Bin confirmation can also be cancelled, and
              // the move itself can fail, so check the library afterwards
              // instead of assuming the original is gone.
              const deleteNeedsConfirmation =
                tasks.some((task) => task.path === note.path) ||
                Boolean(findProtectionBlockInTree(vault.entries, note.path));
              await deleteEntry(note.path);
              if (deleteNeedsConfirmation) {
                setStatusMessage(`Saved ${name} as a template.`);
              } else {
                const fresh = await bridge.get().catch(() => null);
                const discarded = fresh ? !findEntry(fresh.entries, note.path) : false;
                setStatusMessage(
                  discarded
                    ? `Saved ${name} as a template and discarded the original note.`
                    : `Saved ${name} as a template. The original note was kept.`,
                );
              }
            } else {
              setStatusMessage(`Saved ${name} as a template.`);
            }
          }}
        />
      ) : null}
      {activeDialog === 'template' ? (
        <NewFromTemplateDialog
          initialNotebookPath={templateInitialNotebookPath ?? selectedNotebookPath}
          initialTemplateId={initialTemplateId}
          notebooks={[
            ...(selectedNotebookPath ? [{ path: selectedNotebookPath, name: selectedNotebookPath }] : []),
            { path: '', name: 'Library root' },
            ...notebooks
              .filter((relative) => relative !== selectedNotebookPath)
              .map((relative) => ({ path: relative, name: relative })),
          ]}
          templates={userTemplates}
          onClose={closeDialog}
          onCreate={async (relative, content, cursor, sourceTemplatePath) => {
            setVault(await window.a11yNotebook!.vault.createNote(relative, content));
            if (sourceTemplatePath) {
              await window.a11yNotebook!.vault
                .saveTemplateLink?.(relative, sourceTemplatePath)
                ?.catch(() => undefined);
              setTemplateLinksByPath((current) => ({ ...current, [relative]: sourceTemplatePath }));
            }
            await openEntry({ path: relative, name: relative.split('/').at(-1)!, kind: 'note', provenance: 'created' });
            setStatusMessage('Note created from template.');
            // A note that was just created is created to be written in:
            // Editing mode with the editor focused, regardless of the
            // default open mode.
            forceEditNoteRef.current = relative;
            pendingEditorFocusRef.current = { path: relative, cursor };
            setMode('edit');
          }}
        />
      ) : null}
      {rootAssetsMoveOpen ? (
        <RootAssetsMoveDialog
          count={rootCognitiveAssets.length}
          destinations={assetSaveLocations.filter((location) => location.path)}
          defaultDestination={selectedNotebookPath ?? ''}
          onMove={moveRootCognitiveAssets}
          onClose={() => {
            setRootAssetsMoveOpen(false);
            // After a move, the offer (and maybe the whole root grid)
            // is gone, so the dialog cannot restore focus to its
            // opener: land on the root heading when tools remain,
            // otherwise the Notes and Files heading. Cancelling keeps
            // the dialog's own focus restoration to the offer button.
            if (rootMoveCompletedRef.current) {
              rootMoveCompletedRef.current = false;
              requestAnimationFrame(() => {
                (document.getElementById('root-assets-heading') ??
                  document.getElementById('notes-files-heading'))?.focus();
              });
            }
          }}
        />
      ) : null}
      {activeDialog === 'manage-favorites' ? (
        // The browse dialog lists what the library views show: hidden
        // originals stay hidden there too, unless "Show original
        // files" is on.
        <ManageFavoritesDialog
          favorites={favorites}
          entries={flattenEntries(displayEntries)}
          onClose={closeDialog}
          onApply={async (staged) => {
            const next = await window.a11yNotebook!.vault.saveFavorites(staged);
            favoritesGenerationRef.current += 1;
            setFavorites(next);
            announceStatus('Favorites saved.');
          }}
          onOpen={async (favorite) => {
            const message = await openFavorite(favorite);
            if (message) announceStatus(message);
          }}
        />
      ) : null}
      {activeDialog === 'add-favorites' ? (
        // Ctrl+N in the Favorites view. Same inventory as the Manage
        // browse dialog (hidden originals stay hidden), but
        // already-favorites are not shown and confirming saves
        // immediately instead of staging for Apply.
        <AddFavoriteBrowseDialog
          entries={flattenEntries(displayEntries)}
          stagedPaths={new Set(favorites.map((favorite) => favorite.path))}
          mode="direct"
          onCancel={closeDialog}
          onConfirm={addFavoritesDirectly}
        />
      ) : null}
      {activeDialog === 'filled-copy' && filledCopyRequest ? (
        <FilledCopyDialog
          templateName={
            filledCopyRequest.templatePath.split('/').at(-1)?.replace(/\.(?:md|html?)$/i, '') ?? 'Template'
          }
          defaultName={
            filledCopyRequest.templatePath.split('/').at(-1)?.replace(/\.(?:md|html?)$/i, '') ?? 'Template'
          }
          notebooks={notebooks}
          initialNotebookPath=""
          sourceFormat={filledCopyRequest.format}
          onClose={() => {
            setFilledCopyRequest(null);
            closeDialog();
          }}
          onCreate={async (path, format) => {
            const request = filledCopyRequest;
            const bridge = window.a11yNotebook?.vault;
            if (!request || !bridge) return;
            const content =
              request.format === format
                ? request.baked
                : convertNoteContent(request.baked, request.format, format, path);
            setVault(await bridge.createNote(path, content));
            await bridge.saveTemplateLink?.(path, request.templatePath)?.catch(() => undefined);
            setTemplateLinksByPath((current) => ({ ...current, [path]: request.templatePath }));
            delete templateFieldValuesRef.current[request.notePath];
            setFilledCopyRequest(null);
            await openEntry({ path, name: path.split('/').at(-1)!, kind: 'note', provenance: 'created' });
            setStatusMessage('Filled copy saved.');
          }}
        />
      ) : null}
      {quickTaskStep === 'library' && !securityLocked ? (
        <QuickTaskLibraryPicker
          libraries={recentLibraries}
          onPick={(path) => openLibrary(false, path)}
          onOpenLibrary={() => openLibrary(false)}
          onClose={() => setQuickTaskStep(null)}
        />
      ) : null}
      {quickTaskStep === 'task' && !securityLocked ? (
        <QuickTaskDialog
          notebookPath={quickTaskNotebookOpen}
          notebooks={
            quickTaskNotebookOpen || !vault
              ? undefined
              : flattenEntries(vault.entries)
                  .filter((entry) => entry.kind === 'notebook')
                  .map((entry) => ({ path: entry.path, name: entry.name }))
          }
          defaultNotebookPath={
            quickTaskNotebookOpen || !vault
              ? undefined
              : (() => {
                  const notebookPaths = flattenEntries(vault.entries)
                    .filter((entry) => entry.kind === 'notebook')
                    .map((entry) => entry.path);
                  // The most recent notebook is the last one recorded in
                  // settings; a deleted or renamed one falls back to the
                  // first notebook in the library. No notebooks at all
                  // leaves no default, so a destination must be picked.
                  return settings.lastNotebookPath && notebookPaths.includes(settings.lastNotebookPath)
                    ? settings.lastNotebookPath
                    : notebookPaths[0];
                })()
          }
          onCreate={async (text, notebookPath) => {
            const bridge = window.a11yNotebook?.vault;
            if (!bridge?.createTask || switchingRef.current) throw new Error('Task creation is unavailable.');
            setTasks(
              await bridge.createTask({
                notebookPath,
                text,
              }),
            );
            await refreshVault();
            const name = notebookPath
              ? findEntry(vault?.entries ?? [], notebookPath)?.name ?? notebookPath
              : vault?.name ?? 'the library';
            setStatusMessage(`Task created in ${name}.`);
          }}
          onClose={() => setQuickTaskStep(null)}
        />
      ) : null}
      {linkDialog && !securityLocked ? (
        <LinkDialog
          title={linkDialog.mode === 'add' ? 'Add link' : 'Edit link'}
          initialTitle={linkDialog.mode === 'edit' ? linkDialog.title : ''}
          initialUrl={linkDialog.mode === 'add' ? linkDialog.initialUrl : linkDialog.url}
          guidance={linkDialog.mode === 'add' ? linkDialog.guidance : undefined}
          submitLabel={linkDialog.mode === 'add' ? 'Add link' : 'Save changes'}
          onSubmit={async (title, url) => {
            const bridge = window.a11yNotebook?.vault;
            if (!bridge?.createLink || !bridge?.saveLink || switchingRef.current)
              throw new Error('Link saving is unavailable.');
            if (linkDialog.mode === 'add') {
              const created = await bridge.createLink({ title, url, notebookPath: linkDialog.notebookPath });
              setVault(created.vault);
              setTreeSelection(created.path);
              setStatusMessage(`Added link ${title}.`);
            } else {
              const saved = await bridge.saveLink({ path: linkDialog.path, title, url });
              setVault(saved.vault);
              setTreeSelection(saved.path);
              setStatusMessage(`Updated link ${title}.`);
            }
          }}
          onClose={() => setLinkDialog(null)}
        />
      ) : null}
      {transcriptionModelChoiceOpen ? (
        <TranscriptionModelDialog
          notice={transcriptionModelChoiceNotice ?? undefined}
          onDownload={(optionId) => void chooseTranscriptionModel(optionId)}
          onCancel={() => {
            dictationStartPendingRef.current = false;
            setTranscriptionModelChoiceNotice(null);
            setTranscriptionModelChoiceOpen(false);
          }}
        />
      ) : null}
      {dictationMicBlockedModel ? (
        <DictationMicBlockedDialog
          onRetry={() => {
            const modelId = dictationMicBlockedModel;
            setDictationMicBlockedModel(null);
            void chooseMicrophoneForDictation(modelId);
          }}
          onCancel={() => {
            setDictationMicBlockedModel(null);
            announceStatus('Dictation is off. The microphone is blocked.');
          }}
        />
      ) : null}
      {microphoneChoiceOpen ? (
        <MicrophoneSourceDialog
          devices={microphoneChoiceDevices}
          onChoose={(device) => {
            const modelId = dictationMicrophonePendingRef.current;
            dictationMicrophonePendingRef.current = null;
            setMicrophoneChoiceOpen(false);
            setMicrophoneChoiceDevices([]);
            // Best-effort save: a failed save only means asking again
            // next time; the microphone still works for this session.
            void persistSettings((prev) => ({
              ...prev,
              microphoneDeviceId: device.deviceId,
              microphoneDeviceLabel: device.label,
            }));
            if (modelId) void startDictation(modelId, device.deviceId);
          }}
          onCancel={() => {
            dictationMicrophonePendingRef.current = null;
            setMicrophoneChoiceOpen(false);
            setMicrophoneChoiceDevices([]);
            announceStatus('Dictation is off.');
          }}
        />
      ) : null}
      {dictationTranscribeFailed ? (
        <DictationTranscribeFailedDialog
          kind={dictationTranscribeFailed.kind}
          detail={dictationTranscribeFailed.detail}
          onRetry={retryDictationTranscription}
          onDiscard={discardDictationTranscription}
        />
      ) : null}
      {exportRequest ? (
        <ExportNoteDialog
          path={exportRequest.path}
          content={openNotes.find((note) => note.path === exportRequest.path)?.content ?? ''}
          sourceFormat={/\.html?$/i.test(exportRequest.path) ? 'html' : 'markdown'}
          protectedNote={exportRequest.protectedNote}
          onClose={() => setExportRequest(null)}
          onExport={async (format, protectedConsent) => {
            const bridge = window.a11yNotebook?.vault;
            if (!bridge?.exportNote) throw new Error('Note export is unavailable.');
            if (exportRequest.protectedNote && !protectedConsent)
              throw new Error('Explicit consent is required to export protected content.');
            const sourceFormat = /\.html?$/i.test(exportRequest.path) ? 'html' : 'markdown';
            const source =
              openNotes.find((note) => note.path === exportRequest.path)?.content ??
              (await bridge.readNote(exportRequest.path));
            const content =
              format === 'html'
                ? convertNoteContent(source, sourceFormat, 'html', exportRequest.path)
                : sourceFormat === 'html'
                  ? convertNoteContent(source, 'html', 'markdown', exportRequest.path)
                  : source;
            const result = await bridge.exportNote(exportRequest.path, format, content, protectedConsent);
            if (result.cancelled)
              setStatusMessage('Export cancelled. No file was created; the original note is unchanged.');
            else
              setStatusMessage(
                result.omittedImages
                  ? `Exported note. ${result.omittedImages} local image${result.omittedImages === 1 ? ' was' : 's were'} omitted.`
                  : `Exported ${format.toUpperCase()} copy. The original note is unchanged.`,
              );
          }}
        />
      ) : null}
      {!securityLocked && itemDialog ? (
        <ItemDialog
          request={itemDialog}
          notebooks={notebooks}
          onClose={() => setItemDialog(null)}
          onSubmit={submitItem}
        />
      ) : null}
      {!securityLocked && bookmarkNameRequest ? (
        <BookmarkNameDialog
          request={bookmarkNameRequest}
          onClose={closeBookmarkNameDialog}
          onSubmit={submitBookmarkName}
        />
      ) : null}
      {!securityLocked && organizeOpen && vault ? (
        <OrganizeLibraryDialog
          initialEntries={vault.entries}
          liveEntries={vault.entries}
          tasks={tasks}
          bookmarks={bookmarks}
          reminders={reminderState.reminders}
          links={links}
          hasUnsavedChanges={(path) =>
            openNotes.some(
              (note) =>
                (note.path === path || note.path.startsWith(`${path}/`)) && note.content !== note.saved,
            )
          }
          anyUnsavedChanges={() => openNotes.some((note) => note.content !== note.saved)}
          onClose={() => setOrganizeOpen(false)}
          onOpenEntry={(entry) => {
            organizeOpenedPathRef.current = entry.path;
            void openEntry(entry).catch(() => setStatusMessage('Could not open the selected file.'));
          }}
          onApplied={(ops, finalVault) => applyOrganizeResult(ops, finalVault, false)}
          onPartiallyApplied={(ops, finalVault) => applyOrganizeResult(ops, finalVault, true)}
          onVaultUpdated={setVault}
        />
      ) : null}
      {!securityLocked && propertiesPath && propertiesEntry ? (
        <ItemPropertiesDialog
          entry={propertiesEntry}
          livePath={propertiesPath}
          liveEntries={vault?.entries ?? []}
          tasks={tasks}
          bookmarks={bookmarks}
          reminders={reminderState.reminders}
          links={links}
          onClose={() => setPropertiesPath(null)}
        />
      ) : null}
      {!securityLocked && protectedRequest ? (
        <ProtectedItemDialog
          itemName={protectedRequest.targetName}
          blockingName={protectedRequest.blockingName}
          blockingIsTarget={protectedRequest.blockingIsTarget}
          action={protectedRequest.action}
          onUnprotect={handleProtectedUnprotect}
          onCancel={() => setProtectedRequest(null)}
        />
      ) : null}
      {switchingVault ? (
        <Modal
          title="Opening library"
          titleId="opening-vault-title"
          onClose={() => setStatusMessage('Wait for the folder selection or library initialization to finish.')}
        >
          <p>
            Choose a folder in the native dialog, or wait while it is opened. Editing is paused to protect your notes.
          </p>
        </Modal>
      ) : null}
      {!securityLocked && activeConflict && !itemDialog && !activeDialog ? (
        <ConflictDialog key={activeConflict.path} conflict={activeConflict} onResolve={resolveConflict} />
      ) : null}
      {deleteLibraryTarget ? (
        <DeleteLibraryDialog
          library={deleteLibraryTarget}
          permanent={deleteLibraryTarget.permanent}
          onCancel={() => setDeleteLibraryTarget(null)}
          onConfirm={() => void confirmDeleteLibrary()}
        />
      ) : null}
      {deleteGuard ? (
        <DeleteGuardDialog
          name={deleteGuard.name}
          kind={deleteGuard.kind}
          permanent={deleteGuard.permanent}
          taskCount={deleteGuard.taskCount}
          onCancel={() => setDeleteGuard(null)}
          onConfirm={() => {
            const { path, permanent } = deleteGuard;
            setDeleteGuard(null);
            void (permanent ? deleteEntryPermanently(path, false, true) : deleteEntry(path, false, true));
          }}
        />
      ) : null}
      {activeDialog === 'updates' ? (
        <UpdateDialog
          status={updater.status}
          announcement={updater.announcement}
          currentVersion={__APP_VERSION__}
          onDownload={updater.download}
          onInstallNow={updater.installNow}
          onRetry={updater.check}
          onClose={closeDialog}
        />
      ) : null}
    </div>
  );
}
