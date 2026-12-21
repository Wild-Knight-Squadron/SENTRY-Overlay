// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.120 org activity chips (Appearance > "Show org activities").
 * Uses SENTRY's own activity list (the 14 RSI org focuses). Each one has its own
 * color: reds for harmful ones, greens for helpful ones, blues for neutral ones.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof root !== "undefined") root.OrgActivities = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const ACTIVITIES = {
    // harmful: reds
    Piracy: { tone: "bad", color: "#ff1744" },
    Smuggling: { tone: "bad", color: "#ff6e6e" },
    Infiltration: { tone: "bad", color: "#c2185b" },
    // helpful: greens
    Medical: { tone: "good", color: "#00e676" },
    Security: { tone: "good", color: "#2e9d4f" },
    "Bounty Hunting": { tone: "good", color: "#9ccc65" },
    // neutral: blues
    Trading: { tone: "neutral", color: "#40c4ff" },
    Resources: { tone: "neutral", color: "#2979ff" },
    Exploration: { tone: "neutral", color: "#00b8d4" },
    Transport: { tone: "neutral", color: "#5c6bc0" },
    Engineering: { tone: "neutral", color: "#82b1ff" },
    Scouting: { tone: "neutral", color: "#4dd0e1" },
    Freelancing: { tone: "neutral", color: "#7986cb" },
    Social: { tone: "neutral", color: "#90caf9" },
  };
  const LOOKUP = {};
  for (const name of Object.keys(ACTIVITIES)) LOOKUP[name.toLowerCase().replace(/[^a-z]/g, "")] = name;

  function canonical(value) {
    return LOOKUP[String(value || "").toLowerCase().replace(/[^a-z]/g, "")] || "";
  }

  /** Activities of an org record: `activities`, else primary then secondary. */
  function fromRecord(rec) {
    if (!rec || typeof rec !== "object") return [];
    const p = rec.profile && typeof rec.profile === "object" ? rec.profile : rec;
    const raw = Array.isArray(rec.activities) ? rec.activities
      : Array.isArray(p.activities) ? p.activities
        : [p.primary_activity, p.secondary_activity];
    const out = [];
    for (const v of raw) {
      const name = canonical(v && typeof v === "object" ? (v.name || v.label) : v);
      if (name && !out.includes(name)) out.push(name);
    }
    return out;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function chipsHtml(list, opts) {
    const names = (Array.isArray(list) ? list : []).map(canonical).filter(Boolean);
    if (!names.length) return "";
    const sid = opts && opts.sid ? `${opts.sid}: ` : "";
    return `<span class="act-chips">${names.map((n) => {
      const a = ACTIVITIES[n];
      return `<span class="act-chip act-${a.tone}" style="--act:${a.color}" title="${esc(`${sid}${n} (org activity)`)}">${esc(n)}</span>`;
    }).join("")}</span>`;
  }

  return { ACTIVITIES, canonical, fromRecord, chipsHtml };
});
