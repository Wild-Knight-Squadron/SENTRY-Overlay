// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.114 self-only geid mode. ON by default (Options -> Data & Privacy).

// While you share intel with anyone, or anyone shares with you, the Overlay tells
// SENTRY only YOUR OWN game ID (geid), handle and current shard so intel and names
// reach the right people. Sources: your own login line (AccountLoginCharacterStatus)
// and the shard your own Overlay detected. Other players' pairs are never sent in
// this mode (that is the separate full geid map, off by default).

// Transport: extra fields on the intel-stream heartbeat (no new request).
// * geid_self_probe: true -> "do I have an active share?" (no data), every 60 s
// * self_geid + self_handle -> only while the server said a share is active, on a
// shard change, a new login geid, or every 10 min (rows expire 1 h after the
// last update)
// The server decides what an active share is and refuses otherwise. As soon as it
// answers no_shares / self_mode_off, sending stops until a later probe says active.

// Names: while active, GET /geid-map/shared returns the own pairs of people who
// share intel with you on your shard; they go to the contact book like geid map pairs.

const GEID_RE = /^[1-9][0-9]{5,19}$/;
const PROBE_EVERY_MS = 60 * 1000;
const REFRESH_EVERY_MS = 10 * 60 * 1000;
const SHARED_EVERY_MS = 60 * 1000;

function createGeidSelf(opts) {
  const o = opts || {};
  const enabled = typeof o.enabled === "function" ? o.enabled : () => true;
  const signedIn = typeof o.signedIn === "function" ? o.signedIn : () => false;
  const getShard = typeof o.getShard === "function" ? o.getShard : () => "";
  const fetchShared = typeof o.fetchShared === "function" ? o.fetchShared : async () => null;
  const onResolve = typeof o.onResolve === "function" ? o.onResolve : () => {};
  const now = typeof o.now === "function" ? o.now : () => Date.now();

  let ownGeid = "";
  let ownHandle = "";
  let active = false;
  let lastProbeAt = null;
  let sent = { shard: "", geid: "", at: null };
  let sharedAt = null;
  let sharedShard = "";

  function reset() {
    active = false;
    lastProbeAt = null;
    sent = { shard: "", geid: "", at: null };
    sharedAt = null;
    sharedShard = "";
  }

  // Only the local player's own login line ("type: local"), never other players.
  function observe(events) {
    for (const ev of events || []) {
      if (!ev || ev.type !== "local" || ev.ruleId !== "account-login-character") continue;
      const g = String(ev.playerGEID || "");
      if (!GEID_RE.test(g) || !ev.handle) continue;
      ownGeid = g;
      ownHandle = String(ev.handle);
    }
  }

  // Extra heartbeat fields for this tick ({} = nothing extra).
  function heartbeatFields() {
    if (!enabled() || !signedIn()) {
      if (active || sent.at !== null) reset();
      return {};
    }
    const shard = String(getShard() || "");
    const t = now();
    if (!shard) return {};
    if (active && ownGeid) {
      const stale = sent.at === null || t - sent.at >= REFRESH_EVERY_MS;
      if (stale || sent.shard !== shard || sent.geid !== ownGeid) {
        return { self_geid: ownGeid, self_handle: ownHandle };
      }
      return {};
    }
    if (lastProbeAt === null || t - lastProbeAt >= PROBE_EVERY_MS) {
      lastProbeAt = t;
      return { geid_self_probe: true };
    }
    return {};
  }

  // Server answer from the heartbeat ("geid_self" block), or undefined.
  function onHeartbeat(res) {
    const g = res && res.geid_self;
    if (!g || typeof g !== "object") return;
    const wasActive = active;
    active = Boolean(g.active) && g.enabled !== false;
    if (g.stored) {
      sent = { shard: String(res.shard_id || getShard() || ""), geid: ownGeid, at: now() };
    } else if (!active) {
      sent = { shard: "", geid: "", at: null };
    }
    if (active && !wasActive) lastProbeAt = now();
  }

  async function pullShared() {
    if (!active || !enabled() || !signedIn()) return 0;
    const shard = String(getShard() || "");
    if (!shard) return 0;
    const t = now();
    if (sharedShard === shard && sharedAt !== null && t - sharedAt < SHARED_EVERY_MS) return 0;
    sharedAt = t;
    sharedShard = shard;
    const res = await fetchShared(shard);
    if (!res || res.shard_id !== shard || !Array.isArray(res.map)) return 0;
    let n = 0;
    for (const p of res.map) {
      if (p && GEID_RE.test(String(p.geid || "")) && p.handle) {
        onResolve(String(p.geid), String(p.handle));
        n += 1;
      }
    }
    return n;
  }

  return {
    observe,
    heartbeatFields,
    onHeartbeat,
    pullShared,
    reset,
    state: () => ({ active, ownGeid, sent: { ...sent } }),
  };
}

module.exports = { createGeidSelf, PROBE_EVERY_MS, REFRESH_EVERY_MS };
