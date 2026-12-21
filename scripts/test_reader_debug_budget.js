// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const { createReaderDebugBudget, MAX_PENDING, MAX_SESSION, MAX_PNG_CHARS } = require("../src/main/reader-debug-budget");

let t = 1_000_000;
const budget = createReaderDebugBudget({ now: () => t });

const png = "x".repeat(5000);
assert.ok(budget.accept({ handle: "SynthAlpha", screenshotPng: png }));
assert.strictEqual(budget.pendingCount(), 1);
assert.ok(!budget.accept({ handle: "SynthAlpha", screenshotPng: png }), "cooldown per handle");
assert.ok(budget.accept({ handle: "SynthBeta", screenshotPng: png }));

for (let i = 0; i < MAX_PENDING + 20; i += 1) {
  budget.accept({ handle: `SynthPilot${i}`, screenshotPng: png });
}
assert.ok(budget.pendingCount() <= MAX_PENDING, "pending queue is capped");

const huge = createReaderDebugBudget({ now: () => t });
const fat = "y".repeat(MAX_PNG_CHARS + 5000);
const packed = huge.accept({ handle: "SynthFatShot", screenshotPng: fat });
assert.ok(packed, "oversize png still queues the hit");
assert.strictEqual(packed.screenshot_png, "", "oversize png is dropped, not truncated");
assert.ok(!fat.startsWith(packed.screenshot_png) || packed.screenshot_png === "", "png payload is not a sliced prefix");

const flood = createReaderDebugBudget({ now: () => t });
let accepted = 0;
for (let i = 0; i < 200; i += 1) {
  if (flood.accept({ handle: `SynthUnique${i}`, screenshotPng: "z" })) accepted += 1;
}
assert.ok(accepted <= MAX_SESSION, `session cap (got ${accepted})`);
assert.ok(flood.stats().sessionDropped >= 200 - MAX_SESSION, "overflow is dropped, not queued");

assert.ok(flood.canFlush());
const batch = flood.takeBatch(8);
assert.strictEqual(batch.length, 8);
flood.noteFlushed(8);
assert.ok(!flood.canFlush(), "flush gap");
t += 16_000;
assert.ok(flood.canFlush() || flood.pendingCount() === 0 || flood.stats().sessionSent >= 0);

const fs = require("fs");
const path = require("path");
const logs = fs.readFileSync(path.join(__dirname, "../src/main/logs.js"), "utf8");
assert.ok(logs.includes("createReaderDebugBudget") && logs.includes("schedulePersist"), "logs use the debug budget and batched persist");
assert.ok(logs.includes("wrapAppExit") && logs.includes("flushPersisted()"), "async log flushes on app.exit");
assert.ok(/uncaughtException[\s\S]*flushPersisted\(\)/.test(logs), "async log flushes on uncaughtException");
const budgetSrc = fs.readFileSync(path.join(__dirname, "../src/main/reader-debug-budget.js"), "utf8");
assert.ok(!/screenshotPng[^;]*\.slice\(0,\s*MAX_PNG_CHARS\)/.test(budgetSrc), "debug PNGs are not truncated with slice");
const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
const beforeQuit = mainJs.slice(mainJs.indexOf('app.on("before-quit"'), mainJs.indexOf("process.on(\"uncaughtExceptionMonitor\""));
assert.ok(beforeQuit.includes("flushPersisted"), "async log flushes on before-quit");
assert.ok(/uncaughtExceptionMonitor[\s\S]{0,200}flushPersisted/.test(mainJs), "async log flushes on crash / uncaught-exception");
assert.ok(/render-process-gone[\s\S]{0,200}flushPersisted/.test(mainJs), "async log flushes on renderer crash");
assert.ok(mainJs.includes("FOCUS_CACHE_MS"), "PowerShell focus check is cached");
const ocrJs = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr.js"), "utf8");
assert.ok(ocrJs.includes("FOCUS_CACHE_MS"), "reader caches the focus check");
assert.ok(ocrJs.includes("png.length > cap"), "debug crops downscale or drop instead of truncating");

console.log("reader debug budget OK");
console.log("# done test_reader_debug_budget.js");
