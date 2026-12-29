// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 OPT-138-15 (t1087): name tags are drawn inside the in-game
// overlay window by src/renderer/name-tags.js, using the per-type
// settings from the shared overlay-config model, at the detected name
// position. This file is the acceptance test for the ticket:
// - layoutTag table tests (fictional tags): every anchor places the block
// on the right side except top/bottom; stacked vs inline; gap respected;
// clamped at the host edges; fields order respected.
// - render skip rules: master off, type off, tag.tag === false draw
// nothing; a type with no fields or no info draws only the name.
// - Source tests: the hud:update handler forwards to the game overlay
// window; createHudWindow / hud.html / hud.js are gone (retired).
// - CSS: name tag elements are pointer-events: none.
// No player data, no real names: SynthPilotA/B and SYNTH* orgs only.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const NameTags = require("../src/renderer/name-tags.js");
const OverlayConfig = require("../src/main/overlay-config.js");

const { layoutTag, render } = NameTags;

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const ingameHudHtml = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.html"), "utf8");
const ingameHudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const css = fs.readFileSync(path.join(root, "src/renderer/styles.css"), "utf8");

const HOST = { width: 1920, height: 1080 };

function typeCfg(extra) {
  return Object.assign({ enabled: true, fields: ["mainOrg"], anchor: "right", layout: "stacked", gapPx: 4 }, extra || {});
}

const TAG = {
  handle: "SynthPilotA",
  display: "SynthPilotA",
  x: 0.5,
  y: 0.5,
  type: "target",
  info: [
    { field: "mainOrg", kind: "mainOrg", text: "SYNTHORG", tone: "neutral" },
    { field: "reputation", kind: "reputation", text: "Rep 72", tone: "good" },
  ],
};

// ─── layoutTag: every one of the 8 anchors puts the block on the RIGHT
// side of the name (the anchor only places the name around the detected
// point; the info block is always right of it). ───

{
  const anchors = ["top", "bottom", "left", "right", "topLeft", "topRight", "bottomLeft", "bottomRight"];
  for (const anchor of anchors) {
    const out = layoutTag({ tag: TAG, type: "target", cfg: typeCfg({ anchor }), host: HOST, lines: TAG.info });
    assert.ok(out.blockLeft > out.left, `anchor ${anchor} puts the block right of the name`);
    assert.strictEqual(out.blockLeft - (out.left + out.nameWidth), 4, `anchor ${anchor} keeps the gap`);
    assert.strictEqual(out.anchor, anchor, `anchor ${anchor} is echoed`);
  }
  // The anchor does move the name box itself: bottom anchors sit below the
  // detected point, top anchors above.
  const topOut = layoutTag({ tag: TAG, type: "target", cfg: typeCfg({ anchor: "top" }), host: HOST, lines: TAG.info });
  const bottomOut = layoutTag({ tag: TAG, type: "target", cfg: typeCfg({ anchor: "bottom" }), host: HOST, lines: TAG.info });
  const px = Math.round(TAG.x * HOST.width);
  const py = Math.round(TAG.y * HOST.height);
  assert.ok(topOut.top + topOut.nameHeight <= py, "anchor top places the name above the point");
  assert.ok(bottomOut.top >= py, "anchor bottom places the name below the point");
}

// ─── stacked vs inline, gap respected, fields order respected ───

{
  const stacked = layoutTag({ tag: TAG, type: "target", cfg: typeCfg({ layout: "stacked", gapPx: 8 }), host: HOST, lines: TAG.info });
  assert.strictEqual(stacked.layout, "stacked");
  assert.deepStrictEqual(stacked.lines.map((l) => l.text), ["SYNTHORG", "Rep 72"], "stacked keeps one line per field entry");
  assert.strictEqual(stacked.blockLeft - (stacked.left + stacked.nameWidth), 8, "gapPx is the distance between name and block");

  const inline = layoutTag({ tag: TAG, type: "target", cfg: typeCfg({ layout: "inline", gapPx: 0 }), host: HOST, lines: TAG.info });
  assert.strictEqual(inline.layout, "inline");
  assert.deepStrictEqual(inline.lines.map((l) => l.text), ["SYNTHORG · Rep 72"], "inline joins the lines with a middle dot");
  assert.strictEqual(inline.blockLeft - (inline.left + inline.nameWidth), 0, "gap 0 puts the block flush against the name");
}

// ─── fields order is respected (lines come in buildInfo order) ───

{
  const lines = [
    { field: "reputation", kind: "reputation", text: "Rep 80", tone: "good" },
    { field: "mainOrg", kind: "mainOrg", text: "SYNTHORG", tone: "neutral" },
  ];
  const out = layoutTag({ tag: TAG, type: "target", cfg: typeCfg({ fields: ["reputation", "mainOrg"] }), host: HOST, lines });
  assert.deepStrictEqual(out.lines.map((l) => l.field), ["reputation", "mainOrg"], "the caller's order (the configured field order) is kept");
}

// ─── clamped at the host edges ───

{
  // Name at the far right edge: the name box and the block stay inside.
  // The block falls back to the left of the name when the right side has
  // no room; it is still inside the host.
  const edgeTag = { handle: "SynthPilotB", display: "SynthPilotB", x: 0.999, y: 0.5, info: TAG.info };
  const out = layoutTag({ tag: edgeTag, type: "party", cfg: typeCfg({ anchor: "right", gapPx: 4 }), host: HOST, lines: edgeTag.info });
  assert.ok(out.left >= 4 && out.left + out.nameWidth <= HOST.width - 4, "name box clamped horizontally");
  assert.ok(out.blockLeft >= 4, "block clamped at the left edge");
  assert.ok(out.blockLeft + out.blockLineWidth <= HOST.width - 4, "block stays inside the host (right or left fallback)");

  // Name near the top edge: the name box stays inside the host.
  const topTag = { handle: "SynthPilotA", display: "SynthPilotA", x: 0.5, y: 0.001, info: TAG.info };
  const topOut = layoutTag({ tag: topTag, type: "target", cfg: typeCfg({ anchor: "top" }), host: HOST, lines: topTag.info });
  assert.ok(topOut.top >= 4, "the name box stays inside the host at the top edge");
  assert.ok(topOut.blockTop >= 4, "the block stays inside the host at the top edge");

  // Name near the bottom edge: same.
  const bottomTag = { handle: "SynthPilotA", display: "SynthPilotA", x: 0.5, y: 0.999, info: TAG.info };
  const flip = layoutTag({ tag: bottomTag, type: "target", cfg: typeCfg({ anchor: "bottom" }), host: HOST, lines: bottomTag.info });
  assert.ok(flip.top + flip.nameHeight <= HOST.height - 4, "the name box stays inside the host at the bottom edge");
  assert.ok(flip.blockTop + flip.blockLineHeight * flip.lines.length <= HOST.height - 4,
    "the block stays inside the host at the bottom edge");
}

// ─── render skip rules ───

function stubStage() {
  const layer = { id: "hud-names", className: "hud-names", innerHTML: "", style: {} };
  return {
    layer,
    querySelector(sel) {
      return sel === "#hud-names" ? layer : null;
    },
    createElement() { return layer; },
    appendChild() { return layer; },
  };
}

const CONFIG_ON = OverlayConfig.normalize({
  nameReader: {
    enabled: true,
    types: {
      target: typeCfg(),
      party: typeCfg(),
      globalChat: typeCfg(),
      nearby: typeCfg({ enabled: false }),
    },
  },
});

{
  // Master off draws nothing.
  const off = OverlayConfig.normalize({ nameReader: { enabled: false, types: CONFIG_ON.nameReader.types } });
  const stage = stubStage();
  const drawn = render(stage, { tags: [TAG] }, off, HOST);
  assert.strictEqual(drawn, 0, "master off draws nothing");
  assert.strictEqual(stage.layer.innerHTML, "", "master off leaves the layer empty");
}
{
  // Type off draws nothing (nearby is disabled in CONFIG_ON).
  const stage = stubStage();
  const drawn = render(stage, { tags: [{ ...TAG, type: "nearby" }] }, CONFIG_ON, HOST);
  assert.strictEqual(drawn, 0, "a disabled type draws nothing");
  assert.strictEqual(stage.layer.innerHTML, "");
}
{
  // tag.tag === false draws nothing.
  const stage = stubStage();
  const drawn = render(stage, { tags: [{ ...TAG, tag: false }] }, CONFIG_ON, HOST);
  assert.strictEqual(drawn, 0, "tag:false draws nothing");
  assert.strictEqual(stage.layer.innerHTML, "");
}
{
  // A type with no fields (empty info) draws only the name.
  const stage = stubStage();
  const drawn = render(stage, { tags: [{ ...TAG, info: [] }] }, CONFIG_ON, HOST);
  assert.strictEqual(drawn, 1, "a name-only tag still draws");
  assert.ok(stage.layer.innerHTML.includes("SynthPilotA"), "the name is drawn");
  assert.ok(!stage.layer.innerHTML.includes("hud-names-info"), "no info block without lines");
}
{
  // A drawn tag carries the name and its info lines.
  const stage = stubStage();
  const drawn = render(stage, { tags: [TAG] }, CONFIG_ON, HOST);
  assert.strictEqual(drawn, 1);
  assert.ok(stage.layer.innerHTML.includes("SYNTHORG"), "the info line is drawn");
  assert.ok(stage.layer.innerHTML.includes("Rep 72"), "the second info line is drawn");
  assert.ok(!/<script/i.test(stage.layer.innerHTML), "no script injection through tag text");
}
{
  // Odd payload/config never throws and draws nothing.
  const stage = stubStage();
  assert.strictEqual(render(null, { tags: [TAG] }, CONFIG_ON, HOST), 0);
  assert.strictEqual(render(stage, null, CONFIG_ON, HOST), 0);
  assert.strictEqual(render(stage, { tags: [null, 5, "junk"] }, CONFIG_ON, HOST), 0);
  assert.strictEqual(render(stage, { tags: [TAG] }, null, HOST), 0, "missing config draws nothing");
  assert.strictEqual(render(stage, { tags: [{ ...TAG, type: "unknownType" }] }, CONFIG_ON, HOST), 0,
    "an unknown type is treated as disabled (typeConfig default)");
}

// ─── source tests: hud:update forwards to the game overlay window ───

{
  const start = mainJs.indexOf('ipcMain.handle("hud:update"');
  assert.ok(start >= 0, "hud:update handler exists");
  const end = mainJs.indexOf("\n  ipcMain.handle(", start + 10);
  const block = mainJs.slice(start, end === -1 ? undefined : end);
  assert.ok(block.includes("gameHudWindow"), "hud:update forwards to the game overlay window");
  assert.ok(block.includes('"hud:tags"'), "hud:update sends the hud:tags channel");
  assert.ok(!block.includes("hudWindow"), "hud:update no longer targets the retired full-screen window");
}

// ─── source tests: the old full-screen name-tag window is retired ───

{
  assert.ok(!mainJs.includes("createHudWindow"), "createHudWindow is retired");
  assert.ok(!mainJs.includes("destroyHud("), "destroyHud is retired");
  assert.ok(!mainJs.includes('"hud.html"'), "main.js no longer loads hud.html");
  assert.ok(!fs.existsSync(path.join(root, "src/renderer/hud.html")), "hud.html is deleted");
  assert.ok(!fs.existsSync(path.join(root, "src/renderer/hud.js")), "hud.js is deleted");
  // hud:set-enabled keeps its contacts auto-open behavior only.
  const start = mainJs.indexOf('ipcMain.handle("hud:set-enabled"');
  assert.ok(start >= 0, "hud:set-enabled handler still exists");
  const block = mainJs.slice(start, start + 800);
  assert.ok(block.includes("createContactsWindow"), "hud:set-enabled still auto-opens Contacts");
  assert.ok(!block.includes("createHudWindow"), "hud:set-enabled no longer creates the old window");
}

// ─── overlay renderer wiring: ingame-hud.js listens for hud:tags ───

{
  assert.ok(ingameHudJs.includes("native.onHudTags"), "the overlay renderer subscribes to hud:tags");
  assert.ok(ingameHudJs.includes("NameTags.render"), "the overlay renderer draws tags with name-tags.js");
  assert.ok(ingameHudHtml.includes('id="hud-stage"'), "the overlay page keeps #hud-stage");
}

// ─── reader wiring: the info builder runs on the reader side ───

{
  const appJs = fs.readFileSync(path.join(root, "src/renderer/app.js"), "utf8");
  assert.ok(appJs.includes("NameTagInfo.buildInfo"), "app.js builds the info lines with name-tag-info.js");
  assert.ok(appJs.includes("infoLinesForTag"), "app.js has the per-tag info builder");
  assert.ok(appJs.includes("typeConfigFor"), "app.js reads the per-type fields from the shared model");
  // The raw brief/intel/org records never leave the reader: the payload sends
  // only the built lines. SPLIT-07G (): the pass that strips them lives
  // in hud-lookup-pipeline.js now.
  const pipeJs = fs.readFileSync(path.join(root, "src/renderer/hud-lookup-pipeline.js"), "utf8");
  assert.ok(/const \{ brief, intel, orgRecords, reputation, \.\.\.rest \} = tag;/.test(pipeJs), "the reader strips the raw records from the payload");
  // REP-139-35: the reputation records are stripped the same way on the
  // reputation redraw side (never sent raw to the overlay).
  assert.ok(/const \{ brief, intel, orgRecords, reputation, \.\.\.rest \} = tag;/.test(appJs), "the reputation redraw strips the reputation records too");
  for (const html of ["reader.html", "index.html"]) {
    const text = fs.readFileSync(path.join(root, "src/renderer", html), "utf8");
    assert.ok(text.includes("name-tag-info.js"), `${html} must load name-tag-info.js`);
    assert.ok(text.indexOf("name-tag-info.js") < text.indexOf("app.js"),
      `${html} must load name-tag-info.js before app.js`);
  }
}

// ─── infoLinesForTag behavior (vm-sliced from app.js, fictional data) ───

{
  const vm = require("vm");
  const NameTagInfo = require("../src/renderer/name-tag-info.js");
  const appJs = fs.readFileSync(path.join(root, "src/renderer/app.js"), "utf8");
  // SPLIT-07G (): applyHudPassInner moved to hud-lookup-pipeline.js;
  // the reader helpers stay in app.js, so the slice ends at the redraw state.
  const start = appJs.indexOf("function typeConfigFor(");
  const end = appJs.indexOf("let hudAuthGen = 0;");
  assert.ok(start >= 0 && end > start, "the reader helpers are sliceable");
  const block = appJs.slice(start, end);
  const ctx = {
    state: {
      overlayConfig: OverlayConfig.normalize({
        nameReader: {
          enabled: true,
          types: {
            target: { enabled: true, fields: ["reputation", "mainOrg"], anchor: "right", layout: "stacked", gapPx: 4 },
          },
        },
      }),
    },
    NameTagInfo,
  };
  vm.createContext(ctx);
  vm.runInContext(`${block}\nthis.typeConfigFor = typeConfigFor; this.infoLinesForTag = infoLinesForTag;`, ctx);
  // Field order follows the shared model (reputation first here).
  const lines = ctx.infoLinesForTag({
    type: "target",
    brief: { memberships: [{ organization_sid: "SYNTHORG", is_main: true, visibility: "visible" }] },
    intel: { summary: { own_reputation: 72 } },
  });
  assert.deepStrictEqual(lines.map((l) => l.field), ["reputation", "mainOrg"],
    "the info lines follow the per-type field order");
  assert.strictEqual(lines[0].text, "Rep 72");
  assert.strictEqual(lines[1].text, "SYNTHORG");
  // Unknown type: disabled default, mainOrg only (never undefined).
  const unknown = ctx.infoLinesForTag({
    type: "unknownType",
    brief: { memberships: [{ organization_sid: "SYNTHORG", is_main: true }] },
    intel: { summary: { own_reputation: 72 } },
  });
  assert.deepStrictEqual(unknown.map((l) => l.field), ["mainOrg"],
    "an unknown type falls back to the disabled default fields");
  // Missing model: no fields, no lines, never throws.
  ctx.state.overlayConfig = null;
  assert.deepStrictEqual(ctx.infoLinesForTag({ type: "target", brief: null, intel: null }).map((l) => l.field), [],
    "a missing model yields no lines");
  assert.strictEqual(ctx.infoLinesForTag(null).length, 0, "a junk tag yields no lines");
}

// ─── CSS: name tags are never interactive ───

{
  assert.ok(css.includes(".hud-names"), "the name-tag layer style exists");
  assert.ok(css.includes(".hud-names-tag"), "the name-tag element style exists");
  const layerRule = css.slice(css.indexOf(".hud-names"), css.indexOf(".hud-names") + 400);
  assert.ok(/pointer-events:\s*none/.test(layerRule), "the name-tag layer is pointer-events: none");
  const tagRule = css.slice(css.indexOf(".hud-names-tag"), css.indexOf(".hud-names-tag") + 500);
  assert.ok(/pointer-events:\s*none/.test(tagRule), "name tags are pointer-events: none in every mode");
}

console.log("OPT-138-15 name tags overlay tests passed");
console.log("# done test_name_tags_overlay.js");
