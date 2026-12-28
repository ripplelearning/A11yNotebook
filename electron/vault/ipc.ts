// Owns the narrow, validated IPC boundary for local vault filesystem operations.
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { app, clipboard, ClipboardItem, dialog, ipcMain, Notification, protocol, shell, type IpcMainInvokeEvent } from 'electron';
import { IPC_CHANNELS } from '../../src/shared/ipc';
import { createVaultService, NoteReadSizeLimitError } from './service';
import { createAnnotationStore } from './annotations';
import { createPdfFormValueStore } from './pdf-form-values';
import { createTemplateLinkStore } from './template-links';
import { applyPdfFormValues } from './pdf-form-export';
import { createMetadataStore } from './metadata';
import {
  createProtectedMetadataStore,
  readBoundedMetadata,
  writeProtectedSecurityConfig,
  type ProtectedMetadataAccess,
} from './metadata-protection';
import type {
  MetadataProtectionStatus,
  ProtectedStoreName,
} from '../../src/shared/metadata-protection';
import {
  EXTENDABLE_PROTECTED_STORES,
  PROTECTED_STORE_NAMES,
} from '../../src/shared/metadata-protection';
import {
  buildSystemClipboardPayload,
  parseDropFilesPayload,
  parseFilenamesPlist,
  parseOsClipboardFormatName,
  parsePlainTextPaths,
  parseUriList,
} from '../../src/shared/system-clipboard';
import { DEFAULT_REMINDER_DEFAULTS, validateReminderDefaults } from '../../src/shared/reminder-defaults';
import { AUDIO_TYPES, DOCUMENT_TYPES, IMAGE_TYPES, protocolPath, readConvertedAttachment, readTextAttachment } from './attachments';
import { buildEmailMessage } from './email-message';
import { readDocumentAttachment } from './document-preview';
import { captureWebPage } from './web-capture';
import { lookupThesaurus } from './thesaurus';
import { fetchDictionaryDefinitions } from './dictionary';
import { fetchCitationMetadata } from './citation-metadata';
import { sanitizeHtmlFragment, standaloneHtml } from './html-sanitize';
import { planLinkRepair, type NoteSource } from './link-repair';
import { DEFAULT_SETTINGS, stripLibraryScopedSettings, validateSettings } from '../../src/shared/settings';
import { isAudioPath } from '../../src/shared/audio';
import { sanitizeBookmarkAnchor } from '../../src/shared/bookmark-anchors';
import { dropLinksForDeletedPath, dropLinksToDeletedPath } from '../../src/shared/task-links';
import type { VaultChangedEvent } from '../../src/shared/search';
import type { NewAnnotation, AnnotationUpdate } from '../../src/shared/annotations';
import type { NewPdfAnnotation, PdfAnnotationUpdate } from '../../src/shared/pdf-annotation';
import type { PdfFormValues, PdfFormValuesRecord } from '../../src/shared/pdf-form';
import { OCR_MAX_FILE_BYTES, ocrCopyFileName } from '../../src/shared/ocr';
import {
  FILE_METADATA_FILENAME,
  isEmptyFileMetadata,
  normalizeFileMetadata,
} from '../../src/shared/file-metadata';
import {
  SPREADSHEET_HEADERS_FILENAME,
  copySpreadsheetHeadersStore,
  isEmptySpreadsheetHeadersBySheet,
  normalizeSpreadsheetHeaders,
  normalizeSpreadsheetHeadersBySheet,
} from '../../src/shared/spreadsheet-headers';
import type { DocxAnnotationUpdate, NewDocxAnnotation } from '../../src/shared/docx-annotations';
import type { EpubAnnotationUpdate, NewEpubAnnotation } from '../../src/shared/epub-annotations';
import type { ReadingPositionInput, VaultEntry, VaultInfo } from '../../src/shared/types';
import type { ImportPending } from '../../src/shared/alius';
import type { SyncStateFile } from '../../src/shared/calendar-sync';
import { createLockedDueWatcher, type DueSnapshotEntry } from './locked-due';
import {
  createLibraryEncryptionManifest,
  openLibraryContentKey,
  validateLibraryEncryptionManifest,
  type LibraryEncryptionManifest,
} from './library-manifest';
import { LOCKED_DUE_SNAPSHOT_FILE, serializeDueSnapshot, validateDueSnapshot } from './locked-due-store';
import {
  createScheduledReminderManager,
  planWake,
  REMINDER_WAKE_ARG,
  type ScheduledReminderManager,
} from '../scheduled-reminders';
import { parseMoveJournal, planMoveRecovery, type MoveJournal } from './move-journal';
import { createReminderService, migrateReminderStorePaths, parseTaskReminders, validateReminderStore } from './reminders';
import type { CreateReminderInput, VaultReminderEvent, SnoozeDuration } from '../../src/shared/reminders';
import { lockedDueText, type LockedDueKind } from '../../src/shared/reminders';
import { applyReminderDefaults, createReminderDefaultsStore } from './reminder-defaults';
import { createAssetStore } from './assets';
import { createAssetDraftStore } from './asset-drafts';
import {
  IMPORT_EXTENSIONS,
  POINTER_EXTENSIONS,
  convertImportedBytes,
  importedCopyPath,
  isEncryptedNoteSource,
  readImportSource,
  readPointerFile,
} from './import';
import { isExternalDocumentPath } from './external-documents';
import { importAsOptions, type ImportAsType } from '../../src/shared/import-types';
import { isRootCognitiveAssetPath, libraryItemDisplayName } from '../../src/shared/assets';
import { openWithWindows } from './open-with';
import { createLocalLibrary } from './create-library';
import { copyLibrary, resolveBackupDestination } from './library-backup';
import { createAutoBackup } from './auto-backup';
import {
  copyFolder,
  inspectPasteSource,
  organizeLibraryOrphans,
  resolveUniqueFolder,
} from './paste';
import { createAuditStore, runAudited, type AuditAttempt, type AuditOperation } from './audit';
import {
  completeVaultDataKeyRotation,
  createVaultSecurityConfig,
  completeRecoverableCredentialMigration,
  decryptPasswordEncryptedNote,
  decryptRecord,
  encryptRecord,
  isEncryptedRecord,
  isPasswordEncryptedNote,
  encryptNoteWithPassword,
  generateVaultRecoveryKey,
  prepareVaultRecovery,
  reencryptPasswordNote,
  resetVaultPasswordWithRecovery,
  revokeVaultRecoveryKey,
  rotateVaultDataKey,
  rotateVaultRecoveryKey,
  updateRecoverableCredentials,
  updateRecoverableCredentialText,
  unwrapLegacyVaultKey,
  unlockPasswordEncryptedNote,
  unlockVault,
  type VaultSecurityConfig,
} from './security';

type TrustedSender = (event: IpcMainInvokeEvent) => boolean;
type VaultService = ReturnType<typeof createVaultService>;

const recentFile = () => path.join(app.getPath('userData'), 'recent-vault.json');
let service: VaultService | null = null;
let metadata: ReturnType<typeof createMetadataStore> | null = null;
let annotations: ReturnType<typeof createAnnotationStore> | null = null;
let pdfFormValues: ReturnType<typeof createPdfFormValueStore> | null = null;
let templateLinks: ReturnType<typeof createTemplateLinkStore> | null = null;
let protectedMetadata: ReturnType<typeof createProtectedMetadataStore> | null = null;
let sendChanged: (event: VaultChangedEvent) => void = () => undefined;
let reminderService: ReturnType<typeof createReminderService> | null = null;
let assets: ReturnType<typeof createAssetStore> | null = null;
let securityConfig: VaultSecurityConfig | null = null;
let masterKey: Buffer | null = null;
let securityGeneration = 0;
let assetDraftGeneration = 0;
const noteKeys = new Map<string, Buffer>();
let pendingRecovery: { config: VaultSecurityConfig; key: Buffer | null; vault: VaultService } | null = null;
let idleLockTimer: NodeJS.Timeout | undefined;
let idleLockMinutes = 15;
let sendSecurityLocked: () => void = () => undefined;
let sendReminder: (event: VaultReminderEvent) => void = () => undefined;
// Privacy-safe due snapshot (ids and times only) kept while the library is
// locked, when the reminder service itself is stopped.
let dueSnapshotCache: DueSnapshotEntry[] = [];
let dueSnapshotVaultPath = '';
// Whole-library encryption content key, derived lazily from the
// current master key + manifest and zeroed whenever either changes.
let libraryContentKeyCache: { forKey: Buffer; key: Buffer } | null = null;

function clearLibraryContentKeyCache() {
  libraryContentKeyCache?.key.fill(0);
  libraryContentKeyCache = null;
}
const lockedDueWatcher = createLockedDueWatcher({
  onDue: (vaultPath, due) => {
    const kinds: LockedDueKind[] = [];
    for (const entry of due) if (!kinds.includes(entry.kind)) kinds.push(entry.kind);
    sendReminder({ type: 'locked-due', vaultPath, kinds });
    if (Notification.isSupported()) {
      const { headline, detail } = lockedDueText(kinds, due.length);
      const notification = new Notification({
        title: 'A11y Notebook',
        body: `${headline} ${detail}`,
      });
      notifications.add(notification);
      notification.on('close', () => notifications.delete(notification));
      notification.show();
    }
  },
});

function cancelLockedDueAlerts() {
  lockedDueWatcher.cancel();
}

function armLockedDueAlerts() {
  if (dueSnapshotCache.length && dueSnapshotVaultPath) lockedDueWatcher.arm(dueSnapshotCache, dueSnapshotVaultPath);
  else lockedDueWatcher.cancel();
}

// Exited-process alerts (Windows Task Scheduler). Consent comes from
// the backgroundReminders setting; named wake alerts additionally need
// the backgroundReminderTitles opt-in, which is the only path that
// persists titles into the snapshot. The manager and snapshot sync are
// best-effort and never block reminder operation.
let backgroundRemindersEnabled = false;
let backgroundReminderTitlesEnabled = false;
const scheduledReminders: ScheduledReminderManager = createScheduledReminderManager({});

function reminderLaunchCommand(): { execute: string; args: string[] } {
  return app.isPackaged
    ? { execute: process.execPath, args: [REMINDER_WAKE_ARG] }
    : { execute: process.execPath, args: [app.getAppPath(), REMINDER_WAKE_ARG] };
}

function persistDueSnapshot() {
  if (!service || !dueSnapshotVaultPath) return;
  const vault = service;
  const snapshot = serializeDueSnapshot(dueSnapshotCache, backgroundReminderTitlesEnabled);
  void metadataFor(vault)
    .write(LOCKED_DUE_SNAPSHOT_FILE, snapshot)
    .catch(() => undefined);
}

function syncScheduledReminderTask() {
  // Windows-only feature: never touch the app-path APIs elsewhere
  // (including test harnesses whose Electron mock lacks them).
  if (process.platform !== 'win32') return;
  let command: { execute: string; args: string[] };
  try {
    command = reminderLaunchCommand();
  } catch {
    return;
  }
  void scheduledReminders
    .sync({
      enabled: backgroundRemindersEnabled,
      execute: command.execute,
      args: command.args,
      entries: dueSnapshotCache,
    })
    .catch(() => false);
}

/**
 * Entry point for a Task Scheduler wake launch: read the last opened
 * library's persisted due snapshot, show generic alerts for anything
 * due, drop the fired entries, persist the rest, and re-register the
 * task for the next due time. No library is opened and no content is
 * read by the wake path itself — the snapshot holds ids and times
 * only. Returns true when at least one entry was due, so the caller
 * can open the app window alongside the notification; false when
 * nothing was due. When a reminder is due, the earliest-due
 * reminder is also recorded as the wake focus target, so the opened
 * window can open that reminder's library and focus the reminder.
 * The focus target is one-shot: reading it via getReminderWakeFocus
 * is the renderer's job, and every run resets it first so a stale
 * target can never survive into a later wake.
 */
export interface ReminderWakeFocus {
  libraryPath: string;
  reminderId: string;
}

let pendingWakeFocus: ReminderWakeFocus | null = null;

function getReminderWakeFocus(): ReminderWakeFocus | null {
  return pendingWakeFocus;
}

async function runReminderWake(): Promise<boolean> {
  pendingWakeFocus = null;
  const { lastOpened } = await readRecentVaultFile();
  if (!lastOpened) return false;
  const file = path.join(lastOpened, '.a11ynotebook', LOCKED_DUE_SNAPSHOT_FILE);
  let entries: DueSnapshotEntry[] = [];
  try {
    entries = validateDueSnapshot(JSON.parse(await readFile(file, 'utf8')));
  } catch {
    return false;
  }
  const { due, remaining } = planWake(entries, new Date());
  // Earliest-due reminder wins; flashcards never become the focus
  // target. Ties keep snapshot order (the first entry wins).
  let earliest: DueSnapshotEntry | null = null;
  for (const entry of due) {
    if (entry.kind !== 'reminder') continue;
    if (!earliest || Date.parse(entry.scheduledAt) < Date.parse(earliest.scheduledAt)) earliest = entry;
  }
  if (earliest) pendingWakeFocus = { libraryPath: lastOpened, reminderId: earliest.id };
  if (due.length && Notification.isSupported()) {
    const kinds: LockedDueKind[] = [];
    for (const entry of due) if (!kinds.includes(entry.kind)) kinds.push(entry.kind);
    // Named wake alerts read titles only from the persisted snapshot,
    // which carries them solely under the user's opt-in; locked-library
    // alerts above stay generic either way.
    const titles = due
      .filter((entry) => entry.kind === 'reminder' && entry.title)
      .map((entry) => entry.title as string);
    const { headline, detail } = lockedDueText(kinds, due.length, titles);
    const notification = new Notification({
      title: 'A11y Notebook',
      body: `${headline} ${detail}`,
    });
    notifications.add(notification);
    notification.on('close', () => notifications.delete(notification));
    notification.show();
  }
  if (due.length) {
    const temporary = `${file}.wake-${randomUUID()}.tmp`;
    try {
      // Preserve titles already in the file: a wake launch cannot read
      // settings, so revoking the opt-in takes effect on the next
      // app-run persist, which rewrites the snapshot title-free.
      await writeFile(temporary, JSON.stringify(serializeDueSnapshot(remaining, true), null, 2), { mode: 0o600 });
      await rename(temporary, file);
    } catch {
      await unlink(temporary).catch(() => undefined);
    }
  }
  try {
    const command = reminderLaunchCommand();
    await scheduledReminders
      .sync({ enabled: true, execute: command.execute, args: command.args, entries: remaining })
      .catch(() => false);
  } catch {
    // Re-registration is best-effort; the next app run re-syncs.
  }
  return due.length > 0;
}

const notifications = new Set<Notification>();
const notificationTargets = new Map<Notification, { path: string | undefined }>();
let vaultOperations: Promise<unknown> = Promise.resolve();

function serializeVaultOperation<T>(operation: () => Promise<T>): Promise<T> {
  const result = vaultOperations.then(operation, operation);
  vaultOperations = result.catch(() => undefined);
  return result;
}

async function prepareHtmlExport(content: string, notePath: string, vault: VaultService) {
  let omittedImages = 0;
  let fragment = sanitizeHtmlFragment(content, { allowVaultImages: true });
  const imageTag = /<img\b[^>]*>/gi;
  const replacements: Array<{ source: string; replacement: string }> = [];
  for (const match of fragment.matchAll(imageTag)) {
    const tag = match[0];
    const sourceAttribute = /\bsrc="([^"]*)"/i.exec(tag);
    if (!sourceAttribute) continue;
    const source = sourceAttribute[1];
    if (/^data:image\//i.test(source)) continue;
    try {
      let relative: string;
      if (/^vault-file:\/\/attachment\//i.test(source)) {
        relative = protocolPath(source);
      } else {
        if (/^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(source) || source.includes('\\'))
          throw new Error('Unsafe image path.');
        const decoded = decodeURIComponent(source.split(/[?#]/, 1)[0]);
        relative = path.posix.normalize(path.posix.join(path.posix.dirname(notePath), decoded));
        if (relative === '..' || relative.startsWith('../') || path.posix.isAbsolute(relative))
          throw new Error('Image path leaves the library.');
      }
      if (!IMAGE_TYPES[path.extname(relative).toLowerCase()]) throw new Error('Unsupported image type.');
      const absolute = await vault.resolveEntry(relative);
      const stat = await lstat(absolute);
      if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error('Unsupported image size.');
      const bytes = vault.decodeFileBytes(relative, await readFile(absolute));
      const dataUri = `data:${IMAGE_TYPES[path.extname(relative).toLowerCase()]};base64,${bytes.toString('base64')}`;
      replacements.push({
        source: tag,
        replacement: tag.replace(sourceAttribute[0], `src="${dataUri}"`),
      });
    } catch {
      omittedImages += 1;
      replacements.push({ source: tag, replacement: tag.replace(sourceAttribute[0], 'src=""') });
    }
  }
  for (const replacement of replacements) fragment = fragment.replace(replacement.source, replacement.replacement);
  fragment = sanitizeHtmlFragment(fragment, { renderTaskControls: true });
  return {
    html: standaloneHtml(path.basename(notePath, path.extname(notePath)), fragment),
    omittedImages,
  };
}

function assertTrusted(event: IpcMainInvokeEvent, isTrustedSender: TrustedSender, allowLocked = false) {
  if (!isTrustedSender(event)) throw new Error('Untrusted IPC sender.');
  if (!allowLocked && securityConfig && !masterKey)
    throw new Error('Unlock the library before accessing its contents.');
  if (!allowLocked) resetIdleLock();
}

function captureVaultAccess(event: IpcMainInvokeEvent, isTrustedSender: TrustedSender, allowLocked = false) {
  const vault = requireService();
  const key = masterKey;
  const generation = securityGeneration;
  return {
    vault,
    key,
    assertCurrent: (expectedKey = key) => {
      assertTrusted(event, isTrustedSender, allowLocked);
      if (service !== vault || masterKey !== expectedKey || securityGeneration !== generation)
        throw new Error('The open library or lock state changed. Retry the operation.');
    },
  };
}

function draftStore(assertCurrent: () => void) {
  const store = protectedMetadata;
  if (!store?.enabled()) throw new Error('Encrypted cognitive recovery requires opted-in metadata protection.');
  return createAssetDraftStore({
    read: async () => {
      assertCurrent();
      const value = await store.read('checkpoints');
      assertCurrent();
      return value;
    },
    write: async (value) => {
      assertCurrent();
      await store.write('checkpoints', value, assertCurrent);
      assertCurrent();
    },
  });
}
const draftToken = () => `${securityGeneration}:${assetDraftGeneration}`;

function lockVault() {
  securityGeneration += 1;
  if (idleLockTimer) clearTimeout(idleLockTimer);
  idleLockTimer = undefined;
  const wasUnlocked = masterKey !== null;
  masterKey?.fill(0);
  masterKey = null;
  clearLibraryContentKeyCache();
  for (const key of noteKeys.values()) key.fill(0);
  noteKeys.clear();
  pendingRecovery?.key?.fill(0);
  pendingRecovery = null;
  if (wasUnlocked) {
    reminderService?.stop();
    reminderService = null;
    for (const notification of notifications) notification.close();
    notifications.clear();
    notificationTargets.clear();
    sendSecurityLocked();
    // The service is stopped, but its last due snapshot lets generic,
    // content-free due alerts continue while the library stays locked.
    armLockedDueAlerts();
  }
}

function resetIdleLock() {
  if (idleLockTimer) clearTimeout(idleLockTimer);
  if (!masterKey) return;
  if (idleLockMinutes === 0) return;
  idleLockTimer = setTimeout(lockVault, idleLockMinutes * 60 * 1000);
  idleLockTimer.unref();
}

function presentVault(vault: VaultInfo): VaultInfo {
  return securityConfig && !masterKey ? { ...vault, entries: [] } : vault;
}

function requireService() {
  if (!service) throw new Error('Open a library first.');
  return service;
}

async function externalDocument(vault: VaultService, relative: string) {
  // An Alius opens its original, not the record: the target lives
  // outside the library and is never library-encrypted, so the
  // encryption guard does not apply — the allowlist applies to the
  // target's type instead.
  const alius = await vault.resolveAlius(relative);
  if (alius) {
    const target = alius.target;
    let stat: Awaited<ReturnType<typeof lstat>> | null = null;
    try {
      stat = await lstat(target);
    } catch {
      stat = null;
    }
    if (!stat || !stat.isFile() || stat.isSymbolicLink())
      throw new Error(
        `The original file is no longer available at ${target}. Locate the file or remove the Alius.`,
      );
    if (!isExternalDocumentPath(target))
      throw new Error(
        'Only supported office, text, document, and image files can be opened externally. Executables, scripts, and shortcuts are not supported.',
      );
    if (/\.(?:md|markdown|html?)$/i.test(target)) {
      if (stat.size > 40 * 1024 * 1024)
        throw new Error(
          'This note is too large to safely check for encrypted content. Use Reveal in Explorer to inspect it.',
        );
      if (isEncryptedNoteSource(await readBoundedMetadata(target, 40 * 1024 * 1024)))
        throw new Error('Encrypted notes cannot be opened externally. Export with explicit consent instead.');
    }
    return target;
  }
  if (vault.libraryEncryptionCovers(relative))
    throw new Error(
      'This file is encrypted by whole-library encryption and cannot be opened externally. Turn off whole-library encryption in Settings first, or use the file inside the app.',
    );
  if (!isExternalDocumentPath(relative))
    throw new Error(
      'Only supported office, text, document, and image files can be opened externally. Executables, scripts, and shortcuts are not supported.',
    );
  const target = await vault.resolveEntry(relative);
  const stat = await lstat(target);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Choose a regular document file, not a symbolic link.');
  if (/\.(?:md|markdown|html?)$/i.test(relative)) {
    if (stat.size > 40 * 1024 * 1024)
      throw new Error(
        'This note is too large to safely check for encrypted content. Use Reveal in Explorer to inspect it.',
      );
    if (isEncryptedNoteSource(await readBoundedMetadata(target, 40 * 1024 * 1024)))
      throw new Error('Encrypted notes cannot be opened externally. Export with explicit consent instead.');
  }
  return target;
}

/**
 * The path to check an extension against: an Alius record's original, or
 * the library-relative path itself. The service methods resolve the
 * record again internally; this is only for the handler's extension gate.
 */
async function effectiveContentPath(vault: VaultService, relative: string): Promise<string> {
  const alius = await vault.resolveAlius(relative);
  return alius ? alius.target : relative;
}

/**
 * Read a PDF's bytes for a filled export: an Alius reads its original
 * raw, a managed file is decrypted by record path. The caller never
 * writes these bytes back to the source.
 */
async function readPdfBytesForExport(vault: VaultService, relative: string): Promise<Buffer> {
  const alius = await vault.resolveAlius(relative);
  const target = alius ? alius.target : await vault.resolveEntry(relative);
  const stat = await lstat(target);
  if (!stat.isFile() || stat.size > 40 * 1024 * 1024) throw new Error('This PDF is too large to export.');
  const bytes = await readFile(target);
  return alius ? bytes : vault.decodeFileBytes(relative, bytes);
}

/**
 * Resolve the import-as type the renderer chose for a file: the
 * default conversion when nothing was chosen, and the chosen type
 * when it is one of the types offered for that file. Anything else
 * means the file changed between the prompt and the finish, so the
 * finish refuses instead of importing it some other way.
 */
function resolveImportAs(source: string, importAs: unknown): ImportAsType {
  const options = importAsOptions(source);
  if (importAs === undefined) return options[0].type;
  if (typeof importAs !== 'string' || !options.some((option) => option.type === importAs))
    throw new Error('The selected file changed. Select it again.');
  return importAs as ImportAsType;
}

/**
 * True when a file name typed in the import dialog can be stored: a
 * single name with no separators or reserved characters. The dialog
 * checks this first and announces the problem; this is the same check
 * at the boundary, so a name that slips past the renderer still
 * cannot escape the destination notebook.
 */
function isUsableImportFileName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return (
    !!trimmed &&
    trimmed === path.posix.basename(trimmed) &&
    !/[\\/:*?"<>|\p{Cc}]/u.test(trimmed) &&
    trimmed !== '.' &&
    trimmed !== '..'
  );
}

/**
 * Destination file name from the name typed in the import dialog: the
 * typed stem with the chosen import-as type's extension, which always
 * wins — an RTF import still becomes an HTML note and a Word .doc
 * still becomes a text note when "note" is chosen, whatever extension
 * was typed. A typed name with no stem of its own (just an extension)
 * falls back to the stem the import would have taken unchanged.
 */
function typedImportDestination(fileName: string, extension: string, fallbackStem: string): string {
  const typedName = fileName.trim();
  const typedStem = typedName.toLowerCase().endsWith(extension)
    ? typedName.slice(0, typedName.length - extension.length)
    : libraryItemDisplayName(typedName);
  return `${typedStem.trim() || fallbackStem}${extension}`;
}

async function copyImportedDocument(
  vault: VaultService,
  relative: string,
  bytes: Buffer,
  forceCopy: boolean,
  assertCurrent: () => void,
) {
  for (let attempt = forceCopy ? 1 : 0; attempt < 1000; attempt += 1) {
    assertCurrent();
    const destination = importedCopyPath(relative, attempt);
    const candidate = await vault.resolveEntry(destination, true);
    const exists = await lstat(candidate).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      },
    );
    if (exists) continue;
    try {
      const view = await vault.createDocument(destination, bytes, 'imported', assertCurrent);
      assertCurrent();
      return { vault: view, path: destination };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error('Too many imported copies already exist. Choose another notebook.');
}

export interface RecentLibraryRecord {
  path: string;
  name: string;
  lastOpenedAt: string;
}

async function readRecentVaultFile(): Promise<{ lastOpened?: string; recent: RecentLibraryRecord[] }> {
  try {
    const parsed = JSON.parse(await readFile(recentFile(), 'utf8')) as { lastOpened?: unknown; recent?: unknown };
    const recent = Array.isArray(parsed.recent)
      ? parsed.recent.filter(
          (item): item is RecentLibraryRecord =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as RecentLibraryRecord).path === 'string' &&
            typeof (item as RecentLibraryRecord).name === 'string' &&
            typeof (item as RecentLibraryRecord).lastOpenedAt === 'string',
        )
      : [];
    if (recent.length === 0 && typeof parsed.lastOpened === 'string') {
      recent.push({ path: parsed.lastOpened, name: path.basename(parsed.lastOpened), lastOpenedAt: '' });
    }
    return { lastOpened: typeof parsed.lastOpened === 'string' ? parsed.lastOpened : undefined, recent };
  } catch {
    return { recent: [] };
  }
}

async function rememberVault(vaultPath: string) {
  const { recent } = await readRecentVaultFile();
  const entry: RecentLibraryRecord = {
    path: vaultPath,
    name: path.basename(vaultPath),
    lastOpenedAt: new Date().toISOString(),
  };
  const next = [entry, ...recent.filter((item) => item.path !== vaultPath)].slice(0, 10);
  await mkdir(path.dirname(recentFile()), { recursive: true });
  await writeFile(recentFile(), JSON.stringify({ lastOpened: vaultPath, recent: next }), 'utf8');
}

/**
 * Record a library in the recent list without opening it: pasting a
 * folder as a library adds it to Libraries, and the user opens it when
 * ready. Unlike rememberVault, this never touches lastOpened — the
 * pasted library must not become the library restored on next launch.
 */
async function rememberVaultAsRecent(vaultPath: string): Promise<RecentLibraryRecord> {
  const { recent, lastOpened } = await readRecentVaultFile();
  const entry: RecentLibraryRecord = {
    path: vaultPath,
    name: path.basename(vaultPath),
    lastOpenedAt: new Date().toISOString(),
  };
  const next = [entry, ...recent.filter((item) => item.path !== vaultPath)].slice(0, 10);
  await mkdir(path.dirname(recentFile()), { recursive: true });
  await writeFile(recentFile(), JSON.stringify({ lastOpened, recent: next }), 'utf8');
  return entry;
}

/** Recent libraries whose folders still exist, most recently opened first. */
async function listRecentVaults(): Promise<RecentLibraryRecord[]> {
  const { recent } = await readRecentVaultFile();
  const existing: RecentLibraryRecord[] = [];
  for (const entry of recent) {
    try {
      const stat = await lstat(entry.path);
      if (stat.isDirectory() && !stat.isSymbolicLink()) existing.push(entry);
    } catch {
      // The folder was moved or deleted; it drops out of the picker.
    }
  }
  return existing;
}

async function removeLegacyCredentialCopy(vault: VaultService) {
  const credentialPath = await vault.resolveMetadata('credentials.json', true);
  await unlink(credentialPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

async function readVaultSecurityMetadata(vault: VaultService): Promise<unknown> {
  const filename = await vault.resolveMetadata('security.json', true);
  const stat = await lstat(filename).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat) return null;
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024 + 16 * 1024)
    throw new Error('Library security metadata exceeds the allowed size.');
  return JSON.parse(await readFile(filename, 'utf8')) as unknown;
}

function openVault(vaultPath: string) {
  return serializeVaultOperation(() => openVaultNow(vaultPath));
}

/**
 * Roll forward a move that was journaled but never finished (the process
 * died mid-move). Runs before the reminder scheduler starts so every
 * consumer sees migrated paths. Never throws: a failed recovery must not
 * block opening or unlocking the library.
 */
async function recoverInterruptedMove(vaultService: VaultService, vault: VaultInfo) {
  try {
    const store = routedMetadataFor(vaultService);
    const journal = parseMoveJournal(await store.read('move-journal.json').catch(() => null));
    if (!journal) return;
    const exists = async (relative: string) => {
      try {
        await lstat(await vaultService.resolveEntry(relative));
        return true;
      } catch {
        return false;
      }
    };
    const contents = new Map<string, string | null>();
    for (const repair of journal.repairs) {
      contents.set(repair.nextPath, await vaultService.readNote(repair.nextPath).catch(() => null));
    }
    const actions = planMoveRecovery(journal, {
      sourceExists: await exists(journal.source),
      destinationExists: await exists(journal.destination),
      contents,
    });
    let conflicts = 0;
    for (const action of actions) {
      if (action.kind === 'rename') {
        await vaultService.moveEntry(journal.source, journal.destination).catch(() => {
          conflicts += 1;
        });
      } else if (action.kind === 'write-note') {
        const repair = journal.repairs.find((item) => item.nextPath === action.path);
        if (repair)
          await vaultService.saveNote(repair.nextPath, repair.after, repair.before).catch(() => {
            conflicts += 1;
          });
      } else if (action.kind === 'migrate') {
        await vaultService.migrateMoveMetadata(journal.source, journal.destination).catch(() => undefined);
        await annotations?.migratePaths(journal.source, journal.destination).catch(() => undefined);
        await pdfFormValues?.migratePaths(journal.source, journal.destination).catch(() => undefined);
        await templateLinks?.migratePaths(journal.source, journal.destination).catch(() => undefined);
        if (protectedMetadata?.enabled()) {
          await draftStore(() => {
            if (service !== vaultService) throw new Error('The open library changed.');
          })
            .migratePaths(journal.source, journal.destination)
            .catch(() => undefined);
        }
        for (const filename of ['flashcards.json', 'image-alts.json', SPREADSHEET_HEADERS_FILENAME] as const) {
          const snapshot = await store.read(filename).catch(() => null);
          if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
            await store
              .write(
                filename,
                Object.fromEntries(
                  Object.entries(snapshot).map(([key, value]) => [
                    key === journal.source || key.startsWith(`${journal.source}/`)
                      ? journal.destination + key.slice(journal.source.length)
                      : key,
                    value,
                  ]),
                ),
              )
              .catch(() => undefined);
          }
        }
        // Reminders are the one migration the live move does after its
        // operation completes (withPathMigration), so a crash mid-move
        // leaves reminders.json on the old paths; recovery migrates the
        // persisted store directly, since it runs before the scheduler
        // starts and the service refuses to migrate uninitialized.
        try {
          const reminderSnapshot = await store.read('reminders.json').catch(() => null);
          if (reminderSnapshot && typeof reminderSnapshot === 'object' && !Array.isArray(reminderSnapshot)) {
            await store
              .write(
                'reminders.json',
                migrateReminderStorePaths(
                  validateReminderStore(reminderSnapshot),
                  journal.source,
                  journal.destination,
                ),
              )
              .catch(() => undefined);
          }
        } catch {
          // An unreadable or invalid reminder store is left for the user;
          // recovery of the move itself continues.
        }
      } else {
        conflicts += 1;
      }
    }
    await store.write('move-journal.json', null).catch(() => undefined);
    sendReminder({
      type: 'error',
      vaultPath: vault.path,
      message: conflicts
        ? `Recovered an interrupted move of "${journal.source}" to "${journal.destination}", but ${conflicts} part(s) could not be completed automatically. Check the affected items.`
        : `Recovered an interrupted move of "${journal.source}" to "${journal.destination}".`,
    });
  } catch {
    // Recovery must never block opening or unlocking a library.
  }
}

async function startReminders(vaultService: VaultService, vault: VaultInfo) {
  await recoverInterruptedMove(vaultService, vault);
  cancelLockedDueAlerts();
  const nextReminders = makeReminders(vaultService, vault);
  reminderService = nextReminders;
  await nextReminders.initialize().catch(() =>
    sendReminder({
      type: 'error',
      vaultPath: vault.path,
      message: 'Could not initialize reminders. Check library metadata.',
    }),
  );
  if (reminderService === nextReminders) {
    dueSnapshotCache = nextReminders.dueSnapshot();
    dueSnapshotVaultPath = vault.path;
    persistDueSnapshot();
    syncScheduledReminderTask();
  }
}

async function openVaultNow(vaultPath: string, assertCurrent: () => void = () => undefined) {
  // The adapter resolves the module-level protected store lazily: the
  // store is created from this very service a few steps later, and by
  // the time any bookmark/link operation runs, both are wired. The
  // instance check keeps a stale service from touching the new
  // library's protection state.
  // The search cache needs its protection state BEFORE initialize()
  // runs (its first rebuild persists immediately), when the protected
  // store does not exist yet — so the adapter also consults a hint
  // cell filled from the security config read just below, before
  // initialize. Once the store exists, protects() is authoritative.
  const searchProtectionHint = { value: false };
  // Same hint for the file-metadata sidecar: its first index rebuild
  // must not read the plaintext file when the store has migrated.
  const fileMetadataProtectionHint = { value: false };
  const nextService = createVaultService(vaultPath, undefined, {
    isProtected: (name) =>
      service === nextService &&
      (protectedMetadata?.protects(
        name === 'bookmarks.json'
          ? 'bookmarks'
          : name === 'favorites.json'
            ? 'favorites'
            : name === 'bibliography.json'
            ? 'bibliography'
            : name === 'task-links.json'
              ? 'task-links'
            : name === 'calendar.json'
              ? 'calendar'
            : name === 'calendar-sync.json'
              ? 'calendar-sync'
              : 'links',
      ) ??
        false),
    read: (name) => {
      if (service !== nextService) throw new Error('The open library has changed. Retry the operation.');
      return protectedMetadata!.read(
        name === 'bookmarks.json'
          ? 'bookmarks'
          : name === 'favorites.json'
            ? 'favorites'
            : name === 'bibliography.json'
            ? 'bibliography'
            : name === 'task-links.json'
              ? 'task-links'
            : name === 'calendar.json'
              ? 'calendar'
            : name === 'calendar-sync.json'
              ? 'calendar-sync'
              : 'links',
      );
    },
    write: (name, value) => {
      if (service !== nextService) throw new Error('The open library has changed. Retry the operation.');
      return protectedMetadata!.write(
        name === 'bookmarks.json'
          ? 'bookmarks'
          : name === 'favorites.json'
            ? 'favorites'
            : name === 'bibliography.json'
            ? 'bibliography'
            : name === 'task-links.json'
              ? 'task-links'
            : name === 'calendar.json'
              ? 'calendar'
            : name === 'calendar-sync.json'
              ? 'calendar-sync'
              : 'links',
        value,
      );
    },
    searchIndex: {
      isProtected: () => searchProtectionHint.value || (protectedMetadata?.protects('search-index') ?? false),
      read: () => {
        if (!protectedMetadata) throw new Error('Protected metadata is not ready yet.');
        return protectedMetadata.read('search-index');
      },
      write: (value) => {
        if (!protectedMetadata) throw new Error('Protected metadata is not ready yet.');
        return protectedMetadata.write('search-index', value);
      },
      // The index merges the file-metadata records at read time, so
      // it reads them from the same place the dialog writes them:
      // the protected store once that store has migrated.
      isFileMetadataProtected: () =>
        fileMetadataProtectionHint.value || (protectedMetadata?.protects('file-metadata') ?? false),
      readFileMetadata: () => {
        if (!protectedMetadata) throw new Error('Protected metadata is not ready yet.');
        return protectedMetadata.read('file-metadata');
      },
    },
  },
  {
    // The manifest itself is loaded right after creation (below),
    // before initialize; the service-local copy is authoritative
    // from there and every mutation is reported back for persisting.
    manifest: () => null,
    contentKey: () => {
      if (service !== nextService || !masterKey) return null;
      const manifest = nextService.libraryEncryptionManifest();
      if (!manifest) return null;
      if (libraryContentKeyCache?.forKey !== masterKey) {
        clearLibraryContentKeyCache();
        try {
          libraryContentKeyCache = { forKey: masterKey, key: openLibraryContentKey(masterKey, manifest) };
        } catch {
          return null;
        }
      }
      return libraryContentKeyCache.key;
    },
    manifestChanged: (manifest) => {
      if (service !== nextService) return;
      void metadataFor(nextService)
        .write('library-encryption.json', manifest)
        .catch(() => undefined);
    },
  });
  let vault: VaultInfo;
  let nextSecurity: VaultSecurityConfig | null = null;
  let nextIdleLockMinutes = 15;
  try {
    const preSecurity = (await readVaultSecurityMetadata(nextService).catch(() => null)) as {
      version?: unknown;
      metadataProtection?: { stores?: Record<string, unknown> };
    } | null;
    searchProtectionHint.value = Boolean(
      preSecurity?.version === 3 && preSecurity.metadataProtection?.stores?.['search-index'],
    );
    fileMetadataProtectionHint.value = Boolean(
      preSecurity?.version === 3 && preSecurity.metadataProtection?.stores?.['file-metadata'],
    );
    vault = await nextService.initialize();
    // Whole-library encryption manifest (plaintext metadata holding
    // only the wrapped content key, file ids and lengths). A
    // malformed manifest fails the open closed rather than risking
    // plaintext reads of container files. Loaded after initialize
    // (the metadata resolver needs the opened root); the search
    // index's first rebuild therefore ran without decryption — its
    // container guard indexed those files as empty — so rebuild it
    // now that the manifest is known.
    const savedManifest = await createMetadataStore(nextService).read('library-encryption.json');
    if (savedManifest !== null && savedManifest !== undefined) {
      validateLibraryEncryptionManifest(savedManifest);
      nextService.setLibraryManifest(savedManifest as LibraryEncryptionManifest);
      await nextService.refreshSearchIndex();
    }
    const savedSecurity = await readVaultSecurityMetadata(nextService);
    // Plaintext read on purpose: at open time the library is still
    // locked, so protected settings cannot be decrypted. A protected
    // library has no plaintext settings file, this returns null, and
    // the idle-lock default applies until the first post-unlock
    // settings read restores the real value.
    const savedSettings = await createMetadataStore(nextService).read('settings.json');
    if (savedSettings) {
      try {
        const validatedOpenSettings = validateSettings(savedSettings);
        nextIdleLockMinutes = validatedOpenSettings.vaultLockMinutes ?? 15;
        backgroundRemindersEnabled = validatedOpenSettings.backgroundReminders === true;
        backgroundReminderTitlesEnabled = validatedOpenSettings.backgroundReminderTitles === true;
      } catch {
        nextIdleLockMinutes = 15;
      }
    } else {
      nextIdleLockMinutes = 15;
    }
    if (savedSecurity && typeof savedSecurity === 'object' && !Array.isArray(savedSecurity)) {
      nextSecurity = savedSecurity as VaultSecurityConfig;
    }
    assertCurrent();
    await rememberVault(vault.path);
    assertCurrent();
  } catch (error) {
    await nextService.dispose().catch(() => undefined);
    if (service) await rememberVault((await service.getVault()).path).catch(() => undefined);
    throw error;
  }
  reminderService?.stop();
  for (const notification of notifications) notification.close();
  notifications.clear();
  notificationTargets.clear();
  lockVault();
  await service?.dispose().catch(() => undefined);
  service = nextService;
  idleLockMinutes = nextIdleLockMinutes;
  securityConfig = nextSecurity;
  metadata = createMetadataStore(nextService);
  protectedMetadata = createProtectedMetadataStore({
    resolver: nextService,
    getConfig: () => {
      if (service !== nextService) throw new Error('The open library changed.');
      return securityConfig;
    },
    access: () => captureProtectedMetadataAccess(nextService),
    commitConfig: async (config, access) => {
      access.assertCurrent();
      await writeProtectedSecurityConfig(nextService, config, access);
      securityConfig = config;
      access.assertCurrent();
    },
    readLegacy: async () => {
      const filename = await nextService.resolveMetadata('annotations.json', true);
      const stat = await lstat(filename).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!stat) return null;
      if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error('Invalid annotation metadata size.');
      const raw = JSON.parse(await readBoundedMetadata(filename, 16 * 1024 * 1024));
      const validator = createAnnotationStore({
        read: async () => raw,
        write: async () => {
          throw new Error('Migration validation is read-only.');
        },
        validateNote: async () => undefined,
      });
      return validator.snapshot();
    },
  });
  const nextProtectedMetadata = protectedMetadata;
  assets = createAssetStore(nextService, routedMetadataFor(nextService));
  annotations = createAnnotationStore({
    read: () => {
      if (securityConfig && !masterKey) throw new Error('Unlock the library before accessing its contents.');
      return nextProtectedMetadata.enabled()
        ? nextProtectedMetadata.read('annotations')
        : metadataFor(nextService).read('annotations.json');
    },
    write: (value) => {
      if (securityConfig && !masterKey) throw new Error('Unlock the library before accessing its contents.');
      return nextProtectedMetadata.enabled()
        ? nextProtectedMetadata.write('annotations', value)
        : metadataFor(nextService).write('annotations.json', value);
    },
    captureAuthorization: () => {
      const key = masterKey;
      const generation = securityGeneration;
      return () => {
        if (
          service !== nextService ||
          generation !== securityGeneration ||
          masterKey !== key ||
          (securityConfig && !key)
        )
          throw new Error('The open library or lock state changed.');
      };
    },
    validateNote: async (relative) => {
      await nextService.resolveEntry(relative);
    },
    validatePdf: (relative) => nextService.validatePdfAnnotationDocument(relative),
    validateDocx: (relative) => nextService.validateDocxAnnotationDocument(relative),
    validateEpub: (relative) => nextService.validateEpubAnnotationDocument(relative),
    // An Alius record is validated against its original, while the
    // annotation stays keyed by the record path: without this, the
    // `.alius` record fails the format check and an Alius document
    // never opens (its reader lists annotations on open).
    resolveEffectivePath: async (relative) =>
      (await nextService.resolveAlius(relative))?.target ?? relative,
  });
  // Filled form values live in their own metadata file, routed through
  // encrypted protection like image descriptions when the library has
  // migrated that store. Unlike annotations, a password-protected PDF
  // can hold filled values: the reader unlocks it at open, so the
  // validator only checks that the file exists and is a PDF.
  pdfFormValues = createPdfFormValueStore({
    read: () => {
      if (securityConfig && !masterKey) throw new Error('Unlock the library before accessing its contents.');
      return routedMetadataFor(nextService).read('pdf-form-values.json');
    },
    write: (value) => {
      if (securityConfig && !masterKey) throw new Error('Unlock the library before accessing its contents.');
      return routedMetadataFor(nextService).write('pdf-form-values.json', value);
    },
    captureAuthorization: () => {
      const key = masterKey;
      const generation = securityGeneration;
      return () => {
        if (
          service !== nextService ||
          generation !== securityGeneration ||
          masterKey !== key ||
          (securityConfig && !key)
        )
          throw new Error('The open library or lock state changed.');
      };
    },
    validatePdf: async (relative) => {
      const effective = await effectiveContentPath(nextService, relative);
      if (!/\.pdf$/i.test(effective)) throw new Error('Filled form values require a PDF document.');
      const alius = await nextService.resolveAlius(relative);
      const absolute = alius ? alius.target : await nextService.resolveEntry(relative);
      const stat = await lstat(absolute);
      if (!stat.isFile() || stat.size > 40 * 1024 * 1024)
        throw new Error('Filled form values require a PDF document.');
      const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const header = Buffer.alloc(5);
        const { bytesRead } = await file.read(header, 0, header.length, 0);
        if (!header.subarray(0, bytesRead).equals(Buffer.from('%PDF-')))
          throw new Error('Filled form values require a PDF document.');
      } finally {
        await file.close();
      }
    },
  });
  // Template links live in their own metadata file, routed through
  // encrypted protection like filled PDF form values when the library
  // has migrated that store. Both ends of a link are notes, so the
  // validator only checks that each file exists and is a note.
  templateLinks = createTemplateLinkStore({
    read: () => {
      if (securityConfig && !masterKey) throw new Error('Unlock the library before accessing its contents.');
      return routedMetadataFor(nextService).read('template-links.json');
    },
    write: (value) => {
      if (securityConfig && !masterKey) throw new Error('Unlock the library before accessing its contents.');
      return routedMetadataFor(nextService).write('template-links.json', value);
    },
    captureAuthorization: () => {
      const key = masterKey;
      const generation = securityGeneration;
      return () => {
        if (
          service !== nextService ||
          generation !== securityGeneration ||
          masterKey !== key ||
          (securityConfig && !key)
        )
          throw new Error('The open library or lock state changed.');
      };
    },
    validateNote: async (relative) => {
      if (!/\.(?:md|html?|txt)$/i.test(relative)) throw new Error('Template links require a note.');
      const effective = await effectiveContentPath(nextService, relative);
      if (!/\.(?:md|html?|txt)$/i.test(effective)) throw new Error('Template links require a note.');
      await nextService.resolveEntry(relative);
    },
  });
  if (masterKey || !securityConfig) await startReminders(nextService, vault);
  else {
    reminderService = null;
    // A library that opens locked has no due snapshot of its own yet; any
    // watcher armed while switching away from the previous library must not
    // fire generic alerts naming that library.
    cancelLockedDueAlerts();
    dueSnapshotCache = [];
    dueSnapshotVaultPath = '';
  }
  await nextService
    .startWatcher(
      (event) => {
        sendChanged(event);
        if (service === nextService) void reminderService?.refresh().catch(() => undefined);
      },
      () => {
        if (service === nextService)
          sendReminder({
            type: 'error',
            vaultPath: vault.path,
            message: 'Could not synchronize external changes. Use Refresh links and check file permissions.',
          });
      },
    )
    .catch(() =>
      sendReminder({
        type: 'error',
        vaultPath: vault.path,
        message: 'External-change watching is unavailable. Use Refresh links to refresh manually.',
      }),
    );
  // Milestones were removed: delete any leftover milestone data files so an
  // opened library carries no milestone remnants. Best effort: opening the
  // library must never fail because of this cleanup.
  try {
    const metadataDir = path.dirname(await nextService.resolveMetadata('security.json', true));
    for (const name of await readdir(metadataDir)) {
      if (
        name === 'milestones.json' ||
        name === 'pending-protected-milestones.json' ||
        /^protected-milestones-.*\.json$/.test(name)
      ) {
        await unlink(path.join(metadataDir, name)).catch(() => undefined);
      }
    }
  } catch {
    /* Leave any milestone remnants in place; they are never read. */
  }
  return presentVault(vault);
}

function makeReminders(nextService: VaultService, vault: VaultInfo) {
  const instance = createReminderService({
    readStore: () => routedMetadataFor(nextService).read('reminders.json'),
    writeStore: (value) => {
      const key = masterKey;
      const generation = securityGeneration;
      const assertCurrent = () => {
        if (
          service !== nextService ||
          masterKey !== key ||
          securityGeneration !== generation ||
          (securityConfig && !key)
        )
          throw new Error('The open library or lock state changed.');
      };
      assertCurrent();
      return routedMetadataFor(nextService).write('reminders.json', value, assertCurrent);
    },
    validateNote: async (relative) => {
      // Reminders link to notes and files alike; resolveEntry accepts any
      // existing entry and rejects anything outside the library.
      await nextService.resolveEntry(relative);
    },
    getNotes: async () => {
      const notes: NoteSource[] = [];
      async function collect(entries: VaultEntry[]) {
        for (const entry of entries) {
          if (entry.kind === 'note') {
            // One unreadable note (a cloud placeholder, a corrupt file)
            // must not break reminder collection for the whole library.
            try {
              notes.push({ path: entry.path, content: await nextService.readNote(entry.path) });
            } catch {
              // Skipped: its tasks simply do not contribute reminders.
            }
          }
          if (entry.children) await collect(entry.children);
        }
      }
      await collect((await nextService.getVault()).entries);
      // Dialog-created tasks live in hidden storage, outside the vault
      // entries: without these, their reminders would never fire.
      notes.push(...(await nextService.getTaskStorageNotes()));
      return notes;
    },
    getAppointments: () => nextService.getCalendar(),
    getFlashcardReviews: async () => {
      const defaults = await createReminderDefaultsStore(routedMetadataFor(nextService)).get();
      if (!defaults.notification.flashcards || !assets || service !== nextService) return [];
      return (await assets.getScheduledFlashcards()).map((review) => ({
        id: review.id,
        path: review.path,
        scheduledAt: new Date(`${review.due}T${defaults.time}:00`).toISOString(),
      }));
    },
    notify: async (reminder) => {
      const preferences =
        reminder.source === 'task' ? await createReminderDefaultsStore(routedMetadataFor(nextService)).get() : null;
      if (service !== nextService || (securityConfig && !masterKey)) return;
      const visible =
        (reminder.privacy ?? preferences?.privacy) === 'hide-title'
          ? { ...reminder, title: 'Reminder', privacy: 'hide-title' as const }
          : reminder;
      sendReminder({ type: 'fired', vaultPath: vault.path, reminder: visible });
      if ((reminder.notification ?? preferences?.notification.reminders) !== false && Notification.isSupported()) {
        const notification = new Notification({ title: 'A11y Notebook reminder', body: visible.title });
        const target = { path: reminder.path };
        notificationTargets.set(notification, target);
        notifications.add(notification);
        notification.on('click', () => {
          if (service === nextService)
            sendReminder({ type: 'open', vaultPath: vault.path, reminder: { ...visible, path: target.path } });
        });
        notification.on('close', () => {
          notifications.delete(notification);
          notificationTargets.delete(notification);
        });
        notification.show();
      }
    },
    notifyFlashcard: () => {
      if (service !== nextService || (securityConfig && !masterKey)) return;
      sendReminder({ type: 'flashcard-due', vaultPath: vault.path });
      if (Notification.isSupported()) {
        const notification = new Notification({
          title: 'A11y Notebook',
          body: 'A flashcard is due for review.',
        });
        notifications.add(notification);
        notification.on('close', () => notifications.delete(notification));
        notification.show();
      }
    },
    onChange: (reminders) => {
      if (service === nextService) {
        sendReminder({ type: 'changed', vaultPath: vault.path, reminders });
        dueSnapshotCache = instance.dueSnapshot();
        dueSnapshotVaultPath = vault.path;
        persistDueSnapshot();
        syncScheduledReminderTask();
      }
    },
    onError: () => {
      if (service === nextService)
        sendReminder({ type: 'error', vaultPath: vault.path, message: 'Could not update reminders.' });
    },
  });
  return instance;
}

function metadataFor(vault: VaultService) {
  if (vault !== service || !metadata) throw new Error('The open library has changed. Retry the operation.');
  return metadata;
}

async function finishLegacyCredentialCleanup(vault: VaultService, key: Buffer) {
  if (securityConfig?.version !== 3 || !securityConfig.legacyCredentialsCleanupRequired) return;
  try {
    await removeLegacyCredentialCopy(vault);
    const completed = completeRecoverableCredentialMigration(securityConfig, key);
    await metadataFor(vault).write('security.json', completed);
    securityConfig = completed;
  } catch {
    lockVault();
    throw new Error('Could not finish credential migration cleanup. The library remains locked.');
  }
}

function readVaultEncryptedNote(record: ReturnType<typeof encryptRecord>) {
  if (!masterKey) throw new Error('Unlock the library before opening this encrypted note.');
  try {
    return decryptRecord(masterKey, 'note', record);
  } catch (error) {
    if (securityConfig?.version !== 3) throw error;
    const legacyKey = unwrapLegacyVaultKey(securityConfig, masterKey);
    if (!legacyKey) throw error;
    try {
      return decryptRecord(legacyKey, 'note', record);
    } finally {
      legacyKey.fill(0);
    }
  }
}

function captureProtectedMetadataAccess(vault: VaultService): ProtectedMetadataAccess {
  const key = masterKey;
  const generation = securityGeneration;
  if (!key || securityConfig?.version !== 3) throw new Error('Unlock a version-3 library first.');
  return {
    key,
    assertCurrent: () => {
      if (service !== vault || masterKey !== key || generation !== securityGeneration)
        throw new Error('The open library or lock state changed.');
    },
  };
}

function metadataProtectionStatus(): MetadataProtectionStatus {
  const pointer = securityConfig?.version === 3 ? securityConfig.metadataProtection : undefined;
  return {
    enabled: pointer !== undefined,
    eligible: securityConfig?.version === 3 && masterKey !== null,
    locked: securityConfig !== null && masterKey === null,
    cleanupRequired:
      pointer !== undefined &&
      (Object.keys(pointer.stores) as ProtectedStoreName[]).some(
        (store) => PROTECTED_STORE_NAMES.includes(store) && pointer.stores[store]?.cleanupRequired,
      ),
    protectedStores: pointer
      ? (Object.keys(pointer.stores) as ProtectedStoreName[]).filter((store) =>
          PROTECTED_STORE_NAMES.includes(store),
        )
      : [],
  };
}

/** Metadata files whose stores can be migrated into encrypted protection. */
const PROTECTED_FILE_STORES: Record<string, ProtectedStoreName> = {
  'reminder-defaults.json': 'reminder-defaults',
  'bookmarks.json': 'bookmarks',
  'favorites.json': 'favorites',
  'links.json': 'links',
  'image-alts.json': 'image-alts',
  'file-metadata.json': 'file-metadata',
  'spreadsheet-headers.json': 'spreadsheet-headers',
  'flashcards.json': 'flashcard-schedules',
  'reminders.json': 'reminders',
  'settings.json': 'settings',
  'pdf-form-values.json': 'pdf-form-values',
  'template-links.json': 'template-links',
};

/**
 * A metadata store that routes migrated files through encrypted
 * protection and everything else to the plaintext store. Every writer
 * of a migratable file must go through this seam (or the protected
 * store directly), so no plaintext write can land after migration.
 */
function routedMetadataFor(vault: VaultService) {
  const base = metadataFor(vault);
  const routed = (name: string): ProtectedStoreName | null => {
    const store = PROTECTED_FILE_STORES[name];
    return store && protectedMetadata?.protects(store) ? store : null;
  };
  return {
    read: async (name: string): Promise<unknown> => {
      const store = routed(name);
      return store ? protectedMetadata!.read(store) : base.read(name);
    },
    write: async (name: string, value: unknown, assertCurrent?: () => void): Promise<void> => {
      const store = routed(name);
      if (store) await protectedMetadata!.write(store, value, assertCurrent);
      else await base.write(name, value, assertCurrent);
    },
  };
}

/**
 * Resume an interrupted whole-library migration. Runs inside the
 * caller's serialized unlock operation; failures leave the state
 * 'migrating' (reads stay safe: listed files must be containers,
 * unlisted files may still be plaintext) and retry next unlock.
 */
async function resumeLibraryEncryptionMigration() {
  const manifest = service?.libraryEncryptionManifest();
  if (!manifest || !masterKey || !service) return;
  if (manifest.state === 'migrating') {
    await service.migrateToLibraryEncryption().catch(() => undefined);
  } else if (manifest.state === 'decrypting') {
    // Finish an interrupted opt-out: decrypt what remains, and only
    // delete the manifest once its file map is verifiably empty.
    const completed = await service
      .migrateFromLibraryEncryption()
      .then(() => Object.keys(service?.libraryEncryptionManifest()?.files ?? {}).length === 0)
      .catch(() => false);
    if (completed) {
      await unlink(await service.resolveMetadata('library-encryption.json')).catch(() => undefined);
      service.setLibraryManifest(null);
      clearLibraryContentKeyCache();
    }
  }
}

async function finishProtectedMetadataCleanup() {
  try {
    await protectedMetadata?.finishCleanup();
  } catch {
    lockVault();
    throw new Error('Protected metadata cleanup is incomplete. The library remains locked; unlock to retry.');
  }
}

/**
 * Re-encrypt everything still keyed by the pre-rotation legacy key
 * (the credentials file and vault-encrypted notes) under the current
 * data key, then complete the rotation by dropping the legacy key.
 * Returns false — leaving the legacy fallback in place — when any
 * item cannot be rotated; it keeps opening via the legacy fallback. The caller must
 * hold the vault-operation serialization and an unlocked library.
 * Password-encrypted notes are never touched: they use independent
 * passwords, not the data key.
 */
async function reencryptLegacyContent(): Promise<boolean> {
  if (!service || !securityConfig || securityConfig.version !== 3 || !masterKey) return false;
  const vault = service;
  const key = masterKey;
  const legacy = unwrapLegacyVaultKey(securityConfig, key);
  if (!legacy) return false;
  try {
    if (legacy.equals(key)) return true;
    const store = metadataFor(vault);
    const savedCredentials = await store.read('credentials.json').catch(() => null);
    if (isEncryptedRecord(savedCredentials)) {
      const text = decryptRecord(legacy, 'credentials', savedCredentials);
      await store.write('credentials.json', encryptRecord(key, 'credentials', 'credentials-store', text));
    }
    const info = await vault.getVault();
    const notes: string[] = [];
    const collect = (entries: VaultEntry[]) => {
      for (const entry of entries) {
        if (entry.kind === 'note') notes.push(entry.path);
        if (entry.children) collect(entry.children);
      }
    };
    collect(info.entries);
    for (const relative of notes) {
      const content = await vault.readNote(relative, 16 * 1024 * 1024).catch(() => null);
      if (content === null) return false;
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        continue;
      }
      if (!isEncryptedRecord(parsed)) continue;
      let plaintext: string;
      try {
        plaintext = decryptRecord(legacy, 'note', parsed);
      } catch {
        return false;
      }
      const rotated = encryptRecord(key, 'note', parsed.id, plaintext);
      await vault.saveNote(relative, JSON.stringify(rotated), content);
    }
    if (!service || service !== vault || masterKey !== key || securityConfig?.version !== 3) return false;
    const completed = completeVaultDataKeyRotation(securityConfig, key);
    await store.write('security.json', completed);
    securityConfig = completed;
    return true;
  } catch {
    return false;
  } finally {
    legacy.fill(0);
  }
}


async function relocate(
  relative: string,
  destination: string,
  assertCurrent: () => void = () => undefined,
  // The root-assets move dialog already confirmed the move and the
  // destination in the app, so it must not ask again per file with a
  // native dialog. Link repair below still runs either way.
  confirmedInApp = false,
) {
  if (relative === destination || relative.includes('\\') || destination.includes('\\'))
    throw new Error('Choose a different, library-relative destination using forward slashes.');
  const vault = requireService();
  const currentAnnotations = annotations;
  const currentFormValues = pdfFormValues;
  const currentTemplateLinks = templateLinks;
  const currentReminders = reminderService;
  const currentProtected = protectedMetadata;
  assertCurrent();
  await vault.assertNotProtected(relative);
  const sourceStat = await lstat(await vault.resolveEntry(relative));
  await vault.resolveEntry(destination, true);
  const sourceExtension = path.posix.extname(relative).toLowerCase();
  const destinationExtension = path.posix.extname(destination).toLowerCase();
  if (['.md', '.html', '.htm', '.txt'].includes(sourceExtension) && sourceExtension !== destinationExtension)
    throw new Error('Use the note format conversion command to change a note extension.');
  const notes: NoteSource[] = [];
  const attachmentPaths: string[] = [];
  async function collect(entries: VaultEntry[]) {
    for (const entry of entries) {
      if (entry.kind === 'note') notes.push({ path: entry.path, content: await vault.readNote(entry.path) });
      if (entry.kind === 'attachment') attachmentPaths.push(entry.path);
      if (entry.children) await collect(entry.children);
    }
  }
  await collect((await vault.getVault()).entries);
  const repairs = planLinkRepair(notes, relative, destination, attachmentPaths);
  const answer = confirmedInApp
    ? { response: 0 }
    : await dialog.showMessageBox({
        type: 'question',
        title: 'Move item and repair links',
        message: `Move “${relative}” to “${destination}”?`,
        detail: repairs.length
          ? `Links will be rewritten in:\n${repairs.map((item) => item.path).join('\n')}`
          : 'No local links need rewriting.',
        buttons: ['Move and repair links', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
  if (answer.response !== 0) return vault.getVault();
  assertCurrent();
  assetDraftGeneration += 1;
  metadataFor(vault);
  for (const item of repairs) {
    if ((await vault.readNote(item.path)) !== item.before)
      throw new Error('A note changed while confirming. Please retry.');
  }
  const store = routedMetadataFor(vault);
  const annotationSnapshot = await currentAnnotations?.snapshot();
  const checkpointSnapshot = currentProtected?.enabled() ? await currentProtected.read('checkpoints') : null;
  const flashcards = await store.read('flashcards.json');
  const imageAlts = await store.read('image-alts.json');
  const fileMetadata = await store.read(FILE_METADATA_FILENAME);
  const spreadsheetHeaders = await store.read(SPREADSHEET_HEADERS_FILENAME);
  const bookmarksSnapshot = await store.read('bookmarks.json');
  const favoritesSnapshot = await store.read('favorites.json');
  let reminderSnapshot: unknown = null;
  const written: typeof repairs = [];
  let moved = false;
  let rolledBack = false;
  const rollback = async () => {
    if (!moved || rolledBack) return;
    rolledBack = true;
    for (const item of written.reverse())
      await vault.saveNote(item.nextPath, item.before, item.after).catch(() => undefined);
    await vault.moveEntry(destination, relative).catch(() => undefined);
    if (annotationSnapshot) await currentAnnotations?.restore(annotationSnapshot).catch(() => undefined);
    if (checkpointSnapshot) await currentProtected?.write('checkpoints', checkpointSnapshot).catch(() => undefined);
    await store.write('flashcards.json', flashcards).catch(() => undefined);
    await store.write('image-alts.json', imageAlts).catch(() => undefined);
    await store.write(FILE_METADATA_FILENAME, fileMetadata).catch(() => undefined);
    await store.write(SPREADSHEET_HEADERS_FILENAME, spreadsheetHeaders).catch(() => undefined);
    await store.write('reminders.json', reminderSnapshot).catch(() => undefined);
    await store.write('bookmarks.json', bookmarksSnapshot).catch(() => undefined);
    await store.write('favorites.json', favoritesSnapshot).catch(() => undefined);
  };
  const operation = async () => {
    try {
      metadataFor(vault);
      reminderSnapshot = await store.read('reminders.json');
      try {
        assertCurrent();
        await vault.moveEntry(relative, destination);
        moved = true;
      } catch (error) {
        // Index/metadata updates may fail after the filesystem rename has committed.
        try {
          const targetStat = await lstat(await vault.resolveEntry(destination));
          const sourceMissing = await lstat(await vault.resolveEntry(relative, true)).then(
            () => false,
            (failure: NodeJS.ErrnoException) => failure.code === 'ENOENT',
          );
          moved = sourceMissing && targetStat.dev === sourceStat.dev && targetStat.ino === sourceStat.ino;
        } catch {
          /* The move did not commit. */
        }
        throw error;
      }
      for (const item of repairs) {
        written.push(item);
        await vault.saveNote(item.nextPath, item.after, item.before);
      }
      await currentAnnotations?.migratePaths(relative, destination);
      await currentFormValues?.migratePaths(relative, destination);
      await currentTemplateLinks?.migratePaths(relative, destination);
      if (currentProtected?.enabled()) await draftStore(assertCurrent).migratePaths(relative, destination);
      for (const [filename, snapshot] of [
        ['flashcards.json', flashcards],
        ['image-alts.json', imageAlts],
        [FILE_METADATA_FILENAME, fileMetadata],
        [SPREADSHEET_HEADERS_FILENAME, spreadsheetHeaders],
      ] as const) {
        if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
          await store.write(
            filename,
            Object.fromEntries(
              Object.entries(snapshot).map(([key, value]) => [
                key === relative || key.startsWith(`${relative}/`) ? destination + key.slice(relative.length) : key,
                value,
              ]),
            ),
          );
        }
      }
      return vault.getVault();
    } catch (error) {
      await rollback();
      throw error;
    }
  };
  // Journal the confirmed move before touching anything: if the process
  // dies mid-move, the next open/unlock rolls it forward (see
  // recoverInterruptedMove). In-process failures roll back below and clear
  // the journal themselves.
  const journal: MoveJournal = {
    version: 1,
    source: relative,
    destination,
    repairs: repairs.map((item) => ({ path: item.path, nextPath: item.nextPath, before: item.before, after: item.after })),
    startedAt: new Date().toISOString(),
  };
  await store.write('move-journal.json', journal);
  try {
    const result = currentReminders
      ? await currentReminders.withPathMigration(relative, destination, operation)
      : await operation();
    for (const target of notificationTargets.values()) {
      if (
        target.path !== undefined &&
        (target.path === relative || target.path.startsWith(`${relative}/`))
      )
        target.path = destination + target.path.slice(relative.length);
    }
    await store.write('move-journal.json', null).catch(() => undefined);
    return result;
  } catch (error) {
    await rollback();
    await store.write('move-journal.json', null).catch(() => undefined);
    if (moved && currentReminders && service === vault) {
      currentReminders.stop();
      const vaultInfo = await vault.getVault();
      reminderService = makeReminders(vault, vaultInfo);
      await reminderService.initialize().catch(() =>
        sendReminder({
          type: 'error',
          vaultPath: vaultInfo.path,
          message: 'Could not restart reminders after a failed move. Reopen the library.',
        }),
      );
    }
    throw error;
  }
}

/** Register fixed handlers; every operation checks the top-level trusted renderer. */
export function setupVaultIpc(
  isTrustedSender: TrustedSender,
  onChanged: (event: VaultChangedEvent) => void,
  onReminder: (event: VaultReminderEvent) => void,
  onSecurityLocked: () => void = () => undefined,
) {
  sendChanged = onChanged;
  sendReminder = onReminder;
  sendSecurityLocked = onSecurityLocked;
  const auditStores = new WeakMap<VaultService, ReturnType<typeof createAuditStore>>();
  const handleAudited = (
    channel: string,
    operation: AuditOperation,
    handler: (audit: AuditAttempt, event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>,
  ) => {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      assertTrusted(event, isTrustedSender, true);
      const vault = requireService();
      const generation = securityGeneration;
      let store = auditStores.get(vault);
      if (!store) {
        store = createAuditStore(vault);
        auditStores.set(vault, store);
      }
      const result = await runAudited(
        store,
        operation,
        (audit) => handler(audit, event, ...args),
        async (message) => {
          await dialog.showMessageBox({
            type: 'warning',
            title: 'Audit entry not recorded',
            message,
            detail:
              'Check available disk space and library metadata permissions. The local audit log may be damaged. No secret or document content is logged.',
            buttons: ['OK'],
            noLink: true,
          });
        },
      );
      if (
        ['credentials.read', 'recovery.prepare', 'protection.unlock', 'recovery.reset-password'].includes(operation)
      ) {
        if (service !== vault || securityGeneration !== generation)
          throw new Error(
            'The operation completed, but the library or lock state changed. Its response was withheld; check the current library state before repeating it.',
          );
        assertTrusted(event, isTrustedSender);
      }
      return result;
    });
  };
  ipcMain.handle(IPC_CHANNELS.vaultSecurityStatus, async (event) => {
    assertTrusted(event, isTrustedSender, true);
    resetIdleLock();
    return {
      enabled: securityConfig !== null,
      locked: securityConfig !== null && masterKey === null,
      recoveryAvailable:
        (securityConfig?.version === 2 && Boolean(securityConfig.recovery)) ||
        (securityConfig?.version === 3 && securityConfig.recoveryWrappedDataKey !== null),
    };
  });
  ipcMain.handle(IPC_CHANNELS.vaultMetadataProtectionStatus, async (event) => {
    assertTrusted(event, isTrustedSender, true);
    requireService();
    return metadataProtectionStatus();
  });
  handleAudited(
    IPC_CHANNELS.vaultMetadataProtectionEnable,
    'metadata-protection.enable',
    async (audit, event, input: unknown) => {
      assertTrusted(event, isTrustedSender);
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        if (
          !input ||
          typeof input !== 'object' ||
          Array.isArray(input) ||
          Object.keys(input).join(',') !== 'acknowledgeExclusions' ||
          (input as { acknowledgeExclusions?: unknown }).acknowledgeExclusions !== true
        )
          throw new Error('Explicit acknowledgement of protection exclusions is required.');
        if (!protectedMetadata || !metadataProtectionStatus().eligible)
          throw new Error('Unlock a version-3 library first.');
        pendingRecovery?.key?.fill(0);
        pendingRecovery = null;
        try {
          await protectedMetadata.enable();
          audit.committed();
          access.assertCurrent();
          return metadataProtectionStatus();
        } catch (error) {
          if (protectedMetadata.enabled()) {
            audit.committed();
            lockVault();
          }
          throw error;
        }
      });
    },
  );
  handleAudited(
    IPC_CHANNELS.vaultMetadataProtectionExtend,
    'metadata-protection.extend',
    async (audit, event, input: unknown) => {
      assertTrusted(event, isTrustedSender);
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        const candidate = input as { store?: unknown; acknowledgeExclusions?: unknown } | null;
        if (
          !candidate ||
          typeof candidate !== 'object' ||
          Array.isArray(candidate) ||
          Object.keys(candidate).sort().join(',') !== 'acknowledgeExclusions,store' ||
          candidate.acknowledgeExclusions !== true ||
          !(EXTENDABLE_PROTECTED_STORES as readonly unknown[]).includes(candidate.store)
        )
          throw new Error('Explicit acknowledgement and a supported store are required.');
        const store = candidate.store as ProtectedStoreName;
        if (!protectedMetadata || !metadataProtectionStatus().eligible)
          throw new Error('Unlock a version-3 library with metadata protection enabled first.');
        if (protectedMetadata.protects(store))
          throw new Error('That store is already under encrypted protection.');
        const vault = requireService();
        // Validate the current plaintext through the store's own
        // validator before it is staged as ciphertext; the protected
        // copy must be exactly what the plaintext readers would use.
        let legacy: unknown;
        if (store === 'reminder-defaults') {
          legacy = validateReminderDefaults(
            (await metadataFor(vault).read('reminder-defaults.json')) ?? DEFAULT_REMINDER_DEFAULTS,
          );
        } else if (store === 'bookmarks') {
          const raw = await metadataFor(vault).read('bookmarks.json');
          if (raw !== null && !Array.isArray(raw)) throw new Error('Invalid bookmark metadata.');
          legacy = raw ?? [];
        } else if (store === 'search-index') {
          const raw = await metadataFor(vault).read('search-index.json');
          legacy =
            raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray((raw as { documents?: unknown }).documents)
              ? raw
              : { version: 4, root: (await vault.getVault()).path, documents: [] };
        } else if (store === 'settings') {
          legacy = validateSettings((await metadataFor(vault).read('settings.json')) ?? DEFAULT_SETTINGS);
        } else if (store === 'reminders') {
          legacy = validateReminderStore(await metadataFor(vault).read('reminders.json'));
        } else if (store === 'image-alts' || store === 'flashcard-schedules') {
          const raw = await metadataFor(vault).read(store === 'image-alts' ? 'image-alts.json' : 'flashcards.json');
          if (raw !== null && (typeof raw !== 'object' || Array.isArray(raw)))
            throw new Error('Invalid metadata.');
          legacy = raw ?? {};
        } else if (
          store === 'file-metadata' ||
          store === 'spreadsheet-headers' ||
          store === 'pdf-form-values' ||
          store === 'template-links'
        ) {
          // The records themselves, keyed by library-relative path:
          // migrating anything else would drop every stored tag and
          // removed-tag record on the first protected read.
          const filename =
            store === 'file-metadata'
              ? FILE_METADATA_FILENAME
              : store === 'spreadsheet-headers'
                ? 'spreadsheet-headers.json'
                : store === 'pdf-form-values'
                  ? 'pdf-form-values.json'
                  : 'template-links.json';
          const raw = await metadataFor(vault).read(filename);
          if (raw !== null && (typeof raw !== 'object' || Array.isArray(raw)))
            throw new Error('Invalid metadata.');
          legacy = raw ?? {};
        } else if (store === 'favorites') {
          const raw = await metadataFor(vault).read('favorites.json');
          if (raw !== null && !Array.isArray(raw)) throw new Error('Invalid favorites metadata.');
          legacy = raw ?? [];
        } else {
          // Links: the index is a pure rebuildable cache, so the
          // current rebuilt index is the value to protect.
          legacy = await vault.getLinkIndex();
        }
        access.assertCurrent();
        try {
          await protectedMetadata.extend(store, legacy);
          if (store === 'file-metadata') {
            // The index now reads the records from the protected
            // store; rebuild so it stops using the plaintext copy.
            await vault.refreshSearchIndex().catch(() => undefined);
          }
          if (store === 'settings') {
            // Remove the stale global mirror of these settings: it is
            // a plaintext copy of exactly what was just encrypted.
            await unlink(path.join(app.getPath('userData'), 'settings.json')).catch(() => undefined);
          }
          audit.committed();
          access.assertCurrent();
          return metadataProtectionStatus();
        } catch (error) {
          if (protectedMetadata.protects(store)) {
            audit.committed();
            lockVault();
          }
          throw error;
        }
      });
    },
  );
  handleAudited(IPC_CHANNELS.vaultSecuritySetup, 'protection.setup', async (audit, event, password: unknown) => {
    assertTrusted(event, isTrustedSender);
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      if (securityConfig) throw new Error('Library password protection is already configured.');
      if (typeof password !== 'string') throw new Error('Invalid library password.');
      const { config, key } = await createVaultSecurityConfig(password);
      try {
        access.assertCurrent();
        await metadataFor(access.vault).write('security.json', config);
        audit.committed();
        access.assertCurrent();
      } catch (error) {
        key.fill(0);
        throw error;
      }
      securityConfig = config;
      masterKey = key;
      await finishProtectedMetadataCleanup();
      await resumeLibraryEncryptionMigration();
      resetIdleLock();
    });
  });
  handleAudited(IPC_CHANNELS.vaultSecurityUnlock, 'protection.unlock', async (audit, event, password: unknown) => {
    assertTrusted(event, isTrustedSender, true);
    const access = captureVaultAccess(event, isTrustedSender, true);
    const requestedConfig = securityConfig;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      if (securityConfig !== requestedConfig) throw new Error('The library security configuration changed.');
      if (!securityConfig || typeof password !== 'string')
        throw new Error('Library password protection is not configured.');
      const key = await unlockVault(securityConfig, password);
      try {
        access.assertCurrent();
        await finishLegacyCredentialCleanup(access.vault, key);
        access.assertCurrent();
        const vault = await access.vault.getVault();
        access.assertCurrent();
        masterKey?.fill(0);
        masterKey = key;
        audit.committed();
        resetIdleLock();
        // The index was built while locked, when protected records
        // (file metadata among them) could not be read; rebuild now
        // so removed tags stay hidden and sidecar tags show.
        await access.vault.refreshSearchIndex().catch(() => undefined);
        await startReminders(access.vault, vault);
        access.assertCurrent(key);
        return vault;
      } catch (error) {
        key.fill(0);
        if (masterKey === key) lockVault();
        throw error;
      }
    });
  });
  handleAudited(IPC_CHANNELS.vaultSecurityLock, 'protection.lock', async (audit, event) => {
    assertTrusted(event, isTrustedSender, true);
    if (!securityConfig) throw new Error('Library password protection is not configured.');
    const vault = requireService();
    securityGeneration += 1;
    return serializeVaultOperation(async () => {
      assertTrusted(event, isTrustedSender, true);
      if (service !== vault) throw new Error('The open library changed. Retry the operation.');
      if (!securityConfig) throw new Error('Library password protection is not configured.');
      lockVault();
      audit.committed();
    });
  });
  handleAudited(
    IPC_CHANNELS.vaultSecurityPrepareRecovery,
    'recovery.prepare',
    async (_audit, event, password: unknown) => {
      assertTrusted(event, isTrustedSender);
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        if (!securityConfig || !masterKey || typeof password !== 'string')
          throw new Error('Unlock the library and confirm its password before changing recovery.');
        pendingRecovery?.key?.fill(0);
        pendingRecovery = null;
        const recoveryKey = generateVaultRecoveryKey();
        if (securityConfig.version !== 3) {
          const savedCredentials = await metadataFor(requireService()).read('credentials.json');
          access.assertCurrent();
          const credentials = savedCredentials ? decryptRecord(masterKey, 'credentials', savedCredentials) : null;
          const prepared = await prepareVaultRecovery(securityConfig, password, recoveryKey, credentials);
          try {
            access.assertCurrent();
          } catch (error) {
            prepared.key.fill(0);
            throw error;
          }
          pendingRecovery = { config: prepared.config, key: prepared.key, vault: requireService() };
        } else {
          const authenticatedKey = await unlockVault(securityConfig, password);
          try {
            access.assertCurrent();
            if (!authenticatedKey.equals(masterKey)) throw new Error('Incorrect library password.');
          } finally {
            authenticatedKey.fill(0);
          }
          pendingRecovery = {
            config: rotateVaultRecoveryKey(securityConfig, masterKey, recoveryKey),
            key: null,
            vault: requireService(),
          };
        }
        return recoveryKey;
      });
    },
  );
  handleAudited(
    IPC_CHANNELS.vaultSecurityAcknowledgeRecovery,
    'recovery.commit',
    async (audit, event, acknowledged: unknown) => {
      assertTrusted(event, isTrustedSender);
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        const pending = pendingRecovery;
        if (acknowledged === false) {
          audit.cancelled();
          if (pending?.vault === service) {
            pending.key?.fill(0);
            pendingRecovery = null;
          }
          return;
        }
        if (
          acknowledged !== true ||
          !pending ||
          pending.config.version !== 3 ||
          pending.vault !== requireService() ||
          !masterKey
        )
          throw new Error('Save the recovery key before confirming recovery setup.');
        const storedCredentials =
          securityConfig?.version === 3
            ? securityConfig.credentials
            : await metadataFor(pending.vault).read('credentials.json');
        access.assertCurrent();
        const credentialsText = storedCredentials ? decryptRecord(masterKey, 'credentials', storedCredentials) : null;
        const dataKey = pending.key ?? masterKey;
        const committedConfig = updateRecoverableCredentialText(
          {
            ...pending.config,
            ...(securityConfig?.version === 3 && securityConfig.metadataProtection
              ? { metadataProtection: securityConfig.metadataProtection }
              : {}),
            legacyCredentialsCleanupRequired:
              pending.config.legacyCredentialsCleanupRequired ||
              (securityConfig?.version !== 3 && credentialsText !== null),
          },
          dataKey,
          credentialsText,
        );
        await metadataFor(pending.vault).write('security.json', committedConfig);
        audit.committed();
        securityConfig = committedConfig;
        try {
          access.assertCurrent();
        } catch (error) {
          lockVault();
          throw error;
        }
        const previousKey = masterKey;
        if (pending.key) masterKey = pending.key;
        if (pending.key && previousKey !== pending.key) previousKey.fill(0);
        pendingRecovery = null;
        if (committedConfig.legacyCredentialsCleanupRequired) {
          try {
            await removeLegacyCredentialCopy(pending.vault);
            const completed = completeRecoverableCredentialMigration(committedConfig, masterKey);
            await metadataFor(pending.vault).write('security.json', completed);
            securityConfig = completed;
          } catch {
            lockVault();
            throw new Error(
              'Recovery was committed, but old credential cleanup is incomplete. Reopen the library to retry.',
            );
          }
        }
        resetIdleLock();
      });
    },
  );
  handleAudited(
    IPC_CHANNELS.vaultSecurityRecover,
    'recovery.reset-password',
    async (audit, event, recoveryKey: unknown, newPassword: unknown) => {
      assertTrusted(event, isTrustedSender, true);
      const access = captureVaultAccess(event, isTrustedSender, true);
      const requestedConfig = securityConfig;
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        if (securityConfig !== requestedConfig) throw new Error('The library security configuration changed.');
        if (
          !securityConfig ||
          ![2, 3].includes(securityConfig.version) ||
          masterKey ||
          typeof recoveryKey !== 'string' ||
          typeof newPassword !== 'string'
        )
          throw new Error('Library recovery is unavailable or the recovery request is invalid.');
        const recovered = await resetVaultPasswordWithRecovery(securityConfig, recoveryKey, newPassword);
        try {
          access.assertCurrent();
          await metadataFor(access.vault).write('security.json', recovered.config);
          audit.committed();
          securityConfig = recovered.config;
          access.assertCurrent();
        } catch (error) {
          recovered.key.fill(0);
          throw error;
        }
        securityConfig = recovered.config;
        masterKey = recovered.key;
        await finishLegacyCredentialCleanup(requireService(), recovered.key);
        await finishProtectedMetadataCleanup();
        await resumeLibraryEncryptionMigration();
        // As on unlock: the index predates readable protected records.
        await requireService().refreshSearchIndex().catch(() => undefined);
        resetIdleLock();
        const vault = await requireService().getVault();
        await startReminders(requireService(), vault);
        return vault;
      });
    },
  );
  handleAudited(
    IPC_CHANNELS.vaultSecurityRevokeRecovery,
    'recovery.revoke',
    async (audit, event, password: unknown) => {
      assertTrusted(event, isTrustedSender);
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        if (!securityConfig || ![2, 3].includes(securityConfig.version) || !masterKey || typeof password !== 'string')
          throw new Error('Library recovery is not configured.');
        const authenticatedKey = await unlockVault(securityConfig, password);
        try {
          access.assertCurrent();
          if (!authenticatedKey.equals(masterKey)) throw new Error('Incorrect library password.');
        } finally {
          authenticatedKey.fill(0);
        }
        const revoked =
          securityConfig.version === 3
            ? rotateVaultRecoveryKey(securityConfig, masterKey, null)
            : revokeVaultRecoveryKey(securityConfig);
        await metadataFor(requireService()).write('security.json', revoked);
        audit.committed();
        securityConfig = revoked;
        resetIdleLock();
      });
    },
  );
  handleAudited(
    IPC_CHANNELS.vaultSecurityRotateDataKey,
    'data-key.rotate',
    async (audit, event, password: unknown, recoveryKey: unknown) => {
      assertTrusted(event, isTrustedSender);
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        if (!securityConfig || securityConfig.version !== 3 || !masterKey)
          throw new Error('Unlock a version-3 library first.');
        if (typeof password !== 'string') throw new Error('Enter the library password.');
        if (recoveryKey !== null && typeof recoveryKey !== 'string')
          throw new Error('Enter the recovery key, or leave it empty when recovery is not configured.');
        const vault = requireService();
        const newKey = randomBytes(32);
        try {
          // Stage every protected store under the new key first; the
          // staged containers are orphans until the rotated config
          // (carrying their digests) commits.
          const nextPointer = protectedMetadata?.enabled() ? await protectedMetadata.rotateKeys(newKey) : undefined;
          access.assertCurrent();
          const { config: rotated, oldKey } = await rotateVaultDataKey(
            securityConfig,
            password,
            recoveryKey,
            nextPointer,
            newKey,
          );
          oldKey.fill(0);
          await metadataFor(vault).write('security.json', rotated);
          audit.committed();
          // The key swap itself invalidates every captured access
          // (they compare the master-key buffer), so no generation
          // bump or post-swap assertion is needed here.
          const previousKey = masterKey;
          securityConfig = rotated;
          masterKey = newKey;
          previousKey.fill(0);
          await protectedMetadata?.sweepOrphans().catch(() => undefined);
          // Best effort: re-encrypt notes and the credentials file
          // now; anything left keeps opening via the legacy fallback
          // and is retried on the next unlock.
          await reencryptLegacyContent().catch(() => false);
          resetIdleLock();
        } catch (error) {
          if (masterKey !== newKey) newKey.fill(0);
          throw error;
        }
      });
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultLibraryEncryptionStatus, async (event) => {
    assertTrusted(event, isTrustedSender);
    const manifest = service?.libraryEncryptionManifest() ?? null;
    return {
      enabled: manifest !== null,
      state: manifest?.state ?? null,
      files: manifest ? Object.keys(manifest.files).length : 0,
    };
  });
  handleAudited(
    IPC_CHANNELS.vaultLibraryEncryptionEnable,
    'library-encryption.enable',
    async (audit, event, acknowledge: unknown) => {
      assertTrusted(event, isTrustedSender);
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        if (acknowledge !== true)
          throw new Error('Confirm that you understand whole-library encryption before enabling it.');
        if (!securityConfig || securityConfig.version !== 3 || !masterKey)
          throw new Error('Unlock a version-3 library first.');
        const vault = requireService();
        if (vault.libraryEncryptionManifest())
          throw new Error('Whole-library encryption is already enabled for this library.');
        const { manifest, contentKey } = createLibraryEncryptionManifest(masterKey);
        await metadataFor(vault).write('library-encryption.json', manifest);
        audit.committed();
        vault.setLibraryManifest(manifest);
        clearLibraryContentKeyCache();
        libraryContentKeyCache = { forKey: masterKey, key: contentKey };
        // If this throws partway, the library stays in 'migrating'
        // state and the migration resumes on the next unlock; note
        // reads remain safe in the interim by the manifest rules.
        await vault.migrateToLibraryEncryption(() => access.assertCurrent());
        resetIdleLock();
      });
    },
  );
  handleAudited(
    IPC_CHANNELS.vaultLibraryEncryptionDisable,
    'library-encryption.disable',
    async (audit, event, acknowledge: unknown) => {
      assertTrusted(event, isTrustedSender);
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        if (acknowledge !== true)
          throw new Error('Confirm that you understand the notes will be decrypted before turning this off.');
        if (!masterKey) throw new Error('Unlock the library first.');
        const vault = requireService();
        const manifest = vault.libraryEncryptionManifest();
        if (!manifest) throw new Error('Whole-library encryption is not enabled for this library.');
        manifest.state = 'decrypting';
        await metadataFor(vault).write('library-encryption.json', manifest);
        audit.committed();
        await vault.migrateFromLibraryEncryption(() => access.assertCurrent());
        // Never delete the manifest while a container remains
        // listed: that would orphan the file's key reference.
        if (Object.keys(vault.libraryEncryptionManifest()?.files ?? {}).length > 0)
          throw new Error('Some notes could not be decrypted. Unlock and try again to finish.');
        await unlink(await vault.resolveMetadata('library-encryption.json'));
        vault.setLibraryManifest(null);
        clearLibraryContentKeyCache();
        resetIdleLock();
      });
    },
  );
  handleAudited(
    IPC_CHANNELS.vaultNoteEncrypt,
    'note.encrypt',
    async (audit, event, relative: unknown, expected: unknown, password: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof relative !== 'string' || typeof expected !== 'string' || typeof password !== 'string' || !masterKey)
        throw new Error('Invalid note encryption request.');
      const access = captureVaultAccess(event, isTrustedSender);
      const vault = access.vault;
      const existing = await vault.readNote(relative);
      access.assertCurrent();
      if (existing !== expected) throw new Error('Note changed on disk. Resolve the conflict before encrypting.');
      let parsed: unknown;
      try {
        parsed = JSON.parse(existing);
      } catch {
        parsed = null;
      }
      if (isEncryptedRecord(parsed) || isPasswordEncryptedNote(parsed))
        throw new Error('This note is already encrypted.');
      const encrypted = await encryptNoteWithPassword(password, existing, randomUUID());
      try {
        access.assertCurrent();
        await vault.saveNote(relative, JSON.stringify(encrypted.record), existing, access.assertCurrent);
        audit.committed();
        access.assertCurrent();
        noteKeys.get(encrypted.record.id)?.fill(0);
        noteKeys.set(encrypted.record.id, encrypted.key);
      } catch (error) {
        // A note write can commit before its search refresh fails.
        if ((await vault.readNote(relative).catch(() => null)) === JSON.stringify(encrypted.record)) audit.committed();
        encrypted.key.fill(0);
        throw error;
      }
      resetIdleLock();
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultNoteEncryptionStatus, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('Invalid note path.');
    const access = captureVaultAccess(event, isTrustedSender);
    let content: string;
    try {
      content = await access.vault.readNote(relative, 16 * 1024 * 1024);
    } catch (error) {
      access.assertCurrent();
      if (error instanceof NoteReadSizeLimitError) return false;
      throw error;
    }
    access.assertCurrent();
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      return false;
    }
    return isEncryptedRecord(parsed) || isPasswordEncryptedNote(parsed);
  });
  handleAudited(IPC_CHANNELS.vaultCredentialsRead, 'credentials.read', async (_audit, event) => {
    assertTrusted(event, isTrustedSender);
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      if (!access.key) throw new Error('Unlock the library first.');
      const saved =
        securityConfig?.version === 3
          ? securityConfig.credentials
          : await metadataFor(access.vault).read('credentials.json');
      access.assertCurrent();
      if (!saved) return [];
      const content = decryptRecord(access.key, 'credentials', saved);
      const parsed: unknown = JSON.parse(content);
      if (!Array.isArray(parsed)) throw new Error('Credential store is damaged.');
      return parsed.map((item) => {
        if (
          !item ||
          typeof item !== 'object' ||
          typeof item.id !== 'string' ||
          typeof item.username !== 'string' ||
          typeof item.password !== 'string'
        )
          throw new Error('Credential store is damaged.');
        return { id: item.id, username: item.username, password: item.password };
      });
    });
  });
  handleAudited(
    IPC_CHANNELS.vaultCredentialsSave,
    'credentials.save',
    async (audit, event, id: unknown, username: unknown, password: unknown) => {
      assertTrusted(event, isTrustedSender);
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        if (
          !masterKey ||
          typeof id !== 'string' ||
          !id.trim() ||
          id.length > 120 ||
          typeof username !== 'string' ||
          username.length > 500 ||
          typeof password !== 'string' ||
          password.length > 4096
        )
          throw new Error('Invalid credential.');
        const saved =
          securityConfig?.version === 3
            ? securityConfig.credentials
            : await metadataFor(access.vault).read('credentials.json');
        access.assertCurrent();
        const credentials = saved
          ? (JSON.parse(decryptRecord(masterKey, 'credentials', saved)) as {
              id: string;
              username: string;
              password: string;
            }[])
          : [];
        const normalizedId = id.trim();
        const next = credentials.filter((item) => item.id !== normalizedId);
        next.push({ id: normalizedId, username, password });
        const encrypted = encryptRecord(masterKey, 'credentials', 'credentials-store', JSON.stringify(next));
        if (securityConfig?.version === 3) {
          const updated = updateRecoverableCredentials(securityConfig, masterKey, next);
          await metadataFor(access.vault).write('security.json', updated);
          audit.committed();
          securityConfig = updated;
          access.assertCurrent();
        } else {
          await metadataFor(access.vault).write('credentials.json', encrypted);
          audit.committed();
          access.assertCurrent();
        }
        resetIdleLock();
      });
    },
  );
  handleAudited(IPC_CHANNELS.vaultCredentialsDelete, 'credentials.delete', async (audit, event, id: unknown) => {
    assertTrusted(event, isTrustedSender);
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      if (!masterKey || typeof id !== 'string' || id.length > 120) throw new Error('Invalid credential.');
      const saved =
        securityConfig?.version === 3
          ? securityConfig.credentials
          : await metadataFor(access.vault).read('credentials.json');
      access.assertCurrent();
      if (!saved) return;
      const credentials = JSON.parse(decryptRecord(masterKey, 'credentials', saved)) as { id: string }[];
      const encrypted = encryptRecord(
        masterKey,
        'credentials',
        'credentials-store',
        JSON.stringify(credentials.filter((item) => item.id !== id)),
      );
      if (securityConfig?.version === 3) {
        const updated = updateRecoverableCredentials(
          securityConfig,
          masterKey,
          credentials.filter((item) => item.id !== id),
        );
        await metadataFor(access.vault).write('security.json', updated);
        audit.committed();
        securityConfig = updated;
        access.assertCurrent();
      } else {
        await metadataFor(access.vault).write('credentials.json', encrypted);
        audit.committed();
        access.assertCurrent();
      }
      resetIdleLock();
    });
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultCaptureWeb,
    async (event, url: unknown, notebookPath: unknown, format: unknown, downloadImages: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (
        typeof url !== 'string' ||
        typeof notebookPath !== 'string' ||
        notebookPath.length > 2048 ||
        !['markdown', 'html', 'webpage'].includes(String(format)) ||
        (downloadImages !== undefined && typeof downloadImages !== 'boolean')
      ) {
        throw new Error('Invalid web capture request.');
      }
      const shouldDownloadImages = downloadImages !== false;
      const access = captureVaultAccess(event, isTrustedSender);
      const vault = access.vault;
      const root = (await vault.getVault()).path;
      const notebook = notebookPath ? await vault.resolveEntry(notebookPath) : root;
      if (!(await lstat(notebook)).isDirectory()) throw new Error('Choose a notebook folder for the capture.');
      const captureId = randomUUID();
      const shortId = captureId.slice(0, 8);
      // Captured images live in a "Web Assets" folder in the picked
      // notebook, beside the note — never in a per-capture folder, and
      // never at the library root when a notebook was picked. File
      // names carry the capture id, so two captures of similar pages
      // never overwrite each other's images in the shared folder.
      const assetsFolder = path.posix.join(notebookPath, 'Web Assets');
      const noteDirectory = notebookPath ? `${notebookPath}/` : '';
      let assetsAbsolute: string | undefined;
      let assetsFolderCreated = false;
      let pageCreated = false;
      const createdFiles: Array<{ absolute: string; dev: number | bigint; ino: number | bigint }> = [];
      const rememberCreated = (absolute: string, identity: { dev: number | bigint; ino: number | bigint }) => {
        createdFiles.push({ absolute, ...identity });
      };
      try {
        const capture = await captureWebPage(url, `Web Assets/image-${shortId}-`, {
          downloadImages: shouldDownloadImages,
        });
        return await serializeVaultOperation(async () => {
          access.assertCurrent();
          if (capture.images.length) {
            assetsAbsolute = await vault.resolveEntry(assetsFolder, true);
            try {
              await mkdir(assetsAbsolute);
              assetsFolderCreated = true;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
              if (!(await lstat(assetsAbsolute)).isDirectory())
                throw new Error('Captured images require a notebook folder.');
            }
            for (const [index, image] of capture.images.entries()) {
              access.assertCurrent();
              const imagePath = path.posix.join(assetsFolder, `image-${shortId}-${index + 1}${image.extension}`);
              await vault.createDocument(imagePath, image.bytes, 'imported', access.assertCurrent, rememberCreated, {
                deferRefresh: true,
              });
            }
          }
        const safeTitle =
          [...capture.title]
            .filter(
              (character) =>
                character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127 && !'<>:"/\\|?*'.includes(character),
            )
            .join('')
            .replace(/[. ]+$/g, '')
            .trim()
            .replace(/^[.\s]+/g, '')
            .trim()
            .slice(0, 100) || 'Web capture';
        // A Webpage File keeps the captured page as a standalone file in
        // the picked notebook: the same HTML an HTML Note would hold, but
        // saved with the .webpage.html marker so the library lists it as
        // a file of Type "Webpage" instead of as an editable note.
        const isWebpage = format === 'webpage';
        const extension = isWebpage ? '.webpage.html' : format === 'html' ? '.html' : '.md';
        const notePath = `${noteDirectory}${safeTitle}-${shortId}${extension}`;
        const content =
          format === 'html' || isWebpage
            ? capture.html
            : `# ${safeTitle}\n\nSource: ${capture.sourceUrl}\n\n${capture.markdown}\n`;
        access.assertCurrent();
        const opened = isWebpage
          ? await vault.createDocument(notePath, content, 'imported', access.assertCurrent, rememberCreated)
          : await vault.createNote(notePath, content, 'imported', access.assertCurrent, rememberCreated);
        pageCreated = true;
        access.assertCurrent();
        return { vault: opened, notePath, omittedImages: capture.omittedImages };
      });
    } catch (error) {
      if (!pageCreated) {
        for (const created of createdFiles.reverse()) {
          const current = await lstat(created.absolute).catch(() => null);
          if (current?.isFile() && current.dev === created.dev && current.ino === created.ino)
            await unlink(created.absolute).catch(() => undefined);
        }
        if (assetsFolderCreated && assetsAbsolute) await rmdir(assetsAbsolute).catch(() => undefined);
        await vault.pruneProvenance(access.assertCurrent).catch(() => undefined);
        await vault.refreshSearchIndex().catch(() => undefined);
      }
      throw error;
    }
  });
  handleAudited(
    IPC_CHANNELS.vaultExportNote,
    'note.export',
    async (audit, event, relativePath: unknown, format: unknown, content: unknown, protectedConsent: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (
        typeof relativePath !== 'string' ||
        typeof format !== 'string' ||
        !['html', 'markdown'].includes(format) ||
        typeof content !== 'string' ||
        Buffer.byteLength(content, 'utf8') > 8 * 1024 * 1024 ||
        typeof protectedConsent !== 'boolean'
      ) {
        throw new Error('Invalid note export request.');
      }
      const vault = requireService();
      const access = captureVaultAccess(event, isTrustedSender);
      const sourcePath = await vault.resolveEntry(relativePath);
      if (!['.md', '.html', '.htm', '.txt'].includes(path.extname(sourcePath).toLowerCase())) {
        throw new Error('Only Markdown, HTML, and plain-text notes can be exported.');
      }
      let stored: unknown;
      try {
        stored = JSON.parse(await vault.readNote(relativePath));
      } catch {
        stored = null;
      }
      let protectedNote = false;
      if (isPasswordEncryptedNote(stored)) {
        protectedNote = true;
        const key = noteKeys.get(stored.id);
        if (!key) throw new Error('Unlock this note with its password before exporting.');
        decryptPasswordEncryptedNote(key, stored);
      } else if (isEncryptedRecord(stored)) {
        protectedNote = true;
        if (!masterKey) throw new Error('Unlock the library before exporting this note.');
        readVaultEncryptedNote(stored);
      }
      if (protectedNote && !protectedConsent) {
        throw new Error('Explicit consent is required before exporting protected note content.');
      }
      const extension = format === 'html' ? '.html' : '.md';
      const basename = path.basename(relativePath, path.extname(relativePath));
      const result = await dialog.showSaveDialog({
        title: `Export ${basename}`,
        defaultPath: `${basename}${extension}`,
        filters: [
          { name: format === 'html' ? 'HTML document' : 'Markdown document', extensions: [extension.slice(1)] },
        ],
        properties: ['showOverwriteConfirmation'],
      });
      if (result.canceled || !result.filePath) {
        audit.cancelled();
        return { cancelled: true, omittedImages: 0 };
      }
      access.assertCurrent();
      const destination = await realpath(result.filePath).catch(() => path.resolve(result.filePath));
      if (destination === path.resolve(sourcePath)) {
        throw new Error('Choose a different location so the original note is not overwritten.');
      }
      if (path.extname(result.filePath).toLowerCase() !== extension) {
        throw new Error(`Choose a ${extension} filename for this export.`);
      }
      let exported = content;
      let omittedImages = 0;
      if (format === 'html') {
        const prepared = await prepareHtmlExport(content, relativePath, vault);
        exported = prepared.html;
        omittedImages = prepared.omittedImages;
      }
      access.assertCurrent();
      await writeFile(destination, exported, { encoding: 'utf8', mode: 0o600 });
      audit.committed();
      return { cancelled: false, omittedImages };
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultAssetRead, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !assets) throw new Error('Invalid asset request.');
    const access = captureVaultAccess(event, isTrustedSender);
    const result = await assets.read(relative);
    access.assertCurrent();
    return result;
  });
  ipcMain.handle(IPC_CHANNELS.vaultAssetDraftRead, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !assets) throw new Error('Invalid draft request.');
    const access = captureVaultAccess(event, isTrustedSender);
    assetDraftGeneration += 1;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      if (!protectedMetadata?.enabled()) return { enabled: false, token: draftToken(), draft: null };
      const draft = await draftStore(access.assertCurrent).read(relative);
      access.assertCurrent();
      return { enabled: true, token: draftToken(), draft };
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultAssetDraftCheckpoint, async (event, input: unknown, token: unknown) => {
    assertTrusted(event, isTrustedSender);
    const access = captureVaultAccess(event, isTrustedSender);
    const currentAssets = assets;
    const assertDraftCurrent = () => {
      access.assertCurrent();
      if (typeof token !== 'string' || token !== draftToken())
        throw new Error('Asset recovery session changed. Reopen the asset.');
    };
    assertDraftCurrent();
    return serializeVaultOperation(async () => {
      assertDraftCurrent();
      const data = input as { path?: unknown; baselineContent?: unknown };
      if (!data || typeof data.path !== 'string' || !currentAssets) throw new Error('Invalid draft request.');
      await currentAssets.read(data.path);
      assertDraftCurrent();
      return draftStore(assertDraftCurrent).checkpoint(input);
    });
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultAssetDraftDiscard,
    async (event, relative: unknown, revision: unknown, token: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof relative !== 'string' || typeof revision !== 'string') throw new Error('Invalid draft discard.');
      const access = captureVaultAccess(event, isTrustedSender);
      const assertDraftCurrent = () => {
        access.assertCurrent();
        if (typeof token !== 'string' || token !== draftToken())
          throw new Error('Asset recovery session changed. Reopen the asset.');
      };
      assertDraftCurrent();
      assetDraftGeneration += 1;
      const discardGeneration = assetDraftGeneration;
      return serializeVaultOperation(async () => {
        const assertDiscardCurrent = () => {
          access.assertCurrent();
          if (assetDraftGeneration !== discardGeneration)
            throw new Error('Asset recovery session changed. Reopen the asset.');
        };
        assertDiscardCurrent();
        await draftStore(assertDiscardCurrent).discard(relative, revision);
      });
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultAssetSave, async (event, relative: unknown, content: unknown, expected: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || typeof content !== 'string' || typeof expected !== 'string' || !assets)
      throw new Error('Invalid asset save.');
    const access = captureVaultAccess(event, isTrustedSender);
    const currentAssets = assets;
    assetDraftGeneration += 1;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const recoveryStore = protectedMetadata?.enabled() ? draftStore(access.assertCurrent) : null;
      const savedDraft = await recoveryStore?.read(relative);
      await currentAssets.save(relative, content, expected, access.assertCurrent);
      access.assertCurrent();
      try {
        if (savedDraft) await recoveryStore?.discard(relative, savedDraft.revision);
        await access.vault.refreshSearchIndex();
      } catch {
        throw new Error(
          'Asset saved, but checkpoint cleanup or index refresh failed. Reopen the asset; do not repeat the save.',
        );
      }
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultAssetCreate, async (event, relative: unknown, content: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || typeof content !== 'string' || !assets)
      throw new Error('Invalid asset creation.');
    const access = captureVaultAccess(event, isTrustedSender);
    const currentAssets = assets;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      await currentAssets.create(relative, content, access.assertCurrent);
      await access.vault.refreshSearchIndex();
      access.assertCurrent();
      const view = await access.vault.getVault();
      access.assertCurrent();
      return view;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultFlashcardsGet, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !assets) throw new Error('Invalid deck request.');
    return assets.getSchedules(relative);
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultFlashcardsSave,
    async (event, relative: unknown, id: unknown, schedule: unknown, expected: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof relative !== 'string' || typeof id !== 'string' || typeof expected !== 'string' || !assets)
        throw new Error('Invalid deck rating.');
      await assets.saveSchedule(relative, id, schedule, expected);
      await reminderService?.refresh();
    },
  );
  app.on('before-quit', () => {
    lockVault();
    void service?.dispose().catch(() => undefined);
    reminderService?.stop();
  });
  ipcMain.handle(IPC_CHANNELS.vaultReminders, async (event) => {
    assertTrusted(event, isTrustedSender);
    if (!reminderService) throw new Error('Open a library first.');
    return reminderService.getReminders();
  });
  ipcMain.handle(IPC_CHANNELS.vaultReminderCreate, async (event, input: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (!reminderService) throw new Error('Open a library first.');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid reminder.');
    const defaults = await createReminderDefaultsStore(routedMetadataFor(requireService())).get();
    const request = input as CreateReminderInput;
    await reminderService.createReminder(applyReminderDefaults(request, defaults));
    return reminderService.getReminders();
  });
  ipcMain.handle(IPC_CHANNELS.vaultReminderDismiss, async (event, id: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof id !== 'string' || id.length > 8192 || !reminderService) throw new Error('Invalid reminder.');
    return reminderService.dismissReminder(id);
  });
  ipcMain.handle(IPC_CHANNELS.vaultReminderSnooze, async (event, id: unknown, duration: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (
      typeof id !== 'string' ||
      id.length > 8192 ||
      ![5, 15, 30, 60, 1440, 'tomorrow'].includes(duration as SnoozeDuration) ||
      !reminderService
    )
      throw new Error('Invalid snooze request.');
    return reminderService.snoozeReminder(id, duration as SnoozeDuration);
  });
  ipcMain.handle(IPC_CHANNELS.vaultReminderComplete, async (event, id: unknown, revision: unknown) => {
    assertTrusted(event, isTrustedSender);
    const access = captureVaultAccess(event, isTrustedSender);
    const scheduler = reminderService;
    if (typeof id !== 'string' || id.length > 8192 || !scheduler) throw new Error('Invalid reminder.');
    return serializeVaultOperation(async () => {
      const assertCurrent = () => {
        access.assertCurrent();
        if (reminderService !== scheduler) throw new Error('Library access changed.');
      };
      assertCurrent();
      const reminders = await scheduler.getReminders();
      assertCurrent();
      const reminder = reminders.find((item) => item.id === id);
      if (!reminder) throw new Error('Reminder no longer exists.');
      if (reminder.source === 'standalone') {
        const completed = await scheduler.completeStandaloneReminder(id);
        assertCurrent();
        return completed;
      }
      if (reminder.source === 'appointment') {
        const completed = await scheduler.completeAppointmentReminder(id);
        assertCurrent();
        return completed;
      }
      if (reminder.path === undefined) throw new Error('Reminder has no note.');
      if (typeof revision !== 'string' || !/^[\da-f]{64}$/i.test(revision)) {
        throw new Error('Refresh this reminder before completing the task.');
      }
      const content = await access.vault.readNote(reminder.path);
      assertCurrent();
      const task = parseTaskReminders(content, reminder.path).find((item) => item.id === id);
      if (!task || task.revision !== revision) {
        throw new Error('Note changed on disk. Refresh the reminder before completing.');
      }
      const htmlId = /^task:.*:html:([\w-]{8,80}):/.exec(id)?.[1];
      assertCurrent();
      await access.vault.toggleTask(reminder.path, htmlId ?? task.line!, true, revision, assertCurrent);
      assertCurrent();
      const completed = await scheduler.getReminders();
      assertCurrent();
      return completed;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultReminderDefaultsGet, async (event) => {
    assertTrusted(event, isTrustedSender);
    return createReminderDefaultsStore(routedMetadataFor(requireService())).get();
  });
  ipcMain.handle(IPC_CHANNELS.vaultReminderDefaultsSet, async (event, defaults: unknown) => {
    assertTrusted(event, isTrustedSender);
    const updated = await createReminderDefaultsStore(routedMetadataFor(requireService())).set(defaults);
    await reminderService?.refresh();
    return updated;
  });
  protocol.handle('vault-file', async (request) => {
    try {
      if (securityConfig && !masterKey) return new Response('Library is locked.', { status: 423 });
      const vault = requireService();
      const generation = securityGeneration;
      const relative = protocolPath(request.url);
      // An Alius serves its original's bytes, with the MIME type of the
      // original's format; the record file itself is never served.
      const alius = await vault.resolveAlius(relative);
      const effectivePath = alius ? alius.target : relative;
      const extension = path.extname(effectivePath).toLowerCase();
      const mime = IMAGE_TYPES[extension] ?? AUDIO_TYPES[extension] ?? DOCUMENT_TYPES[extension];
      if (!mime) return new Response('Unsupported preview.', { status: 415 });
      const target = alius ? alius.target : await vault.resolveEntry(relative);
      const stat = await lstat(target);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 40 * 1024 * 1024)
        return new Response('Attachment too large.', { status: 413 });
      const bytes = alius ? await readFile(target) : vault.decodeFileBytes(relative, await readFile(target));
      if (service !== vault || securityGeneration !== generation || (securityConfig && !masterKey))
        return new Response('Library access changed.', { status: 423 });
      return new Response(new Uint8Array(bytes), {
        headers: { 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
      });
    } catch {
      return new Response('Attachment not available.', { status: 404 });
    }
  });
  ipcMain.handle(IPC_CHANNELS.vaultOpen, async (event) => {
    assertTrusted(event, isTrustedSender, true);
    const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    return result.canceled || !result.filePaths[0] ? null : openVault(result.filePaths[0]);
  });
  ipcMain.handle(IPC_CHANNELS.vaultRecentLibraries, async (event) => {
    assertTrusted(event, isTrustedSender);
    return listRecentVaults();
  });
  ipcMain.handle(IPC_CHANNELS.vaultForgetLastOpened, async (event) => {
    assertTrusted(event, isTrustedSender);
    // Closing a library must survive a restart: drop lastOpened so the
    // next launch does not restore it, while the recents picker keeps it.
    try {
      const parsed = JSON.parse(await readFile(recentFile(), 'utf8')) as { lastOpened?: unknown; recent?: unknown };
      if (typeof parsed.lastOpened !== 'string') return;
      await writeFile(
        recentFile(),
        JSON.stringify({ recent: Array.isArray(parsed.recent) ? parsed.recent : [] }),
        'utf8',
      );
    } catch {
      // No readable recents file means nothing to forget.
    }
  });
  ipcMain.handle(IPC_CHANNELS.vaultOpenPath, async (event, requested: unknown) => {
    assertTrusted(event, isTrustedSender, true);
    if (typeof requested !== 'string') throw new Error('Library path must be text.');
    const match = (await listRecentVaults()).find((entry) => entry.path === requested);
    if (!match) {
      throw new Error(
        'Only a recently opened library can be opened directly. Use Open library to choose another folder.',
      );
    }
    return openVault(match.path);
  });
  ipcMain.handle(IPC_CHANNELS.vaultCreateLibrary, async (event) => {
    assertTrusted(event, isTrustedSender);
    const previous = service;
    const generation = securityGeneration;
    const assertCurrent = () => {
      assertTrusted(event, isTrustedSender, true);
      if (service !== previous || securityGeneration !== generation)
        throw new Error('The open library or lock state changed. Retry creating the library.');
      assertTrusted(event, isTrustedSender);
    };
    const result = await dialog.showSaveDialog({
      title: 'Create local library — choose parent folder and new library name',
      buttonLabel: 'Create library',
      defaultPath: 'New library',
      properties: ['showOverwriteConfirmation'],
    });
    assertCurrent();
    if (result.canceled || !result.filePath) return null;
    return serializeVaultOperation(async () => {
      assertCurrent();
      return createLocalLibrary(result.filePath!, (root) => openVaultNow(root, assertCurrent), assertCurrent);
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultBackupLibrary, async (event) => {
    // A backup is a byte copy, so it needs no decryption and works while
    // the library is locked; the copy still aborts if the library or
    // lock state changes mid-copy, and a failed copy is removed.
    const access = captureVaultAccess(event, isTrustedSender, true);
    const info = await access.vault.getVault();
    const result = await dialog.showOpenDialog({
      title: 'Back up library — choose a folder to contain the backup',
      buttonLabel: 'Back up here',
      properties: ['openDirectory', 'createDirectory'],
    });
    access.assertCurrent();
    if (result.canceled || !result.filePaths[0]) return { cancelled: true };
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const destination = await resolveBackupDestination(result.filePaths[0]!, info.name);
      access.assertCurrent();
      const copied = await copyLibrary(info.path, destination);
      // No post-copy lock check: a lock change during a byte copy does
      // not invalidate the copy, and serialized writes cannot interleave.
      return { cancelled: false, ...copied };
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultCreateAutoBackup, async (event, folder: unknown, keepCount: unknown) => {
    const access = captureVaultAccess(event, isTrustedSender, true);
    access.assertCurrent();
    const info = await access.vault.getVault();
    if (typeof folder !== 'string') throw new Error('Backup folder must be text.');
    if (!Number.isInteger(keepCount) || (keepCount as number) < 1 || (keepCount as number) > 50) {
      throw new Error('Keep count must be between 1 and 50.');
    }
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      return createAutoBackup(info.path, info.name, folder, keepCount as number);
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultPasteInspect, async (event, source: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof source !== 'string' || !source) throw new Error('Pasted path must be text.');
    return inspectPasteSource(source);
  });
  ipcMain.handle(IPC_CHANNELS.vaultPasteChooseFolder, async (event, title: unknown) => {
    assertTrusted(event, isTrustedSender);
    const result = await dialog.showOpenDialog({
      title: typeof title === 'string' && title ? title : 'Choose a folder',
      buttonLabel: 'Choose folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
  });
  // Reminder sound choice: any audio file on the computer, picked with the
  // system file dialog. Playback reads through the main process so the
  // renderer never needs direct file access, and the file is capped so a
  // music library cannot be loaded as a notification sound by accident.
  ipcMain.handle(IPC_CHANNELS.vaultChooseReminderSound, async (event) => {
    assertTrusted(event, isTrustedSender);
    const result = await dialog.showOpenDialog({
      title: 'Choose a reminder sound',
      buttonLabel: 'Choose sound',
      properties: ['openFile'],
      filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'ogg', 'm4a'] }],
    });
    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
  });
  ipcMain.handle(IPC_CHANNELS.vaultReadReminderSound, async (event, soundPath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof soundPath !== 'string' || !soundPath) throw new Error('Sound file path must be text.');
    const mimeByExtension: Record<string, string> = {
      '.wav': 'audio/wav',
      '.mp3': 'audio/mpeg',
      '.ogg': 'audio/ogg',
      '.m4a': 'audio/mp4',
    };
    const mime = mimeByExtension[path.extname(soundPath).toLowerCase()];
    if (!mime) throw new Error('Sound file must be a WAV, MP3, OGG, or M4A file.');
    const stat = await lstat(soundPath).catch(() => null);
    if (!stat?.isFile() || stat.size > 10 * 1024 * 1024) {
      throw new Error('Sound file must be a file under 10 MB.');
    }
    const bytes = await readFile(soundPath);
    return `data:${mime};base64,${bytes.toString('base64')}`;
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultPasteLibraryCopy,
    async (event, source: unknown, parent: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof source !== 'string' || typeof parent !== 'string' || !source || !parent) {
        throw new Error('Pasted library copy needs a source folder and a destination folder.');
      }
      const destination = await resolveUniqueFolder(parent, path.basename(source));
      const copied = await copyLibrary(source, destination);
      return { path: copied.path, files: copied.files, bytes: copied.bytes };
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultPasteLibraryAdd, async (event, source: unknown) => {
    assertTrusted(event, isTrustedSender, true);
    if (typeof source !== 'string' || !source) throw new Error('Library path must be text.');
    const stat = await lstat(source).catch(() => null);
    if (!stat?.isDirectory() || stat.isSymbolicLink()) throw new Error('Library must be a folder.');
    return rememberVaultAsRecent(source);
  });
  ipcMain.handle(IPC_CHANNELS.vaultPasteNotebook, async (event, source: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof source !== 'string' || !source) throw new Error('Pasted folder path must be text.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const info = await access.vault.getVault();
      const destination = await resolveUniqueFolder(info.path, path.basename(source));
      access.assertCurrent();
      const copied = await copyFolder(source, destination);
      access.assertCurrent();
      return { notebook: path.basename(destination), files: copied.files };
    });
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultPasteFiles,
    async (event, sources: unknown, notebookPath: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (!Array.isArray(sources) || !sources.every((item) => typeof item === 'string') || typeof notebookPath !== 'string') {
        throw new Error('Pasted files need file paths and a notebook.');
      }
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        const notebook = await access.vault.resolveEntry(notebookPath);
        if (!(await lstat(notebook)).isDirectory()) throw new Error('The destination notebook is no longer available.');
        const copied: string[] = [];
        for (const source of sources as string[]) {
          const info = await inspectPasteSource(source);
          if (info.kind !== 'file') throw new Error('Only files can be pasted into a notebook.');
          // Pasted files get the same validation as imports (Q15):
          // supported format, size limit, no symlinks, and a clear
          // reason when the file is refused. The bytes are discarded;
          // the copy below stores the file unchanged, as paste always has.
          await readImportSource(source, access.assertCurrent);
          let candidate = path.join(notebook, info.name);
          for (let attempt = 0; ; attempt += 1) {
            try {
              await lstat(candidate);
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') break;
              throw error;
            }
            const ext = path.extname(info.name);
            const stem = info.name.slice(0, info.name.length - ext.length);
            candidate = path.join(
              notebook,
              `${stem} (imported${attempt > 0 ? ` ${attempt + 1}` : ''})${ext}`,
            );
          }
          access.assertCurrent();
          await copyFile(source, candidate);
          copied.push(path.basename(candidate));
        }
        return { files: copied };
      });
    },
  );
  /**
   * Validate a pasted whole file like an import (Q15) and return the
   * pending copy-or-Alius choice. Nothing is written yet: the renderer
   * asks copy or Alius (and the file name) first, then finishes with
   * vault:paste-file-complete.
   */
  ipcMain.handle(IPC_CHANNELS.vaultPasteFileStart, async (event, source: unknown, notebookPath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof source !== 'string' || !source || typeof notebookPath !== 'string')
      throw new Error('Pasted files need a file path and a notebook.');
    const access = captureVaultAccess(event, isTrustedSender);
    const vault = access.vault;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const notebook = notebookPath ? await vault.resolveEntry(notebookPath) : (await vault.getVault()).path;
      if (!(await lstat(notebook)).isDirectory())
        throw new Error('The destination notebook is no longer available.');
      const bytes = await readImportSource(source, access.assertCurrent);
      access.assertCurrent();
      const converted = convertImportedBytes(source, bytes);
      const sourceBase = path.basename(source);
      const destinationName =
        libraryItemDisplayName(sourceBase) + converted.extension;
      return {
        source,
        sourceInLibrary: false,
        notebookPath,
        destinationName,
        sourceName: sourceBase,
        libraryEncrypted: vault.libraryEncryptionManifest() !== null,
      } satisfies ImportPending;
    });
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultPasteFileComplete,
    async (event, pending: unknown, choice: unknown, fileName: unknown, importAs: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (!pending || typeof pending !== 'object') throw new Error('Invalid paste request.');
      const { source, sourceInLibrary, notebookPath, destinationName } = pending as {
        source?: unknown;
        sourceInLibrary?: unknown;
        notebookPath?: unknown;
        destinationName?: unknown;
      };
      if (
        typeof source !== 'string' ||
        !source ||
        typeof sourceInLibrary !== 'boolean' ||
        typeof notebookPath !== 'string' ||
        typeof destinationName !== 'string' ||
        !destinationName ||
        (choice !== 'copy' && choice !== 'alius') ||
        !isUsableImportFileName(fileName)
      )
        throw new Error('Invalid paste request.');
      const access = captureVaultAccess(event, isTrustedSender);
      const vault = access.vault;
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        // Resolve the pasted file again: it may have moved or changed
        // since the prompt, and both paths re-validate it before writing.
        const absolute = sourceInLibrary ? await vault.resolveEntry(source) : path.resolve(source);
        const bytes = await readImportSource(absolute, access.assertCurrent);
        access.assertCurrent();
        const converted = convertImportedBytes(absolute, bytes, resolveImportAs(absolute, importAs));
        const destination = typedImportDestination(fileName, converted.extension, 'Pasted file');
        if (choice === 'alius') {
          return vault.createAlius(
            { source: absolute, notebookPath, name: destination },
            access.assertCurrent,
          );
        }
        return copyImportedDocument(
          vault,
          path.posix.join(notebookPath, destination),
          converted.bytes,
          false,
          access.assertCurrent,
        );
      });
    },
  );
  /**
   * Store pasted clipboard content as a new note or a file attachment.
   * Text is capped at 5 MB and images at 20 MB, the same limits import
   * enforces; a name collision keeps the "(imported)" suffix.
   */
  ipcMain.handle(IPC_CHANNELS.vaultPasteContent, async (event, input: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (!input || typeof input !== 'object') throw new Error('Invalid paste request.');
    const { notebookPath, fileName, kind, text, image, imageMimeType, altText } = input as {
      notebookPath?: unknown;
      fileName?: unknown;
      kind?: unknown;
      text?: unknown;
      image?: unknown;
      imageMimeType?: unknown;
      altText?: unknown;
    };
    if (
      typeof notebookPath !== 'string' ||
      !notebookPath ||
      typeof fileName !== 'string' ||
      !fileName.trim() ||
      fileName !== path.posix.basename(fileName) ||
      /[\\/:]/.test(fileName) ||
      (kind !== 'note' && kind !== 'attachment') ||
      (text !== undefined && typeof text !== 'string') ||
      (image !== undefined && !(image instanceof Uint8Array) && !(image instanceof ArrayBuffer)) ||
      (imageMimeType !== undefined && typeof imageMimeType !== 'string') ||
      (altText !== undefined && typeof altText !== 'string')
    )
      throw new Error('Invalid paste request.');
    const access = captureVaultAccess(event, isTrustedSender);
    const vault = access.vault;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const notebook = await vault.resolveEntry(notebookPath);
      if (!(await lstat(notebook)).isDirectory())
        throw new Error('The destination notebook is no longer available.');
      let bytes: Buffer;
      if (image !== undefined) {
        const mimeType = typeof imageMimeType === 'string' ? imageMimeType.toLowerCase() : '';
        const extension = path.posix.extname(fileName).toLowerCase();
        if (!IMAGE_TYPES[extension] || IMAGE_TYPES[extension] !== mimeType)
          throw new Error('Pasted pictures must be PNG, JPEG, GIF, WebP, or BMP images.');
        bytes = Buffer.from(image as ArrayBuffer);
        if (bytes.length === 0 || bytes.length > 20 * 1024 * 1024)
          throw new Error('The pasted picture is empty or larger than 20 MB.');
      } else if (typeof text === 'string') {
        const extension = path.posix.extname(fileName).toLowerCase();
        if (!['.md', '.html', '.htm', '.txt'].includes(extension))
          throw new Error('Pasted text must use the .md, .html, or .txt extension.');
        bytes = Buffer.from(text, 'utf8');
        if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024)
          throw new Error('The pasted text is empty or larger than 5 MB.');
      } else {
        throw new Error('Nothing was pasted.');
      }
      const created = await copyImportedDocument(
        vault,
        path.posix.join(notebookPath, fileName.trim()),
        bytes,
        false,
        access.assertCurrent,
      );
      access.assertCurrent();
      // A picture description travels with the picture (Q13), in the
      // same store as descriptions set from the picture itself.
      if (image !== undefined && typeof altText === 'string' && altText.trim()) {
        const store = routedMetadataFor(vault);
        const saved = await store.read('image-alts.json');
        await store.write('image-alts.json', {
          ...(saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}),
          [created.path]: altText.trim(),
        });
      }
      return created;
    });
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultPasteOrganize,
    async (event, libraryPath: unknown, orphanFiles: unknown, mode: unknown, notebookName: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (
        typeof libraryPath !== 'string' ||
        !Array.isArray(orphanFiles) ||
        !orphanFiles.every((item) => typeof item === 'string') ||
        (mode !== 'one' && mode !== 'per-file') ||
        (notebookName !== undefined && typeof notebookName !== 'string')
      ) {
        throw new Error('Library orphan organization needs a library, file names, and a mode.');
      }
      return organizeLibraryOrphans(
        libraryPath,
        orphanFiles as string[],
        mode,
        notebookName as string | undefined,
      );
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultGet, async (event) => {
    assertTrusted(event, isTrustedSender, true);
    if (service) return presentVault(await service.getVault());
    try {
      const saved = JSON.parse(await readFile(recentFile(), 'utf8')) as { lastOpened?: unknown };
      if (typeof saved.lastOpened !== 'string') return null;
      return await openVault(saved.lastOpened);
    } catch {
      return null;
    }
  });
  ipcMain.handle(IPC_CHANNELS.vaultReadNote, async (event, relativePath: unknown, password: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string' || (password !== undefined && typeof password !== 'string'))
      throw new Error('Note path or password is invalid.');
    const access = captureVaultAccess(event, isTrustedSender);
    const content = await access.vault.readNote(relativePath, 16 * 1024 * 1024);
    access.assertCurrent();
    // An Alius note's content is the original's plaintext: it is never a
    // library- or password-encrypted note, so the unwrap below must not
    // run on it.
    if (await access.vault.resolveAlius(relativePath)) return content;
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      parsed = null;
    }
    if (isPasswordEncryptedNote(parsed)) {
      const cachedKey = noteKeys.get(parsed.id);
      if (cachedKey) {
        const plaintext = decryptPasswordEncryptedNote(cachedKey, parsed);
        access.assertCurrent();
        await access.vault.adoptAuthenticatedNote(relativePath, content, access.assertCurrent);
        access.assertCurrent();
        return plaintext;
      }
      if (typeof password !== 'string') throw new Error('Enter this note’s password to open it.');
      const unlocked = await unlockPasswordEncryptedNote(password, parsed);
      try {
        access.assertCurrent();
        await access.vault.adoptAuthenticatedNote(relativePath, content, access.assertCurrent);
        access.assertCurrent();
      } catch (error) {
        unlocked.key.fill(0);
        throw error;
      }
      noteKeys.set(parsed.id, unlocked.key);
      resetIdleLock();
      return unlocked.plaintext;
    }
    if (!isEncryptedRecord(parsed)) return content;
    if (!masterKey) throw new Error('Unlock the library before opening this encrypted note.');
    const plaintext = readVaultEncryptedNote(parsed);
    access.assertCurrent();
    await access.vault.adoptAuthenticatedNote(relativePath, content, access.assertCurrent);
    access.assertCurrent();
    return plaintext;
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultSaveNote,
    async (event, relativePath: unknown, content: unknown, expectedContent: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof relativePath !== 'string' || typeof content !== 'string') throw new Error('Invalid note data.');
      if (expectedContent !== undefined && typeof expectedContent !== 'string')
        throw new Error('Invalid saved note baseline.');
      const vault = requireService();
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        const onDisk = await vault.readNote(relativePath);
        access.assertCurrent();
        let parsed: unknown;
        try {
          parsed = JSON.parse(onDisk);
        } catch {
          parsed = null;
        }
        if (isPasswordEncryptedNote(parsed)) {
          const key = noteKeys.get(parsed.id);
          if (!key) throw new Error('Unlock this note with its password before editing.');
          if (expectedContent !== undefined && decryptPasswordEncryptedNote(key, parsed) !== expectedContent)
            throw new Error('Note changed on disk. Resolve the conflict before saving.');
          await vault.saveNote(
            relativePath,
            JSON.stringify(reencryptPasswordNote(key, parsed, content)),
            onDisk,
            access.assertCurrent,
          );
        } else if (isEncryptedRecord(parsed)) {
          if (!masterKey) throw new Error('Unlock the library before editing this encrypted note.');
          if (expectedContent !== undefined && readVaultEncryptedNote(parsed) !== expectedContent)
            throw new Error('Note changed on disk. Resolve the conflict before saving.');
          await vault.saveNote(
            relativePath,
            JSON.stringify(encryptRecord(masterKey, 'note', parsed.id, content)),
            onDisk,
            access.assertCurrent,
          );
        } else {
          await vault.saveNote(relativePath, content, expectedContent, access.assertCurrent);
        }
        // A task reminder is a marker in note text, so the reminder service
        // only learns about it when it re-reads the notes. The filesystem
        // watcher is the only other trigger on this path, and it can miss
        // atomic saves (temp file + rename), so refresh explicitly. A
        // refresh failure must never fail the save itself.
        await reminderService?.refresh().catch(() => undefined);
        access.assertCurrent();
      });
    },
  );
  ipcMain.handle(
    IPC_CHANNELS.vaultSaveAudioRecording,
    async (event, notebookPath: unknown, fileName: unknown, data: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof notebookPath !== 'string' || typeof fileName !== 'string')
        throw new Error('Invalid audio recording data.');
      if (fileName !== path.posix.basename(fileName) || !isAudioPath(fileName))
        throw new Error('Recordings must be saved as a single audio file name.');
      const bytes =
        data instanceof Uint8Array
          ? Buffer.from(data)
          : data instanceof ArrayBuffer
            ? Buffer.from(data)
            : null;
      if (!bytes || bytes.length === 0 || bytes.length > 40 * 1024 * 1024)
        throw new Error('The recording is empty or too large to save (40 MB limit).');
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        if (notebookPath) {
          const notebook = await access.vault.resolveEntry(notebookPath);
          if (!(await lstat(notebook)).isDirectory())
            throw new Error('Choose a notebook folder for the recording.');
        }
        const result = await copyImportedDocument(
          access.vault,
          path.posix.join(notebookPath, fileName),
          bytes,
          false,
          access.assertCurrent,
        );
        access.assertCurrent();
        return result;
      });
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultReadAudioData, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !isAudioPath(relative))
      throw new Error('Audio data requests require an audio file path.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const target = await access.vault.resolveEntry(relative);
      const stat = await lstat(target);
      if (!stat.isFile() || stat.size > 40 * 1024 * 1024)
        throw new Error('The audio file is missing or too large to transcribe (40 MB limit).');
      const bytes = access.vault.decodeFileBytes(relative, await readFile(target));
      access.assertCurrent();
      return { path: relative, data: new Uint8Array(bytes) };
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultCreateNotebook, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Notebook path must be text.');
    return requireService().createFolder(relativePath);
  });
  ipcMain.handle(IPC_CHANNELS.vaultCreateNote, async (event, relativePath: unknown, content: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string' || (content !== undefined && typeof content !== 'string'))
      throw new Error('Invalid note creation data.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const view = await access.vault.createNote(relativePath, content, 'created', access.assertCurrent);
      access.assertCurrent();
      return view;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultCreateSpreadsheet, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Invalid spreadsheet creation data.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const view = await access.vault.createSpreadsheet(relativePath, access.assertCurrent);
      access.assertCurrent();
      return view;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultRename, async (event, relativePath: unknown, name: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string' || typeof name !== 'string') throw new Error('Invalid rename request.');
    if (!name || name === '.' || name === '..' || /[\\/:]/.test(name)) throw new Error('Invalid item name.');
    const access = captureVaultAccess(event, isTrustedSender);
    assetDraftGeneration += 1;
    return serializeVaultOperation(() =>
      relocate(relativePath, path.posix.join(path.posix.dirname(relativePath), name), access.assertCurrent),
    );
  });
  ipcMain.handle(IPC_CHANNELS.vaultMove, async (event, relative: unknown, destination: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || typeof destination !== 'string') throw new Error('Invalid move request.');
    const access = captureVaultAccess(event, isTrustedSender);
    assetDraftGeneration += 1;
    return serializeVaultOperation(() => relocate(relative, destination, access.assertCurrent));
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultMoveRootCognitiveAssets,
    async (event, paths: unknown, destination: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (
        !Array.isArray(paths) ||
        !paths.length ||
        paths.some((candidate) => typeof candidate !== 'string' || !isRootCognitiveAssetPath(candidate)) ||
        typeof destination !== 'string' ||
        !destination ||
        destination.includes('\\')
      )
        throw new Error('Invalid root cognitive tools move request.');
      const access = captureVaultAccess(event, isTrustedSender);
      assetDraftGeneration += 1;
      return serializeVaultOperation(async () => {
        const moved: string[] = [];
        const failed: string[] = [];
        let vault = await requireService().getVault();
        for (const relative of paths as string[]) {
          try {
            vault = await relocate(relative, `${destination}/${relative}`, access.assertCurrent, true);
            moved.push(relative);
          } catch {
            failed.push(relative);
          }
        }
        return { vault, moved, failed };
      });
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultSetProtection, async (event, relativePath: unknown, value: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string' || typeof value !== 'boolean')
      throw new Error('Invalid protection request.');
    const access = captureVaultAccess(event, isTrustedSender);
    assetDraftGeneration += 1;
    return serializeVaultOperation(() => requireService().setProtection(relativePath, value, access.assertCurrent));
  });
  ipcMain.handle(IPC_CHANNELS.vaultGetItemStats, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Path must be text.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      return requireService().getItemStats(relativePath);
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultCopyEntry, async (event, relative: unknown, destination: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || typeof destination !== 'string') throw new Error('Invalid copy request.');
    const access = captureVaultAccess(event, isTrustedSender);
    assetDraftGeneration += 1;
    return serializeVaultOperation(async () => {
      const vault = requireService();
      // Read the header/dropdown sidecar before the copy so the
      // duplicated entries come from the state the copy was made
      // from; write them after, so a failed copy never leaves an
      // entry pointing at a file that does not exist.
      const store = routedMetadataFor(vault);
      const saved = normalizeSpreadsheetHeaders(await store.read(SPREADSHEET_HEADERS_FILENAME));
      const copiedStore = copySpreadsheetHeadersStore(saved, relative, destination);
      const info = await vault.copyEntry(relative, destination, access.assertCurrent);
      if (copiedStore) {
        access.assertCurrent();
        try {
          await store.write(SPREADSHEET_HEADERS_FILENAME, copiedStore);
        } catch {
          throw new Error('The copy was made, but its header assignments and dropdowns could not be copied.');
        }
      }
      return info;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultCopyEntryToSystemClipboard, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Path must be text.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const service = requireService();
      // An Alius places its original on the system clipboard, not the
      // record file — the same target Reveal opens. A missing original
      // is a clear error, not a silent empty clipboard.
      const alius = await service.resolveAlius(relativePath);
      let absolute: string;
      if (alius) {
        const stat = await lstat(alius.target).catch(() => null);
        if (!stat || !stat.isFile())
          throw new Error(
            `The original file is no longer available at ${alius.target}. Locate the file or remove the Alius.`,
          );
        absolute = alius.target;
      } else {
        absolute = await service.resolveEntry(relativePath);
        const stat = await lstat(absolute).catch(() => null);
        if (!stat) throw new Error('The cut or copied item is no longer in the library.');
      }
      const payload = buildSystemClipboardPayload([absolute], process.platform);
      if (!payload) throw new Error('Copying files to the system clipboard is not supported on this system.');
      // Node's Blob accepts a Buffer at runtime, but the BlobPart type
      // wants an ArrayBuffer-backed view: copy the bytes into one.
      const value = Buffer.isBuffer(payload.data)
        ? new Blob([Uint8Array.from(payload.data)], { type: 'application/octet-stream' })
        : payload.data;
      await clipboard.write([new ClipboardItem({ [payload.format]: value })]);
      return { path: absolute };
    });
  });
  // Read the OS clipboard back for a paste: the file paths on it, plus
  // any text, HTML, or picture. The renderer reads through here when
  // Ctrl+V arrives with an empty entry clipboard, instead of waiting
  // for a native `paste` event — a real keypress from grid focus never
  // delivers that event (1.9.34 retest), so the paste would otherwise
  // silently do nothing. No library access is needed: this reads the
  // OS clipboard, not the library, so it runs outside the serialized
  // library operations.
  //
  // A real Explorer copy is not the single-format clipboard the paste
  // tests stage. It carries the file list several ways at once —
  // CF_HDROP, FileNameW, Shell IDList Array, Preferred DropEffect,
  // and the path as plain text — and the read must not depend on any
  // one of them: the 1.9.35 read trusted only the text/uri-list
  // normalization, and a real Explorer copy still pasted nothing
  // (1.9.35 retest). So the paths are resolved in order — the raw
  // FileNameW bytes, the macOS filenames plist, the text/uri-list —
  // and when none of those yields a path, plain text that is entirely
  // absolute paths of files that exist is treated as the file list.
  // Electron 44 surfaces a raw platform format under `electron
  // application/osclipboard;format="<name>"`, never under its bare
  // name, so FileNameW is read under that MIME; the bare-name check
  // the 1.9.35 read used can never match. One unreadable format
  // never fails the whole read. Electron 44 only offers the async
  // clipboard API, so the read goes through clipboard.read() item by
  // item.
  ipcMain.handle(IPC_CHANNELS.vaultReadSystemClipboard, async (event) => {
    assertTrusted(event, isTrustedSender);
    const paths: string[] = [];
    let fileNameW: Buffer | null = null;
    let plist = '';
    let uriList = '';
    let html = '';
    let imagePng: string | undefined;
    // A file format is listed on the clipboard: the copy holds files
    // even when every file read below comes back empty. Only then may
    // plain text be read as file paths — a text copy never lists one.
    let sawFileFormat = false;
    for (const item of await clipboard.read()) {
      for (const type of item.types) {
        // A real Explorer copy carries shell formats the app never
        // parses (Preferred DropEffect, Shell IDList Array); one
        // unreadable format must not fail the whole read.
        let blob: unknown;
        try {
          blob = await item.getType(type);
        } catch {
          continue;
        }
        // getType can return a ClipboardBookmark for bookmark types;
        // the types read here are never bookmarks, so skip anything
        // that is not a Blob rather than assuming the shape.
        if (!blob || !(blob instanceof Blob)) continue;
        if (type === 'FileNameW') fileNameW = Buffer.from(await blob.arrayBuffer());
        else if (type === 'NSFilenamesPboardType') plist = await blob.text();
        else if (type === 'text/uri-list') {
          uriList = await blob.text();
          sawFileFormat = true;
        } else if (type === 'text/html') html = await blob.text();
        else if (type === 'image/png' && !imagePng)
          imagePng = Buffer.from(await blob.arrayBuffer()).toString('base64');
        else {
          const rawName = parseOsClipboardFormatName(type);
          if (rawName === 'FileNameW') {
            // The raw FileNameW bytes (a bare UTF-16LE path list) are
            // the copy itself, not Chromium's normalization of it.
            sawFileFormat = true;
            if (!fileNameW) fileNameW = Buffer.from(await blob.arrayBuffer());
          } else if (rawName === 'FileName' || rawName === 'Shell IDList Array' || rawName === 'CF_HDROP') {
            sawFileFormat = true;
          }
        }
      }
    }
    if (fileNameW?.length) paths.push(...parseDropFilesPayload(fileNameW));
    if (!paths.length && plist) paths.push(...parseFilenamesPlist(plist));
    if (!paths.length && uriList) paths.push(...parseUriList(uriList));
    let text = await clipboard.readText();
    // A file-manager copy can surface its uri list as plain text too;
    // that is not pastable content, so it never reaches the text flow.
    if (text && uriList && text.trim() === uriList.trim()) text = '';
    if (!paths.length && text && sawFileFormat) {
      // Last resort: the clipboard claims to hold files but neither
      // the uri list nor the raw FileNameW yielded paths, so the copy
      // may surface as plain text only. Only text that is entirely
      // absolute paths counts, and every one must exist as a file —
      // genuine text never qualifies, so it still reaches the text
      // flow below when the copy is not a file copy after all.
      const candidates = parsePlainTextPaths(text);
      if (candidates) {
        const existing: string[] = [];
        for (const candidate of candidates) {
          const stat = await lstat(candidate).catch(() => null);
          if (stat?.isFile()) existing.push(candidate);
        }
        if (existing.length === candidates.length) paths.push(...existing);
      }
    }
    return {
      paths,
      text,
      html,
      ...(imagePng ? { imagePng } : {}),
    };
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultPasteEntryFromLibrary,
    async (event, sourceLibrary: unknown, relative: unknown, destination: unknown, mode: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (
        typeof sourceLibrary !== 'string' ||
        typeof relative !== 'string' ||
        typeof destination !== 'string' ||
        (mode !== 'cut' && mode !== 'copy')
      )
        throw new Error('Invalid cross-library paste request.');
      const access = captureVaultAccess(event, isTrustedSender);
      assetDraftGeneration += 1;
      return serializeVaultOperation(() =>
        requireService().pasteEntryFromLibrary(
          sourceLibrary,
          relative,
          destination,
          mode,
          access.assertCurrent,
        ),
      );
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultEmailItem, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Path must be text.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const { name, bytes } = await requireService().readItemBytes(relativePath);
      access.assertCurrent();
      // Mailto cannot carry an attachment, so the app writes a MIME
      // message with the file embedded and opens it in the default mail
      // app, where the user presses Send. The message carries
      // `X-Unsent: 1` first so the mail app opens it as an unsent draft
      // in compose mode instead of a read-only received message. The
      // temp file stays behind for the mail app to read; the operating
      // system cleans its temp folder.
      const message = buildEmailMessage(name, bytes);
      const emlPath = path.join(tmpdir(), `a11y-notebook-email-${randomUUID()}.eml`);
      await writeFile(emlPath, message, { flag: 'wx', mode: 0o600 });
      const failure = await shell.openPath(emlPath);
      if (failure) throw new Error('The default mail app could not be opened.');
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultSearch, async (event, query: unknown) => {
    assertTrusted(event, isTrustedSender);
    return requireService().search(query);
  });
  ipcMain.handle(IPC_CHANNELS.vaultTags, async (event, notebook: unknown) => {
    assertTrusted(event, isTrustedSender);
    // No argument: the whole library (suggestions). A notebook path
    // ('' for the library root): that notebook only (the Tags list).
    if (
      notebook !== undefined &&
      (typeof notebook !== 'string' ||
        notebook.length > 512 ||
        notebook.includes('\\') ||
        notebook.split('/').some((segment) => segment.startsWith('.')))
    )
      throw new Error('Invalid notebook filter.');
    return requireService().getTags(notebook);
  });
  ipcMain.handle(IPC_CHANNELS.vaultFrontMatterIndex, async (event) => {
    assertTrusted(event, isTrustedSender);
    return requireService().getFrontMatterIndex();
  });
  ipcMain.handle(IPC_CHANNELS.vaultAnnotations, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !annotations) throw new Error('Invalid annotation request.');
    const access = captureVaultAccess(event, isTrustedSender);
    const current = annotations;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.list(relative);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultPdfAnnotations, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !annotations) throw new Error('Invalid PDF annotation request.');
    const current = annotations;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.pdf.list(relative);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultPdfAnnotationAdd, async (event, value: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (!annotations) throw new Error('Open a library first.');
    const current = annotations;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.pdf.add(value as NewPdfAnnotation);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultPdfAnnotationUpdate,
    async (event, relative: unknown, id: unknown, update: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof relative !== 'string' || typeof id !== 'string' || !annotations)
        throw new Error('Invalid PDF annotation request.');
      const current = annotations;
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        const result = await current.pdf.update(relative, id, update as PdfAnnotationUpdate);
        access.assertCurrent();
        return result;
      });
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultPdfAnnotationDelete, async (event, relative: unknown, id: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || typeof id !== 'string' || !annotations)
      throw new Error('Invalid PDF annotation request.');
    const current = annotations;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      await current.pdf.delete(relative, id);
      access.assertCurrent();
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultPdfFormValues, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !pdfFormValues) throw new Error('Invalid filled form request.');
    const current = pdfFormValues;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.get(relative);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultPdfFormValuesSave, async (event, relative: unknown, values: unknown, identity: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !pdfFormValues) throw new Error('Invalid filled form request.');
    const current = pdfFormValues;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.save(
        relative,
        values as PdfFormValues,
        identity as PdfFormValuesRecord['documentIdentity'],
      );
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultTemplateLink, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !templateLinks) throw new Error('Invalid template link request.');
    const current = templateLinks;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.get(relative);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultTemplateLinkSave, async (event, relative: unknown, templatePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (
      typeof relative !== 'string' ||
      (typeof templatePath !== 'string' && templatePath !== null) ||
      !templateLinks
    )
      throw new Error('Invalid template link request.');
    const current = templateLinks;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.save(relative, templatePath);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultPdfFilledDownload, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !pdfFormValues) throw new Error('Invalid filled form request.');
    const current = pdfFormValues;
    const access = captureVaultAccess(event, isTrustedSender);
    const vault = access.vault;
    const effective = await effectiveContentPath(vault, relative);
    const baseName = path.basename(effective).replace(/\.alius$/i, '').replace(/\.pdf$/i, '') || 'Filled form';
    const choice = await dialog.showSaveDialog({
      title: 'Download filled PDF',
      defaultPath: `${baseName} (filled).pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (choice.canceled || !choice.filePath) return { saved: false };
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const values = await current.get(relative);
      const bytes = await readPdfBytesForExport(vault, relative);
      const filled = await applyPdfFormValues(new Uint8Array(bytes), values);
      await writeFile(choice.filePath, filled.bytes, { mode: 0o600 });
      access.assertCurrent();
      return { saved: true, fileName: path.basename(choice.filePath), skippedFields: filled.skippedFields };
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultPdfFilledCopy, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !pdfFormValues) throw new Error('Invalid filled form request.');
    const current = pdfFormValues;
    const access = captureVaultAccess(event, isTrustedSender);
    const vault = access.vault;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      // Filling an Alius never touches the original: the filled file is
      // always a new managed copy in the same notebook.
      const values = await current.get(relative);
      const bytes = await readPdfBytesForExport(vault, relative);
      const filled = await applyPdfFormValues(new Uint8Array(bytes), values);
      const notebookPath = path.posix.dirname(relative) === '.' ? '' : path.posix.dirname(relative);
      const baseName =
        path.posix.basename(relative).replace(/\.alius$/i, '').replace(/\.pdf$/i, '') || 'Filled form';
      const created = await copyImportedDocument(
        vault,
        path.posix.join(notebookPath, `${baseName} (filled).pdf`),
        Buffer.from(filled.bytes),
        false,
        access.assertCurrent,
      );
      access.assertCurrent();
      return { path: created.path, name: created.path.split('/').at(-1)!, skippedFields: filled.skippedFields };
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultOcrSave, async (event, relative: unknown, kind: unknown, bytes: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || (kind !== '.pdf' && kind !== '.epub') || !(bytes instanceof Uint8Array)) {
      throw new Error('Invalid OCR save request.');
    }
    if (bytes.byteLength === 0 || bytes.byteLength > OCR_MAX_FILE_BYTES) {
      throw new Error('This file is too large to save.');
    }
    const access = captureVaultAccess(event, isTrustedSender);
    const vault = access.vault;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const alius = await vault.resolveAlius(relative);
      if (alius) {
        // Saving OCR for an Alius never touches the original: the text
        // goes into a new managed copy in the same notebook.
        const notebookPath = path.posix.dirname(relative) === '.' ? '' : path.posix.dirname(relative);
        const baseName = path.posix.basename(relative).replace(/\.alius$/i, '') || 'Document';
        const created = await copyImportedDocument(
          vault,
          path.posix.join(notebookPath, ocrCopyFileName(baseName)),
          Buffer.from(bytes),
          false,
          access.assertCurrent,
        );
        access.assertCurrent();
        return { path: created.path, name: created.path.split('/').at(-1)!, copied: true };
      }
      await vault.replaceDocumentBytes(relative, Buffer.from(bytes), access.assertCurrent);
      access.assertCurrent();
      return { path: relative, name: relative.split('/').at(-1)!, copied: false };
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultDocxAnnotations, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !annotations) throw new Error('Invalid DOCX annotation request.');
    const current = annotations;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.docx.list(relative);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultDocxAnnotationAdd, async (event, value: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (!annotations) throw new Error('Open a library first.');
    const current = annotations;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.docx.add(value as NewDocxAnnotation);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultDocxAnnotationUpdate,
    async (event, relative: unknown, id: unknown, update: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof relative !== 'string' || typeof id !== 'string' || !annotations)
        throw new Error('Invalid DOCX annotation request.');
      const current = annotations;
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        const result = await current.docx.update(relative, id, update as DocxAnnotationUpdate);
        access.assertCurrent();
        return result;
      });
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultDocxAnnotationDelete, async (event, relative: unknown, id: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || typeof id !== 'string' || !annotations)
      throw new Error('Invalid DOCX annotation request.');
    const current = annotations;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      await current.docx.delete(relative, id);
      access.assertCurrent();
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultEpubAnnotations, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || !annotations) throw new Error('Invalid ePub annotation request.');
    const current = annotations;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.epub.list(relative);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultEpubAnnotationAdd, async (event, value: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (!annotations) throw new Error('Open a library first.');
    const current = annotations;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.epub.add(value as NewEpubAnnotation);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultEpubAnnotationUpdate,
    async (event, relative: unknown, id: unknown, update: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof relative !== 'string' || typeof id !== 'string' || !annotations)
        throw new Error('Invalid ePub annotation request.');
      const current = annotations;
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        const result = await current.epub.update(relative, id, update as EpubAnnotationUpdate);
        access.assertCurrent();
        return result;
      });
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultEpubAnnotationDelete, async (event, relative: unknown, id: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || typeof id !== 'string' || !annotations)
      throw new Error('Invalid ePub annotation request.');
    const current = annotations;
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      await current.epub.delete(relative, id);
      access.assertCurrent();
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultAnnotationAdd, async (event, value: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (!annotations) throw new Error('Open a library first.');
    const access = captureVaultAccess(event, isTrustedSender);
    const current = annotations;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.add(value as NewAnnotation);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultAnnotationUpdate, async (event, relative: unknown, id: unknown, update: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || typeof id !== 'string' || !annotations)
      throw new Error('Invalid annotation request.');
    const access = captureVaultAccess(event, isTrustedSender);
    const current = annotations;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const result = await current.update(relative, id, update as AnnotationUpdate);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultAnnotationDelete, async (event, relative: unknown, id: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || typeof id !== 'string' || !annotations)
      throw new Error('Invalid annotation request.');
    const access = captureVaultAccess(event, isTrustedSender);
    const current = annotations;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      await current.delete(relative, id);
      access.assertCurrent();
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultReadAttachment, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('Invalid attachment path.');
    const service = requireService();
    // An Alius preview reads its original: dispatch on the original's
    // type, read its bytes raw, and keep the record path as the preview
    // identity so the renderer keeps working with the grid item.
    const alius = await service.resolveAlius(relative);
    const effective = alius ? alius.target : relative;
    if (alius) {
      const stat = await lstat(alius.target).catch(() => null);
      if (!stat || !stat.isFile() || stat.isSymbolicLink())
        throw new Error(
          `The original file is no longer available at ${alius.target}. Locate the file or remove the Alius.`,
        );
    }
    const decode = alius
      ? (_entry: string, bytes: Buffer) => bytes
      : (entry: string, bytes: Buffer) => service.decodeFileBytes(entry, bytes);
    const resolve = alius ? async () => alius.target : service.resolveEntry;
    if (/\.(?:pdf|epub)$/i.test(effective)) {
      const preview = await readDocumentAttachment(resolve, effective, decode);
      return { ...preview, path: relative };
    }
    if (/\.docx$/i.test(effective)) {
      await resolve(effective);
      return { path: relative, kind: '.docx', text: '' };
    }
    if (/\.(?:xlsx|ods|csv|xls|pptx|odp|a11ysheet)$/i.test(effective)) {
      // Spreadsheets and slide decks load their own structured data;
      // the preview carries no text.
      await resolve(effective);
      return { path: relative, kind: path.extname(effective).toLowerCase(), text: '' };
    }
    if (/\.(?:rtf|doc)$/i.test(effective)) {
      const preview = await readConvertedAttachment(resolve, effective, decode);
      return { ...preview, path: relative };
    }
    if (/\.(?:webm|mp3|wav|m4a|ogg|flac)$/i.test(effective)) {
      await resolve(effective);
      return { path: relative, kind: path.extname(effective).toLowerCase(), text: '' };
    }
    const preview = await readTextAttachment(resolve, effective, decode);
    return { ...preview, path: relative };
  });
  ipcMain.handle(IPC_CHANNELS.vaultReadDocxStructure, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('DOCX structure requests require a .docx path.');
    if (!/\.docx$/i.test(await effectiveContentPath(requireService(), relative))) {
      throw new Error('DOCX structure requests require a .docx path.');
    }
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const structure = await access.vault.readDocxStructure(relative);
      access.assertCurrent();
      return structure;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultReadSpreadsheet, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('Spreadsheet requests require a spreadsheet path.');
    if (!/\.(?:xlsx|ods|csv|xls|a11ysheet)$/i.test(await effectiveContentPath(requireService(), relative))) {
      throw new Error('Spreadsheet requests require a spreadsheet path.');
    }
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const workbook = await access.vault.readSpreadsheet(relative);
      access.assertCurrent();
      return workbook;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultReadSlideDeck, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('Slide requests require a slide-deck path.');
    if (!/\.(?:pptx|odp)$/i.test(await effectiveContentPath(requireService(), relative))) {
      throw new Error('Slide requests require a slide-deck path.');
    }
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const deck = await access.vault.readSlideDeck(relative);
      access.assertCurrent();
      return deck;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultSaveSpreadsheet, async (event, relative: unknown, workbook: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('Spreadsheet saving requires a spreadsheet path.');
    if (!/\.(?:xlsx|ods|csv|a11ysheet)$/i.test(await effectiveContentPath(requireService(), relative))) {
      throw new Error('Spreadsheet saving requires a spreadsheet path.');
    }
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      await access.vault.saveSpreadsheet(relative, workbook);
      access.assertCurrent();
    });
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultSaveSpreadsheetAsXlsx,
    async (event, relative: unknown, workbook: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof relative !== 'string') throw new Error('Save as .xlsx requires an .xls path.');
      if (!/\.xls$/i.test(await effectiveContentPath(requireService(), relative))) {
        throw new Error('Save as .xlsx requires an .xls path.');
      }
      const access = captureVaultAccess(event, isTrustedSender);
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        const created = await access.vault.saveSpreadsheetAsXlsx(relative, workbook);
        access.assertCurrent();
        return created;
      });
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultImageAlt, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('Invalid image path.');
    const vault = requireService();
    // An Alius image is described by its original's type; the
    // description is still stored under the record path.
    if (!IMAGE_TYPES[path.extname(await effectiveContentPath(vault, relative)).toLowerCase()])
      throw new Error('Invalid image path.');
    await vault.resolveEntry(relative);
    const saved = await routedMetadataFor(vault).read('image-alts.json');
    const alt = saved && typeof saved === 'object' ? (saved as Record<string, unknown>)[relative] : '';
    return typeof alt === 'string' ? alt : '';
  });
  ipcMain.handle(IPC_CHANNELS.vaultSaveImageAlt, async (event, relative: unknown, alt: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string' || typeof alt !== 'string' || alt.length > 2000)
      throw new Error('Invalid image description.');
    const vault = requireService();
    if (!IMAGE_TYPES[path.extname(await effectiveContentPath(vault, relative)).toLowerCase()])
      throw new Error('Invalid image description.');
    await vault.resolveEntry(relative);
    const store = routedMetadataFor(vault);
    const saved = await store.read('image-alts.json');
    await store.write('image-alts.json', {
      ...(saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}),
      [relative]: alt,
    });
  });
  /**
   * Tags and metadata for a file that cannot carry front matter. The
   * record is validated before anything is written, and an empty
   * record deletes the file's entry instead of storing an empty one.
   * Saving refreshes the search index so the new tags are findable
   * and show up in tag suggestions at once.
   */
  ipcMain.handle(IPC_CHANNELS.vaultFileMetadata, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('Invalid file path.');
    const vault = requireService();
    await vault.resolveEntry(relative);
    const saved = await routedMetadataFor(vault).read(FILE_METADATA_FILENAME);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
    return normalizeFileMetadata((saved as Record<string, unknown>)[relative]);
  });
  ipcMain.handle(IPC_CHANNELS.vaultSaveFileMetadata, async (event, relative: unknown, record: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('Invalid file path.');
    const normalized = normalizeFileMetadata(record);
    if (!normalized) throw new Error('Invalid file metadata.');
    const vault = requireService();
    await vault.resolveEntry(relative);
    const store = routedMetadataFor(vault);
    const saved = await store.read(FILE_METADATA_FILENAME);
    const next = {
      ...(saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}),
    } as Record<string, unknown>;
    if (isEmptyFileMetadata(normalized)) delete next[relative];
    else next[relative] = normalized;
    await store.write(FILE_METADATA_FILENAME, next);
    await vault.refreshSearchIndex().catch(() => undefined);
  });
  /**
   * Tags the file itself carries, before any sidecar change: the
   * metadata dialog offers them for removal, and the index hides
   * the removed ones. An unknown path has no file tags.
   */
  ipcMain.handle(IPC_CHANNELS.vaultFileTags, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('Invalid file path.');
    const vault = requireService();
    await vault.resolveEntry(relative);
    return vault.getFileTags(relative);
  });
  /**
   * Header re-assignments for a spreadsheet, keyed by sheet name.
   * The record is validated before anything is written, and a file
   * with no assignments left deletes its entry instead of storing
   * an empty one. A corrupt sidecar normalizes to empty, so the file
   * still opens with its automatic headers.
   */
  ipcMain.handle(IPC_CHANNELS.vaultSpreadsheetHeaders, async (event, relative: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('Invalid file path.');
    const vault = requireService();
    await vault.resolveEntry(relative);
    const saved = await routedMetadataFor(vault).read(SPREADSHEET_HEADERS_FILENAME);
    const store = normalizeSpreadsheetHeaders(saved);
    return store[relative] ?? null;
  });
  ipcMain.handle(IPC_CHANNELS.vaultSaveSpreadsheetHeaders, async (event, relative: unknown, sheets: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relative !== 'string') throw new Error('Invalid file path.');
    const normalized = normalizeSpreadsheetHeadersBySheet(sheets);
    if (!normalized) throw new Error('Invalid spreadsheet headers.');
    const vault = requireService();
    await vault.resolveEntry(relative);
    const store = routedMetadataFor(vault);
    const saved = normalizeSpreadsheetHeaders(await store.read(SPREADSHEET_HEADERS_FILENAME));
    const next: Record<string, unknown> = { ...saved };
    if (isEmptySpreadsheetHeadersBySheet(normalized)) delete next[relative];
    else next[relative] = normalized;
    await store.write(SPREADSHEET_HEADERS_FILENAME, next);
  });
  ipcMain.handle(IPC_CHANNELS.settingsGet, async (event) => {
    assertTrusted(event, isTrustedSender);
    const vault = service;
    if (vault) {
      let saved: unknown = null;
      try {
        saved = await routedMetadataFor(vault).read('settings.json');
      } catch {
        // While the library is locked, protected settings cannot be
        // read: fall through to the global/defaults path below. Any
        // other failure (tampering, corruption) surfaces with a reason
        // the renderer can report instead of a generic message.
        if (!protectedMetadata?.protects('settings') || masterKey !== null) {
          throw new Error('settings-load: library-read-failed');
        }
      }
      if (saved) {
        let validated;
        try {
          // Load-time only: a shortcut conflict must never fail the whole
          // file. Explicit bindings win over defaults (see
          // resolveShortcutConflicts) so the rest of the settings load
          // and saves are unblocked; save-time validation stays strict.
          validated = validateSettings(saved, { resolveConflictingShortcuts: true });
        } catch (error) {
          // Keep the underlying validation error: the renderer reports it
          // so the next failure names the failing check, not just the class.
          const detail = error instanceof Error ? error.message : 'Unknown validation failure.';
          throw new Error(`settings-load: library-validation-failed: ${detail}`);
        }
        idleLockMinutes = validated.vaultLockMinutes ?? 15;
        return validated;
      }
    }
    try {
      const validated = validateSettings(
        JSON.parse(await readFile(path.join(app.getPath('userData'), 'settings.json'), 'utf8')),
      );
      idleLockMinutes = validated.vaultLockMinutes ?? 15;
      // The shared mirror is only a fallback for a library with no
      // settings file of its own: never let another library's
      // per-library markers (seeded flag, last notebook, last backup)
      // leak into this one (see stripLibraryScopedSettings).
      return stripLibraryScopedSettings(validated);
    } catch {
      return { ...DEFAULT_SETTINGS, shortcuts: {} };
    }
  });
  ipcMain.handle(IPC_CHANNELS.settingsSave, async (event, value: unknown) => {
    assertTrusted(event, isTrustedSender);
    const settings = validateSettings(value);
    idleLockMinutes = settings.vaultLockMinutes ?? 15;
    backgroundRemindersEnabled = settings.backgroundReminders === true;
    backgroundReminderTitlesEnabled = settings.backgroundReminderTitles === true;
    // Rewriting the snapshot here honors turning the titles opt-in off
    // immediately instead of waiting for the next reminder change.
    persistDueSnapshot();
    syncScheduledReminderTask();
    if (service) await routedMetadataFor(service).write('settings.json', settings);
    // The global fallback copy mirrors whatever was saved last. While
    // the open library's settings are encrypted, writing that mirror
    // would defeat the protection, so it is skipped (and any stale
    // mirror is removed when settings protection is enabled).
    if (!protectedMetadata?.protects('settings')) {
      await mkdir(app.getPath('userData'), { recursive: true });
      await writeFile(path.join(app.getPath('userData'), 'settings.json'), JSON.stringify(settings, null, 2), {
        mode: 0o600,
      });
    }
    resetIdleLock();
  });
  ipcMain.handle(IPC_CHANNELS.vaultReveal, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Path must be text.');
    const service = requireService();
    // An Alius reveals its original, not the record file.
    const alius = await service.resolveAlius(relativePath);
    if (alius) {
      const stat = await lstat(alius.target).catch(() => null);
      if (!stat || !stat.isFile())
        throw new Error(
          `The original file is no longer available at ${alius.target}. Locate the file or remove the Alius.`,
        );
      shell.showItemInFolder(alius.target);
      return;
    }
    shell.showItemInFolder(await service.resolveEntry(relativePath));
  });
  ipcMain.handle(IPC_CHANNELS.vaultOpenExternal, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Path must be text.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const target = await externalDocument(access.vault, relativePath);
      access.assertCurrent();
      const error = await shell.openPath(target);
      if (error) throw new Error(error);
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultOpenWith, async (event, relativePath: unknown, options: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (
      typeof relativePath !== 'string' ||
      (options !== undefined &&
        (!options ||
          typeof options !== 'object' ||
          Array.isArray(options) ||
          Object.keys(options).some((key) => key !== 'makeDefault') ||
          ('makeDefault' in options && typeof options.makeDefault !== 'boolean')))
    )
      throw new Error('Invalid application chooser request.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const target = await externalDocument(access.vault, relativePath);
      access.assertCurrent();
      if (process.platform !== 'win32') return openWithWindows(target);
      if ((options as { makeDefault?: boolean } | undefined)?.makeDefault) {
        const consent = await dialog.showMessageBox({
          type: 'question',
          title: 'Choose a default application in Windows',
          message: `Open Windows Default Apps settings for ${path.extname(await effectiveContentPath(access.vault, relativePath))} files?`,
          detail:
            'Only you can choose the default application in Windows settings. This app cannot confirm or change that choice.',
          buttons: ['Cancel', 'Open Windows settings'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        access.assertCurrent();
        if (consent.response !== 1) return { cancelled: true };
        await shell.openExternal('ms-settings:defaultapps');
        return { cancelled: false, settingsOpened: true };
      }
      const result = await openWithWindows(target);
      access.assertCurrent();
      return result;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultOpenUrl, async (event, rawUrl: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof rawUrl !== 'string') throw new Error('URL must be text.');
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new Error('Invalid external URL.');
    }
    if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) {
      throw new Error('Unsupported external URL protocol.');
    }
    await shell.openExternal(url.href);
  });
  ipcMain.handle(IPC_CHANNELS.vaultImport, async (event, notebookPath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof notebookPath !== 'string') throw new Error('Notebook path must be text.');
    const access = captureVaultAccess(event, isTrustedSender);
    const vault = access.vault;
    const notebook = notebookPath ? await vault.resolveEntry(notebookPath) : (await vault.getVault()).path;
    if (!(await lstat(notebook)).isDirectory()) throw new Error('Choose a notebook folder for the import.');
    access.assertCurrent();
    const result = await dialog.showOpenDialog({
      title: 'Import into this library',
      properties: ['openFile'],
      filters: [
        {
          name: 'Supported notes, documents, images, and assets',
          extensions: IMPORT_EXTENSIONS.filter((extension) => extension !== 'json'),
        },
        { name: 'Mind maps (.mindmap.json only)', extensions: ['json'] },
        // A .gdoc file is a link pointer, not an importable document:
        // picking it reaches the guidance error, which explains how to
        // export the document from Google Docs instead.
        { name: 'Google Docs link (.gdoc)', extensions: ['gdoc'] },
        // The same guidance pattern for formats the app cannot read:
        // picking one reaches the export guidance instead of a
        // generic failure.
        { name: 'Apple Numbers (.numbers)', extensions: ['numbers'] },
        { name: 'Apple Keynote (.key)', extensions: ['key'] },
        { name: 'Old PowerPoint (.ppt)', extensions: ['ppt'] },
        { name: 'Google Sheets link (.gsheet)', extensions: ['gsheet'] },
        { name: 'Google Slides link (.gslides)', extensions: ['gslides'] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const source = result.filePaths[0];
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      let bytes: Buffer;
      try {
        bytes = await readImportSource(source, access.assertCurrent);
      } catch (failure) {
        // A Google link-pointer file (.gdoc/.gsheet/.gslides) holds a URL,
        // not a document: offer it back as a standalone link instead of
        // only showing the download-and-import guidance. Other formats
        // keep throwing their guidance.
        const extension = path.extname(source).toLowerCase();
        if (!POINTER_EXTENSIONS.has(extension)) throw failure;
        const pointer = await readPointerFile(source).catch(() => null);
        if (pointer && 'url' in pointer) {
          access.assertCurrent();
          return {
            pointer: {
              url: pointer.url,
              extension: extension as '.gdoc' | '.gsheet' | '.gslides',
              guidance: failure instanceof Error ? failure.message : '',
            },
          };
        }
        // The pointer read failed: still offer "Add as link" with the URL
        // left for the user to paste, instead of only showing the export
        // guidance. The reason (and the underlying error code, when the
        // filesystem call threw one) travels with the outcome so the
        // failure stays diagnosable.
        const reason =
          pointer && 'reason' in pointer ? pointer.reason : 'The link could not be read from this file.';
        const code = pointer && 'code' in pointer ? pointer.code : undefined;
        if (code) console.error(`Could not read ${extension} pointer file ${source}: ${code}`);
        access.assertCurrent();
        return {
          pointerFailed: {
            extension: extension as '.gdoc' | '.gsheet' | '.gslides',
            guidance: failure instanceof Error ? failure.message : '',
            reason,
            ...(code ? { code } : {}),
          },
        };
      }
      access.assertCurrent();
      const currentNotebook = notebookPath ? await vault.resolveEntry(notebookPath) : (await vault.getVault()).path;
      if (!(await lstat(currentNotebook)).isDirectory())
        throw new Error('The destination notebook is no longer available.');
      // RTF imports as an HTML note and legacy .doc as a text note, so the
      // destination takes the converted extension rather than the source's.
      const converted = convertImportedBytes(source, bytes);
      const sourceBase = path.basename(source);
      const destinationName =
        libraryItemDisplayName(sourceBase) + converted.extension;
      // Nothing is written yet: the renderer asks copy or Alius first
      // (always ask, no remembered default), then finishes the import
      // with vault:import-complete.
      return {
        source,
        sourceInLibrary: false,
        notebookPath,
        destinationName,
        sourceName: sourceBase,
        libraryEncrypted: vault.libraryEncryptionManifest() !== null,
      } satisfies ImportPending;
    });
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultImportComplete,
    async (event, pending: unknown, choice: unknown, importAs: unknown, fileName: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (!pending || typeof pending !== 'object') throw new Error('Invalid import request.');
      const { source, sourceInLibrary, notebookPath, destinationName } = pending as {
        source?: unknown;
        sourceInLibrary?: unknown;
        notebookPath?: unknown;
        destinationName?: unknown;
      };
      // The typed file name is optional: absent or empty keeps the
      // name the import would have taken unchanged, exactly as
      // imports behaved before the name was editable. A name that is
      // present must be storable — the dialog announces that problem
      // first, so reaching here with one means it slipped past.
      const typedName = typeof fileName === 'string' && fileName.trim() ? fileName : undefined;
      if (
        typeof source !== 'string' ||
        !source ||
        typeof sourceInLibrary !== 'boolean' ||
        typeof notebookPath !== 'string' ||
        typeof destinationName !== 'string' ||
        !destinationName ||
        (choice !== 'copy' && choice !== 'alius') ||
        (fileName !== undefined && typeof fileName !== 'string') ||
        (typedName !== undefined && !isUsableImportFileName(typedName))
      )
        throw new Error('Invalid import request.');
      const access = captureVaultAccess(event, isTrustedSender);
      const vault = access.vault;
      return serializeVaultOperation(async () => {
        access.assertCurrent();
        // Resolve the picked file again: it may have moved or changed
        // since the prompt, and both paths re-validate it before writing.
        const absolute = sourceInLibrary ? await vault.resolveEntry(source) : path.resolve(source);
        if (choice === 'alius') {
          if (!typedName) {
            return vault.createAlius({ source: absolute, notebookPath }, access.assertCurrent);
          }
          // The record takes the typed name with the chosen type's
          // extension, the same name a copy would have taken — the
          // name shown in the dialog — instead of the original's.
          const type = resolveImportAs(absolute, importAs);
          const option = importAsOptions(absolute).find((item) => item.type === type);
          const destination = typedImportDestination(
            typedName,
            option?.extension ?? path.extname(absolute).toLowerCase(),
            libraryItemDisplayName(path.basename(absolute)),
          );
          return vault.createAlius(
            { source: absolute, notebookPath, name: destination },
            access.assertCurrent,
          );
        }
        const bytes = await readImportSource(absolute, access.assertCurrent);
        access.assertCurrent();
        const converted = convertImportedBytes(absolute, bytes, resolveImportAs(absolute, importAs));
        const absoluteBase = path.basename(absolute);
        // The pending name carries the default conversion's extension;
        // the chosen type's extension wins instead, so only the stem
        // has to match — a different stem means the file changed. The
        // typed name travels separately from the pending name, so
        // renaming the import never trips this guard: it still checks
        // the file that was picked, not the name it will take.
        const expectedName =
          libraryItemDisplayName(absoluteBase) + converted.extension;
        const expectedStem = expectedName.replace(/\.[^.]*$/, '');
        if (expectedStem !== destinationName.replace(/\.[^.]*$/, ''))
          throw new Error('The selected file changed. Select it again.');
        const destination = typedName
          ? typedImportDestination(
              typedName,
              converted.extension,
              libraryItemDisplayName(absoluteBase),
            )
          : expectedName;
        return copyImportedDocument(
          vault,
          path.posix.join(notebookPath, destination),
          converted.bytes,
          false,
          access.assertCurrent,
        );
      });
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultLocateAlius, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Alius path must be text.');
    const access = captureVaultAccess(event, isTrustedSender);
    const vault = access.vault;
    const record = await vault.resolveAlius(relativePath);
    if (!record) throw new Error('Choose an Alius to retarget.');
    const result = await dialog.showOpenDialog({
      title: 'Locate the original file',
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const target = result.filePaths[0];
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      return vault.saveAlius({ path: relativePath, target }, access.assertCurrent);
    });
  });
  const importSelectedEntry = async (event: IpcMainInvokeEvent, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Document path must be text.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const source = await access.vault.resolveEntry(relativePath);
      // Validate the file; the bytes are discarded — nothing is written
      // until the renderer asks copy or Alius (always ask, no remembered
      // default), then finishes with vault:import-complete.
      const bytes = await readImportSource(source, access.assertCurrent);
      access.assertCurrent();
      const converted = convertImportedBytes(source, bytes);
      const fileName = path.posix.basename(relativePath);
      const destinationName =
        libraryItemDisplayName(fileName) + converted.extension;
      const notebookPath = path.posix.dirname(relativePath) === '.' ? '' : path.posix.dirname(relativePath);
      return {
        source: relativePath,
        sourceInLibrary: true,
        notebookPath,
        destinationName,
        sourceName: fileName,
        libraryEncrypted: access.vault.libraryEncryptionManifest() !== null,
      } satisfies ImportPending;
    });
  };
  // Import-as-note keeps the previous behavior exactly (native consent,
  // managed copy): it has no renderer prompt to answer copy or Alius.
  const importSelectedEntryCopy = async (event: IpcMainInvokeEvent, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Document path must be text.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const source = await access.vault.resolveEntry(relativePath);
      const bytes = await readImportSource(source, access.assertCurrent);
      access.assertCurrent();
      const consent = await dialog.showMessageBox({
        type: 'question',
        title: 'Import selected document',
        message: `Import a managed copy of “${relativePath}”?`,
        detail:
          'The original will be kept unchanged. A separate copy with an imported suffix will be created in the same notebook, retaining its format and existing reader limits.',
        buttons: ['Cancel', 'Import copy'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      access.assertCurrent();
      if (consent.response !== 1) return null;
      const converted = convertImportedBytes(source, bytes);
      const destination = path.posix.join(
        path.posix.dirname(relativePath),
        libraryItemDisplayName(relativePath) + converted.extension,
      );
      return copyImportedDocument(access.vault, destination, converted.bytes, true, access.assertCurrent);
    });
  };
  ipcMain.handle(IPC_CHANNELS.vaultImportEntry, importSelectedEntry);
  ipcMain.handle(IPC_CHANNELS.vaultImportAsNote, async (event, relativePath: unknown) => {
    const result = await importSelectedEntryCopy(event, relativePath);
    if (!result) throw new Error('Import cancelled. The original document was not changed.');
    return result;
  });
  ipcMain.handle(IPC_CHANNELS.vaultAdoptEncrypted, async (event, relativePath: unknown, password: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string' || (password !== undefined && typeof password !== 'string'))
      throw new Error('Invalid encrypted-note recovery request.');
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      if (!/\.(?:md|html)$/i.test(relativePath)) throw new Error('Legacy recovery requires a Markdown or HTML note.');
      const absolute = await access.vault.resolveEntry(relativePath);
      const ciphertext = await readBoundedMetadata(absolute, 40 * 1024 * 1024);
      let envelope: unknown;
      try {
        envelope = JSON.parse(ciphertext);
      } catch {
        throw new Error('Only valid app-encrypted notes can use legacy recovery.');
      }
      if (!isEncryptedRecord(envelope) && !isPasswordEncryptedNote(envelope))
        throw new Error(
          'Only valid app-encrypted notes can use legacy recovery. Plaintext originals must be explicitly imported.',
        );
      access.assertCurrent();
      const consent = await dialog.showMessageBox({
        type: 'question',
        title: 'Recover legacy encrypted note',
        message: `Open “${relativePath}” as a managed encrypted note?`,
        detail:
          'The existing library key or note password must authenticate this app-encrypted note. Its ciphertext and encryption rules will remain unchanged; only an explicit imported-origin record is added.',
        buttons: ['Cancel', 'Authenticate and recover'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      access.assertCurrent();
      if (consent.response !== 1) return null;
      let derivedKey: Buffer | undefined;
      try {
        if (isPasswordEncryptedNote(envelope)) {
          const cached = noteKeys.get(envelope.id);
          if (cached) decryptPasswordEncryptedNote(cached, envelope);
          else {
            if (password === undefined) throw new Error('Enter this note’s password to recover it.');
            const unlocked = await unlockPasswordEncryptedNote(password, envelope);
            derivedKey = unlocked.key;
          }
        } else {
          if (!masterKey) throw new Error('Unlock the original library before recovering this library-encrypted note.');
          readVaultEncryptedNote(envelope);
        }
        access.assertCurrent();
        const view = await access.vault.adoptEncryptedNote(relativePath, ciphertext, access.assertCurrent);
        access.assertCurrent();
        if (derivedKey && isPasswordEncryptedNote(envelope)) {
          noteKeys.get(envelope.id)?.fill(0);
          noteKeys.set(envelope.id, derivedKey);
          derivedKey = undefined;
        }
        return view;
      } finally {
        derivedKey?.fill(0);
      }
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultDelete, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Path must be text.');
    const vault = requireService();
    const access = captureVaultAccess(event, isTrustedSender);
    const target = await vault.resolveEntry(relativePath);
    if (target === vaultPathOf(await vault.getVault())) throw new Error('The library itself cannot be deleted here.');
    await vault.assertNotProtected(relativePath);
    const answer = await dialog.showMessageBox({
      type: 'warning',
      title: 'Delete item',
      message: `Move “${path.basename(target)}” to the Recycle Bin?`,
      buttons: ['Delete', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (answer.response !== 0) return vault.getVault();
    assetDraftGeneration += 1;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const drafts = protectedMetadata?.enabled() ? draftStore(access.assertCurrent) : null;
      if (drafts) await drafts.read(relativePath);
      access.assertCurrent();
      assetDraftGeneration += 1;
      await shell.trashItem(target);
      try {
        access.assertCurrent();
        await drafts?.deletePaths(relativePath);
        const links = await vault.getTaskLinks();
        const kept = dropLinksToDeletedPath(dropLinksForDeletedPath(links, relativePath), relativePath);
        if (kept.length !== links.length) await vault.saveTaskLinks(kept);
        await vault.pruneProvenance(access.assertCurrent);
        await vault.pruneProtection(access.assertCurrent);
        await vault.refreshSearchIndex();
        return vault.getVault();
      } catch {
        throw new Error(
          'Item deleted, but recovery cleanup or index refresh failed. Reopen the library; do not repeat deletion.',
        );
      }
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultDeletePermanent, async (event, relativePath: unknown, hasUnsavedChanges: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Path must be text.');
    const vault = requireService();
    const access = captureVaultAccess(event, isTrustedSender);
    const target = await vault.resolveEntry(relativePath);
    if (target === vaultPathOf(await vault.getVault())) throw new Error('The library itself cannot be deleted here.');
    await vault.assertNotProtected(relativePath);
    const answer = await dialog.showMessageBox({
      type: 'warning',
      title: 'Delete item permanently',
      message: `Permanently delete “${path.basename(target)}”? This cannot be undone and does not go to the Recycle Bin.${
        hasUnsavedChanges === true ? ' It contains unsaved note changes, which will be lost.' : ''
      }`,
      buttons: ['Delete permanently', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (answer.response !== 0) return vault.getVault();
    assetDraftGeneration += 1;
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const drafts = protectedMetadata?.enabled() ? draftStore(access.assertCurrent) : null;
      if (drafts) await drafts.read(relativePath);
      access.assertCurrent();
      assetDraftGeneration += 1;
      await rm(target, { recursive: true, force: true });
      try {
        access.assertCurrent();
        await drafts?.deletePaths(relativePath);
        const links = await vault.getTaskLinks();
        const kept = dropLinksToDeletedPath(dropLinksForDeletedPath(links, relativePath), relativePath);
        if (kept.length !== links.length) await vault.saveTaskLinks(kept);
        await vault.pruneProvenance(access.assertCurrent);
        await vault.pruneProtection(access.assertCurrent);
        await vault.refreshSearchIndex();
        return vault.getVault();
      } catch {
        throw new Error(
          'Item deleted, but recovery cleanup or index refresh failed. Reopen the library; do not repeat deletion.',
        );
      }
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultDeleteLibrary, async (event, requested: unknown, permanent: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof requested !== 'string' || !requested) throw new Error('Library path must be text.');
    // Only a library the app knows about can be deleted: a recent library,
    // or the currently open one. Anything else is refused, so IPC data can
    // never point the trash at an arbitrary folder. Paths are compared
    // after resolving separators and, on Windows, case, because the same
    // folder can arrive spelled differently from the picker and recents.
    const samePath = (left: string, right: string) => {
      const normalize = (value: string) => {
        const resolved = path.resolve(value);
        return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      };
      return normalize(left) === normalize(right);
    };
    const recents = await listRecentVaults();
    const openPath = service ? vaultPathOf(await service.getVault()) : null;
    const known = recents.some((entry) => samePath(entry.path, requested)) || (openPath !== null && samePath(openPath, requested));
    if (!known) throw new Error('Only a recently opened library can be deleted.');
    const stat = await lstat(requested).catch(() => null);
    if (!stat?.isDirectory() || stat.isSymbolicLink()) {
      throw new Error('Library path is not a folder.');
    }
    // The trashed folder drops out of the picker on the next read, because
    // listRecentVaults only keeps folders that still exist.
    if (permanent === true) await rm(requested, { recursive: true, force: false });
    else await shell.trashItem(requested);
    return { deleted: true };
  });
  ipcMain.handle(IPC_CHANNELS.vaultGetTasks, async (event) => {
    assertTrusted(event, isTrustedSender);
    return requireService().getTasks();
  });
  ipcMain.handle(IPC_CHANNELS.vaultCreateTask, async (event, input: unknown) => {
    assertTrusted(event, isTrustedSender);
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const tasks = await access.vault.createTask(input, access.assertCurrent);
      await reminderService?.refresh();
      access.assertCurrent();
      return tasks;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultCreateLink, async (event, input: unknown) => {
    assertTrusted(event, isTrustedSender);
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const created = await access.vault.createLink(input, access.assertCurrent);
      access.assertCurrent();
      return created;
    });
  });
  ipcMain.handle(IPC_CHANNELS.vaultSaveLink, async (event, input: unknown) => {
    assertTrusted(event, isTrustedSender);
    const access = captureVaultAccess(event, isTrustedSender);
    return serializeVaultOperation(async () => {
      access.assertCurrent();
      const saved = await access.vault.saveLink(input, access.assertCurrent);
      access.assertCurrent();
      return saved;
    });
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultToggleTask,
    async (event, relativePath: unknown, location: unknown, complete: unknown, revision: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (
        typeof relativePath !== 'string' ||
        (typeof location !== 'number' && typeof location !== 'string') ||
        typeof complete !== 'boolean' ||
        (revision !== undefined && typeof revision !== 'string')
      ) {
        throw new Error('Invalid task update request.');
      }
      return requireService().toggleTask(relativePath, location, complete, revision);
    },
  );
  ipcMain.handle(
    IPC_CHANNELS.vaultTaskDueDate,
    async (event, relativePath: unknown, taskId: unknown, dueDate: unknown, revision: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (
        typeof relativePath !== 'string' ||
        typeof taskId !== 'string' ||
        typeof dueDate !== 'string' ||
        typeof revision !== 'string'
      ) {
        throw new Error('Invalid HTML task due-date request.');
      }
      return requireService().setHtmlTaskDueDate(relativePath, taskId, dueDate, revision);
    },
  );
  ipcMain.handle(
    IPC_CHANNELS.vaultTaskSchedule,
    async (event, relativePath: unknown, taskId: unknown, schedule: unknown, revision: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (
        typeof relativePath !== 'string' ||
        typeof taskId !== 'string' ||
        typeof revision !== 'string' ||
        typeof schedule !== 'object' ||
        schedule === null ||
        typeof (schedule as { dueDate?: unknown }).dueDate !== 'string' ||
        typeof (schedule as { dueTime?: unknown }).dueTime !== 'string' ||
        typeof (schedule as { remindAt?: unknown }).remindAt !== 'string'
      ) {
        throw new Error('Invalid HTML task schedule request.');
      }
      return requireService().setHtmlTaskSchedule(
        relativePath,
        taskId,
        schedule as { dueDate: string; dueTime: string; remindAt: string },
        revision,
      );
    },
  );
  ipcMain.handle(
    IPC_CHANNELS.vaultTaskPriority,
    async (event, relativePath: unknown, taskId: unknown, priority: unknown, revision: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (
        typeof relativePath !== 'string' ||
        typeof taskId !== 'string' ||
        typeof priority !== 'string' ||
        typeof revision !== 'string'
      ) {
        throw new Error('Invalid HTML task priority request.');
      }
      return requireService().setHtmlTaskPriority(relativePath, taskId, priority, revision);
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultGetLinkIndex, async (event) => {
    assertTrusted(event, isTrustedSender);
    return requireService().getLinkIndex();
  });
  ipcMain.handle(IPC_CHANNELS.vaultGetBookmarks, async (event) => {
    assertTrusted(event, isTrustedSender);
    return requireService().getBookmarks();
  });
  ipcMain.handle(IPC_CHANNELS.vaultLookupThesaurus, async (event, word: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof word !== 'string') throw new Error('Word must be text.');
    return lookupThesaurus(word);
  });
  ipcMain.handle(IPC_CHANNELS.vaultFetchDictionaryDefinitions, async (event, word: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof word !== 'string') throw new Error('Word must be text.');
    return fetchDictionaryDefinitions(word);
  });
  ipcMain.handle(IPC_CHANNELS.vaultGetBibliography, async (event, notebookPath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof notebookPath !== 'string' || !notebookPath) throw new Error('Notebook path must be text.');
    return requireService().getBibliography(notebookPath);
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultSaveBibliography,
    async (event, notebookPath: unknown, entries: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof notebookPath !== 'string' || !notebookPath) throw new Error('Notebook path must be text.');
      if (!Array.isArray(entries)) throw new Error('Bibliography entries must be a list.');
      return requireService().saveBibliography(notebookPath, entries);
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultGetTaskLinks, async (event) => {
    assertTrusted(event, isTrustedSender);
    return requireService().getTaskLinks();
  });
  ipcMain.handle(IPC_CHANNELS.vaultSaveTaskLinks, async (event, links: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (!Array.isArray(links)) throw new Error('Task links must be a list.');
    return requireService().saveTaskLinks(links);
  });
  ipcMain.handle(IPC_CHANNELS.vaultGetDismissedTaskAutoLinks, async (event) => {
    assertTrusted(event, isTrustedSender);
    return requireService().getDismissedTaskAutoLinks();
  });
  ipcMain.handle(IPC_CHANNELS.vaultSaveDismissedTaskAutoLinks, async (event, ids: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (!Array.isArray(ids)) throw new Error('Dismissed task auto-links must be a list.');
    return requireService().saveDismissedTaskAutoLinks(ids);
  });
  ipcMain.handle(IPC_CHANNELS.vaultFetchCitationMetadata, async (event, identifier: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof identifier !== 'string') throw new Error('Identifier must be text.');
    return fetchCitationMetadata(identifier);
  });
  ipcMain.handle(IPC_CHANNELS.vaultGetCalendar, async (event) => {
    assertTrusted(event, isTrustedSender);
    return requireService().getCalendar();
  });
  ipcMain.handle(IPC_CHANNELS.vaultSaveCalendar, async (event, appointments: unknown, options: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (!Array.isArray(appointments)) throw new Error('Appointments must be a list.');
    if (
      options !== undefined &&
      (typeof options !== 'object' ||
        options === null ||
        Array.isArray(options) ||
        ((options as { source?: unknown }).source !== undefined &&
          (options as { source?: unknown }).source !== 'local' &&
          (options as { source?: unknown }).source !== 'sync'))
    ) {
      throw new Error('Calendar save options are invalid.');
    }
    return requireService().saveCalendar(
      appointments,
      options as { source?: 'local' | 'sync' } | undefined,
    );
  });
  ipcMain.handle(IPC_CHANNELS.vaultGetSyncState, async (event) => {
    assertTrusted(event, isTrustedSender);
    return requireService().getSyncState();
  });
  ipcMain.handle(IPC_CHANNELS.vaultSaveSyncState, async (event, state: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof state !== 'object' || state === null || Array.isArray(state)) {
      throw new Error('Sync state must be an object.');
    }
    return requireService().saveSyncState(state as SyncStateFile);
  });
  ipcMain.handle(IPC_CHANNELS.vaultToggleBookmark, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Bookmark path must be text.');
    return requireService().toggleBookmark(relativePath);
  });
  ipcMain.handle(IPC_CHANNELS.vaultAddBookmark, async (event, relativePath: unknown, anchor: unknown, name: unknown, context: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Bookmark path must be text.');
    if (name !== undefined && typeof name !== 'string') throw new Error('Bookmark name must be text.');
    if (context !== undefined && typeof context !== 'string') throw new Error('Bookmark context must be text.');
    return requireService().addBookmark(relativePath, sanitizeBookmarkAnchor(anchor), name, context);
  });
  ipcMain.handle(IPC_CHANNELS.vaultRemoveBookmark, async (event, id: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof id !== 'string') throw new Error('Bookmark id must be text.');
    return requireService().removeBookmark(id);
  });
  ipcMain.handle(IPC_CHANNELS.vaultGetFavorites, async (event) => {
    assertTrusted(event, isTrustedSender);
    return requireService().getFavorites();
  });
  ipcMain.handle(IPC_CHANNELS.vaultToggleFavorite, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Favorite path must be text.');
    return requireService().toggleFavorite(relativePath);
  });
  ipcMain.handle(
    IPC_CHANNELS.vaultAddFavorite,
    async (event, relativePath: unknown, name: unknown, note: unknown, assetType: unknown) => {
      assertTrusted(event, isTrustedSender);
      if (typeof relativePath !== 'string') throw new Error('Favorite path must be text.');
      if (name !== undefined && typeof name !== 'string') throw new Error('Favorite name must be text.');
      if (note !== undefined && typeof note !== 'string') throw new Error('Favorite note must be text.');
      if (assetType !== undefined && typeof assetType !== 'string')
        throw new Error('Favorite asset type must be text.');
      return requireService().addFavorite(relativePath, name, note, assetType);
    },
  );
  ipcMain.handle(IPC_CHANNELS.vaultRemoveFavorite, async (event, id: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof id !== 'string') throw new Error('Favorite id must be text.');
    return requireService().removeFavorite(id);
  });
  ipcMain.handle(IPC_CHANNELS.vaultUpdateFavorite, async (event, id: unknown, patch: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof id !== 'string') throw new Error('Favorite id must be text.');
    if (typeof patch !== 'object' || patch === null || Array.isArray(patch))
      throw new Error('Favorite update must be an object.');
    return requireService().updateFavorite(id, patch as { name?: string; note?: string; shortcut?: string });
  });
  ipcMain.handle(IPC_CHANNELS.vaultSaveFavorites, async (event, favorites: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (!Array.isArray(favorites)) throw new Error('Favorites must be a list.');
    return requireService().saveFavorites(favorites);
  });
  ipcMain.handle(IPC_CHANNELS.vaultGetReadingPosition, async (event, relativePath: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Reading position path must be text.');
    return requireService().getReadingPosition(relativePath);
  });
  ipcMain.handle(IPC_CHANNELS.vaultSetReadingPosition, async (event, relativePath: unknown, position: unknown) => {
    assertTrusted(event, isTrustedSender);
    if (typeof relativePath !== 'string') throw new Error('Reading position path must be text.');
    if (typeof position !== 'object' || position === null) throw new Error('The reading position is invalid.');
    const candidate = position as ReadingPositionInput;
    return requireService().setReadingPosition(relativePath, candidate);
  });
  return { runReminderWake, getReminderWakeFocus };
}

function vaultPathOf(vault: { path: string }) {
  return vault.path;
}
