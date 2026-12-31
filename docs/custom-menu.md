# Replacing or customizing the in-game menu and touch controls

By default (`overlay: "wasm"`), `wasmemu` renders its in-game pause menu and per-system touch
controls through the shared `runtime/wasmemu-ui.wasm` module (`forge-wasm-ui`):

- **Mini-frontend pause menu**: a stripped-down version of the emuforge frontend (categorized
  Video/Audio/System/Enhancements/Input settings, 16 languages, visual savestate thumbnail grid,
  game saves export/import, disc swap, key/gamepad remapping, and live touch settings), matching
  the standalone cores.
- **Per-system WASM touch controls**: powered directly by `forge_app::touch_controls`, including
  Overlay and Bezel modes, console-themed bezels, dirty-rect canvas blitting, and dynamic mid-game
  controller switching (such as `cabemu`'s 12 arcade layouts, floating balltop joysticks, analog
  pedals, PlayStation Digital/DualShock, N64 octagonal gate, and DS touchscreen taps).

## Disabling the direct WASM overlay (power-user JS mode)

If your web application has its own UI shell, pause menu, or custom touch controls, disable the
built-in WASM overlay completely:

```js
import { createPlayer } from "https://wasmemu.emuforge.org/wasmemu.mjs";

const player = await createPlayer("#game", {
  core: "cabemu",
  game: "/games/arcade.zip",
  dataUrl: "https://wasmemu.emuforge.org/",
  overlay: "none",
  hud: "hidden",
});
```

Or declaratively with `<emuforge-player>`:

```html
<emuforge-player core="ps1" src="/games/demo.chd" no-overlay no-hud></emuforge-player>
```

When `overlay: "none"` is set:

- `wasmemu` never fetches or instantiates `runtime/wasmemu-ui.wasm` (zero extra download or CPU).
- Pressing `Esc`, `F1`, the gamepad Guide button, `Start + Select`, or `L3 + R3` still pauses and
  resumes the core cleanly and fires `onMenuToggle` (and `emuforge:menuToggle`).
- Dynamic mid-game controller changes (for example `cabemu` switching to `"drive"`, `"gun"`, or
  `"6"`, or `ps1emu` switching to `"dualshock"`) fire `onControllerChange` (and
  `emuforge:controllerChange`).
- Every core setting, save state, battery save, display option, keybinding, and external
  controller/touch input is exposed through `PlayerHandle`.

You can also disable only one layer while keeping the other:

- `menu: "none"` (keeps WASM touch controls, lets your JS render the pause menu).
- `touch: "none"` (keeps the WASM mini-frontend pause menu, disables WASM touch controls).

## Reference JavaScript example

The repository ships a complete, isolated reference overlay in `examples/custom-js-ui/` (not
included in the default runtime bundle):

- `examples/custom-js-ui/overlay.mjs`: full HTML/CSS pause menu (Quick actions, Save States grid,
  Core Settings generated dynamically from `player.getHello().settings`, Display controls, and
  Keyboard remapping) wired exclusively to `PlayerHandle`.
- `examples/custom-js-ui/touch.mjs`: optional pure-DOM multi-touch overlay feeding
  `player.setExternalInput({ buttons, axes, triggers })`.
- `examples/custom-js-ui/index.html`: standalone page mounting `createPlayer(..., { overlay: "none",
  hud: "hidden" })` with `attachCustomJsOverlay(player, stage)`.

## Full headless control surface on `PlayerHandle`

When building a custom UI with `overlay: "none"`, these methods mirror every feature of the
default overlay:

- **Core metadata & settings**: `getHello()`, `getController()`, `getSettings()`,
  `setSetting(id, value)`, `resetSettings()`.
- **Display & audio**: `getDisplay()`, `setDisplay({ aspect, integerScale, smoothScaling,
  showStats, volume, muted, fastForward })`, `setFullscreen(on)`, `screenshot()`.
- **Save states & battery saves**: `listStates()`, `saveState(slot)`, `loadState(slot)`,
  `deleteState(slot)`, `exportSave()`, `importSave(bytes)`.
- **Controls, touch & discs**: `getKeyMap()`, `setKeyMap(map)`, `getTouch()`, `setTouch({ mode,
  opacity, scale })`, `setExternalInput({ buttons, axes, triggers })`, `setPointer(dot, buttons)`,
  `swapDisc(files)`.
- **Lifecycle**: `openMenu()`, `closeMenu()`, `toggleMenu()`, `pause()`, `resume()`, `reset(hard)`,
  `closeGame()`, `destroy()`.
