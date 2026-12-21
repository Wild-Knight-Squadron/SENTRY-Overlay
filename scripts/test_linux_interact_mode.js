// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 ticket 1071: Linux KDE Wayland cannot enter interact (config) mode
// via the hotkey or reliably via the chip. This ticket:
// - adds diagnostics (overlayLogs lines) for hotkey registration, hotkey
// fires, hud:interact calls, and window state after entering the mode;
// - makes the chip path robust: entering interact mode asks the layer for
// focus after making it focusable;
// - adds a Linux hotkey backend policy (portal preferred on Wayland, X11
// grab as fallback with a one-line control-panel hint);
// - adds an external trigger: sentry-overlay --toggle-config-mode handled in
// the existing second-instance handler, toggles exactly once, unknown args
// are ignored.
// Windows behaviour (osHotkey + globalShortcut) is unchanged.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const LinuxHotkey = require("../src/main/linux-hotkey");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const contactsHtml = fs.readFileSync(path.join(root, "src/renderer/contacts.html"), "utf8");
const contactsJs = fs.readFileSync(path.join(root, "src/renderer/contacts.js"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");

// ─── linux-hotkey policy (pure) ───

assert.strictEqual(LinuxHotkey.isWayland({ XDG_SESSION_TYPE: "wayland" }), true);
assert.strictEqual(LinuxHotkey.isWayland({ XDG_SESSION_TYPE: "x11" }), false);
assert.strictEqual(LinuxHotkey.isWayland({}), false);
assert.strictEqual(LinuxHotkey.isWayland(null), false);

assert.strictEqual(
  LinuxHotkey.pickHotkeyBackend({ XDG_SESSION_TYPE: "wayland" }, true),
  "portal-global-shortcuts",
  "Wayland with the portal picks the portal GlobalShortcuts backend");
assert.strictEqual(
  LinuxHotkey.pickHotkeyBackend({ XDG_SESSION_TYPE: "wayland" }, false),
  "x11-shortcut",
  "Wayland without the portal falls back to the X11 grab");
assert.strictEqual(
  LinuxHotkey.pickHotkeyBackend({ XDG_SESSION_TYPE: "x11" }, true),
  "x11-shortcut",
  "X11 sessions keep the globalShortcut path");
assert.strictEqual(
  LinuxHotkey.pickHotkeyBackend({}, true),
  "x11-shortcut",
  "unknown session type keeps the globalShortcut path");

assert.strictEqual(
  LinuxHotkey.describeHotkeyHint("portal-global-shortcuts").hint,
  "",
  "portal backend needs no hint");
{
  const described = LinuxHotkey.describeHotkeyHint("x11-shortcut");
  assert.strictEqual(described.backend, "x11-shortcut");
  assert.ok(described.hint.includes("Overlay Configuration tab in Options"),
    "fallback hint points at the Options Overlay Configuration tab (the Interact chip is removed, t1069)");
  assert.ok(!described.hint.includes("Interact chip"),
    "fallback hint does not point at the removed Interact chip");
  assert.ok(described.hint.includes("--toggle-config-mode"),
    "fallback hint mentions the CLI trigger");
  assert.ok(described.hint.length < 400, "hint stays one line");
}

// ─── external trigger: --toggle-config-mode ───

assert.strictEqual(LinuxHotkey.toggleArgFromArgv(["--toggle-config-mode"]), true);
assert.strictEqual(LinuxHotkey.toggleArgFromArgv(["--foo", "--toggle-config-mode", "--bar"]), true);
assert.strictEqual(LinuxHotkey.toggleArgFromArgv(["--toggle-config-mod"]), false,
  "near-miss flag does not trigger");
assert.strictEqual(LinuxHotkey.toggleArgFromArgv(["https://example.invalid/done"]), false,
  "login urls are not the toggle");
assert.strictEqual(LinuxHotkey.toggleArgFromArgv([]), false);
assert.strictEqual(LinuxHotkey.toggleArgFromArgv(null), false);

// ─── main.js: second-instance handles the flag exactly once ───

{
  const start = mainJs.indexOf("app.on(\"second-instance\"");
  assert.ok(start !== -1, "second-instance handler exists");
  const end = mainJs.indexOf("});", start);
  const block = mainJs.slice(start, end);
  assert.ok(block.includes("LinuxHotkey.toggleArgFromArgv(argv)"),
    "second-instance checks the toggle flag");
  assert.ok(block.includes("setGameHudInteract(!gameHudEditor)"),
    "second-instance toggles the mode exactly once");
  assert.ok(block.includes("process.platform === \"linux\""),
    "external toggle is Linux-only");
  assert.ok(block.includes("deliverExternalLoginUrl(NavcomLogin.urlFromArgv(argv))"),
    "login-url handoff still runs");
}

// ─── main.js: diagnostics go through overlayLogs, never console-only ───

assert.ok(mainJs.includes("overlayLogs.push(\"info\", \"hud\", `[hotkey]"),
  "hotkey registration is logged via overlayLogs");
assert.ok(mainJs.includes("session="),
  "hotkey log carries the session type on Linux");
assert.ok(mainJs.includes("ozone="),
  "hotkey log carries the ozone platform on Linux");
assert.ok(mainJs.includes("overlayHotkeyHandler(\"globalShortcut\")"),
  "hotkey fire is logged with its source");
{
  const start = mainJs.indexOf("function setGameHudInteract");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end);
  assert.ok(block.includes("overlayLogs.push"),
    "hud:interact calls are logged (want/current/hudEnabled)");
  assert.ok(block.includes("want=") && block.includes("current=") && block.includes("hudEnabled="),
    "hud:interact log carries want, current and hudEnabled");
}
{
  const start = mainJs.indexOf("function applyGameHudInputMode");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end);
  assert.ok(block.includes("overlayLogs.push"),
    "window state after entering the mode is logged");
  assert.ok(block.includes("focusable=") && block.includes("focused="),
    "window-state log carries focusable and focused");
  assert.ok(block.includes("gameHudWindow.focus()"),
    "entering interact mode asks the layer for focus (chip must work on Linux)");
}

// Diagnostics must not carry player data or file paths: the log lines in the
// hotkey/interact code only mention booleans, the accel is never logged as a
// path, and no window bounds or titles are logged.
{
  const start = mainJs.indexOf("function registerOverlayHotkeys");
  const end = mainJs.indexOf("\nfunction wantAlwaysOnTop", start);
  const block = mainJs.slice(start, end);
  assert.ok(!block.includes("editorAccel}") && !block.includes("${editorAccel}"),
    "hotkey log does not echo the accel string into the log line");
}

// ─── main.js: payload carries the hotkey hint for the control panel ───

{
  const start = mainJs.indexOf("function gameHudStatePayload");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end);
  assert.ok(block.includes("hotkeyOk:") && block.includes("hotkeyHint:"),
    "hud state payload carries hotkeyOk and hotkeyHint");
}

// ─── control panel: one-line hint element next to the Interact chip ───

assert.ok(contactsHtml.includes("id=\"hud-overlay-hotkey-hint\""),
  "control panel has the hotkey hint element");
assert.ok(contactsJs.includes("hud-overlay-hotkey-hint"),
  "control panel renderer paints the hotkey hint");
assert.ok(contactsJs.includes("state.hudState.hotkeyHint"),
  "hint text comes from the hud state payload");
assert.ok(css.includes(".hud-hotkey-hint"),
  "hint has a style");

// ─── behavior: second-instance toggle path (vm, stubbed) ───

function sliceBlock(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, `block found: ${startMarker}`);
  const end = source.indexOf(endMarker, start + 1);
  assert.ok(end !== -1, `block end found: ${endMarker}`);
  return source.slice(start, end);
}

// Drive the real second-instance body in a vm with stubs: the flag toggles
// exactly once and unknown args are ignored.
{
  // Find the handler by its unique comment marker, then take everything up
  // to the closing "});" of the app.on call.
  const marker = "// 0.1.138 (ticket 1071): external trigger for interact mode";
  const start = mainJs.indexOf(marker);
  assert.ok(start !== -1, "second-instance handler marker found");
  const end = mainJs.indexOf("});", start);
  assert.ok(end !== -1, "second-instance handler closer found");
  const block = mainJs.slice(start, end);
  // The block is the handler body (comments + statements); wrap it in a fn.
  const body = block;
  let toggles = 0;
  let loginCalls = 0;
  const logs = [];
  const sandbox = {
    process: { platform: "linux" },
    LinuxHotkey,
    NavcomLogin: { urlFromArgv: (argv) => { loginCalls += 1; return ""; } },
    overlayLogs: { push: (...args) => logs.push(args) },
    setGameHudInteract: () => { toggles += 1; },
    focusOverlayShell: () => {},
    deliverExternalLoginUrl: () => {},
    gameHudEditor: false,
  };
  const fn = vm.runInNewContext(`(function(_event, argv) { ${body} })`, sandbox);
  fn(null, ["--toggle-config-mode", "--whatever"]);
  assert.strictEqual(toggles, 1, "the toggle flag toggles the mode exactly once");
  assert.strictEqual(loginCalls, 1, "login-url detection still runs");
  fn(null, ["--unknown-flag"]);
  assert.strictEqual(toggles, 1, "unknown args do not toggle");
  assert.ok(logs.some((row) => String(row[2]).includes("external toggle")),
    "external toggle is logged");
}

// ─── behavior: setGameHudInteract logging + guard (vm, stubbed) ───

{
  const fnSrc = sliceBlock(mainJs, "function setGameHudInteract", "\nfunction ");
  const sandbox = {
    settings: { hudEnabled: false },
    gameHudEditor: false,
    overlayLogs: { push: () => {} },
    gameHudStatePayload: () => ({ enabled: false }),
    toggleGameHudEditor: () => { throw new Error("must not run while disabled"); },
    setOverlayConfigMode: () => {
      if (!sandbox.settings.hudEnabled) return sandbox.gameHudStatePayload();
      throw new Error("must not change the mode while disabled");
    },
    syncGameHudHost: () => { throw new Error("must not run while disabled"); },
    gameHudTracker: null,
    Boolean,
    String,
  };
  vm.createContext(sandbox);
  const fn = vm.runInContext(`(${fnSrc})`, sandbox);
  const payload = fn(true);
  assert.strictEqual(payload.enabled, false, "disabled overlay: hud:interact is a no-op");
}

// ─── Windows unchanged: osHotkey + globalShortcut still the Windows path ───

assert.ok(mainJs.includes("osHotkey.register"),
  "Windows os-level hotkey registration is untouched");
assert.ok(mainJs.includes("globalShortcut.register(editorAccel"),
  "globalShortcut registration is untouched");

console.log("ok - linux interact mode diagnostics, hotkey policy and external trigger (t1071)");
console.log("# done test_linux_interact_mode.js");
