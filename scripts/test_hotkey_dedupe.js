// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 ticket 1071 supervisor correction (FAIL on head 7eb338a):
// Star Citizen runs under XWayland, so one keypress can fire BOTH the X11
// globalShortcut grab and the portal Activated signal and toggle config mode
// twice (net no change). Fix: overlayHotkeyHandler dedupes triggers within a
// 300 ms window (shouldAcceptHotkeyTrigger), and the portal shortcut is
// re-bound whenever the accelerator changes (registerPortalGlobalShortcuts
// tracks the bound accelerator instead of a one-shot flag).

// Failing test first (SOP-02): the dedupe assertions fail until
// linux-hotkey.js exports shouldAcceptHotkeyTrigger and main.js routes the
// handler through it; the rebind assertions fail while
// registerPortalGlobalShortcuts returns early once registered.

// No real player data, no hostnames, no IPs, no secrets in this file.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const LinuxHotkey = require("../src/main/linux-hotkey");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");

// ─── pure dedupe decision ───

{
  assert.strictEqual(LinuxHotkey.HOTKEY_TRIGGER_DEDUPE_MS, 300,
    "the dedupe window is 300 ms");

  // First trigger ever (no previous trigger): accepted.
  const first = LinuxHotkey.shouldAcceptHotkeyTrigger({ now: 1000, prevAt: null });
  assert.ok(first.accept, "a first trigger is accepted");
  assert.strictEqual(first.reason, "accepted");

  // A trigger inside the window of the previous one: ignored (this is the
  // X11-grab + portal double-fire case).
  const dbl = LinuxHotkey.shouldAcceptHotkeyTrigger({ now: 1100, prevAt: 1000 });
  assert.ok(!dbl.accept, "a trigger 100 ms after the previous one is ignored");
  assert.strictEqual(dbl.reason, "dedupe-window");

  // Same timestamp (two handlers fired for one event): ignored.
  const same = LinuxHotkey.shouldAcceptHotkeyTrigger({ now: 1000, prevAt: 1000 });
  assert.ok(!same.accept, "a trigger at the same timestamp is ignored");

  // A trigger at exactly the window edge is accepted again.
  const edge = LinuxHotkey.shouldAcceptHotkeyTrigger({ now: 1300, prevAt: 1000 });
  assert.ok(edge.accept, "a trigger exactly 300 ms after the previous one is accepted");

  // Well after the window: accepted.
  const later = LinuxHotkey.shouldAcceptHotkeyTrigger({ now: 5000, prevAt: 1000 });
  assert.ok(later.accept, "a trigger far after the window is accepted");

  // Junk input never throws and never accepts a bad time.
  const junk = LinuxHotkey.shouldAcceptHotkeyTrigger({ now: NaN, prevAt: null });
  assert.ok(!junk.accept, "a non-finite now is refused");
  const noArgs = LinuxHotkey.shouldAcceptHotkeyTrigger(null);
  assert.ok(!noArgs.accept, "null options is refused");
}

// ─── main.js: overlayHotkeyHandler goes through the dedupe ───

{
  const start = mainJs.indexOf("function overlayHotkeyHandler");
  assert.ok(start !== -1, "overlayHotkeyHandler exists");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end);
  assert.ok(block.includes("LinuxHotkey.shouldAcceptHotkeyTrigger("),
    "the hotkey handler consults the dedupe decision");
  assert.ok(block.includes("return;"),
    "a deduped trigger returns without toggling");
  // The dedupe stamp must be recorded for every trigger source (portal,
  // globalShortcut and osHotkey all call this handler).
  assert.ok(block.includes("lastHotkeyTriggerAt"),
    "the handler records the time of the accepted trigger");
  // The toggle still goes through the shared path.
  assert.ok(block.includes("setOverlayConfigMode(!getOverlayConfigMode())"),
    "an accepted trigger still toggles config mode through the single entry point");
}

{
  // All three trigger sources still share overlayHotkeyHandler.
  assert.ok(mainJs.includes("overlayHotkeyHandler(\"globalShortcut\")"),
    "the X11 grab routes through the shared handler");
  assert.ok(mainJs.includes("overlayHotkeyHandler(\"portal\")"),
    "the portal Activated signal routes through the shared handler");
  assert.ok(mainJs.includes("overlayHotkeyHandler(\"osHotkey\")"),
    "the OS hotkey routes through the shared handler");
}

// ─── main.js: the portal shortcut is re-bound when the accelerator changes ───

{
  const start = mainJs.indexOf("async function registerPortalGlobalShortcuts");
  assert.ok(start !== -1, "registerPortalGlobalShortcuts exists");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end);
  assert.ok(!block.includes("if (portalShortcutsRegistered) return;"),
    "the old one-shot guard is gone");
  assert.ok(block.includes("portalShortcutsAccel"),
    "the bound accelerator is tracked");
  assert.ok(block.includes("=== accel) return;"),
    "an unchanged accelerator still skips the re-bind");
  assert.ok(block.includes("portalShortcutsAccel = accel;"),
    "the bound accelerator is recorded on success");
}

{
  // registerOverlayHotkeys must still feed the portal path from the current
  // settings accelerator (settings:set with hotkeyChanged calls
  // registerOverlayHotkeys, which must re-bind the new accelerator).
  const start = mainJs.indexOf("function registerOverlayHotkeys");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end);
  assert.ok(block.includes("registerPortalGlobalShortcuts(editorAccel)"),
    "the portal registration uses the current accelerator");
}

console.log("# done test_hotkey_dedupe.js");
