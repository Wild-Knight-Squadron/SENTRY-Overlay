// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * In-memory ring buffer for the Events view. Nothing is written to disk.
 * Display-only: never uploaded or shared.
 * Order: newest-first by event timestamp (Events view default), then later
 * seq when timestamps match. The ring still drops the oldest row when full.
 */

const DEFAULT_CAP = 500;

/**
 * Stable identity for one Events row. Same source + type + (server event id
 * or log-line timestamp + text) is the same event, even when receive time
 * differs. Keep-alives that invent a new Date.now() ts are skipped earlier.
 */
function eventIdentity(row) {
  const source = String((row && row.source) || "gamelog");
  const type = String((row && row.type) || "other");
  const eventId = String((row && (row.eventId || row.serverId || row.event_id)) || "").trim();
  if (eventId && !/^n\d+$/i.test(eventId)) return `${source}\0${type}\0id:${eventId}`;
  const stamp = Number(row && (row.logTs != null && row.logTs !== "" ? row.logTs : row.ts)) || 0;
  const text = String((row && row.text) || "").trim();
  return `${source}\0${type}\0ts:${stamp}\0${text}`;
}

function compareNarrativeRows(a, b) {
  const ta = Number(a && a.ts) || 0;
  const tb = Number(b && b.ts) || 0;
  if (ta !== tb) return tb - ta;
  const sa = Number(a && a.seq) || 0;
  const sb = Number(b && b.seq) || 0;
  if (sa !== sb) return sb - sa;
  return String((b && b.id) || "").localeCompare(String((a && a.id) || ""));
}

function createNarrativeBuffer(opts) {
  const requested = Number(opts && opts.cap);
  const cap = Number.isFinite(requested) && requested > 0
    ? Math.min(5000, Math.max(1, requested))
    : DEFAULT_CAP;
  const dedupeMs = Number(opts && opts.dedupeMs) >= 0 ? Number(opts.dedupeMs) : 2000;
  const items = [];
  const seen = new Set();
  let seq = 0;

  function forgetIdentity(item) {
    if (item && item.identity) seen.delete(item.identity);
  }

  function push(rows) {
    const added = [];
    const list = Array.isArray(rows) ? rows : [rows];
    for (const row of list) {
      if (!row || typeof row !== "object") continue;
      const text = String(row.text || "").trim();
      if (!text) continue;
      const ts = Number(row.ts) || Date.now();
      const type = String(row.type || "other");
      const source = String(row.source || "gamelog");
      const eventId = String(row.eventId || row.serverId || "").trim();
      const logTs = Number(row.logTs) || ts;
      const collapseKey = String(row.collapseKey || "").trim();
      const collapseMs = Number(row.collapseMs) > 0 ? Number(row.collapseMs) : 0;
      if (collapseKey && collapseMs) {
        const prev = items.find((item) => (
          item.collapseKey === collapseKey
          && Math.abs(ts - (Number(item.lastTs || item.ts) || 0)) < collapseMs
        ));
        if (prev) {
          prev.count = (Number(prev.count) || 1) + 1;
          prev.baseText = prev.baseText || String(prev.text || "").replace(/\s+\(x\d+\)$/i, "");
          prev.text = `${prev.baseText} (x${prev.count})`;
          prev.lastTs = ts;
          added.push(prev);
          continue;
        }
      }
      const identity = eventIdentity({ source, type, eventId, logTs, text });
      if (seen.has(identity)) continue;
      if (dedupeMs > 0 && items.some((prev) => (
        prev.text === text && prev.type === type && prev.source === source
        && Math.abs(ts - (prev.ts || 0)) < dedupeMs
      ))) continue;
      seq += 1;
      const item = {
        id: row.id || `n${seq}`,
        seq,
        ts,
        logTs,
        lastTs: ts,
        eventId,
        identity,
        collapseKey,
        count: 1,
        baseText: String(row.baseText || text).replace(/\s+\(x\d+\)$/i, ""),
        type,
        typeLabel: String(row.typeLabel || type),
        source,
        sourceLabel: String(row.sourceLabel || ""),
        sourceSecondary: String(row.sourceSecondary || ""),
        observed: Array.isArray(row.observed)
          ? row.observed.map((item) => {
            if (typeof item === "string") {
              const label = item.trim();
              return label ? { kind: "value", key: label, label } : null;
            }
            const label = String((item && (item.label || item.key)) || "").trim();
            if (!label) return null;
            return {
              kind: String((item && item.kind) || "value"),
              key: String((item && item.key) || label),
              label,
            };
          }).filter(Boolean)
          : [],
        text,
        category: String(row.category || type),
      };
      items.push(item);
      seen.add(identity);
      added.push(item);
    }
    items.sort(compareNarrativeRows);
    while (items.length > cap) forgetIdentity(items.pop());
    return added;
  }

  function list(filter) {
    const type = filter && filter.type && filter.type !== "all" ? String(filter.type) : "";
    const out = type ? items.filter((item) => item.type === type) : items.slice();
    return out.slice().sort(compareNarrativeRows);
  }

  function types() {
    const seen = [];
    const have = new Set();
    for (const item of items) {
      if (have.has(item.type)) continue;
      have.add(item.type);
      seen.push({ id: item.type, label: item.typeLabel || item.type });
    }
    return seen;
  }

  function clear() {
    items.length = 0;
    seen.clear();
  }

  function removeShared() {
    let n = 0;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (String(items[i].source || "") === "shared") {
        forgetIdentity(items[i]);
        items.splice(i, 1);
        n += 1;
      }
    }
    return n;
  }

  return {
    push,
    list,
    types,
    clear,
    removeShared,
    size: () => items.length,
    cap,
  };
}

module.exports = { createNarrativeBuffer, DEFAULT_CAP, compareNarrativeRows, eventIdentity };
