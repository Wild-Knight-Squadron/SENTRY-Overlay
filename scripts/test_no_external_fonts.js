// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// Gate for : the overlay must not load fonts from any third-party
// host. The Share Tech Mono font is bundled locally under src/renderer/fonts/
// (SIL OFL 1.1) and loaded via @font-face in src/renderer/styles.css.

// Checks:
// 1. No googleapis / gstatic / fonts.gstatic references anywhere in src/.
// 2. Every @font-face src in styles.css is a local relative url().
// 3. The bundled font file exists, is a real TrueType font (sfnt magic
// 0x00010000 or "OTTO"/"true"/"ttcf"), is not an HTML page, and is the
// upstream google/fonts file byte for byte (size + SHA-256).
// 4. OFL.txt is the complete license text with the exact copyright line.
// 5. The @font-face family is "Share Tech Mono" with font-display: swap.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Upstream google/fonts ofl/sharetechmono/ShareTechMono-Regular.ttf.
const UPSTREAM_SIZE = 43272;
const UPSTREAM_SHA256 = "9ceab1f87414829af259c0f537573ae03ef7dd3147c0b27a36a1a0beb6732677";
const COPYRIGHT_LINE =
  "Copyright (c) 2012, Carrois Type Design, Ralph du Carrois (www.carrois.com post@carrois.com), with Reserved Font Name 'Share'";

const root = path.join(__dirname, "..");
const renderer = path.join(root, "src", "renderer");
const fontsDir = path.join(renderer, "fonts");

let failures = 0;
function fail(msg) {
  failures++;
  console.error("FAIL: " + msg);
}

// 1. No third-party font hosts anywhere under src/ (html, css, js).
function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(html|css|js)$/.test(name)) out.push(p);
  }
  return out;
}
const BANNED = /fonts\.googleapis|fonts\.gstatic|googleapis\.com\/css|gstatic\.com/i;
for (const file of walk(renderer, [])) {
  const text = fs.readFileSync(file, "utf8");
  const m = text.match(BANNED);
  if (m) fail(`${path.relative(root, file)} references a third-party font host (${m[0]})`);
}

// 2. styles.css: @font-face src entries must be relative local urls.
const css = fs.readFileSync(path.join(renderer, "styles.css"), "utf8");
const srcMatches = css.match(/src:\s*url\(([^)]*)\)/g) || [];
if (srcMatches.length === 0) fail("styles.css has no @font-face src rule");
for (const rule of srcMatches) {
  const url = rule.replace(/^src:\s*url\(/, "").replace(/\).*$/, "").replace(/['"]/g, "").trim();
  if (/^https?:\/\//i.test(url) || url.startsWith("//")) {
    fail(`@font-face src is not local: ${url}`);
  }
}

// 3. The bundled font must be a real font file.
const fontPath = path.join(fontsDir, "ShareTechMono.ttf");
if (!fs.existsSync(fontPath)) {
  fail("bundled font missing: src/renderer/fonts/ShareTechMono.ttf");
} else {
  const buf = fs.readFileSync(fontPath);
  if (buf.length < 20000) fail(`bundled font too small (${buf.length} bytes) - not a real font`);
  const magic = buf.readUInt32BE(0);
  const isSfnt = magic === 0x00010000;
  const tag4 = buf.slice(0, 4).toString("latin1");
  const isOpenType = tag4 === "OTTO" || tag4 === "true" || tag4 === "ttcf";
  if (!isSfnt && !isOpenType) {
    fail(`bundled font has no font magic (first bytes: ${tag4.split("").map((c) => c.charCodeAt(0))})`);
  }
  if (/<DOCTYPE|<html/i.test(buf.slice(0, 2048).toString("utf8"))) {
    fail("bundled font looks like an HTML page, not a font");
  }
  if (buf.length !== UPSTREAM_SIZE) {
    fail(`bundled font is ${buf.length} bytes, upstream google/fonts file is ${UPSTREAM_SIZE} bytes`);
  }
  const sha = crypto.createHash("sha256").update(buf).digest("hex");
  if (sha !== UPSTREAM_SHA256) {
    fail(`bundled font SHA-256 ${sha} does not match upstream ${UPSTREAM_SHA256}`);
  }
}

// 4. OFL.txt must be the full license text with the exact copyright line.
const oflPath = path.join(fontsDir, "OFL.txt");
if (!fs.existsSync(oflPath)) {
  fail("license file missing: src/renderer/fonts/OFL.txt");
} else {
  const ofl = fs.readFileSync(oflPath, "utf8");
  if (!ofl.includes(COPYRIGHT_LINE)) {
    fail("OFL.txt missing the exact copyright line from the font metadata");
  }
  if (ofl.includes("Copyright 2020 The Share Tech Mono Project Authors")) {
    fail("OFL.txt still carries the old wrong copyright line");
  }
  if (!ofl.includes("SIL OPEN FONT LICENSE") || !ofl.includes("Version 1.1")) {
    fail("OFL.txt missing the license title/version");
  }
  for (const section of ["PREAMBLE", "DEFINITIONS", "PERMISSION & CONDITIONS", "TERMINATION", "DISCLAIMER"]) {
    if (!ofl.includes(section)) fail(`OFL.txt missing section ${section}`);
  }
  if (ofl.length < 4000) fail(`OFL.txt looks truncated (${ofl.length} chars)`);
}

// 5. README.txt must record the upstream SHA-256 and the corrected source path.
const readmePath = path.join(fontsDir, "README.txt");
if (!fs.existsSync(readmePath)) {
  fail("README.txt missing next to the font");
} else {
  const readme = fs.readFileSync(readmePath, "utf8");
  if (!readme.includes(UPSTREAM_SHA256)) {
    fail("README.txt does not record the upstream SHA-256");
  }
  if (readme.includes("sharetectmono")) {
    fail("README.txt still has the mistyped source path sharetectmono");
  }
}

// 6. @font-face block must define the family with font-display: swap.
if (!/@font-face\s*{[^}]*font-family:\s*"Share Tech Mono"[^}]*}/.test(css)) {
  fail('styles.css has no @font-face for "Share Tech Mono"');
}
if (!/@font-face\s*{[^}]*font-display:\s*swap[^}]*}/.test(css)) {
  fail("@font-face for Share Tech Mono lacks font-display: swap");
}
// System monospace fallback must be in the --mono stack.
if (!/--mono:\s*[^;]*monospace/.test(css)) {
  fail("--mono stack does not end in a system monospace fallback");
}

if (failures > 0) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log("OK: no external font references; bundled Share Tech Mono verified");
console.log("# done test_no_external_fonts.js");