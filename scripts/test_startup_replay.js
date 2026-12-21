// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// Startup: contacts.json writes are coalesced (debounce) and flushed on quit,
// and a second start() on the same Game.log keeps the running history job.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GL = require("../src/main/gamelog");
const { createContactBook } = require("../src/main/contacts");

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const iso = (ms) => new Date(ms).toISOString();
const line = (ms, text) => `<${iso(ms)}> ${text}`;
const login = (geid, name) => `[Notice] <AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 1 - geid ${geid} - accountId 1 - name ${name} - state STATE_CURRENT`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, ms) {
  const end = Date.now() + ms;
  while (!pred()) { if (Date.now() > end) throw new Error("timeout"); await sleep(20); }
}

function countWrites(fn) {
  const real = fs.writeFileSync;
  let n = 0;
  fs.writeFileSync = function (f, ...rest) { if (String(f).includes("contacts.json")) n += 1; return real.call(fs, f, ...rest); };
  return Promise.resolve().then(fn).then(() => n, (e) => { throw e; }).finally(() => { fs.writeFileSync = real; });
}

test("contact book: default writes every change, debounce coalesces, flush writes now", async () => {
  const ev = (i) => [`SynthPilot${i}`];
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), "cbA-"));
  const a = createContactBook({ userData: dirA });
  const nA = await countWrites(() => { for (let i = 0; i < 20; i += 1) a.seen(ev(i), Date.now()); });
  assert.ok(nA >= 20, `immediate mode writes per change (got ${nA})`);

  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "cbB-"));
  const b = createContactBook({ userData: dirB, persistDebounceMs: 80 });
  const nB = await countWrites(async () => { for (let i = 0; i < 20; i += 1) b.seen(ev(i), Date.now()); await sleep(250); });
  assert.ok(nB >= 1 && nB <= 2, `debounced mode coalesces 20 changes into 1-2 writes (got ${nB})`);
  const saved = JSON.parse(fs.readFileSync(path.join(dirB, "contacts.json"), "utf8"));
  assert.strictEqual(saved.contacts.filter((c) => c.kind === "player").length, 20, "all changes are in the file");
  assert.ok(!fs.existsSync(path.join(dirB, "contacts.json.tmp")), "atomic rename leaves no tmp file");
  assert.ok(!/\n  "/.test(fs.readFileSync(path.join(dirB, "contacts.json"), "utf8")), "compact JSON");

  b.seen(ev(99), Date.now());
  b.flush();
  const after = JSON.parse(fs.readFileSync(path.join(dirB, "contacts.json"), "utf8"));
  assert.ok(after.contacts.some((c) => c.handle === "SynthPilot99"), "flush() writes pending changes immediately");
  const reloaded = createContactBook({ userData: dirB });
  assert.ok(reloaded.list(0, 1e12).some((r) => r.handle === "SynthPilot99"), "a restart sees flushed data");
});

test("tailer: start() on the file already tailed is a no-op; a different file restarts", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "glS-"));
  const old = Date.now() - 2 * 60 * 60 * 1000;
  const L = [line(old, "Log started")];
  for (let i = 0; i < 2000; i += 1) L.push(line(old + i, login(7000 + i, `SynthHist${i}`)));
  const p = path.join(dir, "Game.log");
  fs.writeFileSync(p, L.join("\n") + "\n");
  const statuses = [];
  const t = GL.createGameLogTailer({
    onEvents: () => {},
    onStatus: (s) => statuses.push(s),
    progressPath: path.join(dir, "progress.json"),
    historyChunkBytes: 4096,
    historyPauseMs: 5,
  });
  assert.strictEqual(t.start(p), true);
  await waitFor(() => t.getTailState().history.state === "running", 3000);
  const startedAt = t.getTailState().history.startedAt;
  const disabledBefore = statuses.filter((s) => s.enabled === false).length;
  assert.strictEqual(t.start(p), true, "second start returns true");
  assert.strictEqual(statuses.filter((s) => s.enabled === false).length, disabledBefore, "no stop() in between");
  assert.strictEqual(t.getTailState().history.startedAt, startedAt, "history job was not restarted");
  await waitFor(() => t.getTailState().history.state === "done", 15000);
  const other = path.join(dir, "Other.log");
  fs.writeFileSync(other, L.slice(0, 5).join("\n") + "\n");
  assert.strictEqual(t.start(other), true);
  assert.strictEqual(t.getTailState().path, other, "a different path restarts on the new file");
  t.stop();
});


test("main wiring: debounced book is flushed on will-quit; Clear party persists through the debounce", async () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.ok(/createContactBook\(\{[^}]*persistDebounceMs: 3000/.test(main), "app creates the book with a debounce");
  const quit = main.slice(main.indexOf('app.on("will-quit"'), main.indexOf('app.on("window-all-closed"'));
  assert.ok(quit.includes("contactBook.flush()"), "will-quit flushes the contact book");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbP-"));
  const b = createContactBook({ userData: dir, persistDebounceMs: 5000 });
  b.seen(["Pilot1"], Date.now());
  b.flush();
  b.clearParty();
  b.flush();
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "contacts.json"), "utf8"));
  assert.ok(saved.contacts.every((c) => !c.party), "no party flag saved after Clear party + flush");
  b.flush(); // nothing pending: no throw, no write
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`ok - ${name}`); } catch (err) { failed += 1; console.error(`not ok - ${name}\n${err && err.stack}`); }
  }
  if (failed) process.exit(1);
  console.log(`all ${tests.length} passed`);
  console.log("# done test_startup_replay.js");
})();
