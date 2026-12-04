import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import SettingsDialog from '../renderer/features/settings/SettingsDialog';
import { DEFAULT_SETTINGS } from '../shared/settings';

describe('Settings interaction options', () => {
  it('saves Immersive Focus mode and auto-focus on grids when both are checked', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <SettingsDialog
        settings={DEFAULT_SETTINGS}
        onSave={onSave}
        onClose={vi.fn()}
        onShortcutCaptureChange={vi.fn()}
      />,
    );
    const immersive = screen.getByLabelText('Immersive Focus mode') as HTMLInputElement;
    const autoFocus = screen.getByLabelText(
      'Auto-focus on grids when switching views',
    ) as HTMLInputElement;
    expect(immersive.checked).toBe(false);
    expect(autoFocus.checked).toBe(false);
    fireEvent.click(immersive);
    fireEvent.click(autoFocus);
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ immersiveFocusMode: true, autoFocusGridsOnViewSwitch: true }),
      ),
    );
  });

  it('defaults to the larger transcription model and saves the smaller one when chosen', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <SettingsDialog
        settings={DEFAULT_SETTINGS}
        onSave={onSave}
        onClose={vi.fn()}
        onShortcutCaptureChange={vi.fn()}
      />,
    );
    const smaller = screen.getByLabelText(/Smaller model/) as HTMLInputElement;
    const larger = screen.getByLabelText(/Larger model/) as HTMLInputElement;
    expect(smaller.checked).toBe(false);
    expect(larger.checked).toBe(true);
    fireEvent.click(smaller);
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ transcriptionModel: 'smaller' })),
    );
  });

  it('lists microphones and saves the chosen one', async () => {
    // The microphone setting is how a saved choice is changed after
    // the first dictation picked one; video inputs are not listed.
    const enumerateDevices = vi.fn(async () => [
      { deviceId: 'mic-1', kind: 'audioinput', label: 'Built-in Microphone' },
      { deviceId: 'mic-2', kind: 'audioinput', label: 'USB Headset' },
      { deviceId: 'cam-1', kind: 'videoinput', label: 'Camera' },
    ]);
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { enumerateDevices },
      configurable: true,
    });
    try {
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <SettingsDialog
          settings={DEFAULT_SETTINGS}
          onSave={onSave}
          onClose={vi.fn()}
          onShortcutCaptureChange={vi.fn()}
        />,
      );
      const select = screen.getByLabelText('Microphone') as HTMLSelectElement;
      await waitFor(() => expect(select.options.length).toBe(3));
      expect(select.options[1].text).toBe('Built-in Microphone');
      expect(select.options[2].text).toBe('USB Headset');
      fireEvent.change(select, { target: { value: 'mic-2' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
      await waitFor(() =>
        expect(onSave).toHaveBeenCalledWith(
          expect.objectContaining({
            microphoneDeviceId: 'mic-2',
            microphoneDeviceLabel: 'USB Headset',
          }),
        ),
      );
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'mediaDevices', descriptor);
      else delete (navigator as unknown as Record<string, unknown>).mediaDevices;
    }
  });
});
