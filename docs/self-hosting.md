# Self-hosting and bundling

You can consume `wasmemu` in four ways depending on your infrastructure and bandwidth needs:

1. **Hosted distribution**: point `data` / `dataUrl` at `https://wasmemu.emuforge.org/`.
2. **Pre-built release archives**: download a versioned `.zip` from the
   [wasmemu GitHub Releases](https://github.com/emuforge/wasmemu/releases):
   - `wasmemu-player-<version>.zip`: player shell plus the shared `wasmemu-ui.wasm` mini-frontend
     and touch controls (~2.0 MiB gzipped), pair with individual cores.
   - `wasmemu-bundle-stable-<version>.zip` / `wasmemu-bundle-nightly-<version>.zip`: player shell,
     `wasmemu-ui.wasm`, and all WebAssembly cores (including `cabemu`).
   - `wasmemu-core-<id>-<channel>-<version>.zip`: individual core pack containing `<id>.wasm`,
     `<id>.json`, optional `<id>-gpu.mjs`, `COPYING`, `ATTRIBUTION.md`, and a standalone
     `manifest.json`.
3. **Custom trimmed bundle (`wasmemu-pack`)**: build a minimal static folder with only the cores
   your site uses.
4. **Your own CDN or Cloudflare-fronted GitHub Pages subdomain**.

## Building a custom trimmed bundle

```bash
# 1. Fetch stable and nightly cores from emuforge releases
./tools/fetch-cores.sh ./fetched-cores

# 2. Pack only the systems your site embeds (example: NES, SNES, PlayStation, N64, Dreamcast)
node tools/pack.mjs \
  --cores-dir ./fetched-cores \
  --channel stable \
  --cores nes,snes,ps1,n64,dc \
  --out ./public/emuforge
```

Serve `./public/emuforge` as a normal static directory and point `data="/emuforge/"` at it.

## Server configuration checklist

- **MIME types**: serve `.wasm` as `application/wasm` and `.mjs` as `text/javascript`.
- **Compression**: enable gzip or Brotli for `.wasm`, `.mjs`, `.css`, and `.json`. Most cores
  compress by 60 to 70 percent over the wire.
- **HTTP Range requests (for discs)**: ensure `Accept-Ranges: bytes` is enabled on your disc/ROM
  host so `.chd`, `.cue`/`.bin`, and `.gdi` games stream on demand.
- **CORS (when serving assets from a separate domain)**: send `Access-Control-Allow-Origin: *` (or
  your app's origin) on `.mjs`, `.wasm`, `.json`, `.css`, and game files. If your app also uses
  `Cross-Origin-Embedder-Policy: require-corp`, add `Cross-Origin-Resource-Policy: cross-origin` on
  the asset host.
- **Content Security Policy (CSP)**: `wasmemu` never uses `innerHTML` or inline `<style>` tags. On
  same-origin hosting, a strict CSP works with:
  ```text
  script-src 'self' 'wasm-unsafe-eval';
  style-src 'self';
  worker-src 'self' blob:;
  img-src 'self' data: blob:;
  connect-src 'self';
  ```
  When loading `wasmemu` cross-origin from `https://wasmemu.emuforge.org`, include that origin in
  `script-src`, `style-src`, and `connect-src`, and keep `worker-src 'self' blob:` (or pass a
  same-origin `workerUrl` option).

## Hosting on a Cloudflare-fronted GitHub Pages subdomain

This is the recommended setup for serving `wasmemu` at a dedicated subdomain such as
`wasmemu.emuforge.org` while keeping GitHub Pages as the zero-maintenance origin:

1. **Set repository variable**: in the `wasmemu` GitHub repository settings (`Settings -> Secrets
   and variables -> Actions -> Variables`), add `WASMEMU_CNAME` set to `wasmemu.emuforge.org`.
   `publish.yml` automatically writes `dist/site/CNAME` on every deploy.
2. **Enable GitHub Pages**: under `Settings -> Pages`, choose **Source: GitHub Actions**, and set
   the custom domain to `wasmemu.emuforge.org`.
3. **Create DNS record in Cloudflare**: add a `CNAME` record for `wasmemu` pointing to
   `<org>.github.io` (for example `emuforge.github.io`). Keep proxy status **DNS only** for a few
   minutes until GitHub Pages finishes provisioning the TLS certificate, then switch it to
   **Proxied (orange cloud)**.
4. **Set Cloudflare SSL/TLS mode**: set SSL/TLS encryption mode to **Full (Strict)** so Cloudflare
   validates GitHub Pages' certificate end to end.
5. **Add a Cloudflare Cache Rule** (reduces origin bandwidth on GitHub Pages):
   - Match: Hostname equals `wasmemu.emuforge.org` and URI Path ends with `.wasm` or `.mjs` or
     `.json` or `.css`.
   - Edge Cache TTL: 1 day (or longer on versioned release paths).
   - Browser Cache TTL: 1 hour (or `Respect Origin` for `manifest.json` / `channels.json`).
6. **Optional Cloudflare Response Header Transform Rule**:
   - Add `Cross-Origin-Resource-Policy: cross-origin` so third-party websites using `COEP` can load
     `wasmemu` assets cleanly alongside GitHub Pages' default `Access-Control-Allow-Origin: *`.
7. **Link automatic updates**: add the `wasmemu` repository to the `EMUFORGE_PUBLISH_APP` GitHub
   App installation (with Actions: Read and write) so `forge`'s `build-report.yml` dispatches
   `wasmemu/publish.yml` automatically whenever any emulator builds.
