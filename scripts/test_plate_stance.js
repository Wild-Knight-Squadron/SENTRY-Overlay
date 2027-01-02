// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// SENTRY-Overlay-Source (porting SENTRY-HUD-Source): name tag stance
// from nameplate colours.
// - plate-color.js: the sampled plate text colour (samplePlateColour) and the
// red/green/white -> hostile/ally/neutral map (stanceForColour); unknown or
// ambiguous colours give no stance. The module loads BOTH ways: browser
// global IrisPlateColor and Node module.exports (no require() in ocr.js).
// - ocr.js seams: the IRIS reply adapter takes the captured RGB24 frame
// (opts.frameBytes) and samples each plate box; the confirmed-tag loop
// keeps the last readable colour per confirmed handle (plateColourLookup)
// and derives t.plateStance; the reader stop clears the lookup; the
// browser-global wiring is present in reader.html/index.html.
// - name-tag-info.js: the "stance" info field reads tag.plateStance and
// skips unknown values.
// - name-tags.js: the off-by-default per-type stanceMarker option draws the
// marker only with a valid observed stance, reusing the Overlay tones.
// - name-tags.css: the marker classes exist with the Overlay tone colours.
// - overlay-config.js / overlay-config-panel.js: the stance field and the
// stanceMarker option are in the model and the picker, off by default.
// - contact-views.js: roster rows expose plateStance (local-only seam).
// - contacts.js (main): the observed stance joins an in-memory lookup per
// handle, decorates list() rows, is never persisted to contacts.json, and
// is cleared by clear()/load(); seen() stamps it from {handle, plateStance}.
// - main.js/preload seam: contacts:seen carries plateStance through and a
// contacts:stances IPC + native.recordStances bridge exist for the reader
// stop. (No player data: SynthPilot* only.)
// No player data: SynthPilotA/B and SYNTH* only.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PlateColor = require("../src/renderer/iris-reader/plate-color.js");
const OverlayConfig = require("../src/main/overlay-config.js");
const NameTagInfo = require("../src/renderer/name-tag-info.js");
const NameTags = require("../src/renderer/name-tags.js");
const ContactViews = require("../src/renderer/contact-views.js");
const { createContactBook } = require("../src/main/contacts");

const root = path.join(__dirname, "..");
const ocrSrc = fs.readFileSync(path.join(root, "src", "renderer", "ocr.js"), "utf8");
const readerHtml = fs.readFileSync(path.join(root, "src", "renderer", "reader.html"), "utf8");
const indexHtml = fs.readFileSync(path.join(root, "src", "renderer", "index.html"), "utf8");
const panelSrc = fs.readFileSync(path.join(root, "src", "renderer", "overlay-config-panel.js"), "utf8");
const css = fs.readFileSync(path.join(root, "src", "renderer", "name-tags.css"), "utf8");

// ─── 1. stance map: red/green/white, unknown -> null ───

{
  assert.strictEqual(PlateColor.stanceForColour("red"), "hostile");
  assert.strictEqual(PlateColor.stanceForColour("green"), "ally");
  assert.strictEqual(PlateColor.stanceForColour("white"), "neutral");
  assert.strictEqual(PlateColor.stanceForColour(null), null);
  assert.strictEqual(PlateColor.stanceForColour("blue"), null);
  assert.strictEqual(PlateColor.stanceForColour(""), null);
  assert.strictEqual(PlateColor.stanceForColour(undefined), null);
}

// ─── 2. sampler: a coloured text box in a dark frame is sampled ───

function makeFrame(width, height, fill) {
  const bytes = new Uint8Array(width * height * 3);
  for (let i = 0; i < bytes.length; i += 3) {
    bytes[i] = fill[0]; bytes[i + 1] = fill[1]; bytes[i + 2] = fill[2];
  }
  return bytes;
}

function paintBox(bytes, width, box, colour) {
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const x1 = Math.min(width, Math.round(box.x + box.w));
  const y1 = Math.min(bytes.length / 3 / width, Math.round(box.y + box.h));
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 3;
      bytes[i] = colour[0]; bytes[i + 1] = colour[1]; bytes[i + 2] = colour[2];
    }
  }
}

{
  const W = 200;
  const H = 100;
  const box = { x: 40, y: 40, w: 60, h: 20 };
  const dark = [20, 22, 30];

  // Red text on a dark plate -> "red" -> hostile.
  let frame = makeFrame(W, H, dark);
  paintBox(frame, W, box, [220, 40, 40]);
  assert.strictEqual(PlateColor.samplePlateColour(frame, W, H, box, box.h), "red");
  assert.strictEqual(PlateColor.stanceForColour(PlateColor.samplePlateColour(frame, W, H, box, box.h)), "hostile");

  // Green text -> "green" -> ally.
  frame = makeFrame(W, H, dark);
  paintBox(frame, W, box, [40, 200, 60]);
  assert.strictEqual(PlateColor.stanceForColour(PlateColor.samplePlateColour(frame, W, H, box, box.h)), "ally");

  // White text -> "white" -> neutral.
  frame = makeFrame(W, H, dark);
  paintBox(frame, W, box, [240, 240, 240]);
  assert.strictEqual(PlateColor.stanceForColour(PlateColor.samplePlateColour(frame, W, H, box, box.h)), "neutral");

  // A frame with no ring pixels around the box (box touching every edge)
  // gives unknown -> no stance.
  frame = makeFrame(W, H, dark);
  const edgeBox = { x: 0, y: 0, w: W, h: H };
  const edge = PlateColor.samplePlateColour(frame, W, H, edgeBox, 1);
  assert.strictEqual(edge, null, "a box with no ring gives unknown");
  assert.strictEqual(PlateColor.stanceForColour(edge), null, "unknown gives no stance");

  // Junk inputs never throw and give null.
  assert.strictEqual(PlateColor.samplePlateColour(null, W, H, box, box.h), null);
  assert.strictEqual(PlateColor.samplePlateColour(frame, 0, H, box, box.h), null);
  assert.strictEqual(PlateColor.samplePlateColour(frame, W, H, null, box.h), null);
  assert.strictEqual(PlateColor.samplePlateColour(frame, W, H, { x: 0, y: 0, w: 0, h: 0 }, 0), null);
}

// ─── 3. ocr.js seams (source checks; the reader sandbox pins the rest) ───

{
  assert.ok(!/\brequire\s*\(/.test(ocrSrc), "ocr.js carries no Node require (nodeIntegration false)");
  assert.ok(ocrSrc.includes("IrisPlateColor"), "ocr.js reads the IrisPlateColor browser global");
  assert.ok(ocrSrc.includes("opts.frameBytes"), "the IRIS reply adapter accepts the captured frame");
  assert.ok(ocrSrc.includes("samplePlateColour"), "the reply adapter samples the plate colour");
  assert.ok(ocrSrc.includes("plateColourLookup"), "the reader keeps the per-handle colour lookup");
  assert.ok(ocrSrc.includes("stanceForColour"), "the confirmed-tag loop derives the stance");
  assert.ok(ocrSrc.includes("t.plateStance ="), "confirmed tags carry plateStance");
  // The reader stop clears the lookup.
  const stopIdx = ocrSrc.indexOf("async function stop(opts)");
  assert.ok(stopIdx > 0, "the reader stop function exists");
  const stopBody = ocrSrc.slice(stopIdx, ocrSrc.indexOf("function isRunning()", stopIdx));
  assert.ok(stopBody.includes("plateColourLookup"), "the reader stop clears the plate-colour lookup");
  // The browser globals are loaded before ocr.js in both hosts.
  for (const [name, html] of [["reader.html", readerHtml], ["index.html", indexHtml]]) {
    const plateIdx = html.indexOf("iris-reader/plate-color.js");
    const ocrIdx = html.indexOf('src="ocr.js');
    assert.ok(plateIdx > 0, `${name} loads iris-reader/plate-color.js`);
    assert.ok(ocrIdx > plateIdx, `${name} loads plate-color.js before ocr.js`);
  }
  // plate-color.js is dual-mode (global + module.exports), no require in ocr.js.
  const pcSrc = fs.readFileSync(path.join(root, "src", "renderer", "iris-reader", "plate-color.js"), "utf8");
  assert.ok(pcSrc.includes("globalThis.IrisPlateColor"), "plate-color.js sets the browser global");
  assert.ok(pcSrc.includes("module.exports"), "plate-color.js keeps the Node export");
}

// ─── 4. the stance info field reads tag.plateStance, skips unknown ───

{
  const fields = ["stance"];
  const hostile = NameTagInfo.buildInfo({ plateStance: "hostile", fields });
  assert.strictEqual(hostile.length, 1);
  assert.strictEqual(hostile[0].field, "stance");
  assert.strictEqual(hostile[0].text, "Hostile");

  assert.strictEqual(NameTagInfo.buildInfo({ plateStance: "ally", fields })[0].text, "Ally");
  assert.strictEqual(NameTagInfo.buildInfo({ plateStance: "neutral", fields })[0].text, "Neutral");

  // Unknown / missing / junk stance -> the field is skipped.
  assert.deepStrictEqual(NameTagInfo.buildInfo({ plateStance: null, fields }), []);
  assert.deepStrictEqual(NameTagInfo.buildInfo({ fields }), []);
  assert.deepStrictEqual(NameTagInfo.buildInfo({ plateStance: "blue", fields }), []);
  assert.deepStrictEqual(NameTagInfo.buildInfo({ plateStance: 5, fields }), []);

  // The builder lists the field after the REP-139-34 fields.
  assert.ok(NameTagInfo.FIELD_IDS.includes("stance"));
  assert.ok(NameTagInfo.FIELD_IDS.indexOf("stance") > NameTagInfo.FIELD_IDS.indexOf("communityTags"));
  // The model lists it too, in the same relative order.
  assert.ok(OverlayConfig.FIELD_IDS.includes("stance"));
  assert.ok(OverlayConfig.FIELD_IDS.indexOf("stance") > OverlayConfig.FIELD_IDS.indexOf("communityTags"));
}

// ─── 5. the stance marker: off by default, per-type, valid stance only ───

const HOST = { width: 1920, height: 1080 };
const TAG = { handle: "SynthPilotA", display: "SynthPilotA", x: 0.5, y: 0.5, type: "target" };

function typeCfg(extra) {
  return Object.assign({ enabled: true, fields: ["mainOrg"], anchor: "right", layout: "stacked", gapPx: 4 }, extra || {});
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
const CONFIG_MARKER = OverlayConfig.normalize({
  nameReader: {
    enabled: true,
    types: {
      target: typeCfg({ stanceMarker: true }),
      party: typeCfg(),
      globalChat: typeCfg(),
      nearby: typeCfg({ enabled: false }),
    },
  },
});

function stubStage() {
  const layer = { id: "hud-names", className: "hud-names", innerHTML: "", style: {} };
  return {
    layer,
    querySelector(sel) { return sel === "#hud-names" ? layer : null; },
    createElement() { return layer; },
    appendChild() { return layer; },
  };
}

{
  // The model default: stanceMarker is false for every type.
  for (const typeId of Object.keys(CONFIG_ON.nameReader.types)) {
    assert.strictEqual(CONFIG_ON.nameReader.types[typeId].stanceMarker, false,
      `stanceMarker defaults off for ${typeId}`);
  }
  // The picker carries the option and the stance field.
  assert.ok(panelSrc.includes("stanceMarker"), "the panel exposes the stanceMarker option");
  assert.ok(panelSrc.includes('"stance"'), "the panel lists the stance field");
}

{
  // Marker off (default): no marker even with a stance on the tag.
  const stage = stubStage();
  const drawn = NameTags.render(stage, { tags: [{ ...TAG, plateStance: "hostile" }] }, CONFIG_ON, HOST);
  assert.strictEqual(drawn, 1);
  assert.ok(!stage.layer.innerHTML.includes("hud-names-stance"), "no marker without the option");

  // Marker on + valid stance: the marker draws with the hostile tone.
  const stage2 = stubStage();
  const drawn2 = NameTags.render(stage2, { tags: [{ ...TAG, plateStance: "hostile" }] }, CONFIG_MARKER, HOST);
  assert.strictEqual(drawn2, 1);
  assert.ok(stage2.layer.innerHTML.includes("hud-names-stance"), "the marker draws with the option on");
  assert.ok(stage2.layer.innerHTML.includes("hud-names-stance-hostile"), "the hostile tone class is used");

  // Marker on + no stance / junk stance: no marker.
  for (const stance of [null, undefined, "blue", 7]) {
    const st = stubStage();
    NameTags.render(st, { tags: [{ ...TAG, plateStance: stance }] }, CONFIG_MARKER, HOST);
    assert.ok(!st.layer.innerHTML.includes("hud-names-stance"),
      `no marker for stance ${JSON.stringify(stance)}`);
  }

  // Marker on for party only: a target tag with the same stance gets none.
  const CONFIG_PARTY = OverlayConfig.normalize({
    nameReader: { enabled: true, types: { target: typeCfg(), party: typeCfg({ stanceMarker: true }) } },
  });
  const st = stubStage();
  NameTags.render(st, { tags: [{ ...TAG, plateStance: "ally" }] }, CONFIG_PARTY, HOST);
  assert.ok(!st.layer.innerHTML.includes("hud-names-stance"), "the option is per type");

  // The marker classes are exported and cover the three stances.
  assert.deepStrictEqual(Object.keys(NameTags.STANCE_MARKER_CLASS).sort(), ["ally", "hostile", "neutral"]);
}

// ─── 6. CSS: the marker reuses the Overlay tone colours ───

{
  assert.ok(css.includes(".hud-names .hud-names-stance"), "the marker base class exists");
  assert.ok(css.includes("hud-names-stance-hostile"), "the hostile marker class exists");
  assert.ok(css.includes("hud-names-stance-ally"), "the ally marker class exists");
  assert.ok(css.includes("hud-names-stance-neutral"), "the neutral marker class exists");
  assert.ok(css.includes("pointer-events: none"), "the name-tag layer stays click-through");
}

// ─── 7. roster rows expose plateStance (local-only seam for ) ───

{
  const rows = ContactViews.roster(
    [{ handle: "SynthPilotA", plateStance: "hostile" }, { handle: "SynthPilotB", plateStance: "blue" }, { handle: "SynthPilotC" }],
    ContactViews.defaults(),
  );
  assert.ok(Array.isArray(rows), "roster returns the row list");
  const byHandle = {};
  for (const row of rows) byHandle[String(row.identity || "").toLowerCase()] = row;
  assert.strictEqual(byHandle["synthpilota"].plateStance, "hostile", "a valid stance passes through");
  assert.strictEqual(byHandle["synthpilotb"].plateStance, null, "an unknown stance gives null");
  assert.strictEqual(byHandle["synthpilotc"].plateStance, null, "a missing stance gives null");
}

// ─── 8. main-side: the stance reaches the contact rows, stays local ───

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-plate-stance-"));
  const book = createContactBook({ userData: dir });

  // seen() stamps a valid stance from {handle, plateStance} and it reaches
  // the decorated list() rows (the roster/contact-list seam).
  book.seen([
    { handle: "SynthPilotA", origin: "hud", plateStance: "hostile" },
    { handle: "SynthPilotB", origin: "hud", plateStance: "ally" },
    { handle: "SynthPilotC", origin: "hud" },
  ], 1_000);
  const rows = book.list(0, 1_000);
  const byHandle = {};
  for (const r of rows) byHandle[String(r.handle).toLowerCase()] = r;
  assert.strictEqual(byHandle["synthpilota"].plateStance, "hostile", "a valid stance decorates the row");
  assert.strictEqual(byHandle["synthpilotb"].plateStance, "ally", "ally decorates too");
  assert.strictEqual(byHandle["synthpilotc"].plateStance, null, "no stance stays null");

  // Junk stances never decorate and never throw.
  book.seen([{ handle: "SynthPilotD", origin: "hud", plateStance: "blue" }], 2_000);
  assert.strictEqual(book.list(0, 2_000).find((r) => r.handle === "SynthPilotD").plateStance, null,
    "a junk stance gives null");

  // recordStances() updates and clears the lookup directly.
  book.recordStances([{ handle: "SynthPilotC", plateStance: "neutral" }]);
  assert.strictEqual(book.list(0, 2_000).find((r) => r.handle === "SynthPilotC").plateStance, "neutral",
    "recordStances stamps the row");
  book.recordStances([]);
  assert.strictEqual(book.list(0, 2_000).find((r) => r.handle === "SynthPilotC").plateStance, null,
    "an empty record clears every held stance (reader stop)");

  // The stance is NEVER written to contacts.json: reload from disk and the
  // lookup is empty even though the players persist.
  book.seen([{ handle: "SynthPilotA", origin: "hud", plateStance: "hostile" }], 3_000);
  book.flush();
  const reloaded = createContactBook({ userData: dir });
  const reloadedRows = reloaded.list(0, 3_000);
  assert.ok(reloadedRows.some((r) => r.handle === "SynthPilotA"), "the player persists across reload");
  assert.strictEqual(reloadedRows.find((r) => r.handle === "SynthPilotA").plateStance, null,
    "the stance is not persisted (in-memory only)");
  const raw = JSON.parse(fs.readFileSync(path.join(dir, "contacts.json"), "utf8"));
  assert.ok(!JSON.stringify(raw).includes("plateStance"), "contacts.json carries no plateStance field");

  // clear() drops the lookup too.
  book.recordStances([{ handle: "SynthPilotA", plateStance: "hostile" }]);
  assert.strictEqual(book.list(0, 3_000).find((r) => r.handle === "SynthPilotA").plateStance, "hostile");
  book.clear();
  fs.rmSync(dir, { recursive: true, force: true });
}

// ─── 9. the reader-host / IPC seams for the stance bookkeeping ───

{
  const mainSrc = fs.readFileSync(path.join(root, "src", "main", "main.js"), "utf8");
  const preloadSrc = fs.readFileSync(path.join(root, "src", "main", "preload.js"), "utf8");
  const preloadSharedSrc = fs.readFileSync(path.join(root, "src", "main", "preload-shared.js"), "utf8");
  const appSrc = fs.readFileSync(path.join(root, "src", "renderer", "app.js"), "utf8");

  // contacts:seen carries plateStance through to the book.
  assert.ok(mainSrc.includes('ipcMain.handle("contacts:seen"'), "the contacts:seen handler exists");
  assert.ok(mainSrc.includes("plateStance"), "contacts:seen handles plateStance");
  // A dedicated contacts:stances IPC exists and reaches recordStances.
  assert.ok(mainSrc.includes('ipcMain.handle("contacts:stances"'), "the contacts:stances handler exists");
  assert.ok(mainSrc.includes("contactBook.recordStances"), "contacts:stances reaches recordStances");
  // The stance is NOT forwarded with shared intel (privacy invariant): the
  // forwardIntelEvents payload inside contacts:seen stays handle-only.
  const seenIdx = mainSrc.indexOf('ipcMain.handle("contacts:seen"');
  const seenBody = mainSrc.slice(seenIdx, mainSrc.indexOf('ipcMain.handle("contacts:stances"', seenIdx));
  const fwdIdx = seenBody.indexOf("forwardIntelEvents(");
  assert.ok(fwdIdx > 0, "contacts:seen still forwards intel events");
  const fwdEnd = seenBody.indexOf("return list;", fwdIdx);
  const fwdBody = seenBody.slice(fwdIdx, fwdEnd > 0 ? fwdEnd : seenBody.length);
  assert.ok(!fwdBody.includes("plateStance"), "the intel forward never carries plateStance");
  // Both preloads bridge native.recordStances to contacts:stances.
  for (const [name, src] of [["preload.js", preloadSrc], ["preload-shared.js", preloadSharedSrc]]) {
    assert.ok(src.includes("recordStances"), `${name} bridges recordStances`);
    assert.ok(src.includes('"contacts:stances"'), `${name} invokes contacts:stances`);
  }
  // The reader host reports the stop with an empty stance record.
  assert.ok(appSrc.includes("reportReaderStanceStop"), "app.js reports the reader-stop stance clear");
  assert.ok(appSrc.includes("recordStances([])"), "the stop reports an empty stance list");
}

// ─── 10. execute the REAL contacts:seen / contacts:stances handler bodies ───
// Review FAIL round 2: the roster only fed plateStance into contact-views.js
// directly, while the real contacts:seen handler rebuilt each item as
// { handle, origin } and dropped it. These blocks run the actual handler
// bodies extracted from main.js against a real in-memory contact book, so
// the path from the HUD pipeline to the roster rows is proven, not just
// string-matched. (No player data: SynthPilot* only.)

function handlerBody(mainSrc, marker) {
  const mi = mainSrc.indexOf(marker);
  assert.ok(mi >= 0, `handler present: ${marker}`);
  const bodyStart = mi + marker.length;
  let depth = 1;
  let bodyEnd = -1;
  for (let i = bodyStart; i < mainSrc.length; i += 1) {
    if (mainSrc[i] === "{") depth += 1;
    else if (mainSrc[i] === "}") { depth -= 1; if (depth === 0) { bodyEnd = i; break; } }
  }
  assert.ok(bodyEnd > bodyStart, `handler body extracted: ${marker}`);
  return mainSrc.slice(bodyStart, bodyEnd);
}

{
  const mainSrc = fs.readFileSync(path.join(root, "src", "main", "main.js"), "utf8");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-plate-stance-handler-"));
  const book = createContactBook({ userData: dir });
  const forwarded = [];
  const seenBody = handlerBody(mainSrc, 'ipcMain.handle("contacts:seen", (_event, items) => {');
  const stancesBody = handlerBody(mainSrc, 'ipcMain.handle("contacts:stances", (_event, items) => {');
  // eslint-disable-next-line no-new-func -- the test executes the real handler bodies.
  const runSeen = new Function(
    "_event", "items", "contactBook", "settings", "ContactOrigin", "localValveOn",
    "DataStatus", "dataStatus", "broadcastContacts", "intelStreamShard", "forwardIntelEvents",
    seenBody,
  );
  // eslint-disable-next-line no-new-func -- the test executes the real handler bodies.
  const runStances = new Function("_event", "items", "contactBook", stancesBody);

  // The handler stamps a valid stance onto the roster rows it returns.
  const list = runSeen(null, [
    { handle: "SynthPilotA", origin: "hud", plateStance: "hostile" },
    { handle: "SynthPilotB", origin: "hud", plateStance: "ally" },
    "SynthPilotC",
    { handle: "SynthPilotD", origin: "hud", plateStance: "blue" },
  ], book, { contactsFalloffMs: 0, localSourceValves: {} },
  { clean: (list) => list.filter((v) => v === "hud") }, () => true,
  { noteInput: () => {}, noteHub: () => {} }, {},
  () => {}, () => "shard-test", (events) => forwarded.push(...events));
  const byHandle = {};
  for (const row of list) byHandle[String(row.handle).toLowerCase()] = row;
  assert.strictEqual(byHandle["synthpilota"].plateStance, "hostile",
    "contacts:seen carries the observed stance into the returned roster rows");
  assert.strictEqual(byHandle["synthpilotb"].plateStance, "ally", "ally rides through too");
  assert.strictEqual(byHandle["synthpilotc"].plateStance, null, "a bare handle stays unknown");
  assert.strictEqual(byHandle["synthpilota"].plateStance, "hostile", "re-check after full handler run");
  // The intel forward never carries the stance (privacy invariant).
  assert.ok(forwarded.length >= 4, "the handler still forwards the reader events");
  for (const ev of forwarded) {
    assert.ok(!Object.prototype.hasOwnProperty.call(ev, "plateStance"), "forwarded events never carry plateStance");
    assert.ok(!JSON.stringify(ev).includes("hostile"), "forwarded events never carry stance values");
  }

  // The stop path: contacts:stances with an empty list clears every held
  // stance; a following pass returns rows with no stance.
  assert.strictEqual(runStances(null, [], book), true, "the stop clear reports a change");
  const after = runSeen(null, [{ handle: "SynthPilotA", origin: "hud" }], book,
    { contactsFalloffMs: 0, localSourceValves: {} },
    { clean: (l) => l.filter((v) => v === "hud") }, () => true,
    { noteInput: () => {}, noteHub: () => {} }, {},
    () => {}, () => "shard-test", () => {});
  assert.strictEqual(after.find((r) => r.handle === "SynthPilotA").plateStance, null,
    "after the reader stop the roster rows carry no stance");
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log("# done test_plate_stance.js");