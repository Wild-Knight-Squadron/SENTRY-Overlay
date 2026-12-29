// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const os = require("os");
const fs = require("fs");
const path = require("path");
const { createBoundedMap, trimMap, trimMapByAge } = require("../src/main/bounded-map");
const { createContactBook, PLAYERS_MAX, SHIPS_MAX } = require("../src/main/contacts");
const LastSeen = require("../src/renderer/last-seen-reports");

let t = 1000;
const lru = createBoundedMap({ max: 3, ttlMs: 100, now: () => t });
lru.set("a", 1);
lru.set("b", 2);
lru.set("c", 3);
assert.strictEqual(lru.size, 3);
lru.set("d", 4);
assert.strictEqual(lru.get("a"), undefined, "oldest evicted");
assert.strictEqual(lru.get("b"), 2);
t += 200;
assert.strictEqual(lru.get("b"), undefined, "ttl expired");

{
  const touched = createBoundedMap({ max: 3, now: () => 1 });
  touched.set("a", 1);
  touched.set("b", 2);
  touched.set("c", 3);
  assert.strictEqual(touched.get("a"), 1);
  touched.set("d", 4);
  assert.strictEqual(touched.get("a"), 1, "recently read key survives");
  assert.strictEqual(touched.get("b"), undefined, "unread oldest evicted");
}

const m = new Map([["a", { at: 1 }], ["b", { at: 2 }], ["c", { at: 3 }]]);
assert.strictEqual(trimMap(m, 2), 1);
assert.strictEqual(m.size, 2);
const aged = new Map([
  ["old", { lastSeenAt: 1 }],
  ["new", { lastSeenAt: 900 }],
  ["SynthKeep", { lastSeenAt: 1, pin: true }],
  ["none", {}],
]);
const n = trimMapByAge(aged, {
  now: 1000,
  ttlMs: 100,
  max: 10,
  ageOf: (row) => row.lastSeenAt,
  keep: (_k, row) => row.pin,
});
assert.ok(n >= 1);
assert.ok(aged.has("SynthKeep") && aged.has("new") && aged.has("none") && !aged.has("old"));

{
  const cap = new Map([
    ["oldA", { lastSeenAt: 1 }],
    ["oldB", { lastSeenAt: 2 }],
    ["oldC", { lastSeenAt: 3 }],
    ["none", {}],
    ["SynthKeep", { lastSeenAt: 1, pin: true }],
  ]);
  const dropped = trimMapByAge(cap, {
    now: 1000,
    max: 3,
    ageOf: (row) => row.lastSeenAt,
    keep: (_k, row) => row.pin,
  });
  assert.ok(dropped >= 1);
  assert.ok(cap.has("SynthKeep") && cap.has("none"), "protected and untimed rows survive cap trim");
  assert.strictEqual(cap.size, 3);
}

assert.ok(PLAYERS_MAX >= 1000 && SHIPS_MAX >= 1000);

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbKeep-"));
  const book = createContactBook({ userData: dir, persistDebounceMs: 60_000 });
  const now = Date.now();
  for (let i = 0; i < 80; i += 1) book.seen([`SynthPilot${i}`], now - i * 1000);
  book.prune(0, now);
  const under = book.list(0, now).filter((r) => r.handle);
  assert.strictEqual(under.length, 80, "under-cap prune is hide-only");
  book.flush();
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbBound-"));
  const book = createContactBook({ userData: dir, persistDebounceMs: 60_000 });
  const now = Date.now();
  for (let i = 0; i < PLAYERS_MAX + 80; i += 1) book.seen([`SynthFlood${i}`], now);
  const listed = book.list(0, now).filter((r) => r.handle);
  assert.ok(listed.length <= PLAYERS_MAX + 5, `players capped (got ${listed.length})`);
  book.flush();
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbProtect-"));
  const now = Date.now();
  fs.writeFileSync(path.join(dir, "contacts.json"), JSON.stringify({
    localHandle: "SynthSelf",
    contacts: [
      { kind: "player", handle: "SynthSelf", lastSeenAt: 1 },
      { kind: "player", handle: "SynthNoted", notes: "keep me", lastSeenAt: 1 },
      { kind: "player", handle: "SynthNoSeen" },
      { kind: "player", handle: "SynthPinned", lastSeenAt: 1 },
      { kind: "player", handle: "SynthParty", lastSeenAt: now - 1000, party: true },
      { kind: "player", handle: "SynthHostile", lastSeenAt: 1 },
    ],
  }));
  const book = createContactBook({ userData: dir, persistDebounceMs: 60_000 });
  book.togglePin({ handle: "SynthPinned" });
  book.toggleHostile({ handle: "SynthHostile" });
  for (let i = 0; i < PLAYERS_MAX + 40; i += 1) book.seen([`SynthFlood${i}`], now);
  const names = new Set(book.list(0, now).filter((r) => r.handle).map((r) => r.handle));
  for (const want of ["SynthSelf", "SynthNoted", "SynthNoSeen", "SynthPinned", "SynthParty", "SynthHostile"]) {
    assert.ok(names.has(want), `protected ${want} survived cap eviction`);
  }
  assert.ok(names.size <= PLAYERS_MAX + 8, `only enough rows evicted to return under the cap (got ${names.size})`);
  book.flush();
}

const lsr = LastSeen.create({ now: () => 1, fetch: async () => ({}) });
assert.ok(LastSeen.CACHE_MAX >= 100);
const lsrJs = fs.readFileSync(path.join(__dirname, "../src/renderer/last-seen-reports.js"), "utf8");
assert.ok(/cache\.delete\(key\);\s*cache\.set\(key, hit\)/.test(lsrJs), "last-seen cache get is LRU");

const api = fs.readFileSync(path.join(__dirname, "../src/renderer/api.js"), "utf8");
assert.ok(/CACHE_MAX = 400/.test(api) && /while \(cache\.size > CACHE_MAX\)/.test(api), "renderer API cache is LRU-capped");
assert.ok(/cache\.delete\(key\);\s*cache\.set\(key, hit\)/.test(api), "renderer API cache get is LRU");

console.log("bounded maps OK");
console.log("# done test_bounded_maps.js");
