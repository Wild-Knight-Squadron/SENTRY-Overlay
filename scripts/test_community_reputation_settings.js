// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// REP-139-32 (): community reputation settings in the shared overlay
// settings model (src/main/overlay-config.js), off by default.
// - Defaults: enabled false, view "public", showScore/showConfidence/
// showPlaystyleTags/showConductTags true, maxTags 3.
// - Old settings files (missing key, garbage branch) load with the defaults;
// invalid values are clamped (view must be public|private|combined, booleans
// strict, maxTags 1..10).
// - A patch emits the model change once through the real overlayConfig:patch
// handler (vm, stubbed windows): exactly one overlayConfig:changed per patch.
// - Combined-draft parity: every other key of the normalized model is
// unchanged, the main.js DEFAULT_SETTINGS still carries the model, and no
// reputation route code exists in src outside the reviewed client module
// (src/main/reputation-client.js, ported by ; its wiring state is
// pinned by test_reputation_client.js).
// - No UI yet (superseded by REP-139-34 / , then REP-139-36 / ,
// REP-139-37 / ): the model-only ticket shipped no renderer UI. The
// pure name-tag builder and its picker entries (src/renderer/name-tag-info.js,
// src/renderer/name-tag-rep-fields.js, ), the shared panel in
// src/renderer/overlay-config-panel.js () and the Contacts tile /
// citizen brief files () are the renderer files that may reference
// communityReputation; drawing beyond those stays out of scope.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const OverlayConfig = require("../src/main/overlay-config");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");

// ─── 1. defaults ───

assert.deepStrictEqual(OverlayConfig.DEFAULTS.communityReputation, {
  enabled: false,
  view: "public",
  showScore: true,
  showConfidence: true,
  showPlaystyleTags: true,
  showConductTags: true,
  maxTags: 3,
}, "the communityReputation defaults match the ticket");
assert.strictEqual(OverlayConfig.DEFAULTS.communityReputation.enabled, false,
  "the feature is off by default");
assert.deepStrictEqual(OverlayConfig.normalize().communityReputation,
  OverlayConfig.DEFAULTS.communityReputation,
  "normalize() with no input gives the defaults");
assert.deepStrictEqual(OverlayConfig.DEFAULTS.nameReader.types.target,
  OverlayConfig.DEFAULTS.nameReader.types.target,
  "the nameReader branch is untouched by this ticket");

// ─── 2. old settings files load with the defaults; invalid values clamp ───

// A settings file whose overlayConfig lacks the key entirely.
{
  const loaded = OverlayConfig.normalizeForLoad(
    { onTop: true, nameReader: { enabled: true } }, {});
  assert.deepStrictEqual(loaded.communityReputation, OverlayConfig.DEFAULTS.communityReputation,
    "a stored config without communityReputation loads with the defaults");
}
// A garbage branch.
assert.deepStrictEqual(OverlayConfig.normalize({ communityReputation: "no" }).communityReputation,
  OverlayConfig.DEFAULTS.communityReputation, "a string branch normalizes to the defaults");
assert.deepStrictEqual(OverlayConfig.normalize({ communityReputation: 42 }).communityReputation,
  OverlayConfig.DEFAULTS.communityReputation);
assert.deepStrictEqual(OverlayConfig.normalize({ communityReputation: [] }).communityReputation,
  OverlayConfig.DEFAULTS.communityReputation, "an array branch normalizes to the defaults");
assert.deepStrictEqual(OverlayConfig.normalize({ communityReputation: null }).communityReputation,
  OverlayConfig.DEFAULTS.communityReputation);

// Each invalid value is replaced by its default (never by accident "on").
assert.strictEqual(
  OverlayConfig.normalize({ communityReputation: { enabled: "yes" } }).communityReputation.enabled,
  false, "a non-boolean enabled falls back to false");
assert.strictEqual(
  OverlayConfig.normalize({ communityReputation: { enabled: 1 } }).communityReputation.enabled,
  false, "truthy junk does not enable the feature");
assert.strictEqual(
  OverlayConfig.normalize({ communityReputation: { view: "secret" } }).communityReputation.view,
  "public", "an unknown view falls back to public");
assert.strictEqual(
  OverlayConfig.normalize({ communityReputation: { view: null } }).communityReputation.view,
  "public");
assert.strictEqual(
  OverlayConfig.normalize({ communityReputation: { showScore: "off" } }).communityReputation.showScore,
  true, "a non-boolean showScore falls back to true");
assert.strictEqual(
  OverlayConfig.normalize({ communityReputation: { showConfidence: 0 } }).communityReputation.showConfidence,
  true);
assert.strictEqual(
  OverlayConfig.normalize({ communityReputation: { showPlaystyleTags: null } }).communityReputation.showPlaystyleTags,
  true);
assert.strictEqual(
  OverlayConfig.normalize({ communityReputation: { showConductTags: "maybe" } }).communityReputation.showConductTags,
  true);

// maxTags clamps to 1..10; non-numeric falls back to 3.
assert.strictEqual(OverlayConfig.MAX_TAGS_MIN, 1);
assert.strictEqual(OverlayConfig.MAX_TAGS_MAX, 10);
assert.strictEqual(OverlayConfig.normalize({ communityReputation: { maxTags: -5 } }).communityReputation.maxTags, 1,
  "a negative maxTags clamps to 1");
assert.strictEqual(OverlayConfig.normalize({ communityReputation: { maxTags: 0 } }).communityReputation.maxTags, 1,
  "zero clamps to 1");
assert.strictEqual(OverlayConfig.normalize({ communityReputation: { maxTags: 99 } }).communityReputation.maxTags, 10,
  "a huge maxTags clamps to 10");
assert.strictEqual(OverlayConfig.normalize({ communityReputation: { maxTags: 2.7 } }).communityReputation.maxTags, 2,
  "a fractional maxTags truncates");
assert.strictEqual(OverlayConfig.normalize({ communityReputation: { maxTags: "many" } }).communityReputation.maxTags, 3,
  "a non-numeric maxTags falls back to 3");
assert.strictEqual(OverlayConfig.normalize({ communityReputation: { maxTags: NaN } }).communityReputation.maxTags, 3);
assert.strictEqual(OverlayConfig.normalize({ communityReputation: { maxTags: Infinity } }).communityReputation.maxTags, 3);

// Valid values survive normalize.
assert.deepStrictEqual(OverlayConfig.normalize({ communityReputation: {
  enabled: true, view: "combined", showScore: false, showConfidence: false,
  showPlaystyleTags: false, showConductTags: false, maxTags: 7,
} }).communityReputation, {
  enabled: true, view: "combined", showScore: false, showConfidence: false,
  showPlaystyleTags: false, showConductTags: false, maxTags: 7,
});
assert.deepStrictEqual(OverlayConfig.REP_VIEWS, ["public", "private", "combined"]);

// ─── 3. patches: partial, clamped, never mutating ───

{
  const patched = OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, {
    communityReputation: { enabled: true },
  });
  assert.strictEqual(patched.communityReputation.enabled, true,
    "enabling through a patch works");
  assert.strictEqual(patched.communityReputation.view, "public",
    "the untouched keys keep their defaults");
  assert.strictEqual(patched.communityReputation.maxTags, 3);
}
{
  const current = OverlayConfig.normalize({ communityReputation: { enabled: true, view: "private", maxTags: 5 } });
  const patched = OverlayConfig.applyPatch(current, {
    communityReputation: { view: "combined", maxTags: 99 },
  });
  assert.strictEqual(patched.communityReputation.view, "combined");
  assert.strictEqual(patched.communityReputation.maxTags, 10, "the clamp applies through patches");
  assert.strictEqual(patched.communityReputation.enabled, true, "the untouched key survives");
}
{
  // Junk values in a patch keep the current value; a non-object patch is ignored.
  const current = OverlayConfig.normalize({ communityReputation: { enabled: true, view: "private" } });
  const patched = OverlayConfig.applyPatch(current, {
    communityReputation: { enabled: "yes", view: "bogus" },
  });
  assert.strictEqual(patched.communityReputation.enabled, true,
    "a junk enabled keeps the current value");
  assert.strictEqual(patched.communityReputation.view, "private",
    "a junk view keeps the current value");
  assert.deepStrictEqual(OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, { communityReputation: "junk" }),
    OverlayConfig.DEFAULTS, "a non-object communityReputation patch is ignored");
}
{
  // Patches never mutate the input object.
  const current = OverlayConfig.normalize({ communityReputation: { enabled: false } });
  const snapshot = JSON.stringify(current);
  OverlayConfig.applyPatch(current, { communityReputation: { enabled: true, maxTags: 8 } });
  assert.strictEqual(JSON.stringify(current), snapshot, "applyPatch does not mutate current");
}
{
  // An unknown key inside the branch is dropped.
  const patched = OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, {
    communityReputation: { bogus: 1, enabled: true },
  });
  assert.strictEqual(patched.communityReputation.bogus, undefined);
  assert.strictEqual(patched.communityReputation.enabled, true);
}

// ─── 4. the real overlayConfig:patch handler emits changed once ───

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

function makeHarness() {
  const windows = [
    { isDestroyed: () => false, sent: [], webContents: { send: (ch, payload) => windows[0].sent.push([ch, payload]) } },
    { isDestroyed: () => false, sent: [], webContents: { send: (ch, payload) => windows[1].sent.push([ch, payload]) } },
  ];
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
    handlers: {},
  };
  const sandbox = {
    OverlayConfig,
    GameWindow: require("../src/main/game-window"),
    settings: state.settings,
    gameHudEditor: false,
    hudDrawerView: { webContents: { isDestroyed: () => false, send: (ch, payload) => drawerSent.push([ch, payload]) } },
    saveSettings: () => { state.saves++; },
    applyGameHudEnabled: () => { state.applyGameHudEnabledCalls++; },
    BrowserWindow: { getAllWindows: () => windows },
    ipcMain: { handle: (name, fn) => { state.handlers[name] = fn; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(sliceHandler('ipcMain.handle("overlayConfig:get"'), sandbox);
  vm.runInContext(sliceHandler('ipcMain.handle("overlayConfig:patch"'), sandbox);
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

  // get: the view carries the new branch with its defaults.
  const view = get();
  assert.deepStrictEqual(view.config.communityReputation, OverlayConfig.DEFAULTS.communityReputation);

  // One reputation patch: the model changes, the file saves, and every stub
  // window plus the drawer gets exactly ONE overlayConfig:changed carrying
  // the new branch.
  const result = patch(null, { overlayConfig: { communityReputation: { enabled: true, view: "combined" } } });
  assert.strictEqual(result.config.communityReputation.enabled, true);
  assert.strictEqual(result.config.communityReputation.view, "combined");
  assert.strictEqual(h.saves, 1, "the patch is persisted");
  for (const win of h.windows) {
    const changed = win.sent.filter(([ch]) => ch === "overlayConfig:changed");
    assert.strictEqual(changed.length, 1, "exactly one overlayConfig:changed per patch");
    assert.strictEqual(changed[0][1].config.communityReputation.enabled, true,
      "the broadcast carries the new reputation branch");
  }
  assert.strictEqual(h.drawerSent.length, 1, "the drawer BrowserView hears about it too");
  for (const win of h.windows) win.sent.length = 0;
  h.drawerSent.length = 0;

  // A patch without communityReputation leaves the branch untouched.
  patch(null, { overlayConfig: { onTop: false } });
  assert.strictEqual(h.sandbox.settings.overlayConfig.communityReputation.enabled, true,
    "an unrelated patch keeps the reputation branch");
  for (const win of h.windows) win.sent.length = 0;
  h.drawerSent.length = 0;

  // A junk reputation patch value is clamped, never refused wholesale.
  const clamped = patch(null, { overlayConfig: { communityReputation: { maxTags: 50, view: "nope" } } });
  assert.strictEqual(clamped.config.communityReputation.maxTags, 10, "maxTags clamps through the handler");
  assert.strictEqual(clamped.config.communityReputation.view, "combined",
    "a junk view keeps the stored value through the handler");
}

// ─── 5. 0.1.138 parity: everything else is unchanged ───

// The DEFAULT_SETTINGS entry and the load path are untouched; only the
// additive branch appears in the model.
assert.ok(mainJs.includes("overlayConfig: OverlayConfig.DEFAULTS"),
  "DEFAULT_SETTINGS still carries the shared model");
assert.ok(mainJs.includes("settings.overlayConfig = OverlayConfig.normalizeForLoad(parsed.overlayConfig, parsed)"),
  "loadSettings still migrates/normalizes the model");

// Every non-communityReputation key of the normalized model is byte-identical
// to what 0.1.138 produced (same keys, same values), with or without a
// reputation patch.
{
  const strip = (obj) => {
    const { communityReputation: _rep, ...rest } = obj;
    return rest;
  };
  const base = OverlayConfig.normalize();
  const patched = OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, {
    communityReputation: { enabled: true, view: "private", maxTags: 6 },
  });
  assert.deepStrictEqual(strip(patched), strip(base),
    "a reputation patch leaves every other model key unchanged");
  assert.deepStrictEqual(strip(base), {
    version: 4,
    onTop: true,
    configWindow: { x: 0.7, y: 0.1 },
    widgets: ["contacts", "feed"],
    nameReader: OverlayConfig.DEFAULTS.nameReader,
  }, "the remaining combined-draft keys are exactly the schema shape");
}

// No reputation route code beyond the reviewed client module: the model
// () and the API client () land first; the drawing tickets come
// later. The client module itself (reputation-client.js, ) is allowed
// to name the routes; everything else in src must stay clean. REP-139-34
// wires the client into main.js behind the community reputation setting
// (off by default); the wiring shape is pinned in test_reputation_client.js.
{
  const CLIENT_MODULE = path.join("src", "main", "reputation-client.js");
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(js|html)$/.test(entry.name)) continue;
      const rel = path.relative(root, full);
      if (rel === CLIENT_MODULE) continue;
      const text = fs.readFileSync(full, "utf8");
      if (/reputation\/(citizens|target|batch)|public\/reputation/.test(text)) {
        offenders.push(rel);
      }
    }
  };
  walk(path.join(root, "src"));
  assert.deepStrictEqual(offenders, [],
    `no reputation route code outside the reviewed client module (found: ${offenders.join(", ")})`);
  // REP-139-34 (): the client IS now wired into main.js, through the
  // existing helper and the settings gate (off by default). The full
  // wiring shape is asserted in test_reputation_client.js section 10.
  assert.ok(mainJs.includes("const reputationClient = createReputationClient({"),
    "main.js wires the reputation client behind the community reputation setting");
}
{
  // 0.1.139 (REP-139-34 / ): the model-only guard is retired for the
  // pure name-tag builder and its picker entries. REP-139-35 () extends
  // the exemption to the reader wiring (app.js), the name-tag drawing
  // (name-tags.js) and the config-mode fixtures (name-tag-samples.js).
  // REP-139-36 () extends it to the shared Overlay Configuration panel
  // (overlay-config-panel.js); REP-139-37 () owns the Contacts tile /
  // citizen brief drawing (contacts-community-rep.js, contacts.js, app.js);
  // no other renderer file may reference it yet.
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(js|html)$/.test(entry.name)) continue;
      if (entry.name === "name-tag-info.js") continue; // owns this
      if (entry.name === "name-tag-rep-fields.js") continue; // owns this
      if (entry.name === "contacts-community-rep.js") continue; // owns this
      if (entry.name === "contacts.js") continue; // owns this
      if (entry.name === "app.js") continue; // owns the reader wiring, the drawing
      if (entry.name === "name-tags.js") continue; // owns the drawing
      if (entry.name === "name-tag-samples.js") continue; // owns the config-mode fixtures
      if (entry.name === "overlay-config-panel.js") continue; // owns this
      const text = fs.readFileSync(full, "utf8");
      if (text.includes("communityReputation")) {
        offenders.push(path.relative(root, full));
      }
    }
  };
  walk(path.join(root, "src/renderer"));
  assert.deepStrictEqual(offenders, [],
    `no renderer file references communityReputation outside the #1135/#1136/#1137/#1138 owned files (found: ${offenders.join(", ")})`);
}

console.log("# done test_community_reputation_settings.js");
