// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { friendly, shipName, classKey } = require("../src/renderer/sc-names");

// GPL-32A (): the sc-names data tables are gone. Lookups must
// return the raw class id, prettified where safe, and never crash.

// GPL-32C (): lookups now go through the deriver in names/derive.js.
// Unknown ids come back prettified (readable words), never crash.
assert.strictEqual(shipName("900000000001"), "");

// Prettified fallback: manufacturer code + words, no trailing numeric id.
assert.strictEqual(friendly("DRAK_Ironclad"), "Drake Ironclad");
assert.strictEqual(friendly("DRAK_Ironclad_770044276902"), "Drake Ironclad");
assert.strictEqual(friendly("AEGS_Sabre_Raven_EX"), "Aegis Sabre Raven EX");
assert.strictEqual(friendly("not_a_real_class"), "Not A Real Class");
assert.strictEqual(friendly(""), "");
assert.strictEqual(friendly(null), "");

// classKey strips long numeric suffixes only.
assert.strictEqual(classKey("DRAK_Ironclad_770044276902"), "DRAK_Ironclad");
assert.strictEqual(classKey("  RSI_Skylark  "), "RSI_Skylark");

// No game-derived data may remain in the tree (GPL-32A decision, ).
const repo = path.join(__dirname, "..");
const banned = [
  "src/renderer/sc-names.json",
  "src/renderer/sc-names-held.json",
  "scripts/build_sc_names.py",
];
for (const rel of banned) {
  assert.ok(!fs.existsSync(path.join(repo, rel)), `banned file is back: ${rel}`);
}

// GPL-33 (): the export exclude list must keep the StarStrings
// name data (and the stale rebuild tooling) out of the public tree even
// if a stray rebuild recreates the files. This section needs the private
// export tooling, so it is skipped in the public source tree (which has
// no scripts/export/); the banned-file check above still runs there.
const excludeFile = path.join(repo, "scripts", "export", "exclude.txt");
if (fs.existsSync(excludeFile)) {
  const excludeLines = fs
    .readFileSync(excludeFile, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  for (const rel of [
    "src/renderer/sc-names.json",
    "src/renderer/sc-names-held.json",
    "scripts/build_sc_names.py",
    "scripts/test_build_sc_names.py",
  ]) {
    assert.ok(excludeLines.includes(rel), `export exclude.txt must list ${rel} (GPL-33)`);
  }
}

console.log("test_sc_names ok");
console.log("# done test_sc_names.js");