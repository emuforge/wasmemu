# Custom JavaScript Overlay Example

By default, `wasmemu` renders its pause menu and per-system touch controls through the shared
`wasmemu-ui.wasm` module (`overlay: "wasm"`), matching the emuforge mini-frontend and
`forge_app::touch_controls` (including `cabemu`'s dynamic arcade layouts, Overlay/Bezel modes,
and 16-language UI).

If your website or web app wants full control over the menu or touch UI in plain JavaScript,
React, Vue, or Svelte, pass `overlay: "none"` (and optionally `hud: "hidden"`). When
`overlay: "none"` is set, `wasmemu` does not fetch or instantiate `wasmemu-ui.wasm` at all.

This folder is a complete, zero-dependency reference implementation showing how to build your own
menu and virtual touch controls against the public `PlayerHandle` API:

- `overlay.mjs`: Hooks into `menuToggle`, `coreLoaded`, `close`, `getHello()`, `getSettings()`,
  `setSetting()`, `getDisplay()`, `setDisplay()`, `listStates()`, `saveState()`, `loadState()`,
  `deleteState()`, `exportSave()`, `getKeyMap()`, `setKeyMap()`, and `setExternalInput()`.
- `touch.mjs`: Optional pure-DOM multi-touch D-pad, analog stick, and face buttons feeding
  `player.setExternalInput(...)`.
- `overlay.css`: Standalone styling for the example dialog and touch controls.
- `index.html`: Minimal page wiring `createPlayer(..., { overlay: "none", hud: "hidden" })` with
  `attachCustomJsOverlay(player, stage)`.
