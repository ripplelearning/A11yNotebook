# NVDA chord hook (Windows only)

NVDA's header commands, Shift-Insert-C (column headers) and
Shift-Insert-R (row headers), never reach the renderer page: NVDA's
own low-level hook swallows the Insert key ("Never pass the NVDA
modifier key to the OS"), so the chord arrives as plain Shift+C and
types a letter. A page-side tracker cannot see the Insert state at
all. This module is the fix Tristen chose on Dec 8, 2026: it
preserves the existing NVDA chords instead of moving to a new
shortcut.

## How it works

`nvda_hook.cc` installs a `WH_KEYBOARD_LL` hook in the main process.
Windows calls low-level hooks newest-installed-first, so a hook
installed after NVDA starts sees the raw Insert press before NVDA
swallows it. The hook procedure:

- tracks only Insert, CapsLock, Shift, Control, Alt, Windows, C, and
  R — nothing else is recorded, nothing is logged;
- acts only when the app's own window is in front (the foreground
  window must be the main window, or a window of this process when no
  handle was passed);
- suppresses exactly the C/R keydown of a chord (NVDA modifier plus
  Shift held, no other modifier) and hands the chord to JavaScript
  through a N-API threadsafe function. Plain Shift+C passes through
  and types normally.

`index.ts` (main-process wrapper) owns loading, the watchdog, and
status:

- **Loading:** Windows only. A missing binary, a failed load, or a
  failed install degrades to "unavailable": the chord is not
  detected, capitals keep typing, and the cell context menu still
  assigns headers. Never a crash.
- **Watchdog:** if NVDA restarts after the app, NVDA's hook becomes
  newest and this hook goes blind; Windows can also silently remove
  a hook that overruns its time budget. Both failures are silent, so
  the wrapper re-installs on a 30-second timer and whenever the app
  window regains focus. Reinstalling puts the fresh hook in before
  removing the old one, so there is never a gap. There is no
  "events stopped" check: an idle user types nothing, so no events
  lately proves nothing.
- **Dispatch:** a chord goes to the renderer by IPC
  (`nvda-hook:chord`, kind `column` | `row`); `SpreadsheetView`
  assigns the header row / header column for the active cell and
  announces it.

## Why a custom module, not the fork

`@fainthit/uiohook-napi-suppress` (1.6.4) was evaluated and rejected:
its suppression rules match only a keycode plus Alt/Ctrl/Meta/Shift,
so they cannot express "C while Insert is held" — a Shift+C rule
would suppress every capital C. It ships prebuilds for win32-x64
only, so Mac and Linux installs would fall back to building its
bundled libuiohook from source, and its API has no foreground-window
scoping. A ~250-line module that does exactly this chord, and nothing
else, is narrower, auditable, and has no third-party maintainer.

## Build and packaging

- `npm run build:native` (`scripts/build-nvda-hook.mjs`) compiles
  the addon with node-gyp on Windows and copies the binary to
  `dist-electron/electron/nvda-hook/nvda_hook.node`. It is a no-op
  elsewhere. It runs first in `npm run build`, so CI and the release
  workflow build it on Windows. A failed build fails the build
  loudly rather than shipping a release without the hook.
- The addon uses raw N-API only (`NAPI_VERSION=8`), so the binary
  loads in Electron without a rebuild against Electron headers.
  Building needs the Visual Studio build tools and Python on the
  Windows machine.
- electron-builder unpacks the binary from the archive because
  `electron-builder.yml` lists `**/*.node` under `asarUnpack` (smart
  unpack does not cover it — it only detects files inside
  `node_modules`, and this binary is a loose file under
  `dist-electron`), so the binary lands in `app.asar.unpacked` and
  `require` finds it next to the compiled wrapper. No `asarUnpack`
  entry would mean the packaged app load-fails the hook and silently
  loses the NVDA chords.
- `npm run dev` never builds the native module; a developer run
  without it simply has the hook unavailable.

## What only a real Windows machine can verify

No CI job or Linux run can check the NVDA interaction: GitHub
runners have no NVDA and no real user session. Before calling this
fixed, on a real Windows machine with NVDA running: press
Shift-Insert-C/R in a spreadsheet and confirm the header assigns and
no letter types; restart NVDA, press the chord again, and confirm it
still works (the watchdog re-hook); confirm plain Shift+C still types;
confirm the chord does nothing when another app is focused; install
the packaged unsigned build and confirm Defender does not flag it.
Tristen's retest of the shipped release is the real confirmation.
