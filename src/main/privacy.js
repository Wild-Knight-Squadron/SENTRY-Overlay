// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.113 Options -> Data & Privacy. Pure helpers so the rules
// are unit-tested: which telemetry kinds may leave, what an opt-out purges from
// the local debug upload queue, and the throttle for forwarded client logs.

const BASE_TELEMETRY = ["app.start", "app.stop", "crash.", "error.", "update.", "auth.", "health."];
const EXTRA_TELEMETRY = ["app.usage", "config.", "upload.", "perf.", "net.", "reader.", "rate_limit."];
const DEBUG_GAMELOG_PATHS = ["/api/v1/overlay/verbose-tail"];
// 0.1.119: parsepack unknowns are their own opt-in (parsepackUnknownsForward).
const UNKNOWNS_PATHS = ["/api/v1/overlay/parsepack/unknowns"];
const TELEMETRY_PATH = "/api/v1/overlay/telemetry";
const AUTO_FORWARD_MIN_MS = 30 * 60 * 1000;

function matches(kind, list) {
  const k = String(kind || "");
  return list.some((p) => (p.endsWith(".") ? k.startsWith(p) : k === p));
}

function telemetryTier(kind) {
  if (matches(kind, BASE_TELEMETRY)) return "health";
  if (matches(kind, EXTRA_TELEMETRY)) return "extra";
  return "extra"; // unknown kinds need the opt-in
}

function telemetryKindAllowed(kind, settings) {
  const s = settings || {};
  // 0.1.119: every debug output is off by default, health too.
  if (telemetryTier(kind) === "health") return s.healthTelemetry === true;
  return s.telemetryExtra === true;
}

/**
 * Opting out stops new items AND purges what is still waiting in the local
 * queue (debug-upload-queue.json). Reason: the user withdrew consent before
 * those items left the PC, so sending them later would go against the choice
 * they just made; keeping them on disk for a possible later opt-in gains
 * nothing worth that. Returns a prune callback for the debug spool:
 * false = drop the item, otherwise the (possibly trimmed) item to keep.
 */
function spoolPruner(settings) {
  const s = settings || {};
  return (item) => {
    if (!item || !item.path) return false;
    const path = String(item.path);
    if (s.gameLogDebugForward !== true && DEBUG_GAMELOG_PATHS.includes(path)) return false;
    if (s.parsepackUnknownsForward !== true && (UNKNOWNS_PATHS.includes(path) || item.unknowns)) return false;
    if (path === TELEMETRY_PATH && item.body && Array.isArray(item.body.events)) {
      const events = item.body.events.filter((e) => e && telemetryKindAllowed(e.kind, s));
      if (!events.length) return false;
      if (events.length !== item.body.events.length) return { ...item, body: { ...item.body, events } };
    }
    return item;
  };
}

function optOutsTurnedOff(prev, next) {
  const p = prev || {};
  const n = next || {};
  const off = [];
  if (p.gameLogDebugForward === true && n.gameLogDebugForward !== true) off.push("debug_gamelog");
  // 0.1.140 (READER-1, ticket 1422): reader debug capture is removed, so the
  // debug_screenshots opt-out is gone with it.
  if (p.telemetryExtra === true && n.telemetryExtra !== true) off.push("telemetry_extra");
  if (p.parsepackUnknownsForward === true && n.parsepackUnknownsForward !== true) off.push("debug_unknowns");
  if (p.healthTelemetry === true && n.healthTelemetry !== true) off.push("telemetry_health");
  if (p.forwardClientLogs === true && n.forwardClientLogs !== true) off.push("client_logs");
  return off;
}

/**
 * 0.1.119 one-time settings migration (: all debug outputs off
 * by default). Health telemetry used to default ON and older versions stored
 * that default, so a stored true cannot tell "chosen" from "default": it is
 * switched off unless the user explicitly chose it (healthTelemetryChosen).
 * Parsepack unknowns get their own switch, copied 1:1 from the old shared
 * Game.log debug switch so nobody's choice changes.
 */
function migrateSettings0119(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const out = {};
  if (r.settingsMigrated0119 !== true) {
    out.healthTelemetry = r.healthTelemetryChosen === true && r.healthTelemetry === true;
    out.parsepackUnknownsForward = r.gameLogDebugForward === true;
    out.settingsMigrated0119 = true;
  } else {
    out.healthTelemetry = r.healthTelemetry === true;
    out.parsepackUnknownsForward = r.parsepackUnknownsForward === true;
    out.settingsMigrated0119 = true;
  }
  out.healthTelemetryChosen = r.healthTelemetryChosen === true;
  return out;
}

function createAutoForward(opts) {
  const o = opts || {};
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const enabled = typeof o.enabled === "function" ? o.enabled : () => false;
  let lastAt = null;
  return {
    // A crash or error happened: should we forward the client log tail now?
    shouldSend() {
      if (!enabled()) return false;
      const t = now();
      if (lastAt !== null && t - lastAt < AUTO_FORWARD_MIN_MS) return false;
      lastAt = t;
      return true;
    },
    reset() { lastAt = null; },
  };
}

module.exports = {
  telemetryKindAllowed,
  telemetryTier,
  spoolPruner,
  optOutsTurnedOff,
  createAutoForward,
  migrateSettings0119,
  AUTO_FORWARD_MIN_MS,
  DEBUG_GAMELOG_PATHS,
  UNKNOWNS_PATHS,
  BASE_TELEMETRY,
  EXTRA_TELEMETRY,
};
