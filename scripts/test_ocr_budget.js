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
