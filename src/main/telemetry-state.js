// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * telemetry-state.js — [TEL-138-03].
 *
 * Turns decoded STREAM_RESPONSE frames (src/main/sc-telemetry-wire.js) into
 * a clean current state and discrete events for the UI. Pure module: no
 * Electron, no network; frames are pushed in with feed().
 *
 * Quirk fixes (ticket scope):
 * - Altitude: ship altitude is FLT_MAX (3.4e38) on game patch 4.10. When
 * that sentinel arrives, the radar altitude is used instead and the
 * ship altitude is marked absent (altitudeSource "radar").
 * - Heading: 360 means north; headings normalize into 0..359.99.
 * - Ship hull health is 0 on 4.10; a 0 value is treated as absent (null).
 * - Seat leave lags about 5 s: occupancy is tracked from BOTH locomotion
 * and seat events. A leave-seat event while locomotion still says SEATED
 * starts a pending leave that confirms when locomotion changes or after
 * the grace window (default 5000 ms) elapses.
 * - Warning lights (prox and the other annunciators) flicker: each light
 * is debounced with a short hold (default 1000 ms) before it changes in
 * the exported state.
 * - State snapshots are downsampled to about 4 Hz (250 ms) for the UI via
 * onState; discrete events (spawn, downed, death, respawn, enter/leave
 * seat, and the derived became-downed) are emitted immediately.
 * - Raw entity ids (the 9+ digit suffixes on seat, ship and weapon names)
 * are stripped from every exported name. The raw ship name is kept
 * internal only (getInternalShipName) for later crew grouping.
 *
 * Privacy: uec_balance is never read here (the wire decoder keeps it on an
 * internal symbol); exported state carries only catalog fields.
 */

const FLT_MAX = 3.4028234663852886e38;
const ALT_SENTINEL = 1e30; // anything at/above this counts as "absent" (FLT_MAX on 4.10)

const DEFAULT_WARN_HOLD_MS = 1000;
const DEFAULT_DOWNSAMPLE_MS = 250; // ~4 Hz
const DEFAULT_SEAT_GRACE_MS = 5000;

// Warning annunciator states that mean "light on".
const WARN_ON_STATES = new Set([
  "ANNUNCIATOR_STATE_MINOR_FLASHING",
  "ANNUNCIATOR_STATE_MAJOR_FLASHING",
  "ANNUNCIATOR_STATE_MINOR_ON",
  "ANNUNCIATOR_STATE_MAJOR_ON",
]);

const WARN_LIGHTS = ["pwr", "wpn", "thr", "shld", "cool", "qdrv", "radr", "prox", "hit", "misl"];

// TEL-138-05 (): per-system power and deployment enums.
// The wire decoder exports field names as the spec names them (snake_case);
// the exported state uses camelCase keys. Map: export key -> wire key.
const POWER_SYSTEMS = [
  ["engines", "engines"],
  ["weapons", "weapons"],
  ["coolers", "coolers"],
  ["lifeSupport", "life_support"],
  ["sensors", "sensors"],
  ["gravityGenerator", "gravity_generators"],
  ["shieldGenerators", "shield_generators"],
  ["powerplants", "powerplants"],
];
const DEPLOYED_STATES = new Set([
  "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED",
  "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING",
]);

const EVENT_TYPES = new Set([
  "GAME_EVENT_TYPE_ACTOR_SPAWN",
  "GAME_EVENT_TYPE_ACTOR_DEAD",
  "GAME_EVENT_TYPE_ACTOR_ENTER_SEAT",
  "GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT",
  "GAME_EVENT_TYPE_ACTOR_RESPAWN",
  "GAME_EVENT_TYPE_ACTOR_DOWNED",
]);

const GAME_EVENT_TO_TYPE = {
  GAME_EVENT_TYPE_ACTOR_SPAWN: "spawn",
  GAME_EVENT_TYPE_ACTOR_DEAD: "death",
  GAME_EVENT_TYPE_ACTOR_ENTER_SEAT: "enter-seat",
  GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT: "leave-seat",
  GAME_EVENT_TYPE_ACTOR_RESPAWN: "respawn",
  GAME_EVENT_TYPE_ACTOR_DOWNED: "downed",
};

// ---------------------------------------------------------------------------
// Field catalog (stable; the dashboard and pickers use it). Snapshot-tested.
// ---------------------------------------------------------------------------

const FIELD_CATALOG = [
  { id: "player.health", label: "Health", unit: "0-1", group: "player", type: "number" },
  { id: "player.oxygen", label: "Oxygen", unit: "0-1", group: "player", type: "number" },
  { id: "player.heartRate", label: "Heart rate", unit: "bpm", group: "player", type: "number" },
  { id: "player.occupancy", label: "Occupancy", unit: "", group: "player", type: "enum" },
  { id: "player.seat", label: "Seat", unit: "", group: "player", type: "string" },
  { id: "player.crewRole", label: "Crew role", unit: "", group: "player", type: "enum" },
  { id: "ship.name", label: "Ship", unit: "", group: "ship", type: "string" },
  { id: "ship.className", label: "Class", unit: "", group: "ship", type: "string" },
  { id: "ship.altitude", label: "Altitude", unit: "m", group: "ship", type: "number" },
  { id: "ship.altitudeSource", label: "Altitude source", unit: "", group: "ship", type: "enum" },
  { id: "ship.radarAltitude", label: "Radar altitude", unit: "m", group: "ship", type: "number" },
  { id: "ship.heading", label: "Heading", unit: "deg", group: "ship", type: "number" },
  { id: "ship.speed", label: "Speed", unit: "m/s", group: "ship", type: "number" },
  { id: "ship.hull", label: "Hull health", unit: "0-1", group: "ship", type: "number" },
  { id: "ship.shields", label: "Shields", unit: "0-1", group: "ship", type: "number" },
  { id: "ship.landed", label: "Landed", unit: "", group: "ship", type: "bool" },
  { id: "ship.countermeasures", label: "Countermeasures", unit: "count", group: "ship", type: "number" },
  { id: "ship.warnings.pwr", label: "Power warning", unit: "", group: "ship", type: "bool" },
  { id: "ship.warnings.wpn", label: "Weapons warning", unit: "", group: "ship", type: "bool" },
  { id: "ship.warnings.thr", label: "Thruster warning", unit: "", group: "ship", type: "bool" },
  { id: "ship.warnings.shld", label: "Shield warning", unit: "", group: "ship", type: "bool" },
  { id: "ship.warnings.cool", label: "Cooling warning", unit: "", group: "ship", type: "bool" },
  { id: "ship.warnings.qdrv", label: "Quantum drive warning", unit: "", group: "ship", type: "bool" },
  { id: "ship.warnings.radr", label: "Radar warning", unit: "", group: "ship", type: "bool" },
  { id: "ship.warnings.prox", label: "Proximity warning", unit: "", group: "ship", type: "bool" },
  { id: "ship.warnings.hit", label: "Impact warning", unit: "", group: "ship", type: "bool" },
  { id: "ship.warnings.misl", label: "Missile warning", unit: "", group: "ship", type: "bool" },
  // TEL-138-05 (): My Ship panel fields.
  { id: "ship.gear", label: "Gear", unit: "", group: "ship", type: "enum" },
  { id: "ship.vtol", label: "VTOL", unit: "", group: "ship", type: "enum" },
  { id: "ship.hydrogenFuel", label: "Hydrogen fuel", unit: "%", group: "ship", type: "number" },
  { id: "ship.quantumFuel", label: "Quantum fuel", unit: "%", group: "ship", type: "number" },
  { id: "ship.boost", label: "Boost", unit: "", group: "ship", type: "bool" },
  { id: "ship.boostOutput", label: "Boost output", unit: "0-1", group: "ship", type: "number" },
  { id: "ship.decoys", label: "Decoys", unit: "count", group: "ship", type: "number" },
  { id: "ship.power.engines", label: "Engines power", unit: "", group: "ship", type: "bool" },
  { id: "ship.power.weapons", label: "Weapons power", unit: "", group: "ship", type: "bool" },
  { id: "ship.power.coolers", label: "Coolers power", unit: "", group: "ship", type: "bool" },
  { id: "ship.power.lifeSupport", label: "Life support power", unit: "", group: "ship", type: "bool" },
  { id: "ship.power.sensors", label: "Sensors power", unit: "", group: "ship", type: "bool" },
  { id: "ship.power.gravityGenerator", label: "Gravity generator power", unit: "", group: "ship", type: "bool" },
  { id: "ship.power.shieldGenerators", label: "Shield generators power", unit: "", group: "ship", type: "bool" },
  { id: "ship.power.powerplants", label: "Power plants output", unit: "", group: "ship", type: "bool" },
  { id: "ship.weaponsPowerCount", label: "Weapons powered", unit: "count", group: "ship", type: "number" },
  { id: "ship.weaponsReadyCount", label: "Weapons ready", unit: "count", group: "ship", type: "number" },
  { id: "player.hunger", label: "Hunger", unit: "0-1", group: "player", type: "number" },
  { id: "player.thirst", label: "Thirst", unit: "0-1", group: "player", type: "number" },
  { id: "player.bodyTemperature", label: "Body temperature", unit: "0-1", group: "player", type: "number" },
];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function isNum(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function round(v, digits) {
  if (!isNum(v)) return null;
  const p = Math.pow(10, digits);
  const r = Math.round(v * p) / p;
  return r === 0 ? 0 : r; // kill -0
}

// Heading: 360 means north; normalize into 0..359.99 (two decimals).
function normalizeHeading(h) {
  if (!isNum(h)) return null;
  let v = h % 360;
  if (v < 0) v += 360;
  v = Math.round(v * 100) / 100;
  if (v >= 360) v = 0; // 359.999 rounds up to 360 -> north
  return v === 0 ? 0 : v;
}

// Strip raw entity ids: 9+ digit suffixes (optionally separated) from names.
// "SynthHull-123456789" -> "SynthHull"; "9876543210" (bare id) -> "".
function stripEntityIds(name) {
  if (typeof name !== "string" || name === "") return "";
  let out = name.replace(/[\s\-_]\d{9,}\b/g, "");
  out = out.replace(/^\d{9,}$/, "");
  return out.trim();
}

function warnBool(stateName) {
  return typeof stateName === "string" && WARN_ON_STATES.has(stateName);
}

// ---------------------------------------------------------------------------
// The state layer
// ---------------------------------------------------------------------------

function createTelemetryState(options = {}) {
  const nowFn = typeof options.now === "function" ? options.now : () => Date.now();
  const onEvent = typeof options.onEvent === "function" ? options.onEvent : null;
  const onState = typeof options.onState === "function" ? options.onState : null;
  const warnHoldMs = isNum(options.warnHoldMs) && options.warnHoldMs >= 0 ? options.warnHoldMs : DEFAULT_WARN_HOLD_MS;
  const downsampleMs = isNum(options.downsampleMs) && options.downsampleMs > 0 ? options.downsampleMs : DEFAULT_DOWNSAMPLE_MS;
  const seatGraceMs = isNum(options.seatGraceMs) && options.seatGraceMs >= 0 ? options.seatGraceMs : DEFAULT_SEAT_GRACE_MS;

  // Internal (never exported): raw ship name for later crew grouping.
  let internalShipName = "";

  let player = {
    health: null,
    oxygen: null,
    heartRate: null,
    hunger: null,
    thirst: null,
    bodyTemperature: null,
    occupancy: "unknown",
    seat: "",
    crewRole: "",
  };
  let ship = {
    name: "",
    className: "",
    altitude: null,
    altitudeSource: "none",
    radarAltitude: null,
    heading: null,
    speed: null,
    hull: null,
    shields: null,
    landed: false,
    countermeasures: 0,
    decoys: 0,
    gear: "unknown",
    vtol: "unknown",
    hydrogenFuel: null,
    quantumFuel: null,
    boost: false,
    boostOutput: null,
    // TEL-138-05 (): per-system power; null = not seen in any frame.
    power: {},
    weaponsPoweredCount: 0,
    weaponsReadyCount: 0,
  };
  for (const [key] of POWER_SYSTEMS) ship.power[key] = null;
  // Debounced warning lights: active value + pending observation.
  const warnActive = {};
  const warnPending = {};
  const warnPendingSince = {};
  for (const light of WARN_LIGHTS) {
    warnActive[light] = false;
    warnPending[light] = false;
    warnPendingSince[light] = 0;
  }

  let deathSeen = false;
  let downedReported = false;
  let pendingLeaveSince = null; // ms timestamp of a leave event with lagging locomotion
  let updateCount = 0;
  let eventCount = 0;
  let lastStateEmitMs = null;

  function emit(events) {
    for (const ev of events) {
      eventCount += 1;
      if (onEvent) onEvent(ev);
    }
  }

  function feedWarnings(annun, now) {
    if (!annun || typeof annun !== "object") return;
    for (const light of WARN_LIGHTS) {
      const value = warnBool(annun[light]);
      if (value === warnActive[light]) {
        warnPending[light] = value;
        warnPendingSince[light] = now;
        continue;
      }
      if (warnPending[light] === value) {
        if (now - warnPendingSince[light] >= warnHoldMs) {
          warnActive[light] = value; // stable long enough: promote
          warnPendingSince[light] = now;
        }
        // else keep waiting; flicker below the hold never promotes
      } else {
        warnPending[light] = value;
        warnPendingSince[light] = now;
      }
    }
  }

  function feedOccupancy(actorState, events, now) {
    if (!actorState || typeof actorState !== "object") return;
    const loco = actorState.locomotion;
    const seatName = typeof actorState.seat_name === "string" ? actorState.seat_name : "";
    if (seatName !== "") player.seat = stripEntityIds(seatName);

    const sawEnter = events.some((e) => e.gameType === "GAME_EVENT_TYPE_ACTOR_ENTER_SEAT");
    const sawLeave = events.some((e) => e.gameType === "GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT");

    // Seat leave lags about 5 s: a leave event while locomotion still says
    // SEATED starts a pending leave. It confirms when locomotion changes or
    // after the grace window; a re-entry cancels it.
    if (sawLeave && !sawEnter) {
      if (pendingLeaveSince === null) pendingLeaveSince = now;
      if (loco !== "ACTOR_LOCOMOTION_STATE_SEATED" || now - pendingLeaveSince >= seatGraceMs) {
        player.occupancy = "on-foot";
        pendingLeaveSince = null;
      }
      return;
    }
    if (pendingLeaveSince !== null && loco === "ACTOR_LOCOMOTION_STATE_SEATED" && !sawEnter) {
      // A leave is pending and the game still lags on SEATED: hold the
      // pending leave; it confirms via the grace check in feed(). Only a
      // fresh enter-seat event (sawEnter, handled below) cancels it.
      return;
    }
    if (loco === "ACTOR_LOCOMOTION_STATE_SEATED" || sawEnter) {
      player.occupancy = "seated";
      pendingLeaveSince = null;
      return;
    }
    if (loco === "ACTOR_LOCOMOTION_STATE_ON_FOOT" || loco === "ACTOR_LOCOMOTION_STATE_EVA") {
      player.occupancy = "on-foot";
      pendingLeaveSince = null;
    }
    // Locomotion silent (UNSPECIFIED/absent) without a seat event: hold.
  }

  function feedHealth(actor, derived) {
    const vitals = actor && actor.vitals ? actor.vitals : null;
    const health = vitals && vitals.health ? vitals.health : null;
    if (health && isNum(health.current)) {
      const current = round(health.current, 3);
      player.health = current;
      if (current <= 0) {
        if (!deathSeen && !downedReported) {
          // Derived: health hit 0 while the actor is not dead.
          downedReported = true;
          derived.push({ type: "became-downed", gameType: null, derived: true });
        }
      } else {
        downedReported = false;
      }
    }
    if (vitals && vitals.oxygen && isNum(vitals.oxygen.current)) {
      player.oxygen = round(vitals.oxygen.current, 3);
    }
    if (vitals && isNum(vitals.heart_rate)) {
      player.heartRate = round(vitals.heart_rate, 1);
    }
    // TEL-138-05 (): hunger, thirst and body temperature vitals.
    if (vitals && vitals.hunger && isNum(vitals.hunger.current)) {
      player.hunger = round(vitals.hunger.current, 3);
    }
    if (vitals && vitals.thirst && isNum(vitals.thirst.current)) {
      player.thirst = round(vitals.thirst.current, 3);
    }
    if (vitals && vitals.body_temperature && isNum(vitals.body_temperature.current)) {
      player.bodyTemperature = round(vitals.body_temperature.current, 3);
    }
  }

  function feedShip(vehicle, events, now) {
    if (!vehicle || typeof vehicle !== "object") return;
    const vstate = vehicle.state && typeof vehicle.state === "object" ? vehicle.state : null;
    if (vstate) {
      if (typeof vstate.name === "string" && vstate.name !== "") {
        internalShipName = vstate.name; // raw, internal only
        ship.name = stripEntityIds(vstate.name);
      }
      if (typeof vstate.class_name === "string" && vstate.class_name !== "") {
        ship.className = stripEntityIds(vstate.class_name);
      }
      const flight = vstate.flight && typeof vstate.flight === "object" ? vstate.flight : null;
      if (flight) {
        const fstate = flight.state && typeof flight.state === "object" ? flight.state : null;
        if (fstate) {
          if (typeof fstate.is_landed === "boolean") ship.landed = fstate.is_landed;
          // TEL-138-05 (): gear and VTOL deployment states.
          if (typeof fstate.gear === "string" && fstate.gear !== "") ship.gear = fstate.gear;
          if (typeof fstate.vtol === "string" && fstate.vtol !== "") ship.vtol = fstate.vtol;
        }
        const instruments = flight.instruments && typeof flight.instruments === "object" ? flight.instruments : null;
        if (instruments) {
          // TEL-138-05 (): hydrogen and quantum fuel, boost.
          if (isNum(instruments.hydrogen_fuel)) ship.hydrogenFuel = round(instruments.hydrogen_fuel, 1);
          if (isNum(instruments.quantum_fuel)) ship.quantumFuel = round(instruments.quantum_fuel, 1);
          const boost = instruments.boost && typeof instruments.boost === "object" ? instruments.boost : null;
          if (boost) {
            if (typeof boost.engaged === "boolean") ship.boost = boost.engaged;
            if (isNum(boost.output)) ship.boostOutput = round(boost.output, 3);
          }
          const alt = isNum(instruments.altitude) ? instruments.altitude : null;
          const radar = isNum(instruments.radar_altitude) ? instruments.radar_altitude : null;
          ship.radarAltitude = radar !== null && radar < ALT_SENTINEL ? round(radar, 1) : null;
          const altReal = alt !== null && alt < ALT_SENTINEL;
          if (altReal) {
            ship.altitude = round(alt, 1);
            ship.altitudeSource = "ship";
          } else if (ship.radarAltitude !== null) {
            // 4.10 sentinel: ship altitude absent, radar altitude in use.
            ship.altitude = ship.radarAltitude;
            ship.altitudeSource = "radar";
          } else {
            ship.altitude = null;
            ship.altitudeSource = "none";
          }
          ship.heading = normalizeHeading(instruments.heading);
          ship.speed = isNum(instruments.speed) ? round(instruments.speed, 1) : null;
        }
      }
      if (isNum(vstate.health)) {
        // 4.10 sends 0 for ship health: treat 0 as absent.
        ship.hull = vstate.health > 0 ? round(vstate.health, 3) : null;
      }
      if (vstate.shields && isNum(vstate.shields.level)) {
        ship.shields = round(vstate.shields.level, 3);
      }
      // TEL-138-05 (): per-system power (bool on/off, not a level).
      if (vstate.power && typeof vstate.power === "object") {
        for (const [key, wireKey] of POWER_SYSTEMS) {
          if (typeof vstate.power[wireKey] === "boolean") ship.power[key] = vstate.power[wireKey];
        }
      }
      feedWarnings(vstate.annunciators, now);
    }
    void events;
  }

  // TEL-138-05 (): countermeasures and weapons live at the top level
  // of STREAM_RESPONSE (field 4 = weapons), not under vehicle.state.
  function feedWeapons(weapons, now) {
    if (!weapons || typeof weapons !== "object") return;
    void now;
    const cms = Array.isArray(weapons.countermeasures) ? weapons.countermeasures : null;
    if (cms) {
      let total = 0;
      let decoys = 0;
      for (const cm of cms) {
        if (cm && isNum(cm.amount)) {
          total += cm.amount;
          if (cm.type === "COUNTERMEASURE_TYPE_DECOY") decoys += cm.amount;
        }
      }
      ship.countermeasures = total;
      ship.decoys = decoys;
    }
    // TEL-138-05 (): weapons powered / ready counts. Names never leave
    // this module (privacy rule); only the counts are exported.
    const wlist = Array.isArray(weapons.weapons) ? weapons.weapons : null;
    if (wlist) {
      let powered = 0;
      let ready = 0;
      for (const w of wlist) {
        if (w && typeof w === "object") {
          if (w.is_powered === true) powered += 1;
          if (w.ready_to_fire === true) ready += 1;
        }
      }
      ship.weaponsPoweredCount = powered;
      ship.weaponsReadyCount = ready;
    }
  }

  function feed(frame, nowMs) {
    const now = isNum(nowMs) ? nowMs : nowFn();
    if (!frame || typeof frame !== "object") return [];

    const events = [];
    const frameEvents = frame.events && frame.events.events ? frame.events.events : null;
    const gameEvents = Array.isArray(frameEvents) ? frameEvents : [];
    for (const ev of gameEvents) {
      if (!ev || typeof ev !== "object") continue;
      const t = ev.type;
      if (!EVENT_TYPES.has(t)) continue;
      const type = GAME_EVENT_TO_TYPE[t];
      events.push({ type, gameType: t });
      if (t === "GAME_EVENT_TYPE_ACTOR_DEAD") {
        deathSeen = true;
        downedReported = true;
      } else if (t === "GAME_EVENT_TYPE_ACTOR_DOWNED") {
        downedReported = true;
      } else if (t === "GAME_EVENT_TYPE_ACTOR_RESPAWN") {
        deathSeen = false;
        downedReported = false;
      }
    }

    feedShip(frame.vehicle, events, now);
    feedWeapons(frame.weapons, now);
    if (frame.actor) {
      const actorState = frame.actor.state && typeof frame.actor.state === "object" ? frame.actor.state : null;
      if (actorState) {
        if (typeof actorState.crew_role === "string" && actorState.crew_role !== "") {
          player.crewRole = actorState.crew_role;
        }
      }
      const derived = [];
      feedHealth(frame.actor, derived);
      feedOccupancy(actorState, events.concat(derived), now);
      events.push(...derived);
    }

    // Grace expiry check even without new seat events: a pending leave
    // confirms once the grace window has elapsed.
    if (pendingLeaveSince !== null && now - pendingLeaveSince >= seatGraceMs) {
      player.occupancy = "on-foot";
      pendingLeaveSince = null;
    }

    // Discrete events out immediately; downsample the state snapshot to ~4 Hz.
    const out = events.map((e) => ({ type: e.type, derived: !!e.derived }));
    emit(out);
    updateCount += 1;
    if (onState && (lastStateEmitMs === null || now - lastStateEmitMs >= downsampleMs)) {
      lastStateEmitMs = now;
      onState(getState());
    }
    return out;
  }

  function getState() {
    return {
      player: {
        health: player.health,
        oxygen: player.oxygen,
        heartRate: player.heartRate,
        hunger: player.hunger,
        thirst: player.thirst,
        bodyTemperature: player.bodyTemperature,
        occupancy: player.occupancy,
        seat: player.seat,
        crewRole: player.crewRole,
      },
      ship: {
        name: ship.name,
        className: ship.className,
        altitude: ship.altitude,
        altitudeSource: ship.altitudeSource,
        radarAltitude: ship.radarAltitude,
        heading: ship.heading,
        speed: ship.speed,
        hull: ship.hull,
        shields: ship.shields,
        landed: ship.landed,
        countermeasures: ship.countermeasures,
        warnings: Object.assign({}, warnActive),
        // TEL-138-05 (): My Ship panel fields.
        gear: ship.gear,
        vtol: ship.vtol,
        hydrogenFuel: ship.hydrogenFuel,
        quantumFuel: ship.quantumFuel,
        boost: ship.boost,
        boostOutput: ship.boostOutput,
        decoys: ship.decoys,
        power: Object.assign({}, ship.power),
        weaponsPowerCount: ship.weaponsPoweredCount,
        weaponsReadyCount: ship.weaponsReadyCount,
      },
      updates: updateCount,
      events: eventCount,
    };
  }

  function reset() {
    player = { health: null, oxygen: null, heartRate: null, hunger: null, thirst: null, bodyTemperature: null, occupancy: "unknown", seat: "", crewRole: "" };
    ship = {
      name: "", className: "", altitude: null, altitudeSource: "none", radarAltitude: null,
      heading: null, speed: null, hull: null, shields: null, landed: false, countermeasures: 0,
      decoys: 0, gear: "unknown", vtol: "unknown", hydrogenFuel: null, quantumFuel: null,
      boost: false, boostOutput: null, weaponsPoweredCount: 0, weaponsReadyCount: 0,
    };
    ship.power = {};
    for (const [key] of POWER_SYSTEMS) ship.power[key] = null;
    for (const light of WARN_LIGHTS) {
      warnActive[light] = false;
      warnPending[light] = false;
      warnPendingSince[light] = 0;
    }
    deathSeen = false;
    downedReported = false;
    pendingLeaveSince = null;
    updateCount = 0;
    eventCount = 0;
    lastStateEmitMs = null;
    internalShipName = "";
  }

  return {
    feed,
    getState,
    reset,
    // Internal only: raw ship name for later crew grouping. Never export.
    getInternalShipName() { return internalShipName; },
  };
}

module.exports = {
  createTelemetryState,
  FIELD_CATALOG,
  WARN_LIGHTS,
  POWER_SYSTEMS,
  FLT_MAX,
  ALT_SENTINEL,
  normalizeHeading,
  stripEntityIds,
};
