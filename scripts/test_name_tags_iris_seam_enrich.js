// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// (OPT-138-19B): IRIS chain check part 2 of 3 - the seam.
// Proves only the SECOND LINK of the chain: the detections part 1 ()
// confirmed leave the reader (ocr.js onTags) and go through the app.js
// enrichment added by - main org, aux orgs, intel tags, reputation,
// org activities, and each tag's detection type - with their positions (x, y)
// and source kept. Drawing is checked by part 3 ( chain), not here.

// Required cases from the ticket:
// 1. The two part-1 detections (SynthPilotA at frame fraction x 0.40 y 0.50
// as a target, SynthPilotB at x 0.20 y 0.30 from global chat) are fed
// through the REAL app.js enrichment slices (onTags -> applyHud ->
// applyHudPass -> applyHudPassInner, plus the typeConfigFor..
// prepareOrgRecords helper block) in a vm, with the reader's stub worker
// detections entering through the real ocr.js onTags callback. SENTRY
// lookups are stubbed with fictional citizens; the enriched tags captured
// out of native.updateHud must keep each handle, x and y, carry the
// detection type the config expects (target vs globalChat), and carry
// the info fields the config selects.
// 2. Engine 'tesseract': the same stub detections through the tesseract
// world worker path; the enrichment result is compared field for field.

// Pattern: the scripts/test_name_tags_iris_seam_reader.js stub-worker
// harness (vm sandbox over src/renderer/ocr.js with TEST_HARNESS flipped) plus
// the scripts/test_name_tag_real_info.js real-app.js-slice harness.
// No game frames, screenshots, Game.log lines or real names anywhere: the
// stub worker returns detections directly and the SENTRY lookups are stubbed
// with fictional citizens (SynthPilotA/B, SYNTH* orgs).

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const Budget = require("../src/renderer/ocr-budget");
const NameParse = require("../src/renderer/name-parse");
const ChatRegion = require("../src/renderer/chat-region");
const NameTagInfo = require("../src/renderer/name-tag-info");
const NameTagType = require("../src/renderer/name-tag-type");
const IntelTags = require("../src/renderer/intel-tags");
const OrgActivities = require("../src/renderer/org-activities");
const OverlayConfig = require("../src/main/overlay-config.js");

const root = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "src/renderer/app.js"), "utf8");
const diskSrc = fs.readFileSync(path.join(root, "src/renderer/ocr.js"), "utf8");
assert.ok(diskSrc.includes("const TEST_HARNESS = false;"), "production leaves TEST_HARNESS off");

const workersSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr-workers.js"), "utf8");
const ocrSrc = diskSrc.replace("const TEST_HARNESS = false;", "const TEST_HARNESS = true;");

// ─── the two synthetic detections (same shape as part 1) ───
const FRAME_W = 1920;
const FRAME_H = 1080;
const A = { handle: "SynthPilotA", fx: 0.40, fy: 0.50, fw: 0.05, fh: 0.04 };
const B = { handle: "SynthPilotB", fx: 0.20, fy: 0.30, fw: 0.05, fh: 0.04 };

function makeCanvas() {
  const ctx2d = {
    fillStyle: "#000",
    drawImage() {},
    fillRect() {},
    putImageData() {},
    getImageData(x, y, w, h) {
      const width = Math.max(1, Math.round(Number(w) || 1));
      const height = Math.max(1, Math.round(Number(h) || 1));
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = 48; data[i + 1] = 52; data[i + 2] = 60; data[i + 3] = 255;
      }
      return { data, width, height };
    },
  };
  return {
    width: 16,
    height: 16,
    getContext() { return ctx2d; },
    toDataURL() { return "data:image/png;base64,QQ=="; },
  };
}

function makeVideo() {
  return {
    videoWidth: FRAME_W,
    videoHeight: FRAME_H,
    muted: false,
    playsInline: false,
    srcObject: null,
    play: async () => {},
    pause() {},
  };
}

class ImageDataStub {
  constructor(data, w, h) {
    this.data = data;
    this.width = w;
    this.height = h == null ? data.length / (4 * w) : h;
  }
}

function installFakeTimers() {
  let now = 1_000_000;
  let nextId = 1;
  const timers = new Map();
  function setTimeoutFn(fn, ms) {
    const id = nextId++;
    timers.set(id, { id, fn, at: now + Math.max(0, Number(ms) || 0) });
    return id;
  }
  function clearTimeoutFn(id) { timers.delete(id); }
  function FakeDate(...args) {
    if (args.length === 0) return new Date(now);
    return new Date(...args);
  }
  FakeDate.now = () => now;
  FakeDate.parse = Date.parse;
  FakeDate.UTC = Date.UTC;
  return {
    now: () => now,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    Date: FakeDate,
    pending() { return [...timers.values()].sort((a, b) => a.at - b.at || a.id - b.id); },
    async advanceToNext() {
      const next = this.pending()[0];
      if (!next) throw new Error("no timers to fire");
      if (next.at > now) now = next.at;
      timers.delete(next.id);
      await next.fn();
    },
  };
}

function drain(n) {
  let p = Promise.resolve();
  for (let i = 0; i < (n || 30); i += 1) p = p.then(() => new Promise((r) => setImmediate(r)));
  return p;
}

// The two synthetic detections as one OCR-shaped reply (identical to part 1).
function detectionResult(spaceW, spaceH) {
  const w = Math.max(1, Number(spaceW) || FRAME_W);
  const h = Math.max(1, Number(spaceH) || FRAME_H);
  function line(spec, text) {
    return {
      text,
      confidence: 90,
      bbox: {
        x0: Math.round(spec.fx * w),
        y0: Math.round(spec.fy * h),
        x1: Math.round((spec.fx + spec.fw) * w),
        y1: Math.round((spec.fy + spec.fh) * h),
      },
      words: [],
    };
  }
  return {
    data: {
      text: `${A.handle} [GLOBAL] ${B.handle}: o7`,
      lines: [line(A, A.handle), line(B, `[GLOBAL] ${B.handle}: o7`)],
    },
  };
}

function emptyResult() {
  return { data: { text: "", lines: [] } };
}

function makeTessFactory(captures) {
  let seq = 0;
  return {
    create(kind) {
      const id = ++seq;
      const w = {
        id,
        kind,
        dead: false,
        recs: 0,
        async recognize(canvas, label) {
          w.recs += 1;
          captures.push({ kind, w: canvas.width, h: canvas.height });
          if (kind === "chat") return emptyResult();
          return detectionResult(canvas.width, canvas.height);
        },
        async terminate() { w.dead = true; },
      };
      return Promise.resolve(w);
    },
  };
}

function makeIrisStub(captures) {
  const state = { calls: 0 };
  return {
    state,
    worker() {
      return {
        async readFrame(frameBytes, width, height, windowHeight) {
          captures.push({
            kind: "iris",
            w: width,
            h: height,
            windowHeight,
            bytes: frameBytes ? frameBytes.length : 0,
          });
          state.calls += 1;
          return detectionResult(width, height);
        },
        async terminate() {},
      };
    },
  };
}

async function loadReader(clock, logs) {
  const ctx = {
    window: { sentryOverlay: { appendLog: async (row) => { logs.push(row); } } },
    console,
    document: { createElement: () => makeCanvas() },
    ImageData: ImageDataStub,
    navigator: { mediaDevices: {} },
    OcrBudget: Budget,
    NameParse,
    ChatRegion,
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    Math, JSON, Promise, Uint8ClampedArray, Set, Map, Number, String, Boolean, Error,
  };
  vm.createContext(ctx);
  vm.runInContext(`${workersSrc}\n${ocrSrc}\nthis.NameReader = NameReader;`, ctx);
  return ctx.NameReader;
}

function startOpts(factory, iris, nameReaderEngine, onTags) {
  const opts = {
    video: makeVideo(),
    createWorker: (kind) => factory.create(kind),
    intervalMs: 800,
    onTags,
  };
  if (nameReaderEngine !== undefined) opts.nameReaderEngine = nameReaderEngine;
  if (iris) opts.createIrisWorker = () => Promise.resolve(iris.worker());
  return opts;
}

// ─── the app.js enrichment slices (real source) ───
// File order is applyHud, then applyHudPass + helpers + applyHudPassInner,
// then (later) the onTags callback inside setScanner. Slice each independently
// so a later callback cannot make the earlier pass look "unsliceable".

const segApplyHudStart = appJs.indexOf("async function applyHud(tags)");
const segApplyHudEnd = appJs.indexOf("// 0.1.118: shared-lookup subscription.");
// SPLIT-07G (): the enrichment pass (applyHudPass + helpers +
// applyHudPassInner) lives in hud-lookup-pipeline.js now; slice it there.
const pipeJs = fs.readFileSync(path.join(root, "src/renderer/hud-lookup-pipeline.js"), "utf8");
const segPassStart = pipeJs.indexOf("async function applyHudPass(");
const segPassEnd = pipeJs.length;
const segOnTagsStart = appJs.indexOf("onTags: (tags, err) =>");
assert.ok(segApplyHudStart >= 0 && segApplyHudEnd > segApplyHudStart, "applyHud is sliceable");
assert.ok(segPassStart >= 0 && segPassEnd > segPassStart, "the enrichment pass is sliceable");
assert.ok(segOnTagsStart >= 0, "the onTags seam is sliceable");
const segApplyHud = appJs.slice(segApplyHudStart, segApplyHudEnd);
const segPass = pipeJs.slice(segPassStart, segPassEnd);
const segOnTags = appJs.slice(segOnTagsStart);
assert.ok(segApplyHud.includes("applyHudPass(tags)"), "applyHud queues applyHudPass");
// SPLIT-07G (): typeConfigFor/prepareOrgRecords stayed in app.js; the
// pipeline slice now carries applyHudPass + applyHudPassInner.
assert.ok(segPass.includes("async function applyHudPassInner("), "applyHudPassInner is in the pass slice");

// The onTags seam is one object-property arrow in the NameReader.start opts.
// Extract its body by brace counting (strings/comments in it carry braces)
// and rewrap it as a named function so the chain can be driven directly.
function onTagsBodyOf(slice) {
  const arrow = slice.indexOf("=>");
  assert.ok(arrow >= 0, "the onTags seam is an arrow function");
  const open = slice.indexOf("{", arrow);
  assert.ok(open >= 0, "the onTags seam has a body");
  let depth = 0;
  for (let i = open; i < slice.length; i += 1) {
    const c = slice[i];
    if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return slice.slice(open + 1, i);
    }
  }
  throw new Error("unbalanced onTags body");
}
const onTagsBody = onTagsBodyOf(segOnTags);

// ─── stubbed SENTRY lookups: fictional citizens only ───

const BRIEF_A = {
  profile: { display_name: "SynthPilotA" },
  memberships: [
    { organization_sid: "SYNTHORG", is_main: true, visibility: "visible" },
    { organization_sid: "SYNTHORG2", is_main: false, visibility: "visible" },
  ],
};
const BRIEF_B = {
  profile: { display_name: "SynthPilotB" },
  memberships: [
    { organization_sid: "SYNTHORG", is_main: true, visibility: "visible" },
  ],
};
const INTEL_A = {
  own: { tags: ["Scout"] },
  summary: { note_count: 2, own_reputation: 70 },
};
const INTEL_B = { own: { tags: [] }, summary: { note_count: 0, incoming_reputation: 30 } };
const ORG_RECORD = { profile: { primary_activity: "Piracy" } };

function briefFor(handle) {
  const key = String(handle || "").toLowerCase();
  if (key === "synthpilotb") return BRIEF_B;
  if (key === "synthpilota") return BRIEF_A;
  return null;
}
function intelFor(handle) {
  const key = String(handle || "").toLowerCase();
  if (key === "synthpilotb") return INTEL_B;
  if (key === "synthpilota") return INTEL_A;
  return null;
}

// Per-type config: the config the enrichment must honour. target gets every
// field; globalChat gets mainOrg + orgActivities (so the aux-org and
// org-activity paths are proven for the chat tag too).
function configSpec() {
  return {
    nameReader: {
      enabled: true,
      types: {
        target: { enabled: true, fields: ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"], anchor: "right", layout: "stacked", gapPx: 4 },
        globalChat: { enabled: true, fields: ["mainOrg", "orgActivities"], anchor: "top", layout: "stacked", gapPx: 4 },
        party: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
        nearby: { enabled: false, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
      },
    },
  };
}

function typeSpecOf(types, typeId) {
  const t = types[typeId];
  return t ? t.fields.slice() : [];
}

// ─── one full pass: ocr.js stub detections -> app.js enrichment ───

async function runChain(engine) {
  const clock = installFakeTimers();
  const readerLogs = [];
  const NR = await loadReader(clock, readerLogs);
  const captures = [];
  const factory = makeTessFactory(captures);
  const iris = makeIrisStub(captures);

  const hudCalls = [];
  const recorded = [];
  const orgCalls = [];
  const intelCalls = [];
  const SentryApi = {
    isBusy: () => false,
    isConfirmedCitizen: (brief) => Boolean(brief && brief.profile),
    mainMembership: (list) => (Array.isArray(list) ? list.find((m) => m.is_main) || list[0] || null : null),
    citizen: async (name) => briefFor(name),
    org: async (sid) => { orgCalls.push(sid); return ORG_RECORD; },
    intel: async (kind, handle) => { intelCalls.push(handle); return intelFor(handle); },
    // HUD paint paths call this; the enrichment slice must not need a real CDN.
    avatar: () => "",
  };
  const native = {
    updateHud: async (payload) => { hudCalls.push(payload); },
    recordContacts: async (rows) => { recorded.push(...rows); },
    listContacts: async () => [],
  };

  const timers = [];
  const passLogs = [];
  const ctx = {
    window: { sentryOverlay: {}, SentryApi },
    console,
    state: {
      overlayConfig: OverlayConfig.normalize(configSpec()),
      settings: { scannerEnabled: true, tagPlacement: "right", readerSlots: {}, autoOpenTargeted: false },
      readerAllowed: true,
      ocrIgnore: new Set(),
      ocrReported: new Set(),
      briefCache: new Map(),
      deferredLookups: new Map(),
      hudPass: null,
      hudQueued: null,
    },
    SentryApi,
    native,
    NameTagInfo,
    NameTagType,
    IntelTags,
    OrgActivities,
    IS_READER_HOST: false,
    Date: clock.Date,
    Math, JSON, Promise, Set, Map, Array, Object, String, Number, Boolean, Error, Uint8ClampedArray,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    readerLog: (level, msg) => { passLogs.push({ level, msg }); },
    noteOcrVotes: () => {},
    pollPendingNames: async () => {},
    mergeDeferredLookups: (tags) => tags,
    reportOcrNegative: () => {},
    lookupWithVariants: async (tag) => {
      const brief = briefFor(tag && tag.handle);
      if (!brief) { const e = new Error("not found"); e.status = 404; throw e; }
      return brief;
    },
    deferLookup: () => false,
    contactsBus: null,
    renderCitizen: () => {},
    loadBrief: () => {},
    setScanState: () => {},
  };
  vm.createContext(ctx);
  // SPLIT-07G (): seed the sandbox with the app.js state+redraw+helpers
  // block first (the pipeline pass references it across the file boundary,
  // exactly like the HTML hosts), then the pipeline pass, then applyHud.
  const stateStart = appJs.indexOf("function partyHandlesFromContacts(");
  const stateEnd = appJs.indexOf("const READER_STUCK_TEXT");
  assert.ok(stateStart >= 0 && stateEnd > stateStart, "the app.js state+redraw block is sliceable");
  vm.runInContext(appJs.slice(stateStart, stateEnd), ctx);
  const glue = [
    segApplyHud,
    segPass,
    `function readerOnTags(tags, err) {\n${onTagsBody}\n}`,
    "this.readerOnTags = readerOnTags;",
    "this.applyHud = applyHud;",
    "this.applyHudPass = applyHudPass;",
    "this.applyHudPassInner = applyHudPassInner;",
  ].join("\n");
  vm.runInContext(glue, ctx);

  const scans = [];
  const opts = startOpts(factory, engine === "iris" ? iris : null, engine, (tags, err) => {
    scans.push({ tags: Array.isArray(tags) ? tags : [], err: err || null });
    ctx.readerOnTags(tags, err);
  });
  await NR.start("test", opts);
  await clock.advanceToNext();
  await drain(30);
  await NR.stop();
  // Let the enrichment (fire-and-forget applyHud) settle.
  await drain(30);
  return { NR, captures, scans, hudCalls, recorded, orgCalls, intelCalls, timers, passLogs };
}

function findByHandle(tags, handle) {
  return tags.find((t) => String(t.handle || "").toLowerCase() === handle.toLowerCase()) || null;
}

function near(a, b, tol, what) {
  assert.ok(Math.abs(a - b) <= tol, `${what}: expected ${b} within ${tol}, got ${a}`);
}

function infoTextsByField(tags, handle) {
  const tag = findByHandle(tags, handle);
  assert.ok(tag, `enriched payload carries ${handle}`);
  const byField = {};
  for (const line of tag.info || []) {
    if (!byField[line.field]) byField[line.field] = [];
    byField[line.field].push(line.text);
  }
  return byField;
}

function assertEnrichedPair(tags, engine) {
  assert.strictEqual(tags.length, 2, `${engine}: exactly two enriched tags reached the HUD`);
  const a = findByHandle(tags, A.handle);
  const b = findByHandle(tags, B.handle);
  assert.ok(a, `${engine}: SynthPilotA was enriched`);
  assert.ok(b, `${engine}: SynthPilotB was enriched`);

  // Positions kept (fractions of the frame, part-1 tolerance).
  near(a.x, A.fx, 1 / FRAME_W, `${engine} SynthPilotA x kept`);
  near(a.y, A.fy, 1 / FRAME_H, `${engine} SynthPilotA y kept`);
  near(b.x, B.fx, 1 / FRAME_W, `${engine} SynthPilotB x kept`);
  near(b.y, B.fy, 1 / FRAME_H, `${engine} SynthPilotB y kept`);
  near(a.w, A.fw, 1 / FRAME_W, `${engine} SynthPilotA w kept`);
  near(a.h, A.fh, 1 / FRAME_H, `${engine} SynthPilotA h kept`);
  near(b.w, B.fw, 1 / FRAME_W, `${engine} SynthPilotB w kept`);
  near(b.h, B.fh, 1 / FRAME_H, `${engine} SynthPilotB h kept`);

  // Source kept so the classifier can tell target from global chat.
  assert.strictEqual(a.source, "target", `${engine} SynthPilotA kept source 'target'`);
  assert.strictEqual(b.source, "chat-global", `${engine} SynthPilotB kept source 'chat-global'`);
  assert.strictEqual(b.channel, "GLOBAL", `${engine} SynthPilotB kept channel 'GLOBAL'`);

  // Detection types the config expects.
  assert.strictEqual(a.type, "target", `${engine}: SynthPilotA classified as target`);
  assert.strictEqual(b.type, "globalChat", `${engine}: SynthPilotB classified as globalChat`);

  // Handles kept.
  assert.strictEqual(a.handle, A.handle);
  assert.strictEqual(b.handle, B.handle);

  // Raw records are stripped from the payload; only built lines travel.
  assert.ok(!("brief" in a), `${engine}: the payload strips the raw brief`);
  assert.ok(!("intel" in a), `${engine}: the payload strips the raw intel`);
  assert.ok(!("orgRecords" in a), `${engine}: the payload strips the raw org records`);

  // Info fields the config selects:
  // target: mainOrg SYNTHORG + auxOrgs SYNTHORG2 + intelTags Scout + reputation
  // Rep 70 + orgActivities Piracy.
  const ai = infoTextsByField(tags, A.handle);
  assert.deepStrictEqual(ai.mainOrg, ["SYNTHORG"], `${engine}: target mainOrg line`);
  assert.deepStrictEqual(ai.auxOrgs, ["SYNTHORG2"], `${engine}: target auxOrgs line`);
  assert.deepStrictEqual(ai.intelTags, ["Scout"], `${engine}: target intelTags line`);
  assert.deepStrictEqual(ai.reputation, ["Rep 70"], `${engine}: target reputation line`);
  assert.deepStrictEqual(ai.orgActivities, ["SYNTHORG: Piracy"], `${engine}: target orgActivities line`);

  // globalChat selects mainOrg + orgActivities only: no intelTags/reputation
  // lines even though the citizen has intel data.
  const bi = infoTextsByField(tags, B.handle);
  assert.deepStrictEqual(bi.mainOrg, ["SYNTHORG"], `${engine}: globalChat mainOrg line`);
  assert.deepStrictEqual(bi.orgActivities, ["SYNTHORG: Piracy"], `${engine}: globalChat orgActivities line`);
  assert.ok(!bi.intelTags, `${engine}: globalChat carries no intelTags (not selected)`);
  assert.ok(!bi.reputation, `${engine}: globalChat carries no reputation (not selected)`);
  assert.ok(!bi.auxOrgs, `${engine}: globalChat carries no auxOrgs (not selected)`);
}

(async () => {
  const keepAlive = setInterval(() => {}, 1 << 30);

  let irisTags = null;
  let tessTags = null;

  // --- Case 1: engine 'iris': part-1 detections -> enriched HUD tags ----
  {
    const { NR, captures, scans, hudCalls, recorded, orgCalls, intelCalls, passLogs } = await runChain("iris");
    const irisCaps = captures.filter((c) => c.kind === "iris");
    assert.ok(irisCaps.length >= 1, "iris: stub worker ran one pass");
    assert.strictEqual(captures.filter((c) => c.kind === "world").length, 0, "iris: no tesseract world read");
    assert.strictEqual(NR._test.engine(), "iris", "iris: engine stayed iris");

    const pass = scans.find((s) => s.tags.length > 0);
    assert.ok(pass, "iris: onTags received the two detections");
    assert.strictEqual(pass.tags.length, 2, "iris: both detections left the reader");

    assert.ok(hudCalls.length >= 1,
      `iris: the enrichment sent at least one updateHud; readerLog=${JSON.stringify(passLogs)}`);
    const tags = hudCalls[hudCalls.length - 1].tags;
    assertEnrichedPair(tags, "iris");
    irisTags = tags;

    // Contacts recorded with the reader origin (shared intel origin).
    const aRec = recorded.find((r) => String(r.handle || "").toLowerCase() === A.handle.toLowerCase());
    const bRec = recorded.find((r) => String(r.handle || "").toLowerCase() === B.handle.toLowerCase());
    assert.ok(aRec, "iris: SynthPilotA recorded as a contact");
    assert.ok(bRec, "iris: SynthPilotB recorded as a contact");
    assert.strictEqual(aRec.origin, "hud", "iris: target origin is hud");
    assert.strictEqual(bRec.origin, "global_chat", "iris: global chat origin is global_chat");

    // The fields union drove exactly the lookups it needed: org records for
    // orgActivities (both types select it), intel for reputation/intelTags.
    assert.deepStrictEqual([...new Set(orgCalls)].sort(), ["SYNTHORG", "SYNTHORG2"],
      "iris: org records fetched for both orgs, no others");
    assert.ok(intelCalls.length >= 2, "iris: intel looked up for the enriched citizens");
  }

  // --- Case 2: engine 'tesseract': same result ---------------------------
  {
    const { captures, scans, hudCalls, passLogs } = await runChain("tesseract");
    const world = captures.filter((c) => c.kind === "world");
    assert.ok(world.length >= 1, "tesseract: world worker ran");
    const pass = scans.find((s) => s.tags.length > 0);
    assert.ok(pass, "tesseract: onTags received the two detections");
    assert.strictEqual(pass.tags.length, 2, "tesseract: both detections left the reader");

    assert.ok(hudCalls.length >= 1,
      `tesseract: the enrichment sent at least one updateHud; readerLog=${JSON.stringify(passLogs)}`);
    const tags = hudCalls[hudCalls.length - 1].tags;
    assertEnrichedPair(tags, "tesseract");
    tessTags = tags;
  }

  // Same stub detections through both engines: enrichment fields match.
  {
    assert.ok(irisTags && tessTags, "both engines produced enriched tags");
    function snapshot(tag) {
      return {
        handle: tag.handle,
        source: tag.source,
        channel: tag.channel,
        type: tag.type,
        targeted: tag.targeted,
        info: (tag.info || []).map((l) => ({ field: l.field, text: l.text })),
      };
    }
    const aIris = snapshot(findByHandle(irisTags, A.handle));
    const aTess = snapshot(findByHandle(tessTags, A.handle));
    const bIris = snapshot(findByHandle(irisTags, B.handle));
    const bTess = snapshot(findByHandle(tessTags, B.handle));
    assert.deepStrictEqual(aTess, aIris, "tesseract SynthPilotA enrichment matches iris");
    assert.deepStrictEqual(bTess, bIris, "tesseract SynthPilotB enrichment matches iris");
    near(findByHandle(tessTags, A.handle).x, findByHandle(irisTags, A.handle).x, 1 / FRAME_W, "tesseract vs iris SynthPilotA x");
    near(findByHandle(tessTags, A.handle).y, findByHandle(irisTags, A.handle).y, 1 / FRAME_H, "tesseract vs iris SynthPilotA y");
    near(findByHandle(tessTags, B.handle).x, findByHandle(irisTags, B.handle).x, 1 / FRAME_W, "tesseract vs iris SynthPilotB x");
    near(findByHandle(tessTags, B.handle).y, findByHandle(irisTags, B.handle).y, 1 / FRAME_H, "tesseract vs iris SynthPilotB y");
  }

  await drain(10);
  clearInterval(keepAlive);
  console.log("# done test_name_tags_iris_seam_enrich.js");
})().catch((err) => {
  console.error("not ok test_name_tags_iris_seam_enrich.js");
  console.error(err && (err.stack || err.message || err));
  process.exitCode = 1;
});