// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// Live tail unknowns POST fingerprints/samples to SENTRY-API. No local classify in the overlay.
const fs = require("fs");
const {
  parseLine,
  isFresh,
  isStickyEvent,
  createParseContext,
  isDropContains,
  classifyLine,
  matchIgnore,
  unknownFingerprint,
  DEFAULT_DROP_CONTAINS,
  capParseText,
  MAX_PARSE_LINE,
} = require("../renderer/log-parse");
const { redactSecrets } = require("./verbose-tail");

const BACKREAD_BYTES = 0;
const SESSION_MARK = /Log started|BackupNameAttachment/i;
const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
const META_FLUSH_MS = 15 * 1000;
// 0.1.124: Game.log history (everything before the end offset at launch) is
// read in a low-priority background job and only used for local context.
// Entries older than SHARE_MAX_AGE_MS by their own log timestamp are never
// forwarded or shared, wherever they sit in the file.
const SHARE_MAX_AGE_MS = 20 * 60 * 1000;
const HISTORY_CHUNK_BYTES = 64 * 1024;
const HISTORY_PAUSE_MS = 40;
const HISTORY_STATUS_MS = 1000;
const PROGRESS_SAVE_MS = 5000;
const PROGRESS_MAX_FILES = 8;
const FIRST_LINE_BYTES = 4096;
const crypto = require("crypto");

function capUnknownSample(line, maxChars) {
  const cap = Number.isFinite(maxChars) && maxChars > 0 ? maxChars : 500;
  return redactSecrets(String(line)).slice(0, cap);
}

/** When the byte window starts mid-file, drop bytes through the first newline.
 * No newline means the whole window is a partial first line — drop it. */
function alignUploadWindow(buf, startAt) {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || "");
  if (!startAt) return bytes;
  const nl = bytes.indexOf(0x0a);
  if (nl < 0) return Buffer.alloc(0);
  return bytes.subarray(nl + 1);
}

function readLastBytesAligned(filePath, maxBytes) {
  const size = fs.statSync(filePath).size;
  const cap = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : UPLOAD_MAX_BYTES;
  const startAt = Math.max(0, size - cap);
  const buf = Buffer.alloc(size - startAt);
  const fd = fs.openSync(filePath, "r");
  fs.readSync(fd, buf, 0, buf.length, startAt);
  fs.closeSync(fd);
  return { size, startAt, text: alignUploadWindow(buf, startAt).toString("utf8") };
}

/** Log timestamp of one Game.log line (ms), or NaN when the line has none. */
function lineTimestamp(line) {
  const m = /^<([^>]{10,40})>/.exec(String(line || ""));
  if (!m) return NaN;
  const t = Date.parse(m[1]);
  return Number.isFinite(t) ? t : NaN;
}

/** True when an entry's own log time is recent enough to forward or share. */
function isShareableTs(ts, now) {
  const t = Number(ts);
  if (!Number.isFinite(t) || t <= 0) return false;
  return (Number(now) || Date.now()) - t <= SHARE_MAX_AGE_MS;
}

function firstLineHash(text) {
  const nl = String(text || "").indexOf("\n");
  const first = nl === -1 ? String(text || "") : String(text).slice(0, nl);
  return crypto.createHash("sha256").update(first).digest("hex").slice(0, 32);
}

function progressKey(p) {
  return String(p || "").replace(/\\/g, "/").toLowerCase();
}

function loadProgressFile(file) {
  if (!file) return {};
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function saveProgressFile(file, all) {
  if (!file) return;
  try {
    const keys = Object.keys(all).sort((a, b) => (Number(all[b].savedAt) || 0) - (Number(all[a].savedAt) || 0));
    const out = {};
    for (const k of keys.slice(0, PROGRESS_MAX_FILES)) out[k] = all[k];
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(out));
    fs.renameSync(tmp, file);
  } catch { /* progress is best effort */ }
}

/**
 * Where to resume history for this file: the saved offset when the saved record
 * is the same file (path, first-line hash, inode when known, not shrunk), else 0.
 */
function resumePlan(saved, fp) {
  if (!saved || !fp) return { offset: 0, fresh: true };
  if (saved.firstLineHash !== fp.firstLineHash) return { offset: 0, fresh: true };
  if (saved.ino && fp.ino && String(saved.ino) !== String(fp.ino)) return { offset: 0, fresh: true };
  const off = Number(saved.offset) || 0;
  if (off < 0 || off > fp.size) return { offset: 0, fresh: true };
  return { offset: off, fresh: false, sessionAt: Number(saved.sessionAt) || 0, localHandle: String(saved.localHandle || "") };
}

const DEFAULT_CANDIDATES = [
  "C:\\Program Files\\Roberts Space Industries\\StarCitizen\\LIVE\\Game.log",
  "C:\\Program Files\\Roberts Space Industries\\StarCitizen\\PTU\\Game.log",
];

function createGameLogTailer({ onEvents, onStatus, onUnknowns, onHits, onRawLines, getDropPatterns, progressPath, historyChunkBytes, historyPauseMs }) {
  let watcher = null;
  let filePath = "";
  let offset = 0;
  let buffer = "";
  let timer = null;
  let metaTimer = null;
  let parseCtx = createParseContext();
  const unknownBuf = new Map();
  let hitBuf = Object.create(null);
  const sessionHits = Object.create(null);
  let enabled = false;
  let lastEventTypes = [];
  let lastKeepAt = 0;
  // 0.1.124 live/history split.
  let reading = false;
  let livePending = false;
  let histToken = 0;
  let hist = { state: "idle", pct: 0, bytesDone: 0, bytesTotal: 0, events: 0, from: 0, end: 0 };
  let histLastStatus = 0;
  let progressSavedAt = 0;
  let fileId = null;
  let oversizeLines = 0;
  let lastOversizeLog = 0;
  let readToken = 0; // bumped on in-place shrink/rotate; old streams bail out
  let liveStream = null;

  // Drop the in-flight live read: its data/end/error handlers see a stale
  // generation and do nothing, and reading is cleared so the next readNew()
  // can start a fresh stream (otherwise the tailer stalls with reading=true).
  function cancelLiveRead() {
    readToken += 1;
    const old = liveStream;
    liveStream = null;
    reading = false;
    livePending = false;
    if (old) { try { old.destroy(); } catch { /* ignore */ } }
  }

  function noteOversizeLine() {
    oversizeLines += 1;
    const now = Date.now();
    if (lastOversizeLog && now - lastOversizeLog < 60000) return;
    lastOversizeLog = now;
    try {
      console.warn(`gamelog oversize: truncated ${oversizeLines} line(s) over ${MAX_PARSE_LINE} bytes`);
    } catch { /* debug log hook is optional in node tests */ }
  }

  function workLine(line) {
    const s = String(line || "");
    if (s.length > MAX_PARSE_LINE) noteOversizeLine();
    return capParseText(s);
  }

  const progressFile = () => {
    try { return typeof progressPath === "function" ? progressPath() : progressPath; } catch { return ""; }
  };
  const chunkBytes = Number(historyChunkBytes) > 0 ? Number(historyChunkBytes) : HISTORY_CHUNK_BYTES;
  const pauseMs = Number(historyPauseMs) >= 0 ? Number(historyPauseMs) : HISTORY_PAUSE_MS;

  function status(payload) {
    if (typeof onStatus === "function") onStatus(payload);
  }

  function dropPatterns() {
    if (typeof getDropPatterns === "function") {
      const extra = getDropPatterns();
      if (Array.isArray(extra) && extra.length) return extra;
    }
    return DEFAULT_DROP_CONTAINS;
  }

  function noteUnknown(line) {
    const fp = unknownFingerprint(line);
    const rec = unknownBuf.get(fp) || { fingerprint: fp, count: 0, samples: [] };
    rec.count += 1;
    if (rec.samples.length < 3) rec.samples.push(capUnknownSample(line));
    unknownBuf.set(fp, rec);
  }

  function noteHits(events) {
    for (const ev of events || []) {
      const rid = ev.ruleId || ev.type;
      if (!rid) continue;
      hitBuf[rid] = (hitBuf[rid] || 0) + 1;
      sessionHits[rid] = (sessionHits[rid] || 0) + 1;
    }
  }

  function noteIgnore(line) {
    const needles = dropPatterns();
    for (const needle of needles) {
      if (needle && String(line).indexOf(needle) !== -1) {
        hitBuf[needle] = (hitBuf[needle] || 0) + 1;
        sessionHits[needle] = (sessionHits[needle] || 0) + 1;
        return;
      }
    }
  }

  function getSessionHits() {
    return { ...sessionHits };
  }

  function clearSessionHits() {
    for (const key of Object.keys(sessionHits)) sessionHits[key] = 0;
    hitBuf = Object.create(null);
    unknownBuf.clear();
  }

  function flushMeta() {
    const unknowns = Array.from(unknownBuf.values());
    unknownBuf.clear();
    const hits = hitBuf;
    hitBuf = Object.create(null);
    if (unknowns.length && typeof onUnknowns === "function") onUnknowns(unknowns);
    if (Object.keys(hits).length && typeof onHits === "function") onHits(hits);
  }

  function stampTs(ev, line) {
    if (!ev || typeof ev !== "object") return;
    const t = lineTimestamp(line);
    if (Number.isFinite(t)) {
      ev.logTs = t;
      ev.ts = t;
    } else if (!Number.isFinite(Number(ev.logTs))) {
      const fallback = Number(ev.ts);
      ev.logTs = Number.isFinite(fallback) && fallback > 0 ? fallback : Date.now();
    }
  }

  function emitLines(chunk) {
    buffer += chunk;
    const parts = buffer.split(/\r?\n/);
    buffer = parts.pop() || "";
    const raw = [];
    const events = [];
    const now = Date.now();
    const needles = dropPatterns();
    const lineHits = [];
    for (const line of parts) {
      if (!line) continue;
      const text = workLine(line);
      raw.push(text);
      const classified = classifyLine(text, parseCtx, needles);
      lineHits.push({
        status: classified.status,
        ruleId: classified.ruleId,
        eventType: classified.eventType,
        line: text,
      });
      if (classified.status === "parsed" && classified.events && classified.events.length) {
        noteHits(classified.events);
        classified.events.forEach((ev, sourceIndex) => {
          const typ = String(ev && ev.type || "");
          if (typ) lastEventTypes.push(typ);
          if (ev && typeof ev === "object") {
            if (!ev.sourceLine) ev.sourceLine = text;
            if (ev.sourceIndex == null) ev.sourceIndex = sourceIndex;
          }
          stampTs(ev, text);
          // Display freshness is contacts lastSeenAt vs fall-off. Never drop
          // backread identity because the line's own ts is older than 15 min.
          events.push(ev);
        });
        if (lastEventTypes.length > 12) lastEventTypes = lastEventTypes.slice(-12);
      } else if (classified.status === "ignored") {
        noteIgnore(text);
      } else {
        sessionHits.unknown = (sessionHits.unknown || 0) + 1;
        noteUnknown(text);
      }
    }
    if (raw.length && typeof onRawLines === "function") onRawLines(raw, lineHits);
    if (parseCtx.localHandle) {
      events.push({
        type: "local",
        handle: parseCtx.localHandle,
        ts: now,
        logTs: now,
        via: "tail-keep",
        ruleId: "local-keep",
      });
      lastKeepAt = now;
    }
    if (events.length && typeof onEvents === "function") onEvents(events, { history: false });
  }

  function emitLocalKeep() {
    if (!enabled || !parseCtx.localHandle || typeof onEvents !== "function") return;
    const now = Date.now();
    if (now - lastKeepAt < 30000) return;
    lastKeepAt = now;
    onEvents([{
      type: "local",
      handle: parseCtx.localHandle,
      ts: now,
      logTs: now,
      via: "tail-keep",
      ruleId: "local-keep",
    }], { history: false });
  }

  function readNew() {
    if (!filePath) return;
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch (err) {
      status({ ok: false, error: err.message, path: filePath });
      return;
    }
    if (stat.size < offset || (fileId && fileId.ino && stat.ino && String(stat.ino) !== String(fileId.ino))) {
      // In-place rewrite (same inode, smaller size) or rotated Game.log.
      cancelLiveRead(); // the old stream must not write its end offset back
      offset = 0;
      buffer = "";
      parseCtx = createParseContext();
      cancelHistory("rotated");
      try { fileId = readFingerprint(filePath); } catch { fileId = { ino: stat.ino || 0 }; }
      hist = { state: "done", pct: 100, bytesDone: 0, bytesTotal: 0, events: 0, from: 0, end: 0, rotated: true, doneAt: Date.now() };
      saveProgress(true);
      historyStatus(true);
    }
    if (fileId) fileId.size = stat.size; // saved records compare offset with the live size
    if (stat.size === offset) {
      livePending = false;
      emitLocalKeep();
      maybeSaveProgress();
      return;
    }
    livePending = true;
    // 0.1.124: one read at a time. The old code started a new stream from the
    // same offset every 1.5 s while a big read was still running, so a large
    // Game.log was parsed (and shared) over and over.
    if (reading) return;
    reading = true;
    const gen = ++readToken; // current generation for this read
    const end = stat.size;
    const stream = fs.createReadStream(filePath, {
      encoding: "utf8",
      start: offset,
      end: end - 1,
    });
    liveStream = stream;
    stream.on("data", (chunk) => { if (gen === readToken) emitLines(chunk); });
    stream.on("end", () => {
      if (gen !== readToken) return; // stale end handler — file was reset since read started
      liveStream = null;
      offset = end;
      reading = false;
      livePending = false;
      maybeSaveProgress();
    });
    stream.on("error", (err) => {
      if (gen !== readToken) return; // stale error handler
      liveStream = null;
      reading = false;
      livePending = false;
      status({ ok: false, error: err.message, path: filePath });
    });
  }

  // ---- 0.1.124 history job -------------------------------------------------

  function historySnapshot() {
    return { ...hist };
  }

  function historyStatus(force) {
    const now = Date.now();
    if (!force && now - histLastStatus < HISTORY_STATUS_MS) return;
    histLastStatus = now;
    status({ ok: true, enabled: true, path: filePath, history: historySnapshot() });
  }

  function cancelHistory(reason) {
    histToken += 1;
    if (hist.state === "running" || hist.state === "paused") {
      hist = { ...hist, state: "cancelled", reason: reason || "" };
    }
  }

  function readFingerprint(p) {
    const st = fs.statSync(p);
    let head = "";
    try {
      const fd = fs.openSync(p, "r");
      try {
        const buf = Buffer.alloc(Math.min(FIRST_LINE_BYTES, st.size));
        const got = buf.length ? fs.readSync(fd, buf, 0, buf.length, 0) : 0;
        head = buf.toString("latin1", 0, got);
      } finally {
        fs.closeSync(fd);
      }
    } catch { head = ""; }
    return { path: p, ino: st.ino || 0, size: st.size, firstLineHash: firstLineHash(head) };
  }

  function progressRecord() {
    if (!filePath || !fileId || !fileId.firstLineHash) return null;
    // Contiguous bytes already handled: history position while it runs,
    // the live offset once history is complete.
    const done = hist.state === "done" ? offset : Math.min(hist.from + hist.bytesDone, hist.end || offset);
    const size = fileId.size || 0;
    return {
      path: filePath,
      ino: fileId.ino || 0,
      size,
      firstLineHash: fileId.firstLineHash,
      // Never persist offset > size (file may have shrunk since fileId was captured).
      offset: Math.max(0, Math.min(done, size)),
      sessionAt: hist.sessionAt || 0,
      localHandle: parseCtx.localHandle || hist.localHandle || "",
      savedAt: Date.now(),
    };
  }

  function saveProgress(force) {
    const file = progressFile();
    if (!file) return;
    const rec = progressRecord();
    const all = loadProgressFile(file);
    if (rec) all[progressKey(filePath)] = rec;
    else if (force && filePath) delete all[progressKey(filePath)];
    saveProgressFile(file, all);
    progressSavedAt = Date.now();
  }

  function maybeSaveProgress() {
    if (Date.now() - progressSavedAt >= PROGRESS_SAVE_MS) saveProgress(false);
  }

  const nextTick = () => new Promise((resolve) => setImmediate(resolve));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function waitForLive(token) {
    // Live lines always go first: pause while a live read is pending.
    while (token === histToken && (reading || livePending)) {
      if (hist.state === "running") { hist.state = "paused"; historyStatus(false); }
      await sleep(50);
    }
    if (token === histToken && hist.state === "paused") hist.state = "running";
  }

  async function findSessionStartAsync(fd, from, end, token) {
    let last = 0;
    let pos = from;
    let carry = "";
    while (pos < end && token === histToken) {
      await waitForLive(token);
      const n = Math.min(chunkBytes * 4, end - pos);
      const buf = Buffer.alloc(n);
      const { bytesRead } = await fd.read(buf, 0, n, pos);
      if (!bytesRead) break;
      const text = carry + buf.toString("latin1", 0, bytesRead);
      const carryLen = carry.length;
      carry = "";
      let start = 0;
      while (start < text.length) {
        const nl = text.indexOf("\n", start);
        if (nl === -1) { carry = text.slice(start); break; }
        if (SESSION_MARK.test(text.slice(start, nl))) last = pos - carryLen + start;
        start = nl + 1;
      }
      pos += bytesRead;
      await nextTick();
    }
    return last;
  }

  async function runHistory(token, endAt, plan) {
    const fsp = fs.promises;
    let fd = null;
    const histCtx = createParseContext();
    if (plan.localHandle) histCtx.localHandle = plan.localHandle;
    try {
      fd = await fsp.open(filePath, "r");
      let from = plan.offset || 0;
      let sessionAt = plan.sessionAt || 0;
      if (!from) {
        sessionAt = await findSessionStartAsync(fd, 0, endAt, token);
        from = sessionAt;
      }
      hist = { state: "running", pct: 0, bytesDone: 0, bytesTotal: Math.max(0, endAt - from), events: 0, from, end: endAt, sessionAt, resumed: !plan.fresh, startedAt: Date.now(), localHandle: plan.localHandle || "" };
      historyStatus(true);
      let pos = from;
      let carry = "";
      const needles = dropPatterns();
      while (pos < endAt && token === histToken) {
        await waitForLive(token);
        if (token !== histToken) break;
        const n = Math.min(chunkBytes, endAt - pos);
        const buf = Buffer.alloc(n);
        const { bytesRead } = await fd.read(buf, 0, n, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        const text = carry + buf.toString("utf8", 0, bytesRead);
        const parts = text.split(/\r?\n/);
        carry = pos < endAt ? (parts.pop() || "") : "";
        const events = [];
        for (const line of parts) {
          if (!line) continue;
          const text = workLine(line);
          let classified;
          try { classified = classifyLine(text, histCtx, needles); } catch { continue; }
          if (classified.status !== "parsed" || !classified.events || !classified.events.length) continue;
          classified.events.forEach((ev, sourceIndex) => {
            if (!ev || typeof ev !== "object") return;
            if (!ev.sourceLine) ev.sourceLine = text;
            if (ev.sourceIndex == null) ev.sourceIndex = sourceIndex;
            stampTs(ev, text);
            ev.history = true;
            events.push(ev);
          });
        }
        hist.bytesDone = Math.max(0, pos - from - Buffer.byteLength(carry, "utf8"));
        hist.pct = hist.bytesTotal ? Math.min(100, Math.floor((hist.bytesDone / hist.bytesTotal) * 100)) : 100;
        if (events.length && token === histToken && typeof onEvents === "function") {
          hist.events += events.length;
          onEvents(events, { history: true });
        }
        if (histCtx.localHandle) hist.localHandle = histCtx.localHandle;
        historyStatus(false);
        maybeSaveProgress();
        // Low priority: yield to the event loop between chunks.
        await nextTick();
        if (pauseMs) await sleep(pauseMs);
      }
      if (token === histToken) {
        // Seed the live parser with context only history knew (own handle).
        if (histCtx.localHandle && !parseCtx.localHandle) parseCtx.localHandle = histCtx.localHandle;
        hist = { ...hist, state: "done", pct: 100, bytesDone: hist.bytesTotal, doneAt: Date.now() };
        historyStatus(true);
        saveProgress(false);
      }
    } catch (err) {
      if (token === histToken) {
        hist = { ...hist, state: "error", error: String((err && err.message) || err).slice(0, 120) };
        historyStatus(true);
      }
    } finally {
      if (fd) { try { await fd.close(); } catch { /* ignore */ } }
    }
  }

  function stop() {
    flushMeta();
    if (filePath && enabled) saveProgress(false);
    cancelHistory("stopped");
    if (watcher) {
      try { watcher.close(); } catch { /* ignore */ }
      watcher = null;
    }
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (metaTimer) {
      clearInterval(metaTimer);
      metaTimer = null;
    }
    filePath = "";
    buffer = "";
    offset = 0;
    enabled = false;
    lastEventTypes = [];
    lastKeepAt = 0;
    cancelLiveRead();
    livePending = false;
    fileId = null;
    hist = { state: "idle", pct: 0, bytesDone: 0, bytesTotal: 0, events: 0, from: 0, end: 0 };
    parseCtx = createParseContext();
    status({ ok: true, enabled: false, path: "" });
  }

  function findSessionStartOffset(p, size) {
    if (!p || !size) return 0;
    const chunkSize = 1024 * 1024;
    let last = 0;
    let carry = "";
    let pos = 0;
    try {
      const fd = fs.openSync(p, "r");
      try {
        while (pos < size) {
          const n = Math.min(chunkSize, size - pos);
          const buf = Buffer.alloc(n);
          const got = fs.readSync(fd, buf, 0, n, pos);
          if (!got) break;
          const text = carry + buf.toString("latin1", 0, got);
          const carryLen = carry.length;
          carry = "";
          let start = 0;
          while (start < text.length) {
            const nl = text.indexOf("\n", start);
            if (nl === -1) {
              carry = text.slice(start);
              break;
            }
            const line = text.slice(start, nl);
            const abs = pos - carryLen + start;
            if (SESSION_MARK.test(line)) last = abs;
            start = nl + 1;
          }
          pos += got;
        }
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return 0;
    }
    return last || 0;
  }

  function start(requestedPath) {
    const candidates = [requestedPath].concat(DEFAULT_CANDIDATES).filter(Boolean);
    let chosen = "";
    for (const p of candidates) {
      try {
        if (fs.existsSync(p) && fs.statSync(p).isFile()) {
          chosen = p;
          break;
        }
 } catch { /* next */ }
    }
    // applyVerboseState() calls start() several times during launch (session
    // restore, WKS check, applyGameLogTail). Re-starting the same file threw
    // away the running history job and began it again, and with no saved
    // offset yet it re-scanned the whole file each time. Same file: keep going.
    if (chosen && enabled && watcher && filePath === chosen) return true;
    stop();
    if (!chosen) {
      status({ ok: false, enabled: true, error: "Game.log not found", path: requestedPath || "" });
      return false;
    }
    filePath = chosen;
    // 0.1.124: lines after the end offset at launch are live. Everything before
    // it is history, read in the background for local context only.
    let plan = { offset: 0, fresh: true };
    try {
      fileId = readFingerprint(filePath);
      offset = fileId.size;
      plan = resumePlan(loadProgressFile(progressFile())[progressKey(filePath)], fileId);
    } catch {
      fileId = null;
      offset = 0;
    }
    if (plan.localHandle) parseCtx.localHandle = plan.localHandle;
    try {
      watcher = fs.watch(filePath, () => { livePending = true; readNew(); });
    } catch (err) {
      status({ ok: false, enabled: true, error: err.message, path: filePath });
      return false;
    }
    timer = setInterval(readNew, 1500);
    metaTimer = setInterval(flushMeta, META_FLUSH_MS);
    enabled = true;
    status({ ok: true, enabled: true, path: filePath });
    readNew();
    const token = ++histToken;
    const endAt = offset;
    if (endAt > (plan.offset || 0)) {
      setImmediate(() => { runHistory(token, endAt, plan); });
    } else {
      hist = { state: "done", pct: 100, bytesDone: 0, bytesTotal: 0, events: 0, from: endAt, end: endAt, resumed: !plan.fresh, doneAt: Date.now() };
      historyStatus(true);
    }
    return true;
  }

    function snapshot(requestedPath) {
      const candidates = [requestedPath].concat(DEFAULT_CANDIDATES).filter(Boolean);
      let chosen = filePath || "";
      if (!chosen) {
        for (const p of candidates) {
          try {
            if (fs.existsSync(p) && fs.statSync(p).isFile()) {
              chosen = p;
              break;
            }
 } catch { /* next */ }
        }
      }
      if (!chosen) return { ok: false, error: "Game.log not found", path: requestedPath || "" };
      try {
        const { size, text } = readLastBytesAligned(chosen, UPLOAD_MAX_BYTES);
        return { ok: true, path: chosen, size, text };
      } catch (err) {
        return { ok: false, error: err && err.message, path: chosen };
      }
    }

  function getTailState() {
    let size = 0;
    let mtime = "";
    const p = filePath || "";
    if (p) {
      try {
        const st = fs.statSync(p);
        size = st.size;
        mtime = st.mtime && st.mtime.toISOString ? st.mtime.toISOString() : String(st.mtime || "");
      } catch { /* ignore */ }
    }
    return {
      path: p,
      size,
      mtime,
      offset,
      enabled: Boolean(enabled),
      lastEventTypes: lastEventTypes.slice(),
      history: historySnapshot(),
      oversizeLines,
    };
  }

    const isBusy = () => Boolean(reading || livePending || hist.state === "running" || hist.state === "paused");
    return { isBusy, start, stop, snapshot, flushMeta, getSessionHits, clearSessionHits, getTailState, DEFAULT_CANDIDATES };
}

module.exports = { createGameLogTailer, DEFAULT_CANDIDATES, BACKREAD_BYTES, UPLOAD_MAX_BYTES, SHARE_MAX_AGE_MS, lineTimestamp, isShareableTs, resumePlan, firstLineHash, progressKey, MAX_PARSE_LINE, capUnknownSample, alignUploadWindow, readLastBytesAligned };
