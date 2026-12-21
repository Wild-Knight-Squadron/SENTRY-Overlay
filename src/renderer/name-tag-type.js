// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.138 (OPT-138-08): classify one detected name tag into the
 * name-reader type whose settings apply to it.
 *
 * Pure module (no Electron): the renderer only needs to know which
 * configured type a detected name belongs to, so it can apply that
 * type's fields/anchor/layout/gapPx from the shared overlay-config model
 * (src/main/overlay-config.js nameReader.types).
 *
 * classifyTag(tag, ctx) -> "target" | "party" | "globalChat" | "nearby"
 * ctx.partyHandles is a Set of lower-cased handles (may be missing or
 * empty). Precedence, first match wins:
 * (a) tag.source === "target" or tag.targeted -> target
 * (b) handle in ctx.partyHandles, or tag.channel
 * === "PARTY" -> party
 * (c) tag.source === "chat-global" -> globalChat
 * (d) everything else (other chat channels, nameplate,
 * world) -> nearby
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.NameTagType = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // The four name-reader types; must equal the keys of
  // overlay-config.js DEFAULTS.nameReader.types (test asserts it).
  const TYPE_IDS = Object.freeze(["globalChat", "party", "target", "nearby"]);

  function partyHandlesOf(ctx) {
    const set = ctx && ctx.partyHandles;
    if (set && typeof set.has === "function") return set;
    return null;
  }

  function classifyTag(tag, ctx) {
    const t = tag || {};
    // (a) target: reticle/confirmed target reads.
    if (t.source === "target" || t.targeted === true) return "target";
    // (b) party: a known party handle, or a PARTY-channel chat line.
    const handle = String(t.handle || "").toLowerCase();
    const handles = partyHandlesOf(ctx);
    if (handle && handles && handles.has(handle)) return "party";
    if (t.channel === "PARTY") return "party";
    // (c) global chat lines.
    if (t.source === "chat-global") return "globalChat";
    // (d) everything else: other chat channels, nameplates, world reads.
    return "nearby";
  }

  return {
    TYPE_IDS,
    classifyTag,
  };
});