// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 ticket 1072 (BUG-138-05): on Linux the in-game HUD must hide when
// the game closes (or is minimized) and show again when it returns, even when
// X11 window tracking is unavailable. Fixes:
// - tool-independent game-presence scan (game-process.js, /proc cmdlines)
// - tool probe at startup (getAvailableTools) so hudAttachSupported reflects
// installed tools
// - xprop-without-xwininfo must never report "minimized" just because
// geometry is unavailable; the overlay stays visible over the fallback
// monitor.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const GameWindow = require("../src/main/game-window");
const GameProcess = require("../src/main/game-process");
const LGW = require("../src/main/linux-game-window");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");

// ── fake /proc tree ──

async function run() {

function makeFakeProc(entries) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proc-"));
  for (const [pid, cmdline] of Object.entries(entries)) {
    const pidDir = path.join(dir, pid);
    fs.mkdirSync(pidDir, { recursive: true });
    fs.writeFileSync(path.join(pidDir, "cmdline"), cmdline.replace(/\n/g, "\u0000"));
  }
  return dir;
}

function removeFakeProc(dir) {
  for (const name of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
  fs.rmdirSync(dir);
}

// ── isGameRunning: /proc scan ──

{
  const withGame = makeFakeProc({
    "1": "systemd --user",
    "4242": "/opt/wine/bin/wine StarCitizen.exe -si",
    "999": "node scripts/run-unit-tests.js",
  });
  const withoutGame = makeFakeProc({
    "1": "systemd --user",
    "999": "node scripts/run-unit-tests.js",
  });
  try {
    assert.strictEqual(GameProcess.isGameRunning(withGame), true,
      "StarCitizen process found in fake /proc");
    assert.strictEqual(GameProcess.isGameRunning(withoutGame), false,
      "no StarCitizen process in fake /proc");
    assert.strictEqual(GameProcess.isGameRunning(path.join(withGame, "nope")), false,
      "unreadable proc dir reports not running, never throws");
  } finally {
    removeFakeProc(withGame);
    removeFakeProc(withoutGame);
  }
}

// ── isGameRunning: the scanner's own process tree never counts as the game ──

{
  const fake = makeFakeProc({
    "1": "systemd --user",
    "4242": "/opt/wine/bin/wine StarCitizen.exe -si",
  });
  try {
    assert.strictEqual(GameProcess.isGameRunning(fake), true,
      "a StarCitizen process outside the scanner's tree is found");
    // ticket 1423 / issue 29: an install path or argument that names the
    // game must not self-match; the scanner's own tree is excluded.
    GameProcess.setSelfPidsForTests(new Set(["4242"]));
    assert.strictEqual(GameProcess.isGameRunning(fake), false,
      "a StarCitizen-named pid inside the scanner's own tree is not the game");
    GameProcess.setSelfPidsForTests(null);
    assert.strictEqual(GameProcess.isGameRunning(fake), true,
      "clearing the exclusion restores the finding");
  } finally {
    GameProcess.setSelfPidsForTests(null);
    removeFakeProc(fake);
  }
}

// ── createGamePresence: hide/show flips within the poll interval ──

async function presenceFlips() {
  const dir = makeFakeProc({ "1": "systemd", "4242": "wine StarCitizen.exe" });
  let procDir = dir;
  const flips = [];
  let now = 0;
  const presence = GameProcess.createGamePresence({
    intervalMs: 1000,
    procDir: () => procDir,
    now: () => now,
    onChange: (running) => flips.push({ running, at: now }),
  });
  try {
    presence.start();
    // First state is reported immediately: game present.
    assert.strictEqual(presence.isRunning(), true);
    assert.deepStrictEqual(flips, [{ running: true, at: 0 }]);

    // Game closes: process disappears.
    procDir = makeFakeProc({ "1": "systemd" });
    now = 1000;
    presence.poll();
    assert.strictEqual(presence.isRunning(), false,
      "game process gone flips the presence state");
    assert.deepStrictEqual(flips[flips.length - 1], { running: false, at: 1000 });

    // Game relaunches: process returns.
    procDir = dir;
    now = 2000;
    presence.poll();
    assert.strictEqual(presence.isRunning(), true);
    assert.deepStrictEqual(flips[flips.length - 1], { running: true, at: 2000 });

    // No flip when the state does not change.
    presence.poll();
    assert.strictEqual(flips.length, 3);
  } finally {
    presence.stop();
    removeFakeProc(dir);
    if (procDir !== dir) removeFakeProc(procDir);
  }
}

// ── createGamePresence: absent from the start reports false at once ──

async function absentFromStart() {
  let procDir = makeFakeProc({
    "1": "systemd",
    "999": "node scripts/run-unit-tests.js",
  });
  const withGame = makeFakeProc({
    "1": "systemd",
    "4242": "wine StarCitizen.exe",
  });
  const gone = makeFakeProc({ "1": "systemd" });
  const flips = [];
  let now = 0;
  const presence = GameProcess.createGamePresence({
    intervalMs: 1000,
    procDir: () => procDir,
    now: () => now,
    onChange: (running) => flips.push({ running, at: now }),
  });
  try {
    presence.start();
    // ticket 1423 / issue 29: the first state is reported immediately even
    // when it is the initial false; main.js hides the overlay only on an
    // explicit "not running" report, so a game that never ran must be
    // reported as gone at once instead of staying unreported (null).
    assert.strictEqual(presence.isRunning(), false,
      "absent game reads as not running after start");
    assert.deepStrictEqual(flips, [{ running: false, at: 0 }],
      "an absent game is reported immediately as not running");

    // Game appears: reported as a flip.
    procDir = withGame;
    now = 1000;
    presence.poll();
    assert.strictEqual(presence.isRunning(), true);
    assert.deepStrictEqual(flips[flips.length - 1], { running: true, at: 1000 });

    // Game closes again: reported as a flip.
    procDir = gone;
    now = 2000;
    presence.poll();
    assert.strictEqual(presence.isRunning(), false);
    assert.deepStrictEqual(flips[flips.length - 1], { running: false, at: 2000 });
  } finally {
    presence.stop();
    for (const d of new Set([procDir, withGame, gone])) removeFakeProc(d);
  }
}

// ── xprop-only tool set: window found, geometry missing -> stays visible ──

async function xpropOnlyFindsVisibleWindow() {
  LGW.resetToolCache();
  // Simulate the tool cache as if only xprop were installed (no xwininfo).
  const runner = async function runner(cmd, args) {
    const key = `${cmd} ${args.join(" ")}`;
    if (key === "xprop -root _NET_CLIENT_LIST") {
      return "_NET_CLIENT_LIST: window id list = 0x3a00007";
    }
    if (key === 'xprop -id 0x3a00007 -notype _NET_WM_NAME') {
      return '_NET_WM_NAME(UTF8_STRING) = "Star Citizen"';
    }
    if (key === 'xprop -id 0x3a00007 -notype WM_CLASS') {
      return 'WM_CLASS(STRING) = "sc", "StarCitizen"';
    }
    if (key === "xprop -id 0x3a00007 _NET_WM_STATE WM_STATE") {
      return "_NET_WM_STATE(ATOM) = _NET_WM_STATE_MAXIMIZED_HORZ";
    }
    if (key === "xprop -id 0x3a00007 WM_STATE") {
      return "WM_STATE(WM_STATE):\n\twindow state: Normal\n\ticon window: 0x0";
    }
    return null; // xwininfo absent: no geometry, no extents
  };
  LGW.setRunToolForTests(runner);
  try {
    const found = await LGW.findStarCitizenWindow(runner);
    assert.ok(found, "xprop-only detection finds the game window");
    assert.strictEqual(found.minimized, false,
      "missing geometry must never read as minimized");
    assert.strictEqual(found.geometryKnown, false);
    assert.notStrictEqual(found.visible, false,
      "a found window with unknown geometry is visible, not hidden");

    // normalizeFound: attached is false (no bounds) but geometryUnknown marks
    // the game present so the overlay paints over the fallback monitor.
    const state = GameWindow.normalizeFound(found);
    assert.strictEqual(state.geometryUnknown, true);
    assert.strictEqual(state.minimized, false);

    // The waiting flags treat this as a present game (never waiting).
    const flags = GameWindow.gameWaitingFlags(state, true);
    assert.deepStrictEqual(flags, { waiting: false, fallback: true });

    // A genuinely minimized window still hides (WM_STATE iconic).
    const runnerMin = async function runnerMin(cmd, args) {
      const key = `${cmd} ${args.join(" ")}`;
      if (key === "xprop -root _NET_CLIENT_LIST") {
        return "_NET_CLIENT_LIST: window id list = 0x3a00007";
      }
      if (key === 'xprop -id 0x3a00007 -notype _NET_WM_NAME') {
        return '_NET_WM_NAME(UTF8_STRING) = "Star Citizen"';
      }
      if (key === 'xprop -id 0x3a00007 -notype WM_CLASS') {
        return 'WM_CLASS(STRING) = "sc", "StarCitizen"';
      }
      if (key === "xprop -id 0x3a00007 _NET_WM_STATE WM_STATE") {
        return "WM_STATE(WM_STATE):\n\twindow state: IconicState\n\ticon window: 0x1";
      }
      if (key === "xprop -id 0x3a00007 WM_STATE") {
        return "WM_STATE(WM_STATE):\n\twindow state: IconicState\n\ticon window: 0x1";
      }
      return null;
    };
    LGW.setRunToolForTests(runnerMin);
    const minimized = await LGW.findStarCitizenWindow(runnerMin);
    assert.ok(minimized);
    assert.strictEqual(minimized.minimized, true);
    const minState = GameWindow.normalizeFound(minimized);
    assert.strictEqual(minState.attached, false);
    assert.strictEqual(minState.minimized, true);
    const minFlags = GameWindow.gameWaitingFlags(minState, true);
    assert.deepStrictEqual(minFlags, { waiting: true, fallback: false });
  } finally {
    LGW.setRunToolForTests(null);
    LGW.resetToolCache();
  }
}

// ── main.js wiring: presence scan + probe + hide/show sync ──

{
  // The game-presence helper exists and is wired into main.js.
  assert.ok(mainJs.includes("createGamePresence"), "main wires the game-presence helper");
  assert.ok(mainJs.includes("linuxGameAbsent"), "main tracks the last game-presence state");
  assert.ok(mainJs.includes("getAvailableTools"), "main probes the X11 tool set at startup");

  // syncGameHudHost hides when the game is gone and stays visible when the
  // geometry is unknown.
  const start = mainJs.indexOf("function syncGameHudHost");
  assert.notStrictEqual(start, -1);
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("geometryUnknown"), "sync accounts for geometry-unknown windows");
  assert.ok(block.includes("linuxGameAbsent"), "sync hides while the game process is gone");
  assert.ok(/gameHudWindow\.hide\(\)/.test(block), "overlay hides when the game is gone");
}

// ── hudAttachSupported: tool cache decides, process scan is the floor ──

{
  // With no tools probed (cache empty), tracking is unavailable...
  LGW.resetToolCache();
  assert.strictEqual(LGW.isLinuxTrackingAvailable(), false,
    "no tools probed means tracking unavailable");
  // ...but the process scan keeps the HUD following the game (main.js waits
  // on linuxGameAbsent), so attachSupported is never the only signal.
  assert.strictEqual(GameWindow.gameWaitingFlags(
    GameWindow.normalizeFound(null), false).fallback, true,
    "fallback state is never waiting");
}

await presenceFlips();
await absentFromStart();
await xpropOnlyFindsVisibleWindow();

}

run().then(() => {
  console.log("linux hud follow-game tests passed");
  console.log("# done test_linux_hud_follow_game.js");
  process.exit(0);
}).catch((err) => {
  console.error("FAIL:", err.message);
  process.exit(1);
});
