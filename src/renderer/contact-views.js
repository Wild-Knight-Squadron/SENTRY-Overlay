// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// Shared by the settings validator, control panel and game surface.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ContactViews = factory();
})(globalThis, function () {
  "use strict";
  const props = {
    identity: ["Name or hull", "text"],
    kind: ["Contact type", "pick", ["Player", "Ship"]],
    party: ["Party member", "bool"],
    org: ["Main org", "text"],
    orgs: ["All orgs", "set"],
    rank: ["Org rank", "text"],
    rep: ["Reputation", "num"],
    tags: ["Tags", "set"],
    time: ["Last seen (s)", "num"],
    ship: ["Piloting", "text"],
    pilot: ["Pilot", "text"],
    mapped: ["Linked contacts", "set"],
    nLinks: ["Link count", "num"],
    type: ["Ship model", "text"],
    hull: ["Hull ID", "text"],
    status: ["Last event", "text"],
    source: ["Source", "text"],
    location: ["Location", "text"],
    activities: ["Org activities", "set"],
    seen: ["Times seen", "num"],
    hostile: ["Hostile", "bool"],
    controlAge: ["Control age (s)", "num"],
    origin: ["Link source", "set"],
  };
  const ops = {
    text: { eq: "is", neq: "is not", contains: "contains", lacks: "excludes", one: "is one of" },
    num: { gt: "above", gte: "at least", lt: "below", lte: "at most", eq: "equals", neq: "not equal" },
    set: { has: "has", miss: "lacks", one: "has any of", every: "has all of" },
    pick: { eq: "is", neq: "is not" },
    bool: { eq: "is" },
  };
  const testOps = (f) => ({ ...ops[props[f][1]], known: "has a value", unknown: "is unknown" });
  const defaultValue = (f) =>
    ({ party: "Yes", hostile: "Yes", kind: "Player", rep: "50", nLinks: "0", time: "60", tags: "Watch" })[f] || "";
  const rule = (f = "party", op = Object.keys(testOps(f))[0], value = defaultValue(f)) => ({ f, op, value });
  const group = (join = "all", ...items) => ({ join, items });
  const baseView = (id, name, filters, fields, show = false, scope = "players", side = "right") => ({
    id,
    name,
    filters,
    fields,
    show,
    scope,
    side,
    limit: 4,
    sort: "time",
    dir: "asc",
  });
  const modes = { combined: "Combined", split: "Separate", players: "Players", ships: "Ships" };
  function defaults() {
    return {
      desktop: "combined",
      flight: "combined",
      main: true,
      links: true,
      limit: 6,
      timeout: 120,
      fields: ["org", "status", "time"],
      selected: "",
      labelFilter: "",
      views: [
        baseView("party", "Party", group("all", rule()), ["org", "ship", "time"]),
        baseView("watch", "Watchlist", group("any", rule("tags"), rule("rep", "lt", "30")), [
          "org",
          "rep",
          "tags",
        ]),
        baseView(
          "ships",
          "Linked ships",
          group("all", rule("nLinks", "gt", "0")),
          ["mapped", "pilot", "time"],
          false,
          "ships",
        ),
      ],
    };
  }
  const columns = (arr) => [
    ...new Set(arr.filter((f) => typeof f === "string" && f !== "identity" && Object.hasOwn(props, f))),
  ];
  const bounded = (n, min, max, def) => (Number.isInteger(n) && n >= min && n <= max ? n : def);
  // Reject an invalid view as a unit. Dropping just a predicate could expand
  // a restricted roster into a list containing everyone.
  function validGroup(g, depth = 0, count = { n: 0 }) {
    if (
      depth > 5 ||
      !g ||
      !["all", "any"].includes(g.join) ||
      !Array.isArray(g.items) ||
      (depth > 0 && !g.items.length)
    )
      return false;
    return g.items.every(
      (r) =>
        r &&
        ++count.n <= 64 &&
        (r.items
          ? validGroup(r, depth + 1, count)
          : typeof r.f === "string" &&
            Object.hasOwn(props, r.f) &&
            typeof r.op === "string" &&
            Object.hasOwn(testOps(r.f), r.op) &&
            typeof r.value === "string" &&
            r.value.length <= 120 &&
            (["known", "unknown"].includes(r.op) ||
              (r.value.trim() !== "" && (props[r.f][1] !== "num" || Number.isFinite(Number(r.value)))))),
    );
  }
  function normalize(input) {
    const d = defaults(),
      x = input || {},
      views = [],
      ids = new Set();
    for (const v of Array.isArray(x.views) ? x.views.slice(0, 32) : []) {
      if (
        !v ||
        typeof v.id !== "string" ||
        !/^[a-z0-9_-]{1,64}$/i.test(v.id) ||
        ids.has(v.id) ||
        typeof v.name !== "string" ||
        !v.name.trim() ||
        !validGroup(v.filters) ||
        !Array.isArray(v.fields) ||
        !["players", "ships", "both"].includes(v.scope)
      )
        continue;
      ids.add(v.id);
      const copy = (g) => group(g.join, ...g.items.map((r) => (r.items ? copy(r) : rule(r.f, r.op, r.value))));
      views.push({
        ...baseView(
          v.id,
          v.name.trim().slice(0, 38),
          copy(v.filters),
          columns(v.fields),
          v.show === true,
          v.scope,
          v.side === "left" ? "left" : "right",
        ),
        sort: typeof v.sort === "string" && Object.hasOwn(props, v.sort) ? v.sort : "time",
        dir: v.dir === "desc" ? "desc" : "asc",
        limit: bounded(v.limit, 1, 12, 4),
      });
    }
    return {
      views: views.length ? views : d.views,
      selected: ids.has(x.selected) ? x.selected : "",
      labelFilter: ids.has(x.labelFilter) ? x.labelFilter : "",
      desktop: typeof x.desktop === "string" && Object.hasOwn(modes, x.desktop) ? x.desktop : d.desktop,
      flight: typeof x.flight === "string" && Object.hasOwn(modes, x.flight) ? x.flight : d.flight,
      fields: Array.isArray(x.fields) ? columns(x.fields) : d.fields,
      limit: bounded(x.limit, 1, 12, d.limit),
      timeout: bounded(x.timeout, 15, 3600, d.timeout),
      links: x.links !== false,
      main: x.main !== false,
    };
  }
  // Options edits one preference at a time. Merge against the current library
  // so changing a rail never replaces filters or fields from another window.
  function applyPatch(previous, patch) {
    const current = normalize(previous);
    const next = { ...current, ...patch };
    const visibility = patch?.visibility;
    if (typeof visibility?.show === "boolean") {
      next.views = current.views.map((v) => v.id === visibility.id ? { ...v, show: visibility.show } : v);
    }
    return normalize(next);
  }
  const age = (sec) =>
    sec < 60 ? sec + "s" : sec < 3600 ? Math.floor(sec / 60) + "m" : Math.floor(sec / 3600) + "h";
  const noun = (n, label) => n + " " + label + (n === 1 ? "" : "s");
  const empty = (x) => x == null || x === "" || (Array.isArray(x) && !x.length);
  const low = (x) => String(x).trim().toLowerCase();
  function matches(r, row) {
    if (r.items) {
      if (!r.items.length) return true;
      return r.join === "all"
        ? r.items.every((child) => matches(child, row))
        : r.items.some((child) => matches(child, row));
    }
    const x = row[r.f],
      n = low(r.value),
      op = r.op;
    if (op === "unknown") return empty(x);
    if (op === "known") return !empty(x);
    if (empty(x) || !n) return false;
    if (props[r.f][1] === "num") {
      const a = Number(x),
        b = Number(n);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      return { gt: a > b, lt: a < b, gte: a >= b, lte: a <= b, eq: a === b, neq: a !== b }[op] === true;
    }
    const val = typeof x === "boolean" ? (x ? "yes" : "no") : low(x);
    const terms = n.split(",").map(low).filter(Boolean),
      all = Array.isArray(x) ? x.map(low) : [val];
    if (op === "one" || op === "every")
      return (
        !!terms.length && (op === "one" ? terms.some((t) => all.includes(t)) : terms.every((t) => all.includes(t)))
      );
    return (
      {
        eq: val === n,
        neq: val !== n,
        contains: val.includes(n),
        lacks: !val.includes(n),
        has: all.includes(n),
        miss: !all.includes(n),
      }[op] === true
    );
  }

  function include(v, r) {
    return (v.scope === "both" || v.scope === (r.kind === "Ship" ? "ships" : "players")) && matches(v.filters, r);
  }
  function select(v, rows) {
    return rows
      .filter((r) => include(v, r))
      .sort((a, b) => {
        const x = a[v.sort],
          y = b[v.sort];
        if (empty(x) || empty(y)) return Number(empty(x)) - Number(empty(y));
        const dir = v.dir === "asc" ? 1 : -1;
        return (
          dir *
          (props[v.sort][1] === "num"
            ? x - y
            : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" }))
        );
      });
  }
  function fieldValue(row, k, keep = true) {
    const x = row[k];
    if (empty(x)) return keep ? "—" : "";
    const label = Array.isArray(x) ? x.join(" · ") : String(x);
    return (
      {
        rep: "Rep " + label,
        party: x ? "Party" : "Non-party",
        time: "Seen " + age(Number(x)),
        controlAge: "Control " + age(Number(x)),
        hostile: x ? "Hostile" : "Friendly / neutral",
        nLinks: noun(x, "link"),
        ship: "Piloting " + label,
        pilot: "Pilot " + label,
        seen: "Seen ×" + label,
        hull: "ID " + label,
      }[k] || label
    );
  }

  const key = (ship, value) => (ship ? "s:" + value : "p:" + low(value));
  function roster(input, config, now = Date.now()) {
    const rows = [],
      index = new Map(),
      suffixes = new Map();
    for (const c of input) {
      const s = c.kind === "ship",
        raw = s ? c.entityId || c.shipId : c.handle;
      if (!raw) continue;
      const id = key(s, raw);
      if (index.has(id)) continue;
      const hull = s ? String(raw) : null,
        type = s ? c.shipClassLabel || c.classLabel || c.shipClass || c.className || "Ship" : null;
      const row = {
        id,
        kind: s ? "Ship" : "Player",
        identity: String(raw),
        hull,
        type,
        party: !!(c.party || c.partyShip),
        hostile: !!c.hostile,
        org: c.main_org,
        orgs: c.orgs?.length ? c.orgs : c.main_org ? [c.main_org] : [],
        rank: c.org_rank,
        rep: c.reputation,
        tags: c.tags,
        location: c.location,
        activities: c.activities,
        seen: c.timesSeen,
        source: c.sourceLabel || c.senderHandle || "",
        status: ["pilot", "vehicle-control"].includes(c.lastEvent) ? "" : c.lastEvent,
        time: c.lastSeenAt ? Math.max(0, Math.floor((now - c.lastSeenAt) / 1000)) : null,
        peers:
          (s ? c.associatedHandles : c.associatedShipIds || [c.associatedShipId])
            ?.filter(Boolean)
            .map((v) => key(!s, v)) || [],
        origin: [...new Set((c.linkSources || []).map((l) => l.source))],
        history: c.controlHistory || [],
        pinned: !!c.pinned,
      };
      if (s) suffixes.set(hull.slice(-4), (suffixes.get(hull.slice(-4)) || 0) + 1);
      rows.push(row);
      index.set(id, row);
    }
    for (const r of rows)
      if (r.hull) r.identity = r.type + " #" + (suffixes.get(r.hull.slice(-4)) > 1 ? r.hull : r.hull.slice(-4));
    for (const r of rows) {
      r.mapped = r.peers.map((id) => index.get(id)?.identity || (id.startsWith("s:") ? "#" : "") + id.slice(2));
      r.nLinks = r.peers.length;
      const e = r.history[0];
      if (e && e.action === "enter" && now >= e.at && now - e.at < config.timeout * 1000) {
        const peer = key(!r.hull, r.hull ? e.handle : e.shipId);
        r.controlAge = Math.floor((now - e.at) / 1000);
        r.control = peer;
        if (r.hull) r.pilot = e.handle;
        else r.ship = index.get(peer)?.identity || "#" + e.shipId;
      }
    }
    return rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || (a.time ?? Infinity) - (b.time ?? Infinity));
  }
  // Only collapse reciprocal, still-current observations. A filtered-out hull
  // must never make its pilot disappear from the visible list.
  function sections(rows, mode) {
    const players = rows.filter((r) => !r.hull),
      ships = rows.filter((r) => r.hull);
    if (mode === "combined") {
      const paired = new Map(ships.map((s) => [s.id, s.control]));
      return [["Contacts", rows.filter((r) => r.hull || !r.control || paired.get(r.control) !== r.id)]];
    }
    return [
      ["Players", players],
      ["Ships", ships],
    ].filter(([k]) => mode === "split" || low(k) === mode);
  }
  function escaped(s) {
    return String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  }
  return {
    props,
    rule,
    group,
    testOps,
    baseView,
    modes,
    defaults,
    normalize,
    applyPatch,
    validGroup,
    include,
    select,
    roster,
    sections,
    fieldValue,
    escaped,
    low,
    age,
    noun,
    key,
  };
});
