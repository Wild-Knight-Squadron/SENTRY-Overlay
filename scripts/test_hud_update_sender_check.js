// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.140 SEC-S3 (t1396) acceptance test: the hud:update IPC handler
// accepts tag payloads only from the reader host window.
// - Legitimate sender: the payload is forwarded to the game overlay window.
// - Other sender: returns false and nothing is forwarded.
// - Signed-out guard unchanged: non-empty tags from the legitimate sender
// are still refused without an active session.
// Synthetic fixtures only (SynthPilotA/SynthPilotB).

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const mainSrc = fs.readFileSync(path.join(root, "src", "main", "main.js"), "utf8");

// Slice the sender-check helper + the hud:update handler out of main.js
// and run them in a vm with stubbed windows/settings, exactly the way
// the legal R1 test slices the old handler.
const start = mainSrc.indexOf("function isHudUpdateSenderAllowed(event) {");
assert.ok(start >= 0, "isHudUpdateSenderAllowed helper exists in main.js");
const handlerStart = mainSrc.indexOf('ipcMain.handle("hud:update"', start);
assert.ok(handlerStart > start, "hud:update handler follows the helper");
const end = mainSrc.indexOf("\n  });", handlerStart);
assert.ok(end > handlerStart, "hud:update handler block closes");
const block = mainSrc.slice(start, end + 6);

function makeHarness(opts) {
  const o = opts || {};
  const sent = [];
  let handler = null;
  const mainFrame = { id: "reader-main-frame" };
  const readerWc = {
    isDestroyed: () => false,
    mainFrame: o.noMainFrame ? null : mainFrame,
  };
  const controlWc = { id: "control-wc", isDestroyed: () => false };
  const foreignWc = { id: "foreign-wc", isDestroyed: () => false };
  const readerHostWindow = o.noReaderHost ? null : {
    isDestroyed: () => Boolean(o.readerHostDestroyed),
    webContents: readerWc,
  };
  const gameHudWindow = o.noGameHud ? null : {
    isDestroyed: () => false,
    webContents: { send: (ch, p) => sent.push({ ch, p }) },
  };
  const sandbox = {
    ipcMain: { handle: (_ch, fn) => { handler = fn; } },
    readerHostWindow,
    gameHudWindow,
    settings: { sessionToken: o.sessionToken || "" },
  };
  vm.runInNewContext(block, sandbox);
  assert.strictEqual(typeof handler, "function", "extracted hud:update handler");
  return {
    handler,
    sent,
    events: {
      reader: { sender: readerWc, senderFrame: o.readerFrame === undefined ? mainFrame : o.readerFrame },
      readerNoFrame: { sender: readerWc },
      control: { sender: controlWc },
      foreign: { sender: foreignWc },
      none: {},
    },
  };
}

// ---- 1. legitimate sender: payload forwarded to the game overlay window ----
{
  const h = makeHarness({ sessionToken: "active-session" });
  const tags = [{ handle: "SynthPilotA" }, { handle: "SynthPilotB" }];
  assert.strictEqual(h.handler(h.events.reader, { tags }), true, "legitimate sender accepted");
  assert.strictEqual(h.sent.length, 1, "one forward to the game overlay window");
  assert.strictEqual(h.sent[0].ch, "hud:tags", "forwards on the hud:tags channel");
  assert.strictEqual(h.sent[0].p.tags.length, 2, "tag payload forwarded unchanged");
  assert.strictEqual(h.handler(h.events.reader, { tags: [] }), true, "clear payload accepted");
  assert.strictEqual(h.sent.length, 2, "clear payload forwarded");
}

// ---- 2. other senders: false back and nothing forwarded ----
{
  const h = makeHarness({ sessionToken: "active-session" });
  const tags = [{ handle: "SynthPilotA" }];
  assert.strictEqual(h.handler(h.events.control, { tags }), false, "control-window sender refused");
  assert.strictEqual(h.handler(h.events.foreign, { tags }), false, "foreign renderer sender refused");
  assert.strictEqual(h.handler(h.events.none, { tags }), false, "senderless event refused");
  assert.strictEqual(h.handler(null, { tags }), false, "null event refused");
  assert.strictEqual(h.sent.length, 0, "nothing forwarded for refused senders");
  // even an empty clear payload from a foreign sender goes nowhere
  assert.strictEqual(h.handler(h.events.foreign, { tags: [] }), false, "foreign clear payload refused");
  assert.strictEqual(h.sent.length, 0, "still nothing forwarded");
}

// ---- 3. frame check: senderFrame must be the reader host top frame ----
{
  const h = makeHarness({ sessionToken: "active-session" });
  const iframe = { id: "reader-iframe-frame" };
  h.events.reader.senderFrame = iframe;
  assert.strictEqual(h.handler(h.events.reader, { tags: [{ handle: "SynthPilotA" }] }), false,
    "iframe sender frame on the reader webContents refused");
  assert.strictEqual(h.sent.length, 0, "nothing forwarded for the iframe sender frame");
  // when Electron reports no sender frame, the webContents match alone passes
  const h2 = makeHarness({ sessionToken: "active-session", readerFrame: null });
  assert.strictEqual(h2.handler(h2.events.readerNoFrame, { tags: [] }), true,
    "missing senderFrame falls back to the webContents check");
  // and a webContents without mainFrame does not block the match either
  const h3 = makeHarness({ sessionToken: "active-session", noMainFrame: true });
  assert.strictEqual(h3.handler(h3.events.reader, { tags: [] }), true,
    "webContents without mainFrame still accepts the reader sender");
}

// ---- 4. signed-out guard unchanged for the legitimate sender ----
{
  const h = makeHarness({ sessionToken: "" });
  assert.strictEqual(h.handler(h.events.reader, { tags: [{ handle: "SynthPilotA" }] }), false,
    "signed-out: non-empty tags refused for the legitimate sender");
  assert.strictEqual(h.sent.length, 0, "signed-out: nothing forwarded for non-empty tags");
  assert.strictEqual(h.handler(h.events.reader, { tags: [] }), true,
    "signed-out: clearing tags still allowed for the legitimate sender");
  assert.strictEqual(h.sent.length, 1, "signed-out: clear payload forwarded");
}

// ---- 5. reader host or game overlay window gone: refused ----
{
  const h = makeHarness({ sessionToken: "active-session", readerHostDestroyed: true });
  assert.strictEqual(h.handler(h.events.reader, { tags: [] }), false, "destroyed reader host refuses");
  const h2 = makeHarness({ sessionToken: "active-session", noReaderHost: true });
  assert.strictEqual(h2.handler(h2.events.reader, { tags: [] }), false, "missing reader host window refuses");
  const h3 = makeHarness({ sessionToken: "active-session", noGameHud: true });
  assert.strictEqual(h3.handler(h3.events.reader, { tags: [] }), false, "gone game overlay window refuses");
  assert.strictEqual(h.sent.length + h2.sent.length + h3.sent.length, 0, "nothing forwarded in any gone case");
}

// ---- 6. source shape: the check runs before any forward ----
{
  const hStart = mainSrc.indexOf('ipcMain.handle("hud:update"');
  const hEnd = mainSrc.indexOf("\n  });", hStart);
  const block2 = mainSrc.slice(hStart, hEnd + 6);
  const checkIdx = block2.indexOf("isHudUpdateSenderAllowed(event)");
  const fwdIdx = block2.indexOf("hud:tags");
  assert.ok(checkIdx >= 0, "hud:update handler calls the sender check");
  assert.ok(fwdIdx > checkIdx, "the sender check runs before the forward");
  assert.ok(mainSrc.includes("event.sender !== readerHostWindow.webContents"),
    "the check compares the sender against the reader host webContents");
}

console.log("# done test_hud_update_sender_check.js");
