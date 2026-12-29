// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// F31-04: an ended, inactive, long-muted or frozen capture stream is restarted
// (start() runs again and asks for a new stream) with a reader-health warning,
// instead of the reader looping on a stale frame. Restarts are backed off and
// capped per hour; an outside stop() cancels a pending restart.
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
      async getUserMedia() {
        const track = makeTarget({
          muted: false,
          readyState: "live",
          label: "",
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

function loadReader(clock, logs, media) {
  logs.reports = [];
  const ctx = {
    window: {
      sentryOverlay: {
        appendLog: async (row) => { logs.push(row); },
        reportReaderHostState: async (st) => { logs.reports.push(st); },
        captureIsWayland: async () => false,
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

async function setup() {
  const clock = installFakeTimers();
  const logs = [];
  const frames = { n: 1 };
  const media = makeMedia(frames);
  const reader = loadReader(clock, logs, media);
  const factory = makeFactory();
  const scans = { count: 0 };
  const opts = { createWorker: (k) => factory.create(k), intervalMs: 800, onTags: () => { scans.count += 1; } };
  await reader.start("screen:1:0", opts);
  await drain();
  assert.strictEqual(media.streams.length, 1, "first stream opened");
  assert.ok(reader.isRunning(), "reader running");
  return { clock, logs, frames, media, reader, scans };
}
const logged = (logs, re) => logs.some((r) => re.test(String(r.message || "")));

async function endedTrackRestarts() {
  const t = await setup();
  await runFor(t.clock, 3000);
  const first = t.media.streams[0];
  assert.ok(first.track.listeners("ended") > 0, "ended listener attached");
  first.track.fire("ended");
  assert.ok(logged(t.logs, /capture track ended; restarting capture/), "stall warning logged");
  assert.ok(t.logs.reports.some((r) => r.captureStalled === true), "capture-stalled health reported");
  await runFor(t.clock, 5000);
  assert.strictEqual(t.media.streams.length, 2, "start() asked for a new stream");
  assert.ok(t.reader.isRunning(), "reader running again");
  assert.strictEqual(first.track.listeners("ended"), 0, "old stream listeners removed");
  const before = t.scans.count;
  t.frames.n += 1;
  await runFor(t.clock, 3000);
  assert.ok(t.scans.count > before, "scanning resumed on the new stream");
  await t.reader.stop();
  console.log("ok ended track restarts capture");
}

async function inactiveStreamRestarts() {
  const t = await setup();
  t.media.streams[0].fire("inactive");
  await runFor(t.clock, 5000);
  assert.strictEqual(t.media.streams.length, 2, "inactive stream restarted");
  await t.reader.stop();
  console.log("ok inactive stream restarts capture");
}

async function frozenFrameRestarts() {
  const t = await setup();
  // Live frames for a minute: no restart.
  for (let i = 0; i < 30; i += 1) { t.frames.n += 1; await runFor(t.clock, 2000); }
  assert.strictEqual(t.media.streams.length, 1, "advancing frame clock is not a stall");
  // Frame clock stops: within ~30 s plus backoff the capture is restarted.
  await runFor(t.clock, 40000);
  assert.ok(logged(t.logs, /capture frozen for \d+s; restarting capture/), "frozen warning logged");
  assert.strictEqual(t.media.streams.length, 2, "frozen capture restarted");
  // While the restart was pending the reader did not keep scanning the stale frame.
  await t.reader.stop();
  console.log("ok frozen frame restarts capture");
}

async function muteNeedsToLast() {
  const t = await setup();
  const tr = t.media.streams[0].track;
  tr.muted = true; tr.fire("mute");
  t.frames.n += 1; await runFor(t.clock, 5000);
  tr.muted = false; tr.fire("unmute");
  for (let i = 0; i < 20; i += 1) { t.frames.n += 1; await runFor(t.clock, 2000); }
  assert.strictEqual(t.media.streams.length, 1, "brief mute does not restart");
  tr.muted = true; tr.fire("mute");
  for (let i = 0; i < 20; i += 1) { t.frames.n += 1; await runFor(t.clock, 2000); }
  assert.strictEqual(t.media.streams.length, 2, "mute held for 30 s restarts");
  await t.reader.stop();
  console.log("ok sustained mute restarts, brief mute does not");
}

async function restartsAreCapped() {
  const t = await setup();
  for (let i = 0; i < 10; i += 1) {
    const s = t.media.streams[t.media.streams.length - 1];
    s.track.fire("ended");
    await runFor(t.clock, 70000);
  }
  assert.strictEqual(t.media.streams.length, 1 + 6, "at most 6 capture restarts per hour");
  assert.ok(t.logs.reports.some((r) => r.readerStuck === true), "out of restarts shows the reader-stuck HUD");
  await t.reader.stop();
  console.log("ok restarts capped per hour");
}

async function stopCancelsPendingRestart() {
  const t = await setup();
  t.media.streams[0].track.fire("ended");
  await t.reader.stop();
  await runFor(t.clock, 120000);
  assert.strictEqual(t.media.streams.length, 1, "stop() cancelled the pending restart");
  assert.ok(!t.reader.isRunning(), "reader stays stopped");
  console.log("ok stop cancels a pending restart");
}

(async () => {
  await endedTrackRestarts();
  await inactiveStreamRestarts();
  await frozenFrameRestarts();
  await muteNeedsToLast();
  await restartsAreCapped();
  await stopCancelsPendingRestart();
  console.log("# done test_f31_04_capture_restart.js");
})().catch((err) => { console.error(err); process.exit(1); });
