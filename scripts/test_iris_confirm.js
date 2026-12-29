// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/* Tests for the IRIS read/confirm pipeline port (, GPL-18).
 * Run: node scripts/test_iris_confirm.js */

const assert = require("assert");
const c = require("../src/renderer/iris-reader/confirm.js");

let passed = 0;
let failed = 0;
function t(name, fn) {
  try {
    fn();
    passed++;
    console.log(`ok  ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}: ${err && err.message}`);
  }
}

/* --- hue/saturation and colour classification (RowColour + PlateColors) --- */
t("hueSaturation grey", () => {
  const { hue, saturation } = c.hueSaturation(128, 128, 128);
  assert.strictEqual(hue, 0);
  assert.ok(Math.abs(saturation - 0) < 1e-9);
});
t("hueSaturation pure red", () => {
  const { hue, saturation } = c.hueSaturation(0, 0, 255);
  assert.strictEqual(hue, 0);
  assert.strictEqual(saturation, 1);
});
t("hueSaturation pure green", () => {
  const { hue } = c.hueSaturation(0, 255, 0);
  assert.strictEqual(hue, 120);
});
t("classifyColor white when desaturated", () => {
  assert.strictEqual(c.classifyColor(200, 0.10), "white");
});
t("classifyColor green band", () => {
  assert.strictEqual(c.classifyColor(100, 0.5), "green");
});
t("classifyColor red wraps hue", () => {
  assert.strictEqual(c.classifyColor(340, 0.6), "red");
  assert.strictEqual(c.classifyColor(10, 0.6), "red");
});
t("classifyColor mid saturation falls back white", () => {
  assert.strictEqual(c.classifyColor(100, 0.3), "white");
});
t("sameTint", () => {
  assert.ok(c.sameTint([10, 20, 30], [12, 18, 31], 2));
  assert.ok(!c.sameTint([10, 20, 30], [14, 20, 30], 2));
});

/* --- background bands --- */
t("backgroundBandOf boundaries", () => {
  assert.strictEqual(c.backgroundBandOf(99), "dark");
  assert.strictEqual(c.backgroundBandOf(100), "mid");
  assert.strictEqual(c.backgroundBandOf(160), "bright");
  assert.strictEqual(c.backgroundBandOf(190), "very bright");
  assert.strictEqual(c.backgroundBandOf(220), "glare");
});
t("backgroundLabel", () => {
  assert.strictEqual(c.backgroundLabel("mid"), "mid 100-159");
  assert.strictEqual(c.backgroundLabel("glare"), "glare 220+");
});

/* --- rates --- */
t("ratesFor picks presets", () => {
  assert.strictEqual(c.ratesFor("high"), c.PipelineRates.High);
  assert.strictEqual(c.ratesFor("ultra"), c.PipelineRates.Ultra);
  assert.strictEqual(c.ratesFor("normal"), c.PipelineRates.Normal);
});
t("ratesParseOverride valid", () => {
  const r = c.ratesParseOverride("ScanHz=5.5");
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.changed.ScanHz, 5.5);
});
t("ratesParseOverride rejects junk", () => {
  assert.strictEqual(c.ratesParseOverride("nope=1").ok, false);
  assert.strictEqual(c.ratesParseOverride("ScanHz=-1").ok, false);
  assert.strictEqual(c.ratesParseOverride("ScanHz=abc").ok, false);
  assert.strictEqual(c.ratesParseOverride("FinderBirthsPerPass=2.5").ok, false);
});
t("ratesDescribe mentions scan", () => {
  assert.ok(c.ratesDescribe(c.PipelineRates.Normal).includes("scan"));
});

/* --- scan geometry --- */
t("scanGeometryCreate normalises region", () => {
  const base = { RegionLeft: 0.25, RegionRight: 0.75, RegionTop: 0.2, RegionBottom: 0.6, ContextPadding: () => 10, VerticalContextPadding: () => 20 };
  const r = c.scanGeometryCreate(1920, 1080, base, null);
  assert.strictEqual(r.ok, true);
  const g = r.geometry;
  assert.strictEqual(g.capture.x, Math.floor(0.25 * 1920) - 10);
  assert.ok(g.capture.w > 0 && g.capture.h > 0);
  assert.ok(g.settings.RegionLeft >= 0 && g.settings.RegionLeft <= 1);
});
t("scanGeometryCreate rejects degenerate window", () => {
  assert.strictEqual(c.scanGeometryCreate(0, 100, {}, null).ok, false);
});

/* --- read scheduler --- */
t("selectReads fresh first by distance then unclear by age", () => {
  const ids = c.selectReads([
    { id: 1, unclear: false, centreDistance: 5, lastReadMs: 10 },
    { id: 2, unclear: true, centreDistance: 1, lastReadMs: 100 },
    { id: 3, unclear: false, centreDistance: 2, lastReadMs: 0 },
    { id: 4, unclear: true, centreDistance: 9, lastReadMs: 50 },
  ], 3);
  assert.deepStrictEqual(ids, [3, 1, 4]);
});

/* --- the confirm rule itself (IsConfirmable) --- */
function reads(names) {
  return names.map((n) => ({ kind: n.kind, name: n.name, frame: n.frame, ms: n.ms, nameWidth: n.width }));
}
t("isConfirmable needs 3 agreeing reads, own frames, span, stable width", () => {
  const recent = reads([
    { kind: "name", name: "Alice", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "Alice", frame: 2, ms: 80, width: 41 },
    { kind: "name", name: "Alice", frame: 3, ms: 160, width: 40 },
  ]);
  assert.strictEqual(c.isConfirmable(recent, 3, 3, 12, c.defaultPipelineSettings()), true);
});
t("isConfirmable rejects a disagreeing read", () => {
  const recent = reads([
    { kind: "name", name: "Alice", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "Bob", frame: 2, ms: 80, width: 40 },
    { kind: "name", name: "Alice", frame: 3, ms: 160, width: 40 },
  ]);
  assert.strictEqual(c.isConfirmable(recent, 3, 3, 12, c.defaultPipelineSettings()), false);
});
t("isConfirmable rejects missing span", () => {
  const recent = reads([
    { kind: "name", name: "Alice", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "Alice", frame: 2, ms: 10, width: 40 },
    { kind: "name", name: "Alice", frame: 3, ms: 20, width: 40 },
  ]);
  assert.strictEqual(c.isConfirmable(recent, 3, 3, 12, c.defaultPipelineSettings()), false);
});
t("isConfirmable rejects unstable width", () => {
  const recent = reads([
    { kind: "name", name: "Alice", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "Alice", frame: 2, ms: 80, width: 41 },
    { kind: "name", name: "Alice", frame: 3, ms: 160, width: 60 },
  ]);
  assert.strictEqual(c.isConfirmable(recent, 3, 3, 12, c.defaultPipelineSettings()), false);
});
t("isConfirmable rejects repeated frame", () => {
  const recent = reads([
    { kind: "name", name: "Alice", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "Alice", frame: 1, ms: 80, width: 40 },
    { kind: "name", name: "Alice", frame: 2, ms: 160, width: 40 },
  ]);
  assert.strictEqual(c.isConfirmable(recent, 3, 3, 12, c.defaultPipelineSettings()), false);
});

/* --- ReadPolicy.Apply end to end --- */
function policyFor(excluded) {
  return new c.ReadPolicy(c.defaultPipelineSettings(), (name) => (excluded && excluded.has(name) ? c.NameClass.Excluded : c.NameClass.Valid), () => false);
}
t("policy confirms after 3 spaced reads on distinct frames", () => {
  const p = policyFor();
  const plate = new c.PlateState(1);
  let last = null;
  const obs = [
    { class: "name", name: "Alice", ms: 0, frame: 1, nameWidth: 40, lineHeight: 12 },
    { class: "name", name: "Alice", ms: 80, frame: 2, nameWidth: 40, lineHeight: 12 },
    { class: "name", name: "Alice", ms: 160, frame: 3, nameWidth: 40, lineHeight: 12 },
  ];
  for (const o of obs) last = p.apply(plate, o, plate.readsTotal);
  assert.strictEqual(last.event, c.PolicyEvent.Confirmed);
  assert.strictEqual(plate.status, c.PlateStatus.Confirmed);
  assert.strictEqual(plate.name, "Alice");
});
t("policy ignores same-frame repeat", () => {
  const p = policyFor();
  const plate = new c.PlateState(1);
  const o = { class: "name", name: "Alice", ms: 0, frame: 1, nameWidth: 40, lineHeight: 12 };
  p.apply(plate, o, 1);
  const r = p.apply(plate, o, 2);
  assert.strictEqual(r.event, c.PolicyEvent.None);
  assert.strictEqual(plate.readsTotal, 1);
});
t("policy stops on 3 excluded reads", () => {
  const p = policyFor(new Set(["Bad"]));
  const plate = new c.PlateState(1);
  let last = null;
  for (let i = 0; i < 3; i++) {
    last = p.apply(plate, { class: "name", name: "Bad", ms: i * 10, frame: i + 1, nameWidth: 40, lineHeight: 12 }, i + 1);
  }
  assert.strictEqual(last.event, c.PolicyEvent.Stopped);
  assert.strictEqual(plate.status, c.PlateStatus.Stopped);
});
t("policy stops on never-named stop observations", () => {
  const p = policyFor();
  const plate = new c.PlateState(1);
  let last = null;
  for (let i = 0; i < 3; i++) {
    last = p.apply(plate, { class: "stop", name: null, ms: i * 10, frame: i + 1, nameWidth: 0, lineHeight: 12 }, i + 1);
  }
  assert.strictEqual(last.event, c.PolicyEvent.Stopped);
});
t("policy confirmed plates stay confirmed and re-report as confirmed-seen", () => {
  const p = policyFor();
  const plate = new c.PlateState(1);
  for (let i = 0; i < 3; i++) {
    p.apply(plate, { class: "name", name: "Alice", ms: i * 100, frame: i + 1, nameWidth: 40, lineHeight: 12 }, i + 1);
  }
  assert.strictEqual(plate.status, c.PlateStatus.Confirmed);
  // Issue (porting HUD ): a later read of an already-confirmed plate
  // reports "confirmed-seen" so the name stays fresh while it is still seen.
  const r = p.apply(plate, { class: "name", name: "Alice", ms: 900, frame: 10, nameWidth: 40, lineHeight: 12 }, 10);
  assert.strictEqual(r.event, c.PolicyEvent.ConfirmedSeen);
  assert.strictEqual(r.name, "Alice");
  assert.strictEqual(plate.status, c.PlateStatus.Confirmed);
});

/* --- tag mapping (ocr.js onTags shape) --- */
t("confirmFromTags emits confirmed output mapping", () => {
  const states = new Map();
  const p = policyFor();
  const tag = { handle: "Alice", x: 0.5, y: 0.5, w: 0.08, h: 0.04, distance: 12.5, colour: { hue: 100, saturation: 0.6 } };
  let out = c.confirmFromTags([tag], states, p, 0);
  assert.strictEqual(out[0].event, c.PolicyEvent.None);
  assert.strictEqual(out[0].output.confidence, "unsure");
  out = c.confirmFromTags([{ ...tag, frameMs: 80 }], states, p, 80);
  out = c.confirmFromTags([{ ...tag, frameMs: 160 }], states, p, 160);
  assert.strictEqual(out[0].event, c.PolicyEvent.Confirmed);
  const o = out[0].output;
  assert.strictEqual(o.name, "Alice");
  assert.strictEqual(o.distance, 12.5);
  assert.strictEqual(o.colour, "green");
  assert.deepStrictEqual(o.box, { x: 0.5, y: 0.5, w: 0.08, h: 0.04 });
  assert.strictEqual(o.confidence, "confirmed");
});

console.log(`\n${passed} passed, ${failed} failed`);
console.log(`# done test_iris_confirm.js`);
process.exit(failed === 0 ? 0 : 1);
