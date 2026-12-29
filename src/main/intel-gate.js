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
 *
 * / SPLIT-07A (plan seam C12 of ): the upload queue
 * (createIntelUploader and its queue/backoff/scheduling/batching helpers)
 * moved to intel-uploader.js. This module keeps the pure event shaping and
 * fingerprint code plus applySharedPollResult, and re-exports the uploader so
 * every existing caller keeps importing intel-gate. Move-only: exported
 * names, call signatures and behavior are unchanged.
 *
 * Require order: intel-gate.js must require intel-uploader.js AFTER its own
 * helper declarations (intel-uploader destructures this module at load time).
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

function eventKind(ev) {
  return String((ev && (ev.type || ev.event_kind || ev.kind)) || "").toLowerCase();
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

const {
  createIntelUploader,
  KEEP_UPLOAD_KINDS, DROP_FIRST_KINDS, MAX_BATCH_ITEMS, MAX_EVENTS_PER_ITEM,
  PER_ITEM_KIND_CAP, ID_BY_FP_CAP, STALE_AUTH_PAUSE_MS,
  newEventId, classifyUploadResult, eventsFromUploadBody,
} = require("./intel-uploader");

module.exports = {
  resolveMissionMembers, isReceived, firstHandOnly, freshForSharing, isFreshForSharing, eventTimeMs,
  SHARE_MAX_AGE_MS, intelSharingOn, filterHitsForSharing, createIntelUploader, applySharedPollResult,
  normalizeAccountId, accountIdFromMe,
  MANUAL_KINDS, INTEL_RULE_PREFIX, SHARED_ASSOC_POLL_CAP,
  KEEP_UPLOAD_KINDS, DROP_FIRST_KINDS, MAX_BATCH_ITEMS, MAX_EVENTS_PER_ITEM,
  PER_ITEM_KIND_CAP, fingerprintIntelEvent, eventsFromUploadBody,
  newEventId, classifyUploadResult, ID_BY_FP_CAP, STALE_AUTH_PAUSE_MS,
  isManual, eventKind,
};
