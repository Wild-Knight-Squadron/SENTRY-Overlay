// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const { createResourceSampler, cpuPctFrom } = require("../src/main/resource-sampler");
const { telemetryKindAllowed } = require("../src/main/privacy");

assert.strictEqual(cpuPctFrom({ user: 50_000, system: 50_000 }, 100), 100);
assert.strictEqual(cpuPctFrom({ user: 0, system: 0 }, 1000), 0);

assert.strictEqual(telemetryKindAllowed("perf.resource", { telemetryExtra: true }), true);
assert.strictEqual(telemetryKindAllowed("perf.resource", { telemetryExtra: false, healthTelemetry: true }), false);
assert.strictEqual(telemetryKindAllowed("perf.resource", {}), false);

const events = [];
let allowed = false;
let now = 1000;
const sampler = createResourceSampler({
  intervalMs: 10_000,
  now: () => now,
  memoryUsage: () => ({ rss: 80 * 1024 * 1024, heapUsed: 20 * 1024 * 1024 }),
  cpuUsage: () => ({ user: 10_000, system: 5_000 }),
  allowed: () => allowed,
  record: (kind, spec) => events.push({ kind, spec }),
  uptimeS: 12,
  setTimeout: () => 1,
  clearTimeout: () => {},
});
assert.strictEqual(sampler.sample(), null, "silent when extra telemetry is off");
assert.deepStrictEqual(events, []);
allowed = true;
now = 2000;
const sample = sampler.sample();
assert.ok(sample);
assert.strictEqual(sample.mem_mb, 80);
assert.strictEqual(events[0].kind, "perf.resource");
assert.deepStrictEqual(Object.keys(events[0].spec.fields).sort(), ["component", "cpu_pct", "mem_mb", "uptime_s"]);
assert.ok(!JSON.stringify(events).includes("hostname"));
assert.ok(!JSON.stringify(events).includes("C:\\"));

const privacy = require("fs").readFileSync(require("path").join(__dirname, "../src/renderer/data-privacy.js"), "utf8");
assert.ok(/performance numbers/.test(privacy), "Extra telemetry wording already covers performance numbers");

console.log("resource sampler OK");
console.log("# done test_resource_sampler.js");
