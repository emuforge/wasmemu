# wasmemu: repository guide

This repository owns the embeddable WebAssembly player, static bundle packager, channel manifests (`stable` and `nightly`), and release archives for emuforge WebAssembly cores.

## Rules specific to this repository

- **Zero runtime dependencies.** The browser player in `src/` is pure ES modules + Shadow DOM CSS. Never introduce a bundler requirement or npm runtime dependencies.
- **Keep `src/runtime/` synced with `forge`.** The canonical copies of `emuforge-wasm.mjs`, `emuforge-gpu.mjs`, and `emuforge-worker.mjs` live in `emuforge/forge/crates/forge-wasm/js/`. Use `tools/sync-runtime.sh` to update them rather than diverging locally.
- **No `innerHTML`.** Build all DOM elements via `document.createElement` and `textContent` so untrusted filenames or host inputs can never inject markup, and keep all styles in `src/wasmemu.css` so hosts with strict `style-src 'self'` CSPs work without `'unsafe-inline'`.
- **Keep all 16 UI languages in sync.** Every user-facing UI string must live in `src/i18n/*.json` across all 16 locales (`en`, `es`, `pt`, `fr`, `de`, `it`, `nl`, `pl`, `ru`, `tr`, `vi`, `da`, `ja`, `zh-CN`, `zh-TW`, `ko`) and pass `node tools/check-i18n.mjs`.
- **Keep core licenses intact.** Every packaged core directory (`cores/<id>/`) must preserve that core's `COPYING` and `ATTRIBUTION.md` files alongside `<id>.wasm`, `<id>.json`, and any `<id>-gpu.mjs`.
- **Never require BIOS files.** Document clearly that emuforge cores ship with built-in replacement firmware and never ask embedders or players for console BIOS dumps.

## Verification

Before committing any change:

```bash
node tools/check-i18n.mjs
node --test tools/test.mjs
```
