// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const NM = require("../src/renderer/narrative-map");
const IntelStream = require("../src/renderer/intel-stream");
const LogParse = require("../src/renderer/log-parse");

const ctx = {
  localHandle: "SynthPilotA",
  lastPlace: "Port Olisar",
  ships: {
    "900000000001": {
      className: "DRAK_Cutlass_Black",
      classLabel: "Drake Cutlass Black",
      occupants: ["SynthPilotA"],
      associated: ["SynthHoot"],
      location: "PortOlisar",
    },
  },
  players: {
    synthhoot: { handle: "SynthHoot", shipClass: "ANVL_Arrow", shipId: "900000000002", location: "Crusader_OM-3" },
  },
};

function text(ev, extraCtx) {
  const row = NM.mapEvent(ev, extraCtx || ctx);
  return row ? row.text : null;
}

function assertNoJunk(s) {
  assert.ok(s, "expected a narrative");
  assert.ok(!/unknown/i.test(s), s);
  assert.ok(!/\b90000000000/.test(s), s);
  assert.ok(!/DRAK_|ANVL_|AEGS_/.test(s), s);
}

{
  // Stow: full and partial (product-owner case).
  assert.strictEqual(
    text({ type: "stow", handle: "SynthPilotA", shipClass: "DRAK_Cutlass_Black", location: "PortOlisar" }),
    "You stowed a Drake Cutlass Black at Port Olisar",
  );
  assert.strictEqual(
    text({ type: "stow", handle: "SynthPilotA", entityId: "900000000001" }),
    "You stowed a Drake Cutlass Black at Port Olisar",
  );
  assert.strictEqual(text({ type: "stow", handle: "SynthPilotA" }), "You stowed your ship at Port Olisar");
  assert.strictEqual(text({ type: "stow", handle: "SynthPilotA" }, { localHandle: "SynthPilotA" }), "You stowed your ship");
  assert.strictEqual(
    text({ type: "stow", shipClass: "DRAK_Cutlass_Black", location: "PortOlisar" }, {}),
    "A Drake Cutlass Black was stowed at Port Olisar",
  );
  assert.strictEqual(text({ type: "stow" }, {}), "A ship was stowed");
  assertNoJunk(text({ type: "stow", handle: "SynthPilotA", entityId: "900000000001", shipClass: "DRAK_Cutlass_Black" }));
}

{
  // Nearby starfighter: full and partial (product-owner case).
  assert.strictEqual(
    text({ type: "ship-nearby", className: "ANVL_Arrow", handle: "SynthHoot", location: "Crusader_OM-3" }),
    "SynthHoot's Anvil Arrow nearby at Crusader OM-3",
  );
  assert.strictEqual(
    text({ type: "ship-nearby", className: "ANVL_Arrow", location: "Crusader_OM-3" }, {
      ships: { x: { className: "ANVL_Arrow", associated: ["SynthHoot"], location: "Crusader_OM-3" } },
    }),
    "Anvil Arrow (owned by SynthHoot) nearby at Crusader OM-3",
  );
  assert.strictEqual(text({ type: "ship-nearby", className: "ANVL_Arrow" }, {}), "Anvil Arrow nearby");
  assert.strictEqual(text({ type: "ship-nearby" }, {}), null);
  assert.strictEqual(NM.shipName("ANVL_Arrow"), "Anvil Arrow");
}

{
  assert.strictEqual(text({ type: "party", action: "in", handle: "SynthHoot" }), "SynthHoot joined your party");
  assert.strictEqual(text({ type: "party", action: "in", handle: "SynthHoot", location: "Orison" }), "SynthHoot joined your party at Orison");
  assert.strictEqual(text({ type: "party", action: "out", handle: "SynthHoot" }), "SynthHoot left your party");
  assert.strictEqual(text({ type: "party", action: "in" }), "Someone joined your party");
  assert.strictEqual(text({ type: "party-state", action: "self-joined" }), "You joined a party");
  assert.strictEqual(text({ type: "party-state", action: "self-left" }), "You left the party");
  assert.strictEqual(text({ type: "party", action: "leader", handle: "SynthHoot" }), "SynthHoot is now party leader");
  assert.strictEqual(text({ type: "party", action: "invite" }), "Party invite received");
  assert.strictEqual(text({ type: "party", action: "create" }), "You created a party");
  assert.strictEqual(text({ type: "party-state", action: "disbanded" }), "The party disbanded");
  assert.strictEqual(
    text({ type: "party-ship", handle: "SynthHoot", shipClass: "ANVL_Arrow", action: "on" }),
    "SynthHoot's Anvil Arrow marked as a party ship",
  );
}

{
  assert.strictEqual(
    text({ type: "associate", handle: "SynthHoot", shipClass: "ANVL_Arrow" }),
    "You linked SynthHoot to an Anvil Arrow at Crusader OM-3",
  );
  assert.strictEqual(
    text({ type: "associate", handle: "SynthHoot", shipClass: "ANVL_Arrow" }, { localHandle: "SynthPilotA" }),
    "You linked SynthHoot to an Anvil Arrow",
  );
  assert.strictEqual(
    text({
      type: "associate", handle: "SynthHoot", shipClass: "ANVL_Arrow",
      source: "intel-stream", senderHandle: "SynthPilotA",
    }, { localHandle: "SynthPilotA" }),
    "You linked SynthHoot to an Anvil Arrow",
  );
  assert.strictEqual(
    text({
      type: "associate", handle: "SynthHoot", className: "ANVL_Arrow",
      source: "intel-stream", senderHandle: "SynthKite",
    }, { localHandle: "SynthPilotA" }),
    "SynthKite linked SynthHoot to an Anvil Arrow",
  );
  assert.strictEqual(
    text({ type: "unmap", handle: "SynthHoot", shipClass: "ANVL_Arrow" }, { localHandle: "SynthPilotA" }),
    "You unlinked SynthHoot from an Anvil Arrow",
  );
  assert.strictEqual(
    text({
      type: "unmap", handle: "SynthHoot", className: "ANVL_Arrow",
      source: "intel-stream", senderHandle: "SynthKite",
    }, { localHandle: "SynthPilotA" }),
    "SynthKite unlinked SynthHoot from an Anvil Arrow",
  );
  assert.strictEqual(text({ type: "associate", handle: "SynthHoot" }, {}), "You linked SynthHoot to a ship");
  assert.strictEqual(text({ type: "unmap", handle: "SynthHoot", action: "all", all: true }, {}), "You unlinked SynthHoot from all ships");
}

{
  assert.strictEqual(
    text({ type: "location", via: "qt-route", handle: "SynthPilotA", location: "Hurston", shipClass: "DRAK_Cutlass_Black" }),
    "You quantum traveled to Hurston in a Drake Cutlass Black",
  );
  assert.strictEqual(
    text({ type: "location", via: "qt-arrived", handle: "SynthPilotA", location: "Hurston" }),
    "You arrived at Hurston",
  );
  assert.strictEqual(
    text({
      type: "location",
      via: "qt-arrived",
      authority: false,
      className: "DRAK_Ironclad_Assault",
      entityId: "900000000214",
    }, { localHandle: "SynthPilotA" }),
    "Drake Ironclad Assault (…0214) finished a quantum jump",
  );
  assert.strictEqual(
    text({
      type: "location",
      via: "qt-arrived",
      authority: false,
      className: "DRAK_Ironclad_Assault",
      entityId: "900000000214",
      destination: "Hurston",
    }, { localHandle: "SynthPilotA" }),
    "Drake Ironclad Assault (…0214) finished a quantum jump and arrived at Hurston",
  );
  assert.strictEqual(
    text({
      type: "location",
      via: "qt-arrived",
      authority: true,
      you: true,
      handle: "SynthPilotA",
      className: "DRAK_Ironclad_Assault",
      entityId: "900000000214",
      location: "Orison",
    }),
    "You arrived at Orison in your Drake Ironclad Assault",
  );
  assert.ok(!/final destination|\[Team|NOT AUTH/i.test(text({
    type: "location",
    via: "qt-arrived",
    location: "final destination [Team CGP4][Quantum Travel]",
  }, { localHandle: "SynthPilotA" }) || ""));
  assert.strictEqual(
    text({
      type: "location",
      via: "qt-arrived",
      location: "Hurston",
      source: "intel-stream",
      senderHandle: "SynthKite",
    }, { localHandle: "SynthPilotA" }),
    "SynthKite arrived at Hurston",
  );
  assert.strictEqual(
    text({
      type: "location",
      via: "qt-arrived",
      location: "Hurston",
      shared: true,
    }, { localHandle: "SynthPilotA" }),
    "Someone arrived at Hurston",
  );
  assert.strictEqual(
    text({ type: "location", via: "qt-route", handle: "SynthPilotA" }),
    "You started quantum travel",
  );
  assert.ok(/exiting hangar|left a hangar/i.test(text({ type: "player", via: "hangar-exit", handle: "SynthPax" })));
  assert.strictEqual(text({ type: "location", via: "carriage", handle: "SynthPilotA", location: "tram_line" }), "You boarded tram line");
  assert.ok(/checked in|traffic control/i.test(text({ type: "location", via: "comms-atc", handle: "SynthPilotA", location: "Area18" })));
}

{
  assert.strictEqual(
    text({ type: "player", handle: "SynthAlice", shipClass: "DRAK_Cutlass", location: "PortOlisar" }),
    "SynthAlice's Drake Cutlass nearby at Port Olisar",
  );
  assert.strictEqual(text({ type: "player", handle: "SynthAlice" }, {}), "SynthAlice nearby");
  assert.strictEqual(text({ type: "player", handle: "SynthPilotA", location: "Area18" }), "You are at Area18");
}

{
  assert.strictEqual(
    text({ type: "pilot", handle: "SynthPilotA", shipClass: "DRAK_Cutlass_Black", location: "Area18" }),
    "You entered a Drake Cutlass Black at Area18",
  );
  assert.strictEqual(
    text({ type: "pilot", handle: "SynthPilotA", action: "leave", shipClass: "DRAK_Cutlass_Black" }),
    "You left the Drake Cutlass Black at Port Olisar",
  );
  assert.strictEqual(
    text({ type: "dock", className: "DRAK_Cutlass_Black", location: "PortOlisar" }),
    "Drake Cutlass Black at a docking tube at Port Olisar",
  );
  assert.strictEqual(
    text({ type: "asop", handle: "SynthPilotA", shipClass: "DRAK_Cutlass_Black", landingArea: "Pad 4" }),
    "A Drake Cutlass Black retrieved to Pad 4",
  );
  assert.strictEqual(text({ type: "asop", landingArea: "Pad 4" }, {}), "Ship retrieved to Pad 4");
}

{
  assert.strictEqual(
    text({ type: "kill", killer: "SynthPilotA", victim: "SynthBandit", weapon: "behr_rifle_ballistic_01", damageType: "Bullet", zone: "OOC_Stanton_2_Crusader" }),
    NM.mapEvent({ type: "kill", killer: "SynthPilotA", victim: "SynthBandit", weapon: "behr_rifle_ballistic_01", damageType: "Bullet", zone: "OOC_Stanton_2_Crusader" }, ctx).text,
  );
  const kill = text({ type: "kill", killer: "SynthPilotA", victim: "SynthBandit", weapon: "P4_AR", zone: "Area18" });
  assert.ok(/You killed SynthBandit/.test(kill) && /Area18/.test(kill), kill);
  assert.ok(!/unknown/i.test(kill));
  assert.strictEqual(text({ type: "kill", killer: "SynthPilotA", victim: "SynthBandit" }, { localHandle: "SynthPilotA" }), "You killed SynthBandit");
  const death = text({ type: "death", handle: "SynthPilotA", shipClass: "DRAK_Cutlass" });
  assert.ok(/You ejected from a Drake Cutlass/.test(death), death);
  const coll = text({ type: "collision", className: "DRAK_Cutlass", location: "Area18", causer: "ANVL_Arrow" });
  assert.ok(/Drake Cutlass collision with Anvil Arrow at Area18/.test(coll), coll);
  const dest = text({ type: "vehicle-destruction", vehicle: "DRAK_Cutlass_Black", driver: "SynthHoot", location: "Orison", cause: "Collision" });
  assert.ok(/SynthHoot's Drake Cutlass Black was destroyed/.test(dest) && /Orison/.test(dest), dest);
}

{
  assert.strictEqual(text({ type: "hud", kind: "hangar", action: "queued", location: "PortOlisar" }), "You joined the hangar queue at Port Olisar");
  assert.strictEqual(text({ type: "hud", kind: "hangar", action: "queued" }, {}), "You joined the hangar queue");
  assert.strictEqual(text({ type: "hud", kind: "armistice" }, {}), "You entered an armistice zone");
  assert.strictEqual(text({ type: "hud", kind: "monitored", action: "leave" }, {}), "You left monitored space");
  assert.strictEqual(text({ type: "hud", kind: "jurisdiction", location: "Crusader" }), "You entered Crusader");
  assert.strictEqual(text({ type: "hud", kind: "restricted", action: "leave" }, {}), "You left a restricted area");
  assert.strictEqual(text({ type: "hud", kind: "crime", text: "Crime Committed: Trespass" }, {}), "Crime notice: Trespass");
}

{
  assert.strictEqual(text({ type: "mission", action: "shared", title: "Bounty: SynthBandit" }), "Mission shared: Bounty: SynthBandit");
  assert.strictEqual(text({ type: "mission", action: "ended", title: "Bounty: SynthBandit" }), "Mission ended: Bounty: SynthBandit");
  assert.strictEqual(text({ type: "mission" }), null);
  assert.strictEqual(text({ type: "mission-member", action: "join", handle: "SynthHoot" }), "SynthHoot joined a shared mission");
  assert.strictEqual(text({ type: "mission-member", action: "leave", handle: "SynthHoot" }), "SynthHoot left a shared mission");
}

{
  assert.strictEqual(text({ type: "shard", shardId: "pub_use1b_1" }), "Joined server pub_use1b_1");
  assert.strictEqual(text({ type: "shard", clear: true }), "New game session");
  assert.strictEqual(text({ type: "disconnect", handle: "SynthPilotA" }), "You disconnected");
}

{
  const unk = NM.mapEvent({ type: "weird-new-kind", handle: "SynthPat", location: "Lorville" }, ctx);
  assert.ok(unk && /SynthPat/.test(unk.text) && /Lorville/.test(unk.text), unk && unk.text);
  assert.ok(!/unknown/i.test(unk.text));
}

{
  const ev = {
    type: "stow",
    entityId: "900000000001",
    shardId: "pub_use1b_1",
    ts: Date.now(),
    _narrative: { className: "DRAK_Cutlass_Black", handle: "SynthPilotA", location: "PortOlisar" },
  };
  const uploaded = IntelStream.normalizeOne(ev);
  assert.ok(uploaded, "stow still uploads");
  assert.strictEqual(uploaded.ship_class, "", "display hints do not add ship_class");
  assert.strictEqual(uploaded.handle, "", "display hints do not add handle");
  assert.strictEqual(uploaded.location, "", "display hints do not add location");
  assert.strictEqual(uploaded.ship_id, "900000000001");
  const local = NM.mapEvent(ev, { localHandle: "SynthPilotA" });
  assert.strictEqual(local.text, "You stowed a Drake Cutlass Black at Port Olisar");
}

{
  const uploaded = IntelStream.normalizeOne({
    type: "associate",
    handle: "SynthHoot",
    entityId: "900000000002",
    shipClass: "ANVL_Arrow",
    className: "ANVL_Arrow",
    shardId: "pub_use1b_1",
    ts: Date.now(),
    source: "gamelog",
  });
  assert.ok(uploaded);
  assert.strictEqual(uploaded.event_kind, "associate");
  assert.strictEqual(uploaded.handle, "SynthHoot");
  assert.strictEqual(uploaded.ship_id, "900000000002");
  assert.strictEqual(uploaded.ship_class, "ANVL_Arrow", "existing ship_class field is filled when the linker knew the hull");
  const received = IntelStream.toContactEvents([{
    sender_handle: "SynthPilotA",
    sender_org: "SYNTHNITE",
    event: uploaded,
  }]);
  assert.strictEqual(received[0].senderHandle, "SynthPilotA");
  assert.strictEqual(received[0].className, "ANVL_Arrow");
  assert.strictEqual(
    NM.mapEvent(received[0], { localHandle: "SynthRook" }).text,
    "SynthPilotA linked SynthHoot to an Anvil Arrow",
  );
}

{
  const parseCtx = LogParse.createParseContext();
  LogParse.parseLine("<2026-10-24T12:00:00.000Z> DRAK_Cutlass_Black_900000000204[900000000204]", parseCtx);
  const stowed = LogParse.parseLine("<2026-10-24T12:00:05.000Z> stow current vehicle [900000000204]", parseCtx);
  const stow = stowed.find((e) => e.type === "stow");
  assert.ok(stow, "stow parses");
  assert.ok(!stow.className && !stow.shipClass, "parser does not copy class onto the uploaded stow event");
  assert.ok(stow._narrative && stow._narrative.className === "DRAK_Cutlass_Black", JSON.stringify(stow._narrative));
  const uploaded = IntelStream.normalizeOne({ ...stow, shardId: "pub_use1b_1", ts: Date.now() });
  assert.strictEqual(uploaded.ship_class, "");
}

console.log("narrative template tests passed");
console.log("# done test_narrative_templates.js");
