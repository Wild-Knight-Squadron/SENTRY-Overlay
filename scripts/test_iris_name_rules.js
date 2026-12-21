"use strict";
/* Ported and modified from IRIS 2.2.0 (Niteb1rd, commit 49491d3) by Wild Knight Squadron, 2026-12-05.
 * Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
 * SPDX-License-Identifier: GPL-3.0-only */

const {
  EfficiencyGroups, EfficiencyLetters, namesEqual, foldO0, foldIdentity, efficiencyDigit,
  NameAlphabet, hasValidEdges,
  O0EvidenceTable, evidenceLlr,
  isOnPlayerList,
  isContactCode,
  DistanceAlphabet, distancePartLength, isDistancePart, textFromLp, constrained,
  strongDifferences, sameChar,
  EvidenceMaxKeys, EvidenceLlrClip, EvidenceDecideLlr,
} = require('../src/renderer/iris-reader/name-rules');

let passed = 0, failed = 0;
function assert(actual, expected, label) {
  if (actual === expected) { passed++; return; }
  failed++;
  console.log(`FAIL ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(val, label) { assert(val, true, label); }
function assertFalse(val, label) { assert(val, false, label); }
function assertDeepEq(a, b, label) {
  if (JSON.stringify(a) === JSON.stringify(b)) { passed++; return; }
  failed++;
  console.log(`FAIL ${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

// === LookAlikes ===
assertDeepEq(EfficiencyGroups, ["0OQD", "1I7", "5S", "8B", "6G", "2Z"], "EfficiencyGroups");
assert(EfficiencyLetters, "OQDISBGZ", "EfficiencyLetters");
assertTrue(namesEqual("ALPHA", "alpha"), "namesEqual case-insensitive");
assertFalse(namesEqual(null, null), "namesEqual null null");
assertFalse(namesEqual("A", null), "namesEqual null arg");
assert(foldO0("0B0L"), "OBOL", "foldO0 replaces 0 with O");
assert(foldIdentity("test-NAME"), "TEST_NAME", "foldIdentity upper+hyphen");
assert(efficiencyDigit('0'), '0', "efficiencyDigit 0");
assert(efficiencyDigit('O'), '0', "efficiencyDigit O -> 0");
assert(efficiencyDigit('Q'), '0', "efficiencyDigit Q -> 0");
assert(efficiencyDigit('D'), '0', "efficiencyDigit D -> 0");
assert(efficiencyDigit('A'), undefined, "efficiencyDigit A -> undef");
assert(efficiencyDigit('5'), '5', "efficiencyDigit 5");
assert(efficiencyDigit('I'), '1', "efficiencyDigit I -> 1");
assert(efficiencyDigit('7'), '7', "efficiencyDigit 7 is already digit");
assert(efficiencyDigit('S'), '5', "efficiencyDigit S -> 5");
assert(efficiencyDigit('B'), '8', "efficiencyDigit B -> 8");
assert(efficiencyDigit('G'), '6', "efficiencyDigit G -> 6");
assert(efficiencyDigit('Z'), '2', "efficiencyDigit Z -> 2");

// === O0EvidenceTable ===
{
  const table = new O0EvidenceTable();
  assert(table.keyCount, 0, "O0EvidenceTable fresh keyCount");

  const resolved = table.resolve("0B0L", null);
  assert(resolved, "0B0L", "O0EvidenceTable resolve no glyphs");

  // Llr(0.9) = log(0.9/0.1) = log(9) ≈ 2.197, below DecideLlr 2.944 → no resolution
  const glyphs = [{ Index: 0, ProbabilityO: 0.9 }];
  const r2 = table.resolve("0B0L", glyphs);
  assert(r2, "0B0L", "O0EvidenceTable resolve 0.9 below threshold");

  // Llr(1.0) = -4.0 (clipped), below threshold → no resolution (absolute value 4.0 >= 2.944 but sign is negative = 0)
  // Wait: total < 0 means decide '0', which already is '0', so no change needed
  const glyphsStrong = [{ Index: 0, ProbabilityO: 0.999 }];
  // log(0.999/0.001) = log(999) ≈ 6.9, above 2.944 → resolve to 'O'
  const r3 = table.resolve("0B0L", glyphsStrong);
  assert(r3, "OB0L", "O0EvidenceTable resolve strong O glyph");

  // Llr(0.0) = -clip = -4.0 → absolute value 4.0 >= 2.944, total < 0 → decide '0' (already '0')
  assert(evidenceLlr(1.0), EvidenceLlrClip, "O0EvidenceTable Llr 1.0 -> +clip");
  assert(evidenceLlr(0.0), -EvidenceLlrClip, "O0EvidenceTable Llr 0.0 -> -clip");
  assert(evidenceLlr(0.5), 0.0, "O0EvidenceTable Llr 0.5");
  assert(evidenceLlr(Number.NaN), 0.0, "O0EvidenceTable Llr NaN");

  // Test key limit and eviction
  for (let i = 0; i < EvidenceMaxKeys + 2; i++) {
    table.resolve(`NAME${i}`, null);
  }
  assert(table.keyCount, EvidenceMaxKeys, "O0EvidenceTable keyCount at max");
}

// === NameShape ===
assertTrue(hasValidEdges("ABC"), "hasValidEdges normal");
assertFalse(hasValidEdges("ABC-"), "hasValidEdges trailing dash");
assertFalse(hasValidEdges("-ABC"), "hasValidEdges leading dash");
assertFalse(hasValidEdges(""), "hasValidEdges empty");
assertFalse(hasValidEdges(null), "hasValidEdges null");
assertTrue(hasValidEdges("A"), "hasValidEdges single char");

// === NameFilter ===
{
  const config = { Players: [{ Handle: "ALPHA" }, { Handle: "Bravo" }] };
  assertTrue(isOnPlayerList("ALPHA", config), "isOnPlayerList match");
  assertTrue(isOnPlayerList("Bravo", config), "isOnPlayerList case-insensitive");
  assertFalse(isOnPlayerList("Charlie", config), "isOnPlayerList no match");
  assertFalse(isOnPlayerList("ALPHA", null), "isOnPlayerList null config");
  assertFalse(isOnPlayerList("ALPHA", undefined), "isOnPlayerList undefined config");
}

// === ContactCode ===
assertTrue(isContactCode("AB-12CD-34"), "isContactCode valid");
assertFalse(isContactCode("AB12CD3456"), "isContactCode no dashes");
assertFalse(isContactCode("A-B12CD-34"), "isContactCode wrong dash pos");
assertFalse(isContactCode("AB-12CD-3"), "isContactCode short");
assertFalse(isContactCode(null), "isContactCode null");
assertFalse(isContactCode("AB-12CD-34-5"), "isContactCode long");
assertFalse(isContactCode("AB-1C-34"), "isContactCode extra dash");
assertFalse(isContactCode("AB-1CD-34"), "isContactCode length wrong");

// === DistanceFormat ===
assert(distancePartLength("1234.5km [100m/s]"), 8, "distancePartLength with trailing");
assert(distancePartLength("1234.5km"), 8, "distancePartLength standalone");
assertTrue(isDistancePart("1234.5km"), "isDistancePart basic");
assertTrue(isDistancePart("1.0km"), "isDistancePart short");
assertTrue(isDistancePart("999.9m"), "isDistancePart m suffix");
assertFalse(isDistancePart("1234.5km [100m/s]"), "isDistancePart no trailing space");
assertFalse(isDistancePart("abc"), "isDistancePart garbage");

// === textFromLp / constrained CTC ===
{
  // CTC mapping: index 0 = blank, index k+1 = alpha[k]
  const alpha = "0123456789.kms[]/- ";
  const T = 5, C = alpha.length + 1;
  const lp = new Float32Array(T * C).fill(-5);
  // alpha[0]='0' CTC_idx=1, alpha[1]='1' CTC_idx=2, alpha[2]='2' CTC_idx=3, etc.
  // alpha[9]='9' CTC_idx=10, alpha[10]='.' CTC_idx=11, etc.
  for (let t = 0; t < T; t++) {
    lp[t * C + 2] = 5;   // alpha[1] = '1', CTC index 2
    lp[t * C + 11] = 5;  // alpha[10] = '.', CTC index 11
    lp[t * C + 1] = 5;   // alpha[0] = '0', CTC index 1
    lp[t * C + 14] = 5;  // alpha[13] = 'k', CTC index 14
    lp[t * C + 15] = 5;  // alpha[14] = 'm', CTC index 15
  }
  const result = textFromLp(lp, T, C, alpha);
  // Equal probs: greedy picks '0' first (CTC idx 1) but Fmt fails; constrained beam
  // decodes the best FST path. Only chars with high logits survive the beam, so the
  // reachable final-state text is "0.0m" (digits 0/1, '.', 'm' all have logit 5).
  assert(result.text, "0.0m", "textFromLp constrained wins");
  assert(result.method, "constrained", "textFromLp method");
}

{
  const alpha = "0123456789.kms[]/- ";
  const T = 5, C = alpha.length + 1;
  const lp = new Float32Array(T * C).fill(-5);
  for (let t = 0; t < T; t++) {
    lp[t * C + 2] = 5;   // '1'
    lp[t * C + 11] = 5;  // '.'
    lp[t * C + 1] = 5;   // '0'
    lp[t * C + 14] = 5;  // 'k'
    lp[t * C + 15] = 5;  // 'm'
  }
  const c = constrained(lp, T, C, alpha);
  // Beam-pruned best final-state path; '9' has logit -5 and never enters the beam.
  assert(c, "0.0m", "constrained lex greatest");
}

// === IdentityEvidence (StrongDifferences) ===
assert(strongDifferences("ALPHA", "ALPHA", [1, 1, 1, 1, 1], 0), 0, "strongDifferences exact");
assert(strongDifferences("O0L", "0OL", [1, 1, 1], 0), 0, "strongDifferences lookalike same");
assert(strongDifferences("ABC", "XYZ", [1, 1, 1], 0), 3, "strongDifferences all diff");
assert(strongDifferences("A", "AB", [1, 1], 0), 1, "strongDifferences insert");
// C# semantics: an extra confirmed char costs 1 edit but 0 strong-differences
// (only substitutions with margin >= minMarginNats count as strong).
assert(strongDifferences("AB", "A", [1], 0), 0, "strongDifferences delete costs no strong");
assert(strongDifferences("", "A", [1], 0), 1, "strongDifferences empty confirmed is one substitution");
assert(strongDifferences("A", "", [], 0), 0, "strongDifferences empty read");
assert(strongDifferences("A", "AB", [1], 0), 0, "strongDifferences margin len mismatch");
assert(strongDifferences("A", "B", [5.0], 0), 1, "strongDifferences strong sure");
assert(strongDifferences("A", "B", [0.1], 0.2), 0, "strongDifferences weak sure below margin"),
  assert(strongDifferences("AB", "A", [1], 0), 0, "strongDifferences delete not same, no strong");
{
  const diff = strongDifferences("AB", "CD", [5.0, 0.1], 1.0);
  assert(diff, 1, "strongDifferences one sure margin");
  const diff2 = strongDifferences("AB", "CD", [5.0, 5.0], 1.0);
  assert(diff2, 2, "strongDifferences both sure margin");
}

// === sameChar (efficiency groups) ===
assertTrue(sameChar('O', 'O'), "sameChar same");
assertTrue(sameChar('O', '0'), "sameChar 0O group");
assertTrue(sameChar('D', '0'), "sameChar 0O group D");
assertTrue(sameChar('I', '1'), "sameChar 1I7 group");
assertTrue(sameChar('5', 'S'), "sameChar 5S group");
assertTrue(sameChar('8', 'B'), "sameChar 8B group");
assertFalse(sameChar('A', 'B'), "sameChar diff groups");
assertFalse(sameChar('A', '1'), "sameChar not in group");

// === Constants ===
assert(EvidenceMaxKeys, 16, "EvidenceMaxKeys");
assert(EvidenceLlrClip, 4.0, "EvidenceLlrClip");
assert(EvidenceDecideLlr, 2.9444389791664403, "EvidenceDecideLlr");

// === Results ===
console.log(`\nTests: ${passed} passed, ${failed} failed`);
if (failed > 0) { process.exit(1); }
else { console.log("All tests passed"); }
console.log("# done test_iris_name_rules.js");
