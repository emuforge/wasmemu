# JavaScript and HTML API

## `<emuforge-player>` HTML attributes

| Attribute | Type | Default | Description |
|---|---|---|---|
| `core` | string | `"nes"` | Core ID (`ps1emu`) or system alias (`ps1`, `n64`, `dc`, `snes`, `gba`, etc.) |
| `src` | string | none | URL of a single game file (omit to show local file picker / drag-and-drop) |
| `files` | JSON array | none | Multi-file array (`[{"name":"game.cue","url":"..."},...]`); can also be passed via a child `<script type="application/json">` |
| `data` | string | module dir | Base URL of the `wasmemu` bundle or hosted distribution |
| `channel` | `"stable" \| "nightly"` | `"stable"` | Core release channel to resolve from `data` |
| `wasm` | string | none | Explicit `.wasm` URL (bypasses manifest lookup) |
| `gpu` | string | none | Explicit `<id>-gpu.mjs` plugin URL when using `wasm` |
| `language` | string | `"auto"` | UI locale code (`en`, `es`, `pt`, `fr`, `de`, `it`, `nl`, `pl`, `ru`, `tr`, `vi`, `da`, `ja`, `zh-CN`, `zh-TW`, `ko`, or `auto`) |
| `overlay` | `"wasm" \| "none"` | `"wasm"` | Direct WebAssembly overlay (`wasmemu-ui.wasm` mini-frontend menu and per-system touch controls); `"none"` or `no-overlay` disables both without fetching `wasmemu-ui.wasm` |
| `touch` | `"auto" \| "on" \| "off" \| "none"` | `"auto"` | On-screen virtual touch controller mode (`"none"` disables built-in WASM touch controls for a custom overlay) |
| `touch-opacity` | number (`0.2..1`) | `0.78` | Initial opacity of on-screen touch controls |
| `touch-scale` | number (`0.6..1.4`) | `1.0` | Initial scale of on-screen touch controls |
| `hud` | `"auto" \| "always" \| "hidden"` | `"auto"` | Top floating Menu / Fullscreen HUD bar visibility (`"auto"` reveals on top-edge hover and stays hidden during touch play; `no-hud` sets `"hidden"`) |
| `menu` | `"wasm" \| "default" \| "none"` | `"wasm"` | Built-in pause/settings menu (`"none"` or `no-menu` disables it and fires `emuforge:menuToggle` for a custom UI) |
| `aspect` | `"console" \| "4:3" \| "16:9" \| "stretch"` | `"console"` | Display aspect ratio |
| `integer-scale` | boolean attr | off | Enable integer pixel scaling by default |
| `smooth-scaling` | boolean attr | off | Enable smooth linear canvas scaling by default |
| `stats` | boolean attr | off | Show FPS and renderer backend badge by default |
| `volume` | number (`0..1`) | `1.0` | Initial audio volume |
| `muted` | boolean attr | off | Start muted |
| `autostart` | boolean attr | off | Boot immediately when `src` or `files` is present |
| `save-slots` | integer (`1..10`) | `6` | Number of save-state slots shown in the Save States tab |
| `no-persist-prefs` | boolean attr | off | Disable persisting user menu tweaks across reloads (`persistPrefs: false`) |
| `settings` | JSON object | `{}` | Initial core setting overrides (e.g. `'{"render_scale":"2x"}'`) |
| `key-map` | JSON object | core defaults | Initial keyboard binding overrides (`{ [buttonIndex]: KeyboardEvent.code }`) |
| `game-id` | string | hashed | Stable storage key for saves and save states |
| `game-name` | string | filename | Display/download name for saves and screenshots |
| `storage-namespace` | string | `"default"` | Isolates IndexedDB storage between apps or user profiles |

## Customizing menu features and defaults

Embedders hosting a fixed single-game page (or a locked-down showcase) can selectively hide any
built-in menu tab or action using `allow*` options in `createPlayer()` or `no-*` / `allow-*="false"`
attributes on `<emuforge-player>`:

| Menu / HUD feature | JS option (default `true`) | HTML attribute to disable | Notes |
|---|---|---|---|
| Quit / Close game (return to cover screen) | `allowCloseGame` | `no-close` / `allow-close="false"` | Disable when embedding a single fixed game |
| Open another game & drag-and-drop | `allowOpenGame` | `no-open` / `allow-open="false"` | Hides file picker and blocks dropping local files |
| Save States tab | `allowSaveStates` | `no-save-states` | Pair with `saveSlots` (`save-slots`) to tune slot count |
| Battery Saves tab | `allowBatterySaves` | `no-saves` | Battery RAM still auto-saves unless a custom `storage` adapter overrides it |
| Core Settings tab | `allowCoreSettings` | `no-core-settings` | Pre-set core options with `settings` (`settings='{...}'`) |
| Display & Audio tab | `allowDisplaySettings` | `no-display-settings` | Pre-set defaults via `aspect`, `integerScale`, `smoothScaling`, `showStats`, `volume`, `muted`, `language` |
| Controls tab | `allowControls` | `no-controls` | Pre-set defaults via `touch`, `touchOpacity`, `touchScale`, `keyMap` |
| Fast forward pill | `allowFastForward` | `no-fast-forward` | Hides the Fast Forward button in the HUD |
| Fullscreen pill | `allowFullscreen` | `no-fullscreen` | Hides the Fullscreen button in the HUD |
| Screenshot action | `allowScreenshot` | `no-screenshot` | Hides Screenshot in Quick Actions |
| Reset & Power Cycle actions | `allowReset` | `no-reset` | Hides Reset and Power Cycle in Quick Actions |
| Swap Disc action | `allowDiscSwap` | `no-disc-swap` | Hides Swap Disc on multi-disc systems |
| About tab | `allowAbout` | `no-about` | Hides the About / license summary tab |

Example fixed-game embed where players cannot close or swap out the game, with 2x internal
resolution enabled by default:

```html
<emuforge-player
  core="ps1"
  src="/games/demo.chd"
  data="https://wasmemu.emuforge.org/"
  channel="nightly"
  no-close
  no-open
  no-disc-swap
  settings='{"render_scale":"2x","pgxp":"Memory"}'
></emuforge-player>
```

## `createPlayer(target, options)`

```js
import { createPlayer } from "https://wasmemu.emuforge.org/wasmemu.mjs";

const player = await createPlayer("#game", {
  core: "ps1",
  game: "/games/demo.chd",
  dataUrl: "https://wasmemu.emuforge.org/",
  channel: "stable",
  language: "auto",
  touch: "auto",
  aspect: "console",
  showStats: false,
  settings: {
    render_scale: "2x",
  },
  storage: myStorageAdapter,
  onReady(info) {},
  onSave(info) {},
  onError(err) {},
});
```

### Returned `PlayerHandle` methods

- `player.loadGame(gameOrFiles, options?)`: load a new game URL, `File`/`Blob`, `ArrayBuffer`, or
  multi-file array (optionally switching `core`).
- `player.closeGame()`: stop the running game, flush dirty saves, and return the player to the
  default cover/load screen (emits `close` / `onClose`).
- `player.openMenu()`, `player.closeMenu()`, `player.toggleMenu()`: control the pause/settings
  overlay programmatically.
- `player.pause()`, `player.resume()`, `player.reset(hard?)`: control execution.
- `player.setSetting(id, value)` / `player.getSettings()` / `player.resetSettings()` / `player.getHello()`: inspect and update core settings live.
- `player.getDisplay()` / `player.setDisplay(opts)` / `player.setFullscreen(on)` / `player.screenshot()`: control video, audio, stats, and fullscreen.
- `player.getTouch()` / `player.setTouch(opts)` / `player.getKeyMap()` / `player.setKeyMap(map)` / `player.swapDisc(files)`: control input and multi-disc swaps.
- `player.setLanguage(code)`: switch UI locale at runtime.
- `player.listStates()` / `player.saveState(slot)` / `player.loadState(slot)` / `player.deleteState(slot)` / `player.exportSave()` / `player.importSave(bytes)`: manage save states and battery saves.
- `player.on(event, fn)` / `player.off(event, fn)`: subscribe to `coreLoaded`, `ready`, `close`,
  `save`, `error`, `menuToggle`, `menuOpen`, `menuClose`.
- `player.destroy()`: stops the worker, flushes dirty saves, destroys WebGPU/WebGL2 and WebAudio
  resources, and cleans up the Shadow DOM.

See [Replacing or customizing the menu](custom-menu.md) for a full example of running `wasmemu`
with `menu: "none"` and your own application UI.

## Custom storage adapter (for web applications)

By default, battery saves, memory cards, save states, and preferences are persisted in browser
IndexedDB. Web applications with user accounts and backend APIs can pass a partial or complete
`storage` object to sync saves with their own server:

```js
const storage = {
  async loadSave(gameKey) {
    const resp = await fetch(`/api/saves/${encodeURIComponent(gameKey)}`);
    return resp.ok ? new Uint8Array(await resp.arrayBuffer()) : null;
  },
  async saveSave(gameKey, bytes) {
    await fetch(`/api/saves/${encodeURIComponent(gameKey)}`, {
      method: "PUT",
      body: bytes,
    });
  },
};
```

Any omitted method falls back to the built-in IndexedDB adapter.

## Theming with CSS custom properties

Host pages can theme the Shadow DOM player cleanly without piercing internals:

```css
emuforge-player {
  --we-bg: #0b0e14;
  --we-panel: rgba(15, 20, 30, 0.94);
  --we-accent: #5cb8ff;
  --we-text: #eef2f8;
  --we-radius: 12px;
}
```
