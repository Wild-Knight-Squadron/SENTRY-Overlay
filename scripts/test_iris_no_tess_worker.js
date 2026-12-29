// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// (GitHub ): two 0.1.138 failures, both fixed on
// overlay-dev/t1390-ocr-iris-no-tess-worker:
// 1. spawnTessWorker called Tesseract.createWorker on the raw ES-module
// namespace. The vendored file exports only `default`, so every world
// worker create threw "Tesseract.createWorker is not a function" and the
// reader sat in the 60 s create backoff. The vendor module is now
// unwrapped (namespace.default) with a clear error when no createWorker
// is found on either shape.
// 2. With nameReaderEngine=iris, start() still awaited ensureWorker() and
// tick() bailed while the world worker was null, so IRIS never scanned a
// frame (frames=0 names=0, "world OCR worker missing" every 60 s). The
// iris path now skips the tesseract world worker requirement entirely and
// creates it lazily only when the session falls back.

// Pattern copied from test_iris_integration.js: read src/renderer/ocr.js,
// flip TEST_HARNESS on, run it in a vm sandbox with fake timers, stub the
// worker/iris seams via readerOpts.

// supervisor correction: case 1 loads the ACTUAL vendored
// src/renderer/vendor/tesseract/tesseract.esm.min.js (globalThis.self set for
// the UMD bundle), asserts its real export shape (namespace has no flat
// createWorker; default.createWorker is a function) and passes that real
// module through the production unwrap. No stub-only coverage.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Budget = require("../src/renderer/ocr-budget");
const NameParse = require("../src/renderer/name-parse");
const ChatRegion = require("../src/renderer/chat-region");

const diskSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr.js"), "utf8");
assert.ok(diskSrc.includes("const TEST_HARNESS = false;"), "production leaves TEST_HARNESS off");
// SPLIT-07H (): spawnTessWorker / createTessWorkerFromVendor and the local
// vendor import moved into ocr-workers.js; the gates read the module.
const workersSrcForGates = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr-workers.js"), "utf8");
assert.ok(
  workersSrcForGates.includes("return createTessWorkerFromVendor(kind);"),
  "spawnTessWorker delegates to the vendor unwrap",
);
assert.ok(
  workersSrcForGates.includes('return import("./vendor/tesseract/tesseract.esm.min.js");'),
  "production still imports the local vendored module (no CDN)",
);

const workersSrc = workersSrcForGates;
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
    videoWidth: 1920,
    videoHeight: 1080,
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
    async advanceToNext() {
      const next = this.pending()[0];
      if (!next) throw new Error("no timers to fire");
      if (next.at > now) now = next.at;
      timers.delete(next.id);
      await next.fn();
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

function drain(n) {
  let p = Promise.resolve();
  for (let i = 0; i < (n || 30); i += 1) p = p.then(() => new Promise((r) => setImmediate(r)));
  return p;
}

function emptyResult(id) {
  return {
    data: {
      text: `Pilot${id}`,
      lines: [{
        text: `[GLOBAL] Pilot${id}: hi`,
        confidence: 80,
        bbox: { x0: 10, y0: 10, x1: 80, y1: 24 },
        words: [],
      }],
    },
  };
}

// Tesseract worker stub for both kinds; records the canvas size per pass.
// failCreate: kinds whose create always rejects. failCreateOnce: kinds whose
// FIRST create rejects and later creates succeed (the iris->tesseract
// fallback create path).
function makeTessFactory(captures, opts) {
  const o = opts || {};
  const failedOnce = { world: false, chat: false };
  let seq = 0;
  return {
    create(kind) {
      const boom = () => Promise.reject(new Error(`stub ${kind} create boom`));
      if (o.failCreate && o.failCreate.includes(kind)) return boom();
      if (o.failCreateOnce && o.failCreateOnce.includes(kind)) {
        if (!failedOnce[kind]) {
          failedOnce[kind] = true;
          return boom();
        }
      }
      const id = ++seq;
      const w = {
        id,
        kind,
        dead: false,
        async recognize(canvas, label) {
          captures.push({ kind, w: canvas.width, h: canvas.height });
          return emptyResult(id);
        },
        async terminate() { w.dead = true; },
      };
      return Promise.resolve(w);
    },
  };
}

// Iris stub worker: same readFrame API as the real IrisReader (/).
function makeIrisStub(captures, failRead) {
  const state = { calls: 0 };
  return {
    state,
    worker() {
      return {
        async readFrame(frameBytes, width, height, windowHeight) {
          captures.push({ kind: "iris", w: width, h: height, windowHeight });
          state.calls += 1;
          if (failRead) throw new Error("stub iris reader boom");
          return emptyResult(7);
        },
        async terminate() {},
      };
    },
  };
}

async function loadReader(clock, logs) {
  const ctx = {
    window: { sentryOverlay: { appendLog: async (row) => { logs.push(row); } } },
    console,
    document: { createElement: () => makeCanvas(), baseURI: "file:///app/src/renderer/index.html" },
    ImageData: ImageDataStub,
    navigator: { mediaDevices: {} },
    OcrBudget: Budget,
    NameParse,
    ChatRegion,
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    URL,
    Math, JSON, Promise, Uint8ClampedArray, Set, Map, Number, String, Boolean, Error,
  };
  vm.createContext(ctx);
  vm.runInContext(`${workersSrc}\n${ocrSrc}\nthis.NameReader = NameReader;`, ctx);
  return ctx.NameReader;
}

function baseOpts() {
  const scans = { count: 0, last: null };
  return {
    scans,
    base: {
      video: makeVideo(),
      intervalMs: 800,
      onTags: (tags) => {
        scans.count += 1;
        scans.last = tags;
      },
    },
  };
}

(async () => {
  const keepAlive = setInterval(() => {}, 1 << 30);
  const logs = [];

  // --- Case 1: vendored module unwrap (the createWorker TypeError fix) ---
  // supervisor correction: load the ACTUAL vendored
  // tesseract.esm.min.js, assert its real export shape, and pass that real
  // module through the unwrap. A hand-built stub would still pass if the
  // vendored export shape changed, so the real file is the primary case.
  {
    // The vendored UMD bundle is written against a browser global `self`
    // (module.exports = r(self, ...)). Node has no `self`, so set it before
    // the import evaluates the bundle. Restored after.
    const hadSelf = Object.prototype.hasOwnProperty.call(globalThis, "self");
    const savedSelf = globalThis.self;
    if (!hadSelf) globalThis.self = globalThis;
    let vendorNs;
    try {
      vendorNs = await import(require("node:url").pathToFileURL(
        path.join(__dirname, "..", "src", "renderer", "vendor", "tesseract", "tesseract.esm.min.js"),
      ).href);
    } finally {
      if (!hadSelf) delete globalThis.self;
      else globalThis.self = savedSelf;
    }
    assert.ok(vendorNs, "vendor module imported");
    // The shipped file exports ONLY default (`export { tesseract_min as default }`).
    assert.strictEqual(
      typeof vendorNs.createWorker,
      "undefined",
      "real vendor namespace has no flat createWorker (the 0.1.138 failure shape)",
    );
    assert.ok(vendorNs.default, "real vendor module has a default export");
    assert.strictEqual(
      typeof vendorNs.default.createWorker,
      "function",
      "default.createWorker is a function on the real vendored file",
    );
    assert.strictEqual(
      typeof vendorNs.default.createScheduler,
      "function",
      "default.createScheduler is a function (real tesseract.js 5.1.1 api)",
    );
    // Pass the REAL imported module through the production unwrap.
    const clock = installFakeTimers();
    const NR = await loadReader(clock, logs);
    const unwrapped = NR._test.unwrapVendor(vendorNs);
    assert.strictEqual(
      unwrapped,
      vendorNs.default,
      "unwrap of the real vendor module resolves to default.createWorker",
    );
    assert.strictEqual(typeof unwrapped.createWorker, "function", "unwrapped api has createWorker");
    // The stub shapes stay covered too (flat namespace, missing export).
    const calls = [];
    const fakeWorker = { async recognize() { return emptyResult(1); }, async terminate() {} };
    const withDefault = {
      default: {
        async createWorker(lang, oem, options) {
          calls.push({ lang, oem, options });
          return fakeWorker;
        },
      },
    };
    await NR._test.spawnVendor(withDefault);
    assert.strictEqual(calls.length, 1, "default-export namespace created the worker");
    assert.strictEqual(calls[0].lang, "eng", "vendor create called with eng");
    assert.strictEqual(calls[0].oem, 1, "vendor create called with LSTM_ONLY");
    assert.ok(calls[0].options && calls[0].options.workerPath, "workerPath set");
    assert.ok(calls[0].options.corePath, "corePath set");
    assert.ok(calls[0].options.langPath, "langPath set");
    assert.strictEqual(calls[0].options.workerBlobURL, false, "no blob worker");
    // Flat namespace shape stays accepted (future vendored re-export).
    await NR._test.spawnVendor({
      async createWorker() { calls.push({ flat: true }); return fakeWorker; },
    });
    assert.strictEqual(calls[calls.length - 1].flat, true, "flat namespace accepted");
    // Neither shape: a clear error instead of a TypeError at the call site.
    await assert.rejects(
      () => NR._test.spawnVendor({}),
      /did not export createWorker/,
      "module without createWorker rejected clearly",
    );
    await assert.rejects(
      () => NR._test.spawnVendor(null),
      /did not export createWorker/,
      "null module rejected clearly",
    );
    assert.throws(
      () => NR._test.unwrapVendor({ createWorker: 1 }),
      /did not export createWorker/,
      "non-function createWorker rejected by the pure unwrap too",
    );
    await drain(5);
  }

  // --- Case 2: iris start does NOT demand a tesseract world worker ---
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock, logs);
    const captures = [];
    const factory = makeTessFactory(captures, { failCreate: ["world", "chat"] });
    const iris = makeIrisStub(captures, false);
    const { scans, base } = baseOpts();
    const opts = Object.assign({}, base, {
      nameReaderEngine: "iris",
      createWorker: (kind) => factory.create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
    });
    await NR.start("test", opts);
    // The 0-frame symptom: no world create attempt, IRIS still reads frames.
    assert.strictEqual(NR._test.workers().world, null, "no tesseract world worker demanded on iris start");
    await clock.advanceToNext();
    await drain(30);
    assert.ok(iris.state.calls >= 1, "iris path scanned the frame without the world worker");
    assert.ok(scans.count >= 1, "iris tags flowed to onTags");
    assert.strictEqual(captures.filter((c) => c.kind === "world").length, 0, "no tesseract world read");
    await NR.stop();
  }

  // --- Case 3: tesseract engine keeps its worker requirement (regression) ---
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock, logs);
    const captures = [];
    const factory = makeTessFactory(captures, {});
    const { scans, base } = baseOpts();
    const opts = Object.assign({}, base, {
      nameReaderEngine: "tesseract",
      createWorker: (kind) => factory.create(kind),
    });
    await NR.start("test", opts);
    assert.ok(NR._test.workers().world, "tesseract engine created its world worker at start");
    await clock.advanceToNext();
    await drain(30);
    assert.ok(captures.filter((c) => c.kind === "world").length >= 1, "tesseract world pass ran");
    assert.ok(scans.count >= 1, "tesseract tags flowed to onTags");
    await NR.stop();
  }

  // --- Case 4: tesseract world create failure still backoffs (regression) ---
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock, logs);
    const captures = [];
    const factory = makeTessFactory(captures, { failCreate: ["world"] });
    const { base } = baseOpts();
    const opts = Object.assign({}, base, {
      nameReaderEngine: "tesseract",
      createWorker: (kind) => factory.create(kind),
    });
    await NR.start("test", opts);
    assert.strictEqual(NR._test.workers().world, null, "failed create leaves no worker");
    const afterStart = clock.pending();
    const next = afterStart[0];
    assert.ok(next && next.at - clock.now() > 0, "start scheduled a backoff, not an immediate tick");
    await clock.advanceToNext();
    await drain(30);
    assert.strictEqual(captures.filter((c) => c.kind === "world").length, 0, "no world pass without a worker");
    await NR.stop();
  }

  // --- Case 5: iris read failure falls back and lazily creates tesseract ---
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock, logs);
    const captures = [];
    // The fallback world create fails once (the 0.1.138 symptom: no world
    // worker exists when iris breaks), then succeeds. The read is downscaled
    // only on a pass AFTER the worker exists (the fallback pass reuses the
    // native-res canvas).
    const factory = makeTessFactory(captures, { failCreateOnce: ["world"] });
    const iris = makeIrisStub(captures, true); // every readFrame throws
    const { scans, base } = baseOpts();
    const opts = Object.assign({}, base, {
      nameReaderEngine: "iris",
      createWorker: (kind) => factory.create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
    });
    await NR.start("test", opts);
    await clock.advanceToNext();
    await drain(30);
    assert.strictEqual(NR._test.irisFailed(), true, "iris failure armed the session fallback");
    assert.strictEqual(NR._test.workers().world, null, "first fallback create failed; no world worker yet");
    // Tick 2: now the world worker exists and the tesseract pass runs.
    await clock.advanceToNext();
    await drain(30);
    const tess = captures.filter((c) => c.kind === "world");
    assert.ok(tess.length >= 1, "fallback lazily created the world worker and read");
    assert.strictEqual(tess[0].w, 1280, "fallback tesseract pass downscales once the worker exists");
    assert.ok(scans.count >= 1, "fallback tags flowed to onTags");
    await NR.stop();
  }

  await drain(10);
  clearInterval(keepAlive);
  console.log("# done test_iris_no_tess_worker.js");
})().catch((err) => {
  console.error("not ok test_iris_no_tess_worker.js");
  console.error(err && (err.stack || err.message || err));
  process.exitCode = 1;
});