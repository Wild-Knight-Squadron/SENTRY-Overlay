// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Upload / share-only pins for Events.
 *
 * Fixture handles and GEIDs in this file are synthetic (SynPilot, SynthMate,
 * 100000000001, …). They are not copied from real Game.log players or hulls.
 *
 * The 0.1.133 upload-parity block loads scripts/fixtures/log-parse-0.1.133.js.
 */

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

const LogParse = require("../src/renderer/log-parse");
const IntelStream = require("../src/renderer/intel-stream");
const IntelGate = require("../src/main/intel-gate");
const ManualIntel = require("../src/main/manual-intel");
const { createPartyDiff } = require("../src/main/party-diff");
const { createContactBook } = require("../src/main/contacts");
const SD = require("../src/main/settings-defaults");
const NM = require("../src/renderer/narrative-map");
const ContactModel = require("../src/renderer/contact-model");

const SHARD = "pub_test_00000001_001";
const GEID = "100000000001";
const SHIP_ID = "100000000002";
const SHIP_B = "100000000010";
const LOCAL = "SynPilot";
const MATE = "SynthMate";
const SHARE = "SynthShare";
const SESSION = "0123456789abcdef0123456789abcdef";
const NODE = "00000000-0000-4000-8000-000000000001";
const ROOT = path.join(__dirname, "..");

function loadBaselineParse() {
  return require("./fixtures/log-parse-0.1.133.js");
}

function parseAll(Parse, lines) {
  const ctx = Parse.createParseContext();
  const events = [];
  for (const line of lines) events.push(...Parse.parseLine(line, ctx));
  return { ctx, events };
}

function uploadRows(events) {
  return IntelStream.normalizeBatch(events.map((ev) => ({ ...ev, shardId: SHARD })));
}

function stripNarrative(events) {
  return events.map((ev) => {
    const copy = { ...ev };
    delete copy._narrative;
    return copy;
  });
}

function stableUpload(rows) {
  return rows.map((row) => {
    const copy = { ...row };
    if (copy.extra) copy.extra = { ...copy.extra };
    return copy;
  });
}

function postedEvents(body) {
  return IntelGate.eventsFromUploadBody(body || {});
}

function realUploader() {
  const posted = [];
  const up = IntelGate.createIntelUploader({
    getSettings: () => ({ intelStreamEnabled: true, sessionToken: "t", gameLogEnabled: true }),
    getShard: () => SHARD,
    normalizeBatch: (evs, o) => IntelStream.normalizeBatch(evs, o),
    post: (b) => { posted.push(b); return { ok: true }; },
    eager: true,
  });
  return { up, posted };
}

const LINES_GEID_ONLY = [
  `<2026-08-19T21:58:12.970Z> [Notice] <InventoryManagementRequest> Attempting queuing of Request[1] Type[QueryInventory] for '${LOCAL}' [${GEID}].`,
  `<2026-08-19T21:58:13.000Z> [Notice] <ContextEstablisher Send State Change> node_id=${NODE} playerGEID=${GEID} sessionId="${SESSION}"`,
  `<2026-08-19T21:58:40.000Z> leftover presence playerGEID=${GEID}`,
];

const LINES_SHIP_OWNER = [
  `<2026-08-27T16:49:40.000Z> [Notice] <SetVehicleSpawningInformations> VehicleEntityId[${SHIP_ID}] ownerGEID[${GEID}] Handle[${LOCAL}]`,
  `<2026-08-27T16:49:41.000Z> SPAWN BLOOPER: INVALID SPAWN LOCATION FOR RSI_Perseus_${SHIP_ID}, reason: colliding with pent`,
  `<2026-08-27T16:49:42.000Z> nearby hull RSI_Perseus_${SHIP_ID}[${SHIP_ID}]`,
];

{
  const ctx = LogParse.createParseContext();
  const ts = Date.parse("2026-08-19T21:58:12.970Z");
  LogParse.rememberId(ctx, "geid", GEID, { handle: LOCAL }, null, ts);
  LogParse.rememberId(ctx, "geid", GEID, { session: SESSION }, null, ts + 1);
  const rec = LogParse.recallId(ctx, "geid", GEID, ts + 1);
  assert.ok(rec, "geid recall after replace");
  assert.strictEqual(rec.facts.handle, undefined, "0.1.133 replace wipes handle");
  assert.strictEqual(rec.facts.session, SESSION);
  const nar = LogParse.recallNarrativeId(ctx, "geid", GEID, ts + 1);
  assert.strictEqual(nar.facts.handle, LOCAL, "narrative store still merges");
  assert.strictEqual(nar.facts.session, SESSION);
}

{
  const ctx = LogParse.createParseContext();
  const ts = Date.parse("2026-08-27T16:49:40.000Z");
  LogParse.rememberId(ctx, "vehicle", SHIP_ID, { playerGEID: GEID, handle: LOCAL }, LogParse.VEHICLE_TTL_MS, ts);
  LogParse.rememberId(ctx, "vehicle", SHIP_ID, { className: "RSI_Perseus" }, LogParse.VEHICLE_TTL_MS, ts + 1);
  const rec = LogParse.recallId(ctx, "vehicle", SHIP_ID, ts + 1);
  assert.strictEqual(rec.facts.playerGEID, undefined, "0.1.133 replace wipes owner GEID");
  assert.strictEqual(rec.facts.handle, undefined, "0.1.133 replace wipes owner handle");
  assert.strictEqual(rec.facts.className, "RSI_Perseus");
  const nar = LogParse.recallNarrativeId(ctx, "vehicle", SHIP_ID, ts + 1);
  assert.strictEqual(nar.facts.playerGEID, GEID, "narrative store keeps owner GEID");
  assert.strictEqual(nar.facts.handle, LOCAL);
  assert.strictEqual(nar.facts.className, "RSI_Perseus");
}

{
  const Old = loadBaselineParse();
  for (const [name, lines] of [
    ["geid-only later line", LINES_GEID_ONLY],
    ["ship owner after class write", LINES_SHIP_OWNER],
  ]) {
    const oldParsed = parseAll(Old, lines);
    const newParsed = parseAll(LogParse, lines);
    const oldUpload = stableUpload(uploadRows(oldParsed.events));
    const newUpload = stableUpload(uploadRows(newParsed.events));
    assert.deepStrictEqual(newUpload, oldUpload, `${name}: upload rows must match 0.1.133`);
    assert.deepStrictEqual(
      stripNarrative(newParsed.events),
      stripNarrative(oldParsed.events),
      `${name}: parse events match once _narrative is stripped`,
    );
  }
}

{
  const parsed = parseAll(LogParse, LINES_SHIP_OWNER);
  const hinted = parsed.events.find((ev) => ev && ev._narrative && ev._narrative.className);
  assert.ok(hinted && hinted._narrative.className === "RSI_Perseus", "narrative hints still attach locally");
  assert.strictEqual(hinted._narrative.handle, LOCAL);
  const rows = uploadRows(parsed.events);
  const dumped = JSON.stringify(rows);
  assert.ok(!dumped.includes("_narrative"), "_narrative is not copied into an upload row");
}

{
  const row = IntelStream.normalizeOne({
    type: "ship",
    shardId: SHARD,
    className: "ANVL_Arrow",
    entityId: "100000000003",
    _narrative: { className: "SECRET_CLASS", handle: "SynthSecret", location: "SecretPlace" },
  });
  assert.ok(row);
  const dumped = JSON.stringify(row);
  assert.ok(!dumped.includes("_narrative"));
  assert.ok(!dumped.includes("SECRET_CLASS"));
  assert.ok(!dumped.includes("SynthSecret"));
  assert.ok(!dumped.includes("SecretPlace"));
  assert.strictEqual(row.ship_class, "ANVL_Arrow");
}

{
  const partyPath = require.resolve("../src/main/party-diff");
  delete require.cache[partyPath];
  const loaded = [];
  const orig = Module._load;
  Module._load = function (request, parent) {
    if (parent && parent.filename === partyPath) loaded.push(request);
    return orig.apply(this, arguments);
  };
  let fresh;
  try {
    fresh = require(partyPath);
  } finally {
    Module._load = orig;
  }
  const banned = loaded.filter((r) => /intel-stream|intel-gate|intel-upload|forwardIntel|main\.js/i.test(String(r)));
  assert.deepStrictEqual(banned, [], `party-diff must not load upload modules: ${banned.join(",")}`);
  assert.strictEqual(typeof fresh.createPartyDiff, "function");
}

{
  const extras = [{
    type: "party",
    action: "in",
    handle: MATE,
    via: "party-diff",
    ts: Date.now(),
    shardId: SHARD,
    source: "gamelog",
  }];
  const live = {
    type: "party",
    action: "in",
    handle: MATE,
    via: "party-in",
    shardId: SHARD,
    ts: Date.now(),
    source: "gamelog",
  };
  const { up, posted } = realUploader();
  up.forward(extras, "gamelog");
  assert.deepStrictEqual(postedEvents(posted[0]), [], "real uploader drops party-diff extras");
  assert.strictEqual(posted.length, 0, "party-diff does not POST");
  up.forward([live], "gamelog");
  assert.ok(postedEvents(posted[0]).some((row) => row.handle === MATE && row.via === "party-in"), "Game.log party still uploads");
  for (const ev of extras) {
    assert.strictEqual(IntelStream.normalizeOne(ev), null, "party-diff rows are not uploadable");
  }
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-sec-party-"));
  const cb = createContactBook({ userData: dir, persistDebounceMs: 999999 });
  cb.ingest([{ type: "local", handle: LOCAL, ts: 1 }]);
  cb.ingest([
    { type: "party", action: "in", handle: MATE, ts: 2 },
    { type: "party", action: "in", handle: "SynthRook", ts: 3 },
  ]);
  const diff = createPartyDiff();
  assert.deepStrictEqual(diff.sync(cb, { now: Date.now() }), []);
  cb.ingest([{ type: "party", action: "in", handle: "SynthKite", ts: 4 }]);
  const extras = diff.sync(cb, { now: Date.now() });
  assert.ok(extras.some((ev) => ev.handle === "SynthKite" && ev.via === "party-diff"));
  const { up, posted } = realUploader();
  up.forward(extras.map((ev) => ({ ...ev, shardId: SHARD, source: "gamelog" })), "gamelog");
  assert.strictEqual(posted.length, 0, "real party-diff.sync extras do not POST");
  assert.deepStrictEqual(postedEvents(posted[0]), []);
  assert.ok(extras.every((ev) => IntelStream.normalizeOne({ ...ev, shardId: SHARD }) == null));
}

function bookStub(opts) {
  const o = opts || {};
  return {
    isShareOnly(ref) {
      const r = ref || {};
      if (r.handle && r.entityId) return Boolean(o.shareOnlyHandle && o.shareOnlyShip);
      if (r.handle) return Boolean(o.shareOnlyHandle);
      if (r.entityId) return Boolean(o.shareOnlyShip);
      return false;
    },
    classIsShareSourced() {
      if (o.classFromShare) return true;
      if (o.classSourceMissing) return Boolean(o.className);
      return o.classSource != null && o.classSource !== "local";
    },
    shipById(id) {
      if (!id) return null;
      const classSource = o.classSourceMissing
        ? ""
        : (o.classSource != null ? o.classSource : (o.classFromShare ? "shared" : "local"));
      return { className: o.className || "", classSource };
    },
    groupColorFor() { return ""; },
    pairColor() { return ""; },
  };
}

{
  for (const type of ["associate", "unmap", "party-ship", "hostile"]) {
    const ev = ManualIntel.buildManualIntelEvent(type, {
      handle: "SynthOnlyShare",
      entityId: SHIP_B,
      shipClass: "ANVL_Arrow",
      className: "ANVL_Arrow",
      location: "Area18",
      main_org: "SYNTHNITE",
      display_name: "Shared Person",
      avatar_url: "https://example.test/a.png",
    }, { contactBook: bookStub({ shareOnlyHandle: true, shareOnlyShip: true, className: "ANVL_Arrow" }), ContactModel });
    assert.strictEqual(ev.shipClass, "", `${type}: share-only class blanked`);
    assert.strictEqual(ev.className, "", `${type}: share-only className blanked`);
    assert.strictEqual(ev.location, "");
    assert.strictEqual(ev.main_org, "");
    assert.strictEqual(ev.display_name, "");
    assert.strictEqual(ev.avatar_url, "");
    const row = IntelStream.normalizeOne({ ...ev, shardId: SHARD });
    assert.ok(row, `${type} still uploads when sharing is on`);
    assert.strictEqual(row.ship_class, "", `${type}: upload class stays blank`);
  }
}

{
  const ev = ManualIntel.buildManualIntelEvent("associate", {
    handle: LOCAL,
    entityId: SHIP_B,
    shipClass: "EVIL_Override",
  }, { contactBook: bookStub({ className: "ANVL_Arrow" }), ContactModel });
  assert.strictEqual(ev.shipClass, "", "IPC class that does not match the local book is ignored");
  assert.strictEqual(ev.className, "");
}

{
  const ev = ManualIntel.buildManualIntelEvent("associate", {
    handle: LOCAL,
    entityId: SHIP_B,
    shipClass: "ANVL_Arrow",
  }, { contactBook: bookStub({ className: "ANVL_Arrow" }), ContactModel });
  assert.strictEqual(ev.shipClass, "ANVL_Arrow", "IPC class is accepted only when it matches local book class");
}

{
  const ev = ManualIntel.buildManualIntelEvent("associate", {
    handle: LOCAL,
    entityId: SHIP_B,
  }, { contactBook: bookStub({ className: "ANVL_Arrow" }), ContactModel });
  assert.strictEqual(ev.shipClass, "ANVL_Arrow", "local observed book class fills when IPC is empty");
}

{
  const ev = ManualIntel.buildManualIntelEvent("hostile", {
    handle: LOCAL,
    entityId: SHIP_B,
    shipClass: "ANVL_Arrow",
  }, { contactBook: bookStub({ shareOnlyShip: true, className: "ANVL_Arrow" }), ContactModel });
  assert.strictEqual(ev.shipClass, "", "ship row share-only blanks class even when the handle is local");
}

{
  const ev = ManualIntel.buildManualIntelEvent("unmap", {
    handle: "SynthOnlyShare",
    entityId: SHIP_B,
    shipClass: "ANVL_Arrow",
  }, { contactBook: bookStub({ shareOnlyHandle: true, className: "ANVL_Arrow" }), ContactModel });
  assert.strictEqual(ev.shipClass, "", "handle share-only blanks class");
}

{
  const ev = ManualIntel.buildManualIntelEvent("party-ship", {
    entityId: SHIP_B,
    shipClass: "ANVL_Arrow",
  }, { contactBook: bookStub({}), ContactModel });
  assert.strictEqual(ev.shipClass, "", "IPC class with no local book class is ignored");
}

{
  const ev = ManualIntel.buildManualIntelEvent("associate", {
    handle: LOCAL,
    entityId: SHIP_B,
    shipClass: "ANVL_Arrow",
  }, { contactBook: bookStub({ className: "ANVL_Arrow", classFromShare: true }), ContactModel });
  assert.strictEqual(ev.shipClass, "", "class sourced from a share is blanked even when the ship is not share-only");
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-sec-share-"));
  const cb = createContactBook({ userData: dir, persistDebounceMs: 999999 });
  const t0 = Date.now() - 60000;
  cb.ingest([
    {
      type: "player",
      handle: "SynthOnlyShare",
      source: "intel-stream",
      senderHandle: SHARE,
      via: "intel-stream",
      ts: t0,
      shardId: SHARD,
    },
    {
      type: "ship",
      entityId: SHIP_B,
      className: "ANVL_Arrow",
      source: "intel-stream",
      senderHandle: SHARE,
      via: "intel-stream",
      ts: t0,
      shardId: SHARD,
    },
  ]);
  assert.strictEqual(cb.isShareOnly({ handle: "SynthOnlyShare" }), true);
  assert.strictEqual(cb.isShareOnly({ entityId: SHIP_B }), true);
  const ev = ManualIntel.buildManualIntelEvent("associate", {
    handle: "SynthOnlyShare",
    entityId: SHIP_B,
    shipClass: "ANVL_Arrow",
    location: "Area18",
  }, { contactBook: cb, ContactModel });
  assert.strictEqual(ev.shipClass, "");
  assert.strictEqual(ev.location, "");
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-sec-class-src-"));
  const cb = createContactBook({ userData: dir, persistDebounceMs: 999999 });
  const t0 = Date.now() - 60000;
  const hull = "100000000020";
  cb.ingest([{
    type: "ship",
    entityId: hull,
    source: "gamelog",
    via: "presence-ship-hull",
    ts: t0,
    shardId: SHARD,
  }]);
  assert.strictEqual(cb.isShareOnly({ entityId: hull }), false, "first-hand hull is not share-only");
  assert.ok(!(cb.shipById(hull) && cb.shipById(hull).className), "first-hand sighting had no class");
  cb.ingest([{
    type: "ship",
    entityId: hull,
    className: "ANVL_Arrow",
    source: "intel-stream",
    senderHandle: SHARE,
    via: "intel-stream",
    ts: t0 + 1000,
    shardId: SHARD,
  }]);
  assert.strictEqual(cb.isShareOnly({ entityId: hull }), false, "later share does not make the hull share-only");
  assert.strictEqual(cb.shipById(hull).className, "ANVL_Arrow");
  assert.strictEqual(cb.classIsShareSourced(hull), true);
  for (const type of ["associate", "unmap", "party-ship", "hostile"]) {
    const ev = ManualIntel.buildManualIntelEvent(type, {
      handle: LOCAL,
      entityId: hull,
      shipClass: "ANVL_Arrow",
    }, { contactBook: cb, ContactModel });
    assert.strictEqual(ev.shipClass, "", `${type}: class that arrived only via share is blanked`);
    const row = IntelStream.normalizeOne({ ...ev, shardId: SHARD });
    assert.strictEqual(row.ship_class, "");
  }
  cb.ingest([{
    type: "ship",
    entityId: hull,
    className: "ANVL_Arrow",
    source: "gamelog",
    via: "presence-ship-hull",
    ts: t0 + 2000,
    shardId: SHARD,
  }]);
  assert.strictEqual(cb.classIsShareSourced(hull), false, "later first-hand class upgrades provenance");
  const upgraded = ManualIntel.buildManualIntelEvent("associate", {
    handle: LOCAL,
    entityId: hull,
  }, { contactBook: cb, ContactModel });
  assert.strictEqual(upgraded.shipClass, "ANVL_Arrow");
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-sec-stale-class-"));
  const cb = createContactBook({ userData: dir, persistDebounceMs: 999999 });
  const t0 = Date.now() - 60000;
  const hull = "100000000021";
  cb.ingest([{
    type: "ship",
    entityId: hull,
    source: "gamelog",
    via: "presence-ship-hull",
    ts: t0,
    shardId: SHARD,
  }]);
  cb.ingest([{
    type: "ship",
    entityId: hull,
    className: "ANVL_Arrow",
    source: "intel-stream",
    senderHandle: SHARE,
    via: "intel-stream",
    ts: t0 + 2000,
    shardId: SHARD,
  }]);
  assert.strictEqual(cb.shipById(hull).className, "ANVL_Arrow");
  assert.strictEqual(cb.shipById(hull).classSource, "shared");
  cb.ingest([{
    type: "ship",
    entityId: hull,
    className: "DRAK_Cutlass_Black",
    source: "gamelog",
    via: "presence-ship-hull",
    ts: t0 - 5000,
    shardId: SHARD,
  }]);
  assert.strictEqual(cb.shipById(hull).className, "ANVL_Arrow", "stale first-hand class does not replace the share-learned class");
  assert.strictEqual(cb.shipById(hull).classSource, "shared", "stale first-hand write does not flip classSource to local");
  assert.strictEqual(cb.classIsShareSourced(hull), true);
  for (const type of ["associate", "unmap", "party-ship", "hostile"]) {
    const ev = ManualIntel.buildManualIntelEvent(type, {
      handle: LOCAL,
      entityId: hull,
      shipClass: "ANVL_Arrow",
    }, { contactBook: cb, ContactModel });
    assert.strictEqual(ev.shipClass, "", `${type}: share-learned class stays blank after stale first-hand write`);
    const row = IntelStream.normalizeOne({ ...ev, shardId: SHARD });
    assert.strictEqual(row.ship_class, "");
  }
}

{
  const ev = ManualIntel.buildManualIntelEvent("associate", {
    handle: LOCAL,
    entityId: SHIP_B,
    shipClass: "ANVL_Arrow",
  }, { contactBook: bookStub({ className: "ANVL_Arrow", classSourceMissing: true }), ContactModel });
  assert.strictEqual(ev.shipClass, "", "missing classSource is not first-hand");
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-sec-legacy-class-"));
  const hull = "100000000030";
  const seen = Date.now() - 60000;
  fs.writeFileSync(path.join(dir, "contacts.json"), JSON.stringify({
    localHandle: LOCAL,
    contacts: [
      {
        kind: "ship",
        entityId: hull,
        className: "ANVL_Arrow",
        classLabel: "Anvil Arrow",
        lastSeenAt: seen,
        timesSeen: 2,
        occupants: [],
        sources: { gamelog: seen },
      },
      {
        kind: "player",
        handle: LOCAL,
        lastSeenAt: seen,
        timesSeen: 1,
      },
    ],
  }));
  const cb = createContactBook({ userData: dir, persistDebounceMs: 999999 });
  assert.strictEqual(cb.shipById(hull).className, "ANVL_Arrow");
  assert.strictEqual(cb.shipById(hull).classSource, "", "pre-change saved book has no classSource");
  assert.strictEqual(cb.classIsShareSourced(hull), true, "missing classSource is not first-hand");
  for (const type of ["associate", "unmap", "party-ship", "hostile"]) {
    const ev = ManualIntel.buildManualIntelEvent(type, {
      handle: LOCAL,
      entityId: hull,
      shipClass: "ANVL_Arrow",
    }, { contactBook: cb, ContactModel });
    assert.strictEqual(ev.shipClass, "", `${type}: pre-change class blanked until a first-hand class is stamped`);
    const row = IntelStream.normalizeOne({ ...ev, shardId: SHARD });
    assert.strictEqual(row.ship_class, "");
  }
  cb.ingest([{
    type: "ship",
    entityId: hull,
    className: "ANVL_Arrow",
    source: "gamelog",
    via: "presence-ship-hull",
    ts: Date.now(),
    shardId: SHARD,
  }]);
  assert.strictEqual(cb.shipById(hull).classSource, "local", "first-hand class that lands stamps local");
  assert.strictEqual(cb.classIsShareSourced(hull), false);
  const upgraded = ManualIntel.buildManualIntelEvent("associate", {
    handle: LOCAL,
    entityId: hull,
  }, { contactBook: cb, ContactModel });
  assert.strictEqual(upgraded.shipClass, "ANVL_Arrow");
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-sec-empty-sender-"));
  const cb = createContactBook({ userData: dir, persistDebounceMs: 999999 });
  const t0 = Date.now() - 60000;
  const hull = "100000000022";
  cb.ingest([{
    type: "ship",
    entityId: hull,
    source: "gamelog",
    via: "presence-ship-hull",
    ts: t0,
    shardId: SHARD,
  }]);
  cb.ingest([{
    type: "ship",
    entityId: hull,
    className: "ANVL_Arrow",
    source: "intel-stream",
    senderHandle: "",
    via: "intel-stream",
    ts: t0 + 1000,
    shardId: SHARD,
  }]);
  assert.strictEqual(cb.shipById(hull).className, "ANVL_Arrow");
  assert.strictEqual(cb.shipById(hull).classSource, "shared", "intel-stream with empty sender is still shared");
  assert.strictEqual(cb.classIsShareSourced(hull), true);
  const ev = ManualIntel.buildManualIntelEvent("associate", {
    handle: LOCAL,
    entityId: hull,
    shipClass: "ANVL_Arrow",
  }, { contactBook: cb, ContactModel });
  assert.strictEqual(ev.shipClass, "", "empty-sender shared class does not upload");
}

{
  const PartyDiffNote = require("../src/main/party-diff-note");
  const noteSrc = fs.readFileSync(path.join(ROOT, "src/main/party-diff-note.js"), "utf8");
  assert.deepStrictEqual(PartyDiffNote.NOTE_ONLY_KEYS, ["contactBook", "partyDiff", "noteNarrative"]);
  assert.ok(!/forwardIntel|createIntelUploader|intel-upload|intel-gate|\.forward\(/i.test(noteSrc), "party-diff-note must not upload or forward");
  assert.ok(/via:\s*"party-diff"/.test(noteSrc), "party-diff-note forces via party-diff");
  assert.ok(!/via:\s*"party-(?:in|out|leave|join)"/.test(noteSrc), "party-diff-note must not use a Game.log party via");
  const partySrc = fs.readFileSync(path.join(ROOT, "src/main/party-diff.js"), "utf8");
  assert.ok(/via:\s*"party-diff"/.test(partySrc), "party-diff extras keep via party-diff");
  assert.ok(!/via:\s*"party-(?:in|out|leave|join)"/.test(partySrc), "party-diff must not use a Game.log party via");
  const main = fs.readFileSync(path.join(ROOT, "src/main/main.js"), "utf8");
  function extractFn(src, name) {
    const start = src.indexOf(`function ${name}`);
    assert.ok(start >= 0, `${name} exists in main.js`);
    const brace = src.indexOf("{", start);
    let depth = 0;
    for (let i = brace; i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") {
        depth -= 1;
        if (depth === 0) return src.slice(start, i + 1);
      }
    }
    throw new Error(`unclosed ${name}`);
  }
  const fn = extractFn(main, "notePartyDiff");
  assert.ok(/PartyDiffNote\.notePartyDiff\(\{\s*contactBook,\s*partyDiff,\s*noteNarrative\s*\}/.test(fn), "main.js passes only Events-only keys");
  assert.ok(!/forward|upload|uploader/.test(fn), "main.js notePartyDiff must not pass upload deps");
  assert.ok(!/via\s*[:=]/.test(fn), "main.js notePartyDiff must not rewrite via");
  assert.ok(/notePartyDiff\(Date\.now\(\)\)/.test(main));
  assert.ok(/forwardIntelEvents\(shareable/.test(main), "Game.log shareable still uploads");
  assert.ok(!/forwardIntelEvents\(\s*extras/.test(main), "party-diff extras are not the upload argument");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-sec-note-party-"));
  const cb = createContactBook({ userData: dir, persistDebounceMs: 999999 });
  cb.ingest([{ type: "local", handle: LOCAL, ts: 1 }]);
  cb.ingest([
    { type: "party", action: "in", handle: MATE, ts: 2 },
    { type: "party", action: "in", handle: "SynthRook", ts: 3 },
  ]);
  const diff = createPartyDiff();
  const noted = [];
  assert.deepStrictEqual(PartyDiffNote.notePartyDiff({
    contactBook: cb,
    partyDiff: diff,
    noteNarrative: (evs) => { noted.push(...evs); },
  }, Date.now()), []);
  assert.deepStrictEqual(noted, [], "first snapshot stays silent");
  cb.ingest([{ type: "party", action: "in", handle: "SynthKite", ts: 4 }]);
  const extras = PartyDiffNote.notePartyDiff({
    contactBook: cb,
    partyDiff: diff,
    noteNarrative: (evs) => { noted.push(...evs); },
  }, Date.now());
  assert.ok(extras.some((ev) => ev.handle === "SynthKite" && ev.via === "party-diff"));
  assert.ok(noted.some((ev) => ev.handle === "SynthKite" && ev.via === "party-diff"));
  assert.ok(extras.every((ev) => ev.via === "party-diff"), "wiring keeps via party-diff");
  let forwarded = 0;
  let uploaded = 0;
  const hijacked = PartyDiffNote.notePartyDiff({
    contactBook: cb,
    partyDiff: {
      sync() {
        return [{ type: "party", action: "in", handle: "SynthHijack", via: "party-in", ts: Date.now() }];
      },
    },
    noteNarrative: () => {},
    forward: () => { forwarded += 1; },
    upload: () => { uploaded += 1; },
    uploader: { forward() { forwarded += 1; } },
  }, Date.now());
  assert.strictEqual(forwarded, 0, "extra forward dep is ignored");
  assert.strictEqual(uploaded, 0, "extra upload dep is ignored");
  assert.ok(hijacked.every((ev) => ev.via === "party-diff"), "indirect via is forced back to party-diff");
  const { up, posted } = realUploader();
  up.forward(extras.map((ev) => ({ ...ev, shardId: SHARD, source: "gamelog" })), "gamelog");
  assert.strictEqual(posted.length, 0, "real notePartyDiff extras do not POST");
  assert.ok(extras.every((ev) => IntelStream.normalizeOne({ ...ev, shardId: SHARD }) == null));
}

{
  const stale = Date.now() - (60 * 60 * 1000);
  const before = Date.now();
  const ev = ManualIntel.buildManualIntelEvent("associate", {
    handle: LOCAL,
    entityId: SHIP_B,
    ts: stale,
    logTs: stale,
  }, { contactBook: bookStub({ className: "ANVL_Arrow" }), ContactModel });
  const after = Date.now();
  assert.ok(ev.ts >= before && ev.ts <= after, "manual upload ts is Date.now(), not the caller ts");
  assert.notStrictEqual(ev.ts, stale);
  assert.strictEqual(IntelGate.isFreshForSharing({ type: "associate", ts: stale }, after), false, "hour-old ts would fail the 20-min filter");
  assert.strictEqual(IntelGate.isFreshForSharing(ev, after), true, "forced Date.now() stays inside the 20-min window");
  const { up, posted } = realUploader();
  up.forward([{ ...ev, shardId: SHARD }], "gamelog");
  const sent = postedEvents(posted[0]);
  assert.ok(sent.length, "fresh manual event still uploads");
  const observed = Date.parse(sent[0].observed_at);
  assert.ok(observed >= before && observed <= after + 5, "uploaded observed_at is not the caller ts");
}

{
  const kept = SD.pruneEventLogColumnFilters({
    source: ["Game.log"],
    type: ["Party join"],
    observed: [MATE, "Anvil Arrow-4821", "SynGone"],
  }, { observed: [MATE, "Anvil Arrow-4821"] });
  assert.deepStrictEqual(kept.observed, [MATE, "Anvil Arrow-4821"]);
  assert.deepStrictEqual(kept.source, ["Game.log"]);
  const cleared = SD.clearObservedFilters({
    source: ["Game.log"],
    type: ["Party join"],
    observed: [MATE, "Anvil Arrow-4821"],
  });
  assert.deepStrictEqual(cleared.observed, []);
  assert.deepStrictEqual(cleared.source, ["Game.log"]);
  assert.deepStrictEqual(NM.pruneSelectedToPresent([MATE, "SynGone"], [MATE]), [MATE]);
  const main = fs.readFileSync(path.join(ROOT, "src/main/main.js"), "utf8");
  assert.ok(/handle\("contacts:clear"[\s\S]{0,300}clearObservedFilters/.test(main), "clear contacts drops Observed selections");
  assert.ok(/handle\("contacts:clear-party"[\s\S]{0,300}clearObservedFilters/.test(main), "clear party drops Observed selections");
}

{
  const src = fs.readFileSync(__filename, "utf8");
  assert.ok(src.includes("fixtures/log-parse-0.1.133.js"), "parity baseline is vendored");
  assert.ok(!/process\.env\.CI/.test(src) && !/process\.env\.GITHUB_ACTIONS/.test(src), "parity no longer keys off CI env");
}

console.log("events security tests passed");
console.log("# done test_events_security.js");
