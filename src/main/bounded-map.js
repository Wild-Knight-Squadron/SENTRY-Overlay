// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Insertion-order LRU with an optional TTL. Map insertion order is the LRU
 * order: a get/set moves the key to the newest end. Electron-free so node
 * tests can drive it.
 */
function createBoundedMap(opts) {
  const o = opts || {};
  const max = Number(o.max) > 0 ? Math.floor(Number(o.max)) : 256;
  const ttlMs = Number(o.ttlMs) > 0 ? Number(o.ttlMs) : 0;
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const map = new Map();

  function expired(entry, t) {
    if (!ttlMs) return false;
    return (t - Number(entry.at)) > ttlMs;
  }

  function evict(t) {
    if (ttlMs) {
      for (const [k, e] of map) {
        if (expired(e, t)) map.delete(k);
      }
    }
    while (map.size > max) map.delete(map.keys().next().value);
  }

  function get(key) {
    const e = map.get(key);
    if (!e) return undefined;
    const t = now();
    if (expired(e, t)) {
      map.delete(key);
      return undefined;
    }
    map.delete(key);
    map.set(key, e);
    return e.value;
  }

  function set(key, value) {
    const t = now();
    if (map.has(key)) map.delete(key);
    map.set(key, { value, at: t });
    evict(t);
    return this;
  }

  function peek(key) {
    const e = map.get(key);
    if (!e) return undefined;
    if (expired(e, now())) {
      map.delete(key);
      return undefined;
    }
    return e.value;
  }

  return {
    get,
    set,
    peek,
    has(key) { return get(key) !== undefined || (map.has(key) && !expired(map.get(key), now())); },
    delete(key) { return map.delete(key); },
    clear() { map.clear(); },
    prune() { evict(now()); },
    get size() { return map.size; },
    keys() { return map.keys(); },
    values() {
      const out = [];
      for (const e of map.values()) out.push(e.value);
      return out;
    },
    entries() {
      const out = [];
      for (const [k, e] of map) out.push([k, e.value]);
      return out;
    },
    max,
    ttlMs,
  };
}

/** Drop oldest insertion-order keys until size <= max. */
function trimMap(map, max) {
  const cap = Number(max) > 0 ? Math.floor(Number(max)) : 0;
  if (!map || !cap) return 0;
  let n = 0;
  while (map.size > cap) {
    map.delete(map.keys().next().value);
    n += 1;
  }
  return n;
}

function ageMs(ageOf, value, key) {
  const at = Number(typeof ageOf === "function" ? ageOf(value, key) : 0);
  if (!Number.isFinite(at) || at <= 0) return Number.POSITIVE_INFINITY;
  return at;
}

/**
 * Optionally drop entries older than ttlMs (rows with no timestamp are not
 * expired), then evict just enough unprotected oldest rows to get under max.
 */
function trimMapByAge(map, opts) {
  const o = opts || {};
  const t = Number(o.now) || Date.now();
  const ttl = Number(o.ttlMs) > 0 ? Number(o.ttlMs) : 0;
  const max = Number(o.max) > 0 ? Math.floor(Number(o.max)) : 0;
  const ageOf = typeof o.ageOf === "function" ? o.ageOf : () => t;
  const keep = typeof o.keep === "function" ? o.keep : null;
  let n = 0;
  if (ttl) {
    for (const [k, v] of map) {
      if (keep && keep(k, v)) continue;
      const at = ageMs(ageOf, v, k);
      if (at !== Number.POSITIVE_INFINITY && t - at > ttl) {
        map.delete(k);
        n += 1;
      }
    }
  }
  if (max && map.size > max) {
    const rows = [];
    for (const [k, v] of map) rows.push({ k, v, at: ageMs(ageOf, v, k) });
    rows.sort((a, b) => a.at - b.at);
    for (const row of rows) {
      if (map.size <= max) break;
      if (keep && keep(row.k, row.v)) continue;
      map.delete(row.k);
      n += 1;
    }
  }
  return n;
}

module.exports = { createBoundedMap, trimMap, trimMapByAge };
