// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.112 shard geid map.

// Game.log names party members only by geid (the game's numeric character id).
// This module:
// * tracks geid -> RSI handle pairs seen in Game.log, silently (geids are never shown);
// * 0.1.113: two-way and OFF by default (Options -> Data & Privacy). While it is
// on (signed in) it reports new pairs AND reads the shard table; while it is
// off it does neither. There is no read-only mode;
// * 0.1.115: never downloads the shard table. It asks SENTRY for one geid at a
// time (small batches of at most 10), only for geids it actually saw in this
// Game.log without a name, only for the shard the overlay currently reports.
// Answers are cached for 1 hour, "unknown" answers for 5 minutes;
// * hands every newly named geid to the contact book (onResolve), which is what
// lets party members appear once their handle is known.

// Only lines that put a geid and a name on the same line, from the same player.
const TRUSTED_RULES = new Set([
  "account-login-character", // geid N - accountId - name X (your own character)
  "expect-incoming",         // nickname="X" playerGEID=N
  "channel-complete",
  "disconnect",
  "player-instance",
  "lootable-access",         // Player [X] [N]
]);
const GEID_RE = /^[1-9][0-9]{5,19}$/;
const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,59}$/;
const MAX_PAIRS_PER_POST = 100;
const MAX_KNOWN = 20000;
const LOOKUP_BATCH = 10;          // at most 10 geids per lookup
const NEGATIVE_TTL_MS = 5 * 60 * 1000;
const MAX_WANTED = 500;
// A geid-handle-shard pair is dropped once it has not been updated for 1 hour.
const PAIR_TTL_MS = 60 * 60 * 1000;

function validGeid(v) { return GEID_RE.test(String(v || "")); }

function createGeidMap(opts) {
  const o = opts || {};
  const validHandle = typeof o.validHandle === "function" ? o.validHandle : () => true;
  // Legacy option name kept for callers/tests written before 0.1.113.
  const enabled = typeof o.enabled === "function" ? o.enabled
    : (typeof o.sharingOn === "function" ? o.sharingOn : () => false);
  const signedIn = typeof o.signedIn === "function" ? o.signedIn : () => false;
  const getShard = typeof o.getShard === "function" ? o.getShard : () => "";
  const api = o.api || {}; // { report(body), lookup(geids[]) } -> Promise<json|null>
  const onResolve = typeof o.onResolve === "function" ? o.onResolve : () => {};
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const log = typeof o.log === "function" ? o.log : () => {};

  // geid -> handle for the CURRENT shard only. A geid can change when a player
  // changes shard, so the whole table is dropped on a shard change (0.1.113).
  const known = new Map();
  let knownShard = "";
  function scopeTo(shard) {
    const s = String(shard || "");
    if (s && s !== knownShard) {
      if (knownShard) { known.clear(); wanted.clear(); negative.clear(); }
      knownShard = s;
    }
  }
  // geids seen in this Game.log without a name (to look up), and recent "unknown" answers.
  const wanted = new Map(); // geid -> first seen
  const negative = new Map(); // geid -> answered-unknown at
  let pending = new Map(); // geid -> { geid, handle, via } waiting for upload
  let pendingShard = "";
  let lookupBackoffUntil = 0;
  let busy = false;

  function okHandle(h) {
    const s = String(h || "").trim();
    return HANDLE_RE.test(s) && validHandle(s) ? s : "";
  }

  // known: geid -> { handle, at } (at = last update). Expired entries vanish.
  function getKnown(g) {
    const row = known.get(g);
    if (!row) return null;
    if (now() - row.at > PAIR_TTL_MS) { known.delete(g); return null; }
    return row;
  }

  function expire() {
    const t = now();
    let n = 0;
    for (const [g, row] of known) if (t - row.at > PAIR_TTL_MS) { known.delete(g); n += 1; }
    return n;
  }

  function learn(geid, handle, source) {
    const g = String(geid || "");
    const h = okHandle(handle);
    if (!validGeid(g) || !h) return false;
    const row = getKnown(g);
    const prev = row ? row.handle : "";
    if (prev && prev.toLowerCase() === h.toLowerCase()) { row.at = now(); return false; }
    // A server row never overrides what this client read itself in Game.log.
    if (prev && source === "shard") return false;
    if (known.size >= MAX_KNOWN && !prev) known.delete(known.keys().next().value);
    known.set(g, { handle: h, at: now() });
    try { onResolve(g, h, source); } catch (err) { log("warn", `geid resolve failed: ${err && err.message}`); }
    return true;
  }

  // Feed parsed Game.log events. Returns the number of new local pairs.
  function observe(events) {
    let added = 0;
    for (const ev of events || []) {
      if (ev && ev.type === "shard" && ev.shardId) { scopeTo(ev.shardId); continue; }
      if (!ev) continue;
      // Party markers name only a geid: that is what we may ask about.
      if (ev.type === "party" && validGeid(String(ev.entityId || ""))) { want(String(ev.entityId)); continue; }
      const geid = String(ev.playerGEID || "");
      if (!validGeid(geid)) continue;
      if (!TRUSTED_RULES.has(String(ev.ruleId || ""))) {
        if (!okHandle(ev.handle)) want(geid);
        continue;
      }
      const handle = okHandle(ev.handle);
      if (!handle) { want(geid); continue; }
      wanted.delete(geid);
      const fresh = learn(geid, handle, "gamelog");
      if (fresh) added += 1;
      // Queue for upload only while the geid map is on; nothing queued otherwise.
      if (enabled() && signedIn()) {
        const shard = String(ev.shardId || getShard() || "");
        if (!shard) continue;
        if (pendingShard && pendingShard !== shard) pending = new Map();
        pendingShard = shard;
        if (fresh || !pending.has(geid)) {
          pending.set(geid, { geid, handle, via: ruleVia(ev.ruleId) });
        }
      }
    }
    return added;
  }

  function want(geid) {
    if (getKnown(geid) || wanted.has(geid)) return;
    if (wanted.size >= MAX_WANTED) wanted.delete(wanted.keys().next().value);
    wanted.set(geid, now());
  }

  function ruleVia(rule) {
    switch (rule) {
      case "account-login-character": return "login";
      case "expect-incoming": return "incoming-connection";
      case "channel-complete": return "channel-complete";
      case "disconnect": return "disconnect";
      case "player-instance": return "player-instance";
      case "lootable-access": return "lootable-access";
      default: return "gamelog";
    }
  }

  function dropPending() { pending = new Map(); pendingShard = ""; }

  async function flushReports() {
    if (!enabled() || !signedIn()) { dropPending(); return 0; }
    if (!pending.size || !pendingShard || typeof api.report !== "function") return 0;
    const shard = pendingShard;
    const batch = Array.from(pending.values()).slice(0, MAX_PAIRS_PER_POST);
    const res = await api.report({ shard_id: shard, pairs: batch });
    if (!res) return 0; // gate closed or failed: keep them for the next tick
    for (const p of batch) pending.delete(p.geid);
    return batch.length;
  }

  // Turned off: forget the queue and pending lookups so nothing is sent or asked.
  function reset() {
    dropPending();
    wanted.clear();
    negative.clear();
    lookupBackoffUntil = 0;
  }

  // Ask for at most LOOKUP_BATCH unnamed geids seen on this server. No table, no cursor.
  async function lookup() {
    if (!signedIn() || !enabled() || typeof api.lookup !== "function") return 0;
    const shard = String(getShard() || "");
    if (!shard) return 0;
    scopeTo(shard);
    const t = now();
    if (t < lookupBackoffUntil) return 0;
    for (const [g, at] of negative) if (t - at > NEGATIVE_TTL_MS) negative.delete(g);
    const batch = [];
    for (const g of wanted.keys()) {
      if (getKnown(g)) { wanted.delete(g); continue; }
      if (negative.has(g)) continue;
      batch.push(g);
      if (batch.length >= LOOKUP_BATCH) break;
    }
    if (!batch.length) return 0;
    const res = await api.lookup(batch);
    if (!res) return 0; // gate closed / failed: try again later
    if (res.status === 429 || res.status === 403) {
      // Lookup rejected or rate-limited: back off.
      lookupBackoffUntil = t + (Number(res.retry_after) > 0 ? Number(res.retry_after) * 1000 : 60 * 1000);
      return 0;
    }
    if (res.shard_id && res.shard_id !== shard) return 0;
    let n = 0;
    const found = new Set();
    for (const r of Array.isArray(res.found) ? res.found : []) {
      if (!r || !batch.includes(String(r.geid))) continue;
      found.add(String(r.geid));
      if (learn(r.geid, r.handle, "shard")) n += 1;
      wanted.delete(String(r.geid));
    }
    for (const g of batch) if (!found.has(g)) negative.set(g, t);
    if (n) log("info", `[geid] ${n} name(s) from lookup`);
    return n;
  }

  // 0.1.115 pending reminders: SENTRY hands back, on the heartbeat, answers to geids
  // this client asked about on the current server and that someone mapped later.
  function deliver(answers) {
    if (!signedIn() || !enabled() || !Array.isArray(answers)) return 0;
    let n = 0;
    for (const a of answers.slice(0, 50)) {
      if (!a || !wanted.has(String(a.geid)) && !negative.has(String(a.geid))) continue; // only what we asked
      wanted.delete(String(a.geid));
      negative.delete(String(a.geid));
      if (learn(a.geid, a.handle, "shard")) n += 1;
    }
    if (n) log("info", `[geid] ${n} name(s) from a later answer`);
    return n;
  }

  // One step of the shared 5 s loop: upload then read, both only while on.
  async function step() {
    if (busy) return;
    if (!enabled()) { reset(); return; }
    expire();
    busy = true;
    try {
      await flushReports();
      await lookup();
    } catch (err) {
      log("warn", `[geid] step failed: ${err && err.message ? err.message : err}`);
    } finally {
      busy = false;
    }
  }

  return {
    observe,
    learn,
    step,
    lookup,
    deliver,
    flushReports,
    dropPending,
    reset,
    knownShard: () => knownShard,
    handleFor: (geid) => { const r = getKnown(String(geid || "")); return r ? r.handle : ""; },
    expire,
    stats: () => ({ known: known.size, pending: pending.size, wanted: wanted.size, negative: negative.size }),
  };
}

module.exports = { createGeidMap, TRUSTED_RULES, validGeid, PAIR_TTL_MS, NEGATIVE_TTL_MS, LOOKUP_BATCH };
