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
 * - In-game pause and settings overlay controllable by mouse, keyboard, touch, and gamepad
 * - Stable and nightly core channels, self-hosted bundles, or single-core embeds
 * - 16-language UI matching emuforge's i18n catalog
 */

import { createAudioPlayer } from "./runtime/emuforge-wasm.mjs";
import { createGpuPresenter, registerGpuRenderer, registeredGpuFormats } from "./runtime/emuforge-gpu.mjs";
import { resolveCoreId, coreMeta, isDiscDescriptorName, pickPrimaryFile } from "./systems.mjs";
import { groupSettings } from "./settings.mjs";
import { resolveStorage } from "./storage.mjs";
import { createI18n, SUPPORTED_LOCALES } from "./i18n.mjs";
import {
  buildDefaultKeyMap,
  buildDefaultPadMap,
  formatKeyCode,
  sampleGamepad,
  createNavRepeater,
} from "./input.mjs";
import { createTouchOverlay } from "./touch.mjs";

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

/**
 * Resolves a manifest + core asset URLs for a given `dataUrl`, `channel`, and `core`.
 * Works with:
 * 1. Explicit `wasmUrl` (+ optional `gpuUrl` / `manifestUrl`)
 * 2. Channel-structured bundles (`<dataUrl>/<channel>/manifest.json`)
 * 3. Flat bundles (`<dataUrl>/manifest.json`)
 * 4. Conventional `<dataUrl>/cores/<id>/<id>.wasm` fallback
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
  const cssUrl = options.cssUrl
    ? new URL(options.cssUrl, typeof location !== "undefined" ? location.href : baseUrl).href
    : new URL("wasmemu.css", baseUrl).href;

  const storage = resolveStorage(options.storage, options.storageNamespace || "default");
  const i18n = createI18n(baseUrl);
  await i18n.setLocale(options.language || "auto");

  // Shadow DOM keeps player styling isolated from any host site.
  const host = container.shadowRoot ? container : container;
  const shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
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

  // Top auto-hiding HUD bar (hidden until a game is running, fades completely when idle)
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
  const hudMode = options.hud || "auto"; // "auto" | "always" | "hidden"
  const menuMode = options.menu || "default"; // "default" | "none"
  const hud = el("div", hudMode === "always" ? "we-hud is-pinned" : "we-hud is-idle");
  hud.hidden = true;
  const hudLeft = el("div", "we-hud-group");
  const hudRight = el("div", "we-hud-group");
  const menuPill = el("button", "we-pill");
  menuPill.type = "button";
  const ffPill = el("button", "we-pill");
  ffPill.type = "button";
  ffPill.hidden = !allow.fastForward;
  const mutePill = el("button", "we-pill");
  mutePill.type = "button";
  const fullPill = el("button", "we-pill");
  fullPill.type = "button";
  fullPill.hidden = !allow.fullscreen;
  hudLeft.append(menuPill);
  hudRight.append(ffPill, mutePill, fullPill);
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

  // Audio unlock / disc buffering floating banner
  const banner = el("button", "we-banner");
  banner.type = "button";
  banner.hidden = true;
  stage.appendChild(banner);

  // Toast
  const toast = el("div", "we-toast");
  toast.hidden = true;
  stage.appendChild(toast);

  // Hidden file inputs (game picker, multi-file, disc swap, state import, save import)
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
  const stateImportInput = document.createElement("input");
  stateImportInput.type = "file";
  stateImportInput.hidden = true;
  shell.append(fileInput, discInput, saveImportInput, stateImportInput);

  // Pause / settings modal
  const menuOverlay = el("div", "we-menu");
  menuOverlay.hidden = true;
  const menuBox = el("div", "we-menu-box");
  const menuHead = el("div", "we-menu-head");
  const menuTitle = el("h3", "we-menu-title");
  const menuCloseBtn = el("button", "we-btn");
  menuCloseBtn.type = "button";
  menuHead.append(menuTitle, menuCloseBtn);
  const menuRail = el("div", "we-menu-rail");
  const menuBody = el("div", "we-menu-body");
  const menuFoot = el("div", "we-menu-foot");
  menuBox.append(menuHead, menuRail, menuBody, menuFoot);
  menuOverlay.appendChild(menuBox);
  stage.appendChild(menuOverlay);

  // Runtime state
  let destroyed = false;
  let worker = null;
  let revokeWorkerBlob = null;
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
  let activeTab = "quick";
  let currentGameName = "";
  let currentGameKey = "";
  let lastAspect = 4 / 3;
  let lastPicSize = [256, 224];
  let lastStats = { fps: 0, stepMs: 0, memoryBytes: 0 };
  let aspectMode = options.aspect || "console"; // console | 4:3 | 16:9 | stretch
  let integerScale = Boolean(options.integerScale);
  let smoothScaling = Boolean(options.smoothScaling);
  let showStats = Boolean(options.showStats);
  let volume = options.volume !== undefined ? Math.max(0, Math.min(1, Number(options.volume))) : 1.0;
  let coreSettings = { ...(options.settings || {}) };
  let keyMap = {};
  let padMap = {};
  let listeningKeyForButton = null;
  let heldKeys = new Set();
  let touchInput = { buttons: 0, axes: [0, 0, 0, 0] };
  let prevMenuChord = false;
  let connectedPadName = "";
  let rafId = null;
  let toastTimer = null;
  let hudIdleTimer = null;
  let pendingStateSaveSlot = 0;
  let pendingStateImportSlot = 0;
  let pendingFileSource = null;
  let navRepeater = createNavRepeater();
  let focusedIndex = 0;
  const listeners = new Map();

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

  function pingHud() {
    if (hudMode === "hidden" || !running) return;
    hud.classList.remove("is-idle");
    if (hudIdleTimer) clearTimeout(hudIdleTimer);
    if (hudMode === "auto") {
      hudIdleTimer = setTimeout(() => {
        if (!menuOpen) hud.classList.add("is-idle");
      }, 1800);
    }
  }

  const touchOverlay = createTouchOverlay({
    root: stage,
    onChange(next) {
      touchInput = next;
    },
    onMenuToggle() {
      if (running) setMenuOpen(!menuOpen);
    },
  });
  if (options.touch) touchOverlay.setMode(options.touch);
  if (options.touchOpacity !== undefined) touchOverlay.setOpacity(options.touchOpacity);
  if (options.touchScale !== undefined) touchOverlay.setScale(options.touchScale);

  function updateHudLabels() {
    hud.hidden = !running || hudMode === "hidden";
    hud.classList.toggle("is-pinned", hudMode === "always" || menuOpen);
    menuPill.textContent = i18n.t("hud.menu");
    ffPill.textContent = i18n.t("hud.fastForward");
    ffPill.classList.toggle("is-active", fastForward);
    mutePill.textContent = audioMuted ? i18n.t("hud.unmute") : i18n.t("hud.mute");
    mutePill.classList.toggle("is-active", audioMuted);
    const isFull = document.fullscreenElement === shell || document.fullscreenElement === container;
    fullPill.textContent = isFull ? i18n.t("hud.exitFullscreen") : i18n.t("hud.fullscreen");
    const backend = gpuActive && gpuPresenter ? gpuPresenter.backend.toUpperCase() : "2D";
    statsBadge.hidden = !showStats || !running;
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
    coverSub.textContent = i18n.t("about.noBios");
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
    const rect = stage.getBoundingClientRect();
    const sw = Math.max(1, rect.width);
    const sh = Math.max(1, rect.height);
    const [pw, ph] = lastPicSize;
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

    for (const c of [canvas2d, canvasGpu]) {
      c.style.width = `${Math.max(1, Math.round(w))}px`;
      c.style.height = `${Math.max(1, Math.round(h))}px`;
      c.classList.toggle("is-smooth", smoothScaling);
    }

    if (gpuActive && gpuPresenter) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rw = Math.max(1, Math.round(w * dpr));
      const rh = Math.max(1, Math.round(h * dpr));
      gpuPresenter.resize(rw, rh);
      worker?.postMessage({ type: "viewport", width: rw, height: rh });
    }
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
        if (audioCtx.state === "running") {
          banner.hidden = true;
        }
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
    if (audioCtx && audioCtx.state === "running") {
      banner.hidden = true;
    }
  }

  async function captureThumbnailDataUrl() {
    try {
      if (gpuActive && gpuPresenter && typeof gpuPresenter.captureCanvas === "function") {
        const snap = gpuPresenter.captureCanvas(320);
        if (snap && typeof snap.toDataURL === "function") return snap.toDataURL("image/jpeg", 0.72);
      }
      const thumb = document.createElement("canvas");
      const maxW = 240;
      const scale = Math.min(1, maxW / Math.max(1, canvas2d.width));
      thumb.width = Math.max(1, Math.round(canvas2d.width * scale));
      thumb.height = Math.max(1, Math.round(canvas2d.height * scale));
      const tctx = thumb.getContext("2d");
      tctx.drawImage(canvas2d, 0, 0, thumb.width, thumb.height);
      return thumb.toDataURL("image/jpeg", 0.72);
    } catch {
      return null;
    }
  }

  async function ensureGpuReady(assets) {
    if (assets.gpuUrl && !loadedGpuPlugins.has(assets.gpuUrl)) {
      const mod = await import(assets.gpuUrl);
      if (typeof mod.register === "function") {
        mod.register(registerGpuRenderer);
      }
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

        // Restore persisted per-core settings & control bindings
        const savedPrefs = persistPrefs ? await storage.loadPrefs(`core:${coreId}`) : {};
        coreSettings = { ...(savedPrefs.settings || {}), ...(options.settings || {}) };
        keyMap = { ...buildDefaultKeyMap(coreHello.buttons), ...(savedPrefs.keyMap || {}), ...(options.keyMap || {}) };
        padMap = { ...buildDefaultPadMap(coreHello.buttons), ...(savedPrefs.padMap || {}) };
        touchOverlay.configure(coreHello.buttons, coreMeta(coreId).touchProfile);
        if (savedPrefs.touchMode && !options.touch) touchOverlay.setMode(savedPrefs.touchMode);
        if (savedPrefs.touchOpacity && options.touchOpacity === undefined) touchOverlay.setOpacity(savedPrefs.touchOpacity);
        if (savedPrefs.touchScale && options.touchScale === undefined) touchOverlay.setScale(savedPrefs.touchScale);
        if (savedPrefs.aspect && !options.aspect) aspectMode = savedPrefs.aspect;
        if (savedPrefs.integerScale !== undefined && options.integerScale === undefined) integerScale = Boolean(savedPrefs.integerScale);
        if (savedPrefs.smoothScaling !== undefined && options.smoothScaling === undefined) smoothScaling = Boolean(savedPrefs.smoothScaling);
        if (savedPrefs.language && !options.language) {
          await i18n.setLocale(savedPrefs.language);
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
        layoutCanvases();
        updateHudLabels();
        hideHudNow();
        shell.focus({ preventScroll: true });
        await ensureAudio(activeSoundRate);
        startInputLoop();
        emitEvent("ready", {
          coreId,
          game: currentGameName,
          hello: coreHello,
          backend: gpuActive && gpuPresenter ? gpuPresenter.backend : "2d",
          fps: msg.fps,
          soundRate: activeSoundRate,
        });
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
          if (msg.note === "manual") showToast(i18n.t("toast.batterySaved"));
          emitEvent("save", { kind: "battery", gameKey: currentGameKey, bytes });
        } else if (msg.kind === "card") {
          await storage.saveCard(currentGameKey, msg.port || 0, bytes);
          emitEvent("save", { kind: "card", port: msg.port || 0, gameKey: currentGameKey, bytes });
        } else if (msg.kind === "state") {
          const slot = msg.slot ?? pendingStateSaveSlot;
          const thumb = await captureThumbnailDataUrl();
          await storage.saveState(currentGameKey, slot, bytes, { thumb });
          showToast(i18n.t("toast.savedSlot", { slot: slot + 1 }));
          emitEvent("save", { kind: "state", slot, gameKey: currentGameKey, bytes });
          if (menuOpen && activeTab === "states") renderMenuBody();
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
        if (msg.error) {
          showToast(i18n.t("toast.error", { message: msg.error }));
        } else if (msg.waits) {
          showToast(i18n.t("toast.settingRestart"));
        }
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
    // Multi-file array provided explicitly by host app (e.g. .cue + .bin tracks or .gdi + tracks)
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

    // Single game (File/Blob, ArrayBuffer/Uint8Array, or URL string)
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
    showLoading(i18n.t("cover.starting"), 0.85);

    const saveBytes = await storage.loadSave(currentGameKey).catch(() => null);
    const cards = {};
    for (let port = 0; port < 2; port++) {
      const card = await storage.loadCard(currentGameKey, port).catch(() => null);
      if (card && card.byteLength > 0) cards[port] = card.slice().buffer;
    }

    const rect = stage.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const viewport = [
      Math.max(1, Math.round(rect.width * dpr)),
      Math.max(1, Math.round(rect.height * dpr)),
    ];

    // Transfer raw buffers cleanly where owned.
    const transfers = [];
    const wireSource = {
      name: source.name,
      isDisc: Boolean(source.isDisc),
    };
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
        viewport,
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

  async function persistCorePrefs() {
    if (!persistPrefs) return;
    await storage.savePrefs(`core:${coreId}`, {
      settings: coreSettings,
      keyMap,
      padMap,
      touchMode: touchOverlay.getMode(),
      aspect: aspectMode,
      integerScale,
      smoothScaling,
      language: i18n.locale,
    }).catch(() => {});
  }

  function closeGame() {
    const closedGame = currentGameName;
    running = false;
    paused = false;
    fastForward = false;
    menuOpen = false;
    listeningKeyForButton = null;
    heldKeys.clear();
    touchOverlay.reset();
    navRepeater.reset();
    audioPlayer?.clear();
    try {
      worker?.postMessage({ type: "stop" });
    } catch {
      // ignore stop errors
    }
    ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
    canvasGpu.hidden = true;
    canvas2d.hidden = false;
    gpuActive = false;
    menuOverlay.hidden = true;
    banner.hidden = true;
    currentGameName = "";
    currentGameKey = "";
    lastStats = { fps: 0, stepMs: 0, memoryBytes: 0 };
    updateHudLabels();
    updateCoverIdle();
    emitEvent("close", { coreId, game: closedGame });
  }

  // ---- Menu Rendering & 4-Way Gamepad/Keyboard Focus ----

  const MENU_TABS = [
    "quick",
    allow.saveStates ? "states" : null,
    allow.batterySaves ? "saves" : null,
    allow.coreSettings ? "settings" : null,
    allow.displaySettings ? "display" : null,
    allow.controls ? "controls" : null,
    allow.about ? "about" : null,
  ].filter(Boolean);

  function getFocusableItems() {
    return Array.from(
      menuBody.querySelectorAll("button:not(:disabled), select:not(:disabled), input:not(:disabled)"),
    );
  }

  function applyMenuFocus(idx) {
    const items = getFocusableItems();
    for (const item of items) {
      item.classList.remove("is-focused");
      item.closest(".we-row")?.classList.remove("is-focused");
    }
    if (!items.length) return;
    focusedIndex = ((idx % items.length) + items.length) % items.length;
    const target = items[focusedIndex];
    target.classList.add("is-focused");
    target.closest(".we-row")?.classList.add("is-focused");
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "nearest" });
  }

  function stepControlValue(elTarget, delta) {
    if (!elTarget) return false;
    if (elTarget.tagName === "SELECT") {
      const next = Math.max(0, Math.min(elTarget.options.length - 1, elTarget.selectedIndex + delta));
      if (next !== elTarget.selectedIndex) {
        elTarget.selectedIndex = next;
        elTarget.dispatchEvent(new Event("change"));
      }
      return true;
    }
    if (elTarget.tagName === "INPUT" && elTarget.type === "range") {
      const step = Number(elTarget.step || 1);
      const min = Number(elTarget.min || 0);
      const max = Number(elTarget.max || 100);
      const next = Math.max(min, Math.min(max, Number(elTarget.value) + delta * step));
      elTarget.value = String(next);
      elTarget.dispatchEvent(new Event("input"));
      elTarget.dispatchEvent(new Event("change"));
      return true;
    }
    return false;
  }

  function handleMenuNavAction(action) {
    if (!menuOpen || listeningKeyForButton !== null) return;
    const items = getFocusableItems();
    if (action === "back") {
      setMenuOpen(false);
      return;
    }
    if (action === "prevTab" || action === "nextTab") {
      const cur = MENU_TABS.indexOf(activeTab);
      const next = (cur + (action === "nextTab" ? 1 : -1) + MENU_TABS.length) % MENU_TABS.length;
      activeTab = MENU_TABS[next];
      renderMenu();
      return;
    }
    if (!items.length) return;
    if (action === "down") {
      applyMenuFocus(focusedIndex + 1);
    } else if (action === "up") {
      applyMenuFocus(focusedIndex - 1);
    } else if (action === "left") {
      stepControlValue(items[focusedIndex], -1);
    } else if (action === "right") {
      stepControlValue(items[focusedIndex], 1);
    } else if (action === "confirm") {
      const cur = items[focusedIndex];
      if (!cur) return;
      if (cur.tagName === "INPUT" && cur.type === "checkbox") {
        cur.checked = !cur.checked;
        cur.dispatchEvent(new Event("change"));
      } else if (cur.tagName === "SELECT") {
        stepControlValue(cur, 1);
      } else {
        cur.click();
      }
    }
  }

  function renderRow(labelText, controlNode, hintText = "", resetBadge = false) {
    const row = el("div", "we-row");
    const labelWrap = el("div", "we-row-label");
    labelWrap.appendChild(el("span", "", labelText));
    if (hintText) labelWrap.appendChild(el("span", "we-row-hint", hintText));
    if (resetBadge) labelWrap.appendChild(el("span", "we-row-reset", i18n.t("settings.appliesOnReset")));
    const ctrlWrap = el("div", "we-control");
    ctrlWrap.appendChild(controlNode);
    row.append(labelWrap, ctrlWrap);
    return row;
  }

  async function renderMenuBody() {
    menuBody.replaceChildren();
    focusedIndex = 0;

    if (activeTab === "quick") {
      const addAction = (label, variant, onClick) => {
        const cls = variant === "primary" ? "we-btn we-btn-primary" : variant === "danger" ? "we-btn we-btn-danger" : "we-btn";
        const b = el("button", cls, label);
        b.type = "button";
        b.addEventListener("click", onClick);
        menuBody.appendChild(b);
      };
      addAction(i18n.t("menu.resume"), "primary", () => setMenuOpen(false));
      if (allow.reset) {
        addAction(i18n.t("menu.reset"), "", () => {
          audioPlayer?.clear();
          worker?.postMessage({ type: "reset", hard: false });
          setMenuOpen(false);
        });
        addAction(i18n.t("menu.hardReset"), "", () => {
          audioPlayer?.clear();
          worker?.postMessage({ type: "reset", hard: true });
          setMenuOpen(false);
        });
      }
      if (allow.screenshot) {
        addAction(i18n.t("menu.screenshot"), "", async () => {
          const url = await captureThumbnailDataUrl();
          if (url) {
            const resp = await fetch(url);
            downloadBlob(await resp.blob(), `${currentGameName || coreId}-shot.jpg`, "image/jpeg");
            showToast(i18n.t("toast.screenshotSaved"));
          }
        });
      }
      if (allow.discSwap && (coreMeta(coreId).multiFile || coreReadsFiles)) {
        addAction(i18n.t("menu.swapDisc"), "", () => discInput.click());
      }
      if (allow.openGame) {
        addAction(i18n.t("menu.openAnother"), "", () => fileInput.click());
      }
      if (allow.closeGame) {
        addAction(i18n.t("menu.closeGame"), "danger", () => closeGame());
      }
    } else if (activeTab === "states") {
      const existing = await storage.listStates(currentGameKey).catch(() => []);
      const bySlot = new Map(existing.map((s) => [s.slot, s]));
      const grid = el("div", "we-slot-grid");
      for (let slot = 0; slot < saveSlotCount; slot++) {
        const rec = bySlot.get(slot);
        const card = el("div", "we-slot");
        card.appendChild(el("strong", "", i18n.t("states.slot", { slot: slot + 1 })));
        if (rec?.thumb) {
          const img = document.createElement("img");
          img.className = "we-slot-thumb";
          img.src = rec.thumb;
          img.alt = i18n.t("states.slot", { slot: slot + 1 });
          card.appendChild(img);
        } else {
          card.appendChild(el("div", "we-slot-empty", rec ? `${Math.round(rec.bytesLen / 1024)} KiB` : i18n.t("states.empty")));
        }
        const actions = el("div", "we-slot-actions");
        const saveBtn = el("button", "we-btn we-btn-primary", i18n.t("states.save"));
        saveBtn.type = "button";
        saveBtn.addEventListener("click", () => {
          pendingStateSaveSlot = slot;
          worker?.postMessage({ type: "save_state", slot });
        });
        const loadBtn = el("button", "we-btn", i18n.t("states.load"));
        loadBtn.type = "button";
        loadBtn.disabled = !rec;
        loadBtn.addEventListener("click", async () => {
          const data = await storage.loadState(currentGameKey, slot);
          if (data) {
            const copy = data.slice();
            worker?.postMessage({ type: "load_state", slot, bytes: copy.buffer }, [copy.buffer]);
          }
        });
        actions.append(saveBtn, loadBtn);
        card.appendChild(actions);

        const extra = el("div", "we-slot-actions");
        const expBtn = el("button", "we-btn", i18n.t("states.export"));
        expBtn.type = "button";
        expBtn.disabled = !rec;
        expBtn.addEventListener("click", async () => {
          const data = await storage.loadState(currentGameKey, slot);
          if (data) downloadBlob(data, `${currentGameName || coreId}-slot${slot + 1}.state`);
        });
        const impBtn = el("button", "we-btn", i18n.t("states.import"));
        impBtn.type = "button";
        impBtn.addEventListener("click", () => {
          pendingStateImportSlot = slot;
          stateImportInput.click();
        });
        extra.append(expBtn, impBtn);
        if (rec) {
          const delBtn = el("button", "we-btn we-btn-danger", i18n.t("states.delete"));
          delBtn.type = "button";
          delBtn.addEventListener("click", async () => {
            await storage.deleteState(currentGameKey, slot);
            showToast(i18n.t("toast.deletedSlot", { slot: slot + 1 }));
            renderMenuBody();
          });
          extra.appendChild(delBtn);
        }
        card.appendChild(extra);
        grid.appendChild(card);
      }
      menuBody.appendChild(grid);
    } else if (activeTab === "saves") {
      menuBody.appendChild(el("p", "we-cover-sub", i18n.t("saves.info")));
      const saveNow = el("button", "we-btn we-btn-primary", i18n.t("saves.saveNow"));
      saveNow.type = "button";
      saveNow.addEventListener("click", () => worker?.postMessage({ type: "request_battery_save", note: "manual" }));
      const expBtn = el("button", "we-btn", i18n.t("saves.export"));
      expBtn.type = "button";
      expBtn.addEventListener("click", () => worker?.postMessage({ type: "export_save" }));
      const impBtn = el("button", "we-btn", i18n.t("saves.import"));
      impBtn.type = "button";
      impBtn.addEventListener("click", () => saveImportInput.click());
      const row = el("div", "we-btn-row");
      row.append(saveNow, expBtn, impBtn);
      menuBody.appendChild(row);
    } else if (activeTab === "settings") {
      const groups = groupSettings(coreHello?.settings || []);
      if (!groups.length) {
        menuBody.appendChild(el("p", "we-cover-sub", i18n.t("settings.none")));
      } else {
        for (const group of groups) {
          menuBody.appendChild(el("h4", "we-section-title", i18n.t(`categories.${group.category}`)));
          for (const s of group.items) {
            const currentVal = Object.prototype.hasOwnProperty.call(coreSettings, s.id)
              ? coreSettings[s.id]
              : s.default;
            let control;
            if (s.kind === "toggle") {
              control = document.createElement("input");
              control.type = "checkbox";
              control.checked = Boolean(currentVal);
              control.addEventListener("change", () => {
                coreSettings[s.id] = control.checked;
                worker?.postMessage({ type: "set_setting", setting: s.id, value: control.checked });
                persistCorePrefs();
              });
            } else if (s.kind === "choice") {
              control = el("select", "we-select");
              for (const choice of s.choices || []) {
                const opt = document.createElement("option");
                opt.value = String(choice);
                opt.textContent = i18n.coreSettingValue(choice);
                if (String(choice) === String(currentVal)) opt.selected = true;
                control.appendChild(opt);
              }
              control.addEventListener("change", () => {
                coreSettings[s.id] = control.value;
                worker?.postMessage({ type: "set_setting", setting: s.id, value: control.value });
                persistCorePrefs();
              });
            } else {
              const wrap = el("div", "we-control");
              const range = el("input", "we-range");
              range.type = "range";
              range.min = String(s.min ?? 0);
              range.max = String(s.max ?? 100);
              range.step = String(s.step ?? 1);
              range.value = String(currentVal ?? s.default ?? 0);
              const valLabel = el("span", "we-row-hint", `${range.value}${s.unit || ""}`);
              range.addEventListener("input", () => {
                valLabel.textContent = `${range.value}${s.unit || ""}`;
              });
              range.addEventListener("change", () => {
                const num = Number(range.value);
                coreSettings[s.id] = num;
                worker?.postMessage({ type: "set_setting", setting: s.id, value: num });
                persistCorePrefs();
              });
              wrap.append(range, valLabel);
              control = wrap;
            }
            menuBody.appendChild(
              renderRow(
                i18n.coreSettingLabel(s.id, s.name || s.id),
                control,
                i18n.coreSettingDesc(s.id),
                Boolean(s.at_reset),
              ),
            );
          }
        }
        const resetDefaults = el("button", "we-btn we-btn-danger", i18n.t("settings.resetDefaults"));
        resetDefaults.type = "button";
        resetDefaults.addEventListener("click", () => {
          coreSettings = {};
          for (const s of coreHello?.settings || []) {
            coreSettings[s.id] = s.default;
            worker?.postMessage({ type: "set_setting", setting: s.id, value: s.default });
          }
          persistCorePrefs();
          renderMenuBody();
        });
        menuBody.appendChild(resetDefaults);
      }
    } else if (activeTab === "display") {
      // Aspect ratio
      const aspectSel = el("select", "we-select");
      for (const [val, key] of [
        ["console", "settings.aspectConsole"],
        ["4:3", "settings.aspect43"],
        ["16:9", "settings.aspect169"],
        ["stretch", "settings.aspectStretch"],
      ]) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = i18n.t(key);
        if (val === aspectMode) opt.selected = true;
        aspectSel.appendChild(opt);
      }
      aspectSel.addEventListener("change", () => {
        aspectMode = aspectSel.value;
        layoutCanvases();
        persistCorePrefs();
      });
      menuBody.appendChild(renderRow(i18n.t("settings.aspect"), aspectSel));

      const intChk = document.createElement("input");
      intChk.type = "checkbox";
      intChk.checked = integerScale;
      intChk.addEventListener("change", () => {
        integerScale = intChk.checked;
        layoutCanvases();
        persistCorePrefs();
      });
      menuBody.appendChild(renderRow(i18n.t("settings.integerScale"), intChk));

      const smoothChk = document.createElement("input");
      smoothChk.type = "checkbox";
      smoothChk.checked = smoothScaling;
      smoothChk.addEventListener("change", () => {
        smoothScaling = smoothChk.checked;
        layoutCanvases();
        persistCorePrefs();
      });
      menuBody.appendChild(renderRow(i18n.t("settings.smoothFilter"), smoothChk));

      const statsChk = document.createElement("input");
      statsChk.type = "checkbox";
      statsChk.checked = showStats;
      statsChk.addEventListener("change", () => {
        showStats = statsChk.checked;
        updateHudLabels();
      });
      menuBody.appendChild(renderRow(i18n.t("settings.showStats"), statsChk));

      // Volume
      const volWrap = el("div", "we-control");
      const volRange = el("input", "we-range");
      volRange.type = "range";
      volRange.min = "0";
      volRange.max = "100";
      volRange.step = "5";
      volRange.value = String(Math.round(volume * 100));
      const volVal = el("span", "we-row-hint", `${volRange.value}%`);
      volRange.addEventListener("input", () => {
        volume = Number(volRange.value) / 100;
        volVal.textContent = `${volRange.value}%`;
        if (audioPlayer && !audioMuted) audioPlayer.setVolume(volume);
      });
      volWrap.append(volRange, volVal);
      menuBody.appendChild(renderRow(i18n.t("settings.volume"), volWrap));

      // Language (all 16 emuforge locales)
      const langSel = el("select", "we-select");
      const autoOpt = document.createElement("option");
      autoOpt.value = "auto";
      autoOpt.textContent = i18n.t("settings.languageAuto");
      langSel.appendChild(autoOpt);
      for (const loc of SUPPORTED_LOCALES) {
        const opt = document.createElement("option");
        opt.value = loc.code;
        opt.textContent = loc.name;
        if (loc.code === i18n.locale) opt.selected = true;
        langSel.appendChild(opt);
      }
      langSel.addEventListener("change", async () => {
        await i18n.setLocale(langSel.value);
        updateHudLabels();
        renderMenu();
        persistCorePrefs();
      });
      menuBody.appendChild(renderRow(i18n.t("settings.language"), langSel));
    } else if (activeTab === "controls") {
      menuBody.appendChild(el("p", "we-cover-sub", i18n.t("controls.menuToggleHint")));
      menuBody.appendChild(
        renderRow(
          i18n.t("controls.gamepad"),
          el("span", "we-row-hint", connectedPadName
            ? i18n.t("controls.gamepadConnected", { name: connectedPadName })
            : i18n.t("controls.gamepadNone")),
        ),
      );

      const touchSel = el("select", "we-select");
      for (const [val, key] of [
        ["auto", "controls.touchAuto"],
        ["on", "controls.touchOn"],
        ["off", "controls.touchOff"],
      ]) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = i18n.t(key);
        if (val === touchOverlay.getMode()) opt.selected = true;
        touchSel.appendChild(opt);
      }
      touchSel.addEventListener("change", () => {
        touchOverlay.setMode(touchSel.value);
        persistCorePrefs();
      });
      menuBody.appendChild(renderRow(i18n.t("controls.touchMode"), touchSel));

      const opRange = el("input", "we-range");
      opRange.type = "range";
      opRange.min = "25";
      opRange.max = "100";
      opRange.step = "5";
      opRange.value = "72";
      opRange.addEventListener("input", () => touchOverlay.setOpacity(Number(opRange.value) / 100));
      menuBody.appendChild(renderRow(i18n.t("controls.touchOpacity"), opRange));

      const scRange = el("input", "we-range");
      scRange.type = "range";
      scRange.min = "75";
      scRange.max = "135";
      scRange.step = "5";
      scRange.value = "100";
      scRange.addEventListener("input", () => touchOverlay.setScale(Number(scRange.value) / 100));
      menuBody.appendChild(renderRow(i18n.t("controls.touchScale"), scRange));

      menuBody.appendChild(el("h4", "we-section-title", i18n.t("controls.keyboard")));
      const defs = coreHello?.buttons || [];
      for (let i = 0; i < defs.length && i < 32; i++) {
        const btnDef = defs[i];
        const mapBtn = el(
          "button",
          "we-btn",
          listeningKeyForButton === i ? i18n.t("controls.pressKey") : formatKeyCode(keyMap[i]),
        );
        mapBtn.type = "button";
        mapBtn.addEventListener("click", () => {
          listeningKeyForButton = i;
          renderMenuBody();
        });
        menuBody.appendChild(renderRow(btnDef.name || `Button ${i + 1}`, mapBtn));
      }

      const resetBtn = el("button", "we-btn we-btn-danger", i18n.t("controls.resetControls"));
      resetBtn.type = "button";
      resetBtn.addEventListener("click", () => {
        keyMap = buildDefaultKeyMap(coreHello?.buttons || []);
        padMap = buildDefaultPadMap(coreHello?.buttons || []);
        persistCorePrefs();
        renderMenuBody();
      });
      menuBody.appendChild(resetBtn);
    } else if (activeTab === "about") {
      const backend = gpuActive && gpuPresenter ? gpuPresenter.backend.toUpperCase() : "2D Canvas";
      menuBody.appendChild(renderRow(i18n.t("about.core"), el("span", "we-row-hint", coreId)));
      menuBody.appendChild(
        renderRow(i18n.t("about.version"), el("span", "we-row-hint", coreAssets?.version || coreHello?.emulator?.version || "-")),
      );
      menuBody.appendChild(renderRow(i18n.t("about.backend"), el("span", "we-row-hint", backend)));
      menuBody.appendChild(renderRow(i18n.t("about.channel"), el("span", "we-row-hint", coreAssets?.channel || options.channel || "stable")));
      menuBody.appendChild(renderRow(i18n.t("about.license"), el("span", "we-row-hint", coreAssets?.license || "Open Source")));
      menuBody.appendChild(el("p", "we-cover-sub", i18n.t("about.noBios")));
    }

    if (menuOpen) applyMenuFocus(0);
  }

  function renderMenu() {
    menuTitle.textContent = `${i18n.t("menu.title")} (${coreId})`;
    menuCloseBtn.textContent = i18n.t("menu.close");
    menuFoot.textContent = i18n.t("menu.navHint");
    menuRail.replaceChildren();
    for (const tab of MENU_TABS) {
      const btn = el("button", `we-tab ${tab === activeTab ? "is-active" : ""}`, i18n.t(`menu.tabs.${tab}`));
      btn.type = "button";
      btn.addEventListener("click", () => {
        activeTab = tab;
        listeningKeyForButton = null;
        renderMenu();
      });
      menuRail.appendChild(btn);
    }
    renderMenuBody();
  }

  function setMenuOpen(open) {
    if (!running && open) return;
    menuOpen = Boolean(open);
    listeningKeyForButton = null;
    paused = menuOpen;
    if (paused) audioPlayer?.clear();
    worker?.postMessage({ type: "pause", paused });
    if (menuOpen) {
      heldKeys.clear();
      touchOverlay.reset();
      navRepeater.reset();
    }

    if (menuMode === "none") {
      menuOverlay.hidden = true;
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
      emitEvent(menuOpen ? "menuOpen" : "menuClose", { tab: activeTab, custom: true });
      return;
    }

    menuOverlay.hidden = !menuOpen;
    updateHudLabels();
    if (menuOpen) {
      renderMenu();
    } else {
      shell.focus({ preventScroll: true });
      hideHudNow();
    }
    emitEvent(menuOpen ? "menuOpen" : "menuClose", { tab: activeTab, custom: false });
  }

  // ---- Input Loop (Keyboard + Touch + Multi-Player Gamepads) ----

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
      connectedPadName = "";
      for (let i = 0; i < (rawPads?.length || 0); i++) {
        const gp = rawPads[i];
        if (!gp || gp.connected === false) continue;
        if (!connectedPadName) connectedPadName = String(gp.id || `Gamepad ${i + 1}`);
        activePads.push(sampleGamepad(gp, coreHello?.buttons, padMap));
      }

      const anyMenuChord = activePads.some((p) => p.menuChord);
      if (anyMenuChord && !prevMenuChord && running) {
        setMenuOpen(!menuOpen);
      }
      prevMenuChord = anyMenuChord;

      if (activePads.some((p) => p.active)) {
        touchOverlay.noteGamepadActivity();
      }

      if (menuOpen) {
        if (activePads.length > 0) {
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
          for (const act of navRepeater.step(mergedNav, now)) {
            handleMenuNavAction(act);
          }
        }
        return;
      }

      if (!running || !worker) return;

      // Player 0 merges keyboard + touch + gamepad 0
      const p0Pad = activePads[0] || { buttons: 0, axes: [0, 0, 0, 0], triggers: [0, 0] };
      const p0Buttons = (computeKeyboardMask() | touchInput.buttons | p0Pad.buttons) >>> 0;
      const p0Axes = [
        p0Pad.axes[0] || touchInput.axes[0],
        p0Pad.axes[1] || touchInput.axes[1],
        p0Pad.axes[2] || touchInput.axes[2],
        p0Pad.axes[3] || touchInput.axes[3],
      ];
      worker.postMessage({
        type: "input",
        player: 0,
        buttons: p0Buttons,
        axes: p0Axes,
        triggers: p0Pad.triggers,
      });

      // Additional connected gamepads drive players 1..3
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

  // ---- Event Listeners ----

  shell.addEventListener("pointermove", () => pingHud());
  shell.addEventListener("pointerleave", () => hideHudNow());
  shell.addEventListener("pointerdown", (ev) => {
    unlockAudioFromGesture();
    if (ev.pointerType === "touch") {
      touchOverlay.noteTouchActivity();
    }
    pingHud();
  });

  // Direct pointer/touch forwarding on game canvases (DS touchscreen, lightgun, mouse)
  const forwardCanvasPointer = (canvas, ev, down) => {
    if (!running || menuOpen || !worker) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    const leftDown = down !== null ? down : (ev.buttons & 1) !== 0;
    const rightDown = (ev.buttons & 2) !== 0;
    worker.postMessage({
      type: "pointer",
      dot: [x, y],
      buttons: [leftDown, rightDown],
    });
  };
  for (const c of [canvas2d, canvasGpu]) {
    c.addEventListener("pointerdown", (ev) => {
      c.setPointerCapture?.(ev.pointerId);
      forwardCanvasPointer(c, ev, true);
    });
    c.addEventListener("pointermove", (ev) => {
      if (ev.buttons !== 0 || ev.pointerType === "mouse") {
        forwardCanvasPointer(c, ev, null);
      }
    });
    const endPtr = (ev) => forwardCanvasPointer(c, ev, false);
    c.addEventListener("pointerup", endPtr);
    c.addEventListener("pointercancel", endPtr);
  }

  shell.addEventListener("keydown", (ev) => {
    unlockAudioFromGesture();
    if (listeningKeyForButton !== null) {
      ev.preventDefault();
      if (ev.code !== "Escape") {
        keyMap[listeningKeyForButton] = ev.code;
        persistCorePrefs();
      }
      listeningKeyForButton = null;
      renderMenuBody();
      return;
    }

    if ((ev.code === "Escape" || ev.code === "F1") && running) {
      ev.preventDefault();
      setMenuOpen(!menuOpen);
      return;
    }

    if (menuOpen) {
      if (ev.code === "ArrowDown") {
        ev.preventDefault();
        handleMenuNavAction("down");
      } else if (ev.code === "ArrowUp") {
        ev.preventDefault();
        handleMenuNavAction("up");
      } else if (ev.code === "ArrowLeft") {
        if (stepControlValue(getFocusableItems()[focusedIndex], -1)) ev.preventDefault();
      } else if (ev.code === "ArrowRight") {
        if (stepControlValue(getFocusableItems()[focusedIndex], 1)) ev.preventDefault();
      } else if (ev.code === "BracketLeft") {
        ev.preventDefault();
        handleMenuNavAction("prevTab");
      } else if (ev.code === "BracketRight") {
        ev.preventDefault();
        handleMenuNavAction("nextTab");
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
  });

  // Drag and drop single or multiple files directly onto the player
  shell.addEventListener("dragover", (ev) => {
    if (!allow.openGame) return;
    ev.preventDefault();
    cover.classList.add("is-dragover");
  });
  shell.addEventListener("dragleave", () => {
    cover.classList.remove("is-dragover");
  });
  shell.addEventListener("drop", (ev) => {
    if (!allow.openGame) return;
    ev.preventDefault();
    cover.classList.remove("is-dragover");
    const files = Array.from(ev.dataTransfer?.files || []);
    if (files.length > 0) {
      loadGame(files);
    }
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
  menuCloseBtn.addEventListener("click", () => setMenuOpen(false));
  menuOverlay.addEventListener("click", (ev) => {
    if (ev.target === menuOverlay) setMenuOpen(false);
  });

  ffPill.addEventListener("click", () => {
    fastForward = !fastForward;
    worker?.postMessage({ type: "fast_forward", on: fastForward });
    updateHudLabels();
  });

  mutePill.addEventListener("click", () => {
    audioMuted = !audioMuted;
    if (audioPlayer) audioPlayer.setVolume(audioMuted ? 0 : volume);
    updateHudLabels();
  });

  fullPill.addEventListener("click", () => {
    if (document.fullscreenElement === shell || document.fullscreenElement === container) {
      document.exitFullscreen?.();
    } else {
      shell.requestFullscreen?.();
    }
  });
  document.addEventListener("fullscreenchange", () => {
    layoutCanvases();
    updateHudLabels();
  });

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

  stateImportInput.addEventListener("change", async () => {
    const file = stateImportInput.files?.[0];
    stateImportInput.value = "";
    if (!file || !worker) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    await storage.saveState(currentGameKey, pendingStateImportSlot, bytes);
    const copy = bytes.slice();
    worker.postMessage(
      { type: "load_state", slot: pendingStateImportSlot, bytes: copy.buffer },
      [copy.buffer],
    );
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
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (toastTimer) clearTimeout(toastTimer);
    if (hudIdleTimer) clearTimeout(hudIdleTimer);
    resizeObserver?.disconnect();
    touchOverlay.destroy();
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

  // Initial cover state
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
    getTouch: () => ({ mode: touchOverlay.getMode() }),
    setTouch: (next = {}) => {
      if (next.mode !== undefined) touchOverlay.setMode(next.mode);
      if (next.opacity !== undefined) touchOverlay.setOpacity(next.opacity);
      if (next.scale !== undefined) touchOverlay.setScale(next.scale);
      persistCorePrefs();
    },
    getKeyMap: () => ({ ...keyMap }),
    setKeyMap: (nextMap) => {
      keyMap = { ...nextMap };
      persistCorePrefs();
    },
    setFullscreen: (on) => {
      if (on) return shell.requestFullscreen?.();
      if (document.fullscreenElement === shell || document.fullscreenElement === container) {
        return document.exitFullscreen?.();
      }
      return undefined;
    },
    screenshot: () => captureThumbnailDataUrl(),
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
      updateHudLabels();
      if (menuOpen && menuMode !== "none") renderMenu();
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
    return ["core", "src", "data", "channel", "language", "touch", "aspect", "autostart"];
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
      channel: this.getAttribute("channel") || "stable",
      language: this.getAttribute("language") || "auto",
      touch: this.getAttribute("touch") || "auto",
      touchOpacity: numAttr("touch-opacity"),
      touchScale: numAttr("touch-scale"),
      hud: this.hasAttribute("no-hud") ? "hidden" : (this.getAttribute("hud") || "auto"),
      menu: this.hasAttribute("no-menu") ? "none" : (this.getAttribute("menu") || "default"),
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

// Optional declarative auto-mount for static HTML pages defining `window.EMUFORGE_PLAYER`.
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
