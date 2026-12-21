// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const { derive, OVERRIDES } = require("../src/renderer/names/derive");
const manufacturers = require("../src/renderer/names/manufacturers");

// The example from the ticket.
assert.strictEqual(derive("ANVL_Hornet_F7CM_Mk2"), "Anvil Hornet F7CM Mk II");

// Real class ids found in the repo's code and test fixtures.
const real = [
  "ANVL_Hornet_F7CM_Mk2",
  "ANVL_Arrow",
  "ANVL_Lightning_F8C",
  "ANVL_Pisces_Expedition",
  "AEGS_Gladius",
  "AEGS_Idris",
  "AEGS_Sabre_Raven_EX",
  "RSI_Perseus",
  "RSI_Polaris",
  "RSI_Mantis",
  "RSI_Skylark",
  "DRAK_Ironclad",
  "DRAK_Ironclad_Assault",
  "DRAK_Cutlass",
  "DRAK_Cutlass_Black",
  "MISC_Hull_B",
  "ESPR_Talon",
  "MISC_Prospector",
  "ORIG_400i",
  "ORIG_135c",
  "CRUS_Mercury_StarMax",
  "CRUS_Herald",
  "CNOU_Nomad",
  "ARGO_MPX",
  "ARGO_Moa",
  "BANU_Defender",
  "BANU_Stalker",
  "XIAN_Khuraa",
  "GAMA_Railen",
  "TMBL_Raft",
  "KRIG_Revelation",
  "GRIN_Mineralox_M1",
];
const expected = {
  ANVL_Hornet_F7CM_Mk2: "Anvil Hornet F7CM Mk II",
  ANVL_Arrow: "Anvil Arrow",
  ANVL_Lightning_F8C: "Anvil Lightning F8C",
  ANVL_Pisces_Expedition: "Anvil Pisces Expedition",
  AEGS_Gladius: "Aegis Gladius",
  AEGS_Idris: "Aegis Idris",
  AEGS_Sabre_Raven_EX: "Aegis Sabre Raven EX",
  RSI_Perseus: "RSI Perseus",
  RSI_Polaris: "RSI Polaris",
  RSI_Mantis: "RSI Mantis",
  RSI_Skylark: "RSI Skylark",
  DRAK_Ironclad: "Drake Ironclad",
  DRAK_Ironclad_Assault: "Drake Ironclad Assault",
  DRAK_Cutlass: "Drake Cutlass",
  DRAK_Cutlass_Black: "Drake Cutlass Black",
  MISC_Hull_B: "MISC Hull B",
  ESPR_Talon: "Esperia Talon",
  MISC_Prospector: "MISC Prospector",
  ORIG_400i: "Origin 400i",
  ORIG_135c: "Origin 135c",
  CRUS_Mercury_StarMax: "Crusader Mercury StarMax",
  CRUS_Herald: "Crusader Herald",
  CNOU_Nomad: "Consolidated Outland Nomad",
  ARGO_MPX: "Argo MPX",
  ARGO_Moa: "Argo Moa",
  BANU_Defender: "Banu Defender",
  BANU_Stalker: "Banu Stalker",
  XIAN_Khuraa: "Xi'an Khuraa",
  GAMA_Railen: "Gatac Railen",
  TMBL_Raft: "Tumbril Raft",
  KRIG_Revelation: "Kruger Revelation",
  GRIN_Mineralox_M1: "Greycat Mineralox M1",
};
assert.ok(real.length >= 30, "at least 30 real class ids covered");
for (const id of real) {
  assert.strictEqual(derive(id), expected[id], id);
}

// Engine-only and instance suffixes are dropped.
assert.strictEqual(derive("RSI_Perseus_765403341304"), "RSI Perseus");
assert.strictEqual(derive("DRAK_Ironclad_770044276902"), "Drake Ironclad");
assert.strictEqual(derive("ANVL_Hornet_F7CM_Mk2_788976394232"), "Anvil Hornet F7CM Mk II");
assert.strictEqual(derive("DRAK_Cutlass_Black_770044276902"), "Drake Cutlass Black");
assert.strictEqual(derive("AEGS_Gladius_PU"), "Aegis Gladius");
assert.strictEqual(derive("RSI_Polaris_AI"), "RSI Polaris");
assert.strictEqual(derive("CNOU_Nomad_Template"), "Consolidated Outland Nomad");
assert.strictEqual(derive("MISC_Hull_B_PU_AI_880325857029"), "MISC Hull B");
assert.strictEqual(derive("RSI_Polaris_ShipATCDataManager_1"), "RSI Polaris");

// Part ids keep their manufacturer when known, part words read as words.
assert.strictEqual(derive("RSI_Mantis_Seat_Pilot"), "RSI Mantis Seat Pilot");
assert.strictEqual(derive("ANVL_Hornet_Turret_Top"), "Anvil Hornet Turret Top");

// Unknown prefix falls back to the cleaned id (noise stripped, title-cased).
assert.strictEqual(derive("ZZZZ_Mystery_Boat"), "ZZZZ Mystery Boat");
assert.strictEqual(derive("zzzz_mystery_boat_770044276902"), "Zzzz Mystery Boat");
assert.strictEqual(derive("not_a_real_class"), "Not A Real Class");

// Edge cases: empty, null, whitespace, unknown prefix, instance numbers.
assert.strictEqual(derive(""), "");
assert.strictEqual(derive(null), "");
assert.strictEqual(derive(undefined), "");
assert.strictEqual(derive("   "), "");
assert.strictEqual(derive("ANVL_Arrow_1234567890123"), "Anvil Arrow");
assert.strictEqual(derive("  RSI_Skylark  "), "RSI Skylark");

// The manufacturer table only holds public names we wrote ourselves.
assert.ok(Object.keys(manufacturers).length >= 16, "manufacturer table covers known prefixes");
assert.strictEqual(manufacturers.ANVL, "Anvil");
assert.strictEqual(manufacturers.RSI, "RSI");
assert.strictEqual(manufacturers.CNOU, "Consolidated Outland");

// GPL-32C (): the shipped overrides table must start empty of
// real entries and must never hold game-derived strings (comment keys only).
for (const k of Object.keys(OVERRIDES)) {
  assert.ok(!k.startsWith("_"), `override key must be a class id, not a comment: ${k}`);
  assert.strictEqual(typeof OVERRIDES[k], "string");
  assert.ok(OVERRIDES[k].trim(), `override value must be non-empty: ${k}`);
}
assert.strictEqual(Object.keys(OVERRIDES).length, 0, "overrides table ships empty until needed");

// Lookup order is covered by scripts/test_name_overrides.js.

console.log("test_class_derive ok");
console.log("# done test_class_derive.js");