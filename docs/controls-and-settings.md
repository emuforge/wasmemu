# Controls and in-game settings

`wasmemu` includes an in-game pause and settings overlay designed to work equally well with a
**mouse**, **keyboard**, **touchscreen**, or **gamepad**, without leaving the embedded viewport.

## Opening the in-game menu

| Input method | How to open or close the menu |
|---|---|
| Mouse | Click the **Menu** pill in the top-left HUD bar (auto-hides during play, reappears on hover) |
| Keyboard | Press `Esc` or `F1` |
| Touch | Tap the **Menu** pill on the virtual controller or top HUD bar |
| Gamepad | Press the Guide/Home button, `Start + Select`, or `L3 + R3` |

Opening the menu pauses emulation automatically and restores focus cleanly when closed.

## Navigating the menu

- **Mouse and Touch**: click or tap any tab, button, toggle, dropdown, or slider directly.
- **Keyboard**: `ArrowUp` / `ArrowDown` move focus, `ArrowLeft` / `ArrowRight` adjust sliders and
  cycle choices, `[` and `]` switch tabs, `Enter` activates, `Esc` closes.
- **Gamepad**: D-Pad or left stick navigates items and adjusts sliders/choices, South button (`A` /
  Cross) confirms, East button (`B` / Circle) closes, `L1` / `R1` switch menu tabs.

## Menu sections and embedder customization

Every section and action in the built-in menu can be configured, pre-set with defaults, or disabled
by the host site. See [JavaScript and HTML API](api.md#customizing-menu-features-and-defaults) for
the full option reference, or [Replacing or customizing the menu](custom-menu.md) to supply your own
UI.

- **Quick Actions**: Resume, Reset & Power Cycle (`allowReset` / `no-reset`), Screenshot
  (`allowScreenshot` / `no-screenshot`), Swap Disc (`allowDiscSwap` / `no-disc-swap`), Open Another
  Game (`allowOpenGame` / `no-open`), and Quit Game (`allowCloseGame` / `no-close`, which stops the
  running session, flushes saves, and returns the player to the default load-game screen).
- **Save States** (`allowSaveStates` / `no-save-states`, slot count via `saveSlots` / `save-slots`):
  configurable slots per game (default 6) with live preview thumbnails, Save/Load/Delete, and file
  Export/Import (`.state`).
- **Battery Saves** (`allowBatterySaves` / `no-saves`): automatic background persistence to browser
  storage (plus Save Now, Export `.sav`, and Import `.sav`). PlayStation and Dreamcast memory cards
  are persisted automatically alongside battery RAM.
- **Core Settings** (`allowCoreSettings` / `no-core-settings`, defaults via `settings`): generated
  dynamically from the core's `emuforge_hello` settings schema and localized automatically across
  all 16 languages from `frontend`'s catalog. Grouped into **Video**, **Audio**, **Enhancements**,
  **Input**, and **System**, showing an **Applies after reset** badge when a reset is required.
- **Display & Audio** (`allowDisplaySettings` / `no-display-settings`, defaults via `aspect`,
  `integerScale`, `smoothScaling`, `showStats`, `volume`, `muted`, `language`): aspect ratio,
  integer/smooth scaling, performance overlay (`FPS` and active `WebGPU`/`WebGL2`/`2D` backend),
  volume, and UI language selector across all 16 emuforge languages.
- **Controls** (`allowControls` / `no-controls`, defaults via `touch`, `touchOpacity`, `touchScale`,
  `keyMap`): live gamepad connection status, virtual touch controls mode (`Auto`, `Always on`,
  `Off`), opacity and scale sliders, interactive per-button keyboard remapping, and reset to
  defaults.
- **About** (`allowAbout` / `no-about`): core ID, version/commit, active renderer, channel,
  license, and confirmation that no BIOS files are required.

To keep an embedded kiosk or showcase stateless across page reloads, pass `persistPrefs: false`
(`no-persist-prefs`) so user menu tweaks stay active only for the current session.

## Virtual multi-touch controls and direct pointer input

- In `Auto` mode, virtual touch controls appear automatically on the first touch event and hide
  automatically as soon as a physical gamepad sends input.
- The layout adapts dynamically to each core's declared buttons, adding an analog thumbstick for 3D
  consoles (Nintendo 64, Dreamcast, PlayStation).
- Direct pointer/touch taps on the game canvas are forwarded to cores that support touchscreens,
  light guns, or mice (such as Nintendo DS and NES Zapper).
