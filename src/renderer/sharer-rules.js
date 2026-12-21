// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.119 Data view: inbound sharer rules (overlay-data-sources-ux.md 5a).
 * Pure and Electron-free (main + renderer + node tests).
 *
 * - One setting per user: a sharer's valve (SENTRY "Receive") and filter are
 * single values, wherever the sharer is shown (several orgs, no org).
 * - Org actions are "set once" cascades: they copy a valve / filter onto the
 * current members at that moment. A later change on one member wins.
 * - New sharers: if one of the orgs that GRANT the share to you has a last
 * cascade, they inherit it (several orgs: off beats on, filters intersect).
 * Otherwise a new sharer on YOUR server starts on; on another server nothing
 * changes (held until Force receive, as before).
 * - 0.1.138 (ticket 1172): grouping is by the share routes that actually reach
 * the viewer (via_routes on presence, via/via_id on an older API, the
 * share-history via list for history-only sharers). The sender's public orgs
 * never create headers, and the old settings.sharerOrgs book is retired.
 * Nothing here is sent to the org or the sharer; filters are local only.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./contact-origin"));
  else root.SharerRules = factory(root.ContactOrigin);
})(typeof globalThis !== "undefined" ? globalThis : this, function (ContactOrigin) {
  const key = (h) => String(h || "").trim().toLowerCase();
  const ORG_SID_RE = /^[A-Z0-9_-]{1,32}$/;

  /** 0.1.138 (ticket 1172): the org SIDs whose share grant actually reaches the
 * viewer for one sharer row. Only matching routes count:
 * - via_routes (SENTRY-API BUG-138-08, build_source_rows shape:
 * [{entity_type: citizen|organization|group, to}]): the authority when it
 * is an array, even when it holds only direct/group routes;
 * - older API (no via_routes key): via "organization" with via_id;
 * - history-only sharers: the share-history via list (entity_type/to).
 * Direct and group routes never produce an org. The sender's public orgs are
 * never used (the old settings.sharerOrgs book is retired; it is ignored). */
  function routeOrgSid(r) {
    if (!r || typeof r !== "object") return null;
    const kind = String((r.entity_type || r.kind || r.type) || "").toLowerCase();
    if (kind !== "organization" && kind !== "org") return null;
    return r.to || r.org_sid || r.orgSid || r.sid || null;
  }

  function grantOrgsOf(src) {
    const out = [];
    const push = (sid) => {
      const s = String(sid || "").trim().toUpperCase();
      if (s && ORG_SID_RE.test(s) && !out.includes(s)) out.push(s);
    };
    const routes = src && Array.isArray(src.via_routes) ? src.via_routes : null;
    if (routes) {
      // via_routes is the authority when present: do NOT fall back to
      // via/via_id just because it holds only direct or group routes.
      for (const r of routes) push(routeOrgSid(r));
      return out;
    }
    const via = String((src && src.via) || "").toLowerCase();
    if (via === "organization" || via === "org") push(src && (src.via_id || src.viaId || src.org_sid));
    if (!out.length && src && Array.isArray(src.via_list)) {
      for (const r of src.via_list) push(routeOrgSid(r));
    }
    return out;
  }

  /** Orgs whose grant reaches the viewer (for inheritance and org member lists). */
  function orgsOf(src, settings) {
    void settings; // the retired sharerOrgs book is intentionally never read
    return grantOrgsOf(src && typeof src === "object" ? src : { handle: src });
  }

  function intersectFilters(list) {
    const out = {};
    for (const k of ContactOrigin.FILTER_KEYS) out[k] = list.every((f) => f && f[k] === true);
    return out;
  }

  /** Last cascades of the orgs that grant this sharer's share to you, merged
 * (most restrictive wins). */
  function inheritedCascade(src, settings) {
    const cascades = (settings && settings.orgCascades) || {};
    const orgs = orgsOf(src, settings);
    const hits = orgs.map((sid) => cascades[sid]).filter((c) => c && typeof c === "object");
    if (!hits.length) return null;
    const valves = hits.filter((c) => typeof c.valve === "boolean").map((c) => c.valve);
    const filters = hits.filter((c) => c.filter && typeof c.filter === "object").map((c) => c.filter);
    return {
      valve: valves.length ? valves.every(Boolean) : null,
      filter: filters.length ? intersectFilters(filters.map((f) => ContactOrigin.normalizeFilter(f))) : null,
      orgs: orgs.filter((sid) => cascades[sid]),
    };
  }

 /**
 * Decide what to do with sharers seen for the first time.
 * sources: presence rows ({handle, you_subscribed, same_shard}).
 * Returns { subscribe: [{handle, on}], filters: {handle: filter}, known: {handle: ts} }.
 */
  function decideNewSharers(sources, settings, now) {
    const known = { ...((settings && settings.knownSharers) || {}) };
    const out = { subscribe: [], filters: {}, known, changed: false };
    const at = Number(now) || Date.now();
    for (const row of Array.isArray(sources) ? sources : []) {
      const h = key(row && row.handle);
      if (!h || known[h]) continue;
      const inherit = inheritedCascade(row, settings);
      if (inherit) {
        if (inherit.valve !== null && Boolean(row.you_subscribed) !== inherit.valve) out.subscribe.push({ handle: h, on: inherit.valve });
        if (inherit.filter) out.filters[h] = inherit.filter;
        known[h] = at;
        out.changed = true;
        continue;
      }
      if (row.same_shard) {
        if (!row.you_subscribed) out.subscribe.push({ handle: h, on: true });
        known[h] = at;
        out.changed = true;
      }
      // Other server: unchanged (held until Force receive); decided when first seen on yours.
    }
    return out;
  }

  /** Valve state of an org row: "on" | "off" | "mixed" (+ who is off). */
  function orgValveState(members) {
    const list = Array.isArray(members) ? members : [];
    if (!list.length) return { state: "off", off: [], on: [] };
    const on = list.filter((m) => m.you_subscribed).map((m) => m.handle);
    const off = list.filter((m) => !m.you_subscribed).map((m) => m.handle);
    return { state: off.length === 0 ? "on" : on.length === 0 ? "off" : "mixed", on, off };
  }

  /** Clicking an org valve: mixed -> all on; on -> all off; off -> all on. */
  function nextOrgValve(state) {
    return state === "on" ? false : true;
  }

  function sameFilter(a, b) {
    return ContactOrigin.FILTER_KEYS.every((k) => Boolean(a && a[k]) === Boolean(b && b[k]));
  }

  /** "custom" when a member's filter differs from the org's last applied filter. */
  function orgFilterCustom(sid, members, settings) {
    const c = ((settings && settings.orgCascades) || {})[String(sid || "").toUpperCase()];
    if (!c || !c.filter) return false;
    const want = ContactOrigin.normalizeFilter(c.filter);
    return (members || []).some((m) => !sameFilter(ContactOrigin.filterFor(m.handle, settings), want));
  }

 /**
 * Apply a set-once cascade to the CURRENT members. Returns the settings patch
 * and the subscribe calls to make. Nothing is locked.
 */
  function cascade(sid, change, members, settings) {
    const s = settings || {};
    const org = String(sid || "").toUpperCase();
    const prev = (s.orgCascades || {})[org] || {};
    const rec = { ...prev, at: Date.now() };
    const patch = {};
    const subscribe = [];
    if (change && typeof change.valve === "boolean") {
      rec.valve = change.valve;
      for (const m of members || []) if (Boolean(m.you_subscribed) !== change.valve) subscribe.push({ handle: key(m.handle), on: change.valve });
    }
    if (change && change.filter) {
      const f = ContactOrigin.normalizeFilter(change.filter);
      rec.filter = f;
      const per = { ...(s.sharerFilters || {}) };
      for (const m of members || []) per[key(m.handle)] = { ...f };
      patch.sharerFilters = per;
    }
    patch.orgCascades = { ...(s.orgCascades || {}), [org]: rec };
    const known = { ...(s.knownSharers || {}) };
    for (const m of members || []) if (!known[key(m.handle)]) known[key(m.handle)] = Date.now();
    patch.knownSharers = known;
    return { patch, subscribe };
  }

  /** Group sources by the org routes that grant their share to you. A sharer
 * granted through two orgs shows under both; direct and group-only shares go
 * under "No org / direct shares". `settings` is accepted for callers but the
 * retired sharerOrgs book is never read (ticket 1172). */
  function groupByOrg(sources, settings) {
    void settings;
    const groups = new Map();
    const none = [];
    for (const row of Array.isArray(sources) ? sources : []) {
      const orgs = grantOrgsOf(row);
      if (!orgs.length) { none.push(row); continue; }
      for (const sid of orgs) {
        if (!groups.has(sid)) groups.set(sid, []);
        groups.get(sid).push(row);
      }
    }
    const list = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([sid, members]) => ({ sid, members }));
    return { orgs: list, none };
  }

  return { decideNewSharers, inheritedCascade, orgValveState, nextOrgValve, orgFilterCustom, cascade, groupByOrg, intersectFilters, orgsOf, grantOrgsOf };
});
