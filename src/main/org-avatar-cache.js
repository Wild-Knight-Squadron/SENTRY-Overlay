// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Fetch org (and other) avatars in the main process and serve them as data URLs.
 * RSI / SENTRY images stay off the renderer CSP. Electron-free so node tests
 * can inject fetchImage. Size-capped LRU; honors 429 Retry-After.
 */

const ALLOWED_IMAGE_TYPES = Object.freeze([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const DEFAULTS = Object.freeze({
  maxEntries: 80,
  maxBytes: 8 * 1024 * 1024,
  maxImageBytes: 256 * 1024,
  maxConcurrent: 3,
  maxRedirects: 3,
});

// SENTRY only serves avatars under these prefixes (not /oauth, /downloads, /api/v1/auth, …).
const SENTRY_AVATAR_PATH_PREFIXES = Object.freeze([
  "/media/",
  "/static/",
  "/api/v1/media/",
]);

function hostAllowed(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (!h) return false;
  if (h === "sentry.wildknightsquadron.com") return true;
  if (h === "robertsspaceindustries.com") return true;
  return h.endsWith(".robertsspaceindustries.com");
}

function sentryAvatarPathAllowed(pathname) {
  const p = String(pathname || "");
  return SENTRY_AVATAR_PATH_PREFIXES.some((prefix) => p.startsWith(prefix));
}

function isSafeDataAvatar(url) {
  const s = String(url || "").trim();
  const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(s);
  if (!m) return false;
  const b64 = m[2];
  return b64.length > 0 && b64.length % 4 === 0;
}

const ORG_SID_RE = /^[A-Za-z0-9_-]{1,32}$/;

function isSafeOrgSid(sid) {
  return ORG_SID_RE.test(String(sid || "").trim());
}

function isAllowedAvatarUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return false;
  let url;
  try { url = new URL(s); } catch { return false; }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  if (!hostAllowed(url.hostname)) return false;
  if (url.hostname.toLowerCase() === "sentry.wildknightsquadron.com") {
    return sentryAvatarPathAllowed(url.pathname);
  }
  return true;
}

function contentTypeOk(value) {
  const raw = String(value || "").split(";")[0].trim().toLowerCase();
  return ALLOWED_IMAGE_TYPES.includes(raw);
}

function parseRetryAfterMs(headers) {
  if (!headers || typeof headers !== "object") return 15 * 1000;
  const raw = headers["retry-after"] || headers["Retry-After"] || headers["Retry-after"];
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 0) return Math.min(120, n) * 1000;
  return 15 * 1000;
}

function header(headers, name) {
  if (!headers) return "";
  const want = String(name).toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (String(k).toLowerCase() === want) return Array.isArray(v) ? v[0] : v;
  }
  return "";
}

function mimeToDataUrl(mime, buf) {
  const type = String(mime || "image/png").split(";")[0].trim() || "image/png";
  return `data:${type};base64,${Buffer.from(buf).toString("base64")}`;
}

function createOrgAvatarCache(opts) {
  const o = opts || {};
  const fetchImage = typeof o.fetchImage === "function" ? o.fetchImage : null;
  const now = typeof o.now === "function" ? o.now : Date.now;
  const maxEntries = Number(o.maxEntries) > 0 ? Number(o.maxEntries) : DEFAULTS.maxEntries;
  const maxBytes = Number(o.maxBytes) > 0 ? Number(o.maxBytes) : DEFAULTS.maxBytes;
  const maxImageBytes = Number(o.maxImageBytes) > 0 ? Number(o.maxImageBytes) : DEFAULTS.maxImageBytes;
  const maxConcurrent = Number(o.maxConcurrent) > 0 ? Number(o.maxConcurrent) : DEFAULTS.maxConcurrent;
  const cache = new Map();
  const inflight = new Map();
  const waiters = [];
  let totalBytes = 0;
  let blockedUntil = 0;
  let active = 0;

  function evict() {
    while (cache.size > maxEntries || totalBytes > maxBytes) {
      const first = cache.keys().next().value;
      if (first == null) break;
      const hit = cache.get(first);
      cache.delete(first);
      totalBytes -= (hit && hit.bytes) || 0;
    }
    if (totalBytes < 0) totalBytes = 0;
  }

  function remember(url, dataUrl, bytes) {
    if (cache.has(url)) {
      const prev = cache.get(url);
      totalBytes -= prev.bytes || 0;
      cache.delete(url);
    }
    cache.set(url, { dataUrl, bytes, at: now() });
    totalBytes += bytes;
    evict();
  }

  async function withSlot(fn) {
    if (active >= maxConcurrent) {
      await new Promise((resolve) => waiters.push(resolve));
    }
    active += 1;
    try { return await fn(); } finally {
      active -= 1;
      const next = waiters.shift();
      if (next) next();
    }
  }

  async function load(url, hops) {
    if (!fetchImage) return "";
    if (now() < blockedUntil) return "";
    if (hops > DEFAULTS.maxRedirects) return "";
    const res = await fetchImage(url);
    if (!res) return "";
    const status = Number(res.status) || 0;
    const headers = res.headers || {};
    if (status === 429) {
      blockedUntil = now() + parseRetryAfterMs(headers);
      return "";
    }
    if (status >= 300 && status < 400) {
      const loc = String(header(headers, "location") || "").trim();
      let next = "";
      try { next = new URL(loc, url).href; } catch { next = ""; }
      if (!next || !isAllowedAvatarUrl(next)) return "";
      try {
        if (new URL(next).hostname.toLowerCase() !== new URL(url).hostname.toLowerCase()) return "";
      } catch { return ""; }
      return load(next, hops + 1);
    }
    if (status < 200 || status >= 300) return "";
    const body = res.body;
    if (!body || !Buffer.isBuffer(body) || body.length === 0 || body.length > maxImageBytes) return "";
    const mime = header(headers, "content-type") || "image/png";
    if (!contentTypeOk(mime)) return "";
    const dataUrl = mimeToDataUrl(mime, body);
    remember(url, dataUrl, body.length);
    return dataUrl;
  }

  async function get(url) {
    const u = String(url || "").trim();
    if (!isAllowedAvatarUrl(u)) return "";
    const hit = cache.get(u);
    if (hit && hit.dataUrl) {
      cache.delete(u);
      cache.set(u, hit);
      hit.at = now();
      return hit.dataUrl;
    }
    if (inflight.has(u)) return inflight.get(u);
    const p = withSlot(() => load(u, 0)).finally(() => inflight.delete(u));
    inflight.set(u, p);
    return p;
  }

  return {
    get,
    has: (url) => cache.has(String(url || "").trim()),
    size: () => cache.size,
    bytes: () => totalBytes,
    blocked: () => now() < blockedUntil,
    blockedUntil: () => blockedUntil,
    _remember: remember,
  };
}

module.exports = {
  createOrgAvatarCache,
  isAllowedAvatarUrl,
  isSafeOrgSid,
  isSafeDataAvatar,
  ORG_SID_RE,
  SENTRY_AVATAR_PATH_PREFIXES,
  sentryAvatarPathAllowed,
  hostAllowed,
  contentTypeOk,
  parseRetryAfterMs,
  mimeToDataUrl,
  DEFAULTS,
};
