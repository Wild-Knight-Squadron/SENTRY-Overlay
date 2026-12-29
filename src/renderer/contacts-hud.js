// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// SPLIT-07L (): HUD list rendering split out of contacts.js (move-only).
// Loaded BEFORE contacts.js in the same classic-script global scope, so this
// file may contain only function declarations - no top-level statement may
// read a contacts.js binding ($, state, settings). Cross-file helpers called
// from here (formatCell, relativeTime, relSpan, escapeHtml, ContactModel,
// rowClassAndColor, playerAvatarHtml, playerOrgChip, playerTagChips,
// orgActivityChips, sourcesCellHtml, shipColumns, visibleRows, groupedHtml,
// isPreviewHud, displayMode, $) stay in contacts.js and resolve at call time.

function hudInitial(row) {
  const s = String(row.kind === "ship"
    ? (row.shipClass || row.display_name || row.entityId || "?")
    : (row.handle || "?"));
  const ch = s.trim().charAt(0);
  return escapeHtml(ch ? ch.toUpperCase() : "?");
}

function formatHudCell(col, row, now) {
  return formatCell(col, row, now, { empty: "" });
}

function hudListRow(row) {
  const { key, pinned, party, hostile, selected, assoc, color } = rowClassAndColor(row);
  const handleAttr = row.kind === "ship"
    ? escapeHtml(row.occupants && row.occupants[0] ? row.occupants[0] : row.display_name)
    : escapeHtml(row.handle);
  const name = escapeHtml(row.kind === "ship"
    ? (row.shipClass || row.display_name || row.entityId || "")
    : (row.handle || ""));
  const list = row.kind === "ship" ? state.settings.shipColumns : state.settings.contactsColumns;
  const kind = row.kind === "ship" ? "ship" : "player";
  const now = Date.now();
  const subCols = ContactModel.enabledColumns(list, kind).filter((col) => !col.always && col.id !== "main_org" && col.id !== "tags");
  const subParts = [];
  for (const col of subCols) {
    if (col.id === "last_seen" || col.id === "first_seen") {
      const ms = col.id === "last_seen" ? row.last_seen : row.first_seen;
      const text = relativeTime(ms, now);
      if (!text || text === "—") continue;
      subParts.push(relSpan(ms, now));
      continue;
    }
    // 0.1.120: the source tag is the "Sources" field, in the user's field order.
    if (col.id === "sources") { const chip = sourcesCellHtml(row); if (chip) subParts.push(chip); continue; }
    const text = formatHudCell(col, row, now);
    if (!text || text === "—") continue;
    subParts.push(escapeHtml(text));
  }
  const sub = subParts.join(" - ");
  const org = row.kind === "ship" ? "" : playerOrgChip(row);
  const tags = row.kind === "ship" ? "" : playerTagChips(row);
  const loc = escapeHtml(row.location || "");
  const occ = escapeHtml((row.occupants || []).join(", "));
  const av = row.kind === "ship" ? "" : playerAvatarHtml(row);
  let dotCls = "";
  if (row.hostile && row.party) dotCls = " is-split";
  else if (row.hostile) dotCls = " is-hostile";
  else if (row.party) dotCls = " is-on";
  return `<tr class="hud-contact-row${pinned}${party}${hostile}${selected}${assoc}" data-key="${escapeHtml(key)}" data-handle="${handleAttr}" data-entity="${escapeHtml(row.entityId || "")}" data-kind="${escapeHtml(row.kind || "player")}"${color}${row.provenance ? ` title="${escapeHtml(row.provenance)}"` : ""}>
    <td>
      <div class="hud-person${row.kind === "ship" ? " no-av" : ""}">
        ${av}
        <span class="hud-id"><span class="hud-name-line"><strong>${name}</strong>${tags}<span class="hud-org">${org}</span>${orgActivityChips(row)}</span><span class="hud-sub">${sub}</span></span>
        ${communityTileHtmlFor(row) ? `<span class="hud-extra hud-extra-comm">${communityTileHtmlFor(row)}</span>` : ""}
        <span class="hud-extra hud-extra-loc">${loc}</span>
        <span class="hud-extra hud-extra-occ">${occ}</span>
        <span class="hud-dot${dotCls}"></span>
      </div>
    </td>
  </tr>`;
}

function fillTable(kind, headId, bodyId, now, prebuiltRows) {
  const head = $(headId);
  const body = $(bodyId);
  if (!head || !body) return;
  const cols = kind === "ships" ? shipColumns() : ContactModel.enabledColumns(state.settings.contactsColumns);
  const rows = Array.isArray(prebuiltRows) ? prebuiltRows : visibleRows(now, kind);
  const preview = isPreviewHud();
  if (preview) {
    head.innerHTML = "";
    body.innerHTML = groupedHtml(kind, rows, 1, (row) => hudListRow(row));
    return;
  }
  head.innerHTML = `<tr>${cols.map((col) => {
    const mark = state.sortKey === col.id ? (state.sortDir === "asc" ? " ▲" : " ▼") : "";
    return `<th data-sort="${escapeHtml(col.id)}">${escapeHtml(col.label)}${mark}</th>`;
  }).join("")}</tr>`;
  body.innerHTML = groupedHtml(kind, rows, cols.length, (row) => {
    const { key, pinned, party, hostile, selected, assoc, color } = rowClassAndColor(row);
    const handleAttr = row.kind === "ship"
      ? escapeHtml(row.occupants && row.occupants[0] ? row.occupants[0] : row.display_name)
      : escapeHtml(row.handle);
    return `<tr class="${(pinned + party + hostile + selected + assoc).trim()}" data-key="${escapeHtml(key)}" data-handle="${handleAttr}" data-entity="${escapeHtml(row.entityId || "")}" data-kind="${escapeHtml(row.kind || "player")}"${color}${row.provenance ? ` title="${escapeHtml(row.provenance)}"` : ""}>${colCell(row, cols, now)}</tr>`;
  });
}

function paintHudCount(now) {
  const el = $("hud-count");
  if (!el) return;
  const ts = now || Date.now();
  const mode = displayMode();
  let n = 0;
  const both = ContactModel.bothPanesVisible(mode);
  if (mode !== "ships") n += visibleRows(ts, "players").length;
  if (both || mode === "ships") n += visibleRows(ts, "ships").length;
  el.textContent = String(Math.max(0, n)).padStart(3, "0");
}
