# Development

`wasmemu` requires only Node.js 20+ (and Python 3 + `jq` + `curl` when running the core fetcher and
zip packager). There is no build step or npm dependency installation required for development.

## Running checks locally

```bash
# 1. Verify all 16 UI language catalogs (key parity, placeholders, zero em dashes)
node tools/check-i18n.mjs

# 2. Run unit tests and packager tests
node --test tools/test.mjs
```

## Syncing the shared runtime from `forge`

When `emuforge/forge/crates/forge-wasm/js/` changes:

```bash
./tools/sync-runtime.sh ../forge
```

## Testing a local packed distribution

```bash
# Fetch cores (requires GitHub CLI `gh` authenticated or a pre-built builds.json)
./tools/fetch-cores.sh ./fetched-cores

# Pack static site + release zip archives
node tools/pack.mjs \
  --cores-dir ./fetched-cores \
  --out ./dist/site \
  --archives ./dist/archives \
  --channel all

# Serve locally and test in a browser
python3 -m http.server -d ./dist/site 8080
```
