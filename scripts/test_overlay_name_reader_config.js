// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 (OPT-138-07): the name-reader branch in the shared overlay
// settings model (src/main/overlay-config.js).
// - Schema version 4: nameReader { enabled, types } with per-type
// { enabled, fields, anchor, layout, gapPx }; defaults match the ticket
// schema; invalid fields/anchors/layouts/gapPx are corrected; duplicate
// and unknown fields are dropped; fields keep their draw order.
// - typeConfig returns the type object; an unknown type id gives a disabled
// default type.
// - One-time migration from the old tag slots: includeGlobalChatTags
// drives types.globalChat.enabled; readerSlots (top,right,bottom,left)
// become the party/target fields arrays (org->mainOrg, tags->intelTags,
// reputation->reputation, empty skipped) and the anchor is the side of
// the first non-empty slot. The old keys are never changed.
// - Version-1 stored configs upgrade to version 4 with defaults.
// - Nested patches change only the named leaf.
// - main.js load path uses normalizeForLoad; the patch handler accepts
// nested nameReader patches without wiping siblings.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const OverlayConfig = require("../src/main/overlay-config");

// ─── 1. defaults match the ticket schema ───

assert.strictEqual(OverlayConfig.SCHEMA_VERSION, 4);
{
  const defaults = OverlayConfig.DEFAULTS;
  assert.strictEqual(defaults.version, 4);
  assert.strictEqual(defaults.onTop, true);
  assert.deepStrictEqual(defaults.configWindow, { x: 0.7, y: 0.1 });
  assert.deepStrictEqual(defaults.widgets, ["contacts", "feed"]);
  assert.strictEqual(defaults.nameReader.enabled, true);
  const types = defaults.nameReader.types;
  assert.deepStrictEqual(Object.keys(types), ["globalChat", "party", "target", "nearby"]);
  assert.deepStrictEqual(types.globalChat,
    { enabled: true, fields: ["mainOrg"], stanceMarker: false, anchor: "top", layout: "stacked", gapPx: 4 });
  assert.deepStrictEqual(types.party,
    { enabled: true, fields: ["mainOrg", "intelTags"], stanceMarker: false, anchor: "top", layout: "stacked", gapPx: 4 });
  assert.deepStrictEqual(types.target,
    { enabled: true, fields: ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"], stanceMarker: false, anchor: "right", layout: "stacked", gapPx: 4 });
  assert.deepStrictEqual(types.nearby,
    { enabled: false, fields: ["mainOrg"], stanceMarker: false, anchor: "top", layout: "stacked", gapPx: 4 });
}

// ─── 2. invalid values are corrected ───

{
  const n = OverlayConfig.normalize({
    nameReader: {
      enabled: "yes", // not boolean -> default true
      types: {
        globalChat: {
          enabled: 0, // not boolean -> default true
          fields: ["bogusField"], // unknown -> default ["mainOrg"]
          anchor: "middle", // unknown -> default "top"
          layout: "column", // unknown -> "stacked"
          gapPx: 99, // above 24 -> clamped
        },
        party: {
          fields: ["mainOrg", "mainOrg", "intelTags", "mainOrg"], // duplicates dropped, order kept
          anchor: "bottomRight", // valid
          layout: "inline", // valid
          gapPx: -5, // below 0 -> clamped
        },
        target: {
          fields: "not an array", // -> default fields
          gapPx: 3.7, // truncated to 3
        },
        nearby: {
          gapPx: "wide", // non-number -> default 4
        },
        bogusType: { enabled: true }, // unknown type -> dropped entirely
      },
    },
  });
  assert.strictEqual(n.nameReader.enabled, true);
  assert.strictEqual(n.nameReader.types.globalChat.enabled, true);
  assert.deepStrictEqual(n.nameReader.types.globalChat.fields, ["mainOrg"]);
  assert.strictEqual(n.nameReader.types.globalChat.anchor, "top");
  assert.strictEqual(n.nameReader.types.globalChat.layout, "stacked");
  assert.strictEqual(n.nameReader.types.globalChat.gapPx, OverlayConfig.GAP_PX_MAX,
    "gapPx 99 clamps to 24");
  assert.deepStrictEqual(n.nameReader.types.party.fields, ["mainOrg", "intelTags"]);
  assert.strictEqual(n.nameReader.types.party.anchor, "bottomRight");
  assert.strictEqual(n.nameReader.types.party.layout, "inline");
  assert.strictEqual(n.nameReader.types.party.gapPx, OverlayConfig.GAP_PX_MIN,
    "gapPx -5 clamps to 0");
  assert.deepStrictEqual(n.nameReader.types.target.fields,
    OverlayConfig.DEFAULTS.nameReader.types.target.fields);
  assert.strictEqual(n.nameReader.types.target.gapPx, 3);
  assert.strictEqual(n.nameReader.types.nearby.gapPx, 4);
  assert.strictEqual(n.nameReader.types.bogusType, undefined,
    "an unknown type key never survives normalize");
}
{
  // Every allowed anchor survives.
  for (const anchor of OverlayConfig.ALLOWED_ANCHORS) {
    const n = OverlayConfig.normalize({ nameReader: { types: { party: { anchor } } } });
    assert.strictEqual(n.nameReader.types.party.anchor, anchor);
  }
  // gapPx 0 and 24 are valid endpoints.
  assert.strictEqual(
    OverlayConfig.normalize({ nameReader: { types: { party: { gapPx: 0 } } } }).nameReader.types.party.gapPx, 0);
  assert.strictEqual(
    OverlayConfig.normalize({ nameReader: { types: { party: { gapPx: 24 } } } }).nameReader.types.party.gapPx, 24);
  // Non-array fields on an unknown type still normalize cleanly.
  const junk = OverlayConfig.normalize({ nameReader: "junk" });
  assert.deepStrictEqual(junk.nameReader, OverlayConfig.DEFAULTS.nameReader);
}

// ─── 3. typeConfig ───

{
  const config = OverlayConfig.normalize({
    nameReader: { types: { party: { enabled: false, fields: ["intelTags"] } } },
  });
  assert.deepStrictEqual(OverlayConfig.typeConfig(config, "party"), {
    enabled: false, fields: ["intelTags"], stanceMarker: false, anchor: "top", layout: "stacked", gapPx: 4,
  });
  assert.deepStrictEqual(OverlayConfig.typeConfig(config, "globalChat"),
    OverlayConfig.DEFAULTS.nameReader.types.globalChat,
    "an untouched type still returns its default");
  const unknown = OverlayConfig.typeConfig(config, "noSuchType");
  assert.strictEqual(unknown.enabled, false, "an unknown type is disabled");
  assert.deepStrictEqual(unknown.fields, ["mainOrg"]);
  // Garbage config input still answers.
  assert.deepStrictEqual(OverlayConfig.typeConfig(null, "target"),
    OverlayConfig.DEFAULTS.nameReader.types.target);
}

// ─── 4. migration from the old tag slots ───

{
  const legacy = {
    readerSlots: { top: "org", right: "tags", bottom: "reputation", left: "" },
    includeGlobalChatTags: false,
  };
  const before = JSON.stringify(legacy);
  const migrated = OverlayConfig.migrateFromLegacy(legacy);
  assert.strictEqual(JSON.stringify(legacy), before,
    "migration never mutates the legacy keys");
  assert.strictEqual(migrated.enabled, true);
  assert.strictEqual(migrated.types.globalChat.enabled, false,
    "includeGlobalChatTags false -> globalChat type disabled");
  assert.deepStrictEqual(migrated.types.party.fields, ["mainOrg", "intelTags", "reputation"],
    "old slots top,right,bottom map to fields in order (org->mainOrg, tags->intelTags, reputation->reputation)");
  assert.strictEqual(migrated.types.party.anchor, "top",
    "the anchor is the side of the first non-empty slot");
  assert.deepStrictEqual(migrated.types.target.fields, ["mainOrg", "intelTags", "reputation"]);
  assert.strictEqual(migrated.types.target.anchor, "top");
  assert.deepStrictEqual(migrated.types.nearby, OverlayConfig.DEFAULTS.nameReader.types.nearby,
    "nearby keeps its default");
  // The migrated object is a valid config body.
  const n = OverlayConfig.normalize({ nameReader: migrated });
  assert.deepStrictEqual(n.nameReader.types.party.fields, ["mainOrg", "intelTags", "reputation"]);
}
{
  // Default old slots give the default-ish migration: top=org, right=tags,
  // bottom=reputation, left empty -> same as the default slots case.
  const migrated = OverlayConfig.migrateFromLegacy({});
  assert.strictEqual(migrated.types.globalChat.enabled, true,
    "a missing includeGlobalChatTags key reads as the default true");
  assert.deepStrictEqual(migrated.types.party.fields, ["mainOrg", "intelTags", "reputation"],
    "missing readerSlots use the old default slots");
  assert.strictEqual(migrated.types.party.anchor, "top");
}
{
  // An explicitly stored all-empty book migrates as-is: the user cleared
  // every slot, so the migrated fields are empty (normalize keeps them).
  const migrated = OverlayConfig.migrateFromLegacy({
    readerSlots: { top: "", right: "", bottom: "", left: "" },
  });
  assert.deepStrictEqual(migrated.types.party.fields, [],
    "an all-empty slot book migrates to empty fields");
  assert.strictEqual(migrated.types.party.anchor, "top");
  const normalized = OverlayConfig.normalize({ nameReader: migrated });
  assert.deepStrictEqual(normalized.nameReader.types.party.fields, [],
    "the empty book survives normalize (explicit empty is valid)");
}
{
  // Garbage legacy input never throws: it behaves like the old defaults
  // (normalizeSlots gave the same fallback on garbage).
  const migrated = OverlayConfig.migrateFromLegacy("no");
  assert.strictEqual(migrated.types.globalChat.enabled, true);
  assert.deepStrictEqual(migrated.types.party.fields, ["mainOrg", "intelTags", "reputation"]);
  assert.strictEqual(migrated.types.party.anchor, "top");
}
{
  // An org-only book anchors to the side of the first non-empty slot:
  // top empty, right "org" -> anchor "right".
  const migrated = OverlayConfig.migrateFromLegacy({
    readerSlots: { top: "", right: "org", bottom: "", left: "" },
  });
  assert.deepStrictEqual(migrated.types.party.fields, ["mainOrg"]);
  assert.strictEqual(migrated.types.party.anchor, "right");
}

// ─── 5. normalizeForLoad: version 1 upgrade, garbage, v4 round-trip ───

{
  // A stored schema-1 config upgrades to the current schema with defaults
  // for the newer branches, keeping its own stored values.
  const v1 = { version: 1, onTop: false, configWindow: { x: 0.3, y: 0.2 } };
  const upgraded = OverlayConfig.normalizeForLoad(v1, {});
  assert.strictEqual(upgraded.version, 4);
  assert.strictEqual(upgraded.onTop, false);
  assert.deepStrictEqual(upgraded.configWindow, { x: 0.3, y: 0.2 });
  assert.deepStrictEqual(upgraded.nameReader, OverlayConfig.DEFAULTS.nameReader,
    "the v1 file had no nameReader: defaults, not the legacy migration");
}
{
  // A missing overlayConfig migrates from the legacy keys once.
  const loaded = OverlayConfig.normalizeForLoad(undefined, {
    readerSlots: { top: "org", right: "tags", bottom: "reputation", left: "" },
    includeGlobalChatTags: false,
  });
  assert.strictEqual(loaded.version, 4);
  assert.strictEqual(loaded.nameReader.types.globalChat.enabled, false);
  assert.deepStrictEqual(loaded.nameReader.types.party.fields, ["mainOrg", "intelTags", "reputation"]);
}
{
  // Garbage overlayConfig (a string, an array, null) migrates from legacy.
  for (const junk of ["no", [], null]) {
    const loaded = OverlayConfig.normalizeForLoad(junk, { includeGlobalChatTags: false });
    assert.strictEqual(loaded.nameReader.types.globalChat.enabled, false,
      "garbage overlayConfig triggers the one-time legacy migration");
  }
}
{
  // A v2 config round-trips unchanged (the migration does not re-run).
  const v2 = OverlayConfig.normalize({ nameReader: { types: { party: { enabled: false } } } });
  const again = OverlayConfig.normalizeForLoad(JSON.parse(JSON.stringify(v2)), {
    includeGlobalChatTags: false, // ignored: v2 has no missing branch
  });
  assert.strictEqual(again.nameReader.types.party.enabled, false);
  assert.strictEqual(again.nameReader.types.globalChat.enabled, true,
    "a stored v2 config is not re-migrated from legacy keys");
}

// ─── 6. nested patches change only the named leaf ───

{
  const current = OverlayConfig.normalize({});
  const patched = OverlayConfig.applyPatch(current, {
    nameReader: { types: { party: { enabled: false } } },
  });
  assert.strictEqual(patched.nameReader.types.party.enabled, false);
  assert.deepStrictEqual(patched.nameReader.types.party.fields,
    OverlayConfig.DEFAULTS.nameReader.types.party.fields,
    "a leaf patch keeps the sibling leaves");
  assert.strictEqual(patched.nameReader.types.party.anchor, "top");
  assert.strictEqual(patched.nameReader.types.party.gapPx, 4);
  assert.strictEqual(patched.nameReader.types.target.enabled, true,
    "other types are untouched");
  assert.strictEqual(patched.nameReader.enabled, true);
  assert.strictEqual(patched.onTop, true, "top-level keys are untouched");
}
{
  // Field reorder/replace through a patch; invalid entries corrected.
  const patched = OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, {
    nameReader: { types: { target: { fields: ["reputation", "reputation", "bogus", "mainOrg"] } } },
  });
  assert.deepStrictEqual(patched.nameReader.types.target.fields, ["reputation", "mainOrg"]);
}
{
  // Master switch and gapPx/anchor/layout through patches.
  const patched = OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, {
    nameReader: {
      enabled: false,
      types: { nearby: { enabled: true, anchor: "bottomLeft", layout: "inline", gapPx: 30 } },
    },
  });
  assert.strictEqual(patched.nameReader.enabled, false);
  assert.strictEqual(patched.nameReader.types.nearby.enabled, true);
  assert.strictEqual(patched.nameReader.types.nearby.anchor, "bottomLeft");
  assert.strictEqual(patched.nameReader.types.nearby.layout, "inline");
  assert.strictEqual(patched.nameReader.types.nearby.gapPx, OverlayConfig.GAP_PX_MAX,
    "gapPx clamps through patches too");
}
{
  // Junk inside a nested patch does not corrupt the model.
  const patched = OverlayConfig.applyPatch(OverlayConfig.DEFAULTS, {
    nameReader: { enabled: "yes", types: { party: "no", globalChat: { gapPx: "x" } } },
  });
  assert.strictEqual(patched.nameReader.enabled, true);
  assert.strictEqual(patched.nameReader.types.party.enabled, true);
  assert.strictEqual(patched.nameReader.types.globalChat.gapPx, 4);
}
{
  // Patches never mutate the input.
  const current = OverlayConfig.normalize({});
  const snapshot = JSON.stringify(current);
  OverlayConfig.applyPatch(current, { nameReader: { types: { party: { enabled: false } } } });
  assert.strictEqual(JSON.stringify(current), snapshot, "applyPatch does not mutate current");
}

// ─── 7. main.js wiring: load path and the patch handler ───

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");

assert.ok(mainJs.includes("OverlayConfig.normalizeForLoad(parsed.overlayConfig, parsed)"),
  "main's load path runs the one-time legacy migration");
assert.ok(mainJs.includes("OverlayConfig.applyPatch(settings.overlayConfig, incoming)"),
  "the patch handler applies the model patch (nested patches included)");
// The generic settings patch route still refuses a raw overlayConfig key;
// nested nameReader changes go only through overlayConfig:patch.
assert.ok(mainJs.includes("patchAllowsOverlayConfig"),
  "settings-security still guards the generic settings route");

console.log("# done test_overlay_name_reader_config.js");
