// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.97: Windows NAVCOM-ID sign-in uses the system-browser handoff (same as
// Linux 0.1.92+). The in-window Discord OAuth popup rendered blank on Windows
// (SynthHoot, 2026-10-10, Overlay 0.1.96): navcom.ai redirected to Discord, Discord
// never called back, and no state/CSRF error reached the server.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const NavcomLogin = require("../src/main/navcom-login");
const Handoff = require("../src/main/linux-auth-handoff");

assert.strictEqual(NavcomLogin.prefersBrowserHandoff("win32"), true, "Windows uses browser handoff");
assert.strictEqual(NavcomLogin.prefersBrowserHandoff("linux"), true, "Linux unchanged");
assert.strictEqual(NavcomLogin.prefersBrowserHandoff("darwin"), false, "other platforms untouched");
assert.strictEqual(NavcomLogin.prefersExternalDiscordOAuth("win32"), true);

// Secure handoff: only the hash of the secret travels in the browser URL; no
// tokens, pickup, or secret in the URL; loopback is 127.0.0.1 only.
const pair = Handoff.createHandoffPair();
const url = new URL(Handoff.overlayHandoffLoginUrl("https://sentry.wildknightsquadron.com/", pair.handoff, pair.hc, 51234));
assert.strictEqual(url.origin + url.pathname, "https://sentry.wildknightsquadron.com/oauth/login");
assert.strictEqual(url.searchParams.get("client"), "overlay");
assert.strictEqual(url.searchParams.get("hc"), Handoff.sha256Hex(pair.secret));
assert.ok(!url.href.includes(pair.secret), "secret never in URL");
assert.ok(!/token|pickup|discord\.com/i.test(url.search), "no tokens/pickup/Discord in URL");
assert.strictEqual(Handoff.LOOPBACK_HOST, "127.0.0.1");

// main.js: navcom:login takes the handoff branch before creating the legacy
// in-window login BrowserWindow, so Windows never paints Discord in Overlay.
const mainJs = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
const handler = mainJs.indexOf('ipcMain.handle("navcom:login"');
assert.ok(handler > 0, "navcom:login handler present");
const gate = mainJs.indexOf("NavcomLogin.prefersBrowserHandoff(process.platform)", handler);
const legacyWin = mainJs.indexOf("new BrowserWindow(", handler);
assert.ok(gate > handler && gate < legacyWin, "handoff gate precedes legacy login window");
assert.ok(mainJs.slice(gate, legacyWin).includes("loginWithBrowserHandoff(apiBase)"), "gate calls browser handoff");

console.log("windows auth handoff ok");
console.log("# done test_windows_auth_handoff.js");
