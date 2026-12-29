// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
// Cross-view filter (ticket 1408 / issue 25): synthetic fixtures only.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const V = require("../src/renderer/contact-views");
const { group, rule } = V;

const P = "SynthPilotA",
  Q = "SynthPilotB",
  C = "SynthPilotC";
const rows = [
  { id: V.key(false, P), kind: "Player", identity: P, party: true, rep: 80, org: "SYNTHORG" },
  { id: V.key(false, Q), kind: "Player", identity: Q, party: false, rep: 80, org: "SYNTHORG" },
  { id: V.key(false, C), kind: "Player", identity: C, party: true, rep: 10, org: "SYNTHORG" },
];
const ids = (list) => list.map((r) => r.id);

// A view: party members. B view: low reputation.
const partyView = { ...V.baseView("party", "Party", group("all", rule()), ["org"], false, "players") };
const lowRepView = {
  ...V.baseView("lowrep", "Low rep", group("all", rule("rep", "lt", "30")), ["rep"], false, "players"),
};
const withCross = (v, crossView) => ({ ...v, crossView });
const lib = (views) => V.withRowLists(views, rows);
const sel = (v, views) => ids(V.selectIn(v, rows, lib(views)));

// ─── normalize: valid kept, malformed defaults to off, rest unchanged ───

const bare = V.normalize({
  views: [
    { ...partyView, id: "x", name: "X" },
    { ...lowRepView, id: "y", name: "Y" },
  ],
});
assert.deepEqual(bare.views.map((v) => v.crossView), [
  { mode: "off", target: "" },
  { mode: "off", target: "" },
]);
const kept = V.normalize({
  views: [
    { ...partyView, id: "x", name: "X", crossView: { mode: "in", target: "y" } },
    { ...lowRepView, id: "y", name: "Y", crossView: { mode: "notIn", target: "*" } },
  ],
});
assert.deepEqual(kept.views[0].crossView, { mode: "in", target: "y" });
assert.deepEqual(kept.views[1].crossView, { mode: "notIn", target: "*" });
for (const junk of [
  { mode: "bogus", target: "y" },
  { mode: "in", target: {} },
  "in",
  null,
  { mode: "in" },
]) {
  const out = V.normalize({ views: [{ ...partyView, id: "x", name: "X", crossView: junk }] });
  assert.deepEqual(out.views[0].crossView, { mode: "off", target: "" }, "junk crossView defaults to off");
}
// Existing normalize output is otherwise unchanged.
assert.deepEqual(
  V.normalize({ views: [{ ...bare.views[0], crossView: undefined }] }).views[0],
  bare.views[0],
);
// normalize never rejects a whole view because of crossView.
assert.equal(V.normalize({ views: [{ ...partyView, id: "x", name: "X", crossView: { mode: 7 } }] }).views[0].id, "x");
// applyPatch round-trip keeps a valid crossView.
const patched = V.applyPatch(bare, {
  views: bare.views.map((v) => (v.id === "x" ? { ...v, crossView: { mode: "in", target: "y" } } : v)),
});
assert.deepEqual(patched.views[0].crossView, { mode: "in", target: "y" });

// ─── include + single target ───

assert.deepEqual(sel(withCross(partyView, { mode: "in", target: "lowrep" }), [partyView, lowRepView]), [
  V.key(false, C),
]);
assert.deepEqual(sel(withCross(lowRepView, { mode: "in", target: "party" }), [partyView, lowRepView]), [
  V.key(false, C),
]);

// ─── exclude + single target ───

// party minus low-rep keeps only A: base party = {A, C}, lowrep = {C}.
assert.deepEqual(sel(withCross(partyView, { mode: "notIn", target: "lowrep" }), [partyView, lowRepView]), [
  V.key(false, P),
], "party minus low-rep keeps A only");

// ─── include + all other views; exclude + all other views ───

// Add a third view so "*" has something to union.
const orgView = {
  ...V.baseView("orgs", "Orgs", group("all", rule("org", "eq", "SYNTHORG")), ["org"], false, "players"),
};
// C is in party and orgs -> "in *" for lowrep keeps rows in party or orgs.
assert.deepEqual(sel(withCross(lowRepView, { mode: "in", target: "*" }), [partyView, lowRepView, orgView]), [
  V.key(false, C),
]);
// notIn * for party: party rows that are in no other view. orgs covers
// everyone and lowrep covers C, so no party row survives.
assert.deepEqual(sel(withCross(partyView, { mode: "notIn", target: "*" }), [partyView, lowRepView, orgView]), []);
// Without orgs in the library, lowrep only covers C: A (party, not in
// lowrep) survives the notIn * rule.
assert.deepEqual(sel(withCross(partyView, { mode: "notIn", target: "*" }), [partyView, lowRepView]), [
  V.key(false, P),
]);

// ─── combined with own filters and scope (AND) ───

// party view already filters on party; add an org filter so the AND holds.
const strictParty = {
  ...V.baseView("party2", "Party strict", group("all", rule(), rule("org", "eq", "SYNTHORG")), ["org"], false, "players"),
};
assert.deepEqual(sel(withCross(strictParty, { mode: "in", target: "lowrep" }), [strictParty, lowRepView]), [
  V.key(false, C),
]);
// scope: a ships-only view never matches players even if the cross set holds.
const shipsView = { ...V.baseView("shipsx", "Ships x", group(), ["hull"], false, "ships") };
assert.deepEqual(sel(withCross(shipsView, { mode: "in", target: "party" }), [shipsView, partyView]), []);

// ─── cycle safety: A -> B and B -> A, results order-independent ───

const a = { ...V.baseView("va", "A", group("all", rule("rep", "gte", "10")), ["rep"], false, "players") };
const b = { ...V.baseView("vb", "B", group("all", rule("rep", "lt", "80")), ["rep"], false, "players") };
const ab = withCross({ ...a, crossView: { mode: "in", target: "vb" } }, undefined);
const ba = withCross({ ...b, crossView: { mode: "in", target: "va" } }, undefined);
const forward = [sel(ab, [ab, ba]), sel(ba, [ab, ba])];
const reversed = [sel(ab, [ba, ab]), sel(ba, [ba, ab])];
assert.deepEqual(forward, reversed, "mutual reference is order-independent");
assert.deepEqual(forward[0], [V.key(false, C), V.key(false, Q), V.key(false, P)].sort(), "A in B keeps the rows B lists");
assert.deepEqual(forward[1], [V.key(false, C)], "B in A keeps the row A lists that B also lists");

// ─── two and three views each with all other views ───

const star2 = [
  withCross({ ...a, crossView: { mode: "in", target: "*" } }, undefined),
  withCross({ ...b, crossView: { mode: "in", target: "*" } }, undefined),
];
const star3 = [
  withCross({ ...a, crossView: { mode: "notIn", target: "*" } }, undefined),
  withCross({ ...b, crossView: { mode: "in", target: "*" } }, undefined),
  withCross({ ...strictParty, crossView: { mode: "notIn", target: "*" } }, undefined),
];
for (const set of [star2, star3]) {
  const fwd = set.map((v) => sel(v, set));
  const rev = set.map((v) => sel(v, [...set].reverse()));
  assert.deepEqual(fwd, rev, "star references are order-independent");
}

// ─── deleted target and self-target: rule inactive, no throw ───

assert.deepEqual(
  sel(withCross(partyView, { mode: "in", target: "ghost" }), [partyView]),
  ids(V.select(partyView, rows)),
  "deleted target leaves the view unchanged",
);
assert.deepEqual(
  sel(withCross(partyView, { mode: "in", target: partyView.id }), [partyView]),
  ids(V.select(partyView, rows)),
  "self-target leaves the view unchanged",
);
assert.deepEqual(
  sel(withCross(partyView, { mode: "notIn", target: "*" }), [partyView]),
  ids(V.select(partyView, rows)),
  "star with no other views leaves the view unchanged",
);

// ─── renamed target: still matches by id ───

const renamed = V.normalize({
  views: [
    { ...partyView, id: "x", name: "X renamed", crossView: { mode: "in", target: "y" } },
    { ...lowRepView, id: "y", name: "Y" },
  ],
}).views;
assert.equal(renamed[0].crossView.target, "y");
assert.deepEqual(sel(renamed[0], renamed), [V.key(false, C)]);

// ─── case-insensitive player matching via row.id ───

const mixed = [
  { id: V.key(false, "SynthPilotA"), kind: "Player", identity: "SynthPilotA", party: true },
  { id: V.key(false, "synthpilota"), kind: "Player", identity: "synthpilota", party: false },
];
const cap = [
  { ...V.baseView("cap", "Caps", group("all", rule("party")), ["party"], false, "players") },
  { ...V.baseView("nocap", "No caps", group("all", rule("party", "neq", "yes")), ["party"], false, "players") },
];
assert.deepEqual(
  sel(withCross(cap[0], { mode: "in", target: "nocap" }), cap).map((id) => mixed.find((r) => r.id === id).identity),
  [],
  "ids are already normalized by key(); same handle is one row",
);
assert.equal(V.key(false, "SynthPilotA"), V.key(false, "synthpilota"), "case-insensitive contact key");

// ─── copyView never self-targets (mirror of contact-workspace copyView) ───

const source = { ...partyView, crossView: { mode: "in", target: partyView.id } };
const copied = {
  ...source,
  id: "view-copy",
  crossView:
    source.crossView && source.crossView.target !== source.id
      ? { ...source.crossView }
      : { mode: "off", target: "" },
};
assert.deepEqual(copied.crossView, { mode: "off", target: "" }, "duplicate of a self-target stays off");
const copied2 = {
  ...source,
  id: "view-copy2",
  crossView: source.crossView.target !== source.id ? { ...source.crossView } : { mode: "off", target: "" },
};
const healthy = { ...partyView, crossView: { mode: "in", target: "lowrep" } };
const copied3 = {
  ...healthy,
  id: "view-copy3",
  crossView: healthy.crossView.target !== healthy.id ? { ...healthy.crossView } : { mode: "off", target: "" },
};
assert.deepEqual(copied3.crossView, { mode: "in", target: "lowrep" }, "healthy target is copied");

// ─── existing views without the field behave exactly as on main ───

for (const v of [partyView, lowRepView, orgView]) {
  assert.deepEqual(sel(v, [partyView, lowRepView, orgView]), ids(V.select(v, rows)));
}

// ─── call-site wiring: rails, label filter and the workspace editor ───

const root = path.join(__dirname, "..");
const viewsJs = fs.readFileSync(path.join(root, "src/renderer/contact-views.js"), "utf8");
const flightJs = fs.readFileSync(path.join(root, "src/renderer/flight-views.js"), "utf8");
const workspaceJs = fs.readFileSync(path.join(root, "src/renderer/contact-workspace.js"), "utf8");
assert.ok(flightJs.includes("V.selectIn(v, rows, views)"), "HUD rails use the cross-view select");
assert.ok(flightJs.includes("V.withRowLists(cfg.views, rows)"), "rails attach the row list once");
assert.ok(flightJs.includes("V.includeIn(filter, row, filterViews)"), "name-tag filter uses includeIn");
assert.ok(workspaceJs.includes("V.selectIn(v, rows, V.withRowLists(library, rows))"), "workspace rowsFor is cross-view");
assert.ok(workspaceJs.includes("Players in other views"), "editor shows the cross-view control");
assert.ok(workspaceJs.includes("Referenced view no longer exists."), "editor notes an inactive target");
assert.ok(viewsJs.includes('Object.hasOwn({ off: 0, in: 0, notIn: 0 }'), "normalizeCrossView has an own-key guard");

// ─── behavioral flight-views check through the real rails path ───

const windowStub = { ContactViews: V, ContactModel: require("../src/renderer/contact-model") };
require("node:vm").runInNewContext(flightJs, { window: windowStub });
const flight = windowStub.FlightViews;
const railsCfg = {
  ...lib([withCross(partyView, { mode: "in", target: "lowrep" }), lowRepView]),
  main: false,
  views: [
    { ...withCross(partyView, { mode: "in", target: "lowrep" }), show: true, side: "right" },
    { ...lowRepView, show: true, side: "right" },
  ],
};
const railHtml = flight.secondary({ cfg: railsCfg, rows }, "right");
assert.ok(railHtml.includes("Low rep"), "plain rail still renders");
assert.ok(!railHtml.includes(P), "cross-view include drops non-matching players from the rail");

console.log("# done test_cross_view_filter.js");
