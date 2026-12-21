// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BriefFields = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const INTEL_PARTS = [
    { id: "reputation_slider", label: "Reputation slider" },
    { id: "reputation_value", label: "Reputation value" },
    { id: "tags_view", label: "Tags view" },
    { id: "tags_edit", label: "Edit tags" },
    { id: "notes_feed", label: "Note feed" },
    { id: "notes_add", label: "Add note" },
  ];
  const NOTE_PARTS = ["notes_feed", "notes_add"];
  const TAG_PARTS = ["tags_view", "tags_edit"];

  const CITIZEN = [
    { id: "title", label: "Title" },
    { id: "citizen_record", label: "UEE citizen record" },
    { id: "enlisted", label: "Enlisted" },
    { id: "fluency", label: "Fluency" },
    { id: "location", label: "Location" },
    { id: "website", label: "Website" },
    { id: "bio", label: "Bio" },
    { id: "probation", label: "Probation" },
    { id: "first_added", label: "First added" },
    { id: "last_fetched", label: "Last fetched" },
    { id: "is_archived", label: "Archived" },
    { id: "memberships", label: "Organizations" },
    { id: "membership_history", label: "Membership history" },
    { id: "changes", label: "Recent changes" },
    ...INTEL_PARTS,
    { id: "links", label: "SENTRY / RSI links" },
  ];

  const ORG = [
    { id: "member_count", label: "Member count" },
    { id: "primary_activity", label: "Primary activity" },
    { id: "secondary_activity", label: "Secondary activity" },
    { id: "description", label: "Description" },
    { id: "history", label: "History" },
    { id: "manifesto", label: "Manifesto" },
    { id: "charter", label: "Charter" },
    { id: "first_added", label: "First added" },
    { id: "last_fetched", label: "Last fetched" },
    { id: "is_archived", label: "Archived" },
    { id: "memberships", label: "Members" },
    { id: "changes", label: "Recent changes" },
    ...INTEL_PARTS,
    { id: "links", label: "SENTRY / RSI links" },
  ];

  const CITIZEN_DEFAULT_ON = new Set([
    "title", "enlisted", "memberships", "reputation_slider", "tags_view", "tags_edit", "notes_feed", "notes_add", "links",
  ]);
  const ORG_DEFAULT_ON = new Set([
    "member_count", "primary_activity", "secondary_activity", "description", "reputation_slider", "tags_view", "tags_edit", "notes_feed", "notes_add", "links",
  ]);

  const INTEL_IDS = INTEL_PARTS.map((p) => p.id);

  function catalog(kind) {
    return kind === "organization" ? ORG : CITIZEN;
  }

  function defaultOn(kind) {
    return kind === "organization" ? ORG_DEFAULT_ON : CITIZEN_DEFAULT_ON;
  }

  function defaults(kind) {
    const on = defaultOn(kind);
    return partition(catalog(kind).map((field) => ({ id: field.id, enabled: on.has(field.id) })));
  }

  function partition(list) {
    const on = list.filter((item) => item.enabled);
    const off = list.filter((item) => !item.enabled);
    return on.concat(off);
  }

  function expandLegacyIntel(list) {
    if (!Array.isArray(list)) return list;
    const intel = list.find((item) => item && item.id === "intel");
    if (!intel) return list;
    const enabled = intel.enabled !== false;
    const without = list.filter((item) => item && item.id !== "intel");
    const have = new Set(without.map((item) => item && item.id));
    const extras = INTEL_IDS.filter((id) => !have.has(id)).map((id) => ({ id, enabled }));
    const idx = list.findIndex((item) => item && item.id === "intel");
    const next = without.slice();
    next.splice(Math.max(0, idx), 0, ...extras);
    return next;
  }

  function expandLegacyNotes(list) {
    if (!Array.isArray(list)) return list;
    const notes = list.find((item) => item && item.id === "notes");
    if (!notes) return list;
    const enabled = notes.enabled !== false;
    const without = list.filter((item) => item && item.id !== "notes");
    const have = new Set(without.map((item) => item && item.id));
    const extras = NOTE_PARTS.filter((id) => !have.has(id)).map((id) => ({ id, enabled }));
    const idx = list.findIndex((item) => item && item.id === "notes");
    const next = without.slice();
    next.splice(Math.max(0, idx), 0, ...extras);
    return next;
  }

  function expandLegacyTags(list) {
    if (!Array.isArray(list)) return list;
    const tags = list.find((item) => item && item.id === "tags");
    if (!tags) return list;
    const enabled = tags.enabled !== false;
    const without = list.filter((item) => item && item.id !== "tags");
    const have = new Set(without.map((item) => item && item.id));
    const extras = TAG_PARTS.filter((id) => !have.has(id)).map((id) => ({ id, enabled }));
    const idx = list.findIndex((item) => item && item.id === "tags");
    const next = without.slice();
    next.splice(Math.max(0, idx), 0, ...extras);
    return next;
  }

  function normalize(kind, list) {
    const cat = catalog(kind);
    const known = new Map(cat.map((field) => [field.id, field]));
    const seen = new Set();
    const out = [];
    const source = expandLegacyTags(expandLegacyNotes(expandLegacyIntel(list)));
    if (Array.isArray(source)) {
      for (const item of source) {
        const id = item && item.id;
        if (!known.has(id) || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, enabled: item.enabled !== false });
      }
    }
    const on = defaultOn(kind);
    for (const field of cat) {
      if (seen.has(field.id)) continue;
      out.push({ id: field.id, enabled: on.has(field.id) });
    }
    return partition(out);
  }

  function labeled(kind, list) {
    const labels = new Map(catalog(kind).map((field) => [field.id, field.label]));
    return normalize(kind, list).map((item) => ({
      ...item,
      label: labels.get(item.id) || item.id,
    }));
  }

  function move(list, index, delta) {
    const next = partition(list.slice());
    const dest = index + delta;
    if (dest < 0 || dest >= next.length) return next;
    if (next[index].enabled !== next[dest].enabled) return next;
    const [row] = next.splice(index, 1);
    next.splice(dest, 0, row);
    return partition(next);
  }

  function setEnabled(list, id, enabled) {
    const mapped = list.map((item) => (item.id === id ? { ...item, enabled: Boolean(enabled) } : item));
    const item = mapped.find((row) => row.id === id);
    if (!item) return partition(mapped);
    const rest = mapped.filter((row) => row.id !== id);
    const on = rest.filter((row) => row.enabled);
    const off = rest.filter((row) => !row.enabled);
    if (item.enabled) return partition(on.concat([item], off));
    return on.concat([item], off);
  }

  return {
    CITIZEN,
    ORG,
    INTEL_PARTS,
    catalog,
    defaults,
    normalize,
    labeled,
    move,
    setEnabled,
    partition,
  };
});
