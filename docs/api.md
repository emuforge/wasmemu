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
| `touch` | `"auto" \| "on" \| "off"` | `"auto"` | On-screen virtual touch controller mode |
| `hud` | `"auto" \| "always" \| "hidden"` | `"auto"` | Top floating HUD visibility (`"auto"` hides completely when idle; `no-hud` sets `"hidden"`) |
| `menu` | `"default" \| "none"` | `"default"` | Built-in pause/settings menu (`"none"` or `no-menu` disables it and fires `emuforge:menuToggle` for a custom UI) |
| `aspect` | `"console" \| "4:3" \| "16:9" \| "stretch"` | `"console"` | Display aspect ratio |
| `stats` | boolean attr | off | Show FPS and renderer backend badge |
| `autostart` | boolean attr | off | Boot immediately when `src` or `files` is present |
| `game-id` | string | hashed | Stable storage key for saves and save states |
| `game-name` | string | filename | Display/download name for saves and screenshots |
| `storage-namespace` | string | `"default"` | Isolates IndexedDB storage between apps or user profiles |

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
- `player.openMenu()`, `player.closeMenu()`, `player.toggleMenu()`: control the pause/settings
  overlay programmatically.
- `player.pause()`, `player.resume()`, `player.reset(hard?)`: control execution.
- `player.setSetting(id, value)` / `player.getSettings()` / `player.resetSettings()` / `player.getHello()`: inspect and update core settings live.
- `player.getDisplay()` / `player.setDisplay(opts)` / `player.setFullscreen(on)` / `player.screenshot()`: control video, audio, stats, and fullscreen.
- `player.getTouch()` / `player.setTouch(opts)` / `player.getKeyMap()` / `player.setKeyMap(map)` / `player.swapDisc(files)`: control input and multi-disc swaps.
- `player.setLanguage(code)`: switch UI locale at runtime.
- `player.listStates()` / `player.saveState(slot)` / `player.loadState(slot)` / `player.deleteState(slot)` / `player.exportSave()` / `player.importSave(bytes)`: manage save states and battery saves.
- `player.on(event, fn)` / `player.off(event, fn)`: subscribe to `coreLoaded`, `ready`, `save`,
  `error`, `menuToggle`, `menuOpen`, `menuClose`.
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
