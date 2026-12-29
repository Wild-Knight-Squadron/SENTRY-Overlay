// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Device-code sign-in fallback (0.1.99,, RFC 8628 style).
 *
 * For when the browser on this PC can't finish sign-in (locked-down browser,
 * no default browser, Discord only signed in on a phone). Overlay asks
 * sentry-api for a short code (POST /api/v1/auth/device/start), shows the code
 * and the navcom.ai address, and polls POST /api/v1/auth/device/poll with an
 * opaque poll token. sentry-api brokers NAVCOM-ID's device grant; all security
 * checks (code lifetime, single use, rate limits, brute-force lockout, flagged
 * accounts) are server side. On success the poll returns a one-time pickup
 * that the existing pickup path redeems. Poll token and pickup stay in memory
 * only; never log them.
 */

const DEVICE_MIN_INTERVAL_S = 5;
const DEVICE_MAX_INTERVAL_S = 30;
const DEVICE_MAX_LIFETIME_S = 900;
const POLL_RE = /^[A-Za-z0-9_-]{32,64}$/;
const USER_CODE_RE = /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/;
const VERIFY_HOSTS = ["navcom.ai"];

function apiRoot(apiBase) {
  return String(apiBase || "").replace(/\/+$/, "");
}

function deviceStartUrl(apiBase) {
  return `${apiRoot(apiBase)}/api/v1/auth/device/start`;
}

function devicePollUrl(apiBase) {
  return `${apiRoot(apiBase)}/api/v1/auth/device/poll`;
}

function clampInt(value, lo, hi, dflt) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(lo, Math.min(hi, n));
}

/** Only show https navcom.ai addresses (never a server-supplied arbitrary link). */
function safeVerificationUrl(value) {
  try {
    const u = new URL(String(value || ""));
    if (u.protocol !== "https:") return "";
    if (!VERIFY_HOSTS.includes(u.hostname.toLowerCase())) return "";
    if (u.username || u.password || (u.port && u.port !== "443")) return "";
    return u.href;
  } catch {
    return "";
  }
}

/** "https://navcom.ai/device" -> "navcom.ai/device" for display. */
function displayUrl(value) {
  const safe = safeVerificationUrl(value);
  if (!safe) return "";
  const u = new URL(safe);
  return `${u.hostname}${u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "")}`;
}

function normalizeUserCode(value) {
  const raw = String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (raw.length !== 8) return "";
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** Validate the /device/start response. Returns null when unusable. */
function parseDeviceStart(httpStatus, body) {
  const status = Number(httpStatus) || 0;
  const data = body && typeof body === "object" ? body : null;
  if (status === 429) return { error: "rate_limited" };
  if (status === 0 || status === 499 || (status >= 500 && status <= 599)) return { error: "transient" };
  if (status !== 200 || !data) return { error: "failed" };
  const poll = String(data.poll || "");
  const userCode = normalizeUserCode(data.user_code);
  const verify = safeVerificationUrl(data.verification_uri);
  if (!POLL_RE.test(poll) || !userCode || !USER_CODE_RE.test(userCode) || !verify) return { error: "failed" };
  const complete = safeVerificationUrl(data.verification_uri_complete);
  return {
    poll,
    userCode,
    verificationUri: verify,
    verificationDisplay: displayUrl(verify),
    verificationUriComplete: complete,
    expiresIn: clampInt(data.expires_in, 60, DEVICE_MAX_LIFETIME_S, 600),
    interval: clampInt(data.interval, DEVICE_MIN_INTERVAL_S, DEVICE_MAX_INTERVAL_S, DEVICE_MIN_INTERVAL_S),
  };
}

/**
 * Classify one /device/poll response.
 * pending / slow_down keep polling (slow_down widens the interval);
 * ok carries the pickup; denied / expired / error are terminal.
 * 429 and 5xx (API deploys) are transient, like the browser handoff.
 */
function classifyDevicePoll(httpStatus, body, currentInterval) {
  const status = Number(httpStatus) || 0;
  const data = body && typeof body === "object" ? body : {};
  const cur = clampInt(currentInterval, DEVICE_MIN_INTERVAL_S, DEVICE_MAX_INTERVAL_S, DEVICE_MIN_INTERVAL_S);
  const serverInterval = clampInt(data.interval, DEVICE_MIN_INTERVAL_S, DEVICE_MAX_INTERVAL_S, cur);
  if (status === 200 && data.status === "ok" && data.pickup) {
    return { state: "ok", pickup: String(data.pickup) };
  }
  if (status === 202) {
    if (data.status === "slow_down") {
      return { state: "pending", interval: Math.min(DEVICE_MAX_INTERVAL_S, Math.max(serverInterval, cur + 5)) };
    }
    return { state: "pending", interval: Math.max(serverInterval, cur) };
  }
  if (status === 403) return { state: "denied" };
  if (status === 410) return { state: "expired" };
  if (status === 429) return { state: "pending", interval: Math.min(DEVICE_MAX_INTERVAL_S, cur + 5) };
  if (status === 0 || (status >= 500 && status <= 599)) return { state: "pending", interval: cur };
  return { state: "error" };
}

function deviceStatusText(state) {
  switch (state) {
    case "starting": return "Getting a code…";
    case "pending": return "Waiting for you to approve on the other device…";
    case "ok": return "Approved. Signing in…";
    case "denied": return "Sign-in was declined or this account can't sign in.";
    case "expired": return "The code expired. Get a new code to try again.";
    case "rate_limited": return "Too many codes requested. Wait a few minutes and try again.";
    case "unavailable": return "Code sign-in is not available right now. Try again soon.";
    default: return "Code sign-in failed. Get a new code to try again.";
  }
}

async function readJson(res) {
  try {
    return res && typeof res.json === "function" ? await res.json() : null;
  } catch {
    return null;
  }
}

/** Start errors worth retrying quietly (network, 429, 5xx/499). 0.1.100. */
function isTransientStartError(err) {
  return err === "unavailable" || err === "rate_limited" || err === "transient";
}

/**
 * startDeviceLogin with quiet retries/backoff on transient errors. Gives up
 * (returns the last error) only after maxAttempts or when stopped().
 */
async function startDeviceLoginWithRetry(apiBase, fetchImpl, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const max = Number(o.maxAttempts) || 6;
  const sleep = typeof o.sleep === "function" ? o.sleep : (ms) => new Promise((r) => setTimeout(r, ms));
  const stopped = typeof o.stopped === "function" ? o.stopped : () => false;
  let delay = Number(o.baseDelayMs) || 1000;
  let last = { error: "unavailable" };
  for (let i = 0; i < max; i += 1) {
    if (stopped()) return { error: "cancelled" };
    last = await startDeviceLogin(apiBase, fetchImpl);
    if (!last || !last.error || !isTransientStartError(last.error)) return last;
    if (i + 1 < max) {
      await sleep(delay);
      delay = Math.min(15000, delay * 2);
    }
  }
  return last;
}

async function startDeviceLogin(apiBase, fetchImpl) {
  try {
    const res = await fetchImpl(deviceStartUrl(apiBase), {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: "{}",
    });
    return parseDeviceStart(res && res.status, await readJson(res));
  } catch {
    return { error: "unavailable" };
  }
}

/**
 * Poll until ok / denied / expired / error / cancelled, respecting the
 * server interval and the code lifetime. `sleep` and `now` are injectable for
 * tests. Resolves { state, pickup? }.
 */
function createDevicePoller(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const fetchImpl = o.fetchImpl;
  const url = o.url || devicePollUrl(o.apiBase);
  const poll = String(o.poll || "");
  const nowFn = typeof o.now === "function" ? o.now : Date.now;
  const lifetimeMs = clampInt(o.expiresIn, 60, DEVICE_MAX_LIFETIME_S, 600) * 1000;
  let interval = clampInt(o.interval, DEVICE_MIN_INTERVAL_S, DEVICE_MAX_INTERVAL_S, DEVICE_MIN_INTERVAL_S);
  let stopped = false;
  let wake = null;
  const sleep = typeof o.sleep === "function"
    ? o.sleep
    : (ms) => new Promise((resolve) => {
      const t = setTimeout(() => { wake = null; resolve(); }, ms);
      wake = () => { clearTimeout(t); wake = null; resolve(); };
    });

  async function once() {
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ poll }),
      });
      return classifyDevicePoll(res && res.status, await readJson(res), interval);
    } catch {
      return { state: "pending", interval };
    }
  }

  async function run() {
    if (!POLL_RE.test(poll)) return { state: "error" };
    const startedAt = nowFn();
    for (;;) {
      await sleep(interval * 1000);
      if (stopped) return { state: "cancelled" };
      if (nowFn() - startedAt >= lifetimeMs) return { state: "expired" };
      const r = await once();
      if (stopped) return { state: "cancelled" };
      if (r.state !== "pending") return r;
      interval = r.interval || interval;
      if (typeof o.onPending === "function") o.onPending(interval);
    }
  }

  return {
    start: run,
    stop: () => {
      stopped = true;
      if (typeof wake === "function") wake();
    },
    getInterval: () => interval,
  };
}

module.exports = {
  DEVICE_MAX_INTERVAL_S,
  DEVICE_MIN_INTERVAL_S,
  classifyDevicePoll,
  createDevicePoller,
  devicePollUrl,
  deviceStartUrl,
  deviceStatusText,
  displayUrl,
  normalizeUserCode,
  parseDeviceStart,
  safeVerificationUrl,
  isTransientStartError,
  startDeviceLogin,
  startDeviceLoginWithRetry,
};
