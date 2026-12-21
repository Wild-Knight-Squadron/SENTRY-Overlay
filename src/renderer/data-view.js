// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.119 Data view (replaces the Share and Intel tabs).
 * overlay-data-sources-ux.md: inputs left, live flow middle, outputs right.
 * Every row: valve, live status, resolve button when not healthy, hover info.
 *
 * Hard rules kept here:
 * - Intel sharing, geid sharing and debug uploads are explicit opt-ins. Only
 * the user's own click on that valve turns one on (and it asks once). No
 * resolve button turns them on; those only point at the switch.
 * - Global chat lookups always run; the valve only hides them from the list.
 * - Filters are local: nothing is sent to the sender.
 */
const $ = (id) => (typeof document !== "undefined" ? document.getElementById(id) : null);
const native = (typeof window !== "undefined" && window.sentryOverlay) || null;
const CO = (typeof window !== "undefined" && window.ContactOrigin) || (typeof require === "function" ? require("./contact-origin") : null);
const SR = (typeof window !== "undefined" && window.SharerRules) || (typeof require === "function" ? require("./sharer-rules") : null);

const COLORS = {
  gamelog: "#00e5ff", global_chat: "#b388ff", reader: "#ffd740", party: "#69f0ae", hud: "#ffd740",
  nearby_ships: "#40c4ff", kill_feed: "#ff5c8a", shared: "#ff9e40", association: "#e0e0e0",
  ok: "#00e676", warn: "#ffc400", err: "#ff1744", lookups: "#00e5ff", out: "#69f0ae", debug: "#8899aa",
};
const GLYPH = { ok: "●", warn: "◐", error: "✕", off: "○", idle: "◌" };

const DEBUG_ROWS = [
  { key: "gameLogDebugForward", label: "Game.log lines for parser debugging", what: "Raw Game.log lines of your current session (masked), how the parser read them, and the Contacts list it built.", where: "Game.log debug" },
  { key: "parsepackUnknownsForward", label: "Parser unknowns", what: "Samples of Game.log lines no parser rule recognized (masked).", where: "parser samples" },
  { key: "readerDebug", label: "Reader screenshots / OCR samples", what: "Name reader capture crops and the text read, for OCR tuning.", where: "debug screenshots" },
  { key: "healthTelemetry", label: "Health reports", what: "App start/stop, crashes, errors, updates, sign-in and health checks. Labels and counts only.", where: "health reports, kept up to 90 days" },
  { key: "telemetryExtra", label: "Extra telemetry", what: "Usage counts, options, upload, performance, network, reader and rate-limit numbers.", where: "telemetry" },
  { key: "forwardClientLogs", label: "Client logs", what: "The Overlay's own recent log lines after a crash or error (at most once per 30 minutes). Tokens stripped.", where: "client logs" },
];

const LOCAL_INPUTS = [
  { id: "gamelog", label: "Game.log", produces: "gamelog", tip: "Star Citizen's Game.log on this PC.\nData: players, ships, party, places and quantum targets, server, kills, nearby ships.\nValve off = Contacts won't fill from Game.log. Nothing is sent just because this is on." },
  { id: "party", label: "Party", tip: "Your party members, from Game.log and HUD party lines.\nValve off = party members and their ships are hidden from your lists." },
  // 0.1.121: Name reader is the parent (screen reading); its real sub-sources nest under it.
  { id: "reader", label: "Name reader", tip: "Reads names from your screen (chat region and HUD / scan).\nParent valve = Name reader on/off: off turns off every source below it.\nNothing is uploaded from here unless Intel sharing is on." },
  { id: "global_chat", parent: "reader", label: "Global chat", tip: "Players who post in Global chat.\nData: RSI handle and time of message. Not the message.\nComes from: Name reader (chat region on screen).\nLookups always run, so profiles stay up to date.\nValve off = hidden from Players list only." },
  { id: "hud", parent: "reader", label: "HUD / scan names", tip: "Names the name reader picks up from HUD / scan text and from party, org and friend chat tags in the chat region.\nData: RSI handle.\nValve off = not added to your lists (the reader keeps running for Global chat)." },
  { id: "nearby_ships", label: "Nearby ships", tip: "Ships seen near you (Game.log ATC / area intel).\nValve off = not added to your Ships list." },
  // 0.1.138 (ticket 1170): the Kill feed option is removed (it never worked).
  // Kills/deaths are still parsed and tagged; stored localSourceValves.kill_feed is ignored.
];

const state = {
  settings: { signedIn: false, intelStreamEnabled: false, streamsShowOnlyActive: true },
  status: null,
  presence: { sources: [], destinations: [], me: {} },
  counts: { players: 0, ships: 0 },
  prev: {},
  rateWin: {},
  orgInfo: {},
  openPanel: "",
  flow: null,
  rate: [],
  fixedUntil: {},
  history: { shared_from: [], shared_to: [] },
  allowMsg: null,
};

/** Entity type icons (same marks SENTRY-Web uses for citizen / org / Share Group). */
function kindMark(type) {
  if (type === "organization" || type === "org") {
    return '<svg class="intel-kind-icon org" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="4.3" r="2.15"/><path d="M4.3 11.5c.35-2.05 1.75-3.15 3.7-3.15s3.35 1.1 3.7 3.15"/><circle cx="3.35" cy="5.7" r="1.75"/><path d="M0.55 12.5c.25-1.7 1.35-2.65 2.8-2.65.95 0 1.75.5 2.25 1.3"/><circle cx="12.65" cy="5.7" r="1.75"/><path d="M10.4 11.15c.5-.8 1.3-1.3 2.25-1.3 1.45 0 2.55.95 2.8 2.65"/></svg>';
  }
  if (type === "group") {
    return '<svg class="intel-kind-icon group" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.4l1.05 3.22h3.39l-2.74 1.99.99 3.25L8 7.9l-2.69 1.96.99-3.25-2.74-1.99h3.39z"/><path d="M3.2 8.6l.7 2.14h2.26l-1.83 1.33.66 2.16L3.2 13.1l-1.79 1.29.66-2.16-1.83-1.33h2.26z"/><path d="M12.8 8.6l.7 2.14h2.26l-1.83 1.33.66 2.16-1.79-1.29-1.79 1.29.66-2.16-1.83-1.33h2.26z"/></svg>';
  }
  return '<svg class="intel-kind-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.1" r="3.2"/><path d="M2.2 14.6c.5-3.4 2.7-5.2 5.8-5.2s5.3 1.8 5.8 5.2"/></svg>';
}

function avatarProxy() {
  return (typeof window !== "undefined" && window.AvatarProxy)
    || (typeof require === "function" ? require("./avatar-proxy") : null);
}

function avatarImg(url) {
  const u = String(url || "").trim();
  const Proxy = avatarProxy();
  if (Proxy && Proxy.isSafeDataAvatar && Proxy.isSafeDataAvatar(u)) {
    return `<img class="df-avatar" src="${esc(u)}" alt="" decoding="sync">`;
  }
  if (Proxy && Proxy.img) return Proxy.img(u, "df-avatar");
  return "";
}

/** 0.1.120 destination search: suggestion item -> what /intel-stream/allow wants.
 * Share Group suggestions carry the numeric group id; the allow list is keyed by name. */
function allowTarget(item) {
  const type = item.type === "org" ? "organization" : (item.type || item.to_type || "citizen");
  const ident = type === "group" ? (item.label || item.name || item.id) : (item.id || item.handle || item.to_id || item.label);
  return { type, ident: String(ident || "").trim(), label: item.label || item.name || ident };
}

/** Dest already present? (feedback "already a destination"). */
function hasDestination(dests, type, ident) {
  const want = type === "group" ? String(ident).replace(/ /g, "_").toLowerCase() : String(ident).toLowerCase();
  return (dests || []).some((d) => (d.entity_type || "citizen") === type
    && (type === "group" ? String(d.handle || d.id).replace(/ /g, "_").toLowerCase() : String(d.handle || d.id).toLowerCase()) === want);
}

/** Online people an output would reach right now (you are never counted). */
function recipientCounts(dests) {
  let online = 0; let same = 0; let allowed = 0;
  for (const d of dests || []) {
    if (d.allowed === false) continue;
    allowed += 1;
    const t = d.entity_type || "citizen";
    if (t === "citizen") { online += d.overlay_active ? 1 : 0; same += d.same_shard && d.overlay_active ? 1 : 0; }
    else { online += Number(d.overlay_active_count || 0); same += Number(d.same_shard_count || 0); }
  }
  return { allowed, online, same };
}

/** 0.1.120 Inputs: everyone who shares (or has shared) with you, online first then A-Z. */
function mergeSharers(sources, history) {
  const map = new Map();
  for (const src of sources || []) map.set(String(src.handle || "").toLowerCase(), { ...src, online: Boolean(src.overlay_active) });
  for (const h of history || []) {
    const k = String(h.handle || "").toLowerCase();
    if (!k) continue;
    if (map.has(k)) { const cur = map.get(k); cur.online = cur.online || Boolean(h.online); cur.history = h; continue; }
    // 0.1.138 (ticket 1172): carry the history row's share routes (share_history
    // shape: via = [{entity_type, to, active}]) onto the merged row as a route
    // list, so grouping can place a history-only sharer under the org(s) that
    // granted the share. Inactive org routes are kept for history-only display:
    // the org DID grant a share to the viewer at some point (choice stated in
    // the hand-in). via stays a scalar string (first route's entity_type); an
    // object is never stringified into via.
    const histRoutes = Array.isArray(h.via_routes)
      ? h.via_routes
      : Array.isArray(h.via) ? h.via.filter((r) => r && typeof r === "object") : undefined;
    const viaScalar = typeof h.via === "string"
      ? h.via
      : histRoutes && histRoutes.length
        ? String((histRoutes[0] && (histRoutes[0].entity_type || histRoutes[0].kind || histRoutes[0].type)) || "") || undefined
        : undefined;
    map.set(k, {
      handle: h.handle, history: h, historyOnly: true, online: Boolean(h.online), overlay_active: Boolean(h.online),
      you_subscribed: true, same_shard: false,
      via: viaScalar,
      via_id: h.via_id,
      via_list: Array.isArray(h.via_list) ? h.via_list : undefined,
      via_routes: histRoutes,
    });
  }
  return sortSharers([...map.values()]);
}

function sortSharers(list) {
  return list.slice().sort((a, b) => (Number(Boolean(b.online)) - Number(Boolean(a.online))) || String(a.handle).toLowerCase().localeCompare(String(b.handle).toLowerCase()));
}

/** 0.1.129 Inputs shard filter (display only; pure, unit-tested). Merged sharer rows in,
 * rows out. With "Show inputs from all shards" off (default) only senders on YOUR server
 * are listed. Sender shard comes from the presence list (same_shard, worked out by SENTRY
 * from each sender's heartbeat). Rows with no live presence (shared before, not sharing now)
 * have no server info and count as other-server. When your own server is not known yet
 * nothing can be compared, so nothing is hidden. Counters and the stream are not touched. */
function filterSharersByShard(list, opts) {
  const o = opts || {};
  const all = Array.isArray(list) ? list : [];
  if (o.showAll === true || o.shardKnown === false) return { rows: all, hidden: 0 };
  const rows = all.filter((s) => !s.historyOnly && s.same_shard !== false);
  return { rows, hidden: all.length - rows.length };
}

function isCollapsedIn(map, id) {
  const m = map || {};
  if (m[id] === true) return true;
  return m.all === true && m[id] !== false; // 0.1.126 quick bar "Collapse all"
}

function isCollapsed(id, settings) {
  return isCollapsedIn((settings || state.settings).dataCollapsed, id);
}

/** Next dataCollapsed map after toggling one group (pure; unit-tested). */
function collapseNext(map, key) {
  const cur = { ...(map || {}) };
  if (isCollapsedIn(cur, key)) {
    if (cur.all === true) cur[key] = false; else delete cur[key];
  } else if (cur.all === true) delete cur[key];
  else cur[key] = true;
  return cur;
}

/** 0.1.126 quick bar view: which Data view parts show (pure; unit-tested). */
const DATA_VIEW_PARTS = {
  all: { local: true, shared: true, lookups: true, flow: true, out: true },
  inputs: { local: true, shared: true, lookups: true, flow: false, out: false },
  outputs: { local: false, shared: false, lookups: false, flow: false, out: true },
  sharers: { local: false, shared: true, lookups: false, flow: false, out: false },
};
function dataViewParts(mode) {
  return DATA_VIEW_PARTS[mode] || DATA_VIEW_PARTS.all;
}

function isDataFlowPopout(search) {
  const q = search != null ? String(search) : (typeof location !== "undefined" ? location.search : "");
  try { return new URLSearchParams(q.charAt(0) === "?" ? q.slice(1) : q).get("popout") === "1"; } catch { return false; }
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function ago(ts, now) {
  const t = Number(ts) || 0;
  if (!t) return "—";
  const s = Math.max(0, Math.round(((now || Date.now()) - t) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

/** Local input row model (pure; unit-tested). */
function localInputRow(id, settings, status, now) {
  const s = settings || {};
  const st = status || {};
  const inputs = st.inputs || {};
  const rec = inputs[id] || {};
  const valves = s.localSourceValves || {};
  const base = { id, kind: "local", color: COLORS[id] || COLORS.gamelog, last: rec.last || 0, today: rec.today || 0 };
  if (id === "gamelog") {
    const gl = st.gamelog || {};
    return { ...base, on: s.gameLogEnabled === true, state: gl.state || (s.gameLogEnabled ? "ok" : "off"), reason: gl.reason || "", fix: gl.fix || "", last: gl.lastLineAt || 0, today: gl.today || 0, path: gl.path || "" };
  }
  if (id === "reader") {
    const rd = st.reader || {};
    const g = inputs.global_chat || {};
    const h = inputs.hud || {};
    return { ...base, on: s.scannerEnabled === true, state: rd.state || (s.scannerEnabled ? "ok" : "off"), reason: rd.reason || "", fix: rd.fix || "",
      last: Math.max(g.last || 0, h.last || 0), today: (g.today || 0) + (h.today || 0) };
  }
  if (id === "hud") {
    const on = valves.hud !== false;
    const parentOn = s.scannerEnabled === true;
    return { ...base, on, locked: !parentOn, state: !parentOn ? "off" : on ? "ok" : "off", reason: !parentOn ? "Off: Name reader is off" : on ? "Feeding your lists" : "Off: not added to your lists", fix: "" };
  }
  if (id === "global_chat") {
    const on = s.includeGlobalChatContacts === true;
    if (s.scannerEnabled !== true) return { ...base, on, locked: true, state: "off", reason: on ? "Off: Name reader is off · lookups still run for names already read" : "Hidden from the list · lookups still run", fix: "" };
    return { ...base, on, state: on ? (s.scannerEnabled ? "ok" : "warn") : "off", reason: on ? (s.scannerEnabled ? "Shown in Players list · lookups always run" : "Needs the Name reader (chat region)") : "Hidden from the list · lookups still run", fix: on && !s.scannerEnabled ? "turn-on-reader" : "" };
  }
  if (id === "party") {
    const on = s.hidePartyContacts !== true;
    return { ...base, on, state: on ? (s.gameLogEnabled ? "ok" : "warn") : "off", reason: on ? (s.gameLogEnabled ? "Party members shown" : "Waiting on Game.log") : "Party members hidden", fix: on && !s.gameLogEnabled ? "go-gamelog" : "" };
  }
  // 0.1.138 (ticket 1170): the Kill feed valve is retired; a stale stored value must
  // never hide anything. localValveOn in main.js drops the key on load/save; this is
  // the renderer-side guard for the same key.
  if (id === "kill_feed") return { ...base, on: true, state: "ok", reason: "Feeding your lists", fix: "" };
  const on = valves[id] !== false;
  const needs = s.gameLogEnabled;
  return { ...base, on, state: on ? (needs ? "ok" : "warn") : "off", reason: on ? (needs ? "Feeding your lists" : "Waiting on Game.log") : "Off: not added to your lists", fix: on && !needs ? ("go-gamelog") : "" };
}

/** Inbound sharer row model (pure; unit-tested). */
function sharerRow(src, settings, status) {
  const handle = String(src.handle || "").toLowerCase();
  const stats = ((status && status.shared) || {})[handle] || {};
  const filter = CO.filterFor(handle, settings);
  const custom = Boolean(((settings || {}).sharerFilters || {})[handle]);
  const onCount = CO.FILTER_KEYS.filter((k) => filter[k]).length;
  let st = "ok";
  let reason = stats.last ? `last event ${ago(stats.last)}` : "no events yet";
  let fix = "";
  if (src.historyOnly) { st = "idle"; reason = `Shared with you before; not sharing right now${src.online ? " (Overlay online)" : ""}`; }
  else if (!src.you_subscribed) { st = "off"; reason = "Receive is off"; fix = "turn-on"; }
  else if (src.receive_locked) { st = "warn"; reason = `${src.handle} is on a different server; their intel is held`; fix = "force-receive"; }
  else if (!src.overlay_active) { st = "warn"; reason = `${src.handle}'s Overlay is offline`; }
  if (src.force_enable && !src.same_shard && src.you_subscribed) reason = "Force receive on (other server)";
  return {
    id: `sharer:${handle}`, kind: "sharer", handle, label: src.handle, on: Boolean(src.you_subscribed), state: st, reason, fix,
    valve: src.historyOnly ? false : undefined, online: Boolean(src.online || src.overlay_active),
    filter, custom, filtered: onCount < CO.FILTER_KEYS.length, filterText: `${onCount}/${CO.FILTER_KEYS.length}`,
    shown: stats.shown || 0, hidden: stats.filtered || 0, today: stats.today || 0, last: stats.last || 0, color: COLORS.shared, src,
  };
}

function debugGroupState(settings) {
  const on = DEBUG_ROWS.filter((r) => (settings || {})[r.key] === true).length;
  return { on, total: DEBUG_ROWS.length, state: on === 0 ? "off" : on === DEBUG_ROWS.length ? "on" : "mixed" };
}

/* ---------------- rendering ---------------- */

function valveHtml(on, attrs, opts) {
  const aria = on === "mixed" ? "mixed" : on ? "true" : "false";
  const dis = opts && opts.disabled ? " disabled" : "";
  return `<button type="button" class="df-valve" role="switch" aria-checked="${aria}" ${attrs}${dis} aria-label="${esc((opts && opts.label) || "valve")}"></button>`;
}

const FIX_LABEL = {
  "find-gamelog": "Find my Game.log", "fix-reading": "Fix reading", "show-how": "Show me how", "turn-on": "Turn on",
  "check-reader": "Check reader", "turn-on-reader": "Turn on Name reader", "go-gamelog": "Go to My Game.log",
  "sign-in": "Sign in", "retry-uploads": "Retry uploads", "show-sharing-switch": "Show sharing switch",
  "add-destination": "Add destination", "force-receive": "Force receive", "retry": "Retry now", "show-geid-switch": "Show geid switch",
  "how-to-get-shares": "How to get shares",
};

/** 0.1.121 (item 5): live ev/min per tile from real counter deltas (pure; unit-tested). */
function rateCounters(status, presence) {
  const st = status || {};
  const c = {};
  c.gamelog = (st.gamelog && st.gamelog.today) || 0;
  for (const [id, r] of Object.entries(st.inputs || {})) c[id] = (r && r.today) || 0;
  c.reader = (((st.inputs || {}).global_chat || {}).today || 0) + (((st.inputs || {}).hud || {}).today || 0);
  c.lookups = (st.lookups && st.lookups.total) || 0;
  for (const [h, r] of Object.entries(st.shared || {})) c[`sharer:${h}`] = ((r && r.shown) || 0) + ((r && r.filtered) || 0);
  const sent = (st.uploads && st.uploads.today) || 0;
  c.sharing = sent;
  for (const d of (presence && presence.destinations) || []) c[`dest:${d.entity_type || d.type || "citizen"}:${d.handle || d.id || ""}`] = sent;
  let dbg = 0;
  for (const [k, d] of Object.entries(st.debug || {})) { c[`debug:${k}`] = (d && d.sent) || 0; dbg += c[`debug:${k}`]; }
  c["debug:all"] = dbg;
  const gm = st.geidMap || {};
  c["geid:map"] = (gm.pushed || 0) + (gm.received || 0);
  c["gim:in"] = gm.received || 0;
  c["gim:out"] = gm.pushed || 0;
  return c;
}

function updateRates(win, counters, now) {
  const w = win || {};
  for (const [id, v] of Object.entries(counters)) {
    const e = w[id] || (w[id] = { prev: v, ev: [] });
    if (v > e.prev) e.ev.push([now, v - e.prev]);
    e.prev = v;
    e.ev = e.ev.filter(([t]) => now - t < 60000);
  }
  return w;
}

function rateOf(win, id) {
  const e = (win || {})[id];
  return e ? e.ev.reduce((a, [, n]) => a + n, 0) : 0;
}

/** Text of the ev/min chip on a row: "off" when its valve is off. */
function epmText(r, win) {
  if (!r || !r.id || r.id === "shared-default" || r.id === "shared-empty") return "";
  if (r.valve !== false && r.on === false) return r.meta === "off" ? "" : "off";
  // A destination nobody is online at receives nothing, whatever was sent.
  if (r.id.startsWith("dest:") && r.state !== "ok") return "0 ev/min";
  if (r.id === "out:players" || r.id === "out:ships") return "";
  if (r.id.startsWith("org:")) {
    let n = 0;
    for (const id of Object.keys(win || {})) if (id.startsWith("sharer:") && (r.members || []).includes(id.slice(7))) n += rateOf(win, id);
    return `${n} ev/min`;
  }
  return `${rateOf(win, r.id)} ev/min`;
}

function rowHtml(r, extra) {
  const cls = ["df-row", `df-${r.state}`];
  if (r.child) cls.push("df-child");
  if (r.collapse) cls.push("df-collapsible");
  if (r.collapse && isCollapsed(r.collapse)) cls.push("df-collapsed");
  const fixed = state.fixedUntil[r.id] && state.fixedUntil[r.id] > Date.now() ? ' <span class="df-chip" style="--c:#00e676">Fixed</span>' : "";
  const fixBtn = r.fix && FIX_LABEL[r.fix] ? `<button type="button" class="df-primary" data-fix="${esc(r.fix)}" data-row="${esc(r.id)}">${esc(FIX_LABEL[r.fix])}</button>` : "";
  const second = r.fix === "find-gamelog" ? '<button type="button" data-fix="browse" data-row="gamelog">Browse…</button>'
    : (r.state === "error" && (r.id === "gamelog" || r.id === "uploads" || r.id === "lookups")) ? `<button type="button" data-fix="copy-debug" data-row="${esc(r.id)}">Copy debug info</button>` : "";
  const panel = state.openPanel === r.id ? `<div class="df-panel">${guidedPanel(r)}</div>` : "";
  const caret = r.collapse ? `<span class="df-caret" aria-hidden="true">${isCollapsed(r.collapse) ? "▸" : "▾"}</span>` : "";
  const group = r.group ? ` data-group="${esc(r.group)}"` : "";
  const coll = r.collapse ? ` data-collapse="${esc(r.collapse)}" aria-expanded="${isCollapsed(r.collapse) ? "false" : "true"}"` : "";
  return `<div class="${cls.join(" ")}" data-row-id="${esc(r.id)}"${group}${coll} style="--c:${esc(r.color || "#8ab")}" data-tip="${esc(r.tip || "")}"${r.hiddenByGroup ? " hidden" : ""}>
    ${r.valve === false ? "" : valveHtml(r.on, `data-valve="${esc(r.id)}"`, { label: r.label, disabled: r.locked })}
    ${caret}<span class="df-glyph" aria-hidden="true">${GLYPH[r.state] || "○"}</span><span class="df-name">${extra && extra.avatar ? extra.avatar : ""}${esc(r.label)}</span>${r.chip ? `<span class="df-chip">${esc(r.chip)}</span>` : ""}${r.badge != null ? `<span class="df-badge" title="${esc(r.badgeTip || "")}">${esc(r.badge)}</span>` : ""}${r.filtered ? `<span class="df-filt" title="Some types hidden (on this PC only)">▽ ${esc(r.filterText)}</span>` : ""}${fixed}
    ${r.gear ? `<button type="button" class="df-gear" data-gear="${esc(r.id)}" title="Options for ${esc(r.label)}" aria-haspopup="dialog">⚙</button>` : ""}
    <div class="df-meta">${esc(r.meta || "")}${(() => { const e = epmText(r, state.rateWin); return e ? ` <span class="df-epm${e === "off" ? " df-epm-off" : ""}">${esc(e)}</span>` : ""; })()}</div>
    ${r.reason ? `<div class="df-reason">${esc(r.reason)}</div>` : ""}
    ${fixBtn || second ? `<div class="df-actions">${fixBtn}${second}</div>` : ""}
    ${panel}
  </div>`;
}

function guidedPanel(r) {
  if (r.id === "gamelog" && state.candidates) {
    if (!state.candidates.length) return 'No Game.log found in the usual folders. It\'s in your StarCitizen\\LIVE folder. <button type="button" data-fix="browse" data-row="gamelog">Browse…</button>';
    return state.candidates.map((c) => `Found: <code>${esc(c.path)}</code> <button type="button" data-use-path="${esc(c.path)}">Use this</button>`).join("<br>");
  }
  if (r.id === "gamelog" && r.fix === "show-how") return "<ol><li>Join or rejoin a server.</li><li>The server appears once Star Citizen writes it to Game.log. Nothing to do while you are in the menu.</li></ol>";
  if (r.id === "gamelog") return '<ol><li>Make sure you are in game, not the menu.</li><li>Check LIVE vs PTU: the path must match the game you run. <button type="button" data-fix="find-gamelog" data-row="gamelog">Find my Game.log</button></li><li>Restart the Overlay.</li></ol>';
  if (r.id === "reader") return '<ol><li>Pick the Star Citizen window as capture source. <button type="button" data-open-options="inputs">Capture source…</button></li><li>Keep the game window visible (borderless windowed).</li></ol>';
  if (r.id === "shared-empty") return 'Ask a squadmate to add you as a destination. <button type="button" data-copy-handle="1">Copy my handle</button>';
  return "";
}

function localRows() {
  const now = Date.now();
  return LOCAL_INPUTS.map((def) => {
    const r = localInputRow(def.id, state.settings, state.status, now);
    const meta = r.id === "gamelog"
      ? (r.on ? `${ago(r.last, now)} · ${r.today} today` : "off")
      : (r.on ? `${ago(r.last, now)} · ${r.today} today` : "off");
    return { ...r, child: Boolean(def.parent), label: def.label, tip: `${def.tip}\nLast: ${ago(r.last, now)} · ${r.today} today`, meta, gear: hasOptions(def.id), chip: r.id === "global_chat" ? "lookups always run" : "" };
  });
}

/** Whether this PC knows which server you are on (needed to compare senders against it). */
function myShardKnown() {
  const me = state.presence.me || {};
  return Boolean((state.status && state.status.me && state.status.me.shard) || me.shard_id);
}

/** Sharer rows for Inputs: Online only first, then the same-server filter. `hidden` counts rows the
 * server filter left out (so the empty state and the checkbox can say so). */
function presenceView() {
  const merged = mergeSharers(state.presence.sources, state.history.shared_from);
  const list = state.settings.sharersOnlineOnly === true ? merged.filter((s) => s.online) : merged;
  const f = filterSharersByShard(list, { showAll: state.settings.showAllShardInputs === true, shardKnown: myShardKnown() });
  return { rows: f.rows, hidden: f.hidden, total: merged.length };
}

function presenceSources() {
  return presenceView().rows;
}

function sharerTip(r) {
  const f = r.filter;
  const types = CO.FILTER_KEYS.filter((k) => f[k]).map((k) => (k === "unknown" ? "Unknown source" : CO.TAGS[k]));
  if (r.src.historyOnly) return `${r.label}\nShared with you before (first ${String((r.src.history || {}).first_at || "").slice(0, 10) || "?"}, last ${String((r.src.history || {}).last_at || "").slice(0, 10) || "?"}).\nNot sharing with you right now. Overlay: ${r.online ? "online" : "offline"}.`;
  return `${r.label} (${r.src.via || "citizen"} share)\nOverlay: ${r.src.overlay_active ? "online" : "offline"} · same server: ${r.src.same_shard ? "yes" : "no"}\nLast event: ${ago(r.last)} · ${r.today} today · ${r.shown} shown · ${r.hidden} filtered\nShown from ${r.label}: ${types.join(", ") || "nothing"}${r.custom ? " (custom)" : " (default)"}\nValve = Receive. ${r.label} isn't told. Filters are on this PC only; ${r.label} still sends everything.`;
}

function orgAvatar(sid) {
  const info = state.orgInfo[sid];
  return avatarImg(info && (info.avatar || info.avatar_url));
}

function sharedHtml() {
  if (!state.settings.signedIn) return `<div class="df-empty">Sign in to receive shared intel. <button type="button" data-fix="sign-in">Sign in</button></div>`;
  const sources = presenceSources();
  const rows = sources.map((s) => sharerRow(s, state.settings, state.status));
  const def = CO.defaultSharedFilter(state.settings);
  const defOn = CO.FILTER_KEYS.filter((k) => def[k]).length;
  const defaultRow = rowHtml({ id: "shared-default", label: "Shared (all sharers)", valve: false, state: "ok", color: COLORS.shared, gear: true,
    filtered: defOn < CO.FILTER_KEYS.length, filterText: `${defOn}/${CO.FILTER_KEYS.length}`,
    meta: "default filter for every sharer without a custom one",
    tip: "The default filter for shared intel. Each sharer uses it until you change theirs (shows custom).\nReplaces the old \"Add shared intel seen in …\", \"Add global chat\" and \"Accept unknown source\" switches." });
  if (!rows.length) {
    const view = presenceView();
    if (view.hidden > 0) {
      return defaultRow + rowHtml({ id: "shared-empty", label: "No one on your server shares with you right now.", valve: false, state: "idle", color: COLORS.shared,
        reason: `${view.hidden} on other servers (or not sharing now) hidden. Tick "Show inputs from all shards" to list them.` });
    }
    const none = state.settings.sharersOnlineOnly === true && view.total ? "No one who shares with you is online right now." : "No one shares with you yet.";
    return defaultRow + rowHtml({ id: "shared-empty", label: none, valve: false, state: "warn", color: COLORS.shared, reason: "Ask a squadmate to add you as a destination.", fix: "how-to-get-shares" });
  }
  const one = (r, child, group) => rowHtml({ ...r, child, group, hiddenByGroup: Boolean(group && isCollapsed(group)), gear: !r.src.historyOnly, tip: sharerTip(r),
    meta: `${r.online ? "online" : "offline"}${r.src.historyOnly ? "" : ` · ${ago(r.last)} · ${r.today} today · ${r.shown} shown · ${r.hidden} filtered`}` });
  if (!state.settings.groupSharersByOrg) return defaultRow + rows.map((r) => one(r, false)).join("");
  const grouped = SR.groupByOrg(rows.map((r) => r.src), state.settings);
  const byHandle = new Map(rows.map((r) => [r.handle, r]));
  let html = defaultRow;
  for (const g of grouped.orgs) {
    const members = sortSharers(g.members.map((m) => byHandle.get(String(m.handle).toLowerCase())).filter(Boolean));
    const gid = `org:${g.sid}`;
    const vs = SR.orgValveState(members.map((m) => m.src));
    const custom = SR.orgFilterCustom(g.sid, members.map((m) => m.src), state.settings);
    const info = state.orgInfo[g.sid] || {};
    const onlineN = members.filter((m) => m.online).length;
    html += rowHtml({ id: gid, collapse: gid, label: info.name || g.sid, on: vs.state === "mixed" ? "mixed" : vs.state === "on", state: vs.state === "off" ? "off" : "ok",
      color: COLORS.shared, gear: true, members: members.map((m) => String(m.handle).toLowerCase()), chip: custom ? "▽ custom" : "", meta: `${vs.on.length} of ${members.length} on · ${onlineN} online`,
      tip: `${info.name || g.sid} (org)\nMembers here: ${members.map((m) => m.label).join(", ")}\n${vs.state === "mixed" ? `Off: ${vs.off.join(", ")}\n` : ""}Org valve and filter set every current member once. A later change on one member wins. Only on this PC.\nClick the empty part of this card to collapse or expand.` }, { avatar: orgAvatar(g.sid) });
    html += members.map((m) => one(m, true, gid)).join("");
  }
  if (grouped.none.length) {
    html += `<div class="df-group-head"><span>No org / direct shares</span></div>`;
    html += sortSharers(grouped.none.map((m) => byHandle.get(String(m.handle).toLowerCase())).filter(Boolean)).map((r) => one(r, true)).join("");
  }
  return html;
}

function lookupsHtml() {
  const st = state.status || {};
  const busy = st.sentry && st.sentry.busyMs > 0;
  const lk = st.lookups || {};
  return rowHtml({ id: "lookups", label: "SENTRY lookups", valve: false, color: COLORS.lookups, state: busy ? "warn" : "ok",
    meta: `${lk.total || 0} this session · last ${ago(lk.last)}`,
    reason: busy ? `SENTRY is busy. Retrying in ${Math.ceil(st.sentry.busyMs / 1000)} s. Lookups are paused, nothing is lost.` : "Profiles, orgs, notes and tags",
    fix: busy ? "retry" : "", tip: "Profile and org lookups, search, notes and tags from SENTRY.\nAlways on. Global chat players are always looked up, whatever the valves say." });
}

const SOURCE_LABEL = { gamelog: "Game.log", global_chat: "global chat", party: "party", hud: "name reader",
  nearby_ships: "nearby", kill_feed: "kill feed", shared: "shared", association: "your links", geidmap: "identity map" };

/** 0.1.121 Identity tracker model (pure; unit-tested): parent totals + nested
 * Players / Ships tiles, each with its own ev/min and per-source breakdown. */
function trackerModel(settings, status, counts) {
  const hub = (status && status.hub) || {};
  const ident = (status && status.identity) || {};
  const lv = (settings || {}).listValves || {};
  const c = counts || {};
  const tile = (key, label) => {
    const h = hub[key] || {};
    const per = h.perMinBySource || {};
    const by = h.bySource || {};
    const sources = Object.keys(by).sort((a, b) => (by[b] || 0) - (by[a] || 0))
      .map((k) => ({ id: k, label: SOURCE_LABEL[k] || k, perMin: per[k] || 0, total: by[k] || 0 }));
    return { key, label, on: lv[key] !== false, perMin: Number(h.perMin) || 0, shown: Number(c[key]) || 0, sources };
  };
  const players = tile("players", "Players");
  const ships = tile("ships", "Ships");
  const noHandle = Number(ident.noHandle) || 0;
  return { perMin: players.perMin + ships.perMin, entities: players.shown + ships.shown + noHandle, noHandle, players, ships };
}

function trackerHtml() {
  const m = trackerModel(state.settings, state.status, state.counts);
  const tile = (t, color, tip) => {
    const st = !t.on ? "off" : t.perMin ? "ok" : t.shown ? "idle" : "idle";
    const src = t.sources.length
      ? t.sources.map((x) => `<span class="df-src" title="${esc(`${x.total} this session`)}">${esc(x.label)} <b>${x.perMin}</b>/min</span>`).join("")
      : '<span class="df-src df-src-none">no events yet</span>';
    return rowHtml({ id: `out:${t.key}`, label: t.label, on: t.on, state: st, color, gear: true,
      meta: t.on ? `${t.shown} tracked · ${t.perMin} ev/min` : "off (list hidden, still tracked)", tip }).replace(/<\/div>\s*$/, `<div class="df-srcs">${src}</div></div>`);
  };
  return {
    rate: `${m.perMin} ev/min`,
    tiles: tile(m.players, COLORS.out, "Players known on this PC: from your Game.log, the name reader, party and intel shared with you.\nPer-source counts are events in the last minute (hover for this session).\nValve off = your Players list is hidden; nothing is deleted or sent.")
      + tile(m.ships, COLORS.nearby_ships, "Ships known on this PC: from your Game.log, nearby ships and intel shared with you.\nValve off = your Ships list is hidden; nothing is deleted or sent.")
      + gimCenterHtml(m),
  };
}

/** 0.1.121 uploads status per destination (pure; unit-tested). The roll-up
 * tile is gone; queued items and upload errors show on each live destination. */
function uploadStatus(settings, status) {
  const up = (status && status.uploads) || {};
  const on = (settings || {}).intelStreamEnabled === true;
  return { on, error: on && up.state === "error" ? (up.reason || "Uploads are failing") : "", queued: on ? Number(up.queued) || 0 : 0,
    fix: on && up.state === "error" && up.fix !== "show-sharing-switch" ? (up.fix || "retry-uploads") : "", last: up.last || 0 };
}

/** 0.1.126: Intel sharing is a collapsible parent of its destinations (pure; unit-tested). */
function sharingModel(settings, presence) {
  const s = settings || {};
  const on = s.intelStreamEnabled === true;
  const dests = Array.isArray(presence && presence.destinations) ? presence.destinations : [];
  const collapsed = isCollapsedIn(s.dataCollapsed, "sharing");
  return {
    id: "sharing", collapse: "sharing", label: "Intel sharing", on, state: on ? "ok" : "off", color: COLORS.gamelog,
    meta: on && s.intelAccountCheckPaused
      ? "Intel sharing is paused while the account check retries"
      : (on ? "on: your own first-hand intel goes to the destinations below" : "off by default"),
    badge: collapsed ? String(dests.length) : null,
    badgeTip: collapsed ? `${dests.length} destination${dests.length === 1 ? "" : "s"} hidden. Click the card to expand.` : "",
    collapsed, count: dests.length,
    tip: "Master switch for sending. Sends only what YOUR Overlay saw (Game.log, name reader, your own ship/player links) to the destinations below.\nIntel others shared with you is never passed on. While on, people you share with also see your own name instead of a game ID.\nOff by default. Only you can turn it on.\nClick the empty part of this card to collapse or expand the destinations.",
  };
}

function sharingSwitchHtml() {
  return rowHtml(sharingModel(state.settings, state.presence));
}

function destHtml() {
  if (isCollapsed("sharing")) return ""; // 0.1.126: collapsed under Intel sharing
  const dests = Array.isArray(state.presence.destinations) ? state.presence.destinations : [];
  if (!dests.length) {
    return `<div class="df-empty">You aren't sending to anyone.${state.settings.intelStreamEnabled ? "" : " Intel sharing is off, so nothing is sent."}</div>`;
  }
  return dests.map((d) => {
    const type = d.entity_type || d.type || "citizen";
    const id = d.handle || d.id || "";
    const kind = type === "organization" ? "org" : type === "group" ? "Share Group" : "citizen";
    const onlineN = type === "citizen" ? (d.overlay_active ? 1 : 0) : Number(d.overlay_active_count || 0);
    const active = type === "citizen" ? (d.overlay_active ? "online" : "offline") : `${onlineN} online`;
    const same = type === "citizen" ? (d.same_shard ? "same server" : "other server") : `${Number(d.same_shard_count || 0)} on your server`;
    const allowed = d.allowed !== false;
    const live = state.settings.intelStreamEnabled && allowed;
    const up = uploadStatus(state.settings, state.status);
    const st = !live ? "off" : up.error ? "error" : onlineN ? "ok" : "idle";
    const reason = !state.settings.intelStreamEnabled ? "Intel sharing is off, so nothing is sent"
      : !allowed ? "Paused" : up.error ? up.error : !onlineN ? (type === "citizen" ? "Offline: nothing is delivered right now" : "Nobody online (not counting you): nothing is delivered right now") : "";
    return rowHtml({ id: `dest:${type}:${id}`, label: `${d.label || id} (${kind})`, on: allowed, state: st, color: COLORS.shared, gear: true,
      meta: `${active} · ${same}${live && up.queued ? ` · ${up.queued} queued` : ""}`, reason, fix: live ? up.fix : "",
      tip: `${d.label || id} (${kind})\n${active} · ${same}${type === "citizen" ? "" : " (you are not counted)"}\nGets your own first-hand intel while Intel sharing is on. ⚙ to pause or remove.` },
    { avatar: `${kindMark(type)}${avatarImg(d.avatar_url)}` });
  }).join("");
}

// 0.1.121: your own game ID is always shared with the people you share with
// while Intel sharing is on (no separate switch). Global Identity Mapping
// (geidMapEnabled, geid-map.js) is the shard-wide geid<->handle map: two-way, off by default.
const GEID_TEXT = {
  map: {
    label: "Global Identity Mapping",
    tip: "SENTRY's map of game IDs to RSI handles for your current server.\nYour Game.log sometimes shows a player's game ID next to their handle. With this on, your Overlay pushes those pairs to SENTRY, and when your log shows a game ID with no handle, it asks SENTRY who that is. Only your current server, a few at a time.\nThis is how party members get their names. Pairs are forgotten after 1 hour. Off by default; only you can turn it on.",
  },
};

/** 0.1.122 Global Identity Mapping: three tiles (input, center, output), one switch
 * (geidMapEnabled). Pure; unit-tested. Counts are this session's real ones. */
function gimModel(settings, status, tracker, now) {
  const on = (settings || {}).geidMapEnabled === true;
  const g = (status && status.geidMap) || {};
  const t = tracker || {};
  const pushed = Number(g.pushed) || 0;
  const received = Number(g.received) || 0;
  const offMeta = "off by default";
  return {
    on,
    input: { id: "gim:in", on, state: !on ? "off" : received ? "ok" : "idle", received,
      meta: on ? `${received} names received · last ${ago(g.receivedAt, now)}` : offMeta,
      reason: on && !received ? "On: no names received yet this session" : "" },
    center: { id: "geid:map", on, state: !on ? "off" : "ok", entities: Number(t.entities) || 0, noHandle: Number(t.noHandle) || 0,
      meta: `${Number(t.entities) || 0} entities tracked${t.noHandle ? ` · ${t.noHandle} no handle yet` : ""}`,
      reason: on ? "" : "Off: game IDs with no handle stay unnamed until your own Game.log names them" },
    output: { id: "gim:out", on, state: !on ? "off" : pushed ? "ok" : "idle", pushed,
      meta: on ? `${pushed} pairs pushed · last ${ago(g.pushedAt, now)}` : offMeta,
      reason: on && !pushed ? "On: no pairs pushed yet this session" : "" },
  };
}

const GIM_TIPS = {
  input: "Global Identity Mapping database (names received).\nWhen your Game.log shows a game ID with no handle, your Overlay asks SENTRY who it is (your current server only, a few at a time). Names SENTRY sends back land here.\nShows names received this session, events per minute and the last time.\nSame switch as the Global Identity Mapping tiles in the middle and in Outputs: off here = off everywhere.",
  output: "Global Identity Mapping database (pairs pushed).\nGame ID ↔ RSI handle pairs your own Game.log showed, pushed to SENTRY for your current server. Pairs are forgotten 1 hour after their last update.\nShows pairs pushed this session, events per minute and the last time.\nSame switch as the other Global Identity Mapping tiles: off here = off everywhere.",
};

function gimCenterHtml(tracker) {
  const m = gimModel(state.settings, state.status, tracker);
  return rowHtml({ ...m.center, label: GEID_TEXT.map.label, color: COLORS.party,
    tip: `${GEID_TEXT.map.tip}\nEntities tracked = players and ships known on this PC, plus players known only by a game ID with no handle yet.\nOne switch for all three Global Identity Mapping tiles (input, here, output).` });
}

function gimSideHtml(side) {
  const m = gimModel(state.settings, state.status, {});
  return rowHtml({ ...m[side], label: "Global Identity Mapping database", color: COLORS.party, tip: GIM_TIPS[side] });
}

function debugMeta(key, settings, status) {
  const on = (settings || {})[key] === true;
  const d = (((status || {}).debug) || {})[key];
  if (!on) return { state: "off", meta: "off", reason: "" };
  if (!d || d.on === false) return { state: "idle", meta: "on · waiting (sign in to send)", reason: "" };
  const meta = `${d.sent || 0} sent this session · last ${ago(d.last)} · ${d.queued || 0} queued · ${d.errors || 0} error${d.errors === 1 ? "" : "s"}`;
  const reason = d.state === "warn" && d.lastError ? `Last attempt failed: ${d.lastError}` : (d.sharedQueue ? "Health reports and extra telemetry share one queue" : "");
  return { state: d.state === "warn" ? "warn" : (d.sent || d.queued ? "ok" : "idle"), meta, reason };
}

// 0.1.124: Game.log history is read in the background for local context only.
// 0.1.125: plus opt-in archive progress and lookup-cache hit rate.
function archiveLine(status) {
  const a = status && status.gamelog && status.gamelog.archive;
  if (!a || !a.state || a.state === "off") return "";
  if (a.state === "waiting") return "Archive: waiting";
  if (a.state === "running" || a.state === "paused") {
    const i = Math.min(Number(a.files) || 0, (Number(a.filesDone) || 0) + 1);
    return `Archive: file ${i}/${Number(a.files) || 0} ${Math.max(0, Math.min(100, Number(a.pct) || 0))}%${a.state === "paused" ? ", paused" : ""}`;
  }
  if (a.state === "done") return `Archive: ${Number(a.files) || 0} file${a.files === 1 ? "" : "s"} read (${a.weeks || 3} wk)`;
  if (a.state === "error") return "Archive: stopped";
  return "";
}

function cacheLine(status) {
  const c = status && status.cache;
  if (!c || !c.lookups) return "";
  return `Cache: ${Math.round((Number(c.hitRate) || 0) * 100)}% hits (${c.hits}/${c.lookups})`;
}

function historyLine(status) {
  const parts = [historyLineCore(status), archiveLine(status), cacheLine(status)].filter(Boolean);
  return parts.join(" · ");
}

function historyLineCore(status) {
  const h = status && status.gamelog && status.gamelog.history;
  if (!h || !h.state || h.state === "idle") return "";
  const mb = (n) => (Number(n || 0) / (1024 * 1024)).toFixed(1);
  if (h.state === "running" || h.state === "paused") {
    return `Game.log: reading history ${Math.max(0, Math.min(100, Number(h.pct) || 0))}% (${mb(h.bytesDone)} / ${mb(h.bytesTotal)} MB${h.state === "paused" ? ", paused for live lines" : ""})`;
  }
  if (h.state === "done") return `Game.log: history read (100%${h.bytesTotal ? `, ${mb(h.bytesTotal)} MB` : ""}${h.resumed ? ", resumed" : ""})`;
  if (h.state === "error") return `Game.log: history read stopped (${h.error || "error"})`;
  return "";
}

function debugHtml() {
  const g = debugGroupState(state.settings);
  const collapsed = isCollapsed("debug");
  let html = rowHtml({ id: "debug:all", collapse: "debug", label: "Debug", on: g.state === "mixed" ? "mixed" : g.state === "on", state: g.on ? "ok" : "off", color: COLORS.debug, gear: true,
    meta: `${g.total} types, ${g.on ? `${g.on} on` : "all off"}`, tip: "Voluntary debug uploads, one valve per type, all off by default.\nSame settings as Options > Data & Privacy > Debug data.\nTurning one off also clears what is still waiting on this PC.\nClick the empty part of this card to collapse or expand." });
  html += DEBUG_ROWS.map((r) => {
    const m = debugMeta(r.key, state.settings, state.status);
    return rowHtml({ id: `debug:${r.key}`, label: r.label, child: true, group: "debug", hiddenByGroup: collapsed, on: state.settings[r.key] === true, state: m.state, color: COLORS.debug,
      meta: m.meta, reason: m.reason, tip: `${r.label}\nSends: ${r.what}\nCounted in Data & Privacy as ${r.where}. Off by default.` });
  }).join("");
  const hl = historyLine(state.status);
  if (hl) {
    html += rowHtml({ id: "debug:history", label: hl, child: true, group: "debug", hiddenByGroup: collapsed, valve: false, state: /reading/.test(hl) ? "ok" : "idle", color: COLORS.debug,
      meta: "Local context only: entries older than 20 minutes are never shared.", tip: "Game.log lines written before the Overlay started are read slowly in the background.\nThey only fill your local contacts. Nothing older than 20 minutes is shared." });
  }
  return html;
}

function render() {
  $("df-local").innerHTML = localRows().map((r) => rowHtml(r)).join("");
  $("df-shared").innerHTML = sharedHtml();
  $("df-lookups").innerHTML = lookupsHtml();
  const tr = trackerHtml();
  $("df-hub").innerHTML = tr.tiles;
  $("df-core-rate").textContent = tr.rate;
  $("df-sharing").innerHTML = sharingSwitchHtml();
  $("df-dest").innerHTML = destHtml();
  $("df-gim-in").innerHTML = gimSideHtml("input");
  $("df-gim-out").innerHTML = gimSideHtml("output");
  $("df-debug").innerHTML = debugHtml();
  const me = state.presence.me || {};
  const shard = (state.status && state.status.me && state.status.me.shard) || me.shard_id || "";
  $("df-core-h").textContent = shard ? `${me.handle || ""}${me.handle ? " · " : ""}${shard}` : "shard unknown: Game.log not read yet";
  if ($("df-group-org")) $("df-group-org").checked = state.settings.groupSharersByOrg === true;
  if ($("stream-only-active")) $("stream-only-active").checked = state.settings.sharersOnlineOnly === true;
  if ($("df-all-shards")) $("df-all-shards").checked = state.settings.showAllShardInputs === true;
  if ($("df-shard-hidden")) {
    const n = state.settings.showAllShardInputs === true ? 0 : presenceView().hidden;
    $("df-shard-hidden").textContent = n ? `${n} hidden` : "";
  }
  const msg = $("allow-status");
  if (msg) {
    const m = state.allowMsg && state.allowMsg.until > Date.now() ? state.allowMsg : null;
    msg.hidden = !m;
    msg.textContent = m ? m.text : "";
    msg.dataset.kind = m ? m.kind : "";
  }
  document.body.classList.toggle("df-reduced", state.settings.reduceAnimation === true);
  // 0.1.126: destinations (and the add box) hide while Intel sharing is collapsed.
  const sharingCollapsed = isCollapsed("sharing");
  if ($("df-dest")) $("df-dest").hidden = sharingCollapsed;
  if ($("allow-form")) $("allow-form").hidden = sharingCollapsed;
  applyDataView();
  applyLayoutMode();
  if (state.paneBar) state.paneBar.render();
  wireFlow();
  const sig = `${JSON.stringify(state.settings.dataCollapsed || {})}|${state.settings.dataViewMode || "all"}`;
  if (state.layoutSig !== sig) {
    state.layoutSig = sig;
    refit();
  }
}

/** v3: the Data pane's own quick bar (outside #df-grid, so it never scales). */
function mountPaneBar() {
  const QB = typeof window !== "undefined" ? window.SentryQuickBar : null;
  if (!QB || !QB.mountPane || !$("pane-qb")) return;
  state.paneBar = QB.mountPane({
    bar: $("pane-qb"), menu: $("pane-qb-menu"), view: "streams", doc: document,
    getSettings: () => state.settings,
    session: () => ({ readerAllowed: state.status ? state.status.readerAllowed !== false : true }),
    setSettings: async (patch) => {
      if (!native || !native.setSettings) { Object.assign(state.settings, patch); render(); return; }
      const next = await native.setSettings(patch);
      if (next && typeof next === "object") state.settings = next;
      render();
    },
    onAction: (name) => { if (name === "refit" || name === "status") { render(); refit(); } },
  });
}

/* ---------- Tabbed fallback ---------- */
const DF_TABS = ["inputs", "tracker", "outputs"];
const DF_TAB_KEY = "sentry.dataFlowTab";

function loadDfTab() {
  try { const v = window.localStorage.getItem(DF_TAB_KEY); return DF_TABS.includes(v) ? v : "inputs"; } catch { return "inputs"; }
}
function saveDfTab(v) { try { window.localStorage.setItem(DF_TAB_KEY, v); } catch { /* ignore */ } }

/** Which tab to show: the remembered one unless the Data view hides that column. */
function dfTabFor(remembered, parts) {
  const p = parts || {};
  const avail = { inputs: Boolean(p.local || p.shared || p.lookups), tracker: Boolean(p.flow), outputs: Boolean(p.out) };
  if (!Object.values(avail).some(Boolean)) avail.inputs = true;
  const t = DF_TABS.includes(remembered) ? remembered : "inputs";
  return { tab: avail[t] ? t : DF_TABS.find((x) => avail[x]), avail };
}

function onFitScale(r) {
  const D = window.SentryDfFit;
  if (!D || !D.nextLayout || !r) return;
  const prev = state.layout || "full";
  const next = D.nextLayout(prev, r);
  if (next === prev) return;
  state.layout = next;
  applyLayoutMode();
  // Re-run fit for the new layout (next frame, after the DOM switched).
  window.requestAnimationFrame(() => refit());
}

function applyLayoutMode() {
  if (typeof document === "undefined" || !document.body) return;
  const tabs = state.layout === "tabs";
  document.body.classList.toggle("df-tabbed", tabs);
  const bar = $("df-tabs");
  if (bar) bar.hidden = !tabs;
  if (!tabs) return;
  const pick = dfTabFor(state.dfTab || loadDfTab(), dataViewParts(state.settings.dataViewMode || "all"));
  state.dfTab = state.dfTab || loadDfTab();
  document.body.dataset.dfTab = pick.tab;
  if (bar) for (const b of bar.querySelectorAll("[data-df-tab]")) {
    const id = b.getAttribute("data-df-tab");
    b.setAttribute("aria-selected", id === pick.tab ? "true" : "false");
    b.disabled = !pick.avail[id];
  }
}

function bindDfTabs() {
  const bar = $("df-tabs");
  if (!bar) return;
  bar.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-df-tab]");
    if (!b || b.disabled) return;
    state.dfTab = b.getAttribute("data-df-tab");
    saveDfTab(state.dfTab);
    applyLayoutMode();
    const g = $("df-grid"); if (g) g.scrollTop = 0;
  });
}

/** Refit the df-fit scale after the diagram changed shape (collapse, view). */
function refit() {
  if (state.fit && state.fit.refresh) state.fit.refresh();
  if (state.flow && state.flow.resize) state.flow.resize();
}

function applyDataView() {
  if (typeof document === "undefined" || !document.body) return;
  const mode = state.settings.dataViewMode || "all";
  const parts = dataViewParts(mode);
  document.body.dataset.dfView = mode;
  const show = (sel, on) => { const el = document.querySelector(sel); if (el) el.hidden = !on; };
  show(".df-in", parts.local || parts.shared || parts.lookups);
  show(".df-flow", parts.flow);
  show(".df-out", parts.out);
  show("#df-local", parts.local);
  show("#df-lookups", parts.lookups);
  show("#df-gim-in", parts.lookups);
}

function wireFlow() {
  if (!state.flow) return;
  const links = [];
  document.querySelectorAll(".df-in .df-row[data-row-id]").forEach((el) => {
    const id = el.getAttribute("data-row-id");
    if (id === "shared-default" || id === "shared-empty" || el.hidden) return;
    // 0.1.122: GIM input links straight to the center GIM tile.
    const target = id === "gim:in" ? document.querySelector('#df-hub [data-row-id="geid:map"]') : null;
    links.push({ id, el, kind: "in", target, color: el.style.getPropertyValue("--c") || "#8ab", state: el.classList.contains("df-off") ? "off" : el.classList.contains("df-error") ? "error" : "ok", filtered: Boolean(el.querySelector(".df-filt")) });
  });
  document.querySelectorAll(".df-out .df-row[data-row-id]").forEach((el) => {
    const id = el.getAttribute("data-row-id");
    if (!/^(dest:|debug:)/.test(id) || id === "debug:all" || el.hidden) return;
    // Idle (no recipients / empty) and off outputs get no particles.
    links.push({ id, el, kind: "out", color: el.style.getPropertyValue("--c") || "#8ab", state: el.classList.contains("df-off") || el.classList.contains("df-idle") || el.classList.contains("df-error") ? "off" : "ok" });
  });
  // 0.1.122: center GIM tile links straight to the GIM output tile.
  const gimOut = document.querySelector('#df-gim-out .df-row[data-row-id="gim:out"]');
  const gimC = document.querySelector('#df-hub [data-row-id="geid:map"]');
  if (gimOut && gimC) links.push({ id: "gim:out", el: gimOut, kind: "out", target: gimC, color: gimOut.style.getPropertyValue("--c") || "#8ab", state: gimOut.classList.contains("df-off") ? "off" : "ok" });
  state.flow.setLinks(links, $("df-core"), state.settings);
}

/** Turn counter deltas into pulses (real events only). */
function animateDeltas() {
  if (!state.flow || !state.status) return;
  const st = state.status;
  const now = Date.now();
  let total = 0;
  const bump = (id, value, toLists, opts) => {
    const prev = state.prev[id];
    state.prev[id] = value;
    if (prev === undefined || value <= prev) return;
    const d = value - prev;
    total += opts && opts.ghost ? 0 : d;
    state.flow.pulse(id, d, opts);
    if (toLists && !(opts && opts.ghost)) state.flow.pulse(toLists, d);
  };
  bump("gamelog", (st.gamelog && st.gamelog.today) || 0, null);
  for (const id of ["global_chat", "party", "hud", "nearby_ships"]) bump(id, ((st.inputs || {})[id] || {}).today || 0, null);
  bump("reader", (((st.inputs || {}).global_chat || {}).today || 0) + (((st.inputs || {}).hud || {}).today || 0), null);
  for (const [h, r] of Object.entries(st.shared || {})) {
    bump(`sharer:${h}`, r.shown || 0, null);
    bump(`sharer:${h}:ghost`, r.filtered || 0, null, { ghost: true });
    if (state.prev[`sharer:${h}:ghost`] !== undefined) state.flow.pulse(`sharer:${h}`, 0);
  }
  // Nested tiles flash only when their own counters really moved.
  for (const k of ["players", "ships"]) {
    const v = (((st.hub || {})[k]) || {}).total || 0;
    const prev = state.prev[`hub:${k}`];
    state.prev[`hub:${k}`] = v;
    const el = document.querySelector(`#df-hub [data-row-id="out:${k}"]`);
    if (el && prev !== undefined && v > prev) { el.classList.remove("df-flash"); void el.offsetWidth; el.classList.add("df-flash"); }
  }
  // Destinations pulse only when uploads were really sent.
  const sent = (st.uploads && st.uploads.today) || 0;
  const sp = state.prev.uploads;
  state.prev.uploads = sent;
  if (sp !== undefined && sent > sp) document.querySelectorAll('#df-dest .df-row.df-ok[data-row-id^="dest:"]').forEach((el) => state.flow.pulse(el.getAttribute("data-row-id"), sent - sp));
  const gm = st.geidMap || {};
  bump("gim:in", gm.received || 0, null);
  bump("gim:out", gm.pushed || 0, null);
  {
    const v = (gm.pushed || 0) + (gm.received || 0);
    const prev = state.prev["hub:gim"];
    state.prev["hub:gim"] = v;
    const el = document.querySelector('#df-hub [data-row-id="geid:map"]');
    if (el && prev !== undefined && v > prev) { el.classList.remove("df-flash"); void el.offsetWidth; el.classList.add("df-flash"); }
  }
  // 0.1.120: debug outputs pulse only when items were really sent.
  for (const [key, d] of Object.entries(st.debug || {})) if (d && d.on) bump(`debug:${key}`, d.sent || 0, null);
  void total; void now;
}

/* ---------------- actions ---------------- */

async function persist(patch) {
  if (native && native.setSettings) state.settings = await native.setSettings(patch);
  else Object.assign(state.settings, patch);
  return state.settings;
}

function confirmOnce(text) {
  return typeof window === "undefined" || typeof window.confirm !== "function" ? true : window.confirm(text);
}

function markKnown(handle) {
  const k = String(handle || "").toLowerCase();
  if (!k) return {};
  return { knownSharers: { ...(state.settings.knownSharers || {}), [k]: Date.now() } };
}

async function onValve(id, el) {
  const cur = el.getAttribute("aria-checked");
  const next = cur !== "true";
  const s = state.settings;
  if (id === "gamelog") return persist({ gameLogEnabled: next });
  if (id === "reader") return persist({ scannerEnabled: next });
  if (id === "hud") return persist({ localSourceValves: { ...(s.localSourceValves || {}), hud: next } });
  if (id === "global_chat") return persist({ includeGlobalChatContacts: next });
  if (id === "party") return persist({ hidePartyContacts: !next });
  if (["nearby_ships"].includes(id)) return persist({ localSourceValves: { ...(s.localSourceValves || {}), [id]: next } });
  if (id === "out:players" || id === "out:ships") return persist({ listValves: { ...(s.listValves || {}), [id.slice(4)]: next } });
  if (id === "sharing") {
    if (next && !confirmOnce("Turn on intel sharing?\n\nThis sends what your Overlay sees (your Game.log, your name reader and your own ship/player links) to SENTRY and the destinations you choose. Intel others share with you is never passed on.")) return null;
    return persist({ intelStreamEnabled: next });
  }
  if (id === "geid:map" || id === "gim:in" || id === "gim:out") {
    if (next && !confirmOnce("Turn on Global Identity Mapping?\n\nTwo-way: your Overlay pushes game ID ↔ handle pairs from your Game.log to SENTRY and asks SENTRY for names on your server. This turns on all three Global Identity Mapping tiles.")) return null;
    return persist({ geidMapEnabled: next });
  }
  if (id === "debug:all") {
    const g = debugGroupState(s);
    const on = g.state !== "on";
    if (on && !confirmOnce(`Turn on all debug uploads?\n\n${DEBUG_ROWS.map((r) => `• ${r.label}: ${r.what}`).join("\n")}`)) return null;
    const patch = {};
    for (const r of DEBUG_ROWS) patch[r.key] = on;
    if (Object.prototype.hasOwnProperty.call(patch, "healthTelemetry")) patch.healthTelemetry = on;
    return persist(patch);
  }
  if (id.startsWith("debug:")) {
    const key = id.slice(6);
    const row = DEBUG_ROWS.find((r) => r.key === key);
    if (next && row && !confirmOnce(`Turn on "${row.label}"?\n\nSends: ${row.what}`)) return null;
    return persist({ [key]: next });
  }
  if (id.startsWith("sharer:")) {
    const handle = id.slice(7);
    await SentryApi.intelStreamSubscribe(handle, next);
    await persist(markKnown(handle));
    return refreshPresence();
  }
  if (id.startsWith("org:")) {
    const sid = id.slice(4);
    const members = membersOf(sid);
    const st = SR.orgValveState(members).state;
    const plan = SR.cascade(sid, { valve: SR.nextOrgValve(st) }, members, s);
    for (const sub of plan.subscribe) await SentryApi.intelStreamSubscribe(sub.handle, sub.on);
    await persist(plan.patch);
    return refreshPresence();
  }
  if (id.startsWith("dest:")) {
    const [, type, ...rest] = id.split(":");
    await SentryApi.intelStreamAllow(rest.join(":"), next, { entity_type: type });
    return refreshPresence();
  }
  return null;
}

function membersOf(sid) {
  // 0.1.138 (ticket 1172): only sharers whose share grant reaches you through this org.
  return (state.presence.sources || []).filter((src) => SR.grantOrgsOf(src).includes(sid));
}

function highlight(id) {
  const el = document.querySelector(`[data-row-id="${CSS.escape(id)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "center" });
  el.classList.add("df-pulse");
  setTimeout(() => el.classList.remove("df-pulse"), 2000);
}

async function onFix(fix, rowId) {
  if (fix === "find-gamelog") {
    state.candidates = native && native.findGameLog ? await native.findGameLog() : [];
    state.openPanel = "gamelog";
    return render();
  }
  if (fix === "browse" || fix === "capture") { if (native && native.openSettings) native.openSettings("inputs"); return null; }
  if (fix === "fix-reading") {
    await persist({ gameLogEnabled: false });
    await persist({ gameLogEnabled: true });
    state.candidates = null;
    state.openPanel = "gamelog";
    return render();
  }
  if (fix === "show-how" || fix === "check-reader" || fix === "how-to-get-shares") { state.openPanel = state.openPanel === rowId ? "" : rowId; return render(); }
  if (fix === "turn-on") {
    if (rowId === "gamelog") return persist({ gameLogEnabled: true });
    if (rowId === "reader" || rowId === "hud" || rowId === "global_chat") return persist({ scannerEnabled: true });
    if (rowId.startsWith("sharer:")) { await SentryApi.intelStreamSubscribe(rowId.slice(7), true); await persist(markKnown(rowId.slice(7))); return refreshPresence(); }
    return null;
  }
  if (fix === "turn-on-reader") return persist({ scannerEnabled: true });
  if (fix === "go-gamelog") return highlight("gamelog");
  if (fix === "add-destination") { const el = $("allow-handle"); if (el) el.focus(); return null; }
  if (fix === "force-receive" && rowId.startsWith("sharer:")) {
    await SentryApi.intelStreamSubscribe(rowId.slice(7), true, { force_enable: true });
    return refreshPresence();
  }
  if (fix === "retry-uploads") { if (native && native.retryUploads) await native.retryUploads(); return null; }
  if (fix === "retry") { if (native && native.retrySentry) await native.retrySentry(); return null; }
  if (fix === "sign-in") { if (native && native.openSettings) native.openSettings("account"); return null; }
  if (fix === "copy-debug") {
    const text = native && native.copyDebugInfo ? await native.copyDebugInfo() : "";
    try { await navigator.clipboard.writeText(text); } catch { /* ignore */ }
    return null;
  }
  return null;
}

/* ---------------- ⚙ pop-outs (0.1.120, item 9) ---------------- */
// Each card's ⚙ opens a small panel anchored to that card with only the options
// for that source/output, bound to the same settings as the valves. A card with
// nothing beyond its valve has no ⚙.

const FALLOFF_CHOICES = [[0, "Never"], [2 * 60000, "2 min"], [5 * 60000, "5 min"], [15 * 60000, "15 min"], [30 * 60000, "30 min"], [60 * 60000, "1 hour"], [4 * 3600000, "4 hours"]];

function hasOptions(id) {
  return ["gamelog", "reader", "global_chat", "party"].includes(id);
}

function sw(id, on, label, hint) {
  return `<label class="df-pop-sw"><input type="checkbox" data-pv="${esc(id)}" ${on === true ? "checked" : ""}${on === "mixed" ? ' data-mixed="1"' : ""}> ${esc(label)}</label>${hint ? `<div class="hint">${esc(hint)}</div>` : ""}`;
}

function filterBoxes(filter) {
  return `<div class="df-pop-filters">${CO.FILTER_KEYS.map((k) => `<label><input type="checkbox" data-fk="${k}" ${filter[k] ? "checked" : ""}> ${esc(k === "unknown" ? "Unknown source" : CO.TAGS[k])}<button type="button" class="ghost" data-only="${k}" title="Only this">▸</button></label>`).join("")}</div>
    <div class="df-pop-row"><button type="button" data-all="1">All</button><button type="button" data-none="1">None</button><button type="button" data-apply="1">Apply filter</button></div>`;
}

/** Pop-out model: which sections a card gets (pure; unit-tested). */
function popSections(id, settings, presence) {
  const s = settings || {};
  const p = presence || {};
  if (id === "gamelog") return ["valve", "path", "find"];
  if (id === "reader") return ["valve", "capture"];
  if (id === "global_chat") return ["valve", "note-lookups"];
  if (id === "party") return ["valve", "party-only"];
  if (id === "shared-default") return ["filters"];
  if (id.startsWith("sharer:")) {
    const src = (p.sources || []).find((x) => `sharer:${String(x.handle).toLowerCase()}` === id) || {};
    return ["valve", "filters", "reset-filter"].concat(src.same_shard ? [] : ["force"]);
  }
  if (id.startsWith("org:")) return ["valve", "filters", "members"];
  if (id === "out:players" || id === "out:ships") return ["valve", "falloff"].concat(id === "out:players" ? ["party-only"] : []);
  if (id.startsWith("dest:")) return ["valve", "remove"];
  if (id === "debug:all") return ["debug-types"];
  void s;
  return [];
}

function popHtml(id) {
  const s = state.settings;
  const secs = popSections(id, s, state.presence);
  const row = document.querySelector(`[data-row-id="${CSS.escape(id)}"]`);
  const valveEl = row && row.querySelector("[data-valve]");
  const valveOn = valveEl ? (valveEl.getAttribute("aria-checked") === "mixed" ? "mixed" : valveEl.getAttribute("aria-checked") === "true") : false;
  const title = row ? (row.querySelector(".df-name") || {}).textContent || id : id;
  const out = [`<strong>${esc(title)}</strong>`];
  for (const sec of secs) {
    if (sec === "valve" && valveEl) {
      const label = id === "gamelog" ? "Read Game.log" : id === "reader" ? "Name reader on (all screen sources)" : id === "global_chat" ? "Show Global chat players in my list"
        : id === "party" ? "Show party members" : id.startsWith("sharer:") || id.startsWith("org:") ? "Receive" : id === "geid:map" ? "Global Identity Mapping on"
          : id.startsWith("dest:") ? "Send to this destination" : "On";
      out.push(sw(id, valveOn, label, id.startsWith("org:") ? "Sets every current member once; a later change on one member wins." : ""));
    }
    if (sec === "path") out.push(`<div class="hint">Using: <code>${esc((state.status && state.status.gamelog && state.status.gamelog.path) || s.gameLogPath || "auto-detect")}</code></div>`);
    if (sec === "find") out.push('<div class="df-pop-row"><button type="button" data-fix="find-gamelog" data-row="gamelog">Find my Game.log</button><button type="button" data-fix="browse" data-row="gamelog">Browse…</button></div>');
    if (sec === "capture") out.push('<div class="df-pop-row"><button type="button" data-open-options="inputs">Capture source and chat region…</button></div>');
    if (sec === "note-lookups") out.push('<div class="hint">Global chat players are always looked up, so profiles stay current. This only hides them from your list.</div>');
    if (sec === "party-only") out.push(sw("pref:partyOnlyContacts", s.partyOnlyContacts === true, "Show only party members in the Players list"));
    if (sec === "filters") {
      const f = id === "shared-default" ? CO.defaultSharedFilter(s)
        : id.startsWith("sharer:") ? CO.filterFor(id.slice(7), s)
          : CO.normalizeFilter(((s.orgCascades || {})[id.slice(4)] || {}).filter || CO.defaultSharedFilter(s));
      out.push(`<div class="hint">${id === "shared-default" ? "Kinds of shared intel you accept from sharers without their own filter." : id.startsWith("org:") ? "Filter for every current member (new members inherit it)." : "Kinds of intel you accept from this sharer."} On this PC only; the sender still sends everything.</div>${filterBoxes(f)}`);
    }
    if (sec === "reset-filter" && (s.sharerFilters || {})[id.slice(7)]) out.push('<div class="df-pop-row"><button type="button" data-pop-act="reset-filter">Use the default filter</button></div>');
    if (sec === "force") {
      const src = (state.presence.sources || []).find((x) => `sharer:${String(x.handle).toLowerCase()}` === id) || {};
      out.push(sw("force:" + id.slice(7), src.force_enable === true, "Force receive (they are on a different server)", "Their intel is about another server; it is held unless you force it."));
    }
    if (sec === "members") {
      const m = membersOf(id.slice(4));
      out.push(`<div class="hint">Members here: ${esc(m.map((x) => x.handle).join(", ") || "none")}</div>`);
    }
    if (sec === "falloff") {
      const cur = Number(s.contactsFalloffMs) || 0;
      out.push(`<label class="df-pop-sw">Remove contacts not seen for <select data-pref-select="contactsFalloffMs">${FALLOFF_CHOICES.map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${l}</option>`).join("")}${FALLOFF_CHOICES.some(([v]) => v === cur) ? "" : `<option value="${cur}" selected>${Math.round(cur / 60000)} min</option>`}</select></label><div class="hint">Applies to both lists.</div>`);
    }
    if (sec === "dests") {
      const dests = Array.isArray(state.presence.destinations) ? state.presence.destinations : [];
      out.push(dests.length
        ? `<div class="df-pop-list">${dests.map((d) => { const t = d.entity_type || "citizen"; const k = d.handle || d.id; return `<div>${kindMark(t)}${avatarImg(d.avatar_url)}${esc(d.label || k)} ${sw(`dest:${t}:${k}`, d.allowed !== false, "send")}<button type="button" class="ghost" data-pop-remove="${esc(`${t}:${k}`)}" title="Remove">✕</button></div>`; }).join("")}</div>`
        : '<div class="hint">No destinations yet. Use "+ Add destination" below.</div>');
    }
    if (sec === "remove") out.push('<div class="df-pop-row"><button type="button" data-pop-remove="self" class="danger">Remove destination</button></div>');
    if (sec === "debug-types") out.push(DEBUG_ROWS.map((r) => sw(`debug:${r.key}`, s[r.key] === true, r.label, r.what)).join(""));
  }
  out.push('<div class="df-pop-row"><button type="button" data-close="1">Close</button></div>');
  return out.join("");
}

function closePop() {
  const pop = $("df-pop");
  if (pop) { pop.hidden = true; pop.dataset.for = ""; }
}

function openPop(id, btn) {
  const pop = $("df-pop");
  pop.innerHTML = popHtml(id);
  pop.dataset.for = id;
  pop.hidden = false;
  pop.querySelectorAll("[data-mixed]").forEach((b) => { b.indeterminate = true; });
  positionPop(btn);
}

async function onPopChange(event) {
  const t = event.target;
  const pop = $("df-pop");
  const id = pop.dataset.for || "";
  if (t.dataset.pv) {
    const key = t.dataset.pv;
    const fake = { getAttribute: () => (t.checked ? "false" : "true") };
    if (key.startsWith("pref:")) await persist({ [key.slice(5)]: t.checked });
    else if (key.startsWith("force:")) { await SentryApi.intelStreamSubscribe(key.slice(6), true, { force_enable: t.checked }); await refreshPresence(); }
    else if (key === "debug:all" || key.startsWith("debug:") || key === id || key.startsWith("dest:")) {
      const res = await onValve(key, fake);
      if (res === null) t.checked = !t.checked; // declined the confirm
    }
    render();
    if (!pop.hidden) { pop.innerHTML = popHtml(id); }
    return;
  }
  if (t.dataset.prefSelect) { await persist({ [t.dataset.prefSelect]: Number(t.value) || 0 }); render(); }
}

async function onPopClick(event) {
  const t = event.target;
  const pop = $("df-pop");
  const id = pop.dataset.for || "";
  const fixBtn = t.closest && t.closest("[data-fix]");
  if (fixBtn) { closePop(); await onFix(fixBtn.getAttribute("data-fix"), fixBtn.getAttribute("data-row") || ""); return; }
  const optBtn = t.closest && t.closest("[data-open-options]");
  if (optBtn) { closePop(); if (native && native.openSettings) native.openSettings(optBtn.getAttribute("data-open-options")); return; }
  const boxes = [...pop.querySelectorAll("[data-fk]")];
  if (t.dataset.only) { event.preventDefault(); boxes.forEach((b) => { b.checked = b.dataset.fk === t.dataset.only; }); return; }
  if (t.dataset.all) { boxes.forEach((b) => { b.checked = true; }); return; }
  if (t.dataset.none) { boxes.forEach((b) => { b.checked = false; }); return; }
  if (t.dataset.close) { closePop(); return; }
  if (t.dataset.apply) {
    const f = {};
    boxes.forEach((b) => { f[b.dataset.fk] = b.checked; });
    await applyFilter(id, f);
    render();
    pop.innerHTML = popHtml(id);
    return;
  }
  if (t.dataset.popAct === "reset-filter") {
    const per = { ...(state.settings.sharerFilters || {}) };
    delete per[id.slice(7)];
    await persist({ sharerFilters: per });
    render();
    pop.innerHTML = popHtml(id);
    return;
  }
  if (t.dataset.popRemove) {
    const spec = t.dataset.popRemove === "self" ? id.slice(5) : t.dataset.popRemove;
    const [type, ...rest] = spec.split(":");
    try { await SentryApi.intelStreamAllow(rest.join(":"), false, { entity_type: type, remove: true }); } catch { /* shown by refresh */ }
    await refreshPresence();
    if (t.dataset.popRemove === "self") closePop(); else pop.innerHTML = popHtml(id);
  }
}

async function applyFilter(id, f) {
  const s = state.settings;
  if (id === "shared-default") {
    const map = {};
    for (const k of CO.ORIGINS) if (k !== "global_chat" && f[k] === false) map[k] = false;
    return persist({ includeGlobalChatContacts: f.global_chat === true, sharedOriginContacts: map, acceptUnknownSourceShared: f.unknown !== false });
  }
  if (id.startsWith("sharer:")) {
    const h = id.slice(7);
    return persist({ sharerFilters: { ...(s.sharerFilters || {}), [h]: f }, ...markKnown(h) });
  }
  if (id.startsWith("org:")) {
    const plan = SR.cascade(id.slice(4), { filter: f }, membersOf(id.slice(4)), s);
    return persist(plan.patch);
  }
  return null;
}

function positionPop(btn) {
  const pop = $("df-pop");
  const card = (btn.closest && btn.closest(".df-row")) || btn;
  const r = card.getBoundingClientRect();
  const w = 320;
  pop.style.left = `${Math.max(4, Math.min(window.innerWidth - w - 8, r.right - w))}px`;
  const below = r.bottom + 4;
  const h = pop.offsetHeight || 220;
  pop.style.top = `${below + h > window.innerHeight - 4 ? Math.max(4, r.top - h - 4) : below}px`;
}

async function onGear(id, btn) {
  const pop = $("df-pop");
  if (!pop.hidden && pop.dataset.for === id) { closePop(); return; }
  if (!popSections(id, state.settings, state.presence).length) return;
  openPop(id, btn);
}

async function toggleCollapse(key) {
  await persist({ dataCollapsed: collapseNext(state.settings.dataCollapsed, key) });
  render();
  refit();
}

/* ---------------- destination picker (0.1.120, item 4) ---------------- */

/** 0.1.123 instant local pass (pure; unit-tested): your recent destinations, Share
 * Groups, orgs, people who share with you and your current contacts. */
function localSuggest(query, src, limit) {
  const q = String(query || "").trim().toLowerCase().replace(/^@/, "");
  if (!q) return [];
  const max = Number(limit) > 0 ? Number(limit) : 8;
  const out = [];
  const seen = new Set();
  const add = (type, id, label, avatar) => {
    const key = `${type}:${String(id).toLowerCase()}`;
    if (!id || seen.has(key)) return;
    const hay = `${String(id).toLowerCase()} ${String(label || "").toLowerCase()}`;
    const pos = hay.indexOf(q);
    if (pos < 0) return;
    seen.add(key);
    out.push({ type, id: String(id), label: label || String(id), avatar_url: avatar || "", local: true, _r: pos === 0 || hay.includes(` ${q}`) ? 0 : 1 });
  };
  const s = src || {};
  for (const r of s.recent || []) add(r.type, r.id, r.label, r.avatar_url);
  for (const g of s.groups || []) add("group", g.id, g.name || g.label);
  for (const o of s.orgs || []) add("organization", o.sid || o.id, o.name || o.label, o.avatar_url);
  for (const p of s.people || []) add("citizen", p.handle || p.id, p.label || p.display_name || p.handle, p.avatar_url);
  out.sort((a, b) => a._r - b._r);
  return out.slice(0, max).map((r) => { const { _r, ...rest } = r; void _r; return rest; });
}

const RECENT_KEY = "sentry.destPicker.recent";
function recentDestinations() {
  try { return JSON.parse((window.localStorage && localStorage.getItem(RECENT_KEY)) || "[]").slice(0, 20); } catch { return []; }
}
function rememberDestination(item) {
  if (!item || !item.id) return;
  try {
    const t = item.type === "org" ? "organization" : (item.type || "citizen");
    const next = [{ type: t, id: String(item.id), label: item.label || String(item.id), avatar_url: item.avatar_url || "" }]
      .concat(recentDestinations().filter((r) => !(r.type === t && String(r.id).toLowerCase() === String(item.id).toLowerCase()))).slice(0, 20);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* storage off */ }
}
let cachedGroups = [];
function rememberGroups(picker) {
  const D = window.SentryDissemination;
 try { cachedGroups = (D && D.shareGroupsFromPicker ? D.shareGroupsFromPicker(picker): (picker.groups || [])).filter((g) => g.kind !== "list"); } catch { /* ignore */ }
}
function localSuggestSources() {
  const p = state.presence || {};
  const people = (p.sources || []).map((x) => ({ handle: x.handle, label: x.label || x.display_name, avatar_url: x.avatar_url }))
    .concat((state.contactNames || []).map((h) => ({ handle: h })));
  const orgs = Object.entries(state.orgInfo || {}).map(([sid, o]) => ({ sid, name: (o && o.name) || sid, avatar_url: o && o.avatar_url }));
  const dests = (p.destinations || []).map((d) => {
    const t = d.entity_type || d.type || "citizen";
    return { type: t, id: t === "group" ? (d.id || d.handle) : (d.handle || d.id), label: d.label || d.handle || d.id, avatar_url: d.avatar_url };
  });
  return { recent: recentDestinations().concat(dests), groups: cachedGroups, orgs, people };
}

function suggestMarkup(item) {
  const t = item.type === "org" ? "organization" : (item.type || "citizen");
  const kind = t === "organization" ? "org" : t === "group" ? "Share Group" : "citizen";
  return `<button type="button" class="intel-ac-option df-sugg">${kindMark(t)}${avatarImg(t === "group" ? "" : item.avatar_url)}<span>${esc(item.label || item.name || item.id)}</span><small>${esc(kind)}</small></button>`;
}

function showAllowMsg(kind, text) {
  state.allowMsg = { kind, text, until: Date.now() + 6000 };
  render();
}

async function addDestination(item) {
  if (!item) return;
  const tgt = allowTarget(item);
  if (!tgt.ident) { showAllowMsg("error", "Pick a citizen, org or Share Group from the list."); return; }
  rememberDestination(item);
  const dests = Array.isArray(state.presence.destinations) ? state.presence.destinations : [];
  if (hasDestination(dests, tgt.type, tgt.ident)) { showAllowMsg("info", `${tgt.label} is already a destination.`); return; }
  try {
    const res = await SentryApi.intelStreamAllow(tgt.ident, true, { entity_type: tgt.type });
    showAllowMsg(res && res.already ? "info" : "ok", res && res.already ? `${tgt.label} is already a destination.` : `Added ${tgt.label}.`);
  } catch (err) {
    const m = String((err && err.message) || "");
    showAllowMsg("error", /404|not found/i.test(m) ? `Couldn't add ${tgt.label}: not found, or you are not in that Share Group.` : `Couldn't add ${tgt.label}: ${m || "error"}`);
    return;
  }
  const input = $("allow-handle");
  if (input) input.value = "";
  await refreshPresence();
}

/* ---------------- data ---------------- */

async function refreshStatus() {
  if (native && native.dataStatus) {
    try { state.status = await native.dataStatus(); } catch { /* keep last */ }
  }
  if (native && native.listContacts) {
    try {
      const list = await native.listContacts();
      state.counts.players = list.filter((r) => r.kind !== "ship").length;
      state.counts.ships = list.filter((r) => r.kind === "ship").length;
      // 0.1.123: handles for the picker's instant local pass (this PC only).
      state.contactNames = list.filter((r) => r.kind !== "ship" && r.handle).slice(0, 400).map((r) => r.handle);
    } catch { /* ignore */ }
  }
  state.rateWin = updateRates(state.rateWin, rateCounters(state.status, state.presence), Date.now());
  render();
  animateDeltas();
}

const FIXTURE_AVATAR_URL = "https://cdn.robertsspaceindustries.com/static/images/account/avatar_default_big.jpg";
const FIXTURE_ORG_AVATAR_URL = "https://cdn.robertsspaceindustries.com/static/images/organization/defaults/logo/club.jpg";
// Same 16×16 cyan stub main resolveOrgAvatar returns when uiFixture is on (no RSI).
const FIXTURE_AVATAR_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFUlEQVR4nGNgePqfNDSqYVTD8NUAAE9s5BAAzGe1AAAAAElFTkSuQmCC";

function applyFixturePresence() {
  state.settings.signedIn = true;
  state.settings.groupSharersByOrg = true;
  const Proxy = avatarProxy();
  if (Proxy && Proxy.remember) {
    Proxy.remember(FIXTURE_AVATAR_URL, FIXTURE_AVATAR_DATA_URL);
    Proxy.remember(FIXTURE_ORG_AVATAR_URL, FIXTURE_AVATAR_DATA_URL);
  }
  state.presence = {
    me: { handle: "SynthPilotA" },
    sources: [{
      handle: "SynthRookShare", label: "SynthRookShare", via: "organization", via_id: "SYNTHNITE",
      via_routes: [{ entity_type: "organization", to: "SYNTHNITE" }],
      avatar_url: FIXTURE_AVATAR_DATA_URL, overlay_active: true, same_shard: true,
      you_subscribed: true, online: true,
    }],
    destinations: [{
      handle: "SynthPilotB", label: "SynthPilotB", entity_type: "citizen",
      avatar_url: FIXTURE_AVATAR_DATA_URL, overlay_active: true, same_shard: true, allowed: true,
    }],
  };
  state.orgInfo.SYNTHNITE = { name: "SYNTHNITE", avatar: FIXTURE_AVATAR_DATA_URL };
  // 0.1.138 (ticket 1172): the fixture sharer grants through the org route below;
  // grouping reads the grant, never the sender's public orgs.
}

async function refreshPresence() {
  if (state.settings.uiFixture) { applyFixturePresence(); render(); return; }
  if (window.SentryApi && SentryApi.applySettings) SentryApi.applySettings(state.settings);
  if (!state.settings.signedIn) { state.presence = { sources: [], destinations: [], me: {} }; render(); return; }
  try { state.presence = await SentryApi.intelStreamPresence(); } catch { /* keep */ }
  if (SentryApi.intelStreamShareHistory && Date.now() - (state.historyAt || 0) > 30000) {
    try { state.history = (await SentryApi.intelStreamShareHistory()) || state.history; state.historyAt = Date.now(); } catch { /* keep */ }
  }
  refreshOrgInfo().catch(() => {});
  render();
}

/** 0.1.138 (ticket 1172): org name/avatar for the org headers that the share
 * grants actually show. Only orgs on displayed rows are looked up (name and
 * avatar only; the sender's public orgs are never consulted). */
let orgInfoBusy = false;
async function refreshOrgInfo() {
  if (orgInfoBusy || !window.SentryApi || !SentryApi.org) return;
  orgInfoBusy = true;
  try {
    const sids = new Set();
    for (const row of presenceSources()) {
      for (const sid of SR.grantOrgsOf(row.src)) sids.add(sid);
    }
    for (const sid of sids) {
      if (state.orgInfo[sid]) continue;
      try {
        const org = await SentryApi.org(sid);
        state.orgInfo[sid] = { name: (org && (org.name || org.title)) || sid, avatar: SentryApi.orgAvatarFromRecord ? SentryApi.orgAvatarFromRecord(org) : "" };
      } catch { state.orgInfo[sid] = { name: sid, avatar: "" }; }
    }
  } finally {
    orgInfoBusy = false;
  }
}

/* ---------------- tooltips ---------------- */

function bindTips() {
  const tip = $("df-tip");
  document.addEventListener("mouseover", (event) => {
    const row = event.target.closest && event.target.closest("[data-tip]");
    const text = row && row.getAttribute("data-tip");
    if (!text) { tip.hidden = true; return; }
    tip.textContent = text;
    tip.hidden = false;
    const r = row.getBoundingClientRect();
    tip.style.left = `${Math.max(4, Math.min(window.innerWidth - 330, r.left))}px`;
    tip.style.top = `${r.bottom + 4 > window.innerHeight - 120 ? Math.max(4, r.top - 120) : r.bottom + 4}px`;
  });
  document.addEventListener("mouseout", (event) => { if (!event.relatedTarget || !event.relatedTarget.closest || !event.relatedTarget.closest("[data-tip]")) tip.hidden = true; });
}

async function boot() {
  if (native && native.getSettings) state.settings = await native.getSettings();
  if (window.SentryDataFlow && $("df-canvas")) state.flow = window.SentryDataFlow.createFlow({ canvas: $("df-canvas") });
  if (window.SentryDfFit && $("df-stage")) {
    state.fit = window.SentryDfFit.attach({
      container: $("df-grid"), sizer: $("df-fit"), stage: $("df-stage"), window,
      isTabbed: () => state.layout === "tabs",
      setTabbed: (on) => { document.body.classList.toggle("df-tabbed", on); if ($("df-tabs")) $("df-tabs").hidden = !on; },
      onScale: (r) => { onFitScale(r); if (state.flow && state.flow.resize) state.flow.resize(); },
    });
  }
  mountPaneBar();
  bindDfTabs();
  const Proxy = avatarProxy();
  if (Proxy && Proxy.onChange) Proxy.onChange(() => render());
  render();
  await refreshPresence();
  await refreshStatus();
}

function applyPopoutChrome() {
  const popped = isDataFlowPopout();
  if (typeof document !== "undefined") document.body.classList.toggle("df-popout", popped);
  if ($("btn-popout")) $("btn-popout").hidden = popped;
  if ($("btn-dock")) $("btn-dock").hidden = !popped;
}

if (typeof document !== "undefined" && $("df-grid")) {
  applyPopoutChrome();
  $("btn-close").addEventListener("click", () => {
    if (isDataFlowPopout()) {
      if (native && native.dockDataFlow) native.dockDataFlow();
      else if (native && native.close) native.close();
      else window.close();
      return;
    }
    if (native && native.closeIntelStreams) native.closeIntelStreams();
    else window.close();
  });
  if ($("btn-popout")) {
    $("btn-popout").addEventListener("click", () => {
      if (native && native.openDataFlowPopout) native.openDataFlowPopout();
    });
  }
  if ($("btn-dock")) {
    $("btn-dock").addEventListener("click", () => {
      if (native && native.dockDataFlow) native.dockDataFlow();
    });
  }
  $("df-group-org").addEventListener("change", async (e) => { await persist({ groupSharersByOrg: e.target.checked }); render(); });
  $("df-all-shards").addEventListener("change", async (e) => { await persist({ showAllShardInputs: e.target.checked }); render(); });
  $("stream-only-active").addEventListener("change", async (e) => { await persist({ sharersOnlineOnly: e.target.checked }); render(); });
  $("df-pop").addEventListener("change", (e) => { onPopChange(e).catch(() => {}); });
  $("df-pop").addEventListener("click", (e) => { e.stopPropagation(); onPopClick(e).catch(() => {}); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("df-pop").hidden) { e.preventDefault(); closePop(); } });
  document.addEventListener("click", async (event) => {
    const t = event.target;
    if (!t.closest) return;
    const valve = t.closest("[data-valve]");
    if (valve && !valve.disabled) { await onValve(valve.getAttribute("data-valve"), valve); render(); return; }
    const fix = t.closest("[data-fix]");
    if (fix) { await onFix(fix.getAttribute("data-fix"), fix.getAttribute("data-row") || ""); return; }
    const gear = t.closest("[data-gear]");
    if (gear) { await onGear(gear.getAttribute("data-gear"), gear); return; }
    const use = t.closest("[data-use-path]");
    if (use) {
      await persist({ gameLogPath: use.getAttribute("data-use-path"), gameLogEnabled: true });
      state.openPanel = ""; state.candidates = null; state.fixedUntil.gamelog = Date.now() + 5000; render(); return;
    }
    const opt = t.closest("[data-open-options]");
    if (opt && native && native.openSettings) { native.openSettings(opt.getAttribute("data-open-options")); return; }
    if (t.closest("[data-copy-handle]")) { try { await navigator.clipboard.writeText((state.presence.me || {}).handle || ""); } catch { /* ignore */ } return; }
    const pop = $("df-pop");
    if (pop && !pop.hidden && !t.closest("#df-pop")) { closePop(); return; }
    // 0.1.120 (item 8): click the empty part of a group card to collapse/expand.
    const coll = t.closest("[data-collapse]");
    if (coll && !t.closest("button, input, select, a, label")) { await toggleCollapse(coll.getAttribute("data-collapse")); }
  });
  if (window.SentryTypeahead && SentryTypeahead.bind) {
    SentryTypeahead.bind($("allow-handle"), $("allow-results"), async (item) => {
      await addDestination(item);
    }, async (q) => {
      // 0.1.123: one suggest call (a newer keystroke cancels it) and the cached
      // Share Group picker in parallel, not one after the other.
      const D = window.SentryDissemination;
      const api = D && D.apiFromSentry ? D.apiFromSentry() : null;
      const [rows, picker] = await Promise.all([
        SentryApi.intelSuggest ? SentryApi.intelSuggest(q, undefined, { abortKey: "dest-picker" }).catch(() => []) : [],
        api && D.loadPicker ? D.loadPicker(api).catch(() => null) : null,
      ]);
      if (picker) rememberGroups(picker);
      return D && D.mergeShareSuggest && api ? D.mergeShareSuggest(api, q, rows) : rows;
    }, { debounceMs: 120, instant: (q) => localSuggest(q, localSuggestSources()), optionMarkup: suggestMarkup, onError: (err) => showAllowMsg("error", `Couldn't add: ${(err && err.message) || "error"}`) });
  }
  $("allow-form").addEventListener("submit", (e) => e.preventDefault());
  bindTips();
  if (native && native.onSettings) native.onSettings((next) => {
    if (next && typeof next === "object") state.settings = next;
    if (window.SentryApi && SentryApi.applySettings) SentryApi.applySettings(next);
    if (window.SentryPreviewHud) window.SentryPreviewHud.apply(next);
    render();
  });
  if (native && native.getSettings) native.getSettings().then((s) => { if (window.SentryPreviewHud) window.SentryPreviewHud.apply(s); });
  // 0.1.126 quick bar one-shot actions from the Contacts window.
  if (native && native.onQuickbarAction) native.onQuickbarAction((a) => {
    if (a && a.name === "refit") { render(); refit(); }
  });
  boot();
  // 0.1.123: warm the Share Group picker cache so the first search is instant.
  try {
    const D = window.SentryDissemination;
    const api = D && D.apiFromSentry ? D.apiFromSentry() : null;
    if (api && D.loadPicker) D.loadPicker(api).then(rememberGroups).catch(() => {});
  } catch { /* signed out */ }
  // Status every 1 s (local IPC only); presence every 5 s (SENTRY). Both stop while hidden.
  setInterval(() => { if (!document.hidden) refreshStatus(); }, 1000);
  setInterval(() => { if (!document.hidden) refreshPresence(); }, 5000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { refreshPresence(); refreshStatus(); } });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { historyLine, localInputRow, sharerRow, debugGroupState, DEBUG_ROWS, LOCAL_INPUTS, rowHtml, ago,
    allowTarget, hasDestination, recipientCounts, mergeSharers, sortSharers, filterSharersByShard, presenceView, sharedHtml, uploadStatus, localSuggest, trackerModel, rateCounters, updateRates, rateOf, epmText, gimModel, sharingModel, collapseNext, isCollapsedIn, dataViewParts, isDataFlowPopout, refit, dfTabFor, DF_TABS, debugMeta, popSections, hasOptions, GEID_TEXT, kindMark, avatarImg, applyFixturePresence, state };
}
