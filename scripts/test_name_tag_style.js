// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// Gate for (OPT-138-16): the Star Citizen-native name tag look.

// Checks:
// 1. src/renderer/name-tags.css exists and is loaded by ingame-hud.html.
// 2. Every @font-face src in styles.css and name-tags.css is a local
// relative url() whose file exists under src/renderer/.
// 3. No http(s) URLs in any renderer HTML or CSS file (no network
// fonts, no external assets).
// 4. The bundled font license files exist (OFL.txt for Share Tech Mono,
// Rajdhani-OFL.txt for Rajdhani) and fonts/README.txt lists a
// SHA-256 for each font file that matches the real file.
// 5. Tone classes exist for good, bad and neutral; a hostile target
// keeps the red outline (.is-hostile rules in name-tags.css).
// 6. No blur/backdrop filters on the name tag layer; the only
// animation is the single 120 ms fade-in.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = path.join(__dirname, "..");
const renderer = path.join(root, "src", "renderer");
const fontsDir = path.join(renderer, "fonts");

let failures = 0;
function fail(msg) {
  failures++;
  console.error("FAIL: " + msg);
}

// 1. name-tags.css exists and ingame-hud.html loads it.
const cssPath = path.join(renderer, "name-tags.css");
if (!fs.existsSync(cssPath)) {
  fail("name-tags.css missing: src/renderer/name-tags.css");
}
const css = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, "utf8") : "";
const hudHtml = fs.readFileSync(path.join(renderer, "ingame-hud.html"), "utf8");
if (!/href="name-tags\.css/.test(hudHtml)) {
  fail("ingame-hud.html does not load name-tags.css");
}

// 2. Every @font-face src is a local relative url() with an existing file.
function fontFaceSrcs(file) {
  const text = fs.readFileSync(file, "utf8");
  const rules = text.match(/src:\s*url\(([^)]*)\)/g) || [];
  return rules.map((r) => r.replace(/^src:\s*url\(/, "").replace(/\).*$/, "").replace(/['"]/g, "").trim());
}
for (const file of [path.join(renderer, "styles.css"), cssPath]) {
  const srcs = fontFaceSrcs(file);
  if (srcs.length === 0) fail(`${path.relative(root, file)} has no @font-face src rule`);
  for (const url of srcs) {
    if (/^https?:\/\//i.test(url) || url.startsWith("//")) {
      fail(`@font-face src is not local: ${url}`);
      continue;
    }
    const target = path.resolve(path.dirname(file), url);
    if (!fs.existsSync(target)) fail(`@font-face src file missing: ${url}`);
  }
}

// 3. No network-fetched resources in renderer HTML/CSS: no external
// stylesheet/script/img src, no external url() in CSS. Functional
// hyperlinks (<a href>) and SVG namespace declarations inside data:
// URIs are not resource fetches and stay allowed.
function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(html|css)$/.test(name)) out.push(p);
  }
  return out;
}
for (const file of walk(renderer, [])) {
  const text = fs.readFileSync(file, "utf8");
  const rel = path.relative(root, file);
  if (/\.html$/.test(file)) {
    const resRe = /<(?:link|script|img)\b[^>]*(?:href|src)="(https?:\/\/)[^"]*"/gi;
    let m;
    while ((m = resRe.exec(text)) !== null) fail(`${rel} loads an external resource: ${m[0].slice(0, 60)}`);
  } else {
    const urlRe = /url\(\s*['"]?(https?:\/\/)[^)'"\s]*/gi;
    let m;
    while ((m = urlRe.exec(text)) !== null) fail(`${rel} loads an external url(): ${m[0].slice(0, 60)}`);
  }
}

// 4. License files exist; README SHA-256 values match the font files.
for (const lic of ["OFL.txt", "Rajdhani-OFL.txt"]) {
  const p = path.join(fontsDir, lic);
  if (!fs.existsSync(p)) fail(`license file missing: src/renderer/fonts/${lic}`);
  else {
    const text = fs.readFileSync(p, "utf8");
    if (!text.includes("SIL OPEN FONT LICENSE") || !text.includes("Version 1.1")) {
      fail(`${lic} is not the full SIL OFL 1.1 text`);
    }
  }
}
const readmePath = path.join(fontsDir, "README.txt");
if (!fs.existsSync(readmePath)) {
  fail("fonts/README.txt missing");
} else {
  const readme = fs.readFileSync(readmePath, "utf8");
  // Pair each "File: <name>" with the next "SHA-256: <hex>".
  const re = /File:\s*(\S+)[\s\S]*?SHA-256:\s*([0-9a-f]{64})/g;
  let seen = 0;
  let m;
  while ((m = re.exec(readme)) !== null) {
    seen++;
    const fontPath = path.join(fontsDir, m[1]);
    if (!fs.existsSync(fontPath)) {
      fail(`README lists font file that does not exist: ${m[1]}`);
      continue;
    }
    const buf = fs.readFileSync(fontPath);
    const actual = crypto.createHash("sha256").update(buf).digest("hex");
    if (actual !== m[2]) fail(`README SHA-256 mismatch for ${m[1]}: readme ${m[2].slice(0, 12)}... file ${actual.slice(0, 12)}...`);
    // Real font magic, never an HTML page.
    const magic = buf.readUInt32BE(0);
    const tag4 = buf.slice(0, 4).toString("latin1");
    const isFont = magic === 0x00010000 || tag4 === "OTTO" || tag4 === "true" || tag4 === "ttcf";
    if (!isFont) fail(`${m[1]} has no font magic (not a real font file)`);
    if (/<DOCTYPE|<html/i.test(buf.slice(0, 2048).toString("utf8"))) fail(`${m[1]} looks like an HTML page`);
  }
  if (seen < 2) fail(`README lists ${seen} font file(s), expected at least 2 (Share Tech Mono + Rajdhani)`);
  if (!/Rajdhani/i.test(readme) || !/Share Tech Mono/i.test(readme)) fail("README does not mention both fonts");
}

// 5. Tone classes for good/bad/neutral and the hostile outline.
for (const tone of ["good", "bad", "neutral"]) {
  if (!new RegExp(`data-tone="${tone}"`).test(css)) fail(`name-tags.css has no tone rule for ${tone}`);
}
if (!/\.is-hostile/.test(css)) fail("name-tags.css has no .is-hostile rule (hostile outline)");
if (!/230,\s*57,\s*70/.test(css)) fail(".is-hostile rules do not use the red tone");
// The renderer must actually apply the class for hostile tags.
const ntJs = fs.readFileSync(path.join(renderer, "name-tags.js"), "utf8");
if (!/is-hostile/.test(ntJs)) fail("name-tags.js never applies the is-hostile class");
const appJs = fs.readFileSync(path.join(renderer, "app.js"), "utf8");
if (!/hostile/.test(appJs)) fail("app.js never reads the hostile flag from contact rows");

// 6. No blur filters; only the 120 ms fade-in animation.
if (/filter:\s*blur|backdrop-filter/.test(css)) fail("name-tags.css uses a blur filter (performance rule)");
const anims = css.match(/animation:\s*[^;]+/g) || [];
for (const a of anims) {
  if (!/hud-names-fade-in\s+120ms/.test(a)) fail(`unexpected animation on the name tag layer: ${a}`);
}
if (!/@keyframes\s+hud-names-fade-in/.test(css)) fail("name-tags.css missing the hud-names-fade-in keyframes");

if (failures > 0) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log("OK: name tag style gate passed (local fonts, tone colors, hostile outline, no blur, no external URLs)");
console.log("# done test_name_tag_style.js");
