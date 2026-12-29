// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Wire party-diff extras into the local Events view only.
 * Never upload, forward, or rewrite `via` to a Game.log party value.
 * Extra deps keys (forward, upload, uploader) are ignored.
 */

const NOTE_ONLY_KEYS = ["contactBook", "partyDiff", "noteNarrative"];

function notePartyDiff(deps, now) {
  const bag = deps && typeof deps === "object" ? deps : {};
  const contactBook = bag.contactBook;
  const partyDiff = bag.partyDiff;
  const noteNarrative = bag.noteNarrative;
  if (!contactBook || !partyDiff || typeof partyDiff.sync !== "function") return [];
  const extras = partyDiff.sync(contactBook, { now: Number(now) || Date.now() });
  if (!Array.isArray(extras) || !extras.length) return extras || [];
  const local = extras.map((ev) => ({
    ...(ev && typeof ev === "object" ? ev : {}),
    via: "party-diff",
  }));
  if (typeof noteNarrative === "function") noteNarrative(local);
  return local;
}

module.exports = { notePartyDiff, NOTE_ONLY_KEYS };
