// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Name-reader CPU/memory budget .
 * Adaptive OCR interval, canvas resize policy, Tesseract recycle. Electron-free
 * so node tests and the replay bench can drive it.
 * 0.1.140 (READER-1, ticket 1422): the debug-crop gate helpers are gone with
 * the reader debug capture removal.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OcrBudget = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const INTERVAL_BASE_MS = 1600;
  const INTERVAL_MAX_MS = 12000;
  const INTERVAL_UNFOCUSED_MS = 8000;
  const INTERVAL_BLACK_MS = 6400;
  // Issue (SENTRY-Overlay-Source part 4, item 5; porting SENTRY-HUD
  // reader-supervisor UNCONFIRMED_BACKOFF_CAP_MS): while any nameplate is
  // still unconfirmed, the unchanged-frame backoff must never push the next
  // read past this cap, so a plate near confirmation keeps being re-read.
  const INTERVAL_UNCONFIRMED_CAP_MS = 1500;
  // GitHub (port of SENTRY-HUD 0.1.7-0.1.9 reader behavior, SENTRY-HUD
  // reader-supervisor issue / SENTRY-HUD-Source): while the game is
  // focused and IRIS is reading, the scan loop runs a cheap change check on
  // this fixed short cadence so a newly appeared nameplate gets its first
  // read within about a second. The full world read stays gated: it runs
  // only when the picture changed, a plate is unconfirmed, or an
  // unread candidate is retrying.
  const INTERVAL_FAST_CHECK_MS = 1000;
  // GitHub : a detected plate with no accepted name (the finder saw a
  // nameplate, IRIS could not read a name from it) is retried at this
  // fixed cadence on unchanged frames, for at most UNREAD_RETRY_MAX_MS.
  const INTERVAL_UNREAD_RETRY_MS = 1500;
  // GitHub : after this long a still-unread plate stops pinning the
  // reader at the retry cadence and normal backoff resumes, so a steady
  // picture that only ever yields unreadable fragments does not keep the
  // reader busy forever.
  const UNREAD_RETRY_MAX_MS = 15000;
  const WORKER_RECYCLE_JOBS = 80;
  const WORKER_RECYCLE_MS = 8 * 60 * 1000;
  const MAX_TAGS_PER_TICK = 40;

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
    // Issue : a plate still awaiting confirmation caps the unchanged-frame
    // backoff (HUD reader-supervisor: hadUnconfirmed ? min(raw, cap) : raw).
    // The cap applies to the unchanged-frame branch only; black/empty/unfocused
    // keep their own pacing because those are capture-level conditions, not
    // per-plate state. When the base interval itself is below the cap the
    // user's base wins (never slow down a faster custom cadence).
    const capUnconfirmed = s.hasUnconfirmed
      ? Math.max(Math.min(base, INTERVAL_UNCONFIRMED_CAP_MS), 0)
      : 0;
    // GitHub : detected-but-unread candidates retry at a fixed 1500 ms
    // cadence while they are recent. Never slow down a faster base cadence.
    const capUnread = s.hasUnreadRetry
      ? Math.max(Math.min(base, INTERVAL_UNREAD_RETRY_MS), 0)
      : 0;
    // GitHub review fix 1: while the game is focused and IRIS is
    // reading (fastCheck), the check right after a full read lands on the
    // ~1 s fast cadence instead of waiting the full base interval, so a
    // newly appeared nameplate gets its first read within about a second.
    // A faster user interval is never slowed below its clamp floor, and the
    // unfocused, black and empty branches keep their own pacing.
    const fastFloor = s.fastCheck
      ? Math.max(Math.min(base, INTERVAL_FAST_CHECK_MS), 0)
      : 0;
    if (s.empty) return Math.min(INTERVAL_MAX_MS, Math.max(prev * 2, INTERVAL_BLACK_MS));
    if (s.black) return Math.min(INTERVAL_MAX_MS, Math.max(prev * 1.5, INTERVAL_BLACK_MS));
    if (!focused) return Math.max(INTERVAL_UNFOCUSED_MS, Math.min(INTERVAL_MAX_MS, prev * 1.5));
    if (s.changed === false && !s.hadTags) {
      const next = Math.min(INTERVAL_MAX_MS, Math.max(base * 2, Math.round(prev * 1.6)));
      let capped = next;
      if (capUnconfirmed > 0) capped = Math.min(capped, capUnconfirmed);
      if (capUnread > 0) capped = Math.min(capped, capUnread);
      return capped;
    }
    // Post-read / changed-frame path (GitHub review fix 1): the fast
    // check floor and the unread retry cap both apply here, so the check
    // right after a full read and the FIRST retry of an unread candidate
    // both land within the fast cadence. A faster user base is never
    // slowed below its clamp floor.
    let out = base;
    if (fastFloor > 0) out = Math.min(out, fastFloor);
    if (capUnread > 0) out = Math.min(out, capUnread);
    return out;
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
    // GitHub (port of SENTRY-HUD reader-supervisor frameFingerprint,
    // issue ): when the caller hands the actual captured pixels, hash
    // EVERY pixel of the frame in one pass, so a small new nameplate on a
    // 3440x1440 frame counts as a change. Without bytes the old
    // w/h/mean/sample string is kept for the existing callers and tests.
    const bytes = s.bytes;
    // Cross-realm safe: a vm-sandboxed caller may hand a Uint8Array from a
    // different realm where `instanceof` fails, so also accept any
    // array-like of bytes.
    const isBytes = bytes && typeof bytes === "object"
      && typeof bytes.length === "number"
      && (bytes instanceof Uint8Array || (typeof bytes.BYTES_PER_ELEMENT === "number" && bytes.BYTES_PER_ELEMENT === 1));
    if (isBytes && bytes.length > 0) {
      let hash = 2166136261;
      for (let i = 0; i < bytes.length; i += 1) {
        hash = (hash ^ bytes[i]) >>> 0;
        hash = Math.imul(hash, 16777619) >>> 0;
      }
      return `${Number(s.w) || 0}x${Number(s.h) || 0}:${hash.toString(16)}`;
    }
    const w = Number(s.w) || 0;
    const h = Number(s.h) || 0;
    const mean = Number(s.mean);
    const sample = String(s.sample || "").slice(0, 80);
    const meanKey = Number.isFinite(mean) ? Math.round(mean) : -1;
    return `${w}x${h}:${meanKey}:${sample}`;
  }

  // GitHub (port of SENTRY-HUD regionFingerprint): hash only the region
  // a plate occupies, padded generously (half the box height on every side)
  // so a small drift cannot slip out. box is in native-frame pixels.
  function regionFingerprint(info) {
    const s = info || {};
    const bytes = s.bytes;
    const w = Number(s.w) || 0;
    const h = Number(s.h) || 0;
    const isBytes = bytes && typeof bytes === "object"
      && typeof bytes.length === "number"
      && (bytes instanceof Uint8Array || (typeof bytes.BYTES_PER_ELEMENT === "number" && bytes.BYTES_PER_ELEMENT === 1));
    if (!isBytes || bytes.length === 0) return "";
    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h <= 0) return "";
    const b = s.box && typeof s.box === "object" ? s.box : {};
    const bx = Number(b.x);
    const by = Number(b.y);
    if (!Number.isFinite(bx) || !Number.isFinite(by)) return "";
    const bw = Number(b.w) > 0 ? Number(b.w) : Math.max(8, Math.round(0.08 * w));
    const bh = Number(b.h) > 0 ? Number(b.h) : Math.max(8, Math.round(0.02 * h));
    const pad = Math.max(8, Math.round(bh * 0.5));
    const x0 = Math.max(0, Math.floor(bx - pad));
    const y0 = Math.max(0, Math.floor(by - pad));
    const x1 = Math.min(w, Math.ceil(bx + bw + pad));
    const y1 = Math.min(h, Math.ceil(by + bh + pad));
    if (x1 <= x0 || y1 <= y0) return "";
    let hash = 2166136261;
    const mix = (n) => {
      let v = n | 0;
      v = Math.imul(v ^ (v >>> 16), 2246822507);
      v = Math.imul(v ^ (v >>> 13), 3266489909);
      return (v ^ (v >>> 16)) >>> 0;
    };
    const rowBytes = (x1 - x0) * 3;
    for (let y = y0; y < y1; y += 1) {
      const start = (y * w + x0) * 3;
      for (let i = 0; i < rowBytes; i += 3) {
        hash = mix(hash ^ bytes[start + i]);
        hash = mix(hash ^ bytes[start + i + 1]);
        hash = mix(hash ^ bytes[start + i + 2]);
      }
    }
    return `${x0},${y0},${x1},${y1}:${hash.toString(16)}`;
  }

  function framesLookSame(a, b) {
    if (!a || !b) return false;
    return String(a) === String(b);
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
    INTERVAL_UNCONFIRMED_CAP_MS,
    INTERVAL_FAST_CHECK_MS,
    INTERVAL_UNREAD_RETRY_MS,
    UNREAD_RETRY_MAX_MS,
    WORKER_RECYCLE_JOBS,
    WORKER_RECYCLE_MS,
    MAX_TAGS_PER_TICK,
    clampBase,
    nextInterval,
    freshWorkerState,
    shouldRecycleWorker,
    needsResize,
    applyCanvasSize,
    frameFingerprint,
    regionFingerprint,
    framesLookSame,
    capTags,
  };
});
