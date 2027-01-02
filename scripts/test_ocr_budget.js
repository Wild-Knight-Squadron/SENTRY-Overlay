// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const Budget = require("../src/renderer/ocr-budget");

assert.strictEqual(Budget.INTERVAL_BASE_MS, 1600);
assert.strictEqual(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: true, focused: true }), 1600);
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: false, focused: true }) > 1600);
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, focused: false }) >= Budget.INTERVAL_UNFOCUSED_MS);
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, empty: true }) >= Budget.INTERVAL_BLACK_MS);
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, black: true }) >= Budget.INTERVAL_BLACK_MS);
assert.strictEqual(Budget.nextInterval({ baseMs: 1600, prevMs: 8000, changed: true, focused: true, hadTags: true }), 1600);
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 10000, changed: false }) <= Budget.INTERVAL_MAX_MS);

// Issue (SENTRY-Overlay-Source part 4, item 5): while any plate is
// still unconfirmed, the unchanged-frame backoff is capped at 1500 ms.
assert.strictEqual(Budget.INTERVAL_UNCONFIRMED_CAP_MS, 1500);
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: false, focused: true, hasUnconfirmed: true }) <= 1500,
  "unconfirmed plate caps the unchanged-frame backoff at 1500 ms");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 3200, changed: false, focused: true, hasUnconfirmed: true }) <= 1500,
  "a grown backoff is pulled back under the cap");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: false, focused: true }) > 1500,
  "no unconfirmed plate: backoff keeps growing past the cap");
// A custom base faster than the cap is never slowed down by the cap.
assert.ok(Budget.nextInterval({ baseMs: 1000, prevMs: 1000, changed: false, focused: true, hasUnconfirmed: true }) <= 1500,
  "fast base stays fast under the cap");
// Capture-level conditions keep their own pacing even with an unconfirmed plate.
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, black: true, hasUnconfirmed: true }) >= Budget.INTERVAL_BLACK_MS,
  "black frame pacing is not capped");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, focused: false, hasUnconfirmed: true }) >= Budget.INTERVAL_UNFOCUSED_MS,
  "unfocused pacing is not capped");

// GitHub : a detected plate with no accepted name (unread candidate)
// retries at a fixed 1500 ms cadence on unchanged frames, for at most
// UNREAD_RETRY_MAX_MS, then normal backoff resumes.
assert.strictEqual(Budget.INTERVAL_FAST_CHECK_MS, 1000);
assert.strictEqual(Budget.INTERVAL_UNREAD_RETRY_MS, 1500);
assert.strictEqual(Budget.UNREAD_RETRY_MAX_MS, 15000);
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: false, focused: true, hasUnreadRetry: true }) <= 1500,
  "unread candidate caps the unchanged-frame backoff at 1500 ms");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 3200, changed: false, focused: true, hasUnreadRetry: true }) <= 1500,
  "a grown backoff is pulled back under the unread cap");
assert.ok(Budget.nextInterval({ baseMs: 1000, prevMs: 1000, changed: false, focused: true, hasUnreadRetry: true }) <= 1000,
  "a faster base is never slowed by the unread cap");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: false, focused: true }) > 1500,
  "no unread candidate: the backoff keeps growing");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, black: true, hasUnreadRetry: true }) >= Budget.INTERVAL_BLACK_MS,
  "black frame pacing wins over the unread cap");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, focused: false, hasUnreadRetry: true }) >= Budget.INTERVAL_UNFOCUSED_MS,
  "unfocused pacing wins over the unread cap");

// GitHub review fix 1: while the game is focused and IRIS is reading
// (fastCheck), the check right after a full read lands on the ~1 s fast
// cadence, and the FIRST retry of an unread candidate stays within 1500 ms.
// A faster user interval is never slowed below its clamp floor.
assert.strictEqual(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: true, focused: true, fastCheck: true }), 1000,
  "post-read check with fastCheck lands on the 1000 ms fast cadence");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: false, focused: true, fastCheck: true }) > 1000,
  "the unchanged-frame branch is not forced down to the fast cadence");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: false, focused: true, fastCheck: true, hasUnreadRetry: true }) <= 1500,
  "with an unread candidate the unchanged-frame branch stays at the 1500 ms cap");
assert.strictEqual(Budget.nextInterval({ baseMs: 1000, prevMs: 1000, changed: true, focused: true, fastCheck: true }), 1000,
  "a faster user interval is never slowed below its clamp floor");
assert.ok(Budget.clampBase(500) >= 800, "clampBase keeps its existing floor");
assert.strictEqual(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: true, focused: true }), 1600,
  "without fastCheck the post-read path keeps the base interval");
assert.strictEqual(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: true, focused: true, fastCheck: true, hasUnreadRetry: true }), 1000,
  "the first unread retry stays within the fast cadence");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: true, focused: false, fastCheck: true }) >= Budget.INTERVAL_UNFOCUSED_MS,
  "unfocused pacing wins over the fast check");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: true, focused: true, black: true, fastCheck: true }) >= Budget.INTERVAL_BLACK_MS,
  "black frame pacing wins over the fast check");
assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: true, focused: true, empty: true, fastCheck: true }) >= Budget.INTERVAL_BLACK_MS,
  "empty frame pacing wins over the fast check");

// GitHub : full-frame byte fingerprint and padded per-plate region hash.
{
  const w = 3440;
  const h = 1440;
  const bytes = new Uint8Array(w * h * 3);
  const fp0 = Budget.frameFingerprint({ bytes, w, h });
  // A small nameplate-sized change must alter the full-frame fingerprint.
  for (let y = 700; y < 724; y += 1) {
    for (let x = 1700; x < 1820; x += 1) {
      const i = (y * w + x) * 3;
      bytes[i] = 200; bytes[i + 1] = 210; bytes[i + 2] = 220;
    }
  }
  const fp1 = Budget.frameFingerprint({ bytes, w, h });
  assert.ok(fp1 && fp0 && fp1 !== fp0, "a small plate change alters the full-frame fingerprint");
  assert.ok(Budget.framesLookSame(fp1, fp1), "an identical frame keeps its fingerprint");
  // Region fingerprint: a plate moving in flight changes its region hash.
  const rw = 640;
  const rh = 360;
  const rbytes = new Uint8Array(rw * rh * 3);
  const box = { x: 300, y: 180, w: 60, h: 20 };
  const draw = (x0, v) => {
    for (let y = 180; y < 200; y += 1) {
      for (let x = x0; x < x0 + 60; x += 1) {
        const i = (y * rw + x) * 3;
        rbytes[i] = v; rbytes[i + 1] = v; rbytes[i + 2] = v;
      }
    }
  };
  draw(300, 180);
  const rfp0 = Budget.regionFingerprint({ bytes: rbytes, w: rw, h: rh, box });
  draw(300, 0);
  draw(312, 180);
  const rfp1 = Budget.regionFingerprint({ bytes: rbytes, w: rw, h: rh, box });
  assert.ok(rfp0 && rfp1 && rfp1 !== rfp0, "a moved plate changes its padded region hash");
  assert.strictEqual(Budget.regionFingerprint({ bytes: rbytes, w: rw, h: rh, box }), rfp1,
    "the same pixels keep the same region hash");
  assert.strictEqual(Budget.regionFingerprint({ bytes: null, w: rw, h: rh, box }), "",
    "no bytes: no region hash");
  assert.strictEqual(Budget.regionFingerprint({ bytes: rbytes, w: 0, h: rh, box }), "",
    "zero width: no region hash");
}

const worker = Budget.freshWorkerState(1000);
assert.strictEqual(Budget.shouldRecycleWorker(worker, 1000), false);
worker.jobs = Budget.WORKER_RECYCLE_JOBS;
assert.ok(Budget.shouldRecycleWorker(worker, 1000), "recycle after N jobs");
const aged = Budget.freshWorkerState(1000);
assert.ok(Budget.shouldRecycleWorker(aged, 1000 + Budget.WORKER_RECYCLE_MS), "recycle after time");

const canvas = { width: 1280, height: 720 };
assert.strictEqual(Budget.needsResize(canvas, 1280, 720), false);
assert.strictEqual(Budget.needsResize(canvas, 5120, 1440), true);
assert.strictEqual(Budget.applyCanvasSize(canvas, 1280, 720), false);
assert.strictEqual(Budget.applyCanvasSize(canvas, 800, 600), true);
assert.strictEqual(canvas.width, 800);
assert.strictEqual(canvas.height, 600);

const a = Budget.frameFingerprint({ w: 1280, h: 720, mean: 12.4, sample: "hi" });
const b = Budget.frameFingerprint({ w: 1280, h: 720, mean: 12.2, sample: "hi" });
const c = Budget.frameFingerprint({ w: 1280, h: 720, mean: 40, sample: "hi" });
assert.ok(Budget.framesLookSame(a, b));
assert.ok(!Budget.framesLookSame(a, c));

// 0.1.140 (READER-1, ticket 1422): the debug-crop gate is gone; capTags stays.
const tags = Array.from({ length: 80 }, (_, i) => ({ handle: `SynthP${i}` }));
assert.strictEqual(Budget.capTags(tags).length, Budget.MAX_TAGS_PER_TICK);
assert.ok(!Budget.freshDebugCropState && !Budget.allowDebugCrop && !Budget.MAX_DEBUG_PNG_CHARS,
  "debug-crop helpers are removed");

console.log("ocr budget OK");
console.log("# done test_ocr_budget.js");
