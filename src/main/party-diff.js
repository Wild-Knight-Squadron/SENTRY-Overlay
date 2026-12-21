// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Derive party join/leave Events from roster changes when Game.log did not
 * name the member on the same line (markers first, handle later).
 * Display-only: never uploaded. First snapshot after start or after you
 * leave/join a new party is stored, not emitted.
 */

function norm(handle) {
  return String(handle || "").trim().toLowerCase();
}

function namedPartyMembers(book) {
  if (!book || typeof book.list !== "function") return [];
  const out = [];
  const seen = new Set();
  for (const row of book.list(0) || []) {
    if ((row.kind || "player") === "ship") continue;
    if (!row.party) continue;
    const handle = String(row.handle || "").trim();
    const key = norm(handle);
    if (!handle || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(handle);
  }
  return out;
}

function partyIsActive(book) {
  if (!book) return false;
  if (typeof book.partySummary === "function") {
    const s = book.partySummary() || {};
    if (s.active) return true;
    if (Number(s.members) > 0 || Number(s.named) > 0) return true;
  }
  return namedPartyMembers(book).length > 0;
}

function createPartyDiff() {
  let primed = false;
  const prev = new Map(); // lower -> display handle

  function reset() {
    primed = false;
    prev.clear();
  }

  function sync(book, opts) {
    const ts = Number(opts && opts.now) || Date.now();
    const active = partyIsActive(book);
    const members = namedPartyMembers(book);
    if (!active) {
      reset();
      return [];
    }
    const next = new Map();
    for (const handle of members) next.set(norm(handle), handle);
    if (!primed) {
      primed = true;
      prev.clear();
      for (const [k, h] of next) prev.set(k, h);
      return [];
    }
    const events = [];
    for (const [key, handle] of next) {
      if (!prev.has(key)) {
        events.push({
          type: "party",
          action: "in",
          handle,
          via: "party-diff",
          ts,
        });
      }
    }
    for (const [key, handle] of prev) {
      if (!next.has(key)) {
        events.push({
          type: "party",
          action: "out",
          handle,
          via: "party-diff",
          ts,
        });
      }
    }
    prev.clear();
    for (const [k, h] of next) prev.set(k, h);
    return events;
  }

  return {
    sync,
    reset,
    primed: () => primed,
    size: () => prev.size,
    namedPartyMembers,
  };
}

module.exports = { createPartyDiff, namedPartyMembers, partyIsActive };
