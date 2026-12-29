// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// [TEL-138-02]: golden tests for the sc-telemetry wire port.
// Fixtures are synthetic only (test/fixtures/telemetry/frames.json); no real
// handles, entity ids or account data. uec_balance must stay internal.
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const wire = require("../src/main/sc-telemetry-wire.js");

const dir = path.join(__dirname, "..", "test", "fixtures", "telemetry");

function stripUec(obj) {
  if (obj === null || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(stripUec);
  const out = {};
  for (const k of Object.keys(obj)) {
    if (k === "uec_balance") continue;
    out[k] = stripUec(obj[k]);
  }
  return out;
}

function deepEq(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (typeof a !== "object") return a === b;
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return false;
    if (!deepEq(a[ka[i]], b[kb[i]])) return false;
  }
  return true;
}

function testGoldenFixturesMatchPython() {
  const doc = JSON.parse(fs.readFileSync(path.join(dir, "frames.json"), "utf8"));
  let checked = 0;
  for (const c of doc.frames) {
    const dec = wire.createDecoder();
    const bytes = Buffer.from(c.frame_b64, "base64");
    if (c.expected) {
      const got = dec.decode(bytes);
      assert.notStrictEqual(got, null, `${c.name} decoded to null`);
      assert.ok(
        deepEq(stripUec(wire.toDict(got)), stripUec(c.expected)),
        `${c.name} decoded dict differs from python to_dict golden`
      );
      checked++;
    } else {
      const r = dec.decode(bytes);
      assert.strictEqual(r, null, `${c.name} must decode to null`);
    }
    assert.strictEqual(dec.badFrameCount, c.expected ? 0 : 1, `${c.name} badFrameCount`);
  }
  assert.ok(checked >= 5, "expected at least 5 golden frames");
}

function testBadFramesNeverThrowAndCount() {
  const doc = JSON.parse(fs.readFileSync(path.join(dir, "frames.json"), "utf8"));
  const dec = wire.createDecoder();
  for (const c of doc.frames.filter((x) => !x.expected)) {
    const r = dec.decode(Buffer.from(c.frame_b64, "base64"));
    assert.strictEqual(r, null);
  }
  assert.strictEqual(dec.badFrameCount, 2);
  // Garbage that is still length-valid must not throw either.
  const r = dec.decode(Buffer.from([0xff, 0xff, 0xff, 0xff, 0x7f]));
  assert.strictEqual(r, null);
  assert.ok(dec.badFrameCount >= 3);
}

function testUnknownTagsPreserved() {
  // Re-encode a STREAM_RESPONSE with one extra unknown varint field (fn 99).
  // varint tag: fn 99, wt 0 -> (99 << 3) | 0 = 792 -> varint 0x98 0x06; value 7.
  const frame = Buffer.from([0x98, 0x06, 0x07]);
  const obj = wire.decodeStreamResponse(frame);
  assert.ok(obj, "decode returned null");
  assert.strictEqual(obj.unknown_fields[99], 7n);
  const d = wire.toDict(obj);
  assert.ok(d.unknown_fields && d.unknown_fields["99"] === 7, "non-empty unknown_fields must be kept");
  // Empty unknown map must be omitted entirely (python parity).
  const obj2 = wire.decodeStreamResponse(Buffer.from([]));
  assert.ok(obj2 && obj2.unknown_fields && Object.keys(obj2.unknown_fields).length === 0);
  const d2 = wire.toDict(obj2);
  assert.ok(!("unknown_fields" in d2), "empty unknown_fields must be dropped by toDict");
}

function testUnknownTagsFixture() {
  // Golden fixture: an events frame carrying an unknown varint tag (fn 99)
  // inside an event entry. The tag must survive decoding under unknown_fields.
  const doc = JSON.parse(fs.readFileSync(path.join(dir, "unknown_tags.json"), "utf8"));
  const dec = wire.createDecoder();
  const got = dec.decode(Buffer.from(doc.bytes_b64, "base64"));
  assert.notStrictEqual(got, null, "unknown_tags fixture decoded to null");
  assert.strictEqual(dec.badFrameCount, 0);
  const events = got.events && got.events.events ? got.events.events[0] : null;
  assert.ok(events, "events frame must carry one event");
  assert.strictEqual(events.type, "GAME_EVENT_TYPE_ACTOR_DEAD");
  assert.strictEqual(events.unknown_fields[99], 12345n, "unknown tag 99 must be preserved");
  // The public dict must carry the unknown tag under unknown_fields.
  const pub = wire.toDict(got);
  const pubEvent = pub.events && pub.events.events ? pub.events.events[0] : null;
  assert.ok(pubEvent, "public events frame must carry one event");
  assert.ok(pubEvent.unknown_fields && pubEvent.unknown_fields["99"] === 12345,
    "public dict must preserve unknown tag 99 under unknown_fields");
  assert.strictEqual(pubEvent.type, "GAME_EVENT_TYPE_ACTOR_DEAD");
}

function testSmallFixtureFiles() {
  // The small committed fixtures must each decode as documented.
  const garbage = JSON.parse(fs.readFileSync(path.join(dir, "garbage_frame.json"), "utf8"));
  const gdec = wire.createDecoder();
  assert.strictEqual(gdec.decode(Buffer.from(garbage.bytes_b64, "base64")), null);
  assert.strictEqual(gdec.badFrameCount, 1, "garbage frame must count as bad, not throw");

  const trunc = JSON.parse(fs.readFileSync(path.join(dir, "truncated_frame.json"), "utf8"));
  const tdec = wire.createDecoder();
  assert.strictEqual(tdec.decode(Buffer.from(trunc.bytes_b64, "base64")), null);
  assert.strictEqual(tdec.badFrameCount, 1, "truncated frame must count as bad, not throw");

  const veh = JSON.parse(fs.readFileSync(path.join(dir, "vehicle_packed.json"), "utf8"));
  const vdec = wire.createDecoder();
  const got = vdec.decode(Buffer.from(veh.bytes_b64, "base64"));
  assert.notStrictEqual(got, null, "vehicle fixture decoded to null");
  assert.strictEqual(vdec.badFrameCount, 0);
  const pub = wire.toDict(got);
  assert.ok(deepEq(pub, veh.expected), "vehicle fixture must decode to its expected dict");
  // packed repeated_float shields.faces must survive as floats.
  assert.ok(Array.isArray(pub.vehicle.state.shields.faces), "shields.faces must be an array");
  assert.strictEqual(pub.vehicle.state.shields.faces.length, 2);
}

function testUecBalanceStaysInternal() {
  const doc = JSON.parse(fs.readFileSync(path.join(dir, "frames.json"), "utf8"));
  let uecFrames = 0;
  for (const c of doc.frames.filter((x) => x.expected)) {
    const got = wire.createDecoder().decode(Buffer.from(c.frame_b64, "base64"));
    // Decoded value carries uec_balance only on the internal symbol (nested
    // under actor.state), never as a public key. Only frames that carry an
    // actor can hold it; scenario frames without actor.state must not fail.
    const state = got && got.actor && got.actor.state ? got.actor.state : null;
    if (state) {
      assert.ok(!("uec_balance" in state), "no public uec_balance key");
      if (typeof state[wire.UEC] !== "undefined") {
        uecFrames++;
        assert.strictEqual(typeof state[wire.UEC], "bigint", "UEC symbol must hold int64");
        const json = JSON.stringify(wire.toDict(got));
        assert.ok(!json.includes("uec_balance"), "uec_balance must never appear in toDict JSON");
        assert.ok(!json.includes(String(state[wire.UEC])), "uec_balance value must never leak");
      }
    }
    // No enumerable property anywhere names it.
    const walk = (o) => {
      if (o === null || typeof o !== "object") return;
      for (const k of Object.keys(o)) {
        assert.notStrictEqual(k, "uec_balance");
        walk(o[k]);
      }
    };
    walk(got);
    walk(wire.toDict(got));
  }
  // At least one golden frame must exercise the internal-symbol path.
  assert.ok(uecFrames >= 1, "at least one fixture must carry uec_balance internally");
}

function testScenarioFieldNumbers() {
  // Regression guard for the supervisor FAIL on head 1b7a2b4: weapons is
  // TOP-LEVEL field 4 and events is TOP-LEVEL field 5 in STREAM_RESPONSE
  // (vehicle=3, actor=6). Also pins absent-enum proto3 defaults.
  const wv = (n) => {
    let v = BigInt(n); const out = [];
    for (;;) { const b = Number(v & 0x7fn); v >>= 7n; if (v) out.push(b | 0x80); else { out.push(b); return Buffer.from(out); } }
  };
  const tag = (fn, wt) => wv((fn << 3) | wt);
  const vf = (fn, v) => Buffer.concat([tag(fn, 0), wv(v)]);
  const lf = (fn, payload) => Buffer.concat([tag(fn, 2), wv(payload.length), payload]);
  const raw = (s) => Buffer.from(s, "utf8");

  // on-foot: actor(6) -> state(2) -> locomotion(1)=1; crew_role absent.
  const onFoot = lf(6, lf(2, vf(1, 1)));
  const d1 = wire.createDecoder();
  const o1 = d1.decode(onFoot);
  assert.notStrictEqual(o1, null);
  assert.strictEqual(d1.badFrameCount, 0);
  assert.strictEqual(o1.actor.state.locomotion, "ACTOR_LOCOMOTION_STATE_ON_FOOT");
  assert.strictEqual(o1.actor.state.crew_role, "ACTOR_CREW_ROLE_UNSPECIFIED",
    "absent enum must default to the zero-value name, not a stray character");

  // weapons frame: top-level field 4, preset_name(3), weapons(4), countermeasures(5).
  const cmFull = Buffer.concat([vf(1, 1), vf(2, 8)]); // countermeasure: type=DECOY(1), amount=8(2)
  const weaponItem = Buffer.concat([lf(1, raw("Synth-laser")), vf(2, 1), vf(3, 1), vf(4, 1)]);
  const weaponsMsg = Buffer.concat([lf(3, raw("Synth-preset")), lf(4, weaponItem), lf(5, cmFull)]);
  const weaponsFrame = lf(4, weaponsMsg);
  const d2 = wire.createDecoder();
  const o2 = d2.decode(weaponsFrame);
  assert.notStrictEqual(o2, null);
  assert.strictEqual(o2.weapons.preset_name, "Synth-preset");
  assert.strictEqual(o2.weapons.weapons.length, 1);
  assert.strictEqual(o2.weapons.weapons[0].name, "Synth-laser");
  assert.strictEqual(o2.weapons.countermeasures[0].type, "COUNTERMEASURE_TYPE_DECOY");
  assert.strictEqual(o2.weapons.countermeasures[0].amount, 8);
  assert.strictEqual(o2.vehicle, undefined, "a weapons-only frame must not carry vehicle");

  // events frame: top-level field 5, events(1) repeated, item type(1).
  const items = [1, 3, 4, 6, 2, 5].map((t) => lf(1, vf(1, t)));
  const eventsFrame = lf(5, Buffer.concat(items));
  const d3 = wire.createDecoder();
  const o3 = d3.decode(eventsFrame);
  assert.notStrictEqual(o3, null);
  assert.strictEqual(o3.events.events.length, 6);
  assert.strictEqual(o3.events.events[0].type, "GAME_EVENT_TYPE_ACTOR_SPAWN");
  assert.strictEqual(o3.events.events[3].type, "GAME_EVENT_TYPE_ACTOR_DOWNED");
}

testGoldenFixturesMatchPython();
testScenarioFieldNumbers();
testBadFramesNeverThrowAndCount();
testUnknownTagsPreserved();
testUnknownTagsFixture();
testSmallFixtureFiles();
testUecBalanceStaysInternal();
console.log("test_telemetry_wire_1033 ok");
console.log("# done test_telemetry_wire_1033.js");
