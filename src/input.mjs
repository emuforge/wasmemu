/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Unified input engine for wasmemu:
 * - Dynamic keyboard & gamepad mapping from `core.hello.buttons`
 * - Multi-player W3C Gamepad API polling (digital buttons, sticks, analog triggers)
 * - Custom key/gamepad remapping
 * - 4-way gamepad + keyboard navigation for the in-game pause/settings overlay
 */

export const DEFAULT_PAD_KEYS = Object.freeze({
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  south: "KeyZ",
  east: "KeyX",
  west: "KeyA",
  north: "KeyS",
  l1: "KeyQ",
  r1: "KeyE",
  l2: "Digit1",
  r2: "Digit2",
  l3: "KeyV",
  r3: "KeyB",
  select: "ShiftRight",
  start: "Enter",
});

export const PAD_BUTTON_INDEX = Object.freeze({
  south: 0,
  east: 1,
  west: 2,
  north: 3,
  l1: 4,
  r1: 5,
  l2: 6,
  r2: 7,
  select: 8,
  start: 9,
  l3: 10,
  r3: 11,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
  mode: 16,
});

export function formatKeyCode(code) {
  if (!code) return "-";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  const labels = {
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    ShiftLeft: "L-Shift",
    ShiftRight: "R-Shift",
    ControlLeft: "L-Ctrl",
    ControlRight: "R-Ctrl",
    AltLeft: "L-Alt",
    AltRight: "R-Alt",
    Space: "Space",
    Enter: "Enter",
    Backspace: "Bksp",
    Tab: "Tab",
    Escape: "Esc",
  };
  return labels[code] || code;
}

/**
 * Builds default keyboard bindings `{ [buttonIndex]: KeyboardEvent.code }` from `core.hello.buttons`.
 */
export function buildDefaultKeyMap(buttons) {
  const defs = Array.isArray(buttons) ? buttons : [];
  const map = {};
  const used = new Set();

  for (let i = 0; i < defs.length && i < 32; i++) {
    const pad = defs[i]?.pad;
    if (pad && DEFAULT_PAD_KEYS[pad] && !used.has(DEFAULT_PAD_KEYS[pad])) {
      map[i] = DEFAULT_PAD_KEYS[pad];
      used.add(DEFAULT_PAD_KEYS[pad]);
    }
  }
  return map;
}

/**
 * Builds default gamepad button index bindings `{ [buttonIndex]: gamepadButtonIndex }`.
 */
export function buildDefaultPadMap(buttons) {
  const defs = Array.isArray(buttons) ? buttons : [];
  const map = {};
  for (let i = 0; i < defs.length && i < 32; i++) {
    const pad = defs[i]?.pad;
    if (pad && Object.prototype.hasOwnProperty.call(PAD_BUTTON_INDEX, pad)) {
      map[i] = PAD_BUTTON_INDEX[pad];
    }
  }
  return map;
}

function gpPressed(btns, idx) {
  const b = btns && btns[idx];
  return Boolean(b && (b.pressed || b.value > 0.5));
}

function axisToI16(v) {
  if (!Number.isFinite(v)) return 0;
  const clamped = Math.max(-1, Math.min(1, v));
  return (Math.sign(clamped) * Math.round(Math.abs(clamped) * 32767)) | 0;
}

function triggerToU16(v) {
  if (!Number.isFinite(v)) return 0;
  const clamped = Math.max(0, Math.min(1, v));
  return Math.round(clamped * 65535) & 0xffff;
}

/**
 * Samples one W3C Gamepad into `{ buttons, axes, triggers, menuChord, nav }` for the core.
 */
export function sampleGamepad(gp, buttons, padMap, deadzone = 0.4) {
  const defs = Array.isArray(buttons) ? buttons : [];
  const b = gp?.buttons || [];
  const ax = gp?.axes || [];
  const hasL2 = defs.some((d) => d && d.pad === "l2");
  const hasR2 = defs.some((d) => d && d.pad === "r2");

  let up = gpPressed(b, 12) || (ax[1] !== undefined && ax[1] < -deadzone) || (ax[7] !== undefined && ax[7] < -deadzone);
  let down = gpPressed(b, 13) || (ax[1] !== undefined && ax[1] > deadzone) || (ax[7] !== undefined && ax[7] > deadzone);
  let left = gpPressed(b, 14) || (ax[0] !== undefined && ax[0] < -deadzone) || (ax[6] !== undefined && ax[6] < -deadzone);
  let right = gpPressed(b, 15) || (ax[0] !== undefined && ax[0] > deadzone) || (ax[6] !== undefined && ax[6] > deadzone);

  if (gp.mapping !== "standard" && ax.length > 9 && ax[9] >= -1.05 && ax[9] <= 1.05) {
    const pov = ax[9];
    if (pov < -0.6 || pov > 0.85) up = true;
    if (pov > -0.25 && pov < 0.55) down = true;
    if (pov > 0.3 && pov <= 1.05) left = true;
    if (pov > -0.85 && pov < -0.05) right = true;
  }

  let mask = 0;
  for (let i = 0; i < defs.length && i < 32; i++) {
    const pad = defs[i]?.pad;
    const mapped = padMap && Object.prototype.hasOwnProperty.call(padMap, i) ? padMap[i] : null;
    let hit = false;
    if (mapped !== null && mapped !== undefined) {
      if (pad === "up" && mapped === 12) hit = up;
      else if (pad === "down" && mapped === 13) hit = down;
      else if (pad === "left" && mapped === 14) hit = left;
      else if (pad === "right" && mapped === 15) hit = right;
      else if (pad === "l1" && mapped === 4) hit = gpPressed(b, 4) || (!hasL2 && gpPressed(b, 6));
      else if (pad === "r1" && mapped === 5) hit = gpPressed(b, 5) || (!hasR2 && gpPressed(b, 7));
      else hit = gpPressed(b, mapped);
    }
    if (hit) mask |= 1 << i;
  }

  // Axes follow emuforge's convention: [lx, -ly, rx, -ry] in i16.
  const axes = [
    axisToI16(ax[0] || 0),
    axisToI16(-(ax[1] || 0)),
    axisToI16(ax[2] || 0),
    axisToI16(-(ax[3] || 0)),
  ];
  const triggers = [
    triggerToU16(b[6]?.value ?? (gpPressed(b, 6) ? 1 : 0)),
    triggerToU16(b[7]?.value ?? (gpPressed(b, 7) ? 1 : 0)),
  ];

  // Menu toggle: Guide/Home (16) OR Select+Start (8+9) OR L3+R3 (10+11).
  const menuChord =
    gpPressed(b, 16) ||
    (gpPressed(b, 8) && gpPressed(b, 9)) ||
    (gpPressed(b, 10) && gpPressed(b, 11));

  const nav = {
    up,
    down,
    left,
    right,
    confirm: gpPressed(b, 0),
    back: gpPressed(b, 1),
    prevTab: gpPressed(b, 4),
    nextTab: gpPressed(b, 5),
  };

  return {
    buttons: mask >>> 0,
    axes,
    triggers,
    menuChord,
    nav,
    active:
      mask !== 0 ||
      menuChord ||
      Math.abs(ax[0] || 0) > deadzone ||
      Math.abs(ax[1] || 0) > deadzone ||
      Math.abs(ax[2] || 0) > deadzone ||
      Math.abs(ax[3] || 0) > deadzone,
  };
}

/**
 * Repeater helper for 4-way gamepad navigation inside menus (initial delay + smooth repeat).
 */
export function createNavRepeater({ initialMs = 320, repeatMs = 110 } = {}) {
  const state = new Map();
  return {
    step(actions, now) {
      const fired = [];
      for (const [name, held] of Object.entries(actions)) {
        const prev = state.get(name);
        if (!held) {
          state.delete(name);
          continue;
        }
        if (!prev) {
          state.set(name, { nextAt: now + initialMs });
          fired.push(name);
        } else if (now >= prev.nextAt && (name === "up" || name === "down" || name === "left" || name === "right")) {
          prev.nextAt = now + repeatMs;
          fired.push(name);
        }
      }
      return fired;
    },
    reset() {
      state.clear();
    },
  };
}
