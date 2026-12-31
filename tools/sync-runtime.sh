#!/usr/bin/env bash
# Syncs the canonical forge-wasm JavaScript runtime and shared wasmemu-ui.wasm
# into src/runtime/:
#   tools/sync-runtime.sh [path/to/forge] [--build-ui]
# Defaults to ../forge when present.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
forge="$repo/../forge"
build_ui=0

for arg in "$@"; do
  if [[ "$arg" == "--build-ui" ]]; then
    build_ui=1
  else
    forge=$arg
  fi
done

if [[ ! -d "$forge/crates/forge-wasm/js" ]]; then
  echo "sync-runtime: $forge/crates/forge-wasm/js not found" >&2
  exit 1
fi

mkdir -p "$repo/src/runtime"
for f in emuforge-wasm.mjs emuforge-wasm.d.ts emuforge-gpu.mjs emuforge-gpu.d.ts emuforge-worker.mjs; do
  cp "$forge/crates/forge-wasm/js/$f" "$repo/src/runtime/$f"
done

if [[ -f "$forge/crates/forge-wasm-ui/js/emuforge-ui.mjs" ]]; then
  cp "$forge/crates/forge-wasm-ui/js/emuforge-ui.mjs" "$repo/src/runtime/emuforge-ui.mjs"
fi

ui_wasm="$forge/target/wasm32-unknown-unknown/release/wasmemu_ui.wasm"
if ((build_ui == 1)) || [[ ! -f "$ui_wasm" && -d "$forge/crates/forge-wasm-ui" ]]; then
  if ! command -v cargo >/dev/null 2>&1; then
    if ((build_ui == 1)); then
      echo "sync-runtime: cargo is required for --build-ui" >&2
      exit 1
    fi
  else
    if command -v rustup >/dev/null 2>&1; then
      (
        cd "$forge"
        if ! rustup target list --installed | grep -qx wasm32-unknown-unknown; then
          rustup target add wasm32-unknown-unknown
        fi
      )
    fi
    (cd "$forge" && cargo build -p forge-wasm-ui --target wasm32-unknown-unknown --release)
  fi
fi

if [[ -f "$ui_wasm" ]]; then
  cp "$ui_wasm" "$repo/src/runtime/wasmemu-ui.wasm"
  echo "sync-runtime: synced runtime files and wasmemu-ui.wasm from $forge"
else
  echo "sync-runtime: synced runtime JS files from $forge (wasmemu-ui.wasm not built)"
fi
