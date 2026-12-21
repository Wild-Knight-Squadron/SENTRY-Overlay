// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Map Overlay events (Game.log, party, occupancy, shared intel) to short
 * factual sentences for the Events view. Display-only. Neutral wording.
 * Electron-free (main + renderer + node tests).
 *
 * Richer 5W detail (who / what / where / when / why) is resolved here from
 * the event, parse-time _narrative hints, and the local contact-book lookup
 * on ctx. Nothing here is uploaded or shared.
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./location-names"), require("./sc-names"));
  } else root.NarrativeMap = factory(root.LocationNames, root.ScNames);
})(typeof globalThis !== "undefined" ? globalThis : this, function (LocationNames, ScNames) {
  const PLACE = LocationNames && typeof LocationNames.friendly === "function"
    ? LocationNames.friendly
    : (s) => String(s || "").replace(/_/g, " ").trim();

  const Ships = ScNames && typeof ScNames.shipName === "function" ? ScNames : null;

  const NOISE = new Set([
    "inventory", "equipment", "entity-touch", "env", "vehicles", "actor",
    "local", "session", "reader", "loot",
  ]);

  const TYPE_LABELS = {
    local: "Session",
    session: "Session",
    shard: "Server",
    disconnect: "Session",
    player: "Player",
    party: "Party",
    "party-state": "Party",
    hud: "Notice",
    location: "Travel",
    ship: "Ship",
    pilot: "Ship",
    stow: "Ship",
    dock: "Ship",
    asop: "Hangar",
    kill: "Combat",
    death: "Combat",
    collision: "Combat",
    "vehicle-destruction": "Combat",
    mission: "Mission",
    "mission-member": "Mission",
    loot: "Activity",
    "ship-nearby": "Ship",
    reader: "Name reader",
    associate: "Contacts",
    unmap: "Contacts",
    "party-ship": "Party",
    other: "Activity",
  };

  const FILTER_TYPES = [
    { id: "all", label: "All" },
    { id: "party", label: "Party" },
    { id: "travel", label: "Travel" },
    { id: "hangar", label: "Hangar" },
    { id: "ship", label: "Ships" },
    { id: "player", label: "Players" },
    { id: "combat", label: "Combat" },
    { id: "mission", label: "Missions" },
    { id: "session", label: "Session" },
    { id: "other", label: "Other" },
  ];

  const MAKER_WORDS = {
    RSI: "RSI", DRAK: "Drake", AEGS: "Aegis", ANVL: "Anvil", ORIG: "Origin",
    MISC: "MISC", CRUS: "Crusader", GRIN: "Greycat", TMBL: "Tumbril",
    XIAN: "Aopoa", VNCL: "Vanduul", BANU: "Banu", CNOU: "C.O.", KRIG: "Kruger",
    GAMA: "Gatac", ESPR: "Esperia",
  };

  function typeLabel(type) {
    return TYPE_LABELS[String(type || "")] || "Activity";
  }

  function categoryOf(ev, mappedType) {
    const t = String((mappedType || (ev && ev.type) || "")).toLowerCase();
    if (t === "party" || t === "party-state" || t === "party-ship") return "party";
    if (t === "location" || (t === "player" && ev && /qt/i.test(String(ev.via || "")))) return "travel";
    if (t === "asop" || (ev && ev.kind === "hangar") || /hangar/i.test(String((ev && ev.via) || ""))) return "hangar";
    if (t === "ship" || t === "pilot" || t === "stow" || t === "dock" || t === "ship-nearby") return "ship";
    if (t === "kill" || t === "death" || t === "collision" || t === "vehicle-destruction") return "combat";
    if (t === "mission" || t === "mission-member") return "mission";
    if (t === "local" || t === "session" || t === "shard" || t === "disconnect") return "session";
    if (t === "player" || t === "reader") return "player";
    return "other";
  }

  function sameHandle(a, b) {
    return Boolean(a && b && String(a).toLowerCase() === String(b).toLowerCase());
  }

  function isRawId(value) {
    const s = String(value || "").trim();
    if (!s) return true;
    if (/^unknown$/i.test(s)) return true;
    if (/MISSING/i.test(s)) return true;
    if (/^\d+$/.test(s)) return true;
    if (/^[0-9a-f]{8,}$/i.test(s) && /\d/.test(s)) return true;
    return false;
  }

  function hintsOf(ev) {
    return ev && ev._narrative && typeof ev._narrative === "object" ? ev._narrative : {};
  }

  function shipName(raw) {
    const s = String(raw || "").trim();
    if (!s || isRawId(s)) return "";
    if (Ships) {
      const named = Ships.shipName(s);
      if (named && !isRawId(named)) return named;
    }
    const stripped = s.replace(/^(RSI|DRAK|AEGS|ANVL|ORIG|MISC|CRUS|GRIN|TMBL|XIAN|VNCL|BANU|CNOU|KRIG|GAMA|ESPR)_/i, (m, code) => {
      const word = MAKER_WORDS[String(code).toUpperCase()];
      return word ? `${word} ` : "";
    }).replace(/_/g, " ").replace(/\s+/g, " ").trim();
    if (stripped && !isRawId(stripped)) return stripped;
    if (/^[A-Za-z][A-Za-z0-9][A-Za-z0-9 _-]{0,40}$/.test(s) && !/^(class|entity|vehicle|unknown|none)$/i.test(s)) {
      return s.replace(/_/g, " ");
    }
    return "";
  }

  function itemName(raw) {
    const s = String(raw || "").trim();
    if (!s || isRawId(s)) return "";
    if (Ships && typeof Ships.friendly === "function") {
      const named = Ships.friendly(s);
      if (named && !isRawId(named) && !/MISSING/i.test(named)) {
        return named === s ? s.replace(/_/g, " ").trim() : named;
      }
    }
    return s.replace(/_/g, " ").trim();
  }

  function article(noun) {
    const s = String(noun || "").trim();
    if (!s) return "a";
    if (/^(rsi|anvil|aegis|origin|argo|esperia|[aeiou])/i.test(s)) return "an";
    return "a";
  }

  function aShip(ship) {
    return ship ? `${article(ship)} ${ship}` : "a ship";
  }

  function who(ev, ctx) {
    const handle = String((ev && (ev.handle || ev.displayName || ev.display_name || ev.nameTag || hintsOf(ev).handle)) || "").trim();
    const local = ctx && ctx.localHandle;
    if (ev && (ev.type === "local" || ev.you === true)) return "You";
    if (local && handle && sameHandle(handle, local)) return "You";
    return handle && !isRawId(handle) ? handle : "";
  }

  function nameOrYou(handle, ctx) {
    const h = String(handle || "").trim();
    if (!h || isRawId(h)) return "";
    if (ctx && ctx.localHandle && sameHandle(h, ctx.localHandle)) return "You";
    return h;
  }

  const RAW_LOG_RE = /\[(?:Team(?:[_\s][^\]]{0,64})?|CL|Notice|Error|Warning|Item\s{0,3}Navigation|Quantum(?:\s{0,3}Travel)?)\]|\[\d{3,20}\]|\||::|>|\b\d{9,}\b|\bNOT\s{1,8}AUTH\b|\bCSCItem\b/i;
  const PARSE_MISS_FLUSH_MS = 60 * 1000;
  const MAX_NARRATIVE_SCAN = 8 * 1024;

  const parseMiss = { count: 0, pending: 0, lastFlush: 0, byType: Object.create(null) };

  function looksLikeRawLog(value) {
    const raw = String(value || "");
    if (!raw) return false;
    const s = raw.length > MAX_NARRATIVE_SCAN ? raw.slice(0, MAX_NARRATIVE_SCAN) : raw;
    return RAW_LOG_RE.test(s);
  }

  function parseMissCount() {
    return parseMiss.count;
  }

  function resetParseMissCount() {
    parseMiss.count = 0;
    parseMiss.pending = 0;
    parseMiss.lastFlush = 0;
    parseMiss.byType = Object.create(null);
    return parseMiss.count;
  }

  function flushParseMiss(force) {
    if (!parseMiss.pending) return "";
    const now = Date.now();
    if (!force && parseMiss.lastFlush && now - parseMiss.lastFlush < PARSE_MISS_FLUSH_MS) return "";
    const types = Object.keys(parseMiss.byType).sort().map((k) => `${k}:${parseMiss.byType[k]}`).join(", ");
    const line = `narrative parse-miss: ${parseMiss.count} (${types || "event"})`;
    parseMiss.pending = 0;
    parseMiss.byType = Object.create(null);
    parseMiss.lastFlush = now;
    try {
      console.warn(line);
    } catch {
      /* debug log hook is optional in node tests */
    }
    return line;
  }

  function genericNarrative(ev) {
    const via = String((ev && ev.via) || "").toLowerCase();
    const t = String((ev && ev.type) || "").toLowerCase();
    if (via === "qt-arrived" || via === "qt-arrive") return "A ship finished a quantum jump";
    if (/qt|quantum/.test(via) || (t === "location" && /qt|quantum/.test(via))) return "Quantum travel updated";
    if (t === "location") return "A travel event was recorded";
    if (t === "hud") return "A HUD notice was recorded";
    if (t === "player") return "A player event was recorded";
    if (t === "ship" || t === "ship-nearby" || t === "pilot" || t === "stow" || t === "dock" || t === "asop") {
      return "A ship event was recorded";
    }
    if (t === "kill" || t === "death" || t === "collision" || t === "vehicle-destruction") return "A combat event was recorded";
    if (t === "party" || t === "party-state" || t === "party-ship") return "A party event was recorded";
    if (t === "mission" || t === "mission-member") return "A mission event was recorded";
    return "An in-game event was recorded";
  }

  function noteParseMiss(ev) {
    parseMiss.count += 1;
    parseMiss.pending += 1;
    const kind = String((ev && ev.type) || "event").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || "event";
    parseMiss.byType[kind] = (parseMiss.byType[kind] || 0) + 1;
    flushParseMiss(false);
  }

  function sanitizeNarrative(text, ev) {
    const cleaned = String(text || "").replace(/\s+/g, " ").trim();
    if (!cleaned) return "";
    if (!looksLikeRawLog(cleaned)) return cleaned;
    noteParseMiss(ev);
    const fallback = genericNarrative(ev);
    if (!fallback || looksLikeRawLog(fallback)) return "";
    return fallback;
  }

  function cleanPlace(raw) {
    const s = PLACE(raw || "");
    if (!s || isRawId(s)) return "";
    if (/^final\s*destination$/i.test(s)) return "";
    if (looksLikeRawLog(s)) return "";
    if (LocationNames && typeof LocationNames.isUsablePlace === "function" && !LocationNames.isUsablePlace(s)) {
      return "";
    }
    if (s.length > 64) return "";
    return s.replace(/\bOM\s*(\d+)\b/i, "OM-$1");
  }

  function uniqueJoin(parts) {
    const seen = new Set();
    const out = [];
    for (const part of parts) {
      const s = String(part || "").trim();
      if (!s) continue;
      const key = s.toLowerCase();
      if (seen.has(key)) continue;
      if ([...seen].some((k) => k.includes(key) || key.includes(k))) {
        if (s.length > (out.find((x) => x.toLowerCase().includes(key) || key.includes(x.toLowerCase())) || "").length) {
          const idx = out.findIndex((x) => x.toLowerCase().includes(key) || key.includes(x.toLowerCase()));
          if (idx >= 0) out[idx] = s;
        }
        continue;
      }
      seen.add(key);
      out.push(s);
    }
    return out.join(", ");
  }

  function shipRecord(ev, ctx) {
    if (!ev || !ctx || !ctx.ships) return null;
    const id = String(ev.entityId || ev.shipId || ev.vehicleId || "").trim();
    if (id && ctx.ships[id]) return ctx.ships[id];
    const cls = String(ev.shipClass || ev.className || ev.vehicle || hintsOf(ev).className || "").trim();
    if (!cls) return null;
    const key = cls.toLowerCase();
    const matches = Object.keys(ctx.ships).map((k) => ctx.ships[k]).filter((row) => (
      String((row && row.className) || "").toLowerCase() === key
      || String((row && row.classLabel) || "").toLowerCase() === key
    ));
    return matches.length === 1 ? matches[0] : null;
  }

  function playerRecord(handle, ctx) {
    if (!handle || !ctx || !ctx.players) return null;
    return ctx.players[String(handle).toLowerCase()] || null;
  }

  function shipOf(ev, ctx) {
    const hint = hintsOf(ev);
    const raw = (ev && (ev.shipClass || ev.className || ev.vehicle))
      || hint.className
      || "";
    let name = shipName(raw);
    if (name) return name;
    const rec = shipRecord(ev, ctx);
    name = shipName((rec && (rec.classLabel || rec.className)) || "");
    if (name) return name;
    const whoHandle = ev && (ev.handle || ev.displayName);
    const player = playerRecord(whoHandle, ctx);
    return shipName((player && player.shipClass) || "");
  }

  function ownerOf(ev, ctx) {
    const hint = hintsOf(ev);
    const direct = nameOrYou((ev && (ev.handle || ev.displayName || ev.display_name || ev.driver)) || hint.handle, ctx);
    if (direct) return direct;
    const rec = shipRecord(ev, ctx);
    if (!rec) return "";
    const names = [];
    for (const n of (rec.occupants || []).concat(rec.associated || [])) {
      const h = nameOrYou(n, ctx);
      if (h && !names.some((x) => sameHandle(x, h))) names.push(h);
    }
    return names[0] || "";
  }

  function place(ev, ctx) {
    const hint = hintsOf(ev);
    const t = String((ev && ev.type) || "");
    const presence = t === "ship" || t === "ship-nearby" || t === "stow" || t === "player"
      || t === "asop" || t === "dock" || t === "pilot" || t === "associate" || t === "unmap";
    const rec = presence ? shipRecord(ev, ctx) : null;
    const player = presence ? playerRecord(ev && ev.handle, ctx) : null;
    const pad = cleanPlace(ev && ev.landingArea);
    const primary = cleanPlace(
      (ev && (ev.location || ev.destination || ev.zone || ev.map))
      || hint.location
      || (rec && rec.location)
      || (player && player.location)
      || "",
    );
    const last = presence ? cleanPlace(ctx && ctx.lastPlace) : "";
    return uniqueJoin([primary || last, pad && pad !== (primary || last) ? pad : ""]);
  }

  function atWhere(at) {
    return at ? ` at ${at}` : "";
  }

  function inShip(ship) {
    return ship ? ` in ${aShip(ship)}` : "";
  }

  function ownedClause(owner) {
    if (!owner) return "";
    return owner === "You" ? " (owned by you)" : ` (owned by ${owner})`;
  }

  function isShared(ev) {
    return Boolean(ev && (ev.source === "intel-stream" || ev.senderHandle || ev.shared === true));
  }

  function firstOrg(value) {
    if (Array.isArray(value)) return String(value[0] || "").trim();
    return String(value || "").trim();
  }

  function sourceHandleOf(ev, ctx) {
    if (isShared(ev)) return String((ev && (ev.senderHandle || ev.sharedBy)) || "").trim();
    return String((ctx && ctx.localHandle) || "").trim();
  }

  function sourceSecondaryOf(ev, ctx, handle) {
    if (!isShared(ev)) return "";
    const direct = firstOrg(
      (ev && (ev.senderOrg || ev.sender_org || ev.shareGroup || ev.groupName || ev.senderMainOrg)) || "",
    );
    if (direct) return direct;
    // 0.1.138 (ticket 1172): the ctx.sharerOrgs fallback is retired. A shared
    // event only names an org when the event itself carries one (the grant's org),
    // never from the sender's public org list.
    return "";
  }

  function sourceOf(ev, ctx) {
    const shared = isShared(ev);
    const handle = sourceHandleOf(ev, ctx);
    const org = sourceSecondaryOf(ev, ctx, handle);
    let kind = "gamelog";
    if (shared) kind = "shared";
    else if (ev && ev.source === "reader") kind = "reader";
    else if (ev && (ev.source === "sentry" || ev.source === "api")) kind = "sentry";
    return {
      source: kind,
      sourceLabel: handle,
      sourceSecondary: org,
    };
  }

  function geidTail(raw) {
    const s = String(raw || "").trim();
    if (s.length < 4) return "";
    return s.slice(-4);
  }

  function shipIdOf(ev, ctx) {
    const direct = String((ev && (ev.entityId || ev.shipId || ev.vehicleId)) || "").trim();
    if (direct) return direct;
    if (!ctx || !ctx.ships) return "";
    const rec = shipRecord(ev, ctx);
    if (!rec) return "";
    for (const [id, row] of Object.entries(ctx.ships)) {
      if (row === rec) return String(id);
    }
    return "";
  }

  function shipObservedLabel(name, geid) {
    const ship = String(name || "").trim();
    if (!ship) return "";
    const tail = geidTail(geid);
    return tail ? `${ship}-${tail}` : ship;
  }

  function observedHandles(ev, ctx) {
    const out = [];
    const add = (raw) => {
      const h = String(raw || "").trim();
      if (!h || isRawId(h) || /^you$/i.test(h)) return;
      if (out.some((x) => sameHandle(x, h))) return;
      out.push(h);
    };
    add(ev && (ev.handle || ev.displayName || ev.display_name || ev.nameTag));
    add(hintsOf(ev).handle);
    add(ev && ev.killer);
    add(ev && ev.victim);
    add(ev && ev.targetHandle);
    add(ev && ev.driver);
    if (who(ev, ctx) === "You" && ctx && ctx.localHandle) add(ctx.localHandle);
    return out;
  }

  function observedValues(list) {
    const out = [];
    const seen = new Set();
    for (const item of Array.isArray(list) ? list : []) {
      const label = typeof item === "string"
        ? item.trim()
        : String((item && (item.label || item.key)) || "").trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(label);
    }
    return out;
  }

  function eventIsAboutShip(ev) {
    const t = String((ev && ev.type) || "");
    if (t === "ship" || t === "ship-nearby" || t === "stow" || t === "dock" || t === "asop"
      || t === "pilot" || t === "associate" || t === "unmap" || t === "party-ship"
      || t === "collision" || t === "vehicle-destruction") return true;
    if (ev && (ev.entityId || ev.shipId || ev.vehicleId || ev.shipClass || ev.className || ev.vehicle)) return true;
    if (hintsOf(ev).className) return true;
    return false;
  }

  function observedShipName(ev, ctx) {
    if (!eventIsAboutShip(ev)) return "";
    const hint = hintsOf(ev);
    const raw = (ev && (ev.shipClass || ev.className || ev.vehicle)) || hint.className || "";
    let name = shipName(raw);
    if (name) return name;
    const rec = shipRecord(ev, ctx);
    name = shipName((rec && (rec.classLabel || rec.className)) || "");
    if (name) return name;
    const t = String((ev && ev.type) || "");
    if (t === "ship" || t === "ship-nearby" || t === "stow" || t === "dock" || t === "asop"
      || t === "pilot" || t === "associate" || t === "unmap" || t === "party-ship") {
      const player = playerRecord(ev && (ev.handle || ev.displayName), ctx);
      return shipName((player && player.shipClass) || "");
    }
    return "";
  }

  function observedOf(ev, ctx) {
    const items = [];
    const seen = new Set();
    const push = (kind, label) => {
      const lab = String(label || "").trim();
      if (!lab) return;
      const id = `${kind}:${lab.toLowerCase()}`;
      if (seen.has(id)) return;
      seen.add(id);
      items.push({ kind, key: lab, label: lab });
    };
    for (const handle of observedHandles(ev, ctx)) push("player", handle);
    const ship = observedShipName(ev, ctx);
    if (ship) push("ship", shipObservedLabel(ship, shipIdOf(ev, ctx)));
    return items;
  }

  function rowMatchesFilters(row, filters) {
    const f = filters && typeof filters === "object" ? filters : {};
    const sourceSel = Array.isArray(f.source) ? f.source.map((v) => String(v || "").trim()).filter(Boolean) : [];
    const typeSel = Array.isArray(f.type) ? f.type.map((v) => String(v || "").trim()).filter(Boolean) : [];
    const obsSel = Array.isArray(f.observed) ? f.observed.map((v) => String(v || "").trim()).filter(Boolean) : [];
    if (sourceSel.length) {
      const src = String((row && row.sourceLabel) || "").trim();
      if (!sourceSel.includes(src)) return false;
    }
    if (typeSel.length) {
      const t = String((row && row.typeLabel) || "").trim();
      if (!typeSel.includes(t)) return false;
    }
    if (obsSel.length) {
      const keys = observedValues(row && row.observed);
      if (!obsSel.some((v) => keys.includes(v))) return false;
    }
    return true;
  }

  function filterOptionsFromRows(rows) {
    const source = [];
    const type = [];
    const observed = [];
    const seenS = new Set();
    const seenT = new Set();
    const seenO = new Set();
    for (const row of Array.isArray(rows) ? rows : []) {
      const s = String((row && row.sourceLabel) || "").trim();
      if (s && !seenS.has(s)) { seenS.add(s); source.push(s); }
      const t = String((row && row.typeLabel) || "").trim();
      if (t && !seenT.has(t)) { seenT.add(t); type.push(t); }
      for (const label of observedValues(row && row.observed)) {
        if (seenO.has(label)) continue;
        seenO.add(label);
        observed.push(label);
      }
    }
    const cmp = (a, b) => a.localeCompare(b);
    return {
      source: source.sort(cmp),
      type: type.sort(cmp),
      observed: observed.sort(cmp),
    };
  }

  function mergeFilterOptions(fromFeed, selected) {
    const out = [];
    const seen = new Set();
    for (const raw of (Array.isArray(fromFeed) ? fromFeed : []).concat(Array.isArray(selected) ? selected : [])) {
      const s = String(raw || "").trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
    return out;
  }

  function pruneSelectedToPresent(selected, present) {
    const allow = new Set((Array.isArray(present) ? present : []).map((v) => String(v || "").trim()).filter(Boolean));
    return (Array.isArray(selected) ? selected : [])
      .map((v) => String(v || "").trim())
      .filter((v) => v && allow.has(v));
  }

  function filterOptionsByQuery(options, query) {
    const q = String(query || "").trim().toLowerCase();
    const list = Array.isArray(options) ? options.map((v) => String(v || "").trim()).filter(Boolean) : [];
    if (!q) return list.slice();
    return list.filter((v) => v.toLowerCase().includes(q));
  }

  function toggleFilterValue(selected, value) {
    const cur = Array.isArray(selected) ? selected.map((v) => String(v || "").trim()).filter(Boolean) : [];
    const v = String(value || "").trim();
    if (!v) return cur.slice();
    const idx = cur.indexOf(v);
    if (idx >= 0) return cur.filter((_, i) => i !== idx);
    return cur.concat(v);
  }

  function clearColumnFilters() {
    return { source: [], type: [], observed: [] };
  }

  function eventsCountLabel(n) {
    const count = Math.max(0, Number(n) || 0);
    return count === 1 ? "1 event" : `${count} events`;
  }

  function filterButtonLabel(name, selected) {
    const label = String(name || "").trim() || "Filter";
    const n = Array.isArray(selected) ? selected.map((v) => String(v || "").trim()).filter(Boolean).length : 0;
    return n ? `${label} (${n})` : label;
  }

  function filterMenuModel(options, selected, query) {
    const pick = new Set((Array.isArray(selected) ? selected : []).map((v) => String(v || "").trim()).filter(Boolean));
    return filterOptionsByQuery(mergeFilterOptions(options, selected), query).map((label) => ({
      label,
      checked: pick.has(label),
    }));
  }

  function formatExactTime(ts) {
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return "";
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }

  function formatRelativeTime(ts, now) {
    const at = Number(ts);
    const n = Number(now);
    const base = Number.isFinite(n) ? n : Date.now();
    if (!Number.isFinite(at)) return "";
    const delta = Math.max(0, base - at);
    if (delta < 15 * 1000) return "just now";
    if (delta < 60 * 1000) {
      const s = Math.max(1, Math.floor(delta / 1000));
      return s === 1 ? "1 second ago" : `${s} seconds ago`;
    }
    if (delta < 60 * 60 * 1000) {
      const m = Math.max(1, Math.floor(delta / 60000));
      return m === 1 ? "1 minute ago" : `${m} minutes ago`;
    }
    if (delta < 24 * 60 * 60 * 1000) {
      const h = Math.max(1, Math.floor(delta / 3600000));
      return h === 1 ? "1 hour ago" : `${h} hours ago`;
    }
    const days = Math.max(1, Math.floor(delta / 86400000));
    return days === 1 ? "1 day ago" : `${days} days ago`;
  }

  function nearTop(scrollTop, threshold) {
    return (Number(scrollTop) || 0) <= (Number(threshold) > 0 ? Number(threshold) : 48);
  }

  function restoreScrollAfterPrepend(prevTop, prevHeight, nextHeight, atTop) {
    if (atTop) return 0;
    const delta = Math.max(0, (Number(nextHeight) || 0) - (Number(prevHeight) || 0));
    return (Number(prevTop) || 0) + delta;
  }

  function eventTypeLabel(ev) {
    const t = String((ev && ev.type) || "");
    const action = String((ev && ev.action) || "").toLowerCase();
    const via = String((ev && ev.via) || "").toLowerCase();
    const kind = String((ev && ev.kind) || "").toLowerCase();
    const party = t === "party" || t === "party-state" || t === "party-ship" || (t === "hud" && kind === "party");
    if (party) {
      if (t === "party-ship") return "Party ship";
      if (["in", "join", "member-joined", "self-joined", "self-marker-in", "accept-invite"].includes(action)) return "Party join";
      if (["out", "leave", "self-left", "self-marker-out", "leave-group"].includes(action)) return "Party leave";
      if (["leader", "leader-changed", "transfer-lead"].includes(action)) return "Party leader";
      if (action === "invite" || action === "invite-expired") return "Party invite";
      if (action === "create") return "Party create";
      if (action === "disbanded") return "Party disband";
      return "Party";
    }
    if (/arriv/.test(via) && /qt|quantum/.test(via)) return "Quantum arrival";
    if (/qt|quantum/.test(via) || (t === "location" && /qt|quantum/.test(via))) return "Quantum travel";
    if (t === "location" && !/hangar/.test(via) && !/hangar/.test(kind)) return "Travel";
    const hangar = t === "asop" || kind === "hangar" || /hangar/.test(via);
    if (hangar) {
      if (action === "queued") return "Hangar queue";
      if (/exit|leav/.test(via) || /exit|leav/.test(action)) return "Hangar exit";
      return "Hangar";
    }
    if (t === "local") return "Login";
    if (t === "disconnect") return "Disconnect";
    if (t === "shard") return "Server";
    if (t === "session") return "Session";
    if (t === "kill") return "Kill";
    if (t === "death") return "Death";
    if (t === "collision") return "Collision";
    if (t === "vehicle-destruction") return "Ship destroyed";
    if (t === "pilot") return action === "leave" || via === "pilot-leave" ? "Pilot leave" : "Pilot";
    if (t === "stow") return "Ship stow";
    if (t === "dock") return "Dock";
    if (t === "ship" || t === "ship-nearby") return "Ship";
    if (t === "mission" || t === "mission-member") return "Mission";
    if (t === "reader") return "Name reader";
    if (t === "associate") return "Association";
    if (t === "unmap") return "Unmap";
    if (t === "player") return "Player";
    if (t === "hud") return "Notice";
    return typeLabel(t);
  }

  // Game.log tail-keep (every ~30s while the file is idle, and after each
  // live parse batch) refreshes the local contact row. It is not a login.
  function isKeepAlive(ev) {
    if (!ev || typeof ev !== "object") return false;
    const via = String(ev.via || "").toLowerCase();
    const rule = String(ev.ruleId || ev.rule_id || "").toLowerCase();
    return via === "tail-keep" || rule === "local-keep";
  }

  function eventIdOf(ev) {
    if (!ev || typeof ev !== "object") return "";
    const raw = ev.eventId || ev.event_id || ev.serverId || ev.server_id || ev.id;
    const id = String(raw || "").trim();
    if (!id || /^n\d+$/i.test(id)) return "";
    return id.slice(0, 80);
  }

  function logTsOf(ev) {
    if (!ev || typeof ev !== "object") return 0;
    const raw = ev.logTs != null && ev.logTs !== "" ? ev.logTs : ev.ts;
    const t = Number(raw);
    return Number.isFinite(t) && t > 0 ? t : 0;
  }

  function isCommsConnect(ev) {
    if (!ev || typeof ev !== "object") return false;
    const t = String(ev.type || "");
    const via = String(ev.via || "").toLowerCase();
    return t === "player" && (via === "comms" || via === "connected" || via === "comms-connect");
  }

  function skip(ev) {
    if (!ev || typeof ev !== "object") return true;
    if (isKeepAlive(ev)) return true;
    if (isCommsConnect(ev)) return true;
    const t = String(ev.type || "");
    if (NOISE.has(t)) return true;
    if (t === "actor" && !ev.handle) return true;
    return false;
  }

  function isEmptyNarrative(text) {
    const s = String(text || "").trim();
    if (!s) return true;
    if (/^You are nearby$/i.test(s) || /^You were seen$/i.test(s)) return true;
    if (/^You — [A-Za-z][A-Za-z ]*$/i.test(s) && !/ at /i.test(s)) return true;
    if (/^Mission updated$/i.test(s)) return true;
    if (/^Your location updated$/i.test(s) || / location updated$/i.test(s)) return true;
    if (/^Party updated$/i.test(s) || / — party update$/i.test(s)) return true;
    if (/^Activity event$/i.test(s) || /^Combat event$/i.test(s) || /^Session update$/i.test(s)) return true;
    if (/^A ship was seen$/i.test(s) || /^Notice from your HUD$/i.test(s) || /^Hangar notice$/i.test(s)) return true;
    if (/^Session connected$/i.test(s) || / session connected$/i.test(s)) return true;
    return false;
  }

  function noteLookup(ctx, ev) {
    if (!ctx || !ev || typeof ev !== "object") return;
    if (!ctx.ships) ctx.ships = {};
    if (!ctx.players) ctx.players = {};
    const id = String(ev.entityId || ev.shipId || ev.vehicleId || "").trim();
    const cls = String(ev.shipClass || ev.className || ev.vehicle || hintsOf(ev).className || "").trim();
    const handle = String(ev.handle || ev.displayName || hintsOf(ev).handle || "").trim();
    const loc = String(ev.location || ev.zone || ev.landingArea || hintsOf(ev).location || "").trim();
    if (id) {
      const prev = ctx.ships[id] || {};
      const occupants = Array.isArray(prev.occupants) ? prev.occupants.slice() : [];
      if (handle && !occupants.some((n) => sameHandle(n, handle))) occupants.push(handle);
      ctx.ships[id] = {
        className: cls || prev.className || "",
        classLabel: prev.classLabel || "",
        occupants,
        associated: Array.isArray(prev.associated) ? prev.associated : [],
        location: loc || prev.location || "",
      };
    }
    if (handle) {
      const key = handle.toLowerCase();
      const prev = ctx.players[key] || {};
      ctx.players[key] = {
        handle,
        shipClass: cls || prev.shipClass || "",
        shipId: id || prev.shipId || "",
        location: loc || prev.location || "",
      };
    }
    if (loc && (ev.type === "location" || ev.type === "player" || ev.type === "asop" || ev.type === "hud")
        && !(String(ev.via || "") === "qt-arrived" && ev.authority === false)) {
      ctx.lastPlace = loc;
    }
  }

  function partyText(ev, ctx) {
    const name = who(ev, ctx);
    const action = String(ev.action || "").toLowerCase();
    const at = place(ev, ctx);
    const ship = shipOf(ev, ctx);
    if (ev.type === "party-ship") {
      const on = !/^(off|out|clear)$/.test(action);
      const whoShip = name && name !== "You"
        ? (ship ? `${name}'s ${ship}` : `${name}'s ship`)
        : (ship ? aShip(ship) : "A ship");
      return on
        ? `${whoShip} marked as a party ship${atWhere(at)}`
        : `${whoShip} unmarked as a party ship${atWhere(at)}`;
    }
    if (ev.type === "party-state") {
      if (action === "self-left" || action === "self-marker-out" || action === "leave-group") return "You left the party";
      if (action === "self-joined" || action === "self-marker-in" || action === "accept-invite") return "You joined a party";
      if (action === "disbanded") return "The party disbanded";
      if (action === "transfer-lead") return name && name !== "You" ? `${name} is now party leader` : "Party leader changed";
      return "Party updated";
    }
    if (action === "in" || action === "join" || action === "member-joined") {
      return name && name !== "You" ? `${name} joined your party${atWhere(at)}` : "Someone joined your party";
    }
    if (action === "out" || action === "leave") {
      return name && name !== "You" ? `${name} left your party` : "A party member left";
    }
    if (action === "leader" || action === "leader-changed") {
      return name && name !== "You" ? `${name} is now party leader` : "Party leader changed";
    }
    if (action === "invite" || action === "invite-expired") {
      return action === "invite-expired" ? "A party invite expired" : "Party invite received";
    }
    if (action === "create") return "You created a party";
    return name && name !== "You" ? `${name} — party update` : "Party updated";
  }

  function hudText(ev, ctx) {
    const kind = String(ev.kind || "").toLowerCase();
    const action = String(ev.action || "").toLowerCase();
    const at = place(ev, ctx);
    if (kind === "party") return partyText({ ...ev, type: "party" }, ctx);
    if (kind === "hangar") {
      if (action === "queued") return at ? `You joined the hangar queue at ${at}` : "You joined the hangar queue";
      return at ? `Hangar notice at ${at}` : "Hangar notice";
    }
    if (kind === "armistice") {
      return action === "leave"
        ? (at ? `You left an armistice zone at ${at}` : "You left an armistice zone")
        : (at ? `You entered an armistice zone at ${at}` : "You entered an armistice zone");
    }
    if (kind === "monitored") {
      return action === "leave"
        ? (at ? `You left monitored space at ${at}` : "You left monitored space")
        : (at ? `You entered monitored space at ${at}` : "You entered monitored space");
    }
    if (kind === "jurisdiction") {
      return action === "leave"
        ? (at ? `You left ${at}` : "You left a jurisdiction")
        : (at ? `You entered ${at}` : "You entered a jurisdiction");
    }
    if (kind === "restricted") {
      return action === "leave"
        ? (at ? `You left a restricted area at ${at}` : "You left a restricted area")
        : (at ? `You entered a restricted area at ${at}` : "You entered a restricted area");
    }
    if (kind === "crime") {
      const note = String(ev.text || "").replace(/^Crime Committed:\s*/i, "").trim();
      const crime = note && !isRawId(note) ? note : "";
      return crime
        ? (at ? `Crime notice: ${crime} at ${at}` : `Crime notice: ${crime}`)
        : (at ? `Crime notice at ${at}` : "Crime notice");
    }
    const raw = String(ev.text || "").trim();
    if (raw && raw.length < 80 && !/[<>{}[\]]/.test(raw)) {
      const cleaned = raw.replace(/\.$/, "");
      return at && !/ at /i.test(cleaned) ? `${cleaned} at ${at}` : cleaned;
    }
    return "Notice from your HUD";
  }

  function qtDestOf(ev) {
    // Dest must already be on the event (line text or that ship's GEID). Never
    // reuse the local player's last route / lastPlace / quantumTo.
    return cleanPlace((ev && (ev.destination || ev.location)) || "");
  }

  function qtArrivalOwn(ev, ctx) {
    if (!ev || isShared(ev)) return false;
    if (ev.you === true || ev.authority === true) return true;
    if (ev.authority === false) return false;
    return who(ev, ctx) === "You";
  }

  function sharedWho(ev) {
    const handle = String((ev && (ev.handle || ev.displayName || ev.display_name || ev.nameTag)) || "").trim();
    if (handle && !isRawId(handle) && !/^you$/i.test(handle)) return handle;
    const sender = String((ev && (ev.senderHandle || ev.sharedBy)) || "").trim();
    if (sender && !isRawId(sender) && !/^you$/i.test(sender)) return sender;
    return "Someone";
  }

  function travelText(ev, ctx) {
    const name = who(ev, ctx);
    const via = String(ev.via || "").toLowerCase();
    const at = place(ev, ctx);
    const dest = via === "qt-arrived" || via === "qt-arrive"
      ? qtDestOf(ev)
      : cleanPlace(ev.destination || ev.location || "");
    const ship = shipOf(ev, ctx);
    const aboard = inShip(ship);
    if (via === "qt-route" || via === "qt-route-plan" || /quantum|qt/.test(via) && /route|plan|start|calibr/.test(via)) {
      const whoName = name || "Someone";
      if (whoName === "You") return dest ? `You quantum traveled to ${dest}${aboard}` : `You started quantum travel${aboard}`;
      return dest ? `${whoName} quantum traveled to ${dest}${aboard}` : `${whoName} started quantum travel${aboard}`;
    }
    if (via === "qt-arrived" || via === "qt-arrive") {
      const tail = geidTail(shipIdOf(ev, ctx));
      const shipBit = ship ? (tail ? `${ship} (…${tail})` : ship) : "";
      const shared = isShared(ev);
      const actor = shared ? sharedWho(ev) : name;
      if (!shared && qtArrivalOwn(ev, ctx)) {
        const yourShip = ship ? ` in your ${ship}` : "";
        return dest ? `You arrived at ${dest}${yourShip}` : `You arrived from quantum travel${yourShip}`;
      }
      if (actor && actor !== "You" && actor !== "Someone" && ship) {
        const base = `${actor}'s ${ship} finished a quantum jump`;
        return dest ? `${base} and arrived at ${dest}` : base;
      }
      if (shipBit) {
        const base = `${shipBit} finished a quantum jump`;
        return dest ? `${base} and arrived at ${dest}` : base;
      }
      if (actor && actor !== "You" && dest) return `${actor} arrived at ${dest}`;
      if (actor && actor !== "You") return `${actor} arrived from quantum travel`;
      if (!shared && dest && ev.authority !== false && !ship) return `You arrived at ${dest}`;
      if (shared && dest) return `Someone arrived at ${dest}`;
      return dest ? `A ship arrived at ${dest}` : "A ship finished a quantum jump";
    }
    if (via === "qt-calibration" || via === "qt") {
      const whoName = name || "Someone";
      if (whoName === "You") return dest ? `You quantum traveled to ${dest}${aboard}` : `You started quantum travel${aboard}`;
      return dest ? `${whoName} started quantum travel to ${dest}${aboard}` : `${whoName} started quantum travel${aboard}`;
    }
    if (/hangar/i.test(via) || /hangar/i.test(at)) {
      const whoName = name || "Someone";
      if (/exit|leav/i.test(via) || /exit|leav/i.test(String(ev.action || ""))) {
        return whoName === "You"
          ? (at ? `You left a hangar at ${at}` : "You left a hangar")
          : (at ? `${whoName} seen exiting hangar at ${at}` : `${whoName} seen exiting hangar`);
      }
      return whoName === "You" ? (at ? `You are at ${at}` : "You are at a hangar") : `${whoName} seen at ${at || "a hangar"}`;
    }
    if (via === "carriage") {
      const whoName = name || "Someone";
      return whoName === "You" ? (at ? `You boarded ${at}` : "You boarded a carriage") : `${whoName} boarded ${at || "a carriage"}`;
    }
    if (via === "comms-atc" || /atc/.test(via)) {
      const whoName = name || "Someone";
      return whoName === "You" ? (at ? `You checked in with ${at}` : "You talked to traffic control") : `${whoName} at ${at || "traffic control"}`;
    }
    if (at) {
      const whoName = name || "Someone";
      return whoName === "You" ? `You are at ${at}` : `${whoName} nearby at ${at}`;
    }
    return name === "You" ? "Your location updated" : `${name || "Someone"} location updated`;
  }

  function playerText(ev, ctx) {
    const name = who(ev, ctx) || "Someone";
    const via = String(ev.via || "").toLowerCase();
    const ship = shipOf(ev, ctx);
    const at = place(ev, ctx);
    if (via === "intel-stream-local" || via === "intel-stream-hud") {
      return at ? `${name} nearby at ${at}` : (ship ? `${name}'s ${ship} nearby` : `${name} nearby`);
    }
    if (/qt/.test(via)) return travelText(ev, ctx);
    if (/hangar/.test(via)) return travelText(ev, ctx);
    if (via === "comms" || /connected/.test(via)) {
      return name === "You" ? "You connected" : `${name} connected`;
    }
    if (via === "channel-join" || via === "inventory") {
      return name === "You" ? "You are nearby" : `${name} nearby`;
    }
    if (ship && name && at) return name === "You" ? `You are in ${aShip(ship)} at ${at}` : `${name}'s ${ship} nearby at ${at}`;
    if (ship && name) return name === "You" ? `You are in ${aShip(ship)}` : `${name}'s ${ship} nearby`;
    if (ship && at) return `${ship} nearby at ${at}`;
    if (at) return name === "You" ? `You are at ${at}` : `${name} nearby at ${at}`;
    return name === "You" ? "You were seen" : `${name} nearby`;
  }

  function nearbyShipText(ev, ctx) {
    const ship = shipOf(ev, ctx);
    const owner = ownerOf(ev, ctx);
    const at = place(ev, ctx);
    const name = who(ev, ctx);
    if (name && name !== "You" && ship && at) return `${name}'s ${ship} nearby at ${at}`;
    if (name && name !== "You" && ship) return `${name}'s ${ship} nearby`;
    if (ship && owner && at) return `${ship}${ownedClause(owner)} nearby at ${at}`;
    if (ship && owner) return `${ship}${ownedClause(owner)} nearby`;
    if (ship && at) return `${ship} nearby at ${at}`;
    if (ship) return `${ship} nearby`;
    if (owner && at) return `A ship${ownedClause(owner)} nearby at ${at}`;
    if (owner) return `A ship${ownedClause(owner)} nearby`;
    if (name && at) return `${name} — ship nearby at ${at}`;
    if (name) return `${name} — ship nearby`;
    return at ? `A ship nearby at ${at}` : "A ship was seen";
  }

  function shipText(ev, ctx) {
    const name = who(ev, ctx);
    const ship = shipOf(ev, ctx);
    const at = place(ev, ctx);
    const via = String(ev.via || "").toLowerCase();
    const action = String(ev.action || "").toLowerCase();
    if (ev.type === "pilot") {
      if (action === "leave" || via === "pilot-leave") {
        if (name === "You") return ship ? `You left the ${ship}${atWhere(at)}` : `You left the pilot seat${atWhere(at)}`;
        return name ? `${name} left ${ship || "a ship"}${atWhere(at)}` : `Someone left ${ship || "a ship"}${atWhere(at)}`;
      }
      if (name === "You") return ship ? `You entered ${aShip(ship)}${atWhere(at)}` : `You entered a ship${atWhere(at)}`;
      return name ? `${name} entered ${ship || "a ship"}${atWhere(at)}` : `Someone entered ${ship || "a ship"}${atWhere(at)}`;
    }
    if (ev.type === "stow") {
      if (name === "You") {
        if (ship && at) return `You stowed ${aShip(ship)} at ${at}`;
        if (ship) return `You stowed ${aShip(ship)}`;
        return at ? `You stowed your ship at ${at}` : "You stowed your ship";
      }
      if (name) {
        if (ship && at) return `${name} stowed ${aShip(ship)} at ${at}`;
        if (ship) return `${name} stowed ${aShip(ship)}`;
        return at ? `${name} stowed a ship at ${at}` : `${name} stowed a ship`;
      }
      if (ship && at) return `${aShip(ship).replace(/^a /i, "A ").replace(/^an /i, "An ")} was stowed at ${at}`;
      if (ship) return `${aShip(ship).replace(/^a /i, "A ").replace(/^an /i, "An ")} was stowed`;
      return at ? `A ship was stowed at ${at}` : "A ship was stowed";
    }
    if (ev.type === "dock") {
      const whoShip = name && name !== "You" ? (ship ? `${name}'s ${ship}` : `${name}'s ship`) : (ship || "A ship");
      return at ? `${whoShip} at a docking tube at ${at}` : `${whoShip} at a docking tube`;
    }
    if (ev.type === "asop") {
      const pad = cleanPlace(ev.landingArea || ev.location || "") || at;
      if (name && name !== "You") {
        return pad
          ? (ship ? `${name}'s ${ship} retrieved to ${pad}` : `${name}'s ship retrieved to ${pad}`)
          : (ship ? `${name}'s ${ship} was retrieved` : `${name}'s ship was retrieved`);
      }
      return pad
        ? (ship ? `${aShip(ship).replace(/^a /i, "A ").replace(/^an /i, "An ")} retrieved to ${pad}` : `Ship retrieved to ${pad}`)
        : (ship ? `${aShip(ship).replace(/^a /i, "A ").replace(/^an /i, "An ")} was retrieved` : "A ship was retrieved");
    }
    if (via === "vehicle-control" || action === "control") {
      if (name === "You") return ship ? `You took control of ${aShip(ship)}${atWhere(at)}` : `You took control of a ship${atWhere(at)}`;
      return name ? `${name} took control of ${ship || "a ship"}${atWhere(at)}` : `Someone took control of ${ship || "a ship"}${atWhere(at)}`;
    }
    return nearbyShipText(ev, ctx);
  }

  function combatText(ev, ctx) {
    const at = place(ev, ctx);
    if (ev.type === "kill") {
      const killer = nameOrYou(ev.killer || ev.handle, ctx) || "Someone";
      const victim = nameOrYou(ev.victim || ev.targetHandle, ctx) || "someone";
      const weapon = itemName(ev.weapon || ev.weaponClass);
      const damage = itemName(ev.damageType || ev.damage_type);
      const victimShip = shipName(ev.vehicle || ev.shipClass);
      const where = atWhere(at);
      const withWhat = weapon ? ` with ${weapon}` : "";
      const how = damage && (!weapon || damage.toLowerCase() !== weapon.toLowerCase()) ? ` (${damage})` : "";
      const aboard = victimShip ? ` in ${aShip(victimShip)}` : "";
      return `${killer} killed ${victim}${aboard}${withWhat}${how}${where}`;
    }
    if (ev.type === "death") {
      const name = who(ev, ctx) || "Someone";
      const ship = shipOf(ev, ctx);
      const how = itemName(ev.damageType || ev.cause);
      const howBit = how ? ` (${how})` : "";
      if (name === "You") return ship ? `You ejected from ${aShip(ship)}${howBit}${atWhere(at)}` : `You were downed${howBit}${atWhere(at)}`;
      return ship ? `${name} ejected from ${aShip(ship)}${howBit}${atWhere(at)}` : `${name} was downed${howBit}${atWhere(at)}`;
    }
    if (ev.type === "collision") {
      const ship = shipOf(ev, ctx);
      const other = shipName(ev.causer) || nameOrYou(ev.causer, ctx);
      const cause = itemName(ev.cause);
      const otherBit = other ? ` with ${other}` : "";
      const causeBit = cause ? ` (${cause})` : "";
      if (ship) return `${ship} collision${otherBit}${causeBit}${atWhere(at)}`;
      return at ? `Collision${otherBit}${causeBit} at ${at}` : `A collision was recorded${otherBit}${causeBit}`;
    }
    if (ev.type === "vehicle-destruction") {
      const ship = shipOf(ev, ctx);
      const driver = nameOrYou(ev.driver, ctx);
      const cause = itemName(ev.cause || ev.damageType);
      const whoShip = driver ? `${driver}'s ${ship || "ship"}` : (ship || "A ship");
      const causeBit = cause ? ` (${cause})` : "";
      return `${whoShip} was destroyed${causeBit}${atWhere(at)}`;
    }
    return at ? `Combat at ${at}` : "Combat event";
  }

  function missionText(ev, ctx) {
    const name = who(ev, ctx);
    const action = String(ev.action || "").toLowerCase();
    const title = String(ev.title || ev.contract || "").trim();
    const at = place(ev, ctx);
    const label = title && !isRawId(title) ? title : "";
    if (ev.type === "mission-member") {
      if (action === "leave") return name && name !== "You" ? `${name} left a shared mission` : "Someone left a shared mission";
      return name && name !== "You" ? `${name} joined a shared mission` : "Someone joined a shared mission";
    }
    if (action === "shared") return label ? `Mission shared: ${label}${atWhere(at)}` : "A mission was shared";
    if (action === "ended") return label ? `Mission ended: ${label}` : "A mission ended";
    return label ? `Mission update: ${label}${atWhere(at)}` : "Mission updated";
  }

  function linkActor(ev, ctx) {
    if (isShared(ev)) {
      const sender = String((ev && (ev.senderHandle || ev.sharedBy)) || "").trim();
      return nameOrYou(sender, ctx) || sender || "Someone";
    }
    return "You";
  }

  function linkText(ev, ctx) {
    const actor = linkActor(ev, ctx);
    const target = nameOrYou(ev && ev.handle, ctx);
    const ship = shipOf(ev, ctx);
    const at = place(ev, ctx);
    const unmap = String((ev && ev.type) || "") === "unmap";
    const all = Boolean(ev && (ev.all || String(ev.action || "").toLowerCase() === "all"));
    const whoTarget = target || "a player";
    const whatShip = ship ? aShip(ship) : "a ship";
    if (unmap && all && target && !(ev.entityId || ev.shipId)) {
      return `${actor} unlinked ${whoTarget} from all ships`;
    }
    if (unmap && all && !target) {
      return `${actor} unlinked all players from ${whatShip}`;
    }
    if (unmap) return `${actor} unlinked ${whoTarget} from ${whatShip}${atWhere(at)}`;
    return `${actor} linked ${whoTarget} to ${whatShip}${atWhere(at)}`;
  }

  function sessionText(ev, ctx) {
    const name = who(ev, ctx);
    if (ev.type === "local") {
      return name && name !== "You" ? `You logged in as ${name}` : (ev.handle ? `You logged in as ${ev.handle}` : "You logged in");
    }
    if (ev.type === "disconnect") {
      return name === "You" || !name ? "You disconnected" : `${name} disconnected`;
    }
    if (ev.type === "shard") {
      const shard = String(ev.shardId || (ctx && ctx.shardId) || "").trim();
      if (ev.clear || !shard) return "New game session";
      return `Joined server ${shard}`;
    }
    if (ev.type === "session") {
      return name && name !== "You" ? `${name} session connected` : "Session connected";
    }
    return "Session update";
  }

  function fallback(ev, ctx) {
    const name = who(ev, ctx);
    const kind = typeLabel(ev && ev.type).toLowerCase();
    const at = place(ev, ctx);
    if (name === "You") return at ? `You — ${kind} at ${at}` : `You — ${kind}`;
    if (name) return at ? `${name} — ${kind} at ${at}` : `${name} — ${kind} nearby`;
    return at ? `${typeLabel(ev && ev.type)} at ${at}` : `${typeLabel(ev && ev.type)} event`;
  }

  function mapEvent(ev, ctx) {
    if (skip(ev)) return null;
    const src = sourceOf(ev, ctx);
    let text = "";
    const t = String(ev.type || "");
    if (t === "party" || t === "party-state" || t === "party-ship") text = partyText(ev, ctx);
    else if (t === "hud") text = hudText(ev, ctx);
    else if (t === "location") text = travelText(ev, ctx);
    else if (t === "player") text = playerText(ev, ctx);
    else if (t === "ship" || t === "pilot" || t === "stow" || t === "dock" || t === "asop" || t === "ship-nearby") text = shipText(ev, ctx);
    else if (t === "kill" || t === "death" || t === "collision" || t === "vehicle-destruction") text = combatText(ev, ctx);
    else if (t === "mission" || t === "mission-member") text = missionText(ev, ctx);
    else if (t === "local" || t === "session" || t === "shard" || t === "disconnect") text = sessionText(ev, ctx);
    else if (t === "reader") {
      const name = who(ev, ctx);
      text = name && name !== "You" ? `${name} read from the screen` : "A name was read from the screen";
    }     else if (t === "associate" || t === "unmap") text = linkText(ev, ctx);
    else if (t === "loot") {
      const name = who(ev, ctx) || "Someone";
      const target = nameOrYou(ev.targetHandle, ctx);
      text = target ? `${name} — lootable access (${target})` : `${name} — lootable access`;
    } else text = fallback(ev, ctx);

    text = sanitizeNarrative(String(text || "").replace(/\s+/g, " ").trim(), ev);
    if (!text) text = sanitizeNarrative(fallback(ev, ctx), ev);
    if (!text || looksLikeRawLog(text) || isEmptyNarrative(text)) return null;
    const cat = categoryOf(ev);
    const logTs = logTsOf(ev);
    return {
      ts: logTs || Number(ev.ts || ev.logTs) || Date.now(),
      logTs,
      eventId: eventIdOf(ev),
      type: cat,
      typeLabel: eventTypeLabel(ev),
      text,
      category: cat,
      rawType: t,
      subject: String((ev && (ev.handle || ev.displayName || ev.display_name)) || "").trim(),
      place: place(ev, ctx),
      ship: shipOf(ev, ctx),
      shardId: String((ev && ev.shardId) || (ctx && ctx.shardId) || "").trim(),
      action: String((ev && ev.action) || "").toLowerCase(),
      via: String((ev && ev.via) || "").toLowerCase(),
      observed: observedOf(ev, ctx),
      ...src,
    };
  }

  function mapEvents(events, ctx) {
    const state = ctx && typeof ctx === "object"
      ? {
        ...ctx,
        ships: { ...(ctx.ships || {}) },
        players: { ...(ctx.players || {}) },
      }
      : {};
    const out = [];
    for (const ev of Array.isArray(events) ? events : []) {
      noteLookup(state, ev);
      const row = mapEvent(ev, state);
      if (row) out.push(row);
    }
    return out;
  }

  return {
    mapEvent,
    mapEvents,
    skip,
    isKeepAlive,
    isCommsConnect,
    isEmptyNarrative,
    eventIdOf,
    logTsOf,
    typeLabel,
    categoryOf,
    who,
    sourceOf,
    eventTypeLabel,
    formatExactTime,
    formatRelativeTime,
    nearTop,
    restoreScrollAfterPrepend,
    shipName,
    geidTail,
    shipObservedLabel,
    observedOf,
    observedValues,
    rowMatchesFilters,
    filterOptionsFromRows,
    mergeFilterOptions,
    pruneSelectedToPresent,
    filterOptionsByQuery,
    toggleFilterValue,
    clearColumnFilters,
    eventsCountLabel,
    filterButtonLabel,
    filterMenuModel,
    FILTER_TYPES,
    TYPE_LABELS,
    NOISE,
    looksLikeRawLog,
    sanitizeNarrative,
    genericNarrative,
    parseMissCount,
    resetParseMissCount,
    flushParseMiss,
    PARSE_MISS_FLUSH_MS,
  };
});
