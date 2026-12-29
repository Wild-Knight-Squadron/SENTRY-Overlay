// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// test_no_cdn.js — verify no CDN import references remain and local vendor paths work.
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");

// Only JS/HTML source files that can contain import statements.
// Skip vendor/ (bundled code may contain internal references that aren't runtime).
const CDN_IMPORT_PATTERNS = [
  /import\s*\(\s*['"]https:\/\/cdn\.jsdelivr\.net\/npm\/tesseract/i,
  /import\s*\(\s*['"]https:\/\/unpkg\.com\/tesseract/i,
  /import\s*\(\s*['"]https:\/\/cdnjs\.cloudflare\.com\/.*tesseract/i,
  /import\s*\(\s*['"]https:\/\/googleapis\.com.*tesseract/i,
  /from\s+['"]https:\/\/cdn\.jsdelivr\.net\/npm\/tesseract/i,
  /from\s+['"]https:\/\/unpkg\.com\/tesseract/i,
  /fetch\s*\(\s*['"]https:\/\/cdn\.jsdelivr\.net\/npm\/tesseract/i,
  /require\s*\(\s*['"]https:\/\/cdn\.jsdelivr\.net\/npm\/tesseract/i,
  /xmlhttprequest.*cdn\.jsdelivr\.net\/npm\/tesseract/i,
];

let failCount = 0;

function checkFile(fpath) {
  if (!fs.statSync(fpath).isFile()) return;
  if (!fpath.endsWith(".js") && !fpath.endsWith(".html")) return;
  const content = fs.readFileSync(fpath, "utf8");
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    for (const pat of CDN_IMPORT_PATTERNS) {
      if (pat.test(lines[i])) {
        console.error(
          `FAIL: ${fpath}:${i + 1} has CDN import: ${lines[i].trim().slice(0, 120)}`,
        );
        failCount++;
      }
    }
  }
}

function walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(full);
    } else {
      checkFile(full);
    }
  }
}

walk(SRC);

// The vendor directory for the file-existence checks below (same layout the
// unpackaged app resolves: src/renderer/vendor/tesseract/ beside ocr.js).
const vendorDir = path.join(SRC, "renderer", "vendor", "tesseract");
function vendorDirFor() {
  return vendorDir;
}

// Vendor files must exist with content
const requiredFiles = [
  "worker.min.js",
  "tesseract.esm.min.js",
  "tesseract-core.wasm",
  "eng.traineddata.gz",
];

for (const f of requiredFiles) {
  const fp = path.join(vendorDir, f);
  if (!fs.existsSync(fp)) {
    console.error(`FAIL: missing vendor file: ${f}`);
    failCount++;
  } else {
    const size = fs.statSync(fp).size;
    if (size < 100) {
      console.error(`FAIL: vendor file too small: ${f} (${size} bytes)`);
      failCount++;
    } else {
      console.log(`ok: vendor/${f} (${size} bytes)`);
    }
  }
}

// ocr.js / ocr-workers.js must import local vendor, not CDN.
// SPLIT-07H (): the tesseract import and the corePath/langPath wiring moved
// into ocr-workers.js, so those gates read the module; the CDN / require /
// baseURI gates run against both files.
const ocrPath = path.join(SRC, "renderer", "ocr.js");
const ocrContent = fs.readFileSync(ocrPath, "utf8");
const workersPath = path.join(SRC, "renderer", "ocr-workers.js");
const workersContent = fs.readFileSync(workersPath, "utf8");
if (ocrContent.includes("cdn.jsdelivr.net/npm/tesseract.js") || workersContent.includes("cdn.jsdelivr.net/npm/tesseract.js")) {
  console.error("FAIL: ocr.js / ocr-workers.js still imports from jsdelivr CDN");
  failCount++;
} else {
  console.log("ok: ocr.js / ocr-workers.js do not import from jsdelivr CDN");
}

if (workersContent.includes("vendor/tesseract/tesseract.esm.min.js")) {
  console.log("ok: ocr-workers.js imports local tesseract.esm.min.js");
} else {
  console.error("FAIL: ocr-workers.js does not import local tesseract.esm.min.js");
  failCount++;
}

// package.json pinned versions
const pkgPath = path.join(ROOT, "package.json");
const pkgContent = JSON.parse(fs.readFileSync(pkgPath, "utf8"));

// Correction 3286 (verify FAIL items 1-4): worker/core/lang paths must be
// file:// URLs built from the vendor directory; corePath and langPath are the
// bare directory (tesseract.js getCore/loadLanguage take directories there).
// test_ocr_worker_paths.js covers the URL shape on both separators.
if (!/corePath:\s*dirUrl,/.test(workersContent)) {
  console.error("FAIL: ocr-workers.js corePath is not the vendor directory URL");
  failCount++;
} else {
  console.log("ok: ocr-workers.js corePath is the vendor directory URL");
}
if (!/langPath:\s*dirUrl,/.test(workersContent)) {
  console.error("FAIL: ocr-workers.js langPath is not the vendor directory URL");
  failCount++;
} else {
  console.log("ok: ocr-workers.js langPath is the vendor directory URL");
}
if (/langPath:[^\n]*eng\.traineddata\.gz/.test(workersContent)) {
  console.error("FAIL: ocr-workers.js langPath points at eng.traineddata.gz itself, not its directory");
  failCount++;
}
// Supervisor FAIL on 78b8fb2: the renderer runs with nodeIntegration false /
// contextIsolation true, so require/process/__filename do not exist there; the
// vendor URL must be built from the page (document.baseURI).
if (/\brequire\s*\(/.test(ocrContent) || /\brequire\s*\(/.test(workersContent)) {
  console.error("FAIL: ocr.js / ocr-workers.js contains require( (absent in the renderer)");
  failCount++;
} else {
  console.log("ok: ocr.js / ocr-workers.js contain no require(");
}
if (/process\.resourcesPath|__filename/.test(ocrContent) || /process\.resourcesPath|__filename/.test(workersContent)) {
  console.error("FAIL: ocr.js / ocr-workers.js references process.resourcesPath or __filename (renderer globals absent)");
  failCount++;
} else {
  console.log("ok: ocr.js / ocr-workers.js references no process.resourcesPath / __filename");
}
if (!/document\.baseURI/.test(ocrContent) || !/document\.baseURI/.test(workersContent)) {
  console.error("FAIL: ocr.js / ocr-workers.js does not build the vendor URL from document.baseURI");
  failCount++;
} else {
  console.log("ok: ocr.js / ocr-workers.js build the vendor URL from document.baseURI");
}
for (const f of ["worker.min.js", "tesseract-core.wasm", "eng.traineddata.gz"]) {
  const fp = path.join(vendorDirFor(), f);
  if (!fs.existsSync(fp)) {
    console.error(`FAIL: worker/core/lang path target missing: ${f}`);
    failCount++;
  }
}

// package-lock.json (if present) must match the pinned package.json versions
// so a fresh npm install cannot pull tesseract.js-core 6.x or eng 1.x drift.
const lockPath = path.join(ROOT, "package-lock.json");
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  const lockRoot = (lock.packages && lock.packages[""]) || {};
  const lockDeps = lockRoot.dependencies || {};
  for (const dep of ["tesseract.js", "tesseract.js-core", "@tesseract.js-data/eng"]) {
    const want = pkgContent.dependencies[dep];
    const got = lockDeps[dep];
    if (got !== want) {
      console.error(`FAIL: package-lock ${dep} ${got || "missing"} does not match pinned ${want}`);
      failCount++;
    } else {
      console.log(`ok: package-lock ${dep} matches pin ${want}`);
    }
  }
  if (lock.packages && lock.packages["node_modules/tesseract.js-core"]) {
    const core = lock.packages["node_modules/tesseract.js-core"];
    if (core.version !== pkgContent.dependencies["tesseract.js-core"]) {
      console.error(`FAIL: package-lock tesseract.js-core resolved ${core.version}, expected ${pkgContent.dependencies["tesseract.js-core"]}`);
      failCount++;
    } else {
      console.log(`ok: package-lock tesseract.js-core resolved ${core.version}`);
    }
  }
} else {
  console.log("ok: no package-lock.json (nothing to match)");
}

// electron-builder.yml
const builderPath = path.join(ROOT, "electron-builder.yml");
const builderContent = fs.readFileSync(builderPath, "utf8");
if (builderContent.includes("asarUnpack") && builderContent.includes("vendor/tesseract")) {
  console.log("ok: electron-builder.yml has asarUnpack for vendor/tesseract");
} else {
  console.error("FAIL: electron-builder.yml missing asarUnpack for vendor/tesseract");
  failCount++;
}

if (failCount === 0) {
  console.log("\ntest_no_cdn.js: all checks passed");
} else {
  console.error(`\ntest_no_cdn.js: ${failCount} check(s) failed`);
}
console.log("# done test_no_cdn.js");
if (failCount > 0) process.exit(1);
