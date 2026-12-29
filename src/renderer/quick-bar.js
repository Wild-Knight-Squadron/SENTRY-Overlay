// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.126 quick bar: one row of view-specific buttons under the tab buttons.
 * Pure helpers (filters, sort, cycles, button models) are unit-tested; the
 * DOM part only renders button models and reports clicks.
 *
 * Deliberately never on the quick bar: Intel sharing, Global Identity Mapping,
 * archive reading and every debug switch (they stay explicit Data view valves).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SentryQuickBar = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const RECENT_MS = 5 * 60 * 1000;
  const PARTY = ["all", "hide", "only"];
  const PARTY_LABEL = { all: "All", hide: "Hide", only: "Only" };
  // no "Low rep" filter; reputation is a sort instead.
  const SHOW = ["all", "flagged", "recent"];
  const SHOW_LABEL = { all: "All", flagged: "Flagged", recent: "Recent" };
  const PLAYER_SORTS = [
    { id: "last_seen", key: "last_seen", dir: "desc", label: "Seen ▼", title: "Last seen, newest first" },
    { id: "rep_asc", key: "reputation", dir: "asc", label: "Rep ▲", title: "Reputation, worst first (no score last)" },
    { id: "rep_desc", key: "reputation", dir: "desc", label: "Rep ▼", title: "Reputation, best first (no score last)" },
    { id: "name", key: "handle", dir: "asc", label: "Name", title: "Handle A to Z" },
    { id: "org", key: "main_org", dir: "asc", label: "Org", title: "Main org A to Z" },
    { id: "times_seen", key: "times_seen", dir: "desc", label: "Times", title: "Times seen, most first" },
  ];
  const SHIP_SORTS = [
    { id: "last_seen", key: "last_seen", dir: "desc", label: "Seen ▼", title: "Last seen, newest first" },
    { id: "name", key: "display_name", dir: "asc", label: "Name", title: "Ship name A to Z" },
    { id: "occupants", key: "occupants", dir: "desc", label: "Crew", title: "Most occupants first" },
  ];
  const SEARCH_SCOPES = ["citizens", "orgs", "all"];
  const SCOPE_LABEL = { citizens: "Citizens", orgs: "Orgs", all: "All" };
  const DATA_VIEWS = ["inputs", "outputs", "sharers", "all"];
  const DATA_VIEW_LABEL = { inputs: "Inputs", outputs: "Outputs", sharers: "Sharers", all: "All" };
  const BATTLE_RANGES = ["fight", "15m", "session"];
  const BATTLE_RANGE_LABEL = { fight: "This fight", "15m": "15 min", session: "Session" };
  const DENSITY = ["compact", "standard", "wide"];
  const DENSITY_LABEL = { compact: "Compact", standard: "Standard", wide: "Wide" };
  // 0.1.140 (READER-1, ticket 1422): readerDebug left the list with the
  // reader debug capture removal.
  const NEVER_ON_BAR = ["intelStreamEnabled", "geidMapEnabled", "archiveLogsEnabled", "gameLogDebugForward", "parsepackUnknownsForward", "healthTelemetry", "telemetryExtra", "forwardClientLogs"];

  function nextIn(list, cur, step) {
    const i = list.indexOf(cur);
    const n = list.length;
    const d = step === -1 ? -1 : 1;
    return list[((i < 0 ? 0 : i + d) % n + n) % n];
  }

  function pick(list, value, fallback) {
    return list.includes(value) ? value : fallback;
  }

  /** Tri-state party filter from the new key or the two legacy booleans. */
  function partyFilterOf(settings) {
    const s = settings || {};
    if (PARTY.includes(s.partyFilter)) return s.partyFilter;
    if (s.partyOnlyContacts === true) return "only";
    if (s.hidePartyContacts === true) return "hide";
    return "all";
  }

  /** Legacy mirrors written with partyFilter, so older code paths agree. */
  function partyPatch(value) {
    const v = pick(PARTY, value, "all");
    return { partyFilter: v, hidePartyContacts: v === "hide", partyOnlyContacts: v === "only" };
  }

  function partyKeeps(row, value) {
    if (value === "hide") return !(row && row.party);
    if (value === "only") return Boolean(row && row.party);
    return true;
  }

  function searchScopeOf(settings) {
    const s = settings || {};
    if (SEARCH_SCOPES.includes(s.searchScope)) return s.searchScope;
    return s.searchCitizensOnly === false ? "all" : "citizens";
  }

  function scopePatch(value) {
    const v = pick(SEARCH_SCOPES, value, "citizens");
    return { searchScope: v, searchCitizensOnly: v === "citizens" };
  }

  function sortsFor(kind) {
    return kind === "ships" || kind === "ship" ? SHIP_SORTS : PLAYER_SORTS;
  }

  function sortSpec(kind, id) {
    const list = sortsFor(kind);
    return list.find((s) => s.id === id) || list[0];
  }

  function isFlagged(row) {
    if (!row) return false;
    const tags = Array.isArray(row.tagItems) && row.tagItems.length ? row.tagItems : (Array.isArray(row.tags) ? row.tags : []);
    if (tags.some((t) => String((t && t.label) || t || "").trim())) return true;
    const notes = Array.isArray(row.notes) ? row.notes.join(" ") : String(row.notes || "");
    return notes.trim() !== "" && notes.trim() !== "—";
  }

  function rowText(row) {
    if (!row) return "";
    return [row.handle, row.display_name, row.main_org, row.shipClass, row.classLabel, row.entityId, ...(row.occupants || [])]
      .filter(Boolean).join(" ").toLowerCase();
  }

 /**
 * Quick bar filters on already enriched rows.
 * o = { text, show, org, party, now, stowed:boolean (hide stowed ships) }
 */
  function applyFilters(rows, o) {
    const opts = o || {};
    const now = Number(opts.now) || Date.now();
    const text = String(opts.text || "").trim().toLowerCase();
    const show = pick(SHOW, opts.show, "all");
    const org = String(opts.org || "").trim().toUpperCase();
    const party = pick(PARTY, opts.party, "all");
    return (Array.isArray(rows) ? rows : []).filter((row) => {
      if (!partyKeeps(row, party)) return false;
      if (text && !rowText(row).includes(text)) return false;
      if (org && String(row.main_org || "").trim().toUpperCase() !== org) return false;
      if (show === "flagged" && !isFlagged(row)) return false;
      if (show === "recent") {
        const t = Number(row.last_seen != null ? row.last_seen : row.lastSeenAt) || 0;
        if (!t || now - t > RECENT_MS) return false;
      }
      return true;
    });
  }

  function sortValue(row, key) {
    if (!row) return null;
    if (key === "occupants") return Array.isArray(row.occupants) ? row.occupants.length : 0;
    if (key === "last_seen") return Number(row.last_seen != null ? row.last_seen : row.lastSeenAt) || null;
    if (key === "times_seen") { const n = Number(row.times_seen != null ? row.times_seen : row.timesSeen); return Number.isFinite(n) ? n : null; }
    if (key === "reputation") {
      const v = row.reputation;
      if (v == null || v === "") return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
    const s = String(row[key] == null ? "" : row[key]).trim().toLowerCase();
    return s || null;
  }

  /** Stable sort; rows without a value go last in both directions; pinned rows stay on top. */
  function sortRows(rows, kind, id, pinnedKeys, keyOf) {
    const spec = sortSpec(kind, id);
    const mul = spec.dir === "asc" ? 1 : -1;
    const pinned = pinnedKeys instanceof Set ? pinnedKeys : new Set(pinnedKeys || []);
    const kf = typeof keyOf === "function" ? keyOf : () => "";
    return (Array.isArray(rows) ? rows : []).map((row, i) => ({ row, i })).sort((a, b) => {
      const pa = pinned.has(kf(a.row)) ? 0 : 1;
      const pb = pinned.has(kf(b.row)) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      const av = sortValue(a.row, spec.key);
      const bv = sortValue(b.row, spec.key);
      if (av == null && bv != null) return 1;
      if (bv == null && av != null) return -1;
      if (av != null && bv != null && av !== bv) return (av < bv ? -1 : 1) * mul;
      return a.i - b.i;
    }).map((x) => x.row);
  }

  /** Pause feed: keep the frozen order; rows not in the snapshot are queued (+N). */
  function applyPause(rows, frozenKeys, keyOf) {
    const list = Array.isArray(rows) ? rows : [];
    if (!Array.isArray(frozenKeys)) return { rows: list, queued: 0 };
    const kf = typeof keyOf === "function" ? keyOf : (r) => r && r.key;
    const byKey = new Map(list.map((r) => [kf(r), r]));
    const out = [];
    for (const k of frozenKeys) if (byKey.has(k)) { out.push(byKey.get(k)); byKey.delete(k); }
    return { rows: out, queued: byKey.size };
  }

  function orgsIn(rows) {
    const seen = new Map();
    for (const r of rows || []) {
      const sid = String((r && r.main_org) || "").trim().toUpperCase();
      if (sid) seen.set(sid, (seen.get(sid) || 0) + 1);
    }
    return [...seen.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([sid, n]) => ({ sid, n }));
  }

 /**
 * Button models per view. st = { settings, session } where session holds
 * the session-only state (text, org, paused, queued, target, both).
 */
  function buttonsFor(view, st) {
    const s = (st && st.settings) || {};
    const ses = (st && st.session) || {};
    const out = [];
    const target = view === "ships" ? "ships" : "players";
    if (view === "players" || view === "ships") {
      if (ses.both) out.push({ id: "target", type: "cycle", label: target === "ships" ? "🚀" : "👤", title: target === "ships" ? "Acting on the Ships list (click for Players)" : "Acting on the Players list (click for Ships)", on: false });
      const sort = sortSpec(target, target === "ships" ? s.shipsSort : s.contactsSort);
      out.push({ id: "sort", type: "cycle", label: sort.label, title: `Sort: ${sort.title}. Click for the next, right-click for the previous.` });
      const party = partyFilterOf(s);
      out.push({ id: "party", type: "cycle", label: `👥 ${PARTY_LABEL[party]}`, on: party !== "all", title: "Party: all, hide party, party only" });
      if (target === "players") {
        const show = pick(SHOW, s.contactsShow, "all");
        out.push({ id: "show", type: "cycle", label: `👁 ${SHOW_LABEL[show]}`, on: show !== "all", title: "Show: all, flagged (has tags or notes), recent (seen in the last 5 min)" });
        out.push({ id: "org", type: "menu", label: ses.org ? `${ses.org} ▾` : "Org ▾", on: Boolean(ses.org), title: "Show one org only (this session)" });
      } else {
        out.push({ id: "stowed", type: "toggle", label: "Stowed", on: s.hideStowedShips === true, title: "Hide stowed ships" });
        out.push({ id: "unnamed", type: "toggle", label: "Unnamed", on: s.showUnnamedShips === true, title: "Show unnamed hulls" });
      }
      const gb = groupByOf(s, target);
      out.push({ id: "groupBy", type: "cycle", label: (gb === "none" || ses.both) ? "⊞" : `⊞ ${gb === "rep" ? "Rep" : GROUP_BY_LABEL[gb]}`, on: gb !== "none", title: `Group by: ${GROUP_BY_LABEL[gb]}. Click for the next (None, Org, Reputation, Party), right-click for the full list.` });
      out.push({ id: "pause", type: "toggle", label: ses.paused ? `⏸${ses.queued ? ` +${ses.queued}` : ""}` : "⏸", on: Boolean(ses.paused), title: "Pause feed: freeze the order while you read; new rows wait (+N)" });
      out.push({ id: "text", type: "text", value: ses.text || "", placeholder: target === "ships" ? "Filter ships…" : "Filter handle or org…" });
    } else if (view === "search") {
      const scope = searchScopeOf(s);
      out.push({ id: "scope", type: "cycle", label: `Scope: ${SCOPE_LABEL[scope]}`, title: "Search citizens, orgs or both" });
      out.push({ id: "recent", type: "toggle", label: "Recent", on: s.searchShowRecent === true, title: "Show your recent searches and briefs" });
      out.push({ id: "fromContacts", type: "toggle", label: "From contacts", on: s.searchFromContacts === true, title: "Put handles from your current Contacts first" });
      out.push({ id: "refresh", type: "button", label: "↻", title: "Refresh the open profile (skips the cache)" });
      out.push({ id: "pin", type: "button", label: "📌", title: "Pin the open profile to your Contacts list" });
    } else if (view === "streams") {
      const v = pick(DATA_VIEWS, s.dataViewMode, "all");
      out.push({ id: "dataView", type: "cycle", label: `View: ${DATA_VIEW_LABEL[v]}`, title: "Show inputs, outputs, people who share with you, or everything" });
      out.push({ id: "onlineOnly", type: "toggle", label: "Online", on: s.sharersOnlineOnly === true, title: "Only sharers whose Overlay is online" });
      out.push({ id: "groupOrg", type: "toggle", label: "By org", on: s.groupSharersByOrg === true, title: "Group sharers by org (display only)" });
      const anyCollapsed = Object.values(s.dataCollapsed || {}).some((x) => x === true);
      out.push({ id: "collapseAll", type: "button", label: anyCollapsed ? "Expand" : "Collapse", title: anyCollapsed ? "Expand all groups" : "Collapse all groups" });
      out.push({ id: "status", type: "pill", label: statusPill(s, ses), title: "What is running. Click to open the Data view." });
    } else if (view === "battle") {
      const r = pick(BATTLE_RANGES, s.battleRange, "fight");
      out.push({ id: "range", type: "cycle", label: BATTLE_RANGE_LABEL[r], title: "Timeline range: this fight, last 15 min, this session" });
      out.push({ id: "mineOnly", type: "toggle", label: "Mine", on: s.battleMineOnly === true, title: "Only events involving you or your party" });
      out.push({ id: "battlePause", type: "toggle", label: "⏸", on: Boolean(ses.battlePaused), title: "Freeze the track view" });
      out.push({ id: "battleClear", type: "button", label: "Clear", title: "Clear the timeline on this PC (asks first; SENTRY data is not touched)" });
    }
    out.push({ id: "more", type: "menu", label: "⋯", title: "More: density, clear session, pinned only, columns" });
    return out;
  }

  function statusPill(s, ses) {
    const dot = (on) => (on ? "●" : "○");
    const reader = Boolean(s.scannerEnabled) && (ses ? ses.readerAllowed !== false : true);
    return `Log ${dot(s.gameLogEnabled === true)} Reader ${dot(reader)} Sharing ${dot(s.intelStreamEnabled === true)}`;
  }

  function moreItems(view, st) {
    const s = (st && st.settings) || {};
    const ses = (st && st.session) || {};
    const d = pick(DENSITY, s.density, "standard");
    const items = [{ id: "density", label: `Density: ${DENSITY_LABEL[d]} → ${DENSITY_LABEL[nextIn(DENSITY, d)]}` }];
    if (view === "players" || view === "ships") {
      items.push({ id: "pinnedOnly", label: ses.pinnedOnly ? "Show all rows" : "Pinned only" });
      items.push({ id: "columns", label: "Columns…" });
      if (view === "players") items.push({ id: "clearParty", label: "Clear party" });
      items.push({ id: "clearSession", label: "Clear session…", danger: true });
    }
    return items;
  }

  function esc(v) {
    return String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  function html(buttons) {
    return (buttons || []).map((b) => {
      if (b.type === "text") {
        return `<label class="qb-search" title="${esc(b.placeholder)}"><span aria-hidden="true">🔍</span><input type="search" data-qb="${esc(b.id)}" value="${esc(b.value)}" placeholder="${esc(b.placeholder)}" aria-label="${esc(b.placeholder)}"></label>`;
      }
      const cls = ["qb-btn", `qb-t-${b.type}`];
      if (b.on) cls.push("is-on");
      const pressed = b.type === "toggle" ? ` aria-pressed="${b.on ? "true" : "false"}"` : "";
      const pop = b.type === "menu" ? ' aria-haspopup="menu"' : "";
      return `<button type="button" class="${cls.join(" ")}" data-qb="${esc(b.id)}"${pressed}${pop} title="${esc(b.title || b.label)}">${esc(b.label)}</button>`;
    }).join("");
  }


 /* ---------- Group by (v3, maintainer) ---------- */
  const GROUP_BY = ["none", "org", "rep", "party"];
  const GROUP_BY_LABEL = { none: "None", org: "Org", rep: "Reputation", party: "Party" };
  const REP_BANDS = [
    { id: "hostile", label: "Hostile" }, { id: "neutral", label: "Neutral" },
    { id: "friendly", label: "Friendly" }, { id: "unknown", label: "Unknown" },
  ];

  /** contactsGroupBy is per view: { players, ships }. */
  function groupByOf(settings, view) {
    const g = (settings && settings.contactsGroupBy) || {};
    const v = view === "ships" ? "ships" : "players";
    return pick(GROUP_BY, typeof g === "object" ? g[v] : "", "none");
  }
  function groupByPatch(settings, view, value) {
    const g = Object.assign({}, (settings && typeof settings.contactsGroupBy === "object" && settings.contactsGroupBy) || {});
    g[view === "ships" ? "ships" : "players"] = pick(GROUP_BY, value, "none");
    return { contactsGroupBy: g };
  }

  /** Hostile < 33, Neutral 33..66 inclusive, Friendly > 66, Unknown for no score. */
  function repBand(score) {
    if (score == null || score === "") return "unknown";
    const v = Number(score);
    if (!Number.isFinite(v)) return "unknown";
    if (v < 33) return "hostile";
    if (v <= 66) return "neutral";
    return "friendly";
  }

 /**
 * Group id + label for a row. o.repOf(row) gives the reputation score.
 * Ships use their owner/occupants (associatedOrgs, associatedHandles, occupants);
 * nothing known gives Unknown.
 */
  function groupOf(row, by, o) {
    const r = row || {};
    const ship = r.kind === "ship";
    const opts = o || {};
    if (by === "org") {
      if (ship) {
        const orgs = Array.isArray(r.associatedOrgs) ? r.associatedOrgs.filter(Boolean) : [];
        if (orgs.length) { const sid = String(orgs[0]).toUpperCase(); return { id: `org:${sid}`, label: sid }; }
        const known = (r.associatedHandles || []).length || (r.occupants || []).length;
        return known ? { id: "org:", label: "No org" } : { id: "unknown", label: "Unknown" };
      }
      const sid = String(r.main_org || "").trim().toUpperCase();
      return sid ? { id: `org:${sid}`, label: sid } : { id: "org:", label: "No org" };
    }
    if (by === "rep") {
      const band = repBand(opts.repOf ? opts.repOf(r) : r.reputation);
      return { id: `rep:${band}`, label: REP_BANDS.find((b) => b.id === band).label };
    }
    if (by === "party") {
      if (r.party) return { id: "party:1", label: "Party" };
      if (ship && !(r.associatedHandles || []).length && !(r.occupants || []).length) return { id: "unknown", label: "Unknown" };
      return { id: "party:0", label: "Non-party" };
    }
    return { id: "", label: "" };
  }

 /**
 * Split already-sorted rows into groups (order inside a group is kept, so
 * sorting applies within each group). Group order: orgs by size then name,
 * "No org" and Unknown last; rep Hostile, Neutral, Friendly, Unknown;
 * party Party, Non-party, Unknown.
 */
  function groupRows(rows, by, o) {
    const list = Array.isArray(rows) ? rows : [];
    if (!by || by === "none") return [{ id: "", label: "", rows: list }];
    const map = new Map();
    for (const row of list) {
      const g = groupOf(row, by, o);
      if (!map.has(g.id)) map.set(g.id, { id: g.id, label: g.label, rows: [] });
      map.get(g.id).rows.push(row);
    }
    const fixed = { "rep:hostile": 0, "rep:neutral": 1, "rep:friendly": 2, "rep:unknown": 3, "party:1": 0, "party:0": 1, "org:": 98, unknown: 99 };
    return [...map.values()].sort((a, b) => {
      const fa = fixed[a.id] != null ? fixed[a.id] : (by === "org" ? 50 : 0);
      const fb = fixed[b.id] != null ? fixed[b.id] : (by === "org" ? 50 : 0);
      if (fa !== fb) return fa - fb;
      return b.rows.length - a.rows.length || a.label.localeCompare(b.label);
    });
  }

  /** Group key used to remember collapsed headers (session). */
  function groupCollapseKey(view, by, id) {
    return `${view === "ships" ? "ships" : "players"}|${by}|${id}`;
  }

 /**
 * Overflow/popup menu state machine (0.1.126 v3). m = { open, forId }.
 * ev: { type: "anchor", id } toggles (same anchor closes, another re-targets);
 * { type: "outside", inMenu, onAnchor } closes unless the click was in the
 * menu or on an anchor (the anchor's own handler decides, so the same
 * click never closes-then-reopens);
 * { type: "esc" } and { type: "pick" } close.
 */
  function menuNext(m, ev) {
    const cur = { open: Boolean(m && m.open), forId: (m && m.forId) || "" };
    const e = ev || {};
    if (e.type === "anchor") {
      if (cur.open && cur.forId === e.id) return { open: false, forId: "" };
      return { open: true, forId: String(e.id || "") };
    }
    if (e.type === "outside") return (e.inMenu || e.onAnchor) ? cur : { open: false, forId: "" };
    if (e.type === "esc" || e.type === "pick") return { open: false, forId: "" };
    return cur;
  }

  const PANE_VIEWS = ["search", "streams", "battle"];

 /**
 * What a pane quick-bar click does: { patch } to persist settings,
 * { action } for a pane-local action, { menu } to open the ⋯ menu.
 */
  function paneClick(view, id, s, step) {
    const st = s || {};
    const k = step < 0 ? -1 : 1;
    switch (id) {
      case "scope": return { patch: scopePatch(nextIn(SEARCH_SCOPES, searchScopeOf(st), k)) };
      case "recent": return { patch: { searchShowRecent: st.searchShowRecent !== true } };
      case "fromContacts": return { patch: { searchFromContacts: st.searchFromContacts !== true } };
      case "refresh": case "pin": return { action: id };
      case "dataView": return { patch: { dataViewMode: nextIn(DATA_VIEWS, st.dataViewMode || "all", k) } };
      case "onlineOnly": return { patch: { sharersOnlineOnly: st.sharersOnlineOnly !== true } };
      case "groupOrg": return { patch: { groupSharersByOrg: st.groupSharersByOrg !== true } };
      case "collapseAll": {
        const any = Object.values(st.dataCollapsed || {}).some((x) => x === true);
        return { patch: { dataCollapsed: any ? {} : { all: true } }, action: "refit" };
      }
      case "status": return { action: "status" };
      case "range": return { patch: { battleRange: nextIn(BATTLE_RANGES, st.battleRange || "fight", k) } };
      case "mineOnly": return { patch: { battleMineOnly: st.battleMineOnly !== true } };
      case "battlePause": return { action: "battlePause" };
      case "battleClear": return { action: "battleClear", confirm: true };
      case "more": return { menu: true };
      default: return {};
    }
  }

 /**
 * Mount a quick bar inside a drawer/pane page (Search, Data, Battle).
 * o = { bar, menu, view, doc, getSettings(), setSettings(patch), session(), onAction(name), confirm(msg) }.
 * Returns { render, close }.
 */
  function mountPane(o) {
    const bar = o.bar;
    const menu = o.menu;
    const doc = o.doc || (typeof document !== "undefined" ? document : null);
    if (!bar || !doc) return null;
    let m = { open: false, forId: "" };
    bar.dataset.view = o.view;
    function render() {
      const st = { settings: o.getSettings() || {}, session: (o.session && o.session()) || {} };
      const h = html(buttonsFor(o.view, st));
      if (bar.innerHTML !== h) bar.innerHTML = h;
    }
    function paint() {
      if (!menu) return;
      menu.hidden = !m.open;
      if (!m.open) return;
      const s = o.getSettings() || {};
      const items = moreItems(o.view, { settings: s, session: {} });
      menu.innerHTML = items.map((it) => `<button type="button" data-qb-item="${esc(it.id)}" class="${it.danger ? "danger" : ""}">${esc(it.label)}</button>`).join("");
      const a = bar.querySelector(`[data-qb="${m.forId}"]`);
      const r = a ? a.getBoundingClientRect() : { bottom: 0, left: 0 };
      const w = (doc.defaultView && doc.defaultView.innerWidth) || 400;
      menu.style.top = `${Math.round(r.bottom + 2)}px`;
      menu.style.left = `${Math.max(4, Math.min(w - (menu.offsetWidth || 140) - 4, Math.round(r.left)))}px`;
    }
    function step(ev) { m = menuNext(m, ev); paint(); }
    async function click(id, back) {
      const r = paneClick(o.view, id, o.getSettings() || {}, back ? -1 : 1);
      if (r.menu) { step({ type: "anchor", id }); return; }
      if (r.confirm && o.confirm && !o.confirm("Clear the battle timeline on this PC? SENTRY data is not touched.")) return;
      if (r.patch && o.setSettings) await o.setSettings(r.patch);
      if (r.action && o.onAction) await o.onAction(r.action);
      render();
    }
    bar.addEventListener("click", (event) => {
      const el = event.target.closest && event.target.closest("button[data-qb]");
      if (!el) return;
      event.stopPropagation();
      click(el.getAttribute("data-qb"), false).catch(() => {});
    });
    bar.addEventListener("contextmenu", (event) => {
      const el = event.target.closest && event.target.closest("button[data-qb]");
      if (!el || !/qb-t-cycle/.test(el.className)) return;
      event.preventDefault();
      click(el.getAttribute("data-qb"), true).catch(() => {});
    });
    if (menu) {
      menu.addEventListener("click", async (event) => {
        const it = event.target.closest && event.target.closest("[data-qb-item]");
        if (!it) return;
        event.stopPropagation();
        const id = it.getAttribute("data-qb-item");
        step({ type: "pick" });
        if (id === "density" && o.setSettings) {
          const s = o.getSettings() || {};
          await o.setSettings({ density: nextIn(DENSITY, s.density || "standard") });
        } else if (o.onAction) await o.onAction(id);
        render();
      });
      doc.addEventListener("click", (event) => {
        const t = event.target;
        step({ type: "outside", inMenu: Boolean(t && t.closest && t.closest(".qb-menu")), onAnchor: Boolean(t && t.closest && t.closest("button[data-qb]")) });
      });
      doc.addEventListener("keydown", (event) => { if (event.key === "Escape") step({ type: "esc" }); });
    }
    render();
    return { render, close: () => step({ type: "esc" }), state: () => m };
  }

  return {
    RECENT_MS, PARTY, SHOW, PLAYER_SORTS, SHIP_SORTS, SEARCH_SCOPES, DATA_VIEWS, BATTLE_RANGES, DENSITY, NEVER_ON_BAR,
    nextIn, partyFilterOf, partyPatch, partyKeeps, searchScopeOf, scopePatch, sortsFor, sortSpec, isFlagged,
    applyFilters, sortRows, sortValue, applyPause, orgsIn, buttonsFor, moreItems, statusPill, html, menuNext, paneClick, mountPane, PANE_VIEWS,
    GROUP_BY, GROUP_BY_LABEL, groupByOf, groupByPatch, repBand, groupOf, groupRows, groupCollapseKey,
  };
});
