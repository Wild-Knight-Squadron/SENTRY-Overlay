// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * telemetry-session-check.js — [TEL-138-07].
 *
 * Local, diagnostic-only check that the live telemetry stream and the
 * Game.log the Overlay already reads come from the same game session.
 *
 * How it works: the telemetry ship name ends in a per-session entity id
 * (internal to the reader, see ). Game.log carries lines like
 * "SetVehicleSpawningInformations - VehicleEntityId: [<id>]" and object
 * names with the same id. If the reader's current ship id appears in the
 * current Game.log, the answer is "yes"; if Game.log is readable but the
 * id never appears after a short window, "no"; otherwise "unknown".
 *
 * Privacy rules (ticket ):
 * - Never uploads, never logs the id, never links it to a GEID, never uses
 * it for identity. The raw ship name stays in the main process; only the
 * yes/no/unknown result crosses to the diagnostics view.
 * - No network: the check only reads a local file through the injected
 * reader. Nothing in this module imports fetch, http or Electron.
 * - Off by default: the caller gates every check on a dev setting.
 */

// A raw entity id: 9+ digits (the suffix on telemetry ship/seat/weapon
// names, e.g. "SynthHull-123456789"). Mirrors the state layer's stripping
// rule so both sides agree on what counts as an id.
const ENTITY_ID_RE = /\d{9,}/g;

// Game.log line shapes that carry the id (synthetic samples only, ticket
// body). The match returns the FIRST id found on the line, or null.
function idFromGameLogLine(line) {
  if (typeof line !== "string" || line === "") return null;
  if (!/VehicleEntityId|ObjectCreation|EntityId|Spawn/i.test(line)) return null;
  const found = line.match(ENTITY_ID_RE);
  if (!found || found.length === 0) return null;
  return found[0];
}

// Pull the 9+ digit entity id out of a raw telemetry ship name
// (internal to the main process only; never export the raw name).
// "SynthHull-123456789" -> "123456789"; a bare id works too; no id -> "".
function extractEntityId(rawShipName) {
  if (typeof rawShipName !== "string" || rawShipName === "") return "";
  const found = rawShipName.match(ENTITY_ID_RE);
  if (!found || found.length === 0) return "";
  return found[found.length - 1];
}

/**
 * Check whether the current ship's entity id appears in the current
 * Game.log.
 *
 * options:
 * - readGameLog(): optional injected reader. Returns the current Game.log
 * text, or null/undefined when the log is not readable. Must be a local
 * file read; no networking happens in this module by construction.
 * - internalShipName(): string; the raw ship name from the state layer
 * ( getInternalShipName). Empty/missing -> unknown.
 * - windowMs: how long to wait for a late Game.log write before answering
 * "no" (default 5000). The window only matters when the log was readable
 * but the id was not found on the first pass.
 * - sleep(ms): optional injected delay used for the window (tests pass a
 * fake). Defaults to a real timer.
 * - pollMs: delay between re-reads inside the window (default 1000).
 *
 * Returns { answer: "yes" | "no" | "unknown", reason: string }. The reason
 * never contains the entity id, the raw ship name or any Game.log content.
 */
async function checkSameSession(options = {}) {
  const readGameLog = typeof options.readGameLog === "function" ? options.readGameLog : null;
  const getInternalShipName = typeof options.internalShipName === "function"
    ? options.internalShipName
    : () => "";
  const windowMs = Number.isFinite(options.windowMs) && options.windowMs >= 0
    ? options.windowMs
    : 5000;
  const sleep = typeof options.sleep === "function" ? options.sleep : (ms) => new Promise((r) => setTimeout(r, ms));
  const pollMs = Number.isFinite(options.pollMs) && options.pollMs > 0 ? options.pollMs : 1000;

  const entityId = extractEntityId(getInternalShipName());
  if (!entityId) {
    return { answer: "unknown", reason: "no telemetry ship yet" };
  }

  if (!readGameLog) {
    return { answer: "unknown", reason: "Game.log reader unavailable" };
  }

  let text;
  try {
    text = readGameLog();
  } catch (_err) {
    return { answer: "unknown", reason: "Game.log not readable" };
  }
  if (typeof text !== "string" || text === "") {
    return { answer: "unknown", reason: "Game.log not readable" };
  }

  // First pass: scan every line of the current Game.log.
  if (lineHasId(text, entityId)) {
    return { answer: "yes", reason: "ship entity id found in the current Game.log" };
  }

  // Short window: Game.log may lag the telemetry by a few seconds.
  const deadline = Date.now() + windowMs;
  while (Date.now() < deadline) {
    await sleep(Math.min(pollMs, Math.max(1, deadline - Date.now())));
    let next;
    try {
      next = readGameLog();
    } catch (_err) {
      next = null;
    }
    if (typeof next === "string" && next !== "" && lineHasId(next, entityId)) {
      return { answer: "yes", reason: "ship entity id found in the current Game.log" };
    }
  }

  return { answer: "no", reason: "Game.log readable but the ship entity id never appeared" };
}

// Scan a Game.log text for the id. Never returns the line or the id.
function lineHasId(text, entityId) {
  if (typeof text !== "string" || text === "" || typeof entityId !== "string" || entityId === "") {
    return false;
  }
  // Fast pre-check: the id must be present somewhere before scanning lines.
  if (!text.includes(entityId)) return false;
  const lines = text.split("\n");
  for (const line of lines) {
    const id = idFromGameLogLine(line);
    if (id !== null && id === entityId) return true;
  }
  return false;
}

module.exports = {
  checkSameSession,
  extractEntityId,
  idFromGameLogLine,
  ENTITY_ID_RE,
};