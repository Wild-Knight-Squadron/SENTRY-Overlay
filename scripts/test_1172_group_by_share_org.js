// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";
// 0.1.138 ticket 1172 (BUG-138-09): Inputs "Group by org" must list a sharer
// ONLY under the org route(s) that actually grant the share to the viewer
// (via_routes on presence; via fallback for an older API; share-history via
// list for history-only sharers). Direct/group-only shares go under
// "No org / direct shares". The stale sharerOrgs book from 0.1.137 must be
// cleared on upgrade and never resurrect headers. No citizen-profile lookups
// for grouping. Fictional Synth* fixtures only.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const root = path.join(__dirname, "..");
const SR = require("../src/renderer/sharer-rules");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const SIX = ["SYNTHORGA", "SYNTHORGB", "SYNTHORGC", "SYNTHORGD", "SYNTHORGE", "SYNTHORGF"];

// 1) Stale sharerOrgs from 0.1.137 never brings back unshared org headers.
{
  // The old book claimed SynthPilotA belonged to six orgs (public-profile data).
  const stale = { sharerOrgs: { synthpilota: SIX } };
  const rows = [{ handle: "SynthPilotA", via: "citizen", you_subscribed: true, same_shard: true }];
  const g = SR.groupByOrg(rows, stale);
  assert.deepStrictEqual(g.orgs, [], "no org headers from a stale book");
  assert.strictEqual(g.none.length, 1, "stale-book sharer falls under No org / direct shares");
  // orgsOf() must ignore the stale book entirely too (inheritance + membersOf).
  assert.deepStrictEqual(SR.orgsOf("SynthPilotA", stale), [], "orgsOf ignores the stale book");
}

// 2) via_routes from presence (new API, real SENTRY-API shape from
// build_source_rows: {entity_type, to}): only the granting org shows.
{
  const rows = [{ handle: "SynthPilotA", via: "organization", via_id: "SYNTHORGD",
    via_routes: [{ entity_type: "organization", to: "SYNTHORGD" }] }];
  const g = SR.groupByOrg(rows, {});
  assert.deepStrictEqual(g.orgs.map((o) => o.sid), ["SYNTHORGD"], "only the granting org");
  assert.strictEqual(g.none.length, 0, "not under No org");
}

// 3) Direct-only and group-only shares go under No org / direct shares,
// even when both sides happen to share an org.
{
  const direct = [{ handle: "SynthPilotB", via: "citizen", you_subscribed: true }];
  let g = SR.groupByOrg(direct, {});
  assert.deepStrictEqual(g.orgs, [], "direct share has no org header");
  assert.strictEqual(g.none.length, 1, "direct share under No org");

  const grp = [{ handle: "SynthPilotB", via: "group", via_id: "SynthSquad", you_subscribed: true }];
  g = SR.groupByOrg(grp, {});
  assert.deepStrictEqual(g.orgs, [], "group share has no org header");
  assert.strictEqual(g.none.length, 1, "group share under No org");

  // Org + direct route together (real API shape, entity_type/to): the org
  // grant is the matching route, the sender shows under the org not No org.
  const both = [{ handle: "SynthPilotB", via: "citizen",
    via_routes: [{ entity_type: "citizen", to: "synthviewer" }, { entity_type: "organization", to: "SYNTHORGD" }] }];
  g = SR.groupByOrg(both, {});
  assert.deepStrictEqual(g.orgs.map((o) => o.sid), ["SYNTHORGD"], "org grant wins over direct");
  assert.strictEqual(g.none.length, 0, "not duplicated under No org");

  // via_routes holding ONLY direct/group routes is still authoritative: the
  // sender goes under No org, the via/via_id fallback must NOT kick in.
  const noOrgRoutes = [{ handle: "SynthPilotB", via: "organization", via_id: "SYNTHORGD",
    via_routes: [{ entity_type: "citizen", to: "synthviewer" }, { entity_type: "group", to: "SynthSquad" }] }];
  g = SR.groupByOrg(noOrgRoutes, {});
  assert.deepStrictEqual(g.orgs, [], "direct+group routes only: no org header");
  assert.strictEqual(g.none.length, 1, "direct+group routes only: under No org");
}

// 4) Multiple org routes (real API shape): one header per granting org.
{
  const rows = [{ handle: "SynthPilotA", via: "organization", via_id: "SYNTHORGB",
    via_routes: [{ entity_type: "organization", to: "SYNTHORGB" }, { entity_type: "organization", to: "SYNTHORGD" }] }];
  const g = SR.groupByOrg(rows, {});
  assert.deepStrictEqual(g.orgs.map((o) => o.sid), ["SYNTHORGB", "SYNTHORGD"], "both granting orgs");
}

// 5) Old API without via_routes: fallback via/via_id (organization only);
// never the sender's public orgs.
{
  const orgFallback = [{ handle: "SynthPilotA", via: "organization", via_id: "SYNTHORGD", you_subscribed: true }];
  let g = SR.groupByOrg(orgFallback, { sharerOrgs: { synthpilota: SIX } });
  assert.deepStrictEqual(g.orgs.map((o) => o.sid), ["SYNTHORGD"], "fallback to via/via_id");

  const citizenFallback = [{ handle: "SynthPilotA", via: "citizen", you_subscribed: true }];
  g = SR.groupByOrg(citizenFallback, { sharerOrgs: { synthpilota: SIX } });
  assert.deepStrictEqual(g.orgs, [], "via citizen never becomes an org header");
  assert.strictEqual(g.none.length, 1, "via citizen under No org");

  // Junk via_routes falls back to via/via_id.
  const junk = [{ handle: "SynthPilotA", via: "organization", via_id: "SYNTHORGD", via_routes: "not-a-list" }];
  g = SR.groupByOrg(junk, {});
  assert.deepStrictEqual(g.orgs.map((o) => o.sid), ["SYNTHORGD"], "junk via_routes falls back");
}

// 6) mergeSharers carries the history-only sharer's share_history via array
// (real shape: [{entity_type, to, active}]) onto the merged row, so grouping
// can use it (and does not need the public profile).
{
  const DV = require("../src/renderer/data-view");
  const merged = DV.mergeSharers(
    [{ handle: "SynthLive", via: "organization", via_id: "SYNTHORGD",
      via_routes: [{ entity_type: "organization", to: "SYNTHORGD" }], overlay_active: true, same_shard: true }],
    [
      { handle: "SynthHist", via: [{ entity_type: "organization", to: "SYNTHORGB", active: false }], online: false },
      { handle: "SynthLive", online: true },
    ]);
  const hist = merged.find((m) => m.handle === "SynthHist");
  assert.ok(hist && hist.historyOnly, "history-only row present");
  assert.ok(Array.isArray(hist.via_routes) && hist.via_routes.length >= 1,
    "history routes carried onto the merged row as a route list");
  const g = SR.groupByOrg(merged, {});
  const orgSids = g.orgs.flatMap((o) => o.members.map((m) => String(m.handle).toLowerCase())).sort();
  assert.deepStrictEqual(orgSids, ["synthhist", "synthlive"], "history-only sharer grouped by its history routes");

  // History route with active:false still counts for grouping: the org DID
  // grant the share at some point (stated choice, see hand-in).
  const histOnly = DV.mergeSharers([], [
    { handle: "SynthHist2", via: [{ entity_type: "organization", to: "SYNTHORGC", active: false }], online: false },
  ]);
  const g2 = SR.groupByOrg(histOnly, {});
  assert.deepStrictEqual(g2.orgs.map((o) => o.sid), ["SYNTHORGC"], "inactive org route still groups (history-only display)");
}

// 7) The data view never calls the citizen profile for grouping, and no longer
// seeds settings.sharerOrgs from a fixture/public org list.
{
  const dv = read("src/renderer/data-view.js");
  assert.ok(!/SentryApi\.citizen\(/.test(dv), "data-view.js must not call the citizen profile");
  assert.ok(!/membershipList\(/.test(dv), "data-view.js must not read public membership lists");
  assert.ok(!/learnOrgs/.test(dv), "learnOrgs() is gone");
  const main = read("src/main/main.js");
  assert.ok(/sharerOrgsBookCleared/.test(main), "main.js has the one-time sharerOrgs book clear");
}

// 8) New-sharer inheritance uses only matching-route orgs (never the old book).
{
  const s = {
    sharerOrgs: { synthvex: ["SYNTHBGRS", "WILDKNIGHT"] },
    orgCascades: { SYNTHBGRS: { valve: true }, WILDKNIGHT: { valve: false } },
  };
  const plan = SR.decideNewSharers([{ handle: "SynthVex", same_shard: true, you_subscribed: false }], s, 1);
  assert.deepStrictEqual(plan.subscribe, [{ handle: "synthvex", on: true }],
    "stale orgs cannot feed inheritance; new same-server sharer starts on");
  assert.strictEqual(plan.filters.synthvex, undefined, "no inherited filter from stale orgs");
  const routed = SR.decideNewSharers(
    [{ handle: "SynthVex", same_shard: true, you_subscribed: false, via_routes: [{ entity_type: "organization", to: "SYNTHBGRS" }] }],
    s, 2);
  assert.deepStrictEqual(routed.subscribe, [{ handle: "synthvex", on: true }],
    "matching-route org cascade still applies (that org's last cascade is on)");
}

console.log("ticket 1172 group-by-share-org tests passed");
console.log("# done test_1172_group_by_share_org.js");
