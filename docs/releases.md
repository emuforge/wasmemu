# Releases

## v0.1.0

Initial stable alpha release of `wasmemu`, emuforge's embeddable WebAssembly player and static packaging system:

- Drop-in `<emuforge-player>` Web Component and programmatic `createPlayer()` ESM API with full
  TypeScript definitions.
- Shared `wasmemu-ui.wasm` overlay built from `emuforge/forge` providing the stripped-down
  FORGE-01 mini-frontend pause/settings menu (with DPI-aware sizing, portrait drill-down, kinetic
  touch scrolling, capability-gated pages, and all 16 emuforge UI languages synced from
  `frontend`) plus full per-system `forge_app::touch_controls` (including `cabemu`'s 12 dynamic
  arcade layouts, Bezel/Overlay viewport fitting, and top-aligned portrait screens).
- Power-user `overlay: "none"` (`no-overlay`) hook to skip loading `wasmemu-ui.wasm` and attach a
  custom JavaScript UI, with a complete reference implementation isolated in
  `examples/custom-js-ui/`.
- Full 2D and hardware-accelerated 3D rendering via WebGPU (primary) and WebGL2 (fallback),
  automatically loading per-console GPU plugins (`ps1emu-gpu.mjs`, `dsemu-gpu.mjs`,
  `n64emu-gpu.mjs`, `dcemu-gpu.mjs`) and the built-in `VEC1` vector renderer.
- Multi-file disc support (`.cue`/`.bin`, `.gdi`, `.m3u`, `.chd`) with on-demand HTTP `Range`
  streaming, companion file mounting (MSU-1, MD+, `.ovr`, `.pal`), and multi-disc swapping, with no
  BIOS files ever required.
- Dual `stable` and `nightly` channel manifests, full all-in-one bundle zips including `cabemu`,
  `wasmemu-pack` CLI for custom trimmed bundles, and automated GitHub Pages and release archive
  publishing.
