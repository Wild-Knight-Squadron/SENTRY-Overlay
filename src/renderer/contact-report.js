// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
/* Contact reports. Shared by SENTRY-Web and Overlay. */
(function () {
  function unescapeEntities(value) {
    return String(value ?? "")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#0*39;|&apos;/gi, "'");
  }

  function escapeHtml(value) {
    return unescapeEntities(value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function localDatetimeValue(date) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function clampOccurredAt(value, now) {
    const max = localDatetimeValue(now || new Date());
    const raw = String(value || "").trim();
    if (!raw) return max;
    return raw > max ? max : raw;
  }

  function fmtTs(ts) {
    const raw = String(ts || "").replace("T", " ").replace("Z", "");
    return raw.slice(0, 16) || "—";
  }

  function parseLocalParts(value) {
    const m = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!m) {
      const d = new Date();
      return { y: d.getFullYear(), mo: d.getMonth(), d: d.getDate(), h: d.getHours(), mi: d.getMinutes() };
    }
    return { y: +m[1], mo: +m[2] - 1, d: +m[3], h: +m[4], mi: +m[5] };
  }

  function partsToValue(p) {
    const dt = new Date(p.y, p.mo, p.d, p.h, p.mi);
    return localDatetimeValue(dt);
  }

  function prettyDatetime(value) {
    const p = parseLocalParts(value);
    const dt = new Date(p.y, p.mo, p.d, p.h, p.mi);
    if (Number.isNaN(dt.getTime())) return "Pick date and time";
    return dt.toLocaleString(undefined, {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

  function calendarGridHtml(viewY, viewMo, selected) {
    const first = new Date(viewY, viewMo, 1);
    const start = first.getDay();
    const days = new Date(viewY, viewMo + 1, 0).getDate();
    const max = new Date();
    const cells = [];
    for (let i = 0; i < start; i += 1) cells.push("<span class='contact-cal-pad'></span>");
    for (let day = 1; day <= days; day += 1) {
      const cell = new Date(viewY, viewMo, day, 23, 59);
      const disabled = cell > max;
      const isSel = selected && selected.y === viewY && selected.mo === viewMo && selected.d === day;
      const today = max.getFullYear() === viewY && max.getMonth() === viewMo && max.getDate() === day;
      const cls = [
        "contact-cal-day",
        isSel ? "is-selected" : "",
        today ? "is-today" : "",
        disabled ? "is-disabled" : "",
      ].filter(Boolean).join(" ");
      cells.push(`<button type="button" class="${cls}" data-day="${day}" ${disabled ? "disabled" : ""}>${day}</button>`);
    }
    return cells.join("");
  }

  function bindOccurredPicker(form, report) {
    const wrap = form.querySelector("[data-cal]");
    const hidden = form.querySelector('[name="occurred_at"]');
    if (!wrap || !hidden) return;
    const openBtn = wrap.querySelector("[data-cal-open]");
    const pop = wrap.querySelector("[data-cal-pop]");
    const grid = wrap.querySelector("[data-cal-grid]");
    const label = wrap.querySelector("[data-cal-month]");
    const hourEl = wrap.querySelector("[data-cal-hour]");
    const minEl = wrap.querySelector("[data-cal-min]");
    const nowVal = localDatetimeValue(new Date());
    if (!(report && report.public_id) && !hidden.value) hidden.value = nowVal;
    hidden.value = clampOccurredAt(hidden.value, new Date());
    let view = parseLocalParts(hidden.value);
    const paintBtn = () => {
      openBtn.textContent = prettyDatetime(hidden.value);
    };
    const paintGrid = () => {
      label.textContent = `${MONTH_NAMES[view.mo]} ${view.y}`;
      grid.innerHTML = calendarGridHtml(view.y, view.mo, parseLocalParts(hidden.value));
      hourEl.value = pad2(parseLocalParts(hidden.value).h);
      minEl.value = pad2(parseLocalParts(hidden.value).mi);
      paintBtn();
    };
    const setValue = (next) => {
      hidden.value = clampOccurredAt(partsToValue(next), new Date());
      view = parseLocalParts(hidden.value);
      paintGrid();
    };
    wrap.querySelector("[data-cal-prev]").addEventListener("click", () => {
      view.mo -= 1;
      if (view.mo < 0) { view.mo = 11; view.y -= 1; }
      paintGrid();
    });
    wrap.querySelector("[data-cal-next]").addEventListener("click", () => {
      view.mo += 1;
      if (view.mo > 11) { view.mo = 0; view.y += 1; }
      paintGrid();
    });
    grid.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-day]");
      if (!btn || btn.disabled) return;
      const cur = parseLocalParts(hidden.value);
      cur.y = view.y;
      cur.mo = view.mo;
      cur.d = Number(btn.getAttribute("data-day"));
      setValue(cur);
    });
    const onTime = () => {
      const cur = parseLocalParts(hidden.value);
      cur.h = Math.max(0, Math.min(23, Number(hourEl.value) || 0));
      cur.mi = Math.max(0, Math.min(59, Number(minEl.value) || 0));
      setValue(cur);
    };
    hourEl.addEventListener("change", onTime);
    minEl.addEventListener("change", onTime);
    wrap.querySelector("[data-cal-now]").addEventListener("click", () => {
      hidden.value = localDatetimeValue(new Date());
      view = parseLocalParts(hidden.value);
      paintGrid();
    });
    wrap.querySelector("[data-cal-done]").addEventListener("click", () => {
      pop.hidden = true;
    });
    openBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      pop.hidden = !pop.hidden;
      if (!pop.hidden) paintGrid();
    });
    document.addEventListener("click", (event) => {
      if (!wrap.contains(event.target)) pop.hidden = true;
    });
    paintGrid();
  }

  const DEFAULT_API_BASE = "https://sentry.wildknightsquadron.com";

  function resolveApiBase() {
    const sentryApi = window.SentryApi || (typeof SentryApi !== "undefined" ? SentryApi : null);
    const raw = sentryApi && typeof sentryApi.baseUrl === "function" ? sentryApi.baseUrl() : "";
    const base = String(raw || DEFAULT_API_BASE).replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(base)) return DEFAULT_API_BASE;
    return base;
  }

  async function api(path, opts) {
    const sentryApi = window.SentryApi || (typeof SentryApi !== "undefined" ? SentryApi : null);
    if (sentryApi && typeof sentryApi.request === "function") {
      try {
        return await sentryApi.request(path, opts || {});
      } catch (err) {
        throw new Error(err && err.message ? err.message : "Failed to fetch");
      }
    }
    const method = String((opts && opts.method) || "GET").toUpperCase();
    const hasBody = Boolean(opts && opts.body != null && opts.body !== "");
    const headers = { Accept: "application/json" };
    // file:// Overlay windows are a cross-origin fetch. Content-Type on GET
    // forces a CORS preflight that SENTRY-API rejects → "Failed to fetch".
    if (hasBody || (method !== "GET" && method !== "HEAD")) {
      headers["Content-Type"] = "application/json";
    }
    const base = resolveApiBase();
    let res;
    try {
      res = await fetch(`${base}${path}`, {
        credentials: "omit",
        ...opts,
        headers,
      });
    } catch (err) {
      throw new Error(err && err.message ? err.message : "Failed to fetch");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || res.statusText || `HTTP ${res.status}`);
    return data;
  }

  const state = { catalog: { ships: [], locations: [] }, identities: [] };
  let booted = false;

  function reportIdFromPath() {
    const m = String(window.location.pathname || "").match(/\/contact\/([A-Za-z0-9]{3}-[A-Za-z0-9]{3}-[A-Za-z0-9]{4})\/?$/i);
    if (m) return m[1].toUpperCase();
    try {
      const raw = new URLSearchParams(window.location.search).get("view") || "";
      const hit = raw.match(/^([A-Za-z0-9]{3}-[A-Za-z0-9]{3}-[A-Za-z0-9]{4})$/i);
      return hit ? hit[1].toUpperCase() : "";
    } catch (err) {
      return "";
    }
  }

  function goToReport(id) {
    const pid = String(id || "").toUpperCase();
    if (!pid) return;
    if (window.sentryOverlay && !/^https?:/i.test(window.location.protocol)) {
      const url = new URL(window.location.href);
      url.search = `?view=${encodeURIComponent(pid)}`;
      window.location.replace(url.toString());
      return;
    }
    window.location.href = `/contact/${pid}`;
  }

  function editIdFromQuery() {
    try {
      const raw = new URLSearchParams(window.location.search).get("edit") || "";
      const m = raw.match(/^([A-Za-z0-9]{3}-[A-Za-z0-9]{3}-[A-Za-z0-9]{4})$/i);
      return m ? m[1].toUpperCase() : "";
    } catch (err) {
      return "";
    }
  }

  function auditIdFromQuery() {
    try {
      const raw = new URLSearchParams(window.location.search).get("audit") || "";
      const m = raw.match(/^([A-Za-z0-9]{3}-[A-Za-z0-9]{3}-[A-Za-z0-9]{4})$/i);
      return m ? m[1].toUpperCase() : "";
    } catch (err) {
      return "";
    }
  }

  function avatarImg(url, label, type) {
    const letter = String(label || "?").trim().charAt(0).toUpperCase() || "?";
    const kind = type === "organization" ? "org" : "player";
    const cls = kind === "org" ? "contact-av contact-av-org intel-avatar" : "contact-av intel-avatar";
    let src = url;
    if (src && window.SentryApi && SentryApi.avatar) src = SentryApi.avatar(src, "") || src;
    src = String(src || "").trim();
    if (!src) {
      return `<span class="${cls} is-fallback" aria-hidden="true"><span class="contact-av-letter">${escapeHtml(letter)}</span></span>`;
    }
    return `<span class="${cls}" aria-hidden="true"><img src="${escapeHtml(src)}" alt="" title="${escapeHtml(label || "")}" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('is-fallback')"><span class="contact-av-letter">${escapeHtml(letter)}</span></span>`;
  }

  function kindMark(type) {
    if (type === "organization") {
      return `<svg class="intel-kind-icon org" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="4.3" r="2.15"/><path d="M4.3 11.5c.35-2.05 1.75-3.15 3.7-3.15s3.35 1.1 3.7 3.15"/><circle cx="3.35" cy="5.7" r="1.75"/><path d="M0.55 12.5c.25-1.7 1.35-2.65 2.8-2.65.95 0 1.75.5 2.25 1.3"/><circle cx="12.65" cy="5.7" r="1.75"/><path d="M10.4 11.15c.5-.8 1.3-1.3 2.25-1.3 1.45 0 2.55.95 2.8 2.65"/></svg>`;
    }
    if (type === "group") {
      return `<svg class="intel-kind-icon group" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.4l1.05 3.22h3.39l-2.74 1.99.99 3.25L8 7.9l-2.69 1.96.99-3.25-2.74-1.99h3.39z"/><path d="M3.2 8.6l.7 2.14h2.26l-1.83 1.33.66 2.16L3.2 13.1l-1.79 1.29.66-2.16-1.83-1.33h2.26z"/><path d="M12.8 8.6l.7 2.14h2.26l-1.83 1.33.66 2.16-1.79-1.29-1.79 1.29.66-2.16-1.83-1.33h2.26z"/></svg>`;
    }
    return `<svg class="intel-kind-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.1" r="3.2"/><path d="M2.2 14.6c.5-3.4 2.7-5.2 5.8-5.2s5.3 1.8 5.8 5.2"/></svg>`;
  }

  function identityType(key) {
    const k = String(key || "user");
    if (k.startsWith("org:")) return "organization";
    if (k.startsWith("group:")) return "group";
    return "citizen";
  }

  function optionMarkup(item) {
    const type = item.type || "";
    const av = (type === "citizen" || type === "organization")
      ? avatarImg(item.avatar_url, item.label, type)
      : "";
    const mark = type ? kindMark(type) : "";
    return `<button type="button" class="intel-ac-option" data-id="${escapeHtml(item.id)}">${mark}${av}<span class="intel-ac-label">${escapeHtml(item.label)}</span></button>`;
  }

  function locIndex() {
    const map = {};
    (state.catalog.locations || []).forEach((row) => { map[row.name] = row; });
    return map;
  }

  function locationPath(name) {
    const map = locIndex();
    const chain = [];
    const seen = new Set();
    let cur = map[name];
    if (!cur) return name;
    while (cur && !seen.has(cur.name)) {
      seen.add(cur.name);
      chain.unshift(cur.name);
      cur = cur.parent ? map[cur.parent] : null;
    }
    return chain.join(" > ");
  }

  function locationSearchHay(row) {
    return `${locationPath(row.name)} ${row.name}`.toLowerCase();
  }

  function chipPlayers(host, handle, avatarUrl) {
    chipForce(host, { type: "citizen", id: handle, handle, avatar_url: avatarUrl, label: handle });
  }

  function chipForce(host, item) {
    const type = (item.type || item.kind || item.to_type) === "organization" ? "organization" : "citizen";
    const id = type === "organization"
      ? (item.org_sid || item.id || item.to_id || "")
      : (item.handle || item.id || item.to_id || "");
    if (!id) return;
    const key = `${type}:${String(id).toLowerCase()}`;
    if (host.querySelector(`[data-key="${CSS.escape(key)}"]`)) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip intel-ac-chip";
    btn.setAttribute("data-key", key);
    btn.setAttribute("data-type", type);
    btn.setAttribute("data-id", id);
    const label = type === "organization"
      ? (item.org_name || item.label || id)
      : (item.handle || id);
    const avUrl = type === "organization"
      ? (item.org_avatar || item.avatar_url)
      : item.avatar_url;
    const av = avatarImg(avUrl, label, type);
    btn.innerHTML = `${kindMark(type)}${av}${escapeHtml(label)} ×`;
    btn.addEventListener("click", () => btn.remove());
    host.appendChild(btn);
  }

  function collectPlayers(host) {
    return Array.from(host.querySelectorAll("[data-type][data-id]")).map((el) => ({
      type: el.getAttribute("data-type"),
      id: el.getAttribute("data-id"),
    }));
  }

  function shipChip(host, name, qty) {
    const key = name.toLowerCase();
    let row = host.querySelector(`[data-ship="${CSS.escape(key)}"]`);
    if (row) {
      const n = Number(row.getAttribute("data-qty") || 1) + (qty || 1);
      row.setAttribute("data-qty", String(n));
      row.querySelector("[data-qty-label]").textContent = `x${n}`;
      return;
    }
    row = document.createElement("div");
    row.className = "contact-ship-chip";
    row.setAttribute("data-ship", key);
    row.setAttribute("data-name", name);
    row.setAttribute("data-qty", String(qty || 1));
    row.innerHTML = `
      <button type="button" class="ghost" data-ship-dec aria-label="decrease">−</button>
      <span>${escapeHtml(name)} <em data-qty-label>x${qty || 1}</em></span>
      <button type="button" class="ghost" data-ship-inc aria-label="increase">+</button>`;
    row.querySelector("[data-ship-dec]").addEventListener("click", () => {
      const n = Number(row.getAttribute("data-qty") || 1) - 1;
      if (n < 1) row.remove();
      else {
        row.setAttribute("data-qty", String(n));
        row.querySelector("[data-qty-label]").textContent = `x${n}`;
      }
    });
    row.querySelector("[data-ship-inc]").addEventListener("click", () => {
      const n = Math.min(99, Number(row.getAttribute("data-qty") || 1) + 1);
      row.setAttribute("data-qty", String(n));
      row.querySelector("[data-qty-label]").textContent = `x${n}`;
    });
    host.appendChild(row);
  }

  function collectShips(host) {
    return Array.from(host.querySelectorAll("[data-name]")).map((el) => ({
      name: el.getAttribute("data-name"),
      qty: Number(el.getAttribute("data-qty") || 1),
    }));
  }

  function filterList(items, q, key) {
    const needle = q.toLowerCase();
    return items.filter((item) => String(key ? item[key] : item).toLowerCase().includes(needle)).slice(0, 12);
  }

  function rankSuggestLocal(results, query, limit) {
    const q = String(query || "").trim().toLowerCase();
    const cap = Number(limit) > 0 ? Number(limit) : 12;
    const rows = (Array.isArray(results) ? results : []).map((item, idx) => {
      const keys = [item && item.id, item && item.handle, item && item.label, item && item.name, item && item.org_sid]
        .filter(Boolean).map((v) => String(v).toLowerCase());
      const exact = Boolean(q) && keys.some((k) => k === q);
      let pct = 0;
      if (exact) pct = 100;
      else if (keys.some((k) => k.startsWith(q))) pct = 90;
      else if (keys.some((k) => k.includes(q))) pct = 55;
      const sim = Number(item && (item.sim != null ? item.sim : item.match_pct));
      if (Number.isFinite(sim) && !exact) {
        const api = sim > 1 ? Math.min(99, sim) : sim * 100;
        if (api > pct) pct = api;
      }
      return { item, idx, exact, pct };
    });
    rows.sort((a, b) => {
      if (a.exact !== b.exact) return a.exact ? -1 : 1;
      if (b.pct !== a.pct) return b.pct - a.pct;
      return a.idx - b.idx;
    });
    return rows.slice(0, cap).map((r) => r.item);
  }

  function bindSuggest(input, results, onPick, loader, opts) {
    const SentryTypeahead = (typeof globalThis !== "undefined" && globalThis.SentryTypeahead)
      || (typeof window !== "undefined" && window.SentryTypeahead)
      || null;
    if (!SentryTypeahead || !SentryTypeahead.bind) return;
    return SentryTypeahead.bind(input, results, onPick, loader, Object.assign({
      optionMarkup,
      debounceMs: 150,
    }, opts || {}));
  }

  async function confirmCitizen(handle) {
    const sentryApi = window.SentryApi || (typeof SentryApi !== "undefined" ? SentryApi : null);
    let data;
    if (sentryApi && typeof sentryApi.citizen === "function") {
      data = await sentryApi.citizen(handle);
    } else {
      data = await api(`/api/v1/citizens/${encodeURIComponent(handle)}`);
    }
    const profile = (data && data.profile) || data || {};
    const resolved = profile.handle || profile.rsi_handle || handle;
    if (!resolved) throw new Error(`${handle} is not a SENTRY citizen.`);
    return {
      handle: resolved,
      avatar_url: profile.avatar_url || profile.thumbnail || "",
    };
  }

  function identityFace(id) {
    const type = identityType(id.key);
    const av = (type === "citizen" || type === "organization")
      ? avatarImg(id.avatar_url, id.label, type)
      : "";
    return `${kindMark(type)}${av}<span>${escapeHtml(id.label)}</span>`;
  }

  function formMarkup(identities, report) {
    const editing = Boolean(report && report.public_id);
    const firstKey = (identities && identities[0] && identities[0].key) || "user";
    const asKey = editing && report.org_sid ? `org:${report.org_sid}` : firstKey;
    const nowVal = localDatetimeValue(new Date());
    return `
      <form class="intel-form contact-form" id="contact-form" data-edit="${escapeHtml(editing ? report.public_id : "")}">
        <h2>${editing ? `Edit ${escapeHtml(report.public_id)}` : "New contact report"}</h2>
        <label${editing ? " hidden" : ""}>Post as
          <div class="contact-postas" data-as-wrap>
            <button type="button" class="contact-postas-btn" data-as-toggle></button>
            <div class="intel-ac-results contact-postas-menu" data-as-menu hidden></div>
            <input type="hidden" name="as" value="${escapeHtml(asKey)}">
          </div>
        </label>
        <label>When it happened
          <div class="contact-cal" data-cal>
            <button type="button" class="contact-cal-btn" data-cal-open aria-haspopup="dialog">Pick date and time</button>
            <input type="hidden" name="occurred_at" value="${editing ? "" : escapeHtml(nowVal)}">
            <div class="contact-cal-pop" data-cal-pop hidden role="dialog" aria-label="Choose date and time">
              <div class="contact-cal-nav">
                <button type="button" data-cal-prev aria-label="Previous month">‹</button>
                <strong data-cal-month></strong>
                <button type="button" data-cal-next aria-label="Next month">›</button>
              </div>
              <div class="contact-cal-dow">${DOW.map((d) => `<span>${d}</span>`).join("")}</div>
              <div class="contact-cal-grid" data-cal-grid></div>
              <div class="contact-cal-time">
                <label>Hour
                  <select data-cal-hour>${Array.from({ length: 24 }, (_, i) => `<option value="${pad2(i)}">${pad2(i)}</option>`).join("")}</select>
                </label>
                <label>Minute
                  <select data-cal-min>${Array.from({ length: 60 }, (_, i) => `<option value="${pad2(i)}">${pad2(i)}</option>`).join("")}</select>
                </label>
              </div>
              <div class="contact-cal-actions">
                <button type="button" class="ghost" data-cal-now>Now</button>
                <button type="button" data-cal-done>Done</button>
              </div>
            </div>
          </div>
        </label>
        <label>Location
          <div class="intel-ac-chips" data-loc-chip hidden></div>
          <input class="intel-ac-input" name="location" data-ac="location" placeholder="System > Planet > Location" autocomplete="off">
          <input type="hidden" name="location_value">
          <div class="intel-ac-results" data-ac-results="location" hidden></div>
          <span class="muted" data-loc-warn></span>
        </label>
        <label class="intel-note-compose">Contact initial activity
          <textarea name="hostile_activity" rows="3" maxlength="8000" required placeholder="What the non-friendly elements were doing. Type @ to mention."></textarea>
          <div class="intel-mention-results" data-mention-results hidden></div>
        </label>
        <label class="intel-note-compose">Friendly initial activity
          <textarea name="friendly_activity" rows="3" maxlength="8000" required placeholder="What friendly elements were doing. Type @ to mention."></textarea>
          <div class="intel-mention-results" data-mention-results hidden></div>
        </label>
        <label class="intel-note-compose">Contact outcome
          <textarea name="outcome" rows="3" maxlength="8000" required placeholder="Type @ to mention."></textarea>
          <div class="intel-mention-results" data-mention-results hidden></div>
        </label>
        <section class="contact-forces">
          <h3>Force Compositions</h3>
          <div class="contact-forces-grid">
            <div class="contact-force-panel contact-force-friendly">
              <h4>Friendly</h4>
              <label>Players / orgs <span class="muted">(optional — orgs list without pulling the roster)</span>
                <div class="intel-ac-chips" data-chips="friendly-players"></div>
                <input class="intel-ac-input" data-ac="friendly-players" placeholder="Handle or org SID" autocomplete="off">
                <div class="intel-ac-results" data-ac-results="friendly-players" hidden></div>
                <span class="muted" data-field-status></span>
              </label>
              <label>Ships <span class="muted">(optional)</span>
                <div class="contact-ship-list" data-chips="friendly-ships"></div>
                <input class="intel-ac-input" data-ac="friendly-ships" placeholder="Ship name, Enter to add" autocomplete="off">
                <div class="intel-ac-results" data-ac-results="friendly-ships" hidden></div>
              </label>
            </div>
            <div class="contact-force-panel contact-force-hostile">
              <h4>Non-friendly</h4>
              <label>Players / orgs <span class="muted">(optional — orgs list without pulling the roster)</span>
                <div class="intel-ac-chips" data-chips="hostile-players"></div>
                <input class="intel-ac-input" data-ac="hostile-players" placeholder="Handle or org SID" autocomplete="off">
                <div class="intel-ac-results" data-ac-results="hostile-players" hidden></div>
                <span class="muted" data-field-status></span>
              </label>
              <label>Ships
                <div class="contact-ship-list" data-chips="hostile-ships"></div>
                <input class="intel-ac-input" data-ac="hostile-ships" placeholder="Ship name, Enter to add" autocomplete="off">
                <div class="intel-ac-results" data-ac-results="hostile-ships" hidden></div>
              </label>
            </div>
          </div>
        </section>
        <label>Share with <span class="muted">(empty = private)</span>
          <div data-dissem-picker="share"></div>
          <div class="intel-ac-chips" data-chips="share"></div>
          <input class="intel-ac-input" data-ac="share" placeholder="citizens, orgs, Share Groups" autocomplete="off">
          <div class="intel-ac-results" data-ac-results="share" hidden></div>
        </label>
        <label class="contact-contributors-field" id="contact-contributors">Contributors <span class="muted">(can edit this report; cannot delete)</span>
          <div class="intel-ac-chips" data-chips="contributors"></div>
          <input class="intel-ac-input" data-ac="contributors" placeholder="citizens, orgs, groups" autocomplete="off">
          <div class="intel-ac-results" data-ac-results="contributors" hidden></div>
        </label>
        <button type="submit">${editing ? "Save report" : "Submit report"}</button>
        <p class="muted" id="contact-status"></p>
      </form>`;
  }

  function bindForm(root, report) {
    const form = root.querySelector("#contact-form");
    if (!form) return;
    if (window.SentryMentions) {
      SentryMentions.bind(form, {
        selector: "textarea[name='hostile_activity'], textarea[name='friendly_activity'], textarea[name='outcome']",
      });
    }
    const locInput = form.querySelector('[data-ac="location"]');
    const locWarn = form.querySelector("[data-loc-warn]");
    const locChip = form.querySelector("[data-loc-chip]");
    const locHidden = form.querySelector("[name=location_value]");
    const asSel = form.querySelector("[name=as]");
    const asToggle = form.querySelector("[data-as-toggle]");
    const asMenu = form.querySelector("[data-as-menu]");
    const locLabel = locInput.closest("label");
    const paintAs = () => {
      const id = (state.identities || []).find((i) => i.key === asSel.value) || state.identities[0] || { key: "user", label: "Personal" };
      asToggle.innerHTML = identityFace(id);
    };
    asToggle.addEventListener("click", (event) => {
      event.stopPropagation();
      asMenu.hidden = !asMenu.hidden;
      if (!asMenu.hidden) {
        asMenu.innerHTML = (state.identities || []).map((id) =>
          `<button type="button" class="intel-ac-option" data-as-key="${escapeHtml(id.key)}">${identityFace(id)}</button>`
        ).join("");
        asMenu.querySelectorAll("[data-as-key]").forEach((btn) => {
          btn.addEventListener("click", () => {
            asSel.value = btn.getAttribute("data-as-key");
            asMenu.hidden = true;
            paintAs();
          });
        });
      }
    });
    document.addEventListener("click", (event) => {
      if (!form.contains(event.target)) asMenu.hidden = true;
    });
    paintAs();
    const clearLocation = () => {
      locHidden.value = "";
      locChip.hidden = true;
      locChip.innerHTML = "";
      locInput.hidden = false;
      locInput.value = "";
      locWarn.textContent = "";
      if (locLabel) locLabel.classList.remove("contact-loc-set");
      const results = form.querySelector('[data-ac-results="location"]');
      if (results) { results.hidden = true; results.innerHTML = ""; }
      locInput.focus();
    };
    const setLocationChip = (rawName) => {
      const name = String(rawName || "").trim();
      if (!name) return;
      const matched = (state.catalog.locations || []).some((l) => String(l.name).toLowerCase() === name.toLowerCase());
      const path = matched ? locationPath(name) : name;
      locHidden.value = path;
      locChip.hidden = false;
      locChip.innerHTML = `<button type="button" class="chip intel-ac-chip contact-loc-chip">${escapeHtml(path)} <span aria-label="clear">×</span></button>`;
      locChip.querySelector("button").addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        clearLocation();
      });
      locInput.hidden = true;
      locInput.value = "";
      const results = form.querySelector('[data-ac-results="location"]');
      if (results) { results.hidden = true; results.innerHTML = ""; }
      if (locLabel) locLabel.classList.add("contact-loc-set");
      locWarn.textContent = matched ? "" : "Not a catalog match — stored as free text.";
    };

    const suggestForce = async (q) => {
      const data = await api(`/api/v1/intel/suggest?q=${encodeURIComponent(q)}`);
      const mapped = (data.results || []).filter((r) => r.type === "citizen" || r.type === "organization").map((r) => ({
        id: r.id,
        label: r.type === "organization" ? `${r.label} (${r.id})` : `${r.label} (${r.id})`,
        type: r.type,
        avatar_url: r.avatar_url,
        sim: r.sim,
        handle: r.handle || (r.type === "citizen" ? r.id : undefined),
        org_sid: r.org_sid || (r.type === "organization" ? r.id : undefined),
      }));
      return rankSuggestLocal(mapped, q, 12);
    };
    const pickForce = (selector) => async (item) => {
      const host = form.querySelector(selector);
      if (item.enter) {
        const hits = await suggestForce(item.id);
        const exact = hits.find((h) => String(h.id).toLowerCase() === String(item.id).toLowerCase());
        if (exact) {
          chipForce(host, exact);
          return;
        }
        const cit = await confirmCitizen(item.id);
        chipForce(host, { type: "citizen", id: cit.handle, handle: cit.handle, avatar_url: cit.avatar_url, label: cit.handle });
        return;
      }
      chipForce(host, item);
    };
    bindSuggest(form.querySelector('[data-ac="hostile-players"]'), form.querySelector('[data-ac-results="hostile-players"]'), pickForce('[data-chips="hostile-players"]'), suggestForce);
    bindSuggest(form.querySelector('[data-ac="friendly-players"]'), form.querySelector('[data-ac-results="friendly-players"]'), pickForce('[data-chips="friendly-players"]'), suggestForce);
    bindSuggest(form.querySelector('[data-ac="hostile-ships"]'), form.querySelector('[data-ac-results="hostile-ships"]'), (item) => {
      shipChip(form.querySelector('[data-chips="hostile-ships"]'), item.label || item.id, 1);
    }, async (q) => filterList(state.catalog.ships || [], q).map((n) => ({ id: n, label: n })));
    bindSuggest(form.querySelector('[data-ac="friendly-ships"]'), form.querySelector('[data-ac-results="friendly-ships"]'), (item) => {
      shipChip(form.querySelector('[data-chips="friendly-ships"]'), item.label || item.id, 1);
    }, async (q) => filterList(state.catalog.ships || [], q).map((n) => ({ id: n, label: n })));
    bindSuggest(form.querySelector('[data-ac="location"]'), form.querySelector('[data-ac-results="location"]'), (item) => {
      setLocationChip(item.id || item.label);
    }, async (q) => {
      try {
        const data = await api(`/api/v1/intel/contact-reports/locations?q=${encodeURIComponent(q)}`);
        const rows = (data && data.locations) || [];
        if (rows.length) return rankSuggestLocal(rows.map((r) => ({ id: r.id || r.name, label: r.label || r.name, name: r.name || r.id })), q, 12);
      } catch { /* catalog fallback */ }
      const needle = String(q || "").toLowerCase();
      return (state.catalog.locations || [])
        .filter((row) => locationSearchHay(row).includes(needle))
        .slice(0, 12)
        .map((row) => ({ id: row.name, label: locationPath(row.name) }));
    });
    const addAclChip = (selector) => (item) => {
      const box = form.querySelector(selector);
      const type = item.type || item.to_type || "citizen";
      const id = item.id || item.to_id;
      if (!id) return;
      const key = `${type}:${id}`;
      if (box.querySelector(`[data-key="${CSS.escape(key)}"]`)) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip intel-ac-chip";
      btn.setAttribute("data-key", key);
      btn.setAttribute("data-type", type);
      btn.setAttribute("data-id", id);
      const av = (type === "citizen" || type === "organization")
        ? avatarImg(item.avatar_url, item.label || id, type)
        : "";
      btn.innerHTML = `${kindMark(type)}${av}${escapeHtml(item.label || id)} ×`;
      btn.addEventListener("click", () => btn.remove());
      box.appendChild(btn);
    };
    const addShareChip = addAclChip('[data-chips="share"]');
    const addContributorChip = addAclChip('[data-chips="contributors"]');
    const suggestAcl = async (q) => {
      const data = await api(`/api/v1/intel/suggest?q=${encodeURIComponent(q)}`);
      let results = (data.results || []).map((r) => ({
        id: r.id, type: r.type, label: r.label || r.id, avatar_url: r.avatar_url,
      }));
      if (window.SentryDissemination && SentryDissemination.mergeShareSuggest) {
        // Sharing and contributor pickers: hide groups the user cannot share
        // into (shareOnly). Existing shares on an edit form are chips added
        // from the stored report and are never filtered here.
        results = await SentryDissemination.mergeShareSuggest(api, q, results, { shareOnly: true });
      }
      return results;
    };
    bindSuggest(form.querySelector('[data-ac="share"]'), form.querySelector('[data-ac-results="share"]'), addShareChip, suggestAcl);
    bindSuggest(form.querySelector('[data-ac="contributors"]'), form.querySelector('[data-ac-results="contributors"]'), addContributorChip, suggestAcl);

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const status = document.getElementById("contact-status");
      const shares = Array.from(form.querySelectorAll('[data-chips="share"] [data-type]')).map((el) => ({
        to_type: el.getAttribute("data-type"),
        to_id: el.getAttribute("data-id"),
      }));
      const contributors = Array.from(form.querySelectorAll('[data-chips="contributors"] [data-type]')).map((el) => ({
        to_type: el.getAttribute("data-type"),
        to_id: el.getAttribute("data-id"),
      }));
      const editing = (form.getAttribute("data-edit") || "").trim();
      const body = {
        as: form.querySelector('[name="as"]').value,
        hostile_players: collectPlayers(form.querySelector('[data-chips="hostile-players"]')),
        friendly_players: collectPlayers(form.querySelector('[data-chips="friendly-players"]')),
        hostile_ships: collectShips(form.querySelector('[data-chips="hostile-ships"]')),
        friendly_ships: collectShips(form.querySelector('[data-chips="friendly-ships"]')),
        location: (locHidden.value || locInput.value).trim(),
        occurred_at: clampOccurredAt(form.querySelector('[name="occurred_at"]').value, new Date()),
        hostile_activity: form.querySelector('[name="hostile_activity"]').value,
        friendly_activity: form.querySelector('[name="friendly_activity"]').value,
        outcome: form.querySelector('[name="outcome"]').value,
        shares,
        contributors,
      };
      try {
        const saved = await api(
          editing
            ? `/api/v1/intel/contact-reports/${encodeURIComponent(editing)}`
            : "/api/v1/intel/contact-reports",
          {
            method: editing ? "PATCH" : "POST",
            body: JSON.stringify(body),
          }
        );
        goToReport(saved.public_id);
      } catch (err) {
        if (status) status.textContent = err.message || "Save failed.";
      }
    });

    if (report && report.public_id) {
      const occurred = String(report.occurred_at || report.created_at || "").slice(0, 16);
      if (occurred) form.querySelector('[name="occurred_at"]').value = occurred.replace(" ", "T");
      form.querySelector('[name="hostile_activity"]').value = report.hostile_activity || "";
      form.querySelector('[name="friendly_activity"]').value = report.friendly_activity || "";
      form.querySelector('[name="outcome"]').value = report.outcome || "";
      if (report.location) setLocationChip(report.location);
      asPlayers(report.hostile_players).forEach((p) => {
        chipForceEdit(form.querySelector('[data-chips="hostile-players"]'), p);
      });
      asPlayers(report.friendly_players).forEach((p) => {
        chipForceEdit(form.querySelector('[data-chips="friendly-players"]'), p);
      });
      (report.hostile_ships || []).forEach((s) => {
        shipChip(form.querySelector('[data-chips="hostile-ships"]'), s.name, s.qty || 1);
      });
      (report.friendly_ships || []).forEach((s) => {
        shipChip(form.querySelector('[data-chips="friendly-ships"]'), s.name, s.qty || 1);
      });
      (report.shares || []).forEach((s) => {
        addShareChip({
          type: s.to_type || s.type,
          id: s.to_id || s.id,
          label: s.label || s.to_id || s.id,
          avatar_url: s.avatar_url,
        });
      });
      (report.contributors || []).forEach((s) => {
        addContributorChip({
          type: s.to_type || s.type,
          id: s.to_id || s.id,
          label: s.label || s.to_id || s.id,
          avatar_url: s.avatar_url,
        });
      });
      if (window.SentryDissemination) {
        SentryDissemination.mount(form.querySelector("[data-dissem-picker]"), {
          api,
          skipPrefill: true,
          applyDestinations: (rows) => {
            const box = form.querySelector('[data-chips="share"]');
            if (box) box.innerHTML = "";
            (rows || []).forEach((s) => addShareChip({
              type: s.to_type || s.type,
              id: s.to_id || s.id,
              label: s.label || s.to_id || s.id,
              avatar_url: s.avatar_url,
            }));
          },
        });
      }
    } else if (window.SentryDissemination) {
      const host = form.querySelector("[data-dissem-picker]");
      SentryDissemination.mount(host, {
        api,
        applyDestinations: (rows) => {
          const box = form.querySelector('[data-chips="share"]');
          if (box) box.innerHTML = "";
          (rows || []).forEach((s) => addShareChip({
            type: s.to_type || s.type,
            id: s.to_id || s.id,
            label: s.label || s.to_id || s.id,
            avatar_url: s.avatar_url,
          }));
        },
      });
    } else {
      api("/api/v1/intel/defaults").then((data) => {
        (data.defaults || []).forEach((s) => {
          addShareChip({
            type: s.to_type || s.type,
            id: s.to_id || s.id,
            label: s.to_id || s.id,
          });
        });
      }).catch(() => {});
    }
    bindOccurredPicker(form, report);
  }

  function asPlayers(rows) {
    if (!rows || !rows.length) return [];
    return rows.map((row) => (typeof row === "string" ? { handle: row } : row));
  }

  function chipForceEdit(host, p) {
    if (isListedOrg(p)) {
      chipForce(host, {
        type: "organization",
        org_sid: p.org_sid || p.id,
        org_name: p.org_name || p.label,
        org_avatar: p.org_avatar || p.avatar_url,
        listed: true,
      });
      return;
    }
    const handle = citizenHandle(p);
    if (!handle) return;
    chipForce(host, {
      type: "citizen",
      handle,
      avatar_url: p.avatar_url,
      label: handle,
    });
  }

  function citizenHandle(p) {
    if (!p || typeof p === "string") return String(p || "").trim();
    return String(p.handle || p.citizen_handle || p.rsi_handle || "").trim();
  }

  function isListedOrg(p) {
    if (!p) return false;
    const handle = citizenHandle(p);
    const kind = String(p.kind || p.type || p.to_type || "").toLowerCase();
    if (handle && kind !== "organization") return false;
    return kind === "organization" || Boolean(p.listed && (p.org_sid || p.id) && !handle);
  }

  function groupByOrg(players) {
    const groups = new Map();
    const ensure = (sid, name, avatar, listed) => {
      const key = sid || "none";
      if (!groups.has(key)) {
        groups.set(key, {
          org_sid: sid,
          org_name: name || (sid ? sid : "Unaffiliated"),
          org_avatar: avatar || "",
          players: [],
          listed: Boolean(listed),
        });
      } else {
        const g = groups.get(key);
        if (listed) g.listed = true;
        if (name) g.org_name = name;
        if (avatar) g.org_avatar = avatar;
      }
      return groups.get(key);
    };
    asPlayers(players).forEach((p) => {
      if (isListedOrg(p)) {
        const sid = String(p.org_sid || p.id || "").trim().toUpperCase();
        if (!sid) return;
        ensure(sid, p.org_name || p.label || sid, p.org_avatar || p.avatar_url || "", true);
        return;
      }
      const sid = String(p.org_sid || "").trim().toUpperCase();
      ensure(sid, p.org_name || (sid ? sid : "Unaffiliated"), p.org_avatar || "", false).players.push(p);
    });
    return [...groups.values()].sort((a, b) => String(a.org_name).localeCompare(String(b.org_name)));
  }

  function citizenHref(handle) {
    const h = String(handle || "").trim();
    return h ? `/citizens/${encodeURIComponent(h)}` : "";
  }

  function orgHref(sid) {
    const s = String(sid || "").trim();
    return s ? `/orgs/${encodeURIComponent(s)}` : "";
  }

  function linkedName(href, inner) {
    if (!href) return inner;
    return `<a href="${escapeHtml(href)}">${inner}</a>`;
  }

  function chipPlayer(p, side) {
    const handle = p.handle || "";
    const inner = `${avatarImg(p.avatar_url, handle, "citizen")}${escapeHtml(handle)}`;
    return `<span class="chip contact-chip-${side}">${linkedName(citizenHref(handle), inner)}</span>`;
  }

  function chipShip(s, side) {
    return `<span class="chip contact-chip-${side} contact-ship-view">${escapeHtml(s.name)} <em>x${s.qty || 1}</em></span>`;
  }

  function orgBlocks(players, side) {
    const groups = groupByOrg(players);
    if (!groups.length) return `<p class="muted">None listed.</p>`;
    return `<div class="contact-org-grid">${groups.map((g) => `
      <article class="contact-org-card">
        <h5>${linkedName(orgHref(g.org_sid), `${g.org_sid ? avatarImg(g.org_avatar, g.org_name, "organization") : kindMark("organization")}
          ${escapeHtml(g.org_name)}`)}${g.players.length ? ` <em>x${g.players.length}</em>` : ""}</h5>
        ${g.players.length ? `<ul>${g.players.map((p) =>
          `<li>${linkedName(citizenHref(p.handle), `${avatarImg(p.avatar_url, p.handle, "citizen")}${escapeHtml(p.handle || "")}`)}</li>`
        ).join("")}</ul>` : ""}
      </article>`).join("")}</div>`;
  }

  function shareChips(shares) {
    const rows = shares || [];
    if (!rows.length) return `<p class="muted">Author only (private).</p>`;
    return `<div class="contact-chip-row">${rows.map((s) => {
      const type = s.to_type || s.type || "citizen";
      const id = s.to_id || s.id || "";
      const label = s.label || id;
      const href = type === "organization"
        ? `/orgs/${encodeURIComponent(id)}`
        : type === "citizen"
          ? `/citizens/${encodeURIComponent(id)}`
          : "";
      const av = (type === "citizen" || type === "organization")
        ? avatarImg(s.avatar_url, label, type)
        : "";
      const inner = `${kindMark(type)}${av}${escapeHtml(label)}`;
      return `<span class="chip intel-ac-chip">${href ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner}</span>`;
    }).join("")}</div>`;
  }

  function shipBlocks(ships, side) {
    const rows = ships || [];
    if (!rows.length) return `<p class="muted">None listed.</p>`;
    return `<div class="contact-chip-row contact-ship-wrap">${rows.map((s) => chipShip(s, side)).join("")}</div>`;
  }

  function reportMentions(report) {
    const out = Array.isArray(report && report.mentions) ? report.mentions.slice() : [];
    const add = (type, id, token) => {
      const ident = String(id || "").trim();
      if (!ident) return;
      out.push({ mention_type: type, mention_id: ident, token: String(token || ident).replace(/\s+/g, "_") });
    };
    [].concat(report.friendly_players || [], report.hostile_players || []).forEach((p) => {
      if (!p) return;
      if (p.kind === "organization" || p.org_sid) {
        add("organization", p.org_sid || p.id, p.org_sid || p.org_name);
      } else if (p.handle) {
        add("citizen", p.handle, p.handle);
      }
    });
    return out;
  }

  function formatReportBody(text, report) {
    if (window.SentryMentions) {
      return SentryMentions.formatBody(text || "", reportMentions(report), {
        overlay: Boolean(window.sentryOverlay),
      });
    }
    return escapeHtml(text || "");
  }

  function renderReport(root, report) {
    const overlay = window.sentryOverlay && !/^https?:/i.test(window.location.protocol);
    const editHref = overlay
      ? `?edit=${encodeURIComponent(report.public_id)}`
      : `/contact.html?edit=${encodeURIComponent(report.public_id)}`;
    const auditHref = overlay
      ? `?audit=${encodeURIComponent(report.public_id)}`
      : `/contact.html?audit=${encodeURIComponent(report.public_id)}`;
    const editBtn = report.can_edit
      ? `<a class="button" href="${editHref}">Edit</a>`
      : "";
    const delMarkup = report.can_delete
      ? `<button type="button" class="ghost" data-del-report="${escapeHtml(report.public_id)}">Delete report</button>`
      : "";
    const edit = (editBtn || delMarkup)
      ? `<p class="contact-view-actions">${editBtn}${delMarkup}</p>`
      : "";
    root.innerHTML = `
      <article class="contact-permalink">
        <p class="eyebrow">Contact report</p>
        <h1>${escapeHtml(report.public_id)}</h1>
        <dl class="contact-times">
          <div><dt>When it happened</dt><dd>${escapeHtml(fmtTs(report.occurred_at || report.created_at))}</dd></div>
          <div><dt>First posted</dt><dd>${escapeHtml(fmtTs(report.posted_at || report.created_at))}</dd></div>
          <div><dt>Last updated</dt><dd>${escapeHtml(fmtTs(report.updated_at || report.posted_at || report.created_at))}</dd></div>
        </dl>
        <p class="muted">${report.private ? "private · " : ""}<a href="/contact/${escapeHtml(report.public_id)}">permalink</a>
          · <a href="${auditHref}">audit log</a></p>
        <p class="contact-view-loc"><strong>Location</strong>
          ${escapeHtml(report.location || "—")}
          ${report.location_matched ? "" : (report.location ? " <em class='muted'>(not a catalog match)</em>" : "")}</p>
        <p><strong>Share with</strong></p>
        ${shareChips(report.shares)}
        <p><strong>Contributors</strong></p>
        ${shareChips(report.contributors)}
        <div class="contact-view-forces">
          <section class="contact-force-panel contact-force-friendly">
            <h3>Friendly</h3>
            <h4>Initial activity</h4>
            <p class="intel-note-body">${formatReportBody(report.friendly_activity, report)}</p>
            <h4>Players / orgs</h4>
            ${orgBlocks(report.friendly_players, "friendly")}
            <h4>Ships</h4>
            ${shipBlocks(report.friendly_ships, "friendly")}
          </section>
          <section class="contact-force-panel contact-force-hostile">
            <h3>Non-friendly</h3>
            <h4>Initial activity</h4>
            <p class="intel-note-body">${formatReportBody(report.hostile_activity, report)}</p>
            <h4>Players / orgs</h4>
            ${orgBlocks(report.hostile_players, "hostile")}
            <h4>Ships</h4>
            ${shipBlocks(report.hostile_ships, "hostile")}
          </section>
        </div>
        <h2>Outcome</h2>
        <p class="intel-note-body">${formatReportBody(report.outcome, report)}</p>
        ${edit}
      </article>`;
    const delBtn = root.querySelector("[data-del-report]");
    if (delBtn) {
      delBtn.addEventListener("click", async () => {
        const id = delBtn.getAttribute("data-del-report");
        if (!id) return;
        if (!window.confirm(`Delete contact report ${id}? This cannot be undone.`)) return;
        try {
          await api(`/api/v1/intel/contact-reports/${encodeURIComponent(id)}`, { method: "DELETE" });
          if (window.sentryOverlay && !/^https?:/i.test(window.location.protocol)) {
            window.location.search = "";
            window.location.reload();
          } else {
            window.location.href = "/contact.html";
          }
        } catch (err) {
          window.alert(err.message || "Delete failed.");
        }
      });
    }
    if (window.SentryMentions && SentryMentions.bindProfileClicks) SentryMentions.bindProfileClicks(root);
  }

  const FIELD_LABELS = {
    location: "Location",
    occurred_at: "When it happened",
    hostile_activity: "Contact initial activity",
    friendly_activity: "Friendly initial activity",
    outcome: "Outcome",
    hostile_players: "Non-friendly players",
    friendly_players: "Friendly players",
    hostile_ships: "Non-friendly ships",
    friendly_ships: "Friendly ships",
    shares: "Share with",
    contributors: "Contributors",
  };

  function formatAuditValue(field, value) {
    if (value == null || value === "") return "—";
    if (Array.isArray(value)) {
      if (!value.length) return "—";
      if (field === "shares" || field === "contributors") {
        return value.map((row) => `${row.to_type || row.type || ""}:${row.to_id || row.id || ""}`).join(", ");
      }
      if (field.endsWith("_ships")) {
        return value.map((row) => `${row.name} x${row.qty || 1}`).join(", ");
      }
      return value.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join(", ");
    }
    if (typeof value === "object") return JSON.stringify(value);
    return String(value);
  }

  function renderAudit(root, publicId, data) {
    const back = `/contact/${escapeHtml(publicId)}`;
    const entries = (data && data.entries) || [];
    const cards = entries.length
      ? entries.map((entry) => {
          const when = escapeHtml(String(entry.created_at || "").replace("T", " ").slice(0, 19));
          const who = escapeHtml(entry.actor_handle || "unknown");
          const action = escapeHtml(entry.action || "updated");
          const rows = (entry.changes || []).map((change) => `
            <tr>
              <th>${escapeHtml(FIELD_LABELS[change.field] || change.field)}</th>
              <td class="contact-audit-from"><pre>${escapeHtml(formatAuditValue(change.field, change.from))}</pre></td>
              <td class="contact-audit-to"><pre>${escapeHtml(formatAuditValue(change.field, change.to))}</pre></td>
            </tr>`).join("");
          return `
            <article class="contact-audit-entry">
              <h3>${who} · ${action} · ${when}</h3>
              ${rows ? `<table class="contact-audit-table">
                <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
                <tbody>${rows}</tbody>
              </table>` : `<p class="muted">No field changes recorded.</p>`}
            </article>`;
        }).join("")
      : `<p class="muted">No audit entries yet.</p>`;
    root.innerHTML = `
      <article class="contact-permalink">
        <p class="eyebrow">Audit log</p>
        <h1>${escapeHtml(publicId)}</h1>
        <p class="muted"><a href="${back}">permalink</a> · audit log</p>
        ${cards}
      </article>`;
    if (window.SentryMentions && SentryMentions.bindProfileClicks) SentryMentions.bindProfileClicks(root);
  }

  async function boot() {
    const root = document.getElementById("contact-root");
    if (!root || booted) return;
    booted = true;
    const auth = window.SentryAuth;
    if (auth && auth.ready) await auth.ready;
    if (!auth || !auth.user) {
      root.innerHTML = `<div class="intel-login-cta"><h2>Contact reports</h2>
        <p>Sign in with NAVCOM-ID to file or view contact reports.</p>
        <p><a class="button" href="${auth ? auth.loginUrl() : "/oauth/login"}">Log in with NAVCOM-ID</a></p></div>`;
      return;
    }
    const publicId = reportIdFromPath();
    try {
      state.catalog = await api("/api/v1/intel/contact-reports/catalog");
      const ident = await api("/api/v1/intel/identities");
      state.identities = ident.identities || [];
    } catch (err) {
      root.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
      return;
    }
    if (publicId) {
      try {
        const report = await api(`/api/v1/intel/contact-reports/${encodeURIComponent(publicId)}`);
        renderReport(root, report);
      } catch (err) {
        root.innerHTML = `<div class="intel-login-cta"><h2>Contact report</h2>
          <p>${escapeHtml(err.message || "Sorry, you don't have access to that report.")}</p></div>`;
      }
      return;
    }
    const auditId = auditIdFromQuery();
    if (auditId) {
      try {
        const data = await api(`/api/v1/intel/contact-reports/${encodeURIComponent(auditId)}/audit`);
        renderAudit(root, auditId, data);
      } catch (err) {
        root.innerHTML = `<div class="intel-login-cta"><h2>Audit log</h2>
          <p>${escapeHtml(err.message || "Sorry, you don't have access to that report.")}</p></div>`;
      }
      return;
    }
    const editId = editIdFromQuery();
    if (editId) {
      try {
        const report = await api(`/api/v1/intel/contact-reports/${encodeURIComponent(editId)}`);
        if (!report.can_edit) {
          root.innerHTML = `<div class="intel-login-cta"><h2>Contact report</h2>
            <p>Sorry, you don't have access to edit that report.</p>
            <p><a href="/contact/${escapeHtml(editId)}">Open report</a></p></div>`;
          return;
        }
        root.innerHTML = formMarkup(state.identities, report);
        bindForm(root, report);
      } catch (err) {
        root.innerHTML = `<div class="intel-login-cta"><h2>Contact report</h2>
          <p>${escapeHtml(err.message || "Sorry, you don't have access to that report.")}</p></div>`;
      }
      return;
    }
    const mine = await api("/api/v1/intel/contact-reports").catch(() => ({ reports: [] }));
    const list = (mine.reports || []).map((r) =>
      `<li><a href="/contact/${escapeHtml(r.public_id)}">${escapeHtml(r.public_id)}</a>
        <span class="muted">${escapeHtml(r.location || "")}</span></li>`
    ).join("") || "<li class='muted'>No reports yet.</li>";
    root.innerHTML = `${formMarkup(state.identities)}
      <section><h2>Your reports</h2><ul class="contact-mine">${list}</ul></section>`;
    bindForm(root);
  }

  window.ContactReport = { boot, api };
  document.addEventListener("sentry-auth", () => boot());
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => { if (window.SentryAuth) boot(); });
  } else if (window.SentryAuth) {
    boot();
  }
})();
