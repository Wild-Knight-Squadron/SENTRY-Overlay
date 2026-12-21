// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * WKS-only Game.log verbose forward. Redact SessionID (each char → X),
 * secrets, and OS identity/home paths before POST. Does not talk to parsepack.
 */

const { redactIdentity, redactOutboundText } = require("./redact-identity");

function redactSessionIds(line) {
  let s = String(line ?? "");
  s = s.replace(/(session[_-]?id\s*[=:]\s*")([^"]*)(")/gi, (_m, a, val, c) => a + "X".repeat(val.length) + c);
  s = s.replace(/(session[_-]?id\s*[=:]\s*')([^']*)(')/gi, (_m, a, val, c) => a + "X".repeat(val.length) + c);
  s = s.replace(/(session[_-]?id\s*[=:]\s*)([A-Za-z0-9]+)/gi, (_m, a, val) => a + "X".repeat(val.length));
  return s;
}

function redactSecretShapes(line) {
  let s = redactSessionIds(line);
  s = s.replace(/(Bearer\s+)(\S+)/gi, (_m, a, val) => a + "X".repeat(val.length));
  s = s.replace(/(Authorization\s*[=:]\s*)(\S+)/gi, (_m, a, val) => a + "X".repeat(val.length));
  s = s.replace(/((?:Set-)?Cookie\s*[=:]\s*)([^\s;]+)/gi, (_m, a, val) => a + "X".repeat(val.length));
  s = s.replace(/(api[_-]?key\s*[=:]\s*)(\S+)/gi, (_m, a, val) => a + "X".repeat(val.length));
  s = s.replace(/(sessionToken\s*[=:]\s*)(\S+)/gi, (_m, a, val) => a + "X".repeat(val.length));
  s = s.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, (val) => "X".repeat(val.length));
  s = s.replace(/((?:[?&#]|\s|^)(?:token|session|sid)\s*[=:]\s*)([^\s&#;]+)/gi, (_m, a, val) => a + "X".repeat(val.length));
  return s;
}

function redactSecrets(line, identity) {
  return redactIdentity(redactSecretShapes(line), identity);
}

function walkStrings(value, fn) {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((item) => walkStrings(item, fn));
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value)) out[key] = walkStrings(value[key], fn);
    return out;
  }
  return value;
}

function redactDeep(value, identity) {
  return walkStrings(value, (s) => redactSecrets(s, identity));
}

function redactContactSnapshot(snapshot) {
  return walkStrings(snapshot, redactSecretShapes);
}

const CONTACT_DEBUG_KEEP_RAW = new Set(["screenshot_png", "screenshotPng"]);

function walkStringsKeyed(value, fn, key) {
  if (typeof value === "string") return fn(value, key);
  if (Array.isArray(value)) return value.map((item) => walkStringsKeyed(item, fn, key));
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value)) out[k] = walkStringsKeyed(value[k], fn, k);
    return out;
  }
  return value;
}

function redactContactDebugPackage(row, identity) {
  if (!row || typeof row !== "object") return row;
  return walkStringsKeyed(row, (s, key) => (
    CONTACT_DEBUG_KEEP_RAW.has(key) ? s : redactSecrets(s, identity)
  ));
}

// Log content is scrubbed for secrets and OS identity. Metadata (handle, shard,
// overlay_version, parsepack_hashId, batch) stays as SENTRY data. The contact
// snapshot keeps RSI handles, but secret-shaped strings in it are masked.
const VERBOSE_CONTENT_KEYS = ["lines", "hits", "skips"];

function redactVerbosePayload(payload, identity) {
  if (!payload || typeof payload !== "object") return payload;
  const out = { ...payload };
  for (const key of VERBOSE_CONTENT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(out, key)) out[key] = redactDeep(out[key], identity);
  }
  if (Object.prototype.hasOwnProperty.call(out, "contacts")) {
    out.contacts = redactContactSnapshot(out.contacts);
  }
  return out;
}

function redactHit(raw) {
  if (!raw || typeof raw !== "object") return null;
  const line = redactSecrets(String(raw.line || raw.text || "")).slice(0, 4000);
  const status = String(raw.status || raw.kind || "unknown");
  const normalized = status === "unparsed" ? "unknown" : status;
  return {
    status: normalized,
    ruleId: String(raw.ruleId || raw.rule_id || raw.ignoreRuleId || "").slice(0, 80),
    eventType: String(raw.eventType || raw.event_type || raw.type || "").slice(0, 32),
    line,
  };
}

function redactSkip(raw) {
  if (!raw || typeof raw !== "object") return null;
  const reason = String(raw.reason || raw.skip || "").slice(0, 80);
  if (!reason) return null;
  return {
    reason,
    eventType: String(raw.eventType || raw.type || "").slice(0, 32),
    ruleId: String(raw.ruleId || "").slice(0, 80),
    handle: String(raw.handle || "").slice(0, 64),
    entityId: String(raw.entityId || raw.shipId || "").slice(0, 80),
    line: redactSecrets(String(raw.line || "")).slice(0, 4000),
  };
}

function isWksMemberFromMe(me) {
  if (!me || typeof me !== "object") return false;
  const out = [];
  const push = (arr) => { if (Array.isArray(arr)) out.push.apply(out, arr); };
  push(me.orgs);
  push(me.memberships);
  if (me.user && typeof me.user === "object") {
    push(me.user.orgs);
    push(me.user.memberships);
  }
  if (me.profile && typeof me.profile === "object") {
    push(me.profile.orgs);
    push(me.profile.memberships);
  }
  return out.some((m) => {
    if (!m) return false;
    const sid = String(m.organization_sid || m.sid || "").toUpperCase();
    if (sid !== "WILDKNIGHT") return false;
    const vis = String(m.visibility || "visible").toLowerCase();
    return vis !== "hidden" && vis !== "redacted";
  });
}

function estimateVerboseBytes(lines, hits, skips) {
  let n = 0;
  for (const line of lines) n += String(line == null ? "" : line).length + 1;
  try { n += JSON.stringify(hits || []).length; } catch { n += (hits || []).length * 64; }
  try { n += JSON.stringify(skips || []).length; } catch { n += (skips || []).length * 64; }
  return n;
}

function createVerboseForwarder({ postBatch, isAllowed, getMeta, maxLines, maxWaitMs, maxQueued, maxBatchBytes }) {
  const limit = Number(maxLines) > 0 ? Number(maxLines) : 80;
  const wait = Number(maxWaitMs) > 0 ? Number(maxWaitMs) : 4000;
  const queuedCap = Number(maxQueued) > 0 ? Number(maxQueued) : 400;
  const byteCap = Number(maxBatchBytes) > 0 ? Number(maxBatchBytes) : 48 * 1024;
  let buf = [];
  let hitsBuf = [];
  let skipsBuf = [];
  let contactsSnap = null;
  let timer = null;
  let batch = 0;
  let enabled = false;
  let dropped = 0;
  let flushed = 0;

  function allowed() {
    if (!enabled) return false;
    if (typeof isAllowed === "function" && !isAllowed()) return false;
    return true;
  }

  function queuedBytes() {
    return estimateVerboseBytes(buf, hitsBuf, skipsBuf);
  }

  function dropOldestLine() {
    if (buf.length) buf.shift();
    if (hitsBuf.length) hitsBuf.shift();
    dropped += 1;
  }

  function enforceCap() {
    while (buf.length > queuedCap) dropOldestLine();
    while (skipsBuf.length > queuedCap) {
      skipsBuf.shift();
      dropped += 1;
    }
  }

  function schedule() {
    if (!timer) timer = setTimeout(flush, wait);
  }

  function takeSlice(src, maxCount, maxBytes, usedBytes) {
    const out = [];
    let bytes = usedBytes;
    while (src.length && out.length < maxCount) {
      const next = src[0];
      let add = 1;
      try { add = JSON.stringify(next).length; } catch { add = String(next == null ? "" : next).length; }
      if (out.length && bytes + add > maxBytes) break;
      out.push(src.shift());
      bytes += add;
    }
    return { items: out, bytes };
  }

  function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!buf.length && !hitsBuf.length && !skipsBuf.length && !contactsSnap) return;
    const lineSlice = takeSlice(buf, limit, byteCap, 0);
    const hitSlice = takeSlice(hitsBuf, limit, byteCap, lineSlice.bytes);
    const skipSlice = takeSlice(skipsBuf, limit, byteCap, hitSlice.bytes);
    const lines = lineSlice.items;
    const hits = hitSlice.items;
    const skips = skipSlice.items;
    const contacts = contactsSnap;
    contactsSnap = null;
    if (!lines.length && !hits.length && !skips.length && !contacts) return;
    batch += 1;
    flushed += 1;
    const leftover = buf.length || hitsBuf.length || skipsBuf.length;
    const meta = typeof getMeta === "function" ? (getMeta() || {}) : {};
    if (typeof postBatch === "function") {
      try {
        const ret = postBatch(redactVerbosePayload({
          batch,
          lines,
          hits,
          skips,
          contacts,
          overlay_version: meta.overlay_version || "",
          shard: meta.shard || "",
          handle: meta.handle || "",
          parsepack_hashId: meta.parsepack_hashId || "",
        }));
        if (ret && typeof ret.then === "function") ret.catch(() => {});
      } catch {
        /* ignore */
      }
    }
    if (leftover) schedule();
  }

  function shouldFlushNow() {
    return buf.length >= limit || hitsBuf.length >= limit || queuedBytes() >= byteCap;
  }

  function pushLines(rawLines, hits) {
    if (!allowed()) return;
    const list = Array.isArray(rawLines) ? rawLines : [];
    const side = Array.isArray(hits) ? hits : [];
    for (let i = 0; i < list.length; i += 1) {
      const line = list[i];
      if (line == null || line === "") continue;
      const redacted = redactSecrets(String(line)).slice(0, 4000);
      buf.push(redacted);
      const hit = redactHit(side[i] || { line: redacted, status: "unknown" });
      if (hit) {
        if (!hit.line) hit.line = redacted;
        hitsBuf.push(hit);
      }
      enforceCap();
      if (shouldFlushNow()) flush();
    }
    if (buf.length || hitsBuf.length) schedule();
  }

  function pushHits(hits) {
    if (!allowed()) return;
    for (const raw of hits || []) {
      const hit = redactHit(raw);
      if (hit) hitsBuf.push(hit);
    }
    enforceCap();
    if (shouldFlushNow()) flush();
    else if (hitsBuf.length) schedule();
  }

  function pushContacts(snapshot, skips) {
    if (!allowed()) return;
    if (snapshot && typeof snapshot === "object") contactsSnap = redactContactSnapshot(snapshot);
    for (const raw of skips || []) {
      const skip = redactSkip(raw);
      if (skip) skipsBuf.push(skip);
    }
    enforceCap();
    if (contactsSnap || skipsBuf.length) schedule();
  }

  function setEnabled(on) {
    enabled = Boolean(on);
    if (!enabled) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      dropped += buf.length + skipsBuf.length;
      buf = [];
      hitsBuf = [];
      skipsBuf = [];
      contactsSnap = null;
    }
  }

  function isEnabled() {
    return enabled;
  }

  function stats() {
    return {
      queued: buf.length + hitsBuf.length + skipsBuf.length,
      dropped,
      flushed,
      batch,
    };
  }

  return { pushLines, pushHits, pushContacts, setEnabled, flush, isEnabled, stats };
}

module.exports = {
  redactSessionIds,
  redactSecretShapes,
  redactSecrets,
  redactIdentity,
  redactOutboundText,
  redactVerbosePayload,
  redactContactSnapshot,
  redactContactDebugPackage,
  redactHit,
  isWksMemberFromMe,
  createVerboseForwarder,
};
