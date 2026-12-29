// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Operational Overlay telemetry for POST /api/v1/overlay/telemetry.
 * Signed-in users only, allowlisted kinds / numeric+code fields, no free text.
 * The client never holds a server-side relay credential. Strings are
 * identity-scrubbed before they leave.
 */

const { redactIdentity } = require("./redact-identity");
const { createOutboundQueue } = require("./outbound-queue");

const TELEMETRY_PATH = "/api/v1/overlay/telemetry";
const KIND_RE = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;
const KEY_RE = /^[a-z0-9][a-z0-9_.]{0,47}$/;
const VERSION_RE = /^[A-Za-z0-9._+ -]{1,32}$/;
const CODE_RE = /^[a-z0-9][a-z0-9_.:-]{0,47}$/;
const LEVELS = new Set(["debug", "info", "warn", "warning", "error", "critical"]);
const KIND_PREFIXES = [
  "app.", "auth.", "update.", "error.", "crash.", "perf.", "net.",
  "upload.", "reader.", "config.", "rate_limit.", "health.",
];
const NUMERIC_KEYS = new Set([
  "count", "events_parsed", "events_sent", "events_dropped", "batch_size",
  "queue_len", "retries", "ms", "duration_ms", "latency_ms", "uptime_s",
  "bytes", "status", "http_status", "fps", "cpu_pct", "mem_mb", "attempt",
  "dropped", "errors", "rate_limited",
]);
const CODE_KEYS = new Set([
  "error_code", "component", "stage", "result", "reason", "channel", "build", "transport",
]);

function osFamily(platform) {
  const p = String(platform || "").toLowerCase();
  if (p === "win32" || p === "windows") return "windows";
  if (p === "linux") return "linux";
  if (p === "darwin" || p === "macos") return "darwin";
  return "other";
}

function sanitizeCode(value) {
  const s = String(value == null ? "" : value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.:-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return CODE_RE.test(s) ? s : "";
}

function sanitizeVersion(value) {
  const s = String(value == null ? "" : value).trim().slice(0, 32);
  return VERSION_RE.test(s) ? s : "";
}

function allowedKind(kind) {
  const k = String(kind || "");
  if (!KIND_RE.test(k)) return "";
  if (!KIND_PREFIXES.some((pre) => k.startsWith(pre))) return "";
  return k;
}

function scrubDeep(value, identity) {
  if (typeof value === "string") return redactIdentity(value, identity);
  if (Array.isArray(value)) return value.map((item) => scrubDeep(item, identity));
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value)) out[key] = scrubDeep(value[key], identity);
    return out;
  }
  return value;
}

function cleanFields(raw, identity) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const key of Object.keys(src)) {
    if (!KEY_RE.test(key)) continue;
    let value = src[key];
    if (typeof value === "string") value = redactIdentity(value, identity);
    if (NUMERIC_KEYS.has(key) && typeof value === "number" && Number.isFinite(value) && !Number.isNaN(value) && Math.abs(value) < 1e12) {
      out[key] = value;
    } else if (CODE_KEYS.has(key) && typeof value === "string") {
      const code = sanitizeCode(value);
      if (code) out[key] = code;
    } else if (CODE_KEYS.has(key) && typeof value === "boolean") {
      out[key] = value;
    }
  }
  return out;
}

function normalizeEvent(raw, identity, nowMs) {
  if (!raw || typeof raw !== "object") return null;
  const kind = allowedKind(raw.kind);
  if (!kind) return null;
  const level = String(raw.level || "info").toLowerCase();
  if (!LEVELS.has(level)) return null;
  const ts = raw.ts != null ? raw.ts : nowMs;
  return {
    ts,
    kind,
    level,
    fields: cleanFields(raw.fields, identity),
  };
}

function scrubTelemetryPayload(payload, identity) {
  if (!payload || typeof payload !== "object") return payload;
  const events = Array.isArray(payload.events)
    ? payload.events.map((ev) => normalizeEvent(ev, identity, ev && ev.ts)).filter(Boolean)
    : [];
  const out = { events: scrubDeep(events, identity) };
  const appVersion = sanitizeVersion(payload.app_version);
  const os = sanitizeVersion(payload.os);
  if (appVersion) out.app_version = appVersion;
  if (os) out.os = os;
  return out;
}

// F31-07: the API accepts at most 50 events of { ts, kind, level, fields }.
// Telemetry rides the debug spool, whose compaction merges batches and adds a
// per-event `count`; 0.1.136 sent those merged bodies as-is and every POST got
// a 422 that was retried forever. Re-normalize and split before sending.
const WIRE_MAX_EVENTS = 40;
const WIRE_MAX_BYTES = 16 * 1024;

function toWireBatches(body, identity) {
  const src = body && typeof body === "object" ? body : {};
  const payload = scrubTelemetryPayload({
    app_version: src.app_version,
    os: src.os,
    events: Array.isArray(src.events) ? src.events : [],
  }, identity);
  const meta = {};
  if (payload.app_version) meta.app_version = payload.app_version;
  if (payload.os) meta.os = payload.os;
  const batches = [];
  let cur = [];
  let bytes = 0;
  for (const ev of payload.events) {
    const n = Buffer.byteLength(JSON.stringify(ev)) + 1;
    if (cur.length && (cur.length >= WIRE_MAX_EVENTS || bytes + n > WIRE_MAX_BYTES)) {
      batches.push({ ...meta, events: cur });
      cur = [];
      bytes = 0;
    }
    cur.push(ev);
    bytes += n;
  }
  if (cur.length) batches.push({ ...meta, events: cur });
  return batches;
}

/**
 * Sender for a spooled telemetry body. Returns true when the item is done
 * (sent, or rejected with 422, which is logged with the API's detail and
 * never retried) and false to keep it for a later drain (429, 5xx, offline).
 * Batches already accepted are removed from the body so a retry does not
 * resend them.
 */
function createTelemetrySpoolSender(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const post = o.post;
  const log = typeof o.log === "function" ? o.log : () => {};
  const getIdentity = typeof o.getIdentity === "function" ? o.getIdentity : () => undefined;
  return async (body) => {
    const batches = toWireBatches(body, getIdentity());
    for (let i = 0; i < batches.length; i += 1) {
      let res = null;
      try { res = await post(batches[i]); } catch { res = null; }
      const status = Number(res && res.status) || 0;
      if (status === 422) {
        const detail = sanitizeDetail(res && res.body && res.body.detail);
        log("warn", `[telemetry] 422 from the API (${detail}); dropped ${batches[i].events.length} event(s), not retried`);
      } else if (!(res && res.ok)) {
        if (body && typeof body === "object") body.events = batches.slice(i).flatMap((b) => b.events);
        return false;
      }
    }
    return true;
  };
}

function sanitizeDetail(detail) {
  const text = typeof detail === "string" ? detail : JSON.stringify(detail == null ? "" : detail);
  return String(text || "no detail").replace(/[^\w .,:;()/-]+/g, " ").slice(0, 120);
}

function createOverlayTelemetry(opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const postEvents = options.postEvents;
  const getMeta = typeof options.getMeta === "function" ? options.getMeta : () => ({});
  const getIdentity = typeof options.getIdentity === "function" ? options.getIdentity : () => undefined;
  const isSignedIn = typeof options.isSignedIn === "function" ? options.isSignedIn : () => false;
  // 0.1.113: the user's Data & Privacy choices decide which kinds may be queued.
  const allowKind = typeof options.allowKind === "function" ? options.allowKind : () => true;
  const now = typeof options.now === "function" ? options.now : Date.now;
  const usage = Object.create(null);
  const upload = Object.create(null);
  let startedAt = 0;
  let startSent = false;
  let quitFlushed = false;

  const queue = createOutboundQueue({
    maxItems: Number(options.maxItems) > 0 ? Number(options.maxItems) : 80,
    maxBatchItems: Number(options.maxBatchItems) > 0 ? Number(options.maxBatchItems) : 40,
    maxBatchBytes: Number(options.maxBatchBytes) > 0 ? Number(options.maxBatchBytes) : 16 * 1024,
    flushMs: Number(options.flushMs) >= 0 ? Number(options.flushMs) : 8000,
    maxRetries: Number(options.maxRetries) >= 0 ? Number(options.maxRetries) : 3,
    baseMs: Number(options.baseMs) > 0 ? Number(options.baseMs) : 2000,
    maxMs: Number(options.maxMs) > 0 ? Number(options.maxMs) : 60000,
    now,
    random: options.random,
    setTimeout: options.setTimeout,
    clearTimeout: options.clearTimeout,
    send: async (events) => {
      if (!isSignedIn()) return { ok: false, hold: true, status: 401 };
      if (typeof postEvents !== "function") return { ok: false, status: 0 };
      const meta = getMeta() || {};
      const payload = scrubTelemetryPayload({
        app_version: meta.app_version,
        os: meta.os,
        events,
      }, getIdentity());
      if (!payload.events.length) return { ok: true, status: 204 };
      return postEvents(payload);
    },
  });

  function record(kind, spec) {
    if (!allowKind(String(kind || ""))) return false;
    const event = normalizeEvent({
      kind,
      level: spec && spec.level,
      fields: spec && spec.fields,
      ts: spec && spec.ts != null ? spec.ts : now(),
    }, getIdentity(), now());
    if (!event) return false;
    return queue.enqueue(event);
  }

  function noteUsage(component, n) {
    const key = sanitizeCode(component);
    if (!key) return;
    const add = Number(n);
    usage[key] = (usage[key] || 0) + (Number.isFinite(add) && add !== 0 ? add : 1);
  }

  function flushUsage() {
    for (const key of Object.keys(usage)) {
      const count = usage[key];
      if (count) record("app.usage", { fields: { component: key, count } });
      usage[key] = 0;
    }
    for (const key of Object.keys(upload)) {
      const row = upload[key];
      if (!row || !row.count) continue;
      record("upload." + key, {
        fields: {
          channel: key,
          count: row.count,
          bytes: row.bytes || 0,
          dropped: row.dropped || 0,
          retries: row.retries || 0,
          rate_limited: row.rateLimited || 0,
        },
      });
      upload[key] = { count: 0, bytes: 0, dropped: 0, retries: 0, rateLimited: 0 };
    }
  }

  function noteUpload(channel, stats) {
    const key = sanitizeCode(channel);
    if (!key) return;
    if (!upload[key]) upload[key] = { count: 0, bytes: 0, dropped: 0, retries: 0, rateLimited: 0 };
    const row = upload[key];
    const add = stats && typeof stats === "object" ? stats : {};
    if (Object.prototype.hasOwnProperty.call(add, "count")) {
      const n = Number(add.count);
      if (Number.isFinite(n) && n > 0) row.count += n;
    } else {
      row.count += 1;
    }
    row.bytes += Number(add.bytes) > 0 ? Number(add.bytes) : 0;
    row.dropped += Number(add.dropped) > 0 ? Number(add.dropped) : 0;
    row.retries += Number(add.retries) > 0 ? Number(add.retries) : 0;
    row.rateLimited += Number(add.rateLimited) > 0 ? Number(add.rateLimited) : 0;
  }

  function noteConfig(flags) {
    const src = flags && typeof flags === "object" ? flags : {};
    for (const key of Object.keys(src)) {
      if (!src[key]) continue;
      const component = sanitizeCode(key);
      if (component) record("config.feature", { fields: { component, count: 1 } });
    }
  }

  function onSession(signedIn) {
    if (signedIn) {
      if (!startSent) {
        startedAt = now();
        record("app.start", { fields: { uptime_s: 0 } });
        startSent = true;
      }
      flushUsage();
      return queue.flush(true);
    }
    return Promise.resolve(queue.stats());
  }

  async function stopAndFlush() {
    if (startSent) {
      const uptime = Math.max(0, Math.round((now() - startedAt) / 1000));
      flushUsage();
      record("app.stop", { fields: { uptime_s: uptime } });
      startSent = false;
    }
    quitFlushed = true;
    try {
      await queue.flush(true);
      if (queue.length) await queue.flush(true);
    } catch {
      /* last effort */
    }
    return queue.stats();
  }

  return {
    record,
    noteUsage,
    noteUpload,
    noteConfig,
    flushUsage,
    onSession,
    stopAndFlush,
    flush: (force) => { flushUsage(); return queue.flush(force); },
    stats: () => queue.stats(),
    hasPending: () => queue.length > 0 || Object.values(usage).some((n) => n > 0),
    quitFlushed: () => quitFlushed,
    markQuitFlushed: () => { quitFlushed = true; },
    close: () => queue.close(),
    path: TELEMETRY_PATH,
  };
}

module.exports = {
  TELEMETRY_PATH,
  KIND_PREFIXES,
  NUMERIC_KEYS,
  CODE_KEYS,
  osFamily,
  sanitizeCode,
  sanitizeVersion,
  normalizeEvent,
  scrubTelemetryPayload,
  scrubDeep,
  toWireBatches,
  createTelemetrySpoolSender,
  createOverlayTelemetry,
};
