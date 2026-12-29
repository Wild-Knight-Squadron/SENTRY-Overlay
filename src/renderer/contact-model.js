// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Contacts table columns, typed filters, and fall-off.
 * Electron-free so node can unit-test it.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ContactModel = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const COLUMNS = [
    { id: "handle", label: "Handle", always: true, type: "text" },
    { id: "display_name", label: "Display name", type: "text" },
    { id: "last_seen", label: "Last seen", type: "datetime" },
    { id: "first_seen", label: "First seen", type: "datetime" },
    { id: "times_seen", label: "Times seen", type: "number" },
    { id: "main_org", label: "Main org", type: "text", picker: false },
    { id: "org_rank", label: "Org rank", type: "text" },
    { id: "enlisted", label: "Enlisted", type: "date", picker: false },
    { id: "reputation", label: "Reputation", type: "number" },
    { id: "tags", label: "Tags", type: "text" },
    { id: "notes", label: "Intel notes", type: "text", picker: false },
    // "Location" split in two. In-game (on by default) is the newest
    // place from your Game.log, shared sightings or reports; RSI is the profile field.
    { id: "ingame_location", label: "Last seen in-game", type: "text" },
    { id: "rsi_location", label: "RSI location", type: "text" },
    { id: "title", label: "Title", type: "text", picker: false },
    { id: "party", label: "Party", type: "text" },
    { id: "fps_weapon", label: "FPS weapon", type: "text" },
    { id: "status", label: "Status", type: "text" },
    { id: "sources", label: "Sources", type: "text" },
  ];

  const SHIP_COLUMNS = [
    { id: "display_name", label: "Ship", always: true, type: "text" },
    { id: "entityId", label: "Entity ID", type: "text" },
    { id: "occupants", label: "Occupants", type: "text" },
    { id: "associatedOrgs", label: "Associated orgs", type: "text" },
    { id: "lastEvent", label: "Last event", type: "text" },
    { id: "ingame_location", label: "Last seen in-game", type: "text" },
    { id: "status", label: "Status", type: "text" },
    { id: "last_seen", label: "Last seen", type: "datetime" },
    { id: "times_seen", label: "Times seen", type: "number" },
    { id: "party", label: "Party", type: "text" },
    { id: "sources", label: "Sources", type: "text" },
  ];

  // 0.1.126: "Times seen" is no longer on by default for ships (saves width).
  const SHIP_DEFAULT_ON = new Set([
    "display_name", "occupants", "lastEvent", "last_seen", "ingame_location",
  ]);

  const DEFAULT_ON = new Set([
    "handle", "last_seen", "reputation", "tags", "ingame_location",
  ]);

  const OPS = {
    text: [
      { id: "contains", label: "contains" },
      { id: "equals", label: "equals" },
      { id: "not_contains", label: "does not contain" },
    ],
    number: [
      { id: "gt", label: "over" },
      { id: "gte", label: "at least" },
      { id: "lt", label: "under" },
      { id: "lte", label: "at most" },
      { id: "eq", label: "equal to" },
    ],
    date: [
      { id: "before", label: "before" },
      { id: "after", label: "after" },
      { id: "between", label: "between" },
    ],
    datetime: [
      { id: "within_ms", label: "within last (min)" },
      { id: "older_than_ms", label: "older than (min)" },
      { id: "before", label: "before" },
      { id: "after", label: "after" },
      { id: "between", label: "between" },
    ],
  };

  const FALLOFF = [
    { id: 0, label: "Never" },
    { id: 2 * 60 * 1000, label: "2 minutes" },
    { id: 5 * 60 * 1000, label: "5 minutes" },
    { id: 15 * 60 * 1000, label: "15 minutes" },
    { id: 30 * 60 * 1000, label: "30 minutes" },
    { id: 60 * 60 * 1000, label: "1 hour" },
    { id: 4 * 60 * 60 * 1000, label: "4 hours" },
  ];

  const DEFAULT_FALLOFF_MS = 15 * 60 * 1000;

  const CLASSIC_CONTACTS_DISPLAY_MODES = ["combined", "split-v", "split-h", "players", "ships"];
  const OVERLAY_CONTACTS_DISPLAY_MODES = ["combined", "split-v", "players", "ships"];
  const CONTACTS_DISPLAY_MODES = OVERLAY_CONTACTS_DISPLAY_MODES;

  function firstSettingValue(settings, keys) {
    if (!settings || typeof settings !== "object") return "";
    for (const key of keys) {
      if (settings[key] != null && String(settings[key]).trim() !== "") return settings[key];
    }
    return "";
  }

  function isRetiredContactsDisplayMode(value) {
    return String(value == null ? "" : value).toLowerCase() === "windows";
  }

  function normalizeContactsDisplayModeClassic(value) {
    const raw = String(value == null ? "" : value).toLowerCase();
    if (CLASSIC_CONTACTS_DISPLAY_MODES.includes(raw)) return raw;
    if (raw === "tab" || raw === "windows") return "combined";
    return "combined";
  }

  function normalizeContactsDisplayModeOverlay(value) {
    const raw = String(value == null ? "" : value).toLowerCase();
    if (OVERLAY_CONTACTS_DISPLAY_MODES.includes(raw)) return raw;
    if (raw === "tab" || raw === "split-h" || raw === "windows") return "combined";
    return "combined";
  }

  function normalizeContactsDisplayMode(value) {
    return normalizeContactsDisplayModeOverlay(value);
  }

  function contactsDisplayModeClassicOf(settings) {
    return normalizeContactsDisplayModeClassic(firstSettingValue(settings, [
      "contactsDisplayModeClassic",
      "contactsDisplayMode",
      "contactsLayout",
    ]));
  }

  function contactsDisplayModeOverlayOf(settings) {
    return normalizeContactsDisplayModeOverlay(firstSettingValue(settings, [
      "contactsDisplayModeOverlay",
      "contactsDisplayMode",
      "contactsLayout",
    ]));
  }

  function contactsDisplayModeOf(settings) {
    return contactsDisplayModeOverlayOf(settings);
  }

  function rewriteRetiredContactsDisplayModes(settings) {
    if (!settings || typeof settings !== "object") return false;
    const raw = [
      settings.contactsDisplayModeOverlay,
      settings.contactsDisplayModeClassic,
      settings.contactsDisplayMode,
      settings.contactsLayout,
    ];
    const overlayMode = contactsDisplayModeOverlayOf(settings);
    const classicMode = contactsDisplayModeClassicOf(settings);
    const changed = raw.some((value) => isRetiredContactsDisplayMode(value))
      || String(settings.contactsDisplayModeOverlay || "") !== overlayMode
      || String(settings.contactsDisplayModeClassic || "") !== classicMode
      || String(settings.contactsDisplayMode || "") !== overlayMode
      || String(settings.contactsLayout || "") !== overlayMode;
    settings.contactsDisplayModeOverlay = overlayMode;
    settings.contactsDisplayModeClassic = classicMode;
    settings.contactsDisplayMode = overlayMode;
    settings.contactsLayout = overlayMode;
    return changed;
  }

  function bothPanesVisible(mode) {
    return mode === "combined" || mode === "split-v" || mode === "split-h";
  }

  // Overlay split-v used to sit Area intel under Players and steal height.
  // Hide it there only. Classic and every other Overlay mode keep the strip.
  function areaIntelShownInLayout(mode, surface) {
    const layout = String(mode || "");
    const where = String(surface || "overlay").toLowerCase();
    if (where === "overlay" && layout === "split-v") return false;
    return true;
  }

  function catalog(kind) {
    return (kind === "ship" ? SHIP_COLUMNS : COLUMNS).slice();
  }

  function isPickerColumn(col) {
    return Boolean(col) && col.picker !== false;
  }

  function columnType(id, kind) {
    const col = catalog(kind).find((c) => c.id === id);
    return col ? col.type : "text";
  }

  function opsFor(field) {
    return OPS[columnType(field)] || OPS.text;
  }

  function defaults(kind) {
    const on = kind === "ship" ? SHIP_DEFAULT_ON : DEFAULT_ON;
    return catalog(kind).map((col) => ({
      id: col.id,
      enabled: col.always || on.has(col.id),
    }));
  }

  function normalize(list, kind) {
    const cols = catalog(kind);
    const known = new Map(cols.map((col) => [col.id, col]));
    const on = kind === "ship" ? SHIP_DEFAULT_ON : DEFAULT_ON;
    const seen = new Set();
    const out = [];
    if (Array.isArray(list)) {
      for (const item of list) {
        const id = item && item.id;
        if (!known.has(id) || seen.has(id)) continue;
        seen.add(id);
        const spec = known.get(id);
        const always = Boolean(spec.always);
        const pick = isPickerColumn(spec);
        out.push({ id, enabled: always || (pick && item.enabled !== false) });
      }
    }
    for (const col of cols) {
      if (seen.has(col.id)) continue;
      out.push({ id: col.id, enabled: col.always || (isPickerColumn(col) && on.has(col.id)) });
    }
    return out;
  }

  function labeled(list, kind) {
    const cols = catalog(kind);
    const labels = new Map(cols.map((col) => [col.id, col.label]));
    return normalize(list, kind).filter((item) => {
      const spec = cols.find((c) => c.id === item.id);
      return isPickerColumn(spec);
    }).map((item) => ({
      ...item,
      label: labels.get(item.id) || item.id,
      always: Boolean(cols.find((c) => c.id === item.id && c.always)),
      type: columnType(item.id, kind),
    }));
  }

  function enabledColumns(list, kind) {
    return labeled(list, kind).filter((item) => item.enabled);
  }

  function isBlankHudPart(value) {
    const s = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    if (!s) return true;
    if (s === "—" || s === "–" || s === "-" || s === "--") return true;
    return false;
  }

  function joinHudFields(parts, sep) {
    const delim = sep == null ? " - " : String(sep);
    const kept = [];
    for (const raw of parts || []) {
      const s = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
      if (isBlankHudPart(s)) continue;
      kept.push(s);
    }
    return kept.join(delim);
  }

  function hudSubtitle(row, list, kind, formatValue) {
    const cols = enabledColumns(list, kind).filter((col) => !col.always && col.id !== "main_org" && col.id !== "tags");
    const fmt = typeof formatValue === "function" ? formatValue : ((col, rec) => rec && rec[col.id]);
    return joinHudFields(cols.map((col) => fmt(col, row)));
  }

  function formatSources(sources, falloffMs, now) {
    const clock = now == null ? Date.now() : Number(now);
    const windowMs = clampFalloff(falloffMs);
    const cutoff = windowMs ? clock - windowMs : 0;
    const names = [];
    const map = sources && typeof sources === "object" && !Array.isArray(sources) ? sources : {};
    for (const [name, ts] of Object.entries(map)) {
      if (!name) continue;
      if (cutoff && Number(ts) < cutoff) continue;
      names.push(name);
    }
    if (!names.length && Array.isArray(sources)) names.push(...sources.filter(Boolean));
    if (names.length > 4) return String(names.length);
    return names.join(", ");
  }


  function citizenSearchScore(item, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!item || typeof item !== "object" || !q) return 0;
    const handle = String(item.handle || item.id || item.citizen_handle || "").trim().toLowerCase();
    const name = String(item.display_name || "").trim().toLowerCase();
    if (!handle) return 0;
    if (handle === q || name === q) return 100;
    const sim = Number(item.sim);
    const api = Number.isFinite(sim) ? Math.max(0, Math.min(1, sim)) * 100 : 0;
    let local = 0;
    if (handle.startsWith(q) || (name && name.startsWith(q))) local = 90;
    else if (handle.includes(q) || (name && name.includes(q))) local = 55;
    return Math.max(api, local);
  }

  function rankCitizenSearch(results, query, limit) {
    const q = String(query || "").trim();
    const cap = Number(limit) > 0 ? Number(limit) : 10;
    const rows = (Array.isArray(results) ? results : []).filter((item) => {
      if (!item || typeof item !== "object") return false;
      if (item.type && item.type !== "citizen") return false;
      if (item.status === "pending") return false;
      return Boolean(String(item.handle || item.id || item.citizen_handle || "").trim());
    }).map((item) => ({
      ...item,
      handle: String(item.handle || item.id || item.citizen_handle || "").trim(),
      matchPct: citizenSearchScore(item, q),
    }));
    const ql = q.toLowerCase();
    rows.sort((a, b) => {
      if (b.matchPct !== a.matchPct) return b.matchPct - a.matchPct;
      const ah = String(a.handle || "").toLowerCase();
      const bh = String(b.handle || "").toLowerCase();
      const aExact = ah === ql ? 0 : 1;
      const bExact = bh === ql ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      return ah.localeCompare(bh);
    });
    const seen = new Set();
    const out = [];
    for (const row of rows) {
      const key = String(row.handle).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(row);
      if (out.length >= cap) break;
    }
    return out;
  }

  function statusLabel(row) {
    const ev = String((row && (row.status || row.lastEvent)) || "").toLowerCase();
    if (ev === "death" || ev === "killed") return "KIA";
    if (ev.includes("incap")) return "Incapacitated";
    if (ev === "corpse" || (row && row.corpseNearby)) return "Corpse nearby";
    if (ev === "fps-weapon") return "FPS weapon";
    if (ev === "stow") return "Stowed";
    if (ev === "collision") return "Collision";
    if (ev === "pilot leave") return "Left seat";
    if (ev === "pilot") return "Crew";
    if (ev === "party") return "Party";
    return (row && row.lastEvent) || "—";
  }

  function move(list, index, delta, kind) {
    const next = normalize(list, kind);
    const dest = index + delta;
    if (dest < 0 || dest >= next.length) return next;
    const [row] = next.splice(index, 1);
    next.splice(dest, 0, row);
    return next;
  }

  function parseDate(value) {
    if (value == null || value === "") return null;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    const s = String(value).trim();
    if (!s) return null;
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : t;
  }

  function relativeTime(ms, now) {
    if (ms == null || ms === "") return "—";
    const at = Number(ms);
    if (!Number.isFinite(at)) return "—";
    const delta = Math.max(0, Number(now) - at);
    if (delta < 15 * 1000) return "just now";
    if (delta < 60 * 1000) return `${Math.floor(delta / 1000)}s ago`;
    if (delta < 60 * 60 * 1000) return `${Math.floor(delta / 60000)}m ago`;
    if (delta < 24 * 60 * 60 * 1000) return `${Math.floor(delta / 3600000)}h ago`;
    return `${Math.floor(delta / 86400000)}d ago`;
  }

  function clampFalloff(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(n, 7 * 24 * 60 * 60 * 1000);
  }

  function pruneFalloff(contacts, falloffMs, now) {
    const list = Array.isArray(contacts) ? contacts : [];
    const windowMs = clampFalloff(falloffMs);
    if (!windowMs) return list.slice();
    const cutoff = Number(now) - windowMs;
    return list.filter((row) => Number(row && row.lastSeenAt) >= cutoff);
  }

  function textOf(row, field) {
    const value = row && row[field];
    if (Array.isArray(value)) return value.join(" ");
    if (value == null) return "";
    return String(value);
  }

  function matchText(haystack, op, needle) {
    const hay = String(haystack || "").toLowerCase();
    const needleText = String(needle == null ? "" : needle).toLowerCase();
    if (op === "contains") return !needleText || hay.includes(needleText);
    if (op === "equals") return hay === needleText;
    if (op === "not_contains") return !needleText || !hay.includes(needleText);
    return true;
  }

  function matchNumber(value, op, raw) {
    if (value == null || value === "") return false;
    const n = Number(value);
    const target = Number(raw);
    if (!Number.isFinite(n) || !Number.isFinite(target)) return false;
    if (op === "gt") return n > target;
    if (op === "gte") return n >= target;
    if (op === "lt") return n < target;
    if (op === "lte") return n <= target;
    if (op === "eq") return n === target;
    return true;
  }

  function matchDate(ms, op, a, b) {
    if (ms == null) return false;
    const t1 = parseDate(a);
    const t2 = parseDate(b);
    if (op === "before") return t1 != null && ms < t1;
    if (op === "after") return t1 != null && ms > t1;
    if (op === "between" && t1 != null && t2 != null) {
      const lo = Math.min(t1, t2);
      const hi = Math.max(t1, t2);
      return ms >= lo && ms <= hi;
    }
    return false;
  }

  function matchDuration(ms, op, rawMinutes, now) {
    if (ms == null) return false;
    const minutes = Number(rawMinutes);
    if (!Number.isFinite(minutes) || minutes < 0) return false;
    const windowMs = minutes * 60 * 1000;
    const age = Number(now) - ms;
    if (op === "within_ms") return age <= windowMs;
    if (op === "older_than_ms") return age > windowMs;
    return false;
  }

  function rowMillis(row, field) {
    if (!row) return null;
    if (field === "last_seen") return parseDate(row.last_seen != null ? row.last_seen : row.lastSeenAt);
    if (field === "first_seen") return parseDate(row.first_seen != null ? row.first_seen : row.firstSeenAt);
    if (field === "enlisted") return parseDate(row.enlisted_ms != null ? row.enlisted_ms : row.enlisted);
    return parseDate(row[field]);
  }

  function isBlank(value) {
    return value == null || String(value).trim() === "";
  }

  function matchFilter(row, filter, now) {
    if (!filter || !filter.field) return true;
    const field = filter.field;
    const op = filter.op;
    if (op === "between") {
      if (isBlank(filter.value) || isBlank(filter.value2)) return true;
    } else if (isBlank(filter.value)) {
      return true;
    }
    const type = columnType(field);
    if (type === "number") return matchNumber(row && row[field], op, filter.value);
    if (type === "date" || type === "datetime") {
      const ms = rowMillis(row, field);
      if (op === "within_ms" || op === "older_than_ms") {
        return matchDuration(ms, op, filter.value, now);
      }
      return matchDate(ms, op, filter.value, filter.value2);
    }
    return matchText(textOf(row, field), op, filter.value);
  }

  function normalizeFilters(list) {
    if (!Array.isArray(list)) return [];
    const known = new Set(COLUMNS.concat(SHIP_COLUMNS).map((col) => col.id));
    const out = [];
    for (const item of list) {
      if (!item || !known.has(item.field)) continue;
      const allowed = new Set(opsFor(item.field).map((op) => op.id));
      const op = allowed.has(item.op) ? item.op : opsFor(item.field)[0].id;
      out.push({
        id: String(item.id || `f${out.length + 1}`),
        field: item.field,
        op,
        value: item.value == null ? "" : item.value,
        value2: item.value2 == null ? "" : item.value2,
      });
    }
    return out;
  }

  function applyFilters(rows, filters, now) {
    const list = Array.isArray(rows) ? rows : [];
    const rules = normalizeFilters(filters);
    if (!rules.length) return list.slice();
    const clock = now == null ? Date.now() : now;
    return list.filter((row) => rules.every((rule) => matchFilter(row, rule, clock)));
  }

  function compareRows(a, b, sortKey, dir) {
    const key = sortKey || "last_seen";
    const mul = dir === "asc" ? 1 : -1;
    const type = columnType(key);
    let av;
    let bv;
    if (type === "number") {
      av = a && a[key] != null && a[key] !== "" ? Number(a[key]) : null;
      bv = b && b[key] != null && b[key] !== "" ? Number(b[key]) : null;
    } else if (type === "date" || type === "datetime") {
      av = rowMillis(a, key);
      bv = rowMillis(b, key);
    } else {
      av = textOf(a, key).toLowerCase();
      bv = textOf(b, key).toLowerCase();
      if (av < bv) return -1 * mul;
      if (av > bv) return 1 * mul;
      return 0;
    }
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (av < bv) return -1 * mul;
    if (av > bv) return 1 * mul;
    return 0;
  }

  function sortRows(rows, sortKey, dir) {
    return (Array.isArray(rows) ? rows.slice() : []).sort((a, b) => compareRows(a, b, sortKey, dir));
  }

  function rowKey(row) {
    if (!row) return "";
    if (row.kind === "ship") return `ship:${String(row.entityId || row.shipId || "").trim()}`;
    return `player:${String(row.handle || "").trim().toLowerCase()}`;
  }

  function applyIgnore(rows, ignored) {
    const skip = ignored instanceof Set ? ignored : new Set(ignored || []);
    if (!skip.size) return Array.isArray(rows) ? rows.slice() : [];
    return (Array.isArray(rows) ? rows : []).filter((row) => !skip.has(rowKey(row)));
  }

  function sortPinned(rows, pinned, sortKey, dir) {
    const keys = pinned instanceof Set ? pinned : new Set(pinned || []);
    const sorted = sortRows(rows, sortKey, dir);
    if (!keys.size) return sorted;
    const top = [];
    const rest = [];
    for (const row of sorted) {
      if (keys.has(rowKey(row))) top.push(row);
      else rest.push(row);
    }
    return top.concat(rest);
  }

  function emptyFilter(field) {
    const id = field && COLUMNS.some((c) => c.id === field) ? field : "reputation";
    return {
      id: `f${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`,
      field: id,
      op: opsFor(id)[0].id,
      value: "",
      value2: "",
    };
  }

  const NOT_HULL = /^(player|unknown|unnamed|none|null|undefined|n\/a)$/i;

  function hullName(row) {
    if (!row) return "";
    const names = [row.shipClassLabel, row.classLabel, row.shipClass, row.className];
    for (const raw of names) {
      const name = String(raw || "").trim();
      if (name) return name;
    }
    return "";
  }

  function isUnnamedShip(row) {
    if (!row) return false;
    if (row.kind && row.kind !== "ship") return false;
    const entity = String(row.entityId || row.shipId || "").trim();
    const hull = hullName(row);
    if (!hull) return true;
    if (entity && hull === entity) return true;
    if (/^\d+$/.test(hull)) return true;
    if (NOT_HULL.test(hull)) return true;
    return false;
  }

  const ASSOC_SWATCHES = [
    "#e53935", "#fb8c00", "#fdd835", "#7cb342", "#00897b", "#039be5",
    "#5e35b1", "#d81b60", "#ef6c00", "#c0ca33", "#26a69a", "#3949ab",
    "#8e24aa", "#ff7043", "#43a047", "#1e88e5",
  ];

  function isUsableAssocColor(color) {
    const c = String(color || "").trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(c)) return false;
    const n = c.slice(1).toLowerCase();
    if (n === "000000" || n === "ffffff") return false;
    const r = parseInt(n.slice(0, 2), 16);
    const g = parseInt(n.slice(2, 4), 16);
    const b = parseInt(n.slice(4, 6), 16);
    if (r < 20 && g < 20 && b < 20) return false;
    if (r > 240 && g > 240 && b > 240) return false;
    return true;
  }

  // 0.1.126: smooth gradient, no cutoff. Red at 0, blue at 50, green at
  // 100, linearly interpolated between the stops.
  const REP_STOPS = [
    { at: 0, rgb: [229, 57, 53] },
    { at: 50, rgb: [30, 136, 229] },
    { at: 100, rgb: [67, 160, 71] },
  ];

  function reputationRgb(rep) {
    if (rep == null || rep === "") return null;
    const n = Number(rep);
    if (!Number.isFinite(n)) return null;
    const v = Math.max(0, Math.min(100, n));
    let lo = REP_STOPS[0];
    let hi = REP_STOPS[REP_STOPS.length - 1];
    for (let i = 0; i < REP_STOPS.length - 1; i += 1) {
      if (v >= REP_STOPS[i].at && v <= REP_STOPS[i + 1].at) { lo = REP_STOPS[i]; hi = REP_STOPS[i + 1]; break; }
    }
    const t = hi.at === lo.at ? 0 : (v - lo.at) / (hi.at - lo.at);
    return lo.rgb.map((c, i) => Math.round(c + (hi.rgb[i] - c) * t));
  }

  function reputationColor(rep) {
    const rgb = reputationRgb(rep);
    return rgb ? `rgb(${rgb[0]},${rgb[1]},${rgb[2]})` : "";
  }

  function rowReputationScore(row, lookupHandle) {
    if (!row || typeof row !== "object") return null;
    const lookup = typeof lookupHandle === "function" ? lookupHandle : function () { return null; };
    if ((row.kind || "player") === "ship") {
      const handles = Array.isArray(row.associatedHandles) ? row.associatedHandles : [];
      const primary = handles.find((h) => String(h || "").trim());
      if (!primary) return null;
      const score = lookup(primary);
      return score == null || score === "" ? null : score;
    }
    if (row.reputation != null && row.reputation !== "") return row.reputation;
    const fromHandle = lookup(row.handle);
    return fromHandle == null || fromHandle === "" ? null : fromHandle;
  }

  function seenRecord(existing, handle, now) {
    const at = Number(now) || Date.now();
    const name = String(handle || "").trim();
    if (!name) return existing || null;
    if (!existing) {
      return { handle: name, firstSeenAt: at, lastSeenAt: at, timesSeen: 1 };
    }
    // 0.1.124: event time, never arrival time; a stale event never moves a
    // contact back or above one with newer activity.
    const prevAt = Number(existing.lastSeenAt) || 0;
    const firstAt = Number(existing.firstSeenAt) || at;
    return {
      handle: name,
      firstSeenAt: Math.min(firstAt, at),
      lastSeenAt: Math.max(prevAt, at),
      timesSeen: (Number(existing.timesSeen) || 0) + 1,
    };
  }

  return {
    COLUMNS,
    SHIP_COLUMNS,
    FALLOFF,
    DEFAULT_FALLOFF_MS,
    CONTACTS_DISPLAY_MODES,
    CLASSIC_CONTACTS_DISPLAY_MODES,
    OVERLAY_CONTACTS_DISPLAY_MODES,
    normalizeContactsDisplayMode,
    normalizeContactsDisplayModeClassic,
    normalizeContactsDisplayModeOverlay,
    contactsDisplayModeOf,
    contactsDisplayModeClassicOf,
    contactsDisplayModeOverlayOf,
    isRetiredContactsDisplayMode,
    rewriteRetiredContactsDisplayModes,
    bothPanesVisible,
    areaIntelShownInLayout,
    catalog,
    columnType,
    opsFor,
    defaults,
    normalize,
    labeled,
    enabledColumns,
    isPickerColumn,
    joinHudFields,
    hudSubtitle,
    move,
    parseDate,
    clampFalloff,
    pruneFalloff,
    matchFilter,
    normalizeFilters,
    applyFilters,
    compareRows,
    sortRows,
    rowKey,
    applyIgnore,
    sortPinned,
    emptyFilter,
    seenRecord,
    relativeTime,
    ASSOC_SWATCHES,
    isUsableAssocColor,
    reputationColor,
    reputationRgb,
    REP_STOPS,
    rowReputationScore,
    isUnnamedShip,
    hullName,
    formatSources,
    statusLabel,
    citizenSearchScore,
    rankCitizenSearch,
  };
});
