# Keyboard shortcuts

Generated from `src/shared/command-registry.ts` by `npm run docs:shortcuts`.

On macOS, use Command (⌘) in place of Ctrl and Option in place of Alt.

| Shortcut       | Command                                   |
| -------------- | ----------------------------------------- |
| Ctrl+N         | New in current view                       |
| Ctrl+Shift+B   | Back up library                           |
| Ctrl+Shift+O   | Open in external app                      |
| Ctrl+Q         | Quick Task                                |
| Ctrl+Alt+L     | Add link                                  |
| Ctrl+Alt+D     | Dictate                                   |
| F9             | Mute or unmute microphone while dictating |
| Ctrl+0         | Contents view                             |
| Ctrl+1         | Libraries                                 |
| Ctrl+2         | Notebooks                                 |
| Ctrl+3         | Notes & Files                             |
| Ctrl+Shift+V   | Organize library                          |
| Alt+ArrowLeft  | Back in history                           |
| Alt+ArrowRight | Forward in history                        |
| Ctrl+Shift+I   | Import file                               |
| Ctrl+Shift+X   | Export note…                              |
| Ctrl+Shift+W   | Capture webpage…                          |
| Ctrl+Shift+E   | Reveal selected item in Explorer          |
| Ctrl+Shift+Y   | Encrypt current note…                     |
| Ctrl+Shift+F   | Convert current note to another format…   |
| Ctrl+Shift+G   | Convert current note to outline…          |
| Ctrl+Shift+M   | Insert image or attachment                |
| Ctrl+Shift+C   | Citation generator…                       |
| Ctrl+Shift+J   | Bibliography…                             |
| Ctrl+Alt+S     | Settings                                  |
| F7             | Spelling and Grammar Check                |
| Shift+F7       | Thesaurus                                 |
| Ctrl+Shift+N   | New note from template                    |
| Ctrl+Shift+S   | Save note as template…                    |
| Ctrl+Shift+A   | Annotate selection                        |
| Ctrl+Alt+A     | Annotate PDF selection                    |
| Ctrl+Alt+P     | Annotate this paragraph/heading/cell      |
| Ctrl+6         | Open Reminders                            |
| Ctrl+Shift+R   | Open Reminders                            |
| Ctrl+5         | Calendar                                  |
| Ctrl+7         | Cognitive tools                           |
| Ctrl+8         | Favorites view                            |
| Ctrl+9         | Templates view                            |
| Ctrl+B         | Bold                                      |
| Ctrl+I         | Italic                                    |
| Ctrl+Alt+1     | Heading 1                                 |
| Ctrl+Alt+2     | Heading 2                                 |
| Ctrl+Alt+3     | Heading 3                                 |
| Ctrl+Alt+4     | Heading 4                                 |
| Ctrl+Alt+5     | Heading 5                                 |
| Ctrl+Alt+6     | Heading 6                                 |
| Ctrl+Alt+8     | Bulleted list                             |
| Ctrl+Alt+7     | Numbered list                             |
| Ctrl+Alt+9     | Checkbox list                             |
| Ctrl+Alt+Q     | Quote                                     |
| Ctrl+Alt+C     | Code block                                |
| Ctrl+Shift+L   | Insert link                               |
| Ctrl+K         | Insert link                               |
| Ctrl+Alt+T     | Insert table                              |
| Alt+=          | Insert math                               |
| Ctrl+O         | Open library                              |
| Ctrl+S         | Save note                                 |
| Ctrl+4         | Tasks                                     |
| Ctrl+D         | Toggle note bookmark                      |
| Ctrl+Alt+F     | Add to Favorites                          |
| Ctrl+Alt+H     | Bookmark heading at cursor                |
| Ctrl+Alt+B     | Bookmark position at cursor               |
| Ctrl+Alt+J     | Jump to next bookmark                     |
| Ctrl+PageDown  | Next spreadsheet sheet                    |
| Ctrl+PageUp    | Previous spreadsheet sheet                |
| F11            | Toggle Focus Mode                         |
| Ctrl+M         | Edit tags and metadata…                   |
| Ctrl+W         | Close current item                        |
| Ctrl+E         | Toggle read-only/edit mode                |
| Ctrl+R         | Enable reading mode                       |
| Ctrl+F         | Find in document                          |
| F3             | Find next match                           |
| Shift+F3       | Find previous match                       |
| F8             | Toggle right pane                         |
| Alt+Q          | Open search                               |
| Ctrl+Shift+P   | Command Palette                           |
| F5             | Refresh links                             |
| F1             | User Guide                                |
| Ctrl+Shift+U   | Check for Updates                         |
| Ctrl+Shift+H   | About A11y Notebook                       |

Quick Task has no default shortcut on macOS; assign one in Settings.

## Navigation keys

| Shortcut                                                             | Action                                         |
| -------------------------------------------------------------------- | ---------------------------------------------- |
| F6 / Shift+F6                                                        | Move to the next / previous pane               |
| Ctrl+Tab / Ctrl+Shift+Tab                                            | Switch open tabs                               |
| In the library tree: Up/Down, Left/Right, Home/End                   | Move, expand, and collapse                     |
| In the library tree: Enter, F2, Delete, `*`, first-letter type-ahead | Open, rename, delete, expand siblings, or find |
| In the library tree: Alt+Up/Down                                     | Move into the previous / next notebook         |
| In the library tree: Alt+Shift+Up/Down                               | Move out one level                             |
| In the library tree: Ctrl+X / Ctrl+C / Ctrl+V                        | Cut / copy / paste                             |

## Feature navigation

These are defaults; Settings can change command bindings. Help and the command palette show active bindings.
Standard text editing and pane/tab navigation are reserved.

| Context               | Keys / behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Global context menu   | Shift+F10 / Applications key / right-click; arrows, Home/End, type-ahead, Enter/Space, Escape                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Rich-text toolbar     | One tab stop; Left/Right, Home/End; Tab leaves toolbar                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Outline/mind-map tree | Arrows; Enter new item; Tab/Shift+Tab indent/outdent; Alt+Up/Down reorder                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Editable grid         | Arrows move the active cell; Shift+Arrows extend the selection; Ctrl+Arrows jump to the start or end of the next or previous block of filled cells; F2 edits; typing starts editing; Enter commits and moves to the first column of the next row; Shift+Enter adds a line in the cell; Ctrl+S saves the grid; Tab commits and moves to the next cell; Escape cancels; Delete or Backspace clears the selected cells; Ctrl+C copies, Ctrl+X cuts, Ctrl+V pastes; Ctrl+Z undoes the last grid change, Ctrl+Shift+Z or Ctrl+Y redoes it; Space in a header cell sorts by that header; Alt+Shift+C adds or removes the current row as a header row, Alt+Shift+R adds or removes the current column as a header column; Shift+F10 opens the cell menu (set headers, insert row above, insert column to the left) |
| Spreadsheet grid      | Arrows move the active cell; Shift+Arrows extend the selection; Ctrl+Arrows jump to the start or end of the next or previous block of filled cells; F2 edits; typing starts editing; Enter commits and moves to the first column of the next row; Shift+Enter commits and moves up; Ctrl+S saves the spreadsheet; Tab commits and moves to the next cell; Escape cancels; Ctrl+Z undoes the last spreadsheet change, Ctrl+Shift+Z or Ctrl+Y redoes it; Ctrl+PageUp and Ctrl+PageDown switch sheets; Alt+Shift+C adds or removes the current row as a header row, Alt+Shift+R adds or removes the current column as a header column                                                                                                                                                                          |
| Details grid          | Arrows/Home/End navigate cells and headers; Enter opens or sorts; Space selects or sorts; F2 renames; Ctrl+X / Ctrl+C / Ctrl+V cut, copy, and paste                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Flashcards            | Tab to Show answer, then Again/Hard/Good/Easy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

## Customize and capture

Settings exposes a **Keyboard Shortcuts** heading. Every command has a manual textbox and an optional
**Capture Shortcut for [command]** button. Activate it, then press Ctrl/Alt plus a letter or number, or F1–F12
with optional Ctrl/Alt/Shift modifiers. Capture normalizes the combination into that command's draft textbox;
**Save settings** applies it and **Cancel** discards draft changes.

**Escape** or **Cancel capture** cancels without closing Settings or changing the old binding. **Tab** cancels
and continues dialog navigation. A different capture button replaces the listener. Reset, save and close stop capture.
Modifier-only presses wait; repeats, IME/composition, AltGraph and unsupported keys do not replace the old value.
Existing conflict checks apply to defaults, custom assignments, fixed aliases, and reserved navigation/editing keys.
Listening and validation feedback are announced; successful capture focuses the textbox and cancellation returns
focus to the capture button (Tab instead continues navigation). App shortcuts and native accelerators are suspended
while listening. Operating-system-reserved combinations may not reach the app and cannot always be intercepted.

Under **Appearance and interface**, **Show command/action buttons in the UI** restores the button-rich layout, including the Grid editor and spreadsheet button strips; with it off, those actions stay on the cell context menu and the keyboard, including Ctrl+S.
It defaults off (also for older settings), keeps the native menu in either mode, and applies on Save settings.
Browser-only development retains accessible command buttons without a native menu.
