// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const {
  clampRectToWorkArea,
  placeBesideParent,
  normalizeOverlayRects,
  isOverlaySelfCapture,
} = require("../src/main/geometry");

const area = { x: 0, y: 0, width: 1920, height: 1040 };

{
  const out = clampRectToWorkArea({ x: 1800, y: 900, width: 560, height: 620 }, area);
  assert.strictEqual(out.x + out.width, area.width);
  assert.strictEqual(out.y + out.height, area.height);
  assert.ok(out.x >= area.x);
  assert.ok(out.y >= area.y);
}

{
  const out = clampRectToWorkArea({ x: -80, y: -40, width: 560, height: 620 }, area);
  assert.strictEqual(out.x, 0);
  assert.strictEqual(out.y, 0);
}

{
  const out = clampRectToWorkArea({ x: 10, y: 10, width: 3000, height: 2000 }, area);
  assert.strictEqual(out.width, area.width);
  assert.strictEqual(out.height, area.height);
  assert.strictEqual(out.x, 0);
  assert.strictEqual(out.y, 0);
}

{
  const parent = { x: 100, y: 80, width: 400, height: 640 };
  const out = placeBesideParent(parent, { width: 560, height: 620 }, area);
  assert.strictEqual(out.x, 512);
  assert.strictEqual(out.y, 80);
  assert.ok(out.x + out.width <= area.x + area.width);
}

{
  const parent = { x: 1500, y: 100, width: 400, height: 640 };
  const out = placeBesideParent(parent, { width: 560, height: 620 }, area);
  assert.ok(out.x + out.width <= area.width);
  assert.ok(out.x >= 0);
  assert.ok(out.y >= 0);
  assert.ok(out.y + out.height <= area.height);
}

{
  const capture = { x: 0, y: 0, width: 1920, height: 1080 };
  const rects = normalizeOverlayRects(
    [{ x: 1520, y: 40, width: 400, height: 640 }],
    capture,
  );
  assert.strictEqual(rects.length, 1);
  assert.ok(Math.abs(rects[0].x - 1520 / 1920) < 1e-6);
  assert.ok(Math.abs(rects[0].w - 400 / 1920) < 1e-6);
  assert.ok(rects[0].y > 0 && rects[0].y < 0.1);
}

{
  const capture = { x: 1920, y: 0, width: 1920, height: 1080 };
  const rects = normalizeOverlayRects(
    [{ x: 100, y: 40, width: 400, height: 640 }],
    capture,
  );
  assert.deepStrictEqual(rects, []);
}

assert.strictEqual(isOverlaySelfCapture("SENTRY Overlay", ["SENTRY"]), true);
assert.strictEqual(isOverlaySelfCapture("Star Citizen", ["SENTRY Overlay"]), false);
assert.strictEqual(isOverlaySelfCapture("Screen 1", ["Contacts"]), false);

console.log("geometry tests passed");
console.log("# done test_geometry.js");
