// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Shared per-host API limiter (0.1.133).
 *
 * One Overlay used to open dozens of intel-stream and comment POSTs at once
 * and retry 5xx in a few hundred milliseconds. This gate:
 * - allows at most N in-flight requests to the same host (default 4)
 * - on 5xx / 429 / network error waits with full-jitter exponential backoff
 * (base 1 s, cap 60 s), honouring Retry-After and RateLimit-* headers
 * - after several failures in a row, pauses for the full cap (circuit)
 * - never retries in a tight loop (delay is at least 1 s, and waiters
 * sleep until the gate reopens)
 */

const { parseRetryAfter, headerGet } = require("./outbound-queue");

const DEFAULT_MAX_INFLIGHT = 4;
const DEFAULT_BASE_MS = 1000;
const DEFAULT_MAX_MS = 60 * 1000;
const DEFAULT_CIRCUIT_AFTER = 5;
const DEFAULT_MAX_WAITERS = 64;
const RETRY_AFTER_CAP_MS = 5 * 60 * 1000; // honour Retry-After up to 300 s

function clampMaxInflight(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 1) return DEFAULT_MAX_INFLIGHT;
  return Math.max(1, Math.min(DEFAULT_MAX_INFLIGHT, Math.floor(v)));
}

/**
 * Full jitter in [1 s, min(60 s, base * 2^(attempt-1))].
 * Retry-After may raise the wait up to 300 s; the jitter itself never does.
 */
function computeFullJitterMs(opts) {
  const attempt = Math.max(1, Number(opts && opts.attempt) || 1);
  const baseMs = Number(opts && opts.baseMs) > 0 ? Number(opts.baseMs) : DEFAULT_BASE_MS;
  const maxMs = Number(opts && opts.maxMs) > 0 ? Number(opts.maxMs) : DEFAULT_MAX_MS;
  const rand = typeof (opts && opts.random) === "function" ? opts.random : Math.random;
  const exp = Math.min(maxMs, baseMs * (2 ** (attempt - 1)));
  const r = Math.max(0, Math.min(1, Number(rand()) || 0));
  let delay = Math.round(exp * r);
  if (delay < baseMs) delay = baseMs;
  delay = Math.min(maxMs, delay);
  const retryAfterMs = Number(opts && opts.retryAfterMs);
  if (Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
    delay = Math.max(delay, retryAfterMs);
    return Math.min(RETRY_AFTER_CAP_MS, delay);
  }
  return delay;
}

function headerBag(value) {
  if (!value) return null;
  if (typeof value.get === "function") return value;
  if (value.headers) return value.headers;
  return value;
}

function readRetryAfter(statusOrHeaders, retryAfterOrHeaders) {
  if (retryAfterOrHeaders == null) return "";
  if (typeof retryAfterOrHeaders === "string" || typeof retryAfterOrHeaders === "number") {
    return String(retryAfterOrHeaders);
  }
  if (retryAfterOrHeaders.retryAfter != null) return String(retryAfterOrHeaders.retryAfter);
  const headers = headerBag(retryAfterOrHeaders);
  if (!headers) return "";
  return headerGet({ headers }, "retry-after");
}

/** When RateLimit-Remaining is 0, wait until RateLimit-Reset (seconds or HTTP-date). */
function parseRateLimitWait(headers, nowMs) {
  const bag = headerBag(headers);
  if (!bag) return 0;
  const remRaw = headerGet({ headers: bag }, "ratelimit-remaining");
  if (remRaw === "") return 0;
  const rem = Number(remRaw);
  if (!Number.isFinite(rem) || rem > 0) return 0;
  const rst = headerGet({ headers: bag }, "ratelimit-reset");
  if (!rst) return 0;
  if (/^\d+(\.\d+)?$/.test(String(rst).trim())) {
    const sec = Number(rst);
    if (!Number.isFinite(sec) || sec < 0) return 0;
    return Math.round(sec * 1000);
  }
  return parseRetryAfter(rst, nowMs) || 0;
}

function isRetryableStatus(status) {
  const code = Number(status) || 0;
  return code === 0 || code === 408 || code === 429 || (code >= 500 && code <= 599);
}

/** Non-retryable client errors that should slow new batches, not resend the old one. */
function isClientErrorStatus(status) {
  const code = Number(status) || 0;
  return code === 400 || code === 404 || code === 413 || code === 422;
}

function createHostLimiter(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const random = typeof o.random === "function" ? o.random : Math.random;
  const setTimeoutFn = typeof o.setTimeout === "function" ? o.setTimeout : setTimeout;
  const clearTimeoutFn = typeof o.clearTimeout === "function" ? o.clearTimeout : clearTimeout;
  const getMaxInflight = typeof o.maxInflight === "function"
    ? () => clampMaxInflight(o.maxInflight())
    : () => clampMaxInflight(o.maxInflight);
  const baseMs = Number(o.baseMs) > 0 ? Number(o.baseMs) : DEFAULT_BASE_MS;
  const maxMs = Number(o.maxMs) > 0 ? Number(o.maxMs) : DEFAULT_MAX_MS;
  const circuitAfter = Number(o.circuitAfter) > 0 ? Number(o.circuitAfter) : DEFAULT_CIRCUIT_AFTER;
  const maxWaiters = Number(o.maxWaiters) > 0 ? Number(o.maxWaiters) : DEFAULT_MAX_WAITERS;

  let inflight = 0;
  let failures = 0;
  let blockedUntil = 0;
  let wakeTimer = null;
  const waiters = [];
  let closed = false;

  function waitMs() {
    return Math.max(0, blockedUntil - now());
  }

  function canAcquireNow() {
    return !closed && inflight < getMaxInflight() && waitMs() === 0;
  }

  function clearWake() {
    if (!wakeTimer) return;
    try { clearTimeoutFn(wakeTimer); } catch { /* ignore */ }
    wakeTimer = null;
  }

  function scheduleWake() {
    const w = waitMs();
    if (w <= 0 || wakeTimer || !waiters.length) return;
    wakeTimer = setTimeoutFn(() => {
      wakeTimer = null;
      pump();
    }, w);
  }

  function pump() {
    while (waiters.length && canAcquireNow()) {
      inflight += 1;
      const resolve = waiters.shift();
      try { resolve(true); } catch { /* ignore */ }
    }
    if (waiters.length && waitMs() > 0) scheduleWake();
  }

  function acquire() {
    if (closed) return Promise.resolve(false);
    if (canAcquireNow()) {
      inflight += 1;
      return Promise.resolve(true);
    }
    if (waiters.length >= maxWaiters) return Promise.resolve(false);
    return new Promise((resolve) => {
      waiters.push(resolve);
      if (waitMs() > 0) scheduleWake();
    });
  }

  function release() {
    inflight = Math.max(0, inflight - 1);
    pump();
  }

  async function run(fn) {
    const ok = await acquire();
    if (!ok) return { skipped: true };
    try {
      return await fn();
    } finally {
      release();
    }
  }

  function extendBlock(ms) {
    const wait = Math.max(0, Number(ms) || 0);
    if (!wait) return waitMs();
    blockedUntil = Math.max(blockedUntil, now() + wait);
    scheduleWake();
    return waitMs();
  }

  function noteResult(status, retryAfterOrHeaders) {
    const headers = headerBag(retryAfterOrHeaders);
    const retryAfter = readRetryAfter(status, retryAfterOrHeaders);
    const ra = parseRetryAfter(retryAfter, now());
    const raWait = ra == null ? 0 : Math.min(RETRY_AFTER_CAP_MS, Math.max(0, ra));
    const rlWait = Math.min(RETRY_AFTER_CAP_MS, parseRateLimitWait(headers || retryAfterOrHeaders, now()));
    const extra = Math.max(raWait, rlWait);

    if (!isRetryableStatus(status)) {
      const code = Number(status) || 0;
      // 2xx/3xx reset the 5xx counter, then honour RateLimit / Retry-After
      // (up to 300 s). Client 4xx (400/404/413/422) must not pause this
      // shared limiter — intel uploads apply that pause themselves.
      if (code >= 200 && code < 400) {
        failures = 0;
        blockedUntil = 0;
        if (extra > 0) return extendBlock(Math.min(RETRY_AFTER_CAP_MS, extra));
        pump();
        return 0;
      }
      return waitMs();
    }

    // Replies already in flight when the gate closed must not stack the
    // attempt counter (a burst of parallel 503s used to push the wait out).
    if (waitMs() > 0 && failures > 0) {
      if (extra > 0) extendBlock(extra);
      return waitMs();
    }

    failures += 1;
    let delay;
    if (failures >= circuitAfter) {
      delay = maxMs;
    } else {
      delay = computeFullJitterMs({
        attempt: failures,
        baseMs,
        maxMs,
        random,
        retryAfterMs: extra > 0 ? extra : undefined,
      });
    }
    if (extra > 0) delay = Math.max(delay, extra);
    return extendBlock(Math.min(RETRY_AFTER_CAP_MS, Math.max(baseMs, delay)));
  }

  function state() {
    return {
      inflight,
      waiting: waiters.length,
      failures,
      waitMs: waitMs(),
      maxInflight: getMaxInflight(),
      blockedUntil,
    };
  }

  function close() {
    closed = true;
    clearWake();
    while (waiters.length) {
      const resolve = waiters.shift();
      try { resolve(false); } catch { /* ignore */ }
    }
  }

  return {
    acquire,
    release,
    run,
    noteResult,
    waitMs,
    canSend: () => waitMs() === 0 && !closed,
    state,
    close,
    inflight: () => inflight,
  };
}

module.exports = {
  createHostLimiter,
  computeFullJitterMs,
  parseRateLimitWait,
  clampMaxInflight,
  isRetryableStatus,
  isClientErrorStatus,
  DEFAULT_MAX_INFLIGHT,
  DEFAULT_BASE_MS,
  DEFAULT_MAX_MS,
  DEFAULT_CIRCUIT_AFTER,
  DEFAULT_MAX_WAITERS,
  RETRY_AFTER_CAP_MS,
};
