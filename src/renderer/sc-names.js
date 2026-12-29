// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Player-facing names for Game.log class ids, without any game-derived data.
 *
 * GPL-32C (): this module is now a thin wrapper around the
 * self-derived deriver in names/derive.js. Lookup order for every caller:
 * exact override (names/overrides.json) first, then the derived name, then
 * the cleaned raw class id. Nothing from StarStrings or global.ini is used
 * to seed any table (decision on , Dec 6 2026).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./names/derive"));
  } else {
    root.ScNames = factory(root.ClassDerive);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (deriver) {
  const derive = deriver && typeof deriver.derive === "function" ? deriver.derive : (s) => String(s || "").trim();

  function classKey(raw) {
    return String(raw || "").trim().replace(/_\d{9,}$/, "");
  }

  /**
 * Readable display name for a class id, including trailing instance
 * numbers (e.g. "DRAK_Ironclad_770044276902" -> "Drake Ironclad").
 * Falls back to the cleaned id; never throws.
 */
  function friendly(raw) {
    const s = String(raw === null || raw === undefined ? "" : raw).trim();
    if (!s) return "";
    if (/^\d+$/.test(s)) return ""; // raw entity ids are omitted, as before
    const key = classKey(s);
    const derived = derive(s) || derive(key);
    return derived || key;
  }

  /**
 * Ship-only name for narratives: same lookup order as friendly(), but
 * raw entity ids (all digits) return "" so narratives omit them.
 */
  function shipName(raw) {
    const s = String(raw === null || raw === undefined ? "" : raw).trim();
    if (!s) return "";
    if (/^\d+$/.test(s)) return "";
    return friendly(s);
  }

  return { friendly, shipName, classKey };
});