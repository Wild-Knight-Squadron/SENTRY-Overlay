// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * warning-toasts.js — [TEL-138-06].
 *
 * Survival/ship warning pop-ups for the full window and the in-game HUD.
 * Pure model: takes the active-warning snapshot from the main process
 * (game-telemetry:warnings channel) plus an explicit clock, expires toasts
 * after their TTL, and renders them as DOM nodes. Telemetry off (or an
 * empty snapshot) hides the layer; no DOM, no timers inside the model.
 *
 * Privacy: the snapshot carries only warning ids, labels and fire times;
 * the main-process state layer never exports balances or raw ids.
 */

(function (root) {
  function factory(global, doc) {
    const win = global && typeof global.document !== "undefined"
      ? global
      : (typeof window !== "undefined" ? window : null);
    // Test hook: an explicit document wins over the global lookup.
    const explicitDoc = doc && typeof doc.createElement === "function" ? doc : null;

    function isNum(v) {
      return typeof v === "number" && Number.isFinite(v);
    }

    // The warning definitions (same list as src/main/telemetry-warnings.js
    // WARNINGS). The Options panel renders this list; the main process is
    // the source of truth for firing. Keeping a browser copy here avoids
    // loading a main-process file into the renderer.
    const WARNINGS = [
      { id: "lowOxygen", label: "Low oxygen", kind: "fraction", defaultEnabled: true, defaultThreshold: 0.25 },
      { id: "unbreathable", label: "Unbreathable air", kind: "boolean", defaultEnabled: false, defaultThreshold: null },
      { id: "radiation", label: "Radiation", kind: "boolean", defaultEnabled: false, defaultThreshold: null },
      { id: "lowHunger", label: "Low hunger (need food)", kind: "fraction", defaultEnabled: true, defaultThreshold: 0.25 },
      { id: "lowThirst", label: "Low thirst (need water)", kind: "fraction", defaultEnabled: true, defaultThreshold: 0.25 },
      { id: "lowHydrogenFuel", label: "Low hydrogen fuel", kind: "percent", defaultEnabled: true, defaultThreshold: 20 },
      { id: "hit", label: "Hit warning", kind: "light", defaultEnabled: true, defaultThreshold: null },
      { id: "missile", label: "Missile warning", kind: "light", defaultEnabled: true, defaultThreshold: null },
      { id: "downed", label: "Downed", kind: "event", defaultEnabled: true, defaultThreshold: null },
    ];

    // ------------------------------------------------------------------
    // Pure model
    // ------------------------------------------------------------------

    // Build the visible toast list from one snapshot. Each active warning
    // with a fire time becomes a toast; toasts older than their TTL (or a
    // 15 s default) drop out. A snapshot entry without a fire time (the
    // value is currently on but not yet fired) is skipped.
    function buildToasts(snapshot, now, opts) {
      const out = [];
      if (!snapshot || typeof snapshot !== "object") return out;
      const at = isNum(now) ? now : Date.now();
      const defaultTtl = isNum(opts && opts.ttlMs) && opts.ttlMs > 0 ? opts.ttlMs : 15000;
      const items = Array.isArray(snapshot.toasts) ? snapshot.toasts : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const id = String(item.id || "");
        if (!id) continue;
        const firedAt = isNum(item.at) ? item.at : null;
        if (firedAt === null) continue;
        const ttl = isNum(item.ttlMs) && item.ttlMs > 0 ? item.ttlMs : defaultTtl;
        const age = at - firedAt;
        if (age < 0 || age >= ttl) continue;
        out.push({
          id,
          label: String(item.label || id),
          at: firedAt,
          age,
          opacity: Math.max(0, 1 - age / ttl),
        });
      }
      return out;
    }

    // ------------------------------------------------------------------
    // View
    // ------------------------------------------------------------------

    function render(container, toasts, docArg) {
      if (!container) return;
      const doc = docArg || explicitDoc || (win && win.document) || (container.ownerDocument || null);
      if (!doc) return;
      const old = container.querySelector(".wt-list");
      if (old && old.parentNode) old.parentNode.removeChild(old);
      if (!toasts.length) return;
      const body = doc.createElement("div");
      body.className = "wt-list";
      for (const t of toasts) {
        const node = doc.createElement("div");
        node.className = "wt-toast";
        node.setAttribute("data-wt-id", t.id);
        node.style.opacity = String(Math.round(t.opacity * 100) / 100);
        const label = doc.createElement("span");
        label.className = "wt-label";
        label.textContent = t.label;
        node.appendChild(label);
        body.appendChild(node);
      }
      container.appendChild(body);
    }

    function clear(container, docArg) {
      if (!container) return;
      const doc = docArg || explicitDoc || (win && win.document) || (container.ownerDocument || null);
      if (!doc) return;
      const body = container.querySelector(".wt-list");
      if (body && body.parentNode) body.parentNode.removeChild(body);
    }

    // Full update path: snapshot -> toasts -> DOM. enabled !== true (or no
    // container) hides the layer. Returns the toast list (for tests).
    function update(container, snapshot, enabled, now, docArg) {
      if (!container) return [];
      if (enabled !== true) {
        clear(container, docArg);
        return [];
      }
      const toasts = buildToasts(snapshot, now);
      render(container, toasts, docArg);
      return toasts;
    }

    const api = {
      buildToasts,
      render,
      clear,
      update,
      WARNINGS,
    };
    if (typeof module === "object" && module.exports) module.exports = api;
    return api;
  }

  const api = factory(typeof globalThis !== "undefined" ? globalThis : this);
  if (typeof window !== "undefined") {
    window.SentryWarningToasts = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
