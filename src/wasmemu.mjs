/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * wasmemu: embeddable WebAssembly player for emuforge cores.
 *
 * Supports:
 * - Zero-BIOS 2D and hardware-3D (WebGPU primary, WebGL2 fallback) emuforge cores
 * - Single-file cartridges, multi-file discs (.cue/.bin, .gdi, .chd, .m3u) with HTTP Range
 *   streaming, and companion files (MSU-1, MD+, overlays, palettes)
 * - Shared WebAssembly mini-frontend pause menu + per-system touch controls (`wasmemu-ui.wasm`)
 *   including `cabemu`'s dynamic arcade layouts, Overlay/Bezel viewport fitting, and 16 languages
 * - Full opt-out (`overlay: "none"`, `menu: "none"`, `touch: "none"`) for power users who want
 *   to drive their own JavaScript menu or touch interface through `PlayerHandle`
 */

import { createAudioPlayer } from "./runtime/emuforge-wasm.mjs";
import { createGpuPresenter, registerGpuRenderer, registeredGpuFormats } from "./runtime/emuforge-gpu.mjs";
import {
  loadWasmemuUi,
  MENU_BUTTON,
  TOUCH_OPEN_MENU,
  TOUCH_INPUT_CHANGED,
  TOUCH_LAYOUT_CHANGED,
  TOUCH_DISABLED,
} from "./runtime/emuforge-ui.mjs";
import { resolveCoreId, coreMeta, isDiscDescriptorName, pickPrimaryFile } from "./systems.mjs";
import { resolveStorage } from "./storage.mjs";
import { createI18n } from "./i18n.mjs";
import {
  buildDefaultKeyMap,
  buildDefaultPadMap,
  formatKeyCode,
  sampleGamepad,
  createNavRepeater,
} from "./input.mjs";

const MODULE_BASE_URL = new URL("./", import.meta.url);
const STATE_SLOTS = 6;
const loadedGpuPlugins = new Set();

function el(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function normalizeBaseUrl(raw, fallback = MODULE_BASE_URL) {
  if (!raw) return new URL("./", fallback);
  const str = String(raw);
  const withSlash = str.endsWith("/") ? str : `${str}/`;
  try {
    return new URL(withSlash, typeof location !== "undefined" ? location.href : fallback);
  } catch {
    return new URL("./", fallback);
  }
}

function isSameOrigin(url) {
  if (typeof location === "undefined") return true;
  try {
    return new URL(url, location.href).origin === location.origin;
  } catch {
    return false;
  }
}

function createModuleWorker(workerUrl) {
  const resolved = new URL(workerUrl, typeof location !== "undefined" ? location.href : MODULE_BASE_URL);
  if (isSameOrigin(resolved)) {
    return { worker: new Worker(resolved, { type: "module" }), revoke: null };
  }
  const bootstrap = `import ${JSON.stringify(resolved.href)};`;
  const blobUrl = URL.createObjectURL(new Blob([bootstrap], { type: "text/javascript" }));
  return {
    worker: new Worker(blobUrl, { type: "module" }),
    revoke: () => URL.revokeObjectURL(blobUrl),
  };
}

function downloadBlob(bytes, filename, mime = "application/octet-stream") {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function simpleHash(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function isCompanionName(name) {
  const lower = String(name || "").toLowerCase();
  return (
    lower.endsWith(".msu") ||
    lower.endsWith(".pcm") ||
    lower.endsWith(".ovr") ||
    lower.endsWith(".pal")
  );
}

async function resolveRemoteFileSize(url) {
  const resp = await fetch(url, { method: "HEAD" });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} probing ${url}`);
  const len = Number(resp.headers.get("content-length") || 0);
  const acceptRanges = (resp.headers.get("accept-ranges") || "").toLowerCase();
  return { size: Number.isFinite(len) && len > 0 ? len : 0, ranges: acceptRanges.includes("bytes") };
}

function dataUrlToBytes(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const idx = dataUrl.indexOf(",");
  if (idx < 0) return null;
  try {
    const bin = atob(dataUrl.slice(idx + 1));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * Resolves a manifest + core asset URLs for a given `dataUrl`, `channel`, and `core`.
 */
export async function resolveCoreAssets({
  core,
  dataUrl,
  channel = "stable",
  wasmUrl = null,
  gpuUrl = null,
  metaUrl = null,
} = {}) {
  const base = normalizeBaseUrl(dataUrl, MODULE_BASE_URL);
  const safeChannel = channel === "nightly" ? "nightly" : "stable";

  if (wasmUrl) {
    const id = resolveCoreId(core) || "core";
    const resolvedWasm = new URL(wasmUrl, typeof location !== "undefined" ? location.href : base).href;
    const resolvedGpu = gpuUrl
      ? new URL(gpuUrl, typeof location !== "undefined" ? location.href : base).href
      : null;
    let meta = null;
    if (metaUrl) {
      try {
        const r = await fetch(new URL(metaUrl, typeof location !== "undefined" ? location.href : base));
        if (r.ok) meta = await r.json();
      } catch {
        // optional
      }
    }
    return {
      coreId: id,
      channel: safeChannel,
      wasmUrl: resolvedWasm,
      gpuUrl: resolvedGpu,
      meta,
      requiresGpu: Boolean(coreMeta(id).requiresGpu),
      license: meta?.wasm?.license || null,
      version: meta?.wasm?.commit || meta?.emulator?.version || null,
    };
  }

  let manifest = null;
  let manifestBase = base;
  const candidates = [
    new URL(`${safeChannel}/manifest.json`, base),
    new URL("manifest.json", base),
  ];
  for (const cand of candidates) {
    try {
      const resp = await fetch(cand);
      if (resp.ok) {
        manifest = await resp.json();
        manifestBase = new URL("./", cand);
        break;
      }
    } catch {
      // try next candidate
    }
  }

  const coreId = resolveCoreId(core, manifest);
  if (!coreId) {
    throw new Error(`Unknown core "${core}"`);
  }

  const entry = manifest?.cores?.[coreId] || null;
  if (entry) {
    return {
      coreId,
      channel: manifest.channel || safeChannel,
      wasmUrl: new URL(entry.wasm, manifestBase).href,
      gpuUrl: entry.gpuPlugin ? new URL(entry.gpuPlugin, manifestBase).href : null,
      meta: entry,
      requiresGpu: Boolean(entry.requiresGpu ?? coreMeta(coreId).requiresGpu),
      license: entry.license || null,
      version: entry.commit || entry.tag || entry.version || null,
    };
  }

  const fallbackMeta = coreMeta(coreId);
  const conventionalWasm = new URL(`cores/${coreId}/${coreId}.wasm`, manifestBase).href;
  const conventionalGpu = fallbackMeta.gpuPlugin
    ? new URL(`cores/${coreId}/${coreId}-gpu.mjs`, manifestBase).href
    : null;
  return {
    coreId,
    channel: safeChannel,
    wasmUrl: conventionalWasm,
    gpuUrl: conventionalGpu,
    meta: null,
    requiresGpu: Boolean(fallbackMeta.requiresGpu),
    license: null,
    version: null,
  };
}

/**
 * Mounts an interactive emuforge WebAssembly player inside `target` (CSS selector or Element).
 */
export async function createPlayer(target, options = {}) {
  const container = typeof target === "string" ? document.querySelector(target) : target;
  if (!container) {
    throw new Error(`wasmemu: target element not found (${String(target)})`);
  }

  const baseUrl = normalizeBaseUrl(options.playerUrl || MODULE_BASE_URL, MODULE_BASE_URL);
  const dataUrl = options.dataUrl ? normalizeBaseUrl(options.dataUrl, baseUrl) : baseUrl;
  const workerUrl = options.workerUrl
    ? new URL(options.workerUrl, typeof location !== "undefined" ? location.href : baseUrl).href
    : new URL("runtime/emuforge-worker.mjs", baseUrl).href;
  const uiWasmUrl = options.uiWasmUrl
    ? new URL(options.uiWasmUrl, typeof location !== "undefined" ? location.href : baseUrl).href
    : new URL("runtime/wasmemu-ui.wasm", baseUrl).href;
  const cssUrl = options.cssUrl
    ? new URL(options.cssUrl, typeof location !== "undefined" ? location.href : baseUrl).href
    : new URL("wasmemu.css", baseUrl).href;

  const storage = resolveStorage(options.storage, options.storageNamespace || "default");
  const i18n = createI18n(baseUrl);
  await i18n.setLocale(options.language || "auto");

  // Overlay switches:
  // - `overlay: "wasm"` (default) enables the shared `wasmemu-ui.wasm` mini-frontend + touch controls.
  // - `overlay: "none"` disables both and skips fetching `wasmemu-ui.wasm` completely.
  // - `menu: "none"` or `touch: "none"` can also disable either layer independently.
  const overlayMode = options.overlay === "none" ? "none" : "wasm";
  const menuMode = overlayMode === "none" || options.menu === "none" ? "none" : "wasm";
  const rawTouchMode = options.touch || "auto";
  const useWasmMenu = menuMode === "wasm";
  const useWasmTouch = overlayMode !== "none" && rawTouchMode !== "none";
  const needsWasmUi = useWasmMenu || useWasmTouch;

  const shadow = container.shadowRoot || container.attachShadow({ mode: "open" });
  shadow.replaceChildren();

  const styleLink = document.createElement("link");
  styleLink.rel = "stylesheet";
  styleLink.href = cssUrl;
  shadow.appendChild(styleLink);

  const shell = el("div", "we-shell");
  shell.tabIndex = 0;
  shadow.appendChild(shell);

  const stage = el("div", "we-stage");
  shell.appendChild(stage);

  // 2D canvas and hardware 3D (WebGPU/WebGL2) canvas live cleanly side by side.
  const canvas2d = el("canvas", "we-canvas");
  canvas2d.width = 256;
  canvas2d.height = 224;
  const ctx2d = canvas2d.getContext("2d", { alpha: false });
  stage.appendChild(canvas2d);

  const canvasGpu = el("canvas", "we-canvas");
  canvasGpu.hidden = true;
  stage.appendChild(canvasGpu);

  // Direct WASM overlay canvases (touch controls + mini-frontend pause menu)
  const touchCanvas = el("canvas", "we-overlay-canvas we-touch-canvas");
  touchCanvas.hidden = true;
  stage.appendChild(touchCanvas);

  const menuCanvas = el("canvas", "we-overlay-canvas we-menu-canvas");
  menuCanvas.hidden = true;
  stage.appendChild(menuCanvas);

  // Project host-provided light-DOM overlays (e.g. `overlay: "none"` custom JS UIs) inside the stage.
  const hostSlot = document.createElement("slot");
  stage.appendChild(hostSlot);

  // Top auto-hiding HUD bar
  const allow = {
    closeGame: options.allowCloseGame !== false,
    openGame: options.allowOpenGame !== false,
    saveStates: options.allowSaveStates !== false,
    batterySaves: options.allowBatterySaves !== false,
    coreSettings: options.allowCoreSettings !== false,
    displaySettings: options.allowDisplaySettings !== false,
    controls: options.allowControls !== false,
    fastForward: options.allowFastForward !== false,
    fullscreen: options.allowFullscreen !== false,
    screenshot: options.allowScreenshot !== false,
    reset: options.allowReset !== false,
    discSwap: options.allowDiscSwap !== false,
    about: options.allowAbout !== false,
  };
  const saveSlotCount = Math.max(1, Math.min(10, Number(options.saveSlots ?? STATE_SLOTS) | 0));
  const persistPrefs = options.persistPrefs !== false;
  const hudMode = options.hud || (overlayMode === "none" ? "hidden" : "auto");
  const hud = el("div", hudMode === "always" ? "we-hud is-pinned" : "we-hud is-idle");
  hud.hidden = true;
  const hudLeft = el("div", "we-hud-group");
  const hudRight = el("div", "we-hud-group");
  const menuPill = el("button", "we-pill");
  menuPill.type = "button";
  const fullPill = el("button", "we-pill");
  fullPill.type = "button";
  fullPill.hidden = !allow.fullscreen;
  hudLeft.append(menuPill);
  hudRight.append(fullPill);
  hud.append(hudLeft, hudRight);
  stage.appendChild(hud);

  const statsBadge = el("span", "we-stats-badge");
  statsBadge.hidden = true;
  stage.appendChild(statsBadge);

  // Cover / dropzone / loading screen
  const cover = el("div", "we-cover");
  const coverCard = el("div", "we-cover-card");
  const coverBadge = el("span", "we-cover-badge");
  const coverTitle = el("h2", "we-cover-title");
  const coverSub = el("p", "we-cover-sub");
  const coverHint = el("p", "we-cover-sub");
  const coverProgressWrap = el("div", "we-progress");
  coverProgressWrap.hidden = true;
  const coverProgressFill = el("div", "we-progress-fill");
  coverProgressWrap.appendChild(coverProgressFill);
  const coverActions = el("div", "we-btn-row");
  const openBtn = el("button", "we-btn we-btn-primary");
  openBtn.type = "button";
  const startBtn = el("button", "we-btn we-btn-primary");
  startBtn.type = "button";
  startBtn.hidden = true;
  coverActions.append(openBtn, startBtn);
  coverCard.append(coverBadge, coverTitle, coverSub, coverHint, coverProgressWrap, coverActions);
  cover.appendChild(coverCard);
  stage.appendChild(cover);

  const banner = el("button", "we-banner");
  banner.type = "button";
  banner.hidden = true;
  stage.appendChild(banner);

  const toast = el("div", "we-toast");
  toast.hidden = true;
  stage.appendChild(toast);

  // Hidden file inputs
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.multiple = true;
  fileInput.hidden = true;
  const discInput = document.createElement("input");
  discInput.type = "file";
  discInput.multiple = true;
  discInput.hidden = true;
  const saveImportInput = document.createElement("input");
  saveImportInput.type = "file";
  saveImportInput.hidden = true;
  shell.append(fileInput, discInput, saveImportInput);

  // Runtime state
  let destroyed = false;
  let worker = null;
  let revokeWorkerBlob = null;
  let wasmUi = null;
  let wasmUiPromise = null;
  let coreAssets = null;
  let coreId = resolveCoreId(options.core) || "nesemu";
  let coreHello = null;
  let coreReadsFiles = false;
  let gpuPresenter = null;
  let gpuActive = false;
  let gpuFormats = [];
  let audioCtx = null;
  let audioPlayer = null;
  let audioMuted = Boolean(options.muted);
  let activeSoundRate = 48000;
  let running = false;
  let paused = false;
  let fastForward = false;
  let menuOpen = false;
  let currentGameName = "";
  let currentGameKey = "";
  let currentControllerHint = null;
  let lastAspect = 4 / 3;
  let lastPicSize = [256, 224];
  let lastStats = { fps: 0, stepMs: 0, memoryBytes: 0 };
  let aspectMode = options.aspect || "console";
  let integerScale = Boolean(options.integerScale);
  let smoothScaling = Boolean(options.smoothScaling);
  let showStats = Boolean(options.showStats);
  let volume = options.volume !== undefined ? Math.max(0, Math.min(1, Number(options.volume))) : 1.0;
  let touchMode = rawTouchMode === "none" ? "off" : rawTouchMode;
  let touchOpacity = options.touchOpacity !== undefined ? Number(options.touchOpacity) : 0.78;
  let touchScale = options.touchScale !== undefined ? Number(options.touchScale) : 1.0;
  let savedTouchLayoutText = "";
  let coreSettings = { ...(options.settings || {}) };
  let keyMap = {};
  let padMap = {};
  let heldKeys = new Set();
  let externalInput = { buttons: 0, axes: [0, 0, 0, 0], triggers: [0, 0] };
  let prevMenuChord = false;
  let rafId = null;
  let toastTimer = null;
  let hudIdleTimer = null;
  let pendingStateSaveSlot = 0;
  let pendingFileSource = null;
  let navRepeater = createNavRepeater();
  let menuDragging = false;
  let menuTouchStartY = null;
  let menuTouchLastY = null;
  let menuTouchMoved = false;
  let menuRenderPending = false;
  let prevCaptureButtons = 0;
  const listeners = new Map();

  function resetMenuInteraction() {
    menuDragging = false;
    menuTouchStartY = null;
    menuTouchLastY = null;
    menuTouchMoved = false;
    menuRenderPending = false;
    prevCaptureButtons = 0;
  }

  function emitEvent(name, detail) {
    const cbName = `on${name[0].toUpperCase()}${name.slice(1)}`;
    if (typeof options[cbName] === "function") {
      try {
        options[cbName](detail);
      } catch {
        // ignore host callback errors
      }
    }
    const set = listeners.get(name);
    if (set) {
      for (const fn of set) {
        try {
          fn(detail);
        } catch {
          // ignore listener errors
        }
      }
    }
    if (container instanceof Element) {
      container.dispatchEvent(new CustomEvent(`emuforge:${name}`, { detail, bubbles: true, composed: true }));
    }
  }

  function showToast(text, duration = 2600) {
    toast.textContent = text;
    toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, duration);
  }

  function hideHudNow() {
    if (hudIdleTimer) {
      clearTimeout(hudIdleTimer);
      hudIdleTimer = null;
    }
    if (hudMode === "auto" && !menuOpen) {
      hud.classList.add("is-idle");
    }
  }

  function pingHud(duration = 1600) {
    if (hudMode === "hidden" || !running) return;
    if (menuOpen && useWasmMenu) return;
    hud.classList.remove("is-idle");
    if (hudIdleTimer) clearTimeout(hudIdleTimer);
    if (hudMode === "auto") {
      hudIdleTimer = setTimeout(() => {
        if (!menuOpen) hud.classList.add("is-idle");
      }, duration);
    }
  }

  function isInTopHudZone(ev) {
    const rect = stage.getBoundingClientRect();
    return rect.height > 0 && ev.clientY - rect.top <= 56;
  }

  async function ensureWasmUi() {
    if (!needsWasmUi) return null;
    if (wasmUi) return wasmUi;
    if (!wasmUiPromise) {
      wasmUiPromise = loadWasmemuUi(uiWasmUrl)
        .then((ui) => {
          ui.init({
            slotCount: saveSlotCount,
            canOpenAnother: allow.openGame,
            canCloseGame: allow.closeGame,
            canImportSave: allow.batterySaves,
            canSwapDisc: allow.discSwap,
            showTouch: useWasmTouch,
            showSaves: allow.batterySaves,
            showControls: allow.controls,
            showStates: allow.saveStates,
            language: i18n.locale,
            touchMode: useWasmTouch ? touchMode : "off",
            touchOpacity,
            touchScale,
          });
          wasmUi = ui;
          return ui;
        })
        .catch((err) => {
          console.warn("wasmemu: failed to load wasmemu-ui.wasm:", err);
          wasmUiPromise = null;
          return null;
        });
    }
    return wasmUiPromise;
  }

  function stagePixels() {
    const rect = stage.getBoundingClientRect();
    const dpr = Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
    return {
      rect,
      dpr,
      w: Math.max(1, Math.round(rect.width * dpr)),
      h: Math.max(1, Math.round(rect.height * dpr)),
    };
  }

  function menuPixels() {
    const rect = stage.getBoundingClientRect();
    const rawDpr = Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
    const area = Math.max(1, rect.width * rect.height);
    // Keep software-rasterized menu backing store <= ~950k px so mobile touch scrolling stays 60fps
    // while passing the exact effective DPR to `MiniMenu` for crisp pixel-aware typography.
    const dpr = Math.max(1, Math.min(rawDpr, Math.sqrt(950000 / area)));
    return {
      rect,
      dpr,
      w: Math.max(1, Math.round(rect.width * dpr)),
      h: Math.max(1, Math.round(rect.height * dpr)),
    };
  }

  function squareAspect() {
    const [pw, ph] = lastPicSize;
    return pw > 0 && ph > 0 ? pw / ph : 4 / 3;
  }

  function syncUiMetrics() {
    if (!wasmUi) return;
    const { w, h, dpr } = menuPixels();
    const isTouch = typeof navigator !== "undefined" && (navigator.maxTouchPoints || 0) > 0;
    wasmUi.setMetrics(w, h, dpr, isTouch, true);
  }

  function syncControlsViewToUi() {
    if (!wasmUi || !coreHello) return;
    const defs = coreHello.buttons || [];
    const rows = defs.slice(0, 32).map((b, i) => ({
      name: b.name || `Button ${i + 1}`,
      pad: padMap[i] || b.pad || "",
      key: formatKeyCode(keyMap[i]),
    }));
    wasmUi.setControlsView(rows);
  }

  async function syncSlotsToUi() {
    if (!wasmUi || !currentGameKey) return;
    const existing = await storage.listStates(currentGameKey).catch(() => []);
    wasmUi.setSlots(
      existing.map((s) => ({
        slot: s.slot,
        savedAt: s.updatedAt || Date.now(),
      })),
    );
    for (const s of existing) {
      if (s.thumb) {
        const bytes = dataUrlToBytes(s.thumb);
        if (bytes) wasmUi.setSlotThumb(s.slot, bytes);
      }
    }
  }

  function refreshTouchOverlay(force = false) {
    if (!wasmUi || !useWasmTouch || !running) {
      touchCanvas.hidden = true;
      statsBadge.classList.remove("is-touch-active");
      return;
    }
    const { w, h } = stagePixels();
    wasmUi.updateTouchOverlay(touchCanvas, w, h, lastAspect, squareAspect(), menuOpen, force);
    statsBadge.classList.toggle("is-touch-active", !touchCanvas.hidden);
  }

  function renderWasmMenu(force = false) {
    if (!wasmUi || !useWasmMenu || !menuOpen) {
      menuCanvas.hidden = true;
      menuRenderPending = false;
      return;
    }
    const { w, h } = menuPixels();
    syncUiMetrics();
    menuCanvas.hidden = false;
    menuRenderPending = false;
    wasmUi.renderMenu(menuCanvas, w, h, force);
  }

  function scheduleMenuRender() {
    menuRenderPending = true;
  }

  function updateHudLabels() {
    const hideForWasmMenu = menuOpen && useWasmMenu;
    hud.hidden = !running || hudMode === "hidden" || hideForWasmMenu;
    hud.classList.toggle("is-pinned", hudMode === "always" || (menuOpen && !useWasmMenu));
    menuPill.textContent = i18n.t("hud.menu");
    const isFull = document.fullscreenElement === shell || document.fullscreenElement === container;
    fullPill.textContent = isFull ? i18n.t("hud.exitFullscreen") : i18n.t("hud.fullscreen");
    const backend = gpuActive && gpuPresenter ? gpuPresenter.backend.toUpperCase() : "2D";
    statsBadge.hidden = !showStats || !running || menuOpen;
    statsBadge.classList.toggle("is-touch-active", !touchCanvas.hidden);
    if (showStats && running) {
      statsBadge.textContent = i18n.t("hud.stats", {
        fps: lastStats.fps > 0 ? lastStats.fps.toFixed(1) : "--",
        backend,
      });
    }
  }

  function updateCoverIdle() {
    const meta = coreMeta(coreId);
    cover.hidden = false;
    coverBadge.textContent = `${i18n.t("cover.badge")} | ${coreId}`;
    coverTitle.textContent = i18n.t("cover.title", { system: meta.system });
    coverSub.textContent = i18n.t("cover.subtitle");
    coverHint.hidden = !meta.multiFile;
    coverHint.textContent = i18n.t("cover.multiFileHint");
    coverProgressWrap.hidden = true;
    const hasFixedGame = Boolean(options.game || options.files);
    openBtn.textContent = meta.multiFile ? i18n.t("cover.openFiles") : i18n.t("cover.openGame");
    openBtn.hidden = hasFixedGame || !allow.openGame;
    startBtn.textContent = i18n.t("cover.play");
    startBtn.hidden = !hasFixedGame;
  }

  function showLoading(message, progress = 0.25) {
    cover.hidden = false;
    coverTitle.textContent = message;
    coverSub.textContent = "";
    coverHint.hidden = true;
    coverProgressWrap.hidden = false;
    coverProgressFill.style.width = `${Math.round(Math.max(5, Math.min(100, progress * 100)))}%`;
    openBtn.hidden = true;
    startBtn.hidden = true;
  }

  function showCoverError(message) {
    cover.hidden = false;
    coverTitle.textContent = i18n.t("toast.error", { message });
    coverSub.textContent = "";
    coverHint.hidden = true;
    coverProgressWrap.hidden = true;
    openBtn.hidden = false;
    openBtn.textContent = i18n.t("cover.openGame");
    startBtn.hidden = true;
  }

  function layoutCanvases() {
    const { rect, dpr, w: swPx, h: shPx } = stagePixels();
    const sw = Math.max(1, rect.width);
    const sh = Math.max(1, rect.height);
    const [pw, ph] = lastPicSize;

    // When WASM touch controls are active (especially Bezel mode), let `wasmemu-ui.wasm`
    // compute exact game_bounds so the canvas sits cleanly above/between bezel controls.
    if (wasmUi && useWasmTouch && running) {
      const placed = wasmUi.placeGame(swPx, shPx, pw, ph, lastAspect, squareAspect(), menuOpen);
      if (Array.isArray(placed) && placed.length === 4 && placed[2] > 0 && placed[3] > 0) {
        const lx = placed[0] / dpr;
        const ty = placed[1] / dpr;
        const cw = placed[2] / dpr;
        const ch = placed[3] / dpr;
        for (const c of [canvas2d, canvasGpu]) {
          c.style.position = "absolute";
          c.style.left = `${Math.round(lx)}px`;
          c.style.top = `${Math.round(ty)}px`;
          c.style.width = `${Math.max(1, Math.round(cw))}px`;
          c.style.height = `${Math.max(1, Math.round(ch))}px`;
          c.classList.toggle("is-smooth", smoothScaling);
        }
        if (gpuActive && gpuPresenter) {
          gpuPresenter.resize(placed[2], placed[3]);
          worker?.postMessage({ type: "viewport", width: placed[2], height: placed[3] });
        }
        refreshTouchOverlay(true);
        if (menuOpen) renderWasmMenu(true);
        return;
      }
    }

    let targetAspect = lastAspect > 0 ? lastAspect : pw / Math.max(1, ph);
    if (aspectMode === "4:3") targetAspect = 4 / 3;
    else if (aspectMode === "16:9") targetAspect = 16 / 9;
    else if (aspectMode === "stretch") targetAspect = sw / sh;

    let w = sw;
    let h = sw / targetAspect;
    if (h > sh) {
      h = sh;
      w = sh * targetAspect;
    }
    if (integerScale && !gpuActive && pw > 0 && ph > 0) {
      const factor = Math.max(1, Math.floor(Math.min(sw / pw, sh / ph)));
      w = pw * factor;
      h = ph * factor;
    }
    const lx = (sw - w) * 0.5;
    // In portrait mode, bump the screen up toward the top (matching the native mobile frontend)
    // to leave comfortable space below for touch controls.
    const ty = sh > sw ? Math.min(8, Math.max(0, (sh - h) * 0.5)) : (sh - h) * 0.5;
    for (const c of [canvas2d, canvasGpu]) {
      c.style.position = "absolute";
      c.style.left = `${Math.round(lx)}px`;
      c.style.top = `${Math.round(ty)}px`;
      c.style.width = `${Math.max(1, Math.round(w))}px`;
      c.style.height = `${Math.max(1, Math.round(h))}px`;
      c.classList.toggle("is-smooth", smoothScaling);
    }

    if (gpuActive && gpuPresenter) {
      const rw = Math.max(1, Math.round(w * dpr));
      const rh = Math.max(1, Math.round(h * dpr));
      gpuPresenter.resize(rw, rh);
      worker?.postMessage({ type: "viewport", width: rw, height: rh });
    }
    if (menuOpen) renderWasmMenu(true);
  }

  const resizeObserver = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(() => layoutCanvases())
    : null;
  resizeObserver?.observe(stage);

  async function ensureAudio(desiredRate = activeSoundRate) {
    const targetRate = Math.round(desiredRate || 48000);
    if (audioPlayer && audioCtx) {
      if (Math.abs(audioCtx.sampleRate - targetRate) > 100 && targetRate >= 8000 && targetRate <= 96000) {
        audioPlayer.close();
        audioPlayer = null;
        await audioCtx.close().catch(() => {});
        audioCtx = null;
      } else {
        if (audioCtx.state === "suspended") {
          try {
            await audioCtx.resume();
          } catch {
            // wait for gesture
          }
        }
        if (audioCtx.state === "running") banner.hidden = true;
        return;
      }
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      try {
        audioCtx = new Ctx({ sampleRate: targetRate, latencyHint: "interactive" });
      } catch {
        audioCtx = new Ctx({ latencyHint: "interactive" });
      }
      audioPlayer = await createAudioPlayer(audioCtx, {
        volume: audioMuted ? 0 : volume,
        targetMs: 75,
        primeMs: 40,
        maxRateAdjust: 0.015,
      });
      if (audioCtx.state === "suspended") {
        banner.textContent = i18n.t("cover.audioUnlock");
        banner.hidden = false;
      }
    } catch {
      audioPlayer = null;
    }
  }

  async function unlockAudioFromGesture() {
    if (!running && !audioCtx) return;
    await ensureAudio(activeSoundRate);
    if (audioCtx && audioCtx.state === "suspended") {
      try {
        await audioCtx.resume();
      } catch {
        // ignore
      }
    }
    if (audioCtx && audioCtx.state === "running") banner.hidden = true;
  }

  async function captureThumbnailDataUrl(mime = "image/png") {
    try {
      if (gpuActive && gpuPresenter && typeof gpuPresenter.captureCanvas === "function") {
        const snap = gpuPresenter.captureCanvas(320);
        if (snap && typeof snap.toDataURL === "function") return snap.toDataURL(mime);
      }
      const thumb = document.createElement("canvas");
      const maxW = 240;
      const scale = Math.min(1, maxW / Math.max(1, canvas2d.width));
      thumb.width = Math.max(1, Math.round(canvas2d.width * scale));
      thumb.height = Math.max(1, Math.round(canvas2d.height * scale));
      const tctx = thumb.getContext("2d");
      tctx.drawImage(canvas2d, 0, 0, thumb.width, thumb.height);
      return thumb.toDataURL(mime);
    } catch {
      return null;
    }
  }

  async function ensureGpuReady(assets) {
    if (assets.gpuUrl && !loadedGpuPlugins.has(assets.gpuUrl)) {
      const mod = await import(assets.gpuUrl);
      if (typeof mod.register === "function") mod.register(registerGpuRenderer);
      loadedGpuPlugins.add(assets.gpuUrl);
    }
    if (!gpuPresenter) {
      gpuPresenter = await createGpuPresenter(canvasGpu, {
        prefer: options.gpuBackend || "auto",
        onFeedback(format, bytes) {
          if (!worker || !bytes) return;
          const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
          worker.postMessage({ type: "gpu_feedback", format, bytes: copy.buffer }, [copy.buffer]);
        },
      });
    }
    if (!gpuPresenter) {
      gpuFormats = [];
      if (assets.requiresGpu) {
        throw new Error(i18n.t("cover.requiresGpu", { core: assets.coreId }));
      }
      return;
    }
    gpuFormats = registeredGpuFormats(gpuPresenter.backend);
  }

  async function persistCorePrefs() {
    if (!persistPrefs) return;
    await storage.savePrefs(`core:${coreId}`, {
      settings: coreSettings,
      keyMap,
      padMap,
      touchMode,
      touchOpacity,
      touchScale,
      touchLayoutText: savedTouchLayoutText,
      aspect: aspectMode,
      integerScale,
      smoothScaling,
      language: i18n.locale,
    }).catch(() => {});
  }

  function applyWasmUiActions() {
    if (!wasmUi) return;
    const actions = wasmUi.takeActions();
    if (!actions.length) return;
    for (const act of actions) {
      switch (act.action) {
        case "set":
          if (act.owner === "app") {
            if (act.id === "aspect") {
              const v = String(act.value || "").toLowerCase();
              aspectMode = v === "console" || v === "4:3" || v === "16:9" || v === "stretch" ? v : "console";
              layoutCanvases();
            } else if (act.id === "integer_scale") {
              integerScale = Boolean(act.value);
              layoutCanvases();
            } else if (act.id === "fullscreen") {
              if (act.value) shell.requestFullscreen?.();
              else if (document.fullscreenElement) document.exitFullscreen?.();
            } else if (act.id === "show_fps") {
              showStats = Boolean(act.value);
              updateHudLabels();
            } else if (act.id === "volume") {
              volume = Math.max(0, Math.min(1, Number(act.value) / 100));
              if (audioPlayer && !audioMuted) audioPlayer.setVolume(volume);
            }
          } else {
            coreSettings[act.id] = act.value;
            worker?.postMessage({ type: "set_setting", setting: act.id, value: act.value });
          }
          persistCorePrefs();
          break;
        case "save_slot":
          pendingStateSaveSlot = act.slot ?? 0;
          worker?.postMessage({ type: "save_state", slot: pendingStateSaveSlot });
          break;
        case "load_slot":
          storage.loadState(currentGameKey, act.slot ?? 0).then((data) => {
            if (data && worker) {
              audioPlayer?.clear();
              const copy = data.slice();
              worker.postMessage({ type: "load_state", slot: act.slot ?? 0, bytes: copy.buffer }, [copy.buffer]);
            }
          });
          break;
        case "delete_slot":
          storage.deleteState(currentGameKey, act.slot ?? 0).then(() => {
            wasmUi?.setSlotThumb(act.slot ?? 0, null);
            syncSlotsToUi().then(() => renderWasmMenu(true));
          });
          break;
        case "reset":
          audioPlayer?.clear();
          worker?.postMessage({ type: "reset", hard: Boolean(act.hard) });
          break;
        case "screenshot":
          captureThumbnailDataUrl("image/png").then(async (url) => {
            if (!url) return;
            const resp = await fetch(url);
            downloadBlob(await resp.blob(), `${currentGameName || coreId}-shot.png`, "image/png");
            showToast(i18n.t("toast.screenshotSaved"));
          });
          break;
        case "export_save":
          worker?.postMessage({ type: "export_save" });
          break;
        case "import_save":
          saveImportInput.click();
          break;
        case "swap_disc":
          discInput.click();
          break;
        case "open_another":
          fileInput.click();
          break;
        case "close_game":
          closeGame();
          break;
        case "rebind_key":
          if (typeof act.control === "number" && act.key) {
            keyMap[act.control] = act.key;
            syncControlsViewToUi();
            persistCorePrefs();
          }
          break;
        case "rebind_pad":
          if (typeof act.control === "number" && act.pad) {
            padMap[act.control] = act.pad;
            syncControlsViewToUi();
            persistCorePrefs();
          }
          break;
        case "reset_controls":
          keyMap = buildDefaultKeyMap(coreHello?.buttons || []);
          padMap = buildDefaultPadMap(coreHello?.buttons || []);
          syncControlsViewToUi();
          persistCorePrefs();
          break;
        case "touch_mode":
          touchMode = act.mode || "auto";
          layoutCanvases();
          refreshTouchOverlay(true);
          persistCorePrefs();
          break;
        case "touch_layout":
          savedTouchLayoutText = act.text || "";
          if (typeof act.opacity === "number") touchOpacity = act.opacity;
          if (typeof act.scale === "number") touchScale = act.scale;
          layoutCanvases();
          refreshTouchOverlay(true);
          persistCorePrefs();
          break;
        case "locale":
          if (act.language) {
            i18n.setLocale(act.language).then(() => {
              updateHudLabels();
              persistCorePrefs();
              renderWasmMenu(true);
            });
          }
          break;
        default:
          break;
      }
    }
  }

  function ensureWorker() {
    if (worker) return worker;
    const created = createModuleWorker(workerUrl);
    worker = created.worker;
    revokeWorkerBlob = created.revoke;
    worker.onmessage = async (ev) => {
      if (destroyed) return;
      const msg = ev.data || {};
      if (msg.type === "hello") {
        coreHello = msg.hello;
        coreReadsFiles = Boolean(msg.readsFiles);
        const exts = Array.isArray(coreHello?.emulator?.files)
          ? coreHello.emulator.files.map((ext) => `.${String(ext).replace(/^\./, "")}`)
          : [];
        if (exts.length && !coreReadsFiles && !coreMeta(coreId).multiFile) {
          fileInput.accept = exts.join(",");
        } else {
          fileInput.removeAttribute("accept");
        }

        const savedPrefs = persistPrefs ? await storage.loadPrefs(`core:${coreId}`) : {};
        coreSettings = { ...(savedPrefs.settings || {}), ...(options.settings || {}) };
        keyMap = { ...buildDefaultKeyMap(coreHello.buttons), ...(savedPrefs.keyMap || {}), ...(options.keyMap || {}) };
        padMap = { ...buildDefaultPadMap(coreHello.buttons), ...(savedPrefs.padMap || {}) };
        if (savedPrefs.touchMode && !options.touch) touchMode = savedPrefs.touchMode;
        if (savedPrefs.touchOpacity && options.touchOpacity === undefined) touchOpacity = savedPrefs.touchOpacity;
        if (savedPrefs.touchScale && options.touchScale === undefined) touchScale = savedPrefs.touchScale;
        if (typeof savedPrefs.touchLayoutText === "string") savedTouchLayoutText = savedPrefs.touchLayoutText;
        if (savedPrefs.aspect && !options.aspect) aspectMode = savedPrefs.aspect;
        if (savedPrefs.integerScale !== undefined && options.integerScale === undefined) integerScale = Boolean(savedPrefs.integerScale);
        if (savedPrefs.smoothScaling !== undefined && options.smoothScaling === undefined) smoothScaling = Boolean(savedPrefs.smoothScaling);
        if (savedPrefs.language && !options.language) {
          await i18n.setLocale(savedPrefs.language);
          wasmUi?.setLocale(i18n.locale);
        }
        emitEvent("coreLoaded", { coreId, hello: coreHello });
        if (pendingFileSource) {
          const src = pendingFileSource;
          pendingFileSource = null;
          await startSessionWithSource(src);
        }
      } else if (msg.type === "ready") {
        running = true;
        paused = false;
        activeSoundRate = msg.soundRate > 0 ? msg.soundRate : 48000;
        gpuActive = Boolean(msg.gpuPacketMode && gpuPresenter);
        canvasGpu.hidden = !gpuActive;
        canvas2d.hidden = gpuActive;
        cover.hidden = true;
        if (msg.settings) {
          for (const s of msg.settings) {
            if (s.value !== undefined) coreSettings[s.id] = s.value;
          }
        }
        if (needsWasmUi) {
          const ui = await ensureWasmUi();
          if (destroyed || !running) return;
          if (ui && coreHello) {
            ui.setLocale(i18n.locale);
            syncUiMetrics();
            ui.openGame(
              coreHello,
              {
                title: currentGameName || coreId,
                id: currentGameKey || coreId,
                frameRate: msg.fps || 60,
                changesDiscs: Boolean(msg.info?.changes_discs || coreMeta(coreId).multiFile),
              },
              {
                ...coreSettings,
                aspect: aspectMode === "console" ? "Console" : aspectMode === "stretch" ? "Stretch" : aspectMode,
                integer_scale: integerScale,
                show_fps: showStats,
                volume: Math.round(volume * 100),
              },
            );
            ui.setTouchPrefs({
              mode: useWasmTouch ? touchMode : "off",
              opacity: touchOpacity,
              scale: touchScale,
              layoutText: savedTouchLayoutText,
            });
            ui.setInfo({
              controller: currentControllerHint,
              square: squareAspect(),
              saveBytes: Number(msg.saveBytes) || 0,
            });
            syncControlsViewToUi();
            await syncSlotsToUi();
            if (destroyed || !running) return;
          }
        }
        layoutCanvases();
        refreshTouchOverlay(true);
        updateHudLabels();
        const touchFirst = typeof navigator !== "undefined" && (navigator.maxTouchPoints || 0) > 0 && useWasmTouch && touchMode !== "off";
        if (touchFirst) hideHudNow();
        else pingHud(2200);
        shell.focus({ preventScroll: true });
        await ensureAudio(activeSoundRate);
        if (destroyed || !running) return;
        startInputLoop();
        emitEvent("ready", {
          coreId,
          game: currentGameName,
          hello: coreHello,
          backend: gpuActive && gpuPresenter ? gpuPresenter.backend : "2d",
          fps: msg.fps,
          soundRate: activeSoundRate,
        });
      } else if (msg.type === "controller") {
        currentControllerHint = msg.controller ?? null;
        if (wasmUi && useWasmTouch) {
          if (wasmUi.setInfo({ controller: currentControllerHint, square: squareAspect() })) {
            layoutCanvases();
            refreshTouchOverlay(true);
          }
        }
        emitEvent("controllerChange", { coreId, controller: currentControllerHint });
      } else if (msg.type === "frame") {
        if (gpuActive) {
          gpuActive = false;
          canvasGpu.hidden = true;
          canvas2d.hidden = false;
        }
        const { width, height, aspect, rgba, pcm, soundRate } = msg;
        if (soundRate > 0) activeSoundRate = soundRate;
        if (canvas2d.width !== width || canvas2d.height !== height) {
          canvas2d.width = width;
          canvas2d.height = height;
          lastPicSize = [width, height];
          lastAspect = aspect || width / Math.max(1, height);
          layoutCanvases();
        } else if (aspect && Math.abs(aspect - lastAspect) > 0.01) {
          lastAspect = aspect;
          layoutCanvases();
        }
        const img = new ImageData(new Uint8ClampedArray(rgba), width, height);
        ctx2d.putImageData(img, 0, 0);
        if (pcm && audioPlayer && !audioMuted) {
          const samples = new Int16Array(pcm);
          audioPlayer.push({ frames: samples.length >> 1, rate: activeSoundRate, pcm: samples });
        }
        worker.postMessage({ type: "shown" });
      } else if (msg.type === "gpu_frame") {
        const { format, width, height, aspect, packet, pcm, soundRate } = msg;
        if (soundRate > 0) activeSoundRate = soundRate;
        if (!gpuActive) {
          gpuActive = true;
          canvasGpu.hidden = false;
          canvas2d.hidden = true;
        }
        if (lastPicSize[0] !== width || lastPicSize[1] !== height || (aspect && Math.abs(aspect - lastAspect) > 0.01)) {
          lastPicSize = [width, height];
          lastAspect = aspect || width / Math.max(1, height);
          layoutCanvases();
        }
        if (gpuPresenter) {
          try {
            gpuPresenter.present({ format, width, height, bytes: new Uint8Array(packet) });
          } catch (err) {
            showToast(i18n.t("toast.error", { message: String(err?.message || err) }));
          }
        }
        if (pcm && audioPlayer && !audioMuted) {
          const samples = new Int16Array(pcm);
          audioPlayer.push({ frames: samples.length >> 1, rate: activeSoundRate, pcm: samples });
        }
        worker.postMessage({ type: "shown" });
      } else if (msg.type === "sound") {
        if (msg.soundRate > 0) activeSoundRate = msg.soundRate;
        if (msg.pcm && audioPlayer && !audioMuted) {
          const samples = new Int16Array(msg.pcm);
          audioPlayer.push({ frames: samples.length >> 1, rate: activeSoundRate, pcm: samples });
        }
      } else if (msg.type === "stats") {
        lastStats = msg;
        updateHudLabels();
      } else if (msg.type === "disc_wait") {
        if (msg.waiting) {
          banner.textContent = i18n.t("cover.discBuffering");
          banner.hidden = false;
        } else if (!audioCtx || audioCtx.state === "running") {
          banner.hidden = true;
        }
      } else if (msg.type === "save") {
        const bytes = new Uint8Array(msg.bytes);
        if (msg.kind === "battery") {
          await storage.saveSave(currentGameKey, bytes);
          wasmUi?.setInfo({ saveBytes: bytes.byteLength });
          if (msg.note === "manual") showToast(i18n.t("toast.batterySaved"));
          emitEvent("save", { kind: "battery", gameKey: currentGameKey, bytes });
        } else if (msg.kind === "card") {
          await storage.saveCard(currentGameKey, msg.port || 0, bytes);
          emitEvent("save", { kind: "card", port: msg.port || 0, gameKey: currentGameKey, bytes });
        } else if (msg.kind === "state") {
          const slot = msg.slot ?? pendingStateSaveSlot;
          const thumb = await captureThumbnailDataUrl("image/png");
          await storage.saveState(currentGameKey, slot, bytes, { thumb });
          showToast(i18n.t("toast.savedSlot", { slot: slot + 1 }));
          emitEvent("save", { kind: "state", slot, gameKey: currentGameKey, bytes });
          if (wasmUi) {
            await syncSlotsToUi();
            if (menuOpen) renderWasmMenu(true);
          }
        }
      } else if (msg.type === "export") {
        if (msg.bytes) {
          downloadBlob(new Uint8Array(msg.bytes), `${currentGameName || coreId}.sav`);
        } else {
          showToast(i18n.t("toast.saveExportEmpty"));
        }
      } else if (msg.type === "save_imported") {
        if (msg.ok) showToast(i18n.t("toast.saveImported"));
        else showToast(i18n.t("toast.error", { message: msg.error || "invalid save" }));
      } else if (msg.type === "state_loaded") {
        if (msg.ok) {
          showToast(i18n.t("toast.loadedSlot", { slot: (msg.slot ?? 0) + 1 }));
          setMenuOpen(false);
        } else {
          showToast(i18n.t("toast.error", { message: msg.error || "load failed" }));
        }
      } else if (msg.type === "state_save_error") {
        showToast(i18n.t("toast.error", { message: msg.error || "save failed" }));
      } else if (msg.type === "setting_applied") {
        if (msg.error) showToast(i18n.t("toast.error", { message: msg.error }));
        else if (msg.waits) showToast(i18n.t("toast.settingRestart"));
      } else if (msg.type === "disc") {
        if (msg.error) showToast(i18n.t("toast.error", { message: msg.error }));
        else showToast(i18n.t("toast.discSwapped", { name: msg.name || "disc" }));
      } else if (msg.type === "error") {
        running = false;
        showCoverError(msg.message || "Unknown error");
        emitEvent("error", { message: msg.message || "Unknown error" });
      }
    };
    return worker;
  }

  async function ensureCoreLoaded(nextCore = null) {
    if (nextCore) {
      const resolved = resolveCoreId(nextCore);
      if (resolved) coreId = resolved;
    }
    if (coreHello && coreAssets && coreAssets.coreId === coreId) return;
    showLoading(i18n.t("cover.loadingCore", { core: coreId }), 0.25);
    coreAssets = await resolveCoreAssets({
      core: coreId,
      dataUrl: dataUrl.href,
      channel: options.channel || "stable",
      wasmUrl: options.wasmUrl || null,
      gpuUrl: options.gpuUrl || null,
      metaUrl: options.metaUrl || null,
    });
    coreId = coreAssets.coreId;
    await ensureGpuReady(coreAssets);
    if (needsWasmUi) ensureWasmUi();
    const w = ensureWorker();
    w.postMessage({ type: "load", coreUrl: coreAssets.wasmUrl });
    await new Promise((resolve, reject) => {
      const onHello = () => {
        off("coreLoaded", onHello);
        off("error", onErr);
        resolve();
      };
      const onErr = (err) => {
        off("coreLoaded", onHello);
        off("error", onErr);
        reject(new Error(err.message));
      };
      on("coreLoaded", onHello);
      on("error", onErr);
    });
  }

  async function prepareFilesFromHostSpec(inputGame, inputFiles) {
    if (Array.isArray(inputFiles) && inputFiles.length > 0) {
      const resolved = [];
      const companions = {};
      for (const item of inputFiles) {
        if (item instanceof File || item instanceof Blob) {
          const name = item.name || "file.bin";
          const bytes = new Uint8Array(await item.arrayBuffer());
          if (isCompanionName(name)) companions[name] = bytes;
          else resolved.push({ name, bytes, size: bytes.byteLength });
        } else if (typeof item === "string") {
          const url = new URL(item, location.href).href;
          const name = decodeURIComponent(url.split("/").pop()?.split("?")[0] || "file.bin");
          const probe = await resolveRemoteFileSize(url).catch(() => ({ size: 0, ranges: false }));
          if (probe.ranges && probe.size > 0 && coreReadsFiles && !isCompanionName(name)) {
            resolved.push({ name, url, size: probe.size });
          } else {
            const resp = await fetch(url);
            if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching ${name}`);
            const bytes = new Uint8Array(await resp.arrayBuffer());
            if (isCompanionName(name)) companions[name] = bytes;
            else resolved.push({ name, bytes, size: bytes.byteLength });
          }
        } else if (item && typeof item === "object") {
          const name = item.name || (item.url ? decodeURIComponent(String(item.url).split("/").pop().split("?")[0]) : "file.bin");
          if (item.bytes) {
            const bytes = item.bytes instanceof Uint8Array ? item.bytes : new Uint8Array(item.bytes);
            if (isCompanionName(name)) companions[name] = bytes;
            else resolved.push({ name, bytes, size: bytes.byteLength });
          } else if (item.url) {
            const url = new URL(item.url, location.href).href;
            let size = Number(item.size || 0);
            let ranges = Boolean(item.size && item.stream !== false);
            if (!size) {
              const probe = await resolveRemoteFileSize(url).catch(() => ({ size: 0, ranges: false }));
              size = probe.size;
              ranges = probe.ranges;
            }
            if (ranges && size > 0 && coreReadsFiles && !isCompanionName(name)) {
              resolved.push({ name, url, size });
            } else {
              const resp = await fetch(url);
              if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching ${name}`);
              const bytes = new Uint8Array(await resp.arrayBuffer());
              if (isCompanionName(name)) companions[name] = bytes;
              else resolved.push({ name, bytes, size: bytes.byteLength });
            }
          }
        }
      }
      const primary = pickPrimaryFile(resolved);
      if (!primary) throw new Error("No readable game file provided");
      return {
        name: primary.name,
        files: resolved,
        bytes: primary.bytes || null,
        isDisc: resolved.length > 1 || isDiscDescriptorName(primary.name),
        companionFiles: Object.keys(companions).length ? companions : null,
      };
    }

    if (inputGame instanceof File || inputGame instanceof Blob) {
      const name = inputGame.name || options.gameName || "game";
      const bytes = new Uint8Array(await inputGame.arrayBuffer());
      return { name, bytes, isDisc: isDiscDescriptorName(name), files: null, companionFiles: null };
    }
    if (inputGame instanceof ArrayBuffer || ArrayBuffer.isView(inputGame)) {
      const bytes = inputGame instanceof Uint8Array
        ? inputGame
        : new Uint8Array(inputGame.buffer || inputGame, inputGame.byteOffset || 0, inputGame.byteLength);
      const name = options.gameName || "game";
      return { name, bytes, isDisc: isDiscDescriptorName(name), files: null, companionFiles: null };
    }
    if (typeof inputGame === "string") {
      const url = new URL(inputGame, location.href).href;
      const name = options.gameName || decodeURIComponent(url.split("/").pop()?.split("?")[0] || "game");
      const isDisc = isDiscDescriptorName(name);
      if (isDisc && coreReadsFiles) {
        const probe = await resolveRemoteFileSize(url).catch(() => ({ size: 0, ranges: false }));
        if (probe.ranges && probe.size > 0) {
          return { name, files: [{ name, url, size: probe.size }], bytes: null, isDisc: true, companionFiles: null };
        }
      }
      showLoading(i18n.t("cover.loadingGame", { name }), 0.6);
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching ${name}`);
      const bytes = new Uint8Array(await resp.arrayBuffer());
      return { name, bytes, isDisc, files: null, companionFiles: null };
    }
    throw new Error("No game source provided");
  }

  async function startSessionWithSource(source) {
    currentGameName = source.name || "game";
    currentGameKey = options.gameId || `${coreId}:${simpleHash(currentGameName)}`;
    currentControllerHint = null;
    showLoading(i18n.t("cover.starting"), 0.85);

    const saveBytes = await storage.loadSave(currentGameKey).catch(() => null);
    const cards = {};
    for (let port = 0; port < 2; port++) {
      const card = await storage.loadCard(currentGameKey, port).catch(() => null);
      if (card && card.byteLength > 0) cards[port] = card.slice().buffer;
    }

    const { w: vpW, h: vpH } = stagePixels();
    const transfers = [];
    const wireSource = { name: source.name, isDisc: Boolean(source.isDisc) };
    if (source.files) {
      wireSource.files = source.files.map((f) => {
        if (f.bytes) {
          const copy = f.bytes.slice();
          transfers.push(copy.buffer);
          return { name: f.name, size: copy.byteLength, bytes: copy };
        }
        return { name: f.name, size: f.size, url: f.url };
      });
    } else if (source.bytes) {
      const copy = source.bytes.slice();
      transfers.push(copy.buffer);
      wireSource.bytes = copy;
    }

    let companionFiles = undefined;
    if (source.companionFiles || options.companionFiles) {
      companionFiles = {};
      for (const [fname, raw] of Object.entries({ ...(options.companionFiles || {}), ...(source.companionFiles || {}) })) {
        const bytes = raw instanceof Uint8Array ? raw.slice() : new Uint8Array(raw);
        companionFiles[fname] = bytes;
        transfers.push(bytes.buffer);
      }
    }

    const saveBuf = saveBytes ? saveBytes.slice().buffer : null;
    if (saveBuf) transfers.push(saveBuf);
    for (const buf of Object.values(cards)) transfers.push(buf);

    worker.postMessage(
      {
        type: "start",
        name: currentGameName,
        source: wireSource,
        companionFiles,
        coreSettings,
        gpuFormats,
        viewport: [vpW, vpH],
        saveBytes: saveBuf,
        cards,
      },
      transfers,
    );
  }

  async function loadGame(gameOrFiles, loadOpts = {}) {
    try {
      await ensureCoreLoaded(loadOpts.core || null);
      const isList = Array.isArray(gameOrFiles) || (typeof FileList !== "undefined" && gameOrFiles instanceof FileList);
      const source = isList
        ? await prepareFilesFromHostSpec(null, Array.from(gameOrFiles))
        : await prepareFilesFromHostSpec(gameOrFiles, loadOpts.files || null);
      await startSessionWithSource(source);
    } catch (err) {
      showCoverError(String(err?.message || err));
      emitEvent("error", { message: String(err?.message || err) });
    }
  }

  function closeGame() {
    const closedGame = currentGameName;
    running = false;
    paused = false;
    fastForward = false;
    menuOpen = false;
    resetMenuInteraction();
    currentControllerHint = null;
    heldKeys.clear();
    externalInput = { buttons: 0, axes: [0, 0, 0, 0], triggers: [0, 0] };
    navRepeater.reset();
    audioPlayer?.clear();
    wasmUi?.touchClear();
    wasmUi?.closeGame();
    touchCanvas.hidden = true;
    menuCanvas.hidden = true;
    try {
      worker?.postMessage({ type: "stop" });
    } catch {
      // ignore stop errors
    }
    ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
    canvasGpu.hidden = true;
    canvas2d.hidden = false;
    gpuActive = false;
    banner.hidden = true;
    currentGameName = "";
    currentGameKey = "";
    lastStats = { fps: 0, stepMs: 0, memoryBytes: 0 };
    updateHudLabels();
    updateCoverIdle();
    emitEvent("close", { coreId, game: closedGame });
  }

  function setMenuOpen(open) {
    if (!running && open) return;
    menuOpen = Boolean(open);
    paused = menuOpen;
    if (paused) audioPlayer?.clear();
    worker?.postMessage({ type: "pause", paused });
    if (menuOpen) {
      heldKeys.clear();
      navRepeater.reset();
      wasmUi?.touchClear();
    } else {
      resetMenuInteraction();
    }

    if (!useWasmMenu) {
      menuCanvas.hidden = true;
      refreshTouchOverlay(true);
      layoutCanvases();
      updateHudLabels();
      if (!menuOpen) {
        shell.focus({ preventScroll: true });
        hideHudNow();
      }
      emitEvent("menuToggle", {
        open: menuOpen,
        coreId,
        hello: coreHello,
        settings: { ...coreSettings },
        backend: gpuActive && gpuPresenter ? gpuPresenter.backend : "2d",
        stats: { ...lastStats },
      });
      emitEvent(menuOpen ? "menuOpen" : "menuClose", { tab: "custom", custom: true });
      return;
    }

    if (wasmUi) {
      wasmUi.setMenuOpen(menuOpen);
      if (menuOpen) {
        syncControlsViewToUi();
        syncSlotsToUi().then(() => renderWasmMenu(true));
        renderWasmMenu(true);
      } else {
        menuCanvas.hidden = true;
      }
    }
    refreshTouchOverlay(true);
    layoutCanvases();
    updateHudLabels();
    if (!menuOpen) {
      shell.focus({ preventScroll: true });
      hideHudNow();
    }
    emitEvent("menuToggle", {
      open: menuOpen,
      coreId,
      hello: coreHello,
      settings: { ...coreSettings },
      backend: gpuActive && gpuPresenter ? gpuPresenter.backend : "2d",
      stats: { ...lastStats },
    });
    emitEvent(menuOpen ? "menuOpen" : "menuClose", { tab: "wasm", custom: false });
  }

  function computeKeyboardMask() {
    let mask = 0;
    for (const [bitStr, code] of Object.entries(keyMap)) {
      if (heldKeys.has(code)) mask |= 1 << Number(bitStr);
    }
    return mask >>> 0;
  }

  function startInputLoop() {
    if (rafId !== null) return;
    const frameLoop = (now) => {
      if (destroyed) return;
      rafId = requestAnimationFrame(frameLoop);

      const rawPads = typeof navigator !== "undefined" && typeof navigator.getGamepads === "function"
        ? navigator.getGamepads()
        : [];
      const activePads = [];
      for (let i = 0; i < (rawPads?.length || 0); i++) {
        const gp = rawPads[i];
        if (!gp || gp.connected === false) continue;
        activePads.push(sampleGamepad(gp, coreHello?.buttons, padMap));
      }

      const anyMenuChord = activePads.some((p) => p.menuChord);
      if (anyMenuChord && !prevMenuChord && running) {
        setMenuOpen(!menuOpen);
      }
      prevMenuChord = anyMenuChord;

      if (activePads.some((p) => p.active)) {
        if (wasmUi?.noteGamepad()) {
          layoutCanvases();
          refreshTouchOverlay(true);
        }
      }

      if (menuOpen) {
        if (useWasmMenu && wasmUi) {
          const ticked = wasmUi.menuTick(now);
          if (ticked || menuRenderPending) {
            renderWasmMenu(false);
          }
          if (activePads.length > 0) {
            if (wasmUi.isCapturingInput()) {
              const stdNames = [
                "south", "east", "west", "north", "l1", "r1", "l2", "r2",
                "select", "start", "l3", "r3", "up", "down", "left", "right", "guide",
              ];
              let heldMask = 0;
              for (let i = 0; i < (rawPads?.length || 0); i++) {
                const gp = rawPads[i];
                if (!gp || gp.connected === false || !gp.buttons) continue;
                for (let b = 0; b < Math.min(stdNames.length, gp.buttons.length); b++) {
                  if (gp.buttons[b]?.pressed) heldMask |= 1 << b;
                }
              }
              const newlyPressed = heldMask & ~prevCaptureButtons;
              prevCaptureButtons = heldMask;
              if (newlyPressed !== 0) {
                for (let b = 0; b < stdNames.length; b++) {
                  if (newlyPressed & (1 << b)) {
                    wasmUi.menuInputSource(true);
                    wasmUi.menuPadCapture(stdNames[b]);
                    applyWasmUiActions();
                    renderWasmMenu(true);
                    break;
                  }
                }
              }
              return;
            }
            prevCaptureButtons = 0;
            const mergedNav = {
              up: activePads.some((p) => p.nav.up),
              down: activePads.some((p) => p.nav.down),
              left: activePads.some((p) => p.nav.left),
              right: activePads.some((p) => p.nav.right),
              confirm: activePads.some((p) => p.nav.confirm),
              back: activePads.some((p) => p.nav.back),
              prevTab: activePads.some((p) => p.nav.prevTab),
              nextTab: activePads.some((p) => p.nav.nextTab),
            };
            const mapNav = {
              up: MENU_BUTTON.Up,
              down: MENU_BUTTON.Down,
              left: MENU_BUTTON.Left,
              right: MENU_BUTTON.Right,
              confirm: MENU_BUTTON.South,
              back: MENU_BUTTON.East,
              prevTab: MENU_BUTTON.L1,
              nextTab: MENU_BUTTON.R1,
            };
            for (const act of navRepeater.step(mergedNav, now)) {
              const code = mapNav[act];
              if (code !== undefined) {
                wasmUi.menuInputSource(true);
                const resume = wasmUi.menuPress(code);
                applyWasmUiActions();
                if (resume) setMenuOpen(false);
                else renderWasmMenu(false);
              }
            }
          }
        }
        return;
      }

      if (!running || !worker) return;

      const p0Pad = activePads[0] || { buttons: 0, axes: [0, 0, 0, 0], triggers: [0, 0] };
      let touchBtns = 0;
      let touchAxes = [0, 0, 0, 0];
      let touchTrigs = [0, 0];
      if (wasmUi && useWasmTouch) {
        const ti = wasmUi.getTouchInput(lastPicSize[0], lastPicSize[1]);
        touchBtns = ti.buttons >>> 0;
        touchAxes = ti.axes || [0, 0, 0, 0];
        touchTrigs = ti.triggers || [0, 0];
        if (ti.pointer) {
          if (ti.pointer.dot) {
            worker.postMessage({
              type: "pointer",
              dot: [
                ti.pointer.dot[0] / Math.max(1, lastPicSize[0]),
                ti.pointer.dot[1] / Math.max(1, lastPicSize[1]),
              ],
              buttons: [Boolean(ti.pointer.pressed), false],
            });
          } else {
            worker.postMessage({ type: "pointer", dot: [0, 0], buttons: [false, false] });
          }
        }
      }

      const p0Buttons = (computeKeyboardMask() | touchBtns | (externalInput.buttons >>> 0) | p0Pad.buttons) >>> 0;
      const p0Axes = [
        p0Pad.axes[0] || touchAxes[0] || externalInput.axes[0] || 0,
        p0Pad.axes[1] || touchAxes[1] || externalInput.axes[1] || 0,
        p0Pad.axes[2] || touchAxes[2] || externalInput.axes[2] || 0,
        p0Pad.axes[3] || touchAxes[3] || externalInput.axes[3] || 0,
      ];
      const p0Triggers = [
        Math.max(p0Pad.triggers[0] || 0, touchTrigs[0] || 0, externalInput.triggers[0] || 0),
        Math.max(p0Pad.triggers[1] || 0, touchTrigs[1] || 0, externalInput.triggers[1] || 0),
      ];
      worker.postMessage({
        type: "input",
        player: 0,
        buttons: p0Buttons,
        axes: p0Axes,
        triggers: p0Triggers,
      });

      for (let p = 1; p < activePads.length && p < 4; p++) {
        worker.postMessage({
          type: "input",
          player: p,
          buttons: activePads[p].buttons,
          axes: activePads[p].axes,
          triggers: activePads[p].triggers,
        });
      }
    };
    rafId = requestAnimationFrame(frameLoop);
  }

  // ---- Touch overlay pointer events (real forge_app::touch_controls in wasmemu-ui.wasm) ----

  function handleWasmTouchPointer(phase, ev) {
    if (!wasmUi || !useWasmTouch || !running || menuOpen) return false;
    if (ev.pointerType !== "touch" && touchMode !== "on") return false;
    const { rect, dpr, w, h } = stagePixels();
    const x = (ev.clientX - rect.left) * dpr;
    const y = (ev.clientY - rect.top) * dpr;
    const flags = wasmUi.touchEvent(phase, ev.pointerId | 0, x, y, w, h, lastAspect, squareAspect());
    if (flags & TOUCH_DISABLED) return false;
    ev.preventDefault();
    if (phase === 0) stage.setPointerCapture?.(ev.pointerId);
    if (flags & TOUCH_OPEN_MENU) {
      setMenuOpen(true);
      return true;
    }
    if (flags & TOUCH_LAYOUT_CHANGED) {
      layoutCanvases();
      refreshTouchOverlay(true);
    } else if (flags & TOUCH_INPUT_CHANGED) {
      refreshTouchOverlay(false);
    }
    return true;
  }

  stage.addEventListener("pointerdown", (ev) => {
    unlockAudioFromGesture();
    if (!menuOpen && handleWasmTouchPointer(0, ev)) {
      if (ev.pointerType === "touch") hideHudNow();
      return;
    }
    // Only reveal the auto-hiding top HUD on deliberate top-edge taps when touch controls are
    // not handling input; never pop it on random gameplay presses.
    if (!menuOpen && isInTopHudZone(ev)) {
      pingHud(2600);
    }
  });
  stage.addEventListener("pointermove", (ev) => {
    if (!menuOpen && (ev.pointerType === "touch" || (touchMode === "on" && ev.buttons !== 0))) {
      handleWasmTouchPointer(1, ev);
      return;
    }
    if (!menuOpen && ev.pointerType !== "touch" && isInTopHudZone(ev)) {
      pingHud(1400);
    }
  });
  stage.addEventListener("pointerup", (ev) => {
    if (!menuOpen && (ev.pointerType === "touch" || touchMode === "on")) {
      handleWasmTouchPointer(2, ev);
    }
  });
  stage.addEventListener("pointercancel", (ev) => {
    if (!menuOpen && (ev.pointerType === "touch" || touchMode === "on")) {
      handleWasmTouchPointer(3, ev);
    }
  });

  // ---- WASM Mini-Frontend Menu Canvas Events ----

  function menuCoords(ev) {
    const { rect, dpr } = menuPixels();
    return {
      x: (ev.clientX - rect.left) * dpr,
      y: (ev.clientY - rect.top) * dpr,
      dpr,
    };
  }

  menuCanvas.addEventListener("pointermove", (ev) => {
    if (!wasmUi || !menuOpen) return;
    const { x, y, dpr } = menuCoords(ev);
    if (menuDragging) {
      wasmUi.menuDrag(1, x, y);
      applyWasmUiActions();
      scheduleMenuRender();
      return;
    }
    if (ev.pointerType === "touch" && menuTouchStartY !== null) {
      const dy = menuTouchLastY - y;
      menuTouchLastY = y;
      if (Math.abs(y - menuTouchStartY) > 10 * dpr) menuTouchMoved = true;
      if (menuTouchMoved) {
        wasmUi.menuScroll(dy);
        scheduleMenuRender();
      }
      return;
    }
    const over = wasmUi.menuHover(true, x, y);
    menuCanvas.style.cursor = over ? "pointer" : "default";
    scheduleMenuRender();
  });

  menuCanvas.addEventListener("pointerleave", () => {
    if (!wasmUi || !menuOpen) return;
    wasmUi.menuHover(false, 0, 0);
    menuCanvas.style.cursor = "default";
    renderWasmMenu(false);
  });

  menuCanvas.addEventListener("pointerdown", (ev) => {
    if (!wasmUi || !menuOpen) return;
    ev.preventDefault();
    ev.stopPropagation();
    wasmUi.menuInputSource(false);
    const { x, y } = menuCoords(ev);
    if (ev.button === 2) {
      const resume = wasmUi.menuPoint(x, y, 2);
      applyWasmUiActions();
      if (resume) setMenuOpen(false);
      else renderWasmMenu(false);
      return;
    }
    if (ev.pointerType === "touch") {
      wasmUi.menuTouchDown();
      menuTouchStartY = y;
      menuTouchLastY = y;
      menuTouchMoved = false;
      menuCanvas.setPointerCapture?.(ev.pointerId);
      if (wasmUi.menuDrag(0, x, y)) {
        menuDragging = true;
        applyWasmUiActions();
        renderWasmMenu(false);
      }
      return;
    }
    if (wasmUi.menuDrag(0, x, y)) {
      menuDragging = true;
      menuCanvas.setPointerCapture?.(ev.pointerId);
      applyWasmUiActions();
      renderWasmMenu(false);
      return;
    }
    const resume = wasmUi.menuPoint(x, y, 0);
    applyWasmUiActions();
    if (resume) setMenuOpen(false);
    else renderWasmMenu(false);
  });

  const finishMenuTouch = (ev, cancelled) => {
    if (!wasmUi || !menuOpen) return;
    const { x, y } = menuCoords(ev);
    if (menuDragging) {
      menuDragging = false;
      wasmUi.menuDrag(2, x, y);
      applyWasmUiActions();
      renderWasmMenu(false);
      return;
    }
    if (ev.pointerType === "touch" && menuTouchStartY !== null) {
      const wasTap = !cancelled && !menuTouchMoved;
      menuTouchStartY = null;
      menuTouchLastY = null;
      menuTouchMoved = false;
      if (wasTap) {
        const resume = wasmUi.menuPoint(x, y, 1);
        applyWasmUiActions();
        if (resume) setMenuOpen(false);
        else renderWasmMenu(false);
      } else {
        wasmUi.menuScrollEnd();
        renderWasmMenu(false);
      }
    }
  };

  menuCanvas.addEventListener("pointerup", (ev) => finishMenuTouch(ev, false));
  menuCanvas.addEventListener("pointercancel", (ev) => finishMenuTouch(ev, true));

  menuCanvas.addEventListener("wheel", (ev) => {
    if (!wasmUi || !menuOpen) return;
    ev.preventDefault();
    const { dpr } = menuPixels();
    wasmUi.menuWheel(ev.deltaY * dpr);
    scheduleMenuRender();
  }, { passive: false });

  menuCanvas.addEventListener("contextmenu", (ev) => ev.preventDefault());

  // Direct pointer forwarding on game canvases (mouse lightgun / DS touchscreen)
  const forwardCanvasPointer = (canvas, ev, down) => {
    if (!running || menuOpen || !worker) return;
    if (ev.pointerType === "touch" && useWasmTouch) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    const leftDown = down !== null ? down : (ev.buttons & 1) !== 0;
    const rightDown = (ev.buttons & 2) !== 0;
    worker.postMessage({ type: "pointer", dot: [x, y], buttons: [leftDown, rightDown] });
  };
  for (const c of [canvas2d, canvasGpu]) {
    c.addEventListener("pointerdown", (ev) => {
      if (ev.pointerType === "touch" && useWasmTouch) return;
      c.setPointerCapture?.(ev.pointerId);
      forwardCanvasPointer(c, ev, true);
    });
    c.addEventListener("pointermove", (ev) => {
      if (ev.pointerType === "touch" && useWasmTouch) return;
      if (ev.buttons !== 0 || ev.pointerType === "mouse") forwardCanvasPointer(c, ev, null);
    });
    const endPtr = (ev) => {
      if (ev.pointerType === "touch" && useWasmTouch) return;
      forwardCanvasPointer(c, ev, false);
    };
    c.addEventListener("pointerup", endPtr);
    c.addEventListener("pointercancel", endPtr);
  }

  // ---- Keyboard Events ----

  shell.addEventListener("pointerleave", () => hideHudNow());
  shell.addEventListener("keydown", (ev) => {
    unlockAudioFromGesture();
    if (menuOpen && useWasmMenu && wasmUi?.isCapturingInput()) {
      ev.preventDefault();
      wasmUi.menuKeyCapture(ev.code);
      applyWasmUiActions();
      renderWasmMenu(true);
      return;
    }

    if (ev.code === "F1" && running) {
      ev.preventDefault();
      setMenuOpen(!menuOpen);
      return;
    }

    if (ev.code === "Escape" && running) {
      ev.preventDefault();
      if (menuOpen && useWasmMenu && wasmUi) {
        wasmUi.menuInputSource(false);
        const resume = wasmUi.menuPress(MENU_BUTTON.East);
        applyWasmUiActions();
        if (resume) setMenuOpen(false);
        else renderWasmMenu(false);
      } else {
        setMenuOpen(!menuOpen);
      }
      return;
    }

    if (menuOpen) {
      if (!useWasmMenu || !wasmUi) return;
      const keyMapMenu = {
        ArrowUp: MENU_BUTTON.Up,
        KeyW: MENU_BUTTON.Up,
        ArrowDown: MENU_BUTTON.Down,
        KeyS: MENU_BUTTON.Down,
        ArrowLeft: MENU_BUTTON.Left,
        KeyA: MENU_BUTTON.Left,
        ArrowRight: MENU_BUTTON.Right,
        KeyD: MENU_BUTTON.Right,
        Enter: MENU_BUTTON.South,
        NumpadEnter: MENU_BUTTON.South,
        KeyZ: MENU_BUTTON.South,
        Backspace: MENU_BUTTON.East,
        KeyX: MENU_BUTTON.East,
        KeyC: MENU_BUTTON.West,
        KeyV: MENU_BUTTON.North,
        BracketLeft: MENU_BUTTON.L1,
        BracketRight: MENU_BUTTON.R1,
        Space: MENU_BUTTON.Start,
      };
      const code = keyMapMenu[ev.code];
      if (code !== undefined) {
        ev.preventDefault();
        wasmUi.menuInputSource(false);
        const resume = wasmUi.menuPress(code);
        applyWasmUiActions();
        if (resume) setMenuOpen(false);
        else renderWasmMenu(false);
      }
      return;
    }

    if (Object.values(keyMap).includes(ev.code)) {
      ev.preventDefault();
      heldKeys.add(ev.code);
    }
  });

  shell.addEventListener("keyup", (ev) => {
    heldKeys.delete(ev.code);
  });

  shell.addEventListener("blur", () => {
    heldKeys.clear();
    wasmUi?.touchClear();
  });

  // Drag and drop ROMs
  shell.addEventListener("dragover", (ev) => {
    if (!allow.openGame) return;
    ev.preventDefault();
    cover.classList.add("is-dragover");
  });
  shell.addEventListener("dragleave", () => cover.classList.remove("is-dragover"));
  shell.addEventListener("drop", (ev) => {
    if (!allow.openGame) return;
    ev.preventDefault();
    cover.classList.remove("is-dragover");
    const files = Array.from(ev.dataTransfer?.files || []);
    if (files.length > 0) loadGame(files);
  });

  // HUD & cover buttons
  openBtn.addEventListener("click", () => fileInput.click());
  startBtn.addEventListener("click", () => {
    unlockAudioFromGesture();
    if (options.files) loadGame(options.files);
    else if (options.game) loadGame(options.game);
  });
  banner.addEventListener("click", () => unlockAudioFromGesture());
  menuPill.addEventListener("click", () => setMenuOpen(!menuOpen));
  fullPill.addEventListener("click", () => {
    if (document.fullscreenElement === shell || document.fullscreenElement === container) {
      document.exitFullscreen?.();
    } else {
      shell.requestFullscreen?.();
    }
  });
  const onFullscreenChange = () => {
    if (destroyed) return;
    layoutCanvases();
    updateHudLabels();
  };
  document.addEventListener("fullscreenchange", onFullscreenChange);

  fileInput.addEventListener("change", () => {
    const files = Array.from(fileInput.files || []);
    fileInput.value = "";
    if (files.length > 0) loadGame(files);
  });
  discInput.addEventListener("change", async () => {
    const files = Array.from(discInput.files || []);
    discInput.value = "";
    if (!files.length || !worker) return;
    const source = await prepareFilesFromHostSpec(null, files);
    worker.postMessage({ type: "insert_disc", source });
    setMenuOpen(false);
  });
  saveImportInput.addEventListener("change", async () => {
    const file = saveImportInput.files?.[0];
    saveImportInput.value = "";
    if (!file || !worker) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    worker.postMessage({ type: "import_save", bytes: bytes.buffer }, [bytes.buffer]);
  });

  function on(eventName, fn) {
    if (!listeners.has(eventName)) listeners.set(eventName, new Set());
    listeners.get(eventName).add(fn);
    return () => off(eventName, fn);
  }

  function off(eventName, fn) {
    listeners.get(eventName)?.delete(fn);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    resetMenuInteraction();
    document.removeEventListener("fullscreenchange", onFullscreenChange);
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (toastTimer) clearTimeout(toastTimer);
    if (hudIdleTimer) clearTimeout(hudIdleTimer);
    resizeObserver?.disconnect();
    wasmUi?.closeGame();
    try {
      worker?.postMessage({ type: "stop" });
      worker?.terminate();
    } catch {
      // ignore
    }
    revokeWorkerBlob?.();
    gpuPresenter?.destroy();
    audioPlayer?.close();
    audioCtx?.close().catch(() => {});
    shadow.replaceChildren();
  }

  updateHudLabels();
  updateCoverIdle();

  if ((options.game || options.files) && options.autostart) {
    loadGame(options.files || options.game);
  }

  return {
    get coreId() {
      return coreId;
    },
    get running() {
      return running;
    },
    get menuOpen() {
      return menuOpen;
    },
    getHello: () => coreHello,
    getController: () => currentControllerHint,
    getSettings: () => ({ ...coreSettings }),
    resetSettings: () => {
      coreSettings = {};
      for (const s of coreHello?.settings || []) {
        if (s.owner === "app") continue;
        coreSettings[s.id] = s.default;
        worker?.postMessage({ type: "set_setting", setting: s.id, value: s.default });
      }
      persistCorePrefs();
    },
    getDisplay: () => ({
      aspect: aspectMode,
      integerScale,
      smoothScaling,
      showStats,
      volume,
      muted: audioMuted,
      fastForward,
      fullscreen: document.fullscreenElement === shell || document.fullscreenElement === container,
    }),
    setDisplay: (next = {}) => {
      if (next.aspect !== undefined) aspectMode = next.aspect;
      if (next.integerScale !== undefined) integerScale = Boolean(next.integerScale);
      if (next.smoothScaling !== undefined) smoothScaling = Boolean(next.smoothScaling);
      if (next.showStats !== undefined) showStats = Boolean(next.showStats);
      if (next.volume !== undefined) {
        volume = Math.max(0, Math.min(1, Number(next.volume)));
        if (audioPlayer && !audioMuted) audioPlayer.setVolume(volume);
      }
      if (next.muted !== undefined) {
        audioMuted = Boolean(next.muted);
        if (audioPlayer) audioPlayer.setVolume(audioMuted ? 0 : volume);
      }
      if (next.fastForward !== undefined) {
        fastForward = Boolean(next.fastForward);
        worker?.postMessage({ type: "fast_forward", on: fastForward });
      }
      layoutCanvases();
      updateHudLabels();
      persistCorePrefs();
    },
    getTouch: () => ({
      mode: useWasmTouch ? touchMode : "off",
      opacity: touchOpacity,
      scale: touchScale,
    }),
    setTouch: (next = {}) => {
      if (next.mode !== undefined) touchMode = next.mode === "none" ? "off" : next.mode;
      if (next.opacity !== undefined) touchOpacity = Math.max(0.2, Math.min(1, Number(next.opacity)));
      if (next.scale !== undefined) touchScale = Math.max(0.6, Math.min(1.4, Number(next.scale)));
      if (wasmUi && useWasmTouch) {
        wasmUi.setTouchPrefs({ mode: touchMode, opacity: touchOpacity, scale: touchScale });
        layoutCanvases();
        refreshTouchOverlay(true);
      }
      persistCorePrefs();
    },
    setExternalInput: (next = {}) => {
      externalInput = {
        buttons: (next.buttons >>> 0) || 0,
        axes: Array.isArray(next.axes) ? next.axes.slice(0, 4) : [0, 0, 0, 0],
        triggers: Array.isArray(next.triggers) ? next.triggers.slice(0, 2) : [0, 0],
      };
    },
    setPointer: (dot, buttons = [false, false]) => {
      if (!worker || !running) return;
      worker.postMessage({
        type: "pointer",
        dot: Array.isArray(dot) ? dot : [0, 0],
        buttons: [Boolean(buttons?.[0]), Boolean(buttons?.[1])],
      });
    },
    getKeyMap: () => ({ ...keyMap }),
    setKeyMap: (nextMap) => {
      keyMap = { ...nextMap };
      syncControlsViewToUi();
      persistCorePrefs();
    },
    setFullscreen: (on) => {
      if (on) return shell.requestFullscreen?.();
      if (document.fullscreenElement === shell || document.fullscreenElement === container) {
        return document.exitFullscreen?.();
      }
      return undefined;
    },
    screenshot: () => captureThumbnailDataUrl("image/png"),
    swapDisc: async (files) => {
      if (!worker) return;
      const source = await prepareFilesFromHostSpec(null, Array.isArray(files) ? files : [files]);
      worker.postMessage({ type: "insert_disc", source });
    },
    listStates: () => storage.listStates(currentGameKey),
    deleteState: (slot) => storage.deleteState(currentGameKey, slot),
    exportSave: () => worker?.postMessage({ type: "export_save" }),
    importSave: (bytes) => {
      if (!worker || !bytes) return;
      const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
      worker.postMessage({ type: "import_save", bytes: copy.buffer }, [copy.buffer]);
    },
    loadGame,
    closeGame,
    openMenu: () => setMenuOpen(true),
    closeMenu: () => setMenuOpen(false),
    toggleMenu: () => setMenuOpen(!menuOpen),
    pause: () => {
      paused = true;
      audioPlayer?.clear();
      worker?.postMessage({ type: "pause", paused: true });
    },
    resume: () => {
      paused = false;
      worker?.postMessage({ type: "pause", paused: false });
    },
    reset: (hard = false) => {
      audioPlayer?.clear();
      worker?.postMessage({ type: "reset", hard: Boolean(hard) });
    },
    setSetting: (setting, value) => {
      coreSettings[setting] = value;
      worker?.postMessage({ type: "set_setting", setting, value });
      persistCorePrefs();
    },
    setLanguage: async (code) => {
      await i18n.setLocale(code);
      wasmUi?.setLocale(i18n.locale);
      updateHudLabels();
      if (menuOpen && useWasmMenu) renderWasmMenu(true);
      else if (!running) updateCoverIdle();
    },
    saveState: (slot = 0) => {
      pendingStateSaveSlot = slot;
      worker?.postMessage({ type: "save_state", slot });
    },
    loadState: async (slot = 0) => {
      const data = await storage.loadState(currentGameKey, slot);
      if (data && worker) {
        audioPlayer?.clear();
        const copy = data.slice();
        worker.postMessage({ type: "load_state", slot, bytes: copy.buffer }, [copy.buffer]);
      }
    },
    on,
    off,
    destroy,
  };
}

/**
 * Custom Element: `<emuforge-player core="ps1" src="game.chd" data="https://wasmemu.emuforge.org/">`
 */
export class EmuforgePlayerElement extends (typeof HTMLElement !== "undefined" ? HTMLElement : class {}) {
  static get observedAttributes() {
    return ["core", "src", "data", "channel", "language", "overlay", "touch", "aspect", "autostart"];
  }

  connectedCallback() {
    if (this._player || this._mounting) return;
    this._mounting = true;
    const filesAttr = this.getAttribute("files");
    let files = null;
    if (filesAttr) {
      try {
        files = JSON.parse(filesAttr);
      } catch {
        files = filesAttr.split(",").map((s) => s.trim()).filter(Boolean);
      }
    } else {
      const jsonScript = this.querySelector('script[type="application/json"]');
      if (jsonScript?.textContent) {
        try {
          const parsed = JSON.parse(jsonScript.textContent);
          if (Array.isArray(parsed)) files = parsed;
          else if (Array.isArray(parsed.files)) files = parsed.files;
        } catch {
          // ignore malformed inline JSON
        }
      }
    }

    const boolFlag = (noAttr, allowAttr) => {
      if (this.hasAttribute(noAttr)) return false;
      const raw = this.getAttribute(allowAttr);
      if (raw === null) return undefined;
      return raw !== "false" && raw !== "0";
    };
    const parseJsonAttr = (name) => {
      const raw = this.getAttribute(name);
      if (!raw) return undefined;
      try {
        return JSON.parse(raw);
      } catch {
        return undefined;
      }
    };
    const numAttr = (name) => {
      const raw = this.getAttribute(name);
      if (raw === null || raw === "") return undefined;
      const n = Number(raw);
      return Number.isFinite(n) ? n : undefined;
    };

    const opts = {
      core: this.getAttribute("core") || "nes",
      game: this.getAttribute("src") || null,
      files,
      dataUrl: this.getAttribute("data") || undefined,
      wasmUrl: this.getAttribute("wasm") || undefined,
      gpuUrl: this.getAttribute("gpu") || undefined,
      metaUrl: this.getAttribute("meta") || undefined,
      uiWasmUrl: this.getAttribute("ui-wasm") || undefined,
      channel: this.getAttribute("channel") || "stable",
      language: this.getAttribute("language") || "auto",
      overlay: this.hasAttribute("no-overlay") ? "none" : (this.getAttribute("overlay") || "wasm"),
      touch: this.hasAttribute("no-touch") ? "none" : (this.getAttribute("touch") || "auto"),
      touchOpacity: numAttr("touch-opacity"),
      touchScale: numAttr("touch-scale"),
      hud: this.hasAttribute("no-hud") ? "hidden" : (this.getAttribute("hud") || undefined),
      menu: this.hasAttribute("no-menu") ? "none" : (this.getAttribute("menu") || "wasm"),
      aspect: this.getAttribute("aspect") || "console",
      integerScale: this.hasAttribute("integer-scale") ? true : undefined,
      smoothScaling: this.hasAttribute("smooth-scaling") ? true : undefined,
      showStats: this.hasAttribute("stats"),
      volume: numAttr("volume"),
      muted: this.hasAttribute("muted"),
      autostart: this.hasAttribute("autostart"),
      saveSlots: numAttr("save-slots"),
      persistPrefs: this.hasAttribute("no-persist-prefs") ? false : undefined,
      settings: parseJsonAttr("settings"),
      keyMap: parseJsonAttr("key-map"),
      allowCloseGame: boolFlag("no-close", "allow-close"),
      allowOpenGame: boolFlag("no-open", "allow-open"),
      allowSaveStates: boolFlag("no-save-states", "allow-save-states"),
      allowBatterySaves: boolFlag("no-saves", "allow-saves"),
      allowCoreSettings: boolFlag("no-core-settings", "allow-core-settings"),
      allowDisplaySettings: boolFlag("no-display-settings", "allow-display-settings"),
      allowControls: boolFlag("no-controls", "allow-controls"),
      allowFastForward: boolFlag("no-fast-forward", "allow-fast-forward"),
      allowFullscreen: boolFlag("no-fullscreen", "allow-fullscreen"),
      allowScreenshot: boolFlag("no-screenshot", "allow-screenshot"),
      allowReset: boolFlag("no-reset", "allow-reset"),
      allowDiscSwap: boolFlag("no-disc-swap", "allow-disc-swap"),
      allowAbout: boolFlag("no-about", "allow-about"),
      gameId: this.getAttribute("game-id") || undefined,
      gameName: this.getAttribute("game-name") || undefined,
      storageNamespace: this.getAttribute("storage-namespace") || "default",
    };

    createPlayer(this, opts)
      .then((player) => {
        this._player = player;
        this._mounting = false;
      })
      .catch((err) => {
        this._mounting = false;
        console.error("emuforge-player mount failed:", err);
      });
  }

  disconnectedCallback() {
    this._player?.destroy();
    this._player = null;
  }

  get player() {
    return this._player || null;
  }
}

if (typeof customElements !== "undefined" && !customElements.get("emuforge-player")) {
  customElements.define("emuforge-player", EmuforgePlayerElement);
}

if (typeof window !== "undefined" && window.EMUFORGE_PLAYER && typeof document !== "undefined") {
  const boot = () => {
    const cfg = window.EMUFORGE_PLAYER;
    if (cfg && cfg.target) {
      createPlayer(cfg.target, cfg).then((p) => {
        window.emuforgePlayer = p;
      });
    }
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
}
