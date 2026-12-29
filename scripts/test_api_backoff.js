// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { createBackoffGate, createUnknownsBatcher } = require("../src/main/api-backoff");
const { fetchWithRetry } = require("../src/main/http-retry");

// Gate: exponential with jitter, 2 s .. 5 min, Retry-After honoured, success resets.
{
  let t = 1000000;
  const g = createBackoffGate({ now: () => t, random: () => 1 });
  assert.ok(g.canSend());
  assert.strictEqual(g.note(500, ""), 2000);
  assert.ok(!g.canSend(), "closed after a 500");
  t += 1999; assert.ok(!g.canSend());
  t += 1; assert.ok(g.canSend());
  assert.strictEqual(g.note(429, ""), 4000);
  t += 4000;
  assert.strictEqual(g.note(0, ""), 8000, "network error/timeout counts");
  for (let i = 0; i < 20; i += 1) { t += 400000; g.note(503, ""); }
  assert.strictEqual(g.waitMs(), 300000, "capped at 5 min");
  t += 300000;
  assert.strictEqual(g.note(200, ""), 0);
  assert.ok(g.canSend(), "success reopens");
  assert.strictEqual(g.note(429, "30"), 30000, "Retry-After seconds");
  t += 30000;
  g.note(200, "");
  assert.strictEqual(g.note(404, ""), 0, "4xx (not 408/429) does not back off");
  assert.ok(g.canSend());
}

// Jitter stays within 50-100% of the exponential step.
{
  const g = createBackoffGate({ now: () => 0, random: () => 0 });
  assert.strictEqual(g.note(500, ""), 1000);
}

// Unknowns: merged by fingerprint, capped, batched, kept on failure, no tight loop.
(async () => {
  const sent = [];
  let ok = false;
  const b = createUnknownsBatcher({ maxEntries: 3, maxBatch: 2, send: async (items) => { sent.push(items); return ok; } });
  b.add([{ fingerprint: "a", count: 1, samples: ["x"] }, { fingerprint: "a", count: 2, samples: ["y", "x"] }], "h1");
  b.add([{ fingerprint: "b", count: 1 }, { fingerprint: "c", count: 1 }, { fingerprint: "d", count: 1 }], "h1");
  assert.strictEqual(b.size(), 3, "capped");
  assert.strictEqual(b.dropped(), 1);
  assert.strictEqual(await b.flush(), false);
  assert.strictEqual(sent.length, 1, "one request per flush");
  assert.strictEqual(sent[0].length, 2, "batch size cap");
  const a = sent[0].find((r) => r.fingerprint === "a");
  assert.deepStrictEqual([a.count, a.samples], [3, ["x", "y"]]);
  assert.strictEqual(b.size(), 3, "failed rows kept for next tick");
  ok = true;
  assert.strictEqual(await b.flush(), true);
  assert.strictEqual(await b.flush(), true);
  assert.strictEqual(b.size(), 0);
  assert.strictEqual(await b.flush(), false, "empty flush sends nothing");
  assert.strictEqual(sent.length, 3);

  // fetchWithRetry honours Retry-After and caps attempts.
  const realFetch = global.fetch;
  const realSetTimeout = global.setTimeout;
  const waits = [];
  global.setTimeout = (fn, ms) => { waits.push(ms); return realSetTimeout(fn, 0); };
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    return { ok: false, status: 429, headers: { get: (n) => (n.toLowerCase() === "retry-after" ? "7" : "") }, clone() { return { text: async () => "" }; } };
  };
  try {
    const res = await fetchWithRetry("https://x/api", {}, { random: () => 0 });
    assert.strictEqual(res.status, 429);
    assert.strictEqual(calls, 6, "6 attempts max");
    assert.ok(waits.every((w) => w >= 7000), `Retry-After honoured: ${waits}`);
  } finally {
    global.fetch = realFetch;
    global.setTimeout = realSetTimeout;
  }

  // main.js wiring: single instance exits; posts go through their lane; no per-row unknowns posts.
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.ok(/requestSingleInstanceLock\(\)[\s\S]{0,400}app\.exit\(0\)/.test(main), "second instance exits");
  assert.ok(main.includes('app.on("second-instance"') && main.includes("focusOverlayShell()"), "second launch focuses");
  assert.ok(!/for \(const row of rows \|\| \[\]\) \{\s*intelStreamFetch\("\/api\/v1\/overlay\/parsepack\/unknowns"/.test(main), "no per-row unknowns posts");
  assert.ok(main.includes("unknowns: item.unknowns"), "unknowns batched (via debug spool)");
  const isf = main.slice(main.indexOf("async function intelStreamFetch"), main.indexOf("const UNKNOWNS_FLUSH_MS"));
  assert.ok(isf.includes("sentryLanes.canSend(lane)") && !isf.includes("fetchWithRetry"), "intel stream: gated, single attempt");
  const spo = main.slice(main.indexOf("async function sentryPostOnce"), main.indexOf("async function intelStreamFetch"));
  assert.ok(spo.includes("sentryLanes.canSend(lane)") && spo.includes("sentryLanes.note(lane,"), "posts gated");
  const oar = main.slice(main.indexOf("async function overlayApiRequestDirect"), main.indexOf("async function overlayApiRequestDirect") + 2500);
  assert.ok(oar.includes("sentryLanes.canSend(lane)"), "lookups gated on their own lane");
  assert.ok(main.includes("intelPollBusy"), "polls never overlap");
  console.log("api-backoff tests ok");
  console.log("# done test_api_backoff.js");
})().catch((err) => { console.error(err); process.exit(1); });
