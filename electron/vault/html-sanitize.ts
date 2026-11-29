import { decodeHtmlEntities } from './html-entities';
import { isBibliographyStyle } from '../../src/shared/citations';
import { isFootnoteClass, isFootnoteId } from '../../src/shared/footnotes';

const ALLOWED_TAGS = new Set([
  'a',
  'article',
  'b',
  'blockquote',
  'br',
  'caption',
  'code',
  'del',
  'div',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'li',
  'main',
  'math',
  'mi',
  'mn',
  'mo',
  'mfrac',
  'mroot',
  'mrow',
  'msqrt',
  'msub',
  'msubsup',
  'msup',
  'mtext',
  'munder',
  'munderover',
  'mover',
  'ol',
  'p',
  'pre',
  's',
  'section',
  'strong',
  'sup',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
]);
const VOID_TAGS = new Set([
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
const BLOCKED_TAGS = new Set([
  'button',
  'embed',
  'fieldset',
  'form',
  'iframe',
  'input',
  'link',
  'meta',
  'noscript',
  'object',
  'option',
  'script',
  'select',
  'style',
  'svg',
  'template',
  'textarea',
  'head',
  'title',
]);
/**
 * Blocked elements whose content is raw text, never markup: a tag scanner
 * must not look for tags inside them. Script and style bodies, page
 * titles, textareas, noscript blocks, and iframe fallbacks routinely
 * contain `<` sequences (including literal `<script>` strings), and
 * scanning those as tags corrupts the blocked-element stack so badly
 * that it never unwinds — everything after the first such element,
 * including a whole captured article body, is swallowed.
 */
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'iframe']);
const TASK_ATTRIBUTES = new Set([
  'data-a11y-task-id',
  'data-a11y-task-complete',
  'data-a11y-task-due',
  'data-a11y-task-due-time',
  'data-a11y-task-priority',
  'data-a11y-task-remind',
]);

function escapeText(value: string) {
  return value
    .replace(/&(?!(?:#\d+|#x[\da-f]+|[a-z][\da-z]+);)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttribute(value: string) {
  return escapeText(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function validUrl(
  tag: string,
  name: string,
  rawValue: string,
  options: { allowVaultImages?: boolean; baseUrl?: string; imageReferences?: Map<string, string> },
) {
  const value = decodeHtmlEntities(rawValue).trim();
  if (name === 'href') {
    if (value.startsWith('#')) return value;
    try {
      const target = new URL(value, options.baseUrl);
      return ['http:', 'https:', 'mailto:'].includes(target.protocol) && !target.username && !target.password
        ? target.href
        : '';
    } catch {
      return '';
    }
  }
  if (name !== 'src' || tag !== 'img') return '';
  if (/^data:image\/(?:png|jpeg|gif|webp|bmp);base64,[a-z\d+/]+=*$/i.test(value)) return value;
  let local = value;
  if (options.baseUrl && options.imageReferences) {
    try {
      local = options.imageReferences.get(new URL(value, options.baseUrl).href) ?? '';
    } catch {
      return '';
    }
  }
  if (options.allowVaultImages && /^vault-file:\/\/attachment\//i.test(local)) return local;
  if (!options.allowVaultImages || /^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(local)) return '';
  if (!/\.(?:png|jpe?g|gif|webp|bmp)(?:[?#].*)?$/i.test(local)) return '';
  if (
    local
      .split(/[?#]/, 1)[0]
      .split('/')
      .some((part) => part === '..' || part === '.' || !part)
  )
    return '';
  return local;
}

/** End of the tag starting at `start` (the `<`), respecting quoted attribute values. */
export function readTag(source: string, start: number) {
  let end = start + 1;
  let quote = '';
  while (end < source.length) {
    const character = source[end];
    if (quote) {
      if (character === quote) quote = '';
    } else if (character === '"' || character === "'") quote = character;
    else if (character === '>') return end + 1;
    end += 1;
  }
  return -1;
}

/**
 * Find the end of a raw-text element starting just after its opening
 * tag: the first `</name` followed by whitespace, `/`, or `>`, then the
 * end of that close tag. Returns -1 when the element never closes, in
 * which case the rest of the input is inside it. Searching for the close
 * tag as text (instead of scanning for tags) matches how an HTML parser
 * ends these elements, at the first `</name`.
 */
function findRawTextEnd(source: string, from: number, tag: string): number {
  const closeTag = new RegExp(`</${tag}(?=[\\s/>])`, 'gi');
  closeTag.lastIndex = from;
  const match = closeTag.exec(source);
  if (!match) return -1;
  const end = readTag(source, match.index);
  return end < 0 ? source.length : end;
}

/** Lower-cased attribute name/value pairs of a raw tag string, for other HTML readers. */
export function attributes(raw: string) {
  const result: Array<[string, string]> = [];
  const opening = /^<\s*\/?\s*[a-z][\w:-]*/i.exec(raw)?.[0].length ?? 0;
  const content = raw.slice(opening, -1);
  const pattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of content.matchAll(pattern)) {
    result.push([match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '']);
  }
  return result;
}

/** Conservative main-process sanitizer for exported and captured standalone HTML. */
export function sanitizeHtmlFragment(
  source: string,
  options: {
    allowVaultImages?: boolean;
    baseUrl?: string;
    imageReferences?: Map<string, string>;
    renderTaskControls?: boolean;
  } = {},
) {
  let output = '';
  let cursor = 0;
  const blocked: string[] = [];
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor);
    if (start < 0) {
      if (!blocked.length) output += escapeText(source.slice(cursor));
      break;
    }
    if (!blocked.length) output += escapeText(source.slice(cursor, start));
    if (source.startsWith('<!--', start)) {
      const close = source.indexOf('-->', start + 4);
      cursor = close < 0 ? source.length : close + 3;
      continue;
    }
    const end = readTag(source, start);
    if (end < 0) {
      if (!blocked.length) output += '&lt;';
      cursor = start + 1;
      continue;
    }
    const raw = source.slice(start, end);
    const match = /^<\s*(\/?)\s*([a-z][\w:-]*)/i.exec(raw);
    cursor = end;
    if (!match) continue;
    const closing = Boolean(match[1]);
    const tag = match[2].toLowerCase();
    if (!closing && RAW_TEXT_TAGS.has(tag)) {
      // Raw-text content is never scanned for tags: jump past the
      // matching close tag instead. A `<script>` string inside a script
      // body would otherwise push a second entry that its close tag
      // never pops, and the stuck stack swallows the rest of the
      // document. This applies inside blocked elements too, so a script
      // inside a form, head, or template cannot corrupt the stack
      // either.
      const endOfRawText = findRawTextEnd(source, end, tag);
      cursor = endOfRawText < 0 ? source.length : endOfRawText;
      continue;
    }
    if (blocked.length) {
      if (closing) {
        // Pop the matching entry even when it is not on top: a
        // mismatched close still ends its element (and anything opened
        // inside it), so the scan recovers instead of swallowing the
        // rest of the document behind a stuck entry.
        const at = blocked.lastIndexOf(tag);
        if (at >= 0) blocked.length = at;
      } else if (!closing && BLOCKED_TAGS.has(tag) && !VOID_TAGS.has(tag)) blocked.push(tag);
      continue;
    }
    if (BLOCKED_TAGS.has(tag)) {
      if (!closing && !VOID_TAGS.has(tag)) blocked.push(tag);
      continue;
    }
    if (!ALLOWED_TAGS.has(tag)) continue;
    if (closing) {
      if (!VOID_TAGS.has(tag)) output += `</${tag}>`;
      continue;
    }
    const safeAttributes = new Map<string, string>();
    for (const [name, value] of attributes(raw)) {
      if (['title', 'alt', 'alttext', 'scope', 'lang', 'dir'].includes(name)) safeAttributes.set(name, value);
      else if (name === 'id' && isFootnoteId(value)) safeAttributes.set(name, value);
      else if (name === 'class' && isFootnoteClass(value)) safeAttributes.set(name, value);
      else if (name === 'display' && ['block', 'inline'].includes(value)) safeAttributes.set(name, value);
      else if (name === 'href' || name === 'src') {
        const safe = validUrl(tag, name, value, options);
        if (safe) safeAttributes.set(name, safe);
      } else if (
        // Bibliography blocks may carry only their own inline styles
        // (hanging indent, heading alignment, line spacing, Times New
        // Roman 12pt). Every other inline style is dropped, so exported
        // HTML cannot hide content or restyle a note.
        name === 'style' &&
        isBibliographyStyle(value)
      ) {
        safeAttributes.set(name, value);
      } else if (TASK_ATTRIBUTES.has(name)) {
        if (
          name === 'data-a11y-task-remind'
            ? /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)
            : /^[\w -]{1,128}$/.test(value)
        )
          safeAttributes.set(name, value);
      } else if (['colspan', 'rowspan'].includes(name) && /^\d{1,2}$/.test(value)) {
        safeAttributes.set(name, value);
      }
    }
    if (tag === 'img' && (!safeAttributes.has('src') || !safeAttributes.get('alt')?.trim())) {
      output += escapeText(safeAttributes.get('alt') ?? '');
      continue;
    }
    output += `<${tag}${[...safeAttributes].map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`).join('')}>`;
    if (
      options.renderTaskControls &&
      tag === 'li' &&
      /^[\w-]{8,80}$/.test(safeAttributes.get('data-a11y-task-id') ?? '') &&
      ['true', 'false'].includes(safeAttributes.get('data-a11y-task-complete') ?? '')
    ) {
      // Enabled on purpose: the exported file cannot write back to the
      // library, but the checkbox must still toggle in the browser, so
      // the reader can check and uncheck tasks in the exported copy. A
      // disabled checkbox is announced as unavailable by screen readers
      // and cannot be operated at all. The label wrapping happens in
      // renderExportTaskControls below, once the item's text is known.
      output += `<input type="checkbox" aria-label="Checklist item" ${
        safeAttributes.get('data-a11y-task-complete') === 'true' ? 'checked ' : ''
      }>`;
    }
  }
  // The checkbox is emitted before its item's text is seen, so the
  // label association cannot happen in the single pass above: this
  // export-only pass wraps each checkbox in a <label> with its text
  // and marks the item so the standalone document hides its bullet.
  // Imports and captures never set renderTaskControls, so they are
  // untouched.
  if (options.renderTaskControls) return renderExportTaskControls(output);
  return output;
}

/** Block-level tags end a task item's label run: the label wraps the checkbox and the item's leading inline text (or the leading paragraph's contents for loose lists), never a nested list, table, or other block. */
const TASK_LABEL_BLOCK_TAGS = new Set([
  'article',
  'blockquote',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
]);

function parseTag(raw: string): { closing: boolean; tag: string; attrs: Array<[string, string]> } | null {
  const match = /^<\s*(\/?)\s*([a-z][\w:-]*)/i.exec(raw);
  if (!match) return null;
  return { closing: Boolean(match[1]), tag: match[2].toLowerCase(), attrs: attributes(raw) };
}

/**
 * Index just past the close tag matching the element that opens at
 * `from` (whose open tag already ended), or -1 when it never closes.
 * Nested elements with the same tag name deepen the count. The input
 * here is already-sanitized output, so there are no raw-text elements
 * or comments to skip.
 */
function findMatchingClose(source: string, from: number, tag: string): number {
  let depth = 1;
  let cursor = from;
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor);
    if (start < 0) return -1;
    const end = readTag(source, start);
    if (end < 0) return -1;
    const parsed = parseTag(source.slice(start, end));
    cursor = end;
    if (!parsed || parsed.tag !== tag) continue;
    if (parsed.closing) {
      depth -= 1;
      if (depth === 0) return end;
    } else depth += 1;
  }
  return -1;
}

function isExportTaskItem(parsed: { attrs: Array<[string, string]> }): boolean {
  const byName = new Map(parsed.attrs);
  return (
    /^[\w-]{8,80}$/.test(byName.get('data-a11y-task-id') ?? '') &&
    ['true', 'false'].includes(byName.get('data-a11y-task-complete') ?? '')
  );
}

function withTaskListClass(openTag: string): string {
  const classMatch = /\bclass="([^"]*)"/i.exec(openTag);
  if (classMatch) {
    const classes = classMatch[1].split(/\s+/).filter(Boolean);
    if (!classes.includes('task-list-item')) classes.push('task-list-item');
    return openTag.replace(classMatch[0], `class="${classes.join(' ')}"`);
  }
  return openTag.replace(/>$/, ' class="task-list-item">');
}

/** The checkbox the sanitizer emitted first inside a task item, if any. */
function takeExportCheckbox(inner: string): { checked: boolean; rest: string } | null {
  if (!inner.startsWith('<')) return null;
  const end = readTag(inner, 0);
  if (end < 0) return null;
  const parsed = parseTag(inner.slice(0, end));
  if (!parsed || parsed.closing || parsed.tag !== 'input') return null;
  if (parsed.attrs.find(([name]) => name === 'type')?.[1] !== 'checkbox') return null;
  return {
    checked: parsed.attrs.some(([name]) => name === 'checked'),
    rest: inner.slice(end),
  };
}

/**
 * Split a task item's content (after its checkbox) into the leading
 * run the label wraps and the rest. A loose list's leading paragraph
 * contributes its contents, and the label sits inside that paragraph;
 * otherwise the run is the text and inline elements up to the first
 * block-level tag. The paragraph's own open tag is kept, so any of its
 * attributes survive.
 */
function splitTaskLabelRun(rest: string): { run: string; after: string; paragraphOpen: string | null } {
  if (rest.startsWith('<')) {
    const firstEnd = readTag(rest, 0);
    if (firstEnd >= 0) {
      const first = parseTag(rest.slice(0, firstEnd));
      if (first && !first.closing && first.tag === 'p') {
        const close = findMatchingClose(rest, firstEnd, 'p');
        const innerEnd = close < 0 ? rest.length : close - '</p>'.length;
        return {
          run: rest.slice(firstEnd, innerEnd),
          after: close < 0 ? '' : rest.slice(close),
          paragraphOpen: rest.slice(0, firstEnd),
        };
      }
    }
  }
  let cursor = 0;
  while (cursor < rest.length) {
    const start = rest.indexOf('<', cursor);
    if (start < 0) return { run: rest, after: '', paragraphOpen: null };
    const end = readTag(rest, start);
    if (end < 0) return { run: rest, after: '', paragraphOpen: null };
    const parsed = parseTag(rest.slice(start, end));
    if (!parsed) {
      cursor = end;
      continue;
    }
    if (TASK_LABEL_BLOCK_TAGS.has(parsed.tag))
      return { run: rest.slice(0, start), after: rest.slice(start), paragraphOpen: null };
    cursor = end;
  }
  return { run: rest, after: '', paragraphOpen: null };
}

/** Visible text of a label run, for deciding whether it can name the checkbox. */
function taskLabelText(run: string): string {
  return run.replace(/<[^>]*>/g, '').trim();
}

function renderExportTaskItem(openTag: string, inner: string): string {
  const checkbox = takeExportCheckbox(inner);
  if (!checkbox) return `${openTag}${renderExportTaskControls(inner)}</li>`;
  const { run, after, paragraphOpen } = splitTaskLabelRun(checkbox.rest);
  const text = taskLabelText(run);
  const input = `<input type="checkbox"${checkbox.checked ? ' checked' : ''}${
    text ? '' : ' aria-label="Checklist item"'
  }>`;
  if (!text) {
    // An empty task has no text to label with: keep the generic name
    // the sanitizer gave the checkbox, and leave the item unlabelled
    // rather than wrapping an empty label around it.
    return `${withTaskListClass(openTag)}${input}${renderExportTaskControls(checkbox.rest)}</li>`;
  }
  const labelled = paragraphOpen
    ? `${paragraphOpen}<label>${input}${run}</label></p>${renderExportTaskControls(after)}`
    : `<label>${input}${run}</label>${renderExportTaskControls(after)}`;
  return `${withTaskListClass(openTag)}${labelled}</li>`;
}

/**
 * Export-only task-list pass over already-sanitized HTML: each task
 * item's checkbox is wrapped in a <label> with the item's text (so a
 * screen reader announces the task, not "checklist item"), and the
 * item is marked task-list-item so the standalone document's style
 * hides its bullet. Nested task items are handled by recursing into
 * the remainder after each item's label run.
 */
export function renderExportTaskControls(fragment: string): string {
  let output = '';
  let cursor = 0;
  while (cursor < fragment.length) {
    const start = fragment.indexOf('<', cursor);
    if (start < 0) {
      output += fragment.slice(cursor);
      break;
    }
    output += fragment.slice(cursor, start);
    const end = readTag(fragment, start);
    if (end < 0) {
      output += fragment.slice(start);
      break;
    }
    const raw = fragment.slice(start, end);
    cursor = end;
    const parsed = parseTag(raw);
    if (!parsed || parsed.closing || parsed.tag !== 'li' || !isExportTaskItem(parsed)) {
      output += raw;
      continue;
    }
    const close = findMatchingClose(fragment, end, 'li');
    const inner = fragment.slice(end, close < 0 ? fragment.length : close - '</li>'.length);
    output += renderExportTaskItem(raw, inner);
    cursor = close < 0 ? fragment.length : close;
  }
  return output;
}

/** Hides bullets on exported task items; nothing else in the document uses this class. */
const TASK_LIST_STYLE = 'li.task-list-item{list-style:none}';
/** SHA-256 of TASK_LIST_STYLE, so the policy below admits exactly this style block and no other inline style. */
const TASK_LIST_STYLE_HASH = '1pHkVPtncw7F6yhOKdTSir5nZbAuUGObGXBfxw3zNFs=';

export function standaloneHtml(title: string, fragment: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${TASK_LIST_STYLE_HASH}'; img-src data:; base-uri 'none'; form-action 'none'"><title>${escapeText(title)}</title><style>${TASK_LIST_STYLE}</style></head><body>${fragment}</body></html>\n`;
}
