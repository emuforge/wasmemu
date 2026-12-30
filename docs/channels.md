# Stable and nightly channels

`wasmemu` publishes two independent core channels from emuforge's official releases so sites can
balance stability against the latest emulator improvements:

| Channel | Path | What is inside | Best for |
|---|---|---|---|
| `stable` | `<dataUrl>/stable/manifest.json` | Each emulator's latest tagged stable release that includes a `wasm32` build | Production sites that want tested, slow-moving core updates |
| `nightly` | `<dataUrl>/nightly/manifest.json` | Each emulator's newest CI pre-release `wasm32` build | Testing new 3D GPU fixes, newly added WebAssembly cores, and latest accuracy work |

## Selecting a channel

In HTML:

```html
<emuforge-player
  core="n64"
  data="https://wasmemu.emuforge.org/"
  channel="nightly"
></emuforge-player>
```

In JavaScript:

```js
const player = await createPlayer("#game", {
  core: "n64",
  dataUrl: "https://wasmemu.emuforge.org/",
  channel: "nightly",
});
```

If `channel` is omitted, `wasmemu` defaults to `stable`. If a self-hosted bundle was packed with
only one channel, `wasmemu` falls back cleanly to the root `manifest.json`.

## Inspecting available cores and versions

Every `wasmemu` distribution exposes machine-readable metadata at the root:

- `channels.json`: lists every available channel (`stable`, `nightly`), core count, commit/tag,
  `.wasm` size in bytes, whether the core uses a 3D GPU plugin, and its license.
- `stable/manifest.json` and `nightly/manifest.json`: full per-channel manifests including SHA-256
  checksums, system aliases, accepted file extensions, and paths to `<id>.wasm`, `<id>.json`,
  `<id>-gpu.mjs`, `COPYING`, and `ATTRIBUTION.md`.

## How channels stay up to date automatically

1. Every emulator repository runs `emuforge/forge`'s reusable CI and `build-report.yml` workflow.
2. When an emulator produces a new stable or nightly build, `build-report.yml` dispatches
   `wasmemu`'s `publish.yml` workflow.
3. `wasmemu` runs `tools/fetch-cores.sh` to collect every emulator's latest `stable` and `nightly`
   `*-wasm32.zip` builds, verifies WebAssembly headers and manifests, repacks both channels via
   `tools/pack.mjs`, and deploys the updated static tree to GitHub Pages.
4. `wasmemu` then dispatches `emuforge.github.io`'s `publish.yml` so `emuforge.org`'s docs and
   in-browser demos update immediately. A scheduled workflow also runs periodically as a safety net.
