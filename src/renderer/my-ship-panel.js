// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * my-ship-panel.js — [TEL-138-05].
 *
 * Local "My Ship" panel for the full window. Pure model: takes the exported
 * telemetry state (src/main/telemetry-state.js getState()) and renders it as
 * DOM rows. Hidden when game telemetry is off; fields that are absent (null,
 * empty string or "unknown") are hidden and never render "undefined"/NaN.
 *
 * Privacy: the state the panel receives never carries uec_balance or raw
 * entity ids (the main-process state layer strips them); this module renders
 * nothing else.
 */

(function (root) {
  function factory(global, doc) {
    const win = global && typeof global.document !== "undefined"
      ? global
      : (typeof window !== "undefined" ? window : null);
    // Test hook: an explicit document wins over the global lookup.
    const explicitDoc = doc && typeof doc.createElement === "function" ? doc : null;

    // ------------------------------------------------------------------
    // Pure model
    // ------------------------------------------------------------------

    function isNum(v) {
      return typeof v === "number" && Number.isFinite(v);
    }

    function pct01(v) {
      if (!isNum(v)) return null;
      return Math.round(v * 100);
    }

    function fmt(v, suffix) {
      return v + suffix;
    }

    // Warning lights, in the order the ticket lists them.
    const WARN_ORDER = ["pwr", "wpn", "thr", "shld", "cool", "qdrv", "radr", "prox", "hit", "misl"];
    const WARN_LABELS = {
      pwr: "Power", wpn: "Weapons", thr: "Thrusters", shld: "Shields",
      cool: "Cooling", qdrv: "Quantum drive", radr: "Radar", prox: "Proximity",
      hit: "Impact", misl: "Missile",
    };

    // Power systems, in display order. State keys match POWER_SYSTEMS in
    // telemetry-state.js.
    const POWER_ORDER = [
      ["engines", "Engines"],
      ["weapons", "Weapons"],
      ["coolers", "Coolers"],
      ["lifeSupport", "Life support"],
      ["sensors", "Sensors"],
      ["gravityGenerator", "Gravity generator"],
      ["shieldGenerators", "Shield generators"],
      ["powerplants", "Power plants"],
    ];

    // Deployment enum -> short label. Anything unknown (including
    // "unknown"/"unspecified") renders nothing.
    function deploymentLabel(v) {
      if (typeof v !== "string" || v === "") return null;
      if (v.indexOf("VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED") >= 0) return "Down";
      if (v.indexOf("VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED") >= 0) return "Up";
      return null; // deploying/retracting/unspecified: nothing stable to show
    }

    // Build the row list from one state snapshot. Rows: {key, label, value,
    // tone}. Absent rows are dropped (the view hides them).
    function buildRows(state) {
      const rows = [];
      if (!state || typeof state !== "object") return rows;
      const ship = state.ship && typeof state.ship === "object" ? state.ship : {};
      const player = state.player && typeof state.player === "object" ? state.player : {};

      function add(key, label, value, tone) {
        if (value === null || value === undefined || value === "") return;
        rows.push({ key: key, label: label, value: String(value), tone: tone || "" });
      }

      // Ship identity.
      add("className", "Class", ship.className);
      add("shipName", "Ship", ship.name);

      // Power per system (null = not seen: hidden).
      const power = ship.power && typeof ship.power === "object" ? ship.power : {};
      for (const [key, label] of POWER_ORDER) {
        const v = power[key];
        if (typeof v !== "boolean") continue;
        add("power." + key, label, v ? "On" : "Off", v ? "" : "bad");
      }

      // Warning lights: only the lit ones (the ticket lists 10; absent and
      // unlit lights are hidden).
      const warnings = ship.warnings && typeof ship.warnings === "object" ? ship.warnings : {};
      for (const key of WARN_ORDER) {
        if (warnings[key] === true) add("warn." + key, WARN_LABELS[key], "ON", "bad");
      }

      // Gear / VTOL / landed.
      const gear = deploymentLabel(ship.gear);
      if (gear !== null) add("gear", "Gear", gear);
      const vtol = deploymentLabel(ship.vtol);
      if (vtol !== null) add("vtol", "VTOL", vtol);
      if (typeof ship.landed === "boolean") add("landed", "Landed", ship.landed ? "Yes" : "No");

      // Fuel (the state exports 0-100 percentages, not fractions).
      if (isNum(ship.hydrogenFuel)) add("hydrogenFuel", "Hydrogen fuel", fmt(Math.round(ship.hydrogenFuel), "%"));
      if (isNum(ship.quantumFuel)) add("quantumFuel", "Quantum fuel", fmt(Math.round(ship.quantumFuel), "%"));

      // Boost.
      if (typeof ship.boost === "boolean") {
        add("boost", "Boost", ship.boost ? "Engaged" : "Idle", ship.boost ? "good" : "");
      }
      const bo = pct01(ship.boostOutput);
      if (bo !== null) add("boostOutput", "Boost output", fmt(bo, "%"));

      // Decoys and noise (countermeasures) counts.
      if (isNum(ship.decoys)) add("decoys", "Decoys", ship.decoys);
      if (isNum(ship.countermeasures)) add("countermeasures", "Noise", ship.countermeasures);

      // Weapons powered / ready.
      if (isNum(ship.weaponsPowerCount)) add("weaponsPowerCount", "Weapons powered", ship.weaponsPowerCount);
      if (isNum(ship.weaponsReadyCount)) add("weaponsReadyCount", "Weapons ready", ship.weaponsReadyCount);

      // My vitals (0-1 fractions render as percent).
      const hp = pct01(player.health);
      if (hp !== null) add("health", "Health", fmt(hp, "%"));
      const ox = pct01(player.oxygen);
      if (ox !== null) add("oxygen", "Oxygen", fmt(ox, "%"));
      const hu = pct01(player.hunger);
      if (hu !== null) add("hunger", "Hunger", fmt(hu, "%"));
      const th = pct01(player.thirst);
      if (th !== null) add("thirst", "Thirst", fmt(th, "%"));
      const bt = pct01(player.bodyTemperature);
      if (bt !== null) add("bodyTemperature", "Body temperature", fmt(bt, "%"));

      return rows;
    }

    // ------------------------------------------------------------------
    // View
    // ------------------------------------------------------------------

    function render(panel, rows, docArg) {
      if (!panel) return;
      const doc = docArg || explicitDoc || (win && win.document) || (panel.ownerDocument || null);
      if (!doc) return;
      const body = doc.createElement("div");
      body.className = "msp-body";
      for (const row of rows) {
        const line = doc.createElement("div");
        line.className = "msp-row" + (row.tone ? " is-" + row.tone : "");
        line.setAttribute("data-msp-field", row.key);
        const label = doc.createElement("span");
        label.className = "msp-label";
        label.textContent = row.label;
        const value = doc.createElement("span");
        value.className = "msp-value";
        value.textContent = row.value;
        line.appendChild(label);
        line.appendChild(value);
        body.appendChild(line);
      }
      const old = panel.querySelector(".msp-body");
      if (old && old.parentNode) old.parentNode.removeChild(old);
      panel.appendChild(body);
    }

    function clear(panel, docArg) {
      if (!panel) return;
      const doc = docArg || explicitDoc || (win && win.document) || (panel.ownerDocument || null);
      if (!doc) return;
      const body = panel.querySelector(".msp-body");
      if (body && body.parentNode) body.parentNode.removeChild(body);
    }

    // The full update path: state -> rows -> DOM. Telemetry off (or no
    // state) hides the panel.
    function update(panel, state, enabled, docArg) {
      if (!panel) return;
      if (enabled !== true || !state || typeof state !== "object") {
        clear(panel, docArg);
        return false;
      }
      const rows = buildRows(state);
      render(panel, rows, docArg);
      return true;
    }

    const api = {
      buildRows,
      render,
      clear,
      update,
      WARN_ORDER,
      WARN_LABELS,
      POWER_ORDER,
      deploymentLabel,
      pct01,
    };
    if (typeof module === "object" && module.exports) module.exports = api;
    return api;
  }

  const api = factory(typeof globalThis !== "undefined" ? globalThis : this);
  if (typeof window !== "undefined") {
    window.SentryMyShipPanel = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
