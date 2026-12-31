#!/usr/bin/env bash
# Runs every check that CI runs, and stops at the first that fails. Run it
# before every push. Needs bash, node (>= 20), jq, python3, and shellcheck
# (optional locally, enabled in CI).
#
# With names, runs only those parts: tools/check.sh shell syntax i18n tests
set -euo pipefail
cd "$(dirname "$0")/.."

step() { echo "check: $*" >&2; "$@"; }

shell() {
  local scripts=(tools/check.sh tools/sync-runtime.sh tools/fetch-cores.sh)
  for s in "${scripts[@]}"; do
    step bash -n "$s"
  done
  if command -v shellcheck >/dev/null 2>&1; then
    step shellcheck "${scripts[@]}"
  else
    echo "check: skipping shellcheck (not installed)" >&2
  fi
}

syntax() {
  for f in src/*.mjs src/runtime/*.mjs examples/custom-js-ui/*.mjs tools/*.mjs; do
    step node --check "$f"
  done
}

i18n() {
  step node tools/check-i18n.mjs
}

tests() {
  step node --test tools/test.mjs
}

parts=(shell syntax i18n tests)
if (($# == 0)); then set -- "${parts[@]}"; fi
for part in "$@"; do
  [[ " ${parts[*]} " == *" $part "* ]] || {
    echo "check: '$part' is not one of: ${parts[*]}" >&2
    exit 2
  }
done
for part in "$@"; do "$part"; done
echo "check: all passed ($*)" >&2
