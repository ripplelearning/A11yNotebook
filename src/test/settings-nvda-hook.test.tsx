import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SettingsDialog from '../renderer/features/settings/SettingsDialog';
import { DEFAULT_SETTINGS } from '../shared/settings';
import type { NvdaHookStatus } from '../shared/nvda-hook';

function renderSettings() {
  render(
    <SettingsDialog
      settings={DEFAULT_SETTINGS}
      onSave={vi.fn().mockResolvedValue(undefined)}
      onClose={vi.fn()}
      onShortcutCaptureChange={vi.fn()}
    />,
  );
}

function stubHookStatus(status: NvdaHookStatus) {
  // SettingsDialog also reads vault methods on mount, so the stub
  // needs a vault object even though these tests only exercise the
  // hook note.
  vi.stubGlobal('a11yNotebook', {
    vault: {},
    getNvdaHookStatus: vi.fn(async () => status),
  });
}

describe('NVDA chord hook note in Settings', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('states the Windows behaviour without claiming it is running when the status cannot be read', async () => {
    renderSettings();
    expect(
      await screen.findByText(
        /On Windows, NVDA\+Shift\+C sets the column headers and NVDA\+Shift\+R sets the row headers/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/never records what you type/)).toBeInTheDocument();
  });

  it('says the hook is on when Windows reports it installed', async () => {
    stubHookStatus({ available: true, installed: true, platform: 'win32', reason: null });
    renderSettings();
    expect(await screen.findByText(/NVDA header commands are on/)).toBeInTheDocument();
    expect(screen.getByText(/never records what you type/)).toBeInTheDocument();
  });

  it('says the hook is off when Windows reports it could not start', async () => {
    stubHookStatus({
      available: false,
      installed: false,
      platform: 'win32',
      reason: 'install-failed',
    });
    renderSettings();
    expect(await screen.findByText(/NVDA header commands are off on this computer/)).toBeInTheDocument();
    expect(screen.getByText(/Use the spreadsheet cell context menu/)).toBeInTheDocument();
  });

  it('says the commands are Windows-only on Mac', async () => {
    stubHookStatus({ available: false, installed: false, platform: 'darwin', reason: 'unsupported-platform' });
    renderSettings();
    expect(await screen.findByText(/work on Windows only/)).toBeInTheDocument();
  });
});
