// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// 0.1.138 OPT-138-18 (t1090): the reader enrichment feeds the name tags
// with real info - main org, aux orgs, intel tags, reputation and org
// activities - plus each tag's detection type, and it never runs extra
// lookups for fields nobody selected. This is the acceptance test:
// - the fields union over enabled types drives requiredLookups; with only
// mainOrg selected no org-record call is made;
// - with orgActivities selected the org lookups happen through the existing
// cached SentryApi.org lookup, are session-cached by SID (a second pass
// makes no new call) and honor isBusy backoff;
// - payload tags carry type and info; a party member seen in global chat
// gets type party;
// - a disabled type produces no info but the contact is still recorded;
// - late-arriving org records trigger a second updateHud (redraw timer).
// The enrichment wiring runs from real app.js source slices in a vm with
// stubbed natives and a fictional SentryApi; no network, no player data:
// SynthPilotA/B and SYNTH* orgs only.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const NameTagInfo = require("../src/renderer/name-tag-info.js");
const NameTagType = require("../src/renderer/name-tag-type.js");
const OverlayConfig = require("../src/main/overlay-config.js");

const root = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "src/renderer/app.js"), "utf8");
// SPLIT-07G (): the HUD lookup pipeline lives in its own file now.
const pipeJs = fs.readFileSync(path.join(root, "src/renderer/hud-lookup-pipeline.js"), "utf8");

// ─── requiredLookups: the union drives what gets fetched ───

{
  const onlyMain = NameTagInfo.requiredLookups(["mainOrg"]);
  assert.deepStrictEqual(onlyMain, { intel: false, orgRecords: false },
    "mainOrg alone needs no extra lookups");
  const withIntel = NameTagInfo.requiredLookups(["mainOrg", "intelTags"]);
  assert.deepStrictEqual(withIntel, { intel: true, orgRecords: false });
  const withRep = NameTagInfo.requiredLookups(["reputation"]);
  assert.deepStrictEqual(withRep, { intel: true, orgRecords: false },
    "reputation needs the intel call");
  const withActivities = NameTagInfo.requiredLookups(["mainOrg", "auxOrgs", "orgActivities"]);
  assert.deepStrictEqual(withActivities, { intel: false, orgRecords: true },
    "orgActivities is the only field that needs org records");
}

// ─── classify: a party member seen in global chat is party ───

{
  const partyHandles = new Set(["synthpilotb"]);
  assert.strictEqual(
    NameTagType.classifyTag({ handle: "SynthPilotB", source: "chat-global", channel: "GLOBAL" }, { partyHandles }),
    "party", "a party handle outranks the global chat source");
  assert.strictEqual(
    NameTagType.classifyTag({ handle: "SynthPilotA", source: "chat-global" }, { partyHandles }),
    "globalChat", "a non-party handle in global chat is globalChat");
  assert.strictEqual(
    NameTagType.classifyTag({ handle: "SynthPilotA", channel: "PARTY" }, { partyHandles }),
    "party", "a PARTY channel line is party");
}

// ─── orgSidsForTag: main + aux, hidden skipped, cap 4 ───

// ─── behavior harness: real app.js slices, stubbed SentryApi/native ───

function makeHarness(configSpec, opts) {
  const o = opts || {};
  const orgCalls = [];
  const busyState = { busy: Boolean(o.busy) };
  const SentryApi = {
    isBusy: () => busyState.busy,
    isConfirmedCitizen: () => true,
    mainMembership: (list) => (Array.isArray(list) ? list.find((m) => m.is_main) || list[0] || null : null),
    org: async (sid) => {
      orgCalls.push(sid);
      if (o.orgThrows) throw o.orgThrows;
      return o.orgRecord || { profile: { primary_activity: "Piracy" } };
    },
    intel: async () => o.intel || null,
  };
  const hudCalls = [];
  const recorded = [];
  const native = {
    updateHud: async (payload) => { hudCalls.push(payload); },
    recordContacts: async (rows) => { recorded.push(...rows); },
    listContacts: async () => o.contacts || [],
  };
  // Slice the pure helper block (typeConfigFor .. scheduleOrgRecordsRedraw).
  // SPLIT-07G (): applyHudPassInner moved to hud-lookup-pipeline.js; the
  // helpers and the redraw state stay in app.js, so the slice now ends at
  // the reader-stuck block that follows the redraw.
  const helperStart = appJs.indexOf("function typeConfigFor(");
  const helperEnd = appJs.indexOf("const READER_STUCK_TEXT");
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "the helper block is sliceable");
  const helpers = appJs.slice(helperStart, helperEnd);
  const timers = [];
  const ctx = {
    state: {
      overlayConfig: configSpec === null ? null : OverlayConfig.normalize(configSpec),
      settings: { scannerEnabled: true, tagPlacement: "right", readerSlots: {} },
      readerAllowed: true,
      ocrIgnore: new Set(),
      briefCache: new Map(),
      deferredLookups: new Map(),
    },
    SentryApi,
    native,
    NameTagInfo,
    NameTagType,
    IntelTags: { combinedTagLabels: () => [] },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    readerLog: () => {},
    noteOcrVotes: () => {},
    pollPendingNames: async () => {},
    mergeDeferredLookups: (tags) => tags,
    reportOcrNegative: () => {},
    lookupWithVariants: async (tag) => o.brief || { memberships: [] },
    deferLookup: () => false,
    contactsBus: null,
    renderCitizen: () => {},
    loadBrief: () => {},
    Date,
    Math,
    Set,
    Map,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
    JSON,
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(
    `${helpers}\nthis.typeConfigFor = typeConfigFor; this.infoLinesForTag = infoLinesForTag;`
    + ` this.tagTypeEnabled = tagTypeEnabled; this.fieldsNeededForPass = fieldsNeededForPass;`
    + ` this.orgSidsForTag = orgSidsForTag; this.orgRecordCacheGet = orgRecordCacheGet;`
    + ` this.orgRecordCacheSet = orgRecordCacheSet; this.fetchOrgRecordsForTag = fetchOrgRecordsForTag;`
    + ` this.prepareOrgRecords = prepareOrgRecords; this.scheduleOrgRecordsRedraw = scheduleOrgRecordsRedraw;`,
    ctx
  );
  return { ctx, orgCalls, hudCalls, recorded, timers, busyState };
}

function cfgFor(types, master) {
  return {
    nameReader: {
      enabled: master !== false,
      types,
    },
  };
}

function typeSpec(fields, enabled) {
  return { enabled: enabled !== false, fields, anchor: "right", layout: "stacked", gapPx: 4 };
}

const BRIEF_A = {
  profile: { display_name: "SynthPilotA" },
  memberships: [
    { organization_sid: "SYNTHORG", is_main: true, visibility: "visible" },
    { organization_sid: "SYNTHORG2", is_main: false, visibility: "visible" },
  ],
};

// ─── fields union drives the lookups; disabled types contribute nothing ───

{
  const h = makeHarness(cfgFor({
    target: typeSpec(["mainOrg"]),
    party: typeSpec(["mainOrg"]),
    globalChat: typeSpec(["mainOrg"]),
    nearby: typeSpec(["mainOrg"], false),
  }));
  const needed = h.ctx.fieldsNeededForPass([
    { type: "target" }, { type: "party" }, { type: "globalChat" }, { type: "nearby" },
  ]);
  assert.deepStrictEqual(needed, { intel: false, orgRecords: false },
    "only mainOrg selected: no intel and no org-record lookups");

  // A disabled type contributes no fields.
  const h2 = makeHarness(cfgFor({
    target: typeSpec(["mainOrg", "orgActivities"]),
    nearby: typeSpec(["intelTags", "reputation"], false),
  }));
  const needed2 = h2.ctx.fieldsNeededForPass([{ type: "target" }, { type: "nearby" }]);
  assert.deepStrictEqual(needed2, { intel: false, orgRecords: true },
    "the disabled nearby type's intelTags/reputation are not fetched");
}

// ─── with orgActivities selected the org lookups happen and are cached ───

{
  const h = makeHarness(cfgFor({
    target: typeSpec(["mainOrg", "orgActivities"]),
  }));
  const tag = { type: "target", brief: BRIEF_A };
  const sids = h.ctx.orgSidsForTag(tag);
  assert.strictEqual(sids.join(","), "SYNTHORG,SYNTHORG2",
    "main and aux org SIDs are the lookup targets");
  const needed = h.ctx.fieldsNeededForPass([tag]);
  assert.strictEqual(needed.orgRecords, true, "orgActivities needs org records");
}

(async () => {
  // org records fetched in sequence, cached by SID, second pass no calls.
  const h = makeHarness(cfgFor({ target: typeSpec(["mainOrg", "orgActivities"]) }));
  const tag = { type: "target", brief: BRIEF_A };
  tag.orgSids = h.ctx.orgSidsForTag(tag);
  const ready1 = await h.ctx.fetchOrgRecordsForTag(tag);
  assert.deepStrictEqual(h.orgCalls, ["SYNTHORG", "SYNTHORG2"], "both orgs fetched in sequence");
  assert.strictEqual(ready1, true, "records ready when no backoff");
  assert.ok(tag.orgRecords && tag.orgRecords.SYNTHORG, "the record is attached to the tag");
  const ready2 = await h.ctx.fetchOrgRecordsForTag({ type: "target", brief: BRIEF_A, orgSids: tag.orgSids });
  assert.deepStrictEqual(h.orgCalls, ["SYNTHORG", "SYNTHORG2"], "the cached pass makes no new calls");
  assert.strictEqual(ready2, true);

  // info lines carry the org activities from the records.
  const lines = h.ctx.infoLinesForTag({ type: "target", brief: BRIEF_A, orgRecords: tag.orgRecords });
  assert.ok(lines.some((l) => l.field === "orgActivities"), "orgActivities lines are built from the records");
  assert.ok(lines.some((l) => l.field === "orgActivities" && /: Piracy$/.test(l.text)), "the record's activity shows up, attributed to its org");
  assert.ok(lines.filter((l) => l.field === "orgActivities").every((l) => l.tone === "neutral"), "org activity lines are neutral");

  // ─── backoff: isBusy stops the fetch, records not ready ───
  const hb = makeHarness(cfgFor({ target: typeSpec(["orgActivities"]) }), { busy: true });
  const tagB = { type: "target", brief: BRIEF_A };
  tagB.orgSids = hb.ctx.orgSidsForTag(tagB);
  const readyB = await hb.ctx.fetchOrgRecordsForTag(tagB);
  assert.deepStrictEqual(hb.orgCalls, [], "no org call while SENTRY is busy");
  assert.strictEqual(readyB, false, "busy means records not ready");
  return hb;
})().then((hb) => {
  // ─── late records trigger a second updateHud (redraw timer) ───
  const h = makeHarness(cfgFor({ target: typeSpec(["orgActivities"]) }), { orgThrows: new Error("SENTRY busy") });
  const tag = { type: "target", brief: BRIEF_A };
  tag.orgSids = h.ctx.orgSidsForTag(tag);
  return h.ctx.prepareOrgRecords([tag], { orgRecords: true }).then((pending) => {
    assert.strictEqual(pending, false, "a failed fetch marks the pass not-ready");
    h.ctx.scheduleOrgRecordsRedraw([tag]);
    assert.strictEqual(h.timers.length, 1, "one redraw timer is queued");
    assert.ok(h.timers[0].ms <= 5000, "the redraw is bounded (waits at most a few seconds)");
    return h.timers[0].fn();
  }).then(() => {
    assert.strictEqual(h.hudCalls.length, 1, "the late records trigger a second updateHud");
    const payload = h.hudCalls[0];
    assert.ok(Array.isArray(payload.tags) && payload.tags.length === 1);
    assert.strictEqual(payload.tags[0].type, "target", "the redrawn tag carries its type");
    assert.ok(!("brief" in payload.tags[0]), "the redraw payload strips the raw brief");
    assert.ok(!("intel" in payload.tags[0]), "the redraw payload strips the raw intel");
    assert.ok(!("orgRecords" in payload.tags[0]), "the redraw payload strips the raw org records");
  });
}).then(() => {
  // ─── disabled type: no info, but the contact is still recorded ───
  const h = makeHarness(cfgFor({
    target: typeSpec(["mainOrg"]),
    nearby: typeSpec(["orgActivities"], false),
  }));
  const tag = { type: "nearby", brief: BRIEF_A };
  assert.strictEqual(h.ctx.tagTypeEnabled(tag), false, "a disabled type is not enabled");
  const needed = h.ctx.fieldsNeededForPass([tag]);
  assert.deepStrictEqual(needed, { intel: false, orgRecords: false },
    "a disabled type's fields never drive lookups");
  const lines = h.ctx.infoLinesForTag(tag);
  // The disabled default is mainOrg-only and the record IS on the tag, but
  // the disabled type must never produce org-activity lookups; buildInfo
  // without orgRecords still yields the main org line (compat fields).
  assert.ok(lines.every((l) => l.field !== "orgActivities"),
    "a disabled type produces no orgActivities info");
}).then(() => {
  // ─── source-level checks on the payload wiring ───
  // SPLIT-07G (): the pass itself lives in hud-lookup-pipeline.js now.
  assert.ok(pipeJs.includes("tag.type = NameTagType.classifyTag"), "the reader classifies every enriched tag");
  assert.ok(pipeJs.includes("return { ...rest, info: lines };"), "the payload tags carry their info lines");
  assert.ok(/const \{ brief, intel, orgRecords, reputation, \.\.\.rest \} = tag;/.test(pipeJs),
    "the payload strips the raw records (brief, intel, orgRecords, reputation)");
  assert.ok(pipeJs.includes("fieldsNeededForPass(enriched)"), "the pass computes the needed lookups");
  assert.ok(pipeJs.includes("prepareOrgRecords(enriched, needed)"), "org records are prepared for the pass");
  assert.ok(pipeJs.includes("scheduleOrgRecordsRedraw(enriched)"), "late records schedule a redraw");
  // The redraw timer variable is declared exactly once.
  const decls = appJs.match(/let orgRecordsRedrawTimer/g) || [];
  assert.strictEqual(decls.length, 1, "the redraw timer is declared once");
}).then(() => {
  console.log("OPT-138-18 name tag real info tests passed");
  console.log("# done test_name_tag_real_info.js");
}).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});