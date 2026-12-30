import { COMMANDS, defaultShortcut, effectiveShortcutAliases, type CommandId } from './command-registry';

export interface NotebookSettings {
  autosaveDelay: number;
  theme: 'dark' | 'light' | 'high-contrast';
  fontSize: number;
  showCommandButtons?: boolean;
  shortcuts: Partial<Record<CommandId, string>>;
  /** Alternate-shortcut overrides by command: a value replaces the registry alias, '' disables it. */
  shortcutAliases?: Partial<Record<CommandId, string>>;
  vaultLockMinutes?: number;
  noteEditLockMinutes?: number;
  defaultNoteOpenMode?: 'read-only' | 'edit';
  reminderAlerts?: boolean;
  /** User-managed task priority options, highest first. Single words only, so they survive in task lines. */
  priorityOptions?: string[];
  reminderSound?: boolean;
  reminderSoundChoice?: 'gentle-chime' | 'custom';
  /** Absolute path to a user-chosen sound file; used only when the choice is 'custom'. */
  reminderSoundFile?: string;
  reminderVolume?: number;
  backgroundReminders?: boolean;
  /** Name reminder titles in alerts after the app closes; off by default, and titles then stay out of the snapshot. */
  backgroundReminderTitles?: boolean;
  /** Show files superseded by a managed copy in library views; off by default, and originals stay hidden. */
  showOriginalFiles?: boolean;
  /** Words the user added from the spelling dialog; never flagged again. */
  customDictionary?: string[];
  /** Whole-interface scale in percent (100 = normal). Distinct from font size. */
  zoomPercent?: number;
  /** Thicker, more offset focus outlines for low vision. */
  focusRing?: 'standard' | 'high-visibility';
  /** Turn off interface animations and transitions. */
  reducedMotion?: boolean;
  /** Automatic whole-library backups, off unless the user turns them on. */
  autoBackupEnabled?: boolean;
  /** Days between automatic backups. */
  autoBackupIntervalDays?: number;
  /** How many automatic backups to keep; older ones are deleted. */
  autoBackupKeepCount?: number;
  /** Folder that holds automatic backups; blank means a Backups folder next to the library. */
  autoBackupFolder?: string;
  /** ISO timestamp of the last completed automatic backup of this library, or ''. Per-library, like templatesSeeded and lastNotebookPath below: never carried over from another library's settings. */
  lastAutoBackupAt?: string;
  /** Keep the calendar offline: hide provider sync setup and never run a sync. */
  calendarOffline?: boolean;
  /** Immersive Focus mode: in Focus mode, also hide the search box and search scope. Off by default. */
  immersiveFocusMode?: boolean;
  /** Put keyboard focus in the grid when switching to a grid view. Off by default. */
  autoFocusGridsOnViewSwitch?: boolean;
  /**
   * How spreadsheet and Cognitive Grid cells speak their headers.
   * 'concise' (the default for new and existing users alike) folds
   * the changed header into the focused cell's name — "Cost, 1200,
   * B2" — on plain grid cells. 'standard' restores standard table
   * semantics: header cells are column/row headers and each cell
   * describes its headers, at the cost of longer speech.
   */
  headerSpeech?: 'concise' | 'standard';
  /**
   * Capitalize the first letter of a new sentence and a lone "i" as it
   * is typed, announcing the capitalized letter. On by default.
   */
  autoCapitalization?: boolean;
  /**
   * Underline misspelled words and grammar issues with a squiggly line
   * while typing, using the local spelling and grammar engine. On by
   * default.
   */
  autoSpellCheckWhileTyping?: boolean;
  /**
   * Transcription model chosen in the first-use dialog ('smaller' =
   * Whisper Base, about 150 MB; 'larger' = Whisper Small, about
   * 500 MB). Undefined until the user chooses; the dialog asks.
   */
  transcriptionModel?: 'smaller' | 'larger';
  /**
   * Transcription models whose files have actually downloaded at least
   * once. A chosen model is not a downloaded one: the choice is saved
   * when the user picks it, but the files download later, when
   * transcription first runs — and in 1.9.28 that download could never
   * succeed in the shipped build, so a saved choice silently meant no
   * model at all. Dictation asks again when the chosen model is not in
   * this list. Not a user setting; recorded after a successful load.
   */
  transcriptionModelsDownloaded?: ('smaller' | 'larger')[];
  /**
   * Microphone chosen for dictation (the deviceId from
   * enumerateDevices). Undefined until the user picks one in the
   * microphone dialog or in Settings; dictation asks when more than
   * one microphone is available and none is chosen yet.
   */
  microphoneDeviceId?: string;
  /** Label of the chosen microphone, for display in Settings. */
  microphoneDeviceLabel?: string;
  /** Last notebook open in this library, restored on reopen. Not a user setting; recorded as notebooks are selected. */
  lastNotebookPath?: string;
  /**
   * Built-in templates have been copied into this library's Templates
   * folder. Not a user setting; once set, a built-in copy the user later
   * deletes stays deleted instead of being re-seeded on the next open.
   */
  templatesSeeded?: boolean;
  /**
   * The offer to move cognitive tools from the library root into a
   * notebook was declined for this library. Per-library, like
   * templatesSeeded: declining in one library never hides the offer in
   * another, and the root tools stay visible in Notes and Files either
   * way. Not a user setting.
   */
  rootAssetMoveOfferDismissed?: boolean;
}

export const DEFAULT_SETTINGS: NotebookSettings = {
  autosaveDelay: 900,
  theme: 'dark',
  fontSize: 16,
  showCommandButtons: false,
  shortcuts: {},
  shortcutAliases: {},
  vaultLockMinutes: 15,
  noteEditLockMinutes: 0,
  defaultNoteOpenMode: 'read-only',
  reminderAlerts: false,
  reminderSound: false,
  reminderSoundChoice: 'gentle-chime',
  reminderVolume: 50,
  backgroundReminders: false,
  backgroundReminderTitles: false,
  showOriginalFiles: false,
  customDictionary: [],
  zoomPercent: 100,
  focusRing: 'standard',
  reducedMotion: false,
  autoBackupEnabled: false,
  autoBackupIntervalDays: 7,
  autoBackupKeepCount: 5,
  autoBackupFolder: '',
  lastAutoBackupAt: '',
  calendarOffline: false,
  immersiveFocusMode: false,
  autoFocusGridsOnViewSwitch: false,
  headerSpeech: 'concise',
  autoCapitalization: true,
  autoSpellCheckWhileTyping: true,
};

/**
 * Normalize a stored custom dictionary: lowercase single words, deduped,
 * capped so a pasted list cannot bloat settings.
 */
export function normalizeCustomDictionary(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const words: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const word = entry.trim().toLowerCase();
    if (!/^[a-z]+(?:'[a-z]+)?$/.test(word) || seen.has(word)) continue;
    seen.add(word);
    words.push(word);
    if (words.length >= 5000) break;
  }
  return words;
}

/**
 * Canonical priority values are lowercase single words; display capitalizes
 * them. Lowercasing here keeps stored values stable across the old
 * low/normal/high/urgent set, the new Critical/High/Medium/Low/Optional
 * set, and user-added options, so filters, sorting, and existing task
 * lines keep working.
 */
export const DEFAULT_PRIORITY_OPTIONS = ['critical', 'high', 'medium', 'low', 'optional'];

/**
 * Normalize a stored priority list: keep single-word names (letters, digits,
 * hyphens, underscores), lowercased, drop blanks and duplicates, and fall
 * back to the defaults when nothing valid remains.
 */
export function normalizePriorityOptions(options: unknown): string[] {
  if (!Array.isArray(options)) return [...DEFAULT_PRIORITY_OPTIONS];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const option of options) {
    if (typeof option !== 'string') continue;
    const value = option.trim().toLowerCase();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/.test(value)) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    normalized.push(value);
  }
  return normalized.length ? normalized : [...DEFAULT_PRIORITY_OPTIONS];
}

export function resolvePriorityOptions(settings: NotebookSettings): string[] {
  return normalizePriorityOptions(settings.priorityOptions);
}

/** Display a stored priority name with its first letter capitalized. */
export function formatPriorityName(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

const RESERVED_SHORTCUTS = [
  'F6',
  'Shift+F6',
  'Ctrl+Tab',
  'Ctrl+Shift+Tab',
  'Ctrl+A',
  'Ctrl+C',
  'Ctrl+X',
  'Ctrl+V',
  'Ctrl+Z',
  'Ctrl+Y',
  'Ctrl+Shift+Z',
  // F11 is deliberately NOT reserved: it is the Toggle Focus Mode registry
  // shortcut. The conflict checker still keeps it exclusive, because a
  // second command claiming F11 collides with the registry primary.
];

const NAMED_SHORTCUT_KEYS: Record<string, string> = {
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
};

export function normalizeShortcut(shortcut: string): string {
  if (!shortcut.trim()) return '';
  const parts = shortcut.split('+').map((part) => part.trim().toLowerCase());
  const key = parts.pop() ?? '';
  const namedKey = NAMED_SHORTCUT_KEYS[key];
  if (
    (!namedKey && !/^(?:[a-z0-9=]|f(?:[1-9]|1[0-2]))$/.test(key)) ||
    parts.some((part) => !['ctrl', 'alt', 'shift'].includes(part)) ||
    new Set(parts).size !== parts.length ||
    (!/^f\d+$/.test(key) && !parts.includes('ctrl') && !parts.includes('alt'))
  ) {
    throw new Error('Use Ctrl/Alt plus a letter, number, =, or navigation key, or an F1–F12 key.');
  }
  return [
    ...(parts.includes('ctrl') ? ['Ctrl'] : []),
    ...(parts.includes('alt') ? ['Alt'] : []),
    ...(parts.includes('shift') ? ['Shift'] : []),
    namedKey ?? key.toUpperCase(),
  ].join('+');
}

/**
 * Detect identical shortcut assignments, compared by command id (not label,
 * so two commands that ever share a label cannot mask a real collision).
 * Reserved pane/tab keys, primary shortcuts, and alternate shortcuts all
 * count. The context-aware new-in-current-view command is a single command
 * with one binding, so it is never a duplicate of the creation commands it
 * covers; it is checked like any other command.
 */
export function shortcutConflicts(
  shortcuts: NotebookSettings['shortcuts'],
  aliasShortcuts: NotebookSettings['shortcutAliases'] = {},
  isMac = false,
): string[] {
  const used = new Map<string, { id: string; label: string }>(
    RESERVED_SHORTCUTS.map((shortcut) => [shortcut.toLowerCase(), { id: 'reserved', label: 'Pane/tab navigation' }]),
  );
  const conflicts: string[] = [];
  const claim = (shortcut: string, command: { id: string; label: string }) => {
    const previous = used.get(shortcut.toLowerCase());
    if (previous && previous.id !== command.id) {
      conflicts.push(`${shortcut}: ${previous.label} (${previous.id}) and ${command.label} (${command.id})`);
    } else if (!previous) {
      used.set(shortcut.toLowerCase(), command);
    }
  };
  for (const command of COMMANDS) {
    for (const alias of effectiveShortcutAliases(command, aliasShortcuts)) {
      claim(normalizeShortcut(alias), command);
    }
  }
  for (const command of COMMANDS) {
    const shortcut = normalizeShortcut(shortcuts[command.id] ?? defaultShortcut(command, isMac) ?? '');
    if (!shortcut) continue;
    claim(shortcut, command);
  }
  return conflicts;
}

/**
 * Resolve shortcut conflicts for a load, instead of failing the whole
 * file over them. Explicit bindings win over defaults: first all
 * explicit entries claim their keys (aliases, then primaries, each in
 * registry order; a later explicit entry colliding with an earlier one
 * is dropped, and an explicit entry claiming a reserved key is dropped
 * too, since reserved keys are never valid bindings), then defaults
 * claim only keys still free, and a default that collides is explicitly
 * unbound (''), so the resolution holds at runtime and persists on the
 * next save. A command whose explicit entry was dropped has no surviving
 * entry, so its defaults are considered in the second phase; a command
 * with a surviving explicit entry keeps it and its defaults are skipped.
 * Save-time validation stays strict: the Settings dialog must still
 * refuse a conflicting binding while the user is present to fix it.
 */
function resolveShortcutConflicts(
  shortcuts: Partial<Record<CommandId, string>>,
  aliasShortcuts: Partial<Record<CommandId, string>>,
  isMac = false,
): void {
  const claimed = new Map<string, CommandId | 'reserved'>();
  for (const reserved of RESERVED_SHORTCUTS) claimed.set(reserved.toLowerCase(), 'reserved');
  const tryClaim = (id: CommandId, key: string): 'claimed' | 'same' | 'collided' => {
    if (!key) return 'same';
    const owner = claimed.get(key.toLowerCase());
    if (owner === undefined) {
      claimed.set(key.toLowerCase(), id);
      return 'claimed';
    }
    return owner === id ? 'same' : 'collided';
  };
  for (const command of COMMANDS) {
    if (Object.prototype.hasOwnProperty.call(aliasShortcuts, command.id)) {
      for (const alias of effectiveShortcutAliases(command, aliasShortcuts)) {
        if (tryClaim(command.id, normalizeShortcut(alias)) === 'collided') {
          delete aliasShortcuts[command.id];
        }
      }
    }
  }
  for (const command of COMMANDS) {
    if (Object.prototype.hasOwnProperty.call(shortcuts, command.id)) {
      const primary = normalizeShortcut(shortcuts[command.id] ?? '');
      if (tryClaim(command.id, primary) === 'collided') {
        delete shortcuts[command.id];
      }
    }
  }
  for (const command of COMMANDS) {
    if (!Object.prototype.hasOwnProperty.call(aliasShortcuts, command.id)) {
      for (const alias of command.shortcutAliases ?? []) {
        if (tryClaim(command.id, normalizeShortcut(alias)) === 'collided') {
          aliasShortcuts[command.id] = '';
          break;
        }
      }
    }
  }
  for (const command of COMMANDS) {
    if (!Object.prototype.hasOwnProperty.call(shortcuts, command.id)) {
      const fallback = normalizeShortcut(defaultShortcut(command, isMac) ?? '');
      if (tryClaim(command.id, fallback) === 'collided') {
        shortcuts[command.id] = '';
      }
    }
  }
}

/**
 * The settings that belong to one library, not to the user: whether its
 * built-ins were seeded, which notebook was last open in it, and when
 * it was last backed up. The settings file is mirrored to a shared
 * global copy, and a library with no settings file of its own — every
 * newly created library — falls back to that mirror. Returning those
 * fields from the mirror would make the new library inherit the old
 * one's state: its built-ins would never seed (the Templates folder
 * never appears), its last notebook could restore from the wrong
 * library, and its first automatic backup would wait out the old
 * library's interval. Strip them at the fallback, so a library without
 * its own settings always starts from "not seeded, no last notebook,
 * never backed up" while keeping the user's own preferences.
 */
export function stripLibraryScopedSettings(settings: NotebookSettings): NotebookSettings {
  return {
    ...settings,
    templatesSeeded: undefined,
    lastNotebookPath: undefined,
    lastAutoBackupAt: '',
    rootAssetMoveOfferDismissed: undefined,
  };
}

export function validateSettings(
  value: unknown,
  options?: { resolveConflictingShortcuts?: boolean; isMac?: boolean },
): NotebookSettings {
  if (!value || typeof value !== 'object') throw new Error('Invalid settings.');
  const settings = value as NotebookSettings;
  const vaultLockMinutes = settings.vaultLockMinutes ?? DEFAULT_SETTINGS.vaultLockMinutes!;
  const noteEditLockMinutes = settings.noteEditLockMinutes ?? DEFAULT_SETTINGS.noteEditLockMinutes!;
  const defaultNoteOpenMode =
    settings.defaultNoteOpenMode === undefined ||
    (value as { defaultNoteOpenMode?: unknown }).defaultNoteOpenMode === 'read'
      ? 'read-only'
      : settings.defaultNoteOpenMode;
  const reminderAlerts = settings.reminderAlerts === undefined ? false : settings.reminderAlerts;
  const reminderSound = settings.reminderSound === undefined ? false : settings.reminderSound;
  const reminderSoundChoice =
    settings.reminderSoundChoice === undefined ? 'gentle-chime' : settings.reminderSoundChoice;
  const reminderSoundFile = settings.reminderSoundFile;
  const reminderVolume = settings.reminderVolume === undefined ? 50 : settings.reminderVolume;
  const backgroundReminders = settings.backgroundReminders === undefined ? false : settings.backgroundReminders;
  const backgroundReminderTitles =
    settings.backgroundReminderTitles === undefined ? false : settings.backgroundReminderTitles;
  const showOriginalFiles = settings.showOriginalFiles === undefined ? false : settings.showOriginalFiles;
  const showCommandButtons = settings.showCommandButtons === undefined ? false : settings.showCommandButtons;
  const zoomPercent = settings.zoomPercent === undefined ? 100 : settings.zoomPercent;
  const focusRing = settings.focusRing === undefined ? 'standard' : settings.focusRing;
  const reducedMotion = settings.reducedMotion === undefined ? false : settings.reducedMotion;
  const autoBackupEnabled = settings.autoBackupEnabled === undefined ? false : settings.autoBackupEnabled;
  const autoBackupIntervalDays = settings.autoBackupIntervalDays === undefined ? 7 : settings.autoBackupIntervalDays;
  const autoBackupKeepCount = settings.autoBackupKeepCount === undefined ? 5 : settings.autoBackupKeepCount;
  const autoBackupFolder = settings.autoBackupFolder === undefined ? '' : settings.autoBackupFolder;
  const lastAutoBackupAt = settings.lastAutoBackupAt === undefined ? '' : settings.lastAutoBackupAt;
  const calendarOffline = settings.calendarOffline === undefined ? false : settings.calendarOffline;
  const immersiveFocusMode = settings.immersiveFocusMode === undefined ? false : settings.immersiveFocusMode;
  const autoFocusGridsOnViewSwitch =
    settings.autoFocusGridsOnViewSwitch === undefined ? false : settings.autoFocusGridsOnViewSwitch;
  // Absent in every settings file written before 1.9.44: concise is
  // the default for existing users too, not only new ones.
  const headerSpeech = settings.headerSpeech === undefined ? 'concise' : settings.headerSpeech;
  const autoCapitalization = settings.autoCapitalization === undefined ? true : settings.autoCapitalization;
  const autoSpellCheckWhileTyping =
    settings.autoSpellCheckWhileTyping === undefined ? true : settings.autoSpellCheckWhileTyping;
  const transcriptionModel = settings.transcriptionModel === undefined ? undefined : settings.transcriptionModel;
  const transcriptionModelsDownloaded =
    settings.transcriptionModelsDownloaded === undefined ? undefined : settings.transcriptionModelsDownloaded;
  const microphoneDeviceId = settings.microphoneDeviceId === undefined ? undefined : settings.microphoneDeviceId;
  const microphoneDeviceLabel =
    settings.microphoneDeviceLabel === undefined ? undefined : settings.microphoneDeviceLabel;
  const lastNotebookPath = settings.lastNotebookPath === undefined ? undefined : settings.lastNotebookPath;
  const templatesSeeded = settings.templatesSeeded === undefined ? undefined : settings.templatesSeeded;
  const rootAssetMoveOfferDismissed =
    settings.rootAssetMoveOfferDismissed === undefined ? undefined : settings.rootAssetMoveOfferDismissed;
  if (
    !Number.isInteger(settings.autosaveDelay) ||
    settings.autosaveDelay < 0 ||
    settings.autosaveDelay > 60000 ||
    !['dark', 'light', 'high-contrast'].includes(settings.theme) ||
    !Number.isInteger(settings.fontSize) ||
    settings.fontSize < 12 ||
    settings.fontSize > 32 ||
    typeof showCommandButtons !== 'boolean' ||
    !Number.isInteger(vaultLockMinutes) ||
    vaultLockMinutes < 0 ||
    vaultLockMinutes > 240 ||
    !Number.isInteger(noteEditLockMinutes) ||
    noteEditLockMinutes < 0 ||
    noteEditLockMinutes > 240 ||
    (defaultNoteOpenMode !== 'read-only' && defaultNoteOpenMode !== 'edit') ||
    typeof reminderAlerts !== 'boolean' ||
    typeof backgroundReminders !== 'boolean' ||
    typeof backgroundReminderTitles !== 'boolean' ||
    typeof showOriginalFiles !== 'boolean' ||
    typeof reminderSound !== 'boolean' ||
    (reminderSoundChoice !== 'gentle-chime' && reminderSoundChoice !== 'custom') ||
    (reminderSoundFile !== undefined && typeof reminderSoundFile !== 'string') ||
    !Number.isInteger(reminderVolume) ||
    reminderVolume < 0 ||
    reminderVolume > 100 ||
    !Number.isInteger(zoomPercent) ||
    zoomPercent < 50 ||
    zoomPercent > 200 ||
    (focusRing !== 'standard' && focusRing !== 'high-visibility') ||
    typeof reducedMotion !== 'boolean' ||
    typeof autoBackupEnabled !== 'boolean' ||
    !Number.isInteger(autoBackupIntervalDays) ||
    autoBackupIntervalDays < 1 ||
    autoBackupIntervalDays > 30 ||
    !Number.isInteger(autoBackupKeepCount) ||
    autoBackupKeepCount < 1 ||
    autoBackupKeepCount > 50 ||
    typeof autoBackupFolder !== 'string' ||
    typeof lastAutoBackupAt !== 'string' ||
    typeof calendarOffline !== 'boolean' ||
    typeof immersiveFocusMode !== 'boolean' ||
    typeof autoFocusGridsOnViewSwitch !== 'boolean' ||
    (headerSpeech !== 'concise' && headerSpeech !== 'standard') ||
    typeof autoCapitalization !== 'boolean' ||
    typeof autoSpellCheckWhileTyping !== 'boolean' ||
    (transcriptionModel !== undefined && transcriptionModel !== 'smaller' && transcriptionModel !== 'larger') ||
    (transcriptionModelsDownloaded !== undefined &&
      (!Array.isArray(transcriptionModelsDownloaded) ||
        transcriptionModelsDownloaded.some((model) => model !== 'smaller' && model !== 'larger'))) ||
    (microphoneDeviceId !== undefined && typeof microphoneDeviceId !== 'string') ||
    (microphoneDeviceLabel !== undefined && typeof microphoneDeviceLabel !== 'string') ||
    (lastNotebookPath !== undefined && typeof lastNotebookPath !== 'string') ||
    (templatesSeeded !== undefined && typeof templatesSeeded !== 'boolean') ||
    (rootAssetMoveOfferDismissed !== undefined && typeof rootAssetMoveOfferDismissed !== 'boolean') ||
    !settings.shortcuts ||
    typeof settings.shortcuts !== 'object' ||
    Array.isArray(settings.shortcuts)
  )
    throw new Error('Invalid settings values.');
  const shortcuts: NotebookSettings['shortcuts'] = {};
  for (const [id, shortcut] of Object.entries(settings.shortcuts)) {
    // Settings files outlive commands: a binding saved for a command that
    // was later removed or renamed must not fail the whole file. Drop
    // unknown ids; a non-string binding for a surviving command still
    // throws, since that indicates a damaged file rather than staleness.
    if (!COMMANDS.some((command) => command.id === id)) continue;
    if (typeof shortcut !== 'string') {
      throw new Error('Invalid command shortcut.');
    }
    shortcuts[id as CommandId] = normalizeShortcut(shortcut);
  }
  const aliasShortcuts: Partial<Record<CommandId, string>> = {};
  if (
    settings.shortcutAliases &&
    typeof settings.shortcutAliases === 'object' &&
    !Array.isArray(settings.shortcutAliases)
  ) {
    for (const [id, shortcut] of Object.entries(settings.shortcutAliases)) {
      if (!COMMANDS.some((command) => command.id === id)) continue;
      if (typeof shortcut !== 'string') {
        throw new Error('Invalid command shortcut.');
      }
      aliasShortcuts[id as CommandId] = normalizeShortcut(shortcut);
    }
  }
  const conflicts = shortcutConflicts(shortcuts, aliasShortcuts, options?.isMac ?? false);
  if (conflicts.length) {
    if (options?.resolveConflictingShortcuts) {
      resolveShortcutConflicts(shortcuts, aliasShortcuts, options?.isMac ?? false);
    } else {
      throw new Error(`Shortcut conflicts: ${conflicts.join('; ')}`);
    }
  }
  return {
    autosaveDelay: settings.autosaveDelay,
    theme: settings.theme,
    fontSize: settings.fontSize,
    showCommandButtons,
    shortcuts,
    shortcutAliases: aliasShortcuts,
    vaultLockMinutes,
    noteEditLockMinutes,
    defaultNoteOpenMode,
    reminderAlerts,
    reminderSound,
    reminderSoundChoice,
    reminderSoundFile,
    reminderVolume,
    backgroundReminders,
    backgroundReminderTitles,
    showOriginalFiles,
    customDictionary: normalizeCustomDictionary(settings.customDictionary),
    zoomPercent,
    focusRing,
    reducedMotion,
    autoBackupEnabled,
    autoBackupIntervalDays,
    autoBackupKeepCount,
    autoBackupFolder,
    lastAutoBackupAt,
    calendarOffline,
    immersiveFocusMode,
    autoFocusGridsOnViewSwitch,
    headerSpeech,
    autoCapitalization,
    autoSpellCheckWhileTyping,
    transcriptionModel,
    transcriptionModelsDownloaded,
    microphoneDeviceId,
    microphoneDeviceLabel,
    lastNotebookPath,
    templatesSeeded,
    rootAssetMoveOfferDismissed,
  };
}

/**
 * Status text for a failed settings load. The main process reports a
 * reason code when it knows one (the library settings file could not be
 * read, or it failed its validity check); anything else keeps the
 * generic message, so older or wrapped errors still read as before.
 */
export function settingsLoadStatusMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('settings-load: library-read-failed')) {
    return 'Could not load settings: the settings file could not be read.';
  }
  if (message.includes('settings-load: library-validation-failed')) {
    // The main process appends the underlying validation error after the
    // reason code; surface it so the next report names the failing check
    // instead of only the failure class.
    const detail = message
      .split('settings-load: library-validation-failed')[1]
      ?.replace(/^[:\s]+/, '')
      .replace(/\.+$/, '');
    return detail
      ? `Could not load settings: the settings file failed its validity check (${detail}).`
      : 'Could not load settings: the settings file failed its validity check.';
  }
  return 'Could not load settings.';
}
