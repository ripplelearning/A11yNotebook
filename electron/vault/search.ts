import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { VaultSearchQuery, VaultSearchResult } from '../../src/shared/search';
import { type DocxStructure } from '../../src/shared/docx';
import { FILE_METADATA_FILENAME, normalizeFileMetadata, type FileMetadataRecord } from '../../src/shared/file-metadata';
import { formatReminderDateTime } from '../../src/shared/reminders';
import { extractHashtags } from '../../src/shared/tags';
import { normalizeTaskDateTime, TASK_DATE_PATTERN, TASK_DATE_TIME_PATTERN } from '../../src/shared/task-line';
import { extractDocText } from './doc';
import { extractEpubPages, extractPdfPages } from './document-preview';
import { docxSearchText, parseDocxStructure } from './docx-parser';
import { convertRtfToHtml } from './rtf';
import { cognitiveAssetInfoForPath, libraryItemDisplayName } from '../../src/shared/assets';

// Version 7: .txt and .htm tags are extracted, a note's hashtags come
// from its body only, and cognitive-tool titles lose the whole
// compound extension ("Plan", not "Plan.grid"), so cached documents
// from earlier versions must be rebuilt, not reused.
const VERSION = 7;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_INDEXED_DOCUMENT_BYTES = 40 * 1024 * 1024;
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_FILE_METADATA_BYTES = 1024 * 1024;
const TEXT_EXTENSIONS = new Set(['.md', '.txt', '.csv', '.html', '.htm', '.url']);

interface IndexedDocument {
  path: string;
  title: string;
  kind: 'note' | 'attachment' | 'docx';
  notebook: string;
  tags: string[];
  text: string;
  size: number;
  mtime: number;
  ctime: number;
  ino: number;
}

export function isVisibleVaultPath(relativePath: string) {
  return (
    !path.isAbsolute(relativePath) &&
    !path.win32.isAbsolute(relativePath) &&
    !relativePath.includes('\\') &&
    relativePath.split('/').every((segment) => segment !== '' && !segment.startsWith('.'))
  );
}

/**
 * Make a search-result snippet readable: a task line's stored markers are
 * shown as plain dates and times instead of their stored forms — a
 * remind: marker reads "MM/DD/YYYY, HH:MM AM/PM" — and due times,
 * priorities, and the stable task-id comment are dropped. Matching still
 * runs on the raw indexed text; only the displayed slice is formatted.
 * The marker patterns mirror the ones parseMarkdownTasks strips
 * (electron/vault/tasks.ts).
 */
function formatSnippet(snippet: string): string {
  return snippet
    .replace(new RegExp(`(?:\\bremind:|⏰\\s*)(${TASK_DATE_TIME_PATTERN})`, 'gi'), (_, value: string) =>
      formatReminderDateTime(normalizeTaskDateTime(value) ?? value),
    )
    .replace(
      /(?:📅\s*|due:)(\d{4})-(\d{2})-(\d{2})/gi,
      (_, year: string, month: string, day: string) => `${month}/${day}/${year}`,
    )
    .replace(
      /(?:📅\s*|due:)(\d{1,2})\/(\d{1,2})\/(\d{4})/gi,
      (_, month: string, day: string, year: string) => `${month}/${day}/${year}`,
    )
    .replace(/due-time:\d{2}:\d{2}/gi, '')
    .replace(/priority:[A-Za-z0-9][A-Za-z0-9_-]{0,29}/gi, '')
    .replace(/\s*<!--\s*a11y-task-id:[\w-]{8,80}\s*-->/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The stored task markers formatSnippet understands, as spans. A snippet
 * window must never start or end inside one: a cut marker survives
 * formatting as raw text (a slice starting mid-marker reads "…22:03 …"),
 * so the window is widened to the marker's start or cut back before it.
 * The patterns mirror formatSnippet and the ones parseMarkdownTasks
 * strips (electron/vault/tasks.ts).
 */
const MARKER_SPAN = new RegExp(
  String.raw`(?:\bremind:|⏰\s*)` +
    TASK_DATE_TIME_PATTERN +
    String.raw`|(?:📅\s*|due:)` +
    TASK_DATE_PATTERN +
    String.raw`|due-time:\d{2}:\d{2}|priority:[A-Za-z0-9][A-Za-z0-9_-]{0,29}|\s*<!--\s*a11y-task-id:[\w-]{8,80}\s*-->`,
  'gi',
);

function snippetWindow(text: string, start: number, end: number): [number, number] {
  let adjustedStart = start;
  let adjustedEnd = end;
  for (const marker of text.matchAll(MARKER_SPAN)) {
    const markerStart = marker.index ?? 0;
    const markerEnd = markerStart + marker[0].length;
    if (markerStart >= adjustedEnd) break;
    if (markerStart < adjustedStart && markerEnd > adjustedStart) adjustedStart = markerStart;
    if (markerStart < adjustedEnd && markerEnd > adjustedEnd && markerStart > adjustedStart) {
      adjustedEnd = markerStart;
    }
  }
  return [adjustedStart, adjustedEnd];
}

/** Check every ancestor, including the private metadata folder, before accessing it. */
export async function checkedVaultPath(root: string, relativePath: string, allowMissing = false) {
  const rootStat = await lstat(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory())
    throw new Error('Library root must remain a regular folder.');
  if (
    !relativePath ||
    path.isAbsolute(relativePath) ||
    path.win32.isAbsolute(relativePath) ||
    relativePath.split(/[\\/]/).some((part) => part === '' || part === '.' || part === '..')
  ) {
    throw new Error('The requested path is not valid inside this library.');
  }
  const target = path.resolve(root, relativePath);
  if (!target.startsWith(`${root}${path.sep}`)) throw new Error('Path is outside the library.');
  let current = root;
  const segments = path.relative(root, target).split(path.sep);
  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index]);
    try {
      const stat = await lstat(current);
      if (stat.isSymbolicLink()) throw new Error('Symbolic links are not supported in library paths.');
      if (index < segments.length - 1 && !stat.isDirectory()) throw new Error('A parent path is not a folder.');
    } catch (error) {
      if (allowMissing && (error as NodeJS.ErrnoException).code === 'ENOENT') break;
      throw error;
    }
  }
  return target;
}

export async function ensureMetadataDirectory(root: string) {
  const directory = await checkedVaultPath(root, '.a11ynotebook', true);
  await mkdir(directory, { recursive: true });
  await checkedVaultPath(root, '.a11ynotebook');
  if (!(await lstat(directory)).isDirectory()) throw new Error('Library metadata must be a folder.');
  return directory;
}

async function readSafeText(root: string, relativePath: string, maximum: number) {
  const target = await checkedVaultPath(root, relativePath);
  const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maximum) return null;
    const content = await file.readFile('utf8');
    if (Buffer.byteLength(content) > maximum || content.includes('\0')) return null;
    return { content, stat };
  } finally {
    await file.close();
  }
}

async function readSafeBuffer(root: string, relativePath: string, maximum: number) {
  const target = await checkedVaultPath(root, relativePath);
  const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maximum) return null;
    const content = await file.readFile();
    if (content.length > maximum) return null;
    return { content, stat };
  } finally {
    await file.close();
  }
}

function extractDocumentText(content: Buffer, extension: string) {
  try {
    if (extension === '.docx') {
      const structure: DocxStructure = parseDocxStructure(content);
      return { text: docxSearchText(structure, MAX_FILE_BYTES), title: structure.title };
    }
    if (extension === '.rtf') {
      const html = convertRtfToHtml(content.toString('latin1'));
      return { text: extractText(html, '.html').slice(0, MAX_FILE_BYTES), title: undefined };
    }
    if (extension === '.doc') {
      return { text: extractDocText(content).slice(0, MAX_FILE_BYTES), title: undefined };
    }
    const pages = extension === '.pdf' ? extractPdfPages(content) : extractEpubPages(content);
    return { text: pages.join('\n\n').slice(0, MAX_FILE_BYTES), title: undefined };
  } catch {
    return { text: '', title: undefined };
  }
}

function extractText(content: string, extension: string) {
  if (extension === '.html' || extension === '.htm') {
    return content
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&(?:amp|lt|gt|quot|apos|nbsp);/gi, (entity) => {
        const entities: Record<string, string> = {
          '&amp;': '&',
          '&lt;': '<',
          '&gt;': '>',
          '&quot;': '"',
          '&apos;': "'",
          '&nbsp;': ' ',
        };
        return entities[entity.toLowerCase()];
      })
      .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, value: string) => {
        const point = value.startsWith('x') || value.startsWith('X') ? parseInt(value.slice(1), 16) : Number(value);
        return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ' ';
      })
      .replace(/\s+/g, ' ')
      .trim();
  }
  return content.replace(/\s+/g, ' ').trim();
}

function extractTags(content: string) {
  // Hashtags come from the body only: a #word inside the front-matter
  // block (a title, say) is not a tag, and the metadata dialog — which
  // lists the body's hashtags for removal — must see the same set.
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  const tags = new Set<string>(extractHashtags(body));
  const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  const tagLine = frontmatter?.match(/^tags:[ \t]*([^\r\n]*)/m)?.[1];
  const block = frontmatter?.match(/^tags:[ \t]*\r?\n((?:[ \t]+-[ \t]+[^\r\n]+\r?\n?)+)/m)?.[1];
  const candidates = tagLine?.trim()
    ? tagLine.replace(/^\[|\]$/g, '').split(',')
    : (block?.split(/\r?\n/).map((line) => line.replace(/^[ \t]+-[ \t]+/, '')) ?? []);
  if (candidates.length) {
    for (const tag of candidates) {
      const clean = tag
        .trim()
        .replace(/^['"]|['"]$/g, '')
        .replace(/^#/, '')
        .toLowerCase();
      if (clean) tags.add(clean);
    }
  }
  return [...tags].sort();
}

export function validateSearchQuery(value: unknown): VaultSearchQuery {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid search query.');
  const query = value as VaultSearchQuery;
  if (typeof query.text !== 'string' || query.text.length > 1000)
    throw new Error('Search text must be at most 1000 characters.');
  if (
    query.notebook !== undefined &&
    (typeof query.notebook !== 'string' ||
      query.notebook.length > 512 ||
      (query.notebook !== '' && !isVisibleVaultPath(query.notebook)))
  )
    throw new Error('Invalid notebook filter.');
  if (query.kind !== undefined && !['note', 'attachment', 'docx'].includes(query.kind))
    throw new Error('Invalid kind filter.');
  if (query.tag !== undefined && (typeof query.tag !== 'string' || !query.tag.trim() || query.tag.length > 100))
    throw new Error('Invalid tag filter.');
  for (const date of [query.modifiedAfter, query.modifiedBefore]) {
    if (
      date !== undefined &&
      (typeof date !== 'string' ||
        date.length > 40 ||
        !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(date) ||
        !Number.isFinite(Date.parse(date)))
    ) {
      throw new Error('Invalid modified date filter.');
    }
  }
  if (query.modifiedAfter && query.modifiedBefore && Date.parse(query.modifiedAfter) > Date.parse(query.modifiedBefore))
    throw new Error('Modified date range is reversed.');
  if (query.limit !== undefined && (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 200))
    throw new Error('Search limit must be between 1 and 200.');
  return { ...query };
}

function validCachedDocument(value: unknown): value is IndexedDocument {
  if (!value || typeof value !== 'object') return false;
  const doc = value as IndexedDocument;
  return (
    typeof doc.path === 'string' &&
    isVisibleVaultPath(doc.path) &&
    typeof doc.title === 'string' &&
    doc.title.length <= 1000 &&
    ['note', 'attachment', 'docx'].includes(doc.kind) &&
    typeof doc.notebook === 'string' &&
    typeof doc.text === 'string' &&
    doc.text.length <= MAX_FILE_BYTES &&
    Array.isArray(doc.tags) &&
    doc.tags.length <= 10000 &&
    doc.tags.every((tag) => typeof tag === 'string' && tag.length <= MAX_FILE_BYTES) &&
    [doc.size, doc.mtime, doc.ctime, doc.ino].every((number) => typeof number === 'number' && Number.isFinite(number))
  );
}

/**
 * Bridge to encrypted metadata protection for the persisted search
 * cache. When protected, the cache lives only in the protected store:
 * the plaintext file is never read or written. Persistence is a cache,
 * so protected writes are best-effort — while the library is locked
 * (or the index exceeds the protected size cap) the write is skipped
 * and search keeps working from the in-memory rebuild; integrity
 * failures surface on the protected read paths, which fail closed.
 */
export interface SearchIndexProtectionAdapter {
  isProtected(): boolean;
  read(): Promise<unknown>;
  write(value: unknown): Promise<void>;
  /**
   * Whole-library encryption hook: given a file's raw bytes, return
   * the decrypted bytes when the file is an encryption container,
   * or null when it is not (or cannot be decrypted right now, e.g.
   * while locked — the file is then indexed as empty rather than
   * leaking container bytes into the index).
   */
  decryptBytes?(relativePath: string, bytes: Buffer): Buffer | null;
  /**
   * The file-metadata sidecar under encrypted protection. When that
   * store has been migrated, the dialog reads and writes the records
   * through the protected store, so the index must read them from
   * there too — the plaintext file no longer holds them, and reading
   * it (or finding it gone) resurrects every removed author tag in
   * the Tags list. While locked or not yet ready the read throws and
   * the rebuild proceeds with no sidecar records rather than falling
   * back to plaintext.
   */
  isFileMetadataProtected?(): boolean;
  readFileMetadata?(): Promise<unknown>;
}

export function createSearchIndex(root: string, protection?: SearchIndexProtectionAdapter) {
  let documents = new Map<string, IndexedDocument>();
  const postings = new Map<string, Set<string>>();
  const documentTerms = new Map<string, string[]>();
  let queue: Promise<void> = Promise.resolve();
  let disposed = false;
  /**
   * Sidecar records by library-relative path, re-read on every
   * rebuild. Indexed documents keep only the tags the file itself
   * carries; sidecar tags join at read time (tagsFor), so a sidecar
   * removal is visible at once instead of lingering in a cached
   * document whose file never changed.
   */
  let sidecarRecords = new Map<string, FileMetadataRecord>();

  /**
   * The tags one indexed document answers for: its own tags, minus
   * the file tags the user removed, plus its sidecar tags.
   */
  function tagsFor(doc: IndexedDocument): string[] {
    const sidecar = sidecarRecords.get(doc.path);
    const removed = new Set(sidecar?.removedTags ?? []);
    const own = doc.tags.filter((tag) => !removed.has(tag.toLocaleLowerCase()));
    const added = (sidecar?.tags ?? []).map((tag) => tag.toLocaleLowerCase());
    return [...new Set([...own, ...added])].sort();
  }

  function updatePostings(next: Map<string, IndexedDocument>) {
    for (const [relative, terms] of documentTerms) {
      if (next.get(relative) === documents.get(relative)) continue;
      for (const term of terms) {
        const paths = postings.get(term);
        paths?.delete(relative);
        if (!paths?.size) postings.delete(term);
      }
      documentTerms.delete(relative);
    }
    for (const [relative, doc] of next) {
      if (documentTerms.has(relative)) continue;
      const terms = [...new Set(`${doc.path} ${doc.title} ${doc.text}`.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [])];
      documentTerms.set(relative, terms);
      for (const term of terms) {
        let paths = postings.get(term);
        if (!paths) {
          paths = new Set<string>();
          postings.set(term, paths);
        }
        paths.add(relative);
      }
    }
  }

  function serialized(operation: () => Promise<void>) {
    const result = queue.then(async () => {
      if (!disposed) await operation();
    });
    queue = result.catch(() => undefined);
    return result;
  }

  async function persist(next: Map<string, IndexedDocument>) {
    if (protection?.isProtected()) {
      try {
        await protection.write({ version: VERSION, root, documents: [...next.values()] });
      } catch {
        // Locked, oversize, or the protected store is not ready yet:
        // skip persistence rather than fall back to plaintext.
      }
      return;
    }
    await ensureMetadataDirectory(root);
    const destination = await checkedVaultPath(root, '.a11ynotebook/search-index.json', true);
    const temporary = path.join(root, '.a11ynotebook', `search-index-${randomUUID()}.tmp`);
    try {
      const file = await open(temporary, 'wx', 0o600);
      try {
        await file.writeFile(JSON.stringify({ version: VERSION, root, documents: [...next.values()] }));
        await file.sync();
      } finally {
        await file.close();
      }
      await checkedVaultPath(root, '.a11ynotebook');
      await rename(temporary, destination);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  async function rebuild() {
    const next = new Map<string, IndexedDocument>();
    async function walk(relativeDirectory: string) {
      const directory = relativeDirectory ? await checkedVaultPath(root, relativeDirectory) : root;
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
        try {
          if (entry.isDirectory()) {
            await walk(relative);
          } else if (entry.isFile()) {
            const extension = path.extname(entry.name).toLowerCase();
            const target = await checkedVaultPath(root, relative);
            const stat = await lstat(target);
            if (!stat.isFile()) continue;
            const cached = documents.get(relative);
            if (
              cached &&
              cached.size === stat.size &&
              cached.mtime === stat.mtimeMs &&
              cached.ctime === stat.ctimeMs &&
              cached.ino === stat.ino
            ) {
              next.set(relative, cached);
              continue;
            }
            const isDocument =
              extension === '.pdf' ||
              extension === '.epub' ||
              extension === '.docx' ||
              extension === '.rtf' ||
              extension === '.doc';
            // With a decryption hook, read bytes first: the text
            // reader rejects NUL bytes, which every container has,
            // so it can never see past an encrypted file. The NUL
            // and size guards then apply to the PLAINTEXT.
            let textRead: Awaited<ReturnType<typeof readSafeText>> = null;
            if (TEXT_EXTENSIONS.has(extension) && stat.size <= MAX_FILE_BYTES) {
              if (protection?.decryptBytes) {
                const raw = await readSafeBuffer(root, relative, MAX_FILE_BYTES).catch(() => null);
                if (raw) {
                  const decrypted = protection.decryptBytes(relative, raw.content);
                  const content = (decrypted ?? raw.content).toString('utf8');
                  if (Buffer.byteLength(content) <= MAX_FILE_BYTES && !content.includes('\0'))
                    textRead = { content, stat: raw.stat };
                  else if (!decrypted && raw.content.subarray(0, 8).toString('ascii') === 'A11YLIB1')
                    textRead = { content: '', stat: raw.stat };
                }
              } else {
                textRead = await readSafeText(root, relative, MAX_FILE_BYTES);
              }
            }
            let documentRead =
              isDocument && stat.size <= MAX_INDEXED_DOCUMENT_BYTES
                ? await readSafeBuffer(root, relative, MAX_INDEXED_DOCUMENT_BYTES)
                : null;
            if (documentRead && protection?.decryptBytes) {
              const decrypted = protection.decryptBytes(relative, documentRead.content);
              if (decrypted) documentRead = { content: Buffer.from(decrypted), stat: documentRead.stat };
              else if (documentRead.content.subarray(0, 8).toString('ascii') === 'A11YLIB1') documentRead = null;
            }
            const content = textRead?.content ?? '';
            const documentText = documentRead
              ? extractDocumentText(documentRead.content, extension)
              : { text: '', title: undefined };
            const indexedStat = textRead?.stat ?? documentRead?.stat ?? stat;
            const asset = cognitiveAssetInfoForPath(relative);
            const title = asset
              ? asset.name
              : extension === '.md'
                ? content.match(/^#\s+(.+)$/m)?.[1]?.trim()
                : extension === '.html'
                  ? content.match(/<h1\b[^>]*>([^<]*)<\/h1>/i)?.[1]?.trim()
                  : undefined;
            next.set(relative, {
              path: relative,
              title: (documentText.title ?? title ?? libraryItemDisplayName(relative)).slice(0, 1000),
              kind:
                extension === '.docx'
                  ? 'docx'
                  : ['.md', '.html', '.htm', '.txt'].includes(extension)
                    ? 'note'
                    : 'attachment',
              notebook: path.posix.dirname(relative) === '.' ? '' : path.posix.dirname(relative),
              tags:
                extension === '.md' || extension === '.txt'
                  ? extractTags(content)
                  : extension === '.html' || extension === '.htm'
                    ? extractTags(extractText(content, extension))
                    : [],
              text: isDocument ? documentText.text : extractText(content, extension),
              size: indexedStat.size,
              mtime: indexedStat.mtimeMs,
              ctime: indexedStat.ctimeMs,
              ino: indexedStat.ino,
            });
          }
        } catch (error) {
          // Deletions and symlink replacements during discovery must not retain stale results.
          if (
            !['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '') &&
            !(error instanceof Error && error.message.includes('Symbolic links'))
          )
            throw error;
        }
      }
    }
    await walk('');
    // Tags stored beside a file — for every file type that cannot
    // carry front matter — join the tags the file itself carries, so
    // tag search and tag suggestions see them too. The records are
    // kept beside the index and merged at read time (tagsFor): a
    // cached document is never rewritten here, so shrinking or
    // deleting a record can no longer leave its old tags behind in
    // a document whose file never changed. A missing or malformed
    // sidecar means no sidecar tags, never a failed rebuild.
    const records = new Map<string, FileMetadataRecord>();
    try {
      // A migrated file-metadata store lives only in the protected
      // store (see the adapter): read the records from there, never
      // from a plaintext file that no longer holds them.
      let parsed: unknown = null;
      if (protection?.isFileMetadataProtected?.()) {
        parsed = await protection.readFileMetadata?.();
      } else {
        const sidecar = await readSafeText(root, `.a11ynotebook/${FILE_METADATA_FILENAME}`, MAX_FILE_METADATA_BYTES);
        if (sidecar) parsed = JSON.parse(sidecar.content) as unknown;
      }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [relative, value] of Object.entries(parsed as Record<string, unknown>)) {
          const record = normalizeFileMetadata(value);
          if (!record) continue;
          records.set(relative, record);
        }
      }
    } catch {
      // No sidecar tags this rebuild; the file's own tags stand.
    }
    sidecarRecords = records;
    await persist(next);
    updatePostings(next);
    documents = next;
  }

  async function initialize() {
    return serialized(async () => {
      await ensureMetadataDirectory(root);
      try {
        let cache: unknown = null;
        if (protection?.isProtected()) {
          // Any failure (locked, store not created yet, tampering)
          // means an empty cache; the rebuild below repopulates the
          // in-memory index from the vault's files.
          try {
            cache = await protection.read();
          } catch {
            cache = null;
          }
        } else {
          const read = await readSafeText(root, '.a11ynotebook/search-index.json', MAX_CACHE_BYTES);
          cache = read && JSON.parse(read.content);
        }
        if (cache && typeof cache === 'object') {
          const candidate = cache as { version?: number; root?: string; documents?: unknown[] };
          if (
            candidate.version === VERSION &&
            candidate.root === root &&
            Array.isArray(candidate.documents) &&
            candidate.documents.every(validCachedDocument)
          ) {
            documents = new Map(candidate.documents.map((doc) => [doc.path, doc]));
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      }
      await rebuild();
    });
  }

  async function search(value: unknown): Promise<VaultSearchResult[]> {
    const query = validateSearchQuery(value);
    await queue;
    if (disposed) throw new Error('Search index is closed.');
    const terms = query.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let candidates: Set<string> | undefined;
    for (const term of terms) {
      if (!/^[\p{L}\p{N}_]+$/u.test(term)) continue;
      const matches = new Set<string>();
      for (const [token, paths] of postings) {
        if (token.includes(term)) for (const relative of paths) matches.add(relative);
      }
      candidates = candidates ? new Set([...candidates].filter((relative) => matches.has(relative))) : matches;
      if (!candidates.size) return [];
    }
    const results: VaultSearchResult[] = [];
    for (const relative of candidates ?? documents.keys()) {
      const doc = documents.get(relative)!;
      if (query.kind && query.kind !== doc.kind) continue;
      if (
        query.notebook !== undefined &&
        doc.notebook !== query.notebook &&
        !(query.notebook && doc.notebook.startsWith(`${query.notebook}/`))
      )
        continue;
      if (query.tag && !tagsFor(doc).includes(query.tag.replace(/^#/, '').toLowerCase().trim())) continue;
      if (query.modifiedAfter && doc.mtime < Date.parse(query.modifiedAfter)) continue;
      if (query.modifiedBefore && doc.mtime > Date.parse(query.modifiedBefore)) continue;
      const title = doc.title.toLowerCase();
      const text = doc.text.toLowerCase();
      const filename = doc.path.toLowerCase();
      if (!terms.every((term) => title.includes(term) || text.includes(term) || filename.includes(term))) continue;
      const score = terms.reduce(
        (total, term) =>
          total + (title.includes(term) ? 10 : 0) + (filename.includes(term) ? 5 : 0) + (text.includes(term) ? 1 : 0),
        0,
      );
      const match = terms.length ? text.indexOf(terms[0]) : 0;
      const windowStart = Math.max(0, match - 60);
      const [start, end] = snippetWindow(doc.text, windowStart, Math.min(doc.text.length, windowStart + 220));
      const snippet = formatSnippet(
        `${start ? '…' : ''}${doc.text.slice(start, end)}${end < doc.text.length ? '…' : ''}`,
      );
      results.push({
        path: doc.path,
        title: doc.title,
        kind: doc.kind,
        notebook: doc.notebook,
        tags: tagsFor(doc),
        modified: new Date(doc.mtime).toISOString(),
        snippet,
        score,
      });
    }
    return results.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, query.limit ?? 50);
  }

  /**
   * The tags in use, sorted. With no notebook argument the whole
   * library answers (tag suggestions); with one, only that notebook
   * and its sub-sections answer (the Tags list shows the current
   * notebook only), and '' means the library root alone.
   */
  async function getTags(notebook?: string): Promise<string[]> {
    await queue;
    if (disposed) throw new Error('Search index is closed.');
    const inScope = (doc: IndexedDocument) =>
      notebook === undefined ||
      doc.notebook === notebook ||
      (notebook !== '' && doc.notebook.startsWith(`${notebook}/`));
    return [...new Set([...documents.values()].filter(inScope).flatMap((doc) => tagsFor(doc)))].sort();
  }

  /**
   * The tags the file itself carries, before any sidecar change:
   * what the metadata dialog can offer for removal. Sidecar tags
   * are not included — the dialog already shows those from its own
   * record. Already-removed file tags are included too: the dialog
   * needs them to list what was removed.
   */
  async function getFileTags(relative: string): Promise<string[]> {
    await queue;
    if (disposed) throw new Error('Search index is closed.');
    const doc = documents.get(relative);
    return doc ? [...doc.tags] : [];
  }

  return {
    initialize,
    refresh: () => serialized(rebuild),
    search,
    getTags,
    getFileTags,
    dispose: async () => {
      disposed = true;
      await queue;
      documents.clear();
      postings.clear();
      documentTerms.clear();
      sidecarRecords.clear();
    },
  };
}
