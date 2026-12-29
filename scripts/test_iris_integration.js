// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// (GPL-35): wire the IRIS reader into the name reader as an engine
// setting. 0.1.138: IRIS is the default; Tesseract stays selectable. Cases:
// 1. Default engine is iris from fresh settings (no nameReaderEngine); an
// explicit tesseract choice still runs the tesseract path.
// 2. With engine=iris a stub iris worker emits tags through the SAME
// onTags/name-parse path as tesseract.
// 3. Iris worker failure falls back to tesseract for the session.
// 4. Invalid engine values are rejected and fall back to the iris default.
// 5. The WORLD_MAX downscale constants are NOT applied on the iris path
// (native-res frames to the worker; tesseract still downscales).

// Pattern copied from test_ocr_recycle_owns_worker.js: read src/renderer/ocr.js
// from disk, flip TEST_HARNESS on, run it in a vm sandbox with fake timers,
// stub workers via readerOpts seams (createWorker / createIrisWorker).

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Budget = require("../src/renderer/ocr-budget");
const NameParse = require("../src/renderer/name-parse");
const ChatRegion = require("../src/renderer/chat-region");
const defaults = require("../src/main/settings-defaults");

const diskSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr.js"), "utf8");
assert.ok(diskSrc.includes("const TEST_HARNESS = false;"), "production leaves TEST_HARNESS off");
assert.ok(
  /if \(TEST_HARNESS && typeof readerOpts\.createIrisWorker/.test(diskSrc),
  "createIrisWorker seam is gated on TEST_HARNESS",
);

const workersSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr-workers.js"), "utf8");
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

// 1920x1080 native frame: tesseract path must downscale to 1280x720; the iris
// path must keep native size on the canvas it reads.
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

// Issue : the real IRIS reply shape from the wasm detect_and_read path:
// { type: "result", items: [...] } with pixel x/y and per-plate name.
// One nameless plate, one contact code, one out-of-range plate and one good
// handle so the adapter's drop rules are exercised end to end.
function irisResult(id) {
  return {
    type: "result",
    items: [
      { x: 400, y: 300, w: 120, h: 24, score: 5.2, rows: 1, name_top: 0.8, dist_right: 0.1 },
      { x: 600, y: 320, w: 120, h: 24, score: 5.1, rows: 1, name_top: 0.8, dist_right: 0.1, name: "XB-6150-CT" },
      { x: 8000, y: 300, w: 120, h: 24, score: 5.0, rows: 1, name_top: 0.8, dist_right: 0.1, name: `Pilot${id}Out` },
      { x: 960, y: 540, w: 120, h: 24, score: 5.3, rows: 1, name_top: 0.8, dist_right: 0.1, name: `Pilot${id}` },
    ],
  };
}

// Tesseract world-worker stub: records the canvas size it was handed.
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

// Iris stub worker: records the native frame size and window height handed to
// readFrame (the IrisReader API from ) and answers with an OCR-shaped
// result (same flow as tesseract afterwards).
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
          // Issue : the real IRIS reply shape drives the adapter; the
          // Tesseract-shaped reply stays covered by the tesseract stubs.
          return irisResult(7);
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
    // Issue : the browser global the reader path uses for the
    // contact-code filter (name-rules.js sets globalThis.IrisNameRules).
    IrisNameRules: require("../src/renderer/iris-reader/name-rules"),
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    Math, JSON, Promise, Uint8ClampedArray, Set, Map, Number, String, Boolean, Error,
  };
  vm.createContext(ctx);
  vm.runInContext(`${workersSrc}\n${ocrSrc}\nthis.NameReader = NameReader;`, ctx);
  return ctx.NameReader;
}

function startOpts(factory, iris, nameReaderEngine) {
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
  return { scans, opts };
}

(async () => {
  const keepAlive = setInterval(() => {}, 1 << 30);
  const logs = [];

  // --- settings-defaults: pick list + normalizer are pure ---
  assert.deepStrictEqual(defaults.NAME_READER_ENGINES, ["tesseract", "iris"], "engine pick list");
  assert.strictEqual(defaults.normalizeNameReaderEngine("iris"), "iris", "iris kept");
  assert.strictEqual(defaults.normalizeNameReaderEngine("tesseract"), "tesseract", "tesseract kept");
  assert.strictEqual(defaults.normalizeNameReaderEngine("bogus"), "iris", "bogus -> default");
  assert.strictEqual(defaults.normalizeNameReaderEngine(null), "iris", "null -> default");
  assert.strictEqual(defaults.normalizeNameReaderEngine(""), "iris", "empty -> default");
  assert.strictEqual(defaults.normalizeNameReaderEngine(undefined), "iris", "missing -> default");

  // --- Case 1 + 5a: default engine is iris; explicit tesseract downscales ---
  {
    // rework 4042 item (2): the fresh-settings -> iris default
    // must come from the MAIN side. Extract the real DEFAULT_SETTINGS object
    // literal from main.js and run its nameReaderEngine through the real
    // normalizeNameReaderEngine (main.js itself needs electron, so it is not
    // loaded whole here).
    const mainSrc = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
    const defMatch = mainSrc.match(/const DEFAULT_SETTINGS = \{[\s\S]*?\n\};/);
    assert.ok(defMatch, "main.js DEFAULT_SETTINGS found");
    const defSrc = defMatch[0].replace(/^const DEFAULT_SETTINGS = /, "").replace(/;$/, "");
    const stubArr = () => [];
    const mainCtx = {
      SettingsDefaults: defaults,
      SettingsSecurity: { PRODUCTION_API_BASE: "https://example.invalid" },
      BriefFields: { defaults: stubArr, normalize: stubArr },
      ContactModel: { defaults: stubArr, normalize: stubArr, clampFalloff: (v) => v },
      GameWindow: require("../src/main/game-window"),
      OverlayConfig: require("../src/main/overlay-config"),
    };
    vm.createContext(mainCtx);
    vm.runInContext(`this.__def = (${defSrc});`, mainCtx);
    const defSettings = mainCtx.__def;
    assert.ok("nameReaderEngine" in defSettings, "DEFAULT_SETTINGS carries nameReaderEngine");
    assert.strictEqual(
      defaults.normalizeNameReaderEngine(defSettings.nameReaderEngine),
      "iris",
      "main-side fresh-settings default normalizes to iris",
    );
    // The load-sanitize and save paths both re-apply the normalizer.
    assert.ok(
      /settings\.nameReaderEngine = SettingsDefaults\.normalizeNameReaderEngine\(settings\.nameReaderEngine\)/.test(mainSrc),
      "loadSettings sanitizes nameReaderEngine",
    );
    assert.ok(
      /next\.nameReaderEngine = SettingsDefaults\.normalizeNameReaderEngine\(next\.nameReaderEngine\)/.test(mainSrc),
      "settings:set sanitizes nameReaderEngine",
    );

    const clock = installFakeTimers();
    const NR = await loadReader(clock, logs);
    assert.strictEqual(NR._test.engine(), "iris", "fresh settings default engine");
    // Fresh start with no engine in the start options: the default iris path
    // reads the frame (stub iris worker) at native resolution.
    {
      const dclock = installFakeTimers();
      const NRD = await loadReader(dclock, logs);
      const dcap = [];
      const diris = makeIrisStub(dcap, false);
      const d = startOpts(makeTessFactory(dcap), diris);
      await NRD.start("test", d.opts);
      assert.strictEqual(NRD._test.engine(), "iris", "start without engine uses the iris default");
      await dclock.advanceToNext();
      await drain(30);
      await NRD.stop();
      assert.ok(diris.state.calls >= 1, "default iris path read the frame");
      assert.strictEqual(dcap.filter((c) => c.kind === "world").length, 0, "default path skips the tesseract world read");
      assert.ok(d.scans.count >= 1, "default iris path emits tags");
    }
    // Settings UI switch to Tesseract (fallback): explicit tesseract stays
    // selectable and functional, and still downscales.
    const captures = [];
    const factory = makeTessFactory(captures);
    const { scans, opts } = startOpts(factory, null, "tesseract");
    await NR.start("test", opts);
    assert.strictEqual(NR._test.engine(), "tesseract", "explicit tesseract selection accepted");
    await clock.advanceToNext();
    await drain(30);
    await NR.stop();
    const world = captures.filter((c) => c.kind === "world");
    assert.ok(world.length >= 1, "tesseract world pass ran");
    assert.strictEqual(world[0].w, 1280, "tesseract path downscales width to WORLD_MAX_W");
    assert.strictEqual(world[0].h, 720, "tesseract path downscales height to WORLD_MAX_H");
    assert.ok(scans.count >= 1, "default tesseract emits tags");
  }

  // --- 0.1.138: Settings switcher presents IRIS default + Tesseract fallback
  // and persists the choice ---
  {
    const html = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
    const sel = html.match(/<select id="name-reader-engine">[\s\S]*?<\/select>/);
    assert.ok(sel, "settings has the name reader engine select");
    assert.ok(/<option value="iris">IRIS \(default\)<\/option>/.test(sel[0]), "IRIS labelled default");
    assert.ok(/<option value="tesseract">Tesseract \(fallback\)<\/option>/.test(sel[0]), "Tesseract labelled fallback");
    assert.ok(sel[0].indexOf('value="iris"') < sel[0].indexOf('value="tesseract"'), "IRIS listed first");
    const sjs = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.js"), "utf8");
    assert.ok(/persist\(\{ nameReaderEngine: engineSelect\.value \}\)/.test(sjs), "select change persists the engine");
    assert.ok(/name-reader-engine"\)\.value = state\.settings\.nameReaderEngine === "tesseract" \? "tesseract" : "iris"/.test(sjs),
      "select reflects persisted choice, IRIS when unset");
    const appSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
    assert.ok(/NameReader\.updateOptions\(\{[\s\S]*?nameReaderEngine: next\.nameReaderEngine,/.test(appSrc),
      "engine change applies live to the running reader");
  }

  // --- Case 2 + 5b: iris stub worker emits tags at native resolution ---
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock, logs);
    const captures = [];
    const factory = makeTessFactory(captures);
    const iris = makeIrisStub(captures, false);
    const { scans, opts } = startOpts(factory, iris, "iris");
    await NR.start("test", opts);
    assert.strictEqual(NR._test.engine(), "iris", "engine set from start options");
    await clock.advanceToNext();
    await drain(30);
    assert.ok(iris.state.calls >= 1, "stub iris worker read the canvas");
    const irisCap = captures.filter((c) => c.kind === "iris");
    assert.strictEqual(irisCap[0].w, 1920, "iris path keeps native width (no WORLD_MAX downscale)");
    assert.strictEqual(irisCap[0].h, 1080, "iris path keeps native height (no WORLD_MAX downscale)");
    assert.strictEqual(irisCap[0].windowHeight, 1080, "readFrame receives the native window height");
    assert.ok(irisCap[0].bytes >= 1920 * 1080 * 3, "readFrame receives the native RGB24 frame bytes");
    assert.ok(scans.count >= 1, "iris stub tags flow through onTags");
    const tags = scans.last || [];
    // Issue : the IRIS reply now drives the adapter, so the good plate
    // (960,540 of 1920x1080) becomes one tag at fractional 0.5/0.5; the
    // nameless plate, the contact code XB-6150-CT and the out-of-range
    // plate (x=8000) are all dropped. The chat pass still adds its own
    // Pilot tags from the tesseract-shaped chat stub result.
    const irisTags = tags.filter((t) => t.source === "iris");
    assert.strictEqual(irisTags.length, 1, "adapter keeps only the good IRIS plate");
    assert.strictEqual(irisTags[0].handle, "Pilot7", "good plate handle kept");
    assert.ok(Math.abs(irisTags[0].x - 0.5) < 1e-9, "x is the fractional frame position");
    assert.ok(Math.abs(irisTags[0].y - 0.5) < 1e-9, "y is the fractional frame position");
    for (const t of tags) {
      assert.notStrictEqual(String(t.handle || ""), "XB-6150-CT", "contact code never becomes a tag");
      assert.ok(!String(t.handle || "").endsWith("Out"), "out-of-range plate dropped");
    }
    assert.ok(NR._test.irisWorker(), "iris worker kept for the session");
    assert.strictEqual(NR._test.irisFailed(), false, "no fallback on healthy iris");
    await NR.stop();
    assert.strictEqual(NR._test.irisWorker(), null, "stop tears down the iris worker");
  }

  // --- Case 3: iris worker failure falls back to tesseract for the session ---
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock, logs);
    const captures = [];
    const factory = makeTessFactory(captures);
    const iris = makeIrisStub(captures, true);
    const { scans, opts } = startOpts(factory, iris, "iris");
    await NR.start("test", opts);
    await clock.advanceToNext();
    await drain(30);
    assert.strictEqual(NR._test.irisFailed(), true, "session fell back to tesseract");
    assert.strictEqual(NR._test.engine(), "iris", "engine setting itself unchanged");
    const tess = captures.filter((c) => c.kind === "world");
    assert.ok(tess.length >= 1, "tesseract handled the fallback read");
    assert.strictEqual(tess[0].w, 1920, "fallback read in the failed tick reuses the native-res canvas");
    // Next tick the session is on tesseract and must downscale again.
    await clock.advanceToNext();
    await drain(30);
    const tess2 = captures.filter((c) => c.kind === "world");
    assert.strictEqual(tess2[tess2.length - 1].w, 1280, "later tesseract reads downscale");
    assert.ok(scans.count >= 1, "fallback produced tags");
    await NR.stop();
  }

  // --- Case 4: invalid engine values rejected -> iris default ---
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock, logs);
    const captures = [];
    const factory = makeTessFactory(captures);
    const { scans, opts } = startOpts(factory, null, "bogus-engine");
    await NR.start("test", opts);
    assert.strictEqual(NR._test.engine(), "iris", "invalid engine rejected at start -> iris default");
    await clock.advanceToNext();
    await drain(30);
    await NR.stop();

    // Live updateOptions rejection keeps the running engine and re-arm flags.
    const clock2 = installFakeTimers();
    const NR2 = await loadReader(clock2, logs);
    const iris = makeIrisStub([], false);
    const f2 = makeTessFactory([]);
    const s2 = startOpts(f2, iris, "iris");
    await NR2.start("test", s2.opts);
    NR2.updateOptions({ nameReaderEngine: "nonsense" });
    assert.strictEqual(NR2._test.engine(), "iris", "updateOptions rejects invalid value");
    NR2.updateOptions({ nameReaderEngine: "tesseract" });
    assert.strictEqual(NR2._test.engine(), "tesseract", "valid switch to tesseract accepted");
    NR2.updateOptions({ nameReaderEngine: "iris" });
    assert.strictEqual(NR2._test.engine(), "iris", "valid switch back to iris accepted");
    await NR2.stop();
  }

  // --- Case 5c: no downscale on iris path even at small frames (sanity) ---
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock, logs);
    const captures = [];
    const factory = makeTessFactory(captures);
    const iris = makeIrisStub(captures, false);
    const { opts } = startOpts(factory, iris, "iris");
    await NR.start("test", opts);
    await clock.advanceToNext();
    await drain(30);
    const irisCap = captures.filter((c) => c.kind === "iris");
    assert.strictEqual(irisCap[0].w, 1920, "iris never downscales");
    await NR.stop();
  }

  await NR_stop_all();
  await drain(10);
  clearInterval(keepAlive);
  console.log("# done test_iris_integration.js");
})().catch((err) => {
  console.error("not ok test_iris_integration.js");
  console.error(err && (err.stack || err.message || err));
  process.exitCode = 1;
});

function NR_stop_all() { return Promise.resolve(); }
