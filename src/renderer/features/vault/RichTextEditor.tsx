import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { asciiToMathML, findTrailingMathExpression } from '../../../shared/ascii-math';
import { applyAutoCapitalization } from '../../../shared/auto-capitalization';
import { extractPastedImageDescription } from '../../../shared/paste-content';
import { findTypingIssues, type SpellingIssue } from '../../../shared/spelling';
import { sanitizeNoteHtml } from './sanitize-html';
import { detectSmartTrigger } from './smart-formatting';
import InsertImageDialog from './InsertImageDialog';
import InsertLinkDialog from './InsertLinkDialog';

const MATH_TEMPLATES = [
  { label: 'Fraction template', snippet: 'frac(a,b)' },
  { label: 'Square root template', snippet: 'sqrt(x)' },
  { label: 'Power template', snippet: 'x^2' },
  { label: 'Subscript template', snippet: 'x_1' },
  { label: 'Absolute value template', snippet: 'abs(x)' },
  { label: 'Pi', snippet: 'pi' },
  { label: 'Logarithm template', snippet: 'log(x)' },
  { label: 'Scientific notation template', snippet: '1.5e3' },
];

interface Props {
  content: string;
  notePath: string;
  onChange: (content: string) => void;
  /**
   * Store a picture pasted into the note beside it and return its inline
   * reference (the path relative to the note, and its description).
   * Absent, an image paste falls through to the text/HTML handling below
   * — which drops a remote-source picture, as before.
   */
  onPasteImage?: (file: File, description: string | undefined) => Promise<{ src: string; alt: string } | null>;
  /** Capitalize sentence starts and a lone "i" while typing. On by default. */
  autoCapitalization?: boolean;
  /** Underline spelling and grammar issues while typing. On by default. */
  autoSpellCheckWhileTyping?: boolean;
  /** Words the user added to the custom dictionary; never flagged. */
  customDictionary?: string[];
  /** Announce automatic edits, such as a capitalized letter. */
  announce?: (message: string) => void;
}

/**
 * Remove the while-typing issue spans from editor HTML. The spans are
 * display-only: the sanitizer keeps them (span, class, and aria-invalid
 * are all allowed), so they must be stripped before any HTML is saved
 * or compared, or they would be written into the note.
 */
export function stripTypingSpans(html: string): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('span.typing-issue').forEach((span) => {
    span.replaceWith(...Array.from(span.childNodes));
  });
  return template.innerHTML;
}

interface TextSegment {
  node: Text;
  start: number;
  end: number;
}

const BLOCK_SELECTOR = 'p, div, h1, h2, h3, h4, h5, h6, blockquote, li, table';

/**
 * The editor's visible text as one string, with each text node mapped
 * to its range in that string. Code blocks are skipped (they are not
 * prose), and a line break separates text from different blocks so a
 * word cannot merge across a paragraph boundary.
 */
function collectTextSegments(root: HTMLElement): { text: string; segments: TextSegment[] } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const segments: TextSegment[] = [];
  let text = '';
  let lastBlock: Element | null = null;
  let node: Text | null;
  while ((node = walker.nextNode() as Text | null)) {
    if (node.parentElement?.closest('pre, code')) continue;
    const block = node.parentElement?.closest(BLOCK_SELECTOR) ?? root;
    if (lastBlock !== null && block !== lastBlock && text.length > 0) {
      text += '\n';
    }
    lastBlock = block;
    segments.push({ node, start: text.length, end: text.length + node.data.length });
    text += node.data;
  }
  return { text, segments };
}

/** Remove every while-typing span, leaving its text in place. */
function unwrapTypingSpans(root: HTMLElement) {
  root.querySelectorAll('span.typing-issue').forEach((span) => {
    span.replaceWith(...Array.from(span.childNodes));
  });
  root.normalize();
}

interface SavedSelection {
  start: number;
  end: number;
}

/** The selection as offsets into the collected text, or null when it cannot be mapped. */
function saveSelection(root: HTMLElement): SavedSelection | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !root.contains(selection.anchorNode)) return null;
  const { segments } = collectTextSegments(root);
  const toOffset = (node: Node | null, offset: number): number | null => {
    if (!node) return null;
    if (!(node instanceof Text)) return null;
    const segment = segments.find((entry) => entry.node === node);
    return segment ? segment.start + offset : null;
  };
  const start = toOffset(selection.anchorNode, selection.anchorOffset);
  const end = toOffset(selection.focusNode, selection.focusOffset);
  if (start === null || end === null) return null;
  return { start: Math.min(start, end), end: Math.max(start, end) };
}

/** Put the selection back at the saved offsets; a no-op when it cannot be mapped. */
function restoreSelection(root: HTMLElement, saved: SavedSelection | null) {
  if (!saved) return;
  const { segments } = collectTextSegments(root);
  const atOffset = (offset: number): { node: Text; offset: number } | null => {
    const segment = segments.find((entry) => offset >= entry.start && offset <= entry.end);
    return segment ? { node: segment.node, offset: offset - segment.start } : null;
  };
  const start = atOffset(saved.start);
  const end = atOffset(saved.end);
  if (!start || !end) return;
  const range = document.createRange();
  range.setStart(start.node, Math.min(start.offset, start.node.data.length));
  range.setEnd(end.node, Math.min(end.offset, end.node.data.length));
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/**
 * Wrap the issues found in the editor text. Each issue is wrapped in
 * its own span with a wavy underline and aria-invalid, so a screen
 * reader reports it per the user's spelling/grammar settings. An issue
 * that spans more than one text node (a word split by bold or italic
 * mid-word) is skipped here; the on-demand Spelling dialog still
 * catches it.
 */
function applyTypingSpans(root: HTMLElement, issues: SpellingIssue[]) {
  const saved = saveSelection(root);
  unwrapTypingSpans(root);
  const { segments } = collectTextSegments(root);
  const sorted = [...issues].sort((a, b) => b.start - a.start);
  for (const issue of sorted) {
    const segment = segments.find((entry) => issue.start >= entry.start && issue.end <= entry.end);
    if (!segment) continue;
    const node = segment.node;
    const startInNode = issue.start - segment.start;
    const endInNode = issue.end - segment.start;
    const middle = node.splitText(startInNode);
    middle.splitText(endInNode - startInNode);
    const span = document.createElement('span');
    span.className = `typing-issue ${issue.type === 'spelling' ? 'typing-issue-spelling' : 'typing-issue-grammar'}`;
    span.setAttribute('aria-invalid', issue.type);
    middle.parentNode?.insertBefore(span, middle);
    span.appendChild(middle);
  }
  restoreSelection(root, saved);
}

const tools = [
  { label: 'Bold', command: 'bold' },
  { label: 'Italic', command: 'italic' },
  { label: 'Underline', command: 'underline' },
  { label: 'Strikethrough', command: 'strikeThrough' },
  ...Array.from({ length: 6 }, (_, index) => ({ label: `Heading ${index + 1}`, command: `heading${index + 1}` })),
  { label: 'Bulleted list', command: 'insertUnorderedList' },
  { label: 'Numbered list', command: 'insertOrderedList' },
  { label: 'Block quote', command: 'quote' },
  { label: 'Code block', command: 'code' },
  { label: 'Insert link', command: 'link' },
  { label: 'Insert table', command: 'table' },
  { label: 'Insert image', command: 'image' },
  { label: 'Insert checklist task', command: 'task' },
  { label: 'Mathematics', command: 'math' },
];

export default function RichTextEditor({
  content,
  notePath,
  onChange,
  onPasteImage,
  autoCapitalization,
  autoSpellCheckWhileTyping,
  customDictionary,
  announce,
}: Props) {
  const editor = useRef<HTMLDivElement>(null);
  const [activeTool, setActiveTool] = useState(0);
  const [showMath, setShowMath] = useState(false);
  const [showImageDialog, setShowImageDialog] = useState(false);
  const [showLinkDialog, setShowLinkDialog] = useState(false);
  const [linkInitialText, setLinkInitialText] = useState('');
  const savedLinkRange = useRef<Range | null>(null);
  const [mathInput, setMathInput] = useState('');
  const [mathError, setMathError] = useState('');
  const mathInputRef = useRef<HTMLInputElement>(null);
  const savedMathRange = useRef<Range | null>(null);
  const isComposingRef = useRef(false);
  const autoCapitalizationEnabled = autoCapitalization !== false;
  const typingCheckEnabled = autoSpellCheckWhileTyping !== false;
  const safeContent = sanitizeNoteHtml(content, notePath);

  useEffect(() => {
    // Compare without the while-typing spans: they live in the editor
    // DOM only, so the raw innerHTML never equals the stored content
    // while any issue is underlined.
    if (editor.current && stripTypingSpans(editor.current.innerHTML) !== safeContent)
      editor.current.innerHTML = safeContent;
  }, [safeContent]);

  /**
   * Underline spelling and grammar issues while typing. The check is
   * debounced and runs on the editor text; a result computed for older
   * text is dropped, and the next debounced pass covers the new text.
   * Skipped while an IME composition is in progress.
   */
  useEffect(() => {
    if (!typingCheckEnabled) {
      if (editor.current) unwrapTypingSpans(editor.current);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const target = editor.current;
      if (!target || isComposingRef.current) return;
      const checkedText = collectTextSegments(target).text;
      void findTypingIssues(checkedText, customDictionary ?? [], false).then((issues) => {
        if (cancelled || !target.isConnected) return;
        if (collectTextSegments(target).text !== checkedText) return;
        applyTypingSpans(target, issues);
      });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [content, typingCheckEnabled, customDictionary]);

  /** Sanitize the editor DOM without its while-typing spans, which must never be saved. */
  const cleanEditorHtml = (target: HTMLElement): string => {
    const cleanDom = stripTypingSpans(target.innerHTML);
    const next = sanitizeNoteHtml(cleanDom, notePath);
    if (cleanDom !== next) target.innerHTML = next;
    return next;
  };

  /**
   * Capitalize the word at the caret when a typed letter starts a
   * sentence, or when a typed space or punctuation completes a lone
   * "i". The replacement is patched into the text node in place, so
   * the caret never moves. Skipped inside code, and during IME
   * composition.
   */
  const applyRichTextAutoCap = (inputEvent: InputEvent) => {
    if (!autoCapitalizationEnabled || isComposingRef.current) return;
    if (inputEvent.inputType !== 'insertText') return;
    const data = inputEvent.data;
    if (!data || data.length !== 1) return;
    const target = editor.current;
    if (!target) return;
    const selection = window.getSelection();
    if (!selection?.isCollapsed || !(selection.anchorNode instanceof Text)) return;
    const anchor = selection.anchorNode;
    if (anchor.parentElement?.closest('pre, code')) return;
    const block = anchor.parentElement?.closest(BLOCK_SELECTOR) ?? target;
    if (!target.contains(block)) return;
    const blockText = block.textContent ?? '';
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let blockOffset = 0;
    let node: Text | null;
    while ((node = walker.nextNode() as Text | null)) {
      if (node === anchor) {
        blockOffset += selection.anchorOffset;
        break;
      }
      blockOffset += node.data.length;
    }
    const fixed = applyAutoCapitalization(blockText, blockOffset);
    if (!fixed) return;
    const anchorNode = selection.anchorNode;
    const anchorOffset = selection.anchorOffset;
    const patchWalker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let seen = 0;
    let patchNode: Text | null;
    while ((patchNode = patchWalker.nextNode() as Text | null)) {
      if (fixed.changedIndex >= seen && fixed.changedIndex < seen + patchNode.data.length) {
        patchNode.replaceData(fixed.changedIndex - seen, 1, fixed.capitalizedLetter);
        // CharacterData.replaceData pulls a caret sitting right after
        // the replaced character back to the character itself; put it
        // back where it was (the replacement is the same length, so
        // the offset is unchanged). Without this, every following
        // letter lands before the capitalized one.
        const live = window.getSelection();
        if (live?.isCollapsed && live.anchorNode === patchNode && anchorNode === patchNode) {
          live.setPosition(patchNode, anchorOffset);
        }
        announce?.(fixed.capitalizedLetter);
        return;
      }
      seen += patchNode.data.length;
    }
  };

  const saveMathRange = () => {
    const selection = window.getSelection();
    if (selection?.rangeCount && editor.current?.contains(selection.anchorNode)) {
      savedMathRange.current = selection.getRangeAt(0).cloneRange();
    }
  };

  const openMathToolbar = () => {
    saveMathRange();
    setMathInput('');
    setMathError('');
    setShowMath(true);
  };

  useEffect(() => {
    if (showMath) mathInputRef.current?.focus();
  }, [showMath]);

  useEffect(() => {
    const open = () => openMathToolbar();
    window.addEventListener('a11y:open-math-toolbar', open);
    return () => window.removeEventListener('a11y:open-math-toolbar', open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Save the caret or selection, then ask for the link in the dialog. */
  const openLinkDialog = () => {
    const selection = window.getSelection();
    if (selection?.rangeCount && editor.current?.contains(selection.anchorNode)) {
      savedLinkRange.current = selection.getRangeAt(0).cloneRange();
      setLinkInitialText(selection.toString());
    } else {
      savedLinkRange.current = null;
      setLinkInitialText('');
    }
    setShowLinkDialog(true);
  };

  useEffect(() => {
    const open = () => openLinkDialog();
    window.addEventListener('a11y:open-link-dialog', open);
    return () => window.removeEventListener('a11y:open-link-dialog', open);
  }, []);

  const insertMath = () => {
    const mathML = asciiToMathML(mathInput);
    if (!mathML) {
      setMathError('Could not read that math yet. Try something like sqrt(16) or frac(1,2).');
      return;
    }
    const target = editor.current;
    if (!target) return;
    target.focus();
    const selection = window.getSelection();
    if (selection && savedMathRange.current && target.contains(savedMathRange.current.startContainer)) {
      selection.removeAllRanges();
      selection.addRange(savedMathRange.current);
    }
    document.execCommand('insertHTML', false, mathML);
    setShowMath(false);
    setMathError('');
    emitChange();
  };

  const convertTrailingMath = () => {
    const target = editor.current;
    if (!target) return;
    const selection = window.getSelection();
    if (!selection?.isCollapsed || !selection.anchorNode) return;
    const anchor = selection.anchorNode;
    if (!(anchor instanceof Text)) return;
    const container = anchor.parentElement;
    if (container?.closest('math, code, pre')) return;
    const beforeCaret = anchor.textContent?.slice(0, selection.anchorOffset) ?? '';
    const found = findTrailingMathExpression(beforeCaret);
    if (!found) return;
    const mathML = asciiToMathML(found.ascii);
    if (!mathML) return;
    const range = document.createRange();
    range.setStart(anchor, found.start);
    range.setEnd(anchor, selection.anchorOffset);
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand('insertHTML', false, mathML);
    emitChange();
  };

  const activate = (command: string) => {
    const target = editor.current;
    if (!target) return;
    if (command === 'math') {
      openMathToolbar();
      return;
    }
    if (command === 'image') {
      // The image question is asked in the app's own dialog: the native
      // prompt this used to ask with does not work here (Electron does
      // not implement window.prompt), so the toolbar button silently did
      // nothing. Opening the dialog returns focus to the toolbar button
      // when it closes.
      setShowImageDialog(true);
      return;
    }
    if (command === 'link') {
      // The link question is asked in the app's own dialog, for the
      // same reason: the native prompt this used to ask with does not
      // work here, so the toolbar button silently did nothing.
      openLinkDialog();
      return;
    }
    target.focus();
    if (command.startsWith('heading')) {
      document.execCommand('formatBlock', false, `h${command.slice('heading'.length)}`);
    } else if (command === 'quote') {
      document.execCommand('formatBlock', false, 'blockquote');
    } else if (command === 'code') {
      document.execCommand('formatBlock', false, 'pre');
    } else if (command === 'table') {
      document.execCommand(
        'insertHTML',
        false,
        '<table><thead><tr><th scope="col">Column 1</th><th scope="col">Column 2</th></tr></thead><tbody><tr><td></td><td></td></tr></tbody></table>',
      );
    } else if (command === 'task') {
      const id = crypto.randomUUID();
      document.execCommand(
        'insertHTML',
        false,
        `<ul><li data-a11y-task-id="${id}" data-a11y-task-complete="false" data-a11y-task-due="" data-a11y-task-priority="normal">Task</li></ul>`,
      );
    } else {
      document.execCommand(command);
    }
    onChange(cleanEditorHtml(target));
  };

  /** Insert the picture the Insert image dialog asked for, at the end of the note. */
  const insertImage = (source: string, alt: string) => {
    const target = editor.current;
    if (!target) return;
    target.focus();
    const image = document.createElement('img');
    image.setAttribute('src', source);
    image.setAttribute('alt', alt);
    target.append(image);
    onChange(cleanEditorHtml(target));
    setShowImageDialog(false);
  };

  /** Insert the link the Insert link dialog asked for, replacing the selection. */
  const insertLink = (url: string, text: string) => {
    const target = editor.current;
    if (!target) return;
    const range = savedLinkRange.current;
    savedLinkRange.current = null;
    // Close the dialog first: while it is mounted its focus trap pulls
    // focus back inside, so an insert now would run against the dialog's
    // input instead of the editor. Wait until Modal releases its focus
    // trap before returning focus to the editor, as EditorTools does.
    setShowLinkDialog(false);
    requestAnimationFrame(() => {
      if (!target.isConnected) return;
      target.focus();
      const selection = window.getSelection();
      if (selection && range && target.contains(range.startContainer)) {
        selection.removeAllRanges();
        selection.addRange(range);
      }
      const anchor = document.createElement('a');
      anchor.setAttribute('href', url);
      anchor.textContent = text || url;
      document.execCommand('insertHTML', false, anchor.outerHTML);
      emitChange();
    });
  };

  const emitChange = () => {
    if (!editor.current) return;
    onChange(cleanEditorHtml(editor.current));
  };

  /** Focus the editor, moving the caret to the end when it is not inside it. */
  const focusAtEndIfNeeded = () => {
    const target = editor.current;
    if (!target) return;
    target.focus();
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || !target.contains(selection.anchorNode)) {
      const range = document.createRange();
      range.selectNodeContents(target);
      range.collapse(false);
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  };

  useEffect(() => {
    const insertText = (event: Event) => {
      const target = editor.current;
      if (!target) return;
      const text = (event as CustomEvent<{ text?: string }>).detail?.text;
      if (!text) return;
      focusAtEndIfNeeded();
      document.execCommand('insertText', false, text);
      emitChange();
    };
    window.addEventListener('a11y:insert-citation-text', insertText);
    return () => window.removeEventListener('a11y:insert-citation-text', insertText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const insertHtml = (event: Event) => {
      const target = editor.current;
      if (!target) return;
      const html = (event as CustomEvent<{ html?: string }>).detail?.html;
      if (!html) return;
      focusAtEndIfNeeded();
      document.execCommand('insertHTML', false, html);
      emitChange();
    };
    window.addEventListener('a11y:insert-citation-html', insertHtml);
    return () => window.removeEventListener('a11y:insert-citation-html', insertHtml);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const insertFootnote = (event: Event) => {
      const target = editor.current;
      if (!target) return;
      const detail = (
        event as CustomEvent<{ markerHtml?: string; listItemHtml?: string; sectionHtml?: string }>
      ).detail;
      if (!detail?.markerHtml || !detail?.listItemHtml || !detail?.sectionHtml) return;
      focusAtEndIfNeeded();
      document.execCommand('insertHTML', false, detail.markerHtml);
      const existing = target.querySelectorAll('li[id^="fn"]');
      const template = document.createElement('template');
      if (existing.length) {
        template.innerHTML = detail.listItemHtml.trim();
        const item = template.content.firstElementChild;
        if (item) existing[existing.length - 1].after(item);
      } else {
        template.innerHTML = detail.sectionHtml.trim();
        target.append(template.content);
      }
      emitChange();
    };
    window.addEventListener('a11y:insert-citation-footnote', insertFootnote);
    return () => window.removeEventListener('a11y:insert-citation-footnote', insertFootnote);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onEditorKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = editor.current;
    if (!target) return;
    const selection = window.getSelection();
    if (!selection?.isCollapsed || !selection.anchorNode) return;
    const anchor = selection.anchorNode;
    const anchorElement = anchor instanceof Element ? anchor : anchor.parentElement;
    const listItem = anchorElement?.closest('li');

    if (event.key === 'Enter' && listItem && listItem.textContent?.trim() === '') {
      // Second Enter, on the empty item a first Enter created: leave the list.
      event.preventDefault();
      const list = listItem.closest('ol, ul');
      document.execCommand(list?.tagName === 'OL' ? 'insertOrderedList' : 'insertUnorderedList');
      emitChange();
      return;
    }

    if (event.key !== ' ' || listItem) return;
    const block = anchorElement?.closest('p, div, h1, h2, h3, h4, h5, h6, blockquote, pre');
    if (!block || !target.contains(block) || block.tagName === 'PRE') return;
    const beforeRange = document.createRange();
    beforeRange.setStart(block, 0);
    beforeRange.setEnd(selection.anchorNode, selection.anchorOffset);
    const trigger = detectSmartTrigger(beforeRange.toString());
    if (!trigger) return;
    event.preventDefault();
    beforeRange.deleteContents();
    if (trigger.type === 'heading') {
      document.execCommand('formatBlock', false, `h${trigger.level}`);
    } else if (trigger.type === 'ordered') {
      document.execCommand('insertOrderedList');
      const list = selection.anchorNode instanceof Element
        ? selection.anchorNode.closest('ol')
        : selection.anchorNode?.parentElement?.closest('ol');
      if (list && trigger.start !== 1) list.setAttribute('start', String(trigger.start));
    } else if (trigger.type === 'unordered') {
      document.execCommand('insertUnorderedList');
    } else {
      const id = crypto.randomUUID();
      document.execCommand(
        'insertHTML',
        false,
        `<ul><li data-a11y-task-id="${id}" data-a11y-task-complete="${trigger.checked}" data-a11y-task-due="" data-a11y-task-priority="normal"></li></ul>`,
      );
    }
    emitChange();
  };

  const onToolbarKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tools.length - 1
          : (activeTool + offset + tools.length) % tools.length;
    if (!offset && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    setActiveTool(next);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
  };

  return (
    <>
      <div role="toolbar" aria-label="Rich text formatting" onKeyDown={onToolbarKeyDown}>
        {tools.map((tool, index) => (
          <button
            key={tool.command}
            type="button"
            tabIndex={index === activeTool ? 0 : -1}
            onFocus={() => setActiveTool(index)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => activate(tool.command)}
          >
            {tool.label}
          </button>
        ))}
      </div>
      {showImageDialog ? (
        <InsertImageDialog onSubmit={insertImage} onClose={() => setShowImageDialog(false)} />
      ) : null}
      {showLinkDialog ? (
        <InsertLinkDialog
          initialText={linkInitialText}
          onSubmit={insertLink}
          onClose={() => setShowLinkDialog(false)}
        />
      ) : null}
      {showMath ? (
        <div role="group" aria-label="Mathematics toolbar">
          <p>
            Type ASCII math, for example sqrt(16), frac(1,2), x^2, or 1.5e3. It is inserted as
            MathML that screen readers can read.
          </p>
          <label>
            ASCII math
            <input
              ref={mathInputRef}
              value={mathInput}
              onChange={(event) => {
                setMathInput(event.target.value);
                setMathError('');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  insertMath();
                } else if (event.key === 'Escape') {
                  setShowMath(false);
                  editor.current?.focus();
                }
              }}
            />
          </label>
          <div role="toolbar" aria-label="Math templates">
            {MATH_TEMPLATES.map((template) => (
              <button
                key={template.label}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setMathInput((current) => current + template.snippet);
                  setMathError('');
                  mathInputRef.current?.focus();
                }}
              >
                {template.label}
              </button>
            ))}
          </div>
          {mathInput && asciiToMathML(mathInput) ? (
            <div aria-label="Math preview" dangerouslySetInnerHTML={{ __html: asciiToMathML(mathInput) ?? '' }} />
          ) : null}
          {mathError ? (
            <p role="alert">{mathError}</p>
          ) : null}
          <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={insertMath}>
            Insert math
          </button>
          <button
            type="button"
            onClick={() => {
              setShowMath(false);
              editor.current?.focus();
            }}
          >
            Close Mathematics toolbar
          </button>
        </div>
      ) : null}
      <div
        ref={editor}
        role="textbox"
        aria-label="Rich text editor"
        aria-multiline="true"
        aria-required="true"
        className="markdown-editor rich-text-editor"
        data-context="editor-selection"
        data-path={notePath}
        contentEditable
        suppressContentEditableWarning
        onKeyDown={onEditorKeyDown}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={() => {
          isComposingRef.current = false;
        }}
        onInput={(event) => {
          if (!editor.current) return;
          applyRichTextAutoCap(event.nativeEvent as InputEvent);
          convertTrailingMath();
          onChange(cleanEditorHtml(editor.current));
        }}
        onPaste={async (event) => {
          event.preventDefault();
          const clipboard = event.clipboardData;
          // A pasted picture carries its pixels as a file, while the
          // copied HTML only points at the remote original — the
          // sanitizer drops that remote image, so a picture paste used
          // to land nothing at all. Store the picture beside the note
          // and insert it inline instead, keeping the description the
          // source provides (alt text, or its figure's caption).
          const imageFile = Array.from(clipboard.files ?? []).find((file) => file.type.startsWith('image/'));
          if (imageFile && onPasteImage) {
            const description = extractPastedImageDescription(clipboard.getData('text/html'));
            const inserted = await onPasteImage(imageFile, description);
            if (inserted && editor.current) {
              const image = document.createElement('img');
              image.setAttribute('src', inserted.src);
              image.setAttribute('alt', inserted.alt);
              document.execCommand('insertHTML', false, image.outerHTML);
              emitChange();
            }
            return;
          }
          const html = clipboard.getData('text/html');
          const value = html ? sanitizeNoteHtml(html, notePath) : clipboard.getData('text/plain');
          document.execCommand(html ? 'insertHTML' : 'insertText', false, value);
          if (editor.current) onChange(cleanEditorHtml(editor.current));
        }}
      />
    </>
  );
}
