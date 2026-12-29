// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const fs = require("fs");
const path = require("path");

function writeBuildInfo(resourcesDir) {
  const packageJsonPath = path.join(__dirname, "..", "package.json");
  const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));

  const version = process.env.BUILD_VERSION || pkg.version || "unknown";
  const sourceCommit = process.env.SOURCE_COMMIT || "unknown";
  const buildDate = new Date().toISOString();

  // Electron version from package.json devDependencies
  const electronVersion = pkg.devDependencies && pkg.devDependencies.electron || "unknown";
  const nodeVersion = process.version;
  const rustcVersion = process.env.RUSTC_VERSION || "unknown";
  // DEV-NEXT-DBG-1: development builds carry a channel marker so the app can
  // default its local debug logging and debug uploads on. Only the exact env
  // value SENTRY_BUILD_CHANNEL=development marks a development build; anything
  // else (including unset) stays stable.
  const channel = process.env.SENTRY_BUILD_CHANNEL === "development" ? "development" : "stable";

  const buildInfo = {
    version,
    source_commit: sourceCommit,
    electron_version: electronVersion,
    node_version: nodeVersion,
    rustc_version: rustcVersion,
    build_date: buildDate,
    channel,
  };

  const outPath = path.join(resourcesDir, "build-info.json");
  fs.writeFileSync(outPath, JSON.stringify(buildInfo, null, 2) + "\n", "utf8");
  console.log("Wrote build-info.json:", outPath);
}

// When run directly, determine resources dir from appPath or default to resources/
if (require.main === module) {
  const resourcesDir = process.argv[2] || path.join(__dirname, "..", "resources");
  writeBuildInfo(resourcesDir);
} else {
  module.exports = { writeBuildInfo };
}
