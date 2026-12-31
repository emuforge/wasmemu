#!/usr/bin/env node
/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { resolveCoreId, coreMeta, isDiscDescriptorName, pickPrimaryFile } from "../src/systems.mjs";
import { classifySetting, groupSettings } from "../src/settings.mjs";
import { createMemoryStorage } from "../src/storage.mjs";
import { resolveLocale, SUPPORTED_LOCALES } from "../src/i18n.mjs";
import { buildDefaultKeyMap, buildDefaultPadMap, sampleGamepad, createNavRepeater } from "../src/input.mjs";
import { loadWasmemuUi, MENU_BUTTON } from "../src/runtime/emuforge-ui.mjs";
import { packWasmemu } from "./pack.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

test("resolveCoreId maps friendly system aliases and accepts future core IDs", () => {
  assert.equal(resolveCoreId("nes"), "nesemu");
  assert.equal(resolveCoreId("SNES"), "snesemu");
  assert.equal(resolveCoreId("ps1"), "ps1emu");
  assert.equal(resolveCoreId("psx"), "ps1emu");
  assert.equal(resolveCoreId("n64"), "n64emu");
  assert.equal(resolveCoreId("nds"), "dsemu");
  assert.equal(resolveCoreId("dc"), "dcemu");
  assert.equal(resolveCoreId("dreamcast"), "dcemu");
  assert.equal(resolveCoreId("genesis"), "mdemu");
  assert.equal(resolveCoreId("segacd"), "mdemu");
  assert.equal(resolveCoreId("futureemu"), "futureemu");
  assert.equal(resolveCoreId("../bad"), null);
  assert.equal(coreMeta("dcemu").requiresGpu, true);
  assert.equal(coreMeta("n64emu").requiresGpu, true);
  assert.equal(coreMeta("ps1emu").gpuPlugin, true);
});

test("multi-file helpers prefer disc descriptors over raw binary tracks", () => {
  assert.equal(isDiscDescriptorName("Disc1.cue"), true);
  assert.equal(isDiscDescriptorName("game.gdi"), true);
  assert.equal(isDiscDescriptorName("game.chd"), true);
  assert.equal(isDiscDescriptorName("track01.bin"), false);

  const picked = pickPrimaryFile([
    { name: "track01.bin" },
    { name: "track02.bin" },
    { name: "game.cue" },
  ]);
  assert.equal(picked.name, "game.cue");

  const pickedM3u = pickPrimaryFile([
    { name: "disc1.chd" },
    { name: "multi.m3u" },
  ]);
  assert.equal(pickedM3u.name, "multi.m3u");
});

test("settings classifier groups flat core settings into UI categories", () => {
  assert.equal(classifySetting({ id: "render_scale" }), "video");
  assert.equal(classifySetting({ id: "msu1" }), "audio");
  assert.equal(classifySetting({ id: "overclock" }), "enhancements");
  assert.equal(classifySetting({ id: "rumble" }), "input");
  assert.equal(classifySetting({ id: "region" }), "system");

  const grouped = groupSettings([
    { id: "region", kind: "choice" },
    { id: "render_scale", kind: "choice" },
    { id: "volume", kind: "range" },
  ]);
  assert.deepEqual(
    grouped.map((g) => g.category),
    ["video", "audio", "system"],
  );
});

test("i18n resolves all 16 emuforge locales and splits Chinese subtags", () => {
  assert.equal(SUPPORTED_LOCALES.length, 16);
  assert.equal(resolveLocale("en-US"), "en");
  assert.equal(resolveLocale("es-MX"), "es");
  assert.equal(resolveLocale("pt-BR"), "pt");
  assert.equal(resolveLocale("zh-Hans-CN"), "zh-CN");
  assert.equal(resolveLocale("zh-Hant-TW"), "zh-TW");
  assert.equal(resolveLocale("zh-HK"), "zh-TW");
  assert.equal(resolveLocale("ja-JP"), "ja");
  assert.equal(resolveLocale("ko-KR"), "ko");
  assert.equal(resolveLocale("xx-YY"), null);
});

test("input engine maps buttons, analog sticks, triggers, menu chord, and 4-way nav", () => {
  const buttons = [
    { name: "Up", pad: "up" },
    { name: "Down", pad: "down" },
    { name: "Left", pad: "left" },
    { name: "Right", pad: "right" },
    { name: "B", pad: "south" },
    { name: "A", pad: "east" },
    { name: "L", pad: "l1" },
    { name: "Start", pad: "start" },
    { name: "Select", pad: "select" },
  ];
  const km = buildDefaultKeyMap(buttons);
  assert.equal(km[0], "ArrowUp");
  assert.equal(km[4], "KeyZ");
  assert.equal(km[7], "Enter");

  const pm = buildDefaultPadMap(buttons);
  const pressed = (idxSet) =>
    Array.from({ length: 17 }, (_, i) => ({ pressed: idxSet.has(i), value: idxSet.has(i) ? 1 : 0 }));

  const sample = sampleGamepad(
    {
      connected: true,
      mapping: "standard",
      buttons: pressed(new Set([0, 8, 9])), // south + select + start -> menuChord
      axes: [0.5, -0.75, 0, 0],
    },
    buttons,
    pm,
  );
  assert.equal(sample.menuChord, true);
  assert.ok((sample.buttons & (1 << 4)) !== 0); // B (south)
  assert.ok((sample.buttons & (1 << 0)) !== 0); // Up from stick Y < -0.4
  assert.ok(sample.axes[0] > 15000);
  assert.ok(sample.axes[1] > 20000);

  const rep = createNavRepeater({ initialMs: 300, repeatMs: 100 });
  assert.deepEqual(rep.step({ down: true }, 0), ["down"]);
  assert.deepEqual(rep.step({ down: true }, 150), []);
  assert.deepEqual(rep.step({ down: true }, 300), ["down"]);
  assert.deepEqual(rep.step({ down: true }, 400), ["down"]);
});

test("memory storage adapter persists battery saves, cards, save states, and prefs", async () => {
  const store = createMemoryStorage();
  await store.saveSave("ps1emu:abc", new Uint8Array([1, 2, 3, 4]));
  assert.deepEqual(Array.from(await store.loadSave("ps1emu:abc")), [1, 2, 3, 4]);

  await store.saveCard("ps1emu:abc", 0, new Uint8Array([9, 8]));
  assert.deepEqual(Array.from(await store.loadCard("ps1emu:abc", 0)), [9, 8]);

  await store.saveState("ps1emu:abc", 2, new Uint8Array([7, 7, 7]), { thumb: "data:image/jpeg;base64,AA==" });
  const list = await store.listStates("ps1emu:abc");
  assert.equal(list.length, 1);
  assert.equal(list[0].slot, 2);
  assert.equal(list[0].bytesLen, 3);
  await store.deleteState("ps1emu:abc", 2);
  assert.equal((await store.listStates("ps1emu:abc")).length, 0);

  await store.savePrefs("core:ps1emu", { aspect: "4:3" });
  assert.deepEqual(await store.loadPrefs("core:ps1emu"), { aspect: "4:3" });
});

test("packager builds stable and nightly channels, filtered bundles, and zip archives", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wasmemu-pack-test-"));
  try {
    const coresDir = path.join(tmp, "fetched");
    const makeCore = (channel, id, hasGpu) => {
      const dir = path.join(coresDir, channel, id);
      fs.mkdirSync(dir, { recursive: true });
      // Minimal valid empty WebAssembly module header + version
      fs.writeFileSync(path.join(dir, `${id}.wasm`), Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
      fs.writeFileSync(
        path.join(dir, `${id}.json`),
        JSON.stringify({
          interface: "0.1",
          emulator: { name: id, version: "0.1.0", commit: `${channel}-abc1234`, files: ["rom"] },
          wasm: { license: "MPL-2.0", commit: `${channel}-abc1234` },
        }),
      );
      if (hasGpu) {
        fs.writeFileSync(path.join(dir, `${id}-gpu.mjs`), "export function register() {}\n");
      }
      fs.writeFileSync(path.join(dir, "COPYING"), "MPL-2.0\n");
      fs.writeFileSync(path.join(dir, "ATTRIBUTION.md"), `# ${id}\n`);
    };

    makeCore("stable", "nesemu", false);
    makeCore("stable", "ps1emu", true);
    makeCore("stable", "cabemu", false);
    makeCore("nightly", "nesemu", false);
    makeCore("nightly", "ps1emu", true);
    makeCore("nightly", "dcemu", true);
    makeCore("nightly", "cabemu", false);

    const outSite = path.join(tmp, "site");
    const outArchives = path.join(tmp, "archives");
    const res = packWasmemu({
      coresDir,
      out: outSite,
      channel: "all",
      archives: outArchives,
      version: "0.1.0-test",
      cname: "wasmemu.emuforge.org",
    });

    assert.equal(res.channelsSummary.channels.stable.coreCount, 3);
    assert.equal(res.channelsSummary.channels.nightly.coreCount, 4);
    assert.equal(fs.readFileSync(path.join(outSite, "CNAME"), "utf8").trim(), "wasmemu.emuforge.org");
    assert.ok(fs.existsSync(path.join(outSite, "runtime", "wasmemu-ui.wasm")));
    assert.ok(fs.existsSync(path.join(outSite, "runtime", "emuforge-ui.mjs")));

    const nightlyManifest = JSON.parse(fs.readFileSync(path.join(outSite, "nightly", "manifest.json"), "utf8"));
    assert.equal(nightlyManifest.cores.dcemu.gpuPlugin, "cores/dcemu/dcemu-gpu.mjs");
    assert.equal(nightlyManifest.cores.dcemu.requiresGpu, true);
    assert.equal(nightlyManifest.aliases.dc, "dcemu");
    assert.equal(nightlyManifest.aliases.ps1, "ps1emu");
    assert.equal(nightlyManifest.aliases.arcade, "cabemu");

    assert.ok(fs.existsSync(path.join(outArchives, "wasmemu-player-0.1.0-test.zip")));
    const bundleStableZip = path.join(outArchives, "wasmemu-bundle-stable-0.1.0-test.zip");
    assert.ok(fs.existsSync(bundleStableZip));
    assert.ok(fs.existsSync(path.join(outArchives, "wasmemu-bundle-nightly-0.1.0-test.zip")));
    assert.ok(fs.existsSync(path.join(outArchives, "wasmemu-core-dcemu-nightly-0.1.0-test.zip")));
    assert.ok(fs.existsSync(path.join(outArchives, "wasmemu-core-cabemu-stable-0.1.0-test.zip")));

    // Verify full bundle archive includes cabemu and shared wasmemu-ui.wasm by default.
    const zipEntries = execFileSync(
      "python3",
      ["-c", "import sys, zipfile; print('\\n'.join(zipfile.ZipFile(sys.argv[1]).namelist()))", bundleStableZip],
      { encoding: "utf8" },
    ).split("\n");
    assert.ok(zipEntries.includes("cores/cabemu/cabemu.wasm"), "full bundle must include cabemu");
    assert.ok(zipEntries.includes("runtime/wasmemu-ui.wasm"), "full bundle must include wasmemu-ui.wasm");
    assert.ok(!zipEntries.includes("touch.mjs"), "legacy DOM touch.mjs must not ship in default distro");

    // Filtered single-core developer bundle with flat archive names
    const filteredOut = path.join(tmp, "filtered");
    const flatArchives = path.join(tmp, "flat-archives");
    const filtered = packWasmemu({
      coresDir,
      out: filteredOut,
      archives: flatArchives,
      flatNames: true,
      channel: "nightly",
      cores: "dc,ps1",
    });
    assert.equal(filtered.channelsSummary.channels.nightly.coreCount, 2);
    assert.ok(!fs.existsSync(path.join(filteredOut, "nightly", "cores", "nesemu")));
    assert.ok(fs.existsSync(path.join(flatArchives, "wasmemu-player.zip")));
    assert.ok(fs.existsSync(path.join(flatArchives, "wasmemu-bundle-nightly.zip")));
    assert.ok(fs.existsSync(path.join(flatArchives, "wasmemu-core-dcemu-nightly.zip")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("fetch-cores.sh skips releases without wasm32 builds, handles 404s, and preserves channel metadata", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wasmemu-fetch-test-"));
  try {
    const binDir = path.join(tmp, "bin");
    const fixturesDir = path.join(tmp, "fixtures");
    const outDir = path.join(tmp, "out");
    const curlLog = path.join(tmp, "curl.log");
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(fixturesDir, { recursive: true });

    // Create a valid mock nesemu-0.1.0-wasm32.zip archive using python3
    const mockZip = path.join(fixturesDir, "nesemu-0.1.0-wasm32.zip");
    execFileSync("python3", [
      "-c",
      `import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as zf:
    zf.writestr("nesemu.wasm", b"\\x00asm\\x01\\x00\\x00\\x00")
    zf.writestr("nesemu.json", json.dumps({"interface": "0.1", "emulator": {"name": "nesemu", "version": "0.1.0"}}))
    zf.writestr("COPYING", "MPL-2.0\\n")
    zf.writestr("ATTRIBUTION.md", "# nesemu\\n")
`,
      mockZip,
    ]);

    // Stub curl so fetch-cores.sh runs completely offline while verifying requested URLs
    const stubCurl = path.join(binDir, "curl");
    fs.writeFileSync(
      stubCurl,
      `#!/usr/bin/env bash
set -euo pipefail
out=""
url=""
while (($# > 0)); do
  case "$1" in
    -o) out=$2; shift 2 ;;
    --proto|--retry|--max-filesize) shift 2 ;;
    -*) shift ;;
    *) url=$1; shift ;;
  esac
done
printf '%s\\n' "$url" >> ${JSON.stringify(curlLog)}
case "$url" in
  *"/nesemu-0.1.0-wasm32.zip")
    cp ${JSON.stringify(mockZip)} "$out"
    ;;
  *"/brokenemu-0.1.0-wasm32.zip")
    exit 22
    ;;
  *)
    echo "unexpected curl URL: $url" >&2
    exit 99
    ;;
esac
`,
      { mode: 0o755 },
    );

    const emulatorsJson = path.join(tmp, "emulators.json");
    fs.writeFileSync(
      emulatorsJson,
      JSON.stringify([
        { emulator: { id: "nesemu", source: "emuforge/nesemu", system: "nes", system_name: "Nintendo Entertainment System" } },
        { emulator: { id: "n64emu", source: "emuforge/n64emu", system: "n64", system_name: "Nintendo 64" } },
        { emulator: { id: "dcemu", source: "emuforge/dcemu", system: "dc", system_name: "Dreamcast" } },
        { emulator: { id: "brokenemu", source: "emuforge/brokenemu", system: "broken", system_name: "Broken System" } },
      ]),
    );

    const buildsJson = path.join(tmp, "builds.json");
    fs.writeFileSync(
      buildsJson,
      JSON.stringify({
        nesemu: {
          stable: { tag: "0.1.0", date: "2026-04-01", files: ["nesemu-0.1.0-linux.tar.gz", "nesemu-0.1.0-wasm32.zip"] },
          nightly: { tag: "nightly", date: "2026-04-02", files: ["nesemu-0.1.0-wasm32.zip"] },
        },
        // Stable release exists without any -wasm32.zip (must not shift "n64" into $file)
        n64emu: {
          stable: { tag: "0.2.1", date: "2026-03-15", files: ["n64emu-0.2.1-linux-x86_64.tar.gz"] },
          nightly: null,
        },
        // Neither channel released yet
        dcemu: {
          stable: null,
          nightly: null,
        },
        // Advertised wasm32 asset returns HTTP 404 (must warn and continue)
        brokenemu: {
          stable: { tag: "0.1.0", date: "2026-04-01", files: ["brokenemu-0.1.0-wasm32.zip"] },
          nightly: null,
        },
      }),
    );

    const stdout = execFileSync(
      path.join(REPO_ROOT, "tools", "fetch-cores.sh"),
      [outDir, emulatorsJson, buildsJson],
      {
        encoding: "utf8",
        env: { ...process.env, PATH: `${binDir}:${process.env.PATH || ""}` },
      },
    );

    assert.match(stdout, /stable\/n64emu: no wasm32 build/);
    assert.match(stdout, /stable\/dcemu: no wasm32 build/);
    assert.match(stdout, /::warning::stable\/brokenemu: could not download/);

    const fetchedUrls = fs.readFileSync(curlLog, "utf8").trim().split("\n");
    assert.deepEqual(fetchedUrls, [
      "https://github.com/emuforge/nesemu/releases/download/0.1.0/nesemu-0.1.0-wasm32.zip",
      "https://github.com/emuforge/brokenemu/releases/download/0.1.0/brokenemu-0.1.0-wasm32.zip",
      "https://github.com/emuforge/nesemu/releases/download/nightly/nesemu-0.1.0-wasm32.zip",
    ]);

    const stableChannel = JSON.parse(fs.readFileSync(path.join(outDir, "stable", "nesemu", "channel.json"), "utf8"));
    assert.equal(stableChannel.id, "nesemu");
    assert.equal(stableChannel.channel, "stable");
    assert.equal(stableChannel.tag, "0.1.0");
    assert.equal(stableChannel.system, "nes");
    assert.equal(stableChannel.systemName, "Nintendo Entertainment System");
    assert.ok(fs.existsSync(path.join(outDir, "stable", "nesemu", "nesemu.wasm")));
    assert.ok(fs.existsSync(path.join(outDir, "nightly", "nesemu", "nesemu.wasm")));
    assert.ok(!fs.existsSync(path.join(outDir, "stable", "n64emu")));
    assert.ok(!fs.existsSync(path.join(outDir, "stable", "dcemu")));
    assert.ok(!fs.existsSync(path.join(outDir, "stable", "brokenemu")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("security and style hygiene: zero innerHTML and zero em dashes in src/ and docs/", () => {
  const scan = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "runtime") continue;
        scan(full);
      } else if (/\.(mjs|js|ts|css|json|md)$/.test(entry.name)) {
        const text = fs.readFileSync(full, "utf8");
        if (/\.(mjs|js)$/.test(entry.name)) {
          assert.equal(/\.innerHTML\b/.test(text), false, `${full} must not use innerHTML`);
        }
        assert.equal(text.includes("\u2014"), false, `${full} must not contain em dashes`);
      }
    }
  };
  scan(path.join(REPO_ROOT, "src"));
  scan(path.join(REPO_ROOT, "examples"));
  scan(path.join(REPO_ROOT, "docs"));
});

test("wasmemu-ui.wasm instantiates cleanly and drives cabemu touch controls and mini-frontend menu", async () => {
  const wasmBytes = fs.readFileSync(path.join(REPO_ROOT, "src", "runtime", "wasmemu-ui.wasm"));
  const ui = await loadWasmemuUi(wasmBytes);
  ui.init({ slotCount: 6, language: "en", touchMode: "on" });
  const rc = ui.openGame(
    {
      interface: "0.1",
      emulator: {
        name: "cabemu",
        version: "0.1.0",
        commit: "test",
        files: ["zip"],
      },
      buttons: [
        { name: "Up", pad: "up" },
        { name: "Down", pad: "down" },
        { name: "Left", pad: "left" },
        { name: "Right", pad: "right" },
        { name: "Button 1", pad: "south" },
        { name: "Button 2", pad: "east" },
        { name: "Coin", pad: "select" },
        { name: "Start", pad: "start" },
      ],
      settings: [
        { id: "aspect", name: "Aspect", owner: "app", kind: "choice", choices: ["4:3", "Console", "Stretch", "16:9"], default: "4:3", value: "4:3", at_reset: false },
        { id: "volume", name: "Volume", owner: "app", kind: "range", min: 0, max: 100, step: 5, unit: "%", default: 100, value: 100, at_reset: false },
        { id: "free_play", name: "Free Play", owner: "core", kind: "toggle", default: false, value: false, at_reset: true },
      ],
    },
    { title: "OutRun", id: "outrun", frameRate: 60 },
    {},
  );
  assert.equal(rc, 0);
  assert.equal(ui.setInfo({ controller: "drive", square: 4 / 3, saveBytes: 0 }), true);
  const placed = ui.placeGame(800, 600, 320, 224, 4 / 3, 4 / 3, false);
  assert.equal(Array.isArray(placed), true);
  assert.equal(placed.length, 4);
  assert.ok(placed[2] > 0 && placed[3] > 0);

  ui.setMetrics(800, 600, 1, false, true);
  ui.setSlots([{ slot: 0, savedAt: Date.now() - 120_000 }]);
  // 1x1 valid RGBA PNG thumbnail
  const pngThumb = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  ui.setSlotThumb(0, pngThumb);
  ui.setMenuOpen(true);
  assert.equal(ui.menuChanged(), true);
  ui.menuWheel(48);
  // Navigate to SaveStates (R1) and render full RGBA frame (verifies no SystemTime::now trap on wasm32)
  assert.equal(ui.menuPress(MENU_BUTTON.R1), false);
  const prevImageData = globalThis.ImageData;
  globalThis.ImageData = class {
    constructor(data, w, h) {
      this.data = data;
      this.width = w;
      this.height = h;
    }
  };
  try {
    let drew = false;
    const fakeCanvas = { width: 0, height: 0, getContext: () => ({ putImageData: () => { drew = true; } }) };
    assert.equal(ui.renderMenu(fakeCanvas, 800, 600, true), true);
    assert.equal(drew, true);
  } finally {
    globalThis.ImageData = prevImageData;
  }
  assert.equal(ui.menuPress(MENU_BUTTON.Start), true);
  ui.closeGame();
});
