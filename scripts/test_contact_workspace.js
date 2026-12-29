// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
const assert = require("node:assert/strict");
const os = require("node:os"),
  fs = require("node:fs"),
  path = require("node:path");
const V = require("../src/renderer/contact-views");
const { createContactBook } = require("../src/main/contacts");
const parser = require("../src/renderer/log-parse");
const cfg = V.defaults();
const now = Date.now();
const P = "SynthPilotA",
  Q = "SynthPilotB",
  A = "900000000204",
  B = "900000010204";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-contacts-"));
try {
  const open = () => createContactBook({ userData: dir, persistDebounceMs: 0 });
  let b = open();
  b.ingest([A, B].map((entityId) => ({ type: "ship", className: "ANVL_Hurricane", entityId, ts: now })));
  for (const [p, s, initiator] of [
    [P, A, "player"],
    [Q, A, "ship"],
    [P, B, "player"],
  ])
    assert.ok(b.associate(p, s, false, { initiator }));
  b = open();
  assert.deepEqual(new Set(b.associatedShips(P)), new Set([A, B]));
  assert.deepEqual(new Set(b.associatedHandles(A)), new Set([P, Q]));
  assert.deepEqual(b.associatedHandles(B), [P]);
  const roster = (t) => V.roster(b.list(0, t), cfg, t);
  const find = (id, t = now) => roster(t).find((r) => r.hull === id || r.identity === id);
  assert.equal(find(A).pilot, undefined);
  assert.equal(find(A).nLinks, 2);
  assert.deepEqual(find(A).origin, ["Manual"]);
  assert.notEqual(find(A).identity, find(B).identity, "identical suffixes disambiguated");
  assert.ok(b.unmapHandleFromShip(P, A));
  assert.deepEqual(b.associatedShips(P), [B]);
  assert.deepEqual(b.associatedHandles(A), [Q]);
  b.ingest([{ type: "local", handle: P, ts: now }]);
  const control = parser.parseLineNative(
    "Local client node [8123456789] taking control token for 'ANVL_Hurricane' [" + A + "]",
  );
  b.ingest(control.map((ev) => ({ ...ev, ts: now })));
  assert.equal(find(A).pilot, P);
  assert.equal(find(A).history.length, 1, "vehicle-control echo never adds a second event");
  assert.deepEqual(b.associatedHandles(A), [Q], "pilot and saved links independent");
  assert.equal(V.sections(roster(now), "combined")[0][1].length, 3);
  assert.equal(V.sections(roster(now), "split").length, 2);
  assert.equal(V.sections(roster(now), "players")[0][1].length, 2);
  assert.equal(V.sections(roster(now), "ships")[0][1].length, 2);
  b.ingest([{ type: "ship", entityId: A, ts: now + 50000 }]);
  assert.equal(find(A, now + 50000).controlAge, 50);
  assert.equal(find(A, now + 120000).pilot, undefined);
  const pilot = (handle, shipId, action, offset, extra = {}) =>
    b.ingest([{ type: "pilot", handle, shipId, action, ts: now + offset, ...extra }]);
  pilot(P, B, "enter", 51000);
  assert.equal(find(A, now + 51000).pilot, undefined);
  assert.equal(find(B, now + 51000).pilot, P);
  pilot(Q, B, "enter", 52000);
  pilot(P, B, "leave", 53000);
  pilot(P, B, "enter", 50000);
  assert.equal(find(B, now + 54000).pilot, Q, "old messages cannot evict a replacement pilot");
  assert.equal(find(P, now + 54000).ship, undefined);
  pilot(Q, B, "leave", 56000);
  for (const extra of [
    { archive: true },
    { history: true },
    { via: "ship-channel" },
    { senderHandle: Q, source: "intel-stream" },
  ])
    pilot(P, B, "enter", 57000, extra);
  assert.equal(find(B, now + 60000).pilot, undefined);
  pilot(P, A, "enter", 62000);
  b.ingest([{ type: "shard", clear: true, via: "session-start", ts: now + 63000 }]);
  assert.equal(find(A, now + 64000).history.length, 0);
  assert.deepEqual(b.associatedShips(P), [B]);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
const { group, rule } = V;
const v = V.baseView(
  "escort",
  "Escort",
  group(
    "all",
    rule("org", "one", "WKS, TEST"),
    group("any", rule("party"), rule("tags", "every", "Watch, Lead")),
    rule("rep", "lt", "30"),
  ),
  ["org", "tags"],
  true,
);
const rows = V.roster(
  [
    { handle: P, main_org: "WKS", party: true },
    { handle: Q, main_org: "wks", tags: ["watch", "LEAD"], reputation: 0 },
    { handle: "SynthPilotC", main_org: "TEST", party: true, reputation: 30 },
  ],
  cfg,
  now,
);
assert.deepEqual(
  V.select(v, rows).map((r) => r.identity),
  [Q],
  "missing reputation never counts as zero",
);
assert.deepEqual(
  V.select({ ...v, filters: group("all", rule("rep", "unknown")) }, rows).map((r) => r.identity),
  [P],
);
assert.deepEqual(V.normalize({ views: [v] }).views, [{ ...v, crossView: { mode: "off", target: "" } }]);
assert.equal(V.normalize({ views: [v, v], labelFilter: "escort" }).views.length, 1);
assert.equal(
  V.normalize({ views: [{ ...v, filters: group("any", rule("rep", "lt", "invalid")) }] }).views[0].id,
  "party",
);
assert.equal(
  V.normalize({ views: [{ ...v, filters: group("all", ...Array(65).fill(rule())) }] }).views[0].id,
  "party",
);
assert.equal(V.normalize({ labelFilter: "missing" }).labelFilter, "");
assert.equal(V.escaped('<img src=x onerror="bad">'), "&lt;img src=x onerror=&quot;bad&quot;&gt;");
const window = { ContactViews: V, ContactModel: require("../src/renderer/contact-model") };
require("node:vm").runInNewContext(
  fs.readFileSync(path.join(__dirname, "../src/renderer/flight-views.js"), "utf8"),
  { window },
);
const flight = window.FlightViews;
const host = { width: 600, height: 400 };
const point = { x: 550, y: 150, w: 45, h: 18 };
const options = { anchor: "right", gapPx: 5 };
const placed = flight.place(point, 100, 20, options, host, [point]);
assert.ok(placed.x + placed.w < point.x, "fallback near right edge");
assert.equal(flight.place(point, 100, 20, options, host, [{ x: 0, y: 0, w: 600, h: 400 }]), null);
assert.equal(flight.primary({ rows: [], cfg }), "");
const model = flight.projection({
  settings: { signedIn: false },
  contacts: [{ handle: P, lastSeenAt: now }],
  details: new Map([[P.toLowerCase(), { reputation: 44 }]]),
});
assert.equal(model.rows[0].rep, undefined, "logout clears HUD enrichment");
// Exercise the live paint path, including the gate on a saved view and
// clipping at the edge. Do not reproduce the game name in a label.
const layer = [];
const stage = {
  querySelectorAll: () => [],
  append(node) {
    layer.push(node);
  },
};
window.document = {
  createElement: () => ({
    style: {},
    children: [],
    offsetWidth: 100,
    offsetHeight: 20,
    append(child) {
      this.children.push(child);
    },
  }),
};
const viewModel = {
  cfg: { ...cfg, labelFilter: "party" },
  byId: new Map([[V.key(false, P), { kind: "Player", party: true, rank: "Lead" }]]),
};
const labelsState = {
  attached: true,
  settings: { hudEnabled: true, signedIn: true, scannerEnabled: true },
  overlayConfig: {
    nameReader: { enabled: true, types: { target: { ...options, enabled: true, fields: ["rank", "mainOrg"] } } },
  },
  tags: {
    tags: [
      { type: "target", x: 0.8, y: 0.5, w: 0.1, h: 0.02, handle: P, info: [{ field: "mainOrg", text: "TEST" }] },
    ],
  },
};
flight.labels(stage, labelsState, viewModel, host);
assert.deepEqual(
  layer[0].children.map((n) => n.textContent),
  ["Lead", "TEST"],
);
viewModel.byId.get(V.key(false, P)).party = false;
flight.labels(stage, labelsState, viewModel, host);
viewModel.cfg.labelFilter = "";
flight.labels(stage, { ...labelsState, attached: false }, viewModel, host);
flight.labels(stage, { ...labelsState, detectedAt: now - 9000 }, viewModel, host);
labelsState.settings.signedIn = false;
flight.labels(stage, labelsState, viewModel, host);
assert.equal(layer.length, 1, "excluded, detached, stale and signed-out labels stay hidden");
console.log("# done test_contact_workspace.js");
