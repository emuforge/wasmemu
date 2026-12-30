# Architecture

`wasmemu` is a thin browser frontend built directly on top of emuforge's canonical `forge-wasm`
interface (interface `0.1`).

```text
Host page (<emuforge-player> or createPlayer())
  └── Shadow DOM (wasmemu.css, zero innerHTML, 16-locale i18n)
        ├── Presentation layer
        │     ├── 2D Canvas (classic 2D cores)
        │     └── emuforge-gpu.mjs (WebGPU primary / WebGL2 fallback)
        │           └── per-console <id>-gpu.mjs plugins (PS1G, DS3D, N64R, PVR2) + built-in VEC1
        ├── Audio layer
        │     └── createAudioPlayer() (AudioWorklet via Blob URL + clock-skew absorption)
        ├── Input & UI layer
        │     ├── input.mjs (keyboard, multi-player Gamepad API, 4-way menu navigation)
        │     └── touch.mjs (per-console multi-touch overlay + direct canvas pointer forwarding)
        ├── Persistence layer
        │     └── storage.mjs (IndexedDB default or host-supplied async StorageAdapter)
        └── Web Worker (emuforge-worker.mjs, direct same-origin or Blob bootstrap cross-origin)
              └── emuforge-wasm.mjs (zero-import core ABI + FileReader HTTP Range streaming)
                    └── <id>.wasm (standalone emuforge core with built-in replacement firmware)
```

## Shared runtime with `forge` and `emuserver`

- `src/runtime/emuforge-wasm.mjs`, `src/runtime/emuforge-gpu.mjs`, and
  `src/runtime/emuforge-worker.mjs` are synced directly from `emuforge/forge/crates/forge-wasm/js/`
  using `tools/sync-runtime.sh`.
- Stateful 3D GPU packet cores (`ps1emu`, `dsemu`, `n64emu`, `dcemu`) stream incremental VRAM and
  texture delta packets from the worker to the main thread with backpressure (`gpuInFlight < 2`) so
  packets are never dropped while slow 2D frames still drop cleanly to avoid latency buildup.
- Because emuforge cores have zero WebAssembly host imports, no Emscripten glue or
  `SharedArrayBuffer` headers are required.
