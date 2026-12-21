// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const dir = path.join(__dirname, "../src/renderer");
const files = fs.readdirSync(dir).filter((name) => name.endsWith(".js")).sort();
assert.ok(files.includes("app.js"), "app.js is a renderer file");
assert.ok(files.length >= 10, "renderer JS files are present");
for (const name of files) {
  const result = spawnSync(process.execPath, ["--check", path.join(dir, name)], {
    encoding: "utf8",
  });
  assert.strictEqual(
    result.status,
    0,
    `${name} failed node --check\n${result.stderr || result.stdout}`,
  );
}

const appJs = fs.readFileSync(path.join(dir, "app.js"), "utf8");
assert.ok(/function boundSet\(set, max\) \{[\s\S]*?\n\}/.test(appJs), "boundSet is a closed function");
assert.ok(!/function boundSet\(set, max\) \{[\s\S]*?\n\}\n\}/.test(appJs), "no stray brace after boundSet");
assert.ok(!/ocrIgnore\.add\(key\);\s*boundSet\(state\.ocrIgnore/.test(appJs), "false-positive list is not capped");

console.log(`renderer syntax ok (${files.length} files)`);
console.log("# done test_renderer_syntax.js");
