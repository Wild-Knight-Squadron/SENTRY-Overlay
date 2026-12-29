// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const IntelTags = require("../src/renderer/intel-tags");

{
  assert.strictEqual(IntelTags.tagLabel("Ally"), "Ally");
  assert.strictEqual(IntelTags.tagLabel({ tag: "JTF:A", from_org_sid: "WILDKNIGHT" }), "JTF:A");
  assert.strictEqual(IntelTags.tagLabel({ tag: "  UEE  " }), "UEE");
  assert.strictEqual(IntelTags.tagLabel({}), "");
  assert.strictEqual(IntelTags.tagLabel(null), "");
}

{
  const intel = {
    own: { tags: [] },
    org: {
      tags: [
        { tag: "Ally", from_org_sid: "WILDKNIGHT" },
        { tag: "JTF:A", org_sid: "WILDKNIGHT" },
        { tag: "UEE", inherited: true, via: "org", from_org_sid: "CVBG12" },
      ],
    },
    incoming: { tags: [] },
  };
  assert.deepStrictEqual(IntelTags.ownTagLabels(intel), []);
  assert.deepStrictEqual(IntelTags.combinedTagLabels(intel), ["Ally", "JTF:A", "UEE"]);
  assert.deepStrictEqual(IntelTags.combinedTags(intel).map((t) => t.kind), ["org", "org", "org"]);
}

{
  const intel = {
    own: { tags: ["scout", { tag: "Ally" }] },
    org: { tags: [{ tag: "ally", from_org_sid: "WILDKNIGHT" }, "pirate"] },
    incoming: { tags: [{ tag: "scout", from_group_id: 9 }, { tag: "vip" }] },
  };
  assert.deepStrictEqual(IntelTags.ownTagLabels(intel), ["scout", "Ally"]);
  assert.deepStrictEqual(IntelTags.combinedTagLabels(intel), ["scout", "Ally", "pirate", "vip"]);
  assert.deepStrictEqual(
    IntelTags.combinedTags(intel).map((t) => `${t.kind}:${t.label}`),
    ["own:scout", "own:Ally", "org:pirate", "incoming:vip"],
  );
}

{
  assert.deepStrictEqual(IntelTags.combinedTagLabels(null), []);
  assert.deepStrictEqual(IntelTags.combinedTagLabels({}), []);
}

console.log("intel-tags tests ok");
console.log("# done test_intel_tags.js");
