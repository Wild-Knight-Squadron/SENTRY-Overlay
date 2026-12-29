// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// The worker recycle, called from the chat pass, terminated the
// world worker after 80 jobs / 8 minutes and never recreated it. tick() then
// returned at `if (!worker)` without scheduling, so scanning stopped while
// isRunning() stayed true. Recycle must only touch the worker its caller
// owns, and a missing world worker must be recreated and the next scan
// rescheduled. Caps stay 1 world + 1 chat while running, 0 after stop.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Budget = require("../src/renderer/ocr-budget");
const NameParse = require("../src/renderer/name-parse");
const ChatRegion = require("../src/renderer/chat-region");

const diskSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr.js"), "utf8");
// SPLIT-07H (): the worker lifecycle moved into ocr-workers.js. Gates that
// pin that code read the module; the vm sandbox loads it before ocr.js.
const workersSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr-workers.js"), "utf8");
assert.ok(diskSrc.includes("const TEST_HARNESS = false;"), "production leaves TEST_HARNESS off");
assert.ok(!diskSrc.includes("const TEST_HARNESS = true;"), "production never enables the test harness");
assert.ok(/if \(TEST_HARNESS\) \{[\s\S]{0,80}api\._test/.test(diskSrc), "test hooks are gated");
assert.ok(
  /if \(TEST_HARNESS && typeof s\.readerOpts\.createWorker/.test(workersSrc),
  "createWorker hook is gated on TEST_HARNESS",
);
assert.ok(
  /if \(TEST_HARNESS && readerOpts\.video\)/.test(diskSrc),
  "video shortcut is gated on TEST_HARNESS",
);
assert.ok(
  /recycleWorkersIfNeeded\("chat"\)/.test(workersSrc),
  "chat ensure recycles only chat",
);
assert.ok(
  /recycleWorkersIfNeeded\("world"\)/.test(workersSrc),
  "world ensure recycles only world",
);
assert.ok(
  !/recycleWorkersIfNeeded\(\)/.test(workersSrc),
  "recycle is never called without a kind",
);
assert.ok(
  /async function tick\(\) \{[\s\S]{0,1500}await workers\.ensureWorker\(\)/.test(diskSrc),
  "tick() recreates a missing world worker instead of returning",
);
assert.ok(
  /(?:if \(failed\)|if \(skipSchedule \|\| failed \|\| empty\)) \{[\s\S]{0,100}schedule\(/.test(diskSrc),
  "missing/failed world worker reschedules the next scan",
);
assert.ok(
  /if \(!Budget \|\| s\.recycleLock \|\| s\.recognizeInFlight\) return;/.test(workersSrc),
  "recycle does not run while recognize is in flight",
);

const ocrSrc = diskSrc.replace("const TEST_HARNESS = false;", "const TEST_HARNESS = true;");

function makeCanvas() {
  const ctx2d = {
    fillStyle: "#000",
    drawImage() {},
    fillRect() {},
    putImageData() {},
    getImageData(x, y, w, h) {
      const width = Math.max(1, Math.round(Number(w) || 1));
      const height = Math.max(1, Math.round(Number(h) || 1));
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = 48;
        data[i + 1] = 52;
        data[i + 2] = 60;
        data[i + 3] = 255;
      }
      return { data, width, height };
    },
  };
  return {
    width: 16,
    height: 16,
    getContext() { return ctx2d; },
    toDataURL() { return "data:image/png;base64,QQ=="; },
  };
}

function makeVideo() {
  return {
    videoWidth: 320,
    videoHeight: 180,
    muted: false,
    playsInline: false,
    srcObject: null,
    play: async () => {},
    pause() {},
  };
}

class ImageDataStub {
  constructor(data, w, h) {
    this.data = data;
    this.width = w;
    this.height = h == null ? data.length / (4 * w) : h;
  }
}

function installFakeTimers() {
  let now = 1_000_000;
  let nextId = 1;
  const timers = new Map();

  function setTimeoutFn(fn, ms) {
    const id = nextId++;
    timers.set(id, { id, fn, at: now + Math.max(0, Number(ms) || 0) });
    return id;
  }
  function clearTimeoutFn(id) {
    timers.delete(id);
  }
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
    pending() {
      return [...timers.values()].sort((a, b) => a.at - b.at || a.id - b.id);
    },
    warp(ms) {
      now += ms;
    },
    kick() {
      const next = this.pending()[0];
      if (!next) throw new Error("no timers to fire");
      if (next.at > now) now = next.at;
      timers.delete(next.id);
      return Promise.resolve().then(() => next.fn());
    },
    async advanceToNext() {
      await this.kick();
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

function makeFactory(opts) {
  const o = opts || {};
  let seq = 0;
  let inFlight = 0;
  let midRecognizeTerminates = 0;
  const live = [];
  const events = [];
  return {
    live,
    events,
    created: () => seq,
    inFlight: () => inFlight,
    midRecognizeTerminates: () => midRecognizeTerminates,
    liveCount() { return live.filter((w) => !w.dead).length; },
    liveKind(kind) { return live.filter((w) => w.kind === kind && !w.dead).length; },
    async create(kind) {
      const delayCreate = Number(
        o.delayCreateMs && typeof o.delayCreateMs === "object" ? o.delayCreateMs[kind] : o.delayCreateMs,
      ) || 0;
      if (delayCreate > 0 && typeof o.setTimeout === "function") {
        await new Promise((resolve) => { o.setTimeout(resolve, delayCreate); });
      }
      const id = ++seq;
      const w = {
        id,
        kind,
        dead: false,
        recs: 0,
        async recognize() {
          if (w.dead) throw new Error(`recognize on terminated ${kind} worker #${id}`);
          inFlight += 1;
          w.recs += 1;
          events.push({ type: "recognize-start", kind, id, inFlight });
          try {
            const wait = Number(o.delayRecognizeMs && o.delayRecognizeMs[kind]) || 0;
            if (o.hangRecognize && kind === (o.hangRecognizeKind || "world")) {
              return await new Promise(() => {});
            }
            if (wait > 0 && typeof o.setTimeout === "function") {
              await new Promise((resolve) => { o.setTimeout(resolve, wait); });
            } else {
              await Promise.resolve();
            }
            return emptyResult(id);
          } finally {
            inFlight -= 1;
            events.push({ type: "recognize-end", kind, id });
          }
        },
        async setParameters() {},
        async terminate() {
          if (o.hangTerminate) return new Promise(() => {});
          const wait = Number(o.delayTerminateMs) || 0;
          if (wait > 0 && typeof o.setTimeout === "function") {
            await new Promise((resolve) => { o.setTimeout(resolve, wait); });
          }
          if (inFlight > 0) midRecognizeTerminates += 1;
          w.dead = true;
          events.push({ type: "terminate", kind, id, inFlight });
        },
      };
      live.push(w);
      events.push({ type: "create", kind, id });
      return w;
    },
  };
}

function assertLiveCap(factory, label) {
  const world = factory.liveKind("world");
  const chat = factory.liveKind("chat");
  assert.ok(world <= 1, `${label || "live workers"} world=${world} exceeds 1`);
  assert.ok(chat <= 1, `${label || "live workers"} chat=${chat} exceeds 1`);
}

async function loadReader(clock, logs) {
  if (!logs.reports) logs.reports = [];
  const ctx = {
    window: {
      sentryOverlay: {
        appendLog: async (row) => { logs.push(row); },
        reportReaderHostState: async (st) => { logs.reports.push(st); },
        readerHostState: async () => logs.reports[logs.reports.length - 1] || {},
      },
    },
    console,
    document: {
      createElement(tag) {
        if (tag === "canvas") return makeCanvas();
        if (tag === "video") return makeVideo();
        return {};
      },
    },
    ImageData: ImageDataStub,
    navigator: { mediaDevices: {} },
    OcrBudget: Budget,
    NameParse,
    ChatRegion,
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    Math,
    JSON,
    Promise,
    Uint8ClampedArray,
    Float32Array,
    Set,
    Map,
    Number,
    String,
    Boolean,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    Infinity,
  };
  vm.createContext(ctx);
  vm.runInContext(`${workersSrc}\n${ocrSrc}\nthis.NameReader = NameReader;`, ctx);
  return ctx.NameReader;
}

async function drain(n) {
  for (let i = 0; i < (n || 30); i += 1) await Promise.resolve();
}

async function yieldUntil(pred, label, n) {
  const limit = n || 60;
  for (let i = 0; i < limit; i += 1) {
    if (pred()) return;
    await Promise.resolve();
  }
  throw new Error(label || "yieldUntil timed out");
}

async function kickUntil(clock, pred, label, n) {
  const limit = n || 20;
  for (let i = 0; i < limit; i += 1) {
    if (pred()) return;
    if (!clock.pending().length) throw new Error(`${label || "kickUntil"}: no timers`);
    await clock.advanceToNext();
    await drain(20);
  }
  throw new Error(label || "kickUntil timed out");
}

async function settleAfter(clock, promise, ms, label) {
  let done = false;
  let err = null;
  Promise.resolve(promise).then(() => { done = true; }, (e) => { done = true; err = e; });
  await drain(40);
  let guard = 0;
  while (!done && guard < 8) {
    guard += 1;
    clock.warp(ms);
    await clock.flushDue();
    await drain(40);
  }
  assert.ok(done, label || "promise should settle by the deadline");
  if (err) throw err;
}

function assertNoNames(logs, label) {
  for (const row of logs) {
    const msg = String(row.message || "");
    assert.ok(!/SynthPilot\d+/.test(msg), `${label || "logs"} must not include OCR names`);
    assert.ok(!/\[GLOBAL\]/.test(msg), `${label || "logs"} must not include OCR chat text`);
  }
}

async function runScans(clock, scans, n, factory) {
  const start = scans.count;
  let guard = 0;
  while (scans.count < start + n) {
    guard += 1;
    if (guard > n * 8 + 40) {
      throw new Error(`ran ${guard} timers for ${scans.count - start}/${n} scans`);
    }
    const next = clock.pending()[0];
    if (!next) throw new Error(`no timers for scan ${scans.count}/${start + n}`);
    await clock.advanceToNext();
    await drain(20);
    if (factory) assertLiveCap(factory, "during scan");
  }
}

function startOpts(factory) {
  const scans = { count: 0, last: null, worldNames: 0 };
  const opts = {
    video: makeVideo(),
    createWorker: (kind) => factory.create(kind),
    // : this suite predates the iris default and tests the
    // tesseract world-worker ownership paths; pin the engine so the iris
    // no-world-worker path does not change what is exercised.
    nameReaderEngine: "tesseract",
    intervalMs: 800,
    onTags: (tags) => {
      scans.count += 1;
      scans.last = tags;
      if (tags && tags.some((t) => /^SynthPilot/i.test(String(t.handle || "")))) {
        scans.worldNames += 1;
      }
    },
  };
  return { scans, opts };
}

(async () => {
  const keepAlive = setInterval(() => {}, 1 << 30);

  {
    const clock = installFakeTimers();
    const logs = [];
    const ctx = {
      window: { sentryOverlay: { appendLog: async (row) => { logs.push(row); } } },
      console,
      document: { createElement: () => makeCanvas() },
      ImageData: ImageDataStub,
      navigator: { mediaDevices: {} },
      OcrBudget: Budget,
      NameParse,
      ChatRegion,
      Date: clock.Date,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      Math, JSON, Promise, Uint8ClampedArray, Set, Map, Number, String, Boolean, Error,
    };
    vm.createContext(ctx);
    vm.runInContext(`${workersSrc}\n${diskSrc}\nthis.NameReader = NameReader;`, ctx);
    assert.strictEqual(ctx.NameReader._test, undefined, "production API has no _test hooks");
  }

  // --- >80 chat jobs: chat recycles, world scanning continues ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);
    assert.ok(NR.isRunning(), "reader marked running after start");
    assert.ok(clock.pending().length >= 1, "start arms a scan timer");
    await runScans(clock, scans, 90, factory);
    assert.ok(scans.count >= 90, `expected 90+ scans, got ${scans.count}`);
    assert.ok(scans.worldNames >= 1, "world OCR produced names");
    assert.ok(NR.isRunning(), "still running after 90 scans");
    const chatRecs = factory.live.filter((w) => w.kind === "chat").reduce((n, w) => n + w.recs, 0);
    const chatCreated = factory.live.filter((w) => w.kind === "chat").length;
    assert.ok(chatRecs + (chatCreated - 1) * 0 >= Budget.WORKER_RECYCLE_JOBS
      || factory.created() >= 4, "chat pass ran past the 80-job recycle");
    assert.ok(factory.created() >= 4, `world+chat recycled and recreated (created=${factory.created()})`);
    assert.strictEqual(factory.midRecognizeTerminates(), 0, "recycle never happened mid-recognize");
    assertLiveCap(factory, "after 90 scans");
    assert.ok(factory.liveKind("world") === 1, "exactly one live world worker after chat recycle");
    const afterRecycle = scans.count;
    const worldNamesBefore = scans.worldNames;
    await runScans(clock, scans, 5, factory);
    assert.ok(scans.count > afterRecycle, "scanning continues after the 80-job recycle");
    assert.ok(scans.worldNames > worldNamesBefore, "world scanning continues after the chat recycle");
    assert.ok(NR._test.workers().world, "reader still has a world worker");
    await NR.stop();
    assert.strictEqual(NR.isRunning(), false);
    assert.strictEqual(factory.liveCount(), 0, "0 workers after stop");
    assert.strictEqual(clock.pending().length, 0, "no timers after stop");
  }

  // --- 8-minute recycle via warped clock: world scanning continues ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);
    await runScans(clock, scans, 3, factory);
    const createdBefore = factory.created();
    const worldNamesBefore = scans.worldNames;
    clock.warp(Budget.WORKER_RECYCLE_MS + 1000);
    await runScans(clock, scans, 3, factory);
    assert.ok(factory.created() > createdBefore, "workers recreated after the 8-minute recycle");
    assert.strictEqual(factory.midRecognizeTerminates(), 0, "time recycle was not mid-recognize");
    assertLiveCap(factory, "after 8-minute recycle");
    assert.ok(NR.isRunning(), "still running after 8-minute recycle");
    assert.ok(scans.worldNames > worldNamesBefore, "world scanning continues after the 8-minute recycle");
    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0, "0 workers after stop");
    assert.strictEqual(clock.pending().length, 0, "no timers after stop");
  }

  // --- stop/start: caps reset to 0, then 1+1, scanning resumes ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const first = startOpts(factory);
    await NR.start("test", first.opts);
    await runScans(clock, first.scans, 3, factory);
    assertLiveCap(factory, "before stop");
    await NR.stop();
    assert.strictEqual(NR.isRunning(), false);
    assert.strictEqual(factory.liveCount(), 0, "0 workers after stop");
    assert.strictEqual(clock.pending().length, 0, "no timers after stop");

    const secondFactory = makeFactory();
    const second = startOpts(secondFactory);
    await NR.start("test", second.opts);
    assert.ok(NR.isRunning(), "running after restart");
    await runScans(clock, second.scans, 3, secondFactory);
    assert.ok(second.scans.count >= 3, "scanning resumes after stop/start");
    assert.ok(second.scans.worldNames >= 1, "world scanning resumes after stop/start");
    assertLiveCap(secondFactory, "after restart");
    assert.strictEqual(secondFactory.liveKind("world"), 1, "1 world worker after restart");
    assert.ok(secondFactory.liveKind("chat") <= 1, "at most 1 chat worker after restart");
    await NR.stop();
    assert.strictEqual(secondFactory.liveCount(), 0, "0 workers after final stop");
    assert.strictEqual(clock.pending().length, 0);
  }

  // --- HIGH-1: stop/start while tick() awaits ensureWorker() ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    let worldCreates = 0;
    let releaseHang;
    const { scans, opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      worldCreates += 1;
      if (worldCreates === 2) {
        return new Promise((resolve) => {
          releaseHang = () => resolve(factory.create(kind));
        });
      }
      return factory.create(kind);
    };
    await NR.start("test", opts);
    await runScans(clock, scans, 1, factory);
    for (const w of factory.live) {
      if (!w.dead) await w.terminate();
    }
    NR._test.dropWorkers();
    const tickP = clock.kick();
    await yieldUntil(() => typeof releaseHang === "function", "tick is awaiting the hung create");
    const restart = startOpts(factory);
    restart.opts.createWorker = opts.createWorker;
    const start2 = NR.start("test", restart.opts);
    await start2;
    releaseHang();
    await drain(40);
    await tickP.catch(() => {});
    assert.ok(factory.liveKind("world") <= 1, `HIGH-1: late create left world=${factory.liveKind("world")}`);
    assertLiveCap(factory, "HIGH-1 after late create");
    assert.ok(NR.isRunning(), "HIGH-1: restart is running");
    await runScans(clock, restart.scans, 2, factory);
    assert.ok(restart.scans.count >= 2, "HIGH-1: one timer chain still scans");
    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0, "HIGH-1: 0 workers after stop");
    assert.strictEqual(clock.pending().length, 0, "HIGH-1: no second timer chain after stop");
  }

  // --- M1: stop during a pending create, no restart ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    let releaseHang;
    const { opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      if (!releaseHang) {
        return new Promise((resolve) => {
          releaseHang = () => resolve(factory.create(kind));
        });
      }
      return factory.create(kind);
    };
    const startP = NR.start("test", opts);
    startP.catch(() => {});
    await yieldUntil(() => typeof releaseHang === "function", "start is awaiting create");
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "M1 stop");
    releaseHang();
    await drain(40);
    await startP.catch(() => {});
    assert.strictEqual(NR.isRunning(), false, "M1: stop left the reader stopped");
    assert.strictEqual(factory.liveCount(), 0, "M1: late create was terminated, not orphaned");
    assert.strictEqual(clock.pending().length, 0, "M1: no timers after stop");
  }

  // --- M3: start() ensureWorker rejects, still reschedules ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    let worldTries = 0;
    const { scans, opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      worldTries += 1;
      if (worldTries === 1) return Promise.reject(new Error("create rejected"));
      return factory.create(kind);
    };
    await NR.start("test", opts);
    assert.ok(NR.isRunning(), "M3: start stays running after create reject");
    assert.ok(clock.pending().length >= 1, "M3: start armed a backoff timer");
    clock.warp(NR._test.CREATE_BACKOFF_MIN_MS);
    await clock.flushDue();
    await drain(30);
    await runScans(clock, scans, 2, factory);
    assert.ok(scans.count >= 2, "M3: scans resume after the rejected start create");
    assertNoNames(logs, "M3");
    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0);
  }

  // --- create failure backoff is capped (~60/hour) ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    let worldTries = 0;
    const { opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      worldTries += 1;
      return Promise.reject(new Error("always fail"));
    };
    await NR.start("test", opts);
    const t0 = clock.now();
    for (let i = 0; i < 4; i += 1) {
      if (!clock.pending().length) break;
      clock.warp(NR._test.CREATE_BACKOFF_MIN_MS);
      await clock.flushDue();
      await drain(20);
    }
    const elapsed = clock.now() - t0;
    assert.ok(worldTries >= 2, "M2: failed creates retry");
    assert.ok(worldTries <= 6, `M2: retries stayed capped (tries=${worldTries})`);
    assert.ok(elapsed >= NR._test.CREATE_BACKOFF_MIN_MS, "M2: backoff waited before retry");
    assert.ok(
      logs.some((row) => /create failed; retry in/.test(String(row.message || ""))),
      "M2: rate-limited create-fail log",
    );
    const failLogs = logs.filter((row) => /create failed/.test(String(row.message || "")));
    assert.ok(failLogs.length <= 2, `M2: create-fail log is rate-limited (got ${failLogs.length})`);
    assertNoNames(logs, "M2");
    await NR.stop();
    assert.strictEqual(clock.pending().length, 0);
  }

  // --- M4: create deadline ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const { opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      return new Promise(() => {});
    };
    const startP = NR.start("test", opts);
    startP.catch(() => {});
    await settleAfter(clock, startP, NR._test.CREATE_DEADLINE_MS, "M4 create deadline");
    assert.ok(NR.isRunning(), "M4: hung create does not stall start");
    assert.ok(clock.pending().length >= 1, "M4: hung create reschedules");
    assert.ok(
      logs.some((row) => /create failed|timed out/.test(String(row.message || ""))),
      "M4: create timeout is logged",
    );
    assertNoNames(logs, "M4 create");
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "M4 create stop");
    assert.strictEqual(clock.pending().length, 0);
  }

  // --- M4: terminate deadline (including recycle) stays counted ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory({ hangTerminate: true });
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);
    await runScans(clock, scans, 1, factory);
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "M4 terminate deadline");
    assert.ok(
      NR._test.stuckTerminates().world + NR._test.stuckTerminates().chat >= 1
        || NR._test.kindAlive("world") + NR._test.kindAlive("chat") >= 1,
      "M4: hung terminate stayed counted",
    );
    assert.strictEqual(clock.pending().length, 0, "M4: hung terminate left no timers");
  }

  // --- M4: recognize deadline ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory({ hangRecognize: true, hangRecognizeKind: "world" });
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);
    const tickP = clock.kick();
    await yieldUntil(() => factory.inFlight() >= 1, "hung recognize started");
    await settleAfter(clock, tickP, NR._test.RECOGNIZE_DEADLINE_MS, "M4 recognize deadline");
    assert.ok(NR.isRunning(), "M4: hung recognize does not stall the reader");
    assert.ok(clock.pending().length >= 1, "M4: hung recognize reschedules");
    assertNoNames(logs, "M4 recognize");
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "M4 recognize stop");
  }

  // --- M2: recycle both workers (chat due, world must stay) ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);
    await runScans(clock, scans, 2, factory);
    const worldBefore = NR._test.workers().world;
    assert.ok(worldBefore, "M2: world worker assigned before chat-only recycle");
    const worldTermsBefore = factory.events.filter((e) => e.type === "terminate" && e.kind === "world").length;
    NR._test.setRecycleJobs("chat", Budget.WORKER_RECYCLE_JOBS);
    NR._test.setRecycleJobs("world", 0);
    await runScans(clock, scans, 2, factory);
    assert.strictEqual(NR._test.workers().world, worldBefore, "M2: chat recycle must not replace the world worker");
    assert.strictEqual(factory.liveKind("world"), 1, "M2: still one world worker after chat recycle");
    const worldTermsAfter = factory.events.filter((e) => e.type === "terminate" && e.kind === "world").length;
    assert.strictEqual(worldTermsAfter, worldTermsBefore, "M2: recycle-both mutant would terminate world");
    assert.ok(scans.worldNames >= 3, "M2: world scanning continued across chat recycle");
    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0);
  }

  // --- mutant: recycle during recognize ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory({
      delayRecognizeMs: { world: 5000 },
      setTimeout: clock.setTimeout,
    });
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);
    const tickP = clock.kick();
    await yieldUntil(() => factory.inFlight() >= 1, "recognize in flight");
    NR._test.setRecycleJobs("world", Budget.WORKER_RECYCLE_JOBS);
    NR._test.setRecycleJobs("chat", Budget.WORKER_RECYCLE_JOBS);
    clock.warp(100);
    await clock.flushDue();
    await drain(20);
    assert.strictEqual(factory.midRecognizeTerminates(), 0, "runtime: recycle must not run during recognize");
    clock.warp(5000);
    await clock.flushDue();
    await tickP;
    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0);
    assert.ok(scans.count >= 1);
  }

  // --- mutant: no reschedule on failure ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    let worldTries = 0;
    const { opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      worldTries += 1;
      return Promise.reject(new Error("no worker"));
    };
    await NR.start("test", opts);
    assert.ok(clock.pending().length >= 1, "runtime: create failure still schedules");
    const triesBefore = worldTries;
    clock.warp(NR._test.CREATE_BACKOFF_MIN_MS);
    await clock.flushDue();
    await drain(20);
    assert.ok(worldTries > triesBefore, "runtime: failure path retried instead of going silent");
    assert.ok(NR.isRunning(), "runtime: failure path keeps isRunning true");
    assert.ok(
      logs.some((row) => /create failed|worker missing/.test(String(row.message || ""))),
      "runtime: failure/no-worker health line",
    );
    assertNoNames(logs, "no-reschedule mutant");
    await NR.stop();
    assert.strictEqual(clock.pending().length, 0);
  }

  // --- HIGH-A: reader recovers after a healthy slow (~3s) terminate ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory({ delayTerminateMs: 3000, setTimeout: clock.setTimeout });
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);
    await runScans(clock, scans, 2, factory);
    assert.ok(NR._test.CREATE_DEADLINE_MS >= 90000, "create deadline allows 25-50s worker setup");
    assert.ok(NR._test.RECOGNIZE_DEADLINE_MS >= 60000 && NR._test.RECOGNIZE_DEADLINE_MS <= 90000, "recognize deadline allows 21-45s stages");
    NR._test.setRecycleJobs("world", Budget.WORKER_RECYCLE_JOBS);
    const tickP = clock.kick();
    await settleAfter(clock, tickP, 4000, "HIGH-A slow terminate recycle");
    clock.warp(1000);
    await clock.flushDue();
    await drain(40);
    assert.strictEqual(NR._test.stuckTerminates().world, 0, "HIGH-A: stuckTerminate decremented when the late terminate settled");
    assert.ok(NR.isRunning(), "HIGH-A: still running after a slow terminate");
    if (!NR._test.workers().world) {
      clock.warp(NR._test.CREATE_BACKOFF_MIN_MS);
      await clock.flushDue();
      await drain(30);
    }
    const after = scans.count;
    await runScans(clock, scans, 2, factory);
    assert.ok(scans.count > after, "HIGH-A: scanning recovered after the slow terminate");
    assert.strictEqual(factory.liveKind("world"), 1, "HIGH-A: one world worker after recover");
    assertLiveCap(factory, "HIGH-A after recover");
    assertNoNames(logs, "HIGH-A");
    await settleAfter(clock, NR.stop(), 4000, "HIGH-A stop after slow terminate");
    assert.strictEqual(factory.liveCount(), 0);
    assert.strictEqual(clock.pending().length, 0);
  }

  // --- HIGH-B: a healthy 50s create succeeds and stays one live worker ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory({ delayCreateMs: { world: 50000 }, setTimeout: clock.setTimeout });
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    const startP = NR.start("test", opts);
    await settleAfter(clock, startP, 50000, "HIGH-B 50s create");
    assert.ok(NR.isRunning(), "HIGH-B: 50s create did not time out");
    assert.strictEqual(factory.liveKind("world"), 1, "HIGH-B: one world worker after a slow create");
    await runScans(clock, scans, 1, factory);
    assert.ok(scans.count >= 1, "HIGH-B: scanning started after the 50s create");
    assertLiveCap(factory, "HIGH-B");
    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0);
  }

  // --- HIGH-C: a healthy 45s recognize succeeds; timeout keeps in-flight and kills that worker ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory({ delayRecognizeMs: { world: 45000 }, setTimeout: clock.setTimeout });
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);
    const tickP = clock.kick();
    await settleAfter(clock, tickP, 45000, "HIGH-C 45s recognize");
    assert.ok(scans.count >= 1, "HIGH-C: 45s recognize produced a scan");
    assert.strictEqual(factory.liveKind("world"), 1, "HIGH-C: slow recognize did not kill the worker");
    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0);
  }
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory({ hangRecognize: true, hangRecognizeKind: "world" });
    const NR = await loadReader(clock, logs);
    const { opts } = startOpts(factory);
    await NR.start("test", opts);
    const tickP = clock.kick();
    await yieldUntil(() => factory.inFlight() >= 1, "HIGH-C hung recognize started");
    await settleAfter(clock, tickP, NR._test.RECOGNIZE_DEADLINE_MS, "HIGH-C recognize deadline");
    assert.ok(NR._test.recognizeInFlight() >= 1, "HIGH-C: in-flight stays until the hung job ends");
    assert.ok(!NR._test.workers().world || NR._test.workers().world.dead, "HIGH-C: timed-out recognize worker was dropped");
    assert.ok(factory.live.filter((w) => w.kind === "world").some((w) => w.dead), "HIGH-C: timed-out worker was terminated");
    assert.ok(NR.isRunning(), "HIGH-C: recognize timeout did not stop the reader");
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "HIGH-C recognize stop");
  }

  // --- MEDIUM-A / N2a: late create is terminated and never a second live worker ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const releases = [];
    const { opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      return new Promise((resolve) => {
        releases.push(() => resolve(factory.create(kind)));
      });
    };
    const startP = NR.start("test", opts);
    startP.catch(() => {});
    await yieldUntil(() => releases.length >= 1, "N2a create is pending");
    await settleAfter(clock, startP, NR._test.CREATE_DEADLINE_MS, "N2a create deadline");
    clock.warp(NR._test.CREATE_BACKOFF_MIN_MS);
    await clock.flushDue();
    await drain(20);
    assert.strictEqual(releases.length, 1, "MEDIUM-A: hung create still occupies the kind slot");
    releases[0]();
    await drain(40);
    assert.ok(factory.live.every((w) => w.kind !== "world" || w.dead), "N2a: late create was terminated");
    assert.ok(factory.liveKind("world") <= 1, "N2a: late create did not become a second live worker");
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "N2a stop");
    assert.strictEqual(factory.liveCount(), 0, "MEDIUM-A: late create did not survive stop");
    assert.strictEqual(clock.pending().length, 0);
  }

  // --- M5b: drop the post-setup running check ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    let hold;
    const { opts } = startOpts(factory);
    opts.afterCreateHold = () => new Promise((resolve) => { hold = resolve; });
    const startP = NR.start("test", opts);
    startP.catch(() => {});
    await yieldUntil(() => typeof hold === "function", "M5b post-setup hold");
    assert.ok(!NR._test.workers().world, "M5b: worker is not assigned during the post-setup hold");
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "M5b stop");
    await startP.catch(() => {});
    if (typeof hold === "function") hold();
    await drain(40);
    assert.strictEqual(NR.isRunning(), false, "M5b: stop won");
    assert.ok(!NR._test.workers().world, "M5b: post-setup running check discarded the worker");
    assert.strictEqual(factory.liveCount(), 0, "M5b: created worker was terminated after stop");
    assert.strictEqual(clock.pending().length, 0, "M5b: no timers after stop");
  }

  // --- N3b: backoff stays capped so retries continue ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    let worldTries = 0;
    const { opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      worldTries += 1;
      return Promise.reject(new Error("always fail"));
    };
    await NR.start("test", opts);
    for (let i = 0; i < 12; i += 1) {
      if (!clock.pending().length) break;
      clock.warp(NR._test.CREATE_BACKOFF_MAX_MS);
      await clock.flushDue();
      await drain(20);
    }
    assert.ok(worldTries >= 8, `N3b: enough failures to pass the cap ramp (tries=${worldTries})`);
    const tries = worldTries;
    clock.warp(NR._test.CREATE_BACKOFF_MAX_MS);
    await clock.flushDue();
    await drain(20);
    assert.ok(worldTries > tries, "N3b: uncapped backoff would have waited too long to retry");
    assertNoNames(logs, "N3b");
    await NR.stop();
    assert.strictEqual(clock.pending().length, 0);
  }

  // --- N5: no timers after stop (scan, recognize deadline, backoff) ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory({ hangRecognize: true, hangRecognizeKind: "world" });
    const NR = await loadReader(clock, logs);
    const { opts } = startOpts(factory);
    await NR.start("test", opts);
    const tickP = clock.kick();
    await yieldUntil(() => factory.inFlight() >= 1, "N5 recognize in flight");
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "N5 stop during recognize");
    await tickP.catch(() => {});
    assert.strictEqual(clock.pending().length, 0, "N5: no timers after stop during recognize");
  }
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    let worldTries = 0;
    const { opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      worldTries += 1;
      return Promise.reject(new Error("always fail"));
    };
    await NR.start("test", opts);
    assert.ok(clock.pending().length >= 1, "N5: backoff timer is armed");
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "N5 stop during backoff");
    assert.strictEqual(clock.pending().length, 0, "N5: no timers after stop during backoff");
    assert.ok(worldTries >= 1);
  }

  function paintStuckHudFromApp(st) {
    const appSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
    const match = appSrc.match(/function applyReaderStuckHud\([\s\S]*?\n\}/);
    assert.ok(match, "app.js exposes applyReaderStuckHud for the UI window");
    const el = { textContent: "", hidden: true };
    const apply = new Function(`${match[0]}; return applyReaderStuckHud;`)();
    apply(el, st);
    return el;
  }

  function assertStuckHud(logs, NR, label) {
    assert.ok(NR._test.readerStuck(), `${label}: reader stuck flag`);
    assert.ok(
      logs.some((row) => /reader stuck, reload the overlay/.test(String(row.message || ""))),
      `${label}: rate-limited stuck log`,
    );
    assert.ok(
      (logs.reports || []).some((st) => st && st.readerStuck && st.health === NR._test.STUCK_HUD),
      `${label}: existing reader-to-UI status path`,
    );
    const el = paintStuckHudFromApp(logs.reports[logs.reports.length - 1]);
    assert.strictEqual(el.textContent, "reader stuck, reload the overlay", `${label}: HUD textContent`);
    assert.strictEqual(el.hidden, false, `${label}: HUD visible`);
    assertNoNames(logs, label);
  }

  // --- HIGH-D: hung create is abandoned after 2x deadline and scanning recovers ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    let worldTries = 0;
    const { scans, opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      worldTries += 1;
      if (worldTries === 1) return new Promise(() => {});
      return factory.create(kind);
    };
    const startP = NR.start("test", opts);
    startP.catch(() => {});
    await settleAfter(clock, startP, NR._test.CREATE_DEADLINE_MS, "HIGH-D hung create deadline");
    assert.strictEqual(worldTries, 1, "HIGH-D: first create still hung");
    clock.warp(NR._test.CREATE_ABANDON_MS);
    await kickUntil(clock, () => worldTries >= 2, "HIGH-D replacement create");
    assert.ok(worldTries >= 2, "HIGH-D: abandonment allowed one replacement create");
    await runScans(clock, scans, 2, factory);
    assert.ok(scans.count >= 2, "HIGH-D: scanning recovered after abandoning the hung create");
    assert.strictEqual(factory.liveKind("world"), 1, "HIGH-D: replacement is the one live world worker");
    assert.ok(factory.liveKind("world") + factory.live.filter((w) => w.kind === "world" && w.dead).length <= 2);
    assert.strictEqual(NR._test.readerStuck(), false, "HIGH-D: abandon without ceiling does not set stuck");
    await NR.stop();
  }

  // --- HIGH-D: 2-per-kind ceiling degrades the kind and shows the HUD ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    let worldTries = 0;
    const { opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      worldTries += 1;
      return new Promise(() => {});
    };
    const startP = NR.start("test", opts);
    startP.catch(() => {});
    await settleAfter(clock, startP, NR._test.CREATE_DEADLINE_MS, "HIGH-D ceiling first deadline");
    clock.warp(NR._test.CREATE_ABANDON_MS);
    const tick2 = clock.pending().length ? clock.kick() : Promise.resolve();
    tick2.catch(() => {});
    await yieldUntil(() => worldTries >= 2, "HIGH-D ceiling replacement create");
    await settleAfter(clock, tick2, NR._test.CREATE_DEADLINE_MS, "HIGH-D ceiling second deadline");
    clock.warp(NR._test.CREATE_ABANDON_MS);
    await drain(20);
    NR._test.kindOccupancy("world");
    const tries = worldTries;
    if (clock.pending().length) {
      const tick3 = clock.kick();
      tick3.catch(() => {});
      await settleAfter(clock, tick3, NR._test.CREATE_BACKOFF_MAX_MS, "HIGH-D ceiling refuse");
    }
    assert.strictEqual(worldTries, tries, "HIGH-D: ceiling refused a third real create");
    assert.ok(NR._test.kindDegraded().world, "HIGH-D: kind stays degraded at the ceiling");
    assert.ok(NR._test.kindOccupancy("world").real <= NR._test.REAL_CEILING, "HIGH-D: hard ceiling of 2 real");
    assertStuckHud(logs, NR, "HIGH-D ceiling");
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "HIGH-D ceiling stop");
    assert.strictEqual(NR._test.readerStuck(), false, "HIGH-D: stop clears stuck");
    assert.strictEqual(NR._test.kindDegraded().world, false, "HIGH-D: stop clears kindDegraded");
  }

  // --- HIGH-D: hung terminate is abandoned so one replacement can start ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory({ hangTerminate: true });
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);
    await runScans(clock, scans, 1, factory);
    NR._test.setRecycleJobs("world", Budget.WORKER_RECYCLE_JOBS);
    const tickP = clock.kick();
    await settleAfter(clock, tickP, NR._test.TERMINATE_WAIT_MS, "HIGH-D hung terminate deadline");
    clock.warp(NR._test.TERMINATE_ABANDON_MS);
    await kickUntil(clock, () => NR._test.workers().world, "HIGH-D replacement after hung terminate");
    assert.ok(NR._test.workers().world, "HIGH-D: replacement world worker after hung terminate");
    assert.ok(factory.liveKind("world") <= 2, "HIGH-D: at most 2 real world workers");
    const after = scans.count;
    await runScans(clock, scans, 1);
    assert.ok(scans.count > after, "HIGH-D: scanning continues after hung terminate abandon");
    assert.strictEqual(NR._test.readerStuck(), false, "HIGH-D: hung terminate abandon does not set stuck");
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "HIGH-D hung terminate stop");
  }

  function loadMainHostReport() {
    const mainSrc = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
    const match = mainSrc.match(/function applyReaderHostReport\([\s\S]*?\n\}/);
    assert.ok(match, "main.js applyReaderHostReport is the clearable merge");
    return new Function(`${match[0]}; return applyReaderHostReport;`)();
  }

  function loadWriteScanState() {
    const appSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
    const apply = appSrc.match(/function applyReaderStuckHud\([\s\S]*?\n\}/);
    const write = appSrc.match(/function writeScanState\([\s\S]*?\n\}/);
    assert.ok(apply && write, "app.js writeScanState is extractable");
    return new Function(`const READER_STUCK_TEXT = "reader stuck, reload the overlay";\n${apply[0]}\n${write[0]}; return writeScanState;`)();
  }

  // --- Q2: a late abandoned item is terminated and its slot is freed ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const releases = [];
    let worldTries = 0;
    const { scans, opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      worldTries += 1;
      if (worldTries === 1) {
        return new Promise((resolve) => {
          releases.push(() => resolve(factory.create(kind)));
        });
      }
      return factory.create(kind);
    };
    const startP = NR.start("test", opts);
    startP.catch(() => {});
    await settleAfter(clock, startP, NR._test.CREATE_DEADLINE_MS, "Q2 create deadline");
    clock.warp(NR._test.CREATE_ABANDON_MS);
    await kickUntil(clock, () => worldTries >= 2 && NR._test.workers().world, "Q2 replacement live");
    const liveAfterReplace = NR._test.workers().world;
    assert.ok(liveAfterReplace, "Q2: replacement is assigned");
    releases[0]();
    await drain(40);
    const late = factory.live.find((w) => w.kind === "world" && w !== liveAfterReplace);
    assert.ok(late && late.dead, "Q2: late abandoned create was terminated");
    assert.strictEqual(factory.liveKind("world"), 1, "Q2: slot did not keep a second live worker");
    assert.strictEqual(NR._test.kindOccupancy("world").abandoned, 0, "Q2: abandoned slot was freed");
    await runScans(clock, scans, 1, factory);
    assert.ok(scans.count >= 1, "Q2: scanning continues after the late terminate");
    await NR.stop();
  }

  // --- MEDIUM-F: stuck sets only on degrade; clears on recovery, stop/start, reload ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const releases = [];
    const { opts } = startOpts(factory);
    opts.createWorker = (kind) => {
      if (kind !== "world") return factory.create(kind);
      return new Promise((resolve) => {
        releases.push(() => resolve(factory.create(kind)));
      });
    };
    const startP = NR.start("test", opts);
    startP.catch(() => {});
    await settleAfter(clock, startP, NR._test.CREATE_DEADLINE_MS, "MEDIUM-F first deadline");
    clock.warp(NR._test.CREATE_ABANDON_MS);
    const tick2 = clock.pending().length ? clock.kick() : Promise.resolve();
    tick2.catch(() => {});
    await yieldUntil(() => releases.length >= 2, "MEDIUM-F second create");
    await settleAfter(clock, tick2, NR._test.CREATE_DEADLINE_MS, "MEDIUM-F second deadline");
    clock.warp(NR._test.CREATE_ABANDON_MS);
    await drain(20);
    NR._test.kindOccupancy("world");
    assert.ok(NR._test.kindDegraded().world, "MEDIUM-F: ceiling sets kindDegraded");
    assertStuckHud(logs, NR, "MEDIUM-F set");

    const beforeRelease = factory.liveKind("world");
    releases[0]();
    await drain(40);
    assert.ok(factory.live.filter((w) => w.kind === "world").some((w) => w.dead), "MEDIUM-F: recovered abandoned item was terminated");
    assert.ok(NR._test.kindOccupancy("world").real < NR._test.REAL_CEILING, "MEDIUM-F: occupancy dropped below the ceiling");
    assert.strictEqual(NR._test.kindDegraded().world, false, "MEDIUM-F: clear on recovery");
    assert.strictEqual(NR._test.readerStuck(), false, "MEDIUM-F: stuck clears on recovery");
    assert.ok(factory.liveKind("world") <= Math.max(1, beforeRelease), "MEDIUM-F: no extra live worker after recovery");

    const tick3 = clock.pending().length ? clock.kick() : Promise.resolve();
    tick3.catch(() => {});
    await yieldUntil(() => releases.length >= 3, "MEDIUM-F third create after recovery");
    await settleAfter(clock, tick3, NR._test.CREATE_DEADLINE_MS, "MEDIUM-F third deadline");
    clock.warp(NR._test.CREATE_ABANDON_MS);
    await drain(20);
    NR._test.kindOccupancy("world");
    assert.ok(NR._test.kindDegraded().world, "MEDIUM-F: ceiling can set stuck again");
    await settleAfter(clock, NR.stop(), NR._test.TERMINATE_WAIT_MS, "MEDIUM-F stop");
    assert.strictEqual(NR._test.readerStuck(), false, "MEDIUM-F: clear on stop");
    assert.strictEqual(NR._test.kindDegraded().world, false, "MEDIUM-F: kindDegraded clears on stop");
    const last = logs.reports[logs.reports.length - 1];
    assert.strictEqual(last && last.readerStuck, false, "MEDIUM-F: host report cleared stuck on stop");

    const merge = loadMainHostReport();
    const sticky = merge({ allowed: true, readerStuck: true, health: "reader stuck, reload the overlay" }, { readerStuck: false });
    assert.strictEqual(sticky.readerStuck, false, "MEDIUM-F: reload merge clears sticky true");
    assert.strictEqual(sticky.health, "", "MEDIUM-F: reload merge clears leftover health");
    const write = loadWriteScanState();
    const el = { textContent: "reader stuck, reload the overlay", hidden: false };
    write(el, "Reader on", false);
    assert.strictEqual(el.textContent, "Reader on", "MEDIUM-F: setScanState shows other messages after clear");
    assert.strictEqual(el.hidden, false);
    const appSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
    assert.ok(
      /reportReaderHostState\(\{\s*readerStuck:\s*false\s*\}\)/.test(appSrc),
      "MEDIUM-F: reader-host init reports readerStuck: false",
    );
  }

  clearInterval(keepAlive);
  console.log("ocr recycle owns worker OK");
  console.log("# done test_ocr_recycle_owns_worker.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
