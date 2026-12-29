// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const LocationNames = require("../renderer/location-names");
const ScNames = require("../renderer/sc-names");

// PR : own location per row with time, friendly names,
// never wiped by an empty value, and marked stale on quantum travel.
// Joe 2026-10-19: locationSrc says where the in-game place came from:
// "log" (this PC's Game.log) or "shared" (another player's shared sighting).
function locationSource(extra, ev) {
  if (extra && extra.senderHandle) return "shared";
  if (ev && ev.source === "intel-stream" && ev.senderHandle) return "shared";
  return "log";
}

function stampLocation(prev, next, extra, at, stale, ev) {
  if (!extra) return;
  if (Object.prototype.hasOwnProperty.call(extra, "location")) {
    const raw = String(extra.location == null ? "" : extra.location).trim();
    const usable = Boolean(raw) && LocationNames.isUsablePlace(raw);
    if (!usable || stale) {
      next.location = prev.location || (stale && usable ? LocationNames.friendly(raw) : "");
    } else {
      next.location = LocationNames.friendly(raw);
      next.locationRaw = raw;
      next.locationAt = Number(at) || Date.now();
      next.locationStale = false;
      next.locationNote = "";
      next.locationSrc = locationSource(extra, ev);
    }
  }
  if (Object.prototype.hasOwnProperty.call(extra, "quantumTo")) {
    delete next.quantumTo;
    if (!stale) {
      const dest = LocationNames.isUsablePlace(extra.quantumTo || "")
        ? LocationNames.friendly(extra.quantumTo || "")
        : "";
      next.locationStale = true;
      next.locationNote = dest ? `In quantum to ${dest}` : "In quantum";
      next.locationAt = next.locationAt || Number(at) || Date.now();
      if (!next.locationSrc) next.locationSrc = locationSource(extra, ev);
    }
  }
}

// "Aboard Drake Cutlass Black" when a zone is a ship entity, else the place.
function zonePlace(zone) {
  const z = String(zone || "").trim();
  if (!z) return "";
  const ship = z.match(/^([A-Z]{3,5}_[A-Za-z0-9_]+?)_(\d{6,})$/);
  if (ship) return `Aboard ${ScNames.friendly(ship[1])}`;
  return z;
}

module.exports = {
  locationSource,
  stampLocation,
  zonePlace,
};
