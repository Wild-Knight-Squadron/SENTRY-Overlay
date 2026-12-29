// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const {
  isStarCitizenWindow,
  normalizeFound,
  hudSyncPayload,
  rectsEqual,
  roundRect,
  scaleRectToDip,
  createWindowTracker,
} = require("../src/main/game-window");
const { parseTrackerLine, createWin32Finder } = require("../src/main/win32-game");

// ─── isStarCitizenWindow: process, window class, title ───

assert.strictEqual(isStarCitizenWindow({ processName: "StarCitizen.exe" }), true);
assert.strictEqual(isStarCitizenWindow({ processName: "starcitizen.exe" }), true);
assert.strictEqual(isStarCitizenWindow({ processName: "StarCitizen" }), true);
assert.strictEqual(isStarCitizenWindow({ exe: "C:\\RSI\\StarCitizen.exe" }), true);
// Window class match: the real game class matches even without a process or title
assert.strictEqual(isStarCitizenWindow({ windowClass: "SDL_app" }), true);
assert.strictEqual(isStarCitizenWindow({ windowClass: "sdl_app" }), true);
assert.strictEqual(isStarCitizenWindow({ windowClass: "SDL_app", title: "Star Citizen - 189900" }), true);
// Title alone is NOT a match: browsers, wikis and launchers carry the title too
assert.strictEqual(isStarCitizenWindow({ title: "Star Citizen" }), false);
assert.strictEqual(isStarCitizenWindow({ name: "Star Citizen" }), false);
assert.strictEqual(isStarCitizenWindow({ title: "Star Citizen - 189900" }), false);
assert.strictEqual(isStarCitizenWindow({ processName: "chrome.exe", title: "Star Citizen Wiki" }), false, "browser with a wiki title must not match");
assert.strictEqual(isStarCitizenWindow({ processName: "msedge.exe", title: "Star Citizen" }), false, "edge with a game title must not match");
assert.strictEqual(isStarCitizenWindow({ processName: "firefox.exe", title: "Star Citizen - Wiki" }), false, "firefox with a wiki title must not match");
assert.strictEqual(isStarCitizenWindow({ processName: "launcher.exe", title: "RSI Launcher" }), false);
// A non-game class never matches on class alone
assert.strictEqual(isStarCitizenWindow({ windowClass: "Chrome_WidgetWin_1" }), false);
// SENTRY and RSI launcher titles are explicitly rejected
assert.strictEqual(isStarCitizenWindow({ title: "SENTRY Overlay" }), false);
assert.strictEqual(isStarCitizenWindow({ title: "RSI Launcher" }), false);
assert.strictEqual(isStarCitizenWindow({ title: "rsi launcher - home" }), false);
// Unrelated process/title must not match
assert.strictEqual(isStarCitizenWindow({ title: "Starfield" }), false);
assert.strictEqual(isStarCitizenWindow({ processName: "test.exe", title: "Starfield" }), false);
assert.strictEqual(isStarCitizenWindow({ processName: "chrome.exe", title: "Docs" }), false);
assert.strictEqual(isStarCitizenWindow(null), false);

// ─── Client-area propagation through normalizeFound ───

{
  const withCa = {
    hwnd: "1234",
    x: 100, y: 50, width: 1920, height: 1080,
    visible: true,
    clientArea: { x: 100, y: 50, width: 1920, height: 1080 },
  };
  const result = normalizeFound(withCa);
  assert.strictEqual(result.attached, true);
  assert.deepStrictEqual(result.bounds, { x: 100, y: 50, width: 1920, height: 1080 });
  assert.deepStrictEqual(result.clientArea, { x: 100, y: 50, width: 1920, height: 1080 });
}

// Client area rounded from sub-pixel values
{
  const withCa = {
    hwnd: "5678",
    x: 0, y: 0, width: 1920, height: 1080,
    visible: true,
    clientArea: { x: 0.4, y: 0.6, width: 1919.7, height: 1079.3 },
  };
  const result = normalizeFound(withCa);
  assert.deepStrictEqual(result.clientArea, { x: 0, y: 1, width: 1920, height: 1079 });
}

// Invalid client area must be silently dropped
{
  const withCa = {
    hwnd: "9999",
    x: 0, y: 0, width: 100, height: 100,
    visible: true,
    clientArea: { x: 0, y: 0, width: 0, height: 100 }, // width=0
  };
  const result = normalizeFound(withCa);
  assert.strictEqual(result.attached, true);
  assert.strictEqual("clientArea" in result, false);
}

// Minimized window must NOT carry client area
{
  const result = normalizeFound({
    hwnd: "1", x: 0, y: 0, width: 100, height: 100, visible: true, minimized: true,
    clientArea: { x: 0, y: 0, width: 100, height: 100 },
  });
  assert.strictEqual(result.attached, false);
  assert.strictEqual("clientArea" in result, false);
  assert.strictEqual(result.minimized, true);
}

// ─── Missing window state ───

{
  const result = normalizeFound(null);
  assert.strictEqual(result.attached, false);
  assert.strictEqual(result.bounds, null);
  assert.strictEqual(result.hwnd, "");
  assert.strictEqual(result.minimized, false);
}

// Visible but no client area: still attaches using window bounds
{
  const result = normalizeFound({
    hwnd: "42", x: 0, y: 0, width: 1920, height: 1080, visible: true,
  });
  assert.strictEqual(result.attached, true);
  assert.deepStrictEqual(result.bounds, { x: 0, y: 0, width: 1920, height: 1080 });
  assert.strictEqual(result.clientArea, undefined);
}

// ─── hudSyncPayload: attached, moved, minimized, missing ───

{
  // Initial attach
  const found = { hwnd: "1", x: 0, y: 0, width: 1920, height: 1080, visible: true };
  let prev = null;
  let payload = hudSyncPayload(found, prev);
  assert.strictEqual(payload.attached, true);
  assert.strictEqual(payload.changed, true);
  prev = payload.bounds;

  // Move detected
  payload = hudSyncPayload({ ...found, x: 10 }, prev);
  assert.strictEqual(payload.attached, true);
  assert.strictEqual(payload.changed, true);

  // No change
  payload = hudSyncPayload(found, prev);
  assert.strictEqual(payload.attached, true);
  assert.strictEqual(payload.changed, false);

  // Resize detected
  payload = hudSyncPayload({ ...found, width: 1280 }, prev);
  assert.strictEqual(payload.changed, true);
  prev = payload.bounds;

  // Minimized: attached=false, bounds=null, minimized=true
  payload = hudSyncPayload({ ...found, minimized: true }, prev);
  assert.strictEqual(payload.attached, false);
  assert.strictEqual(payload.bounds, null);
  assert.strictEqual(payload.minimized, true);
  assert.strictEqual(payload.changed, true);

  // Game window missing entirely: attached=false
  payload = hudSyncPayload(null, prev);
  assert.strictEqual(payload.attached, false);
  assert.strictEqual(payload.bounds, null);
  assert.strictEqual(payload.changed, true);
  assert.strictEqual(payload.minimized, false);
}

// ─── win32-game: clientArea in parseTrackerLine ───

{
  // Line with client area
  const line = '{"ok":true,"hwnd":42,"x":0,"y":0,"width":1920,"height":1080,"visible":true,"minimized":false,"foreground":true,"processName":"StarCitizen.exe","windowClass":"UWPWindow","clientArea":{"x":0,"y":0,"width":1920,"height":1080}}';
  const parsed = parseTrackerLine(line);
  assert.ok(parsed, "line with clientArea should parse");
  assert.strictEqual(parsed.windowClass, "UWPWindow");
  assert.deepStrictEqual(parsed.clientArea, { x: 0, y: 0, width: 1920, height: 1080 });
}

{
  // Line without client area (e.g. minimized or no client rect)
  const line = '{"ok":true,"hwnd":42,"x":0,"y":0,"width":1920,"height":1080,"visible":true,"minimized":true,"foreground":false,"processName":"StarCitizen.exe","windowClass":"UWPWindow"}';
  const parsed = parseTrackerLine(line);
  assert.ok(parsed);
  assert.strictEqual("clientArea" in parsed, false, "minimized window should not carry clientArea");
  assert.strictEqual(parsed.windowClass, "UWPWindow");
}

{
  // ClientArea with zero width should be dropped
  const line = '{"ok":true,"hwnd":42,"x":0,"y":0,"width":1920,"height":1080,"visible":true,"processName":"StarCitizen.exe","clientArea":{"x":0,"y":0,"width":0,"height":0}}';
  const parsed = parseTrackerLine(line);
  assert.ok(parsed);
  assert.strictEqual("clientArea" in parsed, false);
}

{
  // Non-Star-Citizen process must still reject via isStarCitizenWindow
  const line = '{"ok":true,"hwnd":99,"x":0,"y":0,"width":100,"height":100,"visible":true,"processName":"chrome.exe","title":"Chrome"}';
  assert.strictEqual(parseTrackerLine(line), null);
}

// ─── DPI scaling: client area to DIP ───

{
  // 200% DPI
  const dip = scaleRectToDip({ x: 0, y: 0, width: 3840, height: 2160 }, 2);
  assert.deepStrictEqual(dip, { x: 0, y: 0, width: 1920, height: 1080 });
}

{
  // 150% DPI (common on laptops)
  const dip = scaleRectToDip({ x: 0, y: 0, width: 3840, height: 2160 }, 1.5);
  assert.deepStrictEqual(dip, { x: 0, y: 0, width: 2560, height: 1440 });
}

{
  // 100% DPI (no scaling)
  const dip = scaleRectToDip({ x: 0, y: 0, width: 1920, height: 1080 }, 1);
  assert.deepStrictEqual(dip, { x: 0, y: 0, width: 1920, height: 1080 });
}

{
  // Non-win32 platform must not spawn finder
  let spawned = false;
  const finder = createWin32Finder({
    platform: "linux",
    spawn: () => {
      spawned = true;
      return {
        stdout: { setEncoding() {}, on() {} },
        stderr: { resume() {} },
        on() {}, kill() {},
      };
    },
  });
  finder.start();
  assert.strictEqual(spawned, false);
  finder.stop();
}

// ─── createWindowTracker carries clientArea through tick → sync → onChange ───

{
  let lastPayload = null;
  let lastChanged = false;
  const tracker = createWindowTracker({
    intervalMs: 99999,
    findWindow: async () => null,
    onChange: (payload) => { lastPayload = payload; lastChanged = true; },
  });

  // Simulate a found window with client area
  tracker.setMock({
    hwnd: "555",
    x: 200, y: 100, width: 1920, height: 1080,
    visible: true,
    clientArea: { x: 200, y: 100, width: 1920, height: 1080 },
  });

  const last = tracker.getLast();
  assert.strictEqual(last.attached, true);
  assert.deepStrictEqual(last.clientArea, { x: 200, y: 100, width: 1920, height: 1080 });

  // Simulate minimized
  tracker.setMock({
    hwnd: "555",
    x: 200, y: 100, width: 1920, height: 1080,
    visible: true,
    minimized: true,
  });
  assert.strictEqual(tracker.getLast().minimized, true);
  assert.strictEqual(tracker.getLast().attached, false);

  // Simulate window missing (minimized key absent, visible=false)
  tracker.setMock({
    x: 0, y: 0, width: 0, height: 0,
    visible: false,
    minimized: true,
    hwnd: "555",
  });
  assert.strictEqual(tracker.getLast().attached, false);
  assert.strictEqual(tracker.getLast().minimized, true);

  tracker.stop();
}

console.log("overlay game-window tracking tests passed");
console.log("# done test_overlay_game_window_tracking.js");
