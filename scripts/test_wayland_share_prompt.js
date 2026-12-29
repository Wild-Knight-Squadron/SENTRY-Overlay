// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Ticket 1070 ([BUG-138-03]): on Wayland the name reader must not open the
// portal share dialog when the game is not running, and a capture track that
// ends because the game closed must idle the reader instead of restarting the
// capture (which re-prompted with no window to pick).

// Acceptance cases:
// 1. Wayland + reader on + game not running: no getDisplayMedia call; the
// reader is armed. When game-running flips true: exactly one
// getDisplayMedia call.
// 2. Wayland + reader running + track ended + game closed: no capture
// restart scheduled; reader idles; game-running true again: one new
// start (one new getDisplayMedia).
// 3. Wayland + track ended + game still running: the existing stall restart
// still happens, capped per hour.
// 4. Non-Wayland (X11/Windows): the capture path is unchanged (existing
// F31 tests cover restarts; here one sanity case).
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Budget = require("../src/renderer/ocr-budget");
const NameParse = require("../src/renderer/name-parse");
const ChatRegion = require("../src/renderer/chat-region");

const diskSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr.js"), "utf8");
const workersSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr-workers.js"), "utf8");
const ocrSrc = diskSrc.replace("const TEST_HARNESS = false;", "const TEST_HARNESS = true;");
const appSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
const mainSrc = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
const preloadSrc = fs.readFileSync(path.join(__dirname, "../src/main/preload-shared.js"), "utf8");

// ---------------------------------------------------------------- fake timers
function installFakeTimers() {
  let now = 1_000_000;
  let nextId = 1;
  const timers = new Map();
  function setTimeoutFn(fn, ms) {
    const id = nextId++;
    timers.set(id, { id, fn, at: now + Math.max(0, Number(ms) || 0) });
    return id;
  }
  function clearTimeoutFn(id) { timers.delete(id); }
  function FakeDate(...args) {
    if (args.length === 0) return new Date(now);
    return new Date(...args);
  }
  FakeDate.now = () => now;
  FakeDate.parse = Date.parse;
  FakeDate.UTC = Date.UTC;
  return {
    now: () => now,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    Date: FakeDate,
    pending() { return [...timers.values()].sort((a, b) => a.at - b.at || a.id - b.id); },
    warp(ms) { now += ms; },
    kick() {
      const next = this.pending()[0];
      if (!next) throw new Error("no timers to fire");
      if (next.at > now) now = next.at;
      timers.delete(next.id);
      return Promise.resolve().then(() => next.fn());
    },
    async flushDue() {
      for (let guard = 0; guard < 20000; guard += 1) {
        const due = this.pending().filter((t) => t.at <= now);
        if (!due.length) return;
        const t = due[0];
        timers.delete(t.id);
        await t.fn();
      }
      throw new Error("flushDue exceeded guard");
    },
  };
}

// ---------------------------------------------------------------- stubs
function makeCanvas() {
  const ctx2d = {
    fillStyle: "#000",
    drawImage() {}, fillRect() {}, putImageData() {},
    getImageData(x, y, w, h) {
      const width = Math.max(1, Math.round(Number(w) || 1));
      const height = Math.max(1, Math.round(Number(h) || 1));
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < data.length; i += 4) { data[i] = 48; data[i + 1] = 52; data[i + 2] = 60; data[i + 3] = 255; }
      return { data, width, height };
    },
  };
  return { width: 16, height: 16, getContext() { return ctx2d; }, toDataURL() { return "data:image/png;base64,QQ=="; } };
}

class ImageDataStub {
  constructor(data, w, h) {
    this.data = data;
    this.width = w;
    this.height = h == null ? data.length / (4 * w) : h;
  }
}

function makeTarget(extra) {
  const l = {};
  return Object.assign({
    addEventListener(e, f) { (l[e] = l[e] || []).push(f); },
    removeEventListener(e, f) { l[e] = (l[e] || []).filter((x) => x !== f); },
    fire(e) { (l[e] || []).slice().forEach((f) => f()); },
    listeners(e) { return (l[e] || []).length; },
  }, extra || {});
}

function emptyResult(id) {
  return {
    data: {
      text: `SynthPilot${id}`,
      lines: [{
        text: `[GLOBAL] SynthPilot${id}: hi`,
        confidence: 80,
        bbox: { x0: 10, y0: 10, x1: 80, y1: 24 },
        words: [],
      }],
    },
  };
}

function makeMedia(frames, gumCalls) {
  const streams = [];
  return {
    streams,
    mediaDevices: {
      // The non-Wayland path used by the sanity case; Wayland goes
      // through getDisplayMedia, counted in gumCalls.
      async getUserMedia() {
        const track = makeTarget({
          muted: false, readyState: "live", label: "",
          stop() { this.readyState = "ended"; },
          getSettings() { return { width: 320, height: 180 }; },
        });
        const s = makeTarget({ getVideoTracks: () => [track], getTracks: () => [track], track });
        streams.push(s);
        return s;
      },
      async getDisplayMedia() {
        gumCalls.n += 1;
        const track = makeTarget({
          muted: false, readyState: "live", label: "",
          stop() { this.readyState = "ended"; },
          getSettings() { return { width: 320, height: 180 }; },
        });
        const s = makeTarget({ getVideoTracks: () => [track], getTracks: () => [track], track });
        streams.push(s);
        return s;
      },
    },
    makeVideo() {
      return {
        videoWidth: 320, videoHeight: 180, muted: false, playsInline: false, srcObject: null,
        play: async () => {}, pause() {},
        getVideoPlaybackQuality: () => ({ totalVideoFrames: frames.n }),
      };
    },
  };
}

function loadReader(clock, logs, media, opts) {
  const o = opts || {};
  logs.reports = [];
  const sentry = {
    appendLog: async (row) => { logs.push(row); },
    reportReaderHostState: async (st) => { logs.reports.push(st); },
    captureIsWayland: async () => Boolean(o.wayland),
  };
  if (o.gameRunning) sentry.gameRunning = async () => Boolean(o.gameRunning.value);
  if (o.onGameRunning) sentry.onGameRunning = (handler) => {
    o.onGameRunning.handler = handler;
    return () => { o.onGameRunning.handler = null; };
  };
  const ctx = {
    window: { sentryOverlay: sentry },
    console,
    document: { createElement(tag) { return tag === "video" ? media.makeVideo() : (tag === "canvas" ? makeCanvas() : {}); } },
    ImageData: ImageDataStub,
    navigator: { mediaDevices: media.mediaDevices },
    OcrBudget: Budget, NameParse, ChatRegion,
    Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    Math, JSON, Promise, Uint8ClampedArray, Float32Array, Set, Map, Number, String, Boolean, Error,
    parseInt, parseFloat, isNaN, Infinity,
  };
  vm.createContext(ctx);
  vm.runInContext(`${workersSrc}\n${ocrSrc}\nthis.NameReader = NameReader;`, ctx);
  return ctx.NameReader;
}

function makeFactory() {
  let seq = 0;
  const live = [];
  return {
    live,
    liveCount() { return live.filter((w) => !w.dead).length; },
    async create(kind) {
      const id = ++seq;
      const w = {
        id, kind, dead: false, recs: 0,
        async recognize() {
          if (w.dead) throw new Error(`recognize on terminated ${kind} worker #${id}`);
          await Promise.resolve();
          return emptyResult(id);
        },
        async setParameters() {},
        async terminate() { w.dead = true; },
      };
      live.push(w);
      return w;
    },
  };
}

const drain = async (n) => { for (let i = 0; i < (n || 60); i += 1) await Promise.resolve(); };

async function runFor(clock, ms) {
  const until = clock.now() + ms;
  for (let guard = 0; guard < 5000; guard += 1) {
    const next = clock.pending()[0];
    if (!next || next.at > until) break;
    await clock.kick();
    await drain();
  }
  if (clock.now() < until) clock.warp(until - clock.now());
}

const logged = (logs, re) => logs.some((r) => re.test(String(r.message || "")));

async function setupWayland(gameRunningValue) {
  const clock = installFakeTimers();
  const logs = [];
  const frames = { n: 1 };
  const gum = { n: 0 };
  const media = makeMedia(frames, gum);
  const gate = { value: Boolean(gameRunningValue), handler: null };
  const factory = makeFactory();
  const reader = loadReader(clock, logs, media, {
    wayland: true,
    gameRunning: gate,
    onGameRunning: gate,
  });
  const opts = { createWorker: (k) => factory.create(k), intervalMs: 800, gameRunning: () => gate.value };
  return { clock, logs, frames, gum, media, reader, opts, gate };
}

// ------------------------------------------------------- case 1: launch gate
async function waylandNoCaptureWithoutGame() {
  const t = await setupWayland(false);
  await t.reader.start("window:portal:0", t.opts);
  await drain();
  await runFor(t.clock, 15000);
  assert.strictEqual(t.gum.n, 0, "no share dialog while the game is not running");
  assert.ok(logged(t.logs, /waiting for the game/), "reader logs that it waits for the game");
  // The game appears: exactly one getDisplayMedia call, capture runs.
  t.gate.value = true;
  if (t.gate.handler) t.gate.handler({ gameRunning: true });
  await drain();
  await runFor(t.clock, 8000);
  assert.strictEqual(t.gum.n, 1, "exactly one share dialog once the game is running");
  await t.reader.stop();
  console.log("ok wayland: no capture without the game; one dialog when it starts");
}

// ------------------------------------------- case 2: game closes mid-capture
async function waylandTrackEndedGameClosedIdles() {
  const t = await setupWayland(true);
  await t.reader.start("window:portal:0", t.opts);
  await drain();
  assert.strictEqual(t.gum.n, 1, "one share dialog while the game runs");
  // The game closes: the portal stream ends.
  t.gate.value = false;
  if (t.gate.handler) t.gate.handler({ gameRunning: false });
  const stream = t.media.streams[0];
  stream.track.fire("ended");
  await drain();
  assert.ok(logged(t.logs, /game closed/), "reader logs the idle reason");
  // No restart may be scheduled: idling well past any restart backoff keeps
  // the share-dialog count at one.
  await runFor(t.clock, 120000);
  assert.strictEqual(t.gum.n, 1, "no capture restart while the game is closed");
  assert.ok(!t.reader._test.captureRestartPending(), "no pending capture restart while the game is closed");
  // Game running again: exactly one new start (one new dialog).
  t.gate.value = true;
  if (t.gate.handler) t.gate.handler({ gameRunning: true });
  await drain();
  await runFor(t.clock, 8000);
  assert.strictEqual(t.gum.n, 2, "one new share dialog when the game runs again");
  await t.reader.stop();
  console.log("ok wayland: track ended with the game closed idles; one restart when it returns");
}

// ------------------------------- case 3: track ended, game still running
async function waylandTrackEndedGameRunningRestarts() {
  const t = await setupWayland(true);
  await t.reader.start("window:portal:0", t.opts);
  await drain();
  t.media.streams[0].track.fire("ended");
  await drain();
  assert.ok(logged(t.logs, /capture track ended; restarting capture/), "stall warning logged");
  await runFor(t.clock, 5000);
  assert.strictEqual(t.gum.n, 2, "restart happens while the game runs");
  await t.reader.stop();
  console.log("ok wayland: track ended with the game running still restarts");
}

async function waylandRestartsCapped() {
  const t = await setupWayland(true);
  await t.reader.start("window:portal:0", t.opts);
  await drain();
  for (let i = 0; i < 10; i += 1) {
    t.media.streams[t.media.streams.length - 1].track.fire("ended");
    await runFor(t.clock, 70000);
  }
  // 1 initial + at most CAPTURE_RESTART_MAX_PER_HOUR (6) restarts.
  assert.ok(t.gum.n <= 1 + 6, `at most 6 restarts per hour (got ${t.gum.n})`);
  await t.reader.stop();
  console.log("ok wayland: restarts stay capped per hour");
}

// --------------------------------------- case 4: non-Wayland path unchanged
async function x11TrackEndedStillRestarts() {
  const clock = installFakeTimers();
  const logs = [];
  const frames = { n: 1 };
  const gum = { n: 0 };
  const media = makeMedia(frames, gum);
  const factory = makeFactory();
  const reader = loadReader(clock, logs, media, { wayland: false });
  const opts = { createWorker: (k) => factory.create(k), intervalMs: 800 };
  await reader.start("screen:1:0", opts);
  await drain();
  assert.strictEqual(media.streams.length, 1, "getUserMedia stream opened");
  media.streams[0].track.fire("ended");
  await runFor(clock, 5000);
  assert.strictEqual(media.streams.length, 2, "X11/Windows track-ended restart is unchanged");
  await reader.stop();
  console.log("ok non-wayland: capture restart unchanged");
}

// ------------------------------------------- app.js launch-resume gating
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

function loadReaderHost(native, readerOverrides) {
  const SentryApi = {
    applySettings: () => {},
    setSignedIn: () => {},
    me: async () => ({}),
    readerAvailable: () => true,
    isConfirmedCitizen: () => false,
    isFinalized: () => true,
    avatar: () => "",
  };
  const NameReader = Object.assign({ start: async () => {}, stop: async () => {}, isRunning: () => false, updateOptions: () => {} }, readerOverrides || {});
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
  return ctx;
}

function baseHostSettings() {
  return {
    scannerEnabled: true,
    captureSourceId: "window:portal:0",
    scanIntervalMs: 1000,
    includeGlobalChatTags: true,
    includeGlobalChatContacts: true,
    contactsAutoOpen: true,
  };
}

async function waitHostReady(calls, ms = 3000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (calls.reportReaderHostState.some((p) => p && p.allowed === true)) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error("reader host never confirmed readerAllowed");
}

async function appWaitsForGameOnWayland() {
  const calls = { setHudEnabled: [], reportReaderHostState: [], gameRunningHandlers: [] };
  const native = {
    appendLog: async () => {},
    getSettings: async () => ({ ...baseHostSettings() }),
    setSettings: async (patch) => ({ ...baseHostSettings(), ...patch }),
    onSettings: () => {},
    navcomStatus: async () => ({ signedIn: true }),
    reportReaderHostState: async (p) => { calls.reportReaderHostState.push(p); },
    setHudEnabled: async (enabled, opts) => { calls.setHudEnabled.push({ enabled, opts }); return true; },
    updateHud: async () => {},
    captureIsWayland: async () => true,
    gameRunning: async () => false,
    onGameRunning: (handler) => { calls.gameRunningHandlers.push(handler); return () => {}; },
  };
  const ctx = loadReaderHost(native);
  await waitHostReady(calls);
  // Launch with the game closed: the host must not enable the HUD / start
  // capture (that would open the share dialog with nothing to capture).
  assert.strictEqual(calls.setHudEnabled.length, 0, "no capture start while the game is closed on Wayland");
  assert.ok(calls.gameRunningHandlers.length >= 1, "host listens for game-running changes");
  // The game starts: the host enables the HUD and starts the reader once.
  for (const h of calls.gameRunningHandlers) h({ gameRunning: true });
  await drain();
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(calls.setHudEnabled.some((c) => c.enabled === true), "reader starts once the game runs");
  console.log("ok app.js: wayland host waits for the game before capturing");
}

async function appStartsWithoutWaylandGating() {
  const calls = { setHudEnabled: [], reportReaderHostState: [] };
  const native = {
    appendLog: async () => {},
    getSettings: async () => ({ ...baseHostSettings() }),
    setSettings: async (patch) => ({ ...baseHostSettings(), ...patch }),
    onSettings: () => {},
    navcomStatus: async () => ({ signedIn: true }),
    reportReaderHostState: async (p) => { calls.reportReaderHostState.push(p); },
    setHudEnabled: async (enabled, opts) => { calls.setHudEnabled.push({ enabled, opts }); return true; },
    updateHud: async () => {},
    captureIsWayland: async () => false,
    gameRunning: async () => false,
  };
  const ctx = loadReaderHost(native);
  await waitHostReady(calls);
  assert.ok(calls.setHudEnabled.some((c) => c.enabled === true), "non-Wayland launch resume is unchanged");
  console.log("ok app.js: non-wayland resume unchanged");
}

// The armed reader starts itself when the game returns; app.js must not call
// setScanner on the same event or two share dialogs open.
async function appArmedReaderSelfStarts() {
  const calls = { setHudEnabled: [], reportReaderHostState: [], gameRunningHandlers: [] };
  const readerCalls = { start: 0, stop: 0 };
  const native = {
    appendLog: async () => {},
    getSettings: async () => ({ ...baseHostSettings() }),
    setSettings: async (patch) => ({ ...baseHostSettings(), ...patch }),
    onSettings: () => {},
    navcomStatus: async () => ({ signedIn: true }),
    reportReaderHostState: async (p) => { calls.reportReaderHostState.push(p); },
    setHudEnabled: async (enabled, opts) => { calls.setHudEnabled.push({ enabled, opts }); return true; },
    updateHud: async () => {},
    captureIsWayland: async () => true,
    gameRunning: async () => false,
    onGameRunning: (handler) => { calls.gameRunningHandlers.push(handler); return () => {}; },
  };
  const ctx = loadReaderHost(native, {
    start: async () => { readerCalls.start += 1; },
    stop: async () => { readerCalls.stop += 1; },
    isRunning: () => false,
    isGameWaiting: () => true, // armed inside NameReader
  });
  await waitHostReady(calls);
  assert.strictEqual(calls.setHudEnabled.length, 0, "no capture start while the game is closed");
  for (const h of calls.gameRunningHandlers) h({ gameRunning: true });
  await drain();
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(calls.setHudEnabled.length, 0, "armed reader self-starts; app.js must not double-start");
  assert.strictEqual(readerCalls.start, 0, "app.js does not call NameReader.start while armed");
  console.log("ok app.js: armed reader self-starts, no double start");
}

// --------------------------------------------------- main/preload wiring
function wiringAssertions() {
  assert.ok(/ipcMain\.handle\("capture:game-running"/.test(mainSrc), "main exposes capture:game-running");
  assert.ok(/notifyGameRunning/.test(mainSrc), "main notifies windows when the game state changes");
  assert.ok(/gameRunning: \(\) => ipcRenderer\.invoke\("capture:game-running"\)/.test(preloadSrc), "preload exposes gameRunning()");
  assert.ok(/onGameRunning: \(handler\)/.test(preloadSrc), "preload exposes onGameRunning");
  assert.ok(/broadcastGameHudState|game:running/.test(mainSrc), "game-running change reaches renderers");
}

(async () => {
  await appWaitsForGameOnWayland();
  await appStartsWithoutWaylandGating();
  await appArmedReaderSelfStarts();
  await waylandNoCaptureWithoutGame();
  await waylandTrackEndedGameClosedIdles();
  await waylandTrackEndedGameRunningRestarts();
  await waylandRestartsCapped();
  await x11TrackEndedStillRestarts();
  wiringAssertions();
  console.log("wayland share-prompt tests passed");
  console.log("# done test_wayland_share_prompt.js");
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
