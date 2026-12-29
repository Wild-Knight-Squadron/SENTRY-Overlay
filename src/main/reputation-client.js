// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * REP-139-33 (): the only code that talks to the community reputation
 * routes. Pure module (no Electron, no network of its own): every request
 * goes through the injected `request(spec)` - main.js wires it to the
 * existing authenticated/anonymous overlayApiRequest helper, which reads the
 * base URL from settings (no host is hard-coded here) and runs the shared
 * backoff lanes.
 *
 * Contract shapes (additive, new routes only):
 * POST /api/v1/public/reputation/batch {targets:[{type,id}...]} (max 50)
 * -> {results:[object...], missing:[object...]}
 * GET /api/v1/public/reputation/citizens/{h} (anonymous, orgs: .../orgs/{sid})
 * GET /api/v1/reputation/target/{type}/{id}?view=public|private|combined
 * -> object + "view", "trust_rules_applied", "your_entries"
 * GET /api/v1/reputation/target/{type}/{id}/breakdown?view=...
 *
 * Public result object (schema sentry.reputation.public.v1):
 * {schema, target:{type,id}, reputation:{score 0-100|null, confidence,
 * quorum_met, sample_size, attributed_count, anonymous_count,
 * org_diversity, calculated_at}, tags:{playstyle:[...], conduct:[...]},
 * summary, notice}
 * Wording (notice, labels) comes from the response only; nothing is
 * hard-coded. Below quorum the score is null and confidence "none".
 *
 * Safety by construction:
 * - While communityReputation.enabled is false every entry point is inert:
 * no cache writes, no timers, no requests.
 * - lookupPublic batches at most 50 targets per POST, de-duplicates within
 * a call, de-duplicates in-flight requests per target (callers joining
 * the same lookup share one request), and caches every target for at
 * least CACHE_TTL_MS - negative results and "unavailable" too.
 * - 429 Retry-After is honored with a bounded wait before the next attempt
 * (at most 429_MAX_ATTEMPTS tries per batch); the shared backoff lanes in
 * the request helper add the host-level gate on top.
 * - 404, other errors, timeouts, malformed or old-API responses (missing
 * schema/score) resolve to an "unavailable" result. Nothing ever throws
 * into callers; lookupPublic always resolves to a Map.
 * - Signed-in views (private/combined) go one target at a time through
 * lookupSigned (cursor/detail views only - never bulk tiles), cached
 * per target+view.
 */

const { parseRetryAfter } = require("./outbound-queue");

const BATCH_MAX = 50;
const CACHE_TTL_MS = 5 * 60 * 1000; // "at least 5 minutes", negative results too
const RETRY_AFTER_MAX_MS = 60 * 1000; // a server may not stall the client longer
const RETRY_AFTER_DEFAULT_MS = 5 * 1000; // 429 without a usable Retry-After
const CACHE_MAX = 2000;

const TARGET_TYPES = Object.freeze(["citizen", "organization"]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** One {type,id} target -> a validated normalized copy, or null. */
function normalizeTarget(raw) {
  if (!isPlainObject(raw)) return null;
  const type = raw.type === "org" ? "organization" : raw.type;
  if (!TARGET_TYPES.includes(type)) return null;
  const id = String(raw.id == null ? "" : raw.id).trim();
  if (!id) return null;
  return { type, id };
}

function targetKey(target) {
  return `${target.type}\u0000${target.id}`;
}

/**
 * Validate one reputation object from the API. Old-API responses that lack
 * the new fields (schema, target, or a numeric reputation block) are
 * rejected -> "unavailable". Below-quorum answers (score null, quorum_met
 * false, confidence "none", empty tag lists) are valid. Unknown extra keys
 * (view, trust_rules_applied, your_entries, future fields) are ignored.
 */
function validatePublicResult(raw) {
  if (!isPlainObject(raw)) return null;
  if (raw.schema !== "sentry.reputation.public.v1") return null;
  const target = normalizeTarget(raw.target);
  if (!target) return null;
  const rep = isPlainObject(raw.reputation) ? raw.reputation : null;
  if (!rep) return null;
  // score: 0..100 number or null (below quorum). Anything else = missing field.
  let score = null;
  if (rep.score !== null && rep.score !== undefined) {
    const n = Number(rep.score);
    if (!Number.isFinite(n) || n < 0 || n > 100) return null;
    score = n;
  }
  const tags = isPlainObject(raw.tags) ? raw.tags : {};
  const tagList = (v) => (Array.isArray(v) ? v.filter(isPlainObject) : []);
  return {
    target,
    reputation: {
      score,
      confidence: ["none", "low", "medium", "high"].includes(rep.confidence) ? rep.confidence : "none",
      quorumMet: rep.quorum_met === true,
      sampleSize: Number.isFinite(Number(rep.sample_size)) ? Number(rep.sample_size) : 0,
      attributedCount: Number.isFinite(Number(rep.attributed_count)) ? Number(rep.attributed_count) : 0,
      anonymousCount: Number.isFinite(Number(rep.anonymous_count)) ? Number(rep.anonymous_count) : 0,
      orgDiversity: Number.isFinite(Number(rep.org_diversity)) ? Number(rep.org_diversity) : 0,
      calculatedAt: typeof rep.calculated_at === "string" ? rep.calculated_at : "",
    },
    // Wording stays server-side: labels, summary and notice are passed
    // through untouched; the client never adds or replaces text.
    tags: { playstyle: tagList(tags.playstyle), conduct: tagList(tags.conduct) },
    summary: typeof raw.summary === "string" ? raw.summary : "",
    notice: typeof raw.notice === "string" ? raw.notice : "",
  };
}

function unavailable(target, reason) {
  return { target, status: "unavailable", reason };
}

function available(result) {
  return { target: result.target, status: "available", result };
}

function createReputationClient(opts) {
  const o = opts || {};
  const request = typeof o.request === "function" ? o.request : null;
  const isEnabled = typeof o.isEnabled === "function" ? o.isEnabled : () => false;
  const now = typeof o.now === "function" ? o.now : () => Date.now();
  const sleep = typeof o.sleep === "function" ? o.sleep : (ms) => new Promise((r) => setTimeout(r, ms));
  const log = typeof o.log === "function" ? o.log : () => {};

  const cache = new Map(); // key -> {at, entry}
  const inflight = new Map(); // key -> Promise
  let blockedUntil = 0; // client-level 429 hold (Retry-After), host lanes on top

  function cacheGet(key) {
    const hit = cache.get(key);
    if (!hit) return null;
    if (now() - hit.at >= CACHE_TTL_MS) {
      cache.delete(key);
      return null;
    }
    return hit.entry;
  }

  function cachePut(key, entry) {
    if (!isEnabled()) return; // inert while off: never store, never grow
    if (cache.size >= CACHE_MAX && !cache.has(key)) {
      // LRU-ish: drop the oldest entry (Map keeps insertion order).
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    cache.set(key, { at: now(), entry });
  }

  function retryAfterMs(res) {
    let raw = "";
    const headers = res && res.headers;
    if (headers) {
      if (typeof headers.get === "function") {
        try { raw = String(headers.get("retry-after") || ""); } catch { raw = ""; }
      } else if (isPlainObject(headers)) {
        raw = String(headers["retry-after"] || headers["Retry-After"] || "");
      }
    }
    const parsed = parseRetryAfter(raw, now());
    if (parsed != null && parsed > 0) return Math.min(RETRY_AFTER_MAX_MS, parsed);
    return RETRY_AFTER_DEFAULT_MS;
  }

  async function holdForBackoff() {
    const wait = blockedUntil - now();
    if (wait > 0) await sleep(wait);
  }

  /** One POST batch; returns Map key -> entry. 429 waits and retries, bounded. */
  async function fetchBatch(targets) {
    const out = new Map();
    let attempts = 0;
    while (attempts <= 1) {
      attempts += 1;
      await holdForBackoff();
      let res;
      try {
        res = await request({
          method: "POST",
          path: "/api/v1/public/reputation/batch",
          body: { targets: targets.map((t) => ({ type: t.type, id: t.id })) },
          lane: "lookup",
        });
      } catch {
        // The request helper never throws; belt and braces.
        res = null;
      }
      const status = Number(res && res.status) || 0;
      if (status === 429) {
        blockedUntil = Math.max(blockedUntil, now() + retryAfterMs(res));
        if (attempts <= 1) continue; // one bounded retry after honoring Retry-After
        log("warn", "reputation batch: 429, giving up on this batch");
        break;
      }
      if (!res || !res.ok || status === 404 || !isPlainObject(res.data)) {
        // 404 (feature off on the server), 5xx, timeouts, garbage: unavailable.
        for (const t of targets) out.set(targetKey(t), unavailable(t, "unavailable"));
        break;
      }
      const data = res.data;
      const seen = new Set();
      for (const item of Array.isArray(data.results) ? data.results : []) {
        const validated = validatePublicResult(item);
        if (!validated) continue; // old-API shape or missing fields: skip
        const key = targetKey(validated.target);
        if (seen.has(key)) continue;
        seen.add(key);
        out.set(key, available(validated));
      }
      // Targets the server lists as missing (or never answered): unavailable.
      for (const t of targets) {
        if (!out.has(targetKey(t))) out.set(targetKey(t), unavailable(t, "unavailable"));
      }
      break;
    }
    return out;
  }

  /**
 * Public lookup for a list of targets (tiles, HUD, bulk views). Resolves
 * to a Map keyed by "type\u0000id". Cached for CACHE_TTL_MS per target
 * (negative results too); in-flight requests are de-duplicated; disabled
 * means inert (everything resolves unavailable, zero requests).
 */
  async function lookupPublic(rawTargets) {
    const wanted = [];
    const seen = new Set();
    for (const raw of Array.isArray(rawTargets) ? rawTargets : []) {
      const t = normalizeTarget(raw);
      if (!t) continue;
      const key = targetKey(t);
      if (seen.has(key)) continue;
      seen.add(key);
      wanted.push(t);
    }
    if (!wanted.length) return new Map();
    if (!isEnabled()) {
      return new Map(wanted.map((t) => [targetKey(t), unavailable(t, "disabled")]));
    }

    const out = new Map();
    const toFetch = [];
    const joins = [];
    for (const t of wanted) {
      const key = targetKey(t);
      const cached = cacheGet(key);
      if (cached) { out.set(key, cached); continue; }
      const shared = inflight.get(key);
      if (shared) { joins.push({ key, p: shared }); continue; }
      toFetch.push(t);
    }
    if (!toFetch.length) {
      // Everything is already in flight: join those requests. Each shared
      // promise resolves to a batch Map (key -> entry); pick this caller's
      // entry out of it.
      for (const j of joins) {
        try {
          const res = await j.p;
          const entry = res instanceof Map ? res.get(j.key) : res;
          out.set(j.key, entry || unavailable({ type: "", id: "" }, "unavailable"));
        } catch { /* never throws */ }
      }
      return out;
    }

    const batches = [];
    for (let i = 0; i < toFetch.length; i += BATCH_MAX) {
      batches.push(toFetch.slice(i, i + BATCH_MAX));
    }
    for (const batch of batches) {
      // One request per batch; every target of the batch registers the SAME
      // promise so concurrent callers join it instead of sending their own.
      const p = Promise.resolve().then(() => fetchBatch(batch));
      for (const t of batch) inflight.set(targetKey(t), p);
      let results = null;
      try {
        results = await p;
      } catch {
        results = null;
      }
      for (const t of batch) {
        const key = targetKey(t);
        if (inflight.get(key) === p) inflight.delete(key);
        let entry;
        if (results) {
          entry = results.get(key) || unavailable(t, "unavailable");
        } else {
          entry = unavailable(t, "unavailable");
        }
        cachePut(key, entry);
        out.set(key, entry);
      }
    }
    for (const j of joins) {
      try {
        const res = await j.p;
        const entry = res instanceof Map ? res.get(j.key) : res;
        if (entry && entry.target) out.set(j.key, entry);
      } catch { /* never throws */ }
    }
    return out;
  }

  /**
 * Signed-in view lookup (private/combined), one target at a time. Only for
 * the player under the cursor or in the detail view - never bulk tiles.
 * Returns the same entry shape plus "view" info; errors and 404 resolve to
 * unavailable. Cached per target+view.
 */
  async function lookupSigned(rawTarget, view) {
    const t = normalizeTarget(rawTarget);
    if (!t) return unavailable({ type: "", id: "" }, "unavailable");
    const useView = view === "private" || view === "combined" ? view : "public";
    if (!isEnabled()) return unavailable(t, "disabled");
    const key = `signed\u0000${useView}\u0000${targetKey(t)}`;
    const cached = cacheGet(key);
    if (cached) return cached;
    const existing = inflight.get(key);
    if (existing) {
      try { return await existing; } catch { return unavailable(t, "unavailable"); }
    }
    const p = (async () => {
      const path = `/api/v1/reputation/target/${encodeURIComponent(t.type)}/${encodeURIComponent(t.id)}?view=${useView}`;
      let res = null;
      try {
        res = await request({ method: "GET", path, lane: "lookup" });
      } catch {
        res = null;
      }
      const status = Number(res && res.status) || 0;
      let entry;
      if (status === 404 || !res || !res.ok || !isPlainObject(res.data)) {
        entry = unavailable(t, "unavailable");
      } else {
        const validated = validatePublicResult(res.data);
        entry = validated
          ? {
              target: t,
              status: "available",
              result: validated,
              view: useView,
              trustRulesApplied: Number.isFinite(Number(res.data.trust_rules_applied))
                ? Number(res.data.trust_rules_applied) : null,
              // Anonymous entries are only ever one count; the server never
              // sends author handles in these routes. your_entries is passed
              // through when present and simply dropped when not.
              yourEntries: isPlainObject(res.data.your_entries) ? res.data.your_entries : null,
            }
          : unavailable(t, "unavailable");
      }
      cachePut(key, entry);
      return entry;
    })();
    inflight.set(key, p);
    try {
      return await p;
    } finally {
      if (inflight.get(key) === p) inflight.delete(key);
    }
  }

  /** Breakdown for the detail view (signed in). Unavailable on any failure. */
  async function lookupBreakdown(rawTarget, view) {
    const t = normalizeTarget(rawTarget);
    if (!t || !isEnabled()) return null;
    const useView = view === "private" || view === "combined" ? view : "public";
    const key = `breakdown\u0000${useView}\u0000${targetKey(t)}`;
    const cached = cacheGet(key);
    if (cached) return cached;
    let res = null;
    try {
      res = await request({
        method: "GET",
        path: `/api/v1/reputation/target/${encodeURIComponent(t.type)}/${encodeURIComponent(t.id)}/breakdown?view=${useView}`,
        lane: "lookup",
      });
    } catch {
      res = null;
    }
    const status = Number(res && res.status) || 0;
    // 0.1.139 (REP-139-38, ): the renderer needs to tell "route not on
    // this server" (404 -> hide the why section) apart from a plain failure
    // (stay silent). Every other failure still resolves null. The cache only
    // ever holds successful breakdowns, so a miss carries no player data.
    let out = null;
    if (status === 404) {
      return { unavailable: true, reason: "not_found" };
    }
    if (res && res.ok && isPlainObject(res.data)) {
      const d = res.data;
      out = {
        view: useView,
        score: d.score === null || d.score === undefined ? null : Number(d.score),
        confidence: typeof d.confidence === "string" ? d.confidence : "none",
        sampleSize: Number.isFinite(Number(d.sample_size)) ? Number(d.sample_size) : 0,
        weightClasses: Array.isArray(d.weight_classes) ? d.weight_classes.filter(isPlainObject) : [],
        attributedCount: Number.isFinite(Number(d.attributed_count)) ? Number(d.attributed_count) : 0,
        orgDiversity: Number.isFinite(Number(d.org_diversity)) ? Number(d.org_diversity) : 0,
        anonymousCount: d.anonymous_count === null || d.anonymous_count === undefined
          ? null
          : (Number.isFinite(Number(d.anonymous_count)) ? Number(d.anonymous_count) : null),
        // Per-tag counts for the 'why' section. Labels are NOT carried here:
        // they come from the entry/tag records so the wording stays the
        // server's; junk entries and a non-object bag both resolve to {}.
        tagCounts: (function () {
          if (!isPlainObject(d.tag_counts)) return {};
          const counts = {};
          for (const key of Object.keys(d.tag_counts)) {
            const raw = d.tag_counts[key];
            if (raw === null || raw === undefined || raw === "") continue;
            const n = Number(raw);
            if (Number.isFinite(n)) counts[key] = n;
          }
          return counts;
        })(),
        quorumMet: d.quorum_met === true,
        calculatedAt: typeof d.calculated_at === "string" ? d.calculated_at : "",
      };
      cachePut(key, out);
    }
    return out;
  }

  /** Test/ops helper: cached entries (never leaks request/response objects). */
  function cacheSize() {
    return cache.size;
  }

  function clearCache() {
    cache.clear();
  }

  return {
    lookupPublic,
    lookupSigned,
    lookupBreakdown,
    cacheSize,
    clearCache,
    BATCH_MAX,
    CACHE_TTL_MS,
  };
}

module.exports = {
  createReputationClient,
  normalizeTarget,
  validatePublicResult,
  targetKey,
  BATCH_MAX,
  CACHE_TTL_MS,
  RETRY_AFTER_MAX_MS,
};
