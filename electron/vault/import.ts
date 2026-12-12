import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { IMAGE_TYPES } from './attachments';
import { extractDocText, isDocSource } from './doc';
import { docxSearchText, parseDocxStructure } from './docx-parser';
import { extractEpubPages, extractPdfPages } from './document-preview';
import { parseXlsxWorkbook } from './xlsx-parser';
import { parseOdsWorkbook } from './ods-parser';
import { parseXlsWorkbook } from './xls-reader';
import { parsePptxDeck } from './pptx-parser';
import { parseOdpDeck } from './odp-parser';
import { convertRtfToHtml, isRtfSource } from './rtf';
import { cognitiveAssetInfoForPath, createAssetRegistry, assetTypes } from '../../src/shared/assets';
import { defaultImportAs, type ImportAsType } from '../../src/shared/import-types';
import { isAudioPath } from '../../src/shared/audio';
import { detectPdfXfa } from '../../src/shared/pdf-form';
import { isEncryptedRecord, isPasswordEncryptedNote } from './security';
import { isInternallySupportedPath } from '../../src/shared/file-provenance';
import { sanitizeHtmlFragment, standaloneHtml } from './html-sanitize';
import { describePointerFileProblem, parsePointerFileUrl } from '../../src/shared/links';

export function isEncryptedNoteSource(text: string) {
  let envelope: unknown;
  try {
    envelope = JSON.parse(text);
  } catch {
    envelope = null;
  }
  return (
    isEncryptedRecord(envelope) ||
    isPasswordEncryptedNote(envelope) ||
    /^\s*\{[\s\S]*?"format"\s*:\s*"a11ynotebook-(?:encrypted|password-note)-/i.test(text)
  );
}

export function importedCopyPath(relative: string, attempt: number) {
  if (!attempt) return relative;
  const name = path.posix.basename(relative);
  const suffix =
    assetTypes
      .flatMap((type) => type.extensions)
      .sort((a, b) => b.length - a.length)
      .find((extension) => name.toLowerCase().endsWith(extension)) ?? path.posix.extname(name);
  const characters = [...name.slice(0, name.length - suffix.length)];
  while (Buffer.byteLength(characters.join(''), 'utf8') > 180) characters.pop();
  const stem = characters.join('');
  return path.posix.join(
    path.posix.dirname(relative),
    `${stem} (imported${attempt > 1 ? ` ${attempt}` : ''})${name.slice(name.length - suffix.length)}`,
  );
}

/** What import learned about a PDF: whether it holds fillable fields, XFA, or a password. */
export interface PdfImportInfo {
  /** True when the PDF holds at least one AcroForm field. */
  fillable: boolean;
  /** Number of AcroForm fields found (0 when the file could not be opened). */
  fieldCount: number;
  /** True when the AcroForm dictionary references XFA. */
  hasXfa: boolean;
  /** True when the PDF needs a password to open; the reader asks for it once at open. */
  passwordProtected: boolean;
  /**
   * True when the PDF restricts printing, copying, or editing without
   * needing a password to open. It imports as a read-only managed
   * document: it reads, but notes and a filled file are unavailable.
   */
  permissionProtected: boolean;
}

export async function validatePdfImport(bytes: Buffer): Promise<PdfImportInfo> {
  // Reuse the same PDF.js permission/password boundary as PDF annotations.
  extractPdfPages(bytes);
  const hasXfa = detectPdfXfa(new Uint8Array(bytes));
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, enableXfa: false, verbosity: 0 });
  try {
    const document = await loading.promise;
    const permissionProtected = (await document.getPermissions()) !== null;
    const fields = await document.getFieldObjects();
    const fieldCount = fields ? [...fields.values()].reduce((total, entries) => total + entries.length, 0) : 0;
    return { fillable: fieldCount > 0, fieldCount, hasXfa, passwordProtected: false, permissionProtected };
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException')
      // A password-protected PDF is imported as-is: the reader asks for
      // the password once when the file is opened, and the filled
      // values live in the app. A permission-protected PDF is imported
      // the same way, as a read-only document; only a file PDF.js
      // cannot open at all is refused.
      return { fillable: false, fieldCount: 0, hasXfa, passwordProtected: true, permissionProtected: false };
    throw error;
  } finally {
    await loading.destroy();
  }
}

export const IMPORT_EXTENSIONS = [
  'md',
  'html',
  'htm',
  'txt',
  'csv',
  'pdf',
  'epub',
  'docx',
  'rtf',
  'doc',
  'xlsx',
  'ods',
  'xls',
  'a11ysheet',
  'pptx',
  'odp',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'json',
  'webm',
  'mp3',
  'wav',
  'm4a',
  'ogg',
  'flac',
];

export const GDOC_GUIDANCE =
  'A Google Docs (.gdoc) file is only a link to an online document and contains no document text. Open it in Google Docs, download it as .docx, .pdf, .epub, .rtf, .txt, or .html, and import that downloaded file instead.';

/** Formats the app cannot read, with the export path to a readable file. */
export const FORMAT_GUIDANCE: Record<string, string> = {
  '.numbers':
    'An Apple Numbers (.numbers) file cannot be read by this app. Open it in Numbers, choose File, Export To, Excel, and import the exported .xlsx file instead.',
  '.key':
    'An Apple Keynote (.key) file cannot be read by this app. Open it in Keynote, choose File, Export To, PowerPoint, and import the exported .pptx file instead.',
  '.ppt':
    'An old PowerPoint (.ppt) file cannot be read by this app. Open it in PowerPoint or LibreOffice Impress, save it as .pptx, and import the .pptx file instead.',
  '.gsheet':
    'A Google Sheets (.gsheet) file is only a link to an online spreadsheet and contains no data. Open it in Google Sheets, download it as .xlsx or .csv, and import that downloaded file instead.',
  '.gslides':
    'A Google Slides (.gslides) file is only a link to an online presentation and contains no data. Open it in Google Slides, download it as .pptx, and import that downloaded file instead.',
};

export function guidanceForExtension(extension: string): string | undefined {
  if (extension === '.gdoc') return GDOC_GUIDANCE;
  return FORMAT_GUIDANCE[extension];
}

/** Link-pointer files: JSON files holding a URL, not a document. */
export const POINTER_EXTENSIONS = new Set(['.gdoc', '.gsheet', '.gslides']);

/** The outcome of reading a link-pointer file: its URL, or why it holds none. */
export type PointerFileOutcome = { url: string } | { reason: string; code?: string };

/**
 * The Node error code (ENOENT, EACCES, EPERM, …) when a filesystem call
 * throws, so an unreadable file is diagnosable instead of collapsing every
 * read failure into one string.
 */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  const code = (error as { code: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Read the URL out of a link-pointer file picked for import, naming the
 * specific reason when it holds no usable URL instead of failing
 * silently. A symlink anywhere in the path, an unreadable or oversized
 * file, and an empty or invalid file each get their own reason.
 */
export async function readPointerFile(source: string): Promise<PointerFileOutcome> {
  const resolved = path.resolve(source);
  // The existence check comes first: a missing file reports as
  // unreadable, not as a symlink problem (the symlink guard's lstat
  // throws for a missing path too).
  let before: Awaited<ReturnType<typeof lstat>> | null;
  let lstatError: unknown;
  try {
    before = await lstat(resolved);
  } catch (error) {
    before = null;
    lstatError = error;
  }
  if (!before) return { reason: 'The file could not be read.', code: errorCode(lstatError) };
  if (!before.isFile() || before.isSymbolicLink()) return { reason: 'The selected file is not a regular file.' };
  if (before.size > 64 * 1024) return { reason: 'The file is larger than 64 KB.' };
  try {
    await assertNoSymlinks(resolved);
  } catch {
    return { reason: 'A folder in the file path is a symbolic link.' };
  }
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 64 * 1024) return { reason: 'The file could not be read.' };
    const content = (await handle.readFile()).toString('utf8');
    const url = parsePointerFileUrl(content);
    if (url) return { url };
    return { reason: describePointerFileProblem(content) ?? 'The file does not contain a usable web address.' };
  } catch (error) {
    return { reason: 'The file could not be read.', code: errorCode(error) };
  } finally {
    await handle?.close();
  }
}

/**
 * Read the URL out of a link-pointer file picked for import. Returns null
 * when the file cannot be read or holds no usable web URL; the caller then
 * keeps the guidance error instead of offering "Add as link".
 */
export async function readPointerFileUrl(source: string): Promise<string | null> {
  const outcome = await readPointerFile(source);
  return 'url' in outcome ? outcome.url : null;
}

export function isSupportedDocument(filename: string) {
  const extension = path.extname(filename).toLowerCase();
  return (
    IMPORT_EXTENSIONS.includes(extension.slice(1)) &&
    (extension !== '.json' || filename.toLowerCase().endsWith('.mindmap.json'))
  );
}

/** The caller supplies a path chosen by a native main-process dialog, never IPC data. */
export async function assertNoSymlinks(absolute: string) {
  let ancestor = absolute;
  while (true) {
    if ((await lstat(ancestor)).isSymbolicLink())
      throw new Error('Import requires a regular file. Symbolic links cannot be imported.');
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
}

export async function readImportSource(source: string, assertCurrent: () => void = () => undefined) {
  source = path.resolve(source);
  assertCurrent();
  await assertNoSymlinks(source);
  const guidance = guidanceForExtension(path.extname(source).toLowerCase());
  if (guidance) throw new Error(guidance);
  if (path.extname(source).toLowerCase() === '.json' && !source.toLowerCase().endsWith('.mindmap.json'))
    throw new Error('Only .mindmap.json JSON assets are supported. Other JSON files cannot be imported as notes.');
  if (!isSupportedDocument(source))
    throw new Error(
      'Choose a supported note, document, image, audio, or cognitive asset. There is no internal importer for this format; use Open With for supported external documents.',
    );
  const extension = path.extname(source).toLowerCase();
  const limit = [
    '.pdf',
    '.epub',
    '.docx',
    '.doc',
    '.xlsx',
    '.ods',
    '.xls',
    '.a11ysheet',
    '.pptx',
    '.odp',
    '.webm',
    '.mp3',
    '.wav',
    '.m4a',
    '.ogg',
    '.flac',
  ].includes(extension)
    ? 40 * 1024 * 1024
    : IMAGE_TYPES[extension] || extension === '.rtf'
      ? 20 * 1024 * 1024
      : 5 * 1024 * 1024;
  const before = await lstat(source);
  if (!before.isFile() || before.isSymbolicLink() || before.size > limit)
    throw new Error('Import requires a regular file within the supported size limit.');
  const handle = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  let bytes: Buffer;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.size > limit)
      throw new Error('The selected file changed. Select it again.');
    const buffer = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < buffer.length) {
      assertCurrent();
      const result = await handle.read(buffer, length, buffer.length - length, length);
      if (!result.bytesRead) break;
      length += result.bytesRead;
    }
    const after = await handle.stat();
    await assertNoSymlinks(source);
    const current = await lstat(source);
    if (
      length !== stat.size ||
      after.size !== stat.size ||
      after.mtimeMs !== stat.mtimeMs ||
      current.dev !== stat.dev ||
      current.ino !== stat.ino ||
      current.birthtimeMs !== stat.birthtimeMs ||
      current.mtimeMs !== stat.mtimeMs ||
      current.size !== stat.size
    )
      throw new Error('The selected file changed during import. Select it again.');
    bytes = buffer.subarray(0, length);
  } finally {
    await handle.close();
  }
  if (extension === '.rtf') {
    const rtfText = bytes.toString('latin1');
    if (!isRtfSource(rtfText)) throw new Error('The selected file does not contain valid RTF data.');
    convertRtfToHtml(rtfText); // Parse once here so a corrupt file fails before any copy is written.
  } else if (extension === '.doc') {
    if (!isDocSource(bytes)) throw new Error('The selected file is not a Word .doc document.');
    extractDocText(bytes); // Extraction validates the container and piece table.
  } else if (extension === '.docx') parseDocxStructure(bytes, { forImport: true });
  else if (extension === '.pdf') await validatePdfImport(bytes);
  else if (extension === '.epub') extractEpubPages(bytes, { forImport: true });
  else if (extension === '.xlsx' || extension === '.a11ysheet') parseXlsxWorkbook(bytes);
  else if (extension === '.ods') parseOdsWorkbook(bytes);
  else if (extension === '.xls') parseXlsWorkbook(bytes);
  else if (extension === '.pptx') parsePptxDeck(bytes);
  else if (extension === '.odp') parseOdpDeck(bytes);
  else if (IMAGE_TYPES[extension]) {
    const valid =
      extension === '.png'
        ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : ['.jpg', '.jpeg'].includes(extension)
          ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
          : extension === '.gif'
            ? /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('ascii'))
            : extension === '.webp'
              ? bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
              : bytes.subarray(0, 2).toString() === 'BM';
    if (!valid) throw new Error('The selected image does not match its file format.');
  } else if (isAudioPath(source)) {
    // Audio is opaque binary: no text or format validation, stored unchanged.
  } else {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.includes('\0')) throw new Error('Import requires UTF-8 text without binary data.');
    if (isEncryptedNoteSource(text))
      throw new Error(
        'Encrypted notes cannot be imported as editable notes. Unlock the original library or note and explicitly export an authorized plaintext copy first.',
      );
    const asset = createAssetRegistry(assetTypes).resolve(source);
    if (asset) {
      if (bytes.length > 2 * 1024 * 1024) throw new Error('Assets must be files smaller than 2 MB.');
      asset.parse(text);
    }
  }
  assertCurrent();
  return bytes;
}

/**
 * Convert bytes from a supported source format into their stored form
 * for the chosen import-as type. With no type given, the default
 * applies: RTF becomes a sanitized standalone HTML note, and legacy
 * .doc becomes an editable plain-text note holding the extracted text
 * (the binary format's formatting is not extracted). Other formats are
 * stored unchanged.
 *
 * A chosen "note" converts further: a Word .docx gives up its text as
 * a plain-text note, and a .csv gives up its contents as a plain-text
 * note. A chosen "file", "spreadsheet", or "other" keeps the original
 * bytes and extension, so an RTF or .doc chosen as a file stays an RTF
 * or .doc file instead of converting.
 */
export function convertImportedBytes(
  source: string,
  bytes: Buffer,
  importAs?: ImportAsType,
): { bytes: Buffer; extension: string } {
  // A cognitive tool's compound extension is its identity: importing
  // "Plan.grid.md" keeps ".grid.md", so it stays a Grid.
  const asset = cognitiveAssetInfoForPath(source);
  if (asset) return { bytes, extension: asset.extension };
  const extension = path.extname(source).toLowerCase();
  const type = importAs ?? defaultImportAs(source);
  if (type === 'note') {
    if (extension === '.docx') {
      const text = docxSearchText(parseDocxStructure(bytes));
      if (!text.trim())
        throw new Error('This Word document has no readable text to import as a note. Import it as a file instead.');
      return { bytes: Buffer.from(text, 'utf8'), extension: '.txt' };
    }
    if (extension === '.csv') {
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new Error('This CSV file is not valid text, so it cannot be imported as a note.');
      }
      return { bytes: Buffer.from(text, 'utf8'), extension: '.txt' };
    }
  }
  if (type === 'file' || type === 'spreadsheet' || type === 'other') return { bytes, extension };
  if (extension === '.rtf') {
    const title = path.basename(source).slice(0, -extension.length);
    const html = standaloneHtml(title, sanitizeHtmlFragment(convertRtfToHtml(bytes.toString('latin1'))));
    return { bytes: Buffer.from(html, 'utf8'), extension: '.html' };
  }
  if (extension === '.doc') {
    return { bytes: Buffer.from(extractDocText(bytes), 'utf8'), extension: '.txt' };
  }
  return { bytes, extension };
}

export async function readImport(source: string, assertCurrent: () => void, allowUnsupported = false) {
  const absolute = path.resolve(source);
  await assertNoSymlinks(absolute);
  const extension = path.extname(source).toLowerCase();
  const guidance = guidanceForExtension(extension);
  if (guidance) throw new Error(guidance);
  const asset = createAssetRegistry(assetTypes).resolve(source);
  const note = ['.md', '.html', '.htm'].includes(extension);
  const text = note || asset || extension === '.txt';
  if (!isInternallySupportedPath(source) && !allowUnsupported)
    throw new Error('This file type is not supported for internal import.');
  const limitMiB = asset ? 2 : extension === '.txt' ? 5 : note ? 8 : IMAGE_TYPES[extension] ? 20 : 40;
  const limit = limitMiB * 1024 * 1024;
  const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('The file is too large or is not a regular file.');
    const bytes = Buffer.alloc(Math.min(stat.size + 1, limit + 1));
    let length = 0;
    while (length < bytes.length) {
      assertCurrent();
      const result = await file.read(bytes, length, bytes.length - length, length);
      if (!result.bytesRead) break;
      length += result.bytesRead;
    }
    if (length !== stat.size || length > limit) throw new Error('The file changed or exceeds the import size limit.');
    await assertNoSymlinks(absolute);
    const current = await lstat(absolute);
    const opened = await file.stat();
    if (
      !current.isFile() ||
      current.dev !== stat.dev ||
      current.ino !== stat.ino ||
      current.birthtimeMs !== stat.birthtimeMs ||
      opened.size !== stat.size ||
      opened.mtimeMs !== stat.mtimeMs
    )
      throw new Error('The source file changed during import. Retry importing it.');
    const content = bytes.subarray(0, length);
    if (extension === '.rtf' || extension === '.doc') {
      assertCurrent();
      return convertImportedBytes(source, content);
    }
    if (text) {
      let value = new TextDecoder('utf-8', { fatal: true }).decode(content);
      if (isEncryptedNoteSource(value))
        throw new Error('Encrypted content cannot be imported as an internal document.');
      asset?.parse(value);
      if (extension === '.html' || extension === '.htm')
        value = standaloneHtml(path.basename(source), sanitizeHtmlFragment(value));
      assertCurrent();
      return { bytes: Buffer.from(value, 'utf8'), extension: extension === '.htm' ? '.html' : extension };
    }
    if (extension === '.docx') parseDocxStructure(content, { forImport: true });
    if (extension === '.pdf') await validatePdfImport(content);
    if (extension === '.epub') extractEpubPages(content, { forImport: true });
    if (extension === '.xlsx' || extension === '.a11ysheet') parseXlsxWorkbook(content);
    if (extension === '.ods') parseOdsWorkbook(content);
    if (extension === '.xls') parseXlsWorkbook(content);
    if (extension === '.pptx') parsePptxDeck(content);
    if (extension === '.odp') parseOdpDeck(content);
    assertCurrent();
    return { bytes: content, extension };
  } finally {
    await file.close();
  }
}
