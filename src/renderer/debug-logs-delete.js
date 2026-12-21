// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Options → Contacts: delete uploaded debug Game.log files.
 * Messages and count parsing only — the API path lives on SentryApi.
 */
(function (root) {
  function asCount(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.floor(n);
  }

  function parseCounts(data) {
    const src = data && typeof data === "object" ? data : {};
    return {
      files_deleted: asCount(src.files_deleted),
      lines_deleted: asCount(src.lines_deleted),
      bytes_deleted: asCount(src.bytes_deleted),
      held_kept: asCount(src.held_kept),
      legacy_unverified_kept: asCount(src.legacy_unverified_kept),
      deleted_at: src.deleted_at == null || src.deleted_at === "" ? null : String(src.deleted_at),
    };
  }

  function confirmMessage(counts) {
    const c = parseCounts(counts);
    return `This permanently deletes ${c.files_deleted} files / ${c.lines_deleted} log lines you uploaded to SENTRY servers. This can't be undone.`;
  }

  function resultMessage(counts) {
    const c = parseCounts(counts);
    return `Deleted ${c.files_deleted} files and ${c.lines_deleted} log lines from SENTRY servers.`;
  }

  function heldKeptMessage(counts) {
    const c = parseCounts(counts);
    if (c.held_kept <= 0) return "";
    return "Some items are retained under our policy.";
  }

  function legacyKeptMessage(counts) {
    const c = parseCounts(counts);
    if (c.legacy_unverified_kept <= 0) return "";
    return "Some older uploads could not be confirmed as yours automatically and were kept. Contact SENTRY support to have them removed.";
  }

  function optOutHint(debugForwardOn) {
    if (!debugForwardOn) return "";
    return "Deleting does not turn off debug logging. Turn off \"Send Game.log lines to SENTRY for parser debugging\" if you want to stop future uploads.";
  }

  function errorMessage(err) {
    const status = Number(err && err.status) || 0;
    const raw = String((err && (err.message || err.detail)) || err || "");
    if (status === 0 || /failed to fetch|network|offline|ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|unreachable|internet/i.test(raw)) {
      return "SENTRY is unreachable right now. Check your connection and try again.";
    }
    if (status === 429 || /too many|rate.?limit|SENTRY busy/i.test(raw)) {
      const retry = Number(err && err.retryAfter);
      if (Number.isFinite(retry) && retry > 0) {
        const mins = Math.max(1, Math.ceil(retry / 60));
        return `Too many debug-log requests. Wait ${mins} minute${mins === 1 ? "" : "s"} and try again.`;
      }
      return "Too many debug-log requests. Wait a few minutes and try again.";
    }
    if (status === 403 || /overlay api token/i.test(raw)) {
      return "Sign in with NAVCOM-ID. Overlay API tokens cannot delete debug logs.";
    }
    if (status === 401 || /sign in required/i.test(raw)) {
      return "Sign in with NAVCOM-ID to delete uploaded debug logs.";
    }
    if (status === 404) {
      return "The debug-log delete API is not available yet. Try again after SENTRY-API is updated.";
    }
    const cleaned = raw
      .replace(/^Error invoking remote method '[^']+':\s*/i, "")
      .trim();
    return cleaned || "Could not delete uploaded debug logs.";
  }

  const api = {
    parseCounts,
    confirmMessage,
    resultMessage,
    heldKeptMessage,
    legacyKeptMessage,
    optOutHint,
    errorMessage,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SentryDebugLogsDelete = api;
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : this);
