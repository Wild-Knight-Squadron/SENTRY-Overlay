// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Share = require("../src/renderer/share-group.js");

{
  // maintainer, Oct 2 2026: no Share Group is ever advertised as public.
  const html = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.js"), "utf8");
  assert.ok(!/>\s*Public\s*</.test(html), "no Public visibility label");
  assert.ok(!/public Share Group/i.test(html + js), "no public Share Group copy");
  assert.ok(html.includes('<option value="public">Members only</option>'), "API value kept, labelled Members only");
  assert.ok(!/class="chip">public</.test(js), "no public chip");
}

{
  const owned = [
    { id: 1, name: "Squadron", visibility: "private" },
    { id: 2, name: "Open Ops", visibility: "public" },
  ];
  const memberships = [
    { id: 2, name: "Open Ops", visibility: "public" },
    { id: 3, name: "Allied Watch", visibility: "public" },
    { id: 4, name: "Someone else private", visibility: "private" },
  ];
  const eligible = Share.eligibleGroups(owned, memberships);
  assert.deepStrictEqual(eligible.map((g) => String(g.id)).sort(), ["1", "2", "3"]);
  assert.strictEqual(eligible.find((g) => g.id === "1").eligibility, "created");
  assert.strictEqual(eligible.find((g) => g.id === "2").eligibility, "created");
  assert.strictEqual(eligible.find((g) => g.id === "3").eligibility, "member");
  assert.ok(Share.canManageGroup(eligible.find((g) => g.id === "1")));
  assert.ok(Share.canManageGroup(eligible.find((g) => g.id === "2")));
  assert.ok(!Share.canManageGroup(eligible.find((g) => g.id === "3")));
  assert.ok(!Share.canManageGroup({ id: "9", name: "Other public", visibility: "public" }));
}

{
  const rows = Share.shareGroupsFromPicker({
    groups: [{ id: 9, name: "WKS Intel", visibility: "private", is_default: true }],
    lists: [{ id: 4, name: "Old list", destinations: [{ to_type: "citizen", to_id: "SynthPilotA" }] }],
  });
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].kind, "group");
  assert.deepStrictEqual(rows[0].destinations[0], {
    to_type: "group", to_id: "9", type: "group", id: "9", label: "WKS Intel",
  });
  assert.strictEqual(rows[1].kind, "list");
}

// t364 (round 2): the default (mention/Settings) picker merge keeps every
// group; sharing callers opt in to shareOnly and groups marked can_share
// === false or ignored never leave a sharing picker, reach a dropdown option,
// an autocomplete row or a default prefill.
{
  const data = {
    source: "picker",
    groups: [
      { id: 1, name: "No Share", visibility: "private", can_share: false, is_default: true },
      { id: 2, name: "Ignored Wing", visibility: "public", ignored: true },
      { id: 3, name: "Good Wing", visibility: "private" },
    ],
    lists: [],
  };
  const all = Share.shareGroupsFromPicker(data);
  assert.deepStrictEqual(all.map((r) => String(r.id)), ["1", "2", "3"], "default merge keeps every group (Settings, mentions)");
  const rows = Share.shareGroupsFromPicker(data, { shareOnly: true });
  assert.deepStrictEqual(rows.map((r) => String(r.id)), ["3"]);
  assert.ok(!rows.some((r) => r.name === "No Share" || r.name === "Ignored Wing"));
  assert.ok(!rows.some((r) => r.is_default), "an unshareable default group is never prefilled");
}

{
  const group = {
    id: 7,
    name: "Squadron",
    visibility: "private",
    members: [
      { member_type: "citizen", member_id: "SynthPilotA", label: "SynthPilotA" },
      { member_type: "organization", member_id: "WILDKNIGHT", label: "Wild Knight Squadron" },
      { type: "group", id: "99", label: "ignored" },
    ],
  };
  const members = Share.groupMembers(group);
  assert.strictEqual(members.length, 2);
  assert.ok(members.some((m) => m.member_type === "citizen" && m.member_id === "SynthPilotA"));
  assert.ok(members.some((m) => m.member_type === "organization" && m.member_id === "WILDKNIGHT"));
  const remaining = members.filter((m) => !(m.member_type === "organization" && m.member_id === "WILDKNIGHT"));
  assert.deepStrictEqual(Share.membersPutBody(remaining), {
    members: [{ member_type: "citizen", member_id: "SynthPilotA" }],
  });
  assert.deepStrictEqual(Share.membersPutBody([]), { members: [] });
  assert.strictEqual(Share.membersEndpoint(7), "/api/v1/intel/groups/7/members");
  const orgChip = Share.chipMarkup(members.find((m) => m.member_type === "organization"), { removable: true });
  assert.ok(orgChip.className.includes("intel-ac-chip-org"));
  assert.ok(orgChip.innerHtml.includes("chip-remove") && orgChip.innerHtml.includes("×"));
  assert.ok(/click to remove/i.test(orgChip.title));
  assert.ok(/remove/i.test(orgChip.ariaLabel));
  const removableOrg = Share.memberChipHtml(members.find((m) => m.member_type === "organization"), { removable: true });
  assert.ok(removableOrg.includes("<button") && removableOrg.includes("×") && removableOrg.includes("Wild Knight Squadron"));
  const card = Share.ownedGroupCardHtml(group);
  assert.ok(card.includes("Edit members"), "owned group cards offer Edit members");
  assert.ok(card.includes("data-save-members=\"7\"") && card.includes("data-cancel-members=\"7\""));
  assert.ok(card.includes("Wild Knight Squadron"));
  assert.ok(card.includes("SynthPilotA"));
  assert.ok(card.includes("data-edit-members") && card.includes("hidden"));
  assert.ok(card.includes("data-del-group=\"7\""), "delete remains on owned cards");
  assert.ok(card.includes("Click a chip to remove"));
  const changelog = fs.readFileSync(path.join(__dirname, "../CHANGELOG.md"), "utf8");
  assert.ok(changelog.includes("0.1.87") && /Edit members/i.test(changelog.split("## 0.1.87")[1].split("## 0.1.86")[0]));
  const settingsJs = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.js"), "utf8");
  assert.ok(settingsJs.includes("data-edit-group"), "settings binds Edit members");
  assert.ok(settingsJs.includes("data-save-members") && settingsJs.includes("data-cancel-members"));
  assert.ok(settingsJs.includes('method: "PUT"'));
  assert.ok(settingsJs.includes("membersEndpoint") || settingsJs.includes("/members"));
  assert.ok(settingsJs.includes("data-del-group"), "delete path remains");
  assert.ok(settingsJs.includes("data-default-list"), "default list path remains");
  assert.ok(settingsJs.includes('method: "POST"') && settingsJs.includes("/api/v1/intel/groups"), "create path remains");
  assert.ok(settingsJs.includes("bindMemberPicker"), "create and edit share the chip picker");
}

{
  Share.clearPickerCache();
  const api = async (path) => {
    if (path === "/api/v1/intel/lists/picker") {
      const err = new Error("not found");
      err.status = 404;
      throw err;
    }
    if (path === "/api/v1/intel/groups") {
      return { groups: [{ id: 11, name: "SynthMine", visibility: "private" }] };
    }
    if (path === "/api/v1/intel/groups/memberships") {
      return { groups: [{ id: 12, name: "Public Wing", visibility: "public" }] };
    }
    if (path === "/api/v1/intel/share-groups") {
      // Permission list marks 11 shareable; 12 is not on it (unknown).
      return { groups: [{ id: 11, name: "SynthMine", can_share: true }] };
    }
    if (path === "/api/v1/intel/lists") return { lists: [] };
    if (path === "/api/v1/intel/defaults") return { defaults: [] };
    throw new Error("unexpected " + path);
  };
  Share.mergeShareSuggest(api, "pub", [{ type: "citizen", id: "Publius", label: "Publius" }]).then((rows) => {
    assert.ok(rows.some((r) => r.type === "citizen" && r.id === "Publius"));
    assert.ok(rows.some((r) => r.type === "group" && String(r.id) === "12" && r.label === "Public Wing"));
    assert.ok(!rows.some((r) => String(r.id) === "11"), "private owned group does not match query 'pub'");
  }).then(() => Share.mergeShareSuggest(api, "mine", [])).then((rows) => {
    assert.ok(rows.some((r) => r.type === "group" && String(r.id) === "11"));
    // t364 (round 2): under shareOnly the fallback path keeps citizens and
    // orgs plus only groups the permission list marks shareable; fallback
    // rows with unknown permission stay out; ids compare as strings.
    Share.clearPickerCache();
    return Share.mergeShareSuggest(api, "", [
      { type: "citizen", id: "Publius", label: "Publius" },
      { type: "organization", id: "SYNTHORG", label: "Synth Org" },
    ], { shareOnly: true });
  }).then((rows) => {
    assert.ok(rows.some((r) => r.type === "citizen" && r.id === "Publius"), "shareOnly keeps citizens");
    assert.ok(rows.some((r) => r.type === "organization" && r.id === "SYNTHORG"), "shareOnly keeps organizations");
    assert.ok(rows.some((r) => r.type === "group" && String(r.id) === "11"), "shareOnly keeps permission-confirmed fallback groups");
    assert.ok(!rows.some((r) => r.type === "group" && String(r.id) === "12"), "shareOnly omits fallback groups with unknown permission");
    // t364: an unshareable group id from the server suggest row is dropped
    // under shareOnly even when the query matches its name.
    Share.clearPickerCache();
    const api2 = async (path) => {
      if (path === "/api/v1/intel/lists/picker") {
        return {
          groups: [
            { id: 21, name: "Lone Star Wing", visibility: "public" },
            { id: 22, name: "Closed Vault", visibility: "private", can_share: false },
          ],
          lists: [{ id: 22, name: "Legacy list with the same id space" }],
        };
      }
      throw new Error("unexpected " + path);
    };
    return Share.mergeShareSuggest(api2, "wing", [
      { type: "citizen", id: "Publius", label: "Publius" },
      { type: "group", id: "99", label: "Unrelated Wing" },
      { type: "group", id: "22", label: "Closed Vault" },
    ], { shareOnly: true }).then((rows) => {
      assert.ok(!rows.some((r) => String(r.id) === "22"), "can_share=false group dropped from server rows");
      assert.ok(!rows.some((r) => r.type === "group" && String(r.id) === "99"), "group outside the picker dropped");
      assert.ok(rows.some((r) => r.type === "citizen" && r.id === "Publius"), "citizen rows untouched");
      assert.ok(rows.some((r) => r.type === "group" && String(r.id) === "21"), "eligible group merged in");
      // Default (mention) behavior is unchanged: the same rows pass through.
      return Share.mergeShareSuggest(api2, "wing", [
        { type: "group", id: "99", label: "Unrelated Wing" },
      ]);
    }).then((rows) => {
      assert.ok(rows.some((r) => String(r.id) === "99"), "mentions keep unfiltered group rows");
    });
  }).then(() => {
    // t364 (round 2): picker load failure under shareOnly returns citizens,
    // orgs and any group explicitly marked can_share === true; group rows
    // with unknown permission are dropped; mentions keep them.
    Share.clearPickerCache();
    // A picker endpoint that always fails exercises the load-failure path.
    const failing = async () => {
      const err = new Error("down");
      err.status = 500;
      throw err;
    };
    return Share.mergeShareSuggest(failing, "pub", [
      { type: "citizen", id: "Publius", label: "Publius" },
      { type: "group", id: "12", label: "Public Wing" },
      { type: "group", id: "13", label: "Known Open Wing", can_share: true },
    ], { shareOnly: true }).then((rows) => {
      assert.ok(rows.some((r) => r.type === "citizen" && r.id === "Publius"), "load failure keeps citizens");
      assert.ok(!rows.some((r) => String(r.id) === "12"), "load failure omits unknown-permission groups");
      assert.ok(rows.some((r) => String(r.id) === "13"), "load failure keeps explicitly shareable groups");
      Share.clearPickerCache();
      return Share.mergeShareSuggest(failing, "pub", [
        { type: "group", id: "12", label: "Public Wing" },
      ]).then((rows) => {
        assert.ok(rows.some((r) => String(r.id) === "12"), "mentions keep the existing fallback on load failure");
      });
    });
  }).then(() => {
    // t364: fallback path reconciles against /api/v1/intel/share-groups when
    // it is available: a can_share=false membership is dropped from the
    // fallback picker too.
    Share.clearPickerCache();
    const api3 = async (path) => {
      if (path === "/api/v1/intel/lists/picker") {
        const err = new Error("not found");
        err.status = 404;
        throw err;
      }
      if (path === "/api/v1/intel/groups") return { groups: [{ id: 31, name: "Mine", visibility: "private" }] };
      if (path === "/api/v1/intel/groups/memberships") {
        return { groups: [{ id: 32, name: "Closed Wing", visibility: "public", can_share: false }] };
      }
      if (path === "/api/v1/intel/share-groups") {
        return { groups: [{ id: 32, name: "Closed Wing", can_share: false }] };
      }
      if (path === "/api/v1/intel/lists") return { lists: [] };
      if (path === "/api/v1/intel/defaults") return { defaults: [] };
      throw new Error("unexpected " + path);
    };
    return Share.loadPicker(api3).then((data) => {
      assert.strictEqual(data.source, "fallback");
      // t364 r2: the shared fallback rows keep every group (Settings still
      // shows them); the permission list stamps can_share on the copies.
      // Group 31 is not on the permission list and carries no explicit flag:
      // unknown permission -> can_share false -> omitted from sharing.
      assert.deepStrictEqual(data.groups.map((g) => String(g.id)), ["31", "32"]);
      assert.strictEqual(data.groups.find((g) => String(g.id) === "32").can_share, false, "group marked unshareable on the list stays false");
      assert.strictEqual(data.groups.find((g) => String(g.id) === "31").can_share, false, "group missing from the list gets unknown -> false");
      return Share.mergeShareSuggest(api3, "", [], { shareOnly: true });
    }).then((rows) => {
      assert.ok(!rows.some((r) => String(r.id) === "32"), "reconciled-away group never suggested");
      assert.ok(!rows.some((r) => String(r.id) === "31"), "unknown-permission fallback group never suggested");
    });
  }).then(() => {
    // t364 r2: fallback stamp semantics. When the permission list is
    // available it is authoritative: a group it marks can_share === true is
    // shareable even when the membership row carries no flag; a group it
    // marks can_share === false is dropped even when the row says true.
    Share.clearPickerCache();
    const api6 = async (path) => {
      if (path === "/api/v1/intel/lists/picker") {
        const err = new Error("not found");
        err.status = 404;
        throw err;
      }
      if (path === "/api/v1/intel/groups") {
        return { groups: [{ id: 62, name: "Row Says Open", visibility: "private", can_share: true }] };
      }
      if (path === "/api/v1/intel/groups/memberships") {
        return { groups: [{ id: 61, name: "List Says Open", visibility: "public" }] };
      }
      if (path === "/api/v1/intel/share-groups") {
        return {
          groups: [
            { id: 61, name: "List Says Open", can_share: true },
            { id: 62, name: "Row Says Open", can_share: false },
          ],
        };
      }
      if (path === "/api/v1/intel/lists") return { lists: [] };
      if (path === "/api/v1/intel/defaults") return { defaults: [] };
      throw new Error("unexpected " + path);
    };
    return Share.loadPicker(api6).then((data) => {
      assert.deepStrictEqual(data.groups.map((g) => String(g.id)), ["62", "61"]);
      assert.strictEqual(data.groups.find((g) => String(g.id) === "61").can_share, true, "permission list beats a flagless row");
      assert.strictEqual(data.groups.find((g) => String(g.id) === "62").can_share, false, "permission list beats a row saying true");
      return Share.mergeShareSuggest(api6, "", [], { shareOnly: true });
    }).then((rows) => {
      const ids = rows.filter((r) => r.type === "group").map((r) => String(r.id));
      assert.deepStrictEqual(ids.sort(), ["61"], "only the permission-confirmed group is shareable");
    });
  }).then(() => {
    // t364: the fallback also survives when /api/v1/intel/share-groups fails:
    // the shared rows stay untouched (Settings keeps showing them) and the
    // shareOnly gate omits groups with unknown permission on the sharing side.
    Share.clearPickerCache();
    const api4 = async (path) => {
      if (path === "/api/v1/intel/lists/picker") {
        const err = new Error("not found");
        err.status = 404;
        throw err;
      }
      if (path === "/api/v1/intel/groups") return { groups: [{ id: 41, name: "Mine", visibility: "private" }] };
      if (path === "/api/v1/intel/groups/memberships") return { groups: [{ id: 42, name: "Unknown Wing", visibility: "public" }] };
      if (path === "/api/v1/intel/share-groups") throw new Error("unavailable");
      if (path === "/api/v1/intel/lists") return { lists: [] };
      if (path === "/api/v1/intel/defaults") return { defaults: [] };
      throw new Error("unexpected " + path);
    };
    return Share.loadPicker(api4).then((data) => {
      assert.deepStrictEqual(data.groups.map((g) => String(g.id)), ["41", "42"]);
      assert.strictEqual(data.groups.find((g) => String(g.id) === "42").can_share, undefined, "unknown groups keep no can_share stamp");
      // Sharing side: unknown-permission groups are omitted even though the
      // picker list keeps them for Settings.
      Share.clearPickerCache();
      return Share.mergeShareSuggest(api4, "", [], { shareOnly: true });
    }).then((rows) => {
      assert.ok(!rows.some((r) => String(r.id) === "42"), "fallback unknown-permission group omitted from sharing");
      // Mentions keep the unfiltered merge: picker groups still come back.
      Share.clearPickerCache();
      return Share.mergeShareSuggest(api4, "", []);
    }).then((rows) => {
      assert.ok(rows.some((r) => String(r.id) === "41"), "mentions still merge fallback picker groups");
    });
  }).then(() => {
    // t364 r2: a fallback group explicitly marked can_share === true on the
    // membership row survives the shareOnly gate even when the permission
    // endpoint fails.
    Share.clearPickerCache();
    const api5 = async (path) => {
      if (path === "/api/v1/intel/lists/picker") {
        const err = new Error("not found");
        err.status = 404;
        throw err;
      }
      if (path === "/api/v1/intel/groups") return { groups: [] };
      if (path === "/api/v1/intel/groups/memberships") {
        return { groups: [{ id: 51, name: "Open Wing", visibility: "public", can_share: true }] };
      }
      if (path === "/api/v1/intel/share-groups") throw new Error("unavailable");
      if (path === "/api/v1/intel/lists") return { lists: [] };
      if (path === "/api/v1/intel/defaults") return { defaults: [] };
      throw new Error("unexpected " + path);
    };
    return Share.mergeShareSuggest(api5, "", [], { shareOnly: true }).then((rows) => {
      assert.ok(rows.some((r) => String(r.id) === "51"), "explicitly shareable fallback group kept under shareOnly");
    });
  }).then(() => {
    // t364 r2: picker load failure keeps citizens, orgs and groups explicitly
    // marked can_share === true; unknown and unshareable group rows drop.
    Share.clearPickerCache();
    const failing = async () => {
      const err = new Error("down");
      err.status = 500;
      throw err;
    };
    return Share.mergeShareSuggest(failing, "", [
      { type: "citizen", id: "Publius", label: "Publius" },
      { type: "organization", id: "SYNTHORG", label: "Synth Org" },
      { type: "group", id: "61", label: "Open Wing", can_share: true },
      { type: "group", id: "62", label: "Known Closed", can_share: false },
      { type: "group", id: "63", label: "Unknown Wing" },
      { type: "group", id: "64", label: "Ignored Wing", can_share: true, ignored: true },
    ], { shareOnly: true }).then((rows) => {
      const ids = rows.filter((r) => r.type === "group").map((r) => String(r.id));
      assert.deepStrictEqual(ids, ["61"], "only explicitly shareable, not ignored group rows survive load failure");
      assert.ok(rows.some((r) => r.type === "citizen" && r.id === "Publius"), "load failure keeps citizens");
      assert.ok(rows.some((r) => r.type === "organization" && r.id === "SYNTHORG"), "load failure keeps organizations");
    });
  }).then(() => {
    // t364 r2: the next successful load after a failure restores the full
    // shareable result: picker groups the failure pass dropped come back.
    Share.clearPickerCache();
    let down = true;
    const flaky = async (path) => {
      if (down && path === "/api/v1/intel/lists/picker") {
        const err = new Error("down");
        err.status = 500;
        throw err;
      }
      if (path === "/api/v1/intel/lists/picker") {
        return {
          groups: [
            { id: 65, name: "Recovered Wing", visibility: "public" },
            { id: 62, name: "Known Closed", visibility: "public", can_share: false },
          ],
          lists: [],
        };
      }
      throw new Error("unexpected " + path);
    };
    return Share.mergeShareSuggest(flaky, "", [
      { type: "group", id: "65", label: "Recovered Wing" },
    ], { shareOnly: true }).then((rows) => {
      assert.ok(!rows.some((r) => String(r.id) === "65"), "failed load omits the picker group it has not seen");
      down = false;
      return Share.mergeShareSuggest(flaky, "", [
        { type: "group", id: "65", label: "Recovered Wing" },
      ], { shareOnly: true });
    }).then((rows) => {
      assert.ok(rows.some((r) => String(r.id) === "65"), "next successful load restores normal results");
    });
  }).then(() => {
    // t364 r2: server suggest rows that are themselves marked unshareable or
    // ignored are dropped under shareOnly even when the picker lists them.
    Share.clearPickerCache();
    const api7 = async (path) => {
      if (path === "/api/v1/intel/lists/picker") {
        return {
          groups: [
            { id: 71, name: "Open Wing", visibility: "public" },
            { id: 72, name: "Marked Closed", visibility: "public", can_share: false },
            { id: 73, name: "Ignored Wing", visibility: "public", ignored_by_me: true },
          ],
          lists: [],
        };
      }
      throw new Error("unexpected " + path);
    };
    return Share.mergeShareSuggest(api7, "", [
      { type: "group", id: "72", label: "Marked Closed" },
      { type: "group", id: "73", label: "Ignored Wing" },
      { type: "group", id: "71", label: "Open Wing" },
    ], { shareOnly: true }).then((rows) => {
      const ids = rows.filter((r) => r.type === "group").map((r) => String(r.id));
      assert.deepStrictEqual(ids.sort(), ["71"], "suggest rows marked unshareable or ignored are dropped");
    });
  }).then(() => {
    // t364 r2: picker permission rows never mutate the shared data: Settings
    // reads the same loadPicker() result and must keep every group.
    Share.clearPickerCache();
    const api8 = async (path) => {
      if (path === "/api/v1/intel/lists/picker") {
        return {
          groups: [
            { id: 81, name: "Open Wing", visibility: "public" },
            { id: 82, name: "Ignored Wing", visibility: "public", ignored: true },
            { id: 83, name: "Closed Wing", visibility: "public", can_share: false },
          ],
          lists: [],
        };
      }
      throw new Error("unexpected " + path);
    };
    return Share.loadPicker(api8).then((data) => {
      assert.deepStrictEqual(data.groups.map((g) => String(g.id)), ["81", "82", "83"]);
      const rows = Share.shareGroupsFromPicker(data);
      assert.deepStrictEqual(rows.filter((r) => r.kind === "group").map((r) => String(r.id)), ["81", "82", "83"]);
      const shareRows = Share.shareGroupsFromPicker(data, { shareOnly: true });
      assert.deepStrictEqual(shareRows.filter((r) => r.kind === "group").map((r) => String(r.id)), ["81"]);
      // The default prefill never selects an unshareable default group.
      const pick = Share.shareGroupsFromPicker({
        source: "picker",
        groups: [
          { id: 84, name: "Closed Default", visibility: "public", can_share: false, is_default: true },
          { id: 81, name: "Open Wing", visibility: "public", is_default: true },
        ],
        lists: [],
      }, { shareOnly: true });
      assert.ok(pick.every((r) => !r.is_default || String(r.id) === "81"), "unshareable default never prefilled");
    });
  }).then(() => Share.hydrateGroupMembers(async (path) => {
    assert.strictEqual(path, "/api/v1/intel/groups");
    return {
      groups: [{
        id: 3,
        name: "Wing",
        members: [{ member_type: "organization", member_id: "ORG", label: "Org" }],
      }],
    };
  }, [{ id: 3, name: "Wing", visibility: "private" }])).then((rows) => {
    assert.strictEqual(Share.groupMembers(rows[0])[0].member_id, "ORG");
    return Share.hydrateGroupMembers(async () => {
      throw new Error("should not refetch when members already loaded");
    }, [{ id: 3, members: [] }]);
  }).then((rows) => {
    assert.deepStrictEqual(Share.groupMembers(rows[0]), []);
  }).then(() => {
    const src = fs.readFileSync(path.join(__dirname, "../src/renderer/contact-report.js"), "utf8");
    assert.ok(src.includes("Share with"), "contact reports use Share with");
    assert.ok(src.includes("Share Groups"), "contact typeahead mentions Share Groups");
    assert.ok(!src.includes(">Dissemination<") && !src.includes("Dissemination <"), "no leftover Dissemination labels");
    assert.ok(/mergeShareSuggest\(api, q, results, \{ shareOnly: true \}\)/.test(src), "contact share and contributor typeaheads filter to shareable groups");
    const streams = fs.readFileSync(path.join(__dirname, "../src/renderer/intel-streams.js"), "utf8");
    assert.ok(streams.includes("Share Groups") || streams.includes("share group"), "streams typeahead includes Share Groups");
    assert.ok(/mergeShareSuggest\(api, q, rows, \{ shareOnly: true \}\)/.test(streams), "streams destination typeahead filters to shareable groups, fallback included");
    const mention = fs.readFileSync(path.join(__dirname, "../src/renderer/mention.js"), "utf8");
    assert.ok(mention.includes("mergeShareSuggest"), "mentions merge eligible Share Groups");
    assert.ok(mention.includes("openProfile") && mention.includes("data-citizen-handle"), "mentions open Overlay search");
    const settings = fs.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
    assert.ok(settings.includes("Share Groups"), "Account panel names Share Groups");
    const app = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
    assert.ok(app.includes("fieldMarkup"), "intel notes reuse Share with field markup");
    assert.ok(app.includes("intel-note-actions"), "brief note editor has an action row");
    assert.ok(app.includes("data-autogrow"), "note textareas auto-grow instead of native resize");
    const contactsHtml = fs.readFileSync(path.join(__dirname, "../src/renderer/contacts.html"), "utf8");
    assert.ok(contactsHtml.includes("Share with"), "contacts note modal uses Share with");
    assert.ok(Share.fieldMarkup().includes("Share with") && !Share.fieldMarkup().includes("Dissemination"));
    assert.ok(Share.fieldMarkup().includes("share-with-label"), "Share with uses a labeled glass block");
    const pickerSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/share-group.js"), "utf8");
    assert.ok(pickerSrc.includes("Choose a Share Group"), "Share Group dropdown still present");
    // t364 r2: battle track share fields filter through mergeShareSuggest;
    // the recorders fields keep the unfiltered suggestPeople.
    const bt = fs.readFileSync(path.join(__dirname, "../src/renderer/battle-track-window.js"), "utf8");
    assert.ok(/mergeShareSuggest\(api, q, rows, \{ shareOnly: true \}\)/.test(bt), "battle track share suggestions filter to shareable groups");
    assert.ok(bt.includes("suggestSharePeople"), "battle track exports the filtered share suggester");
    // t364 r2/r3: data-view local suggestions filter groups against the
    // shareable set, and the sharing instant pass fails closed before the
    // first successful picker load.
    const dvSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/data-view.js"), "utf8");
    assert.ok(/shareableAllowIds\(\) \|\| new Set\(\)/.test(dvSrc), "sharing instant pass fails closed before the first successful load");
    assert.ok(/instant: \(q\) => shareInstantSuggest\(q\)/.test(dvSrc), "sharing picker binds the fail-closed instant pass");
    assert.ok(!dvSrc.includes("shareableGroupIdsFresh"), "no extra picker request per suggest round");
    const css = fs.readFileSync(path.join(__dirname, "../src/renderer/styles.css"), "utf8");
    assert.ok(css.includes(".intel-edit-note[hidden]"), "edit form stays hidden until Edit");
    assert.ok(css.includes("intel-ac-chip-org"), "org member chips have a distinct remove style");
    assert.ok(css.includes("#share-groups-panel [hidden]"), "share group editor/view honor hidden");
    assert.ok(css.includes(".sg-member-editor[hidden]"), "member editor hidden rule is class-scoped");
    console.log("share-group tests passed");
    console.log("# done test_share_group.js");
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
