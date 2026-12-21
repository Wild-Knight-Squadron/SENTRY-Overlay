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

assert.ok(WindowPolicy.isClassicKind("control"));
assert.ok(WindowPolicy.isClassicKind("contacts"));
assert.ok(WindowPolicy.isClassicKind("settings"));
assert.ok(WindowPolicy.isClassicKind("search"));
assert.ok(WindowPolicy.isClassicKind("feed"));
assert.ok(WindowPolicy.isClassicKind("streams"));
assert.ok(WindowPolicy.isClassicKind("dataFlow"));
assert.ok(WindowPolicy.isClassicKind("events"));
assert.ok(WindowPolicy.isClassicKind("ships"));
assert.ok(WindowPolicy.isClassicKind("report"));
assert.ok(!WindowPolicy.isClassicKind("hud"));
assert.ok(!WindowPolicy.isClassicKind("gameHud"));
assert.ok(WindowPolicy.isHudLayerKind("hud"));
assert.ok(WindowPolicy.isHudLayerKind("gameHud"));

const opts = WindowPolicy.classicBrowserWindowOpts();
assert.strictEqual(opts.alwaysOnTop, false);
assert.strictEqual(opts.focusable, true);
assert.strictEqual(WindowPolicy.classicIgnoreMouse(), false);
assert.strictEqual(WindowPolicy.classicAlwaysOnTop(), false);
assert.strictEqual(WindowPolicy.classicAlwaysOnTop({ alwaysOnTop: true }), true);
assert.strictEqual(WindowPolicy.classicAlwaysOnTop({ alwaysOnTop: false }), false);
assert.deepStrictEqual(WindowPolicy.clickThroughTargetKinds(), []);

assert.strictEqual(WindowPolicy.overlayHotkeyAction({ hudEnabled: true }), "game-hud-editor");
assert.strictEqual(WindowPolicy.overlayHotkeyAction({ hudEnabled: false }), "none");
assert.strictEqual(WindowPolicy.overlayHotkeyAction({}), "none");

assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", { alwaysOnTop: false }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("hud", { alwaysOnTop: true }), true);
// 0.1.137: the name-reader HUD stays topmost regardless of the pin setting.
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("hud", { alwaysOnTop: false }), true);
assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("control", { alwaysOnTop: true }), false);
assert.deepStrictEqual(WindowPolicy.gameHudIgnoreMouse({ editor: false }), { ignore: true, forward: false });
assert.deepStrictEqual(WindowPolicy.gameHudIgnoreMouse({ editor: true, overChrome: false }), { ignore: true, forward: true });
assert.deepStrictEqual(WindowPolicy.gameHudIgnoreMouse({ editor: true, overChrome: true }), { ignore: false, forward: false });

const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
assert.ok(mainJs.includes("function applyClassicWindowChrome"), "classic chrome helper");
assert.ok(mainJs.includes("function restoreClassicInput"), "classic input restore");
assert.ok(mainJs.includes("function applyMainWindowZOrder"), "main window has its own z-order helper");
assert.ok(mainJs.includes("bindMainWindowZOrder"), "main window binds focus/blur z-order");
assert.ok(mainJs.includes("WindowPolicy.mainWindowAlwaysOnTop"), "main window z-order uses policy");
assert.ok(mainJs.includes("WindowPolicy.mainWindowChromeOpts"), "main window chrome is always opaque");
assert.ok(!mainJs.includes("controlWindow.setIgnoreMouseEvents"), "control window is not click-through-targeted");
assert.ok(mainJs.includes("WindowPolicy.clickThroughTargetKinds"), "click-through list comes from window policy");
assert.ok(mainJs.includes("showInactive"), "game HUD editor must not focus-steal over classic windows");
assert.ok(mainJs.includes("{ forward: true }"), "empty editor grid forwards mouse");

const settingsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
assert.ok(settingsHtml.includes("always stay clickable"), "Options copy says classic windows stay clickable");
assert.ok(!settingsHtml.includes("id=\"click-through\""), "retired click-through setting is gone");
assert.ok(settingsHtml.includes("id=\"hud-platform-note\""), "HUD Linux gate copy");

const contactsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.html"), "utf8");
assert.ok(contactsHtml.includes('data-hud-panel="search"'), "Search is on Overlay chrome");
assert.ok(contactsHtml.includes('data-hud-panel="streams"'), "Share is on Overlay chrome");
assert.ok(contactsHtml.includes('data-hud-panel="events"'), "Events is on Overlay chrome");
assert.ok(contactsHtml.includes('data-hud-panel="settings"'), "Options is on Overlay chrome");
assert.ok(!contactsHtml.includes('id="hud-btn-debug"'), "staff debug control is gone");
assert.ok(!contactsHtml.includes('id="btn-debug"'), "classic staff debug control is gone");

const previewHud = fs.readFileSync(path.join(__dirname, "../src/renderer/preview-hud.js"), "utf8");
assert.ok(!previewHud.includes("nav.hidden = !preview || play"), "play mode does not hide Overlay chrome nav");
assert.ok(previewHud.includes('name === "search" || name === "streams" || name === "settings" || name === "events"'), "play mode keeps Search / Data / Options / Events");
assert.ok(previewHud.includes("function isClassicSurface"), "preview HUD detects classic contacts surfaces");
assert.ok(previewHud.includes("endMove"), "linux-safe drag ends on mouseup");
assert.ok(!previewHud.includes("const preview = true"), "do not force hud-preview onto classic BrowserWindows");

const css = fs.readFileSync(path.join(__dirname, "../src/renderer/styles.css"), "utf8");
assert.ok(css.includes("body.hud-preview:not(.hud-embed):not(.contacts-classic) .titlebar"), "hud-preview must not hide classic titlebar");
assert.ok(css.includes("body.contacts-classic .titlebar"), "classic contacts keep titlebar + Close ×");
assert.ok(!css.includes("#btn-interact"), "classic contacts have no leftover Interact rules");
assert.ok(css.includes("body.contacts-classic #hud-overlay-chip"), "classic contacts hide Overlay toggle");

const contactsJs = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.js"), "utf8");
assert.ok(contactsJs.includes("CORE_OVERLAY_PANELS"), "core Overlay chrome panels");
assert.ok(contactsJs.includes("paintOverlayChromeButtons"), "chrome visibility helper");
assert.ok(!contactsJs.includes("openOverlayDebug"), "staff debug opener is gone");
assert.ok(contactsJs.includes('native.openSettings("appearance")'), "Options opens settings");

console.log("window-policy tests passed");
console.log("# done test_window_policy.js");
