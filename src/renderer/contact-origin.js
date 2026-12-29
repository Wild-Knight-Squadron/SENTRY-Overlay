// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.118 source-tagged shared intel.
 * Where an item was seen ("origin"), using the contact-source categories that
 * match the "Add ... to contact list" toggles. Senders tag each shared item;
 * receivers apply THEIR OWN toggles before adding it to contact lists.
 * Electron-free (main + renderer + node tests).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ContactOrigin = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // 0.1.119: "association" = ship <-> player links / marks made by hand.
  // 0.1.121: no "local_chat" (Star Citizen has no local chat). Old clients may still
  // send it; it is read as "hud" (the name reader saw it on screen).
  const ORIGINS = ["global_chat", "party", "hud", "nearby_ships", "kill_feed", "gamelog", "association"];
  const MANUAL_KINDS = ["associate", "unmap", "party-ship", "hostile"];
  // Provenance tag vocabulary (overlay-data-sources-ux.md 4a).
  const TAGS = {
    gamelog: "Game.log",
    global_chat: "Global Chat",
    party: "Party",
    hud: "Name Reader",
    nearby_ships: "Nearby Ships",
    kill_feed: "Kill Feed",
    association: "Association",
  };
  // Filter keys for one input: the origins plus "unknown" (older senders, no tag).
  const FILTER_KEYS = ORIGINS.concat(["unknown"]);
  // Which types each input can really produce (4b matrix).
  const PRODUCES = {
    gamelog: ["gamelog", "party", "hud", "nearby_ships", "kill_feed"],
    reader: ["global_chat", "hud"],
    manual: ["association"],
    sharer: FILTER_KEYS.slice(),
  };
  const LABELS = {
    global_chat: "global chat",
    party: "party",
    hud: "HUD / scan",
    nearby_ships: "nearby ships",
    kill_feed: "kill feed",
    gamelog: "game log",
    association: "association",
  };
  const MAX = 4;
  const KNOWN = new Set(ORIGINS);
  const LEGACY = { local_chat: "hud" };

  function clean(list) {
    const arr = Array.isArray(list) ? list : list ? [list] : [];
    const out = [];
    for (const v of arr.slice(0, 16)) {
      let t = String(v || "").trim().toLowerCase();
      if (t === "local_chat") t = LEGACY.local_chat;
      if (KNOWN.has(t) && !out.includes(t)) out.push(t);
      if (out.length >= MAX) break;
    }
    return out;
  }

  /** Origin category for one local (Game.log / reader) event. */
  function originOf(ev) {
    const e = ev || {};
    if (Array.isArray(e.origins) && e.origins.length) return clean(e.origins)[0] || "gamelog";
    const kind = String(e.event_kind || e.type || e.kind || "").toLowerCase();
    const via = String(e.via || "").toLowerCase();
    const source = String(e.source || "").toLowerCase();
    if (MANUAL_KINDS.includes(kind)) return "association";
    const channel = String(e.channel || e.chat || "").toLowerCase();
    if (source === "reader" || kind === "reader") {
      if (channel === "global" || via === "chat-global" || via === "global-chat" || e.global === true) return "global_chat";
      return "hud";
    }
    if (kind === "party" || kind === "party-ship" || via.startsWith("party")) return "party";
    if (kind === "ship-nearby" || via === "atc" || via === "ship-nearby") return "nearby_ships";
    if (kind === "kill" || kind === "death" || kind === "vehicle-destruction") return "kill_feed";
    if (kind === "hud" || via.startsWith("shud") || via.startsWith("hud")) return "hud";
    return "gamelog";
  }

 /**
 * 0.1.119 default shared filter, migrated 1:1 from the 0.1.118 switches:
 * global_chat <- includeGlobalChatContacts, others <- sharedOriginContacts,
 * unknown <- acceptUnknownSourceShared. Association is on by default.
 */
  function defaultSharedFilter(settings) {
    const s = settings || {};
    const map = s.sharedOriginContacts && typeof s.sharedOriginContacts === "object" ? s.sharedOriginContacts : {};
    const out = {};
    for (const o of ORIGINS) out[o] = o === "global_chat" ? s.includeGlobalChatContacts === true : map[o] !== false;
    out.unknown = s.acceptUnknownSourceShared !== false;
    return out;
  }

  function normalizeFilter(raw, base) {
    const src = raw && typeof raw === "object" ? raw : {};
    const out = {};
    for (const k of FILTER_KEYS) out[k] = typeof src[k] === "boolean" ? src[k] : (base ? base[k] !== false : true);
    return out;
  }

  /** Effective filter for one sender: their own ("custom") or the default. */
  function filterFor(sender, settings) {
    const s = settings || {};
    const base = defaultSharedFilter(s);
    const key = String(sender || "").toLowerCase();
    const per = s.sharerFilters && typeof s.sharerFilters === "object" ? s.sharerFilters : {};
    if (key && per[key] && typeof per[key] === "object") return normalizeFilter(per[key], base);
    return base;
  }

  /** Receiver toggles: true when this origin may be added to contact lists. */
  function originEnabled(origin, settings, sender) {
    return filterFor(sender, settings)[origin] === true;
  }

 /**
 * Receiver gate. No (known) origin = older client: the "unknown" chip
 * (default ON). Several origins: passes when ANY is enabled. Filters are
 * per sender (local only; the sender is never told).
 */
  function allowShared(origins, settings, sender) {
    const list = clean(origins);
    const f = filterFor(sender, settings);
    if (!list.length) return f.unknown === true;
    return list.some((o) => f[o] === true);
  }

 /** Provenance tag: "Game.log" for own data, "SynthPilotA:Game.log" for shared. */
  function tag(origin, sender) {
    const word = TAGS[origin] || (origin ? "Shared" : "Unknown");
    return sender ? `${sender}:${word}` : word;
  }

  function label(origin) {
    return LABELS[origin] || "";
  }

 /** "shared by SynthPilotA, seen in global chat" (one line per sender). */
  function provenanceText(sharedBy) {
    const map = sharedBy && typeof sharedBy === "object" ? sharedBy : {};
    const lines = [];
    for (const [sender, origins] of Object.entries(map)) {
      const labels = clean(origins).map(label).filter(Boolean);
      lines.push(labels.length ? `shared by ${sender}, seen in ${labels.join(", ")}` : `shared by ${sender}, source unknown`);
    }
    return lines.join("\n");
  }

  function agoText(ms, now) {
    const s = Math.max(0, Math.round(((now || Date.now()) - Number(ms || 0)) / 1000));
    if (s < 60) return `${s} s ago`;
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    return `${Math.round(s / 3600)} h ago`;
  }

 /**
 * 0.1.119 contact provenance (4): chip = last source (+n more), hover = last,
 * first, and the rest newest first. prov = { tag: {first, last} }.
 */
  function provenanceSummary(prov, now) {
    const entries = Object.entries(prov && typeof prov === "object" ? prov : {})
      .filter(([, r]) => r && Number(r.last));
    if (!entries.length) return { chip: "", more: 0, tip: "", shared: false, first: "", last: "" };
    const byLast = entries.slice().sort((a, b) => b[1].last - a[1].last);
    const first = entries.slice().sort((a, b) => a[1].first - b[1].first)[0];
    const last = byLast[0];
    const lines = [`Last: ${last[0]}, ${agoText(last[1].last, now)}`];
    if (first[0] !== last[0] || entries.length === 1) lines.push(`First: ${first[0]}, ${agoText(first[1].first, now)}`);
    const also = byLast.filter(([t]) => t !== last[0] && t !== first[0]);
    if (also.length) lines.push(`Also: ${also.map(([t, r]) => `${t}, ${agoText(r.last, now)}`).join(" · ")}`);
    return { chip: last[0], more: entries.length - 1, tip: lines.join("\n"), shared: last[0].includes(":"), first: first[0], last: last[0] };
  }

  return {
    provenanceSummary,
    ORIGINS, LABELS, TAGS, FILTER_KEYS, PRODUCES, MANUAL_KINDS, MAX,
    clean, originOf, originEnabled, allowShared, label, provenanceText,
    defaultSharedFilter, normalizeFilter, filterFor, tag,
  };
});
