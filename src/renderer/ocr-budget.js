// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Name-reader CPU/memory budget .
 * Adaptive OCR interval, canvas resize policy, Tesseract recycle, debug-crop
 * gate. Electron-free so node tests and the replay bench can drive it.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OcrBudget = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const INTERVAL_BASE_MS = 1600;
  const INTERVAL_MAX_MS = 12000;
  const INTERVAL_UNFOCUSED_MS = 8000;
  const INTERVAL_BLACK_MS = 6400;
  const WORKER_RECYCLE_JOBS = 80;
  const WORKER_RECYCLE_MS = 8 * 60 * 1000;
  const DEBUG_CROP_MIN_GAP_MS = 8000;
  const DEBUG_CROPS_PER_MIN = 6;
  const MAX_TAGS_PER_TICK = 40;
  const MAX_DEBUG_PNG_CHARS = 40000;

  function clampBase(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return INTERVAL_BASE_MS;
    return Math.min(INTERVAL_MAX_MS, Math.max(800, Math.round(n)));
  }

 /**
 * Next OCR delay. Backs off when the frame did not change, the capture
 * source is not focused, or the frame is empty/black. Resets to base
 * when names appear or the pixels change.
 */
  function nextInterval(state) {
    const s = state || {};
    const base = clampBase(s.baseMs);
    const prev = Number(s.prevMs) > 0 ? Number(s.prevMs) : base;
    const focused = s.focused !== false;
    if (s.empty) return Math.min(INTERVAL_MAX_MS, Math.max(prev * 2, INTERVAL_BLACK_MS));
    if (s.black) return Math.min(INTERVAL_MAX_MS, Math.max(prev * 1.5, INTERVAL_BLACK_MS));
    if (!focused) return Math.max(INTERVAL_UNFOCUSED_MS, Math.min(INTERVAL_MAX_MS, prev * 1.5));
    if (s.changed === false && !s.hadTags) {
      return Math.min(INTERVAL_MAX_MS, Math.max(base * 2, Math.round(prev * 1.6)));
    }
    return base;
  }

  function freshWorkerState(now) {
    return { jobs: 0, startedAt: Number(now) || Date.now() };
  }

  function shouldRecycleWorker(state, now) {
    const s = state || {};
    const t = Number(now) || Date.now();
    const jobs = Number(s.jobs) || 0;
    const started = Number(s.startedAt) || t;
    const everyJobs = Number(s.everyJobs) > 0 ? Number(s.everyJobs) : WORKER_RECYCLE_JOBS;
    const everyMs = Number(s.everyMs) > 0 ? Number(s.everyMs) : WORKER_RECYCLE_MS;
    return jobs >= everyJobs || (t - started) >= everyMs;
  }

  function needsResize(canvas, w, h) {
    if (!canvas) return true;
    const width = Math.max(1, Math.round(Number(w) || 0));
    const height = Math.max(1, Math.round(Number(h) || 0));
    return canvas.width !== width || canvas.height !== height;
  }

  /** Resize only when the size actually changes (assignment reallocates). */
  function applyCanvasSize(canvas, w, h) {
    if (!canvas) return false;
    const width = Math.max(1, Math.round(Number(w) || 0));
    const height = Math.max(1, Math.round(Number(h) || 0));
    if (canvas.width === width && canvas.height === height) return false;
    canvas.width = width;
    canvas.height = height;
    return true;
  }

  function frameFingerprint(info) {
    const s = info || {};
    const w = Number(s.w) || 0;
    const h = Number(s.h) || 0;
    const mean = Number(s.mean);
    const sample = String(s.sample || "").slice(0, 80);
    const meanKey = Number.isFinite(mean) ? Math.round(mean) : -1;
    return `${w}x${h}:${meanKey}:${sample}`;
  }

  function framesLookSame(a, b) {
    if (!a || !b) return false;
    return String(a) === String(b);
  }

  function freshDebugCropState() {
    return { lastAt: 0, windowStart: 0, windowCount: 0 };
  }

  function allowDebugCrop(state, now) {
    const s = state || freshDebugCropState();
    const t = Number(now) || Date.now();
    if (s.lastAt && t - s.lastAt < DEBUG_CROP_MIN_GAP_MS) return false;
    if (!s.windowStart || t - s.windowStart >= 60000) {
      s.windowStart = t;
      s.windowCount = 0;
    }
    if (s.windowCount >= DEBUG_CROPS_PER_MIN) return false;
    s.lastAt = t;
    s.windowCount += 1;
    return true;
  }

  function capTags(tags) {
    const list = Array.isArray(tags) ? tags : [];
    if (list.length <= MAX_TAGS_PER_TICK) return list;
    return list.slice(0, MAX_TAGS_PER_TICK);
  }

  return {
    INTERVAL_BASE_MS,
    INTERVAL_MAX_MS,
    INTERVAL_UNFOCUSED_MS,
    INTERVAL_BLACK_MS,
    WORKER_RECYCLE_JOBS,
    WORKER_RECYCLE_MS,
    DEBUG_CROP_MIN_GAP_MS,
    DEBUG_CROPS_PER_MIN,
    MAX_TAGS_PER_TICK,
    clampBase,
    nextInterval,
    freshWorkerState,
    shouldRecycleWorker,
    needsResize,
    applyCanvasSize,
    frameFingerprint,
    framesLookSame,
    freshDebugCropState,
    allowDebugCrop,
    capTags,
    MAX_DEBUG_PNG_CHARS,
  };
});
