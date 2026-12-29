// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.125: lookup cache (public persistent / private short) and archive reader.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createApiCache, laneOf, keyOf, wantsForce } = require("../src/main/api-cache");
const AR = require("../src/main/archive-reader");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "c125-"));
let t = 1_000_000;
const now = () => t;
const ok = (data) => ({ ok: true, status: 200, data });

assert.strictEqual(laneOf("/api/v1/citizens/Foo"), "public");
assert.strictEqual(laneOf("/api/v1/orgs/ABC?x=1"), "public");
assert.strictEqual(laneOf("/api/v1/intel/target/citizen/Foo"), "private");
assert.ok(!laneOf("/api/v1/auth/me"));
assert.strictEqual(keyOf("/api/v1/citizens/Foo?force_refresh=1&b=2&a=1"), keyOf("/api/v1/citizens/foo?a=1&b=2"));
assert.ok(wantsForce("/api/v1/citizens/foo?force_refresh=1", {}));
assert.ok(wantsForce("/api/v1/citizens/foo", { fresh: true }));

let c = createApiCache({ dir: () => tmp, now });
c.setUser("tokA");
const P = "/api/v1/citizens/Foo";
assert.strictEqual(c.get(P, {}), null);
c.put(P, ok({ handle: "SynthFoo" }));
assert.strictEqual(c.get(P, {}).data.handle, "SynthFoo");
assert.strictEqual(c.get(P, { fresh: true }), null, "refresh bypasses");
t += 59 * 60 * 1000; assert.ok(c.get(P, {}), "within 1h");
t += 2 * 60 * 1000; assert.strictEqual(c.get(P, {}), null, "1h ttl");
// 404 shorter ttl; no-scrape 404 doesn't answer scrape request
c.put("/api/v1/citizens/nope?scrape=0", { ok: false, status: 404, data: {} });
assert.ok(c.get("/api/v1/citizens/nope?scrape=0", {}));
c.put("/api/v1/citizens/gone", { ok: false, status: 404, data: {} });
t += 11 * 60 * 1000; assert.strictEqual(c.get("/api/v1/citizens/gone", {}), null, "404 10min");
// not finalized not cached
c.put("/api/v1/citizens/pend", ok({ finalized: false }));
assert.strictEqual(c.get("/api/v1/citizens/pend", {}), null);
// private ttl + invalidation
const I = "/api/v1/intel/target/citizen/Bar";
c.put(I, ok({ notes: [] }));
assert.ok(c.get(I, {}));
t += 60 * 1000; assert.ok(c.get(I, {}));
c.noteWrite("POST", "/api/v1/intel/notes", { target_type: "citizen", target_id: "bar" });
assert.strictEqual(c.get(I, {}), null, "own write invalidates");
c.put(I, ok({})); t += 2 * 60 * 1000 + 1; assert.strictEqual(c.get(I, {}), null, "2min private");
// persistence per user
c.put("/api/v1/orgs/ORG", ok({ sid: "ORG" })); c.flush();
let d = createApiCache({ dir: () => tmp, now }); d.setUser("tokA");
assert.ok(d.get("/api/v1/orgs/ORG", {}), "persisted for same user");
d.setUser("tokB"); assert.strictEqual(d.get("/api/v1/orgs/ORG", {}), null, "other user isolated");
d.setUser("tokA"); assert.ok(d.get("/api/v1/orgs/ORG", {}));
d.clearUser(); assert.strictEqual(d.get("/api/v1/orgs/ORG", {}), null);
d = createApiCache({ dir: () => tmp, now }); d.setUser("tokA");
assert.strictEqual(d.get("/api/v1/orgs/ORG", {}), null, "sign-out removes disk copy");
// LRU
const e = createApiCache({ dir: () => "", now, publicMax: 3 });
for (const h of ["a", "b", "c"]) e.put(`/api/v1/citizens/${h}`, ok({}));
e.get("/api/v1/citizens/a", {}); e.put("/api/v1/citizens/d", ok({}));
assert.strictEqual(e.get("/api/v1/citizens/b", {}), null, "LRU evicts oldest");
assert.ok(e.get("/api/v1/citizens/a", {}));
assert.ok(c.stats().hitRate > 0);

// archive reader
(async () => {
  const dir = path.join(tmp, "LIVE"); const bk = path.join(dir, "logbackups"); fs.mkdirSync(bk, { recursive: true });
  const line = (n) => `<2026-10-0${n}T10:00:00.000Z> [Notice] <AccountLoginCharacterStatus_Character> Character: createdAt 1 - updatedAt 2 - geid 10${n} - accountId 5${n} - name Tester${n} - state STATE_CURRENT [Team_GameServices][Login]\n`;
  for (let i = 1; i <= 3; i++) {
    const f = path.join(bk, `Game Build(1) 0${i}.log`);
    fs.writeFileSync(f, line(i).repeat(50));
    const at = new Date(Date.now() - (4 - i) * 86400000); fs.utimesSync(f, at, at);
  }
  const old = path.join(bk, "old.log"); fs.writeFileSync(old, line(9)); const oa = new Date(Date.now() - 30 * 86400000); fs.utimesSync(old, oa, oa);
  const list = AR.listArchives(bk, 3);
  assert.strictEqual(list.length, 3, "weeks cutoff");
  assert.ok(list[0].mtimeMs >= list[1].mtimeMs, "newest first");
  assert.strictEqual(AR.clampWeeks(99), 12); assert.strictEqual(AR.clampWeeks("x"), 3);
  const got = []; let busy = true;
  const prog = path.join(tmp, "archive-progress.json");
  const r = AR.createArchiveReader({ progressPath: prog, busy: () => busy, chunkBytes: 1024, pauseMs: 0, onEvents: (ev, meta) => { assert.ok(meta.archive && meta.history); got.push(...ev); } });
  r.start(path.join(dir, "Game.log"), 3);
  await new Promise((res) => setTimeout(res, 300));
  assert.strictEqual(got.length, 0, "waits while busy");
  busy = false;
  for (let i = 0; i < 100 && r.status().state !== "done"; i++) await new Promise((res) => setTimeout(res, 50));
  assert.strictEqual(r.status().state, "done");
  assert.ok(got.length > 0, "parsed archive events");
  assert.ok(got.every((x) => x.archive === true && x.history === true));
  const n1 = got.length;
  const r2 = AR.createArchiveReader({ progressPath: prog, busy: () => false, pauseMs: 0, onEvents: (ev) => got.push(...ev) });
  r2.start(path.join(dir, "Game.log"), 3);
  for (let i = 0; i < 100 && r2.status().state !== "done"; i++) await new Promise((res) => setTimeout(res, 20));
  assert.strictEqual(got.length, n1, "resume: files already done are skipped");
  console.log(`api-cache + archive-reader ok (${n1} archive events)`);
  console.log("# done test_0125_cache.js");
})().catch((err) => { console.error(err); process.exit(1); });
