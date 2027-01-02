// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.138 (OPT-138-15): name tags drawn INSIDE the in-game overlay.
 *
 * Pure-ish module (no Electron): layoutTag() places one detected name and
 * its info block (from name-tag-info.js buildInfo) at the detected name
 * position, using the per-type settings from the shared overlay-config
 * model (overlay-config.js nameReader.types). render() draws the result
 * into a #hud-names layer inside #hud-stage; the layer and every tag
 * element are pointer-events: none at all times (name tags are never
 * interactive, not even in config mode).
 *
 * Anchor semantics: the anchor places the NAME box relative to the
 * detected point (tag.x, tag.y as fractions of the host). The info block
 * always sits on the RIGHT side of the name, at gapPx distance; the
 * anchor's corner only decides the vertical placement of the name. When
 * the right side has no room inside the host, the block falls back to the
 * left of the name (still inside the host).
 *
 * Skip rules (render): config.nameReader.enabled false, the tag's type
 * disabled, tag.tag === false, or no usable name -> nothing drawn. A type
 * with no fields or no info draws the name alone.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.NameTags = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const NAME_TAG_CLASS = "hud-names-tag";
  const HOST_MARGIN_PX = 4;

  // Issue : the small stance marker reuses the overlay's existing
  // tone colours (bad red, good green, neutral cyan-blue) as seen in
  // name-tags.css; only a valid observed stance draws a dot.
  const STANCE_MARKER_CLASS = Object.freeze({
    hostile: "hud-names-stance-hostile",
    ally: "hud-names-stance-ally",
    neutral: "hud-names-stance-neutral",
  });

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function roundPx(value) {
    return Math.round(value) || 0;
  }

  function hostSize(host) {
    const h = host && typeof host === "object" ? host : {};
    return {
      width: Math.max(1, Number(h.width) || 0),
      height: Math.max(1, Number(h.height) || 0),
    };
  }

  function gapOf(cfg) {
    const raw = cfg && Number.isFinite(Number(cfg.gapPx)) ? Number(cfg.gapPx) : 4;
    return clamp(Math.trunc(raw), 0, 24);
  }

  function anchorOf(cfg) {
    const value = cfg && typeof cfg.anchor === "string" ? cfg.anchor : "right";
    return value; // normalized upstream (overlay-config.js); any string is placed defensively
  }

  // Name box: one line, roughly the old .tag look (max-width 220, 11px
  // font, 3px/6px padding). Info block: at most 5 short lines.
  const NAME_LINE_HEIGHT = 20;
  const BLOCK_LINE_HEIGHT = 18;

  function nameWidthOf(name) {
    return clamp(Math.round(String(name).length * 7) + 14, 64, 220);
  }

  function blockLineWidthOf(lines) {
    const longest = lines.reduce((acc, l) => Math.max(acc, String(l.text).length), 0);
    return longest ? clamp(longest * 7 + 14, 64, 220) : 0;
  }

  /**
 * layoutTag({ tag, type, cfg, host, lines }) ->
 * { left, top, lines, anchor, layout, nameWidth, nameHeight,
 * blockLeft, blockTop, blockLineWidth, blockLineHeight, gap }
 * in pixels of the overlay host.
 * - tag.x/tag.y are fractions (0..1) of the host; left/top is the NAME
 * box top-left, placed by the anchor and clamped inside the host.
 * - Every anchor puts the info block on the RIGHT side of the name;
 * gapPx is the distance between name and block.
 * - stacked = one line per field entry; inline = one line joined by
 * " · ". lines entries are { text, tone, field }.
 * - The name box and the block are each clamped inside the host.
 */
  function layoutTag(input) {
    const opts = input && typeof input === "object" ? input : {};
    const tag = opts.tag && typeof opts.tag === "object" ? opts.tag : {};
    const cfg = opts.cfg && typeof opts.cfg === "object" ? opts.cfg : {};
    const host = hostSize(opts.host);
    const lines = (Array.isArray(opts.lines) ? opts.lines : [])
      .filter((l) => l && typeof l === "object" && typeof l.text === "string" && l.text)
      .map((l) => ({ text: l.text, tone: l.tone || "neutral", field: l.field || "", kind: l.kind || "" }));
    const layout = cfg.layout === "inline" ? "inline" : "stacked";
    const anchor = anchorOf(cfg);
    const gap = gapOf(cfg);

    const name = String(tag.display || tag.handle || "");
    const nameWidth = nameWidthOf(name);
    const nameHeight = NAME_LINE_HEIGHT;
    const blockLines = layout === "inline" && lines.length
      ? [{ text: lines.map((l) => l.text).join(" · "), tone: lines[0].tone, field: lines[0].field, kind: "" }]
      : lines;
    const blockLineWidth = blockLineWidthOf(blockLines);
    const blockHeight = blockLines.length * BLOCK_LINE_HEIGHT;

    const px = clamp(roundPx((Number(tag.x) || 0) * host.width), 0, host.width);
    const py = clamp(roundPx((Number(tag.y) || 0) * host.height), 0, host.height);

    // The anchor places the name box around the detected point.
    let left;
    let top;
    if (anchor === "top" || anchor === "topLeft" || anchor === "topRight") {
      top = py - nameHeight - gap;
    } else if (anchor === "bottom" || anchor === "bottomLeft" || anchor === "bottomRight") {
      top = py + gap;
    } else {
      top = py - Math.round(nameHeight / 2);
    }
    if (anchor === "left" || anchor === "bottomLeft" || anchor === "topLeft") {
      left = px + gap;
    } else if (anchor === "right" || anchor === "bottomRight" || anchor === "topRight") {
      left = px - nameWidth - gap;
    } else {
      left = px;
    }

    // Clamp the name box inside the host.
    left = clamp(left, HOST_MARGIN_PX, Math.max(HOST_MARGIN_PX, host.width - HOST_MARGIN_PX - nameWidth));
    top = clamp(top, HOST_MARGIN_PX, Math.max(HOST_MARGIN_PX, host.height - HOST_MARGIN_PX - nameHeight));

    // The info block sits on the right of the name at gapPx distance; when
    // the right side would leave the host, it falls back to the left of
    // the name (still inside the host).
    let blockLeft = left + nameWidth + gap;
    if (blockLeft + blockLineWidth > host.width - HOST_MARGIN_PX) {
      blockLeft = left - gap - blockLineWidth;
    }
    blockLeft = clamp(blockLeft, HOST_MARGIN_PX, Math.max(HOST_MARGIN_PX, host.width - HOST_MARGIN_PX - blockLineWidth));
    const blockTop = clamp(top, HOST_MARGIN_PX, Math.max(HOST_MARGIN_PX, host.height - HOST_MARGIN_PX - blockHeight));

    return {
      left,
      top,
      lines: blockLines,
      anchor,
      layout,
      nameWidth,
      nameHeight,
      blockLeft,
      blockTop,
      blockLineWidth,
      blockLineHeight: BLOCK_LINE_HEIGHT,
      gap,
    };
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function tagHtml(name, placed, hostile, stanceMarker) {
    const info = placed.lines.length
      ? `<div class="hud-names-info" style="left:${placed.blockLeft - placed.left}px;top:${placed.blockTop - placed.top}px;max-width:${placed.blockLineWidth}px">`
        + placed.lines.map((l) => lineHtml(l)).join("")
        + `</div>`
      : "";
    // 0.1.138 (OPT-138-16): a hostile target keeps the red outline
    // (name-tags.css .is-hostile); the flag comes from the contact row.
    const cls = hostile ? `${NAME_TAG_CLASS} is-hostile` : NAME_TAG_CLASS;
    // Issue : the small stance marker (off by default, per type):
    // a small coloured dot next to the name from the observed plate
    // stance, reusing the overlay's existing tone colours.
    const marker = stanceMarker && STANCE_MARKER_CLASS[stanceMarker]
      ? `<span class="hud-names-stance ${STANCE_MARKER_CLASS[stanceMarker]}" aria-hidden="true"></span>`
      : "";
    return `<div class="${cls}" style="left:${placed.left}px;top:${placed.top}px">`
      + `<div class="hud-names-name">${escapeHtml(name)}</div>`
      + marker
      + info
      + `</div>`;
  }

  // REP-139-35: SC-native name-tag look for the community reputation lines.
  // Small and thin: the score keeps the info-line tone (green-ish good,
  // red-ish bad) with a small confidence marker beside it; the confidence
  // word itself renders as a short marker (Low/Med/High); conduct tags
  // carry their polarity tone; playstyle tags stay neutral and render as
  // compact chips. Below-quorum keeps the fixed placeholder text, neutral.
  const REP_CONFIDENCE_MARK = { low: "lo", medium: "med", high: "hi" };

  function repConfidenceKind(line) {
    // kind "repConfidence" carries the word; the marker derives from it.
    if (!line || line.kind !== "repConfidence") return "";
    const text = String(line.text || "");
    if (/^Low/i.test(text)) return "low";
    if (/^Medium/i.test(text)) return "medium";
    if (/^High/i.test(text)) return "high";
    return "";
  }

  function lineHtml(line) {
    const field = escapeHtml(line.field || "");
    const tone = escapeHtml(line.tone || "neutral");
    const text = String(line.text ?? "");
    if (line.kind === "repScore") {
      return `<div class="hud-names-line hud-names-rep-score" data-field="${field}" data-tone="${tone}">${escapeHtml(text)}</div>`;
    }
    if (line.kind === "repConfidence") {
      const level = repConfidenceKind(line);
      const mark = REP_CONFIDENCE_MARK[level] || "";
      return `<div class="hud-names-line hud-names-rep-confidence" data-field="${field}" data-tone="${tone}"${mark ? ` data-mark="${mark}"` : ""}>${escapeHtml(text)}</div>`;
    }
    if (line.kind === "repQuorum") {
      return `<div class="hud-names-line hud-names-rep-quorum" data-field="${field}" data-tone="${tone}">${escapeHtml(text)}</div>`;
    }
    if (line.kind === "conductTag" || line.kind === "playstyleTag") {
      return `<div class="hud-names-line hud-names-tag-chip hud-names-chip-${line.kind === "conductTag" ? "conduct" : "playstyle"}" data-field="${field}" data-tone="${tone}">${escapeHtml(text)}</div>`;
    }
    return `<div class="hud-names-line" data-field="${field}" data-tone="${tone}">${escapeHtml(text)}</div>`;
  }

  /**
 * render(stage, payload, config, host) draws the name tags into the
 * #hud-names layer inside stage. Returns the number of tags drawn.
 * payload is the hud:update payload ({ tags: [...] }); each tag may carry
 * .type (OPT-138-08 classifier) and .info (OPT-138-09 buildInfo lines).
 * config is the shared overlay-config model. Skip rules per the header.
 */
  function render(stage, payload, config, host) {
    if (!stage) return 0;
    let layer = stage.querySelector ? stage.querySelector("#hud-names") : null;
    if (!layer && typeof stage.ownerDocument !== "undefined" && stage.ownerDocument && stage.ownerDocument.createElement) {
      layer = stage.ownerDocument.createElement("div");
      layer.id = "hud-names";
      layer.className = "hud-names";
      if (typeof stage.appendChild === "function") stage.appendChild(layer);
    }
    if (!layer) return 0;
    const tags = (payload && Array.isArray(payload.tags)) ? payload.tags : [];
    const nr = config && config.nameReader && typeof config.nameReader === "object" ? config.nameReader : null;
    const enabled = nr ? nr.enabled !== false : false;
    const types = (nr && nr.types && typeof nr.types === "object") ? nr.types : {};
    const html = [];
    let drawn = 0;
    for (const tag of tags) {
      if (!tag || typeof tag !== "object") continue;
      if (tag.tag === false) continue;
      if (!enabled) continue;
      const typeId = typeof tag.type === "string" ? tag.type : "nearby";
      const cfg = types[typeId];
      if (!cfg || cfg.enabled === false) continue;
      const name = String(tag.display || tag.handle || "").trim();
      if (!name) continue;
      const placed = layoutTag({ tag, type: typeId, cfg, host, lines: Array.isArray(tag.info) ? tag.info : [] });
      // Issue : the stance marker is a per-type option, off by
      // default; it only draws when the tag carries a valid observed
      // stance (the reader's local lookup).
      const stanceMarker = cfg.stanceMarker === true && tag.plateStance && STANCE_MARKER_CLASS[tag.plateStance]
        ? tag.plateStance
        : null;
      html.push(tagHtml(name, placed, tag.hostile === true, stanceMarker));
      drawn += 1;
    }
    layer.innerHTML = html.join("");
    return drawn;
  }

  return {
    layoutTag,
    render,
    NAME_TAG_CLASS,
    STANCE_MARKER_CLASS,
    escapeHtml,
    repConfidenceKind,
  };
});
