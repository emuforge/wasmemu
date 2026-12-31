/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { CoreHello } from "./runtime/emuforge-wasm.mjs";

export type Channel = "stable" | "nightly";

export type GameFileEntry =
  | string
  | File
  | Blob
  | { name?: string; url: string; size?: number; stream?: boolean }
  | { name: string; bytes: Uint8Array | ArrayBuffer };

export interface StateSlotSummary {
  slot: number;
  updatedAt: number;
  bytesLen: number;
  thumb?: string | null;
}

export interface StorageAdapter {
  loadSave?(gameKey: string): Promise<Uint8Array | null>;
  saveSave?(gameKey: string, bytes: Uint8Array): Promise<void>;
  loadCard?(gameKey: string, port: number): Promise<Uint8Array | null>;
  saveCard?(gameKey: string, port: number, bytes: Uint8Array): Promise<void>;
  listStates?(gameKey: string): Promise<StateSlotSummary[]>;
  loadState?(gameKey: string, slot: number): Promise<Uint8Array | null>;
  saveState?(gameKey: string, slot: number, bytes: Uint8Array, meta?: { thumb?: string | null }): Promise<void>;
  deleteState?(gameKey: string, slot: number): Promise<void>;
  loadPrefs?(scope: string): Promise<Record<string, unknown>>;
  savePrefs?(scope: string, data: Record<string, unknown>): Promise<void>;
}

export interface PlayerOptions {
  /** Core ID (e.g. `"ps1emu"`) or friendly system alias (e.g. `"ps1"`, `"n64"`, `"dc"`, `"snes"`). */
  core: string;
  /** Single game URL, File/Blob, or raw ROM bytes. */
  game?: string | File | Blob | Uint8Array | ArrayBuffer | null;
  /** Multi-file disc tracks (`.cue`/`.bin`, `.gdi`, `.m3u`) or companion files. */
  files?: GameFileEntry[] | null;
  /** Named companion files (`.msu`, `.pcm`, `.ovr`, `.pal`) mounted alongside the game. */
  companionFiles?: Record<string, Uint8Array | ArrayBuffer>;
  /** Base URL of the static wasmemu bundle or CDN (contains `stable/`, `nightly/`, or `manifest.json`). */
  dataUrl?: string;
  /** Base URL of the player shell assets (`wasmemu.css`, `i18n/`, `runtime/`). Defaults to module URL. */
  playerUrl?: string;
  /** Optional explicit `.wasm` URL (bypasses manifest lookup). */
  wasmUrl?: string;
  /** Optional explicit `<id>-gpu.mjs` plugin URL when using `wasmUrl`. */
  gpuUrl?: string;
  /** Optional explicit `<id>.json` metadata URL when using `wasmUrl`. */
  metaUrl?: string;
  /** Optional explicit `emuforge-worker.mjs` URL (useful under strict same-origin `worker-src` CSP). */
  workerUrl?: string;
  /** Optional explicit `wasmemu-ui.wasm` URL (defaults to `<playerUrl>/runtime/wasmemu-ui.wasm`). */
  uiWasmUrl?: string;
  /** Optional explicit stylesheet URL. */
  cssUrl?: string;
  /** Core release channel (`"stable"` or `"nightly"`). Defaults to `"stable"`. */
  channel?: Channel;
  /** UI locale (`"auto"` or any of the 16 emuforge locale codes). */
  language?: string;
  /** Direct WASM overlay mode (`"wasm"` default mini-frontend + touch controls, or `"none"` to skip `wasmemu-ui.wasm` completely). */
  overlay?: "wasm" | "none";
  /** Virtual touch controls mode (`"auto"`, `"on"`, `"off"`, or `"none"`). */
  touch?: "auto" | "on" | "off" | "none";
  touchOpacity?: number;
  touchScale?: number;
  /** Floating top HUD bar mode (`"auto"` hides when idle, `"always"`, or `"hidden"`). */
  hud?: "auto" | "always" | "hidden";
  /** Built-in pause menu mode (`"wasm"` / `"default"` or `"none"` to render your own custom UI). */
  menu?: "wasm" | "default" | "none";
  /** Display aspect ratio mode. */
  aspect?: "console" | "4:3" | "16:9" | "stretch";
  integerScale?: boolean;
  smoothScaling?: boolean;
  showStats?: boolean;
  volume?: number;
  muted?: boolean;
  autostart?: boolean;
  /** Number of save-state slots exposed in the UI (`1..10`, default `6`). */
  saveSlots?: number;
  /** Whether user menu changes persist to IndexedDB across reloads (default `true`). */
  persistPrefs?: boolean;
  /** Feature flags allowing embedders to hide or lock individual menu tabs and actions. */
  allowCloseGame?: boolean;
  allowOpenGame?: boolean;
  allowSaveStates?: boolean;
  allowBatterySaves?: boolean;
  allowCoreSettings?: boolean;
  allowDisplaySettings?: boolean;
  allowControls?: boolean;
  allowFastForward?: boolean;
  allowFullscreen?: boolean;
  allowScreenshot?: boolean;
  allowReset?: boolean;
  allowDiscSwap?: boolean;
  allowAbout?: boolean;
  gameId?: string;
  gameName?: string;
  gpuBackend?: "auto" | "webgpu" | "webgl2";
  settings?: Record<string, boolean | string | number>;
  keyMap?: Record<number, string>;
  storage?: StorageAdapter;
  storageNamespace?: string;
  onCoreLoaded?: (detail: { coreId: string; hello: CoreHello }) => void;
  onReady?: (detail: { coreId: string; game: string; hello: CoreHello; backend: string; fps: number; soundRate: number }) => void;
  onClose?: (detail: { coreId: string; game: string }) => void;
  onSave?: (detail: { kind: "battery" | "card" | "state"; gameKey: string; bytes: Uint8Array; slot?: number; port?: number }) => void;
  onError?: (detail: { message: string }) => void;
  onControllerChange?: (detail: { coreId: string; controller: string | null }) => void;
  onMenuToggle?: (detail: { open: boolean; coreId: string; hello: CoreHello | null; settings: Record<string, unknown>; backend: string; stats: { fps: number; stepMs: number; memoryBytes: number } }) => void;
  onMenuOpen?: (detail: { tab: string; custom: boolean }) => void;
  onMenuClose?: (detail: { tab: string; custom: boolean }) => void;
}

export interface PlayerHandle {
  readonly coreId: string;
  readonly running: boolean;
  readonly menuOpen: boolean;
  getHello(): CoreHello | null;
  getController(): string | null;
  getSettings(): Record<string, boolean | string | number>;
  resetSettings(): void;
  getDisplay(): {
    aspect: string;
    integerScale: boolean;
    smoothScaling: boolean;
    showStats: boolean;
    volume: number;
    muted: boolean;
    fastForward: boolean;
    fullscreen: boolean;
  };
  setDisplay(next: {
    aspect?: "console" | "4:3" | "16:9" | "stretch";
    integerScale?: boolean;
    smoothScaling?: boolean;
    showStats?: boolean;
    volume?: number;
    muted?: boolean;
    fastForward?: boolean;
  }): void;
  getTouch(): { mode: "auto" | "on" | "off"; opacity: number; scale: number };
  setTouch(next: { mode?: "auto" | "on" | "off" | "none"; opacity?: number; scale?: number }): void;
  /** Feeds custom JavaScript controller input (e.g. a custom touch overlay when `overlay: "none"`). */
  setExternalInput(next: { buttons?: number; axes?: number[]; triggers?: number[] }): void;
  /** Sends normalized pointer coordinates (`[0..1, 0..1]`) and `[left, right]` buttons directly to the core. */
  setPointer(dot: [number, number] | null, buttons?: [boolean, boolean]): void;
  getKeyMap(): Record<number, string>;
  setKeyMap(next: Record<number, string>): void;
  setFullscreen(on: boolean): Promise<void> | undefined;
  screenshot(): Promise<string | null>;
  swapDisc(files: GameFileEntry | GameFileEntry[]): Promise<void>;
  listStates(): Promise<StateSlotSummary[]>;
  deleteState(slot: number): Promise<void>;
  exportSave(): void;
  importSave(bytes: Uint8Array | ArrayBuffer): void;
  loadGame(gameOrFiles: string | File | Blob | Uint8Array | ArrayBuffer | GameFileEntry[], options?: { core?: string; files?: GameFileEntry[] }): Promise<void>;
  /** Stops the active game, flushes battery saves, and returns the player to the cover/load screen. */
  closeGame(): void;
  openMenu(): void;
  closeMenu(): void;
  toggleMenu(): void;
  pause(): void;
  resume(): void;
  reset(hard?: boolean): void;
  setSetting(setting: string, value: boolean | string | number): void;
  setLanguage(code: string): Promise<void>;
  saveState(slot?: number): void;
  loadState(slot?: number): Promise<void>;
  on(eventName: string, listener: (detail: unknown) => void): () => void;
  off(eventName: string, listener: (detail: unknown) => void): void;
  destroy(): void;
}

export function resolveCoreAssets(options: {
  core: string;
  dataUrl?: string;
  channel?: Channel;
  wasmUrl?: string | null;
  gpuUrl?: string | null;
  metaUrl?: string | null;
}): Promise<{
  coreId: string;
  channel: string;
  wasmUrl: string;
  gpuUrl: string | null;
  meta: Record<string, unknown> | null;
  requiresGpu: boolean;
  license: string | null;
  version: string | null;
}>;

export function createPlayer(target: string | Element, options?: PlayerOptions): Promise<PlayerHandle>;

export class EmuforgePlayerElement extends HTMLElement {
  readonly player: PlayerHandle | null;
}
