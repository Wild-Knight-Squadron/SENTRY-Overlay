// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Overlay Battle Tracker v1 — SENTRY-API /api/v1/intel/battle-tracks
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof root !== "undefined") root.SentryBattleTrack = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const FREEZE_IDLE_MS = 60 * 60 * 1000;
  const INACTIVE_WINDOW_MS = 6 * 60 * 60 * 1000;
  const WEB_BATTLE = "/battle";

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function localDatetimeValue(date) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function parseTimeMs(value) {
    if (value == null || value === "") return 0;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    const t = Date.parse(String(value));
    return Number.isFinite(t) ? t : 0;
  }

  function dest(d) {
    if (!d) return null;
    const to_type = String(d.to_type || d.type || "citizen").toLowerCase();
    const type = to_type === "organization" || to_type === "org" ? "organization"
      : to_type === "group" ? "group" : "citizen";
    const to_id = String(d.to_id || d.id || d.handle || d.org_sid || "").trim();
    if (!to_id) return null;
    return { to_type: type, to_id };
  }

  function destList(rows) {
    return (rows || []).map(dest).filter(Boolean);
  }

  function handleOf(p) {
    if (!p) return "";
    if (typeof p === "string") return p.trim();
    return String(p.handle || p.id || p.to_id || "").trim();
  }

  function orgOf(p) {
    if (!p) return "";
    if (typeof p === "string") return "";
    const type = String(p.to_type || p.type || p.kind || "").toLowerCase();
    if (type === "organization" || type === "org") return String(p.org_sid || p.id || p.to_id || "").trim();
    return String(p.org_sid || "").trim();
  }

  function shipName(s) {
    if (!s) return "";
    if (typeof s === "string") return s.trim();
    return String(s.name || s.shipClass || s.label || "").trim();
  }

  function splitForce(players) {
    const people = [];
    const orgs = [];
    for (const p of players || []) {
      const type = String((p && (p.to_type || p.type || p.kind)) || "citizen").toLowerCase();
      if (type === "organization" || type === "org") {
        const id = orgOf(p);
        if (id) orgs.push(id);
      } else {
        const h = handleOf(p);
        if (h) people.push(h);
      }
    }
    return { players: people, orgs };
  }

  function shipNames(list) {
    return (list || []).map(shipName).filter(Boolean).map((name) => {
      const raw = (list || []).find((s) => shipName(s) === name);
      const qty = raw && typeof raw === "object" ? Number(raw.qty) || 1 : 1;
      return { name, qty };
    });
  }

  function startPayload(fields) {
    const f = fields || {};
    const recOn = f.designated_recorders === true || f.designator_recorders === true;
    const friendly = splitForce(f.friendly_players);
    const enemy = splitForce(f.enemy_players || f.hostile_players);
    return {
      kind: "battle",
      live: true,
      status: "active",
      location: String(f.location || "").trim(),
      started_at: f.started_at || f.occurred_at || localDatetimeValue(new Date()),
      friendly_players: friendly.players,
      friendly_orgs: friendly.orgs.concat(f.friendly_orgs || []),
      friendly_ships: shipNames(f.friendly_ships),
      enemy_players: enemy.players,
      enemy_orgs: enemy.orgs.concat(f.enemy_orgs || []),
      enemy_ships: shipNames(f.enemy_ships || f.hostile_ships),
      shares: destList(f.shares),
      designated_recorders: recOn,
      recorders: recOn ? destList(f.recorders || f.contributors) : [],
    };
  }

  function lastMarkAt(row) {
    if (!row || typeof row !== "object") return 0;
    const times = [
      row.last_mark_at, row.last_event_at, row.last_activity_at, row.updated_at, row.started_at,
      row.occurred_at, row.created_at, row.closed_at,
    ].map(parseTimeMs);
    for (const ev of row.events || row.timeline || []) {
      times.push(parseTimeMs(ev.created_at || ev.mark_time || ev.at));
    }
    return times.reduce((a, b) => (b > a ? b : a), 0);
  }

  function isLive(row) {
    if (!row || typeof row !== "object") return false;
    if (row.live === true) return true;
    if (row.live === false) return false;
    const st = String(row.status || "").toLowerCase();
    if (st === "closed" || st === "frozen" || row.frozen === true) return false;
    return st === "live" || st === "open" || st === "active" || !st;
  }

  function isFrozen(row, now) {
    if (!isLive(row)) return true;
    const t = lastMarkAt(row);
    if (!t) return false;
    return (Number(now) || Date.now()) - t >= FREEZE_IDLE_MS;
  }

  function withinInactiveWindow(row, now) {
    const t = lastMarkAt(row);
    if (!t) return false;
    return (Number(now) || Date.now()) - t <= INACTIVE_WINDOW_MS;
  }

  function partitionTracks(rows, now) {
    const ts = Number(now) || Date.now();
    const active = [];
    const inactive = [];
    for (const row of rows || []) {
      if (isLive(row) && !isFrozen(row, ts)) active.push(row);
      else if (withinInactiveWindow(row, ts)) inactive.push(row);
    }
    const byMark = (a, b) => lastMarkAt(b) - lastMarkAt(a);
    active.sort(byMark);
    inactive.sort(byMark);
    return { active, inactive };
  }

  function webUrl(publicId, apiBase) {
    const id = String(publicId || "").trim();
    if (!id) return "";
    const base = String(apiBase || "https://sentry.wildknightsquadron.com").replace(/\/+$/, "");
    return `${base}${WEB_BATTLE}/${encodeURIComponent(id)}`;
  }

  function listUrl(apiBase) {
    const base = String(apiBase || "https://sentry.wildknightsquadron.com").replace(/\/+$/, "");
    return `${base}/contact.html`;
  }

  function locationIndex(locations) {
    const map = {};
    (locations || []).forEach((row) => {
      if (!row) return;
      if (typeof row === "string") map[row] = { name: row };
      else if (row.name) map[row.name] = row;
    });
    return map;
  }

  function locationPath(name, locations) {
    const map = locationIndex(locations);
    const chain = [];
    const seen = new Set();
    let cur = map[name];
    if (!cur) return name;
    while (cur && !seen.has(cur.name)) {
      seen.add(cur.name);
      chain.unshift(cur.name);
      cur = cur.parent ? map[cur.parent] : null;
    }
    return chain.join(" > ");
  }

  function locationSearchHay(row, locations) {
    const rec = !row ? { name: "" } : typeof row === "string" ? { name: row } : row;
    return `${locationPath(rec.name, locations)} ${rec.name}`.toLowerCase();
  }

  function suggestLocations(q, catalog) {
    const needle = String(q || "").toLowerCase();
    const locations = (catalog && catalog.locations) || [];
    return locations
      .filter((row) => locationSearchHay(row, locations).includes(needle))
      .slice(0, 12)
      .map((row) => {
        const name = typeof row === "string" ? row : row.name;
        return { id: name, label: locationPath(name, locations) };
      });
  }

  function suggestShips(q, catalog) {
    const needle = String(q || "").toLowerCase();
    const ships = ((catalog && catalog.ships) || []).map((s) => (typeof s === "string" ? s : s.name || s.id)).filter(Boolean);
    return ships.filter((n) => n.toLowerCase().includes(needle)).slice(0, 12).map((n) => ({ id: n, name: n, label: n }));
  }

  function explicitSide(side) {
    const s = String(side || "").toLowerCase();
    if (s === "friendly") return "friendly";
    if (s === "enemy" || s === "hostile") return "enemy";
    return "";
  }

  function addPayloadFromContact(row, side) {
    const s = explicitSide(side);
    if (!s) return null;
    const r = row || {};
    const kind = r.kind === "ship" ? "ship" : "player";
    if (kind === "ship") {
      return {
        kind: "ship",
        side: s,
        name: r.shipClass || r.display_name || r.entityId || r.shipId || "Ship",
        entityId: r.entityId || r.shipId || "",
      };
    }
    return {
      kind: "player",
      side: s,
      handle: r.handle || "",
      display_name: r.display_name || r.handle || "",
      avatar_url: r.avatar_url || "",
    };
  }

  function rosterAddEvent(add) {
    const side = explicitSide(add && add.side);
    if (!side || !add) return null;
    const type = String(add.kind || add.type || add.to_type || "").toLowerCase();
    if (type === "ship") {
      const name = add.name || add.shipClass || add.id || "";
      return { kind: "roster_add", event_kind: "roster_add", side, unit: { kind: "ship", id: name, name, label: add.label || name } };
    }
    if (type === "org" || type === "organization") {
      const id = add.id || add.sid || add.to_id || add.handle || "";
      return { kind: "roster_add", event_kind: "roster_add", side, unit: { kind: "org", id, label: add.label || id } };
    }
    const handle = add.handle || add.id || add.to_id || "";
    return { kind: "roster_add", event_kind: "roster_add", side, unit: { kind: "player", id: handle, handle, label: add.display_name || add.label || handle } };
  }

  function markEvent(kind, name, side) {
    const ship = String(name || "").trim();
    const s = side === "friendly" ? "friendly" : "enemy";
    return { kind, event_kind: kind, side: s, unit: { kind: "ship", id: ship, name: ship, label: ship } };
  }

  function trackTitle(row) {
    if (!row) return "Battle";
    const loc = String(row.location || "").trim();
    const id = String(row.public_id || "").trim();
    if (loc && id) return `${loc} · ${id}`;
    return loc || id || "Battle";
  }

  function fmtWhen(value) {
    const ms = parseTimeMs(value);
    if (!ms) return "—";
    return new Date(ms).toLocaleString(undefined, {
      month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
    });
  }

  function rosterOf(track) {
    const raw = track && track.roster;
    if (Array.isArray(raw)) {
      const pick = (side, kinds) => raw.filter((u) => {
        if (!u || u.side !== side) return false;
        const k = String(u.kind || u.type || "").toLowerCase();
        return kinds.includes(k);
      });
      return {
        friendly_players: pick("friendly", ["player", "citizen", "handle"]),
        friendly_orgs: pick("friendly", ["org", "organization"]),
        friendly_ships: pick("friendly", ["ship"]),
        enemy_players: pick("enemy", ["player", "citizen", "handle"]),
        enemy_orgs: pick("enemy", ["org", "organization"]),
        enemy_ships: pick("enemy", ["ship"]),
      };
    }
    const r = raw || track || {};
    return {
      friendly_players: r.friendly_players || (r.friendly && r.friendly.players) || [],
      friendly_orgs: r.friendly_orgs || (r.friendly && r.friendly.orgs) || [],
      friendly_ships: r.friendly_ships || (r.friendly && r.friendly.ships) || [],
      enemy_players: r.enemy_players || r.hostile_players || (r.enemy && r.enemy.players) || [],
      enemy_orgs: r.enemy_orgs || r.hostile_orgs || (r.enemy && r.enemy.orgs) || [],
      enemy_ships: r.enemy_ships || r.hostile_ships || (r.enemy && r.enemy.ships) || [],
    };
  }

  function eventKind(ev) {
    return String((ev && (ev.event_kind || ev.kind || ev.type)) || "comment");
  }

  function eventText(ev) {
    if (!ev || typeof ev !== "object") return "";
    const p = ev.payload && typeof ev.payload === "object" ? ev.payload : {};
    const kind = eventKind(ev);
    if (kind === "comment") return String(p.body || ev.body || ev.text || ev.comment || "");
    if (kind === "roster_add") {
      const u = p.unit || {};
      return String(u.label || u.id || p.handle || ev.handle || ev.ship || ev.name || "");
    }
    if (kind === "destroyed" || kind === "disabled") {
      const u = p.unit || {};
      return String(u.label || u.id || p.key || ev.ship || ev.name || "");
    }
    return String(ev.text || ev.body || ev.comment || ev.handle || ev.ship || ev.name || "");
  }

  function playerItem(p) {
    if (!p) return null;
    if (typeof p === "string") {
      const id = p.trim();
      return id ? { type: "citizen", id, handle: id, to_type: "citizen", to_id: id, label: id } : null;
    }
    const type = String(p.to_type || p.type || p.kind || "citizen").toLowerCase();
    const kind = type === "organization" || type === "org" ? "organization"
      : type === "group" ? "group" : "citizen";
    const id = kind === "citizen"
      ? String(p.handle || p.id || p.to_id || "").trim()
      : String(p.org_sid || p.id || p.to_id || "").trim();
    if (!id) return null;
    return {
      type: kind,
      id,
      to_type: kind,
      to_id: id,
      handle: kind === "citizen" ? id : undefined,
      org_sid: kind === "organization" ? id : undefined,
      label: p.label || p.org_name || p.display_name || id,
      avatar_url: p.avatar_url || p.org_avatar || "",
    };
  }


  function suggestKeys(item) {
    if (!item) return [];
    if (typeof item === "string") return [item];
    return [
      item.id, item.handle, item.to_id, item.org_sid, item.sid, item.name, item.label, item.display_name,
    ].filter((v) => v != null && String(v).trim() !== "").map((v) => String(v).trim());
  }

  function isExactSuggest(item, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return false;
    return suggestKeys(item).some((k) => k.toLowerCase() === q);
  }

  function suggestScore(item, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!item || !q) return 0;
    if (isExactSuggest(item, q)) return 100;
    const sim = Number(item.sim != null ? item.sim : (item.match_pct != null ? item.match_pct : item.matchPct));
    let api = 0;
    if (Number.isFinite(sim)) api = sim > 1 ? Math.max(0, Math.min(99, sim)) : Math.max(0, Math.min(1, sim)) * 100;
    const keys = suggestKeys(item).map((k) => k.toLowerCase());
    let local = 0;
    if (keys.some((k) => k.startsWith(q))) local = 90;
    else if (keys.some((k) => k.includes(q))) local = 55;
    return Math.max(api, local);
  }

  function rankSuggest(results, query, limit) {
    const q = String(query || "").trim();
    const cap = Number(limit) > 0 ? Number(limit) : 12;
    const rows = (Array.isArray(results) ? results : []).map((item, idx) => ({ item, idx, matchPct: suggestScore(item, q) }));
    rows.sort((a, b) => {
      const aExact = isExactSuggest(a.item, q) ? 0 : 1;
      const bExact = isExactSuggest(b.item, q) ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      if (b.matchPct !== a.matchPct) return b.matchPct - a.matchPct;
      return a.idx - b.idx;
    });
    return rows.slice(0, cap).map((row) => {
      if (row.item && typeof row.item === "object") return { ...row.item, matchPct: row.matchPct };
      return row.item;
    });
  }

  function applyLocationPick(input, hidden, item) {
    const vis = item && (item.label || item.name || item.id) || "";
    const stored = item && (item.id || item.name || item.label) || vis;
    if (input) input.value = vis;
    if (hidden) hidden.value = stored;
    return vis;
  }

  function canEditDissemination(track, meHandle) {
    if (!track || typeof track !== "object") return false;
    if (track.can_edit_shares === true) return true;
    if (track.can_edit_shares === false) return false;
    const me = String(meHandle || "").trim().toLowerCase();
    const creator = String(
      track.created_by_handle || track.creator_handle || track.author_handle
      || track.owner_handle || track.created_by || track.creator || ""
    ).trim().toLowerCase();
    if (track.is_creator === true || track.is_owner === true) return true;
    if (me && creator && me === creator) return true;
    if (track.designated_recorders !== true) return Boolean(me && creator && me === creator);
    const recs = track.recorders || [];
    return Boolean(me && recs.some((r) => {
      const id = String((r && (r.to_id || r.handle || r.id)) || r || "").trim().toLowerCase();
      return id === me;
    }));
  }

  function kindMark(type) {
    const t = String(type || "").toLowerCase();
    if (t === "organization" || t === "org") {
      return `<svg class="intel-kind-icon org" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="4.3" r="2.15"/><path d="M4.3 11.5c.35-2.05 1.75-3.15 3.7-3.15s3.35 1.1 3.7 3.15"/><circle cx="3.35" cy="5.7" r="1.75"/><path d="M0.55 12.5c.25-1.7 1.35-2.65 2.8-2.65.95 0 1.75.5 2.25 1.3"/><circle cx="12.65" cy="5.7" r="1.75"/><path d="M10.4 11.15c.5-.8 1.3-1.3 2.25-1.3 1.45 0 2.55.95 2.8 2.65"/></svg>`;
    }
    if (t === "group") {
      return `<svg class="intel-kind-icon group" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.4l1.05 3.22h3.39l-2.74 1.99.99 3.25L8 7.9l-2.69 1.96.99-3.25-2.74-1.99h3.39z"/></svg>`;
    }
    if (t === "ship") return "";
    return `<svg class="intel-kind-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.1" r="3.2"/><path d="M2.2 14.6c.5-3.4 2.7-5.2 5.8-5.2s5.3 1.8 5.8 5.2"/></svg>`;
  }

  function avatarImg(url, label, type) {
    const letter = String(label || "?").trim().charAt(0).toUpperCase() || "?";
    const kind = (type === "organization" || type === "org") ? "org" : "player";
    const cls = kind === "org" ? "contact-av contact-av-org intel-avatar" : "contact-av intel-avatar";
    let src = url;
    if (src && typeof globalThis !== "undefined" && globalThis.SentryApi && globalThis.SentryApi.avatar) {
      src = globalThis.SentryApi.avatar(src, "") || src;
    }
    src = String(src || "").trim();
    if (!src) {
      return `<span class="${cls} is-fallback" aria-hidden="true"><span class="contact-av-letter">${escapeHtml(letter)}</span></span>`;
    }
    return `<span class="${cls}" aria-hidden="true"><img src="${escapeHtml(src)}" alt="" title="${escapeHtml(label || "")}" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('is-fallback')"><span class="contact-av-letter">${escapeHtml(letter)}</span></span>`;
  }

  function optionMarkup(item) {
    if (!item) return "";
    const type = String(item.type || item.to_type || item.kind || "").toLowerCase();
    const label = item.label || item.name || item.handle || item.id || "";
    const av = (type === "citizen" || type === "organization" || type === "org" || type === "player")
      ? avatarImg(item.avatar_url || item.org_avatar, label, type === "player" ? "citizen" : type)
      : "";
    const mark = type && type !== "ship" ? kindMark(type) : "";
    return `<button type="button" class="intel-ac-option" data-id="${escapeHtml(item.id || label)}" data-type="${escapeHtml(type)}">${mark}${av}<span class="intel-ac-label">${escapeHtml(label)}</span></button>`;
  }

  function shipItem(s) {
    if (!s) return null;
    if (typeof s === "string") {
      const name = s.trim();
      return name ? { name, qty: 1, status: "" } : null;
    }
    const name = String(s.name || s.shipClass || s.label || "").trim();
    if (!name) return null;
    return { name, qty: Math.max(1, Number(s.qty) || 1), status: String(s.status || "") };
  }

  return {
    FREEZE_IDLE_MS,
    INACTIVE_WINDOW_MS,
    escapeHtml,
    localDatetimeValue,
    dest,
    destList,
    startPayload,
    lastMarkAt,
    isLive,
    isFrozen,
    withinInactiveWindow,
    partitionTracks,
    webUrl,
    listUrl,
    locationPath,
    locationSearchHay,
    suggestLocations,
    suggestShips,
    explicitSide,
    addPayloadFromContact,
    rosterAddEvent,
    markEvent,
    trackTitle,
    fmtWhen,
    rosterOf,
    eventKind,
    eventText,
    playerItem,
    shipItem,
    suggestScore,
    rankSuggest,
    isExactSuggest,
    applyLocationPick,
    canEditDissemination,
    kindMark,
    avatarImg,
    optionMarkup,
  };
});
