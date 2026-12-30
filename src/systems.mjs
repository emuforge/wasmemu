/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Canonical system aliases and metadata for emuforge WebAssembly cores.
 * Resolves friendly system identifiers (e.g. "nes", "ps1", "n64", "dc", "nds")
 * to their emuforge core ID ("nesemu", "ps1emu", "n64emu", "dcemu", "dsemu").
 */

export const CORE_CATALOG = Object.freeze({
  at00emu: {
    id: "at00emu",
    system: "Atari 2600 / 5200 / 7800",
    aliases: ["atari", "atari2600", "2600", "atari5200", "5200", "atari7800", "7800", "at00"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: false,
    touchProfile: "classic2",
  },
  cabemu: {
    id: "cabemu",
    system: "Arcade",
    aliases: ["arcade", "mame", "cab"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: true,
    optionalInBundle: true,
    touchProfile: "arcade6",
  },
  cvemu: {
    id: "cvemu",
    system: "ColecoVision",
    aliases: ["coleco", "colecovision", "cv"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: false,
    touchProfile: "classic2",
  },
  dcemu: {
    id: "dcemu",
    system: "Dreamcast",
    aliases: ["dc", "dreamcast"],
    requiresGpu: true,
    gpuPlugin: true,
    multiFile: true,
    touchProfile: "dc",
  },
  dsemu: {
    id: "dsemu",
    system: "Nintendo DS",
    aliases: ["ds", "nds", "nintendods"],
    requiresGpu: false,
    gpuPlugin: true,
    multiFile: false,
    pointerInput: "touchscreen",
    touchProfile: "ds",
  },
  gbaemu: {
    id: "gbaemu",
    system: "Game Boy Advance",
    aliases: ["gba", "gameboyadvance"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: false,
    touchProfile: "gba",
  },
  gbemu: {
    id: "gbemu",
    system: "Game Boy / Game Boy Color",
    aliases: ["gb", "gbc", "gameboy", "gameboycolor"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: false,
    touchProfile: "gb",
  },
  ivemu: {
    id: "ivemu",
    system: "Intellivision",
    aliases: ["intv", "intellivision", "iv"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: false,
    touchProfile: "classic2",
  },
  lynxemu: {
    id: "lynxemu",
    system: "Atari Lynx",
    aliases: ["lynx", "atarilynx"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: false,
    touchProfile: "gb",
  },
  mdemu: {
    id: "mdemu",
    system: "Mega Drive / Genesis / Sega CD / 32X",
    aliases: ["md", "megadrive", "genesis", "segacd", "megacd", "32x", "sega32x"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: true,
    touchProfile: "md6",
  },
  msemu: {
    id: "msemu",
    system: "Master System / Game Gear",
    aliases: ["sms", "mastersystem", "gg", "gamegear", "ms"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: false,
    touchProfile: "gb",
  },
  n64emu: {
    id: "n64emu",
    system: "Nintendo 64",
    aliases: ["n64", "nintendo64"],
    requiresGpu: true,
    gpuPlugin: true,
    multiFile: false,
    touchProfile: "n64",
  },
  nesemu: {
    id: "nesemu",
    system: "NES / Famicom",
    aliases: ["nes", "famicom", "fds"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: true,
    pointerInput: "lightgun",
    touchProfile: "nes",
  },
  ngemu: {
    id: "ngemu",
    system: "Neo Geo",
    aliases: ["neogeo", "ng", "aes", "mvs"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: true,
    touchProfile: "arcade4",
  },
  ngpemu: {
    id: "ngpemu",
    system: "Neo Geo Pocket",
    aliases: ["ngp", "ngpc", "neogeopocket"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: false,
    touchProfile: "gb",
  },
  odemu: {
    id: "odemu",
    system: "Odyssey 2 / Videopac",
    aliases: ["o2", "odyssey2", "videopac", "od"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: false,
    touchProfile: "classic2",
  },
  pcemu: {
    id: "pcemu",
    system: "PC Engine / TurboGrafx-16",
    aliases: ["pce", "pcecd", "tg16", "tgcd", "turbografx", "pcengine"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: true,
    touchProfile: "gb",
  },
  ps1emu: {
    id: "ps1emu",
    system: "PlayStation",
    aliases: ["ps1", "psx", "playstation"],
    requiresGpu: false,
    gpuPlugin: true,
    multiFile: true,
    touchProfile: "ps1",
  },
  sgemu: {
    id: "sgemu",
    system: "SG-1000",
    aliases: ["sg1000", "sg"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: false,
    touchProfile: "gb",
  },
  snesemu: {
    id: "snesemu",
    system: "Super Nintendo / Super Famicom",
    aliases: ["snes", "sfc", "superfamicom", "supernintendo"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: true,
    touchProfile: "snes",
  },
  vexemu: {
    id: "vexemu",
    system: "Vectrex",
    aliases: ["vectrex", "vex"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: true,
    touchProfile: "arcade4",
  },
  wsemu: {
    id: "wsemu",
    system: "WonderSwan / WonderSwan Color",
    aliases: ["ws", "wsc", "wonderswan"],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: false,
    touchProfile: "gb",
  },
});

const ALIAS_MAP = new Map();
for (const entry of Object.values(CORE_CATALOG)) {
  ALIAS_MAP.set(entry.id, entry.id);
  for (const alias of entry.aliases) {
    ALIAS_MAP.set(alias.toLowerCase(), entry.id);
  }
}

/**
 * Resolves a core ID or friendly system alias to a canonical emuforge core ID.
 * Unknown valid core IDs matching `^[a-z][a-z0-9]{1,30}$` are returned as-is so
 * future emuforge cores work automatically without code updates.
 */
export function resolveCoreId(input, manifest = null) {
  if (!input || typeof input !== "string") return null;
  const key = input.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (!key) return null;

  if (manifest && manifest.aliases && manifest.aliases[key]) {
    return manifest.aliases[key];
  }
  if (manifest && manifest.cores && manifest.cores[key]) {
    return key;
  }
  if (ALIAS_MAP.has(key)) {
    return ALIAS_MAP.get(key);
  }
  if (/^[a-z][a-z0-9]{1,30}$/.test(key)) {
    return key;
  }
  return null;
}

/**
 * Returns catalog metadata for a core ID, or a safe default for future cores.
 */
export function coreMeta(coreId) {
  return CORE_CATALOG[coreId] || {
    id: coreId,
    system: coreId,
    aliases: [coreId],
    requiresGpu: false,
    gpuPlugin: false,
    multiFile: true,
    touchProfile: "snes",
  };
}

/**
 * Detects whether a filename is a multi-file disc descriptor or companion image.
 */
export function isDiscDescriptorName(name) {
  const lower = String(name || "").toLowerCase();
  return (
    lower.endsWith(".cue") ||
    lower.endsWith(".gdi") ||
    lower.endsWith(".chd") ||
    lower.endsWith(".iso") ||
    lower.endsWith(".m3u") ||
    lower.endsWith(".cdi") ||
    lower.endsWith(".ccd")
  );
}

/**
 * Given a list of file names/entries, picks the primary entry to open
 * (prefers `.cue`, `.gdi`, `.m3u`, `.chd`, `.iso` over raw `.bin`/`.raw` tracks).
 */
export function pickPrimaryFile(files) {
  if (!Array.isArray(files) || files.length === 0) return null;
  const priority = [".m3u", ".cue", ".gdi", ".ccd", ".chd", ".cdi", ".iso"];
  for (const ext of priority) {
    const found = files.find((f) => String(f.name || "").toLowerCase().endsWith(ext));
    if (found) return found;
  }
  return files[0];
}
