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
    const streams = fs.readFileSync(path.join(__dirname, "../src/renderer/intel-streams.js"), "utf8");
    assert.ok(streams.includes("Share Groups") || streams.includes("share group"), "streams typeahead includes Share Groups");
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
