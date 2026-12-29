// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// REP-139-34 (t1135): acceptance tests for the community reputation name-tag
// info fields - the pure builder fields (communityReputation, communityTags)
// and the info-field picker entries. Fictional data only (SynthPilotA/B,
// SYNTH* orgs, fictional tag labels). No player data, no network.

// Covered:
// - score: "Rep <n>" with the reputation tone bands; optional confidence
// word as its own line, suppressed by showConfidence false or "none";
// - below quorum: the fixed placeholder "Not enough ratings yet", never a
// number;
// - unavailable / missing / junk: nothing emitted, never throws;
// - tag ordering: Conduct first, then Playstyle; truncation at maxTags
// (clamped 1..10, default 3); playstyle neutral, conduct tone from
// polarity; labels come from the API response (tag.label), not hard-coded;
// - showScore/showConductTags/showPlaystyleTags gate their parts;
// - default-unchecked: the new fields are never in a type's default field
// list and the picker reports them unchecked for every type;
// - picker lists the new fields with labels and plain descriptions; the
// toggle patch matches the shared model's field rules.

const assert = require("assert");
const path = require("path");
const NameTagInfo = require(path.join(__dirname, "..", "src", "renderer", "name-tag-info.js"));
const RepFields = require(path.join(__dirname, "..", "src", "renderer", "name-tag-rep-fields.js"));
const OverlayConfig = require(path.join(__dirname, "..", "src", "main", "overlay-config.js"));

const { buildInfo, requiredLookups } = NameTagInfo;

// ─── fictional reputation fixtures ( client shape) ───

function tag(id, label, polarity, count) {
  return { tag_id: id, label, polarity: polarity || null, count: count || 1 };
}

function availableResult(reputation, tags) {
  return {
    status: "available",
    result: {
      schema: "sentry.reputation.public.v1",
      target: { type: "citizen", id: "synth-1" },
      reputation,
      tags: tags || { conduct: [], playstyle: [] },
    },
  };
}

function repEntry(score, confidence, conduct, playstyle) {
  return availableResult(
    { score, confidence: confidence || "none", quorum_met: score !== null, sample_size: score === null ? 2 : 30 },
    { conduct: conduct || [], playstyle: playstyle || [] },
  );
}

function texts(lines) {
  return lines.map((l) => l.text);
}

function fieldsOf(lines) {
  return lines.map((l) => l.field);
}

// ─── communityReputation: score ───

{
  const out = buildInfo({ reputation: repEntry(80, "high"), fields: ["communityReputation"] });
  assert.deepStrictEqual(out, [
    { field: "communityReputation", kind: "repScore", text: "Rep 80", tone: "good" },
    { field: "communityReputation", kind: "repConfidence", text: "High confidence", tone: "neutral" },
  ], "a score with a confidence word emits score + confidence");
}

{
  // Tone bands match the reputation field: <35 bad, >65 good, else neutral.
  assert.strictEqual(buildInfo({ reputation: repEntry(20), fields: ["communityReputation"] })[0].tone, "bad");
  assert.strictEqual(buildInfo({ reputation: repEntry(50), fields: ["communityReputation"] })[0].tone, "neutral");
  assert.strictEqual(buildInfo({ reputation: repEntry(90), fields: ["communityReputation"] })[0].tone, "good");
}

{
  // Confidence "none" carries no word; the score still shows.
  const out = buildInfo({ reputation: repEntry(60, "none"), fields: ["communityReputation"] });
  assert.deepStrictEqual(texts(out), ["Rep 60"], "confidence none emits no word");
}

{
  // showConfidence false suppresses the confidence word only.
  const out = buildInfo({
    reputation: repEntry(70, "medium"),
    reputationOptions: { showConfidence: false },
    fields: ["communityReputation"],
  });
  assert.deepStrictEqual(texts(out), ["Rep 70"], "showConfidence false hides the confidence word");
}

{
  // showScore false emits nothing for the field.
  const out = buildInfo({
    reputation: repEntry(70, "medium"),
    reputationOptions: { showScore: false },
    fields: ["communityReputation"],
  });
  assert.deepStrictEqual(out, [], "showScore false emits nothing");
}

{
  // A score is rounded like the reputation field.
  const out = buildInfo({ reputation: repEntry(66.4), fields: ["communityReputation"] });
  assert.strictEqual(out[0].text, "Rep 66");
}

// ─── communityReputation: below quorum ───

{
  const out = buildInfo({ reputation: repEntry(null), fields: ["communityReputation"] });
  assert.deepStrictEqual(out, [
    { field: "communityReputation", kind: "repQuorum", text: "Not enough ratings yet", tone: "neutral" },
  ], "below quorum shows the placeholder, never a number");
}

{
  // quorum_met false with a non-null score is still treated by the score
  // (the client normalizes below-quorum to null); a null score is the
  // placeholder regardless of confidence.
  const out = buildInfo({ reputation: repEntry(null, "high"), fields: ["communityReputation"] });
  assert.deepStrictEqual(texts(out), ["Not enough ratings yet"], "no confidence word below quorum");
}

// ─── communityReputation: unavailable / missing / junk ───

{
  assert.deepStrictEqual(buildInfo({ fields: ["communityReputation"] }), [],
    "no reputation entry emits nothing");
  assert.deepStrictEqual(
    buildInfo({ reputation: { status: "unavailable", reason: "not_found" }, fields: ["communityReputation"] }),
    [], "an unavailable entry emits nothing");
  assert.deepStrictEqual(
    buildInfo({ reputation: { status: "unavailable", reason: "disabled" }, fields: ["communityReputation"] }),
    [], "a disabled entry emits nothing");
  assert.deepStrictEqual(buildInfo({ reputation: null, fields: ["communityReputation"] }), []);
  assert.deepStrictEqual(buildInfo({ reputation: "junk", fields: ["communityReputation"] }), []);
  assert.deepStrictEqual(buildInfo({ reputation: 42, fields: ["communityReputation"] }), []);
  assert.deepStrictEqual(
    buildInfo({ reputation: { reputation: { score: "lots" } }, fields: ["communityReputation"] }),
    [], "a junk score emits nothing");
  assert.deepStrictEqual(
    buildInfo({ reputation: { reputation: null }, fields: ["communityReputation"] }),
    [], "a junk reputation block emits nothing");
}

{
  // The builder never throws on odd input (same contract as OPT-138-09).
  assert.deepStrictEqual(buildInfo({ reputation: repEntry(80), fields: ["communityReputation"], brief: 5 }),
    buildInfo({ reputation: repEntry(80), fields: ["communityReputation"] }));
}

{
  // A bare validated result (no client envelope) also works.
  const bare = {
    schema: "sentry.reputation.public.v1",
    reputation: { score: 42, confidence: "low" },
    tags: { conduct: [], playstyle: [] },
  };
  const out = buildInfo({ reputation: bare, fields: ["communityReputation"] });
  assert.deepStrictEqual(texts(out), ["Rep 42", "Low confidence"]);
}

// ─── communityTags: ordering, truncation, tones ───

{
  const conduct = [tag("honorable", "Honorable", "positive"), tag("toxic", "Toxic", "negative")];
  const playstyle = [tag("pvp", "PvP"), tag("trader", "Trader")];
  const out = buildInfo({ reputation: repEntry(70, "high", conduct, playstyle), fields: ["communityTags"] });
  // Conduct first, then playstyle; default cap 3.
  assert.deepStrictEqual(out, [
    { field: "communityTags", kind: "conductTag", text: "Honorable", tone: "good" },
    { field: "communityTags", kind: "conductTag", text: "Toxic", tone: "bad" },
    { field: "communityTags", kind: "playstyleTag", text: "PvP", tone: "neutral" },
  ], "conduct first, then playstyle, truncated at the default cap 3");
}

{
  // Truncation at an explicit maxTags.
  const conduct = [tag("a", "Alpha", "positive"), tag("b", "Bravo", "negative"), tag("c", "Charlie", "positive")];
  const playstyle = [tag("p", "PvP"), tag("q", "Quester")];
  const out = buildInfo({
    reputation: repEntry(70, "high", conduct, playstyle),
    reputationOptions: { maxTags: 2 },
    fields: ["communityTags"],
  });
  assert.deepStrictEqual(texts(out), ["Alpha", "Bravo"], "maxTags 2 truncates after two conduct tags");
}

{
  // maxTags clamps: 0 -> 1, 99 -> 10, junk -> 3.
  const many = [];
  for (let i = 0; i < 12; i += 1) many.push(tag(`t${i}`, `Tag${i}`, "positive"));
  assert.strictEqual(buildInfo({ reputation: repEntry(70, "high", many), reputationOptions: { maxTags: 0 }, fields: ["communityTags"] }).length, 1,
    "maxTags 0 clamps to 1");
  assert.strictEqual(buildInfo({ reputation: repEntry(70, "high", many), reputationOptions: { maxTags: 99 }, fields: ["communityTags"] }).length, 10,
    "maxTags 99 clamps to 10");
  assert.strictEqual(buildInfo({ reputation: repEntry(70, "high", many), reputationOptions: { maxTags: "lots" }, fields: ["communityTags"] }).length, 3,
    "a junk maxTags falls back to 3");
}

{
  // Conduct tags fill the cap first; playstyle only gets the remainder.
  const conduct = [tag("a", "Alpha", "positive"), tag("b", "Bravo", "negative")];
  const playstyle = [tag("p", "PvP"), tag("q", "Quester"), tag("r", "Racer")];
  const out = buildInfo({
    reputation: repEntry(70, "high", conduct, playstyle),
    reputationOptions: { maxTags: 4 },
    fields: ["communityTags"],
  });
  assert.deepStrictEqual(texts(out), ["Alpha", "Bravo", "PvP", "Quester"],
    "conduct first, playstyle fills the remainder");
}

{
  // Playstyle tags are neutral whatever their data says; a conduct tag
  // without polarity is neutral.
  const conduct = [tag("x", "Neutral conduct")]; // no polarity
  const playstyle = [tag("p", "PvP", "positive")]; // polarity ignored
  const out = buildInfo({ reputation: repEntry(70, "high", conduct, playstyle), fields: ["communityTags"] });
  assert.deepStrictEqual(out.map((l) => l.tone), ["neutral", "neutral"],
    "playstyle neutral; conduct without polarity neutral");
}

{
  // Labels come from the API response, not hard-coded: a server-changed
  // label flows through unchanged.
  const out = buildInfo({
    reputation: repEntry(70, "high", [tag("h", "Server Reworded")]),
    fields: ["communityTags"],
  });
  assert.strictEqual(out[0].text, "Server Reworded");
}

{
  // showConductTags / showPlaystyleTags gates.
  const conduct = [tag("a", "Alpha", "positive")];
  const playstyle = [tag("p", "PvP")];
  assert.deepStrictEqual(texts(buildInfo({ reputation: repEntry(70, "high", conduct, playstyle), reputationOptions: { showConductTags: false }, fields: ["communityTags"] })),
    ["PvP"], "showConductTags false drops the conduct tags");
  assert.deepStrictEqual(texts(buildInfo({ reputation: repEntry(70, "high", conduct, playstyle), reputationOptions: { showPlaystyleTags: false }, fields: ["communityTags"] })),
    ["Alpha"], "showPlaystyleTags false drops the playstyle tags");
  assert.deepStrictEqual(buildInfo({ reputation: repEntry(70, "high", conduct, playstyle), reputationOptions: { showConductTags: false, showPlaystyleTags: false }, fields: ["communityTags"] }),
    [], "both off emits nothing");
}

{
  // Empty tag lists emit nothing; junk entries are skipped.
  assert.deepStrictEqual(buildInfo({ reputation: repEntry(70, "high"), fields: ["communityTags"] }), [],
    "no tags emit nothing");
  assert.deepStrictEqual(texts(buildInfo({
    reputation: repEntry(70, "high", [null, { label: "" }, "junk", tag("a", "Alpha", "positive")]),
    fields: ["communityTags"],
  })), ["Alpha"], "junk tag entries are skipped");
}

{
  // An unavailable entry emits no tags either.
  assert.deepStrictEqual(
    buildInfo({ reputation: { status: "unavailable", reason: "rate_limited" }, fields: ["communityTags"] }),
    [], "an unavailable entry emits no tags");
}

// ─── both fields together, in field order ───

{
  const out = buildInfo({
    brief: { memberships: [{ organization_sid: "SYNTHORG", is_main: true }] },
    reputation: repEntry(80, "high", [tag("h", "Honorable", "positive")]),
    fields: ["mainOrg", "communityReputation", "communityTags"],
  });
  assert.deepStrictEqual(fieldsOf(out), ["mainOrg", "communityReputation", "communityReputation", "communityTags"],
    "entries come back in the order of fields (score + confidence for the rep field)");
}

{
  // The existing OPT-138-09 fields are untouched by the new ones.
  assert.deepStrictEqual(buildInfo({ reputation: repEntry(null), fields: ["reputation"] }), [],
    "the intel reputation field is unaffected (no intel data)");
  assert.deepStrictEqual(texts(buildInfo({
    intel: { summary: { own_reputation: 80 } },
    reputation: repEntry(null),
    fields: ["reputation", "communityReputation"],
  })), ["Rep 80", "Not enough ratings yet"],
    "both reputation fields coexist");
}

// ─── requiredLookups: the new fields add no lookup ───

{
  assert.deepStrictEqual(requiredLookups(["communityReputation"]), { intel: false, orgRecords: false },
    "communityReputation adds no intel or org-record lookup");
  assert.deepStrictEqual(requiredLookups(["communityTags"]), { intel: false, orgRecords: false },
    "communityTags adds no intel or org-record lookup");
  assert.deepStrictEqual(requiredLookups(["communityReputation", "communityTags", "orgActivities"]),
    { intel: false, orgRecords: true }, "orgActivities still drives org records");
}

// ─── default-unchecked ───

{
  // The shared model's per-type default field lists never contain the new
  // fields: they are unchecked by default for every type.
  const defaults = OverlayConfig.DEFAULTS.nameReader.types;
  for (const typeId of OverlayConfig.TYPE_IDS) {
    assert.strictEqual(defaults[typeId].fields.indexOf("communityReputation"), -1,
      `${typeId} defaults do not include communityReputation`);
    assert.strictEqual(defaults[typeId].fields.indexOf("communityTags"), -1,
      `${typeId} defaults do not include communityTags`);
  }
  assert.strictEqual(RepFields.DEFAULT_UNCHECKED, true);
  for (const typeId of RepFields.TYPE_IDS) {
    assert.strictEqual(RepFields.isDefaultChecked(typeId, defaults[typeId].fields), false,
      `${typeId} is unchecked by default`);
    assert.strictEqual(RepFields.isDefaultChecked(typeId, []), false,
      `${typeId} is unchecked with an empty field list`);
  }
}

{
  // A normalized model keeps the fields unchecked unless explicitly added.
  const normalized = OverlayConfig.normalize();
  for (const typeId of OverlayConfig.TYPE_IDS) {
    assert.strictEqual(normalized.nameReader.types[typeId].fields.indexOf("communityReputation"), -1);
    assert.strictEqual(normalized.nameReader.types[typeId].fields.indexOf("communityTags"), -1);
  }
}

{
  // The model accepts the new fields when explicitly added (they survive
  // normalize in draw order, duplicates dropped).
  const added = OverlayConfig.normalize({
    nameReader: { types: { party: { fields: ["mainOrg", "communityTags", "communityReputation", "communityTags"] } } },
  });
  assert.deepStrictEqual(added.nameReader.types.party.fields,
    ["mainOrg", "communityTags", "communityReputation"],
    "the new fields are accepted, order kept, duplicates dropped");
}

// ─── picker lists the new fields ───

{
  assert.deepStrictEqual(RepFields.FIELD_IDS, ["communityReputation", "communityTags"],
    "the picker lists both new fields");
  for (const field of RepFields.FIELD_IDS) {
    assert.ok(RepFields.FIELD_LABELS[field], `label present for ${field}`);
    assert.ok(RepFields.FIELD_DESCRIPTIONS[field].length > 0,
      `plain description present for ${field}`);
    // The labels/descriptions are plain text: no URLs, hosts or handles.
    assert.ok(!/https?:\/\//.test(RepFields.FIELD_DESCRIPTIONS[field]));
    assert.ok(!/@/.test(RepFields.FIELD_DESCRIPTIONS[field]));
  }
  // The picker field ids match the shared model FIELD_IDS suffix.
  const modelFields = OverlayConfig.FIELD_IDS;
  for (const field of RepFields.FIELD_IDS) {
    assert.ok(modelFields.indexOf(field) !== -1, `${field} is a model field id`);
    assert.ok(modelFields.indexOf(field) > modelFields.indexOf("orgActivities"),
      `${field} comes after the OPT-138-09 fields in draw order`);
  }
}

{
  // checklist: unchecked by default; checked fields first in draw order.
  const empty = RepFields.checklist([]);
  assert.deepStrictEqual(empty, [
    { field: "communityReputation", checked: false },
    { field: "communityTags", checked: false },
  ], "an empty field list leaves both unchecked");
  const on = RepFields.checklist(["communityTags"]);
  assert.deepStrictEqual(on, [
    { field: "communityTags", checked: true },
    { field: "communityReputation", checked: false },
  ], "checked first in draw order, unchecked after");
  // Fields outside the picker are ignored by the checklist.
  assert.deepStrictEqual(RepFields.checklist(["mainOrg", "communityReputation"]), [
    { field: "communityReputation", checked: true },
    { field: "communityTags", checked: false },
  ]);
}

{
  // togglePatch: checking appends, unchecking removes, the model accepts
  // the result.
  const view = OverlayConfig.normalize({
    nameReader: { types: { party: { fields: ["mainOrg", "intelTags"] } } },
  });
  const checkPatch = RepFields.togglePatch("party", view.nameReader.types.party.fields, "communityTags", true);
  assert.deepStrictEqual(checkPatch, {
    overlayConfig: { nameReader: { types: { party: { fields: ["mainOrg", "intelTags", "communityTags"] } } } },
  });
  const applied = OverlayConfig.applyPatch(view, checkPatch.overlayConfig);
  assert.deepStrictEqual(applied.nameReader.types.party.fields,
    ["mainOrg", "intelTags", "communityTags"], "the toggle patch survives the model");
  const uncheckPatch = RepFields.togglePatch("party", applied.nameReader.types.party.fields, "communityTags", false);
  assert.deepStrictEqual(uncheckPatch, {
    overlayConfig: { nameReader: { types: { party: { fields: ["mainOrg", "intelTags"] } } } },
  });
}

{
  // togglePatch refusals: unknown type/field, non-boolean, no-op toggles,
  // and the last-field removal (the OPT-138-11 remember path owns it).
  assert.strictEqual(RepFields.togglePatch("bogus", [], "communityTags", true), null);
  assert.strictEqual(RepFields.togglePatch("party", [], "mainOrg", true), null,
    "an OPT-138-09 field is not a picker field");
  assert.strictEqual(RepFields.togglePatch("party", [], "communityTags", "yes"), null);
  assert.strictEqual(RepFields.togglePatch("party", ["communityTags"], "communityTags", true), null,
    "checking an already-checked field is a no-op");
  assert.strictEqual(RepFields.togglePatch("party", [], "communityReputation", false), null,
    "unchecking an unchecked field is a no-op");
  assert.strictEqual(RepFields.togglePatch("party", ["communityTags"], "communityTags", false), null,
    "removing the last field is the remember path, not a patch");
  // Junk field lists never throw.
  assert.deepStrictEqual(RepFields.togglePatch("party", "junk", "communityTags", true), {
    overlayConfig: { nameReader: { types: { party: { fields: ["communityTags"] } } } },
  });
}

// ─── module shape ───

{
  const fs = require("fs");
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "name-tag-rep-fields.js"), "utf8");
  assert.ok(src.includes("module.exports = factory()"), "UMD node export path");
  assert.ok(src.includes("root.NameTagRepFields = factory()"), "UMD browser global");
  // The builder lists the fields the pure builder can serve. The combined
  // draft's model also carries the roster-derived fields (rank, party, ship,
  // mapped, nLinks, time, location), which app.js feeds from other lookups,
  // not this builder, plus the REP-139-34 fields appended after them: the
  // builder's list must stay an order-preserving subset of the model.
  let lastModelIdx = -1;
  for (const field of NameTagInfo.FIELD_IDS) {
    const idx = OverlayConfig.FIELD_IDS.indexOf(field);
    assert.ok(idx !== -1, `${field} is a model field id`);
    assert.ok(idx > lastModelIdx, `${field} keeps the builder draw order inside the model`);
    lastModelIdx = idx;
  }
  // The REP-139-34 fields are in both lists, after the OPT-138-09 fields.
  for (const field of ["communityReputation", "communityTags"]) {
    assert.ok(NameTagInfo.FIELD_IDS.includes(field), `${field} is a builder field`);
    assert.ok(NameTagInfo.FIELD_IDS.indexOf(field) > NameTagInfo.FIELD_IDS.indexOf("orgActivities"),
      `${field} comes after the OPT-138-09 fields in the builder`);
  }
}

console.log("# done test_name_tag_rep_fields.js");