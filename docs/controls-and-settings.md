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

## Menu sections

- **Quick Actions**: Resume, Reset, Power Cycle, Screenshot, Swap Disc (on disc systems), and Open
  Another Game.
- **Save States**: 6 slots per game with live preview thumbnails, one-click Save/Load/Delete, and
  file Export/Import (`.state`).
- **Battery Saves**: automatic background persistence to browser storage (plus Save Now, Export
  `.sav`, and Import `.sav`). PlayStation and Dreamcast memory cards are persisted automatically
  alongside battery RAM.
- **Core Settings**: generated dynamically from the core's `emuforge_hello` settings schema and
  grouped into **Video**, **Audio**, **Enhancements**, **Input**, and **System**. Changes apply
  immediately when the core supports live updates, or show an **Applies after reset** badge when a
  reset is required.
- **Display & Audio**: Aspect ratio (`Console default`, `4:3`, `16:9`, `Stretch`), integer scaling,
  smooth scaling, performance overlay (`FPS` and active `WebGPU`/`WebGL2`/`2D` backend), volume,
  and UI language selector across all 16 emuforge languages.
- **Controls**: live gamepad connection status, virtual touch controls mode (`Auto`, `Always on`,
  `Off`), opacity and scale sliders, interactive per-button keyboard remapping, and reset to
  defaults.
- **About**: core ID, version/commit, active renderer, channel, license, and confirmation that no
  BIOS files are required.

## Virtual multi-touch controls and direct pointer input

- In `Auto` mode, virtual touch controls appear automatically on the first touch event and hide
  automatically as soon as a physical gamepad sends input.
- The layout adapts dynamically to each core's declared buttons, adding an analog thumbstick for 3D
  consoles (Nintendo 64, Dreamcast, PlayStation).
- Direct pointer/touch taps on the game canvas are forwarded to cores that support touchscreens,
  light guns, or mice (such as Nintendo DS and NES Zapper).
