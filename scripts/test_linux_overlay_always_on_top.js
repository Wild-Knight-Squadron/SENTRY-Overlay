// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 (ticket 1040): Linux always-on-top in-game overlay. Implements the
// approach: the Linux HUD layer window policy (on top of the game,
// click-through in play, input in interact mode, no focus steal on hover or
// settings changes), the clear session message in Options, and the monitor
// fallback when tracking is unavailable. Windows paths unchanged.

// Correction run (supervisor FAIL on 8f716c3): the Linux interact window
// takes input on the whole window (Electron's forward option is
// Windows/macOS only), the session report drops the wrong premise
// (the Electron 31 pin already runs the overlay under XWayland), and the
// ticket 1003 monitor note survives next to the report.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const WP = require("../src/main/window-policy");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const settingsJs = fs.readFileSync(path.join(root, "src/renderer/settings.js"), "utf8");
const settingsHtml = fs.readFileSync(path.join(root, "src/renderer/settings.html"), "utf8");
const linuxDoc = fs.readFileSync(path.join(root, "docs/LINUX.md"), "utf8");

const waylandEnv = { XDG_SESSION_TYPE: "wayland" };
const waylandWithX = { XDG_SESSION_TYPE: "wayland", DISPLAY: ":0" };
const x11Env = { XDG_SESSION_TYPE: "x11", DISPLAY: ":0" };

// ─── linuxOverlayZOrderCall (pure): on top of the game ───

const zX11 = WP.linuxOverlayZOrderCall("gameHud", {}, x11Env);
assert.strictEqual(zX11.onTop, true, "the game HUD layer asks for always-on-top on X11");
assert.strictEqual(zX11.level, "screen-saver", "the layer uses the screen-saver level");

const zWayland = WP.linuxOverlayZOrderCall("gameHud", {}, waylandEnv);
assert.strictEqual(zWayland.onTop, true, "the layer asks for always-on-top on Wayland too");
assert.strictEqual(zWayland.level, "screen-saver", "the Wayland layer uses the screen-saver level");

// The opt-in does not change the z-order call: the layer always asks.
const zOptIn = WP.linuxOverlayZOrderCall("gameHud", { overlayWaylandXwayland: true }, waylandEnv);
assert.strictEqual(zOptIn.onTop, true, "the XWayland opt-in does not change the z-order call");

// A classic window kind gets no layer call (classic z-order owns it).
assert.strictEqual(WP.linuxOverlayZOrderCall("control", {}, waylandEnv), null,
  "classic windows never get a HUD-layer z-order call");
assert.strictEqual(WP.linuxOverlayZOrderCall("", {}, waylandEnv), null,
  "an unknown kind never gets a HUD-layer z-order call");

// The call defers to the existing topmost policy (never changes behavior by itself).
assert.strictEqual(zX11.onTop, WP.hudLayerAlwaysOnTop("gameHud", {}),
  "the z-order call defers to the existing topmost policy");

// ─── linuxOverlayInputCalls (pure): click-through in play, input in interact ───

const playCalls = WP.linuxOverlayInputCalls(false, false);
assert.strictEqual(playCalls.ignoreMouse, true, "play mode is always click-through");
assert.strictEqual(playCalls.forward, false, "play mode does not forward mouse");
assert.strictEqual(playCalls.focusable, false, "play mode is never focusable (no focus steal)");

// On Linux the interact window takes input on the WHOLE window: Electron's
// setIgnoreMouseEvents forward option works only on Windows and macOS, so a
// click-through window never sees the hover that would flip overChrome.
const interactCalls = WP.linuxOverlayInputCalls(true, false);
assert.strictEqual(interactCalls.ignoreMouse, false,
  "Linux interact mode takes input on the whole window (not click-through over the grid)");
assert.strictEqual(interactCalls.forward, true, "interact mode still forwards mouse over the grid");
assert.strictEqual(interactCalls.focusable, true, "interact mode is focusable for widget editing");

// Over the chrome the result matches the shared gameHudIgnoreMouse policy
// exactly (the regression the supervisor found: the chrome must capture).
const chromeCalls = WP.linuxOverlayInputCalls(true, true);
assert.strictEqual(chromeCalls.ignoreMouse, false,
  "interact over the chrome takes input (setIgnoreMouseEvents(false))");
assert.strictEqual(chromeCalls.focusable, true, "the chrome is focusable");
{
  const mouse = WP.gameHudIgnoreMouse({ editor: true, overChrome: true });
  assert.strictEqual(chromeCalls.ignoreMouse, mouse.ignore,
    "the Linux chrome result agrees with the shared ignore-mouse policy");
}

// The opt-in changes nothing in the input plan.
const interactOptIn = WP.linuxOverlayInputCalls(true, true);
assert.strictEqual(interactOptIn.focusable, true, "the opt-in does not change interact focusability");
assert.strictEqual(WP.linuxOverlayInputCalls(false, true).focusable, false,
  "the opt-in never makes play mode focusable");

// ─── linuxOverlaySessionReport (pure): the clear message ───

// Windows: no report at all (existing notes stand).
assert.strictEqual(WP.linuxOverlaySessionReport("win32", {}, waylandEnv, true), "",
  "Windows has no Linux session report");
assert.strictEqual(WP.linuxOverlaySessionReport("darwin", {}, waylandEnv, true), "",
  "other platforms have no Linux session report");

// Linux X11 with tracking: the follow-the-game message.
const repX11Attach = WP.linuxOverlaySessionReport("linux", {}, x11Env, true);
assert.ok(repX11Attach.includes("follows the Star Citizen window"),
  "X11 with tracking says the overlay follows the game window");
assert.ok(repX11Attach.includes("click-through"),
  "the X11 report says play mode is click-through");
assert.ok(repX11Attach.includes("Ctrl+Shift+S"),
  "the X11 report names the interact hotkey");

// Linux X11 without tracking: the monitor fallback message, naming the
// monitor (ticket 1003 wording) so the Options note never loses it.
const repX11Fallback = WP.linuxOverlaySessionReport(
  "linux", {}, x11Env, false, "the primary monitor (3440x1440)");
assert.ok(repX11Fallback.includes("the primary monitor (3440x1440)"),
  "the fallback report names the monitor the overlay paints over");
assert.ok(repX11Fallback.includes("click-through"),
  "the fallback report still says play mode is click-through");

// Linux Wayland: the corrected premise. The Electron 31.7.7 pin already runs
// the overlay under XWayland; whether KWin keeps it above a borderless
// Proton window is not verified. No compositor-ignores-always-on-top claim,
// no opt-in-restart advice, no window-class rule advice.
const repWayland = WP.linuxOverlaySessionReport("linux", {}, waylandEnv, true);
assert.ok(repWayland.includes("XWayland"),
  "the Wayland report says the overlay runs under XWayland");
assert.ok(repWayland.includes("screen-saver"),
  "the Wayland report says the layer asks for the screen-saver level");
assert.ok(repWayland.includes("not verified"),
  "the Wayland report says the KWin stacking behavior is not verified yet");
assert.ok(repWayland.includes("click-through"),
  "the Wayland report says play mode is click-through");
assert.ok(!repWayland.includes("may not stay above"),
  "the Wayland report drops the compositor-ignores-always-on-top claim");
assert.ok(!repWayland.includes("restart"),
  "the Wayland report drops the opt-in-restart advice");
assert.ok(!repWayland.includes("window class"),
  "the Wayland report drops the window-class rule advice");

// The opt-in does not change the Wayland report wording (it is diagnostics).
const repWaylandOptIn = WP.linuxOverlaySessionReport(
  "linux", { overlayWaylandXwayland: true }, waylandEnv, false);
assert.strictEqual(repWaylandOptIn, repWayland,
  "the hidden spike setting does not change the report wording");

// Junk inputs never throw.
assert.strictEqual(typeof WP.linuxOverlaySessionReport(null, null, null, null), "string");
assert.strictEqual(typeof WP.linuxOverlaySessionReport("linux", null, null, false), "string");

// ─── main.js wiring: z-order and input go through the Linux policy ───

assert.ok(mainJs.includes("WindowPolicy.linuxOverlayZOrderCall(kind, settings, process.env)"),
  "applyHudLayerChrome routes the Linux z-order call through the policy");
assert.ok(mainJs.includes("WindowPolicy.linuxOverlayInputCalls"),
  "applyGameHudIgnoreMouse routes the Linux input calls through the policy");
assert.ok(mainJs.includes("Boolean(state && state.editor)"),
  "the Linux input wiring reads the editor state");
assert.ok(mainJs.includes("Boolean(state && state.overChrome)"),
  "the Linux input wiring reads overChrome (the regression the supervisor found)");
assert.ok(mainJs.includes("WindowPolicy.linuxOverlaySessionReport"),
  "rendererSettings computes the Linux session report");
assert.ok(mainJs.includes("out.hudSessionReport ="),
  "the session report is carried in the settings payload");
assert.ok(mainJs.includes("out.hudWaylandXwaylandOptIn ="),
  "the opt-in state is carried in the settings payload");
// The report is computed after the fallback state so it can name the monitor.
{
  const rsStart = mainJs.indexOf("function rendererSettings()");
  const rsEnd = mainJs.indexOf("function isSentryApiUrl", rsStart);
  const rs = mainJs.slice(rsStart, rsEnd === -1 ? undefined : rsEnd);
  assert.ok(rs.indexOf("out.hudDetectionUnavailable") < rs.indexOf("linuxFallbackMonitorLabel(out)"),
    "the fallback state is computed before the session report");
}

// No focus steal: the input mode path keeps the change guard, shows with
// showInactive, and never calls setFocusable unconditionally.
{
  const start = mainJs.indexOf("function applyGameHudInputMode");
  const end = mainJs.indexOf("function fallbackHudBounds", start);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("gameHudFocusableChange("),
    "focusability changes only through the change guard (no hover/settings focus steal)");
  assert.ok(!/setFocusable\(false\)/.test(block) && !/setFocusable\(true\)/.test(block),
    "no unconditional setFocusable in the input mode path");
  assert.ok(block.includes("showInactive"),
    "the overlay shows without stealing focus");
}

// The layer shows with showInactive everywhere (never focus()).
assert.ok(mainJs.includes("showInactive"),
  "the game HUD layer is shown with showInactive");

// ─── settings.js wiring: the report joins the monitor note ───

assert.ok(settingsJs.includes("state.settings.hudSessionReport"),
  "paintHudAvailability prefers the Linux session report");
assert.ok(settingsJs.includes("hudDetectionUnavailable"),
  "the ticket 1003 detection-unavailable note still shows");
assert.ok(settingsJs.includes("fallbackMonitorLabel("),
  "the ticket 1003 monitor label still names the monitor");
assert.ok(settingsHtml.includes("id=\"hud-platform-note\""),
  "the note element the report is painted into exists");
assert.ok(settingsHtml.includes("On Windows it attaches to the game window"),
  "the Windows attach copy stands");

// ─── docs: the implementation and the KDE manual checks are recorded ───

assert.ok(linuxDoc.includes("Implementation (ticket 1040)"),
  "the Linux doc records the implementation section");
assert.ok(linuxDoc.includes("Manual check notes for KDE Plasma Wayland"),
  "the Linux doc carries the KDE Plasma Wayland manual check notes");
assert.ok(linuxDoc.includes("overlayWaylandXwayland"),
  "the implementation section names the hidden opt-in");
assert.ok(linuxDoc.includes("linuxOverlayZOrderCall"),
  "the implementation section names the z-order wiring");
assert.ok(linuxDoc.includes("linuxOverlaySessionReport"),
  "the implementation section names the session report wiring");
// The Linux interact input path is documented (FAIL item: say so in docs).
assert.ok(linuxDoc.includes("whole") || linuxDoc.includes("takes input on the **whole** window"),
  "the implementation section says the Linux interact window takes input on the whole window");
// The corrected premise stands in the docs.
assert.ok(linuxDoc.includes("not verified yet"),
  "the implementation section says the KWin stacking behavior is not verified yet");

console.log("linux overlay always-on-top tests passed");
console.log("# done test_linux_overlay_always_on_top.js");
