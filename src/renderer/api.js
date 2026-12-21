// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const SentryApi = (() => {
  const cache = new Map();
  const CACHE_MS = 10 * 60 * 1000;
  const CACHE_MAX = 400;
  const MISS_TTL_404_MS = 10 * 60 * 1000;
  const MISS_TTL_5XX_MS = 60 * 1000;
  const MISS_TTL_5XX_BUSY_MS = 120 * 1000;
  let apiBase = "https://sentry.wildknightsquadron.com";
  let signedIn = false;
  let busyUntil = 0;

  function overlayNative() {
    return (typeof window !== "undefined" && window.sentryOverlay) || null;
  }

  function setBase(url) {
    apiBase = String(url || apiBase).replace(/\/+$/, "");
  }

  function setSignedIn(on) {
    signedIn = Boolean(on);
  }

  function setToken(value) {
    // Compatibility shim: never keep a session secret in the renderer.
    if (value && typeof value === "object") {
      signedIn = Boolean(value.signedIn);
      return;
    }
    signedIn = Boolean(value);
  }

  function isSignedIn() {
    return signedIn;
  }

  function applySettings(next) {
    if (!next || typeof next !== "object") return;
    if (next.apiBase) setBase(next.apiBase);
    if (Object.prototype.hasOwnProperty.call(next, "signedIn")) setSignedIn(next.signedIn);
  }

  function headerBag(map) {
    const lower = {};
    if (map && typeof map === "object") {
      for (const key of Object.keys(map)) lower[String(key).toLowerCase()] = map[key];
    }
    return {
      get(name) {
        const val = lower[String(name || "").toLowerCase()];
        return val == null || val === "" ? null : String(val);
      },
    };
  }

  function wrapIpcResult(result) {
    const payload = result && typeof result === "object" ? result : {};
    const bodyText = payload.bodyText != null
      ? String(payload.bodyText)
      : (payload.data != null ? JSON.stringify(payload.data) : "");
    return {
      ok: Boolean(payload.ok),
      status: Number(payload.status) || 0,
      backoff: Boolean(payload.backoff),
      aborted: Boolean(payload.aborted),
      headers: headerBag(payload.headers),
      async json() {
        if (Object.prototype.hasOwnProperty.call(payload, "data")) return payload.data;
        try { return bodyText ? JSON.parse(bodyText) : {}; } catch { return {}; }
      },
      async text() { return bodyText; },
      clone() { return wrapIpcResult(payload); },
    };
  }

  async function sentryFetch(path, opts) {
    const native = overlayNative();
    const method = String((opts && opts.method) || "GET").toUpperCase();
    const body = opts && opts.body;
    if (native && typeof native.apiRequest === "function") {
      const result = await native.apiRequest({ path, method, body, ...(opts && opts.abortKey ? { abortKey: String(opts.abortKey) } : {}), ...(opts && opts.lane === "history" ? { lane: "history" } : {}), ...(opts && opts.fresh ? { fresh: true } : {}) });
      if (result && Number(result.status) === 0 && result.error) {
        throw new Error(result.error);
      }
      return wrapIpcResult(result);
    }
    const headers = { Accept: "application/json" };
    const init = { method, headers, credentials: "omit" };
    if (body != null && body !== "" && method !== "GET" && method !== "HEAD") {
      headers["Content-Type"] = "application/json";
      init.body = typeof body === "string" ? body : JSON.stringify(body);
    }
    return fetch(`${apiBase}${path}`, init);
  }

  function cacheGet(key) {
    const hit = cache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > CACHE_MS) {
      cache.delete(key);
      return null;
    }
    cache.delete(key);
    cache.set(key, hit);
    return hit.value;
  }

  function cacheSet(key, value) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, { at: Date.now(), value });
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return value;
  }

  function markBusy(ms) {
    const until = Date.now() + Math.max(0, Number(ms) || 0);
    if (until > busyUntil) busyUntil = until;
  }

  function isBusy() {
    return Date.now() < busyUntil;
  }

  // Only lookup endpoints may pause name lookups. A rate limit on log or
  // parse-pack uploads (Retry-After) used to mark the whole client busy, so
  // the name reader skipped every lookup as "backoff" .
  function noteResponse(res, path) {
    if (!res || !res.headers) return;
    const busy = String(res.headers.get("x-sentry-busy") || "").trim();
    if (busy === "1" || busy.toLowerCase() === "true") markBusy(MISS_TTL_5XX_BUSY_MS);
    if (path && !/^\/api\/v1\/(citizens|search|orgs)\b/.test(String(path))) return;
    const retry = Number(res.headers.get("retry-after"));
    if (Number.isFinite(retry) && retry > 0) markBusy(retry * 1000);
  }

  /** HUD miss TTL: 404/stub 10 min; 5xx 60s, 120s while the API says it is busy. */
  function missTtlMs(status, opts) {
    const code = Number(status) || 0;
    const busy = Boolean((opts && opts.busy) || isBusy());
    if (code === 404 || code === 400) return MISS_TTL_404_MS;
    if (code === 429 || code >= 500) return busy ? MISS_TTL_5XX_BUSY_MS : MISS_TTL_5XX_MS;
    return MISS_TTL_404_MS;
  }

  function isFinalized(data) {
    if (!data || typeof data !== "object") return true;
    if (data.finalized === false) return false;
    if (data.metadata && data.metadata.finalized === false) return false;
    return true;
  }

  function isConfirmedCitizen(data) {
    if (!data || typeof data !== "object") return false;
    const profile = data.profile || {};
    const meta = data.metadata || {};
    if (profile.is_stub || meta.is_stub) return false;
    const name = String(profile.display_name || "").trim();
    const record = String(profile.citizen_record || "").trim();
    return Boolean(name || record);
  }


  function isTransientHttp(status, bodyText, res) {
    const code = Number(status) || 0;
    if (code === 502 || code === 503 || code === 504 || code === 408 || code === 429) return true;
    if (code >= 520 && code <= 530) return true;
    const text = String(bodyText || "");
    if (/error code\s*(502|503|504|1\d{3})\b/i.test(text)) return true;
    if (/cloudflare|cf-ray/i.test(text) && /bad gateway|error code|1\d{3}/i.test(text)) return true;
    const ray = res && res.headers && typeof res.headers.get === "function" ? res.headers.get("cf-ray") : "";
    if (ray && code >= 500) return true;
    return false;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function fetchWithRetry(path, opts) {
    // 0.1.124: the history lane paces and backs off on its own; no retries here.
    const maxAttempts = opts && opts.lane === "history" ? 1 : 6;
    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await sentryFetch(path, opts);
        if (res.ok) return res;
        // 0.1.110: the main process is holding this lane in backoff; no request
        // was sent, so retrying here would only spin. The caller defers it.
        if (res.backoff) return res;
        let peek = "";
        try { peek = await res.clone().text(); } catch { peek = ""; }
        if (!isTransientHttp(res.status, peek, res) || attempt === maxAttempts) return res;
        lastErr = new Error("SENTRY " + res.status);
        let retryAfterMs = 0;
        try {
          const raw = res.headers && typeof res.headers.get === "function" ? res.headers.get("retry-after") : "";
          if (raw && /^\d+(\.\d+)?$/.test(String(raw).trim())) retryAfterMs = Number(raw) * 1000;
        } catch { retryAfterMs = 0; }
        const exp = Math.min(60000, 1000 * (2 ** (attempt - 1)));
        const jitter = Math.max(1000, Math.round(exp * Math.random()));
        await sleep(Math.min(60000, Math.max(jitter, retryAfterMs)));
        continue;
      } catch (err) {
        lastErr = err;
        const msg = String((err && err.message) || "");
        const net = /ECONNRESET|ETIMEDOUT|fetch failed|network|socket|timeout/i.test(msg);
        if (!net || attempt === maxAttempts) throw err;
        const exp = Math.min(60000, 1000 * (2 ** (attempt - 1)));
        await sleep(Math.max(1000, Math.round(exp * Math.random())));
        continue;
      }
    }
    if (lastErr) throw lastErr;
    throw new Error("retry exhausted");
  }

  // 0.1.124: identical GETs already in flight share one request.
  const pendingGets = new Map();
  async function getJson(path, opts) {
    const url = `${apiBase}${path}`;
    const skip = Boolean(opts && opts.skipCache);
    if (!skip) {
      const cached = cacheGet(url);
      if (cached) return cached;
      const pending = pendingGets.get(url);
      if (pending) return pending;
    }
    const p = getJsonInner(path, opts);
    if (!skip) {
      pendingGets.set(url, p);
      p.then(() => pendingGets.delete(url), () => pendingGets.delete(url));
    }
    return p;
  }

  async function getJsonInner(path, opts) {
    const url = `${apiBase}${path}`;
    const skipCache = Boolean(opts && opts.skipCache);
    if (!skipCache) {
      const cached = cacheGet(url);
      if (cached) return cached;
    } else {
      cache.delete(url);
    }
    if (opts && opts.hudLookup && isBusy()) {
      const err = new Error("SENTRY busy");
      err.status = 503;
      err.busy = true;
      throw err;
    }
    const res = await fetchWithRetry(path, { method: "GET", ...(opts && opts.lane === "history" ? { lane: "history" } : {}), ...(opts && opts.skipCache ? { fresh: true } : {}) });
    noteResponse(res, path);
    if (!res.ok) {
      const err = new Error(`SENTRY ${res.status}`);
      err.status = res.status;
      err.busy = Boolean(res.backoff) || isBusy();
      throw err;
    }
    const data = await res.json();
    if (!isFinalized(data)) return data;
    return cacheSet(url, data);
  }

  function avatar(url, fallback) {
    if (!url) return fallback;
    if (/^https?:\/\//i.test(url)) return url;
    return `https://robertsspaceindustries.com${url}`;
  }

  function orgAvatarFromRecord(brief) {
    if (!brief || typeof brief !== "object") return "";
    const profile = brief.profile || {};
    const url = profile.avatar_url || profile.logo || brief.avatar_url || brief.logo || "";
    return avatar(url, "") || "";
  }

  async function search(query, opts) {
    const q = String(query || "").trim();
    const org = opts && opts.org ? String(opts.org).trim() : "";
    if (!org && q.length < 2) return { finalized: true, results: [] };
    if (org && !q.length) return { finalized: true, results: [] };
    const params = new URLSearchParams({ query: q });
    const type = opts && opts.type;
    if (type === "citizen" || type === "organization") params.set("type", type);
    if (org) params.set("org", org);
    const st = opts && opts.org_status;
    if (st === "active" || st === "left" || st === "all") params.set("org_status", st);
    if (opts && opts.page) params.set("page", String(opts.page));
    if (opts && opts.per_page) params.set("per_page", String(opts.per_page));
    return getJson(`/api/v1/search?${params.toString()}`, opts);
  }

  async function citizen(handle, opts) {
    const q = opts && opts.hudLookup ? "?scrape=0" : "";
    return getJson(`/api/v1/citizens/${encodeURIComponent(handle)}${q}`, opts);
  }

  async function org(sid, opts) {
    const page = opts && opts.page;
    const extra = page ? `?page=${encodeURIComponent(page)}&per_page=50` : "";
    return getJson(`/api/v1/orgs/${encodeURIComponent(sid)}${extra}`, opts);
  }

  async function me() {
    if (!signedIn) return { authenticated: false, user: null };
    const res = await fetchWithRetry("/api/v1/auth/me", { method: "GET" });
    if (!res.ok) {
      if (isTransientHttp(res.status, "", res)) throw new Error("SENTRY " + res.status);
      return { authenticated: false, user: null };
    }
    return res.json();
  }

  async function intel(type, id, opts) {
    if (!signedIn) return null;
    const path = `/api/v1/intel/target/${encodeURIComponent(type)}/${encodeURIComponent(id)}`;
    const url = `${apiBase}${path}`;
    // 0.1.125: in the Overlay the main process keeps private intel for 2 minutes
    // (shared by all windows, dropped on your own edits), so no second cache here.
    const viaMain = Boolean(overlayNative() && overlayNative().apiRequest);
    if (!viaMain) {
      const cached = cacheGet(url);
      if (cached) return cached;
    }
    const res = await sentryFetch(path, { method: "GET", ...(opts && opts.lane === "history" ? { lane: "history" } : {}), ...(opts && opts.skipCache ? { fresh: true } : {}) });
    noteResponse(res, path);
    if (!res.ok) return null;
    const data = await res.json();
    return viaMain ? data : cacheSet(url, data);
  }

  // 0.1.112: the name reader is available to every signed-in Overlay user
  // (was a single-account preview). It stays opt-in: scannerEnabled defaults
  // to false and capture still needs the OS share prompt. Lookups stay
  // signed-in only, so a signed-out or unknown /me never enables it.
  function readerAvailable(me) {
    if (!signedIn || !me || typeof me !== "object" || me.authenticated === false) return false;
    const user = me.user ? me.user : me;
    if (!user || typeof user !== "object") return false;
    return Boolean(user.id || user.rsi_handle || user.handle || user.display_name);
  }

  const gate = (typeof window !== "undefined" && window.WksGate) ? window.WksGate : null;
  const WKS_ORG_SID = (gate && gate.WKS_ORG_SID) || "WILDKNIGHT";
  const membershipList = gate && gate.membershipList
    ? gate.membershipList
    : function membershipList(briefOrMe) {
      if (!briefOrMe || typeof briefOrMe !== "object") return [];
      const out = [];
      const push = (arr) => { if (Array.isArray(arr)) out.push.apply(out, arr); };
      push(briefOrMe.memberships);
      push(briefOrMe.orgs);
      if (briefOrMe.user) {
        push(briefOrMe.user.memberships);
        push(briefOrMe.user.orgs);
      }
      if (briefOrMe.profile) {
        push(briefOrMe.profile.memberships);
        push(briefOrMe.profile.orgs);
      }
      return out;
    };
  const meHandle = gate && gate.meHandle
    ? gate.meHandle
    : function meHandle(me) {
      const user = me && me.user ? me.user : me;
      return String((user && (user.rsi_handle || user.handle || user.display_name)) || "").trim();
    };
  const isWksMember = gate && gate.isWksMember
    ? gate.isWksMember
    : function isWksMember(briefOrMe) {
      return membershipList(briefOrMe).some((m) => String((m && (m.organization_sid || m.sid)) || "").toUpperCase() === WKS_ORG_SID);
    };

  async function reportFalsePositive(payload) {
    if (!signedIn) return null;
    const body = payload && typeof payload === "object" ? payload : {};
    const res = await fetchWithRetry("/api/v1/overlay/false-positive", {
      method: "POST",
      body,
    });
    if (!res.ok) return null;
    return res.json();
  }

  async function reportOcrSample(payload) {
    if (!signedIn) return null;
    const body = {
      crop_png: (payload && payload.crop_png) || "",
      ocr_text: String((payload && (payload.ocr_text || payload.handle)) || "").slice(0, 240),
      corrected_text: String((payload && payload.corrected_text) || "").slice(0, 240),
      false_positive: !payload || payload.false_positive !== false,
      presentation: (payload && payload.presentation) || "world",
      box: (payload && payload.box) || {
        source: (payload && payload.source) || "overlay",
        handle: (payload && payload.handle) || "",
      },
    };
    const res = await sentryFetch("/api/v1/overlay/ocr-tuning/samples", {
      method: "POST",
      body,
    });
    if (!res.ok) return null;
    return res.json();
  }

  async function targetFeed(type, id) {
    if (!signedIn) return { events: [] };
    const res = await sentryFetch(
      `/api/v1/intel/target/${encodeURIComponent(type)}/${encodeURIComponent(id)}/feed?limit=20`,
      { method: "GET" },
    );
    if (!res.ok) return { events: [] };
    return res.json();
  }

  async function globalFeed(opts) {
    if (!signedIn) return { events: [], has_more: false };
    const limit = Number((opts && opts.limit) || 20);
    const offset = Number((opts && opts.offset) || 0);
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (opts && opts.source) params.set("source", String(opts.source));
    const res = await sentryFetch(`/api/v1/intel/feed?${params.toString()}`, { method: "GET" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const err = new Error(data.detail || `SENTRY ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  async function request(path, opts) {
    const method = String((opts && opts.method) || "GET").toUpperCase();
    const init = { method };
    if (opts && Object.prototype.hasOwnProperty.call(opts, "body") && method !== "GET" && method !== "HEAD") {
      init.body = opts.body;
    }
    const res = await sentryFetch(path, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = Array.isArray(data.detail) ? data.detail[0] : data.detail;
      const err = new Error(detail || `SENTRY ${res.status}`);
      err.status = res.status;
      if (res.backoff) err.backoff = true; // our own client-side pause, not a server answer
      const retry = Number(res.headers && res.headers.get && res.headers.get("retry-after"));
      if (Number.isFinite(retry) && retry > 0) err.retryAfter = retry;
      throw err;
    }
    return data;
  }

  async function postJson(path, body, method) {
    if (!signedIn) throw new Error("Sign in required");
    return request(path, { method: method || "POST", body: body || {} });
  }

  async function addNote(type, id, text, extra) {
    const body = { body: text };
    if (extra && Object.prototype.hasOwnProperty.call(extra, "shares")) body.shares = extra.shares;
    return postJson(`/api/v1/intel/target/${encodeURIComponent(type)}/${encodeURIComponent(id)}/notes`, body);
  }

  async function editNote(noteId, text, shares) {
    const body = { body: text };
    if (shares !== undefined) body.shares = shares;
    return postJson(`/api/v1/intel/notes/${noteId}`, body, "PATCH");
  }

  async function deleteNote(noteId) {
    return postJson(`/api/v1/intel/notes/${noteId}`, {}, "DELETE");
  }

  async function setTags(type, id, tags) {
    return postJson(`/api/v1/intel/target/${encodeURIComponent(type)}/${encodeURIComponent(id)}/tags`, { tags }, "PUT");
  }

  async function setReputation(type, id, score) {
    return postJson(`/api/v1/intel/target/${encodeURIComponent(type)}/${encodeURIComponent(id)}/reputation`, { score }, "PUT");
  }

  async function summaries(items) {
    if (!signedIn || !items.length) return {};
    const res = await sentryFetch("/api/v1/intel/summaries", {
      method: "POST",
      body: { items },
    });
    if (!res.ok) return {};
    const data = await res.json();
    return data.summaries || {};
  }

  // newest contact-report place per citizen that this user may see
  // (server checks report access). { handle: { location, at, source: "report" } }
  async function lastSeenLocations(handles) {
    const list = Array.isArray(handles) ? handles.filter(Boolean).slice(0, 50) : [];
    if (!signedIn || !list.length) return {};
    const res = await sentryFetch("/api/v1/intel/last-seen-locations", { method: "POST", body: { handles: list } });
    if (!res.ok) return {};
    const data = await res.json();
    return (data && data.locations) || {};
  }

  function mainMembership(memberships) {
    const list = Array.isArray(memberships) ? memberships.filter((m) => m && m.visibility !== "hidden" && m.visibility !== "redacted" && m.organization_sid && !/^\[(HIDDEN|REDACTED)\]$/i.test(m.organization_sid)) : [];
    return list.find((m) => m.is_main) || list[0] || null;
  }

  function baseUrl() {
    return apiBase;
  }

  function authHeader() {
    return {};
  }

  async function intelStreamPresence() {
    if (!signedIn) return { sources: [], destinations: [], me: {} };
    const res = await sentryFetch("/api/v1/overlay/intel-stream/presence", { method: "GET" });
    if (!res.ok) return { sources: [], destinations: [], me: {} };
    return res.json();
  }

  // 0.1.120: who you share with and everyone who has shared with you.
  async function intelStreamShareHistory() {
    if (!signedIn) return { shared_from: [], shared_to: [] };
    const res = await sentryFetch("/api/v1/overlay/intel-stream/share-history", { method: "GET" });
    if (!res.ok) return { shared_from: [], shared_to: [] };
    return res.json();
  }

  async function intelStreamAllow(handle, allowed, opts) {
    const body = {
      handle,
      allowed: Boolean(allowed),
      entity_type: (opts && opts.entity_type) || (opts && opts.type) || "citizen",
    };
    if (opts && opts.remove) body.remove = true;
    return postJson("/api/v1/overlay/intel-stream/allow", body);
  }

  // 0.1.117: a failed search used to look exactly like "no matches".
  // Still an empty array for every caller, plus an emptyReason the typeahead shows.
  function suggestEmpty(res) {
    const status = Number(res && res.status) || 0;
    const retry = Number(res && res.headers && res.headers.get && res.headers.get("retry-after")) || 0;
    const wait = retry > 0 ? ` Try again in about ${Math.ceil(retry)} seconds.` : " Try again in a moment.";
    let reason = "Search failed. Try again.";
    if (status === 401) reason = "Sign in with NAVCOM-ID to search (Options > Account).";
    else if (status === 403) reason = "Sign in with NAVCOM-ID to search. API tokens cannot search here.";
    else if ((res && res.backoff) || status === 429 || status >= 500) reason = `SENTRY is busy right now.${wait}`;
    const out = [];
    out.emptyReason = reason;
    out.status = status;
    return out;
  }

  async function intelSuggest(query, type, opts) {
    const q = String(query || "").trim();
    if (!q) return [];
    const params = new URLSearchParams({ q });
    if (type) params.set("type", type);
    // 0.1.123: opts.abortKey lets a newer keystroke cancel this request.
    const res = await sentryFetch(`/api/v1/intel/suggest?${params.toString()}`, { method: "GET", abortKey: opts && opts.abortKey });
    if (res && res.aborted) return [];
    if (!res.ok) return suggestEmpty(res);
    const data = await res.json().catch(() => ({}));
    return data.results || [];
  }

  async function intelStreamSubscribe(handle, subscribed, opts) {
    const body = { handle, subscribed: Boolean(subscribed) };
    if (opts && Object.prototype.hasOwnProperty.call(opts, "force_enable")) {
      body.force_enable = Boolean(opts.force_enable);
    }
    return postJson("/api/v1/overlay/intel-stream/subscribe", body);
  }

  async function intelStreamSchema() {
    const res = await sentryFetch("/api/v1/overlay/intel-stream/schema", { method: "GET" });
    if (!res.ok) return {};
    return res.json();
  }


  // Preview GET + delete DELETE. Keep this path in one constant.
  const OVERLAY_DEBUG_LOGS_PATH = "/api/v1/overlay/debug-logs";

  async function overlayDebugLogsPreview() {
    if (!signedIn) {
      const err = new Error("Sign in required");
      err.status = 401;
      throw err;
    }
    return request(OVERLAY_DEBUG_LOGS_PATH, { method: "GET" });
  }

  async function overlayDebugLogsDelete() {
    if (!signedIn) {
      const err = new Error("Sign in required");
      err.status = 401;
      throw err;
    }
    return request(OVERLAY_DEBUG_LOGS_PATH, { method: "DELETE" });
  }

  // 0.1.113 Data & Privacy (SENTRY-API /api/v1/overlay/my-data).
  const MY_DATA_PATH = "/api/v1/overlay/my-data";
  function requireSignedIn() {
    if (!signedIn) {
      const err = new Error("Sign in required");
      err.status = 401;
      throw err;
    }
  }
  async function myDataSummary() {
    requireSignedIn();
    return request(MY_DATA_PATH, { method: "GET" });
  }
  async function myDataDelete(type) {
    requireSignedIn();
    return request(`${MY_DATA_PATH}/${encodeURIComponent(String(type || ""))}`, { method: "DELETE" });
  }

  async function contactReportCatalog() {
    try {
      return await getJson("/api/v1/intel/contact-reports/catalog", { skipCache: false });
    } catch {
      return { ships: [], locations: [] };
    }
  }

  async function searchLocations(q) {
    const needle = String(q || "").trim();
    const path = `/api/v1/intel/contact-reports/locations?q=${encodeURIComponent(needle)}`;
    return getJson(path, { skipCache: true });
  }

  async function intelGet(path, opts) {
    return getJson(path, Object.assign({ skipCache: true }, opts || {}));
  }

  async function listBattleTracks() {
    if (!signedIn) return { tracks: [] };
    return getJson("/api/v1/intel/battle-tracks", { skipCache: true });
  }

  async function getBattleTrack(id) {
    return getJson(`/api/v1/intel/battle-tracks/${encodeURIComponent(id)}`, { skipCache: true });
  }

  async function createBattleTrack(body) {
    return postJson("/api/v1/intel/battle-tracks", body);
  }

  async function patchBattleTrack(id, body) {
    return postJson(`/api/v1/intel/battle-tracks/${encodeURIComponent(id)}`, body, "PATCH");
  }

  async function postBattleEvent(id, body) {
    return postJson(`/api/v1/intel/battle-tracks/${encodeURIComponent(id)}/events`, body || {});
  }

  async function closeBattleTrack(id) {
    try {
      return await postJson(`/api/v1/intel/battle-tracks/${encodeURIComponent(id)}/close`, {});
    } catch (err) {
      if (err && (err.status === 404 || err.status === 405)) {
        return patchBattleTrack(id, { action: "close" });
      }
      throw err;
    }
  }

  async function reopenBattleTrack(id) {
    try {
      return await postJson(`/api/v1/intel/battle-tracks/${encodeURIComponent(id)}/reopen`, {});
    } catch (err) {
      if (err && (err.status === 404 || err.status === 405)) {
        return patchBattleTrack(id, { action: "reopen" });
      }
      throw err;
    }
  }

  return { setBase, setToken, setSignedIn, isSignedIn, applySettings, request, baseUrl, authHeader, search, citizen, org, me, intel, targetFeed, globalFeed, summaries, lastSeenLocations, avatar, orgAvatarFromRecord, mainMembership, addNote, editNote, deleteNote, setTags, setReputation, isFinalized, isConfirmedCitizen, readerAvailable, reportFalsePositive, reportOcrSample, missTtlMs, isBusy, markBusy, intelStreamPresence, intelStreamShareHistory, intelStreamAllow, intelStreamSubscribe, intelStreamSchema, intelSuggest, WKS_ORG_SID, isWksMember, membershipList, meHandle, OVERLAY_DEBUG_LOGS_PATH, overlayDebugLogsPreview, overlayDebugLogsDelete, myDataSummary, myDataDelete, contactReportCatalog, searchLocations, intelGet, postJson, listBattleTracks, getBattleTrack, createBattleTrack, patchBattleTrack, postBattleEvent, closeBattleTrack, reopenBattleTrack };
})();
window.SentryApi = SentryApi;
