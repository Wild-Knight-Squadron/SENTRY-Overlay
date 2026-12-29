// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Class-ID to display-name deriver (GPL-32B, ).
 *
 * Turns Star Citizen vehicle class ids from Game.log into readable names we
 * write ourselves, e.g. "ANVL_Hornet_F7CM_Mk2" -> "Anvil Hornet F7CM Mk II".
 *
 * Purity gate: the deriver functions do no I/O. The manufacturer table in
 * manufacturers.json is loaded once at module load (Node require) and the
 * browser wrapper receives an empty table, matching the sc-names pattern.
 * Nothing reads global.ini or StarStrings; nothing game-derived may seed the
 * table (decision on , Dec 6 2026).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    let manufacturers = {};
    try {
      manufacturers = require("./manufacturers.json");
    } catch (err) {
      manufacturers = {};
    }
    let overrides = {};
    try {
      const ovr = require("./overrides.json");
      if (ovr && typeof ovr.overrides === "object" && ovr.overrides !== null) overrides = ovr.overrides;
    } catch (err) {
      overrides = {};
    }
    module.exports = factory(manufacturers, overrides);
    module.exports.createDeriver = (mTable, oTable) => build(mTable, oTable);
  } else {
    root.ClassDerive = factory({}, {});
  }
})(typeof globalThis !== "undefined" ? globalThis : this, build);

function build(manufacturersTable, overridesTable) {
  const MANUFACTURERS = manufacturersTable && typeof manufacturersTable === "object"
    ? manufacturersTable
    : {};

  // GPL-32C (): exact class-id overrides. Keys are matched
  // case-insensitively; values must be non-empty strings.
  const OVERRIDES = Object.create(null);
  if (overridesTable && typeof overridesTable === "object") {
    for (const k of Object.keys(overridesTable)) {
      const v = overridesTable[k];
      if (typeof v === "string" && v.trim() && !k.startsWith("_")) {
        OVERRIDES[k.toUpperCase()] = v.trim();
      }
    }
  }

  // Trailing tokens that describe a part, crew state or spawn artifact of a
  // ship, not the ship itself. Stripped from the end only.
  const NOISE_TOKENS = new Set([
    "PU", "AI", "TEMPLATE", "SHIPATCDATAMANAGER", "DOCKINGTUBE",
  ]);

  const ROMAN = { 1: "I", 2: "II", 3: "III", 4: "IV", 5: "V", 6: "VI" };

  function stripNoise(tokens) {
    const t = tokens.slice();
    for (let i = 0; i < 6 && t.length > 0; i++) {
      const last = t[t.length - 1];
      if (NOISE_TOKENS.has(last.toUpperCase())) { t.pop(); continue; }
      if (/^\d+$/.test(last)) { t.pop(); continue; } // instance ids and counters
      break;
    }
    return t;
  }

  function formatToken(tok) {
    const mk = /^mk([1-6])$/i.exec(tok);
    if (mk) return `Mk ${ROMAN[mk[1]]}`;
    if (/\d/.test(tok)) return tok; // F7CM, F8C, 400i: keep as written
    if (tok.length >= 2 && /^[A-Z0-9]+$/.test(tok)) return tok; // EX, ATC
    if (tok.length === 1) return tok.toUpperCase();
    return tok.charAt(0).toUpperCase() + tok.slice(1);
  }

  /**
 * Derive a display name from a raw class id. Pure: no I/O, no state.
 * Lookup order (GPL-32C): exact override first, then the derived name,
 * then the cleaned raw id. Unknown prefixes fall back to the cleaned id
 * (noise stripped, tokens title-cased, joined with spaces). Empty or
 * unusable input returns "".
 */
  function derive(raw) {
    const s = String(raw === null || raw === undefined ? "" : raw).trim();
    if (!s) return "";
    const override = OVERRIDES[s.toUpperCase()];
    if (override) return override;
    const tokens = stripNoise(s.split("_").filter((t) => t.length > 0));
    if (tokens.length === 0) return "";
    const maker = MANUFACTURERS[tokens[0].toUpperCase()];
    if (!maker) return tokens.map(formatToken).join(" ");
    const rest = tokens.slice(1);
    return [maker].concat(rest.map(formatToken)).join(" ");
  }

  return { derive, MANUFACTURERS, OVERRIDES };
}