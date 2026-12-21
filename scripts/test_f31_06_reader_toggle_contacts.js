// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// [F31-06] Toggling the name reader from the Data Streams pop-out (a settings
// broadcast) must NOT open or focus the Contacts / main Overlay window, while
// an explicit user toggle from the contacts/search UI may still open it.

// These are behavioural tests: they load the real renderer `setScanner()` and
// the real main-process `hud:set-enabled` handler and assert on what each does,
// not on the source text containing a particular string.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const appSrc = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
const mainSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");

function stubElement() {
  return {
    id: "", hidden: false, value: "", title: "", style: {}, dataset: {},
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, remove() {}, appendChild() {}, removeChild() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    getBoundingClientRect() { return { x: 0, y: 0, width: 0, height: 0 }; },
  };
}

// Load the real app.js as the hidden reader host, with a mock `native` that
// records setHudEnabled() calls. init() runs on load and reaches the reader-host
// early return once sign-in confirms reader access.
function loadReaderHost() {
  const calls = { setHudEnabled: [], reportReaderHostState: [], setSettings: 0 };
  const baseSettings = {
    scannerEnabled: true,
    captureSourceId: "screen:primary",
    scanIntervalMs: 1000,
    includeGlobalChatTags: true,
    includeGlobalChatContacts: true,
    readerDebug: false,
    contactsAutoOpen: true,
  };
  const native = {
    appendLog: async () => {},
    getSettings: async () => ({ ...baseSettings }),
    setSettings: async (patch) => { calls.setSettings += 1; return { ...baseSettings, ...patch }; },
    onSettings: () => {},
    navcomStatus: async () => ({ signedIn: true }),
    reportReaderHostState: async (p) => { calls.reportReaderHostState.push(p); },
    setHudEnabled: async (enabled, opts) => { calls.setHudEnabled.push({ enabled, opts }); return true; },
    updateHud: async () => {},
  };
  const SentryApi = {
    applySettings: () => {},
    setSignedIn: () => {},
    me: async () => ({}),
    readerAvailable: () => true,
    isConfirmedCitizen: () => false,
    isFinalized: () => true,
    avatar: () => "",
  };
  const NameReader = {
    start: async () => {},
    stop: async () => {},
    isRunning: () => false,
    updateOptions: () => {},
  };
  const ctx = {
    window: {
      sentryOverlay: native,
      location: { search: "?readerHost=1", href: "http://localhost/reader.html?readerHost=1" },
      addEventListener: () => {}, removeEventListener: () => {},
      open: () => null, postMessage: () => {},
      SentryApi,
    },
    document: {
      getElementById: () => null,
      createElement: () => stubElement(),
      querySelector: () => null, querySelectorAll: () => [],
      addEventListener: () => {},
      body: stubElement(),
    },
    SentryApi, NameReader, BriefFields: { defaults: () => [] },
    console,
    setTimeout: () => 0, clearTimeout: () => {},
    setInterval: () => 0, clearInterval: () => {},
    Date, Math, JSON, Promise, Set, Map, URLSearchParams,
    navigator: { mediaDevices: {} },
  };
  vm.createContext(ctx);
  vm.runInContext(appSrc, ctx, { filename: "app.js" });
  assert.strictEqual(typeof ctx.setScanner, "function", "setScanner is callable");
  return { ctx, calls };
}

async function waitReady(calls, ms = 3000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (calls.reportReaderHostState.some((p) => p && p.allowed === true)) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error("reader host never confirmed readerAllowed");
}

// Execute the REAL main.js `hud:set-enabled` handler decision with mocked
// createContactsWindow/settings. (OPT-138-15: the old full-screen name-tag
// window is retired; the handler only keeps the contacts auto-open path.)
function mainHandler() {
  const marker = 'ipcMain.handle("hud:set-enabled", (_event, enabled, opts) => {';
  const mi = mainSrc.indexOf(marker);
  assert.ok(mi >= 0, "hud:set-enabled handler present");
  const bodyStart = mi + marker.length;
  // The marker already includes the opening brace of the arrow body, so start
  // the balance counter at 1 and stop when it returns to 0.
  let depth = 1, bodyEnd = -1;
  for (let i = bodyStart; i < mainSrc.length; i += 1) {
    if (mainSrc[i] === "{") depth += 1;
    else if (mainSrc[i] === "}") { depth -= 1; if (depth === 0) { bodyEnd = i; break; } }
  }
  assert.ok(bodyEnd > bodyStart, "extracted handler body");
  const body = mainSrc.slice(bodyStart, bodyEnd);
  return new Function(
    "_event", "enabled", "opts", "createContactsWindow", "settings",
    body,
  );
}

(async () => {
  // ---- renderer: setScanner openContacts for each toggle source ----
  const { ctx, calls } = loadReaderHost();
  await waitReady(calls);

  // The launch resume already ran setScanner(true, {fromRemote:true, resume:true});
  // it must not have asked for the Contacts window to open.
  const resumeCalls = calls.setHudEnabled.filter((c) => c.enabled === true);
  assert.ok(resumeCalls.length >= 1, "launch resume enabled the HUD");
  for (const c of resumeCalls) {
    assert.strictEqual(c.opts.openContacts, false, "launch resume does not open Contacts");
  }

  // Case 1: Data Streams pop-out -> settings broadcast -> setScanner(fromRemote).
  calls.setHudEnabled.length = 0;
  await ctx.setScanner(true, { fromRemote: true });
  assert.strictEqual(calls.setHudEnabled.length, 1, "pop-out toggle reaches setHudEnabled once");
  assert.strictEqual(calls.setHudEnabled[0].opts.openContacts, false,
    "toggle from the Data Streams pop-out must not open Contacts");

  // Case 2: explicit user toggle from the contacts/search UI (no opts).
  calls.setHudEnabled.length = 0;
  await ctx.setScanner(true);
  assert.strictEqual(calls.setHudEnabled.length, 1, "explicit toggle reaches setHudEnabled once");
  assert.strictEqual(calls.setHudEnabled[0].opts.openContacts, true,
    "explicit UI toggle still opens Contacts");

  // ---- main: the hud:set-enabled handler decides on the flag + setting ----
  const handler = mainHandler();
  const run = (enabled, opts, autoOpen) => {
    let contacts = 0;
    handler(null, enabled, opts,
      () => { contacts += 1; },
      { contactsAutoOpen: autoOpen });
    return { contacts };
  };

  assert.strictEqual(run(true, { openContacts: false }, true).contacts, 0,
    "openContacts:false never shows the Contacts window (auto-open on)");
  assert.strictEqual(run(true, { openContacts: true }, true).contacts, 1,
    "openContacts:true + auto-open shows the Contacts window");
  assert.strictEqual(run(true, { openContacts: true }, false).contacts, 0,
    "auto-open off: no window even on an explicit toggle");
  assert.strictEqual(run(true, {}, true).contacts, 1,
    "handler default still honours an explicit open request");

  console.log("f31-06 reader toggle contacts tests passed");
  console.log("# done test_f31_06_reader_toggle_contacts.js");
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
