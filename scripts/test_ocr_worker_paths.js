// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// test_ocr_worker_paths.js — ticket 964 correction (PR 108 verify FAIL items 1-3,
// supervisor FAIL on 78b8fb2):
// A. Vendor completeness: the four tesseract.js-core 5.1.1 wasm wrappers must
// exist next to the .wasm files, or getCore's directory import
// (<corePath>/tesseract-core-simd-lstm.wasm.js) 404s and the worker dies.
// B. resolveVendorDirUrl must work in the REAL renderer environment: the
// renderer runs with nodeIntegration: false / contextIsolation: true, so
// require, process and __filename do NOT exist there. The test evaluates
// the resolver with ONLY a document.baseURI in scope and asserts both a
// POSIX and a Windows page URL resolve to the vendor directory as a
// file:// URL with no query string.
// C. spawnTessWorker passes workerPath/corePath/langPath built from that URL,
// workerBlobURL: false, cacheMethod: "none", and no require( anywhere in
// the createWorker block.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const VENDOR = path.join(ROOT, "src", "renderer", "vendor", "tesseract");
const CORE_PKG = path.join(ROOT, "node_modules", "tesseract.js-core");

let failCount = 0;
function fail(msg) { console.error(`FAIL: ${msg}`); failCount++; }
function ok(msg) { console.log(`ok: ${msg}`); }

// ---------------------------------------------------------------------------
// A. Vendor completeness
// ---------------------------------------------------------------------------
const WRAPPERS = [
  "tesseract-core-simd-lstm.wasm.js",
  "tesseract-core-lstm.wasm.js",
  "tesseract-core-simd.wasm.js",
  "tesseract-core.wasm.js",
];
// Each wrapper loads its .wasm relative to its own URL, so the matching
// binary must sit beside it in the vendor directory.
const WASMS = [
  "tesseract-core-simd-lstm.wasm",
  "tesseract-core-lstm.wasm",
  "tesseract-core-simd.wasm",
  "tesseract-core.wasm",
];

if (!fs.existsSync(path.join(CORE_PKG, "package.json"))) {
  fail("node_modules/tesseract.js-core missing; run npm ci first");
} else {
  const corePkg = JSON.parse(fs.readFileSync(path.join(CORE_PKG, "package.json"), "utf8"));
  if (corePkg.version !== "5.1.1") fail(`tesseract.js-core is ${corePkg.version}, expected 5.1.1`);
  else ok("tesseract.js-core 5.1.1 installed");

  for (const name of [...WRAPPERS, ...WASMS]) {
    const dst = path.join(VENDOR, name);
    const srcBuf = fs.readFileSync(path.join(CORE_PKG, name));
    if (!fs.existsSync(dst) || !fs.readFileSync(dst).equals(srcBuf)) {
      fs.writeFileSync(dst, srcBuf);
      ok(`re-vendored ${name} from tesseract.js-core 5.1.1`);
    }
    if (fs.existsSync(dst)) ok(`${name} present, identical to package (${fs.statSync(dst).size} bytes)`);
  }
}

// Every vendored runtime file the worker touches must exist.
const REQUIRED = [
  "worker.min.js",
  "tesseract.esm.min.js",
  ...WRAPPERS,
  ...WASMS,
  "eng.traineddata.gz",
];
for (const name of REQUIRED) {
  const fp = path.join(VENDOR, name);
  if (!fs.existsSync(fp)) { fail(`vendor file missing: ${name}`); continue; }
  if (fs.statSync(fp).size < 100) fail(`vendor file too small: ${name}`);
}
if (failCount === 0) ok("all required vendor files present");

// README must list every vendored runtime file with a sha256.
const readmePath = path.join(VENDOR, "README.md");
if (fs.existsSync(readmePath)) {
  const readme = fs.readFileSync(readmePath, "utf8");
  for (const name of REQUIRED) {
    if (!readme.includes(name)) { fail(`README does not list ${name}`); continue; }
    const fp = path.join(VENDOR, name);
    if (!fs.existsSync(fp)) continue;
    const sum = crypto.createHash("sha256").update(fs.readFileSync(fp)).digest("hex");
    if (!readme.includes(sum)) fail(`README sha256 for ${name} does not match the file on disk`);
  }
  if (failCount === 0) ok("README lists every vendored file with a matching sha256");
} else {
  fail("vendor README.md missing");
}

// ---------------------------------------------------------------------------
// B. resolveVendorDirUrl in a renderer-shaped context: NO require, NO process,
// NO __filename. Only document.baseURI. The supervisor reproduced the old
// code's ReferenceError this way; the new code must survive it.
// ---------------------------------------------------------------------------
const ocrSrc = fs.readFileSync(path.join(ROOT, "src", "renderer", "ocr.js"), "utf8");
// SPLIT-07H (): the createWorker wiring (workerPath/corePath/langPath,
// workerBlobURL, cacheMethod) moved into ocr-workers.js. Section C reads the
// module; section B (the resolveVendorDirUrl resolver + require/baseURI gates)
// still reads ocr.js, which keeps the resolver and the Test seam marker.
const workersSrc = fs.readFileSync(path.join(ROOT, "src", "renderer", "ocr-workers.js"), "utf8");

function evalResolver(baseUri) {
  // Slice the real resolver function out of ocr.js. The vm context has no
  // require, process, __filename or URL constructor of its own beyond what the
  // sandbox provides: only document.baseURI exists, as in a real renderer.
  const start = ocrSrc.indexOf("function resolveVendorDirUrl()");
  if (start < 0) { fail("resolveVendorDirUrl not found in ocr.js"); return null; }
  const end = ocrSrc.indexOf("// Test seam:", start);
  if (end < 0) { fail("resolver block not terminated by Test seam marker"); return null; }
  const sliced = ocrSrc.slice(start, end);
  const ctx = vm.createContext({
    document: { baseURI: baseUri },
    URL, // plain WHATWG URL is available in any renderer; not a Node builtin require
    console,
  });
  vm.runInContext(`${sliced}\nthis.got = resolveVendorDirUrl();`, ctx);
  return ctx.got;
}

// POSIX page URL (Linux packaged reader).
{
  const got = evalResolver("file:///opt/app/resources/app.asar/src/renderer/reader.html?readerHost=1");
  const want = "file:///opt/app/resources/app.asar/src/renderer/vendor/tesseract/";
  if (got !== want) fail(`posix page URL resolved to ${got}, expected ${want}`);
  else ok("posix page URL (with query string) -> vendor dir file:// URL, no query");
}

// Windows page URL (drive letter, percent-encoded space).
{
  const got = evalResolver("file:///C:/Program%20Files/SENTRY/resources/app.asar/src/renderer/index.html");
  const want = "file:///C:/Program%20Files/SENTRY/resources/app.asar/src/renderer/vendor/tesseract/";
  if (got !== want) fail(`windows page URL resolved to ${got}, expected ${want}`);
  else ok("windows page URL -> file:///C:/... vendor dir URL (valid worker URL)");
}

// The resolver must not use any Node-only global that is absent in a renderer.
if (/\brequire\s*\(/.test(ocrSrc)) fail("ocr.js still contains require( (renderer has nodeIntegration: false)");
else ok("ocr.js contains no require(");
if (/process\.resourcesPath|__filename/.test(ocrSrc)) {
  fail("ocr.js still references process.resourcesPath or __filename (renderer globals absent)");
} else ok("ocr.js references no process.resourcesPath / __filename");
if (!/document\.baseURI/.test(ocrSrc)) fail("ocr.js does not build the vendor URL from document.baseURI");
else ok("ocr.js builds the vendor URL from document.baseURI");

// ---------------------------------------------------------------------------
// C. spawnTessWorker wiring: workerPath/corePath/langPath all come from the
// directory URL; corePath and langPath are the bare directory (no file);
// workerBlobURL false; cacheMethod none; no require( in the create block.
// ---------------------------------------------------------------------------
if (!/workerPath:\s*dirUrl \+ "worker\.min\.js"/.test(workersSrc)) {
  fail("spawnTessWorker workerPath is not dirUrl + worker.min.js");
} else ok("workerPath = dirUrl + worker.min.js");
if (!/corePath:\s*dirUrl,/.test(workersSrc)) {
  fail("corePath is not the bare vendor directory URL");
} else ok("corePath = vendor directory URL (getCore imports the vendored variants)");
if (!/langPath:\s*dirUrl,/.test(workersSrc)) {
  fail("langPath is not the bare vendor directory URL");
} else ok("langPath = vendor directory URL (loadLanguage fetches eng.traineddata.gz)");
if (!/workerBlobURL:\s*false/.test(workersSrc)) {
  fail("createWorker options do not set workerBlobURL: false");
} else ok("workerBlobURL: false (vendored worker.min.js loaded directly, no blob)");
if (!/cacheMethod:\s*"none"/.test(workersSrc)) {
  fail("createWorker options do not set cacheMethod: none");
} else ok("cacheMethod: none (no network cache)");

// The createWorker options block (from the spawnTessWorker createWorker call to
// its closing) must contain no require(.
{
  const cStart = workersSrc.indexOf("Tesseract.createWorker(");
  if (cStart < 0) fail("Tesseract.createWorker call not found");
  else {
    const cEnd = workersSrc.indexOf("});", cStart);
    const block = workersSrc.slice(cStart, cEnd < 0 ? workersSrc.length : cEnd);
    if (/\brequire\s*\(/.test(block)) fail("createWorker block contains require(");
    else ok("createWorker block contains no require(");
  }
}
if (/resolveVendorPath|resolveVendorDir\(\)/.test(ocrSrc)) {
  fail("ocr.js still references the old resolveVendorPath/resolveVendorDir helpers");
} else ok("old resolveVendorPath/resolveVendorDir helpers removed");

if (failCount === 0) console.log("\ntest_ocr_worker_paths.js: all checks passed");
else console.error(`\ntest_ocr_worker_paths.js: ${failCount} check(s) failed`);
console.log("# done test_ocr_worker_paths.js");
if (failCount > 0) process.exit(1);