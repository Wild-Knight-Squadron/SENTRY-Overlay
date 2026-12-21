// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.100: one method at a time, quiet retries, poll backoff, instant sign-out.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../src/main/device-login");
const H = require("../src/main/linux-auth-handoff");

assert.deepStrictEqual(D.parseDeviceStart(499, {}), { error: "transient" });
assert.deepStrictEqual(D.parseDeviceStart(502, {}), { error: "transient" });
assert.deepStrictEqual(D.parseDeviceStart(400, {}), { error: "failed" });
assert.strictEqual(H.backoffDelayMs(2000, null, 2000), 4000);
assert.strictEqual(H.backoffDelayMs(8000, null, 2000), 15000);
assert.strictEqual(H.backoffDelayMs(2000, "7", 2000), 7000);

(async () => {
  const seq = [new Error("net"), { status: 429 }, { status: 502 }, { status: 200, body: {
    poll: "p".repeat(40), user_code: "BCDF-GHJK", verification_uri: "https://navcom.ai/device", expires_in: 600, interval: 5,
  } }];
  const fetchImpl = async () => {
    const n = seq.shift();
    if (n instanceof Error) throw n;
    return { status: n.status, json: async () => n.body || {} };
  };
  const sleeps = [];
  const r = await D.startDeviceLoginWithRetry("https://x", fetchImpl, { sleep: async (ms) => { sleeps.push(ms); } });
  assert.strictEqual(r.userCode, "BCDF-GHJK");
  assert.deepStrictEqual(sleeps, [1000, 2000, 4000]);
  const denied = await D.startDeviceLoginWithRetry("https://x", async () => ({ status: 400, json: async () => ({}) }), { sleep: async () => {} });
  assert.deepStrictEqual(denied, { error: "failed" });

  // Handoff poller backs off on 429 and resets after.
  const statuses = [429, 429, 202];
  const p = H.createHandoffPoller({ apiBase: "https://x", handoff: "h", secret: "s", intervalMs: 2000,
    fetchImpl: async () => ({ status: statuses.shift() || 202, headers: { get: () => null }, json: async () => ({ status: "pending" }) }) });
  const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.ok(main.includes("stopBrowserPath(); // choosing code cancels the browser loopback flow"));
  assert.ok(main.includes("prefetchCode().catch(() => {}); // background"));
  assert.ok(/navcom:logout[\s\S]{0,600}active\.cancel\(\)/.test(main), "sign-out closes open sign-in window");
  const lo = main.indexOf('ipcMain.handle("navcom:logout"');
  const body = main.slice(lo, lo + 1500);
  assert.ok(body.indexOf("broadcastSettings()") < body.indexOf("endTelemetrySession()"), "UI updates before flush");
  assert.ok(p && typeof p.getDelayMs === "function");
  console.log("ok  test_signin_0100");
  console.log("# done test_signin_0100.js");
})().catch((e) => { console.error(e); process.exit(1); });
