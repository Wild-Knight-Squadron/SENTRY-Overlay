// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * (DEV-NEXT-TAG-1): org tags in Star Citizen global chat used to
 * appear for a few seconds and then stop displaying. Two causes, both fixed
 * in src/renderer/app.js with the new src/renderer/tag-retention.js helper:
 *
 * 1. The org-records redraw (fires ~2 s after a pass) sent ONLY the orgSids
 * subset, and the overlay replaces its whole tag set with every payload,
 * so every other tag dropped about two seconds after it appeared. The
 * redraw must repaint the FULL latest tag set.
 * 2. A name a pass missed (SENTRY backoff, OCR drop) lost its tag
 * immediately. A short hold window (TAG_HOLD_MS, longer than one scan
 * interval) now keeps the last tag until the name is seen again, expires,
 * or is explicitly cleared (scanner off, sign-out, reader stop).
 *
 * Synthetic fixtures only: SynthPilotA/B/C and SYNTHORG.
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const T = require("../src/renderer/tag-retention.js");

const root = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "src/renderer/app.js"), "utf8");
// SPLIT-07G (): the HUD lookup pipeline (the pass that stamps retention)
// lives in its own file now; the redraw/hold-window state stays in app.js.
const pipeJs = fs.readFileSync(path.join(root, "src/renderer/hud-lookup-pipeline.js"), "utf8");
// vm-context values carry different intrinsic prototypes; normalize to
// this realm before deepStrictEqual.
const asRealm = (v) => JSON.parse(JSON.stringify(v));

const A = { handle: "SynthPilotA", display: "SynthPilotA", type: "globalChat", info: [] };
const B = { handle: "SynthPilotB", display: "SynthPilotB", type: "globalChat", info: [] };
const C = { handle: "SynthPilotC", display: "SynthPilotC", type: "party", info: [] };
const t0 = 1_000_000;
const HOLD = T.DEFAULT_HOLD_MS;

// ─── helper: a missed pass inside the hold window keeps the tag ─────────

{
  const st = T.createRetention();
  T.applyPass(st, [A, B], t0);
  const kept = T.retainedTags(st, t0 + 1600, HOLD, [B]); // next pass saw only B
  assert.deepStrictEqual(kept.map((x) => x.handle), ["SynthPilotA"],
    "a name the pass missed keeps its last tag inside the hold window");
  const full = [B].concat(kept);
  assert.deepStrictEqual(full.map((x) => x.handle).sort(),
    ["SynthPilotA", "SynthPilotB"], "the payload is the full current set");
  // The kept entry is the exact last payload entry for that name.
  assert.strictEqual(kept[0], A, "the retained entry is the last payload tag");
}

// ─── helper: after the hold window the tag is dropped ────────────────────

{
  const st = T.createRetention();
  T.applyPass(st, [A], t0);
  assert.deepStrictEqual(
    T.retainedTags(st, t0 + HOLD - 1, HOLD, []), [A],
    "just inside the hold window the tag is kept");
  assert.deepStrictEqual(
    T.retainedTags(st, t0 + HOLD, HOLD, []), [],
    "once the hold window has passed and the name is not seen again, it drops");
  assert.strictEqual(st.map.size, 0, "expired entries are pruned from the state");
}

// ─── helper: an explicit clear removes everything at once ────────────────

{
  const st = T.createRetention();
  T.applyPass(st, [A, B, C], t0);
  T.clear(st);
  assert.deepStrictEqual(T.retainedTags(st, t0 + 1000, HOLD, []), [],
    "clear (scanner off / sign-out / reader stop) removes all retained tags");
  assert.strictEqual(st.map.size, 0);
}

// ─── helper: being seen again restarts the hold window ───────────────────

{
  const st = T.createRetention();
  T.applyPass(st, [A], t0);
  assert.deepStrictEqual(T.retainedTags(st, t0 + 4000, HOLD, []), [A],
    "missed at t0+4s, still inside the window");
  T.applyPass(st, [A], t0 + 4500); // seen again on a later pass
  assert.deepStrictEqual(
    T.retainedTags(st, t0 + 4500 + HOLD - 1, HOLD, []), [A],
    "the hold window restarts from the newest pass");
  assert.deepStrictEqual(
    T.retainedTags(st, t0 + 4500 + HOLD, HOLD, []), [],
    "and still expires after the full window");
}

// ─── helper: names the reader flags as gone are retired immediately ──────

{
  const st = T.createRetention();
  T.applyPass(st, [A, B], t0);
  T.retire(st, [{ handle: "SynthPilotA", deferred: true }]);
  T.retire(st, [{ handle: " SYNTHPILOTB ", tag: false }]);
  assert.deepStrictEqual(T.retainedTags(st, t0 + 1000, HOLD, []), [],
    "deferred / look-up-only names do not linger in the hold window");
  assert.strictEqual(st.map.size, 0);
}

// ─── helper: key normalization ───────────────────────────────────────────

{
  assert.strictEqual(T.keyOf({ handle: "  SynthPilotA " }), "synthpilota");
  assert.strictEqual(T.keyOf({ handle: "synthpilotb" }), T.keyOf({ handle: "SynthPilotB" }));
  assert.strictEqual(T.keyOf(null), "");
  assert.strictEqual(T.keyOf({}), "");
  // applyPass / retire ignore entries without a usable handle.
  const st = T.createRetention();
  T.applyPass(st, [A, { display: "NoHandle" }], t0);
  assert.strictEqual(st.map.size, 1, "entries without a handle are not tracked");
}

// ─── helper: repaint merge keeps the full base and never resurrects ──────

{
  const base = [A, B, C];
  const B2 = { ...B, info: ["b-updated"] };
  const full = T.repaintWith(base, [B2]);
  assert.strictEqual(full.length, 3, "the repaint keeps every base tag");
  assert.strictEqual(full[0], A, "untouched base tags keep their entry");
  assert.deepStrictEqual(full[1], B2, "the updated entry replaces its base entry");
  assert.strictEqual(full[2], C, "untouched base tags keep their entry (2)");
  const Z = { handle: "SynthPilotZ", info: ["z"] };
  assert.deepStrictEqual(T.repaintWith(base, [Z]), base,
    "an updated tag that is not in the base is not resurrected");
  assert.deepStrictEqual(T.repaintWith([], [Z]), [Z],
    "with no full payload sent yet, the updated tags are the current set");
}

// ─── app.js wiring: the reader host uses the helper end to end ──────────

{
  // Every HUD payload the reader sends is a full set (no subset sends left).
  assert.strictEqual((pipeJs.match(/tags: outTags/g) || []).length, 0,
    "no subset updateHud sends remain");
  assert.ok((appJs.match(/tags: fullTags/g) || []).length >= 1
    && (pipeJs.match(/tags: fullTags/g) || []).length >= 1,
    "the pass and the org-records redraw both send the full tag set");

  // The pass merges retained tags into the payload.
  assert.ok(pipeJs.includes("TagRetention.applyPass"), "each pass stamps last-seen");
  assert.ok(pipeJs.includes("TagRetention.retainedTags"), "the pass reads the retained tags");
  assert.ok(pipeJs.includes("outTags.concat(retained)"), "retained tags join the payload");
  assert.ok(pipeJs.includes("t.deferred === true || t.tag === false"),
    "explicitly-gone names are retired, not retained");

  // The redraw repaints the last full payload.
  const redrawStart = appJs.indexOf("function scheduleOrgRecordsRedraw(");
  const redrawEnd = appJs.indexOf("const READER_STUCK_TEXT");
  assert.ok(redrawStart >= 0 && redrawEnd > redrawStart, "redraw block is sliceable");
  const redraw = appJs.slice(redrawStart, redrawEnd);
  assert.ok(redraw.includes("lastHudPayload"), "the redraw merges into the last full payload");
  assert.ok(redraw.includes("if (!base.length)"),
    "no full payload yet: the org tags are the current set");
  assert.ok(redraw.includes("lastHudPayload = fullTags"),
    "the redraw result becomes the new last full payload");
  assert.ok(redraw.includes("{ ...tag, info: u.info }"),
    "the redraw merge keeps the latest geometry and copies only the refreshed info lines");

  // The clear sites clear the retention.
  const clears = (appJs.match(/TagRetention\.clear\(tagRet\)/g) || []).length;
  assert.ok(clears >= 3, `scanner off, not-allowed and sign-out all clear retention (found ${clears})`);

  // Hold window in the suggested 4-6 s range, longer than the default scan.
  const holdMatch = appJs.match(/const TAG_HOLD_MS = (\d+)/);
  assert.ok(holdMatch, "TAG_HOLD_MS is declared in app.js");
  const holdMs = Number(holdMatch[1]);
  assert.ok(holdMs >= 4000 && holdMs <= 6000, "hold window is about 4-6 seconds");
  assert.ok(holdMs > 1600, "hold window is longer than the default scan interval");
  assert.ok(appJs.match(/const TAG_HOLD_MS =/g).length === 1, "hold window declared once");

  // Both reader hosts load the module before app.js.
  for (const htmlName of ["index.html", "reader.html"]) {
    const html = fs.readFileSync(path.join(root, "src/renderer", htmlName), "utf8");
    assert.ok(html.includes("tag-retention.js"), `${htmlName} loads tag-retention.js`);
    assert.ok(html.indexOf("tag-retention.js") < html.indexOf("app.js"),
      `${htmlName} loads tag-retention.js before app.js`);
  }
}

// ─── end to end (real app.js code in a sandbox): the redraw keeps the
// full previous payload, refreshed with the org activity lines ────────

const BRIEF_A = {
  profile: { display_name: "SynthPilotA", citizen_record: "#1" },
  memberships: [{ organization_sid: "SYNTHORG", is_main: true, visibility: "visible" }],
};
const BRIEF_B = {
  profile: { display_name: "SynthPilotB", citizen_record: "#2" },
  memberships: [],
};

function makeE2E() {
  const hudCalls = [];
  const timers = [];
  let orgState = "busy";
  let clockNow = 1_000_000;
  const DateStub = { now: () => clockNow };
  const NameTagInfo = {
    requiredLookups: (union) => ({
      intel: union.indexOf("intelTags") !== -1 || union.indexOf("reputation") !== -1,
      orgRecords: union.indexOf("orgActivities") !== -1,
    }),
    buildInfo: (spec) => {
      const out = [];
      if (spec && spec.orgRecords) {
        for (const sid of Object.keys(spec.orgRecords)) {
          const rec = spec.orgRecords[sid];
          for (const a of (rec && rec.activities) || []) {
            out.push({ field: "orgActivities", kind: "orgActivities", text: `${sid}: ${a}`, tone: "neutral" });
          }
        }
      }
      return out;
    },
  };
  const SentryApi = {
    isBusy: () => false,
    isConfirmedCitizen: (b) => Boolean(b && b.profile && b.profile.citizen_record),
    mainMembership: (ms) => (ms || []).find((m) => m && m.is_main) || null,
    intel: async () => null,
    org: (sid) => {
      if (orgState === "busy") {
        const e = new Error("SENTRY busy");
        e.busy = true;
        return Promise.reject(e);
      }
      return Promise.resolve({ activities: ["Piracy"] });
    },
  };
  const native = {
    updateHud: async (payload) => { hudCalls.push(payload); },
    recordContacts: async () => {},
    listContacts: async () => [],
    sendReaderDebug: async () => {},
  };
  const ctx = {
    state: {
      overlayConfig: {
        nameReader: {
          enabled: true,
          types: {
            target: { enabled: true, fields: ["mainOrg", "orgActivities"], anchor: "right", layout: "stacked", gapPx: 4 },
          },
        },
      },
      settings: { scannerEnabled: true, tagPlacement: "right", readerDebug: false },
      readerAllowed: true,
      ocrIgnore: new Set(),
      briefCache: new Map(),
      deferredLookups: new Map(),
    },
    SentryApi,
    native,
    NameTagInfo,
    NameTagType: { classifyTag: () => "target" },
    IntelTags: { combinedTagLabels: () => [] },
    TagRetention: T,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    readerLog: () => {},
    noteOcrVotes: () => {},
    pollPendingNames: async () => {},
    mergeDeferredLookups: (tags) => tags,
    reportOcrNegative: () => {},
    lookupWithVariants: async (tag) => (tag && tag.handle === "SynthPilotB" ? BRIEF_B : BRIEF_A),
    deferLookup: () => false,
    contactsBus: null,
    renderCitizen: () => {},
    loadBrief: () => {},
    Date: DateStub, Math, JSON, Promise, Set, Map, Array, Object, String, Number, Boolean, console,
  };
  vm.createContext(ctx);
  // SPLIT-07G (): the pipeline pass references app.js shared state
  // (hudAuthGen, isHudPassActive, scheduleOrgRecordsRedraw, lastHudPayload,
  // TAG_HOLD_MS, tagRet) across the file boundary, exactly like the HTML
  // hosts where hud-lookup-pipeline.js loads before app.js but calls happen
  // after both load. Seed the sandbox with the app.js redraw/state block
  // first, then the pipeline pass block.
  const stateStart = appJs.indexOf("function partyHandlesFromContacts(");
  const stateEnd = appJs.indexOf("const READER_STUCK_TEXT");
  assert.ok(stateStart >= 0 && stateEnd > stateStart, "the app.js state+redraw block is sliceable");
  vm.runInContext(appJs.slice(stateStart, stateEnd), ctx);
  const pipeStart = pipeJs.indexOf("function readerOrigin(");
  const pipeEnd = pipeJs.length;
  assert.ok(pipeStart >= 0 && pipeEnd > pipeStart, "the pipeline pass block is sliceable");
  vm.runInContext(pipeJs.slice(pipeStart, pipeEnd), ctx);
  vm.runInContext(
    `this.applyHudPassInner = applyHudPassInner;`
    + ` this.scheduleOrgRecordsRedraw = scheduleOrgRecordsRedraw;`,
    ctx
  );
  return { ctx, hudCalls, timers, setOrg: (state) => { orgState = state; }, setClock: (t) => { clockNow = t; } };
}

(async () => {
  const h = makeE2E();
  // Pass 1: both names read; org records not ready yet (SENTRY busy), so
  // the pass goes out without the activity lines and a redraw is queued.
  await h.ctx.applyHudPassInner([
    { handle: "SynthPilotA", x: 0.1, y: 0.2, w: 40, h: 12 },
    { handle: "SynthPilotB", x: 0.2, y: 0.3, w: 40, h: 12 },
  ]);
  assert.strictEqual(h.hudCalls.length, 1, "the pass sends one full payload");
  assert.strictEqual(h.timers.length, 1, "late org records queue one redraw");
  assert.ok(h.timers[0].ms <= 5000, "the redraw wait is bounded");
  const p1 = h.hudCalls[0].tags;
  assert.deepStrictEqual(
    asRealm(p1.map((t) => String(t.handle).toLowerCase()).sort()),
    ["synthpilota", "synthpilotb"], "the pass payload carries both tags");
  for (const t of p1) {
    assert.ok(!("brief" in t) && !("intel" in t) && !("orgRecords" in t),
      "raw records never travel in the payload");
  }

  // Org records arrive; the redraw fires.
  h.setOrg("ready");
  await h.timers[0].fn();
  assert.strictEqual(h.hudCalls.length, 2, "the late records trigger a second updateHud");
  const p2 = h.hudCalls[1].tags;
  const handles2 = asRealm(p2.map((t) => String(t.handle).toLowerCase()).sort());
  assert.deepStrictEqual(handles2, ["synthpilota", "synthpilotb"],
    "the redraw payload contains ALL tags from the previous full payload");
  const a2 = p2.find((t) => String(t.handle).toLowerCase() === "synthpilota");
  const b2 = p2.find((t) => String(t.handle).toLowerCase() === "synthpilotb");
  const a1 = p1.find((t) => String(t.handle).toLowerCase() === "synthpilota");
  const b1 = p1.find((t) => String(t.handle).toLowerCase() === "synthpilotb");
  assert.ok(Array.isArray(a2.info) && a2.info.some(
    (l) => l.field === "orgActivities" && /SYNTHORG: Piracy/.test(l.text)),
    "the org tag is repainted with the refreshed activity line");
  assert.deepStrictEqual(b2, b1, "the other tag is repainted unchanged");
  assert.strictEqual(b2.type, "target", "the repainted tag keeps its type");
  assert.ok(!("brief" in a2) && !("intel" in a2) && !("orgRecords" in a2),
    "the redraw payload strips the raw records");

  // review fix: a newer pass moves the org-tagged name before
  // the redraw timer fires. The redraw must keep the NEWER position from
  // the last full payload and only copy the refreshed org line - the old
  // merge ({ ...tag, ...u }) snapped the tag back to its old position.
  const h3 = makeE2E();
  await h3.ctx.applyHudPassInner([
    { handle: "SynthPilotA", x: 0.1, y: 0.2, w: 40, h: 12 },
  ]);
  assert.strictEqual(h3.hudCalls.length, 1, "pass 1 sends the full set");
  assert.strictEqual(h3.timers.length, 1, "pass 1 (org busy) queues the redraw");
  const aOld = h3.hudCalls[0].tags.find((t) => String(t.handle).toLowerCase() === "synthpilota");
  assert.strictEqual(aOld.x, 0.1, "pass 1 payload: A at the old position");

  // Org records become available; a newer pass then sees A at a new position.
  h3.setOrg("ready");
  await h3.ctx.applyHudPassInner([
    { handle: "SynthPilotA", x: 0.5, y: 0.6, w: 40, h: 12 },
  ]);
  assert.strictEqual(h3.hudCalls.length, 2, "pass 2 sends the full set at the newer position");
  assert.strictEqual(h3.timers.length, 1, "pass 2 (org ready) queues no second redraw");
  const aMoved = h3.hudCalls[1].tags.find((t) => String(t.handle).toLowerCase() === "synthpilota");
  assert.strictEqual(aMoved.x, 0.5, "pass 2 payload: A at the newer position");

  // Pass 1's redraw fires now: newer geometry plus the refreshed org line.
  await h3.timers[0].fn();
  assert.strictEqual(h3.hudCalls.length, 3, "the redraw sends the full set again");
  const aRedraw = h3.hudCalls[2].tags.find((t) => String(t.handle).toLowerCase() === "synthpilota");
  assert.strictEqual(aRedraw.x, 0.5, "the redraw keeps the newer x from the latest pass");
  assert.strictEqual(aRedraw.y, 0.6, "the redraw keeps the newer y from the latest pass");
  assert.ok(aRedraw.info.some(
    (l) => l.field === "orgActivities" && /SYNTHORG: Piracy/.test(l.text)),
    "and still carries the refreshed SYNTHORG activity line");

  // A redraw for a tag that is no longer in the last full payload must not
  // resurrect it (the name left the screen and the hold window expired).
  const h2 = makeE2E();
  await h2.ctx.applyHudPassInner([
    { handle: "SynthPilotA", x: 0.1, y: 0.2, w: 40, h: 12 },
    { handle: "SynthPilotB", x: 0.2, y: 0.3, w: 40, h: 12 },
  ]);
  assert.strictEqual(h2.hudCalls.length, 1, "pass 1 sends the full set");
  assert.strictEqual(h2.timers.length, 1, "pass 1 queues the org-records redraw");

  // A leaves the screen: the next pass sees only B, and the hold window
  // for A has fully elapsed, so the pass payload is just B.
  h2.setClock(1_000_000 + HOLD + 1);
  await h2.ctx.applyHudPassInner([
    { handle: "SynthPilotB", x: 0.2, y: 0.3, w: 40, h: 12 },
  ]);
  assert.strictEqual(h2.hudCalls.length, 2, "pass 2 sends");
  assert.deepStrictEqual(
    asRealm(h2.hudCalls[1].tags.map((t) => String(t.handle).toLowerCase())),
    ["synthpilotb"],
    "after the hold window, a name not seen again is gone from the payload");

  // Now the org records arrive and pass 1's redraw fires: A is no longer
  // in the last full payload, so it must not be resurrected.
  h2.setOrg("ready");
  await h2.timers[0].fn();
  assert.strictEqual(h2.hudCalls.length, 2, "the redraw sends nothing new");
  assert.deepStrictEqual(
    asRealm(h2.hudCalls[1].tags.map((t) => String(t.handle).toLowerCase())),
    ["synthpilotb"],
    "a tag that left the screen is not resurrected by the redraw");

  console.log("DEV-NEXT-TAG-1 name tag retention tests passed");
  console.log("# done test_name_tag_retention.js");
})().catch((err) => {
  console.error("not ok test_name_tag_retention.js");
  console.error(err && (err.stack || err.message || err));
  process.exitCode = 1;
});
