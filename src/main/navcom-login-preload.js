// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Document-start hook for Overlay NAVCOM-ID login. Discord's Opening Discord
 * interstitial does not put Continue in browser in the DOM for ~1–2 minutes,
 * so this patches location / setTimeout / RPC before Discord's bundle runs.
 */
try {
  const { webFrame } = require("electron");
  const { discordBrowserForceScript } = require("./navcom-login");
  webFrame.executeJavaScript(discordBrowserForceScript(), true).catch(() => {});
} catch {
  /* preload without electron APIs */
}
