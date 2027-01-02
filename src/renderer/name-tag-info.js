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
 * Fields: mainOrg, auxOrgs, intelTags, reputation, orgActivities,
 * communityReputation, communityTags (the last two: REP-139-34).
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
  // REP-139-34: the community reputation tags cap comes from the shared
  // model (communityReputation.maxTags, clamped 1..10, default 3). A bad or
  // missing value falls back to 3; the builder never reaches the model, so
  // the clamp is mirrored here.
  const COMMUNITY_TAG_CAP_DEFAULT = 3;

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

  /** REP-139-34: a reputation confidence word; "none" carries no word. */
  function confidenceWord(confidence) {
    if (confidence === "low") return "Low confidence";
    if (confidence === "medium") return "Medium confidence";
    if (confidence === "high") return "High confidence";
    return null;
  }

  // Issue (porting SENTRY-HUD-Source): the Stance field. The
  // observed value is the plate colour stance carried on the tag
  // (tag.plateStance: "hostile" | "ally" | "neutral"); unknown or ambiguous
  // colours give no stance and the field is skipped. Tones reuse the
  // existing overlay colours: bad (hostile), good (ally), neutral.
  const STANCE_LABELS = Object.freeze({ hostile: "Hostile", ally: "Ally", neutral: "Neutral" });
  const STANCE_TONES = Object.freeze({ hostile: "bad", ally: "good", neutral: "neutral" });

  /**
 * REP-139-34: communityReputation lines from one reputation entry (the
 * client shape: { status, result } or the validated result itself).
 * - score: "Rep <number>" with the same tone bands as `reputation`;
 * the optional confidence word follows as its own line when the
 * options ask for it and the level is not "none".
 * - below quorum (score null, quorum met false): the fixed placeholder
 * "Not enough ratings yet", never a number.
 * - unavailable / missing / junk: nothing is emitted.
 */
  function communityReputationLines(rep, options, push) {
    const entry = rep && typeof rep === "object" ? rep : null;
    if (!entry) return;
    // Accept both the client envelope { status, result } and a bare
    // validated result { reputation, tags, ... }.
    const result = entry.status === "available" && entry.result && typeof entry.result === "object"
      ? entry.result
      : (entry.reputation && typeof entry.reputation === "object" ? entry : null);
    if (!result) return;
    const repBlock = result.reputation && typeof result.reputation === "object"
      ? result.reputation : null;
    if (!repBlock) return;
    const rawScore = repBlock.score;
    if (rawScore === null) {
      // Below quorum (the client normalizes it to a null score): the fixed
      // placeholder, never a number. Wording is fixed by the ticket; the
      // API-driven disclaimer wording is a server-side concern (drawing
      // ticket).
      push({ field: "communityReputation", kind: "repQuorum", text: "Not enough ratings yet", tone: "neutral" });
      return;
    }
    const score = typeof rawScore === "number" && Number.isFinite(rawScore) ? rawScore : null;
    if (score === null) {
      // A missing or junk score emits nothing (graceful fallback: a
      // missing field shows nothing new and keeps going).
      return;
    }
    const showConfidence = options.showConfidence !== false;
    push({
      field: "communityReputation",
      kind: "repScore",
      text: `Rep ${Math.round(score)}`,
      tone: reputationTone(score),
    });
    if (showConfidence) {
      const word = confidenceWord(repBlock.confidence);
      if (word) push({ field: "communityReputation", kind: "repConfidence", text: word, tone: "neutral" });
    }
  }

  /**
 * REP-139-34: communityTags lines from one reputation entry. Conduct tags
 * first, then playstyle tags; each group is capped so the total never
 * exceeds maxTags (clamped 1..10, default 3). Labels come from the API
 * response (tag.label), never hard-coded. Playstyle is always neutral;
 * only conduct tags carry a positive/negative tone from their polarity.
 */
  function communityTagsLines(rep, options, push) {
    const entry = rep && typeof rep === "object" ? rep : null;
    if (!entry) return;
    const result = entry.status === "available" && entry.result && typeof entry.result === "object"
      ? entry.result
      : (entry.tags && typeof entry.tags === "object" ? entry : null);
    if (!result) return;
    const tags = result.tags && typeof result.tags === "object" ? result.tags : null;
    if (!tags) return;
    let cap = Number(options.maxTags);
    if (!Number.isFinite(cap)) cap = COMMUNITY_TAG_CAP_DEFAULT;
    cap = Math.min(10, Math.max(1, Math.trunc(cap)));
    const showConduct = options.showConductTags !== false;
    const showPlaystyle = options.showPlaystyleTags !== false;
    if (!showConduct && !showPlaystyle) return;
    const picked = [];
    const take = (list, group) => {
      if (!Array.isArray(list)) return;
      for (const tag of list) {
        if (picked.length >= cap) return;
        if (!tag || typeof tag !== "object") continue;
        const label = String(tag.label || "").trim();
        if (!label) continue;
        picked.push({ tag, label, group });
      }
    };
    if (showConduct) take(tags.conduct, "conduct");
    if (showPlaystyle) take(tags.playstyle, "playstyle");
    for (const { tag, label, group } of picked) {
      if (group === "conduct") {
        const tone = tag.polarity === "negative" ? "bad" : tag.polarity === "positive" ? "good" : "neutral";
        push({ field: "communityTags", kind: "conductTag", text: label, tone });
      } else {
        // Playstyle tags are shown neutrally, whatever their data says.
        push({ field: "communityTags", kind: "playstyleTag", text: label, tone: "neutral" });
      }
    }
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
 * buildInfo({ brief, intel, orgRecords, reputation, reputationOptions, plateStance, fields })
 * -> [{ field, kind, text, tone }].
 * Entries come back in the order of `fields`; fields without data are skipped.
 * `reputation` is one reputation entry for the tag (the client shape
 * or a bare validated result); `reputationOptions` carries the shared
 * communityReputation model values (showScore/showConfidence/
 * showPlaystyleTags/showConductTags/maxTags). Never throws; [] on
 * missing or odd input.
 */
  function buildInfo(input) {
    try {
      const opts = input && typeof input === "object" ? input : {};
      const fields = (Array.isArray(opts.fields) ? opts.fields : []).filter((f) => typeof f === "string" && f);
      const brief = opts.brief && typeof opts.brief === "object" ? opts.brief : null;
      const intel = opts.intel && typeof opts.intel === "object" ? opts.intel : null;
      const orgRecords = opts.orgRecords && typeof opts.orgRecords === "object" ? opts.orgRecords : null;
      const reputation = opts.reputation && typeof opts.reputation === "object" ? opts.reputation : null;
      const reputationOptions = opts.reputationOptions && typeof opts.reputationOptions === "object"
        ? opts.reputationOptions : {};
      // Issue : the observed plate stance comes from the tag (the
      // reader-side lookup), not from any lookup record.
      const plateStance = opts.plateStance;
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
        } else if (field === "communityReputation") {
          const showScore = reputationOptions.showScore !== false;
          if (showScore) communityReputationLines(reputation, reputationOptions, push);
        } else if (field === "communityTags") {
          communityTagsLines(reputation, reputationOptions, push);
        } else if (field === "stance") {
          // Issue : the observed plate stance from the tag itself (the
          // reader-side lookup), not from any lookup record. Unknown stance
          // (missing value, junk) skips the field.
          const stance = typeof opts.plateStance === "string" ? opts.plateStance : "";
          if (Object.prototype.hasOwnProperty.call(STANCE_LABELS, stance)) {
            push({ field, kind: "stance", text: STANCE_LABELS[stance], tone: STANCE_TONES[stance] });
          }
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
    // REP-139-34: the community reputation fields are served by the
    // reputation client (), not by the intel or org-record lookups;
    // they add no lookup here. The wiring ticket drives the client.
    return {
      intel: has("intelTags") || has("reputation"),
      orgRecords: has("orgActivities"),
    };
  }

  return {
    buildInfo,
    requiredLookups,
    FIELD_IDS: ["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities", "communityReputation", "communityTags", "stance"],
  };
});
