// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * OPT-138-24 (ticket 1096): the "Factory default" confirm modal in Options.
 *
 * Builds the dialog content from the plan returned by factoryResetPlan():
 * exactly what will be deleted (only the items that exist, with plain labels
 * and sizes), exactly what is kept, and the typed confirmation that gates
 * the red "Erase and restart" button. The confirmation string must match
 * case-sensitively before the button enables.
 *
 * The modal markup lives in settings.html (role="dialog", aria-modal="true");
 * this module is the pure half: content building, the confirm gate and the
 * result mapping. The host page (settings.js) wires the open/close/keyboard
 * behaviour and calls factoryResetRun itself.
 *
 * No DOM and no IPC here: plain node can unit-test this file
 * (scripts/test_factory_default_modal.js).
 */

(function (root) {

// The exact string the user must type (case sensitive) before the wipe runs.
// Keep in sync with CONFIRM_STRING in src/main/factory-reset.js.
const CONFIRM_STRING = "FACTORY DEFAULT";

const RESTARTING_TEXT = "Restarting...";

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

/**
 * A human size for a byte count. 0 or junk -> "0 B". 1000-based steps;
 * the sizes are approximate anyway.
 */
function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1000) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = n;
  let unitIndex = -1;
  while (value >= 1000 && unitIndex < units.length - 1) {
    value /= 1000;
    unitIndex += 1;
  }
  const text = value >= 100 ? String(Math.round(value)) : String(Math.round(value * 10) / 10);
  return `${text} ${units[unitIndex]}`;
}

/**
 * The modal content for a plan ({ delete: [{rel,label,bytes,exists}], keep: [string] }).
 * Delete items with exists !== false are listed; missing items never appear.
 * Returns { heading, deleteNote, deleteItemsHtml, keepNote, keepItemsHtml,
 * afterNote, hasDeleteItems }.
 */
function buildModalContent(plan, fmt) {
  const format = typeof fmt === "function" ? fmt : formatBytes;
  const p = plan && typeof plan === "object" ? plan : {};
  const rows = Array.isArray(p.delete) ? p.delete : [];
  const listed = rows.filter((row) => row && row.exists !== false);
  const keep = (Array.isArray(p.keep) ? p.keep : []).map((text) => String(text == null ? "" : text));

  const deleteItemsHtml = listed
    .map((row) => {
      const label = escapeHtml(row.label || row.rel || "item");
      const size = escapeHtml(format(row.bytes));
      return `<li class="fd-item" data-fd-rel="${escapeHtml(row.rel || "")}"><span class="fd-label">${label}</span> <span class="fd-size">${size}</span></li>`;
    })
    .join("");
  const keepItemsHtml = keep
    .map((text) => `<li class="fd-item">${escapeHtml(text)}</li>`)
    .join("");

  return {
    heading: "Erase everything and restart?",
    deleteNote: "This will delete:",
    deleteItemsHtml,
    keepNote: "This will NOT change:",
    keepItemsHtml,
    afterNote: "After this the Overlay restarts, you will be signed out, and first-run defaults apply.",
    hasDeleteItems: listed.length > 0,
    deleteCount: listed.length,
    keepCount: keep.length,
  };
}

/** True only for the exact confirm string (case sensitive, no trimming). */
function confirmReady(text) {
  return String(text == null ? "" : text) === CONFIRM_STRING;
}

/**
 * Map a factoryResetRun result to what the modal shows.
 * - ok: the "Restarting..." text; nothing claims success before that.
 * - failure: the error message plus what was deleted before it failed.
 * Returns { ok, message, deleted }.
 */
function runResultView(result) {
  const r = result && typeof result === "object" ? result : {};
  const deleted = Array.isArray(r.deleted) ? r.deleted.map((rel) => String(rel)) : [];
  if (r.ok) {
    return { ok: true, message: RESTARTING_TEXT, deleted };
  }
  const error = String(r.error || "The erase did not complete.");
  const deletedNote = deleted.length ? ` Deleted before the error: ${deleted.join(", ")}.` : "";
  return { ok: false, message: error + deletedNote, deleted };
}

const api = {
  CONFIRM_STRING,
  RESTARTING_TEXT,
  escapeHtml,
  formatBytes,
  buildModalContent,
  confirmReady,
  runResultView,
};

if (typeof module === "object" && module.exports) module.exports = api;
if (root) root.FactoryDefaultModal = api;

})(typeof globalThis !== "undefined" ? globalThis : this);
