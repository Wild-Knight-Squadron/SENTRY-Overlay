// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.IntelTags = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function tagLabel(item) {
    if (typeof item === "string") return item.trim();
    if (item && typeof item === "object") return String(item.tag || "").trim();
    return "";
  }

  function ownTagLabels(intel) {
    return ((intel && intel.own && intel.own.tags) || [])
      .map(tagLabel)
      .filter(Boolean);
  }

  function combinedTags(intel) {
    const tags = [];
    const seen = new Set();
    const push = (item, kind) => {
      const label = tagLabel(item);
      const key = label.toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      tags.push({ label, kind });
    };
    ((intel && intel.own && intel.own.tags) || []).forEach((t) => push(t, "own"));
    ((intel && intel.org && intel.org.tags) || []).forEach((t) => push(t, "org"));
    ((intel && intel.incoming && intel.incoming.tags) || []).forEach((t) => push(t, "incoming"));
    return tags;
  }

  function combinedTagLabels(intel) {
    return combinedTags(intel).map((t) => t.label);
  }

  function chipKindClass(kind) {
    if (kind === "org") return "chip-org";
    if (kind === "incoming") return "chip-incoming";
    return "chip-own";
  }

  return { tagLabel, ownTagLabels, combinedTags, combinedTagLabels, chipKindClass };
});
