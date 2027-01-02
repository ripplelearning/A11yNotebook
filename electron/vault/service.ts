// Filesystem-backed vault operations. This module stays in Electron's main process
// so untrusted renderer content never receives direct filesystem access.
import { copyFile, link, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { BookmarkAnchor, ItemStats, ReadingPosition, ReadingPositionInput, VaultBookmark, VaultEntry, VaultFavorite, VaultInfo, VaultLinkIndex } from '../../src/shared/types';
import {
  CITATION_SOURCE_TYPES,
  type BibliographyEntry,
} from '../../src/shared/citations';
import { cleanTaskLinks, dropMissingStableTaskLinks, migrateTaskLinks, cleanDismissedTaskAutoLinks, TASK_STORAGE_DIR, type TaskLink } from '../../src/shared/task-links';
import {
  cleanSyncState,
  pruneTombstones,
  sameAppointmentContent,
  type SyncStateFile,
} from '../../src/shared/calendar-sync';
import {
  cleanAppointments,
  migrateCalendarAppointments,
  type CalendarAppointment,
} from '../../src/shared/calendar';
import { sanitizeBookmarkAnchor } from '../../src/shared/bookmark-anchors';
import {
  backfillFavoriteShortcuts,
  isFavoriteShortcutSlot,
  nextAvailableFavoriteShortcut,
  nextFavoriteOrder,
  normalizeFavorite,
  validateFavoritesList,
} from '../../src/shared/favorites';
import { assetTypeIdForPath, libraryItemDisplayName } from '../../src/shared/assets';
import { parseFrontMatter } from '../../src/shared/front-matter';
import type { DocxStructure } from '../../src/shared/docx';
import { parseDocxStructure } from './docx-parser';
import type { SpreadsheetWorkbook } from '../../src/shared/spreadsheet';
import {
  blankSpreadsheetWorkbook,
  SPREADSHEET_MAX_CELLS,
  SPREADSHEET_MAX_COLUMNS,
  SPREADSHEET_MAX_ROWS,
} from '../../src/shared/spreadsheet';
import { normalizeSpreadsheetDropdowns } from '../../src/shared/spreadsheet-dropdowns';
import { parseXlsxWorkbook } from './xlsx-parser';
import { writeXlsxWorkbook, writeXlsxWorkbookFresh } from './xlsx-writer';
import { parseOdsWorkbook } from './ods-parser';
import { writeOdsWorkbook } from './ods-writer';
import { parseCsvWorkbook } from './csv-workbook';
import { writeCsvWorkbook } from './csv-writer';
import { parseXlsWorkbook } from './xls-reader';
import type { SlideDeck } from '../../src/shared/slides';
import { parsePptxDeck } from './pptx-parser';
import { parseOdpDeck } from './odp-parser';
import { buildVaultLinkIndex } from './links';
import {
  parseHtmlTasks,
  parseMarkdownTasks,
  toggleHtmlTask,
  updateHtmlTaskDueDate,
  updateHtmlTaskPriority,
  updateHtmlTaskSchedule,
  type TaskSchedule,
} from './tasks';
import type { VaultChangedEvent } from '../../src/shared/search';
import {
  checkedVaultPath,
  createSearchIndex,
  ensureMetadataDirectory,
  type SearchIndexProtectionAdapter,
} from './search';
import { createVaultWatcher } from './watcher';
import { readImport } from './import';
import { createProvenanceStore, type Provenance } from './provenance';
import { renameWithLockRetry } from './rename-retry';
import { createProtectionStore } from './protection';
import { createSupersededStore } from './superseded';
import { formatLinkFile, isAllowedLinkUrl, isLinkPath, linkFileName, parseLinkUrl } from '../../src/shared/links';
import { aliusFileName, formatAliusFile, isAliusPath, parseAliusTarget } from '../../src/shared/alius';
import { isWebpagePath } from '../../src/shared/webpage';
import { readAliusTargetBytes, validateAliusTarget, writeAliusTargetBytes } from './alius';
import {
  decryptLibraryFile,
  encryptLibraryFile,
  LIBRARY_CHUNK_SIZE,
  LIBRARY_CONTAINER_MAGIC,
  newLibraryFileId,
} from './library-crypto';
import type { LibraryEncryptionManifest, LibraryManifestFile } from './library-manifest';

/**
 * Bridge for whole-library encryption. The manifest is owned by the
 * caller (ipc persists it as library-encryption.json); the service
 * keeps the working copy and reports every mutation. The content key
 * is supplied lazily so it exists only while the library is unlocked.
 * When a manifest is present, note files are containers on disk and
 * plaintext in memory: reads fail closed for a listed path stored in
 * plaintext or an unlisted container, and every note write encrypts.
 */
export interface VaultLibraryEncryptionAdapter {
  manifest(): LibraryEncryptionManifest | null;
  contentKey(): Buffer | null;
  manifestChanged(manifest: LibraryEncryptionManifest): void;
}

function isNotePath(value: string) {
  return ['.md', '.html', '.htm', '.txt'].includes(path.extname(value).toLowerCase());
}

export class NoteReadSizeLimitError extends Error {
  constructor() {
    super('This note exceeds the safe reading size limit.');
    this.name = 'NoteReadSizeLimitError';
  }
}

function assertVisibleCreationPath(relative: string) {
  if (relative.split(/[\\/]/).some((part) => part.startsWith('.')))
    throw new Error('New library items cannot use hidden names beginning with a dot.');
}

/** Create an operations facade for one canonical vault folder. */
/**
 * Optional bridge to encrypted metadata protection for the two index
 * files this service writes directly. When a file is protected, the
 * service must not touch its plaintext path at all: reads come from
 * the adapter (errors propagate — a tampered protected store fails
 * closed rather than looking empty) and writes go through it.
 */
export interface VaultProtectedMetadataAdapter {
  isProtected(name: 'bookmarks.json' | 'favorites.json' | 'links.json' | 'bibliography.json' | 'task-links.json' | 'calendar.json' | 'calendar-sync.json'): boolean;
  read(name: 'bookmarks.json' | 'favorites.json' | 'links.json' | 'bibliography.json' | 'task-links.json' | 'calendar.json' | 'calendar-sync.json'): Promise<unknown>;
  write(
    name: 'bookmarks.json' | 'favorites.json' | 'links.json' | 'bibliography.json' | 'task-links.json' | 'calendar.json' | 'calendar-sync.json',
    value: unknown,
  ): Promise<void>;
  /** Optional bridge for the persisted search cache (see search.ts). */
  searchIndex?: SearchIndexProtectionAdapter;
}

export function createVaultService(
  vaultPath: string,
  onChanged?: (event: VaultChangedEvent) => void | Promise<void>,
  protectedMetadata?: VaultProtectedMetadataAdapter,
  libraryEncryption?: VaultLibraryEncryptionAdapter,
) {
  let root = '';
  let searchIndex: ReturnType<typeof createSearchIndex> | undefined;
  let watcher: Awaited<ReturnType<typeof createVaultWatcher>> | undefined;
  let watcherStart: Promise<void> = Promise.resolve();
  let disposed = false;
  let initialization: Promise<VaultInfo> | undefined;
  let noteWrites: Promise<unknown> = Promise.resolve();
  const provenance = createProvenanceStore({ resolveMetadata }, liveProvenanceIdentities);
  const protection = createProtectionStore({ resolveMetadata }, liveProtectionIdentities);
  const superseded = createSupersededStore({ resolveMetadata }, (absolute) => provenance.identity(absolute));
  let libraryManifest: LibraryEncryptionManifest | null = libraryEncryption?.manifest() ?? null;

  function requireLibraryContentKey(): Buffer {
    const key = libraryEncryption?.contentKey() ?? null;
    if (!key) throw new Error('Unlock the library to use whole-library encryption.');
    return key;
  }

  function isLibraryContainer(bytes: Buffer): boolean {
    return bytes.length >= LIBRARY_CONTAINER_MAGIC.length && bytes.subarray(0, 8).toString('ascii') === LIBRARY_CONTAINER_MAGIC;
  }

  function decodeFileBytes(relativePath: string, bytes: Buffer): Buffer {
    if (!libraryManifest) return bytes;
    const entry = libraryManifest.files[relativePath];
    if (isLibraryContainer(bytes)) {
      if (!entry) throw new Error('This file is encrypted but is not listed in the library encryption manifest.');
      return decryptLibraryFile(requireLibraryContentKey(), entry.fileId, bytes);
    }
    if (entry) throw new Error('This file should be encrypted but is stored in plaintext.');
    return bytes;
  }

  function decodeNoteBytes(relativePath: string, bytes: Buffer): string {
    return decodeFileBytes(relativePath, bytes).toString('utf8');
  }

  function libraryEncryptionCovers(relativePath: string): boolean {
    return Boolean(libraryManifest?.files[relativePath]);
  }

  function decryptSearchBytes(relativePath: string, bytes: Buffer): Buffer | null {
    if (!libraryManifest || !isLibraryContainer(bytes)) return null;
    const entry = libraryManifest.files[relativePath];
    if (!entry) return null;
    const key = libraryEncryption?.contentKey() ?? null;
    if (!key) return null;
    try {
      return decryptLibraryFile(key, entry.fileId, bytes);
    } catch {
      return null;
    }
  }

  function recordManifestEntry(relativePath: string, entry: LibraryManifestFile) {
    if (!libraryManifest) return;
    libraryManifest.files[relativePath] = entry;
    libraryEncryption?.manifestChanged(libraryManifest);
  }

  function fileIdFor(relativePath: string): string {
    return libraryManifest?.files[relativePath]?.fileId ?? newLibraryFileId();
  }

  async function liveProvenanceIdentities() {
    const identities = new Set<string>();
    async function collect(directory: string, prefix = '') {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (entry.isSymbolicLink() || (prefix === '' && entry.name.toLowerCase() === '.a11ynotebook')) continue;
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        try {
          const absolute = await resolveEntry(relative);
          if (entry.isDirectory()) await collect(absolute, relative);
          else if (entry.isFile()) {
            const identity = await provenance.identity(absolute);
            if (identity) identities.add(identity);
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }
    }
    await collect(root);
    return identities;
  }

  async function liveProtectionIdentities() {
    const identities = new Set<string>();
    async function collect(directory: string, prefix = '') {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        try {
          const absolute = await resolveEntry(relative);
          const identity = await protection.identity(absolute);
          if (identity) identities.add(identity);
          if (entry.isDirectory()) await collect(absolute, relative);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }
    }
    await collect(root);
    return identities;
  }

  function serializeNoteWrite<T>(operation: () => Promise<T>): Promise<T> {
    const result = noteWrites.then(operation);
    noteWrites = result.catch(() => undefined);
    return result;
  }

  /**
   * A dialog-created task note, as createTask writes it: one checkbox
   * line carrying a stable id, nothing else. Only that shape migrates;
   * anything the user wrote into the old Tasks notebook stays put.
   */
  function isDialogTaskNote(content: string): boolean {
    const lines = content.split(/\r?\n/);
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    return (
      lines.length === 1 &&
      /^[-*+]\s+\[[ xX]\]\s+\S.*<!--\s*a11y-task-id:[\w-]{8,80}\s*-->$/.test(lines[0])
    );
  }

  /**
   * One-time move of the 1.9.30 Tasks notebook into hidden task
   * storage. Runs on every library open but only moves files once:
   * each dialog-created task note is renamed into `.tasks/` (its
   * bookmarks, reading positions, calendar links, and task links follow
   * through migrateMoveMetadata), and the Tasks folder is removed when
   * nothing remains in it. A file that cannot be read or moved stays
   * where it is — still listed by getTasks — and the open never fails
   * because of this migration.
   */
  async function migrateTasksNotebook(): Promise<void> {
    let children;
    try {
      children = await readdir(await resolveEntry('Tasks'), { withFileTypes: true });
    } catch {
      return;
    }
    let moved = false;
    for (const child of children) {
      if (!child.isFile() || !isNotePath(child.name)) continue;
      const source = `Tasks/${child.name}`;
      let content: string;
      try {
        content = await readNote(source);
      } catch {
        continue;
      }
      if (!isDialogTaskNote(content)) continue;
      let destination = `${TASK_STORAGE_DIR}/${child.name}`;
      try {
        await lstat(await resolveEntry(destination, true));
        destination = `${TASK_STORAGE_DIR}/${child.name.replace(/(\.[^.]+)$/, `-${randomUUID()}$1`)}`;
        await lstat(await resolveEntry(destination, true));
        continue;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') continue;
      }
      try {
        await mkdir(await resolveEntry(TASK_STORAGE_DIR, true), { recursive: true });
        await rename(await resolveEntry(source), await resolveEntry(destination, true));
        await migrateMoveMetadata(source, destination);
        moved = true;
      } catch {
        continue;
      }
    }
    if (moved) await refreshSearchIndex().catch(() => undefined);
    try {
      const remaining = await readdir(await resolveEntry('Tasks'), { withFileTypes: true });
      if (remaining.length === 0) await rm(await resolveEntry('Tasks'), { recursive: true, force: true });
    } catch {
      // The folder stays when it still holds something, or when its
      // removal fails: it is harmless and getTasks still lists its tasks.
    }
  }

  function initialize(): Promise<VaultInfo> {
    if (disposed) return Promise.reject(new Error('This library is closed.'));
    if (initialization) return initialization;
    initialization = (async () => {
      root = await realpath(vaultPath);
      const stat = await lstat(root);
      if (!stat.isDirectory()) throw new Error('Library must be a folder.');
      await ensureMetadataDirectory(root);
      searchIndex = createSearchIndex(root, {
        ...(protectedMetadata?.searchIndex ?? {
          isProtected: () => false,
          read: async () => null,
          write: async () => undefined,
        }),
        decryptBytes: (relativePath, bytes) => decryptSearchBytes(relativePath, bytes),
      });
      await searchIndex.initialize();
      if (onChanged) await startWatcher(onChanged);
      await migrateTasksNotebook().catch(() => undefined);
      return getVault();
    })().catch(async (error: unknown) => {
      await watcher?.dispose();
      await searchIndex?.dispose();
      searchIndex = undefined;
      root = '';
      initialization = undefined;
      throw error;
    });
    return initialization;
  }

  async function refreshSearchIndex() {
    if (!searchIndex || disposed) throw new Error('Open a library first.');
    await searchIndex.refresh();
  }

  async function search(query: unknown) {
    if (!searchIndex || disposed) throw new Error('Open a library first.');
    return searchIndex.search(query);
  }

  async function getTags(notebook?: string): Promise<string[]> {
    if (!searchIndex || disposed) throw new Error('Open a library first.');
    return searchIndex.getTags(notebook);
  }

  /**
   * The tags one file itself carries, before any sidecar change:
   * what the metadata dialog can offer for removal.
   */
  async function getFileTags(relative: string): Promise<string[]> {
    if (!searchIndex || disposed) throw new Error('Open a library first.');
    return searchIndex.getFileTags(relative);
  }

  /**
   * Library front-matter index for metadata suggestions: every field name
   * used by Markdown/text notes, with the values used for it. Grouped
   * case-insensitively with deterministic display casing, values sorted,
   * capped so the payload stays small. Unreadable or unsupported notes
   * are skipped; HTML notes have no front matter and are excluded.
   */
  async function getFrontMatterIndex(): Promise<Record<string, string[]>> {
    const notes: string[] = [];
    const collect = (entries: VaultEntry[]) =>
      entries.forEach((entry) => {
        if (entry.kind === 'note' && /\.(?:md|txt)$/i.test(entry.path)) notes.push(entry.path);
        if (entry.children) collect(entry.children);
      });
    collect((await getVault()).entries);
    const grouped = new Map<string, { displays: Set<string>; values: Map<string, string> }>();
    await Promise.all(
      notes.map(async (notePath) => {
        let content: string;
        try {
          content = await readNote(notePath);
        } catch {
          return;
        }
        const document = parseFrontMatter(content);
        if (!document.supported) return;
        for (const field of document.entries) {
          const lowered = field.key.toLowerCase();
          let group = grouped.get(lowered);
          if (!group) {
            group = { displays: new Set<string>(), values: new Map<string, string>() };
            grouped.set(lowered, group);
          }
          group.displays.add(field.key);
          const values = field.kind === 'list' ? field.items : [field.value];
          for (const value of values) {
            if (!value) continue;
            const valueLowered = value.toLowerCase();
            if (!group.values.has(valueLowered)) group.values.set(valueLowered, value);
          }
        }
      }),
    );
    const index: Record<string, string[]> = {};
    for (const key of [...grouped.keys()].sort().slice(0, 500)) {
      const group = grouped.get(key);
      if (!group) continue;
      // Deterministic display casing regardless of scan completion order.
      const display = [...group.displays].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0];
      index[display] = [...group.values.values()].sort((a, b) => a.localeCompare(b)).slice(0, 50);
    }
    return index;
  }

  function startWatcher(
    callback: (event: VaultChangedEvent) => void | Promise<void>,
    onError?: (error: unknown) => void,
  ): Promise<void> {
    if (!searchIndex || disposed) return Promise.reject(new Error('Open a library first.'));
    if (typeof callback !== 'function') return Promise.reject(new Error('A change callback is required.'));
    if (onError !== undefined && typeof onError !== 'function')
      return Promise.reject(new Error('Invalid watcher error callback.'));
    const next = watcherStart.then(async () => {
      if (disposed) return;
      await watcher?.dispose();
      watcher = await createVaultWatcher(
        root,
        async (event) => {
          await refreshSearchIndex();
          if (!disposed) await callback(event);
        },
        { onError },
      );
    });
    watcherStart = next.catch(() => undefined);
    return next;
  }

  async function dispose() {
    disposed = true;
    await initialization?.catch(() => undefined);
    await watcherStart;
    await watcher?.dispose();
    await noteWrites;
    await provenance.flush();
    await searchIndex?.dispose();
    root = '';
  }

  async function resolveMetadata(name: string, allowMissing = false): Promise<string> {
    if (!root || disposed) throw new Error('Open a library first.');
    if (typeof name !== 'string' || !name || name === '.' || name === '..' || /[\\/\0:]/.test(name)) {
      throw new Error('Enter a valid metadata filename without folder separators.');
    }
    await ensureMetadataDirectory(root);
    return checkedVaultPath(root, `.a11ynotebook/${name}`, allowMissing);
  }

  async function resolveEntry(relativePath: string, allowMissing = false) {
    if (!root || disposed) throw new Error('Open a library first.');
    if (
      typeof relativePath !== 'string' ||
      !relativePath ||
      path.isAbsolute(relativePath) ||
      path.win32.isAbsolute(relativePath) ||
      relativePath.split(/[\\/]/).some((part) => part === '..' || part === '.' || part === '') ||
      relativePath.split(/[\\/]/)[0].toLowerCase() === '.a11ynotebook'
    ) {
      throw new Error('The requested path is not valid inside this library.');
    }
    return checkedVaultPath(root, relativePath, allowMissing);
  }

  async function validatePdfAnnotationDocument(relativePath: string) {
    // An Alius record is validated against its original: the annotation
    // itself stays keyed by the record path in the annotation store.
    const { effectivePath, isAlius } = await effectiveContentPath(relativePath);
    if (!/\.pdf$/i.test(effectivePath)) throw new Error('PDF annotations require a PDF document.');
    const absolute = isAlius ? effectivePath : await resolveEntry(relativePath);
    const stat = await lstat(absolute);
    if (!stat.isFile()) throw new Error('Annotations require a document file.');
    const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const openedStat = await file.stat();
      if (!openedStat.isFile()) throw new Error('Annotations require a document file.');
      if (/\.pdf$/i.test(effectivePath)) {
        const header = Buffer.alloc(1024);
        const { bytesRead } = await file.read(header, 0, header.length, 0);
        if (!header.subarray(0, bytesRead).includes(Buffer.from('%PDF-')))
          throw new Error('Annotations require an unprotected PDF document.');
        if (openedStat.size > 40 * 1024 * 1024) throw new Error('This PDF is too large to annotate.');
        const bytes = await file.readFile();
        if (bytes.length > 40 * 1024 * 1024) throw new Error('This PDF is too large to annotate.');
        const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
        const loadingTask = getDocument({
          data: new Uint8Array(bytes),
          useSystemFonts: false,
          enableXfa: false,
          verbosity: 0,
        });
        try {
          const document = await loadingTask.promise;
          if ((await document.getPermissions()) !== null)
            throw new Error('Annotations are unavailable for protected content.');
        } catch (error) {
          if (error instanceof Error && error.name === 'PasswordException')
            throw new Error('Annotations are unavailable for protected content.');
          throw error;
        } finally {
          await loadingTask.destroy();
        }

        return;
      }
    } finally {
      await file.close();
    }
  }

  async function validateDocxAnnotationDocument(relativePath: string) {
    const { effectivePath, isAlius } = await effectiveContentPath(relativePath);
    if (!/\.docx$/i.test(effectivePath)) throw new Error('DOCX annotations require a Word document.');
    const absolute = isAlius ? effectivePath : await resolveEntry(relativePath);
    const stat = await lstat(absolute);
    if (!stat.isFile()) throw new Error('Annotations require a document file.');
    // The reader's bounded parser is the structural gate: a file it
    // cannot parse renders no blocks, so no anchor can be created or
    // resolved against it.
    await readDocxStructure(relativePath);
  }

  async function validateEpubAnnotationDocument(relativePath: string) {
    const { effectivePath, isAlius } = await effectiveContentPath(relativePath);
    if (!/\.epub$/i.test(effectivePath)) throw new Error('ePub annotations require an ePub book.');
    const absolute = isAlius ? effectivePath : await resolveEntry(relativePath);
    const stat = await lstat(absolute);
    if (!stat.isFile()) throw new Error('Annotations require a document file.');
    const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const header = Buffer.alloc(4);
      const { bytesRead } = await file.read(header, 0, header.length, 0);
      // An ePub is a ZIP archive; anything else (including encrypted
      // Office-style containers) cannot be opened by the reader.
      if (bytesRead < 2 || header[0] !== 0x50 || header[1] !== 0x4b)
        throw new Error('Annotations require an unprotected ePub book.');
    } finally {
      await file.close();
    }
  }

  async function readDocxStructure(relativePath: string): Promise<DocxStructure> {
    const { effectivePath, isAlius } = await effectiveContentPath(relativePath);
    if (!/\.docx$/i.test(effectivePath)) throw new Error('DOCX reading requires a .docx document.');
    const absolute = isAlius ? effectivePath : await resolveEntry(relativePath);
    const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 40 * 1024 * 1024) {
        throw new Error('This DOCX exceeds the 40 MiB archive limit.');
      }
      // An Alius target is never library-encrypted, so its bytes are
      // read raw; a library file is decrypted by relative path.
      const bytes = isAlius ? await file.readFile() : decodeFileBytes(relativePath, await file.readFile());
      if (bytes.length > 40 * 1024 * 1024) throw new Error('This DOCX exceeds the 40 MiB archive limit.');
      const structure = parseDocxStructure(bytes);
      if (disposed || !root) throw new Error('This library is closed.');
      return structure;
    } finally {
      await file.close();
    }
  }

  async function readVaultFileBytes(relativePath: string, label: string): Promise<Buffer> {
    const absolute = await resolveEntry(relativePath);
    const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 40 * 1024 * 1024) {
        throw new Error(`This ${label} exceeds the 40 MiB file limit.`);
      }
      const bytes = decodeFileBytes(relativePath, await file.readFile());
      if (bytes.length > 40 * 1024 * 1024) throw new Error(`This ${label} exceeds the 40 MiB file limit.`);
      if (disposed || !root) throw new Error('This library is closed.');
      return bytes;
    } finally {
      await file.close();
    }
  }

  function validateSpreadsheetWorkbook(value: unknown): SpreadsheetWorkbook {
    if (typeof value !== 'object' || value === null) throw new Error('Spreadsheet data is invalid.');
    const workbook = value as SpreadsheetWorkbook;
    if (!['xlsx', 'ods', 'csv', 'xls'].includes(workbook.sourceFormat)) {
      throw new Error('Spreadsheet data is invalid.');
    }
    if (!Array.isArray(workbook.sheets) || !workbook.sheets.length || workbook.sheets.length > 100) {
      throw new Error('Spreadsheet data is invalid.');
    }
    if (workbook.dropdownsInFile !== undefined && typeof workbook.dropdownsInFile !== 'boolean') {
      throw new Error('Spreadsheet data is invalid.');
    }
    let cells = 0;
    for (const sheet of workbook.sheets) {
      if (typeof sheet.name !== 'string' || !Array.isArray(sheet.rows) || sheet.rows.length > SPREADSHEET_MAX_ROWS) {
        throw new Error('Spreadsheet data is invalid.');
      }
      // Dropdown definitions are normalized (legacy option arrays
      // migrate, blanks become Select) rather than trusted as sent;
      // preserved validation fragments are capped and shape-checked
      // here, and again by the writers before re-emitting them.
      sheet.dropdowns = normalizeSpreadsheetDropdowns(sheet.dropdowns);
      if (sheet.preservedValidations !== undefined) {
        if (
          !Array.isArray(sheet.preservedValidations) ||
          sheet.preservedValidations.length > 1000 ||
          sheet.preservedValidations.some(
            (fragment) => typeof fragment !== 'string' || fragment.length > 20000 || fragment.includes('<!'),
          )
        ) {
          throw new Error('Spreadsheet data is invalid.');
        }
      }
      for (const row of sheet.rows) {
        if (!Array.isArray(row) || row.length > SPREADSHEET_MAX_COLUMNS) throw new Error('Spreadsheet data is invalid.');
        for (const cell of row) {
          if (typeof cell !== 'object' || cell === null || typeof cell.text !== 'string') {
            throw new Error('Spreadsheet data is invalid.');
          }
          if (
            cell.validationName !== undefined &&
            (typeof cell.validationName !== 'string' || cell.validationName.length > 200)
          ) {
            throw new Error('Spreadsheet data is invalid.');
          }
          cells += 1;
          if (cells > SPREADSHEET_MAX_CELLS) throw new Error('Spreadsheet data is invalid.');
        }
      }
    }
    return workbook;
  }

  async function readSpreadsheet(relativePath: string): Promise<SpreadsheetWorkbook> {
    const { effectivePath, isAlius } = await effectiveContentPath(relativePath);
    const read = (label: string) =>
      isAlius ? readAliusTargetBytes(effectivePath, label) : readVaultFileBytes(relativePath, label);
    if (/\.xlsx$/i.test(effectivePath) || /\.a11ysheet$/i.test(effectivePath)) {
      return parseXlsxWorkbook(await read('XLSX'));
    }
    if (/\.ods$/i.test(effectivePath)) {
      return parseOdsWorkbook(await read('ODS'));
    }
    if (/\.csv$/i.test(effectivePath)) {
      const text = (await read('CSV')).toString('utf8');
      const name = effectivePath.split(/[\\/]/).at(-1)?.replace(/\.csv$/i, '') || 'Sheet';
      return parseCsvWorkbook(text, name);
    }
    if (/\.xls$/i.test(effectivePath)) {
      return parseXlsWorkbook(await read('XLS'));
    }
    throw new Error('Spreadsheet reading requires an .xlsx, .ods, .csv, or .xls file.');
  }

  async function readSlideDeck(relativePath: string): Promise<SlideDeck> {
    const { effectivePath, isAlius } = await effectiveContentPath(relativePath);
    const read = (label: string) =>
      isAlius ? readAliusTargetBytes(effectivePath, label) : readVaultFileBytes(relativePath, label);
    if (/\.pptx$/i.test(effectivePath)) {
      return parsePptxDeck(await read('PPTX'));
    }
    if (/\.odp$/i.test(effectivePath)) {
      return parseOdpDeck(await read('ODP'));
    }
    throw new Error('Slide reading requires a .pptx or .odp file.');
  }

  async function saveSpreadsheet(relativePath: string, value: unknown): Promise<void> {
    const workbook = validateSpreadsheetWorkbook(value);
    const { effectivePath, isAlius } = await effectiveContentPath(relativePath);
    const originalBytes = isAlius
      ? await readAliusTargetBytes(effectivePath, 'spreadsheet')
      : await readVaultFileBytes(relativePath, 'spreadsheet');
    let bytes: Buffer;
    if (/\.xlsx$/i.test(effectivePath) || /\.a11ysheet$/i.test(effectivePath)) {
      if (workbook.sourceFormat !== 'xlsx') throw new Error('This spreadsheet is not an .xlsx file.');
      bytes = writeXlsxWorkbook(originalBytes, workbook);
    } else if (/\.ods$/i.test(effectivePath)) {
      if (workbook.sourceFormat !== 'ods') throw new Error('This spreadsheet is not an .ods file.');
      bytes = writeOdsWorkbook(originalBytes, workbook);
    } else if (/\.csv$/i.test(effectivePath)) {
      if (workbook.sourceFormat !== 'csv') throw new Error('This spreadsheet is not a .csv file.');
      bytes = Buffer.from(writeCsvWorkbook(workbook), 'utf8');
    } else {
      throw new Error('Spreadsheet saving requires an .xlsx, .ods, or .csv file.');
    }
    // A spreadsheet save has no expected-content guard (library files
    // do not have one either); the write goes back to the original.
    if (isAlius) await writeAliusTargetBytes(effectivePath, bytes);
    else await rewriteRawBytes(relativePath, bytes);
    await refreshSearchIndex();
  }

  async function saveSpreadsheetAsXlsx(relativePath: string, value: unknown): Promise<string> {
    const workbook = validateSpreadsheetWorkbook(value);
    const { effectivePath } = await effectiveContentPath(relativePath);
    if (!/\.xls$/i.test(effectivePath)) throw new Error('Save as .xlsx requires an .xls file.');
    if (workbook.sourceFormat !== 'xls') throw new Error('This spreadsheet is not an .xls file.');
    const bytes = writeXlsxWorkbookFresh(workbook);
    const directory = path.posix.dirname(relativePath);
    // The new .xlsx lives in the library beside the record, named after
    // the original (for an Alius) or the library file itself.
    const base = effectivePath.split(/[\\/]/).at(-1)?.replace(/\.xls$/i, '') ?? '';
    let candidate = path.posix.join(directory, `${base}.xlsx`);
    for (let attempt = 2; attempt <= 100; attempt += 1) {
      try {
        await resolveEntry(candidate);
        candidate = path.posix.join(directory, `${base} ${attempt}.xlsx`);
      } catch {
        break;
      }
    }
    await createDocument(candidate, bytes, 'created');
    await refreshSearchIndex();
    return candidate;
  }

  async function scanDirectory(
    absolutePath: string,
    relativePath: string,
    origins: Awaited<ReturnType<typeof provenance.snapshot>>,
    supersededRecords: Awaited<ReturnType<typeof superseded.snapshot>>,
    live: Set<string>,
    protectionRecords: Awaited<ReturnType<typeof protection.snapshot>>,
  ): Promise<VaultEntry[]> {
    const entries = await readdir(absolutePath, { withFileTypes: true });
    const result: VaultEntry[] = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === '.a11ynotebook' || entry.name.startsWith('.')) continue;
      const childRelative = relativePath ? `${relativePath}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) continue;
      const childPath = await resolveEntry(childRelative);
      if (entry.isDirectory()) {
        const dirIdentity = await protection.identity(childPath);
        // The Date Created column reads this birthtime: a missing or
        // zero birthtime stays unset, and the grid shows "Unknown".
        const dirStat = await lstat(childPath).catch(() => null);
        const createdMs = dirStat && dirStat.birthtimeMs > 0 ? dirStat.birthtimeMs : null;
        // The Last Updated column reads this mtime. A sub-section
        // folder reports its own mtime: it moves when items are
        // added, removed, or renamed inside it, not when a contained
        // item is edited.
        const modifiedMs = dirStat && dirStat.mtimeMs > 0 ? dirStat.mtimeMs : null;
        result.push({
          name: entry.name,
          path: childRelative,
          kind: 'notebook',
          ...(dirIdentity && dirIdentity in protectionRecords ? { protected: true } : {}),
          ...(createdMs !== null ? { createdMs } : {}),
          ...(modifiedMs !== null ? { modifiedMs } : {}),
          children: await scanDirectory(childPath, childRelative, origins, supersededRecords, live, protectionRecords),
        });
      } else if (entry.isFile()) {
        const isNote = isNotePath(entry.name);
        const isLink = isLinkPath(entry.name);
        const isAlius = isAliusPath(entry.name);
        const isWebpage = isWebpagePath(entry.name);
        const origin = await provenance.get(childPath, origins);
        const fileIdentity = await provenance.identity(childPath);
        if (fileIdentity) live.add(fileIdentity);
        const fileStat = await lstat(childPath).catch(() => null);
        const createdMs = fileStat && fileStat.birthtimeMs > 0 ? fileStat.birthtimeMs : null;
        const modifiedMs = fileStat && fileStat.mtimeMs > 0 ? fileStat.mtimeMs : null;
        const record: VaultEntry = {
          name: entry.name,
          path: childRelative,
          kind: isAlius || isLink ? 'link' : isWebpage ? 'webpage' : isNote ? 'note' : 'attachment',
          ...(origin ? { provenance: origin } : {}),
          ...(fileIdentity && fileIdentity in supersededRecords ? { superseded: true } : {}),
          ...(fileIdentity && fileIdentity in protectionRecords ? { protected: true } : {}),
          ...(createdMs !== null ? { createdMs } : {}),
          ...(modifiedMs !== null ? { modifiedMs } : {}),
        };
        if (isAlius) {
          // Resolve the original for the grid (Type "Alius", broken
          // state). A record that cannot be read leaves the fields
          // unset; opening it reports the problem instead of breaking
          // the whole library view.
          try {
            const resolved = await readAliusRecord(childRelative);
            if (resolved) {
              record.aliusTarget = resolved.target;
              let targetStat: Awaited<ReturnType<typeof lstat>> | null = null;
              try {
                targetStat = await lstat(resolved.target);
              } catch {
                targetStat = null;
              }
              record.aliusBroken = !targetStat || !targetStat.isFile() || targetStat.isSymbolicLink();
              // Last Updated for an Alius record is the original
              // file's mtime — when the thing it points at last
              // changed. A broken record keeps the record's own
              // mtime set above.
              if (!record.aliusBroken && targetStat && targetStat.mtimeMs > 0) {
                record.modifiedMs = targetStat.mtimeMs;
              }
            }
          } catch {
            // Unreadable record: no target, not marked broken.
          }
        }
        result.push(record);
      }
    }
    return result;
  }

  async function getVault(): Promise<VaultInfo> {
    if (!root || disposed) throw new Error('Open a library first.');
    const live = new Set<string>();
    let records = await superseded.snapshot();
    let entries = await scanDirectory(
      root,
      '',
      await provenance.snapshot(),
      records,
      live,
      await protection.snapshot(),
    );
    // Pruning here is what restores an original after its copy is deleted,
    // in the app or outside it: a record whose copy is gone no longer hides.
    // When pruning drops anything, rescan so the returned entries already
    // reflect the restored original instead of one refresh later. A
    // corrupt sidecar must not break vault reads, so a failed prune is
    // ignored here; the scan above already treated it as no records.
    let pruned = false;
    try {
      pruned = await superseded.prune(live);
    } catch {
      pruned = false;
    }
    if (pruned) {
      records = await superseded.snapshot();
      entries = await scanDirectory(root, '', await provenance.snapshot(), records, new Set<string>(), await protection.snapshot());
    }
    return {
      name: path.basename(root),
      path: root,
      entries,
    };
  }

  async function readNote(relativePath: string, maximumBytes?: number) {
    const aliusTarget = await requireAliusTarget(relativePath);
    if (aliusTarget) {
      if (!isNotePath(aliusTarget)) throw new Error('Only Markdown, HTML, and plain-text notes can be edited.');
      return readAliusNoteText(aliusTarget, maximumBytes);
    }
    const target = await resolveEntry(relativePath);
    if (!isNotePath(target)) throw new Error('Only Markdown, HTML, and plain-text notes can be edited.');
    if (maximumBytes === undefined) return decodeNoteBytes(relativePath, await readFile(target));
    const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await file.stat();
      if (!stat.isFile()) throw new Error('Notes must be regular files.');
      // A container is slightly larger than its plaintext; allow the
      // container overhead on top of the plaintext limit and enforce
      // the limit on the decoded text.
      const overhead = libraryManifest
        ? 16 * 1024 + Math.ceil(maximumBytes / LIBRARY_CHUNK_SIZE) * 32
        : 0;
      if (stat.size > maximumBytes + overhead) throw new NoteReadSizeLimitError();
      const bytes = Buffer.alloc(Math.min(stat.size + 1, maximumBytes + overhead + 1));
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      if (length > maximumBytes + overhead) throw new NoteReadSizeLimitError();
      if (length > stat.size) throw new Error('The note changed while reading. Reopen it.');
      const text = decodeNoteBytes(relativePath, bytes.subarray(0, length));
      if (Buffer.byteLength(text, 'utf8') > maximumBytes) throw new NoteReadSizeLimitError();
      return text;
    } finally {
      await file.close();
    }
  }

  async function replaceNote(
    relativePath: string,
    content: string,
    expectedContent?: string,
    assertCurrent?: () => void,
  ) {
    const target = await resolveEntry(relativePath);
    const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
    try {
      const stat = await lstat(target);
      let outgoing: string | Buffer = content;
      let manifestEntry: LibraryManifestFile | null = null;
      if (libraryManifest) {
        const fileId = fileIdFor(relativePath);
        const container = encryptLibraryFile(
          requireLibraryContentKey(),
          fileId,
          Buffer.from(content, 'utf8'),
        );
        outgoing = container;
        manifestEntry = {
          fileId,
          plainLength: Buffer.byteLength(content, 'utf8'),
          containerLength: container.length,
        };
      }
      await writeFile(temporary, outgoing, { flag: 'wx', mode: stat.mode & 0o777 });
      await resolveEntry(path.relative(root, temporary));
      await resolveEntry(relativePath);
      if (expectedContent !== undefined && decodeNoteBytes(relativePath, await readFile(target)) !== expectedContent)
        throw new Error('Note changed on disk. Resolve the conflict before saving.');
      const retirePrevious = await preserveProvenance(relativePath, temporary, assertCurrent);
      // Rename over the existing file: on Windows a momentary lock
      // (indexer, antivirus, sync client) refuses this with EPERM/
      // EBUSY, so retry lock errors briefly instead of failing the
      // save (see rename-retry.ts).
      await renameWithLockRetry(temporary, target, assertCurrent);
      if (manifestEntry) recordManifestEntry(relativePath, manifestEntry);
      await retirePrevious().catch(() => undefined);
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  /**
   * Replace a managed document's bytes in place: the OCR save path for a
   * managed PDF or ePub. Same staging, provenance, and whole-library
   * encryption behavior as replaceNote, but for binary content — the
   * note-path restriction does not apply (documents are not notes), and
   * only .pdf and .epub files are accepted. An Alius never reaches here:
   * the OCR save handler copies an Alius instead of touching its
   * original, so a record path is rejected as well.
   */
  async function replaceDocumentBytes(
    relativePath: string,
    content: Buffer,
    assertCurrent?: () => void,
  ): Promise<void> {
    if (!/\.(pdf|epub)$/i.test(relativePath)) {
      throw new Error('Only PDF and ePub files can be updated in place.');
    }
    if (isAliusPath(relativePath)) {
      throw new Error('An Alius is never updated in place.');
    }
    const target = await resolveEntry(relativePath);
    const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
    try {
      const stat = await lstat(target);
      if (!stat.isFile()) throw new Error('Only regular files can be updated in place.');
      let outgoing: Buffer = content;
      let manifestEntry: LibraryManifestFile | null = null;
      if (libraryManifest) {
        const fileId = fileIdFor(relativePath);
        const container = encryptLibraryFile(requireLibraryContentKey(), fileId, content);
        outgoing = container;
        manifestEntry = {
          fileId,
          plainLength: content.length,
          containerLength: container.length,
        };
      }
      await writeFile(temporary, outgoing, { flag: 'wx', mode: stat.mode & 0o777 });
      await resolveEntry(path.relative(root, temporary));
      await resolveEntry(relativePath);
      const retirePrevious = await preserveProvenance(relativePath, temporary, assertCurrent);
      // Rename over the existing file: on Windows a momentary lock
      // (indexer, antivirus, sync client) refuses this with EPERM/
      // EBUSY, so retry lock errors briefly instead of failing the
      // save (see rename-retry.ts).
      await renameWithLockRetry(temporary, target, assertCurrent);
      if (manifestEntry) recordManifestEntry(relativePath, manifestEntry);
      await retirePrevious().catch(() => undefined);
      await refreshSearchIndex();
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  function saveNote(
    relativePath: string,
    content: string,
    expectedContent?: string,
    assertCurrent?: () => void,
  ): Promise<void> {
    return serializeNoteWrite(async () => {
      if (typeof content !== 'string') throw new Error('Note content must be text.');
      if (expectedContent !== undefined && typeof expectedContent !== 'string')
        throw new Error('Expected note content must be text.');
      const aliusTarget = await requireAliusTarget(relativePath);
      if (aliusTarget) {
        if (!isNotePath(aliusTarget)) throw new Error('Only Markdown, HTML, and plain-text notes can be edited.');
        await saveAliusNoteText(aliusTarget, content, expectedContent);
        await refreshSearchIndex();
        await pruneLinksForSavedNote(relativePath, content).catch(() => undefined);
        return;
      }
      if (!isNotePath(relativePath)) throw new Error('Only Markdown, HTML, and plain-text notes can be edited.');
      let target: string;
      try {
        target = await resolveEntry(relativePath);
        await mkdir(path.dirname(target), { recursive: true });
        if (expectedContent !== undefined && decodeNoteBytes(relativePath, await readFile(target)) !== expectedContent) {
          throw new Error('Note changed on disk. Resolve the conflict before saving.');
        }
      } catch (error) {
        if (expectedContent !== undefined && (error as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new Error('Note changed on disk. Resolve the conflict before saving.');
        }
        throw error;
      }
      await replaceNote(relativePath, content, expectedContent, assertCurrent);
      await refreshSearchIndex();
      // Prune links to stable-id tasks this save just removed. Best
      // effort: a cleanup failure must not fail a note save that
      // already succeeded.
      await pruneLinksForSavedNote(relativePath, content).catch(() => undefined);
    });
  }

  async function createFolder(relativePath: string) {
    assertVisibleCreationPath(relativePath);
    const target = await resolveEntry(relativePath, true);
    await mkdir(target);
    await refreshSearchIndex();
    return getVault();
  }

  async function preserveProvenance(relativePath: string, staging: string, assertCurrent?: () => void) {
    const original = await resolveEntry(relativePath);
    const previousIdentity = await provenance.identity(original);
    const sharedIdentity = (await lstat(original)).nlink > 1;
    const origin = await provenance.get(original, undefined, true);
    await resolveEntry(path.relative(root, staging));
    if (origin) await provenance.record(staging, origin, assertCurrent);
    return async () => {
      if (sharedIdentity) await provenance.prune(assertCurrent);
      else if (previousIdentity) await provenance.forget([previousIdentity], assertCurrent);
    };
  }

  async function adoptEncryptedNote(relativePath: string, expectedCiphertext: string, assertCurrent: () => void) {
    assertCurrent();
    assertVisibleCreationPath(relativePath);
    const absolute = await resolveEntry(relativePath);
    if (!isNotePath(relativePath)) throw new Error('Only encrypted Markdown and HTML notes can be recovered.');
    const identity = await provenance.identity(absolute);
    if (!identity) throw new Error('This filesystem cannot reliably identify the encrypted note for managed recovery.');
    const adoptedStat = await lstat(absolute);
    if (!adoptedStat.isFile() || adoptedStat.size > 40 * 1024 * 1024)
      throw new Error('The encrypted note changed. Retry recovery.');
    if (decodeNoteBytes(relativePath, await readFile(absolute)) !== expectedCiphertext)
      throw new Error('The encrypted note changed. Retry recovery.');
    assertCurrent();
    await provenance.record(absolute, 'imported', assertCurrent, identity);
    const view = await getVault();
    assertCurrent();
    return view;
  }

  type DocumentCommitted = (absolute: string, identity: { dev: number | bigint; ino: number | bigint }) => void;

  function createDocument(
    relativePath: string,
    content: string | Buffer,
    origin: Provenance,
    assertCurrent: (() => void) | undefined,
    onCommitted: DocumentCommitted | undefined,
    options: { deferRefresh: true; hidden?: boolean },
  ): Promise<void>;
  function createDocument(
    relativePath: string,
    content: string | Buffer,
    origin: Provenance,
    assertCurrent?: () => void,
    onCommitted?: DocumentCommitted,
    options?: { deferRefresh?: false; hidden?: boolean },
  ): Promise<VaultInfo>;
  async function createDocument(
    relativePath: string,
    content: string | Buffer,
    origin: Provenance,
    assertCurrent?: () => void,
    onCommitted?: DocumentCommitted,
    options?: { deferRefresh?: boolean; hidden?: boolean },
  ): Promise<VaultInfo | void> {
    assertCurrent?.();
    // Hidden storage is the one internal exception to the visible-names
    // rule: dialog-created task notes live under `.tasks/`, which the
    // vault scan and search index skip by design.
    if (!options?.hidden) assertVisibleCreationPath(relativePath);
    const target = await resolveEntry(relativePath, true);
    let pendingManifestEntry: LibraryManifestFile | null = null;
    if (libraryManifest && Buffer.isBuffer(content)) {
      const fileId = fileIdFor(relativePath);
      const container = encryptLibraryFile(requireLibraryContentKey(), fileId, content);
      pendingManifestEntry = {
        fileId,
        plainLength: content.length,
        containerLength: container.length,
      };
      content = container;
    } else if (libraryManifest && typeof content === 'string') {
      const fileId = fileIdFor(relativePath);
      const container = encryptLibraryFile(requireLibraryContentKey(), fileId, Buffer.from(content, 'utf8'));
      pendingManifestEntry = {
        fileId,
        plainLength: Buffer.byteLength(content, 'utf8'),
        containerLength: container.length,
      };
      content = container;
    }
    const staging = path.join(path.dirname(target), `.import-${randomUUID()}.tmp`);
    let committed = false;
    let stagingKey: string | null = null;
    let targetKey: string | null = null;
    let stagedIdentity: Awaited<ReturnType<typeof lstat>> | undefined;
    try {
      await writeFile(staging, content, { flag: 'wx', mode: 0o600 });
      stagedIdentity = await lstat(staging);
      stagingKey = await provenance.identity(staging);
      await provenance.record(staging, origin, assertCurrent);
      await resolveEntry(relativePath, true);
      assertCurrent?.();
      // Linking a staged file is atomic and exclusive, unlike rename on POSIX.
      try {
        await link(staging, target);
        committed = true;
        // A linked target does not always keep the staging file's
        // identity: virtual and network filesystems can materialize the
        // link as a new file. Record the target's own identity so the
        // note still scans as managed; when it differs, the staging
        // record is forgotten below.
        targetKey = await provenance.identity(target);
        if (targetKey !== stagingKey) await provenance.record(target, origin, assertCurrent);
        onCommitted?.(target, stagedIdentity);
      } catch (error) {
        if (
          !['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV', 'ENOSYS', 'EISDIR'].includes(
            (error as NodeJS.ErrnoException).code ?? '',
          )
        )
          throw error;
        // FAT and some network folders cannot hard-link, and Google Drive's
        // virtual filesystem reports EISDIR for the attempt. Exclusive creation
        // still prevents overwrites (an existing directory target fails the
        // exclusive open), and any incomplete file is removed on failure.
        assertCurrent?.();
        const handle = await open(
          target,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
          0o600,
        );
        try {
          stagedIdentity = await handle.stat();
          committed = true;
          onCommitted?.(target, stagedIdentity);
          await handle.writeFile(content);
        } finally {
          await handle.close();
        }
        targetKey = await provenance.identity(target);
        await provenance.record(target, origin, assertCurrent);
      }
      if (options?.deferRefresh) {
        assertCurrent?.();
        return;
      }
      await refreshSearchIndex();
      assertCurrent?.();
      const view = await getVault();
      assertCurrent?.();
      return view;
    } catch (error) {
      if (committed && stagedIdentity) {
        const current = await lstat(target).catch(() => null);
        if (current?.ino === stagedIdentity.ino && current?.dev === stagedIdentity.dev)
          await rm(target, { force: true });
        committed = false;
        await refreshSearchIndex().catch(() => undefined);
      }
      throw error;
    } finally {
      await rm(staging, { force: true }).catch(() => undefined);
      if (committed && pendingManifestEntry) recordManifestEntry(relativePath, pendingManifestEntry);
      const retired = [stagingKey, ...(!committed ? [targetKey] : [])].filter(
        (key): key is string => key !== null && (!committed || key !== targetKey),
      );
      await provenance.forget(retired, assertCurrent).catch(() => undefined);
      if (committed) assertCurrent?.();
    }
  }

  function createNote(
    relativePath: string,
    content?: string,
    origin: Provenance = 'created',
    assertCurrent?: () => void,
    onCommitted?: (absolute: string, identity: { dev: number | bigint; ino: number | bigint }) => void,
    options?: { hidden?: boolean },
  ): Promise<VaultInfo> {
    return serializeNoteWrite(async () => {
      assertCurrent?.();
      if (content !== undefined && typeof content !== 'string') throw new Error('Note content must be text.');
      if (!options?.hidden) assertVisibleCreationPath(relativePath);
      const target = await resolveEntry(relativePath, true);
      if (!isNotePath(target)) throw new Error('Notes must use the .md, .html, .htm, or .txt extension.');
      await mkdir(path.dirname(target), { recursive: true });
      const initialContent =
        content ??
        (['.html', '.htm'].includes(path.extname(target).toLowerCase())
          ? `<h1>${path.basename(target, path.extname(target))}</h1>\n<p></p>\n`
          : path.extname(target).toLowerCase() === '.txt'
            ? `${path.basename(target, path.extname(target))}\n\n`
            : `# ${path.basename(target, '.md')}\n\n`);
      return createDocument(relativePath, initialContent, origin, assertCurrent, onCommitted, options);
    });
  }

  /**
   * Create a blank spreadsheet (.a11ysheet) with one empty sheet. The
   * bytes come from the fresh-package writer — a minimal .xlsx package
   * under a generic name — and the file is stored through the same
   * creation path as any other new file, so provenance, encryption,
   * and the search index all apply. A name that already exists fails
   * the same way a duplicate note name does. An existing .xlsx file
   * keeps opening as an Excel spreadsheet; nothing is renamed or
   * migrated.
   */
  async function createSpreadsheet(
    relativePath: string,
    assertCurrent?: () => void,
  ): Promise<VaultInfo> {
    assertCurrent?.();
    if (!/\.a11ysheet$/i.test(relativePath)) throw new Error('New spreadsheets must use the .a11ysheet extension.');
    const bytes = writeXlsxWorkbookFresh(blankSpreadsheetWorkbook());
    const view = await createDocument(relativePath, bytes, 'created', assertCurrent);
    if (!view) throw new Error('The spreadsheet could not be created.');
    return view;
  }

  /** File-safe base name for a dialog-created task note, taken from the task text itself. */
  function taskNoteBaseName(text: string): string {
    let base = text.replace(/[<>:"/\\|?*]/g, '-').trim();
    base = base.replace(/^\.+/, '').trim();
    base = base.slice(0, 100).replace(/[. ]+$/, '');
    return base;
  }

  async function createTask(input: unknown, assertCurrent: () => void = () => undefined) {
    if (!input || typeof input !== 'object') throw new Error('Invalid task creation request.');
    const {
      text,
      notebookPath = '',
      due = '',
      reminder = '',
      priority = 'normal',
    } = input as { text?: unknown; notebookPath?: unknown; due?: unknown; reminder?: unknown; priority?: unknown };
    if (
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 1000 ||
      [...text].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
      /[\u2028\u2029]/.test(text) ||
      typeof notebookPath !== 'string' ||
      typeof due !== 'string' ||
      (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) ||
      typeof reminder !== 'string' ||
      (reminder && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(reminder)) ||
      // Priorities accept any single word, like the task lines the
      // dialog, the parser, and the priority editor already accept.
      typeof priority !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/.test(priority)
    )
      throw new Error('Enter a single-line task of 1 to 1000 characters.');
    assertCurrent();
    // No notebook means hidden task storage, not the library root and
    // not a visible Tasks notebook: a dialog-created task lives only in
    // the Tasks view (plus, when the user types one, in their own note).
    // An explicit notebook — the Quick Task dialog's user-chosen
    // destination — still gets its own task note, as before.
    const hidden = !notebookPath;
    const notebook = hidden ? root : await resolveEntry(notebookPath);
    if (!(await lstat(notebook)).isDirectory()) throw new Error('Choose a notebook folder.');
    // One stable id for the new task, so its links survive later edits
    // to the task note — the same marker dialog-created tasks carry.
    const stableId = randomUUID();
    const content = `- [ ] ${text.trim()}${due ? ` due:${due}` : ''} priority:${priority}${reminder ? ` remind:${reminder}` : ''} <!-- a11y-task-id:${stableId} -->\n`;
    const baseName = taskNoteBaseName(text.trim()) || `Task-${randomUUID()}`;
    const directory = hidden ? TASK_STORAGE_DIR : notebookPath;
    let relative = path.posix.join(directory, `${baseName}.md`);
    try {
      await createNote(relative, content, 'task', assertCurrent, undefined, hidden ? { hidden: true } : undefined);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      relative = path.posix.join(directory, `${baseName}-${randomUUID()}.md`);
      await createNote(relative, content, 'task', assertCurrent, undefined, hidden ? { hidden: true } : undefined);
    }
    assertCurrent();
    const tasks = await getTasks();
    assertCurrent();
    return tasks;
  }

  /**
   * Create a standalone link: one `.url` file in a notebook, shown in the
   * grid with Type "Link". The title becomes the file name; the URL is
   * stored in the file, never in a note. A taken name gets a numbered
   * suffix, like save-as for spreadsheets.
   */
  async function createLink(
    input: unknown,
    assertCurrent: () => void = () => undefined,
  ): Promise<{ path: string; vault: VaultInfo }> {
    return serializeNoteWrite(async () => {
      if (!input || typeof input !== 'object') throw new Error('Invalid link request.');
      const { title, url, notebookPath = '' } = input as {
        title?: unknown;
        url?: unknown;
        notebookPath?: unknown;
      };
      if (
        typeof title !== 'string' ||
        !title.trim() ||
        title.length > 200 ||
        typeof url !== 'string' ||
        !isAllowedLinkUrl(url) ||
        typeof notebookPath !== 'string'
      )
        throw new Error('Enter a link title and a web address starting with http://, https://, or mailto:.');
      assertCurrent();
      const notebook = notebookPath ? await resolveEntry(notebookPath) : root;
      if (!(await lstat(notebook)).isDirectory()) throw new Error('Choose a notebook folder.');
      const base = linkFileName(title.trim());
      const stem = base.slice(0, -'.url'.length);
      let candidate = path.posix.join(notebookPath, base);
      for (let attempt = 2; attempt <= 100; attempt += 1) {
        try {
          await resolveEntry(candidate);
          candidate = path.posix.join(notebookPath, `${stem} ${attempt}.url`);
        } catch {
          break;
        }
      }
      const created = await createDocument(candidate, formatLinkFile(url), 'created', assertCurrent);
      return { path: candidate, vault: created };
    });
  }

  /**
   * Edit a standalone link: change its title (renames the `.url` file),
   * its URL (rewrites the `URL=` line, keeping any other lines in the
   * file), or both. Returns the link's final path and the refreshed view.
   */
  async function saveLink(
    input: unknown,
    assertCurrent: () => void = () => undefined,
  ): Promise<{ path: string; vault: VaultInfo }> {
    return serializeNoteWrite(async () => {
      if (!input || typeof input !== 'object') throw new Error('Invalid link request.');
      const { path: relativePath, title, url } = input as {
        path?: unknown;
        title?: unknown;
        url?: unknown;
      };
      if (
        typeof relativePath !== 'string' ||
        !isLinkPath(relativePath) ||
        typeof title !== 'string' ||
        !title.trim() ||
        title.length > 200 ||
        typeof url !== 'string' ||
        !isAllowedLinkUrl(url)
      )
        throw new Error('Enter a link title and a web address starting with http://, https://, or mailto:.');
      assertCurrent();
      await assertNotProtected(relativePath);
      const target = await resolveEntry(relativePath);
      if (!(await lstat(target)).isFile()) throw new Error('Choose a link to edit.');
      const trimmedUrl = url.trim();
      let finalPath = relativePath;
      const newName = linkFileName(title.trim());
      const currentName = path.posix.basename(relativePath);
      if (newName !== currentName) {
        const directory = path.posix.dirname(relativePath);
        const stem = newName.slice(0, -'.url'.length);
        let candidate = path.posix.join(directory, newName);
        for (let attempt = 2; attempt <= 100 && candidate !== relativePath; attempt += 1) {
          try {
            await resolveEntry(candidate);
            candidate = path.posix.join(directory, `${stem} ${attempt}.url`);
          } catch {
            break;
          }
        }
        await renameEntry(relativePath, path.posix.basename(candidate));
        finalPath = candidate;
      }
      const current = (await readVaultFileBytes(finalPath, 'link')).toString('utf8');
      const currentUrl = parseLinkUrl(current);
      if (currentUrl !== trimmedUrl) {
        const next = currentUrl
          ? current.replace(/^(\s*URL\s*=).+?$/im, (_match, prefix: string) => `${prefix}${trimmedUrl}`)
          : formatLinkFile(trimmedUrl);
        await replaceNote(finalPath, next, undefined, assertCurrent);
      }
      await refreshSearchIndex();
      return { path: finalPath, vault: await getVault() };
    });
  }

  /**
   * Alius records: one `.alius` file per shortcut, holding the original
   * file's absolute path. The record itself is an ordinary library file
   * (created with createDocument, so whole-library encryption applies to
   * the record — never to the target, which lives outside the library).
   * The grid shows the record with Type "Alius" and the target's path in
   * its properties.
   */
  async function readAliusRecord(relativePath: string): Promise<{ target: string } | null> {
    if (!isAliusPath(relativePath)) return null;
    const text = (await readVaultFileBytes(relativePath, 'Alius')).toString('utf8');
    const target = parseAliusTarget(text);
    if (!target || (!path.isAbsolute(target) && !path.win32.isAbsolute(target)))
      throw new Error('This Alius does not point to a valid file. Remove it or locate the file again.');
    return { target };
  }

  /**
   * The original an Alius record points at, or null when the path is not
   * an Alius record. Throws when the record is unreadable or does not
   * point to a valid file. A missing original is not an error here — the
   * caller decides whether that is broken (grid) or fatal (open).
   */
  async function resolveAlius(relativePath: string): Promise<{ target: string } | null> {
    return readAliusRecord(relativePath);
  }

  /**
   * The original an Alius record points at, when it still exists as a
   * regular file. Null for non-Alius paths. Throws a clear error when
   * the original is gone, so an open or save can say what happened
   * instead of failing on a missing file.
   */
  async function requireAliusTarget(relativePath: string): Promise<string | null> {
    const record = await readAliusRecord(relativePath);
    if (!record) return null;
    let stat: Awaited<ReturnType<typeof lstat>> | null = null;
    try {
      stat = await lstat(record.target);
    } catch {
      stat = null;
    }
    if (!stat || !stat.isFile() || stat.isSymbolicLink())
      throw new Error(
        `The original file is no longer available at ${record.target}. Locate the file or remove the Alius.`,
      );
    return record.target;
  }

  /**
   * The path to dispatch on and read from: the original's absolute path
   * for an Alius record, the library-relative path otherwise.
   */
  async function effectiveContentPath(relativePath: string): Promise<{ effectivePath: string; isAlius: boolean }> {
    const aliusTarget = await requireAliusTarget(relativePath);
    return aliusTarget ? { effectivePath: aliusTarget, isAlius: true } : { effectivePath: relativePath, isAlius: false };
  }

  /** Read a note's text from an Alius target: plaintext, never library-decrypted, with the same size limit as notes. */
  async function readAliusNoteText(target: string, maximumBytes?: number): Promise<string> {
    const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await file.stat();
      if (!stat.isFile()) throw new Error('The original file is not a regular file.');
      if (maximumBytes !== undefined && stat.size > maximumBytes) throw new NoteReadSizeLimitError();
      const text = (await file.readFile()).toString('utf8');
      if (maximumBytes !== undefined && Buffer.byteLength(text, 'utf8') > maximumBytes)
        throw new NoteReadSizeLimitError();
      return text;
    } finally {
      await file.close();
    }
  }

  /**
   * Save a note's text back to an Alius target. Q4: when the original
   * changed outside the app since it was opened, refuse to save so the
   * conflict dialog can offer Reload or Save anyway.
   */
  async function saveAliusNoteText(target: string, content: string, expectedContent?: string): Promise<void> {
    if (expectedContent !== undefined) {
      const current = await readAliusNoteText(target);
      if (current !== expectedContent)
        throw new Error('Note changed on disk. Resolve the conflict before saving.');
    }
    await writeAliusTargetBytes(target, Buffer.from(content, 'utf8'));
  }

  /**
   * Create an Alius record: one `.alius` file in a notebook pointing at
   * the original's absolute path. The original is validated and never
   * copied. The record is created with origin 'imported', like an
   * imported copy, so the import flows accept it as their result.
   */
  async function createAlius(
    input: unknown,
    assertCurrent: () => void = () => undefined,
  ): Promise<{ path: string; vault: VaultInfo }> {
    return serializeNoteWrite(async () => {
      if (!input || typeof input !== 'object') throw new Error('Invalid Alius request.');
      const { source, notebookPath = '', name } = input as {
        source?: unknown;
        notebookPath?: unknown;
        name?: unknown;
      };
      if (
        typeof source !== 'string' ||
        !source.trim() ||
        (!path.isAbsolute(source.trim()) && !path.win32.isAbsolute(source.trim())) ||
        typeof notebookPath !== 'string' ||
        (name !== undefined && typeof name !== 'string')
      )
        throw new Error('Choose a file to create an Alius for.');
      assertCurrent();
      const notebook = notebookPath ? await resolveEntry(notebookPath) : root;
      if (!(await lstat(notebook)).isDirectory()) throw new Error('Choose a notebook folder.');
      const target = path.resolve(source.trim());
      await validateAliusTarget(target);
      assertCurrent();
      // A pasted file may carry a user-chosen name: the record keeps that
      // name (with its converted extension) instead of the original's.
      const base = aliusFileName(typeof name === 'string' && name.trim() ? name.trim() : path.basename(target));
      const stem = base.slice(0, -'.alius'.length);
      let candidate = path.posix.join(notebookPath, base);
      for (let attempt = 2; attempt <= 100; attempt += 1) {
        try {
          await resolveEntry(candidate);
          candidate = path.posix.join(notebookPath, `${stem} ${attempt}.alius`);
        } catch {
          break;
        }
      }
      const created = await createDocument(candidate, formatAliusFile(target), 'imported', assertCurrent);
      await refreshSearchIndex();
      return { path: candidate, vault: created };
    });
  }

  /**
   * Retarget an Alius record ("Locate the file"): point it at a new
   * original. The record itself is rewritten in the library; the old
   * original is never touched.
   */
  async function saveAlius(
    input: unknown,
    assertCurrent: () => void = () => undefined,
  ): Promise<{ path: string; vault: VaultInfo }> {
    return serializeNoteWrite(async () => {
      if (!input || typeof input !== 'object') throw new Error('Invalid Alius request.');
      const { path: relativePath, target } = input as { path?: unknown; target?: unknown };
      if (
        typeof relativePath !== 'string' ||
        !isAliusPath(relativePath) ||
        typeof target !== 'string' ||
        !target.trim()
      )
        throw new Error('Choose an Alius and a replacement file.');
      assertCurrent();
      await assertNotProtected(relativePath);
      const record = await resolveEntry(relativePath);
      if (!(await lstat(record)).isFile()) throw new Error('Choose an Alius to retarget.');
      const resolved = path.resolve(target.trim());
      await validateAliusTarget(resolved);
      assertCurrent();
      await replaceNote(relativePath, formatAliusFile(resolved), undefined, assertCurrent);
      await refreshSearchIndex();
      return { path: relativePath, vault: await getVault() };
    });
  }

  function importFileCopy(
    source: string,
    notebookPath = '',
    assertCurrent: () => void = () => undefined,
    unique = false,
    allowUnsupported = false,
  ) {
    return serializeNoteWrite(async () => {
      assertCurrent();
      const notebook = notebookPath ? await resolveEntry(notebookPath) : root;
      if (!(await lstat(notebook)).isDirectory()) throw new Error('Choose a notebook folder.');
      const imported = await readImport(source, assertCurrent, allowUnsupported);
      const originalName = path.basename(source);
      const originalExtension = path.extname(originalName);
      const filename = originalExtension
        ? originalName.slice(0, -originalExtension.length) + imported.extension
        : originalName;
      const relative = path.posix.join(notebookPath, unique ? `Imported-${randomUUID()}-${filename}` : filename);
      const vault = await createDocument(relative, imported.bytes, 'imported', assertCurrent);
      return { vault, path: relative };
    });
  }

  async function importFile(source: string, notebookPath = '', assertCurrent: () => void = () => undefined) {
    // Only an import whose destination would BE the source needs a unique
    // copy name and a superseded record: picking a file already in the
    // library and importing it into the folder it already lives in would
    // otherwise collide with itself (EEXIST) and never hide the original.
    // Every other pick keeps the previous behavior exactly: the imported
    // name, no record — so a root file imported into a notebook keeps its
    // filename, and re-importing it still rejects as a duplicate.
    let inLibraryRelative: string | null = null;
    let sourceReal: string | null = null;
    try {
      sourceReal = await realpath(source);
      const relative = root ? path.relative(root, sourceReal).split(path.sep).join(path.posix.sep) : '';
      if (relative && !relative.startsWith('..') && !path.posix.isAbsolute(relative)) inLibraryRelative = relative;
    } catch {
      // Outside the library or unreadable: existing behavior below.
    }
    let collidesWithSource = false;
    if (inLibraryRelative) {
      try {
        // Replicate importFileCopy's destination name exactly, including
        // the .rtf -> .html and .doc -> .txt conversions, so the
        // comparison is against the name that would actually be created.
        const imported = await readImport(source, assertCurrent, true);
        const originalName = path.basename(source);
        const originalExtension = path.extname(originalName);
        const filename = originalExtension
          ? originalName.slice(0, -originalExtension.length) + imported.extension
          : originalName;
        collidesWithSource = path.posix.join(notebookPath, filename) === inLibraryRelative;
      } catch {
        // The copy attempt below surfaces the real error.
      }
    }
    const { path: copyRelative } = await importFileCopy(
      source,
      notebookPath,
      assertCurrent,
      collidesWithSource,
      true,
    );
    // Hiding is display-only: if recording fails, the import still stands
    // and the original simply stays visible.
    if (collidesWithSource && !inLibraryRelative!.startsWith('.a11ynotebook/') && sourceReal) {
      try {
        await superseded.record(sourceReal, await resolveEntry(copyRelative), copyRelative, assertCurrent);
      } catch {
        // Leave the original visible.
      }
    }
    // Re-read after recording: the vault snapshot from the copy itself
    // predates the superseded record, so it would not show the flag.
    return getVault();
  }

  async function importEntry(relative: string, assertCurrent: () => void = () => undefined) {
    const source = await resolveEntry(relative);
    const imported = await importFileCopy(
      source,
      path.posix.dirname(relative) === '.' ? '' : path.posix.dirname(relative),
      assertCurrent,
      true,
    );
    // Hiding is display-only: if recording fails, the import still stands
    // and the original simply stays visible.
    try {
      await superseded.record(source, await resolveEntry(imported.path), imported.path, assertCurrent);
    } catch {
      // Leave the original visible.
    }
    return { vault: await getVault(), path: imported.path };
  }

  async function getProvenance(relative: string) {
    const origin = await provenance.get(await resolveEntry(relative));
    return origin === 'created' ? 'app-created' : (origin ?? 'unknown');
  }

  async function recordProvenance(relative: string, origin: Provenance) {
    await provenance.record(await resolveEntry(relative), origin);
  }

  async function removeProvenance(relative: string) {
    const identities: string[] = [];
    async function collect(selected: string) {
      const absolute = await resolveEntry(selected);
      const stat = await lstat(absolute);
      if (stat.isDirectory()) {
        for (const entry of await readdir(absolute, { withFileTypes: true }))
          if (!entry.isSymbolicLink()) await collect(path.posix.join(selected, entry.name));
      } else {
        const identity = await provenance.identity(absolute);
        if (identity) identities.push(identity);
      }
    }
    await collect(relative);
    await provenance.forget(identities);
  }

  function adoptAuthenticatedNote(relative: string, expectedContent: string, assertCurrent: () => void) {
    return serializeNoteWrite(async () => {
      assertCurrent();
      const target = await resolveEntry(relative);
      const stat = await lstat(target);
      if (await provenance.get(target)) return;
      if ((await readNote(relative, 16 * 1024 * 1024)) !== expectedContent)
        throw new Error('The note changed while authenticating its origin. Reopen it.');
      assertCurrent();
      const identity = await provenance.identity(target);
      const current = await lstat(target);
      if (
        !identity ||
        current.dev !== stat.dev ||
        current.ino !== stat.ino ||
        current.birthtimeMs !== stat.birthtimeMs ||
        current.size !== stat.size ||
        current.mtimeMs !== stat.mtimeMs ||
        current.ctimeMs !== stat.ctimeMs
      )
        throw new Error('The note changed while authenticating its origin. Reopen it.');
      await provenance.record(target, 'created', assertCurrent, identity);
      assertCurrent();
    });
  }

  async function renameEntry(relativePath: string, newName: string) {
    if (typeof newName !== 'string' || !newName || newName === '.' || newName === '..' || /[\\/\0]/.test(newName)) {
      throw new Error('Enter a valid name without folder separators.');
    }
    return moveEntry(relativePath, path.posix.join(path.posix.dirname(relativePath), newName));
  }

  /**
   * The first protected item at or below a path: the item itself, or the
   * first protected descendant when a notebook contains one. Moving,
   * renaming, or deleting a notebook would move, rename, or delete the
   * protected item inside it, so the whole operation is blocked.
   */
  async function findProtectionBlock(
    relativePath: string,
    records?: Awaited<ReturnType<typeof protection.snapshot>>,
  ): Promise<{ path: string; name: string } | null> {
    const snapshotRecords = records ?? (await protection.snapshot());
    async function check(absolutePath: string, relative: string): Promise<{ path: string; name: string } | null> {
      const key = await protection.identity(absolutePath);
      if (key && snapshotRecords[key]) return { path: relative, name: relative.split('/').at(-1)! };
      const stat = await lstat(absolutePath);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
      for (const child of await readdir(absolutePath, { withFileTypes: true })) {
        if (child.name.startsWith('.') || child.isSymbolicLink()) continue;
        const childRelative = relative ? `${relative}/${child.name}` : child.name;
        const found = await check(await resolveEntry(childRelative), childRelative);
        if (found) return found;
      }
      return null;
    }
    const absolute = await resolveEntry(relativePath);
    if ((await lstat(absolute)).isSymbolicLink()) return null;
    return check(absolute, relativePath);
  }

  /** Refuse a rename, move, or delete that would change a protected item. */
  async function assertNotProtected(relativePath: string): Promise<void> {
    const block = await findProtectionBlock(relativePath);
    if (!block) return;
    if (block.path === relativePath)
      throw new Error('This item is protected. Unprotect it first to rename, move, or delete it.');
    throw new Error('An item inside this notebook is protected. Unprotect it first to rename, move, or delete the notebook.');
  }

  async function setProtection(
    relativePath: string,
    value: boolean,
    assertCurrent?: () => void,
  ): Promise<VaultInfo> {
    const absolute = await resolveEntry(relativePath);
    if (!(await protection.identity(absolute)))
      throw new Error('This item cannot be protected on this filesystem.');
    await protection.set(absolute, value, assertCurrent);
    return getVault();
  }

  async function copyEntry(
    sourceRelative: string,
    destinationRelative: string,
    assertCurrent?: () => void,
  ): Promise<VaultInfo> {
    assertVisibleCreationPath(destinationRelative);
    if (destinationRelative === sourceRelative || destinationRelative.startsWith(`${sourceRelative}/`))
      throw new Error('A copy cannot be placed inside itself.');
    const source = await resolveEntry(sourceRelative);
    const destination = await resolveEntry(destinationRelative, true);
    const parent = await lstat(path.dirname(destination));
    if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error('The destination notebook must be a folder.');
    try {
      await lstat(destination);
      throw new Error('An item with that name already exists.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    async function copyRecursive(
      sourceAbsolute: string,
      destinationAbsolute: string,
      sourceRel: string,
      destinationRel: string,
    ): Promise<void> {
      const stat = await lstat(sourceAbsolute);
      if (stat.isSymbolicLink()) throw new Error('Symbolic links cannot be copied.');
      if (stat.isDirectory()) {
        await mkdir(destinationAbsolute);
        for (const child of await readdir(sourceAbsolute, { withFileTypes: true })) {
          if (child.name.startsWith('.')) continue;
          await copyRecursive(
            path.join(sourceAbsolute, child.name),
            path.join(destinationAbsolute, child.name),
            `${sourceRel}/${child.name}`,
            `${destinationRel}/${child.name}`,
          );
        }
      } else if (stat.isFile()) {
        await copyFile(sourceAbsolute, destinationAbsolute, constants.COPYFILE_EXCL);
        // A copied container decrypts with its source file id, since the
        // bytes are identical; the manifest entry is copied with it.
        if (libraryManifest?.files[sourceRel]) recordManifestEntry(destinationRel, { ...libraryManifest.files[sourceRel] });
        // The app created the copy, whatever the source's origin was.
        await provenance.record(destinationAbsolute, 'created', assertCurrent);
      }
    }
    try {
      await copyRecursive(source, destination, sourceRelative, destinationRelative);
    } catch (error) {
      await rm(destination, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    await refreshSearchIndex();
    return getVault();
  }

  /**
   * Refuse a file whose bytes are a whole-library container: it decrypts
   * only with its own library's key, so a verbatim copy into another
   * library would be unreadable there. Per-note encrypted notes are
   * fine to copy — their key comes from the note password, which travels
   * with the user, not the library.
   */
  async function assertNotLibraryContainer(absolute: string, relative: string): Promise<void> {
    const handle = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const header = Buffer.alloc(LIBRARY_CONTAINER_MAGIC.length);
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      if (bytesRead === header.length && header.toString('ascii') === LIBRARY_CONTAINER_MAGIC)
        throw new Error(
          `“${relative}” is encrypted in its library and cannot be pasted into another library.`,
        );
    } finally {
      await handle.close();
    }
  }

  /**
   * Copy a tree out of another library's folder into this one. Unlike
   * copyEntry, the source manifest entry is never carried over — it
   * belongs to the source library's encryption key — and when this
   * library is whole-library encrypted the bytes go through the
   * creation path, which encrypts them under this library's key.
   */
  async function copyTreeFromLibrary(
    sourceAbsolute: string,
    destinationAbsolute: string,
    sourceRel: string,
    destinationRel: string,
    assertCurrent?: () => void,
  ): Promise<void> {
    const stat = await lstat(sourceAbsolute);
    if (stat.isSymbolicLink()) throw new Error('Symbolic links cannot be copied.');
    if (stat.isDirectory()) {
      await mkdir(destinationAbsolute);
      for (const child of await readdir(sourceAbsolute, { withFileTypes: true })) {
        if (child.name.startsWith('.')) continue;
        await copyTreeFromLibrary(
          path.join(sourceAbsolute, child.name),
          path.join(destinationAbsolute, child.name),
          `${sourceRel}/${child.name}`,
          `${destinationRel}/${child.name}`,
          assertCurrent,
        );
      }
    } else if (stat.isFile()) {
      if (libraryManifest) {
        const bytes = await readFile(sourceAbsolute);
        if (
          bytes.length >= LIBRARY_CONTAINER_MAGIC.length &&
          bytes.subarray(0, LIBRARY_CONTAINER_MAGIC.length).toString('ascii') === LIBRARY_CONTAINER_MAGIC
        )
          throw new Error(
            `“${sourceRel}” is encrypted in its library and cannot be pasted into another library.`,
          );
        await createDocument(destinationRel, bytes, 'created', assertCurrent, undefined, { deferRefresh: true });
      } else {
        await assertNotLibraryContainer(sourceAbsolute, sourceRel);
        await copyFile(sourceAbsolute, destinationAbsolute, constants.COPYFILE_EXCL);
        // The app created the copy, whatever the source's origin was.
        await provenance.record(destinationAbsolute, 'created', assertCurrent);
      }
    }
  }

  /**
   * Paste a cut or copied item from another library into this one. A
   * copy duplicates it; a cut moves it across library folders — copy,
   * then delete from the source library — because a rename cannot cross
   * devices, so a cut between libraries on different drives would fail
   * with EXDEV. The source library's metadata for a cut item is
   * dropped, so its bookmarks and links do not dangle after the files
   * leave. Links inside the source library's notes that pointed at the
   * moved item are not rewritten: like a delete, they read as broken
   * there until the note is edited.
   */
  async function pasteEntryFromLibrary(
    sourceLibraryPath: string,
    sourceRelative: string,
    destinationRelative: string,
    mode: 'cut' | 'copy',
    assertCurrent?: () => void,
  ): Promise<VaultInfo> {
    assertVisibleCreationPath(destinationRelative);
    if (mode !== 'cut' && mode !== 'copy') throw new Error('Invalid paste request.');
    if (
      typeof sourceLibraryPath !== 'string' ||
      !sourceLibraryPath ||
      (!path.isAbsolute(sourceLibraryPath) && !path.win32.isAbsolute(sourceLibraryPath))
    )
      throw new Error('Invalid source library.');
    const sourceRoot = await realpath(sourceLibraryPath).catch(() => {
      throw new Error('The source library is no longer available.');
    });
    if (sourceRoot === root) throw new Error('Use the library paste for items in this library.');
    try {
      const marker = await lstat(path.join(sourceRoot, '.a11ynotebook'));
      if (!marker.isDirectory()) throw new Error('The source library is no longer available.');
    } catch (error) {
      if (error instanceof Error && error.message === 'The source library is no longer available.') throw error;
      throw new Error('The source library is no longer available.');
    }
    const destination = await resolveEntry(destinationRelative, true);
    const parent = await lstat(path.dirname(destination));
    if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error('The destination notebook must be a folder.');
    try {
      await lstat(destination);
      throw new Error('An item with that name already exists.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    // No watcher: the source library is only read (and, for a cut,
    // pruned), never watched for changes.
    const sourceService = createVaultService(sourceLibraryPath);
    try {
      await sourceService.initialize();
      let sourceAbsolute: string;
      try {
        sourceAbsolute = await sourceService.resolveEntry(sourceRelative);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          throw new Error('The cut or copied item is no longer in the library.');
        throw error;
      }
      if (mode === 'cut') await sourceService.assertNotProtected(sourceRelative);
      try {
        await copyTreeFromLibrary(sourceAbsolute, destination, sourceRelative, destinationRelative, assertCurrent);
      } catch (error) {
        await rm(destination, { recursive: true, force: true }).catch(() => undefined);
        throw error;
      }
      if (mode === 'cut') {
        await rm(sourceAbsolute, { recursive: true, force: true });
        await sourceService.removeMetadataForPath(sourceRelative);
        await sourceService.refreshSearchIndex();
        await sourceService.pruneProvenance();
      }
      await refreshSearchIndex();
      return getVault();
    } finally {
      await sourceService.dispose();
    }
  }

  async function getItemStats(relativePath: string): Promise<ItemStats> {
    const absolute = await resolveEntry(relativePath);
    const stat = await lstat(absolute);
    if (stat.isSymbolicLink()) throw new Error('Symbolic links have no properties here.');
    let size = 0;
    if (stat.isDirectory()) {
      async function sum(directory: string): Promise<void> {
        for (const child of await readdir(directory, { withFileTypes: true })) {
          if (child.isSymbolicLink()) continue;
          const childAbsolute = path.join(directory, child.name);
          if (child.isDirectory()) await sum(childAbsolute);
          else if (child.isFile()) {
            try {
              size += (await lstat(childAbsolute)).size;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            }
          }
        }
      }
      await sum(absolute);
    } else if (stat.isFile()) {
      size = stat.size;
    } else {
      throw new Error('Only files and notebooks have properties.');
    }
    return {
      name: relativePath.split('/').at(-1)!,
      path: relativePath,
      absolutePath: absolute,
      isDirectory: stat.isDirectory(),
      createdMs: stat.birthtimeMs > 0 ? stat.birthtimeMs : null,
      modifiedMs: stat.mtimeMs,
      size,
    };
  }

  /** File bytes with whole-library decryption applied, for sending by email. */
  async function readItemBytes(relativePath: string): Promise<{ name: string; bytes: Buffer }> {
    // An Alius emails its original, not the record file.
    const aliusTarget = await requireAliusTarget(relativePath);
    if (aliusTarget) {
      const name = aliusTarget.split(/[\\/]/).at(-1) ?? relativePath.split('/').at(-1)!;
      return { name, bytes: await readAliusTargetBytes(aliusTarget, 'file') };
    }
    const absolute = await resolveEntry(relativePath);
    const stat = await lstat(absolute);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Only files can be sent by email.');
    return { name: relativePath.split('/').at(-1)!, bytes: decodeFileBytes(relativePath, await readFile(absolute)) };
  }

  async function moveEntry(relativePath: string, destinationRelative: string): Promise<VaultInfo> {
    await assertNotProtected(relativePath);
    assertVisibleCreationPath(destinationRelative);
    const source = await resolveEntry(relativePath);
    const destination = await resolveEntry(destinationRelative, true);
    if (destination.startsWith(`${source}${path.sep}`)) throw new Error('An item cannot be moved inside itself.');
    const parent = await lstat(path.dirname(destination));
    if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error('The destination notebook must be a folder.');
    try {
      await lstat(destination);
      throw new Error('An item with that name already exists.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const sourceRelative = path.relative(root, source).split(path.sep).join('/');
    const nextRelative = path.relative(root, destination).split(path.sep).join('/');
    await rename(source, destination);
    await refreshSearchIndex();
    await migrateMoveMetadata(sourceRelative, nextRelative);
    return getVault();
  }

  async function readBookmarksRaw(): Promise<unknown> {
    if (protectedMetadata?.isProtected('bookmarks.json')) return protectedMetadata.read('bookmarks.json');
    // Resolve outside the try: resolver rejections (symlinked or
    // escaping metadata paths) are security failures and must
    // propagate, not be mistaken for a missing file.
    const bookmarkPath = await resolveMetadata('bookmarks.json', true);
    try {
      return JSON.parse(await readFile(bookmarkPath, 'utf8'));
    } catch {
      return null;
    }
  }

  async function writeBookmarksRaw(value: VaultBookmark[]): Promise<void> {
    if (protectedMetadata?.isProtected('bookmarks.json')) {
      await protectedMetadata.write('bookmarks.json', value);
      return;
    }
    await writeFile(await resolveMetadata('bookmarks.json', true), JSON.stringify(value, null, 2), 'utf8');
  }

  async function readFavoritesRaw(): Promise<unknown> {
    if (protectedMetadata?.isProtected('favorites.json')) return protectedMetadata.read('favorites.json');
    // Resolve outside the try: resolver rejections (symlinked or
    // escaping metadata paths) are security failures and must
    // propagate, not be mistaken for a missing file.
    const favoritesPath = await resolveMetadata('favorites.json', true);
    try {
      return JSON.parse(await readFile(favoritesPath, 'utf8'));
    } catch {
      return null;
    }
  }

  async function writeFavoritesRaw(value: VaultFavorite[]): Promise<void> {
    if (protectedMetadata?.isProtected('favorites.json')) {
      await protectedMetadata.write('favorites.json', value);
      return;
    }
    await writeFile(await resolveMetadata('favorites.json', true), JSON.stringify(value, null, 2), 'utf8');
  }

  async function readBibliographyRaw(): Promise<unknown> {
    if (protectedMetadata?.isProtected('bibliography.json')) return protectedMetadata.read('bibliography.json');
    const bibliographyPath = await resolveMetadata('bibliography.json', true);
    try {
      return JSON.parse(await readFile(bibliographyPath, 'utf8'));
    } catch {
      return null;
    }
  }

  async function writeBibliographyRaw(value: Record<string, BibliographyEntry[]>): Promise<void> {
    if (protectedMetadata?.isProtected('bibliography.json')) {
      await protectedMetadata.write('bibliography.json', value);
      return;
    }
    await writeFile(await resolveMetadata('bibliography.json', true), JSON.stringify(value, null, 2), 'utf8');
  }

  function cleanBibliographyEntries(value: unknown): BibliographyEntry[] {
    if (!Array.isArray(value)) return [];
    const sourceTypes = new Set(CITATION_SOURCE_TYPES.map((type) => type.id));
    return value.filter((item): item is BibliographyEntry => {
      if (typeof item !== 'object' || item === null) return false;
      const entry = item as BibliographyEntry;
      return (
        typeof entry.id === 'string' &&
        typeof entry.title === 'string' &&
        sourceTypes.has(entry.sourceType) &&
        Array.isArray(entry.authors)
      );
    });
  }

  async function readBibliographyFile(): Promise<Record<string, BibliographyEntry[]>> {
    const parsed: unknown = await readBibliographyRaw();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    // The writer stores entries flat, keyed by notebook path; accept that
    // shape as well as the wrapped { notebooks: {...} } shape.
    const wrapped = (parsed as { notebooks?: unknown }).notebooks;
    const byNotebook: unknown =
      typeof wrapped === 'object' && wrapped !== null && !Array.isArray(wrapped) ? wrapped : parsed;
    const result: Record<string, BibliographyEntry[]> = {};
    for (const [notebookPath, entries] of Object.entries(byNotebook as Record<string, unknown>)) {
      result[notebookPath] = cleanBibliographyEntries(entries);
    }
    return result;
  }

  async function getBibliography(notebookPath: string): Promise<BibliographyEntry[]> {
    const file = await readBibliographyFile();
    return file[notebookPath] ?? [];
  }

  async function saveBibliography(
    notebookPath: string,
    entries: BibliographyEntry[],
  ): Promise<BibliographyEntry[]> {
    const cleaned = cleanBibliographyEntries(entries).map((entry) => ({ ...entry, notebookPath }));
    const file = await readBibliographyFile();
    file[notebookPath] = cleaned;
    await writeBibliographyRaw(file);
    return cleaned;
  }

  async function readTaskLinksRaw(): Promise<unknown> {
    if (protectedMetadata?.isProtected('task-links.json')) {
      return protectedMetadata.read('task-links.json');
    }
    const taskLinksPath = await resolveMetadata('task-links.json', true);
    try {
      return JSON.parse(await readFile(taskLinksPath, 'utf8'));
    } catch {
      return null;
    }
  }

  async function readCalendarRaw(): Promise<unknown> {
    if (protectedMetadata?.isProtected('calendar.json')) return protectedMetadata.read('calendar.json');
    const calendarPath = await resolveMetadata('calendar.json', true);
    try {
      return JSON.parse(await readFile(calendarPath, 'utf8'));
    } catch {
      return null;
    }
  }

  async function writeTaskLinksRaw(value: {
    version: 1;
    links: TaskLink[];
    dismissedAutoLinks?: string[];
  }): Promise<void> {
    if (protectedMetadata?.isProtected('task-links.json')) {
      await protectedMetadata.write('task-links.json', value);
      return;
    }
    await writeFile(await resolveMetadata('task-links.json', true), JSON.stringify(value, null, 2), 'utf8');
  }

  async function readTaskLinksFile(): Promise<TaskLink[]> {
    const parsed: unknown = await readTaskLinksRaw();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [];
    return cleanTaskLinks((parsed as { links?: unknown }).links);
  }

  async function readDismissedTaskAutoLinksFile(): Promise<string[]> {
    const parsed: unknown = await readTaskLinksRaw();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [];
    return cleanDismissedTaskAutoLinks((parsed as { dismissedAutoLinks?: unknown }).dismissedAutoLinks);
  }

  async function getTaskLinks(): Promise<TaskLink[]> {
    return readTaskLinksFile();
  }

  /** Task ids whose auto-link the user removed; reconciliation must not re-create those links. */
  async function getDismissedTaskAutoLinks(): Promise<string[]> {
    return readDismissedTaskAutoLinksFile();
  }

  async function saveDismissedTaskAutoLinks(ids: string[]): Promise<string[]> {
    const cleaned = cleanDismissedTaskAutoLinks(ids);
    const links = await readTaskLinksFile();
    await writeTaskLinksRaw({ version: 1, links, dismissedAutoLinks: cleaned });
    return cleaned;
  }

  async function saveTaskLinks(links: TaskLink[]): Promise<TaskLink[]> {
    const cleaned = cleanTaskLinks(links);
    // Saving links must not wipe the dismissed auto-links: they live in
    // the same envelope, and a delete or move that rewrites the links
    // would otherwise resurrect links the user removed.
    const dismissed = await readDismissedTaskAutoLinksFile();
    await writeTaskLinksRaw({ version: 1, links: cleaned, dismissedAutoLinks: dismissed });
    return cleaned;
  }

  async function pruneLinksForSavedNote(relativePath: string, content: string): Promise<void> {
    const tasks =
      path.extname(relativePath).toLowerCase() === '.html'
        ? parseHtmlTasks(content, relativePath)
        : parseMarkdownTasks(content, relativePath);
    const present = new Set(tasks.map((task) => task.id));
    const links = await readTaskLinksFile();
    const kept = dropMissingStableTaskLinks(links, relativePath, present);
    if (kept.length !== links.length) await saveTaskLinks(kept);
  }

  async function writeCalendarRaw(value: { version: 1; appointments: CalendarAppointment[] }): Promise<void> {
    if (protectedMetadata?.isProtected('calendar.json')) {
      await protectedMetadata.write('calendar.json', value);
      return;
    }
    await writeFile(await resolveMetadata('calendar.json', true), JSON.stringify(value, null, 2), 'utf8');
  }

  async function readCalendarFile(): Promise<CalendarAppointment[]> {
    const parsed: unknown = await readCalendarRaw();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [];
    return cleanAppointments((parsed as { appointments?: unknown }).appointments);
  }

  async function getCalendar(): Promise<CalendarAppointment[]> {
    return readCalendarFile();
  }

  async function saveCalendar(
    appointments: CalendarAppointment[],
    options?: { source?: 'local' | 'sync' },
  ): Promise<CalendarAppointment[]> {
    const cleaned = cleanAppointments(appointments);
    // Sync-applied changes carry the provider's timestamps and must not be
    // re-stamped or tombstoned, or the next sync would echo them back.
    if (options?.source === 'sync') {
      await writeCalendarRaw({ version: 1, appointments: cleaned });
      return cleaned;
    }
    const stored = await readCalendarFile();
    const storedById = new Map(stored.map((item) => [item.id, item]));
    const now = new Date().toISOString();
    const stamped = cleaned.map((item) => {
      const previous = storedById.get(item.id);
      if (!previous) return { ...item, updatedAt: now };
      if (sameAppointmentContent(previous, item)) {
        return previous.updatedAt ? { ...item, updatedAt: previous.updatedAt } : item;
      }
      return { ...item, updatedAt: now };
    });
    await writeCalendarRaw({ version: 1, appointments: stamped });
    // Tombstones are reconciled on every local save: deletions add one, and
    // re-adding an appointment prunes its tombstone so a later sync does not
    // delete an appointment that exists locally again.
    const incomingIds = new Set(stamped.map((item) => item.id));
    const deleted = stored.filter((item) => !incomingIds.has(item.id));
    const state = await readSyncStateFile();
    const merged = cleanSyncState({
      ...state,
      tombstones: [
        ...state.tombstones,
        ...deleted.map((item) => ({
          id: item.id,
          deletedAt: now,
          ...(item.provider ? { provider: item.provider } : {}),
          ...(item.externalId ? { externalId: item.externalId } : {}),
        })),
      ],
    });
    const tombstones = pruneTombstones(merged.tombstones, stamped);
    if (JSON.stringify(tombstones) !== JSON.stringify(state.tombstones)) {
      await writeSyncStateRaw({ version: 1, providers: merged.providers, tombstones });
    }
    return stamped;
  }

  async function writeSyncStateRaw(value: SyncStateFile): Promise<void> {
    if (protectedMetadata?.isProtected('calendar-sync.json')) {
      await protectedMetadata.write('calendar-sync.json', value);
      return;
    }
    await writeFile(await resolveMetadata('calendar-sync.json', true), JSON.stringify(value, null, 2), 'utf8');
  }

  async function readSyncStateRaw(): Promise<unknown> {
    if (protectedMetadata?.isProtected('calendar-sync.json')) {
      return protectedMetadata.read('calendar-sync.json');
    }
    const syncStatePath = await resolveMetadata('calendar-sync.json', true);
    try {
      return JSON.parse(await readFile(syncStatePath, 'utf8'));
    } catch {
      return null;
    }
  }

  async function readSyncStateFile(): Promise<SyncStateFile> {
    const parsed: unknown = await readSyncStateRaw();
    return cleanSyncState(parsed);
  }

  async function getSyncState(): Promise<SyncStateFile> {
    return readSyncStateFile();
  }

  async function saveSyncState(state: SyncStateFile): Promise<SyncStateFile> {
    const cleaned = cleanSyncState(state);
    await writeSyncStateRaw(cleaned);
    return cleaned;
  }

  /** Idempotent path-prefix migration of bookmarks and reading positions after a move. */
  async function migrateManifestPaths(sourceRelative: string, nextRelative: string) {
    if (!libraryManifest) return;
    let changed = false;
    for (const key of Object.keys(libraryManifest.files)) {
      if (key === sourceRelative || key.startsWith(`${sourceRelative}/`)) {
        libraryManifest.files[`${nextRelative}${key.slice(sourceRelative.length)}`] = libraryManifest.files[key];
        delete libraryManifest.files[key];
        changed = true;
      }
    }
    if (changed) libraryEncryption?.manifestChanged(libraryManifest);
  }

  async function migrateMoveMetadata(sourceRelative: string, nextRelative: string): Promise<void> {
    await migrateManifestPaths(sourceRelative, nextRelative);
    // Read bookmarks.json raw: getBookmarks() drops entries whose files are
    // missing, which after a rename (or a crash mid-move) is exactly the
    // stale source path this migration exists to fix.
    let bookmarks: VaultBookmark[] = [];
    try {
      const parsed: unknown = await readBookmarksRaw();
      if (Array.isArray(parsed)) {
        bookmarks = parsed.filter(
          (item): item is VaultBookmark =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as VaultBookmark).id === 'string' &&
            typeof (item as VaultBookmark).path === 'string' &&
            typeof (item as VaultBookmark).title === 'string' &&
            typeof (item as VaultBookmark).created === 'string',
        );
      }
    } catch {
      bookmarks = [];
    }
    const updatedBookmarks = bookmarks.map((bookmark) =>
      bookmark.path === sourceRelative || bookmark.path.startsWith(`${sourceRelative}/`)
        ? {
            ...bookmark,
            path: `${nextRelative}${bookmark.path.slice(sourceRelative.length)}`,
            ...(bookmark.path === sourceRelative &&
            (isNotePath(sourceRelative) || path.extname(sourceRelative).toLowerCase() === '.pdf')
              ? { title: path.posix.basename(nextRelative, path.posix.extname(nextRelative)) }
              : {}),
          }
        : bookmark,
    );
    if (updatedBookmarks.some((bookmark, index) => bookmark !== bookmarks[index])) {
      await writeBookmarksRaw(updatedBookmarks);
    }
    // Favorites follow renames and moves the same way: a path prefix
    // rewrite, and a rename refreshes the name only when it still
    // matches the old auto-derived title.
    let favorites: VaultFavorite[] = [];
    try {
      const parsed: unknown = await readFavoritesRaw();
      if (Array.isArray(parsed)) {
        favorites = parsed.map((item) => normalizeFavorite(item)).filter((item): item is VaultFavorite => item !== null);
      }
    } catch {
      favorites = [];
    }
    const oldAutoName = path.posix.basename(sourceRelative, path.posix.extname(sourceRelative));
    const updatedFavorites = favorites.map((favorite) =>
      favorite.path === sourceRelative || favorite.path.startsWith(`${sourceRelative}/`)
        ? {
            ...favorite,
            path: `${nextRelative}${favorite.path.slice(sourceRelative.length)}`,
            ...(favorite.path === sourceRelative && favorite.name === oldAutoName
              ? { name: path.posix.basename(nextRelative, path.posix.extname(nextRelative)) }
              : {}),
          }
        : favorite,
    );
    if (updatedFavorites.some((favorite, index) => favorite !== favorites[index])) {
      await writeFavoritesRaw(updatedFavorites);
    }
    const positions = await readReadingPositions();
    const updatedPositions = positions.map((position) =>
      position.path === sourceRelative || position.path.startsWith(`${sourceRelative}/`)
        ? { ...position, path: `${nextRelative}${position.path.slice(sourceRelative.length)}` }
        : position,
    );
    if (updatedPositions.some((position, index) => position !== positions[index])) {
      await writeReadingPositions(updatedPositions);
    }
    // Bibliography entries are keyed by notebook path, so a notebook move
    // carries its entries along; entries inside a moved notebook follow too.
    const bibliography = await readBibliographyFile();
    let bibliographyChanged = false;
    const movedBibliography: Record<string, BibliographyEntry[]> = {};
    for (const [notebookPath, entries] of Object.entries(bibliography)) {
      if (notebookPath === sourceRelative || notebookPath.startsWith(`${sourceRelative}/`)) {
        const next = `${nextRelative}${notebookPath.slice(sourceRelative.length)}`;
        movedBibliography[next] = entries.map((entry) => ({ ...entry, notebookPath: next }));
        bibliographyChanged = true;
      } else {
        movedBibliography[notebookPath] = entries;
      }
    }
    if (bibliographyChanged) await writeBibliographyRaw(movedBibliography);
    // Task links follow moves on both ends: the task's own note
    // (taskPath and the path prefix of taskId) and the link target.
    // Because this runs inside migrateMoveMetadata, crash recovery
    // rolls it forward the same way the live move does.
    const taskLinks = await readTaskLinksFile();
    const migratedLinks = migrateTaskLinks(taskLinks, sourceRelative, nextRelative);
    if (migratedLinks !== taskLinks) {
      await writeTaskLinksRaw({ version: 1, links: migratedLinks });
    }
    // Calendar appointment links follow moves the same way. Links are
    // local-only and excluded from sync change detection, and the
    // appointment ids are untouched, so this cannot echo to a provider.
    const appointments = await readCalendarFile();
    const migratedAppointments = migrateCalendarAppointments(appointments, sourceRelative, nextRelative);
    if (migratedAppointments !== appointments) {
      await writeCalendarRaw({ version: 1, appointments: migratedAppointments });
    }
  }

  /** Relative paths of the notes in hidden task storage, or [] when there is no storage yet. */
  async function listTaskStorageNotes(): Promise<string[]> {
    let children;
    try {
      children = await readdir(await resolveEntry(TASK_STORAGE_DIR, true), { withFileTypes: true });
    } catch {
      return [];
    }
    return children
      .filter((child) => child.isFile() && isNotePath(child.name))
      .map((child) => `${TASK_STORAGE_DIR}/${child.name}`);
  }

  /**
   * Hidden task notes with their contents, for the reminder service:
   * its note collection walks the vault entries, so without this the
   * reminders of dialog-created tasks would never fire.
   */
  async function getTaskStorageNotes(): Promise<Array<{ path: string; content: string }>> {
    const notes: Array<{ path: string; content: string }> = [];
    for (const notePath of await listTaskStorageNotes()) {
      try {
        notes.push({ path: notePath, content: await readNote(notePath) });
      } catch {
        // One unreadable note must not break reminder collection.
      }
    }
    return notes;
  }

  /**
   * Drop metadata entries for an item that left this library in a
   * cross-library cut: bookmarks, reading positions, bibliography
   * entries, task links, and calendar appointment links at or under
   * the path. A metadata file that cannot be read — protected metadata
   * this caller cannot open, or a malformed file — is left alone; its
   * entries read as missing on next open instead of being wiped.
   */
  async function removeMetadataForPath(relative: string): Promise<void> {
    const atOrUnder = (candidate: string) => candidate === relative || candidate.startsWith(`${relative}/`);
    try {
      const parsed: unknown = await readBookmarksRaw();
      if (Array.isArray(parsed)) {
        const kept = parsed.filter(
          (item) =>
            !(
              typeof item === 'object' &&
              item !== null &&
              typeof (item as VaultBookmark).path === 'string' &&
              atOrUnder((item as VaultBookmark).path)
            ),
        );
        if (kept.length !== parsed.length) await writeBookmarksRaw(kept as VaultBookmark[]);
      }
    } catch {
      // Leave protected or malformed bookmark metadata alone.
    }
    try {
      const positions = await readReadingPositions();
      const kept = positions.filter((position) => !atOrUnder(position.path));
      if (kept.length !== positions.length) await writeReadingPositions(kept);
    } catch {
      // Leave protected or malformed reading-position metadata alone.
    }
    try {
      const bibliography = await readBibliographyFile();
      const kept: Record<string, BibliographyEntry[]> = {};
      let changed = false;
      for (const [notebookPath, entries] of Object.entries(bibliography)) {
        if (atOrUnder(notebookPath)) {
          changed = true;
          continue;
        }
        kept[notebookPath] = entries;
      }
      if (changed) await writeBibliographyRaw(kept);
    } catch {
      // Leave protected or malformed bibliography metadata alone.
    }
    try {
      const links = await readTaskLinksFile();
      const kept = links.filter((link) => !atOrUnder(link.taskPath) && !atOrUnder(link.target));
      if (kept.length !== links.length) {
        const dismissed = await readDismissedTaskAutoLinksFile();
        await writeTaskLinksRaw({ version: 1, links: cleanTaskLinks(kept), dismissedAutoLinks: dismissed });
      }
    } catch {
      // Leave protected or malformed task-link metadata alone.
    }
    try {
      const appointments = await readCalendarFile();
      let changed = false;
      const kept = appointments.map((appointment) => {
        if (!appointment.link || !atOrUnder(appointment.link.path)) return appointment;
        changed = true;
        const rest: CalendarAppointment = { ...appointment };
        delete rest.link;
        return rest;
      });
      if (changed) await writeCalendarRaw({ version: 1, appointments: kept });
    } catch {
      // Leave protected or malformed calendar metadata alone.
    }
    if (libraryManifest) {
      let changed = false;
      for (const key of Object.keys(libraryManifest.files)) {
        if (atOrUnder(key)) {
          delete libraryManifest.files[key];
          changed = true;
        }
      }
      if (changed) libraryEncryption?.manifestChanged(libraryManifest);
    }
  }

  async function getTasks() {
    const notes: string[] = [];
    const collect = (entries: VaultEntry[]) =>
      entries.forEach((entry) => {
        if (entry.kind === 'note') notes.push(entry.path);
        if (entry.children) collect(entry.children);
      });
    collect((await getVault()).entries);
    // Hidden task storage is outside the vault entries: its notes are
    // listed here so the Tasks view still shows them.
    notes.push(...(await listTaskStorageNotes()));
    const taskGroups = await Promise.all(
      notes.map(async (notePath) => {
        // One unreadable note (a cloud placeholder, a corrupt file)
        // must not break task listing for the whole library — or task
        // creation, which returns this list. Its tasks simply do not
        // contribute until the note can be read again, like the
        // reminder collection and the front-matter index already do.
        let content: string;
        try {
          content = await readNote(notePath);
        } catch {
          return [];
        }
        return path.extname(notePath).toLowerCase() === '.html'
          ? parseHtmlTasks(content, notePath)
          : parseMarkdownTasks(content, notePath);
      }),
    );
    return taskGroups.flat();
  }

  function toggleTask(
    relativePath: string,
    taskLocation: string | number,
    complete: boolean,
    revision?: string,
    assertCurrent?: () => void,
  ) {
    return serializeNoteWrite(async () => {
      assertCurrent?.();
      const target = await resolveEntry(relativePath);
      assertCurrent?.();
      const original = decodeNoteBytes(relativePath, await readFile(target));
      assertCurrent?.();
      if (path.extname(target).toLowerCase() === '.html') {
        if (
          typeof taskLocation !== 'string' ||
          !/^[\w-]{8,80}$/.test(taskLocation) ||
          !/^[\da-f]{64}$/i.test(revision ?? '')
        ) {
          throw new Error('Invalid HTML task update request.');
        }

        const currentRevision = createHash('sha256').update(original, 'utf8').digest('hex');
        if (currentRevision !== revision) throw new Error('Note changed on disk. Refresh tasks before toggling.');
        await replaceNote(relativePath, toggleHtmlTask(original, taskLocation, complete), original, assertCurrent);
        assertCurrent?.();
        await refreshSearchIndex();
        assertCurrent?.();
        const tasks = await getTasks();
        assertCurrent?.();
        return tasks;
      }
      if (
        path.extname(target).toLowerCase() !== '.md' ||
        typeof taskLocation !== 'number' ||
        !Number.isInteger(taskLocation) ||
        taskLocation < 1
      ) {
        throw new Error('Invalid task location.');
      }
      const lines = original.split(/\r?\n/);
      if (revision !== undefined && createHash('sha256').update(original, 'utf8').digest('hex') !== revision) {
        throw new Error('Note changed on disk. Refresh tasks before toggling.');
      }
      const index = taskLocation - 1;
      const line = lines[index];
      if (line === undefined || !/^\s*[-*+]\s+\[[ xX]\]\s+/.test(line)) {
        throw new Error('The task no longer exists at this location.');
      }
      lines[index] = line.replace(/^(\s*[-*+]\s+\[)[ xX](\]\s+)/, `$1${complete ? 'x' : ' '}$2`);
      await replaceNote(relativePath, lines.join('\n'), original, assertCurrent);
      assertCurrent?.();
      await refreshSearchIndex();
      assertCurrent?.();
      const tasks = await getTasks();
      assertCurrent?.();
      return tasks;
    });
  }

  function setHtmlTaskDueDate(relativePath: string, taskId: string, dueDate: string, revision: string) {
    return serializeNoteWrite(async () => {
      const target = await resolveEntry(relativePath);
      if (
        path.extname(target).toLowerCase() !== '.html' ||
        !/^[\w-]{8,80}$/.test(taskId) ||
        !/^[\da-f]{64}$/i.test(revision)
      ) {
        throw new Error('Invalid HTML task update request.');
      }
      const original = decodeNoteBytes(relativePath, await readFile(target));
      if (createHash('sha256').update(original, 'utf8').digest('hex') !== revision) {
        throw new Error('Note changed on disk. Refresh tasks before updating this task.');
      }
      await replaceNote(relativePath, updateHtmlTaskDueDate(original, taskId, dueDate), original);
      await refreshSearchIndex();
      return getTasks();
    });
  }

  function setHtmlTaskSchedule(relativePath: string, taskId: string, schedule: TaskSchedule, revision: string) {
    return serializeNoteWrite(async () => {
      const target = await resolveEntry(relativePath);
      if (
        path.extname(target).toLowerCase() !== '.html' ||
        !/^[\w-]{8,80}$/.test(taskId) ||
        !/^[\da-f]{64}$/i.test(revision) ||
        typeof schedule?.dueDate !== 'string' ||
        typeof schedule?.dueTime !== 'string' ||
        typeof schedule?.remindAt !== 'string'
      ) {
        throw new Error('Invalid HTML task schedule request.');
      }
      const original = decodeNoteBytes(relativePath, await readFile(target));
      if (createHash('sha256').update(original, 'utf8').digest('hex') !== revision) {
        throw new Error('Note changed on disk. Refresh tasks before updating this task.');
      }
      await replaceNote(relativePath, updateHtmlTaskSchedule(original, taskId, schedule), original);
      await refreshSearchIndex();
      return getTasks();
    });
  }

  function setHtmlTaskPriority(relativePath: string, taskId: string, priority: string, revision: string) {
    return serializeNoteWrite(async () => {
      const target = await resolveEntry(relativePath);
      if (
        path.extname(target).toLowerCase() !== '.html' ||
        !/^[\w-]{8,80}$/.test(taskId) ||
        !/^[\da-f]{64}$/i.test(revision) ||
        typeof priority !== 'string'
      ) {
        throw new Error('Invalid HTML task priority request.');
      }
      const original = decodeNoteBytes(relativePath, await readFile(target));
      if (createHash('sha256').update(original, 'utf8').digest('hex') !== revision) {
        throw new Error('Note changed on disk. Refresh tasks before updating this task.');
      }
      await replaceNote(relativePath, updateHtmlTaskPriority(original, taskId, priority), original);
      await refreshSearchIndex();
      return getTasks();
    });
  }

  async function getLinkIndex(): Promise<VaultLinkIndex> {
    const notes: Array<{ path: string; content: string }> = [];
    const collect = async (entries: VaultEntry[]) => {
      for (const entry of entries) {
        // One unreadable note (a cloud placeholder, a corrupt file)
        // must not break the link index for the whole library, any
        // more than it breaks task listing.
        if (entry.kind === 'note') {
          try {
            notes.push({ path: entry.path, content: await readNote(entry.path) });
          } catch {
            // Skipped: its links simply do not contribute until the
            // note can be read again.
          }
        }
        if (entry.children) await collect(entry.children);
      }
    };
    const vault = await getVault();
    await collect(vault.entries);
    const index = buildVaultLinkIndex(notes, vault.entries);
    if (protectedMetadata?.isProtected('links.json')) await protectedMetadata.write('links.json', index);
    else await writeFile(await resolveMetadata('links.json', true), JSON.stringify(index, null, 2), 'utf8');
    return index;
  }

  async function getBookmarks(): Promise<VaultBookmark[]> {
    // Protected reads fail closed: a tampered protected store throws
    // here instead of being mistaken for an empty bookmark list that
    // a later toggle would then write back over the real data.
    const parsed: unknown = await readBookmarksRaw();
    try {
      const candidates = Array.isArray(parsed)
        ? parsed.filter(
            (item): item is VaultBookmark =>
              typeof item === 'object' &&
              item !== null &&
              typeof (item as VaultBookmark).id === 'string' &&
              typeof (item as VaultBookmark).path === 'string' &&
              typeof (item as VaultBookmark).title === 'string' &&
              typeof (item as VaultBookmark).created === 'string',
          )
        : [];
      const existing = await Promise.all(
        candidates.map(async (bookmark) => {
          try {
            const target = await resolveEntry(bookmark.path);
            if (
              !isNotePath(target) &&
              path.extname(target).toLowerCase() !== '.docx' &&
              path.extname(target).toLowerCase() !== '.pdf'
            )
              return null;
            const anchor = sanitizeBookmarkAnchor(bookmark.anchor);
            const clean: VaultBookmark = {
              id: bookmark.id,
              path: bookmark.path,
              title: bookmark.title,
              created: bookmark.created,
            };
            if (anchor) clean.anchor = anchor;
            if (typeof bookmark.name === 'string' && bookmark.name.trim())
              clean.name = bookmark.name.trim().slice(0, 200);
            if (typeof bookmark.context === 'string' && bookmark.context.trim())
              clean.context = bookmark.context.trim().slice(0, 200);
            return clean;
          } catch {
            return null;
          }
        }),
      );
      return existing.filter((bookmark): bookmark is VaultBookmark => bookmark !== null);
    } catch {
      return [];
    }
  }

  async function toggleBookmark(relativePath: string) {
    const target = await resolveEntry(relativePath);
    if (!isNotePath(target) && path.extname(target).toLowerCase() !== '.docx') {
      throw new Error('Only notes and DOCX documents can be bookmarked.');
    }
    const bookmarks = await getBookmarks();
    const next = bookmarks.some((bookmark) => bookmark.path === relativePath)
      ? bookmarks.filter((bookmark) => bookmark.path !== relativePath)
      : [
          ...bookmarks,
          {
            id: relativePath,
            path: relativePath,
            title: path.basename(relativePath, path.extname(relativePath)),
            created: new Date().toISOString(),
          },
        ];
    await writeBookmarksRaw(next);
    return next;
  }

  /** Add a bookmark, optionally anchored to a heading or character position. Idempotent per path+anchor. */
  async function addBookmark(relativePath: string, anchor?: BookmarkAnchor, name?: string, context?: string) {
    const target = await resolveEntry(relativePath);
    if (
      !isNotePath(target) &&
      path.extname(target).toLowerCase() !== '.docx' &&
      path.extname(target).toLowerCase() !== '.pdf'
    ) {
      throw new Error('Only notes, DOCX documents, and PDFs can be bookmarked.');
    }
    const cleanAnchor = sanitizeBookmarkAnchor(anchor);
    const bookmarks = await getBookmarks();
    const duplicate = bookmarks.some(
      (bookmark) =>
        bookmark.path === relativePath &&
        JSON.stringify(bookmark.anchor ?? null) === JSON.stringify(cleanAnchor ?? null),
    );
    if (duplicate) return bookmarks;
    const next = [
      ...bookmarks,
      {
        id: randomUUID(),
        path: relativePath,
        title:
          cleanAnchor?.kind === 'heading'
            ? cleanAnchor.text
            : path.basename(relativePath, path.extname(relativePath)),
        created: new Date().toISOString(),
        ...(cleanAnchor ? { anchor: cleanAnchor } : {}),
        ...(name?.trim() ? { name: name.trim().slice(0, 200) } : {}),
        ...(cleanAnchor?.kind === 'offset' && context?.trim()
          ? { context: context.trim().slice(0, 200) }
          : {}),
      },
    ];
    await writeBookmarksRaw(next);
    return next;
  }

  async function removeBookmark(id: string) {
    const bookmarks = await getBookmarks();
    const next = bookmarks.filter((bookmark) => bookmark.id !== id);
    if (next.length !== bookmarks.length) {
      await writeBookmarksRaw(next);
    }
    return next;
  }

  /** Favorites whose targets still exist, in display order. A deleted target vanishes silently. */
  async function getFavorites(): Promise<VaultFavorite[]> {
    // Protected reads fail closed: a tampered protected store throws
    // here instead of being mistaken for an empty favorites list that
    // a later add would then write back over the real data.
    const parsed: unknown = await readFavoritesRaw();
    const candidates = Array.isArray(parsed)
      ? parsed.map((item) => normalizeFavorite(item)).filter((item): item is VaultFavorite => item !== null)
      : [];
    const existing = await Promise.all(
      candidates.map(async (favorite) => {
        try {
          await resolveEntry(favorite.path);
          return favorite;
        } catch {
          return null;
        }
      }),
    );
    const live = existing.filter((favorite): favorite is VaultFavorite => favorite !== null);
    // Backfill on first favorites access (library load): favorites
    // added before auto-assignment existed get the lowest free slots
    // in display order, persisted so the assignment is stable. A
    // favorite deliberately left without a shortcut is marked
    // noShortcut and never touched. A failed write (read-only
    // library folder) must not fail the read: the backfilled list is
    // returned in memory and the same assignment recomputes next load.
    const backfilled = backfillFavoriteShortcuts(live);
    if (backfilled !== live) {
      await writeFavoritesRaw(backfilled).catch(() => undefined);
    }
    return backfilled;
  }

  /** The favorite kind for a target, mirroring the library scan's classification. */
  async function favoriteKindFor(relativePath: string, target: string): Promise<VaultFavorite['kind']> {
    const stat = await lstat(target).catch(() => null);
    if (stat?.isDirectory()) return 'notebook';
    if (isAliusPath(relativePath) || isLinkPath(relativePath)) return 'link';
    if (isWebpagePath(relativePath)) return 'webpage';
    if (isNotePath(relativePath)) return 'note';
    return 'attachment';
  }

  /** Add a favorite for any library item. Idempotent per path. */
  async function addFavorite(
    relativePath: string,
    name?: string,
    note?: string,
    assetType?: string,
  ): Promise<VaultFavorite[]> {
    const target = await resolveEntry(relativePath);
    const favorites = await getFavorites();
    if (favorites.some((favorite) => favorite.path === relativePath)) return favorites;
    // The path settles the asset type, whichever surface asked: a
    // '.grid.md' favorite is a Grid and a '.cards.md' favorite is
    // Flashcards even when the caller passed no type, and a '.csv'
    // file is a spreadsheet favorite, never a Grid, even when an older
    // caller still passes the old 'grid' type for it.
    const cleanAssetType = assetTypeIdForPath(relativePath);
    void assetType;
    // Auto-assign the lowest free shortcut slot (Alt+1..Alt+9, then
    // Alt+0), reusing freed slots; no shortcut when all ten are taken.
    const shortcut = nextAvailableFavoriteShortcut(favorites);
    const kind = await favoriteKindFor(relativePath, target);
    const next = [
      ...favorites,
      {
        id: randomUUID(),
        path: relativePath,
        kind,
        // A notebook keeps its whole folder name (dots included); a
        // file loses its extension, compound for cognitive tools.
        name: name?.trim()
          ? name.trim().slice(0, 200)
          : kind === 'notebook'
            ? (relativePath.split('/').at(-1) ?? relativePath)
            : libraryItemDisplayName(relativePath),
        ...(note?.trim() ? { note: note.trim().slice(0, 500) } : {}),
        ...(shortcut ? { shortcut } : {}),
        ...(cleanAssetType ? { assetType: cleanAssetType } : {}),
        order: nextFavoriteOrder(favorites),
        created: new Date().toISOString(),
      },
    ];
    await writeFavoritesRaw(next);
    return next;
  }

  /** Toggle a favorite: add it when missing, remove it when present. */
  async function toggleFavorite(relativePath: string): Promise<VaultFavorite[]> {
    const favorites = await getFavorites();
    if (favorites.some((favorite) => favorite.path === relativePath)) {
      const next = backfillFavoriteShortcuts(
        favorites.filter((favorite) => favorite.path !== relativePath),
      );
      await writeFavoritesRaw(next);
      return next;
    }
    return addFavorite(relativePath);
  }

  async function removeFavorite(id: string): Promise<VaultFavorite[]> {
    const favorites = await getFavorites();
    const remaining = favorites.filter((favorite) => favorite.id !== id);
    const next = backfillFavoriteShortcuts(remaining);
    if (next.length !== favorites.length || next !== remaining) {
      await writeFavoritesRaw(next);
    }
    return next;
  }

  /**
   * Update one favorite's name, note, or shortcut slot. A slot claimed by
   * another favorite moves: the other favorite loses the slot. An empty
   * shortcut clears it.
   */
  async function updateFavorite(
    id: string,
    patch: { name?: string; note?: string; shortcut?: string },
  ): Promise<VaultFavorite[]> {
    const favorites = await getFavorites();
    const favorite = favorites.find((item) => item.id === id);
    if (!favorite) throw new Error('Favorite not found.');
    if (patch.shortcut !== undefined && patch.shortcut !== '' && !isFavoriteShortcutSlot(patch.shortcut)) {
      throw new Error('Favorite shortcut must be Alt+0 through Alt+9.');
    }
    const next = favorites.map((item) => {
      if (patch.shortcut !== undefined && patch.shortcut !== '' && item.id !== id && item.shortcut === patch.shortcut) {
        // The slot moved away from this favorite: mark it so backfill
        // does not quietly hand it a different slot later.
        const rest = { ...item, noShortcut: true };
        delete rest.shortcut;
        return rest;
      }
      if (item.id !== id) return item;
      const updated = { ...item };
      if (patch.name !== undefined && patch.name.trim()) updated.name = patch.name.trim().slice(0, 200);
      if (patch.note !== undefined) {
        if (patch.note.trim()) updated.note = patch.note.trim().slice(0, 500);
        else delete updated.note;
      }
      if (patch.shortcut !== undefined) {
        if (patch.shortcut) {
          updated.shortcut = patch.shortcut;
          delete updated.noShortcut;
        } else {
          // An explicit "No shortcut" choice: backfill must keep it.
          delete updated.shortcut;
          updated.noShortcut = true;
        }
      }
      return updated;
    });
    await writeFavoritesRaw(next);
    return next;
  }

  /**
   * Replace the whole favorites list (the Manage dialog's staged Apply).
   * The list must validate as a whole: every record well-formed, paths
   * unique, no slot claimed twice.
   */
  async function saveFavorites(favorites: unknown): Promise<VaultFavorite[]> {
    const validated = validateFavoritesList(favorites);
    if (!validated) throw new Error('Favorites list is invalid.');
    const existing = await getFavorites();
    const existingPaths = new Set(existing.map((favorite) => favorite.path));
    // A staged row may be new to the list (Manage dialog add, browse
    // add): what must exist is its target, not a prior favorite record
    // for it. Checking membership in the old list instead rejected
    // every staged add at Apply (1.9.37 retest). A new row's kind is
    // recomputed from its target, as addFavorite does, so a staged
    // record cannot mislabel its target type.
    const checked: VaultFavorite[] = [];
    for (const favorite of validated) {
      let target: string;
      try {
        target = await resolveEntry(favorite.path);
      } catch {
        throw new Error('A favorite target no longer exists.');
      }
      if (existingPaths.has(favorite.path)) {
        checked.push(favorite);
      } else {
        // The path settles the asset type for a staged add too: a
        // '.grid.md' row is a Grid even if the staged record carried
        // no type, and a '.csv' row never keeps a stale 'grid' type.
        const assetType = assetTypeIdForPath(favorite.path);
        const staged = { ...favorite, kind: await favoriteKindFor(favorite.path, target) };
        if (assetType) staged.assetType = assetType;
        else delete staged.assetType;
        checked.push(staged);
      }
    }
    // Staged removals in this same Apply may free a slot for a
    // shortcut-less favorite that never had one assigned; a
    // deliberate "No shortcut" (noShortcut) is left alone.
    const next = backfillFavoriteShortcuts(checked);
    await writeFavoritesRaw(next);
    return next;
  }

  async function readReadingPositions(): Promise<ReadingPosition[]> {
    const filePath = await resolveMetadata('reading-positions.json', true);
    try {
      const parsed: unknown = JSON.parse(await readFile(filePath, 'utf8'));
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is ReadingPosition => {
          if (typeof item !== 'object' || item === null) return false;
          const candidate = item as ReadingPosition;
          if (typeof candidate.path !== 'string' || typeof candidate.updated !== 'string') return false;
          const epubShape = typeof candidate.cfi === 'string' && Number.isInteger(candidate.sectionIndex);
          const noteShape = typeof candidate.heading === 'string' && Number.isInteger(candidate.occurrence);
          return epubShape || noteShape;
        },
      );
    } catch {
      return [];
    }
  }

  async function writeReadingPositions(positions: ReadingPosition[]): Promise<void> {
    await writeFile(await resolveMetadata('reading-positions.json', true), JSON.stringify(positions, null, 2), 'utf8');
  }

  async function getReadingPosition(relativePath: string): Promise<ReadingPosition | null> {
    try {
      await resolveEntry(relativePath);
    } catch {
      return null; // A book deleted outside the app simply has no position.
    }
    const positions = await readReadingPositions();
    return positions.find((position) => position.path === relativePath) ?? null;
  }

  async function setReadingPosition(
    relativePath: string,
    position: ReadingPositionInput & { cfi?: unknown; sectionIndex?: unknown; heading?: unknown; occurrence?: unknown },
  ): Promise<void> {
    const target = await resolveEntry(relativePath);
    const extension = path.extname(target).toLowerCase();
    const positions = await readReadingPositions();
    const retained = positions.filter((entry) => entry.path !== relativePath);
    if (extension === '.epub') {
      if (
        typeof position?.cfi !== 'string' ||
        position.cfi.length > 4096 ||
        (position.cfi !== '' && !position.cfi.startsWith('epubcfi('))
      ) {
        throw new Error('The reading position is invalid.');
      }
      if (!Number.isInteger(position.sectionIndex) || (position.sectionIndex as number) < 0 || (position.sectionIndex as number) > 100_000) {
        throw new Error('The reading position is invalid.');
      }
      retained.push({
        path: relativePath,
        cfi: position.cfi,
        sectionIndex: position.sectionIndex as number,
        updated: new Date().toISOString(),
      });
    } else if (['.md', '.html', '.htm', '.txt'].includes(extension)) {
      const heading = typeof position?.heading === 'string' ? position.heading.trim() : '';
      if (heading.length === 0 || heading.length > 1000) {
        throw new Error('The reading position is invalid.');
      }
      if (!Number.isInteger(position.occurrence) || (position.occurrence as number) < 0 || (position.occurrence as number) > 100_000) {
        throw new Error('The reading position is invalid.');
      }
      retained.push({
        path: relativePath,
        heading,
        occurrence: position.occurrence as number,
        updated: new Date().toISOString(),
      });
    } else {
      throw new Error('Reading positions are saved for ePub documents and notes.');
    }
    retained.sort((a, b) => a.updated.localeCompare(b.updated));
    await writeReadingPositions(retained.slice(-500));
  }

  function setLibraryManifest(manifest: LibraryEncryptionManifest | null) {
    libraryManifest = manifest;
  }

  function libraryEncryptionManifest(): LibraryEncryptionManifest | null {
    return libraryManifest;
  }

  /**
   * Convert every note file to a container, resumably: files already
   * containerized and listed are verified and skipped, the manifest
   * is reported after each file so a crash mid-migration resumes
   * from the persisted state, manifest entries for missing files
   * are pruned, and the state flips to 'active' only at the end.
   * Any inconsistency (unlisted container, listed plaintext) stops
   * the migration loudly instead of guessing.
   */
  async function migrateToLibraryEncryption(assertCurrent: () => void = () => undefined): Promise<void> {
    if (!libraryManifest) throw new Error('Whole-library encryption is not enabled for this library.');
    const key = requireLibraryContentKey();
    const info = await getVault();
    const files: string[] = [];
    const collect = (entries: VaultEntry[]) => {
      for (const entry of entries) {
        if (entry.kind === 'note' || entry.kind === 'attachment' || entry.kind === 'webpage') files.push(entry.path);
        if (entry.children) collect(entry.children);
      }
    };
    collect(info.entries);
    const present = new Set(files);
    let pruned = false;
    for (const listed of Object.keys(libraryManifest.files)) {
      if (!present.has(listed)) {
        delete libraryManifest.files[listed];
        pruned = true;
      }
    }
    if (pruned) libraryEncryption?.manifestChanged(libraryManifest);
    for (const relative of files) {
      assertCurrent();
      const target = await resolveEntry(relative);
      const raw = await readFile(target);
      const existing = libraryManifest.files[relative];
      if (isLibraryContainer(raw)) {
        if (!existing)
          throw new Error(`The file ${relative} is an encryption container but is not in the manifest.`);
        const plain = decryptLibraryFile(key, existing.fileId, raw);
        recordManifestEntry(relative, {
          fileId: existing.fileId,
          plainLength: plain.length,
          containerLength: raw.length,
        });
        continue;
      }
      if (existing) throw new Error(`The file ${relative} should be encrypted but is stored in plaintext.`);
      const fileId = newLibraryFileId();
      const container = encryptLibraryFile(key, fileId, raw);
      await rewriteRawBytes(relative, container, assertCurrent);
      recordManifestEntry(relative, {
        fileId,
        plainLength: raw.length,
        containerLength: container.length,
      });
    }
    if (libraryManifest.state !== 'active') {
      libraryManifest.state = 'active';
      libraryEncryption?.manifestChanged(libraryManifest);
    }
    await refreshSearchIndex();
  }

  /** Atomically replace a file's raw bytes (provenance-preserving). */
  async function rewriteRawBytes(relativePath: string, bytes: Buffer, assertCurrent?: () => void) {
    const target = await resolveEntry(relativePath);
    const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
    try {
      const stat = await lstat(target);
      await writeFile(temporary, bytes, { flag: 'wx', mode: stat.mode & 0o777 });
      await resolveEntry(path.relative(root, temporary));
      await resolveEntry(relativePath);
      const retirePrevious = await preserveProvenance(relativePath, temporary, assertCurrent);
      // Rename over the existing file: on Windows a momentary lock
      // (indexer, antivirus, sync client) refuses this with EPERM/
      // EBUSY, so retry lock errors briefly instead of failing the
      // save (see rename-retry.ts).
      await renameWithLockRetry(temporary, target, assertCurrent);
      await retirePrevious().catch(() => undefined);
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  /**
   * Reverse migration for turning whole-library encryption off:
   * decrypt every listed note back to an ordinary file, removing
   * its manifest entry as it converts so an interruption resumes
   * cleanly (already-plaintext listed files just lose their entry;
   * missing files are pruned). The caller owns the manifest's
   * 'decrypting' state and deletes the manifest file afterwards;
   * when this resolves, the manifest's file map is empty.
   */
  async function migrateFromLibraryEncryption(assertCurrent: () => void = () => undefined): Promise<void> {
    if (!libraryManifest) throw new Error('Whole-library encryption is not enabled for this library.');
    const key = requireLibraryContentKey();
    for (const relative of Object.keys(libraryManifest.files)) {
      assertCurrent();
      const entry = libraryManifest.files[relative];
      if (!entry) continue;
      const target = await resolveEntry(relative).catch(() => null);
      if (target) {
        const raw = await readFile(target);
        if (isLibraryContainer(raw)) {
          const plain = decryptLibraryFile(key, entry.fileId, raw);
          await rewriteRawBytes(relative, plain, assertCurrent);
        } else if (libraryManifest.state !== 'decrypting') {
          throw new Error(`The file ${relative} should be encrypted but is stored in plaintext.`);
        }
      }
      delete libraryManifest.files[relative];
      libraryEncryption?.manifestChanged(libraryManifest);
    }
    await refreshSearchIndex();
  }

  return {
    initialize,
    getVault,
    readNote,
    setLibraryManifest,
    libraryEncryptionManifest,
    migrateToLibraryEncryption,
    migrateFromLibraryEncryption,
    decodeFileBytes,
    libraryEncryptionCovers,
    // The asset store's save path: same staging, baseline and
    // encryption behavior as replaceNote, without the note-path
    // restriction (assets include .csv and .json sources).
    replaceTextFile: replaceNote,
    replaceDocumentBytes,
    saveNote,
    createFolder,
    createNote,
    createSpreadsheet,
    createLink,
    saveLink,
    resolveAlius,
    createAlius,
    saveAlius,
    createTask,
    importFile,
    importEntry,
    getProvenance,
    recordProvenance,
    removeProvenance,
    adoptAuthenticatedNote,
    createDocument,
    preserveProvenance,
    adoptEncryptedNote,
    pruneProvenance: (assertCurrent?: () => void) => provenance.prune(assertCurrent),
    setProtection,
    copyEntry,
    pasteEntryFromLibrary,
    removeMetadataForPath,
    getItemStats,
    readItemBytes,
    assertNotProtected,
    pruneProtection: (assertCurrent?: () => void) => protection.prune(assertCurrent),
    renameEntry,
    moveEntry,
    migrateMoveMetadata,
    getTasks,
    getTaskStorageNotes,
    toggleTask,
    setHtmlTaskDueDate,
    setHtmlTaskSchedule,
    setHtmlTaskPriority,
    getLinkIndex,
    getBookmarks,
    toggleBookmark,
    addBookmark,
    removeBookmark,
    getFavorites,
    toggleFavorite,
    addFavorite,
    removeFavorite,
    updateFavorite,
    saveFavorites,
    getBibliography,
    saveBibliography,
    getTaskLinks,
    saveTaskLinks,
    getDismissedTaskAutoLinks,
    saveDismissedTaskAutoLinks,
    getCalendar,
    saveCalendar,
    getSyncState,
    saveSyncState,
    getReadingPosition,
    setReadingPosition,
    resolveEntry,
    validatePdfAnnotationDocument,
    validateDocxAnnotationDocument,
    validateEpubAnnotationDocument,
    readDocxStructure,
    readSpreadsheet,
    readSlideDeck,
    saveSpreadsheet,
    saveSpreadsheetAsXlsx,
    resolveMetadata,
    search,
    getTags,
    getFileTags,
    getFrontMatterIndex,
    refreshSearchIndex,
    startWatcher,
    dispose,
  };
}
