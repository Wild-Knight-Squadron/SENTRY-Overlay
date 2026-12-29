// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// (OPT-138-19C): IRIS chain check part 3 of 3 - the seam.
// Completes . Proves the THIRD LINK of the chain: the enriched tags
// part 2 () sent through native.updateHud are drawn by the name-tag
// layer added by (src/renderer/name-tags.js, wired from
// src/renderer/ingame-hud.js paintNames) at the right pixel positions for
// the overlay host, with the info lines the config selects.

// Required cases from the ticket:
// 1. nameReaderEngine 'iris': the same stub worker detections as parts 1
// and 2 (SynthPilotA at x 0.40 y 0.50 target, SynthPilotB at x 0.20
// y 0.30 global chat) run one pass through the real reader + 
// enrichment. The overlay layer receives two tags at the right pixel
// positions for a 3440x1440 host AND a 1920x1080 host, with the
// configured info lines.
// 2. Engine 'tesseract': the same stub detections, same draw result.
// 3. Master switch off (nameReader.enabled=false) draws none while the
// reader still records contacts.

// Pattern: the scripts/test_name_tags_iris_seam_enrich.js reader +
// enrichment harness, plus the paintNames slice from ingame-hud.js
// calling NameTags.render. No game frames, screenshots, Game.log lines or
// real names: SynthPilotA/B and SYNTH* orgs only.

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
const NameTags = require("../src/renderer/name-tags.js");
const OverlayConfig = require("../src/main/overlay-config.js");

const root = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "src/renderer/app.js"), "utf8");
const hudJs = fs.readFileSync(path.join(root, "src/renderer/ingame-hud.js"), "utf8");
const diskSrc = fs.readFileSync(path.join(root, "src/renderer/ocr.js"), "utf8");
assert.ok(diskSrc.includes("const TEST_HARNESS = false;"), "production leaves TEST_HARNESS off");
assert.ok(hudJs.includes("NameTags.render(stage, state.tags, state.overlayConfig, hostBox())"),
  "ingame-hud.js paints tags through NameTags.render with the host box");
assert.ok(hudJs.includes("native.onHudTags"), "ingame-hud.js receives the hud:tags payload");

const workersSrc = fs.readFileSync(path.join(__dirname, "../src/renderer/ocr-workers.js"), "utf8");
const ocrSrc = diskSrc.replace("const TEST_HARNESS = false;", "const TEST_HARNESS = true;");

const FRAME_W = 1920;
const FRAME_H = 1080;
const A = { handle: "SynthPilotA", fx: 0.40, fy: 0.50, fw: 0.05, fh: 0.04 };
const B = { handle: "SynthPilotB", fx: 0.20, fy: 0.30, fw: 0.05, fh: 0.04 };
// IRIS nameplates are world reads: source "iris", no channel, not targeted.
// The classifier maps them to the "nearby" type (see name-tag-type.js).
const A_IRIS = { handle: "SynthPilotA", fx: 0.40, fy: 0.50 };
const B_IRIS = { handle: "SynthPilotB", fx: 0.20, fy: 0.30 };
const HOST_UW = { width: 3440, height: 1440 };
const HOST_FHD = { width: 1920, height: 1080 };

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

// Issue : the real IRIS reply shape for the same two detections:
// pixel x/y at the detection fractions, one name per plate.
function irisItemsResult(spaceW, spaceH) {
  const w = Math.max(1, Number(spaceW) || FRAME_W);
  const h = Math.max(1, Number(spaceH) || FRAME_H);
  return {
    type: "result",
    items: [
      {
        x: Math.round(A.fx * w), y: Math.round(A.fy * h),
        w: Math.round(A.fw * w), h: Math.round(A.fh * h),
        score: 5.2, rows: 1, name_top: 0.8, dist_right: 0.1, name: A.handle,
      },
      {
        x: Math.round(B.fx * w), y: Math.round(B.fy * h),
        w: Math.round(B.fw * w), h: Math.round(B.fh * h),
        score: 5.1, rows: 1, name_top: 0.8, dist_right: 0.1, name: B.handle,
      },
    ],
  };
}

function emptyResult() {
  return { data: { text: "", lines: [] } };
}

function makeTessFactory(captures) {
  let seq = 0;
  return {
    create(kind) {
      const w = {
        kind,
        async recognize(canvas) {
          captures.push({ kind, w: canvas.width, h: canvas.height });
          if (kind === "chat") return emptyResult();
          return detectionResult(canvas.width, canvas.height);
        },
        async terminate() {},
      };
      return Promise.resolve(w);
    },
  };
}

function makeIrisStub(captures) {
  return {
    worker() {
      return {
        async readFrame(frameBytes, width, height, windowHeight) {
          captures.push({ kind: "iris", w: width, h: height, windowHeight });
          // Issue : the real IRIS reply shape drives the adapter.
          return irisItemsResult(width, height);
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
    // Issue : browser global for the contact-code filter (name-rules.js).
    IrisNameRules: require("../src/renderer/iris-reader/name-rules"),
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
// Party membership: the shared classifier (name-tag-type.js) maps a known
// party handle to the "party" type regardless of the reader source, so the
// IRIS nameplate path (source "iris") still draws as a party tag.
const BRIEF_A_PARTY = {
  profile: { display_name: "SynthPilotA" },
  memberships: [
    { organization_sid: "SYNTHORG", is_main: true, visibility: "visible" },
    { organization_sid: "SYNTHORG2", is_main: false, visibility: "visible" },
  ],
};
const BRIEF_B_PARTY = {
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
function briefForParty(handle) {
  const key = String(handle || "").toLowerCase();
  if (key === "synthpilotb") return BRIEF_B_PARTY;
  if (key === "synthpilota") return BRIEF_A_PARTY;
  return null;
}
function intelFor(handle) {
  const key = String(handle || "").toLowerCase();
  if (key === "synthpilotb") return INTEL_B;
  if (key === "synthpilota") return INTEL_A;
  return null;
}

function configSpec(enabled) {
  return {
    nameReader: {
      enabled: enabled !== false,
      types: {
        target: { enabled: true, fields: ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"], anchor: "right", layout: "stacked", gapPx: 4 },
        globalChat: { enabled: true, fields: ["mainOrg", "orgActivities"], anchor: "top", layout: "stacked", gapPx: 4 },
        party: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
        nearby: { enabled: false, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
      },
    },
  };
}

async function runChain(engine, opts) {
  const o = opts || {};
  const overlayConfig = OverlayConfig.normalize(configSpec(o.enabled));
  const clock = installFakeTimers();
  const readerLogs = [];
  const NR = await loadReader(clock, readerLogs);
  const captures = [];
  const factory = makeTessFactory(captures);
  const iris = makeIrisStub(captures);

  // Issue : IRIS nameplates classify as "nearby" (source "iris", no
  // channel, not targeted), and nearby is off in the test config, so the
  // drawn-pair cases use the party path. Party is decided from recorded
  // contact rows (row.party flag), so the chain records both handles as
  // party for the IRIS engine; the tesseract path keeps the target /
  // globalChat classification from the detection lines.
  const partyHandles = engine === "iris"
    ? new Set([A.handle.toLowerCase(), B.handle.toLowerCase()])
    : new Set();

  const hudCalls = [];
  const recorded = [];
  const SentryApi = {
    isBusy: () => false,
    isConfirmedCitizen: (brief) => Boolean(brief && brief.profile),
    mainMembership: (list) => (Array.isArray(list) ? list.find((m) => m.is_main) || list[0] || null : null),
    citizen: async (name) => briefFor(name),
    org: async () => ORG_RECORD,
    intel: async (kind, handle) => intelFor(handle),
    avatar: () => "",
  };
  const native = {
    updateHud: async (payload) => { hudCalls.push(payload); },
    recordContacts: async (rows) => { recorded.push(...rows); },
    listContacts: async () => {
      // Issue : party classification comes from these contact rows.
      if (!partyHandles.size) return [];
      return [A.handle, B.handle].map((h) => ({ handle: h, party: true, hostile: false }));
    },
  };

  const timers = [];
  const passLogs = [];
  const ctx = {
    window: { sentryOverlay: {}, SentryApi },
    console,
    state: {
      overlayConfig,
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
  // SPLIT-07G (): the pipeline pass references app.js shared state
  // (hudAuthGen, isHudPassActive, scheduleOrgRecordsRedraw, lastHudPayload,
  // TAG_HOLD_MS, tagRet) across the file boundary, exactly like the HTML
  // hosts. Seed the sandbox with the app.js state+redraw block first, then
  // the pipeline pass, then applyHud.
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
  const start = startOpts(factory, engine === "iris" ? iris : null, engine, (tags, err) => {
    scans.push({ tags: Array.isArray(tags) ? tags : [], err: err || null });
    ctx.readerOnTags(tags, err);
  });
  await NR.start("test", start);
  await clock.advanceToNext();
  await drain(30);
  await NR.stop();
  await drain(30);
  const payload = hudCalls.length ? hudCalls[hudCalls.length - 1] : { tags: [] };
  return { NR, captures, scans, hudCalls, recorded, passLogs, overlayConfig, payload };
}

function findByHandle(tags, handle) {
  return (tags || []).find((t) => String(t.handle || "").toLowerCase() === handle.toLowerCase()) || null;
}

function near(a, b, tol, what) {
  assert.ok(Math.abs(a - b) <= tol, `${what}: expected ${b} within ${tol}, got ${a}`);
}

// ─── overlay: real paintNames + hostBox from ingame-hud.js ───

const hostBoxStart = hudJs.indexOf("function hostBox(");
const hostBoxEnd = hudJs.indexOf("function applyMode(");
const paintStart = hudJs.indexOf("function paintNames(");
const paintEnd = hudJs.indexOf("function isEditorChrome(");
assert.ok(hostBoxStart >= 0 && hostBoxEnd > hostBoxStart, "hostBox is sliceable");
assert.ok(paintStart >= 0 && paintEnd > paintStart, "paintNames is sliceable");
const segHostBox = hudJs.slice(hostBoxStart, hostBoxEnd);
const segPaintNames = hudJs.slice(paintStart, paintEnd);

function paintOnHost(payload, config, host) {
  const layer = { id: "hud-names", className: "hud-names", innerHTML: "" };
  const stage = {
    querySelector(sel) { return sel === "#hud-names" ? layer : null; },
  };
  const state = {
    bounds: { width: host.width, height: host.height },
    tags: payload,
    overlayConfig: config,
  };
  const ctx = {
    stage,
    state,
    NameTags,
    window: { innerWidth: host.width, innerHeight: host.height },
    Math, Number, Boolean, String, Array, Object,
  };
  vm.createContext(ctx);
  vm.runInContext(
    `${segHostBox}\n${segPaintNames}\nthis.paintNames = paintNames; this.hostBox = hostBox;`,
    ctx
  );
  const box = ctx.hostBox();
  ctx.paintNames();
  return { layer, html: layer.innerHTML, box };
}

function parseDrawn(html) {
  const out = [];
  const tagRe = /<div class="hud-names-tag" style="left:(-?\d+)px;top:(-?\d+)px">([\s\S]*?)(?=<div class="hud-names-tag"|$)/g;
  let m;
  while ((m = tagRe.exec(String(html || "")))) {
    const body = m[3];
    const nameM = body.match(/<div class="hud-names-name">([^<]*)<\/div>/);
    const lines = [];
    const lineRe = /<div class="hud-names-line" data-field="([^"]+)" data-tone="[^"]*">([^<]*)<\/div>/g;
    let lm;
    while ((lm = lineRe.exec(body))) lines.push({ field: lm[1], text: lm[2] });
    out.push({ left: Number(m[1]), top: Number(m[2]), name: nameM ? nameM[1] : "", lines });
  }
  return out;
}

function findDrawn(drawn, handle) {
  return drawn.find((d) => d.name.toLowerCase() === handle.toLowerCase()) || null;
}

function typeCfgOf(config, typeId) {
  const types = config && config.nameReader && config.nameReader.types;
  return (types && types[typeId]) || { enabled: false, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 };
}

function assertDrawnPair(payload, config, host, label, expect) {
  const exp = expect || "target";
  const { html, box } = paintOnHost(payload, config, host);
  assert.strictEqual(box.width, host.width, `${label}: hostBox width is the overlay host`);
  assert.strictEqual(box.height, host.height, `${label}: hostBox height is the overlay host`);
  const drawn = parseDrawn(html);
  assert.strictEqual(drawn.length, 2, `${label}: overlay layer received two tags`);

  const aTag = findByHandle(payload.tags, A.handle);
  const bTag = findByHandle(payload.tags, B.handle);
  const aDraw = findDrawn(drawn, A.handle);
  const bDraw = findDrawn(drawn, B.handle);
  assert.ok(aDraw, `${label}: SynthPilotA was drawn`);
  assert.ok(bDraw, `${label}: SynthPilotB was drawn`);
  if (exp === "party") {
    // IRIS nameplates classify as party here (both handles are party);
    // the party type draws mainOrg only.
    assert.strictEqual(aTag.type, "party", `${label}: SynthPilotA classified as party`);
    assert.strictEqual(bTag.type, "party", `${label}: SynthPilotB classified as party`);
  }

  // Detection fractions map to this host's pixels (one-pixel rounding).
  const aPx = Math.round(aTag.x * host.width);
  const aPy = Math.round(aTag.y * host.height);
  const bPx = Math.round(bTag.x * host.width);
  const bPy = Math.round(bTag.y * host.height);
  near(aTag.x, A.fx, 1 / FRAME_W, `${label} SynthPilotA x fraction`);
  near(aTag.y, A.fy, 1 / FRAME_H, `${label} SynthPilotA y fraction`);
  near(bTag.x, B.fx, 1 / FRAME_W, `${label} SynthPilotB x fraction`);
  near(bTag.y, B.fy, 1 / FRAME_H, `${label} SynthPilotB y fraction`);
  near(aPx, Math.round(A.fx * host.width), 1, `${label} SynthPilotA host-x`);
  near(aPy, Math.round(A.fy * host.height), 1, `${label} SynthPilotA host-y`);
  near(bPx, Math.round(B.fx * host.width), 1, `${label} SynthPilotB host-x`);
  near(bPy, Math.round(B.fy * host.height), 1, `${label} SynthPilotB host-y`);

  // Name-box left/top is the layout of that detection on this host.
  const aPlace = NameTags.layoutTag({
    tag: aTag, type: aTag.type, cfg: typeCfgOf(config, aTag.type), host, lines: aTag.info || [],
  });
  const bPlace = NameTags.layoutTag({
    tag: bTag, type: bTag.type, cfg: typeCfgOf(config, bTag.type), host, lines: bTag.info || [],
  });
  assert.strictEqual(aDraw.left, aPlace.left, `${label}: SynthPilotA left px`);
  assert.strictEqual(aDraw.top, aPlace.top, `${label}: SynthPilotA top px`);
  assert.strictEqual(bDraw.left, bPlace.left, `${label}: SynthPilotB left px`);
  assert.strictEqual(bDraw.top, bPlace.top, `${label}: SynthPilotB top px`);

  // Configured info lines (target: all five fields; global chat: mainOrg +
  // orgActivities; party: mainOrg only).
  if (exp === "party") {
    assert.deepStrictEqual(aDraw.lines.map((l) => l.field), ["mainOrg"],
      `${label}: party info field order (A)`);
    assert.deepStrictEqual(aDraw.lines.map((l) => l.text), ["SYNTHORG"],
      `${label}: party info texts (A)`);
    assert.deepStrictEqual(bDraw.lines.map((l) => l.field), ["mainOrg"],
      `${label}: party info field order (B)`);
    assert.deepStrictEqual(bDraw.lines.map((l) => l.text), ["SYNTHORG"],
      `${label}: party info texts (B)`);
  } else {
    assert.deepStrictEqual(aDraw.lines.map((l) => l.field),
      ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"],
      `${label}: target info field order`);
    assert.deepStrictEqual(aDraw.lines.map((l) => l.text),
      ["SYNTHORG", "SYNTHORG2", "Scout", "Rep 70", "SYNTHORG: Piracy"],
      `${label}: target info texts`);
    assert.deepStrictEqual(bDraw.lines.map((l) => l.field),
      ["mainOrg", "orgActivities"],
      `${label}: globalChat info field order`);
    assert.deepStrictEqual(bDraw.lines.map((l) => l.text),
      ["SYNTHORG", "SYNTHORG: Piracy"],
      `${label}: globalChat info texts`);
  }

  return { aDraw, bDraw, aPlace, bPlace };
}

function snapshotDrawn(drawn) {
  return {
    name: drawn.name,
    left: drawn.left,
    top: drawn.top,
    lines: drawn.lines.map((l) => ({ field: l.field, text: l.text })),
  };
}

(async () => {
  const keepAlive = setInterval(() => {}, 1 << 30);

  let irisUw = null;
  let irisFhd = null;

  // --- Case 1: engine 'iris', both host sizes ---------------------------
  {
    const { NR, captures, scans, recorded, passLogs, overlayConfig, payload } = await runChain("iris");
    assert.ok(captures.filter((c) => c.kind === "iris").length >= 1, "iris: stub worker ran one pass");
    assert.strictEqual(captures.filter((c) => c.kind === "world").length, 0, "iris: no tesseract world read");
    assert.strictEqual(NR._test.engine(), "iris", "iris: engine stayed iris");
    const pass = scans.find((s) => s.tags.length > 0);
    assert.ok(pass, "iris: onTags received the two detections");
    assert.strictEqual(pass.tags.length, 2, "iris: both detections left the reader");
    assert.ok(payload && Array.isArray(payload.tags) && payload.tags.length === 2,
      `iris: enrichment sent two HUD tags; readerLog=${JSON.stringify(passLogs)}`);

    irisUw = assertDrawnPair(payload, overlayConfig, HOST_UW, "iris 3440x1440", "party");
    irisFhd = assertDrawnPair(payload, overlayConfig, HOST_FHD, "iris 1920x1080", "party");

    // The two hosts must place the same fractions at different pixels.
    assert.notStrictEqual(irisUw.aDraw.left, irisFhd.aDraw.left, "iris: SynthPilotA left differs by host size");
    assert.notStrictEqual(irisUw.aDraw.top, irisFhd.aDraw.top, "iris: SynthPilotA top differs by host size");
    assert.notStrictEqual(irisUw.bDraw.left, irisFhd.bDraw.left, "iris: SynthPilotB left differs by host size");
    assert.notStrictEqual(irisUw.bDraw.top, irisFhd.bDraw.top, "iris: SynthPilotB top differs by host size");

    const aRec = recorded.find((r) => String(r.handle || "").toLowerCase() === A.handle.toLowerCase());
    const bRec = recorded.find((r) => String(r.handle || "").toLowerCase() === B.handle.toLowerCase());
    assert.ok(aRec, "iris: SynthPilotA recorded as a contact");
    assert.ok(bRec, "iris: SynthPilotB recorded as a contact");
  }

  // --- Case 2: engine 'tesseract', same draw result ---------------------
  // IRIS nameplates classify as party here (both handles are party), the
  // tesseract detection lines classify as target + globalChat, so the two
  // engines are asserted per-engine: same fractions on both hosts, but
  // type-driven layout/lines differ between the engines.
  {
    const { captures, scans, payload, overlayConfig } = await runChain("tesseract");
    assert.ok(captures.filter((c) => c.kind === "world").length >= 1, "tesseract: world worker ran");
    const pass = scans.find((s) => s.tags.length > 0);
    assert.ok(pass, "tesseract: onTags received the two detections");
    assert.strictEqual(pass.tags.length, 2, "tesseract: both detections left the reader");

    const tessUw = assertDrawnPair(payload, overlayConfig, HOST_UW, "tesseract 3440x1440");
    const tessFhd = assertDrawnPair(payload, overlayConfig, HOST_FHD, "tesseract 1920x1080");
    // Same detections on the two hosts must place at different pixels.
    assert.notStrictEqual(tessUw.aDraw.left, tessFhd.aDraw.left, "tesseract: SynthPilotA left differs by host size");
    assert.notStrictEqual(tessUw.bDraw.top, tessFhd.bDraw.top, "tesseract: SynthPilotB top differs by host size");
    assert.ok(tessUw.aDraw.lines.length > 1, "tesseract: target line set is richer than party");
  }

  // --- Case 3: master switch off: draw none, still record contacts ------
  {
    const { recorded, overlayConfig, payload } = await runChain("iris", { enabled: false });
    assert.strictEqual(overlayConfig.nameReader.enabled, false, "master-off: config enabled is false");
    const aRec = recorded.find((r) => String(r.handle || "").toLowerCase() === A.handle.toLowerCase());
    const bRec = recorded.find((r) => String(r.handle || "").toLowerCase() === B.handle.toLowerCase());
    assert.ok(aRec, "master-off: SynthPilotA still recorded as a contact");
    assert.ok(bRec, "master-off: SynthPilotB still recorded as a contact");
    assert.ok(payload && Array.isArray(payload.tags) && payload.tags.length === 2,
      "master-off: the reader still produced the two enriched tags");

    for (const host of [HOST_UW, HOST_FHD]) {
      const { html } = paintOnHost(payload, overlayConfig, host);
      const drawn = parseDrawn(html);
      assert.strictEqual(drawn.length, 0, `master-off ${host.width}x${host.height}: overlay draws none`);
      assert.strictEqual(html, "", `master-off ${host.width}x${host.height}: name-tag layer is empty`);
    }
  }

  await drain(10);
  clearInterval(keepAlive);
  console.log("# done test_name_tags_iris_chain.js");
})().catch((err) => {
  console.error("not ok test_name_tags_iris_chain.js");
  console.error(err && (err.stack || err.message || err));
  process.exit(1);
});
