// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const { app } = require("electron");
const { createReaderDebugBudget } = require("./reader-debug-budget");
const {
  createContactDebugQueue,
  listContactDebugCrops,
  omitContactDebugCrops,
  CONTACT_DEBUG_TTL_MS,
} = require("./contact-debug-queue");

const MAX_LINES = 200;
const MAX_MESSAGE = 2000;
const PERSIST_MS = 1000;
const lines = [];
let hooked = false;
let persistTimer = null;
let persistDirty = false;
// OPT-138-23: set by the app during a factory reset so the log flush and
// the debounced persist stop rewriting overlay-log.json.
let persistAllowed = true;

function setPersistAllowed(allowed) {
  persistAllowed = Boolean(allowed);
}

function sanitize(value) {
  return String(value ?? "")
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/sessionToken["']?\s*[:=]\s*["']?[^"'\s]+/gi, "sessionToken=[redacted]")
    .slice(0, MAX_MESSAGE);
}

function push(level, source, message) {
  lines.push({
    ts: new Date().toISOString(),
    level: String(level || "info").slice(0, 16),
    source: String(source || "main").slice(0, 32),
    message: sanitize(message),
  });
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  schedulePersist();
}

function snapshot() {
  return lines.slice();
}

function persistPath() {
  try {
    return require("path").join(app.getPath("userData"), "overlay-log.json");
  } catch {
    return "";
  }
}

function loadPersisted() {
  const dest = persistPath();
  if (!dest) return;
  try {
    const parsed = JSON.parse(require("fs").readFileSync(dest, "utf8"));
    if (Array.isArray(parsed)) {
      for (const row of parsed.slice(-MAX_LINES)) {
        if (row && row.message) lines.push(row);
      }
    }
  } catch {
    /* first run */
  }
}

function persistPayload() {
  return JSON.stringify(lines.slice(-MAX_LINES));
}

function savePersistedSync() {
  persistDirty = false;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (!persistAllowed) return;
  const dest = persistPath();
  if (!dest) return;
  try {
    require("fs").writeFileSync(dest, persistPayload());
  } catch {
    /* ignore */
  }
}

function schedulePersist() {
  if (!persistAllowed) return;
  persistDirty = true;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!persistDirty) return;
    persistDirty = false;
    const dest = persistPath();
    if (!dest) return;
    require("fs").promises.writeFile(dest, persistPayload()).catch(() => {});
  }, PERSIST_MS);
  if (persistTimer && typeof persistTimer.unref === "function") persistTimer.unref();
}

function flushPersisted() {
  if (persistDirty || persistTimer) savePersistedSync();
}

function wrapAppExit() {
  try {
    if (!app || typeof app.exit !== "function" || app.exit.__sentryLogFlush) return;
    const orig = app.exit.bind(app);
    function wrapped(code) {
      try { flushPersisted(); } catch { /* ignore */ }
      return orig(code);
    }
    wrapped.__sentryLogFlush = true;
    app.exit = wrapped;
  } catch {
    /* tests / early load */
  }
}
wrapAppExit();

function hookConsole() {
  if (hooked) return;
  hooked = true;
  loadPersisted();
  push("info", "main", `overlay ${app.getVersion()} started`);
  for (const level of ["log", "info", "warn", "error"]) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      try {
        push(level === "log" ? "info" : level, "main", args.map((part) => {
          if (part && typeof part === "object" && part.stack) return part.stack;
          return typeof part === "string" ? part : JSON.stringify(part);
        }).join(" "));
      } catch {
        push(level === "log" ? "info" : level, "main", "[unserializable log]");
      }
      original(...args);
    };
  }
  process.on("uncaughtException", (err) => {
    push("error", "main", err && err.stack ? err.stack : err);
    flushPersisted();
  });
  process.on("unhandledRejection", (err) => {
    push("error", "main", err && err.stack ? err.stack : err);
    flushPersisted();
  });
}

async function send(apiBase, extra) {
  const origin = String(apiBase || "").replace(/\/+$/, "");
  if (!origin) throw new Error("missing API base");
  const body = {
    overlay_version: app.getVersion(),
    platform: `${process.platform}-${process.arch}`,
    lines: snapshot(),
  };
  if (extra && typeof extra === "object") {
    if (extra.note) body.note = String(extra.note).slice(0, 240);
    if (extra.handle) body.handle = String(extra.handle).slice(0, 64);
    if (Array.isArray(extra.candidates) && extra.candidates.length) {
      body.candidates = extra.candidates.slice(0, 12);
    }
    if (extra.tail && typeof extra.tail === "object") {
      body.tail = extra.tail;
    }
  }
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "User-Agent": `sentry-overlay/${app.getVersion()}`,
  };
  if (!body.lines.length) {
    push("info", "logs", extra && extra.note === "reader-debug"
      ? "reader-debug capture"
      : "manual diagnostic send (no prior lines)");
    body.lines = snapshot();
  }
  if (extra && extra.token) headers.Authorization = `Bearer ${extra.token}`;
  const res = await fetch(`${origin}/api/v1/overlay/logs`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = String(data.detail || data.error || `log upload HTTP ${res.status}`);
    if (res.status === 429) {
      const err = new Error("Too many log reports just now. Wait a few minutes and send again.");
      err.code = "rate_limited";
      throw err;
    }
    throw new Error(detail);
  }
  push("info", "logs", `forwarded report ${data.id || "?"}`);
  return data;
}

const recentReaderHits = [];
const MAX_READER_HITS = 80;
const contactDebugQueue = createContactDebugQueue({ limit: 40, ttlMs: CONTACT_DEBUG_TTL_MS });
const debugBudget = createReaderDebugBudget();
let debugFlushTimer = null;
let debugFlushApi = { apiBase: "", token: "" };

function queueReaderDebug(hits) {
  const list = Array.isArray(hits) ? hits : [hits];
  for (const hit of list) {
    const packed = debugBudget.accept(hit);
    if (!packed) continue;
    recentReaderHits.push(packed);
    if (recentReaderHits.length > MAX_READER_HITS) {
      recentReaderHits.splice(0, recentReaderHits.length - MAX_READER_HITS);
    }
  }
}

// 0.1.113: reader debug turned off -> forget captures not yet uploaded.
function clearReaderDebug() {
  const n = debugBudget.clear();
  if (debugFlushTimer) { clearTimeout(debugFlushTimer); debugFlushTimer = null; }
  return n;
}

function matchingLogLines(text, needles) {
  const raw = String(text || "");
  const keys = (needles || []).map((n) => String(n || "").trim()).filter((n) => n.length >= 2);
  if (!raw || !keys.length) return [];
  const lowerKeys = keys.map((k) => k.toLowerCase());
  return raw.split(/\r?\n/).filter((line) => {
    const low = line.toLowerCase();
    return lowerKeys.some((k) => low.includes(k));
  }).slice(-400);
}

function hitsForContact(needles) {
  const keys = (needles || []).map((n) => String(n || "").trim().toLowerCase()).filter(Boolean);
  if (!keys.length) return [];
  return recentReaderHits.filter((hit) => {
    const h = String(hit.handle || "").toLowerCase();
    const ocr = String(hit.ocr_text || "").toLowerCase();
    return keys.some((k) => h.includes(k) || ocr.includes(k));
  }).slice(-12);
}

function queueContactDebug(pkg) {
  const row = contactDebugQueue.queue(pkg);
  if (row) push("info", "debug", `queued contact debug for ${row.handle || row.entityId || "?"}`);
  return row;
}

function peekContactDebugPackages() {
  return contactDebugQueue.peek();
}

function takeContactDebugPackages() {
  return contactDebugQueue.take();
}

function beginGameLogUploadPreview() {
  return contactDebugQueue.beginPreview();
}

function resolveGameLogUpload(payload) {
  return contactDebugQueue.resolveUpload(payload);
}

function consumeGameLogUploadSnapshot(ids) {
  contactDebugQueue.consumeSnapshot(ids);
}

function scheduleReaderDebugFlush(apiBase, token) {
  debugFlushApi = { apiBase: String(apiBase || ""), token: String(token || "") };
  if (debugFlushTimer || !debugBudget.pendingCount()) return;
  const delay = debugBudget.nextFlushDelay();
  if (!delay) return;
  debugFlushTimer = setTimeout(() => {
    debugFlushTimer = null;
    flushReaderDebug().catch((err) => {
      push("warn", "logs", `reader-debug upload failed: ${err && err.message ? err.message : err}`);
    }).finally(() => {
      if (debugBudget.nextFlushDelay()) scheduleReaderDebugFlush(debugFlushApi.apiBase, debugFlushApi.token);
    });
  }, delay);
  if (debugFlushTimer && typeof debugFlushTimer.unref === "function") debugFlushTimer.unref();
}

// 0.1.120 Data view: reader debug counts for this session.
const readerDebugCounts = { sent: 0, last: 0, errors: 0, lastError: "", lastErrorAt: 0 };
async function flushReaderDebug() {
  if (!debugBudget.pendingCount() || !debugFlushApi.apiBase) return;
  if (!debugBudget.canFlush()) return;
  const batch = debugBudget.takeBatch(8);
  if (!batch.length) return;
  try {
    await send(debugFlushApi.apiBase, {
      note: "reader-debug",
      token: debugFlushApi.token,
      candidates: batch,
    });
    debugBudget.noteFlushed(batch.length);
    readerDebugCounts.sent += batch.length;
    readerDebugCounts.last = Date.now();
  } catch (err) {
    readerDebugCounts.errors += 1;
    readerDebugCounts.lastError = String((err && err.message) || err).slice(0, 80);
    readerDebugCounts.lastErrorAt = Date.now();
    throw err;
  }
}

function readerDebugPending() {
  return debugBudget.pendingCount();
}

function readerDebugStats() {
  const extra = debugBudget.stats();
  return { ...readerDebugCounts, dropped: extra.sessionDropped, pngChars: extra.pngChars };
}

module.exports = {
  hookConsole,
  setPersistAllowed,
  push,
  snapshot,
  send,
  flushPersisted,
  queueReaderDebug,
  scheduleReaderDebugFlush,
  readerDebugPending,
  readerDebugStats,
  clearReaderDebug,
  matchingLogLines,
  hitsForContact,
  queueContactDebug,
  peekContactDebugPackages,
  takeContactDebugPackages,
  beginGameLogUploadPreview,
  resolveGameLogUpload,
  consumeGameLogUploadSnapshot,
  listContactDebugCrops,
  omitContactDebugCrops,
};
