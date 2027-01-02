// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 (OPT-138-06): one shared overlay-settings model in the main
// process, with get/patch/changed IPC that every window listens to.
// - src/main/overlay-config.js is pure: defaults, garbage input normalizes,
// partial patch keeps other keys, onTop must be boolean, configWindow
// fractions are clamped to 0..0.9.
// - A settings load without overlayConfig gives the defaults; a saved file
// round-trips through normalize.
// - main's real overlayConfig:patch handler (vm-driven, stubbed windows):
// a patch from one window triggers overlayConfig:changed to all stub
// windows; toggling config mode triggers it too.
// - settings-security refuses a raw overlayConfig in a generic settings
// patch (unknown top-level key refused, non-object overlayConfig refused).
// - window-policy.hudLayerAlwaysOnTop flips when onTop is patched false.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const OverlayConfig = require("../src/main/overlay-config");
const WindowPolicy = require("../src/main/window-policy");
const Guard = require("../src/main/settings-security");
const GameWindow = require("../src/main/game-window");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const preloadShared = fs.readFileSync(path.join(root, "src/main/preload-shared.js"), "utf8");

// ─── 1. defaults ───

assert.strictEqual(OverlayConfig.SCHEMA_VERSION, 4);
assert.deepStrictEqual(OverlayConfig.normalize(), {
  version: 4,
  onTop: true,
  configWindow: { x: 0.7, y: 0.1 },
  widgets: ["contacts", "feed"],
  nameReader: {
    enabled: true,
    types: {
      globalChat: { enabled: true, fields: ["mainOrg"], stanceMarker: false, anchor: "top", layout: "stacked", gapPx: 4 },
      party: { enabled: true, fields: ["mainOrg", "intelTags"], stanceMarker: false, anchor: "top", layout: "stacked", gapPx: 4 },
      target: { enabled: true, fields: ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"], stanceMarker: false, anchor: "right", layout: "stacked", gapPx: 4 },
      nearby: { enabled: false, fields: ["mainOrg"], stanceMarker: false, anchor: "top", layout: "stacked", gapPx: 4 },
    },
  },
  communityReputation: {
    enabled: false,
    view: "public",
    showScore: true,
    showConfidence: true,
    showPlaystyleTags: true,
    showConductTags: true,
    maxTags: 3,
  },
}, "normalize() with no input is the schema-4 default");
assert.deepStrictEqual(OverlayConfig.normalize(null), OverlayConfig.DEFAULTS);
assert.deepStrictEqual(OverlayConfig.normalize(undefined), OverlayConfig.DEFAULTS);
assert.strictEqual(OverlayConfig.DEFAULTS.version, 4);
assert.strictEqual(OverlayConfig.DEFAULTS.onTop, true);
assert.strictEqual(OverlayConfig.DEFAULTS.configWindow.x, 0.7);
assert.strictEqual(OverlayConfig.DEFAULTS.configWindow.y, 0.1);
assert.strictEqual(OverlayConfig.DEFAULTS.nameReader.enabled, true);
assert.deepStrictEqual(OverlayConfig.TYPE_IDS, ["globalChat", "party", "target", "nearby"]);
assert.deepStrictEqual(OverlayConfig.FIELD_IDS, ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities", "rank", "party", "ship", "mapped", "nLinks", "time", "location", "communityReputation", "communityTags", "stance"]);
assert.deepStrictEqual(OverlayConfig.WIDGET_IDS, ["contacts", "feed"]);
assert.deepStrictEqual(OverlayConfig.DEFAULT_WIDGETS, ["contacts", "feed"]);

// ─── 2. garbage input normalizes ───

assert.deepStrictEqual(OverlayConfig.normalize("no"), OverlayConfig.DEFAULTS,
  "a string normalizes to defaults");
assert.deepStrictEqual(OverlayConfig.normalize(42), OverlayConfig.DEFAULTS);
assert.deepStrictEqual(OverlayConfig.normalize([]), OverlayConfig.DEFAULTS,
  "an array normalizes to defaults");
assert.deepStrictEqual(OverlayConfig.normalize({ onTop: "yes" }), OverlayConfig.DEFAULTS,
  "a non-boolean onTop falls back to the default");
assert.deepStrictEqual(OverlayConfig.normalize({ onTop: 1 }), OverlayConfig.DEFAULTS);
assert.deepStrictEqual(OverlayConfig.normalize({ onTop: 0 }), OverlayConfig.DEFAULTS);
assert.deepStrictEqual(OverlayConfig.normalize({ onTop: null }), OverlayConfig.DEFAULTS);
assert.deepStrictEqual(OverlayConfig.normalize({ configWindow: "no" }), OverlayConfig.DEFAULTS,
  "a non-object configWindow falls back to defaults");
assert.deepStrictEqual(OverlayConfig.normalize({ configWindow: { x: "left", y: null } }),
  OverlayConfig.DEFAULTS,
  "non-numeric fractions fall back to defaults");
assert.deepStrictEqual(OverlayConfig.normalize({ version: 99, bogus: true }), OverlayConfig.DEFAULTS,
  "unknown keys are dropped and the version is forced to the current schema");

// Valid values survive.
assert.deepStrictEqual(OverlayConfig.normalize({ onTop: false }), {
  version: 4, onTop: false, configWindow: { x: 0.7, y: 0.1 }, widgets: ["contacts", "feed"], nameReader: OverlayConfig.DEFAULTS.nameReader, communityReputation: OverlayConfig.DEFAULTS.communityReputation,
});
assert.deepStrictEqual(OverlayConfig.normalize({ onTop: true }), {
  version: 4, onTop: true, configWindow: { x: 0.7, y: 0.1 }, widgets: ["contacts", "feed"], nameReader: OverlayConfig.DEFAULTS.nameReader, communityReputation: OverlayConfig.DEFAULTS.communityReputation,
});
assert.deepStrictEqual(
  OverlayConfig.normalize({ configWindow: { x: 0.25, y: 0.5 } }),
  { version: 4, onTop: true, configWindow: { x: 0.25, y: 0.5 }, widgets: ["contacts", "feed"], nameReader: OverlayConfig.DEFAULTS.nameReader, communityReputation: OverlayConfig.DEFAULTS.communityReputation },
);

// ─── 3. configWindow is clamped to 0..0.9 ───

assert.strictEqual(OverlayConfig.normalize({ configWindow: { x: -3 } }).configWindow.x, 0,
  "a negative fraction clamps to 0");
assert.strictEqual(OverlayConfig.normalize({ configWindow: { y: -0.5 } }).configWindow.y, 0);
assert.strictEqual(OverlayConfig.normalize({ configWindow: { x: 1.7 } }).configWindow.x, 0.9,
  "a fraction above 0.9 clamps to 0.9");
assert.strictEqual(OverlayConfig.normalize({ configWindow: { y: 42 } }).configWindow.y, 0.9);
assert.strictEqual(OverlayConfig.normalize({ configWindow: { x: Infinity } }).configWindow.x, 0.7,
  "non-finite fractions fall back to the default");
assert.strictEqual(OverlayConfig.normalize({ configWindow: { x: NaN } }).configWindow.x, 0.7);
assert.strictEqual(OverlayConfig.normalize({ configWindow: { x: 0 } }).configWindow.x, 0,
  "0 is a valid fraction (falsy but not invalid)");

// ─── 4. applyPatch: partial patch keeps other keys ───

{
  const current = OverlayConfig.normalize({ onTop: false, configWindow: { x: 0.2, y: 0.3 } });
  const patched = OverlayConfig.applyPatch(current, { onTop: true });
  assert.strictEqual(patched.onTop, true, "the patched key changes");
  assert.deepStrictEqual(patched.configWindow, { x: 0.2, y: 0.3 },
    "the untouched key is kept");
  assert.strictEqual(patched.version, 4);
}
{
  const current = OverlayConfig.normalize({ onTop: true, configWindow: { x: 0.2, y: 0.3 } });
  const patched = OverlayConfig.applyPatch(current, { configWindow: { x: 0.8 } });
  assert.deepStrictEqual(patched.configWindow, { x: 0.8, y: 0.3 },
    "a partial configWindow patch keeps the other fraction");
  assert.strictEqual(patched.onTop, true, "onTop is untouched");
}
{
  // Unknown keys are dropped, never merged in.
  const patched = OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, { bogus: 1, onTop: false });
  assert.strictEqual(patched.bogus, undefined);
  assert.strictEqual(patched.onTop, false);
}
{
  // A non-object patch is ignored; a non-object current normalizes first.
  assert.deepStrictEqual(OverlayConfig.applyPatch(null, "junk"), OverlayConfig.DEFAULTS);
  assert.deepStrictEqual(OverlayConfig.applyPatch("junk", { onTop: false }), {
    version: 4, onTop: false, configWindow: { x: 0.7, y: 0.1 }, widgets: ["contacts", "feed"], nameReader: OverlayConfig.DEFAULTS.nameReader, communityReputation: OverlayConfig.DEFAULTS.communityReputation,
  });
}
{
  // A bad onTop value in the patch does not corrupt the model.
  const patched = OverlayConfig.applyPatch(
    OverlayConfig.normalize({ onTop: false }), { onTop: "yes" });
  assert.strictEqual(patched.onTop, false, "a junk onTop keeps the current value");
}
{
  // Clamp applies through patches too.
  const patched = OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, { configWindow: { x: 5 } });
  assert.strictEqual(patched.configWindow.x, 0.9);
}
{
  // Patches never mutate the input object.
  const current = OverlayConfig.normalize({ onTop: true });
  const snapshot = JSON.stringify(current);
  OverlayConfig.applyPatch(current, { onTop: false, configWindow: { x: 0.1 } });
  assert.strictEqual(JSON.stringify(current), snapshot, "applyPatch does not mutate current");
}

// ─── 5. settings file without overlayConfig loads the defaults; saved file
// round-trips ───

// main.js loadSettings is not loadable outside Electron, so the load path is
// verified at the model boundary: a parsed file without the key normalizes
// to the defaults, and a persisted file (normalize output re-read from disk)
// re-normalizes to the same object.
{
  const parsedFromFile = JSON.parse("{" + '"hudEnabled": true' + "}");
  assert.deepStrictEqual(OverlayConfig.normalize(parsedFromFile.overlayConfig),
    OverlayConfig.DEFAULTS,
    "a settings file without overlayConfig gives the defaults");

  const saved = OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, {
    onTop: false,
    configWindow: { x: 0.42, y: 0.18 },
  });
  const roundTrip = OverlayConfig.normalize(JSON.parse(JSON.stringify(saved)));
  assert.deepStrictEqual(roundTrip, saved, "a saved config round-trips through JSON");

  // Garbage in a saved file is repaired on load, not thrown.
  const repaired = OverlayConfig.normalize(JSON.parse(
    "{" + '"overlayConfig": {"onTop": "maybe", "configWindow": {"x": 9}}' + "}"
  ).overlayConfig);
  assert.deepStrictEqual(repaired, {
    version: 4, onTop: true, configWindow: { x: 0.9, y: 0.1 }, widgets: ["contacts", "feed"], nameReader: OverlayConfig.DEFAULTS.nameReader, communityReputation: OverlayConfig.DEFAULTS.communityReputation,
  }, "a corrupt saved config is repaired on load");
}

// main.js source checks: the model is required, in DEFAULT_SETTINGS,
// normalized on load, and stripped from generic settings patches.
assert.ok(mainJs.includes('require("./overlay-config")'), "main requires the model");
assert.ok(mainJs.includes("overlayConfig: OverlayConfig.DEFAULTS"),
  "DEFAULT_SETTINGS carries the model");
assert.ok(mainJs.includes("settings.overlayConfig = OverlayConfig.normalizeForLoad(parsed.overlayConfig, parsed)"),
  "loadSettings migrates/normalizes the model from the parsed settings");
{
  // REP-139-32: the 0.1.138 payload keys and values are unchanged; the only
  // difference in a normalized model is the additive communityReputation
  // branch. This proves "everything else byte-identical" against the ticket.
  const base = OverlayConfig.normalize();
  const withRep = OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, {
    communityReputation: { enabled: true, view: "combined", maxTags: 5 },
  });
  const strip = (obj) => {
    const { communityReputation: _rep, ...rest } = obj;
    return rest;
  };
  assert.deepStrictEqual(strip(withRep), strip(base),
    "a communityReputation patch leaves every other key byte-identical");
  // A patch with no communityReputation key does not touch the branch.
  const patched = OverlayConfig.applyPatch(base, { onTop: false });
  assert.deepStrictEqual(patched.communityReputation, base.communityReputation,
    "an unrelated patch keeps the communityReputation defaults");
}

// ─── 6. main's real overlayConfig:patch handler (vm, stubbed windows) ───

function sliceHandler(marker) {
  const start = mainJs.indexOf(marker);
  assert.ok(start !== -1, `main exposes ${marker}`);
  const argStart = mainJs.indexOf("(", start);
  let depth = 0;
  let end = -1;
  for (let i = argStart; i < mainJs.length; i++) {
    if (mainJs[i] === "(") depth++;
    if (mainJs[i] === ")") depth--;
    if (depth === 0 && i > argStart) { end = i + 1; break; }
  }
  assert.ok(end > argStart, `the ${marker} handler block is found`);
  return `(${mainJs.slice(start, end)})`;
}

function makeHarness(overrides) {
  const windows = [
    { isDestroyed: () => false, sent: [], webContents: { send: (ch, payload) => windows[0].sent.push([ch, payload]) } },
    { isDestroyed: () => false, sent: [], webContents: { send: (ch, payload) => windows[1].sent.push([ch, payload]) } },
  ];
  // The drawer BrowserView is not a window; give it its own send log.
  const drawerSent = [];
  const state = {
    settings: {
      overlayConfig: OverlayConfig.DEFAULTS,
      hudEnabled: false,
      hudFeedTtlMs: 120000,
    },
    gameHudEditor: false,
    saves: 0,
    applyGameHudEnabledCalls: 0,
    settingsBroadcasts: 0,
    handlers: {},
    ...overrides,
  };
  const sandbox = {
    OverlayConfig,
    GameWindow,
    settings: state.settings,
    gameHudEditor: false,
    hudDrawerView: { webContents: { isDestroyed: () => false, send: (ch, payload) => drawerSent.push([ch, payload]) } },
    saveSettings: () => { state.saves++; },
    applyGameHudEnabled: () => { state.applyGameHudEnabledCalls++; },
    broadcastSettings: () => { state.settingsBroadcasts++; },
    BrowserWindow: { getAllWindows: () => windows },
    ipcMain: { handle: (name, fn) => { state.handlers[name] = fn; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceHandler('ipcMain.handle("overlayConfig:get"'), sandbox);
  vm.runInContext(sliceHandler('ipcMain.handle("overlayConfig:patch"'), sandbox);
  // broadcastOverlayConfig and overlayConfigView are main-local functions;
  // slice them in as well so the handlers resolve their real names.
  for (const fn of ["function overlayConfigView()", "function broadcastOverlayConfig()"]) {
    const start = mainJs.indexOf(fn);
    assert.ok(start !== -1, `main defines ${fn}`);
    const end = mainJs.indexOf("\nfunction ", start + 10);
    vm.runInContext(mainJs.slice(start, end === -1 ? undefined : end), sandbox);
  }
  state.sandbox = sandbox;
  state.windows = windows;
  state.drawerSent = drawerSent;
  return state;
}

{
  const h = makeHarness();
  const get = h.handlers["overlayConfig:get"];
  const patch = h.handlers["overlayConfig:patch"];
  assert.ok(get && patch, "both overlayConfig channels are registered");

  // get: the whole view in one call.
  const view = get();
  assert.deepStrictEqual(view.config, OverlayConfig.DEFAULTS);
  assert.strictEqual(view.hudEnabled, false);
  assert.strictEqual(view.hudFeedTtlMs, 120000);
  assert.strictEqual(view.configMode, false);

  // patch from "one window": the model changes, the file is saved, and every
  // stub window plus the drawer BrowserView hears about it.
  const result = patch(null, { overlayConfig: { onTop: false } });
  assert.strictEqual(result.config.onTop, false);
  assert.strictEqual(h.saves, 1, "the patch is persisted");
  for (const win of h.windows) {
    const changed = win.sent.filter(([ch]) => ch === "overlayConfig:changed");
    assert.strictEqual(changed.length, 1, "every window gets exactly one overlayConfig:changed");
    assert.strictEqual(changed[0][1].config.onTop, false,
      "the broadcast payload carries the new model");
  }
  assert.strictEqual(h.drawerSent.length, 1, "the drawer BrowserView hears about it too");
  // Reset the logs before the next patches.
  for (const win of h.windows) win.sent.length = 0;
  h.drawerSent.length = 0;

  // Partial patch keeps other keys; a junk overlayConfig is refused.
  patch(null, { overlayConfig: { configWindow: { x: 0.5 } } });
  assert.strictEqual(h.sandbox.settings.overlayConfig.configWindow.x, 0.5);
  assert.strictEqual(h.sandbox.settings.overlayConfig.onTop, false,
    "the untouched key survives a partial patch");
  const beforeJunk = h.saves;
  const junkResult = patch(null, { overlayConfig: "no" });
  assert.strictEqual(h.saves, beforeJunk, "a non-object overlayConfig patch does not save");
  assert.strictEqual(junkResult.config.onTop, false,
    "a refused patch still returns the current view");
  const arrResult = patch(null, { overlayConfig: [] });
  assert.strictEqual(arrResult.config.onTop, false, "an array overlayConfig is refused");

  // hudEnabled mirrors through the existing validator; config mode state
  // mirrors read-only.
  patch(null, { hudEnabled: true });
  assert.strictEqual(h.sandbox.settings.hudEnabled, true);
  assert.strictEqual(h.applyGameHudEnabledCalls, 1,
    "enabling the overlay through the patch runs the real apply path");
  h.sandbox.gameHudEditor = true;
  assert.strictEqual(get().configMode, true, "the view mirrors config mode");
  assert.strictEqual(get().hudEnabled, true);

  // hudFeedTtlMs is clamped by the existing validator.
  patch(null, { hudFeedTtlMs: 1 });
  assert.ok(h.sandbox.settings.hudFeedTtlMs > 1, "a too-small ttl is clamped up");
  assert.strictEqual(h.settingsBroadcasts, 2, "enable and lifetime changes reach the settings subscribers");
  patch(null, { hudFeedTtlMs: 8000 });
  assert.strictEqual(h.sandbox.settings.hudFeedTtlMs, 8000, "short flight notifications");

  // A patch with no known keys changes nothing but still broadcasts.
  const savesBefore = h.saves;
  patch(null, {});
  assert.strictEqual(h.saves, savesBefore + 1, "an empty patch still saves and broadcasts");
}

// ─── 7. toggling config mode triggers overlayConfig:changed ───

{
  // broadcastGameHudState is the config-mode on/off hook (hotkey, Esc and
  // the control-panel toggle all land in setGameHudInteract ->
  // toggleGameHudEditor -> syncGameHudHost -> broadcastGameHudState).
  // Drive the real broadcastGameHudState in a vm with a stubbed payload and
  // assert the overlayConfig broadcast rides along.
  const h = makeHarness();
  const start = mainJs.indexOf("function broadcastGameHudState()");
  assert.ok(start !== -1, "main defines broadcastGameHudState");
  const end = mainJs.indexOf("\nfunction ", start + 10);
  const src = mainJs.slice(start, end === -1 ? undefined : end);
  // stub the payload helper and the settings mirror
  h.sandbox.gameHudStatePayload = () => ({ enabled: false });
  vm.runInContext(src, h.sandbox);
  for (const win of h.windows) win.sent.length = 0;
  h.drawerSent.length = 0;
  vm.runInContext("broadcastGameHudState()", h.sandbox);
  for (const win of h.windows) {
    const channels = win.sent.map(([ch]) => ch);
    assert.ok(channels.includes("hud:state"), "the hud state broadcast still goes out");
    assert.ok(channels.includes("overlayConfig:changed"),
      "config-mode changes also wake the overlay-config listeners");
  }
  assert.strictEqual(h.drawerSent.length, 1, "the drawer hears about config-mode flips too");
}

// ─── 8. settings-security refuses raw overlayConfig patches ───

assert.strictEqual(Guard.patchAllowsOverlayConfig({ opacity: 0.9 }), true,
  "an ordinary patch is allowed");
assert.strictEqual(Guard.patchAllowsOverlayConfig(null), true);
assert.strictEqual(Guard.patchAllowsOverlayConfig({}), true);
assert.strictEqual(Guard.patchAllowsOverlayConfig({ overlayConfig: { onTop: false } }), false,
  "a raw overlayConfig object in a generic settings patch is refused");
assert.strictEqual(Guard.patchAllowsOverlayConfig({ overlayConfig: null }), false,
  "even a null overlayConfig key is refused (it must go through the model route)");
assert.strictEqual(Guard.patchAllowsOverlayConfig({ overlayConfig: "junk" }), false,
  "a non-object overlayConfig value is refused");

// main.js source: the generic settings:set handler strips the refused key
// before merging, and never copies a raw object into settings.
assert.ok(mainJs.includes("patchAllowsOverlayConfig"), "settings:set consults the guard");
assert.ok(mainJs.includes('if (Object.prototype.hasOwnProperty.call(patch, "overlayConfig")) delete next.overlayConfig;'),
  "settings:set strips any overlayConfig key from the merge");

// ─── 9. hudLayerAlwaysOnTop flips when onTop is patched false ───

{
  const settings = { hudEnabled: true, overlayConfig: OverlayConfig.DEFAULTS };
  assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", settings), true,
    "the overlay is on top by default");
  settings.overlayConfig = OverlayConfig.applyPatch(settings.overlayConfig, { onTop: false });
  assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", settings), false,
    "patching onTop false flips the policy");
  assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("hud", settings), false,
    "the name-reader HUD layer follows the same switch");
  settings.overlayConfig = OverlayConfig.applyPatch(settings.overlayConfig, { onTop: true });
  assert.strictEqual(WindowPolicy.hudLayerAlwaysOnTop("gameHud", settings), true,
    "patching onTop back true restores the policy");
}

// ─── 10. preload exposes the three API entries ───

assert.ok(preloadShared.includes('getOverlayConfig: () => ipcRenderer.invoke("overlayConfig:get")'),
  "preload getOverlayConfig");
assert.ok(preloadShared.includes('patchOverlayConfig: (patch) => ipcRenderer.invoke("overlayConfig:patch", patch)'),
  "preload patchOverlayConfig");
assert.ok(preloadShared.includes('ipcRenderer.on("overlayConfig:changed", wrapped)'),
  "preload onOverlayConfig listens on the broadcast channel");
assert.ok(preloadShared.includes("onOverlayConfig: (handler)"),
  "preload onOverlayConfig is exposed");

console.log("# done test_overlay_shared_config.js");
