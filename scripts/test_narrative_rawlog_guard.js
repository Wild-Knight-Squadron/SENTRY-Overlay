// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const LP = require("../src/renderer/log-parse");
const NM = require("../src/renderer/narrative-map");
const LN = require("../src/renderer/location-names");
const IntelStream = require("../src/renderer/intel-stream");
const GL = require("../src/main/gamelog");

const QT_BODY = "[Item Navigation][CL][25376] | NOT AUTH | DRAK Ironclad Assault 900000000214[900000000214]|CSCItem Navigation::On Quantum Drive Arrived|Quantum Drive has arrived at final destination [Team CGP4][Quantum Travel]";
const QT_LINE = `<2026-10-25T12:00:00.000Z> ${QT_BODY}`;
const QT_TAGGED = `<2026-10-25T12:00:00.000Z> [Notice] <Quantum Drive Arrived at Final Destination> ${QT_BODY}`;
const LEAKED_NARRATIVE = `Someone arrived at Final Destination> ${QT_BODY}`;

function leakMarkers() {
  return /\[Team|\[CL\]|\||::|>|\b900000000214\b|\bNOT\s+AUTH\b|\bCSCItem\b|final destination/i;
}

function parseQt(line, ctx) {
  return LP.parseLine(line, ctx || LP.createParseContext());
}

function arrivalOf(events) {
  return (events || []).find((e) => e && e.via === "qt-arrived");
}

{
  NM.resetParseMissCount();
  const ev = arrivalOf(parseQt(QT_LINE));
  assert.ok(ev, "item-navigation arrival parses");
  assert.strictEqual(ev.authority, false, "NOT AUTH is not the local authority");
  assert.strictEqual(ev.entityId, "900000000214");
  assert.strictEqual(ev.shipClass, "DRAK_Ironclad_Assault");
  assert.strictEqual(ev.location, "", "final destination is not a place");
  assert.strictEqual(ev.destination, "");
  assert.ok(!ev.handle, "NOT AUTH does not invent a pilot");
  assert.ok(!/final destination/i.test(JSON.stringify(ev)));

  const row = NM.mapEvent(ev, { localHandle: "SynthPilotA" });
  assert.ok(row, "arrival is listed");
  assert.strictEqual(row.text, "Drake Ironclad Assault (…0214) finished a quantum jump");
  assert.strictEqual(row.typeLabel, "Quantum arrival");
  assert.deepStrictEqual(NM.observedValues(row.observed), ["Drake Ironclad Assault-0214"]);
  assert.ok(!leakMarkers().test(row.text), row.text);
  assert.strictEqual(NM.parseMissCount(), 0, "clean parse is not a miss");
}

{
  const ev = arrivalOf(parseQt(QT_TAGGED));
  assert.ok(ev);
  assert.strictEqual(ev.location, "");
  const row = NM.mapEvent(ev, { localHandle: "SynthPilotA" });
  assert.strictEqual(row.text, "Drake Ironclad Assault (…0214) finished a quantum jump");
  assert.ok(!/Final Destination/i.test(row.text), row.text);
}

{
  const ctx = LP.createParseContext();
  ctx.localHandle = "SynthPilotA";
  LP.parseLine("<2026-10-25T11:59:00.000Z> [Notice] <Calculate Route> destination[Hurston]", ctx);
  assert.strictEqual(ctx.lastQtDest, "Hurston");
  const ev = arrivalOf(parseQt(QT_LINE, ctx));
  assert.strictEqual(ev.destination, "", "NOT AUTH must not reuse the local player's last route");
  assert.strictEqual(ev.location, "");
  const row = NM.mapEvent(ev, { localHandle: "SynthPilotA", lastQtDest: "Hurston", quantumTo: "Hurston", lastPlace: "Hurston" });
  assert.strictEqual(row.text, "Drake Ironclad Assault (…0214) finished a quantum jump");
  assert.ok(!/Hurston/i.test(row.text), row.text);
}

{
  const ctx = LP.createParseContext();
  ctx.localHandle = "SynthPilotA";
  const authLine = QT_LINE.replace("NOT AUTH", "AUTH");
  const ev = arrivalOf(parseQt(authLine, ctx));
  assert.strictEqual(ev.authority, true);
  assert.strictEqual(ev.handle, "SynthPilotA");
  assert.strictEqual(ev.you, true);
  const withDest = { ...ev, destination: "Orison", location: "Orison" };
  const row = NM.mapEvent(withDest, { localHandle: "SynthPilotA" });
  assert.strictEqual(row.text, "You arrived at Orison in your Drake Ironclad Assault");
  assert.ok(NM.observedValues(row.observed).includes("SynthPilotA"));
  assert.ok(NM.observedValues(row.observed).includes("Drake Ironclad Assault-0214"));
}

{
  const ev = arrivalOf(parseQt("<2026-08-28T12:00:00.000Z> [Notice] Quantum Drive Arrived at Hurston"));
  assert.ok(ev);
  assert.ok(/Hurston/i.test(ev.location));
  assert.notStrictEqual(ev.authority, false);
  const row = NM.mapEvent(ev, { localHandle: "SynthPilotA" });
  assert.strictEqual(row.text, "You arrived at Hurston");
}

{
  NM.resetParseMissCount();
  const leaked = NM.mapEvent({
    type: "location",
    via: "qt-arrived",
    location: LEAKED_NARRATIVE,
    ts: 1,
  }, { localHandle: "SynthPilotA" });
  assert.ok(leaked);
  assert.strictEqual(leaked.text, "A ship finished a quantum jump");
  assert.ok(!leakMarkers().test(leaked.text), leaked.text);
  const sanitized = NM.sanitizeNarrative(LEAKED_NARRATIVE, { type: "location", via: "qt-arrived" });
  assert.strictEqual(sanitized, "A ship finished a quantum jump");
  assert.ok(NM.parseMissCount() >= 1, "verbatim raw-log narrative is a parse-miss");
  assert.ok(NM.looksLikeRawLog(LEAKED_NARRATIVE));
  assert.ok(NM.looksLikeRawLog("Someone arrived at final destination [Team CGP4][Quantum Travel]"));
}

{
  NM.resetParseMissCount();
  const samples = [
    { type: "location", via: "qt-arrived", location: "final destination [Team CGP4][Quantum Travel]", ts: 2 },
    { type: "hud", kind: "other", text: "CSCItem Navigation::On Quantum Drive Arrived | NOT AUTH", ts: 3 },
    { type: "player", handle: "SynthAlice", location: "Area18 [Team_CoreGameplayFeatures][Comms]", ts: 4 },
    { type: "dock", className: "DRAK_Ironclad", text: "Tube opened [900000000210] | reserved vehicle", ts: 5 },
  ];
  for (const ev of samples) {
    const row = NM.mapEvent(ev, { localHandle: "SynthPilotA" });
    assert.ok(row, JSON.stringify(ev));
    assert.ok(!leakMarkers().test(row.text), row.text);
    assert.ok(!NM.looksLikeRawLog(row.text), row.text);
  }
  assert.ok(NM.parseMissCount() >= 1);
}

{
  const fixtures = [
    "<2026-08-19T21:58:26.209Z> [Notice] <CSCItemDockingTube::OnSetTubeState> DRAK_Ironclad_Command_Module_DockingTube_900000000210 [900000000210] - Tube opened: no valid reserved vehicle - NOT sending OnShipCanDock (reserved vehicle [900000000211]) [Team_CGP4][ATC][Vehicle]",
    "<2026-08-19T21:58:12.999Z> [Notice] <SHUDEvent_OnNotification> Added notification \"Entering Armistice Zone - Combat Prohibited: \" [1] to queue. New queue size: 2, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]",
    "<2026-10-01T01:00:02.000Z> [Error] <Trying to QT when not in Idle> Error: x, Location: CSCItemQuantumDrive::PrepForQT, User: SynthWing42, Client: SynthPilotD, Current State: 10, [Team_CGP4][QuantumTravel]",
    "<2026-08-27T16:48:31.545Z> [Notice] <Inventory Mgmt Request Handle> Attempting queuing of Request[1] Type[QueryInventory] for 'SynthPilotF'[211000000042]. [Team_CoreGameplayFeatures][Inventory]",
  ];
  for (const line of fixtures) {
    const events = LP.parseLine(line, LP.createParseContext());
    const rows = NM.mapEvents(events, { localHandle: "SynthPilotA" });
    for (const row of rows) {
      assert.ok(!NM.looksLikeRawLog(row.text), `${line}\n-> ${row.text}`);
      assert.ok(!/\[Team|\[CL\]|\||::/.test(row.text), row.text);
    }
  }
}

{
  assert.strictEqual(LN.friendly("final destination [Team CGP4][Quantum Travel]"), "");
  assert.strictEqual(LN.friendly("Hurston"), "Hurston");
  assert.strictEqual(LP.isUsablePlace("final destination"), false);
  assert.strictEqual(LP.isUsablePlace("Hurston"), true);
  assert.strictEqual(LP.parseQtShip(QT_BODY).geid, "900000000214");
  assert.strictEqual(LP.parseQtShip(QT_BODY).className, "DRAK_Ironclad_Assault");
  assert.strictEqual(LP.parseQtAuthority(QT_BODY), false);
  assert.strictEqual(LP.parseQtAuthority(QT_BODY.replace("NOT AUTH", "AUTH")), true);
  assert.strictEqual(LP.extractQtDest(QT_BODY), "");
  assert.strictEqual(LP.extractQtDest("Quantum Drive Arrived at Hurston"), "Hurston");
  assert.strictEqual(LP.extractQtDest("<Calculate Route> Projected Start Location is Port Tressler for route to destination Stanton2_Orison"), "Stanton2_Orison");
  assert.strictEqual(LP.isUsablePlace("destination Stanton2_Orison"), false);
  assert.strictEqual(NM.shipName("DRAK_Ironclad_Assault"), "Drake Ironclad Assault");
  assert.strictEqual(NM.shipObservedLabel("Drake Ironclad Assault", "900000000214"), "Drake Ironclad Assault-0214");
}

{
  const { createContactBook } = require("../src/main/contacts");
  const os = require("os");
  const fs = require("fs");
  const path = require("path");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-qt-arrive-"));
  const book = createContactBook({ userData: tmp, persistDebounceMs: 999999 });
  const now = Date.now();
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: now - 2000 }]);
  book.ingest([{ type: "location", location: "Area18", via: "comms-atc", ts: now - 1000 }]);
  book.ingest(parseQt(QT_LINE).map((e) => ({ ...e, ts: now })));
  const me = book.list(0).find((r) => r.handle === "SynthPilotA");
  assert.ok(me);
  assert.strictEqual(LN.display(me, now), "Area18", "NOT AUTH arrival does not move you");
  assert.ok(!/final destination|Item Navigation|NOT AUTH/i.test(JSON.stringify(me)));
}

{
  const ctx = LP.createParseContext();
  ctx.localHandle = "SynthPilotA";
  const geid = "900000000214";
  const ts = Date.parse("2026-10-25T12:00:00.000Z");
  LP.rememberQtDest(ctx, "Hurston", geid, ts);
  const same = arrivalOf(parseQt(QT_LINE, ctx));
  assert.strictEqual(same.destination, "Hurston", "NOT AUTH may use a dest remembered for that GEID");
  const otherCtx = LP.createParseContext();
  otherCtx.localHandle = "SynthPilotA";
  LP.rememberQtDest(otherCtx, "Hurston", "770000000001", ts);
  const other = arrivalOf(parseQt(QT_LINE, otherCtx));
  assert.strictEqual(other.destination, "", "NOT AUTH must not use another ship's dest");
}

{
  const ctx = LP.createParseContext();
  ctx.localHandle = "SynthPilotA";
  const ts = Date.parse("2026-10-25T12:00:00.000Z");
  ctx.lastQtDest = "Hurston";
  ctx.lastQtDestAt = ts - (5 * 60 * 60 * 1000);
  const ev = arrivalOf(parseQt(QT_LINE.replace("NOT AUTH", "AUTH"), ctx));
  assert.strictEqual(ev.destination, "", "expired local route is not reused");
  assert.strictEqual(ctx.lastQtDest, "", "AUTH arrival clears the local route");
}

{
  const ctx = LP.createParseContext();
  const ts = Date.now();
  LP.rememberQtDest(ctx, "Hurston", "900000000214", ts);
  assert.strictEqual(LP.recallQtDest(ctx, "900000000214", ts + LP.QT_DEST_TTL_MS + 1, false), "");
  const fresh = LP.createParseContext();
  LP.rememberQtDest(fresh, "Hurston", "900000000214", ts);
  assert.strictEqual(LP.recallQtDest(fresh, "900000000214", ts + 60 * 1000, false), "Hurston");
}

{
  const ctx = LP.createParseContext();
  ctx.localHandle = "SynthPilotA";
  LP.parseLine("<2026-10-25T11:59:00.000Z> [Notice] <Calculate Route> destination[Hurston]", ctx);
  assert.strictEqual(ctx.lastQtDest, "Hurston");
  LP.parseLine("<2026-10-25T12:00:00.000Z> Log started", ctx);
  assert.strictEqual(ctx.lastQtDest, "", "session start clears the remembered route");
  const ev = arrivalOf(parseQt(QT_LINE, ctx));
  assert.strictEqual(ev.destination, "");
}

{
  const ctx = LP.createParseContext();
  ctx.localHandle = "SynthPilotA";
  LP.parseLine("<2026-10-25T11:59:00.000Z> [Notice] <Calculate Route> destination[Hurston]", ctx);
  LP.parseLine("<2026-10-25T12:00:00.000Z> [SessionIDManager] shard id: pub_use1b_12326004_070", ctx);
  assert.strictEqual(ctx.lastQtDest, "Hurston", "first shard stamps without wiping a fresh route");
  LP.parseLine("<2026-10-25T12:01:00.000Z> [SessionIDManager] shard id: pub_use1b_99999999_001", ctx);
  assert.strictEqual(ctx.lastQtDest, "", "shard change clears the remembered route");
}

{
  const shared = {
    type: "location",
    via: "qt-arrived",
    location: "Hurston",
    source: "intel-stream",
    senderHandle: "SynthKite",
    ts: 1,
  };
  const withSender = NM.mapEvent(shared, { localHandle: "SynthPilotA" });
  assert.strictEqual(withSender.text, "SynthKite arrived at Hurston");
  assert.ok(!/^You /.test(withSender.text));
  const anonymous = NM.mapEvent({
    type: "location",
    via: "qt-arrived",
    location: "Hurston",
    shared: true,
    ts: 2,
  }, { localHandle: "SynthPilotA" });
  assert.strictEqual(anonymous.text, "Someone arrived at Hurston");
}

{
  for (const place of ["Seraphim Station (Crusader)", "Lorville, Hurston", "Jump Point: Pyro", "Montréal"]) {
    assert.strictEqual(LP.isUsablePlace(place), true, place);
    assert.strictEqual(LN.isUsablePlace(place), true, place);
    assert.ok(LN.friendly(place), place);
  }
  for (const bad of ["final destination [Team CGP4]", "foo | bar", "CSCItem::OnArrive", "dest > Hurston", "id 900000000214"]) {
    assert.strictEqual(LP.isUsablePlace(bad), false, bad);
    assert.strictEqual(LN.isUsablePlace(bad), false, bad);
  }
}

{
  const { createContactBook } = require("../src/main/contacts");
  const os = require("os");
  const fsTmp = require("fs");
  const pathTmp = require("path");
  const tmp = fsTmp.mkdtempSync(pathTmp.join(os.tmpdir(), "sentry-qt-lastplace-"));
  const book = createContactBook({ userData: tmp, persistDebounceMs: 999999 });
  const now = Date.now();
  book.ingest([{ type: "local", handle: "SynthPilotA", ts: now - 1000 }]);
  book.ingest(parseQt(QT_LINE).map((e) => ({ ...e, ts: now })));
  const facts = book.narrativeFacts();
  assert.strictEqual(facts.lastPlace, "", "NOT AUTH never sets lastPlace, including before the first location");
  const me = book.list(0).find((r) => r.handle === "SynthPilotA");
  assert.ok(me);
  assert.ok(!me.location, "NOT AUTH does not write the local player's place");
}

{
  NM.resetParseMissCount();
  const sharedEv = {
    type: "location",
    via: "qt-arrived",
    source: "intel-stream",
    senderHandle: "SynthKite",
  };
  const warns = [];
  const origWarn = console.warn;
  console.warn = (msg) => { warns.push(String(msg)); };
  try {
    for (let i = 0; i < 8; i += 1) {
      NM.sanitizeNarrative(LEAKED_NARRATIVE, sharedEv);
    }
  } finally {
    console.warn = origWarn;
  }
  assert.strictEqual(warns.length, 1, "parse-miss writes are throttled to one summary");
  assert.ok(/narrative parse-miss: \d+ \(location:\d+\)/.test(warns[0]), warns[0]);
  assert.ok(!/SynthKite|Team|CSCItem|Hurston|Item Navigation|900000000214|Someone/i.test(warns[0]), warns[0]);
  assert.strictEqual(NM.flushParseMiss(false), "", "further parse-miss writes wait for the throttle window");
}

{
  const ctx = LP.createParseContext();
  ctx.localHandle = "SynthPilotA";
  const ev = arrivalOf(parseQt(QT_LINE.replace("NOT AUTH", "AUTH"), ctx));
  const withDest = { ...ev, destination: "Orison", location: "Orison", shardId: "pub_test_00000001_001" };
  const uploaded = IntelStream.normalizeOne(withDest);
  assert.ok(uploaded, "AUTH location uploads");
  assert.strictEqual(uploaded.event_kind, "location");
  assert.strictEqual(uploaded.handle, "SynthPilotA");
  assert.strictEqual(uploaded.ship_class, "DRAK_Ironclad_Assault");
  assert.strictEqual(uploaded.ship_id, "900000000214");
  assert.strictEqual(uploaded.location, "Orison");
}

{
  const pad = "A".repeat(500 * 1024);
  const destLine = `${pad} destination[${pad}] arrived at ${pad}`;
  const teamLine = `[Team ${pad}`;
  const parseLineHuge = `<2026-10-25T12:00:00.000Z> ${pad} [Item Navigation] destination[Hurston] ${pad}`;
  const t0 = Date.now();
  assert.strictEqual(LP.extractQtDest(destLine), "");
  const destMs = Date.now() - t0;
  const t1 = Date.now();
  NM.looksLikeRawLog(teamLine);
  const rawMs = Date.now() - t1;
  const t2 = Date.now();
  LP.parseLine(parseLineHuge, LP.createParseContext());
  const parseMs = Date.now() - t2;
  assert.ok(destMs < 50, `extractQtDest ${destMs}ms`);
  assert.ok(rawMs < 50, `looksLikeRawLog ${rawMs}ms`);
  assert.ok(parseMs < 50, `parseLine ${parseMs}ms`);
  assert.strictEqual(LP.capParseText(pad).length, LP.MAX_PARSE_LINE);
  assert.strictEqual(GL.MAX_PARSE_LINE, LP.MAX_PARSE_LINE);
  const gamelogSrc = fs.readFileSync(path.join(__dirname, "../src/main/gamelog.js"), "utf8");
  assert.ok(gamelogSrc.includes("oversizeLines"), "tailer counts oversize lines");
  assert.ok(gamelogSrc.includes("workLine"), "tailer caps lines before regexes");
}

console.log("narrative raw-log guard tests passed");
console.log("# done test_narrative_rawlog_guard.js");
