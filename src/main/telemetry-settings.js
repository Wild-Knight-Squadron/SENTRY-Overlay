// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Keep the display vocabulary aligned with the local reader. The grpc
// dependency remains lazy and no discovery data includes decoded game values.
const { STATES: READER_STATES } = require("./sc-telemetry");
const SETTINGS_KEY = "gameTelemetryEnabled";

const STATUS_LABELS = Object.freeze({
  off: "Off",
  checking: "Checking installation…",
  "game-not-running": "Game not running",
  "not-enabled": "Not enabled in game",
  "invalid-port": "Invalid local telemetry port",
  connecting: "Connecting…",
  "connection-error": "Connection failed · retrying",
  "authentication-required": "Game telemetry passphrase required",
  "waiting-for-spawn": "Waiting for spawn",
  receiving: "Receiving",
});
const STATUS_ORDER = Object.freeze(Object.keys(STATUS_LABELS));

function normalizeGameTelemetryEnabled(value) {
  return value === true;
}

// Live service evidence wins over stale settings or incomplete process visibility.
// Only an explicit disabled flag justifies the disabled label.
function statusFor(enabled, readerState, discovery = {}) {
  if (!normalizeGameTelemetryEnabled(enabled)) return "off";
  if ([READER_STATES.RECEIVING, READER_STATES.WAITING_FOR_SPAWN, READER_STATES.AUTH_REQUIRED].includes(readerState)) return readerState;
  if (discovery.port === null) return "invalid-port";
  if (discovery.running === false) return "game-not-running";
  if (discovery.enabled === false) return "not-enabled";
  if (readerState === READER_STATES.ERROR) return "connection-error";
  return readerState === READER_STATES.CONNECTING ? "connecting" : "checking";
}

function statusLabel(status) {
  const s = String(status || "");
  return Object.prototype.hasOwnProperty.call(STATUS_LABELS, s) ? STATUS_LABELS[s] : STATUS_LABELS.off;
}

/**
 * The action a settings flip requires. Pure: main.js performs it.
 * Returns "start" | "stop" | null (null = nothing to do).
 */
function telemetrySwitchAction(nextEnabled, prevEnabled) {
  const next = normalizeGameTelemetryEnabled(nextEnabled);
  const prev = normalizeGameTelemetryEnabled(prevEnabled);
  if (next === prev) return null;
  return next ? "start" : "stop";
}

module.exports = {
  SETTINGS_KEY,
  READER_STATES,
  STATUS_LABELS,
  STATUS_ORDER,
  normalizeGameTelemetryEnabled,
  statusFor,
  statusLabel,
  telemetrySwitchAction,
};
