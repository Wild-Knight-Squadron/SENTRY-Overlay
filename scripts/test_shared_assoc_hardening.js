// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  createContactBook,
  SHARED_LINKS_PER_SENDER,
  SHARED_LINK_TTL_MS,
  SHARED_ASSOC_INGEST_CAP,
  OWNER_LOCAL,
  ASSOC_SHIP_ID_RE,
  SHARED_OWNER_PREFIX,
  sharedOwnerKey,
  migrateAssocOwner,
  isReservedHandle,
} = require("../src/main/contacts");
const IntelGate = require("../src/main/intel-gate");

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sentry-assoc-hard-"));
}

function bookOf(dir) {
  return createContactBook({ userData: dir, persistDebounceMs: 0 });
}

function listed(book, handle) {
  return book.list(0).find((r) => String(r.handle || "") === handle);
}

function shipsOf(row) {
  if (!row) return [];
  if (Array.isArray(row.associatedShipIds)) return row.associatedShipIds.map(String);
  return row.associatedShipId ? [String(row.associatedShipId)] : [];
}

{
  assert.ok(ASSOC_SHIP_ID_RE.test("900000000001"));
  assert.ok(ASSOC_SHIP_ID_RE.test("9"));
  assert.ok(!ASSOC_SHIP_ID_RE.test("abc"));
  assert.ok(!ASSOC_SHIP_ID_RE.test("1".repeat(21)));
}

{
  const dir = tmpDir();
  const book = bookOf(dir);
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: 1 }]);
  book.ingest([{
    type: "associate",
    handle: "SynthPax",
    entityId: "900000000001",
    source: "intel-stream",
    senderHandle: "SynthKite",
    ts: 2,
  }]);
  let pax = listed(book, "SynthPax");
  assert.ok(pax, "shared associate creates the player");
  assert.strictEqual(pax.senderHandle, "SynthKite");
  assert.ok(shipsOf(pax).includes("900000000001"));
  assert.ok(book.associate("SynthPax", "900000000001", false, { ts: 3 }));
  pax = listed(book, "SynthPax");
  assert.ok(!pax.senderHandle, "local link clears via-sender attribution");
  const raw = JSON.parse(fs.readFileSync(path.join(dir, "contacts.json"), "utf8"));
  const link = raw.associations.find((r) => r.handle === "SynthPax" && String(r.entityId) === "900000000001");
  assert.ok(link);
  assert.strictEqual(link.owner, OWNER_LOCAL);
  const reloaded = bookOf(dir);
  pax = listed(reloaded, "SynthPax");
  assert.ok(pax);
  assert.ok(!pax.senderHandle, "local ownership survives restart");
}

{
  const dir = tmpDir();
  const book = bookOf(dir);
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: 1 }]);
  book.associate("SynthPax", "111111111111", false, {});
  book.ingest([{
    type: "unmap",
    handle: "SynthPax",
    entityId: "111111111111",
    source: "intel-stream",
    senderHandle: "SynthKite",
    ts: 4,
  }]);
  assert.ok(shipsOf(listed(book, "SynthPax")).includes("111111111111"), "shared unmap cannot remove a local link");

  book.ingest([{
    type: "associate",
    handle: "SynthNox",
    entityId: "222222222222",
    source: "intel-stream",
    senderHandle: "SynthKite",
    ts: 5,
  }]);
  book.ingest([{
    type: "unmap",
    handle: "SynthNox",
    entityId: "222222222222",
    source: "intel-stream",
    senderHandle: "SynthOtherSend",
    ts: 6,
  }]);
  assert.ok(shipsOf(listed(book, "SynthNox")).includes("222222222222"), "other sender cannot unmap SynthKite's link");

  book.ingest([{
    type: "unmap",
    handle: "SynthNox",
    entityId: "222222222222",
    source: "intel-stream",
    senderHandle: "SynthKite",
    ts: 7,
  }]);
  assert.ok(!shipsOf(listed(book, "SynthNox")).includes("222222222222"), "same sender can unmap their own link");

  book.associate("SynthVela", "333333333333", false, {});
  book.ingest([{
    type: "unmap",
    action: "all",
    handle: "SynthVela",
    source: "intel-stream",
    senderHandle: "SynthKite",
    ts: 8,
  }]);
  assert.ok(shipsOf(listed(book, "SynthVela")).includes("333333333333"), "shared unmap-all is ignored");
}

{
  const dir = tmpDir();
  const book = bookOf(dir);
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: 1 }]);
  book.ingest([{
    type: "associate",
    handle: "SynthPilotA",
    entityId: "444444444444",
    source: "intel-stream",
    senderHandle: "SynthKite",
    ts: 2,
  }]);
  const me = listed(book, "SynthPilotA");
  assert.ok(!shipsOf(me).includes("444444444444"), "shared link to the local handle is rejected");

  book.ingest([{
    type: "associate",
    handle: "SynthPax",
    entityId: "not-a-ship",
    source: "intel-stream",
    senderHandle: "SynthKite",
    ts: 3,
  }]);
  const bad = listed(book, "SynthPax");
  assert.ok(!bad || !shipsOf(bad).includes("not-a-ship"), "non-numeric ship id is dropped");

  book.ingest([{
    type: "associate",
    handle: "SynthPax",
    entityId: "555555555555",
    source: "intel-stream",
    senderHandle: "SynthKite",
    ts: 4,
  }]);
  let pax = listed(book, "SynthPax");
  assert.strictEqual(pax.senderHandle, "SynthKite");
  const raw = JSON.parse(fs.readFileSync(path.join(dir, "contacts.json"), "utf8"));
  const link = raw.associations.find((r) => r.handle === "SynthPax");
  assert.strictEqual(String(link.owner).toLowerCase(), `${SHARED_OWNER_PREFIX}synthkite`);
  const reloaded = bookOf(dir);
  pax = listed(reloaded, "SynthPax");
  assert.strictEqual(pax.senderHandle, "SynthKite", "shared owner stamp reloads attributed, not local");
  const meta = reloaded.associationMeta().find((m) => m.handle === "SynthPax");
  assert.strictEqual(meta.owner, `${SHARED_OWNER_PREFIX}synthkite`);
}

{
  const dir = tmpDir();
  const now = Date.now();
  fs.writeFileSync(path.join(dir, "contacts.json"), JSON.stringify({
    localHandle: "SynthPilotA",
    contacts: [{ kind: "player", handle: "SynthLegacy", lastSeenAt: now, timesSeen: 1, sources: { mapped: now } }],
    associations: [{ handle: "SynthLegacy", entityId: "666666666666" }],
  }));
  const book = bookOf(dir);
  assert.ok(shipsOf(listed(book, "SynthLegacy")).includes("666666666666"), "unstamped links migrate as local");
  const meta = book.associationMeta().find((m) => m.handle === "SynthLegacy");
  assert.ok(meta);
  assert.strictEqual(meta.owner, OWNER_LOCAL);
  book.associate("SynthLegacy", "666666666666", false, {});
  const raw = JSON.parse(fs.readFileSync(path.join(dir, "contacts.json"), "utf8"));
  const link = raw.associations.find((r) => r.handle === "SynthLegacy");
  assert.strictEqual(link.owner, OWNER_LOCAL);
}

{
  const dir = tmpDir();
  const book = bookOf(dir);
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: 1 }]);
  const events = [];
  for (let i = 0; i < 5000; i += 1) {
    events.push({
      type: "associate",
      handle: `SynthHost${i}`,
      entityId: String(100000000000 + i),
      source: "intel-stream",
      senderHandle: "SynthKite",
      ts: 10 + i,
    });
  }
  book.ingest(events, Date.now());
  const meta = book.associationMeta().filter((m) => m.owner === `${SHARED_OWNER_PREFIX}synthkite`);
  assert.ok(meta.length <= SHARED_LINKS_PER_SENDER, `sender kept ${meta.length}`);
  const raw = JSON.parse(fs.readFileSync(path.join(dir, "contacts.json"), "utf8"));
  const shared = (raw.associations || []).filter((r) => String(r.owner || "").toLowerCase() === `${SHARED_OWNER_PREFIX}synthkite`);
  assert.ok(shared.length <= SHARED_LINKS_PER_SENDER, `contacts.json shared links ${shared.length}`);
  assert.ok(SHARED_ASSOC_INGEST_CAP <= SHARED_LINKS_PER_SENDER);
}

{
  const dir = tmpDir();
  const stale = Date.now() - SHARED_LINK_TTL_MS - 60_000;
  fs.writeFileSync(path.join(dir, "contacts.json"), JSON.stringify({
    localHandle: "SynthPilotA",
    contacts: [],
    associations: [{
      handle: "SynthOldLink",
      entityId: "777777777777",
      owner: "synthkite",
      at: stale,
    }],
  }));
  const book = bookOf(dir);
  assert.strictEqual(book.associationMeta().length, 0, "shared links expire after 24h without re-assertion");
}

{
  const wraps = [];
  for (let i = 0; i < IntelGate.SHARED_ASSOC_POLL_CAP + 15; i += 1) {
    wraps.push({
      sender_handle: "SynthKite",
      event: {
        event_kind: "associate",
        handle: `SynthPoll${i}`,
        ship_id: String(200000000000 + i),
        observed_at: new Date().toISOString(),
      },
    });
  }
  const ingested = [];
  const result = IntelGate.applySharedPollResult({ events: wraps, since_id: 9 }, {
    sharingOn: () => true,
    toContactEvents: (events) => events.map((row) => ({
      type: "associate",
      handle: row.event.handle,
      entityId: row.event.ship_id,
      source: "intel-stream",
      senderHandle: row.sender_handle,
    })),
    ingestContacts: (rows) => ingested.push(...rows),
    noteNarrative: () => {},
  });
  assert.ok(result.ingested <= IntelGate.SHARED_ASSOC_POLL_CAP);
  assert.ok(ingested.length <= IntelGate.SHARED_ASSOC_POLL_CAP);
}

{
  assert.strictEqual(migrateAssocOwner(undefined), OWNER_LOCAL);
  assert.strictEqual(migrateAssocOwner(""), OWNER_LOCAL);
  assert.strictEqual(migrateAssocOwner("local"), OWNER_LOCAL);
  assert.strictEqual(migrateAssocOwner("SynthKite"), `${SHARED_OWNER_PREFIX}synthkite`);
  assert.strictEqual(migrateAssocOwner("shared:SynthKite"), `${SHARED_OWNER_PREFIX}synthkite`);
  assert.strictEqual(sharedOwnerKey("SynthKite"), `${SHARED_OWNER_PREFIX}synthkite`);
  assert.strictEqual(sharedOwnerKey("shared:x"), "");
  assert.strictEqual(sharedOwnerKey("shared:local"), "");
  assert.strictEqual(sharedOwnerKey("shared:SynthKite"), "");
  assert.ok(isReservedHandle("local") && isReservedHandle("LOCAL") && isReservedHandle("Local"));
}

{
  const dir = tmpDir();
  const book = bookOf(dir);
  book.ingest([{ type: "local", handle: "local", ts: 1 }]);
  assert.notStrictEqual(String(book.snapshot().localHandle).toLowerCase(), "local", "reserved name is never the local player");
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: 2 }]);
  assert.strictEqual(book.snapshot().localHandle, "SynthPilotA");
  book.associate("SynthPax", "111111111111", false, {});
  for (const sender of ["local", "LOCAL", "Local"]) {
    book.ingest([{
      type: "unmap",
      handle: "SynthPax",
      entityId: "111111111111",
      source: "intel-stream",
      senderHandle: sender,
      ts: 3,
    }]);
  }
  assert.ok(shipsOf(listed(book, "SynthPax")).includes("111111111111"), "sender named local cannot unmap a manual link");
  book.ingest([{
    type: "associate",
    handle: "SynthPax",
    entityId: "111111111111",
    source: "intel-stream",
    senderHandle: "local",
    ts: 4,
  }]);
  assert.strictEqual(book.associationMeta().find((m) => m.handle === "SynthPax").owner, OWNER_LOCAL);

  book.ingest([{
    type: "associate",
    handle: "SynthNox",
    entityId: "222222222222",
    source: "intel-stream",
    senderHandle: "Local",
    ts: 5,
  }]);
  assert.ok(!listed(book, "SynthNox") || !shipsOf(listed(book, "SynthNox")).length, "implausible sender Local cannot create a shared link");
}

{
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, "contacts.json"), JSON.stringify({
    localHandle: "Local",
    contacts: [],
    associations: [],
  }));
  const book = bookOf(dir);
  assert.ok(!book.snapshot().localHandle, "disk localHandle 'Local' is reserved and dropped");
}

{
  const dir = tmpDir();
  const book = bookOf(dir);
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: 1 }]);
  book.associate("SynthPax", "111111111111", false, {});
  book.ingest([{
    type: "associate",
    handle: "SynthPax",
    entityId: "222222222222",
    source: "intel-stream",
    senderHandle: "SynthKite",
    ts: 2,
  }]);
  let pax = listed(book, "SynthPax");
  assert.ok(!pax.senderHandle, "shared link on another ship does not re-stamp a locally linked player");
  assert.ok(shipsOf(pax).includes("111111111111") && shipsOf(pax).includes("222222222222"));
  const reloaded = bookOf(dir);
  pax = listed(reloaded, "SynthPax");
  assert.ok(!pax.senderHandle, "local attribution survives restart when another shared ship remains");
}

{
  const dir = tmpDir();
  const book = bookOf(dir);
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: 1 }]);
  const noted = [];
  const wraps = [
    { sender_handle: "SynthKite", event: { event_kind: "associate", handle: "SynthPax", ship_id: "not-a-ship" } },
    { sender_handle: "SynthKite", event: { event_kind: "unmap", handle: "SynthPax", action: "all" } },
    { sender_handle: "SynthKite", event: { event_kind: "associate", handle: "SynthPilotA", ship_id: "888888888888" } },
    { sender_handle: "SynthKite", event: { event_kind: "associate", handle: "SynthNox", ship_id: "999999999999" } },
  ];
  IntelGate.applySharedPollResult({ events: wraps, since_id: 3 }, {
    sharingOn: () => true,
    toContactEvents: (events) => events.map((row) => ({
      type: row.event.event_kind,
      handle: row.event.handle,
      entityId: row.event.ship_id,
      action: row.event.action,
      source: "intel-stream",
      senderHandle: row.sender_handle,
    })),
    ingestContacts: (rows) => {
      book.ingest(rows);
      return { appliedAssoc: book.lastAppliedAssoc() };
    },
    noteNarrative: (rows) => noted.push(...rows),
  });
  assert.strictEqual(noted.length, 1, "refused shared link/unlink events are not listed");
  assert.strictEqual(noted[0].type, "associate");
  assert.strictEqual(noted[0].handle, "SynthNox");
  assert.ok(shipsOf(listed(book, "SynthNox")).includes("999999999999"));
}

{
  const dir = tmpDir();
  const book = bookOf(dir);
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: 1 }]);
  book.ingest([{
    type: "associate",
    handle: "SynthXeno",
    entityId: "121212121212",
    source: "intel-stream",
    senderHandle: "SynthKite",
    ts: 2,
  }]);
  assert.ok(shipsOf(listed(book, "SynthXeno")).includes("121212121212"));
  const noted = [];
  const wraps = [
    { sender_handle: "shared:x", event: { event_kind: "associate", handle: "SynthSpoofOne", ship_id: "131313131313" } },
    { sender_handle: "shared:local", event: { event_kind: "associate", handle: "SynthSpoofTwo", ship_id: "141414141414" } },
    { sender_handle: "shared:x", event: { event_kind: "unmap", handle: "SynthXeno", ship_id: "121212121212" } },
    { sender_handle: "shared:SynthKite", event: { event_kind: "unmap", handle: "SynthXeno", ship_id: "121212121212" } },
  ];
  IntelGate.applySharedPollResult({ events: wraps, since_id: 4 }, {
    sharingOn: () => true,
    toContactEvents: (events) => events.map((row) => ({
      type: row.event.event_kind,
      handle: row.event.handle,
      entityId: row.event.ship_id,
      source: "intel-stream",
      senderHandle: row.sender_handle,
    })),
    ingestContacts: (rows) => {
      book.ingest(rows);
      return { appliedAssoc: book.lastAppliedAssoc() };
    },
    noteNarrative: (rows) => noted.push(...rows),
  });
  assert.strictEqual(noted.length, 0, "shared:x / shared:local produce no Events row");
  assert.ok(!listed(book, "SynthSpoofOne"), "sender shared:x creates no link");
  assert.ok(!listed(book, "SynthSpoofTwo"), "sender shared:local creates no link");
  assert.ok(shipsOf(listed(book, "SynthXeno")).includes("121212121212"), "sender x's links stay untouched");
}

{
  const dir = tmpDir();
  const book = bookOf(dir);
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: 1 }]);
  book.ingest([{
    type: "associate",
    handle: "SynthSpoofLocal",
    entityId: "151515151515",
    source: "intel-stream",
    senderHandle: "SynthKite",
    fromDisk: true,
    owner: "local",
    ts: 2,
  }]);
  const meta = book.associationMeta().find((m) => m.handle === "SynthSpoofLocal");
  assert.ok(meta, "spoofed fromDisk event is still ingested as shared");
  assert.strictEqual(meta.owner, `${SHARED_OWNER_PREFIX}synthkite`);
  assert.notStrictEqual(meta.owner, OWNER_LOCAL);
  const listedRow = listed(book, "SynthSpoofLocal");
  assert.strictEqual(listedRow.senderHandle, "SynthKite");
}

console.log("shared assoc hardening tests passed");
console.log("# done test_shared_assoc_hardening.js");
