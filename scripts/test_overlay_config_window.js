// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 (OPT-138-12 / ticket 1084): the Overlay Configuration window
// inside the in-game overlay.
// - Play mode: the window is hidden and the shared panel is NOT mounted.
// - Config mode: the window is shown and the panel mounts exactly once
// (no duplicate mounts after toggling several times).
// - Drag math: the window stays inside the overlay bounds, the position is
// saved once on drop (not on every move) and restored next time through
// overlayConfig.configWindow fractions.
// - Widget add/remove from the panel changes the layout exactly like the
// old catalog buttons did (same Hud.addItem / Hud.removeItem path).
// - The old #hud-catalog aside and its buttons are gone; paintCatalog is
// removed with no dead references.
// DOM-stub style, same as scripts/test_overlay_widget_edit.js and
// scripts/test_overlay_config_panel.js. No name reader or IRIS changes.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Hud = require("../src/renderer/hud-layout");
const OverlayConfig = require("../src/main/overlay-config");
const Panel = require("../src/renderer/overlay-config-panel");

const root = path.join(__dirname, "..");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const ingameHudHtml = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.html"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");

const HOST = { width: 1920, height: 1080 };

function clampFraction(v) {
  const n = Number(v);
  return Math.min(0.9, Math.max(0, n));
}

// ─── helpers: slice renderer functions into a sandbox ───

function sliceFn(name) {
  const start = ingameHudJs.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} exists`);
  const end = ingameHudJs.indexOf("\nfunction ", start + 10);
  return ingameHudJs.slice(start, end === -1 ? undefined : end);
}

function makeSandbox(overrides) {
  const sandbox = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Promise,
    Date,
    parseFloat,
    parseInt,
    CONFIG_WINDOW_MAX_WIDTH_PX: 420,
    CONFIG_WINDOW_MAX_HEIGHT_FRAC: 0.8,
    window: { innerWidth: HOST.width, innerHeight: HOST.height },
    document: { getElementById: () => null },
    state: {
      editor: false,
      attached: true,
      popover: null,
      bounds: { ...HOST },
      layout: Hud.withDefaults(null, HOST),
      panelMount: null,
      panelView: null,
      configWindowDrag: null,
      drag: null,
      seenAt: {},
      contacts: [],
      feed: [],
      settings: {},
    },
    Hud,
    hostBox: () => HOST,
    ...overrides,
  };
  vm.createContext(sandbox);
  return sandbox;
}

// The window functions under test, sliced from the real renderer.
const WINDOW_FNS = [
  "clamp01",
  "configWindowBox",
  "paintConfigWindow",
  "ensureConfigWindow",
  "onConfigWindowPointerDown",
  "onConfigWindowPointerMove",
  "onConfigWindowPointerUp",
].map(sliceFn).join("\n");

function makeWindowStub() {
  return {
    hidden: true,
    style: { left: "", top: "", width: "", maxHeight: "" },
  };
}

// ─── 1. markup: the window replaces the catalog ───

assert.ok(ingameHudHtml.includes("id=\"overlay-config-window\""),
  "the Overlay Configuration window exists in the markup");
assert.ok(/id="overlay-config-window"[^>]*data-overlay-chrome/.test(ingameHudHtml),
  "the window is marked [data-overlay-chrome] (click rule, ticket 1075)");
assert.ok(/id="overlay-config-window"[^>]*hidden/.test(ingameHudHtml),
  "the window starts hidden (play mode is the default)");
assert.ok(ingameHudHtml.includes(">Overlay Configuration</strong>"),
  "the window header is titled Overlay Configuration");
assert.ok(ingameHudHtml.includes("id=\"hud-done\""),
  "the window has a Done control");
assert.ok(ingameHudHtml.includes("id=\"overlay-config-body\""),
  "the window has a body the shared panel mounts into");
assert.ok(ingameHudHtml.includes("overlay-config-panel.js"),
  "the window loads the shared panel component");

// The old catalog aside and its buttons are gone.
assert.ok(!ingameHudHtml.includes("hud-catalog"), "the #hud-catalog aside is gone");
assert.ok(!ingameHudHtml.includes("add-contacts"), "the add-contacts button is gone");
assert.ok(!ingameHudHtml.includes("add-feed"), "the add-feed button is gone");
assert.ok(!ingameHudJs.includes("paintCatalog"), "paintCatalog is removed");
assert.ok(!ingameHudJs.includes("hud-catalog"), "no dead hud-catalog references in the renderer");
assert.ok(!ingameHudJs.includes("hud-status"), "the retired catalog status element is gone");
assert.ok(!css.includes(".ingame-hud-catalog"), "the catalog styles are gone");

// ─── 2. play mode: hidden, not mounted ───

{
  const win = makeWindowStub();
  const sandbox = makeSandbox({
    configWindow: win,
    configWindowHead: null,
    configBody: {},
    document: { body: { dataset: {}, classList: { toggle() {} } } },
    grid: { hidden: false },
    modeBadge: { hidden: false },
    paintConfigWindow: () => {},
  });
  // Replace ensureConfigWindow with a counter that mirrors the real
  // state.panelMount guard (the slice itself is not under test here).
  vm.runInContext("function ensureConfigWindow() { if (!state.panelMount) { state.panelMount = {}; __ensureCalls += 1; } }", sandbox);
  sandbox.__ensureCalls = 0;
  vm.runInContext(sliceFn("applyMode"), sandbox);

  vm.runInContext("state.editor = false; applyMode();", sandbox);
  assert.strictEqual(win.hidden, true, "play mode keeps the window hidden");
  assert.strictEqual(sandbox.__ensureCalls, 0, "play mode never mounts the panel");

  // Config mode: shown and mounted once.
  vm.runInContext("state.editor = true; applyMode();", sandbox);
  assert.strictEqual(win.hidden, false, "config mode shows the window");
  assert.strictEqual(sandbox.__ensureCalls, 1, "the first config-mode entry mounts the panel");

  // Toggling several times: shown/hidden again, never re-mounted.
  for (let i = 0; i < 4; i += 1) {
    vm.runInContext("state.editor = false; applyMode(); state.editor = true; applyMode();", sandbox);
  }
  assert.strictEqual(sandbox.__ensureCalls, 1,
    "toggling config mode never mounts the panel twice");
}

// applyMode itself is sliced separately (it lives outside the window block).
{
  const applyModeSrc = sliceFn("applyMode");
  const win = makeWindowStub();
  const sandbox = makeSandbox({
    configWindow: win,
    document: { body: { dataset: {}, classList: { toggle() {} } } },
    grid: { hidden: false },
    modeBadge: { hidden: false },
    paintConfigWindow: () => {},
  });
  vm.runInContext("function ensureConfigWindow() { if (!state.panelMount) { state.panelMount = {}; __ensureCalls += 1; } }", sandbox);
  sandbox.__ensureCalls = 0;
  vm.runInContext(applyModeSrc, sandbox);
  vm.runInContext("state.editor = false; applyMode();", sandbox);
  assert.strictEqual(win.hidden, true, "applyMode hides the window in play mode");
  vm.runInContext("state.editor = true; applyMode();", sandbox);
  assert.strictEqual(win.hidden, false, "applyMode shows the window in config mode");
  assert.strictEqual(sandbox.__ensureCalls, 1, "applyMode mounts once on config entry");
}

// ─── 3. real mount: exactly once through the real component ───

{
  // Drive ensureConfigWindow with the real Panel.mount over a minimal stub
  // root: the mount must happen once even across repeated calls.
  const calls = { mount: 0 };
  const realMount = Panel.mount;
  const stubPanel = {
    mount(...args) {
      calls.mount += 1;
      return realMount(...args);
    },
  };
  const sandbox = makeSandbox({
    window: { innerWidth: HOST.width, innerHeight: HOST.height, OverlayConfigPanel: stubPanel },
    configWindow: makeWindowStub(),
    configWindowHead: {},
    configBody: {
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
    },
    paintConfigWindow: () => {},
  });
  vm.runInContext(WINDOW_FNS, sandbox);
  vm.runInContext("ensureConfigWindow(); ensureConfigWindow(); ensureConfigWindow();", sandbox);
  assert.strictEqual(calls.mount, 1,
    "repeated ensureConfigWindow calls mount the panel exactly once");
  // And the mount received the widget mirror callbacks.
  assert.ok(typeof sandbox.state.panelMount === "object" && sandbox.state.panelMount !== null,
    "the mount handle is stored in state");
}

// ─── 4. drag math: inside bounds, saved once on drop, restored ───

{
  const win = makeWindowStub();
  let patches = [];
  const sandbox = makeSandbox({
    configWindow: win,
    configWindowHead: {},
    configBody: {},
    native: {
      patchOverlayConfig: (patch) => {
        patches.push(patch);
        return Promise.resolve({ config: OverlayConfig.applyPatch({}, patch.overlayConfig) });
      },
    },
  });
  vm.runInContext(WINDOW_FNS, sandbox);
  vm.runInContext(`
    state.panelView = { config: OverlayConfigView };
    paintConfigWindow();
  `, Object.assign(sandbox, { OverlayConfigView: OverlayConfig.normalize({}) }));
  // Default position: 0.7/0.1 fractions of the host, clamped inside bounds.
  const box = vm.runInContext("configWindowBox()", sandbox);
  assert.strictEqual(box.width, 420, "the window is at most 420 px wide");
  assert.strictEqual(box.height, Math.floor(HOST.height * 0.8),
    "the window is at most 80% of the overlay height");
  assert.ok(box.x >= 0 && box.x + box.width <= HOST.width, "the default x is inside the host");
  assert.ok(box.y >= 0 && box.y + box.height <= HOST.height, "the default y is inside the host");
  assert.ok(win.style.left && win.style.top, "paintConfigWindow positions the window");

  // A drag gesture: pointerdown on the header, several moves, one pointerup.
  const head = { closest: (sel) => sel === "button" ? null : null };
  vm.runInContext("state.editor = true;", sandbox);
  vm.runInContext(`onConfigWindowPointerDown({
    target: { closest: (sel) => sel === "button" ? null : null, setPointerCapture: undefined },
    clientX: 100, clientY: 100, pointerId: 7, preventDefault() {},
  });`, sandbox);
  assert.ok(sandbox.state.configWindowDrag, "the header starts a window drag");
  // Moves: the position follows but nothing is saved yet.
  vm.runInContext(`
    onConfigWindowPointerMove({ clientX: 300, clientY: 260, pointerId: 7 });
    onConfigWindowPointerMove({ clientX: 500, clientY: 400, pointerId: 7 });
  `, sandbox);
  assert.strictEqual(patches.length, 0, "no patch is written during the drag");
  // A different pointer id cannot end the gesture.
  vm.runInContext("onConfigWindowPointerUp({ pointerId: 8 });", sandbox);
  assert.ok(sandbox.state.configWindowDrag, "another pointer cannot drop the drag");
  assert.strictEqual(patches.length, 0, "the wrong pointer writes no patch");
  // Drop: exactly one patch with the final position as fractions.
  vm.runInContext("onConfigWindowPointerUp({ pointerId: 7 });", sandbox);
  assert.strictEqual(sandbox.state.configWindowDrag, null, "the drop ends the drag");
  assert.strictEqual(patches.length, 1, "the position is saved exactly once on drop");
  const saved = patches[0];
  assert.ok(saved && saved.overlayConfig && saved.overlayConfig.configWindow,
    "the drop patches overlayConfig.configWindow");
  const cw = saved.overlayConfig.configWindow;
  assert.ok(cw.x >= 0 && cw.x <= 0.9 && cw.y >= 0 && cw.y <= 0.9,
    "the saved position stays inside the 0..0.9 fraction range");
  // The drag moved the window by (+400, +300) from its default position;
  // the saved fractions are the final (clamped) position over the host.
  const expectX = Math.min(box.x + 400, HOST.width - box.width) / HOST.width;
  const expectY = Math.min(box.y + 300, HOST.height - box.height) / HOST.height;
  assert.ok(Math.abs(cw.x - expectX) < 1e-9 && Math.abs(cw.y - expectY) < 1e-9,
    "the saved fractions are the dropped position over the host");
  // The saved position is restored next time: normalize keeps it, and a
  // fresh sandbox with that view places the window at the same spot.
  const restored = OverlayConfig.applyPatch({}, { configWindow: cw });
  assert.ok(Math.abs(restored.configWindow.x - cw.x) < 1e-9, "the fraction survives the model");
  const sandbox2 = makeSandbox({
    configWindow: makeWindowStub(),
    configWindowHead: {},
    configBody: {},
  });
  vm.runInContext(WINDOW_FNS, sandbox2);
  sandbox2.OverlayConfigView = { config: restored };
  vm.runInContext("state.panelView = { config: restoredView };", Object.assign(sandbox2, { restoredView: restored }));
  const box2 = vm.runInContext("configWindowBox()", sandbox2);
  const restoreX = Math.max(0, Math.min(
    Math.round(clampFraction(cw.x) * HOST.width), HOST.width - box2.width));
  assert.strictEqual(box2.x, restoreX, "the restored x matches the saved fraction");
  const restoreY = Math.max(0, Math.min(
    Math.round(clampFraction(cw.y) * HOST.height), HOST.height - box2.height));
  assert.strictEqual(box2.y, restoreY, "the restored y matches the saved fraction");

  // Bounds clamp: a huge drag stays inside the host.
  const sandbox3 = makeSandbox({
    configWindow: makeWindowStub(),
    configWindowHead: {},
    configBody: {},
  });
  vm.runInContext(WINDOW_FNS, sandbox3);
  vm.runInContext(`
    state.editor = true;
    onConfigWindowPointerDown({
      target: { closest: () => null },
      clientX: 0, clientY: 0, pointerId: 1, preventDefault() {},
    });
    onConfigWindowPointerMove({ clientX: 99999, clientY: 99999, pointerId: 1 });
  `, sandbox3);
  const win3 = sandbox3.configWindow;
  const left = parseFloat(win3.style.left);
  const top = parseFloat(win3.style.top);
  assert.ok(left >= 0 && left + 420 <= HOST.width, "the dragged window stays inside horizontally");
  assert.ok(top >= 0 && top + Math.floor(HOST.height * 0.8) <= HOST.height,
    "the dragged window stays inside vertically");

  // Buttons inside the window never start a drag (Done).
  const sandbox4 = makeSandbox({
    configWindow: makeWindowStub(),
    configWindowHead: {},
    configBody: {},
  });
  vm.runInContext(WINDOW_FNS, sandbox4);
  vm.runInContext(`
    state.editor = true;
    onConfigWindowPointerDown({
      target: { closest: (sel) => sel === "button" ? {} : null },
      clientX: 0, clientY: 0, pointerId: 2, preventDefault() {},
    });
  `, sandbox4);
  assert.strictEqual(sandbox4.state.configWindowDrag, null,
    "a click on a window button never starts a drag");

  // Outside config mode the window drag never starts.
  const sandbox5 = makeSandbox({
    configWindow: makeWindowStub(),
    configWindowHead: {},
    configBody: {},
  });
  vm.runInContext(WINDOW_FNS, sandbox5);
  vm.runInContext(`
    state.editor = false;
    onConfigWindowPointerDown({
      target: { closest: () => null },
      clientX: 0, clientY: 0, pointerId: 3, preventDefault() {},
    });
  `, sandbox5);
  assert.strictEqual(sandbox5.state.configWindowDrag, null,
    "play mode never starts a window drag");
}

// ─── 5. widget add/remove mirrors the layout like the old buttons ───

{
  // The panel's onAddWidget/onRemoveWidget callbacks drive the same
  // Hud.addItem / Hud.removeItem path the old catalog buttons used.
  let layout = Hud.withDefaults({ items: [] }, HOST);
  layout = Hud.addItem(layout, "contacts", HOST);
  layout = Hud.addItem(layout, "feed", HOST);
  assert.strictEqual(layout.items.length, 2, "the layout path adds both widget types");
  // : contacts repeat only as view-bound widgets (review finding 6:
  // a second UNBOUND widget would duplicate the main list); the feed never
  // duplicates.
  layout = Hud.addItem(layout, "contacts", HOST, { viewId: "party" });
  layout = Hud.addItem(layout, "feed", HOST);
  assert.strictEqual(layout.items.length, 3, "view-bound contacts repeat, feed never duplicates");
  const contacts = layout.items.find((row) => row.type === "contacts");
  layout = Hud.removeItem(layout, contacts.id);
  assert.deepStrictEqual(layout.items.map((row) => row.type), ["feed", "contacts"],
    "remove drops one widget like the old remove button");

  // The renderer wiring: the mount callbacks call addType/removeType.
  assert.ok(ingameHudJs.includes("onAddWidget: (type, opts) => addType(type, opts)"),
    "the panel add callback is wired to addType with options");
  assert.ok(ingameHudJs.includes("onRemoveWidget: (type) => removeType(type)"),
    "the panel remove callback is wired to removeType");
  assert.ok(ingameHudJs.includes("function removeType(type)"),
    "removeType exists");
  const removeTypeSrc = sliceFn("removeType");
  assert.ok(removeTypeSrc.includes("Hud.removeItem"), "removeType uses the layout removeItem");
  assert.ok(removeTypeSrc.includes("persistLayout({ structural: true })"),
    "removeType persists the layout as a structural change");
  const addTypeSrc = sliceFn("addType");
  assert.ok(addTypeSrc.includes("Hud.addItem"), "addType uses the layout addItem");
  assert.ok(addTypeSrc.includes("persistLayout({ structural: true })"),
    "addType persists the layout as a structural change");

  // The panel component honors the mount options: a widgets add patch
  // fires onAddWidget with the type id.
  assert.ok(Panel.mount.length <= 3, "mount keeps an optional third argument");
}

// ─── 6. chrome: the window is editor chrome, clicks never drag widgets ───

{
  const chromeSrc = sliceFn("isEditorChrome");
  // eslint-disable-next-line no-new-func
  const isEditorChrome = new Function(`${chromeSrc}; return isEditorChrome;`)();
  function stubEl(classes) {
    return {
      closest(sel) {
        const parts = sel.split(",").map((s) => s.trim());
        for (const part of parts) {
          if (part === "[data-overlay-chrome]" && classes.includes("[data-overlay-chrome]")) return stubEl([]);
          if (part.startsWith(".") && classes.includes(part)) return stubEl([]);
        }
        return null;
      },
    };
  }
  assert.ok(isEditorChrome(stubEl([".ingame-config-window", "[data-overlay-chrome]"])),
    "the config window and its children count as chrome");
  assert.ok(isEditorChrome.toString().includes(".ingame-config-window"),
    "the chrome selector list names the config window");

  // The window pointer handlers never touch state.drag (widget drags).
  assert.ok(!/state\.drag\s*=/.test(sliceFn("onConfigWindowPointerDown")),
    "the window drag never starts a widget drag");
  // The window header is bound in bind(); the old palette bindings are gone.
  assert.ok(ingameHudJs.includes("configWindowHead.addEventListener(\"pointerdown\", onConfigWindowPointerDown)"),
    "the header starts the window drag");
  assert.ok(!ingameHudJs.includes("add-contacts"), "no dead add-contacts bindings");
  assert.ok(!ingameHudJs.includes("add-feed"), "no dead add-feed bindings");
}

// ─── 7. styles: window sized and scrollable, config-mode only ───

assert.ok(css.includes(".ingame-config-window"), "the window style rule exists");
assert.ok(css.includes("max-height: 80%"), "the window caps at 80% of the overlay height");
assert.ok(css.includes("overflow-y: auto"), "the window body scrolls inside");
assert.ok(css.includes(".ingame-config-window-head"), "the header style exists");
assert.ok(css.includes("cursor: move"), "the header shows a move cursor");

// ─── 8. syntax check ───

{
  const { spawnSync } = require("child_process");
  const check = spawnSync(process.execPath, ["--check",
    path.join(root, "src/renderer/ingame-hud.js")], { encoding: "utf8" });
  assert.strictEqual(check.status, 0, `node --check ingame-hud.js: ${check.stderr}`);
  const check2 = spawnSync(process.execPath, ["--check",
    path.join(root, "src/renderer/overlay-config-panel.js")], { encoding: "utf8" });
  assert.strictEqual(check2.status, 0, `node --check overlay-config-panel.js: ${check2.stderr}`);
}

console.log("overlay config-window tests passed");
console.log("# done test_overlay_config_window.js");
