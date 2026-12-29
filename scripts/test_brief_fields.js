// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const BriefFields = require("../src/renderer/brief-fields");

{
  const d = BriefFields.defaults("citizen");
  assert.ok(!d.some((f) => f.id === "intel"));
  assert.ok(d.find((f) => f.id === "reputation_slider").enabled);
  assert.ok(d.find((f) => f.id === "notes_feed").enabled);
  assert.ok(d.find((f) => f.id === "notes_add").enabled);
  assert.ok(d.find((f) => f.id === "tags_view").enabled);
  assert.ok(d.find((f) => f.id === "tags_edit").enabled);
  assert.ok(!d.some((f) => f.id === "notes"));
  assert.ok(!d.some((f) => f.id === "tags"));
  const enabled = d.filter((f) => f.enabled);
  const disabled = d.filter((f) => !f.enabled);
  assert.ok(d.slice(0, enabled.length).every((f) => f.enabled));
  assert.ok(d.slice(enabled.length).every((f) => !f.enabled));
  assert.ok(disabled.length);
}

{
  const legacy = [
    { id: "title", enabled: true },
    { id: "intel", enabled: true },
    { id: "links", enabled: true },
  ];
  const next = BriefFields.normalize("citizen", legacy);
  assert.ok(!next.some((f) => f.id === "intel"));
  for (const id of ["reputation_slider", "reputation_value", "tags_view", "tags_edit", "notes_feed", "notes_add"]) {
    assert.ok(next.find((f) => f.id === id));
  }
  assert.ok(!next.some((f) => f.id === "notes"));
  assert.ok(!next.some((f) => f.id === "tags"));
}

{
  const legacyTags = [
    { id: "title", enabled: true },
    { id: "tags", enabled: true },
    { id: "links", enabled: true },
  ];
  const next = BriefFields.normalize("citizen", legacyTags);
  assert.ok(!next.some((f) => f.id === "tags"));
  assert.strictEqual(next.find((f) => f.id === "tags_view").enabled, true);
  assert.strictEqual(next.find((f) => f.id === "tags_edit").enabled, true);
}

{
  const legacyNotes = [
    { id: "title", enabled: true },
    { id: "notes", enabled: true },
    { id: "links", enabled: true },
  ];
  const next = BriefFields.normalize("organization", legacyNotes);
  assert.ok(!next.some((f) => f.id === "notes"));
  assert.strictEqual(next.find((f) => f.id === "notes_feed").enabled, true);
  assert.strictEqual(next.find((f) => f.id === "notes_add").enabled, true);
}

{
  const list = BriefFields.defaults("citizen");
  const off = BriefFields.setEnabled(list, "title", false);
  const enabled = off.filter((f) => f.enabled);
  const disabled = off.filter((f) => !f.enabled);
  assert.strictEqual(disabled[0].id, "title");
  assert.ok(off.slice(0, enabled.length).every((f) => f.enabled));
}

console.log("brief-fields tests ok");
console.log("# done test_brief_fields.js");

{
  // org activities are catalogued, on by default, and added to saved layouts.
  const d = BriefFields.defaults("organization");
  assert.ok(d.find((f) => f.id === "primary_activity").enabled);
  assert.ok(d.find((f) => f.id === "secondary_activity").enabled);
  const saved = [{ id: "member_count", enabled: true }, { id: "description", enabled: false }];
  const next = BriefFields.normalize("organization", saved);
  assert.ok(next.find((f) => f.id === "primary_activity").enabled);
  assert.ok(next.find((f) => f.id === "secondary_activity").enabled);
}
