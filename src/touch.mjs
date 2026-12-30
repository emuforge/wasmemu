/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Responsive multi-touch virtual controller overlay for wasmemu.
 * Dynamically adapts its buttons to `core.hello.buttons` and supports:
 * - Multi-touch D-pad with diagonal zones
 * - Analog thumbstick for 3D consoles (N64, Dreamcast, PlayStation)
 * - Face buttons, shoulders (L/R/L2/R2), Select/Start, and a dedicated Menu toggle
 * - Auto-show on touch input and auto-hide when a physical gamepad is active
 */

export function createTouchOverlay({ root, onChange, onMenuToggle }) {
  const layer = document.createElement("div");
  layer.className = "we-touch-layer";
  layer.hidden = true;
  root.appendChild(layer);

  let buttons = [];
  let mask = 0;
  let axes = [0, 0, 0, 0];
  let mode = "auto"; // "auto" | "on" | "off"
  let visible = false;
  let opacity = 0.72;
  let scale = 1.0;

  const activePointers = new Map(); // pointerId -> { kind, bit, padEl }
  let dpadMask = 0;
  let buttonMask = 0;

  function emit() {
    mask = (dpadMask | buttonMask) >>> 0;
    onChange({ buttons: mask, axes: axes.slice() });
  }

  function findBit(padRole) {
    return buttons.findIndex((b) => b && b.pad === padRole);
  }

  function updateVisibility() {
    const show = mode === "on" || (mode === "auto" && visible);
    layer.hidden = !show;
    layer.style.setProperty("--we-touch-opacity", String(opacity));
    layer.style.setProperty("--we-touch-scale", String(scale));
  }

  function buildButton(label, bit, extraClass = "") {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `we-tbtn ${extraClass}`.trim();
    el.textContent = label;
    el.setAttribute("aria-label", label);
    el.dataset.bit = String(bit);

    const press = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      el.setPointerCapture?.(ev.pointerId);
      activePointers.set(ev.pointerId, { kind: "btn", bit, el });
      el.classList.add("is-down");
      recomputeButtons();
    };
    const release = (ev) => {
      if (!activePointers.has(ev.pointerId)) return;
      ev.preventDefault();
      activePointers.delete(ev.pointerId);
      el.classList.remove("is-down");
      recomputeButtons();
    };
    el.addEventListener("pointerdown", press);
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", release);
    return el;
  }

  function recomputeButtons() {
    let m = 0;
    for (const p of activePointers.values()) {
      if (p.kind === "btn" && p.bit >= 0) m |= 1 << p.bit;
    }
    buttonMask = m >>> 0;
    emit();
  }

  function buildDpad(bits) {
    const pad = document.createElement("div");
    pad.className = "we-tdpad";
    const crossV = document.createElement("div");
    crossV.className = "we-tdpad-v";
    const crossH = document.createElement("div");
    crossH.className = "we-tdpad-h";
    pad.append(crossV, crossH);

    const updateDpad = (ev) => {
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const dx = (ev.clientX - cx) / Math.max(1, rect.width * 0.5);
      const dy = (ev.clientY - cy) / Math.max(1, rect.height * 0.5);
      const dead = 0.22;
      let m = 0;
      if (dy < -dead && bits.up >= 0) m |= 1 << bits.up;
      if (dy > dead && bits.down >= 0) m |= 1 << bits.down;
      if (dx < -dead && bits.left >= 0) m |= 1 << bits.left;
      if (dx > dead && bits.right >= 0) m |= 1 << bits.right;
      dpadMask = m >>> 0;
      pad.classList.toggle("is-up", dy < -dead);
      pad.classList.toggle("is-down", dy > dead);
      pad.classList.toggle("is-left", dx < -dead);
      pad.classList.toggle("is-right", dx > dead);
      emit();
    };

    let dpadPointer = null;
    pad.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      dpadPointer = ev.pointerId;
      pad.setPointerCapture?.(ev.pointerId);
      updateDpad(ev);
    });
    pad.addEventListener("pointermove", (ev) => {
      if (ev.pointerId !== dpadPointer) return;
      ev.preventDefault();
      updateDpad(ev);
    });
    const endDpad = (ev) => {
      if (ev.pointerId !== dpadPointer) return;
      ev.preventDefault();
      dpadPointer = null;
      dpadMask = 0;
      pad.classList.remove("is-up", "is-down", "is-left", "is-right");
      emit();
    };
    pad.addEventListener("pointerup", endDpad);
    pad.addEventListener("pointercancel", endDpad);
    return pad;
  }

  function buildStick() {
    const base = document.createElement("div");
    base.className = "we-tstick";
    const knob = document.createElement("div");
    knob.className = "we-tstick-knob";
    base.appendChild(knob);

    let stickPointer = null;
    const updateStick = (ev) => {
      const rect = base.getBoundingClientRect();
      const radius = Math.max(1, rect.width * 0.42);
      const dx = ev.clientX - (rect.left + rect.width * 0.5);
      const dy = ev.clientY - (rect.top + rect.height * 0.5);
      const dist = Math.hypot(dx, dy);
      const clampedDist = Math.min(dist, radius);
      const angle = Math.atan2(dy, dx);
      const nx = dist > 0 ? (Math.cos(angle) * clampedDist) / radius : 0;
      const ny = dist > 0 ? (Math.sin(angle) * clampedDist) / radius : 0;
      knob.style.transform = `translate(${(nx * radius * 0.72).toFixed(1)}px, ${(ny * radius * 0.72).toFixed(1)}px)`;
      axes[0] = Math.round(nx * 32767);
      axes[1] = Math.round(-ny * 32767);
      emit();
    };

    base.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      stickPointer = ev.pointerId;
      base.setPointerCapture?.(ev.pointerId);
      updateStick(ev);
    });
    base.addEventListener("pointermove", (ev) => {
      if (ev.pointerId !== stickPointer) return;
      ev.preventDefault();
      updateStick(ev);
    });
    const endStick = (ev) => {
      if (ev.pointerId !== stickPointer) return;
      ev.preventDefault();
      stickPointer = null;
      knob.style.transform = "translate(0px, 0px)";
      axes[0] = 0;
      axes[1] = 0;
      emit();
    };
    base.addEventListener("pointerup", endStick);
    base.addEventListener("pointercancel", endStick);
    return base;
  }

  function configure(helloButtons, profile = "snes") {
    buttons = Array.isArray(helloButtons) ? helloButtons : [];
    activePointers.clear();
    dpadMask = 0;
    buttonMask = 0;
    axes = [0, 0, 0, 0];
    layer.replaceChildren();

    const topRow = document.createElement("div");
    topRow.className = "we-touch-shoulders";
    const leftShoulders = document.createElement("div");
    leftShoulders.className = "we-touch-group";
    const rightShoulders = document.createElement("div");
    rightShoulders.className = "we-touch-group";

    for (const role of ["l2", "l1"]) {
      const idx = findBit(role);
      if (idx >= 0) leftShoulders.appendChild(buildButton(buttons[idx].name || role.toUpperCase(), idx, "we-tbtn-shoulder"));
    }
    for (const role of ["r1", "r2"]) {
      const idx = findBit(role);
      if (idx >= 0) rightShoulders.appendChild(buildButton(buttons[idx].name || role.toUpperCase(), idx, "we-tbtn-shoulder"));
    }
    topRow.append(leftShoulders, rightShoulders);

    const midRow = document.createElement("div");
    midRow.className = "we-touch-main";

    const leftZone = document.createElement("div");
    leftZone.className = "we-touch-left";
    const dpadBits = {
      up: findBit("up"),
      down: findBit("down"),
      left: findBit("left"),
      right: findBit("right"),
    };
    if (dpadBits.up >= 0 || dpadBits.left >= 0) {
      leftZone.appendChild(buildDpad(dpadBits));
    }
    if (profile === "n64" || profile === "dc" || profile === "ps1") {
      leftZone.appendChild(buildStick());
    }

    const rightZone = document.createElement("div");
    rightZone.className = "we-touch-right";
    const diamond = document.createElement("div");
    diamond.className = "we-tdiamond";
    for (const [role, slotClass] of [
      ["north", "we-slot-n"],
      ["west", "we-slot-w"],
      ["east", "we-slot-e"],
      ["south", "we-slot-s"],
    ]) {
      const idx = findBit(role);
      if (idx >= 0) {
        diamond.appendChild(buildButton(buttons[idx].name || role.toUpperCase(), idx, `we-tbtn-face ${slotClass}`));
      }
    }
    rightZone.appendChild(diamond);
    midRow.append(leftZone, rightZone);

    const bottomRow = document.createElement("div");
    bottomRow.className = "we-touch-meta";
    const selectIdx = findBit("select");
    if (selectIdx >= 0) {
      bottomRow.appendChild(buildButton(buttons[selectIdx].name || "Select", selectIdx, "we-tbtn-pill"));
    }
    const menuBtn = document.createElement("button");
    menuBtn.type = "button";
    menuBtn.className = "we-tbtn we-tbtn-pill we-tbtn-menu";
    menuBtn.textContent = "Menu";
    menuBtn.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      onMenuToggle();
    });
    bottomRow.appendChild(menuBtn);

    const startIdx = findBit("start");
    if (startIdx >= 0) {
      bottomRow.appendChild(buildButton(buttons[startIdx].name || "Start", startIdx, "we-tbtn-pill"));
    }

    layer.append(topRow, midRow, bottomRow);
    updateVisibility();
  }

  return {
    configure,
    setMode(nextMode) {
      if (nextMode === "auto" || nextMode === "on" || nextMode === "off") {
        mode = nextMode;
        updateVisibility();
      }
    },
    getMode() {
      return mode;
    },
    setOpacity(nextOpacity) {
      opacity = Math.max(0.2, Math.min(1, Number(nextOpacity) || 0.72));
      updateVisibility();
    },
    setScale(nextScale) {
      scale = Math.max(0.7, Math.min(1.4, Number(nextScale) || 1.0));
      updateVisibility();
    },
    noteTouchActivity() {
      if (!visible) {
        visible = true;
        updateVisibility();
      }
    },
    noteGamepadActivity() {
      if (mode === "auto" && visible) {
        visible = false;
        updateVisibility();
      }
    },
    reset() {
      activePointers.clear();
      dpadMask = 0;
      buttonMask = 0;
      axes = [0, 0, 0, 0];
      emit();
    },
    destroy() {
      layer.remove();
    },
  };
}
