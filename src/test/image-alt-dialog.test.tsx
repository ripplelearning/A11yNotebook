import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ImageAltDialog from '../renderer/features/vault/ImageAltDialog';

afterEach(() => cleanup());

describe('ImageAltDialog', () => {
  it('shows the source description for editing and submits the edited text', () => {
    const onSubmit = vi.fn();
    render(<ImageAltDialog initialAlt="A cat on a chair" fileName="Cat.png" onSubmit={onSubmit} onClose={vi.fn()} />);
    const input = screen.getByLabelText('Image description');
    expect(input).toHaveValue('A cat on a chair');
    fireEvent.change(input, { target: { value: 'A tabby cat on a chair' } });
    fireEvent.click(screen.getByRole('button', { name: 'Paste picture' }));
    expect(onSubmit).toHaveBeenCalledWith('A tabby cat on a chair');
  });

  it('refuses an empty description instead of pasting an undescribed picture', () => {
    const onSubmit = vi.fn();
    render(<ImageAltDialog initialAlt="" fileName="Cat.png" onSubmit={onSubmit} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste picture' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a description for the picture.');
  });

  it('cancels without submitting', () => {
    const onClose = vi.fn();
    render(<ImageAltDialog initialAlt="A cat" fileName="Cat.png" onSubmit={vi.fn()} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
