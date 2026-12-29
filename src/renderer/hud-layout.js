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
    return { id, type, x, y, w, h, settings };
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
    const seenType = new Set();
    const seenId = new Set();
    const list = Array.isArray(src.items) ? src.items : [];
    list.forEach((row, index) => {
      const item = normalizeItem(row, index);
      if (!item) return;
      if (seenType.has(item.type)) return;
      let id = item.id;
      if (seenId.has(id)) id = `${item.type}-${index}`;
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

  function addItem(layout, type, host) {
    const next = normalizeLayout(layout, host);
    if (next.items.some((item) => item.type === type)) return next;
    const preset = DEFAULT_ITEMS.find((item) => item.type === type);
    if (!preset) return next;
    next.items.push({ ...preset });
    return next;
  }

  function removeItem(layout, id) {
    const next = normalizeLayout(layout);
    next.items = next.items.filter((item) => item.id !== id && item.type !== id);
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
    // Drag/resize edits the box only; per-widget settings survive.
    next.items = next.items.map((row) => (row.id === id ? { ...moved, settings: item.settings } : row));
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
      return { ...row, settings: normalizeSettings(merged) };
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

  return {
    TYPES,
    GRID_PX,
    MIN_FRAC,
    DEFAULT_ITEMS,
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
    PLAY_OPACITY_FACTOR,
    EDIT_OPACITY_FACTOR,
    hostRect,
    toastOpacity,
    visibleFeedToasts,
    rememberSeen,
    compactContact,
  };
});
