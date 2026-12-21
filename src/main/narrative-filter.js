// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Events ingest: only in-game happenings. Contact-book ingest is unchanged.
 * Electron-free so node tests can drive a busy session.
 */

const NarrativeMap = require("../renderer/narrative-map");

const SIGHTING_COOLDOWN_MS = 10 * 60 * 1000;
const COLLISION_COLLAPSE_MS = 60 * 1000;
const IDENTICAL_TEXT_COOLDOWN_MS = 10 * 60 * 1000;
const STATE_CAP = 2000;
const SHARED_PER_SENDER_CAP = 200;

const PARTY_JOIN = new Set([
  "in", "join", "member-joined", "self-joined", "self-marker-in", "accept-invite", "accept", "create",
]);
const PARTY_LEAVE = new Set([
  "out", "leave", "self-left", "self-marker-out", "leave-group", "disbanded", "disband",
]);
const PARTY_LEADER = new Set(["leader", "leader-changed", "transfer-lead", "leader-transfer"]);

function norm(value) {
  return String(value || "").trim().toLowerCase();
}

function isSharedEv(ev) {
  if (!ev || typeof ev !== "object") return false;
  const src = String(ev.source || "").toLowerCase();
  const via = String(ev.via || "").toLowerCase();
  return src === "intel-stream" || via.startsWith("intel-stream") || Boolean(ev.senderHandle) || ev.shared === true;
}

function createTtlMap(max, ttlMs) {
  const map = new Map();
  function tsOf(value) {
    if (value && typeof value === "object" && value.ts != null) return Number(value.ts) || 0;
    return Number(value) || 0;
  }
  function prune(now) {
    const n = Number(now) || Date.now();
    if (ttlMs > 0) {
      for (const [k, v] of map) {
        const ts = tsOf(v);
        if (!ts || n - ts > ttlMs) map.delete(k);
      }
    }
    while (map.size > max) {
      const oldest = map.keys().next().value;
      map.delete(oldest);
    }
  }
  return {
    get(key) { return map.get(key); },
    has(key) { return map.has(key); },
    set(key, value, now) {
      if (map.has(key)) map.delete(key);
      map.set(key, value);
      prune(now);
      return this;
    },
    delete(key) { return map.delete(key); },
    clear() { map.clear(); },
    prune,
    get size() { return map.size; },
    keys() { return map.keys(); },
  };
}

function createLaneMaps(localCap, sharedCap, perSenderCap, ttlMs) {
  const local = createTtlMap(localCap, ttlMs);
  const shared = createTtlMap(sharedCap, ttlMs);
  function senderOf(ev) {
    return norm((ev && ev.senderHandle) || "unknown");
  }
  function fullKey(ev, key) {
    if (!isSharedEv(ev)) return key;
    return `${senderOf(ev)}\0${key}`;
  }
  function lane(ev) {
    return isSharedEv(ev) ? shared : local;
  }
  function evictSender(ev) {
    if (!isSharedEv(ev)) return;
    const prefix = `${senderOf(ev)}\0`;
    const keys = [];
    for (const k of shared.keys()) {
      if (String(k).startsWith(prefix)) keys.push(k);
    }
    while (keys.length > perSenderCap) shared.delete(keys.shift());
  }
  return {
    get(ev, key) { return lane(ev).get(fullKey(ev, key)); },
    has(ev, key) { return lane(ev).has(fullKey(ev, key)); },
    set(ev, key, value, now) {
      lane(ev).set(fullKey(ev, key), value, now);
      evictSender(ev);
    },
    delete(ev, key) { return lane(ev).delete(fullKey(ev, key)); },
    clear() { local.clear(); shared.clear(); },
    clearLocal() { local.clear(); },
    sizes: () => ({ local: local.size, shared: shared.size }),
    local,
    shared,
  };
}

function alwaysKeep(ev, row) {
  const t = String((ev && ev.type) || "");
  if (t === "associate" || t === "unmap") return true;
  if (t === "kill" || t === "death" || t === "vehicle-destruction") return true;
  if (t === "pilot" || t === "stow" || t === "asop" || t === "dock") return true;
  if (t === "mission" || t === "mission-member") return true;
  const via = String((ev && ev.via) || (row && row.via) || "").toLowerCase();
  const label = String((row && row.typeLabel) || "");
  if (/qt|quantum/.test(via) || /Quantum/.test(label)) return true;
  if (/hangar-exit/.test(via) || label === "Hangar exit") return true;
  if (label === "Party invite" || label === "Party create" || label === "Party disband") return true;
  return false;
}

function isSighting(ev, row) {
  if (alwaysKeep(ev, row)) return false;
  const t = String((ev && ev.type) || "");
  if (t === "party" || t === "party-state" || t === "shard" || t === "collision" || t === "disconnect") return false;
  const text = String((row && row.text) || "");
  if (/^You are at /i.test(text)) return false;
  if (t === "player" || t === "ship" || t === "ship-nearby") return /nearby/i.test(text) || t === "ship-nearby";
  return /nearby/i.test(text);
}

function isSelfPresence(row) {
  return /^You are at /i.test(String((row && row.text) || ""));
}

function partyMemberKey(ev) {
  const action = String((ev && ev.action) || "").toLowerCase();
  if (/^self-|^disband|leave-group|accept/.test(action) && !ev.handle) return "self";
  return norm(ev && (ev.handle || ev.entityId || ev.markerId));
}

function partySource(ev) {
  if (isSharedEv(ev)) return `shared:${norm(ev.senderHandle || "unknown")}`;
  return "local";
}

function collisionKey(ev, row) {
  const src = String((row && row.source) || "gamelog");
  const ship = String((row && row.ship) || "").toLowerCase();
  const place = String((row && row.place) || "").toLowerCase();
  const other = norm((ev && (ev.causer || ev.victim || ev.handle)) || "");
  return `collision\0${src}\0${ship}\0${place}\0${other}`;
}

function sightingKey(ev, row) {
  const src = String((row && row.source) || "gamelog");
  const who = norm((row && row.subject) || (ev && ev.handle) || (row && row.ship) || row.text);
  return `${src}\0${who}`;
}

function createNarrativeGate(opts) {
  const sightingMs = Number(opts && opts.sightingCooldownMs) > 0
    ? Number(opts.sightingCooldownMs)
    : SIGHTING_COOLDOWN_MS;
  const collisionMs = Number(opts && opts.collisionCollapseMs) > 0
    ? Number(opts.collisionCollapseMs)
    : COLLISION_COLLAPSE_MS;
  const identicalMs = Number(opts && opts.identicalTextCooldownMs) > 0
    ? Number(opts.identicalTextCooldownMs)
    : IDENTICAL_TEXT_COOLDOWN_MS;
  const cap = Number(opts && opts.stateCap) > 0 ? Number(opts.stateCap) : STATE_CAP;
  const sharedCap = Number(opts && opts.sharedStateCap) > 0 ? Number(opts.sharedStateCap) : cap;
  const perSenderCap = Number(opts && opts.sharedPerSenderCap) > 0
    ? Number(opts.sharedPerSenderCap)
    : SHARED_PER_SENDER_CAP;
  const partyTtl = Math.max(sightingMs, identicalMs);

  let lastShard = "";
  let sawNewSession = false;
  let lastSelfPlace = "";
  const inPartyBySource = new Map();
  const partyLeaderBySource = new Map();
  const partySeen = createLaneMaps(cap, sharedCap, perSenderCap, partyTtl);
  const sightings = createLaneMaps(cap, sharedCap, perSenderCap, sightingMs);
  const lastIdentical = createLaneMaps(cap, sharedCap, perSenderCap, identicalMs);

  function resetSession() {
    lastShard = "";
    sawNewSession = false;
    lastSelfPlace = "";
    inPartyBySource.clear();
    partyLeaderBySource.clear();
    partySeen.clear();
    sightings.clear();
    lastIdentical.clear();
  }

  function notePlace(row) {
    const place = String((row && row.place) || "").trim();
    if (place) lastSelfPlace = place;
  }

  function dropPartySource(ev, src) {
    inPartyBySource.delete(src);
    partyLeaderBySource.delete(src);
    if (src === "local") {
      partySeen.clearLocal();
      return;
    }
    const sender = src.startsWith("shared:") ? src.slice("shared:".length) : src;
    const prefix = `${sender}\0`;
    for (const key of Array.from(partySeen.shared.keys())) {
      if (String(key).startsWith(prefix)) partySeen.shared.delete(key);
    }
  }

  function partyLaneHasMembers(ev, src) {
    if (src === "local") return partySeen.local.size > 0;
    const sender = src.startsWith("shared:") ? src.slice("shared:".length) : src;
    const prefix = `${sender}\0`;
    for (const key of partySeen.shared.keys()) {
      if (String(key).startsWith(prefix)) return true;
    }
    return false;
  }

  function acceptParty(ev, now) {
    const action = String((ev && ev.action) || "").toLowerCase();
    const key = partyMemberKey(ev);
    const t = String((ev && ev.type) || "");
    if (t !== "party" && t !== "party-state" && !(t === "hud" && String(ev.kind || "") === "party")) {
      return true;
    }
    const src = partySource(ev);
    const memberKey = key || "self";
    const inParty = Boolean(inPartyBySource.get(src));
    const leader = partyLeaderBySource.get(src) || "";
    if (PARTY_JOIN.has(action)) {
      if (action === "self-joined" || action === "self-marker-in" || action === "accept-invite" || action === "accept" || action === "create") {
        if (inParty && (action === "self-joined" || action === "self-marker-in")) return false;
        inPartyBySource.set(src, true);
      }
      if (key && key !== "self" && partySeen.has(ev, memberKey)) return false;
      if (key && key !== "self") partySeen.set(ev, memberKey, { ts: now }, now);
      return true;
    }
    if (PARTY_LEAVE.has(action)) {
      if (action === "self-left" || action === "self-marker-out" || action === "leave-group" || action === "disbanded" || action === "disband") {
        if (!inParty && !partyLaneHasMembers(ev, src)) return false;
        dropPartySource(ev, src);
        return true;
      }
      if (key && !partySeen.has(ev, memberKey)) return false;
      if (key) partySeen.delete(ev, memberKey);
      return true;
    }
    if (PARTY_LEADER.has(action)) {
      if (key && key === leader) return false;
      if (key) partyLeaderBySource.set(src, key);
      return true;
    }
    return true;
  }

  function acceptSighting(ev, row, ts) {
    const key = sightingKey(ev, row);
    const place = String((row && row.place) || "").trim();
    const ship = String((row && row.ship) || "").trim();
    const prev = sightings.get(ev, key);
    if (!prev) {
      sightings.set(ev, key, { place, ship, ts }, ts);
      return true;
    }
    if (place !== prev.place || ship !== prev.ship) {
      sightings.set(ev, key, { place, ship, ts }, ts);
      return true;
    }
    if (ts - (prev.ts || 0) >= sightingMs) {
      sightings.set(ev, key, { place, ship, ts }, ts);
      return true;
    }
    return false;
  }

  function acceptSelfPresence(row) {
    const place = String((row && row.place) || "").trim();
    if (!place) return false;
    if (place === lastSelfPlace) return false;
    lastSelfPlace = place;
    return true;
  }

  function acceptShard(ev, row) {
    const shard = String((ev && ev.shardId) || (row && row.shardId) || "").trim();
    if ((ev && ev.clear) || !shard) {
      if (sawNewSession) return false;
      sawNewSession = true;
      lastShard = "";
      lastSelfPlace = "";
      sightings.clearLocal();
      lastIdentical.clearLocal();
      return true;
    }
    if (shard === lastShard) return false;
    lastShard = shard;
    return true;
  }

  function acceptIdentical(ev, row, ts) {
    const key = `${String(row.text || "")}`;
    const prev = lastIdentical.get(ev, key);
    const prevTs = prev && typeof prev === "object" ? Number(prev.ts) : Number(prev);
    if (prevTs && ts - prevTs < identicalMs) return false;
    lastIdentical.set(ev, key, { ts }, ts);
    return true;
  }

  function consider(ev, ctx) {
    if (NarrativeMap.skip(ev)) return null;
    const t = String((ev && ev.type) || "");
    if (t === "shard" && isSharedEv(ev)) return null;
    const tsHint = Number((ev && (ev.ts || ev.logTs)) || Date.now());
    if (!acceptParty(ev, tsHint)) return null;
    const row = NarrativeMap.mapEvent(ev, ctx);
    if (!row) return null;
    const ts = Number(row.ts) || Date.now();

    if (t === "shard") {
      if (!acceptShard(ev, row)) return null;
      return row;
    }
    if (t === "collision") {
      row.collapseKey = collisionKey(ev, row);
      row.collapseMs = collisionMs;
      row.baseText = String(row.text || "").replace(/\s+\(x\d+\)$/i, "");
      return row;
    }
    if (isSelfPresence(row) && !alwaysKeep(ev, row) && !isSharedEv(ev)) {
      if (!acceptSelfPresence(row)) return null;
    } else if (isSighting(ev, row)) {
      if (!acceptSighting(ev, row, ts)) return null;
    } else if (alwaysKeep(ev, row) && /^You /i.test(row.text) && !isSharedEv(ev)) {
      notePlace(row);
    }
    if (t !== "collision" && !acceptIdentical(ev, row, ts)) return null;
    return row;
  }

  function map(events, ctx) {
    const out = [];
    for (const ev of Array.isArray(events) ? events : []) {
      const row = consider(ev, ctx);
      if (row) out.push(row);
    }
    return out;
  }

  return {
    map,
    reset: resetSession,
    sizes: () => {
      const s = sightings.sizes();
      const i = lastIdentical.sizes();
      const p = partySeen.sizes();
      return {
        sightings: s.local + s.shared,
        lastIdentical: i.local + i.shared,
        partyMembers: p.local + p.shared,
        localSightings: s.local,
        sharedSightings: s.shared,
        localIdentical: i.local,
        sharedIdentical: i.shared,
        localPartyMembers: p.local,
        sharedPartyMembers: p.shared,
      };
    },
    cap,
    sharedPerSenderCap: perSenderCap,
    sightingCooldownMs: sightingMs,
    collisionCollapseMs: collisionMs,
    identicalTextCooldownMs: identicalMs,
  };
}

module.exports = {
  createNarrativeGate,
  SIGHTING_COOLDOWN_MS,
  COLLISION_COLLAPSE_MS,
  IDENTICAL_TEXT_COOLDOWN_MS,
  STATE_CAP,
  SHARED_PER_SENDER_CAP,
  alwaysKeep,
  isSighting,
  isSharedEv,
};
