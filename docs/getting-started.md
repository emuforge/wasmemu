# Getting started

`wasmemu` runs entirely in the visitor's browser. Your web server only needs to serve static files,
or you can load the player and cores from the hosted `wasmemu` distribution. No console BIOS files
are required for any supported system.

## 1. Drop-in HTML embed (Web Component)

Include the player module once and place `<emuforge-player>` anywhere on your page:

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Play in Browser</title>
  <script type="module" src="https://wasmemu.emuforge.org/wasmemu.mjs"></script>
</head>
<body>
  <div style="width: 800px; height: 600px; max-width: 100%;">
    <emuforge-player
      core="snes"
      src="/games/homebrew.sfc"
      data="https://wasmemu.emuforge.org/"
      channel="stable"
    ></emuforge-player>
  </div>
</body>
</html>
```

If you omit `src`, the player displays an interactive file picker and drag-and-drop area so
visitors can open their own local game files without anything leaving their device.

## 2. Programmatic JavaScript embed

For single-page apps (React, Vue, Svelte, or custom library front ends), mount and control player
instances with `createPlayer()`:

```js
import { createPlayer } from "https://wasmemu.emuforge.org/wasmemu.mjs";

const player = await createPlayer("#game", {
  core: "ps1",
  game: "/games/homebrew.chd",
  dataUrl: "https://wasmemu.emuforge.org/",
  channel: "stable",
  language: "auto",
  autostart: false,
  onReady({ coreId, backend, fps }) {
    console.log(`Running ${coreId} on ${backend} at ${fps} FPS`);
  },
});

// Later, when navigating away:
player.destroy();
```

## 3. Friendly system names and core IDs

You can pass either an emuforge core ID or a common system alias to `core`:

| System | Aliases | Core ID | Hardware 3D GPU plugin | Multi-file discs / companions |
|---|---|---|---|---|
| Atari 2600 / 5200 / 7800 | `atari`, `2600`, `5200`, `7800` | `at00emu` | No | No |
| ColecoVision | `coleco`, `colecovision`, `cv` | `cvemu` | No | No |
| Dreamcast | `dc`, `dreamcast` | `dcemu` | Yes (WebGPU/WebGL2 required) | Yes |
| Nintendo DS | `ds`, `nds` | `dsemu` | Yes (optional software fallback) | No |
| Game Boy / Color | `gb`, `gbc` | `gbemu` | No | No |
| Game Boy Advance | `gba` | `gbaemu` | No | No |
| Intellivision | `intv`, `intellivision` | `ivemu` | No | No |
| Atari Lynx | `lynx` | `lynxemu` | No | No |
| Mega Drive / Genesis / Sega CD / 32X | `md`, `genesis`, `segacd`, `32x` | `mdemu` | No | Yes |
| Master System / Game Gear | `sms`, `gg`, `mastersystem`, `gamegear` | `msemu` | No | No |
| Nintendo 64 | `n64` | `n64emu` | Yes (WebGPU/WebGL2 required) | No |
| NES / Famicom | `nes`, `famicom`, `fds` | `nesemu` | No | Yes |
| Neo Geo | `neogeo`, `aes`, `mvs` | `ngemu` | No | Yes |
| Neo Geo Pocket | `ngp`, `ngpc` | `ngpemu` | No | No |
| Odyssey 2 / Videopac | `o2`, `odyssey2`, `videopac` | `odemu` | No | No |
| PC Engine / TurboGrafx-16 | `pce`, `pcecd`, `tg16`, `tgcd` | `pcemu` | No | Yes |
| PlayStation | `ps1`, `psx`, `playstation` | `ps1emu` | Yes (optional software fallback) | Yes |
| SG-1000 | `sg1000`, `sg` | `sgemu` | No | No |
| Super Nintendo | `snes`, `sfc` | `snesemu` | No | Yes |
| Vectrex | `vectrex`, `vex` | `vexemu` | Built-in `VEC1` vector renderer | Yes |
| WonderSwan / Color | `ws`, `wsc` | `wsemu` | No | No |
| Arcade | `arcade`, `cab` | `cabemu` | No | Yes |

## Local testing note

Browsers block ES module imports and Web Workers over `file://`. Always test through a local HTTP
server such as `python3 -m http.server` or `npx serve`.
