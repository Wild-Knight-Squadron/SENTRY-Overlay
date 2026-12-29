// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const helper = require("../src/renderer/debug-logs-delete");

assert.deepStrictEqual(helper.parseCounts({
  files_deleted: 3,
  lines_deleted: 1200,
  bytes_deleted: 4096,
  held_kept: 2,
  deleted_at: null,
}), {
  files_deleted: 3,
  lines_deleted: 1200,
  bytes_deleted: 4096,
  held_kept: 2,
  legacy_unverified_kept: 0,
  deleted_at: null,
});
assert.strictEqual(helper.parseCounts({
  files_deleted: 3,
  lines_deleted: 8,
  bytes_deleted: 1234,
  held_kept: 1,
  deleted_at: "2026-10-04T05:50:00.000000Z",
}).deleted_at, "2026-10-04T05:50:00.000000Z");
assert.strictEqual(
  helper.confirmMessage({ files_deleted: 3, lines_deleted: 1200 }),
  "This permanently deletes 3 files / 1200 log lines you uploaded to SENTRY servers. This can't be undone.",
);
assert.strictEqual(
  helper.resultMessage({ files_deleted: 3, lines_deleted: 1200 }),
  "Deleted 3 files and 1200 log lines from SENTRY servers.",
);
assert.strictEqual(helper.heldKeptMessage({ held_kept: 2 }), "Some items are retained under our policy.");
assert.strictEqual(helper.heldKeptMessage({ held_kept: 0 }), "");
assert.ok(helper.optOutHint(true).includes("does not turn off debug logging"));
assert.strictEqual(helper.optOutHint(false), "");
assert.strictEqual(helper.errorMessage({ status: 0, message: "fetch failed" }), "SENTRY is unreachable right now. Check your connection and try again.");
assert.strictEqual(helper.errorMessage({ status: 429, message: "Too many debug-log requests" }), "Too many debug-log requests. Wait a few minutes and try again.");
assert.strictEqual(
  helper.errorMessage({ status: 429, retryAfter: 300, message: "Too many debug-log requests" }),
  "Too many debug-log requests. Wait 5 minutes and try again.",
);
assert.strictEqual(helper.errorMessage({ status: 401, message: "Sign in required" }), "Sign in with NAVCOM-ID to delete uploaded debug logs.");
assert.strictEqual(helper.errorMessage({ status: 403, message: "Overlay API tokens are not allowed" }), "Sign in with NAVCOM-ID. Overlay API tokens cannot delete debug logs.");

const root = path.join(__dirname, "..");
const apiJs = fs.readFileSync(path.join(root, "src/renderer/api.js"), "utf8");
const html = fs.readFileSync(path.join(root, "src/renderer/settings.html"), "utf8");
const js = fs.readFileSync(path.join(root, "src/renderer/settings.js"), "utf8");
const hint = html.slice(html.indexOf("game-log-debug-forward-hint"));

const pathMatches = apiJs.match(/\/api\/v1\/overlay\/debug-logs/g) || [];
assert.strictEqual(pathMatches.length, 1, "debug-logs path must live in one constant");
assert.ok(apiJs.includes('const OVERLAY_DEBUG_LOGS_PATH = "/api/v1/overlay/debug-logs"'), "named constant for the API PR");
assert.ok(apiJs.includes("overlayDebugLogsPreview"), "GET preview uses the authenticated client");
assert.ok(apiJs.includes("overlayDebugLogsDelete"), "DELETE uses the authenticated client");
assert.ok(/request\(OVERLAY_DEBUG_LOGS_PATH,\s*\{\s*method:\s*"GET"/.test(apiJs), "preview is GET");
assert.ok(/request\(OVERLAY_DEBUG_LOGS_PATH,\s*\{\s*method:\s*"DELETE"/.test(apiJs), "delete is DELETE");
assert.ok(apiJs.includes("retry-after") || apiJs.includes("retryAfter"), "429 Retry-After is surfaced");
assert.ok(!/Bearer |sessionToken\s*=/.test(apiJs.slice(apiJs.indexOf("OVERLAY_DEBUG_LOGS_PATH"))), "no new tokens for debug-logs");

assert.ok(html.includes('id="btn-delete-debug-logs"'), "delete button in Options");
assert.ok(html.includes("Delete my uploaded debug logs"), "button label");
assert.ok(html.indexOf("btn-delete-debug-logs") > html.indexOf("game-log-debug-forward"), "button sits with the debug opt-in");
assert.ok(html.includes('id="debug-logs-delete-status"'), "status line for preview/delete result");
assert.ok(/OS user names|home-directory paths|hostname/i.test(hint), "opt-in hint mentions identity scrubbing");
assert.ok(html.includes("debug-logs-delete.js"), "settings loads delete-log helper");

assert.ok(js.includes("onDeleteDebugLogs"), "settings wires the delete control");
assert.ok(js.includes("overlayDebugLogsPreview"), "click previews via SentryApi");
assert.ok(js.includes("overlayDebugLogsDelete"), "confirm deletes via SentryApi");
assert.ok(js.includes("window.confirm"), "confirm dialog before DELETE");
assert.ok(js.includes("dataset.busy"), "button disables while the request is in flight");
assert.ok(js.includes("navigator.onLine"), "offline short-circuits the request");
const deleteFn = js.slice(js.indexOf("async function onDeleteDebugLogs"), js.indexOf("function bindUi"));
assert.ok(deleteFn.includes("overlayDebugLogsDelete"), "delete function is bounded correctly");
assert.ok(!/persist\s*\(/.test(deleteFn), "delete must not change the opt-in");
assert.ok(js.includes("optOutHint") || js.includes("does not turn off debug logging"), "suggest turning debug logging off after delete");
assert.ok(!/https?:\/\/\S+/.test(apiJs.slice(apiJs.indexOf("OVERLAY_DEBUG_LOGS_PATH"), apiJs.indexOf("async function contactReportCatalog"))), "debug-logs API notes must not embed hosts");

console.log("delete uploaded debug logs UI + API contract");

{
  const H = require("../src/renderer/debug-logs-delete.js");
  const c = H.parseCounts({ files_deleted: 1, lines_deleted: 2, held_kept: 0, legacy_unverified_kept: 3 });
  assert.strictEqual(c.legacy_unverified_kept, 3);
  assert.ok(H.legacyKeptMessage(c).includes("support"));
  assert.strictEqual(H.legacyKeptMessage({ legacy_unverified_kept: 0 }), "");
  console.log("legacy_unverified_kept surfaced ok");
  console.log("# done test_debug_logs_delete.js");
}
