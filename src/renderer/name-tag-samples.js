// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.138 (OPT-138-17): sample name tags for config mode.
 * 0.1.139 (REP-139-35, ): the samples also carry the fictional
 * community-reputation fixtures so the SC-native reputation look is
 * visible while arranging the overlay.
 *
 * While the overlay is in config mode, the overlay draws four made-up name
 * tags - one per name-reader detection type - at fixed positions on the
 * left third of the overlay, using the CURRENT shared overlay-config model,
 * so the user sees how their name-tag settings (fields, anchor, layout,
 * gap, on/off) will look before the game ever produces a real tag.
 *
 * Rules:
 * - One sample per type (globalChat, party, target, nearby): SynthPilotA,
 * SynthPilotB, SynthTarget, SynthNearby, with made-up info for every
 * field the shared model allows (see SAMPLE_FIELDS).
 * - A sample whose type is disabled (or whose master name-reader switch is
 * off) still draws, but dimmed with the note "off", so the user can see
 * WHERE that type would draw.
 * - Samples re-layout on every overlayConfig:changed event (the caller
 * re-renders them), so anchor/layout/gap/field changes show up live.
 * - Sample tags NEVER capture the mouse: the layer is pointer-events: none
 * at all times. A small "Sample names" caption labels the group.
 * - Sample data is made up (fictional SynthPilot* handles, SYNTH* orgs).
 * It is never sent to the server, never stored and never passed to any
 * fetch, postJson or IPC call: this module builds strings only.
 * - In play mode there are no samples: paintSamples() writes an empty
 * layer. Real tags keep drawing in config mode too (name-tags.js), and
 * the sample tags live in their own #hud-names-samples layer so a real-
 * tag re-render never drops them.
 *
 * REP-139-35 exports (config-mode reputation fixtures):
 * sampleConfig() - the demo overlay-config model (name reader on,
 * target type selects both rep fields, feature on)
 * sampleEntries() - { [lower-cased handle]: client entry } fixtures
 * sampleTag(handle, type) - one fictional tag { handle, display, type, info }
 * whose info lines come from the REAL builder
 * (name-tag-info.js when loaded, else the same
 * line shape) - never hard-coded drawing text
 * sampleTags() - the two sample tags (SynthPilotA, SynthPilotB)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(root);
  else root.NameTagSamples = factory(root);
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  // ─── OPT-138-17: the four config-mode sample tags ───

  // Fixed sample positions: left third of the overlay (x 0.18-0.3), y
  // spread from 0.25 to 0.6, one row per type.
  const SAMPLE_TYPES = Object.freeze(["globalChat", "party", "target", "nearby"]);
  const SAMPLE_POSITIONS = Object.freeze({
    globalChat: { x: 0.18, y: 0.25 },
    party: { x: 0.24, y: 0.37 },
    target: { x: 0.18, y: 0.49 },
    nearby: { x: 0.28, y: 0.6 },
  });
  const SAMPLE_NAMES = Object.freeze({
    globalChat: "SynthPilotA",
    party: "SynthPilotB",
    target: "SynthTarget",
    nearby: "SynthNearby",
  });
  // Fictional records fed to name-tag-info.js buildInfo (same shapes the
  // reader passes for real tags): SYNTH* orgs only, no player data.
  const SAMPLE_FIELDS = Object.freeze([
    "mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities",
  ]);
  const SAMPLE_BRIEF = Object.freeze({
    memberships: [
      { organization_sid: "SYNTHORG", is_main: true, visibility: "visible" },
      { organization_sid: "SYNTHAUX1", is_main: false, visibility: "visible" },
      { organization_sid: "SYNTHAUX2", is_main: false, visibility: "visible" },
    ],
  });
  const SAMPLE_INTEL = Object.freeze({
    own: { tags: [{ tag: "watch" }, { tag: "trader" }] },
    summary: { own_reputation: 72 },
  });
  const SAMPLE_ORG_RECORDS = Object.freeze({
    SYNTHORG: { activities: ["Trading", "Exploration"] },
  });
  const OFF_NOTE = "off";

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function esc(value) {
    return escapeHtml(value);
  }

  /**
 * sampleLines(typeId, buildInfo, fields) -> info lines for one sample
 * type, in the configured field order, built by name-tag-info.js from the
 * fictional records above. Never throws: a missing builder yields [].
 */
  function sampleLines(typeId, buildInfo, fields) {
    if (typeof buildInfo !== "function") return [];
    const list = (Array.isArray(fields) && fields.length ? fields : SAMPLE_FIELDS)
      .filter((f) => typeof f === "string" && f);
    try {
      const out = buildInfo({
        brief: SAMPLE_BRIEF,
        intel: SAMPLE_INTEL,
        orgRecords: SAMPLE_ORG_RECORDS,
        fields: list,
      });
      return Array.isArray(out) ? out : [];
    } catch {
      return [];
    }
  }

  /**
 * paintSamples(stage, config, host, buildInfo) draws the four sample tags
 * plus the "Sample names" caption into the #hud-names-samples layer inside
 * stage. Returns the number of sample tags drawn (always 4 on a real
 * stage). The layer and every element inside it are pointer-events: none.
 */
  function paintSamples(stage, config, host, buildInfo) {
    if (!stage) return 0;
    let layer = stage.querySelector ? stage.querySelector("#hud-names-samples") : null;
    if (!layer && typeof stage.ownerDocument !== "undefined" && stage.ownerDocument && stage.ownerDocument.createElement) {
      layer = stage.ownerDocument.createElement("div");
      layer.id = "hud-names-samples";
      layer.className = "hud-names-samples";
      if (typeof stage.appendChild === "function") stage.appendChild(layer);
    }
    if (!layer) return 0;
    const tags = [];
    const NameTags = (root && root.NameTags) || null;
    for (const typeId of SAMPLE_TYPES) {
      const pos = SAMPLE_POSITIONS[typeId];
      const name = SAMPLE_NAMES[typeId];
      const nr = config && config.nameReader && typeof config.nameReader === "object" ? config.nameReader : null;
      const masterOff = !nr || nr.enabled === false;
      const typeCfg = nr && nr.types && typeof nr.types === "object" && nr.types[typeId] && typeof nr.types[typeId] === "object"
        ? nr.types[typeId]
        : { enabled: false, fields: SAMPLE_FIELDS.slice(), anchor: "right", layout: "stacked", gapPx: 4 };
      const off = masterOff || typeCfg.enabled === false;
      const lines = off ? [] : sampleLines(typeId, buildInfo, typeCfg.fields);
      if (NameTags && typeof NameTags.layoutTag === "function") {
        const placed = NameTags.layoutTag({
          tag: { display: name, x: pos.x, y: pos.y },
          type: typeId,
          cfg: typeCfg,
          host,
          lines,
        });
        tags.push(sampleTagHtml(name, typeId, placed, off));
      }
    }
    layer.innerHTML = tags.join("") + sampleCaptionHtml();
    return tags.length;
  }

  function sampleTagHtml(name, typeId, placed, off) {
    const info = placed.lines.length
      ? `<div class="hud-names-info" style="left:${placed.blockLeft - placed.left}px;top:${placed.blockTop - placed.top}px;max-width:${placed.blockLineWidth}px">`
        + placed.lines.map((l) => `<div class="hud-names-line" data-field="${esc(l.field)}" data-tone="${esc(l.tone)}">${esc(l.text)}</div>`).join("")
        + `</div>`
      : "";
    const offNote = off ? `<div class="hud-names-line hud-names-sample-off" data-tone="off">${OFF_NOTE}</div>` : "";
    return `<div class="hud-names-tag hud-names-sample${off ? " is-off" : ""}" data-sample-type="${esc(typeId)}" style="left:${placed.left}px;top:${placed.top}px">`
      + `<div class="hud-names-name">${esc(name)}</div>`
      + (off ? `<div class="hud-names-info hud-names-sample-note" style="left:${placed.blockLeft - placed.left}px;top:${placed.blockTop - placed.top}px">` + offNote + `</div>` : info)
      + `</div>`;
  }

  function sampleCaptionHtml() {
    return `<div class="hud-names-sample-caption">Sample names</div>`;
  }

  // ─── REP-139-35: config-mode community-reputation fixtures ───

  // The fictional pilots the ticket names (see SAMPLE_CONTACTS in
  // ingame-hud.js). No real player data, ever.
  const SAMPLE_HANDLES = Object.freeze(["SynthPilotA", "SynthPilotB"]);

  // Fictional fixtures in the client entry shape (status/result).
  function sampleEntries() {
    return {
      synthpilota: {
        status: "available",
        result: {
          schema: "sentry.reputation.public.v1",
          target: { type: "citizen", id: "SynthPilotA" },
          reputation: {
            score: 72, confidence: "medium", quorum_met: true, sample_size: 14,
          },
          tags: {
            playstyle: [{ tag_id: "pvp", label: "PvP", count: 9 }],
            conduct: [{ tag_id: "honorable", label: "Honorable", polarity: "positive", count: 6 }],
          },
        },
      },
      synthpilotb: {
        status: "available",
        result: {
          schema: "sentry.reputation.public.v1",
          target: { type: "citizen", id: "SynthPilotB" },
          reputation: {
            score: null, confidence: "none", quorum_met: false, sample_size: 1,
          },
          tags: { playstyle: [], conduct: [] },
        },
      },
    };
  }

  // The projection of the shared model the builder reads (same shape as the
  // reader's reputationOptionsFor). Derived from the normalized model.
  function reputationOptionsFrom(config) {
    const cfg = config && typeof config === "object" ? config : null;
    const cr = cfg && cfg.communityReputation && typeof cfg.communityReputation === "object"
      ? cfg.communityReputation : null;
    if (!cr) return null;
    return {
      showScore: cr.showScore !== false,
      showConfidence: cr.showConfidence !== false,
      showPlaystyleTags: cr.showPlaystyleTags !== false,
      showConductTags: cr.showConductTags !== false,
      maxTags: cr.maxTags,
    };
  }

  // A demo overlay-config model: master switch on, target type selects both
  // community reputation fields, feature on. Used ONLY in config mode with
  // no live tag payload; never stored, never patched.
  function sampleConfig() {
    return {
      nameReader: {
        enabled: true,
        types: {
          globalChat: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
          party: { enabled: true, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
          target: {
            enabled: true,
            fields: ["mainOrg", "communityReputation", "communityTags"],
            anchor: "right", layout: "stacked", gapPx: 4,
          },
          nearby: { enabled: false, fields: ["mainOrg"], anchor: "top", layout: "stacked", gapPx: 4 },
        },
      },
      communityReputation: {
        enabled: true, view: "public",
        showScore: true, showConfidence: true,
        showPlaystyleTags: true, showConductTags: true, maxTags: 3,
      },
    };
  }

  // One sample tag with its info lines built by the REAL builder when the
  // name-tag-info module is available; otherwise the same line shape the
  // builder emits (so a preview never diverges from the drawing code).
  function sampleTag(handle, typeId) {
    const key = String(handle || "").toLowerCase();
    const entry = sampleEntries()[key] || null;
    const id = typeof typeId === "string" && typeId ? typeId : "target";
    const info = [];
    const infoBuilder = root && root.NameTagInfo && root.NameTagInfo.buildInfo
      ? root.NameTagInfo.buildInfo : null;
    if (infoBuilder && entry) {
      const built = infoBuilder({
        brief: null,
        intel: null,
        orgRecords: null,
        reputation: entry,
        reputationOptions: reputationOptionsFrom(sampleConfig()),
        fields: ["communityReputation", "communityTags"],
      });
      if (Array.isArray(built)) info.push(...built);
    } else if (entry && entry.status === "available" && entry.result) {
      const rep = entry.result.reputation || {};
      const tags = entry.result.tags || {};
      if (rep.score === null) {
        info.push({ field: "communityReputation", kind: "repQuorum", text: "Not enough ratings yet", tone: "neutral" });
      } else if (typeof rep.score === "number") {
        info.push({ field: "communityReputation", kind: "repScore", text: `Rep ${Math.round(rep.score)}`, tone: "good" });
        if (rep.confidence) {
          const word = rep.confidence.charAt(0).toUpperCase() + rep.confidence.slice(1);
          info.push({ field: "communityReputation", kind: "repConfidence", text: word, tone: "neutral" });
        }
      }
      for (const tag of tags.conduct || []) {
        const tone = tag.polarity === "negative" ? "bad" : tag.polarity === "positive" ? "good" : "neutral";
        info.push({ field: "communityTags", kind: "conductTag", text: String(tag.label || ""), tone });
      }
      for (const tag of tags.playstyle || []) {
        info.push({ field: "communityTags", kind: "playstyleTag", text: String(tag.label || ""), tone: "neutral" });
      }
    }
    return { handle, display: handle, type: id, x: 0.5, y: 0.5, info };
  }

  function sampleTags() {
    return SAMPLE_HANDLES.map((handle) => sampleTag(handle, "target"));
  }

  return {
    // OPT-138-17 sample layer.
    paintSamples,
    sampleLines,
    SAMPLE_TYPES,
    SAMPLE_POSITIONS,
    SAMPLE_NAMES,
    SAMPLE_FIELDS,
    OFF_NOTE,
    // REP-139-35 reputation fixtures.
    SAMPLE_HANDLES,
    sampleConfig,
    sampleEntries,
    sampleTag,
    sampleTags,
  };
});