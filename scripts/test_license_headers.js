#!/usr/bin/env node
"use strict";

/**
 * Tests for license-headers.js
 *
 * Tests: add, idempotent, shebang kept, port notice preserved,
 * vendored file skipped, malformed notice flagged.
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execSync } = require("child_process");

const SCRIPT = path.join(__dirname, "license-headers.js");
const BASE_DIR = path.join(__dirname, "..");

// ── temp fixtures ─────────────────────────────────────────────────────
let tmpDir;
function setup() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "license-test-"));
}

function teardown() {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true });
}

function writeFixture(relPath, content) {
  const fullPath = path.join(tmpDir, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, "utf8");
  return fullPath;
}

function readFixture(relPath) {
  return fs.readFileSync(path.join(tmpDir, relPath), "utf8");
}

// ── helpers ───────────────────────────────────────────────────────────
function runTool(cmdArgs, cwd = BASE_DIR) {
  try {
    const out = execSync(`node "${SCRIPT}" ${cmdArgs}`, {
      cwd,
      encoding: "utf8",
      stdio: "pipe",
    });
    return { code: 0, out: out.toString(), err: "" };
  } catch (e) {
    return {
      code: e.status === undefined ? 1 : e.status,
      out: (e.stdout || "").toString(),
      err: (e.stderr || "").toString(),
    };
  }
}

function runCheck(args = []) {
  return runTool(`--check "${tmpDir}"`);
}

function runWrite(args = []) {
  return runTool(`--write "${tmpDir}"`);
}

// ── tests ─────────────────────────────────────────────────────────────
let passed = 0;
let failed = 0;
let failMessages = [];

function assert(cond, label) {
  if (cond) {
    passed++;
  } else {
    failed++;
    failMessages.push(label);
  }
}

function testAdd() {
  setup();
  try {
    writeFixture("test.js", '"use strict";\nconsole.log("hello");\n');
    runWrite();
    const content = readFixture("test.js");
    assert(content.includes("SPDX-License-Identifier: GPL-3.0-only"),
      "ADD: JS file gets SPDX header");
    assert(content.includes("Copyright (C) 2025-2026 Wild Knight Squadron"),
      "ADD: JS file gets copyright");
    assert(content.includes("free software: you can redistribute"),
      "ADD: JS file gets GPL notice");
  } finally { teardown(); }
}

function testIdempotent() {
  setup();
  try {
    writeFixture("test.js", '"use strict";\nconsole.log("hello");\n');
    runWrite();
    const first = readFixture("test.js");
    runWrite();
    const second = readFixture("test.js");
    assert(first === second, "IDEMPOTENT: second --write changes nothing");
  } finally { teardown(); }
}

function testShebang() {
  setup();
  try {
    writeFixture("test.sh", '#!/usr/bin/env bash\necho "hello"\n');
    runWrite();
    const content = readFixture("test.sh");
    const lines = content.split("\n");
    assert(lines[0] === '#!/usr/bin/env bash', "SHEBANG: line 1 stays shebang");
    assert(content.includes("SPDX-License-Identifier: GPL-3.0-only"),
      "SHEBANG: header still added after shebang");
  } finally { teardown(); }
}

function testPortNotice() {
  setup();
  try {
    writeFixture("test.js",
`// Ported and modified from IRIS 2.2.0 (Niteb1rd, commit 49491d3, file src/main/old.js) by Wild Knight Squadron, 2026-12-01
"use strict";
console.log("ported");
`);
    runWrite();
    const content = readFixture("test.js");
    assert(content.includes("Ported and modified from IRIS 2.2.0"),
      "PORT: port notice preserved");
    assert(content.includes("SPDX-License-Identifier: GPL-3.0-only"),
      "PORT: SPDX added");
    assert(content.includes("Copyright (C) 2025-2026 Wild Knight Squadron"),
      "PORT: copyright added");
  } finally { teardown(); }
}

function testVendorSkipped() {
  setup();
  try {
    writeFixture("src/renderer/vendor/lib.js", '"use strict";\nconsole.log("vendor");\n');
    runWrite();
    const content = readFixture("src/renderer/vendor/lib.js");
    assert(!content.includes("SPDX-License-Identifier"),
      "VENDOR: vendor files are skipped");
    assert(content === '"use strict";\nconsole.log("vendor");\n',
      "VENDOR: vendor content unchanged");
  } finally { teardown(); }
}

function testMalformedNotice() {
  setup();
  try {
    writeFixture("test.js",
`// Ported and modified from IRIS 2026-12-01
"use strict";
console.log("malformed");
`);
    const result = runCheck();
    assert(result.code === 1,
      "MALFORMED: --check exits 1 when port notice is missing commit hash");
  } finally { teardown(); }
}

function testHtmlCommentStyle() {
  setup();
  try {
    writeFixture("test.html", "<!DOCTYPE html>\n<html>\nHello world\n");
    runWrite();
    const content = readFixture("test.html");
    assert(content.includes("<!--"),
      "HTML: header uses <!-- comment style");
    assert(content.includes("-->"),
      "HTML: header uses --> end comment");
    assert(!content.includes("/*"),
      "HTML: header does NOT use /* style");
  } finally { teardown(); }
}

function testArgParsing() {
  // Relative directory must be checked, not silently treated as the mode.
  setup();
  try {
    writeFixture("plain.js", 'console.log("no header");\n');
    const rel = runTool(`--check ${path.basename(tmpDir)}`, path.dirname(tmpDir));
    assert(rel.code === 1, "ARGS: relative dir with missing header exits 1");
    assert(rel.out.includes("Files checked: 1"), "ARGS: relative dir actually checks the tree");

    const dot = runTool("--check .", tmpDir);
    assert(dot.code === 1, "ARGS: --check . exits 1 when header missing");
    assert(dot.out.includes("Files checked: 1"), "ARGS: --check . does not silently pass");

    const abs = runTool(`--check "${tmpDir}"`);
    assert(abs.code === 1, "ARGS: absolute dir works");

    // Dot-relative directory must work too.
    const dotRel = runTool("--check ./sub", path.join(tmpDir));
    assert(dotRel.code === 1, "ARGS: ./sub relative dir is checked");

    // No mode at all -> usage error, exit 1.
    const noMode = runTool(`"${tmpDir}"`);
    assert(noMode.code === 1, "ARGS: no mode exits 1");
    assert(noMode.out.toLowerCase().includes("usage") || noMode.err, "ARGS: no mode prints usage");

    // Unknown flag -> exit 2.
    const badFlag = runTool("--frobnicate");
    assert(badFlag.code === 2, "ARGS: unknown flag exits 2");

    // --check . with a clean tree exits 0 (no false fail).
    setup();
    writeFixture("clean.js",
`// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
console.log("clean");\n`);
    const clean = runTool("--check .", tmpDir);
    assert(clean.code === 0, "ARGS: --check . on a clean tree exits 0");
  } finally { teardown(); }
}

function testPowerShell() {
  setup();
  try {
    writeFixture("star-citizen-window.ps1",
`param([int] $Timeout = 30)
Write-Host "hello"
`);
    const writeRes = runWrite();
    assert(writeRes.code === 0, "PS1: --write exits 0 (no crash on .ps1)");
    const content = readFixture("star-citizen-window.ps1");
    assert(content.includes("param([int] $Timeout = 30)"),
      "PS1: original script content preserved");
    assert(content.includes("# SPDX-License-Identifier: GPL-3.0-only"),
      "PS1: header uses # comment style");
    assert(content.includes("# Copyright (C) 2025-2026 Wild Knight Squadron"),
      "PS1: copyright added");
    assert(content.includes("# This program is free software: you can redistribute"),
      "PS1: GPL notice added");

    const check1 = runCheck();
    assert(check1.code === 0, "PS1: --check passes after --write");

    const second = readFixture("star-citizen-window.ps1");
    runWrite();
    const third = readFixture("star-citizen-window.ps1");
    assert(second === third, "PS1: --write is idempotent");
  } finally { teardown(); }
}

function testUnknownExtension() {
  setup();
  try {
    const body = "unknown-format-content\n";
    writeFixture("thing.xyz", body);
    writeFixture("keep.js", 'console.log("js");\n');

    // Check before write: the JS file is missing its header, the .xyz is skipped and listed.
    const checkRes = runCheck();
    assert(checkRes.code === 1, "UNKNOWN-EXT: --check flags the missing JS header");
    assert(checkRes.out.includes("Skipped (no comment syntax for extension): 1"),
      "UNKNOWN-EXT: skipped file is listed by --check");
    assert(checkRes.out.includes("Missing header: 1"),
      "UNKNOWN-EXT: --check counts the JS file as missing");

    const writeRes = runWrite();
    assert(writeRes.code === 0, "UNKNOWN-EXT: --write exits 0 (skips, never crashes)");
    assert(writeRes.out.includes("Skipped (no comment syntax for extension): 1"),
      "UNKNOWN-EXT: skipped file is counted in --write output");
    assert(readFixture("thing.xyz") === body, "UNKNOWN-EXT: unknown-extension file unchanged");

    const checkAfter = runCheck();
    assert(checkAfter.code === 0, "UNKNOWN-EXT: --check passes after --write");
  } finally { teardown(); }
}

// Mirrors the shape of the real src+scripts tree: every extension the tool
// knows, plus an extensionless patch file. --check before --write exits 1
// (headers missing); after --write, --check exits 0 (0 missing) and the
// extensionless file is skipped and listed, never crashed on.
function testRealTreeShape() {
  setup();
  try {
    writeFixture("src/main/star-citizen-window.ps1", "param()\nWrite-Host \"hi\"\n");
    writeFixture("src/renderer/styles.css", "body { color: red; }\n");
    writeFixture("src/renderer/index.html", "<!DOCTYPE html>\n<html><body>Hi</body></html>\n");
    writeFixture("src/main/main.js", '"use strict";\nconsole.log("main");\n');
    writeFixture("scripts/bump-aur.sh", "#!/usr/bin/env bash\necho bump\n");
    writeFixture("scripts/fix-overlay-update.cmd", "@echo off\n");
    writeFixture("scripts/test_api_smoke.py", "print('smoke')\n");
    writeFixture("electron-builder.yml", "appId: test\n");
    writeFixture("patches/sentry-api-overlay_parsepack-hes677.patch", "--- a/old.js\n+++ b/new.js\n");

    const before = runCheck();
    assert(before.code === 1, "REALTREE: --check before --write exits 1");
    console.log("DRYRUN before:", before.out.replace(/\n/g, " | "));
    assert(before.out.includes("Skipped (no comment syntax for extension): 1"),
      "REALTREE: extensionless patch file is skipped and listed");
    const missingBefore = Number((before.out.match(/Missing header: (\d+)/) || [])[1] || -1);
    assert(missingBefore === 8, "REALTREE: all 8 commented files are flagged missing before --write");

    const writeRes = runWrite();
    assert(writeRes.code === 0, "REALTREE: --write exits 0 (no crash)");
    assert(writeRes.out.includes("Modified: 8"), "REALTREE: --write modifies the 8 commented files");

    const after = runCheck();
    assert(after.code === 0, "REALTREE: --check after --write exits 0");
    console.log("DRYRUN after:", after.out.replace(/\n/g, " | "));
    assert(after.out.includes("Missing header: 0"), "REALTREE: 0 missing after --write");
    assert(after.out.includes("Malformed port notice: 0"), "REALTREE: 0 malformed after --write");

    // Second --write changes nothing (idempotent on the whole mirrored tree).
    const second = runWrite();
    assert(second.out.includes("Modified: 0"), "REALTREE: second --write modifies nothing");
  } finally { teardown(); }
}

// ── run ───────────────────────────────────────────────────────────────
console.log("Running license-headers tests...");
testAdd();
testIdempotent();
testShebang();
testPortNotice();
testVendorSkipped();
testMalformedNotice();
testHtmlCommentStyle();
testArgParsing();
testPowerShell();
testUnknownExtension();
testRealTreeShape();

console.log(`\n${passed}/${passed + failed} tests passed`);
if (failMessages.length > 0) {
  console.log("Failed:");
  for (const m of failMessages) console.log(`  - ${m}`);
  process.exit(1);
}
console.log("# done test_license_headers.js");
