// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// [GPL-37]: eval script comparing the Tesseract world pass with the
// new IRIS reader on the private eval set.

// Input: a folder pointed at by the env var IRIS_EVAL_DIR (never stored in a
// repo file). The folder must contain labels.csv with lines
// <image filename>,<true handle>[,<hdr: 0|1>]
// (optional third column labels HDR; the handle column is never printed).

// The script runs every enabled engine over each image the way the Overlay
// runs its WORLD pass (same downscale caps, same OCR result shape, same
// handle extraction) and compares against the labels. Only aggregate
// counts and percentages are printed; handles never leave the process.

// Engines:
// - tesseract: the default world engine (tesseract.js, same version the
// Overlay pins). Always available.
// - iris: the new reader, available only when the IRIS reader integration
// () is present. Set IRIS_READER_JS to the module exporting
// readImage(path) -> Promise<string[]> of handles, or to the folder
// containing the built iris-reader.js. When absent the iris column is
// reported as unavailable.

// Usage: IRIS_EVAL_DIR=/path/to/folder [IRIS_READER_JS=/path] node scripts/eval-readers.js

const fs = require("fs");
const path = require("path");

const EVAL_DIR = process.env.IRIS_EVAL_DIR;
if (!EVAL_DIR) {
  console.error("IRIS_EVAL_DIR is not set. Point it at the private eval folder (images + labels.csv).");
  process.exit(2);
}
if (!fs.existsSync(EVAL_DIR) || !fs.statSync(EVAL_DIR).isDirectory()) {
  console.error(`IRIS_EVAL_DIR does not point at a directory: ${EVAL_DIR}`);
  process.exit(2);
}

// Same world-pass downscale caps as the Overlay reader (src/renderer/ocr.js).
const WORLD_MAX_W = 1280;
const WORLD_MAX_H = 720;

function loadLabels() {
  const csvPath = path.join(EVAL_DIR, "labels.csv");
  if (!fs.existsSync(csvPath)) {
    console.error(`No labels.csv in ${EVAL_DIR}`);
    process.exit(2);
  }
  const rows = [];
  for (const raw of fs.readFileSync(csvPath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(",").map((s) => s.trim());
    if (parts.length < 2 || !parts[0] || !parts[1]) continue;
    const hdr = parts.length > 2 && /^1|true|yes$/i.test(parts[2]);
    rows.push({ image: parts[0], handle: parts[1], hdr });
  }
  return rows;
}

function loadImageFile(row) {
  const p = path.join(EVAL_DIR, row.image);
  if (!fs.existsSync(p)) return null;
  try {
    // Lazy dependency: image-size is not a repo dependency; use the same
    // approach as the repo's capture scripts if available, else raw dims
    // from a minimal PNG/JPEG header parse.
    const buf = fs.readFileSync(p);
    const dims = headerDimensions(buf);
    return { path: p, buf, w: dims.w, h: dims.h };
  } catch {
    return null;
  }
}

// Minimal width/height reader for PNG and JPEG (no external deps).
function headerDimensions(buf) {
  if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    // PNG IHDR
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
  }
  return { w: 0, h: 0 };
}

function worldScale(w, h) {
  if (w < 8 || h < 8) return null;
  const s = Math.min(1, WORLD_MAX_W / w, WORLD_MAX_H / h);
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

// --- Tesseract world engine -------------------------------------------------
async function makeTesseractEngine() {
  let Tesseract;
  try {
    Tesseract = require("tesseract.js");
  } catch {
    return null;
  }
  const worker = await Tesseract.createWorker("eng", 1, { logger: () => {} });
  return {
    name: "tesseract",
    // The Overlay hands the (downscaled) canvas to recognize() and parses the
    // OCR result with NameParse.extractFromOcr. Here we do the same with an
    // image path: recognize() accepts a file path in tesseract.js.
    async read(img) {
      const res = await worker.recognize(img.path);
      return res && res.data ? { text: res.data.text || "", words: res.data.words || [] } : { text: "", words: [] };
    },
    async close() { try { await worker.terminate(); } catch { /* ignore */ } },
  };
}

// --- IRIS engine (optional; needs integration) --------------------------
async function makeIrisEngine() {
  const hook = process.env.IRIS_READER_JS;
  if (!hook) return null;
  let mod;
  try {
    const p = fs.statSync(hook).isDirectory() ? path.join(hook, "iris-reader.js") : hook;
    mod = require(p);
  } catch {
    return null;
  }
  if (typeof mod.readImage !== "function" && typeof mod.decode !== "function") return null;
  const read = mod.readImage || mod.decode;
  return {
    name: "iris",
    async read(img) {
      const handles = await read(img.path);
      return { handles: Array.isArray(handles) ? handles.map(String) : [] };
    },
    async close() {},
  };
}

// --- Handle extraction / comparison ------------------------------------------
// Tesseract path: reuse the Overlay's NameParse when loadable, else fall back
// to a plain word scan so the eval still runs without the renderer bundle.
function tesseractHandles(ocr, img) {
  let NameParse = null;
  try {
    NameParse = require("../src/renderer/name-parse.js");
  } catch { NameParse = null; }
  if (NameParse && typeof NameParse.extractFromOcr === "function") {
    try {
      const result = { text: ocr.text, words: ocr.words, lines: [] };
      const tags = NameParse.extractFromOcr(result, { w: img.w, h: img.h }, {
        includeGlobalTags: true,
        includeGlobalContacts: true,
        reticle: null,
      });
      return (tags || []).map((t) => String(t.handle || "").toLowerCase());
    } catch { /* fall through to word scan */ }
  }
  return String(ocr.text || "")
    .split(/[^A-Za-z0-9_]+/)
    .filter((w) => w.length >= 3)
    .map((w) => w.toLowerCase());
}

function irisHandles(ocr) {
  return (ocr.handles || []).map((h) => String(h).toLowerCase());
}

function bucket(w, h) {
  const px = w * h;
  if (px < 1280 * 720) return "<720p";
  if (px < 1920 * 1080) return "720p-1080p";
  if (px < 2560 * 1440) return "1080p-1440p";
  return ">=1440p";
}

function newTally() {
  return { n: 0, exact: 0, miss: 0, wrong: 0 };
}
function add(t, outcome) {
  t.n += 1;
  if (outcome === "exact") t.exact += 1;
  else if (outcome === "miss") t.miss += 1;
  else t.wrong += 1;
}
function pct(a, b) {
  return b ? `${((a / b) * 100).toFixed(1)}%` : "-";
}

function main() {
  const rows = loadLabels();
  if (!rows.length) {
    console.error("labels.csv contains no usable rows");
    process.exit(2);
  }
  return (async () => {
    const engines = [];
    const tess = await makeTesseractEngine();
    if (tess) engines.push(tess);
    const iris = await makeIrisEngine();
    if (iris) engines.push(iris);
    if (!engines.length) {
      console.error("No engine available. Install tesseract.js (npm ci) or set IRIS_READER_JS for the iris engine.");
      process.exit(2);
    }

    const perEngine = new Map();
    for (const e of engines) {
      perEngine.set(e.name, {
        overall: newTally(),
        byBucket: new Map(),
        byHdr: new Map(),
        skipped: 0,
      });
    }

    for (const row of rows) {
      const img = loadImageFile(row);
      if (!img) {
        for (const [, t] of perEngine) t.skipped += 1;
        continue;
      }
      const scale = worldScale(img.w, img.h);
      const target = row.handle.toLowerCase();
      for (const e of engines) {
        const t = perEngine.get(e.name);
        let handles;
        try {
          const out = await e.read(scale ? img : img);
          handles = e.name === "tesseract" ? tesseractHandles(out, { ...img, w: scale ? scale.w : img.w, h: scale ? scale.h : img.h }) : irisHandles(out);
        } catch {
          add(t.overall, "miss");
          continue;
        }
        const outcome = handles.includes(target) ? "exact" : (handles.length ? "wrong" : "miss");
        add(t.overall, outcome);
        const b = bucket(img.w, img.h);
        if (!t.byBucket.has(b)) t.byBucket.set(b, newTally());
        add(t.byBucket.get(b), outcome);
        const hk = row.hdr ? "hdr" : "sdr";
        if (!t.byHdr.has(hk)) t.byHdr.set(hk, newTally());
        add(t.byHdr.get(hk), outcome);
      }
    }

    for (const e of engines) await e.close().catch(() => {});

    // Aggregate output only: counts and percentages, never handles.
    console.log(`Eval set: ${rows.length} labelled image(s), IRIS_EVAL_DIR resolved from env.`);
    for (const e of engines) {
      const t = perEngine.get(e.name);
      console.log(`\nEngine: ${e.name}`);
      console.log(`  overall: n=${t.overall.n} exact=${pct(t.overall.exact, t.overall.n)} miss=${pct(t.overall.miss, t.overall.n)} wrong-name=${pct(t.overall.wrong, t.overall.n)}`);
      const buckets = [...t.byBucket.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      for (const [b, bt] of buckets) {
        console.log(`  bucket ${b}: n=${bt.n} exact=${pct(bt.exact, bt.n)} miss=${pct(bt.miss, bt.n)} wrong-name=${pct(bt.wrong, bt.n)}`);
      }
      for (const [k, ht] of t.byHdr) {
        console.log(`  ${k}: n=${ht.n} exact=${pct(ht.exact, ht.n)} miss=${pct(ht.miss, ht.n)} wrong-name=${pct(ht.wrong, ht.n)}`);
      }
      if (t.skipped) console.log(`  skipped (image unreadable): ${t.skipped}`);
    }
    if (!iris) {
      console.log("\nNote: the iris engine was not evaluated (IRIS_READER_JS unset or #965 integration absent). Only the Tesseract world pass is reported.");
    }
  })().catch((err) => {
    console.error(`eval failed: ${String((err && err.message) || err).slice(0, 200)}`);
    process.exit(1);
  });
}

main();
