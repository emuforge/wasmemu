# wasmemu

`wasmemu` packages emuforge's WebAssembly emulator cores into a single, embeddable browser player
and static distribution format for websites and web applications.

## What makes it work cleanly on the web

- **No BIOS files are ever required.** Every emuforge core ships with built-in replacement firmware
  or high-level emulation. Neither site operators nor players ever need to supply console BIOS
  dumps.
- **Zero host imports and no cross-origin isolation requirement.** Cores compile to standalone
  WebAssembly modules with zero host imports. Sites do not need `SharedArrayBuffer` or restrictive
  `COOP`/`COEP` response headers.
- **Full 2D and hardware 3D rendering.** Classic 2D consoles render through a low-latency 2D
  surface, while 3D consoles (PlayStation, Nintendo DS, Nintendo 64, Dreamcast) and vector hardware
  (Vectrex) stream binary GPU command packets to a zero-dependency WebGPU presenter with automatic
  WebGL2 fallback.
- **Isolated Shadow DOM player UI.** All menus, virtual touch controls, save-state grids, and
  settings live inside a Shadow DOM so host site CSS never collides with the player.
- **Mouse, keyboard, touch, and gamepad native.** Open and navigate the in-game menu, change live
  core settings, manage save states and battery saves, or remap keys with any input device.
- **Single cores or bundles, stable or nightly.** Consume the hosted distribution directly, fetch
  only the systems you need, or build a custom self-hosted folder with `wasmemu-pack`.

## Next steps

- Embed your first player in [Getting started](getting-started.md).
- Link `.cue`/`.bin`, `.gdi`, `.m3u`, and companion files in
  [Multi-file discs and companion files](multi-file.md).
- Choose between [Stable and nightly channels](channels.md) or set up
  [Self-hosting and bundling](self-hosting.md).
