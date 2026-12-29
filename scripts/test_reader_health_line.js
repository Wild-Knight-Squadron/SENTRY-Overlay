// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// (GPL-36): the periodic [reader] health line must carry engine,
// model names, captured frame size, capture fps, finder/reader p50 ms,
// confirmed names and rejects per minute and the iris->tesseract fallback
// count -- counts only, no handles, no names read, no image data -- and must
// stay inside the reader log-line budget.

// Pattern copied from test_iris_integration.js: read src/renderer/ocr.js from
// disk, flip TEST_HARNESS on, run it in a vm sandbox with fake timers, stub
// workers via the readerOpts seams.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Budget = require("../src/renderer/ocr-budget");
const NameParse = require("../src/renderer/name-parse");
const ChatRegion = require("../src/renderer/chat-region");

const diskSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr.js"), "utf8");
assert.ok(diskSrc.includes("const TEST_HARNESS = false;"), "production leaves TEST_HARNESS off");
const workersSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr-workers.js"), "utf8");
const ocrSrc = diskSrc.replace("const TEST_HARNESS = false;", "const TEST_HARNESS = true;");

// --- Static pins on the health line fields (the format must exist) ---------
assert.ok(/engine=\$\{nameReaderEngine\}/.test(ocrSrc), "line reports the engine");
assert.ok(/finder=\$\{finder\}/.test(ocrSrc) && /reader=\$\{reader\}/.test(ocrSrc), "line reports finder and reader model names");
assert.ok(ocrSrc.includes('IRIS_FINDER_MODEL = "finder-R9f"'), "finder model name is the shipped finder-R9f");
assert.ok(ocrSrc.includes('IRIS_READER_MODEL = "B2-x1"'), "reader model name is the shipped B2-x1");
// correction: fps is ticks per SECOND (one decimal), not a
// per-minute rate, and the window divisor is guarded against zero length.
assert.ok(/fps=\$\{\(stats\.ticks \/ Math\.max\(1, \(now - stats\.windowStart\) \/ 1000\)\)\.toFixed\(1\)\}/.test(ocrSrc),
  "line reports capture fps as ticks per second with a guarded window");
assert.ok(/finderMs=\$\{p50Ms\(stats\.finderMs\)\}/.test(ocrSrc), "line reports finder p50");
assert.ok(/readerMs=\$\{p50Ms\(stats\.readerMs\)\}/.test(ocrSrc), "line reports reader p50");
assert.ok(/conf\/min=\$\{perMinute\(stats\.confirmed, now\)\}/.test(ocrSrc), "line reports confirmed names per minute");
assert.ok(/reject\/min=\$\{perMinute\(stats\.rejects, now\)\}/.test(ocrSrc), "line reports rejects per minute");
assert.ok(/fallbacks=\$\{stats\.fallbacks\}/.test(ocrSrc), "line reports the iris fallback count");
// The frame size was already in the line (size=${stats.w}x${stats.h}); keep it.
assert.ok(/size=\$\{stats\.w\}x\$\{stats\.h\}/.test(ocrSrc), "line reports the captured frame size");
// Counts only: the NEW health-line fields must not pull in text/image payloads.
// (The pre-existing lastError and ocrChars fields stay; they are unchanged
// and are not part of the addition.) Comments are stripped first so the
// word "handles" in the code comment does not trip the payload check. The
// TEST_HARNESS-only diag-stats hook is a counts-only test seam (no text or
// image data), so it is allowed inside the block.
const healthBlock = ocrSrc
  .slice(ocrSrc.indexOf("const summary = `[reader]"), ocrSrc.indexOf("rlog(stats.frames"))
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");
assert.ok(!/handle|\bsample\b|framePng|dataURL|base64/.test(healthBlock),
  "health line carries no handles, names or image data");
assert.ok(!/ocr=/.test(healthBlock), "health line carries no read text (the debug OCR sample stays out)");
// correction: the ticks increment must sit BELOW the empty-frame
// early return, or stalled frames inflate the fps.
const tickLineIdx = ocrSrc.indexOf("if (stats) stats.ticks += 1;");
const emptyReturnIdx = ocrSrc.indexOf("if (w < 8 || h < 8) {");
assert.ok(tickLineIdx > -1 && emptyReturnIdx > -1 && tickLineIdx > emptyReturnIdx,
  "stats.ticks increments only after the empty-frame early return");
// Size budget: the line is bounded before it is logged or uploaded.
assert.ok(/DIAG_LINE_MAX/.test(ocrSrc) && /slice\(0, DIAG_LINE_MAX - 3\)/.test(ocrSrc), "line is bounded to the log budget");
// 0.1.140 (READER-1, ticket 1422): the diag frame upload (onDiag) is gone with
// the reader debug capture; the bounded health line stays and is still logged.
assert.ok(!/onDiag\s*\(/.test(ocrSrc), "onDiag diag upload call is removed");
assert.ok(/rlog\(stats\.frames && stats\.black < stats\.frames && stats\.tags \? "info" : "warn", bounded\)/.test(ocrSrc), "bounded line is logged");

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

// 1920x1080 native frame: the iris path keeps native size; tesseract downscales.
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

// Tesseract world-worker stub: one chat line per read (a confirmed name).
function makeTessFactory(captures) {
  let seq = 0;
  return {
    create(kind) {
      const id = ++seq;
      const w = {
        id,
        kind,
        dead: false,
        recs: 0,
        async recognize(canvas, label) {
          w.recs += 1;
          captures.push({ kind, w: canvas.width, h: canvas.height });
          return emptyResult(id);
        },
        async terminate() { w.dead = true; },
      };
      return Promise.resolve(w);
    },
  };
}

// Iris stub worker: answers with the wasm reply shape (items, no data.lines).
function makeIrisStub(captures, failFirst) {
  const state = { calls: 0 };
  return {
    state,
    worker() {
      return {
        async readFrame(frameBytes, width, height, windowHeight) {
          captures.push({
            kind: "iris",
            w: width,
            h: height,
            windowHeight,
            bytes: frameBytes ? frameBytes.length : 0,
          });
          state.calls += 1;
          if (failFirst && state.calls === 1) {
            throw new Error("stub iris worker boom");
          }
          return { items: [{ x: 1, y: 1, w: 10, h: 10, score: 0.9, rows: 1, name_top: 0.8, dist_right: 0.1 }] };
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
  vm.runInContext(`${workersSrc}\n${ocrSrc}\nthis.NameReader = NameReader;`, ctx);
  return ctx.NameReader;
}

function startOpts(factory, iris, nameReaderEngine, diagSnapshots) {
  const scans = { count: 0, last: null };
  const opts = {
    video: makeVideo(),
    createWorker: (kind) => factory.create(kind),
    intervalMs: 800,
    onTags: (tags) => {
      scans.count += 1;
      scans.last = tags;
    },
  };
  if (nameReaderEngine !== undefined) opts.nameReaderEngine = nameReaderEngine;
  if (iris) opts.createIrisWorker = () => Promise.resolve(iris.worker());
  // correction test seam: capture the diag window state right
  // before the reader resets it (TEST_HARNESS-only hook in ocr.js).
  if (diagSnapshots) opts.onDiagStats = (snap) => diagSnapshots.push(snap);
  return { scans, opts };
}

(async () => {
  const keepAlive = setInterval(() => {}, 1 << 30);
  const logs = [];

  // --- Case 1: tesseract engine health line --------------------------------
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock, logs);
    assert.strictEqual(NR._test.engine(), "iris", "default engine is iris (0.1.138)");
    const captures = [];
    const factory = makeTessFactory(captures);
    const { scans, opts } = startOpts(factory, null, "tesseract");
    await NR.start("test", opts);
    await clock.flushDue();
    await drain(40);
    await NR.start("test", opts);
    await drain(40);
    // First diag fires 15s into the window; the second at 60s.
    clock.warp(15_500);
    await clock.flushDue();
    await drain(40);
    const line = logs.find((row) => String(row.message || "").startsWith("[reader]"));
    assert.ok(line, "first health line logged");
    assert.ok(line.message.includes("engine=tesseract"), "tesseract engine reported");
    assert.ok(line.message.includes("finder=-") && line.message.includes("reader=-"),
      "tesseract has no IRIS model names");
    // correction: fps is per second with one decimal. The first diag
    // fires 15.5s into the window at the 800 ms cadence, so roughly 19 real
    // ticks are counted -> fps in a sane 0.5..2.5 band, never the per-minute
    // ~75. The exact N/S value is asserted in case 4 with a known window.
    assert.ok(/fps=\d+\.\d/.test(line.message), "fps reported as a decimal value per second");
    assert.ok(/fps=(?:[012]\.\d)/.test(line.message),
      "fps stays in the per-second band, not a per-minute count");
    assert.ok(/finderMs=\d+/.test(line.message) && /readerMs=\d+/.test(line.message),
      "finder/reader p50 reported as numbers once reads happened");
    assert.ok(/conf\/min=\d+/.test(line.message) && /reject\/min=\d+/.test(line.message),
      "confirmed and rejects per minute reported");
    assert.ok(/fallbacks=0/.test(line.message), "no fallbacks on the tesseract path");
    assert.ok(line.message.length <= 600, "line within the reader log budget");
    assert.ok(!/Pilot/.test(line.message), "no names read in the health line");
    await NR.stop();
    await drain(10);
  }

  // --- Case 2: iris engine health line --------------------------------------
  {
    const clock = installFakeTimers();
    const logs2 = [];
    const NR = await loadReader(clock, logs2);
    const captures = [];
    const factory = makeTessFactory(captures);
    const iris = makeIrisStub(captures, false);
    const { scans, opts } = startOpts(factory, iris, "iris");
    await NR.start("test", opts);
    await drain(40);
    clock.warp(15_500);
    await clock.flushDue();
    await drain(40);
    assert.strictEqual(NR._test.engine(), "iris", "iris engine selected");
    const line = logs2.find((row) => String(row.message || "").startsWith("[reader]"));
    assert.ok(line, "health line logged on the iris path");
    assert.ok(line.message.includes("engine=iris"), "iris engine reported");
    assert.ok(line.message.includes("finder=finder-R9f"), "finder model reported");
    assert.ok(line.message.includes("reader=B2-x1"), "reader model reported");
    assert.ok(/fps=\d+\.\d/.test(line.message), "fps reported as a decimal value per second");
    assert.ok(/finderMs=\d+/.test(line.message) && /readerMs=\d+/.test(line.message),
      "finder/reader p50 reported as numbers once reads happened");
    assert.ok(/fallbacks=0/.test(line.message), "no fallbacks when the iris worker stays healthy");
    assert.ok(line.message.length <= 600, "line within the reader log budget");
    await NR.stop();
    await drain(10);
  }

  // --- Case 3: iris failure counts a fallback -------------------------------
  {
    const clock = installFakeTimers();
    const logs3 = [];
    const NR = await loadReader(clock, logs3);
    const captures = [];
    const factory = makeTessFactory(captures);
    const iris = makeIrisStub(captures, true); // first readFrame throws
    const { scans, opts } = startOpts(factory, iris, "iris");
    await NR.start("test", opts);
    await drain(40);
    // The first readFrame throws (fallback). Let one tick run so the fallback
    // counter is set, then force the diag to read it.
    await clock.advanceToNext();
    await drain(40);
    clock.warp(15_500);
    await clock.flushDue();
    await drain(40);
    const line = logs3.find((row) => /\[reader\] \d+s /.test(String(row.message || "")));
    assert.ok(line, "health line logged after an iris failure");
    assert.ok(/fallbacks=[1-9]/.test(line.message), "iris->tesseract fallback counted");
    assert.ok(line.message.length <= 600, "line within the reader log budget");
    await NR.stop();
    await drain(10);
  }

  // --- Case 4 ( correction): fps is per second over a KNOWN window.
  // The 1600 ms cadence fills the 15s first-diag window; at diag time the
  // test records stats.ticks and window length from the real reader state
  // (the _test.stats seam), so the expected fps is computed as N/S with one
  // decimal and compared to the printed value. No assumption about how many
  // ticks the flush happens to produce.
  {
    const clock = installFakeTimers();
    const logs4 = [];
    const NR = await loadReader(clock, logs4);
    const captures = [];
    const factory = makeTessFactory(captures);
    const snaps4 = [];
    const { scans, opts } = startOpts(factory, null, undefined, snaps4);
    opts.intervalMs = 1600;
    await NR.start("test", opts);
    await drain(20);
    clock.warp(15_500);
    await clock.flushDue();
    await drain(40);
    const line4 = logs4.find((row) => /^\[reader\] \d+s /.test(String(row.message || "")));
    assert.ok(line4, "health line logged for the known-window case");
    assert.ok(snaps4.length >= 1, "diag window state was captured");
    const snap4 = snaps4[0];
    const windowMatch4 = /^\[reader\] (\d+)s /.exec(line4.message);
    assert.ok(windowMatch4, "diag window printed in seconds");
    const fpsMatch4 = /fps=(\d+\.\d)/.exec(line4.message);
    assert.ok(fpsMatch4, "fps printed with one decimal");
    // Exact N/S check: the printed fps must equal ticks/seconds to one decimal
    // for the tick count the reader itself recorded in this window.
    const secs4 = Number(windowMatch4[1]);
    assert.ok(snap4.ticks > 0, "real frames were read in the window");
    const expected4 = (snap4.ticks / Math.max(1, secs4)).toFixed(1);
    assert.strictEqual(fpsMatch4[1], expected4,
      `fps equals ticks/seconds to one decimal (${snap4.ticks}/${secs4} -> ${expected4}, printed ${fpsMatch4[1]})`);
    const empty4 = /empty=(\d+)/.exec(line4.message);
    assert.ok(empty4 && Number(empty4[1]) === 0, "clean window has no empty frames");
    await NR.stop();
    await drain(10);
  }

  // --- Case 5 ( correction): empty frames never increase ticks.
  // A window of ONLY empty frames (video reports 0x0) must show fps=0.0 even
  // though emptyFrames > 0; the per-second rate stays honest while the stream
  // is stalled. Uses the _test.stats seam to prove ticks stayed 0.
  {
    const clock = installFakeTimers();
    const logs5 = [];
    const NR = await loadReader(clock, logs5);
    const captures = [];
    const factory = makeTessFactory(captures);
    const snaps5 = [];
    const { scans, opts } = startOpts(factory, null, undefined, snaps5);
    opts.intervalMs = 1600;
    opts.video.videoWidth = 0;
    opts.video.videoHeight = 0;
    await NR.start("test", opts);
    // Empties back off (prev*2 up to the 12s cap). The first diag fires from
    // inside the empty-frame branch (maybeDiag on the empty path), so flush
    // timers until the first health line exists.
    let guard = 0;
    while (!logs5.some((row) => /^\[reader\] \d+s /.test(String(row.message || ""))) && guard < 80) {
      await clock.advanceToNext();
      await drain(20);
      guard += 1;
    }
    const line5 = logs5.find((row) => /^\[reader\] \d+s /.test(String(row.message || "")));
    assert.ok(line5, "health line logged for the empty-only case");
    const empty5 = /empty=(\d+)/.exec(line5.message);
    assert.ok(empty5 && Number(empty5[1]) > 0, "empty frames counted in the window");
    const fpsMatch5 = /fps=(\d+\.\d)/.exec(line5.message);
    assert.ok(fpsMatch5, "fps printed");
    assert.strictEqual(fpsMatch5[1], "0.0",
      "empty-only window keeps fps at 0.0 (empties are not ticks)");
    // Prove the invariant directly: the captured window had empty frames but
    // zero ticks (the increment sits below the empty-frame early return).
    assert.ok(snaps5.length >= 1, "diag window state was captured");
    assert.strictEqual(snaps5[0].ticks, 0, "empty frames never counted as ticks");
    assert.ok(snaps5[0].emptyFrames > 0, "empty frames were counted");
    await NR.stop();
    await drain(10);
  }

  clearInterval(keepAlive);
  console.log("reader health line OK");
  console.log("# done test_reader_health_line.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});