// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const $ = (id) => document.getElementById(id);
const native = window.sentryOverlay || null;
const CACHE_MAX = 400;
const ORG_CACHE_MAX = 200;
function boundMap(map, max) {
  while (map && map.size > max) map.delete(map.keys().next().value);
}

function createLruMap(existing) {
  const map = existing instanceof Map ? existing : new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      if (map.has(key)) map.delete(key);
      map.set(key, value);
      return this;
    },
    has(key) { return map.has(key); },
    delete(key) { return map.delete(key); },
    clear() { map.clear(); },
    get size() { return map.size; },
    keys() { return map.keys(); },
    values() { return map.values(); },
    entries() { return map.entries(); },
    [Symbol.iterator]() { return map[Symbol.iterator](); },
  };
}
const bus = typeof BroadcastChannel === "function"
  ? new BroadcastChannel("sentry-overlay-settings")
  : null;
const contactsBus = typeof BroadcastChannel === "function"
  ? new BroadcastChannel("sentry-overlay-contacts")
  : null;

const SAMPLE = [
  {
    handle: "synthpilota",
    firstSeenAt: Date.now() - 8 * 60 * 1000,
    lastSeenAt: Date.now() - 20 * 1000,
    timesSeen: 4,
  },
  {
    handle: "synthpilotb",
    firstSeenAt: Date.now() - 12 * 60 * 1000,
    lastSeenAt: Date.now() - 90 * 1000,
    timesSeen: 2,
  },
  {
    handle: "synthpilotc",
    firstSeenAt: Date.now() - 3 * 60 * 1000,
    lastSeenAt: Date.now() - 40 * 1000,
    timesSeen: 1,
  },
  {
    kind: "ship",
    handle: "DRAK_Ironclad",
    display_name: "DRAK_Ironclad",
    className: "DRAK_Ironclad",
    entityId: "900000000204",
    firstSeenAt: Date.now() - 6 * 60 * 1000,
    lastSeenAt: Date.now() - 15 * 1000,
    timesSeen: 2,
    occupants: ["synthpilota"],
    lastEvent: "crew",
  },
];

const state = {
  settings: {
    apiBase: "https://sentry.wildknightsquadron.com",
    signedIn: false,
    contactsFalloffMs: ContactModel.DEFAULT_FALLOFF_MS,
    contactsColumns: ContactModel.defaults(),
    shipColumns: ContactModel.defaults("ship"),
    contactsFilters: [],
    showUnnamedShips: false,
  },
  signedIn: false,
  readerAllowed: false,
  raw: [],
  cache: createLruMap(),
  sortKey: "last_seen",
  sortDir: "desc",
  showColumns: false,
  tab: "players",
  paneLock: "",
  uiOpen: { search: false, streams: false, feed: false, settings: false, battle: false },
  ignored: new Set(),
  pinned: new Set(),
  ctxRow: null,
  modalMode: "",
  selectedKey: "",
  orgCache: createLruMap(),
  suggestTimer: 0,
  suggestSeq: 0,
  headerSorted: false,
  // 0.1.126 quick bar session state (resets on restart).
  qb: { text: "", org: "", paused: false, frozen: { players: null, ships: null }, queued: { players: 0, ships: 0 }, target: "", pinnedOnly: false, battlePaused: false, view: "" },
};

const QB = window.SentryQuickBar || null;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

async function persist(patch) {
  if (native) {
    state.settings = await native.setSettings(patch);
  } else {
    Object.assign(state.settings, patch);
    if (bus) bus.postMessage({ type: "settings", settings: { ...state.settings } });
  }
  return state.settings;
}

function relativeTime(ms, now) {
  if (ContactModel.relativeTime) return ContactModel.relativeTime(ms, now);
  if (ms == null) return "—";
  const delta = Math.max(0, Number(now) - ms);
  if (delta < 15 * 1000) return "just now";
  if (delta < 60 * 1000) return `${Math.floor(delta / 1000)}s ago`;
  if (delta < 60 * 60 * 1000) return `${Math.floor(delta / 60000)}m ago`;
  if (delta < 24 * 60 * 60 * 1000) return `${Math.floor(delta / 3600000)}h ago`;
  return `${Math.floor(delta / 86400000)}d ago`;
}

function relSpan(ms, now) {
  const n = Number(ms);
  const text = relativeTime(Number.isFinite(n) ? n : ms, now);
  const attr = Number.isFinite(n) ? String(n) : "";
  return `<span class="rel-time" data-rel-ms="${attr}">${escapeHtml(text)}</span>`;
}

function tickRelativeTimes() {
  const now = Date.now();
  document.querySelectorAll("[data-rel-ms]").forEach((el) => {
    const ms = Number(el.getAttribute("data-rel-ms"));
    if (!Number.isFinite(ms) || ms <= 0) return;
    const text = relativeTime(ms, now);
    if (el.textContent !== text) el.textContent = text;
  });
  const menu = $("ctx-menu");
  if (menu && !menu.hidden) return;
  const falloff = Number(state.settings.contactsFalloffMs) || 0;
  if (!falloff) return;
  const keys = (kind) => visibleRows(now, kind).map((row) => ContactModel.rowKey(row)).join("|");
  const nextP = keys("players");
  const nextS = keys("ships");
  if (nextP !== state._tickKeysP || nextS !== state._tickKeysS) {
    state._tickKeysP = nextP;
    state._tickKeysS = nextS;
    renderTable();
  }
}

function formatCell(col, row, now, opts) {
  const empty = opts && Object.prototype.hasOwnProperty.call(opts, "empty") ? opts.empty : "—";
  if (col.id === "handle") return row.handle || empty;
  if (col.id === "last_seen") {
    const text = relativeTime(row.last_seen, now);
    return text === "—" ? empty : text;
  }
  if (col.id === "first_seen") {
    const text = relativeTime(row.first_seen, now);
    return text === "—" ? empty : text;
  }
  if (col.id === "enlisted") return row.enlisted || empty;
  if (col.id === "reputation") return row.reputation == null || row.reputation === "" ? empty : String(row.reputation);
  if (col.id === "times_seen") return row.times_seen == null ? empty : String(row.times_seen || 0);
  if (col.id === "party") return row.party ? "yes" : empty;
  if (col.id === "fps_weapon") return row.fpsWeapon || row.fps_weapon || empty;
  if (col.id === "status") {
    const text = row.status || ContactModel.statusLabel(row);
    return text === "—" ? empty : text;
  }
  if (col.id === "sources") {
    const text = row.sources && row.sources !== "—" ? row.sources : empty;
    return text;
  }
  if (col.id === "tags") return (row.tags || []).join(", ") || empty;
  if (col.id === "notes") {
    const text = String(row.notes || "").trim();
    if (!text) return empty;
    return text.length > 80 ? `${text.slice(0, 77)}…` : text;
  }
  if (col.id === "occupants") return (row.occupants || []).join(", ") || empty;
  if (col.id === "associatedOrgs") {
    const list = Array.isArray(row.associatedOrgs) ? row.associatedOrgs : [];
    const text = list.map((s) => String(s || "").trim()).filter(Boolean).join(", ");
    return text || empty;
  }
  // 0.1.112: a player's entityId is their geid, which is never shown.
  if (col.id === "entityId") return ((row.kind || "player") === "ship" ? (row.entityId || row.shipId) : row.shipId) || empty;
  if (col.id === "lastEvent") return row.lastEvent || empty;
  if (col.id === "display_name" && row.kind === "ship") {
    return row.shipClass || row.display_name || empty;
  }
  const value = row[col.id];
  return value == null || value === "" || value === "—" ? empty : String(value);
}

function formatHudCell(col, row, now) {
  return formatCell(col, row, now, { empty: "" });
}

function intelBits(intel) {
  const own = (intel && intel.own) || {};
  const summary = (intel && intel.summary) || {};
  const tagItems = IntelTags.combinedTags(intel);
  const tags = tagItems.map((item) => item.label);
  const notes = []
    .concat(own.notes || [])
    .concat((intel && intel.incoming && intel.incoming.notes) || [])
    .map((n) => n && n.body)
    .filter(Boolean)
    .join(" · ");
  const reputation = summary.effective_reputation != null
    ? summary.effective_reputation
    : (summary.own_reputation != null ? summary.own_reputation : summary.incoming_reputation);
  return { tags, tagItems, notes, reputation };
}

// 0.1.119 provenance chip (last source, +n) and hover with first/last source.
function provSummary(contact) {
  return window.ContactOrigin && window.ContactOrigin.provenanceSummary
    ? window.ContactOrigin.provenanceSummary(contact.provenance, Date.now())
    : { chip: "", more: 0, tip: "" };
}
function provenanceTip(contact) {
  const p = provSummary(contact);
  const old = window.ContactOrigin ? window.ContactOrigin.provenanceText(contact.sharedBy) : "";
  return p.tip || old;
}
function provenanceChipHtml(contact) {
  const p = provSummary(contact);
  if (!p.chip) return "";
  return `<span class="prov-chip${p.shared ? " prov-shared" : ""}">${escapeHtml(p.chip)}${p.more ? ` +${p.more}` : ""}</span>`;
}

// 0.1.120 Sources field: provenance chip (last source, +n), else the older source names.
function sourcesCellHtml(row) {
  if (row.provChip) return row.provChip;
  return row.sources && row.sources !== "—" ? escapeHtml(row.sources) : "";
}

// "Last seen in-game": contact reports (only while Intel sharing is
// on and signed in; the server only answers with reports this user may see).
const lastSeenReports = typeof LastSeenReports !== "undefined"
  ? LastSeenReports.create({ fetch: (handles) => (window.SentryApi && SentryApi.lastSeenLocations ? SentryApi.lastSeenLocations(handles) : {}) })
  : null;

function lastSeenGateOpen() {
  return Boolean(state.signedIn && state.settings && state.settings.intelStreamEnabled === true);
}

function lastSeenText(contact) {
  if (typeof LocationNames === "undefined" || !LocationNames.lastSeen) return contact.location || "";
  const report = contact.kind === "ship" || !lastSeenReports ? null : lastSeenReports.get(contact.handle);
  return LocationNames.lastSeen(contact, report, Date.now()).text;
}

let lastSeenTimer = null;
function scheduleLastSeenRefresh() {
  if (!lastSeenReports) return;
  lastSeenReports.setGate(lastSeenGateOpen());
  if (!lastSeenReports.isOpen() || lastSeenTimer) return;
  lastSeenTimer = setTimeout(async () => {
    lastSeenTimer = null;
    // Never look up rows known only from archived Game.logs (0.1.125 rule).
    const handles = (state.raw || [])
      .filter((c) => c && c.kind !== "ship" && c.archiveOnly !== true && c.handle)
      .sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0))
      .map((c) => c.handle);
    let changed = false;
    try { changed = await lastSeenReports.refresh(handles); } catch { changed = false; }
    if (changed) renderTable();
  }, 1500);
}

function rowFromContact(contact, brief, intel) {
  const profile = (brief && brief.profile) || {};
  const main = brief ? SentryApi.mainMembership(brief.memberships || []) : null;
  const bits = intelBits(intel);
  return {
    kind: contact.kind || "player",
    handle: contact.handle || contact.className || contact.entityId,
    entityId: contact.entityId || "",
    shipId: contact.shipId || contact.entityId || "",
    shipClass: contact.shipClassLabel || contact.classLabel || contact.shipClass || contact.className || "",
    lastEvent: contact.lastEvent || "",
    occupants: contact.occupants || [],
    senderHandle: contact.senderHandle || "",
    // 0.1.118: "shared by synthpilota, seen in global chat"
    provenance: provenanceTip(contact),
    provChip: provenanceChipHtml(contact),
    party: Boolean(contact.party),
    partyShip: Boolean(contact.partyShip),
    associatedShipId: contact.associatedShipId || "",
    associatedHandles: Array.isArray(contact.associatedHandles) ? contact.associatedHandles : [],
    fpsWeapon: contact.fpsWeapon || "",
    fps_weapon: contact.fpsWeapon || contact.fps_weapon || "",
    corpseNearby: Boolean(contact.corpseNearby),
    status: ContactModel.statusLabel(contact),
    sources: ContactModel.formatSources(contact.sources, state.settings.contactsFalloffMs, Date.now()) || "—",
    color: contact.color || "",
    display_name: profile.display_name || contact.display_name || contact.handle || contact.className || contact.entityId,
    last_seen: contact.lastSeenAt,
    first_seen: contact.firstSeenAt,
    lastSeenAt: contact.lastSeenAt,
    firstSeenAt: contact.firstSeenAt,
    times_seen: contact.timesSeen,
    main_org: (main && main.organization_sid) || contact.main_org || "",
    org_rank: (main && main.member_rank) || contact.org_rank || "",
    enlisted: profile.enlisted || "",
    enlisted_ms: ContactModel.parseDate(profile.enlisted),
    reputation: bits.reputation,
    tags: bits.tags,
    tagItems: bits.tagItems || [],
    notes: bits.notes,
    // in-game place (your log, shared or report) and the RSI profile
    // location are separate columns; the in-game one never falls back to RSI.
    ingame_location: lastSeenText(contact),
    rsi_location: (contact.kind === "ship" ? "" : profile.location) || "",
    location: lastSeenText(contact) === "unknown" ? "" : lastSeenText(contact),
    shardId: contact.shardId || "",
    title: profile.title || contact.title || "",
    avatar_url: (brief && brief.avatar_url) || profile.avatar_url || contact.avatar_url || "",
    org_avatar_url: (brief && brief.org_avatar_url) || cachedOrgAvatar((main && main.organization_sid) || contact.main_org) || contact.org_avatar_url || "",
  };
}

function cachedOrgAvatar(sid) {
  const key = String(sid || "").trim().toLowerCase();
  if (!key) return "";
  const hit = state.orgCache.get(key);
  return (hit && hit.avatarUrl) || "";
}

// 0.1.124: contacts last seen more than 20 minutes ago (Game.log history, old
// shared intel) are looked up on the history lane; live ones go first.
const HISTORY_LOOKUP_AGE_MS = 20 * 60 * 1000;
function lookupLane(contact, now = Date.now()) {
  const at = Number(contact && contact.lastSeenAt) || 0;
  return at && now - at > HISTORY_LOOKUP_AGE_MS ? "history" : "live";
}

async function orgAvatarFor(sid, lane) {
  const key = String(sid || "").trim().toLowerCase();
  if (!key) return "";
  const hit = state.orgCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.avatarUrl || "";
  let avatarUrl = "";
  try {
    const brief = await SentryApi.org(sid, lane === "history" ? { lane } : undefined);
    avatarUrl = (SentryApi.orgAvatarFromRecord && SentryApi.orgAvatarFromRecord(brief))
      || SentryApi.avatar(((brief && brief.profile) || {}).avatar_url || ((brief && brief.profile) || {}).logo || "", "")
      || "";
  } catch {
    avatarUrl = "";
  }
  if (!avatarUrl && lane !== "history") {
    try {
      const data = await SentryApi.search(sid, { type: "organization", skipCache: true, per_page: 5 });
      const hitOrg = ((data && data.results) || []).find((item) =>
        item && item.type === "organization"
        && String(item.sid || "").toLowerCase() === key
        && item.status !== "pending"
      );
      avatarUrl = SentryApi.avatar((hitOrg && hitOrg.avatar_url) || "", "") || "";
    } catch {
      avatarUrl = "";
    }
  }
  state.orgCache.set(key, { at: Date.now(), avatarUrl, dataUrl: (hit && hit.dataUrl) || "" });
  boundMap(state.orgCache, ORG_CACHE_MAX);
  const OG = window.OrgGroupAvatar;
  if (OG && OG.capCache) OG.capCache(state.orgCache, OG.CACHE_CAP);
  return avatarUrl;
}

async function enrich(contact) {
  if (state.settings && state.settings.uiFixture === true) {
    return rowFromContact(contact, null, null);
  }
  if ((contact.kind || "player") === "ship" || !contact.handle) {
    return rowFromContact(contact, null, null);
  }
  // 0.1.125: known only from archived Game.logs: no SENTRY lookup until opened.
  if (contact.archiveOnly === true) {
    const hit0 = state.cache.get(contact.handle.toLowerCase());
    return rowFromContact(contact, hit0 ? hit0.brief : null, hit0 ? hit0.intel : null);
  }
  const key = contact.handle.toLowerCase();
  const hit = state.cache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) {
    return rowFromContact(contact, hit.brief, hit.intel);
  }
  let brief = null;
  let intel = null;
  const sessionCache = state.cache;
  const lane = lookupLane(contact);
  const laneOpts = lane === "history" ? { lane } : undefined;
  try {
    brief = await SentryApi.citizen(contact.handle, laneOpts);
  } catch {
    brief = null;
  }
  if (brief && brief.profile) {
    brief.avatar_url = SentryApi.avatar(brief.profile.avatar_url || "", "") || "";
    const main = SentryApi.mainMembership(brief.memberships || []);
    const sid = main ? String(main.organization_sid || "").trim() : "";
    brief.org_avatar_url = sid ? await orgAvatarFor(sid, lane) : "";
  }
  if (state.signedIn && brief) {
    try {
      intel = await SentryApi.intel("citizen", contact.handle, laneOpts);
    } catch {
      intel = null;
    }
  }
  if (sessionCache !== state.cache) return rowFromContact(contact, null, null);
  state.cache.set(key, { at: Date.now(), brief, intel });
  boundMap(state.cache, CACHE_MAX);
  return rowFromContact(contact, brief, intel);
}

function applyTextScale() {
  const scale = clampScale(state.settings.contactsTextScale);
  document.documentElement.style.setProperty("--contacts-scale", String(scale));
}

function applyDensity() {
  const next = ["compact", "standard", "wide"].includes(state.settings.density)
    ? state.settings.density
    : "standard";
  document.body.dataset.density = next;
  document.documentElement.dataset.density = next;
}

function clampScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.min(1.6, Math.max(0.8, n));
}

function renderFalloff() {
  const select = $("falloff");
  if (!select) return;
  const current = ContactModel.clampFalloff(state.settings.contactsFalloffMs);
  select.innerHTML = ContactModel.FALLOFF.map((item) =>
    `<option value="${item.id}" ${item.id === current ? "selected" : ""}>${escapeHtml(item.label)}</option>`,
  ).join("");
}

function renderColumns() {
  const host = $("column-list");
  if (!host) return;
  const rows = ContactModel.labeled(state.settings.contactsColumns);
  host.innerHTML = rows.map((row, index) => `
    <div class="field-row" data-index="${index}">
      <label>
        <input type="checkbox" data-toggle="${escapeHtml(row.id)}" ${row.enabled ? "checked" : ""} ${row.always ? "disabled" : ""}>
        <span>${escapeHtml(row.label)}</span>
      </label>
      <div class="field-move">
        <button type="button" data-move="-1" ${index === 0 ? "disabled" : ""} title="Move up">↑</button>
        <button type="button" data-move="1" ${index === rows.length - 1 ? "disabled" : ""} title="Move down">↓</button>
      </div>
    </div>
  `).join("");
  const panel = $("columns-panel");
  if (panel) panel.hidden = !state.showColumns;
}

function needsSecondValue(op) {
  return op === "between";
}

function isMinuteOp(op) {
  return op === "within_ms" || op === "older_than_ms";
}

function renderFilters() {
  const host = $("filters");
  if (!host) return;
  const filters = ContactModel.normalizeFilters(state.settings.contactsFilters);
  if (!filters.length) {
    host.innerHTML = "";
    return;
  }
  host.innerHTML = filters.map((filter) => {
    const ops = ContactModel.opsFor(filter.field);
    const fieldOpts = ContactModel.COLUMNS.map((col) =>
      `<option value="${col.id}" ${col.id === filter.field ? "selected" : ""}>${escapeHtml(col.label)}</option>`,
    ).join("");
    const opOpts = ops.map((op) =>
      `<option value="${op.id}" ${op.id === filter.op ? "selected" : ""}>${escapeHtml(op.label)}</option>`,
    ).join("");
    const type = ContactModel.columnType(filter.field);
    const inputType = type === "date" ? "date" : (type === "number" || isMinuteOp(filter.op) ? "number" : "text");
    const second = needsSecondValue(filter.op)
      ? `<input data-value2 type="${inputType}" value="${escapeHtml(filter.value2)}" placeholder="and">`
      : "";
    return `<div class="filter-row" data-id="${escapeHtml(filter.id)}">
      <select data-field>${fieldOpts}</select>
      <select data-op>${opOpts}</select>
      <input data-value type="${inputType}" value="${escapeHtml(filter.value)}" placeholder="${isMinuteOp(filter.op) ? "minutes" : "value"}">
      ${second}
      <button type="button" data-remove class="icon-btn danger" title="Remove filter">×</button>
    </div>`;
  }).join("");
}

function associatedOrgsForShip(row) {
  const handles = Array.isArray(row && row.associatedHandles) ? row.associatedHandles : [];
  const seen = new Set();
  const out = [];
  for (const raw of handles) {
    const key = String(raw || "").trim().toLowerCase();
    if (!key) continue;
    const cached = state.cache.get(key);
    const brief = cached && cached.brief;
    const main = brief && window.SentryApi && SentryApi.mainMembership
      ? SentryApi.mainMembership(brief.memberships || [])
      : null;
    const sid = String((main && main.organization_sid) || "").trim();
    if (!sid) continue;
    const id = sid.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(sid);
  }
  return out;
}

function visibleRows(now, kind) {
  const wantShips = kind === "ships";
  const pruned = ContactModel.pruneFalloff(state.raw, state.settings.contactsFalloffMs, now)
    .filter((contact) => (wantShips ? contact.kind === "ship" : contact.kind !== "ship"))
    // 0.1.119 Data > Outputs: Players / Ships list valves.
    .filter(() => ((state.settings.listValves || {})[wantShips ? "ships" : "players"] !== false))
    // 0.1.126: one tri-state party filter (partyFilter) replaces the two checkboxes.
    .filter((contact) => (QB ? QB.partyKeeps(contact, QB.partyFilterOf(state.settings)) : true))
    .filter((contact) => {
      if (!wantShips) return true;
      if (state.settings.showUnnamedShips) return true;
      return !ContactModel.isUnnamedShip(contact);
    });
  const enriched = pruned.map((contact) => {
    const key = String(contact.handle || "").toLowerCase();
    const cached = key ? state.cache.get(key) : null;
    const row = rowFromContact(contact, cached && cached.brief, cached && cached.intel);
    if (row.kind === "ship") row.associatedOrgs = associatedOrgsForShip(row);
    return row;
  });
  const filtered = ContactModel.applyFilters(enriched, state.settings.contactsFilters, now);
  let kept = ContactModel.applyIgnore(filtered, state.ignored);
  if (!QB) return ContactModel.sortPinned(kept, state.pinned, state.sortKey, state.sortDir);
  // 0.1.126 quick bar: text / show / org filters act on the list they target.
  const target = qbContactsTarget();
  if (target === kind || (target === "players" && kind !== "ships")) {
    kept = QB.applyFilters(kept, {
      text: state.qb.text,
      show: kind === "ships" ? "all" : state.settings.contactsShow,
      org: kind === "ships" ? "" : state.qb.org,
      now,
    });
  }
  if (state.qb.pinnedOnly) kept = kept.filter((row) => state.pinned.has(ContactModel.rowKey(row)));
  const sorted = state.headerSorted
    ? ContactModel.sortPinned(kept, state.pinned, state.sortKey, state.sortDir)
    : QB.sortRows(kept, kind, kind === "ships" ? state.settings.shipsSort : state.settings.contactsSort, state.pinned, ContactModel.rowKey);
  const k = kind === "ships" ? "ships" : "players";
  if (!state.qb.paused) return sorted;
  if (!state.qb.frozen[k]) state.qb.frozen[k] = sorted.map((row) => ContactModel.rowKey(row));
  const held = QB.applyPause(sorted, state.qb.frozen[k], ContactModel.rowKey);
  state.qb.queued[k] = held.queued;
  return held.rows;
}

/* ---------------- 0.1.126 quick bar ---------------- */

function qbContactsTarget() {
  const mode = displayMode();
  if (mode === "ships") return "ships";
  if (mode === "players") return "players";
  return state.qb.target === "ships" ? "ships" : "players";
}

// v3: the bar above the Contacts list only ever shows the Contacts
// controls. Drawers/panes (Search, Data, Battle) have their own bar.
function qbView() {
  return qbContactsTarget();
}

function qbModelState() {
  const view = qbView();
  const k = view === "ships" ? "ships" : "players";
  return {
    settings: state.settings,
    session: {
      text: state.qb.text,
      org: state.qb.org,
      paused: state.qb.paused,
      queued: state.qb.queued[k] || 0,
      both: ContactModel.bothPanesVisible(displayMode()),
      pinnedOnly: state.qb.pinnedOnly,
      battlePaused: state.qb.battlePaused,
      readerAllowed: state.readerAllowed,
    },
  };
}

function renderQuickBar() {
  const bar = $("quick-bar");
  if (!bar || !QB) return;
  const view = qbView();
  const buttons = QB.buttonsFor(view, qbModelState());
  bar.dataset.view = view;
  // v4: buttons start at the left edge, then the search box grows, ⋯ stays far right.
  const textBtn = buttons.find((b) => b.type === "text");
  const pre = buttons.filter((b) => b.type !== "text" && b.id !== "more");
  const rest = buttons.filter((b) => b.id === "more");
  const preHtml = QB.html(pre);
  const restHtml = QB.html(rest);
  const preEl = $("qb-pre");
  const textEl = $("qb-text");
  const btnsEl = $("qb-btns");
  if (preEl.innerHTML !== preHtml) preEl.innerHTML = preHtml;
  if (state.qb.view !== view || Boolean(textEl.firstChild) !== Boolean(textBtn)) {
    textEl.innerHTML = textBtn ? QB.html([textBtn]) : "";
    state.qb.view = view;
  }
  textEl.hidden = !textBtn;
  if (btnsEl.innerHTML !== restHtml) btnsEl.innerHTML = restHtml;
}

function qbMenu(anchor, items) {
  const menu = $("qb-menu");
  if (!menu) return;
  state.qbMenu = QB.menuNext(state.qbMenu, { type: "anchor", id: anchor.getAttribute("data-qb") });
  if (!state.qbMenu.open) { menu.hidden = true; return; }
  menu.innerHTML = items.map((it) => `<button type="button" data-qb-item="${escapeHtml(it.id)}"${it.value != null ? ` data-qb-value="${escapeHtml(it.value)}"` : ""} class="${it.danger ? "danger" : ""}${it.on ? " is-on" : ""}">${escapeHtml(it.label)}</button>`).join("") || '<div class="muted">Nothing to pick</div>';
  menu.dataset.for = anchor.getAttribute("data-qb");
  const r = anchor.getBoundingClientRect();
  menu.hidden = false;
  menu.style.top = `${Math.round(r.bottom + 2)}px`;
  menu.style.left = `${Math.max(4, Math.min(window.innerWidth - menu.offsetWidth - 4, Math.round(r.left)))}px`;
}

function qbResetPause() {
  state.qb.frozen = { players: null, ships: null };
  state.qb.queued = { players: 0, ships: 0 };
}

async function qbClick(id, el, back) {
  const s = state.settings;
  const view = qbView();
  const step = back ? -1 : 1;
  const act = (name) => (native && native.quickbarAction ? native.quickbarAction(name) : null);
  switch (id) {
    case "target": state.qb.target = qbContactsTarget() === "ships" ? "players" : "ships"; state.qb.view = ""; break;
    case "sort": {
      const ships = view === "ships";
      const list = QB.sortsFor(view).map((x) => x.id);
      const key = ships ? "shipsSort" : "contactsSort";
      state.headerSorted = false;
      qbResetPause();
      await persist({ [key]: QB.nextIn(list, QB.sortSpec(view, s[key]).id, step) });
      break;
    }
    case "party": await persist(QB.partyPatch(QB.nextIn(QB.PARTY, QB.partyFilterOf(s), step))); break;
    case "show": await persist({ contactsShow: QB.nextIn(QB.SHOW, s.contactsShow || "all", step) }); break;
    case "org": {
      const rows = visibleRowsUnfiltered("players");
      const items = [{ id: "org-pick", value: "", label: "All orgs", on: !state.qb.org }].concat(QB.orgsIn(rows).slice(0, 30).map((o) => ({ id: "org-pick", value: o.sid, label: `${o.sid} (${o.n})`, on: state.qb.org === o.sid })));
      qbMenu(el, items);
      return;
    }
    case "stowed": await persist({ hideStowedShips: s.hideStowedShips !== true, stowRemovesShips: s.hideStowedShips !== true }); break;
    case "unnamed": await persist({ showUnnamedShips: s.showUnnamedShips !== true }); break;
    case "groupBy": {
      const tgt = qbContactsTarget();
      const cur = QB.groupByOf(s, tgt);
      if (back) {
        qbMenu(el, QB.GROUP_BY.map((g) => ({ id: "groupBy-pick", value: g, label: `Group by: ${QB.GROUP_BY_LABEL[g]}`, on: g === cur })));
        return;
      }
      await persist(QB.groupByPatch(s, tgt, QB.nextIn(QB.GROUP_BY, cur, 1)));
      break;
    }
    case "pause": state.qb.paused = !state.qb.paused; qbResetPause(); break;
    case "scope": await persist(QB.scopePatch(QB.nextIn(QB.SEARCH_SCOPES, QB.searchScopeOf(s), step))); break;
    case "recent": await persist({ searchShowRecent: s.searchShowRecent !== true }); break;
    case "fromContacts": await persist({ searchFromContacts: s.searchFromContacts !== true }); break;
    case "refresh": await act("refresh"); break;
    case "pin": await act("pin"); break;
    case "dataView": await persist({ dataViewMode: QB.nextIn(QB.DATA_VIEWS, s.dataViewMode || "all", step) }); break;
    case "onlineOnly": await persist({ sharersOnlineOnly: s.sharersOnlineOnly !== true }); break;
    case "groupOrg": await persist({ groupSharersByOrg: s.groupSharersByOrg !== true }); break;
    case "collapseAll": {
      const any = Object.values(s.dataCollapsed || {}).some((x) => x === true);
      await persist({ dataCollapsed: any ? {} : { all: true } });
      await act("refit");
      break;
    }
    case "status": openChromePanel("streams", true); break;
    case "range": await persist({ battleRange: QB.nextIn(QB.BATTLE_RANGES, s.battleRange || "fight", step) }); break;
    case "mineOnly": await persist({ battleMineOnly: s.battleMineOnly !== true }); break;
    case "battlePause": state.qb.battlePaused = !state.qb.battlePaused; await act(state.qb.battlePaused ? "battlePause" : "battleResume"); break;
    case "battleClear":
      if (window.confirm("Clear the battle timeline on this PC? SENTRY data is not touched.")) await act("battleClear");
      break;
    case "more": qbMenu(el, QB.moreItems(view, qbModelState())); return;
    default: return;
  }
  renderQuickBar();
  renderTable();
}

async function qbMenuPick(id, value) {
  const menu = $("qb-menu");
  state.qbMenu = QB.menuNext(state.qbMenu, { type: "pick" });
  if (menu) menu.hidden = true;
  if (id === "org-pick") { state.qb.org = value || ""; qbResetPause(); }
  else if (id === "groupBy-pick") await persist(QB.groupByPatch(state.settings, qbContactsTarget(), value));
  else if (id === "density") await persist({ density: QB.nextIn(QB.DENSITY, state.settings.density || "standard") });
  else if (id === "pinnedOnly") state.qb.pinnedOnly = !state.qb.pinnedOnly;
  else if (id === "columns") { if (native && native.openSettings) native.openSettings("table"); }
  else if (id === "clearParty") {
    if (native && native.clearParty) await native.clearParty();
    await loadContacts();
  }
  else if (id === "clearSession") {
    if (!window.confirm("Clear this session's contacts and feeds on this PC? SENTRY data is not touched.")) return;
    if (native && native.clearContacts) await native.clearContacts();
    else state.raw = [];
    state.cache = createLruMap();
    qbResetPause();
    await loadContacts();
  }
  applyDensity();
  renderQuickBar();
  renderTable();
}

function visibleRowsUnfiltered(kind) {
  const saved = { text: state.qb.text, org: state.qb.org };
  state.qb.text = ""; state.qb.org = "";
  try { return visibleRows(Date.now(), kind); } finally { state.qb.text = saved.text; state.qb.org = saved.org; }
}

function bindQuickBar() {
  const bar = $("quick-bar");
  if (!bar || !QB) return;
  bindGroupHeads();
  bar.addEventListener("click", (event) => {
    const el = event.target.closest("button[data-qb]");
    if (!el) return;
    event.stopPropagation();
    qbClick(el.getAttribute("data-qb"), el, false).catch(() => {});
  });
  bar.addEventListener("contextmenu", (event) => {
    const el = event.target.closest("button[data-qb]");
    if (!el || !/qb-t-cycle/.test(el.className)) return;
    event.preventDefault();
    qbClick(el.getAttribute("data-qb"), el, true).catch(() => {});
  });
  bar.addEventListener("input", (event) => {
    const el = event.target.closest("input[data-qb]");
    if (!el) return;
    state.qb.text = el.value;
    qbResetPause();
    renderTable();
  });
  const menu = $("qb-menu");
  if (menu) {
    menu.addEventListener("click", (event) => {
      const it = event.target.closest("[data-qb-item]");
      if (!it) return;
      event.stopPropagation();
      qbMenuPick(it.getAttribute("data-qb-item"), it.getAttribute("data-qb-value") || "").catch(() => {});
    });
    document.addEventListener("click", (event) => {
      const t = event.target;
      state.qbMenu = QB.menuNext(state.qbMenu, { type: "outside", inMenu: Boolean(t.closest && t.closest("#qb-menu")), onAnchor: Boolean(t.closest && t.closest("#quick-bar button[data-qb]")) });
      if (!state.qbMenu.open) menu.hidden = true;
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      state.qbMenu = QB.menuNext(state.qbMenu, { type: "esc" });
      menu.hidden = true;
    });
  }
}

function shipColumns() {
  return ContactModel.enabledColumns(state.settings.shipColumns, "ship");
}

function isClassicContacts() {
  if (window.SentryPreviewHud && typeof window.SentryPreviewHud.isClassicSurface === "function") {
    return window.SentryPreviewHud.isClassicSurface();
  }
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.get("classic") === "1") return true;
    const pane = String(q.get("pane") || "").toLowerCase();
    return pane === "ships" || pane === "players";
  } catch {
    return false;
  }
}

function isPreviewHud() {
  if (isClassicContacts()) return false;
  return Boolean(document.body && document.body.classList.contains("hud-preview"));
}

function hudInitial(row) {
  const s = String(row.kind === "ship"
    ? (row.shipClass || row.display_name || row.entityId || "?")
    : (row.handle || "?"));
  const ch = s.trim().charAt(0);
  return escapeHtml(ch ? ch.toUpperCase() : "?");
}

function shipMenuLabel(row) {
  const hull = row.shipClass || row.classLabel || row.className || row.display_name || "";
  const id = row.entityId || row.shipId || "";
  if (hull && id && String(hull) !== String(id)) return `${hull} (${id})`;
  return hull || id || "ship";
}

function reputationLookup(handle) {
  const key = String(handle || "").trim().toLowerCase();
  if (!key) return null;
  const cached = state.cache.get(key);
  if (cached && cached.intel) {
    const bits = intelBits(cached.intel);
    if (bits.reputation != null && bits.reputation !== "") return bits.reputation;
  }
  const raw = (state.raw || []).find((row) => String(row.handle || "").toLowerCase() === key && row.kind !== "ship");
  if (raw && raw.reputation != null && raw.reputation !== "") return raw.reputation;
  if (cached && cached.brief && cached.brief.reputation != null && cached.brief.reputation !== "") return cached.brief.reputation;
  return null;
}

function rowClassAndColor(row) {
  const key = ContactModel.rowKey(row);
  const pinned = state.pinned.has(key) ? " is-pinned" : "";
  const party = row.party ? " is-party" : "";
  const hostile = row.hostile ? " is-hostile" : "";
  const selected = state.selectedKey === key ? " is-selected" : "";
  const assoc = (row.associatedShipId || (row.associatedShipIds && row.associatedShipIds.length) || (row.associatedHandles && row.associatedHandles.length)) ? " is-assoc" : "";
  const colorByRep = Boolean(state.settings.colorByReputation);
  let paint = "";
  let extra = "";
  if (colorByRep) {
    const score = ContactModel.rowReputationScore(row, reputationLookup);
    const repColor = ContactModel.reputationColor(score);
    if (repColor) {
      paint = repColor;
      extra = ' data-rep="1"';
    }
  }
  if (!paint && row.color) {
    paint = row.color;
    extra = assoc ? ' data-assoc="1"' : "";
  }
  const color = paint
    ? ` style="--row-color:${escapeHtml(paint)}" data-color="1"${extra}`
    : "";
  return { key, pinned, party, hostile, selected, assoc, color };
}

function avatarMark(url, letter, kind) {
  const ch = escapeHtml(letter || "?");
  const cls = kind === "org" ? "contact-av contact-av-org" : "contact-av";
  if (!url) {
    return `<span class="${cls} is-fallback" aria-hidden="true"><span class="contact-av-letter">${ch}</span></span>`;
  }
  return `<span class="${cls}" aria-hidden="true"><img src="${escapeHtml(url)}" alt="" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('is-fallback')"><span class="contact-av-letter">${ch}</span></span>`;
}

function playerAvatarHtml(row) {
  return avatarMark(row.avatar_url, hudInitial(row), "player");
}

function orgAvatarHtml(row) {
  const sid = String(row.main_org || "").trim();
  if (!sid) return "";
  const letter = sid.charAt(0).toUpperCase() || "?";
  return avatarMark(row.org_avatar_url, letter, "org");
}

function playerOrgChip(row) {
  if (!row || row.kind === "ship") return "";
  const sid = String(row.main_org || "").trim();
  if (!sid) return "";
  return `${orgAvatarHtml(row)}<span class="hud-org-sid">${escapeHtml(sid)}</span>`;
}


// 0.1.120: org activity chips (Appearance > Show org activities). Org records are
// cached by api.js; this only remembers the activity names per SID.
const orgActs = new Map();
let orgActsTimer = 0;
function orgActivityChips(row) {
  if (!row || row.kind === "ship" || state.settings.showOrgActivities !== true || !window.OrgActivities) return "";
  const sid = String(row.main_org || "").trim().toUpperCase();
  if (!sid) return "";
  if (!orgActs.has(sid)) {
    orgActs.set(sid, null);
    if (window.SentryApi && SentryApi.org) {
      SentryApi.org(sid).then((rec) => { orgActs.set(sid, OrgActivities.fromRecord(rec)); })
        .catch(() => { orgActs.set(sid, []); })
        .finally(() => { clearTimeout(orgActsTimer); orgActsTimer = setTimeout(() => renderTable(), 250); });
    }
    return "";
  }
  return OrgActivities.chipsHtml(orgActs.get(sid) || [], { sid });
}

function playerTagChips(row) {
  if (!row || row.kind === "ship") return "";
  const items = Array.isArray(row.tagItems) && row.tagItems.length
    ? row.tagItems
    : (Array.isArray(row.tags) ? row.tags.map((label) => ({ label, kind: "own" })) : []);
  const chips = [];
  for (const item of items) {
    const label = String((item && item.label) || item || "").trim();
    if (!label) continue;
    const kind = item && item.kind ? item.kind : "own";
    const cls = (typeof IntelTags !== "undefined" && IntelTags.chipKindClass)
      ? IntelTags.chipKindClass(kind)
      : (kind === "org" ? "chip-org" : kind === "incoming" ? "chip-incoming" : "chip-own");
    chips.push(`<span class="chip contact-tag-chip ${cls}">${escapeHtml(label)}</span>`);
  }
  if (!chips.length) return "";
  return `<span class="contact-tag-run">${chips.join("")}</span>`;
}

function ctxParent(label, inner) {
  if (!inner) return "";
  return `<div class="ctx-parent">
    <button type="button" class="ctx-parent-btn">${escapeHtml(label)}</button>
    <div class="ctx-submenu">${inner}</div>
  </div>`;
}

function hudListRow(row) {
  const { key, pinned, party, hostile, selected, assoc, color } = rowClassAndColor(row);
  const handleAttr = row.kind === "ship"
    ? escapeHtml(row.occupants && row.occupants[0] ? row.occupants[0] : row.display_name)
    : escapeHtml(row.handle);
  const name = escapeHtml(row.kind === "ship"
    ? (row.shipClass || row.display_name || row.entityId || "")
    : (row.handle || ""));
  const list = row.kind === "ship" ? state.settings.shipColumns : state.settings.contactsColumns;
  const kind = row.kind === "ship" ? "ship" : "player";
  const now = Date.now();
  const subCols = ContactModel.enabledColumns(list, kind).filter((col) => !col.always && col.id !== "main_org" && col.id !== "tags");
  const subParts = [];
  for (const col of subCols) {
    if (col.id === "last_seen" || col.id === "first_seen") {
      const ms = col.id === "last_seen" ? row.last_seen : row.first_seen;
      const text = relativeTime(ms, now);
      if (!text || text === "—") continue;
      subParts.push(relSpan(ms, now));
      continue;
    }
    // 0.1.120: the source tag is the "Sources" field, in the user's field order.
    if (col.id === "sources") { const chip = sourcesCellHtml(row); if (chip) subParts.push(chip); continue; }
    const text = formatHudCell(col, row, now);
    if (!text || text === "—") continue;
    subParts.push(escapeHtml(text));
  }
  const sub = subParts.join(" - ");
  const org = row.kind === "ship" ? "" : playerOrgChip(row);
  const tags = row.kind === "ship" ? "" : playerTagChips(row);
  const loc = escapeHtml(row.location || "");
  const occ = escapeHtml((row.occupants || []).join(", "));
  const av = row.kind === "ship" ? "" : playerAvatarHtml(row);
  let dotCls = "";
  if (row.hostile && row.party) dotCls = " is-split";
  else if (row.hostile) dotCls = " is-hostile";
  else if (row.party) dotCls = " is-on";
  return `<tr class="hud-contact-row${pinned}${party}${hostile}${selected}${assoc}" data-key="${escapeHtml(key)}" data-handle="${handleAttr}" data-entity="${escapeHtml(row.entityId || "")}" data-kind="${escapeHtml(row.kind || "player")}"${color}${row.provenance ? ` title="${escapeHtml(row.provenance)}"` : ""}>
    <td>
      <div class="hud-person${row.kind === "ship" ? " no-av" : ""}">
        ${av}
        <span class="hud-id"><span class="hud-name-line"><strong>${name}</strong>${tags}<span class="hud-org">${org}</span>${orgActivityChips(row)}</span><span class="hud-sub">${sub}</span></span>
        <span class="hud-extra hud-extra-loc">${loc}</span>
        <span class="hud-extra hud-extra-occ">${occ}</span>
        <span class="hud-dot${dotCls}"></span>
      </div>
    </td>
  </tr>`;
}

function fillTable(kind, headId, bodyId, now) {
  const head = $(headId);
  const body = $(bodyId);
  if (!head || !body) return;
  const cols = kind === "ships" ? shipColumns() : ContactModel.enabledColumns(state.settings.contactsColumns);
  const rows = visibleRows(now, kind);
  const preview = isPreviewHud();
  if (preview) {
    head.innerHTML = "";
    body.innerHTML = groupedHtml(kind, rows, 1, (row) => hudListRow(row));
    return;
  }
  head.innerHTML = `<tr>${cols.map((col) => {
    const mark = state.sortKey === col.id ? (state.sortDir === "asc" ? " ▲" : " ▼") : "";
    return `<th data-sort="${escapeHtml(col.id)}">${escapeHtml(col.label)}${mark}</th>`;
  }).join("")}</tr>`;
  body.innerHTML = groupedHtml(kind, rows, cols.length, (row) => {
    const { key, pinned, party, hostile, selected, assoc, color } = rowClassAndColor(row);
    const handleAttr = row.kind === "ship"
      ? escapeHtml(row.occupants && row.occupants[0] ? row.occupants[0] : row.display_name)
      : escapeHtml(row.handle);
    return `<tr class="${(pinned + party + hostile + selected + assoc).trim()}" data-key="${escapeHtml(key)}" data-handle="${handleAttr}" data-entity="${escapeHtml(row.entityId || "")}" data-kind="${escapeHtml(row.kind || "player")}"${color}${row.provenance ? ` title="${escapeHtml(row.provenance)}"` : ""}>${colCell(row, cols, now)}</tr>`;
  });
}

const groupAvatarPending = new Set();
let groupAvatarTimer = 0;

function groupOrgAvatarHtml(g) {
  const OG = window.OrgGroupAvatar;
  const by = "org";
  if (!OG || !OG.shouldShowOrgGroupAvatar(state.settings, by)) return "";
  const sid = OG.orgSidFromGroup(g);
  if (!sid) {
    return `<span class="contact-av contact-av-org is-fallback qb-group-av" aria-hidden="true"><span class="contact-av-letter">–</span></span>`;
  }
  const dataUrl = OG.cachedDisplayUrl(state.orgCache, sid, Date.now());
  const letter = OG.letterFor(sid);
  return avatarMark(dataUrl, letter, "org").replace('class="contact-av contact-av-org"', 'class="contact-av contact-av-org qb-group-av"');
}

function ensureGroupOrgAvatars(sids) {
  const OG = window.OrgGroupAvatar;
  if (!OG || !OG.shouldShowOrgGroupAvatar(state.settings, "org")) return;
  if (state.settings && state.settings.uiFixture === true) return;
  if (!native || !native.fetchOrgAvatar) return;
  for (const sid of sids || []) {
    const key = String(sid || "").trim().toLowerCase();
    if (!key || groupAvatarPending.has(key)) continue;
    if (OG.cachedDisplayUrl(state.orgCache, sid, Date.now())) continue;
    groupAvatarPending.add(key);
    const knownUrl = cachedOrgAvatar(sid);
    const spec = knownUrl ? { sid, url: knownUrl } : { sid };
    native.fetchOrgAvatar(spec).then((res) => {
      const dataUrl = res && res.dataUrl ? res.dataUrl : "";
      const prev = state.orgCache.get(key) || { avatarUrl: (res && res.url) || knownUrl || "" };
      state.orgCache.set(key, { at: Date.now(), avatarUrl: prev.avatarUrl || (res && res.url) || "", dataUrl });
      if (OG.capCache) OG.capCache(state.orgCache, OG.CACHE_CAP);
      else boundMap(state.orgCache, ORG_CACHE_MAX);
      if (dataUrl) {
        clearTimeout(groupAvatarTimer);
        groupAvatarTimer = setTimeout(() => renderTable(), 250);
      }
    }).catch(() => {}).finally(() => groupAvatarPending.delete(key));
  }
}

/** v3 Group by: collapsible group headers with counts; sorting stays within each group. */
function groupedHtml(kind, rows, colspan, rowFn) {
  const view = kind === "ships" ? "ships" : "players";
  const by = QB ? QB.groupByOf(state.settings, view) : "none";
  if (by === "none") return rows.map(rowFn).join("");
  if (!state.qbGroupsCollapsed) state.qbGroupsCollapsed = new Set();
  const OG = window.OrgGroupAvatar;
  const groups = QB.groupRows(rows, by, { repOf: (row) => ContactModel.rowReputationScore(row, reputationLookup) });
  if (by === "org" && OG && OG.shouldShowOrgGroupAvatar(state.settings, by)) {
    const sids = OG.uniqueOrgSids(groups);
    setTimeout(() => ensureGroupOrgAvatars(sids), 0);
  }
  return groups.map((g) => {
    const key = QB.groupCollapseKey(view, by, g.id);
    const closed = state.qbGroupsCollapsed.has(key);
    const av = by === "org" ? groupOrgAvatarHtml(g) : "";
    const head = `<tr class="qb-group-head${closed ? " is-collapsed" : ""}" data-qb-group="${escapeHtml(key)}" aria-expanded="${closed ? "false" : "true"}"><td colspan="${colspan}"><span class="qb-group-caret">${closed ? "▸" : "▾"}</span> ${av}<span class="qb-group-label">${escapeHtml(g.label)}</span> <span class="qb-group-n">${g.rows.length}</span></td></tr>`;
    return head + (closed ? "" : g.rows.map(rowFn).join(""));
  }).join("");
}

function bindGroupHeads() {
  document.addEventListener("click", (event) => {
    const h = event.target.closest && event.target.closest("tr.qb-group-head");
    if (!h) return;
    event.stopPropagation();
    if (!state.qbGroupsCollapsed) state.qbGroupsCollapsed = new Set();
    const key = h.getAttribute("data-qb-group");
    if (state.qbGroupsCollapsed.has(key)) state.qbGroupsCollapsed.delete(key); else state.qbGroupsCollapsed.add(key);
    renderTable();
  }, true);
}

function displayMode() {
  if (state.paneLock === "ships" || state.paneLock === "players") return state.paneLock;
  if (isClassicContacts()) return ContactModel.contactsDisplayModeClassicOf(state.settings);
  return ContactModel.contactsDisplayModeOverlayOf(state.settings);
}

function contactsViewSelect() {
  return isClassicContacts() ? $("contacts-view") : $("hud-contacts-view");
}

function paintContactsViewControl() {
  const mode = displayMode();
  const el = contactsViewSelect();
  if (el && el.value !== mode) el.value = mode;
}

async function persistContactsDisplayMode(value) {
  if (state.paneLock) return;
  if (isClassicContacts()) {
    const contactsDisplayModeClassic = ContactModel.normalizeContactsDisplayModeClassic(value);
    await persist({ contactsDisplayModeClassic });
  } else {
    const contactsDisplayModeOverlay = ContactModel.normalizeContactsDisplayModeOverlay(value);
    await persist({ contactsDisplayModeOverlay });
  }
  paintContactsViewControl();
  renderTable();
  renderAreaIntel().catch(() => {});
}

function applyLayout() {
  const mode = displayMode();
  const panes = $("contacts-panes");
  const playersPane = document.querySelector('[data-pane="players"]');
  const shipsPane = document.querySelector('[data-pane="ships"]');
  const tabWrap = $("tab-wrap");
  const hudTabs = $("hud-tabs");
  if (panes) panes.dataset.layout = mode;
  document.body.dataset.contactsLayout = mode;
  document.body.dataset.contactsDisplay = mode;
  const brand = document.querySelector(".hud-brand strong");
  const chromeKind = $("chrome-title-kind");
  let hudTitle = "CONTACTS";
  let chromeTitle = "Contacts";
  if (mode === "ships") {
    hudTitle = "SHIPS";
    chromeTitle = "Ships";
  } else if (mode === "players") {
    hudTitle = "PLAYERS";
    chromeTitle = "Players";
  }
  if (brand) brand.textContent = hudTitle;
  if (chromeKind) chromeKind.textContent = chromeTitle;
  if (hudTabs) hudTabs.hidden = isClassicContacts();
  if (tabWrap) tabWrap.hidden = true;
  const classicViewField = document.querySelector('label.contacts-view-field[for="contacts-view"]');
  if (classicViewField) classicViewField.hidden = Boolean(state.paneLock);
  paintContactsViewControl();
  const both = ContactModel.bothPanesVisible(mode);
  const showPlayers = both || mode === "players";
  const showShips = both || mode === "ships";
  if (playersPane) playersPane.hidden = !showPlayers;
  if (shipsPane) shipsPane.hidden = !showShips;
  hideAreaIntelIfNeeded();
}

function areaIntelAllowed() {
  const surface = isClassicContacts() ? "classic" : "overlay";
  return ContactModel.areaIntelShownInLayout
    ? ContactModel.areaIntelShownInLayout(displayMode(), surface)
    : true;
}

function hideAreaIntelIfNeeded() {
  const box = $("area-intel");
  if (box && !areaIntelAllowed()) box.hidden = true;
}

let workspace;
let lastProjection = "";
let publishedAt = 0;
function refreshWorkspace(now) {
  const host = $("contact-workspace");
  if (!host || !window.ContactWorkspace || isClassicContacts()) return;
  if (!workspace) {
    host.hidden = false;
    workspace = window.ContactWorkspace.mount(host, {
      initial: state.settings.contactWorkspace,
      save: (contactWorkspace) => persist({ contactWorkspace }),
      brief: openPlayerSearch,
      reader: (scannerEnabled) => persist({ scannerEnabled }).then(paintSourceToggles),
      labels: (patch) => native.patchOverlayConfig(patch),
      subscribe: (receive) => {
        native?.onOverlayConfig?.(receive);
        native?.getOverlayConfig?.().then(receive).catch(() => {});
      },
      actions: (id, event) => {
        const key = id.replace(/^p:/, "player:").replace(/^s:/, "ship:");
        const row = document.createElement("div");
        row.dataset.key = key;
        loadActiveBattleTracks().finally(() => openCtx(event, row));
      },
      link: (handle, entityId, add, initiator) => add
        ? native.associateContact(handle, entityId, { initiator })
        : native.unmapContact({ handle, entityId }),
      use: (list) => {
        state.raw = list;
        syncFlags(list);
        renderTable();
      },
    });
  }
  const input = ContactModel.applyIgnore(ContactModel.pruneFalloff(state.raw, state.settings.contactsFalloffMs, now), state.ignored);
  const details = [];
  const contacts = input.filter((c) => {
    const ship = c.kind === "ship";
    return state.settings.listValves?.[ship ? "ships" : "players"] !== false
      && (!ship || state.settings.showUnnamedShips || !ContactModel.isUnnamedShip(c));
  }).map((c) => {
    const contact = { ...c, pinned: state.pinned.has(ContactModel.rowKey(c)),
      sourceLabel: ContactModel.formatSources(c.sources, state.settings.contactsFalloffMs, now) };
    if (!state.signedIn || c.kind === "ship" || !c.handle) return contact;
    const hit = state.cache.get(c.handle.toLowerCase());
    if (!hit) return contact;
    const memberships = (hit.brief?.memberships || []).filter((m) =>
      m && m.organization_sid && !/^(redacted|hidden)$/i.test(m.visibility) && !/^\[?(redacted|hidden|classified)\]?$/i.test(m.organization_sid));
    const main = SentryApi.mainMembership(memberships);
    const { tags, reputation } = intelBits(hit.intel);
    if (main && state.settings.showOrgActivities) orgActivityChips({ main_org: main.organization_sid });
    const detail = { handle: c.handle, tags, reputation,
      main_org: main?.organization_sid || c.main_org || "", org_rank: main?.member_rank || "",
      orgs: memberships.map((m) => m.organization_sid),
      activities: [...new Set(memberships.flatMap((m) => {
        const sid = String(m.organization_sid).toUpperCase();
        return orgActs.get(sid) || window.OrgActivities?.fromRecord(m) || [];
      }))] };
    details.push(detail);
    return { ...contact, ...detail };
  });
  workspace.refresh(contacts, { allowed: state.readerAllowed, scanner: !!state.settings.scannerEnabled });
  // A newly attached HUD can join after the last contact update.
  if (native?.publishContactDetails && state.settings.hudEnabled) {
    const serial = JSON.stringify(details);
    if (serial !== lastProjection || now - publishedAt > 5000) {
      lastProjection = serial;
      publishedAt = now;
      native.publishContactDetails(details);
    }
  }
}

function renderTable() {
  const now = Date.now();
  if (lastSeenReports) lastSeenReports.setGate(lastSeenGateOpen()); // closed gate drops report places first
  applyLayout();
  refreshWorkspace(now);
  fillTable("players", "players-head", "players-body", now);
  fillTable("ships", "ships-head", "ships-body", now);
  paintHudCount(now);
  renderQuickBar();
  scheduleLastSeenRefresh();
}

function paintHudCount(now) {
  const el = $("hud-count");
  if (!el) return;
  const ts = now || Date.now();
  const mode = displayMode();
  let n = 0;
  const both = ContactModel.bothPanesVisible(mode);
  if (mode !== "ships") n += visibleRows(ts, "players").length;
  if (both || mode === "ships") n += visibleRows(ts, "ships").length;
  el.textContent = String(Math.max(0, n)).padStart(3, "0");
}

function applyHudChrome() {
  applyDensity();
  if (window.SentryPreviewHud) window.SentryPreviewHud.apply(state.settings);
  const open = (state.uiOpen && state.uiOpen.drawer) || "";
  document.body.classList.toggle("hud-drawer-open", Boolean(open));
  const side = ["left", "right", "bottom"].includes(state.settings.drawerSide)
    ? state.settings.drawerSide
    : "right";
  document.body.dataset.drawerSide = side;
  document.querySelectorAll("[data-hud-panel]").forEach((btn) => {
    const name = btn.getAttribute("data-hud-panel");
    const on = name === "contacts" ? !open : open === name;
    btn.classList.toggle("is-on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
  paintOverlayChip();
  paintOverlayChromeButtons();
  renderQuickBar();
}

function colCell(row, cols, now) {
  return cols.map((col) => {
    if (col.id === "occupants") return `<td>${escapeHtml((row.occupants || []).join(", ") || "—")}</td>`;
    if (col.id === "entityId") return `<td>${escapeHtml(((row.kind || "player") === "ship" ? (row.entityId || row.shipId) : row.shipId) || "—")}</td>`;
    if (col.id === "lastEvent") return `<td>${escapeHtml(row.lastEvent || "—")}</td>`;
    if (col.id === "sources") return `<td class="cell-sources">${sourcesCellHtml(row) || "—"}</td>`;
    if (col.id === "display_name" && row.kind === "ship") {
      return `<td>${escapeHtml(row.shipClass || row.display_name || "—")}</td>`;
    }
    if (col.id === "handle" && row.kind !== "ship") {
      const via = row.senderHandle
        ? `<span class="stream-sender"${row.provenance ? ` title="${escapeHtml(row.provenance)}"` : ""}>via ${escapeHtml(row.senderHandle)}</span>`
        : "";
      const org = playerOrgChip(row);
      const orgHtml = org ? `<span class="contact-org-chip">${org}</span>` : "";
      const tags = playerTagChips(row);
      return `<td class="cell-handle">${playerAvatarHtml(row)}<span class="contact-name">${escapeHtml(formatCell(col, row, now))}</span>${tags}${orgHtml}${orgActivityChips(row)}${via}</td>`;
    }
    if (col.id === "tags") {
      if (row.kind === "ship") return `<td>—</td>`;
      return `<td class="cell-tags">${playerTagChips(row) || "—"}</td>`;
    }
    if (col.id === "main_org") {
      const org = playerOrgChip(row);
      return `<td class="cell-org">${org || "—"}</td>`;
    }
    if (col.id === "handle" && row.senderHandle) {
      const via = escapeHtml(row.senderHandle);
      const tip = row.provenance ? ` title="${escapeHtml(row.provenance)}"` : "";
      return `<td>${escapeHtml(formatCell(col, row, now))}<span class="stream-sender"${tip}>via ${via}</span></td>`;
    }
    if (col.id === "last_seen" || col.id === "first_seen") {
      const ms = col.id === "last_seen" ? row.last_seen : row.first_seen;
      return `<td class="cell-rel">${relSpan(ms, now)}</td>`;
    }
    return `<td>${escapeHtml(formatCell(col, row, now))}</td>`;
  }).join("");
}

// 0.1.137 (ticket 1004): the chip's three states are policy-driven so main
// and renderer cannot drift. window-policy.js is main-process code, so the
// renderer keeps a small pure mirror here and a unit test asserts the copies
// match.
function overlayChipView(state) {
  const s = state && typeof state === "object" ? state : {};
  let view;
  if (!s.enabled) {
    view = {
      state: "disabled",
      label: "Overlay: Disabled",
      ariaLabel: "Game overlay disabled",
      title: "Show the in-game overlay grid over the game (this window stays visible)",
      pressed: "false",
      classes: ["is-disabled"],
    };
  } else if (s.waiting) {
    view = {
      state: "waiting",
      label: "Waiting for Star Citizen",
      ariaLabel: "Waiting for Star Citizen. Game overlay enabled but the game window is missing or minimized.",
      title: "Waiting for the Star Citizen window. The overlay is hidden until the game is found or un-minimized (this window stays visible)",
      pressed: "true",
      classes: ["is-waiting"],
    };
  } else {
    view = {
      state: "enabled",
      label: "Overlay: Enabled",
      ariaLabel: "Game overlay enabled",
      title: "Hide the in-game overlay grid (this window stays visible)",
      pressed: "true",
      classes: ["is-enabled"],
    };
  }
  return view;
}

function overlayEnabledNow() {
  if (state.hudState && Object.prototype.hasOwnProperty.call(state.hudState, "enabled")) {
    return Boolean(state.hudState.enabled);
  }
  return Boolean(state.settings && state.settings.hudEnabled);
}

function paintOverlayChip() {
  // 0.1.138 (ticket 1071): one-line hint next to the Overlay chip when the
  // desktop hotkey cannot be trusted on this session (Linux Wayland: the X11
  // grab may not receive the combo). The Options Overlay Configuration tab
  // and --toggle-config-mode are the working alternatives (ticket 1069
  // removed the control-panel Interact chip).
  const hintEl = $("hud-overlay-hotkey-hint");
  if (hintEl) {
    const hint = String((state.hudState && state.hudState.hotkeyHint) || "");
    const show = Boolean(hint) && overlayEnabledNow() && !isClassicContacts();
    hintEl.hidden = !show;
    hintEl.textContent = show ? hint : "";
  }
  const el = $("hud-overlay-chip");
  if (!el) return;
  if (isClassicContacts()) {
    el.hidden = true;
    el.classList.remove("is-enabled", "is-disabled", "is-on");
    el.setAttribute("aria-pressed", "false");
    return;
  }
  const on = overlayEnabledNow();
  // Waiting: enabled and wanted, but the game window is missing or minimized
  // (ticket 1004). The chip keeps the enabled look with a distinct waiting
  // style; a monitor fallback is never waiting (see main.js waiting flag).
  const waiting = Boolean(state.hudState && state.hudState.enabled
    && state.hudState.waiting && !state.hudState.fallback);
  const view = overlayChipView({ enabled: on, waiting });
  el.hidden = false;
  el.classList.toggle("is-enabled", view.state === "enabled");
  el.classList.toggle("is-waiting", view.state === "waiting");
  el.classList.toggle("is-disabled", view.state === "disabled");
  el.classList.toggle("is-on", view.state !== "disabled");
  el.setAttribute("aria-pressed", view.pressed);
  el.textContent = view.label;
  el.setAttribute("title", view.title);
  el.setAttribute("aria-label", view.ariaLabel);
}

function paintSourceToggles() {
  const log = $("btn-log");
  const reader = $("btn-reader");
  if (log) {
    const on = Boolean(state.settings.gameLogEnabled);
    log.setAttribute("aria-pressed", on ? "true" : "false");
    log.classList.toggle("is-on", on);
  }
  if (reader) {
    const allowed = Boolean(state.readerAllowed);
    const on = allowed && Boolean(state.settings.scannerEnabled);
    reader.setAttribute("aria-pressed", on ? "true" : "false");
    reader.classList.toggle("is-on", on);
    reader.title = allowed ? "Name reader" : "Sign in with NAVCOM-ID to use the name reader";
  }
  const hide = $("hide-party");
  if (hide) hide.checked = QB ? QB.partyFilterOf(state.settings) === "hide" : Boolean(state.settings.hidePartyContacts);
  const partyOnly = $("party-only");
  if (partyOnly) partyOnly.checked = QB ? QB.partyFilterOf(state.settings) === "only" : Boolean(state.settings.partyOnlyContacts);
  const players = $("tab-players");
  const ships = $("tab-ships");
  if (players) players.classList.toggle("is-on", state.tab === "players");
  if (ships) ships.classList.toggle("is-on", state.tab === "ships");
  const hudPlayers = $("hud-tab-players");
  const hudShips = $("hud-tab-ships");
  if (hudPlayers) hudPlayers.classList.toggle("is-on", state.tab === "players");
  if (hudShips) hudShips.classList.toggle("is-on", state.tab === "ships");
  const open = state.uiOpen || {};
  const mark = (id, on) => {
    const el = $(id);
    if (!el) return;
    el.classList.toggle("is-on", Boolean(on));
    el.setAttribute("aria-pressed", on ? "true" : "false");
  };
  mark("btn-search", open.search);
  mark("btn-streams", open.streams);
  mark("btn-events", open.events || open.drawer === "events");
  mark("btn-feed", open.feed);
  mark("btn-settings", open.settings);
  mark("btn-battle", open.battle || open.drawer === "battle");
  mark("hud-btn-battle", open.battle || open.drawer === "battle");
  applyLayout();
  applyHudChrome();
}

function syncFlags(list) {
  const nextIgnore = new Set();
  const nextPin = new Set();
  for (const row of list || []) {
    const key = ContactModel.rowKey(row);
    if (row.ignored) nextIgnore.add(key);
    if (row.pinned) nextPin.add(key);
  }
  if (native) {
    state.ignored = nextIgnore;
    state.pinned = nextPin;
  }
}

function areaEsc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function areaShipLabel(cls, label) {
  if (label) return label; // 0.1.101: friendly name resolved in main (sc-names)
  try { return (typeof ScNames !== "undefined" && ScNames.friendly) ? ScNames.friendly(cls) : cls; } catch { return cls; }
}

// 0.1.98: local-only Area intel (nearby ships, party names/tags, route, kills).
async function renderAreaIntel() {
  const box = $("area-intel");
  if (!box) return;
  if (!areaIntelAllowed()) {
    box.hidden = true;
    return;
  }
  if (!native || !native.areaIntel) return;
  let a = null;
  try { a = await native.areaIntel(); } catch { a = null; }
  const ships = (a && a.ships) || [];
  const names = (a && a.names) || [];
  const hostile = (a && a.hostile) || [];
  const route = (a && a.route) || {};
  const party = (a && a.party) || null;
  const total = ships.length + names.length + hostile.length + (route.location || route.destination ? 1 : 0) + (party && party.active ? 1 : 0);
  box.hidden = total === 0;
  if (!total) return;
  const lines = [];
  if (party && party.active) {
    const named = Number(party.named) || 0;
    const count = Number(party.members) || 0;
    lines.push(`<div><strong>Party</strong> ${count} member${count === 1 ? "" : "s"} besides you${named && named < count ? ` (${named} named)` : ""}${party.leader ? `, leader ${areaEsc(party.leader)}` : ""}</div>`);
  }
  if (route.location || route.destination) {
    lines.push(`<div><strong>Route</strong> ${areaEsc(route.location || "?")}${route.destination ? ` → ${areaEsc(route.destination)}` : ""}</div>`);
  }
  if (ships.length) {
    const top = ships.slice(0, 12).map((r) => `${areaEsc(areaShipLabel(r.className, r.label))}${r.count > 1 ? ` ×${r.count}` : ""}`).join(", ");
    lines.push(`<div><strong>Nearby ships</strong> ${top}${ships.length > 12 ? ` (+${ships.length - 12})` : ""}</div>`);
  }
  if (names.length) {
    const list = names.slice(0, 10).map((n) => `${n.nameTag ? `[${areaEsc(n.nameTag)}] ` : ""}${areaEsc(n.displayName)}${n.action === "leader" ? " (leader)" : n.action === "out" ? " (left)" : ""}`).join(", ");
    lines.push(`<div><strong>Party names</strong> ${list}</div>`);
  }
  for (const h of hostile.slice(0, 5)) {
    const what = h.kind === "kill" ? "killed" : "damaged";
    lines.push(`<div><strong>${h.kind === "kill" ? "Kill" : "Ship destruction"}</strong> ${areaEsc(h.actor || "?")} ${what} ${areaEsc(h.target || h.vehicle || "?")}${h.weapon ? ` (${areaEsc(h.weapon)})` : ""}</div>`);
  }
  $("area-intel-body").innerHTML = lines.join("");
  $("area-intel-count").textContent = `(${total})`;
}

async function loadContacts() {
  if (native && native.listContacts) {
    state.raw = await native.listContacts();
    syncFlags(state.raw);
  } else if (!state.raw.length) {
    state.raw = SAMPLE;
  }
  await Promise.all(state.raw.map((contact) => enrich(contact)));
  renderTable();
  renderAreaIntel().catch(() => {});
}

function rawForKey(key) {
  return (state.raw || []).find((row) => ContactModel.rowKey(row) === key) || null;
}

const CORE_OVERLAY_PANELS = ["search", "streams", "events", "settings"];

function paintOverlayChromeButtons() {
  document.querySelectorAll("[data-hud-panel]").forEach((btn) => {
    const name = btn.getAttribute("data-hud-panel");
    if (CORE_OVERLAY_PANELS.includes(name)) btn.hidden = false;
  });
  const nav = $("hud-nav");
  if (nav && !isClassicContacts() && (isPreviewHud() || document.body.classList.contains("hud-preview"))) nav.hidden = false;
  const chromeNav = $("chrome-nav");
  if (chromeNav) chromeNav.hidden = false;
}

async function refreshReaderAllowed() {
  state.readerAllowed = false;
  if (!state.signedIn || !window.SentryApi) {
    paintOverlayChromeButtons();
    return;
  }
  try {
    const me = await SentryApi.me();
    if (SentryApi.readerAvailable) state.readerAllowed = Boolean(SentryApi.readerAvailable(me));
  } catch {
    state.readerAllowed = false;
  }
  paintOverlayChromeButtons();
  if (!state.readerAllowed && state.settings.scannerEnabled) {
    await persist({ scannerEnabled: false });
  }
  paintSourceToggles();
}

function sentryWebCitizenUrl(handle, apiBase) {
  const id = String(handle || "").trim();
  if (!id) return "";
  const base = String(apiBase || (state.settings && state.settings.apiBase) || "https://sentry.wildknightsquadron.com").replace(/\/+$/, "");
  return `${base}/citizens/${encodeURIComponent(id)}`;
}

function hideCtx() {
  const menu = $("ctx-menu");
  if (menu) {
    menu.hidden = true;
    menu.querySelectorAll(".ctx-parent.is-open").forEach((el) => el.classList.remove("is-open"));
  }
  document.body.classList.remove("ctx-menu-fit");
  document.body.style.removeProperty("--ctx-fit-w");
  document.body.style.removeProperty("--ctx-fit-h");
  if (native && native.unfitCtxMenu) native.unfitCtxMenu();
}

function keepAssocMenuOpen(input) {
  const parent = input && input.closest(".ctx-parent");
  if (parent) parent.classList.add("is-open");
}

function avatarUrlForHandle(handle, fallbackUrl) {
  if (fallbackUrl) return fallbackUrl;
  const key = String(handle || "").trim().toLowerCase();
  if (!key) return "";
  const cached = state.cache.get(key);
  if (cached && cached.brief) {
    return cached.brief.avatar_url || (cached.brief.profile && cached.brief.profile.avatar_url) || "";
  }
  const row = visibleRows(Date.now(), "players").find((p) => String(p.handle || "").toLowerCase() === key);
  return (row && row.avatar_url) || "";
}

function citizenAvatarHtml(handle, url) {
  const letter = String(handle || "?").trim().charAt(0).toUpperCase() || "?";
  const resolved = (window.SentryApi && SentryApi.avatar)
    ? (SentryApi.avatar(url || "", "") || "")
    : String(url || "");
  return avatarMark(resolved, letter, "player");
}

function assocPlayerButton(item, mappedSet) {
  const id = item.handle || item.id || "";
  const label = item.display_name && item.display_name !== id ? item.display_name : id;
  const avUrl = item.avatar_url || avatarUrlForHandle(id);
  const org = item.main_org || item.organization_sid || "";
  const av = citizenAvatarHtml(id, avUrl);
  const mark = mappedSet && mappedSet.has(String(id).toLowerCase()) ? " ✓" : "";
  return `<button type="button" class="ctx-sub ctx-sub-av" data-act="assoc-player" data-handle="${escapeHtml(id)}" data-avatar="${escapeHtml(avUrl || "")}" data-org="${escapeHtml(org)}" data-display="${escapeHtml(item.display_name || "")}">${av}<span>${escapeHtml(label)}${label !== id ? ` <span class="muted">${escapeHtml(id)}</span>` : ""}${mark}</span></button>`;
}

function localCitizenSuggestItems() {
  const rows = visibleRows(Date.now(), "players").filter((p) => String(p.handle || "").trim());
  rows.sort((a, b) => {
    const an = String(a.handle || "");
    const bn = String(b.handle || "");
    const aNamed = /[A-Za-z]/.test(an) ? 0 : 1;
    const bNamed = /[A-Za-z]/.test(bn) ? 0 : 1;
    if (aNamed !== bNamed) return aNamed - bNamed;
    return 0;
  });
  return rows.map((p) => ({
    handle: p.handle,
    display_name: p.display_name || p.handle,
    avatar_url: p.avatar_url || avatarUrlForHandle(p.handle),
    main_org: p.main_org || "",
  }));
}

function activePlayerSuggestHtml(mappedHandles) {
  const mappedSet = new Set((mappedHandles || []).map((h) => String(h || "").toLowerCase()));
  const local = localCitizenSuggestItems();
  if (!local.length) return `<p class="hint ctx-empty">No active players</p>`;
  return local.map((item) => assocPlayerButton(item, mappedSet)).join("");
}

function renderCitizenSuggest(host, items) {
  if (!host) return;
  if (!items || !items.length) {
    host.innerHTML = `<p class="hint ctx-empty">No citizens</p>`;
    return;
  }
  host.innerHTML = items.map(assocPlayerButton).join("");
}

async function runCitizenSuggest(input) {
  const q = String(input && input.value || "").trim();
  const host = input && input.parentElement && input.parentElement.querySelector("[data-assoc-suggest]");
  if (!host) return;
  keepAssocMenuOpen(input);
  window.clearTimeout(state.suggestTimer);
  if (q.length < 2) {
    const row = state.ctxRow;
    const mapped = row && Array.isArray(row.associatedHandles) ? row.associatedHandles : [];
    host.innerHTML = activePlayerSuggestHtml(mapped);
    return;
  }
  const token = ++state.suggestSeq;
  state.suggestTimer = window.setTimeout(async () => {
    try {
      const data = await SentryApi.search(q, { type: "citizen", skipCache: true, per_page: 20 });
      if (token !== state.suggestSeq) return;
      const ranked = ContactModel.rankCitizenSearch((data && data.results) || [], q, 10).map((item) => ({
        ...item,
        avatar_url: item.avatar_url || avatarUrlForHandle(item.handle || item.id),
      }));
      renderCitizenSuggest(host, ranked);
    } catch {
      if (token !== state.suggestSeq) return;
      host.innerHTML = `<p class="hint ctx-empty">No citizens</p>`;
    }
  }, 250);
}

function colorPickerHtml(raw, isShip) {
  const associated = isShip
    ? (Array.isArray(raw.associatedHandles) && raw.associatedHandles.length)
    : Boolean(raw.associatedShipId || (raw.associatedShipIds && raw.associatedShipIds.length));
  if (!associated) return "";
  const swatches = (ContactModel.ASSOC_SWATCHES || []).map((c) =>
    `<button type="button" class="ctx-swatch" data-act="assoc-color" data-color="${escapeHtml(c)}" style="background:${escapeHtml(c)}" title="${escapeHtml(c)}"></button>`
  ).join("");
  return ctxParent("Association color", `<div class="ctx-swatches">${swatches}</div>`);
}

function associateMenu(raw, isShip) {
  const now = Date.now();
  if (isShip) {
    const mapped = Array.isArray(raw.associatedHandles) ? raw.associatedHandles : [];
    const search = `<div class="ctx-search-wrap">
      <input type="text" class="ctx-search" data-assoc-search placeholder="Search citizen…" autocomplete="off" spellcheck="false">
      <div class="ctx-suggest" data-assoc-suggest>${activePlayerSuggestHtml(mapped)}</div>
    </div>`;
    const assocInner = search;
    const unmapItems = mapped.map((h) =>
      `<button type="button" class="ctx-sub" data-act="unmap-handle" data-handle="${escapeHtml(h)}">${escapeHtml(h)}</button>`
    ).join("");
    const unmapAll = mapped.length
      ? `<button type="button" data-act="unmap-all">Unmap all</button>`
      : "";
    const unmapInner = mapped.length ? `${unmapItems}${unmapAll}` : "";
    const party = `<button type="button" data-act="party-ship">${raw.partyShip ? "Clear party ship" : "Party ship"}</button>`;
    const hostile = `<button type="button" data-act="hostile">${raw.hostile ? "Clear hostile" : "Hostile"}</button>`;
    return `
      ${ctxParent("Associate with Player", assocInner)}
      ${ctxParent("Unmap", unmapInner)}
      ${colorPickerHtml(raw, true)}
      ${party}
      ${hostile}
    `;
  }
  const ships = visibleRows(now, "ships").slice().sort((a, b) => {
    const an = ContactModel.isUnnamedShip && ContactModel.isUnnamedShip(a) ? 1 : 0;
    const bn = ContactModel.isUnnamedShip && ContactModel.isUnnamedShip(b) ? 1 : 0;
    return an - bn;
  }).slice(0, 12);
  const mappedIds = Array.isArray(raw.associatedShipIds) && raw.associatedShipIds.length
    ? raw.associatedShipIds.map((id) => String(id))
    : (raw.associatedShipId ? [String(raw.associatedShipId)] : []);
  const mappedSet = new Set(mappedIds);
  const add = ships.map((s) => {
    const id = s.entityId || s.shipId || "";
    const mark = mappedSet.has(String(id)) ? " ✓" : "";
    return `<button type="button" class="ctx-sub" data-act="assoc-ship" data-entity="${escapeHtml(id)}">${escapeHtml(shipMenuLabel(s))}${mark}</button>`;
  }).join("");
  const shipById = new Map(ships.map((s) => [String(s.entityId || s.shipId || ""), s]));
  const unmapItems = mappedIds.map((id) => {
    const s = shipById.get(String(id));
    const label = s ? shipMenuLabel(s) : id;
    return `<button type="button" class="ctx-sub" data-act="unmap-handle" data-handle="${escapeHtml(raw.handle || "")}" data-entity="${escapeHtml(id)}">Unmap ship: ${escapeHtml(label)}</button>`;
  }).join("");
  const unmapAll = mappedIds.length
    ? `<button type="button" data-act="unmap-all">Unmap all</button>`
    : "";
  const unmapInner = mappedIds.length ? `${unmapItems}${unmapAll}` : "";
  const hostile = `<button type="button" data-act="hostile">${raw.hostile ? "Clear hostile" : "Hostile"}</button>`;
  return `
    ${ctxParent("Associate with ship", add)}
    ${ctxParent("Unmap", unmapInner)}
    ${colorPickerHtml(raw, false)}
    ${hostile}
  `;
}

let battleTrackCache = { at: 0, active: [] };

async function loadActiveBattleTracks() {
  if (!state.signedIn || !window.SentryApi || !SentryApi.listBattleTracks) return [];
  if (Date.now() - battleTrackCache.at < 4000) return battleTrackCache.active;
  try {
    const data = await SentryApi.listBattleTracks();
    const rows = (data && (data.tracks || data.battle_tracks || data.items)) || (Array.isArray(data) ? data : []);
    const part = (window.SentryBattleTrack && SentryBattleTrack.partitionTracks)
      ? SentryBattleTrack.partitionTracks(rows, Date.now())
      : { active: rows.filter((r) => r && r.live) };
    battleTrackCache = { at: Date.now(), active: part.active || [] };
  } catch {
    battleTrackCache = { at: Date.now(), active: [] };
  }
  return battleTrackCache.active;
}

function battleMenuHtml(raw) {
  const tracks = battleTrackCache.active || [];
  const trackBtns = (act) => tracks.map((t) => {
    const id = t.public_id || "";
    const label = (t.location ? `${t.location} · ${id}` : id) || "Battle";
    return `<button type="button" class="ctx-sub" data-act="${act}" data-id="${escapeHtml(id)}">${escapeHtml(label)}</button>`;
  }).join("");
  const start = (side) => `<button type="button" data-act="battle-start" data-side="${side}">Start Battle Track…</button>`;
  return ctxParent("Add as friendly", `${trackBtns("battle-add-friendly")}${start("friendly")}`)
    + ctxParent("Add as enemy", `${trackBtns("battle-add-enemy")}${start("enemy")}`);
}

function contactBattleAdd(row, side) {
  const s = side === "friendly" ? "friendly" : (side === "enemy" ? "enemy" : "");
  if (!s) return null;
  if (window.SentryBattleTrack && SentryBattleTrack.addPayloadFromContact) {
    return SentryBattleTrack.addPayloadFromContact(row, s);
  }
  if ((row.kind || "player") === "ship") {
    return { kind: "ship", side: s, name: row.shipClass || row.display_name || row.entityId || "Ship" };
  }
  return { kind: "player", side: s, handle: row.handle || "" };
}

function openCtx(event, rowEl) {
  const key = rowEl.getAttribute("data-key");
  const raw = rawForKey(key);
  if (!raw) return;
  state.ctxRow = raw;
  const menu = $("ctx-menu");
  if (!menu) return;
  const pinned = state.pinned.has(key);
  const isShip = (raw.kind || "player") === "ship";
  const noteBtn = state.signedIn && !isShip
    ? `<button type="button" data-act="note">Make Note</button>`
    : "";
  const searchBtn = !isShip
    ? `<button type="button" data-act="search">Open in SENTRY Search</button>`
    : "";
  const webHandle = String(raw.handle || "").trim();
  const webBtns = !isShip && webHandle
    ? `<button type="button" data-act="web">Open in SENTRY-Web</button>
    <button type="button" data-act="copy-web">Copy Link for SENTRY-Web Profile</button>`
    : "";
  const unnamedBtn = isShip
    ? `<button type="button" data-act="unnamed">${state.settings.showUnnamedShips ? "Hide unnamed ships" : "Show unnamed ships"}</button>`
    : "";
  const assocBtns = associateMenu(raw, isShip);
  const battleBtns = battleMenuHtml(raw);
  menu.innerHTML = `
    ${searchBtn}
    ${webBtns}
    ${unnamedBtn}
    ${assocBtns}
    ${battleBtns}
    <button type="button" data-act="ignore">Ignore</button>
    <button type="button" data-act="false-positive">False positive</button>
    <button type="button" data-act="pin">${pinned ? "Unpin" : "Pin"}</button>
    ${noteBtn}
    <button type="button" data-act="debug">Add debug notes</button>
  `;
  menu.hidden = false;
  void placeCtxMenu(menu, event.clientX, event.clientY);
}

async function placeCtxMenu(menu, clientX, clientY) {
  if (!menu) return;
  const pad = 8;
  menu.classList.remove("ctx-flip");
  menu.style.maxHeight = "";
  menu.style.maxWidth = "";
  menu.style.overflow = "visible";
  menu.style.overflowX = "visible";
  menu.style.overflowY = "visible";
  let x = Number(clientX) || 0;
  let y = Number(clientY) || 0;
  if (x < pad) x = pad;
  if (y < pad) y = pad;
  menu.style.left = `${Math.round(x)}px`;
  menu.style.top = `${Math.round(y)}px`;
  const rect = menu.getBoundingClientRect();
  const app = document.querySelector(".app");
  const appBox = app ? app.getBoundingClientRect() : { width: window.innerWidth, height: window.innerHeight };
  if (native && native.fitCtxMenu) {
    document.body.style.setProperty("--ctx-fit-w", `${Math.round(appBox.width)}px`);
    document.body.style.setProperty("--ctx-fit-h", `${Math.round(appBox.height)}px`);
    document.body.classList.add("ctx-menu-fit");
    const fit = await native.fitCtxMenu({
      menu: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      submenu: { width: 280, height: 320 },
    });
    const dx = Number(fit && fit.padLeft) || 0;
    const dy = Number(fit && fit.padTop) || 0;
    if (dx || dy) {
      menu.style.left = `${Math.round(rect.left + dx)}px`;
      menu.style.top = `${Math.round(rect.top + dy)}px`;
    }
  }
  layoutCtxFlyouts(menu);
}

function layoutCtxFlyouts(menu) {
  if (!menu) return;
  const pad = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  menu.querySelectorAll(".ctx-parent").forEach((parent) => {
    const sub = parent.querySelector(":scope > .ctx-submenu");
    if (!sub) return;
    parent.classList.remove("ctx-sub-left", "ctx-sub-up");
    const open = parent.classList.contains("is-open");
    parent.classList.add("is-open");
    sub.style.maxHeight = "";
    sub.style.top = "";
    const pr = parent.getBoundingClientRect();
    const sr = sub.getBoundingClientRect();
    const need = Math.max(sr.width || 200, 160);
    const spaceRight = vw - pad - pr.right;
    const spaceLeft = pr.left - pad;
    if (need > spaceRight && spaceLeft >= spaceRight) {
      parent.classList.add("ctx-sub-left");
    }
    let box = sub.getBoundingClientRect();
    if (box.left < pad) {
      const shift = pad - box.left;
      const menuBox = menu.getBoundingClientRect();
      menu.style.left = `${Math.min(vw - pad - menuBox.width, menuBox.left + shift)}px`;
    }
    box = sub.getBoundingClientRect();
    if (box.right > vw - pad) {
      const shift = box.right - (vw - pad);
      const menuBox = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(pad, menuBox.left - shift)}px`;
    }
    box = sub.getBoundingClientRect();
    if (box.bottom > vh - pad) parent.classList.add("ctx-sub-up");
    box = sub.getBoundingClientRect();
    if (box.top < pad) parent.classList.remove("ctx-sub-up");
    const maxH = Math.max(80, vh - pad * 2);
    if (sub.scrollHeight > maxH) {
      sub.style.maxHeight = `${maxH}px`;
      const pr2 = parent.getBoundingClientRect();
      sub.style.top = `${Math.max(pad, pad - pr2.top)}px`;
    }
    if (!open) parent.classList.remove("is-open");
  });
}

function closeModal() {
  const modal = $("ctx-modal");
  if (modal) modal.hidden = true;
  state.modalMode = "";
  const text = $("ctx-modal-text");
  if (text) text.value = "";
}

function openModal(mode) {
  const modal = $("ctx-modal");
  const title = $("ctx-modal-title");
  const hint = $("ctx-modal-hint");
  const text = $("ctx-modal-text");
  if (!modal || !state.ctxRow) return;
  state.modalMode = mode;
  if (mode === "note") {
    title.textContent = "Make Note";
    hint.textContent = `SENTRY intel note for ${state.ctxRow.handle || "this contact"}.`;
    const shareWrap = $("ctx-share-wrap");
    if (shareWrap) {
      shareWrap.hidden = false;
      if (window.SentryDissemination && SentryDissemination.bindShareField && shareWrap.getAttribute("data-share-bound") !== "1") {
        const api = SentryDissemination.apiFromSentry ? SentryDissemination.apiFromSentry() : null;
        if (api) {
          shareWrap.setAttribute("data-share-bound", "1");
          SentryDissemination.bindShareField(shareWrap, { api, group: "share" });
        }
      }
    }
  } else if (mode === "assoc-handle") {
    title.textContent = "Associate with Player";
    hint.textContent = "Type an RSI handle to map onto this ship.";
    const shareWrap = $("ctx-share-wrap");
    if (shareWrap) shareWrap.hidden = true;
  } else {
    title.textContent = "Add debug notes";
    hint.textContent = "Feedback is packed with matching Game.log lines and reader crops, then uploaded with Game.log.";
    const shareWrap = $("ctx-share-wrap");
    if (shareWrap) shareWrap.hidden = true;
  }
  if (text) text.value = "";
  modal.hidden = false;
  if (text) text.focus();
}

async function runCtx(act, btn) {
  const row = state.ctxRow;
  hideCtx();
  if (!row) return;
  if (act === "ignore") {
    const key = ContactModel.rowKey(row);
    state.ignored.add(key);
    if (native && native.ignoreContact) await native.ignoreContact(row);
    renderTable();
    return;
  }
  if (act === "false-positive") {
    const key = ContactModel.rowKey(row);
    state.ignored.add(key);
    let payload = null;
    if (native && native.falsePositiveContact) {
      payload = await native.falsePositiveContact(row);
    } else if (native && native.ignoreContact) {
      await native.ignoreContact(row);
    }
    if (contactsBus) contactsBus.postMessage({ type: "false-positive", handle: row.handle, entityId: row.entityId });
    if (state.signedIn && window.SentryApi && SentryApi.reportFalsePositive) {
      SentryApi.reportFalsePositive(payload || {
        kind: row.kind || "player",
        entity_id: row.entityId || row.shipId || "",
        claimed_handle: row.handle || "",
        evidence: {
          entityType: row.kind || "player",
          handle: row.handle || "",
          entityId: row.entityId || "",
          shipClass: row.shipClass || "",
          lastSeenAt: row.lastSeenAt || row.last_seen || 0,
          firstSeenAt: row.firstSeenAt || row.first_seen || 0,
          shown: true,
          hidden: false,
          party: Boolean(row.party),
          local: false,
        },
      }).catch(() => {});
    }
    renderTable();
    return;
  }
  if (act === "pin") {
    const key = ContactModel.rowKey(row);
    if (state.pinned.has(key)) state.pinned.delete(key);
    else state.pinned.add(key);
    if (native && native.pinContact) {
      const result = await native.pinContact(row);
      if (result && result.pinned) state.pinned.add(key);
      else if (result) state.pinned.delete(key);
    }
    renderTable();
    return;
  }
  if (act === "search") {
    openPlayerSearch(row.handle);
    return;
  }
  if (act === "web") {
    const url = sentryWebCitizenUrl(row.handle, state.settings.apiBase);
    if (!url) return;
    if (native && native.openExternal) native.openExternal(url);
    else if (typeof window !== "undefined") window.open(url, "_blank", "noopener");
    return;
  }
  if (act === "copy-web") {
    const url = sentryWebCitizenUrl(row.handle, state.settings.apiBase);
    if (!url) return;
    if (native && native.clipboardWriteText) native.clipboardWriteText(url);
    else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url);
    return;
  }
  if (act === "unnamed") {
    await persist({ showUnnamedShips: !Boolean(state.settings.showUnnamedShips) });
    renderTable();
    return;
  }
  if (act === "assoc-player") {
    const handle = (btn && btn.getAttribute("data-handle")) || "";
    const extra = { ...citizenAssocExtra(btn), initiator: "ship" };
    seedMappedCitizen(handle, extra);
    if (native && native.associateContact) await native.associateContact(handle, row.entityId || row.shipId, extra);
    renderTable();
    return;
  }
  if (act === "assoc-ship") {
    const entityId = (btn && btn.getAttribute("data-entity")) || "";
    if (native && native.associateContact) await native.associateContact(row.handle, entityId, { initiator: "player" });
    renderTable();
    return;
  }
  if (act === "assoc-type") {
    openModal("assoc-handle");
    return;
  }
  if (act === "assoc-color") {
    const color = (btn && btn.getAttribute("data-color")) || "";
    const entityId = (row.kind || "player") === "ship"
      ? (row.entityId || row.shipId || "")
      : (row.associatedShipId || "");
    if (native && native.setAssocColor) await native.setAssocColor({ entityId, color, handle: row.handle || "" });
    renderTable();
    return;
  }
  if (act === "unmap-handle") {
    const handle = (btn && btn.getAttribute("data-handle")) || row.handle;
    const entityId = (btn && btn.getAttribute("data-entity")) || ((row.kind || "player") === "ship" ? (row.entityId || row.shipId || "") : "");
    if (native && native.unmapContact) await native.unmapContact({ handle, entityId });
    renderTable();
    return;
  }
  if (act === "unmap-all") {
    if ((row.kind || "player") === "ship") {
      if (native && native.unmapContact) await native.unmapContact({ all: true, entityId: row.entityId || row.shipId });
    } else if (native && native.unmapContact) {
      await native.unmapContact({ all: true, handle: row.handle });
    }
    renderTable();
    return;
  }
  if (act === "party-ship") {
    if (native && native.togglePartyShip) await native.togglePartyShip({ entityId: row.entityId || row.shipId });
    renderTable();
    return;
  }
  if (act === "hostile") {
    if (native && native.toggleHostile) {
      await native.toggleHostile({
        handle: row.handle || "",
        entityId: row.entityId || row.shipId || row.associatedShipId || "",
      });
    }
    renderTable();
    return;
  }
  if (act === "note") openModal("note");
  if (act === "debug") openModal("debug");
  if (act === "battle-add-friendly" || act === "battle-add-enemy") {
    const side = act === "battle-add-friendly" ? "friendly" : "enemy";
    const id = (btn && btn.getAttribute("data-id")) || "";
    const payload = contactBattleAdd(row, side);
    if (id && payload && native && native.openBattleTrack) native.openBattleTrack({ view: id, add: payload });
    return;
  }
  if (act === "battle-start") {
    const side = (btn && btn.getAttribute("data-side")) === "friendly" ? "friendly" : "enemy";
    const payload = contactBattleAdd(row, side);
    if (payload && native && native.openBattleTrack) native.openBattleTrack({ start: true, add: payload });
  }
}


function citizenAssocExtra(btn) {
  if (!btn || !btn.getAttribute) return {};
  return {
    avatar_url: btn.getAttribute("data-avatar") || "",
    display_name: btn.getAttribute("data-display") || "",
    main_org: btn.getAttribute("data-org") || "",
  };
}

function seedMappedCitizen(handle, extra) {
  const key = String(handle || "").trim().toLowerCase();
  if (!key) return;
  extra = extra || {};
  const prev = state.cache.get(key);
  const avatar = extra.avatar_url || (prev && prev.brief && prev.brief.avatar_url) || "";
  const display = extra.display_name || (prev && prev.brief && prev.brief.profile && prev.brief.profile.display_name) || handle;
  const org = extra.main_org || "";
  const brief = {
    ...((prev && prev.brief) || {}),
    handle,
    avatar_url: (window.SentryApi && SentryApi.avatar ? (SentryApi.avatar(avatar, "") || avatar) : avatar),
    profile: {
      ...(((prev && prev.brief && prev.brief.profile) || {})),
      display_name: display,
      avatar_url: avatar,
    },
    memberships: org
      ? [{ organization_sid: org, rank: "Main" }]
      : (((prev && prev.brief && prev.brief.memberships) || [])),
  };
  state.cache.set(key, { at: Date.now(), brief, intel: prev && prev.intel });
  boundMap(state.cache, CACHE_MAX);
}

function openPlayerSearch(handle) {
  const id = String(handle || "").trim();
  if (!id) return;
  if (native && native.openContactBrief) native.openContactBrief(id);
  else if (contactsBus) contactsBus.postMessage({ type: "open-brief", handle: id });
}

async function submitModal(event) {
  event.preventDefault();
  const text = ($("ctx-modal-text") && $("ctx-modal-text").value || "").trim();
  const row = state.ctxRow;
  if (!text || !row) {
    closeModal();
    return;
  }
  if (state.modalMode === "note") {
    try {
      const shares = (window.SentryDissemination && SentryDissemination.collectChips)
        ? SentryDissemination.collectChips($("ctx-share-wrap") || document, "share")
        : [];
      await SentryApi.addNote("citizen", row.handle, text, { shares });
    } catch (err) {
      window.alert(err && err.message ? err.message : "Could not save note");
      return;
    }
  } else if (state.modalMode === "assoc-handle") {
    if (native && native.associateContact) await native.associateContact(text, row.entityId || row.shipId, { initiator: "ship" });
    renderTable();
  } else if (state.modalMode === "debug") {
    const payload = {
      kind: row.kind || "player",
      handle: row.handle || "",
      entityId: row.entityId || row.shipId || "",
      shipClass: row.shipClass || row.className || "",
      display_name: row.display_name || "",
      feedback: text,
    };
    if (native && native.addContactDebug) await native.addContactDebug(payload);
  }
  closeModal();
}

async function applySettings(next) {
  if (!next || typeof next !== "object") return;
  const signedWas = Boolean(state.settings.signedIn || state.signedIn);
  state.settings = next;
  workspace?.sync(next.contactWorkspace);
  const signedNow = Boolean(next.signedIn);
  if (signedNow !== signedWas) {
    if (window.SentryApi && SentryApi.applySettings) SentryApi.applySettings(next);
    state.signedIn = signedNow;
    state.cache = createLruMap();
    state.orgCache = createLruMap();
    orgActs.clear();
    await refreshReaderAllowed();
  }
  if (window.SentryApi && SentryApi.applySettings) SentryApi.applySettings(next);
  applyTextScale();
  applyHudChrome();
  paintSourceToggles();
  renderFalloff();
  renderColumns();
  renderFilters();
  await loadContacts();
}

function renderUpdate(update) {
  state.lastUpdate = update || state.lastUpdate;
  const current = state.lastUpdate || {};
  const banner = $("update-banner");
  const text = $("update-text");
  const apply = $("btn-apply-update");
  if (!banner) return;
  const muted = Boolean(state.settings.muteUpdateNotifications);
  const ready = Boolean(current.available);
  const mode = current.updateMode || (current.available && current.available.mode) || "";
  const applySupported = current.applySupported !== false && mode === "apply";
  banner.hidden = true;
  if (apply) apply.hidden = true;
  if (!ready || muted) return;
  banner.hidden = false;
  if (!text) return;
  if (current.verifying) {
    text.textContent = `Verifying ${current.available.version}…`;
  } else if (current.downloaded && applySupported) {
    text.textContent = `Version ${current.available.version} is ready.`;
    if (apply) {
      apply.hidden = false;
      apply.textContent = "Install and restart";
    }
  } else if (current.downloading || (current.progress > 0 && current.progress < 1)) {
    text.textContent = `Downloading ${current.available.version}… ${Math.round((current.progress || 0) * 100)}%`;
  } else {
    text.textContent = (current.available && current.available.notice)
      || `Version ${current.available.version} is available.`;
    if (current.available && current.available.downgrade) {
      // Testing -> Stable offered a lower version: explicit confirm only.
      if (apply) {
        // Accepted: the confirmed version runs the normal verified path;
        // the button offers that mode's install action, never the website
        // page and never a re-confirm.
        apply.hidden = false;
        apply.textContent = current.available.downgradeAccepted ? "Install downgrade" : "Confirm downgrade";
      }
    } else if (apply && mode === "download" && current.available && (current.available.downloadUrl || current.available.url)) {
      apply.hidden = false;
      apply.textContent = "Open download";
    }
  }
}

function bindUi() {
  const openChromePanel = (name, fromHud) => {
    if (name === "contacts") {
      if (native && native.closeHudDrawer) native.closeHudDrawer();
      return;
    }
    if (name === "search" && native && native.openSearch) native.openSearch();
    if (name === "streams" && native && native.openIntelStreams) native.openIntelStreams();
    if (name === "events" && native && native.openNarrative) native.openNarrative();
    if (name === "feed" && native && native.openFeed) native.openFeed();
    if (name === "settings" && native && native.openSettings) native.openSettings("appearance");
    if (name === "battle" && native && native.openBattleTrack) native.openBattleTrack();
  };
  if ($("hud-nav")) {
    $("hud-nav").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-hud-panel]");
      if (!btn) return;
      openChromePanel(btn.getAttribute("data-hud-panel"), true);
    });
  }
  if ($("hud-btn-close")) {
    $("hud-btn-close").addEventListener("click", () => {
      if (native && native.closeContacts) native.closeContacts();
      else window.close();
    });
  }
  if ($("btn-log")) $("btn-log").addEventListener("click", () => persist({ gameLogEnabled: !state.settings.gameLogEnabled }).then(paintSourceToggles));
  if ($("btn-reader")) $("btn-reader").addEventListener("click", async () => {
    if (!state.readerAllowed) {
      paintSourceToggles();
      return;
    }
    await persist({ scannerEnabled: !state.settings.scannerEnabled });
    paintSourceToggles();
  });
  const setTab = (tab) => { state.tab = tab; paintSourceToggles(); renderTable(); };
  if ($("tab-players")) $("tab-players").addEventListener("click", () => setTab("players"));
  if ($("tab-ships")) $("tab-ships").addEventListener("click", () => setTab("ships"));
  if ($("hud-tab-players")) $("hud-tab-players").addEventListener("click", () => setTab("players"));
  if ($("hud-tab-ships")) $("hud-tab-ships").addEventListener("click", () => setTab("ships"));
  const viewSelect = contactsViewSelect();
  if (viewSelect) {
    viewSelect.addEventListener("change", (event) => persistContactsDisplayMode(event.target.value));
  }
  if ($("hide-party")) $("hide-party").addEventListener("change", (event) => persist(QB ? QB.partyPatch(event.target.checked ? "hide" : "all") : { hidePartyContacts: event.target.checked }).then(renderTable));
  if ($("party-only")) $("party-only").addEventListener("change", (event) => persist(QB ? QB.partyPatch(event.target.checked ? "only" : "all") : { partyOnlyContacts: event.target.checked }).then(renderTable));
  if ($("chrome-nav")) {
    $("chrome-nav").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-hud-panel]");
      if (!btn) return;
      const name = btn.getAttribute("data-hud-panel");
      if (name === "settings" && !(native && native.openSettings)) {
        const url = "settings.html?tab=contacts#contacts";
        const features = "width=560,height=640";
        const opener = window.opener && !window.opener.closed ? window.opener : window;
        const win = opener.open(url, "sentry-overlay-settings", features);
        if (win) win.focus();
        if (bus) setTimeout(() => bus.postMessage({ type: "settings", settings: { ...state.settings } }), 80);
        return;
      }
      openChromePanel(name, false);
    });
  }
  const toggleGameOverlay = () => {
    const next = !overlayEnabledNow();
    return persist({ hudEnabled: next }).then((settings) => {
      state.settings = settings;
      if (state.hudState) state.hudState = { ...state.hudState, enabled: Boolean(settings.hudEnabled) };
      paintOverlayChip();
      applyHudChrome();
    });
  };
  if ($("hud-overlay-chip") && !isClassicContacts()) {
    $("hud-overlay-chip").addEventListener("click", toggleGameOverlay);
  }
  $("btn-close").addEventListener("click", () => {
    if (native && native.closeContacts) native.closeContacts();
    else window.close();
  });
  if ($("falloff")) $("falloff").addEventListener("change", async (event) => {
    await persist({ contactsFalloffMs: Number(event.target.value) });
    renderTable();
  });
  if ($("btn-toggle-cols")) $("btn-toggle-cols").addEventListener("click", () => {
    state.showColumns = !state.showColumns;
    renderColumns();
  });
  if ($("btn-reset-cols")) $("btn-reset-cols").addEventListener("click", async () => {
    await persist({ contactsColumns: ContactModel.defaults() });
    renderColumns();
    renderTable();
  });
  if ($("column-list")) $("column-list").addEventListener("click", async (event) => {
    const move = event.target.closest("[data-move]");
    if (!move) return;
    const row = event.target.closest(".field-row");
    const index = Number(row.dataset.index);
    const next = ContactModel.move(state.settings.contactsColumns, index, Number(move.dataset.move));
    await persist({ contactsColumns: next });
    renderColumns();
    renderTable();
  });
  if ($("column-list")) $("column-list").addEventListener("change", async (event) => {
    const box = event.target.closest("[data-toggle]");
    if (!box) return;
    const id = box.getAttribute("data-toggle");
    const next = ContactModel.normalize(state.settings.contactsColumns).map((item) => (
      item.id === id ? { ...item, enabled: box.checked } : item
    ));
    await persist({ contactsColumns: next });
    renderColumns();
    renderTable();
  });
  if ($("btn-add-filter")) $("btn-add-filter").addEventListener("click", async () => {
    const next = ContactModel.normalizeFilters(state.settings.contactsFilters).concat(ContactModel.emptyFilter("reputation"));
    await persist({ contactsFilters: next });
    renderFilters();
    renderTable();
  });
  if ($("filters")) $("filters").addEventListener("change", async (event) => {
    const row = event.target.closest(".filter-row");
    if (!row) return;
    const id = row.getAttribute("data-id");
    const next = ContactModel.normalizeFilters(state.settings.contactsFilters).map((filter) => {
      if (filter.id !== id) return filter;
      const field = row.querySelector("[data-field]").value;
      let op = row.querySelector("[data-op]").value;
      if (event.target.matches("[data-field]")) op = ContactModel.opsFor(field)[0].id;
      return {
        ...filter,
        field,
        op,
        value: row.querySelector("[data-value]").value,
        value2: (row.querySelector("[data-value2]") || {}).value || "",
      };
    });
    await persist({ contactsFilters: next });
    renderFilters();
    renderTable();
  });
  if ($("filters")) $("filters").addEventListener("click", async (event) => {
    const remove = event.target.closest("[data-remove]");
    if (!remove) return;
    const row = event.target.closest(".filter-row");
    const id = row.getAttribute("data-id");
    const next = ContactModel.normalizeFilters(state.settings.contactsFilters).filter((filter) => filter.id !== id);
    await persist({ contactsFilters: next });
    renderFilters();
    renderTable();
  });
  if ($("btn-clear")) $("btn-clear").addEventListener("click", async () => {
    if (native && native.clearContacts) await native.clearContacts();
    else state.raw = [];
    state.cache = createLruMap();
    state.orgCache = createLruMap();
    await loadContacts();
  });
  document.querySelectorAll(".contacts-table thead").forEach((head) => {
    head.addEventListener("click", (event) => {
      const th = event.target.closest("[data-sort]");
      if (!th) return;
      const key = th.getAttribute("data-sort");
      state.headerSorted = true;
      if (state.sortKey === key) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      else {
        state.sortKey = key;
        state.sortDir = key === "handle" || key === "display_name" || key === "main_org" ? "asc" : "desc";
      }
      renderTable();
    });
  });
  document.querySelectorAll(".contacts-table tbody").forEach((body) => {
    body.addEventListener("click", (event) => {
      const row = event.target.closest("[data-key]");
      if (!row) return;
      state.selectedKey = row.getAttribute("data-key") || "";
      renderTable();
    });
    body.addEventListener("dblclick", (event) => {
      const row = event.target.closest("[data-handle]");
      if (!row || row.getAttribute("data-kind") === "ship") return;
      event.preventDefault();
      openPlayerSearch(row.getAttribute("data-handle"));
    });
    body.addEventListener("contextmenu", (event) => {
      const row = event.target.closest("[data-key]");
      if (!row) return;
      event.preventDefault();
      loadActiveBattleTracks().finally(() => openCtx(event, row));
    });
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest("#ctx-menu")) return;
    hideCtx();
  });
  if ($("ctx-menu")) {
    $("ctx-menu").addEventListener("click", (event) => {
      const parentBtn = event.target.closest(".ctx-parent-btn");
      if (parentBtn) {
        event.preventDefault();
        const parent = parentBtn.closest(".ctx-parent");
        const menu = $("ctx-menu");
        if (menu) menu.querySelectorAll(".ctx-parent.is-open").forEach((el) => {
          if (el !== parent) el.classList.remove("is-open");
        });
        if (parent) parent.classList.toggle("is-open");
        layoutCtxFlyouts($("ctx-menu"));
        const search = parent && parent.querySelector("[data-assoc-search]");
        if (search) setTimeout(() => {
          search.focus();
          runCitizenSuggest(search);
        }, 0);
        return;
      }
      const btn = event.target.closest("[data-act]");
      if (!btn) return;
      runCtx(btn.getAttribute("data-act"), btn);
    });
    $("ctx-menu").addEventListener("mouseover", (event) => {
      const parent = event.target.closest(".ctx-parent");
      if (!parent) return;
      $("ctx-menu").querySelectorAll(".ctx-parent.is-open").forEach((el) => {
        if (el !== parent) el.classList.remove("is-open");
      });
      parent.classList.add("is-open");
      layoutCtxFlyouts($("ctx-menu"));
    });
    $("ctx-menu").addEventListener("input", (event) => {
      const box = event.target.closest("[data-assoc-search]");
      if (!box) return;
      runCitizenSuggest(box);
    });
    $("ctx-menu").addEventListener("keydown", (event) => {
      const box = event.target.closest("[data-assoc-search]");
      if (!box || event.key !== "Enter") return;
      event.preventDefault();
      const handle = String(box.value || "").trim();
      if (!handle || !state.ctxRow) return;
      const row = state.ctxRow;
      hideCtx();
      if (native && native.associateContact) {
        native.associateContact(handle, row.entityId || row.shipId, { initiator: "ship" }).then(renderTable);
      }
    });
  }
  if ($("ctx-form")) $("ctx-form").addEventListener("submit", submitModal);
  if ($("ctx-modal-cancel")) $("ctx-modal-cancel").addEventListener("click", closeModal);
  if ($("btn-apply-update")) {
    $("btn-apply-update").addEventListener("click", async () => {
      if (!native) return;
      const current = state.lastUpdate || {};
      const mode = current.updateMode || (current.available && current.available.mode) || "";
      const avail = current.available || {};
      if (avail.downgrade && !avail.downgradeAccepted) {
        // Explicit downgrade confirmation. Once accepted the confirmed
        // version runs the normal verified path below (never re-confirmed).
        try {
          if (native.acceptUpdateDowngrade) await native.acceptUpdateDowngrade();
          if (native.checkUpdate) await native.checkUpdate();
        } catch { /* overlay status lives on Search */ }
        return;
      }
      if (mode === "download") {
        const url = avail.downloadUrl || avail.url;
        if (url && native.openExternal) native.openExternal(url);
        return;
      }
      if (native.applyUpdate) {
        try { await native.applyUpdate(); } catch { /* overlay status lives on Search */ }
      }
    });
  }
}

async function init() {
  if (isClassicContacts() && document.body) document.body.classList.add("contacts-classic");
  const params = new URLSearchParams(window.location.search);
  const pane = String(params.get("pane") || "").toLowerCase();
  if (pane === "ships" || pane === "players") {
    state.paneLock = pane;
    state.tab = pane;
    document.title = pane === "ships" ? "SENTRY Overlay — Control panel — Ships" : "SENTRY Overlay — Control panel — Players";
  }
  bindUi();
  bindQuickBar();
  if (native) {
    state.settings = await native.getSettings();
    paintSourceToggles();
    if (native.uiWindows) {
      try { state.uiOpen = Object.assign(state.uiOpen, await native.uiWindows()); } catch { /* ignore */ }
      paintSourceToggles();
    }
    if (native.onUiWindows) {
      native.onUiWindows((payload) => {
        state.uiOpen = Object.assign(state.uiOpen, payload || {});
        paintSourceToggles();
      });
    }
    if (native.onHudDrawer) {
      native.onHudDrawer((payload) => {
        state.uiOpen = Object.assign(state.uiOpen, { drawer: payload && payload.name ? payload.name : "" });
        applyHudChrome();
        paintSourceToggles();
      });
    }
    if (native.onSettings) native.onSettings(applySettings);
    native.onOverlayConfig?.((view) => {
      if (typeof view?.hudEnabled === "boolean") state.settings.hudEnabled = view.hudEnabled;
    });
    if (native.onHudState) {
      native.onHudState((payload) => {
        if (payload?.attached && !state.hudState?.attached) publishedAt = 0;
        state.hudState = payload || {};
        paintOverlayChip();
      });
    }
    if (native.hudState) {
      native.hudState().then((payload) => {
        if (payload?.attached && !state.hudState?.attached) publishedAt = 0;
        state.hudState = payload || {};
        paintOverlayChip();
      }).catch(() => {});
    }
    if (native.onUpdate) {
      native.onUpdate(renderUpdate);
      native.getUpdate().then(renderUpdate).catch(() => {});
    }
    if (native.onContacts) native.onContacts((list) => {
      state.raw = list || [];
      syncFlags(state.raw);
      refreshWorkspace(Date.now());
      Promise.all(state.raw.map((contact) => enrich(contact))).then(renderTable);
      renderAreaIntel().catch(() => {});
    });
    state.signedIn = Boolean(state.settings.signedIn);
  } else if (bus) {
    bus.onmessage = (event) => {
      if (event.data && event.data.type === "settings" && event.data.settings) {
        applySettings(event.data.settings);
      }
    };
    if (contactsBus) {
      contactsBus.onmessage = (event) => {
        if (event.data && event.data.type === "seen" && Array.isArray(event.data.handles)) {
          const now = Date.now();
          for (const handle of event.data.handles) {
            const key = String(handle || "").toLowerCase();
            if (!key) continue;
            const existing = state.raw.find((row) => row.handle.toLowerCase() === key);
            const next = ContactModel.seenRecord(existing, handle, now);
            if (!existing) state.raw.push(next);
            else Object.assign(existing, next);
          }
          Promise.all(state.raw.map((contact) => enrich(contact))).then(renderTable);
        }
      };
    }
  }
  SentryApi.applySettings(state.settings);
  applyTextScale();
  applyHudChrome();
  if (native && native.navcomStatus) {
    const status = await native.navcomStatus();
    state.signedIn = Boolean(status && status.signedIn);
    if (window.SentryApi && SentryApi.setSignedIn) SentryApi.setSignedIn(state.signedIn);
  }
  await refreshReaderAllowed();
  renderFalloff();
  renderColumns();
  renderFilters();
  await loadContacts();
  state._tickKeysP = "";
  state._tickKeysS = "";
  setInterval(() => {
    tickRelativeTimes();
    refreshWorkspace(Date.now());
  }, 1000);
}

init();


// 0.1.119 status pill (Contacts title bar): opens the Data view at the issue.
function dataPillModel(st, settings) {
  const s = settings || {};
  const issues = [];
  const add = (label, row, critical) => { if (row && (row.state === "warn" || row.state === "error")) issues.push({ label, reason: row.reason, state: row.state, critical }); };
  if (st) {
    add("Game.log", st.gamelog, true);
    if (s.scannerEnabled) add("Name reader", st.reader, false);
    if (s.intelStreamEnabled) add("SENTRY uploads", st.uploads, false);
    if (st.sentry && st.sentry.busyMs > 0) issues.push({ label: "SENTRY", reason: `busy, retrying in ${Math.ceil(st.sentry.busyMs / 1000)} s (lookups paused, nothing lost)`, state: "warn" });
  }
  if (!issues.length) return { state: "ok", text: "● Data: OK", hover: "All inputs and outputs look fine." };
  const red = issues.find((i) => i.state === "error" && i.critical);
  if (red) return { state: "error", text: "● Data: Not reading", hover: issues.map((i) => `${i.label}: ${i.reason}`).join("\n") };
  return { state: issues.some((i) => i.state === "error") ? "error" : "warn", text: `◐ Data: ${issues.length} issue${issues.length === 1 ? "" : "s"}`, hover: issues.map((i) => `${i.label}: ${i.reason}`).join("\n") };
}

if (typeof document !== "undefined" && document.getElementById("data-pill")) {
  const pillEl = document.getElementById("data-pill");
  pillEl.addEventListener("click", () => {
    if (typeof openChromePanel === "function") openChromePanel("streams", true);
    else if (native && native.openIntelStreams) native.openIntelStreams();
  });
  const paintPill = async () => {
    if (document.hidden || !native || !native.dataStatus) return;
    try {
      const m = dataPillModel(await native.dataStatus(), state.settings);
      pillEl.textContent = m.text;
      pillEl.dataset.state = m.state;
      pillEl.title = `${m.hover}\nClick to open Data.`;
    } catch { /* ignore */ }
  };
  setInterval(paintPill, 3000);
  paintPill();
}
if (typeof module !== "undefined" && module.exports) { module.exports.dataPillModel = dataPillModel; module.exports.lookupLane = lookupLane; module.exports.overlayChipView = overlayChipView; }
