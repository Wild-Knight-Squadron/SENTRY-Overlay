// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
const crypto = require("crypto");
/**
 * Intel-sharing gate (0.1.98, 11:05 PM CT).
 *
 * Game.log-derived intel (other players' names and tags, nearby ships, the
 * player's places and quantum destinations, kills and ship destruction, and
 * every other parsepack-driven event) is collected and shown locally. It is
 * forwarded to SENTRY, and through SENTRY to other players, ONLY when the user
 * turned intel sharing on in the Overlay (settings.intelStreamEnabled, default
 * false) and is signed in. With sharing off nothing here leaves the PC.
 *
 * Electron-free so node can unit-test it (scripts/test_intel_gate.js).
 */
const MANUAL_KINDS = new Set(["associate", "unmap", "party-ship", "hostile"]);
// Rule ids added by parsepack 2026.10.10-1 and later intel rules.
const INTEL_RULE_PREFIX = "intel:";
const SHARED_ASSOC_POLL_CAP = 40;

function intelSharingOn(settings) {
  return Boolean(settings && settings.intelStreamEnabled === true && settings.sessionToken);
}

/** Parsepack rule-hit counts: intel:* rule ids only leave the PC with sharing on. */
function filterHitsForSharing(hits, settings) {
  const out = {};
  if (!hits || typeof hits !== "object") return out;
  const share = intelSharingOn(settings);
  for (const [rid, n] of Object.entries(hits)) {
    if (!share && String(rid).startsWith(INTEL_RULE_PREFIX)) continue;
    out[rid] = n;
  }
  return out;
}

/**
 * 0.1.119 hard rule (no re-sharing): only first-hand data leaves the PC, i.e.
 * your Game.log, your name reader and your own manual actions. Anything that
 * arrived from another user (intel stream) is dropped here, whatever path it
 * took. SENTRY rejects such uploads as well.
 */
function isReceived(ev) {
  if (!ev || typeof ev !== "object") return false;
  const src = String(ev.source || "").toLowerCase();
  const via = String(ev.via || "").toLowerCase();
  return src === "intel-stream" || via.startsWith("intel-stream") || Boolean(ev.senderHandle) || ev.shared === true;
}

function firstHandOnly(events) {
  return Array.from(events || []).filter((ev) => !isReceived(ev));
}

/**
 * 0.1.124: an entry is only forwarded or shared while its own log timestamp is
 * at most 20 minutes old. History read in the background (ev.history) and any
 * entry without a usable timestamp are local context only.
 */
const SHARE_MAX_AGE_MS = 20 * 60 * 1000;
function eventTimeMs(ev) {
  if (!ev || typeof ev !== "object") return NaN;
  const t = Number(ev.logTs != null ? ev.logTs : ev.ts);
  return Number.isFinite(t) && t > 0 ? t : NaN;
}
function isFreshForSharing(ev, now) {
  if (!ev || typeof ev !== "object") return false;
  // History and archived logs are local context only, whatever their time.
  if (ev.archive === true || ev.history === true) return false;
  const t = eventTimeMs(ev);
  // Game.log entries always carry their log time. Live items without one
  // (reader, manual marks) are happening now; history without one never goes.
  if (!Number.isFinite(t)) return ev.history !== true;
  const clock = Number(now) || Date.now();
  return clock - t <= SHARE_MAX_AGE_MS;
}
function freshForSharing(events, now) {
  const clock = Number(now) || Date.now();
  return Array.from(events || []).filter((ev) => isFreshForSharing(ev, clock));
}

/**
 * mission-member events carry a game id. Before upload, name it
 * from the existing geid/name map (lookup(geid) -> handle or ""); otherwise the
 * game id is sent on its own. Returns new objects; the input is not changed.
 */
function resolveMissionMembers(events, lookup) {
  return Array.from(events || []).map((ev) => {
    if (!ev || ev.type !== "mission-member" || ev.handle || typeof lookup !== "function") return ev;
    const name = String(lookup(ev.playerGEID) || "").trim();
    return name ? { ...ev, handle: name } : ev;
  });
}

function isManual(ev) {
  return MANUAL_KINDS.has(String((ev && ev.type) || ""));
}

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

function extraField(row, extra, camel, snake) {
  if (row[camel] != null && row[camel] !== "") return String(row[camel]);
  if (row[snake] != null && row[snake] !== "") return String(row[snake]);
  if (extra[camel] != null && extra[camel] !== "") return String(extra[camel]);
  if (extra[snake] != null && extra[snake] !== "") return String(extra[snake]);
  return "";
}

function hashSourceLine(line) {
  try {
    return crypto.createHash("sha256").update(String(line)).digest("hex").slice(0, 16);
  } catch {
    return String(line).slice(0, 16);
  }
}

/** Identifies one source occurrence so two kills/destructions in the same ms stay distinct. */
function fingerprintIntelEvent(ev) {
  const row = ev && typeof ev === "object" ? ev : {};
  const extra = row.extra && typeof row.extra === "object" ? row.extra : {};
  const kind = eventKind(row);
  const sourceLine = String(row.sourceLine || row.line || "");
  const identity = {
    k: kind,
    h: String(row.handle || ""),
    e: String(row.entityId || row.entity_id || row.shipId || row.player_geid || row.playerGEID || ""),
    t: String(row.logTs || row.ts || row.observed_at || ""),
    v: String(row.via || ""),
    a: String(row.action || extra.action || ""),
    l: String(row.location || row.zone || ""),
    s: String(row.shipClass || row.ship_class || row.className || ""),
    victim: extraField(row, extra, "victim", "victim"),
    victimGeid: extraField(row, extra, "victimGEID", "victim_geid"),
    killer: extraField(row, extra, "killer", "killer"),
    killerGeid: extraField(row, extra, "killerGEID", "killer_geid"),
    weapon: extraField(row, extra, "weapon", "weapon"),
    vehicleId: extraField(row, extra, "vehicleId", "vehicle_id"),
    vehicle: extraField(row, extra, "vehicle", "vehicle"),
    fromLevel: extraField(row, extra, "fromLevel", "from_level"),
    toLevel: extraField(row, extra, "toLevel", "to_level"),
    driver: extraField(row, extra, "driver", "driver"),
    causer: extraField(row, extra, "causer", "causer"),
    cause: extraField(row, extra, "cause", "cause"),
    damageType: extraField(row, extra, "damageType", "damage_type"),
  };
  if (sourceLine) {
    identity.src = hashSourceLine(sourceLine);
    identity.si = String(row.sourceIndex != null ? row.sourceIndex : 0);
  }
  try {
    return JSON.stringify(identity);
  } catch {
    return `${kind}|${identity.h}|${identity.t}|${identity.victim}|${identity.vehicleId}|${identity.src || ""}|${identity.si || ""}`;
  }
}

function eventsFromUploadBody(body) {
  if (!body || typeof body !== "object") return [];
  if (Array.isArray(body.items)) {
    return body.items.flatMap((item) => (item && Array.isArray(item.events) ? item.events : []));
  }
  return Array.isArray(body.events) ? body.events : [];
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

/**
 * Stable account id from GET /api/v1/auth/me (user.id, else rsi_handle / handle).
 * Trim + lower-case so a handle's letter case or spaces do not look like a
 * different person. Never log the value.
 */
function normalizeAccountId(value) {
  return String(value == null ? "" : value).trim().toLowerCase();
}

function accountIdFromMe(me) {
  if (!me || typeof me !== "object") return "";
  const user = me.user && typeof me.user === "object" ? me.user : me;
  if (user.id != null && String(user.id).trim()) return `id:${normalizeAccountId(user.id)}`;
  const handle = normalizeAccountId(user.rsi_handle || user.handle || "");
  return handle ? `handle:${handle}` : "";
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
    const next = arguments.length < 2 ? "" : normalizeAccountId(account);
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
      if (!isFreshForSharing(row.ev, clock)) {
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
    const incoming = freshForSharing(firstHandOnly(events), clock);
    const shardNow = currentShard();
    for (const ev of incoming) {
      const proto = {
        ...ev,
        source: source || (ev && ev.source) || "gamelog",
      };
      const fp = fingerprintIntelEvent(proto);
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
    if (!intelSharingOn(s) || paused || clientWaitMs() > 0) return false;
    if (!pending.length) return false;
    const shardId = currentShard();
    const hasManual = pending.some((row) => isManual(row.ev));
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
    if (!intelSharingOn(settings())) {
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
    const sharing = intelSharingOn(settings());
    const kind = classifyUploadResult(result, sharing);
    const staleEpoch = sendEpoch !== authEpoch;
    if (staleEpoch && kind !== "ok") {
      for (const row of taken || []) forgetFp(row && row.fp);
      inflight = false;
      if (!eager && pending.length && intelSharingOn(settings()) && !paused) schedule(paceDelay());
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
    if (!eager && pending.length && intelSharingOn(settings()) && !paused) schedule(paceDelay());
    return result;
  }

  function flush() {
    if (inflight || closed) return null;
    if (!intelSharingOn(settings())) {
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
    if (!intelSharingOn(settings())) {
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
    if (!intelSharingOn(settings())) {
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
    if (!intelSharingOn(settings())) {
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
    if (!intelSharingOn(settings())) {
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

/**
 * After a shared-events fetch resolves: re-check sharing before cursor
 * advance or ingest. A poll already in flight when sharing turns off
 * must not add Events or contact rows.
 */
function applySharedPollResult(data, deps) {
  const d = deps || {};
  if (!data || !Array.isArray(data.events)) return { ingested: 0 };
  if (typeof d.sharingOn === "function" && !d.sharingOn()) {
    return { ingested: 0, skipped: "sharing-off" };
  }
  if (typeof d.advanceCursor === "function") {
    const next = typeof d.nextSinceId === "function" ? d.nextSinceId(data, d.sinceId) : d.sinceId;
    d.advanceCursor(next);
  }
  if (!data.events.length) return { ingested: 0 };
  if (typeof d.noteRemote === "function") d.noteRemote();
  const all = typeof d.toContactEvents === "function" ? d.toContactEvents(data.events) : [];
  const ingested = [];
  const lookupOnly = [];
  let assocLeft = SHARED_ASSOC_POLL_CAP;
  for (const ev of all) {
    let ok = typeof d.allowShared === "function" ? d.allowShared(ev) : true;
    if (ok && ev && (ev.type === "associate" || ev.type === "unmap")) {
      if (assocLeft <= 0) ok = false;
      else assocLeft -= 1;
    }
    if (typeof d.noteShared === "function") d.noteShared(ev, ok);
    if (ok) ingested.push(ev);
    else if (ev && ev.handle) lookupOnly.push(ev.handle);
  }
  if (lookupOnly.length && typeof d.sendLookupOnly === "function") d.sendLookupOnly(lookupOnly);
  if (ingested.length) {
    let appliedAssoc = null;
    if (typeof d.ingestContacts === "function") {
      const report = d.ingestContacts(ingested);
      if (report && Array.isArray(report.appliedAssoc)) appliedAssoc = report.appliedAssoc;
    }
    if (typeof d.noteNarrative === "function") {
      const applied = appliedAssoc ? new Set(appliedAssoc) : null;
      const rows = applied
        ? ingested.filter((ev) => !ev || (ev.type !== "associate" && ev.type !== "unmap") || applied.has(ev))
        : ingested;
      if (rows.length) d.noteNarrative(rows);
    }
  }
  return { ingested: ingested.length };
}

module.exports = {
  resolveMissionMembers, isReceived, firstHandOnly, freshForSharing, isFreshForSharing, eventTimeMs,
  SHARE_MAX_AGE_MS, intelSharingOn, filterHitsForSharing, createIntelUploader, applySharedPollResult,
  normalizeAccountId, accountIdFromMe,
  MANUAL_KINDS, INTEL_RULE_PREFIX, SHARED_ASSOC_POLL_CAP,
  KEEP_UPLOAD_KINDS, DROP_FIRST_KINDS, MAX_BATCH_ITEMS, MAX_EVENTS_PER_ITEM,
  PER_ITEM_KIND_CAP, fingerprintIntelEvent, eventsFromUploadBody,
  newEventId, classifyUploadResult, ID_BY_FP_CAP, STALE_AUTH_PAUSE_MS,
};
