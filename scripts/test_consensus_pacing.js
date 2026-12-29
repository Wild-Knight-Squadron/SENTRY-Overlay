// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/* Regression tests for SENTRY-Overlay-Source ( part 4, item 5):
 * one-character misread consensus and confirmation pacing. Ports SENTRY-HUD
 * issue into the Overlay reader:
 * 1. editDistanceAtMostOne: case-insensitive equality, or both handles
 * length >= 6 differing by at most one character.
 * 2. findConsensusName: the exact agreeing-reads rule plus the single-char
 * flicker consensus (majority reading >= ceil(n/2), every supporting
 * read within edit distance 1, distinct frames, span, stable width).
 * 3. confirmNearMatchConsensus: position-grouped consensus across sibling
 * unconfirmed plates whose handles differ by <= 1 char within
 * PlateMatchDistance; promotes the majority plate to Confirmed.
 * 4. ReadPolicy.Apply confirms via the consensus name (a flickered read
 * never confirms the typo).
 * 5. Confirmation pacing: while any plate is unconfirmed, the
 * unchanged-frame backoff is capped at 1500 ms (Budget), and ocr.js
 * wires countUnconfirmedPlates + hasUnconfirmed + the near-match
 * consensus pass into the live IRIS path.
 *
 * Run: node scripts/test_consensus_pacing.js */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const c = require("../src/renderer/iris-reader/confirm.js");
const Budget = require("../src/renderer/ocr-budget.js");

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

/* --- scope 1: editDistanceAtMostOne --- */

t("editDistanceAtMostOne is case-insensitive equality for any length", () => {
  assert.strictEqual(c.editDistanceAtMostOne("SynthPilotA", "synthpilota"), true);
  assert.strictEqual(c.editDistanceAtMostOne("Alice", "alice"), true);
  // One-char difference at length >= 6 is a near match, not equality.
  assert.strictEqual(c.editDistanceAtMostOne("SynthPilotA", "SynthPilotB"), true);
});

t("editDistanceAtMostOne rejects short handles (length < 6) that differ", () => {
  // A one-char change on a short name is a large fraction: never near-match.
  assert.strictEqual(c.editDistanceAtMostOne("Alice", "Bob"), false);
  assert.strictEqual(c.editDistanceAtMostOne("Pilots", "Piloto"), true, "length 6 qualifies");
  assert.strictEqual(c.editDistanceAtMostOne("Pilts", "Pilots"), false, "length 5 does not");
});

t("editDistanceAtMostOne: substitution within long names", () => {
  assert.strictEqual(c.editDistanceAtMostOne("SynthPilotA", "SynthPilotB"), true, "one substitution");
  assert.strictEqual(c.editDistanceAtMostOne("SynthPilotAA", "SynthPilotAB"), true, "one substitution at 11");
  assert.strictEqual(c.editDistanceAtMostOne("SynthPilotAB", "SynthPilotBA"), false, "two substitutions");
});

t("editDistanceAtMostOne: insertion/deletion within long names", () => {
  assert.strictEqual(c.editDistanceAtMostOne("SynthPilotA", "SynthPilotAB"), true, "one insertion");
  assert.strictEqual(c.editDistanceAtMostOne("SynthPilotAB", "SynthPilotA"), true, "one deletion");
  assert.strictEqual(c.editDistanceAtMostOne("SynthPilotAB", "SynthPilotBA"), false);
  assert.strictEqual(c.editDistanceAtMostOne("SynthPilotA", "SynthPilotABC"), false, "two insertions");
});

t("editDistanceAtMostOne rejects empty inputs", () => {
  assert.strictEqual(c.editDistanceAtMostOne("", "SynthPilotA"), false);
  assert.strictEqual(c.editDistanceAtMostOne("SynthPilotA", ""), false);
  assert.strictEqual(c.editDistanceAtMostOne("", ""), false);
});

/* --- scope 2: findConsensusName --- */

function reads(names) {
  return names.map((n) => ({ kind: n.kind, name: n.name, frame: n.frame, ms: n.ms, nameWidth: n.width }));
}

t("findConsensusName confirms exact agreeing reads (original rule)", () => {
  const recent = reads([
    { kind: "name", name: "SynthPilotA", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "SynthPilotA", frame: 2, ms: 80, width: 41 },
    { kind: "name", name: "SynthPilotA", frame: 3, ms: 160, width: 40 },
  ]);
  assert.strictEqual(c.findConsensusName(recent, 3, 3, 12, c.defaultPipelineSettings()), "SynthPilotA");
});

t("findConsensusName confirms a single-char flicker majority reading", () => {
  // 3 reads: two exact "SynthPilotA", one one-char flicker "SynthPilotB".
  // Majority (2 >= ceil(3/2)) within edit distance 1 of the majority reading,
  // distinct frames, span >= 150 ms, stable widths: confirm the majority.
  const recent = reads([
    { kind: "name", name: "SynthPilotA", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "SynthPilotB", frame: 2, ms: 80, width: 40 },
    { kind: "name", name: "SynthPilotA", frame: 3, ms: 160, width: 41 },
  ]);
  assert.strictEqual(c.findConsensusName(recent, 3, 3, 12, c.defaultPipelineSettings()), "SynthPilotA");
});

t("findConsensusName rejects a flicker without a majority", () => {
  // Three distinct spellings, no reading appears >= 2 times.
  const recent = reads([
    { kind: "name", name: "SynthPilotA", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "SynthPilotB", frame: 2, ms: 80, width: 40 },
    { kind: "name", name: "SynthPilotC", frame: 3, ms: 160, width: 40 },
  ]);
  assert.strictEqual(c.findConsensusName(recent, 3, 3, 12, c.defaultPipelineSettings()), null);
});

t("findConsensusName rejects a flicker outside edit distance 1", () => {
  const recent = reads([
    { kind: "name", name: "SynthPilotA", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "SynthPilotB", frame: 2, ms: 80, width: 40 },
    { kind: "name", name: "SynthPilotZZ", frame: 3, ms: 160, width: 40 },
  ]);
  assert.strictEqual(c.findConsensusName(recent, 3, 3, 12, c.defaultPipelineSettings()), null);
});

t("findConsensusName rejects repeated frames", () => {
  const recent = reads([
    { kind: "name", name: "SynthPilotA", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "SynthPilotB", frame: 1, ms: 80, width: 40 },
    { kind: "name", name: "SynthPilotA", frame: 2, ms: 160, width: 40 },
  ]);
  assert.strictEqual(c.findConsensusName(recent, 3, 3, 12, c.defaultPipelineSettings()), null);
});

t("findConsensusName rejects a short span", () => {
  const recent = reads([
    { kind: "name", name: "SynthPilotA", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "SynthPilotB", frame: 2, ms: 10, width: 40 },
    { kind: "name", name: "SynthPilotA", frame: 3, ms: 20, width: 40 },
  ]);
  assert.strictEqual(c.findConsensusName(recent, 3, 3, 12, c.defaultPipelineSettings()), null);
});

t("findConsensusName rejects unstable widths", () => {
  const recent = reads([
    { kind: "name", name: "SynthPilotA", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "SynthPilotB", frame: 2, ms: 80, width: 41 },
    { kind: "name", name: "SynthPilotA", frame: 3, ms: 160, width: 60 },
  ]);
  assert.strictEqual(c.findConsensusName(recent, 3, 3, 12, c.defaultPipelineSettings()), null);
});

t("findConsensusName rejects too few reads", () => {
  const recent = reads([
    { kind: "name", name: "SynthPilotA", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "SynthPilotB", frame: 2, ms: 160, width: 40 },
  ]);
  assert.strictEqual(c.findConsensusName(recent, 3, 3, 12, c.defaultPipelineSettings()), null);
  assert.strictEqual(c.findConsensusName([], 3, 3, 12, c.defaultPipelineSettings()), null);
});

t("isConfirmable stays a boolean wrapper over findConsensusName", () => {
  const exact = reads([
    { kind: "name", name: "SynthPilotA", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "SynthPilotA", frame: 2, ms: 80, width: 41 },
    { kind: "name", name: "SynthPilotA", frame: 3, ms: 160, width: 40 },
  ]);
  assert.strictEqual(c.isConfirmable(exact, 3, 3, 12, c.defaultPipelineSettings()), true);
  const flicker = reads([
    { kind: "name", name: "SynthPilotA", frame: 1, ms: 0, width: 40 },
    { kind: "name", name: "SynthPilotB", frame: 2, ms: 80, width: 40 },
    { kind: "name", name: "SynthPilotA", frame: 3, ms: 160, width: 41 },
  ]);
  assert.strictEqual(c.isConfirmable(flicker, 3, 3, 12, c.defaultPipelineSettings()), true);
});

/* --- scope 3: ReadPolicy.Apply confirms the majority, not the typo --- */

t("ReadPolicy.Apply keeps the flicker in its own plate and does not confirm the typo", () => {
  // The one-char-off read starts its OWN plate state (proximity matching keys
  // on the exact lowercased handle), so the majority plate only accumulates 2
  // of its 3 reads and stays unconfirmed on the exact path. That is the
  // flicker problem confirmNearMatchConsensus solves (see the next tests).
  const states = new Map();
  const p = policyFor();
  const tag = { handle: "SynthPilotA", x: 0.5, y: 0.4, w: 0.08, h: 0.04 };
  let out = c.confirmFromTags([{ ...tag, frameMs: 0 }], states, p, 0);
  out = c.confirmFromTags([{ handle: "SynthPilotB", x: 0.5, y: 0.4, w: 0.08, h: 0.04, frameMs: 1600 }], states, p, 1600);
  out = c.confirmFromTags([{ ...tag, frameMs: 3200 }], states, p, 3200);
  const majority = states.get("synthpilota@0");
  const flicker = states.get("synthpilotb@1");
  assert.ok(majority, "majority plate state exists");
  assert.ok(flicker, "flicker plate state exists");
  assert.strictEqual(majority.status, c.PlateStatus.Unconfirmed, "majority plate has only 2 exact reads");
  assert.strictEqual(flicker.status, c.PlateStatus.Unconfirmed, "flicker plate stays unconfirmed");
  assert.strictEqual(out[0].event, c.PolicyEvent.None);
  assert.strictEqual(out[0].output.confidence, "unsure");
  // After the near-match consensus pass the majority plate confirms.
  const promoted = c.confirmNearMatchConsensus(states, p);
  assert.strictEqual(promoted.length, 1);
  assert.strictEqual(promoted[0].output.name, "SynthPilotA");
  assert.strictEqual(majority.status, c.PlateStatus.Confirmed);
});

/* --- scope 4: confirmNearMatchConsensus --- */

t("confirmNearMatchConsensus promotes a majority sibling plate", () => {
  // The same plate flickers one char on the middle read: confirmFromTags keeps
  // "synthpilota" and "synthpilotb" in separate PlateStates. The near-match
  // pass merges them (same position, edit distance 1) and promotes the
  // majority reading.
  const states = new Map();
  const p = policyFor();
  const tag = { handle: "SynthPilotA", x: 0.5, y: 0.4, w: 0.08, h: 0.04 };
  c.confirmFromTags([{ ...tag, frameMs: 0 }], states, p, 0);
  c.confirmFromTags([{ handle: "SynthPilotB", x: 0.501, y: 0.4, w: 0.08, h: 0.04, frameMs: 1600 }], states, p, 1600);
  c.confirmFromTags([{ ...tag, frameMs: 3200 }], states, p, 3200);
  const before = states.get("synthpilota@0").status;
  assert.strictEqual(before, c.PlateStatus.Unconfirmed, "plate not yet confirmed by exact reads alone");
  const promoted = c.confirmNearMatchConsensus(states, p);
  assert.ok(promoted.length >= 1, "near-match consensus promotes at least one plate");
  assert.strictEqual(promoted[0].output.name, "SynthPilotA");
  assert.strictEqual(promoted[0].output.confidence, "confirmed");
  assert.strictEqual(promoted[0].event, c.PolicyEvent.Confirmed);
  assert.strictEqual(states.get("synthpilota@0").status, c.PlateStatus.Confirmed);
});

t("confirmNearMatchConsensus ignores far-away plates", () => {
  const states = new Map();
  const p = policyFor();
  // Two plates at clearly different positions (distance > PlateMatchDistance).
  c.confirmFromTags([{ handle: "SynthPilotA", x: 0.1, y: 0.1, w: 0.08, h: 0.04, frameMs: 0 }], states, p, 0);
  c.confirmFromTags([{ handle: "SynthPilotB", x: 0.9, y: 0.9, w: 0.08, h: 0.04, frameMs: 1600 }], states, p, 1600);
  const promoted = c.confirmNearMatchConsensus(states, p);
  assert.strictEqual(promoted.length, 0, "far plates never merge");
});

t("confirmNearMatchConsensus ignores short handles", () => {
  const states = new Map();
  const p = policyFor();
  c.confirmFromTags([{ handle: "Alice", x: 0.5, y: 0.4, w: 0.08, h: 0.04, frameMs: 0 }], states, p, 0);
  c.confirmFromTags([{ handle: "Alicb", x: 0.5, y: 0.4, w: 0.08, h: 0.04, frameMs: 1600 }], states, p, 1600);
  const promoted = c.confirmNearMatchConsensus(states, p);
  assert.strictEqual(promoted.length, 0, "short handles never near-match");
});

t("confirmNearMatchConsensus returns [] for missing/empty states", () => {
  assert.deepStrictEqual(c.confirmNearMatchConsensus(null, policyFor()), []);
  assert.deepStrictEqual(c.confirmNearMatchConsensus(new Map(), policyFor()), []);
});

/* --- scope 5: confirmation pacing (Budget cap + ocr.js wiring) --- */

t("Budget caps the unchanged-frame backoff at 1500 ms while unconfirmed", () => {
  assert.strictEqual(Budget.INTERVAL_UNCONFIRMED_CAP_MS, 1500);
  assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: false, focused: true, hasUnconfirmed: true }) <= 1500);
  assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 3200, changed: false, focused: true, hasUnconfirmed: true }) <= 1500);
  assert.ok(Budget.nextInterval({ baseMs: 1600, prevMs: 1600, changed: false, focused: true }) > 1500,
    "no unconfirmed plate: backoff grows past the cap");
});

t("ocr.js wires the near-match consensus and the unconfirmed cap", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "ocr.js"), "utf8");
  assert.ok(src.includes("Confirm.confirmNearMatchConsensus"), "ocr.js calls confirmNearMatchConsensus");
  assert.ok(src.includes("countUnconfirmedPlates"), "ocr.js counts unconfirmed plates");
  assert.ok(src.includes("hasUnconfirmed: tickHasUnconfirmed"), "ocr.js passes hasUnconfirmed to nextInterval");
  const nearAt = src.indexOf("Confirm.confirmNearMatchConsensus");
  const confirmAt = src.indexOf("Confirm.confirmFromTags");
  assert.ok(nearAt !== -1 && confirmAt !== -1 && nearAt > confirmAt,
    "the near-match pass runs right after confirmFromTags");
});

/* --- module-level shape --- */

t("confirm.js exports the new consensus surface", () => {
  assert.strictEqual(typeof c.editDistanceAtMostOne, "function");
  assert.strictEqual(typeof c.findConsensusName, "function");
  assert.strictEqual(typeof c.confirmNearMatchConsensus, "function");
});

t("confirm.js sets the browser global with the new surface", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "iris-reader", "confirm.js"), "utf8");
  const sandbox = { globalThis: null };
  sandbox.globalThis = sandbox;
  require("vm").runInNewContext(src, sandbox);
  assert.ok(sandbox.IrisConfirm, "plain-script load must set globalThis.IrisConfirm");
  assert.strictEqual(typeof sandbox.IrisConfirm.editDistanceAtMostOne, "function");
  assert.strictEqual(typeof sandbox.IrisConfirm.findConsensusName, "function");
  assert.strictEqual(typeof sandbox.IrisConfirm.confirmNearMatchConsensus, "function");
});

console.log(`\n${passed} passed, ${failed} failed`);
console.log("# done test_consensus_pacing.js");
process.exit(failed === 0 ? 0 : 1);
