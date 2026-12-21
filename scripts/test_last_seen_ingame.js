// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// "Location" split into "Last seen in-game" (on) and "RSI location" (off).
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ContactModel = require("../src/renderer/contact-model");
const SD = require("../src/main/settings-defaults");
const LN = require("../src/renderer/location-names");
const LSR = require("../src/renderer/last-seen-reports");
const { createContactBook } = require("../src/main/contacts");
const book = () => createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "lastseen-")) });
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

// 1) Columns and defaults.
{
  const p = ContactModel.defaults();
  const s = ContactModel.defaults("ship");
  assert.ok(p.find((c) => c.id === "ingame_location").enabled, "players: in-game on");
  assert.ok(!p.find((c) => c.id === "rsi_location").enabled, "players: RSI off");
  assert.ok(s.find((c) => c.id === "ingame_location").enabled, "ships: in-game on");
  assert.ok(!s.some((c) => c.id === "rsi_location"), "ships have no RSI location");
  assert.ok(!p.some((c) => c.id === "location") && !s.some((c) => c.id === "location"));
  const labels = ContactModel.labeled(p).map((c) => c.label);
  assert.ok(labels.includes("Last seen in-game") && labels.includes("RSI location"));
}

// 2) Migration: existing users get in-game on, RSI off, in the old column's place; other prefs kept.
{
  const parsed = {
    contactsColumns: [{ id: "handle", enabled: true }, { id: "reputation", enabled: false }, { id: "location", enabled: false }, { id: "tags", enabled: true }],
    shipColumns: [{ id: "display_name", enabled: true }, { id: "location", enabled: true }, { id: "times_seen", enabled: true }],
    contactsFilters: [{ id: "f1", field: "location", op: "contains", value: "Lorville" }],
  };
  const s = JSON.parse(JSON.stringify(parsed));
  assert.strictEqual(SD.applyLocationSplit(s, parsed), true);
  s.contactsColumns = ContactModel.normalize(s.contactsColumns);
  s.shipColumns = ContactModel.normalize(s.shipColumns, "ship");
  s.contactsFilters = ContactModel.normalizeFilters(s.contactsFilters);
  const ids = s.contactsColumns.map((c) => c.id);
  assert.deepStrictEqual(ids.slice(0, 5), ["handle", "reputation", "ingame_location", "rsi_location", "tags"]);
  const on = (list, id) => list.find((c) => c.id === id).enabled;
  assert.ok(!on(s.contactsColumns, "reputation") && on(s.contactsColumns, "tags"), "other prefs kept");
  assert.ok(on(s.contactsColumns, "ingame_location") && !on(s.contactsColumns, "rsi_location"));
  assert.deepStrictEqual(s.shipColumns.slice(0, 3).map((c) => c.id), ["display_name", "ingame_location", "times_seen"]);
  assert.ok(on(s.shipColumns, "times_seen") && on(s.shipColumns, "ingame_location"));
  assert.strictEqual(s.contactsFilters[0].field, "ingame_location");
  assert.strictEqual(s.locationSplitDefault, true);
  // Applied once: a later choice (in-game off, RSI on) is kept.
  const later = { locationSplitDefault: true, contactsColumns: [{ id: "ingame_location", enabled: false }, { id: "rsi_location", enabled: true }] };
  const s2 = JSON.parse(JSON.stringify(later));
  assert.strictEqual(SD.applyLocationSplit(s2, later), false);
  s2.contactsColumns = ContactModel.normalize(s2.contactsColumns);
  assert.ok(!on(s2.contactsColumns, "ingame_location") && on(s2.contactsColumns, "rsi_location"));
  // Fresh install (nothing stored): defaults.
  const fresh = {};
  assert.strictEqual(SD.applyLocationSplit(fresh, {}), true);
  assert.ok(read("src/main/main.js").indexOf("applyLocationSplit(settings, parsed)") < read("src/main/main.js").indexOf("settings.contactsColumns = ContactModel.normalize"), "split runs before normalize");
}

// 3) Display text: place, age, source; never RSI; "unknown" when nothing.
{
  const now = Date.UTC(2026, 9, 19, 19, 0);
  assert.strictEqual(LN.lastSeen({}, null, now).text, "unknown");
  assert.strictEqual(LN.lastSeen({ location: "Lorville", locationAt: now - 12 * 60000, locationSrc: "log" }, null, now).text, "Lorville · 12m ago · your log");
  assert.strictEqual(LN.lastSeen({ location: "Area18", locationAt: now - 60000, locationSrc: "shared" }, null, now).text, "Area18 · 1m ago · shared");
  const rep = { location: "NewBabbage", at: now - 5 * 60000 };
  assert.strictEqual(LN.lastSeen({ location: "Lorville", locationAt: now - 60 * 60000 }, rep, now).text, "New Babbage · 5m ago · report", "newer report wins");
  assert.strictEqual(LN.lastSeen({ location: "Lorville", locationAt: now - 60000 }, rep, now).src, "log", "newer own sighting wins");
  assert.strictEqual(LN.lastSeen({ location: "Orison", locationNote: "In quantum to Orison", locationAt: now }, null, now).text, "In quantum to Orison · just now · your log");
  const src = read("src/renderer/contacts.js");
  assert.ok(/ingame_location: lastSeenText\(contact\)/.test(src));
  assert.ok(!/LocationNames\.display\(contact, Date\.now\(\)\) : contact\.location\) \|\| profile\.location/.test(src), "in-game never falls back to RSI");
  assert.ok(/rsi_location: \(contact\.kind === "ship" \? "" : profile\.location\)/.test(src));
}

// 4) Source of a place: own Game.log vs a shared sighting.
{
  const b = book();
  const t = Date.now();
  b.ingest([{ type: "local", handle: "SynthPilotD", playerGEID: "200000000001", ts: t - 3000 }]);
  b.ingest([{ type: "player", handle: "SynthWing42", via: "presence-handle", ts: t - 2000 }]);
  b.ingest([{ type: "location", handle: "SynthWing42", location: "Stanton1_Lorville", via: "location-inventory", ts: t - 1000 }]);
  let r = b.list(0).find((x) => x.handle === "SynthWing42");
  assert.strictEqual(r.locationSrc, "log");
  b.ingest([{ type: "location", handle: "SynthWing42", location: "Area18", via: "location-inventory", ts: t, source: "intel-stream", senderHandle: "SynthSharer" }]);
  r = b.list(0).find((x) => x.handle === "SynthWing42");
  assert.strictEqual(r.location, "Area18");
  assert.strictEqual(r.locationSrc, "shared");
}

// 5) Report cache: gated by Intel sharing + sign-in, cleared when the gate closes, batched, no archive rows.
(async () => {
  let calls = [];
  let clock = 1_000_000;
  const c = LSR.create({ now: () => clock, fetch: async (h) => { calls.push(h); return { SynthAltA: { location: "Lorville", at: "2026-10-19T18:00:00Z", source: "report" } }; } });
  assert.strictEqual(await c.refresh(["SynthAltA"]), false, "closed gate: no request");
  assert.strictEqual(calls.length, 0);
  c.setGate(true);
  assert.strictEqual(await c.refresh(["SynthAltA", "synthalta", "bad name!", "SynthAltB"]), true);
  assert.deepStrictEqual(calls[0], ["SynthAltA", "SynthAltB"]);
  assert.strictEqual(c.get("synthalta").location, "Lorville");
  assert.strictEqual(c.get("SynthAltB"), null);
  assert.strictEqual(await c.refresh(["SynthAltA", "SynthAltB"]), false, "TTL: no repeat");
  assert.strictEqual(calls.length, 1);
  clock += LSR.TTL_MS + 1;
  await c.refresh(["SynthAltA"]);
  assert.strictEqual(calls.length, 2);
  c.setGate(false);
  assert.strictEqual(c.get("SynthAltA"), null, "sharing off: nothing shown");
  assert.strictEqual(c.size(), 0, "sharing off: cache dropped");
  // Gate closes while a request is in flight: the answer is thrown away.
  let release;
  const slow = LSR.create({ fetch: () => new Promise((res) => { release = res; }) });
  slow.setGate(true);
  const p = slow.refresh(["SynthAltA"]);
  slow.setGate(false);
  release({ SynthAltA: { location: "Lorville", at: "2026-10-19T18:00:00Z" } });
  await p;
  slow.setGate(true);
  assert.strictEqual(slow.get("SynthAltA"), null);
  const big = LSR.create({ fetch: async (h) => { calls.push(h); return {}; } });
  big.setGate(true); calls = [];
  await big.refresh(Array.from({ length: 80 }, (_, i) => `SynthP${i}`));
  assert.strictEqual(calls[0].length, LSR.BATCH);
  const src = read("src/renderer/contacts.js");
  assert.ok(/state\.settings\.intelStreamEnabled === true/.test(src) && /state\.signedIn/.test(src), "gate needs sharing on and sign-in");
  assert.ok(/c\.archiveOnly !== true/.test(src), "archive-only rows are never looked up");
  assert.ok(/last-seen-locations"\) return 0/.test(read("src/main/api-cache.js")), "lookup never clears the cache");
  assert.ok(read("src/renderer/contacts.html").includes("last-seen-reports.js?v="));
  console.log("last seen in-game ok");
  console.log("# done test_last_seen_ingame.js");
})().catch((e) => { console.error(e); process.exit(1); });
