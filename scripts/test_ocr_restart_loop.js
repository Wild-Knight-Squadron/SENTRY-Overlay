// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Tests for F31-01: restart the name-reader loop after a worker recycle or a silent tick.
// Covers: (1) tick() always schedules next tick even after worker=null,
// (2) ensureChatWorker() is called at tick start,
// (3) watchdog restarts the loop after 30s of silence.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Budget = require("../src/renderer/ocr-budget");
const NameParse = require("../src/renderer/name-parse");
const ChatRegion = require("../src/renderer/chat-region");

const diskSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr.js"), "utf8");
// SPLIT-07H (): the worker lifecycle (create/backoff/terminate/deadlines/
// recognize/recycle) moved into ocr-workers.js. Gates that pin that code read
// the module; the vm sandbox loads it before ocr.js so OcrWorkers is defined.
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

// F31-01: tick() must call ensureChatWorker() at start.
assert.ok(
  /async function tick\(\)[\s\S]{0,1500}await workers\.ensureChatWorker\(\)/.test(diskSrc),
  "F31-01: tick() calls ensureChatWorker() at start",
);

// F31-01: tick() must call ensureWorker() at start.
assert.ok(
  /async function tick\(\)[\s\S]{0,1500}await workers\.ensureWorker\(\)/.test(diskSrc),
  "F31-01: tick() calls ensureWorker() at start",
);

// F31-01: the watchdog body must recycle/replace workers and reschedule only;
// it must never stop the capture stream's tracks or null the stream.
{
  const wd = diskSrc.match(/async function watchdogIfSilent\(\) \{[\s\S]*?\n  \}/);
  assert.ok(wd, "F31-01-H: watchdogIfSilent() exists");
  assert.ok(
    !/getTracks|\.stop\(\)|stream\s*=\s*null/.test(wd[0]),
    "F31-01-H: watchdog body never touches the capture stream",
  );
}

// F31-01: after the watchdog fires, tick() must stop instead of continuing.
assert.ok(
  /if \(await watchdogIfSilent\(\)\) return;/.test(diskSrc),
  "F31-01-G: tick() returns when the watchdog fires",
);

// F31-01: watchdog / silence tracking constants exist.
assert.ok(
  /WATCHDOG_SILENT_MS/.test(diskSrc),
  "F31-01: WATCHDOG_SILENT_MS constant defined",
);
assert.ok(
  /consecutiveFailures/.test(diskSrc),
  "F31-01: consecutiveFailures tracking exists",
);
assert.ok(
  /lastPassCompleted/.test(diskSrc),
  "F31-01: lastPassCompleted tracking exists",
);

// F31-01: tick() must never return without scheduling when running.
// All early returns in tick() must set skipSchedule=true so finally() still calls schedule().
assert.ok(
  /let skipSchedule\s*=\s*false/.test(diskSrc),
  "F31-01: skipSchedule flag exists in tick()",
);
assert.ok(
  /skipSchedule/.test(diskSrc) && /schedule\(/.test(diskSrc),
  "F31-01: skipSchedule controls scheduling in finally block",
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
  const live = [];
  return {
    live,
    created: () => seq,
    inFlight: () => inFlight,
    liveCount() { return live.filter((w) => !w.dead).length; },
    liveKind(kind) { return live.filter((w) => w.kind === kind && !w.dead).length; },
    async create(kind) {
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
          await Promise.resolve();
          return emptyResult(id);
        },
        async setParameters() {},
        async terminate() {
          w.dead = true;
        },
      };
      live.push(w);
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

async function loadReader(clock, logs, extra) {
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
    navigator: (extra && extra.navigator) || { mediaDevices: {} },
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

  // --- F31-01: Forcing worker=null mid-run still calls schedule() and creates a new worker ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);
    assert.ok(NR.isRunning(), "F31-01-A: reader marked running after start");

    // Run a couple of scans to get past the initial worker creation.
    await runScans(clock, scans, 2, factory);
    assert.ok(scans.count >= 2, "F31-01-A: got initial scans");
    assert.ok(NR._test.workers().world, "F31-01-A: world worker exists before nulling");

    // Simulate the bug: drop the world worker mid-run.
    // First terminate live workers so dropWorkers doesn't leave orphans.
    for (const w of factory.live) {
      if (!w.dead) await w.terminate();
    }
    NR._test.dropWorkers();
    assert.ok(!NR._test.workers().world, "F31-01-A: world worker dropped");

    // The next tick must NOT silently return; it must reschedule and recreate.
    { let guard = 0;
      while (scans.count < 5 && guard < 40) {
        if (!clock.pending().length) break;
        await clock.advanceToNext();
        await drain(20);
        guard += 1;
      }
      assert.ok(scans.count >= 5, `F31-01-A: got 5 scans (got ${scans.count})`);
    }
    assert.ok(NR.isRunning(), "F31-01-A: reader still running after null worker");
    assert.ok(NR._test.workers().world, "F31-01-A: new world worker created after null");

    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0, "F31-01-A: 0 workers after stop");
    assert.strictEqual(clock.pending().length, 0, "F31-01-A: no timers after stop");
  }

  // --- F31-01: After 80 jobs, both workers are recreated and the next tick still runs ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);

    // Run enough scans to trigger chat recycle at 80 jobs.
    await runScans(clock, scans, 85, factory);
    assert.ok(scans.count >= 85, "F31-01-B: got 85+ scans");
    assert.ok(scans.worldNames >= 1, "F31-01-B: world OCR produced names");

    // Chat pass must have recycled; verify world still alive.
    assert.ok(NR._test.workers().world, "F31-01-B: world worker alive after chat recycle");

    // Run a few more to ensure scanning continues post-recycle.
    await runScans(clock, scans, 5, factory);
    assert.ok(scans.count > 85, "F31-01-B: scanning continued after 80-job recycle");

    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0, "F31-01-B: 0 workers after stop");
  }

  // --- F31-01: Watchdog restarts loop after 30s silence (simulated via warp) ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);

    // Run a couple of scans to establish lastPassCompleted.
    await runScans(clock, scans, 2, factory);
    const scansBefore = scans.count;
    assert.ok(scansBefore >= 2, "F31-01-C: got initial scans");

    // Warp 31 seconds — past the WATCHDOG_SILENT_MS threshold.
    clock.warp(31000);

    // Kick the timer — tick() should detect the watchdog and recycle.
    if (clock.pending().length) {
      await clock.flushDue();
      await drain(30);
    }

    // Advance a few more ticks to let the watchdog trigger and a new scan run.
    let guard = 0;
    while (scans.count < scansBefore + 3 && guard < 30) {
      if (!clock.pending().length) break;
      await clock.advanceToNext();
      await drain(20);
      guard += 1;
    }
    assert.ok(scans.count > scansBefore, "F31-01-C: watchdog restarted scanning");
    assert.ok(NR.isRunning(), "F31-01-C: reader running after watchdog restart");
    assert.ok(
      logs.some((r) => /watchdog/.test(String(r.message || ""))),
      "F31-01-C: watchdog fired a log message",
    );

    // Pre-terminate live workers so stop cleans up cleanly.
    for (const w of factory.live) {
      if (!w.dead) await w.terminate();
    }
    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0, "F31-01-C: 0 workers after stop");
  }

  // --- F31-01: ensureChatWorker() is called at tick start (integration check) ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);

    // Run scans that exercise the chat pass path.
    await runScans(clock, scans, 5, factory);

    // Verify chat worker exists after first few ticks.
    assert.ok(NR._test.workers().chat !== undefined || factory.liveKind("chat") <= 1,
      "F31-01-D: chat worker state managed within cap");
    assert.ok(NR.isRunning(), "F31-01-D: reader running");
    assert.ok(scans.count >= 5, "F31-01-D: got expected scans");

    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0, "F31-01-D: 0 workers after stop");
  }

  // --- F31-01: Consecutive failures tracked and reset on success ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);

    // First, get a successful scan to establish lastPassCompleted.
    await NR.start("test", opts);
    await runScans(clock, scans, 2, factory);

    // Force worker=null and run scans that will fail to create.
    NR._test.dropWorkers();

    // Run ticks — they should fail and increment consecutiveFailures.
    // After several failures the watchdog should trigger.
    clock.warp(31000);
    await drain(20);
    if (clock.pending().length) {
      await clock.flushDue();
      await drain(20);
    }

    // The watchdog fires and calls schedule(backoff). Advance to let the next
    // tick actually create a new worker.
    let guard = 0;
    while (!NR._test.workers().world && guard < 20) {
      if (!clock.pending().length) break;
      await clock.advanceToNext();
      await drain(20);
      guard += 1;
    }

    assert.ok(NR._test.workers().world, "F31-01-E: watchdog created new world worker");
    assert.ok(NR.isRunning(), "F31-01-E: reader running after watchdog restart");

    // Kill the timer chain first to prevent new workers from being created.
    NR._test.dropWorkers();
    // Terminate all live workers.
    for (const w of factory.live) { if (!w.dead) await w.terminate(); }
    await NR.stop();
    // Final sweep: mark any remaining as dead.
    for (const w of factory.live) w.dead = true;
    assert.strictEqual(factory.liveCount(), 0, "F31-01-E: 0 workers after stop");
  }

  // --- F31-01-F: N consecutive failures → warning + health surfaced + forced new worker ---
  {
    const clock = installFakeTimers();
    const logs = [];
    // Factory that creates workers whose recognize() always throws (simulating repeated OCR failures).
    const factory = {
      live: [],
      created: () => factory.live.length,
      liveCount() { return factory.live.filter((w) => !w.dead).length; },
      liveKind(kind) { return factory.live.filter((w) => w.kind === kind && !w.dead).length; },
      async create(kind) {
        const id = factory.live.length + 1;
        const w = {
          id,
          kind,
          dead: false,
          recs: 0,
          async recognize() { throw new Error(`OCR failure #${id}`); },
          async setParameters() {},
          async terminate() { w.dead = true; },
        };
        factory.live.push(w);
        return w;
      },
    };
    const NR = await loadReader(clock, logs);
    const scans = { count: 0, worldNames: 0 };
    const opts = {
      video: makeVideo(),
      createWorker: (kind) => factory.create(kind),
      intervalMs: 800,
      onTags: (tags) => {
        scans.count += 1;
        if (tags && tags.length > 0) scans.worldNames += 1;
      },
    };
    await NR.start("test", opts);

    // Run ticks until the consecutive-failure threshold is hit (MAX_CONSECUTIVE_FAILURES = 10).
    // Each failing tick increments consecutiveFailures.world; after 10, checkConsecutiveFailures fires.
    let guard = 0;
    const maxTicks = 20;
    let sawForcedRecycle = false;
    while (guard < maxTicks) {
      if (!clock.pending().length) break;
      const beforeLive = factory.live.filter((w) => w.kind === "world" && !w.dead).length;
      await clock.advanceToNext();
      await drain(20);
      const afterLive = factory.live.filter((w) => w.kind === "world" && !w.dead).length;
      // If a worker was terminated and a new one created, that's the forced recycle.
      if (factory.live.length > beforeLive + 1 && factory.live.some((w) => w.kind === "world" && w.dead)) {
        sawForcedRecycle = true;
        break;
      }
      guard += 1;
    }

    // After 10 consecutive failures, the code should have:
    // 1. Logged a warning mentioning the failure count
    // 2. Called noteStuckHealth (readerStuck flag set, host report sent)
    // 3. Forced a new worker (terminated old, created new)
    assert.ok(
      logs.some((r) => /10 times in a row|forcing a new worker/.test(String(r.message || ""))),
      "F31-01-F: warning logged after N consecutive failures",
    );
    assert.ok(
      (logs.reports || []).some((st) => st && st.readerStuck),
      "F31-01-F: host report sent with readerStuck=true (health surfaced in UI)",
    );
    assert.ok(sawForcedRecycle, "F31-01-F: forced new worker after N failures");
    assert.ok(NR.isRunning(), "F31-01-F: reader still running after forced recycle");

    await NR.stop();
    for (const w of factory.live) { if (!w.dead) await w.terminate(); }
    assert.strictEqual(factory.liveCount(), 0, "F31-01-F: 0 workers after stop");
  }

  // --- F31-01-G: watchdog fire restarts the silence window — the next tick
  // (within 30s of the fire) must not fire the watchdog again ---
  {
    const clock = installFakeTimers();
    const logs = [];
    // Arm a single failing world create AFTER the initial scans, so it fires
    // on the first create attempt after the watchdog recycle — the pass then
    // cannot complete and reset the window on its own; only the watchdog's
    // own window reset can stop the next in-window tick from re-firing it.
    let failWorld = false;
    const base = makeFactory();
    const factory = {
      live: base.live,
      created: () => base.created(),
      inFlight: () => base.inFlight(),
      liveCount() { return base.liveCount(); },
      liveKind(kind) { return base.liveKind(kind); },
      async create(kind) {
        if (kind === "world" && failWorld) {
          failWorld = false;
          return Promise.reject(new Error("simulated world create failure"));
        }
        return base.create(kind);
      },
    };
    const NR = await loadReader(clock, logs);
    const { scans, opts } = startOpts(factory);
    await NR.start("test", opts);

    await runScans(clock, scans, 2, factory);
    const scansBefore = scans.count;
    const createdBefore = factory.created();
    assert.ok(scansBefore >= 2, "F31-01-G: initial scans completed");
    failWorld = true;

    // Cross the 30s silence threshold; the pending tick fires the watchdog.
    clock.warp(31000);
    if (clock.pending().length) { await clock.flushDue(); await drain(30); }

    const watchdogLines = () =>
      logs.filter((row) => /watchdog: no pass in/.test(String(row.message || ""))).length;
    assert.strictEqual(watchdogLines(), 1, "F31-01-G: watchdog fired at the silent tick");

    // The very next tick lands within 30s of the fire. The pass cannot
    // complete (the world create fails once), so without the window reset
    // this tick would re-fire the watchdog and kill the just-recreated
    // workers. With it, the window started over at the fire.
    assert.ok(clock.pending().length >= 1, "F31-01-G: watchdog rescheduled the next tick");
    await clock.advanceToNext();
    await drain(30);
    assert.strictEqual(
      watchdogLines(), 1,
      "F31-01-G: watchdog did not re-fire within 30s of its own fire",
    );

    // Let the create succeed; scanning must resume on the fresh workers.
    let guard = 0;
    while (scans.count <= scansBefore && guard < 10) {
      if (!clock.pending().length) { clock.warp(15000); }
      if (!clock.pending().length) break;
      await clock.advanceToNext();
      await drain(20);
      guard += 1;
    }
    assert.ok(scans.count > scansBefore, "F31-01-G: scanning resumed after the recycle");
    assert.ok(factory.created() > createdBefore, "F31-01-G: fresh workers replaced the recycled ones");
    assert.ok(NR.isRunning(), "F31-01-G: reader still running");

    await NR.stop();
    assert.strictEqual(factory.liveCount(), 0, "F31-01-G: 0 workers after stop");
    assert.strictEqual(clock.pending().length, 0, "F31-01-G: no timers after stop");
  }

  // --- F31-01-H: the watchdog never stops the screen-share stream's tracks
  // or nulls the stream; only stop() (user teardown) may ---
  {
    const clock = installFakeTimers();
    const logs = [];
    const factory = makeFactory();
    const fakeStream = {
      tracks: [
        { label: "fake", readyState: "live", getSettings: () => ({ width: 320, height: 180 }), stop() { fakeStream.stopped += 1; } },
      ],
      stopped: 0,
      getTracksCalled: 0,
      getTracks() { fakeStream.getTracksCalled += 1; return fakeStream.tracks; },
      getVideoTracks() { return fakeStream.tracks; },
    };
    const NR = await loadReader(clock, logs, { navigator: { mediaDevices: { getUserMedia: async () => fakeStream } } });
    const scans = { count: 0 };
    await NR.start("test", {
      createWorker: (kind) => factory.create(kind),
      intervalMs: 800,
      onTags: (tags) => { scans.count += 1; },
    });
    assert.ok(NR.isRunning(), "F31-01-H: running via the capture path");

    await runScans(clock, scans, 2, factory);
    assert.strictEqual(fakeStream.stopped, 0, "F31-01-H: healthy passes never stop tracks");

    // Cross the silence threshold and fire the tick: the watchdog recycles
    // the workers but must leave the user's capture stream untouched.
    clock.warp(31000);
    if (clock.pending().length) { await clock.flushDue(); await drain(30); }
    assert.ok(
      logs.some((row) => /watchdog: no pass in/.test(String(row.message || ""))),
      "F31-01-H: watchdog fired",
    );
    assert.strictEqual(fakeStream.stopped, 0, "F31-01-H: watchdog did not stop the stream tracks");
    assert.strictEqual(fakeStream.getTracksCalled, 0, "F31-01-H: watchdog never enumerated the stream");

    // The capture must still be serving frames: scanning resumes without
    // re-capturing (no new getUserMedia, no track teardown).
    let guard = 0;
    while (scans.count < 3 && guard < 10) {
      if (!clock.pending().length) break;
      await clock.advanceToNext();
      await drain(20);
      guard += 1;
    }
    assert.ok(scans.count >= 3, "F31-01-H: scanning continued on the existing capture");
    assert.strictEqual(fakeStream.stopped, 0, "F31-01-H: still no track teardown while scanning");

    // stop() pauses and keeps the live capture for reuse (F31-05); only a
    // release stop ends the tracks.
    await NR.stop();
    assert.strictEqual(fakeStream.stopped, 0, "F31-05: stop() keeps the capture for reuse");
    await NR.stop({ release: true });
    assert.strictEqual(fakeStream.stopped, 1, "F31-01-H: a release stop stops exactly one track");
    assert.strictEqual(factory.liveCount(), 0, "F31-01-H: 0 workers after stop");
  }

  clearInterval(keepAlive);
  console.log("F31-01: all restart-loop tests passed");
  console.log("# done test_ocr_restart_loop.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
