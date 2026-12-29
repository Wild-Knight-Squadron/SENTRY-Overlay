// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.139 REP-139-37 (): community reputation on the Contacts tiles
 * (player rows) and the dossier/detail view. Pure UMD renderer module (same
 * pattern as org-group-avatar.js / intel-tags.js): no DOM, no network, no
 * Electron. The wiring lives in contacts.js (tiles) and app.js (brief); this
 * module owns the policy so both surfaces draw the same thing and the unit
 * tests can drive it without a browser.
 *
 * Policy (from the ticket):
 * - The display is gated by overlayConfig.communityReputation.enabled
 * (off by default). With it off nothing is shown and no lookup is made.
 * - Tile lists use ONE batch request per visible page: batchTargetsFor()
 * picks the citizen targets of the rows currently visible, in row order,
 * de-duplicated, at most REPUTION_BATCH_MAX per page.
 * - The community value is drawn through the shared info builder
 * (name-tag-info.js buildInfo, REP-139-34) so tiles and the brief use
 * the same lines, tones and below-quorum placeholder.
 * - The existing private-intel reputation (row.reputation, Contacts
 * coloring) is untouched and stays separate: communityLinesFor() returns
 * ONLY the community fields.
 *
 * Exports:
 * communityRepConfig(config) - normalized community reputation
 * settings, or null when disabled
 * (garbage never enables the feature)
 * batchTargetsFor(rows) - [{type:"citizen", id}] for the rows
 * of one visible page (max 50)
 * entryFor(entries, handle) - one reputation entry by handle, or
 * null (entries: main-process map)
 * reputationOptionsFor(config) - NameTagInfo reputationOptions
 * communityLinesFor(entry, config) - the shared-builder lines for one
 * entry (communityReputation +
 * communityTags only), [] when off
 * or no data
 * communityTileHtml(entry, config) - compact tile markup (score + tags)
 * or "" when nothing shows
 * communityBriefHtml(entry, config) - dossier markup, "" when off/no data
 * whySectionHtml(entry, breakdown, config) - the 'Why this score?'
 * section for the detail view, ""
 * when off/no data/404 (REP-139-38)
 * REPUTION_BATCH_MAX - 50 (the reputation client BATCH_MAX)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ContactsCommunityRep = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // Mirrors src/main/reputation-client.js BATCH_MAX: one batch request per
  // visible page never carries more than 50 targets.
  const REPUTION_BATCH_MAX = 50;

  const COMMUNITY_FIELDS = Object.freeze(["communityReputation", "communityTags"]);

  function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function boolOr(value, fallback) {
    return value === true || value === false ? value : fallback;
  }

  /**
 * communityRepConfig(config): the community reputation block of the
 * shared overlay config, normalized with safe defaults. Returns null when
 * the feature is not enabled - a missing, garbage or disabled block never
 * turns the display on.
 */
  function communityRepConfig(config) {
    const cfg = isPlainObject(config) ? config : {};
    const rep = isPlainObject(cfg.communityReputation) ? cfg.communityReputation : {};
    if (rep.enabled !== true) return null;
    let maxTags = Number(rep.maxTags);
    if (!Number.isFinite(maxTags)) maxTags = 3;
    maxTags = Math.min(10, Math.max(1, Math.trunc(maxTags)));
    return {
      enabled: true,
      view: rep.view === "private" || rep.view === "combined" ? rep.view : "public",
      showScore: boolOr(rep.showScore, true),
      showConfidence: boolOr(rep.showConfidence, true),
      showPlaystyleTags: boolOr(rep.showPlaystyleTags, true),
      showConductTags: boolOr(rep.showConductTags, true),
      maxTags,
    };
  }

  /**
 * batchTargetsFor(rows): the citizen targets of one visible page, in row
 * order, de-duplicated, capped at REPUTION_BATCH_MAX. Ships are never
 * looked up (a ship row has no citizen identity of its own); rows without
 * a handle are skipped. One page => one call => one batch request.
 */
  function batchTargetsFor(rows) {
    const out = [];
    const seen = new Set();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row || typeof row !== "object") continue;
      if ((row.kind || "player") === "ship") continue;
      const id = String(row.handle || "").trim();
      if (!id) continue;
      const key = id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ type: "citizen", id });
      if (out.length >= REPUTION_BATCH_MAX) break;
    }
    return out;
  }

  /**
 * entryFor(entries, handle): the reputation entry for one handle. `entries`
 * is the map the main-process client resolved (keyed by target id, lower
 * case here). Missing or junk resolves to null: a missing field shows
 * nothing new and keeps going.
 */
  function entryFor(entries, handle) {
    const id = String(handle || "").trim().toLowerCase();
    if (!id || !isPlainObject(entries)) return null;
    const entry = entries[id];
    return isPlainObject(entry) ? entry : null;
  }

  /** reputationOptionsFor(config): the NameTagInfo reputationOptions block. */
  function reputationOptionsFor(config) {
    const cfg = communityRepConfig(config);
    if (!cfg) return null;
    return {
      showScore: cfg.showScore,
      showConfidence: cfg.showConfidence,
      showPlaystyleTags: cfg.showPlaystyleTags,
      showConductTags: cfg.showConductTags,
      maxTags: cfg.maxTags,
    };
  }

  function infoBuilder() {
    const mod = (typeof module === "object" && module.exports)
      ? require("./name-tag-info.js")
      : (root.NameTagInfo || null);
    return mod && typeof mod.buildInfo === "function" ? mod : null;
  }

  /**
 * communityLinesFor(entry, config): the shared-builder lines for one
 * reputation entry - ONLY the community fields, never the private-intel
 * reputation. [] when the feature is off, the entry is missing or the
 * builder produces nothing (404 / missing field / slow: show nothing,
 * keep going).
 */
  function communityLinesFor(entry, config) {
    const cfg = communityRepConfig(config);
    if (!cfg) return [];
    const builder = infoBuilder();
    if (!builder || !isPlainObject(entry)) return [];
    const lines = builder.buildInfo({
      reputation: entry,
      reputationOptions: reputationOptionsFor(config),
      fields: COMMUNITY_FIELDS,
    });
    return Array.isArray(lines) ? lines : [];
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function toneClass(tone) {
    return tone === "bad" || tone === "good" || tone === "neutral" ? tone : "neutral";
  }

  /**
 * communityTileHtml(entry, config): the compact tile markup - the score
 * line plus the tag chips - or "" when the feature is off or there is
 * nothing to show. Wording (score text, confidence word, tags, the
 * below-quorum placeholder) comes only from the shared builder / the API
 * response; nothing is hard-coded here. The private-intel reputation and
 * its coloring stay separate and untouched.
 */
  function communityTileHtml(entry, config) {
    const lines = communityLinesFor(entry, config);
    if (!lines.length) return "";
    const score = lines.filter((l) => l.field === "communityReputation"
      && (l.kind === "repScore" || l.kind === "repQuorum" || l.kind === "repConfidence"));
    const tags = lines.filter((l) => l.field === "communityTags");
    const parts = [];
    if (score.length) {
      const scoreText = escapeHtml(score.map((l) => l.text).join(" · "));
      const tone = toneClass(score[0].tone);
      parts.push(`<span class="comm-rep comm-rep-${tone}" data-comm-rep="1" title="Community reputation">${scoreText}</span>`);
    }
    if (tags.length) {
      const chips = tags.map((l) => `<span class="chip comm-tag chip-${toneClass(l.tone)}" data-comm-tag="1">${escapeHtml(l.text)}</span>`);
      parts.push(`<span class="comm-tags">${chips.join("")}</span>`);
    }
    return parts.join("");
  }

  /**
 * communityBriefHtml(entry, config): the dossier/detail markup for the
 * citizen brief - the same shared-builder lines as the tile, in a labeled
 * block. "" when the feature is off or there is nothing to show.
 */
  function communityBriefHtml(entry, config) {
    const lines = communityLinesFor(entry, config);
    if (!lines.length) return "";
    const rows = lines.map((l) => `<li class="comm-brief-line comm-brief-${toneClass(l.tone)}" data-comm-kind="${escapeHtml(l.kind)}">${escapeHtml(l.text)}</li>`);
    return `<div class="brief-field" data-field="community_reputation"><div class="kv"><span>Community reputation</span></div><ul class="comm-brief">${rows.join("")}</ul></div>`;
  }

  // ─── REP-139-38 (): the 'Why this score?' section ───

  /**
 * whyAnonymousText(count): how the anonymous bucket is worded. The server
 * sends a count or null (the small bucket); null reads as "a few". A raw
 * count is shown as a number; who rated whom is never shown (the server
 * never sends author handles on these routes).
 */
  function whyAnonymousText(count) {
    if (count === null || count === undefined) return "a few";
    const n = Number(count);
    return Number.isFinite(n) ? String(Math.trunc(n)) : "a few";
  }

  /**
 * weightSentenceFor(w): one weight-class sentence from the server row.
 * Wording comes from the server (label); the trailing count is appended
 * only when the server sent a finite positive count. Junk rows are "".
 */
  function weightSentenceFor(w) {
    if (!isPlainObject(w)) return "";
    const label = typeof w.label === "string" ? w.label.trim() : "";
    if (!label) return "";
    const n = Number(w.count);
    return Number.isFinite(n) && n > 0 ? `${label} (${n})` : label;
  }

  /**
 * tagLabelFor(entry, tagId): the server's label for one tag id, looked up
 * in the entry's tag records (playstyle and conduct). Returns "" when the
 * label is not there - the caller then skips the row rather than inventing
 * wording. Labels are always server wording, never hard-coded.
 */
  function tagLabelFor(entry, tagId) {
    const id = String(tagId || "");
    const tags = isPlainObject(entry) && isPlainObject(entry.result) ? entry.result.tags : null;
    if (!tags) return "";
    for (const list of [tags.playstyle, tags.conduct]) {
      if (!Array.isArray(list)) continue;
      for (const t of list) {
        if (!isPlainObject(t)) continue;
        if (String(t.tag_id || "") === id && typeof t.label === "string" && t.label.trim()) {
          return t.label.trim();
        }
      }
    }
    return "";
  }

  /**
 * whyRowsFor(entry, breakdown, config): the structured 'why' rows for the
 * detail view - confidence, sample size, the attributed/anonymous/org
 * counts, the weight-class sentences and the per-tag counts. "" rows (and
 * a missing breakdown, a disabled feature or an unavailable breakdown
 * including the 404 marker) all resolve to []: the section hides itself.
 * Never shows who rated whom; the anonymous bucket is only ever a count
 * (or "a few"), and a below-quorum score shows the fixed placeholder,
 * never a number.
 */
  function whyRowsFor(entry, breakdown, config) {
    const cfg = communityRepConfig(config);
    if (!cfg || !isPlainObject(breakdown) || breakdown.unavailable === true) return [];
    const lines = communityLinesFor(entry, config);
    const quorumLine = lines.find((l) => l.kind === "repQuorum");
    const scoreLine = lines.find((l) => l.kind === "repScore");
    const confLine = lines.find((l) => l.kind === "repConfidence");
    const rows = [];
    // Score/quorum wording comes from the shared builder (server wording for
    // the placeholder, fixed label for the score); below quorum shows only
    // the placeholder, never a number.
    if (quorumLine) {
      rows.push({ kind: "repQuorum", text: quorumLine.text, tone: "neutral" });
    } else if (scoreLine && cfg.showScore) {
      rows.push({ kind: "repScore", text: scoreLine.text, tone: "neutral" });
    }
    if (cfg.showConfidence && confLine) {
      rows.push({ kind: "repConfidence", text: confLine.text, tone: "neutral" });
    }
    const sample = Number(breakdown.sampleSize);
    if (Number.isFinite(sample) && sample > 0) {
      rows.push({ kind: "repSample", text: `Sample size: ${Math.trunc(sample)}`, tone: "neutral" });
    }
    const attributed = Number(breakdown.attributedCount);
    if (Number.isFinite(attributed) && attributed > 0) {
      rows.push({ kind: "repAttributed", text: `Attributed ratings: ${Math.trunc(attributed)}`, tone: "neutral" });
    }
    rows.push({ kind: "repAnonymous", text: `Anonymous ratings: ${whyAnonymousText(breakdown.anonymousCount)}`, tone: "neutral" });
    const orgs = Number(breakdown.orgDiversity);
    if (Number.isFinite(orgs) && orgs > 0) {
      rows.push({ kind: "repOrgs", text: `Organizations represented: ${Math.trunc(orgs)}`, tone: "neutral" });
    }
    for (const w of Array.isArray(breakdown.weightClasses) ? breakdown.weightClasses : []) {
      const sentence = weightSentenceFor(w);
      if (sentence) rows.push({ kind: "repWeight", text: sentence, tone: "neutral" });
    }
    const counts = isPlainObject(breakdown.tagCounts) ? breakdown.tagCounts : {};
    for (const tagId of Object.keys(counts)) {
      const label = tagLabelFor(entry, tagId);
      if (!label) continue; // no server label: skip, never invent wording
      const n = Number(counts[tagId]);
      if (!Number.isFinite(n) || n <= 0) continue;
      rows.push({ kind: "repTagCount", text: `${label}: ${Math.trunc(n)}`, tone: "neutral" });
    }
    return rows;
  }

  /**
 * whySectionHtml(entry, breakdown, config): the 'Why this score?' markup
 * for the detail view, or "" when the feature is off, the breakdown is
 * missing/unavailable (404 hides the section) or there are no rows.
 */
  function whySectionHtml(entry, breakdown, config) {
    const rows = whyRowsFor(entry, breakdown, config);
    if (!rows.length) return "";
    const items = rows.map((r) => `<li class="comm-why-line" data-comm-kind="${escapeHtml(r.kind)}">${escapeHtml(r.text)}</li>`);
    return `<div class="brief-field comm-why" data-field="community_reputation_why"><div class="kv"><span>Why this score?</span></div><ul class="comm-why-list">${items.join("")}</ul></div>`;
  }

  return {
    REPUTION_BATCH_MAX,
    COMMUNITY_FIELDS,
    communityRepConfig,
    batchTargetsFor,
    entryFor,
    reputationOptionsFor,
    communityLinesFor,
    communityTileHtml,
    communityBriefHtml,
    whyAnonymousText,
    weightSentenceFor,
    tagLabelFor,
    whyRowsFor,
    whySectionHtml,
  };
});