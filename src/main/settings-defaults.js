// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.126 out-of-the-box defaults.
 *
 * New defaults apply only to keys the user never stored (same approach as
 * autoApplyUpdates): an explicit stored value, true or false, always wins.
 * Privacy rule: intel sharing, Global Identity Mapping, archive reading and
 * every debug output stay OFF; the in-game HUD stays off (alpha).
 */

const NEW_DEFAULTS_0126 = Object.freeze({
  gameLogEnabled: true, // local only: fills Contacts on first run; nothing is sent because of it
  colorByReputation: true, // smooth red (0) -> blue (50) -> green (100)
  showOrgActivities: true,
  includeGlobalChatTags: true, // only affects local drawing
  hideStowedShips: true,
  collapseResultsOnSelect: true,
  groupSharersByOrg: true,
});

// Never changed by a default; listed so tests can prove they stay off.
// 0.1.140 (READER-1, ticket 1422): readerDebug left the list with the rest of
// the reader debug capture removal.
const STAY_OFF = Object.freeze([
  "intelStreamEnabled", "geidMapEnabled", "archiveLogsEnabled", "gameLogDebugForward",
  "parsepackUnknownsForward", "healthTelemetry", "telemetryExtra",
  "telemetrySessionCheck", "forwardClientLogs", "hudEnabled",
]);

// Quick bar keys (new in 0.1.126). Values are validated in normalizeQuickBar.
const QUICKBAR_DEFAULTS = Object.freeze({
  partyFilter: "all",
  contactsSort: "last_seen",
  shipsSort: "last_seen",
  contactsShow: "all",
  searchScope: "citizens",
  searchShowRecent: false,
  searchFromContacts: false,
  dataViewMode: "all",
  battleRange: "fight",
  battleMineOnly: false,
  contactsGroupBy: Object.freeze({ players: "none", ships: "none" }),
});
const GROUP_BY = ["none", "org", "rep", "party"];

function stored(parsed, key) {
  return Boolean(parsed) && Object.prototype.hasOwnProperty.call(parsed, key) && parsed[key] != null;
}

/**
 * Apply NEW_DEFAULTS_0126 to settings for every key absent from the stored
 * file (parsed). hideStowedShips also honours its legacy alias stowRemovesShips.
 * Returns the list of keys that took the new default.
 */
function applyNewDefaults(settings, parsed) {
  const applied = [];
  for (const [key, value] of Object.entries(NEW_DEFAULTS_0126)) {
    if (stored(parsed, key)) { settings[key] = Boolean(parsed[key]); continue; }
    if (key === "hideStowedShips" && stored(parsed, "stowRemovesShips")) {
      settings.hideStowedShips = Boolean(parsed.stowRemovesShips);
      continue;
    }
    settings[key] = value;
    applied.push(key);
  }
  return applied;
}

const PICK = {
  partyFilter: ["all", "hide", "only"],
  contactsSort: ["last_seen", "rep_asc", "rep_desc", "name", "org", "times_seen"],
  shipsSort: ["last_seen", "name", "occupants"],
  contactsShow: ["all", "flagged", "recent"],
  searchScope: ["citizens", "orgs", "all"],
  dataViewMode: ["inputs", "outputs", "sharers", "all"],
  battleRange: ["fight", "15m", "session"],
};

/**
 * Validate quick bar keys in place. The party tri-state replaces
 * hidePartyContacts + partyOnlyContacts; both legacy booleans are kept as
 * mirrors so older code paths agree (and both can never be on at once).
 * source = the patch/stored object used to tell which side changed.
 */
function normalizeQuickBar(settings, source) {
  const s = settings;
  const src = source || {};
  let party = PICK.partyFilter.includes(src.partyFilter) ? src.partyFilter : "";
  if (!party) {
    if (src.partyOnlyContacts === true) party = "only";
    else if (src.hidePartyContacts === true) party = "hide";
    else if (src.hidePartyContacts === false || src.partyOnlyContacts === false) party = "all";
    else party = PICK.partyFilter.includes(s.partyFilter) ? s.partyFilter : (s.partyOnlyContacts === true ? "only" : s.hidePartyContacts === true ? "hide" : "all");
  }
  s.partyFilter = party;
  s.hidePartyContacts = party === "hide";
  s.partyOnlyContacts = party === "only";
  let scope = PICK.searchScope.includes(src.searchScope) ? src.searchScope : "";
  if (!scope && typeof src.searchCitizensOnly === "boolean") scope = src.searchCitizensOnly ? "citizens" : (s.searchScope === "orgs" ? "orgs" : "all");
  if (!scope) scope = PICK.searchScope.includes(s.searchScope) ? s.searchScope : (s.searchCitizensOnly === false ? "all" : "citizens");
  s.searchScope = scope;
  s.searchCitizensOnly = scope === "citizens";
  for (const key of ["contactsSort", "shipsSort", "contactsShow", "dataViewMode", "battleRange"]) {
    if (!PICK[key].includes(s[key])) s[key] = QUICKBAR_DEFAULTS[key];
  }
  s.searchShowRecent = s.searchShowRecent === true;
  s.searchFromContacts = s.searchFromContacts === true;
  s.battleMineOnly = s.battleMineOnly === true;
  const g = s.contactsGroupBy && typeof s.contactsGroupBy === "object" ? s.contactsGroupBy : {};
  s.contactsGroupBy = {
    players: GROUP_BY.includes(g.players) ? g.players : "none",
    ships: GROUP_BY.includes(g.ships) ? g.ships : "none",
  };
  return s;
}

/**
 * the Location column is on by default for players and
 * ships, also for existing users. Before this the player Location column could
 * not be picked (always off) and ships had none, so no stored "off" was a user
 * choice. Applied once, marked by locationColumnDefault; after that the user's
 * own on/off is kept.
 */
function applyLocationColumnDefault(settings, parsed) {
  if (stored(parsed, "locationColumnDefault")) {
    settings.locationColumnDefault = true;
    return false;
  }
  for (const key of ["contactsColumns", "shipColumns"]) {
    const list = Array.isArray(settings[key]) ? settings[key] : [];
    const item = list.find((c) => c && c.id === "location");
    if (item) item.enabled = true;
  }
  settings.locationColumnDefault = true;
  return true;
}

/**
 * the old "location" column becomes two columns:
 * "ingame_location" (Last seen in-game, on) where "location" was, and for players
 * "rsi_location" (RSI location, off) right after it. Applied once to the raw stored
 * lists, before ContactModel.normalize drops unknown ids, marked by
 * locationSplitDefault. Every other column keeps its place and on/off. Filters on
 * the old column move to the in-game one.
 */
function splitLocationList(list, withRsi) {
  if (!Array.isArray(list)) return list;
  const out = [];
  let placed = false;
  for (const item of list) {
    const id = item && item.id;
    if (id === "ingame_location" || id === "rsi_location") continue;
    if (id === "location") {
      if (placed) continue;
      out.push({ id: "ingame_location", enabled: true });
      if (withRsi) out.push({ id: "rsi_location", enabled: false });
      placed = true;
      continue;
    }
    out.push(item);
  }
  if (!placed && list.length) {
    out.push({ id: "ingame_location", enabled: true });
    if (withRsi) out.push({ id: "rsi_location", enabled: false });
  }
  return out;
}

function applyLocationSplit(settings, parsed) {
  if (stored(parsed, "locationSplitDefault")) {
    settings.locationSplitDefault = true;
    return false;
  }
  if (Array.isArray(settings.contactsColumns)) settings.contactsColumns = splitLocationList(settings.contactsColumns, true);
  if (Array.isArray(settings.shipColumns)) settings.shipColumns = splitLocationList(settings.shipColumns, false);
  if (Array.isArray(settings.contactsFilters)) {
    settings.contactsFilters = settings.contactsFilters.map((f) => (f && f.field === "location" ? { ...f, field: "ingame_location" } : f));
  }
  settings.locationSplitDefault = true;
  return true;
}

const EVENT_LOG_COL_IDS = Object.freeze(["source", "type", "time", "observed"]);
const EVENT_LOG_COL_DEFAULT = Object.freeze({ source: false, type: false, time: true, observed: false });
const EVENT_LOG_TIME_MODES = Object.freeze(["relative", "exact"]);
const EVENT_LOG_FILTER_KEYS = Object.freeze(["source", "type", "observed"]);

function normalizeEventLogTimeMode(raw) {
  const v = String(raw || "").trim().toLowerCase();
  return EVENT_LOG_TIME_MODES.includes(v) ? v : "relative";
}

function normalizeEventLogColumns(list) {
  const src = Array.isArray(list) ? list : [];
  const map = new Map();
  for (const item of src) {
    if (!item || !EVENT_LOG_COL_IDS.includes(item.id)) continue;
    map.set(item.id, item.enabled !== false);
  }
  return EVENT_LOG_COL_IDS.map((id) => ({
    id,
    enabled: map.has(id) ? map.get(id) === true : EVENT_LOG_COL_DEFAULT[id] === true,
  }));
}

function eventLogColumnOn(list, id) {
  const cols = normalizeEventLogColumns(list);
  const hit = cols.find((c) => c.id === id);
  return Boolean(hit && hit.enabled);
}

function normalizeEventLogColumnFilters(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const clean = (list) => {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    for (const item of list) {
      const s = String(item || "").trim().slice(0, 80);
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
      if (out.length >= 80) break;
    }
    return out;
  };
  return {
    source: clean(src.source),
    type: clean(src.type),
    observed: clean(src.observed),
  };
}

function pruneSelectedToPresent(selected, present) {
  const allow = new Set((Array.isArray(present) ? present : []).map((v) => String(v || "").trim()).filter(Boolean));
  return (Array.isArray(selected) ? selected : [])
    .map((v) => String(v || "").trim())
    .filter((v) => v && allow.has(v));
}

function pruneEventLogColumnFilters(filters, present) {
  const next = normalizeEventLogColumnFilters(filters);
  if (present && Object.prototype.hasOwnProperty.call(present, "observed")) {
    next.observed = pruneSelectedToPresent(next.observed, present.observed);
  }
  return next;
}

function clearObservedFilters(filters) {
  const next = normalizeEventLogColumnFilters(filters);
  next.observed = [];
  return next;
}

// (GPL-35): name reader engine. 0.1.138 is the IRIS test release:
// 'iris' is the default and 'tesseract' stays selectable as the fallback.
// Anything else is rejected -> default.
const NAME_READER_ENGINES = ["tesseract", "iris"];
function normalizeNameReaderEngine(value) {
  const s = String(value == null ? "" : value).trim();
  return NAME_READER_ENGINES.includes(s) ? s : "iris";
}

module.exports = {
  NAME_READER_ENGINES,
  normalizeNameReaderEngine,
  applyLocationSplit,
  splitLocationList,
  applyLocationColumnDefault,
  NEW_DEFAULTS_0126,
  STAY_OFF,
  QUICKBAR_DEFAULTS,
  applyNewDefaults,
  normalizeQuickBar,
  stored,
  EVENT_LOG_COL_IDS,
  EVENT_LOG_COL_DEFAULT,
  EVENT_LOG_TIME_MODES,
  EVENT_LOG_FILTER_KEYS,
  normalizeEventLogColumns,
  normalizeEventLogColumnFilters,
  pruneSelectedToPresent,
  pruneEventLogColumnFilters,
  clearObservedFilters,
  normalizeEventLogTimeMode,
  eventLogColumnOn,
};
