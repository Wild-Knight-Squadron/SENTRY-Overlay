// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const native = window.sentryOverlay || null;
// 0.1.138 (OPT-138-08): pure classifier mapping a detected tag to its
// name-reader type; guarded because app.js also loads in contexts where the
// script may be absent (browser preview).
const NameTagType = window.NameTagType || null;
// 0.1.138 (OPT-138-15): pure builder turning one looked-up citizen (brief +
// intel) into the ordered info lines for the fields the user picked; guarded
// like the classifier because app.js also loads where the script is absent.
const NameTagInfo = window.NameTagInfo || null;
// 0.1.138 (OPT-138-14): the shared overlay-settings model is the single home
// for overlay-only settings (name reader tag options included). Kept fresh
// with overlayConfig:changed; the old settings keys are never read again.
const overlayConfigState = { value: null };
let overlayConfigUnsub = null;
function overlayConfigFromView(view) {
  if (view && typeof view === "object" && view.config && typeof view.config === "object") return view.config;
  return view;
}
function overlayGlobalTagsEnabled() {
  const cfg = overlayConfigState.value;
  if (!cfg || typeof cfg !== "object" || !cfg.nameReader || typeof cfg.nameReader !== "object") return false;
  const types = cfg.nameReader.types;
  if (!types || typeof types !== "object") return false;
  const gc = types.globalChat;
  if (!gc || typeof gc !== "object") return false;
  return gc.enabled !== false;
}
async function refreshOverlayConfig() {
  if (!native || typeof native.getOverlayConfig !== "function") return;
  try {
    overlayConfigState.value = overlayConfigFromView(await native.getOverlayConfig());
  } catch { overlayConfigState.value = null; }
}
// Hidden reader host window (see createReaderHost in main.js) owns the capture.
// It loads reader.html, which has no UI, so UI lookups get a detached stub.
const IS_READER_HOST = (() => {
  try { return new URLSearchParams(window.location.search).get("readerHost") === "1"; } catch { return false; }
})();
const $ = (id) => document.getElementById(id) || (IS_READER_HOST ? readerStub(id) : null);
const readerStubs = new Map();
function readerStub(id) {
  if (!readerStubs.has(id)) {
    const el = document.createElement("div");
    el.id = `stub-${id}`;
    readerStubs.set(id, el);
  }
  return readerStubs.get(id);
}
function readerLog(level, message) {
  if (native && native.appendLog) native.appendLog({ level, source: "reader", message: `[reader] ${message}` }).catch(() => {});
}

function boundMap(map, max) {
  while (map && map.size > max) map.delete(map.keys().next().value);
}

function boundSet(set, max) {
  while (set && set.size > max) set.delete(set.values().next().value);
}

/** Map whose get/set move the key to the newest end so boundMap is true LRU. */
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


function actionLabel(text) {
  return state.settings.density === "compact" ? `[${text}]` : text;
}

function intelScore(intel) {
  const own = intel && intel.own;
  if (own && own.reputation != null) return own.reputation;
  const s = intel && intel.summary;
  if (!s) return null;
  if (s.effective_reputation != null) return s.effective_reputation;
  if (s.own_reputation != null) return s.own_reputation;
  return s.incoming_reputation;
}

function renderReputationSlider(intel) {
  if (!state.signedIn) {
    return `<div class="chips"><span class="chip locked">Sign in to set reputation</span></div>`;
  }
  const score = intelScore(intel);
  const value = score != null ? score : 50;
  return `<form class="intel-edit intel-rep-form" data-intel-form="rep">
    <label class="intel-rep-line"><span>Reputation</span>
      <input type="range" name="score" min="0" max="100" value="${escapeHtml(value)}">
      <output>${escapeHtml(value)}</output>
    </label>
    <button type="submit">${escapeHtml(actionLabel("Save"))}</button>
  </form>`;
}

function renderReputationValue(intel) {
  const score = intelScore(intel);
  if (score == null) return `<div class="kv"><span>Rep</span><strong>—</strong></div>`;
  return `<div class="kv"><span>Rep</span><strong>${escapeHtml(score)}</strong></div>`;
}

function ownTags(intel) {
  return IntelTags.ownTagLabels(intel);
}

function renderTagChip(tag, canEdit, kind) {
  const label = IntelTags.tagLabel(tag);
  if (!label) return "";
  const kindClass = kind ? ` chip-${kind}` : "";
  if (!canEdit) return `<span class="chip${kindClass}">${escapeHtml(label)}</span>`;
  return `<button type="button" class="chip${kindClass}" data-del-tag="${escapeHtml(label)}">${escapeHtml(label)} ×</button>`;
}

function renderTagsView(intel) {
  const tags = IntelTags.combinedTags(intel);
  if (!tags.length) return `<div class="chips"><span class="chip locked">No tags</span></div>`;
  return `<div class="chips">${tags.map((t) => renderTagChip(t.label, false, t.kind)).join("")}</div>`;
}

function renderTagsEdit(intel) {
  const tags = ownTags(intel);
  if (!state.signedIn) {
    return `<div class="chips"><span class="chip locked">Sign in to edit tags</span></div>`;
  }
  return `<form class="intel-edit intel-tags-form" data-intel-form="tags">
    <div class="chips" data-tag-chips>
      ${tags.map((t) => renderTagChip(t, true, "own")).join("")}
      <input name="tag" class="chip-input" placeholder="Add tag" maxlength="48" autocomplete="off">
    </div>
  </form>`;
}

function collectNotes(intel) {
  return []
    .concat((intel && intel.own && intel.own.notes) || [])
    .concat((intel && intel.incoming && intel.incoming.notes) || [])
    .concat((intel && intel.org && intel.org.notes) || [])
    .slice(0, 8);
}

function noteAuthorControl(n) {
  const handle = n.from_handle || n.author_handle || "";
  const org = !handle && n.org_sid ? n.org_sid : "";
  const who = handle || org || "you";
  if (window.SentryMentions && SentryMentions.profileControl) {
    if (handle) return SentryMentions.profileControl("citizen", handle, who, { overlay: true });
    if (org) return SentryMentions.profileControl("organization", org, who, { overlay: true });
  }
  return `<strong>${escapeHtml(who)}</strong>`;
}

function renderNotesFeed(intel) {
  const notes = collectNotes(intel);
  if (!notes.length) {
    if (!state.signedIn) {
      return `<div class="chips"><span class="chip locked">Private notes — sign in</span></div>`;
    }
    return "";
  }
  const noteHtml = notes.map((n) => {
    const body = String(n.body || "").trim();
    const ownId = n.id && intel && intel.own && (intel.own.notes || []).some((row) => row.id === n.id);
    const edit = ownId
      ? `<button type="button" class="edit-link" data-edit-toggle="${escapeHtml(n.id)}">Edit</button>`
      : "";
    const bodyHtml = (window.SentryMentions ? SentryMentions.formatBody(body, n.mentions, { overlay: true }) : escapeHtml(body));
    const brief = state.currentBrief;
    const profile = (brief && brief.data && brief.data.profile) || {};
    const curId = brief && brief.type === "organization" ? profile.sid : profile.handle;
    const noteTarget = String(n.target_id || "").toLowerCase();
    const cur = String(curId || "").toLowerCase();
    const elsewhere = n.via_mention && n.target_id && noteTarget && cur && noteTarget !== cur;
    const aboutType = n.target_type === "organization" ? "organization" : "citizen";
    const about = elsewhere
      ? ` <span class="muted">on ${
        window.SentryMentions && SentryMentions.profileControl
          ? SentryMentions.profileControl(aboutType, n.target_id, n.target_id, { overlay: true })
          : escapeHtml(n.target_id)
      }</span>`
      : "";
    return `<article class="intel-note" data-note-id="${escapeHtml(n.id || "")}">
      <header class="intel-note-head">
        <div class="intel-note-by">${noteAuthorControl(n)}${about}</div>
        ${edit}
      </header>
      <div class="intel-note-body">${bodyHtml}</div>
      <form class="intel-edit-note" data-shares="${escapeHtml(JSON.stringify(n.shares || []))}" hidden>
        <label class="intel-note-compose">Note
          <textarea data-edit-note data-autogrow data-min-height="72" data-max-height="220">${escapeHtml(body)}</textarea>
          <div class="intel-mention-results" data-mention-results hidden></div>
        </label>
        ${window.SentryDissemination && SentryDissemination.fieldMarkup
          ? SentryDissemination.fieldMarkup({ group: "share", hint: "(empty = private)", className: "note-share" })
          : ""}
        <div class="intel-note-actions">
          <button type="button" class="intel-note-save" data-save-note>${escapeHtml(actionLabel("Save"))}</button>
          <button type="button" class="intel-note-cancel" data-cancel-note>Cancel</button>
          <button type="button" class="intel-note-delete" data-del-note>${escapeHtml(actionLabel("Delete"))}</button>
        </div>
      </form>
    </article>`;
  }).join("");
  return `<div class="intel-notes intel-note-feed">${noteHtml}</div>`;
}

function renderNotesAdd() {
  if (!state.signedIn) {
    return `<div class="chips"><span class="chip locked">Sign in to add a note</span></div>`;
  }
  return `<form class="intel-edit intel-note-add" data-intel-form="note">
    <label class="intel-note-compose">Add note
      <textarea name="note" rows="3" data-autogrow data-min-height="72" data-max-height="220" placeholder="Private note. Type @ to mention a citizen or org."></textarea>
      <div class="intel-mention-results" data-mention-results hidden></div>
    </label>
    ${window.SentryDissemination && SentryDissemination.fieldMarkup
      ? SentryDissemination.fieldMarkup({ group: "share", hint: "(empty = private)", className: "note-share" })
      : ""}
    <div class="intel-note-actions">
      <button type="submit" class="intel-note-save">${escapeHtml(actionLabel("Save Intel"))}</button>
    </div>
  </form>`;
}

function bindShareOnBrief(root) {
  if (!root || !window.SentryDissemination || !SentryDissemination.bindShareField) return;
  const api = SentryDissemination.apiFromSentry ? SentryDissemination.apiFromSentry() : null;
  if (!api) return;
  root.querySelectorAll("[data-intel-form='note'], .intel-edit-note").forEach((form) => {
    if (form.getAttribute("data-share-bound")) return;
    form.setAttribute("data-share-bound", "1");
    let initial = [];
    try {
      initial = JSON.parse(form.getAttribute("data-shares") || "[]") || [];
    } catch {
      initial = [];
    }
    SentryDissemination.bindShareField(form, {
      api,
      skipPrefill: form.classList.contains("intel-edit-note"),
      initial,
    });
  });
}

function renderNotesField(intel) {
  return `${renderNotesFeed(intel)}${renderNotesAdd()}`;
}

const state = {
  intelCache: createLruMap(),
  signedIn: false,
  settings: {
    opacity: 0.92,
    width: 400,
    height: 640,
    apiBase: "https://sentry.wildknightsquadron.com",
    scannerEnabled: false,
    gameLogEnabled: false,
    captureSourceId: "",
    captureSourceName: "",
    scanIntervalMs: 1600,
    tagPlacement: "below",
    muteUpdateNotifications: false,
    autoApplyUpdates: true,
    updateChannel: "stable",
    density: "standard",
    searchCitizensOnly: true,
    collapseResultsOnSelect: false,
    shrinkResultsToFit: false,
    showPendingResults: false,
    lastQuery: "",
    lastBriefType: "",
    lastBriefId: "",
    citizenBriefFields: BriefFields.defaults("citizen"),
    orgBriefFields: BriefFields.defaults("organization"),
  },
  briefCache: createLruMap(),
  unknownHandles: createLruMap(),
  apiBackoffUntil: 0,
  ocrIgnore: new Set(),
  ocrVotes: createLruMap(),
  ocrResolved: createLruMap(),
  readerAllowed: false,
  gameRunning: true, // 0.1.138 (t1070): unknown until the main process answers
  gameGateWayland: false,
  hudPass: null,
  hudQueued: null,
  ocrReported: new Set(),
  currentBrief: null,
  memberPage: 0,
  memberQuery: "",
  memberSearchHits: null,
  memberSearchToken: 0,
  memberSearchTimer: null,
  intelPoll: 0,
  intelTimer: null,
  lastUpdate: null,
  settingsWin: null,
  contactsWin: null,
  searchPoll: 0,
  briefPoll: 0,
  inlineFeedOn: false,
  feedWindowOpen: false,
  // 0.1.138 (OPT-138-15): shared overlay-settings model (nameReader types:
  // per-type fields). null until the first getOverlayConfig resolves.
  overlayConfig: null,
};

let statusTimer = null;

function applyDensity(density) {
  const next = ["compact", "standard", "wide"].includes(density) ? density : "standard";
  document.body.dataset.density = next;
  state.settings.density = next;
}

function applyClickThroughUi(_on) {
  document.body.dataset.clickthrough = "false";
  const chip = $("clickthrough-state");
  if (chip) {
    chip.hidden = true;
    chip.textContent = "";
  }
  if (window.SentryPreviewHud) window.SentryPreviewHud.apply(state.settings);
}

function applyOrientation() {
  const root = document.querySelector(".app");
  if (!root) return;
  const width = root.clientWidth || window.innerWidth;
  const height = root.clientHeight || window.innerHeight;
  document.body.dataset.orient = width / Math.max(height, 1) >= 1.05 ? "landscape" : "portrait";
  fitPanes();
}

// 0.1.126: scope is citizens / orgs / all (searchScope); searchCitizensOnly mirrors it.
function searchScopeNow() {
  const s = state.settings || {};
  if (["citizens", "orgs", "all"].includes(s.searchScope)) return s.searchScope;
  return s.searchCitizensOnly === false ? "all" : "citizens";
}

function setSearchScope(scopeOrCitizensOnly) {
  const scope = typeof scopeOrCitizensOnly === "string"
    ? scopeOrCitizensOnly
    : (scopeOrCitizensOnly ? "citizens" : (state.settings.searchScope === "orgs" ? "orgs" : "all"));
  state.settings.searchScope = scope;
  state.settings.searchCitizensOnly = scope === "citizens";
  for (const [id, v] of [["scope-citizens", "citizens"], ["scope-orgs", "orgs"], ["scope-all", "all"]]) {
    const el = $(id);
    if (el) el.classList.toggle("is-on", scope === v);
  }
  const input = $("search-input");
  if (input) {
    input.placeholder = scope === "citizens" ? "Search citizen handle or name…"
      : scope === "orgs" ? "Search org name or SID…" : "Search handle, name, or SID…";
  }
}

/* 0.1.126 quick bar: recent searches/briefs (this PC only) and "from contacts". */
const RECENT_KEY = "sentry.search.recent";
function recentBriefs() {
  try { return JSON.parse((window.localStorage && localStorage.getItem(RECENT_KEY)) || "[]").slice(0, 10); } catch { return []; }
}
function rememberBrief(type, id, label) {
  if (!id) return;
  try {
    const key = `${type}:${String(id).toLowerCase()}`;
    const next = [{ type, id: String(id), label: label || String(id) }]
      .concat(recentBriefs().filter((r) => `${r.type}:${String(r.id).toLowerCase()}` !== key)).slice(0, 10);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* storage off */ }
  renderRecent();
}
function renderRecent() {
  const box = $("search-recent");
  if (!box) return;
  const list = state.settings.searchShowRecent === true ? recentBriefs() : [];
  box.hidden = !list.length;
  box.innerHTML = list.length
    ? `<span class="muted">Recent</span>${list.map((r) => `<button type="button" class="chip-btn" data-recent-type="${escapeHtml(r.type)}" data-recent-id="${escapeHtml(r.id)}">${escapeHtml(r.label)}</button>`).join("")}`
    : "";
}

/** Put handles that are in your current Contacts first (stable; pure). */
function preferContacts(results, handles) {
  const set = new Set((handles || []).map((h) => String(h || "").toLowerCase()));
  if (!set.size) return results;
  const inList = [];
  const rest = [];
  for (const r of results || []) (r && r.type === "citizen" && set.has(String(r.handle || "").toLowerCase()) ? inList : rest).push(r);
  return inList.concat(rest);
}

/** v3: the Search pane's own quick bar. */
function mountPaneBar() {
  const QB = window.SentryQuickBar;
  if (!QB || !QB.mountPane || !$("pane-qb")) return;
  state.paneBar = QB.mountPane({
    bar: $("pane-qb"), menu: $("pane-qb-menu"), view: "search", doc: document,
    getSettings: () => state.settings,
    setSettings: async (patch) => {
      if (native && native.setSettings) await applyRemoteSettings(await native.setSettings(patch));
    },
    onAction: (name) => onQuickbarAction({ name }),
  });
}

async function onQuickbarAction(a) {
  const name = a && a.name;
  const cur = state.currentBrief;
  const profile = (cur && cur.data && cur.data.profile) || {};
  const id = cur ? (cur.type === "organization" ? profile.sid : profile.handle) : "";
  if (name === "refresh") {
    if (!id) { setStatus("Open a profile first."); return; }
    await loadBrief(cur.type, id, { skipCache: true });
  } else if (name === "pin") {
    if (!id || cur.type === "organization") { setStatus(id ? "Only citizens can be pinned to Contacts." : "Open a profile first."); return; }
    if (native && native.pinContact) {
      const res = await native.pinContact({ kind: "player", handle: id });
      setStatus(res && res.pinned ? `Pinned ${id} to the top of Contacts.` : `Unpinned ${id}.`);
    }
  }
}

function enabledFields(kind) {
  const key = kind === "organization" ? "orgBriefFields" : "citizenBriefFields";
  return BriefFields.normalize(kind, state.settings[key]).filter((item) => item.enabled);
}

function setStatus(message, kind) {
  const el = $("status");
  if (statusTimer) {
    clearTimeout(statusTimer);
    statusTimer = null;
  }
  if (!message) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.className = `status ${kind || ""}`;
  el.textContent = message;
  if (kind === "ok") {
    statusTimer = setTimeout(() => setStatus(""), 2600);
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

function openUrl(url) {
  if (native) native.openExternal(url);
  else window.open(url, "_blank", "noopener");
}

function kvRow(label, value) {
  if (value === undefined || value === null || value === "") return "";
  return `<div class="kv"><strong>${escapeHtml(label)}</strong> ${escapeHtml(value)}</div>`;
}

function shortDate(value) {
  if (!value) return "";
  return String(value).slice(0, 10);
}

function hideInlineFeed() {
  const pane = $("intel-feed-inline");
  if (!pane) return;
  if (window.SentryIntelFeed) window.SentryIntelFeed.unmount(pane);
  pane.hidden = true;
  state.inlineFeedOn = false;
}

function showInlineFeed() {
  const pane = $("intel-feed-inline");
  if (!pane || state.feedWindowOpen) return;
  const results = $("results");
  const brief = $("brief");
  if (results) {
    results.hidden = true;
    results.innerHTML = "";
  }
  if (brief) {
    brief.hidden = true;
    brief.innerHTML = "";
  }
  state.currentBrief = null;
  pane.hidden = false;
  if (window.SentryIntelFeed) window.SentryIntelFeed.mount(pane, { mode: "inline" });
  state.inlineFeedOn = true;
  setStatus("");
}

function fitPanes() {
  const results = $("results");
  const brief = $("brief");
  if (!results) return;
  if (!state.settings.shrinkResultsToFit || results.hidden || !brief || brief.hidden) {
    results.style.maxHeight = "";
    return;
  }
  const app = document.querySelector(".app");
  if (!app) return;
  let used = 0;
  for (const el of app.children) {
    if (el === results || el === brief || el.hidden) continue;
    used += el.getBoundingClientRect().height;
  }
  const remaining = app.clientHeight - used;
  const briefMin = 200;
  results.style.maxHeight = `${Math.max(64, remaining - briefMin)}px`;
}

function kindIcon(isCitizen) {
  const label = isCitizen ? "citizen" : "organization";
  const svg = isCitizen
    ? `<svg class="kind-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.1" r="3.2"/><path d="M2.2 14.6c.5-3.4 2.7-5.2 5.8-5.2s5.3 1.8 5.8 5.2"/></svg>`
    : `<svg class="kind-icon org" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="4.3" r="2.15"/><path d="M4.3 11.5c.35-2.05 1.75-3.15 3.7-3.15s3.35 1.1 3.7 3.15"/><circle cx="3.35" cy="5.7" r="1.75"/><path d="M0.55 12.5c.25-1.7 1.35-2.65 2.8-2.65.95 0 1.75.5 2.25 1.3"/><circle cx="12.65" cy="5.7" r="1.75"/><path d="M10.4 11.15c.5-.8 1.3-1.3 2.25-1.3 1.45 0 2.55.95 2.8 2.65"/></svg>`;
  return `<span class="kind" data-kind="${label}" aria-label="${label}" title="${isCitizen ? "Citizen" : "Organization"}">${svg}</span>`;
}

function renderResults(results) {
  const box = $("results");
  if (!results || !results.length) {
    box.hidden = true;
    box.innerHTML = "";
    fitPanes();
    return;
  }
  box.hidden = false;
  const density = state.settings.density;
  box.innerHTML = results.slice(0, 12).map((item) => {
    const isCitizen = item.type === "citizen";
    const title = isCitizen ? (item.display_name || item.handle) : (item.name || item.sid);
    const id = isCitizen ? item.handle : item.sid;
    const intelKey = `${isCitizen ? "citizen" : "organization"}:${id}`;
    const intel = state.intelCache.get(intelKey);
    const intelBit = intel && (intel.own_reputation != null || intel.incoming_reputation != null || intel.note_count)
      ? ` · ${intel.own_reputation ?? intel.incoming_reputation ?? "—"}/${intel.note_count || 0}n`
      : "";
    if (density === "compact") {
      return `<button type="button" class="result row" data-type="${escapeHtml(item.type)}" data-id="${escapeHtml(id)}">
        ${kindIcon(isCitizen)}
        <span class="name">${escapeHtml(id || title || "")}</span>
        <span class="meta">${escapeHtml((title && title !== id ? title : "") + intelBit)}</span>
      </button>`;
    }
    const img = SentryApi.avatar(
      item.avatar_url,
      "https://cdn.robertsspaceindustries.com/static/images/account/avatar_default_big.jpg",
    );
    if (density === "wide") {
      return `<button type="button" class="result wide" data-type="${escapeHtml(item.type)}" data-id="${escapeHtml(id)}">
        <img src="${escapeHtml(img)}" alt="">
        <div class="name">${escapeHtml(id || title || "")}</div>
        <div class="meta">${escapeHtml((title && title !== id ? title : (isCitizen ? "citizen" : "organization")) + intelBit)}</div>
        ${kindIcon(isCitizen)}
      </button>`;
    }
    return `<button type="button" class="result" data-type="${escapeHtml(item.type)}" data-id="${escapeHtml(id)}">
      <img src="${escapeHtml(img)}" alt="">
      <div>
        <div class="name">${escapeHtml(title || id)}</div>
        <div class="meta">${escapeHtml((id || "") + intelBit)}</div>
      </div>
      ${kindIcon(isCitizen)}
    </button>`;
  }).join("");
  fitPanes();
}

function membershipChips(memberships, { mainOnly = false } = {}) {
  const list = Array.isArray(memberships) ? memberships : [];
  const visible = list.filter((m) => m && m.organization_sid && m.visibility !== "hidden" && m.visibility !== "redacted");
  const main = SentryApi.mainMembership(visible);
  const rest = visible.filter((m) => m !== main);
  const show = mainOnly ? (main ? [main] : []) : (main ? [main, ...rest] : rest);
  return show.map((m) => {
    const cls = m.is_main ? "chip main org-link" : "chip org-link";
    const rank = m.member_rank ? ` · ${m.member_rank}` : "";
    const sid = escapeHtml(m.organization_sid);
    return `<button type="button" class="${cls}" data-org-sid="${sid}" title="Open ${sid}">${sid}${escapeHtml(rank)}</button>`;
  }).join("");
}

function longText(value, limit) {
  const text = String(value || "").trim();
  if (!text) return "";
  return `<p class="desc">${escapeHtml(text.slice(0, limit))}</p>`;
}

const CHANGE_FIELD_LABELS = { primary_activity: "primary activity", secondary_activity: "secondary activity" };

// API returns grouped changes ({change, timestamp, fields:{name:{old,new}}}); older
// payloads were flat rows. Show only fields that actually moved, newest first.
function flattenChanges(changes) {
  const list = Array.isArray(changes) ? changes : [];
  if (!list.length || !list[0] || !list[0].fields) return list;
  const out = [];
  list.slice().sort((a, b) => (Number(b.change) || 0) - (Number(a.change) || 0)).forEach((g) => {
    Object.keys(g.fields || {}).forEach((name) => {
      const v = g.fields[name] || {};
      if (v.old === v.new) return;
      out.push({ field_name: name, old_value: v.old, new_value: v.new, timestamp: g.timestamp });
    });
  });
  return out;
}

function activityValue(v) {
  return v ? String(v) : "not fetched yet";
}

function changeRows(changes) {
  const list = flattenChanges(changes).slice(0, 8);
  if (!list.length) return "";
  return `<div class="change-list">${list.map((c) => `
    <div class="change-row">
      <span class="name">${escapeHtml(CHANGE_FIELD_LABELS[c.field_name] || c.field_name || "field")}</span>
      <span class="meta">${escapeHtml(shortDate(c.timestamp))} · ${escapeHtml(c.old_value || "—")} → ${escapeHtml(c.new_value || "—")}</span>
    </div>
  `).join("")}</div>`;
}

function historyRows(history) {
  const list = Array.isArray(history) ? history.slice(0, 10) : [];
  if (!list.length) return "";
  return `<div class="org-list">${list.map((h) => {
    const sid = escapeHtml(h.organization_sid || "");
    return `<button type="button" class="org-row org-link" data-org-sid="${sid}" title="Open ${sid}">
      <span class="name">${sid}</span>
      <span class="meta">${escapeHtml((h.status || "") + (h.current_rank ? ` · ${h.current_rank}` : "") + (h.join_detected ? ` · ${shortDate(h.join_detected)}` : ""))}</span>
    </button>`;
  }).join("")}</div>`;
}

function orgMemberPageSize() {
  return state.settings.density === "compact" ? 6 : 8;
}

function orgMemberBag(memberships) {
  if (Array.isArray(memberships)) {
    return { members: memberships, page: 1, pages: 1, total: memberships.length };
  }
  const members = (memberships && memberships.members) || [];
  return {
    members,
    page: Number(memberships && memberships.page) || 1,
    pages: Number(memberships && memberships.pages) || 1,
    total: Number(memberships && memberships.total) || members.length,
  };
}

function memberRowButton(m) {
  const handle = escapeHtml(m.citizen_handle || m.handle || "");
  return `<button type="button" class="org-row org-link" data-citizen-handle="${handle}" title="Open ${handle}">
      <span class="name">${handle}</span>
      <span class="meta">${escapeHtml(m.member_rank || "")}</span>
    </button>`;
}

function memberSearchBox() {
  return `<input type="search" class="member-search" data-member-search placeholder="Search this org…" value="${escapeHtml(state.memberQuery || "")}" autocomplete="off" aria-label="Search members of this organization">`;
}

function orgMemberRows(memberships) {
  const hits = state.memberSearchHits;
  if (state.memberQuery && hits) {
    const list = (hits.results || []).filter((m) => m && (m.citizen_handle || m.handle) && m.visibility !== "hidden" && m.visibility !== "redacted");
    const total = Number(hits.total) || list.length;
    const pages = Math.max(1, Number(hits.pages) || 1);
    const page = Math.max(1, Number(hits.page) || 1);
    const rows = list.length ? list.map(memberRowButton).join("") : '<span class="chip">No matching members</span>';
    const nav = pages > 1
      ? `<div class="member-pager">
        <button type="button" data-member-search-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>Prev</button>
        <span>${total} match${total === 1 ? "" : "es"} · page ${page}/${pages}</span>
        <button type="button" data-member-search-page="${page + 1}" ${page >= pages ? "disabled" : ""}>Next</button>
      </div>`
      : (total ? `<div class="member-pager"><span>${total} match${total === 1 ? "" : "es"}</span></div>` : "");
    return `<div class="org-list">${memberSearchBox()}${rows}${nav}</div>`;
  }
  const bag = orgMemberBag(memberships);
  const visible = bag.members.filter((m) => m && m.citizen_handle && m.visibility !== "hidden" && m.visibility !== "redacted");
  const viewSize = orgMemberPageSize();
  const total = Math.max(bag.total, visible.length);
  const viewPages = Math.max(1, Math.ceil(total / viewSize) || 1);
  const page = Math.min(Math.max(0, state.memberPage || 0), viewPages - 1);
  state.memberPage = page;
  const apiPer = 50;
  const apiOffset = Math.max(0, (bag.page - 1) * apiPer);
  const start = page * viewSize - apiOffset;
  const slice = visible.slice(Math.max(0, start), Math.max(0, start) + viewSize);
  const rows = slice.length ? slice.map(memberRowButton).join("") : '<span class="chip">No public members</span>';
  const from = total ? page * viewSize + 1 : 0;
  const to = Math.min(total, (page + 1) * viewSize);
  const nav = viewPages > 1
    ? `<div class="member-pager">
        <button type="button" data-member-page="${page - 1}" ${page === 0 ? "disabled" : ""}>Prev</button>
        <span>${from}–${to} of ${total}</span>
        <button type="button" data-member-page="${page + 1}" ${page >= viewPages - 1 ? "disabled" : ""}>Next</button>
      </div>`
    : "";
  return `<div class="org-list">${memberSearchBox()}${rows}${nav}</div>`;
}

function membershipRows(memberships) {
  const list = Array.isArray(memberships) ? memberships : [];
  const visible = list.filter((m) => m && m.organization_sid && m.visibility !== "hidden" && m.visibility !== "redacted");
  if (!visible.length) return '<span class="chip">No public orgs</span>';
  const main = SentryApi.mainMembership(visible);
  const ordered = main ? [main, ...visible.filter((m) => m !== main)] : visible;
  return ordered.map((m) => {
    const cls = m.is_main ? "org-row main org-link" : "org-row org-link";
    const sid = escapeHtml(m.organization_sid);
    return `<button type="button" class="${cls}" data-org-sid="${sid}" title="Open ${sid}">
      <span class="name">${sid}</span>
      <span class="meta">${escapeHtml(m.member_rank || (m.is_main ? "main" : ""))}</span>
    </button>`;
  }).join("");
}

function renderField(kind, fieldId, data) {
  const p = data.profile || {};
  const meta = data.metadata || {};
  const wide = state.settings.density === "wide";
  const textLimit = wide ? 720 : 420;
  if (kind === "citizen") {
    if (fieldId === "title") return kvRow("Title", p.title || "—");
    if (fieldId === "citizen_record") return kvRow("UEE record", p.citizen_record);
    if (fieldId === "enlisted") return kvRow("Enlisted", p.enlisted || "—");
    if (fieldId === "fluency") return kvRow("Fluency", p.fluency);
    if (fieldId === "location") return kvRow("Location", p.location);
    if (fieldId === "website") return kvRow("Website", p.website);
    if (fieldId === "bio") return longText(p.bio, textLimit);
    if (fieldId === "probation") {
      if (p.probation) return kvRow("Probation", p.probation_end ? `until ${p.probation_end}` : "yes");
      return kvRow("Probation", "no");
    }
    if (fieldId === "first_added") return kvRow("First added", shortDate(meta.first_added));
    if (fieldId === "last_fetched") return kvRow("Last fetched", shortDate(meta.last_fetched));
    if (fieldId === "is_archived") return kvRow("Archived", meta.is_archived ? "yes" : "no");
    if (fieldId === "is_stub") return kvRow("Stub", (meta.is_stub || p.is_stub) ? "yes" : "no");
    if (fieldId === "memberships") {
      return wide
        ? `<div class="org-list">${membershipRows(data.memberships)}</div>`
        : `<div class="chips">${membershipChips(data.memberships) || '<span class="chip">No public orgs</span>'}</div>`;
    }
    if (fieldId === "membership_history") return historyRows(data.membership_history);
    if (fieldId === "changes") return changeRows(data.changes);
    if (fieldId === "intel") return renderNotesField(data.intel);
    if (fieldId === "reputation_slider") return renderReputationSlider(data.intel);
    if (fieldId === "reputation_value") return renderReputationValue(data.intel);
    if (fieldId === "tags" || fieldId === "tags_view") return renderTagsView(data.intel);
    if (fieldId === "tags_edit") return renderTagsEdit(data.intel);
    if (fieldId === "notes" || fieldId === "notes_feed") return renderNotesFeed(data.intel);
    if (fieldId === "notes_add") return renderNotesAdd();
    if (fieldId === "links") {
      const handle = p.handle || "";
      const sentryUrl = `https://sentry.wildknightsquadron.com/citizens/${encodeURIComponent(handle)}`;
      const rsiUrl = `https://robertsspaceindustries.com/en/citizens/${encodeURIComponent(handle)}`;
      return `<div class="links">
        <a href="${escapeHtml(sentryUrl)}" data-external>Open in SENTRY</a>
        <a href="${escapeHtml(rsiUrl)}" data-external>Open on RSI</a>
      </div>`;
    }
    return "";
  }
  if (fieldId === "member_count") return kvRow("Members", p.member_count ?? "—");
  if (fieldId === "primary_activity") return kvRow("Primary activity", activityValue(p.primary_activity));
  if (fieldId === "secondary_activity") return kvRow("Secondary activity", activityValue(p.secondary_activity));
  if (fieldId === "description") return longText(p.description, textLimit);
  if (fieldId === "history") return longText(p.history, textLimit);
  if (fieldId === "manifesto") return longText(p.manifesto, textLimit);
  if (fieldId === "charter") return longText(p.charter, textLimit);
  if (fieldId === "first_added") return kvRow("First added", shortDate(meta.first_added));
  if (fieldId === "last_fetched") return kvRow("Last fetched", shortDate(meta.last_fetched));
  if (fieldId === "is_archived") return kvRow("Archived", meta.is_archived ? "yes" : "no");
  if (fieldId === "is_stub") return kvRow("Stub", (meta.is_stub || p.is_stub) ? "yes" : "no");
  if (fieldId === "memberships") return orgMemberRows(data.memberships);
  if (fieldId === "changes") return changeRows(data.changes);
  if (fieldId === "intel") return renderNotesField(data.intel);
  if (fieldId === "reputation_slider") return renderReputationSlider(data.intel);
  if (fieldId === "reputation_value") return renderReputationValue(data.intel);
  if (fieldId === "tags" || fieldId === "tags_view") return renderTagsView(data.intel);
  if (fieldId === "tags_edit") return renderTagsEdit(data.intel);
  if (fieldId === "notes" || fieldId === "notes_feed") return renderNotesFeed(data.intel);
  if (fieldId === "notes_add") return renderNotesAdd();
  if (fieldId === "links") {
    const sid = p.sid || "";
    const sentryUrl = `https://sentry.wildknightsquadron.com/orgs/${encodeURIComponent(sid)}`;
    const rsiUrl = `https://robertsspaceindustries.com/en/orgs/${encodeURIComponent(sid)}`;
    return `<div class="links">
      <a href="${escapeHtml(sentryUrl)}" data-external>Open in SENTRY</a>
      <a href="${escapeHtml(rsiUrl)}" data-external>Open on RSI</a>
    </div>`;
  }
  return "";
}

function renderOrderedFields(kind, data) {
  return enabledFields(kind).map((field) => {
    const html = renderField(kind, field.id, data);
    return html ? `<div class="brief-field" data-field="${escapeHtml(field.id)}">${html}</div>` : "";
  }).join("");
}

function fetchingSpinner(data) {
  if (SentryApi.isFinalized(data)) return "";
  return '<span class="brief-fetch-spin" title="Updating" aria-label="Updating" role="status"></span>';
}

function collapseReportEvents(events) {
  const seen = new Set();
  const out = [];
  for (const item of events || []) {
    if (!item || item.event_kind !== "contact_report") continue;
    const pid = String((item.payload || {}).public_id || "").toUpperCase();
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    out.push(item);
  }
  return out;
}

function reportAvatar(url, label, kind) {
  const letter = String(label || "?").trim().charAt(0).toUpperCase() || "?";
  const cls = kind === "org" ? "contact-av contact-av-org intel-avatar" : "contact-av intel-avatar";
  let src = url;
  if (src && window.SentryApi && SentryApi.avatar) src = SentryApi.avatar(src, "") || src;
  src = String(src || "").trim();
  if (!src) {
    return `<span class="${cls} is-fallback" aria-hidden="true"><span class="contact-av-letter">${escapeHtml(letter)}</span></span>`;
  }
  return `<span class="${cls}" aria-hidden="true"><img src="${escapeHtml(src)}" alt="" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('is-fallback')"><span class="contact-av-letter">${escapeHtml(letter)}</span></span>`;
}

function compactReportPlayers(players) {
  const groups = new Map();
  (players || []).forEach((raw) => {
    const p = typeof raw === "string" ? { handle: raw } : (raw || {});
    const sid = p.org_sid || "";
    const key = sid || `none:${String(p.handle || "").toLowerCase()}`;
    const avatar = p.org_avatar || p.org_avatar_url || "";
    if (!groups.has(key)) {
      groups.set(key, { org_sid: sid, org_name: p.org_name || sid || "Unaffiliated", org_avatar: avatar, players: [] });
    }
    const g = groups.get(key);
    if (!g.org_avatar && avatar) g.org_avatar = avatar;
    if (p.org_name) g.org_name = p.org_name;
    g.players.push(p);
  });
  return [...groups.values()].sort((a, b) => String(a.org_name).localeCompare(String(b.org_name)));
}

function compactReportCard(item) {
  const p = item.payload || {};
  const pid = p.public_id || "";
  const loc = p.location || "—";
  const pane = (label, cls, people, ships) => {
    const groups = compactReportPlayers(people);
    const orgHtml = groups.length
      ? groups.map((g) => {
        const orgAv = reportAvatar(g.org_avatar, g.org_sid || g.org_name, "org");
        const org = g.org_sid
          ? `<a href="https://sentry.wildknightsquadron.com/orgs/${encodeURIComponent(g.org_sid)}" data-external>${orgAv}${escapeHtml(g.org_name)}</a>`
          : `${orgAv}${escapeHtml(g.org_name)}`;
        const lis = g.players.map((pl) => {
          if (!pl.handle) return "";
          const av = reportAvatar(pl.avatar_url, pl.handle, "player");
          return `<li><a href="https://sentry.wildknightsquadron.com/citizens/${encodeURIComponent(pl.handle)}" data-external>${av}${escapeHtml(pl.handle)}</a></li>`;
        }).join("");
        return `<article class="contact-org-card"><h5>${org} <em>x${g.players.length}</em></h5><ul>${lis}</ul></article>`;
      }).join("")
      : `<p class="muted">None listed.</p>`;
    const shipLine = (ships || []).length
      ? (ships || []).map((s) => `${escapeHtml(s.name)} x${s.qty || 1}`).join(", ")
      : "None listed.";
    return `<section class="contact-force-panel ${cls}"><h3>${label}</h3>
      <h4>Players / orgs</h4><div class="contact-org-grid">${orgHtml}</div>
      <h4>Ships</h4><p class="contact-feed-ships">${shipLine}</p></section>`;
  };
  return `<article class="contact-feed-card" data-report-id="${escapeHtml(pid)}">
    <p class="contact-view-loc"><button type="button" class="linkish" data-open-report="${escapeHtml(pid)}">${escapeHtml(pid)}</button>
      · <strong>Location</strong> ${escapeHtml(loc)}</p>
    <div class="contact-view-forces contact-feed-forces">
      ${pane("Friendly", "contact-force-friendly", p.friendly_players, p.friendly_ships)}
      ${pane("Non-friendly", "contact-force-hostile", p.hostile_players, p.hostile_ships)}
    </div>
    <p class="contact-view-actions">
      <button type="button" class="ghost" data-open-report="${escapeHtml(pid)}">Open</button>
      <button type="button" class="ghost" data-edit-report="${escapeHtml(pid)}">Edit</button>
    </p>
  </article>`;
}

function renderBriefReports(data) {
  const reports = collapseReportEvents(data.reports || []);
  if (!reports.length) return "";
  return `<div class="brief-reports"><h2>Contact reports</h2>${reports.map(compactReportCard).join("")}</div>`;
}

function renderCitizen(data) {
  const p = data.profile || {};
  const img = SentryApi.avatar(
    p.avatar_url,
    "https://cdn.robertsspaceindustries.com/static/images/account/avatar_default_big.jpg",
  );
  const handle = p.handle || "";
  const fields = renderOrderedFields("citizen", data);
  state.currentBrief = { type: "citizen", data };
  $("brief").hidden = false;
  $("brief").innerHTML = `
    <div class="brief-head">
      <img src="${escapeHtml(img)}" alt="">
      <div>
        <h1><span class="brief-title">${escapeHtml(p.display_name || handle)}</span>${fetchingSpinner(data)}</h1>
        <div class="sub">${escapeHtml(handle)}<span id="brief-acts"></span></div>
      </div>
    </div>
    <div class="brief-fields">${fields}</div>
    ${renderBriefReports(data)}`;
  if (window.SentryMentions) {
    SentryMentions.bind($("brief"));
    if (SentryMentions.autogrowAll) SentryMentions.autogrowAll($("brief"));
  }
  bindShareOnBrief($("brief"));
  briefMainOrgActivities(data, handle);
}

// 0.1.120: main org's activities as chips on a citizen brief (Appearance setting).
function briefMainOrgActivities(data, handle) {
  if (state.settings.showOrgActivities !== true || !window.OrgActivities || !SentryApi.org) return;
  const main = SentryApi.mainMembership((data.memberships || []).filter((m) => m && m.visibility !== "hidden" && m.visibility !== "redacted"));
  const sid = main && main.organization_sid;
  if (!sid) return;
  SentryApi.org(sid).then((rec) => {
    const host = $("brief-acts");
    const cur = state.currentBrief && state.currentBrief.data && state.currentBrief.data.profile;
    if (!host || !cur || cur.handle !== handle) return;
    host.innerHTML = OrgActivities.chipsHtml(OrgActivities.fromRecord(rec), { sid });
  }).catch(() => {});
}

function renderOrg(data) {
  const p = data.profile || {};
  const img = SentryApi.avatar(
    p.avatar_url,
    "https://cdn.robertsspaceindustries.com/static/images/organization/defaults/logo/club.jpg",
  );
  const sid = p.sid || "";
  const fields = renderOrderedFields("organization", data);
  state.currentBrief = { type: "organization", data };
  $("brief").hidden = false;
  $("brief").innerHTML = `
    <div class="brief-head">
      <img src="${escapeHtml(img)}" alt="">
      <div>
        <h1><span class="brief-title">${escapeHtml(p.name || sid)}</span>${fetchingSpinner(data)}</h1>
        <div class="sub">${escapeHtml(sid)}${state.settings.showOrgActivities === true && window.OrgActivities ? OrgActivities.chipsHtml(OrgActivities.fromRecord(data), { sid }) : ""}</div>
      </div>
    </div>
    <div class="brief-fields">${fields}</div>
    ${renderBriefReports(data)}`;
  if (window.SentryMentions) {
    SentryMentions.bind($("brief"));
    if (SentryMentions.autogrowAll) SentryMentions.autogrowAll($("brief"));
  }
  bindShareOnBrief($("brief"));
}

function focusMemberSearch() {
  const box = document.querySelector("[data-member-search]");
  if (!box) return;
  box.focus();
  const n = box.value.length;
  try { box.setSelectionRange(n, n); } catch { /* ignore */ }
}

async function runOrgMemberSearch(query, page) {
  if (!state.currentBrief || state.currentBrief.type !== "organization") return;
  const q = String(query || "").trim();
  state.memberQuery = q;
  if (!q) {
    state.memberSearchHits = null;
    renderOrg(state.currentBrief.data);
    focusMemberSearch();
    return;
  }
  const sid = (state.currentBrief.data.profile || {}).sid;
  if (!sid) return;
  const token = ++state.memberSearchToken;
  const size = Math.max(6, orgMemberPageSize());
  try {
    const data = await SentryApi.search(q, {
      type: "citizen",
      org: sid,
      org_status: "active",
      page: Math.max(1, Number(page) || 1),
      per_page: size,
      skipCache: true,
    });
    if (token !== state.memberSearchToken) return;
    state.memberSearchHits = data || { results: [], page: 1, pages: 1, total: 0 };
    renderOrg(state.currentBrief.data);
    focusMemberSearch();
  } catch (err) {
    if (token !== state.memberSearchToken) return;
    setStatus(err.message || "Member search failed.", "error");
  }
}

async function showOrgMemberPage(nextPage) {
  if (!state.currentBrief || state.currentBrief.type !== "organization") return;
  if (state.memberQuery) {
    await runOrgMemberSearch(state.memberQuery, nextPage);
    return;
  }
  const data = state.currentBrief.data;
  const bag = orgMemberBag(data.memberships);
  const viewSize = orgMemberPageSize();
  const total = Math.max(bag.total, bag.members.length);
  const viewPages = Math.max(1, Math.ceil(total / viewSize));
  const page = Math.min(Math.max(0, Number(nextPage) || 0), viewPages - 1);
  const apiPer = 50;
  const wantApi = Math.floor((page * viewSize) / apiPer) + 1;
  if (wantApi !== bag.page && (bag.pages > 1 || total > bag.members.length)) {
    const sid = (data.profile || {}).sid;
    if (sid) {
      const fresh = await SentryApi.org(sid, { page: wantApi });
      if (fresh && fresh.memberships) data.memberships = fresh.memberships;
    }
  }
  state.memberPage = page;
  renderOrg(data);
}

function intelFingerprint(intel) {
  if (!intel) return "";
  const notes = (block) => ((block && block.notes) || []).map((n) => [n.id, n.body, n.updated_at]);
  return JSON.stringify({
    own: intel.own && { tags: intel.own.tags, reputation: intel.own.reputation, notes: notes(intel.own) },
    org: intel.org && { tags: intel.org.tags, reputation: intel.org.reputation, notes: notes(intel.org) },
    incoming: intel.incoming && { tags: intel.incoming.tags, notes: notes(intel.incoming) },
    summary: intel.summary,
  });
}

function stopIntelWatch() {
  state.intelPoll += 1;
  if (state.intelTimer) {
    clearInterval(state.intelTimer);
    state.intelTimer = null;
  }
}

function startIntelWatch() {
  stopIntelWatch();
  if (!state.signedIn) return;
  const token = ++state.intelPoll;
  const tick = async () => {
    if (token !== state.intelPoll) return;
    const brief = state.currentBrief;
    if (!brief || !brief.data) return;
    const type = brief.type;
    const profile = brief.data.profile || {};
    const id = type === "organization" ? profile.sid : profile.handle;
    if (!id) return;
    try {
      const intel = await SentryApi.intel(type, id);
      if (token !== state.intelPoll) return;
      let reports = brief.data.reports || [];
      try {
        const feed = await SentryApi.targetFeed(type, id);
        reports = collapseReportEvents(feed.events || []);
      } catch { /* keep */ }
      const sameIntel = intelFingerprint(intel) === intelFingerprint(brief.data.intel);
      const sameReports = JSON.stringify((brief.data.reports || []).map((r) => (r.payload || {}).public_id))
        === JSON.stringify(reports.map((r) => (r.payload || {}).public_id));
      if (sameIntel && sameReports) return;
      brief.data.intel = intel;
      brief.data.reports = reports;
      if (type === "organization") renderOrg(brief.data);
      else renderCitizen(brief.data);
    } catch {
      /* keep the last paint */
    }
  };
  state.intelTimer = setInterval(tick, 8000);
}

function isEmbedSearch() {
  try {
    if (window.SentryPreviewHud && window.SentryPreviewHud.isEmbed()) return true;
  } catch { /* ignore */ }
  try {
    return new URLSearchParams(window.location.search).get("embed") === "1";
  } catch {
    return false;
  }
}

function briefQueryId() {
  try {
    return String(new URLSearchParams(window.location.search).get("brief") || "").trim();
  } catch {
    return "";
  }
}

function briefQueryType() {
  try {
    const type = String(new URLSearchParams(window.location.search).get("briefType") || "").trim();
    return type === "organization" ? "organization" : "citizen";
  } catch {
    return "citizen";
  }
}

function setNoteEditing(row, on) {
  if (!row) return;
  const form = row.querySelector(".intel-edit-note");
  const body = row.querySelector(".intel-note-body");
  const toggle = row.querySelector("[data-edit-toggle]");
  row.classList.toggle("is-editing", Boolean(on));
  if (form) form.hidden = !on;
  if (body) body.hidden = Boolean(on);
  if (toggle) toggle.hidden = Boolean(on);
  if (on && form && window.SentryMentions && SentryMentions.autogrowAll) {
    SentryMentions.autogrowAll(form);
  }
}

async function loadBrief(type, id, opts) {
  if (state.inlineFeedOn) hideInlineFeed();
  if (isEmbedSearch()) {
    const box = $("results");
    if (box) box.hidden = true;
  }
  const poll = Boolean(opts && opts.poll);
  if (!poll) setStatus("Loading brief…");
  const skipCache = Boolean(opts && opts.skipCache);
  const token = ++state.briefPoll;
  try {
    if (type === "organization") {
      const prevSid = state.currentBrief && state.currentBrief.type === "organization"
        ? String((state.currentBrief.data.profile || {}).sid || "").toLowerCase()
        : "";
      if (prevSid !== String(id || "").toLowerCase()) {
        state.memberPage = 0;
        state.memberQuery = "";
        state.memberSearchHits = null;
      }
      const data = await SentryApi.org(id, { skipCache });
      data.intel = await SentryApi.intel("organization", id);
      try {
        const feed = await SentryApi.targetFeed("organization", id);
        data.reports = collapseReportEvents(feed.events || []);
      } catch {
        data.reports = [];
      }
      renderOrg(data);
    } else {
      const data = await SentryApi.citizen(id, { skipCache });
      data.intel = await SentryApi.intel("citizen", id);
      try {
        const feed = await SentryApi.targetFeed("citizen", id);
        data.reports = collapseReportEvents(feed.events || []);
      } catch {
        data.reports = [];
      }
      renderCitizen(data);
      state.briefCache.set(String(id).toLowerCase(), data);
      boundMap(state.briefCache, 400);
    }
    if (opts && opts.collapse && state.settings.collapseResultsOnSelect) {
      const box = $("results");
      if (box) box.hidden = true;
    }
    await persist({ lastBriefType: type, lastBriefId: String(id || "") });
    rememberBrief(type, id, String(id || ""));
    fitPanes();
    const current = state.currentBrief && state.currentBrief.data;
    if (current && !SentryApi.isFinalized(current) && token === state.briefPoll) {
      if (!poll) setStatus("");
      setTimeout(() => {
        if (token !== state.briefPoll) return;
        loadBrief(type, id, { skipCache: true, poll: true });
      }, 5000);
    } else {
      setStatus("");
    }
    startIntelWatch();
  } catch (err) {
    setStatus(err.status === 404 ? "Not found on SENTRY / RSI." : `Lookup failed (${err.message}).`, "error");
  }
}

async function runSearch(query, opts) {
  const q = String(query || "").trim();
  if (!q) {
    if (state.feedWindowOpen) return;
    showInlineFeed();
    return;
  }
  hideInlineFeed();
  if (q.length < 2) return;
  const token = ++state.searchPoll;
  setStatus("Searching…");
  try {
    const scope = searchScopeNow();
    const type = scope === "citizens" ? "citizen" : scope === "orgs" ? "organization" : undefined;
    const data = await SentryApi.search(q, { type, skipCache: true });
    if (token !== state.searchPoll) return;
    let results = (data && data.results) || [];
    if (scope === "citizens") results = results.filter((item) => item.type === "citizen");
    if (scope === "orgs") results = results.filter((item) => item.type === "organization");
    if (state.settings.searchFromContacts === true && native && native.listContacts) {
      try {
        const list = await native.listContacts();
        results = preferContacts(results, (list || []).filter((r) => r.kind !== "ship").map((r) => r.handle));
      } catch { /* keep order */ }
    }
    if (!state.settings.showPendingResults) {
      results = results.filter((item) => item.status !== "pending");
    }
    await persist({ lastQuery: q });
    renderResults(results);
    if (!results.length) {
      setStatus(data && data.finalized === false ? "" : "No matches.", data && data.finalized === false ? "" : "error");
      if (!(opts && opts.keepBrief)) $("brief").hidden = true;
    } else {
      setStatus("");
      if (state.signedIn && results.length) {
        const items = results.slice(0, 12).map((r) => ({
          type: r.type,
          id: r.type === "organization" ? r.sid : r.handle,
        }));
        state.intelCache = createLruMap(new Map(Object.entries(await SentryApi.summaries(items))));
        boundMap(state.intelCache, 400);
      } else {
        state.intelCache = createLruMap();
      }
      const exact = results.find((r) =>
        (r.handle && r.handle.toLowerCase() === q.toLowerCase()) ||
        (r.sid && r.sid.toLowerCase() === q.toLowerCase()),
      ) || results[0];
      if (!(opts && opts.skipBrief)) {
        await loadBrief(exact.type, exact.type === "organization" ? exact.sid : exact.handle, { skipCache: true });
      }
    }
    if (data && data.finalized === false && token === state.searchPoll) {
      setTimeout(() => {
        if (token !== state.searchPoll) return;
        runSearch(q, { skipBrief: Boolean(state.currentBrief), keepBrief: true });
      }, 5000);
    }
  } catch (err) {
    if (token !== state.searchPoll) return;
    setStatus(`Search failed (${err.message}).`, "error");
  }
}

async function persist(patch) {
  if (native) {
    state.settings = await native.setSettings(patch);
  } else {
    Object.assign(state.settings, patch);
    if (bus) bus.postMessage({ type: "settings", settings: { ...state.settings } });
  }
}

function rerenderBrief() {
  if (!state.currentBrief || !state.currentBrief.data) return;
  if (state.currentBrief.type === "organization") renderOrg(state.currentBrief.data);
  else renderCitizen(state.currentBrief.data);
  fitPanes();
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
  paintPinButton(Boolean(state.settings.alwaysOnTop));
}

// 0.1.137: the Pin button reflects the saved keep-on-top setting and stays
// in sync with the Options checkbox (both write alwaysOnTop; broadcasts and
// settings:set replies repaint it).
function paintPinButton(pinned) {
  const btn = $("btn-pin");
  if (!btn) return;
  btn.title = pinned ? "Unpin" : "Pin (keep on top)";
  btn.setAttribute("aria-pressed", pinned ? "true" : "false");
}

async function applyRemoteSettings(next) {
  if (!next || typeof next !== "object") return;
  const scannerWas = Boolean(state.settings.scannerEnabled);
  const sourceWas = state.settings.captureSourceId;
  const debugWas = Boolean(state.settings.readerDebug);
  const globalTagsWas = overlayGlobalTagsEnabled();
  const globalContactsWas = Boolean(state.settings.includeGlobalChatContacts);
  const engineWas = state.settings.nameReaderEngine;
  const signedWas = Boolean(state.settings.signedIn || state.signedIn);
  state.settings = next;
  // Keep the Pin button in sync when the setting changes elsewhere (Options).
  if ($("btn-pin")) paintPinButton(Boolean(next.alwaysOnTop));
  applyDensity(next.density);
  applyClickThroughUi(Boolean(next.clickThrough));
  if (window.SentryPreviewHud) window.SentryPreviewHud.apply(next);
  setSearchScope(["citizens", "orgs", "all"].includes(next.searchScope) ? next.searchScope : next.searchCitizensOnly !== false);
  renderRecent();
  if (state.paneBar) state.paneBar.render();
  applyOrientation();
  if (window.SentryApi && SentryApi.applySettings) SentryApi.applySettings(next);
  const signedNow = Boolean(next.signedIn);
  if (signedNow !== signedWas) {
    await syncNavcom();
    state.intelCache = createLruMap();
    if (state.currentBrief && state.currentBrief.data) {
      const type = state.currentBrief.type;
      const profile = state.currentBrief.data.profile || {};
      const id = type === "organization" ? profile.sid : profile.handle;
      if (id) await loadBrief(type, id);
    }
  }
  rerenderBrief();
  renderUpdate(state.lastUpdate || {});
  paintSourceToggles();
  // TEL-138-05 (): the panel follows the telemetry switch and the state
  // that rides along in every settings payload.
  applyMyShipState(next);
  // TEL-138-06 (): the warning pop-ups follow the telemetry switch too
  // (the settings payload carries the warning snapshot; null while off).
  if (next.gameTelemetryWarningState !== undefined) {
    state.lastWarningsPayload = { gameTelemetryWarnings: next.gameTelemetryWarningState };
    applyGameTelemetryWarnings(state.lastWarningsPayload);
  }
  if (
    Boolean(next.scannerEnabled) !== scannerWas
    || (next.scannerEnabled && next.captureSourceId !== sourceWas)
    || (next.scannerEnabled && Boolean(next.readerDebug) !== debugWas)
  ) {
    await setScanner(Boolean(next.scannerEnabled), { fromRemote: true });
  } else if (
    IS_READER_HOST
    && (overlayGlobalTagsEnabled() !== globalTagsWas
      || Boolean(next.includeGlobalChatContacts) !== globalContactsWas
      || String(next.nameReaderEngine || "iris") !== String(engineWas || "iris"))
    && typeof NameReader !== "undefined" && NameReader.updateOptions
  ) {
    // The shared model's globalChat switch, the global chat valve, and the
    // name reader engine apply live.
    NameReader.updateOptions({
      includeGlobalTags: overlayGlobalTagsEnabled(),
      includeGlobalContacts: Boolean(next.includeGlobalChatContacts),
      nameReaderEngine: next.nameReaderEngine,
    });
    readerLog("info", `global chat options tags=${overlayGlobalTagsEnabled()} contacts=${Boolean(next.includeGlobalChatContacts)}`);
  }
}

// TEL-138-05 (): local My Ship panel in the full window. The exported
// state arrives from the main process (never raw frames); telemetry off
// hides the panel. Absent fields are hidden by the panel module.
function applyMyShipState(payload) {
  const panel = $("my-ship-panel");
  if (!panel || !window.SentryMyShipPanel) return;
  const enabled = Boolean(state.settings && state.settings.gameTelemetryEnabled);
  const st = payload && payload.myShipState ? payload.myShipState : null;
  const shown = window.SentryMyShipPanel.update(panel, st, enabled);
  panel.hidden = !shown;
}

// TEL-138-06 (): local survival/ship warning pop-ups in the full
// window. The snapshot arrives from the main process (warning ids, labels
// and fire times only); telemetry off hides the layer. A short repaint
// timer expires toasts locally between pushes.
function applyGameTelemetryWarnings(payload) {
  const container = $("warning-toasts");
  if (!container || !window.SentryWarningToasts) return;
  const enabled = Boolean(state.settings && state.settings.gameTelemetryEnabled);
  const snap = payload && payload.gameTelemetryWarnings ? payload.gameTelemetryWarnings : null;
  const shown = window.SentryWarningToasts.update(container, snap, enabled, Date.now());
  container.hidden = !shown.length;
}

function startWarningToastRepaint() {
  if (state.warningsRepaintTimer) return;
  state.warningsRepaintTimer = setInterval(() => {
    try { applyGameTelemetryWarnings(state.lastWarningsPayload); } catch { /* ignore */ }
  }, 1000);
}

function rememberUnknown(handle, ttlMs) {
  const key = String(handle || "").toLowerCase();
  if (!key) return;
  const ttl = Number(ttlMs);
  const ms = Number.isFinite(ttl) && ttl > 0
    ? ttl
    : (SentryApi.missTtlMs ? SentryApi.missTtlMs(404) : 10 * 60 * 1000);
  state.unknownHandles.set(key, { at: Date.now(), ttl: ms });
  boundMap(state.unknownHandles, 500);
}

function isUnknownHandle(handle) {
  const key = String(handle || "").toLowerCase();
  const hit = state.unknownHandles.get(key);
  if (!hit) return false;
  const at = typeof hit === "number" ? hit : Number(hit.at) || 0;
  const ttl = typeof hit === "number" ? 10 * 60 * 1000 : (Number(hit.ttl) || 10 * 60 * 1000);
  if (Date.now() - at > ttl) {
    state.unknownHandles.delete(key);
    return false;
  }
  return true;
}

async function applyHud(tags) {
  if (state.hudPass) {
    state.hudQueued = tags;
    return;
  }
  state.hudPass = applyHudPass(tags);
  try {
    await state.hudPass;
  } finally {
    state.hudPass = null;
    if (state.hudQueued) {
      const next = state.hudQueued;
      state.hudQueued = null;
      applyHud(next);
    }
  }
}

function reportOcrNegative(tag, reason) {
  const key = String((tag && tag.handle) || "").toLowerCase();
  if (!key || state.ocrReported.has(key)) return;
  state.ocrReported.add(key);
  boundSet(state.ocrReported, 500);
  if (!state.signedIn || !SentryApi.reportOcrSample) return;
  SentryApi.reportOcrSample({
    handle: tag.handle,
    ocr_text: tag.ocrText || tag.handle,
    false_positive: true,
    presentation: tag.source || "world",
    crop_png: tag.screenshotPng || "",
    source: reason || "overlay-api-negative",
    box: { source: reason || "overlay-api-negative", handle: tag.handle },
  }).catch(() => {});
}

// Resolve an OCR'd chat name to one real citizen .
// Candidates go in tiers: what OCR showed, then look-alike repairs (1/l/I,
// 0/O...), then separator edits (an underscore only where OCR saw a gap).
// Within a tier a candidate is accepted only if it is the ONLY one that
// resolves; if several resolve (SynthAlfa vs SynthA1fa) the spelling
// OCR produced most often across frames wins once seen 2+ times, otherwise
// nothing is accepted yet.
function noteOcrVotes(tags) {
  if (!state.ocrVotes) state.ocrVotes = new Map();
  for (const tag of tags) {
    const key = String(tag.handle || "").toLowerCase();
    if (key) state.ocrVotes.set(key, (state.ocrVotes.get(key) || 0) + 1);
  }
  boundMap(state.ocrVotes, 2000);
}

async function resolveCandidate(name, opts) {
  const key = String(name || "").toLowerCase();
  if (!key || isUnknownHandle(key)) return null;
  const cached = state.briefCache.get(key);
  if (cached) return cached;
  try {
    const brief = await SentryApi.citizen(name, { hudLookup: true });
    if (SentryApi.isConfirmedCitizen(brief)) return brief;
    rememberUnknown(name, SentryApi.missTtlMs ? SentryApi.missTtlMs(404) : 10 * 60 * 1000);
    return null;
  } catch (err) {
    if (err && (err.status === 404 || err.status === 400)) {
      rememberUnknown(name, SentryApi.missTtlMs ? SentryApi.missTtlMs(404) : 10 * 60 * 1000);
      return null;
    }
    if (opts && opts.soft) return null; // a failed look-alike check never sinks a good read
    throw err;
  }
}

function canonicalHandle(brief, fallback) {
  // profile.handle is the RSI handle (lower-cased); display_name is the
  // moniker, which is NOT a handle. Keep the candidate's casing when equal.
  const h = String(((brief && brief.profile) || {}).handle || "").trim();
  if (!h || h.toLowerCase() === String(fallback || "").toLowerCase()) return fallback;
  return h;
}

// Names SENTRY has no record of yet . Re-requested without
// scrape=0 so the server queues an RSI fetch, with backoff 30s, 1m, 2m, then
// every 5m, for up to an hour. Added to contacts once finalized and not a stub.
const PENDING_BACKOFF_MS = [30e3, 60e3, 120e3, 300e3];
const PENDING_MAX_AGE_MS = 60 * 60 * 1000;
const PENDING_MAX = 40;
const PENDING_HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,59}$/;

function queuePendingName(name, contact) {
  const NP = window.NameParse || {};
  const key = String(name || "").toLowerCase();
  if (!state.pendingNames) state.pendingNames = new Map();
  if (!PENDING_HANDLE_RE.test(String(name || "")) || state.pendingNames.has(key)) return false;
  if (NP.isCommonWord && NP.isCommonWord(name)) return false;
  if (state.pendingDone && state.pendingDone.has(key)) return false;
  if (state.pendingNames.size >= PENDING_MAX) return false;
  state.pendingNames.set(key, { name: String(name), tries: 0, next: Date.now(), first: Date.now(), contact: contact !== false });
  readerLog("info", `pending: ${name} not in SENTRY yet; asking SENTRY to fetch it`);
  return true;
}

function pendingReady(brief) {
  return SentryApi.isConfirmedCitizen(brief) && (!SentryApi.isFinalized || SentryApi.isFinalized(brief));
}

async function pollPendingNames(now = Date.now()) {
  if (!state.pendingNames || !state.pendingNames.size) return [];
  if (!state.pendingDone) state.pendingDone = new Set();
  const added = [];
  let budget = 2; // at most two requests per reader pass
  for (const [key, p] of [...state.pendingNames]) {
    if (budget <= 0) break;
    if (now - p.first > PENDING_MAX_AGE_MS) {
      state.pendingNames.delete(key);
      state.pendingDone.add(key);
      readerLog("info", `pending: gave up on ${p.name} after 1h`);
      continue;
    }
    if (p.next > now) continue;
    budget -= 1;
    let brief = null;
    let status = 0;
    try {
      brief = await SentryApi.citizen(p.name, { skipCache: true });
    } catch (err) {
      status = (err && err.status) || 0;
    }
    if (brief && pendingReady(brief)) {
      const canon = canonicalHandle(brief, p.name);
      state.pendingNames.delete(key);
      state.pendingDone.add(key);
      state.unknownHandles.delete(key);
      if (!state.ocrResolved) state.ocrResolved = new Map();
      state.ocrResolved.set(key, canon);
      state.briefCache.set(canon.toLowerCase(), brief);
      boundMap(state.ocrResolved, 500);
      boundMap(state.briefCache, 400);
      // 0.1.118: lookup-only names (toggle off) are cached, not added to Contacts.
      if (p.contact !== false) added.push(canon);
      readerLog("info", `pending: ${p.name} is now in SENTRY; ${p.contact !== false ? "added" : "cached (lookup only)"}`);
      continue;
    }
    if (status === 404 || status === 400) {
      // RSI itself has no such citizen: an OCR misread. Stop asking.
      state.pendingNames.delete(key);
      state.pendingDone.add(key);
      readerLog("info", `pending: ${p.name} does not exist on RSI; dropped`);
      continue;
    }
    p.tries += 1;
    p.next = now + PENDING_BACKOFF_MS[Math.min(p.tries - 1, PENDING_BACKOFF_MS.length - 1)];
  }
  if (added.length && native && native.recordContacts) await native.recordContacts(added);
  return added;
}

// Text before a name sometimes gets glued on ("onsSynthArgos",
// "isLoesLlSynthDevil"). If the read ends with a name already confirmed, or
// one read on its own in 2+ frames, that stable form is tried right after the
// exact read.
function stableSuffix(read) {
  const low = String(read || "").toLowerCase();
  let best = "";
  const consider = (key) => {
    if (key.length >= 5 && key.length < low.length && low.endsWith(key) && key.length > best.length) best = key;
  };
  if (state.ocrResolved) for (const key of state.ocrResolved.keys()) consider(key);
  if (state.ocrVotes) for (const [key, n] of state.ocrVotes) if (n >= 2) consider(key);
  return best ? String(read).slice(-best.length) : "";
}

async function lookupWithVariants(tag) {
  const NP = window.NameParse || {};
  const read = String(tag.handle || "");
  if (!state.ocrResolved) state.ocrResolved = new Map();
  const known = state.ocrResolved.get(read.toLowerCase());
  if (known && state.briefCache.get(known.toLowerCase())) {
    tag.ocrHandle = read;
    tag.handle = known;
    return state.briefCache.get(known.toLowerCase());
  }
  const stable = stableSuffix(read);
  const alts = [...(stable ? [stable] : []), ...(Array.isArray(tag.alts) ? tag.alts : [])];
  const gapAlts = alts.filter((a) => a.includes("_") && !read.includes("_"));
  const plainAlts = alts.filter((a) => !gapAlts.includes(a));
  const look = (h) => (NP.lookalikeVariants ? NP.lookalikeVariants(h, 6) : []);
  const sep = (h) => (NP.separatorVariants ? NP.separatorVariants(h) : []);
  const tiers = [
    [read, ...plainAlts],
    [...look(read), ...plainAlts.flatMap((a) => look(a))],
    [...gapAlts, ...sep(read)],
  ];
  const tried = new Set();
  for (let t = 0; t < tiers.length; t += 1) {
    const cands = tiers[t].filter((c) => c && !tried.has(c.toLowerCase()));
    cands.forEach((c) => tried.add(c.toLowerCase()));
    const hits = [];
    for (const c of cands) {
      const brief = await resolveCandidate(c);
      if (brief) {
        const canon = canonicalHandle(brief, c);
        if (!hits.some((h) => h.canon.toLowerCase() === canon.toLowerCase())) hits.push({ cand: c, canon, brief });
      }
    }
    // An exact read that resolves is still checked against its 1/l/I/0/O
    // look-alikes before it is trusted.
    if (t === 0 && hits.length === 1) {
      for (const c of look(read)) {
        if (tried.has(c.toLowerCase())) continue;
        tried.add(c.toLowerCase());
        const brief = await resolveCandidate(c, { soft: true });
        if (brief) {
          const canon = canonicalHandle(brief, c);
          if (!hits.some((h) => h.canon.toLowerCase() === canon.toLowerCase())) hits.push({ cand: c, canon, brief });
        }
      }
    }
    if (!hits.length) continue;
    let pick = null;
    if (hits.length === 1) {
      pick = hits[0];
    } else {
      const votes = (h) => (state.ocrVotes && state.ocrVotes.get(h.cand.toLowerCase())) || 0;
      const ranked = [...hits].sort((a, b) => votes(b) - votes(a));
      if (votes(ranked[0]) >= 2 && votes(ranked[0]) > votes(ranked[1])) pick = ranked[0];
      readerLog("info", `ambiguous ${read}: ${hits.map((h) => `${h.canon}(${votes(h)})`).join(" / ")} -> ${pick ? pick.canon : "wait"}`);
      if (!pick) {
        const e = new Error("ambiguous");
        e.status = 409;
        throw e;
      }
    }
    if (pick.canon !== read) readerLog("info", `matched ${read} as ${pick.canon}`);
    state.ocrResolved.set(read.toLowerCase(), pick.canon);
    state.briefCache.set(pick.canon.toLowerCase(), pick.brief);
    boundMap(state.ocrResolved, 500);
    boundMap(state.briefCache, 400);
    tag.ocrHandle = read;
    tag.handle = pick.canon;
    return pick.brief;
  }
  // Nothing matched in SENTRY yet. A name read the same way in 2+ frames is
  // queued so SENTRY fetches it from RSI and the reader re-checks it later.
  const votes = (state.ocrVotes && state.ocrVotes.get(read.toLowerCase())) || 0;
  if (votes >= 2 && !stable) queuePendingName(read, tag.contact !== false);
  const e = new Error("not found");
  e.status = 404;
  throw e;
}

// 0.1.110: names skipped while lookups are backing off are queued here and
// retried on the next passes instead of being dropped silently.
const DEFERRED_LOOKUP_MAX = 40;
const DEFERRED_LOOKUP_MAX_AGE_MS = 15 * 60 * 1000;
const DEFERRED_LOOKUPS_PER_PASS = 10;

function deferLookup(tag, now = Date.now()) {
  const key = String((tag && tag.handle) || "").toLowerCase();
  if (!key) return false;
  if (!state.deferredLookups) state.deferredLookups = new Map();
  const cur = state.deferredLookups.get(key);
  if (cur) { cur.tag = { ...tag }; return false; }
  if (state.deferredLookups.size >= DEFERRED_LOOKUP_MAX) {
    const oldest = state.deferredLookups.keys().next().value;
    state.deferredLookups.delete(oldest);
  }
  state.deferredLookups.set(key, { tag: { ...tag }, at: now });
  return true;
}

function mergeDeferredLookups(tags, now = Date.now()) {
  const out = [...(tags || [])];
  const q = state.deferredLookups;
  if (!q || !q.size) return out;
  if (SentryApi.isBusy && SentryApi.isBusy()) return out;
  const seen = new Set(out.map((t) => String(t.handle || "").toLowerCase()));
  let added = 0;
  for (const [key, d] of [...q]) {
    if (now - d.at > DEFERRED_LOOKUP_MAX_AGE_MS) { q.delete(key); continue; }
    if (seen.has(key)) continue;
    if (added >= DEFERRED_LOOKUPS_PER_PASS) break;
    out.push({ ...d.tag, contact: d.tag.contact, deferred: true });
    seen.add(key);
    added += 1;
  }
  if (added) readerLog("info", `retrying ${added} queued lookup(s) after backoff`);
  return out;
}

async function applyHudPass(tags) {
  try {
    await applyHudPassInner(tags);
  } catch (err) {
    readerLog("error", `pass failed: ${err && (err.stack || err.message) || err}`.slice(0, 400));
  }
}

// 0.1.118: shared players the receiver's source toggles kept OFF the contact
// lists are still looked up with SENTRY (and cached) so profiles are ready.
// One lookup per tick on the lookup lane; backoff (429) simply pauses the queue.
const SHARED_LOOKUP_MAX = 200;
const SHARED_LOOKUP_TICK_MS = 1500;
const sharedLookupQueue = new Map();
let sharedLookupTimer = null;
function queueSharedLookups(handles) {
  for (const h of Array.isArray(handles) ? handles : []) {
    const name = String(h || "").trim();
    const key = name.toLowerCase();
    if (!name || state.briefCache.has(key) || sharedLookupQueue.has(key)) continue;
    if (sharedLookupQueue.size >= SHARED_LOOKUP_MAX) break;
    sharedLookupQueue.set(key, name);
  }
  if (sharedLookupQueue.size && !sharedLookupTimer) sharedLookupTimer = setTimeout(drainSharedLookup, SHARED_LOOKUP_TICK_MS);
}
async function drainSharedLookup() {
  sharedLookupTimer = null;
  const next = sharedLookupQueue.entries().next();
  if (next.done) return;
  const [key, name] = next.value;
  let retryLater = false;
  try {
    if (!state.briefCache.has(key)) {
      const brief = await SentryApi.citizen(name, { hudLookup: true });
      if (brief) {
        state.briefCache.set(key, brief);
        boundMap(state.briefCache, 400);
      }
    }
  } catch (err) {
    retryLater = Boolean(err && (err.status === 429 || /429|backoff|too many/i.test(String(err.message || ""))));
  }
  if (!retryLater) sharedLookupQueue.delete(key);
  if (sharedLookupQueue.size) sharedLookupTimer = setTimeout(drainSharedLookup, retryLater ? 30000 : SHARED_LOOKUP_TICK_MS);
}
if (IS_READER_HOST && native && native.onSharedLookupOnly) native.onSharedLookupOnly(queueSharedLookups);

// 0.1.118: reader contact origin. 0.1.121: global chat or HUD / scan only; names
// from other chat-region tags (party, org, friends) count as name reader (hud).
function readerOrigin(tag) {
  const ch = String((tag && tag.channel) || "").toUpperCase();
  if (ch === "GLOBAL" || (tag && tag.global === true)) return "global_chat";
  return "hud";
}

// 0.1.138 (OPT-138-08): party membership for tag classification comes from
// the contact rows (row.party, same flag the contacts table shows), never a
// second party detector. Missing native/rows simply classify without party
// handles (the PARTY chat-channel rule still applies).
function partyHandlesFromContacts(rows) {
  const set = new Set();
  if (!NameTagType || !Array.isArray(rows)) return set;
  for (const row of rows) {
    if (!row || !row.party) continue;
    const key = String(row.handle || "").trim().toLowerCase();
    if (key) set.add(key);
  }
  return set;
}

// 0.1.138 (OPT-138-16): hostile handles from the contact rows
// (row.hostile, same flag the contacts table shows), for the red
// outline on hostile name tags. Never a second hostile detector.
function hostileHandlesFromContacts(rows) {
  const set = new Set();
  if (!NameTagType || !Array.isArray(rows)) return set;
  for (const row of rows) {
    if (!row || !row.hostile) continue;
    const key = String(row.handle || "").trim().toLowerCase();
    if (key) set.add(key);
  }
  return set;
}

// 0.1.138 (OPT-138-15): per-type config from the shared model. A plain
// mirror of src/main/overlay-config.js typeConfig(): unknown type -> a
// disabled default type; never undefined, never a prototype key.
function typeConfigFor(typeId) {
  const types = state.overlayConfig && state.overlayConfig.nameReader
    && state.overlayConfig.nameReader.types;
  if (types && Object.prototype.hasOwnProperty.call(types, typeId)) return types[typeId] || null;
  return { enabled: false, fields: ["mainOrg"] };
}

// 0.1.138 (OPT-138-15): info lines for one enriched tag, in the type's
// configured field order. The orgActivities field reads the org records
// fetched by fetchOrgRecordsForTag (session cache); buildInfo skips fields
// whose data is not present.
function infoLinesForTag(tag) {
  if (!NameTagInfo || !NameTagInfo.buildInfo) return [];
  if (!tag || typeof tag !== "object") return [];
  const cfg = typeConfigFor(typeof tag.type === "string" ? tag.type : "nearby");
  const fields = Array.isArray(cfg.fields) ? cfg.fields : [];
  return NameTagInfo.buildInfo({ brief: tag.brief, intel: tag.intel, orgRecords: tag.orgRecords, fields }) || [];
}

// 0.1.138 (OPT-138-18): true when a type with data would be enabled (the
// master switch is on and the type itself is not off). Disabled types keep
// their contact recording but never get info lines.
function tagTypeEnabled(tag) {
  const nr = state.overlayConfig && state.overlayConfig.nameReader;
  if (!nr || nr.enabled !== true) return false;
  const cfg = typeConfigFor(typeof (tag && tag.type) === "string" ? tag.type : "nearby");
  return Boolean(cfg && cfg.enabled !== false);
}

// 0.1.138 (OPT-138-18): the union of fields over every ENABLED type that
// the current pass actually has tags for, then the lookups that union
// needs. Nothing is fetched for fields nobody selected.
function fieldsNeededForPass(enrichedTags) {
  const union = [];
  for (const tag of Array.isArray(enrichedTags) ? enrichedTags : []) {
    if (!tagTypeEnabled(tag)) continue;
    const cfg = typeConfigFor(typeof tag.type === "string" ? tag.type : "nearby");
    const fields = cfg && Array.isArray(cfg.fields) ? cfg.fields : [];
    for (const f of fields) {
      if (typeof f === "string" && union.indexOf(f) === -1) union.push(f);
    }
  }
  if (NameTagInfo && NameTagInfo.requiredLookups) return NameTagInfo.requiredLookups(union);
  return { intel: union.indexOf("intelTags") !== -1 || union.indexOf("reputation") !== -1, orgRecords: union.indexOf("orgActivities") !== -1 };
}

// 0.1.138 (OPT-138-18): org SIDs a tag needs records for: main org plus
// each aux org, at most 4 orgs per tag, only when orgActivities is selected.
function orgSidsForTag(tag) {
  if (!tag || typeof tag !== "object" || !tag.brief || typeof tag.brief !== "object") return [];
  const list = Array.isArray(tag.brief.memberships) ? tag.brief.memberships : [];
  const sids = [];
  for (const m of list) {
    if (!m || typeof m !== "object") continue;
    if (m.visibility === "hidden" || m.visibility === "redacted") continue;
    const sid = String(m.organization_sid || m.sid || "").trim();
    if (!sid || /^\[(HIDDEN|REDACTED)\]$/i.test(sid)) continue;
    if (sids.indexOf(sid) === -1) sids.push(sid);
    if (sids.length >= 4) break;
  }
  return sids;
}

// Session cache for org records, by org SID (OPT-138-18). The value is
// { at, record }; record null means "asked and got nothing", so a miss is
// not retried within the session.
const ORG_RECORD_TTL_MS = 10 * 60 * 1000;
function orgRecordCacheGet(sid) {
  const cache = state.orgRecordCache || (state.orgRecordCache = new Map());
  const hit = cache.get(sid);
  if (!hit) return undefined;
  if (Date.now() - hit.at > ORG_RECORD_TTL_MS) {
    cache.delete(sid);
    return undefined;
  }
  return hit;
}
function orgRecordCacheSet(sid, record) {
  const cache = state.orgRecordCache || (state.orgRecordCache = new Map());
  cache.set(sid, { at: Date.now(), record: record || null });
  while (cache.size > 200) cache.delete(cache.keys().next().value);
}

// 0.1.138 (OPT-138-18): fetch the org records needed by orgActivities,
// through the existing cached SentryApi.org lookup, in sequence and honoring
// backoff (isBusy). Records are cached by SID for the session: a second
// pass over the same org makes no new call. Returns true when every needed
// record was ready (or cached) and no background fetch was queued.
async function fetchOrgRecordsForTag(tag) {
  if (!tag || !Array.isArray(tag.orgSids) || !tag.orgSids.length) return true;
  const cache = state.orgRecordCache || (state.orgRecordCache = new Map());
  const records = (tag.orgRecords && typeof tag.orgRecords === "object") ? tag.orgRecords : {};
  let ready = true;
  for (const sid of tag.orgSids) {
    const hit = orgRecordCacheGet(sid);
    if (hit !== undefined) {
      if (hit.record) records[sid] = hit.record;
      continue;
    }
    if (SentryApi.isBusy && SentryApi.isBusy()) { ready = false; continue; }
    try {
      const record = await SentryApi.org(sid);
      orgRecordCacheSet(sid, record);
      if (record) records[sid] = record;
    } catch (err) {
      // A failed or busy lookup is not cached: retry on the next pass.
      ready = false;
      if (err && err.busy) break;
    }
  }
  tag.orgRecords = records;
  return ready && !SentryApi.isBusy();
}

// 0.1.138 (OPT-138-18): org records that arrive late must not block the HUD.
// prepareOrgRecords fetches what it can inline and returns true when nothing
// is pending; otherwise scheduleOrgRecordsRedraw waits (bounded) for the
// session cache to fill and repaints the tags through updateHud.
async function prepareOrgRecords(enrichedTags, needed) {
  if (!needed || !needed.orgRecords) return true;
  let pending = false;
  for (const tag of Array.isArray(enrichedTags) ? enrichedTags : []) {
    if (!tagTypeEnabled(tag)) continue;
    const cfg = typeConfigFor(typeof tag.type === "string" ? tag.type : "nearby");
    const fields = cfg && Array.isArray(cfg.fields) ? cfg.fields : [];
    if (fields.indexOf("orgActivities") === -1) continue;
    tag.orgSids = orgSidsForTag(tag);
    if (!tag.orgSids.length) continue;
    const ready = await fetchOrgRecordsForTag(tag);
    if (!ready) pending = true;
  }
  return !pending;
}

let hudAuthGen = 0;
let orgRecordsRedrawTimer = null;
function isHudPassActive(gen) {
  return gen === hudAuthGen && Boolean(native && state.settings.scannerEnabled && state.readerAllowed && state.signedIn !== false);
}
function cancelOrgRecordsRedraw() {
  if (orgRecordsRedrawTimer) {
    clearTimeout(orgRecordsRedrawTimer);
    orgRecordsRedrawTimer = null;
  }
}
function scheduleOrgRecordsRedraw(enrichedTags) {
  const passGen = hudAuthGen;
  if (!isHudPassActive(passGen)) return;
  if (orgRecordsRedrawTimer) return;
  const passTags = (Array.isArray(enrichedTags) ? enrichedTags : [])
    .filter((tag) => Array.isArray(tag.orgSids) && tag.orgSids.length)
    .map((tag) => ({ ...tag }));
  if (!passTags.length) return;
  orgRecordsRedrawTimer = setTimeout(async () => {
    orgRecordsRedrawTimer = null;
    if (!isHudPassActive(passGen)) return;
    for (const tag of passTags) {
      try {
        await fetchOrgRecordsForTag(tag);
      } catch { /* keep the previous records on a failed retry */ }
    }
    if (!isHudPassActive(passGen)) return;
    const outTags = passTags.map((tag) => {
      const lines = infoLinesForTag(tag);
      const { brief, intel, orgRecords, orgSids, ...rest } = tag;
      void brief; void intel; void orgRecords; void orgSids;
      return { ...rest, info: lines };
    });
    if (!isHudPassActive(passGen)) return;
    try {
      await native.updateHud({
        tags: outTags,
      });
    } catch (err) {
      readerLog("warn", `HUD org-records redraw failed: ${err && err.message}`);
    }
  }, 2000);
}

async function applyHudPassInner(tags) {
  const passGen = hudAuthGen;
  if (!isHudPassActive(passGen)) return;
  const enriched = [];
  const contactHandles = [];
  const debugHits = [];
  const debugOn = Boolean(state.settings.readerDebug);
  noteOcrVotes(tags);
  try { await pollPendingNames(); } catch (err) { readerLog("warn", `pending poll failed: ${err && err.message}`); }
  const work = mergeDeferredLookups(tags.slice(0, 10));
  let deferredNow = 0;
  for (const tag of work) {
    const key = String(tag.handle || "").toLowerCase();
    if (state.ocrIgnore.has(key)) continue;
    let brief = null;
    let sentry = "";
    if (SentryApi.isBusy && SentryApi.isBusy() && !(state.ocrResolved && state.ocrResolved.has(key))) {
      sentry = "backoff";
      if (deferLookup(tag)) deferredNow += 1;
      if (debugOn) debugHits.push({ ...tag, sentry, confirmed: false, captureSourceName: state.settings.captureSourceName || "" });
      continue;
    }
    try {
      // Always resolves to the citizen's real handle (never the OCR spelling).
      brief = await lookupWithVariants(tag);
      sentry = "200";
      if (state.deferredLookups) state.deferredLookups.delete(key);
    } catch (err) {
      if (err && err.busy) {
        // 0.1.110: SENTRY asked us to wait; queue the name and retry it later.
        sentry = "backoff";
        if (deferLookup(tag)) deferredNow += 1;
        if (debugOn) debugHits.push({ ...tag, sentry, confirmed: false, captureSourceName: state.settings.captureSourceName || "" });
        continue;
      }
      if (state.deferredLookups) state.deferredLookups.delete(key);
      sentry = err && err.status === 404 ? "404" : (err && err.status === 409 ? "ambiguous" : "error");
      if (err && err.status === 404) reportOcrNegative(tag, "overlay-api-negative");
      if (debugOn) debugHits.push({ ...tag, sentry, confirmed: false, captureSourceName: state.settings.captureSourceName || "" });
      continue;
    }
    if (!SentryApi.isConfirmedCitizen(brief)) continue;
    if (state.ocrIgnore.has(String(tag.handle).toLowerCase())) continue;
    // 0.1.118: tag each contact with where it was seen (shared intel origin).
    if (tag.contact !== false) contactHandles.push({ handle: tag.handle, origin: readerOrigin(tag) });
    if (tag.deferred) continue; // no longer on screen: Players list only, no HUD tag
    // 0.1.118: looked up (and cached) only; no HUD tag and no extra intel call.
    if (tag.tag === false) continue;
    const main = SentryApi.mainMembership(brief.memberships || []);
    let intel = null;
    try { intel = await SentryApi.intel("citizen", tag.handle); } catch { intel = null; }
    const summary = intel && intel.summary;
    if (debugOn) debugHits.push({ ...tag, sentry: sentry || "200", confirmed: true, captureSourceName: state.settings.captureSourceName || "" });
    enriched.push({
      ...tag,
      // 0.1.138 (OPT-138-15): the looked-up records stay on the tag so the
      // info builder can order the fields the user picked. The payload sent
      // to the overlay only carries the built lines, never the records.
      brief,
      intel,
      display: (brief.profile && brief.profile.display_name) || tag.handle,
      org: main ? main.organization_sid : "",
      reputation: summary ? (summary.own_reputation ?? summary.incoming_reputation) : null,
      tags: IntelTags.combinedTagLabels(intel),
      notes: summary ? summary.note_count : 0,
      placement: state.settings.tagPlacement,
    });
  }
  if (debugOn && native.sendReaderDebug && debugHits.length) {
    native.sendReaderDebug(debugHits).catch(() => {});
  }
  // Record contacts first: the HUD update must never hold them up.
  // 0.1.138 (OPT-138-18): a tag of a disabled type still records its
  // contact; it simply never gets info lines.
  const uniqueContacts = [...new Map(contactHandles.map((h) => [String(h.handle || h).toLowerCase(), h])).values()];
  if (native.recordContacts && uniqueContacts.length) await native.recordContacts(uniqueContacts);
  // 0.1.138 (OPT-138-08): tag every enriched tag with its name-reader type
  // (target/party/globalChat/nearby) from the shared classifier; party
  // handles come from the recorded contact rows (row.party flag).
  if (NameTagType) {
    let partyHandles = new Set();
    let contactRows = [];
    try {
      if (native.listContacts) contactRows = await native.listContacts();
    } catch (err) {
      readerLog("warn", `contact rows unavailable: ${err && err.message}`);
    }
    partyHandles = partyHandlesFromContacts(contactRows);
    for (const tag of enriched) tag.type = NameTagType.classifyTag(tag, { partyHandles });
    // 0.1.138 (OPT-138-16): hostile targets keep the red outline; the
    // hostile flag comes from the same contact rows (row.hostile).
    const hostileHandles = hostileHandlesFromContacts(contactRows);
    for (const tag of enriched) {
      if (hostileHandles.has(String(tag.handle || "").trim().toLowerCase())) tag.hostile = true;
    }
  }
  // 0.1.138 (OPT-138-18): only fields some enabled type actually uses are
  // fetched. Fields nobody selected never trigger a lookup.
  const needed = fieldsNeededForPass(enriched);
  // 0.1.138 (OPT-138-18): org records for orgActivities are fetched in the
  // background (session cache by org SID, backoff-aware). When they are not
  // ready yet the first updateHud goes out without the activity lines and a
  // second one repaints the tags when the records arrive.
  const orgReady = await prepareOrgRecords(enriched, needed);
  // 0.1.138 (OPT-138-15): build each tag's info lines with the per-type
  // fields, then send only the lines (never the raw brief/intel records).
  const outTags = enriched.map((tag) => {
    const lines = infoLinesForTag(tag);
    const { brief, intel, orgRecords, ...rest } = tag;
    void brief; void intel; void orgRecords;
    return { ...rest, info: lines };
  });
  if (!isHudPassActive(passGen)) return;
  try {
    await native.updateHud({
      tags: outTags,
    });
  } catch (err) {
    readerLog("warn", `HUD update failed: ${err && err.message}`);
  }
  if (!isHudPassActive(passGen)) return;
  if (!orgReady) scheduleOrgRecordsRedraw(enriched);
  if (deferredNow) {
    readerLog("info", `lookups waiting for SENTRY backoff: ${deferredNow} queued (${state.deferredLookups.size} total), will retry`);
  }
  if (tags.length) {
    readerLog("info", `pass: read=${tags.slice(0, 10).map((t) => t.handle).join(",")} confirmed=${contactHandles.join(",") || "-"} hud=${enriched.length}`.slice(0, 500));
  }
  if (contactsBus && contactHandles.length) contactsBus.postMessage({ type: "seen", handles: contactHandles });
  const targeted = enriched.find((tag) => tag.targeted);
  if (targeted && state.settings.autoOpenTargeted !== false) {
    const cached = state.briefCache.get(targeted.handle.toLowerCase());
    if (cached) renderCitizen(cached);
    else loadBrief("citizen", targeted.handle, { skipCache: true });
  } else if (enriched[0]) {
    const cached = state.briefCache.get(enriched[0].handle.toLowerCase());
    if (cached) renderCitizen(cached);
  }
}

const READER_STUCK_TEXT = "reader stuck, reload the overlay";
let readerStuckHud = false;

function applyReaderStuckHud(el, st) {
  const text = "reader stuck, reload the overlay";
  if (!el || !st || typeof st !== "object") return false;
  if (st.readerStuck !== true) return false;
  el.textContent = text;
  el.hidden = false;
  return true;
}

function writeScanState(el, text, stuck) {
  if (!el) return;
  if (stuck) {
    applyReaderStuckHud(el, { readerStuck: true, health: READER_STUCK_TEXT });
    return;
  }
  el.textContent = text || "";
  el.hidden = !text;
}

function setScanState(text) {
  writeScanState($("scan-state"), text, readerStuckHud);
}

async function paintReaderStuckHud() {
  if (IS_READER_HOST || !native || typeof native.readerHostState !== "function") return;
  try {
    const st = await native.readerHostState();
    if (st && st.readerStuck === true) {
      if (applyReaderStuckHud($("scan-state"), st)) readerStuckHud = true;
    } else {
      readerStuckHud = false;
    }
  } catch { /* ignore */ }
}

async function setScanner(enabled, opts) {
  const fromRemote = Boolean(opts && opts.fromRemote);
  if (!IS_READER_HOST) {
    // UI copies only flip the setting; the reader host picks it up.
    if (!fromRemote) await persist({ scannerEnabled: Boolean(enabled) });
    setScanState(enabled ? "Reader on" : "");
    return;
  }
  readerLog("info", `setScanner enabled=${Boolean(enabled)} allowed=${Boolean(state.readerAllowed)} source=${state.settings.captureSourceId || "-"} debug=${Boolean(state.settings.readerDebug)}`);
  if (enabled && !state.readerAllowed) {
    readerLog("warn", "not started: reader not available for this account (signed out or not allowed)");
    setScanState("Sign in to use the name reader");
    setStatus("Sign in with NAVCOM-ID to use the name reader");
    if (!fromRemote) await persist({ scannerEnabled: false });
    if (native) {
      await native.updateHud({ tags: [] });
      await native.setHudEnabled(false);
    }
    await NameReader.stop();
    return;
  }
  setScanState(enabled ? "Reader starting…" : "");
  if (!enabled) {
    await NameReader.stop();
    if (native) {
      await native.updateHud({ tags: [] });
      await native.setHudEnabled(false);
    }
    if (!fromRemote) await persist({ scannerEnabled: false });
    return;
  }
  if (!native) {
    setStatus("Name reader needs the downloaded Windows overlay (not the browser preview).", "error");
    if (!fromRemote) await persist({ scannerEnabled: false });
    return;
  }
  const sourceId = state.settings.captureSourceId;
  if (!sourceId) {
    readerLog("warn", "not started: no capture source picked");
    setStatus("Pick a capture source first (Star Citizen, borderless).", "error");
    if (!fromRemote) await persist({ scannerEnabled: false });
    return;
  }
  try {
    if (!fromRemote) await persist({ scannerEnabled: true, captureSourceId: sourceId });
    // A settings broadcast (e.g. the Data Streams pop-out) or the launch
    // resume must not pop the Contacts window; only an explicit user action
    // in the contacts/search UI should open or focus it.
    await native.setHudEnabled(true, { openContacts: !fromRemote });
    await NameReader.start(sourceId, {
      intervalMs: state.settings.scanIntervalMs,
      nameReaderEngine: state.settings.nameReaderEngine,
      includeGlobalTags: overlayGlobalTagsEnabled(),
      includeGlobalContacts: Boolean(state.settings.includeGlobalChatContacts),
      debugReader: Boolean(state.settings.readerDebug),
      chatRegion: state.settings.readerChatRegion || null,
      captureSourceName: state.settings.captureSourceName || "",
      // 0.1.138 (ticket 1070): Wayland capture gate. The reader idles instead
      // of opening the share dialog while the game is closed.
      gameRunning: () => Boolean(state.gameRunning),
      onDiag: (diag) => {
        if (!native.sendReaderDebug || !state.settings.readerDebug) return;
        native.sendReaderDebug([{
          handle: `__frame_${Date.now()}`,
          source: "diag-frame",
          sentry: "diag",
          confirmed: false,
          ocrText: diag.summary,
          screenshotPng: diag.framePng || "",
          captureSourceName: state.settings.captureSourceName || "",
        }]).catch(() => {});
      },
      getChromeRects: () => (native.chromeRects ? native.chromeRects(sourceId) : []),
      isSourceFocused: () => (native.sourceFocused ? native.sourceFocused() : true),
      onTags: (tags, err) => {
        if (err) {
          setScanState("Reader error — still running");
          return;
        }
        setScanState(tags.length ? `Reader: ${tags.length} name(s)` : "Reader: scanning");
        applyHud(tags);
      },
    });
    setScanState("Reader on");
    readerLog("info", "started");
  } catch (err) {
    if (native && native.appendLog) {
      native.appendLog({ level: "error", source: "reader", message: `[reader] start failed: ${err && (err.name || "")} ${err && err.message}` }).catch(() => {});
    }
    if (state.settings.readerDebug && native && native.sendReaderDebug) {
      // Debug capture on: make start failures visible server-side too.
      native.sendReaderDebug([{
        handle: `__start_${Date.now()}`,
        source: "diag-start",
        sentry: "diag",
        confirmed: false,
        ocrText: `[reader] start failed: ${err && (err.name || "")} ${err && err.message}`.slice(0, 240),
        captureSourceName: state.settings.captureSourceName || "",
      }]).catch(() => {});
    }
    await setScanner(false);
    setStatus(`Could not start capture (${err.message}).`, "error");
  }
}

function renderUpdate(update) {
  state.lastUpdate = update || state.lastUpdate;
  const current = state.lastUpdate || {};
  const banner = $("update-banner");
  const text = $("update-text");
  const apply = $("btn-apply-update");
  const now = $("update-now");
  if (now && !now.dataset.flash) {
    now.textContent = `This build is ${current.current || "unknown"}.`;
  }
  if (!banner) return;
  const muted = Boolean(state.settings.muteUpdateNotifications);
  const ready = Boolean(current.available);
  const mode = current.updateMode || (current.available && current.available.mode) || "";
  const applySupported = current.applySupported !== false && mode === "apply";
  banner.hidden = true;
  if (apply) apply.hidden = true;
  if (!ready || muted) return;
  banner.hidden = false;
  if (current.verifying) {
    text.textContent = `Verifying ${current.available.version}…`;
    apply.hidden = true;
  } else if (current.downloaded && applySupported) {
    text.textContent = `Version ${current.available.version} is ready.`;
    apply.hidden = false;
    apply.textContent = "Install and restart";
  } else if (current.downloading || (current.progress > 0 && current.progress < 1)) {
    text.textContent = `Downloading ${current.available.version}… ${Math.round((current.progress || 0) * 100)}%`;
    apply.hidden = true;
  } else {
    text.textContent = (current.available && current.available.notice)
      || `Version ${current.available.version} is available.`;
    if (current.available && current.available.downgrade) {
      // Testing -> Stable offered a lower version: explicit confirm only,
      // never a silent downgrade and never a plain website download link.
      if (current.available.downgradeAccepted) {
        // Accepted: the confirmed version runs the normal verified path.
        // The button offers that mode's install action (apply when
        // downloaded, verified asset URL for download mode, handoff for
        // package managers) - never the website page and never a re-confirm.
        apply.hidden = false;
        apply.textContent = "Install downgrade";
      } else {
        apply.hidden = false;
        apply.textContent = "Confirm downgrade";
      }
    } else if (mode === "download" && current.available && (current.available.downloadUrl || current.available.url)) {
      apply.hidden = false;
      apply.textContent = "Open download";
    } else if (mode === "apply") {
      // Unchanged Windows behavior: offer Install and restart while idle.
      apply.textContent = "Install and restart";
      apply.hidden = current.checking;
    } else {
      apply.hidden = true;
    }
  }
}

function bindUi() {
  $("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    runSearch($("search-input").value);
  });
  $("search-input").addEventListener("input", () => {
    const q = String($("search-input").value || "").trim();
    if (q && state.inlineFeedOn) hideInlineFeed();
  });
  $("results").addEventListener("click", (event) => {
    const btn = event.target.closest(".result");
    if (!btn) return;
    loadBrief(btn.dataset.type, btn.dataset.id, { collapse: true });
  });
  $("brief").addEventListener("input", (event) => {
    if (event.target && event.target.name === "score") {
      const out = event.target.parentElement && event.target.parentElement.querySelector("output");
      if (out) out.textContent = event.target.value;
    }
    const memberBox = event.target && event.target.closest("[data-member-search]");
    if (memberBox) {
      const q = memberBox.value;
      clearTimeout(state.memberSearchTimer);
      state.memberSearchTimer = setTimeout(() => {
        runOrgMemberSearch(q, 1).catch((err) => setStatus(err.message || "Member search failed.", "error"));
      }, 250);
    }
  });
  $("brief").addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-intel-form], #intel-edit");
    if (!form || !state.currentBrief) return;
    event.preventDefault();
    const type = state.currentBrief.type;
    const profile = state.currentBrief.data.profile || {};
    const id = type === "organization" ? profile.sid : profile.handle;
    const fd = new FormData(form);
    const kind = form.getAttribute("data-intel-form") || "all";
    try {
      setStatus("Saving intel…");
      if (kind === "rep" || kind === "all") {
        if (fd.has("score")) await SentryApi.setReputation(type, id, Number(fd.get("score")));
      }
      if (kind === "tags" || kind === "all") {
        const chips = form.querySelector("[data-tag-chips]");
        if (chips) {
          const tags = Array.from(chips.querySelectorAll("[data-del-tag]")).map((el) => el.getAttribute("data-del-tag"));
          const typed = String(fd.get("tag") || fd.get("tags") || "").trim();
          if (typed) tags.push(typed);
          await SentryApi.setTags(type, id, tags);
        } else if (fd.has("tags")) {
          const tags = String(fd.get("tags") || "").split(",").map((t) => t.trim()).filter(Boolean);
          await SentryApi.setTags(type, id, tags);
        }
      }
      if (kind === "note" || kind === "all") {
        const note = String(fd.get("note") || "").trim();
        if (note) {
          const shares = (window.SentryDissemination && SentryDissemination.collectChips)
            ? SentryDissemination.collectChips(form, "share")
            : Array.from(form.querySelectorAll('[data-chips="share"] [data-type]')).map((el) => ({
              to_type: el.getAttribute("data-type"),
              to_id: el.getAttribute("data-id"),
            }));
          await SentryApi.addNote(type, id, note, { shares });
        }
      }
      await loadBrief(type, id, { skipCache: true });
      setStatus("Intel saved.", "ok");
    } catch (err) {
      setStatus(err.message || "Could not save intel.", "error");
    }
  });
  $("brief").addEventListener("keydown", async (event) => {
    const input = event.target.closest(".chip-input");
    if (!input || !state.currentBrief) return;
    if (event.key !== "Enter" && event.key !== ",") return;
    event.preventDefault();
    const typed = String(input.value || "").replace(/,/g, "").trim();
    if (!typed) return;
    const form = input.closest("[data-intel-form='tags']");
    const tags = Array.from((form || $("brief")).querySelectorAll("[data-del-tag]")).map((el) => el.getAttribute("data-del-tag"));
    if (!tags.some((t) => t.toLowerCase() === typed.toLowerCase())) tags.push(typed);
    input.value = "";
    try {
      setStatus("Saving intel…");
      const type = state.currentBrief.type;
      const profile = state.currentBrief.data.profile || {};
      const id = type === "organization" ? profile.sid : profile.handle;
      await SentryApi.setTags(type, id, tags);
      await loadBrief(type, id, { skipCache: true });
      setStatus("Intel saved.", "ok");
    } catch (err) {
      setStatus(err.message || "Could not save intel.", "error");
    }
  });
  const addReport = $("add-contact-report");
  if (addReport) {
    addReport.addEventListener("click", () => {
      if (native && native.openContactReport) native.openContactReport({});
    });
  }
  const openFeed = $("open-intel-feed");
  if (openFeed) {
    openFeed.addEventListener("click", async () => {
      if (native && native.openFeed) {
        const open = await native.openFeed();
        state.feedWindowOpen = Boolean(open);
        if (state.feedWindowOpen) hideInlineFeed();
      } else {
        showInlineFeed();
      }
    });
  }
  $("brief").addEventListener("click", async (event) => {
    const openReport = event.target.closest("[data-open-report]");
    if (openReport && native && native.openContactReport) {
      event.preventDefault();
      native.openContactReport({ view: openReport.getAttribute("data-open-report") });
      return;
    }
    const editReport = event.target.closest("[data-edit-report]");
    if (editReport && native && native.openContactReport) {
      event.preventDefault();
      native.openContactReport({ edit: editReport.getAttribute("data-edit-report") });
      return;
    }
    const delTag = event.target.closest("[data-del-tag]");
    if (delTag && state.currentBrief) {
      event.preventDefault();
      const gone = String(delTag.getAttribute("data-del-tag") || "");
      const form = delTag.closest("[data-intel-form='tags']") || $("brief");
      const tags = Array.from(form.querySelectorAll("[data-del-tag]"))
        .map((el) => el.getAttribute("data-del-tag"))
        .filter((t) => t !== gone);
      try {
        setStatus("Saving intel…");
        const type = state.currentBrief.type;
        const profile = state.currentBrief.data.profile || {};
        const id = type === "organization" ? profile.sid : profile.handle;
        await SentryApi.setTags(type, id, tags);
        await loadBrief(type, id, { skipCache: true });
        setStatus("Intel saved.", "ok");
      } catch (err) {
        setStatus(err.message || "Could not save intel.", "error");
      }
      return;
    }
    const toggle = event.target.closest("[data-edit-toggle]");
    if (toggle) {
      const row = event.target.closest("[data-note-id]");
      if (row) setNoteEditing(row, true);
      return;
    }
    if (event.target.closest("[data-cancel-note]")) {
      const row = event.target.closest("[data-note-id]");
      if (row) setNoteEditing(row, false);
      return;
    }
    if (event.target.closest("[data-save-note]") || event.target.closest("[data-del-note]")) {
      const row = event.target.closest("[data-note-id]");
      if (!row || !state.currentBrief) return;
      event.preventDefault();
      const noteId = row.getAttribute("data-note-id");
      const type = state.currentBrief.type;
      const profile = state.currentBrief.data.profile || {};
      const id = type === "organization" ? profile.sid : profile.handle;
      try {
        if (event.target.closest("[data-del-note]")) await SentryApi.deleteNote(noteId);
        else {
          const text = row.querySelector("[data-edit-note]").value;
          const shares = (window.SentryDissemination && SentryDissemination.collectChips)
            ? SentryDissemination.collectChips(row.querySelector(".intel-edit-note") || row, "share")
            : undefined;
          await SentryApi.editNote(noteId, text, shares);
        }
        await loadBrief(type, id);
      } catch (err) {
        setStatus(err.message || "Note update failed.", "error");
      }
      return;
    }
    const memberSearchPageBtn = event.target.closest("[data-member-search-page]");
    if (memberSearchPageBtn && state.currentBrief && state.currentBrief.type === "organization") {
      event.preventDefault();
      if (memberSearchPageBtn.disabled) return;
      const nextPage = Number(memberSearchPageBtn.getAttribute("data-member-search-page"));
      runOrgMemberSearch(state.memberQuery, nextPage).catch((err) => setStatus(err.message || "Member search failed.", "error"));
      return;
    }
    const memberPageBtn = event.target.closest("[data-member-page]");
    if (memberPageBtn && state.currentBrief && state.currentBrief.type === "organization") {
      event.preventDefault();
      if (memberPageBtn.disabled) return;
      const nextPage = Number(memberPageBtn.getAttribute("data-member-page"));
      showOrgMemberPage(nextPage).catch((err) => setStatus(err.message || "Could not load members.", "error"));
      return;
    }
    const org = event.target.closest("[data-org-sid]");
    if (org) {
      event.preventDefault();
      const sid = org.getAttribute("data-org-sid");
      if (sid) loadBrief("organization", sid);
      return;
    }
    const citizen = event.target.closest("[data-citizen-handle]");
    if (!citizen) return;
    event.preventDefault();
    const handle = citizen.getAttribute("data-citizen-handle");
    if (handle) loadBrief("citizen", handle);
  });
  document.addEventListener("sentry-open-profile", (event) => {
    const detail = event.detail || {};
    const id = String(detail.id || "").trim();
    if (!id) return;
    if (typeof detail.consume === "function") detail.consume();
    loadBrief(detail.type === "organization" ? "organization" : "citizen", id);
  });
  document.addEventListener("click", (event) => {
    const link = event.target.closest("[data-external]");
    if (!link) return;
    event.preventDefault();
    openUrl(link.href);
  });
  $("btn-settings").addEventListener("click", () => {
    if (native && native.openSettings) {
      native.openSettings();
      return;
    }
    if (state.settingsWin && !state.settingsWin.closed) {
      state.settingsWin.focus();
      return;
    }
    state.settingsWin = window.open("settings.html", "sentry-overlay-settings", "width=560,height=640");
    if (bus) {
      setTimeout(() => bus.postMessage({ type: "settings", settings: { ...state.settings } }), 80);
    }
  });
  if ($("btn-log")) {
    $("btn-log").addEventListener("click", async () => {
      await persist({ gameLogEnabled: !state.settings.gameLogEnabled });
      paintSourceToggles();
    });
  }
  if ($("btn-reader")) {
    $("btn-reader").addEventListener("click", async () => {
      if (!state.readerAllowed) {
        setStatus("Sign in with NAVCOM-ID to use the name reader");
        setScanState("Sign in to use the name reader");
        return;
      }
      const next = !state.settings.scannerEnabled;
      await setScanner(next);
      paintSourceToggles();
    });
  }
  $("btn-contacts").addEventListener("click", () => {
    if (native && native.openContacts) {
      native.openContacts();
      return;
    }
    if (state.contactsWin && !state.contactsWin.closed) {
      state.contactsWin.close();
      state.contactsWin = null;
      return;
    }
    state.contactsWin = window.open("contacts.html", "sentry-overlay-contacts", "width=860,height=520");
    if (bus) {
      setTimeout(() => bus.postMessage({ type: "settings", settings: { ...state.settings } }), 80);
    }
  });
  $("btn-min").addEventListener("click", () => native && native.minimize());
  // 0.1.137: the Pin button is initialized from the saved setting in
  // paintSourceToggles(), which bindUi() runs before the settings load and
  // applyRemoteSettings() runs again after every settings change.
  if ($("btn-pin")) {
    $("btn-pin").addEventListener("click", async () => {
      if (!native) return;
      const pinned = await native.togglePin();
      paintPinButton(Boolean(pinned));
      await persist({ alwaysOnTop: pinned });
    });
  }
  $("btn-close").addEventListener("click", () => {
    if (native && native.closeSearch) native.closeSearch();
    else window.close();
  });
  $("scope-citizens").addEventListener("click", async () => {
    setSearchScope("citizens");
    await persist({ searchScope: "citizens", searchCitizensOnly: true });
  });
  if ($("scope-orgs")) $("scope-orgs").addEventListener("click", async () => {
    setSearchScope("orgs");
    await persist({ searchScope: "orgs", searchCitizensOnly: false });
  });
  $("scope-all").addEventListener("click", async () => {
    setSearchScope("all");
    await persist({ searchScope: "all", searchCitizensOnly: false });
  });
  if ($("search-recent")) $("search-recent").addEventListener("click", (event) => {
    const b = event.target.closest("[data-recent-id]");
    if (b) loadBrief(b.getAttribute("data-recent-type"), b.getAttribute("data-recent-id"), { collapse: true });
  });
  if (native && native.onQuickbarAction) native.onQuickbarAction((a) => { onQuickbarAction(a).catch(() => {}); });
  $("btn-apply-update").addEventListener("click", async () => {
    if (!native) return;
    const current = state.lastUpdate || {};
    const mode = current.updateMode || (current.available && current.available.mode) || "";
    const avail = current.available || {};
    if (avail.downgrade && !avail.downgradeAccepted) {
      // Explicit downgrade confirmation; once accepted, the confirmed
      // version is offered through the normal verified download/install
      // path below (never re-confirmed, never the website page).
      try {
        await native.acceptUpdateDowngrade();
        await native.checkUpdate();
        setStatus(`Downgrade to ${avail.version} confirmed.`);
      } catch (err) {
        setStatus(err.message || "Could not confirm downgrade.", "error");
      }
      return;
    }
    if (mode === "download") {
      const url = avail.downloadUrl || avail.url;
      if (url && native.openExternal) native.openExternal(url);
      return;
    }
    try {
      setStatus("Installing update…");
      await native.applyUpdate();
    } catch (err) {
      setStatus(err.message || "Could not install update.", "error");
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && document.activeElement !== $("search-input")) {
      event.preventDefault();
      $("search-input").focus();
    }
    if (event.key === "Escape") {
      if (isEmbedSearch() || Boolean(state.settings && state.settings.uiPreviewHud)) {
        event.preventDefault();
        if (native && native.closeSearch) native.closeSearch();
        return;
      }
      $("search-input").blur();
    }
  });
}

async function syncNavcom() {
  if (native) {
    const status = await native.navcomStatus();
    state.signedIn = Boolean(status && status.signedIn);
  } else {
    state.signedIn = false;
  }
  if (window.SentryApi && SentryApi.setSignedIn) SentryApi.setSignedIn(state.signedIn);
  else if (window.SentryApi && SentryApi.setToken) SentryApi.setToken(state.signedIn);
  state.readerAllowed = false;
  if (state.signedIn) {
    try {
      const me = await SentryApi.me();
      state.readerAllowed = Boolean(SentryApi.readerAvailable(me));
    } catch {
      state.readerAllowed = false;
    }
  }
  if (IS_READER_HOST && native && native.reportReaderHostState) {
    native.reportReaderHostState({ allowed: Boolean(state.readerAllowed), signedIn: Boolean(state.signedIn) }).catch(() => {});
  }
  if (IS_READER_HOST) {
    readerLog("info", `host sync signedIn=${Boolean(state.signedIn)} allowed=${Boolean(state.readerAllowed)} enabled=${Boolean(state.settings.scannerEnabled)}`);
    if (state.readerAllowed && state.settings.scannerEnabled) {
      await resumeReaderIfEnabled();
    } else if (!state.readerAllowed && typeof NameReader !== "undefined" && NameReader.isRunning && NameReader.isRunning()) {
      await NameReader.stop();
    }
    // Legal R1: sign-out or revoke must invalidate in-flight passes, cancel
    // pending redraws, clear cached intel, and clear on-screen tags.
    if (!state.signedIn || !state.readerAllowed) {
      hudAuthGen += 1;
      cancelOrgRecordsRedraw();
      if (state.orgRecordCache && typeof state.orgRecordCache.clear === "function") state.orgRecordCache.clear();
      if (state.briefCache && typeof state.briefCache.clear === "function") state.briefCache.clear();
      if (native && typeof native.updateHud === "function") {
        try { await native.updateHud({ tags: [] }); } catch { /* overlay window may be gone */ }
      }
    }
  }
  paintSourceToggles();
}

// 0.1.138 (ticket 1070): on Wayland the reader start IS the share dialog. The
// launch resume must not open it while the game is closed: the reader stays
// armed inside NameReader and starts when game-running flips true. Elsewhere
// (and when the game signal is unavailable) the old resume runs unchanged.
async function syncGameGate() {
  if (!IS_READER_HOST || !native) return;
  if (typeof native.captureIsWayland !== "function" || typeof native.gameRunning !== "function") return;
  try {
    const wayland = Boolean(await native.captureIsWayland());
    const st = wayland ? await native.gameRunning() : { gameRunning: true };
    state.gameGateWayland = wayland;
    state.gameRunning = Boolean(st && st.gameRunning !== false);
  } catch {
    state.gameRunning = true; // unknown: never gate capture out
  }
  if (typeof native.onGameRunning === "function" && !state.gameGateSub) {
    state.gameGateSub = native.onGameRunning((payload) => {
      const running = Boolean(payload && payload.gameRunning !== false);
      if (running === state.gameRunning) return;
      state.gameRunning = running;
      onGameRunningChanged(running).catch(() => {});
    });
  }
}

async function onGameRunningChanged(running) {
  readerLog("info", `[reader] game running changed: ${Boolean(running)}`);
  if (!state.readerAllowed || !state.settings.scannerEnabled) return;
  if (running) {
    // The game appeared while the reader was armed or stopped: capture now.
    // When NameReader is armed (waiting for game) it starts itself via its own
    // game:running listener; calling setScanner here too would double-start
    // and open two share dialogs.
    if (typeof NameReader !== "undefined"
      && typeof NameReader.isGameWaiting === "function"
      && NameReader.isGameWaiting()) return;
    if (typeof NameReader !== "undefined" && NameReader.isRunning && !NameReader.isRunning()) {
      await setScanner(true, { fromRemote: true, resume: true });
    }
    return;
  }
  // The game closed: stop capture quietly so no restart timer or share dialog
  // follows the game out. scannerEnabled stays on: the game:running listener
  // starts the reader again when the game runs.
  if (typeof NameReader !== "undefined" && NameReader.isRunning && NameReader.isRunning()) {
    await NameReader.stop();
    setScanState("Reader waiting for game");
  }
}

// The reader setting persists across restarts, but nothing restarted the
// capture: after relaunch the toggle showed "on" while no frames were read
// . Resume it once sign-in has confirmed reader access.
async function resumeReaderIfEnabled() {
  if (!native || state.readerResuming) return;
  if (typeof NameReader !== "undefined" && NameReader.isRunning && NameReader.isRunning()) return;
  await syncGameGate();
  if (state.gameGateWayland && !state.gameRunning) {
    // Wayland + game closed: starting now would open the share dialog with no
    // window to pick. Stay armed; the game:running listener starts the reader.
    readerLog("info", "[reader] launch resume deferred: game not running (Wayland)");
    setScanState("Reader waiting for game");
    if (native.reportReaderHostState) {
      native.reportReaderHostState({ gameWaiting: true }).catch(() => {});
    }
    return;
  }
  state.readerResuming = true;
  try {
    if (native.appendLog) {
      native.appendLog({ level: "info", source: "reader", message: "[reader] resuming after launch (reader was on)" }).catch(() => {});
    }
    await setScanner(true, { fromRemote: true, resume: true });
  } finally {
    state.readerResuming = false;
  }
}

async function init() {
  if (native && native.appendLog) {
    window.addEventListener("error", (event) => {
      native.appendLog({
        level: "error",
        source: "overlay",
        message: event && event.error && event.error.stack ? event.error.stack : (event && event.message),
      });
    });
  }
  if (!IS_READER_HOST) bindUi();
  if (!IS_READER_HOST) {
    await paintReaderStuckHud();
    setInterval(paintReaderStuckHud, 2000);
  }
  if (native) {
    state.settings = await native.getSettings();
    if (native.onSettings) native.onSettings(applyRemoteSettings);
    // 0.1.138 (OPT-138-14): pull the shared overlay model once and keep it
    // fresh; the name reader options read from it, never from settings keys.
    await refreshOverlayConfig();
    if (native.onOverlayConfig) {
      overlayConfigUnsub = native.onOverlayConfig((cfg) => {
        overlayConfigState.value = overlayConfigFromView(cfg);
      });
    }
    // TEL-138-05 (): live My Ship state pushes (about 4 Hz max) plus an
    // initial pull so the panel is correct before the first push.
    if (native.onMyShipState) native.onMyShipState(applyMyShipState);
    if (native.getMyShipState) {
      try {
        applyMyShipState(await native.getMyShipState());
      } catch { /* ignore */ }
    }
    // TEL-138-05 (): paint once after the first settings load even when
    // the state pull returned nothing (telemetry off: panel stays hidden).
    applyMyShipState(state.settings);
    // TEL-138-06 (): warning pop-ups follow the live channel plus the
    // settings payload; a repaint timer expires toasts between pushes.
    if (native.onGameTelemetryWarnings) {
      native.onGameTelemetryWarnings((payload) => {
        state.lastWarningsPayload = payload;
        applyGameTelemetryWarnings(payload);
      });
    }
    if (native.getGameTelemetryWarnings) {
      try {
        const snap = await native.getGameTelemetryWarnings();
        state.lastWarningsPayload = snap;
        applyGameTelemetryWarnings(snap);
      } catch { /* ignore */ }
    }
    startWarningToastRepaint();
  } else if (bus) {
    bus.onmessage = (event) => {
      if (event.data && event.data.type === "settings" && event.data.settings) {
        applyRemoteSettings(event.data.settings);
      }
    };
  }
  SentryApi.applySettings(state.settings);
  // 0.1.138 (OPT-138-15): pull the shared overlay-settings model BEFORE any
  // reader pass can run, so the per-type fields are known on the first pass.
  // Missing model leaves state.overlayConfig null (conservative: no fields).
  if (native && native.getOverlayConfig) {
    native.getOverlayConfig().then((view) => {
      if (view && view.config) state.overlayConfig = view.config;
    }).catch(() => { /* no model: info lines fall back to none */ });
    if (native.onOverlayConfig) {
      native.onOverlayConfig((view) => {
        if (view && view.config) state.overlayConfig = view.config;
      });
    }
  }
  if (IS_READER_HOST) {
    readerLog("info", "host page loaded");
    if (native && native.reportReaderHostState) {
      native.reportReaderHostState({ readerStuck: false }).catch(() => {});
    }
  }
  await syncNavcom();
  if (IS_READER_HOST) return; // hidden host: reader only, no search/brief UI work
  applyDensity(state.settings.density);
  applyClickThroughUi(Boolean(state.settings.clickThrough));
  if (window.SentryPreviewHud) window.SentryPreviewHud.apply(state.settings);
  setSearchScope(searchScopeNow());
  renderRecent();
  mountPaneBar();
  applyOrientation();
  if (window.ResizeObserver) {
    new ResizeObserver(applyOrientation).observe(document.querySelector(".app"));
  } else {
    window.addEventListener("resize", applyOrientation);
  }
  if (native) {
    native.onUpdate(renderUpdate);
    renderUpdate(await native.getUpdate());
    if (native.onOpenBrief) {
      native.onOpenBrief((payload) => {
        if (payload && payload.id) loadBrief(payload.type || "citizen", payload.id);
      });
    }
    if (native.feedIsOpen) {
      state.feedWindowOpen = Boolean(await native.feedIsOpen());
    }
    if (native.onFeedOpenChanged) {
      native.onFeedOpenChanged((payload) => {
        state.feedWindowOpen = Boolean(payload && payload.open);
        if (state.feedWindowOpen) hideInlineFeed();
      });
    }
  } else if (contactsBus) {
    contactsBus.addEventListener("message", (event) => {
      if (event.data && event.data.type === "open-brief" && event.data.handle) {
        loadBrief("citizen", event.data.handle);
      }
      if (event.data && event.data.type === "false-positive" && event.data.handle) {
        const key = String(event.data.handle).toLowerCase();
        state.ocrIgnore.add(key);
        rememberUnknown(key);
        state.briefCache.delete(key);
      }
    });
  }
  const briefId = briefQueryId();
  const lastQuery = String(state.settings.lastQuery || "").trim();
  if (briefId) {
    const box = $("results");
    if (box) box.hidden = true;
    await loadBrief(briefQueryType(), briefId, { collapse: true });
  } else {
    if (lastQuery.length >= 2) {
      $("search-input").value = lastQuery;
      await runSearch(lastQuery);
    }
    if (state.settings.lastBriefType && state.settings.lastBriefId) {
      await loadBrief(state.settings.lastBriefType, state.settings.lastBriefId);
    }
  }
}

init();

// 0.1.117: Game.log watchdog (main process) -> visible warning in the status line.
(function bindGameLogWatchdog() {
  const nat = typeof window !== "undefined" ? window.sentryOverlay : null;
  if (!nat || typeof nat.onGameLogStatus !== "function") return;
  let shown = "";
  nat.onGameLogStatus((p) => {
    if (!p || !p.watchdog) return;
    const w = String(p.warning || "");
    if (w) { setStatus(w, "error"); shown = w; }
    else if (shown) { setStatus(""); shown = ""; }
  });
})();
