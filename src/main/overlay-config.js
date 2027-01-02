// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.138 (OPT-138-06, OPT-138-07): one shared overlay-settings model.
 *
 * Pure module (no Electron): the single source of truth for overlay-related
 * settings, stored under settings.overlayConfig in settings.json. Every
 * window (the in-overlay Overlay Configuration window and the control-panel
 * Options tab) reads and patches it through the main-process IPC
 * overlayConfig:get / overlayConfig:patch and hears about changes on
 * overlayConfig:changed.
 *
 * Schema version 1:
 * { version: 1, onTop: true, configWindow: { x: 0.70, y: 0.10 } }
 * configWindow x/y are fractions of the overlay window, clamped to 0..0.9.
 *
 * Schema version 2 adds the name-reader branch (OPT-138-07):
 * nameReader: {
 * enabled: true, // master switch for name tags
 * types: {
 * globalChat: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
 * party: { enabled: true, fields: ["mainOrg","intelTags"], anchor: "top", layout: "stacked", gapPx: 4 },
 * target: { enabled: true, fields: ["mainOrg","auxOrgs","intelTags","reputation","orgActivities"], anchor: "right", layout: "stacked", gapPx: 4 },
 * nearby: { enabled: false, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 }
 * }
 * }
 * fields is the draw order, no duplicates; anchors are the eight sides and
 * corners; layouts are stacked or inline; gapPx is an integer 0..24.
 *
 * Schema version 3 adds widget membership (OPT-138-10):
 * widgets: ["contacts", "feed"] // which overlay widgets are shown
 * The list keeps known ids only (no duplicates, given order); a missing
 * value gives both defaults, an explicit empty array stays empty.
 * Placement, size and opacity stay in the per-resolution layout book;
 * this list is only the add/remove membership the shared panel edits.
 *
 * Schema version 4 adds the community reputation branch (REP-139-32):
 * communityReputation: {
 * enabled: false, // opt-in in Options; off changes nothing
 * view: "public", // "public" | "private" | "combined"
 * showScore: true,
 * showConfidence: true,
 * showPlaystyleTags: true,
 * showConductTags: true,
 * maxTags: 3
 * }
 * view "private" and "combined" are only usable when signed in; enforcement
 * belongs to the future lookup/UI tickets, the model only validates the
 * values. No network or drawing happens while enabled is false.
 *
 * One-time migration (OPT-138-07): a settings file whose overlayConfig is
 * absent gets the nameReader branch from the old keys instead of defaults:
 * types.globalChat.enabled = settings.includeGlobalChatTags; the party and
 * target fields arrays become the old readerSlots contents in order top,
 * right, bottom, left (org -> mainOrg, tags -> intelTags, reputation ->
 * reputation; empty slots are skipped). The old keys are never changed or
 * deleted: rollback and the old hud.js drawing code still read them.
 */

const SCHEMA_VERSION = 4;

// Detection types that get their own on/off + info-field settings.
const TYPE_IDS = Object.freeze(["globalChat", "party", "target", "nearby"]);

// Allowed info fields (array order is draw order, duplicates are dropped).
// REP-139-34: communityReputation and communityTags are selectable info
// fields; they stay unchecked by default for every name-reader type (the
// per-type default field lists below are unchanged).
// Issue : stance is the nameplate-colour Stance field (Hostile / Ally /
// Neutral, sampled locally from the detected plate colour); it is unchecked
// by default for every type like the REP-139-34 fields. stanceMarker is a
// separate off-by-default per-type option (small coloured dot next to the
// name), not an info field.
const FIELD_IDS = Object.freeze([
  "mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities",
  "rank", "party", "ship", "mapped", "nLinks", "time", "location",
  "communityReputation", "communityTags", "stance",
]);

// REP-139-35 (): the builder-facing projection of the shared
// communityReputation model lives in the reader (app.js
// reputationOptionsFor) and the overlay (name-tag-samples fixtures); it is
// derived from the normalized model, never stored separately.

const ALLOWED_ANCHORS = Object.freeze([
  "top", "bottom", "left", "right", "topLeft", "topRight", "bottomLeft", "bottomRight",
]);

const ALLOWED_LAYOUTS = Object.freeze(["stacked", "inline"]);

// Overlay widget catalog (OPT-138-10): the widget types the shared model
// remembers as shown. Mirrors HudLayout TYPES ("contacts", "feed").
const WIDGET_IDS = Object.freeze(["contacts", "feed"]);

// Default widgets on a fresh config: the HudLayout defaults both ship.
const DEFAULT_WIDGETS = Object.freeze(["contacts", "feed"]);

const GAP_PX_MIN = 0;
const GAP_PX_MAX = 24;

// Community reputation (REP-139-32).
const REP_VIEWS = Object.freeze(["public", "private", "combined"]);
const MAX_TAGS_MIN = 1;
const MAX_TAGS_MAX = 10;
const DEFAULT_MAX_TAGS = 3;

function defaultCommunityReputation() {
  return {
    enabled: false,
    view: "public",
    showScore: true,
    showConfidence: true,
    showPlaystyleTags: true,
    showConductTags: true,
    maxTags: DEFAULT_MAX_TAGS,
  };
}

// Legacy readerSlots values -> shared-model field ids.
const LEGACY_SLOT_FIELD = Object.freeze({
  org: "mainOrg",
  tags: "intelTags",
  reputation: "reputation",
});

// The old defaults main.js normalizeSlots falls back to when readerSlots
// is absent or has bad values (main.js: top org, right tags, bottom
// reputation, left empty).
const LEGACY_DEFAULT_SLOTS = Object.freeze({
  top: "org",
  right: "tags",
  bottom: "reputation",
  left: "",
});

const DEFAULT_TYPE_FIELDS = Object.freeze({
  globalChat: Object.freeze(["mainOrg"]),
  party: Object.freeze(["mainOrg", "intelTags"]),
  target: Object.freeze(["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"]),
  nearby: Object.freeze(["mainOrg"]),
});

const DEFAULT_TYPE_ENABLED = Object.freeze({
  globalChat: true,
  party: true,
  target: true,
  nearby: false,
});

const DEFAULT_TYPE_ANCHOR = Object.freeze({
  globalChat: "top",
  party: "top",
  target: "right",
  nearby: "top",
});

function defaultTypeConfig(typeId) {
  return {
    enabled: DEFAULT_TYPE_ENABLED[typeId],
    fields: DEFAULT_TYPE_FIELDS[typeId].slice(),
    stanceMarker: false,
    anchor: DEFAULT_TYPE_ANCHOR[typeId],
    layout: "stacked",
    gapPx: 4,
  };
}

function defaultNameReader() {
  return {
    enabled: true,
    types: {
      globalChat: defaultTypeConfig("globalChat"),
      party: defaultTypeConfig("party"),
      target: defaultTypeConfig("target"),
      nearby: defaultTypeConfig("nearby"),
    },
  };
}

const DEFAULTS = Object.freeze({
  version: SCHEMA_VERSION,
  onTop: true,
  configWindow: Object.freeze({ x: 0.7, y: 0.1 }),
  widgets: Object.freeze(DEFAULT_WIDGETS.slice()),
  nameReader: defaultNameReader(),
  communityReputation: defaultCommunityReputation(),
});

const FRACTION_MIN = 0;
const FRACTION_MAX = 0.9;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clampFraction(value, fallback) {
  const n = typeof value === "number" && Number.isFinite(value) ? value : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(FRACTION_MAX, Math.max(FRACTION_MIN, n));
}

function clampGapPx(value, fallback) {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(GAP_PX_MAX, Math.max(GAP_PX_MIN, n));
}

function normalizeAnchor(value, fallback) {
  return ALLOWED_ANCHORS.includes(value) ? value : fallback;
}

function normalizeLayout(value, fallback) {
  return ALLOWED_LAYOUTS.includes(value) ? value : fallback;
}

/** Keep allowed fields in draw order; drop invalid entries and duplicates.
 * A non-empty array whose entries are all invalid falls back (a type
 * never silently loses every field); an explicit empty array stays empty. */
function normalizeFields(value, fallback) {
  if (!Array.isArray(value)) return fallback.slice();
  const out = [];
  for (const field of value) {
    if (FIELD_IDS.includes(field) && !out.includes(field)) out.push(field);
  }
  if (out.length === 0 && value.length > 0) return fallback.slice();
  return out;
}

function normalizeEnabled(value, fallback) {
  return value === true || value === false ? value : fallback;
}

function normalizeView(value, fallback) {
  return REP_VIEWS.includes(value) ? value : fallback;
}

function clampMaxTags(value, fallback) {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_TAGS_MAX, Math.max(MAX_TAGS_MIN, n));
}

/**
 * One community-reputation object: every invalid value is replaced by its
 * default (a garbage branch never enables the feature by accident). Missing
 * keys give the defaults - old settings files load with the defaults.
 */
function normalizeCommunityReputation(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const d = DEFAULTS.communityReputation;
  return {
    enabled: normalizeEnabled(src.enabled, d.enabled),
    view: normalizeView(src.view, d.view),
    showScore: normalizeEnabled(src.showScore, d.showScore),
    showConfidence: normalizeEnabled(src.showConfidence, d.showConfidence),
    showPlaystyleTags: normalizeEnabled(src.showPlaystyleTags, d.showPlaystyleTags),
    showConductTags: normalizeEnabled(src.showConductTags, d.showConductTags),
    maxTags: clampMaxTags(src.maxTags, d.maxTags),
  };
}

/**
 * Widget membership list (OPT-138-10): keep known widget ids, drop
 * unknown entries and duplicates, keep the given order. A missing or
 * non-array value falls back to the default widgets; an explicit empty
 * array stays empty (the user removed every widget).
 */
function normalizeWidgets(value, fallback) {
  if (!Array.isArray(value)) return fallback.slice();
  const out = [];
  for (const id of value) {
    if (WIDGET_IDS.includes(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * One detection type: every invalid value is replaced by that type's
 * default. An unknown typeId yields a disabled default type.
 */
function normalizeTypeConfig(raw, typeId) {
  if (!TYPE_IDS.includes(typeId)) {
    return { enabled: false, fields: ["mainOrg"], stanceMarker: false, anchor: "top", layout: "stacked", gapPx: 4 };
  }
  const src = isPlainObject(raw) ? raw : {};
  return {
    enabled: normalizeEnabled(src.enabled, DEFAULT_TYPE_ENABLED[typeId]),
    fields: normalizeFields(src.fields, DEFAULT_TYPE_FIELDS[typeId]),
    // Issue : the small stance marker is off by default for every type.
    stanceMarker: normalizeEnabled(src.stanceMarker, false),
    anchor: normalizeAnchor(src.anchor, DEFAULT_TYPE_ANCHOR[typeId]),
    layout: normalizeLayout(src.layout, "stacked"),
    gapPx: clampGapPx(src.gapPx, 4),
  };
}

/**
 * One-time migration from the old settings (OPT-138-07). `legacy` is the
 * whole settings object as parsed from settings.json; readerSlots and
 * includeGlobalChatTags are read but never modified. Returns a full
 * nameReader object. Missing or garbage legacy keys give the defaults.
 *
 * `rawOverlayConfig` handling: this migration runs only when overlayConfig
 * is absent from the stored file or is not a plain object. A stored
 * schema-1 config (a plain object without nameReader) goes through
 * normalize() instead, which keeps its own onTop/configWindow and fills
 * nameReader from the schema-2 defaults - it never touches the legacy keys.
 */
function migrateFromLegacy(legacy) {
  const src = isPlainObject(legacy) ? legacy : {};
  const rawSlots = src.readerSlots;
  // Missing or garbage readerSlots: use the old defaults so an existing
  // user keeps what they see today (the old normalizeSlots fallback).
  const slots = isPlainObject(rawSlots) ? rawSlots : LEGACY_DEFAULT_SLOTS;
  const hasSlotValue = (key) => Object.prototype.hasOwnProperty.call(slots, key);
  const includeGlobalChatTags =
    src.includeGlobalChatTags === true || src.includeGlobalChatTags === false
      ? src.includeGlobalChatTags
      : true;

  // The old slot contents, in order top, right, bottom, left. Missing
  // sides count as empty; an explicit empty book yields no fields.
  const slotOrder = ["top", "right", "bottom", "left"];
  const fields = [];
  let anchor = null;
  for (const side of slotOrder) {
    const value = hasSlotValue(side) ? slots[side] : "";
    const mapped = LEGACY_SLOT_FIELD[value];
    if (!mapped) continue;
    if (!fields.includes(mapped)) fields.push(mapped);
    if (anchor === null) anchor = side;
  }

  const types = {};
  for (const typeId of TYPE_IDS) {
    types[typeId] = defaultTypeConfig(typeId);
  }
  types.globalChat.enabled = includeGlobalChatTags;
  // The migrated book replaces the party/target defaults: an explicit book
  // migrates as-is (an all-empty book means the user cleared every slot),
  // a missing/garbage book migrated from the old default slots.
  for (const typeId of ["party", "target"]) {
    types[typeId].fields = fields.slice();
    types[typeId].anchor = fields.length ? anchor : DEFAULT_TYPE_ANCHOR[typeId];
  }
  return { enabled: true, types };
}

/**
 * Return a fully valid config object. Unknown keys are dropped, bad values
 * are replaced by defaults. Never throws; garbage in, defaults out.
 */
function normalize(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const cw = isPlainObject(src.configWindow) ? src.configWindow : {};
  const nr = isPlainObject(src.nameReader) ? src.nameReader : {};
  const nrTypes = isPlainObject(nr.types) ? nr.types : {};
  const types = {};
  for (const typeId of TYPE_IDS) {
    types[typeId] = normalizeTypeConfig(nrTypes[typeId], typeId);
  }
  return {
    version: SCHEMA_VERSION,
    onTop: src.onTop === true || src.onTop === false ? src.onTop : DEFAULTS.onTop,
    configWindow: {
      x: clampFraction(cw.x, DEFAULTS.configWindow.x),
      y: clampFraction(cw.y, DEFAULTS.configWindow.y),
    },
    widgets: normalizeWidgets(src.widgets, DEFAULT_WIDGETS),
    nameReader: {
      enabled: normalizeEnabled(nr.enabled, DEFAULTS.nameReader.enabled),
      types,
    },
    communityReputation: normalizeCommunityReputation(src.communityReputation),
  };
}

/**
 * Deep-merge known keys of patch over current, then normalize. Unknown
 * top-level keys are dropped; a non-object patch is ignored. Nested
 * patches (nameReader.types.<type>.<leaf>) only touch the named leaf;
 * siblings are kept. The result is always a valid config (see normalize).
 */
function applyPatch(current, patch) {
  const base = normalize(current);
  if (!isPlainObject(patch)) return base;
  const merged = { ...base };
  if (Object.prototype.hasOwnProperty.call(patch, "onTop")) {
    merged.onTop = patch.onTop === true || patch.onTop === false ? patch.onTop : base.onTop;
  }
  if (isPlainObject(patch.configWindow)) {
    merged.configWindow = {
      x: patch.configWindow.x !== undefined ? patch.configWindow.x : base.configWindow.x,
      y: patch.configWindow.y !== undefined ? patch.configWindow.y : base.configWindow.y,
    };
  }
  if (Array.isArray(patch.widgets)) {
    merged.widgets = normalizeWidgets(patch.widgets, base.widgets);
  }
  if (isPlainObject(patch.nameReader)) {
    const pNr = patch.nameReader;
    const bNr = base.nameReader;
    const types = {};
    for (const typeId of TYPE_IDS) {
      const bType = bNr.types[typeId];
      const pType = isPlainObject(pNr.types) && isPlainObject(pNr.types[typeId])
        ? pNr.types[typeId]
        : {};
      types[typeId] = {
        enabled: pType.enabled !== undefined
          ? normalizeEnabled(pType.enabled, bType.enabled)
          : bType.enabled,
        fields: pType.fields !== undefined
          ? normalizeFields(pType.fields, bType.fields)
          : bType.fields.slice(),
        // Issue : the stance marker switch patches per type, off by
        // default; a missing patch value keeps the current setting.
        stanceMarker: pType.stanceMarker !== undefined
          ? normalizeEnabled(pType.stanceMarker, bType.stanceMarker)
          : bType.stanceMarker,
        anchor: pType.anchor !== undefined
          ? normalizeAnchor(pType.anchor, bType.anchor)
          : bType.anchor,
        layout: pType.layout !== undefined
          ? normalizeLayout(pType.layout, bType.layout)
          : bType.layout,
        gapPx: pType.gapPx !== undefined
          ? clampGapPx(pType.gapPx, bType.gapPx)
          : bType.gapPx,
      };
    }
    merged.nameReader = {
      enabled: pNr.enabled !== undefined
        ? normalizeEnabled(pNr.enabled, bNr.enabled)
        : bNr.enabled,
      types,
    };
  }
  if (isPlainObject(patch.communityReputation)) {
    const pRep = patch.communityReputation;
    const bRep = base.communityReputation;
    merged.communityReputation = {
      enabled: pRep.enabled !== undefined
        ? normalizeEnabled(pRep.enabled, bRep.enabled)
        : bRep.enabled,
      view: pRep.view !== undefined
        ? normalizeView(pRep.view, bRep.view)
        : bRep.view,
      showScore: pRep.showScore !== undefined
        ? normalizeEnabled(pRep.showScore, bRep.showScore)
        : bRep.showScore,
      showConfidence: pRep.showConfidence !== undefined
        ? normalizeEnabled(pRep.showConfidence, bRep.showConfidence)
        : bRep.showConfidence,
      showPlaystyleTags: pRep.showPlaystyleTags !== undefined
        ? normalizeEnabled(pRep.showPlaystyleTags, bRep.showPlaystyleTags)
        : bRep.showPlaystyleTags,
      showConductTags: pRep.showConductTags !== undefined
        ? normalizeEnabled(pRep.showConductTags, bRep.showConductTags)
        : bRep.showConductTags,
      maxTags: pRep.maxTags !== undefined
        ? clampMaxTags(pRep.maxTags, bRep.maxTags)
        : bRep.maxTags,
    };
  }
  return normalize(merged);
}

/**
 * Load path (OPT-138-07): a stored plain-object overlayConfig (schema 1 or
 * 2) is normalized directly. A missing or garbage overlayConfig triggers the
 * one-time migration from the old tag-slot keys; the legacy keys themselves
 * are never read-modified. `legacy` is the whole parsed settings object.
 */
function normalizeForLoad(rawOverlayConfig, legacy) {
  if (isPlainObject(rawOverlayConfig)) return normalize(rawOverlayConfig);
  return normalize({ nameReader: migrateFromLegacy(legacy) });
}

/**
 * The config object for one detection type. An unknown typeId gives a
 * disabled default type (enabled false, mainOrg only).
 */
function typeConfig(config, typeId) {
  const normalized = normalize(config);
  const types = normalized.nameReader.types;
  if (Object.prototype.hasOwnProperty.call(types, typeId)) return types[typeId];
  // Unknown type: a disabled default type (never undefined, never a
  // prototype key like "constructor").
  return { enabled: false, fields: ["mainOrg"], stanceMarker: false, anchor: "top", layout: "stacked", gapPx: 4 };
}

module.exports = {
  SCHEMA_VERSION,
  DEFAULTS,
  FRACTION_MIN,
  FRACTION_MAX,
  TYPE_IDS,
  FIELD_IDS,
  WIDGET_IDS,
  DEFAULT_WIDGETS,
  ALLOWED_ANCHORS,
  ALLOWED_LAYOUTS,
  GAP_PX_MIN,
  GAP_PX_MAX,
  REP_VIEWS,
  MAX_TAGS_MIN,
  MAX_TAGS_MAX,
  normalize,
  normalizeForLoad,
  normalizeWidgets,
  applyPatch,
  typeConfig,
  migrateFromLegacy,
  normalizeTypeConfig,
  normalizeCommunityReputation,
};
