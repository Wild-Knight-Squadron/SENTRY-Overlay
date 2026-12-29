// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.139 REP-139-39 (): end-to-end fixture tests for the community
// reputation display. Fictional players only (SynthPilotA/B, Synth001...,
// SYNTHORG - see SAMPLE_CONTACTS in src/renderer/ingame-hud.js). No player
// data, no Game.log lines, no network, no screenshots.

// Port to the combined line (issue 333, base = head, which contains
// 's REP-139-38 why-breakdown and /'s REP-139-35 name-tag line).
// Two structural retargets versus the reviewed 1b0af2b version, no coverage
// change: the app.js wiring slice now ends at the READER_STUCK_TEXT marker
// (applyHudPassInner does not exist on this line), and the fire-and-forget
// HUD lookup assertion reads hud-lookup-pipeline.js, where this line fires
// the lookup.

// One fixture-mode server drives the REAL reputation client (reputation-client.js)
// through the whole surface:
// - feature off: zero new requests and output identical to the 0.1.138 shape
// (no reputation markup anywhere: name tags, tiles, brief);
// - on with public data: score + confidence + conduct/playstyle chips on the
// name tags, the tile and the citizen brief;
// - below quorum: "Not enough ratings yet", never a number;
// - 404 from an old API: nothing new, nothing breaks, name tags still draw;
// - 429: Retry-After honored with one bounded retry, then unavailable;
// - view switching: public/private/combined through the shared model and
// the signed-in breakdown route (main downgrades while signed out);
// - tile and detail display: one batch per visible page, the 'Why this
// score?' section renders from the breakdown + entry.

// The 0.1.138 compatibility proof: with the feature off the client is inert
// (zero requests, empty cache), the renderer paths emit no reputation lines,
// and the existing private-intel reputation (the "Rep <n>" row, the row
// coloring input) keeps its exact 0.1.138 output - asserted byte for byte
// against the builder output captured from the same 0.1.138 code path.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const NameTags = require("../src/renderer/name-tags.js");
const NameTagInfo = require("../src/renderer/name-tag-info.js");
const CommunityRep = require("../src/renderer/contacts-community-rep.js");
const OverlayConfig = require("../src/main/overlay-config.js");
const { createReputationClient, CACHE_TTL_MS } = require("../src/main/reputation-client.js");

const root = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "src/renderer/app.js"), "utf8");
const contactsJs = fs.readFileSync(path.join(root, "src/renderer/contacts.js"), "utf8");
const pipeJs = fs.readFileSync(path.join(root, "src/renderer/hud-lookup-pipeline.js"), "utf8");

const HOST = { width: 1920, height: 1080 };

// ─── fictional reputation fixtures ( client wire shape) ───

function wireResult(id, over) {
  const rep = Object.assign({
    score: 72, confidence: "medium", quorum_met: true, sample_size: 14,
    attributed_count: 11, anonymous_count: 3, org_diversity: 8,
    calculated_at: "2026-12-20T10:00:00Z",
  }, over && over.rep || {});
  return {
    schema: "sentry.reputation.public.v1",
    target: { type: "citizen", id },
    reputation: rep,
    tags: Object.assign({
      playstyle: [{ tag_id: "pvp", label: "PvP", count: 9 }],
      conduct: [{ tag_id: "honorable", label: "Honorable", polarity: "positive", count: 6 }],
    }, over && over.tags || {}),
    summary: "fictional",
    notice: "fictional community disclaimer",
  };
}

function belowQuorumWire(id) {
  return wireResult(id, {
    rep: { score: null, confidence: "none", quorum_met: false, sample_size: 1,
      attributed_count: 1, anonymous_count: 0, org_diversity: 1 },
    tags: { playstyle: [], conduct: [] },
  });
}

// ─── one fixture-mode server for the whole file ───

function makeFixtureServer(mode) {
  const state = { requests: [], sleeps: [], now: Date.parse("2026-12-20T09:00:00Z") };
  state.respond = (req) => {
    if (mode === "404") return { ok: false, status: 404, data: {}, headers: {} };
    if (mode === "429twice") return { ok: false, status: 429, data: {}, headers: {} };
    if (mode === "429once") {
      if (state.requests.filter((r) => r.method === "POST").length === 1) {
        return { ok: false, status: 429, data: {}, headers: { "retry-after": "30" } };
      }
    }
    if (req.method === "POST" && req.path === "/api/v1/public/reputation/batch") {
      const targets = (req.body && req.body.targets) || [];
      return {
        ok: true, status: 200, headers: {},
        data: {
          results: targets.map((t) => {
            const id = String(t.id || "");
            if (/synthpilotb/i.test(id)) return belowQuorumWire(id);
            return wireResult(id);
          }),
          missing: [],
        },
      };
    }
    if (req.method === "GET" && /\/breakdown\?view=/.test(req.path)) {
      const id = decodeURIComponent(req.path.split("/")[5] || "");
      return {
        ok: true, status: 200, headers: {},
        data: {
          view: "public", score: 66, confidence: "low", sample_size: 9,
          weight_classes: [{ id: "same_org_downweighted", label: "Same org downweighted", count: 2 }],
          attributed_count: 7, org_diversity: 5, anonymous_count: null,
          quorum_met: true, tag_counts: { pvp: 4, honorable: 2 },
          calculated_at: "2026-12-20T10:00:00Z",
          target_hint: id, // unknown extra key: must be ignored
        },
      };
    }
    if (req.method === "GET" && /^\/api\/v1\/reputation\/target\/citizen\/[^/?]+(\?|\/)/.test(req.path)) {
      const id = decodeURIComponent(req.path.split("/")[5] || "");
      return {
        ok: true, status: 200, headers: {},
        data: Object.assign(wireResult(id), {
          view: "private", trust_rules_applied: 3,
          your_entries: { public: null, private: { entry_id: "e1", visibility: "private", anonymous: false, score: 80, tag_ids: ["pvp"], updated_at: "2026-12-20T09:00:00Z" } },
        }),
      };
    }
    return { ok: false, status: 404, data: {}, headers: {} };
  };
  state.request = async (spec) => {
    state.requests.push({ method: spec.method, path: spec.path, body: spec.body });
    return state.respond(spec);
  };
  state.sleep = async (ms) => { state.sleeps.push(ms); state.now += ms; };
  state.advance = (ms) => { state.now += ms; };
  state.count = () => state.requests.length;
  return state;
}

function makeClient(stub, enabled) {
  return createReputationClient({
    request: stub.request,
    isEnabled: () => enabled,
    now: () => stub.now,
    sleep: stub.sleep,
  });
}

// The bridge shape the renderer uses: one batch call, entries keyed by
// lower-cased handle (what main.js's reputation:lookup handler resolves).
function bridgeLookup(client) {
  return async (handlesOrTargets) => {
    const targets = (Array.isArray(handlesOrTargets) ? handlesOrTargets : []).map((x) => (
      typeof x === "string" ? { type: "citizen", id: x } : x
    ));
    const map = await client.lookupPublic(targets);
    const out = {};
    for (const [key, entry] of map) {
      const id = String((entry && entry.target && entry.target.id) || "").toLowerCase();
      if (id) out[id] = entry;
    }
    return out;
  };
}

// ─── configs ───

const CFG_ON = {
  nameReader: {
    enabled: true,
    types: {
      target: {
        enabled: true,
        fields: ["mainOrg", "communityReputation", "communityTags"],
        anchor: "right", layout: "stacked", gapPx: 4,
      },
      party: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
      globalChat: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
      nearby: { enabled: false, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
    },
  },
  communityReputation: {
    enabled: true, view: "public",
    showScore: true, showConfidence: true, showPlaystyleTags: true, showConductTags: true, maxTags: 3,
  },
};
const CFG_OFF = {
  nameReader: CFG_ON.nameReader,
  communityReputation: { enabled: false },
};

function tag(handle, typeId) {
  return { handle, display: handle, type: typeId || "target", x: 0.5, y: 0.5, info: [] };
}

function stubStage() {
  const layer = { id: "hud-names", className: "hud-names", innerHTML: "", style: {} };
  return {
    layer,
    querySelector: (sel) => (sel === "#hud-names" ? layer : null),
    createElement: () => layer,
    appendChild: () => layer,
  };
}

// ─── the real app.js reputation wiring, sliced into a vm ───

function makeHarness(configSpec, nativeOverrides) {
  const start = appJs.indexOf("function typeConfigFor(");
  // Port (issue 333): this line has no applyHudPassInner; the wiring block
  // ends where the reader-stuck UI block begins, right after
  // scheduleReputationRedraw.
  const end = appJs.indexOf("const READER_STUCK_TEXT =");
  assert.ok(start >= 0 && end > start, "the reputation wiring block is sliceable");
  const block = appJs.slice(start, end);
  const hudCalls = [];
  const timers = [];
  const native = Object.assign({
    updateHud: async (payload) => { hudCalls.push(payload); },
  }, nativeOverrides || {});
  const ctx = {
    state: {
      overlayConfig: configSpec === null ? null : OverlayConfig.normalize(configSpec),
      settings: { scannerEnabled: true, readerSlots: {} },
      readerAllowed: true,
      signedIn: false,
    },
    native,
    NameTagInfo,
    readerLog: () => {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    Date, Math, Set, Map, Promise, Array, Object, String, Number, Boolean, JSON, console,
  };
  vm.createContext(ctx);
  vm.runInContext(
    `${block}\n`
    + `this.typeConfigFor = typeConfigFor;`
    + ` this.infoLinesForTag = infoLinesForTag;`
    + ` this.reputationFieldsNeeded = reputationFieldsNeeded;`
    + ` this.reputationTargetsForPass = reputationTargetsForPass;`
    + ` this.fetchReputationForPass = fetchReputationForPass;`
    + ` this.scheduleReputationRedraw = scheduleReputationRedraw;`,
    ctx,
  );
  return { ctx, hudCalls, timers, native };
}

// ─── 1. feature off: zero requests, output identical to 0.1.138 ───

(async () => {
  // The client with the real off-gate reads settings.overlayConfig: inert.
  const stubOff = makeFixtureServer("ok");
  const clientOff = makeClient(stubOff, false);
  const hOff = makeHarness(CFG_OFF, { reputationLookup: bridgeLookup(clientOff) });

  const offTags = [tag("SynthPilotA"), tag("SynthPilotB")];
  assert.strictEqual(hOff.ctx.reputationFieldsNeeded(offTags), false, "off: no lookup needed");
  assert.strictEqual(hOff.ctx.reputationTargetsForPass(offTags).length, 0, "off: no targets");
  await hOff.ctx.fetchReputationForPass(offTags);
  assert.strictEqual(stubOff.count(), 0, "off: the client makes zero requests");
  assert.strictEqual(clientOff.cacheSize(), 0, "off: the cache never grows");
  assert.ok(offTags.every((t) => !t.reputation), "off: no tag gets an entry");

  // 0.1.138 output: the name-tag lines for the same tags are EXACTLY the
  // 0.1.138 lines (mainOrg only, no reputation kinds). Capture from the
  // 0.1.138 code path (fields without the community fields) and compare.
  const cfg138 = OverlayConfig.normalize({
    nameReader: {
      enabled: true,
      types: {
        target: {
          enabled: true,
          fields: ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"],
          anchor: "right", layout: "stacked", gapPx: 4,
        },
        party: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
        globalChat: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
        nearby: { enabled: false, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
      },
    },
  });
  const h138 = makeHarness({ nameReader: cfg138.nameReader }, {});
  const t138 = [tag("SynthPilotA")];
  const lines138 = h138.ctx.infoLinesForTag(t138);
  const linesOff = hOff.ctx.infoLinesForTag(offTags[0]);
  // Byte-for-byte: same kinds, same texts, same order.
  assert.strictEqual(
    linesOff.map((l) => `${l.kind}|${l.text}|${l.tone}`).join("\n"),
    lines138.map((l) => `${l.kind}|${l.text}|${l.tone}`).join("\n"),
    "off: the info lines are identical to the 0.1.138 output");

  // The private-intel reputation row (the 0.1.138 feature) is untouched:
  // a tag carrying intel still draws "Rep <n>" with the 0.1.138 tone bands.
  const intelTag = tag("SynthPilotA");
  intelTag.intel = { summary: { own_reputation: 80 } };
  const intelLines = h138.ctx.infoLinesForTag(intelTag);
  const intelRow = intelLines.find((l) => l.kind === "reputation");
  assert.ok(intelRow && intelRow.text === "Rep 80" && intelRow.tone === "good",
    "the 0.1.138 private reputation row keeps its exact output");
  assert.ok(!linesOff.some((l) => l.kind === "repScore" || l.kind === "repQuorum" || l.kind === "repConfidence"),
    "off: no community reputation kinds ever appear");

  // Render: no reputation markup anywhere.
  const stageOff = stubStage();
  NameTags.render(stageOff, { tags: offTags.map((t) => ({ ...t, info: linesOff })) },
    hOff.ctx.state.overlayConfig, HOST);
  assert.ok(!stageOff.layer.innerHTML.includes("hud-names-rep"), "off: no reputation markup on the tags");
  assert.ok(!stageOff.layer.innerHTML.includes("Not enough ratings yet"), "off: no quorum placeholder");

  // Tiles and brief: the shared builders emit nothing while off.
  const availEntry = { target: { type: "citizen", id: "SynthPilotA" }, status: "available", result: wireResult("SynthPilotA") };
  assert.strictEqual(CommunityRep.communityTileHtml(availEntry, CFG_OFF), "", "off: no tile markup even with an entry");
  assert.strictEqual(CommunityRep.communityBriefHtml(availEntry, CFG_OFF), "", "off: no brief markup even with an entry");
  assert.strictEqual(CommunityRep.whySectionHtml(availEntry, { score: 66, sampleSize: 9, tagCounts: {} }, CFG_OFF), "",
    "off: no why section even with a breakdown");
  // Sanity: the same entry WITH the feature on draws the brief block, so the
  // empty result above is the off-gate and not a broken fixture.
  assert.ok(CommunityRep.communityBriefHtml(availEntry, CFG_ON).includes("community_reputation"),
    "sanity: the same entry draws with the feature on");

  // ─── 2. on with public data: name tags, tiles and brief all draw ───
  const stubOn = makeFixtureServer("ok");
  const clientOn = makeClient(stubOn, true);
  const hOn = makeHarness(CFG_ON, { reputationLookup: bridgeLookup(clientOn) });

  const onTags = [tag("SynthPilotA"), tag("SynthPilotB")];
  assert.strictEqual(hOn.ctx.reputationFieldsNeeded(onTags), true, "on: a lookup is needed");
  await hOn.ctx.fetchReputationForPass(onTags);
  assert.strictEqual(stubOn.count(), 1, "on: exactly one batch request for the whole pass");
  assert.strictEqual(stubOn.requests[0].body.targets.length, 2, "both handles ride the one batch");
  assert.strictEqual(onTags[0].reputation.status, "available");
  assert.strictEqual(onTags[1].reputation.status, "available");

  const linesA = hOn.ctx.infoLinesForTag(onTags[0]);
  const linesB = hOn.ctx.infoLinesForTag(onTags[1]);
  assert.ok(linesA.some((l) => l.kind === "repScore" && l.text === "Rep 72"), "SynthPilotA: the score line");
  assert.ok(linesA.some((l) => l.kind === "repConfidence"), "SynthPilotA: the confidence line");
  assert.ok(linesA.some((l) => l.kind === "conductTag" && l.text === "Honorable" && l.tone === "good"),
    "SynthPilotA: a positive conduct tag carries the good tone");
  assert.ok(linesA.some((l) => l.kind === "playstyleTag" && l.text === "PvP" && l.tone === "neutral"),
    "SynthPilotA: the playstyle tag stays neutral");
  assert.ok(linesB.some((l) => l.kind === "repQuorum" && l.text === "Not enough ratings yet"),
    "SynthPilotB: below quorum shows the placeholder");
  assert.ok(!linesB.some((l) => l.kind === "repScore"), "SynthPilotB: below quorum never shows a number");

  const stageOn = stubStage();
  const drawn = NameTags.render(stageOn,
    { tags: onTags.map((t) => ({ ...t, info: hOn.ctx.infoLinesForTag(t) })) },
    hOn.ctx.state.overlayConfig, HOST);
  assert.strictEqual(drawn, 2, "both tags draw");
  const htmlOn = stageOn.layer.innerHTML;
  assert.ok(htmlOn.includes("hud-names-rep-score") && htmlOn.includes("hud-names-rep-confidence"),
    "the markup carries the score + confidence classes");
  assert.ok(htmlOn.includes("hud-names-chip-conduct") && htmlOn.includes("hud-names-chip-playstyle"),
    "the markup carries both chip kinds");
  assert.ok(htmlOn.includes("Not enough ratings yet"), "the quorum placeholder renders");

  // Tiles: one batch per visible page, never one request per tile.
  const rows = [];
  for (let i = 0; i < 30; i += 1) rows.push({ kind: "player", handle: `Synth001${String(i).padStart(2, "0")}` });
  rows.push({ kind: "ship", handle: "", entityId: "900000000204" });
  const tileTargets = CommunityRep.batchTargetsFor(rows);
  assert.strictEqual(tileTargets.length, 30, "30 player rows -> 30 targets (ships skipped)");
  assert.ok(tileTargets.length <= CommunityRep.REPUTION_BATCH_MAX, "one page stays inside one batch");
  const beforeTiles = stubOn.count();
  const tileEntries = await clientOn.lookupPublic(tileTargets);
  assert.strictEqual(stubOn.count(), beforeTiles + 1, "a 30-tile page is still one batch request");
  let tileMarkup = "";
  for (const row of rows) {
    if ((row.kind || "player") === "ship") continue;
    const entry = tileEntries.get(`citizen\u0000${row.id || row.handle}`)
      || tileEntries.get(`citizen\u0000${String(row.handle).toLowerCase()}`);
    tileMarkup += CommunityRep.communityTileHtml(entry || null, CFG_ON);
  }
  assert.ok(tileMarkup.includes("comm-rep"), "the tile markup carries the score span");
  assert.ok(tileMarkup.includes("comm-tag"), "the tile markup carries the tag chips");

  // Detail (brief): the community block from a client entry for the player
  // under the cursor (the brief asks for this one target, never the batch).
  const briefMap = await clientOn.lookupPublic([{ type: "citizen", id: "SynthPilotA" }]);
  const briefEntry = briefMap.get("citizen\u0000SynthPilotA") || null;
  assert.ok(briefEntry && briefEntry.status === "available", "the tile entry is available");
  const briefHtml = CommunityRep.communityBriefHtml(briefEntry, CFG_ON);
  assert.ok(briefHtml.includes("data-field=\"community_reputation\""), "the brief block is labeled");
  assert.ok(briefHtml.includes("Rep 72"), "the brief shows the score");
  assert.ok(briefHtml.includes("comm-brief-line"), "the brief rows render");

  // ─── 3. 404 from an old API: nothing new, nothing breaks ───
  const stub404 = makeFixtureServer("404");
  const client404 = makeClient(stub404, true);
  const h404 = makeHarness(CFG_ON, { reputationLookup: bridgeLookup(client404) });
  const t404 = [tag("SynthPilotA")];
  await h404.ctx.fetchReputationForPass(t404);
  assert.ok(!t404[0].reputation, "a 404 leaves no reputation on the tag");
  const lines404 = h404.ctx.infoLinesForTag(t404[0]);
  assert.ok(!lines404.some((l) => l.kind === "repScore" || l.kind === "repQuorum" || l.kind === "repConfidence"),
    "a 404 draws no reputation lines");
  const stage404 = stubStage();
  NameTags.render(stage404, { tags: [{ ...t404[0], info: lines404 }] }, h404.ctx.state.overlayConfig, HOST);
  assert.ok(stage404.layer.innerHTML.includes("SynthPilotA"), "the name tag still draws after a 404");
  assert.ok(!stage404.layer.innerHTML.includes("hud-names-rep"), "a 404 draws no reputation markup");
  // The tile side: an unavailable entry draws nothing.
  const tile404 = await client404.lookupPublic([{ type: "citizen", id: "SynthPilotA" }]);
  const entry404 = tile404.get("citizen\u0000SynthPilotA");
  assert.strictEqual(entry404.status, "unavailable");
  assert.strictEqual(CommunityRep.communityTileHtml(entry404, CFG_ON), "", "a 404 tile draws nothing");
  assert.strictEqual(CommunityRep.communityBriefHtml(entry404, CFG_ON), "", "a 404 brief draws nothing");

  // ─── 4. 429: Retry-After honored, one bounded retry, then unavailable ───
  const stub429 = makeFixtureServer("429once");
  const client429 = makeClient(stub429, true);
  const out429 = await client429.lookupPublic([{ type: "citizen", id: "SynthPilotA" }]);
  assert.strictEqual(stub429.count(), 2, "one retry after honoring Retry-After");
  assert.ok(stub429.sleeps.includes(30000), "the client waited out Retry-After 30s");
  assert.strictEqual(out429.get("citizen\u0000SynthPilotA").status, "available",
    "the retry succeeded");
  // A server that keeps saying 429: give up after one retry, stay unavailable.
  const stub429b = makeFixtureServer("429twice");
  const client429b = makeClient(stub429b, true);
  const out429b = await client429b.lookupPublic([{ type: "citizen", id: "SynthPilotB" }]);
  assert.strictEqual(stub429b.count(), 2, "at most one retry");
  assert.strictEqual(out429b.get("citizen\u0000SynthPilotB").status, "unavailable",
    "a persistent 429 resolves unavailable, never throws");

  // ─── 5. view switching through the shared model + the signed routes ───
  // public -> combined -> private: the model accepts each, an unknown view
  // is refused, and the breakdown route carries the selected view.
  let cfg = OverlayConfig.normalize(CFG_ON);
  assert.strictEqual(cfg.communityReputation.view, "public", "default view is public");
  cfg = OverlayConfig.applyPatch(cfg, { communityReputation: { view: "combined" } });
  assert.strictEqual(cfg.communityReputation.view, "combined", "the model accepts combined");
  cfg = OverlayConfig.applyPatch(cfg, { communityReputation: { view: "private" } });
  assert.strictEqual(cfg.communityReputation.view, "private", "the model accepts private");
  const before = JSON.stringify(cfg.communityReputation);
  OverlayConfig.applyPatch(cfg, { communityReputation: { view: "secret" } });
  assert.strictEqual(JSON.stringify(cfg.communityReputation), before, "an unknown view is refused");

  // The signed-in breakdown route: the client carries the requested view and
  // the main handler downgrades private/combined to public while signed out
  // (asserted on the handler source below).
  const stubViews = makeFixtureServer("ok");
  const clientViews = makeClient(stubViews, true);
  const signed = await clientViews.lookupSigned({ type: "citizen", id: "SynthPilotA" }, "private");
  assert.strictEqual(signed.status, "available");
  assert.strictEqual(signed.view, "private", "the signed entry keeps the requested view");
  const bd = await clientViews.lookupBreakdown({ type: "citizen", id: "SynthPilotA" }, "combined");
  assert.ok(bd && bd.unavailable === undefined, "the breakdown resolved");
  assert.strictEqual(bd.view, "combined", "the breakdown carries the selected view");
  // The why section renders from the breakdown + entry (detail display).
  const whyRows = CommunityRep.whyRowsFor(signed, bd, CFG_ON);
  assert.ok(whyRows.some((r) => r.kind === "repScore" && r.text.includes("Rep")), "why: score row");
  assert.ok(whyRows.some((r) => r.text === "Sample size: 9"), "why: sample size");
  assert.ok(whyRows.some((r) => r.text === "Anonymous ratings: a few"), "why: null anonymous bucket");
  assert.ok(whyRows.some((r) => r.text === "Same org downweighted (2)"), "why: weight sentence");
  assert.ok(whyRows.some((r) => r.text === "PvP: 4"), "why: per-tag count with the server label");
  const whyHtml = CommunityRep.whySectionHtml(signed, bd, CFG_ON);
  assert.ok(whyHtml.includes("Why this score?"), "why: the section title");
  assert.ok(!whyHtml.includes("target_hint"), "unknown response keys never leak into markup");
  // Below quorum in the why section: placeholder, never a number.
  const bqEntry = await clientViews.lookupPublic([{ type: "citizen", id: "SynthPilotB" }]);
  const bqRows = CommunityRep.whyRowsFor(bqEntry.get("citizen\u0000SynthPilotB"),
    { score: null, sampleSize: 1, tagCounts: {}, anonymousCount: 0, quorumMet: false }, CFG_ON);
  assert.ok(bqRows.some((r) => r.kind === "repQuorum" && r.text === "Not enough ratings yet"),
    "why: below quorum shows the placeholder");
  assert.ok(!bqRows.some((r) => /Rep \d/.test(r.text)), "why: below quorum never shows a number");

  // ─── 6. cache: at least 5 minutes, negatives included ───
  const stubCache = makeFixtureServer("ok");
  const clientCache = makeClient(stubCache, true);
  const list = [{ type: "citizen", id: "Synth001X" }];
  await clientCache.lookupPublic(list);
  const afterFirst = stubCache.count();
  await clientCache.lookupPublic(list);
  assert.strictEqual(stubCache.count(), afterFirst, "a cached lookup makes no new request");
  stubCache.advance(CACHE_TTL_MS - 1000);
  await clientCache.lookupPublic(list);
  assert.strictEqual(stubCache.count(), afterFirst, "the cache lives at least 5 minutes");
  stubCache.advance(2000);
  await clientCache.lookupPublic(list);
  assert.strictEqual(stubCache.count(), afterFirst + 1, "the cache expires after 5 minutes");

  // ─── 7. wiring: the bridge, the handlers and the renderer calls exist ───
  const preload = fs.readFileSync(path.join(root, "src/main/preload-shared.js"), "utf8");
  assert.ok(preload.includes("reputation:lookup") && preload.includes("reputationLookup"),
    "preload bridges reputation:lookup");
  assert.ok(preload.includes("reputation:breakdown") && preload.includes("reputationBreakdown"),
    "preload bridges reputation:breakdown");
  const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
  assert.ok(mainJs.includes("ipcMain.handle(\"reputation:lookup\""), "main handles reputation:lookup");
  assert.ok(mainJs.includes("ipcMain.handle(\"reputation:breakdown\""), "main handles reputation:breakdown");
  assert.ok(mainJs.includes("signedIn ? requested : \"public\""),
    "main downgrades private/combined to public while signed out");
  assert.ok(contactsJs.includes("refreshCommunityRep") && contactsJs.includes("communityTileHtmlFor"),
    "contacts.js wires the tile batch + markup");
  assert.ok(contactsJs.includes("COMMUNITY_REFRESH_MS"), "the tile refresh is rate-limited");
  assert.ok(appJs.includes("briefCommunityReputation") && appJs.includes("briefCommunityWhy"),
    "the citizen brief wires the community block + why section");
  // Port (issue 333): on this line the HUD pass fires the lookup from the
  // shared pipeline module, not from app.js.
  assert.ok(pipeJs.includes("fetchReputationForPass(enriched).catch("),
    "the HUD lookup is fired without await (never blocks the first HUD)");

  console.log("REP-139-39 end-to-end reputation fixture tests passed");
  console.log("# done test_reputation_e2e_fixtures.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
