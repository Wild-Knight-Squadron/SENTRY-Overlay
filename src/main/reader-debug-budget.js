// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Rate-limit and size-budget for reader-debug PNG uploads .
 * A 5120x1440 session with debug capture on used to queue hundreds of unique
 * OCR misspellings that used to queue hundreds of unique captures. Caps are local and do not
 * send anything on their own.
 */
const { createBoundedMap } = require("./bounded-map");

const MAX_PENDING = 12;
const MAX_SESSION = 36;
const MAX_HOUR = 24;
const MIN_FLUSH_MS = 15000;
const MAX_PNG_CHARS = 40000;
const MAX_QUEUE_PNG_CHARS = 180000;
const COOLDOWN_MS = 30 * 60 * 1000;
const SENT_AT_MAX = 400;

function createReaderDebugBudget(opts) {
  const o = opts || {};
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const pending = [];
  const sentAt = createBoundedMap({ max: SENT_AT_MAX, ttlMs: COOLDOWN_MS, now });
  const hourMarks = [];
  let sessionSent = 0;
  let sessionAccepted = 0;
  let sessionDropped = 0;
  let lastFlushAt = 0;
  let pngChars = 0;

  function hourCount(t) {
    const cut = t - 60 * 60 * 1000;
    while (hourMarks.length && hourMarks[0] < cut) hourMarks.shift();
    return hourMarks.length;
  }

  function dropOldestPng(need) {
    let freed = 0;
    for (let i = 0; i < pending.length && freed < need; i += 1) {
      const row = pending[i];
      const n = row && row.screenshot_png ? row.screenshot_png.length : 0;
      if (!n) continue;
      row.screenshot_png = "";
      pngChars = Math.max(0, pngChars - n);
      freed += n;
    }
  }

  function accept(hit) {
    if (!hit || typeof hit !== "object") return null;
    const handle = String(hit.handle || "").trim().slice(0, 64);
    if (!handle) return null;
    const t = now();
    const key = handle.toLowerCase();
    if (sentAt.get(key) && (t - Number(sentAt.peek(key) || 0)) < COOLDOWN_MS) {
      sessionDropped += 1;
      return null;
    }
    if (pending.some((row) => String(row.handle).toLowerCase() === key)) {
      sessionDropped += 1;
      return null;
    }
    if (sessionAccepted >= MAX_SESSION || sessionSent + pending.length >= MAX_SESSION) {
      sessionDropped += 1;
      return null;
    }
    if (hourCount(t) + pending.length >= MAX_HOUR) {
      sessionDropped += 1;
      return null;
    }
    let png = String(hit.screenshotPng || hit.screenshot_png || "");
    if (png.length > MAX_PNG_CHARS) png = "";
    if (pngChars + png.length > MAX_QUEUE_PNG_CHARS) {
      dropOldestPng(pngChars + png.length - MAX_QUEUE_PNG_CHARS);
    }
    if (pngChars + png.length > MAX_QUEUE_PNG_CHARS) png = "";
    const packed = {
      handle,
      source: String(hit.source || "").slice(0, 32),
      channel: String(hit.channel || "").slice(0, 16),
      ocr_text: String(hit.ocrText || hit.text || "").slice(0, 240),
      sentry: String(hit.sentry || "").slice(0, 32),
      confirmed: Boolean(hit.confirmed),
      screenshot_png: png,
      capture_source: String(hit.captureSourceName || hit.capture_source || "").slice(0, 160),
      ts: t,
    };
    if (pending.length >= MAX_PENDING) {
      const old = pending.shift();
      if (old && old.screenshot_png) pngChars = Math.max(0, pngChars - old.screenshot_png.length);
      sessionDropped += 1;
    }
    pending.push(packed);
    pngChars += packed.screenshot_png.length;
    sentAt.set(key, t);
    sessionAccepted += 1;
    return packed;
  }

  function takeBatch(n) {
    const count = Math.max(1, Math.min(8, Number(n) || 8));
    const batch = pending.splice(0, count);
    for (const row of batch) {
      if (row && row.screenshot_png) pngChars = Math.max(0, pngChars - row.screenshot_png.length);
    }
    return batch;
  }

  function canFlush() {
    if (!pending.length) return false;
    const t = now();
    if (lastFlushAt && t - lastFlushAt < MIN_FLUSH_MS) return false;
    if (sessionSent >= MAX_SESSION) return false;
    if (hourCount(t) >= MAX_HOUR) return false;
    return true;
  }

  function nextFlushDelay() {
    if (!pending.length) return 0;
    const t = now();
    if (sessionSent >= MAX_SESSION || hourCount(t) >= MAX_HOUR) return 0;
    const wait = lastFlushAt ? Math.max(0, MIN_FLUSH_MS - (t - lastFlushAt)) : 0;
    return Math.max(wait, 8000);
  }

  function noteFlushed(n) {
    const count = Math.max(0, Number(n) || 0);
    const t = now();
    sessionSent += count;
    lastFlushAt = t;
    for (let i = 0; i < count; i += 1) hourMarks.push(t);
  }

  function clear() {
    const n = pending.length;
    pending.splice(0, pending.length);
    pngChars = 0;
    return n;
  }

  function stats() {
    return {
      pending: pending.length,
      sessionSent,
      sessionAccepted,
      sessionDropped,
      pngChars,
      hour: hourCount(now()),
    };
  }

  return {
    accept,
    takeBatch,
    canFlush,
    nextFlushDelay,
    noteFlushed,
    clear,
    stats,
    pendingCount: () => pending.length,
    peekPending: () => pending.slice(),
    MAX_PENDING,
    MAX_SESSION,
    MAX_HOUR,
    MIN_FLUSH_MS,
    MAX_PNG_CHARS,
    MAX_QUEUE_PNG_CHARS,
    COOLDOWN_MS,
  };
}

module.exports = {
  createReaderDebugBudget,
  MAX_PENDING,
  MAX_SESSION,
  MAX_HOUR,
  MIN_FLUSH_MS,
  MAX_PNG_CHARS,
  MAX_QUEUE_PNG_CHARS,
  COOLDOWN_MS,
};
