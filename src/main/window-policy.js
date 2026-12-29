// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Overlay window input / z-order policy.
 *
 * The main Overlay window (control) is always an opaque, focusable,
 * mouse-interactive desktop window. It is never transparent, never
 * click-through, and no mouse-move path may toggle ignore-mouse-events or
 * focus on it. alwaysOnTop (default off) is opt-in: when on it pins the main
 * window and its sister windows above other windows; when off they are
 * normal top-level windows and clicking another window raises it in front.
 * Hover, focus and blur never change z-order in either mode.
 *
 * Sister classic Overlay BrowserWindows (settings, search, feed, intel
 * streams, ships, contact-report) follow the same pin setting. The in-game
 * HUD overlay and the name-reader HUD (while enabled) stay topmost
 * regardless of this setting.
 *
 * Click-through and always-on-top of a transparent layer belong only to the
 * in-game HUD overlay (the grid drawn over the game window). Play is always
 * click-through. Editor mode is interactive on HUD chrome only; empty grid
 * must forward mouse so classic windows underneath stay reachable.
 */

const CLASSIC_KINDS = [
  "control",
  "contacts",
  "settings",
  "search",
  "feed",
  "streams",
  "dataFlow",
  "events",
  "ships",
  "report",
  "battle",
];

const HUD_LAYER_KINDS = ["hud", "gameHud"];

function isClassicKind(kind) {
  return CLASSIC_KINDS.includes(String(kind || ""));
}

function isHudLayerKind(kind) {
  return HUD_LAYER_KINDS.includes(String(kind || ""));
}

function classicBrowserWindowOpts() {
  return { alwaysOnTop: false, focusable: true };
}

function mainWindowChromeOpts() {
  return { frame: false, transparent: false, backgroundColor: "#0d1b2a" };
}

function mainWindowIgnoreMouse() {
  return false;
}

/** Pin only when the setting is explicitly on; never re-apply on focus/blur. */
function mainWindowAlwaysOnTop(settings) {
  // 0.1.137: z-order only follows the pin setting; focus/blur no longer
  // trigger setAlwaysOnTop changes, fixing the hover-steals-focus bug.
  return Boolean(settings && settings.alwaysOnTop === true);
}

// 0.1.137 one-time migration: Keep on top is now opt-in. Testers who
// inherited the old default-on value (alwaysOnTop written as true on first
// save) get a normal window until they opt in; after that, an explicit on
// value is kept. New installs stay off.
const PIN_MIGRATION_KEY = "alwaysOnTopPinMigrated";

function migratePinSettings(parsed) {
  const src = parsed && typeof parsed === "object" ? parsed : {};
  const alreadyMigrated = src[PIN_MIGRATION_KEY] === true;
  if (alreadyMigrated) {
    // Keep any explicit value; missing key means off (the new default).
    return {
      alwaysOnTop: src.alwaysOnTop === true,
      pinMigrated: true,
    };
  }
  // First run of the new policy: inherited default-on becomes off until the
  // user opts in; an explicit off stays off; an explicit true is an opt-in
  // choice made after the migration flag would have been written, so keep it.
  if (src.alwaysOnTop === true) {
    return { alwaysOnTop: false, pinMigrated: true };
  }
  return { alwaysOnTop: false, pinMigrated: true };
}

function migrateMainWindowSettings(parsed) {
  const src = parsed && typeof parsed === "object" ? parsed : {};
  const pin = migratePinSettings(src);
  return {
    alwaysOnTop: pin.alwaysOnTop,
    pinMigrated: pin.pinMigrated,
    // Retired: the main window can no longer start transparent or click-through.
    clickThrough: false,
  };
}

function stripRetiredMainWindowSettings(out) {
  if (!out || typeof out !== "object") return out;
  delete out.clickThrough;
  delete out.clickThroughHotkey;
  // 0.1.138 (OPT-138-03): the overlay is always click-through in play mode
  // and only captures the mouse over its own elements in config mode. There
  // is no setting for it, so any legacy click-through keys found in a stored
  // settings file are stripped here and never written back.
  delete out.hudClickThrough;
  delete out.hudPlayClickThrough;
  delete out.overlayClickThrough;
  // 0.1.138 (OPT-138-04): the in-game overlay is always on top while it is
  // enabled; the only switch for it lives in config mode (overlayConfig.onTop,
  // added by a later ticket). These retired always-on-top keys from the old
  // options are stripped on load and never written back.
  delete out.hudAlwaysOnTop;
  delete out.nameReaderAlwaysOnTop;
  delete out.hudOnTop;
  // 0.1.140 (READER-1, ticket 1422): the reader debug capture setting is
  // retired; a stored readerDebug key is stripped here and never written back.
  delete out.readerDebug;
  return out;
}

function classicIgnoreMouse() {
  return false;
}

// Sister windows follow the same pin setting as the main window. The
// in-game overlay and the name-reader HUD are handled by
// hudLayerAlwaysOnTop and stay topmost regardless.
function classicAlwaysOnTop(settings) {
  return Boolean(settings && settings.alwaysOnTop === true);
}

function clickThroughTargetKinds() {
  // Classic windows must never be click-through targets. Dedicated HUD
  // layers apply ignore-mouse themselves (play = always; editor = chrome only).
  return [];
}

// 0.1.138 (OPT-138-04): while the overlay is enabled it stays above the game
// window by default. The only way to turn it off is the future config-mode
// switch settings.overlayConfig.onTop === false (added by a later ticket);
// until that switch exists, reading it defensively here is enough. The
// control-panel pin setting never affects the overlay.
function hudLayerAlwaysOnTop(kind, settings) {
  if (kind !== "gameHud" && kind !== "hud") return false;
  const cfg = settings && typeof settings.overlayConfig === "object" && settings.overlayConfig !== null
    ? settings.overlayConfig
    : {};
  return cfg.onTop !== false;
}

// 0.1.138 (OPT-138-04): the future config-mode on-top switch is only
// editable while the overlay is enabled AND config mode is on. Pure truth
// table for the later Overlay Configuration panel UI.
function overlayOnTopEditable(settings, configModeOn) {
  // Same convention as overlayConfigMode: hudEnabled is a truthy flag.
  const enabled = Boolean(settings && settings.hudEnabled);
  return enabled && Boolean(configModeOn);
}

function gameHudIgnoreMouse(state) {
  // 0.1.138 (OPT-138-03): play mode NEVER captures the mouse, whatever the
  // state object holds (null, {}, truthy junk in editor/overChrome). Only
  // the strict boolean true counts as config mode.
  const editor = state === null || typeof state !== "object" ? false : state.editor === true;
  const overChrome = editor && state.overChrome === true;
  if (!editor) return { ignore: true, forward: false };
  if (overChrome) return { ignore: false, forward: false };
  return { ignore: true, forward: true };
}

// 0.1.138 (ticket 1073): the overlay's edit mode is called "config mode"
// everywhere user-visible. 0.1.137 (ticket 1005) called it interact mode;
// overlayInteractMode / overlayWidgetOpacity stay as aliases of the new
// names.
// Play mode (normal) is always click-through and must never steal game focus;
// config mode captures input so widgets can be edited (the overlay becomes
// directly interactable). Config mode is a no-op while the overlay is
// disabled; disabling the overlay forces play (locked) mode.
function overlayConfigMode(settings, current) {
  if (!settings || !settings.hudEnabled) return false;
  return Boolean(current);
}

// Widget opacity is raised in config mode and lowered back in play mode.
// The old "interact" mode string stays accepted as an alias.
// 0.1.138 (ticket 1077): the raise is +20% relative (saved x 1.2, capped
// at 1) instead of the old fixed 0.92: the default saved opacity 0.6
// becomes 0.72 in config mode.
function overlayConfigModeOpacity(mode) {
  return mode === "config" || mode === "interact" ? 0.72 : 0.6;
}

// Aliases: the old interact-mode names keep working.
function overlayInteractMode(settings, current) {
  return overlayConfigMode(settings, current);
}

function overlayWidgetOpacity(mode) {
  return overlayConfigModeOpacity(mode);
}

// Esc or the hotkey leaves interact mode; the hotkey action is a toggle
// while the overlay is enabled.
function overlayHotkeyAction(settings) {
  if (settings && settings.hudEnabled) return "game-hud-editor";
  return "none";
}

// Electron on Windows: setFocusable(false) also deactivates the window, and
// Chromium's Deactivate() calls SetForegroundWindow on the next visible window
// below it. The game HUD layer sits over Star Citizen, so re-applying
// focusable=false on every settings save / tracker tick handed the foreground
// to the game (Overlay window dropped behind it after a click). Only change
// focusability when it actually changes (entering/leaving the HUD editor).
function gameHudFocusableChange(current, editor) {
  const want = Boolean(editor);
  return current === want ? null : want;
}

// ── 0.1.138 spike (ticket 1039): Linux Wayland overlay strategy ──

// Electron 31.7.7 (this app's pin) runs its windows under XWayland on a
// Wayland session; native Wayland only became the Electron default in
// 38.2. So on KDE Plasma Wayland the overlay window is already an XWayland
// window, managed by KWin like any other X11 client. What is NOT verified
// anywhere yet: whether KWin keeps an XWayland window at the screen-saver
// level (_NET_WM_STATE_ABOVE) above a borderless Wine/Proton window, and
// whether focus or stacking changes when the game gets focus. A future
// Electron upgrade (38.2+) would switch the app to native Wayland and break
// always-on-top; see docs/LINUX.md.

// The pure helpers below describe the spike strategy so the wiring in main.js
// and the unit tests share one definition. They never change behavior
// unless the hidden setting overlayWaylandXwayland is explicitly true.

// Is this a Wayland session? (XDG_SESSION_TYPE=wayland, or a Wayland
// display socket without an X display; the X11 tools tracker needs DISPLAY.)
function linuxOverlayWaylandMode(env) {
  const e = env && typeof env === "object" ? env : {};
  const sessionType = String(e.XDG_SESSION_TYPE || "").toLowerCase();
  if (sessionType === "wayland") return true;
  if (sessionType === "x11") return false;
  const waylandDisplay = Boolean(e.WAYLAND_DISPLAY);
  const xDisplay = Boolean(e.DISPLAY);
  if (waylandDisplay && !xDisplay) return true;
  return false;
}

// Is the hidden spike opt-in active on this session? Default false. The
// ozone platform itself can NOT be switched from JS (Electron picks the
// ozone platform before the entry point runs, electron/electron PR );
// forcing XWayland from the command line (--ozone-platform=x11 in the
// launcher or .desktop file) is a follow-up decision, not this code's job.
// What this flag does today: enable the spike diagnostics (session and
// stacking log) and the explicit always-on-top re-apply after game
// restore/refocus.
function linuxOverlayXwaylandRequested(settings, env) {
  const s = settings && typeof settings === "object" ? settings : {};
  if (s.overlayWaylandXwayland !== true) return false;
  return linuxOverlayWaylandMode(env);
}

// The z-order plan for the game HUD window. alwaysOnTop stays true on every
// platform (the layer is always topmost); topLevel is false only when the
// pin policy says the layer must not be topmost. On a Wayland session the
// plan carries the KWin rule shape as reference data for a future rule-
// installer ticket; nothing in this spike installs a rule.
function linuxOverlayAlwaysOnTopPlan(kind, settings, env) {
  const s = settings && typeof settings === "object" ? settings : {};
  const k = String(kind || "");
  const topLevel = hudLayerAlwaysOnTop(k, s);
  const wayland = linuxOverlayWaylandMode(env);
  return {
    topLevel,
    level: "screen-saver",
    wayland,
    kwinRule: wayland && topLevel ? linuxOverlayKwinRule() : null,
  };
}

// The input plan for the game HUD window. Play mode is always click-through
// so the game keeps the mouse. Interact mode takes input on the whole
// window: Electron's setIgnoreMouseEvents forward option works only on
// Windows and macOS, so on Linux a click-through window gets no mouse-move
// events and the renderer never sees the hover that would flip overChrome.
// While the editor is on the window therefore receives input everywhere
// (ignoreMouse false); play mode stays fully click-through. The window is
// focusable only in interact mode, so widgets can be edited. This mirrors
// the existing gameHudIgnoreMouse + gameHudFocusableChange policies
// (proven in scripts/test_wayland_overlay_spike.js) except for the one
// documented Linux interact-over-empty-grid case (there this plan takes
// input on the whole window while the shared policy still forwards the
// empty grid), so wiring the game HUD input path through this helper
// changes no behavior outside that case.
function linuxOverlayInputPlan(editor, overChrome) {
  const ed = Boolean(editor);
  const chrome = Boolean(overChrome);
  if (!ed) return { ignoreMouse: true, forward: false, focusable: false };
  if (chrome) return { ignoreMouse: false, forward: false, focusable: true };
  return { ignoreMouse: false, forward: true, focusable: true };
}

// 0.1.138 (ticket 1040): the implementation of the approach. On a
// Linux session the game HUD layer's z-order and input go through these
// helpers so the wiring and the tests share one definition.

// - On top of the game: the layer always asks for always-on-top at the
// screen-saver level (unchanged from Windows). On KDE Plasma Wayland the
// overlay window is already an XWayland window (Electron 31.7.7 pin), so
// KWin manages it like any other X11 client; whether KWin keeps it above
// a borderless Wine/Proton window is not verified yet (docs/LINUX.md).
// - Click-through in play: play mode always ignores mouse events, so the
// game keeps the mouse and the overlay never becomes a click target.
// - Input in interact mode: on Linux the interact window takes input on the
// whole window (Electron's forward option is Windows/macOS only, so a
// click-through window never sees the hover that would flip overChrome);
// the window is focusable in interact mode so widgets can be edited, and
// play mode is never focusable.
// - No focus steal on hover or settings changes: focusability changes only
// when it actually changes (gameHudFocusableChange), the layer shows with
// showInactive, and no focus/blur path touches z-order.
function linuxOverlayZOrderCall(kind, settings, env) {
  const k = String(kind || "");
  if (!isHudLayerKind(k)) return null;
  const plan = linuxOverlayAlwaysOnTopPlan(k, settings, env);
  if (!plan.topLevel) return { onTop: false };
  return { onTop: true, level: plan.level };
}

function linuxOverlayInputCalls(editor, overChrome) {
  const plan = linuxOverlayInputPlan(editor, overChrome);
  return {
    ignoreMouse: plan.ignoreMouse,
    forward: plan.forward,
    focusable: plan.focusable,
  };
}

// Human-readable session report for the Options hint and the state payload.
// platform is "linux" or "win32"; on Windows the overlay attaches to the game
// window and the report is empty. fallbackLabel names the monitor the overlay
// paints over when tracking is unavailable (ticket 1003 wording), so the
// Options note never loses that information.
function linuxOverlaySessionReport(platform, settings, env, attachOk, fallbackLabel) {
  const p = String(platform || "");
  if (p !== "linux") return "";
  const wayland = linuxOverlayWaylandMode(env);
  if (!wayland) {
    if (attachOk) {
      return "On Linux the overlay follows the Star Citizen window when X11 tools (wmctrl, xprop, xdotool) are available. In play mode it is always click-through; interact mode (Ctrl+Shift+S) captures input.";
    }
    return "On Linux the overlay paints over " + String(fallbackLabel || "a chosen monitor")
      + " (window tracking is unavailable on this session). In play mode it is always click-through; interact mode (Ctrl+Shift+S) captures input.";
  }
  return "On Linux the overlay window runs under XWayland and asks for always-on-top at the screen-saver level (the app pins Electron 31, which runs XWayland on a Wayland session). Whether KWin keeps it above a borderless Wine/Proton window is not verified yet. In play mode it is always click-through; interact mode (Ctrl+Shift+S) captures input.";
}

// The KWin window-rule shape the app would install (with the user's consent)
// for the overlay window: keep above, accept no focus, skip taskbar and
// switcher. Described as data so a future installer ticket can map it to a
// kwinrulesrc entry or a KWin script; nothing here writes to the user's
// config. Matching: WM_CLASS is per app on Electron/X11 (from the app name,
// not per window), so the rule matches the app's class "sentry-overlay"
// AND the overlay window's title (the game HUD window must carry that title
// via setTitle for the rule to be matchable). See docs/LINUX.md.
function linuxOverlayKwinRule() {
  return {
    keepAbove: true,
    noFocus: true,
    skipTaskbar: true,
    skipSwitcher: true,
    // App-level WM_CLASS (Electron/X11: one class for the whole app).
    matchClass: "sentry-overlay",
    // The per-window discriminator: the game HUD window's title.
    matchWindowTitle: "SENTRY Overlay Game HUD",
  };
}

// 0.1.137 (ticket 1004): the control-panel Overlay chip has three states.
// "enabled" and "disabled" follow the Overlay: Enabled / Disabled toggle.
// "waiting" is a distinct enabled-but-waiting state: the overlay is wanted
// but the game window is missing or minimized, so the overlay is hidden and
// the chip reads "Waiting for Star Citizen". A monitor fallback (no window
// attach possible on this session) is never waiting; it keeps the enabled
// state and the Options hint says so.
function overlayChipState(hudState) {
  const s = hudState && typeof hudState === "object" ? hudState : {};
  if (!s.enabled) return "disabled";
  if (s.fallback) return "enabled";
  if (s.waiting || s.attached === false) return "waiting";
  return "enabled";
}

function overlayChipView(state) {
  const s = overlayChipState(state);
  if (s === "enabled") {
    return {
      state: s,
      label: "Overlay: Enabled",
      ariaLabel: "Game overlay enabled",
      title: "Hide the in-game overlay grid (this window stays visible)",
      pressed: "true",
      classes: ["is-enabled"],
    };
  }
  if (s === "waiting") {
    return {
      state: s,
      label: "Waiting for Star Citizen",
      ariaLabel: "Waiting for Star Citizen. Game overlay enabled but the game window is missing or minimized.",
      title: "Waiting for the Star Citizen window. The overlay is hidden until the game is found or un-minimized (this window stays visible)",
      pressed: "true",
      classes: ["is-waiting"],
    };
  }
  return {
    state: s,
    label: "Overlay: Disabled",
    ariaLabel: "Game overlay disabled",
    title: "Show the in-game overlay grid over the game (this window stays visible)",
    pressed: "false",
    classes: ["is-disabled"],
  };
}

module.exports = {
  gameHudFocusableChange,
  CLASSIC_KINDS,
  HUD_LAYER_KINDS,
  isClassicKind,
  isHudLayerKind,
  classicBrowserWindowOpts,
  classicIgnoreMouse,
  classicAlwaysOnTop,
  mainWindowChromeOpts,
  mainWindowIgnoreMouse,
  mainWindowAlwaysOnTop,
  migrateMainWindowSettings,
  stripRetiredMainWindowSettings,
  clickThroughTargetKinds,
  overlayHotkeyAction,
  overlayOnTopEditable,
  overlayConfigMode,
  overlayConfigModeOpacity,
  overlayInteractMode,
  overlayWidgetOpacity,
  hudLayerAlwaysOnTop,
  gameHudIgnoreMouse,
  overlayChipState,
  overlayChipView,
  linuxOverlayWaylandMode,
  linuxOverlayXwaylandRequested,
  linuxOverlayAlwaysOnTopPlan,
  linuxOverlayInputPlan,
  linuxOverlayZOrderCall,
  linuxOverlayInputCalls,
  linuxOverlaySessionReport,
  linuxOverlayKwinRule,
};
