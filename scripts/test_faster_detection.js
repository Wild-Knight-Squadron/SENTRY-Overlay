// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// GitHub : HUD reader behavior ported to the Overlay reader —
// faster first detection and steady-frame retries.

// Behavior asserted here (not source-string checks):
// 1. Budget constants: INTERVAL_FAST_CHECK_MS = 1000,
// INTERVAL_UNREAD_RETRY_MS = 1500, UNREAD_RETRY_MAX_MS = 15000.
// 2. nextInterval caps the unchanged-frame backoff at 1500 ms while an
// unread candidate is retrying, and never slows a faster base.
// 3. Full-frame fingerprint hashes EVERY pixel of the native frame: a small
// nameplate-sized pixel change on a 3440x1440 frame counts as a change.
// 4. Padded per-plate region fingerprint: a plate moving in flight changes
// its region hash even when the rest of the frame is identical.
// 5. Reader loop: with a steady picture and IRIS reading, the scan loop
// wakes about every 1000 ms and does NOT re-run the full world read;
// a changed picture triggers the next read within about a second.
// 6. Reader loop: a detected plate with no accepted name (unread candidate)
// keeps the reader retrying at the 1500 ms cadence on unchanged frames.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const repo = path.join(__dirname, "..");
const diskSrc = fs.readFileSync(path.join(repo, "src", "renderer", "ocr.js"), "utf8");
const workersSrc = fs.readFileSync(path.join(repo, "src", "renderer", "ocr-workers.js"), "utf8");
const confirmSrc = fs.readFileSync(path.join(repo, "src", "renderer", "iris-reader", "confirm.js"), "utf8");
const Budget = require("../src/renderer/ocr-budget");
const NameParse = require("../src/renderer/name-parse");
const ChatRegion = require("../src/renderer/chat-region");
const ocrSrc = diskSrc.replace("const TEST_HARNESS = false;", "const TEST_HARNESS = true;");

let passed = 0;
let failed = 0;
function t(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`not ok - ${name}`);
    console.log(String((err && err.stack) || err));
  }
}

/* --- 1/2. budget constants and unread-retry pacing ----------------------- */

t("budget exposes the fast-check and unread-retry constants", () => {
  assert.strictEqual(Budget.INTERVAL_FAST_CHECK_MS, 1000);
  assert.strictEqual(Budget.INTERVAL_UNREAD_RETRY_MS, 1500);
  assert.strictEqual(Budget.UNREAD_RETRY_MAX_MS, 15000);
});

t("nextInterval caps the unchanged-frame backoff at 1500 ms for unread retries", () => {
  assert.ok(Budget.nextInterval({
    baseMs: 1600, prevMs: 1600, changed: false, focused: true, hasUnreadRetry: true,
  }) <= 1500, "unread candidate caps the backoff at 1500 ms");
  assert.ok(Budget.nextInterval({
    baseMs: 1600, prevMs: 3200, changed: false, focused: true, hasUnreadRetry: true,
  }) <= 1500, "a grown backoff is pulled back under the unread cap");
  assert.ok(Budget.nextInterval({
    baseMs: 1000, prevMs: 1000, changed: false, focused: true, hasUnreadRetry: true,
  }) <= 1000, "a faster base is never slowed down by the unread cap");
  assert.ok(Budget.nextInterval({
    baseMs: 1600, prevMs: 1600, changed: false, focused: true,
  }) > 1500, "no unread candidate: the backoff keeps growing");
});

/* --- 2b. preserved pacing: unfocused and black frames --------------------- */

t("unfocused and black/empty frames keep the existing pacing",
  () => {
    // Unfocused: the slower unfocused cadence, unchanged by .
    const unfocused = Budget.nextInterval({
      baseMs: 1600, prevMs: 1600, changed: true, focused: false,
    });
    assert.ok(unfocused >= Budget.INTERVAL_UNFOCUSED_MS,
      "unfocused frames stay on the unfocused cadence");
    // Black frame: the black cadence wins over the fast check and the
    // unread cap alike.
    const black = Budget.nextInterval({
      baseMs: 1600, prevMs: 1600, changed: true, focused: true,
      black: true, hasUnreadRetry: true, hasUnconfirmed: true,
    });
    assert.ok(black >= Budget.INTERVAL_BLACK_MS,
      "black frames keep the black-frame cadence");
    // Empty frame likewise.
    const empty = Budget.nextInterval({
      baseMs: 1600, prevMs: 1600, changed: true, focused: true,
      empty: true, hasUnreadRetry: true, hasUnconfirmed: true,
    });
    assert.ok(empty >= Budget.INTERVAL_BLACK_MS,
      "empty frames keep the empty-frame cadence");
    // A faster user interval than the fast check is honored: the gate is
    // only active while intervalMs >= INTERVAL_FAST_CHECK_MS (checked in
    // the reader). clampBase floors at 800 ms, so 1000 passes through
    // untouched and 500 is floored to 800 - never slowed by .
    const fastBase = Budget.nextInterval({
      baseMs: 1000, prevMs: 1000, changed: true, focused: true,
    });
    assert.strictEqual(fastBase, 1000, "a faster user interval passes through untouched");
    assert.ok(Budget.clampBase(500) >= 800, "clampBase keeps its existing floor");
  });

/* --- 3. full-frame fingerprint sees small changes ------------------------ */

t("full-frame fingerprint counts a nameplate-sized change on a 3440x1440 frame", () => {
  const w = 3440;
  const h = 1440;
  const bytes = new Uint8Array(w * h * 3); // all-zero "sky"
  const fpBefore = Budget.frameFingerprint({ bytes, w, h });
  // Draw a small nameplate: 120x24 px at (1700, 700).
  for (let y = 700; y < 724; y += 1) {
    for (let x = 1700; x < 1820; x += 1) {
      const i = (y * w + x) * 3;
      bytes[i] = 200; bytes[i + 1] = 210; bytes[i + 2] = 220;
    }
  }
  const fpAfter = Budget.frameFingerprint({ bytes, w, h });
  assert.notStrictEqual(fpAfter, fpBefore, "a small plate change must alter the full-frame fingerprint");
  assert.strictEqual(Budget.framesLookSame(fpAfter, fpAfter), true);
});

/* --- 4. padded region fingerprint sees a moving plate -------------------- */

t("region fingerprint changes when the plate moves in flight", () => {
  const w = 640;
  const h = 360;
  const bytes = new Uint8Array(w * h * 3);
  // Plate at x=300..360, y=180..200.
  for (let y = 180; y < 200; y += 1) {
    for (let x = 300; x < 360; x += 1) {
      const i = (y * w + x) * 3;
      bytes[i] = 180; bytes[i + 1] = 190; bytes[i + 2] = 200;
    }
  }
  const box = { x: 300, y: 180, w: 60, h: 20 };
  const fp1 = Budget.regionFingerprint({ bytes, w, h, box });
  // Move the plate 12 px right (still inside the padded region check area).
  for (let y = 180; y < 200; y += 1) {
    for (let x = 300; x < 360; x += 1) {
      const i = (y * w + x) * 3;
      bytes[i] = 0; bytes[i + 1] = 0; bytes[i + 2] = 0;
    }
  }
  for (let y = 180; y < 200; y += 1) {
    for (let x = 312; x < 372; x += 1) {
      const i = (y * w + x) * 3;
      bytes[i] = 180; bytes[i + 1] = 190; bytes[i + 2] = 200;
    }
  }
  const fp2 = Budget.regionFingerprint({ bytes, w, h, box });
  assert.notStrictEqual(fp2, fp1, "a moved plate must change its padded region hash");
  // Same pixels, same box: stable hash.
  assert.strictEqual(Budget.regionFingerprint({ bytes, w, h, box }), fp2);
  // Garbage in: empty string out, never a throw.
  assert.strictEqual(Budget.regionFingerprint({ bytes: null, w, h, box }), "");
  assert.strictEqual(Budget.regionFingerprint({ bytes, w: 0, h, box }), "");
  assert.strictEqual(Budget.regionFingerprint({ bytes, w, h, box: null }), "");
});

/* --- 5/6. reader loop pacing with a fake clock --------------------------- */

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
    pending() {
      return [...timers.values()].sort((a, b) => a.at - b.at || a.id - b.id);
    },
    warp(ms) { now += ms; },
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

const FRAME_W = 640;
const FRAME_H = 360;

function makeVideo() {
  return {
    videoWidth: FRAME_W, videoHeight: FRAME_H,
    muted: false, playsInline: false, srcObject: null,
    play: async () => {}, pause() {},
  };
}

// Canvas stub whose pixels come from a mutable buffer so the test can paint
// a "nameplate" into the frame between ticks.
function makeCanvas(pixels) {
  const ctx2d = {
    fillStyle: "#000",
    drawImage() {},
    fillRect() {},
    putImageData() {},
    // Chat-reading evidence: every region the chat pass crops is recorded.
    crops: [],
    getImageData(x, y, w, h) {
      const width = Math.max(1, Math.round(Number(w) || 1));
      const height = Math.max(1, Math.round(Number(h) || 1));
      ctx2d.crops.push({ x: Number(x) || 0, y: Number(y) || 0, w: width, h: height });
      const data = new Uint8ClampedArray(width * height * 4);
      for (let yy = 0; yy < height; yy += 1) {
        for (let xx = 0; xx < width; xx += 1) {
          const src = (yy * FRAME_W + xx) * 3;
          const dst = (yy * width + xx) * 4;
          if (src + 2 < pixels.length) {
            data[dst] = pixels[src];
            data[dst + 1] = pixels[src + 1];
            data[dst + 2] = pixels[src + 2];
            data[dst + 3] = 255;
          } else {
            data[dst] = 48; data[dst + 1] = 52; data[dst + 2] = 60; data[dst + 3] = 255;
          }
        }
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

// One canvas object per document.createElement call, so bindCanvas slots
// (world / full / mean / chat) never share a size: the real DOM gives each
// canvas its own width/height. Sharing one object made frameMean's 64x36
// "mean" canvas overwrite the full frame canvas and silently broke the
// chat pass in the vm sandbox.
function makeCanvasFactory(pixels) {
  return () => makeCanvas(pixels);
}

class ImageDataStub {
  constructor(data, w, h) {
    this.data = data;
    this.width = w;
    this.height = h == null ? data.length / (4 * w) : h;
  }
}

// Iris stub worker: replies with the scripted items and records each call.
function makeIrisStub(state, replyFor) {
  return {
    worker() {
      return {
        async readFrame(frameBytes, width, height, windowHeight) {
          state.calls += 1;
          state.at.push({ t: state.now(), w: width, h: height });
          return replyFor(state.calls);
        },
        async terminate() {},
      };
    },
  };
}

function makeTessFactory() {
  return {
    create(kind) {
      const w = {
        id: 1, kind, dead: false, recs: 0,
        async recognize(canvas, label) {
          w.recs += 1;
          return { data: { text: "", lines: [] } };
        },
        async terminate() { w.dead = true; },
      };
      return Promise.resolve(w);
    },
  };
}

async function loadReader(clock, logs) {
  const newCanvas = makeCanvasFactory(pixels);
  const ctx = {
    window: { sentryOverlay: { appendLog: async (row) => { if (logs) logs.push(row); } } },
    console,
    document: { createElement: () => newCanvas() },
    ImageData: ImageDataStub,
    navigator: { mediaDevices: {} },
    OcrBudget: Budget,
    NameParse: typeof NameParse !== "undefined" ? NameParse : null,
    ChatRegion: typeof ChatRegion !== "undefined" ? ChatRegion : null,
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    Math, JSON, Promise, Uint8ClampedArray, Float32Array, Float64Array, Set, Map, Number, String, Boolean, Error,
    parseInt, parseFloat, isNaN, Infinity,
  };
  vm.createContext(ctx);
  // The real confirmation module loads like reader.html does (confirm.js
  // before ocr.js, sharing the global), so the IRIS confirm pipeline runs
  // for real instead of being stubbed away.
  vm.runInContext(`${confirmSrc}\n${workersSrc}\n${ocrSrc}\nthis.NameReader = NameReader;`, ctx);
  return ctx.NameReader;
}

const pixels = new Uint8Array(FRAME_W * FRAME_H * 3);
// Non-black baseline: an all-zero frame reads as "black capture" and the
// reader backs off to the black-frame cadence, which would mask the 
// pacing under test. A dim gray frame keeps the normal pacing active.
function resetPixels() {
  for (let i = 0; i < pixels.length; i += 3) {
    pixels[i] = 40;
    pixels[i + 1] = 44;
    pixels[i + 2] = 52;
  }
}
resetPixels();

(async () => {
  const keepAlive = setInterval(() => {}, 1 << 30);

  // --- Case A: steady picture -> ~1 s cheap checks, no re-reads -----------
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock);
    const state = { calls: 0, at: [], now: () => clock.now() };
    const iris = makeIrisStub(state, () => ({ type: "result", items: [] }));
    await NR.start("test", {
      video: makeVideo(),
      createWorker: (kind) => makeTessFactory().create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
      intervalMs: 1600,
      onTags: () => {},
    });
    // First tick fires at the base interval (1600 ms).
    await clock.advanceToNext();
    await drain(20);
    assert.strictEqual(state.calls, 1, "first tick runs the full world read");
    // Advance 8 s of fake time: steady picture, so the reader must wake
    // about every 1000 ms but NOT re-read (the frame never changes).
    for (let i = 0; i < 8; i += 1) {
      clock.warp(1000);
      await clock.advanceToNext();
      await drain(20);
    }
    assert.strictEqual(state.calls, 1, "steady picture: no additional world reads");
    // The scan loop kept waking at ~1000 ms cadence (cheap checks).
    const gaps = [];
    for (let i = 1; i < state.at.length; i += 1) gaps.push(state.at[i].t - state.at[i - 1].t);
    assert.ok(gaps.length === 0, "only one read happened");
    await NR.stop();
    passed += 1;
    console.log("ok - steady picture: ~1 s cheap checks, no world re-reads");
  }

  // --- Case B: changed picture -> next read within ~1 s -------------------
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock);
    const state = { calls: 0, at: [], now: () => clock.now() };
    const iris = makeIrisStub(state, () => ({ type: "result", items: [] }));
    await NR.start("test", {
      video: makeVideo(),
      createWorker: (kind) => makeTessFactory().create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
      intervalMs: 1600,
      onTags: () => {},
    });
    await clock.advanceToNext();
    await drain(20);
    assert.strictEqual(state.calls, 1, "first tick reads");
    // Steady for 3 s: the cheap checks wake every ~1000 ms but never re-read.
    for (let i = 0; i < 3; i += 1) {
      clock.warp(1000);
      await clock.advanceToNext();
      await drain(20);
    }
    assert.strictEqual(state.calls, 1, "still steady: no re-read");
    // The reader now wakes about every 1000 ms for its cheap check. Paint a
    // small nameplate into the frame right before the next scheduled check
    // and step the clock until that check fires: the changed picture must
    // trigger the next full read within about a second of the change (the
    // production loop wakes on its own timer, so the check lands at most one
    // fast-check cadence after the paint).
    const pending = clock.pending()[0];
    assert.ok(pending, "the cheap check is scheduled");
    clock.warp(pending.at - clock.now()); // arrive exactly at the check time
    const paintAt = clock.now();
    for (let y = 150; y < 170; y += 1) {
      for (let x = 300; x < 360; x += 1) {
        const i = (y * FRAME_W + x) * 3;
        pixels[i] = 220; pixels[i + 1] = 230; pixels[i + 2] = 240;
      }
    }
    let readAt = 0;
    for (let i = 0; i < 12 && !readAt; i += 1) {
      await clock.advanceToNext();
      await drain(20);
      if (state.calls >= 2) readAt = state.at[1].t;
    }
    assert.ok(readAt, "a changed picture triggers the next read");
    assert.ok(readAt - paintAt <= 1000,
      "the changed picture is read within about a second of the change");
    await NR.stop();
    passed += 1;
    console.log("ok - changed picture: next read within about a second");
  }

  // --- Case C: unread candidate retries at the 1500 ms cadence ------------
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock);
    const state = { calls: 0, at: [], now: () => clock.now() };
    // Every reply carries one nameless plate (unread candidate).
    const iris = makeIrisStub(state, () => ({
      type: "result",
      items: [{ x: 320, y: 180, w: 60, h: 20, score: 5, rows: 1, name_top: 0.8, dist_right: 0.1 }],
    }));
    await NR.start("test", {
      video: makeVideo(),
      createWorker: (kind) => makeTessFactory().create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
      intervalMs: 1600,
      onTags: () => {},
    });
    await clock.advanceToNext();
    await drain(20);
    assert.strictEqual(state.calls, 1, "first tick reads");
    assert.ok(NR._test.unreadPlateCount() >= 1, "the nameless plate is counted as an unread candidate");
    assert.ok(NR._test.unreadRecent(), "the unread candidate pins the retry cadence");
    // Advance 5 s: the reader must keep retrying the unread plate at <=1500 ms.
    for (let i = 0; i < 5; i += 1) {
      clock.warp(1500);
      await clock.advanceToNext();
      await drain(20);
    }
    assert.ok(state.calls >= 3, "the unread plate keeps being retried on the steady picture");
    for (let i = 1; i < state.at.length; i += 1) {
      assert.ok(state.at[i].t - state.at[i - 1].t <= 1600,
        "unread retries stay at the 1500 ms cadence");
    }
    await NR.stop();
    assert.strictEqual(NR._test.unreadPlateCount(), 0, "stop clears the unread pins");
    passed += 1;
    console.log("ok - unread candidate: steady 1500 ms retries until cleared");
  }

  // --- Case C2: unread candidate stops retrying after 15 s ----------------
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock);
    const state = { calls: 0, at: [], now: () => clock.now() };
    // Replies alternate: read 1 has the nameless plate, later reads do not.
    // After the FIRST read with a nameless plate, no further candidate is
    // ever seen, so the pin must expire at UNREAD_RETRY_MAX_MS and the
    // normal backoff resumes.
    let first = true;
    const iris = makeIrisStub(state, () => {
      if (first) { first = false; return { type: "result", items: [{ x: 320, y: 180, w: 60, h: 20, score: 5 }] }; }
      return { type: "result", items: [] };
    });
    await NR.start("test", {
      video: makeVideo(),
      createWorker: (kind) => makeTessFactory().create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
      intervalMs: 1600,
      onTags: () => {},
    });
    await clock.advanceToNext();
    await drain(20);
    assert.strictEqual(state.calls, 1, "first tick reads and sees the unread candidate");
    assert.ok(NR._test.unreadRecent(), "the unread candidate pins the retry cadence");
    // Step past the cap: 16 s of fake time at the retry cadence. Each step
    // lands exactly on the next scheduled timer.
    for (let i = 0; i < 11; i += 1) {
      clock.warp(1500);
      await clock.advanceToNext();
      await drain(20);
    }
    assert.ok(!NR._test.unreadRecent(), "the unread pin expires after UNREAD_RETRY_MAX_MS");
    // After the pin expires the steady picture must NOT keep being read:
    // the cheap change check resumes and the full world read stops. Step
    // well past the cap and confirm no additional reads happen.
    const readsAtExpiry = state.calls;
    for (let i = 0; i < 6; i += 1) {
      clock.warp(1000);
      await clock.advanceToNext();
      await drain(20);
    }
    assert.strictEqual(state.calls, readsAtExpiry,
      "after the unread cap the steady picture is no longer re-read (backoff resumes)");
    const pending = clock.pending()[0];
    assert.ok(pending, "the loop is still scheduled");
    await NR.stop();
    passed += 1;
    console.log("ok - unread candidate: retries stop after UNREAD_RETRY_MAX_MS");
  }

  // --- Case D: chat reading still works while the gate skips world reads --
  {
    const clock = installFakeTimers();
    const logs = [];
    const NR = await loadReader(clock, logs);
    const state = { calls: 0, at: [], now: () => clock.now() };
    const chatRecs = { n: 0 };
    // Tesseract-style chat reply: one GLOBAL chat line with a synthetic handle.
    function makeChatFactory() {
      return {
        create(kind) {
          const w = {
            id: 1, kind, dead: false,
            async recognize(canvas, label) {
              if (kind === "chat") {
                chatRecs.n += 1;
                return {
                  data: {
                    text: "",
                    lines: [{
                      text: "[GLOBAL] SynthPilotA: o7",
                      bbox: { x0: 10, y0: 10, x1: 300, y1: 40 },
                      words: [{ text: "SynthPilotA:", confidence: 90, bbox: { x0: 10, y0: 10, x1: 120, y1: 40 } }],
                    }],
                  },
                };
              }
              return { data: { text: "", lines: [] } };
            },
            async setParameters() {},
            async terminate() { w.dead = true; },
          };
          return Promise.resolve(w);
        },
      };
    }
    const iris = makeIrisStub(state, () => ({ type: "result", items: [] }));
    const chatTags = [];
    await NR.start("test", {
      video: makeVideo(),
      createWorker: (kind) => makeChatFactory().create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
      intervalMs: 1600,
      onTags: (tags) => { for (const t of tags || []) if (t && String(t.source || "").startsWith("chat")) chatTags.push(t); },
    });
    // First tick: full world read + chat pass both run.
    await clock.advanceToNext();
    await drain(20);
    assert.strictEqual(state.calls, 1, "first tick runs the world read");
    assert.ok(chatRecs.n >= 1, "first tick runs the chat pass");
    // Steady for 3 s: the gate skips world reads, but the chat pass must
    // keep running on every real scan tick (the issue: preserve chat reading).
    for (let i = 0; i < 3; i += 1) {
      clock.warp(1000);
      await clock.advanceToNext();
      await drain(20);
    }
    assert.strictEqual(state.calls, 1, "steady picture: no world re-reads");
    assert.ok(chatRecs.n >= 3, `chat pass keeps running while the gate skips world reads (recs=${chatRecs.n})`);
    assert.ok(chatTags.length >= 1, "a chat handle read from the first pass is delivered");
    assert.ok(chatTags.some((t) => String(t.handle || "").toLowerCase() === "synthpilota"),
      "the synthetic chat handle survives the chat pass");
    await NR.stop();
    passed += 1;
    console.log("ok - chat reading keeps working while the gate skips world reads");
  }

  // --- Case E (review fix 1): the first check right after a full read
  // lands within about 1 second, and the first unread retry within 1500 ms.
  // Runs the WHOLE reader with the default 1600 ms interval.
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock);
    const state = { calls: 0, at: [], now: () => clock.now() };
    const iris = makeIrisStub(state, () => ({ type: "result", items: [] }));
    await NR.start("test", {
      video: makeVideo(),
      createWorker: (kind) => makeTessFactory().create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
      intervalMs: 1600,
      onTags: () => {},
    });
    // First tick: the full world read at the base interval.
    await clock.advanceToNext();
    await drain(20);
    assert.strictEqual(state.calls, 1, "first tick runs the full world read");
    // Review fix 1: immediately after the full read, the next cheap check
    // must be scheduled within about 1 second, NOT the full base interval.
    const afterRead = clock.pending()[0];
    assert.ok(afterRead, "the next check is scheduled right after the full read");
    const gapAfterRead = afterRead.at - state.at[0].t;
    assert.ok(gapAfterRead <= 1000,
      `the first check after a full read lands within about a second (got ${gapAfterRead} ms)`);
    // Step to that check: steady picture, so it skips and re-checks at ~1 s.
    clock.warp(afterRead.at - clock.now());
    await clock.advanceToNext();
    await drain(20);
    assert.strictEqual(state.calls, 1, "the post-read check is a cheap skip on a steady picture");
    const nextCheck = clock.pending()[0];
    assert.ok(nextCheck, "the cheap check stays scheduled");
    assert.ok(nextCheck.at - afterRead.at <= 1000,
      "the cheap check cadence stays at about a second");
    await NR.stop();
    passed += 1;
    console.log("ok - review fix 1: the first check after a full read lands within about a second");
  }

  // --- Case F (review fix 1): the FIRST retry of an unread candidate
  // happens within 1500 ms (not the base interval).
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock);
    const state = { calls: 0, at: [], now: () => clock.now() };
    // Reply 1 carries one nameless plate (unread candidate); later replies
    // keep the candidate so the retry cadence stays pinned.
    const iris = makeIrisStub(state, () => ({
      type: "result",
      items: [{ x: 320, y: 180, w: 60, h: 20, score: 5 }],
    }));
    await NR.start("test", {
      video: makeVideo(),
      createWorker: (kind) => makeTessFactory().create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
      intervalMs: 1600,
      onTags: () => {},
    });
    await clock.advanceToNext();
    await drain(20);
    assert.strictEqual(state.calls, 1, "first tick reads and sees the unread candidate");
    assert.ok(NR._test.unreadRecent(), "the unread candidate pins the retry cadence");
    // Review fix 1: the FIRST retry after the read that found the candidate
    // must be scheduled within 1500 ms, not the 1600 ms base interval.
    const firstRetry = clock.pending()[0];
    assert.ok(firstRetry, "the first retry is scheduled");
    const firstGap = firstRetry.at - state.at[0].t;
    assert.ok(firstGap <= 1500,
      `the first unread retry lands within 1500 ms (got ${firstGap} ms)`);
    await NR.stop();
    passed += 1;
    console.log("ok - review fix 1: the first unread retry lands within 1500 ms");
  }

  // --- Case G (review fix 2): a skipped check does NOT drop previously
  // read nameplates. The first read emits SynthPilotA; the next checks on
  // the same unchanged frame must keep emitting it (merged with chat tags),
  // never an empty list. A real full read that finds no plates still clears.
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock);
    const state = { calls: 0, at: [], now: () => clock.now() };
    // Every reply carries the same plate: since the round-3 fix an
    // unconfirmed plate keeps being re-read on a steady frame, so this case
    // drives the real pipeline until confirm.js confirms the plate (3
    // agreeing reads), then asserts the carry-forward across the skipped
    // checks that follow confirmation. The empty-reply phase for the
    // clear-check at the end flips irisReplyEmpty.
    let irisReplyEmpty = false;
    const iris = makeIrisStub(state, () => ({
      type: "result",
      items: irisReplyEmpty
        ? []
        : [{ x: 320, y: 180, w: 60, h: 20, score: 9, name: "SynthPilotA" }],
    }));
    const emitted = [];
    await NR.start("test", {
      video: makeVideo(),
      createWorker: (kind) => makeTessFactory().create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
      intervalMs: 1600,
      onTags: (tags) => { emitted.push((tags || []).map((t) => String(t.handle || ""))); },
    });
    // First tick: the full read emits SynthPilotA.
    await clock.advanceToNext();
    await drain(20);
    assert.strictEqual(state.calls, 1, "first tick runs the full world read");
    assert.ok(emitted.length >= 1 && emitted[0].includes("SynthPilotA"),
      "the first read delivers the accepted name");
    // Step through the scheduled checks on the unchanged frame: drive the
    // real pipeline until confirm.js confirms the plate, then the unchanged
    // frame skips again and the skipped checks carry the name forward.
    let confirmedAt = 0;
    for (let i = 0; i < 6 && !confirmedAt; i += 1) {
      const next = clock.pending()[0];
      assert.ok(next, "a check stays scheduled while the plate is unconfirmed");
      clock.warp(next.at - clock.now());
      await clock.advanceToNext();
      await drain(20);
      if (NR._test.unconfirmedPlateCount() === 0) confirmedAt = clock.now();
    }
    assert.ok(confirmedAt, "the unconfirmed plate confirms through the real pipeline");
    const callsAtConfirm = state.calls;
    const skipped = [];
    for (let i = 0; i < 4; i += 1) {
      const next = clock.pending()[0];
      assert.ok(next, "a cheap check stays scheduled");
      clock.warp(next.at - clock.now());
      await clock.advanceToNext();
      await drain(20);
      skipped.push(emitted[emitted.length - 1] || []);
    }
    assert.strictEqual(state.calls, callsAtConfirm,
      "after confirmation the unchanged frame skips the world read");
    assert.ok(skipped.length >= 3, `several skipped checks happened (got ${skipped.length})`);
    for (const batch of skipped) {
      assert.ok(batch.includes("SynthPilotA"),
        `a skipped check carries the previously read name forward (got [${batch.join(", ")}])`);
    }
    // A real full read that finds no plates still clears them: flip the
    // stub to an empty reply, paint a change so the next tick is a REAL
    // read, and the empty reply clears the carried name.
    irisReplyEmpty = true;
    const callsBeforeClear = state.calls;
    for (let y = 100; y < 120; y += 1) {
      for (let x = 100; x < 160; x += 1) {
        const i = (y * FRAME_W + x) * 3;
        pixels[i] = 220; pixels[i + 1] = 230; pixels[i + 2] = 240;
      }
    }
    for (let i = 0; i < 6 && state.calls < callsBeforeClear + 1; i += 1) {
      const next = clock.pending()[0];
      if (!next) break;
      clock.warp(next.at - clock.now());
      await clock.advanceToNext();
      await drain(20);
    }
    assert.strictEqual(state.calls, callsBeforeClear + 1, "the changed picture triggers a real full read");
    const afterRealRead = emitted[emitted.length - 1];
    assert.ok(!afterRealRead.includes("SynthPilotA"),
      "a real read that finds no plates clears the carried name");
    await NR.stop();
    passed += 1;
    console.log("ok - review fix 2: skipped checks carry the previously read name forward");
  }

  // --- Case H (review fix 3): a NONEMPTY invalid name ("!!! ???") is
  // counted as an unread candidate and retried, while a nameless plate and
  // an accepted name behave as before. Contact codes stay excluded.
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock);
    const state = { calls: 0, at: [], now: () => clock.now() };
    // Reply 1: one nameless plate + one garbled "!!! ???" plate. Later
    // replies keep both so the retry cadence stays pinned.
    const iris = makeIrisStub(state, () => ({
      type: "result",
      items: [
        { x: 320, y: 180, w: 60, h: 20, score: 5 },
        { x: 400, y: 200, w: 60, h: 20, score: 5, name: "!!! ???" },
      ],
    }));
    await NR.start("test", {
      video: makeVideo(),
      createWorker: (kind) => makeTessFactory().create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
      intervalMs: 1600,
      onTags: () => {},
    });
    await clock.advanceToNext();
    await drain(20);
    assert.strictEqual(state.calls, 1, "first tick reads");
    // Both the nameless plate AND the garbled nonempty name are counted.
    assert.strictEqual(NR._test.unreadPlateCount(), 2,
      "a nonempty invalid name is counted alongside the nameless plate");
    assert.ok(NR._test.unreadRecent(), "the unread candidates pin the retry cadence");
    // The predicate itself: contact codes stay excluded, accepted names pass.
    assert.strictEqual(NR._test.itemIsUnreadCandidate({ x: 10, y: 10, name: "XB-6150-CT" }, 640, 360), false,
      "a contact code is an intentional exclusion, never retried");
    assert.strictEqual(NR._test.itemIsUnreadCandidate({ x: 10, y: 10, name: "SynthPilotA" }, 640, 360), false,
      "an accepted name is a normal read, not an unread candidate");
    assert.strictEqual(NR._test.itemIsUnreadCandidate({ x: 10, y: 10, name: "!!! ???" }, 640, 360), true,
      "a nonempty invalid name is an unread candidate");
    // The garbled plate keeps being retried at the 1500 ms cadence.
    for (let i = 0; i < 4; i += 1) {
      const next = clock.pending()[0];
      if (!next) break;
      clock.warp(next.at - clock.now());
      await clock.advanceToNext();
      await drain(20);
    }
    assert.ok(state.calls >= 3, `the unread plates keep being retried (calls=${state.calls})`);
    await NR.stop();
    passed += 1;
    console.log("ok - review fix 3: a nonempty invalid name is retried alongside the nameless plate");
  }

  // --- Case I (review round 3): an unconfirmed plate is re-read on a
  // STEADY normal-brightness frame. The reader runs with the REAL
  // iris-reader/confirm.js (like reader.html); the first read at the base
  // interval returns SynthPilotA unconfirmed. Further unchanged checks must
  // keep re-reading until confirm.js confirms the plate, after which the
  // unchanged frame skips the full read again.
  {
    const clock = installFakeTimers();
    const NR = await loadReader(clock);
    const state = { calls: 0, at: [], now: () => clock.now() };
    // confirm.js requires ConfirmReads (3) agreeing reads from distinct
    // frames spanning ConfirmSpanMs (150 ms). The frame stamps stay steady;
    // the reader's own Date.now() stamps each read, so after three retries
    // the plate confirms even on an unchanged picture.
    const iris = makeIrisStub(state, () => ({
      type: "result",
      items: [{ x: 320, y: 180, w: 60, h: 20, score: 9, name: "SynthPilotA" }],
    }));
    const emitted = [];
    await NR.start("test", {
      video: makeVideo(),
      createWorker: (kind) => makeTessFactory().create(kind),
      createIrisWorker: () => Promise.resolve(iris.worker()),
      intervalMs: 1600,
      onTags: (tags) => {
        emitted.push((tags || []).map((t) => String(t.handle || "")));
      },
    });
    // First tick: full read at the base interval; the plate is unconfirmed.
    await clock.advanceToNext();
    await drain(20);
    assert.strictEqual(state.calls, 1, "first tick runs the full world read");
    assert.strictEqual(NR._test.confirmPlateCount(), 1, "confirm.js holds the plate");
    assert.strictEqual(NR._test.unconfirmedPlateCount(), 1,
      "the first read leaves the plate unconfirmed");
    assert.ok(emitted.length >= 1 && emitted[0].includes("SynthPilotA"),
      "the first read delivers the (unconfirmed) name");
    // Step the scheduled checks: on this steady NORMAL-brightness frame the
    // unconfirmed plate must keep triggering full reads (the old gate only
    // consulted the confirm state on dark frames).
    let confirmedAt = 0;
    for (let i = 0; i < 6 && !confirmedAt; i += 1) {
      const next = clock.pending()[0];
      assert.ok(next, "a check stays scheduled while the plate is unconfirmed");
      clock.warp(next.at - clock.now());
      await clock.advanceToNext();
      await drain(20);
      if (NR._test.unconfirmedPlateCount() === 0) confirmedAt = clock.now();
    }
    assert.ok(confirmedAt, "the unconfirmed plate is re-read until confirm.js confirms it");
    assert.ok(state.calls >= 2, `the steady frame keeps re-reading the unconfirmed plate (calls=${state.calls})`);
    // After confirmation, unchanged checks skip the full read again: the
    // carried name survives the skips and no further world read happens.
    const callsAtConfirm = state.calls;
    for (let i = 0; i < 4; i += 1) {
      const next = clock.pending()[0];
      assert.ok(next, "the loop stays scheduled after confirmation");
      clock.warp(next.at - clock.now());
      await clock.advanceToNext();
      await drain(20);
    }
    assert.strictEqual(state.calls, callsAtConfirm,
      "once confirmed, unchanged checks skip the full world read");
    const afterConfirm = emitted.slice(emitted.length - 3);
    for (const batch of afterConfirm) {
      assert.ok(batch.includes("SynthPilotA"),
        "the confirmed name keeps flowing through skipped checks");
    }
    await NR.stop();
    assert.strictEqual(NR._test.confirmPlateCount(), 0, "stop clears the confirm states");
    passed += 1;
    console.log("ok - review round 3: an unconfirmed plate is re-read on a steady frame until confirmed");
  }

  clearInterval(keepAlive);
  console.log(`${passed} passed, ${failed} failed`);
  if (failed === 0) console.log("# done test_faster_detection.js");
  if (failed > 0) process.exitCode = 1;
})().catch((err) => {
  console.log(String((err && err.stack) || err));
  process.exit(1);
});
