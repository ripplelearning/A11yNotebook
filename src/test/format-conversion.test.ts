import { describe, expect, it } from 'vitest';
import { sanitizeHtmlFragment } from '../../electron/vault/html-sanitize';
import {
  convertNoteContent,
  expandMathSpans,
  formatConversionWarning,
  htmlToMarkdown,
} from '../renderer/features/vault/format-conversion';
import { sanitizeNoteHtml } from '../renderer/features/vault/sanitize-html';

describe('note format conversion', () => {
  it('converts Markdown into sanitized HTML while preserving semantic structure', () => {
    const html = convertNoteContent(
      '# Heading\n\n**Important**\n\n[[Linked note|Link label]]',
      'markdown',
      'html',
      'Notes/Entry.html',
    );
    expect(html).toContain('<h1>Heading</h1>');
    expect(html).toContain('<strong>Important</strong>');
    expect(html).toContain('<a href="#wiki:Linked%20note">Link label</a>');
    expect(html).not.toContain('<script');
  });

  it('converts the supported HTML subset to Markdown and identifies likely losses', () => {
    const markdown = convertNoteContent(
      '<h1>Heading</h1><p><strong>Important</strong></p><script>bad()</script>',
      'html',
      'markdown',
      'Notes/Entry.md',
    );
    expect(markdown).toContain('# Heading');
    expect(markdown).toContain('**Important**');
    expect(markdown).not.toContain('bad()');
    expect(
      formatConversionWarning('<h1 style="color:red">Title</h1><script>bad()</script>', 'html', 'markdown'),
    ).toContain('CSS classes, inline styling');
  });

  it('preserves checklist completion, due dates, and priorities across format conversion', () => {
    const html = convertNoteContent('- [x] Read chapter due:2026-10-05 priority:high', 'markdown', 'html', 'Read.html');
    expect(html).toMatch(/data-a11y-task-complete="true"/);
    expect(html).toMatch(/data-a11y-task-due="2026-10-05"/);
    expect(html).toMatch(/data-a11y-task-priority="high"/);
    expect(html).not.toContain('[x]');
    expect(convertNoteContent(html, 'html', 'markdown', 'Read.md')).toContain(
      '- [x] Read chapter due:2026-10-05 priority:high',
    );
    expect(formatConversionWarning(html, 'html', 'markdown')).toContain('task identities');
  });

  it('renders exported Markdown task lines as enabled checkboxes with matching checked states', () => {
    // Full export chain: the renderer converts Markdown task lines to
    // task list items, and the main-process export sanitizer renders
    // the controls into the standalone HTML.
    const converted = convertNoteContent(
      '- [ ] Buy milk\n- [x] Pay bill',
      'markdown',
      'html',
      'Notes/Tasks.html',
    );
    const exported = sanitizeHtmlFragment(converted, { renderTaskControls: true });
    const template = document.createElement('template');
    template.innerHTML = exported;
    const checkboxes = Array.from(template.content.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0].disabled).toBe(false);
    expect(checkboxes[0].checked).toBe(false);
    expect(checkboxes[1].disabled).toBe(false);
    expect(checkboxes[1].checked).toBe(true);
    expect(template.content.textContent).toContain('Buy milk');
    expect(template.content.textContent).toContain('Pay bill');
    // The exported checkbox toggles in the browser when clicked; the
    // exported copy cannot write back to the library, but the control
    // itself must operate in the page.
    checkboxes[0].click();
    expect(checkboxes[0].checked).toBe(true);
    checkboxes[1].click();
    expect(checkboxes[1].checked).toBe(false);
  });

  it('labels exported Markdown task lines with their text and hides their bullets', () => {
    // 1.9.28 retest item 13, Tristen's exact checklist: the exported
    // checkboxes must read as their task text, not "checklist item",
    // and task items must not carry bullets.
    const converted = convertNoteContent(
      '- [ ] Another task1\n- [ ] Another Task2',
      'markdown',
      'html',
      'Notes/Tasks.html',
    );
    const exported = sanitizeHtmlFragment(converted, { renderTaskControls: true });
    const template = document.createElement('template');
    template.innerHTML = exported;
    const checkboxes = Array.from(template.content.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(checkboxes).toHaveLength(2);
    for (const [index, text] of ['Another task1', 'Another Task2'].entries()) {
      const checkbox = checkboxes[index];
      // The wrapping label is the programmatic association: the
      // checkbox's name is the task text, with no generic aria-label.
      expect(checkbox.getAttribute('aria-label')).toBeNull();
      expect(checkbox.closest('label')?.textContent).toBe(text);
      expect(checkbox.closest('li')?.classList.contains('task-list-item')).toBe(true);
    }
    // Clicking the label text toggles the checkbox in the browser.
    const firstLabel = checkboxes[0].closest('label');
    expect(firstLabel).not.toBeNull();
    firstLabel!.click();
    expect(checkboxes[0].checked).toBe(true);
  });

  it('normalizes MM/DD/YYYY task dates to YYYY-MM-DD storage on conversion', () => {
    const html = convertNoteContent(
      '- [x] Read chapter due:10/05/2026 remind:10/05/2026 09:30 priority:high',
      'markdown',
      'html',
      'Read.html',
    );
    expect(html).toMatch(/data-a11y-task-due="2026-10-05"/);
    expect(html).toMatch(/data-a11y-task-remind="2026-10-05 09:30"/);
    expect(html).not.toContain('10/05/2026');
  });

  it('escapes backslashes in plain HTML text when converting to Markdown', () => {
    const markdown = convertNoteContent('<p>Folder \\path\\file</p>', 'html', 'markdown', 'Notes/Entry.md');
    expect(markdown).toBe('Folder \\\\path\\\\file');
  });

  it('preserves stable task IDs and reminders through a Markdown/HTML round trip', () => {
    const source = '- [ ] Read remind:2026-10-05 09:30 <!-- a11y-task-id:stable-task-1234 -->';
    const html = convertNoteContent(source, 'markdown', 'html', 'Read.html');
    expect(html).toContain('data-a11y-task-id="stable-task-1234"');
    expect(html).toContain('data-a11y-task-remind="2026-10-05 09:30"');
    expect(convertNoteContent(html, 'html', 'markdown', 'Read.md')).toContain(source);
    expect(formatConversionWarning(source, 'markdown', 'html')).toContain(
      'task identities are copied',
    );
  });

  it('uses a longer code fence when code contains backticks and preserves backslashes', () => {
    const markdown = convertNoteContent('<p><code>path\\with `ticks`</code></p>', 'html', 'markdown', 'Notes/Entry.md');
    expect(markdown).toBe('`` path\\with `ticks` ``');
  });

  it('warns that conversion keeps a sibling copy and may not preserve unsupported syntax', () => {
    const warning = formatConversionWarning('<custom-widget>data</custom-widget>', 'html', 'markdown');
    expect(warning).toContain('sibling copy');
    expect(warning).toContain('original');
    expect(warning).toMatch(/unsupported formatting/i);
  });

  it('removes form controls instead of injecting unlabeled controls into rendered notes', () => {
    const safe = sanitizeNoteHtml('<form><label>Input <input value="unsafe"></label><button>Run</button></form>');
    expect(safe).not.toMatch(/<(?:form|input|button)\b/i);
    expect(safe).toContain('Input');
  });

  it('keeps MathML and its alttext through renderer sanitization', () => {
    const safe = sanitizeNoteHtml('<p><math alttext="sqrt(16)"><msqrt><mn>16</mn></msqrt></math></p>');
    expect(safe).toContain('<math alttext="sqrt(16)">');
    expect(safe).toContain('<msqrt>');
  });

  it('round-trips math through Markdown as a math code span', () => {
    const markdown = htmlToMarkdown('<p><math alttext="sqrt(16)"><msqrt><mn>16</mn></msqrt></math></p>');
    expect(markdown).toBe('`math:sqrt(16)`');
    expect(expandMathSpans('<p><code>math:sqrt(16)</code></p>')).toContain('<math alttext="sqrt(16)">');
    expect(expandMathSpans('<p><code>math:broken(</code></p>')).toContain('<code>math:broken(</code>');
  });

  it('preserves documented task metadata through sanitization', () => {
    const safe = sanitizeNoteHtml(
      '<ul><li data-a11y-task-id="task-1234" data-a11y-task-complete="false" data-a11y-task-due="2026-10-05" onclick="run()">Task</li></ul>',
      'Notes/Tasks.html',
    );
    expect(safe).toContain('data-a11y-task-id="task-1234"');
    expect(safe).toContain('data-a11y-task-complete="false"');
    expect(safe).not.toContain('onclick');
  });

  it('renders Markdown footnotes as a superscript link plus a notes section', () => {
    const html = convertNoteContent(
      'A claim.[^1]\n\n[^1]: Alex Rivera, *Accessible Design* (Open Press, 2024).',
      'markdown',
      'html',
      'Notes/Entry.html',
    );
    expect(html).toContain('footnote-ref');
    expect(html).toContain('href="#fn1"');
    expect(html).toContain('footnotes-list');
    expect(html).toContain('Alex Rivera');
    expect(html).not.toContain('[^1]');
  });

  it('round-trips rendered footnotes back to Markdown definitions', () => {
    const html = convertNoteContent(
      'A claim.[^1]\n\n[^1]: Alex Rivera, *Accessible Design* (Open Press, 2024).',
      'markdown',
      'html',
      'Notes/Entry.html',
    );
    const markdown = convertNoteContent(html, 'html', 'markdown', 'Notes/Entry.md');
    // The converter escapes punctuation in text, as it does for all HTML
    // text; the escaped form renders identically and parses back as a
    // footnote marker and definition.
    expect(markdown).toContain('A claim\\.[^1]');
    expect(markdown).toContain('[^1]: Alex Rivera, *Accessible Design* \\(Open Press, 2024\\)\\.');
    expect(markdown).not.toContain('footnote-backref');
  });
});
