// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Game HUD layer must not hand the foreground to the game on every settings
// save / tracker tick (Overlay window dropped behind Star Citizen after a click).

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const WP = require("../src/main/window-policy");

assert.strictEqual(WP.gameHudFocusableChange(false, false), null, "play mode, already unfocusable: no call");
assert.strictEqual(WP.gameHudFocusableChange(true, true), null, "editor, already focusable: no call");
assert.strictEqual(WP.gameHudFocusableChange(false, true), true, "entering editor makes it focusable");
assert.strictEqual(WP.gameHudFocusableChange(true, false), false, "leaving editor makes it unfocusable once");

// Simulate many settings saves in play mode: setFocusable(false) never runs.
let calls = 0;
let cur = false;
for (let i = 0; i < 50; i += 1) {
  const c = WP.gameHudFocusableChange(cur, false);
  if (c !== null) { calls += 1; cur = c; }
}
assert.strictEqual(calls, 0, "repeated play-mode passes never call setFocusable");

const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
const fn = main.slice(main.indexOf("function applyGameHudInputMode"), main.indexOf("function fallbackHudBounds"));
assert.ok(/gameHudFocusableChange\(/.test(fn), "input mode goes through the change guard");
assert.ok(!/setFocusable\(false\)/.test(fn) && !/setFocusable\(true\)/.test(fn), "no unconditional setFocusable in input mode");

console.log("hud focus steal ok");
console.log("# done test_hud_focus_steal.js");
