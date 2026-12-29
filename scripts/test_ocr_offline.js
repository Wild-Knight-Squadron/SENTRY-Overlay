// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// test_ocr_offline.js — ticket 964 correction 3286 item 3: prove the reader's
// worker path is fully local/offline. A real tesseract.js createWorker needs a
// DOM + worker + wasm, so we cannot boot OCR here; instead:
// 1. Every network fetch the worker/core/lang setup could do must be aimed at
// a local file:// URL built from the vendor directory (ocr.js wiring).
// 2. The vendored runtime files the worker loads all exist on disk (the same
// set corePath/langPath point at), so nothing has to fall back to a
// network download.
// 3. No CDN string in the vendored loader code path ocr.js uses (tesseract.esm.min.js
// may contain inert CDN constants; the worker never fetches them when
// workerPath/corePath/langPath are all set).
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const VENDOR = path.join(ROOT, "src", "renderer", "vendor", "tesseract");
const ocrSrc = fs.readFileSync(path.join(ROOT, "src", "renderer", "ocr.js"), "utf8");
// SPLIT-07H (): the worker-creation block moved into ocr-workers.js, where
// the dir URL comes from resolveVendorDirUrl() (the injected dep resolver).
const workersSrc = fs.readFileSync(path.join(ROOT, "src", "renderer", "ocr-workers.js"), "utf8");

let failCount = 0;
function fail(msg) { console.error(`FAIL: ${msg}`); failCount++; }
function ok(msg) { console.log(`ok: ${msg}`); }

// 1. ocr-workers.js worker creation: all three paths come from one file:// dir
// URL, workerBlobURL false and cacheMethod none are set (supervisor FAIL on
// 78b8fb2: blob workers importScripts file:// URLs; the ticket requires no
// network cache).
const createWorkerBlock = workersSrc.slice(
  workersSrc.indexOf("const dirUrl = resolveVendorDirUrl();"),
  workersSrc.indexOf("logger: () => {}"),
);
if (!createWorkerBlock) {
  fail("could not slice the createWorker call from ocr-workers.js");
} else {
  for (const needle of ["workerPath: dirUrl", "corePath: dirUrl", "langPath: dirUrl", "workerBlobURL: false", 'cacheMethod: "none"']) {
    if (!createWorkerBlock.includes(needle)) fail(`createWorker missing ${needle}`);
    else ok(`createWorker sets ${needle}`);
  }
  if (/https?:/.test(createWorkerBlock)) fail("createWorker block still references an http(s) URL");
  else ok("no http(s) URL in the worker-creation block");
}

// 2. The files the worker loads from dirUrl all exist (offline set).
for (const name of [
  "worker.min.js",
  "tesseract-core-simd-lstm.wasm.js",
  "tesseract-core-simd-lstm.wasm",
  "tesseract-core-lstm.wasm.js",
  "tesseract-core-lstm.wasm",
  "tesseract-core-simd.wasm.js",
  "tesseract-core-simd.wasm",
  "tesseract-core.wasm.js",
  "tesseract-core.wasm",
  "eng.traineddata.gz",
]) {
  const fp = path.join(VENDOR, name);
  if (!fs.existsSync(fp) || fs.statSync(fp).size < 100) fail(`offline set missing ${name}`);
}
if (failCount === 0) ok("every worker/core/lang runtime file is present on disk (offline set complete)");

// 3. The reader page loads the local esm module only (no CDN script tags).
const readerHtml = fs.readFileSync(path.join(ROOT, "src", "renderer", "reader.html"), "utf8");
if (/jsdelivr|unpkg|cdnjs|googleapis/.test(readerHtml)) fail("reader.html references a CDN host");
else ok("reader.html has no CDN host reference");

if (failCount === 0) console.log("\ntest_ocr_offline.js: all checks passed");
else console.error(`\ntest_ocr_offline.js: ${failCount} check(s) failed`);
console.log("# done test_ocr_offline.js");
if (failCount > 0) process.exit(1);
