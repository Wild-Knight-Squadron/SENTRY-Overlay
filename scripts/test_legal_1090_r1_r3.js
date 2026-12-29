// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Legal R1-R3 (0.1.138):
// R1. Sign-out / revoke in the reader host clears the on-screen name tags
// (updateHud({ tags: [] })) and empties the org record session cache.
// R2. docs/USAGE.md no longer says "Unauthenticated tags show handle + main
// org only" and states sign-in is required for intel/reputation tags and
// nothing on a tag is sent anywhere; docs/EAC-AND-TOS.md notes tags draw
// in the in-game overlay window.
// R3. Org activity lines name their org ("SYNTHORG: Piracy") and are neutral.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const appSrc = fs.readFileSync(path.join(root, "src", "renderer", "app.js"), "utf8");
// SPLIT-07G (): the HUD lookup pipeline lives in its own file now, so
// the reader-host sandbox loads both scripts, pipeline first (HTML order).
const pipeSrc = fs.readFileSync(path.join(root, "src", "renderer", "hud-lookup-pipeline.js"), "utf8");
const NameTagInfo = require(path.join(root, "src", "renderer", "name-tag-info.js"));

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

function loadReaderHost(opts = {}) {
  const calls = { updateHud: [], stops: 0, reportReaderHostState: [], settingsCb: null, clearedTimers: 0 };
  const timers = new Map();
  let nextTimerId = 1;
  const auth = { signedIn: true, allowed: true };
  const baseSettings = {
    scannerEnabled: true,
    captureSourceId: "screen:primary",
    scanIntervalMs: 1000,
    includeGlobalChatTags: true,
    includeGlobalChatContacts: true,
    contactsAutoOpen: true,
  };
  const native = {
    appendLog: async () => {},
    getSettings: async () => ({ ...baseSettings }),
    setSettings: async (patch) => ({ ...baseSettings, ...patch }),
    onSettings: (cb) => { calls.settingsCb = cb; },
    navcomStatus: async () => ({ signedIn: auth.signedIn }),
    reportReaderHostState: async (p) => { calls.reportReaderHostState.push(p); },
    setHudEnabled: async () => true,
    updateHud: async (p) => { calls.updateHud.push(p); },
  };
  const SentryApi = {
    applySettings: () => {},
    setSignedIn: () => {},
    me: async () => ({}),
    readerAvailable: () => auth.allowed,
    isConfirmedCitizen: (b) => Boolean(b && b.profile && b.profile.citizen_record),
    isFinalized: () => true,
    citizen: opts.citizen || (async () => ({ profile: null })),
    org: opts.org || (async () => ({})),
    mainMembership: () => null,
    isBusy: () => false,
    avatar: () => "",
  };
  const NameReader = {
    start: async () => {},
    stop: async () => { calls.stops += 1; },
    isRunning: () => true,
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
    SentryApi, NameReader, NameTagInfo, IntelTags: { combinedTagLabels: () => [] }, NameTagType: { classifyTag: () => "unknown" }, BriefFields: { defaults: () => [] },
    console,
    setTimeout: (fn) => { const id = nextTimerId++; timers.set(id, fn); return id; },
    clearTimeout: (id) => { if (timers.delete(id)) calls.clearedTimers += 1; },
    setInterval: () => 0, clearInterval: () => {},
    Date, Math, JSON, Promise, Set, Map, URLSearchParams,
    navigator: { mediaDevices: {} },
  };
  vm.createContext(ctx);
  vm.runInContext(pipeSrc, ctx, { filename: "hud-lookup-pipeline.js" });
  vm.runInContext(appSrc, ctx, { filename: "app.js" });
  assert.strictEqual(typeof ctx.syncNavcom, "function", "syncNavcom is callable");
  return { ctx, calls, auth, timers };
}

const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 30; i += 1) await tick(); }

function seedCache(ctx) {
  vm.runInContext('state.orgRecordCache = new Map([["SYNTHORG", { at: Date.now(), record: { activities: ["Piracy"] } }]]);', ctx);
}
function cacheSize(ctx) {
  return vm.runInContext("state.orgRecordCache ? state.orgRecordCache.size : 0", ctx);
}
function clearedTags(calls) {
  return calls.updateHud.filter((p) => p && Array.isArray(p.tags) && p.tags.length === 0).length;
}

(async () => {
  // ---- R1: sign-out clears on-screen tags and the org record cache ----
  {
    const { ctx, calls, auth } = loadReaderHost();
    await settle();
    seedCache(ctx);
    assert.strictEqual(cacheSize(ctx), 1, "org record cache seeded while signed in");
    calls.updateHud.length = 0;

    // Still signed in and allowed: a re-sync must NOT wipe tags or cache.
    await ctx.syncNavcom();
    assert.strictEqual(cacheSize(ctx), 1, "signed-in re-sync keeps the org record cache");
    assert.strictEqual(clearedTags(calls), 0, "signed-in re-sync does not clear tags");

    auth.signedIn = false;
    auth.allowed = false;
    await ctx.syncNavcom();
    await settle();
    assert.ok(calls.stops >= 1, "sign-out stops the running reader");
    assert.ok(clearedTags(calls) >= 1, "sign-out clears the on-screen tags");
    assert.strictEqual(cacheSize(ctx), 0, "sign-out clears the org record cache");
  }

  // ---- R1: revoke (still signed in, reader no longer allowed) ----
  {
    const { ctx, calls, auth } = loadReaderHost();
    await settle();
    seedCache(ctx);
    calls.updateHud.length = 0;
    auth.allowed = false;
    await ctx.syncNavcom();
    await settle();
    assert.ok(clearedTags(calls) >= 1, "revoke clears the on-screen tags");
    assert.strictEqual(cacheSize(ctx), 0, "revoke clears the org record cache");
  }

  // ---- R2: docs ----
  {
    const usage = fs.readFileSync(path.join(root, "docs", "USAGE.md"), "utf8");
    assert.ok(!/Unauthenticated tags show/.test(usage), "USAGE.md drops the stale unauthenticated-tags line");
    assert.ok(/intel tags and reputation on a tag need that sign-in/i.test(usage), "USAGE.md says sign-in is required for intel/reputation tags");
    assert.ok(/Nothing shown on a tag is sent anywhere/.test(usage), "USAGE.md says nothing on a tag is sent anywhere");
    const html = fs.readFileSync(path.join(root, "src", "renderer", "settings.html"), "utf8");
    assert.ok(!/Unauthenticated tags show/.test(html), "Settings hint drops the stale unauthenticated-tags line");
    const eac = fs.readFileSync(path.join(root, "docs", "EAC-AND-TOS.md"), "utf8");
    assert.ok(/Name tags[^\n]*drawn in the in-game overlay window/.test(eac), "EAC-AND-TOS.md notes tags draw in the in-game overlay window");
  }

  // ---- R3: org activity lines name the org and are neutral ----
  {
    const out = NameTagInfo.buildInfo({
      orgRecords: {
        SYNTHORG: { activities: ["Piracy", "Medical"] },
        SYNTHAUX1: { activities: ["Smuggling"] },
      },
      fields: ["orgActivities"],
    });
    assert.deepStrictEqual(out.map((l) => l.text), ["SYNTHORG: Piracy", "SYNTHORG: Medical", "SYNTHAUX1: Smuggling"]);
    assert.ok(out.every((l) => l.tone === "neutral"), "org activity lines are neutral, never red bad");
  }

  // ---- R1 MF1: in-flight lookup sign-out race, briefCache clear, redraw timer cancel ----
  {
    let releaseLookup = null;
    const lookupStarted = new Promise((r) => {
      releaseLookup = r;
    });
    let resolveCitizen = null;
    const { ctx, calls, auth, timers } = loadReaderHost({
      citizen: () => new Promise((resolve) => {
        resolveCitizen = resolve;
        releaseLookup();
      }),
    });
    await settle();
    vm.runInContext('state.briefCache.set("otherpilot", { profile: { handle: "OtherPilot", citizen_record: "#2" } });', ctx);
    seedCache(ctx);
    assert.strictEqual(vm.runInContext("state.briefCache.size", ctx), 1, "briefCache seeded while signed in");
    calls.updateHud.length = 0;

    // Start an in-flight HUD pass that suspends on SentryApi.citizen(...)
    const inFlight = ctx.applyHudPassInner([{ handle: "SynthPilot", x: 100, y: 100, w: 80, h: 20 }]);
    await lookupStarted;

    // Schedule a pending org-records redraw timer as well
    ctx.scheduleOrgRecordsRedraw([{ handle: "SynthPilot", orgSids: ["SYNTHORG"] }]);
    assert.ok(timers.size >= 1, "org-records redraw timer scheduled while signed in");

    // Sign out while the citizen lookup is still in flight
    auth.signedIn = false;
    auth.allowed = false;
    await ctx.syncNavcom();
    await settle();

    assert.strictEqual(vm.runInContext("state.briefCache.size", ctx), 0, "sign-out clears briefCache");
    assert.strictEqual(cacheSize(ctx), 0, "sign-out clears orgRecordCache");
    assert.ok(calls.clearedTimers >= 1 && timers.size === 0, "sign-out cancels pending org-records redraw timer");
    assert.ok(clearedTags(calls) >= 1, "sign-out clears HUD tags");

    // Now resolve the suspended lookup and let the stale pass finish
    calls.updateHud.length = 0;
    resolveCitizen({ profile: { handle: "SynthPilot", citizen_record: "#1" } });
    await inFlight;
    await settle();

    const nonEmptyAfterSignOut = calls.updateHud.filter((p) => p && Array.isArray(p.tags) && p.tags.length > 0);
    assert.strictEqual(nonEmptyAfterSignOut.length, 0, "in-flight pass must not send non-empty tags after sign-out");
  }

  // ---- R1 MF1: main.js hud:update drops non-empty tags with no active session ----
  // (0.1.140 SEC-S3/t1396: the handler now also checks the sender, so the
  // sandbox carries a reader host window and the event carries its
  // webContents; the sender check is covered by
  // test_hud_update_sender_check.js.)
  {
    const mainSrc = fs.readFileSync(path.join(root, "src", "main", "main.js"), "utf8");
    const helperStart = mainSrc.indexOf("function isHudUpdateSenderAllowed(event) {");
    assert.ok(helperStart >= 0, "isHudUpdateSenderAllowed helper exists in main.js");
    const start = mainSrc.indexOf('ipcMain.handle("hud:update"', helperStart);
    assert.ok(start >= 0, "hud:update handler exists in main.js");
    const end = mainSrc.indexOf("\n  });", start);
    assert.ok(end > start, "hud:update handler block closes");
    const block = mainSrc.slice(helperStart, end + 6);
    let handler = null;
    const sent = [];
    const settings = { sessionToken: "" };
    const readerWc = { isDestroyed: () => false, mainFrame: { id: "reader-main-frame" } };
    const sandbox = {
      ipcMain: { handle: (_ch, fn) => { handler = fn; } },
      readerHostWindow: { isDestroyed: () => false, webContents: readerWc },
      gameHudWindow: { isDestroyed: () => false, webContents: { send: (ch, p) => sent.push({ ch, p }) } },
      settings,
    };
    vm.runInNewContext(block, sandbox);
    assert.strictEqual(typeof handler, "function", "extracted hud:update handler");
    const readerEvent = { sender: readerWc, senderFrame: readerWc.mainFrame };
    assert.strictEqual(handler(readerEvent, { tags: [{ handle: "SynthPilot" }] }), false, "drops non-empty tags when no session");
    assert.strictEqual(sent.length, 0, "no IPC sent for dropped non-empty tags");
    assert.strictEqual(handler(readerEvent, { tags: [] }), true, "allows clearing tags when no session");
    assert.strictEqual(sent.length, 1, "clear payload sent");
    settings.sessionToken = "active-session";
    assert.strictEqual(handler(readerEvent, { tags: [{ handle: "SynthPilot" }] }), true, "allows non-empty tags when signed in");
    assert.strictEqual(sent.length, 2, "tag payload sent when signed in");
  }

  console.log("# done test_legal_1090_r1_r3.js");
})().catch((err) => {
  console.error("not ok test_legal_1090_r1_r3.js");
  console.error(err && (err.stack || err.message || err));
  process.exitCode = 1;
});
