// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const Mentions = require("../src/renderer/mention.js");
const feed = require("../src/renderer/intel-feed.js");

assert.strictEqual(feed.eventKey({ id: 12 }), "12");
assert.ok(feed.eventKey({ event_kind: "note_add", payload: { note_id: "n1" }, created_at: "t" }).includes("note_add"));
assert.strictEqual(feed.eventCopy({ event_kind: "tag_add", payload: { tag: "watch" } }), "added tag watch");
assert.strictEqual(
  feed.eventCopy({ event_kind: "contact_report", payload: { public_id: "ABC-DEF-1234", location: "Area 18" } }),
  "contact report ABC-DEF-1234 · Area 18",
);
assert.strictEqual(
  feed.eventCopy({ event_kind: "battle_track", payload: { public_id: "BT-1", location: "Orison", live: true } }),
  "LIVE battle track BT-1 · Orison",
);

assert.strictEqual(
  feed.eventCopy({
    event_kind: "ship_inventory_set",
    payload: { added: ["Gladius"], removed: ["Aurora MR"] },
  }),
  "Updated hangar:\n• Added: Gladius\n• Removed: Aurora MR",
);
assert.ok(
  feed.eventCopy({ event_kind: "ship_inventory_set", payload: { ships: ["Cutlass"] } }).includes("Added: Cutlass"),
);
assert.deepStrictEqual(
  feed.hangarDelta({ added: ["Gladius"], removed: [{ name: "Aurora MR" }] }),
  ["Added: Gladius", "Removed: Aurora MR"],
);

assert.strictEqual(feed.parseApiDate("2026-08-26T17:00:00").toISOString(), "2026-08-26T17:00:00.000Z");
assert.strictEqual(feed.parseApiDate("2026-08-26").toISOString(), "2026-08-26T00:00:00.000Z");
assert.ok(!feed.when("2026-08-26T17:00:00").includes(":00:00"));

const html = feed.renderItem({
  event_kind: "note_add",
  actor: { handle: "synthpilota" },
  target_id: "SynthOcr-Canonical",
  created_at: "2026-08-23T00:00:00Z",
  payload: { body: "hello <script>" },
});
assert.ok(html.includes("synthpilota"));
assert.ok(html.includes("SynthOcr-Canonical"));
assert.ok(html.includes("hello &lt;script&gt;"));
assert.ok(!html.includes("hello <script>"));
assert.ok(html.includes('class="intel-feed-item"'));
assert.ok(html.includes("intel-who"));
assert.ok(html.includes("intel-avatar"));
assert.ok(html.includes("intel-feed-copy"));
assert.ok(html.includes('data-citizen-handle="synthpilota"'));
assert.ok(html.includes("chip-citizen"));
assert.ok(html.includes(">S<") || html.includes("S</span>"));

const withAv = feed.renderItem({
  event_kind: "note_add",
  actor: { handle: "synthpilota", avatar_url: "https://example.com/a.png" },
  created_at: "2026-08-23T00:00:00Z",
  payload: { body: "hi" },
});
assert.ok(withAv.includes('<img class="intel-avatar"'));
assert.ok(withAv.includes("https://example.com/a.png"));

const xssAv = feed.renderItem({
  event_kind: "note_add",
  actor: { handle: "synthpilota", avatar_url: 'https://x.example/" onerror="alert(1)' },
  created_at: "2026-08-23T00:00:00Z",
  payload: { body: "hi" },
});
assert.ok(!xssAv.includes('onerror="alert'));
assert.ok(xssAv.includes("&quot;"));

const asOrg = feed.renderItem({
  event_kind: "tag_add",
  actor: { handle: "synthpilota", kind: "org", org_sid: "WKS" },
  target_type: "organization",
  target_id: "NAVCOM",
  created_at: "2026-08-23T00:00:00Z",
  payload: { tag: "watch" },
});
assert.ok(asOrg.includes("chip-org-sid"));
assert.ok(asOrg.includes('data-org-sid="WKS"'));
assert.ok(asOrg.includes('data-org-sid="NAVCOM"'));

const viaGroup = feed.renderItem({
  event_kind: "battle_track",
  actor: { kind: "group", label: "Squadron Watch" },
  created_at: "2026-08-23T00:00:00Z",
  payload: { public_id: "BT-9", location: "Orison", live: true },
});
assert.ok(viaGroup.includes("via Squadron Watch"));
assert.ok(viaGroup.includes("LIVE battle track BT-9"));
assert.ok(viaGroup.includes('data-open-battle="BT-9"'), "live battle tracks are clickable");
assert.ok(viaGroup.includes("intel-feed-open"));
assert.ok(!viaGroup.toLowerCase().includes("dissemination"));

assert.strictEqual(feed.feedOpenBattleId({
  event_kind: "contact_report",
  payload: { public_id: "CR-LIVE", live: true },
}), "CR-LIVE");
assert.strictEqual(feed.feedOpenBattleId({
  event_kind: "contact_report",
  payload: { public_id: "CR-IDLE", status: "closed" },
}), "CR-IDLE");
assert.strictEqual(feed.feedOpenBattleId({ event_kind: "note_add", payload: { public_id: "nope" } }), "");
assert.ok(feed.feedItemIsLive({ event_kind: "contact_report", payload: { live: true } }));
assert.ok(feed.feedItemIsLive({ event_kind: "battle_track", payload: { status: "active" } }));
assert.ok(!feed.feedItemIsLive({ event_kind: "contact_report", payload: { status: "closed" } }));

{
  const opened = [];
  const prev = globalThis.sentryOverlay;
  globalThis.sentryOverlay = { openBattleTrack(opts) { opened.push(opts); } };
  feed.openFeedBattle("ABC-DEF-1234");
  assert.deepStrictEqual(opened, [{ view: "ABC-DEF-1234" }]);
  globalThis.sentryOverlay = prev;
}

const liveReport = feed.renderItem({
  event_kind: "contact_report",
  actor: { handle: "synthpilota" },
  created_at: "2026-08-23T00:00:00Z",
  payload: { public_id: "ABC-DEF-1234", location: "Area 18", live: true },
});
assert.ok(liveReport.includes('data-open-battle="ABC-DEF-1234"'), "active contact reports open Battle Tracker");
assert.ok(liveReport.includes("is-openable"));
assert.ok(liveReport.includes("LIVE contact report ABC-DEF-1234"));

const report = feed.renderItem({
  event_kind: "contact_report",
  actor: { handle: "synthpilota" },
  created_at: "2026-08-23T00:00:00Z",
  payload: { occurred_at: "2020-01-15T12:34:00Z", public_id: "ABC-DEF-1234", location: "Area 18" },
});
const occurredLabel = feed.when("2020-01-15T12:34:00Z");
const createdLabel = feed.when("2026-08-23T00:00:00Z");
assert.ok(occurredLabel);
assert.notStrictEqual(occurredLabel, createdLabel);
assert.ok(report.includes(occurredLabel), "contact report uses occurred_at");
assert.ok(!report.includes(createdLabel), "contact report does not display created_at");
assert.ok(report.includes('data-open-battle="ABC-DEF-1234"'), "contact reports in the feed are clickable");
assert.strictEqual(
  feed.eventTimestamp({
    event_kind: "contact_report",
    created_at: "created",
    payload: { occurred_at: "occurred" },
  }),
  "occurred",
);
assert.strictEqual(
  feed.eventTimestamp({
    event_kind: "contact_report",
    created_at: "created",
    payload: {},
  }),
  "created",
);
assert.strictEqual(
  feed.eventTimestamp({
    event_kind: "note_add",
    created_at: "created",
    payload: { occurred_at: "occurred" },
  }),
  "created",
);

const login = feed.emptyState("", { login: true });
assert.ok(login.includes("intel-login-cta"));
assert.ok(login.includes("Sign in with NAVCOM-ID"));
assert.ok(login.includes("data-intel-signin"));

const merged = feed.mergeFront(
  [{ id: "a", event_kind: "note_add" }],
  [{ id: "b", event_kind: "tag_add" }, { id: "a", event_kind: "note_add" }],
);
assert.strictEqual(merged.fresh.length, 1);
assert.strictEqual(merged.events[0].id, "b");
assert.strictEqual(merged.events[1].id, "a");

{
  const noted = feed.renderItem({
    event_kind: "note_add",
    actor: { handle: "synthpilota" },
    created_at: "2026-08-23T00:00:00Z",
    payload: {
      body: "GF whoever is above daymar. @SynthCompassion also mentioned the fight.",
      mentions: [{ mention_type: "citizen", mention_id: "SynthCompassion", token: "SynthCompassion" }],
    },
  });
  assert.ok(noted.includes("intel-mention"), "intel feed note bodies render mention tokens");
  assert.ok(noted.includes("@SynthCompassion") || noted.includes("SynthCompassion"));
}

{
  const overlayNative = globalThis.sentryOverlay;
  globalThis.sentryOverlay = { openContactBrief() { return true; } };
  const overlayNote = feed.eventBodyHtml({
    event_kind: "note_add",
    payload: { body: "see @SynthCompassion", mentions: [] },
  });
  assert.ok(overlayNote.includes("data-citizen-handle"), "overlay feed mentions are in-app profile controls");
  assert.ok(!overlayNote.includes("data-external"), "overlay feed mentions are not external links");
  globalThis.sentryOverlay = overlayNative;
}

console.log("intel-feed tests passed");
console.log("# done test_intel_feed.js");
