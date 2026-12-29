// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// ---- 0.1.113 Data & Privacy tab -------------------------------------------
// Moved out of settings.js (SPLIT-07E, ). settings.js is a classic
// top-level script and so is this file: same global scope, same names, same
// behavior. settings.html loads this file before settings.js. Ported onto the
// combined draft for with the block's current state (READER-1, ticket 1422
// debug-capture removals and the doubled-heading fix).
const DP_RETENTION_FALLBACK = {
  // 0.1.140 (READER-1, ticket 1422): debug_screenshots left with the reader
  // debug capture removal.
  telemetry_extra: "90 days.",
  debug_gamelog: "Deleted when a new Star Citizen minor version ships, never kept more than 180 days.",
  parser_samples: "Per-minor purge with a 180-day cap.",
  telemetry: "90 days.",
  client_logs: "Until the issue is resolved, never more than 365 days.",
  false_positives: "365 days.",
  geid_map: "1 hour after the pair was last updated.",
  geid_self: "1 hour after the last update.",
};
const DP_ATTRIBUTION_FALLBACK = {
  telemetry_extra: ["account", "ip_address", "overlay_version", "os_family"],
  debug_gamelog: ["account", "rsi_handle", "overlay_version", "shard"],
  parser_samples: ["account", "rsi_handle"],
  telemetry: ["account", "ip_address", "overlay_version", "os_family"],
  client_logs: ["account", "rsi_handle", "ip_address", "platform", "overlay_version"],
  false_positives: ["account", "rsi_handle", "overlay_version"],
  geid_map: ["account", "rsi_handle", "shard"],
  geid_self: ["account", "rsi_handle", "shard"],
};
let dpSummary = null;

function dpHelper() {
  return (typeof window !== "undefined" && window.SentryDataPrivacy) || null;
}

function dpEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

function dpTypeCard(type, title, what, setting, opts) {
  const o = opts || {};
  const card = dpEl("div", "dp-card");
  if (type) card.dataset.type = type;
  if (o.core) card.appendChild(dpEl("strong", "", title));
  if (setting) {
    const label = dpEl("label", "toggle");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.setting = setting;
    input.addEventListener("change", (event) => {
      const patch = {};
      patch[setting] = event.target.checked;
      persist(patch);
    });
    label.appendChild(input);
    label.appendChild(dpEl("span", "", o.toggleLabel || `${title} (off by default)`));
    card.appendChild(label);
  } else if (!o.core) {
    // : core cards already got their <strong> title above; never draw it twice.
    card.appendChild(dpEl("strong", "", title));
  }
  card.appendChild(dpEl("p", "hint", what));
  if (!type) return card; // explanation only (no server-side count)
  card.appendChild(dpEl("p", "hint dp-attr")).dataset.attr = type;
  card.appendChild(dpEl("p", "hint dp-retention")).dataset.retention = type;
  card.appendChild(dpEl("p", "hint dp-count")).dataset.count = type;
  const btn = dpEl("button", "ghost dp-delete", /^telemetry/.test(type) ? "Request erasure" : "Delete from SENTRY servers");
  btn.type = "button";
  btn.dataset.delete = type;
  card.appendChild(btn);
  card.appendChild(dpEl("p", "hint dp-status")).dataset.status = type;
  return card;
}

function renderDataPrivacy() {
  const h = dpHelper();
  if (!h || !$("panel-privacy")) return;
  const core = $("dp-core-cards");
  if (core && !core.childElementCount) {
    for (const item of h.CORE) {
      core.appendChild(dpTypeCard(item.type || "", item.title, item.text, item.setting || null,
        { core: true, toggleLabel: item.toggleLabel }));
    }
  }
  if ($("dp-geid-title")) $("dp-geid-title").textContent = h.GEID_TITLE;
  const geid = $("dp-geid-text");
  if (geid && !geid.childElementCount) for (const para of h.GEID_TEXT) geid.appendChild(dpEl("p", "hint", para));
  if ($("dp-optout-note")) $("dp-optout-note").textContent = h.OPT_OUT_NOTE;
  const cards = $("dp-debug-cards");
  if (cards && !cards.childElementCount) {
    for (const c of h.DEBUG_CARDS) {
      cards.appendChild(dpTypeCard(c.type, c.title, c.what, c.setting));
      for (const extra of c.extraTypes || []) {
        cards.appendChild(dpTypeCard(extra, "Unknown-line samples", "Sent only while Debug Game.log is on: samples of lines the parser could not classify, and how often each parser rule matched.", null));
      }
    }
  }
  document.querySelectorAll("#panel-privacy [data-delete]").forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = "1";
    btn.addEventListener("click", () => onDeleteMyData(btn.dataset.delete));
  });
  paintMyData();
}

function paintDataPrivacyToggles() {
  if (!state.settings) return;
  if ($("dp-geid")) $("dp-geid").checked = state.settings.geidMapEnabled === true;
  if ($("dp-archive")) $("dp-archive").checked = state.settings.archiveLogsEnabled === true;
  if ($("dp-archive-weeks")) $("dp-archive-weeks").value = String(state.settings.archiveLogsWeeks || 3);
  document.querySelectorAll("#panel-privacy input[data-setting]").forEach((input) => {
    const key = input.dataset.setting;
    if (key === "intelStreamEnabled") input.checked = Boolean(state.settings[key]);
    else input.checked = state.settings[key] === true;
    if (key === "intelStreamEnabled") {
      const card = input.closest(".dp-card");
      let hint = card && card.querySelector("[data-intel-account-status]");
      if (!hint && card) {
        hint = dpEl("p", "hint");
        hint.dataset.intelAccountStatus = "1";
        const label = input.closest("label");
        if (label && label.parentNode) label.parentNode.insertBefore(hint, label.nextSibling);
        else card.appendChild(hint);
      }
      const h = dpHelper();
      const msg = h && typeof h.accountCheckHint === "function" ? h.accountCheckHint(state.settings) : "";
      if (hint) {
        hint.textContent = msg;
        hint.hidden = !msg;
      }
    }
  });
}

function paintMyData() {
  const h = dpHelper();
  if (!h) return;
  const rows = h.byType(dpSummary);
  const types = Object.keys(DP_RETENTION_FALLBACK);
  for (const type of types) {
    const row = rows[type];
    const attr = document.querySelector(`#panel-privacy [data-attr="${type}"]`);
    if (attr) attr.textContent = h.attributionText((row && row.attribution) || DP_ATTRIBUTION_FALLBACK[type]);
    const ret = document.querySelector(`#panel-privacy [data-retention="${type}"]`);
    if (ret) ret.textContent = `Kept: ${(row && row.retention) || DP_RETENTION_FALLBACK[type]}`;
    const count = document.querySelector(`#panel-privacy [data-count="${type}"]`);
    if (count) count.textContent = !state.signedIn ? "Sign in with NAVCOM-ID to see what you have on our servers." : (row ? h.countText(row) : "Loading…");
    const btn = document.querySelector(`#panel-privacy [data-delete="${type}"]`);
    if (btn && btn.dataset.busy !== "1") {
      const pending = row && row.counts && row.counts.erasure_requested_at;
      btn.disabled = !state.signedIn || !row || (!/^telemetry/.test(type) && h.isEmpty(row)) || Boolean(pending);
    }
  }
  paintDataPrivacyToggles();
}

// 0.1.116: one summary call at a time (it already returns every type and both geid
// settings); repeated clicks while it is in flight reuse it instead of sending more.
let dpRefreshInFlight = null;
function refreshMyData() {
  if (dpRefreshInFlight) return dpRefreshInFlight;
  dpRefreshInFlight = refreshMyDataOnce().finally(() => { dpRefreshInFlight = null; });
  return dpRefreshInFlight;
}

async function refreshMyDataOnce() {
  renderDataPrivacy();
  const h = dpHelper();
  const status = $("dp-status");
  const api = window.SentryApi;
  if (!state.signedIn || !api || typeof api.myDataSummary !== "function") {
    dpSummary = null;
    paintMyData();
    return;
  }
  try {
    dpSummary = await api.myDataSummary();
    if (status) status.textContent = "";
  } catch (err) {
    if (status) status.textContent = h ? h.errorMessage(err) : "Could not load counts.";
  }
  paintMyData();
}

async function onDeleteMyData(type) {
  const h = dpHelper();
  const api = window.SentryApi;
  const status = document.querySelector(`#panel-privacy [data-status="${type}"]`);
  const btn = document.querySelector(`#panel-privacy [data-delete="${type}"]`);
  if (!h || !api || typeof api.myDataDelete !== "function") return;
  const row = h.byType(dpSummary)[type] || { type, label: type, units: [], counts: {} };
  if (!window.confirm(h.confirmMessage(row))) return;
  if (btn) { btn.dataset.busy = "1"; btn.disabled = true; }
  if (status) status.textContent = "Deleting…";
  try {
    const result = await api.myDataDelete(type);
    if (status) status.textContent = h.resultMessage(result);
  } catch (err) {
    if (status) status.textContent = h.errorMessage(err);
  } finally {
    if (btn) delete btn.dataset.busy;
  }
  await refreshMyData();
}

function bindDataPrivacy() {
  renderDataPrivacy();
  if ($("dp-geid")) $("dp-geid").addEventListener("change", (event) => persist({ geidMapEnabled: event.target.checked }));
  if ($("dp-archive")) $("dp-archive").addEventListener("change", (event) => persist({ archiveLogsEnabled: event.target.checked }));
  if ($("dp-archive-weeks")) $("dp-archive-weeks").addEventListener("change", (event) => {
    const n = Math.max(1, Math.min(12, Math.round(Number(event.target.value) || 3)));
    event.target.value = String(n);
    persist({ archiveLogsWeeks: n });
  });
  if ($("dp-refresh")) $("dp-refresh").addEventListener("click", () => refreshMyData());
}
