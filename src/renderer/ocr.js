// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const NameReader = (() => {
  // Tests flip this to true before evaluating the file. Production stays false
  // so video/createWorker shortcuts and `_test` are unreachable.
  const TEST_HARNESS = false;

  // Resolve the vendored tesseract directory as a file:// URL that the OCR
  // worker can load (workerPath, corePath and langPath are all URLs there).
  // The renderer runs with nodeIntegration: false and contextIsolation: true,
  // so Node globals do NOT exist here. Both reader.html and index.html live
  // in src/renderer, so a relative new URL against the page's baseURI
  // resolves to the vendor directory as a file:// URL, unpackaged and
  // packaged alike. The packaged asar-unpacked layout is confirmed by the
  // electron-builder.yml asarUnpack entry (vendor/tesseract/*), verified on
  // Windows/Linux at runtime.
  function resolveVendorDirUrl() {
    // Trailing slash: tesseract.js getCore imports <corePath>/tesseract-core-*.wasm.js
    // (directory form) and loadLanguage fetches <langPath>/eng.traineddata.gz.
    return new URL("vendor/tesseract/", document.baseURI).href;
  }
  // Test seam: scripts/test_ocr_worker_paths.js evaluates this with only a
  // page base URI in scope (no Node globals) to exercise Windows and POSIX
  // page URLs headlessly.
  const vendorDirUrlResolver = resolveVendorDirUrl;
  const Parse = (typeof NameParse !== "undefined" && NameParse) ? NameParse : null;
  const Chat = (typeof ChatRegion !== "undefined" && ChatRegion) ? ChatRegion : null;
  // Issue : IRIS name rules (contact-code filter) arrive as the
  // browser global IrisNameRules from iris-reader/name-rules.js, loaded
  // before this file on both reader.html and index.html. When the global is
  // missing (older page) the contact-code filter degrades to "keep".
  const NameRules = (typeof IrisNameRules !== "undefined" && IrisNameRules) ? IrisNameRules : null;
  const isContactCode = NameRules && typeof NameRules.isContactCode === "function"
    ? NameRules.isContactCode
    : () => false;
  // Issue (SENTRY-Overlay-Source part 3, item 4): the IRIS
  // read/confirm pipeline (iris-reader/confirm.js) arrives as the browser
  // global IrisConfirm, loaded from reader.html before this file. IRIS
  // plates go through it so a moving plate keeps one plate state (matched
  // by handle + PlateMatchDistance proximity) and accumulates agreeing
  // reads; a confirmed plate keeps its name on every later read via the
  // "confirmed-seen" event. When the global is missing (older page) the
  // reader path stays exactly as it was.
  const Confirm = (typeof IrisConfirm !== "undefined" && IrisConfirm) ? IrisConfirm : null;
  // Issue (porting SENTRY-HUD-Source): the nameplate colour sampler
  // (iris-reader/plate-color.js) arrives as the browser global IrisPlateColor,
  // loaded from reader.html/index.html after confirm.js (the renderer runs with
  // nodeIntegration false, so Node module calls are unavailable here). Missing
  // global -> no sampling, the tags stay exactly as they were.
  const PlateColor = (typeof IrisPlateColor !== "undefined" && IrisPlateColor) ? IrisPlateColor : null;
  // Issue : the last readable sampled colour per confirmed plate, keyed
  // by the lowercased handle (the reader-side local lookup; in-memory only).
  // An unreadable sample keeps the held plate's last readable colour. It is
  // a plain object here (the sandbox tests seed their own); the reader stop
  // paths in app.js clear it through PlateColourLookup.clear().
  const plateColourLookup = {};
  let confirmPolicy = null;
  let confirmStates = null;

  // Issue : count of plates still awaiting confirmation (status
  // "unconfirmed", read within the last 10s — HUD reader-supervisor
  // UNCONFIRMED_STALE_MS). ocr.js uses it to cap the unchanged-frame backoff
  // at 1500 ms while a plate near confirmation keeps being re-read.
  function countUnconfirmedPlates(nowMs) {
    if (!confirmStates || typeof confirmStates.values !== "function") return 0;
    let count = 0;
    for (const plate of confirmStates.values()) {
      if (!plate || plate.status !== "unconfirmed") continue;
      if (nowMs - (plate.lastReadMs || 0) <= 10000) count += 1;
    }
    return count;
  }

  // GitHub review fix (round 3): a nameplate that is still on screen
  // (read within the stale limit) but has not accumulated the agreeing reads
  // confirm.js needs is "unconfirmed": the reader must re-read it on the
  // steady picture until it confirms or goes stale. Bounded by the
  // confirmation/stale limits already in confirm.js/this file: a plate read
  // longer than UNCONFIRMED_STALE_MS ago no longer counts, so the retries
  // stop and normal backoff resumes. The unread-candidate episode cap
  // (UNREAD_RETRY_MAX_MS) applies to unread candidates only.
  const UNCONFIRMED_STALE_MS = 10000;
  function countUnconfirmedOnscreenPlates(nowMs) {
    if (!confirmStates || typeof confirmStates.values !== "function") return 0;
    let count = 0;
    for (const plate of confirmStates.values()) {
      if (!plate || plate.status !== "unconfirmed") continue;
      if (nowMs - (plate.lastReadMs || 0) <= UNCONFIRMED_STALE_MS) count += 1;
    }
    return count;
  }

  // GitHub (port of SENTRY-HUD reader-supervisor issue ): detected
  // but UNREAD candidates from the last IRIS reply — items with plausible
  // geometry and no accepted name (irisReplyToTags drops them). A candidate
  // is evidence a nameplate is present; such a plate keeps the reader
  // retrying at a fixed 1500 ms cadence for up to UNREAD_RETRY_MAX_MS
  // instead of backing off on the steady picture. Count + box only, no text.
  let unreadPlates = [];
  let unreadSeenAt = 0;

  function hasRecentUnreadPlates(nowMs) {
    return unreadPlates.length > 0 && nowMs - unreadSeenAt <= UNREAD_RETRY_MAX_MS;
  }

  function clearUnreadPlates() {
    unreadPlates = [];
    unreadSeenAt = 0;
  }

  // An IRIS reply item is an unread candidate when the finder saw a plate
  // with plausible coordinates but irisReplyToTags() would NOT accept its
  // name (review fix 3: that includes a NONEMPTY name that fails the
  // acceptance rules, e.g. "!!! ???" - the old check only counted empty
  // names, so a garbled fragment was never retried). The acceptance rules
  // mirror irisReplyToTags(): contact codes are intentional exclusions
  // (never retried), a nonempty name must pass Parse.looksLikeHandle, and
  // coordinates must be plausible and inside the frame. The disabled
  // display categories (includeGlobalTags/Contacts) only gate chat-sourced
  // tags, so they do not affect world-read acceptance.
  function itemIsUnreadCandidate(it, frameW, frameH) {
    if (!it || typeof it !== "object") return false;
    const name = String(it.name == null ? "" : it.name).trim();
    const x = Number(it.x);
    const y = Number(it.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const w = Number(frameW);
    const h = Number(frameH);
    if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
      const fx = x / w;
      const fy = y / h;
      if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return false;
    }
    if (!name) return true; // nameless plate: the classic unread candidate
    if (isContactCode(name)) return false; // intentional exclusion, never retried
    if (Parse && !Parse.looksLikeHandle(name)) return true; // nonempty but not accepted
    return false; // accepted name: a normal read, not an unread candidate
  }

  // GitHub (port of SENTRY-HUD regionFingerprint, issue ): hash only
  // the region a plate occupies, padded generously (half the box height on
  // every side) so a small drift cannot slip out. When the picture around a
  // held plate is steady but the plate itself moves (in flight), the region
  // hash changes every frame even though the full-frame fingerprint stays
  // identical. box is in native-frame pixels; frameBytes is the RGB24 frame.
  function regionFingerprint(frameBytes, frameW, frameH, box) {
    const isBytes = frameBytes && typeof frameBytes === "object"
      && typeof frameBytes.length === "number"
      && (frameBytes instanceof Uint8Array
        || (typeof frameBytes.BYTES_PER_ELEMENT === "number" && frameBytes.BYTES_PER_ELEMENT === 1));
    if (!isBytes || frameBytes.length === 0) return "";
    const w = Number(frameW);
    const h = Number(frameH);
    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h <= 0) return "";
    const b = box && typeof box === "object" ? box : {};
    const bx = Number(b.x);
    const by = Number(b.y);
    const bw = Number(b.w);
    const bh = Number(b.h);
    if (!Number.isFinite(bx) || !Number.isFinite(by)) return "";
    const bwPx = Number.isFinite(bw) && bw > 0 ? bw : Math.max(8, Math.round(0.08 * w));
    const bhPx = Number.isFinite(bh) && bh > 0 ? bh : Math.max(8, Math.round(0.02 * h));
    const pad = Math.max(8, Math.round(bhPx * 0.5));
    const x0 = Math.max(0, Math.floor(bx - pad));
    const y0 = Math.max(0, Math.floor(by - pad));
    const x1 = Math.min(w, Math.ceil(bx + bwPx + pad));
    const y1 = Math.min(h, Math.ceil(by + bhPx + pad));
    if (x1 <= x0 || y1 <= y0) return "";
    let hash = 2166136261;
    const mix = (n) => {
      let v = n | 0;
      v = Math.imul(v ^ (v >>> 16), 2246822507);
      v = Math.imul(v ^ (v >>> 13), 3266489909);
      return (v ^ (v >>> 16)) >>> 0;
    };
    const rowBytes = (x1 - x0) * 3;
    for (let y = y0; y < y1; y += 1) {
      const start = (y * w + x0) * 3;
      for (let i = 0; i < rowBytes; i += 3) {
        hash = mix(hash ^ frameBytes[start + i]);
        hash = mix(hash ^ frameBytes[start + i + 1]);
        hash = mix(hash ^ frameBytes[start + i + 2]);
      }
    }
    return `${x0},${y0},${x1},${y1}:${hash.toString(16)}`;
  }

  // Remember the unread candidates of one IRIS reply as fractional boxes.
  // The retry window is stamped ONCE per episode (the first reply that saw
  // a candidate): a plate that stays unread retries for at most
  // UNREAD_RETRY_MAX_MS from that stamp, then normal backoff resumes (the
  // issue: "Retry these every 1500 ms or sooner, for up to 15000 ms, then
  // return to normal backoff").
  function noteUnreadCandidates(result, frameW, frameH, nowMs) {
    const hadEpisode = unreadPlates.length > 0;
    const stampedAt = unreadSeenAt;
    unreadPlates = [];
    unreadSeenAt = 0;
    if (!isIrisReply(result)) return;
    const w = Number(frameW);
    const h = Number(frameH);
    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h <= 0) return;
    const items = Array.isArray(result.items) ? result.items : [];
    for (const it of items) {
      if (!itemIsUnreadCandidate(it, w, h)) continue;
      if (unreadPlates.length >= 32) break;
      unreadPlates.push({
        x: Number(it.x) / w,
        y: Number(it.y) / h,
        w: Number(it.w) > 0 ? Number(it.w) / w : 0.08,
        h: Number(it.h) > 0 ? Number(it.h) / h : 0.02,
      });
    }
    if (unreadPlates.length === 0) return; // plate gone: the episode ends
    unreadSeenAt = hadEpisode && stampedAt > 0 ? stampedAt : (Number(nowMs) || Date.now());
  }

  // Issue (SENTRY-Overlay-Source part 1, item 2): IRIS-to-tag
  // adapter. The wasm detect_and_read reply is
  // { type: "result", items: [{ x, y, w, h, score, rows, name_top,
  // dist_right, name?, confidence?, logp? }, ...] } with x/y in native
  // frame pixels. Map each read plate to the Overlay tag shape (handle +
  // fractional x/y) like SENTRY-HUD 0.1.6 replyToOverlayTags: drop empty
  // names, contact codes (XB-6150-CT style) and out-of-range coordinates;
  // never throw. Returns [] for a non-IRIS (Tesseract-shaped) reply so the
  // caller keeps Parse.extractFromOcr for that path.
  function isIrisReply(result) {
    return Boolean(result && result.type === "result" && Array.isArray(result.items));
  }

  function irisReplyToTags(result, frameWidth, frameHeight, opts) {
    const out = [];
    if (!isIrisReply(result)) return out;
    const w = Number(frameWidth);
    const h = Number(frameHeight);
    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h <= 0) return out;
    const includeGlobalTags = !opts || opts.includeGlobalTags !== false;
    const includeGlobalContacts = !opts || opts.includeGlobalContacts !== false;
    const reticle = opts && opts.reticle;
    // Issue : sample the detected plate box from the captured RGB24
    // frame. opts.frameBytes is raw RGB24 (R,G,B per pixel); without it
    // (older callers, tests) no colour is sampled and the tags stay as
    // they were.
    const frameBytes = opts && opts.frameBytes instanceof Uint8Array ? opts.frameBytes : null;
    const seen = new Set();
    for (const item of result.items) {
      const it = item && typeof item === "object" ? item : {};
      const name = String(it.name == null ? "" : it.name).trim();
      if (!name || isContactCode(name)) continue;
      if (Parse && !Parse.looksLikeHandle(name)) continue;
      const x = Number(it.x);
      const y = Number(it.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const fx = x / w;
      const fy = y / h;
      if (fx < 0 || fx > 1 || fy < 0 || fy > 1) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      // Issue : the plate box in frame pixels (the IRIS reply items
      // carry x/y/w/h in native frame pixels) and the sampled text colour.
      // The colour is attached as colourName, a plain string: confirm.js
      // reads tag.colour as a {hue, saturation} object, so the sampled
      // string must NOT go there. An unreadable sample stays absent and the
      // downstream hold keeps the last readable colour.
      let colourName = null;
      if (frameBytes && PlateColor && typeof PlateColor.samplePlateColour === "function") {
        const bwPx = Number(it.w);
        const bhPx = Number(it.h);
        if (Number.isFinite(bwPx) && Number.isFinite(bhPx) && bwPx > 0 && bhPx > 0) {
          const sampled = PlateColor.samplePlateColour(
            frameBytes, w, h, { x, y, w: bwPx, h: bhPx }, bhPx);
          if (sampled) colourName = sampled;
        }
      }
      // IRIS nameplates are world reads: name-region tags and contacts are
      // both on, mirroring the tesseract path's world-line handling. The
      // global toggles only gate chat-sourced tags, so they stay true here.
      const tag = {
        handle: name,
        serial: Parse ? Parse.isSerial(name) : false,
        channel: "",
        source: "iris",
        targeted: false,
        hostile: false,
        tag: includeGlobalTags ? includeGlobalTags : true,
        contact: includeGlobalContacts ? includeGlobalContacts : true,
        x: fx,
        y: fy,
        w: 0.01,
        h: 0.01,
      };
      if (colourName) tag.colourName = colourName;
      out.push(tag);
      if (out.length >= 16) break;
    }
    return out;
  }
  // World/HUD pass keeps the old working size; the chat pass reads the
  // full-resolution frame (chat text is ~1% of frame height and was
  // unreadable after the old 1280x720 capture cap, e.g. 3417x1426 ultrawide).
  const WORLD_MAX_W = 1280;
  const WORLD_MAX_H = 720;
  // (GPL-35): experimental IRIS engine for the WORLD pass.
  // 0.1.138: 'iris' is the default; 'tesseract' stays selectable as fallback.
  const NAME_READER_ENGINES = ["tesseract", "iris"];
  let nameReaderEngine = "iris";
  let irisWorker = null;
  let irisFailedThisSession = false;
  // reply 4098: use the browser load path (merged in). 
  // ships iris-reader.js/iris-worker.js as classic <script> tags (root.IrisReader)
  // and a narrow preload bridge getIrisWasm() -> iris:wasm that delivers the
  // packaged wasm bytes to the renderer. IrisReader.start(wasmBytes) then runs
  // the reader with no fs/path in the sandbox.
  async function spawnIrisWorker() {
    if (irisWorker) return irisWorker;
    if (TEST_HARNESS && typeof readerOpts.createIrisWorker === "function") {
      irisWorker = await readerOpts.createIrisWorker();
      return irisWorker;
    }
    const bridge = window.sentryOverlay;
    if (!bridge || typeof bridge.getIrisWasm !== "function") {
      throw new Error(
        "iris reader: the preload bridge getIrisWasm is missing; the wasm bytes cannot be delivered to the renderer"
      );
    }
    const ReaderCtor = (typeof IrisReader !== "undefined") ? IrisReader : window.IrisReader;
    if (typeof ReaderCtor !== "function") {
      throw new Error(
        "iris reader: IrisReader (#1175 classic-script loader) is not on the window; check reader.html script tags"
      );
    }
    const wasmBytes = await bridge.getIrisWasm();
    // The main iris:wasm handler returns a plain ArrayBuffer over IPC; it has
    // no .length property, so the emptiness check must use byteLength.
    if (!wasmBytes || !(wasmBytes.byteLength > 0)) {
      throw new Error("iris reader: getIrisWasm returned no wasm bytes");
    }
    const iw = new ReaderCtor();
    await iw.start(new Uint8Array(wasmBytes));
    irisWorker = iw;
    return irisWorker;
  }
  const CHAT_THRESHOLDS = [165, 210];
  let chatWorker = null;
  let fullCanvas = null;
  let fullCtx = null;
  let chatCanvas = null;
  let chatRegion = null;
  let chatMisses = 0;
  let chatTick = 0;

  let worker = null;
  let stream = null;
  let video = null;
  let canvas = null;
  let ctx = null;
  let timer = null;
  let running = false;
  let onTags = null;
  let intervalMs = 1600;
  let readerOpts = {};
  let stats = null;
  const DIAG_EVERY_MS = 60000;
  // (GPL-36): the periodic health line must stay inside the reader
  // log-line budget (rlog slices at 600 chars; main logs.js keeps 2000).
  const DIAG_LINE_MAX = 600;
  // Shipped IRIS model names (native/iris-wasm/models/MODELS.md, IRIS 2.2.0).
  // Compiled into the wasm module (include_bytes!), so the health line reports
  // the compiled-in models, not runtime file reads.
  const IRIS_FINDER_MODEL = "finder-R9f";
  const IRIS_READER_MODEL = "B2-x1";
  const Budget = (typeof OcrBudget !== "undefined" && OcrBudget) ? OcrBudget : null;
  // GitHub : fast-change-check pacing constants. While the game is
  // focused and IRIS is reading, the scan loop wakes about every second and
  // only runs the full world read when the picture changed, a plate is
  // unconfirmed, or an unread candidate is retrying (SENTRY-HUD-Source
  // and behavior, ported). UNREAD_RETRY_MAX_MS caps how long a
  // detected-but-unread plate keeps the retry cadence.
  const FAST_CHECK_MS = Budget && Number(Budget.INTERVAL_FAST_CHECK_MS) > 0
    ? Number(Budget.INTERVAL_FAST_CHECK_MS)
    : 1000;
  const UNREAD_RETRY_MAX_MS = Budget && Number(Budget.UNREAD_RETRY_MAX_MS) > 0
    ? Number(Budget.UNREAD_RETRY_MAX_MS)
    : 15000;
  // 0.1.140 (READER-1, ticket 1422): the preview and crop canvases and the
  // debug-crop budget state are gone with the reader debug capture.
  const canvases = { world: {}, full: {}, chat: {}, mean: {} };
  let worldRecycle = Budget ? Budget.freshWorkerState(Date.now()) : { jobs: 0, startedAt: 0 };
  let chatRecycle = Budget ? Budget.freshWorkerState(Date.now()) : { jobs: 0, startedAt: 0 };
  let lastFingerprint = "";
  // GitHub : the byte-hash fingerprint of the last full frame the cheap
  // change check saw (separate from lastFingerprint, which stays in the
  // legacy w/h/mean/sample form for the backoff bookkeeping and tests).
  let lastGateFingerprint = "";
  // GitHub : local region fingerprints of the plates held after the last
  // read round (key -> {fp, box} with box in native-frame pixels). A steady
  // full-frame fingerprint with a CHANGED plate region is not a steady
  // picture: a plate moving in flight changes its own region every frame.
  let plateRegions = new Map();
  // GitHub review fix 2: the world tags of the last FULL world read.
  // A skipped cheap check must not emit an empty tag set (the reader status
  // flipped to "Reader: scanning" and the zero-filled list reached the HUD
  // on every skipped check): while the world frame is unchanged, the
  // previously read world tags are carried forward and merged with chat
  // tags. A real full read that finds no plates still clears them. The
  // existing 5000 ms hold in tag-retention.js is untouched.
  let lastWorldTags = [];
  let recycleLock = null;
  let recognizeInFlight = 0;
  let runId = 0;
  let createSeq = 0;
  const pendingCreates = { world: new Map(), chat: new Map() };
  let stuckTerminate = { world: 0, chat: 0 };
  const lateTerminates = { world: new Set(), chat: new Set() };
  let createBackoffMs = { world: 0, chat: 0 };
  let kindBackoffUntil = { world: 0, chat: 0 };
  let createAttemptAt = { world: [], chat: [] };
  let lastHealthAt = { fail: 0, missing: 0 };
  let readerStuck = false;
  let kindDegraded = { world: false, chat: false };
  // Watchdog / failure tracking (added for F31-01)
  let lastPassCompleted = 0;
  let consecutiveFailures = { world: 0, chat: 0 };
  const WATCHDOG_SILENT_MS = 30000;
  const MAX_CONSECUTIVE_FAILURES = 10;
  const deadlineTimers = new Set();
  // F31-04: capture health. An ended, inactive, long-muted or frozen capture
  // stream is restarted instead of re-reading a stale frame.
  const CAPTURE_STALL_MS = 30000;
  const CAPTURE_RESTART_MIN_MS = 2000;
  const CAPTURE_RESTART_MAX_PER_HOUR = 6;
  const CAPTURE_STALLED_HUD = "capture stalled, restarting screen capture";
  let lastStart = null;
  let captureClock = { value: -1, at: 0 };
  let captureRestartAt = [];
  let captureRestartTimer = null;
  let captureMuteTimer = null;
  let captureUnwatch = null;
  let captureRestartBlocked = false; // wayland: the game closed, no restart
  let gameWaiting = false;
  let gameGateArmed = false; // start() deferred: capture waits for the game
  let gameGateSub = null;
  let gameGateRunning = null;
  // F31-05: turning the reader off keeps the live capture stream (OCR stops,
  // the share stays granted) so turning it back on does not show the
  // Wayland/portal share dialog again. A kept stream is released after
  // KEEP_STREAM_MS, when it ends, or when a different source is wanted.
  const KEEP_STREAM_MS = 10 * 60 * 1000;
  let streamKey = "";
  let keptStream = null;
  let keptKey = "";
  let keptTimer = null;

  function streamLive(s) {
    try {
      const tracks = s && typeof s.getVideoTracks === "function" ? s.getVideoTracks() : [];
      return tracks.length > 0 && tracks.every((t) => t.readyState !== "ended");
    } catch { return false; }
  }

  function stopTracks(s) {
    try { s.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
  }

  function releaseKeptStream() {
    if (keptTimer) { clearTimeout(keptTimer); keptTimer = null; }
    if (keptStream) stopTracks(keptStream);
    keptStream = null;
    keptKey = "";
  }

  function keepStream(s, key) {
    releaseKeptStream();
    if (!streamLive(s)) { stopTracks(s); return; }
    keptStream = s;
    keptKey = key;
    keptTimer = setTimeout(() => {
      keptTimer = null;
      rlog("info", "[reader] releasing the paused capture stream");
      releaseKeptStream();
    }, KEEP_STREAM_MS);
  }

  function takeKeptStream(key) {
    const s = keptStream;
    const ok = s && keptKey === key && streamLive(s);
    if (keptTimer) { clearTimeout(keptTimer); keptTimer = null; }
    keptStream = null;
    keptKey = "";
    if (ok) return s;
    if (s) stopTracks(s);
    return null;
  }

  function bindCanvas(slot, w, h, attrs) {
    if (!slot.canvas) {
      slot.canvas = document.createElement("canvas");
      slot.ctx = slot.canvas.getContext("2d", attrs || { willReadFrequently: true });
    }
    if (Budget) Budget.applyCanvasSize(slot.canvas, w, h);
    else if (slot.canvas.width !== w || slot.canvas.height !== h) {
      slot.canvas.width = w;
      slot.canvas.height = h;
    }
    return slot;
  }

  // Long enough to alt-tab out of the game and answer a share dialog.
  const GUM_TIMEOUT_MS = 45000;
  // A PipeWire/portal stream can stay pending forever (e.g. a second share
  // dialog hidden behind a fullscreen game). Never wait silently.
  function withTimeout(promise, ms, label) {
    let timer = null;
    return new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`${label} timed out after ${Math.round(ms / 1000)}s`);
        err.name = "TimeoutError";
        // Stop a stream that arrives after we gave up.
        promise.then((late) => { try { late.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } }, () => {});
        reject(err);
      }, ms);
      promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
    });
  }

  function rlog(level, message) {
    try {
      const native = window.sentryOverlay;
      if (native && typeof native.appendLog === "function") {
        native.appendLog({ level, source: "reader", message: String(message).slice(0, 600) }).catch(() => {});
      }
    } catch { /* ignore */ }
  }

  function freshStats() {
    return {
      path: "", frames: 0, black: 0, w: 0, h: 0, mean: 0, ocrChars: 0, sample: "",
      tags: 0, emptyFrames: 0, chatNames: 0, chatRegion: "", errors: 0, lastError: "", windowStart: Date.now(), firstDiag: true,
      // (GPL-36): engine, finder/reader p50 sample rings, per-minute
      // rates and the iris->tesseract fallback count for the health line.
      // ticks counts real scan ticks (the fps numerator); empty/stalled frames
      // are not ticks.
      finderMs: [], readerMs: [], ticks: 0, confirmed: 0, rejects: 0, fallbacks: 0,
    };
  }

  // Median of a numeric ring; "-" when empty (no reads yet in the window).
  function p50Ms(samples) {
    const list = Array.isArray(samples) ? samples.filter((n) => Number.isFinite(n)).sort((a, b) => a - b) : [];
    if (!list.length) return "-";
    const mid = Math.floor(list.length / 2);
    const p50 = list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
    return String(Math.round(p50));
  }

  // Bounded sample ring for the finder/reader p50 (never grows past the cap).
  const TIMING_RING_MAX = 240;
  function noteReadMs(bucket, ms) {
    if (!bucket) return;
    const n = Number(ms);
    if (!Number.isFinite(n) || n < 0) return;
    bucket.finderMs.push(n);
    bucket.readerMs.push(n);
    if (bucket.finderMs.length > TIMING_RING_MAX) bucket.finderMs.splice(0, bucket.finderMs.length - TIMING_RING_MAX);
    if (bucket.readerMs.length > TIMING_RING_MAX) bucket.readerMs.splice(0, bucket.readerMs.length - TIMING_RING_MAX);
  }

  // Read candidates seen in the world pass: tesseract gives OCR lines, the
  // iris worker gives finder/reader items. Rejects = candidates - confirmed.
  function readCandidateCount(result) {
    const lines = (result && result.data && result.data.lines) || [];
    if (Array.isArray(lines) && lines.length) return lines.length;
    const items = (result && result.items) || [];
    return Array.isArray(items) ? items.length : 0;
  }

  function frameMean(source) {
    try {
      const slot = bindCanvas(canvases.mean, 64, 36);
      const sctx = slot.ctx;
      sctx.drawImage(source, 0, 0, 64, 36);
      const data = sctx.getImageData(0, 0, 64, 36).data;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
      return sum / (data.length / 4);
    } catch {
      return -1;
    }
  }

  // 0.1.140 (READER-1, ticket 1422): framePreview removed with the reader
  // debug capture; no frame image is ever made any more.

  // Periodic reader health line (always, counts only).
  // Rates per minute over the diag window, rounded. The window length is the
  // same value the line prints, so the two stay consistent.
  function perMinute(count, now) {
    const mins = Math.max(1, (now - stats.windowStart) / 60000);
    return String(Math.round((Number(count) || 0) / mins));
  }

  function maybeDiag(force) {
    if (!stats) return;
    const now = Date.now();
    const due = stats.firstDiag ? 15000 : DIAG_EVERY_MS;
    if (!force && now - stats.windowStart < due) return;
    // 0.1.140 (READER-1, ticket 1422): readerOpts.debugReader and the diag
    // frame upload are removed with the reader debug capture. The health line
    // below is unchanged (counts only, no image data).
    // (GPL-36): tell "wrong frame size or black frame" from "model
    // miss". engine, model names, captured frame size, capture fps, finder and
    // reader p50, confirmed names and rejects per minute and the iris->
    // tesseract fallback count join the counts. Counts only: no handles, no
    // names read, no image data. The line stays inside DIAG_LINE_MAX.
    // fps counts real scan ticks (stats.ticks), not empty/stalled frames.
    const secs = Math.round((now - stats.windowStart) / 1000);
    // correction test seam: let a TEST_HARNESS-only hook observe the
    // window state right before the diag resets it (the production line and
    // format are unchanged).
    if (TEST_HARNESS && typeof readerOpts.onDiagStats === "function") {
      try {
        readerOpts.onDiagStats({
          ticks: stats.ticks, emptyFrames: stats.emptyFrames, frames: stats.frames,
          windowMs: now - stats.windowStart,
        });
      } catch { /* ignore */ }
    }
    const finder = nameReaderEngine === "iris" ? IRIS_FINDER_MODEL : "-";
    const reader = nameReaderEngine === "iris" ? IRIS_READER_MODEL : "-";
    const summary = `[reader] ${secs}s path=${stats.path || "none"} frames=${stats.frames} `
      + `empty=${stats.emptyFrames} black=${stats.black} size=${stats.w}x${stats.h} mean=${Math.round(stats.mean)} ocrChars=${stats.ocrChars} `
      + `names=${stats.tags} chatNames=${stats.chatNames} chatRegion=${stats.chatRegion || "-"} errors=${stats.errors}`
      + ` engine=${nameReaderEngine} finder=${finder} reader=${reader}`
      // correction: fps is ticks per SECOND (one decimal), not the
      // per-minute rate; the window is guarded against zero length.
      + ` fps=${(stats.ticks / Math.max(1, (now - stats.windowStart) / 1000)).toFixed(1)}`
      + ` finderMs=${p50Ms(stats.finderMs)} readerMs=${p50Ms(stats.readerMs)}`
      + ` conf/min=${perMinute(stats.confirmed, now)} reject/min=${perMinute(stats.rejects, now)} fallbacks=${stats.fallbacks}`
      + (stats.lastError ? ` lastError=${stats.lastError}` : "");
    // GPL-36: no read text in the line. The debug OCR sample that used to be
    // appended here carried names read; it stays out of the health line (the
    // debug frame upload below is a separate channel).
    const bounded = summary.length > DIAG_LINE_MAX ? summary.slice(0, DIAG_LINE_MAX - 3) + "..." : summary;
    rlog(stats.frames && stats.black < stats.frames && stats.tags ? "info" : "warn", bounded);
    const path = stats.path;
    stats = freshStats();
    stats.path = path;
    stats.firstDiag = false;
  }

  function extractHandles(text, opts) {
    if (Parse) return Parse.extractFromText(text, opts).map((row) => row.handle);
    return [];
  }

  function classifyReticlePixel(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    if (max > 200 && sat < 0.2) return "white";
    if (r > 165 && r > g * 1.55 && r > b * 1.55) return "red";
    if (g > 155 && g > r * 1.25 && g >= b) return "green";
    if (b > 150 && g > 120 && r < 150 && b >= r) return "cyan";
    return "";
  }

  function findReticle(source) {
    try {
      const w = source.width;
      const h = source.height;
      if (w < 16 || h < 16) return null;
      const data = source.getContext("2d").getImageData(0, 0, w, h).data;
      const cols = 24;
      const rows = 14;
      const cellW = w / cols;
      const cellH = h / rows;
      const scores = [];
      let best = null;
      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          if (gx < 6) continue; // skip left chat column
          let white = 0;
          let red = 0;
          let green = 0;
          let cyan = 0;
          const x0 = Math.floor(gx * cellW);
          const y0 = Math.floor(gy * cellH);
          const x1 = Math.min(w, Math.floor((gx + 1) * cellW));
          const y1 = Math.min(h, Math.floor((gy + 1) * cellH));
          const step = 3;
          for (let y = y0; y < y1; y += step) {
            for (let x = x0; x < x1; x += step) {
              const i = (y * w + x) * 4;
              const kind = classifyReticlePixel(data[i], data[i + 1], data[i + 2]);
              if (kind === "white") white += 1;
              else if (kind === "red") red += 1;
              else if (kind === "green") green += 1;
              else if (kind === "cyan") cyan += 1;
            }
          }
          const score = white + red * 1.2 + green + cyan;
          const cell = { gx, gy, score, white, red, green, cyan };
          scores.push(cell);
          if (!best || cell.score > best.score) best = cell;
        }
      }
      if (!best || best.score < 18) return null;
      return {
        x: best.gx / cols,
        y: best.gy / rows,
        w: 2 / cols,
        h: 2 / rows,
        hostile: best.red > best.white && best.red >= best.green && best.red >= best.cyan,
        color: best.red >= best.white && best.red >= best.green && best.red >= best.cyan
          ? "red"
          : best.green >= best.cyan && best.green >= best.white
            ? "green"
            : best.cyan >= best.white
              ? "cyan"
              : "white",
      };
    } catch {
      return null;
    }
  }

  // 0.1.140 (READER-1, ticket 1422): pngFromCanvas and cropTag removed with
  // the reader debug capture; no crop or PNG is taken of any tag any more.

  // SPLIT-07H (, ): the worker lifecycle (create, backoff,
  // terminate, deadlines, recognize limit, recycle) lives in ocr-workers.js.
  // NameReader passes this shared state object once; the factory only changes
  // how the moved code reaches it (bare closure variables become s.* fields).
  // index.html / reader.html load ocr-workers.js before ocr.js, so OcrWorkers
  // is on the page; the vm unit tests load it into their sandbox the same way.
  const workerState = {
    get worker() { return worker; },
    set worker(v) { worker = v; },
    get chatWorker() { return chatWorker; },
    set chatWorker(v) { chatWorker = v; },
    get readerOpts() { return readerOpts; },
    get running() { return running; },
    get runId() { return runId; },
    get recognizeInFlight() { return recognizeInFlight; },
    set recognizeInFlight(v) { recognizeInFlight = v; },
    get createSeq() { return createSeq; },
    set createSeq(v) { createSeq = v; },
    get stuckTerminate() { return stuckTerminate; },
    set stuckTerminate(v) { stuckTerminate = v; },
    get readerStuck() { return readerStuck; },
    set readerStuck(v) { readerStuck = v; },
    get kindDegraded() { return kindDegraded; },
    set kindDegraded(v) { kindDegraded = v; },
    get worldRecycle() { return worldRecycle; },
    set worldRecycle(v) { worldRecycle = v; },
    get chatRecycle() { return chatRecycle; },
    set chatRecycle(v) { chatRecycle = v; },
    get recycleLock() { return recycleLock; },
    set recycleLock(v) { recycleLock = v; },
    pendingCreates,
    lateTerminates,
    // stop() reassigns these two let variables to fresh objects, so they need
    // get/set pairs like the other let-backed fields; a plain property would
    // capture the old object by value and drop the reset on the floor.
    get createBackoffMs() { return createBackoffMs; },
    set createBackoffMs(v) { createBackoffMs = v; },
    get kindBackoffUntil() { return kindBackoffUntil; },
    set kindBackoffUntil(v) { kindBackoffUntil = v; },
    createAttemptAt,
    lastHealthAt,
    deadlineTimers,
  };
  const Workers = (typeof OcrWorkers !== "undefined" && OcrWorkers) ? OcrWorkers : null;
  const workers = Workers
    ? Workers.create(workerState, { testHarness: TEST_HARNESS, rlog, resolveVendorDirUrl: vendorDirUrlResolver })
    : null;

  async function chatPass() {
    if (!Chat || !Parse || typeof Parse.extractChatFromOcr !== "function" || !fullCanvas) return [];
    const fw = fullCanvas.width;
    const fh = fullCanvas.height;
    if (fw < 64 || fh < 64) return [];
    const cw = await workers.ensureChatWorker();
    const region = chatRegion
      || (readerOpts.chatRegion ? Chat.clampRegion(readerOpts.chatRegion) : Chat.defaultRegion(fw, fh));
    // Crop first, then enlarge, within the OCR pixel budget (5120x1440, 4K).
    const { rect, scale, thresholds } = Chat.planCrop(fw, fh, region);
    const img = fullCtx.getImageData(rect.x, rect.y, rect.w, rect.h);
    const cuts = thresholds || CHAT_THRESHOLDS;
    const cut = cuts[chatTick % cuts.length];
    chatTick += 1;
    const pre = Chat.preprocess(img, { x: 0, y: 0, w: rect.w, h: rect.h }, scale, cut);
    const slot = bindCanvas(canvases.chat, pre.width, pre.height);
    chatCanvas = slot.canvas;
    slot.ctx.putImageData(new ImageData(pre.data, pre.width, pre.height), 0, 0);
    const result = await workers.recognizeWithLimit("chat", cw, chatCanvas, "chat OCR");
    if (Budget) chatRecycle.jobs += 1;
    const tags = Parse.extractChatFromOcr(result, {
      includeGlobalTags: readerOpts.includeGlobalTags !== false,
      includeGlobalContacts: readerOpts.includeGlobalContacts !== false,
      map: (b) => ({
        x: (rect.x + b.x0 / scale) / fw,
        y: (rect.y + b.y0 / scale) / fh,
        w: Math.max(0.01, (b.x1 - b.x0) / scale / fw),
        h: Math.max(0.01, (b.y1 - b.y0) / scale / fh),
      }),
    });
    if (stats) {
      stats.chatNames += tags.length;
      stats.chatRegion = `${region.x.toFixed(2)},${region.y.toFixed(2)},${region.w.toFixed(2)},${region.h.toFixed(2)}`;
    }
    // Always scan the whole configured/default chat area. Narrowing to where
    // the last names were found cropped out tags and new lines .
    chatRegion = null;
    return tags;
  }

  async function resolveSourceId(sourceId, sourceName) {
    const native = window.sentryOverlay;
    if (!native || typeof native.listSources !== "function") return sourceId;
    let sources = [];
    try {
      sources = await native.listSources();
    } catch (err) {
      rlog("warn", `[reader] listSources failed: ${err && err.message}; using saved ${sourceId}`);
      return sourceId;
    }
    rlog("info", `[reader] listSources returned ${sources.length}: ${sources.slice(0, 3).map((r) => r.id).join(",")}`);
    if (!sources.length) return sourceId;
    const id = String(sourceId || "");
    const name = String(sourceName || "").toLowerCase();
    const isStar = (row) => /star\s*citizen/i.test(row.name || "");
    const nameHit = (row) => {
      const n = String(row.name || "").toLowerCase();
      return Boolean(name) && (n === name || n.includes(name));
    };
    const starCitizen = sources.find(isStar) || null;
    // Same rules as pickCaptureSource in main.js (GitHub ): the saved id
    // is trusted only while that window's name still matches the saved name
    // (a reused handle is a different window, e.g. Discord); a saved source
    // for another app does not keep capture on that app while Star Citizen is
    // listed; otherwise Star Citizen; otherwise "" (no source — start() then
    // skips the capture and reports the pick-a-source status instead of
    // capturing another app).
    if (id && name) {
      const byId = sources.find((row) => row.id === id);
      if (byId && nameHit(byId)) {
        if (isStar(byId)) return byId.id;
        return (starCitizen || byId).id;
      }
    }
    if (name) {
      const exact = sources.find((row) => String(row.name || "").toLowerCase() === name);
      const byName = exact || sources.find(nameHit);
      if (byName) {
        if (isStar(byName)) return byName.id;
        return (starCitizen || byName).id;
      }
    }
    if (starCitizen) return starCitizen.id;
    // Wayland: the only "window" in the list is the portal share-dialog
    // placeholder (window:portal:0, see listCaptureSources in main.js).
    // It is a synthetic id, never a real window, so honoring it is not a
    // first-window fallback — it keeps the single share dialog working when
    // nothing else matches ( review correction).
    const portal = sources.find((row) => row.id === "window:portal:0");
    return portal ? portal.id : "";
  }

  async function start(sourceId, options) {
    const before = runId;
    await stop();
    if (runId !== before + 1) return;
    const myRun = runId;
    lastStart = { sourceId, options };
    intervalMs = (options && options.intervalMs) || 1600;
    onTags = options && options.onTags;
    readerOpts = options || {};
    // : engine comes from settings (start options); unknown values are
    // rejected and fall back to the default. The session fallback flag resets
    // only on a new start (an engine switch inside a run does not re-arm it).
    nameReaderEngine = NAME_READER_ENGINES.includes(options && options.nameReaderEngine)
      ? options.nameReaderEngine
      : "iris";
    irisFailedThisSession = false;
    stats = freshStats();
    if (TEST_HARNESS && readerOpts.video) {
      video = readerOpts.video;
      const world = bindCanvas(canvases.world, 16, 16);
      canvas = world.canvas;
      ctx = world.ctx;
      lastFingerprint = "";
      lastGateFingerprint = "";
      // GitHub review fix 2: a fresh start carries no world tags.
      lastWorldTags = [];
      running = true;
      // : on the iris path do not demand a tesseract world worker at
      // start — schedule the first tick right away; the tick creates what the
      // path needs (iris worker only until the session falls back).
      if (worldWorkerRequired()) {
        try {
          await workers.ensureWorker();
        } catch (err) {
          if (stats) {
            stats.errors += 1;
            stats.lastError = String((err && (err.message || err.name)) || err).slice(0, 120);
          }
          workers.noteReaderHealth("fail", `world OCR worker create failed; retry in ${Math.round((createBackoffMs.world || workers.CREATE_BACKOFF_MIN_MS) / 1000)}s`);
        } finally {
          if (myRun === runId && running) {
            if (worker) schedule();
            else schedule(createBackoffMs.world || workers.CREATE_BACKOFF_MIN_MS, true);
          }
        }
      } else {
        if (myRun === runId && running) schedule();
      }
      return;
    }
    rlog("info", `[reader] start: saved source=${sourceId}`);
    const native0 = window.sentryOverlay;
    let wayland = false;
    try { wayland = Boolean(native0 && native0.captureIsWayland && await native0.captureIsWayland()); } catch { wayland = false; }
    // 0.1.138 (ticket 1070): on Wayland, opening a capture is opening the
    // portal share dialog. With the game closed there is nothing to capture,
    // so the reader stays armed (no dialog) and starts when the game runs.
    // The armed wait must not report running: isRunning() true would make the
    // app.js gate think capture is live.
    if (wayland && typeof readerOpts.gameRunning === "function" && readerOpts.gameRunning() === false) {
      gameGateArmed = true;
      running = false;
      bindGameGate(myRun);
      rlog("info", "[reader] game not running; waiting for the game (no share dialog)");
      workers.reportHostHealth({ gameWaiting: true });
      if (typeof readerOpts.onHealth === "function") {
        try { readerOpts.onHealth("waiting for game"); } catch { /* ignore */ }
      }
      return;
    }
    // Wayland: one share dialog. Listing sources first opens a portal session
    // that Chromium cannot reuse, so the capture asked a second time.
    const liveId = wayland ? String(sourceId || "") : await resolveSourceId(sourceId, readerOpts.captureSourceName);
    // GitHub : saved source stale or absent and Star Citizen not in the
    // window list — do not capture an arbitrary window (Discord). Stop with
    // a clear error; the caller shows the "pick a capture source" status.
    if (!wayland && !liveId) {
      rlog("error", "[reader] no capture source found (saved source not in the window list, Star Citizen not listed)");
      throw new Error("no capture source found — pick one in Options (Star Citizen, borderless)");
    }
    // On Wayland the window is chosen in the portal, so any kept share fits.
    const wantKey = wayland ? "wayland" : `source:${liveId}`;
    const reuse = takeKeptStream(wantKey);
    rlog("info", `[reader] start: live source=${liveId}`);
    readerOpts.captureSourceId = liveId;
    const origChrome = readerOpts.getChromeRects;
    readerOpts.getChromeRects = () => {
      const native = window.sentryOverlay;
      if (native && typeof native.chromeRects === "function") return native.chromeRects(liveId);
      return origChrome ? origChrome() : [];
    };
    const constraints = {
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: "desktop",
          chromeMediaSourceId: liveId,
          maxFrameRate: 2,
          // Chrome keeps the source aspect ratio when scaling to fit these
          // maxima, so 5120x1440 stays 32:9; 4K and 5K-wide fit unchanged.
          maxWidth: 5120,
          maxHeight: 2160,
        },
      },
    };
    if (reuse) {
      stream = reuse;
      stats.path = "kept";
      rlog("info", "[reader] reusing the live capture stream (no share dialog)");
    } else if (wayland) {
      rlog("info", "[reader] Wayland: getDisplayMedia (single share dialog; pick Star Citizen)");
      try {
        stream = await withTimeout(navigator.mediaDevices.getDisplayMedia({
          audio: false,
          video: { width: { max: 5120 }, height: { max: 2160 }, frameRate: { max: 2 } },
        }), GUM_TIMEOUT_MS * 4, "getDisplayMedia");
        stats.path = "getDisplayMedia";
      } catch (err) {
        rlog("error", `[reader] getDisplayMedia failed: ${err && (err.name || "")} ${err && err.message}`);
        throw err;
      }
    } else try {
      rlog("info", `[reader] getUserMedia(${liveId}) requested`);
      stream = await withTimeout(navigator.mediaDevices.getUserMedia(constraints), GUM_TIMEOUT_MS, "getUserMedia");
      stats.path = "getUserMedia";
    } catch (err) {
      rlog("warn", `[reader] getUserMedia(${liveId}) failed: ${err && (err.name || "")} ${err && err.message}`);
      if (typeof navigator.mediaDevices.getDisplayMedia === "function") {
        try {
          rlog("info", "[reader] trying getDisplayMedia (main process hands it the picked window)");
          stream = await withTimeout(navigator.mediaDevices.getDisplayMedia({
            audio: false,
            video: true,
          }), GUM_TIMEOUT_MS * 3, "getDisplayMedia");
          stats.path = "getDisplayMedia";
        } catch (err2) {
          rlog("error", `[reader] getDisplayMedia failed: ${err2 && (err2.name || err2.message)}`);
          throw err2;
        }
      } else {
        throw err;
      }
    }
    streamKey = wantKey;
    try {
      const track = stream.getVideoTracks()[0];
      const st = track && track.getSettings ? track.getSettings() : {};
      rlog("info", `[reader] stream ok path=${stats.path} source=${liveId} label=${JSON.stringify((track && track.label) || "")} ${st.width || "?"}x${st.height || "?"}`);
    } catch { /* ignore */ }
    video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    // On Wayland the stream exists before the share dialog is answered; no
    // frames (and no play()) until the user picks the window.
    const waitNote = setTimeout(() => rlog("info", "[reader] waiting for the first frame (answer the share dialog if it is open)"), 5000);
    try { await video.play(); } finally { clearTimeout(waitNote); }
    const world = bindCanvas(canvases.world, 16, 16);
    canvas = world.canvas;
    ctx = world.ctx;
    lastFingerprint = "";
    lastGateFingerprint = "";
    // GitHub : a fresh start re-reads everything; no stale region holds.
    plateRegions = new Map();
    // GitHub review fix 2: a fresh start carries no world tags.
    lastWorldTags = [];
    clearUnreadPlates();
    if (myRun !== runId) {
      if (stream) {
        keepStream(stream, streamKey); // superseded start: a later start can reuse it
        stream = null;
      }
      try { video.pause(); video.srcObject = null; } catch { /* ignore */ }
      video = null;
      return;
    }
    running = true;
    captureRestartBlocked = false;
    bindGameGate(myRun);
    watchCapture(stream, myRun);
    rlog("info", "[reader] video playing; loading OCR worker");
    // : on the iris path the tesseract world worker is not required
    // at start; schedule immediately and let the tick create what it needs.
    if (!worldWorkerRequired()) {
      if (myRun === runId && running) schedule();
      return;
    }
    try {
      await workers.ensureWorker();
      if (myRun === runId && worker) rlog("info", "[reader] OCR worker ready; scanning");
    } catch (err) {
      if (stats) {
        stats.errors += 1;
        stats.lastError = String((err && (err.message || err.name)) || err).slice(0, 120);
      }
      workers.noteReaderHealth("fail", `world OCR worker create failed; retry in ${Math.round((createBackoffMs.world || workers.CREATE_BACKOFF_MIN_MS) / 1000)}s`);
    } finally {
      if (myRun === runId && running) {
        if (worker) schedule();
        else schedule(createBackoffMs.world || workers.CREATE_BACKOFF_MIN_MS, true);
      }
    }
  }

  function frameClock() {
    if (!video) return -1;
    try {
      if (typeof video.getVideoPlaybackQuality === "function") {
        const q = video.getVideoPlaybackQuality();
        if (q && Number(q.totalVideoFrames) > 0) return Number(q.totalVideoFrames);
      }
    } catch { /* fall back to the media clock */ }
    const t = Number(video.currentTime);
    return Number.isFinite(t) ? t : -1;
  }

  function clearCaptureMute() {
    if (captureMuteTimer) { clearTimeout(captureMuteTimer); captureMuteTimer = null; }
  }

  function unwatchCapture() {
    clearCaptureMute();
    if (captureUnwatch) { try { captureUnwatch(); } catch { /* ignore */ } }
    captureUnwatch = null;
  }

  function cancelCaptureRestart() {
    if (captureRestartTimer) { clearTimeout(captureRestartTimer); captureRestartTimer = null; }
  }

  // F31-04: listen for the capture ending or going quiet.
  function watchCapture(s, myRun) {
    unwatchCapture();
    captureClock = { value: frameClock(), at: Date.now() };
    const track = s && typeof s.getVideoTracks === "function" ? s.getVideoTracks()[0] : null;
    const bound = [];
    const on = (target, ev, fn) => {
      if (!target || typeof target.addEventListener !== "function") return;
      target.addEventListener(ev, fn);
      bound.push([target, ev, fn]);
    };
    on(track, "ended", () => captureStalled(myRun, "capture track ended"));
    on(s, "inactive", () => captureStalled(myRun, "capture stream inactive"));
    on(track, "mute", () => {
      clearCaptureMute();
      captureMuteTimer = setTimeout(() => {
        captureMuteTimer = null;
        if (track.muted !== false) captureStalled(myRun, "capture track muted");
      }, CAPTURE_STALL_MS);
    });
    on(track, "unmute", clearCaptureMute);
    captureUnwatch = () => bound.forEach(([t, ev, fn]) => { try { t.removeEventListener(ev, fn); } catch { /* ignore */ } });
    if (track && track.readyState === "ended") captureStalled(myRun, "capture track ended");
  }

  // A frame clock that has not moved for ~30 s while the game is focused is a
  // frozen capture; a still-sized last frame is not treated as live.
  function captureFrozen(myRun) {
    if (captureRestartTimer) return true; // restart pending: do not re-read the stale frame
    if (!stream) return false;
    const now = Date.now();
    const clock = frameClock();
    if (clock < 0) return false; // no frame clock to judge by
    if (clock !== captureClock.value || !focusCache.value) {
      captureClock = { value: clock, at: now };
      return false;
    }
    if (now - captureClock.at < CAPTURE_STALL_MS) return false;
    const secs = Math.round((now - captureClock.at) / 1000);
    captureClock = { value: clock, at: now };
    return captureStalled(myRun, `capture frozen for ${secs}s`);
  }

  // 0.1.138 (ticket 1070): on Wayland a capture stream that ends because the
  // game closed must NOT restart (a restart re-opens the share dialog with no
  // window to pick). The reader idles "waiting for game" and starts again when
  // game-running flips true. Only a restart while the game is still running
  // keeps the old per-hour cap behavior.
  function waylandGateEnabled() {
    return Boolean(readerOpts && typeof readerOpts.gameRunning === "function");
  }

  function gameClosed() {
    try { return Boolean(readerOpts && readerOpts.gameRunning && readerOpts.gameRunning() === false); } catch { return false; }
  }

  function gameClosedIdle(myRun, reason) {
    if (myRun !== runId || !running) return false;
    captureRestartBlocked = true;
    clearScanTimer();
    rlog("warn", `[reader] ${reason}; game closed, idling until the game runs again`);
    workers.reportHostHealth({ captureStalled: false, gameWaiting: true });
    if (typeof readerOpts.onHealth === "function") {
      try { readerOpts.onHealth("waiting for game"); } catch { /* ignore */ }
    }
    return true;
  }

  // A track ended / stream inactive: with the game closed this is the game
  // exiting, not a capture fault. Wayland only: elsewhere the restart below
  // is unchanged (and harmless, no portal dialog involved).
  function captureGameGate(myRun, reason) {
    if (!waylandGateEnabled() || !gameClosed()) return false;
    return gameClosedIdle(myRun, reason);
  }

  // game:running listener while the reader runs: game closed -> cancel a
  // pending restart; game back -> clear the idle block and start again.
  function onGameGateChange(payload) {
    const running = Boolean(payload && payload.gameRunning);
    gameGateRunning = running;
    if (!running) {
      cancelCaptureRestart();
      return;
    }
    if (gameGateArmed) {
      // start() was deferred while the game was closed: capture now.
      const args = lastStart;
      gameGateArmed = false;
      if (!args) return;
      Promise.resolve().then(async () => {
        try {
          await start(args.sourceId, args.options);
          rlog("info", "[reader] game running; capture started");
          workers.reportHostHealth({ gameWaiting: false });
        } catch (err) {
          rlog("warn", `[reader] capture start on game-return failed: ${err && (err.name || err.message)}`);
        }
      });
      return;
    }
    if (!captureRestartBlocked) return;
    captureRestartBlocked = false;
    const args = lastStart;
    if (!args) return;
    Promise.resolve().then(async () => {
      try {
        await stop({ release: true });
        await start(args.sourceId, args.options);
        rlog("info", "[reader] game running again; capture restarted");
        workers.reportHostHealth({ captureStalled: false });
      } catch (err) {
        rlog("warn", `[reader] restart on game-return failed: ${err && (err.name || err.message)}`);
        if (!scheduleCaptureRestart()) workers.noteStuckHealth();
      }
    });
  }

  function bindGameGate(myRun) {
    unbindGameGate();
    const native = window.sentryOverlay;
    if (!waylandGateEnabled() || !native || typeof native.onGameRunning !== "function") return;
    gameGateRunning = !gameClosed();
    gameGateSub = native.onGameRunning((payload) => {
      if (myRun !== runId) return;
      onGameGateChange(payload);
    });
  }

  function unbindGameGate() {
    if (gameGateSub) { try { gameGateSub(); } catch { /* ignore */ } }
    gameGateSub = null;
    gameGateRunning = null;
  }

  function gameIsWaiting() {
    return Boolean(captureRestartBlocked || gameGateArmed);
  }

  // Warn, pause the scan and restart capture after a short backoff (capped per
  // hour). Returns true when a restart was scheduled.
  function captureStalled(myRun, reason) {
    if (myRun !== runId || !running) return false;
    if (captureRestartTimer) return true;
    if (captureGameGate(myRun, reason)) return true;
    rlog("warn", `[reader] ${reason}; restarting capture`);
    workers.noteReaderHealth("capture", `${CAPTURE_STALLED_HUD} (${reason})`);
    workers.reportHostHealth({ captureStalled: true, health: CAPTURE_STALLED_HUD });
    if (typeof readerOpts.onHealth === "function") {
      try { readerOpts.onHealth(CAPTURE_STALLED_HUD); } catch { /* ignore */ }
    }
    if (!scheduleCaptureRestart()) {
      workers.noteStuckHealth(); // out of restarts: show the visible "reader stuck" HUD
      return false;
    }
    clearScanTimer();
    return true;
  }

  function scheduleCaptureRestart() {
    if (captureRestartTimer) return true;
    const now = Date.now();
    captureRestartAt = captureRestartAt.filter((t) => now - t < workers.CREATE_RETRY_WINDOW_MS);
    if (captureRestartAt.length >= CAPTURE_RESTART_MAX_PER_HOUR) {
      workers.noteReaderHealth("capture", "capture keeps stalling; restart limit reached, toggle the name reader to retry");
      return false;
    }
    captureRestartAt.push(now);
    const delay = Math.min(workers.CREATE_BACKOFF_MAX_MS, CAPTURE_RESTART_MIN_MS * 2 ** (captureRestartAt.length - 1));
    const args = lastStart;
    captureRestartTimer = setTimeout(async () => {
      captureRestartTimer = null;
      if (!args) return;
      // Wayland + game closed: do not restart into a share dialog with no
      // window to pick. The game-running listener restarts when it flips true.
      if (waylandGateEnabled() && gameClosed()) {
        captureRestartBlocked = true;
        rlog("info", "[reader] capture restart skipped: game closed, waiting for the game");
        workers.reportHostHealth({ captureStalled: false, gameWaiting: true });
        return;
      }
      try {
        await stop({ release: true }); // never reuse the stalled stream
        await start(args.sourceId, args.options);
        rlog("info", "[reader] capture restarted");
        workers.reportHostHealth({ captureStalled: false });
      } catch (err) {
        rlog("warn", `[reader] capture restart failed: ${err && (err.name || err.message)}`);
        if (!scheduleCaptureRestart()) workers.noteStuckHealth();
      }
    }, delay);
    return true;
  }

  const FOCUS_CACHE_MS = 500;
  let focusCache = { at: 0, value: true };

  async function sourceFocused() {
    const t = Date.now();
    if (t - focusCache.at < FOCUS_CACHE_MS) return focusCache.value;
    let value = true;
    if (typeof readerOpts.isSourceFocused === "function") {
      try { value = await readerOpts.isSourceFocused(); } catch { value = true; }
    }
    focusCache = { at: t, value: Boolean(value) };
    return focusCache.value;
  }

  function clearScanTimer() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function schedule(nextMs, rawBackoff) {
    if (!running) return;
    clearScanTimer();
    let delay;
    if (rawBackoff) {
      delay = Math.min(workers.CREATE_BACKOFF_MAX_MS, Math.max(workers.CREATE_BACKOFF_MIN_MS, Math.round(Number(nextMs) || workers.CREATE_BACKOFF_MIN_MS)));
    } else {
      delay = Budget ? Budget.clampBase(nextMs != null ? nextMs : intervalMs) : (nextMs != null ? nextMs : intervalMs);
      intervalMs = delay;
    }
    timer = setTimeout(tick, delay);
  }

  // F31-01: unified watchdog — recycle both workers and reschedule when a pass
  // has not completed for ~30s. Never tears down the user's capture (stream);
  // re-capturing is handled by the capture watch (F31-04). Returns true when it fired, so
  // tick() can stop instead of racing the rescheduled tick.
  async function watchdogIfSilent() {
    if (!running) return false;
    const now = Date.now();
    if (lastPassCompleted === 0 || now - lastPassCompleted < WATCHDOG_SILENT_MS) return false;
    rlog("warn", `[reader] watchdog: no pass in ${Math.round((now - lastPassCompleted) / 1000)}s, recycling workers`);
    const staleWorker = worker;
    const staleChat = chatWorker;
    worker = null;
    chatWorker = null;
    try { await workers.waitTerminate(staleWorker, "world", "watchdog terminate"); } catch { /* ignore */ }
    try { await workers.waitTerminate(staleChat, "chat", "watchdog terminate chat"); } catch { /* ignore */ }
    // Reset the streak so the fresh workers get a clean slate.
    consecutiveFailures = { world: 0, chat: 0 };
    // Restart the silence window: the recycled workers get a full fresh ~30s
    // to finish a pass. Without this the next tick still sees the stale
    // lastPassCompleted, re-fires the watchdog, and kills the workers it
    // just created in a recycle loop.
    lastPassCompleted = Date.now();
    // Reschedule with backoff so the next tick creates fresh workers.
    schedule(createBackoffMs.world || workers.CREATE_BACKOFF_MIN_MS, true);
    return true;
  }

  // F31-01: after N consecutive failures on one kind, log a warning, surface
  // reader health in the UI, and force a fresh worker for that kind.
  async function checkConsecutiveFailures(kind) {
    if (consecutiveFailures[kind] < MAX_CONSECUTIVE_FAILURES) return;
    consecutiveFailures[kind] = 0;
    const msg = `[reader] ${kind} OCR failed ${MAX_CONSECUTIVE_FAILURES} times in a row; forcing a new worker`;
    rlog("warn", msg);
    workers.noteReaderHealth("fail", msg);
    // Surface reader health in the UI via the existing reader-to-UI status path.
    workers.noteStuckHealth();
    // Force a new worker: terminate the current one (if any) so the next
    // ensure*() call creates a fresh instance.
    const w = kind === "chat" ? chatWorker : worker;
    if (w) {
      try { await workers.waitTerminate(w, kind, `${kind} OCR forced recycle`); } catch { /* ignore */ }
      if (kind === "chat") chatWorker = null;
      else worker = null;
    }
  }

  // (GitHub ): on the iris path (and until the session falls
  // back to tesseract) the tesseract WORLD worker must not gate the scan loop.
  // 0.1.138 start() awaited ensureWorker() unconditionally and tick() bailed
  // out on a missing world worker, so a broken vendored createWorker import
  // left the reader in the 60 s create backoff and IRIS never scanned a frame.
  // The chat worker stays required on both paths (the chat pass needs it).
  function worldWorkerRequired() {
    return !(nameReaderEngine === "iris" && !irisFailedThisSession);
  }

  async function tick() {
    const myRun = runId;
    if (!running || !video || myRun !== runId) return;
    // F31-01: watchdog check at tick start (unified, never tears down capture).
    // When it fires it has already scheduled the next tick.
    if (await watchdogIfSilent()) return;
    if (myRun !== runId || !running) return;
    // F31-04: a frozen capture is restarted, not re-read.
    if (captureFrozen(myRun)) return;
    let failed = false;
    let empty = false;
    let tickHadTags = false;
    let tickMean = -1;
    let tickSample = "";
    let tickBlack = false;
    let tickHasUnconfirmed = false;
    let skipSchedule = false;
    // GitHub hoisted tick state for the finally block and the gate.
    let irisPath = false, fullW = 0, fullH = 0, frameBytes = null, result = null, tags = [], gateSkip = false;
    try {
      if (worldWorkerRequired()) {
        try {
          await workers.ensureWorker();
        } catch (err) {
          failed = true;
          consecutiveFailures.world += 1;
          if (stats) {
            stats.errors += 1;
            stats.lastError = String((err && (err.message || err.name)) || err).slice(0, 120);
          }
          workers.noteReaderHealth("fail", `world OCR worker create failed; retry in ${Math.round((createBackoffMs.world || workers.CREATE_BACKOFF_MIN_MS) / 1000)}s`);
          await checkConsecutiveFailures("world");
        }
      }
      try {
        await workers.ensureChatWorker();
      } catch (err) {
        failed = true;
        consecutiveFailures.chat += 1;
        if (stats) {
          stats.errors += 1;
          stats.lastError = `chat: ${String((err && (err.message || err.name)) || err).slice(0, 100)}`;
        }
        await checkConsecutiveFailures("chat");
      }
      if (myRun !== runId || !running) return;
      if (worldWorkerRequired() && !worker) {
        failed = true;
        consecutiveFailures.world += 1;
        workers.noteReaderHealth("missing", `world OCR worker missing; retry in ${Math.round((createBackoffMs.world || workers.CREATE_BACKOFF_MIN_MS) / 1000)}s`);
        await checkConsecutiveFailures("world");
        return;
      }
      let w = Math.max(1, video.videoWidth || 0);
      let h = Math.max(1, video.videoHeight || 0);
      if (w < 8 || h < 8) {
        // : empty/stalled frames are not ticks (no fps inflation).
        if (stats) stats.emptyFrames += 1;
        maybeDiag(false);
        empty = true;
        skipSchedule = true;
        return;
      }
      // : every real scan tick counts toward the health-line fps.
      if (stats) stats.ticks += 1;
      const fullSlot = bindCanvas(canvases.full, w, h);
      fullCanvas = fullSlot.canvas;
      fullCtx = fullSlot.ctx;
      fullCtx.drawImage(video, 0, 0, w, h);
      fullW = w;
      fullH = h;
      // GitHub : the native RGB24 frame of THIS tick. Extracted once;
      // the IRIS read uses it directly and the cheap change check hashes it
      // (full-frame fingerprint plus padded per-plate region hashes).
      frameBytes = null;
      // : the iris path reads native-resolution frames and must NOT
      // apply the WORLD_MAX downscale constants; the tesseract path downscales.
      irisPath = nameReaderEngine === "iris" && !irisFailedThisSession;
      let ws = 1;
      if (!irisPath) ws = Math.min(1, WORLD_MAX_W / w, WORLD_MAX_H / h);
      w = Math.max(1, Math.round(w * ws));
      h = Math.max(1, Math.round(h * ws));
      const worldSlot = bindCanvas(canvases.world, w, h);
      canvas = worldSlot.canvas;
      ctx = worldSlot.ctx;
      ctx.drawImage(fullCanvas, 0, 0, w, h);
      if (stats) {
        const mean = frameMean(canvas);
        tickMean = mean;
        tickBlack = mean >= 0 && mean < 4;
        stats.frames += 1;
        stats.w = fullW;
        stats.h = fullH;
        stats.mean = mean;
        if (tickBlack) stats.black += 1;
      }
      let chromeRects = [];
      // : on the iris path the tesseract world worker is not needed
      // (lazy spawn); on the tesseract path behavior is unchanged.
      if (typeof readerOpts.getChromeRects === "function") {
        try { chromeRects = (await readerOpts.getChromeRects()) || []; } catch { chromeRects = []; }
      }
      if (chromeRects.length) {
        ctx.fillStyle = "#000000";
        for (const rect of chromeRects) {
          const rx = Math.max(0, Math.floor((Number(rect.x) || 0) * w));
          const ry = Math.max(0, Math.floor((Number(rect.y) || 0) * h));
          const rw = Math.min(w - rx, Math.ceil((Number(rect.w) || 0) * w));
          const rh = Math.min(h - ry, Math.ceil((Number(rect.h) || 0) * h));
          if (rw > 1 && rh > 1) ctx.fillRect(rx, ry, rw, rh);
          fullCtx.fillStyle = "#000000";
          fullCtx.fillRect(
            Math.floor((Number(rect.x) || 0) * fullW),
            Math.floor((Number(rect.y) || 0) * fullH),
            Math.ceil((Number(rect.w) || 0) * fullW),
            Math.ceil((Number(rect.h) || 0) * fullH),
          );
        }
      }
      const reticle = findReticle(canvas);
      if (myRun !== runId || !running) {
        skipSchedule = true;
        return;
      }
      // GitHub (port of SENTRY-HUD 0.1.7-0.1.9 reader pacing, SENTRY-HUD
      // reader-supervisor issue / SENTRY-HUD-Source): while the game
      // is focused and IRIS is reading, the scan loop wakes about every
      // second and only runs the full world read when the picture changed,
      // a plate is unconfirmed, or an unread candidate is retrying. The
      // cheap check hashes EVERY pixel of the full-resolution frame (a small
      // new nameplate on a 3440x1440 frame still counts as a change), plus
      // padded per-plate region hashes so a plate moving in flight counts
      // even when the rest of the frame is steady. Chat reading is NOT part
      // of the gate: the chat pass below runs on every real scan tick, and
      // the user's intervalMs (when it is faster than the fast check) is
      // honored because the gate skips at most FAST_CHECK_MS - 1.
      // gateSkip is hoisted with the other tick state above.
      let gateFocused = true;
      let gateUnreadPinned = false;
      if (irisPath && !tickBlack) {
        const nowMs = Date.now();
        try { gateFocused = await sourceFocused(); } catch { gateFocused = true; }
        gateUnreadPinned = hasRecentUnreadPlates(nowMs);
        // GitHub review fix (round 3): a plate still unconfirmed
        // (confirm.js) triggers a full read on ANY frame brightness, not
        // only on a dark one. The old check was dead code: this block only
        // runs when !tickBlack, so tickMean < 4 could never hold here and
        // an unconfirmed plate never re-read on a normal steady frame.
        // Bounded by the stale limit inside countUnconfirmedOnscreenPlates;
        // unfocused, black-frame and empty-frame pacing still win upstream.
        const gateHasUnconfirmed = gateFocused
          && countUnconfirmedOnscreenPlates(nowMs) > 0;
        if (gateFocused && intervalMs >= FAST_CHECK_MS && !gateHasUnconfirmed && !gateUnreadPinned) {
          // Native RGB24 bytes for this tick's cheap check (extracted once;
          // the IRIS read below reuses them).
          if (!frameBytes) {
            const nativeBytes = fullCtx.getImageData(0, 0, fullW, fullH).data;
            frameBytes = new Uint8Array(nativeBytes.length / 4 * 3);
            for (let i = 0, j = 0; i < nativeBytes.length; i += 4, j += 3) {
              frameBytes[j] = nativeBytes[i];
              frameBytes[j + 1] = nativeBytes[i + 1];
              frameBytes[j + 2] = nativeBytes[i + 2];
            }
          }
          const fp = Budget ? Budget.frameFingerprint({
            bytes: frameBytes,
            w: fullW,
            h: fullH,
            mean: tickMean,
          }) : "";
          let regionChanged = false;
          if (Budget && plateRegions.size) {
            for (const entry of plateRegions.values()) {
              const boxFp = Budget.regionFingerprint({
                bytes: frameBytes,
                w: fullW,
                h: fullH,
                box: entry && entry.box,
              });
              if (boxFp && entry.fp && boxFp !== entry.fp) {
                regionChanged = true;
                break;
              }
            }
          }
          const gateChanged = Budget
            ? (!fp || !Budget.framesLookSame(fp, lastGateFingerprint) || regionChanged)
            : true;
          if (!gateChanged) {
            gateSkip = true;
            schedule(Math.min(FAST_CHECK_MS, intervalMs));
          } else {
            lastGateFingerprint = fp || lastGateFingerprint;
          }
        }
      }
      // (GPL-36): finder/reader timings. The wasm module runs finder
      // and reader in ONE call (native/iris-wasm detect_and_read), so the
      // worker wall time is sampled for both rings: an honest per-stage split
      // needs a wasm change the reader cannot make from here.
      const readStartedAt = Date.now();
      if (gateSkip) {
        // Cheap change check found a steady picture with nothing to pin a
        // read: skip the full world read entirely this tick. Review fix 2:
        // a skipped check must NOT emit an empty tag set (that flipped the
        // reader status to "Reader: scanning" and sent the zero-filled list
        // to the HUD on every skipped check). The previously read world
        // tags are carried forward while the world frame is unchanged and
        // merged with fresh chat tags; the existing 5000 ms hold in
        // tag-retention.js is untouched. A REAL full read that finds no
        // plates still clears them (that path updates lastWorldTags below).
        const carried = lastWorldTags.slice();
        const out = carried.slice();
        const have = new Set(out.map((t) => String(t.handle || "").toLowerCase()));
        try {
          const chatTags = await chatPass();
          consecutiveFailures.chat = 0;
          for (const tag of chatTags) {
            const key = String(tag.handle || "").toLowerCase();
            if (!have.has(key)) { have.add(key); out.push(tag); }
          }
        } catch (err) {
          consecutiveFailures.chat += 1;
          if (stats) {
            stats.errors += 1;
            stats.lastError = `chat: ${String((err && (err.name || err.message)) || err).slice(0, 100)}`;
          }
          await checkConsecutiveFailures("chat");
        }
        const outTags = Budget ? Budget.capTags(out) : out;
        if (typeof onTags === "function" && myRun === runId && running) onTags(outTags);
        // The finally block schedules the next fast check (gateSkip) instead
        // of a backoff, so the loop keeps waking about every second. Return
        // here so the fall-through Parse.extractFromOcr(null) path does not
        // overwrite the carried tags with an empty list at the second onTags.
        return;
      } else if (irisPath) {
        try {
          const iw = await spawnIrisWorker();
          // rework 4042 item (4): the native full-resolution frame
          // as RGB24 bytes; native width/height and the native window height
          // go to the finder (readFrame(frameBytes, width, height, windowHeight)).
          if (!frameBytes) {
            const nativeBytes = fullCtx.getImageData(0, 0, fullW, fullH).data;
            frameBytes = new Uint8Array(nativeBytes.length / 4 * 3);
            for (let i = 0, j = 0; i < nativeBytes.length; i += 4, j += 3) {
              frameBytes[j] = nativeBytes[i];
              frameBytes[j + 1] = nativeBytes[i + 1];
              frameBytes[j + 2] = nativeBytes[i + 2];
            }
          }
          result = await iw.readFrame(frameBytes, fullW, fullH, fullH);
        } catch (err) {
          irisFailedThisSession = true;
          irisWorker = null;
          // : count the iris->tesseract fallback for the health line.
          if (stats) stats.fallbacks += 1;
          workers.noteReaderHealth("fail", `iris world reader failed; falling back to tesseract: ${String((err && (err.message || err.name)) || err).slice(0, 80)}`);
          if (myRun !== runId || !running) {
            skipSchedule = true;
            return;
          }
          // : after the session fell back, the tesseract world worker
          // is required again — create it lazily now, and bail (with the normal
          // backoff) when it cannot be created.
          try {
            await workers.ensureWorker();
          } catch { /* noteReaderHealth already ran inside ensureWorker */ }
          if (!worker) {
            skipSchedule = true;
            return;
          }
          result = await workers.recognizeWithLimit("world", worker, canvas, "world OCR");
        }
      } else {
        if (!worker) {
          skipSchedule = true;
          return;
        }
        result = await workers.recognizeWithLimit("world", worker, canvas, "world OCR");
      }
      if (!gateSkip) {
        if (stats) noteReadMs(stats, Date.now() - readStartedAt);
        if (Budget) worldRecycle.jobs += 1;
      }
      // Issue : an IRIS reply ({type:"result", items:[...]}) goes through
      // the IRIS-to-tag adapter (fractional positions, contact codes dropped);
      // the Tesseract path stays on Parse.extractFromOcr.
      if (isIrisReply(result)) {
        tags = irisReplyToTags(result, fullW, fullH, {
          includeGlobalTags: readerOpts.includeGlobalTags !== false,
          includeGlobalContacts: readerOpts.includeGlobalContacts !== false,
          reticle,
          // Issue : the captured RGB24 frame for plate colour sampling.
          frameBytes,
        });
      } else {
        tags = Parse
          ? Parse.extractFromOcr(result, { w, h }, {
            includeGlobalTags: readerOpts.includeGlobalTags !== false,
            includeGlobalContacts: readerOpts.includeGlobalContacts !== false,
            reticle,
          })
          : [];
      }
      // Issue : run the IRIS confirm pipeline on the IRIS tags the
      // reader produced (before the chat pass adds non-world tags). Each
      // tag carries the confirmed confidence and, for an already-confirmed
      // plate still on screen, the "confirmed-seen" event so the name stays
      // fresh. The Tesseract path is untouched.
      if (Confirm && isIrisReply(result)) {
        try {
          if (!confirmPolicy) {
            confirmStates = new Map();
            confirmPolicy = new Confirm.ReadPolicy(Confirm.defaultPipelineSettings(), (name) => (
              NameRules && typeof NameRules.isContactCode === "function" && NameRules.isContactCode(name)
                ? Confirm.NameClass.Contact
                : Confirm.NameClass.Valid
            ));
          }
          const confirmedOut = Confirm.confirmFromTags(tags, confirmStates, confirmPolicy, Date.now());
          // Issue (SENTRY-Overlay-Source part 4, item 5; porting
          // SENTRY-HUD ): position-grouped single-char flicker consensus.
          // confirmFromTags keys plate states by exact lowercased handle, so a
          // one-char-off misread starts its own plate and never confirms; this
          // pass merges nearby sibling plates within edit distance 1 and
          // promotes the majority reading. Promoted plates join the tag output
          // as confirmed so the name keeps flowing while the plate is seen.
          if (typeof Confirm.confirmNearMatchConsensus === "function") {
            const promoted = Confirm.confirmNearMatchConsensus(confirmStates, confirmPolicy);
            for (const p of promoted || []) confirmedOut.push(p);
          }
          tags = confirmedOut.map((r) => Object.assign({}, r.tag, {
            confirmed: r.output && r.output.confidence === "confirmed",
            confirmedSeen: r.event === Confirm.PolicyEvent.ConfirmedSeen,
            // Issue : the confirmed plate's sampled colour, when this
            // read sampled one (r.tag.colourName). Unreadable samples stay
            // absent; the reader-side lookup keeps the last readable colour.
            plateColour: r.tag && r.tag.colourName ? r.tag.colourName : undefined,
          }));
          // Issue : remember the last readable sampled colour per
          // confirmed handle. A confirmed tag without a fresh readable
          // sample falls back to the held colour so the stance never
          // flickers between reads of the same plate.
          for (const t of tags) {
            if (!t || !t.confirmed) continue;
            const key = String(t.handle || "").trim().toLowerCase();
            if (!key) continue;
            if (t.plateColour) plateColourLookup[key] = t.plateColour;
            else if (plateColourLookup[key]) t.plateColour = plateColourLookup[key];
            // Issue : the observed stance for the local in-memory
            // lookup (confirmed handle -> hostile/ally/neutral). Unknown
            // or ambiguous colours never produce a stance.
            t.plateStance = PlateColor && typeof PlateColor.stanceForColour === "function"
              ? PlateColor.stanceForColour(t.plateColour)
              : null;
          }
        } catch (err) {
          // Confirmation must never break a read: on any internal error the
          // plain tags go through unchanged.
          confirmPolicy = null;
          confirmStates = null;
        }
      }
      // GitHub review fix 2: remember this FULL read's world tags (chat
      // tags are merged below and never carried). A skipped cheap check
      // re-emits them while the world frame is unchanged; a real read that
      // finds no plates replaces the book with [], which clears the tags.
      lastWorldTags = tags.slice();
      try {
        const chatTags = await chatPass();
        consecutiveFailures.chat = 0;
        const have = new Set(tags.map((t) => String(t.handle || "").toLowerCase()));
        for (const tag of chatTags) {
          const key = String(tag.handle || "").toLowerCase();
          if (!have.has(key)) { have.add(key); tags.push(tag); }
        }
      } catch (err) {
        consecutiveFailures.chat += 1;
        if (stats) {
          stats.errors += 1;
          stats.lastError = `chat: ${String((err && (err.message || err.name)) || err).slice(0, 100)}`;
        }
        await checkConsecutiveFailures("chat");
      }
      if (stats) {
        const text = String((result && result.data && result.data.text) || "").replace(/\s+/g, " ").trim();
        stats.ocrChars = Math.max(stats.ocrChars, text.length);
        if (text) stats.sample = text.slice(0, 160).replace(/"/g, "'");
        tickSample = stats.sample || "";
        stats.tags += tags.length;
        // (GPL-36): the health line needs rates, not the raw counts
        // (the counts stay above in names=/chatNames= for the log format the
        // existing checks pin).
        stats.confirmed += tags.length;
        stats.rejects += Math.max(0, readCandidateCount(result) - tags.length);
      }
      tickHadTags = tags.length > 0;
      // Issue : remember whether any plate is still unconfirmed after this
      // pass, so the unchanged-frame backoff below can be capped at 1500 ms
      // while a plate near confirmation keeps being re-read.
      tickHasUnconfirmed = countUnconfirmedOnscreenPlates(Date.now());
      // GitHub (port of SENTRY-HUD itemIsUnreadCandidate): IRIS items
      // with plausible geometry and no accepted name are unread candidates
      // — the finder saw a nameplate, IRIS could not read a name from it.
      // Count them BEFORE the adapter drops the nameless plates, so the
      // unread-retry cap below keeps the reader retrying them at 1500 ms.
      if (irisPath) noteUnreadCandidates(result, fullW, fullH, Date.now());
      // 0.1.140 (READER-1, ticket 1422): the per-tag debug crop capture
      // (ocrText/screenshotPng under readerOpts.debugReader) is removed.
      const outTags = Budget ? Budget.capTags(tags) : tags;
      if (typeof onTags === "function" && myRun === runId && running) onTags(outTags);
      // Successful pass: reset world failure streak and record completion time.
      consecutiveFailures.world = 0;
      lastPassCompleted = Date.now();
    } catch (err) {
      failed = true;
      consecutiveFailures.world += 1;
      if (stats) {
        stats.errors += 1;
        stats.lastError = String((err && (err.message || err.name)) || err).slice(0, 120);
      }
      if (myRun === runId && running && typeof onTags === "function") {
        onTags([], err);
      }
      await checkConsecutiveFailures("world");
    } finally {
      if (myRun !== runId) return;
      maybeDiag(false);
      if (!running) return;
      // Always schedule the next tick — never leave the loop dangling.
      // GitHub : a cheap-check skip is NOT a backoff: schedule the next
      // fast check instead of the 10 s worker-create backoff, or the loop
      // would never wake about every second.
      if (gateSkip) {
        schedule(Math.min(FAST_CHECK_MS, intervalMs));
        return;
      }
      if (skipSchedule || failed || empty) {
        schedule(createBackoffMs.world || workers.CREATE_BACKOFF_MIN_MS, true);
        return;
      }
      let focused = true;
      try { focused = await sourceFocused(); } catch { focused = true; }
      if (myRun !== runId || !running) return;
      // GitHub : the full-frame fingerprint for the backoff bookkeeping
      // keeps the legacy w/h/mean/sample string form (the cheap change check
      // above hashes the actual pixels instead).
      const fp = Budget ? Budget.frameFingerprint({
        w: irisPath ? fullW : (canvas && canvas.width),
        h: irisPath ? fullH : (canvas && canvas.height),
        mean: tickMean,
        sample: tickSample,
      }) : "";
      // GitHub : after a FULL world read the gate's baseline must move
      // to what this read actually saw, or the next cheap check would see a
      // "changed" picture forever and the fast cadence would never engage.
      // The cheap-check path already stamps lastGateFingerprint itself.
      if (irisPath && !gateSkip && frameBytes && Budget) {
        const gateFp = Budget.frameFingerprint({
          bytes: frameBytes,
          w: fullW,
          h: fullH,
          mean: tickMean,
        });
        if (gateFp) lastGateFingerprint = gateFp;
      }
      // GitHub : refresh the padded per-plate region fingerprints from
      // this pass's IRIS reply (world tags only; chat tags have no plate
      // geometry). The gate compares the NEXT tick's padded region hashes
      // against these, so a plate moving in flight counts as a change.
      if (irisPath && Budget && isIrisReply(result)) {
        const nextRegions = new Map();
        for (const t of tags) {
          if (!t || t.chat) continue;
          const box = {
            x: (Number(t.x) || 0) * fullW,
            y: (Number(t.y) || 0) * fullH,
            w: (Number(t.w) || 0) * fullW,
            h: (Number(t.h) || 0) * fullH,
          };
          const rfp = Budget.regionFingerprint({
            bytes: frameBytes,
            w: fullW,
            h: fullH,
            box,
          });
          if (rfp) {
            const key = `${Math.round(box.x)},${Math.round(box.y)}`;
            nextRegions.set(key, { fp: rfp, box });
          }
        }
        plateRegions = nextRegions;
      } else if (irisPath) {
        // No IRIS-shaped reply this pass: nothing to hold region checks on.
        plateRegions = new Map();
      }
      const changed = Budget ? !Budget.framesLookSame(fp, lastFingerprint) : true;
      lastFingerprint = fp || lastFingerprint;
      const unreadPinned = hasRecentUnreadPlates(Date.now());
      if (unreadPinned && !focused) clearUnreadPlates();
      // GitHub : only a fresh IRIS reply with an unread candidate (or no
      // IRIS reply at all) re-stamps the pin. A tesseract pass or an all-read
      // IRIS reply lets the 15 s cap expire instead of pinning forever.
      if (irisPath && isIrisReply(result)) {
        if (unreadPlates.length === 0) clearUnreadPlates();
      } else if (irisPath) {
        // No IRIS reply this pass (e.g. the tesseract fallback): the unread
        // evidence is gone; let the cap run out.
        clearUnreadPlates();
      }
      const next = Budget
        ? Budget.nextInterval({
          baseMs: readerOpts.intervalMs || 1600,
          prevMs: intervalMs,
          changed,
          focused,
          black: tickBlack,
          hadTags: tickHadTags,
          hasUnconfirmed: tickHasUnconfirmed,
          hasUnreadRetry: unreadPinned,
          // GitHub review fix 1: while the game is focused and IRIS is
          // reading, the check right after this full read lands on the ~1 s
          // fast cadence, and the FIRST retry of an unread candidate stays
          // within 1500 ms (the unread cap applies to every retry, the
          // first included). A faster user interval is never slowed below
          // its clamp floor; unfocused/black/empty pacing wins upstream.
          fastCheck: irisPath && focused && !tickBlack,
        })
        : intervalMs;
      schedule(next);
    }
  }

  // opts.release: stop the capture tracks instead of keeping them for reuse
  // (a stalled capture must not be reused).
  async function stop(opts) {
    await teardownIrisWorker();
    runId += 1;
    if (running && stats && stats.frames) maybeDiag(true);
    running = false;
    captureRestartBlocked = false;
    gameGateArmed = false;
    createBackoffMs = { world: 0, chat: 0 };
    kindBackoffUntil = { world: 0, chat: 0 };
    lastPassCompleted = 0;
    consecutiveFailures = { world: 0, chat: 0 };
    clearScanTimer();
    workers.clearDeadlines();
    unwatchCapture();
    unbindGameGate();
    if (stream) {
      if (opts && opts.release) stopTracks(stream);
      else keepStream(stream, streamKey);
      stream = null;
    }
    if (opts && opts.release) releaseKeptStream();
    if (video) {
      video.pause();
      video.srcObject = null;
      video = null;
    }
    canvas = canvases.world.canvas || null;
    ctx = canvases.world.ctx || null;
    await Promise.all([workers.terminateWorker("world"), workers.terminateWorker("chat")]);
    stuckTerminate = { world: 0, chat: 0 };
    workers.clearStuckHealth();
    if (Budget) {
      worldRecycle = Budget.freshWorkerState(Date.now());
      chatRecycle = Budget.freshWorkerState(Date.now());
    }
    fullCanvas = canvases.full.canvas || null;
    fullCtx = canvases.full.ctx || null;
    chatCanvas = canvases.chat.canvas || null;
    chatRegion = null;
    chatMisses = 0;
    lastFingerprint = "";
    lastGateFingerprint = "";
    // GitHub : stop clears the held region fingerprints and unread pins.
    plateRegions = new Map();
    // GitHub review fix 2: stop clears the carried world tags.
    lastWorldTags = [];
    clearUnreadPlates();
    // GitHub review fix (round 3): a fresh start carries no confirm
    // plate states either; a stale unconfirmed plate from a previous run
    // must not pin the gate of the new one.
    confirmStates = null;
    confirmPolicy = null;
    // Issue : the reader stopped -> the local plate-colour lookup is
    // cleared with it (in-memory only; nothing was ever stored or sent).
    for (const key of Object.keys(plateColourLookup)) delete plateColourLookup[key];
    onTags = null;
  }

  function isRunning() {
    return running;
  }

  // Global chat options apply to the running reader without restarting the
  // capture (a restart can re-prompt the Linux/Wayland share dialog). Before
  // this, toggling them did nothing until the reader was restarted.
  function updateOptions(patch) {
    if (!patch || typeof patch !== "object") return;
    for (const key of ["includeGlobalTags", "includeGlobalContacts"]) {
      if (key in patch) readerOpts[key] = Boolean(patch[key]);
    }
    // : live engine switch (settings change while running). Invalid
    // values are rejected; switching back to tesseract re-arms the session.
    if ("nameReaderEngine" in patch) {
      if (NAME_READER_ENGINES.includes(patch.nameReaderEngine)) {
        nameReaderEngine = patch.nameReaderEngine;
        irisFailedThisSession = false;
        workers.noteReaderHealth("info", `name reader engine set to ${nameReaderEngine}`);
      } else {
        workers.noteReaderHealth("fail", `invalid nameReaderEngine value rejected: ${String(patch.nameReaderEngine).slice(0, 40)}`);
      }
    }
  }

  async function teardownIrisWorker() {
    const iw = irisWorker;
    irisWorker = null;
    if (iw && typeof iw.terminate === "function") {
      try { await iw.terminate(); } catch { /* best effort */ }
    }
  }

  // A start or stop from outside the reader supersedes a pending capture restart.
  const api = {
    start: (sourceId, options) => { cancelCaptureRestart(); return start(sourceId, options); },
    stop: (opts) => { cancelCaptureRestart(); return stop(opts); },
    isRunning,
    isGameWaiting: gameIsWaiting,
    updateOptions,
    extractHandles,
    // Issue : the local in-memory plate-colour lookup (confirmed handle
    // -> last readable sampled colour). Read by the reader-side pass; the
    // reader stop clears it internally.
    plateColourLookup,
  };
  if (TEST_HARNESS) {
    api._test = {
      workers() { return { world: worker, chat: chatWorker }; },
      // : exercise the vendored-module unwrap without a real worker.
      async spawnVendor(mod) {
        const saved = readerOpts.loadTessVendorModule;
        readerOpts.loadTessVendorModule = async () => mod;
        try { return await workers.createTessWorkerFromVendor("world"); }
        finally { readerOpts.loadTessVendorModule = saved; }
      },
      // correction: let the test pass the ACTUAL imported vendor
      // module through the pure unwrap (export shape, no stub).
      unwrapVendor(TessModule) {
        return workers.unwrapTessVendorModule(TessModule);
      },
      // test seams:
      engine() { return nameReaderEngine; },
      irisWorker() { return irisWorker; },
      irisFailed() { return irisFailedThisSession; },
      WORLD_MAX_W,
      WORLD_MAX_H,
      dropWorkers() { worker = null; chatWorker = null; },
      setRecycleJobs(kind, jobs) {
        if (kind === "chat") chatRecycle.jobs = Number(jobs) || 0;
        else worldRecycle.jobs = Number(jobs) || 0;
      },
      kindAlive(kind) { return workers.kindAlive(kind); },
      kindOccupancy(kind) { return workers.maybeAbandon(kind); },
      kindDegraded() { return { world: kindDegraded.world, chat: kindDegraded.chat }; },
      readerStuck() { return readerStuck; },
      stuckTerminates() { return { world: stuckTerminate.world, chat: stuckTerminate.chat }; },
      recognizeInFlight() { return recognizeInFlight; },
      CREATE_DEADLINE_MS: workers.CREATE_DEADLINE_MS,
      TERMINATE_WAIT_MS: workers.TERMINATE_WAIT_MS,
      RECOGNIZE_DEADLINE_MS: workers.RECOGNIZE_DEADLINE_MS,
      CREATE_ABANDON_MS: workers.CREATE_ABANDON_MS,
      TERMINATE_ABANDON_MS: workers.TERMINATE_ABANDON_MS,
      REAL_CEILING: workers.REAL_CEILING,
      STUCK_HUD: workers.STUCK_HUD,
      CREATE_BACKOFF_MIN_MS: workers.CREATE_BACKOFF_MIN_MS,
      CREATE_BACKOFF_MAX_MS: workers.CREATE_BACKOFF_MAX_MS,
      CREATE_RETRY_MAX_PER_HOUR: workers.CREATE_RETRY_MAX_PER_HOUR,
      CAPTURE_STALL_MS,
      CAPTURE_STALLED_HUD,
      captureRestartPending() { return Boolean(captureRestartTimer); },
      gameWaiting() { return gameIsWaiting(); },
      KEEP_STREAM_MS,
      keptStream() { return keptStream; },
      // GitHub test seam: the gate's own byte-hash fingerprint of the
      // last full frame it saw (diagnostics only).
      gateFingerprint() { return lastGateFingerprint; },
      // GitHub test seams (behavior of the cheap change check):
      FAST_CHECK_MS,
      UNREAD_RETRY_MAX_MS,
      unreadPlateCount() { return unreadPlates.length; },
      unreadRecent() { return hasRecentUnreadPlates(Date.now()); },
      plateRegionCount() { return plateRegions.size; },
      // GitHub review fix (round 3) test seams: plates confirm.js still
      // holds as unconfirmed, and the stale limit bounding those retries.
      confirmPlateCount() { return confirmStates ? confirmStates.size : 0; },
      unconfirmedPlateCount() { return countUnconfirmedPlates(Date.now()); },
      UNCONFIRMED_STALE_MS,
      lastFingerprint() { return lastFingerprint; },
      // GitHub review fix 2 test seam: the world tags carried forward
      // while the world frame is unchanged (diagnostics only).
      carriedWorldTagCount() { return lastWorldTags.length; },
      // GitHub review fix 3 test seam: the unread-candidate predicate
      // itself, so a test can check a nonempty invalid name is counted.
      itemIsUnreadCandidate(it, w, h) { return itemIsUnreadCandidate(it, w, h); },
    };
  }
  return api;
})();
