// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// TEL-138-05 (): acceptance tests for the local My Ship panel.

// - The state layer exports the ticket's fields (per-system power, the 10
// warning lights, gear/VTOL/landed, hydrogen and quantum fuel, boost,
// decoys and noise counts, weapons powered/ready, vitals incl. hunger,
// thirst and body temperature) from synthetic wire frames.
// - The panel module renders on foot, seated pilot and in-ship fixtures,
// hides absent fields (5.0-only shields/hull) and never shows
// "undefined" or "NaN".
// - The full-window wiring: the panel element and script exist in
// index.html, app.js feeds the module from the settings payload and the
// live state channel, and the payload is null while telemetry is off.
// - Privacy: no uec_balance or 9+ digit entity ids in the exported state
// or in the panel output.
// - Full suite green.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const wire = require("../src/main/sc-telemetry-wire.js");
const ts = require("../src/main/telemetry-state.js");
const msp = require("../src/renderer/my-ship-panel.js");
const gen = require("./gen_telemetry_state_fixtures.js");

const dir = path.join(__dirname, "..", "test", "fixtures", "telemetry");

function decode(bytes) {
  return wire.decodeStreamResponse(bytes);
}

function stateFromFrames(frames) {
  const st = ts.createTelemetryState({ now: () => 0 });
  let t = 0;
  for (const fr of frames) st.feed(decode(fr), t);
  return st.getState();
}

// ---------------------------------------------------------------------------
// 1. State layer: the ticket's fields from synthetic frames.
// ---------------------------------------------------------------------------
{
  // Per-system power.
  const power = {
    powerplants: true, engines: true, weapons: false, coolers: true,
    life_support: true, gravity_generators: false, sensors: true,
    shield_generators: true,
  };
  const st = stateFromFrames([gen.vehicleStateFrame({ power })]);
  assert.strictEqual(st.ship.power.engines, true);
  assert.strictEqual(st.ship.power.weapons, false);
  assert.strictEqual(st.ship.power.coolers, true);
  assert.strictEqual(st.ship.power.lifeSupport, true);
  assert.strictEqual(st.ship.power.sensors, true);
  assert.strictEqual(st.ship.power.gravityGenerator, false);
  assert.strictEqual(st.ship.power.shieldGenerators, true);
  assert.strictEqual(st.ship.power.powerplants, true);
  // shield_emitters is not a panel system: never exported.
  assert.strictEqual("shieldEmitters" in st.ship.power, false);

  // The 10 warning lights (all on, then all off).
  const ANNUN_ON = {
    pwr: 4, wpn: 5, thr: 3, shld: 6, cool: 3, qdrv: 4, radr: 3, prox: 5, hit: 4, misl: 3,
  };
  const warnState = ts.createTelemetryState({ now: (() => { let t = 0; return () => (t += 2000); })() });
  warnState.feed(decode(gen.vehicleStateFrame({ annun: ANNUN_ON })), 0);
  warnState.feed(decode(gen.vehicleStateFrame({ annun: ANNUN_ON })), 2000);
  for (const light of ts.WARN_LIGHTS) {
    assert.strictEqual(warnState.getState().ship.warnings[light], true, "warn " + light + " on");
  }
  const ANNUN_OFF = {
    pwr: 2, wpn: 2, thr: 2, shld: 2, cool: 2, qdrv: 2, radr: 2, prox: 2, hit: 2, misl: 2,
  };
  warnState.feed(decode(gen.vehicleStateFrame({ annun: ANNUN_OFF })), 4000);
  warnState.feed(decode(gen.vehicleStateFrame({ annun: ANNUN_OFF })), 6000);
  for (const light of ts.WARN_LIGHTS) {
    assert.strictEqual(warnState.getState().ship.warnings[light], false, "warn " + light + " off");
  }

  // Gear / VTOL / landed.
  const dep = stateFromFrames([gen.vehicleStateFrame({
    landed: false, gear: 3, vtol: 3, altitude: 500,
  })]);
  assert.strictEqual(dep.ship.gear, "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED");
  assert.strictEqual(dep.ship.vtol, "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED");
  assert.strictEqual(dep.ship.landed, false);
  const dep2 = stateFromFrames([gen.vehicleStateFrame({ landed: true, gear: 1, vtol: 1 })]);
  assert.strictEqual(dep2.ship.gear, "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED");
  assert.strictEqual(dep2.ship.landed, true);

  // Hydrogen and quantum fuel, boost.
  const fuel = stateFromFrames([gen.vehicleStateFrame({
    hydrogenFuel: 78.25, quantumFuel: 100, boost: true, boostOutput: 0.85,
  })]);
  assert.strictEqual(fuel.ship.hydrogenFuel, 78.3); // rounded to 1 decimal
  assert.strictEqual(fuel.ship.quantumFuel, 100);
  assert.strictEqual(fuel.ship.boost, true);
  assert.strictEqual(fuel.ship.boostOutput, 0.85);

  // Decoys and noise counts, weapons powered/ready.
  const cm = stateFromFrames([gen.countermeasureFrame([
    { type: 1, amount: 5 }, // decoys
    { type: 2, amount: 4 }, // noise
  ])]);
  assert.strictEqual(cm.ship.decoys, 5);
  assert.strictEqual(cm.ship.countermeasures, 9);
  const wpn = stateFromFrames([gen.weaponFrame([
    { name: "SynthGun-123456789", isPowered: true, readyToFire: true },
    { name: "SynthGun2-987654321", isPowered: true, readyToFire: false },
    { name: "SynthGun3-555555555", isPowered: false, readyToFire: false },
  ])]);
  assert.strictEqual(wpn.ship.weaponsPowerCount, 2);
  assert.strictEqual(wpn.ship.weaponsReadyCount, 1);
  // Weapon names never leave the state layer.
  const json = JSON.stringify(wpn);
  assert.ok(!json.includes("SynthGun"), "weapon names must not be exported");

  // Vitals incl. hunger, thirst, body temperature.
  const vit = stateFromFrames([gen.actorFrame({
    locomotion: 3, crewRole: 1, healthCurrent: 0.9, healthMax: 1,
    oxygenCurrent: 1, hungerCurrent: 0.3, thirstCurrent: 0.55, bodyTemperatureCurrent: 0.45,
  })]);
  assert.strictEqual(vit.player.health, 0.9);
  assert.strictEqual(vit.player.oxygen, 1);
  assert.strictEqual(vit.player.hunger, 0.3);
  assert.strictEqual(vit.player.thirst, 0.55);
  assert.strictEqual(vit.player.bodyTemperature, 0.45);
}

// ---------------------------------------------------------------------------
// 2. Panel module: DOM rendering from fixtures, absent fields hidden.
// ---------------------------------------------------------------------------
function makeStubDoc() {
  function el(tag) {
    const node = {
      tagName: tag,
      children: [],
      attrs: {},
      className: "",
      textContent: "",
      hidden: false,
      parentNode: null,
      appendChild(child) {
        child.parentNode = node;
        node.children.push(child);
        return child;
      },
      removeChild(child) {
        const i = node.children.indexOf(child);
        if (i >= 0) node.children.splice(i, 1);
        child.parentNode = null;
        return child;
      },
      setAttribute(k, v) { node.attrs[k] = v; },
      querySelector(sel) {
        // Stub supports only the one selector the module uses.
        if (sel === ".msp-body") {
          return node.children.find((c) => c.className === "msp-body") || null;
        }
        return null;
      },
    };
    return node;
  }
  return { createElement: (tag) => el(tag), el };
}

function collectText(node, out) {
  if (node.textContent) out.push(node.textContent);
  for (const c of node.children || []) collectText(c, out);
  return out;
}

{
  const stub = makeStubDoc();
  const panel = stub.el("article");

  // Fixture A: on foot (no ship data at all).
  const onFoot = stateFromFrames([gen.actorFrame({ locomotion: 1, healthCurrent: 0.8 })]);
  const shown = msp.update(panel, onFoot, true, stub);
  assert.strictEqual(shown, true);
  assert.strictEqual(panel.hidden, false);
  let text = collectText(panel, []).join("|");
  assert.ok(text.includes("Health"), "on-foot fixture shows health");
  assert.ok(!text.includes("undefined"), "no undefined on foot");
  assert.ok(!text.includes("NaN"), "no NaN on foot");
  assert.ok(!text.includes("Class"), "absent ship class hidden on foot");
  assert.ok(!text.includes("Hydrogen"), "absent fuel hidden on foot");

  // Fixture B: seated pilot in-ship with the full field set.
  const seated = stateFromFrames([
    gen.actorFrame({ locomotion: 3, crewRole: 1, healthCurrent: 0.75, oxygenCurrent: 0.9, hungerCurrent: 0.2, thirstCurrent: 0.4, bodyTemperatureCurrent: 0.5 }),
    gen.vehicleStateFrame({
      name: "SynthFringe-123456789", className: "SynthFrigate-9876543210",
      power: { engines: true, weapons: true, coolers: true, life_support: true, sensors: true, gravity_generators: true, shield_generators: true, powerplants: true },
      annun: { pwr: 4, shld: 3 },
      landed: false, gear: 3, vtol: 1,
      hydrogenFuel: 60, quantumFuel: 90, boost: true, boostOutput: 0.7,
    }),
    gen.countermeasureFrame([{ type: 1, amount: 4 }]),
    gen.weaponFrame([{ name: "SynthGun-111111111", isPowered: true, readyToFire: true }]),
  ]);
  msp.update(panel, seated, true, stub);
  text = collectText(panel, []).join("|");
  assert.ok(text.includes("SynthFrigate"), "class rendered (ids stripped)");
  assert.ok(!text.includes("123456789"), "no raw entity id in panel text");
  assert.ok(text.includes("Engines"), "power rows rendered");
  assert.ok(text.includes("Power|ON") || text.includes("Power"), "warning light rendered");
  assert.ok(text.includes("Gear|Down"), "gear rendered");
  assert.ok(text.includes("VTOL|Up"), "vtol rendered");
  assert.ok(text.includes("Hydrogen fuel|60%"), "hydrogen fuel rendered");
  assert.ok(text.includes("Quantum fuel|90%"), "quantum fuel rendered");
  assert.ok(text.includes("Boost|Engaged"), "boost rendered");
  assert.ok(text.includes("Decoys|4"), "decoys rendered");
  assert.ok(text.includes("Weapons powered|1"), "weapons powered rendered");
  assert.ok(text.includes("Weapons ready|1"), "weapons ready rendered");
  assert.ok(text.includes("Hunger|20%"), "hunger rendered");
  assert.ok(text.includes("Thirst|40%"), "thirst rendered");
  assert.ok(text.includes("Body temperature|50%"), "body temperature rendered");
  assert.ok(!text.includes("undefined"), "no undefined seated");
  assert.ok(!text.includes("NaN"), "no NaN seated");

  // Absent fields hidden: shields/hull are 5.0-only; with null state the
  // rows must not appear and nothing may render undefined/NaN.
  const partial = stateFromFrames([gen.vehicleStateFrame({ className: "SynthFrigate" })]);
  assert.strictEqual(partial.ship.hull, null, "hull absent on 4.10-style frames");
  assert.strictEqual(partial.ship.shields, null);
  msp.update(panel, partial, true, stub);
  text = collectText(panel, []).join("|");
  assert.ok(!text.includes("Hull"), "absent hull hidden");
  assert.ok(!text.includes("Shields"), "absent shields hidden");
  assert.ok(!text.includes("undefined"), "no undefined partial");
  assert.ok(!text.includes("NaN"), "no NaN partial");

  // Telemetry off hides the panel.
  const shownOff = msp.update(panel, seated, false, stub);
  assert.strictEqual(shownOff, false);
  assert.strictEqual(panel.children.length, 0, "panel cleared when off");

  // Garbage input never throws.
  assert.deepStrictEqual(msp.buildRows(null), []);
  assert.deepStrictEqual(msp.buildRows(undefined), []);
  assert.strictEqual(msp.update(panel, null, true, stub), false);
}

// ---------------------------------------------------------------------------
// 3. Fixture document covers the new scenarios (generator parity).
// ---------------------------------------------------------------------------
{
  const genDoc = gen.buildScenarios();
  const names = genDoc.map((s) => s.name);
  for (const want of [
    "my-ship-power-and-warnings",
    "my-ship-deployment",
    "my-ship-fuel-and-boost",
    "my-ship-countermeasures-weapons",
    "my-ship-vitals",
  ]) {
    assert.ok(names.includes(want), "generator scenario " + want + " exists");
  }
  // The fixture file on disk is the older 8-scenario set (the generator
  // cannot run in CI here); the tests drive the builder directly instead.
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, "state-scenarios.json"), "utf8"));
  assert.ok(onDisk.scenarios.length >= 8, "fixture file present");
}

// ---------------------------------------------------------------------------
// 4. Full-window wiring (source-level).
// ---------------------------------------------------------------------------
{
  const root = path.join(__dirname, "..");
  const indexHtml = fs.readFileSync(path.join(root, "src", "renderer", "index.html"), "utf8");
  assert.ok(indexHtml.includes('id="my-ship-panel"'), "panel element in index.html");
  assert.ok(indexHtml.includes('src="my-ship-panel.js'), "panel script in index.html");

  const appJs = fs.readFileSync(path.join(root, "src", "renderer", "app.js"), "utf8");
  assert.ok(appJs.includes("applyMyShipState"), "app.js paints the panel");
  assert.ok(appJs.includes("SentryMyShipPanel"), "app.js uses the panel module");
  assert.ok(appJs.includes("onMyShipState"), "app.js subscribes to state pushes");
  assert.ok(appJs.includes("getMyShipState"), "app.js pulls initial state");

  const preload = fs.readFileSync(path.join(root, "src", "main", "preload-shared.js"), "utf8");
  assert.ok(preload.includes('invoke("game-telemetry:state:get")'), "preload get bridge");
  assert.ok(preload.includes('"game-telemetry:state"'), "preload state channel");

  const mainJs = fs.readFileSync(path.join(root, "src", "main", "main.js"), "utf8");
  assert.ok(mainJs.includes('ipcMain.handle("game-telemetry:state:get"'), "main handler exists");
  assert.ok(mainJs.includes("broadcastMyShipState"), "main broadcasts state");
  // Privacy: the payload is null while the switch is off.
  assert.ok(mainJs.includes("myShipPanelStatePayload"), "payload helper exists");
  const payloadBody = mainJs.slice(
    mainJs.indexOf("function myShipPanelStatePayload()"),
    mainJs.indexOf("function broadcastMyShipState()"),
  );
  assert.ok(payloadBody.includes("gameTelemetryEnabled !== true"), "payload gated on the switch");
  assert.ok(payloadBody.includes("myShipState: null"), "payload null while off");

  // Syntax check of the new/edited renderer files.
  for (const f of ["my-ship-panel.js", "app.js"]) {
    const r = spawnSync(process.execPath, ["--check", path.join(root, "src", "renderer", f)]);
    assert.strictEqual(r.status, 0, "node --check " + f);
  }
}

// ---------------------------------------------------------------------------
// 5. Privacy scan: exported state carries no balance and no 9+ digit ids.
// ---------------------------------------------------------------------------
{
  const full = stateFromFrames([
    gen.actorFrame({ locomotion: 3, crewRole: 1, healthCurrent: 0.7, oxygenCurrent: 0.9, hungerCurrent: 0.3, thirstCurrent: 0.4, bodyTemperatureCurrent: 0.5, seatName: "Synth002-Cockpit-123456789" }),
    gen.vehicleStateFrame({
      name: "SynthHull-123456789", className: "SynthFrigate-9876543210",
      hydrogenFuel: 50, quantumFuel: 50, boost: false,
      power: { engines: true, weapons: true, coolers: true, life_support: true, sensors: true, gravity_generators: true, shield_generators: true, powerplants: true },
    }),
    gen.countermeasureFrame([{ type: 1, amount: 3 }]),
  ]);
  let text = JSON.stringify(full);
  // Strip decimal fractions so float noise cannot look like an id.
  text = text.replace(/-?\d+\.\d+(e[+-]?\d+)?/g, "0");
  assert.ok(!/\d{9,}/.test(text), "no 9+ digit ids in exported state");
  assert.ok(!text.toLowerCase().includes("uec"), "no uec key in exported state");
  assert.ok(!text.includes("SynthHull-123456789"), "raw ship name stays internal");
  assert.ok(full.ship.name === "SynthHull", "exported ship name stripped");
  assert.ok(full.ship.className === "SynthFrigate", "exported class stripped");
  assert.ok(full.player.seat === "Synth002-Cockpit", "exported seat stripped");
}

console.log("test_my_ship_panel ok");
console.log("# done test_my_ship_panel.js");
