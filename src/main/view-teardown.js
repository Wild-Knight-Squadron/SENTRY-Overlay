// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Tear down an Electron BrowserView and sweep leftovers .
 * Opening Search / Data / Battle used to leave the previous view's renderer
 * alive. Close + destroy webContents, then drop any view the host still holds
 * that we are not keeping. Host/view are injected so node tests can mock them.
 */

function safeCall(fn) {
  try { fn(); } catch { /* already gone */ }
}

function teardownBrowserView(view, host) {
  if (!view) return false;
  if (host && typeof host.isDestroyed === "function" && !host.isDestroyed()) {
    safeCall(() => host.removeBrowserView && host.removeBrowserView(view));
  } else if (host && typeof host.removeBrowserView === "function") {
    safeCall(() => host.removeBrowserView(view));
  }
  const wc = view.webContents;
  if (wc && typeof wc.isDestroyed === "function" && !wc.isDestroyed()) {
    if (typeof wc.close === "function") safeCall(() => wc.close());
    if (typeof wc.destroy === "function") safeCall(() => wc.destroy());
  } else if (wc) {
    if (typeof wc.close === "function") safeCall(() => wc.close());
    if (typeof wc.destroy === "function") safeCall(() => wc.destroy());
  }
  return true;
}

function sweepBrowserViews(host, keep) {
  if (!host) return 0;
  if (typeof host.isDestroyed === "function" && host.isDestroyed()) return 0;
  if (typeof host.getBrowserViews !== "function") return 0;
  let n = 0;
  const views = host.getBrowserViews() || [];
  for (const view of views) {
    if (keep && view === keep) continue;
    teardownBrowserView(view, host);
    n += 1;
  }
  return n;
}

module.exports = { teardownBrowserView, sweepBrowserViews };
