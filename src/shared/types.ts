export type AppMode = 'read-only' | 'edit';

export type FocusRegion = 'navigation' | 'main' | 'tabs' | 'right-pane' | 'status';

/** Anything the shell can programmatically move focus to. */
export type FocusTarget = FocusRegion | 'search';

export interface Vault {
  id: string;
  name: string;
  description: string;
}

export interface Notebook {
  id: string;
  name: string;
  documents: DocumentResource[];
}

export interface DocumentResource {
  id: string;
  title: string;
  summary: string;
  content: string;
}

export interface NoteItem {
  id: string;
  label: string;
  summary: string;
}

/** A Google link-pointer file picked for import, offered back as a link. */
export interface PointerImport {
  url: string;
  extension: '.gdoc' | '.gsheet' | '.gslides';
  guidance: string;
}

/**
 * A Google link-pointer file picked for import whose URL could not be read
 * from the file: the Add Link dialog is still offered, with the address
 * left for the user to paste.
 */
export interface PointerImportFailure {
  extension: '.gdoc' | '.gsheet' | '.gslides';
  guidance: string;
  reason: string;
  code?: string;
}

/** A filesystem entry returned to the renderer without exposing Node objects. */
export interface VaultEntry {
  name: string;
  path: string;
  kind: 'notebook' | 'note' | 'attachment' | 'link' | 'webpage';
  children?: VaultEntry[];
  /** Missing metadata and externally replaced files are conservatively unknown. */
  provenance?: 'created' | 'imported' | 'task' | 'unknown';
  /** True when a managed copy was made from this file; views hide it unless the user shows originals. */
  superseded?: boolean;
  /** True when the item is protected: renaming, moving, deleting, and editing are blocked until it is unprotected. */
  protected?: boolean;
  /** Creation time in milliseconds, from the filesystem birthtime; null or missing when the filesystem does not report one. */
  createdMs?: number | null;
  /**
   * Last-updated time in milliseconds, from the filesystem mtime;
   * null or missing when the filesystem does not report one. A
   * sub-section folder reports its own mtime (it moves when items
   * are added, removed, or renamed inside it, not when a contained
   * item is edited). An Alius record reports its original file's
   * mtime, falling back to the record's own when the original
   * cannot be found.
   */
  modifiedMs?: number | null;
  /** Absolute path of the original file, for Alius records only. */
  aliusTarget?: string;
  /** True when an Alius record's original file cannot be found. */
  aliusBroken?: boolean;
}

/** File details for the properties dialog, measured by the main process. */
export interface ItemStats {
  name: string;
  path: string;
  absolutePath: string;
  isDirectory: boolean;
  /** Creation time in milliseconds, or null when the filesystem does not report one. */
  createdMs: number | null;
  modifiedMs: number;
  /** Size in bytes; for notebooks, the sum of contained files. */
  size: number;
}

/** A library the user has opened before, offered in the recent-library picker. */
export interface RecentLibrary {
  path: string;
  name: string;
  lastOpenedAt: string;
}

/** Public view of the currently open local vault. */
export interface VaultInfo {
  name: string;
  path: string;
  entries: VaultEntry[];
}

/** A checkbox task parsed from Markdown or a semantic HTML checklist. */
export interface VaultTask {
  id: string;
  path: string;
  line?: number;
  taskId?: string;
  htmlTask?: boolean;
  revision?: string;
  remindAt?: string;
  text: string;
  complete: boolean;
  dueDate?: string;
  /** Optional due time, HH:mm, paired with dueDate. */
  dueTime?: string;
  /** A priority option value, lowercase single word, e.g. critical, high, medium, low, optional. */
  priority?: string;
}

export interface VaultCaptureResult {
  vault: VaultInfo;
  notePath: string;
  omittedImages: number;
}

/** One Markdown reference and its best-effort resolution in the open vault. */
export interface VaultLink {
  sourcePath: string;
  targetPath?: string;
  targetTitle: string;
  resolved: boolean;
  attachment: boolean;
  /** Target exactly as written in the source note (href or wiki text), for unresolved links. */
  writtenTarget?: string;
  /** Library-relative path the link points at, for unresolved links: where creating the note would repair it. */
  candidatePath?: string;
}

/** Current vault-wide forward links, backlinks, and unresolved references. */
export interface VaultLinkIndex {
  links: VaultLink[];
}

/** A user bookmark that points to a note in a local vault. */
/** A position inside a note that a bookmark points at, beyond the file itself. */
/** A page and the spot on it inside a PDF, like a position bookmark in a note. */
export type BookmarkAnchor =
  | { kind: 'heading'; text: string; occurrence: number }
  | { kind: 'offset'; offset: number }
  | { kind: 'page'; page: number; offset: number };

export interface VaultBookmark {
  id: string;
  path: string;
  title: string;
  created: string;
  anchor?: BookmarkAnchor;
  /** User-chosen name from the naming prompt; the sidebar shows this instead of title. */
  name?: string;
  /** Surrounding text at an offset anchor, stored at creation so the bookmark stays meaningful. */
  context?: string;
}

/**
 * A user favorite that points at any library item — notebook, sub-section,
 * note, file, template, link, spreadsheet, captured webpage, or a
 * cognitive-tool asset. Opening a favorite reuses the normal open path for
 * its target; a template favorite creates a new note from the template
 * instead of editing it. The keyboard slot is an Alt+digit (Alt+0..Alt+9)
 * stored on the record itself, not a registry command: more than ten
 * favorites are allowed and not every favorite needs a slot.
 */
export interface VaultFavorite {
  id: string;
  /** Library-relative path of the target; a notebook move rewrites the prefix. */
  path: string;
  kind: VaultEntry['kind'];
  /** Display name; defaults to the target's title at creation and is renamable. */
  name: string;
  /** Optional user note shown with the favorite in the list and Manage dialog. */
  note?: string;
  /** Keyboard slot such as 'Alt+3'; absent when the favorite has no shortcut. */
  shortcut?: string;
  /**
   * True when the user deliberately chose "No shortcut" for this
   * favorite (or had its slot moved to another favorite). Shortcut
   * backfill fills in favorites that never had a slot assigned, but
   * must never undo this explicit choice.
   */
  noShortcut?: boolean;
  /** Cognitive-tool asset type (for example 'grid' or 'flashcards') when the
   * target opens in the Assets workspace instead of the normal open path. */
  assetType?: string;
  order: number;
  created: string;
}

/** The last reading position in a document, used to resume where the reader stopped. */
export interface ReadingPosition {
  path: string;
  /** EPUB CFI for ePub documents; empty when only the section is known. */
  cfi?: string;
  sectionIndex?: number;
  /** Note reading position: text of the heading the reader had reached. */
  heading?: string;
  /** Zero-based occurrence among headings with the same text. */
  occurrence?: number;
  updated: string;
}

/** What a caller may save: an ePub CFI address or a note heading anchor. */
export type ReadingPositionInput =
  | { cfi: string; sectionIndex: number }
  | { heading: string; occurrence: number };
