// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
/**
 * 0.1.119 Data view: one local status model for every input and output
 * (overlay-data-sources-ux.md 2). Pure helpers + a tiny counter store, so the
 * rules are unit-tested. Nothing here is sent anywhere; the Data panel reads
 * it over IPC (data:status).
 */

const STALE_MS = 10 * 60 * 1000;

function createStore(now) {
  const clock = typeof now === "function" ? now : () => Date.now();
  return { clock, day: dayKey(clock()), inputs: {}, shared: {}, uploads: { last: 0, today: 0, blockedShared: 0 }, debug: {}, hub: { players: newHub(), ships: newHub() }, geidMap: { pushed: 0, pushedAt: 0, received: 0, receivedAt: 0 } };
}

function newHub() {
  return { total: 0, bySource: {}, recent: [] };
}

/** 0.1.121 Identity tracker: is this event about a ship (else a player)? */
function hubKind(ev) {
  const e = ev || {};
  const kind = String(e.event_kind || e.type || e.kind || "").toLowerCase();
  if (e.kind === "ship" || e.entity_type === "ship") return "ships";
  if (/ship|vehicle/.test(kind) || e.ship_id || e.shipId || e.vehicle_id) return "ships";
  return "players";
}

/** Count one event into the Players or Ships tile, by input source. */
function noteHub(store, kind, source, n) {
  if (!store) return;
  if (!store.hub) store.hub = { players: newHub(), ships: newHub() };
  const h = store.hub[kind === "ships" ? "ships" : "players"];
  const k = String(source || "gamelog");
  const add = Number(n) || 1;
  const t = store.clock();
  h.total += add;
  h.bySource[k] = (h.bySource[k] || 0) + add;
  for (let i = 0; i < Math.min(add, 50); i += 1) h.recent.push([t, k]);
  if (h.recent.length > 4000) h.recent.splice(0, h.recent.length - 4000);
}

/** Events per minute (last 60 s) in total and per source. */
function hubRates(store) {
  const t = store.clock();
  const out = {};
  for (const kind of ["players", "ships"]) {
    const h = (store.hub || {})[kind] || newHub();
    h.recent = h.recent.filter(([at]) => t - at < 60000);
    const per = {};
    for (const [, k] of h.recent) per[k] = (per[k] || 0) + 1;
    out[kind] = { perMin: h.recent.length, perMinBySource: per, total: h.total, bySource: { ...h.bySource } };
  }
  return out;
}

/** Global Identity Mapping: pairs pushed to / names received from SENTRY this session. */
function noteGeidMap(store, dir, n) {
  if (!store || !(Number(n) > 0)) return;
  if (!store.geidMap) store.geidMap = { pushed: 0, pushedAt: 0, received: 0, receivedAt: 0 };
  const g = store.geidMap;
  if (dir === "pushed") { g.pushed += Number(n); g.pushedAt = store.clock(); }
  else { g.received += Number(n); g.receivedAt = store.clock(); }
}

/** 0.1.121: SENTRY lookups this session. */
function noteLookup(store) {
  if (!store) return;
  if (!store.lookups) store.lookups = { total: 0, last: 0 };
  store.lookups.total += 1;
  store.lookups.last = store.clock();
}

function dayKey(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function roll(store) {
  const d = dayKey(store.clock());
  if (d === store.day) return;
  store.day = d;
  for (const r of Object.values(store.inputs)) r.today = 0;
  for (const r of Object.values(store.shared)) { r.today = 0; r.shown = 0; r.filtered = 0; }
  store.uploads.today = 0;
}

/** Count local input activity (gamelog, global_chat, party, hud, nearby_ships, kill_feed, association). */
function noteInput(store, id, n) {
  if (!store || !id) return;
  roll(store);
  const r = store.inputs[id] || (store.inputs[id] = { last: 0, today: 0 });
  r.last = store.clock();
  r.today += Number(n) || 1;
}

function noteShared(store, sender, shown, origins) {
  if (!store) return;
  roll(store);
  const k = String(sender || "").toLowerCase() || "(unknown)";
  const r = store.shared[k] || (store.shared[k] = { last: 0, today: 0, shown: 0, filtered: 0, origins: {} });
  r.last = store.clock();
  r.today += 1;
  if (shown) r.shown += 1; else r.filtered += 1;
  for (const o of Array.isArray(origins) && origins.length ? origins : ["unknown"]) r.origins[o] = (r.origins[o] || 0) + 1;
}

function noteUpload(store, n) {
  if (!store || !n) return;
  roll(store);
  store.uploads.last = store.clock();
  store.uploads.today += Number(n) || 0;
}

function noteBlockedShared(store, n) {
  if (!store || !n) return;
  store.uploads.blockedShared += Number(n) || 0;
}

/**
 * 0.1.120 debug outputs: real counts per debug type for this session
 * (sent items, last sent, errors). Queued counts come from the live queues.
 */
function noteDebug(store, key, res) {
  if (!store || !key) return;
  if (!store.debug) store.debug = {};
  const r = store.debug[key] || (store.debug[key] = { sent: 0, last: 0, errors: 0, lastError: "", lastErrorAt: 0 });
  const n = Number(res && res.sent) || 0;
  if (n > 0) { r.sent += n; r.last = store.clock(); }
  if (res && res.error) { r.errors += 1; r.lastError = String(res.error).slice(0, 80); r.lastErrorAt = store.clock(); }
}

/** Debug row for the Data view. Off rows carry no counts. */
function debugRowState(on, rec, queued) {
  if (!on) return { on: false, state: "off" };
  const r = rec || {};
  const q = Math.max(0, Number(queued) || 0);
  const out = { on: true, sent: r.sent || 0, last: r.last || 0, errors: r.errors || 0, queued: q, lastError: r.lastError || "" };
  // Warn only while the latest attempt failed (an error after the last success).
  out.state = out.errors && (r.lastErrorAt || 0) >= out.last ? "warn" : "ok";
  return out;
}

/** Game.log row state from the tailer/watchdog facts. */
function gameLogState(f) {
  const s = f || {};
  if (!s.enabled) return { state: "off", reason: "Off: Contacts won't fill from Game.log", fix: "turn-on" };
  if (s.error) {
    const missing = /not ?found|ENOENT|no such/i.test(String(s.error));
    return missing
      ? { state: "error", reason: `Game.log not found${s.path ? ` at ${s.path}` : ""}`, fix: "find-gamelog" }
      : { state: "error", reason: `Can't read Game.log (${String(s.error).slice(0, 80)})`, fix: "fix-reading" };
  }
  if (s.warning) return { state: "warn", reason: s.warning, fix: "fix-reading" };
  if (s.lastLineAt && s.now - s.lastLineAt > STALE_MS && s.gameRunning) {
    return { state: "warn", reason: "Game.log found but no new lines for 10 min while Star Citizen is running", fix: "fix-reading" };
  }
  if (!s.shard) return { state: "warn", reason: "Reading, but no server (shard) detected yet. Join or rejoin a server.", fix: "show-how" };
  return { state: "ok", reason: `Reading · server ${s.shard}`, fix: "" };
}

function readerState(f) {
  const s = f || {};
  if (!s.enabled) return { state: "off", reason: "Off: names on screen aren't read", fix: "turn-on" };
  if (s.lastAt && s.now - s.lastAt > STALE_MS) return { state: "warn", reason: "Name reader is on but hasn't read a name in 10 min", fix: "check-reader" };
  return { state: "ok", reason: s.lastAt ? "Reading names" : "On, waiting for names", fix: "" };
}

/** SENTRY uploads (intel sharing out). Cascades to Game.log when that is the cause. */
function uploadsState(f) {
  const s = f || {};
  if (!s.sharingOn) return { state: "off", reason: "Off: nothing leaves your PC", fix: "show-sharing-switch" };
  if (!s.signedIn) return { state: "error", reason: "Not signed in: sharing, notes and tags are off", fix: "sign-in" };
  if (s.lastError) return { state: "error", reason: `Uploads are failing (last error: ${String(s.lastError).slice(0, 60)})`, fix: "retry-uploads" };
  if (!s.today && s.gameLog && s.gameLog.state !== "ok") {
    return { state: "warn", reason: "Sharing is on but nothing has been sent this session, because Game.log isn't being read (see My Game.log)", fix: "go-gamelog" };
  }
  if (!s.destinations) return { state: "warn", reason: "Sharing is on but no destinations are set", fix: "add-destination" };
  return { state: "ok", reason: "Sharing your own first-hand intel", fix: "" };
}

/** Status pill text for the Contacts title bar. */
function pill(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const bad = list.filter((r) => r && (r.state === "error" || r.state === "warn") && r.pill !== false);
  if (!bad.length) return { state: "ok", text: "Data: OK", hover: "" };
  const red = bad.find((r) => r.state === "error" && r.critical);
  if (red) return { state: "error", text: red.id === "gamelog" ? "Data: Not reading" : "Data: 1 issue", hover: `${red.label}: ${red.reason}`, target: red.id };
  return { state: "warn", text: `Data: ${bad.length} issue${bad.length === 1 ? "" : "s"}`, hover: bad.map((r) => `${r.label}: ${r.reason}`).join("\n"), target: bad[0].id };
}

module.exports = {
  STALE_MS, createStore, noteInput, noteShared, noteUpload, noteBlockedShared, noteDebug, debugRowState, noteHub, hubKind, hubRates, noteGeidMap, noteLookup,
  gameLogState, readerState, uploadsState, pill,
};
