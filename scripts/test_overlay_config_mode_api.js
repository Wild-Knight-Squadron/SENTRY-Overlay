// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 ticket 1074 (OPT-138-02): one explicit main-process config-mode
// API. setOverlayConfigMode(want) is the single entry point for the
// overlay's edit mode (hotkey, Esc, IPC channels, later the Options tab);
// getOverlayConfigMode() reads it; setGameHudInteract stays as a one-line
// alias. Rules: no-op + payload while the overlay is disabled; a mode flip
// syncs the host and broadcasts the hud state; a repeat call with the same
// value broadcasts but never re-creates the host window; disabling the
// overlay forces play (locked) mode through destroyGameHudHost. No UI in
// this ticket and the hotkey registration code is unchanged.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const GameWindow = require("../src/main/game-window");
const WindowPolicy = require("../src/main/window-policy");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");

// ─── source rule: only two places assign the mode flag ───

// setOverlayConfigMode (the entry point) and destroyGameHudHost (disabling
// the overlay forces play mode) are the only statements that assign
// gameHudEditor, besides the initial declaration.
{
  const assignments = [];
  const re = /gameHudEditor\s*=[^=]/g;
  let m;
  while ((m = re.exec(mainJs)) !== null) assignments.push(m.index);
  assert.strictEqual(assignments.length, 3,
    "exactly three gameHudEditor assignments: declaration, entry point, destroy");
  const decl = mainJs.lastIndexOf("let gameHudEditor", assignments[0]);
  assert.ok(decl !== -1 && decl < assignments[0], "the first is the initial declaration");
  const declBlock = mainJs.slice(decl, assignments[0] + 40);
  assert.ok(declBlock.includes("let gameHudEditor = false"),
    "the first assignment is the initial declaration");
  const setStart = mainJs.indexOf("function setOverlayConfigMode");
  const setEnd = mainJs.indexOf("\nfunction ", setStart + 10);
  assert.ok(assignments[1] > setStart && assignments[1] < setEnd,
    "the second assignment is inside setOverlayConfigMode");
  const destroyStart = mainJs.indexOf("function destroyGameHudHost");
  const destroyEnd = mainJs.indexOf("\nfunction ", destroyStart + 10);
  assert.ok(assignments[2] > destroyStart && assignments[2] < destroyEnd,
    "the third assignment is inside destroyGameHudHost");
}

// ─── hotkey registration code is untouched apart from the call site ───

{
  const start = mainJs.indexOf("function overlayHotkeyHandler");
  const end = mainJs.indexOf("function registerOverlayHotkeys");
  assert.ok(start !== -1 && end > start, "handler and registration found");
  const block = mainJs.slice(start, end);
  assert.ok(block.includes("setOverlayConfigMode(!getOverlayConfigMode())"),
    "the hotkey flips config mode via the single entry point");
  // Registration itself still lives in registerOverlayHotkeys and still
  // binds overlayHotkeyHandler; nothing about accelerators moved.
  // 0.1.138 (): registration still binds overlayHotkeyHandler, wrapped
  // only to pass the trigger source for diagnostics and the dedupe.
  assert.ok(mainJs.includes("globalShortcut.register(editorAccel, overlayHotkeyHandler)")
    || mainJs.includes("globalShortcut.register(editorAccel, () => overlayHotkeyHandler(\"globalShortcut\"))"),
    "hotkey registration is unchanged");
  assert.ok(mainJs.includes("osHotkey.register(overlayHotkeyHandler)")
    || mainJs.includes("osHotkey.register(() => overlayHotkeyHandler(\"osHotkey\"))"),
    "os-level hotkey registration is unchanged");
}

// ─── behavior: drive the real main.js functions in a vm sandbox ───

// main.js cannot be required outside Electron. Slice the config-mode
// functions plus their minimal collaborators out of the source and run them
// with stubbed BrowserWindow / tracker / GameWindow so the exact code the
// IPC channels execute is exercised.
function buildHarness(hudEnabled) {
  const names = [
    "getOverlayConfigMode",
    "setOverlayConfigMode",
    "setGameHudInteract",
    "toggleGameHudEditor",
    "gameHudStatePayload",
    "broadcastGameHudState",
    "syncGameHudHost",
    "linuxGameAbsent",
    "stopGamePresence",
    "applyGameHudInputMode",
    "applyGameHudIgnoreMouse",
    "createGameHudHost",
    "destroyGameHudHost",
    "hardenRendererContents",
    "stopGameHudTracker",
    "applyHudLayerChrome",
    "broadcastContacts",
    "overlayConfigView",
    "broadcastOverlayConfig",
    "currentHudLayoutKey",
    "physicalToHudBounds",
    "fallbackHudBounds",
  ];
  const chunks = [];
  for (const name of names) {
    const start = mainJs.indexOf(`function ${name}(`);
    assert.ok(start !== -1, `main.js has function ${name}`);
    const end = mainJs.indexOf("\nfunction ", start + 10);
    chunks.push(mainJs.slice(start, end === -1 ? undefined : end));
  }
  const src = chunks.join("\n");

  let createdHosts = 0;
  const broadcasts = [];
  const settings = { hudEnabled, fallbackMonitorId: null };
  const sandbox = {
    settings,
    gameHudEditor: false,
    gameHudHotkeyOk: true,
    gameHudHotkeyHint: "",
    // 0.1.138 (): null = presence not yet known, so linuxGameAbsent() is false.
    linuxGamePresenceLast: null,
    gamePresence: null,
    gameHudFocusable: false,
    gameHudWindow: null,
    gameHudTracker: { getLast: () => ({ attached: false }) },
    lastGameHudBounds: { x: 0, y: 0, width: 640, height: 360 },
    win32Finder: null,
    linuxFinder: null,
    WindowPolicy,
    GameWindow,
    OverlayConfig: { normalize: (raw) => raw },
    path,
    __dirname: path.join(root, "src", "main"),
    overlayLogs: { push: () => {} },
    // 0.1.138 (): the HUD chrome path checks process.platform for the Linux policy.
    process,
    overlayTelemetry: { noteUsage: () => {} },
    BrowserWindow: class FakeWindow {
      constructor() {
        createdHosts += 1;
        this.destroyed = false;
        this.visible = false;
      }
      isDestroyed() { return this.destroyed; }
      isVisible() { return this.visible; }
      showInactive() { this.visible = true; }
      hide() { this.visible = false; }
      getBounds() { return { x: 0, y: 0, width: 640, height: 360 }; }
      setBounds() {}
      setAlwaysOnTop() {}
      setIgnoreMouseEvents() {}
      setFocusable() {}
      setVisibleOnAllWorkspaces() {}
      setSkipTaskbar() {}
      setBackgroundColor() {}
      setProperty() {}
      loadFile() {}
      once() {}
      on() {}
      close() { this.destroyed = true; this.visible = false; }
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: "main-slice.js" });
  sandbox.__broadcastSink = broadcasts;
  // The broadcast helper sends through BrowserWindow.getAllWindows; give the
  // sandbox one fake window whose webContents records sends.
  const fakeWin = {
    isDestroyed: () => false,
    webContents: {
      send: (channel, payload) => {
        if (channel === "hud:state") broadcasts.push(payload);
      },
    },
  };
  sandbox.BrowserWindow.getAllWindows = () => [fakeWin];
  return { sandbox, broadcasts, settings, created: () => createdHosts };
}

// (a) disabled overlay: setOverlayConfigMode(true) stays false, no host.
{
  const { sandbox, broadcasts, created } = buildHarness(false);
  const out = vm.runInContext("setOverlayConfigMode(true)", sandbox);
  assert.strictEqual(vm.runInContext("getOverlayConfigMode()", sandbox), false,
    "config mode stays off while the overlay is disabled");
  assert.strictEqual(out.enabled, false, "the payload reports the overlay disabled");
  assert.strictEqual(out.configMode, false, "the payload never reports config mode while disabled");
  assert.strictEqual(created(), 0, "no host window is created while the overlay is disabled");
  assert.strictEqual(broadcasts.length, 0, "a disabled no-op does not broadcast");
}

// (b) enabled overlay: setOverlayConfigMode(true) becomes true, creates the
// host once and broadcasts the state.
{
  const { sandbox, broadcasts, created } = buildHarness(true);
  const out = vm.runInContext("setOverlayConfigMode(true)", sandbox);
  assert.strictEqual(vm.runInContext("getOverlayConfigMode()", sandbox), true,
    "config mode turns on for an enabled overlay");
  assert.strictEqual(out.configMode, true, "the payload reports config mode");
  assert.strictEqual(out.interact, true, "the interact alias agrees");
  assert.strictEqual(out.editor, true, "the editor alias agrees");
  assert.strictEqual(created(), 1, "entering config mode creates the host window");
  assert.ok(broadcasts.length >= 1, "the mode change broadcasts the hud state");
  assert.strictEqual(broadcasts[broadcasts.length - 1].configMode, true,
    "the broadcast payload carries config mode");
}

// (c) a repeat call with the same value broadcasts but does not re-create
// the host window.
{
  const { sandbox, broadcasts, created } = buildHarness(true);
  vm.runInContext("setOverlayConfigMode(true)", sandbox);
  const hostsAfterFirst = created();
  const sendsBefore = broadcasts.length;
  vm.runInContext("setOverlayConfigMode(true)", sandbox);
  assert.strictEqual(created(), hostsAfterFirst,
    "a repeat call never re-creates the host window");
  assert.ok(broadcasts.length > sendsBefore,
    "a repeat call still broadcasts the hud state");
  vm.runInContext("setOverlayConfigMode(false)", sandbox);
  assert.strictEqual(vm.runInContext("getOverlayConfigMode()", sandbox), false,
    "the entry point can leave config mode");
  assert.strictEqual(created(), hostsAfterFirst,
    "leaving config mode does not re-create the host window");
}

// (d) disabling the overlay forces play (locked) mode through
// destroyGameHudHost; the getter reads false afterwards.
{
  const { sandbox, settings } = buildHarness(true);
  vm.runInContext("setOverlayConfigMode(true)", sandbox);
  assert.strictEqual(vm.runInContext("getOverlayConfigMode()", sandbox), true);
  settings.hudEnabled = false;
  vm.runInContext("destroyGameHudHost()", sandbox);
  assert.strictEqual(vm.runInContext("gameHudEditor", sandbox), false,
    "destroying the host forces play mode");
  assert.strictEqual(vm.runInContext("getOverlayConfigMode()", sandbox), false,
    "the getter reads false after the overlay was disabled");
  // The disabled no-op also holds on the way back in.
  vm.runInContext("setOverlayConfigMode(true)", sandbox);
  assert.strictEqual(vm.runInContext("getOverlayConfigMode()", sandbox), false,
    "re-entering config mode while disabled is still a no-op");
}

// (e) the alias and the wrapper behave identically to the entry point.
{
  const { sandbox } = buildHarness(true);
  vm.runInContext("setGameHudInteract(true)", sandbox);
  assert.strictEqual(vm.runInContext("getOverlayConfigMode()", sandbox), true,
    "the old alias turns config mode on");
  vm.runInContext("toggleGameHudEditor()", sandbox);
  assert.strictEqual(vm.runInContext("getOverlayConfigMode()", sandbox), false,
    "the toggle wrapper leaves config mode");
  vm.runInContext("toggleGameHudEditor()", sandbox);
  assert.strictEqual(vm.runInContext("getOverlayConfigMode()", sandbox), true,
    "the toggle wrapper re-enters config mode");
}

// (f) non-boolean arguments are cast: the entry point only ever stores a
// Boolean, and truthy/falsy inputs map accordingly.
{
  const { sandbox } = buildHarness(true);
  vm.runInContext("setOverlayConfigMode(1)", sandbox);
  assert.strictEqual(vm.runInContext("gameHudEditor", sandbox), true,
    "truthy input is cast to true");
  vm.runInContext("setOverlayConfigMode(0)", sandbox);
  assert.strictEqual(vm.runInContext("gameHudEditor", sandbox), false,
    "falsy input is cast to false");
  vm.runInContext("setOverlayConfigMode(undefined)", sandbox);
  assert.strictEqual(vm.runInContext("getOverlayConfigMode()", sandbox), false,
    "undefined stays play mode");
}

console.log("config-mode single-entry-point tests passed");
console.log("# done test_overlay_config_mode_api.js");
