// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Linux NAVCOM-ID sign-in (0.1.92+).
 *
 * Overlay never loads sentry-api / navcom.ai / Discord in an Electron
 * window on Linux. Sign-in click generates a handoff pair, listens on
 * 127.0.0.1:<ephemeral>, and opens the same sentry-api Overlay login URL
 * in the system browser with `handoff`, `hc`, and `port`.
 *
 * sentry-api stores hc = sha256(secret) and later redirects the browser
 * to `http://127.0.0.1:<port>/done?handoff=<id>&code=<one-time code>`.
 * Overlay redeems via POST /api/v1/auth/handoff {handoff, secret, code}
 * (202 pending / 200 ok+pickup / 403). The loopback code proves the browser
 * that finished sign-in is on this machine; servers that predate
 * it ignore the extra field. The pickup is then redeemed by the existing /oauth/done pickup
 * path. Secret stays in memory only — never log secret, pickup, or tokens.
 */

const crypto = require("crypto");
const http = require("http");

const HANDOFF_BYTES = 32;
const HANDOFF_TIMEOUT_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 2000;
const POLL_BACKOFF_MAX_MS = 15000;

/** Next poll delay after a 429: honour Retry-After, else double (0.1.100). */
function backoffDelayMs(currentMs, retryAfter, baseMs) {
  const base = Number(baseMs) || POLL_INTERVAL_MS;
  const ra = Number.parseFloat(retryAfter);
  if (Number.isFinite(ra) && ra > 0) return Math.min(POLL_BACKOFF_MAX_MS, Math.max(base, Math.round(ra * 1000)));
  return Math.min(POLL_BACKOFF_MAX_MS, Math.max(base, (Number(currentMs) || base) * 2));
}
const LOOPBACK_HOST = "127.0.0.1";
const LOOPBACK_PATH = "/done";
const LOOPBACK_SUCCESS_TEXT = "You're signed in to SENTRY Overlay. You can close this tab.";

function randomBase64Url(bytes) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest("hex");
}

function isBase64UrlNoPad(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value);
}

function createHandoffPair() {
  const handoff = randomBase64Url(HANDOFF_BYTES);
  const secret = randomBase64Url(HANDOFF_BYTES);
  const hc = sha256Hex(secret);
  return { handoff, secret, hc };
}

function overlayHandoffLoginUrl(apiBase, handoff, hc, port) {
  const base = String(apiBase || "").replace(/\/+$/, "");
  const url = new URL(`${base}/oauth/login`);
  url.searchParams.set("client", "overlay");
  url.searchParams.set("handoff", String(handoff || ""));
  url.searchParams.set("hc", String(hc || ""));
  url.searchParams.set("port", String(port));
  return url.href;
}

function handoffPollUrl(apiBase) {
  return `${String(apiBase || "").replace(/\/+$/, "")}/api/v1/auth/handoff`;
}

function loopbackSuccessHtml() {
  // Static page, no script, nothing reflected from the request.
  return "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\">"
    + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
    + "<title>Signed in to SENTRY Overlay</title></head>"
    + "<body style=\"background:#0d1b2a;color:#9fb3c8;font:16px/1.5 sans-serif;margin:0;padding:48px 28px;text-align:center\">"
    + "<div style=\"font-size:40px;color:#7fd1a8\">&#10003;</div>"
    + "<h1 style=\"color:#e8eef5;font-size:22px;margin:8px 0 12px\">You're signed in</h1>"
    + `<p>${LOOPBACK_SUCCESS_TEXT}</p>`
    + "</body></html>";
}

function sendLoopback(res, status, html) {
  if (!res || res.headersSent || res.writableEnded) return;
  try {
    res.writeHead(status, {
      "Content-Type": status === 200 ? "text/html; charset=utf-8" : "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(status === 200 ? html : "");
  } catch {
    try { res.end(); } catch { /* ignore */ }
  }
}

function loopbackRequestUrl(req) {
  const raw = String((req && req.url) || "");
  try {
    return new URL(raw, `http://${LOOPBACK_HOST}`);
  } catch {
    return null;
  }
}

function isLoopbackHost(req) {
  const hostHeader = String((req && req.headers && req.headers.host) || "");
  const host = hostHeader.split(":")[0].toLowerCase();
  return !host || host === LOOPBACK_HOST || host === "localhost";
}

/**
 * Only GET /done?handoff=<id> with a matching id is 200. Everything else is 404.
 * The loopback URL never carries pickup.
 */
function handleLoopbackRequest(req, res, handoff) {
  if (!req || String(req.method || "").toUpperCase() !== "GET" || !isLoopbackHost(req)) {
    sendLoopback(res, 404, "");
    return "not-found";
  }
  const url = loopbackRequestUrl(req);
  if (!url || url.pathname !== LOOPBACK_PATH) {
    sendLoopback(res, 404, "");
    return "not-found";
  }
  const got = String(url.searchParams.get("handoff") || "");
  if (!got || got !== String(handoff || "")) {
    sendLoopback(res, 404, "");
    return "mismatch";
  }
  sendLoopback(res, 200, loopbackSuccessHtml());
  return "done";
}

const LOOPBACK_CODE_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** One-time code from a matched /done request ("" when absent or malformed). */
function loopbackCodeFrom(req) {
  const url = loopbackRequestUrl(req);
  const code = url ? String(url.searchParams.get("code") || "") : "";
  return LOOPBACK_CODE_RE.test(code) ? code : "";
}

function createLoopbackHandler(handoff, onMatch) {
  let matched = false;
  return (req, res) => {
    const result = handleLoopbackRequest(req, res, handoff);
    if (result === "done" && !matched) {
      matched = true;
      if (typeof onMatch === "function") onMatch(loopbackCodeFrom(req));
    }
    return result;
  };
}

function closeHttpServer(server) {
  return new Promise((resolve) => {
    if (!server) return resolve();
    try {
      server.close(() => resolve());
      // Drop browser keep-alive sockets so the listener goes away immediately.
      if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    } catch {
      resolve();
    }
  });
}

function startLoopbackServer(opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const handoff = options.handoff;
  const onMatch = options.onMatch;
  return new Promise((resolve, reject) => {
    const handler = createLoopbackHandler(handoff, onMatch);
    const server = http.createServer(handler);
    const finish = (err) => {
      server.removeListener("error", finish);
      if (err) reject(err);
    };
    server.once("error", finish);
    server.listen(0, LOOPBACK_HOST, () => {
      server.removeListener("error", finish);
      const addr = server.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      resolve({
        server,
        port,
        host: LOOPBACK_HOST,
        close: () => closeHttpServer(server),
      });
    });
  });
}

function createPollState() {
  return {
    status: "idle",
    pickup: "",
    error: "",
    redeeming: false,
    pollNow: false,
  };
}

function classifyHandoffPollResponse(httpStatus, body) {
  const status = Number(httpStatus) || 0;
  const data = body && typeof body === "object" ? body : null;
  if (status === 202) return { state: "pending" };
  if (status === 200 && data && data.status === "ok" && data.pickup) {
    return { state: "ok", pickup: String(data.pickup) };
  }
  if (status === 403) return { state: "error", error: "handoff forbidden" };
  // Transient: rate limit (429) or server/proxy errors (5xx, e.g. during an
  // API deploy) keep polling until the 5-minute timeout instead of failing.
  if (status === 429 || (status >= 500 && status <= 599)) return { state: "pending" };
  return { state: "error", error: "handoff failed" };
}

function isTerminalPollStatus(status) {
  return status === "ok" || status === "error" || status === "cancelled" || status === "timeout";
}

/**
 * Pure poll state machine. Terminal states do not change.
 * Timeout clears any error (UI returns to idle without a failure toast).
 */
function applyHandoffPollEvent(state, event) {
  const current = state && typeof state === "object" ? state : createPollState();
  const ev = event && typeof event === "object" ? event : {};
  if (isTerminalPollStatus(current.status)) {
    return { ...current, pollNow: false };
  }
  if (ev.type === "cancel") {
    return { ...current, status: "cancelled", error: "", pollNow: false };
  }
  if (ev.type === "timeout") {
    return { ...current, status: "timeout", error: "", pollNow: false };
  }
  if (ev.type === "start") {
    return { ...current, status: "pending", error: "", pollNow: false };
  }
  if (ev.type === "loopback") {
    return { ...current, status: current.status === "idle" ? "pending" : current.status, pollNow: true };
  }
  if (ev.type === "response") {
    const classified = classifyHandoffPollResponse(ev.httpStatus, ev.body);
    if (classified.state === "pending") {
      return { ...current, status: "pending", pollNow: false };
    }
    if (classified.state === "ok") {
      if (current.redeeming || current.status === "ok") {
        return { ...current, pollNow: false };
      }
      return {
        ...current,
        status: "ok",
        pickup: classified.pickup,
        error: "",
        redeeming: true,
        pollNow: false,
      };
    }
    return {
      ...current,
      status: "error",
      error: classified.error || "handoff failed",
      pollNow: false,
    };
  }
  return current;
}

function createHandoffPoller(opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const fetchImpl = options.fetchImpl;
  const url = options.url || handoffPollUrl(options.apiBase);
  const intervalMs = options.intervalMs == null ? POLL_INTERVAL_MS : Number(options.intervalMs);
  const timeoutMs = options.timeoutMs == null ? HANDOFF_TIMEOUT_MS : Number(options.timeoutMs);
  const nowFn = typeof options.now === "function" ? options.now : Date.now;
  const handoff = options.handoff;
  const secret = options.secret;
  let code = "";

  let machine = createPollState();
  let stopped = false;
  let wake = null;
  let startedAt = 0;
  let running = null;
  let inFlight = false;
  let delayMs = intervalMs;

  function apply(event) {
    machine = applyHandoffPollEvent(machine, event);
    return machine;
  }

  function setCode(value) {
    const v = String(value || "");
    if (LOOPBACK_CODE_RE.test(v)) code = v;
  }

  function triggerImmediate() {
    apply({ type: "loopback" });
    if (typeof wake === "function") wake();
  }

  function stop(reason) {
    if (reason === "cancel") apply({ type: "cancel" });
    stopped = true;
    if (typeof wake === "function") wake();
  }

  async function pollOnce() {
    if (inFlight) return machine;
    inFlight = true;
    machine = { ...machine, pollNow: false };
    let httpStatus = 0;
    let body = null;
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(code ? { handoff, secret, code } : { handoff, secret }),
      });
      httpStatus = res && res.status;
      if (httpStatus === 429) {
        let ra = null;
        try { ra = res.headers && typeof res.headers.get === "function" ? res.headers.get("retry-after") : null; } catch { ra = null; }
        delayMs = backoffDelayMs(delayMs, ra, intervalMs);
      } else {
        delayMs = intervalMs;
      }
      try {
        body = res && typeof res.json === "function" ? await res.json() : null;
      } catch {
        body = null;
      }
    } catch {
      inFlight = false;
      return apply({ type: "response", httpStatus: 202, body: { status: "pending" } });
    }
    inFlight = false;
    return apply({ type: "response", httpStatus, body });
  }

  function waitForInterval() {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        wake = null;
        resolve("interval");
      }, delayMs);
      wake = () => {
        clearTimeout(timer);
        wake = null;
        resolve("trigger");
      };
    });
  }

  async function run() {
    if (running) return running;
    startedAt = nowFn();
    apply({ type: "start" });
    running = (async () => {
      while (!isTerminalPollStatus(machine.status)) {
        if (stopped) {
          apply({ type: "cancel" });
          return machine;
        }
        if (nowFn() - startedAt >= timeoutMs) {
          apply({ type: "timeout" });
          return machine;
        }
        const next = await pollOnce();
        if (isTerminalPollStatus(next.status)) return next;
        if (stopped) {
          apply({ type: "cancel" });
          return machine;
        }
        if (nowFn() - startedAt >= timeoutMs) {
          apply({ type: "timeout" });
          return machine;
        }
        if (machine.pollNow) continue;
        await waitForInterval();
      }
      return machine;
    })();
    return running;
  }

  return {
    start: run,
    setCode,
    triggerImmediate,
    stop,
    getState: () => machine,
    getDelayMs: () => delayMs,
  };
}

module.exports = {
  HANDOFF_BYTES,
  HANDOFF_TIMEOUT_MS,
  LOOPBACK_HOST,
  LOOPBACK_PATH,
  LOOPBACK_SUCCESS_TEXT,
  POLL_BACKOFF_MAX_MS,
  POLL_INTERVAL_MS,
  applyHandoffPollEvent,
  backoffDelayMs,
  classifyHandoffPollResponse,
  createHandoffPair,
  createHandoffPoller,
  createLoopbackHandler,
  createPollState,
  handleLoopbackRequest,
  handoffPollUrl,
  isBase64UrlNoPad,
  loopbackCodeFrom,
  loopbackSuccessHtml,
  overlayHandoffLoginUrl,
  sha256Hex,
  startLoopbackServer,
};
