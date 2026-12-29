// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// (OPT-138-19A): IRIS chain check part 1 of 3 - the seam.
// Proves only the FIRST LINK of the chain: with nameReaderEngine 'iris', the
// stub IRIS worker's detections come out of src/renderer/ocr.js through the
// tag callback (onTags) in the same shape the rest of the chain expects:
// { handle, x, y, w, h, source, channel, ... }
// with x, y as fractions of the frame. Enrichment and drawing are checked by
// parts 2 and 3 ( chain), not here.

// Required cases from the ticket:
// 1. engine 'iris': a stub worker injected through the TEST_HARNESS-only
// readerOpts.createIrisWorker seam returns two synthetic detections
// (SynthPilotA at frame fraction x 0.40 y 0.50 as a target, SynthPilotB
// at x 0.20 y 0.30 from global chat). One pass runs; what onTags receives
// is asserted: both handles, x/y fractions within tolerance, and
// source/channel kept so target vs global chat can be told apart.
// 2. engine 'tesseract': the same stub detections run through the tesseract
// world worker path (same OCR-shaped reply); the callback shape is
// compared field for field.

// Pattern: the scripts/test_iris_integration.js stub-worker harness
// (vm sandbox over src/renderer/ocr.js with TEST_HARNESS flipped, fake
// timers, readerOpts seams). No game frames, screenshots, Game.log lines or
// real names anywhere: the stub returns detections directly and the handles
// are fictional citizens.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Budget = require("../src/renderer/ocr-budget");
const NameParse = require("../src/renderer/name-parse");
const ChatRegion = require("../src/renderer/chat-region");

const diskSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr.js"), "utf8");
assert.ok(diskSrc.includes("const TEST_HARNESS = false;"), "production leaves TEST_HARNESS off");
assert.ok(
  /if \(TEST_HARNESS && typeof readerOpts\.createIrisWorker/.test(diskSrc),
  "createIrisWorker seam is gated on TEST_HARNESS",
);

const workersSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr-workers.js"), "utf8");
const ocrSrc = diskSrc.replace("const TEST_HARNESS = false;", "const TEST_HARNESS = true;");

// --- frame geometry: 1920x1080 native frame -------------------------------
const FRAME_W = 1920;
const FRAME_H = 1080;
// Frame-fraction positions of the two synthetic detections. The stub scales
// them into whatever pixel space the engine hands it (native 1920x1080 on the
// iris path; downscaled on the tesseract path), so both engines must produce
// the SAME callback fractions.
const A = { handle: "SynthPilotA", fx: 0.40, fy: 0.50, fw: 0.05, fh: 0.04 };
const B = { handle: "SynthPilotB", fx: 0.20, fy: 0.30, fw: 0.05, fh: 0.04 };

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
    videoWidth: FRAME_W,
    videoHeight: FRAME_H,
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
    async advanceToNext() {
      const next = this.pending()[0];
      if (!next) throw new Error("no timers to fire");
      if (next.at > now) now = next.at;
      timers.delete(next.id);
      await next.fn();
    },
  };
}

function drain(n) {
  let p = Promise.resolve();
  for (let i = 0; i < (n || 30); i += 1) p = p.then(() => new Promise((r) => setImmediate(r)));
  return p;
}

// The two synthetic detections as one OCR-shaped reply. SynthPilotA is plain
// world/HUD text at frame fraction (0.40, 0.50), which the reticle-free
// center-fallback rule classifies as source 'target'. SynthPilotB is a global
// chat line at (0.20, 0.30), which the parser keeps as source 'chat-global'
// with channel 'GLOBAL'. Bboxes are given in fractions and scaled into the
// pixel space the engine handed the stub, so both engines produce the same
// callback fractions.
function detectionResult(spaceW, spaceH) {
  const w = Math.max(1, Number(spaceW) || FRAME_W);
  const h = Math.max(1, Number(spaceH) || FRAME_H);
  function line(spec, text) {
    return {
      text,
      confidence: 90,
      bbox: {
        x0: Math.round(spec.fx * w),
        y0: Math.round(spec.fy * h),
        x1: Math.round((spec.fx + spec.fw) * w),
        y1: Math.round((spec.fy + spec.fh) * h),
      },
      words: [],
    };
  }
  return {
    data: {
      text: `${A.handle} [GLOBAL] ${B.handle}: o7`,
      lines: [
        line(A, A.handle),
        line(B, `[GLOBAL] ${B.handle}: o7`),
      ],
    },
  };
}

// Empty reply for the chat-panel worker: the seam under test is the WORLD
// path, so the chat pass must not add tags of its own.
function emptyResult() {
  return { data: { text: "", lines: [] } };
}

// Tesseract world-worker stub: returns the same detection reply the iris stub
// returns (same OCR shape, scaled to the canvas it was handed), and records
// the canvas size. The chat worker gets the empty reply.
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
          if (kind === "chat") return emptyResult();
          return detectionResult(canvas.width, canvas.height);
        },
        async terminate() { w.dead = true; },
      };
      return Promise.resolve(w);
    },
  };
}

// Iris stub worker ( IrisReader API): readFrame(frameBytes, width, height,
// windowHeight) returns the same detection reply the tesseract stub returns,
// scaled to the native frame size it was handed.
function makeIrisStub(captures) {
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
          return detectionResult(width, height);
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

function startOpts(factory, iris, nameReaderEngine, onTags) {
  const opts = {
    video: makeVideo(),
    createWorker: (kind) => factory.create(kind),
    intervalMs: 800,
    onTags,
  };
  if (nameReaderEngine !== undefined) opts.nameReaderEngine = nameReaderEngine;
  if (iris) opts.createIrisWorker = () => Promise.resolve(iris.worker());
  return opts;
}

const SHAPE_KEYS = ["handle", "x", "y", "w", "h", "source", "channel", "serial", "targeted", "hostile", "tag", "contact"];

function assertShape(tag, what) {
  assert.ok(typeof tag === "object" && tag !== null, `${what}: tag is an object`);
  for (const key of SHAPE_KEYS) {
    assert.ok(key in tag, `${what}: tag carries ${key}`);
  }
  assert.strictEqual(typeof tag.handle, "string", `${what}: handle is a string`);
  for (const key of ["x", "y", "w", "h"]) {
    assert.ok(Number.isFinite(tag[key]), `${what}: ${key} is a finite number`);
  }
  assert.strictEqual(typeof tag.source, "string", `${what}: source is a string`);
  assert.strictEqual(typeof tag.channel, "string", `${what}: channel is a string`);
}

function findByHandle(tags, handle) {
  return tags.find((t) => String(t.handle || "").toLowerCase() === handle.toLowerCase()) || null;
}

function near(a, b, tol, what) {
  assert.ok(
    Math.abs(a - b) <= tol,
    `${what}: expected ${b} within ${tol}, got ${a}`,
  );
}

async function runPass(engine) {
  const clock = installFakeTimers();
  const logs = [];
  const NR = await loadReader(clock, logs);
  const captures = [];
  const factory = makeTessFactory(captures);
  const iris = makeIrisStub(captures);
  const scans = [];
  const opts = startOpts(factory, engine === "iris" ? iris : null, engine, (tags, err) => {
    scans.push({ tags: Array.isArray(tags) ? tags : [], err: err || null });
  });
  await NR.start("test", opts);
  await clock.advanceToNext();
  await drain(30);
  await NR.stop();
  return { NR, captures, scans, logs };
}

(async () => {
  const keepAlive = setInterval(() => {}, 1 << 30);

  // --- Case 1: engine 'iris', stub detections reach onTags in shape ------
  {
    const { NR, captures, scans } = await runPass("iris");
    const irisCaps = captures.filter((c) => c.kind === "iris");
    assert.ok(irisCaps.length >= 1, "iris: stub worker ran one pass");
    assert.strictEqual(irisCaps[0].w, FRAME_W, "iris: native width to the worker");
    assert.strictEqual(irisCaps[0].h, FRAME_H, "iris: native height to the worker");
    const pass = scans.find((s) => s.tags.length > 0);
    assert.ok(pass, "iris: onTags received the two detections");
    const tags = pass.tags;
    assert.strictEqual(tags.length, 2, "iris: exactly two tags reached onTags");

    const a = findByHandle(tags, A.handle);
    const b = findByHandle(tags, B.handle);
    assert.ok(a, "iris: SynthPilotA reached onTags");
    assert.ok(b, "iris: SynthPilotB reached onTags");

    assertShape(a, "iris SynthPilotA");
    assertShape(b, "iris SynthPilotB");

    // x, y are fractions of the frame (tolerance: one pixel of the 1920x1080
    // frame, plus rounding).
    near(a.x, A.fx, 1 / FRAME_W, "iris SynthPilotA x fraction");
    near(a.y, A.fy, 1 / FRAME_H, "iris SynthPilotA y fraction");
    near(b.x, B.fx, 1 / FRAME_W, "iris SynthPilotB x fraction");
    near(b.y, B.fy, 1 / FRAME_H, "iris SynthPilotB y fraction");
    assert.ok(a.x >= 0 && a.x <= 1 && a.y >= 0 && a.y <= 1, "iris: fractions stay inside the frame");
    assert.ok(b.x >= 0 && b.x <= 1 && b.y >= 0 && b.y <= 1, "iris: fractions stay inside the frame");
    assert.ok(a.w > 0 && a.h > 0 && b.w > 0 && b.h > 0, "iris: w/h positive fractions");

    // source/channel kept so target vs global chat can be told apart:
    // SynthPilotA (center-fallback region) classifies as a target;
    // SynthPilotB carries the [GLOBAL] chat tag and keeps source
    // 'chat-global' with channel 'GLOBAL'.
    assert.strictEqual(a.source, "target", "iris: SynthPilotA kept source 'target'");
    assert.strictEqual(a.targeted, true, "iris: SynthPilotA kept targeted");
    assert.strictEqual(a.channel, "", "iris: SynthPilotA channel empty (no chat channel)");
    assert.strictEqual(b.source, "chat-global", "iris: SynthPilotB kept source 'chat-global'");
    assert.strictEqual(b.channel, "GLOBAL", "iris: SynthPilotB kept channel 'GLOBAL'");
    assert.strictEqual(b.targeted, false, "iris: SynthPilotB not targeted");
    assert.notStrictEqual(a.source, b.source, "iris: target vs global chat distinguishable by source");

    // The stub detections reached the callback through the iris path only:
    // the tesseract world worker must not have run for this pass.
    assert.strictEqual(captures.filter((c) => c.kind === "world").length, 0, "iris: no tesseract world read");
    assert.strictEqual(NR._test.engine(), "iris", "iris: engine stayed iris");
    assert.strictEqual(NR._test.irisFailed(), false, "iris: no session fallback");
  }

  // --- Case 2: engine 'tesseract', same stub input, callback shape -------
  {
    const { captures, scans } = await runPass("tesseract");
    const world = captures.filter((c) => c.kind === "world");
    assert.ok(world.length >= 1, "tesseract: world worker ran");
    const pass = scans.find((s) => s.tags.length > 0);
    assert.ok(pass, "tesseract: onTags received the two detections");
    const tags = pass.tags;
    assert.strictEqual(tags.length, 2, "tesseract: exactly two tags reached onTags");

    const a = findByHandle(tags, A.handle);
    const b = findByHandle(tags, B.handle);
    assert.ok(a, "tesseract: SynthPilotA reached onTags");
    assert.ok(b, "tesseract: SynthPilotB reached onTags");

    assertShape(a, "tesseract SynthPilotA");
    assertShape(b, "tesseract SynthPilotB");

    near(a.x, A.fx, 1 / FRAME_W, "tesseract SynthPilotA x fraction");
    near(a.y, A.fy, 1 / FRAME_H, "tesseract SynthPilotA y fraction");
    near(b.x, B.fx, 1 / FRAME_W, "tesseract SynthPilotB x fraction");
    near(b.y, B.fy, 1 / FRAME_H, "tesseract SynthPilotB y fraction");

    assert.strictEqual(a.source, "target", "tesseract: SynthPilotA source 'target'");
    assert.strictEqual(b.source, "chat-global", "tesseract: SynthPilotB source 'chat-global'");
    assert.strictEqual(b.channel, "GLOBAL", "tesseract: SynthPilotB channel 'GLOBAL'");

    // Same stub reply through both engines must produce the SAME callback
    // shape: every shape key the iris pass carries, the tesseract pass
    // carries too (the engines differ only in how the OCR text is produced).
    for (const key of SHAPE_KEYS) {
      assert.ok(key in a, `tesseract: SynthPilotA carries ${key}`);
      assert.ok(key in b, `tesseract: SynthPilotB carries ${key}`);
    }
  }

  await drain(10);
  clearInterval(keepAlive);
  console.log("# done test_name_tags_iris_seam_reader.js");
})().catch((err) => {
  console.error("not ok test_name_tags_iris_seam_reader.js");
  console.error(err && (err.stack || err.message || err));
  process.exitCode = 1;
});