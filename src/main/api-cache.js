// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.125: one SENTRY lookup cache in the main process, shared by every window.
 *
 * Public lane (citizens, orgs, search): 1 hour, saved to disk under userData,
 * one file per signed-in user (anonymous has its own), bounded by LRU.
 * SENTRY itself only refreshes a record older than an hour unless force is sent,
 * so a 1-hour client cache serves the same data. 404s keep the 10-minute TTL.
 *
 * Private lane (your intel on a target): 2 minutes, memory only. Any of your own
 * intel writes (notes, tags, reputation, contact reports) drops it at once.
 *
 * Explicit refresh (force / skipCache) bypasses the cache and stores the new answer.
 * Electron-free so node can unit-test it (scripts/test_0125_cache.js).
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PUBLIC_TTL_MS = 60 * 60 * 1000;
const MISS_TTL_MS = 10 * 60 * 1000;
const PRIVATE_TTL_MS = 2 * 60 * 1000;
const PUBLIC_MAX = 3000;
const PRIVATE_MAX = 400;
const MAX_BODY_CHARS = 256 * 1024;
const SAVE_DEBOUNCE_MS = 3000;

function splitPath(p) {
  const s = String(p || "");
  const q = s.indexOf("?");
  return { base: q === -1 ? s : s.slice(0, q), query: q === -1 ? "" : s.slice(q + 1) };
}

/** "public" | "private" | "" for a GET path. */
function laneOf(apiPath) {
  const { base } = splitPath(apiPath);
  if (/^\/api\/v1\/citizens\/[^/]+$/.test(base)) return "public";
  if (/^\/api\/v1\/orgs\/[^/]+$/.test(base)) return "public";
  if (base === "/api/v1/search") return "public";
  if (/^\/api\/v1\/intel\/target\/(citizen|organization)\/[^/]+$/.test(base)) return "private";
  return "";
}

/** Cache key: path with force/refresh flags and the scrape flag removed, lower-cased ids. */
function keyOf(apiPath) {
  const { base, query } = splitPath(apiPath);
  const params = new URLSearchParams(query);
  for (const k of ["force", "force_refresh", "refresh", "scrape", "max_age", "_"]) params.delete(k);
  const keys = Array.from(params.keys()).sort();
  const q = keys.map((k) => `${k}=${params.getAll(k).join(",")}`).join("&");
  return `${base.toLowerCase()}${q ? `?${q}` : ""}`;
}

function wantsForce(apiPath, spec) {
  if (spec && (spec.force === true || spec.fresh === true)) return true;
  const { query } = splitPath(apiPath);
  const params = new URLSearchParams(query);
  return ["force", "force_refresh", "refresh"].some((k) => /^(1|true|yes)$/i.test(String(params.get(k) || "")))
    || params.get("max_age") === "0";
}

function scrapeOff(apiPath) {
  const s = new URLSearchParams(splitPath(apiPath).query).get("scrape");
  return s === "0" || s === "false";
}

function cacheable(result) {
  if (!result || typeof result !== "object") return false;
  const status = Number(result.status) || 0;
  if (status === 404) return true;
  if (status !== 200 || !result.ok) return false;
  const d = result.data;
  if (d && typeof d === "object" && (d.finalized === false || (d.metadata && d.metadata.finalized === false))) return false;
  if (typeof result.bodyText === "string" && result.bodyText.length > MAX_BODY_CHARS) return false;
  return true;
}

function userKeyFor(token) {
  const t = String(token || "");
  return t ? crypto.createHash("sha256").update(`sentry-cache:${t}`).digest("hex").slice(0, 20) : "anon";
}

function createApiCache(opts) {
  const o = opts || {};
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const dirFn = typeof o.dir === "function" ? o.dir : () => o.dir || "";
  const publicTtl = Number(o.publicTtlMs) > 0 ? Number(o.publicTtlMs) : PUBLIC_TTL_MS;
  const missTtl = Number(o.missTtlMs) > 0 ? Number(o.missTtlMs) : MISS_TTL_MS;
  const privateTtl = Number(o.privateTtlMs) > 0 ? Number(o.privateTtlMs) : PRIVATE_TTL_MS;
  const publicMax = Number(o.publicMax) > 0 ? Number(o.publicMax) : PUBLIC_MAX;
  const privateMax = Number(o.privateMax) > 0 ? Number(o.privateMax) : PRIVATE_MAX;
  let user = "anon";
  let pub = new Map();
  const priv = new Map();
  let saveTimer = null;
  let dirty = false;
  // OPT-138-23: an optional hook that can veto disk writes (used by the
  // factory reset so the wipe cannot be undone by a flush).
  const canPersistFn = typeof o.canPersist === "function" ? o.canPersist : null;
  const stats = { publicHits: 0, publicMisses: 0, privateHits: 0, privateMisses: 0, bypass: 0, stored: 0, invalidated: 0, evicted: 0 };

  function fileFor(u) {
    const dir = dirFn();
    return dir ? path.join(dir, `lookups-${u}.json`) : "";
  }

  function load(u) {
    pub = new Map();
    const f = fileFor(u);
    if (!f) return;
    try {
      const raw = JSON.parse(fs.readFileSync(f, "utf8"));
      const t = now();
      for (const [k, e] of Array.isArray(raw && raw.entries) ? raw.entries : []) {
        if (e && Number(e.exp) > t) pub.set(k, e);
      }
      while (pub.size > publicMax) pub.delete(pub.keys().next().value);
    } catch { /* missing or unreadable: start empty */ }
  }

  function saveNow() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (!dirty) return;
    dirty = false;
    const f = fileFor(user);
    if (!f) return;
    if (canPersistFn && !canPersistFn()) return;
    try {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      const t = now();
      const entries = Array.from(pub.entries()).filter(([, e]) => Number(e.exp) > t);
      const tmp = `${f}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, entries }), { mode: 0o600 });
      fs.renameSync(tmp, f);
    } catch { /* best effort */ }
  }

  function scheduleSave() {
    dirty = true;
    if (saveTimer || !fileFor(user)) return;
    if (canPersistFn && !canPersistFn()) return;
    saveTimer = setTimeout(saveNow, SAVE_DEBOUNCE_MS);
    if (saveTimer && typeof saveTimer.unref === "function") saveTimer.unref();
  }

  function setUser(token) {
    const next = userKeyFor(token);
    if (next === user) return;
    saveNow();
    user = next;
    priv.clear();
    load(user);
  }

  /** Sign-out: drop this user's cache from memory and disk. */
  function clearUser() {
    const f = fileFor(user);
    pub.clear();
    priv.clear();
    dirty = false;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (f) { try { fs.unlinkSync(f); } catch { /* none */ } }
    user = "anon";
    load(user);
  }

  function touch(map, k, e) { map.delete(k); map.set(k, e); }

  /** Cached response for a GET, or null. */
  function get(apiPath, spec) {
    const lane = laneOf(apiPath);
    if (!lane) return null;
    if (wantsForce(apiPath, spec)) { stats.bypass += 1; return null; }
    const map = lane === "public" ? pub : priv;
    const k = keyOf(apiPath);
    const e = map.get(k);
    const hitKey = lane === "public" ? "publicHits" : "privateHits";
    const missKey = lane === "public" ? "publicMisses" : "privateMisses";
    if (!e || Number(e.exp) <= now()) {
      if (e) map.delete(k);
      stats[missKey] += 1;
      return null;
    }
    // A 404 seen without scraping does not answer a request that may scrape.
    if (e.r.status === 404 && e.noScrape && !scrapeOff(apiPath)) { stats[missKey] += 1; return null; }
    touch(map, k, e);
    stats[hitKey] += 1;
    return { ...e.r, cached: true };
  }

  function put(apiPath, result) {
    const lane = laneOf(apiPath);
    if (!lane || !cacheable(result)) return false;
    const map = lane === "public" ? pub : priv;
    const max = lane === "public" ? publicMax : privateMax;
    const ttl = Number(result.status) === 404 ? missTtl : (lane === "public" ? publicTtl : privateTtl);
    const r = { ok: Boolean(result.ok), status: Number(result.status) || 0, data: result.data, bodyText: result.bodyText || "", headers: {} };
    touch(map, keyOf(apiPath), { r, exp: now() + ttl, at: now(), noScrape: scrapeOff(apiPath) });
    while (map.size > max) { map.delete(map.keys().next().value); stats.evicted += 1; }
    stats.stored += 1;
    if (lane === "public") scheduleSave();
    return true;
  }

  /** Your own write: drop the private entries it can affect (all of them when unsure). */
  function noteWrite(method, apiPath, body) {
    const m = String(method || "").toUpperCase();
    if (m === "GET" || m === "HEAD") return 0;
    const { base } = splitPath(apiPath);
    if (!/^\/api\/v1\/intel\//.test(base)) return 0;
    // the "Last seen in-game" lookup is a read sent as POST; it never clears the cache.
    if (base === "/api/v1/intel/last-seen-locations") return 0;
    let target = "";
    const b = body && typeof body === "object" ? body : (() => { try { return JSON.parse(String(body || "")); } catch { return {}; } })();
    const id = String((b && (b.target_id || b.targetId || b.handle || b.sid)) || "").toLowerCase();
    const type = String((b && (b.target_type || b.targetType || b.entity_type)) || "").toLowerCase();
    const mm = /^\/api\/v1\/intel\/target\/(citizen|organization)\/([^/]+)/.exec(base);
    if (mm) target = `/api/v1/intel/target/${mm[1]}/${decodeURIComponent(mm[2]).toLowerCase()}`;
    else if (id && (type === "citizen" || type === "organization")) target = `/api/v1/intel/target/${type}/${id}`;
    let n = 0;
    for (const k of Array.from(priv.keys())) {
      if (!target || decodeURIComponent(k).startsWith(target)) { priv.delete(k); n += 1; }
    }
    stats.invalidated += n;
    return n;
  }

  load(user);

  return {
    get,
    put,
    noteWrite,
    setUser,
    clearUser,
    flush: saveNow,
    laneOf,
    keyOf,
    user: () => user,
    sizes: () => ({ public: pub.size, private: priv.size }),
    stats: () => {
      const pubAll = stats.publicHits + stats.publicMisses;
      const privAll = stats.privateHits + stats.privateMisses;
      const hits = stats.publicHits + stats.privateHits; const lookups = pubAll + privAll;
      return { ...stats, hits, lookups, hitRate: lookups ? hits / lookups : 0, publicHitRate: pubAll ? stats.publicHits / pubAll : 0, privateHitRate: privAll ? stats.privateHits / privAll : 0, ...{ size: pub.size, privateSize: priv.size } };
    },
  };
}

module.exports = { createApiCache, laneOf, keyOf, wantsForce, cacheable, userKeyFor, PUBLIC_TTL_MS, MISS_TTL_MS, PRIVATE_TTL_MS };
