// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// F31-03: when Game.log is rewritten in place (same inode, smaller than the
// live offset) the live tail resets to 0 and keeps reading. A read that was
// in flight at the time must not write its old end offset back or leave the
// tailer stuck, and a saved progress record never has offset > size.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { PassThrough } = require("stream");
const { createGameLogTailer, resumePlan } = require("../src/main/gamelog");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "f31-03-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, what) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (fn()) return; await sleep(25); }
  throw new Error(`timed out waiting for ${what}`);
}
const line = (i, tag) => `<2026-01-01T00:00:${String(i % 60).padStart(2, "0")}.000Z> ${tag} line ${i}\n`;

async function shrinkDuringInFlightRead() {
  const file = path.join(dir, "Game.log");
  const progressPath = path.join(dir, "progress.json");
  let big = "";
  for (let i = 0; i < 200; i += 1) big += line(i, "history");
  fs.writeFileSync(file, big);
  const ino = fs.statSync(file).ino;

  const seen = [];
  const tailer = createGameLogTailer({ progressPath, onRawLines: (raw) => seen.push(...raw) });
  assert.ok(tailer.start(file), "tailer started");
  const startOffset = tailer.getTailState().offset;
  assert.strictEqual(startOffset, Buffer.byteLength(big), "live tail starts at end of file");

  // Hold the next live read open so it is in flight when the file shrinks.
  const realCreate = fs.createReadStream;
  const held = [];
  fs.createReadStream = () => { const s = new PassThrough(); held.push(s); return s; };
  try {
    fs.appendFileSync(file, line(500, "before-shrink"));
    await waitFor(() => held.length > 0, 5000, "an in-flight live read");
  } finally {
    fs.createReadStream = realCreate;
  }
  const staleEnd = Buffer.byteLength(big) + Buffer.byteLength(line(500, "before-shrink"));

  // In-place rewrite: same inode, smaller than the live offset.
  fs.writeFileSync(file, line(1, "after-shrink"));
  assert.strictEqual(fs.statSync(file).ino, ino, "same inode preserved");
  await waitFor(() => seen.some((l) => l.includes("after-shrink line 1")), 5000, "post-shrink line");
  assert.ok(tailer.getTailState().offset < startOffset, "offset reset below the old live offset");

  // The stale stream now finishes: it must not restore its end offset or emit.
  held[0].write(line(999, "stale"));
  held[0].end();
  await sleep(50);
  assert.ok(!seen.some((l) => l.includes("stale")), "stale stream data ignored");
  assert.ok(tailer.getTailState().offset !== staleEnd, "stale end did not write the old offset back");

  // Tailing continues on the rewritten file.
  fs.appendFileSync(file, line(2, "after-shrink"));
  await waitFor(() => seen.some((l) => l.includes("after-shrink line 2")), 5000, "new content tailed after shrink");
  await waitFor(() => tailer.getTailState().offset === fs.statSync(file).size, 5000, "offset caught up to size");

  // Saved progress never has offset > size.
  tailer.stop();
  const saved = JSON.parse(fs.readFileSync(progressPath, "utf8"));
  for (const rec of Object.values(saved)) {
    assert.ok(rec.offset <= rec.size, `saved offset ${rec.offset} <= size ${rec.size}`);
    assert.ok(rec.offset <= fs.statSync(file).size, "saved offset within the real file");
  }
  console.log("ok shrink during in-flight read");
}

async function growthIsNotClampedToLaunchSize() {
  // Clamping must use the live size, not the size at launch: otherwise a
  // growing log would save an old offset and re-read on the next start.
  const file = path.join(dir, "Game2.log");
  const progressPath = path.join(dir, "progress2.json");
  fs.writeFileSync(file, line(0, "start"));
  const tailer = createGameLogTailer({ progressPath });
  tailer.start(file);
  await waitFor(() => tailer.getTailState().history.state === "done", 5000, "history done");
  for (let i = 1; i <= 20; i += 1) fs.appendFileSync(file, line(i, "grow"));
  const size = fs.statSync(file).size;
  await waitFor(() => tailer.getTailState().offset === size, 5000, "tail caught up");
  tailer.stop();
  const rec = Object.values(JSON.parse(fs.readFileSync(progressPath, "utf8")))[0];
  assert.strictEqual(rec.offset, size, "saved offset is the live offset");
  assert.strictEqual(rec.size, size, "saved size is the live size");
  console.log("ok growth saved at live offset");
}

function resumePlanStillResets() {
  assert.strictEqual(resumePlan({ firstLineHash: "a", offset: 50 }, { firstLineHash: "a", size: 10 }).offset, 0);
  console.log("ok resumePlan resets offset > size");
}

(async () => {
  resumePlanStillResets();
  await shrinkDuringInFlightRead();
  await growthIsNotClampedToLaunchSize();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("# done test_f31_03_shrink_reset.js");
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
