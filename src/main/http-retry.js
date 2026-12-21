// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Transient origin/edge failures (Cloudflare 502/1xxx, 503, 504). Retry with
 * backoff instead of staying failed after a single blip.
 */

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function headerGet(res, name) {
  if (!res || !res.headers) return "";
  if (typeof res.headers.get === "function") return String(res.headers.get(name) || "");
  const lower = String(name || "").toLowerCase();
  for (const key of Object.keys(res.headers)) {
    if (String(key).toLowerCase() === lower) return String(res.headers[key] || "");
  }
  return "";
}

function isTransientHttp(status, bodyText, res) {
  const code = Number(status) || 0;
  if (code === 502 || code === 503 || code === 504) return true;
  if (code === 408 || code === 429) return true;
  if (code >= 520 && code <= 530) return true;
  const text = String(bodyText || "");
  if (/error code\s*(502|503|504|1\d{3})\b/i.test(text)) return true;
  if (/\b1\d{3}\b/.test(text) && /cloudflare|cf-ray|attention required/i.test(text)) return true;
  if (/bad gateway|gateway time-?out|service unavailable/i.test(text) && /cloudflare|cf-ray/i.test(text)) return true;
  if (headerGet(res, "cf-ray") && code >= 500) return true;
  return false;
}

function isTransientError(err) {
  const msg = String((err && err.message) || err || "");
  return /ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ECONNREFUSED|EPIPE|UND_ERR|network|fetch failed|socket|timeout/i.test(msg);
}

// 0.1.109: honour Retry-After and add jitter; start at 2 s, cap 5 min, 6 tries.
async function fetchWithRetry(url, opts, retryOpts) {
  const { parseRetryAfter, computeBackoffMs } = require("./outbound-queue");
  const maxAttempts = Number(retryOpts && retryOpts.maxAttempts) > 0 ? Number(retryOpts.maxAttempts) : 6;
  const baseMs = Number(retryOpts && retryOpts.baseMs) > 0 ? Number(retryOpts.baseMs) : 2000;
  const maxMs = Number(retryOpts && retryOpts.maxMs) > 0 ? Number(retryOpts.maxMs) : 300000;
  let retryAfterMs = null;
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(url, opts);
      if (res.ok) return res;
      let peek = "";
      try { peek = await res.clone().text(); } catch { peek = ""; }
      if (!isTransientHttp(res.status, peek, res) || attempt === maxAttempts) return res;
      lastErr = new Error(`HTTP ${res.status}`);
      retryAfterMs = parseRetryAfter(headerGet(res, "retry-after"));
    } catch (err) {
      lastErr = err;
      retryAfterMs = null;
      if (!isTransientError(err) || attempt === maxAttempts) throw err;
    }
    const wait = computeBackoffMs({
      attempt,
      baseMs,
      maxMs,
      random: retryOpts && retryOpts.random,
      retryAfterMs: retryAfterMs == null ? undefined : retryAfterMs,
    });
    await sleep(wait);
  }
  if (lastErr) throw lastErr;
  throw new Error("retry exhausted");
}

module.exports = { fetchWithRetry, isTransientHttp, isTransientError, sleep };
