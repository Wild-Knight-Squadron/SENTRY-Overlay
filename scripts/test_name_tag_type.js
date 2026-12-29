// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 (OPT-138-08): classify each detected name tag into a
// name-reader type. src/renderer/name-tag-type.js (pure, UMD):
// classifyTag(tag, ctx) -> "target" | "party" | "globalChat" | "nearby"
// with precedence target > party > globalChat > nearby. ctx.partyHandles is
// a Set of lower-cased handles (may be missing). TYPE_IDS must equal the
// nameReader type keys in the shared model (src/main/overlay-config.js).

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const NameTagType = require("../src/renderer/name-tag-type");
const OverlayConfig = require("../src/main/overlay-config");

// ─── 1. TYPE_IDS equals the shared model's type keys ───

{
  const modelKeys = Object.keys(OverlayConfig.DEFAULTS.nameReader.types);
  assert.deepStrictEqual([...NameTagType.TYPE_IDS].sort(), [...modelKeys].sort());
  assert.strictEqual(NameTagType.TYPE_IDS.length, 4);
  // Same order as the model defaults (globalChat, party, target, nearby).
  assert.deepStrictEqual([...NameTagType.TYPE_IDS], modelKeys);
}

// ─── 2. table test (10+ cases, synthetic handles) ───

{
  const party = new Set(["synthpilotb", "synth001"]);
  const cases = [
    // (a) target wins over everything.
    [{ handle: "SynthPilotA", source: "target", targeted: true }, party, "target"],
    [{ handle: "SynthPilotB", source: "world", targeted: true }, party, "target"], // party handle but target flag
    [{ handle: "SynthPilotB", source: "chat-global", targeted: true }, party, "target"], // party in global chat + targeted
    // (b) party: known handle (case-insensitive) or PARTY channel.
    [{ handle: "SynthPilotB", source: "chat", channel: "PARTY" }, party, "party"], // PARTY channel line
    [{ handle: "synthpilotb", source: "chat", channel: "LOCAL" }, party, "party"], // lower-cased handle match
    [{ handle: "SYNTH001", source: "nameplate" }, party, "party"], // mixed case handle in party set
    [{ handle: "SynthPilotA", source: "chat", channel: "GLOBAL" }, party, "nearby"], // not a global source; channel alone never makes globalChat
    [{ handle: "SynthPilotA", source: "chat-global", channel: "GLOBAL" }, party, "globalChat"], // party handle in global chat stays globalChat
    // (c) global chat.
    [{ handle: "Synth002", source: "chat-global", channel: "GLOBAL" }, party, "globalChat"],
    [{ handle: "Synth002", source: "chat-global" }, undefined, "globalChat"], // missing ctx still globalChat
    // (d) everything else -> nearby.
    [{ handle: "Synth003", source: "chat", channel: "LOCAL" }, party, "nearby"], // other chat channel
    [{ handle: "Synth003", source: "chat", channel: "SQUAD" }, party, "nearby"],
    [{ handle: "Synth003", source: "nameplate" }, party, "nearby"],
    [{ handle: "Synth003", source: "world" }, party, "nearby"],
    [{ handle: "Synth003", source: "chat" }, undefined, "nearby"], // no channel, no ctx
    // missing / junk inputs.
    [{}, party, "nearby"],
    [null, party, "nearby"],
    [{ handle: "SynthPilotA", source: "target" }, null, "target"], // null ctx
    [{ handle: "SynthPilotA", source: "chat", channel: "PARTY" }, { partyHandles: "not-a-set" }, "party"], // bad ctx.partyHandles
  ];
  for (const [tag, ctxOrSet, want] of cases) {
    const ctx = ctxOrSet === undefined ? undefined
      : ctxOrSet === null ? null
      : ctxOrSet instanceof Set ? { partyHandles: ctxOrSet }
      : ctxOrSet;
    assert.strictEqual(NameTagType.classifyTag(tag, ctx), want,
      `classifyTag(${JSON.stringify(tag)}) with ${JSON.stringify(ctx)} should be ${want}`);
  }
  // classifyTag never returns undefined for junk.
  assert.strictEqual(NameTagType.classifyTag(undefined, undefined), "nearby");
  assert.strictEqual(NameTagType.classifyTag({ targeted: false, source: "chat", channel: "PARTY" }, undefined), "party");
}

// ─── 3. exported surface ───

{
  assert.strictEqual(typeof NameTagType.classifyTag, "function");
  assert.ok(Object.isFrozen(NameTagType.TYPE_IDS));
}

// ─── 4. renderer wiring: both HTML hosts that load app.js also load the
// classifier (no unused file), and app.js consults it for every enriched tag.
// ───

{
  const root = path.join(__dirname, "..");
  for (const html of ["index.html", "reader.html"]) {
    const text = fs.readFileSync(path.join(root, "src/renderer", html), "utf8");
    assert.ok(text.includes("name-tag-type.js"),
      `${html} must load name-tag-type.js`);
    assert.ok(text.indexOf("name-tag-type.js") < text.indexOf("app.js"),
      `${html} must load name-tag-type.js before app.js`);
  }
  const app = fs.readFileSync(path.join(root, "src/renderer/app.js"), "utf8");
  // SPLIT-07G (): the pass that calls the classifier lives in
  // hud-lookup-pipeline.js now; partyHandlesFromContacts stays in app.js.
  const pipe = fs.readFileSync(path.join(root, "src/renderer/hud-lookup-pipeline.js"), "utf8");
  assert.ok(pipe.includes("NameTagType.classifyTag"), "the pipeline must call NameTagType.classifyTag");
  assert.ok(app.includes("partyHandlesFromContacts"), "app.js must build party handles from contact rows");
  // The party flag source is the contact row (row.party), not a new detector.
  const helper = app.slice(app.indexOf("function partyHandlesFromContacts"), app.indexOf("function hostileHandlesFromContacts"));
  assert.ok(helper.includes("row.party"), "party handles must come from the contact row party flag");
}

console.log("# done test_name_tag_type.js");