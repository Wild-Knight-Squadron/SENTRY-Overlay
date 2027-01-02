// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const native = (typeof window !== "undefined" && window.sentryOverlay) || null;
const BT = (typeof window !== "undefined" && window.SentryBattleTrack) || {};

const state = {
  view: "list",
  track: null,
  catalog: { ships: [], locations: [] },
  addPending: null,
};

const LIVE_POLL_MS = 60 * 1000;
let trackPoll = 0;

function stopTrackPoll() {
  if (trackPoll) {
    clearInterval(trackPoll);
    trackPoll = 0;
  }
}

function $(sel, root) {
  return (root || document).querySelector(sel);
}

function apiBase() {
  return (window.SentryApi && SentryApi.baseUrl && SentryApi.baseUrl()) || "https://sentry.wildknightsquadron.com";
}

function setStatus(text) {
  const el = $("[data-bt-status]");
  if (el) el.textContent = String(text || "");
}

async function send(path) {
  return SentryApi.intelGet(path);
}

function tracksFrom(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  return data.tracks || data.battle_tracks || data.items || [];
}

function chipHtml(item) {
  const it = BT.playerItem ? BT.playerItem(item) : item;
  if (!it) return "";
  const type = it.to_type || it.type || "citizen";
  const label = it.label || it.id;
  const mark = BT.kindMark ? BT.kindMark(type) : "";
  const av = BT.avatarImg ? BT.avatarImg(it.avatar_url, label, type) : "";
  return `<button type="button" class="chip intel-ac-chip" data-type="${BT.escapeHtml(type)}" data-id="${BT.escapeHtml(it.to_id || it.id)}">${mark}${av}${BT.escapeHtml(label)} ×</button>`;
}

function shipHtml(item) {
  const it = BT.shipItem ? BT.shipItem(item) : item;
  if (!it) return "";
  return `<div class="contact-ship-chip" data-name="${BT.escapeHtml(it.name)}" data-qty="${it.qty || 1}">
    <span>${BT.escapeHtml(it.name)} <em>x${it.qty || 1}</em></span>
    <button type="button" class="ghost" data-ship-remove aria-label="remove">×</button>
  </div>`;
}

function collectDest(host) {
  if (!host) return [];
  return Array.from(host.querySelectorAll("[data-type][data-id]")).map((el) => ({
    to_type: el.getAttribute("data-type"),
    to_id: el.getAttribute("data-id"),
  }));
}

function collectShips(host) {
  if (!host) return [];
  return Array.from(host.querySelectorAll("[data-name]")).map((el) => ({
    name: el.getAttribute("data-name"),
    qty: Number(el.getAttribute("data-qty") || 1),
  }));
}

function bindChipRemove(host) {
  if (!host) return;
  host.addEventListener("click", (event) => {
    const ship = event.target.closest("[data-ship-remove]");
    if (ship) {
      const row = ship.closest("[data-name]");
      if (row) row.remove();
      return;
    }
    const chip = event.target.closest(".chip[data-id]");
    if (chip) chip.remove();
  });
}

function bindTypeahead(input, results, onPick, loader, opts) {
  const TA = window.SentryTypeahead;
  if (!TA || !TA.bind) return;
  return TA.bind(input, results, onPick, loader, Object.assign({
    optionMarkup: (it) => (BT.optionMarkup
      ? BT.optionMarkup(it)
      : `<button type="button" class="intel-ac-option">${BT.escapeHtml(it.label || it.name || it.id)}</button>`),
    debounceMs: 160,
  }, opts || {}));
}

async function suggestPeople(q) {
  if (!window.SentryApi || !SentryApi.intelSuggest) return [];
  const rows = await SentryApi.intelSuggest(q);
  const mapped = (Array.isArray(rows) ? rows : []).map((r) => ({
    id: r.id,
    to_id: r.id,
    type: r.type,
    to_type: r.type,
    label: r.label || r.id,
    avatar_url: r.avatar_url,
    sim: r.sim,
    match_pct: r.match_pct,
    handle: r.handle || (r.type === "citizen" ? r.id : undefined),
    org_sid: r.org_sid || (r.type === "organization" ? r.id : undefined),
  }));
  return BT.rankSuggest ? BT.rankSuggest(mapped, q, 12) : mapped.slice(0, 12);
}

// Battle track SHARE fields pick share destinations, so Share Groups in the
// suggest rows are filtered to the shareable groups the picker loaded
// (shareOnly). Existing chips added from the stored track are never filtered
// here; the recorders fields keep the unfiltered suggestPeople.
async function suggestSharePeople(q) {
  const rows = await suggestPeople(q);
  const D = window.SentryDissemination;
  const api = D && D.apiFromSentry ? D.apiFromSentry() : null;
  const withoutGroups = () => rows.filter((r) => !r || r.type !== "group");
  if (!D || !D.mergeShareSuggest || !api) return withoutGroups();
  try {
    return await D.mergeShareSuggest(api, q, rows, { shareOnly: true });
  } catch { return withoutGroups(); }
}

async function suggestShips(q) {
  let rows = [];
  if (BT.suggestShips) rows = BT.suggestShips(q, state.catalog);
  else {
    const ships = (state.catalog.ships || []).map((s) => (typeof s === "string" ? s : s.name || s.id)).filter(Boolean);
    const needle = q.toLowerCase();
    rows = ships.filter((n) => n.toLowerCase().includes(needle)).slice(0, 12).map((n) => ({ id: n, name: n, label: n, type: "ship" }));
  }
  return BT.rankSuggest ? BT.rankSuggest(rows, q, 12) : rows;
}

async function suggestLocations(q) {
  if (window.SentryApi && SentryApi.searchLocations) {
    try {
      const data = await SentryApi.searchLocations(q);
      const rows = (data && data.locations) || [];
      if (rows.length) {
        const mapped = rows.map((r) => ({
          id: r.id || r.name,
          name: r.name || r.id,
          label: r.label || r.name || r.id,
        }));
        return BT.rankSuggest ? BT.rankSuggest(mapped, q, 12) : mapped;
      }
    } catch { /* catalog fallback */ }
  }
  if (BT.suggestLocations) {
    const rows = BT.suggestLocations(q, state.catalog);
    return BT.rankSuggest ? BT.rankSuggest(rows, q, 12) : rows;
  }
  const locs = state.catalog.locations || [];
  const needle = String(q || "").toLowerCase();
  return locs
    .filter((row) => {
      const name = typeof row === "string" ? row : row.name || "";
      const path = BT.locationPath ? BT.locationPath(name, locs) : name;
      return `${path} ${name}`.toLowerCase().includes(needle);
    })
    .slice(0, 12)
    .map((row) => {
      const name = typeof row === "string" ? row : row.name;
      const label = BT.locationPath ? BT.locationPath(name, locs) : name;
      return { id: name, label };
    });
}

function addPeopleChip(host, item) {
  const it = BT.playerItem(item);
  if (!it || !host) return;
  if (host.querySelector(`[data-id="${CSS.escape(it.id)}"]`)) return;
  host.insertAdjacentHTML("beforeend", chipHtml(it));
}

function addShipChip(host, item) {
  const it = BT.shipItem(item);
  if (!it || !host) return;
  if (host.querySelector(`[data-name="${CSS.escape(it.name)}"]`)) return;
  host.insertAdjacentHTML("beforeend", shipHtml(it));
}

function listMarkup(part) {
  const row = (r, frozen) => {
    const id = r.public_id || "";
    const when = BT.fmtWhen(BT.lastMarkAt(r) || r.started_at || r.created_at);
    const loc = r.location || "Unknown location";
    const cls = frozen ? "bt-row is-inactive" : "bt-row is-active";
    return `<button type="button" class="${cls}" data-bt="open" data-id="${BT.escapeHtml(id)}">
      <strong>${BT.escapeHtml(loc)}</strong>
      <span class="muted">${BT.escapeHtml(id)} · ${BT.escapeHtml(when)}</span>
    </button>`;
  };
  const active = (part.active || []).map((r) => row(r, false)).join("") || `<p class="muted">No active tracks.</p>`;
  const inactive = (part.inactive || []).map((r) => row(r, true)).join("") || `<p class="muted">No inactive tracks in the last 6 hours.</p>`;
  return `
    <div class="bt-list">
      <button type="button" class="bt-start-btn" data-bt="start">Start</button>
      <h3>Active</h3>
      <div class="bt-rows">${active}</div>
      <h3>Inactive (last 6 hours)</h3>
      <div class="bt-rows">${inactive}</div>
      <p class="muted" data-bt-status></p>
    </div>`;
}

function forceFields(prefix, title) {
  return `
    <div class="contact-force-panel contact-force-${prefix === "friendly" ? "friendly" : "hostile"}">
      <h4>${title}</h4>
      <label>Players / orgs
        <div class="intel-ac-chips" data-chips="${prefix}-players"></div>
        <input class="intel-ac-input" data-ac="${prefix}-players" placeholder="Handle or org SID" autocomplete="off">
        <div class="intel-ac-results" data-ac-results="${prefix}-players" hidden></div>
      </label>
      <label>Ships
        <div class="contact-ship-list" data-chips="${prefix}-ships"></div>
        <input class="intel-ac-input" data-ac="${prefix}-ships" placeholder="Ship name, Enter to add" autocomplete="off">
        <div class="intel-ac-results" data-ac-results="${prefix}-ships" hidden></div>
      </label>
    </div>`;
}

function startMarkup() {
  const now = BT.localDatetimeValue(new Date());
  return `
    <form class="intel-form contact-form bt-form" id="bt-start-form">
      <p><button type="button" class="ghost" data-bt="back">Back</button></p>
      <h2>Start Battle Track</h2>
      <label>Where
        <input class="intel-ac-input" name="location" data-ac="location" placeholder="System > Planet > Location" autocomplete="off">
        <input type="hidden" name="location_value">
        <div class="intel-ac-results" data-ac-results="location" hidden></div>
      </label>
      <label>When started
        <input type="datetime-local" name="started_at" value="${BT.escapeHtml(now)}">
      </label>
      <section class="contact-forces">
        <h3>Initial forces</h3>
        <div class="contact-forces-grid">
          ${forceFields("friendly", "Friendly")}
          ${forceFields("enemy", "Non-friendly")}
        </div>
      </section>
      <label>Share with <span class="muted">(default list)</span>
        <div data-dissem-picker="share"></div>
        <div class="intel-ac-chips" data-chips="share"></div>
        <input class="intel-ac-input" data-ac="share" placeholder="Add citizen, org, or Share Group" autocomplete="off">
        <div class="intel-ac-results" data-ac-results="share" hidden></div>
      </label>
      <label class="bt-recorders-toggle">
        <input type="checkbox" name="designated_recorders" data-bt-recorders>
        Designated Recorders
      </label>
      <div class="bt-recorders" data-bt-recorders-box hidden>
        <label>Who can update or reopen
          <div class="intel-ac-chips" data-chips="recorders"></div>
          <input class="intel-ac-input" data-ac="recorders" placeholder="citizen, org, or group" autocomplete="off">
          <div class="intel-ac-results" data-ac-results="recorders" hidden></div>
        </label>
      </div>
      <button type="submit" class="bt-start-btn">Start</button>
      <p class="muted" data-bt-status></p>
    </form>`;
}

function nameOf(p) {
  const it = BT.playerItem(p);
  if (it) return it.label || it.id;
  return String(p || "");
}

function personLine(p) {
  const label = nameOf(p);
  if (!label) return "";
  return `<li>${BT.escapeHtml(label)}</li>`;
}

function shipLine(s, side) {
  const it = BT.shipItem(s);
  if (!it) return "";
  const st = it.status ? ` · ${BT.escapeHtml(it.status)}` : "";
  return `<li data-name="${BT.escapeHtml(it.name)}" data-side="${side}">
    ${BT.escapeHtml(it.name)} x${it.qty || 1}${st}
    <button type="button" class="ghost" data-bt="mark" data-kind="destroyed" data-name="${BT.escapeHtml(it.name)}" data-side="${side}">Destroyed</button>
    <button type="button" class="ghost" data-bt="mark" data-kind="disabled" data-name="${BT.escapeHtml(it.name)}" data-side="${side}">Disabled</button>
  </li>`;
}

function eventMentions(ev) {
  const p = ev && ev.payload && typeof ev.payload === "object" ? ev.payload : {};
  return p.mentions || ev.mentions || [];
}

function eventBodyHtml(ev, text) {
  const kind = BT.eventKind ? BT.eventKind(ev) : String((ev && (ev.event_kind || ev.kind || ev.type)) || "comment");
  if (kind === "comment" && window.SentryMentions && SentryMentions.formatBody) {
    return SentryMentions.formatBody(text, eventMentions(ev), { overlay: Boolean(window.sentryOverlay) });
  }
  return BT.escapeHtml(text);
}

function eventLine(ev) {
  const kind = BT.eventKind ? BT.eventKind(ev) : String((ev && (ev.event_kind || ev.kind || ev.type)) || "comment");
  const text = BT.eventText ? BT.eventText(ev) : String((ev && (ev.text || ev.body || ev.comment || ev.handle || ev.ship || ev.name)) || "");
  const who = (ev && (ev.author_handle || ev.actor_handle || ev.handle || ev.author)) || "";
  const when = BT.fmtWhen(ev && (ev.created_at || ev.mark_time || ev.at));
  return `<li class="bt-tl bt-tl-${BT.escapeHtml(kind)}">
    <strong>${BT.escapeHtml(kind)}</strong>
    ${eventBodyHtml(ev, text)}
    <span class="muted">${BT.escapeHtml(who)} · ${BT.escapeHtml(when)}</span>
  </li>`;
}

function headerInner(track) {
  const live = BT.isLive(track);
  return `${live ? "Live" : "Frozen"} · started ${BT.escapeHtml(BT.fmtWhen(track.started_at || track.created_at))}`;
}

function forcesInner(track) {
  const roster = BT.rosterOf(track);
  return `
        <div class="contact-forces-grid">
          <div class="contact-force-panel contact-force-friendly">
            <h4>Friendly</h4>
            <h5>Players</h5>
            <ul>${roster.friendly_players.map(personLine).join("") || "<li class='muted'>None</li>"}</ul>
            <h5>Orgs</h5>
            <ul>${roster.friendly_orgs.map(personLine).join("") || "<li class='muted'>None</li>"}</ul>
            <h5>Ships</h5>
            <ul>${roster.friendly_ships.map((s) => shipLine(s, "friendly")).join("") || "<li class='muted'>None</li>"}</ul>
          </div>
          <div class="contact-force-panel contact-force-hostile">
            <h4>Non-friendly</h4>
            <h5>Players</h5>
            <ul>${roster.enemy_players.map(personLine).join("") || "<li class='muted'>None</li>"}</ul>
            <h5>Orgs</h5>
            <ul>${roster.enemy_orgs.map(personLine).join("") || "<li class='muted'>None</li>"}</ul>
            <h5>Ships</h5>
            <ul>${roster.enemy_ships.map((s) => shipLine(s, "enemy")).join("") || "<li class='muted'>None</li>"}</ul>
          </div>
        </div>`;
}

// 0.1.126 quick bar: range / mine only / pause / clear (view only, this PC).
const qbBattle = { settings: {}, paused: false, clearedAt: 0, sessionStart: Date.now() };

function eventTime(ev) {
  const t = Date.parse((ev && (ev.created_at || ev.mark_time || ev.at)) || "");
  return Number.isFinite(t) ? t : 0;
}

/** Pure; unit-tested. o = { range, mineOnly, me, party:[handles], clearedAt, sessionStart, now } */
function filterTimeline(events, o) {
  const opts = o || {};
  const now = Number(opts.now) || Date.now();
  const me = String(opts.me || "").toLowerCase();
  const party = new Set((opts.party || []).map((h) => String(h || "").toLowerCase()));
  if (me) party.add(me);
  return (events || []).filter((ev) => {
    const t = eventTime(ev);
    if (opts.clearedAt && t && t <= opts.clearedAt) return false;
    if (opts.range === "15m" && t && now - t > 15 * 60 * 1000) return false;
    if (opts.range === "session" && t && opts.sessionStart && t < opts.sessionStart) return false;
    if (opts.mineOnly) {
      const who = [ev && (ev.author_handle || ev.actor_handle || ev.handle || ev.author)]
        .concat((eventMentions(ev) || []).map((m) => (m && (m.handle || m.id)) || m))
        .map((h) => String(h || "").toLowerCase()).filter(Boolean);
      if (!who.some((h) => party.has(h))) return false;
    }
    return true;
  });
}

function timelineInner(track) {
  const s = qbBattle.settings || {};
  const events = filterTimeline(track.events || [], {
    range: s.battleRange, mineOnly: s.battleMineOnly === true, me: meHandle(),
    clearedAt: qbBattle.clearedAt, sessionStart: qbBattle.sessionStart,
  });
  return events.map(eventLine).join("") || `<li class="muted">No marks yet.</li>`;
}

function rosterAddForm(canWrite, live) {
  if (!canWrite || !live) return "";
  return `<form class="intel-form contact-form bt-add-form" id="bt-roster-form">
          <h3>Add to roster</h3>
          <label>Player / org
            <div class="intel-ac-chips" data-chips="roster-people"></div>
            <input class="intel-ac-input" data-ac="roster-people" placeholder="Handle or org SID" autocomplete="off">
            <div class="intel-ac-results" data-ac-results="roster-people" hidden></div>
          </label>
          <label>Ship
            <div class="contact-ship-list" data-chips="roster-ships"></div>
            <input class="intel-ac-input" data-ac="roster-ships" placeholder="Ship name" autocomplete="off">
            <div class="intel-ac-results" data-ac-results="roster-ships" hidden></div>
          </label>
          <div class="bt-add-side">
            <button type="submit" name="side" value="friendly" class="bt-start-btn">Add as friendly</button>
            <button type="submit" name="side" value="enemy" class="bt-enemy-btn contact-force-hostile">Add as enemy</button>
          </div>
        </form>`;
}

function patchTrackView(track) {
  const root = document.querySelector(".bt-track");
  if (!root) return;
  const title = root.querySelector("[data-bt-title]");
  if (title) title.textContent = BT.trackTitle(track);
  const header = root.querySelector("[data-bt-header]");
  if (header) header.innerHTML = headerInner(track);
  const forces = root.querySelector("[data-bt-forces]");
  if (forces) forces.innerHTML = forcesInner(track);
  const timeline = root.querySelector("[data-bt-timeline]");
  if (timeline) timeline.innerHTML = timelineInner(track);
}

function trackMarkup(track) {
  const id = track.public_id || "";
  const url = BT.webUrl(id, apiBase());
  const live = BT.isLive(track);
  const canWrite = track.can_write !== false;
  const canReopen = track.can_reopen === true;
  return `
    <div class="bt-track" data-id="${BT.escapeHtml(id)}">
      <p><button type="button" class="ghost" data-bt="back">Back</button></p>
      <h2 data-bt-title>${BT.escapeHtml(BT.trackTitle(track))}</h2>
      <p class="muted" data-bt-header>${headerInner(track)}</p>
      <div class="bt-actions">
        <button type="button" data-bt="open-web">Open SENTRY-Web</button>
        <button type="button" data-bt="copy-link">Copy SENTRY-Web</button>
        ${!live && canReopen
          ? `<button type="button" data-bt="reopen" data-id="${BT.escapeHtml(id)}">Reopen</button>`
          : ""}
        ${live && canWrite
          ? `<button type="button" class="danger" data-bt="close-battle" data-id="${BT.escapeHtml(id)}">Close battle</button>`
          : ""}
      </div>
      <section class="contact-forces" data-bt-forces>${forcesInner(track)}</section>
      ${rosterAddForm(canWrite, live)}
      <section>
        <h3>Timeline</h3>
        <ul class="bt-timeline" data-bt-timeline>${timelineInner(track)}</ul>
        ${canWrite && live ? `<form class="intel-form contact-form bt-comment-form" id="bt-comment-form">
          <label>Comment
            <textarea name="comment" rows="3" maxlength="4000" placeholder="Mark a note. Type @ to mention a citizen, org, or group."></textarea>
            <div class="intel-mention-results" data-mention-results hidden></div>
          </label>
          <button type="submit" class="bt-start-btn">Add comment</button>
        </form>` : ""}
      </section>
      ${canEditDissem(track) ? `<section class="bt-dissem">
        <h3>Share with</h3>
        <div data-dissem-picker="share"></div>
        <div class="intel-ac-chips" data-chips="share"></div>
        <input class="intel-ac-input" data-ac="share" placeholder="Add citizen, org, or Share Group" autocomplete="off">
        <div class="intel-ac-results" data-ac-results="share" hidden></div>
        <button type="button" data-bt="save-shares">Save audience</button>
      </section>` : ""}
      <p class="muted" data-bt-status></p>
      <p hidden data-web-url>${BT.escapeHtml(url)}</p>
    </div>`;
}

function meHandle() {
  try {
    if (window.SentryApi && typeof SentryApi.meHandle === "function") return SentryApi.meHandle() || "";
  } catch { /* ignore */ }
  return "";
}

function canEditDissem(track) {
  if (BT.canEditDissemination) return BT.canEditDissemination(track, meHandle());
  return Boolean(track && track.can_write);
}

function queryOpts() {
  try {
    const q = new URLSearchParams(window.location.search);
    const out = { view: q.get("view") || "", start: q.get("start") === "1" };
    const add = q.get("add") || "";
    if (add) {
      try { out.add = JSON.parse(decodeURIComponent(add)); } catch {
        try { out.add = JSON.parse(atob(add)); } catch { out.add = null; }
      }
    }
    return out;
  } catch {
    return { view: "", start: false, add: null };
  }
}

async function showList() {
  stopTrackPoll();
  state.view = "list";
  const root = document.getElementById("battle-root");
  root.innerHTML = `<p class="muted">Loading tracks…</p>`;
  try {
    const data = await SentryApi.listBattleTracks();
    const part = BT.partitionTracks(tracksFrom(data), Date.now());
    root.innerHTML = listMarkup(part);
    setStatus("");
  } catch (err) {
    root.innerHTML = listMarkup({ active: [], inactive: [] });
    setStatus(err && err.message ? err.message : "Could not load tracks.");
  }
}

function bindForceSuggest(form) {
  ["friendly", "enemy"].forEach((side) => {
    bindTypeahead(
      form.querySelector(`[data-ac="${side}-players"]`),
      form.querySelector(`[data-ac-results="${side}-players"]`),
      (item) => addPeopleChip(form.querySelector(`[data-chips="${side}-players"]`), item),
      suggestPeople,
    );
    bindTypeahead(
      form.querySelector(`[data-ac="${side}-ships"]`),
      form.querySelector(`[data-ac-results="${side}-ships"]`),
      (item) => addShipChip(form.querySelector(`[data-chips="${side}-ships"]`), item),
      suggestShips,
    );
    bindChipRemove(form.querySelector(`[data-chips="${side}-players"]`));
    bindChipRemove(form.querySelector(`[data-chips="${side}-ships"]`));
  });
}

async function showStart(prefill) {
  state.view = "start";
  const root = document.getElementById("battle-root");
  root.innerHTML = startMarkup();
  const form = document.getElementById("bt-start-form");
  bindForceSuggest(form);
  bindTypeahead(
    form.querySelector('[data-ac="location"]'),
    form.querySelector('[data-ac-results="location"]'),
    (item) => {
      BT.applyLocationPick(
        form.querySelector('[name="location"]'),
        form.querySelector("[name=location_value]"),
        item,
      );
    },
    suggestLocations,
    { keepValue: true },
  );
  bindChipRemove(form.querySelector('[data-chips="share"]'));
  bindChipRemove(form.querySelector('[data-chips="recorders"]'));
  bindTypeahead(
    form.querySelector('[data-ac="share"]'),
    form.querySelector('[data-ac-results="share"]'),
    (item) => addPeopleChip(form.querySelector('[data-chips="share"]'), item),
    suggestSharePeople,
  );
  bindTypeahead(
    form.querySelector('[data-ac="recorders"]'),
    form.querySelector('[data-ac-results="recorders"]'),
    (item) => addPeopleChip(form.querySelector('[data-chips="recorders"]'), item),
    suggestPeople,
  );
  const recBox = form.querySelector("[data-bt-recorders-box]");
  const recToggle = form.querySelector("[data-bt-recorders]");
  recToggle.addEventListener("change", () => {
    recBox.hidden = !recToggle.checked;
  });
  if (window.SentryDissemination) {
    SentryDissemination.mount(form.querySelector("[data-dissem-picker]"), {
      api: (path) => send(path),
      applyDestinations: (rows) => {
        const box = form.querySelector('[data-chips="share"]');
        if (!box) return;
        box.innerHTML = "";
        (rows || []).forEach((s) => addPeopleChip(box, s));
      },
    });
  }
  if (prefill && (prefill.side === "friendly" || prefill.side === "enemy")) {
    const side = prefill.side;
    if (prefill.kind === "ship") addShipChip(form.querySelector(`[data-chips="${side}-ships"]`), prefill);
    else addPeopleChip(form.querySelector(`[data-chips="${side}-players"]`), prefill);
  }
}

function bindRosterForm(id) {
  const form = document.getElementById("bt-roster-form");
  if (!form) return;
  bindChipRemove(form.querySelector('[data-chips="roster-people"]'));
  bindChipRemove(form.querySelector('[data-chips="roster-ships"]'));
  bindTypeahead(
    form.querySelector('[data-ac="roster-people"]'),
    form.querySelector('[data-ac-results="roster-people"]'),
    (item) => addPeopleChip(form.querySelector('[data-chips="roster-people"]'), item),
    suggestPeople,
  );
  bindTypeahead(
    form.querySelector('[data-ac="roster-ships"]'),
    form.querySelector('[data-ac-results="roster-ships"]'),
    (item) => addShipChip(form.querySelector('[data-chips="roster-ships"]'), item),
    suggestShips,
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const side = (event.submitter && event.submitter.value) || "";
    if (side !== "friendly" && side !== "enemy") return;
    const people = collectDest(form.querySelector('[data-chips="roster-people"]'));
    const ships = collectShips(form.querySelector('[data-chips="roster-ships"]'));
    const typedPeople = String((form.querySelector('[data-ac="roster-people"]') || {}).value || "").trim();
    const typedShip = String((form.querySelector('[data-ac="roster-ships"]') || {}).value || "").trim();
    const events = [];
    people.forEach((p) => {
      const kind = (p.to_type === "organization" || p.to_type === "org") ? "org" : "player";
      events.push(BT.rosterAddEvent({ kind, side, id: p.to_id, handle: p.to_id, label: p.to_id }));
    });
    ships.forEach((sh) => {
      events.push(BT.rosterAddEvent({ kind: "ship", side, name: sh.name, id: sh.name }));
    });
    if (!people.length && typedPeople) {
      events.push(BT.rosterAddEvent({ kind: "player", side, handle: typedPeople, id: typedPeople }));
    }
    if (!ships.length && typedShip) {
      events.push(BT.rosterAddEvent({ kind: "ship", side, name: typedShip, id: typedShip }));
    }
    const pending = events.filter(Boolean);
    if (!pending.length) {
      setStatus("Pick a player, org, or ship, then Add as friendly or Add as enemy.");
      return;
    }
    try {
      for (const ev of pending) await SentryApi.postBattleEvent(id, ev);
      await showTrack(id);
    } catch (err) {
      setStatus(err.message || "Could not add to roster.");
    }
  });
}

function startTrackPoll(id, track) {
  stopTrackPoll();
  if (!BT.isLive(track)) return;
  trackPoll = setInterval(async () => {
    if (state.view !== "track") { stopTrackPoll(); return; }
    if (qbBattle.paused) return;
    try {
      const fresh = await SentryApi.getBattleTrack(id);
      state.track = fresh;
      if (!BT.isLive(fresh)) {
        stopTrackPoll();
        await showTrack(id);
        return;
      }
      patchTrackView(fresh);
    } catch { /* keep composer */ }
  }, LIVE_POLL_MS);
}

async function showTrack(id, add) {
  stopTrackPoll();
  state.view = "track";
  const root = document.getElementById("battle-root");
  root.innerHTML = `<p class="muted">Loading track…</p>`;
  try {
    if (add && (add.side === "friendly" || add.side === "enemy")) {
      const ev = BT.rosterAddEvent(add);
      if (ev) await SentryApi.postBattleEvent(id, ev);
    }
    const track = await SentryApi.getBattleTrack(id);
    state.track = track;
    root.innerHTML = trackMarkup(track);
    bindTrackDissem(root, track);
    bindRosterForm(id);
    startTrackPoll(id, track);
    const form = document.getElementById("bt-comment-form");
    if (form) {
      if (window.SentryMentions && SentryMentions.bind) {
        SentryMentions.bind(form, { selector: "textarea[name='comment'], textarea[name='body']" });
      }
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const text = String(form.querySelector("[name=comment]").value || "").trim();
        if (!text) return;
        try {
          await SentryApi.postBattleEvent(id, { kind: "comment", text, body: text });
          await showTrack(id);
        } catch (err) {
          setStatus(err.message || "Comment failed.");
        }
      });
    }
  } catch (err) {
    root.innerHTML = `<p class="muted">${BT.escapeHtml(err.message || "Could not open track.")}</p>
      <p><button type="button" class="ghost" data-bt="back">Back</button></p>`;
  }
}


function bindTrackDissem(root, track) {
  if (!root || !canEditDissem(track)) return;
  const box = root.querySelector('[data-chips="share"]');
  bindChipRemove(box);
  bindTypeahead(
    root.querySelector('[data-ac="share"]'),
    root.querySelector('[data-ac-results="share"]'),
    (item) => addPeopleChip(box, item),
    suggestSharePeople,
  );
  if (window.SentryDissemination) {
    SentryDissemination.mount(root.querySelector("[data-dissem-picker]"), {
      api: (path) => send(path),
      skipPrefill: true,
      applyDestinations: (rows) => {
        if (!box) return;
        box.innerHTML = "";
        (rows || []).forEach((s) => addPeopleChip(box, s));
      },
    });
  }
  (track.shares || track.destinations || []).forEach((s) => addPeopleChip(box, s));
}

async function submitStart(form) {
  const recordersOn = Boolean(form.querySelector("[data-bt-recorders]").checked);
  const body = BT.startPayload({
    location: (form.querySelector("[name=location_value]") && form.querySelector("[name=location_value]").value)
      || form.querySelector("[name=location]").value,
    started_at: form.querySelector("[name=started_at]").value,
    friendly_players: collectDest(form.querySelector('[data-chips="friendly-players"]')),
    enemy_players: collectDest(form.querySelector('[data-chips="enemy-players"]')),
    friendly_ships: collectShips(form.querySelector('[data-chips="friendly-ships"]')),
    enemy_ships: collectShips(form.querySelector('[data-chips="enemy-ships"]')),
    shares: collectDest(form.querySelector('[data-chips="share"]')),
    recorders: collectDest(form.querySelector('[data-chips="recorders"]')),
    designated_recorders: recordersOn,
  });
  if (!body.location) {
    setStatus("Where is required.");
    return;
  }
  setStatus("Saving…");
  try {
    const saved = await SentryApi.createBattleTrack(body);
    const id = saved && saved.public_id;
    if (!id) throw new Error("Save did not return a track id.");
    await showTrack(id);
  } catch (err) {
    setStatus(err && err.message ? err.message : "Save failed.");
  }
}

async function markShip(id, kind, name, side) {
  try {
    const body = BT.markEvent ? BT.markEvent(kind, name, side) : { kind, side, ship: name, name, unit: { kind: "ship", id: name, name } };
    await SentryApi.postBattleEvent(id, body);
    await showTrack(id);
  } catch (err) {
    setStatus(err.message || "Mark failed.");
  }
}

async function closeBattle(id) {
  try {
    await SentryApi.closeBattleTrack(id);
    await showList();
  } catch (err) {
    setStatus(err.message || "Close failed.");
  }
}

function reopenErrorMessage(err) {
  const raw = err && err.message ? String(err.message).trim() : "";
  if (!raw) return "Could not reopen this track.";
  if (/reopen/i.test(raw) || /cap/i.test(raw)) return raw;
  return `Could not reopen: ${raw}`;
}

async function reopenBattle(id) {
  try {
    await SentryApi.reopenBattleTrack(id);
    await showTrack(id);
  } catch (err) {
    const viewing = state.view === "track" && document.querySelector(".bt-track");
    if (!viewing) {
      try { await showTrack(id); } catch { /* still show the reopen error */ }
    }
    setStatus(reopenErrorMessage(err));
  }
}

function bindRoot(root) {
  if (window.SentryMentions && SentryMentions.bindProfileClicks) SentryMentions.bindProfileClicks(root);
  root.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-bt]");
    if (!btn) return;
    const act = btn.getAttribute("data-bt");
    const id = btn.getAttribute("data-id") || (state.track && state.track.public_id) || "";
    if (act === "start") { await showStart(state.addPending); state.addPending = null; return; }
    if (act === "back") { await showList(); return; }
    if (act === "open" && id) { await showTrack(id); return; }
    if (act === "reopen" && id) { await reopenBattle(id); return; }
    if (act === "close-battle" && id) { await closeBattle(id); return; }
    if (act === "open-web") {
      const url = ($("[data-web-url]") && $("[data-web-url]").textContent) || BT.webUrl(id, apiBase());
      if (url && native && native.openExternal) native.openExternal(url);
      else if (url) window.open(url, "_blank", "noopener");
      return;
    }
    if (act === "copy-link") {
      const url = ($("[data-web-url]") && $("[data-web-url]").textContent) || BT.webUrl(id, apiBase());
      if (!url) return;
      if (native && native.clipboardWriteText) native.clipboardWriteText(url);
      else if (navigator.clipboard) navigator.clipboard.writeText(url);
      return;
    }
    if (act === "mark") {
      await markShip(id, btn.getAttribute("data-kind"), btn.getAttribute("data-name"), btn.getAttribute("data-side"));
      return;
    }
    if (act === "save-shares" && id) {
      try {
        const shares = collectDest(root.querySelector('[data-chips="share"]'));
        await SentryApi.patchBattleTrack(id, { shares });
        await showTrack(id);
      } catch (err) {
        setStatus(err.message || "Could not save audience.");
      }
    }
  });
  root.addEventListener("submit", async (event) => {
    if (event.target && event.target.id === "bt-start-form") {
      event.preventDefault();
      await submitStart(event.target);
    }
  });
}

async function boot() {
  if (native && native.getSettings) {
    const settings = await native.getSettings();
    if (window.SentryApi && SentryApi.applySettings) window.SentryApi.applySettings(settings);
    if (window.SentryPreviewHud) window.SentryPreviewHud.apply(settings);
    qbBattle.settings = settings || {};
    if (native.onQuickbarAction) native.onQuickbarAction((a) => {
      const name = a && a.name;
      if (name === "battlePause") qbBattle.paused = true;
      else if (name === "battleResume") qbBattle.paused = false;
      else if (name === "battleClear") qbBattle.clearedAt = Date.now();
      if (state.track && state.view === "track") patchTrackView(state.track);
    });
    const QB = window.SentryQuickBar;
    if (QB && QB.mountPane && document.getElementById("pane-qb")) {
      qbBattle.bar = QB.mountPane({
        bar: document.getElementById("pane-qb"), menu: document.getElementById("pane-qb-menu"), view: "battle", doc: document,
        getSettings: () => qbBattle.settings,
        session: () => ({ battlePaused: qbBattle.paused }),
        setSettings: async (patch) => { const n = await native.setSettings(patch); if (n) qbBattle.settings = n; if (state.track && state.view === "track") patchTrackView(state.track); },
        confirm: (m) => window.confirm(m),
        onAction: (name) => {
          if (name === "battlePause") qbBattle.paused = !qbBattle.paused;
          else if (name === "battleClear") qbBattle.clearedAt = Date.now();
          if (state.track && state.view === "track") patchTrackView(state.track);
        },
      });
    }
    if (native.onSettings) native.onSettings((next) => {
      qbBattle.settings = next || {};
      if (qbBattle.bar) qbBattle.bar.render();
      if (state.track && state.view === "track") patchTrackView(state.track);
      if (window.SentryApi && SentryApi.applySettings) window.SentryApi.applySettings(next);
      if (window.SentryPreviewHud) window.SentryPreviewHud.apply(next);
    });
  }
  try {
    if (window.SentryApi && SentryApi.contactReportCatalog) {
      state.catalog = await SentryApi.contactReportCatalog() || { ships: [], locations: [] };
    }
  } catch {
    state.catalog = { ships: [], locations: [] };
  }
  const root = document.getElementById("battle-root");
  if (!root) return;
  bindRoot(root);
  const close = document.getElementById("btn-close");
  if (close && native && native.closeHudDrawer) close.addEventListener("click", () => native.closeHudDrawer());
  const q = queryOpts();
  if (q.view) {
    await showTrack(q.view, q.add);
    return;
  }
  if (q.start || q.add) {
    state.addPending = q.add || null;
    await showStart(q.add);
    return;
  }
  await showList();
}

if (typeof document !== "undefined") boot();

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    filterTimeline,
    listMarkup,
    trackMarkup,
    showTrack,
    showList,
    reopenBattle,
    reopenErrorMessage,
    bindRoot,
    suggestPeople,
    suggestSharePeople,
  };
}
