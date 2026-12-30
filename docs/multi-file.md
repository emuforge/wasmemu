# Multi-file discs and companion files

Several systems need more than one file to run a game:

- **CD and GD-ROM discs** (PlayStation, Dreamcast, Sega CD, PC Engine CD): `.cue` plus one or more
  `.bin` tracks, `.gdi` plus `.bin`/`.raw` tracks, or `.m3u` multi-disc playlists.
- **Compressed single-file discs**: `.chd` works as a single file and still benefits from on-demand
  HTTP `Range` streaming so games boot before the full image is downloaded.
- **Companion audio and visual files**: SNES MSU-1 (`.msu` and `.pcm` tracks), Mega Drive MD+,
  custom palettes (`.pal`), and Vectrex screen overlays (`.ovr`).

None of these systems require console BIOS files. Every emuforge core provides its own built-in
replacement firmware.

## Passing multiple files in HTML (`<emuforge-player>`)

Include a JSON `<script type="application/json">` block inside `<emuforge-player>` listing every
file the game references. Order does not matter: `wasmemu` automatically selects the primary
descriptor (`.m3u`, `.cue`, `.gdi`, `.ccd`, `.chd`, `.cdi`, `.iso`) and exposes all track files to
the core under their exact filenames.

```html
<emuforge-player
  core="ps1"
  data="https://wasmemu.emuforge.org/"
  channel="stable"
>
  <script type="application/json">
    {
      "files": [
        { "name": "game.cue", "url": "/discs/my-game/game.cue" },
        { "name": "track01.bin", "url": "/discs/my-game/track01.bin" },
        { "name": "track02.bin", "url": "/discs/my-game/track02.bin" }
      ]
    }
  </script>
</emuforge-player>
```

For shorter lists, you can also pass a JSON array directly in the `files` attribute:

```html
<emuforge-player
  core="dc"
  data="https://wasmemu.emuforge.org/"
  files='[{"name":"disc.gdi","url":"/dc/disc.gdi"},{"name":"track01.bin","url":"/dc/track01.bin"},{"name":"track02.raw","url":"/dc/track02.raw"},{"name":"track03.bin","url":"/dc/track03.bin"}]'
></emuforge-player>
```

## Passing multiple files in JavaScript (`createPlayer`)

```js
import { createPlayer } from "https://wasmemu.emuforge.org/wasmemu.mjs";

const player = await createPlayer("#game", {
  core: "dc",
  dataUrl: "https://wasmemu.emuforge.org/",
  channel: "nightly",
  files: [
    { name: "disc.gdi", url: "/discs/demo/disc.gdi", size: 312 },
    { name: "track01.bin", url: "/discs/demo/track01.bin", size: 1234560 },
    { name: "track02.raw", url: "/discs/demo/track02.raw", size: 705600 },
    { name: "track03.bin", url: "/discs/demo/track03.bin", size: 1185760800 },
  ],
});
```

- **`size` is optional**: if omitted, `wasmemu` sends a lightweight `HEAD` request to check
  `Content-Length` and `Accept-Ranges: bytes`.
- **Automatic HTTP Range streaming**: when the file server advertises `Accept-Ranges: bytes` (standard
  on Nginx, Caddy, Apache, Cloudflare, S3/R2, and GitHub Pages), the worker streams 256 KiB blocks
  on demand with LRU caching and read-ahead. Large Dreamcast or PlayStation discs boot in seconds
  without downloading hundreds of megabytes upfront.
- **Automatic full-download fallback**: if a server does not support HTTP Range requests, `wasmemu`
  automatically fetches the files into memory and mounts them for the core.

## Companion files (MSU-1, MD+, overlays, palettes)

Files ending in `.msu`, `.pcm`, `.ovr`, or `.pal` passed in `files` (or dropped together by the
player) are automatically mounted as companion files beside the ROM. You can also pass them
explicitly via `companionFiles`:

```js
const player = await createPlayer("#game", {
  core: "vex",
  game: "/games/minestorm.vec",
  companionFiles: {
    "minestorm.ovr": new Uint8Array(await (await fetch("/games/minestorm.ovr")).arrayBuffer()),
  },
});
```

## Multi-disc swapping

While a game is running on a disc system, players can open the in-game menu (`Esc`, `F1`, Guide
button, `Start+Select`, or the on-screen Menu pill) and select **Swap disc** to insert the next
disc's files (`.chd`, `.cue` + `.bin`, or `.gdi` + tracks) without restarting the emulator.

## Local drag-and-drop

When visitors load their own local multi-file disc, they can select or drag-and-drop the `.cue`/`.gdi`
file together with all `.bin`/`.raw` tracks at once. `wasmemu` inspects the filenames and opens the
entire disc set locally in memory.
