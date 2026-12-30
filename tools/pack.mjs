#!/usr/bin/env node
/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * wasmemu packager CLI.
 *
 * Builds:
 * - A static deployable web/CDN directory with the player shell + `stable/` and `nightly/`
 *   core channels (each with its own `manifest.json`), plus root `channels.json`.
 * - Filtered custom developer bundles (`--cores nes,snes,ps1,n64,dc --channel stable`).
 * - Optional release zip archives (`--archives`) for the player shell, standard console bundle,
 *   and every individual core pack (preserving each core's COPYING and ATTRIBUTION.md).
 *
 * Usage:
 *   node tools/pack.mjs --cores-dir ./fetched-cores --out ./dist/site [options]
 *
 * Options:
 *   --cores-dir <dir>      Directory containing `stable/<id>/` and/or `nightly/<id>/` (or flat `<id>/`)
 *   --out <dir>            Output directory (default: ./dist/site)
 *   --channel <ch>         `all` (default), `stable`, or `nightly`
 *   --cores <list>         Comma-separated core IDs or aliases to include (default: all found)
 *   --include-arcade       Include optional oversized cores (such as cabemu) in standard bundles
 *   --archives <dir>       Also generate player, bundle, and individual core `.zip` files in <dir>
 *   --flat-names           Use unversioned archive filenames (wasmemu-player.zip, wasmemu-bundle-<ch>.zip, wasmemu-core-<id>-<ch>.zip)
 *   --version <ver>        Version tag for archive filenames (default: package.json version)
 *   --cname <domain>       Write a GitHub Pages CNAME file into `--out`
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CORE_CATALOG, resolveCoreId, coreMeta } from "../src/systems.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SRC_DIR = path.join(REPO_ROOT, "src");

function parseArgs(argv) {
  const args = {
    coresDir: null,
    out: path.join(REPO_ROOT, "dist", "site"),
    channel: "all",
    cores: null,
    includeArcade: false,
    archives: null,
    flatNames: false,
    version: null,
    cname: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--cores-dir") args.coresDir = argv[++i];
    else if (a === "--out") args.out = argv[++i];
    else if (a === "--channel") args.channel = argv[++i];
    else if (a === "--cores") args.cores = argv[++i];
    else if (a === "--include-arcade") args.includeArcade = true;
    else if (a === "--archives") args.archives = argv[++i];
    else if (a === "--flat-names") args.flatNames = true;
    else if (a === "--version") args.version = argv[++i];
    else if (a === "--cname") args.cname = argv[++i];
    else if (a === "-h" || a === "--help") {
      console.log(
        "Usage: wasmemu-pack --cores-dir <dir> --out <dir> [--channel all|stable|nightly] [--cores nes,ps1] [--include-arcade] [--archives <dir>] [--version <v>] [--cname <host>]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  return args;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function copyTree(fromDir, toDir) {
  fs.mkdirSync(toDir, { recursive: true });
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    const src = path.join(fromDir, entry.name);
    const dst = path.join(toDir, entry.name);
    if (entry.isDirectory()) {
      copyTree(src, dst);
    } else {
      fs.copyFileSync(src, dst);
    }
  }
}

function zipDir(sourceDir, zipPath) {
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });
  if (fs.existsSync(zipPath)) fs.rmSync(zipPath);
  execFileSync(
    "python3",
    [
      "-c",
      `import os, pathlib, sys, zipfile
src = pathlib.Path(sys.argv[1])
out = pathlib.Path(sys.argv[2])
with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for p in sorted(src.rglob("*")):
        if p.is_file():
            zf.write(p, p.relative_to(src).as_posix())`,
      sourceDir,
      zipPath,
    ],
    { stdio: "inherit" },
  );
}

function discoverCores(dir, filterSet) {
  if (!dir || !fs.existsSync(dir)) return [];
  const entries = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const id = item.name;
    if (!/^[a-z][a-z0-9]{1,30}$/.test(id)) continue;
    if (filterSet && !filterSet.has(id)) continue;
    const coreDir = path.join(dir, id);
    const wasmFile = path.join(coreDir, `${id}.wasm`);
    if (!fs.existsSync(wasmFile)) continue;
    entries.push({ id, dir: coreDir, wasmFile });
  }
  return entries.sort((a, b) => a.id.localeCompare(b.id));
}

function buildChannel(channelName, srcChannelDir, outChannelDir, filterSet) {
  const found = discoverCores(srcChannelDir, filterSet);
  const coresOut = path.join(outChannelDir, "cores");
  fs.mkdirSync(coresOut, { recursive: true });

  const coresMap = {};
  const aliases = {};

  for (const { id, dir, wasmFile } of found) {
    const targetDir = path.join(coresOut, id);
    fs.mkdirSync(targetDir, { recursive: true });

    const wasmName = `${id}.wasm`;
    const jsonName = `${id}.json`;
    const gpuName = `${id}-gpu.mjs`;

    fs.copyFileSync(wasmFile, path.join(targetDir, wasmName));

    let meta = {};
    const jsonPath = path.join(dir, jsonName);
    if (fs.existsSync(jsonPath)) {
      meta = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
      fs.copyFileSync(jsonPath, path.join(targetDir, jsonName));
    }

    let channelMeta = {};
    const chPath = path.join(dir, "channel.json");
    if (fs.existsSync(chPath)) {
      channelMeta = JSON.parse(fs.readFileSync(chPath, "utf8"));
    }

    let gpuPlugin = null;
    const gpuPath = path.join(dir, gpuName);
    if (fs.existsSync(gpuPath)) {
      fs.copyFileSync(gpuPath, path.join(targetDir, gpuName));
      gpuPlugin = `cores/${id}/${gpuName}`;
    }

    const licenseFiles = [];
    for (const extra of ["COPYING", "ATTRIBUTION.md"]) {
      const extraPath = path.join(dir, extra);
      if (fs.existsSync(extraPath)) {
        fs.copyFileSync(extraPath, path.join(targetDir, extra));
        licenseFiles.push(`cores/${id}/${extra}`);
      }
    }

    const catalog = coreMeta(id);
    const wasmBuf = fs.readFileSync(wasmFile);
    const bytes = wasmBuf.byteLength;
    const gzipBytes = zlib.gzipSync(wasmBuf, { level: 6 }).byteLength;
    const sha256 = meta?.wasm?.sha256 || sha256File(wasmFile);
    const extensions = Array.isArray(meta?.emulator?.files) ? meta.emulator.files : [];
    const systemName = channelMeta.systemName || catalog.system;
    const mergedAliases = [...new Set([
      ...(catalog.aliases || []),
      ...(channelMeta.system ? [String(channelMeta.system).toLowerCase()] : []),
    ])];

    coresMap[id] = {
      id,
      system: systemName,
      aliases: mergedAliases,
      wasm: `cores/${id}/${wasmName}`,
      meta: fs.existsSync(jsonPath) ? `cores/${id}/${jsonName}` : null,
      gpuPlugin,
      bytes,
      gzipBytes,
      sha256,
      requiresGpu: Boolean(catalog.requiresGpu),
      multiFile: Boolean(catalog.multiFile),
      optionalInBundle: Boolean(catalog.optionalInBundle),
      extensions,
      tag: channelMeta.tag || null,
      date: channelMeta.date || null,
      commit: meta?.wasm?.commit || meta?.emulator?.commit || null,
      version: meta?.emulator?.version || null,
      license: meta?.wasm?.license || "See COPYING",
      licenseFiles,
    };

    aliases[id] = id;
    for (const alias of mergedAliases) {
      aliases[alias.toLowerCase()] = id;
    }
  }

  const manifest = {
    schema: 1,
    channel: channelName,
    generatedAt: new Date().toISOString(),
    cores: coresMap,
    aliases,
  };

  fs.writeFileSync(
    path.join(outChannelDir, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    "utf8",
  );
  return manifest;
}

function buildCdnLandingHtml(version, channelsSummary) {
  const stableCount = Object.keys(channelsSummary.channels.stable?.cores || {}).length;
  const nightlyCount = Object.keys(channelsSummary.channels.nightly?.cores || {}).length;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>emuforge wasmemu distribution</title>
  <link rel="icon" href="./wasmemu-icon.svg" type="image/svg+xml">
  <style>
    body { font: 15px/1.6 system-ui, sans-serif; max-width: 720px; margin: 40px auto; padding: 0 20px; background: #080d14; color: #eff5fa; }
    a { color: #0ea5e9; }
    code { background: #142030; padding: 2px 6px; border-radius: 4px; }
    .card { background: #111824; border: 1px solid #223248; border-radius: 10px; padding: 16px 20px; margin: 16px 0; }
    .logo { max-width: 340px; height: auto; display: block; margin-bottom: 12px; }
  </style>
</head>
<body>
  <img class="logo" src="./wasmemu-text.svg" alt="wasmemu">
  <p>Static WebAssembly emulator player and core distribution (v${version}). No BIOS files are required.</p>
  <div class="card">
    <h2>Available Channels</h2>
    <ul>
      <li><strong>Stable</strong> (${stableCount} cores): <a href="./stable/manifest.json"><code>./stable/manifest.json</code></a></li>
      <li><strong>Nightly</strong> (${nightlyCount} cores): <a href="./nightly/manifest.json"><code>./nightly/manifest.json</code></a></li>
      <li><strong>Channel index</strong>: <a href="./channels.json"><code>./channels.json</code></a></li>
      <li><strong>Player module</strong>: <a href="./wasmemu.mjs"><code>./wasmemu.mjs</code></a></li>
    </ul>
  </div>
  <p>Documentation, interactive embed builder, and live demos: <a href="https://emuforge.org/web/">emuforge.org/web/</a></p>
</body>
</html>
`;
}

export function packWasmemu(opts) {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  const version = opts.version || pkg.version;
  const outDir = path.resolve(opts.out);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  // 1. Copy the player shell, styles, 16-locale catalogs, logos, and forge-wasm runtime.
  copyTree(SRC_DIR, outDir);
  for (const extra of ["COPYING", "ATTRIBUTION.md"]) {
    const p = path.join(REPO_ROOT, extra);
    if (fs.existsSync(p)) fs.copyFileSync(p, path.join(outDir, extra));
  }
  for (const logo of ["wasmemu-text.svg", "wasmemu-icon.svg"]) {
    const p = path.join(REPO_ROOT, "assets", "logo", logo);
    if (fs.existsSync(p)) fs.copyFileSync(p, path.join(outDir, logo));
  }

  // Optional core filter (`--cores nes,snes,ps1,n64,dc`)
  let filterSet = null;
  if (opts.cores) {
    filterSet = new Set();
    for (const raw of String(opts.cores).split(",")) {
      const id = resolveCoreId(raw);
      if (!id) throw new Error(`Unknown core or alias in --cores: "${raw}"`);
      filterSet.add(id);
    }
  }

  const requestedChannels = opts.channel === "all" ? ["stable", "nightly"] : [opts.channel];
  const channels = {};

  if (opts.coresDir) {
    const coresDir = path.resolve(opts.coresDir);
    const hasChannelDirs =
      fs.existsSync(path.join(coresDir, "stable")) ||
      fs.existsSync(path.join(coresDir, "nightly"));

    for (const ch of requestedChannels) {
      const srcChDir = hasChannelDirs ? path.join(coresDir, ch) : coresDir;
      const outChDir = path.join(outDir, ch);
      channels[ch] = buildChannel(ch, srcChDir, outChDir, filterSet);
    }
  } else {
    for (const ch of requestedChannels) {
      const outChDir = path.join(outDir, ch);
      channels[ch] = buildChannel(ch, null, outChDir, filterSet);
    }
  }

  // Default root manifest points to stable when it has cores, else nightly.
  const defaultChannel =
    Object.keys(channels.stable?.cores || {}).length > 0
      ? "stable"
      : (channels.nightly ? "nightly" : requestedChannels[0]);

  const rootManifest = {
    ...channels[defaultChannel],
    cores: Object.fromEntries(
      Object.entries(channels[defaultChannel]?.cores || {}).map(([id, c]) => [
        id,
        {
          ...c,
          wasm: `${defaultChannel}/${c.wasm}`,
          meta: c.meta ? `${defaultChannel}/${c.meta}` : null,
          gpuPlugin: c.gpuPlugin ? `${defaultChannel}/${c.gpuPlugin}` : null,
          licenseFiles: (c.licenseFiles || []).map((f) => `${defaultChannel}/${f}`),
        },
      ]),
    ),
  };
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(rootManifest, null, 2) + "\n", "utf8");

  const channelsSummary = {
    schema: 1,
    version,
    defaultChannel,
    generatedAt: new Date().toISOString(),
    channels: Object.fromEntries(
      Object.entries(channels).map(([ch, m]) => [
        ch,
        {
          manifest: `${ch}/manifest.json`,
          coreCount: Object.keys(m.cores).length,
          cores: Object.fromEntries(
            Object.entries(m.cores).map(([id, c]) => [
              id,
              {
                bytes: c.bytes,
                gzipBytes: c.gzipBytes,
                tag: c.tag,
                commit: c.commit,
                gpuPlugin: Boolean(c.gpuPlugin),
                requiresGpu: c.requiresGpu,
                license: c.license,
              },
            ]),
          ),
        },
      ]),
    ),
  };
  fs.writeFileSync(
    path.join(outDir, "channels.json"),
    JSON.stringify(channelsSummary, null, 2) + "\n",
    "utf8",
  );
  fs.writeFileSync(path.join(outDir, "index.html"), buildCdnLandingHtml(version, channelsSummary), "utf8");

  if (opts.cname) {
    fs.writeFileSync(path.join(outDir, "CNAME"), `${String(opts.cname).trim()}\n`, "utf8");
  }

  // Optional zip archive generation for GitHub Releases & self-hosting
  const createdArchives = [];
  if (opts.archives) {
    const archivesDir = path.resolve(opts.archives);
    const stageRoot = path.join(archivesDir, ".stage");
    fs.rmSync(stageRoot, { recursive: true, force: true });
    fs.mkdirSync(stageRoot, { recursive: true });

    // 1. Player-only archive
    const playerStage = path.join(stageRoot, "player");
    copyTree(SRC_DIR, playerStage);
    for (const extra of ["COPYING", "ATTRIBUTION.md"]) {
      const p = path.join(REPO_ROOT, extra);
      if (fs.existsSync(p)) fs.copyFileSync(p, path.join(playerStage, extra));
    }
    const verSuffix = opts.flatNames ? "" : `-${version}`;
    const playerZip = path.join(archivesDir, `wasmemu-player${verSuffix}.zip`);
    zipDir(playerStage, playerZip);
    createdArchives.push(playerZip);

    // 2. Per-channel standard bundle & individual core packs
    for (const [ch, manifest] of Object.entries(channels)) {
      const ids = Object.keys(manifest.cores);
      if (!ids.length) continue;

      const bundleStage = path.join(stageRoot, `bundle-${ch}`);
      copyTree(playerStage, bundleStage);
      const bundleCores = {};
      const bundleAliases = {};

      for (const id of ids) {
        const entry = manifest.cores[id];
        const srcCoreDir = path.join(outDir, ch, "cores", id);

        // Individual core archive (self-contained with its own mini manifest)
        const singleStage = path.join(stageRoot, `core-${ch}-${id}`);
        copyTree(srcCoreDir, path.join(singleStage, "cores", id));
        const singleAliases = { [id]: id };
        for (const a of entry.aliases || []) singleAliases[a.toLowerCase()] = id;
        fs.writeFileSync(
          path.join(singleStage, "manifest.json"),
          JSON.stringify(
            {
              schema: 1,
              channel: ch,
              generatedAt: manifest.generatedAt,
              cores: { [id]: entry },
              aliases: singleAliases,
            },
            null,
            2,
          ) + "\n",
          "utf8",
        );
        const singleZip = path.join(archivesDir, `wasmemu-core-${id}-${ch}${verSuffix}.zip`);
        zipDir(singleStage, singleZip);
        createdArchives.push(singleZip);

        // Include in standard console bundle unless optional oversized core and flag not set
        if (entry.optionalInBundle && !opts.includeArcade) continue;
        copyTree(srcCoreDir, path.join(bundleStage, "cores", id));
        bundleCores[id] = entry;
        bundleAliases[id] = id;
        for (const a of entry.aliases || []) bundleAliases[a.toLowerCase()] = id;
      }

      if (Object.keys(bundleCores).length > 0) {
        fs.writeFileSync(
          path.join(bundleStage, "manifest.json"),
          JSON.stringify(
            {
              schema: 1,
              channel: ch,
              generatedAt: manifest.generatedAt,
              cores: bundleCores,
              aliases: bundleAliases,
            },
            null,
            2,
          ) + "\n",
          "utf8",
        );
        const bundleZip = path.join(archivesDir, `wasmemu-bundle-${ch}${verSuffix}.zip`);
        zipDir(bundleStage, bundleZip);
        createdArchives.push(bundleZip);
      }
    }

    fs.rmSync(stageRoot, { recursive: true, force: true });
  }

  return { outDir, channelsSummary, createdArchives };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const res = packWasmemu(args);
  const counts = Object.entries(res.channelsSummary.channels)
    .map(([ch, info]) => `${ch}=${info.coreCount}`)
    .join(", ");
  console.log(`wasmemu-pack: wrote ${res.outDir} (${counts}, ${res.createdArchives.length} archive(s))`);
}
