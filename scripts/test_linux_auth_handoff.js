// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const crypto = require("crypto");
const http = require("http");
const fs = require("fs");
const path = require("path");

const Handoff = require("../src/main/linux-auth-handoff");

const api = "https://sentry.wildknightsquadron.com";

function mockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: "",
    headersSent: false,
    writableEnded: false,
    writeHead(code, headers) {
      this.statusCode = code;
      this.headers = headers || {};
      this.headersSent = true;
    },
    end(data) {
      this.body = data == null ? "" : String(data);
      this.writableEnded = true;
    },
  };
}

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        resolve({
          status: res.statusCode,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    }).on("error", reject);
  });
}

function request(url, method) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        resolve({
          status: res.statusCode,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

// --- handoff generation ---
const pair = Handoff.createHandoffPair();
assert.ok(Handoff.isBase64UrlNoPad(pair.handoff), "handoff is base64url");
assert.ok(Handoff.isBase64UrlNoPad(pair.secret), "secret is base64url");
assert.ok(!pair.handoff.includes("="), "handoff has no padding");
assert.ok(!pair.secret.includes("="), "secret has no padding");
assert.notStrictEqual(pair.handoff, pair.secret);
assert.strictEqual(Buffer.from(pair.handoff, "base64url").length, 32);
assert.strictEqual(Buffer.from(pair.secret, "base64url").length, 32);
assert.strictEqual(pair.hc.length, 64);
assert.ok(/^[0-9a-f]{64}$/.test(pair.hc), "hc is sha256 hex");
assert.strictEqual(
  pair.hc,
  crypto.createHash("sha256").update(pair.secret, "utf8").digest("hex")
);
assert.strictEqual(Handoff.sha256Hex(pair.secret), pair.hc);

const other = Handoff.createHandoffPair();
assert.notStrictEqual(other.handoff, pair.handoff);
assert.notStrictEqual(other.secret, pair.secret);

assert.strictEqual(
  Handoff.overlayHandoffLoginUrl(api + "/", "H1", "abc", 4321),
  `${api}/oauth/login?client=overlay&handoff=H1&hc=abc&port=4321`
);
assert.strictEqual(Handoff.handoffPollUrl(api + "/"), `${api}/api/v1/auth/handoff`);

// --- loopback handler ---
const hits = [];
const handler = Handoff.createLoopbackHandler("abc123", () => hits.push("match"));

const okRes = mockRes();
assert.strictEqual(handler({ method: "GET", url: "/done?handoff=abc123", headers: { host: "127.0.0.1:9" } }, okRes), "done");
assert.strictEqual(okRes.statusCode, 200);
assert.ok(okRes.body.includes("You're signed in to SENTRY Overlay. You can close this tab."));
assert.deepStrictEqual(hits, ["match"]);

const again = mockRes();
assert.strictEqual(handler({ method: "GET", url: "/done?handoff=abc123", headers: { host: "127.0.0.1" } }, again), "done");
assert.strictEqual(again.statusCode, 200);
assert.deepStrictEqual(hits, ["match"], "onMatch fires once");

const bad = mockRes();
assert.strictEqual(handler({ method: "GET", url: "/done?handoff=nope", headers: { host: "127.0.0.1" } }, bad), "mismatch");
assert.strictEqual(bad.statusCode, 404);

const missing = mockRes();
assert.strictEqual(handler({ method: "GET", url: "/done", headers: { host: "127.0.0.1" } }, missing), "mismatch");
assert.strictEqual(missing.statusCode, 404);

const otherPath = mockRes();
assert.strictEqual(handler({ method: "GET", url: "/oauth/done?pickup=x", headers: { host: "127.0.0.1" } }, otherPath), "not-found");
assert.strictEqual(otherPath.statusCode, 404);

const posted = mockRes();
assert.strictEqual(handler({ method: "POST", url: "/done?handoff=abc123", headers: { host: "127.0.0.1" } }, posted), "not-found");
assert.strictEqual(posted.statusCode, 404);

const remote = mockRes();
assert.strictEqual(handler({ method: "GET", url: "/done?handoff=abc123", headers: { host: "evil.example" } }, remote), "not-found");
assert.strictEqual(remote.statusCode, 404);

// --- loopback code ---
const codes = [];
const codeHandler = Handoff.createLoopbackHandler("abc123", (code) => codes.push(code));
codeHandler({ method: "GET", url: "/done?handoff=abc123&code=Loopback_Code-123456", headers: { host: "127.0.0.1" } }, mockRes());
assert.deepStrictEqual(codes, ["Loopback_Code-123456"]);
const badCodes = [];
const badCodeHandler = Handoff.createLoopbackHandler("abc123", (code) => badCodes.push(code));
badCodeHandler({ method: "GET", url: "/done?handoff=abc123&code=<script>", headers: { host: "127.0.0.1" } }, mockRes());
assert.deepStrictEqual(badCodes, [""], "malformed code is dropped, match still fires");

assert.ok(!Handoff.loopbackSuccessHtml().includes("pickup"));
assert.ok(!Handoff.handleLoopbackRequest.toString().includes("pickup"));

// --- live loopback server ---
(async () => {
  const loopHits = [];
  const loopback = await Handoff.startLoopbackServer({
    handoff: "live-id",
    onMatch: () => loopHits.push(1),
  });
  assert.ok(loopback.port > 0);
  const base = `http://127.0.0.1:${loopback.port}`;
  const success = await get(`${base}/done?handoff=live-id`);
  assert.strictEqual(success.status, 200);
  assert.ok(success.body.includes(Handoff.LOOPBACK_SUCCESS_TEXT));
  assert.deepStrictEqual(loopHits, [1]);

  const wrong = await get(`${base}/done?handoff=other`);
  assert.strictEqual(wrong.status, 404);

  const postedLive = await request(`${base}/done?handoff=live-id`, "POST");
  assert.strictEqual(postedLive.status, 404);

  const root = await get(`${base}/`);
  assert.strictEqual(root.status, 404);
  await loopback.close();

  // --- poll state machine (pure) ---
  let st = Handoff.createPollState();
  st = Handoff.applyHandoffPollEvent(st, { type: "start" });
  assert.strictEqual(st.status, "pending");

  st = Handoff.applyHandoffPollEvent(st, {
    type: "response",
    httpStatus: 202,
    body: { status: "pending" },
  });
  assert.strictEqual(st.status, "pending");

  st = Handoff.applyHandoffPollEvent(st, { type: "loopback" });
  assert.strictEqual(st.pollNow, true);

  st = Handoff.applyHandoffPollEvent(st, {
    type: "response",
    httpStatus: 200,
    body: { status: "ok", pickup: "pick-1" },
  });
  assert.strictEqual(st.status, "ok");
  assert.strictEqual(st.pickup, "pick-1");
  assert.strictEqual(st.redeeming, true);

  const ignored = Handoff.applyHandoffPollEvent(st, {
    type: "response",
    httpStatus: 200,
    body: { status: "ok", pickup: "pick-2" },
  });
  assert.strictEqual(ignored.pickup, "pick-1", "single redemption — later pickup ignored");
  assert.strictEqual(ignored.status, "ok");

  const forbidden = Handoff.applyHandoffPollEvent(
    Handoff.applyHandoffPollEvent(Handoff.createPollState(), { type: "start" }),
    { type: "response", httpStatus: 403, body: { status: "denied" } }
  );
  assert.strictEqual(forbidden.status, "error");
  assert.strictEqual(forbidden.error, "handoff forbidden");

  const otherErr = Handoff.applyHandoffPollEvent(
    Handoff.applyHandoffPollEvent(Handoff.createPollState(), { type: "start" }),
    { type: "response", httpStatus: 400, body: { error: "nope" } }
  );
  assert.strictEqual(otherErr.status, "error");

  for (const transient of [429, 500, 502, 503, 504]) {
    const t = Handoff.applyHandoffPollEvent(
      Handoff.applyHandoffPollEvent(Handoff.createPollState(), { type: "start" }),
      { type: "response", httpStatus: transient, body: null }
    );
    assert.strictEqual(t.status, "pending", `${transient} keeps polling`);
  }

  const timed = Handoff.applyHandoffPollEvent(
    { status: "pending", pickup: "", error: "stale", redeeming: false, pollNow: false },
    { type: "timeout" }
  );
  assert.strictEqual(timed.status, "timeout");
  assert.strictEqual(timed.error, "", "timeout clears errors");

  assert.strictEqual(
    Handoff.classifyHandoffPollResponse(202, { status: "pending" }).state,
    "pending"
  );
  assert.strictEqual(
    Handoff.classifyHandoffPollResponse(200, { status: "ok", pickup: "p" }).pickup,
    "p"
  );
  assert.strictEqual(Handoff.classifyHandoffPollResponse(403, {}).state, "error");
  assert.strictEqual(Handoff.classifyHandoffPollResponse(200, { status: "ok" }).state, "error");

  // --- poller with mock fetch ---
  const calls = [];
  const responses = [
    { status: 202, json: async () => ({ status: "pending" }) },
    { status: 202, json: async () => ({ status: "pending" }) },
    { status: 200, json: async () => ({ status: "ok", pickup: "from-poll" }) },
  ];
  const poller = Handoff.createHandoffPoller({
    apiBase: api,
    handoff: "h",
    secret: "s",
    intervalMs: 5,
    timeoutMs: 2000,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      assert.strictEqual(url, `${api}/api/v1/auth/handoff`);
      assert.strictEqual(init.method, "POST");
      assert.deepStrictEqual(JSON.parse(init.body), { handoff: "h", secret: "s" });
      return responses.shift() || { status: 202, json: async () => ({ status: "pending" }) };
    },
  });
  const polled = await poller.start();
  assert.strictEqual(polled.status, "ok");
  assert.strictEqual(polled.pickup, "from-poll");
  assert.strictEqual(calls.length, 3);

  // Poller sends the loopback code once known.
  const bodies = [];
  const codeResponses = [
    { status: 202, json: async () => ({ status: "pending" }) },
    { status: 200, json: async () => ({ status: "ok", pickup: "with-code" }) },
  ];
  const codePoller = Handoff.createHandoffPoller({
    apiBase: api, handoff: "h", secret: "s", intervalMs: 5, timeoutMs: 2000,
    fetchImpl: async (url, init) => {
      bodies.push(JSON.parse(init.body));
      if (bodies.length === 1) {
        codePoller.setCode("Loopback_Code-123456");
        codePoller.setCode("bad code!");  // ignored
      }
      return codeResponses.shift() || { status: 202, json: async () => ({ status: "pending" }) };
    },
  });
  const withCode = await codePoller.start();
  assert.strictEqual(withCode.status, "ok");
  assert.deepStrictEqual(bodies[0], { handoff: "h", secret: "s" });
  assert.deepStrictEqual(bodies[1], { handoff: "h", secret: "s", code: "Loopback_Code-123456" });

  const forbiddenCalls = [];
  const forbidPoller = Handoff.createHandoffPoller({
    apiBase: api,
    handoff: "h",
    secret: "s",
    intervalMs: 5,
    timeoutMs: 500,
    fetchImpl: async () => {
      forbiddenCalls.push(1);
      return { status: 403, json: async () => ({}) };
    },
  });
  const forbidResult = await forbidPoller.start();
  assert.strictEqual(forbidResult.status, "error");
  assert.strictEqual(forbidResult.error, "handoff forbidden");
  assert.strictEqual(forbiddenCalls.length, 1);

  let now = 0;
  const timeoutPoller = Handoff.createHandoffPoller({
    apiBase: api,
    handoff: "h",
    secret: "s",
    intervalMs: 1,
    timeoutMs: 20,
    now: () => now,
    fetchImpl: async () => {
      now += 15;
      return { status: 202, json: async () => ({ status: "pending" }) };
    },
  });
  const timedOut = await timeoutPoller.start();
  assert.strictEqual(timedOut.status, "timeout");
  assert.strictEqual(timedOut.error, "");

  let loopCalls = 0;
  const loopPoller = Handoff.createHandoffPoller({
    apiBase: api,
    handoff: "h",
    secret: "s",
    intervalMs: 200,
    timeoutMs: 2000,
    fetchImpl: async () => {
      loopCalls += 1;
      if (loopCalls === 1) {
        setTimeout(() => loopPoller.triggerImmediate(), 5);
        return { status: 202, json: async () => ({ status: "pending" }) };
      }
      return { status: 200, json: async () => ({ status: "ok", pickup: "from-loopback" }) };
    },
  });
  const looped = await loopPoller.start();
  assert.strictEqual(looped.status, "ok");
  assert.strictEqual(looped.pickup, "from-loopback");
  assert.ok(loopCalls >= 2, "loopback triggers an immediate poll");

  const cancelPoller = Handoff.createHandoffPoller({
    apiBase: api,
    handoff: "h",
    secret: "s",
    intervalMs: 50,
    timeoutMs: 2000,
    fetchImpl: async () => ({ status: 202, json: async () => ({ status: "pending" }) }),
  });
  const cancelP = cancelPoller.start();
  cancelPoller.stop("cancel");
  const cancelled = await cancelP;
  assert.strictEqual(cancelled.status, "cancelled");

  const src = fs.readFileSync(path.join(__dirname, "../src/main/linux-auth-handoff.js"), "utf8");
  assert.ok(!/overlayLogs|console\.log/.test(src), "handoff module never logs (secret stays in memory)");
  assert.ok(src.includes("never log secret, pickup, or tokens"));

  const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.ok(mainJs.includes("linux-auth-handoff"), "main uses linux handoff module");
  assert.ok(mainJs.includes("prefersBrowserHandoff"), "main gates Linux browser handoff");
  assert.ok(mainJs.includes("overlayHandoffLoginUrl"), "main opens sentry-api login with handoff");
  assert.ok(mainJs.includes("createHandoffPoller") || mainJs.includes("handoffPoll"), "main polls handoff");
  assert.ok(!mainJs.includes("openDiscordExternally"), "Linux Discord intercept removed");
  assert.ok(!mainJs.includes("linuxExternalDiscord"), "linuxExternalDiscord path removed");
  assert.ok(!/\$\{[^}]*\bsecret\b/.test(mainJs), "main never interpolates secret into strings");
  assert.ok(!/\$\{[^}]*\bpickup\b/.test(mainJs), "main never interpolates pickup into strings");

  console.log("linux auth handoff tests passed");
  console.log("# done test_linux_auth_handoff.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
