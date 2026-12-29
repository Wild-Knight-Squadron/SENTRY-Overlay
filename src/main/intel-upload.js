// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Intel-stream batch POST used by main.js (0.1.133).
 *
 * Kept out of main.js so unit tests can drive the real acquire → re-check →
 * send path with a fake clock and a stubbed fetch, without loading Electron.
 */

const { laneForPath } = require("./api-backoff");
const { isRetryableStatus, isClientErrorStatus } = require("./host-limiter");
const IntelGate = require("./intel-gate");

const BATCH_PATH = "/api/v1/overlay/intel-stream/events/batch";

function shouldClearSession(usedToken, currentToken) {
  return String(usedToken || "") === String(currentToken || "");
}

/** ACK fields live on results[i] for /events/batch; top-level is still accepted. */
function maybeRefreshParsepack(ack, parsepackClient) {
  if (!parsepackClient || !ack || typeof ack !== "object") return false;
  const rows = Array.isArray(ack.results)
    ? ack.results.filter((row) => row && typeof row === "object")
    : [ack];
  const current = typeof parsepackClient.currentHashId === "function"
    ? String(parsepackClient.currentHashId() || "")
    : "";
  let refresh = false;
  for (const row of rows) {
    const stale = Boolean(row.parsepack_stale);
    const remote = String(row.parsepack_hashId || row.parsepack_hashid || "");
    if (stale || (remote && remote !== current)) {
      refresh = true;
      break;
    }
  }
  if (refresh && typeof parsepackClient.refresh === "function") {
    try { parsepackClient.refresh().catch(() => {}); } catch { /* ignore */ }
  }
  return refresh;
}

function recordUploadResult(deps, lane, status, retryAfter, headers) {
  const lanes = deps && deps.lanes;
  const limiter = deps && deps.limiter;
  const code = Number(status) || 0;
  const success = code >= 200 && code < 400;
  const retryable = isRetryableStatus(code);
  if (!success && !retryable) return;
  if (lanes && typeof lanes.note === "function") {
    try { lanes.note(lane, code, retryAfter); } catch { /* ignore */ }
  }
  if (limiter && typeof limiter.noteResult === "function") {
    try { limiter.noteResult(code, headers); } catch { /* ignore */ }
  }
}

/**
 * Acquire a host slot, re-check Intel sharing, then POST /events/batch.
 * `usedToken` is the bearer actually sent (or the empty token that blocked send).
 */
async function intelUploadFetch(items, deps) {
  const d = deps && typeof deps === "object" ? deps : {};
  const getSettings = typeof d.getSettings === "function" ? d.getSettings : () => d.settings || {};
  const limiter = d.limiter;
  const lanes = d.lanes;
  const fetchFn = d.fetchFn || fetch;
  if (!IntelGate.intelSharingOn(getSettings())) {
    return { ok: false, drop: true, skipped: "sharing-off" };
  }
  const origin = String(getSettings().apiBase || "").replace(/\/+$/, "");
  if (!origin) return { ok: false, status: 0 };
  const lane = laneForPath(BATCH_PATH, "POST");
  if (lanes && typeof lanes.canSend === "function" && !lanes.canSend(lane)) {
    return { ok: false, status: 429, backoff: true };
  }
  const expectedToken = d.usedToken != null ? String(d.usedToken) : "";
  const slot = limiter && typeof limiter.acquire === "function" ? await limiter.acquire() : true;
  if (!slot) return { ok: false, status: 429, backoff: true };
  try {
    const s = getSettings();
    if (!IntelGate.intelSharingOn(s)) {
      return { ok: false, drop: true, skipped: "sharing-off" };
    }
    const token = String(s.sessionToken || "");
    if (!token) return { ok: false, status: 401, drop: true, usedToken: token };
    if (typeof d.accountHeld === "function" && d.accountHeld()) {
      return { ok: false, skipped: "account-hold", hold: true, usedToken: expectedToken || token };
    }
    if (d.sendEpoch != null && typeof d.getEpoch === "function" && d.getEpoch() !== d.sendEpoch) {
      return { ok: false, drop: true, skipped: "stale-epoch", usedToken: expectedToken || token };
    }
    // Token at send differs from the token this batch's epoch was bound to:
    // only send if the account is confirmed the same; otherwise requeue.
    if (expectedToken && token !== expectedToken) {
      const confirmed = typeof d.sameAccountConfirmed === "function"
        ? d.sameAccountConfirmed(token)
        : false;
      if (!confirmed) {
        return { ok: false, skipped: "token-unconfirmed", hold: true, usedToken: expectedToken };
      }
    }
    // Same account (epoch unchanged) with a new token: send with the current
    // token. A different account, logout, or sharing-off bumps the epoch.
    if (lanes && typeof lanes.canSend === "function" && !lanes.canSend(lane)) {
      return { ok: false, status: 429, backoff: true };
    }
    const overlayVersion = d.overlayVersion || "";
    const parsepackHashId = typeof d.parsepackHashId === "function" ? d.parsepackHashId() : d.parsepackHashId;
    const body = {
      items: (items || []).map((item) => ({
        shard_id: item.shard_id,
        client_now: new Date().toISOString(),
        overlay_version: overlayVersion,
        parsepack_hashId: parsepackHashId,
        events: item.events,
      })),
    };
    let res;
    if (lanes && typeof lanes.begin === "function") lanes.begin(lane);
    try {
      const timeoutFn = (d.AbortSignal && d.AbortSignal.timeout)
        || (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout.bind(AbortSignal)
          : null);
      res = await fetchFn(`${origin}${BATCH_PATH}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
        },
        cache: "no-store",
        body: JSON.stringify(body),
        signal: timeoutFn ? timeoutFn(15000) : undefined,
      });
    } catch {
      recordUploadResult(d, lane, 0, "", "");
      return { ok: false, status: 0, usedToken: token };
    } finally {
      if (lanes && typeof lanes.end === "function") lanes.end(lane);
    }
    let retryAfter = "";
    try { retryAfter = String(res.headers.get("retry-after") || ""); } catch { retryAfter = ""; }
    const status = Number(res.status) || 0;
    try {
      if (lanes && typeof lanes.noteBudget === "function") lanes.noteBudget(res.headers);
    } catch { /* ignore */ }
    recordUploadResult(d, lane, status, retryAfter, res.headers);
    const json = await res.json().catch(() => ({}));
    if (status === 401) return { ok: false, status, drop: true, body: json, usedToken: token };
    if (status === 403) return { ok: false, status, pause: true, body: json, usedToken: token };
    if (isClientErrorStatus(status)) return { ok: false, status, drop: false, body: json, usedToken: token };
    if (!res.ok) return { ok: false, status, retryAfter, body: json, usedToken: token };
    return { ok: true, status, body: json, usedToken: token };
  } finally {
    if (limiter && typeof limiter.release === "function") limiter.release();
  }
}

module.exports = {
  BATCH_PATH,
  intelUploadFetch,
  maybeRefreshParsepack,
  shouldClearSession,
  recordUploadResult,
};
