// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
/**
 * Area intel (0.1.98): local, in-memory summary of the Game.log intel added in
 * parsepack 2026.10.10-1. It is shown in the Overlay (Contacts → Area intel)
 * and is never persisted to disk. Uploading is separate and only happens
 * through the intel-sharing path when the user turned intel sharing on.
 *
 * - nearby ships (ATC), counted once per ATC entity
 * - other players' party display names / name tags (leader + leave notices)
 * - the player's own place names and quantum route start/destination
 * - kills and ship destruction (only if the game logs them)
 */
const MAX_SHIP_CLASSES = 60;
const MAX_NAMES = 20;
const MAX_HOSTILE = 20;
const MAX_ATC_IDS = 2000;

function clip(v, n) {
  return String(v == null ? "" : v).trim().slice(0, n);
}

const ScNames = require("../renderer/sc-names");

function createAreaIntel() {
  let ships = new Map(); // className -> { className, count, lastSeenAt }
  let atcSeen = new Set();
  let names = []; // { displayName, nameTag, action, at }
  let route = { location: "", destination: "", at: 0 };
  let hostile = []; // { kind, actor, target, weapon, vehicle, at }

  function note(ev, at) {
    if (!ev || typeof ev !== "object") return false;
    const ts = Number(ev.ts) || Number(at) || Date.now();
    const type = String(ev.type || "");
    if (type === "ship-nearby") {
      const cls = clip(ev.className || ev.shipClass, 80);
      if (!cls) return false;
      const id = clip(ev.atcEntityId, 24);
      const key = id ? `${cls}|${id}` : "";
      const row = ships.get(cls) || { className: cls, count: 0, lastSeenAt: 0 };
      if (!key || !atcSeen.has(key)) {
        row.count += 1;
        if (key) {
          atcSeen.add(key);
          if (atcSeen.size > MAX_ATC_IDS) atcSeen = new Set(Array.from(atcSeen).slice(-MAX_ATC_IDS / 2));
        }
      }
      row.lastSeenAt = ts;
      ships.set(cls, row);
      if (ships.size > MAX_SHIP_CLASSES) {
        const oldest = Array.from(ships.values()).sort((a, b) => a.lastSeenAt - b.lastSeenAt)[0];
        ships.delete(oldest.className);
      }
      return true;
    }
    if (type === "party" && (ev.displayName || ev.nameTag)) {
      const displayName = clip(ev.displayName || ev.handle, 64);
      if (!displayName) return false;
      names = names.filter((n) => n.displayName.toLowerCase() !== displayName.toLowerCase());
      names.unshift({ displayName, nameTag: clip(ev.nameTag, 10), action: clip(ev.action, 16), at: ts });
      if (names.length > MAX_NAMES) names.length = MAX_NAMES;
      return true;
    }
    if (type === "location" && (ev.destination || ev.via === "location-inventory" || ev.via === "qt-route-plan")) {
      route = {
        location: clip(ev.location || route.location, 120),
        destination: clip(ev.destination || (ev.via === "qt-route-plan" ? "" : route.destination), 120),
        at: ts,
      };
      return true;
    }
    if (type === "kill" || type === "vehicle-destruction") {
      hostile.unshift({
        kind: type,
        actor: clip(type === "kill" ? ev.killer : ev.causer, 64),
        target: clip(type === "kill" ? ev.victim : ev.driver, 64),
        weapon: clip(ev.weapon || ev.cause || ev.damageType, 80),
        vehicle: clip(ev.vehicle, 80),
        zone: clip(ev.zone, 80),
        at: ts,
      });
      if (hostile.length > MAX_HOSTILE) hostile.length = MAX_HOSTILE;
      return true;
    }
    return false;
  }

  function snapshot() {
    return {
      ships: Array.from(ships.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt).map((r) => ({ ...r, label: ScNames.friendly(r.className) })),
      names: names.map((n) => ({ ...n })),
      route: { ...route },
      hostile: hostile.map((h) => ({ ...h })),
    };
  }

  function clear() {
    ships = new Map();
    atcSeen = new Set();
    names = [];
    route = { location: "", destination: "", at: 0 };
    hostile = [];
  }

  return { note, snapshot, clear };
}

module.exports = { createAreaIntel };
