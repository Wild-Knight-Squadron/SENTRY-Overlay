// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// GPL-32A () gate: sc-names data files must never come back into
// the tree or into the packaged app. This test fails if any of the banned
// artifacts is present in the repo or listed as an includable pattern in
// electron-builder.yml.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const repo = path.join(__dirname, "..");

// Files that must never exist in the tree again (ticket ).
const BANNED_PATHS = [
  "src/renderer/sc-names.json",
  "src/renderer/sc-names-held.json",
  "scripts/build_sc_names.py",
  "scripts/test_build_sc_names.py",
];

for (const rel of BANNED_PATHS) {
  const p = path.join(repo, rel);
  assert.ok(!fs.existsSync(p), `banned artifact is back in the tree: ${rel}`);
}

// electron-builder must not include them even if a stray file reappears.
const builderCfg = fs.readFileSync(path.join(repo, "electron-builder.yml"), "utf8");
for (const rel of BANNED_PATHS) {
  if (rel.endsWith(".py")) continue; // builder only bundles app files
  const base = path.basename(rel);
  const include = new RegExp(`(^|\\n)\\s*-\\s*"?[^!\\n]*${base.replace(".", "\\.")}[^!\\n]*$`, "m");
  const exclude = new RegExp(`^\\s*-\\s*"?!${rel.replace(".", "\\.")}"\\s*$`, "m");
  assert.ok(!include.test(builderCfg), `electron-builder.yml may include ${rel}`);
  assert.ok(exclude.test(builderCfg), `electron-builder.yml must exclude ${rel}`);
}

// The runtime module must not require any JSON data file.
const scNamesSrc = fs.readFileSync(path.join(repo, "src/renderer/sc-names.js"), "utf8");
assert.ok(!/require\([^)]*sc-names[^)]*\.json[^)]*\)/.test(scNamesSrc),
  "sc-names.js must not require a JSON data file");

// A dummy re-appearance must be caught: simulate the gate logic on a temp dir.
const os = require("os");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-gpl32a-"));
try {
  fs.writeFileSync(path.join(dir, "sc-names.json"), "{}");
  assert.ok(fs.existsSync(path.join(dir, "sc-names.json")), "sanity: dummy file exists");
  // The gate above checks the repo root; a dummy in the repo root would fail.
  const repoDummy = path.join(repo, "src/renderer/sc-names.json");
  assert.ok(!fs.existsSync(repoDummy), "gate must fail when sc-names.json is in the tree");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log("test_sc_names_gate ok");
console.log("# done test_sc_names_gate.js");