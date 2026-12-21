// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { writeInstallTypeMarker } = require("../src/main/install-type");

function findResourcesDir(root) {
  const opt = path.join(root, "opt");
  if (!fs.existsSync(opt)) return "";
  for (const name of fs.readdirSync(opt)) {
    const resources = path.join(opt, name, "resources");
    if (fs.existsSync(resources) && fs.statSync(resources).isDirectory()) return resources;
  }
  return "";
}

function refreshMd5sums(root, file) {
  const sums = path.join(root, "DEBIAN", "md5sums");
  if (!fs.existsSync(sums)) return;
  const rel = path.relative(root, file).split(path.sep).join("/");
  const digest = crypto.createHash("md5").update(fs.readFileSync(file)).digest("hex");
  const lines = fs.readFileSync(sums, "utf8").split("\n").filter(Boolean);
  let found = false;
  const out = lines.map((line) => {
    const name = line.replace(/^[a-f0-9]{32}\s+/, "");
    if (name === rel) { found = true; return `${digest}  ${rel}`; }
    return line;
  });
  if (!found) out.push(`${digest}  ${rel}`);
  fs.writeFileSync(sums, `${out.join("\n")}\n`, "utf8");
}

function injectDebMarker(debPath, type) {
  if (!debPath || !fs.existsSync(debPath)) return false;
  try {
    execFileSync("dpkg-deb", ["--version"], { stdio: "ignore" });
  } catch {
    return false;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-deb-"));
  try {
    execFileSync("dpkg-deb", ["-R", debPath, tmp], { stdio: "pipe" });
    const resources = findResourcesDir(tmp);
    if (!resources) return false;
    const marker = writeInstallTypeMarker(resources, type);
    refreshMd5sums(tmp, marker);
    // --root-owner-group: the unpacked tree is owned by the build user; the
    // rebuilt package must still install root:root files.
    execFileSync("dpkg-deb", ["--root-owner-group", "-Zxz", "-b", tmp, debPath], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function afterAllArtifactBuild(buildResult) {
  const paths = (buildResult && buildResult.artifactPaths) || [];
  for (const file of paths) {
    if (String(file).toLowerCase().endsWith(".deb")) {
      injectDebMarker(file, "deb");
    }
  }
  return paths;
}

afterAllArtifactBuild.injectDebMarker = injectDebMarker;
afterAllArtifactBuild.findResourcesDir = findResourcesDir;
module.exports = afterAllArtifactBuild;
module.exports.default = afterAllArtifactBuild;