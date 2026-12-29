// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.137 ticket 1005: overlay click-through vs config mode.
// Normal (play) mode is click-through and never steals game focus.
// Config mode (0.1.138 ticket 1073 name for the old "interact mode"; the
// old names stay as aliases) captures input for editing, raises widget
// opacity, and is a no-op while the overlay is disabled. Disabling the
// overlay forces play (locked) mode. Esc or the hotkey leaves config mode.
// 0.1.138 ticket 1069: the user-facing Interact button is removed from the
// control panel; config mode stays available through the hotkey, Esc and the
// Options Overlay Configuration tab. The dead floating Interact chip is gone.
// The internal hud:interact channel stays as a backup alias.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const WindowPolicy = require("../src/main/window-policy");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const contactsHtml = fs.readFileSync(path.join(root, "src/renderer/contacts.html"), "utf8");
const contactsJs = fs.readFileSync(path.join(root, "src/renderer/contacts.js"), "utf8");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");
const preloadShared = fs.readFileSync(path.join(root, "src/main/preload-shared.js"), "utf8");

// ─── overlayConfigMode (pure): no-op while the overlay is disabled ───

assert.strictEqual(WindowPolicy.overlayConfigMode({ hudEnabled: false }, true), false,
  "config mode is a no-op while the overlay is disabled");
assert.strictEqual(WindowPolicy.overlayConfigMode({ hudEnabled: false }, false), false);
assert.strictEqual(WindowPolicy.overlayConfigMode(null, true), false,
  "missing settings never report config mode");
assert.strictEqual(WindowPolicy.overlayConfigMode({ hudEnabled: true }, true), true,
  "enabled overlay keeps config mode");
assert.strictEqual(WindowPolicy.overlayConfigMode({ hudEnabled: true }, false), false,
  "enabled overlay without the mode stays in play");

// The old interact-mode names stay as aliases of the config-mode names.
assert.strictEqual(WindowPolicy.overlayInteractMode({ hudEnabled: false }, true), false,
  "interact mode is a no-op while the overlay is disabled");
assert.strictEqual(WindowPolicy.overlayInteractMode({ hudEnabled: false }, false), false);
assert.strictEqual(WindowPolicy.overlayInteractMode(null, true), false,
  "missing settings never report interact mode");
assert.strictEqual(WindowPolicy.overlayInteractMode({ hudEnabled: true }, true), true,
  "enabled overlay keeps interact mode");
assert.strictEqual(WindowPolicy.overlayInteractMode({ hudEnabled: true }, false), false,
  "play mode stays play mode");

// ─── overlayConfigModeOpacity (pure): raised for config mode, lowered in play ───

assert.strictEqual(WindowPolicy.overlayConfigModeOpacity("config"), 0.72,
  "config mode raises widget opacity 20% relative (0.6 x 1.2)");
assert.strictEqual(WindowPolicy.overlayConfigModeOpacity("play"), 0.6,
  "play mode keeps the configured lower opacity");
assert.ok(WindowPolicy.overlayConfigModeOpacity("config") > WindowPolicy.overlayConfigModeOpacity("play"),
  "config mode opacity is above play opacity");

// The old opacity name stays as an alias that agrees with the new one.
assert.strictEqual(WindowPolicy.overlayWidgetOpacity("interact"), 0.72,
  "interact mode raises widget opacity (alias)");
assert.strictEqual(WindowPolicy.overlayWidgetOpacity("play"), 0.6,
  "play mode keeps the configured lower opacity (alias)");
assert.strictEqual(WindowPolicy.overlayConfigModeOpacity("config"),
  WindowPolicy.overlayWidgetOpacity("interact"),
  "the old opacity alias agrees with the new name");

// ─── hotkey action: toggle only while enabled; none while disabled ───

assert.strictEqual(WindowPolicy.overlayHotkeyAction({ hudEnabled: true }), "game-hud-editor");
assert.strictEqual(WindowPolicy.overlayHotkeyAction({ hudEnabled: false }), "none",
  "hotkey does nothing while the overlay is disabled");
assert.strictEqual(WindowPolicy.overlayHotkeyAction({}), "none");

// ─── click-through policy: play ignores mouse; interact captures on chrome ───

assert.deepStrictEqual(WindowPolicy.gameHudIgnoreMouse({ editor: false }), { ignore: true, forward: false },
  "play mode is click-through with no forwarding");
assert.deepStrictEqual(WindowPolicy.gameHudIgnoreMouse({ editor: true, overChrome: false }),
  { ignore: true, forward: true },
  "interact mode over empty grid forwards mouse so the game stays reachable");
assert.deepStrictEqual(WindowPolicy.gameHudIgnoreMouse({ editor: true, overChrome: true }),
  { ignore: false, forward: false },
  "interact mode over HUD chrome captures input");

// ─── focus: only interact mode may flip focusable, and only on change ───

assert.strictEqual(WindowPolicy.gameHudFocusableChange(false, false), null,
  "play mode never calls setFocusable");
assert.strictEqual(WindowPolicy.gameHudFocusableChange(false, true), true,
  "entering interact mode makes the layer focusable once");
assert.strictEqual(WindowPolicy.gameHudFocusableChange(true, true), null,
  "already focusable in interact mode: no call");
assert.strictEqual(WindowPolicy.gameHudFocusableChange(true, false), false,
  "leaving interact mode unfocuses once");

// Simulate many tracker ticks / settings saves in play mode: no focus calls.
let calls = 0;
let cur = false;
for (let i = 0; i < 50; i += 1) {
  const c = WindowPolicy.gameHudFocusableChange(cur, false);
  if (c !== null) { calls += 1; cur = c; }
}
assert.strictEqual(calls, 0, "no focus steal in normal mode across repeated ticks");

// ─── main.js wiring ───

// Payload carries the configMode flag next to the editor/interact aliases.
assert.ok(mainJs.includes("configMode: Boolean(gameHudEditor) && Boolean(settings.hudEnabled)"),
  "hud state payload carries the configMode flag");
assert.ok(mainJs.includes("interact: Boolean(gameHudEditor) && Boolean(settings.hudEnabled)"),
  "hud state payload keeps the interact alias flag");

// 0.1.138 (ticket 1074): the single config-mode entry point is
// setOverlayConfigMode; setGameHudInteract is a one-line alias kept for the
// older channels.
assert.ok(mainJs.includes("function setOverlayConfigMode"),
  "main has the single config-mode entry point");
assert.ok(mainJs.includes("function getOverlayConfigMode"),
  "main exposes the config-mode getter");
{
  const start = mainJs.indexOf("function setOverlayConfigMode");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("if (!settings.hudEnabled) return gameHudStatePayload()"),
    "config-mode set is a no-op while the overlay is disabled");
  assert.ok(block.includes("gameHudEditor = next"),
    "config-mode set flips the mode flag");
  assert.ok(block.includes("syncGameHudHost("),
    "config-mode set syncs the overlay host");
  assert.ok(block.includes("return gameHudStatePayload()"),
    "config-mode set returns the state payload");
}

// The old interact name is a one-line alias of the new entry point.
{
  const start = mainJs.indexOf("function setGameHudInteract");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("return setOverlayConfigMode(want)"),
    "setGameHudInteract is a one-line alias of setOverlayConfigMode");
  assert.ok(!block.includes("gameHudEditor"),
    "the alias does not touch the mode flag itself");
}

// The hotkey handler flips config mode through the single entry point
// (registration and accelerators unchanged).
{
  const start = mainJs.indexOf("function overlayHotkeyHandler");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("setOverlayConfigMode(!getOverlayConfigMode())"),
    "hotkey flips config mode via setOverlayConfigMode");
  assert.ok(!block.includes("toggleGameHudEditor"),
    "hotkey no longer calls the old toggle wrapper");
}

// The toggle wrapper routes to the same entry point and never flips the
// flag on its own.
{
  const start = mainJs.indexOf("function toggleGameHudEditor");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("setOverlayConfigMode(!getOverlayConfigMode())"),
    "toggle wrapper routes through the entry point");
  assert.ok(!block.includes("gameHudEditor ="),
    "toggle wrapper does not flip the flag directly");
}

// hud:interact (old alias), hud:set-editor and hud:config-mode (new) all
// exist and route through the single entry point with a Boolean cast.
assert.ok(mainJs.includes("ipcMain.handle(\"hud:interact\""),
  "main registers the hud:interact channel");
assert.ok(mainJs.includes("ipcMain.handle(\"hud:config-mode\""),
  "main registers the hud:config-mode channel");
assert.ok(mainJs.includes("ipcMain.handle(\"hud:set-editor\""),
  "main keeps the hud:set-editor alias channel");
{
  const channels = ["hud:interact", "hud:config-mode", "hud:set-editor"];
  for (const channel of channels) {
    assert.ok(mainJs.includes(
      `ipcMain.handle("${channel}", (_event, enabled) => setOverlayConfigMode(Boolean(enabled)))`),
      `${channel} routes through setOverlayConfigMode(Boolean(enabled))`);
  }
}

// Disabling the overlay destroys the host and resets the mode through the
// single code path in destroyGameHudHost, forcing play (locked) mode.
{
  const start = mainJs.indexOf("function destroyGameHudHost");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("gameHudEditor = false"),
    "disabling the overlay resets the mode to play via destroyGameHudHost");
}

// Play mode is always click-through in applyGameHudInputMode.
{
  const start = mainJs.indexOf("function applyGameHudInputMode");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("gameHudFocusableChange("),
    "input mode goes through the focus-change guard");
  assert.ok(block.includes("applyGameHudIgnoreMouse({ editor: false })"),
    "play mode forces click-through");
  assert.ok(!/setFocusable\(false\)/.test(block) && !/setFocusable\(true\)/.test(block),
    "no unconditional setFocusable in input mode");
}

// ─── preload exposes the interact channel (old alias) and the config-mode channel ───

assert.ok(preloadShared.includes("ipcRenderer.invoke(\"hud:interact\", enabled)"),
  "preload exposes setHudInteract on hud:interact");
assert.ok(preloadShared.includes("ipcRenderer.invoke(\"hud:set-editor\", enabled)"),
  "preload keeps the setHudEditor alias on hud:set-editor");
assert.ok(preloadShared.includes("ipcRenderer.invoke(\"hud:config-mode\", enabled)"),
  "preload exposes setConfigMode on hud:config-mode");

// ─── control panel: no Interact element anywhere (t1069) ───

assert.ok(!/id="btn-interact"/.test(contactsHtml), "classic Interact button stays retired");
assert.ok(!contactsHtml.includes("id=\"hud-interact-chip\""),
  "old main-window Interact chip id is not reused");
assert.ok(!contactsHtml.includes("hud-overlay-interact"),
  "the #1005 control-panel Interact chip is removed");
assert.ok(!contactsHtml.includes(">Interact<"),
  "no visible Interact label in the control panel chrome");
assert.ok(!contactsJs.includes("toggleOverlayInteract"),
  "renderer no longer wires an interact toggle");
assert.ok(!contactsJs.includes("hud-overlay-interact"),
  "renderer no longer paints the interact chip");

// ─── dead floating Interact chip window is gone (t1069) ───

assert.ok(!mainJs.includes("syncInteractChipWindow"),
  "main no longer creates or syncs a floating Interact chip window");
assert.ok(!mainJs.includes("interactChipWindow"),
  "main has no interact chip window state");
assert.ok(!fs.existsSync(path.join(root, "src/renderer/interact-chip.html")),
  "the dead floating Interact chip page is deleted");

// ─── in-game HUD: Esc leaves config mode ───

assert.ok(ingameHudJs.includes("event.key !== \"Escape\""),
  "in-game HUD listens for Escape");
assert.ok(ingameHudJs.includes("native.setConfigMode(false)"),
  "Escape leaves config mode through the config-mode channel");
assert.ok(ingameHudJs.includes("native.setHudEditor(false)"),
  "the old editor channel stays as an Esc/Done fallback");

// ─── in-game HUD renderer: data-mode and class names are config ───

assert.ok(ingameHudJs.includes("document.body.dataset.mode = state.editor ? \"config\" : \"play\""),
  "renderer sets data-mode config in config mode");
assert.ok(ingameHudJs.includes("classList.toggle(\"is-config\", state.editor)"),
  "renderer toggles the is-config class");
assert.ok(!ingameHudJs.includes("dataset.mode = state.editor ? \"editor\""),
  "renderer no longer writes data-mode editor");
assert.ok(!ingameHudJs.includes("is-editor"),
  "renderer no longer toggles is-editor");

// ─── styles: play vs config widget opacity; chip styles gone (t1069) ───


assert.ok(!css.includes("hud-chip-overlay-interact"),
  "removed Interact chip has no leftover styles");
assert.ok(!css.includes("hud-chip-interact"),
  "legacy Interact chip styles are gone");
assert.ok(css.includes(".ingame-hud-root[data-mode=\"play\"] .ingame-panel"),
  "play-mode widget opacity rule exists");
assert.ok(css.includes(".ingame-hud-root[data-mode=\"config\"] .ingame-panel"),
  "config-mode widget opacity rule exists");
assert.ok(css.includes(".ingame-hud-root[data-mode=\"editor\"] .ingame-panel"),
  "old editor-mode opacity rule stays as an alias");
assert.ok(css.includes(".ingame-hud-root.is-config .ingame-panel"),
  "is-config panel rule exists");
assert.ok(css.includes(".ingame-hud-root.is-editor .ingame-panel"),
  "old is-editor panel rule stays as an alias");

// ─── user-visible copy says config mode, not editor / edit mode / interact ───

const settingsHtml = fs.readFileSync(path.join(root, "src/renderer/settings.html"), "utf8");
const ingameHudHtml = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.html"), "utf8");
const uiSplitMd = fs.readFileSync(path.join(root, "docs/ui-split.md"), "utf8");
const usageMd = fs.readFileSync(path.join(root, "docs/USAGE.md"), "utf8");
assert.ok(settingsHtml.includes(">Config mode hotkey<"), "Options label is Config mode hotkey");
assert.ok(!/editor hotkey/i.test(settingsHtml), "Options no longer says editor hotkey");
assert.ok(!/interact mode/i.test(settingsHtml), "Options hint no longer says interact mode");
// Identifier ids (hud-editor-hotkey) may keep the old word; the user-visible
// text must not.
const settingsText = settingsHtml.replace(/id="[^"]*"/g, "");
assert.ok(!/editor|edit mode/i.test(settingsText), "Options has no editor/edit-mode wording");
assert.ok(!/editor|interact(?!able)|edit mode/i.test(ingameHudHtml),
  "overlay page has no editor/interact wording");
assert.ok(ingameHudHtml.includes("Config mode"), "overlay page says config mode");
assert.ok(!/editor mode|edit mode|interact(?!able)/i.test(usageMd), "USAGE.md says config mode only");
assert.ok(/config mode/i.test(usageMd), "USAGE.md uses the config mode name");
// ui-split.md: the only remaining old words are the historical/retired
// mentions (0.1.137 history, the retired chip row, the alias note).
const uiSplitCopy = uiSplitMd
  .replace(/Version 0\.1\.137 already landed[\s\S]*?Game\.log data flows\./, "")
  .replace(/Version 0\.1\.138 renamed the overlay's edit mode[\s\S]*?`is-config`\./, "")
  .replace(/legacy Interact/gi, "")
  .replace(/\| Interact chip[^\n]*/g, "")
  .replace(/the old control-panel chip is being removed by ticket 1069/g, "")
  .replace(/`clickThrough`, the legacy\s*\n?\s*Interact hotkey, and similar/g, "");
assert.ok(!/editor|edit mode|interact mode/i.test(uiSplitCopy),
  "ui-split.md body describes config mode only");

console.log("overlay config-mode tests passed");
console.log("# done test_overlay_interact_mode.js");
