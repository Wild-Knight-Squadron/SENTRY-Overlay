// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Events view — local narrative log. Display-only: never uploads or shares.
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const native = window.sentryOverlay || null;
  const MapMod = window.NarrativeMap || {};

  const FILTER_SPECS = [
    { id: "source", label: "Source" },
    { id: "type", label: "Event type" },
    { id: "observed", label: "Observed" },
  ];

  const state = {
    settings: {},
    items: [],
    types: [],
    pinned: false,
    missed: 0,
    renderTimer: 0,
    tickTimer: 0,
    filterMenu: { key: "", query: "", listKey: "" },
  };

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function colsOf() {
    const list = (state.settings && state.settings.eventLogColumns) || [];
    const map = {};
    for (const item of list) {
      if (item && item.id) map[item.id] = item.enabled === true;
    }
    return {
      source: map.source === true,
      type: map.type === true,
      time: map.time !== false,
      observed: map.observed === true,
    };
  }

  function filtersOf() {
    const raw = (state.settings && state.settings.eventLogColumnFilters) || {};
    const clean = (list) => (Array.isArray(list) ? list.map((v) => String(v || "").trim()).filter(Boolean) : []);
    return {
      source: clean(raw.source),
      type: clean(raw.type),
      observed: clean(raw.observed),
    };
  }

  function timeModeOf() {
    const raw = state.settings && state.settings.eventLogTimeMode;
    return raw === "exact" ? "exact" : "relative";
  }

  function compareRows(a, b) {
    const ta = Number(a && a.ts) || 0;
    const tb = Number(b && b.ts) || 0;
    if (ta !== tb) return tb - ta;
    const sa = Number(a && a.seq) || 0;
    const sb = Number(b && b.seq) || 0;
    if (sa !== sb) return sb - sa;
    return String((b && b.id) || "").localeCompare(String((a && a.id) || ""));
  }

  function visibleItems() {
    const filters = filtersOf();
    const list = MapMod.rowMatchesFilters
      ? state.items.filter((row) => MapMod.rowMatchesFilters(row, filters))
      : state.items.slice();
    return list.sort(compareRows);
  }

  function paintCols() {
    const cols = colsOf();
    document.querySelectorAll(".col-source").forEach((el) => { el.hidden = !cols.source; });
    document.querySelectorAll(".col-type").forEach((el) => { el.hidden = !cols.type; });
    document.querySelectorAll(".col-time").forEach((el) => { el.hidden = !cols.time; });
    document.querySelectorAll(".col-observed").forEach((el) => { el.hidden = !cols.observed; });
    if ($("col-source")) $("col-source").checked = cols.source;
    if ($("col-type")) $("col-type").checked = cols.type;
    if ($("col-time")) $("col-time").checked = cols.time;
    if ($("col-observed")) $("col-observed").checked = cols.observed;
  }

  function feedOptions() {
    return MapMod.filterOptionsFromRows
      ? MapMod.filterOptionsFromRows(state.items)
      : { source: [], type: [], observed: [] };
  }

  function paintFilterButtons() {
    const filters = filtersOf();
    const open = state.filterMenu.key;
    for (const spec of FILTER_SPECS) {
      const btn = $(`filter-${spec.id}`);
      if (!btn) continue;
      const selected = filters[spec.id] || [];
      const label = MapMod.filterButtonLabel ? MapMod.filterButtonLabel(spec.label, selected) : spec.label;
      if (btn.textContent !== label) btn.textContent = label;
      const on = selected.length > 0;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.setAttribute("aria-expanded", open === spec.id ? "true" : "false");
    }
  }

  function closeFilterMenu() {
    state.filterMenu = { key: "", query: "", listKey: "" };
    const menu = $("events-filter-menu");
    if (menu) menu.hidden = true;
    paintFilterButtons();
  }

  function positionFilterMenu() {
    const menu = $("events-filter-menu");
    const btn = state.filterMenu.key ? $(`filter-${state.filterMenu.key}`) : null;
    if (!menu || !btn) return;
    const rect = btn.getBoundingClientRect();
    menu.style.left = `${Math.round(rect.left)}px`;
    menu.style.top = `${Math.round(rect.bottom + 4)}px`;
  }

  function paintFilterMenu() {
    const menu = $("events-filter-menu");
    const list = $("events-filter-options");
    const search = $("events-filter-search");
    const key = state.filterMenu.key;
    if (!menu || !list || !key) return;
    const filters = filtersOf();
    const selected = filters[key] || [];
    const items = MapMod.filterMenuModel
      ? MapMod.filterMenuModel(feedOptions()[key] || [], selected, state.filterMenu.query)
      : [];
    const listKey = items.map((item) => `${item.checked ? "1" : "0"}:${item.label}`).join("\0");
    if (list.dataset.filterKey !== listKey) {
      list.dataset.filterKey = listKey;
      list.innerHTML = items.length
        ? items.map((item) => (
          `<button type="button" role="option" class="${item.checked ? "is-on" : ""}" data-value="${esc(item.label)}" aria-selected="${item.checked ? "true" : "false"}">`
          + `<input type="checkbox" tabindex="-1" ${item.checked ? "checked" : ""} aria-hidden="true"> ${esc(item.label)}`
          + `</button>`
        )).join("")
        : `<div class="ctx-label">No matches</div>`;
    }
    if (search && search.value !== state.filterMenu.query) search.value = state.filterMenu.query;
    const wasHidden = menu.hidden;
    menu.hidden = false;
    positionFilterMenu();
    if (wasHidden && search) search.focus();
    paintFilterButtons();
  }

  function paintFilters() {
    paintFilterButtons();
    if (state.filterMenu.key) paintFilterMenu();
  }

  function openFilterMenu(key) {
    if (state.filterMenu.key === key) {
      closeFilterMenu();
      return;
    }
    state.filterMenu = { key, query: "", listKey: "" };
    paintFilterMenu();
  }

  function persistFilters(next) {
    const filters = next || (MapMod.clearColumnFilters ? MapMod.clearColumnFilters() : { source: [], type: [], observed: [] });
    if (MapMod.pruneSelectedToPresent) {
      filters.observed = MapMod.pruneSelectedToPresent(filters.observed, feedOptions().observed);
    }
    state.settings = Object.assign({}, state.settings, { eventLogColumnFilters: filters });
    paintFilters();
    persist({ eventLogColumnFilters: filters });
  }

  function pruneObservedSelections() {
    if (!MapMod.pruneSelectedToPresent) return;
    const filters = filtersOf();
    const pruned = MapMod.pruneSelectedToPresent(filters.observed, feedOptions().observed);
    if (pruned.length === filters.observed.length && pruned.every((v, i) => v === filters.observed[i])) return;
    persistFilters(Object.assign({}, filters, { observed: pruned }));
  }

  function toggleFilterOption(value) {
    const key = state.filterMenu.key;
    if (!key || !MapMod.toggleFilterValue) return;
    const next = filtersOf();
    next[key] = MapMod.toggleFilterValue(next[key], value);
    persistFilters(next);
  }

  function sourceHtml(row) {
    const label = String(row.sourceLabel || "").trim();
    const sec = String(row.sourceSecondary || "").trim();
    if (sec && label) return `${esc(label)} <span class="muted">${esc(sec)}</span>`;
    return esc(label || sec);
  }

  function observedHtml(row) {
    const items = MapMod.observedValues
      ? MapMod.observedValues(row && row.observed)
      : (Array.isArray(row && row.observed) ? row.observed.map((item) => (
        typeof item === "string" ? item : String((item && (item.label || item.key)) || "")
      )).filter(Boolean) : []);
    return items.map((label) => `<span class="chip">${esc(label)}</span>`).join("");
  }

  function timeHtml(row, now) {
    const ts = Number(row.ts) || 0;
    const relative = MapMod.formatRelativeTime ? MapMod.formatRelativeTime(ts, now) : "";
    const exact = MapMod.formatExactTime ? MapMod.formatExactTime(ts) : "";
    const mode = timeModeOf();
    const shown = mode === "exact" ? exact : relative;
    const tip = mode === "exact" ? relative : exact;
    return `<td class="col-time" title="${esc(tip)}">${esc(shown)}</td>`;
  }

  function rowHtml(row, cols, now) {
    const source = cols.source ? `<td class="col-source">${sourceHtml(row)}</td>` : `<td class="col-source" hidden></td>`;
    const type = cols.type ? `<td class="col-type">${esc(row.typeLabel || row.type || "")}</td>` : `<td class="col-type" hidden></td>`;
    const time = cols.time ? timeHtml(row, now) : `<td class="col-time" hidden></td>`;
    const observed = cols.observed ? `<td class="col-observed">${observedHtml(row)}</td>` : `<td class="col-observed" hidden></td>`;
    return `<tr data-id="${esc(row.id)}">${time}${source}${type}${observed}<td class="col-text" title="${esc(row.text)}">${esc(row.text)}</td></tr>`;
  }

  function nearTop(el) {
    if (!el) return true;
    if (MapMod.nearTop) return MapMod.nearTop(el.scrollTop, 48);
    return (Number(el.scrollTop) || 0) <= 48;
  }

  function paintNewHint() {
    const el = $("events-new");
    if (!el) return;
    if (state.pinned && state.missed > 0) {
      el.hidden = false;
      el.textContent = state.missed === 1 ? "New events" : `${state.missed} new events`;
    } else {
      el.hidden = true;
    }
  }

  function render() {
    const body = $("events-body");
    const scroll = $("events-scroll");
    if (!body) return;
    const cols = colsOf();
    paintCols();
    paintFilters();
    const rows = visibleItems();
    if ($("events-count")) {
      $("events-count").textContent = MapMod.eventsCountLabel
        ? MapMod.eventsCountLabel(rows.length)
        : `${rows.length} events`;
    }
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="5" class="muted">Nothing yet. Tail Game.log to fill this list. Shared intel appears here only when Intel sharing is on.</td></tr>`;
      return;
    }
    const atTop = !state.pinned && nearTop(scroll);
    const prevTop = scroll ? scroll.scrollTop : 0;
    const prevHeight = scroll ? scroll.scrollHeight : 0;
    const now = Date.now();
    body.innerHTML = rows.map((row) => rowHtml(row, cols, now)).join("");
    if (scroll) {
      if (atTop) scroll.scrollTop = 0;
      else if (MapMod.restoreScrollAfterPrepend) {
        scroll.scrollTop = MapMod.restoreScrollAfterPrepend(prevTop, prevHeight, scroll.scrollHeight, false);
      } else {
        scroll.scrollTop = prevTop + Math.max(0, scroll.scrollHeight - prevHeight);
      }
    }
    paintNewHint();
  }

  function scheduleRender() {
    if (state.renderTimer) return;
    state.renderTimer = setTimeout(() => { state.renderTimer = 0; render(); }, 80);
  }

  async function persist(patch) {
    if (!native || !native.setSettings) return;
    try { state.settings = await native.setSettings(patch) || state.settings; } catch { /* ignore */ }
    scheduleRender();
  }

  function applySettings(next) {
    if (!next || typeof next !== "object") return;
    state.settings = next;
    pruneObservedSelections();
    scheduleRender();
  }

  function applyPayload(payload) {
    if (!payload || typeof payload !== "object") return;
    const next = Array.isArray(payload.items) ? payload.items : [];
    if (state.pinned) {
      const have = new Set(state.items.map((row) => String(row && row.id || "")));
      let added = 0;
      for (const row of next) {
        if (row && row.id && !have.has(String(row.id))) added += 1;
      }
      if (added) state.missed += added;
    } else {
      state.missed = 0;
    }
    state.items = next;
    state.types = Array.isArray(payload.types) ? payload.types : [];
    pruneObservedSelections();
    scheduleRender();
  }

  function persistColumns() {
    const next = colsOf();
    if ($("col-source")) next.source = $("col-source").checked === true;
    if ($("col-type")) next.type = $("col-type").checked === true;
    if ($("col-time")) next.time = $("col-time").checked === true;
    if ($("col-observed")) next.observed = $("col-observed").checked === true;
    persist({
      eventLogColumns: [
        { id: "source", enabled: next.source },
        { id: "type", enabled: next.type },
        { id: "time", enabled: next.time },
        { id: "observed", enabled: next.observed },
      ],
    });
  }

  async function boot() {
    if (native && native.getSettings) {
      try { state.settings = await native.getSettings(); } catch { /* ignore */ }
    }
    if (window.SentryPreviewHud) window.SentryPreviewHud.apply(state.settings);
    if (native && native.listNarrative) {
      try { applyPayload(await native.listNarrative({})); } catch { /* ignore */ }
    }
    render();
  }

  if (typeof document === "undefined") return;

  $("btn-close").addEventListener("click", () => {
    if (native && native.closeNarrative) native.closeNarrative();
    else window.close();
  });
  FILTER_SPECS.forEach((spec) => {
    const el = $(`filter-${spec.id}`);
    if (!el) return;
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      openFilterMenu(spec.id);
    });
  });
  if ($("events-clear-filters")) {
    $("events-clear-filters").addEventListener("click", () => {
      closeFilterMenu();
      persistFilters(MapMod.clearColumnFilters ? MapMod.clearColumnFilters() : { source: [], type: [], observed: [] });
    });
  }
  const filterMenu = $("events-filter-menu");
  const filterSearch = $("events-filter-search");
  const filterOptions = $("events-filter-options");
  if (filterSearch) {
    filterSearch.addEventListener("input", () => {
      if (!state.filterMenu.key) return;
      state.filterMenu.query = filterSearch.value;
      paintFilterMenu();
    });
  }
  if (filterOptions) {
    filterOptions.addEventListener("click", (event) => {
      const btn = event.target.closest("button[role='option']");
      if (!btn) return;
      event.preventDefault();
      toggleFilterOption(btn.getAttribute("data-value"));
    });
  }
  if (filterMenu) {
    filterMenu.addEventListener("keydown", (event) => {
      const options = Array.from(filterOptions ? filterOptions.querySelectorAll("button[role='option']") : []);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!options.length) return;
        const current = options.indexOf(document.activeElement);
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const next = current < 0
          ? (delta > 0 ? 0 : options.length - 1)
          : Math.max(0, Math.min(options.length - 1, current + delta));
        options[next].focus();
        return;
      }
      if (event.key === " " || event.key === "Enter") {
        const btn = event.target.closest("button[role='option']");
        if (!btn) return;
        event.preventDefault();
        toggleFilterOption(btn.getAttribute("data-value"));
      }
    });
  }
  document.addEventListener("mousedown", (event) => {
    if (!state.filterMenu.key) return;
    const t = event.target;
    if (t && t.closest && (t.closest("#events-filter-menu") || t.closest("[data-filter-key]"))) return;
    closeFilterMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !state.filterMenu.key) return;
    const key = state.filterMenu.key;
    closeFilterMenu();
    const btn = $(`filter-${key}`);
    if (btn) btn.focus();
  });
  window.addEventListener("resize", () => {
    if (state.filterMenu.key) positionFilterMenu();
  });
  ["col-source", "col-type", "col-time", "col-observed"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener("change", persistColumns);
  });
  const scroll = $("events-scroll");
  if (scroll) {
    scroll.addEventListener("scroll", () => {
      state.pinned = !nearTop(scroll);
      if (!state.pinned) state.missed = 0;
      paintNewHint();
    });
  }
  if ($("events-new")) {
    $("events-new").addEventListener("click", () => {
      state.pinned = false;
      state.missed = 0;
      if (scroll) scroll.scrollTop = 0;
      paintNewHint();
    });
  }
  if (native && native.onSettings) native.onSettings(applySettings);
  if (native && native.onNarrative) native.onNarrative(applyPayload);
  state.tickTimer = setInterval(() => {
    if (timeModeOf() === "relative" && colsOf().time) render();
  }, 15000);
  boot();
})();
