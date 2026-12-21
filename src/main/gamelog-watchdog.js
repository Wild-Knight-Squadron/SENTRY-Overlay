// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.117: intel sharing was on, the Overlay was
 * signed in and receiving other people's intel, but it never read a single
 * Game.log line, so nothing was shared and the user had no idea why.
 *
 * evaluate() is pure. It returns "" (fine) or a short warning when sharing is on
 * and the Game.log is not being read although the game looks active:
 * - Tail Game.log is off or failed (not found / read error), or
 * - the file grows but our read offset has not moved for > 2 min, or
 * - no Game.log line for > 2 min while shared intel from others keeps arriving
 * (so the game session is expected) and the file we watch is not changing
 * (wrong path, e.g. LIVE vs PTU or another drive).
 */

const STALL_MS = 2 * 60 * 1000;
const WARNING = "Not reading Game.log: check path in Options";

function evaluate(s) {
  const st = s || {};
  if (!st.sharingOn || !st.signedIn) return "";
  const now = Number(st.now) || Date.now();
  const started = Number.isFinite(Number(st.startedAt)) && st.startedAt !== null && st.startedAt !== undefined ? Number(st.startedAt) : now;
  const runningFor = now - started;
  if (runningFor < STALL_MS) return "";
  if (!st.tailEnabled) return `${WARNING} (Tail Game.log is off).`;
  if (st.tailError) return `${WARNING} (${String(st.tailError).slice(0, 80)}).`;
  const lastLine = Number(st.lastLineAt) || 0;
  const quietFor = now - (lastLine || started);
  if (quietFor < STALL_MS) return "";
  const fileChangedAt = Number(st.fileMtimeMs) || 0;
  if (fileChangedAt && now - fileChangedAt < STALL_MS) return `${WARNING} (the file changes but no lines were read).`;
  const remoteAt = Number(st.lastRemoteIntelAt) || 0;
  if (remoteAt && now - remoteAt < STALL_MS) return `${WARNING} (no lines for ${Math.round(quietFor / 60000)} min while shared intel is arriving).`;
  return "";
}

function createGameLogWatchdog(opts) {
  const o = opts || {};
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const startedAt = now();
  let lastOffset = -1;
  let lastLineAt = 0;
  let lastRemoteIntelAt = 0;
  let tailError = "";
  let current = "";

  function noteStatus(payload) {
    const p = payload || {};
    tailError = p.ok === false ? String(p.error || "read error") : "";
  }
  function noteLines() { lastLineAt = now(); }
  function noteRemoteIntel() { lastRemoteIntelAt = now(); }

  function tick(state) {
    const st = state || {};
    const tail = st.tail || {};
    const off = Number(tail.offset);
    if (Number.isFinite(off) && off !== lastOffset) {
      if (lastOffset >= 0 && off > lastOffset) lastLineAt = now();
      lastOffset = off;
    }
    const mt = tail.mtime ? Date.parse(tail.mtime) : 0;
    const next = evaluate({
      sharingOn: st.sharingOn,
      signedIn: st.signedIn,
      tailEnabled: Boolean(tail.enabled),
      tailError,
      lastLineAt,
      fileMtimeMs: Number.isFinite(mt) ? mt : 0,
      lastRemoteIntelAt,
      startedAt,
      now: now(),
    });
    const changed = next !== current;
    current = next;
    return { warning: current, changed };
  }

  return { tick, noteStatus, noteLines, noteRemoteIntel, warning: () => current };
}

module.exports = { evaluate, createGameLogWatchdog, STALL_MS, WARNING };
