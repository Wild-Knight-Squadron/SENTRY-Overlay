// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const native = window.sentryOverlay || null;
const Hud = window.HudLayout;
const Feed = window.SentryIntelFeed || null;
// 0.1.138 (OPT-138-15): name tags are drawn inside this overlay.
const NameTags = window.NameTags || null;
// 0.1.138 (OPT-138-17): config mode draws sample name tags so the user
// sees what their name-reader settings look like before real tags arrive.
// 0.1.139 (REP-139-35): the samples carry the fictional SynthPilotA/B
// reputation fixtures (score, confidence, chips, below-quorum) so the
// SC-native reputation lines are visible while arranging. No network,
// no player data.
const NameTagSamples = window.NameTagSamples || null;
const NameTagInfo = window.NameTagInfo || null;

const stage = document.getElementById("hud-stage");
const grid = document.getElementById("hud-grid");
const modeBadge = document.getElementById("hud-mode-badge");
const configWindow = document.getElementById("overlay-config-window");
const configWindowHead = document.getElementById("overlay-config-window-head");
const configBody = document.getElementById("overlay-config-body");
const warningsEl = document.getElementById("hud-warnings");

const SAMPLE_CONTACTS = [
  { handle: "SynthPilotA", main_org: "WILDKNIGHT", party: true, lastEvent: "local", lastSeenAt: Date.now() - 8000 },
  { handle: "SynthPilotB", main_org: "WKS", lastEvent: "reader", lastSeenAt: Date.now() - 40000 },
];
const SAMPLE_FEED = [
  {
    id: "demo-1",
    event_kind: "tag_add",
    actor: { handle: "SynthPilotA" },
    target_type: "citizen",
    target_id: "SynthTarget",
    created_at: new Date().toISOString(),
    payload: { tag: "watch" },
  },
  {
    id: "demo-2",
    event_kind: "note_add",
    actor: { handle: "SynthPilotB" },
    target_id: "SynthPilotA",
    created_at: new Date().toISOString(),
    payload: { body: "Contact in microTech orbit" },
  },
];

const state = {
  settings: {
    hudEnabled: true,
    hudFeedTtlMs: Hud ? Hud.DEFAULT_FEED_TTL_MS : 180000,
    hudLayout: null,
    hudEditorHotkey: "CommandOrControl+Shift+S",
  },
  editor: false,
  configMode: false,
  attached: false,
  bounds: { width: window.innerWidth, height: window.innerHeight },
  layout: Hud ? Hud.withDefaults(null, { width: window.innerWidth, height: window.innerHeight }) : { items: [] },
  contacts: native ? [] : SAMPLE_CONTACTS,
  details: new Map(),
  generation: 0,
  feed: native ? [] : SAMPLE_FEED.slice(),
  seenAt: {},
  drag: null,
  popover: null,
  feedTimer: null,
  // TEL-138-06 (): the latest warning snapshot (null while telemetry
  // is off). The layer paints from this on every render and on a repaint
  // timer so toasts expire between pushes.
  warnings: null,
  // 0.1.137 (ticket 1008): per-resolution layout book. layoutKey is the key
  // the overlay currently paints over (from the hud state payload); the book
  // maps keys to serialized layouts. An empty book means "never seen": the
  // layout starts from defaults for that key and is only written under its
  // own key.
  layoutKey: "",
  layoutBook: null,
  // 0.1.138 (OPT-138-15): the last tag payload from the reader (hud:update)
  // and the shared overlay-config model (per-type name tag settings).
  tags: { tags: [] },
  tagsActive: false,
  overlayConfig: null,
  // 0.1.138: the shared Overlay Configuration panel mount. null until
  // config mode first opens the window (mounted at most once); panelView
  // caches the latest model view for the widget mirror.
  panelMount: null,
  panelView: null,
  configWindowDrag: null,
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

function hostBox() {
  return {
    width: Math.max(1, (state.bounds && state.bounds.width) || window.innerWidth || 1),
    height: Math.max(1, (state.bounds && state.bounds.height) || window.innerHeight || 1),
  };
}

function applyMode() {
  document.body.dataset.mode = state.editor ? "config" : "play";
  document.body.classList.toggle("is-config", state.editor);
  if (!state.editor) state.popover = null; // no popover chrome outside config mode
  if (grid) grid.hidden = !state.editor;
  // 0.1.138 (ticket 1077): the small 'Config mode' badge is shown only in
  // config mode, together with the grid; play mode shows neither.
  if (modeBadge) modeBadge.hidden = !state.editor;
  // 0.1.138 (ticket 1084): the Overlay Configuration window exists only in
  // config mode. It is mounted once (the first time config mode opens) and
  // then just shown or hidden; play mode never mounts it.
  if (configWindow) {
    configWindow.hidden = !state.editor;
    if (state.editor) ensureConfigWindow();
    else if (state.configWindowDrag) state.configWindowDrag = null;
  }
}

// ─── Overlay Configuration window (ticket 1084) ───
// The window hosts the shared panel (OPT-138-10 overlay-config-panel.js).
// Its position is stored in overlayConfig.configWindow as fractions of the
// overlay (OPT-138-06 model), written back once per drag drop, and the
// window is always kept fully inside the overlay bounds.

const CONFIG_WINDOW_MAX_WIDTH_PX = 420;
const CONFIG_WINDOW_MAX_HEIGHT_FRAC = 0.8;

function clamp01(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(0.9, Math.max(0, n));
}

function configWindowBox() {
  const host = hostBox();
  const cfg = (state.panelView && state.panelView.config) || {};
  const cw = (cfg.configWindow && typeof cfg.configWindow === "object")
    ? cfg.configWindow : {};
  const width = Math.min(CONFIG_WINDOW_MAX_WIDTH_PX, Math.floor(host.width));
  const height = Math.floor(host.height * CONFIG_WINDOW_MAX_HEIGHT_FRAC);
  const x = Math.round(clamp01(cw.x, 0.7) * host.width);
  const y = Math.round(clamp01(cw.y, 0.1) * host.height);
  return {
    x: Math.max(0, Math.min(x, host.width - width)),
    y: Math.max(0, Math.min(y, host.height - height)),
    width,
    height,
  };
}

function paintConfigWindow() {
  if (!configWindow) return;
  const box = configWindowBox();
  configWindow.style.left = `${box.x}px`;
  configWindow.style.top = `${box.y}px`;
  configWindow.style.width = `${box.width}px`;
  configWindow.style.maxHeight = `${box.height}px`;
}

// Mount the shared panel exactly once. The widget add/remove callbacks
// mirror the panel's widgets patch into the overlay layout (the old
// catalog palette behavior) and re-render.
function ensureConfigWindow() {
  if (state.panelMount || !configBody) return;
  const Panel = window.OverlayConfigPanel;
  if (!Panel || typeof Panel.mount !== "function") return;
  const api = {
    get: () => (native && native.getOverlayConfig) ? native.getOverlayConfig() : null,
    patch: (patch) => (native && native.patchOverlayConfig)
      ? native.patchOverlayConfig(patch) : Promise.reject(new Error("no overlay config api")),
    onChange: (callback) => window.sentryOverlay?.onOverlayConfig?.(callback),
  };
  state.panelMount = Panel.mount(configBody, api, {
    onView: (view) => { state.panelView = view; paintConfigWindow(); },
    onAddWidget: (type, opts) => addType(type, opts),
    onRemoveWidget: (type) => removeType(type),
  });
}

function onConfigWindowPointerDown(event) {
  if (!state.editor || !configWindowHead) return;
  // Buttons inside the window (Done) never start a drag.
  if (event.target.closest("button")) return;
  const box = configWindowBox();
  state.configWindowDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    origin: { x: box.x, y: box.y },
  };
  if (typeof event.target.setPointerCapture === "function") {
    try { event.target.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  }
  event.preventDefault();
}

function onConfigWindowPointerMove(event) {
  const drag = state.configWindowDrag;
  if (!drag) return;
  if (drag.pointerId != null && event.pointerId != null && event.pointerId !== drag.pointerId) return;
  // Position preview only: the stored fractions are written once on drop.
  const host = hostBox();
  const box = configWindowBox();
  const x = Math.max(0, Math.min(drag.origin.x + event.clientX - drag.startX, host.width - box.width));
  const y = Math.max(0, Math.min(drag.origin.y + event.clientY - drag.startY, host.height - box.height));
  configWindow.style.left = `${x}px`;
  configWindow.style.top = `${y}px`;
}

function onConfigWindowPointerUp(event) {
  const drag = state.configWindowDrag;
  if (!drag) return;
  if (drag.pointerId != null && event && event.pointerId != null && event.pointerId !== drag.pointerId) return;
  state.configWindowDrag = null;
  // Drop: write the final position back through the shared model, once.
  if (!configWindow) return;
  const host = hostBox();
  const box = configWindowBox();
  const left = parseFloat(configWindow.style.left) || 0;
  const top = parseFloat(configWindow.style.top) || 0;
  const x = host.width > box.width ? Math.max(0, Math.min(left, host.width - box.width)) / host.width : 0;
  const y = host.height > box.height ? Math.max(0, Math.min(top, host.height - box.height)) / host.height : 0;
  if (native && native.patchOverlayConfig) {
    native.patchOverlayConfig({ overlayConfig: { configWindow: { x, y } } })
      .catch(() => { /* keep the shown position; next drop retries */ });
  }
}

// review finding 1: persistLayout() decides what the write touches.
// structural:true runs after add/remove/bind/convert/rename - the widget
// set changed, so every other known key is synced to the same set (each
// key keeps its own boxes). Plain moves/resizes/opacity pass nothing and
// only rewrite the current key, which is what the per-resolution book is
// for. syncLayoutBook performs the writes.
async function persistLayout(opts) {
  state.layout = Hud.serializeLayout({ ...state.layout, host: hostBox() });
  const structural = Boolean(opts && opts.structural);
  if (native && native.setHudLayoutFor) {
    if (state.layoutKey) {
      await syncLayoutBook(state.layout, { structural });
      return;
    }
    // No layout key yet: route through the same hudLayout:set channel with
    // the structural flag, so the fallback write happens in the main process
    // in the same operation ( round 4). setHudLayoutFor with an empty
    // key is rejected by main, so the settings write stays as the fallback
    // for bridges that do not accept the flag.
    const written = await Promise.resolve(native.setHudLayoutFor("", state.layout, { structural }))
      .catch(() => false);
    if (!written && native.setSettings) {
      native.setSettings({ hudLayout: state.layout });
    }
    return;
  }
  if (native && native.setSettings) {
    native.setSettings({ hudLayout: state.layout });
  }
}

// Write the current layout under its own key and sync every other known
// key's widget set to it (each key keeps its own boxes). structural:true
// runs after add/remove/bind/convert/rename, where the widget set - not
// just the position - changed; it also updates the fallback hudLayout so a
// newly seen monitor (or an old install) never reads a stale set, and an
// intentionally emptied layout (every widget removed) stays empty there
// too. Plain moves/resizes pass false and only rewrite the current key.
async function syncLayoutBook(layout, opts) {
  const syncSet = Boolean(opts && opts.structural);
  const structural = syncSet;
  const book = state.layoutBook && typeof state.layoutBook === "object" ? state.layoutBook : {};
  const writes = [];
  if (syncSet) {
    for (const key of Object.keys(book)) {
      if (key === state.layoutKey) continue;
      const stored = book[key];
      if (!stored || !Array.isArray(stored.items)) continue;
      writes.push(Promise.resolve(native.setHudLayoutFor(key, Hud.serializeLayout(
        Hud.syncWidgetSet(stored, layout, hostBox()),
      ), { structural: false })).catch(() => { /* a failed sync retries on the next structural change */ }));
    }
  }
  writes.push(Promise.resolve(native.setHudLayoutFor(state.layoutKey, layout, { structural })).catch(() => { /* keep last */ }));
  // The fallback hudLayout is now written by the main process inside the
  // structural hudLayout:set operation (the preload forwards opts.structural),
  // so no separate settings write happens here anymore ( round 4).
  await Promise.all(writes);
  // Keep the local book in step so the next sync starts from fresh stored
  // layouts (the hudLayout:by-key broadcast also updates it, but the local
  // copy must not lag inside this session).
  const nextBook = { ...(state.layoutBook && typeof state.layoutBook === "object" ? state.layoutBook : {}) };
  nextBook[state.layoutKey] = layout;
  if (syncSet) {
    for (const key of Object.keys(nextBook)) {
      if (key === state.layoutKey) continue;
      if (nextBook[key] && Array.isArray(nextBook[key].items)) {
        nextBook[key] = Hud.serializeLayout(Hud.syncWidgetSet(nextBook[key], layout, hostBox()));
      }
    }
  }
  state.layoutBook = nextBook;
  if (syncSet && state.settings) state.settings.hudLayout = layout;
}

// 0.1.137 (ticket 1008): pick the layout for a resolution key. A known key
// restores that key's stored layout; an unknown key (or no key while the
// game is not attached) starts from the shared widget set for the host size.
// The stored layouts are fractional, so they survive resolution and
// aspect-ratio changes within the same key.
function layoutForCurrentKey() {
  const host = hostBox();
  const book = state.layoutBook && typeof state.layoutBook === "object" ? state.layoutBook : null;
  const stored = book && state.layoutKey ? book[state.layoutKey] : null;
  if (stored && Array.isArray(stored.items)) {
    return Hud.withDefaults(stored, host);
  }
  // review finding 1 (round 3 completed): a newly seen monitor gets the
  // CURRENT widget set, with every binding, custom name and setting intact
  // and only the boxes re-computed for this host size. Candidates run oldest
  // to newest - the saved fallback, then every stored key - and the newest
  // non-empty candidate wins (Hud.pickWidgetLayout),
  // so a stale fallback can never override the live keyed layouts again.
  // A stored layout whose items were all removed on purpose stays empty
  // (the known-key branch above honors it; pickWidgetLayout also keeps an
  // all-empty candidate set empty instead of re-populating defaults).
  const candidates = [];
  if (state.settings.hudLayout && Array.isArray(state.settings.hudLayout.items)) {
    candidates.push(state.settings.hudLayout);
  }
  if (book) {
    for (const key of Object.keys(book)) {
      if (key === state.layoutKey) continue;
      candidates.push(book[key]);
    }
  }
  const picked = Hud.pickWidgetLayout(candidates, host);
  if (picked) return picked;
  // Nothing known anywhere: defaults for this host size. The caller persists
  // under the new key on the first edit, so another key is never overwritten
  // by starting a new one.
  return Hud.withDefaults(null, host);
}

function relativeTime(ms) {
  if (!ms) return "";
  const delta = Math.max(0, Date.now() - Number(ms));
  if (delta < 15 * 1000) return "now";
  if (delta < 60 * 1000) return `${Math.floor(delta / 1000)}s`;
  if (delta < 60 * 60 * 1000) return `${Math.floor(delta / 60000)}m`;
  return `${Math.floor(delta / 3600000)}h`;
}

function contactChip(row) {
  const c = Hud.compactContact(row);
  if (!c) return "";
  const org = c.org ? `<span class="ingame-chip-org">${escapeHtml(c.org)}</span>` : "";
  const party = c.party ? `<span class="ingame-chip-flag">party</span>` : "";
  const when = relativeTime(c.lastSeenAt);
  return `<li class="ingame-chip${c.party ? " is-party" : ""}">
    <strong>${escapeHtml(c.handle)}</strong>
    <span class="ingame-chip-meta">${org}${party}${when ? `<em>${escapeHtml(when)}</em>` : ""}</span>
  </li>`;
}

function feedToast(row) {
  const item = row.item;
  const copy = Feed && Feed.eventCopy ? Feed.eventCopy(item) : (item.payload && item.payload.body) || item.event_kind || "";
  const actor = (item.actor && (item.actor.handle || item.actor.label)) || "intel";
  const target = item.target_id ? ` · ${item.target_id}` : "";
  return `<article class="ingame-toast" style="opacity:${row.opacity}">
    <p class="ingame-toast-who">${escapeHtml(actor)}${escapeHtml(target)}</p>
    <p class="ingame-toast-copy">${escapeHtml(copy)}</p>
  </article>`;
}

function itemInner(item, model) {
  if (item.type === "contacts") {
    // (multiple contact lists 1/4): a contact widget bound to a saved
    // view (viewId) draws that view's filtered roster through the same
    // ContactViews.selectIn path as the fixed stacks, inside its own panel.
    // An unresolved binding (invalid or duplicate viewId, review finding 6)
    // renders an empty list with a warning, never the main list.
    const bound = item.viewId || item.viewState === Hud.VIEW_STATE_UNRESOLVED;
    if (bound) {
      if (item.viewState === Hud.VIEW_STATE_UNRESOLVED || !item.viewId) {
        return state.editor
          ? `<header class="ingame-panel-head">Contacts</header><p class="ingame-empty">View binding could not be resolved</p>`
          : "";
      }
      // No early empty return here: the missing-view check below must run
      // even with no contacts, so config mode can warn about a missing view
      // and show its placeholder (review round 4, finding 2). Play mode
      // hides an empty list through the render() contact guard instead.
      const cfg = model && model.cfg;
      if (!cfg) {
        // No projection yet: treat the view as unresolved in config mode and
        // stay hidden in play mode.
        return state.editor
          ? `<header class="ingame-panel-head">Contacts</header><p class="ingame-empty">View not found</p>`
          : "";
      }
      const views = ContactViews.withRowLists(cfg.views, model.rows);
      const v = cfg.views.find((row) => row.id === item.viewId);
      if (!v) {
        // A missing referenced view renders an empty list with an editor
        // warning (never every contact), review finding 5.
        return state.editor
          ? `<header class="ingame-panel-head">Contacts</header><p class="ingame-empty">View not found</p>`
          : "";
      }
      const rows = ContactViews.selectIn(v, model.rows, views);
      const body = window.FlightViews
        ? window.FlightViews.rail(v.name, rows, v.fields, v.limit, false, false)
        : "";
      // Config mode shows a placeholder when there are no matches; play
      // mode hides an empty list (rail() returns "" for an empty roster or
      // a zero limit), review finding 5.
      if (body) return body;
      return state.editor
        ? `<header class="ingame-panel-head">${escapeHtml(v.name)}</header><p class="ingame-empty">No matching contacts</p>`
        : "";
    }
    // Unbound: the ORIGINAL main contacts widget (legacy id "contacts", or
    // the first unbound contacts item) keeps the primary rail. Its optional
    // custom name ( review finding 4) titles the widget, but an unnamed
    // widget renders the rail ALONE, exactly as the original list rendered
    // it: private main draws no header above the primary rail, and the
    // default "Contacts" header belongs only to the fallback renderings
    // (chip list and "no matching rows"), review round 5.
    const nameHeader = item.name
      ? `<header class="ingame-panel-head">${escapeHtml(item.name)}</header>`
      : "";
    if (model && state.contacts.length) {
      const rail = window.FlightViews.primary(model);
      if (rail) return nameHeader + rail;
      return state.editor
        ? `${nameHeader}<header class="ingame-panel-head">Contacts</header><p class="ingame-empty">Contacts · no matching rows</p>`
        : "";
    }
    const chips = (state.contacts || []).map(contactChip).filter(Boolean);
    const empty = chips.length ? "" : `<p class="ingame-empty">No contacts yet</p>`;
    return `${nameHeader}<header class="ingame-panel-head">Contacts</header><ul class="ingame-chip-list">${chips.join("")}</ul>${empty}`;
  }
  const keyOf = (row) => (Feed && Feed.eventKey ? Feed.eventKey(row) : String(row.id || ""));
  state.seenAt = Hud.rememberSeen(state.seenAt, state.feed, { keyOf });
  const toasts = Hud.visibleFeedToasts(state.feed, {
    ttlMs: state.settings.hudFeedTtlMs,
    seenAt: state.seenAt,
    keyOf,
  });
  if (!state.editor) return toasts.slice(0, 3).map(feedToast).join("");
  const empty = toasts.length ? "" : `<p class="ingame-empty">Waiting for intel</p>`;
  return `<header class="ingame-panel-head">Intel</header><div class="ingame-toast-list">${toasts.map(feedToast).join("")}</div>${empty}`;
}

function widgetPopover(item) {
  if (!state.popover || state.popover !== item.id) return "";
  const s = Hud.widgetSettings(item);
  return `<div class="ingame-popover" data-popover="${escapeHtml(item.id)}" role="group" aria-label="Widget settings">
    <header class="ingame-popover-head">Widget settings
      <button type="button" class="ingame-popover-close" data-popover-close="${escapeHtml(item.id)}" title="Close">×</button>
    </header>
    <label class="ingame-popover-row">Opacity
      <input type="range" min="${Hud.MIN_OPACITY}" max="${Hud.MAX_OPACITY}" step="0.05"
        value="${s.opacity}" data-setting="opacity" data-widget="${escapeHtml(item.id)}">
      <output data-setting-out="opacity">${Math.round(s.opacity * 100)}%</output>
    </label>
    <label class="ingame-popover-row">Text and item size
      <input type="range" min="${Hud.MIN_SIZE_PCT}" max="${Hud.MAX_SIZE_PCT}" step="5"
        value="${s.sizePct}" data-setting="sizePct" data-widget="${escapeHtml(item.id)}">
      <output data-setting-out="sizePct">${s.sizePct}%</output>
    </label>
    <p class="ingame-popover-hint">Drag an edge or corner to resize this window.</p>
  </div>`;
}

function render() {
  if (!stage || !Hud) return;
  if (state.editor && stage.querySelector('.ingame-popover input:active')) return;
  const flight = window.FlightViews;
  const model = flight?.projection(state);
  const types = state.overlayConfig?.widgets;
  const active = (item) => !Array.isArray(types) || types.includes(item.type);
  const host = hostBox();
  state.layout = Hud.withDefaults(state.layout, host);
  const handles = ["nw", "ne", "sw", "se", "n", "s", "e", "w"];
  stage.innerHTML = state.layout.items.filter(active).map((item) => {
    const px = Hud.itemDisplayPixels(item, host);
    const opacity = Hud.itemOpacity(item, state.editor ? "interact" : "play");
    if (!state.editor && flight) {
      if (!state.attached || !state.settings.hudEnabled) return "";
      const body = itemInner(item, model);
      // review finding 5: an empty list stays hidden in play mode -
      // including a bound widget whose rail() returns nothing (no matches
      // or a zero row limit) and an unresolved view binding.
      if (!body || (item.type === "contacts" && !state.contacts.length)) return "";
      const cls = item.type === "contacts" ? "flight-main" : "flight-feed";
      const scale = Hud.widgetSizePct(item) / 100;
      return `<div class="${cls}" style="left:${px.x}px;top:${px.y}px;max-width:${px.width}px;max-height:${px.height}px;opacity:${opacity};--widget-scale:${scale}">${body}</div>`;
    }
    const chrome = state.editor
      ? `<button type="button" class="ingame-settings" data-settings="${escapeHtml(item.id)}" title="Widget settings">⚙</button>
         <button type="button" class="ingame-remove" data-remove="${escapeHtml(item.id)}" title="Remove">×</button>
         ${handles.map((h) => `<i class="ingame-handle" data-handle="${h}"></i>`).join("")}`
      : "";
    const scale = Hud.widgetSizePct(item) / 100;
    return `<section class="ingame-panel" data-overlay-chrome data-id="${escapeHtml(item.id)}" data-type="${escapeHtml(item.type)}"
      style="left:${px.x}px;top:${px.y}px;width:${px.width}px;height:${px.height}px;opacity:${opacity};--widget-scale:${scale}">
      ${chrome}
      ${state.editor ? widgetPopover(item) : ""}
      <div class="ingame-panel-body">${itemInner(item, model)}</div>
    </section>`;
  }).join("");
  // 0.1.138 (OPT-138-15): name tags live in their own layer so the widget
  // rebuild above never drops them; they are drawn at the detected name
  // position with the per-type settings, never interactive.
  if (flight && !state.editor) {
    if (state.attached && state.settings.hudEnabled) {
      // review finding 3: the fixed side stacks hang off the ORIGINAL
      // main contacts widget (legacy id "contacts") only. When it has been
      // removed they stay hidden, even when other contact widgets exist;
      // when it sits later in the item list it still anchors the stacks.
      const item = Hud.mainContactsItem ? Hud.mainContactsItem(state.layout) : null;
      // : bound views render inside their widget; the stacks only draw
      // the views not bound to a placed widget.
      if (item && active(item)) flight.stacks(stage, model, item, host, Hud.itemOpacity(item, "play"), state.layout);
      flight.labels(stage, state, model, host);
    }
  } else if (!flight) paintNames();
  // 0.1.138 (OPT-138-17): sample tags live in their own layer too. They
  // draw only in config mode (off in play: the layer is emptied) and use
  // the current shared model, so every overlayConfig:changed re-render
  // (render() is called from the onOverlayConfig subscription) shows the
  // change live. Sample data never leaves the renderer.
  paintSamples();
  paintWarnings();
}

// 0.1.138 (OPT-138-15): draw (or clear) the name tags inside #hud-stage.
// Skip rules live in name-tags.js (master off, type off, tag:false).
function paintNames() {
  if (!stage || !NameTags) return;
  // 0.1.139 (REP-139-35): config mode with no live tag payload draws the
  // sample reputation tags from fixtures (synthetic look preview). Play mode
  // only ever draws the reader's real payload.
  if (state.editor && !state.tagsActive && NameTagSamples) {
    const cfg = NameTagSamples.sampleConfig();
    NameTags.render(stage, { tags: NameTagSamples.sampleTags() }, cfg, hostBox());
    return;
  }
  NameTags.render(stage, state.tags, state.overlayConfig, hostBox());
}

// 0.1.138 (OPT-138-17): draw the four sample name tags in config mode and
// nothing in play mode (the layer is emptied, so no sample exists in the
// DOM during play). Samples never capture the mouse (pointer-events none
// layer) and are never sent to the server or stored.
function paintSamples() {
  if (!stage || !NameTagSamples) return;
  if (!state.editor) {
    const layer = stage.querySelector ? stage.querySelector("#hud-names-samples") : null;
    if (layer) layer.innerHTML = "";
    return;
  }
  const buildInfo = NameTagInfo && typeof NameTagInfo.buildInfo === "function"
    ? NameTagInfo.buildInfo
    : null;
  NameTagSamples.paintSamples(stage, state.overlayConfig, hostBox(), buildInfo);
}

// TEL-138-06 (): survival/ship warning toasts. Painted outside the
// widget stage so the layout render never wipes them; click-through always
// (pointer-events none in CSS). Telemetry off (null snapshot) hides them.
function paintWarnings() {
  if (!warningsEl || !window.SentryWarningToasts) return;
  const enabled = Boolean(state.settings && state.settings.gameTelemetryEnabled);
  const shown = window.SentryWarningToasts.update(warningsEl, state.warnings, enabled, Date.now());
  warningsEl.hidden = !shown.length;
}

function isEditorChrome(el) {
  if (!el || !el.closest) return false;
  // 0.1.138 (OPT-138-03): anything inside [data-overlay-chrome] counts as
  // chrome, so future config-mode surfaces (the Overlay Configuration
  // window, name-tag previews) are clickable without a new selector list.
  return Boolean(el.closest("[data-overlay-chrome], .ingame-panel, .ingame-config-window, .ingame-handle, .ingame-remove, .ingame-settings, .ingame-popover, button"));
}

function syncEditorMouse(event) {
  if (!native || typeof native.setIgnoreMouseEvents !== "function") return;
  if (!state.editor) return;
  if (state.drag) {
    native.setIgnoreMouseEvents(false);
    return;
  }
  const overChrome = isEditorChrome(event && event.target);
  native.setIgnoreMouseEvents(!overChrome, { forward: true });
}

function onPointerDown(event) {
  if (!state.editor) return;
  // Popover controls never start a drag and never move the panel.
  const close = event.target.closest("[data-popover-close]");
  if (close) {
    event.preventDefault();
    state.popover = null;
    render();
    return;
  }
  if (event.target.closest(".ingame-popover")) return;
  const settingsBtn = event.target.closest("[data-settings]");
  if (settingsBtn) {
    event.preventDefault();
    const id = settingsBtn.getAttribute("data-settings");
    state.popover = state.popover === id ? null : id;
    render();
    return;
  }
  const remove = event.target.closest("[data-remove]");
  if (remove) {
    event.preventDefault();
    const item = state.layout.items.find((i) => i.id === remove.getAttribute("data-remove"));
    if (!item) return;
    if (native?.patchOverlayConfig && item.type !== "contacts") {
      // Feed and any future single-instance types keep the old behavior:
      // removing the widget clears the type from the shared widget list so
      // the control panel's Add/Remove buttons stay in sync.
      const current = state.overlayConfig?.widgets || state.layout.items.map((i) => i.type);
      const widgets = current.filter((type) => type !== item.type);
      native.patchOverlayConfig({ overlayConfig: { widgets } }).then(() => removeType(item.type)).catch(() => render());
      return;
    }
    // : a contact widget is removed by its own id only; other contact
    // widgets (possibly bound to other views) stay on the layout. Review
    // finding 7: when this was the LAST contacts widget, the shared widget
    // list loses "contacts" too, so the control panel and the saved layout
    // never disagree.
    state.layout = Hud.removeItem(state.layout, item.id);
    const stillThere = state.layout.items.some((row) => row.type === "contacts");
    if (!stillThere && native?.patchOverlayConfig) {
      const current = state.overlayConfig?.widgets || state.layout.items.map((i) => i.type);
      if (current.includes("contacts")) {
        const widgets = current.filter((type) => type !== "contacts");
        persistLayout({ structural: true });
        native.patchOverlayConfig({ overlayConfig: { widgets } }).catch(() => { /* panel sync only */ });
        render();
        return;
      }
    }
    persistLayout({ structural: true });
    render();
    return;
  }
  const panel = event.target.closest(".ingame-panel");
  if (!panel) return;
  const id = panel.getAttribute("data-id");
  const item = state.layout.items.find((row) => row.id === id);
  if (!item) return;
  const handle = event.target.closest("[data-handle]");
  // Store the stored base box (100% size) as the drag origin; the displayed
  // (size-scaled) box is derived from it and is never the drag origin.
  state.drag = {
    id,
    handle: handle ? handle.getAttribute("data-handle") : "move",
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    origin: Hud.itemToPixels(item, hostBox()),
  };
  // Pointer capture keeps the drag/resize alive even if the pointer leaves
  // the window or crosses over other chrome mid-gesture.
  if (typeof event.target.setPointerCapture === "function") {
    try { event.target.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  }
  event.preventDefault();
}

function onPointerMove(event) {
  if (!state.drag) return;
  if (state.drag.pointerId != null && event.pointerId != null && event.pointerId !== state.drag.pointerId) return;
  const dx = event.clientX - state.drag.startX;
  const dy = event.clientY - state.drag.startY;
  const d = state.drag;
  if (d.handle === "move") {
    // Plain move: only the stored position changes. The pointer delta is
    // cumulative from the gesture start, so it is applied to the stored drag
    // origin (the base box captured at pointerdown) and never to the current
    // stored position: adding it to the current position would compound on
    // every pointermove and run the widget ahead of the pointer. The stored
    // base size is never rewritten from the displayed box.
    const o = d.origin;
    state.layout = Hud.moveItem(state.layout, d.id, {
      x: o.x + dx,
      y: o.y + dy,
      width: o.width,
      height: o.height,
    }, hostBox());
    render();
    return;
  }
  // Handle resize: the pointer delta is a displayed-pixel delta; undo the
  // size scale so the stored base box follows the pointer without baking the
  // display scale into the stored box. Size stays only in settings.sizePct.
  const item = state.layout.items.find((row) => row.id === d.id);
  if (!item) return;
  const pct = Hud.widgetSizePct(item) / 100;
  const o = d.origin;
  let next = { x: o.x, y: o.y, width: o.width, height: o.height };
  const h = d.handle;
  if (h.includes("e")) next.width = o.width + dx / pct;
  if (h.includes("s")) next.height = o.height + dy / pct;
  if (h.includes("w")) {
    next.x = o.x + dx / pct;
    next.width = o.width - dx / pct;
  }
  if (h.includes("n")) {
    next.y = o.y + dy / pct;
    next.height = o.height - dy / pct;
  }
  state.layout = Hud.moveItem(state.layout, d.id, next, hostBox());
  render();
}

function onPointerUp(event) {
  if (!state.drag) return;
  if (state.drag.pointerId != null && event && event.pointerId != null && event.pointerId !== state.drag.pointerId) return;
  state.drag = null;
  persistLayout();
}

function onWidgetSetting(event) {
  if (!state.editor) return;
  const input = event.target.closest("[data-setting]");
  if (!input) return;
  const key = input.getAttribute("data-setting");
  const id = input.getAttribute("data-widget");
  const value = Number(input.value);
  if (!Number.isFinite(value)) return;
  state.layout = Hud.setWidgetSettings(state.layout, id, { [key]: value });
  // Update the panel and the output label in place. A full re-render would
  // rewrite the stage markup and destroy the range input mid-drag, so it must
  // not run while a slider is being dragged (input events); the popover and
  // its slider element stay alive.
  const panel = stage.querySelector(`.ingame-panel[data-id="${id}"]`);
  const item = state.layout.items.find((row) => row.id === id);
  if (panel && item) {
    const px = Hud.itemDisplayPixels(item, hostBox());
    panel.style.left = `${px.x}px`;
    panel.style.top = `${px.y}px`;
    panel.style.width = `${px.width}px`;
    panel.style.height = `${px.height}px`;
    panel.style.opacity = String(Hud.itemOpacity(item, state.editor ? "interact" : "play"));
    panel.style.setProperty("--widget-scale", String(Hud.widgetSizePct(item) / 100));
  }
  const out = stage.querySelector(`[data-setting-out="${key}"][data-widget="${id}"]`) ||
    document.querySelector(`[data-setting-out="${key}"]`);
  if (out) out.textContent = key === "opacity" ? `${Math.round(value * 100)}%` : `${Math.round(value)}%`;
  // Preview immediately and save with the layout.
  persistLayout();
}

function addType(type, opts) {
  // (multiple contact lists 1/4): contacts may be placed more than
  // once; Hud.addItem refuses the second feed but accepts extra contact
  // widgets, optionally bound to a saved view (opts.viewId). Adding is a
  // structural change: the widget set syncs to every known monitor key.
  state.layout = Hud.addItem(state.layout, type, hostBox(), opts);
  persistLayout({ structural: true });
  render();
}

// review finding 2: convert one legacy side view into an independent
// contact widget. The converted widget renders the view through the normal
// bound-widget path; the fixed left/right stacks stop drawing that view
// (flight-views.boundViewIds), so it renders exactly once. Conversion is a
// structural change and syncs to every known monitor key. Returns true when
// the layout gained the widget, false when the view is unknown, invalid or
// already converted on this layout.
function convertViewToWidget(viewId) {
  const result = Hud.convertViewToWidget(state.layout, viewId, hostBox());
  if (!result) return false;
  state.layout = result.layout;
  persistLayout({ structural: true });
  render();
  return true;
}

// 0.1.138 (ticket 1084): the panel's widget Remove mirrors the old
// catalog remove button (same layout path as the per-widget × button).
// For a type that may appear more than once (contacts, ) remove the
// first placed widget only; the rest stay until their own × is used.
// Review finding 7: removing the LAST contacts widget also drops "contacts"
// from the shared widget list so the control panel stays in sync.
function removeType(type) {
  const item = (state.layout.items || []).find((row) => row.type === type || row.id === type);
  if (!item) return;
  state.layout = Hud.removeItem(state.layout, item.id);
  const stillThere = state.layout.items.some((row) => row.type === type);
  if (!stillThere && type === "contacts" && native?.patchOverlayConfig) {
    const current = state.overlayConfig?.widgets || state.layout.items.map((i) => i.type);
    if (current.includes("contacts")) {
      const widgets = current.filter((widget) => widget !== "contacts");
      persistLayout({ structural: true });
      native.patchOverlayConfig({ overlayConfig: { widgets } }).catch(() => { /* panel sync only */ });
      render();
      return;
    }
  }
  persistLayout({ structural: true });
  render();
}

async function pullFeed() {
  if (!native || !window.SentryApi || typeof SentryApi.globalFeed !== "function") return;
  if (!SentryApi.isSignedIn || !SentryApi.isSignedIn()) return;
  try {
    const generation = state.generation;
    const data = await SentryApi.globalFeed({ limit: 12, offset: 0 });
    if (generation !== state.generation || !state.settings.signedIn) return;
    const incoming = (data && data.events) || [];
    if (Feed && Feed.mergeFront) {
      const merged = Feed.mergeFront(state.feed, incoming);
      state.feed = merged.events.slice(0, 24);
    } else {
      state.feed = incoming.slice(0, 24);
    }
    render();
  } catch {
    /* keep last */
  }
}

function applyContacts(list) {
  state.contacts = Array.isArray(list) ? list : [];
  render();
}

function applyOverlayView(view) {
  if (!view?.config) return;
  const before = state.overlayConfig?.widgets;
  state.overlayConfig = view.config;
  state.panelView = view;
  if (typeof view.hudEnabled === "boolean") state.settings.hudEnabled = view.hudEnabled;
  if (view.hudFeedTtlMs) state.settings.hudFeedTtlMs = view.hudFeedTtlMs;
  // Options can add widgets without opening the game editor. Reconcile
  // changes only, so an intentionally empty saved resolution stays empty.
  if (before) {
    for (const type of view.config.widgets || []) {
      if (!before.includes(type)) addType(type);
    }
  }
  paintConfigWindow();
  render();
}

async function bootNative() {
  state.settings = await native.getSettings();
  if (window.SentryApi && SentryApi.applySettings) window.SentryApi.applySettings(state.settings);
  if (native.hudLayoutState) {
    try {
      const book = await native.hudLayoutState();
      if (book && book.byKey) state.layoutBook = book.byKey;
      if (book && book.key) state.layoutKey = String(book.key);
    } catch { /* book unavailable: single-layout fallback below */ }
  }
  if (!state.layoutKey) state.layoutKey = "";
  state.layout = layoutForCurrentKey();
  if (native.listContacts) {
    try { state.contacts = await native.listContacts(); } catch { state.contacts = []; }
  }
  if (native.onContacts) native.onContacts(applyContacts);
  native.onContactDetails?.((rows) => {
    state.details = new Map(state.settings.signedIn && Array.isArray(rows)
      ? rows.map((row) => [String(row.handle).toLowerCase(), row]) : []);
    render();
  });
  if (native.onSettings) {
    native.onSettings((next) => {
      if (!next.signedIn && state.settings.signedIn) {
        state.generation++;
        state.details.clear();
        state.feed = [];
        state.seenAt = {};
      }
      if (!next.signedIn || !next.scannerEnabled || !next.hudEnabled) state.tags = { tags: [] };
      state.settings = next;
      if (window.SentryApi && SentryApi.applySettings) window.SentryApi.applySettings(next);
      // The book is the layout source when it is available; a settings
      // broadcast never carries keyed layouts (main.js strips them), so the
      // fractional layout is only the no-book fallback here.
      if (!state.layoutBook) state.layout = Hud.withDefaults(next.hudLayout, hostBox());
      // TEL-138-06 (): the settings payload carries the warning
      // snapshot; telemetry off (null) hides the layer.
      if (next.gameTelemetryWarningState !== undefined) {
        state.warnings = next.gameTelemetryWarningState;
      }
      render();
    });
  }
  if (native.onHudLayoutByKeyEvent) {
    native.onHudLayoutByKeyEvent((payload) => {
      if (payload && payload.byKey) state.layoutBook = payload.byKey;
    });
  }
  if (native.onHudTags) {
    // 0.1.138 (OPT-138-15): the reader sends tag payloads here; the overlay
    // draws them itself. Tags disappear when the overlay is disabled or the
    // game window is lost (render clears them with the same host rules).
    native.onHudTags((payload) => {
      state.detectedAt = Date.now();
      state.tags = (payload && typeof payload === "object" && Array.isArray(payload.tags))
        ? payload
        : { tags: [] };
      state.tagsActive = true; // a live payload exists: never show samples
      render();
    });
  }
  if (native.getOverlayConfig) {
    native.getOverlayConfig().then((view) => {
      applyOverlayView(view);
    }).catch(() => { /* config unavailable: no tags drawn */ });
  }
  if (native.onOverlayConfig) {
    native.onOverlayConfig((view) => {
      applyOverlayView(view);
    });
  }
  if (native.onHudState) {
    native.onHudState((payload) => {
      state.editor = Boolean(payload && (payload.configMode != null ? payload.configMode : payload.editor));
      state.attached = Boolean(payload && (payload.attached || payload.fallback));
      if (!state.attached) state.tags = { tags: [] };
      if (payload && payload.bounds) state.bounds = payload.bounds;
      // 0.1.137 (ticket 1008): a new game-window resolution means a new
      // layout key. Restore that key's layout (or start fresh for it);
      // switching between known resolutions must never clobber another.
      // The key only changes while attached: a detached/minimized window
      // (or a host window rescale) must not throw away the arrangement.
      const nextKey = (payload && payload.attached && payload.layoutKey != null)
        ? String(payload.layoutKey)
        : state.layoutKey;
      if (nextKey !== state.layoutKey) {
        state.layoutKey = nextKey;
        state.layout = layoutForCurrentKey();
      }
      applyMode();
      render();
    });
  }
  if (native.hudState) {
    try {
      const payload = await native.hudState();
      state.editor = Boolean(payload && (payload.configMode != null ? payload.configMode : payload.editor));
      state.attached = Boolean(payload && (payload.attached || payload.fallback));
      if (!state.attached) state.tags = { tags: [] };
      if (payload && payload.bounds) state.bounds = payload.bounds;
      const nextKey = (payload && payload.attached && payload.layoutKey != null)
        ? String(payload.layoutKey)
        : state.layoutKey;
      if (nextKey !== state.layoutKey) {
        state.layoutKey = nextKey;
        state.layout = layoutForCurrentKey();
      }
    } catch { /* ignore */ }
  }
  // TEL-138-06 (): warning pop-ups follow the live channel; a repaint
  // timer expires toasts between pushes (the settings payload also carries
  // a snapshot, handled in the onSettings path above).
  if (native.onGameTelemetryWarnings) {
    native.onGameTelemetryWarnings((payload) => {
      state.warnings = payload && payload.gameTelemetryWarnings ? payload.gameTelemetryWarnings : null;
      paintWarnings();
    });
  }
  if (native.getGameTelemetryWarnings) {
    try {
      const snap = await native.getGameTelemetryWarnings();
      state.warnings = snap && snap.gameTelemetryWarnings ? snap.gameTelemetryWarnings : null;
    } catch { /* ignore */ }
  }
  if (!state.warningsRepaintTimer) {
    state.warningsRepaintTimer = setInterval(() => { try { paintWarnings(); } catch { /* ignore */ } }, 1000);
  }
  applyMode();
  render();
  pullFeed();
  state.feedTimer = setInterval(pullFeed, 4000);
  setInterval(() => { if (!state.editor && state.attached) render(); }, 1000);
}

function bootDemo() {
  state.editor = true;
  state.attached = false;
  applyMode();
  render();
}

function bind() {
  // 0.1.138 (ticket 1084): the Overlay Configuration window's Done button
  // leaves config mode through the config-mode channel (Esc and the hotkey
  // do the same).
  document.getElementById("hud-done")?.addEventListener("click", () => {
    if (native && native.setConfigMode) native.setConfigMode(false);
    else if (native && native.setHudEditor) native.setHudEditor(false);
    else {
      state.editor = !state.editor;
      applyMode();
      render();
    }
  });
  // Drag the config window by its header; the position is stored once on
  // drop (see onConfigWindowPointerUp). Clicks inside the window are
  // chrome: they never start a widget drag and capture the mouse.
  if (configWindowHead) configWindowHead.addEventListener("pointerdown", onConfigWindowPointerDown);
  window.addEventListener("pointermove", (event) => {
    syncEditorMouse(event);
    onConfigWindowPointerMove(event);
    onPointerMove(event);
  });
  window.addEventListener("pointerup", (event) => {
    onConfigWindowPointerUp(event);
    onPointerUp(event);
  });
  stage.addEventListener("pointerdown", onPointerDown);
  stage.addEventListener("input", onWidgetSetting);
  // 0.1.137 (ticket 1005): Esc leaves config mode (click-through play mode).
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !state.editor) return;
    if (native && native.setConfigMode) native.setConfigMode(false);
    else if (native && native.setHudEditor) native.setHudEditor(false);
    else {
      state.editor = false;
      applyMode();
      render();
    }
  });

  window.addEventListener("pointerover", syncEditorMouse);
  window.addEventListener("resize", () => {
    state.bounds = { width: window.innerWidth, height: window.innerHeight };
    render();
  });
}

bind();
if (native) bootNative();
else bootDemo();
