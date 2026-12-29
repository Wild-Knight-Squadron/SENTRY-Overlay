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
  // 0.1.139 (REP-139-37, ): community reputation. entries is keyed by
  // lowercase citizen id; commReqAt/commReqKey guard the one-batch-per-page
  // refresh; commCfg is the last communityRepConfig seen (null = off).
  commEntries: {},
  commReqAt: 0,
  commReqKey: "",
  commCfg: null,
  overlayConfig: null,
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

// ─── 0.1.139 (REP-139-37, ): community reputation on tiles ───
// Gated by overlayConfig.communityReputation.enabled (off by default). One
// batch request per visible page (the reputation client batches at most 50
// targets and caches 5 minutes); never one request per tile. The private-intel
// reputation above (reputationLookup / rowReputationScore / the row coloring)
// is untouched and stays separate; the community value is drawn beside it.
const COMMUNITY_REFRESH_MS = 60 * 1000; // re-batch at most once a minute

function communityRepModule() {
  return window.ContactsCommunityRep || null;
}

function communityRepEnabledNow() {
  const mod = communityRepModule();
  if (!mod) return false;
  const normalized = mod.communityRepConfig(state.overlayConfig || null);
  state.commCfg = normalized;
  return Boolean(normalized);
}

async function refreshCommunityRep(rows) {
  const mod = communityRepModule();
  if (!mod || !native || typeof native.reputationLookup !== "function") return;
  if (!communityRepEnabledNow()) {
    state.commEntries = {};
    return;
  }
  const now = Date.now();
  if (now - state.commReqAt < COMMUNITY_REFRESH_MS) return;
  // One batch per visible page: the targets of the rows visible right now,
  // de-duplicated, capped at 50 (the client's batch maximum).
  const targets = mod.batchTargetsFor(rows);
  const key = targets.map((t) => t.id.toLowerCase()).join("|");
  if (!targets.length || key === state.commReqKey) return;
  state.commReqAt = now;
  state.commReqKey = key;
  try {
    const entries = await native.reputationLookup(targets);
    state.commEntries = entries && typeof entries === "object" ? entries : {};
    renderTable();
  } catch {
    // 404 / error / slow: show nothing new and keep going.
    state.commEntries = {};
  }
}

function communityEntryForHandle(handle) {
  const mod = communityRepModule();
  if (!mod || !state.commCfg) return null;
  return mod.entryFor(state.commEntries, handle);
}

function communityTileHtmlFor(row) {
  const mod = communityRepModule();
  if (!mod || !row || (row.kind || "player") === "ship") return "";
  const entry = communityEntryForHandle(row.handle);
  if (!entry) return "";
  return mod.communityTileHtml(entry, state.overlayConfig);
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
  // 0.1.139 (REP-139-37, ): community reputation batch lookup. One
  // batch per visible player page (the refresh is rate-limited and
  // de-duplicated inside). The visible rows are built once here and reused
  // so fillTable does not rebuild them.
  const visiblePlayers = visibleRows(now, "players");
  fillTable("players", "players-head", "players-body", now, visiblePlayers);
  fillTable("ships", "ships-head", "ships-body", now);
  paintHudCount(now);
  renderQuickBar();
  scheduleLastSeenRefresh();
  refreshCommunityRep(visiblePlayers).catch(() => {});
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
      const comm = communityTileHtmlFor(row);
      return `<td class="cell-handle">${playerAvatarHtml(row)}<span class="contact-name">${escapeHtml(formatCell(col, row, now))}</span>${tags}${orgHtml}${orgActivityChips(row)}${comm ? `<span class="contact-comm-rep">${comm}</span>` : ""}${via}</td>`;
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

// sentryWebCitizenUrl, hideCtx, colorPickerHtml, associateMenu,
// loadActiveBattleTracks (with battleTrackCache), battleMenuHtml,
// contactBattleAdd, openCtx, placeCtxMenu and layoutCtxFlyouts moved
// verbatim to contacts-ctx.js (SPLIT-07K2, ). The K1 block above them
// (keepAssocMenuOpen, avatarUrlForHandle, citizenAvatarHtml,
// assocPlayerButton, localCitizenSuggestItems, activePlayerSuggestHtml,
// renderCitizenSuggest, runCitizenSuggest) moved in .

// closeModal, openModal, runCtx, citizenAssocExtra and seedMappedCitizen
// moved verbatim to contacts-ctx.js (SPLIT-07K2, ).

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
    // 0.1.139 (REP-139-37, ): pull the shared overlay-settings model so
    // the community reputation gate is known before the first table render.
    // Missing model leaves state.overlayConfig null (conservative: off).
    if (native.getOverlayConfig) {
      native.getOverlayConfig().then((view) => {
        if (view && view.config) { state.overlayConfig = view.config; renderTable(); }
      }).catch(() => { /* no model: community reputation stays off */ });
    }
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
      // 0.1.139 (REP-139-37, ): the community reputation gate reads the
      // shared model; a config change allows a fresh batch and a redraw.
      if (view && view.config) {
        state.overlayConfig = view.config;
        state.commReqAt = 0;
        state.commReqKey = "";
        renderTable();
      }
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
