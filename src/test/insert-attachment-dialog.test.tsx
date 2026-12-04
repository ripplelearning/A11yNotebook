import { createRef, type RefObject } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import InsertAttachmentDialog from '../renderer/features/editor/InsertAttachmentDialog';

afterEach(() => cleanup());

const PATHS = ['Docs/Guide.pdf', 'Photos/Cat.png', 'Photos/Dog.png'];

function renderDialog(props: {
  readingMode?: boolean;
  onAppend?: (reference: string) => void;
  onChange?: (content: string) => void;
  getStoredAlt?: (path: string) => Promise<string>;
  onSaveAlt?: (path: string, alt: string) => Promise<void>;
  textareaValue?: string;
}) {
  const textareaRef = createRef<HTMLTextAreaElement>();
  const onAppend = props.onAppend ?? vi.fn();
  const onChange = props.onChange ?? vi.fn();
  const onSaveAlt = props.onSaveAlt ?? vi.fn(async () => undefined);
  const utils = render(
    <>
      <textarea ref={textareaRef} defaultValue={props.textareaValue ?? '# Note\n\nSome text.\n'} />
      <InsertAttachmentDialog
        paths={PATHS}
        notePath="Notes/Note.md"
        textareaRef={textareaRef as RefObject<HTMLTextAreaElement>}
        onChange={onChange}
        onClose={vi.fn()}
        announce={vi.fn()}
        readingMode={props.readingMode}
        onAppend={onAppend}
        getStoredAlt={props.getStoredAlt}
        onSaveAlt={onSaveAlt}
      />
    </>,
  );
  return { ...utils, textareaRef, onAppend, onChange, onSaveAlt };
}

async function chooseFile(name: string) {
  fireEvent.change(screen.getByLabelText('Library attachment'), { target: { value: name } });
}

async function submitWithLabel(label: string) {
  const input = screen.getByLabelText(/Link text|Image alternative text/);
  fireEvent.change(input, { target: { value: label } });
  fireEvent.click(screen.getByRole('button', { name: 'Insert attachment' }));
}

describe('InsertAttachmentDialog reading mode', () => {
  it('appends the reference to the end of the note instead of inserting at a caret', async () => {
    const onAppend = vi.fn();
    renderDialog({ readingMode: true, onAppend });
    expect(screen.getByText('The reference is added to the end of the note.')).toBeTruthy();
    await chooseFile('Docs/Guide.pdf');
    await submitWithLabel('User guide');
    await waitFor(() => expect(onAppend).toHaveBeenCalledTimes(1));
    expect(onAppend).toHaveBeenCalledWith('[User guide](../Docs/Guide.pdf)');
  });

  it('asks for the image description in reading mode too', async () => {
    const onAppend = vi.fn();
    renderDialog({ readingMode: true, onAppend, getStoredAlt: async () => '' });
    await chooseFile('Photos/Cat.png');
    await submitWithLabel('A cat');
    await waitFor(() => expect(onAppend).toHaveBeenCalledTimes(1));
    expect(onAppend).toHaveBeenCalledWith('![A cat](../Photos/Cat.png)');
  });
});

describe('InsertAttachmentDialog image descriptions', () => {
  it('shows a stored description in the editable box instead of asking for a fresh one', async () => {
    const getStoredAlt = vi.fn(async (path: string) => (path === 'Photos/Cat.png' ? 'A tabby cat' : ''));
    renderDialog({ getStoredAlt });
    await chooseFile('Photos/Cat.png');
    await waitFor(() => expect(screen.getByLabelText('Image alternative text')).toHaveValue('A tabby cat'));
    expect(getStoredAlt).toHaveBeenCalledWith('Photos/Cat.png');
  });

  it('clears the description when switching to a picture without one, and relabels the field for files', async () => {
    const getStoredAlt = vi.fn(async (path: string) => (path === 'Photos/Cat.png' ? 'A tabby cat' : ''));
    renderDialog({ getStoredAlt });
    await chooseFile('Photos/Cat.png');
    await waitFor(() => expect(screen.getByLabelText('Image alternative text')).toHaveValue('A tabby cat'));
    await chooseFile('Photos/Dog.png');
    await waitFor(() => expect(screen.getByLabelText('Image alternative text')).toHaveValue(''));
    await chooseFile('Docs/Guide.pdf');
    expect(screen.getByLabelText('Link text')).toBeTruthy();
  });

  it('saves the entered description so the next insert can offer it', async () => {
    const onSaveAlt = vi.fn(async () => undefined);
    const onAppend = vi.fn();
    renderDialog({ readingMode: true, onAppend, onSaveAlt, getStoredAlt: async () => '' });
    await chooseFile('Photos/Cat.png');
    await submitWithLabel('A tabby cat');
    await waitFor(() => expect(onSaveAlt).toHaveBeenCalledWith('Photos/Cat.png', 'A tabby cat'));
    expect(onAppend).toHaveBeenCalledWith('![A tabby cat](../Photos/Cat.png)');
  });

  it('still inserts when saving the description fails', async () => {
    const onSaveAlt = vi.fn(async () => {
      throw new Error('store unavailable');
    });
    const onAppend = vi.fn();
    renderDialog({ readingMode: true, onAppend, onSaveAlt, getStoredAlt: async () => '' });
    await chooseFile('Photos/Cat.png');
    await submitWithLabel('A tabby cat');
    await waitFor(() => expect(onAppend).toHaveBeenCalledTimes(1));
  });
});
