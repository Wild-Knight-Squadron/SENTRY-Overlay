// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// BUG-138-06 (): the Data Flow pop-out (and the sub-group pop-out) run
// with sandbox: true. A sandboxed preload cannot require local files, so the
// old preload.js `require("./preload-shared")` failed and window.sentryOverlay
// was undefined in the pop-out: it showed defaults and no shares instead of the
// user's current settings, and live sync was dead.

// This test proves:
// 1. preload.js loads cleanly under a sandboxed scope (local require throws
// "module not found") and exposes window.sentryOverlay with getSettings /
// setSettings / onSettings.
// 2. preload.js's API surface matches preload-shared.js exactly (no drift).
// 3. Pop-out hydration: with the bridge present the Data view state equals the
// embedded view's (fixture settings + shares); with the bridge missing it
// stays at defaults (the bug's mechanism).
// 4. Live sync both ways via the settings:changed broadcast and setSettings.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const Module = require("module");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const PRELOAD = path.join(root, "src", "main", "preload.js");

// ---- 1. preload.js loads under a sandboxed scope -------------------------
// A sandboxed preload can only require "electron"; any local require throws
// "module not found". process.sandboxed is true.
{
  let exposed = null;
  const fakeElectron = {
    contextBridge: { exposeInMainWorld: (_name, obj) => { exposed = obj; } },
    ipcRenderer: { invoke: () => Promise.resolve(null), on: () => {}, removeListener: () => {} },
  };
  const sandboxRequire = (request) => {
    if (request === "electron") return fakeElectron;
    // Sandboxed preloads cannot resolve local files.
    const err = new Error(`module not found: ${request}`);
    err.code = "MODULE_NOT_FOUND";
    throw err;
  };
  const src = read("src/main/preload.js");
  const prevSandboxed = process.sandboxed;
  process.sandboxed = true;
  try {
    const fn = new vm.Script(`(function(require, module, exports, process, __filename, __dirname){ ${src} })`)
      .runInNewContext({});
    // Run with the sandboxed require + a process that reports sandboxed.
    fn(sandboxRequire, { exports: {} }, {}, { sandboxed: true, platform: "win32" }, PRELOAD, path.dirname(PRELOAD));
  } finally {
    process.sandboxed = prevSandboxed;
  }
  assert.ok(exposed, "sandboxed preload exposes window.sentryOverlay");
  assert.strictEqual(typeof exposed.getSettings, "function", "getSettings exposed");
  assert.strictEqual(typeof exposed.setSettings, "function", "setSettings exposed");
  assert.strictEqual(typeof exposed.onSettings, "function", "onSettings exposed");
  assert.strictEqual(exposed.installType, "", "sandboxed install-type guard returns empty");
  assert.strictEqual(exposed.hudAttachSupported, true, "win32 hudAttachSupported");
  // The pop-out IPC channels the Data view needs must be present.
  assert.strictEqual(typeof exposed.openDataFlowPopout, "function");
  assert.strictEqual(typeof exposed.dockDataFlow, "function");
  assert.strictEqual(typeof exposed.dataFlowPopoutOpen, "function");
}

// The source must not carry an unguarded local require (the sandbox breaker).
{
  const src = read("src/main/preload.js");
  // Only "electron" and the install-type require (guarded by process.sandboxed)
  // are allowed. A bare top-level require("./preload-shared") is the bug.
  assert.ok(!/require\(\s*"\.\/preload-shared"\s*\)/.test(src), "no local preload-shared require");
  const localRequires = src.match(/require\(\s*"\.\/[^"]+"\s*\)/g) || [];
  for (const r of localRequires) {
    assert.ok(/require\("\.\/install-type"\)/.test(r) || r === 'require("./install-type")',
      `only install-type may be required locally, saw ${r}`);
  }
  // The install-type require must sit behind a process.sandboxed guard.
  assert.ok(/process\.sandboxed/.test(src), "install-type require guarded by process.sandboxed");
}

// ---- 2. preload.js API surface matches preload-shared.js (drift guard) ----
{
  function loadInline(sandboxed) {
    let exposed = null;
    const fakeElectron = {
      contextBridge: { exposeInMainWorld: (_n, obj) => { exposed = obj; } },
      ipcRenderer: { invoke: () => Promise.resolve(null), on: () => {}, removeListener: () => {} },
    };
    const origLoad = Module._load;
    Module._load = function (request) {
      if (request === "electron") return fakeElectron;
      if (request === "./install-type") return { detectInstallType: () => "", updateApplySupported: () => false };
      return origLoad.apply(this, arguments);
    };
    const prev = process.sandboxed;
    process.sandboxed = sandboxed;
    try {
      const m = new Module(PRELOAD, null);
      m.filename = PRELOAD;
      m.paths = Module._nodeModulePaths(path.dirname(PRELOAD));
      m._compile(read("src/main/preload.js"), PRELOAD);
    } finally {
      process.sandboxed = prev;
      Module._load = origLoad;
    }
    return exposed;
  }
  const shared = require("../src/main/preload-shared").createSentryOverlayApi(
    { invoke: () => null, on: () => {}, removeListener: () => {} });
  const inline = loadInline(true);
  assert.deepStrictEqual(Object.keys(inline).sort(), Object.keys(shared).sort(),
    "preload.js and preload-shared.js expose the same API surface");
}

// ---- Data view harness ----------------------------------------------------
// Build a stub document/window so data-view.js's boot() and wiring run, then
// drive hydration / live sync. Fixture data is fictional (SynthPilotA/B,
// Synth001, org SYNTHORG); no player data, IPs or hostnames.
function makeStubEl(id) {
  const listeners = {};
  const el = {
    id,
    innerHTML: "", textContent: "", hidden: false, checked: false, value: "",
    disabled: false, indeterminate: false, scrollTop: 0, offsetWidth: 0,
    dataset: {},
    style: { getPropertyValue: () => "", setProperty: () => {} },
    classList: {
      _set: new Set(),
      toggle(name, on) { if (on === undefined) { this._set.has(name) ? this._set.delete(name) : this._set.add(name); } else if (on) this._set.add(name); else this._set.delete(name); },
      add(name) { this._set.add(name); },
      remove(name) { this._set.delete(name); },
      contains(name) { return this._set.has(name); },
    },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    fire(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev || { target: el, preventDefault() {}, stopPropagation() {} })); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getAttribute() { return null; },
    setAttribute() {},
    closest() { return null; },
    _listeners: listeners,
  };
  return el;
}

function makeDom() {
  const els = {};
  const document = {
    hidden: false,
    body: makeStubEl("body"),
    getElementById(id) { return els[id] || (els[id] = makeStubEl(id)); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    createElement(tag) { return makeStubEl(tag); },
  };
  return { document, els };
}

// Fixture settings: non-default toggles, signed in, org mapping.
const FIXTURE_SETTINGS = {
  signedIn: true,
  intelStreamEnabled: true,
  streamsShowOnlyActive: false,
  groupSharersByOrg: true,
  showAllShardInputs: true,
  sharersOnlineOnly: true,
  dataViewMode: "all",
  sharerOrgs: { synthpilota: ["SYNTHORG"], synthpilotb: ["SYNTHORG"] },
};

// Fixture presence: me SynthPilotA, shares from SynthPilotB / Synth001, org SYNTHORG.
const FIXTURE_PRESENCE = {
  me: { handle: "SynthPilotA" },
  sources: [
    { handle: "SynthPilotB", label: "SynthPilotB", via: "citizen", overlay_active: true, same_shard: true, you_subscribed: true, online: true },
    { handle: "Synth001", label: "Synth001", via: "citizen", overlay_active: true, same_shard: false, you_subscribed: true, online: true },
  ],
  destinations: [
    { handle: "SynthPilotB", label: "SynthPilotB", entity_type: "citizen", overlay_active: true, same_shard: true, allowed: true },
    { handle: "Synth001", label: "Synth001", entity_type: "citizen", overlay_active: false, same_shard: true, allowed: true },
  ],
};

function loadDataView({ bridge, settings, presence }) {
  const { document, els } = makeDom();
  // Fake bridge backed by a settings store + presence stub.
  let store = JSON.parse(JSON.stringify(settings || FIXTURE_SETTINGS));
  let settingsListener = null;
  const setSettingsCalls = [];
  const fakeBridge = {
    getSettings: async () => JSON.parse(JSON.stringify(store)),
    setSettings: async (patch) => { setSettingsCalls.push(patch); store = { ...store, ...patch }; return JSON.parse(JSON.stringify(store)); },
    onSettings: (handler) => { settingsListener = handler; return () => { settingsListener = null; }; },
    dataStatus: async () => ({ me: { shard: "SYNTHSHARD" } }),
    listContacts: async () => [],
    openSettings: () => {},
    openDataFlowPopout: () => {},
    dockDataFlow: () => {},
    dataFlowPopoutOpen: async () => false,
    close: () => {},
    closeIntelStreams: () => {},
  };
  const SentryApi = {
    applySettings: () => {},
    intelStreamPresence: async () => JSON.parse(JSON.stringify(presence || FIXTURE_PRESENCE)),
    intelStreamShareHistory: async () => [],
    intelStreamSubscribe: async () => null,
    intelStreamAllow: async () => null,
  };
  const window = {
    sentryOverlay: bridge === false ? undefined : fakeBridge,
    SentryApi,
    localStorage: { getItem: () => null, setItem: () => {} },
    requestAnimationFrame: (fn) => { fn(); return 0; },
    confirm: () => true,
    innerWidth: 1200,
    innerHeight: 800,
    close: () => {},
  };
  const sandbox = {
    window, document, SentryApi,
    console,
    setTimeout: (fn) => { fn(); return 0; },
    setInterval: () => 0,
    clearTimeout: () => {},
    clearInterval: () => {},
    requestAnimationFrame: window.requestAnimationFrame,
    navigator: { clipboard: { writeText: async () => {} } },
    CSS: { escape: (s) => s },
    Date,
    JSON,
    Promise,
    Object,
    Array,
    Math,
    Set,
    Map,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    require: (p) => require(path.join(root, "src", "renderer", p)),
    module: { exports: {} },
  };
  sandbox.window.localStorage = sandbox.localStorage;
  // SPLIT-07J / : intel-streams.html loads data-view-popovers.js before
  // data-view.js as classic scripts in one global scope. Mirror that here so
  // bare hasOptions/popSections/closePop/... bindings resolve during boot().
  const popsSrc = read("src/renderer/data-view-popovers.js");
  const src = read("src/renderer/data-view.js");
  const fn = new vm.Script(`(function(require, module, exports, window, document, SentryApi, navigator, CSS, setInterval, setTimeout, requestAnimationFrame){ ${popsSrc}\n${src} })`).runInNewContext({});
  fn(sandbox.require, sandbox.module, sandbox.module.exports, window, document, SentryApi,
     sandbox.navigator, sandbox.CSS, sandbox.setInterval, sandbox.setTimeout, sandbox.requestAnimationFrame);
  // Expose the harness handles for the test.
  return {
    state: sandbox.module.exports.state,
    els,
    setSettingsCalls,
    pushSettings: (next) => { if (settingsListener) settingsListener(next); },
    store: () => store,
    setStore: (s) => { store = s; },
  };
}

// ---- 3. Pop-out hydration -------------------------------------------------
// With the bridge present, the Data view (pop-out) hydrates to the user's
// current settings + shares, matching the embedded view.
const settle = () => new Promise((r) => setImmediate(r));
const hydration = (async () => {
  const h = loadDataView({ bridge: true });
  // boot() runs synchronously up to the first await; let microtasks settle.
  await settle(); await settle();
    // settings hydrated from the bridge
    assert.strictEqual(h.state.settings.signedIn, true, "signedIn hydrated");
    assert.strictEqual(h.state.settings.intelStreamEnabled, true, "intelStreamEnabled hydrated");
    assert.strictEqual(h.state.settings.groupSharersByOrg, true, "groupSharersByOrg hydrated");
    assert.strictEqual(h.state.settings.showAllShardInputs, true, "showAllShardInputs hydrated");
    assert.strictEqual(h.state.settings.sharersOnlineOnly, true, "sharersOnlineOnly hydrated");
    // sharerOrgs hydrated (org learning may add keys, so check the fixture ones survive).
  assert.deepStrictEqual(h.state.settings.sharerOrgs.synthpilota, ["SYNTHORG"], "sharerOrgs SynthPilotA hydrated");
  assert.deepStrictEqual(h.state.settings.sharerOrgs.synthpilotb, ["SYNTHORG"], "sharerOrgs SynthPilotB hydrated");
  // presence/shares hydrated from SentryApi (SynthPilotB / Synth001, SYNTHORG)
  assert.strictEqual(h.state.presence.me.handle, "SynthPilotA", "me handle");
  const srcHandles = (h.state.presence.sources || []).map((s) => s.handle).sort().join(",");
  assert.strictEqual(srcHandles, "Synth001,SynthPilotB", "shares from SynthPilotB / Synth001");
  const destHandles = (h.state.presence.destinations || []).map((d) => d.handle).sort().join(",");
  assert.strictEqual(destHandles, "Synth001,SynthPilotB", "sharing destinations present");

  // ---- 4. Live sync: broadcast into the pop-out ----
  const next = JSON.parse(JSON.stringify(FIXTURE_SETTINGS));
  next.groupSharersByOrg = false;
  next.showAllShardInputs = false;
  h.pushSettings(next);
  assert.strictEqual(h.state.settings.groupSharersByOrg, false, "settings:changed updates the pop-out");
  assert.strictEqual(h.state.settings.showAllShardInputs, false, "settings:changed updates the pop-out");

  // ---- Live sync: a change made in the pop-out is saved + reaches store ----
  // Fire the df-group-org change handler (wired in boot) to turn grouping on.
  const orgBox = h.els["df-group-org"];
  orgBox.checked = true;
  orgBox.fire("change", { target: orgBox });
  await settle(); await settle();
  assert.ok(h.setSettingsCalls.some((p) => p && p.groupSharersByOrg === true),
    "persist() calls setSettings with the change");
  assert.strictEqual(h.store().groupSharersByOrg, true, "change saved to the settings store");
  assert.strictEqual(h.state.settings.groupSharersByOrg, true, "state reflects the saved change");

  // Without the bridge (the bug), the view stays at defaults and does not hydrate.
  const h2 = loadDataView({ bridge: false });
  await settle(); await settle();
  assert.strictEqual(h2.state.settings.signedIn, false, "no bridge -> stays default (signedIn false)");
  assert.strictEqual(h2.state.settings.intelStreamEnabled, false, "no bridge -> stays default (sharing off)");
  assert.strictEqual(h2.state.presence.sources.length, 0, "no bridge -> no shares");
  assert.strictEqual(h2.state.presence.destinations.length, 0, "no bridge -> no destinations");
})()
  .then(() => {
    console.log("data-flow pop-out sandbox preload + hydration tests passed");
    console.log("# done test_data_flow_popout_sandbox.js");
  })
  .catch((err) => { console.error(err); process.exit(1); });
