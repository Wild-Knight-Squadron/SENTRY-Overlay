// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
const assert = require("assert");
const { isStarCitizenWindow, normalizeFound } = require("../src/main/game-window");
const LGW = require("../src/main/linux-game-window");

function makeRunner(map) {
  return async function runner(cmd, args) {
    const key = `${cmd} ${args.join(" ")}`;
    const value = map[key];
    if (typeof value === "function") return value(args);
    if (value === undefined) return null;
    return value;
  };
}

async function run() {

// parseXwinInfoOutput: happy path
{
  const output = [
    "xwininfo: Window id: 0x4a00002 \"Star Citizen\"",
    "",
    "  Absolute upper-left X:  100",
    "  Absolute upper-left Y:  50",
    "  Width: 1920",
    "  Height: 1080",
  ].join("\n");
  const result = LGW.parseXwinInfoOutput(output);
  assert.deepStrictEqual(result, { x: 100, y: 50, width: 1920, height: 1080 });
}

// parseXwinInfoOutput: invalid
{
  assert.strictEqual(LGW.parseXwinInfoOutput("  Width: 1920\n"), null);
  assert.strictEqual(LGW.parseXwinInfoOutput(""), null);
}

// parseExtentsOutput + computeClientArea: frame extents shrink the client area
{
  const extents = LGW.parseExtentsOutput([
    "xwininfo: Window id: 0x4a00002 \"Star Citizen\"",
    "  Border width: 0",
    "  Left border width: 8",
    "  Right border width: 8",
    "  Top border width: 0",
    "  Bottom border width: 0",
    "  Title height: 22",
  ].join("\n"));
  assert.deepStrictEqual(extents, {
    leftBorder: 8, rightBorder: 8, topBorder: 0, bottomBorder: 0, titleHeight: 22,
  });
  const client = LGW.computeClientArea({ x: 100, y: 50, width: 1920, height: 1080 }, extents);
  assert.deepStrictEqual(client, { x: 108, y: 72, width: 1904, height: 1058 });
  // Borderless window: client area equals the outer window.
  const none = LGW.parseExtentsOutput("xwininfo: Window id: 0x1 \"Star Citizen\"\n");
  assert.strictEqual(none, null);
  const borderless = LGW.computeClientArea({ x: 0, y: 0, width: 1920, height: 1080 }, {
    leftBorder: 0, rightBorder: 0, topBorder: 0, bottomBorder: 0, titleHeight: 0,
  });
  assert.deepStrictEqual(borderless, { x: 0, y: 0, width: 1920, height: 1080 });
  // Degenerate extents must not produce a client area.
  assert.strictEqual(LGW.computeClientArea({ x: 0, y: 0, width: 10, height: 10 }, {
    leftBorder: 20, rightBorder: 0, topBorder: 0, bottomBorder: 0, titleHeight: 0,
  }), null);
}

// parseXpropValue
{
  assert.strictEqual(LGW.parseXpropValue('_NET_WM_NAME(UTF8_STRING) = "Star Citizen"'), "Star Citizen");
  assert.strictEqual(LGW.parseXpropValue(""), "");
  assert.strictEqual(LGW.parseXpropValue("garbage no equals"), "");
}

// detectProcessFromWmClass
{
  assert.strictEqual(LGW.detectProcessFromWmClass('"StarCitizen", "StarCitizen"', ""), "StarCitizen.exe");
  assert.strictEqual(LGW.detectProcessFromWmClass('"wine", "wine"', ""), "");
}

// wmctrlStateToFlags: minimized/fullscreen are reported, never hard-coded false
{
  assert.deepStrictEqual(LGW.wmctrlStateToFlags("h"), { minimized: true, maximized: false, fullscreen: false, sticky: false });
  assert.deepStrictEqual(LGW.wmctrlStateToFlags("m"), { minimized: false, maximized: true, fullscreen: false, sticky: false });
  assert.deepStrictEqual(LGW.wmctrlStateToFlags("sl"), { minimized: false, maximized: false, fullscreen: false, sticky: true });
  assert.deepStrictEqual(LGW.wmctrlStateToFlags("-"), { minimized: false, maximized: false, fullscreen: false, sticky: false });
  assert.deepStrictEqual(LGW.wmctrlStateToFlags(""), { minimized: false, maximized: false, fullscreen: false, sticky: false });
}

// xpropStateToFlags
{
  assert.strictEqual(LGW.xpropStateToFlags('_NET_WM_STATE(ATOM) = "_NET_WM_STATE_FULLSCREEN"').fullscreen, true);
  assert.strictEqual(LGW.xpropStateToFlags('_NET_WM_STATE(ATOM) = "_NET_WM_STATE_MAXIMIZED_HORZ", "_NET_WM_STATE_MAXIMIZED_VERT"').maximized, true);
  assert.strictEqual(LGW.xpropStateToFlags("WM_STATE(WM_STATE): withdrawn state").minimized, true);
  assert.strictEqual(LGW.xpropStateToFlags("WM_STATE(WM_STATE):\n\twindow state: Withdrawn\n\ticon window: 0x0").minimized, true);
  assert.strictEqual(LGW.xpropStateToFlags("WM_STATE(WM_STATE):\n\twindow state: IconicState\n\ticon window: 0x4a0001").minimized, true);
  assert.strictEqual(LGW.xpropStateToFlags("WM_STATE(WM_STATE):\n\twindow state: Normal\n\ticon window: 0x0").minimized, false);
  assert.strictEqual(LGW.xpropStateToFlags("_NET_WM_STATE(ATOM) = _NET_WM_STATE_HIDDEN").minimized, false);
}

// parseWmctrlLines: geometry and hidden windows
{
  const rows = LGW.parseWmctrlLines("0x03400007  0 100 50 1920 1080 sdl_app \"Star Citizen\"\n0x01234567  1 - - - - - - \"Terminal\"");
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].winId, "0x03400007");
  assert.strictEqual(rows[0].x, 100);
  assert.strictEqual(rows[0].width, 1920);
  assert.strictEqual(rows[0].wmClass, "sdl_app");
  assert.strictEqual(rows[0].title, "Star Citizen");
  assert.strictEqual(rows[1].width, 0, "hidden window has no geometry");
  assert.strictEqual(rows[1].state, "-", "dashed-geometry row without a class token keeps the hidden-dash state");
  // A short lowercase token that is not a WM_CLASS is read as the state
  // column; underscored class names like sdl_app stay WM_CLASS.
  assert.strictEqual(LGW.parseWmctrlLines("0x03400007  0 - - - - - sdl_app \"Star Citizen\"")[0].state, "-");
  assert.strictEqual(LGW.parseWmctrlLines("0x03400007  0 - - - - - h \"Star Citizen\"")[0].state, "h");
  assert.strictEqual(LGW.parseWmctrlLines("0x03400007  0 - - - - - hm sdl_app \"Star Citizen\"")[0].state, "hm");
}

// createLinuxWindowFinder
{
  const finder = LGW.createLinuxWindowFinder({ intervalMs: 99999 });
  assert.strictEqual(finder.getLast(), null);
  const found = finder.setMock({ x: 100, y: 50, width: 1920, height: 1080, hwnd: "mock" });
  assert.strictEqual(found.processName, "StarCitizen.exe");
  assert.strictEqual(found.x, 100);
  finder.stop();
}

// findStarCitizenWindow with injected runner: wmctrl path, class match, client area
{
  LGW.setRunToolForTests(makeRunner({
    "wmctrl -l -G -x": "0x03400007  0 100 50 1920 1080 sdl_app \"Star Citizen\"\n0x01234567  0 0 0 800 600 - - \"Firefox\"",
    "xwininfo -id 0x03400007": [
      "xwininfo: Window id: 0x03400007 \"Star Citizen\"",
      "  Absolute upper-left X:  100",
      "  Absolute upper-left Y:  50",
      "  Width: 1920",
      "  Height: 1080",
      "  Left border width: 8",
      "  Right border width: 8",
      "  Title height: 22",
    ].join("\n"),
  }));
  const result = await LGW.findStarCitizenWindow();
  assert.ok(result, "wmctrl path must find the game window");
  assert.strictEqual(result.title, "Star Citizen");
  assert.strictEqual(result.minimized, false);
  assert.deepStrictEqual(result.clientArea, { x: 108, y: 72, width: 1904, height: 1058 });
  LGW.setRunToolForTests(null);
}

// findStarCitizenWindow: minimized window is reported minimized, not visible
{
  LGW.setRunToolForTests(makeRunner({
    "wmctrl -l -G -x": "0x03400007  0 - - - - - h sdl_app \"Star Citizen\"",
  }));
  const result = await LGW.findStarCitizenWindow();
  assert.ok(result, "minimized game window must still be found");
  assert.strictEqual(result.minimized, true);
  assert.strictEqual(result.visible, false);
  LGW.setRunToolForTests(null);
}

// findStarCitizenWindow: a dashed-geometry row without an h state token is a
// minimized/withdrawn window and must be reported minimized (not hard-coded
// minimized: false).
{
  LGW.setRunToolForTests(makeRunner({
    "wmctrl -l -G -x": "0x03400007  0 - - - - - sdl_app \"Star Citizen\"",
  }));
  const result = await LGW.findStarCitizenWindow();
  assert.ok(result, "dashed-geometry game window must still be found");
  assert.strictEqual(result.minimized, true, "dashed-geometry row is minimized");
  assert.strictEqual(result.visible, false);
  LGW.setRunToolForTests(null);
}

// xdotool fallback path: minimized state comes from xprop WM_STATE, because
// "xdotool getwindowstate" is not a real xdotool command.
{
  const calls = [];
  LGW.setRunToolForTests(async function runner(cmd, args) {
    const key = `${cmd} ${args.join(" ")}`;
    calls.push(key);
    if (cmd === "wmctrl") return null;
    if (key === "xdotool search --name Star Citizen") return "0x03400007\n";
    if (key === "xdotool getwindowgeometry --shell 0x03400007") {
      return "X=100\nY=50\nWIDTH=1920\nHEIGHT=1080\n";
    }
    if (key === "xprop -id 0x03400007 WM_STATE") return "WM_STATE(WM_STATE):\n\twindow state: Withdrawn\n";
    return null;
  });
  const result = await LGW.findStarCitizenWindow();
  assert.ok(result, "xdotool path must find the game window");
  assert.strictEqual(result.minimized, true, "withdrawn WM_STATE means minimized");
  assert.strictEqual(result.visible, false);
  assert.ok(!calls.some((c) => c.startsWith("xdotool getwindowstate")),
    "must not call the nonexistent xdotool getwindowstate");
  LGW.setRunToolForTests(null);
}

// xdotool fallback path: a normal (not withdrawn) WM_STATE stays visible.
{
  LGW.setRunToolForTests(makeRunner({
    "xdotool search --name Star Citizen": "0x03400007\n",
    "xdotool getwindowgeometry --shell 0x03400007": "X=100\nY=50\nWIDTH=1920\nHEIGHT=1080\n",
    "xprop -id 0x03400007 WM_STATE": "WM_STATE(WM_STATE):\n\twindow state: Normal\n\ticon window: 0x0\n",
  }));
  const result = await LGW.findStarCitizenWindow();
  assert.ok(result, "xdotool path must find the game window");
  assert.strictEqual(result.minimized, false);
  assert.strictEqual(result.visible, true);
  LGW.setRunToolForTests(null);
}

// findStarCitizenWindow: xprop path with fullscreen state
{
  LGW.setRunToolForTests(makeRunner({
    "xprop -root _NET_CLIENT_LIST": "_NET_CLIENT_LIST: window 0x1, 0x03400007",
    "xprop -id 0x03400007 -notype _NET_WM_NAME": '_NET_WM_NAME(UTF8_STRING) = "Star Citizen"',
    "xprop -id 0x03400007 -notype WM_CLASS": 'WM_CLASS(STRING) = "StarCitizen", "StarCitizen"',
    "xprop -id 0x03400007 _NET_WM_STATE WM_STATE": '_NET_WM_STATE(ATOM) = "_NET_WM_STATE_FULLSCREEN"',
    "xwininfo -id 0x03400007": [
      "xwininfo: Window id: 0x03400007 \"Star Citizen\"",
      "  Absolute upper-left X:  0",
      "  Absolute upper-left Y:  0",
      "  Width: 1920",
      "  Height: 1080",
    ].join("\n"),
  }));
  const result = await LGW.findStarCitizenWindow();
  assert.ok(result, "xprop path must find the game window");
  assert.strictEqual(result.fullscreen, true);
  assert.strictEqual(result.minimized, false);
  assert.strictEqual(result.processName, "StarCitizen.exe");
  LGW.setRunToolForTests(null);
}

// findStarCitizenWindow with nothing available returns null
{
  LGW.setRunToolForTests(makeRunner({}));
  const result = await LGW.findStarCitizenWindow();
  assert.strictEqual(result, null);
  LGW.setRunToolForTests(null);
}

// Fallback-to-monitor path: primary monitor when no display data is injected
{
  LGW.setScreenForTests(null);
  assert.strictEqual(LGW.getPrimaryMonitor(), null);
  assert.strictEqual(LGW.getFallbackMonitorBounds(), null);

  const screen = {
    getPrimaryDisplay: () => ({
      bounds: { x: 0, y: 0, width: 3840, height: 2160 },
      workArea: { x: 0, y: 27, width: 3840, height: 2133 },
    }),
    getAllDisplays: () => [
      { id: 1, bounds: { x: 0, y: 0, width: 3840, height: 2160 }, workArea: { x: 0, y: 27, width: 3840, height: 2133 } },
      { id: 2, bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, workArea: { x: -1920, y: 0, width: 1920, height: 1040 } },
    ],
  };
  LGW.setScreenForTests(screen);
  assert.deepStrictEqual(LGW.getPrimaryMonitor(), { x: 0, y: 27, width: 3840, height: 2133 });
  assert.deepStrictEqual(LGW.getFallbackMonitorBounds(), { x: 0, y: 27, width: 3840, height: 2133 });

  // User-chosen monitor wins over the primary default.
  LGW.setSettingsForFallback({ fallbackMonitorId: 2 });
  assert.deepStrictEqual(LGW.getFallbackMonitorBounds(), { x: -1920, y: 0, width: 1920, height: 1040 });
  // A chosen monitor that disappeared falls back to the primary.
  LGW.setSettingsForFallback({ fallbackMonitorId: 99 });
  assert.deepStrictEqual(LGW.getFallbackMonitorBounds(), { x: 0, y: 27, width: 3840, height: 2133 });
  LGW.setSettingsForFallback(null);

  // A screen whose primary display has an empty work area still resolves to a
  // real monitor via getAllDisplays (the fallback must never be null).
  LGW.setScreenForTests({
    getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 0, height: 0 }, workArea: { x: 0, y: 0, width: 0, height: 0 } }),
    getAllDisplays: () => [
      { id: 7, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, workArea: { x: 0, y: 0, width: 2560, height: 1400 } },
    ],
  });
  assert.deepStrictEqual(LGW.getPrimaryMonitor(), { x: 0, y: 0, width: 2560, height: 1400 });
  assert.deepStrictEqual(LGW.getFallbackMonitorBounds(), { x: 0, y: 0, width: 2560, height: 1400 });

  // getLinuxHudFallbackBounds is the main-process entry point: never null when
  // a screen is injected.
  assert.deepStrictEqual(LGW.getLinuxHudFallbackBounds(), { x: 0, y: 0, width: 2560, height: 1400 });
  LGW.setScreenForTests(null);
}

// Detection-unavailable flag on a headless test host: no DISPLAY means no
// tracking, and the hint must say tracking is unavailable (UI explains it).
{
  const savedDisplay = process.env.DISPLAY;
  delete process.env.DISPLAY;
  LGW.resetToolCache();
  assert.strictEqual(LGW.hasXDisplay(), false);
  assert.strictEqual(LGW.isLinuxTrackingAvailable(), false);
  assert.strictEqual(LGW.detectionUnavailable(), true, "no DISPLAY means detection is unavailable");
  const { hudAttachSupported, hudAttachHint } = require("../src/main/game-window");
  assert.strictEqual(hudAttachSupported("linux"), false, "no DISPLAY means no attach");
  const hint = hudAttachHint("linux");
  assert.ok(hint.length > 0, "unavailable tracking must produce a UI hint");
  assert.ok(/not available/i.test(hint), "hint must say tracking is unavailable");
  assert.ok(/monitor/i.test(hint), "hint must mention the monitor fallback");
  // The unavailable case still resolves to a real monitor when a screen exists.
  LGW.setScreenForTests({
    getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
    getAllDisplays: () => [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
  });
  assert.deepStrictEqual(LGW.getLinuxHudFallbackBounds(), { x: 0, y: 0, width: 1920, height: 1040 });
  LGW.setScreenForTests(null);
  if (savedDisplay !== undefined) process.env.DISPLAY = savedDisplay;
}

// isStarCitizenWindow in Linux context
{
  assert.strictEqual(isStarCitizenWindow({ windowClass: '"StarCitizen", "StarCitizen"', title: "Star Citizen" }), true);
  assert.strictEqual(isStarCitizenWindow({ processName: "wine", windowClass: "SDL_app", title: "Star Citizen" }), true,
    "wine/Proton windows carry the SDL_app game class");
  assert.strictEqual(isStarCitizenWindow({ title: "Star Citizen" }), false, "title alone never matches");
}

// normalizeFound with Linux window data
{
  const result = normalizeFound({ x: 100, y: 50, width: 1920, height: 1080, processName: "StarCitizen.exe", windowClass: "StarCitizen", title: "Star Citizen", minimized: false, visible: true });
  assert.strictEqual(result.attached, true);
  assert.deepStrictEqual(result.bounds, { x: 100, y: 50, width: 1920, height: 1080 });
}

// normalizeFound with a Linux client area carries it through
{
  const result = normalizeFound({
    x: 100, y: 50, width: 1920, height: 1080,
    clientArea: { x: 108, y: 72, width: 1904, height: 1058 },
    processName: "StarCitizen.exe", windowClass: "StarCitizen", title: "Star Citizen",
    minimized: false, visible: true,
  });
  assert.strictEqual(result.attached, true);
  assert.deepStrictEqual(result.clientArea, { x: 108, y: 72, width: 1904, height: 1058 });
}

// normalizeFound: minimized Linux window reports minimized
{
  const result = normalizeFound({ x: 0, y: 0, width: 0, height: 0, minimized: true, visible: false });
  assert.strictEqual(result.attached, false);
  assert.strictEqual(result.minimized, true);
}

// getAvailableTools
{
  const tools = await LGW.getAvailableTools();
  assert.ok(Array.isArray(tools));
}

}

run().then(() => {
  console.log("linux game-window tests passed");
  console.log("# done test_linux_game_window.js");
  process.exit(0);
}).catch((err) => {
  console.error("FAIL:", err.message);
  process.exit(1);
});
