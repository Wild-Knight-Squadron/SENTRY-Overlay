// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Name reader chat pass: synthetic ultrawide chat fixture.
// Global chat on the left, small text on a busy cockpit background,
// orange [GLOBAL] tag, "handle:" with the message wrapped onto later lines.

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const NameParse = require("../src/renderer/name-parse");
const ChatRegion = require("../src/renderer/chat-region");

// 1) Parser on real OCR lines captured from the fixture (no OCR engine needed).
const recorded = [
  "[GLOBAL] SynthPilotA: Yeaah... But crate rot? : il Fre?",
  "[GLOBAL! SynthWing42): nod",
  "IGLDBALI SynthWing42); check out my hangar at Levski w",
  "[GLOBAL] SynthCargo: 500 mks iui ANN -",
  "yr 4 [GLOBAL] SynthNight: pe -",
  "IG1.0BAL] SynthNight:",
  "(GLOBY1 SynthPath: fiisycke gh? 1 n rs _]",
  "oh...i can find that still...got that in spades",
  "unfortunately",
  "GINBAL SROUP - Eno",
];
const result = { data: { lines: recorded.map((text) => ({ text, words: [], bbox: { x0: 0, y0: 0, x1: 10, y1: 10 } })) } };
const names = NameParse.extractChatFromOcr(result, { includeGlobalTags: true, includeGlobalContacts: true }).map((t) => t.handle);
for (const want of ["SynthPilotA", "SynthWing421", "SynthCargo", "SynthNight"]) {
  assert.ok(names.includes(want), `chat pass finds ${want} (got ${names.join(", ")})`);
}
assert.ok(!names.includes("unfortunately") && !names.includes("oh"), "wrapped message lines are not names");
const all = NameParse.extractChatFromOcr(result, { includeGlobalTags: true, includeGlobalContacts: true });
assert.ok(all.every((t) => t.channel === "GLOBAL" && t.contact === true), "global chat names marked as contacts");
const off = NameParse.extractChatFromOcr(result, { includeGlobalTags: false, includeGlobalContacts: false });
// 0.1.118: with both options off, names are still emitted for a SENTRY lookup only.
assert.strictEqual(off.length, all.length, "global chat still looked up when both global options are off");
assert.ok(off.every((t) => t.tag === false && t.contact === false), "lookup only: no tag, no contact");

// Tag colour independence: preprocessing uses the brightest channel.
for (const [r, g, b] of [[230, 140, 30], [60, 140, 240], [70, 220, 90], [235, 60, 50], [235, 220, 60], [235, 235, 235]]) {
  const img = { width: 1, height: 1, data: new Uint8ClampedArray([r, g, b, 255]) };
  const out = ChatRegion.preprocess(img, { x: 0, y: 0, w: 1, h: 1 }, 1, 165);
  assert.strictEqual(out.data[0], 0, `tag colour ${r},${g},${b} survives binarisation`);
}
const dark = ChatRegion.preprocess({ width: 1, height: 1, data: new Uint8ClampedArray([40, 50, 60, 255]) }, { x: 0, y: 0, w: 1, h: 1 }, 1, 165);
assert.strictEqual(dark.data[0], 255, "dark background drops out");

// Region: default covers the left-side chat at ~0.15-0.22 x, ~0.41-0.57 y on this frame.
const def = ChatRegion.defaultRegion(3417, 1426);
assert.ok(def.x <= 0.15 && def.x + def.w >= 0.33 && def.y <= 0.41 && def.y + def.h >= 0.58, "default chat region covers the left-side chat");
assert.ok(ChatRegion.scaleFor(1426, 3417) > 1.5, "chat crop is upscaled at 1426 px frame height");
const tracked = ChatRegion.trackedRegion([{ x: 0.15, y: 0.42, w: 0.05, h: 0.01 }, { x: 0.15, y: 0.55, w: 0.04, h: 0.01 }]);
assert.ok(tracked.x <= 0.15 && tracked.y <= 0.42 && tracked.y + tracked.h >= 0.56, "tracked region keeps the chat lines");

// Every resolution / aspect: region relative to the 16:9 HUD area, budget kept, small screens enlarged.
for (const [fw, fh] of [[1280, 720], [1366, 768], [1920, 1080], [1920, 1200], [2560, 1080], [2560, 1440], [3440, 1440], [3840, 2160], [5120, 1440], [3417, 1426]]) {
  const hud = ChatRegion.hudArea(fw, fh);
  const plan = ChatRegion.planCrop(fw, fh, null);
  const { rect, scale } = plan;
  assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= fw && rect.y + rect.h <= fh, `${fw}x${fh} crop inside frame`);
  // Chat in the sample frame spans HUD-x 0.02-0.25, HUD-y 0.41-0.57.
  assert.ok(rect.x <= hud.x + 0.02 * hud.w && rect.x + rect.w >= hud.x + 0.3 * hud.w, `${fw}x${fh} crop covers chat columns`);
  assert.ok(rect.y <= hud.y + 0.41 * hud.h && rect.y + rect.h >= hud.y + 0.58 * hud.h, `${fw}x${fh} crop covers chat rows`);
  assert.ok(rect.w * rect.h * scale * scale <= ChatRegion.MAX_OCR_PIXELS * 1.01, `${fw}x${fh} within OCR pixel budget`);
  if (hud.h > ChatRegion.SMALL_HUD_H) {
    assert.ok(rect.w * rect.h * scale * scale <= ChatRegion.MAX_OCR_PIXELS_WIDE * 1.01, `${fw}x${fh} ultrawide crop is downscaled`);
    assert.ok(rect.w * rect.h <= ChatRegion.MAX_CROP_PIXELS_WIDE * 1.01, `${fw}x${fh} source crop is capped`);
  }
  assert.ok(rect.w <= fw * 0.6, `${fw}x${fh} crops before enlarging`);
  if (fh <= 800) assert.ok(scale >= 3.4, `${fw}x${fh} small screen enlarged enough (${scale.toFixed(2)})`);
}
assert.ok(!/\b(1280|720|1920|1080)\b/.test(fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "chat-region.js"), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")), "no fixed pixel offsets in chat-region");

const fixturePng = path.join(__dirname, "fixtures", "reader-chat-linux-3417x1426.png");
if (fs.existsSync(fixturePng)) {
  assert.ok(fs.statSync(fixturePng).size < 300000, "fixture stays small");
}

// Wiring.
const ocr = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "ocr.js"), "utf8");
// SPLIT-07H (): the chat OCR whitelist lives in createKindWorker, which
// moved into ocr-workers.js; the gate reads the module.
const ocrWorkers = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "ocr-workers.js"), "utf8");
assert.ok(ocr.includes("chatPass()") && ocr.includes("maxWidth: 5120"), "reader runs the chat pass on full-resolution frames");
assert.ok(/whitelist: "[^"]*:[^"]*"/.test(ocrWorkers), "chat OCR whitelist keeps ':'");
const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
assert.ok(html.indexOf("chat-region.js") > -1 && html.indexOf("chat-region.js") < html.indexOf("ocr.js"), "chat-region loads before ocr.js");
assert.ok(html.indexOf("ocr-budget.js") > -1 && html.indexOf("ocr-budget.js") < html.indexOf("ocr.js"), "ocr-budget loads before ocr.js");
const readerHtml = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "reader.html"), "utf8");
assert.ok(readerHtml.indexOf("ocr-budget.js") > -1 && readerHtml.indexOf("ocr-budget.js") < readerHtml.indexOf("ocr.js"), "reader host loads ocr-budget");

assert.ok(ocr.includes("stats.emptyFrames += 1") && /if \(w < 8 \|\| h < 8\) \{[\s\S]{0,200}maybeDiag\(false\)/.test(ocr), "empty/stalled stream still reports diagnostics");
assert.ok(ocr.includes("bindCanvas") && ocrWorkers.includes("shouldRecycleWorker") && ocr.includes("nextInterval"), "reader reuses canvases, recycles workers, adaptive interval");
const appSrc = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
// 0.1.140 (READER-1, ticket 1422): the reader debug capture is gone; a reader
// start failure is still logged locally (the diag upload channel is removed).
assert.ok(appSrc.includes("[reader] start failed"), "reader start failure is logged locally");
assert.ok(!/sendReaderDebug\s*\(/.test(appSrc) && !/diag-start/.test(appSrc),
  "no reader debug upload call site remains");
assert.ok(/IS_READER_HOST\)[\s\S]{0,200}state\.readerAllowed && state\.settings\.scannerEnabled\)[\s\S]{0,80}resumeReaderIfEnabled\(\)/.test(appSrc), "reader host resumes after launch when it was left on");
const mainSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
assert.ok(/createControlWindow\(\);\s*createReaderHost\(\);/.test(mainSrc), "reader host created at startup");
assert.ok(/backgroundThrottling: false[\s\S]{0,3000}reader\.html"\), \{ query: \{ readerHost: "1" \}/.test(mainSrc), "reader host is an unthrottled, UI-less reader.html?readerHost=1");
assert.ok(/readerHostWindow\.show = \(\) => \{\}/.test(mainSrc) && /closed unexpectedly; recreating hidden/.test(mainSrc), "host never shown; recreated if closed");
assert.ok(/if \(!IS_READER_HOST\) \{[\s\S]{0,200}return;/.test(appSrc), "UI copies never start a second capture");
const ocrSrc = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "ocr.js"), "utf8");
assert.ok(/withTimeout\(navigator\.mediaDevices\.getUserMedia/.test(ocrSrc), "getUserMedia has a hard timeout");
assert.ok(/function resumeReaderIfEnabled[\s\S]{0,300}isRunning\(\)/.test(appSrc), "resume does not double-start a running reader");
// misses: unreadable tags, underscores, 1/l confusions.
for (const [line, want] of [
  ["ALJ SynthXan: hi", "SynthXan"], ["(GLOBY.) SynthGon_Lou: x", "SynthGon_Lou"], ["(6L0B4L) SynthSpace220: gg", "SynthSpace220"],
  ["|] SynthTaco: yo", "SynthTaco"], ["[GLOBAL] SynthBatnam: x", "SynthBatnam"],
]) assert.strictEqual((NameParse.chatHandleFuzzy(line) || {}).handle, want, line);
assert.strictEqual(NameParse.chatHandleFuzzy("oh...i can find that: x"), null);
assert.ok(NameParse.handleVariants("SynthAlfa").includes("SynthA1fa"));
assert.ok(NameParse.handleVariants("synthspencer_1").includes("synthspencer1"));
assert.ok(!/chatRegion = Chat\.trackedRegion/.test(fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "ocr.js"), "utf8")), "chat region never narrows");
{
  const t = NameParse.chatHandleFuzzy("AL1 Synth Atom: hi");
  assert.strictEqual(t.handle, "SynthAtom", "no underscore where OCR saw none first");
  assert.ok(t.alts.includes("Synth_Atom") && !t.alts.includes("Atom"), "gap underscore only as a later tier; a plain word is not dropped");
  assert.strictEqual(NameParse.chatHandleFuzzy("SynthA 1fa: x").handle, "SynthA1fa");
}
assert.ok(NameParse.lookalikeVariants("SynthZulu-8ne").includes("SynthZulu-0ne"));
assert.ok(NameParse.isCommonWord("unfortunately"));
// 0.1.110 preprocessing: hazard stripes / yellow need the darkest-channel and local modes.
{
  const Chat = require(path.join(__dirname, "..", "src", "renderer", "chat-region.js"));
  const plan = Chat.planCrop(3440, 1440, Chat.defaultRegion(3440, 1440));
  const modes = plan.thresholds.map((x) => x.mode);
  assert.ok(modes.includes("min") && modes.includes("local") && modes.includes("max"), "threshold cycle mixes max/min/local");
  // Yellow (255,220,0) background, white text: max-channel can't split them, min-channel can.
  const img = { width: 4, height: 1, data: Buffer.from([255,220,0,255, 255,255,255,255, 255,220,0,255, 255,255,255,255]) };
  const out = Chat.preprocess(img, { x: 0, y: 0, w: 4, h: 1 }, 1, { mode: "min", cut: 120 });
  const px = (i) => out.data[i * 4];
  assert.notStrictEqual(px(0), px(1), "yellow vs white separates in min mode");
}
// Resolver: unique match per tier, ambiguity needs 2+ frames, canonical handle recorded.
{
  // SPLIT-07G (): the resolver helpers live in hud-lookup-pipeline.js;
  // boundMap stays in app.js, so it is picked from there.
  const pipeText = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "hud-lookup-pipeline.js"), "utf8");
  const appText = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  const pick = (name) => { const i = appText.indexOf(`function ${name}(`); const a = appText.lastIndexOf("\n", i); let d = 0, j = appText.indexOf("{", i); for (; j < appText.length; j++) { if (appText[j] === "{") d++; else if (appText[j] === "}") { d--; if (!d) break; } } return appText.slice(a, j + 1); };
  const pickPipe = (name) => { const i = pipeText.indexOf(`function ${name}(`); const a = pipeText.lastIndexOf("\n", i); let d = 0, j = pipeText.indexOf("{", i); for (; j < pipeText.length; j++) { if (pipeText[j] === "{") d++; else if (pipeText[j] === "}") { d--; if (!d) break; } } return pipeText.slice(a, j + 1); };
  const make = (real, flaky = []) => {
    const unknown = new Set();
    const ctx = { window: { NameParse }, state: { briefCache: new Map() }, readerLog: () => {},
      isUnknownHandle: (k) => unknown.has(k), rememberUnknown: (h) => unknown.add(String(h).toLowerCase()),
      SentryApi: { isConfirmedCitizen: (d) => Boolean(d && d.profile), citizen: async (h) => { if (flaky.includes(h.toLowerCase())) { const e = new Error("busy"); e.status = 429; throw e; } if (real.includes(h.toLowerCase())) return { profile: { handle: h.toLowerCase() } }; const e = new Error("nf"); e.status = 404; throw e; } } };
    const fn = new Function(...Object.keys(ctx), ["boundMap", "noteOcrVotes", "resolveCandidate", "canonicalHandle", "stableSuffix", "queuePendingName", "lookupWithVariants"].map((n) => (n === "boundMap" ? pick(n) : pickPipe(n))).join("\n") + "; return { noteOcrVotes, lookupWithVariants };");
    return fn(...Object.values(ctx));
  };
  const run = async () => {
    let r = make(["syntha1fa"]);
    let tag = { handle: "SynthAlfa", alts: [] };
    await r.lookupWithVariants(tag);
    assert.strictEqual(tag.handle.toLowerCase(), "syntha1fa", "misread resolves to the real handle, never the OCR spelling");
    tag = { handle: "SynthA1fa", alts: ["SynthA_1fa"] };
    await r.lookupWithVariants(tag);
    assert.strictEqual(tag.handle, "SynthA1fa");
    r = make(["syntha1fa", "synthalfa"]);
    r.noteOcrVotes([{ handle: "SynthA1fa" }]);
    await assert.rejects(r.lookupWithVariants({ handle: "SynthA1fa", alts: [] }), (e) => e.status === 409, "both resolve after one frame: wait");
    r.noteOcrVotes([{ handle: "SynthA1fa" }]);
    tag = { handle: "SynthA1fa", alts: [] };
    await r.lookupWithVariants(tag);
    assert.strictEqual(tag.handle, "SynthA1fa", "2+ frames break the tie");
    r = make(["synthatom", "synth_atom"]);
    tag = { handle: "SynthAtom", alts: ["Synth_Atom"] };
    await r.lookupWithVariants(tag);
    assert.strictEqual(tag.handle, "SynthAtom", "gap-underscore tier only after exact");
    // A rate-limited look-alike check must not sink a clean read.
    r = make(["synthargos"], ["syntharg0s"]);
    tag = { handle: "SynthArgos", alts: [] };
    await r.lookupWithVariants(tag);
    assert.strictEqual(tag.handle, "SynthArgos");
    // Glued-on junk is stripped using the stable form.
    r = make(["synthargos"]);
    await r.lookupWithVariants({ handle: "SynthArgos", alts: [] });
    tag = { handle: "onsSynthArgos", alts: [] };
    await r.lookupWithVariants(tag);
    assert.strictEqual(tag.handle, "SynthArgos", "leading junk stripped");
    r = make(["synthdevil"]);
    r.noteOcrVotes([{ handle: "SynthDevil" }]); r.noteOcrVotes([{ handle: "SynthDevil" }]);
    tag = { handle: "isLoesLlSynthDevil", alts: [] };
    await r.lookupWithVariants(tag);
    assert.strictEqual(tag.handle, "SynthDevil", "stable form from 2+ frames");
    // Pending names: stub -> retried with backoff -> added once finalized.
    {
      const answers = { synthpilotx: [{ profile: { handle: "SynthPilotX", is_stub: true }, metadata: { is_stub: true } }, { profile: { handle: "SynthPilotX", display_name: "P", citizen_record: "#1" }, metadata: { finalized: true } }], synthgarbage: ["404"] };
      const added = [];
      const ctx = { window: { NameParse }, readerLog: () => {}, native: { recordContacts: async (h) => added.push(...h) },
        state: { briefCache: new Map(), unknownHandles: new Map() },
        SentryApi: { isFinalized: (d) => !(d.metadata && d.metadata.finalized === false), isConfirmedCitizen: (d) => Boolean(d && d.profile && !d.profile.is_stub && d.profile.citizen_record),
          citizen: async (h, o) => { assert.ok(o && o.skipCache && !o.hudLookup, "pending polls let SENTRY fetch from RSI"); const a = answers[h.toLowerCase()].shift(); if (a === "404") { const e = new Error("nf"); e.status = 404; throw e; } return a; } } };
      const names = ["PENDING_BACKOFF_MS", "PENDING_MAX_AGE_MS", "PENDING_MAX", "PENDING_HANDLE_RE"];
      const consts = names.map((n) => pipeText.match(new RegExp(`const ${n} = [^;]+;`))[0]).join("\n");
      const fn = new Function(...Object.keys(ctx), consts + ["boundMap", "queuePendingName", "pendingReady", "canonicalHandle", "pollPendingNames"].map((n) => (n === "boundMap" ? pick(n) : pickPipe(n))).join("\n") + "; return { queuePendingName, pollPendingNames };");
      const P = fn(...Object.values(ctx));
      assert.ok(P.queuePendingName("SynthPilotX") && P.queuePendingName("SynthGarbage"));
      assert.ok(!P.queuePendingName("unfortunately"), "common words never queued");
      const t = Date.now() + 1;
      await P.pollPendingNames(t);
      assert.deepStrictEqual(added, [], "stub is not added");
      assert.strictEqual(ctx.state.pendingNames.has("SynthGarbage"), false, "RSI 404 drops the name");
      await P.pollPendingNames(t + 10e3);
      assert.deepStrictEqual(added, [], "waits for backoff (30s)");
      await P.pollPendingNames(t + 31e3);
      assert.deepStrictEqual(added, ["SynthPilotX"], "added once finalized and not a stub");
      assert.strictEqual(ctx.state.ocrResolved.get("synthpilotx"), "SynthPilotX");
    }
    console.log("chat reader tests passed");
    console.log("# done test_chat_reader.js");
  };
  run().catch((e) => { console.error(e); process.exit(1); });
}
