// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * "Last seen in-game": contact-report places from SENTRY, per
 * citizen. Only asked for while Intel sharing is on and the user is signed in;
 * the server only answers with reports this user may see. When the gate
 * closes, everything learned is dropped at once so nothing shows afterwards.
 * Electron-free so node can unit-test it.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.LastSeenReports = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const TTL_MS = 2 * 60 * 1000;
  const BATCH = 50;
  const CACHE_MAX = 300;
  const HANDLE_RE = /^[A-Za-z0-9_-]{1,60}$/;

  function create(opts) {
    const fetchFn = opts && opts.fetch;
    const clock = (opts && opts.now) || (() => Date.now());
    const cache = new Map(); // lower handle -> { location, at, checkedAt }
    let open = false;
    let busy = false;

    function setGate(isOpen) {
      const next = Boolean(isOpen);
      if (!next) cache.clear();
      open = next;
    }

    function get(handle) {
      if (!open) return null;
      const key = String(handle || "").toLowerCase();
      const hit = cache.get(key);
      if (!hit) return null;
      cache.delete(key);
      cache.set(key, hit);
      return hit.location ? { location: hit.location, at: hit.at } : null;
    }

    async function refresh(handles) {
      if (!open || busy || typeof fetchFn !== "function") return false;
      const now = clock();
      const due = [];
      const seen = new Set();
      for (const h of handles || []) {
        const name = String(h || "").trim();
        const key = name.toLowerCase();
        if (!HANDLE_RE.test(name) || seen.has(key)) continue;
        seen.add(key);
        const hit = cache.get(key);
        if (hit && now - hit.checkedAt < TTL_MS) continue;
        due.push(name);
        if (due.length >= BATCH) break;
      }
      if (!due.length) return false;
      busy = true;
      let changed = false;
      try {
        const res = (await fetchFn(due)) || {};
        if (!open) return false; // sharing was turned off while we waited
        const byKey = {};
        for (const [k, v] of Object.entries(res)) byKey[String(k).toLowerCase()] = v;
        for (const name of due) {
          const key = name.toLowerCase();
          const v = byKey[key];
          const at = v && v.at ? Date.parse(v.at) || 0 : 0;
          const location = v && typeof v.location === "string" ? v.location.slice(0, 200) : "";
          const before = cache.get(key);
          if (!before || before.location !== location || before.at !== at) changed = true;
          cache.set(key, { location, at, checkedAt: now });
        }
        while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      } catch {
        // keep what we had; try again after TTL
        for (const name of due) {
          const key = name.toLowerCase();
          const before = cache.get(key) || { location: "", at: 0 };
          cache.set(key, { ...before, checkedAt: now });
        }
      } finally {
        busy = false;
      }
      return changed;
    }

    return { setGate, get, refresh, size: () => cache.size, isOpen: () => open };
  }

  return { create, TTL_MS, BATCH, CACHE_MAX };
});
