// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
assert.ok(
  mainJs.includes('require("../../package.json")'),
  "main.js must load repo-root package.json (two levels up from src/main)"
);
assert.ok(
  !mainJs.includes('require("../package.json")'),
  "require('../package.json') from src/main resolves to missing src/package.json in asar"
);

const fromMain = path.join(root, "src/main");
const pkgPath = require.resolve("../../package.json", { paths: [fromMain] });
assert.strictEqual(path.normalize(pkgPath), path.normalize(path.join(root, "package.json")));
const pkg = require(pkgPath);
assert.ok(pkg.version, "package.json version");
assert.strictEqual(require(path.join(fromMain, "../../package.json")).version, pkg.version);
assert.strictEqual(pkg.version, "0.1.143");
const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
assert.strictEqual(lock.version, pkg.version);
assert.strictEqual(lock.packages[""].version, pkg.version);
const renderer = path.join(root, "src/renderer");
for (const page of fs.readdirSync(renderer).filter((file) => file.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(renderer, page), "utf8");
  for (const [, asset, version] of html.matchAll(/(?:src|href)="([^"?]+)\?v=([^"]+)"/g)) {
    if (/^[a-z]+:/i.test(asset)) continue;
    assert.strictEqual(version, pkg.version, page + " has a stale version for " + asset);
    assert.ok(fs.existsSync(path.join(renderer, asset)), page + " is missing " + asset);
  }
}

const indexHtml = fs.readFileSync(path.join(root, "src/renderer/index.html"), "utf8");
assert.ok(indexHtml.includes("?v=0.1.143"), "renderer cache-bust matches package version");

assert.ok(!mainJs.includes("createHudWindow"), "the old full-screen name-tag window is retired (OPT-138-15)");
assert.ok(!mainJs.includes('"hud.html"'), "main.js no longer loads the retired hud.html");
assert.ok(mainJs.includes("function restoreClassicInput"), "classic windows restore mouse after Interact");
assert.ok(mainJs.includes("function applyClassicWindowChrome"), "classic chrome is not always-on-top");
assert.ok(mainJs.includes("WindowPolicy.clickThroughTargetKinds"), "click-through never targets classic windows");
assert.ok(mainJs.includes("openHudDrawer"), "glass drawer architecture");
assert.ok(mainJs.includes("briefType"), "open-brief can load org profiles in Overlay search");
assert.ok(mainJs.includes("hudEnabled: false"), "in-game HUD beta defaults off");
assert.ok(mainJs.includes("function createGameHudHost"), "HUD host is an external BrowserWindow");
assert.ok(mainJs.includes("hudAttachSupported"), "in-game HUD gated off non-Windows");
assert.ok(mainJs.includes("clampHudEnabled"), "hudEnabled clamped to Windows");
assert.ok(mainJs.includes("window:end-move"), "Linux-safe cursor drag has end-move IPC");
assert.ok(mainJs.includes("Play mode is always click-through"), "play mode never steals game mouse");
assert.ok(mainJs.includes("function applyHudLayerChrome"), "HUD layer keeps always-on-top chrome");
assert.ok(!/ReadProcessMemory|Present\s*\(|ID3D|vkQueuePresent/i.test(mainJs), "no in-process graphics hooks");

const settingsHtml = fs.readFileSync(path.join(root, "src/renderer/settings.html"), "utf8");
assert.ok(settingsHtml.includes("id=\"hud-enabled\""), "Overlay tab has HUD beta opt-in");
assert.ok(settingsHtml.includes("id=\"hud-platform-note\""), "Linux HUD gate has user-visible copy");
assert.ok(settingsHtml.includes("On Windows it attaches to the game window"), "HUD copy names the Windows attach path");
assert.ok(settingsHtml.includes("data-tab=\"windows\""), "Options has Windows & HUD tab");
assert.ok(settingsHtml.includes("beta-badge"), "Beta badge on HUD settings");
assert.ok(settingsHtml.includes("Share Groups"), "Account panel names Share Groups");
assert.ok(settingsHtml.includes("id=\"always-on-top\""), "glass Options keeps overlay on-top toggle");
assert.ok(!settingsHtml.includes("id=\"click-through\""), "main-window Interact/click-through toggle is retired");
assert.ok(fs.readFileSync(path.join(root, "src/renderer/contacts.html"), "utf8").includes("id=\"hud-overlay-chip\""), "main chrome has Overlay: Enabled/Disabled");
assert.ok(fs.existsSync(path.join(root, "src/renderer/ingame-hud.html")), "in-game HUD host page");
assert.ok(!fs.existsSync(path.join(root, "src/renderer/hud.html")), "the retired full-screen name-tag page is gone (OPT-138-15)");
assert.ok(fs.existsSync(path.join(root, "src/main/star-citizen-window.ps1")), "Win32 HWND poller script");
assert.ok(fs.existsSync(path.join(root, "src/renderer/share-group.js")), "Share Group picker");
console.log("main version require ok", pkg.version);
console.log("# done test_main_version.js");
