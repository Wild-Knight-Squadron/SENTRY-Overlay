// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
/* Discord-style @ mentions for intel notes and contact-report fields. */
(function (global) {
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function avatarProxy() {
    if (Object.prototype.hasOwnProperty.call(global, "AvatarProxy")) return global.AvatarProxy;
    if (typeof require === "function") {
      try { return require("./avatar-proxy"); } catch { return null; }
    }
    return null;
  }

  function isSafeDataAvatar(url) {
    const Proxy = avatarProxy();
    if (Proxy && typeof Proxy.isSafeDataAvatar === "function") return Proxy.isSafeDataAvatar(url);
    const s = String(url || "").trim();
    const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(s);
    if (!m) return false;
    const b64 = m[2];
    return b64.length > 0 && b64.length % 4 === 0;
  }

  function avatarImg(url, label, type) {
    const raw = String(url || "").trim();
    const Proxy = avatarProxy();
    let src = "";
    if (isSafeDataAvatar(raw)) src = raw;
    else if (Proxy && Proxy.displayUrl) src = Proxy.displayUrl(raw);
    if (!isSafeDataAvatar(src)) return "";
    return `<img class="intel-avatar" src="${escapeHtml(src)}" alt="" title="${escapeHtml(label || "")}">`;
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

  function overlayMode() {
    return Boolean(globalThis.sentryOverlay && !/^https?:/i.test(globalThis.location.protocol));
  }

  function mentionHref(type, id) {
    if (!id) return "";
    const base = overlayMode() ? "https://sentry.wildknightsquadron.com" : "";
    if (type === "organization") return `${base}/orgs/${encodeURIComponent(id)}`;
    if (type === "citizen") return `${base}/citizens/${encodeURIComponent(id)}`;
    return "";
  }

  function profileControl(kind, ident, label, opts) {
    const overlay = opts && Object.prototype.hasOwnProperty.call(opts, "overlay")
      ? Boolean(opts.overlay)
      : overlayMode();
    const text = label || (kind === "group" ? ident : `@${ident}`);
    if (!ident || kind === "group") {
      return `<span class="intel-mention intel-mention-group">${escapeHtml(text)}</span>`;
    }
    if (overlay) {
      const attr = kind === "organization"
        ? `data-org-sid="${escapeHtml(ident)}"`
        : `data-citizen-handle="${escapeHtml(ident)}"`;
      return `<button type="button" class="intel-mention linkish" ${attr}>${escapeHtml(text)}</button>`;
    }
    const href = mentionHref(kind, ident);
    if (!href) return `<span class="intel-mention">${escapeHtml(text)}</span>`;
    return `<a class="intel-mention" href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
  }

  function formatBody(text, mentions, opts) {
    const list = Array.isArray(mentions) ? mentions : [];
    const byToken = {};
    list.forEach((m) => {
      const tok = String(m.token || "").toLowerCase();
      if (tok) byToken[tok] = m;
      const id = String(m.mention_id || "").toLowerCase();
      if (id) byToken[id] = m;
    });
    const overlay = opts && Object.prototype.hasOwnProperty.call(opts, "overlay")
      ? Boolean(opts.overlay)
      : overlayMode();
    const re = /(^|[^A-Za-z0-9_])(@(?:[COG]:)?[A-Za-z0-9][A-Za-z0-9_-]*)/gi;
    const kindOf = (m) => String((m && m.mention_type) || "");
    return escapeHtml(String(text || "")).replace(re, (all, lead, raw) => {
      const inner = raw.slice(1);
      const filter = inner.match(/^([COG]):(.*)$/i);
      const token = filter ? filter[2] : inner;
      const kindHint = filter ? { c: "citizen", o: "organization", g: "group" }[filter[1].toLowerCase()] : "";
      // A stored mention row for the same token may disagree with the typed kind
      // prefix (the resolver once saved an org pick as the citizen of the same
      // name). The typed prefix is the author's intent, so it wins; without a
      // prefix, a stored organization beats the implicit citizen default.
      const matches = list.filter((m) => String(m.token || "").toLowerCase() === token.toLowerCase()
        || String(m.mention_id || "").toLowerCase() === token.toLowerCase());
      const hit = (kindHint && matches.find((m) => kindOf(m) === kindHint))
        || matches.find((m) => kindOf(m) === "organization")
        || matches.find((m) => kindOf(m) === "group")
        || matches[0] || null;
      const kind = kindHint || kindOf(hit) || "citizen";
      let ident = token;
      if (hit && hit.mention_id) {
        // Keep the SID casing written in the text when the stored row is not the
        // org (a stale citizen row must not lowercase an org link).
        ident = (kind === "organization" && kindOf(hit) !== "organization") ? token : hit.mention_id;
      }
      const label = `@${kind === "group" ? ((hit && hit.token) || token) : ident}`;
      return `${lead}${profileControl(kind, ident, label, { overlay })}`;
    });
  }

  function openProfile(type, id) {
    const ident = String(id || "").trim();
    if (!ident) return false;
    const kind = type === "organization" ? "organization" : "citizen";
    if (typeof document !== "undefined") {
      let handled = false;
      document.dispatchEvent(new CustomEvent("sentry-open-profile", {
        detail: {
          type: kind,
          id: ident,
          consume() { handled = true; },
        },
      }));
      if (handled) return true;
    }
    const native = globalThis.sentryOverlay;
    if (native && typeof native.openContactBrief === "function") {
      native.openContactBrief(ident, kind);
      return true;
    }
    return false;
  }

  function bindProfileClicks(root) {
    const host = root || (typeof document !== "undefined" ? document : null);
    if (!host || !host.addEventListener || host._sentryMentionNav) return;
    host._sentryMentionNav = true;
    host.addEventListener("click", (event) => {
      const org = event.target.closest("[data-org-sid]");
      if (org) {
        event.preventDefault();
        event.stopPropagation();
        openProfile("organization", org.getAttribute("data-org-sid"));
        return;
      }
      const citizen = event.target.closest("[data-citizen-handle]");
      if (!citizen) return;
      event.preventDefault();
      event.stopPropagation();
      openProfile("citizen", citizen.getAttribute("data-citizen-handle"));
    });
  }

  function growField(area, opts) {
    if (!area) return;
    const min = Number((opts && opts.min) || area.getAttribute("data-min-height") || 72);
    const max = Number((opts && opts.max) || area.getAttribute("data-max-height") || 220);
    const fit = () => {
      area.style.overflowY = "hidden";
      area.style.height = "auto";
      const next = Math.max(min, Math.min(max, area.scrollHeight));
      area.style.height = `${next}px`;
      area.style.overflowY = area.scrollHeight > max + 1 ? "auto" : "hidden";
    };
    if (!area.getAttribute("data-autogrow-bound")) {
      area.setAttribute("data-autogrow-bound", "1");
      area.style.resize = "none";
      area.addEventListener("input", fit);
    }
    fit();
  }

  function autogrowAll(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll("textarea[data-edit-note], textarea[data-autogrow], .intel-note-add textarea[name='note']")
      .forEach((el) => growField(el));
  }

  function mentionQueryAt(textarea) {
    const pos = textarea.selectionStart;
    const before = textarea.value.slice(0, pos);
    // Same as the intel target field: keep the query open through spaces so
    // people can search by display name until they pick a suggestion.
    const m = before.match(/(^|[\s([{])(@(?:[COG]:)?[A-Za-z0-9][A-Za-z0-9_\- ]{0,79})$/i);
    if (!m) return null;
    const raw = m[2];
    const rest = raw.slice(1);
    const filtered = rest.match(/^([COG]):(.*)$/i);
    const q = (filtered ? filtered[2] : rest).replace(/\s+/g, " ").trim();
    if (!q) return null;
    const kind = filtered ? { C: "citizen", O: "organization", G: "group" }[filtered[1].toUpperCase()] : "";
    return {
      start: pos - raw.length,
      end: pos,
      raw,
      q,
      kind,
      prefix: filtered ? `${filtered[1]}:` : "",
    };
  }

  async function suggest(q, kind) {
    const params = new URLSearchParams({ q });
    if (kind) params.set("type", kind);
    const path = `/api/v1/intel/suggest?${params.toString()}`;
    if (typeof SentryApi !== "undefined" && SentryApi.intelSuggest) {
      let rows = await SentryApi.intelSuggest(q, kind);
      if (!kind && window.SentryDissemination && SentryDissemination.mergeShareSuggest) {
        const api = SentryDissemination.apiFromSentry ? SentryDissemination.apiFromSentry() : null;
        if (api) rows = await SentryDissemination.mergeShareSuggest(api, q, rows);
      }
      return rows;
    }
    if (typeof SentryApi !== "undefined" && SentryApi.request) {
      const data = await SentryApi.request(path, { method: "GET" });
      let rows = (data && data.results) || [];
      if (!kind && window.SentryDissemination && SentryDissemination.mergeShareSuggest) {
        const api = SentryDissemination.apiFromSentry ? SentryDissemination.apiFromSentry() : null;
        if (api) rows = await SentryDissemination.mergeShareSuggest(api, q, rows);
      }
      return rows;
    }
    const res = await fetch(path, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || res.statusText);
    return data.results || [];
  }

  function insertMention(textarea, ctx, item) {
    const token = item.type === "group"
      ? String(item.token || item.label || item.id || "").replace(/\s+/g, "_")
      : String(item.id || "");
    // Keep the chosen kind when the user typed a plain @: save-time mention
    // resolution reads the text only and a kindless @SYNTHORG resolves to the
    // citizen handle of that name, so an org picked from a plain @ search used
    // to be stored as the citizen. Citizens stay kindless unless the query was
    // filtered to another kind; groups carry their own token identity.
    let prefix = ctx.prefix || "";
    if (!prefix && item.type === "organization") prefix = "O:";
    const inserted = `@${prefix}${token} `;
    const val = textarea.value;
    textarea.value = val.slice(0, ctx.start) + inserted + val.slice(ctx.end);
    const caret = ctx.start + inserted.length;
    textarea.setSelectionRange(caret, caret);
    textarea.focus();
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function bind(rootEl, opts) {
    const selector = (opts && opts.selector) || "textarea[name='body'], textarea[name='note'], textarea[data-edit-note], textarea[name='hostile_activity'], textarea[name='friendly_activity'], textarea[name='outcome']";
    if (!rootEl) return;
    const areas = rootEl.querySelectorAll ? rootEl.querySelectorAll(selector) : [];
    areas.forEach((area) => {
      if (area.getAttribute("data-mention-bound")) return;
      area.setAttribute("data-mention-bound", "1");
      let box = area.parentElement && area.parentElement.querySelector("[data-mention-results]");
      if (!box) {
        box = document.createElement("div");
        box.className = "intel-mention-results";
        box.setAttribute("data-mention-results", "");
        box.hidden = true;
        area.insertAdjacentElement("afterend", box);
      }
      const wrap = area.closest("label") || area.parentElement;
      if (wrap && getComputedStyle(wrap).position === "static") wrap.style.position = "relative";
      let timer = null;
      let items = [];
      let active = 0;
      let ctx = null;
      const hide = () => { box.hidden = true; box.innerHTML = ""; items = []; };
      const paint = () => {
        box.innerHTML = items.map((item, idx) =>
          `<button type="button" class="intel-ac-option${idx === active ? " is-active" : ""}" data-idx="${idx}">
            ${kindMark(item.type)}
            ${item.type === "group" ? "" : avatarImg(item.avatar_url, item.label)}
            <span class="intel-ac-label">${escapeHtml(item.label || item.token || item.id || "")}</span>
            <span class="muted">${escapeHtml(item.type === "group" ? (item.token || "") : (item.id || item.sub || ""))}</span>
          </button>`
        ).join("") || `<p class="muted">No matches.</p>`;
        box.hidden = false;
        box.querySelectorAll("[data-idx]").forEach((btn) => {
          const commitBtn = (ev) => {
            if (ev && ev.preventDefault) ev.preventDefault();
            const item = items[Number(btn.getAttribute("data-idx"))];
            if (item && ctx) insertMention(area, ctx, item);
            hide();
          };
          btn.addEventListener("mousedown", commitBtn);
          btn.addEventListener("pointerdown", commitBtn);
          btn.addEventListener("click", (ev) => {
            if (ev && ev.preventDefault) ev.preventDefault();
            if (!items.length) return;
            commitBtn(ev);
          });
        });
      };
      const Proxy = avatarProxy();
      if (Proxy && Proxy.onChange) Proxy.onChange(() => { if (!box.hidden && items.length) paint(); });
      const run = async () => {
        ctx = mentionQueryAt(area);
        if (!ctx) { hide(); return; }
        try {
          items = (await suggest(ctx.q, ctx.kind)).slice(0, 10);
          active = 0;
          paint();
        } catch {
          hide();
        }
      };
      area.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(run, 80);
      });
      area.addEventListener("keydown", (ev) => {
        if (box.hidden) return;
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          active = Math.min(items.length - 1, active + 1);
          paint();
        } else if (ev.key === "ArrowUp") {
          ev.preventDefault();
          active = Math.max(0, active - 1);
          paint();
        } else if (ev.key === "Enter" || ev.key === "Tab") {
          if (items[active] && ctx) {
            ev.preventDefault();
            insertMention(area, ctx, items[active]);
            hide();
          }
        } else if (ev.key === "Escape") {
          hide();
        }
      });
      area.addEventListener("blur", () => setTimeout(hide, 180));
    });
    autogrowAll(rootEl);
  }

  const api = {
    bind,
    bindProfileClicks,
    insertMention,
    formatBody,
    profileControl,
    openProfile,
    mentionHref,
    mentionQueryAt,
    suggest,
    kindMark,
    avatarImg,
    isSafeDataAvatar,
    growField,
    autogrowAll,
    overlayMode,
  };
  globalThis.SentryMentions = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
