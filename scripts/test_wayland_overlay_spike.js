// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 spike (ticket 1039, correction run): Linux always-on-top overlay
// on KDE Plasma Wayland. The pure window-policy helpers describe the spike
// strategy; the wiring in main.js must not change behavior unless the hidden
// setting overlayWaylandXwayland is explicitly true. Windows code paths are
// unchanged. The ozone platform is NOT switchable from JS (Electron picks it
// before the entry point runs), so this test also proves the dead ozone
// switch and the dead readWaylandXwaylandOptIn reader are gone.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const WindowPolicy = require("../src/main/window-policy");

// ─── linuxOverlayWaylandMode (pure) ───

assert.strictEqual(WindowPolicy.linuxOverlayWaylandMode({ XDG_SESSION_TYPE: "wayland" }), true,
  "XDG_SESSION_TYPE=wayland is a Wayland session");
assert.strictEqual(WindowPolicy.linuxOverlayWaylandMode({ XDG_SESSION_TYPE: "x11" }), false,
  "XDG_SESSION_TYPE=x11 is not Wayland even with a Wayland socket");
assert.strictEqual(WindowPolicy.linuxOverlayWaylandMode({ XDG_SESSION_TYPE: "wayland", DISPLAY: ":0" }), true,
  "an explicit Wayland session wins over an X display");
assert.strictEqual(WindowPolicy.linuxOverlayWaylandMode({ WAYLAND_DISPLAY: "wayland-0" }), true,
  "a Wayland display socket with no X display is Wayland");
assert.strictEqual(WindowPolicy.linuxOverlayWaylandMode({ WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" }), false,
  "a Wayland socket plus an X display is treated as X11 (XWayland path)");
assert.strictEqual(WindowPolicy.linuxOverlayWaylandMode({}), false,
  "no session signals is not Wayland");
assert.strictEqual(WindowPolicy.linuxOverlayWaylandMode(null), false,
  "null env is not Wayland");
assert.strictEqual(WindowPolicy.linuxOverlayWaylandMode({ XDG_SESSION_TYPE: "WAYLAND" }), true,
  "session type is case-insensitive");

// ─── linuxOverlayXwaylandRequested (pure) ───

assert.strictEqual(WindowPolicy.linuxOverlayXwaylandRequested({}, { XDG_SESSION_TYPE: "wayland" }), false,
  "the hidden setting defaults off: no spike behavior even on Wayland");
assert.strictEqual(WindowPolicy.linuxOverlayXwaylandRequested({ overlayWaylandXwayland: false }, { XDG_SESSION_TYPE: "wayland" }), false,
  "an explicit false keeps the current behavior");
assert.strictEqual(WindowPolicy.linuxOverlayXwaylandRequested({ overlayWaylandXwayland: true }, { XDG_SESSION_TYPE: "wayland" }), true,
  "the hidden setting on a Wayland session turns the spike on");
assert.strictEqual(WindowPolicy.linuxOverlayXwaylandRequested({ overlayWaylandXwayland: true }, { XDG_SESSION_TYPE: "x11" }), false,
  "the hidden setting does nothing on a pure X11 session");
assert.strictEqual(WindowPolicy.linuxOverlayXwaylandRequested({ overlayWaylandXwayland: "yes" }, { XDG_SESSION_TYPE: "wayland" }), false,
  "only a strict true opts in");
assert.strictEqual(WindowPolicy.linuxOverlayXwaylandRequested(null, { XDG_SESSION_TYPE: "wayland" }), false,
  "null settings never turn the spike on");

// ─── linuxOverlayAlwaysOnTopPlan (pure) ───

const x11Env = { XDG_SESSION_TYPE: "x11" };
const waylandEnv = { XDG_SESSION_TYPE: "wayland" };

const planX11 = WindowPolicy.linuxOverlayAlwaysOnTopPlan("gameHud", {}, x11Env);
assert.strictEqual(planX11.topLevel, true, "the game HUD layer is topmost on X11");
assert.strictEqual(planX11.level, "screen-saver", "the overlay uses the screen-saver level");
assert.strictEqual(planX11.wayland, false, "an X11 session is not Wayland");
assert.strictEqual(planX11.kwinRule, null, "no KWin rule on X11");

const planWayland = WindowPolicy.linuxOverlayAlwaysOnTopPlan("gameHud", {}, waylandEnv);
assert.strictEqual(planWayland.topLevel, true, "the game HUD layer stays topmost on Wayland too");
assert.strictEqual(planWayland.wayland, true, "a Wayland session is flagged");
assert.ok(planWayland.kwinRule && planWayland.kwinRule.keepAbove === true,
  "a Wayland session describes a KWin keep-above rule");
assert.ok(planWayland.kwinRule.noFocus === true, "the KWin rule accepts no focus");
assert.ok(planWayland.kwinRule.skipTaskbar === true, "the KWin rule skips the taskbar");
assert.ok(planWayland.kwinRule.skipSwitcher === true, "the KWin rule skips the switcher");

// A non-HUD-layer kind is never topmost, so it gets no KWin rule.
const planControl = WindowPolicy.linuxOverlayAlwaysOnTopPlan("control", {}, waylandEnv);
assert.strictEqual(planControl.topLevel, false, "a classic window is not a topmost layer");
assert.strictEqual(planControl.kwinRule, null, "a classic window gets no KWin rule");

// The plan never changes behavior by itself: topLevel follows the existing
// hudLayerAlwaysOnTop policy.
assert.strictEqual(
  planWayland.topLevel,
  WindowPolicy.hudLayerAlwaysOnTop("gameHud", {}),
  "the plan defers to the existing topmost policy",
);

// ─── linuxOverlayInputPlan (pure, same results as the existing policies) ───

const play = WindowPolicy.linuxOverlayInputPlan(false, false);
assert.strictEqual(play.ignoreMouse, true, "play mode is always click-through");
assert.strictEqual(play.forward, false, "play mode does not forward mouse");
assert.strictEqual(play.focusable, false, "play mode is not focusable (never steals game focus)");

// On Linux the interact window takes input on the WHOLE window: Electron's
// setIgnoreMouseEvents forward option works only on Windows and macOS, so a
// click-through window never sees the hover that would flip overChrome.
const interact = WindowPolicy.linuxOverlayInputPlan(true, false);
assert.strictEqual(interact.ignoreMouse, false, "Linux interact mode takes input on the whole window");
assert.strictEqual(interact.forward, true, "interact mode still forwards mouse over the grid");
assert.strictEqual(interact.focusable, true, "interact mode is focusable so widgets can be edited");

const interactChrome = WindowPolicy.linuxOverlayInputPlan(true, true);
assert.strictEqual(interactChrome.ignoreMouse, false, "interact mode captures input on the chrome");
assert.strictEqual(interactChrome.forward, false, "the chrome does not forward mouse");
assert.strictEqual(interactChrome.focusable, true, "the chrome is focusable so widgets can be edited");

// The plan must agree with the existing gameHudIgnoreMouse policy for every
// editor/overChrome combination EXCEPT Linux interact-over-empty-grid: there
// the Linux plan deliberately takes input on the whole window (Electron's
// forward option is Windows/macOS only), while the shared policy still
// forwards the empty grid. Wiring the Linux input path through this plan
// changes no behavior outside that one documented case.
for (const editor of [false, true]) {
  for (const overChrome of [false, true]) {
    const mouse = WindowPolicy.gameHudIgnoreMouse({ editor, overChrome });
    const plan = WindowPolicy.linuxOverlayInputPlan(editor, overChrome);
    if (editor && !overChrome) {
      assert.strictEqual(plan.ignoreMouse, false,
        "Linux interact-over-grid takes input on the whole window (documented Linux-only case)");
      assert.strictEqual(plan.forward, mouse.forward,
        `input plan forward agrees for editor=${editor} overChrome=${overChrome}`);
      continue;
    }
    assert.strictEqual(plan.ignoreMouse, mouse.ignore,
      `input plan ignore-mouse agrees for editor=${editor} overChrome=${overChrome}`);
    assert.strictEqual(plan.forward, mouse.forward,
      `input plan forward agrees for editor=${editor} overChrome=${overChrome}`);
  }
}
assert.strictEqual(WindowPolicy.linuxOverlayInputPlan(true, false).focusable, true,
  "interact focusability matches gameHudFocusableChange's want");
assert.strictEqual(WindowPolicy.linuxOverlayInputPlan(false, false).focusable, false,
  "play focusability matches gameHudFocusableChange's want");

// ─── linuxOverlayKwinRule (pure, stable shape; class + title match) ───

const rule = WindowPolicy.linuxOverlayKwinRule();
assert.deepStrictEqual(Object.keys(rule).sort(),
  ["keepAbove", "matchClass", "matchWindowTitle", "noFocus", "skipSwitcher", "skipTaskbar"],
  "the KWin rule shape is a fixed set of fields");
assert.strictEqual(rule.keepAbove, true);
assert.strictEqual(rule.noFocus, true);
assert.strictEqual(rule.skipTaskbar, true);
assert.strictEqual(rule.skipSwitcher, true);
// WM_CLASS on Electron/X11 is per app (from the app name, package.json
// "sentry-overlay"), not per window, so the rule must match the app class
// AND the overlay window's title, never a made-up per-window class.
assert.strictEqual(rule.matchClass, "sentry-overlay",
  "the KWin rule matches the app's real WM_CLASS (package.json name)");
assert.strictEqual(typeof rule.matchWindowTitle, "string",
  "the KWin rule carries the per-window title discriminator");
assert.ok(rule.matchWindowTitle.length > 0, "the title discriminator is not empty");

// ─── main.js wiring: the hidden setting is strict-boolean and defaults off ───

const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
assert.ok(mainJs.includes("overlayWaylandXwayland: false"),
  "the hidden Wayland XWayland setting defaults off");
assert.ok(mainJs.includes("settings.overlayWaylandXwayland = settings.overlayWaylandXwayland === true"),
  "loadSettings keeps only a strict true");
assert.ok(mainJs.includes("next.overlayWaylandXwayland = next.overlayWaylandXwayland === true"),
  "settings:set keeps only a strict true");
assert.ok(mainJs.includes("WindowPolicy.linuxOverlayWaylandMode(process.env)"),
  "the overlay consults the Wayland detection policy");
assert.ok(mainJs.includes("WindowPolicy.linuxOverlayXwaylandRequested(settings, process.env)"),
  "the overlay consults the spike opt-in policy");
assert.ok(mainJs.includes("WindowPolicy.linuxOverlayAlwaysOnTopPlan(kind, settings, process.env)"),
  "the HUD layer chrome consults the z-order plan policy");
assert.ok(mainJs.includes("WindowPolicy.linuxOverlayInputCalls("),
  "the game HUD input path is driven by the input calls helper");
const policyJs = fs.readFileSync(path.join(__dirname, "../src/main/window-policy.js"), "utf8");
assert.ok(policyJs.includes("linuxOverlayInputPlan(editor, overChrome)"),
  "the input calls helper is backed by the input plan helper");
assert.ok(mainJs.includes("WindowPolicy.linuxOverlayKwinRule().matchWindowTitle"),
  "the game HUD window carries the title the KWin rule matches");

// The dead ozone switch and the dead module-scope settings reader are gone
// (the ozone platform cannot be switched from JS at all: Electron picks it
// before the entry point runs).
assert.ok(!mainJs.includes("readWaylandXwaylandOptIn"),
  "the dead module-scope opt-in reader is removed");
assert.ok(!mainJs.includes('appendSwitch("ozone-platform-hint"'),
  "the dead ozone platform-hint switch is removed");
assert.ok(!mainJs.includes("ozone-platform-hint"),
  "no ozone platform-hint text remains in main.js");

// The spike does one real thing when on: on a Wayland session it logs the
// detection and re-applies the screen-saver level after tracker syncs.
assert.ok(mainJs.includes("linux overlay detection:"),
  "the spike logs the session detection");
assert.ok(mainJs.includes("linux overlay spike: re-applied screen-saver level after sync"),
  "the spike re-applies and logs the stacking call after sync");
// The tools list is resolved from the async getAvailableTools() Promise, not
// read synchronously (the old code always logged tools=unknown).
assert.ok(mainJs.includes("Promise.resolve(LinuxGameWindow.getAvailableTools())"),
  "the X11 tool list is awaited, not read synchronously");

// ─── correction 2: both spike log sites are gated on the hidden setting ───
// (a supervisor check found them running on every Linux start even with the
// setting off; the default log must stay unchanged)
const detectionGate = mainJs.indexOf('if (process.platform === "linux"\n    && WindowPolicy.linuxOverlayXwaylandRequested(settings, process.env)) {');
const chromeGate = mainJs.indexOf('if (process.platform === "linux" && kind === "gameHud") {');
assert.ok(detectionGate !== -1,
  "the detection log block is gated on linuxOverlayXwaylandRequested");
assert.ok(chromeGate !== -1,
  "the HUD chrome block is found");
assert.ok(mainJs.indexOf("const spikeOn = WindowPolicy.linuxOverlayXwaylandRequested(settings, process.env);",
  chromeGate) > chromeGate
  && mainJs.indexOf("const spikeOn = WindowPolicy.linuxOverlayXwaylandRequested(settings, process.env);",
  chromeGate) < chromeGate + 400,
  "the HUD chrome block computes spikeOn from the same hidden setting");
assert.ok(mainJs.includes("if (plan.wayland && spikeOn) {"),
  "the spike stacking log runs only on Wayland with the hidden setting on");
// The detection block must not log when the setting is off: the old
// ungated form (log the detection on every Linux start) is gone.
assert.ok(!mainJs.includes("spikeSetting=${spikeOn}"),
  "the detection log no longer prints the off-state unconditionally");

// ─── correction 2: the KWin-rule title survives the page load ───
// The page load replaces the window title from the document <title>, so the
// title the KWin rule matches must be re-pinned after the load and page
// title updates must not win. Linux only (no Windows change).
assert.ok(mainJs.includes('gameHudWindow.on("page-title-updated"'),
  "the game HUD window blocks page title updates (Linux pins the rule title)");
assert.ok(mainJs.includes('gameHudWindow.once("did-finish-load"'),
  "the game HUD window re-pins the rule title after the page load");
const pinBlock = mainJs.indexOf("const pinHudTitle = () => {");
assert.ok(pinBlock !== -1, "the title pin helper exists in createGameHudHost");
assert.ok(mainJs.indexOf('if (process.platform !== "linux") return;', pinBlock) > pinBlock
  && mainJs.indexOf('if (process.platform !== "linux") return;', pinBlock) < pinBlock + 200,
  "the title pin is Linux-only (Windows behavior unchanged)");
assert.ok(mainJs.indexOf("linux overlay title after load:") > pinBlock,
  "the real window title after load is logged so the rule match can be confirmed");
// The after-load title log is gated on the hidden spike setting too: with
// the setting off (the default) the log is unchanged.
{
  const titleLogGate = mainJs.indexOf("linux overlay title after load:");
  assert.ok(mainJs.indexOf("WindowPolicy.linuxOverlayXwaylandRequested(settings, process.env)",
    titleLogGate - 200) > titleLogGate - 200
    && mainJs.indexOf("WindowPolicy.linuxOverlayXwaylandRequested(settings, process.env)",
    titleLogGate - 200) < titleLogGate,
    "the after-load title log is gated on linuxOverlayXwaylandRequested");
}
// The old un-pinned single setTitle before the load must be gone: a title
// set before loadFile is replaced by the document title.
assert.ok(!/try \{ gameHudWindow\.setTitle\(/.test(mainJs),
  "the pre-load setTitle (which the page load used to replace) is gone");

// Windows behavior is unchanged: the policy helpers are Linux-only and the
// Windows HUD path never consults them.
assert.ok(!mainJs.includes('process.platform === "win32" && WindowPolicy.linuxOverlay'),
  "the Windows path never consults the Linux overlay policy");

// ─── docs: the spike findings are recorded, corrected ───

const linuxDoc = fs.readFileSync(path.join(__dirname, "../docs/LINUX.md"), "utf8");
assert.ok(linuxDoc.includes("overlayWaylandXwayland"),
  "the Linux doc names the hidden spike setting");
assert.ok(linuxDoc.includes("Electron 31.7.7"),
  "the Linux doc records the Electron pin");
assert.ok(linuxDoc.includes("XWayland"),
  "the Linux doc records that the overlay already runs under XWayland");
assert.ok(!linuxDoc.includes("ozone-platform-hint=x11"),
  "the Linux doc no longer claims the JS setting switches the ozone platform");
assert.ok(linuxDoc.includes("PR #35630"),
  "the Linux doc records why the ozone platform is not switchable from JS");
assert.ok(linuxDoc.includes("Verified here"),
  "the Linux doc splits verified from unverified findings");
assert.ok(linuxDoc.includes("Not verified"),
  "the Linux doc lists what needs a real KDE session");
assert.ok(linuxDoc.includes("38.2"),
  "the Linux doc records the Electron 38.2 native-Wayland upgrade risk");
assert.ok(linuxDoc.includes("KWin"),
  "the Linux doc records the KWin window-rule finding");
assert.ok(linuxDoc.includes("matchWindowTitle") || linuxDoc.includes("title"),
  "the Linux doc says the KWin rule matches class plus title");

console.log("wayland overlay spike tests passed");
console.log("# done test_wayland_overlay_spike.js");
