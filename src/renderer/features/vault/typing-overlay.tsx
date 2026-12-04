import type { SpellingIssue } from '../../../shared/spelling';

export interface TypingSelection {
  start: number;
  end: number;
}

export interface MirrorSegment {
  text: string;
  issueType: SpellingIssue['type'] | null;
  selected: boolean;
}

/**
 * Split text into render segments from the issue ranges and the
 * selection. Pure and unit-testable; the mirror renders one span per
 * segment, so a word that is both an issue and selected keeps its
 * underline and its selection background.
 */
export function mirrorSegments(
  text: string,
  issues: SpellingIssue[],
  selection: TypingSelection | null,
): MirrorSegment[] {
  const bounds = new Set<number>([0, text.length]);
  for (const issue of issues) {
    bounds.add(Math.max(0, issue.start));
    bounds.add(Math.min(text.length, issue.end));
  }
  if (selection) {
    bounds.add(Math.max(0, selection.start));
    bounds.add(Math.min(text.length, selection.end));
  }
  const points = [...bounds].sort((a, b) => a - b);
  const segments: MirrorSegment[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (end <= start) continue;
    const issue = issues.find((entry) => start >= entry.start && end <= entry.end);
    segments.push({
      text: text.slice(start, end),
      issueType: issue?.type ?? null,
      selected: selection !== null && start >= selection.start && end <= selection.end,
    });
  }
  return segments;
}

interface TypingOverlayProps {
  mirrorRef: { current: HTMLDivElement | null };
  text: string;
  issues: SpellingIssue[];
  selection: TypingSelection | null;
}

/**
 * The visible text behind a transparent textarea. It renders the same
 * text the textarea holds, with while-typing issues underlined and the
 * selection highlighted, so the textarea itself can stay transparent
 * (a native textarea cannot underline part of its text). Hidden from
 * assistive technology: the textarea is the accessible element, and
 * the mirror is a visual duplicate of it.
 */
export default function TypingOverlay({ mirrorRef, text, issues, selection }: TypingOverlayProps) {
  const segments = mirrorSegments(text, issues, selection);
  return (
    <div
      ref={(element) => {
        mirrorRef.current = element;
      }}
      aria-hidden="true"
      className="typing-overlay-mirror"
    >
      {segments.map((segment, index) => {
        const className = [
          segment.issueType === 'spelling' ? 'typing-issue-spelling' : '',
          segment.issueType === 'grammar' ? 'typing-issue-grammar' : '',
          segment.selected ? 'typing-overlay-selection' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return className ? (
          <span key={index} className={className}>
            {segment.text}
          </span>
        ) : (
          <span key={index}>{segment.text}</span>
        );
      })}
    </div>
  );
}
