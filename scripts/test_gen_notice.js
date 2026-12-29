#!/usr/bin/env node

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Test scripts/gen-notice.js.
 *
 * Uses fixture directories so the actual codebase headers don't matter.
 * Tests:
 * 1. --check fails when NOTICE is out of date (drift)
 * 2. gen-notice writes NOTICE with correct content
 * 3. --check passes after write (idempotent)
 * 4. Malformed port notice fails: exits 1 and lists the file
 * 5. Non-affiliation sentence appears exactly; NOTICE ends with a newline
 * 6. Sample headers inside scripts/test_*.js are not picked up as ported files
 * 7. Headers in // and HTML comments are all recognized
 *
 * Usage: node scripts/test_gen_notice.js
 * Returns 0 on pass, 1 on fail.
 *
 * Completion: last line must be "# done test_gen_notice.js"
 */

const fs = require("fs");
const path = require("path");

let passed = 0;
let failed = 0;

function assert(cond, label) {
  if (!cond) {
    console.error(`FAIL: ${label}`);
    failed += 1;
    return;
  }
  console.log(`ok: ${label}`);
  passed += 1;
}

// ── helpers ────────────────────────────────────────────────────────────
function createFixtureTree(tmpDir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(tmpDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  }
}

function copyScriptIntoFixture(tmpDir) {
  try {
    fs.mkdirSync(path.join(tmpDir, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "scripts", "gen-notice.js"), fs.readFileSync(__dirname + "/gen-notice.js"), "utf8");
  } catch (_) {}
}

function removeDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
}

function runGen(tmp, args) {
  return require("child_process").spawnSync(
    process.execPath,
    [path.join(tmp, "scripts", "gen-notice.js"), ...args],
    { cwd: tmp, encoding: "utf8", timeout: 30000 }
  );
}

// Build a sample header at runtime so this test file is not itself
// misread as a port notice (the phrase is assembled from fragments).
const PORT_PHRASE = "Ported" + " and" + " modified" + " from" + " IRIS";
function sampleHeader(marker, file) {
  return `${marker} ${PORT_PHRASE} 2.2.0 (Niteb1rd, commit 49491d3, file ${file}) by Wild Knight Squadron, 2026-12-01`;
}

// ── Fixture: a fake project with one ported file and MODELS.md ─────────
const FIXTURES = {
  "src/main/ocr.js": [
    '"use strict";',
    sampleHeader("//", "src/renderer/ocr.py"),
    '',
    'function readFrame() {}',
    'module.exports = { readFrame };',
  ].join("\n"),
  "src/renderer/log-parse.js": [
    '"use strict";',
    sampleHeader("//", "src/common/log-parse.py"),
    '',
    'function parse() {}',
  ].join("\n"),
  "src/main/vendor-tess/tesseract-core.wasm": 'binary',  // should be skipped
  "package.json": '{"name":"sentry-overlay"}',
  "native/iris-wasm/models/MODELS.md": [
    "# IRIS 2.2.0 Model Files",
    "",
    "| File | Size (bytes) | SHA-256 | Origin Path | IRIS Commit | License | Status |",
    "|------|-------------|---------|-------------|-------------|---------|--------|",
    "| finder-R9f.bin | 128931 | `abc123` | Core/Detection/finder-R9f.bin | 49491d3 | GPL-3.0 | unmodified copy |",
    "| reader-B2-x1.bin | 6981852 | `def456` | Core/Detection/reader-B2-x1.bin | 49491d3 | GPL-3.0 | unmodified copy |",
    "",
  ].join("\n"),
};

// ── Test 1: --check fails with drift (drift created by out-of-sync NOTICE) ──
(function test1_drift() {
  const tmp = path.join("/tmp", "gen-notice-test-" + Date.now() + "-1");
  createFixtureTree(tmp, FIXTURES);
  copyScriptIntoFixture(tmp);

  // Write a NOTICE that is intentionally out of date
  const noticePath = path.join(tmp, "NOTICE");
  fs.writeFileSync(noticePath, "this is not the right notice\n", "utf8");

  const result = runGen(tmp, ["--check"]);

  assert(result.status !== 0, "T1: --check exits non-zero when NOTICE is out of date");
  removeDir(tmp);
})();

// ── Test 2: gen-notice writes NOTICE with correct content ──────────────
(function test2_write() {
  const tmp = path.join("/tmp", "gen-notice-test-" + Date.now() + "-2");
  createFixtureTree(tmp, FIXTURES);
  copyScriptIntoFixture(tmp);
  const noticePath = path.join(tmp, "NOTICE");
  if (fs.existsSync(noticePath)) fs.unlinkSync(noticePath);

  const result = runGen(tmp, []);

  assert(result.status === 0, "T2: gen-notice exits 0 on write");
  assert(fs.existsSync(noticePath), "T2: NOTICE file created");

  if (fs.existsSync(noticePath)) {
    const content = fs.readFileSync(noticePath, "utf8");

    assert(content.includes("Copyright (C) 2025-2026 Wild Knight Squadron"), "T2: copyright line present");
    assert(content.includes("Niteb1rd (IRIS)"), "T2: IRIS attribution present");
    assert(content.includes("IRIS is an independent project; its author is not affiliated with or endorsing SENTRY/NAVCOM."), "T2: non-affiliation sentence exactly");
    assert(content.includes("Source and releases live at https://github.com/Wild-Knight-Squadron/SENTRY-Overlay"), "T2: source URL present");
    assert(content.includes("SENTRY Overlay is an unofficial fan project"), "T2: CIG disclaimer present");

    // Check ported files table lists both fixture files with their origins
    assert(content.includes("src/main/ocr.js"), "T2: ported file src/main/ocr.js listed");
    assert(content.includes("src/renderer/ocr.py | src/main/ocr.js | 2026-12-01"), "T2: origin file table row correct");
    assert(content.includes("src/common/log-parse.py | src/renderer/log-parse.js | 2026-12-01"), "T2: second origin file table row correct");
    // Check model files section
    assert(content.includes("Model Files"), "T2: model files section present");
    assert(content.includes("Core/Detection/finder-R9f.bin | finder-R9f.bin | 128931 | `abc123`"), "T2: model row present");
    // Trailing newline
    assert(content.endsWith("\n"), "T2: NOTICE ends with a trailing newline");
  }

  removeDir(tmp);
})();

// ── Test 3: --check passes after write (idempotent) ───────────────────
(function test3_idempotent() {
  const tmp = path.join("/tmp", "gen-notice-test-" + Date.now() + "-3");
  createFixtureTree(tmp, FIXTURES);
  copyScriptIntoFixture(tmp);

  // Write once
  runGen(tmp, []);

  // Check again — should pass now
  const result = runGen(tmp, ["--check"]);
  assert(result.status === 0, "T3: --check passes after write (idempotent)");

  // Write a second time — should still be identical
  runGen(tmp, []);

  const result2 = runGen(tmp, ["--check"]);
  assert(result2.status === 0, "T3: --check still passes after second write");

  removeDir(tmp);
})();

// ── Test 4: Malformed port notice FAILS: exit 1, file listed ──────────
(function test4_malformed() {
  const tmp = path.join("/tmp", "gen-notice-test-" + Date.now() + "-4");
  const files = {};

  // One valid header...
  files["src/main/good.js"] = [
    '"use strict";',
    sampleHeader("//", "src/py/good.py"),
    '',
    'function good() {}',
  ].join("\n");

  // ...and one malformed: comment starts with the phrase but no full pattern
  files["src/main/bad.js"] = [
    '"use strict";',
    `// ${PORT_PHRASE} 2026-12-03`,
    '',
    'function bad() {}',
  ].join("\n");

  createFixtureTree(tmp, files);
  copyScriptIntoFixture(tmp);

  const writeResult = runGen(tmp, []);
  assert(writeResult.status === 1, "T4: malformed port notice makes the generator exit 1");
  const out = (writeResult.stdout || "") + (writeResult.stderr || "");
  assert(out.includes("src/main/bad.js"), "T4: malformed header file is listed");

  // --check must fail too (the tree is never accepted)
  const checkResult = runGen(tmp, ["--check"]);
  assert(checkResult.status === 1, "T4: --check also exits 1 with a malformed header");
  const out2 = (checkResult.stdout || "") + (checkResult.stderr || "");
  assert(out2.includes("src/main/bad.js"), "T4: --check lists the malformed file");

  // The malformed file is still not listed as a ported file in a written NOTICE
  const noticePath = path.join(tmp, "NOTICE");
  assert(!fs.existsSync(noticePath), "T4: no NOTICE written when a header is malformed");

  removeDir(tmp);
})();

// ── Test 5: NOTICE contains the non-affiliation sentence exactly ──────
(function test5_non_affiliation() {
  const tmp = path.join("/tmp", "gen-notice-test-" + Date.now() + "-5");
  createFixtureTree(tmp, {
    "package.json": '{"name":"sentry-overlay"}',
  });
  copyScriptIntoFixture(tmp);

  runGen(tmp, []);

  const noticePath = path.join(tmp, "NOTICE");
  if (fs.existsSync(noticePath)) {
    const content = fs.readFileSync(noticePath, "utf8");
    const expected = "IRIS is an independent project; its author is not affiliated with or endorsing SENTRY/NAVCOM.";
    assert(content.includes(expected), "T5: non-affiliation sentence appears exactly");
  }

  removeDir(tmp);
})();

// ── Test 6: test files are skipped, sample headers not picked up ──────
(function test6_test_files_skipped() {
  const tmp = path.join("/tmp", "gen-notice-test-" + Date.now() + "-6");
  createFixtureTree(tmp, {
    "src/main/ocr.js": [
      '"use strict";',
      sampleHeader("//", "src/renderer/ocr.py"),
    ].join("\n"),
    // A test file with a well-formed-looking sample header: must be ignored
    "scripts/test_example.js": [
      "'use strict';",
      sampleHeader("//", "scripts/test_sample.py"),
    ].join("\n"),
    // A non-test script with a real header: must be picked up
    "scripts/helper.js": [
      '"use strict";',
      sampleHeader("//", "src/py/helper.py"),
    ].join("\n"),
  });
  copyScriptIntoFixture(tmp);

  const result = runGen(tmp, []);
  assert(result.status === 0, "T6: exit 0 even with sample headers in test files");

  const noticePath = path.join(tmp, "NOTICE");
  if (fs.existsSync(noticePath)) {
    const content = fs.readFileSync(noticePath, "utf8");
    assert(content.includes("scripts/helper.js"), "T6: real header in a non-test script is listed");
    assert(!content.includes("scripts/test_example.js"), "T6: sample header in scripts/test_*.js is skipped");
    assert(!content.includes("src/renderer/ocr.py | scripts/test_example.js"), "T6: no row built from the test-file sample");
  }

  removeDir(tmp);
})();

// ── Test 7: comment styles #, // and <!-- --> are recognized ──────────
(function test7_comment_styles() {
  const tmp = path.join("/tmp", "gen-notice-test-" + Date.now() + "-7");
  createFixtureTree(tmp, {
    "src/a.js": [
      sampleHeader("//", "src/py/a.py"),
    ].join("\n"),
    "src/b.js": [
      sampleHeader("/*", "src/py/b.py"),
    ].join("\n"),
    "src/c.md": [
      "<!-- " + sampleHeader("", "src/py/c.py") + " -->",
    ].join("\n"),
  });
  copyScriptIntoFixture(tmp);

  const result = runGen(tmp, []);
  assert(result.status === 0, "T7: exit 0 with headers in all three comment styles");

  const noticePath = path.join(tmp, "NOTICE");
  if (fs.existsSync(noticePath)) {
    const content = fs.readFileSync(noticePath, "utf8");
    assert(content.includes("src/py/a.py | src/a.js"), "T7: // comment header recognized");
    assert(content.includes("src/py/b.py | src/b.js"), "T7: /* */ comment header recognized");
    assert(content.includes("src/py/c.py | src/c.md"), "T7: HTML comment header recognized");
  }

  removeDir(tmp);
})();

// ── Results ────────────────────────────────────────────────────────────
if (failed) {
  console.error(`${failed} test(s) failed, ${passed} passed`);
  console.log(`# done test_gen_notice.js`);
  process.exit(1);
}
console.log(`all ${passed} test(s) passed`);
console.log("# done test_gen_notice.js");
process.exit(0);
