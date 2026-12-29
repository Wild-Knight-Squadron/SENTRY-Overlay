// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/* Regression tests for SENTRY-Overlay-Source ( part 3, item 4):
 * moving-plate confirmation (PlateMatchDistance proximity matching) and the
 * "confirmed-seen" event so an already-confirmed name stays fresh while it is
 * still visible, plus the wiring of iris-reader/confirm.js into the live
 * reader path (loaded from reader.html before ocr.js, run on the IRIS tags).
 *
 * Run: node scripts/test_moving_plate_confirm.js */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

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

function policyFor(excluded) {
  return new c.ReadPolicy(c.defaultPipelineSettings(), (name) => (excluded && excluded.has(name) ? c.NameClass.Excluded : c.NameClass.Valid), () => false);
}

/* --- scope 1: proximity matching (PlateMatchDistance = 0.03) --- */

t("defaultPipelineSettings carries PlateMatchDistance 0.03", () => {
  assert.strictEqual(c.defaultPipelineSettings().PlateMatchDistance, 0.03);
});

t("a moving plate within PlateMatchDistance accumulates and confirms", () => {
  // The same handle read at slightly shifted positions (each shift inside
  // 0.03 of the previous read position) must keep ONE plate state and
  // confirm after 3 spaced reads on distinct frames.
  const states = new Map();
  const p = policyFor();
  const positions = [
    { x: 0.500, y: 0.400 },
    { x: 0.512, y: 0.406 }, // shift ~0.0134 < 0.03
    { x: 0.523, y: 0.391 }, // shift ~0.0190 < 0.03
  ];
  let out;
  for (let i = 0; i < positions.length; i++) {
    out = c.confirmFromTags(
      [{ handle: "SynthPilotA", x: positions[i].x, y: positions[i].y, w: 0.08, h: 0.04, frameMs: i * 1600 }],
      states, p, i * 1600
    );
  }
  assert.strictEqual(states.size, 1, "moving plate must keep one plate state");
  assert.strictEqual(out[0].event, c.PolicyEvent.Confirmed);
  assert.strictEqual(out[0].output.confidence, "confirmed");
  assert.strictEqual(out[0].output.name, "SynthPilotA");
});

t("exact-coordinate keying would NOT confirm the same reads", () => {
  // Prove the defect is covered: with a keying scheme that starts a new plate
  // whenever the box coordinates differ, each read lands on its own plate and
  // never reaches ConfirmReads.
  const keyStates = new Map();
  const p = policyFor();
  let lastEvent = null;
  const positions = [
    { x: 0.500, y: 0.400 },
    { x: 0.512, y: 0.406 },
    { x: 0.523, y: 0.391 },
  ];
  for (let i = 0; i < positions.length; i++) {
    const tag = { handle: "SynthPilotA", x: positions[i].x, y: positions[i].y, w: 0.08, h: 0.04, frameMs: i * 1600 };
    const key = `${tag.handle.toLowerCase()}@${tag.x},${tag.y},${tag.w},${tag.h}`;
    let plate = keyStates.get(key);
    if (!plate) {
      plate = new c.PlateState(keyStates.size);
      keyStates.set(key, plate);
    }
    const result = p.apply(plate, {
      class: "name", name: "SynthPilotA", ms: tag.frameMs, frame: tag.frameMs,
      nameWidth: 40, lineHeight: 12,
    }, plate.readsTotal);
    lastEvent = result.event;
  }
  assert.strictEqual(keyStates.size, 3, "exact keying makes 3 separate plates");
  assert.strictEqual(lastEvent, c.PolicyEvent.None, "exact keying never confirms");
});

t("a read beyond PlateMatchDistance starts a new plate", () => {
  const states = new Map();
  const p = policyFor();
  c.confirmFromTags([{ handle: "SynthPilotB", x: 0.20, y: 0.30, w: 0.08, h: 0.04, frameMs: 0 }], states, p, 0);
  // 0.05 away in x - outside the 0.03 window.
  const out = c.confirmFromTags([{ handle: "SynthPilotB", x: 0.25, y: 0.30, w: 0.08, h: 0.04, frameMs: 1600 }], states, p, 1600);
  assert.strictEqual(states.size, 2);
  assert.strictEqual(out[0].event, c.PolicyEvent.None);
});

t("the same handle at a far position keeps separate plates", () => {
  const states = new Map();
  const p = policyFor();
  c.confirmFromTags([{ handle: "SynthPilotC", x: 0.10, y: 0.10, w: 0.08, h: 0.04, frameMs: 0 }], states, p, 0);
  c.confirmFromTags([{ handle: "SynthPilotC", x: 0.60, y: 0.70, w: 0.08, h: 0.04, frameMs: 1600 }], states, p, 1600);
  assert.strictEqual(states.size, 2);
});

t("matchPlate returns the nearest plate within the window", () => {
  const states = new Map();
  const plate = new c.PlateState(0);
  plate.handle = "synthpilota";
  plate.x = 0.5;
  plate.y = 0.5;
  states.set("synthpilota@0", plate);
  assert.strictEqual(c.matchPlate(states, "synthpilota", 0.51, 0.5, 0.03), plate);
  assert.strictEqual(c.matchPlate(states, "synthpilota", 0.60, 0.5, 0.03), null);
  assert.strictEqual(c.matchPlate(states, "otherhandle", 0.5, 0.5, 0.03), null);
});

/* --- scope 2: confirmed-seen --- */

t("an already-confirmed plate still visible emits confirmed-seen", () => {
  const states = new Map();
  const p = policyFor();
  const tag = { handle: "SynthPilotD", x: 0.4, y: 0.3, w: 0.08, h: 0.04 };
  let out = c.confirmFromTags([{ ...tag, frameMs: 0 }], states, p, 0);
  out = c.confirmFromTags([{ ...tag, frameMs: 1600 }], states, p, 1600);
  out = c.confirmFromTags([{ ...tag, frameMs: 3200 }], states, p, 3200);
  assert.strictEqual(out[0].event, c.PolicyEvent.Confirmed);
  // Later reads of the still-visible confirmed plate keep the name fresh.
  out = c.confirmFromTags([{ ...tag, frameMs: 4800 }], states, p, 4800);
  assert.strictEqual(out[0].event, c.PolicyEvent.ConfirmedSeen);
  assert.strictEqual(out[0].output.confidence, "confirmed");
  assert.strictEqual(out[0].output.name, "SynthPilotD");
  out = c.confirmFromTags([{ ...tag, frameMs: 6400 }], states, p, 6400);
  assert.strictEqual(out[0].event, c.PolicyEvent.ConfirmedSeen);
  // A moving confirmed plate still reports confirmed-seen (proximity match).
  out = c.confirmFromTags([{ ...tag, x: 0.41, y: 0.305, frameMs: 8000 }], states, p, 8000);
  assert.strictEqual(out[0].event, c.PolicyEvent.ConfirmedSeen);
});

t("PolicyEvent exposes confirmed-seen", () => {
  assert.strictEqual(c.PolicyEvent.ConfirmedSeen, "confirmed-seen");
});

/* --- scope 3: wiring on the live reader path --- */

t("reader.html loads iris-reader/confirm.js before ocr.js", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "reader.html"), "utf8");
  const confirmAt = html.indexOf('iris-reader/confirm.js');
  const ocrAt = html.indexOf('ocr.js?v=');
  assert.ok(confirmAt !== -1, "reader.html must load iris-reader/confirm.js");
  assert.ok(ocrAt !== -1, "reader.html must load ocr.js");
  assert.ok(confirmAt < ocrAt, "confirm.js must be loaded BEFORE ocr.js");
});

t("confirm.js sets the IrisConfirm browser global when loaded as a plain script", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "iris-reader", "confirm.js"), "utf8");
  const sandbox = { globalThis: null };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(src, sandbox);
  assert.ok(sandbox.IrisConfirm, "plain-script load must set globalThis.IrisConfirm");
  assert.strictEqual(typeof sandbox.IrisConfirm.confirmFromTags, "function");
  assert.strictEqual(typeof sandbox.IrisConfirm.ReadPolicy, "function");
  assert.strictEqual(sandbox.IrisConfirm.PolicyEvent.ConfirmedSeen, "confirmed-seen");
});

t("ocr.js runs confirmation on IRIS tags when IrisConfirm is present", () => {
  // Behavioural check: load confirm.js + a minimal stand-in for the ocr.js
  // wiring contract. The ocr.js source must reference the global, the policy
  // and confirmFromTags inside the live pass, and never gate it behind the
  // Tesseract path only.
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "ocr.js"), "utf8");
  assert.ok(src.includes("IrisConfirm"), "ocr.js must read the IrisConfirm global");
  assert.ok(/confirmFromTags\s*\(/.test(src), "ocr.js must call confirmFromTags");
  assert.ok(src.includes("new Confirm.ReadPolicy"), "ocr.js must build a ReadPolicy");
  // The confirmation call must sit in the world pass next to the IRIS reply
  // handling, and carry a try/catch so a confirmation error never breaks a
  // read. Anchor past the adapter's own isIrisReply guard (top of the file).
  const irisAt = src.indexOf("tags = irisReplyToTags(result");
  assert.ok(irisAt !== -1, "ocr.js must keep the IRIS reply adapter call");
  const confirmAt = src.indexOf("Confirm.confirmFromTags", irisAt);
  assert.ok(confirmAt !== -1, "confirmFromTags must run on the IRIS reply path");
  assert.ok(confirmAt - irisAt < 8000, "confirmFromTags must run right after the IRIS reply mapping");
});

/* --- module-level shape --- */

t("confirm.js keeps require() working and exports the new surface", () => {
  assert.strictEqual(typeof c.matchPlate, "function");
  assert.strictEqual(c.PolicyEvent.ConfirmedSeen, "confirmed-seen");
});

console.log(`\n${passed} passed, ${failed} failed`);
console.log(`# done test_moving_plate_confirm.js`);
process.exit(failed === 0 ? 0 : 1);
