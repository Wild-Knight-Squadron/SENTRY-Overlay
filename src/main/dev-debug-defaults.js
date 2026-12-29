// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * DEV-NEXT-DBG-1: development-build debug defaults.
 *
 * A development build (build-info channel "development") or the selected
 * Development release channel (stored as "testing") is "development mode".
 * In development mode, local debug logging and the three SENTRY debug uploads
 * are ON by default. An explicitly stored user choice (true or false) always
 * wins. Stable builds on the Stable channel keep every one of them OFF by
 * default, and effective defaults are never written back into settings.json
 * as if the user had chosen them.
 *
 * Star Citizen telemetry (healthTelemetry, telemetryExtra,
 * telemetrySessionCheck and the gameTelemetry* settings) is NOT part of
 * this module and is never touched here: it stays strictly local and is
 * never uploaded, shared or streamed.
 */

const { stored } = require("./settings-defaults");

// The one local-only debug switch plus the three SENTRY debug uploads.
// (reader debug capture was removed with ticket 1422; SENTRY uses IRIS now.)
const DEV_DEBUG_KEYS = Object.freeze([
  "localDebugLogging",
  "gameLogDebugForward",
  "parsepackUnknownsForward",
  "forwardClientLogs",
]);

function isDevelopmentBuild(buildChannel) {
  return buildChannel === "development";
}

/** Development mode = development build OR Development release channel. */
function isDevelopmentMode(input) {
  const s = input && typeof input === "object" ? input : {};
  return isDevelopmentBuild(s.buildChannel) || s.updateChannel === "testing";
}

/**
 * Effective value for each key: a stored user choice (true or false) wins;
 * otherwise the development-mode default (on in development mode, off on
 * stable). Only DEV_DEBUG_KEYS are considered.
 */
function effectiveValues(parsed, devMode) {
  const out = {};
  for (const key of DEV_DEBUG_KEYS) {
    out[key] = stored(parsed, key) ? Boolean(parsed[key]) : Boolean(devMode);
  }
  return out;
}

/** The DEV_DEBUG_KEYS the user explicitly stored in the settings file. */
function storedKeys(parsed) {
  const out = new Set();
  for (const key of DEV_DEBUG_KEYS) {
    if (stored(parsed, key)) out.add(key);
  }
  return out;
}

/**
 * Apply the effective values to a settings object in place. Returns the list
 * of keys that took the development default (the ones the user never stored).
 */
function applyDefaults(settings, parsed, devMode) {
  const values = effectiveValues(parsed, devMode);
  const applied = [];
  for (const key of DEV_DEBUG_KEYS) {
    settings[key] = Boolean(values[key]);
    if (!stored(parsed, key) && values[key]) applied.push(key);
  }
  return applied;
}

/**
 * Never persist an effective default as if the user had chosen it: drop the
 * keys the user never explicitly stored from a would-be saved settings copy.
 */
function stripUnstored(out, storedSet) {
  const have = storedSet && typeof storedSet.has === "function" ? storedSet : new Set();
  for (const key of DEV_DEBUG_KEYS) {
    if (!have.has(key)) delete out[key];
  }
  return out;
}

/** Gate for the extra local debug log lines (pure; settings already normalized). */
function shouldDebugLog(settings) {
  return Boolean(settings && settings.localDebugLogging === true);
}

/**
 * Read the build channel from the first readable build-info.json candidate.
 * Missing or unreadable files keep the safe default: stable.
 */
function readBuildChannel(candidates) {
  for (const p of Array.isArray(candidates) ? candidates : []) {
    if (!p) continue;
    try {
      const info = JSON.parse(require("fs").readFileSync(p, "utf8"));
      if (info && typeof info.channel === "string") {
        return info.channel === "development" ? "development" : "stable";
      }
    } catch {
      /* try the next candidate */
    }
  }
  return "stable";
}

module.exports = {
  DEV_DEBUG_KEYS,
  isDevelopmentBuild,
  isDevelopmentMode,
  effectiveValues,
  storedKeys,
  applyDefaults,
  stripUnstored,
  shouldDebugLog,
  readBuildChannel,
};
