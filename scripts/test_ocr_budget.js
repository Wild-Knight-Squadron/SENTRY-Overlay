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

const gate = Budget.freshDebugCropState();
assert.ok(Budget.allowDebugCrop(gate, 1000));
assert.ok(!Budget.allowDebugCrop(gate, 1000 + 1000), "min gap");
assert.ok(Budget.allowDebugCrop(gate, 1000 + Budget.DEBUG_CROP_MIN_GAP_MS));
const tight = Budget.freshDebugCropState();
let inWindow = 0;
for (let i = 0; i < 8; i += 1) {
  if (Budget.allowDebugCrop(tight, 80_000 + i * Budget.DEBUG_CROP_MIN_GAP_MS)) inWindow += 1;
}
assert.strictEqual(inWindow, Budget.DEBUG_CROPS_PER_MIN, "six crops per rolling minute");

const tags = Array.from({ length: 80 }, (_, i) => ({ handle: `SynthP${i}` }));
assert.strictEqual(Budget.capTags(tags).length, Budget.MAX_TAGS_PER_TICK);
assert.ok(Budget.MAX_DEBUG_PNG_CHARS >= 10000, "debug PNG char cap is defined for downscale/drop");

console.log("ocr budget OK");
console.log("# done test_ocr_budget.js");
