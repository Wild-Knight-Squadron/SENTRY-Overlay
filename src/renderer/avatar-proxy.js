// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Resolve https avatar URLs through the main-process cache (data: URLs).
 * Electron-free for node tests; fetch is a no-op without sentryOverlay.
 * LRU cap matches src/main/org-avatar-cache DEFAULTS.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.AvatarProxy = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const MAX_ENTRIES = 80;
  const MAX_BYTES = 8 * 1024 * 1024;
  const cache = new Map();
  const pending = new Set();
  const listeners = new Set();
  let totalBytes = 0;
  let timer = 0;

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function isSafeDataAvatar(url) {
    const s = String(url || "").trim();
    const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(s);
    if (!m) return false;
    const b64 = m[2];
    return b64.length > 0 && b64.length % 4 === 0;
  }

  function nativeFetch() {
    const api = (typeof globalThis !== "undefined" && globalThis.sentryOverlay)
      || (typeof window !== "undefined" && window.sentryOverlay)
      || null;
    return api && typeof api.fetchOrgAvatar === "function" ? api.fetchOrgAvatar.bind(api) : null;
  }

  function evict() {
    while (cache.size > MAX_ENTRIES || totalBytes > MAX_BYTES) {
      const first = cache.keys().next().value;
      if (first == null) break;
      const hit = cache.get(first);
      cache.delete(first);
      totalBytes -= (hit && hit.bytes) || 0;
    }
    if (totalBytes < 0) totalBytes = 0;
  }

  function store(url, dataUrl, failed) {
    const u = String(url || "").trim();
    if (!u) return;
    const src = isSafeDataAvatar(dataUrl) ? String(dataUrl) : "";
    const bytes = src.length;
    if (cache.has(u)) {
      totalBytes -= (cache.get(u).bytes || 0);
      cache.delete(u);
    }
    cache.set(u, { dataUrl: src, failed: failed || !src, bytes });
    totalBytes += bytes;
    evict();
  }

  function touch(url) {
    const hit = cache.get(url);
    if (!hit) return;
    cache.delete(url);
    cache.set(url, hit);
  }

  function onChange(fn) {
    if (typeof fn !== "function") return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function notify() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = 0;
      listeners.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
    }, 160);
  }

  function remember(url, dataUrl) {
    store(url, dataUrl, !dataUrl);
  }

  function displayUrl(url) {
    const u = String(url || "").trim();
    if (isSafeDataAvatar(u)) return u;
    if (!/^https:\/\//i.test(u)) return "";
    const hit = cache.get(u);
    if (hit && hit.dataUrl && isSafeDataAvatar(hit.dataUrl)) {
      touch(u);
      return hit.dataUrl;
    }
    if (hit && hit.failed) return "";
    ensure(u);
    return "";
  }

  function ensure(url) {
    const u = String(url || "").trim();
    if (!/^https:\/\//i.test(u) || pending.has(u)) return;
    if (cache.has(u) && cache.get(u).dataUrl) return;
    const fetch = nativeFetch();
    if (!fetch) {
      store(u, "", true);
      return;
    }
    pending.add(u);
    fetch({ url: u }).then((res) => {
      const dataUrl = res && res.dataUrl ? String(res.dataUrl) : "";
      store(u, dataUrl, !dataUrl);
      if (isSafeDataAvatar(dataUrl)) notify();
    }).catch(() => {
      store(u, "", true);
    }).finally(() => pending.delete(u));
  }

  function img(url, className) {
    const src = displayUrl(url);
    if (!src) return "";
    return `<img class="${esc(className || "df-avatar")}" src="${esc(src)}" alt="" decoding="sync">`;
  }

  return {
    displayUrl,
    ensure,
    remember,
    img,
    onChange,
    isSafeDataAvatar,
    MAX_ENTRIES,
    MAX_BYTES,
    _cache: cache,
    _bytes: () => totalBytes,
  };
});
