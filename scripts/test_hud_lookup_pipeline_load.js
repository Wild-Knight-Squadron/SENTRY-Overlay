// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// SPLIT-07G (): hud-lookup-pipeline.js was split out of app.js. The
// split is declaration-only: the new file must not run any top-level statement
// that reads an app.js binding at load time (the only statements it may keep
// are function declarations and literal-only constants). The one top-level
// statement that does read app.js consts, the reader-host shared-lookup
// subscription, stays in app.js and must run there. Load hud-lookup-pipeline.js
// then app.js in a vm (the order the HTML files use) with a stub
// window.sentryOverlay and assert onSharedLookupOnly is called on a reader host.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const pipeSrc = fs.readFileSync(path.join(root, "src/renderer", "hud-lookup-pipeline.js"), "utf8");
const appSrc = fs.readFileSync(path.join(root, "src/renderer", "app.js"), "utf8");

// The pipeline file declares no top-level statement beyond function
// declarations and literal-only constants. Anything else that reads an app.js
// binding at load time would throw ReferenceError under vm.
assert.ok(
  !/^if \(IS_READER_HOST/.test(pipeSrc),
  "the reader-host subscription statement lives in app.js, not the pipeline file",
);
assert.ok(
  /if \(IS_READER_HOST && native && native\.onSharedLookupOnly\) native\.onSharedLookupOnly\(queueSharedLookups\)/.test(appSrc),
  "app.js wires the reader-host shared-lookup subscription",
);

function makeEl() {
  return {
    hidden: true,
    textContent: "",
    innerHTML: "",
    value: "",
    placeholder: "",
    title: "",
    className: "",
    style: {},
    dataset: {},
    children: [],
    clientWidth: 800,
    clientHeight: 600,
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    setAttribute() {},
    getAttribute() { return null; },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { height: 0, width: 0, top: 0, left: 0 }; },
    appendChild() {},
    append() {},
    focus() {},
    click() {},
    closest() { return null; },
    scrollIntoView() {},
  };
}

function loadBoth(readerHost) {
  const sharedCalls = [];
  const native = {
    getSettings: async () => ({ scannerEnabled: false, readerDebug: false, captureSourceId: "" }),
    navcomStatus: async () => ({ signedIn: false }),
    onSettings: () => {},
    appendLog: async () => {},
    reportReaderHostState: async () => {},
    getUpdate: async () => ({}),
    onUpdate: () => {},
    onOpenBrief: () => {},
    feedIsOpen: async () => false,
    onFeedOpenChanged: () => {},
    recordContacts: async () => {},
    updateHud: async () => {},
    setHudEnabled: async () => {},
    sendReaderDebug: async () => {},
    onSharedLookupOnly: (fn) => { sharedCalls.push(fn); },
  };
  const location = { search: readerHost ? "?readerHost=1" : "" };
  const document = {
    getElementById: () => makeEl(),
    createElement: () => makeEl(),
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    addEventListener: () => {},
    body: { dataset: {} },
  };
  const window = {
    sentryOverlay: native,
    location,
    addEventListener: () => {},
    innerWidth: 1280,
    innerHeight: 720,
    localStorage: { getItem: () => null, setItem: () => {} },
    NameParse: {},
    SentryApi: {},
  };
  const ctx = {
    window,
    document,
    console,
    URLSearchParams,
    URL,
    BroadcastChannel: undefined,
    ResizeObserver: undefined,
    fetch: async () => { throw new Error("no network in test"); },
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval,
    Date,
    Math,
    JSON,
    Promise,
    Set,
    Map,
    WeakMap,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Error,
    RegExp,
    Symbol,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    Infinity,
    NaN,
    Uint8ClampedArray,
    Float32Array,
    TextEncoder,
    TextDecoder,
    module: undefined,
    require: undefined,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  // Support modules app.js references at load time (state literal uses
  // BriefFields.defaults). They are UMD: no `module` in the ctx, so they set
  // the global. Load them before the pipeline, as the HTML does.
  vm.runInContext(fs.readFileSync(path.join(root, "src/renderer/brief-fields.js"), "utf8"), ctx, { filename: "brief-fields.js" });
  vm.runInContext(fs.readFileSync(path.join(root, "src/renderer/intel-tags.js"), "utf8"), ctx, { filename: "intel-tags.js" });
  vm.runInContext(fs.readFileSync(path.join(root, "src/renderer/api.js"), "utf8"), ctx, { filename: "api.js" });
  // Load order matters: hud-lookup-pipeline.js BEFORE app.js, as in the HTML.
  vm.runInContext(pipeSrc, ctx, { filename: "hud-lookup-pipeline.js" });
  vm.runInContext(appSrc, ctx, { filename: "app.js" });
  return { ctx, sharedCalls };
}

(async () => {
  // Reader host: the subscription statement in app.js must fire onSharedLookupOnly.
  {
    const { sharedCalls } = loadBoth(true);
    assert.strictEqual(sharedCalls.length, 1, "onSharedLookupOnly called once on a reader host");
    assert.strictEqual(typeof sharedCalls[0], "function", "onSharedLookupOnly receives the queue function");
  }

  // UI window (not a reader host): no subscription is made.
  {
    const { sharedCalls } = loadBoth(false);
    assert.strictEqual(sharedCalls.length, 0, "no onSharedLookupOnly on the UI window");
  }

  console.log("hud lookup pipeline load OK");
  console.log("# done test_hud_lookup_pipeline_load.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});