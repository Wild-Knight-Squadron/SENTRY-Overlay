// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Shared intel typeahead: pointer commit on mousedown/pointerdown,
 * highlight + Enter, exact-only when nothing is highlighted.
 * Used by Battle Track, contact-report, Designated Recorders, dissemination add,
 * location, ships, and Share destination search.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof root !== "undefined") root.SentryTypeahead = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function suggestKeys(item) {
    if (!item) return [];
    if (typeof item === "string") return [item];
    return [
      item.id, item.handle, item.to_id, item.org_sid, item.sid, item.name, item.label, item.display_name, item.token,
    ].filter((v) => v != null && String(v).trim() !== "").map((v) => String(v).trim());
  }

  function isExact(item, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return false;
    return suggestKeys(item).some((k) => k.toLowerCase() === q);
  }

  function defaultOptionMarkup(item) {
    if (!item) return "";
    const label = item.label || item.name || item.handle || item.id || "";
    return `<button type="button" class="intel-ac-option">${escapeHtml(label)}</button>`;
  }

  function optionIndexFromEvent(event, results) {
    const t = event && event.target;
    if (!t) return -1;
    let btn = null;
    if (typeof t.closest === "function") btn = t.closest(".intel-ac-option");
    else if (t.classList && t.classList.contains && t.classList.contains("intel-ac-option")) btn = t;
    else if (t.getAttribute && t.getAttribute("data-idx") != null) btn = t;
    if (!btn) return -1;
    if (results && typeof results.contains === "function" && !results.contains(btn)) return -1;
    const idx = Number(btn.getAttribute ? btn.getAttribute("data-idx") : NaN);
    return Number.isFinite(idx) ? idx : -1;
  }

  function handlePointerEvent(event, ctrl, results) {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    if (event && typeof event.stopPropagation === "function") event.stopPropagation();
    if (!ctrl || ctrl.isClosed()) return null;
    const idx = optionIndexFromEvent(event, results);
    if (idx < 0) return null;
    return ctrl.pointerCommit(idx);
  }

  function createController(opts) {
    opts = opts || {};
    const isExactFn = typeof opts.isExact === "function" ? opts.isExact : isExact;
    let items = [];
    let highlightIndex = null;
    let closed = true;
    let lastQuery = "";

    const api = {
      getItems() { return items.slice(); },
      getHighlight() { return highlightIndex; },
      isClosed() { return closed; },
      lastQuery() { return lastQuery; },
      setItems(next, query) {
        items = Array.isArray(next) ? next.slice() : [];
        if (query != null) lastQuery = String(query);
        highlightIndex = null;
        closed = false;
        return api;
      },
      setHighlight(idx) {
        if (!items.length) {
          highlightIndex = null;
          return api;
        }
        if (idx == null || Number(idx) < 0 || !Number.isFinite(Number(idx))) {
          highlightIndex = null;
          return api;
        }
        highlightIndex = Math.max(0, Math.min(items.length - 1, Number(idx)));
        return api;
      },
      clearHighlight() {
        highlightIndex = null;
        return api;
      },
      move(delta) {
        if (!items.length) return api;
        const step = Number(delta) || 0;
        if (highlightIndex == null) {
          highlightIndex = step < 0 ? items.length - 1 : 0;
        } else {
          highlightIndex = Math.max(0, Math.min(items.length - 1, highlightIndex + step));
        }
        return api;
      },
      hide() {
        items = [];
        highlightIndex = null;
        closed = true;
        return api;
      },
      commit(item) {
        if (!item || closed) return null;
        closed = true;
        const picked = item;
        items = [];
        highlightIndex = null;
        if (typeof opts.onPick === "function") opts.onPick(picked);
        return picked;
      },
      pointerCommit(idx) {
        const n = Number(idx);
        if (!Number.isFinite(n) || n < 0) return null;
        const item = items[n];
        if (!item) return null;
        return api.commit(item);
      },
      enterCommit(query) {
        const q = query == null ? lastQuery : String(query || "");
        if (highlightIndex != null && items[highlightIndex]) {
          return api.commit(items[highlightIndex]);
        }
        const exact = items.find((it) => isExactFn(it, q));
        if (exact) return api.commit(exact);
        if (items.length > 0) return null;
        const trimmed = String(q || "").trim();
        if (!trimmed) return null;
        return api.commit({
          id: trimmed,
          label: trimmed,
          name: trimmed,
          handle: trimmed,
          to_type: "citizen",
          to_id: trimmed,
          enter: true,
        });
      },
      escape() {
        api.hide();
        return api;
      },
    };
    return api;
  }

  function rowKey(it) {
    if (!it || typeof it !== "object") return String(it || "").toLowerCase();
    const t = it.type === "org" ? "organization" : (it.type || "citizen");
    return `${t}:${String(it.id || it.handle || it.label || "").toLowerCase()}`;
  }

  /** Local rows first, then server rows not already listed. */
  function mergeRows(local, server) {
    const out = [];
    const seen = new Set();
    for (const it of (local || []).concat(server || [])) {
      const k = rowKey(it);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(it);
    }
    if (server && server.emptyReason && !out.length) out.emptyReason = server.emptyReason;
    return out;
  }

  function bind(input, results, onPick, loader, opts) {
    if (!input || !results) return null;
    opts = opts || {};
    const keepValue = Boolean(opts.keepValue);
    const debounceMs = Number(opts.debounceMs) > 0 ? Number(opts.debounceMs) : 160;
    const markup = typeof opts.optionMarkup === "function" ? opts.optionMarkup : defaultOptionMarkup;
    const exactFn = typeof opts.isExact === "function" ? opts.isExact : isExact;
    let timer = 0;
    let seq = 0;

    const ctrl = createController({
      isExact: exactFn,
      onPick: async (item) => {
        results.hidden = true;
        results.innerHTML = "";
        try {
          await onPick(item);
          if (!keepValue) input.value = "";
          if (!input.hidden && typeof input.focus === "function") input.focus();
        } catch (err) {
          if (typeof opts.onError === "function") {
            opts.onError(err, input);
          } else {
            const host = input.closest && input.closest("label");
            const status = host && host.querySelector && host.querySelector("[data-field-status]");
            if (status) status.textContent = (err && err.message) || "Not a match.";
          }
        }
      },
    });

    let emptyText = "";
    function emptyEsc(s) {
      return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    }

    function paint() {
      const items = ctrl.getItems();
      const hi = ctrl.getHighlight();
      results.innerHTML = items.length
        ? items.map((it) => markup(it)).join("")
        : `<p class="muted">${emptyEsc(emptyText || "No matches.")}</p>`;
      results.hidden = false;
      const btns = results.querySelectorAll ? results.querySelectorAll(".intel-ac-option") : [];
      btns.forEach((btn, idx) => {
        if (btn.setAttribute) btn.setAttribute("data-idx", String(idx));
        if (btn.classList) {
          if (hi === idx) btn.classList.add("is-active");
          else btn.classList.remove("is-active");
        }
      });
    }

    function hideList() {
      results.hidden = true;
      results.innerHTML = "";
      ctrl.hide();
    }

    function onPointer(event) {
      handlePointerEvent(event, ctrl, results);
      if (ctrl.isClosed()) {
        results.hidden = true;
        results.innerHTML = "";
      } else {
        paint();
      }
    }

    results.addEventListener("mousedown", onPointer);
    results.addEventListener("pointerdown", onPointer);
    results.addEventListener("click", (event) => {
      if (event && typeof event.preventDefault === "function") event.preventDefault();
      if (ctrl.isClosed()) return;
      handlePointerEvent(event, ctrl, results);
      if (ctrl.isClosed()) {
        results.hidden = true;
        results.innerHTML = "";
      }
    });

    async function run() {
      const q = String(input.value || "").trim();
      const token = ++seq;
      if (q.length < 1) {
        hideList();
        return;
      }
      // 0.1.123: optional instant local pass (no network), painted at once; the
      // server rows are merged in when they arrive (local first, no duplicates).
      let local = [];
      if (typeof opts.instant === "function") {
        try { local = opts.instant(q) || []; } catch { local = []; }
        if (local.length) { emptyText = ""; ctrl.setItems(local, q); paint(); }
      }
      let rows = [];
      try { rows = await loader(q); } catch { rows = []; }
      if (token !== seq) return;
      if (!Array.isArray(rows)) rows = [];
      if (local.length) rows = mergeRows(local, rows);
      emptyText = (!rows.length && rows.emptyReason) ? String(rows.emptyReason) : "";
      ctrl.setItems(rows, q);
      paint();
    }

    input.addEventListener("input", () => {
      if (typeof window !== "undefined" && window.clearTimeout) window.clearTimeout(timer);
      else clearTimeout(timer);
      const later = typeof window !== "undefined" && window.setTimeout ? window.setTimeout : setTimeout;
      timer = later(run, debounceMs);
    });

    input.addEventListener("keydown", (event) => {
      const key = event && event.key;
      if (key === "ArrowDown") {
        if (event.preventDefault) event.preventDefault();
        if (ctrl.isClosed() || !ctrl.getItems().length) return;
        ctrl.move(1);
        paint();
        return;
      }
      if (key === "ArrowUp") {
        if (event.preventDefault) event.preventDefault();
        if (ctrl.isClosed() || !ctrl.getItems().length) return;
        ctrl.move(-1);
        paint();
        return;
      }
      if (key === "Escape") {
        if (event.preventDefault) event.preventDefault();
        hideList();
        return;
      }
      if (key !== "Enter") return;
      if (event.preventDefault) event.preventDefault();
      const q = String(input.value || "").trim();
      ctrl.enterCommit(q);
      if (ctrl.isClosed()) {
        results.hidden = true;
        results.innerHTML = "";
      }
    });

    input.addEventListener("blur", () => {
      const later = typeof window !== "undefined" && window.setTimeout ? window.setTimeout : setTimeout;
      later(() => {
        if (!ctrl.isClosed()) hideList();
      }, 180);
    });

    return ctrl;
  }

  return {
    isExact,
    suggestKeys,
    mergeRows,
    createController,
    bind,
    handlePointerEvent,
    optionIndexFromEvent,
    escapeHtml,
    defaultOptionMarkup,
  };
});
