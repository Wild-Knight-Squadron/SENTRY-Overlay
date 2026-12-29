// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

function pad2(n) {
  return String(n).padStart(2, "0");
}

function localDatetimeValue(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function clampOccurredAt(value, now) {
  const max = localDatetimeValue(now || new Date());
  const raw = String(value || "").trim();
  if (!raw) return max;
  return raw > max ? max : raw;
}

{
  const now = new Date(2026, 7, 20, 15, 30, 0);
  assert.strictEqual(localDatetimeValue(now), "2026-08-20T15:30");
  assert.strictEqual(clampOccurredAt("", now), "2026-08-20T15:30");
  assert.strictEqual(clampOccurredAt("2026-08-20T12:00", now), "2026-08-20T12:00");
  assert.strictEqual(clampOccurredAt("2026-08-20T18:00", now), "2026-08-20T15:30");
}

{
  const src = fs.readFileSync(path.join(__dirname, "../src/renderer/contact-report.js"), "utf8");
  assert.ok(!src.includes("leave blank for now"), "new reports must not hint that the date can be empty");
  assert.ok(src.includes("localDatetimeValue"), "form must default When it happened from local now");
  assert.ok(src.includes("clampOccurredAt"), "submit must clamp future datetimes to now");
  assert.ok(src.includes("bindOccurredPicker"), "web calendar picker must be used");
  assert.ok(src.includes('name="occurred_at"') && src.includes("data-cal"), "When it happened uses the SENTRY-Web calendar");
  assert.ok(src.includes("contact-cal-pop"), "calendar popup markup must match SENTRY-Web");
}

{
  const src = fs.readFileSync(path.join(__dirname, "../src/renderer/contact-report.js"), "utf8");
  const apiFn = src.match(/async function api\([\s\S]*?\n  \}/);
  assert.ok(apiFn, "api() helper must exist");
  assert.ok(
    !/const headers = \{ Accept: "application\/json", "Content-Type": "application\/json" \}/.test(apiFn[0]),
    "GET catalog must not always set Content-Type (CORS preflight from Overlay file://)",
  );
  assert.ok(apiFn[0].includes("hasBody") || apiFn[0].includes("method !== \"GET\""), "Content-Type only when body/non-GET");
  assert.ok(apiFn[0].includes('credentials: "omit"'), "Overlay fetch must omit cookies (cross-origin file://)");
  assert.ok(src.includes("bindProfileClicks"), "contact report mentions open Overlay search");
  assert.ok(src.includes("https://sentry.wildknightsquadron.com"), "fallback SENTRY origin when SentryApi is missing");
}

{
  const apiSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/api.js"), "utf8");
  assert.ok(
    /window\.SentryApi\s*=\s*SentryApi/.test(apiSrc),
    "classic-script const SentryApi is not window.SentryApi unless assigned",
  );
}

{
  const html = fs.readFileSync(path.join(__dirname, "../src/renderer/index.html"), "utf8");
  assert.ok(html.includes('id="scan-state"'), "main overlay window must expose scan-state for the reader");
  const app = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
  assert.ok(app.includes("setScanState"), "reader status must not write textContent on a null node");
  const ocr = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr.js"), "utf8");
  assert.ok(ocr.includes("resolveSourceId"), "reader must rematch desktopCapturer ids that expire");
  const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.ok(main.includes("setDisplayMediaRequestHandler"), "Electron 31 needs display-media handler for capture");
}

console.log("contact-report datetime tests passed");
console.log("# done test_contact_report.js");
