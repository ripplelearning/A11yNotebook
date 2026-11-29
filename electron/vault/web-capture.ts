import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request, type RequestOptions } from 'node:https';
import type { IncomingHttpHeaders } from 'node:http';
import ipaddr from 'ipaddr.js';
import { decodeHtmlEntities } from './html-entities';
import { attributes, readTag, sanitizeHtmlFragment } from './html-sanitize';

const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_IMAGES = 30;
const MAX_CAPTURED_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
};

function isPublicAddress(address: string) {
  if (!isIP(address)) return false;
  try {
    const parsed = ipaddr.parse(address);
    return (
      parsed.range() === 'unicast' && (parsed instanceof ipaddr.IPv4 || parsed.match(ipaddr.IPv6.parse('2000::'), 3))
    );
  } catch {
    return false;
  }
}

function parseCaptureUrl(value: string): URL {
  if (value.length > 2048) throw new Error('The page URL is too long.');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Enter a valid HTTPS page URL.');
  }

  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443') ||
    !url.hostname ||
    url.hostname.toLowerCase() === 'localhost' ||
    url.hostname.toLowerCase().endsWith('.localhost') ||
    url.hostname.toLowerCase().endsWith('.local')
  ) {
    throw new Error('Only public HTTPS page URLs can be captured.');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(hostname) && !isPublicAddress(hostname)) {
    throw new Error('Only public HTTPS page URLs can be captured.');
  }
  return url;
}

export function validateCaptureUrl(value: string) {
  return parseCaptureUrl(value).href;
}

async function publicAddress(hostname: string) {
  const bareHost = hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(bareHost)
    ? [{ address: bareHost, family: isIP(bareHost) }]
    : await lookup(bareHost, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error('The page host does not resolve to a public address.');
  }
  return addresses[0];
}

function requestHttps(url: URL, address: { address: string; family: number }, maximumBytes: number) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; bytes: Buffer }>((resolve, reject) => {
    const pinnedLookup = ((
      _: string,
      __: unknown,
      callback: (error: NodeJS.ErrnoException | null, address: string, family: number) => void,
    ) => callback(null, address.address, address.family)) as NonNullable<RequestOptions['lookup']>;
    const outgoing = request(
      {
        protocol: 'https:',
        hostname: url.hostname.replace(/^\[|\]$/g, ''),
        port: 443,
        servername: url.hostname.replace(/^\[|\]$/g, ''),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: {
          'User-Agent': 'A11yNotebook web capture',
          Accept: 'text/html,image/png,image/jpeg,image/gif,image/webp,image/bmp',
        },
        lookup: pinnedLookup,
        family: address.family,
        timeout: 12_000,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('error', reject);
        response.on('aborted', () => reject(new Error('The remote download was interrupted.')));
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maximumBytes) {
            outgoing.destroy(new Error('The remote file exceeds the capture size limit.'));
            return;
          }
          chunks.push(Buffer.from(chunk));
        });
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            bytes: Buffer.concat(chunks),
          }),
        );
      },
    );
    const deadline = setTimeout(() => outgoing.destroy(new Error('The remote server timed out.')), 12_000);
    outgoing.once('close', () => clearTimeout(deadline));
    outgoing.on('timeout', () => outgoing.destroy(new Error('The remote server timed out.')));
    outgoing.on('error', reject);
    outgoing.end();
  });
}

async function fetchPublic(urlValue: string, maximumBytes: number) {
  let url = parseCaptureUrl(urlValue);
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const address = await publicAddress(url.hostname);
    const result = await requestHttps(url, address, maximumBytes);
    if (result.status >= 300 && result.status < 400 && result.headers.location) {
      if (redirect === MAX_REDIRECTS) throw new Error('The remote page redirected too many times.');
      url = parseCaptureUrl(new URL(result.headers.location, url).href);
      continue;
    }
    if (result.status < 200 || result.status >= 300)
      throw new Error(`The remote server returned HTTP ${result.status}.`);
    return { ...result, url };
  }
  throw new Error('The remote page could not be reached.');
}

export interface CapturedImage {
  url: string;
  extension: string;
  bytes: Buffer;
}

async function downloadCaptureImagesDetailed(html: string, pageUrl: string) {
  const imageUrls = new Set<string>();
  let missingAlt = 0;
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const sourceMatch = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(match[0]);
    const altMatch = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(match[0]);
    if (!altMatch || !decodeHtmlEntities(altMatch[1] ?? altMatch[2] ?? altMatch[3] ?? '').trim()) {
      missingAlt += 1;
      continue;
    }
    const source = decodeHtmlEntities(sourceMatch?.[1] ?? sourceMatch?.[2] ?? sourceMatch?.[3] ?? '');
    try {
      const url = new URL(source, pageUrl);
      if (url.protocol === 'https:') imageUrls.add(url.href);
    } catch {
      continue;
    }
  }
  const captured: CapturedImage[] = [];
  let totalBytes = 0;
  for (const url of [...imageUrls].slice(0, MAX_IMAGES)) {
    try {
      const result = await fetchPublic(url, MAX_IMAGE_BYTES);
      const mime = String(result.headers['content-type'] ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const extension = IMAGE_EXTENSIONS[mime];
      if (extension && totalBytes + result.bytes.length <= MAX_CAPTURED_IMAGE_BYTES) {
        captured.push({ url, extension, bytes: result.bytes });
        totalBytes += result.bytes.length;
      }
    } catch {
      continue;
    }
  }
  return { images: captured, omittedImages: missingAlt + Math.max(0, imageUrls.size - captured.length) };
}

export async function downloadCaptureImages(html: string, pageUrl: string): Promise<CapturedImage[]> {
  return (await downloadCaptureImagesDetailed(html, pageUrl)).images;
}

/**
 * Elements whose whole subtree is dropped from a capture. Script and
 * style bodies are raw text, so a `<script>` string inside them must
 * never be read as markup; the rest are skipped by tag depth, and a
 * self-closing instance never opens a skipped region at all.
 */
const STRIPPED_TAGS = new Set(['script', 'style', 'noscript', 'svg', 'iframe', 'object', 'form', 'nav']);
const RAW_TEXT_TAGS = new Set(['script', 'style']);

function tagAttribute(rawTag: string, name: string) {
  for (const [key, value] of attributes(rawTag)) if (key === name) return value;
  return undefined;
}

function parseTag(rawTag: string) {
  const match = /^<\s*(\/?)\s*([a-z][\w:-]*)/i.exec(rawTag);
  if (!match) return null;
  return { closing: Boolean(match[1]), name: match[2].toLowerCase(), selfClosing: /\/\s*>$/.test(rawTag) };
}

/** The first `</tag` close tag at or after `from`, as its start and end, or null. */
function findCloseTag(source: string, from: number, tag: string): { start: number; end: number } | null {
  const closeTag = new RegExp(`</${tag}(?=[\\s/>])`, 'gi');
  closeTag.lastIndex = from;
  const match = closeTag.exec(source);
  if (!match) return null;
  const end = readTag(source, match.index);
  return { start: match.index, end: end < 0 ? source.length : end };
}

/**
 * The close tag matching an open `tag` at `from` (depth-counted, so
 * nested same-name elements close in order), as its start and end, or
 * null when it never closes.
 */
function findMatchingCloseEnd(source: string, from: number, tag: string): { start: number; end: number } | null {
  let depth = 1;
  let cursor = from;
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor);
    if (start < 0) return null;
    if (source.startsWith('<!--', start)) {
      const close = source.indexOf('-->', start + 4);
      cursor = close < 0 ? source.length : close + 3;
      continue;
    }
    const end = readTag(source, start);
    if (end < 0) return null;
    const parsed = parseTag(source.slice(start, end));
    cursor = end;
    if (!parsed || parsed.name !== tag || parsed.selfClosing) continue;
    if (parsed.closing) {
      depth -= 1;
      if (depth === 0) return { start, end };
    } else {
      depth += 1;
    }
  }
  return null;
}

function imageFileName(source: string, pageUrl: string) {
  try {
    const url = new URL(decodeHtmlEntities(source), pageUrl);
    const base = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '');
    if (base) return base;
    return url.href;
  } catch {
    return decodeHtmlEntities(source).trim() || 'image';
  }
}

/**
 * Text standing in for one image when no image file is downloaded: its
 * alt text when it has one, otherwise the file name from its address.
 * Brackets are stripped so the placeholder never breaks Markdown links.
 */
export function imageDescriptionFor(source: string, alt: string, pageUrl: string) {
  const text = decodeHtmlEntities(alt).trim() || imageFileName(source, pageUrl);
  return text.replaceAll('[', '').replaceAll(']', '').replace(/\s+/g, ' ').trim();
}

/**
 * Replace every image in raw page HTML with its `[Image: ...]`
 * description as text, for the HTML Note and Webpage File forms of a
 * capture that downloads no images.
 */
export function replaceImagesWithDescriptions(html: string, pageUrl: string) {
  let output = '';
  let cursor = 0;
  while (cursor < html.length) {
    const start = html.slice(cursor).search(/<img\b/i);
    if (start < 0) {
      output += html.slice(cursor);
      break;
    }
    const absolute = cursor + start;
    const end = readTag(html, absolute);
    if (end < 0) {
      output += html.slice(cursor);
      break;
    }
    output += html.slice(cursor, absolute);
    const rawTag = html.slice(absolute, end);
    const source = tagAttribute(rawTag, 'src') ?? '';
    const alt = tagAttribute(rawTag, 'alt') ?? '';
    output += source ? `[Image: ${imageDescriptionFor(source, alt, pageUrl)}]` : '';
    cursor = end;
  }
  return output;
}

function convertTable(tableInner: string) {
  const rows = [...tableInner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)].map(([, row]) => {
    const cells = [...row.matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)\s*>/gi)].map(([, cell]) =>
      decodeHtmlEntities(
        cell
          .replace(/<[^>]*>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      )
        .replace(/\\/g, '\\\\')
        .replace(/\|/g, '\\|'),
    );
    return cells.length ? `| ${cells.join(' | ')} |` : '';
  });
  const visible = rows.filter(Boolean);
  if (visible.length > 1) {
    const columns = (visible[0].match(/\|/g)?.length ?? 2) - 1;
    visible.splice(1, 0, `| ${Array.from({ length: columns }, () => '---').join(' | ')} |`);
  }
  return visible.length ? `\n${visible.join('\n')}\n` : '';
}

interface ConvertOptions {
  describeImages?: boolean;
}

function convertHtml(
  source: string,
  pageUrl: string,
  imageReferences: Map<string, string>,
  options: ConvertOptions,
  inline: boolean,
): string {
  let output = '';
  let cursor = 0;
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor);
    if (start < 0) {
      output += source.slice(cursor);
      break;
    }
    output += source.slice(cursor, start);
    if (source.startsWith('<!--', start)) {
      const close = source.indexOf('-->', start + 4);
      cursor = close < 0 ? source.length : close + 3;
      continue;
    }
    const end = readTag(source, start);
    if (end < 0) {
      output += '<';
      cursor = start + 1;
      continue;
    }
    const rawTag = source.slice(start, end);
    const parsed = parseTag(rawTag);
    cursor = end;
    if (!parsed) continue;
    const { closing, name, selfClosing } = parsed;
    if (!closing && RAW_TEXT_TAGS.has(name)) {
      // A script or style body is raw text: jump past its close tag as
      // text, so markup-like strings inside it never open elements.
      const closeTag = findCloseTag(source, end, name);
      cursor = closeTag ? closeTag.end : source.length;
      continue;
    }
    if (!closing && STRIPPED_TAGS.has(name)) {
      if (selfClosing) continue;
      // Skip the whole subtree, depth-counted: an unclosed icon or an
      // unclosed form must not swallow the article that follows it.
      // A self-closing instance above never opens a skipped region.
      // With no close tag at all, drop just the opener: the rest of
      // the page is ordinary content, not part of the element.
      const closeTag = findMatchingCloseEnd(source, end, name);
      if (!closeTag) continue;
      cursor = closeTag.end;
      continue;
    }
    if (closing) {
      if (name === 'strong' || name === 'b') {
        output += '**';
        continue;
      }
      if (name === 'em' || name === 'i') {
        output += '*';
        continue;
      }
      if (name === 'code') {
        output += '`';
        continue;
      }
      if (inline) continue;
      if (['p', 'div', 'section', 'article', 'ul', 'ol', 'main'].includes(name)) output += '\n';
      continue;
    }
    if (selfClosing && name === 'br') {
      output += inline ? ' ' : '\n';
      continue;
    }
    if (name === 'img') {
      const rawSource = tagAttribute(rawTag, 'src') ?? '';
      const alt = tagAttribute(rawTag, 'alt') ?? '';
      if (!rawSource) continue;
      try {
        const url = new URL(decodeHtmlEntities(rawSource), pageUrl).href;
        const local = imageReferences.get(url);
        if (local) output += inline ? `![${alt}](${local})` : `\n![${alt}](${local})\n`;
        else if (options.describeImages) output += `[Image: ${imageDescriptionFor(rawSource, alt, pageUrl)}]`;
      } catch {
        continue;
      }
      continue;
    }
    if (name === 'br') {
      output += inline ? ' ' : '\n';
      continue;
    }
    if (!inline && /^h[1-6]$/.test(name)) {
      // A heading converts as one line: its inline content (links,
      // emphasis, line breaks) collapses to text, so the heading
      // marker always starts the line and the heading stays semantic.
      const level = Number(name[1]);
      const closeTag = findCloseTag(source, end, name);
      if (!closeTag) {
        // With no close tag, the marker still starts the line and the
        // text that follows flows as the heading line.
        output += `\n${'#'.repeat(level)} `;
        continue;
      }
      const inner = source.slice(end, closeTag.start);
      cursor = closeTag.end;
      const text = convertHtml(inner, pageUrl, imageReferences, options, true)
        .replace(/\s+/g, ' ')
        .trim();
      if (text) output += `\n${'#'.repeat(level)} ${text}\n\n`;
      continue;
    }
    if (!inline && name === 'table') {
      const closeTag = findMatchingCloseEnd(source, end, name);
      if (!closeTag) continue;
      const inner = source.slice(end, closeTag.start);
      cursor = closeTag.end;
      output += convertTable(inner);
      continue;
    }
    if (name === 'a') {
      const closeTag = findCloseTag(source, end, name);
      if (!closeTag) continue;
      const inner = source.slice(end, closeTag.start);
      cursor = closeTag.end;
      // A link spanning block content is malformed markup (usually an
      // unclosed anchor): keep the blocks — headings above all — and
      // drop the link rather than swallowing the blocks into link text.
      if (/<(h[1-6]|p|div|section|article|ul|ol|table|pre|blockquote|li)\b/i.test(inner)) {
        output += convertHtml(inner, pageUrl, imageReferences, options, false);
        continue;
      }
      const text = convertHtml(inner, pageUrl, imageReferences, options, true).replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const rawHref = tagAttribute(rawTag, 'href') ?? '';
      try {
        const target = new URL(rawHref, pageUrl);
        output += ['https:', 'http:', 'mailto:'].includes(target.protocol) ? `[${text}](${target.href})` : text;
      } catch {
        output += text;
      }
      continue;
    }
    if (!inline && name === 'li') {
      const closeTag = findCloseTag(source, end, name);
      if (!closeTag) {
        // `</li>` is optional in HTML: keep the bullet and let the
        // text flow, as the old converter did.
        output += '\n- ';
        continue;
      }
      const inner = source.slice(end, closeTag.start);
      cursor = closeTag.end;
      const checkbox = /<input\b[^>]*\btype\s*=\s*(?:"checkbox"|'checkbox'|checkbox)[^>]*>/i.exec(inner);
      const prefix = checkbox ? (/\bchecked(?:\s|=|>)/i.test(checkbox[0]) ? '[x] ' : '[ ] ') : '';
      const withoutCheckbox = checkbox ? inner.replace(checkbox[0], '') : inner;
      const text = convertHtml(withoutCheckbox, pageUrl, imageReferences, options, true)
        .replace(/\s+/g, ' ')
        .trim();
      if (text) output += `\n- ${prefix}${text}\n`;
      continue;
    }
    if (!inline && name === 'pre') {
      const closeTag = findCloseTag(source, end, name);
      if (!closeTag) continue;
      const inner = source.slice(end, closeTag.start);
      cursor = closeTag.end;
      const text = convertHtml(inner, pageUrl, imageReferences, options, true).trim();
      if (text) output += `\n\`\`\`\n${text}\n\`\`\`\n\n`;
      continue;
    }
    if (!inline && name === 'blockquote') {
      const closeTag = findCloseTag(source, end, name);
      if (!closeTag) continue;
      const inner = source.slice(end, closeTag.start);
      cursor = closeTag.end;
      const text = convertHtml(inner, pageUrl, imageReferences, options, false).trim();
      if (text) output += `\n> ${text}\n\n`;
      continue;
    }
    if (name === 'strong' || name === 'b') {
      output += '**';
      continue;
    }
    if (name === 'em' || name === 'i') {
      output += '*';
      continue;
    }
    if (name === 'code') {
      output += '`';
      continue;
    }
    // Any other tag is dropped; its text content stays.
  }
  return output;
}

export function htmlToMarkdown(
  html: string,
  pageUrl: string,
  imageReferences: Map<string, string> = new Map(),
  options: ConvertOptions = {},
) {
  const source = convertHtml(html, pageUrl, imageReferences, options, false);
  return decodeHtmlEntities(source)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Capture a page. `imagePrefix` is the full stem of the relative image
 * references, for example `Web Assets/image-a1b2c3d4-`, so the saved
 * files and the references in the note agree; `downloadImages: false`
 * skips every image download and describes each image as text instead.
 */
export async function captureWebPage(
  value: string,
  imagePrefix = '',
  options: { downloadImages?: boolean } = {},
) {
  const page = await fetchPublic(value, MAX_PAGE_BYTES);
  const mime = String(page.headers['content-type'] ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (!['text/html', 'application/xhtml+xml'].includes(mime)) {
    throw new Error('The URL did not return an HTML page.');
  }
  const html = page.bytes.toString('utf8');
  const title =
    decodeHtmlEntities(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/<[^>]*>/g, ' ') ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || page.url.hostname;
  const downloadImages = options.downloadImages !== false;
  const { images, omittedImages } = downloadImages
    ? await downloadCaptureImagesDetailed(html, page.url.href)
    : { images: [], omittedImages: 0 };
  const imageReferences = new Map(
    images.map((image, index) => [image.url, `${imagePrefix}${index + 1}${image.extension}`]),
  );
  const fragment = sanitizeHtmlFragment(
    downloadImages ? html : replaceImagesWithDescriptions(html, page.url.href),
    {
      allowVaultImages: true,
      baseUrl: page.url.href,
      imageReferences,
    },
  );
  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeUrl = page.url.href.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const htmlContent = sanitizeHtmlFragment(
    `<h1>${safeTitle}</h1><p>Source: <a href="${safeUrl}">${safeUrl}</a></p>${fragment}${
      omittedImages
        ? `<p><strong>Capture notice:</strong> ${omittedImages} image${omittedImages === 1 ? '' : 's'} could not be included. The page's text and other content were retained.</p>`
        : ''
    }`,
    { allowVaultImages: true },
  );
  return {
    sourceUrl: page.url.href,
    title,
    markdown: `${htmlToMarkdown(html, page.url.href, imageReferences, {
      describeImages: !downloadImages,
    })}${
      omittedImages
        ? `\n\n> Capture notice: ${omittedImages} image${omittedImages === 1 ? '' : 's'} could not be included. The page's text and other content were retained.`
        : ''
    }`,
    html: htmlContent,
    images,
    omittedImages,
  };
}
