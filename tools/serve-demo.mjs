#!/usr/bin/env node
/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Zero-dependency local HTTP server for testing wasmemu with locally built
 * emuforge WebAssembly cores, `wasmemu-ui.wasm`, and free homebrew ROMs.
 *
 * Usage:
 *   node tools/serve-demo.mjs [--port 8080] [--host 127.0.0.1]
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WASMEMU_ROOT = path.resolve(__dirname, "..");
const REPOS_ROOT = path.resolve(WASMEMU_ROOT, "..");

let port = 8080;
let host = "127.0.0.1";
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--port") port = Number(process.argv[++i]) || 8080;
  else if (process.argv[i] === "--host") host = process.argv[++i] || "127.0.0.1";
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".nes": "application/octet-stream",
  ".zip": "application/octet-stream",
  ".rom": "application/octet-stream",
};

function discoverLocalCores() {
  const found = [];
  if (!fs.existsSync(REPOS_ROOT)) return found;
  for (const entry of fs.readdirSync(REPOS_ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const id = entry.name;
    if (!/^[a-z][a-z0-9]{1,30}emu$/.test(id)) continue;
    const wasmPath = path.join(
      REPOS_ROOT,
      id,
      "target",
      "wasm32-unknown-unknown",
      "release",
      `${id}_wasm.wasm`,
    );
    if (!fs.existsSync(wasmPath)) continue;
    const gpuCandidate = path.join(REPOS_ROOT, id, "apps", `${id}-wasm`, `${id}-gpu.mjs`);
    found.push({
      id,
      wasmUrl: `/local-cores/${id}/${id}.wasm`,
      gpuUrl: fs.existsSync(gpuCandidate) ? `/local-cores/${id}/${id}-gpu.mjs` : null,
      bytes: fs.statSync(wasmPath).size,
      wasmPath,
      gpuPath: fs.existsSync(gpuCandidate) ? gpuCandidate : null,
    });
  }
  return found.sort((a, b) => a.id.localeCompare(b.id));
}

function discoverHomebrew() {
  const found = [];
  const romsRoot = path.join(REPOS_ROOT, "homebrew", "roms");
  if (!fs.existsSync(romsRoot)) return found;
  for (const sys of fs.readdirSync(romsRoot, { withFileTypes: true })) {
    if (!sys.isDirectory()) continue;
    const sysDir = path.join(romsRoot, sys.name);
    for (const file of fs.readdirSync(sysDir, { withFileTypes: true })) {
      if (!file.isFile()) continue;
      if (file.name.startsWith(".")) continue;
      found.push({
        system: sys.name,
        name: file.name,
        url: `/homebrew/${encodeURIComponent(sys.name)}/${encodeURIComponent(file.name)}`,
        filePath: path.join(sysDir, file.name),
      });
    }
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

function sendFile(res, filePath) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  });
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

function safeJoin(base, rel) {
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  if (parts.some((p) => p.startsWith("."))) return null;
  const resolved = path.resolve(base, rel);
  if (!resolved.startsWith(base + path.sep) && resolved !== base) return null;
  return resolved;
}

const server = http.createServer((req, res) => {
  let pathname;
  try {
    const url = new URL(req.url || "/", "http://localhost");
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad request");
    return;
  }

  if (pathname === "/" || pathname === "/index.html") {
    return sendFile(res, path.join(WASMEMU_ROOT, "examples", "local-demo", "index.html"));
  }

  if (pathname === "/api/local-catalog.json") {
    const cores = discoverLocalCores().map(({ id, wasmUrl, gpuUrl, bytes }) => ({
      id,
      wasmUrl,
      gpuUrl,
      bytes,
    }));
    const homebrew = discoverHomebrew().map(({ system, name, url: romUrl }) => ({
      system,
      name,
      url: romUrl,
    }));
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify({ cores, homebrew }, null, 2));
    return;
  }

  if (pathname.startsWith("/local-cores/")) {
    const parts = pathname.slice("/local-cores/".length).split("/");
    const id = parts[0];
    const file = parts[1];
    const match = discoverLocalCores().find((c) => c.id === id);
    if (!match) {
      res.writeHead(404);
      res.end("Core not found");
      return;
    }
    if (file === `${id}.wasm`) return sendFile(res, match.wasmPath);
    if (file === `${id}-gpu.mjs` && match.gpuPath) return sendFile(res, match.gpuPath);
    res.writeHead(404);
    res.end("Core asset not found");
    return;
  }

  if (pathname.startsWith("/homebrew/")) {
    const rel = pathname.slice("/homebrew/".length);
    const full = safeJoin(path.join(REPOS_ROOT, "homebrew", "roms"), rel);
    if (!full) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    return sendFile(res, full);
  }

  const full = safeJoin(WASMEMU_ROOT, pathname.replace(/^\/+/, ""));
  if (!full) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  return sendFile(res, full);
});

server.listen(port, host, () => {
  const cores = discoverLocalCores();
  const roms = discoverHomebrew();
  console.log(`wasmemu local demo running at http://${host}:${port}/`);
  console.log(`  Local WASM cores (${cores.length}): ${cores.map((c) => c.id).join(", ") || "none built yet"}`);
  console.log(`  Free homebrew ROMs (${roms.length}): ${roms.slice(0, 6).map((r) => r.name).join(", ") || "none"}`);
});
