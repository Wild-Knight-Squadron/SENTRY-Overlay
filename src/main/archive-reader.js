// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.125 (opt-in, off by default): read archived Game.logs from the Star Citizen
 * LIVE "logbackups" folder, newest first, back to N weeks (default 3).
 *
 * Same low-priority rules as Game.log history: small chunks, yield to the event
 * loop, wait while live lines or the current Game.log history are being read.
 * Everything found here is local context only: the caller ingests it into local
 * contacts with { history: true, archive: true } and never forwards, shares or
 * pushes it to Global Identity Mapping. Contacts known only from archives are not
 * looked up until you open one. Progress is saved per file so a restart resumes.
 */

const fs = require("fs");
const path = require("path");
const { createParseContext, classifyLine } = require("../renderer/log-parse");

const DEFAULT_WEEKS = 3;
const MAX_WEEKS = 12;
const CHUNK_BYTES = 64 * 1024;
const PAUSE_MS = 60;
const SAVE_MS = 5000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function clampWeeks(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1) return DEFAULT_WEEKS;
  return Math.min(MAX_WEEKS, n);
}

function backupsDirFor(gameLogPath) {
  const p = String(gameLogPath || "");
  if (!p) return "";
  return path.join(path.dirname(p), "logbackups");
}

/** Archived logs in `dir`, newest first, modified within `weeks`. */
function listArchives(dir, weeks, now) {
  const clock = Number(now) || Date.now();
  const cutoff = clock - clampWeeks(weeks) * WEEK_MS;
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const name of names) {
    if (!/\.log$/i.test(name)) continue;
    const full = path.join(dir, name);
    try {
      const st = fs.statSync(full);
      if (!st.isFile() || st.mtimeMs < cutoff) continue;
      out.push({ path: full, name, size: st.size, mtimeMs: st.mtimeMs });
    } catch { /* skip */ }
  }
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out;
}

function fileKey(f) {
  return `${String(f.path).replace(/\\/g, "/").toLowerCase()}|${f.size}|${Math.round(f.mtimeMs)}`;
}

function createArchiveReader(opts) {
  const o = opts || {};
  const onEvents = typeof o.onEvents === "function" ? o.onEvents : () => {};
  const busy = typeof o.busy === "function" ? o.busy : () => false;
  const progressFile = () => { try { return typeof o.progressPath === "function" ? o.progressPath() : (o.progressPath || ""); } catch { return ""; } };
  const chunkBytes = Number(o.chunkBytes) > 0 ? Number(o.chunkBytes) : CHUNK_BYTES;
  const pauseMs = Number(o.pauseMs) >= 0 ? Number(o.pauseMs) : PAUSE_MS;
  let token = 0;
  let state = { state: "off", files: 0, filesDone: 0, bytesTotal: 0, bytesDone: 0, pct: 0, events: 0, current: "" };
  let progress = {};
  let savedAt = 0;

  function loadProgress() {
    try { progress = JSON.parse(fs.readFileSync(progressFile(), "utf8")) || {}; } catch { progress = {}; }
  }
  function saveProgress(force) {
    const f = progressFile();
    if (!f || (!force && Date.now() - savedAt < SAVE_MS)) return;
    savedAt = Date.now();
    try {
      const keys = Object.keys(progress).sort((a, b) => (progress[b].at || 0) - (progress[a].at || 0)).slice(0, 500);
      const out = {};
      for (const k of keys) out[k] = progress[k];
      fs.writeFileSync(`${f}.tmp`, JSON.stringify(out));
      fs.renameSync(`${f}.tmp`, f);
    } catch { /* best effort */ }
  }

  const tick = () => new Promise((r) => setImmediate(r));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitIdle(t) {
    while (t === token && busy()) {
      if (state.state === "running") state.state = "paused";
      await sleep(200);
    }
    if (t === token && state.state === "paused") state.state = "running";
  }

  async function readFile(t, f) {
    const key = fileKey(f);
    const rec = progress[key] || { offset: 0, done: false };
    if (rec.done) return;
    const fh = await fs.promises.open(f.path, "r");
    const ctx = createParseContext();
    let pos = Math.max(0, Math.min(Number(rec.offset) || 0, f.size));
    let carry = "";
    try {
      state.current = f.name;
      while (pos < f.size && t === token) {
        await waitIdle(t);
        if (t !== token) break;
        const n = Math.min(chunkBytes, f.size - pos);
        const buf = Buffer.alloc(n);
        const { bytesRead } = await fh.read(buf, 0, n, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        const parts = (carry + buf.toString("utf8", 0, bytesRead)).split(/\r?\n/);
        carry = pos < f.size ? (parts.pop() || "") : "";
        const events = [];
        for (const line of parts) {
          if (!line) continue;
          let c;
          try { c = classifyLine(line, ctx, []); } catch { continue; }
          if (c.status !== "parsed" || !c.events) continue;
          const m = /^<([^>]{10,40})>/.exec(line);
          const ts = m ? Date.parse(m[1]) : NaN;
          for (const ev of c.events) {
            if (!ev || typeof ev !== "object") continue;
            if (Number.isFinite(ts)) { ev.ts = ts; ev.logTs = ts; }
            ev.history = true;
            ev.archive = true;
            events.push(ev);
          }
        }
        const done = pos - Buffer.byteLength(carry, "utf8");
        state.bytesDone += done - (Number(rec.offset) || 0);
        rec.offset = done;
        rec.at = Date.now();
        progress[key] = rec;
        state.pct = state.bytesTotal ? Math.min(100, Math.floor((state.bytesDone / state.bytesTotal) * 100)) : 100;
        if (events.length && t === token) { state.events += events.length; onEvents(events, { history: true, archive: true }); }
        saveProgress(false);
        await tick();
        if (pauseMs) await sleep(pauseMs);
      }
      if (t === token && pos >= f.size) {
        rec.done = true;
        rec.offset = f.size;
        progress[key] = rec;
        state.filesDone += 1;
        saveProgress(true);
      }
    } finally {
      await fh.close().catch(() => {});
    }
  }

  async function run(t, dir, weeks) {
    loadProgress();
    const files = listArchives(dir, weeks);
    let total = 0;
    let doneBytes = 0;
    let filesDone = 0;
    for (const f of files) {
      total += f.size;
      const rec = progress[fileKey(f)];
      if (rec && rec.done) { doneBytes += f.size; filesDone += 1; } else if (rec) doneBytes += Math.min(f.size, Number(rec.offset) || 0);
    }
    state = { state: files.length ? "running" : "done", dir: dir ? "logbackups" : "", files: files.length, filesDone, bytesTotal: total, bytesDone: doneBytes, pct: total ? Math.floor((doneBytes / total) * 100) : 100, events: 0, current: "", weeks: clampWeeks(weeks) };
    for (const f of files) {
      if (t !== token) return;
      try { await readFile(t, f); } catch (err) { state.lastError = String((err && err.message) || err).slice(0, 120); }
    }
    if (t === token) { state = { ...state, state: "done", pct: 100, current: "", doneAt: Date.now() }; saveProgress(true); }
  }

  function start(gameLogPath, weeks) {
    stop();
    const dir = backupsDirFor(gameLogPath);
    const t = ++token;
    state = { state: "waiting", files: 0, filesDone: 0, bytesTotal: 0, bytesDone: 0, pct: 0, events: 0, current: "" };
    setImmediate(() => { run(t, dir, weeks).catch((err) => { if (t === token) state = { ...state, state: "error", lastError: String(err && err.message || err).slice(0, 120) }; }); });
    return dir;
  }

  function stop() {
    if (state.state === "running" || state.state === "paused" || state.state === "waiting") saveProgress(true);
    token += 1;
    state = { state: "off", files: 0, filesDone: 0, bytesTotal: 0, bytesDone: 0, pct: 0, events: 0, current: "" };
  }

  return { start, stop, status: () => ({ ...state }) };
}

module.exports = { createArchiveReader, listArchives, backupsDirFor, clampWeeks, fileKey, DEFAULT_WEEKS, MAX_WEEKS };
