#!/usr/bin/env bash
# Syncs the canonical forge-wasm JavaScript runtime files into src/runtime/:
#   tools/sync-runtime.sh [path/to/forge]
# Defaults to ../forge when present.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
forge=${1:-"$repo/../forge"}

if [[ ! -d "$forge/crates/forge-wasm/js" ]]; then
  echo "sync-runtime: $forge/crates/forge-wasm/js not found" >&2
  exit 1
fi

mkdir -p "$repo/src/runtime"
for f in emuforge-wasm.mjs emuforge-wasm.d.ts emuforge-gpu.mjs emuforge-gpu.d.ts emuforge-worker.mjs; do
  cp "$forge/crates/forge-wasm/js/$f" "$repo/src/runtime/$f"
done

echo "sync-runtime: synced runtime files from $forge"
