// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
/**
 * Intel upload queue (split from intel-gate.js, / SPLIT-07A, plan
 * seam C12 of ). This module owns createIntelUploader and its
 * queue/backoff/scheduling/batching helpers. The pure event shaping and
 * fingerprint code stays in intel-gate.js; this module requires it for the
 * gate checks and fingerprint helpers, and intel-gate.js re-exports
 * createIntelUploader so every existing caller keeps importing intel-gate.
 *
 * Move-only: exported names, call signatures and behavior are unchanged.
 * Electron-free so node can unit-test it (scripts/test_intel_upload_throttle.js).
 */
const crypto = require("crypto");
// intel-gate.js re-exports createIntelUploader from this module, so the two
// files form a require cycle. Resolve the gate helpers lazily so whichever
// module loads first works: by the time any uploader method runs, the gate's
// hoisted function declarations are fully evaluated.
const gate = () => require("./intel-gate");

/** Never dropped when the queue is over its soft cap (upload throttle). */
const KEEP_UPLOAD_KINDS = new Set([
  "associate", "unmap", "kill", "death", "vehicle-destruction", "mission-member",
]);
/** Oldest of these are dropped first when the queue is over its soft cap. */
const DROP_FIRST_KINDS = new Set(["player", "ship", "ship-nearby", "location"]);

const MAX_BATCH_ITEMS = 50; // per-batch item cap
const MAX_EVENTS_PER_ITEM = 80; // SENTRY-API intel_stream.MAX_BATCH
/** SENTRY-API intel_stream.PER_BATCH_KIND_CAP — per item, extras are skipped. */
const PER_ITEM_KIND_CAP = Object.freeze({
  "ship-nearby": 40,
  kill: 20,
  "vehicle-destruction": 20,
  "mission-member": 20,
});
const DEFAULT_MAX_PENDING = 400;
const DEFAULT_MAX_KEEP = 2000;
const DEFAULT_FLUSH_MS = 250;
const SENT_FP_CAP = 2000;
const ID_BY_FP_CAP = 4000;
const DEFAULT_MAX_QUEUE_BYTES = 512 * 1024;
const EVENT_ID_MAX = 40;
const CLIENT_ERROR_MAX_MS = 30 * 1000;
const STALE_AUTH_PAUSE_MS = 1000;

function newEventId() {
  if (typeof crypto.randomUUID === "function") return String(crypto.randomUUID()).slice(0, EVENT_ID_MAX);
  return crypto.randomBytes(16).toString("hex").slice(0, EVENT_ID_MAX);
}

function sizeOfEvent(ev) {
  try { return JSON.stringify(ev).length; } catch { return 256; }
}

function resultOk(result) {
  if (result === true) return true;
  if (!result || typeof result !== "object") return false;
  if (result.ok === true) return true;
  if (result.ok === false) return false;
  // intelStreamFetch historically returned the JSON body (or null).
  if (result.status == null) return true;
  const status = Number(result.status);
  return Number.isFinite(status) && status >= 200 && status < 300;
}

function classifyUploadResult(result, sharingOn) {
  if (!sharingOn) return "drop-all";
  if (result && result.skipped === "sharing-off") return "drop-all";
  const status = Number(result && result.status);
  if (status === 401) return "auth";
  if (status === 403) return "pause";
  if (result && result.drop === true) return "drop-all";
  if (resultOk(result)) return "ok";
  if (status === 408 || status === 429 || status === 0 || (status >= 500 && status <= 599)) return "retry";
  if (Number.isFinite(status) && status >= 400 && status < 500) return "drop-batch";
  return "retry";
}

function eventKind(ev) {
  return String((ev && (ev.type || ev.event_kind || ev.kind)) || "").toLowerCase();
}

function isKeepUpload(ev) {
  return KEEP_UPLOAD_KINDS.has(eventKind(ev));
}

function eventsFromUploadBody(body) {
  if (!body || typeof body !== "object") return [];
  if (Array.isArray(body.items)) {
    return body.items.flatMap((item) => (item && Array.isArray(item.events) ? item.events : []));
  }
  return Array.isArray(body.events) ? body.events : [];
}

/**
 * Queues first-hand intel and posts it through POST /events/batch.
 * Every entry point re-checks the gate; turning sharing off drops the queue.
 * Startup / reconnect / shard change only kick the pacer — they never dump
 * the whole backlog as one burst of POSTs.
 */
function createIntelUploader(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const getSettings = o.getSettings;
  const getShard = o.getShard;
  const normalizeBatch = o.normalizeBatch;
  const post = o.post;
  const onBatch = o.onBatch;
  const onAuthLoss = o.onAuthLoss;
  const onDropBatch = o.onDropBatch;
  const cap = Number(o.maxPending) > 0 ? Number(o.maxPending) : DEFAULT_MAX_PENDING;
  const maxKeep = Number(o.maxKeep) > 0 ? Number(o.maxKeep) : DEFAULT_MAX_KEEP;
  const maxBatchItems = Number(o.maxBatchItems) > 0 ? Number(o.maxBatchItems) : MAX_BATCH_ITEMS;
  const maxEventsPerItem = Number(o.maxEventsPerItem) > 0 ? Number(o.maxEventsPerItem) : MAX_EVENTS_PER_ITEM;
  const flushMs = Number(o.flushMs) >= 0 ? Number(o.flushMs) : DEFAULT_FLUSH_MS;
  const maxQueueBytes = Number(o.maxQueueBytes) > 0 ? Number(o.maxQueueBytes) : DEFAULT_MAX_QUEUE_BYTES;
  const now = typeof o.now === "function" ? o.now : Date.now;
  const setTimeoutFn = typeof o.setTimeout === "function" ? o.setTimeout : setTimeout;
  const clearTimeoutFn = typeof o.clearTimeout === "function" ? o.clearTimeout : clearTimeout;
  const limiter = o.limiter && typeof o.limiter === "object" ? o.limiter : null;
  const getBackoffMs = typeof o.getBackoffMs === "function"
    ? o.getBackoffMs
    : () => (limiter && typeof limiter.waitMs === "function" ? limiter.waitMs() : 0);
  const eager = o.eager === true;

  let pending = [];
  let queueBytes = 0;
  const sentFp = new Map();
  const idByFp = new Map();
  const inflightFp = new Map();
  let inflight = false;
  let timer = null;
  let closed = false;
  let paused = false;
  // Bound after restore / sign-in, not at module build (settings are still empty then).
  // Identity is the /auth/me account id, never the session token.
  let lastAccount = "";
  let epochToken = "";
  let authEpoch = 0;
  let accountHold = false;
  let heldForToken = "";
  let clientFailures = 0;
  let clientBlockedUntil = 0;
  let sendEpoch = 0;

  function settings() {
    return (typeof getSettings === "function" && getSettings()) || {};
  }

  function currentShard() {
    return typeof getShard === "function" ? String(getShard() || "") : "";
  }

  function rememberSent(fp) {
    sentFp.set(fp, now());
    while (sentFp.size > SENT_FP_CAP) {
      const first = sentFp.keys().next().value;
      sentFp.delete(first);
    }
  }

  function alreadyQueued(fp) {
    return pending.some((row) => row.fp === fp);
  }

  function forgetFp(fp) {
    if (fp) idByFp.delete(fp);
  }

  function rememberId(fp, eventId) {
    if (!fp) return;
    if (idByFp.has(fp)) idByFp.delete(fp);
    idByFp.set(fp, eventId);
    while (idByFp.size > ID_BY_FP_CAP) {
      const first = idByFp.keys().next().value;
      idByFp.delete(first);
    }
  }

  function addRow(row) {
    pending.push(row);
    queueBytes += row.bytes || 0;
  }

  function takeFront() {
    const row = pending.shift();
    if (row) queueBytes = Math.max(0, queueBytes - (row.bytes || 0));
    return row;
  }

  function dropAt(index) {
    if (index < 0 || index >= pending.length) return;
    const row = pending[index];
    if (row) {
      queueBytes = Math.max(0, queueBytes - (row.bytes || 0));
      forgetFp(row.fp);
    }
    pending.splice(index, 1);
  }

  function findDroppableIndex() {
    let firstOther = -1;
    for (let i = 0; i < pending.length; i += 1) {
      const kind = eventKind(pending[i].ev);
      if (DROP_FIRST_KINDS.has(kind)) return i;
      if (firstOther < 0 && !isKeepUpload(pending[i].ev)) firstOther = i;
    }
    return firstOther;
  }

  function enforceCap() {
    while (pending.length > cap) {
      const idx = findDroppableIndex();
      if (idx < 0) break;
      dropAt(idx);
    }
    while (queueBytes > maxQueueBytes) {
      const idx = findDroppableIndex();
      if (idx < 0) break;
      dropAt(idx);
    }
    while (pending.length > maxKeep) forgetFp((takeFront() || {}).fp);
    while (queueBytes > maxQueueBytes && pending.length) forgetFp((takeFront() || {}).fp);
  }

  function resetClientError() {
    clientFailures = 0;
    clientBlockedUntil = 0;
  }

  function clientWaitMs() {
    return Math.max(0, clientBlockedUntil - now());
  }

  function extendClientPause(ms) {
    const wait = Math.max(0, Number(ms) || 0);
    if (!wait) return clientWaitMs();
    clientBlockedUntil = Math.max(clientBlockedUntil, now() + wait);
    return clientWaitMs();
  }

  function noteClientError() {
    clientFailures += 1;
    const exp = Math.min(CLIENT_ERROR_MAX_MS, 1000 * (2 ** (clientFailures - 1)));
    return extendClientPause(exp);
  }

  function dropAll() {
    pending = [];
    queueBytes = 0;
    paused = false;
    idByFp.clear();
    resetClientError();
    authEpoch += 1;
  }

  function noteSession(token, account) {
    const rawToken = token == null ? String(settings().sessionToken || "") : String(token || "");
    const hasToken = Boolean(rawToken);
    const next = arguments.length < 2 ? "" : gate().normalizeAccountId(account);
    const queued = pending.length > 0 || inflight || inflightFp.size > 0;
    if (!hasToken) {
      if (lastAccount || queued) dropAll();
      lastAccount = "";
      accountHold = false;
      heldForToken = "";
      epochToken = "";
      return authEpoch;
    }
    // Token present but no account id yet: hold sends. Keep lastAccount and
    // the queue until /auth/me resolves. Drop only when the resolved id is a
    // different account. Events queued during the very first lookup stay if
    // that lookup resolves for the same session token.
    if (!next) {
      accountHold = true;
      if (!heldForToken) heldForToken = rawToken;
      epochToken = rawToken;
      return authEpoch;
    }
    const sameFirstSession = !lastAccount && Boolean(heldForToken) && heldForToken === rawToken;
    if (next !== lastAccount && lastAccount) {
      dropAll();
    } else if (next !== lastAccount && !lastAccount && queued && !sameFirstSession) {
      dropAll();
    }
    lastAccount = next;
    accountHold = false;
    heldForToken = "";
    epochToken = rawToken;
    return authEpoch;
  }

  function sameAccountConfirmed(currentToken) {
    const cur = currentToken != null ? String(currentToken || "") : String((settings().sessionToken) || "");
    return !accountHold && Boolean(lastAccount) && Boolean(epochToken) && epochToken === cur;
  }

  function pruneFresh() {
    const clock = now();
    const keep = [];
    let bytes = 0;
    for (const row of pending) {
      if (!gate().isFreshForSharing(row.ev, clock)) {
        forgetFp(row.fp);
        continue;
      }
      keep.push(row);
      bytes += row.bytes || 0;
    }
    pending = keep;
    queueBytes = bytes;
  }

  function enqueue(events, source) {
    const clock = now();
    pruneFresh();
    const incoming = gate().freshForSharing(gate().firstHandOnly(events), clock);
    const shardNow = currentShard();
    for (const ev of incoming) {
      const proto = {
        ...ev,
        source: source || (ev && ev.source) || "gamelog",
      };
      const fp = gate().fingerprintIntelEvent(proto);
      if (sentFp.has(fp) || alreadyQueued(fp) || inflightFp.has(fp)) continue;
      const eventId = String(idByFp.get(fp) || proto.event_id || proto.eventId || newEventId()).slice(0, EVENT_ID_MAX);
      rememberId(fp, eventId);
      const wrapped = { ...proto, event_id: eventId };
      addRow({
        ev: wrapped,
        fp,
        shard: String(wrapped.shardId || wrapped.shard_id || shardNow || ""),
        bytes: sizeOfEvent(wrapped),
      });
    }
    enforceCap();
  }

  function canSendNow() {
    const s = settings();
    if (accountHold) return false;
    if (!gate().intelSharingOn(s) || paused || clientWaitMs() > 0) return false;
    if (!pending.length) return false;
    const shardId = currentShard();
    const hasManual = pending.some((row) => gate().isManual(row.ev));
    if (!shardId && !(Boolean(s.gameLogEnabled) || hasManual)) return false;
    return true;
  }

  function takeBatch() {
    const items = [];
    const taken = [];
    while (pending.length && items.length < maxBatchItems) {
      const head = pending[0];
      const shard = String(head.shard || currentShard() || "unknown") || "unknown";
      const chunk = [];
      const kindCounts = {};
      while (pending.length && chunk.length < maxEventsPerItem) {
        const next = pending[0];
        const nextShard = String(next.shard || currentShard() || "unknown") || "unknown";
        if (nextShard !== shard) break;
        const kind = eventKind(next.ev);
        const cap = Number(PER_ITEM_KIND_CAP[kind]);
        if (Number.isFinite(cap) && cap > 0 && (kindCounts[kind] || 0) >= cap) break;
        const row = takeFront();
        chunk.push(row);
        if (row && row.fp) inflightFp.set(row.fp, row.ev && row.ev.event_id);
        if (Number.isFinite(cap) && cap > 0) kindCounts[kind] = (kindCounts[kind] || 0) + 1;
      }
      if (!chunk.length) break;
      const raw = chunk.map((row) => row.ev);
      const batch = typeof normalizeBatch === "function"
        ? normalizeBatch(raw, { source: (raw[0] && raw[0].source) || "gamelog", shardId: shard })
        : raw;
      taken.push(...chunk);
      if (batch && batch.length) items.push({ shard_id: shard, events: batch });
    }
    return { items, taken };
  }

  function clearTimer() {
    if (!timer) return;
    try { clearTimeoutFn(timer); } catch { /* ignore */ }
    timer = null;
  }

  function schedule(delayMs) {
    if (closed || timer || inflight) return;
    const wait = Math.max(0, Number(delayMs) || 0);
    timer = setTimeoutFn(() => {
      timer = null;
      Promise.resolve(flush()).catch(() => {});
    }, wait);
  }

  function uploadPauseMs() {
    return Math.max(Number(getBackoffMs()) || 0, clientWaitMs());
  }

  function paceDelay() {
    return Math.max(flushMs, uploadPauseMs());
  }

  function requeueTaken(rows) {
    if (!gate().intelSharingOn(settings())) {
      dropAll();
      return;
    }
    for (const row of rows) {
      queueBytes += row.bytes || 0;
      if (row && row.fp && row.ev && row.ev.event_id) rememberId(row.fp, row.ev.event_id);
    }
    pending = rows.concat(pending);
    enforceCap();
  }

  function releaseInflight(rows) {
    for (const row of rows || []) {
      if (row && row.fp) inflightFp.delete(row.fp);
    }
  }

  function finishSend(taken, result) {
    releaseInflight(taken);
    const sharing = gate().intelSharingOn(settings());
    const kind = classifyUploadResult(result, sharing);
    const staleEpoch = sendEpoch !== authEpoch;
    if (staleEpoch && kind !== "ok") {
      for (const row of taken || []) forgetFp(row && row.fp);
      inflight = false;
      if (!eager && pending.length && gate().intelSharingOn(settings()) && !paused) schedule(paceDelay());
      return result;
    }
    if (kind === "ok") {
      resetClientError();
      for (const row of taken) {
        rememberSent(row.fp);
        forgetFp(row.fp);
      }
      if (!staleEpoch) {
        const flat = (taken || []).map((row) => row.ev);
        if (typeof onBatch === "function" && flat.length) {
          try { onBatch(flat); } catch { /* ignore */ }
        }
      }
    } else if (kind === "auth") {
      const used = String((result && result.usedToken) || "");
      const current = String((settings().sessionToken) || "");
      if (used !== current) {
        if (sharing && sendEpoch === authEpoch) {
          requeueTaken(taken);
          extendClientPause(STALE_AUTH_PAUSE_MS);
        } else {
          dropAll();
        }
      } else {
        dropAll();
        if (typeof onAuthLoss === "function") {
          try { onAuthLoss(result); } catch { /* ignore */ }
        }
      }
    } else if (kind === "drop-all") {
      dropAll();
    } else if (kind === "drop-batch") {
      for (const row of taken || []) forgetFp(row && row.fp);
      noteClientError();
      if (typeof onDropBatch === "function") {
        try { onDropBatch(taken.length, result && result.status); } catch { /* ignore */ }
      }
    } else if (kind === "pause") {
      paused = true;
      requeueTaken(taken);
    } else if (sharing) {
      requeueTaken(taken);
    } else {
      dropAll();
    }
    inflight = false;
    if (!eager && pending.length && gate().intelSharingOn(settings()) && !paused) schedule(paceDelay());
    return result;
  }

  function flush() {
    if (inflight || closed) return null;
    if (!gate().intelSharingOn(settings())) {
      dropAll();
      return null;
    }
    pruneFresh();
    if (!canSendNow()) {
      if (!eager && pending.length) schedule(paceDelay());
      return null;
    }
    const backoff = uploadPauseMs();
    if (backoff > 0) {
      if (!eager) schedule(backoff);
      return null;
    }
    sendEpoch = authEpoch;
    inflight = true;
    clearTimer();
    if (!gate().intelSharingOn(settings())) {
      dropAll();
      inflight = false;
      return null;
    }
    const { items, taken } = takeBatch();
    if (!items.length) {
      inflight = false;
      if (pending.length) schedule(paceDelay());
      return null;
    }
    if (!gate().intelSharingOn(settings())) {
      dropAll();
      inflight = false;
      return null;
    }
    if (typeof post !== "function") {
      return finishSend(taken, { ok: false, status: 0 });
    }
    let result;
    try {
      result = post({
        items,
        sendEpoch,
        usedToken: String(settings().sessionToken || ""),
      });
    } catch {
      return finishSend(taken, { ok: false, status: 0 });
    }
    if (result && typeof result.then === "function") {
      return result.then(
        (value) => finishSend(taken, value),
        () => finishSend(taken, { ok: false, status: 0 }),
      );
    }
    return finishSend(taken, result);
  }

  function forward(events, source) {
    if (!gate().intelSharingOn(settings())) {
      dropAll();
      return null;
    }
    enqueue(events, source);
    if (!canSendNow()) return null;
    if (eager) return flush();
    if (!inflight && !timer) schedule(0);
    return null;
  }

  function flushPending() {
    if (!gate().intelSharingOn(settings())) {
      dropAll();
      return null;
    }
    if (!pending.length) return null;
    if (eager) return flush();
    if (!inflight && !timer) schedule(0);
    return null;
  }

  function close() {
    closed = true;
    clearTimer();
  }

  return {
    forward,
    flush,
    flushPending,
    dropAll,
    noteSession,
    close,
    pendingCount: () => pending.length,
    paused: () => paused,
    clientWaitMs,
    idMapSize: () => idByFp.size,
    epoch: () => authEpoch,
    accountId: () => lastAccount,
    accountHeld: () => accountHold,
    sameAccountConfirmed,
  };
}

module.exports = {
  createIntelUploader,
  KEEP_UPLOAD_KINDS, DROP_FIRST_KINDS, MAX_BATCH_ITEMS, MAX_EVENTS_PER_ITEM,
  PER_ITEM_KIND_CAP, ID_BY_FP_CAP, STALE_AUTH_PAUSE_MS,
  newEventId, classifyUploadResult, eventsFromUploadBody,
};
