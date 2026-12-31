/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Reference JavaScript overlay for wasmemu power users (`overlay: "none"`).
 *
 * Demonstrates how to disable the built-in `wasmemu-ui.wasm` mini-frontend and
 * touch controls and build a completely custom DOM pause menu + virtual touch
 * overlay on top of the public `PlayerHandle` API.
 */

import { createTouchOverlay } from "./touch.mjs";

function el(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

/**
 * Attaches a custom HTML/CSS pause menu and virtual touch controller to a
 * `PlayerHandle` mounted with `{ overlay: "none" }`.
 */
export function attachCustomJsOverlay(player, container, options = {}) {
  const host = typeof container === "string" ? document.querySelector(container) : container;
  if (!host) throw new Error("attachCustomJsOverlay: container not found");

  const root = el("div", "cjs-root");
  host.style.position = host.style.position || "relative";
  host.appendChild(root);

  const hudBtn = el("button", "cjs-hud-btn", "Menu");
  hudBtn.type = "button";
  hudBtn.addEventListener("click", () => player.toggleMenu());
  root.appendChild(hudBtn);

  const touch = createTouchOverlay({
    root,
    onChange(next) {
      player.setExternalInput({
        buttons: next.buttons,
        axes: next.axes,
        triggers: [0, 0],
      });
    },
    onMenuToggle() {
      player.toggleMenu();
    },
  });
  if (options.touch) touch.setMode(options.touch);

  const backdrop = el("div", "cjs-backdrop");
  backdrop.hidden = true;
  const dialog = el("div", "cjs-dialog");
  const head = el("div", "cjs-head");
  const title = el("h3", "cjs-title", "Paused");
  const closeBtn = el("button", "cjs-btn", "Resume");
  closeBtn.type = "button";
  closeBtn.addEventListener("click", () => player.closeMenu());
  head.append(title, closeBtn);

  const tabsBar = el("div", "cjs-tabs");
  const body = el("div", "cjs-body");
  dialog.append(head, tabsBar, body);
  backdrop.appendChild(dialog);
  root.appendChild(backdrop);

  backdrop.addEventListener("click", (ev) => {
    if (ev.target === backdrop) player.closeMenu();
  });

  const TABS = [
    ["quick", "Quick"],
    ["states", "Save States"],
    ["settings", "Core Settings"],
    ["display", "Display"],
    ["controls", "Touch & Keys"],
  ];
  let activeTab = "quick";
  let listeningBit = null;

  function renderRow(label, control, hint = "") {
    const row = el("div", "cjs-row");
    const left = el("div", "cjs-row-label");
    left.appendChild(el("span", "", label));
    if (hint) left.appendChild(el("small", "cjs-hint", hint));
    row.append(left, control);
    return row;
  }

  async function renderBody() {
    body.replaceChildren();
    const hello = player.getHello();
    const settings = player.getSettings();
    const disp = player.getDisplay();

    if (activeTab === "quick") {
      const mk = (text, cls, fn) => {
        const b = el("button", `cjs-btn ${cls}`.trim(), text);
        b.type = "button";
        b.addEventListener("click", fn);
        body.appendChild(b);
      };
      mk("Resume", "cjs-primary", () => player.closeMenu());
      mk("Soft Reset", "", () => {
        player.reset(false);
        player.closeMenu();
      });
      mk("Hard Reset", "", () => {
        player.reset(true);
        player.closeMenu();
      });
      mk("Screenshot", "", async () => {
        const url = await player.screenshot();
        if (!url) return;
        const a = document.createElement("a");
        a.href = url;
        a.download = `${player.coreId}-screenshot.png`;
        a.click();
      });
      mk("Export Battery Save", "", () => player.exportSave());
      mk("Close Game", "cjs-danger", () => player.closeGame());
      return;
    }

    if (activeTab === "states") {
      const list = await player.listStates().catch(() => []);
      const bySlot = new Map(list.map((s) => [s.slot, s]));
      const grid = el("div", "cjs-slot-grid");
      for (let slot = 0; slot < 6; slot++) {
        const rec = bySlot.get(slot);
        const card = el("div", "cjs-slot");
        card.appendChild(el("strong", "", `Slot ${slot + 1}`));
        if (rec?.thumb) {
          const img = document.createElement("img");
          img.src = rec.thumb;
          img.alt = `Slot ${slot + 1}`;
          img.className = "cjs-thumb";
          card.appendChild(img);
        } else {
          card.appendChild(el("div", "cjs-empty", rec ? "Saved" : "Empty"));
        }
        const row = el("div", "cjs-slot-btns");
        const saveBtn = el("button", "cjs-btn cjs-primary", "Save");
        saveBtn.type = "button";
        saveBtn.addEventListener("click", () => {
          player.saveState(slot);
          setTimeout(renderBody, 150);
        });
        const loadBtn = el("button", "cjs-btn", "Load");
        loadBtn.type = "button";
        loadBtn.disabled = !rec;
        loadBtn.addEventListener("click", () => player.loadState(slot));
        row.append(saveBtn, loadBtn);
        if (rec) {
          const delBtn = el("button", "cjs-btn cjs-danger", "Delete");
          delBtn.type = "button";
          delBtn.addEventListener("click", async () => {
            await player.deleteState(slot);
            renderBody();
          });
          row.appendChild(delBtn);
        }
        card.appendChild(row);
        grid.appendChild(card);
      }
      body.appendChild(grid);
      return;
    }

    if (activeTab === "settings") {
      const coreOpts = (hello?.settings || []).filter((s) => s.owner !== "app");
      if (!coreOpts.length) {
        body.appendChild(el("p", "cjs-hint", "This core exposes no additional hardware settings."));
        return;
      }
      for (const s of coreOpts) {
        const val = settings[s.id] ?? s.default;
        let ctrl;
        if (s.kind === "toggle") {
          ctrl = document.createElement("input");
          ctrl.type = "checkbox";
          ctrl.checked = Boolean(val);
          ctrl.addEventListener("change", () => player.setSetting(s.id, ctrl.checked));
        } else if (s.kind === "choice") {
          ctrl = el("select", "cjs-select");
          for (const choice of s.choices || []) {
            const opt = document.createElement("option");
            opt.value = String(choice);
            opt.textContent = String(choice);
            opt.selected = String(choice) === String(val);
            ctrl.appendChild(opt);
          }
          ctrl.addEventListener("change", () => player.setSetting(s.id, ctrl.value));
        } else {
          ctrl = document.createElement("input");
          ctrl.type = "range";
          ctrl.min = String(s.min ?? 0);
          ctrl.max = String(s.max ?? 100);
          ctrl.step = String(s.step ?? 1);
          ctrl.value = String(val ?? s.default ?? 0);
          ctrl.addEventListener("change", () => player.setSetting(s.id, Number(ctrl.value)));
        }
        body.appendChild(renderRow(s.name || s.id, ctrl, s.at_reset ? "Applies on reset" : ""));
      }
      const resetAll = el("button", "cjs-btn cjs-danger", "Reset Core Settings");
      resetAll.type = "button";
      resetAll.addEventListener("click", () => {
        player.resetSettings();
        renderBody();
      });
      body.appendChild(resetAll);
      return;
    }

    if (activeTab === "display") {
      const aspectSel = el("select", "cjs-select");
      for (const mode of ["console", "4:3", "16:9", "stretch"]) {
        const opt = document.createElement("option");
        opt.value = mode;
        opt.textContent = mode;
        opt.selected = disp.aspect === mode;
        aspectSel.appendChild(opt);
      }
      aspectSel.addEventListener("change", () => player.setDisplay({ aspect: aspectSel.value }));
      body.appendChild(renderRow("Aspect Ratio", aspectSel));

      const intChk = document.createElement("input");
      intChk.type = "checkbox";
      intChk.checked = disp.integerScale;
      intChk.addEventListener("change", () => player.setDisplay({ integerScale: intChk.checked }));
      body.appendChild(renderRow("Integer Scaling", intChk));

      const smoothChk = document.createElement("input");
      smoothChk.type = "checkbox";
      smoothChk.checked = disp.smoothScaling;
      smoothChk.addEventListener("change", () => player.setDisplay({ smoothScaling: smoothChk.checked }));
      body.appendChild(renderRow("Smooth Scaling", smoothChk));

      const vol = document.createElement("input");
      vol.type = "range";
      vol.min = "0";
      vol.max = "100";
      vol.value = String(Math.round(disp.volume * 100));
      vol.addEventListener("input", () => player.setDisplay({ volume: Number(vol.value) / 100 }));
      body.appendChild(renderRow("Volume", vol));

      const fullBtn = el("button", "cjs-btn", disp.fullscreen ? "Exit Fullscreen" : "Fullscreen");
      fullBtn.type = "button";
      fullBtn.addEventListener("click", () => player.setFullscreen(!disp.fullscreen));
      body.appendChild(renderRow("Fullscreen", fullBtn));
      return;
    }

    if (activeTab === "controls") {
      const tSel = el("select", "cjs-select");
      for (const mode of ["auto", "on", "off"]) {
        const opt = document.createElement("option");
        opt.value = mode;
        opt.textContent = mode;
        opt.selected = touch.getMode() === mode;
        tSel.appendChild(opt);
      }
      tSel.addEventListener("change", () => touch.setMode(tSel.value));
      body.appendChild(renderRow("JS Touch Controls", tSel));

      const km = player.getKeyMap();
      const btns = hello?.buttons || [];
      for (let i = 0; i < btns.length && i < 32; i++) {
        const mapBtn = el("button", "cjs-btn", listeningBit === i ? "Press key..." : (km[i] || "Unbound"));
        mapBtn.type = "button";
        mapBtn.addEventListener("click", () => {
          listeningBit = i;
          renderBody();
        });
        body.appendChild(renderRow(btns[i].name || `Button ${i + 1}`, mapBtn));
      }
    }
  }

  function renderTabs() {
    tabsBar.replaceChildren();
    for (const [id, label] of TABS) {
      const btn = el("button", `cjs-tab ${id === activeTab ? "is-active" : ""}`, label);
      btn.type = "button";
      btn.addEventListener("click", () => {
        activeTab = id;
        listeningBit = null;
        renderTabs();
        renderBody();
      });
      tabsBar.appendChild(btn);
    }
  }

  const onKeyDown = (ev) => {
    if (listeningBit === null) return;
    ev.preventDefault();
    if (ev.code !== "Escape") {
      const next = { ...player.getKeyMap(), [listeningBit]: ev.code };
      player.setKeyMap(next);
    }
    listeningBit = null;
    renderBody();
  };
  window.addEventListener("keydown", onKeyDown);

  const onPointerDown = (ev) => {
    if (ev.pointerType === "touch") touch.noteTouchActivity();
  };
  host.addEventListener("pointerdown", onPointerDown);

  const unsubCore = player.on("coreLoaded", ({ hello, coreId }) => {
    touch.configure(hello?.buttons || [], coreId === "n64emu" ? "n64" : coreId === "dcemu" ? "dc" : coreId === "ps1emu" ? "ps1" : "snes");
  });
  const unsubMenu = player.on("menuToggle", ({ open, coreId }) => {
    title.textContent = `Menu (${coreId})`;
    backdrop.hidden = !open;
    if (open) {
      touch.reset();
      renderTabs();
      renderBody();
    }
  });
  const unsubClose = player.on("close", () => {
    backdrop.hidden = true;
    touch.reset();
  });

  if (player.getHello()) {
    touch.configure(player.getHello().buttons || [], "snes");
  }

  return {
    destroy() {
      window.removeEventListener("keydown", onKeyDown);
      host.removeEventListener("pointerdown", onPointerDown);
      unsubCore();
      unsubMenu();
      unsubClose();
      touch.destroy();
      root.remove();
    },
  };
}
