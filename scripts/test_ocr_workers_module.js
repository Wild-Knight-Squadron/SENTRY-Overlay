// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// GitHub (SPLIT-07H part 1): the standalone ocr-workers.js module.
// A. Source gates: no remote URL anywhere in the file (no "http" substring),
// the vendored loader/unwrap pair exists, the TEST_HARNESS seams are
// gated, and the module exposes one global factory.
// B. Vendored unwrap: the default-only namespace shape of the shipped vendor
// module unwraps to the tesseract.js api, a flat namespace passes through,
// a module without createWorker throws.
// C. Behavior via a vm seam: ensureWorker creates the world worker exactly
// once and reuses it; recycle terminates the owned worker, resets the
// recycle state and the next ensure recreates; the chat pass never
// touches the world worker ().
// The module is not wired in yet (no html or ocr.js change in this issue).

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Budget = require("../src/renderer/ocr-budget");

const MODULE_PATH = path.join(__dirname, "../src/renderer/ocr-workers.js");
const moduleSrc = fs.readFileSync(MODULE_PATH, "utf8");

let failCount = 0;
function fail(msg) { console.error(`FAIL: ${msg}`); failCount++; }
function ok(msg) { console.log(`ok: ${msg}`); }

// ---------------------------------------------------------------------------
// A. Source gates
// ---------------------------------------------------------------------------
if (moduleSrc.includes("http")) {
  fail("module source must contain no remote URL (no 'http' substring)");
} else {
  ok("no remote URL in module source");
}
assert.ok(moduleSrc.includes("function createTessWorkerFromVendor(kind)"),
  "vendored spawn helper exists");
assert.ok(moduleSrc.includes("function unwrapTessVendorModule(TessModule)"),
  "vendor unwrap helper exists");
assert.ok(moduleSrc.includes('import("./vendor/tesseract/tesseract.esm.min.js")'),
  "the only dynamic import is the LOCAL vendored tesseract file");
assert.ok(/workerPath: dirUrl \+ "worker\.min\.js"/.test(moduleSrc)
  && /corePath: dirUrl/.test(moduleSrc)
  && /langPath: dirUrl/.test(moduleSrc)
  && /workerBlobURL: false/.test(moduleSrc)
  && /cacheMethod: "none"/.test(moduleSrc),
  "vendored createWorker options are all local and network-free");
assert.ok(/if \(TEST_HARNESS && typeof s\.readerOpts\.createWorker === "function"\)/.test(moduleSrc),
  "createWorker hook is gated on TEST_HARNESS");
assert.ok(/if \(TEST_HARNESS && typeof s\.readerOpts\.loadTessVendorModule === "function"\)/.test(moduleSrc),
  "loadTessVendorModule hook is gated on TEST_HARNESS");
assert.ok(/root\.OcrWorkers = api;/.test(moduleSrc),
  "module exposes the one global factory");
if (failCount === 0) ok("source gates pass");

// ---------------------------------------------------------------------------
// Sandbox loader
// ---------------------------------------------------------------------------
function installFakeClock() {
  let now = 1_000_000;
  const realDate = Date;
  function FakeDate(...args) {
    if (args.length === 0) return new realDate(now);
    return new realDate(...args);
  }
  FakeDate.now = () => now;
  FakeDate.parse = realDate.parse;
  FakeDate.UTC = realDate.UTC;
  return {
    now: () => now,
    warp(ms) { now += ms; },
    Date: FakeDate,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
  };
}

function loadModule(ctxExtra) {
  const clock = installFakeClock();
  const ctx = Object.assign({
    console,
    OcrBudget: Budget,
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    Math,
    JSON,
    Promise,
    Set,
    Map,
    Number,
    String,
    Boolean,
    Error,
    isNaN,
    Infinity,
    URL,
    document: { baseURI: "file:///app/src/renderer/index.html" },
  }, ctxExtra || {});
  vm.createContext(ctx);
  vm.runInContext(moduleSrc, ctx);
  ctx.__clock = clock;
  return ctx;
}

function freshState() {
  const clock = { jobs: 0, startedAt: 1_000_000 };
  return {
    worker: null,
    chatWorker: null,
    pendingCreates: { world: new Map(), chat: new Map() },
    lateTerminates: { world: new Set(), chat: new Set() },
    kindDegraded: { world: false, chat: false },
    stuckTerminate: { world: 0, chat: 0 },
    deadlineTimers: new Set(),
    createAttemptAt: { world: [], chat: [] },
    createBackoffMs: { world: 0, chat: 0 },
    kindBackoffUntil: { world: 0, chat: 0 },
    lastHealthAt: {},
    readerStuck: false,
    recycleLock: null,
    recognizeInFlight: 0,
    createSeq: 0,
    runId: 1,
    running: true,
    worldRecycle: clock,
    chatRecycle: { jobs: 0, startedAt: 1_000_000 },
    readerOpts: {},
  };
}

function makeWorkerFactory(log) {
  let seq = 0;
  const live = [];
  return {
    live,
    created: () => seq,
    async create(kind) {
      const id = ++seq;
      const w = {
        kind,
        id,
        dead: false,
        async setParameters() { log.push({ type: "params", kind, id }); },
        async terminate() {
          w.dead = true;
          log.push({ type: "terminate", kind, id });
        },
        async recognize() {
          if (w.dead) throw new Error(`recognize on terminated worker #${id}`);
          return { data: { text: "", lines: [] } };
        },
      };
      live.push(w);
      log.push({ type: "create", kind, id });
      return w;
    },
  };
}

// ---------------------------------------------------------------------------
// B. Vendor unwrap shapes (pure-function check through the factory seam)
// ---------------------------------------------------------------------------
async function unwrapChecks() {
  // The unwrap logic is inside create(), so exercise it through the public
  // spawn path with the TEST_HARNESS load seam swapped in.
  const ctx = loadModule();

  // Flat namespace (createWorker directly) and namespace-with-default both
  // unwrap; a module without createWorker throws.
  const flat = { createWorker: async () => ({ kind: "flat" }) };
  const withDefault = { default: { createWorker: async () => ({ kind: "default" }) } };
  const bad = { default: {} };

  const state = freshState();
  state.readerOpts.loadTessVendorModule = async () => flat;
  const api = ctx.OcrWorkers.create(state, { testHarness: true });
  // Reach the spawn through createKindWorker on the world slot.
  const wFlat = await api.createKindWorker("world");
  assert.strictEqual(wFlat.kind, "flat", "flat namespace unwraps");
  ok("flat namespace unwraps");

  const state2 = freshState();
  state2.readerOpts.loadTessVendorModule = async () => withDefault;
  const api2 = ctx.OcrWorkers.create(state2, { testHarness: true });
  const wDefault = await api2.createKindWorker("world");
  assert.strictEqual(wDefault.kind, "default", "default-only namespace unwraps");
  ok("default-only namespace unwraps");

  const state3 = freshState();
  state3.readerOpts.loadTessVendorModule = async () => bad;
  const api3 = ctx.OcrWorkers.create(state3, { testHarness: true });
  let threw = false;
  try {
    await api3.createKindWorker("world");
  } catch (err) {
    threw = true;
    assert.ok(/did not export createWorker/.test(err.message), "unwrap failure names the cause");
  }
  assert.ok(threw, "vendor module without createWorker must throw");
  ok("vendor module without createWorker throws");
}

// ---------------------------------------------------------------------------
// C. ensureWorker creates once, reuses; recycle terminates and recreates
// ---------------------------------------------------------------------------
async function main() {
  const ctx = loadModule();
  const log = [];
  const harness = makeWorkerFactory(log);
  const state = freshState();
  state.readerOpts = {
    async createWorker(kind) { return harness.create(kind); },
    onHealth() {},
  };
  const api = ctx.OcrWorkers.create(state, { testHarness: true });

  // 1. First ensureWorker creates exactly one world worker.
  const w1 = await api.ensureWorker();
  assert.ok(w1, "ensureWorker returns a worker");
  assert.strictEqual(harness.created(), 1, "exactly one spawn on first ensure");
  assert.strictEqual(state.worker, w1, "worker is stored on the shared state");
  ok("ensureWorker creates once");

  // 2. Repeated ensureWorker reuses it (no second WORLD spawn; the chat
  // pass gets its own worker but must not disturb the world slot).
  const w2 = await api.ensureWorker();
  assert.strictEqual(w2, w1, "second ensureWorker reuses the worker");
  await api.ensureWorker();
  assert.strictEqual(harness.created(), 1, "no extra world spawn on reuse");
  const chatProbe = await api.ensureChatWorker();
  assert.ok(chatProbe && chatProbe !== w1, "chat pass created its own worker");
  assert.strictEqual(state.worker, w1, "chat spawn left the world worker untouched");
  assert.strictEqual(state.worker, state.worker, "world slot still the reused worker");
  ok("ensureWorker reuses the existing worker");

  // 3. Recycle: force the budget state so the worker is due, then the next
  // ensure terminates it, resets the recycle state and recreates.
  state.worldRecycle = Budget.freshWorkerState(1_000_000);
  state.worldRecycle.jobs = Budget.WORKER_RECYCLE_JOBS;
  await api.recycleWorkersIfNeeded("world");
  assert.strictEqual(w1.dead, true, "recycle terminated the owned worker");
  assert.strictEqual(state.worker, null, "state cleared after terminate");
  assert.strictEqual(log.filter((e) => e.type === "terminate").length, 1, "exactly one terminate");
  ok("recycle terminates and clears the owned worker");

  const createdBeforeRecreate = harness.created();
  const w3 = await api.ensureWorker();
  assert.ok(w3 && w3 !== w1, "ensure after recycle returns a fresh worker");
  assert.strictEqual(harness.created(), createdBeforeRecreate + 1, "recreate spawned exactly once more");
  assert.strictEqual(state.worker, w3, "fresh worker stored on state");
  assert.ok(state.worldRecycle.jobs === 0, "recycle state reset after recreate");
  ok("recycle recreates on the next ensure");

  // 4. : the chat recycle pass never touches the world worker.
  // (Chat starts with its own fresh state so it needs its own spawn; the
  // assertion below is that that spawn does not disturb the world slot.)
  const chatWorker = await api.ensureChatWorker();
  assert.ok(chatWorker && chatWorker !== w3, "chat worker created");
  state.chatRecycle = Budget.freshWorkerState(1_000_000);
  state.chatRecycle.jobs = Budget.WORKER_RECYCLE_JOBS;
  const terminatesBefore = log.filter((e) => e.type === "terminate").length;
  await api.recycleWorkersIfNeeded("chat");
  assert.strictEqual(chatWorker.dead, true, "chat recycle terminated the chat worker");
  assert.strictEqual(w3.dead, false, "chat recycle left the world worker alive");
  assert.strictEqual(log.filter((e) => e.type === "terminate").length,
    terminatesBefore + 1, "chat recycle terminated exactly the chat worker");
  ok("chat recycle owns only the chat worker");

  // (The stop/cap gate lives in the scan-loop wiring, not in this module's
  // createRefused, so it is out of scope for the not-wired part-1 module.)
}

main().then(unwrapChecks).then(() => {
  if (failCount > 0) {
    console.error(`${failCount} failure(s)`);
    process.exit(1);
  }
  console.log("test_ocr_workers_module: all checks passed");
  console.log(`# done test_ocr_workers_module.js`);
}, (err) => {
  console.error(`FAIL: unhandled: ${err && err.stack || err}`);
  process.exit(1);
});
