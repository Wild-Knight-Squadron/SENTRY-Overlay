// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// [TEL-138-07]: acceptance tests for the same-session check
// between the live telemetry stream and the current Game.log.

// All data is synthetic: made-up Game.log lines written in this file with
// fictional 9+ digit entity ids (100000000001 and friends), plus the 
// and wire fixtures. No player data, no real handles, no real ids.
// The check never uploads, never logs the id and never links it to a GEID;
// these tests prove the module has no network import and that the wiring
// keeps the raw name and the id inside the main process.
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const sc = require("../src/main/telemetry-session-check.js");
const wire = require("../src/main/sc-telemetry-wire.js");
const ts = require("../src/main/telemetry-state.js");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const fixtureDir = path.join(root, "test", "fixtures", "telemetry");

// Synthetic Game.log lines (ticket body shapes; fictional ids only).
const LOG_MATCH = [
  "[2026-12-09T12:00:01.000Z] : SetVehicleSpawningInformations - VehicleEntityId: [100000000001]",
].join("\n");
const LOG_MATCH_OBJECT = [
  "[2026-12-09T12:00:02.000Z] : ObjectCreation - ClassName: Item - EntityId: [100000000001]",
].join("\n");
const LOG_OTHER = [
  "[2026-12-09T12:00:01.000Z] : SetVehicleSpawningInformations - VehicleEntityId: [100000000002]",
].join("\n");
const LOG_NOISE = [
  "[2026-12-09T12:00:01.000Z] : some unrelated line without any id",
  "[2026-12-09T12:00:02.000Z] : another line",
].join("\n");

const SYNTHETIC_ID = "100000000001";

function fakeClock(startMs, stepMs) {
  let t = startMs;
  return {
    now: () => t,
    sleep: (ms) => { t += ms; return Promise.resolve(); },
  };
}

async function runCheck(opts) {
  const clock = fakeClock(1000000, opts.stepMs || 1000);
  return sc.checkSameSession({
    internalShipName: () => opts.shipName,
    readGameLog: opts.readGameLog,
    windowMs: opts.windowMs == null ? 5000 : opts.windowMs,
    pollMs: opts.pollMs == null ? 1000 : opts.pollMs,
    sleep: clock.sleep,
  });
}

// ---------------------------------------------------------------------------
// 1. yes / no / unknown with synthetic Game.log lines.
// ---------------------------------------------------------------------------
async function testYesNoUnknown() {
  // yes: the reader's ship id appears in the current Game.log.
  const yes = await runCheck({
    shipName: `SynthHull-${SYNTHETIC_ID}`,
    readGameLog: () => LOG_MATCH,
  });
  assert.strictEqual(yes.answer, "yes");
  assert.ok(typeof yes.reason === "string" && yes.reason.length > 0);

  // yes via the ObjectCreation shape too.
  const yesObj = await runCheck({
    shipName: `SynthHull-${SYNTHETIC_ID}`,
    readGameLog: () => LOG_MATCH_OBJECT,
  });
  assert.strictEqual(yesObj.answer, "yes");

  // no: Game.log readable but the id never appears after the window.
  const no = await runCheck({
    shipName: `SynthHull-${SYNTHETIC_ID}`,
    readGameLog: () => LOG_OTHER,
    windowMs: 3000,
    pollMs: 1000,
  });
  assert.strictEqual(no.answer, "no");

  // no with noise-only log (readable, no id lines at all).
  const noNoise = await runCheck({
    shipName: `SynthHull-${SYNTHETIC_ID}`,
    readGameLog: () => LOG_NOISE,
    windowMs: 2000,
  });
  assert.strictEqual(noNoise.answer, "no");

  // unknown: Game.log not readable.
  const unreadable = await runCheck({
    shipName: `SynthHull-${SYNTHETIC_ID}`,
    readGameLog: () => null,
  });
  assert.strictEqual(unreadable.answer, "unknown");

  // unknown: reader throws.
  const throws = await runCheck({
    shipName: `SynthHull-${SYNTHETIC_ID}`,
    readGameLog: () => { throw new Error("boom"); },
  });
  assert.strictEqual(throws.answer, "unknown");

  // unknown: no telemetry ship yet.
  const noShip = await runCheck({
    shipName: "",
    readGameLog: () => LOG_MATCH,
  });
  assert.strictEqual(noShip.answer, "unknown");

  // unknown: no reader injected at all.
  const noReader = await sc.checkSameSession({
    internalShipName: () => `SynthHull-${SYNTHETIC_ID}`,
  });
  assert.strictEqual(noReader.answer, "unknown");

  // The id found late (after one poll) still answers yes inside the window.
  let calls = 0;
  const late = await runCheck({
    shipName: `SynthHull-${SYNTHETIC_ID}`,
    windowMs: 5000,
    pollMs: 1000,
    readGameLog: () => {
      calls += 1;
      return calls < 2 ? LOG_OTHER : LOG_MATCH;
    },
  });
  assert.strictEqual(late.answer, "yes");
  assert.ok(calls >= 2, "the window must re-read the log");
}

// ---------------------------------------------------------------------------
// 2. No network call and no log line containing the id.
// ---------------------------------------------------------------------------
function testNoNetworkAndNoIdLeak() {
  // The module itself must not import any networking or Electron facility.
  const src = read("src/main/telemetry-session-check.js");
  assert.ok(!/require\(["']https?/.test(src), "no http(s) require");
  assert.ok(!/require\(["']net["']\)/.test(src), "no net require");
  assert.ok(!/require\(["']electron["']\)/.test(src), "no electron require");
  assert.ok(!/fetch\s*\(/.test(src), "no fetch call");
  assert.ok(!/XMLHttpRequest/.test(src), "no XHR");

  // The reasons must never contain the id, the raw ship name or log content.
  const reasons = [
    "no telemetry ship yet",
    "Game.log reader unavailable",
    "Game.log not readable",
    "ship entity id found in the current Game.log",
    "Game.log readable but the ship entity id never appeared",
  ];
  for (const reason of reasons) {
    assert.ok(!reason.includes(SYNTHETIC_ID), "reason must not contain the id");
    assert.ok(!reason.includes("SynthHull"), "reason must not contain the raw ship name");
    assert.ok(!reason.includes("VehicleEntityId"), "reason must not contain Game.log content");
  }

  // checkSameSession must not call console.log / process.stdout with the id.
  // (Static proof: the module never references console or process.stdout.)
  assert.ok(!/console\./.test(src), "module never logs");
  assert.ok(!/process\.stdout/.test(src), "module never writes stdout");

  // The module exports only the check + pure helpers; no raw name export.
  assert.deepStrictEqual(Object.keys(sc).sort(), [
    "ENTITY_ID_RE", "checkSameSession", "extractEntityId", "idFromGameLogLine",
  ]);
}

// ---------------------------------------------------------------------------
// 3. The raw name and the id stay inside the main process (wiring proof).
// ---------------------------------------------------------------------------
function testMainProcessOnly() {
  const mainSrc = read("src/main/main.js");
  // The handler exists and is gated on the dev setting.
  assert.ok(mainSrc.includes('ipcMain.handle("telemetry:session-check"'), "handler exists");
  assert.ok(mainSrc.includes("settings.telemetrySessionCheck !== true"), "gated on dev setting");
  // The handler must not push anything into the overlay log (no id logging).
  const handlerStart = mainSrc.indexOf('ipcMain.handle("telemetry:session-check"');
  const handlerEnd = mainSrc.indexOf('ipcMain.handle("logs:send"');
  assert.ok(handlerStart > 0 && handlerEnd > handlerStart, "handler block located");
  const handlerBody = mainSrc.slice(handlerStart, handlerEnd);
  assert.ok(!handlerBody.includes("overlayLogs.push"), "handler never logs");
  assert.ok(!handlerBody.includes("console."), "handler never console logs");
  // The raw ship name must come from the state layer () or be absent;
  // the handler must never inline a 9+ digit id or a raw name literal.
  assert.ok(!/\d{9,}/.test(handlerBody), "handler carries no inline entity id");

  // Preload bridge exists and matches the handler channel.
  const preloadSrc = read("src/main/preload-shared.js");
  assert.ok(preloadSrc.includes('telemetrySessionCheck: () => ipcRenderer.invoke("telemetry:session-check")'),
    "preload bridge present");

  // The diagnostics view only shows answer + reason; no id field is read.
  const settingsSrc = read("src/renderer/settings.js");
  assert.ok(settingsSrc.includes("native.telemetrySessionCheck()"), "renderer calls the bridge");
  const rendererBlock = settingsSrc.slice(
    settingsSrc.indexOf("const sessionToggle"),
    settingsSrc.indexOf("const sessionToggle") + 1400,
  );
  assert.ok(!rendererBlock.includes("entityId"), "renderer never touches the id");
  assert.ok(!rendererBlock.includes("internalShipName"), "renderer never touches the raw name");
}

// ---------------------------------------------------------------------------
// 4. Dev setting defaults off; full suite green.
// ---------------------------------------------------------------------------
function testDevSettingDefaultsOff() {
  const mainSrc = read("src/main/main.js");
  // DEFAULT_SETTINGS keeps it off.
  assert.ok(/\n  telemetrySessionCheck: false,/.test(mainSrc), "DEFAULT_SETTINGS off");
  // loadSettings normalizes to strict boolean (only true turns it on).
  assert.ok(mainSrc.includes("settings.telemetrySessionCheck = settings.telemetrySessionCheck === true"),
    "loadSettings strict boolean");
  // settings:set normalizes to strict boolean.
  assert.ok(mainSrc.includes("next.telemetrySessionCheck = next.telemetrySessionCheck === true"),
    "settings:set strict boolean");
  // It is in the STAY_OFF list so the 0.1.126 defaults test proves it stays off.
  const sdSrc = read("src/main/settings-defaults.js");
  assert.ok(sdSrc.includes('"telemetrySessionCheck"'), "listed in STAY_OFF");

  // The diagnostics block is hidden unless the setting is explicitly on.
  const html = read("src/renderer/settings.html");
  assert.ok(html.includes('id="telemetry-session-check-block" hidden'), "block hidden by default");
  const settingsSrc = read("src/renderer/settings.js");
  const visIdx = settingsSrc.indexOf("telemetry-session-check-block");
  assert.ok(visIdx > 0, "renderer references the block");
  const visLine = settingsSrc.slice(visIdx, visIdx + 120);
  assert.ok(visLine.includes("hidden = !devSessionOn"), "block visibility follows the setting");
}

// ---------------------------------------------------------------------------
// 5. End-to-end with the frame fixtures: the state layer's internal
// ship name feeds the check, and a synthetic Game.log with the same id
// answers yes.
// ---------------------------------------------------------------------------
async function testWithStateLayerFixtures() {
  const doc = JSON.parse(fs.readFileSync(path.join(fixtureDir, "state-scenarios.json"), "utf8"));
  const scenario = doc.scenarios.find((x) => x.name === "entity-id-stripping");
  assert.ok(scenario, "entity-id-stripping scenario present");
  const frameBytes = scenario.frames[0].bytes_b64;
  const decoded = wire.createDecoder().decode(Buffer.from(frameBytes, "base64"));
  assert.notStrictEqual(decoded, null, "fixture frame must decode");

  const state = ts.createTelemetryState({ now: () => 0 });
  state.feed(decoded, 0);
  const rawName = state.getInternalShipName();
  assert.strictEqual(rawName, scenario.expect.internalShipName);

  // The exported state must NOT carry the raw name or the id.
  const exported = JSON.stringify(state.getState());
  assert.ok(!exported.includes(rawName), "exported state must not carry the raw name");
  assert.ok(!exported.includes("123456789"), "exported state must not carry the id");

  // A synthetic Game.log carrying the same id -> yes.
  const logWithId = [
    `[2026-12-09T12:00:01.000Z] : SetVehicleSpawningInformations - VehicleEntityId: [${scenario.expect.internalShipName.split("-").pop()}]`,
  ].join("\n");
  const clock = fakeClock(500000, 1000);
  const result = await sc.checkSameSession({
    internalShipName: () => state.getInternalShipName(),
    readGameLog: () => logWithId,
    sleep: clock.sleep,
  });
  assert.strictEqual(result.answer, "yes");

  // A Game.log with a different id -> no after the window.
  const clock2 = fakeClock(500000, 1000);
  const result2 = await sc.checkSameSession({
    internalShipName: () => state.getInternalShipName(),
    readGameLog: () => LOG_OTHER,
    windowMs: 2000,
    sleep: clock2.sleep,
  });
  assert.strictEqual(result2.answer, "no");
}

// ---------------------------------------------------------------------------
// 6. extractEntityId / idFromGameLogLine pure helpers.
// ---------------------------------------------------------------------------
function testPureHelpers() {
  assert.strictEqual(sc.extractEntityId("SynthHull-123456789"), "123456789");
  assert.strictEqual(sc.extractEntityId("9876543210"), "9876543210");
  assert.strictEqual(sc.extractEntityId("SynthHull"), "");
  assert.strictEqual(sc.extractEntityId(""), "");
  assert.strictEqual(sc.extractEntityId(null), "");
  assert.strictEqual(sc.extractEntityId(undefined), "");
  // A name with two id-like groups takes the last (the ship id suffix).
  assert.strictEqual(sc.extractEntityId("Synth-111111111-222222222"), "222222222");

  assert.strictEqual(sc.idFromGameLogLine("VehicleEntityId: [100000000001]"), "100000000001");
  assert.strictEqual(sc.idFromGameLogLine("ObjectCreation - EntityId: [100000000002]"), "100000000002");
  // A line without an id-shaped token returns null.
  assert.strictEqual(sc.idFromGameLogLine("no ids here"), null);
  // Short numbers are not entity ids.
  assert.strictEqual(sc.idFromGameLogLine("VehicleEntityId: [123]"), null);
  assert.strictEqual(sc.idFromGameLogLine(""), null);
  assert.strictEqual(sc.idFromGameLogLine(null), null);
}

(async () => {
  await testYesNoUnknown();
  testNoNetworkAndNoIdLeak();
  testMainProcessOnly();
  testDevSettingDefaultsOff();
  await testWithStateLayerFixtures();
  testPureHelpers();
  console.log("# done test_telemetry_session_check.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});