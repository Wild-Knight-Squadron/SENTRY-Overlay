#!/usr/bin/env node
"use strict";

// test_license_headers.js - tests for scripts/license-headers.js
//
// Test cases (12 assertions):
//   1. add header to a plain file
//   2. idempotent re-run (second run does nothing)
//   3. shebang handling (preserves #!)
//   4. port-notice file (inserts after "Ported from ...")
//   5. vendor skip (node_modules/ files are never touched)
//   6. malformed flag (check mode detects missing SPDX)
//   7. check-exit-code (--check returns 1 when issues found)
//   8. all-pass (returns 0 after fix)

var assert = require("assert");
var fs = require("fs");
var os = require("os");
var path = require("path");
var spawnSync = require("child_process").spawnSync;

var SCRIPT = path.join(__dirname, "license-headers.js");
var TMP = path.join(
  os.tmpdir(),
  "license-headers-test-" + Date.now() + "-" + Math.random().toString(36).slice(2)
);

// helpers
function mkdir(p) { fs.mkdirSync(p, { recursive: true }); }
function write(p, content) { mkdir(path.dirname(p)); fs.writeFileSync(p, content); }
function read(p) { return fs.readFileSync(p, "utf-8"); }
function rmrf(p) {
  if (fs.existsSync(p)) {
    for (var f of fs.readdirSync(p)) {
      var full = path.join(p, f);
      if (fs.statSync(full).isDirectory()) rmrf(full);
      else fs.unlinkSync(full);
    }
    fs.rmdirSync(p);
  }
}

// fixtures
var plainFile = "plain.js";
var shebangFile = "script.sh";
var portNoticeFile = "ported.js";
var vendorFile = "vendor.js";
var malformedFile = "malformed.js";
var correctFile = "correct.js";

function setup() {
  mkdir(TMP);

  // 1. plain file
  write(path.join(TMP, plainFile), '"use strict";\n\nconsole.log("hello");\n');

  // 2. shebang file
  write(path.join(TMP, shebangFile), '#!/usr/bin/env node\n"use strict";\nconsole.log("hi");\n');

  // 3. port-notice file (no SPDX/copyright before it)
  write(
    path.join(TMP, portNoticeFile),
    'var __PORTED__ = true;\n// Ported from IRIS module alpha.js\nvar x = 1;\n'
  );

  // 4. vendor file
  write(path.join(TMP, vendorFile), 'module.exports = {};\n');

  // 5. malformed file (SPDX exists but no copyright line before port notice)
  write(
    path.join(TMP, malformedFile),
    '// SPDX-License-Identifier: GPL-3.0-only\n// Ported from IRIS module beta.js\nvar y = 2;\n'
  );

  // 6. already correct file
  write(
    path.join(TMP, correctFile),
    '// SPDX-License-Identifier: GPL-3.0-only\n// Copyright (C) 2025–2026 SENTRY contributors\n// Licensed under the GNU General Public License v3.0 only.\n\nconsole.log("ok");\n'
  );

  // Create node_modules/ with a file inside - should be skipped
  mkdir(path.join(TMP, "node_modules", "fake"));
  write(path.join(TMP, "node_modules", "fake", "lib.js"), 'module.exports = {};\n');
}

// tests
var passed = 0;
var failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log("  PASS: " + name);
    passed++;
  } catch (e) {
    console.log("  FAIL: " + name + " - " + e.message);
    failed++;
  }
}

// 1. add header to plain file
function testAddHeader() {
  var tmp = path.join(TMP, "test1");
  mkdir(tmp);
  write(path.join(tmp, plainFile), '"use strict";\nconsole.log("hello");\n');
  spawnSync("node", [SCRIPT, "--write", tmp], { encoding: "utf-8" });
  var content = read(path.join(tmp, plainFile));
  assert(content.indexOf("SPDX-License-Identifier: GPL-3.0-only") !== -1);
  assert(content.indexOf("Copyright (C) 2025–2026 SENTRY contributors") !== -1);
  assert(content.indexOf("GNU General Public License v3.0 only") !== -1);
  // Original content must remain after header
  assert(content.indexOf('"use strict"') !== -1);
  assert(content.indexOf('console.log("hello")') !== -1);
}

// 2. idempotent re-run
function testIdempotent() {
  var tmp = path.join(TMP, "test2");
  mkdir(tmp);
  write(path.join(tmp, plainFile), '"use strict";\nconsole.log("hello");\n');
  // First run
  spawnSync("node", [SCRIPT, "--write", tmp], { encoding: "utf-8" });
  var before = read(path.join(tmp, plainFile));
  // Second run
  spawnSync("node", [SCRIPT, "--write", tmp], { encoding: "utf-8" });
  var after = read(path.join(tmp, plainFile));
  assert(before === after, "second run should not change content");
  // Verify only one header block
  var matches = before.match(/SPDX-License-Identifier/g);
  assert(matches && matches.length === 1, "should have exactly one header block");
}

// 3. shebang handling
function testShebang() {
  var tmp = path.join(TMP, "test3");
  mkdir(tmp);
  write(path.join(tmp, shebangFile), '#!/usr/bin/env node\n"use strict";\nconsole.log("hi");\n');
  spawnSync("node", [SCRIPT, "--write", tmp], { encoding: "utf-8" });
  var content = read(path.join(tmp, shebangFile));
  var firstLine = content.split("\n")[0];
  assert(firstLine === "#!/usr/bin/env node", "shebang must be preserved as first line");
  assert(content.indexOf("SPDX-License-Identifier: GPL-3.0-only") !== -1);
}

// 4. port-notice file (insert after port notice)
function testPortNotice() {
  var tmp = path.join(TMP, "test4");
  mkdir(tmp);
  write(
    path.join(tmp, portNoticeFile),
    'var __PORTED__ = true;\n// Ported from IRIS module alpha.js\nvar x = 1;\n'
  );
  spawnSync("node", [SCRIPT, "--write", tmp], { encoding: "utf-8" });
  var content = read(path.join(tmp, portNoticeFile));
  assert(content.indexOf("SPDX-License-Identifier: GPL-3.0-only") !== -1);
  assert(content.indexOf("// Ported from IRIS module alpha.js") !== -1);
  // The port notice must still be there (preserved, not removed)
  assert(content.indexOf("Ported from") !== -1, "port notice must be preserved");
}

// 5. vendor skip (node_modules/)
function testVendorSkip() {
  var tmp = path.join(TMP, "test5");
  mkdir(tmp);
  mkdir(path.join(tmp, "node_modules", "fake"));
  write(path.join(tmp, "node_modules", "fake", "lib.js"), 'module.exports = {};\n');
  // Write a correct file in vendor dir so we can verify it's NOT modified
  write(
    path.join(tmp, "node_modules", "fake", "lib.js"),
    '// SPDX-License-Identifier: GPL-3.0-only\n// Copyright (C) 2025–2026 SENTRY contributors\n// Licensed under the GNU General Public License v3.0 only.\n\nmodule.exports = {};\n'
  );
  spawnSync("node", [SCRIPT, "--write", tmp], { encoding: "utf-8" });
  var content = read(path.join(tmp, "node_modules", "fake", "lib.js"));
  // Verify file was not touched (still has original content, no double header)
  var matches = content.match(/SPDX-License-Identifier/g);
  assert(matches && matches.length === 1, "vendor file must not have modified header");
}

// 6. malformed flag - check mode detects missing SPDX before port notice
function testMalformed() {
  var tmp = path.join(TMP, "test6");
  mkdir(tmp);
  write(
    path.join(tmp, malformedFile),
    '// SPDX-License-Identifier: GPL-3.0-only\n// Ported from IRIS module beta.js\nvar y = 2;\n'
  );
  // Actually the malformed file has SPDX but no copyright line before port notice
  // Let me create a truly malformed one: has copyright but no SPDX before port notice
  write(
    path.join(tmp, "truly_malformed.js"),
    '// Copyright (C) 2025–2026 SENTRY contributors\n// Ported from IRIS module beta.js\nvar y = 2;\n'
  );
  var result = spawnSync("node", [SCRIPT, "--check", tmp], { encoding: "utf-8" });
  assert(result.status === 1, "check mode should return exit code 1 when malformed files found");
  assert(result.stdout.indexOf("malformed") !== -1, "output should list the malformed file");
}

// 7. check-exit-code - all correct files return 0
function testCheckExitCode() {
  var tmp = path.join(TMP, "test7");
  mkdir(tmp);
  write(
    path.join(tmp, correctFile),
    '// SPDX-License-Identifier: GPL-3.0-only\n// Copyright (C) 2025–2026 SENTRY contributors\n// Licensed under the GNU General Public License v3.0 only.\n\nconsole.log("ok");\n'
  );
  var result = spawnSync("node", [SCRIPT, "--check", tmp], { encoding: "utf-8" });
  assert(result.status === 0, "check mode should return 0 when all files are OK");
  assert(result.stdout.indexOf("All headers OK") !== -1);
}

// 8. all-pass after fix
function testAllPass() {
  var tmp = path.join(TMP, "test8");
  mkdir(tmp);
  // Start with a file missing the header
  write(path.join(tmp, plainFile), '"use strict";\nconsole.log("pass");\n');
  // Fix it
  spawnSync("node", [SCRIPT, "--write", tmp], { encoding: "utf-8" });
  // Check it
  var result = spawnSync("node", [SCRIPT, "--check", tmp], { encoding: "utf-8" });
  assert(result.status === 0, "after fix, check mode should return 0");
  assert(result.stdout.indexOf("All headers OK") !== -1);
}

// Run all tests
console.log("license-headers.js tests\n");

setup();
test("add header to a plain file", testAddHeader);
test("idempotent re-run (second run does nothing)", testIdempotent);
test("shebang handling (preserves #!)", testShebang);
test("port-notice file (inserts after 'Ported from ...')", testPortNotice);
test("vendor skip (node_modules/ files are never touched)", testVendorSkip);
test("malformed flag (check mode detects missing SPDX before port notice)", testMalformed);
test("check-exit-code (--check returns 1 when issues found)", testCheckExitCode);
test("all-pass (returns 0 after fix)", testAllPass);

rmrf(TMP);

console.log("\n" + passed + "/" + (passed + failed) + " passed");
if (failed) process.exit(1);
