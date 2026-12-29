// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.140 (DEV-NEXT-TAG-1): retention for in-game name tags (reader host).
 *
 * The overlay replaces its whole tag set with every payload, so a reader
 * pass that missed a name (SENTRY backoff, OCR drop, a lookup that failed)
 * used to make its tag vanish right away, a second or two after the tag
 * first appeared. This module tracks when each tag was last seen by a
 * pass and keeps the tag's last payload entry for a short hold window
 * (DEFAULT_HOLD_MS, longer than one scan interval) instead: a single
 * missed pass no longer removes a tag that is still on screen, and a tag
 * is dropped once it has not been seen for the full hold window.
 *
 * Names the reader explicitly flags as gone (deferred = no longer on
 * screen, tag === false = looked up only) are retired immediately, and
 * an explicit clear (scanner off, sign-out, reader stop) removes
 * everything at once.
 *
 * Pure and synchronous: no timers, no Electron, no network. Loaded as a
 * plain script in index.html / reader.html before app.js, and
 * require-able for unit tests. Local drawing only - nothing here touches
 * telemetry.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TagRetention = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // Longer than one scan interval (default 1600 ms) so a single missed
  // pass, or a pass skipped for SENTRY backoff, keeps the tag up.
  const DEFAULT_HOLD_MS = 5000;

  function keyOf(tag) {
    return String((tag && tag.handle) || "").trim().toLowerCase();
  }

  function createRetention() {
    return { map: new Map() };
  }

  // Stamp every tag of the current pass as seen at nowMs (the last
  // payload entry for that name is the one this pass sent).
  function applyPass(state, tags, nowMs) {
    if (!state || !state.map || !Array.isArray(tags)) return;
    for (const tag of tags) {
      const k = keyOf(tag);
      if (!k) continue;
      state.map.set(k, { tag: tag, lastSeen: nowMs });
    }
  }

  // Immediately forget names the reader flagged as gone this pass.
  function retire(state, tags) {
    if (!state || !state.map || !Array.isArray(tags)) return;
    for (const tag of tags) {
      const k = keyOf(tag);
      if (k) state.map.delete(k);
    }
  }

  // Tags not part of the current pass that are still inside the hold
  // window; expired entries are dropped from the state.
  function retainedTags(state, nowMs, holdMs, current) {
    const out = [];
    if (!state || !state.map) return out;
    const hold = Number.isFinite(holdMs) ? holdMs : DEFAULT_HOLD_MS;
    const currentKeys = new Set();
    if (Array.isArray(current)) {
      for (const t of current) {
        const k = keyOf(t);
        if (k) currentKeys.add(k);
      }
    }
    const stale = [];
    for (const [k, entry] of state.map) {
      if (nowMs - entry.lastSeen >= hold) {
        stale.push(k);
        continue;
      }
      if (currentKeys.has(k)) continue;
      out.push(entry.tag);
    }
    for (const k of stale) state.map.delete(k);
    return out;
  }

  // Merge updated tag entries into the last full payload: every tag of
  // the base is kept, and an updated entry replaces its base entry by
  // handle. Nothing new is added - the overlay must never resurrect a
  // tag the reader no longer shows. With no full payload at all (the
  // first pass never sent), the updated tags are the current set.
  function repaintWith(base, updates) {
    const baseArr = Array.isArray(base) ? base : [];
    const upd = Array.isArray(updates) ? updates : [];
    if (!baseArr.length) return upd.slice();
    const byKey = new Map();
    for (const u of upd) {
      const k = keyOf(u);
      if (k) byKey.set(k, u);
    }
    const out = [];
    for (const t of baseArr) {
      const k = keyOf(t);
      out.push((k && byKey.has(k)) ? { ...t, ...byKey.get(k) } : t);
    }
    return out;
  }

  function clear(state) {
    if (state && state.map) state.map.clear();
  }

  return {
    createRetention,
    applyPass,
    retire,
    retainedTags,
    repaintWith,
    clear,
    keyOf,
    DEFAULT_HOLD_MS,
  };
});
