# Releases

## Unreleased (0.1.0)

Initial release of `wasmemu`, emuforge's embeddable WebAssembly player and static packaging system:

- Drop-in `<emuforge-player>` Web Component and programmatic `createPlayer()` ESM API with full
  TypeScript definitions.
- Shadow DOM in-game pause and settings overlay navigable by mouse, keyboard, touch, and 4-way
  gamepad input across all 16 emuforge UI languages.
- Full 2D and hardware-accelerated 3D rendering via WebGPU (primary) and WebGL2 (fallback),
  automatically loading per-console GPU plugins (`ps1emu-gpu.mjs`, `dsemu-gpu.mjs`,
  `n64emu-gpu.mjs`, `dcemu-gpu.mjs`) and the built-in `VEC1` vector renderer.
- Multi-file disc support (`.cue`/`.bin`, `.gdi`, `.m3u`, `.chd`) with on-demand HTTP `Range`
  streaming, companion file mounting (MSU-1, MD+, `.ovr`, `.pal`), and multi-disc swapping, with no
  BIOS files ever required.
- Dual `stable` and `nightly` channel manifests, `wasmemu-pack` CLI for custom trimmed bundles,
  and automated GitHub Pages and release archive publishing.
