// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// REP-139-36 (): the Public/Private/Combined community-reputation view
// selector in the shared Overlay Configuration panel (OPT-138-10 component,
// mounted by the in-overlay Overlay Configuration window AND the Options tab).

// Acceptance checks:
// - the panel renders a Community reputation section: enable toggle (default
// off), one-line explanation, Public/Private/Combined selector, score/
// confidence/playstyle/conduct checkboxes, max tags;
// - pure changeFromEvent patches go through the real shared model
// (OverlayConfig.applyPatch) and land on the communityReputation branch;
// - while signed out, private and combined are disabled with a hint and a
// patch asking for them is refused;
// - both mounts (the in-overlay Overlay Configuration window and the Options
// tab) load the shared panel script and bind it to the same model API.
// No player data, no hosts: fictional handles only.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const Panel = require("../src/renderer/overlay-config-panel.js");
const OverlayConfig = require("../src/main/overlay-config.js");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const ingameHudHtml = read("src/renderer/ingame-hud.html");
const ingameHudJs = read("src/renderer/ingame-hud.js");
const settingsHtml = read("src/renderer/settings.html");
const settingsJs = read("src/renderer/settings.js");
const panelJs = read("src/renderer/overlay-config-panel.js");
const mainJs = read("src/main/main.js");

// ─── 1. the model keeps the communityReputation branch (dependency) ───

const model = OverlayConfig.normalize();
assert.deepStrictEqual(model.communityReputation, {
  enabled: false,
  view: "public",
  showScore: true,
  showConfidence: true,
  showPlaystyleTags: true,
  showConductTags: true,
  maxTags: 3,
}, "the shared model defaults match the ticket");

// ─── 2. the shared view carries signedIn (the selector gate) ───

assert.ok(mainJs.includes("signedIn: Boolean(settings.sessionToken)"),
  "overlayConfigView exposes signedIn so the panel can gate private/combined");

// ─── 3. renderHtml: the Community reputation section ───

const view = {
  config: model,
  hudEnabled: true,
  hudFeedTtlMs: 180000,
  configMode: false,
  signedIn: false,
};
const htmlSignedOut = Panel.renderHtml(view);
assert.ok(htmlSignedOut.includes('data-ocp-section="communityReputation"'),
  "the panel renders the Community reputation section");
assert.ok(htmlSignedOut.includes("Community reputation"), "section is named");
assert.ok(/off by default/i.test(htmlSignedOut), "one-line plain explanation present");
assert.ok(htmlSignedOut.includes('data-oc="overlayConfig.communityReputation.enabled"'),
  "enable toggle present");
// The enable toggle defaults to OFF: the rendered checkbox has no checked.
const enableRow = htmlSignedOut.split('data-oc="overlayConfig.communityReputation.enabled"')[0];
const enableInput = enableRow.slice(enableRow.lastIndexOf("<input"));
assert.ok(!/checked/.test(enableInput), "enable toggle renders unchecked by default");

// The view selector: Public/Private/Combined, signed out -> private/combined
// options disabled with the sign-in hint.
assert.ok(htmlSignedOut.includes('data-oc="overlayConfig.communityReputation.view"'),
  "view selector present");
assert.ok(htmlSignedOut.includes(">Public<"), "Public option present");
assert.ok(/Private/.test(htmlSignedOut) && /Combined/.test(htmlSignedOut),
  "Private and Combined options present");
assert.ok(htmlSignedOut.includes('value="private" selected disabled')
  || htmlSignedOut.includes('value="private" disabled'),
  "private option is disabled while signed out");
assert.ok(htmlSignedOut.includes(Panel.REP_SIGNED_OUT_HINT),
  "the hint text is the shared REP_SIGNED_OUT_HINT");

// The score/confidence/tags checkboxes and max tags.
for (const leaf of ["showScore", "showConfidence", "showPlaystyleTags", "showConductTags"]) {
  assert.ok(htmlSignedOut.includes(`data-oc="overlayConfig.communityReputation.${leaf}"`),
    `checkbox ${leaf} present`);
}
assert.ok(htmlSignedOut.includes('data-oc="overlayConfig.communityReputation.maxTags"'),
  "max tags control present");
assert.ok(htmlSignedOut.includes('value="3"'), "max tags default 3");

// ─── 4. signed in: the selector is enabled, no sign-in hint ───

const signedInView = { ...view, signedIn: true };
const htmlSignedIn = Panel.renderHtml(signedInView);
assert.ok(!htmlSignedIn.includes('value="private" disabled'),
  "private option is usable while signed in");
assert.ok(!htmlSignedIn.includes('value="combined" disabled'),
  "combined option is usable while signed in");
const hintIdx = htmlSignedIn.indexOf(`data-ocp-hint="overlayConfig.communityReputation.view"`);
assert.ok(hintIdx >= 0 && /hidden/.test(htmlSignedIn.slice(hintIdx, hintIdx + 120)),
  "the sign-in hint is hidden while signed in");

// ─── 5. changeFromEvent patches through the real shared model ───

const enabledPatch = Panel.changeFromEvent(signedInView, "overlayConfig.communityReputation.enabled", true);
assert.deepStrictEqual(enabledPatch, { overlayConfig: { communityReputation: { enabled: true } } },
  "enable toggle patches the model branch");
let next = OverlayConfig.applyPatch(model, enabledPatch.overlayConfig);
assert.strictEqual(next.communityReputation.enabled, true, "model accepts the enable patch");

const viewPatch = Panel.changeFromEvent(signedInView, "overlayConfig.communityReputation.view", "combined");
assert.deepStrictEqual(viewPatch, { overlayConfig: { communityReputation: { view: "combined" } } },
  "signed in, combined is allowed");
next = OverlayConfig.applyPatch(next, viewPatch.overlayConfig);
assert.strictEqual(next.communityReputation.view, "combined", "model accepts the view patch");

const scorePatch = Panel.changeFromEvent(signedInView, "overlayConfig.communityReputation.showScore", false);
assert.deepStrictEqual(scorePatch, { overlayConfig: { communityReputation: { showScore: false } } },
  "showScore patches the branch");
const tagsPatch = Panel.changeFromEvent(signedInView, "overlayConfig.communityReputation.maxTags", "5");
assert.deepStrictEqual(tagsPatch, { overlayConfig: { communityReputation: { maxTags: 5 } } },
  "maxTags patches the branch");
next = OverlayConfig.applyPatch(next, tagsPatch.overlayConfig);
assert.strictEqual(next.communityReputation.maxTags, 5, "model clamps/keeps maxTags");

// Refusals: unknown view, out-of-range maxTags, non-boolean, unknown path.
assert.strictEqual(Panel.changeFromEvent(signedInView, "overlayConfig.communityReputation.view", "secret"), null,
  "an unknown view is refused");
assert.strictEqual(Panel.changeFromEvent(signedInView, "overlayConfig.communityReputation.maxTags", "0"), null,
  "maxTags below 1 is refused");
assert.strictEqual(Panel.changeFromEvent(signedInView, "overlayConfig.communityReputation.maxTags", "11"), null,
  "maxTags above 10 is refused");
assert.strictEqual(Panel.changeFromEvent(signedInView, "overlayConfig.communityReputation.showScore", "yes"), null,
  "a non-boolean showScore is refused");
assert.strictEqual(Panel.changeFromEvent(signedInView, "overlayConfig.communityReputation", {}), null,
  "an unknown path is refused");

// ─── 6. signed out: private/combined are refused by the panel ───

assert.strictEqual(Panel.changeFromEvent(view, "overlayConfig.communityReputation.view", "private"), null,
  "signed out, private is refused");
assert.strictEqual(Panel.changeFromEvent(view, "overlayConfig.communityReputation.view", "combined"), null,
  "signed out, combined is refused");
assert.deepStrictEqual(
  Panel.changeFromEvent(view, "overlayConfig.communityReputation.view", "public"),
  { overlayConfig: { communityReputation: { view: "public" } } },
  "signed out, public stays usable");

// ─── 7. both mounts load and bind the shared panel to the same model ───

// In-overlay Overlay Configuration window (OPT-138-10 / ticket 1084).
assert.ok(ingameHudHtml.includes('src="overlay-config-panel.js'),
  "the in-overlay window loads the shared panel script");
assert.ok(ingameHudHtml.includes('id="overlay-config-window"'),
  "the in-overlay Overlay Configuration window exists");
assert.ok(ingameHudJs.includes("window.OverlayConfigPanel"),
  "the in-overlay window mounts the shared panel");
assert.ok(ingameHudJs.includes("native.getOverlayConfig") && ingameHudJs.includes("native.patchOverlayConfig"),
  "the in-overlay mount binds the shared model API");

// Options tab (OPT-138-13 / ticket 1085).
assert.ok(settingsHtml.includes('src="overlay-config-panel.js'),
  "the Options tab loads the shared panel script");
assert.ok(settingsHtml.includes('id="tab-overlayconfig"'),
  "the Options tab has the Overlay Configuration tab");
assert.ok(settingsJs.includes("window.OverlayConfigPanel"),
  "the Options tab mounts the shared panel");
assert.ok(settingsJs.includes("native.getOverlayConfig") && settingsJs.includes("native.patchOverlayConfig"),
  "the Options tab mount binds the same shared model API");
assert.ok(settingsJs.includes("ensureOverlayConfigTab"),
  "opening the tab mounts the panel exactly once");

// ─── 8. the panel source keeps the section wiring ───

for (const needle of [
  "renderCommunityReputationSection",
  "communityReputation",
  "REP_VIEWS",
  "REP_SIGNED_OUT_HINT",
]) {
  assert.ok(panelJs.includes(needle), `panel source references ${needle}`);
}

console.log("# done test_community_rep_view_selector.js");
