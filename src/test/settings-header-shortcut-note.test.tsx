import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SettingsDialog from '../renderer/features/settings/SettingsDialog';
import { DEFAULT_SETTINGS } from '../shared/settings';

// The Windows NVDA chord hook and its Settings status note are gone;
// Settings instead states the fixed Alt+Shift+C / Alt+Shift+R grid
// header shortcuts where a user looking for them in the remappable
// shortcut list will find them.

describe('grid header shortcut note in Settings', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('states the fixed Alt+Shift shortcuts without any hook status', async () => {
    // SettingsDialog reads vault methods on mount, so the stub needs a
    // vault object even though this test only exercises the note.
    vi.stubGlobal('a11yNotebook', { vault: {} });
    render(
      <SettingsDialog
        settings={DEFAULT_SETTINGS}
        onSave={vi.fn().mockResolvedValue(undefined)}
        onClose={vi.fn()}
        onShortcutCaptureChange={vi.fn()}
      />,
    );
    expect(
      await screen.findByText(
        /Alt\+Shift\+C adds or removes the current row as a header row and Alt\+Shift\+R adds or removes the current column as a header column/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/work the same on Windows and Mac/)).toBeInTheDocument();
    expect(screen.queryByText(/NVDA header commands/)).not.toBeInTheDocument();
    expect(screen.queryByText(/keyboard hook/)).not.toBeInTheDocument();
  });
});
