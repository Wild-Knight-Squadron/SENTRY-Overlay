// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const native = window.sentryOverlay || null;

async function boot() {
  if (native && native.getSettings) {
    const settings = await native.getSettings();
    if (window.SentryApi && SentryApi.applySettings) window.SentryApi.applySettings(settings);
    if (window.SentryPreviewHud) window.SentryPreviewHud.apply(settings);
    if (native.onSettings) native.onSettings((next) => {
      if (window.SentryApi && SentryApi.applySettings) window.SentryApi.applySettings(next);
      if (window.SentryPreviewHud) window.SentryPreviewHud.apply(next);
    });
  }
  const root = document.getElementById("intel-feed-root");
  if (window.SentryIntelFeed) window.SentryIntelFeed.mount(root, { mode: "window" });
  const close = document.getElementById("btn-close");
  if (close && native && native.closeFeed) {
    close.addEventListener("click", () => native.closeFeed());
  }
}

boot();
