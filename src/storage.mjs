/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Persistence layer for wasmemu.
 * Defaults to browser IndexedDB (for saves, memory cards, save states with thumbnails)
 * and localStorage/IndexedDB for per-core settings and control mappings.
 * Host web applications can pass their own storage adapter implementing any subset
 * of these async methods to sync saves with their own backend.
 */

const DB_NAME = "emuforge-wasmemu-v1";
const DB_VERSION = 1;
const STORE_SAVES = "saves";
const STORE_STATES = "states";
const STORE_PREFS = "prefs";

function openDb() {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SAVES)) db.createObjectStore(STORE_SAVES);
      if (!db.objectStoreNames.contains(STORE_STATES)) db.createObjectStore(STORE_STATES);
      if (!db.objectStoreNames.contains(STORE_PREFS)) db.createObjectStore(STORE_PREFS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txGet(db, store, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

function txPut(db, store, key, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const req = tx.objectStore(store).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function txDelete(db, store, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const req = tx.objectStore(store).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function txListPrefix(db, store, prefix) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const os = tx.objectStore(store);
    const out = [];
    const req = os.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(out);
        return;
      }
      if (typeof cursor.key === "string" && cursor.key.startsWith(prefix)) {
        out.push({ key: cursor.key, value: cursor.value });
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * In-memory fallback adapter (used in private/restricted iframes or Node tests).
 */
export function createMemoryStorage() {
  const saves = new Map();
  const states = new Map();
  const prefs = new Map();

  return {
    async loadSave(gameKey) {
      return saves.get(`battery:${gameKey}`) || null;
    },
    async saveSave(gameKey, bytes) {
      saves.set(`battery:${gameKey}`, new Uint8Array(bytes));
    },
    async loadCard(gameKey, port) {
      return saves.get(`card:${gameKey}:${port}`) || null;
    },
    async saveCard(gameKey, port, bytes) {
      saves.set(`card:${gameKey}:${port}`, new Uint8Array(bytes));
    },
    async listStates(gameKey) {
      const prefix = `${gameKey}:`;
      const out = [];
      for (const [k, v] of states.entries()) {
        if (k.startsWith(prefix)) {
          out.push({ slot: v.slot, updatedAt: v.updatedAt, bytesLen: v.bytes.byteLength, thumb: v.thumb || null });
        }
      }
      return out.sort((a, b) => a.slot - b.slot);
    },
    async loadState(gameKey, slot) {
      const rec = states.get(`${gameKey}:${slot}`);
      return rec ? rec.bytes : null;
    },
    async saveState(gameKey, slot, bytes, meta = {}) {
      states.set(`${gameKey}:${slot}`, {
        slot,
        bytes: new Uint8Array(bytes),
        thumb: meta.thumb || null,
        updatedAt: Date.now(),
      });
    },
    async deleteState(gameKey, slot) {
      states.delete(`${gameKey}:${slot}`);
    },
    async loadPrefs(scope) {
      return prefs.get(scope) || {};
    },
    async savePrefs(scope, data) {
      prefs.set(scope, { ...data });
    },
  };
}

/**
 * Default browser IndexedDB persistence adapter (falls back to memory storage if blocked).
 */
export function createBrowserStorage(namespace = "default") {
  let dbPromise = null;
  const fallback = createMemoryStorage();
  const prefix = `${String(namespace || "default")}:`;

  async function db() {
    if (!dbPromise) {
      dbPromise = openDb().catch(() => null);
    }
    return dbPromise;
  }

  return {
    async loadSave(gameKey) {
      const d = await db();
      if (!d) return fallback.loadSave(gameKey);
      const rec = await txGet(d, STORE_SAVES, `${prefix}battery:${gameKey}`);
      return rec?.bytes ? new Uint8Array(rec.bytes) : null;
    },
    async saveSave(gameKey, bytes) {
      const d = await db();
      if (!d) return fallback.saveSave(gameKey, bytes);
      await txPut(d, STORE_SAVES, `${prefix}battery:${gameKey}`, {
        bytes: new Uint8Array(bytes),
        updatedAt: Date.now(),
      });
    },
    async loadCard(gameKey, port) {
      const d = await db();
      if (!d) return fallback.loadCard(gameKey, port);
      const rec = await txGet(d, STORE_SAVES, `${prefix}card:${gameKey}:${port}`);
      return rec?.bytes ? new Uint8Array(rec.bytes) : null;
    },
    async saveCard(gameKey, port, bytes) {
      const d = await db();
      if (!d) return fallback.saveCard(gameKey, port, bytes);
      await txPut(d, STORE_SAVES, `${prefix}card:${gameKey}:${port}`, {
        bytes: new Uint8Array(bytes),
        updatedAt: Date.now(),
      });
    },
    async listStates(gameKey) {
      const d = await db();
      if (!d) return fallback.listStates(gameKey);
      const items = await txListPrefix(d, STORE_STATES, `${prefix}${gameKey}:`);
      return items
        .map(({ value }) => ({
          slot: value.slot,
          updatedAt: value.updatedAt,
          bytesLen: value.bytes?.byteLength || 0,
          thumb: value.thumb || null,
        }))
        .sort((a, b) => a.slot - b.slot);
    },
    async loadState(gameKey, slot) {
      const d = await db();
      if (!d) return fallback.loadState(gameKey, slot);
      const rec = await txGet(d, STORE_STATES, `${prefix}${gameKey}:${slot}`);
      return rec?.bytes ? new Uint8Array(rec.bytes) : null;
    },
    async saveState(gameKey, slot, bytes, meta = {}) {
      const d = await db();
      if (!d) return fallback.saveState(gameKey, slot, bytes, meta);
      await txPut(d, STORE_STATES, `${prefix}${gameKey}:${slot}`, {
        slot,
        bytes: new Uint8Array(bytes),
        thumb: meta.thumb || null,
        updatedAt: Date.now(),
      });
    },
    async deleteState(gameKey, slot) {
      const d = await db();
      if (!d) return fallback.deleteState(gameKey, slot);
      await txDelete(d, STORE_STATES, `${prefix}${gameKey}:${slot}`);
    },
    async loadPrefs(scope) {
      const d = await db();
      if (!d) return fallback.loadPrefs(scope);
      return (await txGet(d, STORE_PREFS, `${prefix}${scope}`)) || {};
    },
    async savePrefs(scope, data) {
      const d = await db();
      if (!d) return fallback.savePrefs(scope, data);
      await txPut(d, STORE_PREFS, `${prefix}${scope}`, { ...data });
    },
  };
}

/**
 * Merges a partial host storage adapter over the default browser storage adapter.
 */
export function resolveStorage(custom, namespace = "default") {
  const base = createBrowserStorage(namespace);
  if (!custom || typeof custom !== "object") return base;
  return {
    loadSave: custom.loadSave ? custom.loadSave.bind(custom) : base.loadSave,
    saveSave: custom.saveSave ? custom.saveSave.bind(custom) : base.saveSave,
    loadCard: custom.loadCard ? custom.loadCard.bind(custom) : base.loadCard,
    saveCard: custom.saveCard ? custom.saveCard.bind(custom) : base.saveCard,
    listStates: custom.listStates ? custom.listStates.bind(custom) : base.listStates,
    loadState: custom.loadState ? custom.loadState.bind(custom) : base.loadState,
    saveState: custom.saveState ? custom.saveState.bind(custom) : base.saveState,
    deleteState: custom.deleteState ? custom.deleteState.bind(custom) : base.deleteState,
    loadPrefs: custom.loadPrefs ? custom.loadPrefs.bind(custom) : base.loadPrefs,
    savePrefs: custom.savePrefs ? custom.savePrefs.bind(custom) : base.savePrefs,
  };
}
