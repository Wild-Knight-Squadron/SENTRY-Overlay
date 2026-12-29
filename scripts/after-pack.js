// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const fs = require("fs");
const path = require("path");
const { writeInstallTypeMarker } = require("../src/main/install-type");
const { writeBuildInfo } = require("./write-build-info");

function targetNames(context) {
  const names = [];
  const targets = context && context.targets;
  if (targets && typeof targets.forEach === "function") {
    targets.forEach((target) => {
      names.push(String((target && target.name) || target || "").toLowerCase());
    });
  } else if (Array.isArray(targets)) {
    for (const target of targets) {
      names.push(String((target && target.name) || target || "").toLowerCase());
    }
  }
  return names.filter(Boolean);
}

function markerForTargets(names) {
  const list = Array.isArray(names) ? names : [];
  if (list.length === 1) {
    const name = list[0];
    if (name === "appimage") return "appimage";
    if (name === "deb") return "deb";
    if (name === "rpm") return "rpm";
    if (name === "tar.gz" || name === "tar.xz" || name === "tar.bz2" || name === "zip") return "tarball";
  }
  return "tarball";
}

// GPL-30 (): every build must carry the license notices.

// Locations inside one unpacked directory (context.appOutDir):
// resources/LICENSE, resources/NOTICE, resources/THIRD-PARTY-NOTICES.md,
// resources/licenses/ - ours, copied by the extraResources block in
// electron-builder.yml (to: is relative to the
// resources directory)
// LICENSE.electron.txt, LICENSES.chromium.html - Electron's own notices,
// shipped in the appOutDir root by the Electron
// distribution (linux/win rename LICENSE to
// LICENSE.electron.txt; macOS keeps LICENSE).
const OUR_RESOURCES = [
  "LICENSE",
  "NOTICE",
  "THIRD-PARTY-NOTICES.md",
  "licenses/",
];
const ELECTRON_ROOT = [
  "LICENSE.electron.txt",
  "LICENSES.chromium.html",
];

function isDirectory(name) {
  return name.endsWith("/");
}

function candidateNames(rootNames) {
  const out = [];
  for (const name of rootNames) {
    if (isDirectory(name)) continue;
    out.push(name);
  }
  return out;
}

// Returns the first existing candidate, or null. Used for the Electron
// root files whose name differs per platform (LICENSE vs LICENSE.electron.txt).
function firstExisting(dir, names) {
  for (const name of names) {
    if (fs.existsSync(path.join(dir, name))) return name;
  }
  return null;
}

// Asserts one unpacked directory (context.appOutDir) carries every required
// item. Throws with a clear message listing every missing item.
function checkLicensePack(appOutDir, platformName) {
  const platform = String(platformName || "");
  const missing = [];

  const resourcesDir = path.join(appOutDir, "resources");
  for (const name of OUR_RESOURCES) {
    const p = path.join(resourcesDir, name);
    const ok = isDirectory(name) ? fs.existsSync(p) && fs.statSync(p).isDirectory() : fs.existsSync(p);
    if (!ok) missing.push(`resources/${name}`);
  }

  // Electron's own notices live in the appOutDir root.
  const electronLicense = platform === "darwin" ? "LICENSE" : "LICENSE.electron.txt";
  const electronLicenseAlt = platform === "darwin" ? "LICENSE.electron.txt" : "LICENSE";
  if (!firstExisting(appOutDir, [electronLicense, electronLicenseAlt])) {
    missing.push("LICENSE.electron.txt");
  }
  if (!fs.existsSync(path.join(appOutDir, "LICENSES.chromium.html"))) {
    missing.push("LICENSES.chromium.html");
  }

  if (missing.length > 0) {
    throw new Error(
      `GPL-30 license packager check failed: missing ${missing.join(", ")} in ${appOutDir}`
    );
  }
  console.log(`GPL-30 license packager check passed for ${appOutDir}`);
  return true;
}

async function afterPack(context) {
  if (!context || !context.appOutDir) return;
  const resDir = path.join(context.appOutDir, "resources");
  // build-info.json goes on every platform that has an appOutDir ().
  writeBuildInfo(resDir);
  // Install-type marker stays linux-only.
  if (context.electronPlatformName === "linux") {
    const type = markerForTargets(targetNames(context));
    writeInstallTypeMarker(resDir, type);
  }
  checkLicensePack(context.appOutDir, context.electronPlatformName);
}

afterPack.targetNames = targetNames;
afterPack.markerForTargets = markerForTargets;
afterPack.checkLicensePack = checkLicensePack;
afterPack.OUR_RESOURCES = OUR_RESOURCES;
afterPack.ELECTRON_ROOT = ELECTRON_ROOT;
module.exports = afterPack;
module.exports.default = afterPack;