// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Org-group header avatars on the Contacts player list (Group by: Org).
 * Electron-free: grouping stays sync; avatars fill in from cache.
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OrgGroupAvatar = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const CACHE_CAP = 200;
  const CACHE_TTL_MS = 5 * 60 * 1000;

  function orgSidFromGroup(g) {
    if (!g) return "";
    const id = String(g.id || "");
    if (id.startsWith("org:") && id.length > 4) return id.slice(4).trim();
    const label = String(g.label || "").trim();
    if (!label || /^no org$/i.test(label) || /^unknown$/i.test(label)) return "";
    return label;
  }

  function shouldShowOrgGroupAvatar(settings, by) {
    return String(by || "") === "org" && (!settings || settings.showOrgGroupAvatars !== false);
  }

  function letterFor(sid) {
    const ch = String(sid || "?").trim().charAt(0);
    return ch ? ch.toUpperCase() : "?";
  }

  function avatarFromRows(rows) {
    for (const row of rows || []) {
      const url = row && (row.org_avatar_url || row.org_avatar);
      if (url) return String(url);
    }
    return "";
  }

  function cachedEntry(cache, sid) {
    const key = String(sid || "").trim().toLowerCase();
    if (!key || !cache || typeof cache.get !== "function") return null;
    const hit = cache.get(key);
    return hit && typeof hit === "object" ? hit : null;
  }

  function cachedDisplayUrl(cache, sid, now) {
    const hit = cachedEntry(cache, sid);
    if (!hit) return "";
    const at = Number(hit.at) || 0;
    if (at && now && now - at > CACHE_TTL_MS) return hit.dataUrl || "";
    return hit.dataUrl || "";
  }

  function capCache(cache, max) {
    const cap = Number(max) > 0 ? Number(max) : CACHE_CAP;
    if (!cache || typeof cache.size !== "number" || cache.size <= cap) return 0;
    let dropped = 0;
    if (typeof cache.keys !== "function" || typeof cache.delete !== "function") return 0;
    for (const key of cache.keys()) {
      if (cache.size <= cap) break;
      cache.delete(key);
      dropped += 1;
    }
    return dropped;
  }

  const ORG_SID_RE = /^[A-Za-z0-9_-]{1,32}$/;

  function isSafeOrgSid(sid) {
    return ORG_SID_RE.test(String(sid || "").trim());
  }

  function uniqueOrgSids(groups) {
    const out = [];
    const seen = new Set();
    for (const g of groups || []) {
      const sid = orgSidFromGroup(g);
      if (!isSafeOrgSid(sid)) continue;
      const key = sid.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(sid);
    }
    return out;
  }

  return {
    orgSidFromGroup,
    shouldShowOrgGroupAvatar,
    letterFor,
    avatarFromRows,
    cachedDisplayUrl,
    capCache,
    uniqueOrgSids,
    isSafeOrgSid,
    ORG_SID_RE,
    CACHE_CAP,
    CACHE_TTL_MS,
  };
});
