#!/usr/bin/env bash
# Fetches emuforge WebAssembly cores for both `stable` and `nightly` channels:
#   tools/fetch-cores.sh OUT_DIR [EMULATORS_JSON] [BUILDS_JSON]
#
# When EMULATORS_JSON is omitted, fetches the live hub list from
# https://emuforge.org/hub/api/v1/emulators.json. When BUILDS_JSON is omitted,
# queries GitHub releases via `gh` for every emulator in EMULATORS_JSON.
#
# Outputs:
#   OUT_DIR/stable/<id>/{<id>.wasm,<id>.json,<id>-gpu.mjs?,COPYING?,ATTRIBUTION.md?,channel.json}
#   OUT_DIR/nightly/<id>/{<id>.wasm,<id>.json,<id>-gpu.mjs?,COPYING?,ATTRIBUTION.md?,channel.json}
#
# Needs curl, jq, python3 (and gh when BUILDS_JSON is not supplied).
set -euo pipefail

out_dir=${1:?usage: fetch-cores.sh OUT_DIR [EMULATORS_JSON] [BUILDS_JSON]}
emulators_json=${2:-}
builds_json=${3:-}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$out_dir/stable" "$out_dir/nightly"

if [[ -z "$emulators_json" ]]; then
  emulators_json="$work/emulators.json"
  hub_url=${EMUFORGE_HUB_URL:-https://emuforge.org/hub/api/v1/emulators.json}
  curl -fsSL --proto '=https' --retry 3 -o "$emulators_json" "$hub_url"
fi

if [[ -z "$builds_json" ]]; then
  builds_json="$work/builds.json"
  # shellcheck disable=SC2016
  query='query($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      latestRelease { ...build }
      releases(first: 50, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ...build } }
    }
  }
  fragment build on Release {
    tagName createdAt isPrerelease isDraft releaseAssets(first: 100) { nodes { name } }
  }'
  list=$(jq -r '.[].emulator | [.id, .source] | @tsv' "$emulators_json")
  {
    while IFS=$'\t' read -r id source; do
      [[ -n $id ]] || continue
      gh api graphql -f query="$query" -f owner="${source%%/*}" -f name="${source#*/}" < /dev/null |
        jq -c --arg id "$id" 'def build: select(.) | {tag: .tagName, date: .createdAt[:10], files: [.releaseAssets.nodes[].name]};
          .data.repository | {($id): {
            nightly: (first(.releases.nodes[] | select(.isPrerelease and (.isDraft | not)) | build | select(.files != [])) // null),
            stable: ((.latestRelease | build) // null)}}'
    done <<< "$list"
  } | jq -s 'add // {}' > "$builds_json"
fi

extract_channel() {
  local channel=$1
  # Use ASCII Unit Separator (\u001f) instead of \t so bash `read` never collapses empty fields
  # when a stable release exists without a `-wasm32.zip` asset (e.g. before a core's first wasm stable).
  jq -r --slurpfile b "$builds_json" --arg ch "$channel" '
    .[].emulator | .id as $id | .source as $src | (.system // "") as $sys | (.system_name // "") as $sys_name |
    ($b[0][$id][$ch] // null) as $rel |
    if $rel == null then
      [$id, $src, "", "", "", $sys, $sys_name]
    else
      (($rel.files // []) | map(select(endswith("-wasm32.zip"))) | first // "") as $file |
      [$id, $src, ($rel.tag // ""), ($rel.date // ""), $file, $sys, $sys_name]
    end | join("\u001f")
  ' "$emulators_json" | while IFS=$'\x1f' read -r id source tag date file sys sys_name; do
    [[ -n $id ]] || continue
    if [[ -z $tag || -z $file || "$file" != *-wasm32.zip ]]; then
      echo "$channel/$id: no wasm32 build"
      continue
    fi
    if [[ ! $id =~ ^[a-z][a-z0-9]{1,30}$ ]]; then
      echo "fetch-cores: unsafe emulator id '$id'" >&2
      exit 1
    fi
    zip="$work/${channel}-${id}.zip"
    url="https://github.com/$source/releases/download/$tag/$file"
    if ! curl -fsSL --proto '=https' --retry 3 --max-filesize 314572800 -o "$zip" "$url"; then
      echo "::warning::$channel/$id: could not download $url, skipping"
      continue
    fi
    dest="$out_dir/$channel/$id"
    rm -rf "$dest"
    mkdir -p "$dest"
    python3 - "$zip" "$dest" "$id" "$channel" "$tag" "$date" "$source" "$sys" "$sys_name" <<'PY'
import json, pathlib, sys, zipfile

zip_path, dest_dir, emu_id, channel, tag, date, source, sys_id, sys_name = sys.argv[1:10]
dest = pathlib.Path(dest_dir)
wasm_name = f"{emu_id}.wasm"
json_name = f"{emu_id}.json"
gpu_name = f"{emu_id}-gpu.mjs"

with zipfile.ZipFile(zip_path) as zf:
    names = set(zf.namelist())
    if wasm_name not in names or json_name not in names:
        sys.exit(f"fetch-cores: {zip_path} is missing {wasm_name} or {json_name}")
    wasm_bytes = zf.read(wasm_name)
    if not wasm_bytes.startswith(b"\x00asm"):
        sys.exit(f"fetch-cores: {wasm_name} is not a WebAssembly module")
    meta = json.loads(zf.read(json_name).decode("utf-8"))
    (dest / wasm_name).write_bytes(wasm_bytes)
    (dest / json_name).write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    has_gpu = False
    if gpu_name in names:
        (dest / gpu_name).write_bytes(zf.read(gpu_name))
        has_gpu = True
    for extra in ("COPYING", "ATTRIBUTION.md"):
        if extra in names:
            (dest / extra).write_bytes(zf.read(extra))
    (dest / "channel.json").write_text(
        json.dumps(
            {
                "id": emu_id,
                "channel": channel,
                "tag": tag,
                "date": date,
                "source": source,
                "system": sys_id or None,
                "systemName": sys_name or None,
                "gpuPlugin": has_gpu,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
PY
    size=$(wc -c < "$dest/$id.wasm")
    echo "$channel/$id: $tag ($size bytes)"
  done
}

extract_channel stable
extract_channel nightly
