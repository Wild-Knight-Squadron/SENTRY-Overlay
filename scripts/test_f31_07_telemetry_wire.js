// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// F31-07: spooled telemetry is sent in the shape the API validator accepts
// (top-level events/app_version/os; items ts/kind/level/fields; <= 50 items),
// a 422 is logged with its detail and not retried, and a 429 keeps only the
// unsent events for the next drain.
const assert = require("assert");
const os = require("os");
const path = require("path");
const fs = require("fs");
const { toWireBatches, createTelemetrySpoolSender } = require("../src/main/overlay-telemetry");
const { createDebugSpool, createBackoffLanes } = require("../src/main/api-backoff");

const TOP = new Set(["events", "app_version", "os"]);
const ITEM = new Set(["ts", "kind", "level", "fields"]);
// Mirror of the API validator's structural rules (sentry_api/routes/telemetry_relay.py).
function apiStatus(payload) {
  if (!payload || typeof payload !== "object") return 422;
  if (Object.keys(payload).some((k) => !TOP.has(k))) return 422;
  if (!Array.isArray(payload.events) || !payload.events.length || payload.events.length > 50) return 422;
  for (const it of payload.events) if (Object.keys(it).some((k) => !ITEM.has(k))) return 422;
  if (Buffer.byteLength(JSON.stringify(payload)) > 32 * 1024) return 413;
  return 200;
}

// A 0.1.136 spool item after compaction: merged batches, per-event count.
function mergedBody(n) {
  const events = [];
  for (let i = 0; i < n; i += 1) {
    events.push({ ts: 1790000000000 + i, kind: i % 2 ? "perf.resource" : "app.usage", level: "info",
      fields: { component: `c${i % 7}`, count: i, mem_mb: 100 + i }, count: 3 });
  }
  return { app_version: "0.1.136", os: "linux", events };
}

(async () => {
  // 1) The 0.1.136 merged shape is what failed: the API rejects it.
  assert.strictEqual(apiStatus(mergedBody(120)), 422, "0.1.136 merged body is a 422");

  // 2) Wire batches are all accepted, and no event is lost.
  const batches = toWireBatches(mergedBody(120));
  assert.ok(batches.length >= 3, `split into ${batches.length} batches`);
  for (const b of batches) assert.strictEqual(apiStatus(b), 200, "each wire batch is accepted");
  assert.strictEqual(batches.reduce((n, b) => n + b.events.length, 0), 120, "no events lost");
  assert.strictEqual(batches[0].app_version, "0.1.136");
  assert.strictEqual(batches[0].os, "linux");

  // 3) A 422 is logged with its detail and the item is done (not retried).
  const logs = [];
  let posts = 0;
  const reject = createTelemetrySpoolSender({
    post: async () => { posts += 1; return { ok: false, status: 422, body: { detail: "bad item (allowed: ts, kind, level, fields; no free text)" } }; },
    log: (level, msg) => logs.push({ level, msg }),
  });
  assert.strictEqual(await reject(mergedBody(10)), true, "422 marks the item done");
  assert.strictEqual(posts, 1);
  assert.ok(/422 from the API \(bad item/.test(logs[0].msg), "422 detail logged");

  // 4) A 429 mid-way keeps only the unsent events.
  let calls = 0;
  const body = mergedBody(100);
  const flaky = createTelemetrySpoolSender({
    post: async (p) => { calls += 1; return calls === 1 ? { ok: true, status: 200 } : { ok: false, status: 429 }; },
  });
  assert.strictEqual(await flaky(body), false, "429 keeps the item");
  assert.strictEqual(body.events.length, 100 - toWireBatches(mergedBody(100))[0].events.length, "sent batch removed");
  calls = 0;
  const ok = createTelemetrySpoolSender({ post: async (p) => { calls += 1; assert.strictEqual(apiStatus(p), 200); return { ok: true, status: 200 }; } });
  assert.strictEqual(await ok(body), true, "next drain sends the rest");

  // 5) Through the real debug spool: a 422 item no longer blocks the queue.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "f31-07-"));
  const lanes = createBackoffLanes({ now: () => 0, random: () => 1 });
  const sent = [];
  const telemetrySend = createTelemetrySpoolSender({
    post: async (p) => {
      const st = p.events.some((e) => e.kind === "reader.bad") ? 422 : apiStatus(p);
      if (st === 200) sent.push(p);
      return { ok: st === 200, status: st, body: { detail: "bad kind" } };
    },
  });
  const spool = createDebugSpool({ file: path.join(dir, "q.json"), maxBytes: 2 * 1024 * 1024, batch: 5, lanes,
    send: async (item) => (item.path === "/api/v1/overlay/telemetry" ? telemetrySend(item.body) : true) });
  spool.add("/api/v1/overlay/telemetry", { events: [{ ts: 1, kind: "reader.bad", level: "info", fields: {} }] });
  spool.add("/api/v1/overlay/telemetry", mergedBody(60));
  await spool.drain();
  assert.strictEqual(spool.size(), 0, "both telemetry items cleared (one sent, one 422-dropped)");
  assert.strictEqual(sent.reduce((n, p) => n + p.events.length, 0), 60, "good events delivered");
  fs.rmSync(dir, { recursive: true, force: true });

  console.log("F31-07 telemetry wire tests ok");
  console.log("# done test_f31_07_telemetry_wire.js");
})().catch((err) => { console.error(err); process.exit(1); });
