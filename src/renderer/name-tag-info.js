// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.138 OPT-138-09: pure builder for a name tag's extra info lines.
 * Turns one looked-up citizen (brief + intel + org records) into the ordered
 * list of info lines the tag shows, for the fields the user picked. No
 * network, no UI: the wiring ticket (name tag renderer) consumes this.
 *
 * Fields: mainOrg, auxOrgs, intelTags, reputation, orgActivities.
 * Each emitted entry is { field, kind, text, tone }; fields without data
 * are skipped. Never throws on missing or odd input.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.NameTagInfo = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const AUX_ORG_CAP = 3;
  const INTEL_TAG_CAP = 3;
  const ACTIVITY_CAP = 4;

  function orgSid(m) {
    return String((m && (m.organization_sid || m.sid)) || "").trim();
  }

  function isHiddenSid(sid) {
    return !sid || /^\[(HIDDEN|REDACTED)\]$/i.test(sid);
  }

  function isVisibleMembership(m) {
    return Boolean(m) && typeof m === "object"
      && m.visibility !== "hidden" && m.visibility !== "redacted";
  }

  /** Same pick as SentryApi.mainMembership: first visible is_main, else first visible. */
  function pickMainMembership(memberships) {
    const list = (Array.isArray(memberships) ? memberships : []).filter(
      (m) => isVisibleMembership(m) && !isHiddenSid(orgSid(m)),
    );
    return list.find((m) => m.is_main) || list[0] || null;
  }

  function visibleMemberships(brief) {
    if (!brief || typeof brief !== "object") return [];
    const out = [];
    const push = (arr) => { if (Array.isArray(arr)) out.push.apply(out, arr); };
    push(brief.memberships);
    push(brief.orgs);
    if (brief.user) {
      push(brief.user.memberships);
      push(brief.user.orgs);
    }
    if (brief.profile) {
      push(brief.profile.memberships);
      push(brief.profile.orgs);
    }
    return out;
  }

  function reputationTone(value) {
    if (value < 35) return "bad";
    if (value > 65) return "good";
    return "neutral";
  }

  function intelTagsLines(intel, push) {
    let labels = [];
    try {
      const mod = (typeof module === "object" && module.exports)
        ? require("./intel-tags.js")
        : (root.IntelTags || null);
      if (mod && typeof mod.combinedTagLabels === "function") labels = mod.combinedTagLabels(intel) || [];
    } catch { labels = []; }
    labels = (Array.isArray(labels) ? labels : []).map((l) => String(l || "").trim()).filter(Boolean);
    if (labels.length) {
      labels.slice(0, INTEL_TAG_CAP).forEach((label) => push({ field: "intelTags", kind: "tag", text: label, tone: "neutral" }));
      return;
    }
    const notes = intel && intel.summary && typeof intel.summary === "object" ? Number(intel.summary.note_count) : 0;
    if (Number.isFinite(notes) && notes > 0) {
      push({ field: "intelTags", kind: "notes", text: `${notes} note${notes === 1 ? "" : "s"}`, tone: "neutral" });
    }
  }

  function orgActivitiesLines(orgRecords, push) {
    let mod = null;
    try {
      mod = (typeof module === "object" && module.exports)
        ? require("./org-activities.js")
        : (root.OrgActivities || null);
    } catch { mod = null; }
    if (!mod || typeof mod.fromRecord !== "function") return;
    // Legal R3: each activity line names the org it belongs to
    // ("SYNTHORG: Piracy") and is rendered neutral, never the red "bad" tone.
    const seen = [];
    const orgOf = new Map();
    const visit = (rec, org) => {
      let names = [];
      try { names = mod.fromRecord(rec) || []; } catch { names = []; }
      for (const name of Array.isArray(names) ? names : []) {
        if (!name || seen.includes(name)) continue;
        seen.push(name);
        orgOf.set(name, org);
      }
    };
    if (orgRecords && typeof orgRecords === "object") {
      for (const key of Object.keys(orgRecords)) {
        visit(orgRecords[key], String(key || "").trim());
        if (seen.length >= ACTIVITY_CAP) break;
      }
    }
    for (const name of seen.slice(0, ACTIVITY_CAP)) {
      const org = orgOf.get(name);
      push({ field: "orgActivities", kind: "activity", text: org ? org + ": " + name : name, tone: "neutral" });
    }
  }

  /**
 * buildInfo({ brief, intel, orgRecords, fields }) -> [{ field, kind, text, tone }].
 * Entries come back in the order of `fields`; fields without data are skipped.
 * Never throws; returns [] on missing or odd input.
 */
  function buildInfo(input) {
    try {
      const opts = input && typeof input === "object" ? input : {};
      const fields = (Array.isArray(opts.fields) ? opts.fields : []).filter((f) => typeof f === "string" && f);
      const brief = opts.brief && typeof opts.brief === "object" ? opts.brief : null;
      const intel = opts.intel && typeof opts.intel === "object" ? opts.intel : null;
      const orgRecords = opts.orgRecords && typeof opts.orgRecords === "object" ? opts.orgRecords : null;
      const lines = [];
      const push = (line) => lines.push(line);

      const list = brief ? visibleMemberships(brief) : [];
      const main = pickMainMembership(list);
      const auxSids = [];
      for (const m of list) {
        const sid = orgSid(m);
        if (isHiddenSid(sid)) continue;
        if (main && m === main) continue;
        if (!auxSids.includes(sid)) auxSids.push(sid);
      }

      for (const field of fields) {
        if (field === "mainOrg") {
          const sid = main ? orgSid(main) : "";
          if (sid) push({ field, kind: "mainOrg", text: sid, tone: "neutral" });
        } else if (field === "auxOrgs") {
          const shown = auxSids.slice(0, AUX_ORG_CAP);
          for (const sid of shown) {
            push({ field, kind: "auxOrg", text: sid, tone: "neutral" });
          }
          const rest = auxSids.length - shown.length;
          if (rest > 0) push({ field, kind: "auxOrgMore", text: `+${rest}`, tone: "neutral" });
        } else if (field === "intelTags") {
          intelTagsLines(intel, push);
        } else if (field === "reputation") {
          const raw = intel && intel.summary && typeof intel.summary === "object"
            ? (intel.summary.own_reputation ?? intel.summary.incoming_reputation)
            : null;
          const value = typeof raw === "number" && Number.isFinite(raw) ? raw : NaN;
          if (Number.isFinite(value)) {
            push({
              field,
              kind: "reputation",
              text: `Rep ${Math.round(value)}`,
              tone: reputationTone(value),
            });
          }
        } else if (field === "orgActivities") {
          orgActivitiesLines(orgRecords, push);
        }
      }
      return lines;
    } catch {
      return [];
    }
  }

  /** Which extra lookups the picked fields need. */
  function requiredLookups(fields) {
    const list = Array.isArray(fields) ? fields : [];
    const has = (name) => list.indexOf(name) !== -1;
    return {
      intel: has("intelTags") || has("reputation"),
      orgRecords: has("orgActivities"),
    };
  }

  return { buildInfo, requiredLookups, FIELD_IDS: ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"] };
});
