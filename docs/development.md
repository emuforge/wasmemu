# Development

`wasmemu` requires only Node.js 20+ (and Python 3 + `jq` + `curl` when running the core fetcher and
zip packager). There is no build step or npm dependency installation required for development.

## Running checks locally

```bash
# Run all checks (shell lint, JS syntax, 16-locale i18n parity, unit/packager/fetcher tests)
./tools/check.sh
```

## Syncing shared runtime and translations

`publish.yml` automatically syncs both the canonical runtime from `emuforge/forge` and all 16 UI
languages (including core setting labels, descriptions, and values) from `emuforge/frontend` on
every publish run. To sync locally:

```bash
./tools/sync-runtime.sh ../forge
node tools/sync-i18n.mjs ../frontend/assets/i18n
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
