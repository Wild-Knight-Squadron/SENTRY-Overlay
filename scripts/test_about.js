// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/* test_about.js — T30 / GPL-27: About section and Notices window tests.
 * Asserts the exact strings rendered by settings.js renderAbout(), and that
 * the about:open-notices IPC handler takes no path argument. */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SETTINGS_JS = path.join(ROOT, "src", "renderer", "settings.js");
const SETTINGS_HTML = path.join(ROOT, "src", "renderer", "settings.html");
const LICENSE_INFO = path.join(ROOT, "src", "main", "license-info.js");
const MAIN_JS = path.join(ROOT, "src", "main", "main.js");
const NOTICES_HTML = path.join(ROOT, "src", "renderer", "notices.html");

const EXPECTED_ABOUT = "SENTRY Overlay is free software under the GNU GPL v3 (GPL-3.0-only), with no warranty. Source: https://github.com/Wild-Knight-Squadron/SENTRY-Overlay. Name reading is based on IRIS by Niteb1rd (GPL-3.0).";
const EXPECTED_CIG = "SENTRY Overlay is an unofficial fan project and is not affiliated with Cloud Imperium Games or Roberts Space Industries. Star Citizen and Roberts Space Industries are trademarks of their owners.";
const EXPECTED_COPYRIGHT = "Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.";

let passed = 0;
function ok(name, fn) {
  fn();
  passed += 1;
  console.log("ok - " + name);
}

// Extract string literals from renderAbout() in settings.js and compare to
// the exact expected strings. No local copies: the assertions run against
// what the shipped code contains.
function stringsFromRenderAbout() {
  const src = fs.readFileSync(SETTINGS_JS, "utf8");
  const start = src.indexOf("function renderAbout()");
  assert.ok(start >= 0, "renderAbout() exists in settings.js");
  const body = src.slice(start, src.indexOf("\n}", start));
  const literals = [...body.matchAll(/(?:textContent\s*=|textContent:)\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  assert.ok(literals.length >= 3, "renderAbout() sets at least three textContent strings, found " + literals.length);
  return literals;
}

ok("renderAbout() first paragraph equals exact About text", () => {
  const [about] = stringsFromRenderAbout();
  assert.strictEqual(about, EXPECTED_ABOUT);
});

ok("renderAbout() second paragraph equals exact CIG line", () => {
  const [, cig] = stringsFromRenderAbout();
  assert.strictEqual(cig, EXPECTED_CIG);
});

ok("renderAbout() third paragraph equals exact copyright line", () => {
  const [, , copyright] = stringsFromRenderAbout();
  assert.strictEqual(copyright, EXPECTED_COPYRIGHT);
});

ok("settings.html has About tab, panel and Notices button", () => {
  const html = fs.readFileSync(SETTINGS_HTML, "utf8");
  assert.ok(html.includes('data-tab="about"') || html.includes("about-tab"), "settings.html has an About tab");
  assert.ok(html.includes('data-panel="about"'), "settings.html has an About panel");
  assert.ok(html.includes('id="btn-notices"'), "settings.html has a Notices button");
});

ok("license-info.js exports the real PUBLIC_SOURCE_URL and a placeholder checker", () => {
  const src = fs.readFileSync(LICENSE_INFO, "utf8");
  const mod = require(LICENSE_INFO);
  assert.strictEqual(mod.PUBLIC_SOURCE_URL, "https://github.com/Wild-Knight-Squadron/SENTRY-Overlay");
  assert.strictEqual(typeof mod.isSourceUrlPlaceholder, "function");
  assert.strictEqual(mod.isSourceUrlPlaceholder(), false, "real URL is not a placeholder");
  assert.ok(src.includes("module.exports"), "license-info.js exports values");
});

ok("about:open-notices handler exists and accepts no path argument", () => {
  const src = fs.readFileSync(MAIN_JS, "utf8");
  const m = src.match(/ipcMain\.handle\(\s*"about:open-notices"\s*,\s*(async\s*)?\(([^)]*)\)/);
  assert.ok(m, "ipcMain.handle(\"about:open-notices\") exists");
  const params = m[2].trim();
  assert.strictEqual(params, "", "handler declares no parameters (no path argument)");
});

ok("notices handler reads only the two named files from the resources dir", () => {
  const src = fs.readFileSync(MAIN_JS, "utf8");
  const fn = src.match(/function createNoticesWindow\(\)[\s\S]*?\n\}/);
  assert.ok(fn, "createNoticesWindow() exists");
  const body = fn[0];
  assert.ok(body.includes("NOTICE_FILE"), "reads NOTICE_FILE");
  assert.ok(body.includes("THIRD_PARTY_NOTICES_FILE"), "reads THIRD_PARTY_NOTICES_FILE");
  assert.ok(!body.includes("process.argv"), "no argv-derived path");
  assert.ok(!body.includes("event.sender"), "no sender-derived path");
  // Any path in the handler must come from path.join(resourcesDir, <named file>).
  const joins = [...body.matchAll(/path\.join\(([^)]*)\)/g)].map((j) => j[1]);
  for (const j of joins) {
    assert.ok(/resourcesDir|NOTICE_FILE|THIRD_PARTY_NOTICES_FILE|__dirname/.test(j),
      "path.join uses only named files: " + j);
  }
});

ok("missing-file message is clear", () => {
  const src = fs.readFileSync(MAIN_JS, "utf8");
  assert.ok(/NOTICE file not found/.test(src), "clear missing-NOTICE message");
  assert.ok(/Third-Party Notices file not found/.test(src), "clear missing-notices message");
});

ok("notices.html exists and needs no extra renderer script", () => {
  const html = fs.readFileSync(NOTICES_HTML, "utf8");
  assert.ok(html.includes("Notices"), "notices.html is a notices page");
  assert.ok(!html.includes('src="notices.js"'), "no external renderer script (allowed-files only)");
  assert.ok(!html.includes("require("), "no require() in notices.html");
});

ok("preload exposes openNotices on the same channel the handler uses", () => {
  let preloadSrc = fs.readFileSync(path.join(ROOT, "src", "main", "preload.js"), "utf8");
  // 0.1.137 split UI: preload.js builds its API from preload-shared.js, so check both.
  preloadSrc += "\n" + fs.readFileSync(path.join(ROOT, "src", "main", "preload-shared.js"), "utf8");
  const m = preloadSrc.match(/openNotices:\s*\(\)\s*=>\s*ipcRenderer\.invoke\(\s*"([^"]+)"/);
  assert.ok(m, "preload exposes openNotices as an ipcRenderer.invoke call");
  const channel = m[1];
  const mainSrc = fs.readFileSync(MAIN_JS, "utf8");
  assert.ok(mainSrc.includes(`ipcMain.handle("${channel}"`),
    "preload channel matches the main-process handler: " + channel);
  assert.strictEqual(channel, "about:open-notices", "channel is about:open-notices");
});

ok("settings.js defines showTab exactly once", () => {
  const src = fs.readFileSync(SETTINGS_JS, "utf8");
  const matches = src.match(/function showTab\(/g) || [];
  assert.strictEqual(matches.length, 1, "one showTab definition, found " + matches.length);
  // The single showTab must contain the about branch.
  const start = src.indexOf("function showTab(");
  const body = src.slice(start, src.indexOf("\n}", start));
  assert.ok(body.includes('name === "about"') && body.includes("renderAbout()"),
    "the one showTab handles the about tab");
});

ok("notices window uses app.getAppPath() when unpackaged", () => {
  const src = fs.readFileSync(MAIN_JS, "utf8");
  const fn = src.match(/function createNoticesWindow\(\)[\s\S]*?\n\}/);
  assert.ok(fn, "createNoticesWindow() exists");
  const body = fn[0];
  assert.ok(body.includes("app.isPackaged"),
    "resourcesPath is only used when app.isPackaged (else Electron's own folder)");
  assert.ok(body.includes("app.getAppPath()"),
    "unpackaged runs read the license files from the app path");
});

console.log(passed + " tests, 0 failures");
console.log("# done test_about.js");
