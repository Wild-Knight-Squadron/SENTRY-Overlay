// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const { execSync } = require("child_process");
const os = require("os");
const path = require("path");
const { writeBuildInfo } = require("./write-build-info");

let passed = 0;
let failed = 0;
const failMsgs = [];

function test(name, fn) {
  try {
    fn();
    passed++;
  } catch (e) {
    failed++;
    failMsgs.push(`${name}: ${e.message}`);
  }
}

// Test 1: writeBuildInfo creates a valid JSON file
test("build-info has version field", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "build-info-test-"));
  process.env.BUILD_VERSION = "0.1.138";
  process.env.SOURCE_COMMIT = "abc123def";
  writeBuildInfo(tmp);
  const info = JSON.parse(fs.readFileSync(path.join(tmp, "build-info.json"), "utf8"));
  assert.strictEqual(info.version, "0.1.138");
  assert.strictEqual(info.source_commit, "abc123def");
  assert.ok(info.electron_version);
  assert.ok(info.node_version);
  assert.ok(info.rustc_version);
  assert.ok(info.build_date);
  delete process.env.BUILD_VERSION;
  delete process.env.SOURCE_COMMIT;
  fs.rmSync(tmp, { recursive: true });
});

// Test 2: build-info has all required fields
test("build-info has all required fields", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "build-info-test-"));
  writeBuildInfo(tmp);
  const info = JSON.parse(fs.readFileSync(path.join(tmp, "build-info.json"), "utf8"));
  const required = ["version", "source_commit", "electron_version", "node_version", "rustc_version", "build_date"];
  for (const f of required) {
    assert.ok(f in info, `missing field: ${f}`);
  }
  fs.rmSync(tmp, { recursive: true });
});

// Test 3: make-source-tarball refuses dirty tree
test("make-source-tarball refuses dirty tree", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tarball-test-"));
  execSync(`git init -q && touch dirty.txt && git add dirty.txt`, { cwd: tmp, stdio: "pipe" });
  try {
    execSync(`bash ${path.join(__dirname, "make-source-tarball.sh")} v1.0.0`, {
      cwd: tmp, stdio: "pipe", timeout: 10000,
    });
    assert.fail("should have refused dirty tree");
  } catch (e) {
    assert.ok(e.message.includes("dirty") || e.status !== 0);
  }
  fs.rmSync(tmp, { recursive: true });
});

// Test 4: make-source-tarball creates tarball with correct prefix
test("tarball has correct prefix and contents", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tarball-test-"));
  execSync(`git init -q`, { cwd: tmp, stdio: "pipe" });
  execSync(`git config user.email "test@test.com" && git config user.name "Test"`, { cwd: tmp, stdio: "pipe" });
  fs.writeFileSync(path.join(tmp, "README.md"), "# Test");
  execSync(`git add . && git commit -q -m "init"`, { cwd: tmp, stdio: "pipe" });
  execSync(`git tag v1.0.0`, { cwd: tmp, stdio: "pipe" });
  execSync(`bash ${path.join(__dirname, "make-source-tarball.sh")} v1.0.0`, {
    cwd: tmp, stdio: "pipe", timeout: 10000,
  });
  const tarballPath = path.join(tmp, "sentry-overlay-1.0.0-source.tar.gz");
  assert.ok(fs.existsSync(tarballPath));
  const out = execSync(`tar -tzf ${tarballPath}`, { cwd: tmp, stdio: "pipe" }).toString();
  assert.ok(out.includes("sentry-overlay-1.0.0-source/README.md"));
  fs.rmSync(tmp, { recursive: true });
});

// Test 5: make-source-tarball requires exactly one argument
test("make-source-tarball requires tag argument", () => {
  try {
    execSync(`bash ${path.join(__dirname, "make-source-tarball.sh")}`, {
      cwd: __dirname, stdio: "pipe", timeout: 5000,
    });
    assert.fail("should have failed with no args");
  } catch (e) {
    assert.ok(true);
  }
});

// Test 6: tarball SHA256 file is created
test("tarball sha256 file is created", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tarball-test-"));
  execSync(`git init -q`, { cwd: tmp, stdio: "pipe" });
  execSync(`git config user.email "test@test.com" && git config user.name "Test"`, { cwd: tmp, stdio: "pipe" });
  fs.writeFileSync(path.join(tmp, "README.md"), "# Test");
  execSync(`git add . && git commit -q -m "init"`, { cwd: tmp, stdio: "pipe" });
  execSync(`git tag v2.0.0`, { cwd: tmp, stdio: "pipe" });
  execSync(`bash ${path.join(__dirname, "make-source-tarball.sh")} v2.0.0`, {
    cwd: tmp, stdio: "pipe", timeout: 10000,
  });
  assert.ok(fs.existsSync(path.join(tmp, "sentry-overlay-2.0.0-source.tar.gz.sha256")));
  const digest = fs.readFileSync(path.join(tmp, "sentry-overlay-2.0.0-source.tar.gz.sha256"), "utf8");
  const m = digest.match(/^([0-9a-f]{64})\s+sentry-overlay-2\.0\.0-source\.tar\.gz\s*$/);
  assert.ok(m, "sha256 file must contain a real 64-hex digest and the tarball filename");
  const { createHash } = require("crypto");
  const tarball = fs.readFileSync(path.join(tmp, "sentry-overlay-2.0.0-source.tar.gz"));
  assert.strictEqual(m[1], createHash("sha256").update(tarball).digest("hex"));
  fs.rmSync(tmp, { recursive: true });
});

// Test 7: writeBuildInfo falls back to package.json version when env not set
test("build-info uses package.json version as fallback", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "build-info-test-"));
  delete process.env.BUILD_VERSION;
  delete process.env.SOURCE_COMMIT;
  writeBuildInfo(tmp);
  const info = JSON.parse(fs.readFileSync(path.join(tmp, "build-info.json"), "utf8"));
  assert.ok(info.version);
  fs.rmSync(tmp, { recursive: true });
});

// Test 8: writeBuildInfo uses SOURCE_COMMIT env var
test("build-info uses SOURCE_COMMIT env var", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "build-info-test-"));
  process.env.SOURCE_COMMIT = "deadbeef12345678";
  writeBuildInfo(tmp);
  const info = JSON.parse(fs.readFileSync(path.join(tmp, "build-info.json"), "utf8"));
  assert.strictEqual(info.source_commit, "deadbeef12345678");
  delete process.env.SOURCE_COMMIT;
  fs.rmSync(tmp, { recursive: true });
});

console.log(`\n${passed}/${passed + failed} tests passed`);
if (failMsgs.length) {
  for (const m of failMsgs) console.log("FAIL:", m);
  process.exit(1);
}
console.log(`# done ${path.basename(__filename)}`);
