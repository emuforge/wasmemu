#!/usr/bin/env node
/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Programmatically ingests shared 16-locale UI strings and core-setting translations
 * (`common.*`, `game_menu.*`, `core_setting.*`, `home.*`, `settings.*`) from
 * `emuforge/frontend/assets/i18n/*.json` into `src/i18n/*.json`, keeping `frontend`
 * as the single translation source of truth across the organization.
 *
 * Usage:
 *   node tools/sync-i18n.mjs [path/to/frontend/assets/i18n]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LOCALES = [
  "en", "es", "pt", "fr", "de", "it", "nl", "pl",
  "ru", "tr", "vi", "da", "ja", "zh-CN", "zh-TW", "ko",
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const outDir = path.join(REPO_ROOT, "src", "i18n");
const frontendDir = path.resolve(
  process.argv[2] || path.join(REPO_ROOT, "..", "frontend", "assets", "i18n"),
);

if (!fs.existsSync(path.join(frontendDir, "en.json"))) {
  console.error(`sync-i18n: frontend i18n directory not found at ${frontendDir}`);
  process.exit(1);
}

function getPath(obj, dotted) {
  let cur = obj;
  for (const part of dotted.split(".")) {
    if (!cur || typeof cur !== "object" || !Object.prototype.hasOwnProperty.call(cur, part)) {
      return null;
    }
    cur = cur[part];
  }
  return typeof cur === "string" && cur.trim() ? cur : null;
}

function setPath(obj, dotted, value) {
  const parts = dotted.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

// Direct mappings from frontend's canonical 16-locale catalog into wasmemu's UI keys.
const SHARED_MAPPINGS = [
  ["hud.menu", "common.menu"],
  ["hud.mute", "game_menu.mute"],
  ["hud.fullscreen", "home.enter_fullscreen"],
  ["hud.exitFullscreen", "home.exit_fullscreen"],
  ["hud.fastForward", "game_menu.fast_forward"],
  ["menu.resume", "game_menu.resume"],
  ["menu.close", "common.close"],
  ["menu.closeGame", "game_menu.quit_game"],
  ["menu.reset", "common.reset"],
  ["menu.hardReset", "game_menu.power_cycle"],
  ["menu.swapDisc", "game_menu.swap_disc"],
  ["menu.screenshot", "game_menu.screenshot"],
  ["menu.tabs.quick", "game_menu.quick_actions"],
  ["menu.tabs.states", "game_menu.save_states"],
  ["menu.tabs.saves", "game_menu.game_saves"],
  ["menu.tabs.controls", "game_menu.controls"],
  ["categories.video", "core_setting.category.video"],
  ["categories.audio", "core_setting.category.audio"],
  ["categories.enhancements", "core_setting.category.enhancements"],
  ["categories.input", "core_setting.category.input"],
  ["categories.system", "core_setting.category.system"],
  ["states.empty", "common.empty"],
  ["states.save", "game_menu.save"],
  ["states.load", "game_menu.load"],
  ["states.delete", "game_menu.delete"],
  ["controls.touchAuto", "common.auto"],
  ["controls.touchOff", "common.off"],
  ["controls.resetControls", "game_menu.restore_defaults"],
];

let syncedCoreKeys = 0;

for (const code of LOCALES) {
  const fePath = path.join(frontendDir, `${code}.json`);
  const outPath = path.join(outDir, `${code}.json`);
  if (!fs.existsSync(fePath)) {
    throw new Error(`Missing frontend locale: ${fePath}`);
  }
  const fe = JSON.parse(fs.readFileSync(fePath, "utf8"));
  const cur = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, "utf8")) : {};

  for (const [targetKey, sourceKey] of SHARED_MAPPINGS) {
    const val = getPath(fe, sourceKey);
    if (val && !val.includes("\u2014")) {
      setPath(cur, targetKey, val);
    }
  }

  // Also ingest frontend's localized core-setting labels, descriptions, and values
  // so every emulator core's settings are localized automatically across all 16 languages.
  const cs = fe.core_setting || {};
  const cleanMap = (obj) => {
    const out = {};
    if (!obj || typeof obj !== "object") return out;
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === "string" && v.trim() && !v.includes("\u2014")) {
        out[k] = v;
      }
    }
    return out;
  };
  cur.coreSetting = {
    label: cleanMap(cs.label),
    desc: cleanMap(cs.desc),
    value: cleanMap(cs.value),
  };
  if (code === "en") {
    syncedCoreKeys =
      Object.keys(cur.coreSetting.label).length +
      Object.keys(cur.coreSetting.desc).length +
      Object.keys(cur.coreSetting.value).length;
  }

  fs.writeFileSync(outPath, JSON.stringify(cur, null, 2) + "\n", "utf8");
}

console.log(
  `sync-i18n: ingested ${SHARED_MAPPINGS.length} shared UI keys + ${syncedCoreKeys} core-setting entries from frontend across ${LOCALES.length} locales.`,
);
