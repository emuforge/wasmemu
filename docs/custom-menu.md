# Replacing or customizing the in-game menu

`wasmemu` ships with a built-in Shadow DOM pause and settings menu that adapts from compact sidebar
embeds up to fullscreen displays. If your web application has its own design system or pause
drawer, you can either **theme** the built-in menu or **replace it completely** while keeping the
worker, 3D WebGPU/WebGL2 presenter, audio, save persistence, and input handling intact.

## Option 1: Theme or resize the built-in menu

Override CSS custom properties directly on `<emuforge-player>` or its mount container:

```css
emuforge-player {
  --we-bg: #0c0e14;
  --we-panel: rgba(16, 21, 32, 0.96);
  --we-raised: #1c2638;
  --we-border: rgba(140, 170, 220, 0.28);
  --we-accent: #5cb8ff;
  --we-text: #eef2f8;
  --we-menu-max-width: 720px;
  --we-menu-max-height: 520px;
}
```

You can also control the floating top HUD independently:

- `hud="auto"` (default): fades completely away during play and appears briefly on pointer movement.
- `hud="always"`: keeps the HUD bar pinned.
- `hud="hidden"` (or `no-hud`): hides the built-in HUD pills completely.

## Option 2: Replace the built-in menu with your own UI

Pass `menu: "none"` (and optionally `hud: "hidden"`) to `createPlayer()` or set `menu="none"
hud="hidden"` on `<emuforge-player>`.

When `menu: "none"` is active:

- Pressing `Esc`, `F1`, the gamepad Guide button, `Start + Select`, `L3 + R3`, or tapping the
  virtual touch Menu button still pauses/resumes the emulator cleanly and fires `onMenuToggle` (and
  the DOM `emuforge:menuToggle` event).
- The built-in Shadow DOM modal is never rendered, leaving your app in full control of the UI.
- Every core setting, save state slot, battery save, display option, touch control option, and
  keyboard binding is exposed through the `PlayerHandle` API.

### Example: Custom menu in plain JavaScript or any framework

```js
import { createPlayer } from "https://wasmemu.emuforge.org/wasmemu.mjs";

const menuEl = document.querySelector("#my-custom-menu");
const settingsEl = document.querySelector("#my-core-settings");

const player = await createPlayer("#game", {
  core: "ps1",
  game: "/games/demo.chd",
  dataUrl: "https://wasmemu.emuforge.org/",
  menu: "none",
  hud: "hidden",
  onMenuToggle({ open, hello, settings }) {
    menuEl.hidden = !open;
    if (!open || !hello) return;

    // Dynamically render every core-owned setting from core.hello.settings
    settingsEl.replaceChildren();
    for (const item of hello.settings) {
      if (item.owner === "app") continue;
      const row = document.createElement("label");
      row.textContent = item.name;

      const current = settings[item.id] ?? item.default;
      if (item.kind === "toggle") {
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = Boolean(current);
        input.addEventListener("change", () => player.setSetting(item.id, input.checked));
        row.appendChild(input);
      } else if (item.kind === "choice") {
        const select = document.createElement("select");
        for (const choice of item.choices || []) {
          const opt = document.createElement("option");
          opt.value = String(choice);
          opt.textContent = String(choice);
          opt.selected = String(choice) === String(current);
          select.appendChild(opt);
        }
        select.addEventListener("change", () => player.setSetting(item.id, select.value));
        row.appendChild(select);
      } else {
        const range = document.createElement("input");
        range.type = "range";
        range.min = String(item.min ?? 0);
        range.max = String(item.max ?? 100);
        range.step = String(item.step ?? 1);
        range.value = String(current ?? item.default ?? 0);
        range.addEventListener("change", () => player.setSetting(item.id, Number(range.value)));
        row.appendChild(range);
      }
      settingsEl.appendChild(row);
    }
  },
});

// Wire your own Resume / Save / Load / Display buttons:
document.querySelector("#btn-resume").addEventListener("click", () => player.closeMenu());
document.querySelector("#btn-save0").addEventListener("click", () => player.saveState(0));
document.querySelector("#btn-load0").addEventListener("click", () => player.loadState(0));
document.querySelector("#btn-full").addEventListener("click", () => player.setFullscreen(true));
```

## Full headless control surface on `PlayerHandle`

When building a custom UI, these methods mirror every feature of the default overlay:

- **Core metadata & settings**: `getHello()`, `getSettings()`, `setSetting(id, value)`,
  `resetSettings()`.
- **Display & audio**: `getDisplay()`, `setDisplay({ aspect, integerScale, smoothScaling,
  showStats, volume, muted, fastForward })`, `setFullscreen(on)`, `screenshot()`.
- **Save states & battery saves**: `listStates()`, `saveState(slot)`, `loadState(slot)`,
  `deleteState(slot)`, `exportSave()`, `importSave(bytes)`.
- **Controls & discs**: `getKeyMap()`, `setKeyMap(map)`, `getTouch()`, `setTouch({ mode, opacity,
  scale })`, `swapDisc(files)`.
- **Lifecycle**: `openMenu()`, `closeMenu()`, `toggleMenu()`, `pause()`, `resume()`, `reset(hard)`,
  `destroy()`.

Because emuforge cores expose every option in `core.hello.settings` as structured data (toggles,
choices, and numeric ranges with `at_reset` hints), a custom menu written once works automatically
for every current and future emuforge WebAssembly core with zero per-console hardcoding.
