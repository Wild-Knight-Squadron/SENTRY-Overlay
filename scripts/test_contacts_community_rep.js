// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// REP-139-37 (t1138, ): acceptance tests for community reputation on the
// Contacts tiles and the player detail (citizen brief / dossier) view.
// Fictional data only (SynthPilotA/B, SYNTH* orgs, fictional tag labels).
// No player data, no network, no DOM.

// Covered (the ticket's acceptance list):
// - enabled shows the community value beside the existing private one;
// - disabled changes nothing (no markup, no lookup targets);
// - one batch request for a 30-tile page (batchTargetsFor caps at 50 and
// de-duplicates; the reputation client batches at most 50 per POST);
// - the shared info builder drives the lines (score, confidence, tags,
// below-quorum placeholder), so tiles and the brief draw the same thing;
// - the private-intel reputation and its coloring stay separate;
// - graceful fallback: unavailable / missing / junk show nothing, never
// throw; wording (labels, placeholder) comes from the builder / response.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const CommunityRep = require(path.join(__dirname, "..", "src", "renderer", "contacts-community-rep.js"));
const NameTagInfo = require(path.join(__dirname, "..", "src", "renderer", "name-tag-info.js"));

// ─── fictional reputation fixtures ( client shape) ───

function tag(id, label, polarity) {
  return { tag_id: id, label, polarity: polarity || null, count: 1 };
}

function availableEntry(id, score, confidence, tags) {
  return {
    target: { type: "citizen", id },
    status: "available",
    result: {
      target: { type: "citizen", id },
      reputation: {
        score,
        confidence: confidence || "medium",
        quorumMet: score !== null,
        sampleSize: 12,
        attributedCount: 9,
        anonymousCount: 3,
        orgDiversity: 6,
        calculatedAt: "2026-12-20T10:00:00Z",
      },
      tags: tags || {
        playstyle: [tag("pvp", "PvP")],
        conduct: [tag("honorable", "Honorable", "positive")],
      },
      summary: "fictional summary",
      notice: "fictional community disclaimer",
    },
  };
}

function belowQuorumEntry(id) {
  return availableEntry(id, null, "none", { playstyle: [], conduct: [] });
}

function unavailableEntry(id) {
  return { target: { type: "citizen", id }, status: "unavailable", reason: "unavailable" };
}

const CFG_ON = {
  communityReputation: {
    enabled: true,
    view: "public",
    showScore: true,
    showConfidence: true,
    showPlaystyleTags: true,
    showConductTags: true,
    maxTags: 3,
  },
};

const CFG_OFF = { communityReputation: { enabled: false } };

// ─── gating: off by default, garbage never enables ───

{
  assert.strictEqual(CommunityRep.communityRepConfig(null), null, "null config is off");
  assert.strictEqual(CommunityRep.communityRepConfig({}), null, "missing block is off");
  assert.strictEqual(CommunityRep.communityRepConfig({ communityReputation: null }), null, "garbage block is off");
  assert.strictEqual(CommunityRep.communityRepConfig(CFG_OFF), null, "enabled false is off");
  assert.strictEqual(CommunityRep.communityRepConfig({ communityReputation: { enabled: "yes" } }), null,
    "non-boolean enabled is off");
  const on = CommunityRep.communityRepConfig(CFG_ON);
  assert.ok(on && on.enabled === true, "enabled true is on");
  assert.strictEqual(on.maxTags, 3, "maxTags default 3");
}

// ─── one batch per visible page: 30-tile page -> one batch of <= 50 ───

{
  const rows = [];
  for (let i = 0; i < 30; i += 1) rows.push({ kind: "player", handle: `SynthPilot${String(i).padStart(3, "0")}` });
  const targets = CommunityRep.batchTargetsFor(rows);
  assert.strictEqual(targets.length, 30, "30 player rows -> 30 targets");
  assert.ok(targets.every((t) => t.type === "citizen"), "every target is a citizen");
  assert.ok(targets.length <= CommunityRep.REPUTION_BATCH_MAX, "one page stays within one batch");
  assert.strictEqual(CommunityRep.REPUTION_BATCH_MAX, 50, "batch maximum is 50");
}

{
  // de-duplicated, case-insensitive
  const rows = [
    { kind: "player", handle: "SynthPilotA" },
    { kind: "player", handle: "synthpilota" },
    { kind: "player", handle: " SynthPilotB " },
  ];
  const targets = CommunityRep.batchTargetsFor(rows);
  assert.strictEqual(targets.length, 2, "duplicate handles collapse");
  assert.deepStrictEqual(targets.map((t) => t.id), ["SynthPilotA", "SynthPilotB"], "first-seen order kept");
}

{
  // ships and handle-less rows are never looked up
  const rows = [
    { kind: "ship", handle: "", entityId: "900000000204" },
    { kind: "player", handle: "" },
    { kind: "player", handle: "SynthPilotC" },
  ];
  const targets = CommunityRep.batchTargetsFor(rows);
  assert.strictEqual(targets.length, 1, "only the named player is a target");
  assert.deepStrictEqual(targets[0], { type: "citizen", id: "SynthPilotC" });
}

{
  // a page larger than the batch maximum is capped (never one request per tile)
  const rows = [];
  for (let i = 0; i < 120; i += 1) rows.push({ kind: "player", handle: `Synth001${i}` });
  const targets = CommunityRep.batchTargetsFor(rows);
  assert.strictEqual(targets.length, CommunityRep.REPUTION_BATCH_MAX, "capped at the batch maximum");
}

// ─── entryFor: missing / junk resolves to null, never throws ───

{
  const entries = { synthpilota: availableEntry("SynthPilotA", 72, "medium") };
  assert.ok(CommunityRep.entryFor(entries, "SynthPilotA"), "case-insensitive hit");
  assert.strictEqual(CommunityRep.entryFor(entries, "SynthPilotB"), null, "miss is null");
  assert.strictEqual(CommunityRep.entryFor(null, "SynthPilotA"), null, "null entries is null");
  assert.strictEqual(CommunityRep.entryFor(entries, ""), null, "empty handle is null");
  assert.strictEqual(CommunityRep.entryFor(entries, "   "), null, "blank handle is null");
}

// ─── enabled shows the community value; disabled changes nothing ───

{
  const entry = availableEntry("SynthPilotA", 72, "medium");
  const html = CommunityRep.communityTileHtml(entry, CFG_ON);
  assert.ok(html.includes("data-comm-rep"), "enabled draws the score line");
  assert.ok(html.includes("Rep 72"), "score text comes from the builder");
  assert.ok(html.includes("PvP") && html.includes("Honorable"), "tags come from the response labels");
  assert.ok(html.includes("chip-neutral"), "playstyle tag is neutral");
  assert.ok(html.includes("chip-good"), "positive conduct tag carries a good tone");

  // disabled: nothing at all
  assert.strictEqual(CommunityRep.communityTileHtml(entry, CFG_OFF), "", "disabled draws nothing");
  assert.strictEqual(CommunityRep.communityTileHtml(entry, null), "", "missing config draws nothing");
  assert.deepStrictEqual(CommunityRep.communityLinesFor(entry, CFG_OFF), [], "disabled produces no lines");
}

// ─── the community value is drawn beside the private one, separately ───

{
  // The tile markup for the community value never carries the private-intel
  // reputation: the two are separate. The private value (row.reputation and
  // its coloring) is produced by contacts.js rowClassAndColor /
  // reputationLookup, which this module does not touch.
  const entry = availableEntry("SynthPilotA", 72, "medium");
  const html = CommunityRep.communityTileHtml(entry, CFG_ON);
  assert.ok(!html.includes("data-rep"), "community markup carries no private-intel coloring marker");
  assert.ok(html.includes("data-comm-rep"), "community markup is its own marker");
  // The shared builder only emits the community fields here.
  const lines = CommunityRep.communityLinesFor(entry, CFG_ON);
  assert.ok(lines.every((l) => l.field === "communityReputation" || l.field === "communityTags"),
    "only community fields are emitted");
}

// ─── below quorum: placeholder, never a number ───

{
  const entry = belowQuorumEntry("SynthPilotB");
  const html = CommunityRep.communityTileHtml(entry, CFG_ON);
  assert.ok(html.includes("Not enough ratings yet"), "below quorum shows the fixed placeholder");
  assert.ok(!/Rep \d/.test(html), "below quorum never shows a number");
}

// ─── graceful fallback: unavailable / missing / junk show nothing ───

{
  assert.strictEqual(CommunityRep.communityTileHtml(unavailableEntry("SynthPilotA"), CFG_ON), "",
    "unavailable shows nothing");
  assert.strictEqual(CommunityRep.communityTileHtml(null, CFG_ON), "", "missing entry shows nothing");
  assert.strictEqual(CommunityRep.communityTileHtml({ status: "available" }, CFG_ON), "",
    "junk entry shows nothing");
  assert.deepStrictEqual(CommunityRep.communityLinesFor(unavailableEntry("x"), CFG_ON), [],
    "unavailable produces no lines");
}

// ─── showScore / showConfidence / tag gates ───

{
  const entry = availableEntry("SynthPilotA", 72, "low");
  const noScore = CommunityRep.communityTileHtml(entry, {
    communityReputation: { enabled: true, showScore: false, showConductTags: true, showPlaystyleTags: true },
  });
  assert.ok(!noScore.includes("Rep 72"), "showScore false hides the score");
  assert.ok(noScore.includes("PvP"), "tags still show with showScore false");

  const noConfidence = CommunityRep.communityTileHtml(entry, {
    communityReputation: { enabled: true, showConfidence: false },
  });
  assert.ok(!noConfidence.includes("Low confidence"), "showConfidence false hides the confidence word");

  const noTags = CommunityRep.communityTileHtml(entry, {
    communityReputation: { enabled: true, showConductTags: false, showPlaystyleTags: false },
  });
  assert.ok(!noTags.includes("PvP") && !noTags.includes("Honorable"), "tag gates hide the tags");
  assert.ok(noTags.includes("Rep 72"), "score still shows with tags hidden");
}

// ─── the brief (dossier) uses the same builder ───

{
  const entry = availableEntry("SynthPilotA", 72, "medium");
  const html = CommunityRep.communityBriefHtml(entry, CFG_ON);
  assert.ok(html.includes("data-field=\"community_reputation\""), "brief block is labeled");
  assert.ok(html.includes("Rep 72"), "brief shows the score");
  assert.ok(html.includes("Honorable"), "brief shows the tags");
  assert.strictEqual(CommunityRep.communityBriefHtml(entry, CFG_OFF), "", "disabled brief is empty");
  assert.strictEqual(CommunityRep.communityBriefHtml(unavailableEntry("x"), CFG_ON), "",
    "unavailable brief is empty");
}

// ─── reputationOptionsFor maps the config to the builder options ───

{
  const opts = CommunityRep.reputationOptionsFor(CFG_ON);
  assert.deepStrictEqual(opts, {
    showScore: true, showConfidence: true, showPlaystyleTags: true, showConductTags: true, maxTags: 3,
  });
  assert.strictEqual(CommunityRep.reputationOptionsFor(CFG_OFF), null, "off maps to null");
}

// ─── wiring: the module is script-tagged and the IPC bridge exists ───

{
  const contactsHtml = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "contacts.html"), "utf8");
  const indexHtml = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
  assert.ok(contactsHtml.includes("contacts-community-rep.js"), "Contacts window loads the module");
  assert.ok(indexHtml.includes("contacts-community-rep.js"), "Search window loads the module");

  const contactsJs = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "contacts.js"), "utf8");
  assert.ok(contactsJs.includes("reputationLookup"), "Contacts calls the reputation bridge");
  assert.ok(contactsJs.includes("batchTargetsFor"), "Contacts batches the visible page");
  assert.ok(contactsJs.includes("communityTileHtmlFor"), "Contacts draws the tile value");
  // The private-intel path is untouched.
  assert.ok(contactsJs.includes("rowReputationScore"), "private-intel coloring is untouched");
  assert.ok(contactsJs.includes("colorByReputation"), "private-intel coloring setting is untouched");

  const appJs = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.ok(appJs.includes("briefCommunityReputation"), "the citizen brief draws the community block");
  assert.ok(appJs.includes("communityRepConfig"), "the brief is gated by the shared config");

  const preload = fs.readFileSync(path.join(__dirname, "..", "src", "main", "preload-shared.js"), "utf8");
  assert.ok(preload.includes("reputation:lookup"), "preload bridges reputation:lookup");
  const mainJs = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.ok(mainJs.includes("reputation:lookup"), "main handles reputation:lookup");
  assert.ok(mainJs.includes("reputationClient.lookupPublic"), "main routes through the #1134 client");
}

// ─── module shape ───

{
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "contacts-community-rep.js"), "utf8");
  assert.ok(src.includes("module.exports = factory()"), "UMD node export path");
  assert.ok(src.includes("root.ContactsCommunityRep = factory()"), "UMD browser global");
  // The builder the module leans on keeps the community fields.
  assert.ok(NameTagInfo.FIELD_IDS.includes("communityReputation"), "builder has communityReputation");
  assert.ok(NameTagInfo.FIELD_IDS.includes("communityTags"), "builder has communityTags");
}

console.log("# done test_contacts_community_rep.js");