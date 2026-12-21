// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Bounded in-memory outbound queue for debug stream and overlay telemetry.
 * Flushes on a timer or at N items/bytes, retries 429/5xx with jittered
 * exponential backoff (honors Retry-After), drops oldest when full, and
 * never retries without a cap.
 */

function headerGet(res, name) {
  if (!res || !res.headers) return "";
  if (typeof res.headers.get === "function") return String(res.headers.get(name) || "");
  const lower = String(name || "").toLowerCase();
  for (const key of Object.keys(res.headers)) {
    if (String(key).toLowerCase() === lower) return String(res.headers[key] || "");
  }
  return "";
}

function parseRetryAfter(value, nowMs) {
  if (value == null || value === "") return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const sec = Number(raw);
    if (!Number.isFinite(sec) || sec < 0) return null;
    return Math.round(sec * 1000);
  }
  const when = Date.parse(raw);
  if (!Number.isFinite(when)) return null;
  const clock = Number(nowMs) || Date.now();
  return Math.max(0, when - clock);
}

function computeBackoffMs(opts) {
  const attempt = Math.max(1, Number(opts && opts.attempt) || 1);
  const baseMs = Number(opts && opts.baseMs) > 0 ? Number(opts.baseMs) : 1000;
  const maxMs = Number(opts && opts.maxMs) > 0 ? Number(opts.maxMs) : 60000;
  const rand = typeof (opts && opts.random) === "function" ? opts.random : Math.random;
  const exp = Math.min(maxMs, baseMs * (2 ** (attempt - 1)));
  const jittered = Math.round(exp * (0.5 + Math.max(0, Math.min(1, Number(rand()) || 0)) * 0.5));
  const retryAfterMs = Number(opts && opts.retryAfterMs);
  if (Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
    return Math.min(maxMs, Math.max(jittered, retryAfterMs));
  }
  return Math.min(maxMs, jittered);
}

function isRetryableStatus(status) {
  const code = Number(status);
  if (code === 429) return true;
  if (code >= 500 && code <= 599) return true;
  if (code === 0) return true;
  return false;
}

function defaultSizeOf(item) {
  if (item == null) return 0;
  if (typeof item === "string") return item.length;
  try {
    return JSON.stringify(item).length;
  } catch {
    return 64;
  }
}

function createOutboundQueue(opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const maxItems = Number(options.maxItems) > 0 ? Number(options.maxItems) : 200;
  const maxBatchItems = Number(options.maxBatchItems) > 0 ? Number(options.maxBatchItems) : 50;
  const maxBatchBytes = Number(options.maxBatchBytes) > 0 ? Number(options.maxBatchBytes) : 48 * 1024;
  const flushMs = Number(options.flushMs) >= 0 ? Number(options.flushMs) : 4000;
  const maxRetries = Number(options.maxRetries) >= 0 ? Number(options.maxRetries) : 4;
  const baseMs = Number(options.baseMs) > 0 ? Number(options.baseMs) : 1000;
  const maxMs = Number(options.maxMs) > 0 ? Number(options.maxMs) : 60000;
  const send = options.send;
  const sizeOf = typeof options.sizeOf === "function" ? options.sizeOf : defaultSizeOf;
  const onDrop = typeof options.onDrop === "function" ? options.onDrop : null;
  const now = typeof options.now === "function" ? options.now : Date.now;
  const random = typeof options.random === "function" ? options.random : Math.random;
  const setTimeoutFn = typeof options.setTimeout === "function" ? options.setTimeout : setTimeout;
  const clearTimeoutFn = typeof options.clearTimeout === "function" ? options.clearTimeout : clearTimeout;

  let queue = [];
  let dropped = 0;
  let sent = 0;
  let retries = 0;
  let rateLimited = 0;
  let inflight = false;
  let timer = null;
  let cooldownUntil = 0;
  let closed = false;

  function stats() {
    return {
      queued: queue.length,
      dropped,
      sent,
      retries,
      rateLimited,
      inflight,
      cooldownUntil,
    };
  }

  function noteDrop(entry) {
    dropped += 1;
    if (onDrop && entry) {
      try { onDrop(entry.item, entry); } catch { /* ignore */ }
    }
  }

  function dropOldest(count) {
    const n = Math.max(0, Number(count) || 0);
    for (let i = 0; i < n && queue.length; i += 1) noteDrop(queue.shift());
  }

  function enforceCap() {
    if (queue.length > maxItems) dropOldest(queue.length - maxItems);
  }

  function clearTimer() {
    if (!timer) return;
    try { clearTimeoutFn(timer); } catch { /* ignore */ }
    timer = null;
  }

  function schedule(delayMs) {
    if (closed || timer || inflight) return;
    const wait = delayMs != null ? Math.max(0, Number(delayMs) || 0) : flushMs;
    timer = setTimeoutFn(() => {
      timer = null;
      flush().catch(() => {});
    }, wait);
  }

  function enqueue(item) {
    if (closed) return false;
    queue.push({ item, attempts: 0 });
    enforceCap();
    if (!inflight) {
      const readyIn = Math.max(0, cooldownUntil - now());
      if (readyIn > 0) schedule(readyIn);
      else if (queue.length >= maxBatchItems) schedule(0);
      else schedule(flushMs);
    }
    return true;
  }

  function takeBatch() {
    const batch = [];
    let bytes = 0;
    while (queue.length && batch.length < maxBatchItems) {
      const next = queue[0];
      const size = sizeOf(next.item);
      if (batch.length && bytes + size > maxBatchBytes) break;
      queue.shift();
      batch.push(next);
      bytes += size;
    }
    return { batch, bytes };
  }

  function requeue(entries) {
    if (!entries.length) return;
    const room = Math.max(0, maxItems - queue.length);
    const keep = entries.slice(Math.max(0, entries.length - room));
    const overflow = entries.length - keep.length;
    for (let i = 0; i < overflow; i += 1) noteDrop(entries[i]);
    queue = keep.concat(queue);
    enforceCap();
  }

  async function flush(force) {
    if (inflight || closed) return stats();
    if (!queue.length) return stats();
    const t = now();
    if (!force && t < cooldownUntil) {
      schedule(cooldownUntil - t);
      return stats();
    }
    if (typeof send !== "function") {
      dropOldest(queue.length);
      return stats();
    }
    inflight = true;
    clearTimer();
    const { batch } = takeBatch();
    if (!batch.length) {
      inflight = false;
      return stats();
    }
    let result = null;
    try {
      result = await send(batch.map((row) => row.item));
    } catch {
      result = { ok: false, status: 0 };
    }
    if (result && result.hold) {
      queue = batch.concat(queue);
      enforceCap();
      inflight = false;
      return stats();
    }
    if (result && result.ok) {
      sent += batch.length;
      cooldownUntil = now() + flushMs;
      inflight = false;
      if (queue.length) schedule(flushMs);
      return stats();
    }
    const status = result ? Number(result.status) : 0;
    const retryAfterHeader = result
      ? (result.retryAfter != null ? result.retryAfter : headerGet(result, "retry-after"))
      : "";
    const retryable = isRetryableStatus(status);
    if (status === 429) rateLimited += 1;
    if (retryable) {
      const surviving = [];
      for (const row of batch) {
        row.attempts += 1;
        if (row.attempts <= maxRetries) surviving.push(row);
        else noteDrop(row);
      }
      if (surviving.length) {
        retries += 1;
        requeue(surviving);
        const attempt = Math.max(...surviving.map((row) => row.attempts));
        const wait = computeBackoffMs({
          attempt,
          baseMs,
          maxMs,
          retryAfterMs: parseRetryAfter(retryAfterHeader, now()),
          random,
        });
        cooldownUntil = now() + wait;
        inflight = false;
        schedule(wait);
        return stats();
      }
    } else {
      for (const row of batch) noteDrop(row);
    }
    inflight = false;
    if (queue.length) schedule(flushMs);
    return stats();
  }

  function close() {
    closed = true;
    clearTimer();
    if (queue.length) dropOldest(queue.length);
  }

  return {
    enqueue,
    flush,
    stats,
    close,
    get length() { return queue.length; },
  };
}

module.exports = {
  createOutboundQueue,
  parseRetryAfter,
  computeBackoffMs,
  isRetryableStatus,
  headerGet,
};
