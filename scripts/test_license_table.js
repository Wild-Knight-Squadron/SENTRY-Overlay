#!/usr/bin/env node

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// GPL-29 (): tests for scripts/license-table.js.
// Covers: lockfile parsing, npm/cargo/manual row sources, shipped vs
// build-only classification, compatibility flags, the incompatible-license
// fixture (script must exit 1), JSON output, markdown output, and the
// no-network guarantee (the script never spawns npm).

"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const SCRIPT = path.join(__dirname, "license-table.js");
const TOOL = require(SCRIPT);

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (e) {
    failed++;
    console.log(`FAIL: ${name}`);
    console.log(`  ${e.message}`);
  }
}

// ---- fixture helpers ----

function makeFixture(dir, lockPkgs) {
  fs.mkdirSync(dir, { recursive: true });
  const packages = { "": { name: "fixture", version: "1.0.0", license: "MIT" } };
  for (const [key, entry] of Object.entries(lockPkgs)) {
    packages[`node_modules/${key}`] = entry;
  }
  fs.writeFileSync(path.join(dir, "package-lock.json"), JSON.stringify({
    name: "fixture", lockfileVersion: 3, packages,
  }, null, 2));
}

function makeInstalledPkg(dir, name, license, withLicenseFile) {
  const p = path.join(dir, "node_modules", name);
  fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, "package.json"), JSON.stringify({ name, version: "1.0.0", license }));
  if (withLicenseFile) {
    fs.writeFileSync(path.join(p, "LICENSE"), `Fixture license text for ${name}.\n`);
  }
}

function tmpDir(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `lic-table-${tag}-`));
}

// ---- pure-function tests ----

test("compatibility: MIT is yes", () => {
  assert.strictEqual(TOOL.compatibility("MIT"), "yes");
});

test("compatibility: GPL-3.0-only is yes (the overlay itself is GPL-3.0-only)", () => {
  assert.strictEqual(TOOL.compatibility("GPL-3.0-only"), "yes");
});

test("compatibility: GPL-2.0-only is no", () => {
  assert.strictEqual(TOOL.compatibility("GPL-2.0-only"), "no");
});

test("compatibility: SSPL is no", () => {
  assert.strictEqual(TOOL.compatibility("SSPL-1.0"), "no");
});

test("compatibility: CC-BY-NC-4.0 is no", () => {
  assert.strictEqual(TOOL.compatibility("CC-BY-NC-4.0"), "no");
});

test("compatibility: dual MIT OR Apache-2.0 is yes", () => {
  assert.strictEqual(TOOL.compatibility("MIT OR Apache-2.0"), "yes");
});

test("compatibility: dual GPL-2.0-only OR MIT is no (incompatible part taints)", () => {
  assert.strictEqual(TOOL.compatibility("GPL-2.0-only OR MIT"), "no");
});

test("compatibility: unknown spelling is unknown", () => {
  assert.strictEqual(TOOL.compatibility("Proprietary Widget EULA"), "unknown");
});

test("compatibility: empty is unknown", () => {
  assert.strictEqual(TOOL.compatibility(""), "unknown");
  assert.strictEqual(TOOL.compatibility(null), "unknown");
});

test("compatibility: case-insensitive", () => {
  assert.strictEqual(TOOL.compatibility("mit"), "yes");
  assert.strictEqual(TOOL.compatibility("Apache-2.0"), "yes");
  assert.strictEqual(TOOL.compatibility("gpl-2.0-only"), "no");
});

// ---- lockfile tests ----

test("lockfile: non-dev deps are shipped, dev deps build-only", () => {
  const dir = tmpDir("lock");
  try {
    makeFixture(dir, {
      "runtime-pkg": { version: "1.0.0", resolved: "x", dependencies: {} },
      "dev-pkg": { version: "2.0.0", dev: true },
    });
    makeInstalledPkg(dir, "runtime-pkg", "MIT", true);
    makeInstalledPkg(dir, "dev-pkg", "ISC", false);
    const { rows } = TOOL.buildRows(dir);
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    assert.strictEqual(byName["runtime-pkg"].shipped, true);
    assert.strictEqual(byName["dev-pkg"].shipped, false);
    assert.strictEqual(byName["runtime-pkg"].licenseField, "MIT");
    assert.strictEqual(byName["dev-pkg"].licenseField, "ISC");
    assert.strictEqual(byName["runtime-pkg"].licenseTextSource, "node_modules/runtime-pkg/LICENSE");
    assert.strictEqual(byName["dev-pkg"].licenseTextSource, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("lockfile: missing installed package.json yields unknown license", () => {
  const dir = tmpDir("missing");
  try {
    makeFixture(dir, { "ghost": { version: "9.9.9" } });
    const { rows } = TOOL.buildRows(dir);
    const ghost = rows.find((r) => r.name === "ghost");
    assert.ok(ghost, "ghost row missing");
    assert.strictEqual(ghost.licenseField, null);
    assert.strictEqual(ghost.gpl3OnlyCompatible, "unknown");
    assert.strictEqual(ghost.flag, "unknown license");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("lockfile: dual license field is kept verbatim", () => {
  const dir = tmpDir("dual");
  try {
    makeFixture(dir, { "dual-pkg": { version: "1.0.0" } });
    makeInstalledPkg(dir, "dual-pkg", "(MIT OR CC0-1.0)", false);
    const { rows } = TOOL.buildRows(dir);
    const dual = rows.find((r) => r.name === "dual-pkg");
    assert.strictEqual(dual.licenseField, "(MIT OR CC0-1.0)");
    assert.strictEqual(dual.gpl3OnlyCompatible, "yes");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- manual rows ----

test("manual rows: every ticket-named component is present", () => {
  const dir = tmpDir("manual");
  try {
    makeFixture(dir, {});
    const { rows } = TOOL.buildRows(dir);
    const names = rows.map((r) => r.name);
    for (const needed of [
      "electron", "chromium-third-party-code", "tesseract.js-worker",
      "tesseract.js-core", "tesseract-eng-traineddata", "share-tech-mono-font",
      "iris-models", "overlay-icons",
    ]) {
      assert.ok(names.includes(needed), `missing manual row: ${needed}`);
    }
    // sc-names.json was removed from the shipped tree in 0.1.137 ();
    // the ticket correction says to drop its row.
    assert.ok(!names.includes("sc-names.json"), "sc-names.json row must be dropped");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("manual rows: electron manual row overrides the lock row", () => {
  const dir = tmpDir("dedupe");
  try {
    makeFixture(dir, { electron: { version: "31.7.7", dev: true } });
    makeInstalledPkg(dir, "electron", "MIT", true);
    const { rows } = TOOL.buildRows(dir);
    const electron = rows.filter((r) => r.name === "electron");
    assert.strictEqual(electron.length, 1, "electron must appear once");
    assert.strictEqual(electron[0].origin, "manual");
    assert.strictEqual(electron[0].shipped, true, "electron ships in every package");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("manual rows: iris-models is GPL-3.0-only and compatible", () => {
  const dir = tmpDir("iris");
  try {
    makeFixture(dir, {});
    const { rows } = TOOL.buildRows(dir);
    const iris = rows.find((r) => r.name === "iris-models");
    assert.strictEqual(iris.licenseField, "GPL-3.0-only");
    assert.strictEqual(iris.gpl3OnlyCompatible, "yes");
    assert.strictEqual(iris.flag, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- cargo rows ----

test("cargo: crates parsed when Cargo.lock exists", () => {
  const dir = tmpDir("cargo");
  try {
    makeFixture(dir, {});
    fs.mkdirSync(path.join(dir, "native", "iris-wasm"), { recursive: true });
    fs.writeFileSync(path.join(dir, "native", "iris-wasm", "Cargo.lock"), `
[[package]]
name = "serde"
version = "1.0.200"
source = "registry+x"

[[package]]
name = "wasm-bindgen"
version = "0.2.90"
`);
    const { rows, cargoPresent } = TOOL.buildRows(dir);
    assert.strictEqual(cargoPresent, true);
    const names = rows.map((r) => r.name);
    assert.ok(names.includes("serde") && names.includes("wasm-bindgen"));
    const serde = rows.find((r) => r.name === "serde");
    assert.strictEqual(serde.origin, "cargo");
    assert.strictEqual(serde.shipped, true);
    assert.strictEqual(serde.gpl3OnlyCompatible, "unknown");
    assert.strictEqual(serde.flag, "unknown license");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("cargo: absent Cargo.lock means no crate rows and cargoPresent false", () => {
  const dir = tmpDir("nocargo");
  try {
    makeFixture(dir, {});
    const { cargoPresent } = TOOL.buildRows(dir);
    assert.strictEqual(cargoPresent, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- rendering ----

test("renderJson: totals match rows", () => {
  const dir = tmpDir("json");
  try {
    makeFixture(dir, { "a-pkg": { version: "1.0.0" }, "d-pkg": { version: "1.0.0", dev: true } });
    makeInstalledPkg(dir, "a-pkg", "MIT", false);
    makeInstalledPkg(dir, "d-pkg", "MIT", false);
    const { rows } = TOOL.buildRows(dir);
    const parsed = JSON.parse(TOOL.renderJson(rows, false));
    assert.strictEqual(parsed.totals.rows, parsed.rows.length);
    assert.strictEqual(parsed.totals.shipped + parsed.totals.buildOnly, parsed.totals.rows);
    for (const r of parsed.rows) {
      assert.ok(["shipped", "build-only"].includes(r.shipped));
      assert.ok(["yes", "no", "unknown"].includes(r.gpl3OnlyCompatible));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("renderMarkdown: table header and license text sections", () => {
  const dir = tmpDir("md");
  try {
    makeFixture(dir, { "mit-pkg": { version: "1.0.0" } });
    makeInstalledPkg(dir, "mit-pkg", "MIT", true);
    const { rows } = TOOL.buildRows(dir);
    const md = TOOL.renderMarkdown(rows, false);
    assert.ok(md.includes("| Component | Version | SPDX id | Shipped / build-only | GPL-3.0-only compatible | License text source | Flag |"));
    assert.ok(md.includes("## License texts"));
    assert.ok(md.includes("### mit"), "MIT standard text section missing");
    // Build-only rows do not need full texts.
    assert.ok(!md.includes("### isc"), "build-only license text must not be embedded");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("renderMarkdown: license texts de-duplicated", () => {
  const dir = tmpDir("dedupe-md");
  try {
    makeFixture(dir, {
      "m1": { version: "1.0.0" }, "m2": { version: "1.0.0" }, "m3": { version: "1.0.0" },
    });
    makeInstalledPkg(dir, "m1", "MIT", false);
    makeInstalledPkg(dir, "m2", "MIT", false);
    makeInstalledPkg(dir, "m3", "ISC", false);
    const { rows } = TOOL.buildRows(dir);
    const md = TOOL.renderMarkdown(rows, false);
    const mitSections = (md.match(/^### mit$/gm) || []).length;
    assert.strictEqual(mitSections, 1, "MIT text must appear exactly once");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- CLI tests (spawn the script on a fixture tree) ----

function runScript(args, opts) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    timeout: 30000,
    cwd: (opts && opts.cwd) || path.join(__dirname, ".."),
    env: process.env,
  });
}

test("cli: clean fixture exits 0 and writes docs", () => {
  const dir = tmpDir("cli-ok");
  try {
    makeFixture(dir, { "ok-pkg": { version: "1.0.0" } });
    makeInstalledPkg(dir, "ok-pkg", "MIT", true);
    const r = runScript(["--root", dir, "--write"]);
    assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.ok(fs.existsSync(path.join(dir, "docs", "third-party-licenses.json")));
    assert.ok(fs.existsSync(path.join(dir, "docs", "THIRD-PARTY-NOTICES.md")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("cli: incompatible-license fixture exits 1", () => {
  const dir = tmpDir("cli-bad");
  try {
    makeFixture(dir, { "sspl-pkg": { version: "1.0.0" }, "gpl2-pkg": { version: "1.0.0" }, "nc-pkg": { version: "1.0.0" } });
    makeInstalledPkg(dir, "sspl-pkg", "SSPL-1.0", false);
    makeInstalledPkg(dir, "gpl2-pkg", "GPL-2.0-only", false);
    makeInstalledPkg(dir, "nc-pkg", "CC-BY-NC-4.0", false);
    const r = runScript(["--root", dir, "--write"]);
    assert.strictEqual(r.status, 1, `expected exit 1, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.ok(r.stdout.includes("FLAGGED: sspl-pkg"), "sspl row not flagged in output");
    assert.ok(r.stdout.includes("FLAGGED: gpl2-pkg"), "gpl2 row not flagged in output");
    assert.ok(r.stdout.includes("FLAGGED: nc-pkg"), "cc-by-nc row not flagged in output");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("cli: unknown-license fixture exits 1", () => {
  const dir = tmpDir("cli-unknown");
  try {
    makeFixture(dir, { "weird-pkg": { version: "1.0.0" } });
    makeInstalledPkg(dir, "weird-pkg", "Some Custom EULA v2", false);
    const r = runScript(["--root", dir, "--write"]);
    assert.strictEqual(r.status, 1, `expected exit 1, got ${r.status}`);
    assert.ok(r.stdout.includes("FLAGGED: weird-pkg"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("cli: --check does not overwrite docs when flagged", () => {
  const dir = tmpDir("cli-check");
  try {
    makeFixture(dir, { "bad-pkg": { version: "1.0.0" } });
    makeInstalledPkg(dir, "bad-pkg", "SSPL-1.0", false);
    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.writeFileSync(path.join(dir, "docs", "THIRD-PARTY-NOTICES.md"), "previous content\n");
    const r = runScript(["--root", dir, "--check"]);
    assert.strictEqual(r.status, 1);
    assert.strictEqual(fs.readFileSync(path.join(dir, "docs", "THIRD-PARTY-NOTICES.md"), "utf-8"), "previous content\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("cli: --summary prints totals without writing", () => {
  const dir = tmpDir("cli-summary");
  try {
    makeFixture(dir, { "s-pkg": { version: "1.0.0" } });
    makeInstalledPkg(dir, "s-pkg", "MIT", false);
    const r = runScript(["--root", dir, "--summary"]);
    assert.strictEqual(r.status, 0);
    assert.ok(r.stdout.includes("rows:"));
    assert.ok(!fs.existsSync(path.join(dir, "docs")), "summary must not write docs");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("cli: unknown flag exits 2", () => {
  const r = runScript(["--bogus-flag"]);
  assert.strictEqual(r.status, 2);
});

test("cli: script source never spawns npm (offline guarantee)", () => {
  const src = fs.readFileSync(SCRIPT, "utf8");
  assert.ok(!src.includes("spawnSync(\"npm\""), "generator must not call npm");
  assert.ok(!src.includes("execSync(\"npm\""), "generator must not call npm");
  assert.ok(!/https?:\/\/(registry|npmjs)/.test(src), "generator must not reference the npm registry");
});

test("cli: real repo tree produces a complete table", () => {
  const repoRoot = path.join(__dirname, "..");
  const r = runScript(["--root", repoRoot, "--summary"]);
  assert.strictEqual(r.status, 0, `real tree should be clean\n${r.stdout}\n${r.stderr}`);
  const m = r.stdout.match(/rows: (\d+) \(shipped: (\d+), build-only: (\d+), flagged: (\d+)\)/);
  assert.ok(m, "totals line missing");
  const [, rows, shipped, buildOnly, flagged] = m.map(Number);
  assert.ok(rows > 100, `expected >100 rows, got ${rows}`);
  assert.strictEqual(flagged, 0, "real tree must have no flagged rows");
  assert.ok(shipped > 0 && buildOnly > 0, "both categories must be populated");
});

// ---- summary ----

console.log(`\n${passed}/${passed + failed} tests pass`);
if (failed > 0) process.exit(1);
console.log(`# done test_license_table.js`);
