// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// GPL-32C (): lookup order gate for class-id display names.
// Order: exact override first, then the derived name, then the raw id.
// Also gates the callers that used to read sc-names.json.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const repo = path.join(__dirname, "..");

// The override file is ours and must ship without game-derived entries.
const overridesPath = path.join(repo, "src/renderer/names", "overrides.json");
assert.ok(fs.existsSync(overridesPath), "names/overrides.json must exist");
const overridesDoc = JSON.parse(fs.readFileSync(overridesPath, "utf8"));
assert.ok(overridesDoc && typeof overridesDoc.overrides === "object" && overridesDoc.overrides,
  "overrides.json must hold an overrides object");
for (const k of Object.keys(overridesDoc.overrides)) {
  assert.ok(!k.startsWith("_"), `comment keys go at top level, not inside overrides: ${k}`);
  assert.strictEqual(typeof overridesDoc.overrides[k], "string", `override value must be a string: ${k}`);
  assert.ok(overridesDoc.overrides[k].trim(), `override value must be non-empty: ${k}`);
}

// The deriver applies overrides first (pure function, no I/O). The shipped
// table is empty, so override precedence is proven with the exposed builder.
const deriveMod = require("../src/renderer/names/derive");
assert.ok(deriveMod.OVERRIDES && typeof deriveMod.OVERRIDES === "object", "deriver exports OVERRIDES");
const stub = deriveMod.createDeriver({ ANVL: "Anvil" }, { RSI_Polaris: "Polaris Big" });
assert.strictEqual(stub.derive("RSI_Polaris"), "Polaris Big", "override wins over derived name");
assert.strictEqual(stub.derive("rsi_polaris"), "Polaris Big", "override match is case-insensitive");
assert.strictEqual(stub.derive("ANVL_Arrow"), "Anvil Arrow", "derived name still applies without an override");
assert.strictEqual(stub.derive("ZZZZ_Unknown_Thing"), "ZZZZ Unknown Thing", "cleaned raw id is the last fallback");

// ScNames keeps its API and now routes through the deriver.
const ScNames = require("../src/renderer/sc-names");
assert.strictEqual(typeof ScNames.friendly, "function");
assert.strictEqual(typeof ScNames.shipName, "function");
assert.strictEqual(typeof ScNames.classKey, "function");

// Derived names reach every caller (contact list, nearby ships, kills, party
// view all go through friendly/shipName in main and the renderer).
assert.strictEqual(ScNames.friendly("DRAK_Ironclad_770044276902"), "Drake Ironclad");
assert.strictEqual(ScNames.friendly("ANVL_Hornet_F7CM_Mk2"), "Anvil Hornet F7CM Mk II");
assert.strictEqual(ScNames.friendly("MISC_Hull_B"), "MISC Hull B");
assert.strictEqual(ScNames.friendly("RSI_Polaris_AI"), "RSI Polaris");
assert.strictEqual(ScNames.shipName("ANVL_Arrow"), "Anvil Arrow");
assert.strictEqual(ScNames.shipName("DRAK_Ironclad_Assault"), "Drake Ironclad Assault");

// Raw entity ids stay omitted for narratives, prettified for friendly.
assert.strictEqual(ScNames.shipName("900000000001"), "");
assert.strictEqual(ScNames.friendly("900000000001"), "");
assert.strictEqual(ScNames.friendly(""), "");
assert.strictEqual(ScNames.friendly(null), "");

// Unknown prefixes fall back to the cleaned raw id (readable, not empty).
assert.strictEqual(ScNames.friendly("ZZZZ_Mystery_Boat"), "ZZZZ Mystery Boat");

// Gate: no caller may reference sc-names.json again.
const bannedRefs = [
  "src/main/contacts.js",
  "src/main/area-intel.js",
  "src/renderer/contacts.js",
  "src/renderer/narrative-map.js",
  "src/renderer/sc-names.js",
];
for (const rel of bannedRefs) {
  const src = fs.readFileSync(path.join(repo, rel), "utf8");
  assert.ok(!/sc-names[^)"']*\.json/i.test(src), `caller must not reference sc-names.json: ${rel}`);
}

console.log("test_name_overrides ok");
console.log("# done test_name_overrides.js");