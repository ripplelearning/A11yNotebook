import { useState } from 'react';
import Modal from '../../components/Modal';

interface Props {
  notebooks: { path: string; name: string }[];
  onCapture: (
    url: string,
    notebookPath: string,
    format: 'markdown' | 'html' | 'webpage',
    downloadImages: boolean,
  ) => Promise<void>;
  onClose: () => void;
}

export default function WebCaptureDialog({ notebooks, onCapture, onClose }: Props) {
  const [url, setUrl] = useState('');
  const [notebookPath, setNotebookPath] = useState('');
  const [format, setFormat] = useState<'markdown' | 'html' | 'webpage'>('markdown');
  const [downloadImages, setDownloadImages] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Capture web page" titleId="web-capture-heading" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError('');
          void onCapture(url, notebookPath, format, downloadImages)
            .then(onClose)
            .catch((failure: unknown) => setError((failure as Error).message || 'Could not capture this page.'))
            .finally(() => setBusy(false));
        }}
      >
        <p>Captures public HTTPS pages into the selected library notebook.</p>
        <label>
          HTTPS page URL
          <input
            autoFocus
            data-autofocus
            type="url"
            required
            maxLength={2048}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </label>
        <label>
          Save in notebook
          <select value={notebookPath} onChange={(event) => setNotebookPath(event.target.value)}>
            <option value="">Library root</option>
            {notebooks.map((notebook) => (
              <option key={notebook.path} value={notebook.path}>
                {notebook.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Output format
          <select
            value={format}
            onChange={(event) => setFormat(event.target.value as 'markdown' | 'html' | 'webpage')}
          >
            <option value="markdown">Markdown Note</option>
            <option value="html">HTML Note</option>
            <option value="webpage">Webpage File</option>
          </select>
        </label>
        <fieldset>
          <legend>Download images</legend>
          <label>
            <input
              type="radio"
              name="web-capture-images"
              value="yes"
              checked={downloadImages}
              onChange={() => setDownloadImages(true)}
            />{' '}
            Yes, save images in a Web Assets folder in the notebook
          </label>{' '}
          <label>
            <input
              type="radio"
              name="web-capture-images"
              value="no"
              checked={!downloadImages}
              onChange={() => setDownloadImages(false)}
            />{' '}
            No, include image descriptions as text instead
          </label>
        </fieldset>
        {error ? <p role="alert">{error}</p> : null}
        <button type="submit" disabled={busy || !url.trim()}>
          Capture page
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </form>
    </Modal>
  );
}
