// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// t1410 (DEV-NEXT-ZORDER-1, GitHub ): with "Keep control panel on top"
// OFF, every user action in the control panel saves settings, and
// settings:set re-applies z-order to every classic window. Re-calling
// setAlwaysOnTop(false) on a window that is already in the normal band is
// not a no-op on Windows: it re-sorts the window into the normal band,
// which demotes it behind the other windows on that monitor. Fix: the
// classic z-order helpers only issue setAlwaysOnTop when the window's
// current band (isAlwaysOnTop) differs from the requested one.

// This test carves the production z-order path out of main.js
// (applyAlwaysOnTop / applyAlwaysOnTopAll / applyMainWindowZOrder /
// applySisterZOrder / zOrderStateMatches) and drives it with synthetic
// BrowserWindow stubs that record every stacking call. No Electron, no
// desktop, no network.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const WindowPolicy = require("../src/main/window-policy");

const root = path.join(__dirname, "..");
const main = fs.readFileSync(path.join(root, "src", "main", "main.js"), "utf8");

function block(src, beginning, ending = "\n}") {
  const start = src.indexOf(beginning);
  const end = src.indexOf(ending, start);
  assert.ok(start >= 0 && end > start, "missing block: " + beginning);
  return src.slice(start, end + (ending === "\n}" ? 2 : 0));
}

// Synthetic window: records every stacking call and reports its band.
function makeWindow(name) {
  const w = {
    name,
    onTop: false,
    destroyed: false,
    calls: [],
    isDestroyed() { return this.destroyed; },
    isAlwaysOnTop() { return this.onTop; },
    setAlwaysOnTop(v, level) {
      this.onTop = Boolean(v);
      this.calls.push({ on: Boolean(v), level: level == null ? null : String(level) });
    },
  };
  return w;
}

// Load the carved z-order helpers into a fresh vm context. `windows` is
// the BrowserWindow.getAllWindows() list; `control` is the window main.js
// treats as the control panel.
function loadZOrder({ settings, control, windows }) {
  const ctx = vm.createContext({
    settings,
    WindowPolicy,
    controlWindow: control,
    gameHudWindow: null,
    applyHudLayerChrome: () => { throw new Error("HUD path must not be reached for classic windows"); },
    BrowserWindow: { getAllWindows: () => windows },
  });
  for (const fn of [
    "zOrderStateMatches",
    "applySisterZOrder",
    "applyMainWindowZOrder",
    "applyAlwaysOnTop",
    "applyAlwaysOnTopAll",
  ]) {
    vm.runInContext(block(main, "function " + fn + "("), ctx);
  }
  return ctx;
}

function makeHarness() {
  const control = makeWindow("control");
  const sisters = [makeWindow("settings"), makeWindow("contacts"), makeWindow("feed")];
  const settings = { alwaysOnTop: false };
  const ctx = loadZOrder({ settings, control, windows: [control, ...sisters] });
  return {
    settings,
    control,
    sisters,
    all: [control, ...sisters],
    // The z-order slice of what settings:set does on every user action.
    actions(n) { for (let i = 0; i < n; i += 1) ctx.applyAlwaysOnTopAll(); },
    toggle(on) {
      settings.alwaysOnTop = Boolean(on);
      ctx.applyAlwaysOnTopAll();
    },
  };
}

const noCalls = (win) => {
  assert.strictEqual(win.calls.length, 0, `${win.name}: expected no stacking calls, got ${JSON.stringify(win.calls)}`);
};

// --- 1. Regression: OFF + a run of user actions never re-issues z-order ---
{
  const h = makeHarness();
  // The window is already in the normal band (pin off is the default).
  h.actions(5);
  for (const win of h.all) noCalls(win);
  assert.strictEqual(h.control.onTop, false, "control stays in the normal band");
  for (const s of h.sisters) assert.strictEqual(s.onTop, false, `${s.name} stays in the normal band`);
}

// --- 2. ON applies once; OFF demotes exactly once; then stable ----------
{
  const h = makeHarness();
  h.toggle(true);
  for (const win of h.all) {
    assert.deepStrictEqual(win.calls, [{ on: true, level: "screen-saver" }], `${win.name}: one on-top call`);
  }
  // Repeated actions while ON are no-ops (already topmost).
  h.actions(3);
  for (const win of h.all) assert.strictEqual(win.calls.length, 1, `${win.name}: no re-apply while already on top`);
  // Explicit unpin: exactly one demotion, then stable again.
  h.toggle(false);
  for (const win of h.all) {
    assert.deepStrictEqual(win.calls, [{ on: true, level: "screen-saver" }, { on: false, level: null }], `${win.name}: one on, one off, in order`);
  }
  h.actions(5);
  for (const win of h.all) assert.strictEqual(win.calls.length, 2, `${win.name}: no further re-apply after explicit off`);
  assert.strictEqual(h.control.onTop, false, "control is back in the normal band");
}

// --- 3. Sister windows follow the exact same rule -----------------------
{
  const h = makeHarness();
  // Sisters off: a sequence of actions must not touch them.
  h.actions(4);
  for (const s of h.sisters) noCalls(s);
  h.toggle(true);
  h.toggle(false);
  for (const s of h.sisters) {
    assert.strictEqual(s.calls.length, 2, `${s.name}: exactly one on and one off`);
    assert.strictEqual(s.calls[0].on, true, `${s.name}: on first`);
    assert.strictEqual(s.calls[1].on, false, `${s.name}: off second`);
  }
  h.actions(4);
  for (const s of h.sisters) assert.strictEqual(s.calls.length, 2, `${s.name}: stable after the explicit off`);
}

// --- 4. A window whose isAlwaysOnTop probe fails still gets applied -----
{
  const broken = makeWindow("broken");
  broken.isAlwaysOnTop = () => { throw new Error("no probe"); };
  const settings = { alwaysOnTop: true };
  const ctx = loadZOrder({ settings, control: broken, windows: [broken] });
  ctx.applyAlwaysOnTopAll();
  assert.deepStrictEqual(broken.calls, [{ on: true, level: "screen-saver" }], "probe failure falls through to the apply path");
}

// --- 5. Source wiring pins ----------------------------------------------
// settings:set still re-applies z-order to all windows (the path this fix
// makes idempotent), and toggle-pin still routes through the same helper.
assert.ok(main.includes("applyAlwaysOnTopAll();"), "settings:set calls applyAlwaysOnTopAll");
{
  const pinStart = main.indexOf('ipcMain.handle("window:toggle-pin"');
  assert.ok(pinStart !== -1, "window:toggle-pin handler exists");
  const pinBlock = main.slice(pinStart, main.indexOf("\n  });", pinStart));
  assert.ok(pinBlock.includes("applyAlwaysOnTopAll()"), "toggle-pin calls applyAlwaysOnTopAll");
}
// Both classic helpers guard on the current band before issuing a call.
for (const fn of ["applySisterZOrder", "applyMainWindowZOrder"]) {
  const body = block(main, "function " + fn + "(");
  assert.ok(body.includes("zOrderStateMatches(win, want)"), `${fn} guards on the current band`);
  assert.ok(body.includes('setAlwaysOnTop(true, "screen-saver")'), `${fn} still applies on-top`);
  assert.ok(body.includes("setAlwaysOnTop(false)"), `${fn} still returns to normal`);
}
// The guard reads the window's current band.
assert.ok(block(main, "function zOrderStateMatches(").includes("win.isAlwaysOnTop()"), "guard probes isAlwaysOnTop");
// 0.1.137 hover/focus/blur fix preserved: bindMainWindowZOrder still only
// calls the helper and never touches setAlwaysOnTop itself.
{
  const body = block(main, "function bindMainWindowZOrder(");
  assert.ok(body.includes("applyMainWindowZOrder(win)"), "bindMainWindowZOrder routes through the helper");
  assert.ok(!body.includes("setAlwaysOnTop"), "bindMainWindowZOrder does not call setAlwaysOnTop directly");
}
// The HUD layer path is untouched: applyAlwaysOnTop still routes the game
// HUD to applyHudLayerChrome before any classic z-order code.
{
  const body = block(main, "function applyAlwaysOnTop(win)");
  assert.ok(body.includes("applyHudLayerChrome(win)"), "HUD still routes to applyHudLayerChrome");
}
// No new focus/blur z-order re-apply anywhere (0.1.137 fix preserved).
assert.ok(!/on\(["']focus["'][\s\S]{0,120}setAlwaysOnTop/.test(main), "no focus handler re-applies z-order");
assert.ok(!/on\(["']blur["'][\s\S]{0,120}setAlwaysOnTop/.test(main), "no blur handler re-applies z-order");

console.log("ok test_control_panel_zorder.js");
console.log("# done test_control_panel_zorder.js");
