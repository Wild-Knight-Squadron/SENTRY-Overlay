#!/usr/bin/env node

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * GPL-30 (): license packager check tests.
 *
 * Fixture directories exercise scripts/after-pack.js checkLicensePack:
 * - a full unpacked directory passes
 * - one missing item fails with that item named
 * - a missing Chromium file fails
 * - the afterPack hook itself rejects a missing item (build fails)
 *
 * Usage: node scripts/test_package_licenses.js
 * Completion: last line must be "# done test_package_licenses.js"
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const afterPack = require("./after-pack");

let passed = 0;
let failed = 0;
const expectedCount = 14;

function ok(n, msg) {
  process.stdout.write(`ok  test ${n}/${expectedCount}: ${msg}\n`);
  passed++;
}
function fail(n, msg) {
  process.stdout.write(`not ok test ${n}/${expectedCount}: ${msg}\n`);
  failed++;
}

// Build a fake unpacked directory (appOutDir) shaped like electron-builder
// output: resources/ holds our four items, the root holds Electron's notices.
function makeUnpacked(dir, opts) {
  const o = opts || {};
  const resources = path.join(dir, "resources");
  fs.mkdirSync(resources, { recursive: true });
  for (const name of afterPack.OUR_RESOURCES) {
    if (o.skip === name) continue;
    const p = path.join(resources, name);
    if (name.endsWith("/")) fs.mkdirSync(p, { recursive: true });
    else fs.writeFileSync(p, "fixture\n");
  }
  // Electron root notices: linux renames LICENSE to LICENSE.electron.txt.
  if (o.skipRoot !== "LICENSE.electron.txt") {
    fs.writeFileSync(path.join(dir, "LICENSE.electron.txt"), "electron fixture\n");
  }
  if (o.skipRoot !== "LICENSES.chromium.html") {
    fs.writeFileSync(path.join(dir, "LICENSES.chromium.html"), "<html>chromium fixture</html>\n");
  }
  return dir;
}

function freshDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// Test 1: the exported check exists and is a function.
typeof afterPack.checkLicensePack === "function"
  ? ok(1, "checkLicensePack exported from after-pack")
  : fail(1, "checkLicensePack not exported");

// Test 2: a full unpacked directory passes.
{
  const dir = freshDir("sentry-lp-full-");
  makeUnpacked(dir, {});
  let threw = false;
  try { afterPack.checkLicensePack(dir, "linux"); } catch (e) { threw = true; }
  !threw ? ok(2, "full unpacked dir passes") : fail(2, "full dir threw");
  fs.rmSync(dir, { recursive: true, force: true });
}

// Test 3: one missing resource (NOTICE) fails and names it.
{
  const dir = freshDir("sentry-lp-miss-");
  makeUnpacked(dir, { skip: "NOTICE" });
  let msg = "";
  try { afterPack.checkLicensePack(dir, "linux"); } catch (e) { msg = e.message; }
  msg.includes("NOTICE") ? ok(3, "missing NOTICE fails and is named") : fail(3, `message lacked NOTICE: ${msg}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

// Test 4: a missing licenses/ directory fails and names it.
{
  const dir = freshDir("sentry-lp-missdir-");
  makeUnpacked(dir, { skip: "licenses/" });
  let msg = "";
  try { afterPack.checkLicensePack(dir, "linux"); } catch (e) { msg = e.message; }
  msg.includes("licenses/") ? ok(4, "missing licenses/ fails and is named") : fail(4, `message lacked licenses/: ${msg}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

// Test 5: a missing LICENSES.chromium.html fails and names it.
{
  const dir = freshDir("sentry-lp-chromium-");
  makeUnpacked(dir, { skipRoot: "LICENSES.chromium.html" });
  let msg = "";
  try { afterPack.checkLicensePack(dir, "linux"); } catch (e) { msg = e.message; }
  msg.includes("LICENSES.chromium.html") ? ok(5, "missing chromium file fails and is named") : fail(5, `message lacked chromium: ${msg}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

// Test 6: a missing Electron LICENSE.electron.txt fails and names it.
{
  const dir = freshDir("sentry-lp-elec-");
  makeUnpacked(dir, { skipRoot: "LICENSE.electron.txt" });
  let msg = "";
  try { afterPack.checkLicensePack(dir, "linux"); } catch (e) { msg = e.message; }
  msg.includes("LICENSE.electron.txt") ? ok(6, "missing electron license fails and is named") : fail(6, `message lacked electron license: ${msg}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

// Test 7: macOS accepts the plain LICENSE name in the root.
{
  const dir = freshDir("sentry-lp-mac-");
  makeUnpacked(dir, {});
  // Rename to the macOS shape: LICENSE present, LICENSE.electron.txt absent.
  fs.rmSync(path.join(dir, "LICENSE.electron.txt"), { force: true });
  fs.writeFileSync(path.join(dir, "LICENSE"), "electron fixture\n");
  let threw = false;
  try { afterPack.checkLicensePack(dir, "darwin"); } catch (e) { threw = true; }
  !threw ? ok(7, "macOS accepts plain LICENSE in root") : fail(7, "macOS dir threw");
  fs.rmSync(dir, { recursive: true, force: true });
}

// Test 8: multiple missing items are all listed in one message.
{
  const dir = freshDir("sentry-lp-multi-");
  makeUnpacked(dir, { skip: "NOTICE", skipRoot: "LICENSES.chromium.html" });
  let msg = "";
  try { afterPack.checkLicensePack(dir, "linux"); } catch (e) { msg = e.message; }
  (msg.includes("NOTICE") && msg.includes("LICENSES.chromium.html"))
    ? ok(8, "multiple missing items all listed")
    : fail(8, `message missed items: ${msg}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

// Test 9: the afterPack hook rejects a missing item (the build fails).
(async () => {
  const dir = freshDir("sentry-lp-hook-");
  makeUnpacked(dir, { skip: "THIRD-PARTY-NOTICES.md" });
  let threw = false;
  try {
    await afterPack({ appOutDir: dir, electronPlatformName: "linux", targets: ["deb"] });
  } catch (e) { threw = true; }
  threw ? ok(9, "afterPack rejects a missing resource (build fails)") : fail(9, "afterPack did not throw");
  fs.rmSync(dir, { recursive: true, force: true });

  // Test 10: the afterPack hook passes a complete directory and still writes
  // the install-type marker on Linux.
  const dir2 = freshDir("sentry-lp-hookok-");
  makeUnpacked(dir2, {});
  let threw2 = false;
  try {
    await afterPack({ appOutDir: dir2, electronPlatformName: "linux", targets: ["deb"] });
  } catch (e) { threw2 = true; }
  const marker = path.join(dir2, "resources", "install-type");
  (!threw2 && fs.existsSync(marker))
    ? ok(10, "afterPack passes complete dir and writes install-type marker")
    : fail(10, `afterPack ok-path failed: threw=${threw2} marker=${fs.existsSync(marker)}`);
  fs.rmSync(dir2, { recursive: true, force: true });

  // Test 11: afterPack with no appOutDir is a no-op (does not throw).
  let threw3 = false;
  try { await afterPack({}); } catch (e) { threw3 = true; }
  !threw3 ? ok(11, "afterPack without appOutDir is a no-op") : fail(11, "empty context threw");

  // Test 12: the electron-builder.yml extraResources map to the resources
  // directory without a redundant resources/ prefix and point THIRD-PARTY at
  // the docs/ location generated by .
  const yml = fs.readFileSync(path.join(__dirname, "..", "electron-builder.yml"), "utf8");
  const badTo = yml.includes("to: resources/");
  const pointsDocs = yml.includes("from: docs/THIRD-PARTY-NOTICES.md");
  (!badTo && pointsDocs)
    ? ok(12, "extraResources to: has no resources/ prefix; THIRD-PARTY from docs/")
    : fail(12, `yml check: badTo=${badTo} pointsDocs=${pointsDocs}`);

  // Test 13: the required item lists cover our four resources and Electron's
  // two root notices.
  const ourOk = afterPack.OUR_RESOURCES.length === 4
    && afterPack.OUR_RESOURCES[0] === "LICENSE"
    && afterPack.OUR_RESOURCES[1] === "NOTICE"
    && afterPack.OUR_RESOURCES[2] === "THIRD-PARTY-NOTICES.md"
    && afterPack.OUR_RESOURCES[3] === "licenses/";
  const elecOk = afterPack.ELECTRON_ROOT.includes("LICENSE.electron.txt")
    && afterPack.ELECTRON_ROOT.includes("LICENSES.chromium.html");
  (ourOk && elecOk)
    ? ok(13, "OUR_RESOURCES and ELECTRON_ROOT lists complete")
    : fail(13, `lists: our=${JSON.stringify(afterPack.OUR_RESOURCES)} elec=${JSON.stringify(afterPack.ELECTRON_ROOT)}`);

  // Test 14: afterAllArtifactBuild no longer carries a dead license check
  // (the check lives in after-pack.js, which receives appOutDir).
  const aab = fs.readFileSync(path.join(__dirname, "after-all-artifact-build.js"), "utf8");
  const deadCheck = aab.includes("checkLicensePack") || aab.includes("appOutDir");
  !deadCheck ? ok(14, "after-all-artifact-build has no dead license check") : fail(14, "dead check still present");

  console.log(`${passed}/${expectedCount} passed`);
  if (failed > 0) {
    console.log(`${failed} FAILED`);
    console.log("# done test_package_licenses.js");
    process.exit(1);
  } else {
    console.log("all tests passed");
    console.log("# done test_package_licenses.js");
  }
})();