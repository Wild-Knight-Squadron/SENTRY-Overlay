// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// TEL-138-04 (): Options switch for local game telemetry.
// Acceptance:
// - Default off; the stored value is strictly boolean (junk -> false).
// - Only explicit evidence can indicate disabled game telemetry.
// - Toggling starts/stops the reader (mocked): the settings flip drives a
// start/stop action through the pure switch mapper, and the main-process
// handler that owns the reader is proven to route through it.
// - The status line and the setup help are present in Options and never
// carry decoded telemetry values, ids or the balance field.
// - Full suite green.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const TS = require("../src/main/telemetry-settings");

// ---------------------------------------------------------------------------
// Pure module checks.
// ---------------------------------------------------------------------------

// Default off: the key exists, defaults false, and only strict true is on.
assert.strictEqual(TS.SETTINGS_KEY, "gameTelemetryEnabled");
assert.strictEqual(TS.normalizeGameTelemetryEnabled(undefined), false);
assert.strictEqual(TS.normalizeGameTelemetryEnabled(null), false);
assert.strictEqual(TS.normalizeGameTelemetryEnabled("true"), false);
assert.strictEqual(TS.normalizeGameTelemetryEnabled(1), false);
assert.strictEqual(TS.normalizeGameTelemetryEnabled({}), false);
assert.strictEqual(TS.normalizeGameTelemetryEnabled(true), true);

// Reader state vocabulary matches the reader module's STATES.
{
  const READER_STATES = Object.freeze({
    OFF: "off",
    CONNECTING: "connecting",
    WAITING_FOR_SPAWN: "waiting-for-spawn",
    RECEIVING: "receiving",
    ERROR: "error",
    AUTH_REQUIRED: "authentication-required",
  });
  assert.deepStrictEqual(Object.keys(TS.READER_STATES).sort(), Object.keys(READER_STATES).sort());
  for (const key of Object.keys(READER_STATES)) {
    assert.strictEqual(TS.READER_STATES[key], READER_STATES[key], `READER_STATES.${key} mismatch`);
  }
}

// Each status state renders, with the exact labels the ticket asks for.
{
  assert.strictEqual(TS.statusFor(false, "receiving"), "off");
  assert.strictEqual(TS.statusFor(true, "receiving"), "receiving");
  assert.strictEqual(TS.statusFor(true, "waiting-for-spawn"), "waiting-for-spawn");
  assert.strictEqual(TS.statusFor(true, "connecting"), "connecting");
  assert.strictEqual(TS.statusFor(true, "error"), "connection-error");
  assert.strictEqual(TS.statusFor(true, "off"), "checking");
  assert.strictEqual(TS.statusFor(true, undefined), "checking");
  assert.strictEqual(TS.statusFor(true, "error", { running: false }), "game-not-running");
  assert.strictEqual(TS.statusFor(true, "error", { enabled: false }), "not-enabled");
  assert.strictEqual(TS.statusFor(true, "error", { enabled: true }), "connection-error");
  assert.strictEqual(TS.statusFor(true, "off", { port: null }), "invalid-port");
  for (const live of ["receiving", "waiting-for-spawn", "authentication-required"]) {
    assert.strictEqual(TS.statusFor(true, live, { running: false, enabled: false }), live);
  }
  assert.strictEqual(TS.statusLabel("off"), "Off");
  assert.strictEqual(TS.statusLabel("not-enabled"), "Not enabled in game");
  assert.strictEqual(TS.statusLabel("waiting-for-spawn"), "Waiting for spawn");
  assert.strictEqual(TS.statusLabel("receiving"), "Receiving");
  assert.strictEqual(TS.statusLabel("garbage"), "Off");
  assert.ok(TS.STATUS_ORDER.length >= 9);
  for (const status of TS.STATUS_ORDER) {
    assert.ok(Object.prototype.hasOwnProperty.call(TS.STATUS_LABELS, status), `label for ${status}`);
  }
}

// Switch flips map onto reader actions; no flip is a no-op.
{
  assert.strictEqual(TS.telemetrySwitchAction(true, false), "start");
  assert.strictEqual(TS.telemetrySwitchAction(false, true), "stop");
  assert.strictEqual(TS.telemetrySwitchAction(true, true), null);
  assert.strictEqual(TS.telemetrySwitchAction(false, false), null);
  assert.strictEqual(TS.telemetrySwitchAction("true", false), null, "junk never starts");
  assert.strictEqual(TS.telemetrySwitchAction(true, "true"), "start", "junk previous reads as off");
}

// ---------------------------------------------------------------------------
// main.js wiring: the settings key is normalized in both paths and the flip
// routes through the pure switch mapper; the reader module is only reached
// through the switch action helper.
// ---------------------------------------------------------------------------
{
  const mainSrc = fs.readFileSync(
    path.join(__dirname, "..", "src", "main", "main.js"),
    "utf8",
  );

  // The settings guard: strict boolean normalization in loadSettings and
  // settings:set, and the default is off.
  assert.ok(mainSrc.includes("gameTelemetryEnabled: false"), "default off in DEFAULT_SETTINGS");
  assert.ok(
    mainSrc.includes("settings.gameTelemetryEnabled = TelemetrySettings.normalizeGameTelemetryEnabled(settings.gameTelemetryEnabled)"),
    "loadSettings normalizes gameTelemetryEnabled strictly",
  );
  assert.ok(
    mainSrc.includes("next.gameTelemetryEnabled = TelemetrySettings.normalizeGameTelemetryEnabled(next.gameTelemetryEnabled)"),
    "settings:set normalizes gameTelemetryEnabled strictly",
  );

  // The flip uses the pure action mapper and starts/stops the reader.
  assert.ok(
    mainSrc.includes('TelemetrySettings.telemetrySwitchAction(next.gameTelemetryEnabled, settings.gameTelemetryEnabled)'),
    "settings:set routes the flip through telemetrySwitchAction",
  );
  assert.ok(mainSrc.includes("function applyGameTelemetrySwitch("), "main owns an apply helper");
  assert.ok(mainSrc.includes("gameTelemetrySession.stop()"), "stop path exists");
  assert.ok(mainSrc.includes("gameTelemetrySession.refresh(settings)"), "start path exists");

  // The status payload is built with the pure mapper only.
  assert.ok(mainSrc.includes("TelemetrySettings.statusFor("), "status payload uses statusFor");
  assert.ok(mainSrc.includes("TelemetrySettings.statusLabel("), "status label uses statusLabel");

  // The reader is only ever reached through createReader; the module must
  // not require anything that could send data off the PC.
  const sessionSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "telemetry-session.js"), "utf8");
  assert.ok(mainSrc.includes('require("./telemetry-session")'));
  assert.ok(sessionSrc.includes('require("./sc-telemetry")'));
  assert.ok(sessionSrc.includes("open({ port: info.port })"));
  const preload = name => fs.readFileSync(path.join(__dirname, "..", "src", "main", name), "utf8");
  for (const command of ["pick", "scan", "authenticate"]) {
    const channel = "game-telemetry:" + command;
    const pos = mainSrc.indexOf('ipcMain.handle("' + channel + '"');
    assert.ok(pos >= 0 && mainSrc.slice(pos, mainSrc.indexOf("\n  });", pos)).includes("isSettingsUploadSender"));
    assert.ok(preload("settings-preload.js").includes(channel));
    assert.ok(!preload("preload-shared.js").includes(channel) && !preload("preload.js").includes(channel));
  }
  const readerSrc = fs.readFileSync(
    path.join(__dirname, "..", "src", "main", "sc-telemetry.js"),
    "utf8",
  );
  assert.ok(!/uec_balance/i.test(readerSrc), "reader never mentions the balance field");
  assert.ok(readerSrc.includes('"grpc.enable_http_proxy": 0'), "loopback bypasses proxy settings");
  assert.ok(!/https?:\/\//i.test(readerSrc), "reader has no URL destination");
}

// ---------------------------------------------------------------------------
// Options UI: the switch, the status line, and the setup help are present,
// the warning about the external flag is included, and no decoded values or
// ids can leak through the status line.
// ---------------------------------------------------------------------------
{
  const html = fs.readFileSync(
    path.join(__dirname, "..", "src", "renderer", "settings.html"),
    "utf8",
  );
  const js = fs.readFileSync(
    path.join(__dirname, "..", "src", "renderer", "settings.js"),
    "utf8",
  );

  // The switch, off by default, persisted through the settings guard.
  assert.ok(html.includes('id="game-telemetry-enabled"'), "Options has the switch");
  assert.ok(html.includes("Game telemetry"), "Options names the feature");
  assert.ok(js.includes('persist({ gameTelemetryEnabled: event.target.checked })'), "toggle persists");

  // Status line + setup help present, with the exact labels.
  assert.ok(html.includes('id="game-telemetry-status"'), "Options has the status line");
  for (const label of ["Off", "Not enabled in game", "Waiting for spawn", "Receiving"]) {
    assert.ok(html.includes(label) || js.includes(label), `status label ${label} reachable from Options`);
  }
  assert.ok(html.includes("setx GRPC_CLIENT_SERVER_ENABLED true"), "Windows setup help");
  assert.ok(html.includes("GRPC_CLIENT_SERVER_ENABLED=true"), "Linux setup help");
  assert.ok(/GRPC_CLIENT_SERVER_EXTERNAL/.test(html), "external flag warning present");
  assert.ok(/never/i.test(html), "warning says never");

  // No decoded telemetry values or entity ids can reach the UI: the status
  // line is populated from a fixed label dictionary.
  const idIndex = html.indexOf('id="game-telemetry-status"');
  const tagStart = html.lastIndexOf("<", idIndex);
  const statusBlock = html.slice(tagStart);
  const statusTag = statusBlock.slice(0, statusBlock.indexOf(">") + 1);
  assert.ok(statusTag.includes("<"), "status element found");
  assert.ok(!/uec|balance|\d{9,}/i.test(statusTag), "status element carries no values or ids");
}

console.log("# done test_game_telemetry_switch.js");
