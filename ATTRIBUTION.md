# Attribution

`wasmemu` is part of the [emuforge](https://github.com/emuforge) project and is licensed under the
Mozilla Public License 2.0 ([COPYING](COPYING)).

- Core WebAssembly ABI client (`emuforge-wasm.mjs`), hardware WebGPU/WebGL2 presenter
  (`emuforge-gpu.mjs`), shared worker runtime (`emuforge-worker.mjs`), and shared WebAssembly
  overlay (`emuforge-ui.mjs` and `wasmemu-ui.wasm`) are maintained in
  [emuforge/forge](https://github.com/emuforge/forge) under MPL-2.0.
- `src/runtime/wasmemu-ui.wasm` embeds the following open-source font and icon assets (full
  license texts are kept in `emuforge/forge/crates/forge-app/assets/fonts/`):
  - **Noto Sans** (`NotoSans-Regular.ttf`, `NotoSans-Bold.ttf`), **Noto Sans Mono**
    (`NotoSansMono-Regular.ttf`), and **Noto Sans CJK Subset** (`NotoSansCJK-Subset.otf`):
    Copyright 2010, 2012-2020 Google Inc., 2015-2020 Google LLC, and 2014-2021 Adobe. Licensed
    under the SIL Open Font License, Version 1.1 (OFL-1.1).
  - **Phosphor Icons** (`Phosphor.ttf`): Copyright (c) 2020 Phosphor Icons. Licensed under the
    MIT License.
  - **PromptFont** (`PromptFont.ttf`): Copyright (c) 2021-2025 Yukari "Shinmera" Hafner
    (<https://shinmera.com/promptfont>). Licensed under the SIL Open Font License, Version 1.1
    (OFL-1.1).
- Each packaged WebAssembly emulator core (`cores/<id>/<id>.wasm` and optional `<id>-gpu.mjs`) is
  built from its own repository in the [emuforge](https://github.com/emuforge) organization and
  retains its own `COPYING` and `ATTRIBUTION.md` files inside its core directory.
