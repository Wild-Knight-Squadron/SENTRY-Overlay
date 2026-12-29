// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const scriptsDir = __dirname;
const files = fs.readdirSync(scriptsDir)
  .filter((name) => name.startsWith("test_") && name.endsWith(".js"))
  .sort();

// A hung test can drain the event loop and exit 0 with empty stdout.
// Require the last stdout line to be the file's exact completion marker.
const NOT_OK = /\bnot ok\b/;
const TEST_FILE_MS = 120000;

let failed = 0;
// Always finish every test_*.js file. A single failure must not hide later checks.
for (const name of files) {
  const result = spawnSync(process.execPath, [path.join(scriptsDir, name)], {
    cwd: path.join(scriptsDir, ".."),
    encoding: "utf8",
    timeout: TEST_FILE_MS,
    maxBuffer: 12 * 1024 * 1024,
  });
  const stdout = result.stdout || "";
  const stderr = result.stderr || "";
  const combined = `${stdout}${stderr}`.trim();
  const stdoutLines = stdout.replace(/\s+$/, "").split(/\r?\n/);
  const last = stdoutLines[stdoutLines.length - 1] || "";
  const expected = `# done ${name}`;
  const timedOut = Boolean(result.error && result.error.code === "ETIMEDOUT");
  const hasMarker = last === expected;
  const hasNotOk = NOT_OK.test(stdout) || NOT_OK.test(stderr);
  if (result.status === 0 && hasMarker && !timedOut && !hasNotOk) {
    console.log(`ok  ${name}`);
  } else {
    failed += 1;
    if (timedOut) console.error(`FAIL ${name} (timeout)`);
    else if (hasNotOk) console.error(`FAIL ${name} (not ok)`);
    else if (result.status === 0 && !hasMarker) console.error(`FAIL ${name} (missing completion marker)`);
    else console.error(`FAIL ${name} (exit ${result.status})`);
    if (combined) console.error(combined);
    else if (result.error) console.error(result.error.message || result.error);
    const left = files.length - files.indexOf(name) - 1;
    if (left > 0) console.error(`continuing: ${left} test file(s) left`);
  }
}

if (failed) {
  console.error(`${failed} test file(s) failed`);
  process.exit(1);
}
console.log(`all ${files.length} test files passed`);
