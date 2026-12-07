import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clipboardPreview,
  registerTextClipboardAnnouncements,
} from '../renderer/text-clipboard-announcer';

describe('clipboardPreview', () => {
  it('returns empty text unchanged as empty', () => {
    expect(clipboardPreview('')).toBe('');
    expect(clipboardPreview('   \n\t  ')).toBe('');
  });

  it('collapses newlines and extra spaces to one line', () => {
    expect(clipboardPreview('The\n\n  idea.\nSecond line.')).toBe('The idea. Second line.');
  });

  it('leaves short text whole', () => {
    expect(clipboardPreview('The idea.')).toBe('The idea.');
  });

  it('shortens long text with an ellipsis', () => {
    const long = 'A'.repeat(100);
    const preview = clipboardPreview(long);
    expect(preview).toHaveLength(60);
    expect(preview.endsWith('…')).toBe(true);
  });
});

describe('registerTextClipboardAnnouncements', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    window.getSelection()?.removeAllRanges();
  });

  function dispatchClipboard(
    type: 'copy' | 'cut' | 'paste',
    target: HTMLElement,
    clipboardData?: { getData: (format: string) => string; files: File[] },
  ) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    if (clipboardData) {
      Object.defineProperty(event, 'clipboardData', { value: clipboardData });
    }
    target.dispatchEvent(event);
  }

  it('announces a copy from a textarea with the selected words', () => {
    const announce = vi.fn();
    const cleanup = registerTextClipboardAnnouncements(announce);
    try {
      const area = document.createElement('textarea');
      area.value = 'The idea.\nSecond line.';
      document.body.appendChild(area);
      area.selectionStart = 0;
      area.selectionEnd = 9;
      dispatchClipboard('copy', area);
      expect(announce).toHaveBeenCalledWith('Copied "The idea.".');
    } finally {
      cleanup();
    }
  });

  it('announces a cut from a contenteditable with the selected words', () => {
    const announce = vi.fn();
    const cleanup = registerTextClipboardAnnouncements(announce);
    try {
      const editor = document.createElement('div');
      editor.contentEditable = 'true';
      editor.textContent = 'Hello, can you hear me?';
      document.body.appendChild(editor);
      const range = document.createRange();
      range.selectNodeContents(editor);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      dispatchClipboard('cut', editor);
      expect(announce).toHaveBeenCalledWith('Cut "Hello, can you hear me?".');
    } finally {
      cleanup();
    }
  });

  it('announces a text paste into an editable target', () => {
    const announce = vi.fn();
    const cleanup = registerTextClipboardAnnouncements(announce);
    try {
      const area = document.createElement('textarea');
      document.body.appendChild(area);
      dispatchClipboard('paste', area, { getData: () => 'Pasted words here.', files: [] });
      expect(announce).toHaveBeenCalledWith('Pasted "Pasted words here.".');
    } finally {
      cleanup();
    }
  });

  it('stays silent when nothing is selected or pasted', () => {
    const announce = vi.fn();
    const cleanup = registerTextClipboardAnnouncements(announce);
    try {
      const area = document.createElement('textarea');
      area.value = 'The idea.';
      document.body.appendChild(area);
      area.selectionStart = 0;
      area.selectionEnd = 0;
      dispatchClipboard('copy', area);
      dispatchClipboard('paste', area, { getData: () => '   ', files: [] });
      expect(announce).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  });

  it('stays silent for a paste into a non-editable target', () => {
    const announce = vi.fn();
    const cleanup = registerTextClipboardAnnouncements(announce);
    try {
      const panel = document.createElement('div');
      document.body.appendChild(panel);
      dispatchClipboard('paste', panel, { getData: () => 'Some text.', files: [] });
      expect(announce).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  });

  it('stays silent for a picture paste into the editor', () => {
    const announce = vi.fn();
    const cleanup = registerTextClipboardAnnouncements(announce);
    try {
      const editor = document.createElement('div');
      editor.contentEditable = 'true';
      document.body.appendChild(editor);
      dispatchClipboard('paste', editor, {
        getData: () => '',
        files: [new File(['x'], 'dot.png', { type: 'image/png' })],
      });
      expect(announce).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  });

  it('stays silent for clipboard events inside a library grid', () => {
    const announce = vi.fn();
    const cleanup = registerTextClipboardAnnouncements(announce);
    try {
      const grid = document.createElement('div');
      grid.className = 'details-view';
      const cell = document.createElement('div');
      cell.textContent = 'Idea.md';
      grid.appendChild(cell);
      document.body.appendChild(grid);
      const range = document.createRange();
      range.selectNodeContents(cell);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      dispatchClipboard('copy', cell);
      expect(announce).not.toHaveBeenCalled();
    } finally {
      cleanup();
    }
  });

  it('stops announcing after cleanup', () => {
    const announce = vi.fn();
    const cleanup = registerTextClipboardAnnouncements(announce);
    cleanup();
    const area = document.createElement('textarea');
    area.value = 'The idea.';
    document.body.appendChild(area);
    area.selectionStart = 0;
    area.selectionEnd = 9;
    dispatchClipboard('copy', area);
    expect(announce).not.toHaveBeenCalled();
  });
});
