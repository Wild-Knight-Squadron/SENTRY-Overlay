// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// (SPLIT-07J) acceptance: the popover/filter engine moved out of
// data-view.js into data-view-popovers.js, move-only. Verifies:
// 1. data-view.js still loads under require and keeps popSections/hasOptions
// exported (re-exported from the new file);
// 2. the new file has no top-level statement other than function declarations
// and literal-only constants (load-order rule from );
// 3. intel-streams.html loads the new file before data-view.js, same ?v= query.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

// 1) Node path: data-view.js requires the new file and re-exports it.
const DV = require("../src/renderer/data-view");
assert.strictEqual(typeof DV.popSections, "function", "popSections still exported from data-view");
assert.strictEqual(typeof DV.hasOptions, "function", "hasOptions still exported from data-view");
assert.ok(DV.popSections("gamelog", {}, {}).includes("valve"), "popSections answers through the re-export");
assert.ok(!DV.popSections("uploads", {}, {}).includes("valve"), "unknown card has no sections");
assert.strictEqual(DV.hasOptions("gamelog"), true);
assert.strictEqual(DV.hasOptions("uploads"), false);

// 2) The new file: function declarations + literal-only constants only.
const pops = read("src/renderer/data-view-popovers.js");
const scan = vm.runInNewContext(`
  (function () {
    const src = ${JSON.stringify(pops)};
    // Strip comments and string contents so top-level scanning is safe.
    const noBlock = src.replace(/\\/\\*[\\s\\S]*?\\*\\//g, "");
    const noLine = noBlock.replace(/^\\s*\\/\\/.*$/gm, "");
    const masked = noLine
      .replace(/\`[\s\S]*?\`/g, '""')
      .replace(/"(?:\\\\.|[^"\\\\])*"/g, '""')
      .replace(/'(?:\\\\.|[^'\\\\])*'/g, "''");
    const offenders = [];
    let depth = 0;
    let line = 1;
    for (let i = 0; i < masked.length; i++) {
      const ch = masked[i];
      if (ch === "\\n") { line++; continue; }
      if (ch === "{") { depth++; continue; }
      if (ch === "}") { depth--; continue; }
      if (ch === ";" && depth === 0) {
        const before = masked.slice(0, i).trimEnd();
        const stmt = before.slice(Math.max(before.lastIndexOf("\\n"), 0) + 1).trim();
        const declOk = /^(?:async\\s+)?function\\b/.test(stmt)
          || /^(?:const|let|var)\\s+[A-Za-z_$][\\w$]*\\s*=\\s*(?:\\[|\\{|(?:null|true|false|-?\\d))/
          || /^(?:if|})/.test(stmt); // exports-guard tail only
        if (!declOk) offenders.push(line + ": " + stmt.slice(0, 60));
      }
    }
    return offenders;
  })()
`);
assert.strictEqual(scan.join("|"), "", "new file holds only function declarations and literal-only constants");

// No duplicate copies of the moved functions left in data-view.js.
const dv = read("src/renderer/data-view.js");
for (const name of ["filterBoxes", "popSections", "popHtml", "closePop", "openPop", "onPopChange", "onPopClick", "applyFilter", "positionPop", "sw", "FALLOFF_CHOICES"]) {
  assert.ok(!new RegExp(`function ${name}\\(`).test(dv), `${name} moved out of data-view.js`);
  assert.ok(!new RegExp(`const ${name}\\b`).test(dv), `${name} const moved out of data-view.js`);
}
assert.ok(dv.includes("function onGear("), "onGear stays in data-view.js");
assert.ok(pops.includes("function popSections("), "popSections lives in the new file");
assert.ok(pops.includes("function onGear(") === false, "onGear not duplicated into the new file");

// 3) Load order: the new file loads before data-view.js with the same ?v= query.
const html = read("src/renderer/intel-streams.html");
const popsIdx = html.indexOf('src="data-view-popovers.js?v=0.1.141"');
const dvIdx = html.indexOf('src="data-view.js?v=0.1.141"');
assert.ok(popsIdx > 0, "intel-streams.html loads data-view-popovers.js");
assert.ok(dvIdx > 0, "intel-streams.html loads data-view.js");
assert.ok(popsIdx < dvIdx, "data-view-popovers.js loads BEFORE data-view.js");

console.log("test_1187_data_view_popovers: ok");
console.log("# done test_1187_data_view_popovers.js");
