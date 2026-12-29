// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Ticket 1395 (0.1.140-SEC-S4): the control window, reader host window,
// contacts window, contact report window and in-game overlay window must all
// get hardenRendererContents() applied right after creation and before their
// first content load: will-navigate prevention, will-attach-webview prevention
// and a deny window-open handler. The NAVCOM-ID login window keeps its own
// guards and is deliberately NOT hardened here.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");

// The shared helper must keep its three protections (existing tests also
// assert this; pinned here so a refactor cannot quietly drop one).
const harden = mainJs.slice(
  mainJs.indexOf("function hardenRendererContents"),
  mainJs.indexOf("function createDataFlowWindow"),
);
assert.ok(harden.length > 0, "hardenRendererContents helper exists");
assert.ok(harden.includes('wc.on("will-navigate"'), "helper blocks navigation");
assert.ok(harden.includes("preventDefault"), "navigation is prevented");
assert.ok(harden.includes('wc.on("will-attach-webview"'), "helper blocks webview attach");
assert.ok(harden.includes("setWindowOpenHandler"), "helper denies window.open");
assert.ok(harden.includes('action: "deny"'), "window.open action is deny");

// Each factory: slice between its declaration and the next top-level
// function, then assert the harden call sits inside the factory and BEFORE
// the first loadFile of that window.
function factorySource(fnName, nextMarker) {
  const start = mainJs.indexOf(`function ${fnName}`);
  assert.ok(start >= 0, `${fnName} factory exists`);
  const end = mainJs.indexOf(nextMarker, start + 1);
  assert.ok(end > start, `${fnName} factory end marker found`);
  return mainJs.slice(start, end);
}

const cases = [
  {
    name: "control window",
    fn: "createControlWindow",
    next: "// The name reader used to live only in the search drawer",
    win: "controlWindow",
    load: 'controlWindow.loadFile(path.join(__dirname, "..", "renderer", "contacts.html"))',
  },
  {
    name: "reader host window",
    fn: "createReaderHost",
    next: "function restartReaderHost",
    win: "readerHostWindow",
    load: 'readerHostWindow.loadFile(path.join(__dirname, "..", "renderer", "reader.html")',
  },
  {
    name: "contacts window",
    fn: "createContactsWindow",
    next: "function createReportWindow",
    win: "contactsWindow",
    load: 'contactsWindow.loadFile(path.join(__dirname, "..", "renderer", "contacts.html")',
  },
  {
    name: "contact report window",
    fn: "createReportWindow",
    next: "function feedWindowOpen",
    win: "reportWindow",
    // The creation-path load is the one after the guard; the reuse path
    // above it reloads the same packaged page for an already-hardened window.
    load: 'hardenRendererContents(reportWindow.webContents);\n  reportWindow.setOpacity(settings.opacity);\n  reportWindow.loadFile(file, { query });',
    loadIsGuarded: true,
  },
  {
    name: "in-game overlay window",
    fn: "createGameHudHost",
    next: "function destroyGameHudHost",
    win: "gameHudWindow",
    load: 'gameHudWindow.loadFile(path.join(__dirname, "..", "renderer", "ingame-hud.html"))',
  },
];

for (const c of cases) {
  const src = factorySource(c.fn, c.next);
  const guard = `hardenRendererContents(${c.win}.webContents)`;
  assert.ok(src.includes(guard), `${c.name}: hardenRendererContents is applied`);
  const guardAt = src.indexOf(guard);
  const loadAt = src.indexOf(c.load);
  if (c.loadIsGuarded) {
    // The load marker itself contains the guard; check the guard comes
    // immediately before the load and the load is the creation path.
    assert.ok(loadAt > 0, `${c.name}: creation-path load found`);
    assert.ok(
      src.indexOf(c.load) + c.load.length > src.indexOf(c.load) && src.slice(loadAt, loadAt + c.load.length).startsWith(guard),
      `${c.name}: hardening runs immediately before the creation-path load`,
    );
  } else {
    assert.ok(loadAt > 0, `${c.name}: first load found (${c.load})`);
    assert.ok(
      guardAt < loadAt,
      `${c.name}: hardening runs before the first content load`,
    );
  }
  // The guard must be applied to this window's webContents exactly once in
  // the factory (no double-attach when a factory is re-run).
  const occurrences = src.split(guard).length - 1;
  assert.strictEqual(occurrences, 1, `${c.name}: hardening applied exactly once`);
}

// The report window reuse path (window already open) reloads the packaged
// page without re-hardening; assert the guard is only applied on the
// creation path so listeners are never attached twice.
{
  const src = factorySource("createReportWindow", "function feedWindowOpen");
  const reuse = src.slice(src.indexOf("if (reportWindow && !reportWindow.isDestroyed())"), src.indexOf("const parent ="));
  assert.ok(reuse.includes("reportWindow.loadFile(file, { query });"), "reuse path reloads the packaged page");
  assert.ok(!reuse.includes("hardenRendererContents"), "reuse path does not re-harden");
}

// NAVCOM-ID login windows keep their own Discord-aware guards; the ticket
// says do not touch them, and they must not gain hardenRendererContents.
{
  const loginStart = mainJs.indexOf("NavcomLogin.loginWindowOptions");
  assert.ok(loginStart > 0, "login window options used");
  const aroundLogin = mainJs.slice(
    mainJs.lastIndexOf("function", loginStart),
    mainJs.indexOf("attachNavigationWatch"),
  );
  assert.ok(!aroundLogin.includes("hardenRendererContents"), "login window is not hardened");
}

// Behavioural check of the shared helper: a fake webContents collects the
// listeners, and the handler behavior is what the ticket requires.
{
  const body = mainJs.slice(
    mainJs.indexOf("function openHttpsExternal(url) {"),
    mainJs.indexOf("function createDataFlowWindow() {"),
  );
  const opened = [];
  const vm = require("vm");
  const ctx = {
    shell: { openExternal: (url) => { opened.push(url); return true; } },
    SettingsSecurity: {
      isSettingsHtmlUrl: (dest, allow) => {
        const a = String(dest || "");
        const b = String(allow || "");
        return Boolean(b) && a === b;
      },
    },
    String,
    Boolean,
    Object,
    Array,
  };
  vm.createContext(ctx);
  vm.runInContext(body + "\nthis.__harden = hardenRendererContents;", ctx);

  function fakeWc() {
    const listeners = {};
    let openHandler = null;
    return {
      isDestroyed: () => false,
      on: (name, fn) => { (listeners[name] = listeners[name] || []).push(fn); },
      setWindowOpenHandler: (fn) => { openHandler = fn; },
      listeners,
      getOpenHandler: () => openHandler,
    };
  }

  // Plain window: every navigation is prevented.
  const wc = fakeWc();
  ctx.__harden(wc);
  assert.ok(wc.listeners["will-navigate"].length === 1, "will-navigate listener attached");
  assert.ok(wc.listeners["will-attach-webview"].length === 1, "will-attach-webview listener attached");
  assert.ok(typeof wc.getOpenHandler() === "function", "window-open handler installed");

  let prevented = 0;
  const navEvent = { url: "https://sentry.wildknightsquadron.com/elsewhere", preventDefault: () => { prevented += 1; } };
  wc.listeners["will-navigate"][0](navEvent, navEvent.url);
  assert.strictEqual(prevented, 1, "foreign navigation is prevented");

  let webviewPrevented = 0;
  const attachEvent = { preventDefault: () => { webviewPrevented += 1; } };
  wc.listeners["will-attach-webview"][0](attachEvent);
  assert.strictEqual(webviewPrevented, 1, "webview attach is prevented");

  const decision = wc.getOpenHandler()({ url: "https://sentry.wildknightsquadron.com/docs" });
  assert.ok(decision && decision.action === "deny", "window.open is denied");
  assert.deepStrictEqual(opened, ["https://sentry.wildknightsquadron.com/docs"], "https opens externally");
  opened.length = 0;
  wc.getOpenHandler()({ url: "http://sentry.wildknightsquadron.com/plain" });
  assert.deepStrictEqual(opened, [], "non-https window.open never opens");

  // allowFileUrl: only the exact packaged settings URL passes (the real
  // matcher is SettingsSecurity.isSettingsHtmlUrl; mirror its exact-match
  // semantics here so the helper wiring is what is under test).
  const wc2 = fakeWc();
  const allowUrl = "file:///opt/sentry/renderer/settings.html";
  ctx.__harden(wc2, { allowFileUrl: allowUrl });
  let prevented2 = 0;
  const okEvent = { preventDefault: () => { prevented2 += 1; } };
  wc2.listeners["will-navigate"][0](okEvent, allowUrl);
  assert.strictEqual(prevented2, 0, "packaged settings.html navigation passes");
  wc2.listeners["will-navigate"][0](okEvent, `${allowUrl}?embed=1`);
  assert.strictEqual(prevented2, 1, "a settings.html query variant is refused by the stub matcher");
  wc2.listeners["will-navigate"][0](okEvent, "file:///opt/sentry/renderer/contacts.html");
  assert.strictEqual(prevented2, 2, "other packaged pages are still prevented");
  wc2.listeners["will-navigate"][0](okEvent, "https://sentry.wildknightsquadron.com/settings.html");
  assert.strictEqual(prevented2, 3, "https settings.html suffix is prevented");

  // Destroyed webContents: no crash, no listeners.
  const dead = { isDestroyed: () => true, on: () => assert.fail("dead wc must not get listeners"), setWindowOpenHandler: () => assert.fail("dead wc must not get a handler") };
  ctx.__harden(dead);
}

console.log("nav guards tests passed");
console.log(`# done ${require("path").basename(__filename)}`);