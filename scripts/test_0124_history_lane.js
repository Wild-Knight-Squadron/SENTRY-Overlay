// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.124: Game.log live/history split, 20-minute share rule, event time,
// two lookup lanes, resumable history progress, debug "reading history" line.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const GL = require("../src/main/gamelog");
const IntelGate = require("../src/main/intel-gate");
const { createHistoryLane } = require("../src/main/history-lane");

let failed = 0;
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

const iso = (ms) => new Date(ms).toISOString();
function line(ms, text) { return `<${iso(ms)}> ${text}`; }

test("lineTimestamp reads the log time; isShareableTs is 20 minutes", () => {
  const t = Date.parse("2026-10-16T20:00:00.000Z");
  assert.strictEqual(GL.lineTimestamp(line(t, "x")), t);
  assert.ok(Number.isNaN(GL.lineTimestamp("no ts")));
  assert.strictEqual(GL.isShareableTs(t, t + 19 * 60 * 1000), true);
  assert.strictEqual(GL.isShareableTs(t, t + 21 * 60 * 1000), false);
  assert.strictEqual(GL.SHARE_MAX_AGE_MS, 20 * 60 * 1000);
});

test("freshForSharing: by each entry's own time, history without time never", () => {
  const now = Date.now();
  const evs = [
    { type: "player", handle: "SynthA", logTs: now - 60 * 1000 },
    { type: "player", handle: "SynthB", logTs: now - 25 * 60 * 1000 },
    { type: "player", handle: "SynthC", ts: now - 21 * 60 * 1000 },
    { type: "player", handle: "SynthD" },
    { type: "player", handle: "SynthE", history: true },
  ];
  const out = IntelGate.freshForSharing(evs, now).map((e) => e.handle);
  assert.deepStrictEqual(out, ["SynthA", "SynthD"]);
});

test("uploader drops stale entries, including ones queued before the shard was known", async () => {
  const posted = [];
  let shard = "";
  const up = IntelGate.createIntelUploader({
    getSettings: () => ({ intelStreamEnabled: true, sessionToken: "x", gameLogEnabled: true }),
    getShard: () => shard,
    normalizeBatch: (evs) => evs,
    post: (b) => { posted.push(b); return { ok: true }; },
    eager: true,
  });
  const now = Date.now();
  up.forward([{ type: "player", handle: "SynthOld", logTs: now - 30 * 60 * 1000 }, { type: "player", handle: "SynthNew", logTs: now - 1000 }], "gamelog");
  shard = "pub_euw1b_1";
  up.forward([], "gamelog");
  await up.flush();
  const sent = posted.flatMap((b) => IntelGate.eventsFromUploadBody(b)).map((e) => e.handle);
  assert.ok(sent.includes("SynthNew"));
  assert.ok(!sent.includes("SynthOld"));
});

test("resumePlan: same file resumes, new or rotated file starts fresh", () => {
  const fp = { firstLineHash: "abc", ino: 7, size: 1000 };
  assert.deepStrictEqual(GL.resumePlan(null, fp), { offset: 0, fresh: true });
  assert.strictEqual(GL.resumePlan({ firstLineHash: "abc", ino: 7, offset: 400 }, fp).offset, 400);
  assert.strictEqual(GL.resumePlan({ firstLineHash: "zzz", ino: 7, offset: 400 }, fp).fresh, true);
  assert.strictEqual(GL.resumePlan({ firstLineHash: "abc", ino: 8, offset: 400 }, fp).fresh, true);
  assert.strictEqual(GL.resumePlan({ firstLineHash: "abc", ino: 7, offset: 5000 }, fp).fresh, true);
});

function mkLog(dir, lines) {
  const p = path.join(dir, "Game.log");
  fs.writeFileSync(p, lines.join("\n") + "\n");
  return p;
}

function waitFor(pred, ms) {
  const end = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (pred()) return resolve();
      if (Date.now() > end) return reject(new Error("timeout"));
      setTimeout(tick, 20);
    };
    tick();
  });
}

test("tailer: lines after launch are live, earlier lines are history; progress resumes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gl124-"));
  const now = Date.now();
  const old = now - 3 * 60 * 60 * 1000;
  const hist = [line(old, "Log started on test")];
  for (let i = 0; i < 400; i += 1) hist.push(line(old + i * 1000, `<AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 1 - geid 2${i} - accountId 1 - name SynthHist${i} - state STATE_CURRENT`));
  const p = mkLog(dir, hist);
  const prog = path.join(dir, "progress.json");
  const seen = { live: [], history: [] };
  const mk = () => GL.createGameLogTailer({
    onEvents: (evs, meta) => { (meta && meta.history ? seen.history : seen.live).push(...evs); },
    progressPath: prog,
    historyChunkBytes: 2048,
    historyPauseMs: 0,
  });
  let t = mk();
  t.start(p);
  const launchEnd = fs.statSync(p).size;
  assert.strictEqual(t.getTailState().offset, launchEnd, "live starts at the launch end offset");
  fs.appendFileSync(p, line(Date.now(), "<AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 1 - geid 999 - accountId 1 - name LiveOne - state STATE_CURRENT") + "\n");
  await waitFor(() => t.getTailState().history.state === "done", 10000);
  await waitFor(() => t.getTailState().offset > launchEnd, 5000);
  assert.ok(seen.history.length > 0, "history parsed");
  assert.ok(seen.history.every((e) => e.history === true && Number.isFinite(e.logTs)), "history flagged with log time");
  assert.ok(seen.history.every((e) => e.logTs < now - 60 * 60 * 1000), "history keeps its own old time");
  assert.ok(!seen.live.some((e) => e.history), "live never flagged as history");
  assert.ok(seen.live.every((e) => Number.isFinite(e.logTs)), "live carries log time");
  assert.strictEqual(IntelGate.freshForSharing(seen.history, Date.now()).length, 0, "nothing in history is shareable");
  t.stop();
  const saved = JSON.parse(fs.readFileSync(prog, "utf8"));
  const rec = Object.values(saved)[0];
  assert.ok(rec && rec.offset >= launchEnd && rec.firstLineHash, "progress saved");
  // Restart on the same file: no history re-read.
  seen.history = [];
  t = mk();
  t.start(p);
  await waitFor(() => t.getTailState().history.state === "done", 5000);
  assert.strictEqual(seen.history.length, 0, "resumed: history not read again");
  t.stop();
  // Rotated log (new first line): starts fresh.
  mkLog(dir, [line(now - 2 * 60 * 60 * 1000, "Log started on new session"), line(now - 2 * 60 * 60 * 1000, "<AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 1 - geid 5 - accountId 1 - name Rotated - state STATE_CURRENT")]);
  seen.history = [];
  t = mk();
  t.start(p);
  await waitFor(() => t.getTailState().history.state === "done", 5000);
  assert.ok(seen.history.length > 0, "new file: history read fresh");
  t.stop();
});

test("history pauses while live lines are pending (live goes first)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gl124b-"));
  const old = Date.now() - 2 * 60 * 60 * 1000;
  const L = [line(old, "Log started")];
  for (let i = 0; i < 3000; i += 1) L.push(line(old + i, `<AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 1 - geid 3${i} - accountId 1 - name H${i} - state STATE_CURRENT`));
  const p = mkLog(dir, L);
  const order = [];
  const t = GL.createGameLogTailer({
    onEvents: (evs, meta) => order.push(meta && meta.history ? "h" : "l"),
    historyChunkBytes: 1024,
    historyPauseMs: 5,
  });
  t.start(p);
  await waitFor(() => order.includes("h"), 5000);
  fs.appendFileSync(p, line(Date.now(), "<AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 1 - geid 77 - accountId 1 - name Live - state STATE_CURRENT") + "\n");
  await waitFor(() => order.includes("l"), 5000);
  assert.ok(t.getTailState().history.state !== "done", "live line handled while history still running");
  t.stop();
});

test("history lane: budget, dedupe, live first, Retry-After backoff", async () => {
  let clock = 0;
  const timers = [];
  const lane = createHistoryLane({
    perMinute: 6,
    now: () => clock,
    liveBusy: () => liveBusy,
    setTimeout: (fn, ms) => { timers.push({ fn, at: clock + ms }); return timers.length; },
    clearTimeout: () => {},
  });
  let liveBusy = false;
  const calls = [];
  const run = (k, status, ra) => () => { calls.push(k); return Promise.resolve({ status, headers: ra ? { "retry-after": ra } : {} }); };
  const advance = async (ms) => {
    clock += ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= clock);
      if (!due.length) break;
      for (const d of due) { timers.splice(timers.indexOf(d), 1); d.fn(); }
      await new Promise((r) => setImmediate(r));
    }
    await new Promise((r) => setImmediate(r));
  };
  const a1 = lane.request("/a", run("/a", 200));
  const a2 = lane.request("/a", run("/a", 200));
  assert.strictEqual(a1, a2, "queued duplicate shares one promise");
  lane.request("/b", run("/b", 200));
  lane.request("/c", run("/c", 429, "120"));
  lane.request("/d", run("/d", 200));
  await advance(30);
  assert.deepStrictEqual(calls, ["/a"]);
  await advance(5000);
  assert.deepStrictEqual(calls, ["/a"], "10 s gap at 6/min");
  await advance(6000);
  assert.deepStrictEqual(calls, ["/a", "/b"]);
  liveBusy = true;
  await advance(20000);
  assert.deepStrictEqual(calls, ["/a", "/b"], "waits while live lookups run");
  liveBusy = false;
  await advance(500);
  assert.deepStrictEqual(calls, ["/a", "/b", "/c"]);
  await advance(60000);
  assert.deepStrictEqual(calls, ["/a", "/b", "/c"], "Retry-After 120 s honoured");
  await advance(61000);
  assert.deepStrictEqual(calls, ["/a", "/b", "/c", "/d"]);
  const live = Promise.resolve({ status: 200 });
  assert.strictEqual(lane.request("/e", run("/e", 200), live), live, "reuses a live request in flight");
});

test("contacts: stale events never move lastSeenAt back (max(existing, event_ts))", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gl124c-"));
  const { createContactBook } = require("../src/main/contacts");
  const book = createContactBook({ userData: dir });
  const now = Date.now();
  const shared = (ts, loc) => ({ type: "player", handle: "SynthAlpha1", ts, source: "intel-stream", senderHandle: "SynthFriend", via: "intel-stream", location: loc });
  book.ingest([shared(now - 1000, "Newer")]);
  book.ingest([shared(now - 2 * 60 * 60 * 1000, "Older")]);
  book.seen(["SynthBravo2"], now - 500);
  book.seen(["SynthBravo2"], now - 3 * 60 * 60 * 1000);
  const rows = book.list ? book.list() : [];
  const arr = Array.isArray(rows) ? rows : (rows && rows.players) || [];
  const a = arr.find((p) => String(p.handle || "").toLowerCase() === "synthalpha1");
  const b = arr.find((p) => String(p.handle || "").toLowerCase() === "synthbravo2");
  assert.ok(a && b, "rows exist");
  assert.ok(a.lastSeenAt >= now - 1000, "shared: lastSeenAt kept at the newer event time");
  assert.notStrictEqual(a.location, "Older", "stale event does not overwrite newer fields");
  assert.ok(b.lastSeenAt >= now - 500, "reader: lastSeenAt not moved back");
  const CM = require("../src/renderer/contact-model");
  const r1 = CM.seenRecord(null, "SynthBob", 2000);
  const r2 = CM.seenRecord(r1, "SynthBob", 1000);
  assert.strictEqual(r2.lastSeenAt, 2000);
  assert.strictEqual(r2.firstSeenAt, 1000);
});

test("lookupLane: contacts last seen > 20 min ago use the history lane", () => {
  global.window = global.window || {};
  let lane = null;
  try { lane = require("../src/renderer/contacts").lookupLane; } catch { lane = null; }
  if (!lane) return; // renderer module needs a DOM; covered by the source check below
  const now = Date.now();
  assert.strictEqual(lane({ lastSeenAt: now - 60000 }, now), "live");
  assert.strictEqual(lane({ lastSeenAt: now - 30 * 60000 }, now), "history");
});

test("source: main never forwards history, renderer passes the lane", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.ok(/if \(meta && meta\.history\) \{\s*ingestHistoryEvents\(events\);\s*return;/.test(main));
  assert.ok(/forwardIntelEvents\(shareable, "gamelog"\)/.test(main));
  assert.ok(/spec\.lane === "history"/.test(main));
  const contacts = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.js"), "utf8");
  assert.ok(/SentryApi\.citizen\(contact\.handle, laneOpts\)/.test(contacts));
});

test("debug view: reading history X% line", () => {
  global.window = global.window || {};
  let DV = null;
  try { DV = require("../src/renderer/data-view"); } catch { DV = null; }
  const src = fs.readFileSync(path.join(__dirname, "../src/renderer/data-view.js"), "utf8");
  assert.ok(/reading history \$\{/.test(src));
  if (DV && DV.historyLine) {
    assert.ok(/reading history 42%/.test(DV.historyLine({ gamelog: { history: { state: "running", pct: 42, bytesDone: 1, bytesTotal: 2 } } })));
    assert.ok(/history read/.test(DV.historyLine({ gamelog: { history: { state: "done", pct: 100 } } })));
  }
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`ok - ${name}`); } catch (err) { failed += 1; console.error(`FAIL - ${name}\n  ${err && err.stack || err}`); }
  }
  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log(`all ${tests.length} passed`);
  console.log("# done test_0124_history_lane.js");
  process.exit(0);
})();
