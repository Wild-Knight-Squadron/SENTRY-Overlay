// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const {
  createOutboundQueue,
  parseRetryAfter,
  computeBackoffMs,
  isRetryableStatus,
} = require("../src/main/outbound-queue");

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

async function main() {
  assert.strictEqual(parseRetryAfter("2"), 2000);
  assert.strictEqual(parseRetryAfter("1.5"), 1500);
  assert.strictEqual(parseRetryAfter(""), null);
  assert.strictEqual(parseRetryAfter("nope"), null);
  const at = Date.parse("Wed, 08 Oct 2026 00:00:10 GMT");
  assert.strictEqual(parseRetryAfter("Wed, 08 Oct 2026 00:00:10 GMT", at - 4000), 4000);
  assert.ok(isRetryableStatus(429));
  assert.ok(isRetryableStatus(503));
  assert.ok(isRetryableStatus(0));
  assert.ok(!isRetryableStatus(400));
  assert.ok(!isRetryableStatus(401));
  assert.ok(!isRetryableStatus(422));

  const low = computeBackoffMs({ attempt: 3, baseMs: 1000, maxMs: 60000, random: () => 0 });
  const high = computeBackoffMs({ attempt: 3, baseMs: 1000, maxMs: 60000, random: () => 1 });
  assert.strictEqual(low, 2000);
  assert.strictEqual(high, 4000);
  assert.strictEqual(computeBackoffMs({
    attempt: 1, baseMs: 1000, maxMs: 60000, retryAfterMs: 15000, random: () => 0,
  }), 15000);
  assert.strictEqual(computeBackoffMs({
    attempt: 8, baseMs: 1000, maxMs: 5000, random: () => 1,
  }), 5000);

  {
    const clock = makeClock();
    const dropped = [];
    const q = createOutboundQueue({
      maxItems: 3,
      maxBatchItems: 10,
      flushMs: 10_000,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0.5,
      onDrop: (item) => dropped.push(item),
      send: async () => ({ ok: true, status: 200 }),
    });
    q.enqueue("a");
    q.enqueue("b");
    q.enqueue("c");
    q.enqueue("d");
    q.enqueue("e");
    assert.deepStrictEqual(dropped, ["a", "b"]);
    assert.strictEqual(q.stats().dropped, 2);
    assert.strictEqual(q.stats().queued, 3);
    q.close();
  }

  {
    const sent = [];
    const q = createOutboundQueue({
      maxItems: 20,
      maxBatchItems: 3,
      maxBatchBytes: 1000,
      flushMs: 50_000,
      send: async (batch) => {
        sent.push(batch.slice());
        return { ok: true, status: 200 };
      },
    });
    q.enqueue("one");
    q.enqueue("two");
    q.enqueue("three");
    q.enqueue("four");
    const st = await q.flush();
    assert.deepStrictEqual(sent, [["one", "two", "three"]]);
    assert.strictEqual(st.sent, 3);
    assert.strictEqual(st.queued, 1);
    q.close();
  }

  {
    const sent = [];
    const q = createOutboundQueue({
      maxItems: 10,
      maxBatchItems: 10,
      maxBatchBytes: 8,
      flushMs: 50_000,
      sizeOf: (item) => String(item).length,
      send: async (batch) => {
        sent.push(batch.slice());
        return { ok: true, status: 200 };
      },
    });
    q.enqueue("aaaa");
    q.enqueue("bbbb");
    q.enqueue("cccc");
    await q.flush();
    assert.deepStrictEqual(sent, [["aaaa", "bbbb"]]);
    assert.strictEqual(q.stats().queued, 1);
    q.close();
  }

  {
    const clock = makeClock();
    let calls = 0;
    const q = createOutboundQueue({
      maxItems: 10,
      maxBatchItems: 10,
      flushMs: 1000,
      maxRetries: 2,
      baseMs: 1000,
      maxMs: 60000,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      send: async (batch) => {
        calls += 1;
        q.last = batch.slice();
        return { ok: false, status: 429, retryAfter: "7" };
      },
    });
    q.enqueue("line-1");
    const st = await q.flush();
    assert.strictEqual(calls, 1);
    assert.strictEqual(st.queued, 1);
    assert.strictEqual(st.rateLimited, 1);
    assert.strictEqual(st.retries, 1);
    assert.ok(st.cooldownUntil >= clock.now() + 7000, "Retry-After 7s beats jittered 1s");
    await clock.advance(6999);
    assert.strictEqual(calls, 1, "must not retry before Retry-After");
    await clock.advance(1);
    assert.strictEqual(calls, 2);
    await clock.advance(7000);
    assert.strictEqual(calls, 3);
    await clock.advance(7000);
    assert.strictEqual(calls, 3, "retries are capped; no unbounded loop");
    assert.strictEqual(q.stats().queued, 0);
    assert.strictEqual(q.stats().dropped, 1);
    q.close();
  }

  {
    const clock = makeClock();
    let calls = 0;
    const q = createOutboundQueue({
      maxItems: 10,
      maxBatchItems: 10,
      flushMs: 0,
      maxRetries: 1,
      baseMs: 10,
      maxMs: 10,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      send: async () => {
        calls += 1;
        return { ok: false, status: 503 };
      },
    });
    q.enqueue("x");
    await q.flush();
    assert.strictEqual(calls, 1);
    await clock.advance(10);
    assert.strictEqual(calls, 2);
    await clock.advance(10);
    assert.strictEqual(calls, 2, "exhausted retries are dropped");
    assert.strictEqual(q.stats().dropped, 1);
    q.close();
  }

  {
    let calls = 0;
    const q = createOutboundQueue({
      maxItems: 10,
      maxBatchItems: 10,
      flushMs: 1000,
      maxRetries: 4,
      send: async () => {
        calls += 1;
        return { ok: false, status: 422 };
      },
    });
    q.enqueue("bad");
    await q.flush();
    assert.strictEqual(calls, 1);
    assert.strictEqual(q.stats().queued, 0);
    assert.strictEqual(q.stats().dropped, 1);
    q.close();
  }

  {
    let calls = 0;
    const q = createOutboundQueue({
      maxItems: 10,
      maxBatchItems: 10,
      flushMs: 1000,
      send: async (batch) => {
        calls += 1;
        q.held = batch.slice();
        return { ok: false, hold: true, status: 401 };
      },
    });
    q.enqueue("SynthKeep");
    await q.flush();
    assert.strictEqual(calls, 1);
    assert.deepStrictEqual(q.held, ["SynthKeep"]);
    assert.strictEqual(q.stats().queued, 1);
    assert.strictEqual(q.stats().dropped, 0);
    assert.strictEqual(q.stats().retries, 0);
    q.close();
  }

  console.log("outbound queue batches, backs off, honors Retry-After, drops oldest ok");
  console.log("# done test_outbound_queue.js");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
