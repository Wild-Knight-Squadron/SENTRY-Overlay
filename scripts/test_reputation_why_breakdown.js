// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// REP-139-38 (t1139, ): acceptance tests for the 'Why this score?'
// breakdown in the player detail view (citizen brief / dossier).
// Fictional data only (SynthPilotA/B/C, SYNTH* orgs, fictional tag labels).
// No player data, no network, no DOM.

// Covered (the ticket's acceptance list):
// - fixture breakdowns render: confidence, sample size, attributed /
// anonymous / org counts, weight-class sentences, per-tag counts;
// - signed-out fallback: private/combined downgrades to the public view
// and the section still renders from the public breakdown data;
// - 404 hides the section (the client returns the not_found marker and the
// renderer draws nothing);
// - missing / junk / disabled: nothing new, never throws;
// - never shows who rated whom: the anonymous bucket is only a count or
// "a few"; below quorum shows the fixed placeholder, never a number;
// - wording comes from the builder / response: unknown tag ids without a
// server label are skipped, weight sentences use the server label;
// - the feature stays off by default and inert (the client gate is
// unchanged from ; this file proves the renderer half);
// - wiring: the bridge, the main handler and the brief call exist.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const CommunityRep = require(path.join(__dirname, "..", "src", "renderer", "contacts-community-rep.js"));
const { createReputationClient } = require(path.join(__dirname, "..", "src", "main", "reputation-client.js"));

// ─── fictional fixtures ───

function entryFor(id, score, confidence, tags) {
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
        playstyle: [{ tag_id: "pvp", label: "PvP", polarity: null, count: 1 }],
        conduct: [{ tag_id: "honorable", label: "Honorable", polarity: "positive", count: 1 }],
      },
      summary: "fictional summary",
      notice: "fictional community disclaimer",
    },
  };
}

function breakdownFor(over) {
  return Object.assign({
    view: "public",
    score: 66,
    confidence: "medium",
    sampleSize: 9,
    weightClasses: [
      { id: "same_org_downweighted", label: "Same org downweighted", count: 2 },
    ],
    attributedCount: 7,
    orgDiversity: 5,
    anonymousCount: null,
    tagCounts: { pvp: 4, honorable: 2 },
    quorumMet: true,
    calculatedAt: "2026-12-20T10:00:00Z",
  }, over || {});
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

// ─── fixture breakdown renders every piece ───

{
  const entry = entryFor("SynthPilotA", 72, "medium");
  const bd = breakdownFor();
  const rows = CommunityRep.whyRowsFor(entry, bd, CFG_ON);
  const texts = rows.map((r) => r.text);
  assert.ok(rows.some((r) => r.kind === "repScore" && r.text.includes("Rep 72")), "score line present");
  assert.ok(rows.some((r) => r.kind === "repConfidence"), "confidence word present");
  assert.ok(texts.some((t) => t === "Sample size: 9"), "sample size present");
  assert.ok(texts.some((t) => t === "Attributed ratings: 7"), "attributed count present");
  assert.ok(texts.some((t) => t === "Anonymous ratings: a few"), "anonymous null bucket reads 'a few'");
  assert.ok(texts.some((t) => t === "Organizations represented: 5"), "org count present");
  assert.ok(texts.some((t) => t === "Same org downweighted (2)"), "weight sentence with server label + count");
  assert.ok(texts.some((t) => t === "PvP: 4"), "per-tag count uses the server label");
  assert.ok(texts.some((t) => t === "Honorable: 2"), "conduct tag count present");
  // who rated whom is never shown: only counts, no handles anywhere.
  for (const t of texts) assert.ok(!/synth/i.test(t), "no rater identity in a why row");
}

{
  // anonymous as a real count
  const rows = CommunityRep.whyRowsFor(entryFor("SynthPilotA", 72), breakdownFor({ anonymousCount: 4 }), CFG_ON);
  assert.ok(rows.some((r) => r.text === "Anonymous ratings: 4"), "anonymous count shown as a number");
}

{
  // below quorum: placeholder, never a number
  const entry = entryFor("SynthPilotB", null, "none", { playstyle: [], conduct: [] });
  const rows = CommunityRep.whyRowsFor(entry, breakdownFor({ score: null, quorumMet: false, tagCounts: {} }), CFG_ON);
  assert.ok(rows.some((r) => r.kind === "repQuorum" && r.text === "Not enough ratings yet"), "quorum placeholder");
  assert.ok(!rows.some((r) => /Rep \d/.test(r.text)), "below quorum never shows a number");
}

// ─── gating: off / missing / junk / unavailable all hide the section ───

{
  const entry = entryFor("SynthPilotA", 72);
  const bd = breakdownFor();
  assert.strictEqual(CommunityRep.whySectionHtml(entry, bd, CFG_OFF), "", "disabled draws nothing");
  assert.strictEqual(CommunityRep.whySectionHtml(entry, bd, null), "", "missing config draws nothing");
  assert.strictEqual(CommunityRep.whySectionHtml(entry, bd, { communityReputation: null }), "", "garbage config draws nothing");
  assert.strictEqual(CommunityRep.whySectionHtml(entry, null, CFG_ON), "", "missing breakdown hides the section");
  assert.strictEqual(CommunityRep.whySectionHtml(entry, { unavailable: true, reason: "not_found" }, CFG_ON), "",
    "404 marker hides the section");
  // counts do not need an entry; tag rows do (no labels available)
  const bare = CommunityRep.whyRowsFor(null, bd, CFG_ON);
  assert.ok(bare.length > 0, "counts render without an entry");
  assert.ok(!bare.some((r) => r.kind === "repTagCount"), "no entry means no tag rows");
}

// ─── wording safety: unknown tags are skipped, never invented ───

{
  const entry = entryFor("SynthPilotA", 72);
  const rows = CommunityRep.whyRowsFor(entry, breakdownFor({ tagCounts: { mystery: 3, pvp: 4 } }), CFG_ON);
  assert.ok(!rows.some((r) => /mystery/i.test(r.text)), "tag without a server label is skipped");
  assert.ok(rows.some((r) => r.text === "PvP: 4"), "known tag still shows");
}

{
  // junk weight rows never render
  const rows = CommunityRep.whyRowsFor(entryFor("SynthPilotA", 72),
    breakdownFor({ weightClasses: [null, {}, { label: "  " }, { count: 3 }] }),
    CFG_ON);
  assert.ok(!rows.some((r) => r.kind === "repWeight"), "junk weight rows are skipped");
  const rows2 = CommunityRep.whyRowsFor(entryFor("SynthPilotA", 72),
    breakdownFor({ weightClasses: [{ label: "Fictional rule" }] }), CFG_ON);
  assert.ok(rows2.some((r) => r.text === "Fictional rule"), "label without count shows the label alone");
}

{
  // showConfidence false hides only the confidence word
  const rows = CommunityRep.whyRowsFor(entryFor("SynthPilotA", 72), breakdownFor(),
    { communityReputation: { enabled: true, showConfidence: false } });
  assert.ok(!rows.some((r) => r.kind === "repConfidence"), "confidence gate hides the word");
  assert.ok(rows.some((r) => r.kind === "repScore"), "score still shows");
}

// ─── section markup ───

{
  const html = CommunityRep.whySectionHtml(entryFor("SynthPilotA", 72), breakdownFor(), CFG_ON);
  assert.ok(html.includes("data-field=\"community_reputation_why\""), "section is labeled");
  assert.ok(html.includes("Why this score?"), "section title");
  assert.ok(html.includes("comm-why-line"), "rows carry the why marker");
  assert.ok(!html.includes("undefined"), "no undefined leaks into markup");
}

// ─── client: view normalization, tag counts, 404 marker ───

async function clientChecks() {
  const stub = { requests: [] };
  const respond = (req) => {
    stub.requests.push(req);
    if (/\/breakdown\?view=/.test(req.path) && req.path.includes("SynthPilotZ")) {
      return { ok: false, status: 404, data: {}, headers: {} };
    }
    if (/\/breakdown\?view=/.test(req.path)) {
      return {
        ok: true, status: 200,
        data: {
          view: "public", score: 72, confidence: "high", sample_size: 12,
          weight_classes: [], attributed_count: 10, org_diversity: 4,
          anonymous_count: 2, quorum_met: true, tag_counts: { pvp: 5, junk: null },
          calculated_at: "2026-12-20T10:00:00Z",
        },
        headers: {},
      };
    }
    return { ok: false, status: 404, data: {}, headers: {} };
  };
  const client = createReputationClient({
    request: (spec) => respond(spec),
    isEnabled: () => true,
    now: () => Date.parse("2026-12-20T10:00:00Z"),
    sleep: () => Promise.resolve(),
  });
  const bd = await client.lookupBreakdown({ type: "citizen", id: "SynthPilotA" }, "private");
  assert.ok(bd && bd.unavailable === undefined, "breakdown resolved");
  assert.strictEqual(bd.view, "private", "the requested signed-in view is kept (main downgrades when signed out)");
  assert.strictEqual(bd.tagCounts.pvp, 5, "tag counts parsed");
  assert.ok(!("junk" in bd.tagCounts), "non-finite tag count dropped");
  assert.strictEqual(bd.anonymousCount, 2, "anonymous count parsed");
  // 404 -> the not_found marker (renderer hides the section on it)
  const missing = await client.lookupBreakdown({ type: "citizen", id: "SynthPilotZ" }, "public");
  assert.ok(missing && missing.unavailable === true && missing.reason === "not_found",
    "404 resolves the not_found marker");
  // disabled -> fully inert
  const offClient = createReputationClient({
    request: () => { throw new Error("must never run"); },
    isEnabled: () => false,
    now: () => Date.parse("2026-12-20T10:00:00Z"),
    sleep: () => Promise.resolve(),
  });
  assert.strictEqual(await offClient.lookupBreakdown({ type: "citizen", id: "SynthPilotA" }, "public"), null,
    "disabled breakdown is null");
}

// ─── wiring: bridge, handler, brief call ───

{
  const preload = fs.readFileSync(path.join(__dirname, "..", "src", "main", "preload-shared.js"), "utf8");
  assert.ok(preload.includes("reputation:breakdown"), "preload bridges reputation:breakdown");
  assert.ok(preload.includes("reputationBreakdown"), "preload exposes reputationBreakdown");

  const mainJs = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.ok(mainJs.includes("ipcMain.handle(\"reputation:breakdown\""), "main handles reputation:breakdown");
  assert.ok(mainJs.includes("reputationClient.lookupBreakdown"), "main routes through the #1134 client");
  assert.ok(mainJs.includes("settings.sessionToken"), "the handler gates views on a session");

  const appJs = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.ok(appJs.includes("briefCommunityWhy"), "the citizen brief draws the why section");
  assert.ok(appJs.includes("whySectionHtml"), "the brief uses the shared why builder");
  assert.ok(appJs.includes("state.signedIn"), "the brief asks for the selected view only when signed in");

  // the client module keeps the inert-while-off gate
  const clientSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "reputation-client.js"), "utf8");
  assert.ok(clientSrc.includes("if (!t || !isEnabled()) return null;"), "lookupBreakdown stays inert while disabled");
}

clientChecks().then(() => {
  console.log("# done test_reputation_why_breakdown.js");
}).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});