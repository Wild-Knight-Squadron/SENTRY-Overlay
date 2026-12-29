// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 OPT-138-17 (t1089): config mode draws sample name tags so the
// user sees what their name-reader settings will look like. Acceptance
// tests for the ticket:
// - config mode on adds 4 sample tags; off removes them; play mode has none
// (the renderer wiring in ingame-hud.js: paintSamples empties the layer
// outside config mode).
// - a model change (anchor of party from top to right) changes that
// sample's layout output (live re-layout on overlayConfig:changed).
// - a disabled type's sample is dimmed (is-off + the note "off").
// - Source test: sample data is not passed to any fetch, postJson or IPC
// call (name-tag-samples.js only builds strings).
// No player data: SynthPilot* handles and SYNTH* orgs only.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const NameTagSamples = require("../src/renderer/name-tag-samples.js");
const NameTags = require("../src/renderer/name-tags.js");
const NameTagInfo = require("../src/renderer/name-tag-info.js");
const OverlayConfig = require("../src/main/overlay-config.js");

const { paintSamples, sampleLines, SAMPLE_TYPES, SAMPLE_POSITIONS, SAMPLE_NAMES, OFF_NOTE } = NameTagSamples;

const root = path.join(__dirname, "..");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const ingameHudHtml = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.html"), "utf8");
const samplesJs = fs.readFileSync(path.join(root, "src/renderer/name-tag-samples.js"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");

const HOST = { width: 1920, height: 1080 };

function stubStage() {
  const layer = { id: "hud-names-samples", className: "hud-names-samples", innerHTML: "", style: {} };
  return {
    layer,
    querySelector(sel) {
      return sel === "#hud-names-samples" ? layer : null;
    },
    createElement() { return layer; },
    appendChild() { return layer; },
  };
}

function cfg(extra) {
  return OverlayConfig.normalize({
    nameReader: {
      enabled: true,
      types: {
        globalChat: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
        party: { enabled: true, fields: ["mainOrg", "intelTags"], anchor: "top", layout: "stacked", gapPx: 4 },
        target: { enabled: true, fields: ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"], anchor: "right", layout: "stacked", gapPx: 4 },
        nearby: Object.assign({ enabled: false, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 }, extra && extra.nearby || {}),
      },
    },
  });
}

// The browser wiring: paintSamples uses root.NameTags.layoutTag. Tests run
// under Node, so provide the global the same way the browser does.
globalThis.NameTags = NameTags;

// Extract one sample tag's HTML from the layer output: from its opening
// div up to the next sample tag's opening div, the caption, or the end.
// (Inner divs of the tag itself must not cut the slice short.)
function sampleHtml(html, typeId) {
  const marker = `data-sample-type="${typeId}"`;
  const markerAt = html.indexOf(marker);
  assert.ok(markerAt >= 0, `${typeId} sample exists`);
  const start = html.lastIndexOf('<div', markerAt);
  assert.ok(start >= 0, `${typeId} sample has an opening div`);
  let end = html.length;
  for (const stop of ['<div class="hud-names-tag', '<div class="hud-names-sample-caption']) {
    const at = html.indexOf(stop, start + 1);
    if (at >= 0 && at < end) end = at;
  }
  return html.slice(start, end).replace(/\s*$/, "");
}

// ─── 4 sample tags, one per type, at fixed positions ───

{
  const stage = stubStage();
  const drawn = paintSamples(stage, cfg(), HOST, NameTagInfo.buildInfo);
  assert.strictEqual(drawn, 4, "config mode draws four sample tags");
  assert.deepStrictEqual(SAMPLE_TYPES, ["globalChat", "party", "target", "nearby"], "one sample per detection type");
  for (const typeId of SAMPLE_TYPES) {
    assert.ok(stage.layer.innerHTML.includes(`data-sample-type="${typeId}"`), `${typeId} sample is drawn`);
    assert.ok(stage.layer.innerHTML.includes(SAMPLE_NAMES[typeId]), `${SAMPLE_NAMES[typeId]} is drawn`);
  }
  assert.ok(stage.layer.innerHTML.includes("Sample names"), "the sample group carries its caption");
  assert.ok(stage.layer.innerHTML.includes("hud-names-sample"), "samples use the sample class");
}

{
  // Fixed positions: left third (x 0.18-0.3), y spread 0.25..0.6.
  for (const typeId of SAMPLE_TYPES) {
    const pos = SAMPLE_POSITIONS[typeId];
    assert.ok(pos.x >= 0.18 && pos.x <= 0.3, `${typeId} sample x is in the left third`);
    assert.ok(pos.y >= 0.25 && pos.y <= 0.6, `${typeId} sample y is in the spread`);
  }
}

{
  // Fictional info for every field: SYNTHORG, SYNTHAUX1/2, watch/trader,
  // Rep 72, Trading, Exploration.
  const lines = sampleLines("target", NameTagInfo.buildInfo, ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"]);
  const texts = lines.map((l) => l.text);
  assert.ok(texts.includes("SYNTHORG"), "main org SYNTHORG");
  assert.ok(texts.includes("SYNTHAUX1"), "aux org SYNTHAUX1");
  assert.ok(texts.includes("SYNTHAUX2"), "aux org SYNTHAUX2");
  assert.ok(texts.includes("watch"), "intel tag watch");
  assert.ok(texts.includes("trader"), "intel tag trader");
  assert.ok(texts.includes("Rep 72"), "reputation 72");
  assert.ok(texts.some((t) => /: Trading$/.test(t)), "activity Trading, attributed to its org");
  assert.ok(texts.some((t) => /: Exploration$/.test(t)), "activity Exploration, attributed to its org");
  // Field order follows the configured fields.
  const fields = lines.map((l) => l.field);
  assert.deepStrictEqual(fields, fields.slice().sort((a, b) => fields.indexOf(a) - fields.indexOf(b)), "lines keep the field order");
}

// ─── a model change changes that sample's layout output ───

{
  const before = cfg();
  const after = cfg();
  after.nameReader.types.party.anchor = "right";
  const stageBefore = stubStage();
  const stageAfter = stubStage();
  paintSamples(stageBefore, before, HOST, NameTagInfo.buildInfo);
  paintSamples(stageAfter, after, HOST, NameTagInfo.buildInfo);
  assert.notStrictEqual(
    sampleHtml(stageBefore.layer.innerHTML, "party").match(/style="[^"]*"/)[0],
    sampleHtml(stageAfter.layer.innerHTML, "party").match(/style="[^"]*"/)[0],
    "changing the party anchor changes the party sample's position");
  // And the layout output itself really moved (top anchor vs right anchor).
  const topOut = NameTags.layoutTag({ tag: { display: "SynthPilotB", x: SAMPLE_POSITIONS.party.x, y: SAMPLE_POSITIONS.party.y }, cfg: before.nameReader.types.party, host: HOST, lines: [] });
  const rightOut = NameTags.layoutTag({ tag: { display: "SynthPilotB", x: SAMPLE_POSITIONS.party.x, y: SAMPLE_POSITIONS.party.y }, cfg: after.nameReader.types.party, host: HOST, lines: [] });
  assert.notStrictEqual(topOut.top, rightOut.top, "anchor top vs right places the name at different heights");
  assert.notStrictEqual(topOut.left, rightOut.left, "anchor top vs right places the name at different x");
}

{
  // Field-order change moves the sample's info lines (live re-render path).
  const before = cfg();
  const after = cfg();
  after.nameReader.types.target.fields = ["reputation", "mainOrg"];
  const stageBefore = stubStage();
  const stageAfter = stubStage();
  paintSamples(stageBefore, before, HOST, NameTagInfo.buildInfo);
  paintSamples(stageAfter, after, HOST, NameTagInfo.buildInfo);
  const beforeTarget = sampleHtml(stageBefore.layer.innerHTML, "target");
  const afterTarget = sampleHtml(stageAfter.layer.innerHTML, "target");
  assert.ok(beforeTarget.indexOf("data-field=\"mainOrg\"") < beforeTarget.indexOf("data-field=\"reputation\""), "before: mainOrg first");
  assert.ok(afterTarget.indexOf("data-field=\"reputation\"") < afterTarget.indexOf("data-field=\"mainOrg\""), "after: reputation first");
  assert.notStrictEqual(beforeTarget, afterTarget, "the field change changes the sample output");
}

// ─── a disabled type's sample is dimmed with the note "off" ───

{
  const stage = stubStage();
  paintSamples(stage, cfg(), HOST, NameTagInfo.buildInfo); // nearby disabled by default
  assert.ok(stage.layer.innerHTML.includes("is-off"), "a disabled type's sample is dimmed (is-off)");
  assert.ok(stage.layer.innerHTML.includes(OFF_NOTE), `a disabled type's sample carries the note "${OFF_NOTE}"`);
  // The enabled samples are NOT dimmed.
  const target = sampleHtml(stage.layer.innerHTML, "target");
  assert.ok(!target.includes("is-off"), "an enabled type's sample is not dimmed");
  assert.ok(!target.includes(OFF_NOTE), "an enabled type's sample has no off note");
}

{
  // Master name-reader switch off: every sample dimmed.
  const off = OverlayConfig.normalize({ nameReader: { enabled: false, types: cfg().nameReader.types } });
  const stage = stubStage();
  paintSamples(stage, off, HOST, NameTagInfo.buildInfo);
  for (const typeId of SAMPLE_TYPES) {
    const html = sampleHtml(stage.layer.innerHTML, typeId);
    assert.ok(html.includes("is-off"), `master off: ${typeId} sample is dimmed`);
  }
}

{
  // A missing/garbage config never throws and still draws the samples.
  const stage = stubStage();
  assert.strictEqual(paintSamples(stage, null, HOST, NameTagInfo.buildInfo), 4, "missing config still draws 4 samples");
  assert.strictEqual(paintSamples(stubStage(), { junk: true }, HOST, null), 4, "a missing builder still draws the samples");
  assert.strictEqual(paintSamples(null, cfg(), HOST, NameTagInfo.buildInfo), 0, "no stage draws nothing");
}

// ─── renderer wiring: config mode draws, play mode has none ───

{
  assert.ok(ingameHudJs.includes("paintSamples()"), "the overlay renderer paints the samples");
  assert.ok(ingameHudJs.includes("NameTagSamples.paintSamples"), "it uses the sample module");
  // Play mode empties the layer: no sample exists in the DOM during play.
  const fnStart = ingameHudJs.indexOf("function paintSamples()");
  assert.ok(fnStart >= 0, "paintSamples exists in ingame-hud.js");
  const fnBlock = ingameHudJs.slice(fnStart, ingameHudJs.indexOf("\n}", fnStart));
  assert.ok(fnBlock.includes("!state.editor"), "paintSamples checks the config-mode flag");
  assert.ok(fnBlock.includes('layer.innerHTML = ""'), "outside config mode the sample layer is emptied");
  // Config changes re-render: the onOverlayConfig subscription calls render()
  // (which paints the samples) - already true from OPT-138-15.
  assert.ok(ingameHudJs.includes("native.onOverlayConfig"), "the overlay subscribes to overlayConfig:changed");
  // The page loads the modules the wiring needs.
  assert.ok(ingameHudHtml.includes("name-tag-samples.js"), "the overlay page loads name-tag-samples.js");
  assert.ok(ingameHudHtml.includes("name-tag-info.js"), "the overlay page loads name-tag-info.js");
  assert.ok(ingameHudHtml.indexOf("name-tag-info.js") < ingameHudHtml.indexOf("name-tag-samples.js"),
    "name-tag-info.js loads before name-tag-samples.js");
  assert.ok(ingameHudHtml.indexOf("name-tag-samples.js") < ingameHudHtml.indexOf("ingame-hud.js"),
    "name-tag-samples.js loads before ingame-hud.js");
}

// ─── source test: sample data never leaves the renderer ───

{
  // name-tag-samples.js only builds strings: no fetch, postJson, ipc, send,
  // invoke, require of a network module, or storage call. Comments are
  // stripped first (the header doc mentions the banned words to say what
  // the module never does).
  const code = samplesJs.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.ok(!/fetch\s*\(/.test(code), "the sample module never calls fetch");
  assert.ok(!/postJson/.test(code), "the sample module never calls postJson");
  assert.ok(!/\bipc\b|ipcRenderer|ipcMain/.test(code), "the sample module never touches IPC");
  assert.ok(!/\.(send|invoke|postMessage)\s*\(/.test(code), "the sample module never sends messages");
  assert.ok(!/localStorage|sessionStorage|setItem/.test(code), "the sample module never stores anything");
  assert.ok(!/require\(/.test(code), "the sample module requires nothing");
  // The renderer never puts sample data on the wire either: the only
  // producer of the tags payload (hud:update / hud:tags) is the reader,
  // which builds it from real tags (app.js), and nothing in ingame-hud.js
  // sends state.tags anywhere.
  assert.ok(!/hud:tags/.test(ingameHudJs), "the overlay renderer never sends the tag payload");
  assert.ok(!/fetch|postJson|SentryApi\.(post|globalFeed)\s*\(\s*[^)]*SAMPLE/.test(ingameHudJs),
    "sample data is never passed to a network call in the overlay renderer");
}

// ─── CSS: samples never capture the mouse; the off note is visible ───

{
  assert.ok(css.includes(".hud-names-samples"), "the sample layer style exists");
  const layerRule = css.slice(css.indexOf(".hud-names-samples"), css.indexOf(".hud-names-samples") + 300);
  assert.ok(/pointer-events:\s*none/.test(layerRule), "the sample layer is pointer-events: none");
  const offRule = css.slice(css.indexOf(".hud-names-sample.is-off"), css.indexOf(".hud-names-sample.is-off") + 200);
  assert.ok(/opacity/.test(offRule), "the dimmed sample style exists");
  assert.ok(css.includes(".hud-names-sample-caption"), "the caption style exists");
}

console.log("OPT-138-17 sample name tags tests passed");
console.log("# done test_sample_name_tags.js");
