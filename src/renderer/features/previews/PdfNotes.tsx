import { useEffect, useRef, useState, type RefObject } from 'react';
import type { PdfAnnotation, PdfAnnotationTarget } from '../../../shared/pdf-annotation';
import { formatPdfNotesExport } from '../../../shared/pdf-annotation-export';
import type { PdfDocument, PdfPage } from '../../pdf-semantic';
import PdfNoteDialog, { type PdfNoteValues } from './PdfNoteDialog';
import PdfQuoteDialog from './PdfQuoteDialog';
import PdfLocationDialog from './PdfLocationDialog';
import { createPdfHighlightLayer } from './PdfHighlightLayer';
import {
  groupedPdfSelection,
  pdfSelectionCoordinateRoundtrip,
  semanticPdfRange,
  type PdfSelectionRange,
} from './pdf-note-selection';

type Resolution = Awaited<ReturnType<PdfDocument['resolveAnnotationAnchor']>>;
type ResolvedNote = { note: PdfAnnotation; resolutions: Resolution[] };
let activePdfReader: HTMLElement | null = null;
type PdfCommandDetail = { path?: string; range?: Range; element?: HTMLElement };
function isLocated(resolution: Resolution): resolution is Extract<Resolution, { offset: number }> & { length: number } {
  return (
    'offset' in resolution &&
    Number.isSafeInteger(resolution.offset) &&
    resolution.offset >= 0 &&
    resolution.classification !== 'ambiguous' &&
    typeof resolution.length === 'number' &&
    Number.isSafeInteger(resolution.length) &&
    resolution.length > 0
  );
}

export interface PdfRenderedPage {
  page: PdfPage;
  scale: number;
  rotation: number;
}

export default function PdfNotes({
  document: pdf,
  path,
  loadedPages,
  pageCount,
  continuous,
  readerRef,
  visualRef,
  semanticRef,
  rendered,
  onNavigate,
}: {
  document: PdfDocument;
  path: string;
  loadedPages: number;
  /** Total pages in the document; in continuous view every page is a selection layer. */
  pageCount?: number;
  /** Continuous view shows every page at once, so selections and highlights resolve per page. */
  continuous?: boolean;
  readerRef: RefObject<HTMLElement>;
  visualRef: RefObject<HTMLDivElement>;
  semanticRef: RefObject<HTMLDivElement>;
  rendered: PdfRenderedPage | null;
  /** Jump to a note's spot in the PDF text; true when focus and selection landed there. */
  onNavigate: (page: number, offset: number, length: number) => Promise<boolean>;
}) {
  const [notes, setNotes] = useState<ResolvedNote[]>([]);
  const [targets, setTargets] = useState<PdfAnnotationTarget[] | null>(null);
  const [spanStart, setSpanStart] = useState<{ page: number; start: number } | null>(null);
  const [reanchorNote, setReanchorNote] = useState<PdfAnnotation | null>(null);
  const [quoteDialog, setQuoteDialog] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [notesLoaded, setNotesLoaded] = useState(false);
  const [focusNote, setFocusNote] = useState<string | null>(null);
  const controls = useRef(new Map<string, HTMLButtonElement>());
  const createButton = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const activeDocument = useRef({ pdf, path, disposed: false });
  activeDocument.current.pdf = pdf;
  activeDocument.current.path = path;
  const isCurrentDocument = () =>
    !activeDocument.current.disposed && activeDocument.current.pdf === pdf && activeDocument.current.path === path;
  const operation = useRef(false);
  const currentSemantic = useRef<Element | null>(null);
  const selectedRange = useRef<Range | null>(null);
  useEffect(() => {
    selectedRange.current = null;
    currentSemantic.current = null;
  }, [rendered, pdf, path]);
  useEffect(() => {
    const reader = readerRef.current;
    return () => {
      if (activePdfReader === reader) activePdfReader = null;
    };
  }, [readerRef]);
  const resolveNote = async (note: PdfAnnotation): Promise<ResolvedNote> => ({
    note,
    resolutions: await Promise.all(
      [note.target, ...(note.targets ?? [])].map((target) => pdf.resolveAnnotationAnchor(target)),
    ),
  });

  useEffect(() => {
    const version = ++generation.current;
    const documentState = activeDocument.current;
    documentState.disposed = false;
    setNotes([]);
    setSpanStart(null);
    setNotesLoaded(false);
    void window.a11yNotebook?.vault
      ?.listPdfAnnotations?.(path)
      .then(async (stored) =>
        version !== generation.current
          ? []
          : Promise.all(
              stored.map(async (note) => ({
                note,
                resolutions: await Promise.all(
                  [note.target, ...(note.targets ?? [])].map((target) => pdf.resolveAnnotationAnchor(target)),
                ),
              })),
            ),
      )
      .then((resolved) => {
        if (version === generation.current) {
          setNotes(resolved);
          setNotesLoaded(true);
        }
      })
      .catch(() => {
        if (version === generation.current) {
          setError('Could not load PDF notes.');
          setNotesLoaded(true);
        }
      });
    return () => {
      generation.current += 1;
      documentState.disposed = true;
    };
  }, [pdf, path]);

  useEffect(() => {
    if (!focusNote || targets) return;
    (controls.current.get(focusNote) ?? createButton.current)?.focus();
    setFocusNote(null);
  }, [focusNote, targets, notes]);

  const begin = async (ranges: PdfSelectionRange[]) => {
    if (!isCurrentDocument()) return;
    const version = generation.current;
    setError('');
    try {
      const anchors = await Promise.all(
        ranges.map(async (range) => {
          const page = await pdf.getPage(range.page);
          if (
            rendered?.page.pageNum === range.page &&
            pdfSelectionCoordinateRoundtrip(page, range.start, range.length, rendered.scale, rendered.rotation) ===
              'approximate' &&
            version === generation.current
          ) {
            setMessage('Visual coordinate mapping is approximate. The exact canonical text selection is preserved.');
          }
          return page.createAnnotationAnchor(range.start, range.length);
        }),
      );
      if (version === generation.current) {
        setQuoteDialog(false);
        setTargets(anchors);
      }
    } catch {
      if (version === generation.current) {
        setError('This selection cannot be annotated. Choose a shorter quotation.');
        setReanchorNote(null);
      }
    }
  };
  /**
   * Selection layers for groupedPdfSelection. In paginated view only the
   * rendered page exists, so the container itself is its layer. In
   * continuous view every page has its own wrapper, so a selection on
   * any page — including one drag across pages — resolves to the right
   * page with the right offsets (offsets restart at zero per page).
   */
  const selectionLayers = (ref: RefObject<HTMLDivElement>): Array<{ page: number; element: HTMLElement }> => {
    const total = pageCount ?? loadedPages;
    const layers: Array<{ page: number; element: HTMLElement }> = [];
    for (let pageNumber = 1; pageNumber <= total; pageNumber += 1) {
      const wrapper = ref.current?.querySelector<HTMLElement>(`[data-pdf-page="${pageNumber}"]`);
      if (wrapper) layers.push({ page: pageNumber, element: wrapper });
      else if (rendered && pageNumber === rendered.page.pageNum && ref.current)
        layers.push({ page: pageNumber, element: ref.current });
    }
    return layers;
  };

  /** The page a focused or selected element belongs to, from its page wrapper. */
  const pageOfElement = (element: Element | null | undefined): number | null => {
    const wrapper = element?.closest?.('[data-pdf-page]');
    const page = wrapper?.getAttribute('data-pdf-page');
    const parsed = page === null || page === undefined ? Number.NaN : Number(page);
    return Number.isInteger(parsed) ? parsed : null;
  };

  const currentSelectionRange = (): PdfSelectionRange | null => {
    if (!rendered || !visualRef.current || !semanticRef.current) return null;
    const visualRanges = groupedPdfSelection(window.getSelection(), selectionLayers(visualRef));
    const ranges = visualRanges.length
      ? visualRanges
      : groupedPdfSelection(window.getSelection(), selectionLayers(semanticRef));
    return ranges[0] ?? null;
  };

  const createSelection = (range?: Range) => {
    if (!isCurrentDocument() || !notesLoaded || !rendered || !visualRef.current || !semanticRef.current) return;
    const visualRanges = groupedPdfSelection(range ?? window.getSelection(), selectionLayers(visualRef));
    const ranges = visualRanges.length
      ? visualRanges
      : groupedPdfSelection(range ?? window.getSelection(), selectionLayers(semanticRef));
    if (ranges.length) void begin(ranges);
    else setQuoteDialog(true);
  };

  // Cross-page notes: the reader shows one page at a time, so a passage
  // spanning pages is captured in two steps — mark where it starts on
  // one page, turn to where it ends, and finish. The result is one
  // grouped note with a target per page, which the store already
  // supports; whole pages between the two marks are included in full.
  const MAX_SPAN_PAGES = 500;
  const startSpan = () => {
    if (!isCurrentDocument() || !notesLoaded || !rendered) return;
    setReanchorNote(null);
    const range = currentSelectionRange();
    if (!range) {
      setError('Select the first words of the passage on this page, then start the cross-page note.');
      return;
    }
    setError('');
    setSpanStart({ page: range.page, start: range.start });
    setMessage(
      `Note selection started on page ${range.page}. Turn to the last page of the passage, select its final words, then finish the cross-page note.`,
    );
  };

  const finishSpan = async () => {
    if (!isCurrentDocument() || !notesLoaded || !rendered || !spanStart) return;
    const range = currentSelectionRange();
    if (!range) {
      setError('Select the final words of the passage on this page, then finish the cross-page note.');
      return;
    }
    if (range.page < spanStart.page) {
      setError(`The finishing page must come after page ${spanStart.page}.`);
      return;
    }
    if (range.page - spanStart.page + 1 > MAX_SPAN_PAGES) {
      setError(`A cross-page note can span at most ${MAX_SPAN_PAGES} pages.`);
      return;
    }
    try {
      const ranges: PdfSelectionRange[] = [];
      if (range.page === spanStart.page) {
        const length = range.start + range.length - spanStart.start;
        if (length <= 0) {
          setError('The finishing selection must come after the starting selection on this page.');
          return;
        }
        ranges.push({ page: spanStart.page, start: spanStart.start, length });
      } else {
        const firstPage = await pdf.getPage(spanStart.page);
        ranges.push({
          page: spanStart.page,
          start: spanStart.start,
          length: firstPage.textModel.fullText.length - spanStart.start,
        });
        for (let pageNumber = spanStart.page + 1; pageNumber < range.page; pageNumber += 1) {
          const page = await pdf.getPage(pageNumber);
          if (page.textModel.fullText.length)
            ranges.push({ page: pageNumber, start: 0, length: page.textModel.fullText.length });
        }
        ranges.push({ page: range.page, start: 0, length: range.start + range.length });
      }
      setSpanStart(null);
      setMessage('');
      await begin(ranges);
    } catch {
      setError('That cross-page selection could not be read. Select the passage again.');
    }
  };

  useEffect(() => {
    const reader = readerRef.current;
    if (!reader) return;
    const remember = (event: FocusEvent) => {
      activePdfReader = reader;
      if (event.target instanceof Element && semanticRef.current?.contains(event.target))
        currentSemantic.current = event.target;
    };
    const rememberSelection = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (reader.contains(range.startContainer) && reader.contains(range.endContainer)) {
        selectedRange.current = range.cloneRange();
        activePdfReader = reader;
      }
    };
    const ownsEvent = (event: Event) => {
      const detail = event instanceof CustomEvent ? (event.detail as PdfCommandDetail | undefined) : undefined;
      if (detail?.path) return detail.path === path;
      if (detail?.element) return reader.contains(detail.element);
      if (detail?.range)
        return reader.contains(detail.range.startContainer) && reader.contains(detail.range.endContainer);
      const focusedReader = window.document.activeElement?.closest('[data-context="pdf-selection"]');
      if (focusedReader && focusedReader !== reader) return false;
      return (
        reader.contains(window.document.activeElement) ||
        activePdfReader === reader ||
        Boolean(window.getSelection()?.anchorNode && reader.contains(window.getSelection()!.anchorNode))
      );
    };
    const selection = (event: Event) => {
      if (event.defaultPrevented || !ownsEvent(event) || targets || quoteDialog) return;
      setReanchorNote(null);
      const detail = event instanceof CustomEvent ? (event.detail as PdfCommandDetail | undefined) : undefined;
      const current = window.getSelection();
      if (detail?.range && current) {
        current.removeAllRanges();
        current.addRange(detail.range.cloneRange());
        rememberSelection();
      }
      createSelection(
        detail?.range ??
          (current && !current.isCollapsed && current.rangeCount
            ? current.getRangeAt(0)
            : (selectedRange.current ?? undefined)),
      );
    };
    const semantic = (event: Event) => {
      if (
        event.defaultPrevented ||
        !ownsEvent(event) ||
        !notesLoaded ||
        targets ||
        quoteDialog ||
        !rendered ||
        !semanticRef.current
      )
        return;
      const detail = event instanceof CustomEvent ? (event.detail as PdfCommandDetail | undefined) : undefined;
      setReanchorNote(null);
      const target =
        detail?.element ??
        (semanticRef.current.contains(window.document.activeElement)
          ? window.document.activeElement
          : currentSemantic.current);
      const range = semanticPdfRange(
        target,
        semanticRef.current,
        pageOfElement(target instanceof Element ? target : null) ?? rendered.page.pageNum,
      );
      if (range) void begin([range]);
      else setError('Focus a paragraph, heading, or table cell in the accessible page text first.');
    };
    reader.addEventListener('focusin', remember);
    window.document.addEventListener('selectionchange', rememberSelection);
    window.addEventListener('annotate-pdf-selection', selection);
    window.addEventListener('annotate-current-semantic-element', semantic);
    return () => {
      reader.removeEventListener('focusin', remember);
      window.document.removeEventListener('selectionchange', rememberSelection);
      window.removeEventListener('annotate-pdf-selection', selection);
      window.removeEventListener('annotate-current-semantic-element', semantic);
    };
  });

  useEffect(() => {
    if (!rendered || !visualRef.current) return;
    const highlights = notes.flatMap(({ note, resolutions }) =>
      resolutions.flatMap((resolution) =>
        isLocated(resolution) && resolution.verification === 'verified' && resolution.page === rendered.page.pageNum
          ? [{ offset: resolution.offset, length: resolution.length, color: note.color }]
          : [],
      ),
    );
    const overlay = createPdfHighlightLayer(rendered.page, rendered.scale, rendered.rotation, highlights);
    // In continuous view the overlay belongs inside the current page's
    // wrapper, where its page-relative geometry lines up; the container
    // itself would offset it by the page's position in the document.
    const host =
      visualRef.current.querySelector<HTMLElement>(`[data-pdf-page="${rendered.page.pageNum}"]`) ?? visualRef.current;
    host.append(overlay);
    return () => {
      overlay.remove();
    };
  }, [notes, rendered, visualRef]);

  // In-text note buttons: one "Note1", "Note2", … button at the place of
  // each annotation located on the current page, inserted into the
  // accessible page text just before the span holding the annotation's
  // start. The button is a sibling of the text span, never inside it, so
  // it cannot change canonical selection offsets. Activating it moves
  // focus to that note's control in the "Annotations" list below.
  // The reader replaces the semantic DOM on every page render, so the
  // buttons are re-inserted whenever the notes or the rendered page
  // change, and removed on cleanup. Numbering follows the note's position
  // in the list, so "Note2" always means the second saved note; a note
  // with no unique location has no place in the text and gets no button.
  useEffect(() => {
    const semantic = semanticRef.current;
    if (!semantic || !rendered) return;
    const inserted: HTMLButtonElement[] = [];
    const placed = new Set<string>();
    notes.forEach((item, index) => {
      if (placed.has(item.note.id)) return;
      const resolution = item.resolutions.find(
        (candidate) => isLocated(candidate) && candidate.page === rendered.page.pageNum,
      );
      if (!resolution || !isLocated(resolution)) return;
      const span = Array.from(semantic.querySelectorAll<HTMLElement>('[data-start-offset]')).find(
        (candidate) =>
          Number(candidate.dataset.startOffset) <= resolution.offset &&
          Number(candidate.dataset.endOffset) > resolution.offset,
      );
      if (!span?.parentElement) return;
      placed.add(item.note.id);
      const button = window.document.createElement('button');
      button.type = 'button';
      button.className = 'pdf-note-marker';
      button.dataset.pdfNoteButton = item.note.id;
      button.textContent = `Note${index + 1}`;
      button.addEventListener('click', () => setFocusNote(item.note.id));
      span.parentElement.insertBefore(button, span);
      inserted.push(button);
    });
    return () => {
      for (const button of inserted) button.remove();
    };
  }, [notes, rendered, semanticRef]);

  const reconfirm = async () => {
    if (!isCurrentDocument() || !reanchorNote || !targets || operation.current) return;
    operation.current = true;
    const version = generation.current;
    setError('');
    try {
      const confirmedTargets = targets.map((target) => ({ ...target, manuallyConfirmed: true }));
      const updated = await window.a11yNotebook!.vault.updatePdfAnnotation(path, reanchorNote.id, {
        target: confirmedTargets[0],
        targets: confirmedTargets.slice(1),
      });
      if (version !== generation.current) return;
      const resolved = await resolveNote(updated);
      if (version !== generation.current) return;
      setNotes((previous) => previous.map((item) => (item.note.id === updated.id ? resolved : item)));
      setTargets(null);
      setReanchorNote(null);
      setMessage('Existing PDF note location reconfirmed.');
      setFocusNote(updated.id);
    } finally {
      operation.current = false;
    }
  };

  const save = async (values: PdfNoteValues) => {
    if (!isCurrentDocument() || !targets || operation.current) return;
    operation.current = true;
    const version = generation.current;
    setError('');
    try {
      const confirmedTargets = targets.map((target) => ({ ...target, manuallyConfirmed: true }));
      const note = await window.a11yNotebook!.vault.addPdfAnnotation({
        path,
        target: confirmedTargets[0],
        ...(confirmedTargets.length > 1 ? { targets: confirmedTargets.slice(1) } : {}),
        ...values,
      });
      if (version !== generation.current) return;
      const resolved = await resolveNote(note);
      if (version !== generation.current) return;
      setNotes((previous) => [...previous, resolved]);
      setTargets(null);
      setMessage('PDF note saved.');
      setFocusNote(note.id);
    } finally {
      operation.current = false;
    }
  };
  const remove = async (note: PdfAnnotation) => {
    if (!isCurrentDocument() || operation.current) return;
    operation.current = true;
    setBusy(true);
    setError('');
    const version = generation.current;
    try {
      await window.a11yNotebook!.vault.deletePdfAnnotation(path, note.id);
      if (version !== generation.current) return;
      setNotes((previous) => previous.filter((item) => item.note.id !== note.id));
      setMessage('PDF note deleted.');
      setFocusNote(notes.find((item) => item.note.id !== note.id)?.note.id ?? 'create-note');
    } catch {
      if (version === generation.current) setError('Could not delete PDF note.');
    } finally {
      operation.current = false;
      if (version === generation.current) setBusy(false);
    }
  };
  const verify = async ({ note, resolutions }: ResolvedNote) => {
    if (!isCurrentDocument() || operation.current || resolutions.some((resolution) => !isLocated(resolution))) return;
    operation.current = true;
    setBusy(true);
    setError('');
    const version = generation.current;
    try {
      const anchors = await Promise.all(
        resolutions.map(async (resolution) => {
          if (!isLocated(resolution)) throw new Error('Unresolved');
          return {
            ...(await pdf.getPage(resolution.page)).createAnnotationAnchor(resolution.offset, resolution.length),
            verification: 'verified' as const,
            manuallyConfirmed: true,
          };
        }),
      );
      if (version !== generation.current || !isCurrentDocument()) return;
      const updated = await window.a11yNotebook!.vault.updatePdfAnnotation(path, note.id, {
        target: anchors[0],
        ...(anchors.length > 1 ? { targets: anchors.slice(1) } : {}),
      });
      if (version !== generation.current) return;
      const resolved = await resolveNote(updated);
      if (version !== generation.current) return;
      setNotes((previous) => previous.map((item) => (item.note.id === note.id ? resolved : item)));
      setMessage('PDF note location manually verified.');
    } catch {
      if (version === generation.current) setError('Could not verify PDF note.');
    } finally {
      operation.current = false;
      if (version === generation.current) setBusy(false);
    }
  };

  const copyNotesToClipboard = async () => {
    if (!isCurrentDocument() || operation.current) return;
    const items = notes.map(({ note, resolutions }) => ({
      note,
      status: resolutions.some((resolution) => !isLocated(resolution))
        ? 'Orphaned or ambiguous: no unique location found in the current document.'
        : [...new Set(resolutions.map((resolution) => resolution.classification))].join(', '),
    }));
    try {
      await navigator.clipboard.writeText(formatPdfNotesExport(path, items));
      setMessage(`Copied ${notes.length} PDF note${notes.length === 1 ? '' : 's'} to the clipboard.`);
    } catch {
      setError('Could not copy PDF notes to the clipboard.');
    }
  };

  return (
    <section aria-label="PDF notes" className="pdf-notes">
      <button
        ref={createButton}
        type="button"
        onClick={() => {
          setReanchorNote(null);
          createSelection();
        }}
        disabled={!rendered || !notesLoaded}
      >
        Create PDF note
      </button>
      <button type="button" disabled={!notesLoaded || notes.length === 0} onClick={() => void copyNotesToClipboard()}>
        Copy notes to clipboard
      </button>
      <button
        type="button"
        disabled={!notesLoaded || !loadedPages}
        onClick={() => {
          setReanchorNote(null);
          setQuoteDialog(true);
        }}
      >
        Annotate a quote
      </button>
      <button
        type="button"
        disabled={!rendered || !notesLoaded}
        onClick={() => {
          if (!rendered || !semanticRef.current) return;
          setReanchorNote(null);
          const range = semanticPdfRange(
            currentSemantic.current,
            semanticRef.current,
            pageOfElement(currentSemantic.current) ?? rendered.page.pageNum,
          );
          if (range) void begin([range]);
          else setError('Focus a paragraph, heading, or table cell in the accessible page text first.');
        }}
      >
        Annotate current semantic element
      </button>
      {spanStart ? (
        <>
          <button type="button" disabled={!rendered || !notesLoaded} onClick={() => void finishSpan()}>
            Finish cross-page note on this page
          </button>
          <button
            type="button"
            onClick={() => {
              setSpanStart(null);
              setMessage('');
            }}
          >
            Cancel cross-page note
          </button>
        </>
      ) : (
        <button type="button" disabled={!rendered || !notesLoaded} onClick={startSpan}>
          Start cross-page note
        </button>
      )}
      <p className="pdf-note-instructions">
        {continuous
          ? 'All pages are shown as one continuous document. Select text on any page to annotate it, or select a passage spanning pages in one drag.'
          : 'Select text, focus an accessible paragraph, heading or cell, or create a note by finding a quotation. Only one PDF page is displayed at a time; for a passage that spans pages, start a cross-page note on the first page and finish it on the last.'}
      </p>
      {rendered && notesLoaded
        ? (() => {
            const pageNotes = notes.filter(({ resolutions }) =>
              resolutions.some((resolution) => isLocated(resolution) && resolution.page === rendered.page.pageNum),
            );
            return pageNotes.length ? (
              <p>
                {pageNotes.length} note{pageNotes.length === 1 ? '' : 's'} on page {rendered.page.pageNum}.{' '}
                <button type="button" onClick={() => setFocusNote(pageNotes[0].note.id)}>
                  Go to first note on this page
                </button>
              </p>
            ) : null;
          })()
        : null}
      <p role="status">{message}</p>
      {error ? <p role="alert">{error}</p> : null}
      {notes.length ? (
        <>
          <h4 id="pdf-annotations-heading">Annotations</h4>
          <ul className="plain-list" role="list" aria-labelledby="pdf-annotations-heading">
            {notes.map((item) => {
              const { note, resolutions } = item;
              const orphaned = resolutions.some((resolution) => !isLocated(resolution));
              const unverified = resolutions.some((resolution) => resolution.verification !== 'verified');
              const uncertain = resolutions.some((resolution) => resolution.confidence !== 'certain');
              return (
                <li key={note.id}>
                  <button
                    type="button"
                    ref={(element) => {
                      if (element) controls.current.set(note.id, element);
                      else controls.current.delete(note.id);
                    }}
                    onClick={async () => {
                      const index = resolutions.findIndex(isLocated);
                      const resolution = resolutions[index];
                      if (resolution && isLocated(resolution)) {
                        const landed = await onNavigate(resolution.page, resolution.offset, resolution.length);
                        setMessage(
                          landed
                            ? `Jumped to annotation: ${note.label || 'PDF note'}.`
                            : 'That annotation could not be located in the PDF text.',
                        );
                      } else setMessage('This note has no unique location. Review its original quotation below.');
                    }}
                  >
                    {note.label || 'PDF note'} — {note.color === 'none' ? 'outline only' : note.color}, page{' '}
                    {note.target.page}
                  </button>
                  <p>
                    Location: {[...new Set(resolutions.map((resolution) => resolution.classification))].join(', ')}.{' '}
                    Confidence: {[...new Set(resolutions.map((resolution) => resolution.confidence))].join(', ')}.{' '}
                    Verification:{' '}
                    {[...new Set(resolutions.map((resolution) => resolution.verification ?? 'unverified'))].join(', ')}.
                  </p>
                  {note.comment ? <p className="pdf-note-comment">{note.comment}</p> : null}
                  {orphaned || unverified || uncertain ? (
                    <div className="pdf-note-warning">
                      <p>
                        {orphaned
                          ? 'Orphaned or ambiguous note: no unique location found.'
                          : unverified
                            ? 'Unverified note: reconfirm the location before highlighting.'
                            : 'Location has probable or uncertain confidence. Review it before relying on the highlight.'}
                      </p>
                      <blockquote>
                        {[note.target, ...(note.targets ?? [])].map((target) => target.exactQuote).join('\n')}
                      </blockquote>
                      <p>
                        {resolutions
                          .map((resolution) => resolution.reason)
                          .filter(Boolean)
                          .join(' ') || 'The stored quotation needs review.'}
                      </p>
                      {!orphaned ? (
                        <button type="button" disabled={busy} onClick={() => void verify(item)}>
                          Verify location for {note.label || 'PDF note'}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={busy || !rendered}
                        onClick={() => {
                          setReanchorNote(note);
                          createSelection();
                        }}
                      >
                        Re-anchor {note.label || 'PDF note'}
                      </button>
                    </div>
                  ) : null}
                  <button type="button" disabled={busy} onClick={() => void remove(note)}>
                    Delete {note.label || 'PDF note'}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      {quoteDialog ? (
        <PdfQuoteDialog
          document={pdf}
          loadedPages={loadedPages}
          onChoose={(range) => void begin([range])}
          onClose={() => {
            setQuoteDialog(false);
            setReanchorNote(null);
          }}
        />
      ) : null}
      {targets && reanchorNote ? (
        <PdfLocationDialog
          originalQuote={[reanchorNote.target, ...(reanchorNote.targets ?? [])]
            .map((target) => target.exactQuote)
            .join('\n')}
          currentQuote={targets.map((target) => target.exactQuote).join('\n')}
          onSave={reconfirm}
          onClose={() => {
            setTargets(null);
            setReanchorNote(null);
          }}
        />
      ) : targets ? (
        <PdfNoteDialog
          quote={targets.map((target) => target.exactQuote).join('\n')}
          onSave={save}
          onClose={() => setTargets(null)}
        />
      ) : null}
    </section>
  );
}
