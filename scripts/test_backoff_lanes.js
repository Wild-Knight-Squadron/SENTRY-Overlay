// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.110: per-lane backoff. Reproduces maintainer 22:20Z burst where
// parallel 500/503s on uploads/org reads froze every lookup for minutes.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { createBackoffLanes, laneForPath } = require("../src/main/api-backoff");

// Classification.
assert.strictEqual(laneForPath("/api/v1/citizens/SynthCbrews", "GET"), "lookup");
assert.strictEqual(laneForPath("/api/v1/orgs/WILDKNIGHT", "GET"), "lookup");
assert.strictEqual(laneForPath("/api/v1/search?q=x", "GET"), "lookup");
assert.strictEqual(laneForPath("/api/v1/overlay/intel-stream/events", "POST"), "upload");
assert.strictEqual(laneForPath("/api/v1/overlay/intel-stream/events/batch", "POST"), "upload");
assert.strictEqual(laneForPath("/api/v1/overlay/parsepack/hits", "POST"), "upload");
assert.strictEqual(laneForPath("/api/v1/overlay/intel-stream/heartbeat", "POST"), "heartbeat");
assert.strictEqual(laneForPath("/api/v1/intel/target/citizen/x/notes", "POST"), "post");
for (const p of ["/api/v1/overlay/parsepack/unknowns", "/api/v1/overlay/verbose-tail", "/api/v1/overlay/telemetry"]) {
  assert.strictEqual(laneForPath(p, "POST"), "debug", p);
}
// 0.1.140 (READER-1, ticket 1422): the OCR tuning sample upload is gone; its
// route no longer rides the debug lane (it falls through to the post lane).
assert.strictEqual(laneForPath("/api/v1/overlay/ocr-tuning/samples", "POST"), "post");

let t = 1000000;
const logs = [];
const L = createBackoffLanes({ now: () => t, random: () => 1, log: (lvl, m) => logs.push(m) });

// Upload/post/debug failures never pause lookups.
L.note("upload", 503, "5");
L.note("post", 429, "");
L.note("debug", 429, "60");
assert.ok(L.canSend("lookup"), "lookups unaffected by upload/post/debug failures");
assert.ok(!L.canSend("upload"));
assert.strictEqual(L.waitMs("upload"), 5000, "Retry-After honoured per lane");

// A burst of 30 parallel failures counts once (no stacking to 5 min).
for (let i = 0; i < 30; i += 1) L.note("upload", 500, "");
assert.ok(L.waitMs("upload") <= 5000, `burst does not stack (${L.waitMs("upload")})`);

// One log line on entry per lane, one on clear.
assert.strictEqual(logs.filter((m) => /^backoff: lane=upload status=503 wait=5s$/.test(m)).length, 1, logs.join("\n"));
t += 5000;
assert.ok(L.canSend("upload"));
L.note("upload", 200, "");
assert.strictEqual(logs.filter((m) => m === "backoff cleared: lane=upload").length, 1, logs.join("\n"));
assert.strictEqual(L.state().upload.failures, 0, "success resets the lane");

// Exponential per lane after the window passes.
L.note("lookup", 500, ""); assert.strictEqual(L.waitMs("lookup"), 2000);
t += 2000; L.note("lookup", 500, ""); assert.strictEqual(L.waitMs("lookup"), 4000);
t += 4000; L.note("lookup", 200, ""); assert.ok(L.canSend("lookup"));

// Debug lane is lowest priority: paused whenever any other lane backs off.
t += 120000; L.note("debug", 200, "");
assert.ok(L.canSend("debug"));
L.note("heartbeat", 503, "5");
assert.ok(!L.canSend("debug"), "debug pauses while heartbeat backs off");
assert.ok(L.canSend("lookup"), "lookup still open");
t += 5000;
assert.ok(L.canSend("debug"), "debug resumes once others clear");
// ...and debug failures never affect anything else.
L.note("debug", 503, "300");
for (const n of ["lookup", "upload", "post", "heartbeat"]) assert.ok(L.canSend(n), `${n} open despite debug backoff`);

// Renderer: busy-skipped lookups are queued and retried, never silently dropped;
// synthetic backoff replies are not retried in a loop.
const app = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
const pipe = fs.readFileSync(path.join(__dirname, "../src/renderer/hud-lookup-pipeline.js"), "utf8");
// SPLIT-07G (): the deferred-lookup helpers and the busy-skip queueing
// live in the pipeline file now, not app.js.
assert.ok(/function deferLookup\(/.test(pipe) && /function mergeDeferredLookups\(/.test(pipe));
assert.ok(/sentry = "backoff";\s*\n\s*if \(deferLookup\(tag\)\)/.test(pipe), "busy skip queues the name");
assert.ok(/lookups waiting for SENTRY backoff/.test(pipe), "skips are logged");
const api = fs.readFileSync(path.join(__dirname, "../src/renderer/api.js"), "utf8");
assert.ok(/if \(res\.backoff\) return res;/.test(api));
const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
assert.ok(!/sentryGate/.test(main), "no shared gate left");
assert.ok(/requestSingleInstanceLock/.test(main) && /createUnknownsBatcher/.test(main), "single-instance + batching kept");

// Deferred queue behaviour (functions extracted from the pipeline file).
{
  const src = pipe.slice(pipe.indexOf("const DEFERRED_LOOKUP_MAX ="), pipe.indexOf("async function applyHudPass("));
  const logs2 = [];
  let busy = true;
  const state = {};
  const fn = new Function("state", "SentryApi", "readerLog", `${src}; return { deferLookup, mergeDeferredLookups };`);
  const D = fn(state, { isBusy: () => busy }, (l, m) => logs2.push(m));
  assert.ok(D.deferLookup({ handle: "SynthCbrews" }));
  assert.ok(!D.deferLookup({ handle: "synthcbrews" }), "dedup");
  D.deferLookup({ handle: "SynthHarbinger" });
  assert.strictEqual(D.mergeDeferredLookups([]).length, 0, "nothing retried while busy");
  busy = false;
  const out = D.mergeDeferredLookups([{ handle: "SynthDeeTow" }]);
  assert.deepStrictEqual(out.map((x) => x.handle), ["SynthDeeTow", "synthcbrews", "SynthHarbinger"]);
  assert.ok(out[1].deferred);
}

console.log("backoff lanes ok");

// Durable debug spool: persisted, merged, compacted (never dropped), sent only when idle+healthy.
(async () => {
  const os = require("os");
  const { createDebugSpool } = require("../src/main/api-backoff");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spool-"));
  const file = path.join(dir, "q.json");
  let t = 0;
  const L2 = createBackoffLanes({ now: () => t, random: () => 1 });
  const sent = [];
  let okSend = true;
  const mk = () => createDebugSpool({ file, lanes: L2, maxBytes: 4000, batch: 5, send: async (it) => { sent.push(it); return okSend; } });
  let q = mk();
  q.add("/api/v1/overlay/parsepack/unknowns", { fingerprint: "f1", count: 1, samples: ["a"], parsepack_hashId: "h" });
  q.add("/api/v1/overlay/parsepack/unknowns", { fingerprint: "f1", count: 2, samples: ["b"], parsepack_hashId: "h" });
  q.add("/api/v1/overlay/verbose-tail", { lines: ["x"] });
  q.add("/api/v1/overlay/verbose-tail", { lines: ["x"] });
  assert.strictEqual(q.size(), 2, "duplicates merged");
  // Survives restart.
  await q.waitForSave();
  q = mk();
  assert.strictEqual(q.size(), 2, "persisted to disk");
  // Not sent while a core lane is busy or backing off.
  L2.begin("lookup");
  assert.strictEqual(await q.drain(), 0, "waits while lookup in flight");
  L2.end("lookup");
  L2.note("upload", 503, "5");
  assert.strictEqual(await q.drain(), 0, "waits while upload backs off");
  t += 5000; L2.note("upload", 200, "");
  // Failure keeps items.
  okSend = false;
  assert.strictEqual(await q.drain(), 0);
  assert.strictEqual(q.size(), 2, "kept on failure");
  okSend = true;
  sent.length = 0;
  assert.strictEqual(await q.drain(), 2, "sent when idle and healthy");
  assert.strictEqual(sent[0].unknowns.length, 1, "unknowns batched");
  assert.strictEqual(sent[0].unknowns[0].count, 3, "counts merged");
  assert.strictEqual(q.size(), 0);
  // Over the cap: compacts instead of discarding.
  for (let i = 0; i < 200; i += 1) q.add("/api/v1/overlay/verbose-tail", { lines: [`same line`, `n${i % 3}`], i });
  assert.ok(q.compactions() > 0, "compacted");
  const all = q.items();
  const lines = all.flatMap((it) => (it.body && it.body.lines) || []);
  assert.ok(lines.some((l) => /^same line \(x\d+\)$/.test(l)), "repeated lines collapsed with counts");
  assert.ok(lines.includes("n0 (x67)") || lines.some((l) => l.startsWith("n0")), "distinct lines kept");
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("debug spool ok");
  console.log("# done test_backoff_lanes.js");
})().catch((e) => { console.error(e); process.exit(1); });

// RateLimit-* budget: reserve projected core need; debug only spends the surplus.
{
  let t = 0;
  const B = createBackoffLanes({ now: () => t, random: () => 1 });
  assert.strictEqual(B.surplus(), Infinity, "no headers: budget inactive");
  assert.ok(B.idleAndHealthy());
  // 60 core lookups in the last minute (1/s), 30 s left in the window.
  for (let i = 0; i < 60; i += 1) { t += 1000; B.begin("lookup"); B.end("lookup"); }
  const h = { "ratelimit-limit": "120", "ratelimit-remaining": "40", "ratelimit-reset": "30" };
  assert.ok(B.noteBudget(h));
  assert.strictEqual(B.surplus(), 1, "40 left - (ceil(1/s*30s*1.25)+1 = 39) reserved");
  B.noteBudget({ "ratelimit-limit": "120", "ratelimit-remaining": "20", "ratelimit-reset": "30" });
  assert.strictEqual(B.surplus(), 0);
  assert.ok(!B.idleAndHealthy(), "no surplus: debug waits");
  assert.ok(B.canSend("lookup"), "core never blocked by the budget");
  t += 31000;
  assert.ok(B.idleAndHealthy(), "window reset");
  console.log("budget ok");
}
