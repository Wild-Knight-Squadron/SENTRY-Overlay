// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const WindowPolicy = require("../src/main/window-policy");
const DV = require("../src/renderer/data-view");

assert.ok(WindowPolicy.isClassicKind("dataFlow"), "pop-out is a classic window");
assert.strictEqual(WindowPolicy.classicAlwaysOnTop(), false);

assert.strictEqual(DV.isDataFlowPopout("popout=1"), true);
assert.strictEqual(DV.isDataFlowPopout("?popout=1"), true);
assert.strictEqual(DV.isDataFlowPopout("embed=1"), false);
assert.strictEqual(DV.isDataFlowPopout(""), false);

const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
const factory = main.slice(main.indexOf("function createDataFlowWindow"), main.indexOf("function createNarrativeWindow"));
assert.ok(factory.includes("function createDataFlowWindow"), "pop-out window factory");
assert.ok(main.includes("function closeDataFlowWindow"), "dock helper");
assert.ok(main.includes("rememberWin(\"dataFlow\""), "bounds remembered as dataFlow");
assert.ok(factory.includes("popout: \"1\""), "loads intel-streams with popout=1");
assert.ok(factory.includes("classic: \"1\""), "pop-out is a classic desktop window");
assert.ok(main.includes("ipcMain.handle(\"data-flow:popout\""), "pop-out IPC");
assert.ok(main.includes("ipcMain.handle(\"data-flow:dock\""), "dock IPC");
assert.ok(!factory.includes("listSources") && !factory.includes("desktopCapturer") && !factory.includes("getDisplayMedia"),
  "pop-out factory must not start capture");
assert.ok(factory.includes("contextIsolation: true"), "contextIsolation on");
assert.ok(factory.includes("nodeIntegration: false"), "nodeIntegration off");
assert.ok(factory.includes("sandbox: true"), "pop-out sandbox on");
assert.ok(main.includes("function hardenRendererContents"), "shared renderer harden helper");
assert.ok(main.includes('wc.on("will-navigate"'), "will-navigate blocked");
assert.ok(main.includes("setWindowOpenHandler"), "window.open denied");
assert.ok(main.includes('wc.on("will-attach-webview"'), "webview blocked");
assert.ok(main.includes("function openHttpsExternal"), "https-only external");
assert.ok(factory.includes("closeHudDrawer()"), "pop-out leaves the drawer");
assert.ok(main.includes("if (!quitting && !skip) createIntelStreamWindow()"), "close docks back");

const preload = fs.readFileSync(path.join(__dirname, "../src/main/preload-shared.js"), "utf8");
assert.ok(preload.includes("process.sandboxed"), "install-type require scoped to non-sandbox");
assert.ok(preload.includes("openDataFlowPopout"), "preload pop-out");
assert.ok(preload.includes("dockDataFlow"), "preload dock");
assert.ok(preload.includes("data-flow:popout"), "preload IPC name");

const html = fs.readFileSync(path.join(__dirname, "../src/renderer/intel-streams.html"), "utf8");
assert.ok(html.includes("id=\"btn-popout\""), "Pop out button");
assert.ok(html.includes("id=\"btn-dock\""), "Dock button");
assert.ok(html.includes("id=\"df-all-shards\""), "all-shards checkbox stays on the page");
assert.ok(html.includes("Content-Security-Policy"), "Data page CSP");
assert.ok(html.includes("default-src 'self'"), "CSP default-src self");
assert.ok(html.includes("style-src 'self' 'unsafe-inline'"), "CSP allows existing inline styles");
assert.ok(html.includes("avatar-proxy.js"), "Data page loads avatar proxy");
assert.ok(/img-src 'self' data:/.test(html) && !/img-src[^;]*https/.test(html), "CSP img-src not widened");

const dv = fs.readFileSync(path.join(__dirname, "../src/renderer/data-view.js"), "utf8");
assert.ok(dv.includes("openDataFlowPopout"), "data-view wires pop-out");
assert.ok(dv.includes("dockDataFlow"), "data-view wires dock");
assert.ok(dv.includes("function isDataFlowPopout"), "pop-out detector");

console.log("data-flow pop-out tests passed");
console.log("# done test_data_flow_popout.js");
