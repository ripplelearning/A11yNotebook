// A11yNotebook NVDA chord hook (Windows only).
//
// A low-level keyboard hook (WH_KEYBOARD_LL) that catches NVDA's
// Shift-Insert-C / Shift-Insert-R spreadsheet header chords. NVDA
// installs its own low-level hook and swallows the Insert key press
// ("Never pass the NVDA modifier key to the OS"), so the Insert state
// never reaches the renderer page and a page-side tracker cannot see
// the chord at all. A hook installed here runs before NVDA's in the
// chain when the app started after NVDA (Windows calls low-level
// hooks newest-installed-first), so this hook sees the raw Insert
// down before NVDA swallows it.
//
// Narrow by construction:
//  - The hook procedure tracks only eight keys: Insert, CapsLock,
//    Shift (left/right), Control, Alt, Windows, and C/R. Nothing
//    else is recorded, nothing is logged, and no keystroke content
//    ever leaves the hook.
//  - It acts only when the app's own window is in front: the
//    foreground window must be the main window (handle passed to
//    install) or, when no handle was given, a window of this process.
//  - It suppresses exactly one event: the C/R keydown of a chord
//    (Insert or CapsLock held, Shift held, no Control/Alt/Windows
//    held). Everything else is passed through untouched, so plain
//    Shift+C still types a capital C.
//  - The hook procedure does microseconds of work and returns; the
//    chord is handed to JavaScript through a N-API threadsafe
//    function, which is non-blocking from the hook thread.
//
// Ordering fragility: if NVDA restarts after the app, NVDA's hook
// becomes newest and this hook goes blind until it is re-installed.
// The JavaScript wrapper (index.ts) owns that watchdog: it
// re-installs on a timer and on window-focus changes, installing the
// new hook before removing the old one so there is never a gap.
// Reinstalling here follows the same rule.
//
// This module is Windows-only and is never built or loaded on Mac or
// Linux (see scripts/build-nvda-hook.mjs). It uses raw N-API only, so
// the prebuilt binary loads in Electron without a rebuild.
//
// This file cannot be compiled on the Linux development machine:
// the first compile check is the Windows CI job.

#include <node_api.h>
#include <windows.h>

#include <atomic>
#include <cstdint>
#include <mutex>

namespace {

// Chord kinds, passed through the threadsafe function as a small tag.
constexpr std::uintptr_t kChordColumn = 0;  // NVDA+Shift+C: column headers (header row)
constexpr std::uintptr_t kChordRow = 1;     // NVDA+Shift+R: row headers (header column)

// Keys tracked by the hook procedure. Only these eight keys ever have
// state recorded; every other key is passed through without a trace.
constexpr DWORD kInsert = VK_INSERT;
constexpr DWORD kCapsLock = VK_CAPITAL;
constexpr DWORD kKeyC = 'C';
constexpr DWORD kKeyR = 'R';

// Modifier state, touched only on the hook thread.
bool g_insertDown = false;
bool g_capsLockDown = false;
bool g_shiftDown = false;
bool g_controlDown = false;
bool g_altDown = false;
bool g_windowsDown = false;
// C/R held state, so a held key's auto-repeat does not fire the chord twice.
bool g_cDown = false;
bool g_rDown = false;

// Counters, updated from the hook thread and read from JavaScript.
std::atomic<long long> g_events{0};
std::atomic<long long> g_chords{0};
std::atomic<long long> g_suppressed{0};
std::atomic<unsigned long long> g_lastEventAtMs{0};

// The app's own window. Set at install from the handle the main
// process passes in; null means "any window of this process".
HWND g_targetWindow = nullptr;

// One installed hook: the thread that owns it and its handle.
struct HookInstance {
  HHOOK hook = nullptr;
  HANDLE thread = nullptr;
  DWORD threadId = 0;
  HANDLE ready = nullptr;
};

HookInstance g_current;
std::mutex g_mutex;
napi_threadsafe_function g_tsfn = nullptr;

unsigned long long NowMs() { return static_cast<unsigned long long>(GetTickCount64()); }

// True when the keystroke belongs to this app: the foreground window
// is the app's main window, or (no handle given) a window of this
// process. Runs on the hook thread; GetForegroundWindow is a fast,
// non-blocking call.
bool IsForegroundOurs() {
  HWND foreground = GetForegroundWindow();
  if (foreground == nullptr) return false;
  if (g_targetWindow != nullptr) return foreground == g_targetWindow;
  DWORD pid = 0;
  GetWindowThreadProcessId(foreground, &pid);
  return pid == GetCurrentProcessId();
}

LRESULT CALLBACK LowLevelKeyboardProc(int nCode, WPARAM wParam, LPARAM lParam) {
  if (nCode == HC_ACTION) {
    const auto *event = reinterpret_cast<KBDLLHOOKSTRUCT *>(lParam);
    const bool down = wParam == WM_KEYDOWN || wParam == WM_SYSKEYDOWN;
    const bool up = wParam == WM_KEYUP || wParam == WM_SYSKEYUP;
    g_events.fetch_add(1, std::memory_order_relaxed);
    g_lastEventAtMs.store(NowMs(), std::memory_order_relaxed);

    if (down || up) {
      switch (event->vkCode) {
        case VK_INSERT:
          g_insertDown = down;
          break;
        case VK_CAPITAL:
          g_capsLockDown = down;
          break;
        case VK_SHIFT:
        case VK_LSHIFT:
        case VK_RSHIFT:
          g_shiftDown = down;
          break;
        case VK_CONTROL:
        case VK_LCONTROL:
        case VK_RCONTROL:
          g_controlDown = down;
          break;
        case VK_MENU:
        case VK_LMENU:
        case VK_RMENU:
          g_altDown = down;
          break;
        case VK_LWIN:
        case VK_RWIN:
          g_windowsDown = down;
          break;
        case kKeyC:
        case kKeyR: {
          const bool isC = event->vkCode == kKeyC;
          bool &held = isC ? g_cDown : g_rDown;
          // The chord is a fresh C/R press with the NVDA modifier
          // (Insert or CapsLock) and Shift held, no other modifier,
          // while the app's own window is in front. Suppress that
          // one keydown so the renderer never types the letter, and
          // hand the chord to JavaScript. A held key's repeats, a
          // chord in another app, and plain Shift+C all pass through.
          if (down && !held && (g_insertDown || g_capsLockDown) && g_shiftDown && !g_controlDown &&
              !g_altDown && !g_windowsDown && IsForegroundOurs()) {
            held = true;
            g_chords.fetch_add(1, std::memory_order_relaxed);
            g_suppressed.fetch_add(1, std::memory_order_relaxed);
            if (g_tsfn != nullptr) {
              napi_call_threadsafe_function(
                  g_tsfn, reinterpret_cast<void *>(isC ? kChordColumn : kChordRow),
                  napi_tsfn_nonblocking);
            }
            return 1;
          }
          held = down;
          break;
        }
        default:
          break;
      }
    }
  }
  return CallNextHookEx(nullptr, nCode, wParam, lParam);
}

// Runs the hook's message loop on its own thread. The hook must be
// installed on a thread that pumps messages, so install and loop live
// together here.
DWORD WINAPI HookThreadProc(LPVOID param) {
  auto *instance = static_cast<HookInstance *>(param);
  instance->hook = SetWindowsHookExW(WH_KEYBOARD_LL, LowLevelKeyboardProc, GetModuleHandleW(nullptr), 0);
  SetEvent(instance->ready);
  if (instance->hook == nullptr) return 1;
  MSG message;
  while (GetMessageW(&message, nullptr, 0, 0) > 0) {
    TranslateMessage(&message);
    DispatchMessageW(&message);
  }
  return 0;
}

// Installs one hook instance on a fresh thread. Returns false when the
// hook did not install (SetWindowsHookEx failed) or the thread did not
// report back in time.
bool InstallInstance(HookInstance &instance) {
  instance.ready = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  if (instance.ready == nullptr) return false;
  instance.thread =
      CreateThread(nullptr, 0, HookThreadProc, &instance, 0, &instance.threadId);
  if (instance.thread == nullptr) {
    CloseHandle(instance.ready);
    instance.ready = nullptr;
    return false;
  }
  if (WaitForSingleObject(instance.ready, 5000) != WAIT_OBJECT_0 || instance.hook == nullptr) {
    if (instance.hook != nullptr) UnhookWindowsHookEx(instance.hook);
    PostThreadMessageW(instance.threadId, WM_QUIT, 0, 0);
    WaitForSingleObject(instance.thread, 5000);
    CloseHandle(instance.thread);
    CloseHandle(instance.ready);
    instance.thread = nullptr;
    instance.ready = nullptr;
    instance.hook = nullptr;
    return false;
  }
  return true;
}

// Tears an instance down: unhook first so no more events arrive, then
// stop its message loop and join the thread.
void UninstallInstance(HookInstance &instance) {
  if (instance.hook != nullptr) {
    UnhookWindowsHookEx(instance.hook);
    instance.hook = nullptr;
  }
  if (instance.threadId != 0) PostThreadMessageW(instance.threadId, WM_QUIT, 0, 0);
  if (instance.thread != nullptr) {
    WaitForSingleObject(instance.thread, 5000);
    CloseHandle(instance.thread);
    instance.thread = nullptr;
    instance.threadId = 0;
  }
  if (instance.ready != nullptr) {
    CloseHandle(instance.ready);
    instance.ready = nullptr;
  }
}

// Called on the main thread when a chord arrives from the hook thread.
void OnChord(napi_env env, napi_value jsCallback, void * /* context */, void *data) {
  const auto kind = reinterpret_cast<std::uintptr_t>(data);
  napi_value kindValue = nullptr;
  if (napi_create_string_utf8(env, kind == kChordColumn ? "column" : "row", NAPI_AUTO_LENGTH,
                              &kindValue) != napi_ok) {
    return;
  }
  napi_value result = nullptr;
  napi_call_function(env, nullptr, jsCallback, 1, &kindValue, &result);
}

void UninstallLocked() {
  UninstallInstance(g_current);
  if (g_tsfn != nullptr) {
    // Abort: a chord already queued from the hook thread is dropped
    // rather than delivered after the hook is gone.
    napi_release_threadsafe_function(g_tsfn, napi_tsfn_abort);
    g_tsfn = nullptr;
  }
}

void CleanupHook(void * /* data */) {
  std::lock_guard<std::mutex> lock(g_mutex);
  UninstallLocked();
}

napi_value Install(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2] = {nullptr, nullptr};
  napi_value undefined = nullptr;
  napi_get_undefined(env, &undefined);
  if (napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc < 1) {
    return undefined;
  }
  napi_valuetype callbackType = napi_undefined;
  napi_typeof(env, argv[0], &callbackType);
  if (callbackType != napi_function) return undefined;

  // Optional second argument: the main window's native handle as a
  // Buffer, for the strict foreground check. Anything else means
  // "any window of this process".
  HWND targetWindow = nullptr;
  if (argc >= 2) {
    void *bufferData = nullptr;
    size_t bufferLength = 0;
    if (napi_get_buffer_info(env, argv[1], &bufferData, &bufferLength) == napi_ok &&
        bufferData != nullptr && bufferLength == sizeof(HWND)) {
      targetWindow = *static_cast<HWND *>(bufferData);
    }
  }

  std::lock_guard<std::mutex> lock(g_mutex);
  const bool alreadyInstalled = g_current.hook != nullptr;
  if (!alreadyInstalled) {
    napi_value resourceName = nullptr;
    if (napi_create_string_utf8(env, "nvda-hook", NAPI_AUTO_LENGTH, &resourceName) != napi_ok) {
      return undefined;
    }
    if (napi_create_threadsafe_function(env, argv[0], nullptr, resourceName, 0, 1, nullptr,
                                        nullptr, nullptr, OnChord, &g_tsfn) != napi_ok) {
      return undefined;
    }
    napi_add_env_cleanup_hook(env, CleanupHook, nullptr);
  }

  // Install the new hook before removing the old one, so a reinstall
  // never leaves a gap where NVDA's hook is newest. The threadsafe
  // function keeps the callback from the first install; the wrapper
  // passes the same dispatch function every time.
  HookInstance next;
  napi_value installed = nullptr;
  napi_get_boolean(env, false, &installed);
  if (!InstallInstance(next)) {
    if (!alreadyInstalled) {
      napi_release_threadsafe_function(g_tsfn, napi_tsfn_abort);
      g_tsfn = nullptr;
    }
    return installed;
  }
  if (alreadyInstalled) UninstallInstance(g_current);
  g_current = next;
  g_targetWindow = targetWindow;
  napi_get_boolean(env, true, &installed);
  return installed;
}

napi_value Uninstall(napi_env env, napi_callback_info /* info */) {
  std::lock_guard<std::mutex> lock(g_mutex);
  UninstallLocked();
  napi_value result = nullptr;
  napi_get_undefined(env, &result);
  return result;
}

napi_value GetStatus(napi_env env, napi_callback_info /* info */) {
  std::lock_guard<std::mutex> lock(g_mutex);
  const unsigned long long lastEvent = g_lastEventAtMs.load(std::memory_order_relaxed);
  const long long lastEventAge =
      lastEvent == 0 ? -1 : static_cast<long long>(NowMs() - lastEvent);
  napi_value status = nullptr;
  napi_value value = nullptr;
  if (napi_create_object(env, &status) != napi_ok) return nullptr;
  if (napi_get_boolean(env, g_current.hook != nullptr, &value) == napi_ok) {
    napi_set_named_property(env, status, "installed", value);
  }
  if (napi_create_int64(env, g_events.load(std::memory_order_relaxed), &value) == napi_ok) {
    napi_set_named_property(env, status, "events", value);
  }
  if (napi_create_int64(env, lastEventAge, &value) == napi_ok) {
    napi_set_named_property(env, status, "lastEventAgeMs", value);
  }
  if (napi_create_int64(env, g_chords.load(std::memory_order_relaxed), &value) == napi_ok) {
    napi_set_named_property(env, status, "chords", value);
  }
  if (napi_create_int64(env, g_suppressed.load(std::memory_order_relaxed), &value) == napi_ok) {
    napi_set_named_property(env, status, "suppressed", value);
  }
  return status;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"install", nullptr, Install, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"uninstall", nullptr, Uninstall, nullptr, nullptr, nullptr, napi_default, nullptr},
      // Reinstall is install while installed: a fresh hook goes in
      // before the old one comes out.
      {"reinstall", nullptr, Install, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"getStatus", nullptr, GetStatus, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)

}  // namespace
