// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// F31-05: turning the name reader off and on reuses the live capture stream,
// so the Wayland share dialog (getDisplayMedia) is not shown again. A stream
// that ended, a stalled capture, or a different source falls back to exactly
// one new request; a paused stream is released after KEEP_STREAM_MS.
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

function makeTarget(extra) {
  const l = {};
  return Object.assign({
    addEventListener(e, f) { (l[e] = l[e] || []).push(f); },
    removeEventListener(e, f) { l[e] = (l[e] || []).filter((x) => x !== f); },
    fire(e) { (l[e] || []).slice().forEach((f) => f()); },
    listeners(e) { return (l[e] || []).length; },
  }, extra || {});
}

function makeMedia(frames) {
  const streams = [];
  return {
    streams,
    mediaDevices: {
      async getDisplayMedia() { return this.getUserMedia(); },
      async getUserMedia() {
        const track = makeTarget({
          muted: false,
          readyState: "live",
          label: "",
          stopped: 0,
          stop() { this.readyState = "ended"; this.stopped += 1; },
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

function loadReader(clock, logs, media) {
  logs.reports = [];
  const ctx = {
    window: {
      sentryOverlay: {
        appendLog: async (row) => { logs.push(row); },
        reportReaderHostState: async (st) => { logs.reports.push(st); },
        captureIsWayland: async () => Boolean(media.wayland),
      },
    },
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

const drain = async (n) => { for (let i = 0; i < (n || 40); i += 1) await Promise.resolve(); };

// Run timers until fake time reaches `ms` past now (each tick may reschedule).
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

async function setup(wayland) {
  const clock = installFakeTimers();
  const logs = [];
  const frames = { n: 1 };
  const media = makeMedia(frames);
  media.wayland = wayland !== false;
  const reader = loadReader(clock, logs, media);
  const factory = makeFactory();
  const scans = { count: 0 };
  const opts = { createWorker: (k) => factory.create(k), intervalMs: 800, onTags: () => { scans.count += 1; } };
  await reader.start("window:portal:0", opts);
  await drain();
  assert.strictEqual(media.streams.length, 1, "first stream opened");
  assert.ok(reader.isRunning(), "reader running");
  return { clock, logs, frames, media, reader, scans, opts };
}
const logged = (logs, re) => logs.some((r) => re.test(String(r.message || "")));


async function retoggleDoesNotRePrompt() {
  const t = await setup(true);
  await runFor(t.clock, 3000);
  await t.reader.stop();
  assert.ok(!t.reader.isRunning(), "reader off");
  assert.strictEqual(t.media.streams[0].track.stopped, 0, "paused capture kept");
  await t.reader.start("window:portal:0", t.opts);
  await drain();
  assert.strictEqual(t.media.streams.length, 1, "no second share dialog on retoggle");
  assert.ok(t.reader.isRunning(), "reader back on");
  assert.ok(logged(t.logs, /reusing the live capture stream/), "reuse logged");
  const before = t.scans.count;
  t.frames.n += 1;
  await runFor(t.clock, 3000);
  assert.ok(t.scans.count > before, "scanning on the reused stream");
  await t.reader.stop({ release: true });
  assert.strictEqual(t.media.streams[0].track.stopped, 1, "release stop ends the tracks");
  console.log("ok retoggle reuses the stream (no second dialog)");
}

async function endedWhilePausedAsksOnce() {
  const t = await setup(true);
  await t.reader.stop();
  t.media.streams[0].track.readyState = "ended"; // share revoked while paused
  await t.reader.start("window:portal:0", t.opts);
  await drain();
  assert.strictEqual(t.media.streams.length, 2, "one new dialog when the kept share is gone");
  await t.reader.stop();
  await t.reader.start("window:portal:0", t.opts);
  await drain();
  assert.strictEqual(t.media.streams.length, 2, "the new share is then reused");
  await t.reader.stop({ release: true });
  console.log("ok ended share falls back to one new dialog, then reuses");
}

async function keptStreamReleasedAfterTimeout() {
  const t = await setup(true);
  const keepMs = t.reader._test.KEEP_STREAM_MS;
  await t.reader.stop();
  await runFor(t.clock, keepMs + 1000);
  assert.strictEqual(t.media.streams[0].track.stopped, 1, "paused share released after the keep window");
  await t.reader.start("window:portal:0", t.opts);
  await drain();
  assert.strictEqual(t.media.streams.length, 2, "a later start asks again");
  await t.reader.stop({ release: true });
  console.log("ok paused share released after the keep window");
}

async function stalledCaptureIsNotReused() {
  const t = await setup(true);
  t.media.streams[0].track.fire("ended");
  await runFor(t.clock, 5000);
  assert.strictEqual(t.media.streams.length, 2, "stall restart asked for a fresh stream");
  assert.strictEqual(t.media.streams[0].track.stopped, 1, "stalled stream tracks stopped, not kept");
  await t.reader.stop({ release: true });
  console.log("ok stalled capture is released, not reused");
}

async function otherSourceIsNotReused() {
  const t = await setup(false); // X11 / Windows: source ids are known
  await t.reader.stop();
  await t.reader.start("screen:2:0", t.opts);
  await drain();
  assert.strictEqual(t.media.streams.length, 2, "different source opens a new stream");
  assert.strictEqual(t.media.streams[0].track.stopped, 1, "old source share released");
  await t.reader.stop({ release: true });
  console.log("ok a different source is not reused");
}

(async () => {
  await retoggleDoesNotRePrompt();
  await endedWhilePausedAsksOnce();
  await keptStreamReleasedAfterTimeout();
  await stalledCaptureIsNotReused();
  await otherSourceIsNotReused();
  console.log("# done test_f31_05_keep_capture.js");
})().catch((err) => { console.error(err); process.exit(1); });
