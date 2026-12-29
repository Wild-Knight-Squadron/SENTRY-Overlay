// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// t1402 (GitHub ): ship links must never render as bare raw ids in the
// Contacts list or HUD preview, must be ordered by recency first, capped with
// a "+N" suffix, and must prune stale links (display-side only). Synthetic
// fixtures only (SynthPilotA / SynthPilotB / SYNTHORG).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const V = require("../src/renderer/contact-views");
const { createContactBook } = require("../src/main/contacts");

const cfg = V.defaults();
const now = Date.now();
const DAY = 24 * 60 * 60 * 1000;

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sentry-t1402-"));
}

// --- main process: associatedShipIds ordered most-recent first ---
// With no ship lastSeenAt data, ordering falls back to the link timestamp.
// Links created in the SAME millisecond (same link ts) must still order
// deterministically: the later link comes first, never sort stability or
// wall-clock timing.
{
  const dir = tmpDir();
  try {
    const book = createContactBook({ userData: dir, persistDebounceMs: 0 });
    book.ingest([{ type: "local", handle: "SynthPilotA", ts: 1 }]);
    // Link three ships at different times; later links must come first.
    book.associate("SynthPilotA", "111111111111", false);
    book.associate("SynthPilotA", "222222222222", false);
    book.associate("SynthPilotA", "333333333333", false);
    const row = book.list(0, now).find((r) => String(r.handle) === "SynthPilotA");
    assert.ok(row, "player row exists");
    const ids = (row.associatedShipIds || []).map(String);
    assert.deepEqual(ids, ["333333333333", "222222222222", "111111111111"], "links ordered by link ts desc");
    assert.strictEqual(String(row.associatedShipId), "333333333333", "associatedShipId is the most recent");
    // Linking/unlinking still behave as before. associatedShips returns the
    // stored link set (insertion order); unlinking removes just the one id.
    assert.ok(book.unmapHandleFromShip("SynthPilotA", "333333333333"), "unlink works");
    assert.deepEqual(new Set(book.associatedShips("SynthPilotA").map(String)), new Set(["222222222222", "111111111111"]), "unlink removes only that id");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// --- main process: equal timestamps are ordered deterministically ---
// Regression for the flaky same-millisecond case: when every link shares one
// timestamp, the ordering must always be reverse insertion order (later link
// first). Assert it across repeated list() calls and a second book built the
// same way, so the result never depends on timing.
{
  const dir = tmpDir();
  try {
    const linkIds = ["411111111111", "422222222222", "433333333333", "444444444444", "455555555555"];
    const buildOrdered = (book) => {
      book.ingest([{ type: "local", handle: "SynthPilotA", ts: 1 }]);
      for (const id of linkIds) book.associate("SynthPilotA", id, false);
      const row = book.list(0, now).find((r) => String(r.handle) === "SynthPilotA");
      assert.ok(row, "player row exists");
      return (row.associatedShipIds || []).map(String);
    };
    const book = createContactBook({ userData: dir, persistDebounceMs: 0 });
    const expected = [...linkIds].reverse();
    // Repeat enough to cover any same-millisecond tie the old code had.
    for (let i = 0; i < 25; i += 1) {
      assert.deepEqual(buildOrdered(book), expected, "equal link ts: later link first, every run");
    }
    // A second book linked the same way must give the identical order.
    const book2 = createContactBook({ userData: dir, persistDebounceMs: 0 });
    assert.deepEqual(buildOrdered(book2), expected, "equal link ts: order is stable across books");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// --- main process: ship lastSeenAt wins over the link timestamp ---
{
  const dir = tmpDir();
  try {
    const book = createContactBook({ userData: dir, persistDebounceMs: 0 });
    book.ingest([{ type: "local", handle: "SynthPilotA", ts: now }]);
    // Link OLD first, NEW second, but give OLD a much newer lastSeenAt.
    book.associate("SynthPilotA", "111111111111", false);
    book.associate("SynthPilotA", "222222222222", false);
    book.ingest([
      { type: "ship", entityId: "111111111111", className: "ANVL_Hurricane", ts: now + 9000 },
      { type: "ship", entityId: "222222222222", className: "Anvil_Cutter", ts: now + 1000 },
    ]);
    const row = book.list(0, now + 10000).find((r) => String(r.handle) === "SynthPilotA");
    assert.ok(row, "player row exists");
    const ids = (row.associatedShipIds || []).map(String);
    assert.deepEqual(ids, ["111111111111", "222222222222"], "ship lastSeenAt orders over link ts");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// --- renderer helper: shipLinks ordering, stale pruning, labels, cap + hidden ---
{
  // Build roster rows the way roster() does: player + ships, peers keyed.
  const input = [
    {
      kind: "player",
      handle: "SynthPilotA",
      lastSeenAt: now,
      timesSeen: 5,
      associatedShipIds: ["111111111111", "222222222222", "333333333333"],
    },
    { kind: "ship", entityId: "111111111111", shipClassLabel: "Anvil_Hurricane", lastSeenAt: now - 1000, timesSeen: 3 },
    { kind: "ship", entityId: "222222222222", shipClassLabel: "Anvil_Cutter", lastSeenAt: now - 8 * DAY, timesSeen: 1 },
    { kind: "ship", entityId: "333333333333", lastSeenAt: now - 2000, timesSeen: 1 }, // no class label
  ];
  const rows = V.roster(input, cfg, now);
  const pilot = rows.find((r) => r.kind === "Player");
  assert.ok(pilot, "pilot row exists");
  // Every label is human-readable; none is a bare "#<digits>".
  for (const label of pilot.mapped) {
    assert.ok(!/^#\d+$/.test(label), "mapped label is not a bare raw id: " + label);
  }
  // The stale ship (8 days) is pruned; only fresh links remain, capped at 2.
  assert.strictEqual(pilot.mapped.length, 2, "at most SHIP_LINK_MAX labels shown");
  assert.ok(pilot.mapped.some((l) => l.includes("Hurricane")), "fresh ship shows its readable identity");
  // nLinks still reflects all stored links (display pruning does not rewrite data).
  assert.strictEqual(pilot.nLinks, 3, "nLinks still reflects all stored links");
  // The detail list is uncapped but still readable and stale-pruned.
  assert.ok(pilot.mappedDetail.length <= 2, "detail drops the stale link too");
  for (const label of pilot.mappedDetail) {
    assert.ok(!/^#\d+$/.test(label), "detail label is not a bare raw id: " + label);
  }
}

// --- renderer helper: unknown hull falls back to a short neutral label ---
{
  const input = [
    {
      kind: "player",
      handle: "SynthPilotB",
      lastSeenAt: now,
      timesSeen: 1,
      associatedShipIds: ["999999999999"],
    },
    // No ship row for 999999999999: it is absent from the roster, so it has
    // no age signal and is kept with a neutral label, never a raw id.
  ];
  const rows = V.roster(input, cfg, now);
  const pilot = rows.find((r) => r.kind === "Player");
  assert.ok(pilot, "pilot row exists");
  assert.strictEqual(pilot.mapped.length, 1, "unknown-but-current link is kept");
  assert.ok(!/^#\d+$/.test(pilot.mapped[0]), "unknown hull is not a bare raw id");
  assert.ok(/^Unknown ship/.test(pilot.mapped[0]), "unknown hull gets the neutral label: " + pilot.mapped[0]);
}

// --- renderer helper: the detail list is uncapped (max 0 = unlimited) ---
// Regression for the capped-detail defect: opts.max 0 must mean "no cap", so
// the detail panel shows ALL non-stale readable labels while the row preview
// stays capped at SHIP_LINK_MAX with the hidden count.
{
  const ships = [];
  const ids = [];
  for (let i = 0; i < 5; i += 1) {
    const id = String(300000000000 + i);
    ids.push(id);
    ships.push({ kind: "ship", entityId: id, shipClassLabel: "Anvil_Cutter", lastSeenAt: now - i * 1000, timesSeen: 1 });
  }
  const rows = V.roster(
    [{ kind: "player", handle: "SynthPilotA", lastSeenAt: now, timesSeen: 5, associatedShipIds: ids }, ...ships],
    cfg,
    now,
  );
  const pilot = rows.find((r) => r.kind === "Player");
  assert.ok(pilot, "pilot row exists");
  // Row preview: capped at 2 with the hidden count.
  assert.strictEqual(pilot.mapped.length, 2, "row preview caps at 2 labels");
  assert.strictEqual(pilot.mappedHidden, 3, "row preview hides the 3 capped links");
  // Detail list: every non-stale link, no cap, no hidden count.
  assert.strictEqual(pilot.mappedDetail.length, 5, "detail list shows all non-stale links (uncapped)");
  for (const label of pilot.mappedDetail) {
    assert.ok(!/^#\d{10,}$/.test(label), "detail label is not a bare raw id: " + label);
  }
  // Stale links stay pruned from the detail list too.
  const staleIds = [...ids.slice(0, 3)];
  const mixedRows = V.roster(
    [
      {
        kind: "player",
        handle: "SynthPilotA",
        lastSeenAt: now,
        timesSeen: 5,
        associatedShipIds: [...staleIds, ...ids.slice(3)],
      },
      ...ships.map((s, i) => (i < 3 ? { ...s, lastSeenAt: now - 10 * DAY } : s)),
    ],
    cfg,
    now,
  );
  const mixedPilot = mixedRows.find((r) => r.kind === "Player");
  assert.strictEqual(mixedPilot.mappedDetail.length, 2, "detail list still prunes stale links");
}

// --- renderer: a player with 30 historical links shows <=2 labels + "+28" ---
// Exercises the real rail() and preview-row markup through flight-views.
{
  const ships = [];
  const ids = [];
  for (let i = 0; i < 30; i += 1) {
    const id = String(100000000000 + i);
    ids.push(id);
    // Half stale (older than 7 days), half fresh, so some are pruned.
    ships.push({
      kind: "ship",
      entityId: id,
      shipClassLabel: i % 2 === 0 ? "Anvil_Hurricane" : "Anvil_Cutter",
      lastSeenAt: i % 2 === 0 ? now - 10 * DAY : now - (i * 1000),
      timesSeen: 1,
    });
  }
  const input = [
    {
      kind: "player",
      handle: "SynthPilotA",
      lastSeenAt: now,
      timesSeen: 30,
      associatedShipIds: ids,
    },
    ...ships,
  ];
  const rows = V.roster(input, cfg, now);
  const pilot = rows.find((r) => r.kind === "Player");
  assert.ok(pilot, "pilot row exists");
  assert.ok(pilot.mapped.length <= 2, "row preview caps at 2 labels");
  // 15 stale ships are pruned; the remaining 15 fresh ones are capped to 2,
  // so hidden = 30 - shown.
  assert.strictEqual(pilot.mappedHidden, 30 - pilot.mapped.length, "hidden counts pruned + capped links");
  assert.ok(pilot.mappedHidden >= 28, "a 30-link player shows at least +28 hidden");

  // Render the real rail() markup through the exported primary() and assert
  // no raw id leaks and "+N" shows.
  const window = { ContactViews: V, ContactModel: require("../src/renderer/contact-model") };
  require("node:vm").runInNewContext(fs.readFileSync(path.join(__dirname, "../src/renderer/flight-views.js"), "utf8"), { window });
  const flight = window.FlightViews;
  const railCfg = { ...cfg, fields: ["mapped"], links: true, main: true };
  const html = flight.primary({ cfg: railCfg, rows });
  assert.ok(!/#\d{10,}/.test(html), "rail markup contains no raw 10+ digit ship id");
  assert.ok(/\+\d+/.test(html), "rail markup includes a +N suffix");
}

// --- renderer: contact-workspace preview markup is raw-id-free with +N ---
{
  const input = [
    {
      kind: "player",
      handle: "SynthPilotA",
      lastSeenAt: now,
      timesSeen: 3,
      associatedShipIds: ["111111111111", "222222222222", "333333333333"],
    },
    { kind: "ship", entityId: "111111111111", shipClassLabel: "Anvil_Hurricane", lastSeenAt: now - 1000, timesSeen: 2 },
    { kind: "ship", entityId: "222222222222", shipClassLabel: "Anvil_Cutter", lastSeenAt: now - 2000, timesSeen: 1 },
    { kind: "ship", entityId: "333333333333", shipClassLabel: "Anvil_Gladius", lastSeenAt: now - 9 * DAY, timesSeen: 1 },
  ];
  const rows = V.roster(input, cfg, now);
  const pilot = rows.find((r) => r.kind === "Player");
  assert.ok(pilot, "pilot row exists");
  // The stale link is pruned and the two fresh ones are shown, so nothing is
  // hidden here; build the preview row the same way contact-workspace does.
  const preview =
    '<small class="linked">' +
    V.escaped(pilot.mapped.join(" · ") + (pilot.mappedHidden ? " +" + pilot.mappedHidden : "")) +
    "</small>";
  assert.ok(!/#\d{10,}/.test(preview), "preview markup contains no raw 10+ digit ship id");
  assert.ok(preview.includes("Hurricane") || preview.includes("Cutter"), "preview shows readable ship labels");

  // With more fresh links than the cap, the "+N" suffix appears.
  const many = [];
  const manyIds = [];
  for (let i = 0; i < 5; i += 1) {
    const id = String(200000000000 + i);
    manyIds.push(id);
    many.push({ kind: "ship", entityId: id, shipClassLabel: "Anvil_Cutter", lastSeenAt: now - i * 1000, timesSeen: 1 });
  }
  const manyRows = V.roster(
    [{ kind: "player", handle: "SynthPilotB", lastSeenAt: now, timesSeen: 5, associatedShipIds: manyIds }, ...many],
    cfg,
    now,
  );
  const manyPilot = manyRows.find((r) => r.kind === "Player");
  const manyPreview = manyPilot.mapped.join(" · ") + (manyPilot.mappedHidden ? " +" + manyPilot.mappedHidden : "");
  assert.ok(/\+\d+/.test(manyPreview), "capped preview includes +N");
  assert.ok(!/#\d{10,}/.test(manyPreview), "capped preview has no raw id");
}

console.log("# done test_ship_links_display.js");