// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.124: two lookup lanes.
 *
 * Live lookups (what is on screen now) go straight out as before. Lookups for
 * history (contacts last seen more than 20 minutes ago, e.g. from Game.log read
 * in the background) go through this lane:
 * - a small budget of its own (default 12 per minute, far below any SENTRY limit),
 * - never while a live lookup is in flight or the live lane is backing off,
 * - deduplicated against queued and in-flight requests for the same URL,
 * - paused on 429 / 503 for Retry-After (or 30 s doubling to 5 min).
 * Electron-free so node can unit-test it (scripts/test_0124_history_lane.js).
 */

const DEFAULT_PER_MIN = 12;
const DEFAULT_MAX_QUEUE = 300;
const BACKOFF_BASE_MS = 30 * 1000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;

function retryAfterMs(value, nowMs) {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (Number.isFinite(n) && n >= 0) return Math.min(BACKOFF_MAX_MS, n * 1000);
  const t = Date.parse(String(value));
  if (Number.isFinite(t)) return Math.max(0, Math.min(BACKOFF_MAX_MS, t - nowMs));
  return null;
}

function createHistoryLane(opts) {
  const o = opts || {};
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const perMin = Number(o.perMinute) > 0 ? Number(o.perMinute) : DEFAULT_PER_MIN;
  const maxQueue = Number(o.maxQueue) > 0 ? Number(o.maxQueue) : DEFAULT_MAX_QUEUE;
  const liveBusy = typeof o.liveBusy === "function" ? o.liveBusy : () => false;
  const setTimer = o.setTimeout || setTimeout;
  const clearTimer = o.clearTimeout || clearTimeout;
  const minGapMs = Math.ceil(60000 / perMin);
  const queue = new Map(); // key -> { run, resolve, reject, promise, at }
  const inflight = new Map(); // key -> promise
  let lastSentAt = -Infinity;
  let pausedUntil = 0;
  let failures = 0;
  let timer = null;
  const stats = { queued: 0, sent: 0, deduped: 0, dropped: 0, backoffs: 0 };

  function note(status, retryAfter) {
    const code = Number(status) || 0;
    if (code === 429 || code === 503) {
      failures += 1;
      stats.backoffs += 1;
      const ra = retryAfterMs(retryAfter, now());
      const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * (2 ** (failures - 1)));
      pausedUntil = Math.max(pausedUntil, now() + (ra != null ? Math.max(ra, 1000) : exp));
    } else if (code >= 200 && code < 500) {
      failures = 0;
    }
  }

  function waitMs() {
    const t = now();
    return Math.max(0, pausedUntil - t, lastSentAt + minGapMs - t);
  }

  function schedule(delay) {
    if (timer || !queue.size) return;
    timer = setTimer(() => { timer = null; pump(); }, Math.max(25, delay));
  }

  function pump() {
    if (!queue.size) return;
    const w = waitMs();
    if (w > 0) { schedule(w); return; }
    if (liveBusy()) { schedule(250); return; }
    const [key, job] = queue.entries().next().value;
    queue.delete(key);
    lastSentAt = now();
    stats.sent += 1;
    const p = Promise.resolve().then(job.run);
    inflight.set(key, p);
    p.then((res) => {
      note(res && res.status, res && res.headers && (res.headers["retry-after"] || res.headers["Retry-After"]));
      job.resolve(res);
    }, (err) => {
      job.reject(err);
    }).finally(() => {
      inflight.delete(key);
      schedule(waitMs());
    });
  }

 /**
 * Queue one history request. `key` dedupes (normally the URL); `run` makes the
 * request and resolves with { status, headers }. `liveInflight` lets the caller
 * hand back a live request already running for the same key.
 */
  function request(key, run, liveInflight) {
    const k = String(key || "");
    if (liveInflight) { stats.deduped += 1; return liveInflight; }
    if (inflight.has(k)) { stats.deduped += 1; return inflight.get(k); }
    if (queue.has(k)) { stats.deduped += 1; return queue.get(k).promise; }
    if (queue.size >= maxQueue) {
      stats.dropped += 1;
      return Promise.resolve({ ok: false, status: 429, error: "history lane full", backoff: true, data: {}, bodyText: "", headers: { "retry-after": "60" } });
    }
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    queue.set(k, { run, resolve, reject, promise, at: now() });
    stats.queued += 1;
    schedule(waitMs());
    return promise;
  }

  function clear() {
    for (const job of queue.values()) job.resolve({ ok: false, status: 499, error: "cleared", aborted: true, data: {}, bodyText: "", headers: {} });
    queue.clear();
    if (timer) { clearTimer(timer); timer = null; }
  }

  return {
    request,
    note,
    clear,
    waitMs,
    pending: () => queue.size,
    inflight: () => inflight.size,
    stats: () => ({ ...stats, pending: queue.size, inflight: inflight.size, pausedMs: Math.max(0, pausedUntil - now()) }),
  };
}

module.exports = { createHistoryLane, retryAfterMs, DEFAULT_PER_MIN };
