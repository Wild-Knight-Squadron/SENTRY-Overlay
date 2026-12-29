// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.139 REP-139-35 (): community reputation on the in-game name tags.
// Render-level acceptance test with the fictional fixtures SynthPilotA/B and
// SYNTH* orgs (no player data, no network). It drives the REAL app.js wiring
// (the reputation helper block sliced from src/renderer/app.js in a vm), the
// REAL name-tag renderer (name-tags.js), the REAL info builder (name-tag-info.js)
// and the REAL reputation client (reputation-client.js) against a stub server.

// Acceptance covered (the ticket's two render-level boxes):
// 1. enabled + selected: the reputation lines are drawn (score, confidence
// marker, conduct/playstyle chips) for SynthPilotA and SynthPilotB;
// 2. disabled (default): nothing is drawn AND no request is made;
// 3. a slow / 404 API never delays or breaks the tags: the first HUD payload
// goes out with the existing info lines before the lookup resolves, and a
// later repaint adds the reputation when it arrives.
// Plus the SC-native look (small/thin score, confidence marker, compact chips,
// conduct tone, playstyle neutral) is asserted on the rendered markup.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const NameTags = require("../src/renderer/name-tags.js");
const NameTagInfo = require("../src/renderer/name-tag-info.js");
const NameTagSamples = require("../src/renderer/name-tag-samples.js");
const OverlayConfig = require("../src/main/overlay-config.js");
const { createReputationClient } = require("../src/main/reputation-client");

const root = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "src/renderer/app.js"), "utf8");
const pipeJs = fs.readFileSync(path.join(root, "src/renderer/hud-lookup-pipeline.js"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const ingameHudHtml = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.html"), "utf8");

const HOST = { width: 1920, height: 1080 };

// ─── fictional reputation fixtures ( client shape) ───

function pubResult(id, over) {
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
    notice: "community-reported disclaimer",
  };
}

// Below quorum: score null, quorum_met false, confidence none.
function belowQuorum(id) {
  return pubResult(id, {
    rep: { score: null, confidence: "none", quorum_met: false, sample_size: 1 },
    tags: { playstyle: [], conduct: [] },
  });
}

// ─── stub server for the reputation client ───

function makeStubServer(mode) {
  const state = { requests: [], delayMs: 0 };
  state.respond = (req) => {
    if (mode === "404") return { ok: false, status: 404, data: {}, headers: {} };
    if (req.method === "POST" && req.path === "/api/v1/public/reputation/batch") {
      const targets = (req.body && req.body.targets) || [];
      return {
        ok: true, status: 200, headers: {},
        data: {
          results: targets.map((t) => {
            const id = String(t.id || "");
            if (/synthpilotb/i.test(id)) return belowQuorum(id);
            return pubResult(id);
          }),
          missing: [],
        },
      };
    }
    return { ok: false, status: 404, data: {}, headers: {} };
  };
  state.request = async (spec) => {
    state.requests.push({ method: spec.method, path: spec.path, body: spec.body });
    if (state.delayMs > 0) await new Promise((r) => setTimeout(r, state.delayMs));
    return state.respond(spec);
  };
  return state;
}

// ─── the real app.js reputation wiring, sliced into a vm ───

// Slice from typeConfigFor() up to (not including) the reader-stuck block:
// the app.js helper block holding reputationOptionsFor, infoLinesForTag,
// tagTypeEnabled, reputationFieldsNeeded, reputationTargetsForPass,
// fetchReputationForPass and scheduleReputationRedraw. SPLIT-07G ():
// the pass itself (applyHudPassInner) lives in hud-lookup-pipeline.js now,
// so the slice ends at the reader-stuck block that follows the redraw.
function makeHarness(configSpec, nativeOverrides) {
  const start = appJs.indexOf("function typeConfigFor(");
  const end = appJs.indexOf("const READER_STUCK_TEXT");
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
    + ` this.reputationOptionsFor = reputationOptionsFor;`
    + ` this.infoLinesForTag = infoLinesForTag;`
    + ` this.tagTypeEnabled = tagTypeEnabled;`
    + ` this.reputationFieldsNeeded = reputationFieldsNeeded;`
    + ` this.reputationTargetsForPass = reputationTargetsForPass;`
    + ` this.fetchReputationForPass = fetchReputationForPass;`
    + ` this.scheduleReputationRedraw = scheduleReputationRedraw;`,
    ctx,
  );
  return { ctx, hudCalls, timers, native };
}

// A config with the master name-reader on and the target type selecting the
// two community reputation fields. communityReputation.enabled controls the
// feature; fields control the per-type selection.
function configWithRep(repEnabled, fields) {
  return {
    nameReader: {
      enabled: true,
      types: {
        target: {
          enabled: true,
          fields: fields || ["mainOrg", "communityReputation", "communityTags"],
          anchor: "right", layout: "stacked", gapPx: 4,
        },
        party: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
        globalChat: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
        nearby: { enabled: false, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
      },
    },
    communityReputation: { enabled: repEnabled },
  };
}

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

// ─── 1. enabled + selected: the reputation lines are drawn ───

(async () => {
  const stub = makeStubServer("ok");
  const client = createReputationClient({
    request: stub.request,
    isEnabled: () => true,
    sleep: async () => {},
  });
  // The bridge the reader uses: one batch call, entries keyed by lower handle.
  const h = makeHarness(configWithRep(true), {
    reputationLookup: async (handles) => {
      const targets = handles.map((id) => ({ type: "citizen", id }));
      const map = await client.lookupPublic(targets);
      const out = {};
      for (const [key, entry] of map) {
        const id = String((entry && entry.target && entry.target.id) || "").toLowerCase();
        if (id) out[id] = entry;
      }
      return out;
    },
  });

  const tags = [tag("SynthPilotA"), tag("SynthPilotB")];
  // The pass computes the targets (deduped, lower-cased) and fetches once.
  assert.strictEqual(h.ctx.reputationFieldsNeeded(tags), true,
    "enabled + selected: a reputation lookup is needed");
  // (vm-created array: compare via join, not deepStrictEqual - cross-realm prototypes)
  assert.strictEqual(
    h.ctx.reputationTargetsForPass(tags).join(","),
    tags.map((t) => t.handle.toLowerCase()).join(","),
    "targets are the lower-cased handles of the enabled types that select a rep field");

  await h.ctx.fetchReputationForPass(tags);
  // Exactly one batch request for both handles.
  assert.strictEqual(stub.requests.length, 1, "one batch call per pass, never one per tag");
  assert.strictEqual(stub.requests[0].body.targets.length, 2, "both handles are in the one batch");
  assert.strictEqual(tags[0].reputation.status, "available", "SynthPilotA got an entry");
  assert.strictEqual(tags[1].reputation.status, "available", "SynthPilotB got an entry");

  // The info builder turns the entries into reputation lines.
  const linesA = h.ctx.infoLinesForTag(tags[0]);
  const kindsA = linesA.map((l) => l.kind);
  assert.ok(kindsA.includes("repScore"), "the score line is built");
  assert.ok(kindsA.includes("repConfidence"), "the confidence line is built");
  assert.ok(kindsA.includes("conductTag") && kindsA.includes("playstyleTag"), "the tag chips are built");
  const linesB = h.ctx.infoLinesForTag(tags[1]);
  assert.ok(linesB.some((l) => l.kind === "repQuorum"), "below quorum shows the placeholder");
  assert.ok(!linesB.some((l) => l.kind === "repScore"), "below quorum never shows a number");

  // Render both tags and assert the SC-native markup.
  const stage = stubStage();
  const drawn = NameTags.render(stage, { tags: tags.map((t) => ({ ...t, info: h.ctx.infoLinesForTag(t) })) },
    h.ctx.state.overlayConfig, HOST);
  assert.strictEqual(drawn, 2, "both name tags are drawn");
  const html = stage.layer.innerHTML;
  assert.ok(html.includes("SynthPilotA") && html.includes("SynthPilotB"), "both names are drawn");
  assert.ok(html.includes("hud-names-rep-score"), "the score line carries the rep-score class");
  assert.ok(html.includes("hud-names-rep-confidence") && html.includes('data-mark="med"'),
    "the confidence line carries the rep-confidence class and the small marker");
  assert.ok(html.includes("hud-names-tag-chip") && html.includes("hud-names-chip-conduct"),
    "the conduct chip is drawn");
  assert.ok(html.includes("hud-names-chip-playstyle"), "the playstyle chip is drawn");
  assert.ok(html.includes("hud-names-rep-quorum") && html.includes("Not enough ratings yet"),
    "below quorum shows the fixed placeholder text");
  // Conduct positive tone, playstyle neutral.
  assert.ok(/hud-names-chip-conduct"[^>]*data-tone="good"/.test(html),
    "a positive conduct chip carries the good tone");
  assert.ok(/hud-names-chip-playstyle"[^>]*data-tone="neutral"/.test(html),
    "the playstyle chip stays neutral");
  return { stub, client, h, tags, linesA, linesB };
})().then(({ h, tags }) => {
  // ─── SC-native styling exists in the stylesheet ───
  assert.ok(css.includes(".hud-names-rep-score"), "the score line is styled");
  assert.ok(css.includes(".hud-names-rep-confidence"), "the confidence line is styled");
  assert.ok(css.includes(".hud-names-rep-quorum"), "the quorum line is styled");
  assert.ok(css.includes(".hud-names-tag-chip"), "the chip is styled");
  assert.ok(css.includes(".hud-names-chip-conduct") && css.includes(".hud-names-chip-playstyle"),
    "the conduct and playstyle chips are styled");
  const scoreRule = css.slice(css.indexOf(".hud-names-rep-score"), css.indexOf(".hud-names-rep-score") + 200);
  assert.ok(/font-size:\s*(9|10)px/.test(scoreRule), "the score line is small (SC-native)");

  // ─── 2. disabled (default): nothing drawn AND no request ───
  const stubOff = makeStubServer("ok");
  const clientOff = createReputationClient({
    request: stubOff.request,
    isEnabled: () => false, // the real gate: communityReputation.enabled false
    sleep: async () => {},
  });
  const hOff = makeHarness(configWithRep(false), {
    reputationLookup: async (handles) => {
      const map = await clientOff.lookupPublic(handles.map((id) => ({ type: "citizen", id })));
      const out = {};
      for (const [key, entry] of map) {
        const id = String((entry && entry.target && entry.target.id) || "").toLowerCase();
        if (id) out[id] = entry;
      }
      return out;
    },
  });
  const offTags = [tag("SynthPilotA"), tag("SynthPilotB")];
  assert.strictEqual(hOff.ctx.reputationFieldsNeeded(offTags), false,
    "disabled: no reputation lookup is needed");
  assert.strictEqual(hOff.ctx.reputationTargetsForPass(offTags).length, 0,
    "disabled: no targets are collected");
  // Even if a lookup were forced, the inert client makes zero requests.
  return hOff.ctx.fetchReputationForPass(offTags).then(() => {
    assert.strictEqual(stubOff.requests.length, 0,
      "disabled: the client makes zero requests");
    assert.ok(offTags.every((t) => !t.reputation), "disabled: no tag gets an entry");
    const lines = hOff.ctx.infoLinesForTag(offTags[0]);
    assert.ok(!lines.some((l) => l.field === "communityReputation" || l.field === "communityTags"),
      "disabled: no reputation lines are built");
    // And nothing reputation-related is drawn.
    const stage = stubStage();
    NameTags.render(stage, { tags: offTags.map((t) => ({ ...t, info: hOff.ctx.infoLinesForTag(t) })) },
      hOff.ctx.state.overlayConfig, HOST);
    assert.ok(!stage.layer.innerHTML.includes("hud-names-rep"),
      "disabled: no reputation markup is drawn");
  });
}).then(() => {
  // ─── 3. slow / 404 API never delays or breaks the tags ───
  // The wiring never awaits the lookup inside the pass: SPLIT-07G ()
  // moved applyHudPassInner to hud-lookup-pipeline.js; the source fires it
  // there and the first updateHud goes out immediately. Assert the source
  // shape, then prove the redraw repaints when a slow API finally answers.
  assert.ok(pipeJs.includes("fetchReputationForPass(enriched).catch("),
    "the lookup is fired without await (never blocks the first HUD)");
  assert.ok(!/await fetchReputationForPass\(enriched\)/.test(pipeJs),
    "the first pass never awaits the reputation lookup");
  assert.ok(pipeJs.includes("scheduleReputationRedraw(enriched)"),
    "a repaint is scheduled so late entries still show");

  // A slow API: the lookup resolves late; the redraw repaints with the entry.
  const stubSlow = makeStubServer("ok");
  stubSlow.delayMs = 5;
  const clientSlow = createReputationClient({
    request: stubSlow.request,
    isEnabled: () => true,
    sleep: async () => {},
  });
  const hSlow = makeHarness(configWithRep(true), {
    reputationLookup: async (handles) => {
      const map = await clientSlow.lookupPublic(handles.map((id) => ({ type: "citizen", id })));
      const out = {};
      for (const [key, entry] of map) {
        const id = String((entry && entry.target && entry.target.id) || "").toLowerCase();
        if (id) out[id] = entry;
      }
      return out;
    },
  });
  const slowTags = [tag("SynthPilotA")];
  // The first paint would already have happened without reputation; the redraw
  // timer re-fetches and repaints when the slow entry arrives.
  hSlow.ctx.scheduleReputationRedraw(slowTags);
  assert.strictEqual(hSlow.timers.length, 1, "one bounded repaint timer is queued");
  assert.ok(hSlow.timers[0].ms <= 5000, "the repaint is bounded (waits at most a few seconds)");
  return hSlow.timers[0].fn().then(() => {
    assert.ok(hSlow.hudCalls.length >= 1, "the repaint sends a second updateHud");
    const payload = hSlow.hudCalls[hSlow.hudCalls.length - 1];
    assert.ok(!("brief" in payload.tags[0]) && !("reputation" in payload.tags[0]),
      "the repaint payload strips the raw records");
  });
}).then(() => {
  // A 404 API: the client resolves unavailable, nothing is drawn, no break.
  const stub404 = makeStubServer("404");
  const client404 = createReputationClient({
    request: stub404.request,
    isEnabled: () => true,
    sleep: async () => {},
  });
  const h404 = makeHarness(configWithRep(true), {
    reputationLookup: async (handles) => {
      const map = await client404.lookupPublic(handles.map((id) => ({ type: "citizen", id })));
      const out = {};
      for (const [key, entry] of map) {
        const id = String((entry && entry.target && entry.target.id) || "").toLowerCase();
        if (id) out[id] = entry;
      }
      return out;
    },
  });
  const t404 = [tag("SynthPilotA")];
  return h404.ctx.fetchReputationForPass(t404).then(() => {
    // fetchReputationForPass only attaches "available" entries, so a 404
    // leaves the tag without reputation and the builder draws nothing new.
    assert.ok(!t404[0].reputation, "a 404 leaves no reputation on the tag");
    const lines = h404.ctx.infoLinesForTag(t404[0]);
    assert.ok(!lines.some((l) => l.kind === "repScore" || l.kind === "repQuorum"),
      "a 404 draws no reputation lines");
    const stage = stubStage();
    NameTags.render(stage, { tags: [{ ...t404[0], info: lines }] }, h404.ctx.state.overlayConfig, HOST);
    assert.ok(!stage.layer.innerHTML.includes("hud-names-rep"),
      "a 404 draws no reputation markup and never breaks the tag");
    assert.ok(stage.layer.innerHTML.includes("SynthPilotA"), "the name tag still draws");
  });
}).then(() => {
  // ─── 4. config-mode sample tags show the fixture reputation look ───
  // (OPT-138-17 sample-tag fixtures: users see the look while arranging.)
  assert.ok(NameTagSamples.SAMPLE_HANDLES.includes("SynthPilotA")
    && NameTagSamples.SAMPLE_HANDLES.includes("SynthPilotB"),
    "the fixtures are the fictional SynthPilotA/B pilots");
  const samples = NameTagSamples.sampleTags();
  assert.strictEqual(samples.length, 2, "two sample tags");
  const kindsA = samples[0].info.map((l) => l.kind);
  assert.ok(kindsA.includes("repScore") && kindsA.includes("repConfidence"),
    "SynthPilotA sample shows score + confidence");
  assert.ok(kindsA.includes("conductTag") && kindsA.includes("playstyleTag"),
    "SynthPilotA sample shows both chip kinds");
  const kindsB = samples[1].info.map((l) => l.kind);
  assert.ok(kindsB.includes("repQuorum") && !kindsB.includes("repScore"),
    "SynthPilotB sample is below quorum: placeholder, never a number");
  // The sample model normalizes cleanly through the shared model.
  const sampleCfg = OverlayConfig.normalize(NameTagSamples.sampleConfig());
  assert.strictEqual(sampleCfg.communityReputation.enabled, true, "the sample model turns the feature on");
  // Config-mode wiring: samples only in config mode with no live payload.
  assert.ok(ingameHudJs.includes("state.editor && !state.tagsActive && NameTagSamples"),
    "config mode with no live payload draws the samples");
  assert.ok(ingameHudJs.includes("state.tagsActive = true"),
    "a live payload permanently replaces the samples");
  assert.ok(ingameHudHtml.includes('name-tag-samples.js?v='),
    "the samples module is script-tagged in the overlay");
  // The rendered sample markup carries the SC-native reputation look.
  const sampleStage = stubStage();
  const sampleDrawn = NameTags.render(sampleStage,
    { tags: samples.map((t) => ({ ...t, info: t.info })) }, sampleCfg, HOST);
  assert.strictEqual(sampleDrawn, 2, "both sample tags draw");
  const sampleHtml = sampleStage.layer.innerHTML;
  assert.ok(sampleHtml.includes("SynthPilotA") && sampleHtml.includes("SynthPilotB"),
    "both fictional names draw in config mode");
  assert.ok(sampleHtml.includes("hud-names-rep-score") && sampleHtml.includes("hud-names-rep-confidence"),
    "the sample shows the score + confidence markup");
  assert.ok(sampleHtml.includes("hud-names-chip-conduct") && sampleHtml.includes("hud-names-chip-playstyle"),
    "the sample shows both chip kinds");
  assert.ok(sampleHtml.includes("Not enough ratings yet"),
    "the below-quorum sample shows the placeholder");
}).then(() => {
  console.log("REP-139-35 reputation name-tag render tests passed");
  console.log("# done test_reputation_name_tags.js");
}).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
