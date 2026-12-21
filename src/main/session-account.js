// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Bind Overlay intel identity to GET /api/v1/auth/me (0.1.133).
 *
 * A reply is applied only to the token it was fetched with. Failed lookups
 * retry on a jittered backoff (30 s, doubling to 10 min, honouring
 * Retry-After) through the shared host limiter. Electron-free so unit tests
 * can drive the races without loading the app.
 */
const IntelGate = require("./intel-gate");
const { parseRetryAfter } = require("./outbound-queue");

const AUTH_RETRY_MIN_MS = 30 * 1000;
const AUTH_RETRY_MAX_MS = 10 * 60 * 1000;
const BIND_FETCH_MS = 15 * 1000;
const BIND_FETCH_MAX_MS = 60 * 1000;

function bindFetchMs(attempt) {
  const n = Math.max(0, Number(attempt) || 0);
  return Math.min(BIND_FETCH_MAX_MS, BIND_FETCH_MS * (2 ** n));
}

function meBody(me) {
  return Boolean(me && typeof me === "object" && Object.keys(me).length);
}

function tokensMatch(a, b) {
  return String(a || "") === String(b || "");
}

function authRetryWaitMs(attempt, retryAfterMs, random) {
  const n = Math.max(1, Number(attempt) || 1);
  const exp = Math.min(AUTH_RETRY_MAX_MS, AUTH_RETRY_MIN_MS * (2 ** (n - 1)));
  const rand = typeof random === "function" ? random : Math.random;
  const r = Math.max(0, Math.min(1, Number(rand()) || 0));
  let delay = Math.round(exp * r);
  if (delay < AUTH_RETRY_MIN_MS) delay = AUTH_RETRY_MIN_MS;
  delay = Math.min(AUTH_RETRY_MAX_MS, delay);
  const ra = Number(retryAfterMs);
  if (Number.isFinite(ra) && ra > 0) delay = Math.max(delay, ra);
  return Math.min(AUTH_RETRY_MAX_MS, delay);
}

function retryAfterMsFromRes(res, nowMs) {
  if (!res || !res.headers) return 0;
  let raw = "";
  try {
    raw = typeof res.headers.get === "function"
      ? String(res.headers.get("retry-after") || "")
      : String(res.headers["retry-after"] || "");
  } catch {
    raw = "";
  }
  const ms = parseRetryAfter(raw, nowMs);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/**
 * Apply a who-am-I body only if `usedToken` is still the current session.
 * Never logs the token or the id.
 */
function applySessionAccount(me, usedToken, ctx) {
  const c = ctx && typeof ctx === "object" ? ctx : {};
  const current = String((typeof c.getToken === "function" && c.getToken()) || "");
  if (!tokensMatch(usedToken, current)) return { applied: false, ignored: "token-changed" };
  if (!current) return { applied: false, ignored: "signed-out" };
  const id = IntelGate.accountIdFromMe(me);
  if (!id) {
    if (typeof c.noteSession === "function") c.noteSession(current);
    return { applied: false, held: true };
  }
  if (typeof c.setAccountId === "function") c.setAccountId(id);
  if (typeof c.noteSession === "function") c.noteSession(current, id);
  if (typeof c.save === "function") c.save();
  return { applied: true, id };
}

/** Restore: bind a persisted id for comparison, then hold until /auth/me. */
function bindRestoredIdentity(noteSession, token, persistedId) {
  const id = IntelGate.normalizeAccountId(persistedId);
  if (typeof noteSession !== "function") return id;
  if (id) noteSession(token, id);
  if (token) noteSession(token);
  else noteSession("");
  return id;
}

function createAccountBinder(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const getToken = typeof o.getToken === "function" ? o.getToken : () => "";
  const setAccountId = o.setAccountId;
  const noteSession = o.noteSession;
  const save = o.save;
  const fetchMe = o.fetchMe;
  const limiter = o.limiter;
  const now = typeof o.now === "function" ? o.now : Date.now;
  const setTimeoutFn = typeof o.setTimeout === "function" ? o.setTimeout : setTimeout;
  const clearTimeoutFn = typeof o.clearTimeout === "function" ? o.clearTimeout : clearTimeout;
  const random = typeof o.random === "function" ? o.random : Math.random;
  const onPaused = o.onPaused;
  const sharingOn = typeof o.sharingOn === "function" ? o.sharingOn : () => true;

  let timer = null;
  let attempt = 0;
  let retryToken = "";
  let retryDueAt = 0;
  let paused = false;
  const busyTokens = [];

  function beginLookup(token) {
    busyTokens.push(String(token || ""));
  }

  function endLookup(token) {
    const want = String(token || "");
    for (let i = busyTokens.length - 1; i >= 0; i -= 1) {
      if (tokensMatch(busyTokens[i], want)) {
        busyTokens.splice(i, 1);
        return;
      }
    }
  }

  function busyForRetry() {
    return Boolean(retryToken) && busyTokens.some((t) => tokensMatch(t, retryToken));
  }

  function noteBindResult(status, headers) {
    const st = Number(status) || 0;
    // 2xx must not clear a server-directed limiter block. Only failures inform it.
    if (st >= 200 && st < 300) return;
    if (!limiter || typeof limiter.noteResult !== "function") return;
    try { limiter.noteResult(st, headers || ""); } catch { /* ignore */ }
  }

  function fetchMs() {
    return Number(o.fetchTimeoutMs) > 0 ? Number(o.fetchTimeoutMs) : bindFetchMs(attempt);
  }

  function fetchMeTimed(used) {
    if (typeof fetchMe !== "function") return Promise.reject(new Error("no fetchMe"));
    const ms = fetchMs();
    let timerId;
    return Promise.race([
      fetchMe(used, { timeoutMs: ms }),
      new Promise((_, reject) => {
        timerId = setTimeoutFn(() => reject(new Error("account-check timeout")), ms);
      }),
    ]).finally(() => {
      if (timerId) try { clearTimeoutFn(timerId); } catch { /* ignore */ }
    });
  }

  function setPaused(next) {
    const on = Boolean(next);
    if (paused === on) return;
    paused = on;
    if (typeof onPaused === "function") {
      try { onPaused(on); } catch { /* ignore */ }
    }
  }

  function cancelRetry() {
    if (timer) {
 try { clearTimeoutFn(timer); } catch { /* ignore */ }
      timer = null;
    }
    attempt = 0;
    retryToken = "";
    retryDueAt = 0;
    setPaused(false);
  }

  function ctx() {
    return { getToken, setAccountId, noteSession, save };
  }

  function scheduleRetry(token, retryAfterMs) {
    const used = String(token || "");
    if (!used || !tokensMatch(used, getToken())) {
      if (retryToken && tokensMatch(retryToken, used)) cancelRetry();
      return 0;
    }
    retryToken = used;
    if (!sharingOn()) {
      if (timer) {
 try { clearTimeoutFn(timer); } catch { /* ignore */ }
        timer = null;
      }
      setPaused(false);
      return 0;
    }
    setPaused(true);
    attempt += 1;
    const wait = authRetryWaitMs(attempt, retryAfterMs, random);
    retryDueAt = now() + wait;
    if (timer) {
 try { clearTimeoutFn(timer); } catch { /* ignore */ }
    }
    timer = setTimeoutFn(() => {
      timer = null;
      retryDueAt = 0;
      return retryNow().catch(() => {});
    }, wait);
    return wait;
  }

  function noteSharing(on) {
    if (!on) {
      if (timer) {
 try { clearTimeoutFn(timer); } catch { /* ignore */ }
        timer = null;
      }
      setPaused(false);
      return;
    }
    // A toggle must not start a second /auth/me while one is in flight
    // for the same retry token, and must not ignore Retry-After.
    // An older token still in flight must not drop the new session's retry.
    if (busyForRetry()) {
      setPaused(true);
      return;
    }
    if (retryToken && tokensMatch(retryToken, getToken()) && !timer) {
      setPaused(true);
      let wait = retryDueAt > 0 ? retryDueAt - now() : 0;
      if (retryDueAt <= 0) wait = authRetryWaitMs(Math.max(1, attempt), 0, random);
      if (wait < 0) wait = 0;
      timer = setTimeoutFn(() => {
        timer = null;
        retryDueAt = 0;
        return retryNow().catch(() => {});
      }, wait);
    }
  }

  async function retryNow() {
    const used = retryToken || String(getToken() || "");
    if (!used || !tokensMatch(used, getToken())) {
      if (retryToken && tokensMatch(retryToken, used)) cancelRetry();
      return { applied: false, ignored: "token-changed" };
    }
    if (!sharingOn()) {
      setPaused(false);
      return { applied: false, held: true };
    }
    const slot = limiter && typeof limiter.acquire === "function"
      ? await limiter.acquire()
      : true;
    if (!slot) {
      scheduleRetry(used);
      return { applied: false, held: true };
    }
    try {
      if (!tokensMatch(used, getToken())) {
        if (retryToken && tokensMatch(retryToken, used)) cancelRetry();
        return { applied: false, ignored: "token-changed" };
      }
      return await bind(used);
    } finally {
      if (limiter && typeof limiter.release === "function") limiter.release();
    }
  }

  async function bind(token) {
    const used = String(token || getToken() || "");
    if (!used) {
      cancelRetry();
      if (typeof noteSession === "function") noteSession("");
      return { applied: false, ignored: "signed-out" };
    }
    if (!tokensMatch(used, getToken())) {
      return { applied: false, ignored: "token-changed" };
    }
    if (retryToken && !tokensMatch(retryToken, used)) cancelRetry();
    if (typeof noteSession === "function") noteSession(used);
    if (typeof fetchMe !== "function") {
      scheduleRetry(used);
      return { applied: false, held: true };
    }
    beginLookup(used);
    let result;
    try {
      try {
        result = await fetchMeTimed(used);
        const st = result ? Number(result.status) || 0 : 0;
        if (st >= 200 && st < 300 && !meBody(result && result.me)) {
          noteBindResult(0, "");
          scheduleRetry(used);
          return { applied: false, held: true };
        }
        noteBindResult(st, result && result.res && result.res.headers);
      } catch {
        noteBindResult(0, "");
        scheduleRetry(used);
        return { applied: false, held: true };
      }
    } finally {
      endLookup(used);
    }
    if (!tokensMatch(used, getToken())) return { applied: false, ignored: "token-changed" };
    const me = result && result.me;
    const status = result ? Number(result.status) || 0 : 0;
    if (status === 401 || (me && me.authenticated === false)) {
      if (!retryToken || tokensMatch(retryToken, used)) cancelRetry();
      return { applied: false, unauthorized: true, usedToken: used };
    }
    if (!(result && result.ok) || !me) {
      const ra = result && result.retryAfterMs != null
        ? result.retryAfterMs
        : retryAfterMsFromRes(result && result.res, now());
      scheduleRetry(used, ra);
      return { applied: false, held: true };
    }
    const applied = applySessionAccount(me, used, ctx());
    if (applied.applied) cancelRetry();
    else if (applied.held) scheduleRetry(used);
    return applied;
  }

  return {
    apply: (me, usedToken) => applySessionAccount(me, usedToken, ctx()),
    bind,
    cancelRetry,
    scheduleRetry,
    noteSharing,
    paused: () => paused,
    retryToken: () => retryToken,
    hasTimer: () => timer != null,
    inFlight: () => busyTokens.length > 0,
    retryDueAt: () => retryDueAt,
  };
}

module.exports = {
  applySessionAccount,
  bindRestoredIdentity,
  createAccountBinder,
  tokensMatch,
  authRetryWaitMs,
  retryAfterMsFromRes,
  AUTH_RETRY_MIN_MS,
  AUTH_RETRY_MAX_MS,
  BIND_FETCH_MS,
  BIND_FETCH_MAX_MS,
  bindFetchMs,
  meBody,
};
