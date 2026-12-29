// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 (OPT-138-14): overlay-only settings live in the Overlay
// Configuration tab. The old Windows & HUD and Input details controls are
// gone and replaced by pointer buttons; the reader options read the shared
// overlay model, never the legacy settings keys.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const read = (p) => fs.readFileSync(path.join(__dirname, "../", p), "utf8");
const html = read("src/renderer/settings.html");
const settingsJs = read("src/renderer/settings.js");
const appJs = read("src/renderer/app.js");

// --- 1. settings.html markup -------------------------------------------------
for (const gone of ["hud-feed-ttl", "slot-board", "slot-palette", "include-global-tags", "reader-slots-wrap"]) {
  assert.ok(!html.includes(gone), `settings.html no longer contains ${gone}`);
}
for (const kept of ["hud-enabled", "hud-editor-hotkey", "always-on-top"]) {
  assert.ok(html.includes(kept), `settings.html still contains ${kept}`);
}
assert.ok(html.includes("btn-open-overlay-config"), "Windows & HUD has an Open Overlay Configuration pointer");
assert.ok(html.includes("btn-open-overlay-config-inputs"), "Input details has an Open Overlay Configuration pointer");
assert.ok(html.includes("Name tags on screen are configured in Options, Overlay Configuration."), "Input details pointer hint copy");

// --- 2. settings.js: no legacy-key reads, pointer buttons switch tabs ---------
assert.ok(!/readerSlots/.test(settingsJs), "settings.js never reads readerSlots");
assert.ok(!/includeGlobalChatTags/.test(settingsJs), "settings.js never reads includeGlobalChatTags");
assert.ok(!/slotState|bindSlots|renderSlots/.test(settingsJs), "slot board code removed from settings.js");
assert.ok(/showTab\("overlayconfig"\)/.test(settingsJs), "pointer buttons switch to the overlayconfig tab");

// --- 3. app.js: reader options come from the shared model ---------------------
assert.ok(!/includeGlobalChatTags/.test(appJs), "app.js never reads includeGlobalChatTags");
assert.ok(!/readerSlots/.test(appJs), "app.js never reads readerSlots");
assert.ok(!/slots:/.test(appJs), "HUD update payload no longer sends slots");
assert.ok(/overlayGlobalTagsEnabled/.test(appJs), "app.js reads the shared model for global tags");

// --- 4. behavior: globalChat.enabled false -> includeGlobalTags false ---------
// Build the pure overlayGlobalTagsEnabled helper from app.js source and drive it.
const helperSrc = appJs.slice(
  appJs.indexOf("function overlayGlobalTagsEnabled()"),
  appJs.indexOf("async function refreshOverlayConfig()"),
);
assert.ok(helperSrc.length > 0, "overlayGlobalTagsEnabled found in app.js");
const ctx = { window: {}, console };
vm.createContext(ctx);
vm.runInContext(`${helperSrc}\nthis.overlayGlobalTagsEnabled = overlayGlobalTagsEnabled;`, ctx);
const enabledFn = ctx.overlayGlobalTagsEnabled;

function withConfig(cfg) {
  // The helper closes over overlayConfigState from app.js; mirror that by
  // giving the vm context the same state variable name.
  const c2 = { window: {}, console, overlayConfigState: { value: cfg } };
  vm.createContext(c2);
  vm.runInContext(`${helperSrc}\nthis.enabled = overlayGlobalTagsEnabled();`, c2);
  return c2.enabled;
}
assert.strictEqual(withConfig({ nameReader: { types: { globalChat: { enabled: false } } } }), false,
  "globalChat.enabled false -> includeGlobalTags false");
assert.strictEqual(withConfig({ nameReader: { types: { globalChat: { enabled: true } } } }), true,
  "globalChat.enabled true -> includeGlobalTags true");
assert.strictEqual(withConfig(null), false, "missing model -> includeGlobalTags false");
assert.strictEqual(withConfig({}), false, "empty model -> includeGlobalTags false");
assert.strictEqual(withConfig({ nameReader: { types: {} } }), false, "missing globalChat type -> includeGlobalTags false");

// The start path and the live-update path both call the helper.
const startSlice = appJs.slice(appJs.indexOf("async function setScanner"));
assert.ok(/includeGlobalTags: overlayGlobalTagsEnabled\(\)/.test(startSlice), "NameReader.start passes the model value");
const remoteFn = appJs.slice(appJs.indexOf("async function applyRemoteSettings"), appJs.indexOf("function rememberUnknown"));
assert.ok(/includeGlobalTags: overlayGlobalTagsEnabled\(\)/.test(remoteFn), "NameReader.updateOptions passes the model value");

// The boot path keeps the model fresh (initial pull + change subscription).
assert.ok(/refreshOverlayConfig\(\)/.test(appJs) && /onOverlayConfig/.test(appJs),
  "boot pulls the shared model and subscribes to changes");

console.log("overlay settings pointer migration OK");
console.log("# done test_overlay_settings_pointers.js");
