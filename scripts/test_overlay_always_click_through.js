// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 OPT-138-03 (ticket 1075): the in-game overlay is ALWAYS
// click-through outside config mode, and there is no option for it.
// - gameHudIgnoreMouse never captures the mouse in play mode, for any
// (odd) input.
// - Legacy click-through settings keys are stripped from stored settings
// and never written back.
// - No Options control (input id or label) mentions click-through.
// - isEditorChrome treats any element inside [data-overlay-chrome] as
// chrome, so future config-mode surfaces are clickable.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const WindowPolicy = require("../src/main/window-policy");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const settingsHtml = fs.readFileSync(path.join(root, "src/renderer/settings.html"), "utf8");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const ingameHudHtml = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.html"), "utf8");

// ─── play-mode guard: every odd input still ignores the mouse ───

const playCases = [
  null,
  undefined,
  {},
  { editor: false },
  { editor: false, overChrome: true },
  { editor: false, overChrome: false },
  { editor: 0, overChrome: true },
  { editor: "no", overChrome: "yes" },
  { editor: null, overChrome: null },
  { editor: [], overChrome: {} },
];
for (const state of playCases) {
  const policy = WindowPolicy.gameHudIgnoreMouse(state);
  assert.strictEqual(policy.ignore, true,
    `play mode never captures the mouse (state ${JSON.stringify(state)})`);
  assert.strictEqual(policy.forward, false,
    `play mode never forwards input either (state ${JSON.stringify(state)})`);
}

// Config mode behavior is unchanged (covered here so a regression in either
// direction fails this file).
assert.deepStrictEqual(WindowPolicy.gameHudIgnoreMouse({ editor: true, overChrome: true }),
  { ignore: false, forward: false },
  "config mode captures the mouse over its own elements");
assert.deepStrictEqual(WindowPolicy.gameHudIgnoreMouse({ editor: true, overChrome: false }),
  { ignore: true, forward: true },
  "config mode over empty areas forwards clicks so the game stays reachable");

// ─── legacy click-through keys never survive into persisted settings ───

const stripped = WindowPolicy.stripRetiredMainWindowSettings({
  hudEnabled: true,
  hudClickThrough: true,
  hudPlayClickThrough: true,
  overlayClickThrough: true,
  clickThrough: true,
  clickThroughHotkey: "CommandOrControl+Shift+S",
  hudEditorHotkey: "CommandOrControl+Shift+S",
});
assert.ok(!("hudClickThrough" in stripped), "hudClickThrough is stripped");
assert.ok(!("hudPlayClickThrough" in stripped), "hudPlayClickThrough is stripped");
assert.ok(!("overlayClickThrough" in stripped), "overlayClickThrough is stripped");
assert.ok(!("clickThrough" in stripped), "clickThrough is stripped");
assert.ok(!("clickThroughHotkey" in stripped), "clickThroughHotkey is stripped");
assert.strictEqual(stripped.hudEnabled, true, "unrelated settings survive");
assert.strictEqual(stripped.hudEditorHotkey, "CommandOrControl+Shift+S",
  "the config-mode hotkey is not a click-through setting and stays");

// persistableSettings() runs the same strip on every save, so a stored key
// can never be written back. (Slice the save-side call so the assertion
// survives function renames.)
{
  const start = mainJs.indexOf("function persistableSettings()");
  assert.ok(start >= 0, "persistableSettings exists");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("WindowPolicy.stripRetiredMainWindowSettings(out)"),
    "persistableSettings strips retired click-through keys before writing");
}
// The settings:set save path strips before persisting too.
{
  const start = mainJs.indexOf("ipcMain.handle(\"settings:set\"");
  assert.ok(start >= 0, "settings:set handler exists");
  const block = mainJs.slice(start, start + 6000);
  assert.ok(block.includes("WindowPolicy.stripRetiredMainWindowSettings(next)"),
    "settings:set strips retired click-through keys on load");
}

// ─── no Options control mentions click-through ───

{
  const controls = settingsHtml.match(/<input\b[^>]*>|<label\b[^>]*>[\s\S]*?<\/label>/g) || [];
  for (const control of controls) {
    assert.ok(!/click-through/i.test(control) && !/clickthrough/i.test(control),
      `no input or label contains click-through: ${control.slice(0, 80)}`);
  }
  assert.ok(!/id="[^"]*click-through/i.test(settingsHtml),
    "no element id contains click-through");
}

// ─── isEditorChrome: [data-overlay-chrome] marks chrome ───
// Slice the function out of the renderer and run it with a stub element
// whose closest() follows the selector list (same style as the other
// overlay renderer tests).

{
  const start = ingameHudJs.indexOf("function isEditorChrome(");
  assert.ok(start >= 0, "isEditorChrome exists");
  const end = ingameHudJs.indexOf("\nfunction ", start + 10);
  const src = ingameHudJs.slice(start, end === -1 ? undefined : end);
  // eslint-disable-next-line no-new-func
  const isEditorChrome = new Function(`${src}; return isEditorChrome;`)();
  const CHROME_SELECTORS = ["[data-overlay-chrome]", ".ingame-panel", ".ingame-config-window",
    ".ingame-handle", ".ingame-remove", ".ingame-settings", ".ingame-popover", "button"];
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
  assert.ok(isEditorChrome(stubEl(["[data-overlay-chrome]"])),
    "an element inside [data-overlay-chrome] is chrome");
  assert.ok(isEditorChrome(stubEl([".ingame-panel", "[data-overlay-chrome]"])),
    "widget panels marked [data-overlay-chrome] are chrome");
  assert.ok(isEditorChrome(stubEl([".ingame-panel"])),
    "existing panel selectors still work");
  assert.ok(isEditorChrome(stubEl([".ingame-handle"])), "handles are still chrome");
  assert.strictEqual(isEditorChrome(stubEl([])), false,
    "an ordinary element is not chrome");
  assert.strictEqual(isEditorChrome(null), false, "missing elements are not chrome");
  assert.ok(isEditorChrome.toString().includes("[data-overlay-chrome]"),
    "the selector list names [data-overlay-chrome]");
}

// The Overlay Configuration window and the widget panels carry the
// attribute in markup (ticket 1084 replaced the old catalog aside).
assert.ok(/<section[^>]*data-overlay-chrome/.test(ingameHudHtml),
  "the Overlay Configuration window is marked [data-overlay-chrome]");
assert.ok(ingameHudJs.includes("data-overlay-chrome data-id="),
  "rendered widget panels carry [data-overlay-chrome]");

console.log("OPT-138-03 always-click-through tests passed");
console.log("# done test_overlay_always_click_through.js");
