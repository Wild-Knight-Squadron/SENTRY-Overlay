// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// F31-02: hard-cap the debug upload queue and write it asynchronously.
// Verifies (per ticket ):
// - the on-disk file stays at or under the hard cap (not just the counter),
// - saves are asynchronous (no writeFileSync on the main process),
// - non-mergeable items (no body.lines/body.events) are dropped oldest-first,
// - mergeable items are compacted, and the cap still holds after a merge
// (the merge must not hide growth from the accounting),
// - a 429 leaves items queued without growing the file; the next healthy
// drain shrinks the spool,
// - prune() drops persist to disk (no resurfacing on restart).
const assert = require("assert");
const os = require("os");
const path = require("path");
const fs = require("fs");
const { createDebugSpool, createBackoffLanes } = require("../src/main/api-backoff");

const CAP_SLACK = 0; // our accounting over-estimates by 1 byte, so disk <= cap exactly.

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "f31-02-"));
  const lanes = createBackoffLanes({ now: () => 0, random: () => 1 });
  const mk = (file, maxBytes, send) => createDebugSpool({ file, maxBytes, batch: 5, lanes, send });

  // 1) Enqueue many unique crop-shaped (non-mergeable) bodies: the on-disk
  // file must stay at or under the hard cap and oldest items are dropped.
  const cropBody = (id) => ({ image_id: `img_${id}`, hash: `h_${id}`, ts: 1000 + id });
  const f1 = path.join(dir, "q1.json");
  const q1 = mk(f1, 5000, async (it) => true);
  for (let i = 0; i < 50; i += 1) q1.add("/api/v1/overlay/telemetry", cropBody(i));
  assert.ok(q1.compactions() > 0, "compactions fired for excess non-mergeable items");
  assert.ok(q1.bytes() <= 5000, `byte size ${q1.bytes()} within 5000 cap`);
  assert.ok(q1.size() < 50, "some non-mergeable items were dropped");
  await q1.waitForSave();
  assert.ok(fs.existsSync(f1), "file persisted after async save");
  assert.ok(fs.statSync(f1).size <= 5000 + CAP_SLACK, `on-disk size ${fs.statSync(f1).size} within 5000 cap`);

  // 2) Persistence survives a restart (async save completed before reload).
  const q2 = mk(f1, 5000, async (it) => true);
  assert.ok(q2.size() > 0, "items loaded from disk after async save");
  assert.ok(q2.bytes() <= 5000, `reloaded spool ${q2.bytes()} within cap`);

  // 3) A 429 (failed send) leaves items queued and must not grow the file;
  // the next healthy drain shrinks the spool.
  const f3 = path.join(dir, "q3.json");
  let healthy = false;
  const q3 = mk(f3, 5000, async (it) => healthy);
  for (let i = 0; i < 10; i += 1) q3.add("/api/v1/overlay/telemetry", cropBody(100 + i));
  const before3 = q3.size();
  assert.ok(before3 === 10, "all 10 items queued before the failed drain");
  await q3.waitForSave();
  const fileBefore3 = fs.statSync(f3).size;
  const failedDrain = await q3.drain(); // 429: send() returns false
  assert.strictEqual(failedDrain, 0, "failed drain sent nothing");
  assert.strictEqual(q3.size(), before3, "items kept after failed drain");
  assert.ok(fs.statSync(f3).size <= fileBefore3, "failed drain did not grow the file");
  healthy = true;
  const okDrain = await q3.drain();
  assert.ok(okDrain >= 1, "healthy drain sent items");
  assert.ok(q3.size() < before3, "healthy drain shrank the spool");
  await q3.waitForSave();
  assert.ok(fs.statSync(f3).size < fileBefore3, "file shrank after healthy drain");

  // 4) Mergeable items (body.lines) are compacted, not dropped, and the cap
  // still holds on disk.
  const f4 = path.join(dir, "q4.json");
  const q4 = mk(f4, 1000, async () => true);
  for (let i = 0; i < 30; i += 1) q4.add("/api/v1/overlay/verbose-tail", { lines: [`line_${i}`] });
  assert.ok(q4.compactions() > 0, "mergeable items compacted");
  const keptLines = q4.items().reduce((n, it) => n + ((it.body && it.body.lines) ? it.body.lines.length : 0), 0);
  assert.strictEqual(keptLines, 30, "no mergeable lines were dropped");
  assert.ok(q4.bytes() <= 1000, `mergeable items capped at ${q4.bytes()}`);
  await q4.waitForSave();
  assert.ok(fs.statSync(f4).size <= 1000 + CAP_SLACK, `on-disk size ${fs.statSync(f4).size} within 1000 cap`);

  // 5) Regression: the cap must hold AFTER a compact merge too. Unique lines
  // (no dedup) on one path make the merged head grow; the old accounting
  // only subtracted the absorbed items and let the file exceed the cap.
  const f5 = path.join(dir, "q5.json");
  const q5 = mk(f5, 1500, async () => true);
  const longLine = (i) => "L" + i.toString(16).padEnd(2, "0") + "-".repeat(88); // 100 unique chars
  for (let i = 0; i < 15; i += 1) q5.add("/api/v1/overlay/verbose-tail", { lines: [longLine(i)] });
  assert.ok(q5.bytes() <= 1500, `post-merge accounting ${q5.bytes()} within 1500 cap`);
  await q5.waitForSave();
  assert.ok(fs.statSync(f5).size <= 1500 + CAP_SLACK, `on-disk size ${fs.statSync(f5).size} within 1500 cap after merge`);

  // 6) prune() must persist its drops; otherwise opt-out data resurfaces on restart.
  // Note: prune's contract is fn(item) => item (to keep) or false/null (to drop).
  const f6 = path.join(dir, "q6.json");
  const q6 = mk(f6, 5000, async () => true);
  q6.add("/api/v1/overlay/telemetry", { tag: "x", image_id: "drop_me" });
  q6.add("/api/v1/overlay/telemetry", { tag: "y", image_id: "keep_me" });
  await q6.waitForSave();
  const dropped = q6.prune((it) => (it.body && it.body.tag !== "x") ? it : false);
  assert.strictEqual(dropped, 1, "prune dropped the tagged item");
  await q6.waitForSave();
  const q6b = mk(f6, 5000, async () => true);
  assert.strictEqual(q6b.size(), 1, "pruned item stayed dropped across restart");
  assert.ok(q6b.items().every((it) => it.body.tag === "y"), "only the untagged item remains");

  // 6b) An over-size file left by an older build is capped on load.
  const f6c = path.join(dir, "q6c.json");
  const big = { v: 1, items: [] };
  for (let i = 0; i < 400; i += 1) big.items.push({ path: "/api/v1/overlay/telemetry", body: cropBody(1000 + i), count: 1, at: i });
  fs.writeFileSync(f6c, JSON.stringify(big));
  assert.ok(fs.statSync(f6c).size > 5000, "fixture starts over the cap");
  const q6c = mk(f6c, 5000, async () => true);
  assert.ok(q6c.bytes() <= 5000, `over-size spool capped on load (${q6c.bytes()})`);
  await q6c.waitForSave();
  assert.ok(fs.statSync(f6c).size <= 5000, `on-disk size ${fs.statSync(f6c).size} capped after load`);
  assert.ok(q6c.items().every((it) => it.at >= 300), "oldest items dropped first");

  // 6c) A burst of adds coalesces into few writes (not one per add).
  const f6d = path.join(dir, "q6d.json");
  let writes = 0;
  const countingFs = { ...fs, promises: { ...fs.promises, writeFile: (...a) => { writes += 1; return fs.promises.writeFile(...a); } } };
  const q6d = createDebugSpool({ file: f6d, maxBytes: 5000, batch: 5, lanes, send: async () => true, fs: countingFs });
  for (let i = 0; i < 100; i += 1) q6d.add("/api/v1/overlay/telemetry", cropBody(2000 + i));
  await q6d.waitForSave();
  assert.ok(writes <= 2, `burst of 100 adds coalesced into ${writes} write(s)`);
  assert.strictEqual(createDebugSpool({ file: f6d, maxBytes: 5000, lanes, send: async () => true }).size(), q6d.size(), "coalesced write holds the latest state");

  // 7) Async write: save() must not use writeFileSync on the main process.
  const mainMod = fs.readFileSync(path.join(__dirname, "../src/main/api-backoff.js"), "utf8");
  const saveFn = mainMod.slice(
    mainMod.indexOf("function save() {") + "function save() {".length,
    mainMod.indexOf("function dropExcess()")
  );
  assert.ok(saveFn.includes("await fsp.writeFile"), "save uses async write");
  assert.ok(!saveFn.includes("writeFileSync"), "save does not use writeFileSync");

  fs.rmSync(dir, { recursive: true, force: true });
  console.log("F31-02 tests ok");
  console.log("# done test_f31_02_debug_spool.js");
})().catch((err) => { console.error(err); process.exit(1); });
