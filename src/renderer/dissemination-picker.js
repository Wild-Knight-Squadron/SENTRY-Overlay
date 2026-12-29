// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
/* Compat alias: Share Group picker lives in share-group.js. */
(function (root) {
  const api = (typeof module !== "undefined" && module.exports)
    ? require("./share-group")
    : (root.SentryShareGroups || root.SentryDissemination);
  root.SentryDissemination = api;
  root.SentryShareGroups = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
