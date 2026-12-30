/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * 16-language internationalization engine for wasmemu, matching emuforge's
 * BCP-47 locale resolution (`guides/i18n.md`). Loads locale JSON catalogs
 * lazily from `i18n/<locale>.json` relative to the player module (or `dataUrl`).
 */

export const SUPPORTED_LOCALES = Object.freeze([
  { code: "en", name: "English" },
  { code: "es", name: "Español" },
  { code: "pt", name: "Português" },
  { code: "fr", name: "Français" },
  { code: "de", name: "Deutsch" },
  { code: "it", name: "Italiano" },
  { code: "nl", name: "Nederlands" },
  { code: "pl", name: "Polski" },
  { code: "ru", name: "Русский" },
  { code: "tr", name: "Türkçe" },
  { code: "vi", name: "Tiếng Việt" },
  { code: "da", name: "Dansk" },
  { code: "ja", name: "日本語" },
  { code: "zh-CN", name: "简体中文" },
  { code: "zh-TW", name: "繁體中文" },
  { code: "ko", name: "한국어" },
]);

const SUPPORTED_SET = new Set(SUPPORTED_LOCALES.map((l) => l.code));

export function resolveLocale(langCode) {
  if (!langCode || typeof langCode !== "string") return null;
  const cleaned = langCode.trim().split(/[.@]/)[0].trim();
  if (!cleaned) return null;
  const parts = cleaned.toLowerCase().split(/[-_]/).filter(Boolean);
  if (!parts.length) return null;
  if (parts[0] === "zh") {
    const isTrad = parts.slice(1).some((p) => ["hant", "tw", "hk", "mo"].includes(p));
    return isTrad ? "zh-TW" : "zh-CN";
  }
  return SUPPORTED_SET.has(parts[0]) ? parts[0] : null;
}

export function detectBrowserLocale() {
  if (typeof navigator === "undefined") return "en";
  const list = Array.isArray(navigator.languages) && navigator.languages.length
    ? navigator.languages
    : (navigator.language ? [navigator.language] : []);
  for (const tag of list) {
    const hit = resolveLocale(tag);
    if (hit) return hit;
  }
  return "en";
}

function lookup(dict, key) {
  if (!dict) return undefined;
  const parts = String(key).split(".");
  let cur = dict;
  for (const p of parts) {
    if (!cur || typeof cur !== "object" || !Object.prototype.hasOwnProperty.call(cur, p)) {
      return undefined;
    }
    cur = cur[p];
  }
  return typeof cur === "string" ? cur : undefined;
}

function interpolate(str, vars) {
  if (!vars) return str;
  return str.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

/**
 * Creates an isolated per-player i18n controller that loads English as baseline
 * and lazily loads the requested locale JSON.
 */
export function createI18n(baseUrl) {
  const cache = new Map();
  let locale = detectBrowserLocale();
  let enDict = null;
  let activeDict = null;

  async function loadDict(code) {
    if (cache.has(code)) return cache.get(code);
    const url = new URL(`i18n/${code}.json`, baseUrl);
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} loading locale ${code}`);
    const data = await resp.json();
    cache.set(code, data);
    return data;
  }

  async function setLocale(requested) {
    const target = (!requested || String(requested).toLowerCase() === "auto")
      ? detectBrowserLocale()
      : (resolveLocale(requested) || "en");
    if (!enDict) {
      try {
        enDict = await loadDict("en");
      } catch {
        enDict = {};
      }
    }
    if (target === "en") {
      locale = "en";
      activeDict = enDict;
      return locale;
    }
    try {
      activeDict = await loadDict(target);
      locale = target;
    } catch {
      locale = "en";
      activeDict = enDict;
    }
    return locale;
  }

  function t(key, vars) {
    const hit = lookup(activeDict, key) ?? lookup(enDict, key) ?? key;
    return interpolate(hit, vars);
  }

  function coreSettingLabel(id, fallback) {
    const key = `coreSetting.label.${id}`;
    return lookup(activeDict, key) ?? lookup(enDict, key) ?? fallback ?? id;
  }

  function coreSettingDesc(id) {
    const key = `coreSetting.desc.${id}`;
    return lookup(activeDict, key) ?? lookup(enDict, key) ?? "";
  }

  function coreSettingValue(raw) {
    const str = String(raw);
    const norm = str.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    return (
      lookup(activeDict, `coreSetting.value.${norm}`) ??
      lookup(activeDict, `coreSetting.value.${str}`) ??
      lookup(enDict, `coreSetting.value.${norm}`) ??
      str
    );
  }

  return {
    get locale() {
      return locale;
    },
    setLocale,
    t,
    coreSettingLabel,
    coreSettingDesc,
    coreSettingValue,
  };
}
