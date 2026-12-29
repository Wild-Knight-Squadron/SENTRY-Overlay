// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.133: one Overlay must not flood SENTRY. Shared per-host cap of 4,
 * intel events go out as /events/batch, 5xx/429/network wait with full jitter,
 * Intel sharing off sends nothing, the queue stays bounded.
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const TEST_MS = 8000;
const FILE_MS = 60000;
const IntelGate = require("../src/main/intel-gate");
const IntelUpload = require("../src/main/intel-upload");
const { createBackoffLanes } = require("../src/main/api-backoff");
const {
  createHostLimiter,
  computeFullJitterMs,
  parseRateLimitWait,
  clampMaxInflight,
  isClientErrorStatus,
} = require("../src/main/host-limiter");

function makeClock() {
  let now = 1_000;
  const timers = [];
  let nextId = 1;
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = { id: nextId++, at: now + Math.max(0, Number(ms) || 0), fn };
      timers.push(id);
      return id;
    },
    clearTimeout(id) {
      const idx = timers.indexOf(id);
      if (idx >= 0) timers.splice(idx, 1);
    },
    async advance(ms) {
      now += Math.max(0, Number(ms) || 0);
      const due = timers.filter((row) => row.at <= now).sort((a, b) => a.at - b.at);
      for (const row of due) {
        const idx = timers.indexOf(row);
        if (idx >= 0) timers.splice(idx, 1);
        await row.fn();
      }
    },
  };
}

function sighting(i, extra) {
  const t = Date.now() - i;
  return {
    type: "player",
    handle: `SynthPilot_${i}`,
    ts: t,
    logTs: t,
    ...(extra || {}),
  };
}

function keepEvent(kind, i) {
  const t = Date.now() - i;
  return {
    type: kind,
    handle: `Keep_${kind}_${i}`,
    ts: t,
    logTs: t,
  };
}

function makeUploader(opts) {
  const clock = opts.clock || makeClock();
  const posts = [];
  const settings = opts.settings || {
    intelStreamEnabled: true,
    sessionToken: "tok",
    gameLogEnabled: true,
  };
  const limiter = opts.limiter || null;
  const up = IntelGate.createIntelUploader({
    getSettings: () => settings,
    getShard: () => (opts.shard != null ? opts.shard : "pub_test_10000001_1"),
    normalizeBatch: (evs) => evs.map((ev) => ({
      event_kind: ev.type,
      handle: ev.handle,
      event_id: ev.event_id,
      shard_id: ev.shardId || "pub_test_10000001_1",
    })),
    onBatch: opts.onBatch,
    onAuthLoss: opts.onAuthLoss,
    onDropBatch: opts.onDropBatch,
    post: opts.post || ((body) => {
      posts.push(body);
      if (limiter && body && !opts.skipNote) limiter.noteResult(200, "");
      return { ok: true, status: 200 };
    }),
    limiter,
    getBackoffMs: opts.getBackoffMs || (() => (limiter ? limiter.waitMs() : 0)),
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    flushMs: opts.flushMs != null ? opts.flushMs : 0,
    maxPending: opts.maxPending,
    maxKeep: opts.maxKeep,
    maxBatchItems: opts.maxBatchItems,
    maxEventsPerItem: opts.maxEventsPerItem,
    maxQueueBytes: opts.maxQueueBytes,
    eager: opts.eager === true,
  });
  return { up, posts, settings, clock, limiter };
}

function withTimeout(name, fn, ms) {
  const limit = ms != null ? ms : TEST_MS;
  let timer;
  return Promise.race([
    Promise.resolve().then(fn),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout: ${name}`)), limit);
    }),
  ]).finally(() => { if (timer) clearTimeout(timer); });
}

// Fake uploads must resolve or time out so a broken epoch check cannot hang
// the file and leave Node exiting 0 with an empty event loop.
function parkedPost(settings, sent, opts) {
  const o = opts || {};
  let resolveFn = null;
  let calls = 0;
  let settled = false;
  const parkMs = o.parkMs != null ? o.parkMs : 1500;
  const post = () => {
    calls += 1;
    sent.push({
      token: settings.sessionToken,
      account: settings.sessionAccountId || "",
    });
    if (o.succeedAfterFirst && calls > 1) return { ok: true, status: 200 };
    return new Promise((resolve, reject) => {
      resolveFn = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error("parked upload timed out"));
      }, parkMs);
    });
  };
  return {
    post,
    resolve(value) { if (resolveFn) resolveFn(value); },
    calls: () => calls,
  };
}

function loadMutatedGate(mutate) {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "main", "intel-uploader.js"), "utf8");
  const next = mutate(src);
  assert.notStrictEqual(next, src, "mutation must change intel-uploader.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "intel-uploader-mut-"));
  const dest = path.join(dir, "intel-uploader.js");
  // The mutated copy lives outside src/main, so point its relative gate
  // require back at the real module before loading it.
  const gateAbs = path.join(__dirname, "..", "src", "main", "intel-gate.js");
  const patched = next.replace('require("./intel-gate")', `require(${JSON.stringify(gateAbs)})`);
  fs.writeFileSync(dest, patched);
  const resolved = require.resolve(dest);
  delete require.cache[resolved];
  return { mod: require(dest), dir, dest };
}

function unloadMutatedGate(loaded) {
  if (!loaded) return;
  try { delete require.cache[require.resolve(loaded.dest)]; } catch { /* ignore */ }
  try { fs.rmSync(loaded.dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

function uploaderFromGate(GateMod, settings, post, clock) {
  return GateMod.createIntelUploader({
    getSettings: () => settings,
    getShard: () => "pub_test_10000001_1",
    normalizeBatch: (evs) => evs.map((ev) => ({
      event_kind: ev.type,
      handle: ev.handle,
      event_id: ev.event_id,
      shard_id: ev.shardId || "pub_test_10000001_1",
    })),
    post,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    flushMs: 0,
    eager: false,
  });
}

async function runSwitchInflight(GateMod, nextAccount) {
  const settings = { intelStreamEnabled: true, sessionToken: "tok-A", gameLogEnabled: true };
  const sent = [];
  const park = parkedPost(settings, sent, { succeedAfterFirst: true });
  const up = uploaderFromGate(GateMod, settings, park.post, makeClock());
  up.noteSession("tok-A", "account-A");
  up.forward([sighting(40)], "gamelog");
  const flushA = up.flush();
  await Promise.resolve();
  settings.sessionToken = "tok-B";
  up.noteSession("tok-B", nextAccount);
  park.resolve({ ok: false, status: 503 });
  try {
    await flushA;
  } catch (err) {
    return { sent, pending: up.pendingCount(), error: err };
  }
  try {
    const flushB = up.flush();
    if (flushB && typeof flushB.then === "function") await flushB;
  } catch (err) {
    return { sent, pending: up.pendingCount(), error: err };
  }
  return { sent, pending: up.pendingCount(), error: null };
}

function jsonRes(status, body, headers) {
  const bag = headers || {};
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        const key = Object.keys(bag).find((k) => String(k).toLowerCase() === String(name).toLowerCase());
        return key != null ? String(bag[key]) : "";
      },
    },
    json: async () => (body == null ? {} : body),
  };
}

function realUploadHarness(opts) {
  const o = opts || {};
  const clock = o.clock || makeClock();
  const settings = o.settings || {
    intelStreamEnabled: true,
    sessionToken: "tok",
    apiBase: "https://api.test",
    gameLogEnabled: true,
  };
  const lim = o.limiter || createHostLimiter({
    maxInflight: 4,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    random: () => 1,
  });
  const lanes = o.lanes || createBackoffLanes({ now: clock.now, random: () => 1 });
  const fetches = [];
  const fetchFn = o.fetchFn || (async (url, init) => {
    fetches.push({ url, init });
    return jsonRes(200, { results: [] });
  });
  const deps = {
    getSettings: () => settings,
    limiter: lim,
    lanes,
    fetchFn,
    overlayVersion: "0.1.133",
  };
  return {
    clock,
    settings,
    lim,
    lanes,
    fetches,
    deps,
    upload: (items, extra) => IntelUpload.intelUploadFetch(items, { ...deps, ...(extra || {}) }),
  };
}

async function main() {
  assert.strictEqual(clampMaxInflight(4), 4);
  assert.strictEqual(clampMaxInflight(0), 4);
  assert.strictEqual(clampMaxInflight(99), 4, "server maximum is 4");
  assert.deepStrictEqual(IntelGate.PER_ITEM_KIND_CAP, {
    "ship-nearby": 40, kill: 20, "vehicle-destruction": 20, "mission-member": 20,
  });
  assert.strictEqual(IntelGate.MAX_BATCH_ITEMS, 50);
  assert.strictEqual(IntelGate.MAX_EVENTS_PER_ITEM, 80);

  // Full jitter never returns 0; Retry-After wins when larger.
  assert.strictEqual(computeFullJitterMs({ attempt: 1, baseMs: 1000, maxMs: 60000, random: () => 0 }), 1000);
  assert.strictEqual(computeFullJitterMs({ attempt: 1, baseMs: 1000, maxMs: 60000, random: () => 1 }), 1000);
  assert.strictEqual(computeFullJitterMs({ attempt: 3, baseMs: 1000, maxMs: 60000, random: () => 1 }), 4000);
  assert.strictEqual(computeFullJitterMs({
    attempt: 1, baseMs: 1000, maxMs: 60000, random: () => 0, retryAfterMs: 12000,
  }), 12000);
  assert.ok(parseRateLimitWait({
    get: (n) => (String(n).toLowerCase() === "ratelimit-remaining" ? "0"
      : String(n).toLowerCase() === "ratelimit-reset" ? "9" : ""),
  }) === 9000);

  // Host limiter: 20 jobs, at most 4 in flight.
  {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 4,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 1,
    });
    let current = 0;
    let peak = 0;
    const jobs = [];
    for (let i = 0; i < 20; i += 1) {
      jobs.push(lim.run(async () => {
        current += 1;
        peak = Math.max(peak, current);
        assert.ok(current <= 4, "never more than 4 in flight");
        await Promise.resolve();
        current -= 1;
      }));
    }
    await Promise.all(jobs);
    assert.strictEqual(peak, 4, "semaphore never exceeds 4");
    lim.close();
  }

  // 200 queued events: batched, at most 4 concurrent requests (shared with comments).
  {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 4,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 1,
    });
    let current = 0;
    let peak = 0;
    const posts = [];
    const up = IntelGate.createIntelUploader({
      getSettings: () => ({ intelStreamEnabled: true, sessionToken: "t", gameLogEnabled: true }),
      getShard: () => "pub_test_10000001_1",
      normalizeBatch: (evs) => evs.map((ev) => ({ event_kind: ev.type, handle: ev.handle })),
      limiter: lim,
      getBackoffMs: () => lim.waitMs(),
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      flushMs: 0,
      maxEventsPerItem: 80,
      maxBatchItems: 50,
      post: (body) => {
        posts.push(body);
        return lim.run(async () => {
          current += 1;
          peak = Math.max(peak, current);
          assert.ok(current <= 4);
          await Promise.resolve();
          current -= 1;
          return { ok: true, status: 200 };
        });
      },
    });
    const events = [];
    for (let i = 0; i < 200; i += 1) events.push(sighting(i));
    up.forward(events, "gamelog");
    const commentJobs = [];
    for (let i = 0; i < 16; i += 1) {
      commentJobs.push(lim.run(async () => {
        current += 1;
        peak = Math.max(peak, current);
        assert.ok(current <= 4, "never more than 4 in flight");
        await Promise.resolve();
        current -= 1;
      }));
    }
    await up.flush();
    await Promise.all(commentJobs);
    assert.ok(peak <= 4, `peak concurrent ${peak} <= 4`);
    assert.strictEqual(posts.length, 1, "200 events are one batch POST");
    assert.ok(Array.isArray(posts[0].items), "body uses items[]");
    const sent = IntelGate.eventsFromUploadBody(posts[0]);
    assert.strictEqual(sent.length, 200, "no events dropped");
    assert.strictEqual(sent[0].handle, "SynthPilot_0");
    assert.strictEqual(sent[199].handle, "SynthPilot_199");
    assert.ok(posts[0].items.length >= 3, "split into items of at most 80");
    assert.ok(posts[0].items.every((it) => it.events.length <= 80));
    lim.close();
  }

  // Small batches: 200 events become several POSTs, still capped at 4 in flight.
  {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 4,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 1,
    });
    let current = 0;
    let peak = 0;
    const posts = [];
    const up = IntelGate.createIntelUploader({
      getSettings: () => ({ intelStreamEnabled: true, sessionToken: "t", gameLogEnabled: true }),
      getShard: () => "pub_test_10000001_1",
      normalizeBatch: (evs) => evs.map((ev) => ({ event_kind: ev.type, handle: ev.handle })),
      limiter: lim,
      getBackoffMs: () => lim.waitMs(),
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      flushMs: 0,
      maxEventsPerItem: 10,
      maxBatchItems: 1,
      post: (body) => {
        current += 1;
        peak = Math.max(peak, current);
        posts.push(body);
        current -= 1;
        return { ok: true, status: 200 };
      },
    });
    const events = [];
    for (let i = 0; i < 200; i += 1) events.push(sighting(i));
    up.forward(events, "gamelog");
    for (let n = 0; n < 40; n += 1) {
      await up.flush();
      await clock.advance(0);
      if (!up.pendingCount()) break;
    }
    const sent = posts.flatMap((b) => IntelGate.eventsFromUploadBody(b));
    assert.strictEqual(sent.length, 200);
    assert.ok(posts.length >= 2, "paced as more than one POST when item size is small");
    assert.ok(posts.length <= 20, "batched, not one POST per event");
    assert.ok(peak <= 4);
    assert.ok(sent.every((ev, i) => ev.handle === `SynthPilot_${i}`), "order kept, no dups");
    lim.close();
  }

  // 5xx: jittered backoff, no request inside the backoff window.
  {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 4,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 1,
      baseMs: 1000,
      maxMs: 60000,
    });
    let sends = 0;
    const { up } = makeUploader({
      clock,
      limiter: lim,
      skipNote: true,
      post: () => {
        sends += 1;
        lim.noteResult(503, "");
        return { ok: false, status: 503 };
      },
    });
    up.forward([sighting(1)], "gamelog");
    await up.flush();
    assert.strictEqual(sends, 1);
    const wait = lim.waitMs();
    assert.ok(wait >= 1000, `full-jitter backoff ${wait} >= 1s`);
    await up.flush();
    assert.strictEqual(sends, 1, "no request inside the backoff");
    await clock.advance(wait - 1);
    await up.flush();
    assert.strictEqual(sends, 1, "still inside backoff");
    await clock.advance(1);
    await up.flush();
    assert.strictEqual(sends, 2, "retries only after backoff");
    lim.close();
  }

  // Retry-After is honoured (and a network error also backs off).
  {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 4,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      baseMs: 1000,
      maxMs: 60000,
    });
    let sends = 0;
    const { up } = makeUploader({
      clock,
      limiter: lim,
      skipNote: true,
      post: () => {
        sends += 1;
        if (sends === 1) {
          lim.noteResult(503, "12");
          return { ok: false, status: 503, retryAfter: "12" };
        }
        lim.noteResult(0, "");
        return { ok: false, status: 0 };
      },
    });
    up.forward([sighting(2)], "gamelog");
    await up.flush();
    assert.strictEqual(sends, 1);
    assert.ok(lim.waitMs() >= 12000, "Retry-After 12s");
    await clock.advance(11999);
    await up.flush();
    assert.strictEqual(sends, 1, "Retry-After not yet elapsed");
    await clock.advance(1);
    await up.flush();
    assert.strictEqual(sends, 2);
    assert.ok(lim.waitMs() >= 1000, "network error backs off at least 1s");
    lim.close();
  }

  // Circuit: five failures pause for the full cap.
  {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 4,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 1,
      baseMs: 1000,
      maxMs: 60000,
      circuitAfter: 5,
    });
    for (let i = 0; i < 5; i += 1) {
      const w = lim.waitMs();
      if (w) await clock.advance(w);
      lim.noteResult(500, "");
    }
    assert.ok(lim.waitMs() >= 60000, "circuit pause is 60s");
    let acquired = false;
    const p = lim.acquire().then((ok) => { acquired = ok; });
    await clock.advance(59999);
    assert.strictEqual(acquired, false, "no slot during circuit");
    await clock.advance(1);
    await p;
    assert.strictEqual(acquired, true);
    lim.release();
    lim.close();
  }

  // IntelGate off: nothing is sent (including leftover queue).
  {
    const settings = { intelStreamEnabled: false, sessionToken: "tok", gameLogEnabled: true };
    const { up, posts } = makeUploader({ settings, eager: true });
    up.forward(Array.from({ length: 20 }, (_, i) => sighting(i)), "gamelog");
    await up.flush();
    assert.strictEqual(posts.length, 0);
    assert.strictEqual(up.pendingCount(), 0);
    settings.intelStreamEnabled = true;
    up.forward([sighting(99)], "gamelog");
    await up.flush();
    assert.strictEqual(posts.length, 1);
    settings.intelStreamEnabled = false;
    up.forward([sighting(100)], "gamelog");
    await up.flush();
    assert.strictEqual(posts.length, 1, "sharing off drops the queue");
    assert.strictEqual(up.pendingCount(), 0);
  }

  // Queue stays bounded: oldest sightings drop first; kills / associate stay.
  {
    const { up } = makeUploader({
      maxPending: 50,
      maxKeep: 80,
      eager: false,
    });
    const mixed = [];
    for (let i = 0; i < 40; i += 1) mixed.push(keepEvent("kill", i));
    for (let i = 0; i < 20; i += 1) mixed.push(keepEvent("associate", i));
    for (let i = 0; i < 200; i += 1) mixed.push(sighting(i));
    up.forward(mixed, "gamelog");
    assert.ok(up.pendingCount() <= 80, `bounded ${up.pendingCount()}`);
    assert.ok(up.pendingCount() <= 50 || up.pendingCount() === 60, "soft cap drops sightings");
    // Drain without posting by inspecting via a capturing post after the fact:
    const kinds = [];
    const probe = IntelGate.createIntelUploader({
      getSettings: () => ({ intelStreamEnabled: true, sessionToken: "t", gameLogEnabled: true }),
      getShard: () => "pub_test_10000001_1",
      normalizeBatch: (evs) => evs.map((ev) => ({ event_kind: ev.type, handle: ev.handle })),
      post: (body) => {
        kinds.push(...IntelGate.eventsFromUploadBody(body).map((e) => e.event_kind));
        return { ok: true };
      },
      eager: true,
      maxPending: 50,
      maxKeep: 80,
    });
    probe.forward(mixed, "gamelog");
    assert.ok(probe.pendingCount() <= 80);
    await probe.flush();
    const kills = kinds.filter((k) => k === "kill").length;
    const assoc = kinds.filter((k) => k === "associate").length;
    assert.strictEqual(kills, 40, "kills are never dropped for the soft cap");
    assert.strictEqual(assoc, 20, "associate is never dropped for the soft cap");
    assert.ok(kinds.filter((k) => k === "player").length <= 20);
  }

  // Same event is not queued twice (client fingerprint).
  {
    const { up, posts } = makeUploader({ eager: true });
    const ev = sighting(7);
    up.forward([ev, ev], "gamelog");
    await up.flush();
    assert.strictEqual(IntelGate.eventsFromUploadBody(posts[0]).length, 1);
    up.forward([ev], "gamelog");
    await up.flush();
    assert.strictEqual(posts.length, 1, "already-sent fingerprint is not resent");
  }

  // flushPending / shard change does not dump many POSTs.
  {
    const posts = [];
    const { up, clock } = makeUploader({
      flushMs: 250,
      maxEventsPerItem: 80,
      maxBatchItems: 50,
      post: (body) => { posts.push(body); return { ok: true }; },
    });
    up.forward(Array.from({ length: 200 }, (_, i) => sighting(i)), "gamelog");
    up.flushPending();
    await clock.advance(0);
    assert.ok(posts.length <= 1, "one paced batch, not a dump");
    assert.strictEqual(IntelGate.eventsFromUploadBody(posts[0] || {}).length, 200);
  }

  // Sharing turned off while waiting for a slot: drop the batch, do not send.
  {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 4,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 1,
    });
    const held = [];
    for (let i = 0; i < 4; i += 1) held.push(await lim.acquire());
    assert.strictEqual(lim.state().inflight, 4);
    const settings = { intelStreamEnabled: true, sessionToken: "tok", gameLogEnabled: true };
    const posts = [];
    const { up } = makeUploader({
      clock,
      settings,
      limiter: lim,
      skipNote: true,
      post: async (body) => {
        const slot = await lim.acquire();
        if (!slot) return { ok: false, status: 429, backoff: true };
        try {
          if (!IntelGate.intelSharingOn(settings)) return { ok: false, drop: true, skipped: "sharing-off" };
          posts.push(body);
          return { ok: true, status: 200 };
        } finally {
          lim.release();
        }
      },
    });
    up.forward(Array.from({ length: 10 }, (_, i) => sighting(i)), "gamelog");
    const flushP = up.flush();
    await Promise.resolve();
    settings.intelStreamEnabled = false;
    held.forEach(() => lim.release());
    await flushP;
    assert.strictEqual(posts.length, 0, "sharing-off during slot wait sends nothing");
    assert.strictEqual(up.pendingCount(), 0, "waiting batch is dropped, not re-queued");
    lim.close();
  }

  // 4xx: never retry except 408/429. 401 clears the session. 403 pauses.
  {
    const clock = makeClock();
    for (const status of [400, 413]) {
      let sends = 0;
      let dropped = 0;
      const { up } = makeUploader({
        clock,
        flushMs: 0,
        onDropBatch: (n) => { dropped += n; },
        post: () => { sends += 1; return { ok: false, status }; },
      });
      up.forward([sighting(status)], "gamelog");
      await up.flush();
      assert.strictEqual(sends, 1, `${status} sent once`);
      await clock.advance(60000);
      await up.flush();
      assert.strictEqual(sends, 1, `${status} is not retried`);
      assert.strictEqual(up.pendingCount(), 0, `${status} drops the batch`);
      assert.ok(dropped >= 1, `${status} logs the drop count`);
    }
    {
      let sends = 0;
      let lost = 0;
      const settings = { intelStreamEnabled: true, sessionToken: "tok", gameLogEnabled: true };
      const { up } = makeUploader({
        clock,
        settings,
        onAuthLoss: () => { settings.sessionToken = ""; lost += 1; },
        post: () => { sends += 1; return { ok: false, status: 401, drop: true, usedToken: "tok" }; },
      });
      up.forward([sighting(401), sighting(402)], "gamelog");
      await up.flush();
      assert.strictEqual(sends, 1);
      assert.strictEqual(lost, 1, "401 clears the stored session");
      assert.strictEqual(settings.sessionToken, "");
      assert.strictEqual(up.pendingCount(), 0);
      await clock.advance(60000);
      settings.intelStreamEnabled = true;
      settings.sessionToken = "tok";
      await up.flush();
      assert.strictEqual(sends, 1, "401 does not retry the dropped batch");
    }
    {
      let sends = 0;
      const { up } = makeUploader({
        clock,
        post: () => { sends += 1; return { ok: false, status: 403, pause: true }; },
      });
      up.forward([sighting(403)], "gamelog");
      await up.flush();
      assert.strictEqual(sends, 1);
      assert.ok(up.paused(), "403 pauses uploads");
      await clock.advance(60000);
      await up.flush();
      assert.strictEqual(sends, 1, "403 is not retried while paused");
      assert.ok(up.pendingCount() >= 1, "403 holds the queue");
    }
    {
      const lim = createHostLimiter({
        maxInflight: 4,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        random: () => 1,
      });
      lim.noteResult(503, "");
      const blocked = lim.waitMs();
      assert.ok(blocked >= 1000);
      lim.noteResult(400, "");
      lim.noteResult(401, "");
      lim.noteResult(403, "");
      lim.noteResult(413, "");
      assert.ok(lim.waitMs() >= blocked - 1, "4xx does not reset limiter backoff");
      lim.close();
    }
  }

  // Stable event_id across a retry; usage telemetry counts the send once.
  {
    const clock = makeClock();
    const ids = [];
    let usage = 0;
    const lim = createHostLimiter({
      maxInflight: 4,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 1,
    });
    const { up } = makeUploader({
      clock,
      limiter: lim,
      skipNote: true,
      onBatch: (batch) => { usage += batch.length; },
      post: (body) => {
        ids.push(IntelGate.eventsFromUploadBody(body).map((e) => e.event_id));
        if (ids.length === 1) {
          lim.noteResult(503, "");
          return { ok: false, status: 503 };
        }
        lim.noteResult(200, "");
        return { ok: true, status: 200 };
      },
    });
    up.forward([sighting(8)], "gamelog");
    await up.flush();
    assert.strictEqual(ids.length, 1);
    assert.ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ids[0][0]));
    await clock.advance(lim.waitMs());
    await up.flush();
    assert.strictEqual(ids.length, 2);
    assert.strictEqual(ids[0][0], ids[1][0], "event_id is unchanged across retries");
    assert.strictEqual(usage, 1, "retries are not counted in usage telemetry");
    lim.close();
  }

  // Per-kind caps: 50 kills become three items of at most 20.
  {
    const { up, posts } = makeUploader({ eager: true });
    up.forward(Array.from({ length: 50 }, (_, i) => keepEvent("kill", i)), "gamelog");
    await up.flush();
    assert.strictEqual(posts.length, 1);
    assert.strictEqual(posts[0].items.length, 3);
    assert.ok(posts[0].items.every((it) => it.events.length <= IntelGate.PER_ITEM_KIND_CAP.kill));
    assert.strictEqual(posts[0].items.reduce((n, it) => n + it.events.length, 0), 50);
    const nearby = [];
    const up2 = IntelGate.createIntelUploader({
      getSettings: () => ({ intelStreamEnabled: true, sessionToken: "t", gameLogEnabled: true }),
      getShard: () => "pub_test_10000001_1",
      normalizeBatch: (evs) => evs.map((ev) => ({ event_kind: ev.type, handle: ev.handle })),
      post: (body) => { nearby.push(body); return { ok: true }; },
      eager: true,
    });
    up2.forward(Array.from({ length: 90 }, (_, i) => keepEvent("ship-nearby", i)), "gamelog");
    await up2.flush();
    assert.ok(nearby[0].items.every((it) => it.events.length <= 40));
    assert.strictEqual(nearby[0].items.reduce((n, it) => n + it.events.length, 0), 90);
  }

  // Failed in-flight batch is not re-queued when sharing is already off.
  {
    const settings = { intelStreamEnabled: true, sessionToken: "tok", gameLogEnabled: true };
    const { up } = makeUploader({
      settings,
      post: () => {
        settings.intelStreamEnabled = false;
        return { ok: false, status: 503 };
      },
    });
    up.forward([sighting(9)], "gamelog");
    await up.flush();
    assert.strictEqual(up.pendingCount(), 0, "sharing-off during a failed send drops the batch");
    settings.intelStreamEnabled = true;
    await up.flush();
    assert.strictEqual(up.pendingCount(), 0, "nothing left to send after sharing returns");
  }

  // Limiter wait queue is bounded.
  {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 1,
      maxWaiters: 2,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });
    assert.strictEqual(await lim.acquire(), true);
    const a = lim.acquire();
    const b = lim.acquire();
    const c = await lim.acquire();
    assert.strictEqual(c, false, "waiters past the bound are rejected");
    lim.release();
    assert.strictEqual(await a, true);
    lim.release();
    assert.strictEqual(await b, true);
    lim.release();
    lim.close();
  }

  // main.js wiring: batch path, limiter, no immediate splice-and-post.
  {
    const mainSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
    const uploadSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "intel-upload.js"), "utf8");
    const apiSrc = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "api.js"), "utf8");
    assert.ok(mainSrc.includes("createHostLimiter"), "host limiter constructed");
    assert.ok(mainSrc.includes("IntelUpload.intelUploadFetch"), "main.js uses the extracted fetch");
    assert.ok(uploadSrc.includes("/api/v1/overlay/intel-stream/events/batch"), "batch endpoint");
    assert.strictEqual((uploadSrc.match(/intel-stream\/events\/batch/g) || []).length, 1);
    assert.ok(uploadSrc.includes("limiter.acquire") || uploadSrc.includes(".acquire()"));
    assert.ok(mainSrc.includes("apiMaxInflight"));
    assert.ok(!/intel-stream\/events", \{\s*method: "POST"/.test(mainSrc), "single /events POST is gone");
    assert.ok(mainSrc.includes("function intelUploadFetch"), "uploads use intelUploadFetch");
    assert.ok(mainSrc.includes("shouldClearSession"), "401 clears only the matching token");
    const gameSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "gamelog.js"), "utf8");
    assert.ok(gameSrc.includes("sourceIndex"), "Game.log stamps the event index within the line");
    assert.ok(/navcom:logout[\s\S]{0,800}intelUploader\.dropAll\(\)/.test(mainSrc), "logout clears the intel queue");
    assert.ok(uploadSrc.includes('skipped: "sharing-off"'), "sharing re-check after the slot");
    assert.ok(/Math\.max\(1000, Math\.round\(exp \* Math\.random\(\)\)\)/.test(apiSrc), "renderer jitter floor is 1 s");
    assert.ok(!/Math\.max\(1, Math\.round\(exp \* Math\.random\(\)\)\)/.test(apiSrc), "renderer no longer floors at 1 ms");
  }

  // Real intelUploadFetch (the main.js path) with a fake clock — not a reimplemented mock.
  {
    const sample = [{ shard_id: "pub_test_10000001_1", events: [{ event_kind: "player", handle: "SynthKite", event_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" }] }];

    // Sharing-off during slot wait: 4 slots held, then opt-out, then release.
    {
      const clock = makeClock();
      const lim = createHostLimiter({
        maxInflight: 4,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        random: () => 1,
      });
      const held = [];
      for (let i = 0; i < 4; i += 1) held.push(await lim.acquire());
      const settings = {
        intelStreamEnabled: true, sessionToken: "tok", apiBase: "https://api.test", gameLogEnabled: true,
      };
      let fetches = 0;
      const h = realUploadHarness({
        clock,
        settings,
        limiter: lim,
        fetchFn: async () => { fetches += 1; return jsonRes(200, { results: [] }); },
      });
      const pending = h.upload(sample);
      await Promise.resolve();
      settings.intelStreamEnabled = false;
      held.forEach(() => lim.release());
      const result = await pending;
      assert.strictEqual(fetches, 0, "real fetch is not called after sharing-off during slot wait");
      assert.strictEqual(result.skipped, "sharing-off");
      assert.strictEqual(lim.state().inflight, 0, "slot is released when sharing is off");
      lim.close();
    }

    // 401: matching token clears; stale token after re-sign-in does not.
    {
      const settings = {
        intelStreamEnabled: true, sessionToken: "old-tok", apiBase: "https://api.test", gameLogEnabled: true,
      };
      const h = realUploadHarness({
        settings,
        fetchFn: async () => {
          settings.sessionToken = "new-tok";
          return jsonRes(401, { error: "expired" });
        },
      });
      const stale = await h.upload(sample);
      assert.strictEqual(stale.status, 401);
      assert.strictEqual(stale.usedToken, "old-tok");
      assert.strictEqual(IntelUpload.shouldClearSession(stale.usedToken, settings.sessionToken), false);
      assert.strictEqual(settings.sessionToken, "new-tok", "stale 401 must not wipe the new session");

      let lost = 0;
      const liveSettings = {
        intelStreamEnabled: true, sessionToken: "live-tok", apiBase: "https://api.test", gameLogEnabled: true,
      };
      const live = realUploadHarness({
        settings: liveSettings,
        fetchFn: async () => jsonRes(401, {}),
      });
      const { up } = makeUploader({
        settings: liveSettings,
        onAuthLoss: (result) => {
          if (IntelUpload.shouldClearSession(result && result.usedToken, liveSettings.sessionToken)) {
            liveSettings.sessionToken = "";
            lost += 1;
          }
        },
        post: ({ items }) => live.upload(items),
      });
      up.forward([sighting(11)], "gamelog");
      await up.flush();
      assert.strictEqual(lost, 1, "401 for the current token clears the session");
      assert.strictEqual(liveSettings.sessionToken, "");
      assert.strictEqual(up.pendingCount(), 0);

      const keepClock = makeClock();
      const keepSettings = {
        intelStreamEnabled: true, sessionToken: "old-tok", apiBase: "https://api.test", gameLogEnabled: true,
      };
      let keepLost = 0;
      let keepSends = 0;
      const keep = realUploadHarness({
        clock: keepClock,
        settings: keepSettings,
        fetchFn: async () => {
          keepSends += 1;
          if (keepSends === 1) {
            keepSettings.sessionToken = "new-tok";
            return jsonRes(401, {});
          }
          return jsonRes(200, { results: [] });
        },
      });
      const keepUp = makeUploader({
        clock: keepClock,
        settings: keepSettings,
        onAuthLoss: (result) => {
          if (IntelUpload.shouldClearSession(result && result.usedToken, keepSettings.sessionToken)) {
            keepSettings.sessionToken = "";
            keepLost += 1;
          }
        },
        post: ({ items }) => keep.upload(items),
      }).up;
      keepUp.forward([sighting(12)], "gamelog");
      await keepUp.flush();
      assert.strictEqual(keepLost, 0, "stale 401 does not run onAuthLoss");
      assert.strictEqual(keepSettings.sessionToken, "new-tok");
      assert.ok(keepUp.pendingCount() >= 1, "stale 401 re-queues for the new session");
      assert.ok(keepUp.clientWaitMs() >= 1000, "stale 401 re-queue waits at least 1 s");
      await keepUp.flush();
      assert.strictEqual(keepSends, 1, "stale 401 does not retry inside the 1 s pause");
      await keepClock.advance(keepUp.clientWaitMs());
      await keepUp.flush();
      assert.strictEqual(keepSends, 2, "stale 401 retries after the 1 s pause");
    }

    // 2xx records on the limiter and lane: resets failure counts, honours Retry-After.
    {
      const clock = makeClock();
      const h = realUploadHarness({ clock });
      h.lim.noteResult(503, "");
      h.lanes.note("upload", 503, "");
      assert.ok(h.lim.waitMs() >= 1000);
      assert.ok(h.lim.state().failures >= 1);
      assert.ok(h.lanes.waitMs("upload") > 0);
      await clock.advance(Math.max(h.lim.waitMs(), h.lanes.waitMs("upload")));
      h.deps.fetchFn = async () => jsonRes(200, { results: [] }, { "Retry-After": "12" });
      const ok = await h.upload(sample);
      assert.strictEqual(ok.ok, true);
      assert.strictEqual(h.lim.state().failures, 0, "2xx resets limiter failures");
      assert.strictEqual(h.lanes.state().upload.failures, 0, "2xx resets lane failures");
      assert.ok(h.lim.waitMs() >= 12000, "2xx still honours Retry-After");
      h.lim.close();
    }

    // Re-emit while in flight reuses the same event_id (content fingerprint).
    {
      const clock = makeClock();
      let resolveFetch;
      const bodies = [];
      const h = realUploadHarness({
        clock,
        fetchFn: (url, init) => {
          bodies.push(JSON.parse(init.body));
          return new Promise((resolve) => {
            resolveFetch = () => resolve(jsonRes(200, { results: [] }));
          });
        },
      });
      const { up } = makeUploader({
        clock,
        settings: h.settings,
        limiter: h.lim,
        skipNote: true,
        post: ({ items }) => h.upload(items),
      });
      const ev = sighting(21);
      up.forward([ev], "gamelog");
      const first = up.flush();
      await Promise.resolve();
      up.forward([ev], "gamelog");
      assert.strictEqual(up.pendingCount(), 0, "in-flight copy is not queued again");
      resolveFetch();
      await first;
      assert.strictEqual(bodies.length, 1);
      const id = bodies[0].items[0].events[0].event_id;
      assert.ok(id);
      assert.strictEqual(up.pendingCount(), 0, "success does not leave a second copy");

      let n = 0;
      let failResolve;
      const retryBodies = [];
      const h2 = realUploadHarness({
        clock,
        fetchFn: (url, init) => {
          retryBodies.push(JSON.parse(init.body));
          n += 1;
          if (n === 1) {
            return new Promise((resolve) => {
              failResolve = () => resolve(jsonRes(503, {}));
            });
          }
          return jsonRes(200, { results: [] });
        },
      });
      const up2 = makeUploader({
        clock,
        settings: h2.settings,
        limiter: h2.lim,
        skipNote: true,
        getBackoffMs: () => Math.max(h2.lim.waitMs(), h2.lanes.waitMs("upload")),
        post: ({ items }) => h2.upload(items),
      }).up;
      const ev2 = sighting(22);
      up2.forward([ev2], "gamelog");
      const flush1 = up2.flush();
      await Promise.resolve();
      up2.forward([ev2], "gamelog");
      failResolve();
      await flush1;
      await clock.advance(Math.max(h2.lim.waitMs(), h2.lanes.waitMs("upload")));
      await up2.flush();
      assert.strictEqual(retryBodies.length, 2);
      assert.strictEqual(
        retryBodies[0].items[0].events[0].event_id,
        retryBodies[1].items[0].events[0].event_id,
        "re-emit during flight keeps the same event_id across retry",
      );
      h.lim.close();
      h2.lim.close();
    }

    // Repeated 400/413/422/404 pause new batches; dropped batches are not resent.
    {
      const clock = makeClock();
      let fetches = 0;
      const h = realUploadHarness({
        clock,
        fetchFn: async () => { fetches += 1; return jsonRes(400, { error: "bad" }); },
      });
      const { up } = makeUploader({
        clock,
        settings: h.settings,
        limiter: h.lim,
        getBackoffMs: () => h.lim.waitMs(),
        skipNote: true,
        post: ({ items }) => h.upload(items),
      });
      up.forward([sighting(31)], "gamelog");
      await up.flush();
      assert.strictEqual(fetches, 1);
      assert.strictEqual(up.pendingCount(), 0, "400 drops the batch");
      assert.ok(isClientErrorStatus(400));
      assert.strictEqual(h.lim.waitMs(), 0, "intel 400 does not pause the shared limiter");
      const pause = up.clientWaitMs();
      assert.ok(pause >= 1000, "400 starts an intel-only client-error pause");
      up.forward([sighting(32)], "gamelog");
      await up.flush();
      assert.strictEqual(fetches, 1, "new batch waits out the 4xx pause");
      await clock.advance(pause);
      await up.flush();
      assert.strictEqual(fetches, 2, "next new batch sends once the pause ends");
      assert.strictEqual(up.pendingCount(), 0);
      h.lim.close();
    }

    // G: a 404 lookup on the shared limiter must not pause all SENTRY traffic.
    {
      const clock = makeClock();
      const lim = createHostLimiter({
        maxInflight: 4,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        random: () => 1,
      });
      lim.noteResult(404, "");
      lim.noteResult(400, "");
      assert.strictEqual(lim.waitMs(), 0, "lookup 404/400 does not pause the shared limiter");
      assert.strictEqual(await lim.acquire(), true, "other SENTRY calls can still take a slot");
      lim.release();
      lim.close();
    }
  }

  // F: fingerprint identifies the source occurrence, not just kind+ms.
  {
    const t = Date.now() - 1000;
    const killA = {
      type: "kill", victim: "SynthAlice", killer: "SynthBob", victimGEID: "1", killerGEID: "2",
      weapon: "P4", ts: t, logTs: t,
    };
    const killB = {
      type: "kill", victim: "SynthCara", killer: "SynthBob", victimGEID: "3", killerGEID: "2",
      weapon: "P4", ts: t, logTs: t,
    };
    assert.notStrictEqual(
      IntelGate.fingerprintIntelEvent(killA),
      IntelGate.fingerprintIntelEvent(killB),
      "two kills in the same ms have different fingerprints",
    );
    const { up, posts } = makeUploader({ eager: true });
    up.forward([killA, killB], "gamelog");
    await up.flush();
    const sentKills = IntelGate.eventsFromUploadBody(posts[0] || {});
    assert.strictEqual(sentKills.length, 2, "both same-ms kills are sent");
    assert.notStrictEqual(sentKills[0].event_id, sentKills[1].event_id);

    const wreck0 = {
      type: "vehicle-destruction", vehicleId: "555", fromLevel: 0, toLevel: 1,
      driver: "SynthAltA", causer: "SynthAltB", ts: t, logTs: t,
    };
    const wreck1 = {
      type: "vehicle-destruction", vehicleId: "555", fromLevel: 1, toLevel: 2,
      driver: "SynthAltA", causer: "SynthAltB", ts: t, logTs: t,
    };
    const wreckOther = {
      type: "vehicle-destruction", vehicleId: "777", fromLevel: 0, toLevel: 1,
      driver: "SynthAltC", causer: "SynthAltD", ts: t, logTs: t,
    };
    const wrecks = [];
    const upW = IntelGate.createIntelUploader({
      getSettings: () => ({ intelStreamEnabled: true, sessionToken: "t", gameLogEnabled: true }),
      getShard: () => "pub_test_10000001_1",
      normalizeBatch: (evs) => evs.map((ev) => ({
        event_kind: ev.type, vehicle_id: ev.vehicleId, from_level: ev.fromLevel, to_level: ev.toLevel,
        event_id: ev.event_id,
      })),
      post: (body) => { wrecks.push(body); return { ok: true }; },
      eager: true,
    });
    upW.forward([wreck0, wreck1, wreckOther], "gamelog");
    await upW.flush();
    const sentW = IntelGate.eventsFromUploadBody(wrecks[0] || {});
    assert.strictEqual(sentW.length, 3, "same-ms 0→1, 1→2, and a second vehicle are all sent");
    assert.strictEqual(sentW.filter((e) => e.vehicle_id === "555").length, 2);
    assert.strictEqual(sentW.filter((e) => e.vehicle_id === "777").length, 1);

    const line = "<Actor Death> CActor::Kill: 'SynthAlice' killed by 'SynthBob'";
    const reread = {
      type: "kill", victim: "SynthAlice", killer: "SynthBob", sourceLine: line, sourceIndex: 0, ts: t, logTs: t,
    };
    assert.strictEqual(
      IntelGate.fingerprintIntelEvent(reread),
      IntelGate.fingerprintIntelEvent({ ...reread }),
      "a true re-read of the same line matches",
    );
    const { up: upR, posts: postsR } = makeUploader({ eager: true });
    upR.forward([reread], "gamelog");
    await upR.flush();
    upR.forward([{ ...reread }], "gamelog");
    await upR.flush();
    assert.strictEqual(postsR.length, 1, "re-read of the same line is not sent twice");
    assert.strictEqual(IntelGate.eventsFromUploadBody(postsR[0]).length, 1);
  }

  // H: idByFp is forgotten when a row is dropped or aged out, and LRU-capped.
  {
    const { up } = makeUploader({ maxPending: 20, maxKeep: 20, eager: false });
    for (let i = 0; i < 200; i += 1) up.forward([sighting(i)], "gamelog");
    assert.ok(up.pendingCount() <= 20);
    assert.ok(up.idMapSize() <= 20, `dropped rows forget their id (${up.idMapSize()})`);

    const ageClock = makeClock();
    const aged = makeUploader({
      maxPending: 50,
      maxKeep: 50,
      eager: false,
      clock: ageClock,
    });
    const born = ageClock.now();
    aged.up.forward([{ type: "player", handle: "SynthOldPilot", ts: born, logTs: born }], "gamelog");
    assert.strictEqual(aged.up.pendingCount(), 1);
    assert.strictEqual(aged.up.idMapSize(), 1);
    await ageClock.advance(IntelGate.SHARE_MAX_AGE_MS + 1);
    const later = ageClock.now();
    aged.up.forward([{ type: "player", handle: "SynthNewPilot", ts: later, logTs: later }], "gamelog");
    assert.strictEqual(aged.up.pendingCount(), 1, "aged-out row is pruned");
    assert.strictEqual(aged.up.idMapSize(), 1, "aged-out row is forgotten from idByFp");

    const big = makeUploader({ maxPending: 5000, maxKeep: 5000, eager: false });
    for (let i = 0; i < 4500; i += 1) big.up.forward([keepEvent("kill", i)], "gamelog");
    assert.ok(big.up.idMapSize() <= IntelGate.ID_BY_FP_CAP, `idByFp LRU cap ${big.up.idMapSize()}`);
    assert.strictEqual(IntelGate.ID_BY_FP_CAP, 4000);
  }

  // Account id comes from /auth/me (user.id, else handle), never the token.
  {
    const SessionAccount = require("../src/main/session-account");
    assert.strictEqual(IntelGate.accountIdFromMe({ user: { id: " 42 ", rsi_handle: "SynthKite" } }), "id:42");
    assert.strictEqual(IntelGate.accountIdFromMe({ user: { rsi_handle: " SynthKite " } }), "handle:synthkite");
    assert.strictEqual(IntelGate.accountIdFromMe({ authenticated: true, user: { handle: "SynthKite" } }), "handle:synthkite");
    assert.strictEqual(IntelGate.normalizeAccountId(" SynthKite "), "synthkite");
    assert.strictEqual(IntelGate.accountIdFromMe(null), "");
    assert.strictEqual(IntelGate.accountIdFromMe({ user: {} }), "");
    assert.notStrictEqual(
      IntelGate.accountIdFromMe({ user: { id: "synthkite" } }),
      IntelGate.accountIdFromMe({ user: { rsi_handle: "synthkite" } }),
      "id: and handle: prefixes must not false-match",
    );

    const settings = { intelStreamEnabled: true, sessionToken: "tok-A", gameLogEnabled: true };
    const { up, posts } = makeUploader({ settings, eager: false });
    SessionAccount.bindRestoredIdentity(up.noteSession.bind(up), "tok-A", "id:42");
    assert.strictEqual(up.accountId(), "id:42", "restore binds the persisted account id");
    assert.ok(up.accountHeld(), "restore holds until /auth/me");
    up.forward([sighting(3)], "gamelog");
    assert.ok(up.pendingCount() >= 1);
    up.noteSession("tok-A", "id:42");
    assert.strictEqual(up.accountHeld(), false);
    await up.flush();
    assert.strictEqual(posts.length, 1, "same persisted id delivers the restored queue");
  }

  // I: first sign-in as B after an empty lastAccount (restored-session queue as A).
  {
    const settings = { intelStreamEnabled: true, sessionToken: "", gameLogEnabled: true };
    const { up, posts } = makeUploader({ settings, eager: false });
    assert.strictEqual(up.accountId(), "", "identity is empty at build time");
    settings.sessionToken = "tok-A";
    up.forward([sighting(1), sighting(2)], "gamelog");
    assert.ok(up.pendingCount() >= 1, "queued as A before identity is bound");
    settings.sessionToken = "tok-B";
    up.noteSession("tok-B", "account-B");
    assert.strictEqual(up.pendingCount(), 0, "first sign-in as B drops the restored queue");
    assert.strictEqual(up.idMapSize(), 0);
    await up.flush();
    assert.strictEqual(posts.length, 0, "0 sent as B");
  }

  // Signing in as a different bound account clears the queue and id map.
  {
    const settings = { intelStreamEnabled: true, sessionToken: "tok-a", gameLogEnabled: true };
    const { up } = makeUploader({ settings, eager: false });
    up.noteSession("tok-a", "account-A");
    up.forward([sighting(1), sighting(2)], "gamelog");
    assert.ok(up.pendingCount() >= 1);
    assert.ok(up.idMapSize() >= 1);
    up.noteSession("tok-b", "account-B");
    assert.strictEqual(up.pendingCount(), 0, "account change clears the queue");
    assert.strictEqual(up.idMapSize(), 0, "account change clears idByFp");
    const mainSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
    assert.ok(/intelUploader\.noteSession\(nextToken\)/.test(mainSrc), "pickup holds until /auth/me");
    assert.ok(!/noteSession\(nextToken,\s*nextAccount\)/.test(mainSrc), "pickup must not treat the token as the account");
    assert.ok(/await bindSessionAccount\(\)/.test(mainSrc), "sign-in awaits bindSessionAccount");
    assert.ok(mainSrc.includes("bindRestoredIdentity"), "restore binds the persisted id");
    assert.ok(mainSrc.includes("sessionAccountId"), "account id is persisted next to the token");
    assert.ok(/function restoreSession[\s\S]{0,1200}bindSessionAccount/.test(mainSrc), "restore calls /auth/me bind");
    assert.ok(/result\.unauthorized[\s\S]{0,400}tokensMatch\(token,\s*settings\.sessionToken\)/.test(mainSrc), "late restore 401 is ignored if the token changed");
    assert.ok(!/overlayLogs\.push\([^;]{0,240}sessionAccountId/.test(mainSrc), "never log the account id");
    assert.ok(!/overlayLogs\.push\([^;]{0,240}settings\.sessionToken/.test(mainSrc), "never log the token");
  }

  // First lookup pending: keep the queue if it resolves for the same session.
  {
    const settings = { intelStreamEnabled: true, sessionToken: "tok-A", gameLogEnabled: true };
    const { up, posts } = makeUploader({ settings, eager: false });
    up.noteSession("tok-A");
    up.forward([sighting(4), sighting(5)], "gamelog");
    assert.ok(up.accountHeld());
    assert.ok(up.pendingCount() >= 1);
    up.noteSession("tok-A", "id:42");
    assert.ok(up.pendingCount() >= 1, "first lookup for this session keeps the queue");
    await up.flush();
    assert.strictEqual(posts.length, 1);
  }

  // K: same account, new token — queued and in-flight events are kept (including after 503).
  await withTimeout("same-account re-sign-in keeps the queue", async () => {
    const settings = { intelStreamEnabled: true, sessionToken: "tok-A", gameLogEnabled: true };
    const { up, posts } = makeUploader({ settings, eager: false });
    up.noteSession("tok-A", "account-A");
    up.forward([sighting(7), sighting(8)], "gamelog");
    assert.ok(up.pendingCount() >= 1);
    settings.sessionToken = "tok-A2";
    up.noteSession("tok-A2");
    assert.ok(up.accountHeld(), "id lookup pending holds the queue");
    assert.ok(up.pendingCount() >= 1, "hold does not drop");
    await up.flush();
    assert.strictEqual(posts.length, 0, "nothing is sent while the id is unknown");
    up.noteSession("tok-A2", "account-A");
    assert.strictEqual(up.accountHeld(), false);
    assert.ok(up.pendingCount() >= 1, "same account keeps the queue");
    await up.flush();
    assert.strictEqual(posts.length, 1, "queued events are delivered under the same account");
    assert.strictEqual(up.pendingCount(), 0);
  });

  await withTimeout("same-account in-flight 503 is delivered after re-sign-in", async () => {
    const settings = { intelStreamEnabled: true, sessionToken: "tok-A", gameLogEnabled: true };
    const sent = [];
    const park = parkedPost(settings, sent, { succeedAfterFirst: true });
    const { up } = makeUploader({ settings, eager: false, post: park.post });
    up.noteSession("tok-A", "account-A");
    up.forward([sighting(9)], "gamelog");
    const flushA = up.flush();
    await Promise.resolve();
    settings.sessionToken = "tok-A2";
    up.noteSession("tok-A2");
    assert.ok(up.accountHeld());
    park.resolve({ ok: false, status: 503 });
    await flushA;
    assert.ok(up.pendingCount() >= 1, "503 requeues under the same account");
    up.noteSession("tok-A2", "account-A");
    const flushB = up.flush();
    if (flushB && typeof flushB.then === "function") await flushB;
    assert.strictEqual(sent.length, 2, "in-flight 503 is retried after the same account re-signs in");
    assert.ok(sent.every((row) => row.token === "tok-A" || row.token === "tok-A2"));
    assert.strictEqual(up.pendingCount(), 0);
  });

  // Handle letter case / whitespace is the same account.
  {
    const settings = { intelStreamEnabled: true, sessionToken: "tok-A", gameLogEnabled: true };
    const { up, posts } = makeUploader({ settings, eager: false });
    const a = IntelGate.accountIdFromMe({ user: { rsi_handle: " SynthKite " } });
    const b = IntelGate.accountIdFromMe({ user: { rsi_handle: "synthkite" } });
    up.noteSession("tok-A", a);
    up.forward([sighting(11)], "gamelog");
    assert.ok(up.pendingCount() >= 1);
    settings.sessionToken = "tok-A2";
    up.noteSession("tok-A2", b);
    assert.strictEqual(up.accountId(), "handle:synthkite");
    assert.ok(up.pendingCount() >= 1, "case/whitespace difference does not drop");
    await up.flush();
    assert.strictEqual(posts.length, 1);
  }

  // Lookup failure then a different account: hold, then drop. 0 sent as B.
  await withTimeout("hold then different account drops", async () => {
    const settings = { intelStreamEnabled: true, sessionToken: "tok-A", gameLogEnabled: true };
    const { up, posts } = makeUploader({ settings, eager: false });
    up.noteSession("tok-A", "account-A");
    up.forward([sighting(12)], "gamelog");
    settings.sessionToken = "tok-B";
    up.noteSession("tok-B");
    await up.flush();
    assert.strictEqual(posts.length, 0, "held while the id is unknown");
    assert.ok(up.pendingCount() >= 1);
    up.noteSession("tok-B", "account-B");
    assert.strictEqual(up.pendingCount(), 0, "resolved different account drops");
    await up.flush();
    assert.strictEqual(posts.length, 0, "0 sent as B");
  });

  // J: in-flight batch is not resent under the next account (503 / network / logout).
  await withTimeout("J 503 switch", async () => {
    const r = await runSwitchInflight(IntelGate, "account-B");
    assert.ok(!r.error, r.error && r.error.message);
    assert.deepStrictEqual(r.sent.map((row) => row.token), ["tok-A"], "503 after sign-in as B does not resend as B");
    assert.strictEqual(r.pending, 0);
  });

  await withTimeout("J network switch", async () => {
    const settings = { intelStreamEnabled: true, sessionToken: "tok-A", gameLogEnabled: true };
    const sent = [];
    const park = parkedPost(settings, sent, { succeedAfterFirst: true });
    const { up } = makeUploader({ settings, eager: false, post: park.post });
    up.noteSession("tok-A", "account-A");
    up.forward([sighting(41)], "gamelog");
    const flushNet = up.flush();
    await Promise.resolve();
    settings.sessionToken = "tok-B";
    up.noteSession("tok-B", "account-B");
    park.resolve({ ok: false, status: 0 });
    await flushNet;
    const again = up.flush();
    if (again && typeof again.then === "function") await again;
    assert.deepStrictEqual(sent.map((row) => row.token), ["tok-A"], "network error after sign-in as B does not resend as B");
    assert.strictEqual(up.pendingCount(), 0);
  });

  await withTimeout("J logout then B", async () => {
    const settings = { intelStreamEnabled: true, sessionToken: "tok-A", gameLogEnabled: true };
    const sent = [];
    const park = parkedPost(settings, sent, { succeedAfterFirst: true });
    const { up } = makeUploader({ settings, eager: false, post: park.post });
    up.noteSession("tok-A", "account-A");
    up.forward([sighting(42)], "gamelog");
    const flushOut = up.flush();
    await Promise.resolve();
    settings.sessionToken = "";
    up.dropAll();
    up.noteSession("");
    settings.sessionToken = "tok-B";
    up.noteSession("tok-B", "account-B");
    park.resolve({ ok: false, status: 503 });
    await flushOut;
    const again = up.flush();
    if (again && typeof again.then === "function") await again;
    assert.deepStrictEqual(sent.map((row) => row.token), ["tok-A"], "logout then sign-in does not resend A's batch as B");
    assert.strictEqual(up.pendingCount(), 0);
  });

  // L: mutating the epoch check or the dropAll bump must fail the switch test
  // (and must not hang). Behavioral, not a source grep.
  await withTimeout("mutate epoch check fails switch", async () => {
    const loaded = loadMutatedGate((src) => src.replace("sendEpoch !== authEpoch", "false"));
    try {
      const r = await runSwitchInflight(loaded.mod, "account-B");
      const leaked = r.sent.some((row) => row.token === "tok-B") || r.pending > 0 || Boolean(r.error);
      assert.ok(leaked, "breaking the epoch check must fail the switch test");
    } finally {
      unloadMutatedGate(loaded);
    }
  });

  await withTimeout("mutate dropAll bump fails switch", async () => {
    const loaded = loadMutatedGate((src) => src.replace("authEpoch += 1", "authEpoch += 0"));
    try {
      const r = await runSwitchInflight(loaded.mod, "account-B");
      const leaked = r.sent.some((row) => row.token === "tok-B") || r.pending > 0 || Boolean(r.error);
      assert.ok(leaked, "breaking the dropAll epoch bump must fail the switch test");
    } finally {
      unloadMutatedGate(loaded);
    }
  });

  // S1: a batch waiting for a host slot is not sent with the next account's token.
  await withTimeout("S1 slot wait then B", async () => {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 1,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 1,
    });
    assert.strictEqual(await lim.acquire(), true);
    const settings = {
      intelStreamEnabled: true, sessionToken: "tok-A", apiBase: "https://api.test", gameLogEnabled: true,
    };
    const auths = [];
    const h = realUploadHarness({
      clock,
      settings,
      limiter: lim,
      fetchFn: async (_url, init) => {
        auths.push(init && init.headers && init.headers.Authorization);
        return jsonRes(200, { results: [] });
      },
    });
    const { up } = makeUploader({
      settings,
      clock,
      eager: false,
      post: ({ items, sendEpoch, usedToken }) => h.upload(items, {
        sendEpoch,
        usedToken,
        getEpoch: () => up.epoch(),
        accountHeld: () => up.accountHeld(),
        sameAccountConfirmed: (tok) => up.sameAccountConfirmed(tok),
      }),
    });
    up.noteSession("tok-A", "id:a");
    up.forward([sighting(50)], "gamelog");
    const waiting = up.flush();
    await Promise.resolve();
    settings.sessionToken = "tok-B";
    up.noteSession("tok-B", "id:b");
    lim.release();
    const first = waiting && typeof waiting.then === "function" ? await waiting : waiting;
    const again = up.flush();
    if (again && typeof again.then === "function") await again;
    assert.ok(!auths.some((a) => String(a || "").includes("tok-B")), "0 sent as B");
    assert.strictEqual(auths.length, 0, "waiting slot is not sent after a switch");
    assert.ok(first && (first.skipped === "stale-epoch" || first.skipped === "token-changed" || first.drop || first.hold));
    lim.close();
  });

  // S1K: same account re-sign-in during slot wait keeps the batch (send with current token).
  await withTimeout("S1K same-account slot wait", async () => {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 1,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 1,
    });
    assert.strictEqual(await lim.acquire(), true);
    const settings = {
      intelStreamEnabled: true, sessionToken: "tok-A", apiBase: "https://api.test", gameLogEnabled: true,
    };
    const auths = [];
    const h = realUploadHarness({
      clock,
      settings,
      limiter: lim,
      fetchFn: async (_url, init) => {
        auths.push(init && init.headers && init.headers.Authorization);
        return jsonRes(200, { results: [] });
      },
    });
    const { up } = makeUploader({
      settings,
      clock,
      eager: false,
      post: ({ items, sendEpoch, usedToken }) => h.upload(items, {
        sendEpoch,
        usedToken,
        getEpoch: () => up.epoch(),
        accountHeld: () => up.accountHeld(),
        sameAccountConfirmed: (tok) => up.sameAccountConfirmed(tok),
      }),
    });
    up.noteSession("tok-A", "id:a");
    const epoch = up.epoch();
    up.forward([sighting(51)], "gamelog");
    const waiting = up.flush();
    await Promise.resolve();
    settings.sessionToken = "tok-A2";
    up.noteSession("tok-A2", "id:a");
    assert.strictEqual(up.epoch(), epoch, "same account does not bump the epoch");
    lim.release();
    const first = waiting && typeof waiting.then === "function" ? await waiting : waiting;
    const again = up.flush();
    if (again && typeof again.then === "function") await again;
    assert.ok(auths.some((a) => String(a || "").includes("tok-A2")), "sent with the current token");
    assert.ok(!auths.some((a) => String(a || "").includes("tok-A") && !String(a || "").includes("tok-A2")));
    assert.ok(first && first.ok, "slot-wait batch is kept for the same account");
    assert.strictEqual(up.pendingCount(), 0, "nothing lost");
    lim.close();
  });

  // S1K2: same-account re-sign-in during slot wait holds, then binds the same id — nothing lost.
  await withTimeout("S1K2 same-account slot wait after hold", async () => {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 1,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 1,
    });
    assert.strictEqual(await lim.acquire(), true);
    const settings = {
      intelStreamEnabled: true, sessionToken: "tok-A", apiBase: "https://api.test", gameLogEnabled: true,
    };
    const auths = [];
    const h = realUploadHarness({
      clock,
      settings,
      limiter: lim,
      fetchFn: async (_url, init) => {
        auths.push(init && init.headers && init.headers.Authorization);
        return jsonRes(200, { results: [] });
      },
    });
    const { up } = makeUploader({
      settings,
      clock,
      eager: false,
      post: ({ items, sendEpoch, usedToken }) => h.upload(items, {
        sendEpoch,
        usedToken,
        getEpoch: () => up.epoch(),
        accountHeld: () => up.accountHeld(),
        sameAccountConfirmed: (tok) => up.sameAccountConfirmed(tok),
      }),
    });
    up.noteSession("tok-A", "id:a");
    up.forward([sighting(52)], "gamelog");
    const waiting = up.flush();
    await Promise.resolve();
    settings.sessionToken = "tok-A2";
    up.noteSession("tok-A2");
    assert.ok(up.accountHeld(), "new token without an id holds");
    lim.release();
    const first = waiting && typeof waiting.then === "function" ? await waiting : waiting;
    assert.ok(first && first.hold, "held batch is requeued, not dropped");
    assert.ok(up.pendingCount() >= 1, "queue survives the hold");
    up.noteSession("tok-A2", "id:a");
    const again = up.flush();
    if (again && typeof again.then === "function") await again;
    assert.ok(auths.some((a) => String(a || "").includes("tok-A2")), "sent after the same account binds");
    assert.strictEqual(up.pendingCount(), 0, "nothing lost");
    lim.close();
  });

  // X: token swapped without noteSession — account is not confirmed the same, requeue.
  await withTimeout("X unconfirmed token swap requeues", async () => {
    const clock = makeClock();
    const lim = createHostLimiter({
      maxInflight: 1,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 1,
    });
    assert.strictEqual(await lim.acquire(), true);
    const settings = {
      intelStreamEnabled: true, sessionToken: "tok-A", apiBase: "https://api.test", gameLogEnabled: true,
    };
    const auths = [];
    const h = realUploadHarness({
      clock,
      settings,
      limiter: lim,
      fetchFn: async (_url, init) => {
        auths.push(init && init.headers && init.headers.Authorization);
        return jsonRes(200, { results: [] });
      },
    });
    const { up } = makeUploader({
      settings,
      clock,
      eager: false,
      post: ({ items, sendEpoch, usedToken }) => h.upload(items, {
        sendEpoch,
        usedToken,
        getEpoch: () => up.epoch(),
        accountHeld: () => up.accountHeld(),
        sameAccountConfirmed: (tok) => up.sameAccountConfirmed(tok),
      }),
    });
    up.noteSession("tok-A", "id:a");
    up.forward([sighting(53)], "gamelog");
    const waiting = up.flush();
    await Promise.resolve();
    settings.sessionToken = "tok-sneak";
    lim.release();
    const first = waiting && typeof waiting.then === "function" ? await waiting : waiting;
    assert.ok(first && first.hold && first.skipped === "token-unconfirmed", "unconfirmed token does not send");
    assert.strictEqual(auths.length, 0, "nothing sent under the swapped token");
    assert.ok(up.pendingCount() >= 1, "batch is requeued");
    lim.close();
  });

  // X: every live sessionToken write in main.js calls noteSession/dropAll before await.
  {
    const mainSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
    const re = /settings\.sessionToken\s*=/g;
    let m;
    let writes = 0;
    while ((m = re.exec(mainSrc))) {
      const lineStart = mainSrc.lastIndexOf("\n", m.index) + 1;
      const line = mainSrc.slice(lineStart, mainSrc.indexOf("\n", m.index));
      if (/next\.sessionToken\s*=\s*settings\.sessionToken/.test(line)) continue;
      const slice = mainSrc.slice(m.index, m.index + 900);
      const awaitAt = slice.search(/\bawait\b/);
      const sync = awaitAt < 0 ? slice : slice.slice(0, awaitAt);
      assert.ok(
        /noteSession|dropAll|bindRestoredIdentity/.test(sync),
        `token write must call noteSession/dropAll synchronously: ${line.trim()}`,
      );
      writes += 1;
    }
    assert.ok(writes >= 5, `expected sign-in, restore, logout, 401 clear, and refresh paths, got ${writes}`);

    const { up, posts } = makeUploader({ eager: false });
    up.noteSession("tok-A", "id:a");
    const epoch0 = up.epoch();
    up.forward([sighting(54)], "gamelog");
    // sign-in / restore hold
    up.noteSession("tok-A");
    assert.ok(up.accountHeld());
    // refresh bind
    up.noteSession("tok-A", "id:a");
    assert.strictEqual(up.epoch(), epoch0);
    assert.ok(up.sameAccountConfirmed("tok-A"));
    // logout / 401 clear
    up.dropAll();
    up.noteSession("");
    assert.ok(up.epoch() > epoch0, "logout/401-clear bumps the epoch");
    assert.strictEqual(up.pendingCount(), 0);
    assert.strictEqual(posts.length, 0);
  }

  // Z: AbortSignal timeout and noteSharing wiring in main.js must stay.
  {
    const mainSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
    const fetchAt = mainSrc.indexOf("fetchMe: async");
    assert.ok(fetchAt > 0, "fetchMe is wired");
    const fetchBody = mainSrc.slice(fetchAt, mainSrc.indexOf("limiter: apiHostLimiter", fetchAt));
    assert.ok(/AbortSignal\.timeout/.test(fetchBody), "fetchMe uses AbortSignal.timeout");
    assert.ok(/signal:\s*timeoutFn\s*\?\s*timeoutFn\(/.test(fetchBody), "AbortSignal is passed to fetch");
    const loopAt = mainSrc.indexOf("function applyIntelStreamLoop");
    const loopBody = mainSrc.slice(loopAt, mainSrc.indexOf("function appIconPath", loopAt));
    assert.ok(/accountBinder\.noteSharing\(settings\.intelStreamEnabled === true\)/.test(loopBody), "applyIntelStreamLoop notes sharing");
    const refreshAt = mainSrc.indexOf("async function refreshWksMember");
    const refreshBody = mainSrc.slice(refreshAt, mainSrc.indexOf("function syncRedactProtectedNames", refreshAt));
    assert.ok(/applySessionAccount\(me,\s*token\)/.test(refreshBody), "refresh binds /auth/me");
    assert.ok(/cancelRetry/.test(refreshBody), "successful refreshWksMember bind clears the hint");
  }

  // Removal guards for sourceIndex / sourceLine hash / LRU (behavioral + stamp).
  {
    const gateSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "intel-gate.js"), "utf8");
    const uploaderSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "intel-uploader.js"), "utf8");
    const gameSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "gamelog.js"), "utf8");
    assert.ok(/ev\.sourceIndex\s*=\s*sourceIndex/.test(gameSrc), "sourceIndex stamping");
    assert.ok(/identity\.src\s*=\s*hashSourceLine\(sourceLine\)/.test(gateSrc), "sourceLine hash");
    assert.ok(/while\s*\(\s*idByFp\.size\s*>\s*ID_BY_FP_CAP/.test(uploaderSrc), "LRU loop");
    assert.ok(!/console\.(log|info|warn|error|debug)\([^)]*(lastAccount|sessionToken|sessionAccountId)/.test(uploaderSrc), "never log the token or the id");

    const t = Date.now() - 500;
    const same = { type: "kill", victim: "SynthAlice", killer: "SynthBob", ts: t, logTs: t };
    const lineA = { ...same, sourceLine: "<Kill> SynthAlice by SynthBob #1", sourceIndex: 0 };
    const lineB = { ...same, sourceLine: "<Kill> SynthAlice by SynthBob #2", sourceIndex: 0 };
    assert.notStrictEqual(
      IntelGate.fingerprintIntelEvent(lineA),
      IntelGate.fingerprintIntelEvent(lineB),
      "different sourceLine must not collide if the hash is present",
    );
    const idx0 = { ...same, sourceLine: "<Kill> two on one line", sourceIndex: 0 };
    const idx1 = { ...same, sourceLine: "<Kill> two on one line", sourceIndex: 1 };
    assert.notStrictEqual(
      IntelGate.fingerprintIntelEvent(idx0),
      IntelGate.fingerprintIntelEvent(idx1),
      "sourceIndex must distinguish events from the same line",
    );
    const { up: upIdx, posts: postsIdx } = makeUploader({ eager: true });
    upIdx.forward([idx0, idx1], "gamelog");
    await upIdx.flush();
    assert.strictEqual(IntelGate.eventsFromUploadBody(postsIdx[0] || {}).length, 2, "both sourceIndex events are sent");
  }

  // Parsepack stale/hash live on results[i], not the batch envelope.
  {
    let refreshed = 0;
    const client = { currentHashId: () => "local-hash", refresh: async () => { refreshed += 1; } };
    assert.strictEqual(IntelUpload.maybeRefreshParsepack({
      parsepack_stale: true, parsepack_hashId: "other", results: [{}],
    }, client), false, "top-level fields on a batch envelope are ignored when results is present");
    refreshed = 0;
    assert.strictEqual(IntelUpload.maybeRefreshParsepack({
      results: [{ parsepack_stale: true }],
    }, client), true);
    assert.strictEqual(refreshed, 1);
    refreshed = 0;
    assert.strictEqual(IntelUpload.maybeRefreshParsepack({
      results: [{ parsepack_hashId: "remote-hash" }],
    }, client), true);
    assert.strictEqual(refreshed, 1);
    refreshed = 0;
    assert.strictEqual(IntelUpload.maybeRefreshParsepack({
      results: [{ parsepack_hashId: "local-hash" }],
    }, client), false);
    assert.strictEqual(refreshed, 0);
    refreshed = 0;
    assert.strictEqual(IntelUpload.maybeRefreshParsepack({
      parsepack_stale: true,
    }, client), true, "non-batch ACKs still use top-level fields");
  }

  console.log("test_intel_upload_throttle ok");
  console.log("# done test_intel_upload_throttle.js");
}

function run() {
  return Promise.race([
    main(),
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error("test_intel_upload_throttle timed out")), FILE_MS);
    }),
  ]);
}

run().then(() => {
  process.exit(0);
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
