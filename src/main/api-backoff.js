// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.109 ( follow-up): one shared backoff for every SENTRY API call
 * the main process makes (uploads, posts, heartbeats, lookups).
 *
 * Before: each caller retried 429/500/timeouts on its own, often immediately,
 * so one Overlay could send ~177k requests a day and drain the API's DB pool.
 *
 * Now: after a 429, 5xx or network failure the gate closes for Retry-After
 * (when given) or exponential backoff with jitter (2 s doubling up to 5 min).
 * While closed, callers get a synthetic "backoff" result and make no request.
 * One success reopens it and resets the backoff.
 */

const { parseRetryAfter, computeBackoffMs } = require("./outbound-queue");

const BASE_MS = 2000;
const MAX_MS = 5 * 60 * 1000;

function isBackoffStatus(status) {
  const code = Number(status) || 0;
  return code === 0 || code === 408 || code === 429 || (code >= 500 && code <= 599);
}

function createBackoffGate(opts) {
  const o = opts || {};
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const random = typeof o.random === "function" ? o.random : Math.random;
  const baseMs = Number(o.baseMs) > 0 ? Number(o.baseMs) : BASE_MS;
  const maxMs = Number(o.maxMs) > 0 ? Number(o.maxMs) : MAX_MS;
  let failures = 0;
  let blockedUntil = 0;
  let skipped = 0;

  function waitMs() {
    return Math.max(0, blockedUntil - now());
  }

  function canSend() {
    if (waitMs() > 0) {
      skipped += 1;
      return false;
    }
    return true;
  }

  /** Record a response (status 0 = network error/timeout). Returns the delay set, or 0. */
  function note(status, retryAfter) {
    const code = Number(status) || 0;
    if (!isBackoffStatus(status)) {
      // 2xx/3xx reset the failure count. Honour Retry-After (capped at 300 s).
      // Other 4xx must not reset a closed 5xx/429 gate.
      if (code >= 200 && code < 400) {
        failures = 0;
        blockedUntil = 0;
        const ra = parseRetryAfter(retryAfter, now());
        if (ra != null && ra > 0) {
          blockedUntil = now() + Math.min(MAX_MS, ra);
          return waitMs();
        }
        return 0;
      }
      return 0;
    }
    // 0.1.110: replies to requests already in flight when the gate closed must
    // not stack (a burst of 30 parallel 503s used to push the wait to 5 min).
    if (waitMs() > 0 && failures > 0) {
      const ra0 = parseRetryAfter(retryAfter, now());
      if (ra0 != null) blockedUntil = Math.max(blockedUntil, now() + ra0);
      return waitMs();
    }
    failures += 1;
    const ra = parseRetryAfter(retryAfter, now());
    const delay = computeBackoffMs({
      attempt: failures,
      baseMs,
      maxMs,
      random,
      retryAfterMs: ra == null ? undefined : ra,
    });
    blockedUntil = Math.max(blockedUntil, now() + delay);
    return delay;
  }

  function state() {
    return { failures, waitMs: waitMs(), skipped };
  }

  return { canSend, note, waitMs, state };
}

/**
 * Merge parse-pack "unknown" rows by fingerprint (+hash), cap how many are held,
 * and send them as one batched POST on a timer. Never retries in a loop: a failed
 * flush keeps the rows (merged) for the next tick, which the gate may skip.
 */
function createUnknownsBatcher(opts) {
  const o = opts || {};
  const maxEntries = Number(o.maxEntries) > 0 ? Number(o.maxEntries) : 200;
  const maxBatch = Number(o.maxBatch) > 0 ? Number(o.maxBatch) : 50;
  const maxSamples = 3;
  const send = o.send;
  const pending = new Map();
  let inFlight = false;
  let dropped = 0;

  function add(rows, hashId) {
    for (const row of rows || []) {
      if (!row || !row.fingerprint) continue;
      const hash = String(hashId || "");
      const key = `${row.fingerprint}\u0000${hash}`;
      const cur = pending.get(key);
      const samples = Array.isArray(row.samples) ? row.samples : [];
      if (cur) {
        cur.count += Number(row.count) || 1;
        for (const s of samples) {
          if (cur.samples.length >= maxSamples) break;
          if (!cur.samples.includes(s)) cur.samples.push(s);
        }
        continue;
      }
      if (pending.size >= maxEntries) {
        dropped += 1;
        continue;
      }
      pending.set(key, {
        fingerprint: row.fingerprint,
        count: Number(row.count) || 1,
        samples: samples.slice(0, maxSamples),
        parsepack_hashId: hash,
      });
    }
  }

  async function flush() {
    if (inFlight || !pending.size || typeof send !== "function") return false;
    inFlight = true;
    const keys = Array.from(pending.keys()).slice(0, maxBatch);
    const batch = keys.map((k) => pending.get(k));
    keys.forEach((k) => pending.delete(k));
    let ok = false;
    try {
      ok = Boolean(await send(batch));
    } catch {
      ok = false;
    }
    if (!ok) {
      // Put them back (merged with anything that arrived meanwhile); next tick retries.
      for (const item of batch) add([item], item.parsepack_hashId);
    }
    inFlight = false;
    return ok;
  }

  function size() {
    return pending.size;
  }

  return { add, flush, size, dropped: () => dropped };
}

/**
 * 0.1.110: durable, lowest-priority spool for debug uploads (health reports,
 * debug lines, parse-pack unknowns).
 *
 * 0.1.137 (F31-02): hard-capped at maxBytes (2 MB). When the cap is exceeded,
 * non-mergeable items (no body.lines / body.events) are dropped oldest-first.
 * mergeable items are compacted (same-path merged, repeated lines collapsed).
 * Byte accounting is incremental — no full-stringify on every add().
 * Persists asynchronously via fs.promises.writeFile + rename.
 *
 * drain() only sends while every other lane is idle and healthy.
 * A 429 / unhealthy lane backs off without growing the file; the next
 * successful drain shrinks the spool.
 */
function spoolKey(item) {
  const b = item.body || {};
  if (item.path === "/api/v1/overlay/parsepack/unknowns" && b.fingerprint) {
    return `${item.path}\u0000${b.fingerprint}\u0000${b.parsepack_hashId || ""}`;
  }
  let text = "";
  try { text = JSON.stringify(b); } catch { text = String(Math.random()); }
  return `${item.path}\u0000${text}`;
}

/** Size of the `{ v: 1, items: [] }` wrapper the payload always carries. */
const PAYLOAD_WRAPPER_BYTES = Buffer.byteLength(JSON.stringify({ v: 1, items: [] }));

/** Exact byte contribution of one item in the payload (its full JSON
 * encoding plus the comma that separates it from the next item in the
 * enclosing "items" array, plus a 1-byte safety margin so the on-disk
 * file never exceeds the cap by a single rounding edge). */
function itemBytes(item) {
  try { return Buffer.byteLength(JSON.stringify(item)) + 1; } catch { return 0; }
}

/** True when the item is "mergeable" (has body.lines or body.events). */
function isMergeable(item) {
  const b = item.body || {};
  return Array.isArray(b.lines) || Array.isArray(b.events);
}

function mergeInto(cur, item) {
  cur.count = (cur.count || 1) + (item.count || 1);
  const a = cur.body || {};
  const b = item.body || {};
  if (a.fingerprint && b.fingerprint) {
    a.count = (Number(a.count) || 1) + (Number(b.count) || 1);
    a.samples = Array.isArray(a.samples) ? a.samples : [];
    for (const smp of b.samples || []) if (a.samples.length < 3 && !a.samples.includes(smp)) a.samples.push(smp);
  }
}

function compactLines(lines) {
  const seen = new Map();
  for (const raw of lines || []) {
    const text = typeof raw === "string" ? raw : JSON.stringify(raw);
    const m = /^(.*) \(x(\d+)\)$/.exec(text);
    const base = m ? m[1] : text;
    const n = m ? Number(m[2]) : 1;
    seen.set(base, (seen.get(base) || 0) + n);
  }
  return Array.from(seen, ([t, n]) => (n > 1 ? `${t} (x${n})` : t));
}

function createDebugSpool(opts) {
  const o = opts || {};
  const fsMod = o.fs || require("fs");
  const fsp = fsMod.promises || fsMod;
  const file = o.file || "";
  const maxBytes = Number(o.maxBytes) > 0 ? Number(o.maxBytes) : 2 * 1024 * 1024;
  const batch = Number(o.batch) > 0 ? Number(o.batch) : 5;
  const lanes = o.lanes;
  const send = o.send;
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const items = new Map();
  let draining = false;
  let compactions = 0;
  // Incremental payload accounting: wrapper + per-item exact sizes, so the
  // estimate stays in lockstep with the bytes actually written to disk.
  let byteSize = PAYLOAD_WRAPPER_BYTES;

  function load() {
    if (!file) return;
    try {
      const data = JSON.parse(fsMod.readFileSync(file, "utf8"));
      for (const it of (data && data.items) || []) {
        if (!it || !it.path) continue;
        items.set(spoolKey(it), it);
        byteSize += itemBytes(it);
      }
    } catch { /* missing or unreadable: start empty */ }
  }

  /** Current payload byte size (incremental, O(1)). */
  function bytes() { return byteSize; }

  /** Async persistence: write JSON to a temp file then rename (atomic). */
  let _saveChain = Promise.resolve();
  let _savePending = false;
  function save() {
    if (!file) return _saveChain;
    // Coalesce: a burst of add() calls queues one write, not one per add.
    if (_savePending) return _saveChain;
    _savePending = true;
    _saveChain = _saveChain.then(async () => {
      _savePending = false;
      try {
        const payload = { v: 1, items: Array.from(items.values()) };
        const tmp = `${file}.tmp`;
        await fsp.writeFile(tmp, JSON.stringify(payload), "utf8");
        await fsp.rename(tmp, file);
      } catch { /* best effort; stays in memory */ }
    });
    return _saveChain;
  }

  /** Enforce the hard cap: 1) drop oldest non-mergeable items (crop / PNG
 * bodies never merge), 2) shrink mergeable items (detail trimmed),
 * 3) as a last resort drop the oldest items, so the spool can never
 * exceed maxBytes. All accounting is exact per item. */
  function dropExcess() {
    if (byteSize <= maxBytes) return;
    const byAge = Array.from(items).sort((a, b) => (a[1].at || 0) - (b[1].at || 0));
    for (const [k, it] of byAge) {
      if (byteSize <= maxBytes) break;
      if (isMergeable(it)) continue;
      byteSize -= itemBytes(it);
      items.delete(k);
    }
    if (byteSize <= maxBytes) return;
    for (const [k, it] of byAge) {
      if (byteSize <= maxBytes) break;
      if (!items.has(k) || !isMergeable(it)) continue;
      const before = itemBytes(it);
      const b = it.body || {};
      if (Array.isArray(b.lines)) b.lines = b.lines.map((l) => String(l).slice(0, 200));
      if (Array.isArray(b.samples)) b.samples = b.samples.slice(0, 1).map((x) => String(x).slice(0, 200));
      byteSize += itemBytes(it) - before;
    }
    if (byteSize <= maxBytes) return;
    for (const [k, it] of byAge) {
      if (byteSize <= maxBytes) break;
      if (!items.has(k)) continue;
      byteSize -= itemBytes(it);
      items.delete(k);
    }
  }

  /** Merge & compact mergeable items (same-path), then enforce the cap.
 * Non-mergeable excess items are dropped by dropExcess(). */
  function compact() {
    compactions += 1;
    // 1) Merge all same-path line/event uploads into one item. The head grows
    // as it absorbs siblings, so its new size must be re-credited — not
    // just the absorbed bytes subtracted, or the spool could grow past the
    // cap after a merge.
    const byPath = new Map();
    const headStartBytes = new Map();
    for (const [k, it] of Array.from(items)) {
      const b = it.body || {};
      if (!Array.isArray(b.lines) && !Array.isArray(b.events)) continue;
      const head = byPath.get(it.path);
      if (!head) {
        byPath.set(it.path, it);
        headStartBytes.set(it.path, itemBytes(it));
        continue;
      }
      const hb = head.body;
      if (Array.isArray(b.lines)) hb.lines = (hb.lines || []).concat(b.lines);
      if (Array.isArray(b.events)) hb.events = (hb.events || []).concat(b.events);
      head.count = (head.count || 1) + (it.count || 1);
      byteSize -= itemBytes(it);
      items.delete(k);
    }
    for (const head of byPath.values()) {
      if (Array.isArray(head.body.lines)) head.body.lines = compactLines(head.body.lines);
      if (Array.isArray(head.body.events)) {
        const ev = new Map();
        for (const e of head.body.events) {
          const key = JSON.stringify({ ...e, ts: undefined, count: undefined });
          const cur = ev.get(key);
          if (cur) cur.count = (Number(cur.count) || 1) + (Number(e.count) || 1);
          else ev.set(key, { ...e });
        }
        head.body.events = Array.from(ev.values());
      }
      byteSize += itemBytes(head) - headStartBytes.get(head.path);
    }
    // 2) Enforce the hard cap (drop non-mergeable, then shrink, then drop).
    dropExcess();
  }

  function add(apiPath, body) {
    const it = { path: String(apiPath), body: body == null ? {} : body, count: 1, at: now() };
    const key = spoolKey(it);
    const cur = items.get(key);
    if (cur) {
      const prevBytes = itemBytes(cur);
      mergeInto(cur, it);
      byteSize += itemBytes(cur) - prevBytes;
    } else {
      items.set(key, it);
      byteSize += itemBytes(it);
    }
    if (byteSize > maxBytes) compact();
    // fire-and-forget: async save does not block add(); drain() also persists on success.
    save().catch(() => {});
    return true;
  }

  /** (Test helper) Return a promise that resolves once the most recent save completes. */
  function waitForSave() { return _saveChain; }

  /** Best effort: only while every other lane is idle and healthy.
 * A 429 / unhealthy lane backs off without growing the file; the next
 * successful drain shrinks the spool.
 * On success saves asynchronously; on failure does not touch the file.
 */
  async function drain() {
    if (draining || !items.size || typeof send !== "function") return 0;
    if (lanes && !lanes.idleAndHealthy()) return 0;
    draining = true;
    let sent = 0;
    try {
      // Unknowns go together as one batched POST.
      const unk = Array.from(items).filter(([, it]) => it.path === "/api/v1/overlay/parsepack/unknowns");
      const groups = [];
      if (unk.length) groups.push({ keys: unk.slice(0, 50).map(([k]) => k), unknowns: unk.slice(0, 50).map(([, it]) => it) });
      for (const [k, it] of items) {
        if (it.path === "/api/v1/overlay/parsepack/unknowns") continue;
        groups.push({ keys: [k], item: it });
      }
      for (const g of groups.slice(0, batch)) {
        if (lanes && !lanes.idleAndHealthy()) break;
        let ok = false;
        try { ok = Boolean(await send(g.item ? g.item : { path: "/api/v1/overlay/parsepack/unknowns", unknowns: g.unknowns.map((it) => it.body) })); } catch { ok = false; }
        if (!ok) break; // keep the rest; the debug lane's own backoff decides when to try again
        g.keys.forEach((k) => items.delete(k));
        sent += 1;
      }
    } finally {
      draining = false;
    }
    if (sent) {
      // Recount exactly after removing sent items, then persist (async).
      byteSize = PAYLOAD_WRAPPER_BYTES;
      for (const it of items.values()) byteSize += itemBytes(it);
      await save();
    }
    return sent;
  }

  // 0.1.113: drop or trim queued items after an opt-out. fn(item) returns false
  // to drop, or the item (possibly trimmed) to keep. Returns how many were dropped.
  function prune(fn) {
    let dropped = 0;
    let changed = false;
    for (const [k, it] of Array.from(items)) {
      let keep;
      try { keep = fn(it); } catch { keep = it; }
      if (keep === false || keep == null) { byteSize -= itemBytes(it); items.delete(k); dropped += 1; changed = true; }
      else if (keep !== it) { byteSize += itemBytes(keep) - itemBytes(it); items.set(k, keep); changed = true; }
    }
    if (changed) save().catch(() => {}); // persist the opt-out drop; otherwise it resurfaces on restart
    return dropped;
  }

  load();
  // A spool left over-size by an older build is brought under the cap on start.
  if (byteSize > maxBytes) { compact(); save().catch(() => {}); }
  return { add, drain, prune, size: () => items.size, bytes, compactions: () => compactions, items: () => Array.from(items.values()), waitForSave };
}

/**
 * 0.1.110: one backoff lane per kind of traffic. A failure in one lane never
 * pauses another, except that the "debug" lane (health reports, debug lines,
 * parse-pack unknowns: lowest priority) also pauses while ANY other lane is
 * backing off, and its own failures are dropped quietly.
 */
// 0.1.116: "privacy" = Data & Privacy (my-data) calls the user starts by hand. Own lane so a
// lookup/upload backoff (e.g. 503s during an API restart) never blocks "Refresh counts" and
// shows up as "Too many privacy requests".
// 0.1.117: "interactive" = destination / mention search the user is typing into. A
// background lookup 503 must not silently empty the search box.
const LANES = ["lookup", "upload", "post", "heartbeat", "debug", "privacy", "interactive"];

function laneForPath(apiPath, method) {
  const p = String(apiPath || "").replace(/^https?:\/\/[^/]+/i, "");
  // Background debug uploads only; admin debug pages the user opens are not.
  // 0.1.140 (READER-1, ticket 1422): ocr-tuning/samples left this list with
  // the OCR tuning sample upload removal.
  if (/^\/api\/v1\/overlay\/(parsepack\/unknowns|verbose-tail|telemetry)\b/.test(p)) return "debug";
  if (/^\/api\/v1\/overlay\/intel-stream\/heartbeat/.test(p)) return "heartbeat";
  // 0.1.112: shard geid map check-in/updates/report ride the core (heartbeat) lane.
  if (/^\/api\/v1\/overlay\/geid-map\//.test(p)) return "heartbeat";
  if (/^\/api\/v1\/overlay\/(intel-stream\/events|parsepack\/hits)/.test(p)) return "upload";
  if (/^\/api\/v1\/overlay\/my-data(\/|\?|$)/.test(p)) return "privacy";
  if (/^\/api\/v1\/intel\/(suggest|groups|lists\/picker)(\/|\?|$)/.test(p) && /^(GET|HEAD)$/i.test(String(method || "GET"))) return "interactive";
  const m = String(method || "GET").toUpperCase();
  if (m !== "GET" && m !== "HEAD") return "post";
  return "lookup";
}

function createBackoffLanes(opts) {
  const o = opts || {};
  const log = typeof o.log === "function" ? o.log : () => {};
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const gates = {};
  const open = {};
  const inflight = {};
  for (const name of LANES) { gates[name] = createBackoffGate(o); open[name] = true; inflight[name] = 0; }

  function lane(name) { return gates[name] ? name : "lookup"; }

  function othersBackingOff(name) {
    return LANES.some((n) => n !== name && n !== "debug" && gates[n].waitMs() > 0);
  }

  function canSend(name) {
    const n = lane(name);
    if (n === "debug" && othersBackingOff(n)) return false;
    const ok = gates[n].canSend();
    if (ok && !open[n]) { open[n] = true; log("info", `backoff cleared: lane=${n}`); }
    return ok;
  }

  function waitMs(name) {
    const n = lane(name);
    let w = gates[n].waitMs();
    if (n === "debug") for (const x of LANES) if (x !== "debug") w = Math.max(w, gates[x].waitMs());
    return w;
  }

  function note(name, status, retryAfter) {
    const n = lane(name);
    const wasClosed = gates[n].waitMs() > 0;
    const delay = gates[n].note(status, retryAfter);
    if (delay > 0 && !wasClosed) {
      open[n] = false;
      log(n === "debug" ? "info" : "warn", `backoff: lane=${n} status=${Number(status) || 0} wait=${Math.ceil(delay / 1000)}s`);
    } else if (delay === 0 && !open[n]) {
      open[n] = true;
      log("info", `backoff cleared: lane=${n}`);
    }
    return delay;
  }

  // 0.1.110: optional server budget (RateLimit-Limit/-Remaining/-Reset, 60 s
  // window). Core usage (lookup, heartbeat, post = intel/contacts) is tracked
  // over the last 10 min; its projected need until the window resets is
  // reserved, and only the surplus is spent on debug uploads. Without headers
  // this is inactive and the plain backoff applies.
  const CORE = new Set(["lookup", "heartbeat", "post"]);
  const coreHits = [];
  let budget = null; // { limit, remaining, resetAt }
  const WINDOW_MS = 10 * 60 * 1000;

  function noteBudget(headers) {
    const get = (k) => {
      try { return headers && typeof headers.get === "function" ? headers.get(k) : (headers && headers[k]); } catch { return null; }
    };
    const lim = Number(get("ratelimit-limit"));
    const rem = Number(get("ratelimit-remaining"));
    const rst = Number(get("ratelimit-reset"));
    if (!Number.isFinite(lim) || !Number.isFinite(rem) || lim <= 0) return false;
    budget = { limit: lim, remaining: Math.max(0, rem), resetAt: now() + (Number.isFinite(rst) && rst >= 0 ? rst : 60) * 1000 };
    return true;
  }

  function coreRatePerMs() {
    const t = now();
    while (coreHits.length && t - coreHits[0] > WINDOW_MS) coreHits.shift();
    if (!coreHits.length) return 0;
    const span = Math.max(60 * 1000, t - coreHits[0]); // at least 1 min of history
    return coreHits.length / span;
  }

  /** Requests we may spend on low-priority work now; Infinity when the server sends no budget. */
  function surplus() {
    if (!budget) return Infinity;
    const t = now();
    if (t >= budget.resetAt) return Infinity; // window rolled over; refreshed on next reply
    const need = Math.ceil(coreRatePerMs() * (budget.resetAt - t) * 1.25) + 1;
    return Math.max(0, budget.remaining - need);
  }

  function begin(name) {
    const n = lane(name);
    inflight[n] += 1;
    if (CORE.has(n)) coreHits.push(now());
    if (budget && budget.remaining > 0) budget.remaining -= 1;
  }
  function end(name) { const n = lane(name); inflight[n] = Math.max(0, inflight[n] - 1); }

  /** True when no core lane has a request in flight and no lane is backing off. */
  function idleAndHealthy() {
    if (surplus() < 1) return false;
    return LANES.every((n) => gates[n].waitMs() === 0 && (n === "debug" || inflight[n] === 0));
  }

  function state() {
    const out = {};
    for (const n of LANES) out[n] = { ...gates[n].state(), inflight: inflight[n] };
    return out;
  }

  return { canSend, note, waitMs, state, begin, end, idleAndHealthy, noteBudget, surplus };
}

module.exports = { createDebugSpool, createBackoffLanes, laneForPath, LANES, createBackoffGate, createUnknownsBatcher, isBackoffStatus, BASE_MS, MAX_MS };
