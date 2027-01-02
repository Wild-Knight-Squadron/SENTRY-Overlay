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

// t1424: a stored organization row wins over the implicit citizen default
// when the same text matches both a citizen handle and an org SID.
{
  const org = Mentions.formatBody(
    "see @SYNTHORG",
    [
      { mention_type: "citizen", mention_id: "synthorg", token: "SYNTHORG" },
      { mention_type: "organization", mention_id: "SYNTHORG", token: "SYNTHORG" },
    ],
    { overlay: true },
  );
  assert.ok(org.includes('data-org-sid="SYNTHORG"'), "org row wins the citizen/org tie");
  assert.ok(!org.includes('data-citizen-handle'), "citizen row is not rendered on the tie");
}

// t1424: a legacy stored citizen row still displays as stored; correcting the
// stored rows is a server-side matter (resolve_mentions), not a display guess.
{
  const legacy = Mentions.formatBody(
    "see @SYNTHORG",
    [{ mention_type: "citizen", mention_id: "synthorg", token: "SYNTHORG" }],
    { overlay: true },
  );
  assert.ok(legacy.includes('data-citizen-handle="synthorg"'), "stored citizen row renders as stored");
}

// t1424: a stored organization row wins over the implicit citizen default.
{
  const org = Mentions.formatBody(
    "see @SYNTHORG",
    [{ mention_type: "organization", mention_id: "SYNTHORG", token: "SYNTHORG" }],
    { overlay: false },
  );
  assert.ok(org.includes('href="/orgs/SYNTHORG"'), "org link keeps the SID casing");
}

// t1424: an explicit @C: prefix still forces the citizen row (disambiguation).
{
  const cit = Mentions.formatBody(
    "see @C:SYNTHORG",
    [{ mention_type: "citizen", mention_id: "synthorg", token: "SYNTHORG" }],
    { overlay: false },
  );
  assert.ok(cit.includes('href="/citizens/synthorg"'), "explicit citizen prefix keeps the citizen row");
}

// t1424: a stored group row still wins over the citizen default.
{
  const grp = Mentions.formatBody(
    "via @watch",
    [{ mention_type: "group", mention_id: "9", token: "watch" }],
    { overlay: true },
  );
  assert.ok(grp.includes("intel-mention-group"), "stored group row wins without a G: prefix");
}

// t1424: the picker writes the kind prefix itself for a plain @ query.
{
  const textarea = {
    value: "ping @SYNTHORG ",
    selectionStart: 12,
    setSelectionRange(a, b) { this.selStart = a; this.selEnd = b; },
    focus() {},
    dispatchEvent() {},
  };
  const ctx = Mentions.mentionQueryAt(textarea);
  assert.ok(ctx && ctx.kind === "" && !ctx.prefix, "plain @ query has no kind prefix");
  Mentions.insertMention(textarea, ctx, { type: "organization", id: "SYNTHORG" });
  assert.ok(textarea.value.includes("@O:SYNTHORG"), "org insert keeps the org choice");
  Mentions.insertMention(textarea, { ...ctx, start: 0, end: 0 }, { type: "citizen", id: "synthpilota" });
  assert.ok(textarea.value.includes("@synthpilota ") && !textarea.value.includes("@C:synthpilota"), "citizen insert stays kindless");
  Mentions.insertMention(textarea, { ...ctx, start: 0, end: 0, prefix: "O:" }, { type: "organization", id: "SYNTHORG" });
  assert.ok(textarea.value.includes("@O:SYNTHORG"), "explicit O: prefix passes through");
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

// t364: mentions keep the default UNFILTERED share-group merge. Mentions.suggest
// must call mergeShareSuggest without shareOnly so @-mentions can still name a
// group the user cannot share into (receiving intel from a group is unchanged).
{
  const src = require("fs").readFileSync(require("path").join(__dirname, "../src/renderer/mention.js"), "utf8");
  const calls = src.match(/mergeShareSuggest\(([^)]*)\)/g) || [];
  assert.ok(calls.length >= 2, "mentions merge share groups on both suggest paths");
  calls.forEach((call) => {
    assert.ok(!call.includes("shareOnly"), "mention merge never passes shareOnly: "+call);
  });
  assert.ok(!src.includes("shareOnly"), "mention.js has no shareOnly filtering at all");
}

console.log("mention tests passed");
console.log("# done test_mention.js");
