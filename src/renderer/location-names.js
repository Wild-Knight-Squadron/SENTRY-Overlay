// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * friendly location names and last-known display.
 * Game.log places come as engine tokens (NewBabbage, OOC_Stanton_2_Crusader,
 * Stanton1_Lorville). Known places use the map; anything else gets a
 * camel-case / underscore split. Electron-free (main + renderer + node tests).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.LocationNames = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const MAP = {
    newbabbage: "New Babbage",
    lorville: "Lorville",
    area18: "Area18",
    orison: "Orison",
    grimhex: "GrimHEX",
    levski: "Levski",
    portolisar: "Port Olisar",
    everusharbor: "Everus Harbor",
    baijinipoint: "Baijini Point",
    portaltrus: "Port Tressler",
    porttressler: "Port Tressler",
    seraphimstation: "Seraphim Station",
    microtech: "microTech",
    arccorp: "ArcCorp",
    crusader: "Crusader",
    hurston: "Hurston",
    yela: "Yela",
    daymar: "Daymar",
    cellin: "Cellin",
    pyro: "Pyro",
    nyx: "Nyx",
    stanton: "Stanton",
    ruinstation: "Ruin Station",
    checkmate: "Checkmate",
    orbituary: "Orbituary",
    starlightservicestation: "Starlight Service Station",
  };

  function key(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function split(token) {
    return String(token || "")
      .replace(/_/g, " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/([A-Za-z])(\d{2,})/g, "$1$2")
      .replace(/\s+/g, " ")
      .trim();
  }

  /** False for "final destination" and leftover Game.log fragments. */
  function isUsablePlace(raw) {
    const s = String(raw == null ? "" : raw).trim();
    if (!s || s.length > 64) return false;
    if (/^(?:final\s*)?destination\b/i.test(s)) return false;
    if (/^(team(?:[_\s].*)?|cl|notice|error|warning|item|navigation|quantum|travel|auth)$/i.test(s)) return false;
    if (/[\[\]|><{}]|::/.test(s)) return false;
    if (/\b\d{9,}\b/.test(s)) return false;
    if (/\bNOT\s+AUTH\b|\bCSCItem\b/i.test(s)) return false;
    if (!/^[\p{L}][\p{L}\p{N} _.'/(),:-]{0,63}$/u.test(s)) return false;
    return true;
  }

  /** Friendly name for a raw place token; "" stays "". */
  function friendly(raw) {
    let s = String(raw == null ? "" : raw).trim();
    if (!s) return "";
    if (!isUsablePlace(s)) return "";
    if (MAP[key(s)]) return MAP[key(s)];
    // OOC_Stanton_2_Crusader / OOC_Stanton_2c_Yela -> last part
    const ooc = s.match(/^OOC_[A-Za-z]+_\d+[a-z]?_(.+)$/);
    if (ooc) s = ooc[1];
    // Stanton1_Lorville / Stanton4_Shubin_SCD1 -> drop system prefix
    s = s.replace(/^(?:Stanton|Pyro|Nyx)\d+[a-z]?_/i, "");
    if (MAP[key(s)]) return MAP[key(s)];
    const parts = s.split(/[_\s]+/).filter(Boolean).map((p) => MAP[key(p)] || split(p));
    return parts.join(" ").trim() || split(s);
  }

  function ago(ms) {
    const m = Math.round(ms / 60000);
    if (m < 1) return "just now";
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
  }

  const FRESH_MS = 10 * 60 * 1000;

 /**
 * What to show in the Location column.
 * - in quantum: "In quantum to X" (or "In quantum")
 * - stale or older than 10 min: "Last known: X (12m ago)"
 * - else the place.
 */
  function display(row, now) {
    if (!row) return "";
    const loc = String(row.location || "").trim();
    const clock = Number(now) || Date.now();
    if (row.locationNote) return String(row.locationNote);
    if (!loc) return "";
    const at = Number(row.locationAt) || 0;
    if (row.locationStale || (at && clock - at > FRESH_MS)) {
      return at ? `Last known: ${loc} (${ago(clock - at)})` : `Last known: ${loc}`;
    }
    return loc;
  }

  const SOURCE_LABEL = { log: "your log", shared: "shared", report: "report" };

 /**
 * "Last seen in-game": the newest in-game place from this PC's
 * Game.log ("your log"), shared sightings ("shared") or a contact report the
 * user can see ("report"), with its age. Never the RSI profile location.
 * report = { location, at (ms) } or null. Returns { text, at, src }.
 */
  function lastSeen(row, report, now) {
    const clock = Number(now) || Date.now();
    const r = row || {};
    const localPlace = String(r.location || "").trim();
    const local = (localPlace || r.locationNote)
      ? { place: localPlace, note: r.locationNote ? String(r.locationNote) : "", at: Number(r.locationAt) || 0, src: SOURCE_LABEL[r.locationSrc] ? r.locationSrc : "log" }
      : null;
    const repPlace = report && String(report.location || "").trim();
    const rep = repPlace ? { place: friendly(repPlace), note: "", at: Number(report.at) || 0, src: "report" } : null;
    let best = local;
    if (rep && (!best || rep.at > best.at)) best = rep;
    if (!best) return { text: "unknown", at: 0, src: "" };
    const what = best.note || best.place;
    const bits = [what];
    if (best.at) bits.push(ago(Math.max(0, clock - best.at)));
    bits.push(SOURCE_LABEL[best.src]);
    return { text: bits.join(" · "), at: best.at, src: best.src };
  }

  return { MAP, friendly, isUsablePlace, display, lastSeen, SOURCE_LABEL, FRESH_MS };
});
