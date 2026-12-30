#!/usr/bin/env node
/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// Verifies key parity, placeholder parity, non-empty strings, and zero em dashes
// across all 16 supported emuforge locales under src/i18n/*.json.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EXPECTED_LOCALES = [
  "en", "es", "pt", "fr", "de", "it", "nl", "pl",
  "ru", "tr", "vi", "da", "ja", "zh-CN", "zh-TW", "ko",
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const i18nDir = path.resolve(__dirname, "..", "src", "i18n");

function flatten(obj, prefix = "", out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      flatten(v, key, out);
    } else if (typeof v === "string") {
      out.set(key, v);
    } else {
      throw new Error(`Invalid non-string value at ${key}`);
    }
  }
  return out;
}

function placeholders(str) {
  return [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
}

const errors = [];
const enPath = path.join(i18nDir, "en.json");
if (!fs.existsSync(enPath)) {
  console.error(`Missing baseline locale: ${enPath}`);
  process.exit(1);
}
const enMap = flatten(JSON.parse(fs.readFileSync(enPath, "utf8")));

for (const code of EXPECTED_LOCALES) {
  const file = path.join(i18nDir, `${code}.json`);
  if (!fs.existsSync(file)) {
    errors.push(`Missing locale file: ${code}.json`);
    continue;
  }
  const map = flatten(JSON.parse(fs.readFileSync(file, "utf8")));
  for (const [key, enVal] of enMap.entries()) {
    if (!map.has(key)) {
      errors.push(`[${code}] Missing key: ${key}`);
      continue;
    }
    const val = map.get(key);
    if (!val.trim()) {
      errors.push(`[${code}] Empty value for key: ${key}`);
    }
    if (val.includes("\u2014")) {
      errors.push(`[${code}] Em dash (U+2014) found in key: ${key}`);
    }
    const pEn = placeholders(enVal).join(",");
    const pLoc = placeholders(val).join(",");
    if (pEn !== pLoc) {
      errors.push(`[${code}] Placeholder mismatch for ${key}: expected {${pEn}}, got {${pLoc}}`);
    }
  }
  for (const key of map.keys()) {
    if (!enMap.has(key)) {
      errors.push(`[${code}] Extra key not in en.json: ${key}`);
    }
  }
}

if (errors.length > 0) {
  console.error(`i18n check failed with ${errors.length} error(s):`);
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(`i18n check passed: ${EXPECTED_LOCALES.length} locales, ${enMap.size} keys each.`);
