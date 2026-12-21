// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const Mentions = require("../src/renderer/mention.js");

{
  const html = Mentions.formatBody(
    'ping @SynthCompassion after synthpilota called it',
    [{ mention_type: "citizen", mention_id: "SynthCompassion", token: "SynthCompassion" }],
    { overlay: true },
  );
  assert.ok(html.includes('data-citizen-handle="SynthCompassion"'), "overlay mentions open Overlay search");
  assert.ok(html.includes("intel-mention"), "mentions keep the teal token class");
  assert.ok(!html.includes("data-external"), "overlay mentions must not open an external browser");
  assert.ok(!html.includes("sentry.wildknightsquadron.com/citizens/"), "no web profile href in overlay mode");
}

{
  const org = Mentions.formatBody(
    "see @O:WILDKNIGHT",
    [{ mention_type: "organization", mention_id: "WILDKNIGHT", token: "WILDKNIGHT" }],
    { overlay: true },
  );
  assert.ok(org.includes('data-org-sid="WILDKNIGHT"'), "org mentions target Overlay org search");
}

{
  const web = Mentions.formatBody("hi @synthpilota", [{ mention_type: "citizen", mention_id: "synthpilota", token: "synthpilota" }], { overlay: false });
  assert.ok(web.includes('href="/citizens/synthpilota"'), "web mode still links to SENTRY-Web");
  assert.ok(!web.includes("data-citizen-handle"), "web mode does not emit overlay profile buttons");
}

{
  const group = Mentions.formatBody("via @G:watch", [{ mention_type: "group", mention_id: "9", token: "watch" }], { overlay: true });
  assert.ok(group.includes("intel-mention-group"), "share groups stay non-navigating tokens");
  assert.ok(!group.includes("data-citizen-handle"), "group mentions do not open a citizen brief");
}

{
  const xss = Mentions.formatBody('hello <script>alert(1)</script> @synthpilota', [], { overlay: true });
  assert.ok(xss.includes("&lt;script&gt;"), "note bodies stay escaped");
  assert.ok(!xss.includes("<script>alert"), "raw script tags cannot land in mention HTML");
}

{
  const btn = Mentions.profileControl("citizen", "synthpilota", "synthpilota", { overlay: true });
  assert.ok(btn.includes('data-citizen-handle="synthpilota"'));
  assert.ok(btn.includes("intel-mention"));
}

{
  assert.strictEqual(Mentions.avatarImg("data:image/svg+xml;base64,eA==", "x"), "", "svg data avatars dropped");
  assert.ok(Mentions.avatarImg("data:image/png;base64,eA==", "x").includes("intel-avatar"));
}

console.log("mention tests passed");
console.log("# done test_mention.js");
