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
 *
 * The per-event-type text builders live in ./narrative-text-builders.js
 * (, SPLIT-07 seam C8); this module keeps mapEvent/mapEvents, the
 * filter model, time formatting, the parse-miss guard and the public API,
 * and calls the builders. Move-only: the exported API and the mapped output
 * are unchanged.
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./location-names"), require("./sc-names"), require("./narrative-text-builders"));
  } else {
    root.NarrativeMap = factory(root.LocationNames, root.ScNames, root.NarrativeTextBuilders);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (LocationNames, ScNames, Builders) {
  const B = Builders && typeof Builders === "object" ? Builders : {};
  const {
    partyText,
    hudText,
    travelText,
    playerText,
    nearbyShipText,
    shipText,
    combatText,
    missionText,
    linkText,
    sessionText,
    fallback,
    typeLabel,
    TYPE_LABELS,
    who,
    nameOrYou,
    shipName,
    geidTail,
    shipObservedLabel,
    observedOf,
    observedValues,
    looksLikeRawLog,
    place,
    shipOf,
    hintsOf,
    sameHandle,
    isShared,
  } = B;

  const NOISE = new Set([
    "inventory", "equipment", "entity-touch", "env", "vehicles", "actor",
    "local", "session", "reader", "loot",
  ]);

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

  const PARSE_MISS_FLUSH_MS = 60 * 1000;

  const parseMiss = { count: 0, pending: 0, lastFlush: 0, byType: Object.create(null) };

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
    const fallbackText = genericNarrative(ev);
    if (!fallbackText || looksLikeRawLog(fallbackText)) return "";
    return fallbackText;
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
