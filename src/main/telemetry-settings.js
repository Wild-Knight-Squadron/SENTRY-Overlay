// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * TEL-138-04 (): the Options switch for local game telemetry.
 *
 * Pure module (no Electron, no grpc): owns the settings key `gameTelemetryEnabled`
 * (off by default), maps reader states onto the Options status line, and maps
 * switch flips onto reader start/stop actions. main.js owns the real reader
 * and feeds it through applyTelemetrySwitch.
 *
 * Privacy rules (ticket ):
 * - The reader only talks to the game on this PC (loopback); nothing here
 * sends data anywhere.
 * - The status line only ever shows the four reader-visible states; decoded
 * telemetry values are never part of it.
 */

const SETTINGS_KEY = "***";

// Reader-visible states (src/main/sc-telemetry.js STATES). The Options status
// line renders only these four; "connecting" and "error" are shown as
// "Not enabled in game" because from the user's point of view they mean the
// game has not opened the telemetry stream (yet).
const READER_STATES = Object.freeze({
  OFF: "off",
  CONNECTING: "connecting",
  WAITING_FOR_SPAWN: "waiting-for-spawn",
  RECEIVING: "receiving",
  ERROR: "error",
});

const STATUS_LABELS = Object.freeze({
  off: "Off",
  "not-enabled": "Not enabled in game",
  "waiting-for-spawn": "Waiting for spawn",
  receiving: "Receiving",
});

const STATUS_ORDER = Object.freeze(["off", "not-enabled", "waiting-for-spawn", "receiving"]);

function normalizeGameTelemetryEnabled(value) {
  return value === true;
}

/**
 * The Options status line value for the current switch + reader state.
 * Returns one of "off" | "not-enabled" | "waiting-for-spawn" | "receiving".
 */
function statusFor(enabled, readerState) {
  if (!normalizeGameTelemetryEnabled(enabled)) return "off";
  const state = String(readerState || READER_STATES.OFF);
  if (state === READER_STATES.RECEIVING) return "receiving";
  if (state === READER_STATES.WAITING_FOR_SPAWN) return "waiting-for-spawn";
  // off, connecting, error all read as "not enabled in game" here.
  return "not-enabled";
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
