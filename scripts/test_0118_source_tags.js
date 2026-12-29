// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.118: source-tagged shared intel, receiver-side source
// toggles, unknown-source setting, provenance, global chat always looked up.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const root = path.join(__dirname, "..");
const CO = require("../src/renderer/contact-origin");
const IS = require("../src/renderer/intel-stream");
const NP = require("../src/renderer/name-parse");
const { createContactBook } = require("../src/main/contacts");

const S = "pub_use1b_1_1";

// 1) Sender tags each item with where it was seen.
{
  const one = (ev) => IS.normalizeOne({ shardId: S, ts: Date.now(), ...ev });
  assert.deepStrictEqual(one({ type: "reader", source: "reader", handle: "SynthChat", origins: ["global_chat"] }).origins, ["global_chat"]);
  assert.deepStrictEqual(one({ type: "reader", source: "reader", handle: "SynthLocalGuy", origins: ["local_chat"] }).origins, ["hud"], "0.1.121: legacy local_chat reads as hud");
  assert.deepStrictEqual(one({ type: "reader", source: "reader", handle: "SynthScan" }).origins, ["hud"]);
  assert.deepStrictEqual(one({ type: "party", handle: "SynthMate" }).origins, ["party"]);
  assert.deepStrictEqual(one({ type: "hud", via: "shud-added", handle: "SynthHud1" }).origins, ["hud"]);
  assert.deepStrictEqual(one({ type: "ship-nearby", via: "atc", shipClass: "X" }).origins, ["nearby_ships"]);
  assert.deepStrictEqual(one({ type: "kill", handle: "SynthKiller" }).origins, ["kill_feed"]);
  assert.deepStrictEqual(one({ type: "player", via: "inventory", handle: "SynthP" }).origins, ["gamelog"]);
  // allowlist + cap
  assert.deepStrictEqual(one({ type: "player", handle: "SynthP", origins: ["evil", "party", "PARTY", "hud", "kill_feed", "local_chat", "gamelog"] }).origins,
    ["party", "hud", "kill_feed", "gamelog"]);
}

// 2) Receiver gate: own toggles, any-of for several origins, unknown source setting.
{
  const off = { includeGlobalChatContacts: false, sharedOriginContacts: {}, acceptUnknownSourceShared: true };
  assert.strictEqual(CO.allowShared(["global_chat"], off), false);
  assert.strictEqual(CO.allowShared(["global_chat"], { ...off, includeGlobalChatContacts: true }), true);
  assert.strictEqual(CO.allowShared(["global_chat", "party"], off), true, "any enabled origin passes");
  assert.strictEqual(CO.allowShared(["party"], { ...off, sharedOriginContacts: { party: false } }), false);
  assert.strictEqual(CO.allowShared([], off), true, "unknown source default ON");
  assert.strictEqual(CO.allowShared(undefined, {}), true);
  assert.strictEqual(CO.allowShared([], { ...off, acceptUnknownSourceShared: false }), false);
  assert.strictEqual(CO.allowShared(["bogus"], { ...off, acceptUnknownSourceShared: false }), false, "unknown tags = untagged");
}

// 3) Origins survive the receive path; provenance recorded per sender.
{
  const now = Date.now();
  const wrap = (sender, handle, origins) => ({ sender_handle: sender, shard_id: S, event_kind: "player", event: {
    schema: IS.SCHEMA, source: "reader", event_kind: "player", shard_id: S, observed_at: new Date(now - 500).toISOString(),
    handle, associated_handles: [], associated_ships: [], ...(origins ? { origins } : {}),
  } });
  const evs = IS.toContactEvents([wrap("synthpilota", "SynthGlobal", ["global_chat"]), wrap("synthold", "SynthOldPilot"), wrap("synthpilota", "SynthPartyPilot", ["party"])]);
  assert.deepStrictEqual(evs.map((e) => e.origins), [["global_chat"], [], ["party"]]);
  const settings = { includeGlobalChatContacts: false, sharedOriginContacts: {}, acceptUnknownSourceShared: true };
  const kept = evs.filter((e) => CO.allowShared(e.origins, settings));
  assert.deepStrictEqual(kept.map((e) => e.handle), ["SynthOldPilot", "SynthPartyPilot"]);
  const cb = createContactBook({ userData: fs.mkdtempSync(path.join(os.tmpdir(), "cb118-")) });
  cb.ingest(kept, now);
  cb.ingest(IS.toContactEvents([wrap("synthpilota", "SynthPartyPilot", ["hud"])]), now);
  const rows = cb.list(10 * 60 * 1000);
  const pp = rows.find((r) => String(r.handle).toLowerCase() === "synthpartypilot");
  assert.ok(pp, "SynthPartyPilot listed");
  assert.deepStrictEqual(pp.sharedBy, { synthpilota: ["party", "hud"] });
  assert.strictEqual(CO.provenanceText(pp.sharedBy), "shared by synthpilota, seen in party, HUD / scan");
  assert.strictEqual(CO.provenanceText({ synthpilota: ["global_chat"] }), "shared by synthpilota, seen in global chat");
  const op = rows.find((r) => String(r.handle).toLowerCase() === "syntholdpilot");
  assert.strictEqual(CO.provenanceText(op.sharedBy), "shared by synthold, source unknown");
  assert.ok(!rows.find((r) => String(r.handle).toLowerCase() === "synthglobal"), "filtered origin not added");
}

// 4) Global chat names are emitted for a SENTRY lookup even with both toggles off.
{
  const hits = NP.extractFromText("[GLOBAL] SynthLoki: hello", { includeGlobalTags: false, includeGlobalContacts: false });
  assert.deepStrictEqual(hits.map((h) => [h.handle, h.tag, h.contact]), [["SynthLoki", false, false]]);
  const app = fs.readFileSync(path.join(root, "src/renderer/app.js"), "utf8");
  const pipe = fs.readFileSync(path.join(root, "src/renderer/hud-lookup-pipeline.js"), "utf8");
  assert.ok(/if \(tag\.tag === false\) continue;/.test(pipe), "lookup-only: no HUD tag");
  assert.ok(/queueSharedLookups/.test(pipe), "filtered shared players are looked up");
  // SPLIT-07G (): the shared-lookup subscription is a top-level statement
  // reading IS_READER_HOST/native, so it lives in app.js, not the pipeline file.
  assert.ok(/native\.onSharedLookupOnly\(queueSharedLookups\)/.test(app), "subscription wired from app.js");
  const main = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
  assert.ok(/ContactOrigin\.allowShared\(ev\.origins, settings, ev\.senderHandle\)/.test(main));
  assert.ok(/acceptUnknownSourceShared: true/.test(main));
}

// 5) Privacy text mentions where intel was seen.
{
  const dp = fs.readFileSync(path.join(root, "src/renderer/data-privacy.js"), "utf8");
  assert.ok(/where it was seen/.test(dp));
  // 0.1.119: the switch became the "Unknown source" chip of the shared filters (Data view).
  const dv = fs.readFileSync(path.join(root, "src/renderer/data-view.js"), "utf8");
  assert.ok(/Unknown source/.test(dv) && /Accept unknown source/.test(dv));
}

console.log("test_0118_source_tags: ok");
console.log("# done test_0118_source_tags.js");
