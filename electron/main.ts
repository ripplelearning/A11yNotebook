// A11yNotebook, created by Tristen Breitenfeldt, October 2026.
import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  protocol,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPOSITORY_URL } from '../src/shared/app-info';
import {
  IPC_CHANNELS,
  isMenuCommand,
  isNativeMenuState,
  type MenuCommand,
  type NativeMenuState,
} from '../src/shared/ipc';
import type { UpdaterStatus } from '../src/shared/updater';
import type { VaultReminderEvent } from '../src/shared/reminders';
import { buildApplicationMenu, updateApplicationMenu as applyNativeMenuState } from './menu';
import { startNvdaHook, type NvdaHookHandle } from './nvda-hook';
import { setupUpdater } from './updater';
import { setupAuthIpc } from './auth/ipc';
import { setupOcrDataProtocol, setupOcrIpc } from './ocr-runtime';
import { setupVaultIpc } from './vault/ipc';
import { getPdfReadingPreferences, setPdfReadingPreferences } from './store';
import { validatePdfReadingPreferences, type PdfReadingPreferences } from '../src/shared/pdf-reading-preferences';

const isDevelopment = !app.isPackaged;
const DEV_SERVER_URL = 'http://127.0.0.1:5173';
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'vault-file',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
  {
    // On-device OCR runtime (see electron/ocr-runtime.ts): the Tesseract
    // worker, core, and language data the renderer loads from this
    // computer, with no network involved.
    scheme: 'ocr-data',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

// Compiled output lives in dist-electron/electron/, the renderer build in dist/.
const rendererIndexPath = path.join(__dirname, '..', '..', 'dist', 'index.html');
const rendererIndexUrl = pathToFileURL(rendererIndexPath).href;

let mainWindow: BrowserWindow | null = null;
let shortcutCaptureActive = false;
let nvdaHook: NvdaHookHandle | null = null;
let applicationMenu: Menu | null = null;
let nativeMenuState: NativeMenuState | null = null;
let pendingReminderAlerts: VaultReminderEvent[] = [];
let pendingWakeFocus: { libraryPath: string; reminderId: string } | null = null;
const MAX_PENDING_REMINDER_ALERTS = 100;

function isAppUrl(url: string) {
  if (isDevelopment && url.startsWith(`${DEV_SERVER_URL}/`)) {
    return true;
  }
  return url.split(/[?#]/)[0] === rendererIndexUrl;
}

function isTrustedSender(event: IpcMainInvokeEvent | IpcMainEvent) {
  const frame = event.senderFrame;
  return (
    mainWindow !== null &&
    event.sender === mainWindow.webContents &&
    frame !== null &&
    frame === event.sender.mainFrame &&
    isAppUrl(frame.url)
  );
}

function isRepositoryUrl(url: string) {
  return url === REPOSITORY_URL || url.startsWith(`${REPOSITORY_URL}/`);
}

function sendToRenderer(channel: string, payload: UpdaterStatus | MenuCommand) {
  if (channel === IPC_CHANNELS.menuCommand && shortcutCaptureActive) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function rebuildApplicationMenu() {
  applicationMenu = buildApplicationMenu(
    (command) => {
      if (isMenuCommand(command)) sendToRenderer(IPC_CHANNELS.menuCommand, command);
    },
    isDevelopment,
    () => shortcutCaptureActive,
  );
  Menu.setApplicationMenu(applicationMenu);
  if (nativeMenuState && !shortcutCaptureActive) {
    applyNativeMenuState(applicationMenu, nativeMenuState);
  }
}

function setShortcutCaptureActive(active: boolean) {
  shortcutCaptureActive = active;
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.setIgnoreMenuShortcuts(active);
  }
  rebuildApplicationMenu();
}

export function setupShortcutCaptureIpc(
  isTrusted: (event: IpcMainEvent) => boolean,
  setActive: (active: boolean) => void,
) {
  ipcMain.on(IPC_CHANNELS.shortcutCaptureActive, (event, active: unknown) => {
    if (isTrusted(event) && typeof active === 'boolean') setActive(active);
  });
}

export function setupZoomFactorIpc(isTrusted: (event: IpcMainEvent) => boolean) {
  ipcMain.on(IPC_CHANNELS.zoomFactor, (event, factor: unknown) => {
    if (!isTrusted(event)) return;
    if (typeof factor !== 'number' || factor < 0.5 || factor > 2) return;
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.setZoomFactor(factor);
    }
  });
}

export function setupPdfReadingPreferencesIpc(
  isTrusted: (event: IpcMainInvokeEvent) => boolean,
  send: (preferences: PdfReadingPreferences) => void,
) {
  ipcMain.handle(IPC_CHANNELS.getPdfReadingPreferences, async (event) => {
    if (!isTrusted(event)) throw new Error('Untrusted PDF reading preferences request.');
    return getPdfReadingPreferences();
  });
  ipcMain.handle(IPC_CHANNELS.setPdfReadingPreferences, async (event, value: unknown) => {
    if (!isTrusted(event)) throw new Error('Untrusted PDF reading preferences request.');
    const preferences = setPdfReadingPreferences(validatePdfReadingPreferences(value));
    send(preferences);
    return preferences;
  });
}

/**
 * System clipboard text for the renderer. The renderer cannot use
 * its own clipboard API: the permission handler below grants only
 * audio-only microphone capture, so clipboard reads and writes are
 * denied there. The main process owns the clipboard instead, and
 * only the app's own pages may invoke these channels.
 */
export function setupClipboardIpc(isTrusted: (event: IpcMainInvokeEvent) => boolean) {
  ipcMain.handle(IPC_CHANNELS.clipboardReadText, async (event) => {
    if (!isTrusted(event)) throw new Error('Untrusted clipboard request.');
    return clipboard.readText();
  });
  ipcMain.handle(IPC_CHANNELS.clipboardWriteText, async (event, value: unknown) => {
    if (!isTrusted(event)) throw new Error('Untrusted clipboard request.');
    if (typeof value !== 'string') throw new Error('Clipboard text must be a string.');
    clipboard.writeText(value);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 980,
    minHeight: 700,
    title: 'A11y Notebook',
    backgroundColor: '#0f172a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // The main-process scheduler delivers sound events even while minimized.
      // Keep this single trusted renderer responsive; alerts still wait for focus.
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
    setShortcutCaptureActive(false);
  });
  mainWindow.webContents.on('did-start-loading', () => setShortcutCaptureActive(false));
  mainWindow.webContents.on('render-process-gone', () => setShortcutCaptureActive(false));

  // Never open new Electron windows. Only this project's GitHub pages may open, and
  // they open in the user's default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isRepositoryUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
    }
  });

  // Chromium reserves Ctrl+Shift+J and Ctrl+Shift+C for DevTools, so the
  // page's key handler never sees them and the bibliography and citation
  // shortcuts silently do nothing. Intercept them here (Windows and Linux
  // only; macOS uses Cmd for these commands and has no such reservation)
  // and forward them as the menu commands they are bound to. preventDefault
  // stops DevTools from opening; the renderer's menu-command guard still
  // applies, and opening the same dialog twice is a no-op, so a duplicate
  // page keydown would be harmless.
  if (process.platform !== 'darwin') {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !input.control || !input.shift || input.alt || input.meta) return;
      const key = input.key.toLowerCase();
      const command = key === 'j' ? 'open-bibliography' : key === 'c' ? 'open-citation-generator' : null;
      if (!command) return;
      event.preventDefault();
      sendToRenderer(IPC_CHANNELS.menuCommand, command);
    });
  }

  if (isDevelopment) {
    void mainWindow.loadURL(DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(rendererIndexPath);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.ripplelearning.a11ynotebook');
    // Renderer permissions stay blocked except audio-only microphone
    // capture, which dictation and audio notes need. Only audio capture
    // from the app's own pages is granted; video, screen capture, and
    // every other permission stay denied. A microphone blocked by the
    // operating system is not changed by this handler — the app shows
    // a dialog telling the user how to allow it instead.
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const requestingUrl = details.requestingUrl || webContents.getURL();
      const audioOnly =
        permission === 'media' &&
        'mediaTypes' in details &&
        Array.isArray(details.mediaTypes) &&
        details.mediaTypes.length > 0 &&
        details.mediaTypes.every((type) => type === 'audio');
      callback(audioOnly && isAppUrl(requestingUrl));
    });
    setupPdfReadingPreferencesIpc(isTrustedSender, (preferences) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed() && isAppUrl(window.webContents.getURL())) {
          window.webContents.send(IPC_CHANNELS.pdfReadingPreferencesChanged, preferences);
        }
      }
    });
    setupClipboardIpc(isTrustedSender);

    setupUpdater({
      send: (status) => sendToRenderer(IPC_CHANNELS.updaterStatus, status),
      isTrustedSender,
    });
    ipcMain.handle(IPC_CHANNELS.reminderAlertsReady, (event) => {
      if (!isTrustedSender(event)) throw new Error('Untrusted reminder readiness request.');
      const pending = pendingReminderAlerts;
      pendingReminderAlerts = [];
      return pending;
    });
    ipcMain.handle(IPC_CHANNELS.reminderWakeFocus, (event) => {
      if (!isTrustedSender(event)) throw new Error('Untrusted reminder wake focus request.');
      // One-shot, like the pending alerts above: the renderer reads the
      // wake target once on launch, and a later read must not resurrect it.
      const focus = pendingWakeFocus;
      pendingWakeFocus = null;
      return focus;
    });
    const wakeLaunch = process.argv.includes('--a11y-reminder-wake');
    setupOcrDataProtocol();
    setupOcrIpc(isTrustedSender);
    const vaultIpc = setupVaultIpc(
      isTrustedSender,
      (event) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.vaultChanged, event);
      },
      (event) => {
        if (event.type === 'fired' || event.type === 'locked-due') {
          pendingReminderAlerts.push(event);
          if (pendingReminderAlerts.length > MAX_PENDING_REMINDER_ALERTS)
            pendingReminderAlerts.splice(0, pendingReminderAlerts.length - MAX_PENDING_REMINDER_ALERTS);
        }
        if (event.type === 'changed') {
          pendingReminderAlerts = pendingReminderAlerts.filter(
            (pending) =>
              pending.type === 'fired' &&
              pending.vaultPath === event.vaultPath &&
              event.reminders.some(
                (item) =>
                  item.id === pending.reminder.id &&
                  item.status === 'fired' &&
                  item.scheduledAt === pending.reminder.scheduledAt,
              ),
          );
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.vaultReminderEvent, event);
          if (event.type === 'open') {
            mainWindow.show();
            mainWindow.focus();
          }
          if (event.type === 'fired') {
            // A firing reminder must be visible, not just audible: bring
            // the window forward so the in-app alert dialog appears instead
            // of sounding while the window sits in the background.
            mainWindow.show();
            mainWindow.focus();
          }
        }
      },
      () => {
        pendingReminderAlerts = [];
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.vaultSecurityLocked, true);
        }
      },
    );

    setupShortcutCaptureIpc(isTrustedSender, setShortcutCaptureActive);
    setupZoomFactorIpc(isTrustedSender);
    setupAuthIpc(isTrustedSender);
    ipcMain.handle(IPC_CHANNELS.nvdaHookStatus, (event) => {
      if (!isTrustedSender(event)) throw new Error('Untrusted keyboard hook status request.');
      return nvdaHook
        ? nvdaHook.status()
        : {
            available: false,
            installed: false,
            platform: process.platform,
            reason: 'not-started',
          };
    });
    if (wakeLaunch) {
      // Task Scheduler wake: show due alerts from the persisted
      // snapshot and re-register the next trigger. When a reminder
      // came due while the app was closed and the machine is awake,
      // also open the app window alongside the notification instead
      // of exiting. When nothing is due, exit as before. The task
      // itself never wakes a sleeping machine (the task XML carries
      // no WakeToRun); a late fire on next wake behaves like any
      // other awake launch. No library is opened by the wake path.
      const hadDue = await vaultIpc.runReminderWake().catch(() => false);
      if (!hadDue) {
        setTimeout(() => app.quit(), 1500);
        return;
      }
      // Record the wake focus target (if any) for the renderer to read
      // once on launch. A null target means the window opens normally.
      pendingWakeFocus = vaultIpc.getReminderWakeFocus();
      // Fall through: rebuild the menu and open the window below.
    }
    rebuildApplicationMenu();
    ipcMain.on(IPC_CHANNELS.menuState, (event, value: unknown) => {
      if (!isTrustedSender(event) || !isNativeMenuState(value)) return;
      nativeMenuState = value;
      if (applicationMenu && !shortcutCaptureActive) {
        applyNativeMenuState(applicationMenu, nativeMenuState);
      }
    });

    createWindow();

    // The Windows NVDA chord hook (see electron/nvda-hook): it catches
    // Shift-Insert-C/R before NVDA swallows the Insert key, suppresses
    // the letter, and dispatches the chord here for the renderer. On
    // Mac/Linux, or when the native module is missing or will not
    // install, this degrades to unavailable and the spreadsheet keeps
    // the context-menu header commands. The hook is re-installed
    // whenever the window regains focus (see the wrapper's watchdog):
    // if NVDA restarts after the app, NVDA's hook becomes newest and
    // this one goes blind until it is re-installed.
    nvdaHook = startNvdaHook({
      onChord: (kind) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.nvdaHookChord, kind);
        }
      },
      // A mocked window in tests has no native handle: guard the call
      // so importing the main process never throws there. In the real
      // app the handle always exists; without one the hook falls back
      // to "any window of this process" for its foreground check.
      windowHandle:
        mainWindow && typeof mainWindow.getNativeWindowHandle === 'function'
          ? mainWindow.getNativeWindowHandle()
          : null,
      onWindowFocus: (reinstall) => {
        app.on('browser-window-focus', reinstall);
        return () => {
          app.removeListener('browser-window-focus', reinstall);
        };
      },
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });
}

app.on('web-contents-created', (_event, contents) => {
  // Block <webview> entirely; A11y Notebook does not use it.
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

app.on('before-quit', () => {
  nvdaHook?.stop();
  nvdaHook = null;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
