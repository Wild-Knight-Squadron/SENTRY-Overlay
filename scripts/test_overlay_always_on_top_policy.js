// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 (OPT-138-04): the in-game overlay is always on top while enabled.
// - hudLayerAlwaysOnTop is true by default for gameHud/hud and false only
// when settings.overlayConfig.onTop === false (the future config-mode
// switch; reading it defensively until the later ticket adds it).
// - overlayOnTopEditable is the pure truth table for the future switch UI.
// - The control-panel toggle is relabeled "Keep control panel on top" and
// its hint no longer claims an overlay on-top option exists; there is no
// control labeled "Keep name-reader HUD on top" anywhere in Options.
// - The retired always-on-top keys (hudAlwaysOnTop, nameReaderAlwaysOnTop,
// hudOnTop) are stripped on load and never persisted.
// - main.js never calls setAlwaysOnTop(false) on the overlay while enabled
// unless the (future) switch is false: the only false path goes through
// hudLayerAlwaysOnTop, and syncGameHudHost only ever applies true.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const WindowPolicy = require("../src/main/window-policy");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

// --- 1. hudLayerAlwaysOnTop default and the future switch -----------------

// True by default for both HUD layer kinds, with no settings at all.
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", undefined), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("hud", undefined), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", null), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("hud", null), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", {}), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("hud", {}), true);
// The control-panel pin setting never affects the overlay.
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", { alwaysOnTop: false }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("hud", { alwaysOnTop: false }), true);
// Classic kinds are never HUD layers.
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("control", {}), false);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("", {}), false);

// False only when the future config-mode switch is explicitly false.
assert.strictEqual(
  WindowPolicy.hudLayerAlwaysOnTop("gameHud", { overlayConfig: { onTop: false } }),
  false,
);
assert.strictEqual(
  WindowPolicy.hudLayerAlwaysOnTop("hud", { overlayConfig: { onTop: false } }),
  false,
);
// The switch does not exist yet; partial/odd shapes read as default-on.
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", { overlayConfig: {} }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", { overlayConfig: { onTop: true } }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("hud", { overlayConfig: { onTop: true } }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", { overlayConfig: null }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", { overlayConfig: "no" }), true);
// Junk onTop values are not === false, so they stay default-on.
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", { overlayConfig: { onTop: 0 } }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", { overlayConfig: { onTop: "false" } }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", { overlayConfig: { onTop: null } }), true);

// --- 2. overlayOnTopEditable truth table (4 cases) ------------------------

assert.strictEqual(WindowPolicy.overlayOnTopEditable({ hudEnabled: true }, true), true);
assert.strictEqual(WindowPolicy.overlayOnTopEditable({ hudEnabled: true }, false), false);
assert.strictEqual(WindowPolicy.overlayOnTopEditable({ hudEnabled: false }, true), false);
assert.strictEqual(WindowPolicy.overlayOnTopEditable({ hudEnabled: false }, false), false);
// Missing/odd settings and mode values follow the overlayConfigMode truthy
// convention for hudEnabled.
assert.strictEqual(WindowPolicy.overlayOnTopEditable(undefined, true), false);
assert.strictEqual(WindowPolicy.overlayOnTopEditable({}, true), false);
assert.strictEqual(WindowPolicy.overlayOnTopEditable({ hudEnabled: true }, undefined), false);
assert.strictEqual(WindowPolicy.overlayOnTopEditable({ hudEnabled: "yes" }, true), true);
assert.strictEqual(WindowPolicy.overlayOnTopEditable({ hudEnabled: true }, "yes"), true);

// --- 3. Options copy -------------------------------------------------------

const settingsHtml = read("src/renderer/settings.html");
assert.ok(settingsHtml.includes(">Keep control panel on top<"), "control-panel toggle is relabeled");
assert.ok(!settingsHtml.includes("Keep name-reader HUD on top"), "no name-reader on-top control");
assert.ok(!settingsHtml.includes("name-reader HUD"), "old name-reader hint wording is gone");
// The relabeled hint scopes the toggle to the control panel and says the
// overlay is always on top while enabled.
assert.ok(settingsHtml.includes("This affects only the control panel and its sister windows"), "hint scopes the toggle");
assert.ok(settingsHtml.includes("while it is enabled it always stays on top of the game window"), "hint says the overlay is always on top");
// The toggle id and key are unchanged (no behavior change).
assert.ok(settingsHtml.includes("id=\"always-on-top\""));

// --- 4. Retired keys are stripped, never persisted --------------------------

const retired = ["hudAlwaysOnTop", "nameReaderAlwaysOnTop", "hudOnTop"];
for (const key of retired) {
  const dirty = { hudEnabled: true };
  dirty[key] = key === "hudOnTop" ? false : true;
  const stripped = WindowPolicy.stripRetiredMainWindowSettings(dirty);
  assert.ok(!Object.prototype.hasOwnProperty.call(stripped, key), `${key} is stripped`);
}
// Stripping is applied on every load and settings:set path in main.js.
const mainJs = read("src/main/main.js");
assert.ok(mainJs.includes("WindowPolicy.stripRetiredMainWindowSettings(settings)"), "loadSettings strips retired keys");
assert.ok(mainJs.includes("WindowPolicy.stripRetiredMainWindowSettings(next)"), "settings:set strips retired keys");
assert.ok(mainJs.includes("WindowPolicy.stripRetiredMainWindowSettings(out)"), "persistableSettings strips retired keys");
// The strip helper names all three retired keys.
const policyJs = read("src/main/window-policy.js");
for (const key of retired) {
  assert.ok(policyJs.includes(`delete out.${key};`), `policy strips ${key}`);
}

// --- 5. No setAlwaysOnTop(false) on the overlay while enabled --------------

// The only false path for a HUD layer window goes through the policy switch.
assert.ok(mainJs.includes("WindowPolicy.hudLayerAlwaysOnTop(kind, settings)"), "chrome path consults the policy");
// syncGameHudHost only ever applies true to the game HUD window.
const syncStart = mainJs.indexOf("function syncGameHudHost(");
assert.ok(syncStart !== -1, "syncGameHudHost exists");
const syncEnd = mainJs.indexOf("\nfunction ", syncStart + 1);
const syncBody = mainJs.slice(syncStart, syncEnd === -1 ? undefined : syncEnd);
assert.ok(!syncBody.includes("setAlwaysOnTop(false)"), "syncGameHudHost never turns the overlay off");
// The classic z-order helpers only touch classic windows; they route HUD
// layers through applyHudLayerChrome before any classic setAlwaysOnTop.
assert.ok(mainJs.includes("function applySisterZOrder("), "sister z-order helper exists");
const sisterStart = mainJs.indexOf("function applySisterZOrder(");
const sisterEnd = mainJs.indexOf("\nfunction ", sisterStart + 1);
const sisterBody = mainJs.slice(sisterStart, sisterEnd === -1 ? undefined : sisterEnd);
assert.ok(!sisterBody.includes("gameHudWindow"), "sister z-order never touches the game HUD");

console.log("ok test_overlay_always_on_top_policy.js");
console.log("# done test_overlay_always_on_top_policy.js");
