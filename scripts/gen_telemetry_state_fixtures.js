// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * gen_telemetry_state_fixtures.js — [TEL-138-03].
 *
 * Generates the synthetic quirk fixtures for the telemetry state layer into
 * test/fixtures/telemetry/state-scenarios.json. All data is made up
 * (Synth* names, fictional ships); no player data. The 9+ digit suffixes in
 * names are made up and exist only so the tests can prove the state layer
 * strips them.
 *
 * Frames are encoded from the STREAM_RESPONSE spec in
 * src/main/sc-telemetry-wire.js (the same spec the decoder uses), so
 * the fixtures are wire-compatible with the decoder by construction.
 * Expected values are asserted directly in scripts/test_telemetry_state_1034.js.
 *
 * Run by hand (not part of the test suite):
 * node scripts/gen_telemetry_state_fixtures.js
 */

const fs = require("fs");
const path = require("path");
const wire = require("../src/main/sc-telemetry-wire.js");

const OUT = path.join(__dirname, "..", "test", "fixtures", "telemetry", "state-scenarios.json");

const WT_VARINT = 0;
const WT_LEN = 2;
const WT_FIXED32 = 5;

function wVarint(n) {
  let v = BigInt(n);
  if (v < 0n) v += 1n << 64n;
  const out = [];
  while (true) {
    const b = Number(v & 0x7fn);
    v >>= 7n;
    if (v !== 0n) {
      out.push(b | 0x80);
    } else {
      out.push(b);
      return Buffer.from(out);
    }
  }
}

function wTag(fn, wt) {
  return wVarint((fn << 3) | wt);
}

function wtFor(kind) {
  if (kind === "float") return WT_FIXED32;
  if (kind === "msg" || kind === "repeated_msg" || kind === "string" || kind === "repeated_float") return WT_LEN;
  return WT_VARINT;
}

function encScalar(kind, v) {
  switch (kind) {
    case "bool": return wVarint(v ? 1 : 0);
    case "int32": case "int64": case "uint32": case "enum": return wVarint(v);
    case "float": {
      const b = Buffer.alloc(4);
      b.writeFloatLE(v, 0);
      return b;
    }
    case "string": {
      const s = Buffer.from(String(v), "utf8");
      return Buffer.concat([wVarint(s.length), s]);
    }
    default: throw new Error("scalar kind " + kind);
  }
}

function encPayload(kind, entry, v) {
  if (kind === "msg") return Buffer.concat([wVarint(v.length), v]);
  if (kind === "repeated_msg") {
    const parts = [];
    for (const item of v) parts.push(Buffer.concat([wVarint(item.length), item]));
    return Buffer.concat(parts);
  }
  if (kind === "repeated_float") {
    const packed = Buffer.concat(v.map((x) => {
      const b = Buffer.alloc(4);
      b.writeFloatLE(x, 0);
      return b;
    }));
    return Buffer.concat([wVarint(packed.length), packed]);
  }
  return encScalar(kind, v);
}

// values: { fieldNumber -> value }; missing fields are skipped.
function encMsg(spec, values) {
  const parts = [];
  for (const fnStr of Object.keys(spec)) {
    const fn = Number(fnStr);
    if (!(fn in values)) continue;
    const entry = spec[fnStr];
    const kind = entry[1];
    if (kind === "repeated_msg") {
      // Each repeated message carries its own tag: tag len item, per item.
      for (const item of values[fn]) {
        parts.push(wTag(fn, WT_LEN));
        parts.push(wVarint(item.length), item);
      }
      continue;
    }
    parts.push(wTag(fn, wtFor(kind)));
    parts.push(encPayload(kind, entry, values[fn]));
  }
  return Buffer.concat(parts);
}

const SR = wire.STREAM_RESPONSE;

function spec(name) {
  let cur = SR;
  for (const part of name.split(".")) {
    let found = null;
    for (const fnStr of Object.keys(cur)) {
      if (cur[fnStr][0] === part) { found = cur[fnStr]; break; }
    }
    if (!found) throw new Error("no field " + part + " in " + name);
    const extra = found[2];
    cur = Array.isArray(extra) ? extra[0] : extra;
  }
  return cur;
}

function fnOf(name) {
  for (const fnStr of Object.keys(SR)) {
    if (SR[fnStr][0] === name) return Number(fnStr);
  }
  throw new Error("no top-level field " + name);
}

function fieldNum(specObj, name) {
  for (const fnStr of Object.keys(specObj)) {
    if (specObj[fnStr][0] === name) return Number(fnStr);
  }
  throw new Error("no field " + name);
}

// ---------------------------------------------------------------------------
// Scenario builders
// ---------------------------------------------------------------------------

function actorFrame(opts, extra) {
  // opts: { locomotion, crewRole, seatName, healthCurrent, healthMax,
  // oxygenCurrent, heartRate, hungerCurrent, thirstCurrent,
  // bodyTemperatureCurrent }; extra: { events: [gameEventType] }
  const aSpec = spec("actor");
  const stateSpec = spec("actor.state");
  const vitalsSpec = spec("actor.vitals");
  const healthSpec = spec("actor.vitals.health");
  const oxygenSpec = spec("actor.vitals.oxygen");
  const hungerSpec = spec("actor.vitals.hunger");
  const thirstSpec = spec("actor.vitals.thirst");
  const bodyTempSpec = spec("actor.vitals.body_temperature");
  const eventsSpec = extra && extra.events ? spec("events") : null;
  const eventItemSpec = extra && extra.events ? spec("events.events") : void 0;

  const stateVals = {};
  if (opts.locomotion !== undefined) stateVals[fieldNum(stateSpec, "locomotion")] = opts.locomotion;
  if (opts.crewRole !== undefined) stateVals[fieldNum(stateSpec, "crew_role")] = opts.crewRole;
  if (opts.seatName !== undefined) stateVals[fieldNum(stateSpec, "seat_name")] = opts.seatName;

  const vitalsVals = {};
  if (opts.healthCurrent !== undefined) {
    const hv = {};
    hv[fieldNum(healthSpec, "current")] = opts.healthCurrent;
    if (opts.healthMax !== undefined) hv[fieldNum(healthSpec, "max")] = opts.healthMax;
    vitalsVals[fieldNum(vitalsSpec, "health")] = encMsg(healthSpec, hv);
  }
  if (opts.oxygenCurrent !== undefined) {
    const ov = {};
    ov[fieldNum(oxygenSpec, "current")] = opts.oxygenCurrent;
    vitalsVals[fieldNum(vitalsSpec, "oxygen")] = encMsg(oxygenSpec, ov);
  }
  if (opts.heartRate !== undefined) {
    vitalsVals[fieldNum(vitalsSpec, "heart_rate")] = opts.heartRate;
  }
  if (opts.hungerCurrent !== undefined) {
    const hv = {};
    hv[fieldNum(hungerSpec, "current")] = opts.hungerCurrent;
    vitalsVals[fieldNum(vitalsSpec, "hunger")] = encMsg(hungerSpec, hv);
  }
  if (opts.thirstCurrent !== undefined) {
    const hv = {};
    hv[fieldNum(thirstSpec, "current")] = opts.thirstCurrent;
    vitalsVals[fieldNum(vitalsSpec, "thirst")] = encMsg(thirstSpec, hv);
  }
  if (opts.bodyTemperatureCurrent !== undefined) {
    const hv = {};
    hv[fieldNum(bodyTempSpec, "current")] = opts.bodyTemperatureCurrent;
    vitalsVals[fieldNum(vitalsSpec, "body_temperature")] = encMsg(bodyTempSpec, hv);
  }

  const actorVals = {};
  if (Object.keys(vitalsVals).length > 0) actorVals[fieldNum(aSpec, "vitals")] = encMsg(vitalsSpec, vitalsVals);
  if (Object.keys(stateVals).length > 0) actorVals[fieldNum(aSpec, "state")] = encMsg(stateSpec, stateVals);

  const topVals = { [fnOf("actor")]: encMsg(aSpec, actorVals) };
  if (eventsSpec) {
    const items = extra.events.map((t) => encMsg(eventItemSpec, { [fieldNum(eventItemSpec, "type")]: t }));
    topVals[fnOf("events")] = encMsg(eventsSpec, { [fieldNum(eventsSpec, "events")]: items });
  }
  return encMsg(SR, topVals);
}

function vehicleStateFrame(opts) {
  // opts: { name, className, altitude, radarAltitude, heading, speed, health,
  // shieldsLevel, landed, gear, vtol, hydrogenFuel, quantumFuel,
  // boost, boostOutput, power: {system: bool}, annun: {prox: enumNumber}, events: [type] }
  const vSpec = spec("vehicle");
  const vstateSpec = spec("vehicle.state");
  const flightSpec = spec("vehicle.state.flight");
  const fstateSpec = spec("vehicle.state.flight.state");
  const instSpec = spec("vehicle.state.flight.instruments");
  const boostSpec = spec("vehicle.state.flight.instruments.boost");
  const annunSpec = spec("vehicle.state.annunciators");
  const shieldsSpec = spec("vehicle.state.shields");
  const powerSpec = spec("vehicle.state.power");

  const vstateVals = {};
  if (opts.name !== undefined) vstateVals[fieldNum(vstateSpec, "name")] = opts.name;
  if (opts.className !== undefined) vstateVals[fieldNum(vstateSpec, "class_name")] = opts.className;
  if (opts.health !== undefined) vstateVals[fieldNum(vstateSpec, "health")] = opts.health;

  if (opts.landed !== undefined || opts.altitude !== undefined || opts.radarAltitude !== undefined ||
      opts.heading !== undefined || opts.speed !== undefined || opts.gear !== undefined ||
      opts.vtol !== undefined || opts.hydrogenFuel !== undefined || opts.quantumFuel !== undefined ||
      opts.boost !== undefined || opts.boostOutput !== undefined) {
    const fstateVals = {};
    if (opts.landed !== undefined) fstateVals[fieldNum(fstateSpec, "is_landed")] = opts.landed;
    if (opts.gear !== undefined) fstateVals[fieldNum(fstateSpec, "gear")] = opts.gear;
    if (opts.vtol !== undefined) fstateVals[fieldNum(fstateSpec, "vtol")] = opts.vtol;
    const instVals = {};
    if (opts.altitude !== undefined) instVals[fieldNum(instSpec, "altitude")] = opts.altitude;
    if (opts.radarAltitude !== undefined) instVals[fieldNum(instSpec, "radar_altitude")] = opts.radarAltitude;
    if (opts.heading !== undefined) instVals[fieldNum(instSpec, "heading")] = opts.heading;
    if (opts.speed !== undefined) instVals[fieldNum(instSpec, "speed")] = opts.speed;
    if (opts.hydrogenFuel !== undefined) instVals[fieldNum(instSpec, "hydrogen_fuel")] = opts.hydrogenFuel;
    if (opts.quantumFuel !== undefined) instVals[fieldNum(instSpec, "quantum_fuel")] = opts.quantumFuel;
    if (opts.boost !== undefined || opts.boostOutput !== undefined) {
      const boostVals = {};
      if (opts.boost !== undefined) boostVals[fieldNum(boostSpec, "engaged")] = opts.boost;
      if (opts.boostOutput !== undefined) boostVals[fieldNum(boostSpec, "output")] = opts.boostOutput;
      instVals[fieldNum(instSpec, "boost")] = encMsg(boostSpec, boostVals);
    }
    const flightVals = {};
    if (Object.keys(fstateVals).length > 0) flightVals[fieldNum(flightSpec, "state")] = encMsg(fstateSpec, fstateVals);
    if (Object.keys(instVals).length > 0) flightVals[fieldNum(flightSpec, "instruments")] = encMsg(instSpec, instVals);
    vstateVals[fieldNum(vstateSpec, "flight")] = encMsg(flightSpec, flightVals);
  }

  if (opts.shieldsLevel !== undefined) {
    vstateVals[fieldNum(vstateSpec, "shields")] =
      encMsg(shieldsSpec, { [fieldNum(shieldsSpec, "level")]: opts.shieldsLevel });
  }

  if (opts.power) {
    const powerVals = {};
    for (const sys of Object.keys(opts.power)) {
      powerVals[fieldNum(powerSpec, sys)] = opts.power[sys];
    }
    vstateVals[fieldNum(vstateSpec, "power")] = encMsg(powerSpec, powerVals);
  }

  if (opts.annun) {
    const annunVals = {};
    for (const key of Object.keys(opts.annun)) {
      annunVals[fieldNum(annunSpec, key)] = opts.annun[key];
    }
    vstateVals[fieldNum(vstateSpec, "annunciators")] = encMsg(annunSpec, annunVals);
  }

  const vVals = {};
  if (Object.keys(vstateVals).length > 0) {
    vVals[fieldNum(vSpec, "state")] = encMsg(vstateSpec, vstateVals);
  }
  const topVals = { [fnOf("vehicle")]: encMsg(vSpec, vVals) };
  if (opts.events && opts.events.length > 0) {
    const eventsSpec = spec("events");
    const eventItemSpec = spec("events.events");
    const items = opts.events.map((t) => encMsg(eventItemSpec, { [fieldNum(eventItemSpec, "type")]: t }));
    topVals[fnOf("events")] = encMsg(eventsSpec, { [fieldNum(eventsSpec, "events")]: items });
  }
  return encMsg(SR, topVals);
}

function countermeasureFrame(items) {
  const weaponsSpec = spec("weapons");
  const cmItemSpec = spec("weapons.countermeasures");
  const vals = {};
  vals[fieldNum(weaponsSpec, "countermeasures")] = items.map((cm) => encMsg(cmItemSpec, {
    [fieldNum(cmItemSpec, "type")]: cm.type,
    [fieldNum(cmItemSpec, "amount")]: cm.amount,
  }));
  return encMsg(SR, { [fnOf("weapons")]: encMsg(weaponsSpec, vals) });
}

function weaponFrame(items) {
  // items: [{ name, isPowerd, readyToFire }]
  const weaponsSpec = spec("weapons");
  const wItemSpec = spec("weapons.weapons");
  const vals = {};
  vals[fieldNum(weaponsSpec, "weapons")] = items.map((w) => encMsg(wItemSpec, {
    [fieldNum(wItemSpec, "name")]: w.name,
    [fieldNum(wItemSpec, "is_powered")]: w.isPowered,
    [fieldNum(wItemSpec, "ready_to_fire")]: w.readyToFire,
  }));
  return encMsg(SR, { [fnOf("weapons")]: encMsg(weaponsSpec, vals) });
}

const LOCO = { ON_FOOT: 1, EVA: 2, SEATED: 3 };
const CREW = { PILOT: 1 };
const ANNUN = {
  NOMINAL: 1, OFF: 2, MINOR_FLASHING: 3, MINOR_ON: 4, MAJOR_FLASHING: 5, MAJOR_ON: 6,
};
const EV = { SPAWN: 1, DEAD: 2, ENTER_SEAT: 3, LEAVE_SEAT: 4, RESPAWN: 5, DOWNED: 6 };

function buildScenarios() {
  const scenarios = [];

  // 1. Altitude quirk: ship altitude is the FLT_MAX sentinel on 4.10.
  scenarios.push({
    name: "altitude-fltmax-sentinel",
    purpose: "ship altitude 3.4e38 sentinel -> radar altitude used, altitudeSource radar",
    frames: [
      { label: "fltmax-altitude", bytes: vehicleStateFrame({
        name: "SynthHull", altitude: 3.4028234663852886e38,
        radarAltitude: 245.5, heading: 90,
      }) },
    ],
    expect: { altitude: 245.5, altitudeSource: "radar", radarAltitude: 245.5 },
  });

  // 2. Heading quirk: 360 means north; normalize into 0..359.99.
  scenarios.push({
    name: "heading-360-is-north",
    purpose: "heading 360 normalizes to 0; 359.999 rounds up to 0; 179.5 passes",
    frames: [
      { label: "heading-360", bytes: vehicleStateFrame({ heading: 360 }) },
      { label: "heading-359.999", bytes: vehicleStateFrame({ heading: 359.999 }) },
      { label: "heading-179.5", bytes: vehicleStateFrame({ heading: 179.5 }) },
    ],
    expect: { headings: [0, 0, 179.5] },
  });

  // 3. Ship health quirk: 0 on 4.10 means absent (null).
  scenarios.push({
    name: "ship-health-zero-absent",
    purpose: "vehicle health 0 -> null; 0.72 -> 0.72",
    frames: [
      { label: "health-zero", bytes: vehicleStateFrame({ health: 0 }) },
      { label: "health-0.72", bytes: vehicleStateFrame({ health: 0.72 }) },
    ],
    expect: { hull: [null, 0.72] },
  });

  // 4. Seat-leave lag quirk: leave event while locomotion still says SEATED.
  scenarios.push({
    name: "seat-leave-lag",
    purpose: "leave-seat event with lagging SEATED locomotion; grace expiry confirms on-foot",
    frames: [
      { label: "seated", bytes: actorFrame({
        locomotion: LOCO.SEATED, crewRole: CREW.PILOT, seatName: "Synth002-Cockpit-123456789",
      }) },
      { label: "leave-event-loco-still-seated", bytes: actorFrame({
        locomotion: LOCO.SEATED, seatName: "Synth002-Cockpit-123456789",
      }, { events: [EV.LEAVE_SEAT] }) },
    ],
    expect: { occupancyAfterEvent: "seated", occupancyAfterGrace: "on-foot", seat: "Synth002-Cockpit" },
  });

  // 5. Warning-light flicker quirk: prox alternates every ~400 ms.
  scenarios.push({
    name: "warn-prox-flicker",
    purpose: "alternating prox annunciator never promotes within the 1 s hold; stable 1.2 s does",
    frames: [
      { label: "prox-on", bytes: vehicleStateFrame({ annun: { prox: ANNUN.MINOR_FLASHING } }) },
      { label: "prox-nominal", bytes: vehicleStateFrame({ annun: { prox: ANNUN.NOMINAL } }) },
      { label: "prox-on-stable", bytes: vehicleStateFrame({ annun: { prox: ANNUN.MINOR_FLASHING } }) },
    ],
    expect: { warnProxAfterFlicker: false, warnProxAfterStable: true },
  });

  // 6. Entity-id stripping on seat, ship and weapon names.
  scenarios.push({
    name: "entity-id-stripping",
    purpose: "names with 9+ digit suffixes export stripped; raw ship name stays internal",
    frames: [
      { label: "ids", bytes: vehicleStateFrame({
        name: "SynthHull-123456789", className: "SynthFrigate-9876543210",
      }) },
    ],
    expect: { shipName: "SynthHull", className: "SynthFrigate", internalShipName: "SynthHull-123456789" },
  });

  // 7. Discrete events + derived became-downed.
  scenarios.push({
    name: "discrete-events",
    purpose: "all six game events emit immediately; derived became-downed on health 0",
    frames: [
      { label: "spawn", bytes: vehicleStateFrame({ events: [EV.SPAWN] }) },
      { label: "enter-seat", bytes: vehicleStateFrame({ events: [EV.ENTER_SEAT] }) },
      { label: "leave-seat", bytes: vehicleStateFrame({ events: [EV.LEAVE_SEAT] }) },
      { label: "downed", bytes: vehicleStateFrame({ events: [EV.DOWNED] }) },
      { label: "dead", bytes: vehicleStateFrame({ events: [EV.DEAD] }) },
      { label: "respawn", bytes: vehicleStateFrame({ events: [EV.RESPAWN] }) },
      { label: "health-zero-derived", bytes: actorFrame({ healthCurrent: 0, healthMax: 1 }) },
    ],
    expect: { eventOrder: ["spawn", "enter-seat", "leave-seat", "downed", "death", "respawn", "became-downed"] },
  });

  // 8. Downsample: state snapshots at most about 4 Hz; events never throttled.
  scenarios.push({
    name: "downsample-4hz",
    purpose: "onState throttled to 250 ms; events emitted immediately",
    frames: [],
    expect: { stateEmissionsIn1s: 5 },
  });

  // TEL-138-05 (): My Ship panel fields.
  // 9. Per-system power and the 10 warning lights.
  scenarios.push({
    name: "my-ship-power-and-warnings",
    purpose: "power per system exports booleans; absent systems stay null",
    frames: [
      { label: "power", bytes: vehicleStateFrame({
        power: {
          engines: true, weapons: false, coolers: true, life_support: true,
          sensors: true, gravity_generators: false, shield_generators: true, powerplants: true,
        },
        annun: { pwr: ANNUN.MINOR_ON, wpn: ANNUN.MAJOR_FLASHING, thr: ANNUN.NOMINAL, shld: ANNUN.MINOR_ON, cool: ANNUN.NOMINAL, qdrv: ANNUN.NOMINAL, radr: ANNUN.NOMINAL, prox: ANNUN.NOMINAL, hit: ANNUN.NOMINAL, misl: ANNUN.NOMINAL },
      }) },
    ],
    expect: {
      powerEngines: true, powerWeapons: false, powerCoolers: true, powerLifeSupport: true,
      powerSensors: true, powerGravityGenerator: false, powerShieldGenerators: true, powerPowerplants: true,
      warnPwr: true, warnWpn: true, warnShld: true, warnThr: false,
    },
  });

  // 10. Gear / VTOL / landed deployment states.
  scenarios.push({
    name: "my-ship-deployment",
    purpose: "gear and VTOL deployment enums export; landed boolean",
    frames: [
      { label: "deployed", bytes: vehicleStateFrame({
        landed: false,
        gear: 3, vtol: 3, altitude: 120, radarAltitude: 118.5,
      }) },
      { label: "retracted", bytes: vehicleStateFrame({
        landed: true,
        gear: 1, vtol: 1, altitude: 0,
      }) },
    ],
    expect: {
      gearDeployed: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED",
      gearRetracted: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED",
      vtolDeployed: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED",
      landedTrueAfterSecond: true,
    },
  });

  // 11. Hydrogen and quantum fuel, boost.
  scenarios.push({
    name: "my-ship-fuel-and-boost",
    purpose: "hydrogen/quantum fuel round; boost engaged and output export",
    frames: [
      { label: "fuel-boost", bytes: vehicleStateFrame({
        hydrogenFuel: 82.5, quantumFuel: 100, boost: true, boostOutput: 0.9,
      }) },
      { label: "fuel-refill", bytes: vehicleStateFrame({
        hydrogenFuel: 33.3, quantumFuel: 40.1, boost: false, boostOutput: 0,
      }) },
    ],
    expect: {
      hydrogenFuel: [82.5, 33.3], quantumFuel: [100, 40.1],
      boostEngaged: [true, false], boostOutput: [0.9, 0],
    },
  });

  // 12. Decoys and noise counts, weapons powered/ready.
  scenarios.push({
    name: "my-ship-countermeasures-weapons",
    purpose: "decoy countermeasures counted separately; weapon powered/ready counts",
    frames: [
      { label: "cm", bytes: countermeasureFrame([
        { type: 1, amount: 6 }, // COUNTERMEASURE_TYPE_DECOY
        { type: 2, amount: 3 }, // COUNTERMEASURE_TYPE_NOISE
      ]) },
      { label: "weapons", bytes: weaponFrame([
        { name: "SynthGun-123456789", isPowered: true, readyToFire: true },
        { name: "SynthGun2-987654321", isPowered: true, readyToFire: false },
        { name: "SynthGun3-555555555", isPowered: false, readyToFire: false },
      ]) },
    ],
    expect: { decoys: 6, countermeasures: 9, weaponsPoweredCount: 2, weaponsReadyCount: 1 },
  });

  // 13. Vitals: health, oxygen, hunger, thirst, body temperature.
  scenarios.push({
    name: "my-ship-vitals",
    purpose: "hunger/thirst/body temperature export 0-1; absent fields stay null",
    frames: [
      { label: "vitals", bytes: actorFrame({
        locomotion: LOCO.SEATED, crewRole: CREW.PILOT,
        healthCurrent: 0.85, healthMax: 1,
        oxygenCurrent: 0.95,
        hungerCurrent: 0.4, thirstCurrent: 0.6, bodyTemperatureCurrent: 0.5,
      }) },
    ],
    expect: {
      health: 0.85, oxygen: 0.95, hunger: 0.4, thirst: 0.6, bodyTemperature: 0.5,
    },
  });

  return scenarios;
}

function main() {
  const scenarios = buildScenarios();
  const doc = {
    generated_by: "gen_telemetry_state_fixtures.js",
    source: "synthetic frames encoded from the STREAM_RESPONSE spec in src/main/sc-telemetry-wire.js",
    scenarios: scenarios.map((s) => ({
      name: s.name,
      purpose: s.purpose,
      expect: s.expect,
      frames: s.frames.map((fr) => ({ label: fr.label, bytes_b64: fr.bytes.toString("base64") })),
    })),
  };
  fs.writeFileSync(OUT, JSON.stringify(doc, null, 1) + "\n");
  console.log("WROTE", path.normalize(OUT), fs.statSync(OUT).size, "bytes,",
    doc.scenarios.length, "scenarios");
}

if (require.main === module) {
  main();
}

module.exports = { main, buildScenarios, encMsg, actorFrame, vehicleStateFrame, countermeasureFrame, weaponFrame };
