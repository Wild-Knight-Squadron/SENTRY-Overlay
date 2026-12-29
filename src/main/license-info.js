// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// SPDX-License-Identifier: GPL-3.0-only
// License metadata for the About window. The export script requires
// PUBLIC_SOURCE_URL to be a real GitHub URL (not a placeholder).

/**
 * The public source URL for SENTRY Overlay.
 * The release-export script checks that this is a real GitHub URL.
 */
const PUBLIC_SOURCE_URL = "https://github.com/Wild-Knight-Squadron/SENTRY-Overlay";

/**
 * The NOTICE and THIRD-PARTY-NOTICES filenames used by the About window.
 */
const NOTICE_FILE = "NOTICE";
const THIRD_PARTY_NOTICES_FILE = "THIRD-PARTY-NOTICES.md";

/**
 * Returns the app version from Electron's app module.
 */
function getAppVersion() {
  return require("electron").app.getVersion();
}

/**
 * Checks whether PUBLIC_SOURCE_URL looks like a placeholder (not a real GitHub URL).
 * Used by the export script to verify the source URL is set.
 */
function isSourceUrlPlaceholder() {
  return (
    typeof PUBLIC_SOURCE_URL !== "string" ||
    PUBLIC_SOURCE_URL === "" ||
    PUBLIC_SOURCE_URL.includes("<PLACEHOLDER>") ||
    PUBLIC_SOURCE_URL.includes("example.com")
  );
}

module.exports = {
  PUBLIC_SOURCE_URL,
  NOTICE_FILE,
  THIRD_PARTY_NOTICES_FILE,
  getAppVersion,
  isSourceUrlPlaceholder,
};
