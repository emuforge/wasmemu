# Attribution

`wasmemu` is part of the [emuforge](https://github.com/emuforge) project and is licensed under the
Mozilla Public License 2.0 ([COPYING](COPYING)).

- Core WebAssembly ABI client (`emuforge-wasm.mjs`), hardware WebGPU/WebGL2 presenter
  (`emuforge-gpu.mjs`), and shared worker runtime (`emuforge-worker.mjs`) are maintained in
  [emuforge/forge](https://github.com/emuforge/forge) under MPL-2.0.
- Each packaged WebAssembly emulator core (`cores/<id>/<id>.wasm` and optional `<id>-gpu.mjs`) is
  built from its own repository in the [emuforge](https://github.com/emuforge) organization and
  retains its own `COPYING` and `ATTRIBUTION.md` files inside its core directory.
