// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const WindowPolicy = require("../src/main/window-policy");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const contactsHtml = fs.readFileSync(path.join(root, "src/renderer/contacts.html"), "utf8");
const contactsJs = fs.readFileSync(path.join(root, "src/renderer/contacts.js"), "utf8");
const previewHud = fs.readFileSync(path.join(root, "src/renderer/preview-hud.js"), "utf8");
const settingsHtml = fs.readFileSync(path.join(root, "src/renderer/settings.html"), "utf8");
const settingsJs = fs.readFileSync(path.join(root, "src/renderer/settings.js"), "utf8");
const indexHtml = fs.readFileSync(path.join(root, "src/renderer/index.html"), "utf8");
const appJs = fs.readFileSync(path.join(root, "src/renderer/app.js"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");

// Chrome: always opaque, never a transparent color key.
const chrome = WindowPolicy.mainWindowChromeOpts();
assert.strictEqual(chrome.transparent, false);
assert.strictEqual(chrome.backgroundColor, "#0d1b2a");
assert.ok(mainJs.includes("return WindowPolicy.mainWindowChromeOpts()"));
assert.ok(!mainJs.includes("#00101800"), "main window must not use a transparent color key");
{
  const start = mainJs.indexOf("function createControlWindow");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("overlayChromeOpts()"));
  assert.ok(!block.includes("transparent: true"), "createControlWindow is never transparent");
}

// Main window is never a click-through target.
assert.strictEqual(WindowPolicy.mainWindowIgnoreMouse(), false);
assert.ok(!mainJs.includes("controlWindow.setIgnoreMouseEvents"));
assert.ok(mainJs.includes("win !== gameHudWindow || win === controlWindow"), "ignore-mouse IPC refuses the main window");
assert.ok(!/controlWindow[\s\S]{0,200}mousemove[\s\S]{0,200}setIgnoreMouseEvents/.test(mainJs));
assert.ok(!/controlWindow[\s\S]{0,200}mouse-move[\s\S]{0,80}setIgnoreMouseEvents/.test(mainJs));

// Settings migration: old click-through cannot start the window transparent.
const migratedOn = WindowPolicy.migrateMainWindowSettings({
  clickThrough: true,
  clickThroughHotkey: "CommandOrControl+Shift+S",
  alwaysOnTop: false,
});
assert.strictEqual(migratedOn.clickThrough, false);
assert.strictEqual(migratedOn.alwaysOnTop, false);

// 0.1.137 one-time migration: an empty settings object gets off.
const migratedDefault = WindowPolicy.migrateMainWindowSettings({});
assert.strictEqual(migratedDefault.alwaysOnTop, false);
assert.strictEqual(migratedDefault.clickThrough, false);

// 0.1.137 one-time migration: an inherited default-on (alwaysOnTop: true on
// first save, no migration flag) becomes off until the user opts in.
const migratedInherited = WindowPolicy.migrateMainWindowSettings({ alwaysOnTop: true });
assert.strictEqual(migratedInherited.alwaysOnTop, false, "inherited default-on migrates to off");

// 0.1.137 one-time migration: after the flag, an explicit on value is kept.
const migratedExplicitOn = WindowPolicy.migrateMainWindowSettings({
  alwaysOnTop: true,
  alwaysOnTopPinMigrated: true,
});
assert.strictEqual(migratedExplicitOn.alwaysOnTop, true, "explicit on after migration is kept");
const migratedExplicitOff = WindowPolicy.migrateMainWindowSettings({
  alwaysOnTop: false,
  alwaysOnTopPinMigrated: true,
});
assert.strictEqual(migratedExplicitOff.alwaysOnTop, false);

const stripped = WindowPolicy.stripRetiredMainWindowSettings({
  opacity: 0.92,
  clickThrough: true,
  clickThroughHotkey: "CommandOrControl+Shift+S",
  hudEnabled: true,
});
assert.ok(!("clickThrough" in stripped));
assert.ok(!("clickThroughHotkey" in stripped));
assert.strictEqual(stripped.hudEnabled, true);
assert.ok(mainJs.includes("WindowPolicy.migrateMainWindowSettings"));
assert.ok(mainJs.includes("WindowPolicy.stripRetiredMainWindowSettings"));

// always-on-top: default off; follows only the explicit pin setting.
assert.strictEqual(WindowPolicy.mainWindowAlwaysOnTop({ alwaysOnTop: false }), false);
assert.strictEqual(WindowPolicy.mainWindowAlwaysOnTop({ alwaysOnTop: true }), true);
assert.strictEqual(WindowPolicy.mainWindowAlwaysOnTop({}), false);
assert.strictEqual(WindowPolicy.mainWindowAlwaysOnTop(null), false);

// Sister windows follow the same pin setting.
assert.strictEqual(WindowPolicy.classicAlwaysOnTop({ alwaysOnTop: true }), true);
assert.strictEqual(WindowPolicy.classicAlwaysOnTop({ alwaysOnTop: false }), false);
assert.strictEqual(WindowPolicy.classicAlwaysOnTop({}), false);

// The in-game overlay (gameHud) and the name-reader HUD (hud) stay topmost
// regardless of the pin setting; only the future config-mode switch
// overlayConfig.onTop === false can turn that off (OPT-138-04).
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", { alwaysOnTop: false }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("hud", { alwaysOnTop: false }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("hud", { alwaysOnTop: true }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("control", { alwaysOnTop: true }), false);

// Options: label is "Keep control panel on top" (relabel, OPT-138-04),
// checkbox is not hardcoded checked, and the hint matches the new behavior
// (off by default, no focus pin, control-panel scope only).
assert.ok(settingsHtml.includes("id=\"always-on-top\""));
assert.ok(settingsHtml.includes(">Keep control panel on top<"), "Options label is Keep control panel on top");
assert.ok(!settingsHtml.includes("Keep the control panel always on top"), "old label is gone");
{
  const start = settingsHtml.indexOf("id=\"always-on-top\"");
  const end = settingsHtml.indexOf("</label>", start);
  const block = settingsHtml.slice(start, end === -1 ? undefined : end);
  assert.ok(!block.includes("checked"), "checkbox is not hardcoded checked");
}
assert.ok(settingsHtml.includes("Off by default"), "hint says off by default");
assert.ok(!settingsHtml.includes("still stays on top while it is focused"), "old focus-pin hint is gone");
assert.ok(!settingsHtml.includes("id=\"click-through\""));

// settings.js defaults alwaysOnTop to false and paints the box from the
// saved value (=== true), not !== false.
assert.ok(settingsJs.includes("alwaysOnTop: false"), "settings.js default is off");
assert.ok(settingsJs.includes("state.settings.alwaysOnTop === true"), "checkbox paints from === true");
assert.ok(!settingsJs.includes("state.settings.alwaysOnTop !== false"), "old !== false paint is gone");

// Pin control: present on the main chrome, initialized from the saved
// setting, and kept in sync live with the Options checkbox.
assert.ok(indexHtml.includes("id=\"btn-pin\""), "Pin button exists on the chrome");
assert.ok(appJs.includes("function paintPinButton"), "app.js has a pin paint helper");
assert.ok(appJs.includes("native.togglePin()"), "app.js toggles pin via IPC");
assert.ok(appJs.includes("paintPinButton(Boolean(state.settings.alwaysOnTop))"), "pin button is repainted from settings");
assert.ok(mainJs.includes("window:toggle-pin"), "main process handles toggle-pin");
assert.ok(mainJs.includes("applyAlwaysOnTopAll()"), "toggle-pin re-applies z-order to all classic windows");

// No focus/blur z-order re-apply: bindMainWindowZOrder only calls
// applyMainWindowZOrder; no focus/blur handler touches setAlwaysOnTop.
assert.ok(!/on\(["']focus["'][\s\S]{0,120}setAlwaysOnTop/.test(mainJs), "no focus handler re-applies z-order");
assert.ok(!/on\(["']blur["'][\s\S]{0,120}setAlwaysOnTop/.test(mainJs), "no blur handler re-applies z-order");
{
  const start = mainJs.indexOf("function bindMainWindowZOrder");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("applyMainWindowZOrder(win)"));
  assert.ok(!block.includes("setAlwaysOnTop"), "bindMainWindowZOrder does not touch setAlwaysOnTop directly");
}

// Interact toggle, button, and hotkey for the main window are gone.
assert.ok(!contactsHtml.includes("id=\"hud-interact-chip\""));
assert.ok(!contactsJs.includes("paintInteractChip"));
assert.ok(!contactsJs.includes("toggleInteract"));
assert.ok(!contactsJs.includes("clickThrough: !"));
assert.strictEqual(WindowPolicy.overlayHotkeyAction({ hudEnabled: false }), "none");
assert.ok(!mainJs.includes("toggleClickThroughHotkey"));
assert.ok(!mainJs.includes("settings.clickThrough"));

// Overlay: Enabled / Disabled button replaces Interact and toggles hudEnabled.
assert.ok(contactsHtml.includes("id=\"hud-overlay-chip\""));
assert.ok(contactsHtml.includes("Overlay: Disabled"));
assert.ok(contactsHtml.includes("aria-label=\"Game overlay disabled\""));
assert.ok(contactsJs.includes("function paintOverlayChip"));
assert.ok(contactsJs.includes("persist({ hudEnabled: next })"));
assert.ok(contactsJs.includes("native.onHudState"));
assert.ok(contactsJs.includes("native.hudState()"));
assert.ok(contactsJs.includes("Overlay: Enabled"));
assert.ok(css.includes(".hud-chip-overlay.is-enabled"));
assert.ok(css.includes(".hud-chip-overlay.is-disabled"));
assert.ok(css.includes("background: #2ecc71"), "enabled state is green");
assert.ok(css.includes("background: #c0392b"), "disabled state is red");

// Preview HUD no longer puts the main window into play / click-through.
assert.ok(previewHud.includes("const play = false"));
assert.ok(previewHud.includes("body.classList.toggle(\"hud-opaque\", preview || embed)"));
assert.ok(previewHud.includes("data-clickthrough\", \"false\""));

// Linux can enable the game overlay; X11/XWayland attach is attempted when
// tools are available, otherwise the monitor fallback is used and the UI
// says so (see test_linux_game_window.js and hudAttachHint).
assert.ok(mainJs.includes("GameWindow.hudOverlaySupported()"));
// 0.1.138 (ticket 1072): the tracker (and the Linux game-presence scan) now
// start whenever attach is supported OR the platform is Linux; the /proc
// scan drives hide/show without any X11 tool.
assert.ok(mainJs.includes("if (GameWindow.hudAttachSupported() || process.platform === \"linux\")"));
assert.ok(mainJs.includes("GameWindow.hudAttachSupported() || process.platform === \"linux\""));
assert.ok(mainJs.includes("display fallback, no window attach"));
assert.ok(settingsJs.includes("function hudOverlayOk"));
assert.ok(settingsHtml.includes("id=\"hud-platform-note\""));

console.log("main-window overlay toggle tests passed");
console.log("# done test_main_window_overlay_toggle.js");
