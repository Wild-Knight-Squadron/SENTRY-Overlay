// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.99: device-code sign-in fallback + single-window handoff UI.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const D = require("../src/main/device-login");
const NavcomLogin = require("../src/main/navcom-login");
const Handoff = require("../src/main/linux-auth-handoff");

const api = "https://sentry.wildknightsquadron.com/";
const POLL = "p".repeat(43);

assert.strictEqual(D.deviceStartUrl(api), "https://sentry.wildknightsquadron.com/api/v1/auth/device/start");
assert.strictEqual(D.devicePollUrl(api), "https://sentry.wildknightsquadron.com/api/v1/auth/device/poll");

// Only https navcom.ai verification links are shown.
assert.strictEqual(D.safeVerificationUrl("https://navcom.ai/device"), "https://navcom.ai/device");
for (const bad of ["http://navcom.ai/device", "https://evil.example/device", "https://navcom.ai.evil.example/x",
  "https://user@navcom.ai/device", "https://navcom.ai:8443/device", "javascript:alert(1)", "", null]) {
  assert.strictEqual(D.safeVerificationUrl(bad), "", String(bad));
}
assert.strictEqual(D.displayUrl("https://navcom.ai/device"), "navcom.ai/device");
assert.strictEqual(D.normalizeUserCode("bcdf ghjk"), "BCDF-GHJK");
assert.strictEqual(D.normalizeUserCode("BCDF-GHJ"), "");

// /device/start parsing
const good = D.parseDeviceStart(200, {
  poll: POLL, user_code: "BCDF-GHJK", verification_uri: "https://navcom.ai/device",
  verification_uri_complete: "https://navcom.ai/device?user_code=BCDF-GHJK", expires_in: 600, interval: 5,
});
assert.strictEqual(good.userCode, "BCDF-GHJK");
assert.strictEqual(good.verificationDisplay, "navcom.ai/device");
assert.strictEqual(good.interval, 5);
assert.strictEqual(good.expiresIn, 600);
assert.deepStrictEqual(D.parseDeviceStart(429, {}), { error: "rate_limited" });
assert.deepStrictEqual(D.parseDeviceStart(503, {}), { error: "transient" });
assert.deepStrictEqual(D.parseDeviceStart(200, { ...good, poll: POLL, user_code: "BCDF-GHJK", verification_uri: "https://evil.example/" }), { error: "failed" });
assert.deepStrictEqual(D.parseDeviceStart(200, { poll: "short", user_code: "BCDF-GHJK", verification_uri: "https://navcom.ai/device" }), { error: "failed" });
// Server cannot push the client below 5 s or code lifetime above 15 min.
const clamped = D.parseDeviceStart(200, { poll: POLL, user_code: "BCDFGHJK", verification_uri: "https://navcom.ai/device", interval: 0, expires_in: 99999 });
assert.strictEqual(clamped.interval, 5);
assert.strictEqual(clamped.expiresIn, 900);

// /device/poll classification
assert.deepStrictEqual(D.classifyDevicePoll(200, { status: "ok", pickup: "pk" }, 5), { state: "ok", pickup: "pk" });
assert.deepStrictEqual(D.classifyDevicePoll(202, { status: "pending", interval: 5 }, 5), { state: "pending", interval: 5 });
assert.deepStrictEqual(D.classifyDevicePoll(202, { status: "slow_down", interval: 5 }, 5), { state: "pending", interval: 10 });
assert.deepStrictEqual(D.classifyDevicePoll(202, { status: "slow_down", interval: 99 }, 25), { state: "pending", interval: 30 });
assert.deepStrictEqual(D.classifyDevicePoll(403, { status: "denied" }, 5), { state: "denied" });
assert.deepStrictEqual(D.classifyDevicePoll(410, { status: "expired" }, 5), { state: "expired" });
assert.deepStrictEqual(D.classifyDevicePoll(429, {}, 5), { state: "pending", interval: 10 });
assert.deepStrictEqual(D.classifyDevicePoll(502, null, 5), { state: "pending", interval: 5 });
assert.deepStrictEqual(D.classifyDevicePoll(400, { status: "error" }, 5), { state: "error" });
assert.deepStrictEqual(D.classifyDevicePoll(200, { status: "ok" }, 5), { state: "error" });
for (const s of ["starting", "pending", "ok", "denied", "expired", "rate_limited", "unavailable", "x"]) {
  assert.ok(D.deviceStatusText(s).length > 5);
}

function fakeFetch(script, calls) {
  return async (url, init) => {
    calls.push({ url, init });
    const next = script.shift();
    if (next instanceof Error) throw next;
    return { status: next[0], json: async () => next[1] };
  };
}

(async () => {
  // start: POSTs to sentry-api and returns the parsed code
  {
    const calls = [];
    const r = await D.startDeviceLogin(api, fakeFetch([[200, {
      poll: POLL, user_code: "BCDF-GHJK", verification_uri: "https://navcom.ai/device", expires_in: 600, interval: 5,
    }]], calls));
    assert.strictEqual(r.userCode, "BCDF-GHJK");
    assert.strictEqual(calls[0].init.method, "POST");
    assert.ok(calls[0].url.endsWith("/api/v1/auth/device/start"));
    const down = await D.startDeviceLogin(api, fakeFetch([new Error("offline")], []));
    assert.deepStrictEqual(down, { error: "unavailable" });
  }

  // poll: pending -> slow_down -> 502 -> network error -> ok, honoring interval
  {
    const calls = [];
    const sleeps = [];
    let t = 0;
    const poller = D.createDevicePoller({
      apiBase: api, poll: POLL, interval: 5, expiresIn: 600,
      fetchImpl: fakeFetch([
        [202, { status: "pending", interval: 5 }],
        [202, { status: "slow_down", interval: 10 }],
        [502, null],
        new Error("reset"),
        [200, { status: "ok", pickup: "pick-1" }],
      ], calls),
      sleep: async (ms) => { sleeps.push(ms); t += ms; },
      now: () => t,
    });
    const r = await poller.start();
    assert.deepStrictEqual(r, { state: "ok", pickup: "pick-1" });
    assert.deepStrictEqual(sleeps, [5000, 5000, 10000, 10000, 10000]);
    assert.strictEqual(calls.length, 5);
    assert.deepStrictEqual(JSON.parse(calls[0].init.body), { poll: POLL });
    assert.ok(calls.every((c) => c.url.endsWith("/api/v1/auth/device/poll")));
  }

  // poll: denied / expired are terminal; lifetime is enforced client side too
  {
    const p1 = D.createDevicePoller({ apiBase: api, poll: POLL, fetchImpl: fakeFetch([[403, { status: "denied" }]], []), sleep: async () => {} });
    assert.deepStrictEqual(await p1.start(), { state: "denied" });
    let t = 0;
    const many = Array.from({ length: 500 }, () => [202, { status: "pending", interval: 5 }]);
    const p2 = D.createDevicePoller({
      apiBase: api, poll: POLL, interval: 5, expiresIn: 60, fetchImpl: fakeFetch(many, []),
      sleep: async (ms) => { t += ms; }, now: () => t,
    });
    assert.deepStrictEqual(await p2.start(), { state: "expired" });
    assert.ok(t >= 60000 && t <= 70000);
    const bad = D.createDevicePoller({ apiBase: api, poll: "x", fetchImpl: fakeFetch([], []), sleep: async () => {} });
    assert.deepStrictEqual(await bad.start(), { state: "error" });
  }

  // cancel stops a real-timer poll promptly
  {
    const p = D.createDevicePoller({ apiBase: api, poll: POLL, interval: 30, fetchImpl: fakeFetch([], []) });
    const run = p.start();
    setTimeout(() => p.stop(), 20);
    const started = Date.now();
    assert.deepStrictEqual(await run, { state: "cancelled" });
    assert.ok(Date.now() - started < 2000);
  }

  // UI: continue page offers the code fallback; preload renders with textContent only
  const html = NavcomLogin.continueInBrowserHtml();
  for (const id of ["linux-login-open", "linux-login-cancel", "linux-login-device", "linux-login-device-box",
    "linux-login-device-url", "linux-login-device-code", "linux-login-device-status", "linux-login-error"]) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.ok(!/<script/i.test(html));
  const preload = fs.readFileSync(path.join(__dirname, "../src/main/linux-login-preload.js"), "utf8");
  assert.ok(preload.includes("linux-login:device"));
  assert.ok(!/innerHTML/.test(preload));
  const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.ok(mainJs.includes('require("./device-login")'));
  assert.ok(mainJs.includes('ipcMain.on("linux-login:device", ipcDevice)'));
  assert.ok(mainJs.includes('removeListener("linux-login:device", ipcDevice)'));
  assert.ok(!/overlayLogs\.push\([^)]*(poll|pickup)\b[^)]*\$\{/.test(mainJs), "never log poll token or pickup");

  // Loopback success page: static, says you can close the tab, reflects nothing
  const ok = Handoff.loopbackSuccessHtml();
  assert.ok(/You're signed in/.test(ok));
  assert.ok(/You can close this tab/.test(ok));
  assert.ok(!/<script/i.test(ok));

  // Browser handoff still opens the system browser at sentry-api /oauth/login (old servers keep working)
  const u = new URL(Handoff.overlayHandoffLoginUrl(api, "h", "c", 45678));
  assert.strictEqual(u.pathname, "/oauth/login");
  assert.strictEqual(u.searchParams.get("client"), "overlay");
  assert.strictEqual(NavcomLogin.prefersBrowserHandoff("win32"), true);
  assert.strictEqual(NavcomLogin.prefersBrowserHandoff("linux"), true);

  console.log("device login tests passed");
  console.log("# done test_device_login.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
