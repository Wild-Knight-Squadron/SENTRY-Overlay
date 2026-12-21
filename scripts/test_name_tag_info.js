// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// OPT-138-09 (t1081): acceptance tests for src/renderer/name-tag-info.js.
// Fictional data only (SynthPilotA, SYNTH* orgs). No player data.
const assert = require("assert");
const path = require("path");
const NameTagInfo = require(path.join(__dirname, "..", "src", "renderer", "name-tag-info.js"));

const { buildInfo, requiredLookups } = NameTagInfo;

function membership(sid, extra) {
  return Object.assign({ organization_sid: sid }, extra || {});
}

function makeBrief(memberships) {
  return { memberships };
}

// --- helpers ---------------------------------------------------------------

function texts(lines) {
  return lines.map((l) => l.text);
}

function fields(lines) {
  return lines.map((l) => l.field);
}

// --- table tests: each field alone ------------------------------------------

// mainOrg
{
  const brief = makeBrief([membership("SYNTHAUX1"), membership("SYNTHORG", { is_main: true })]);
  const out = buildInfo({ brief, fields: ["mainOrg"] });
  assert.strictEqual(out.length, 1);
  assert.deepStrictEqual(out[0], { field: "mainOrg", kind: "mainOrg", text: "SYNTHORG", tone: "neutral" });
}

// mainOrg picks first visible is_main, else first visible (same rule as mainMembership)
{
  const brief = makeBrief([
    membership("SYNTHHIDE", { visibility: "hidden" }),
    membership("SYNTHORG", { is_main: true }),
  ]);
  const out = buildInfo({ brief, fields: ["mainOrg"] });
  assert.strictEqual(out[0].text, "SYNTHORG");
}

// auxOrgs: SIDs of all other visible memberships, de-duplicated, at most 3, then +N
{
  const brief = makeBrief([
    membership("SYNTHORG", { is_main: true }),
    membership("SYNTHAUX1"),
    membership("SYNTHAUX1"), // duplicate
    membership("SYNTHAUX2"),
    membership("SYNTHAUX3"),
    membership("SYNTHAUX4"),
  ]);
  const out = buildInfo({ brief, fields: ["auxOrgs"] });
  assert.deepStrictEqual(texts(out), ["SYNTHAUX1", "SYNTHAUX2", "SYNTHAUX3", "+1"]);
  assert.strictEqual(out[3].kind, "auxOrgMore");
}

// no is_main anywhere: mainMembership picks the first visible, the rest are aux
{
  const brief = makeBrief([membership("SYNTHAUX1"), membership("SYNTHAUX2")]);
  const out = buildInfo({ brief, fields: ["mainOrg", "auxOrgs"] });
  assert.deepStrictEqual(out[0].text, "SYNTHAUX1");
  assert.deepStrictEqual(texts(out.slice(1)), ["SYNTHAUX2"]);
}

// intelTags: up to 3 labels from combinedTagLabels(intel)
{
  const intel = {
    own: { tags: ["Griefer", "Verified"] },
    org: { tags: ["Known"] },
    incoming: { tags: [] },
  };
  const out = buildInfo({ intel, fields: ["intelTags"] });
  assert.deepStrictEqual(texts(out), ["Griefer", "Verified", "Known"]);
}

// intelTags falls back to N note(s) when there are no labels but note_count > 0
{
  const intel = { summary: { note_count: 4 } };
  const out = buildInfo({ intel, fields: ["intelTags"] });
  assert.deepStrictEqual(texts(out), ["4 notes"]);
}
{
  const intel = { summary: { note_count: 1 } };
  const out = buildInfo({ intel, fields: ["intelTags"] });
  assert.deepStrictEqual(texts(out), ["1 note"]);
}

// intelTags emits nothing when there are no labels and no notes
{
  const out = buildInfo({ intel: { summary: { note_count: 0 } }, fields: ["intelTags"] });
  assert.deepStrictEqual(out, []);
}

// reputation: text Rep 72, tones below 35 bad, above 65 good, else neutral
{
  const intel = { summary: { own_reputation: 72 } };
  const out = buildInfo({ intel, fields: ["reputation"] });
  assert.deepStrictEqual(out[0], { field: "reputation", kind: "reputation", text: "Rep 72", tone: "good" });
}

// reputation tone boundaries: 34, 35, 65, 66
{
  const cases = [
    [34, "bad"],
    [35, "neutral"],
    [65, "neutral"],
    [66, "good"],
  ];
  for (const [value, tone] of cases) {
    const out = buildInfo({ intel: { summary: { own_reputation: value } }, fields: ["reputation"] });
    assert.strictEqual(out.length, 1, `rep ${value} emitted`);
    assert.strictEqual(out[0].tone, tone, `tone for ${value}`);
  }
}

// reputation falls back to incoming_reputation, and skips when null
{
  const out = buildInfo({ intel: { summary: { own_reputation: null, incoming_reputation: 41 } }, fields: ["reputation"] });
  assert.deepStrictEqual(texts(out), ["Rep 41"]);
  const none = buildInfo({ intel: { summary: { own_reputation: null, incoming_reputation: null } }, fields: ["reputation"] });
  assert.deepStrictEqual(none, []);
}

// reputation rounds to an integer
{
  const out = buildInfo({ intel: { summary: { own_reputation: 71.6 } }, fields: ["reputation"] });
  assert.strictEqual(out[0].text, "Rep 72");
}

// orgActivities: combined from main and aux org records, de-duplicated,
// first-seen order, cap 4. Legal R3: each line names its org and is
// neutral (never the red "bad" tone).
{
  const orgRecords = {
    SYNTHORG: { activities: ["Piracy", "Medical"] },
    SYNTHAUX1: { activities: ["Piracy", "Smuggling"] },
    SYNTHAUX2: { activities: ["Trading"] },
    SYNTHAUX3: { activities: ["Exploration", "Security"] },
    SYNTHAUX4: { activities: ["Freelancing"] },
  };
  const out = buildInfo({ orgRecords, fields: ["orgActivities"] });
  assert.deepStrictEqual(out.map((l) => l.text),
    ["SYNTHORG: Piracy", "SYNTHORG: Medical", "SYNTHAUX1: Smuggling", "SYNTHAUX2: Trading"]);
  assert.deepStrictEqual(out.map((l) => l.tone), ["neutral", "neutral", "neutral", "neutral"]);
  assert.ok(out.every((l) => l.tone !== "bad"), "org activity lines never use the red bad tone");
}

// orgActivities without orgRecords: nothing
{
  const out = buildInfo({ fields: ["orgActivities"] });
  assert.deepStrictEqual(out, []);
}

// --- field order is respected ------------------------------------------------

{
  const brief = makeBrief([
    membership("SYNTHORG", { is_main: true }),
    membership("SYNTHAUX1"),
  ]);
  const intel = { own: { tags: ["Verified"] }, summary: { own_reputation: 80, note_count: 2 } };
  const orgRecords = { SYNTHORG: { activities: ["Security"] } };
  const out = buildInfo({ brief, intel, orgRecords, fields: ["reputation", "mainOrg", "auxOrgs", "intelTags", "orgActivities"] });
  assert.deepStrictEqual(fields(out), [
    "reputation", "mainOrg", "auxOrgs", "intelTags", "orgActivities",
  ]);
}

// fields without data are skipped
{
  const out = buildInfo({ brief: makeBrief([]), fields: ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"] });
  assert.deepStrictEqual(out, []);
}

// hidden and redacted memberships are skipped everywhere
{
  const brief = makeBrief([
    membership("[HIDDEN]"),
    membership("SYNTHAUX2", { visibility: "redacted" }),
    membership("SYNTHAUX3", { visibility: "hidden" }),
    membership("SYNTHORG", { is_main: true }),
    membership("SYNTHAUX1"),
  ]);
  const out = buildInfo({ brief, fields: ["mainOrg", "auxOrgs"] });
  assert.deepStrictEqual(out[0].text, "SYNTHORG");
  assert.deepStrictEqual(out.slice(1).map((l) => l.text), ["SYNTHAUX2", "SYNTHAUX3", "SYNTHAUX1"]);
}

// --- missing or odd input never throws ---------------------------------------

{
  assert.deepStrictEqual(buildInfo(), []);
  assert.deepStrictEqual(buildInfo(null), []);
  assert.deepStrictEqual(buildInfo({ brief: null, intel: null, orgRecords: null, fields: null }), []);
  assert.deepStrictEqual(buildInfo({ brief: 42, intel: "junk", orgRecords: [], fields: ["mainOrg", "reputation"] }), []);
  assert.deepStrictEqual(buildInfo({ brief: makeBrief("not an array"), fields: ["mainOrg"] }), []);
  assert.deepStrictEqual(buildInfo({ orgRecords: { A: 5, B: null } , fields: ["orgActivities"] }), []);
  assert.deepStrictEqual(buildInfo({ intel: { summary: 7 }, fields: ["intelTags", "reputation"] }), []);
}

// --- requiredLookups truth table ----------------------------------------------

{
  assert.deepStrictEqual(requiredLookups(["intelTags"]), { intel: true, orgRecords: false });
  assert.deepStrictEqual(requiredLookups(["reputation"]), { intel: true, orgRecords: false });
  assert.deepStrictEqual(requiredLookups(["orgActivities"]), { intel: false, orgRecords: true });
  assert.deepStrictEqual(requiredLookups(["mainOrg", "auxOrgs"]), { intel: false, orgRecords: false });
  assert.deepStrictEqual(requiredLookups(["intelTags", "reputation", "orgActivities"]), { intel: true, orgRecords: true });
  assert.deepStrictEqual(requiredLookups([]), { intel: false, orgRecords: false });
  assert.deepStrictEqual(requiredLookups(null), { intel: false, orgRecords: false });
  assert.deepStrictEqual(requiredLookups("junk"), { intel: false, orgRecords: false });
}

console.log("# done test_name_tag_info.js");
