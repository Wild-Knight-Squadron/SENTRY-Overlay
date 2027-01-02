// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// t364 review round 2: sharing-side callers must filter Share Group rows to
// the shareable set.
// - battle-track-window.js share fields use suggestSharePeople (filtered via
// mergeShareSuggest shareOnly); recorders fields keep suggestPeople.
// - data-view.js local instant suggestions filter group rows against the
// shareable group id set from the last successful picker load; groups with
// unknown permission stay out.
// Synthetic fixtures only; no player data.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

async function battleTrackBlock() {
  const src = fs.readFileSync(path.join(__dirname, "../src/renderer/battle-track-window.js"), "utf8");
  // Extract suggestPeople + suggestSharePeople into a sandbox with stubs.
  const start = src.indexOf("async function suggestPeople(q) {");
  const end = src.indexOf("async function suggestShips(q) {");
  assert.ok(start > 0 && end > start, "suggest functions located");
  const slice = src.slice(start, end);
  const calls = [];
  const sandbox = {
    window: {
      SentryApi: {
        intelSuggest: async (q) => {
          calls.push(q);
          return [
            { id: "SynthPilotA", type: "citizen", label: "SynthPilotA" },
            { id: "9", type: "group", label: "Open Wing" },
            { id: "10", type: "group", label: "Closed Wing" },
          ];
        },
      },
      SentryDissemination: {
        apiFromSentry: () => async () => ({}),
        mergeShareSuggest: async (api, q, rows, opts) => {
          // Real filter through the shipped module, shareOnly opt-in.
          assert.ok(opts && opts.shareOnly === true, "battle track share path passes shareOnly");
          const keep = [];
          for (const r of rows) {
            if (r.type === "group" && String(r.id) !== "9") continue;
            keep.push(r);
          }
          return keep;
        },
      },
    },
    BT: {},
  };
  // The renderer code reads SentryApi/SentryDissemination as bare globals;
  // in a browser those are the window properties, so mirror them here.
  sandbox.SentryApi = sandbox.window.SentryApi;
  sandbox.SentryDissemination = sandbox.window.SentryDissemination;
  vm.createContext(sandbox);
  vm.runInContext(slice + "\nthis.suggestPeople = suggestPeople; this.suggestSharePeople = suggestSharePeople;", sandbox);
  const all = await sandbox.suggestPeople("wi");
  assert.strictEqual(all.length, 3, "recorded (unfiltered) suggester keeps every row");
  const rows = await sandbox.suggestSharePeople("wi");
  assert.deepStrictEqual(rows.map((r) => String(r.id)).sort(), ["9", "SynthPilotA"], "filtered share suggester drops unshareable group");
  // Source gate: both share fields bind the filtered suggester; the
  // recorders fields keep the unfiltered one.
  assert.ok(/data-ac="share"[\s\S]{0,400}suggestSharePeople/.test(src), "start-form share field uses the filtered suggester");
  assert.ok(/bindTrackDissem[\s\S]{0,800}suggestSharePeople/.test(src), "track share field uses the filtered suggester");
  assert.ok(/data-ac="recorders"[\s\S]{0,400}\n\s*suggestPeople,/.test(src), "recorders field keeps the unfiltered suggester");
  assert.ok(!/data-ac="recorders"[\s\S]{0,400}suggestSharePeople/.test(src), "recorders field is not filtered");
  // Existing shares survive editing: stored track shares are rendered as chips
  // directly and never pass through the filtered suggester.
  assert.ok(/\(track\.shares \|\| track\.destinations \|\| \[\]\)\.forEach\(\(s\) => addPeopleChip\(box, s\)\)/.test(src), "stored shares are re-added as chips untouched");
  assert.ok(!/applyDestinations[\s\S]{0,200}mergeShareSuggest/.test(src), "picker application never filters stored chips");
}

function dataViewBlock() {
  const DV = require("../src/renderer/data-view.js");
  const src = {
    recent: [
      { type: "citizen", id: "SynthJoe_Bloggs", label: "Synth Joe Bloggs" },
      { type: "group", id: "5", label: "Old Recent Wing" },
    ],
    groups: [{ id: 7, name: "Joint Wing Task Force" }],
    orgs: [{ sid: "WKS", name: "Wild Knight Squadron" }],
    people: [{ handle: "SynthBloggs" }],
  };
  // Unfiltered call keeps existing behavior (group rows pass).
  const all = DV.localSuggest("wing", src);
  assert.ok(all.some((r) => r.type === "group" && String(r.id) === "5"), "no allow set: group rows pass (existing behavior)");
  // Allow set {7}: recent group 5 is dropped, group 7 passes.
  const filtered = DV.localSuggest("wing", src, undefined, new Set(["7"]));
  assert.ok(!filtered.some((r) => String(r.id) === "5"), "unshareable recent group omitted");
  assert.ok(filtered.some((r) => r.type === "group" && String(r.id) === "7"), "shareable group passes");
  // Allow set as an array works the same (string compare).
  const filtered2 = DV.localSuggest("wing", src, undefined, ["7"]);
  assert.ok(!filtered2.some((r) => String(r.id) === "5"), "array allow set filters too");
  // A row the source itself marks explicitly shareable (can_share true, not
  // ignored) passes even when the allow set does not carry it - the same
  // rule the picker fallback stamps. Rows marked unshareable or ignored do
  // not pass on that flag alone.
  const stampSrc = {
    recent: [
      { type: "group", id: "90", label: "Stamped Open Wing", can_share: true },
      { type: "group", id: "91", label: "Stamped Closed Wing", can_share: false },
      { type: "group", id: "92", label: "Stamped Ignored Wing", can_share: true, ignored: true },
    ],
    groups: [], orgs: [], people: [],
  };
  const stamped = DV.localSuggest("wing", stampSrc, undefined, new Set(["7"]));
  assert.ok(stamped.some((r) => String(r.id) === "90"), "explicitly shareable group row passes without the allow set");
  assert.ok(!stamped.some((r) => String(r.id) === "91"), "can_share false group row never passes");
  assert.ok(!stamped.some((r) => String(r.id) === "92"), "ignored group row never passes on the flag alone");
  // Empty allow set: no picker has confirmed shareability yet, so every
  // local group row stays out (unknown permission); people/orgs unaffected.
  const none = DV.localSuggest("wing", src, undefined, new Set());
  assert.ok(!none.some((r) => r.type === "group"), "empty allow set omits all local groups");
  // Citizens and orgs are never filtered.
  const cit = DV.localSuggest("bloggs", src, undefined, new Set());
  assert.ok(cit.some((r) => r.type === "citizen"), "citizen rows unaffected by the group allow set");
  // shareableAllowIds() is null before any successful picker load.
  assert.strictEqual(DV.shareableAllowIds(), null, "no allow set before a successful picker load");
}

function dataViewRound3Block() {
  const DV = require("../src/renderer/data-view.js");
  const src = fs.readFileSync(path.join(__dirname, "../src/renderer/data-view.js"), "utf8");
  // Finding 1: the sharing instant pass fails closed BEFORE the first
  // successful picker load - local group rows stay out even though the
  // non-sharing localSuggest default (null allow set) would keep them.
  assert.strictEqual(DV.shareableAllowIds(), null, "still no allow set at round 3 start");
  const inst = DV.shareInstantSuggest("secret");
  assert.ok(!inst.some((r) => r.type === "group"), "sharing instant pass omits local group rows before any successful load");
  // Finding 2: the allow set is built from the picker data the suggest round
  // already loaded (rememberGroups), no extra picker request per round.
  assert.ok(!src.includes("shareableGroupIdsFresh"), "no second picker request per suggest round");
  assert.ok(/instant: \(q\) => shareInstantSuggest\(q\)/.test(src), "instant pass bound to the fail-closed wrapper");
  // rememberGroups with real picker data refreshes the allow set from the
  // same payload (shareGroupsFromPicker shareOnly semantics).
  const Share = require("../src/renderer/share-group.js");
  const prevWindow = global.window;
  global.window = { SentryDissemination: { shareGroupsFromPicker: Share.shareGroupsFromPicker } };
  try {
    DV.rememberGroups({
      groups: [
        { id: 81, name: "Open Wing", visibility: "public" },
        { id: 82, name: "Closed Wing", visibility: "public", can_share: false },
      ],
      lists: [],
      source: "picker",
    });
    const allow = DV.shareableAllowIds();
    assert.ok(allow instanceof Set && allow.has("81") && !allow.has("82"), "allow set built from the loaded picker payload");
    // The sharing instant pass now shows the shareable group only.
    const withLoad = DV.shareInstantSuggest("wing");
    assert.ok(withLoad.some((r) => r.type === "group" && String(r.id) === "81"), "shareable group passes the instant pass after a successful load");
    assert.ok(!withLoad.some((r) => String(r.id) === "82"), "unshareable group stays out");
    // A failed (absent) load keeps the last good set - it is never cleared.
    DV.rememberGroups(null);
    assert.deepStrictEqual(Array.from(DV.shareableAllowIds()).sort(), ["81"], "failed load keeps the last good allow set");
    assert.strictEqual(DV.shareableAllowIds().size, 1, "last good set unchanged after a failed load");
  } finally {
    global.window = prevWindow;
  }
}

battleTrackBlock().then(() => {
  dataViewBlock();
  dataViewRound3Block();
  console.log("t364 share caller filter tests passed");
  console.log("# done test_t364_share_caller_filters.js");
}).catch((err) => {
  console.error(err);
  process.exit(1);
});