import DOMPurify from 'dompurify';
import { useState, type MutableRefObject } from 'react';
import { imageUrl, type AttachmentPreview } from '../../../shared/attachments';
import { isAudioPath } from '../../../shared/audio';
import PlainTextDocument from '../vault/PlainTextDocument';
import DocumentReader, { type PdfBookmarkApi } from './DocumentReader';
import SpreadsheetView, { type SpreadsheetSheetApi } from './SpreadsheetView';
import type { HeaderSpeechMode } from '../../../shared/spreadsheet-grid';
import SlideDeckView from './SlideDeckView';

interface Props {
  preview: AttachmentPreview;
  alt: string;
  onSaveAlt: (alt: string) => Promise<void>;
  onExternal: () => void;
  announce: (message: string) => void;
  /** Transcribe this audio file; absent when the preview is not audio. */
  onTranscribe?: () => void;
  /** True while a transcription of this audio file is running. */
  transcribing?: boolean;
  /** Path of the transcript note for this audio file, when one exists. */
  transcriptPath?: string | null;
  /** Open the transcript note; used with transcriptPath. */
  onOpenTranscript?: () => void;
  /** App's Ctrl+S calls the spreadsheet save function registered here. */
  spreadsheetSaveRef?: MutableRefObject<(() => Promise<void>) | null>;
  /** The open spreadsheet registers its sheet-switching API here. */
  spreadsheetSheetRef?: MutableRefObject<SpreadsheetSheetApi | null>;
  /** App's Ctrl+S calls the OCR save function registered here, when temporary OCR text is showing. */
  ocrSaveRef?: MutableRefObject<(() => Promise<void>) | null>;
  /** Called with the new path after an .xls file is saved as .xlsx. */
  onSpreadsheetFileCreated?: (relativePath: string) => void;
  /** The open PDF reader registers its bookmark API here; see DocumentReader. */
  pdfBookmarkRef?: MutableRefObject<PdfBookmarkApi | null>;
  /** Save confirmations for the spreadsheet preview; see SpreadsheetView. */
  announceSaveConfirmation?: (message: string) => void;
  /** Spreadsheet header speech from Settings; concise unless standard is chosen. */
  headerSpeech?: HeaderSpeechMode;
  /**
   * The "Show command/action buttons in the UI" setting, passed to
   * the spreadsheet button strip. Defaults to shown; the app passes
   * the resolved setting.
   */
  showCommandButtons?: boolean;
}

export default function AttachmentView({
  preview,
  alt,
  onSaveAlt,
  onExternal,
  announce,
  onTranscribe,
  transcribing,
  transcriptPath,
  onOpenTranscript,
  spreadsheetSaveRef,
  spreadsheetSheetRef,
  ocrSaveRef,
  onSpreadsheetFileCreated,
  pdfBookmarkRef,
  announceSaveConfirmation,
  headerSpeech,
  showCommandButtons,
}: Props) {
  const [description, setDescription] = useState(alt);
  const image = /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(preview.path);
  const audio = isAudioPath(preview.path);
  const spreadsheet = /\.(?:xlsx|ods|csv|xls|a11ysheet)$/i.test(preview.path);
  const slides = /\.(?:pptx|odp)$/i.test(preview.path);
  const html =
    /\.html?$/i.test(preview.path) || preview.kind === '.html'
      ? DOMPurify.sanitize(preview.text, {
          FORBID_TAGS: [
            'script',
            'style',
            'iframe',
            'object',
            'embed',
            'form',
            'input',
            'button',
            'link',
            'meta',
            'base',
            'svg',
            'math',
          ],
          FORBID_ATTR: ['src', 'srcset', 'href', 'style', 'action', 'poster', 'background'],
        })
      : '';
  return (
    <section
      aria-label="Attachment preview"
      data-context={/\.(?:pdf|epub|docx)$/i.test(preview.path) ? 'document-preview' : 'attachment'}
      data-path={preview.path}
      tabIndex={-1}
    >
      <h2>{preview.path.split('/').at(-1)}</h2>
      <button type="button" onClick={onExternal}>
        Open in external app
      </button>
      {audio ? (
        <>
          <audio controls src={imageUrl(preview.path)} aria-label={`Audio: ${preview.path.split('/').at(-1)}`} />
          {onTranscribe ? (
            <button type="button" disabled={transcribing} onClick={onTranscribe}>
              {transcribing ? 'Transcribing…' : 'Transcribe'}
            </button>
          ) : null}
          {transcriptPath && onOpenTranscript ? (
            <p>
              A transcript exists:{' '}
              <button type="button" onClick={onOpenTranscript}>
                Open transcript
              </button>
            </p>
          ) : null}
        </>
      ) : image ? (
        <>
          <img src={imageUrl(preview.path)} alt={alt || `Image: ${preview.path}`} />
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void onSaveAlt(description)
                .then(() => announce('Image description saved.'))
                .catch(() => announce('Could not save image description.'));
            }}
          >
            <label>
              Image description (alternative text)
              <input maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} />
            </label>
            <button type="submit">Save image description</button>
          </form>
        </>
      ) : html ? (
        <iframe
          title={`HTML preview: ${preview.path}`}
          sandbox=""
          srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'none'; img-src 'none'; form-action 'none'; base-uri 'none'">${html}`}
        />
      ) : preview.kind === '.pdf' ? (
        <DocumentReader
          key={preview.path}
          path={preview.path}
          kind=".pdf"
          ocrSaveRef={ocrSaveRef}
          pdfBookmarkRef={pdfBookmarkRef}
        />
      ) : preview.kind === '.epub' ? (
        <DocumentReader key={preview.path} path={preview.path} kind=".epub" ocrSaveRef={ocrSaveRef} />
      ) : preview.kind === '.docx' ? (
        <DocumentReader key={preview.path} path={preview.path} kind=".docx" />
      ) : spreadsheet ? (
        <SpreadsheetView
          key={preview.path}
          path={preview.path}
          announce={announce}
          spreadsheetSaveRef={spreadsheetSaveRef}
          spreadsheetSheetRef={spreadsheetSheetRef}
          announceSaveConfirmation={announceSaveConfirmation}
          onFileCreated={onSpreadsheetFileCreated}
          headerSpeech={headerSpeech}
          showCommandButtons={showCommandButtons}
        />
      ) : slides ? (
        <SlideDeckView key={preview.path} path={preview.path} announce={announce} />
      ) : (
        <div className="document-body">
          <PlainTextDocument text={preview.text} />
        </div>
      )}
    </section>
  );
}
