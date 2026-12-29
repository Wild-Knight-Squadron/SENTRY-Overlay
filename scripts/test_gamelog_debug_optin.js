// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Game.log debug forwarding must be opt-in (off by default) and
// must not be switched on by org membership or a remote flag.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const main = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const html = fs.readFileSync(path.join(root, "src/renderer/settings.html"), "utf8");
const js = fs.readFileSync(path.join(root, "src/renderer/settings.js"), "utf8");

assert.ok(/gameLogDebugForward:\s*false/.test(main), "default must be off");

const fnStart = main.indexOf("function verboseWanted()");
assert.ok(fnStart >= 0, "verboseWanted() present");
const fnBody = main.slice(fnStart, main.indexOf("\n}\n", fnStart));
assert.ok(/settings\.sessionToken/.test(fnBody), "requires sign-in");
assert.ok(/settings\.gameLogDebugForward === true/.test(fnBody), "honours the user opt-in only");
assert.ok(!/wksMemberCache/.test(fnBody), "WKS membership must not enable forwarding");
assert.ok(!/verboseForceCache/.test(fnBody), "remote verbose_force must not enable forwarding");

assert.ok(!/settings\.verboseLogForward\s*=\s*true/.test(main), "no auto-enable of the legacy key");
assert.ok(!/next\.verboseLogForward\s*=\s*true/.test(main), "settings save must not force it on");
assert.ok(/delete settings\.verboseLogForward/.test(main), "legacy auto-enabled value is dropped on load");

assert.ok(html.includes('id="game-log-debug-forward"'), "settings toggle present");
assert.ok(html.includes('id="game-log-debug-forward-hint"'), "settings description present");
assert.ok(/Off by default/.test(html.slice(html.indexOf('game-log-debug-forward-hint'))), "description says off by default");
assert.ok(/home-directory paths/.test(html.slice(html.indexOf('game-log-debug-forward-hint'))), "description mentions path scrubbing");
assert.ok(html.includes('id="btn-delete-debug-logs"'), "delete uploaded debug logs control is next to the opt-in");
assert.ok(/gameLogDebugForward:\s*event\.target\.checked === true/.test(js), "toggle persists the user's choice");


// parsepack unknown samples must not leave the PC
// unless debug forwarding is opted in (local Tail Game.log alone must stay local).
const unkStart = main.indexOf("onUnknowns:");
assert.ok(unkStart >= 0, "onUnknowns handler present");
const unkBody = main.slice(unkStart, unkStart + 900);
// 0.1.119: parser unknowns have their own opt-in (parsepackUnknownsForward, off by default).
assert.ok(/if \(!unknownsWanted\(\)\) return/.test(unkBody), "unknown samples early-return when opt-in is off");
assert.ok(/settings\.parsepackUnknownsForward === true/.test(main), "unknowns honour their own opt-in only");

assert.ok(html.includes("nothing from Game.log is sent to SENTRY just because this is on")
  || /nothing from Game\.log is sent/.test(html),
  "Tail Game.log hint says local-only does not upload");

const hint = html.slice(html.indexOf("game-log-debug-forward-hint"));
assert.ok(/Parser unknowns/.test(hint), "debug-forward hint names the Parser unknowns switch");
assert.ok(/Data &amp; Privacy|Data & Privacy/.test(hint), "debug-forward hint points at Data & Privacy");
assert.ok(!/Unknown Game\.log lines the parser cannot classify are also only sent while this is on/.test(hint),
  "debug-forward hint must not claim unknowns ride this toggle");

const maskClaim = hint.slice(0, hint.indexOf("</p>"));
assert.ok(/this debug stream/.test(maskClaim), "masking claim names the debug stream");
assert.ok(/Parser unknowns/.test(maskClaim), "masking claim names parser unknowns");
assert.ok(/one-time Upload Game\.log for analysis/.test(maskClaim), "masking claim names the one-time upload");
assert.ok(/session IDs, bearer tokens, cookies, API keys/.test(maskClaim), "masking claim lists secret shapes");
assert.ok(!/every path|all Game\.log|on every/.test(maskClaim), "masking claim must not say every path");
assert.ok(/This toggle does not send/.test(maskClaim), "debug-forward hint scopes the no-screenshot claim to this toggle");
assert.ok(!/one-time Upload Game\.log for analysis[^.]*does not send[^.]*screenshots/.test(maskClaim),
  "debug-forward hint must not say the one-time upload skips screenshots");

const uploadHintStart = html.indexOf("gamelog-upload-hint");
assert.ok(uploadHintStart >= 0, "one-time upload hint is present");
const uploadHint = html.slice(uploadHintStart, html.indexOf("</p>", uploadHintStart));
// Legal review 0.1.141 item 6: crops are no longer sent, so the hint no longer mentions them.
assert.ok(/those notes and matching Game\.log lines/.test(uploadHint), "upload hint says debug notes and matching Game.log lines are included");
assert.ok(!/crops?/i.test(uploadHint), "upload hint no longer mentions crops");
const usage = fs.readFileSync(path.join(root, "docs/USAGE.md"), "utf8");
assert.ok(/those notes with matching Game\.log lines/.test(usage),
  "USAGE says debug notes pack matching Game.log lines");
assert.ok(/Screenshot crops are no longer packed or sent/.test(usage),
  "USAGE says screenshot crops are no longer sent");
assert.ok(!/preview each crop and remove any you do not want to send/.test(usage),
  "USAGE no longer describes crop preview as current");

const upload = main.slice(main.indexOf('ipcMain.handle("gamelog:upload"'), main.indexOf("ipcMain.handle(\"contacts:open-brief\""));
const verbose = fs.readFileSync(path.join(root, "src/main/verbose-tail.js"), "utf8");
const pushLines = verbose.slice(verbose.indexOf("function pushLines("), verbose.indexOf("function pushHits("));
assert.ok(/redactSecrets\(String\(line\)\)/.test(pushLines), "debug stream masks Game.log lines");
assert.ok(/samples: \(row\.samples \|\| \[\]\)\.slice\(0, 3\)\.map\(\(s\) => redactSecrets\(String\(s\)\)/.test(unkBody),
  "parser unknowns mask samples");
assert.ok(/filtered = redactSecrets\(/.test(upload), "one-time upload masks the Game.log file text");
assert.ok(/redactContactDebugPackage\(/.test(upload), "one-time upload redacts every contact_debug text field");

const signInGate = upload.search(/if\s*\(\s*!settings\.sessionToken\s*\)/);
const firstFetch = upload.indexOf("fetch(");
assert.ok(signInGate >= 0, "one-time Game.log upload refuses when signed out");
assert.ok(firstFetch > signInGate, "signed-out upload returns before any request");
assert.ok(/Sign in with NAVCOM-ID to upload Game\.log for analysis/.test(upload),
  "signed-out upload tells the member to sign in");

console.log("gamelog debug forwarding is opt-in ok");
console.log("# done test_gamelog_debug_optin.js");
