// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  cmpVersion,
  sidecarPath,
  readSidecar,
  writeSidecar,
  buildApplyScript,
  updateApplySupported,
  selectUpdatePayload,
  updateModeFor,
} = require("../src/main/updater-lib");

// Semver: prerelease identifiers rank below the matching release
// (0.1.137-rc2 < 0.1.137). Legacy letter suffixes (0.1.40a) still rank above.
assert.ok(cmpVersion("0.1.16", "0.1.15") > 0);
assert.ok(cmpVersion("0.1.15", "0.1.16") < 0);
assert.ok(cmpVersion("0.1.15", "0.1.15") === 0);
assert.ok(cmpVersion("0.1.40a", "0.1.40") > 0);
assert.ok(cmpVersion("0.1.40", "0.1.40a") < 0);
assert.ok(cmpVersion("0.1.43", "0.1.40a") > 0);
assert.ok(cmpVersion("0.1.137-rc2", "0.1.137") < 0, "prerelease is below the release");
assert.ok(cmpVersion("0.1.137", "0.1.137-rc2") > 0);
assert.ok(cmpVersion("0.1.137-rc1", "0.1.137-rc2") < 0);
assert.strictEqual(cmpVersion("0.1.137-rc2", "0.1.137-rc2"), 0);
assert.ok(cmpVersion("0.1.136", "0.1.137-rc2") > 0, "a lower release still beats a higher prerelease");
assert.ok(cmpVersion("0.1.40.1", "0.1.40") > 0);
// 0.1.40-a is a semver prerelease: it ranks below 0.1.40 and below 0.1.40.1.
assert.ok(cmpVersion("0.1.40", "0.1.40-a") > 0);
assert.ok(cmpVersion("0.1.40.1", "0.1.40-a") > 0);
assert.ok(cmpVersion("0.1.40-a", "0.1.40-b") < 0, "distinct prerelease suffixes keep their letter order");
assert.ok(cmpVersion("0.1.40b", "0.1.40a") > 0);
assert.ok(cmpVersion("0.1.43", "0.1.40.1") > 0);
{
  const oldCmp = (x, y) => {
    const pa = String(x || "0").split(".").map((n) => parseInt(n, 10) || 0);
    const pb = String(y || "0").split(".").map((n) => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i += 1) {
      if ((pa[i] || 0) > (pb[i] || 0)) return 1;
      if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    }
    return 0;
  };
  assert.ok(oldCmp("0.1.40-a", "0.1.40") === 0);
  assert.ok(oldCmp("0.1.40.1", "0.1.40") > 0);
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-upd-"));
  const zip = path.join(dir, "overlay.zip");
  fs.writeFileSync(zip, "x");
  writeSidecar(zip, "abcDEF");
  assert.strictEqual(readSidecar(zip), "abcdef");
  assert.ok(sidecarPath(zip).endsWith(".sha256"));
}

{
  const script = buildApplyScript("C:\\u\\a.zip", "C:\\u\\extract-1", "C:\\app", "C:\\app\\SENTRY Overlay.exe", "C:\\u\\apply.log");
  assert.ok(script.includes("tar.exe"));
  assert.ok(script.includes("robocopy"));
  assert.ok(script.includes("SENTRY Overlay.exe"));
  assert.ok(script.includes("WScript.Sleep 3500"), "wait longer before copy so Electron can release the exe");
  assert.ok(script.includes("OverlayStillRunning") || script.includes("Win32_Process"), "wait until dest exe process exits");
  assert.ok(script.includes("copy attempt"), "retry robocopy");
  assert.ok(script.includes("copy verified"), "verify payload landed");
  assert.ok(script.includes("relaunch ok"), "retry relaunch");
  assert.ok(script.includes("apply.log") || script.includes("LogLine"), "optional apply log");
  assert.ok(script.includes("/R:8"), "robocopy retries locked files");
}

{
  assert.strictEqual(updateApplySupported("win32"), true);
  assert.strictEqual(updateApplySupported("linux"), false);
  assert.strictEqual(updateApplySupported("linux", "appimage"), true);
  assert.strictEqual(updateModeFor("windows"), "apply");
  assert.strictEqual(updateModeFor("appimage"), "apply");
  const payload = selectUpdatePayload({
    version: "0.1.94",
    url: "https://sentry.wildknightsquadron.com/downloads/overlay.zip",
    sha256: "ab".repeat(32),
    linux: {
      appimage: {
        url: "https://sentry.wildknightsquadron.com/downloads/overlay.AppImage",
        sha256: "cd".repeat(32),
      },
    },
  }, "appimage");
  assert.strictEqual(payload.mode, "apply");
  assert.strictEqual(payload.kind, "appimage");
}

console.log("updater tests ok");
console.log("# done test_updater.js");
