// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * In-game HUD layout + intel toast TTL. Electron-free for node unit tests.
 * Positions are fractions of the game (HUD host) rect so they survive
 * resolution and aspect-ratio changes.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HudLayout = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const TYPES = ["contacts", "feed"];
  const GRID_PX = 8;
  const MIN_FRAC = 0.06;
  const MAX_FRAC = 1;
  const DEFAULT_FEED_TTL_MS = 3 * 60 * 1000;
  const FADE_PORTION = 0.3;
  const PLAY_OPACITY_FACTOR = 1;
  // 0.1.138 (ticket 1077): config mode raises the widget opacity by 20%
  // relative (x1.2, capped at MAX_OPACITY), not the old 0.92/0.6 (~1.53).
  const EDIT_OPACITY_FACTOR = 1.2;
  // Per-widget settings (ticket 1007). Opacity is a 0..1 fraction like the
  // rest of the layout; size is a percent multiplier around the item's base
  // fraction box (100 = the placed box, snapped to the 8 px grid).
  const DEFAULT_OPACITY = 0.6;
  const MIN_OPACITY = 0.1;
  const MAX_OPACITY = 1;
  const MIN_SIZE_PCT = 50;
  const MAX_SIZE_PCT = 200;
  const OPACITY_STEPS = 20; // 0.05 slider steps
  // (multiple contact lists 1/4): a layout may hold more than one
  // contact widget (each optionally bound to a saved view). The cap matches
  // the saved-view limit (contact-views.js keeps up to 32 views): a saved
  // layout never silently discards a widget the user placed, while a corrupt
  // or hand-edited settings file still stays bounded.
  const MAX_CONTACT_ITEMS = 32;
  // The legacy default main contacts widget id. A layout that still holds
  // this item owns the original main contact list: its position, size,
  // opacity, text size, grouping and content. Its optional custom name
  // ( review finding 4) travels with the item through normalize,
  // serialize, move and settings edits.
  const MAIN_CONTACTS_ID = "contacts";
  // review finding 6: a contacts widget whose requested viewId could
  // not be honored (invalid characters, or the view is already bound to
  // another widget) is marked viewState "unresolved" so the renderer draws
  // an empty list with a warning instead of failing open to the main list.
  const VIEW_STATE_UNBOUND = "";
  const VIEW_STATE_BOUND = "bound";
  const VIEW_STATE_UNRESOLVED = "unresolved";
  // The legacy main contacts widget may carry a custom display name; the
  // length cap matches the saved-view name cap.
  const MAX_CUSTOM_NAME = 64;

  const DEFAULT_ITEMS = [
    { id: "contacts", type: "contacts", x: 0.012, y: 0.07, w: 0.18, h: 0.32 },
    { id: "feed", type: "feed", x: 0.78, y: 0.07, w: 0.20, h: 0.38 },
  ];

  function clamp01(n, fallback) {
    const v = Number(n);
    if (!Number.isFinite(v)) return fallback;
    return Math.min(MAX_FRAC, Math.max(0, v));
  }

  function clampSize(n, fallback, maxFrac) {
    const v = Number(n);
    if (!Number.isFinite(v)) return fallback;
    return Math.min(maxFrac, Math.max(MIN_FRAC, v));
  }

  function clampOpacity(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return DEFAULT_OPACITY;
    return Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, v));
  }

  function clampSizePct(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return 100;
    return Math.min(MAX_SIZE_PCT, Math.max(MIN_SIZE_PCT, Math.round(v)));
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    return { opacity: clampOpacity(src.opacity), sizePct: clampSizePct(src.sizePct) };
  }

  function normalizeItem(raw, index) {
    if (!raw || typeof raw !== "object") return null;
    const type = TYPES.includes(raw.type) ? raw.type : "";
    if (!type) return null;
    const fallback = DEFAULT_ITEMS.find((item) => item.type === type) || DEFAULT_ITEMS[0];
    // The stored box is the base box at 100% size. A widget whose size
    // setting is below 100% may legitimately store a base box larger than the
    // host (its displayed box is base * sizePct/100, kept inside the host by
    // itemDisplayPixels), so the size ceiling is host / pct (at most 2x the
    // host at the 50% minimum). Position stays a 0..1 fraction.
    const settings = normalizeSettings(raw.settings);
    const sizeMax = Math.max(MAX_FRAC, 1 / (settings.sizePct / 100));
    let x = clamp01(raw.x, fallback.x);
    let y = clamp01(raw.y, fallback.y);
    const w = clampSize(raw.w, fallback.w, sizeMax);
    const h = clampSize(raw.h, fallback.h, sizeMax);
    // The base box may not spill past the far host edge; the display-side
    // clamp keeps the drawn box inside the host on every edge.
    if (x + w > sizeMax) x = Math.max(0, sizeMax - w);
    if (y + h > sizeMax) y = Math.max(0, sizeMax - h);
    const id = String(raw.id || type || `item-${index}`).slice(0, 64);
    // (multiple contact lists 1/4): extra contact widgets bind to a
    // saved workspace view (contactWorkspace.views) through viewId. The id
    // must match the view id character rules and stay unique per layout;
    // normalizeLayout re-checks both after id dedup. Feed items never
    // carry a viewId, so it is only ever read from contacts rows.
    // An invalid or non-string viewId is not dropped silently: it marks the
    // widget unresolved ( review finding 6) so it never fails open to
    // the main list. normalizeLayout re-checks duplicates and viewState.
    let viewId = "";
    let viewState = VIEW_STATE_UNBOUND;
    if (type === "contacts") {
      // A stored "bound" marker is only kept when a viewId is present; a
      // bare bound marker without an id is not a valid state and normalizes
      // back to unbound.
      if (typeof raw.viewId === "string" && raw.viewId.trim()) {
        const v = raw.viewId.trim();
        if (/^[a-z0-9_-]{1,64}$/i.test(v)) {
          viewId = v.slice(0, 64);
          viewState = VIEW_STATE_BOUND;
        } else viewState = VIEW_STATE_UNRESOLVED;
      } else if (raw.viewState === VIEW_STATE_UNRESOLVED) {
        // serializeLayout persists an unresolved binding as
        // { viewId: null, viewState: "unresolved" }; keep the marker across
        // the round trip so the warning never becomes a main list.
        viewState = VIEW_STATE_UNRESOLVED;
      }
    }
    // review finding 4: the original main contacts widget (legacy id
    // "contacts") may carry an optional custom name. It is only meaningful
    // on that widget; other widgets keep their saved-view name.
    let name = "";
    if (type === "contacts" && id === MAIN_CONTACTS_ID && typeof raw.name === "string") {
      name = raw.name.trim().slice(0, MAX_CUSTOM_NAME);
    }
    return { id, type, viewId, viewState, name, x, y, w, h, settings };
  }

  function defaultLayout(host) {
    return {
      host: hostRect(host),
      items: DEFAULT_ITEMS.map((item) => ({ ...item })),
    };
  }

  function hostRect(host) {
    const width = Math.max(1, Math.round(Number(host && host.width) || 1920));
    const height = Math.max(1, Math.round(Number(host && host.height) || 1080));
    return { width, height, aspect: width / height };
  }

  function normalizeLayout(raw, host) {
    const src = raw && typeof raw === "object" ? raw : {};
    const items = [];
    // (multiple contact lists 1/4): the intel feed stays limited to one
    // widget; contact widgets are independent and may repeat, each with its
    // own unique id (the migration keeps the legacy "contacts" id intact).
    const SINGLE_TYPES = new Set(["feed"]);
    const seenType = new Set();
    const seenViewId = new Set();
    const seenId = new Set();
    let contactCount = 0;
    const list = Array.isArray(src.items) ? src.items : [];
    list.forEach((row, index) => {
      const item = normalizeItem(row, index);
      if (!item) return;
      if (SINGLE_TYPES.has(item.type) && seenType.has(item.type)) return;
      // review finding 8: the cap matches the saved-view limit (32),
      // so a saved layout never silently drops a placed widget.
      if (item.type === "contacts" && ++contactCount > MAX_CONTACT_ITEMS) return;
      let id = item.id;
      if (seenId.has(id)) id = `${item.type}-${index}`;
      // review finding 6: a viewId binds one widget to one saved view.
      // If the id-dedup suffix above or an earlier row already took this
      // viewId, the widget is marked unresolved (renders empty with a
      // warning) instead of silently rendering the main list.
      if (item.viewId) {
        if (seenViewId.has(item.viewId)) {
          item.viewId = "";
          item.viewState = VIEW_STATE_UNRESOLVED;
        } else seenViewId.add(item.viewId);
      }
      seenType.add(item.type);
      seenId.add(id);
      items.push({ ...item, id });
    });
    const layout = {
      host: hostRect(host || src.host),
      items,
    };
    return layout;
  }

  function withDefaults(raw, host) {
    if (!raw || !Array.isArray(raw.items)) return defaultLayout(host || (raw && raw.host));
    return normalizeLayout(raw, host);
  }

  function serializeLayout(layout) {
    const next = normalizeLayout(layout);
    return {
      host: next.host,
      items: next.items.map((item) => ({
        id: item.id,
        type: item.type,
        // Only contact widgets carry a view binding (serialize is stable):
        // an unresolved binding round-trips too, so the warning survives a
        // save/reload instead of silently becoming a main-list widget.
        ...(item.type === "contacts" && (item.viewId || item.viewState === VIEW_STATE_UNRESOLVED)
          ? {
            viewId: item.viewId || null,
            ...(item.viewState === VIEW_STATE_UNRESOLVED ? { viewState: VIEW_STATE_UNRESOLVED } : {}),
          }
          : {}),
        // Only the main contacts widget may carry a custom name, and only
        // when it is set (serialize is stable for legacy layouts).
        ...(item.type === "contacts" && item.id === MAIN_CONTACTS_ID && item.name
          ? { name: item.name } : {}),
        x: Number(item.x.toFixed(4)),
        y: Number(item.y.toFixed(4)),
        w: Number(item.w.toFixed(4)),
        h: Number(item.h.toFixed(4)),
        settings: normalizeSettings(item.settings),
      })),
    };
  }

  function snapPx(px, grid) {
    const g = Math.max(1, Number(grid) || GRID_PX);
    return Math.round(Number(px) / g) * g || 0; // || 0 normalizes -0
  }

  function itemToPixels(item, host) {
    const box = hostRect(host);
    // The base may exceed the host (a widget at 50% can store a base up to
    // twice the host; its displayed box is scaled back inside the host by
    // itemDisplayPixels), so only the position is host-clamped here.
    const x = snapPx(item.x * box.width);
    const y = snapPx(item.y * box.height);
    const w = Math.max(snapPx(MIN_FRAC * box.width), snapPx(item.w * box.width));
    const h = Math.max(snapPx(MIN_FRAC * box.height), snapPx(item.h * box.height));
    return {
      x: Math.max(0, x),
      y: Math.max(0, y),
      width: w,
      height: h,
    };
  }

  function pixelsToItem(type, px, host, id, srcItem) {
    const box = hostRect(host);
    const width = Math.max(1, box.width);
    const height = Math.max(1, box.height);
    return normalizeItem({
      id: id || type,
      type,
      x: px.x / width,
      y: px.y / height,
      w: px.width / width,
      h: px.height / height,
      // Carry the source settings so the size-aware ceiling (host / pct)
      // matches the box moveItem just capped; moveItem re-applies the saved
      // settings afterwards anyway.
      settings: srcItem && srcItem.settings,
    }, 0);
  }

  // : addItem keeps the same-type refusal for every type except
  // contacts. opts.viewId binds a contact widget to a saved workspace view
  // (view id rules, same as normalizeItem). The new widget keeps the saved
  // box and gets a fresh unique id so it never collides with the legacy
  // "contacts" item; callers pass an id hint for a nicer id.
  // review findings 6/8: adding an unbound contacts widget is refused
  // once the layout already has one (the legacy "contacts" item or an
  // earlier unbound widget) - the existing Add Contacts action must never
  // create duplicate main lists. A requested viewId that is invalid marks
  // the widget unresolved instead of silently adding another unbound main
  // list; a viewId already bound elsewhere is refused outright. The cap
  // matches the saved-view limit.
  function addItem(layout, type, host, opts) {
    const next = normalizeLayout(layout, host);
    const o = opts && typeof opts === "object" ? opts : {};
    const repeatable = type === "contacts";
    if (!repeatable && next.items.some((item) => item.type === type)) return next;
    const preset = DEFAULT_ITEMS.find((item) => item.type === type);
    if (!preset) return next;
    // review round 3 (minor): re-adding a single-instance type keeps
    // its legacy preset id (remove then Add Intel feed must restore the
    // "feed" item, not mint a suffixed variant). Repeatable types never
    // reuse the preset id: the legacy "contacts" id is the main widget's
    // anchor and must stay unique.
    let id = repeatable ? String(o.id || "").slice(0, 64) : preset.id;
    // Increment the counter inside the loop: a fixed candidate (e.g. the
    // same length-based suffix twice) would otherwise spin forever when the
    // hint id already exists.
    let n = next.items.length + 1;
    while (!id || next.items.some((row) => row.id === id)) {
      id = `${type}-${n++}`;
    }
    const added = {
      ...preset,
      id,
      viewId: "",
      viewState: VIEW_STATE_UNBOUND,
      name: "",
      settings: { opacity: DEFAULT_OPACITY, sizePct: 100 },
    };
    if (repeatable) {
      const existing = next.items.filter((row) => row.type === "contacts");
      const raw = typeof o.viewId === "string" ? o.viewId.trim() : "";
      const valid = /^[a-z0-9_-]{1,64}$/i.test(raw);
      if (raw && valid) {
        if (existing.some((row) => row.viewId === raw)) return next;
        added.viewId = raw.slice(0, 64);
        added.viewState = VIEW_STATE_BOUND;
      } else if (raw && !valid) {
        // A requested but malformed view id: keep the widget, marked so the
        // renderer warns instead of showing the main list.
        added.viewState = VIEW_STATE_UNRESOLVED;
      } else if (existing.length >= MAX_CONTACT_ITEMS) {
        // Refuse: the saved-view cap is reached.
        return next;
      } else if (existing.length) {
        // Refuse: the layout already holds a contacts widget, so an unbound
        // add would create a duplicate main list (review finding 6). The
        // main list is addable only when the layout holds no contacts
        // widget at all; bound/unresolved widgets never draw it, but they
        // still count - the management UI (ticket 2) is the only route that
        // can rearrange this.
        return next;
      }
    }
    next.items.push(added);
    return next;
  }

  function removeItem(layout, id) {
    const next = normalizeLayout(layout);
    // : remove exactly one widget. An id match wins (the per-widget x
    // button passes the item id); otherwise the first item whose id or type
    // matches is dropped (the legacy removeType path). Contact widgets may
    // repeat now, so a type match must never take out every widget of that
    // type at once.
    const idx = next.items.findIndex((item) => item.id === id);
    const drop = idx >= 0 ? idx : next.items.findIndex((item) => item.id === id || item.type === id);
    if (drop >= 0) next.items = next.items.filter((_, i) => i !== drop);
    return next;
  }

  function clampBoxPx(px, box, fallback) {
    const bounds = hostRect(box);
    const cur = fallback || {};
    const rawWidth = Math.max(GRID_PX, Number(px && px.width) || Number(cur.width) || 0);
    const rawHeight = Math.max(GRID_PX, Number(px && px.height) || Number(cur.height) || 0);
    // Snap first, then clamp: the panel always lands on the 8 px grid and
    // never spills past the host edge.
    const width = Math.min(bounds.width, snapPx(rawWidth));
    const height = Math.min(bounds.height, snapPx(rawHeight));
    const rawX = Number(px && px.x);
    const rawY = Number(px && px.y);
    const x = Math.max(0, Math.min(bounds.width - width, snapPx(Number.isFinite(rawX) ? rawX : (cur.x || 0))));
    const y = Math.max(0, Math.min(bounds.height - height, snapPx(Number.isFinite(rawY) ? rawY : (cur.y || 0))));
    return { x, y, width, height };
  }

  function moveItem(layout, id, px, host) {
    const next = normalizeLayout(layout, host);
    const item = next.items.find((row) => row.id === id);
    if (!item) return next;
    // The stored box is the base box at 100% size. moveItem only edits that
    // stored base box; the displayed box (base scaled by sizePct around the
    // center) is derived from it by itemDisplayPixels and is never written
    // back here, so a drag on a scaled widget cannot bake the display scale
    // into the stored box.
    const current = itemToPixels(item, next.host);
    const pct = widgetSizePct(item) / 100;
    const bounds = hostRect(host || next.host);
    // px is the new base box the caller computed from the drag origin: the
    // renderer measures pointer deltas cumulatively from the gesture start
    // and applies them to the origin box captured at pointerdown (never to
    // the current stored position, which would compound across pointermove
    // events), then passes the resulting absolute base box here.
    const nextPx = {
      x: Number.isFinite(Number(px && px.x)) ? Number(px.x) : current.x,
      y: Number.isFinite(Number(px && px.y)) ? Number(px.y) : current.y,
      width: Number(px && px.width) || current.width,
      height: Number(px && px.height) || current.height,
    };
    // Snap the base box onto the grid, then cap the base so the displayed
    // box (base * pct) still fits the host: the cap is bounds / pct, NOT
    // bounds * pct (the displayed box is base * pct, so base * pct <= bounds
    // means base <= bounds / pct). A 50% widget may therefore resize to a
    // displayed box as wide as the host; a 150% widget never stores a base
    // wider than host / 1.5. The cap is floored onto the grid so the stored
    // base stays on-grid without overshooting.
    nextPx.width = Math.max(GRID_PX, snapPx(nextPx.width));
    nextPx.height = Math.max(GRID_PX, snapPx(nextPx.height));
    const maxWidth = Math.max(GRID_PX, Math.floor(bounds.width / pct / GRID_PX) * GRID_PX);
    const maxHeight = Math.max(GRID_PX, Math.floor(bounds.height / pct / GRID_PX) * GRID_PX);
    nextPx.width = Math.min(maxWidth, nextPx.width);
    nextPx.height = Math.min(maxHeight, nextPx.height);
    // Keep the base position on the grid. The base box may legitimately be
    // larger than the host (a 50% widget stores a base up to twice the host,
    // its displayed box scaled back inside the host), so the position is only
    // kept non-negative here; itemDisplayPixels does the display-side clamp.
    nextPx.x = Math.max(0, snapPx(nextPx.x));
    nextPx.y = Math.max(0, snapPx(nextPx.y));
    const moved = pixelsToItem(item.type, nextPx, bounds, item.id, item);
    // Drag/resize edits the box only; per-widget settings, the view
    // binding and the main widget's custom name survive.
    next.items = next.items.map((row) => (row.id === id
      ? {
        ...moved,
        settings: item.settings,
        viewId: item.viewId || "",
        viewState: item.viewState || VIEW_STATE_UNBOUND,
        name: item.name || "",
      }
      : row));
    return next;
  }

  // Per-widget settings read/write (ticket 1007). itemOpacity applies the
  // saved opacity with the mode factor: play shows the configured lower
  // opacity, interact may raise it for editing without forgetting the saved
  // value. factorMode only ever multiplies upward toward MAX_OPACITY.
  function widgetSettings(item) {
    return normalizeSettings(item && item.settings);
  }

  function setWidgetSettings(layout, id, patch) {
    const next = normalizeLayout(layout);
    const src = patch && typeof patch === "object" ? patch : {};
    const hasOpacity = src.opacity != null && Number.isFinite(Number(src.opacity));
    const hasSize = src.sizePct != null && Number.isFinite(Number(src.sizePct));
    next.items = next.items.map((row) => {
      if (row.id !== id) return row;
      const cur = normalizeSettings(row.settings);
      const merged = {
        opacity: hasOpacity ? Number(src.opacity) : cur.opacity,
        sizePct: hasSize ? Number(src.sizePct) : cur.sizePct,
      };
      const patched = { ...row, settings: normalizeSettings(merged) };
      // review finding 4: settings edits may also rename the main
      // contacts widget. The custom name is main-widget-only and never
      // changes any other widget's stored shape.
      if (patched.type === "contacts" && patched.id === MAIN_CONTACTS_ID && src.name !== undefined) {
        const name = src.name == null ? "" : String(src.name).trim().slice(0, MAX_CUSTOM_NAME);
        if (name) patched.name = name;
        else delete patched.name;
      }
      // review finding 1: a contact widget may be rebound to another
      // saved view. Rebinding follows the same rules as addItem: a valid
      // free id binds, an invalid id marks the widget unresolved, and a
      // view already bound to another widget leaves the patch alone (the
      // rebind is refused, never half-applied).
      if (patched.type === "contacts" && src.viewId !== undefined) {
        const raw = typeof src.viewId === "string" ? src.viewId.trim() : "";
        const valid = /^[a-z0-9_-]{1,64}$/i.test(raw);
        const taken = next.items.some(
          (other) => other.id !== row.id && other.type === "contacts" && other.viewId === raw,
        );
        if (raw && valid && !taken) {
          patched.viewId = raw.slice(0, 64);
          patched.viewState = VIEW_STATE_BOUND;
        } else if (raw && !valid) {
          patched.viewId = "";
          patched.viewState = VIEW_STATE_UNRESOLVED;
        } else if (!raw) {
          patched.viewId = "";
          patched.viewState = VIEW_STATE_UNBOUND;
        }
        // valid but taken: keep the existing binding untouched.
      }
      return patched;
    });
    return next;
  }

  function itemOpacity(item, mode) {
    const saved = widgetSettings(item).opacity;
    // Accept both mode strings: "config" is the new name, "interact" stays
    // as the alias for callers written before ticket 1073.
    const factor = (mode === "interact" || mode === "config") ? EDIT_OPACITY_FACTOR : PLAY_OPACITY_FACTOR;
    const raised = Math.min(MAX_OPACITY, saved * factor);
    return Number(raised.toFixed(4));
  }

  function widgetSizePct(item) {
    return clampSizePct(widgetSettings(item).sizePct);
  }

  // The box actually drawn for an item: its fraction box scaled by sizePct
  // around the box center, kept on the 8 px grid and inside the host.
  function itemDisplayPixels(item, host) {
    const base = itemToPixels(item, host);
    const pct = widgetSizePct(item) / 100;
    if (pct === 1) return base;
    const box = hostRect(host);
    const cx = base.x + base.width / 2;
    const cy = base.y + base.height / 2;
    const width = Math.max(GRID_PX, Math.min(box.width, snapPx(base.width * pct)));
    const height = Math.max(GRID_PX, Math.min(box.height, snapPx(base.height * pct)));
    const x = Math.max(0, Math.min(box.width - width, snapPx(cx - width / 2)));
    const y = Math.max(0, Math.min(box.height - height, snapPx(cy - height / 2)));
    return { x, y, width, height };
  }

  function toastOpacity(ageMs, ttlMs) {
    const ttl = Math.max(1, Number(ttlMs) || DEFAULT_FEED_TTL_MS);
    const age = Math.max(0, Number(ageMs) || 0);
    if (age >= ttl) return 0;
    const fadeStart = ttl * (1 - FADE_PORTION);
    if (age <= fadeStart) return 1;
    return Math.max(0, 1 - ((age - fadeStart) / (ttl - fadeStart)));
  }

  function visibleFeedToasts(items, opts) {
    const now = Number(opts && opts.now) || Date.now();
    const ttlMs = Math.max(1, Number(opts && opts.ttlMs) || DEFAULT_FEED_TTL_MS);
    const seenAt = (opts && opts.seenAt) || {};
    const keyOf = (opts && opts.keyOf) || ((item) => String((item && (item.id || item.key)) || ""));
    const out = [];
    for (const item of items || []) {
      if (!item) continue;
      const key = keyOf(item);
      const first = Number(seenAt[key]);
      const posted = Number.isFinite(first) ? first : now;
      const age = now - posted;
      const opacity = toastOpacity(age, ttlMs);
      if (opacity <= 0) continue;
      out.push({ item, key, age, opacity, postedAt: posted });
    }
    return out;
  }

  function rememberSeen(seenAt, items, opts) {
    const now = Number(opts && opts.now) || Date.now();
    const keyOf = (opts && opts.keyOf) || ((item) => String((item && (item.id || item.key)) || ""));
    const next = { ...(seenAt || {}) };
    for (const item of items || []) {
      const key = keyOf(item);
      if (!key) continue;
      if (next[key] == null) next[key] = now;
    }
    return next;
  }

  function compactContact(row) {
    if (!row || row.kind === "ship") return null;
    const handle = String(row.handle || "").trim();
    if (!handle) return null;
    return {
      handle,
      org: String(row.main_org || row.org || "").trim(),
      reputation: row.reputation,
      party: Boolean(row.party),
      lastEvent: String(row.lastEvent || "").trim(),
      lastSeenAt: Number(row.lastSeenAt || row.last_seen) || 0,
    };
  }

  // ─── review findings 1/2/3: across monitors, view conversion, main anchor ───

  function itemSignature(item) {
    const o = item && typeof item === "object" ? item : {};
    return [
      String(o.type || ""),
      o.viewId ? `v:${o.viewId}` : o.viewState === VIEW_STATE_UNRESOLVED ? "v:!" : "v:-",
      o.name ? `n:${o.name}` : "",
    ].join("|");
  }

  // review finding 1: the widget set is the same on every monitor;
  // only position and size stay per monitor/resolution. syncWidgetSet adds
  // every widget missing from the target layout (same id and binding, a
  // sensible default box on the target host), removes every extra widget
  // the target should not have (the set is defined by the reference
  // layout), and keeps each surviving widget's own box, settings and name
  // untouched. The reference layout's order wins.
  function syncWidgetSet(target, reference, host) {
    const ref = normalizeLayout(reference, host);
    const out = normalizeLayout(target, host);
    const refIds = new Set(ref.items.map((item) => item.id));
    const refSig = new Map(ref.items.map((item) => [item.id, itemSignature(item)]));
    out.items = out.items.filter((item) => refIds.has(item.id));
    // Round-3 fix (found by the new-monitor integration test): the target
    // is filtered to the reference ids FIRST, but widgets missing from the
    // target must still be added below - the old order re-ran normalizeLayout
    // on the filtered list, whose id-dedup suffixes could renumber or drop
    // the reference widgets it was supposed to add. The add pass below is
    // the only place widgets are introduced; surviving widgets keep their
    // own box, settings and position.
    out.items = out.items.map((item) => {
      const refItem = ref.items.find((row) => row.id === item.id);
      if (!refItem || refSig.get(item.id) === itemSignature(item)) return item;
      // A widget whose binding or custom name changed on another monitor
      // keeps its own box, settings and position but takes the reference
      // version of the non-positional fields.
      return {
        ...item,
        viewId: refItem.viewId || "",
        viewState: refItem.viewState || VIEW_STATE_UNBOUND,
        name: refItem.name || "",
      };
    });
    const have = new Set(out.items.map((item) => item.id));
    for (const item of ref.items) {
      if (have.has(item.id)) continue;
      // A widget added on another monitor: same id and binding, default
      // box for this monitor's host size.
      const preset = DEFAULT_ITEMS.find((row) => row.type === item.type);
      const box = preset && item.id === preset.id ? { ...preset } : null;
      out.items.push({
        id: item.id,
        type: item.type,
        viewId: item.viewId || "",
        viewState: item.viewState || VIEW_STATE_UNBOUND,
        ...(item.name ? { name: item.name } : {}),
        x: box ? box.x : Math.min(0.02, item.x),
        y: box ? box.y : Math.min(0.4, item.y),
        w: box ? box.w : Math.max(MIN_FRAC, Math.min(item.w, 0.2)),
        h: box ? box.h : Math.max(MIN_FRAC, Math.min(item.h, 0.3)),
        settings: normalizeSettings(null),
      });
    }
    return out;
  }

  // review finding 2: convert one legacy side view into an independent
  // contact widget. Returns { layout, id }, or null when the view id is
  // invalid or the view is already bound to a widget on this layout.
  // The converted widget is bound to the view, so the fixed left/right
  // stacks stop drawing it (flight-views.boundViewIds) - it renders exactly
  // once, inside its own widget.
  function convertViewToWidget(layout, viewId, host) {
    const id = String(viewId == null ? "" : viewId).trim();
    if (!/^[a-z0-9_-]{1,64}$/i.test(id)) return null;
    const next = normalizeLayout(layout, host);
    if (next.items.some((item) => item.type === "contacts" && item.viewId === id)) return null;
    let widgetId = `view-${id}`.slice(0, 64);
    let n = 2;
    while (next.items.some((item) => item.id === widgetId)) {
      widgetId = `view-${id}-${n++}`.slice(0, 64);
    }
    const preset = DEFAULT_ITEMS.find((row) => row.type === "contacts") || DEFAULT_ITEMS[0];
    next.items.push({
      ...preset,
      id: widgetId,
      type: "contacts",
      viewId: id,
      viewState: VIEW_STATE_BOUND,
      name: "",
      settings: { opacity: DEFAULT_OPACITY, sizePct: 100 },
    });
    return { layout: next, id: widgetId };
  }

  // review finding 3: the legacy fixed left/right side stacks hang off
  // the ORIGINAL main contacts widget: the item with the legacy id
  // "contacts". When that widget has been removed, the side stacks stay
  // hidden even if the user later adds another contact widget - an
  // unbound widget with a different id is a NEW main list, not the
  // original. Position in the item list does not matter: the legacy id is
  // the anchor, wherever it sits.
  function mainContactsItem(layout) {
    const items = (layout && Array.isArray(layout.items)) ? layout.items : [];
    return items.find((item) => item && item.type === "contacts" && item.id === MAIN_CONTACTS_ID) || null;
  }

  // review round 3, finding 1: pick the widget set for a layout. The
  // widget set (ids, bindings, names) is the same on every monitor; only the
  // boxes stay per monitor/resolution. Every stored layout (fallback and
  // each keyed entry) and every default layout is a candidate source. The
  // newest non-empty candidate wins - keyed layouts are the live per-monitor
  // stores and are written after the fallback, so a stale fallback can never
  // win again (the round-3 defect). Boxes: a candidate with its own host size
  // keeps its own fractional boxes (same resolution); a candidate from a
  // different host size is re-boxed through syncWidgetSet (preset default
  // boxes for known widget ids, clamped boxes for anything else). Each item
  // keeps its own binding, custom name and settings - only the box changes.
  // A non-empty candidate with zero items is an intentionally empty layout
  // and is honored as-is (never re-populated from defaults).
  function pickWidgetLayout(candidates, host) {
    let source = null;
    let sourceHost = null;
    let any = false;
    for (const raw of candidates) {
      if (!raw || typeof raw !== "object" || !Array.isArray(raw.items)) continue;
      any = true;
      if (!raw.items.length) continue; // an empty layout never wins over a known set
      source = raw;
      sourceHost = raw.host;
    }
    if (!any) return null; // nothing known anywhere: the caller starts from defaults
    if (!source) {
      // Every candidate is an intentionally empty layout: stay empty.
      return normalizeLayout({ host, items: [] }, host);
    }
    const normalized = normalizeLayout(source, host);
    if (!normalized.items.length) return normalized; // intentionally empty: stay empty
    const sameHost = !!sourceHost && Math.round(Number(sourceHost.width) || 0) === hostRect(host).width
      && Math.round(Number(sourceHost.height) || 0) === hostRect(host).height;
    if (sameHost) return normalized;
    // Different host size: re-box the reference set for this host. The
    // reference wins on ids, bindings and names; each target widget keeps
    // its own box (which normalizeLayout just built for this host).
    return syncWidgetSet(normalized, source, host);
  }

  return {
    TYPES,
    GRID_PX,
    MIN_FRAC,
    DEFAULT_ITEMS,
    MAIN_CONTACTS_ID,
    VIEW_STATE_UNBOUND,
    VIEW_STATE_BOUND,
    VIEW_STATE_UNRESOLVED,
    MAX_CUSTOM_NAME,
    itemSignature,
    syncWidgetSet,
    pickWidgetLayout,
    convertViewToWidget,
    mainContactsItem,
    DEFAULT_FEED_TTL_MS,
    defaultLayout,
    normalizeLayout,
    withDefaults,
    serializeLayout,
    snapPx,
    itemToPixels,
    pixelsToItem,
    addItem,
    removeItem,
    moveItem,
    clampBoxPx,
    widgetSettings,
    widgetSizePct,
    setWidgetSettings,
    itemOpacity,
    itemDisplayPixels,
    DEFAULT_OPACITY,
    MIN_OPACITY,
    MAX_OPACITY,
    MIN_SIZE_PCT,
    MAX_SIZE_PCT,
    OPACITY_STEPS,
    // Max contact widgets kept per layout; matches the saved-view limit
    // (contact-views.js caps views at 32) so a saved layout never silently
    // discards a widget; normalizeLayout drops anything past the cap.
    MAX_CONTACT_ITEMS,
    PLAY_OPACITY_FACTOR,
    EDIT_OPACITY_FACTOR,
    hostRect,
    toastOpacity,
    visibleFeedToasts,
    rememberSeen,
    compactContact,
  };
});
