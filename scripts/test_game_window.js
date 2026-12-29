// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const {
  isStarCitizenWindow,
  clampFeedTtl,
  migrateHudSettings,
  hudAttachSupported,
  hudOverlaySupported,
  hudAttachHint,
  clampHudEnabled,
  roundRect,
  rectsEqual,
  scaleRectToDip,
  hudSyncPayload,
  createWindowTracker,
  OLD_CLICK_THROUGH_HOTKEY,
  HUD_EDITOR_HOTKEY,
  DEFAULT_FEED_TTL_MS,
} = require("../src/main/game-window");
const { parseTrackerLine, createWin32Finder } = require("../src/main/win32-game");

assert.strictEqual(isStarCitizenWindow({ processName: "StarCitizen.exe" }), true);
assert.strictEqual(isStarCitizenWindow({ processName: "C:\\RSI\\StarCitizen.exe" }), true);
assert.strictEqual(isStarCitizenWindow({ windowClass: "SDL_app" }), true);
assert.strictEqual(isStarCitizenWindow({ windowClass: "SDL_app", title: "Star Citizen" }), true);
// Title alone is never a match: browsers, wikis and launchers carry it too.
assert.strictEqual(isStarCitizenWindow({ title: "Star Citizen" }), false);
assert.strictEqual(isStarCitizenWindow({ title: "Star Citizen - RSI" }), false);
assert.strictEqual(isStarCitizenWindow({ title: "SENTRY Overlay" }), false);
assert.strictEqual(isStarCitizenWindow({ title: "RSI Launcher" }), false);
assert.strictEqual(isStarCitizenWindow({ processName: "chrome.exe", title: "Docs" }), false);
assert.strictEqual(isStarCitizenWindow({ processName: "chrome.exe", title: "Star Citizen" }), false);
assert.strictEqual(isStarCitizenWindow({ processName: "msedge.exe", windowClass: "SDL_app" }), false);

assert.strictEqual(clampFeedTtl(undefined), DEFAULT_FEED_TTL_MS);
assert.strictEqual(clampFeedTtl(3 * 60 * 1000), 3 * 60 * 1000);
assert.strictEqual(clampFeedTtl(70 * 1000), 60 * 1000);
assert.strictEqual(clampFeedTtl(-1), DEFAULT_FEED_TTL_MS);

{
  const fresh = migrateHudSettings({});
  assert.strictEqual(fresh.hudEnabled, false);
  assert.strictEqual(fresh.hudEditorHotkey, HUD_EDITOR_HOTKEY);
  assert.ok(!("clickThroughHotkey" in fresh), "classic click-through hotkey is not kept");
}

{
  // Historical Ctrl+Shift+S click-through default becomes the HUD editor key.
  const legacy = migrateHudSettings({ clickThroughHotkey: OLD_CLICK_THROUGH_HOTKEY });
  assert.strictEqual(legacy.hudEditorHotkey, HUD_EDITOR_HOTKEY);
  assert.ok(!("clickThroughHotkey" in legacy));
}

{
  const custom = migrateHudSettings({ clickThroughHotkey: "CommandOrControl+Shift+X" });
  assert.strictEqual(custom.hudEditorHotkey, "CommandOrControl+Shift+X");
}

{
  const explicit = migrateHudSettings({
    hudEditorHotkey: "Alt+Shift+H",
    clickThroughHotkey: OLD_CLICK_THROUGH_HOTKEY,
    hudEnabled: true,
    hudFeedTtlMs: 5 * 60 * 1000,
  }, "win32");
  assert.strictEqual(explicit.hudEditorHotkey, "Alt+Shift+H");
  assert.strictEqual(explicit.hudEnabled, true);
  assert.strictEqual(explicit.hudFeedTtlMs, 5 * 60 * 1000);
}

assert.strictEqual(hudAttachSupported("win32"), true);
// Linux attach follows X11 tool availability at runtime (ticket 1003).
const { isLinuxTrackingAvailable } = require("../src/main/linux-game-window");
assert.strictEqual(hudAttachSupported("linux"), isLinuxTrackingAvailable());
assert.strictEqual(hudAttachSupported("darwin"), false);
assert.strictEqual(hudOverlaySupported("win32"), true);
assert.strictEqual(hudOverlaySupported("linux"), true);
assert.strictEqual(hudOverlaySupported("darwin"), false);
assert.strictEqual(clampHudEnabled(true, "win32"), true);
assert.strictEqual(clampHudEnabled(true, "linux"), true);
assert.strictEqual(clampHudEnabled(true, "darwin"), false);
assert.strictEqual(clampHudEnabled(false, "win32"), false);
// Linux hudAttachHint is dynamic: empty if X11 tools detected, otherwise explains
// that tracking is unavailable.
{
  const hint = hudAttachHint("linux");
  assert.strictEqual(typeof hint, "string");
  // On this CI host X11 tools are unlikely, so expect the "not available" message.
  // If they happen to be installed, the hint is empty (tracking available).
  assert.ok(
    hint === "" || hint.toLowerCase().includes("tracking") || hint.toLowerCase().includes("not available"),
    "Linux hint should be empty (tracking available) or mention " + "tracking/not available, got: " + hint
  );
}
assert.strictEqual(hudAttachHint("win32"), "");
assert.strictEqual(migrateHudSettings({ hudEnabled: true }, "linux").hudEnabled, true);
assert.strictEqual(migrateHudSettings({ hudEnabled: true }, "win32").hudEnabled, true);
assert.strictEqual(migrateHudSettings({ hudEnabled: true }, "darwin").hudEnabled, false);

assert.ok(rectsEqual({ x: 10.4, y: 20.4, width: 100.2, height: 50.2 }, { x: 10, y: 20, width: 100, height: 50 }));
assert.ok(!rectsEqual({ x: 0, y: 0, width: 10, height: 10 }, { x: 2, y: 0, width: 10, height: 10 }));

{
  const dip = scaleRectToDip({ x: 0, y: 0, width: 3840, height: 2160 }, 2);
  assert.deepStrictEqual(dip, { x: 0, y: 0, width: 1920, height: 1080 });
}

{
  const mockHwnd = {
    hwnd: "4242",
    x: 100,
    y: 40,
    width: 1920,
    height: 1080,
    visible: true,
    processName: "StarCitizen.exe",
  };
  const sync = hudSyncPayload(mockHwnd, null);
  assert.strictEqual(sync.attached, true);
  assert.strictEqual(sync.hwnd, "4242");
  assert.deepStrictEqual(sync.bounds, roundRect(mockHwnd));
  assert.strictEqual(sync.changed, true);
  const again = hudSyncPayload(mockHwnd, sync.bounds);
  assert.strictEqual(again.changed, false);
}

{
  const hidden = hudSyncPayload({
    hwnd: "1",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    minimized: true,
  }, { x: 0, y: 0, width: 100, height: 100 });
  assert.strictEqual(hidden.attached, false);
  assert.strictEqual(hidden.changed, true);
}

{
  const line = '{"ok":true,"hwnd":99,"x":10,"y":20,"width":800,"height":600,"visible":true,"minimized":false,"foreground":true,"processName":"StarCitizen.exe"}';
  const parsed = parseTrackerLine(line);
  assert.strictEqual(parsed.hwnd, "99");
  assert.strictEqual(parsed.width, 800);
  assert.strictEqual(parsed.foreground, true, "missing foreground is treated as focused");
  const bg = parseTrackerLine('{"ok":true,"hwnd":99,"x":10,"y":20,"width":800,"height":600,"visible":true,"minimized":false,"foreground":false,"processName":"StarCitizen.exe"}');
  assert.strictEqual(bg.foreground, false);
  assert.strictEqual(parseTrackerLine('{"ok":false}'), null);
  assert.strictEqual(parseTrackerLine("not-json"), null);
}

{
  let spawned = 0;
  const finder = createWin32Finder({
    platform: "linux",
    spawn: () => {
      spawned += 1;
      return {
        stdout: { setEncoding() {}, on() {} },
        stderr: { resume() {} },
        on() {},
        kill() {},
      };
    },
  });
  finder.start();
  assert.strictEqual(spawned, 0, "linux finder must not spawn PowerShell");
  finder.findWindow().then((row) => {
    assert.strictEqual(row, null);
  });
  finder.stop();
}

{
  let spawned = 0;
  const finder = createWin32Finder({
    platform: "win32",
    allowMissingScript: true,
    spawn: () => {
      spawned += 1;
      return {
        stdout: { setEncoding() {}, on() {} },
        stderr: { resume() {} },
        on() {},
        kill() {},
      };
    },
  });
  finder.start();
  assert.strictEqual(spawned, 1);
  finder.stop();
}

{
  let seen = null;
  let found = null;
  const tracker = createWindowTracker({
    intervalMs: 10000,
    findWindow: async () => found,
    onChange: (payload) => { seen = payload; },
  });
  found = { hwnd: "mock", x: 0, y: 0, width: 1280, height: 720, visible: true };
  (async () => {
    await tracker.tick();
    assert.strictEqual(seen.attached, true);
    assert.deepStrictEqual(seen.bounds, { x: 0, y: 0, width: 1280, height: 720 });
    await tracker.tick();
    const afterSame = seen.bounds;
    found = { hwnd: "mock", x: 10, y: 0, width: 1280, height: 720, visible: true };
    await tracker.tick();
    assert.strictEqual(seen.bounds.x, 10);
    assert.ok(afterSame.x === 0);
    await tracker.setMock(null);
    tracker.stop();
    console.log("game-window tests passed");
    console.log("# done test_game_window.js");
  })().catch((err) => {
    tracker.stop();
    console.error(err);
    process.exit(1);
  });
}
