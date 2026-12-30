<p align="center">
  <img src="assets/logo/wasmemu-text.svg" alt="wasmemu" width="420">
</p>

Embeddable WebAssembly emulator player and static packager for [emuforge](https://emuforge.org) cores.

- **Zero BIOS files required**: every emuforge core includes its own replacement firmware or high-level emulation.
- **2D and hardware 3D**: runs 2D classic systems and hardware-accelerated 3D systems (PlayStation, Nintendo DS, Nintendo 64, Dreamcast, and Vectrex) using WebGPU with automatic WebGL2 fallback.
- **Multi-file discs and companion files**: supports `.cue`/`.bin`, `.gdi`, `.m3u`, `.chd`, and companion files (MSU-1, MD+, overlays, palettes), streaming disc sectors on demand over HTTP `Range` requests when supported by the host.
- **In-game settings for every input method**: pause overlay, save states, battery saves, core settings, display/audio options, keyboard remapping, virtual multi-touch controls, and 16 languages, all controllable by mouse, keyboard, touch, or gamepad.
- **Flexible packaging**: consume the hosted `stable` or `nightly` channel, download an all-in-one bundle, grab individual cores, or trim a custom bundle with `wasmemu-pack`.

## Quick embed

```html
<script type="module" src="https://wasmemu.emuforge.org/wasmemu.mjs"></script>
<emuforge-player
  core="ps1"
  src="/games/demo.chd"
  data="https://wasmemu.emuforge.org/"
  channel="stable"
></emuforge-player>
```

Or programmatically in any web application:

```js
import { createPlayer } from "https://wasmemu.emuforge.org/wasmemu.mjs";

const player = await createPlayer("#game", {
  core: "n64",
  game: "/games/demo.z64",
  dataUrl: "https://wasmemu.emuforge.org/",
  channel: "nightly",
});
```

## Documentation

Read the full guides in [docs/SUMMARY.md](docs/SUMMARY.md) or online at [emuforge.org/web/](https://emuforge.org/web/).

## Local development

```bash
npm run check:i18n
npm test
```

License: [MPL-2.0](COPYING). Individual packaged emulator cores retain their own licenses (`COPYING` and `ATTRIBUTION.md`) inside each core directory.
