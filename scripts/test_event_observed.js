// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const NM = require("../src/renderer/narrative-map");
const { createNarrativeBuffer } = require("../src/main/narrative-buffer");
const SD = require("../src/main/settings-defaults");

const ctx = {
  localHandle: "SynthPilotA",
  ships: {
    "900000004821": {
      className: "ANVL_Arrow",
      classLabel: "Anvil Arrow",
      occupants: ["SynthHoot"],
      associated: ["SynthHoot"],
      location: "Crusader_OM-3",
    },
  },
  players: {
    synthhoot: { handle: "SynthHoot", shipClass: "ANVL_Arrow", shipId: "900000004821", location: "Crusader_OM-3" },
  },
};

function labels(row) {
  return NM.observedValues(row && row.observed);
}

{
  const row = NM.mapEvent({ type: "party", action: "in", handle: "SynthHoot", ts: 1 }, ctx);
  assert.deepStrictEqual(labels(row), ["SynthHoot"], "handle-only observed");
  assert.ok(row.observed.every((item) => item.kind === "player"));
}

{
  const row = NM.mapEvent({
    type: "ship-nearby", className: "ANVL_Arrow", entityId: "900000004821", location: "Crusader_OM-3", ts: 2,
  }, { localHandle: "SynthPilotA" });
  assert.deepStrictEqual(labels(row), ["Anvil Arrow-4821"], "ship plus last-4 GEID");
  assert.ok(!labels(row).some((v) => /-$/.test(v)), "no dangling dash");
}

{
  const row = NM.mapEvent({ type: "ship-nearby", className: "ANVL_Arrow", ts: 3 }, {});
  assert.deepStrictEqual(labels(row), ["Anvil Arrow"], "ship without GEID is name only");
  assert.ok(!/-/.test(labels(row)[0]), "no placeholder suffix");
}

{
  const row = NM.mapEvent({
    type: "associate", handle: "SynthHoot", entityId: "900000004821", className: "ANVL_Arrow", ts: 4,
  }, ctx);
  assert.deepStrictEqual(labels(row), ["SynthHoot", "Anvil Arrow-4821"], "player and ship are separate values");
  assert.strictEqual(row.observed.length, 2);
  assert.strictEqual(row.observed[0].kind, "player");
  assert.strictEqual(row.observed[1].kind, "ship");
  assert.ok(!labels(row).some((v) => /SynthHoot.*Anvil|Anvil.*SynthHoot/.test(v)), "not a merged string");
}

{
  const row = NM.mapEvent({ type: "shard", shardId: "pub_a", ts: 5 }, ctx);
  assert.ok(row, "server join still maps");
  assert.deepStrictEqual(labels(row), [], "neither handle nor ship is empty");
}

{
  const you = NM.mapEvent({ type: "stow", handle: "SynthPilotA", shipClass: "DRAK_Cutlass_Black", entityId: "900000000001", ts: 6 }, ctx);
  assert.ok(labels(you).includes("SynthPilotA"), "local subject uses the RSI handle, not You");
  assert.ok(labels(you).includes("Drake Cutlass Black-0001"), labels(you).join(","));
}

{
  assert.strictEqual(NM.geidTail("900000004821"), "4821");
  assert.strictEqual(NM.geidTail("21"), "", "short ids are not a suffix");
  assert.strictEqual(NM.geidTail(""), "");
  assert.strictEqual(NM.shipObservedLabel("Anvil Arrow", "900000004821"), "Anvil Arrow-4821");
  assert.strictEqual(NM.shipObservedLabel("Anvil Arrow", ""), "Anvil Arrow");
  assert.strictEqual(NM.shipObservedLabel("", "900000004821"), "");
  assert.ok(/^\d+$/.test("900000004821"), "GEID suffix uses last 4 even when the id is all digits");
}

{
  const rows = [
    {
      ts: 30, seq: 3, id: "n3", sourceLabel: "SynthPilotA", typeLabel: "Party join",
      observed: [{ kind: "player", key: "SynthHoot", label: "SynthHoot" }], text: "SynthHoot joined your party",
    },
    {
      ts: 20, seq: 2, id: "n2", sourceLabel: "SynthRook", typeLabel: "Association",
      observed: [
        { kind: "player", key: "SynthHoot", label: "SynthHoot" },
        { kind: "ship", key: "Anvil Arrow-4821", label: "Anvil Arrow-4821" },
      ], text: "SynthRook linked SynthHoot to an Anvil Arrow",
    },
    {
      ts: 10, seq: 1, id: "n1", sourceLabel: "SynthPilotA", typeLabel: "Ship",
      observed: [{ kind: "ship", key: "Drake Cutlass Black-0001", label: "Drake Cutlass Black-0001" }],
      text: "Drake Cutlass Black nearby",
    },
  ];

  assert.deepStrictEqual(NM.filterOptionsFromRows(rows), {
    source: ["SynthPilotA", "SynthRook"],
    type: ["Association", "Party join", "Ship"],
    observed: ["Anvil Arrow-4821", "Drake Cutlass Black-0001", "SynthHoot"],
  });

  assert.strictEqual(NM.rowMatchesFilters(rows[0], { source: [], type: [], observed: [] }), true);
  const andAcross = rows.filter((row) => NM.rowMatchesFilters(row, {
    source: ["SynthPilotA"], type: ["Party join"], observed: ["SynthHoot"],
  }));
  assert.deepStrictEqual(andAcross.map((r) => r.id), ["n3"], "AND across columns");

  const orWithin = rows.filter((row) => NM.rowMatchesFilters(row, {
    source: ["SynthPilotA", "SynthRook"], type: [], observed: [],
  }));
  assert.deepStrictEqual(orWithin.map((r) => r.id), ["n3", "n2", "n1"], "OR within a column keeps newest-first input order");

  const obsOr = rows.filter((row) => NM.rowMatchesFilters(row, {
    source: [], type: [], observed: ["SynthHoot", "Drake Cutlass Black-0001"],
  }));
  assert.deepStrictEqual(obsOr.map((r) => r.id), ["n3", "n2", "n1"], "OR within Observed matches either chip");

  const hiddenColStillFilters = rows.filter((row) => NM.rowMatchesFilters(row, {
    source: ["SynthRook"], type: [], observed: [],
  }));
  assert.deepStrictEqual(hiddenColStillFilters.map((r) => r.id), ["n2"], "filters do not depend on column visibility");

  const none = rows.filter((row) => NM.rowMatchesFilters(row, {
    source: ["Missing"], type: [], observed: [],
  }));
  assert.deepStrictEqual(none, []);
}

{
  const buf = createNarrativeBuffer({ cap: 20, dedupeMs: 0 });
  buf.push([
    NM.mapEvent({ type: "party", action: "in", handle: "SynthHoot", ts: 30 }, ctx),
    NM.mapEvent({ type: "associate", handle: "SynthHoot", entityId: "900000004821", className: "ANVL_Arrow", ts: 10, source: "intel-stream", senderHandle: "SynthRook" }, ctx),
    NM.mapEvent({ type: "ship-nearby", className: "DRAK_Cutlass_Black", entityId: "900000000001", ts: 20 }, ctx),
  ]);
  const listed = buf.list();
  assert.deepStrictEqual(listed.map((r) => r.ts), [30, 20, 10], "buffer stays newest-first");
  const filtered = listed.filter((row) => NM.rowMatchesFilters(row, {
    source: ["SynthPilotA"], type: [], observed: [],
  }));
  assert.ok(filtered.every((row, i) => i === 0 || filtered[i - 1].ts >= row.ts), "filter keeps newest-first");
  const link = listed.find((r) => r.typeLabel === "Association");
  assert.ok(link);
  assert.deepStrictEqual(labels(link), ["SynthHoot", "Anvil Arrow-4821"]);
  assert.strictEqual(link.sourceLabel, "SynthRook");
}

{
  assert.ok(!SD.eventLogColumnOn([], "observed"), "Observed is off by default");
  const cols = SD.normalizeEventLogColumns([{ id: "observed", enabled: true }]);
  assert.strictEqual(cols.find((c) => c.id === "observed").enabled, true);
  const filters = SD.normalizeEventLogColumnFilters({
    source: ["SynthPilotA"],
    type: ["Party join"],
    observed: ["Anvil Arrow-4821"],
  });
  assert.deepStrictEqual(filters.observed, ["Anvil Arrow-4821"]);
}

{
  const options = ["SynthPilotA", "SynthRookShare", "SynthKite", "Anvil Arrow-4821"];
  assert.deepStrictEqual(NM.filterOptionsByQuery(options, ""), options);
  assert.deepStrictEqual(NM.filterOptionsByQuery(options, "arrow"), ["Anvil Arrow-4821"], "case-insensitive substring");
  assert.deepStrictEqual(NM.filterOptionsByQuery(options, "pilota"), ["SynthPilotA"], "narrows as you type");
  assert.deepStrictEqual(NM.filterOptionsByQuery(options, "zzz"), []);
  assert.strictEqual(NM.eventsCountLabel(0), "0 events");
  assert.strictEqual(NM.eventsCountLabel(1), "1 event");
  assert.strictEqual(NM.eventsCountLabel(5), "5 events");
  assert.deepStrictEqual(NM.filterButtonLabel("Source", []), "Source");
  assert.deepStrictEqual(NM.filterButtonLabel("Source", ["SynthPilotA", "SynthRookShare"]), "Source (2)");
  assert.deepStrictEqual(NM.toggleFilterValue(["SynthPilotA"], "SynthRookShare"), ["SynthPilotA", "SynthRookShare"], "checkbox on");
  assert.deepStrictEqual(NM.toggleFilterValue(["SynthPilotA", "SynthRookShare"], "SynthPilotA"), ["SynthRookShare"], "checkbox off");
  assert.deepStrictEqual(NM.toggleFilterValue(["SynthPilotA"], ""), ["SynthPilotA"]);
  assert.deepStrictEqual(NM.clearColumnFilters(), { source: [], type: [], observed: [] });
  const menu = NM.filterMenuModel(options, ["SynthPilotA", "Gone"], "pi");
  assert.deepStrictEqual(menu, [{ label: "SynthPilotA", checked: true }]);
  const all = NM.filterMenuModel(["SynthPilotA", "SynthRookShare"], ["SynthRookShare"], "");
  assert.deepStrictEqual(all, [
    { label: "SynthPilotA", checked: false },
    { label: "SynthRookShare", checked: true },
  ]);
  const sample = [
    { sourceLabel: "SynthPilotA", typeLabel: "Party join", observed: [{ label: "SynthHoot" }] },
    { sourceLabel: "SynthRook", typeLabel: "Association", observed: [{ label: "SynthHoot" }] },
  ];
  const afterClear = sample.filter((row) => NM.rowMatchesFilters(row, NM.clearColumnFilters()));
  assert.strictEqual(afterClear.length, sample.length, "clear restores the full feed");
  assert.deepStrictEqual(NM.pruneSelectedToPresent(["SynthHoot", "SynthGone"], ["SynthHoot"]), ["SynthHoot"]);
  assert.deepStrictEqual(SD.pruneEventLogColumnFilters({
    source: ["SynthPilotA"],
    type: ["Party join"],
    observed: ["SynthHoot", "SynthGone"],
  }, { observed: ["SynthHoot"] }).observed, ["SynthHoot"]);
  assert.deepStrictEqual(SD.clearObservedFilters({
    source: ["SynthPilotA"],
    observed: ["SynthHoot", "Anvil Arrow-4821"],
  }).observed, []);
}

console.log("event observed/filter tests passed");
console.log("# done test_event_observed.js");
