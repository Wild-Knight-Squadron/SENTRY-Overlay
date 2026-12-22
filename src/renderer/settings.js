// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const $ = (id) => document.getElementById(id);
const native = window.sentryOverlay || null;
const PRESETS = {
  compact: { density: "compact" },
  standard: { density: "standard" },
  wide: { density: "wide" },
};
const bus = typeof BroadcastChannel === "function"
  ? new BroadcastChannel("sentry-overlay-settings")
  : null;

const state = {
  settings: {
    opacity: 0.92,
    width: 400,
    height: 640,
    density: "standard",
    alwaysOnTop: false,
    searchCitizensOnly: true,
    collapseResultsOnSelect: false,
    shrinkResultsToFit: false,
    showPendingResults: false,
    scannerEnabled: false,
    captureSourceId: "",
    captureSourceName: "",
    tagPlacement: "below",
    muteUpdateNotifications: false,
    autoApplyUpdates: true,
    updateChannel: "stable",
    citizenBriefFields: BriefFields.defaults("citizen"),
    orgBriefFields: BriefFields.defaults("organization"),
    contactsFalloffMs: ContactModel.DEFAULT_FALLOFF_MS,
    contactsAutoOpen: true,
    hudEnabled: false,
    hudEditorHotkey: "CommandOrControl+Shift+S",
    hudFeedTtlMs: 3 * 60 * 1000,
  },
  lastUpdate: null,
  signedIn: false,
  readerAllowed: false,
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[ch]);
}

async function persist(patch) {
  if (native) {
    const status = globalThis.SentryOptions?.saveStatus;
    const before = state.settings;
    status?.("start");
    try {
      const result = await native.setSettings(patch);
      if (state.settings === before) state.settings = result;
      status?.("done");
    } catch (error) {
      if (!status) throw error;
      status("failed");
      state.settings = await native.getSettings().catch(() => before);
      applyForm();
      if ("gameTelemetryInstallPath" in patch) throw error;
    }
  } else {
    if (patch.contactWorkspace) {
      patch = { ...patch, contactWorkspace: ContactViews.applyPatch(state.settings.contactWorkspace, patch.contactWorkspace) };
    }
    Object.assign(state.settings, patch);
    applyForm();
    if (bus) bus.postMessage({ type: "settings", settings: { ...state.settings } });
  }
  return state.settings;
}

function hudAttachOk() {
  if (state.settings && state.settings.hudAttachSupported === false) return false;
  if (native && native.hudAttachSupported === false) return false;
  return true;
}

function hudOverlayOk() {
  if (state.settings && state.settings.hudOverlaySupported === false) return false;
  if (native && native.hudOverlaySupported === false) return false;
  // Overlay itself works on Windows and Linux; attach may still be Windows-only.
  if (state.settings && Object.prototype.hasOwnProperty.call(state.settings, "hudOverlaySupported")) {
    return Boolean(state.settings.hudOverlaySupported);
  }
  return true;
}

function updateApplyOk() {
  if (state.settings && state.settings.updateApplySupported === false) return false;
  if (native && native.updateApplySupported === false) return false;
  return true;
}

function paintHudAvailability() {
  const overlayOk = hudOverlayOk();
  const attachOk = hudAttachOk();
  const box = $("hud-enabled");
  const note = $("hud-platform-note");
  if (box) {
    box.disabled = !overlayOk;
    box.checked = Boolean(overlayOk && state.settings.hudEnabled);
  }
  if (note) {
    // 0.1.138 (ticket 1040): the Linux session report says what the overlay
    // can do on this session (XWayland/X11 follow vs Wayland session, attach
    // vs monitor fallback). Windows: the report is empty and the notes below
    // stand unchanged. The report never hides the ticket 1003 note: when
    // window detection is unavailable the report names the monitor it paints
    // over, and the detection-unavailable note below still shows when the
    // report is empty.
    const report = state.settings.hudSessionReport;
    if (overlayOk && report) {
      note.hidden = false;
      note.textContent = report;
      if (state.settings.hudDetectionUnavailable) {
        // Ticket 1003: keep the explicit "tracking is not available" wording
        // next to the report when detection is unavailable on this session.
        note.textContent = report + " Window tracking is not available on this session; "
          + "the overlay paints over " + fallbackMonitorLabel(state.settings) + ".";
      }
      return;
    }
    // Show the Linux fallback note when attach is unavailable but the overlay itself works.
    const showNote = overlayOk && !attachOk;
    note.hidden = !showNote && overlayOk;
    if (!overlayOk || showNote) {
      note.hidden = false;
      if (state.settings.hudAttachHint) note.textContent = state.settings.hudAttachHint;
      // 0.1.137 (ticket 1003): when detection is unavailable, name the monitor
      // the overlay falls back to so the user is not left guessing.
      if (state.settings.hudDetectionUnavailable) {
        note.textContent = "Window tracking is not available on this session. The overlay paints over "
          + fallbackMonitorLabel(state.settings) + " until X11 window detection works (wmctrl, xprop or xdotool on X11/XWayland).";
      }
    }
  }
}

/* 0.1.137 (ticket 1003): human label for the fallback monitor (pure). */
function fallbackMonitorLabel(settings) {
  const fb = settings && settings.hudFallbackMonitor;
  if (fb && fb.width && fb.height) {
    return "the primary monitor (" + Math.round(fb.width) + "x" + Math.round(fb.height) + ")";
  }
  return "the primary monitor";
}

/* 0.1.126 merged selects (pure; unit-tested via module.exports). */
function afterOpenOf(s) {
  if (s && s.collapseResultsOnSelect) return "close";
  if (s && s.shrinkResultsToFit) return "shrink";
  return "keep";
}
function afterOpenPatch(v) {
  return { collapseResultsOnSelect: v === "close", shrinkResultsToFit: v === "shrink" };
}
function updatesModeOf(s, applyOk) {
  if (applyOk !== false && s && s.autoApplyUpdates !== false) return "auto";
  return s && s.muteUpdateNotifications ? "quiet" : "ask";
}
function updatesModePatch(v) {
  return { autoApplyUpdates: v === "auto", muteUpdateNotifications: v === "quiet" };
}
/* Update channel (pure; unit-tested via module.exports). */
function updateChannelOf(s) {
  return s && s.updateChannel === "testing" ? "testing" : "stable";
}

/* Release picker (pure label/format helpers; unit-tested via
 * module.exports at the bottom of this file). */
const RELEASE_FOLLOW_LABEL = "Follow channel (latest)";
// Last good picker list (array with stale/error props from update:list-releases).
let releasePickerList = [];
let releasePickerBusy = false;

// Development release warning: shown whenever the development release
// channel (stored as "testing" for backward compatibility) is selected.
function renderDevReleaseWarning(channel) {
  const warn = $("dev-release-warning");
  if (warn) warn.hidden = channel !== "testing";
}

function releaseChoiceTag(choice) {
  return String((choice && choice.tag) || "");
}

function releaseChoiceLabel(choice) {
  const tag = releaseChoiceTag(choice);
  if (!tag) return "";
  const channel = choice && choice.channel === "testing" ? "testing" : "stable";
  let when = "";
  const published = String((choice && choice.publishedAt) || "");
  if (/^\d{4}-\d{2}-\d{2}/.test(published)) {
    const d = new Date(published);
    if (!Number.isNaN(d.getTime())) {
      when = `, ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
    }
  }
  const v = tag.replace(/^v/i, "");
  const channelLabel = channel === "testing" ? "development release" : channel;
  return `v${v} (${channelLabel}${when})`;
}

function releaseOptionsHtml(choices, selectedTag) {
  const rows = [`<option value="">${escapeHtml(RELEASE_FOLLOW_LABEL)}</option>`];
  for (const c of Array.isArray(choices) ? choices : []) {
    const tag = releaseChoiceTag(c);
    if (!tag) continue;
    rows.push(`<option value="${escapeHtml(tag)}"${tag === selectedTag ? " selected" : ""}>${escapeHtml(releaseChoiceLabel(c))}</option>`);
  }
  return rows.join("");
}

function releaseActionNote(installType) {
  const t = String(installType || "");
  if (t === "deb" || t === "rpm" || t === "aur") {
    return "This install updates with your package manager; picking a release shows the version your package manager should provide.";
  }
  if (t === "tarball") {
    return "This tarball install does not self-update; picking a release shows the download link for that version.";
  }
  return "";
}

/* refresh the release list (Refresh list button and init). */
async function refreshReleaseList(refresh) {
  if (releasePickerBusy) return;
  const select = $("update-release");
  const loading = $("update-release-loading");
  const error = $("update-release-error");
  if (!native || !native.listReleases) {
    if (select) select.innerHTML = `<option value="">${escapeHtml(RELEASE_FOLLOW_LABEL)}</option>`;
    if (error) {
      error.hidden = false;
      error.textContent = "The release list is only available in the Overlay app.";
    }
    return;
  }
  releasePickerBusy = true;
  if (loading) loading.hidden = false;
  try {
    const list = await native.listReleases({ refresh: refresh === true });
    if (Array.isArray(list)) {
      releasePickerList = list;
      releasePickerList.stale = Boolean(list.stale);
      releasePickerList.error = String(list.error || "");
    }
  } catch {
    releasePickerList.error = "fetch failed";
  }
  releasePickerBusy = false;
  if (loading) loading.hidden = true;
  if (error) {
    error.hidden = !releasePickerList.error;
    error.textContent = "Could not reach GitHub. Showing the last list.";
  }
  applyForm();
  paintReleaseActionNote();
}

/* Action text under the picker: what installing a picked release means on
 * installs that cannot self-install (deb/rpm/AUR package manager, tarball
 * download link). */
function paintReleaseActionNote() {
  const note = $("update-release-action");
  if (!note) return;
  const installType = (state.settings && state.settings.installType)
    || (state.lastUpdate && state.lastUpdate.installType)
    || (native && native.installType)
    || "";
  note.textContent = releaseActionNote(installType);
}

function paintUpdateAvailability() {
  const supported = updateApplyOk();
  const note = $("update-platform-note");
  const autoOpt = document.querySelector('#updates-mode option[value="auto"]');
  if (autoOpt) autoOpt.disabled = !supported;
  if (note) {
    const installType = (state.lastUpdate && state.lastUpdate.installType)
      || (state.settings && state.settings.installType)
      || (native && native.installType)
      || "";
    if (supported) {
      note.hidden = true;
    } else {
      note.hidden = false;
      if (installType === "deb") {
        note.textContent = "This Debian/Ubuntu install updates with your package manager: sudo apt update && sudo apt upgrade sentry-overlay";
      } else if (installType === "rpm") {
        note.textContent = "This RPM install updates with your package manager: sudo dnf upgrade sentry-overlay (or sudo zypper up sentry-overlay)";
      } else if (installType === "aur") {
        note.textContent = "This AUR install updates with your package manager: paru -Syu sentry-overlay-bin / yay -Syu sentry-overlay-bin";
      } else if (installType === "tarball") {
        note.textContent = "This tarball install does not self-update. Download a new build from the Overlay page when a version is published.";
      } else {
        note.textContent = "This Linux build does not auto-install the Windows zip. AppImage self-updates; deb/rpm/AUR use the package manager; tarball shows a download link.";
      }
    }
  }
}

const TAB_ALIASES = { display: "appearance", overlay: "windows", reader: "inputs", columns: "table" };
function showTab(rawName) {
  const requested = TAB_ALIASES[rawName] || rawName;
  const options = globalThis.SentryOptions;
  const name = options && !$("tab-" + requested) ? "appearance" : requested;
  document.querySelectorAll(".settings-tabs [role='tab']").forEach((btn) => {
    btn.setAttribute("aria-selected", btn.dataset.tab === name ? "true" : "false");
  });
  document.querySelectorAll(".settings-panel").forEach((panel) => {
    panel.hidden = panel.dataset.panel !== name;
  });
  options?.select(name);
  if (name === "inputs") maybeListCaptureSourcesForReader();
  if (name === "privacy") refreshMyData();
  if (name === "about") renderAbout();
  // 0.1.138 (ticket 1085): opening the Overlay Configuration tab mounts the
  // shared panel (exactly once) and refreshes the status line and the
  // config-mode switch. Nothing is unmounted on tab changes and opening the
  // tab never writes settings.
  if (name === "overlayconfig") ensureOverlayConfigTab();
  fitWindow();
}

function renderFieldList(kind, hostId) {
  const host = $(hostId);
  if (!host) return;
  const key = kind === "organization" ? "orgBriefFields" : "citizenBriefFields";
  const rows = BriefFields.labeled(kind, state.settings[key]);
  host.innerHTML = rows.map((row, index) => `
    <div class="field-row" data-kind="${kind}" data-index="${index}">
      <label>
        <input type="checkbox" data-toggle="${escapeHtml(row.id)}" ${row.enabled ? "checked" : ""}>
        <span>${escapeHtml(row.label)}</span>
      </label>
      <div class="field-move">
        <button type="button" data-move="-1" ${index === 0 ? "disabled" : ""} title="Move up">↑</button>
        <button type="button" data-move="1" ${index === rows.length - 1 ? "disabled" : ""} title="Move down">↓</button>
      </div>
    </div>
  `).join("");
}

function renderBriefLists() {
  renderFieldList("citizen", "citizen-fields");
  renderFieldList("organization", "org-fields");
}

async function changeFields(kind, mutator) {
  const key = kind === "organization" ? "orgBriefFields" : "citizenBriefFields";
  const next = mutator(BriefFields.normalize(kind, state.settings[key]));
  await persist({ [key]: BriefFields.normalize(kind, next) });
  renderBriefLists();
}

function isLinuxPlatform() {
  return Boolean(native && native.platform === "linux");
}

function shouldRefreshSourcesOnInit() {
  // Linux xdg-desktop-portal/PipeWire prompts for window share on
  // desktopCapturer.getSources. Settings init only needs Account/login;
  // the name reader is off at boot, so skip the portal until the user
  // opens capture UI (source dropdown or Enable name reader).
  return !isLinuxPlatform();
}

let captureSourcesListed = false;
let captureSourcesPending = null;

function paintLinuxSourcePlaceholder() {
  const select = $("source");
  if (!select) return;
  const savedId = state.settings.captureSourceId || "";
  const savedName = state.settings.captureSourceName || "";
  const label = savedName
    ? `${savedName} — click to list windows`
    : "Click to list windows (may ask to share a window)";
  select.innerHTML = `<option value="${escapeHtml(savedId)}">${escapeHtml(label)}</option>`;
}

function requestCaptureSources() {
  if (captureSourcesListed) return;
  refreshSources().catch(() => {});
}

function maybeListCaptureSourcesForReader() {
  if (captureSourcesListed || !isLinuxPlatform()) return;
  if (!state.settings.scannerEnabled) return;
  requestCaptureSources();
}

async function refreshSources(opts) {
  const select = $("source");
  if (!select) return;
  if (!native) {
    select.innerHTML = `<option value="">Desktop capture requires the Windows app</option>`;
    return;
  }
  if (captureSourcesPending) return captureSourcesPending;
  captureSourcesPending = (async () => {
    try {
      const repick = Boolean(opts && opts.repick);
      const sources = await native.listSources({ repick });
      captureSourcesListed = true;
      if (!sources.length && isLinuxPlatform()) {
        // Portal dialog cancelled or returned nothing: say so, offer a re-pick.
        select.innerHTML = `<option value="">No window shared — click “Pick window again”</option>`;
        return;
      }
      const preferred = sources.find((s) => /star\s*citizen/i.test(s.name)) || sources[0];
      select.innerHTML = sources.map((s) =>
        `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`,
      ).join("") || `<option value="">No windows found</option>`;
      const byId = state.settings.captureSourceId && sources.some((s) => s.id === state.settings.captureSourceId);
      const byName = state.settings.captureSourceName
        && sources.find((s) => String(s.name || "").toLowerCase() === String(state.settings.captureSourceName).toLowerCase());
      const chosen = byId
        ? state.settings.captureSourceId
        : ((byName && byName.id) || (preferred && preferred.id) || "");
      select.value = chosen;
      const label = (select.selectedOptions[0] && select.selectedOptions[0].textContent) || "";
      if (chosen !== state.settings.captureSourceId || label !== state.settings.captureSourceName) {
        await persist({ captureSourceId: chosen, captureSourceName: label });
      }
    } catch (err) {
      if (isLinuxPlatform()) {
        console.warn("[capture] listSources failed", err);
        paintLinuxSourcePlaceholder();
        return;
      }
      throw err;
    }
  })().finally(() => {
    captureSourcesPending = null;
  });
  return captureSourcesPending;
}

function applyForm() {
  window.SentryOptions?.paint(state.settings);
  $("opacity").value = Math.round(state.settings.opacity * 100);
  $("opacity-val").textContent = `${Math.round(state.settings.opacity * 100)}%`;
  $("search-citizens-only").checked = state.settings.searchCitizensOnly !== false;
  if ($("after-open")) $("after-open").value = afterOpenOf(state.settings);
  // reflect the persisted engine choice (0.1.138: default IRIS).
  if ($("name-reader-engine")) {
    $("name-reader-engine").value = state.settings.nameReaderEngine === "tesseract" ? "tesseract" : "iris";
  }
  paintReaderPreview();
  if ($("always-on-top")) $("always-on-top").checked = state.settings.alwaysOnTop === true;
  if ($("hud-enabled")) $("hud-enabled").checked = Boolean(hudOverlayOk() && state.settings.hudEnabled);
  paintHudAvailability();
  paintUpdateAvailability();
  if ($("hud-editor-hotkey") && document.activeElement !== $("hud-editor-hotkey")) $("hud-editor-hotkey").value = state.settings.hudEditorHotkey || "CommandOrControl+Shift+S";
  if ($("open-at-login")) $("open-at-login").checked = Boolean(state.settings.openAtLogin);
  if ($("game-log-enabled")) $("game-log-enabled").checked = Boolean(state.settings.gameLogEnabled);
  if ($("game-log-path") && document.activeElement !== $("game-log-path")) $("game-log-path").value = state.settings.gameLogPath || "";
  if ($("game-log-debug-forward")) $("game-log-debug-forward").checked = state.settings.gameLogDebugForward === true;
  if ($("game-telemetry-enabled")) $("game-telemetry-enabled").checked = state.settings.gameTelemetryEnabled === true;
  paintTelemetrySource();
  paintTelemetryWarnings();
  // 0.1.138 (ticket 1038): dev-only same-session diagnostic; block stays
  // hidden unless the dev setting is explicitly on (defaults off).
  const devSessionOn = state.settings.telemetrySessionCheck === true;
  if ($("telemetry-session-check-block")) $("telemetry-session-check-block").hidden = !devSessionOn;
  if ($("telemetry-session-check")) $("telemetry-session-check").checked = devSessionOn;
  paintDebugLogsDelete();
  if ($("party-filter")) $("party-filter").value = window.SentryQuickBar ? SentryQuickBar.partyFilterOf(state.settings) : (state.settings.partyOnlyContacts ? "only" : state.settings.hidePartyContacts ? "hide" : "all");
  if ($("color-by-reputation")) $("color-by-reputation").checked = Boolean(state.settings.colorByReputation);
  if ($("stow-removes-ships")) {
    $("stow-removes-ships").checked = Boolean(
      state.settings.hideStowedShips != null
        ? state.settings.hideStowedShips
        : state.settings.stowRemovesShips,
    );
  }
  if ($("contacts-layout-overlay")) {
    $("contacts-layout-overlay").value = ContactModel.contactsDisplayModeOverlayOf(state.settings);
  }
  if ($("contacts-layout-classic")) {
    $("contacts-layout-classic").value = ContactModel.contactsDisplayModeClassicOf(state.settings);
  }
  if ($("drawer-side")) {
    const side = ["left", "right", "bottom"].includes(state.settings.drawerSide)
      ? state.settings.drawerSide
      : "right";
    $("drawer-side").value = side;
  }
  paintDataPrivacyToggles();
  if ($("reduce-animation")) $("reduce-animation").checked = state.settings.reduceAnimation === true;
  if ($("show-org-activities")) $("show-org-activities").checked = state.settings.showOrgActivities === true;
  if ($("show-org-group-avatars")) $("show-org-group-avatars").checked = state.settings.showOrgGroupAvatars !== false;
  if ($("event-log-time-mode")) {
    $("event-log-time-mode").value = state.settings.eventLogTimeMode === "exact" ? "exact" : "relative";
  }
  const sharedOrigins = state.settings.sharedOriginContacts || {};
  document.querySelectorAll("input[data-shared-origin]").forEach((el) => { el.checked = sharedOrigins[el.dataset.sharedOrigin] !== false; });
  if ($("auto-open-targeted")) $("auto-open-targeted").checked = state.settings.autoOpenTargeted !== false;
  if ($("contacts-scale")) {
    const pct = Math.round((Number(state.settings.contactsTextScale) || 1) * 100);
    $("contacts-scale").value = pct;
    if ($("contacts-scale-val")) $("contacts-scale-val").textContent = `${pct}%`;
  }
  if ($("updates-mode")) $("updates-mode").value = updatesModeOf(state.settings, updateApplyOk());
  if ($("update-channel")) $("update-channel").value = updateChannelOf(state.settings);
  renderDevReleaseWarning(updateChannelOf(state.settings));
  if ($("update-release")) {
    const targetTag = state.settings && state.settings.updateTarget && state.settings.updateTarget.tag
      ? String(state.settings.updateTarget.tag)
      : "";
    // Keep a pinned tag that is no longer listed visible as selected so the
    // user can see and clear the pin instead of silently snapping back.
    const rows = [`<option value="">${escapeHtml(RELEASE_FOLLOW_LABEL)}</option>`];
    for (const c of releasePickerList) {
      const tag = releaseChoiceTag(c);
      if (!tag) continue;
      rows.push(`<option value="${escapeHtml(tag)}"${tag === targetTag ? " selected" : ""}>${escapeHtml(releaseChoiceLabel(c))}</option>`);
    }
    if (targetTag && !releasePickerList.some((c) => releaseChoiceTag(c) === targetTag)) {
      const label = `v${targetTag.replace(/^v/i, "")} (pinned, not listed)`;
      rows.push(`<option value="${escapeHtml(targetTag)}" selected>${escapeHtml(label)}</option>`);
    }
    $("update-release").innerHTML = rows.join("");
    $("update-release").value = targetTag;
  }
  if (window.SentryPreviewHud) window.SentryPreviewHud.apply(state.settings);
  if ($("contacts-auto-open")) {
    $("contacts-auto-open").checked = state.settings.contactsAutoOpen !== false;
  }
  if ($("contacts-falloff")) {
    const current = ContactModel.clampFalloff(state.settings.contactsFalloffMs);
    $("contacts-falloff").innerHTML = ContactModel.FALLOFF.map((item) =>
      `<option value="${item.id}" ${item.id === current ? "selected" : ""}>${escapeHtml(item.label)}</option>`,
    ).join("");
  }
  renderBriefLists();
  renderContactColumns();
  renderShipColumns();
}

function renderContactColumns() {
  const host = $("contact-columns");
  if (!host || typeof ContactModel === "undefined") return;
  const rows = ContactModel.labeled
    ? ContactModel.labeled(state.settings.contactsColumns)
    : ContactModel.normalize(state.settings.contactsColumns).map((item) => {
      const col = ContactModel.COLUMNS.find((c) => c.id === item.id);
      return { ...item, label: col ? col.label : item.id };
    });
  host.innerHTML = rows.map((row, index) => `
    <div class="field-row" data-index="${index}">
      <label>
        <input type="checkbox" data-toggle="${escapeHtml(row.id)}" ${row.enabled ? "checked" : ""} ${row.always ? "disabled" : ""}>
        <span>${escapeHtml(row.label || row.id)}</span>
      </label>
      <div class="field-move">
        <button type="button" data-move="-1" ${index === 0 ? "disabled" : ""} title="Move up">↑</button>
        <button type="button" data-move="1" ${index === rows.length - 1 ? "disabled" : ""} title="Move down">↓</button>
      </div>
    </div>
  `).join("");
}

function onContactColumnClick(event) {
  const move = event.target.closest("[data-move]");
  if (!move) return;
  const row = event.target.closest(".field-row");
  const index = Number(row.dataset.index);
  const next = ContactModel.move(state.settings.contactsColumns, index, Number(move.dataset.move));
  persist({ contactsColumns: next }).then(renderContactColumns);
}

function onContactColumnToggle(event) {
  const box = event.target.closest("[data-toggle]");
  if (!box) return;
  const id = box.getAttribute("data-toggle");
  const next = ContactModel.normalize(state.settings.contactsColumns).map((item) => (
    item.id === id ? { ...item, enabled: box.checked } : item
  ));
  persist({ contactsColumns: next }).then(renderContactColumns);
}

function renderShipColumns() {
  const host = $("ship-columns");
  if (!host || typeof ContactModel === "undefined") return;
  const rows = ContactModel.labeled(state.settings.shipColumns, "ship");
  host.innerHTML = rows.map((row, index) => `
    <div class="field-row" data-index="${index}">
      <label>
        <input type="checkbox" data-toggle="${escapeHtml(row.id)}" ${row.enabled ? "checked" : ""} ${row.always ? "disabled" : ""}>
        <span>${escapeHtml(row.label || row.id)}</span>
      </label>
      <div class="field-move">
        <button type="button" data-move="-1" ${index === 0 ? "disabled" : ""} title="Move up">↑</button>
        <button type="button" data-move="1" ${index === rows.length - 1 ? "disabled" : ""} title="Move down">↓</button>
      </div>
    </div>
  `).join("");
}

function onShipColumnClick(event) {
  const move = event.target.closest("[data-move]");
  if (!move) return;
  const row = event.target.closest(".field-row");
  const index = Number(row.dataset.index);
  const next = ContactModel.move(state.settings.shipColumns, index, Number(move.dataset.move), "ship");
  persist({ shipColumns: next }).then(renderShipColumns);
}

function onShipColumnToggle(event) {
  const box = event.target.closest("[data-toggle]");
  if (!box) return;
  const id = box.getAttribute("data-toggle");
  const next = ContactModel.normalize(state.settings.shipColumns, "ship").map((item) => (
    item.id === id ? { ...item, enabled: box.checked } : item
  ));
  persist({ shipColumns: next }).then(renderShipColumns);
}

function renderUpdate(update) {
  state.lastUpdate = update || state.lastUpdate;
  const now = $("update-now");
  const current = state.lastUpdate || {};
  paintUpdateAvailability();
  if (!now) return;
  if (current.error) {
    now.textContent = current.error;
    return;
  }
  if (current.verifying) {
    now.textContent = `Verifying ${current.available && current.available.version ? current.available.version : "update"}… UI stays responsive while the zip hash is checked.`;
    return;
  }
  if (current.downloading || (current.available && current.progress > 0 && !current.downloaded)) {
    now.textContent = `Downloading ${current.available.version}… ${Math.round((current.progress || 0) * 100)}%`;
    return;
  }
  if (current.downloaded && current.available && current.applySupported !== false) {
    now.textContent = `Version ${current.available.version} is ready. Use Install and restart on the overlay.`;
    return;
  }
  if (current.available) {
    if (current.available.downgrade) {
      now.textContent = current.available.notice
        || `Version ${current.available.version} is lower than your installed build. Confirm the downgrade on the overlay banner before it installs.`;
      return;
    }
    now.textContent = current.available.notice
      || `Version ${current.available.version} is published.`;
    return;
  }
  if (now.dataset.flash) return;
  now.textContent = `This build is ${current.current || "unknown"}.`;
}

function paintReaderPreview() {
  const soon = $("reader-coming-soon");
  const controls = $("reader-controls");
  const allowed = Boolean(state.readerAllowed);
  if (soon) soon.hidden = allowed;
  if (controls) controls.hidden = !allowed;
  if ($("scanner")) {
    $("scanner").disabled = !allowed;
    $("scanner").checked = allowed && Boolean(state.settings.scannerEnabled);
  }
  if ($("reader-signin")) $("reader-signin").hidden = state.signedIn;
  if (soon) soon.textContent = state.signedIn
    ? "The name reader is unavailable for this account."
    : "Sign in with NAVCOM-ID to use the name reader.";
}

async function syncNavcom() {
  const btn = $("btn-navcom");
  const hint = $("navcom-hint");
  if (native) {
    const status = await native.navcomStatus();
    state.signedIn = Boolean(status && status.signedIn);
    if (hint) hint.textContent = status && status.reason ? status.reason : "";
    if (window.SentryApi && SentryApi.setSignedIn) {
      window.SentryApi.setSignedIn(state.signedIn);
    }
  } else {
    state.signedIn = false;
    if (hint) hint.textContent = "Browser preview uses the website Log in control. The Windows app signs in here.";
  }
  if (btn) {
    btn.disabled = false;
    btn.textContent = state.signedIn ? "Sign out of NAVCOM-ID" : "Sign in with NAVCOM-ID";
  }
  // The background reader already knows whether this account may use it:
  // show the Reader options at once instead of after a slow /me round-trip.
  let hostAllowed = false;
  if (native && native.readerHostState) {
    try { hostAllowed = Boolean((await native.readerHostState()).allowed); } catch { hostAllowed = false; }
  }
  state.readerAllowed = hostAllowed && state.signedIn;
  if (state.readerAllowed) paintReaderPreview();
  if (!state.readerAllowed && state.signedIn && window.SentryApi && SentryApi.readerAvailable) {
    try {
      const me = await SentryApi.me();
      state.readerAllowed = Boolean(SentryApi.readerAvailable(me));
    } catch {
      state.readerAllowed = false;
    }
  }
  // Never switch the reader off from here; the reader host decides.
  paintReaderPreview();
  paintDebugLogsDelete();
  await refreshShareGroups();
}

function shareGroupApi() {
  if (window.SentryDissemination && SentryDissemination.apiFromSentry) return SentryDissemination.apiFromSentry();
  return null;
}

async function refreshShareGroups() {
  const panel = $("share-groups-panel");
  if (!panel) return;
  panel.hidden = !state.signedIn;
  if (!state.signedIn) {
    fitWindow();
    return;
  }
  const api = shareGroupApi();
  const list = $("share-groups-list");
  const mem = $("share-groups-memberships");
  const status = $("share-groups-status");
  if (!api) {
    if (status) status.textContent = "Sign in to manage Share Groups.";
    return;
  }
  try {
    if (window.SentryDissemination && SentryDissemination.clearPickerCache) SentryDissemination.clearPickerCache();
    const data = window.SentryDissemination
      ? await SentryDissemination.loadPicker(api)
      : { groups: [], lists: [] };
    const groups = (window.SentryDissemination && SentryDissemination.hydrateGroupMembers)
      ? await SentryDissemination.hydrateGroupMembers(api, data.groups || [])
      : (data.groups || []);
    const lists = data.lists || [];
    if (list) {
      const canManage = (g) => (window.SentryDissemination && SentryDissemination.canManageGroup)
        ? SentryDissemination.canManageGroup(g)
        : String(g.visibility || "private").toLowerCase() === "private";
      const ownedCards = groups.filter(canManage).map((g) => {
        if (window.SentryDissemination && SentryDissemination.ownedGroupCardHtml) {
          return SentryDissemination.ownedGroupCardHtml(g);
        }
        return `<article class="intel-note intel-list-card">
          <p><strong>${escapeHtml(g.name)}</strong>
            <span class="chip">${escapeHtml(String(g.visibility || "private").toLowerCase() === "public" ? "members only" : "private")}</span>
            ${g.is_default ? '<span class="chip intel-list-default">default</span>' : ""}
            <button type="button" class="ghost" data-del-group="${escapeHtml(String(g.id))}">Delete</button></p>
        </article>`;
      }).join("");
      const listCards = lists.map((l) => `
        <article class="intel-note intel-list-card">
          <p><strong>${escapeHtml(l.name)}</strong>
            ${l.is_default ? '<span class="chip intel-list-default">default</span>' : `<button type="button" class="ghost" data-default-list="${escapeHtml(String(l.id))}">Set as default</button>`}
            <button type="button" class="ghost" data-del-list="${escapeHtml(String(l.id))}">Delete</button></p>
        </article>`).join("");
      list.innerHTML = ownedCards + listCards || "<p class='hint'>No Share Groups yet. Create one to pre-fill new intel.</p>";
    }
    if (mem) {
      let mine = [];
      try {
        const resp = await api("/api/v1/intel/groups/memberships");
        mine = resp.groups || [];
      } catch {
        mine = groups.filter((g) => String(g.visibility || "").toLowerCase() === "public");
      }
      mem.innerHTML = mine.length
        ? mine.map((g) => `<article class="intel-note"><p><strong>${escapeHtml(g.name)}</strong> <span class="chip">members only</span></p></article>`).join("")
        : "<p class='hint'>You are not in any members-only Share Groups.</p>";
    }
    if (status) status.textContent = "";
  } catch (err) {
    if (status) status.textContent = err && err.message ? err.message : "Could not load Share Groups.";
  }
  fitWindow();
}

function setGroupMemberEditorOpen(card, open) {
  if (!card) return;
  const editor = card.querySelector("[data-edit-members]");
  const view = card.querySelector("[data-group-members-view]");
  const editBtn = card.querySelector("[data-edit-group]");
  if (editor) editor.hidden = !open;
  if (view) view.hidden = open;
  if (editBtn) editBtn.hidden = open;
}

function openGroupMemberEditor(card) {
  if (!card) return;
  setGroupMemberEditorOpen(card, true);
  const editor = card.querySelector("[data-edit-members]");
  if (!editor || !window.SentryDissemination || !SentryDissemination.bindMemberPicker) return;
  const input = editor.querySelector("[data-ac]");
  const group = (input && input.getAttribute("data-ac")) || "sg-members";
  const members = SentryDissemination.readCardMembers
    ? SentryDissemination.readCardMembers(card)
    : [];
  SentryDissemination.bindMemberPicker(editor, {
    group,
    getApi: shareGroupApi,
    initial: members,
    reset: true,
  });
}

function bindShareGroupForm() {
  const form = $("share-group-form");
  if (!form || form.getAttribute("data-bound")) return;
  form.setAttribute("data-bound", "1");
  if (window.SentryDissemination && SentryDissemination.bindMemberPicker) {
    SentryDissemination.bindMemberPicker(form, { group: "sg-members", getApi: shareGroupApi });
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = $("share-groups-status");
    const api = shareGroupApi();
    if (!api) {
      if (status) status.textContent = "Sign in required.";
      return;
    }
    const fd = new FormData(form);
    const members = (window.SentryDissemination && SentryDissemination.membersPutBody)
      ? SentryDissemination.membersPutBody(
        SentryDissemination.collectChips(form, "sg-members")
      ).members
      : ((window.SentryDissemination && SentryDissemination.collectChips)
        ? SentryDissemination.collectChips(form, "sg-members").map((s) => ({
          member_type: s.to_type === "organization" ? "organization" : "citizen",
          member_id: s.to_id,
        }))
        : []);
    try {
      if (status) status.textContent = "Saving…";
      const created = await api("/api/v1/intel/groups", {
        method: "POST",
        body: {
          name: fd.get("name"),
          visibility: fd.get("visibility") || "private",
          members,
        },
      });
      const gid = created && (created.id || (created.group && created.group.id));
      if (fd.get("is_default") === "on") {
        const dest = gid
          ? [{ to_type: "group", to_id: String(gid) }]
          : members.map((m) => ({ to_type: m.member_type, to_id: m.member_id }));
        try {
          await api("/api/v1/intel/lists", {
            method: "POST",
            body: { name: fd.get("name"), destinations: dest, is_default: true },
          });
        } catch {
          await api("/api/v1/intel/defaults", {
            method: "PUT",
            body: { defaults: dest },
          });
        }
      }
      form.reset();
      const chipBox = form.querySelector('[data-chips="sg-members"]');
      if (chipBox) chipBox.innerHTML = "";
      if (window.SentryDissemination && SentryDissemination.clearPickerCache) SentryDissemination.clearPickerCache();
      await refreshShareGroups();
      if (status) status.textContent = "Share Group saved.";
    } catch (err) {
      if (status) status.textContent = err && err.message ? err.message : "Could not create Share Group.";
    }
  });
  const list = $("share-groups-list");
  if (list) {
    list.addEventListener("click", async (event) => {
      const api = shareGroupApi();
      if (!api) return;
      const editG = event.target.closest("[data-edit-group]");
      const saveM = event.target.closest("[data-save-members]");
      const cancelM = event.target.closest("[data-cancel-members]");
      const delG = event.target.closest("[data-del-group]");
      const delL = event.target.closest("[data-del-list]");
      const def = event.target.closest("[data-default-list]");
      if (editG) {
        openGroupMemberEditor(editG.closest("[data-group-card]"));
        fitWindow();
        return;
      }
      if (cancelM) {
        setGroupMemberEditorOpen(cancelM.closest("[data-group-card]"), false);
        fitWindow();
        return;
      }
      try {
        if (saveM) {
          const card = saveM.closest("[data-group-card]");
          const editor = card && card.querySelector("[data-edit-members]");
          const gid = saveM.getAttribute("data-save-members");
          const chipGroup = editor && editor.querySelector("[data-chips]")
            ? editor.querySelector("[data-chips]").getAttribute("data-chips")
            : `sg-edit-${gid}`;
          const payload = (window.SentryDissemination && SentryDissemination.membersPutBody)
            ? SentryDissemination.membersPutBody(
              SentryDissemination.collectChips(editor, chipGroup)
            )
            : { members: [] };
          const path = (window.SentryDissemination && SentryDissemination.membersEndpoint)
            ? SentryDissemination.membersEndpoint(gid)
            : `/api/v1/intel/groups/${encodeURIComponent(gid)}/members`;
          const status = $("share-groups-status");
          if (status) status.textContent = "Saving…";
          await api(path, { method: "PUT", body: payload });
        } else if (delG) {
          await api(`/api/v1/intel/groups/${encodeURIComponent(delG.getAttribute("data-del-group"))}`, { method: "DELETE", body: {} });
        } else if (delL) {
          await api(`/api/v1/intel/lists/${encodeURIComponent(delL.getAttribute("data-del-list"))}`, { method: "DELETE", body: {} });
        } else if (def) {
          await api(`/api/v1/intel/lists/${encodeURIComponent(def.getAttribute("data-default-list"))}/default`, { method: "POST", body: {} });
        } else {
          return;
        }
        if (window.SentryDissemination && SentryDissemination.clearPickerCache) SentryDissemination.clearPickerCache();
        await refreshShareGroups();
        if (saveM) {
          const status = $("share-groups-status");
          if (status) status.textContent = "Share Group members saved.";
        }
      } catch (err) {
        const status = $("share-groups-status");
        if (status) status.textContent = err && err.message ? err.message : "Update failed.";
      }
    });
  }
}

function fitWindow() {
  const app = document.querySelector(".settings-app");
  if (!app) return;
  const width = Math.min(720, Math.max(480, app.scrollWidth + 8));
  const height = Math.min(820, Math.max(420, app.scrollHeight + 8));
  if (native && native.fitSettings) native.fitSettings({ width, height });
}

// ---- 0.1.138 (ticket 1085) Overlay Configuration tab ----------------------
// The tab hosts the same shared panel as the in-overlay Overlay
// Configuration window (OPT-138-10), bound to the same model
// (getOverlayConfig / patchOverlayConfig / onOverlayConfig), so a change in
// either place shows in the other right away. On top of the panel: a status
// line and a config-mode switch that drives the main-process config-mode
// entry point through native.setConfigMode (no hotkey needed).

const OCP_STATUS_OFF = "Overlay is off";
const OCP_STATUS_PLAY = "Overlay on: play mode";
const OCP_STATUS_CONFIG = "Overlay on: config mode";
const OCP_DISABLED_HINT = "Turn on the in-game HUD first";
const OCP_WIDGETS_DISABLED_HINT = "Widgets are placed in the overlay in config mode";

const ocpTab = {
  hudEnabled: false,
  configMode: false,
  mounted: false,
  widgetsLive: false,
};

// Pure: the status line text from a hud state payload.
function ocpStatusText(hudState) {
  const st = hudState && typeof hudState === "object" ? hudState : {};
  if (!st.enabled) return OCP_STATUS_OFF;
  return st.configMode ? OCP_STATUS_CONFIG : OCP_STATUS_PLAY;
}

// Pure: the config-mode button label and enabled flag from a hud state
// payload. The button is disabled (with the hint) while the overlay is off.
function ocpConfigModeButton(hudState) {
  const st = hudState && typeof hudState === "object" ? hudState : {};
  if (!st.enabled) return { label: "Turn config mode on", disabled: true, hint: OCP_DISABLED_HINT };
  return st.configMode
    ? { label: "Turn config mode off", disabled: false, hint: "" }
    : { label: "Turn config mode on", disabled: false, hint: "" };
}

function ocpPaintStatusLine() {
  const line = $("ocp-status-line");
  if (line) line.textContent = ocpStatusText({
    enabled: ocpTab.hudEnabled,
    configMode: ocpTab.configMode,
  });
}

function ocpPaintConfigModeButton() {
  const btn = $("ocp-config-mode");
  const hint = $("ocp-config-mode-hint");
  const view = ocpConfigModeButton({
    enabled: ocpTab.hudEnabled,
    configMode: ocpTab.configMode,
  });
  if (btn) {
    btn.textContent = view.label;
    btn.disabled = view.disabled;
  }
  if (hint) {
    hint.hidden = !view.hint;
    if (view.hint) hint.textContent = view.hint;
  }
}

// Pure: the widget add/remove buttons are enabled only while a config-mode
// overlay is live (they need the overlay's layout).
function ocpWidgetButtonsLive(hudEnabled, configMode) {
  return Boolean(hudEnabled) && Boolean(configMode);
}

function ocpPaintWidgetButtons() {
  const live = ocpWidgetButtonsLive(ocpTab.hudEnabled, ocpTab.configMode);
  ocpTab.widgetsLive = live;
  const host = $("ocp-tab-panel-host");
  if (!host || typeof host.querySelectorAll !== "function") return;
  host.querySelectorAll("button[data-oc^='overlayConfig.widgets']").forEach((btn) => {
    btn.disabled = !live;
    btn.title = live ? "" : OCP_WIDGETS_DISABLED_HINT;
  });
}

function ocpHudFromState(payload) {
  const st = payload && typeof payload === "object" ? payload : null;
  if (!st) return;
  ocpTab.hudEnabled = Boolean(st.enabled);
  ocpTab.configMode = Boolean(st.configMode);
  ocpPaintStatusLine();
  ocpPaintConfigModeButton();
  ocpPaintWidgetButtons();
}

// Mount the shared panel into the tab (exactly once) against the real
// preload API. The in-overlay window and this tab share the same model,
// so onOverlayConfig keeps both views current.
function ensureOverlayConfigTab() {
  if (ocpTab.mounted) {
    ocpPaintStatusLine();
    ocpPaintConfigModeButton();
    ocpPaintWidgetButtons();
    return;
  }
  ocpTab.mounted = true;
  const host = $("ocp-tab-panel-host");
  const Panel = window.OverlayConfigPanel;
  if (!host || !Panel || typeof Panel.mount !== "function") return;
  const api = {
    get: () => (native && native.getOverlayConfig) ? native.getOverlayConfig() : null,
    patch: (patch) => (native && native.patchOverlayConfig)
      ? native.patchOverlayConfig(patch) : Promise.reject(new Error("no overlay config api")),
    onChange: (callback) => native?.onOverlayConfig?.((view) => {
      callback(view);
      ocpPaintWidgetButtons();
    }),
  };
  Panel.mount(host, api);
  if (native && native.hudState) {
    Promise.resolve(native.hudState()).then(ocpHudFromState).catch(() => {});
  }
}

function bindOverlayConfigTab() {
  // Both the HUD and reader pages open the shared widget controls.
  const jump = () => showTab("overlayconfig");
  const winBtn = $("btn-open-overlay-config");
  if (winBtn) winBtn.addEventListener("click", jump);
  const inputsBtn = $("btn-open-overlay-config-inputs");
  if (inputsBtn) inputsBtn.addEventListener("click", jump);
  const btn = $("ocp-config-mode");
  if (btn) {
    btn.addEventListener("click", () => {
      if (btn.disabled || !native || !native.setConfigMode) return;
      const want = !ocpTab.configMode;
      Promise.resolve(native.setConfigMode(want))
        .then(ocpHudFromState)
        .catch(() => { /* the hud state broadcast will correct the label */ });
    });
  }
  if (native && native.onHudState) native.onHudState(ocpHudFromState);
  // Keep the mirrored view fields in sync when settings change (the shared
  // overlayConfig:changed broadcast drives the panel itself).
  if (native && native.onSettings) {
    native.onSettings((next) => {
      if (!next || typeof next !== "object") return;
      ocpTab.hudEnabled = Boolean(next.hudEnabled);
      ocpPaintStatusLine();
      ocpPaintConfigModeButton();
      ocpPaintWidgetButtons();
    });
  }
}

// ---- 0.1.113 Data & Privacy tab -------------------------------------------
const DP_RETENTION_FALLBACK = {
  debug_screenshots: "90 days.",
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
  debug_screenshots: ["account", "rsi_handle", "capture_window_name"],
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

      if ($("reader-debug") && setting === "readerDebug") $("reader-debug").checked = event.target.checked;
    });
    label.appendChild(input);
    label.appendChild(dpEl("span", "", o.toggleLabel || `${title} (off by default)`));
    card.appendChild(label);
  } else {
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
    if (key === "readerDebug" || key === "intelStreamEnabled") input.checked = Boolean(state.settings[key]);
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

function debugLogsHelper() {
  return (typeof window !== "undefined" && window.SentryDebugLogsDelete) || null;
}

function paintDebugLogsDelete() {
  const btn = $("btn-delete-debug-logs");
  if (!btn) return;
  if (btn.dataset.busy === "1") {
    btn.disabled = true;
    return;
  }
  btn.disabled = !state.signedIn;
}

function paintTelemetrySource() {
  const folder = $("telemetry-folder");
  if (!folder) return;
  const current = state.settings;
  if (!folder.dataset.dirty) folder.value = current.gameTelemetryInstallPath || "";
  $("game-telemetry-status").textContent = current.gameTelemetryStatusLabel || "Off";
  const info = current.gameTelemetryDiscovery;
  const details = $("telemetry-source");
  if (info) {
    const source = { manual: "Selected", game: "Running game", log: "Game.log", default: "No folder detected" };
    const flag = info.enabled == null ? "unknown" : info.enabled ? "on" : "off";
    const endpoint = info.port == null ? "Invalid port" : "Local port " + info.port + (info.customPort ? "" : " (default)");
    details.textContent = [source[info.source], info.folder, info.unreadable ? "Cannot read folder" : "Game setting " + flag,
      endpoint].filter(Boolean).join(" · ");
  } else {
    details.textContent = current.gameTelemetryEnabled ? "Checking the game and local configuration…" : "Use Refresh to check the folder without starting telemetry.";
  }
  const auth = $("telemetry-auth");
  const challenge = String(current.gameTelemetryChallenge || "");
  if (auth.dataset.challenge !== challenge) $("telemetry-secret").value = "";
  auth.dataset.challenge = challenge;
  auth.hidden = !challenge;
}

function bindTelemetrySource() {
  const field = $("telemetry-folder");
  const feedback = $("telemetry-feedback");
  if (!field) return;
  field.addEventListener("input", () => { field.dataset.dirty = "1"; });
  async function scan() {
    if (!native?.scanTelemetry) return;
    feedback.textContent = "Checking…";
    try {
      const result = await native.scanTelemetry();
      if (!result) throw new Error();
      Object.assign(state.settings, result);
      paintTelemetrySource();
      feedback.textContent = "";
    } catch { feedback.textContent = "Could not check the installation. Try Refresh."; }
  }
  async function save(value) {
    const path = value.trim().replace(/^"(.+)"$/, "$1");
    if (path && !(native?.platform === "win32" ? /^[a-z]:[\\/]/i.test(path) : /^\/(?!\/)/.test(path))) {
      feedback.textContent = "Enter an absolute local folder or use Browse.";
      return;
    }
    try {
      const previous = state.settings.gameTelemetryInstallPath || "";
      const next = await persist({ gameTelemetryInstallPath: path });
      delete field.dataset.dirty;
      paintTelemetrySource();
      feedback.textContent = "";
      if (!next.gameTelemetryEnabled || previous === next.gameTelemetryInstallPath) await scan();
    } catch { feedback.textContent = "Could not save the folder. Try again."; }
  }
  $("telemetry-apply").addEventListener("click", () => save(field.value));
  field.addEventListener("keydown", (e) => { if (e.key === "Enter") save(field.value); });
  $("telemetry-auto").addEventListener("click", () => save(""));
  $("telemetry-refresh").addEventListener("click", scan);
  $("telemetry-browse").addEventListener("click", async () => {
    const folder = await native?.pickTelemetryFolder?.();
    if (folder) await save(folder);
  });
  async function connect() {
    const input = $("telemetry-secret");
    const token = input.value;
    input.value = "";
    feedback.textContent = "";
    if (!/^[ -~]{1,128}$/.test(token)) {
      feedback.textContent = "Enter the passphrase from Star Citizen.";
      return;
    }
    try {
      if (await native.authenticateTelemetry(state.settings.gameTelemetryChallenge, token)) return;
    } catch { /* never echo credentials or exception details */ }
    feedback.textContent = "Check the connection and enter the current passphrase again.";
  }
  $("telemetry-connect").addEventListener("click", connect);
  $("telemetry-secret").addEventListener("keydown", (e) => { if (e.key === "Enter") connect(); });
}

// TEL-138-06 (): survival/ship warning switches and thresholds in the
// Game telemetry panel. Each warning has an on/off switch and (for the
// fraction/percent warnings) a threshold. The book is stored as
// settings.gameTelemetryWarnings; a missing entry falls back to its default.
function warningsHelper() {
  return (typeof window !== "undefined" && window.SentryWarningToasts) || null;
}

function warningBook() {
  const helper = warningsHelper();
  const defaults = helper && helper.WARNINGS ? helper.WARNINGS : [];
  const book = state.settings && state.settings.gameTelemetryWarnings;
  const out = {};
  for (const w of defaults) {
    const entry = book && typeof book === "object" ? book[w.id] : null;
    const enabled = entry && typeof entry.enabled === "boolean" ? entry.enabled : w.defaultEnabled;
    const threshold = entry && entry.threshold !== null && entry.threshold !== undefined
      ? entry.threshold
      : w.defaultThreshold;
    out[w.id] = { enabled, threshold };
  }
  return out;
}

// Show the same units for survival and fuel. Keep the stored schema unchanged.
function warningPercent(w, threshold) {
  return w.kind === "fraction" ? Number((threshold * 100).toFixed(6)) : Math.round(threshold);
}

function paintTelemetryWarnings() {
  const list = $("telemetry-warnings-list");
  if (!list) return;
  const helper = warningsHelper();
  if (!helper || !helper.WARNINGS) return;
  const book = warningBook();
  // Keep the same controls while status broadcasts arrive. A focused
  // threshold may contain a partially typed value.
  if (list.childElementCount) {
    for (const w of helper.WARNINGS) {
      const checkbox = list.querySelector('[data-wt-enabled="' + w.id + '"]');
      const field = list.querySelector('[data-wt-threshold="' + w.id + '"]');
      if (checkbox) checkbox.checked = book[w.id].enabled;
      if (field && field !== document.activeElement) field.value = String(warningPercent(w, book[w.id].threshold));
    }
    return;
  }
  const rows = [];
  for (const w of helper.WARNINGS) {
    const entry = book[w.id] || { enabled: w.defaultEnabled, threshold: w.defaultThreshold };
    const hasThreshold = w.kind === "fraction" || w.kind === "percent";
    const thresholdVal = hasThreshold
      ? warningPercent(w, entry.threshold)
      : "";
    rows.push(`<div class="wt-setting" data-wt-id="${escapeHtml(w.id)}">
      <label class="toggle">
        <input type="checkbox" data-wt-enabled="${escapeHtml(w.id)}"${entry.enabled ? " checked" : ""}>
        <span>${escapeHtml(w.label)}</span>
      </label>
      ${hasThreshold ? `<label class="field wt-threshold">
        <span>At or below (%)</span>
        <input type="number" data-wt-threshold="${escapeHtml(w.id)}"
          min="0" max="100" aria-label="${escapeHtml(w.label)} threshold (%)"
          step="${w.kind === "percent" ? "1" : "any"}" value="${thresholdVal}">
      </label>` : ""}
    </div>`);
  }
  list.innerHTML = rows.join("");
}

function bindTelemetryWarnings() {
  const list = $("telemetry-warnings-list");
  if (!list) return;
  list.addEventListener("change", async (event) => {
    const target = event.target;
    if (!target || !target.dataset) return;
    const enabledId = target.dataset.wtEnabled;
    const thresholdId = target.dataset.wtThreshold;
    if (!enabledId && !thresholdId) return;
    const helper = warningsHelper();
    if (!helper || !helper.WARNINGS) return;
    const w = helper.WARNINGS.find((item) => item.id === (enabledId || thresholdId));
    if (!w) return;
    let edit;
    if (enabledId) {
      edit = { enabled: Boolean(target.checked) };
    } else {
      const value = target.value === "" ? NaN : Number(target.value);
      const percent = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : warningPercent(w, w.defaultThreshold);
      const threshold = w.kind === "fraction" ? percent / 100 : Math.round(percent);
      edit = { threshold };
      target.value = String(warningPercent(w, threshold));
    }
    const book = warningBook();
    Object.assign(book[w.id], edit);
    state.settings.gameTelemetryWarnings = book;
    await persist({ gameTelemetryWarnings: native ? { [w.id]: edit } : book });
  });
}

async function onDeleteDebugLogs() {
  const status = $("debug-logs-delete-status");
  const btn = $("btn-delete-debug-logs");
  const helper = debugLogsHelper();
  const api = window.SentryApi;
  const fail = (err) => {
    if (status) status.textContent = helper ? helper.errorMessage(err) : (err && err.message) || "Could not delete uploaded debug logs.";
  };
  if (!state.signedIn || !api || typeof api.overlayDebugLogsPreview !== "function") {
    fail({ status: 401, message: "Sign in required" });
    return;
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    fail({ status: 0, message: "offline" });
    return;
  }
  if (btn) {
    btn.dataset.busy = "1";
    btn.disabled = true;
  }
  if (status) status.textContent = "Checking uploaded debug logs…";
  try {
    const preview = await api.overlayDebugLogsPreview();
    const counts = helper ? helper.parseCounts(preview) : preview || {};
    const message = helper
      ? helper.confirmMessage(counts)
      : `This permanently deletes ${counts.files_deleted || 0} files / ${counts.lines_deleted || 0} log lines you uploaded to SENTRY servers. This can't be undone.`;
    if (!window.confirm(message)) {
      if (status) status.textContent = "";
      return;
    }
    if (status) status.textContent = "Deleting uploaded debug logs…";
    const result = await api.overlayDebugLogsDelete();
    const deleted = helper ? helper.parseCounts(result) : result || {};
    const parts = [
      helper
        ? helper.resultMessage(deleted)
        : `Deleted ${deleted.files_deleted || 0} files and ${deleted.lines_deleted || 0} log lines from SENTRY servers.`,
    ];
    const held = helper ? helper.heldKeptMessage(deleted) : "";
    if (held) parts.push(held);
    const legacy = helper && helper.legacyKeptMessage ? helper.legacyKeptMessage(deleted) : "";
    if (legacy) parts.push(legacy);
    if (state.settings.gameLogDebugForward === true) {
      parts.push(helper
        ? helper.optOutHint(true)
        : "Deleting does not turn off debug logging. Turn off \"Send Game.log lines to SENTRY for parser debugging\" if you want to stop future uploads.");
    }
    if (status) status.textContent = parts.join(" ");
  } catch (err) {
    fail(err);
  } finally {
    if (btn) delete btn.dataset.busy;
    paintDebugLogsDelete();
    fitWindow();
  }
}

const gameLogCropPreview = { token: "", omitted: new Set() };

function cropDataUrl(raw) {
  const png = String(raw || "");
  if (!png) return "";
  if (/^data:/i.test(png)) return png;
  return `data:image/png;base64,${png}`;
}

function hideGameLogCropPreview() {
  const wrap = $("gamelog-crop-preview");
  if (wrap) wrap.hidden = true;
  const list = $("gamelog-crop-list");
  if (list) list.innerHTML = "";
  gameLogCropPreview.omitted.clear();
  gameLogCropPreview.token = "";
}

function renderGameLogCropPreview(crops) {
  const wrap = $("gamelog-crop-preview");
  const list = $("gamelog-crop-list");
  if (!wrap || !list) return;
  gameLogCropPreview.omitted.clear();
  list.innerHTML = (crops || []).map((crop) => {
    const id = escapeHtml(crop.id);
    const handle = escapeHtml(crop.handle || "crop");
    const src = cropDataUrl(crop.screenshot_png);
    const img = src ? `<img alt="Reader crop for ${handle}" src="${src}">` : "";
    return `<div class="gamelog-crop-card" data-crop-card="${id}">
      ${img}
      <p>${handle}</p>
      <button type="button" class="ghost" data-remove-crop="${id}">Remove</button>
    </div>`;
  }).join("");
  wrap.hidden = false;
}

function omitGameLogCrop(key) {
  const id = String(key || "");
  if (!id) return;
  gameLogCropPreview.omitted.add(id);
  const card = document.querySelector(`[data-crop-card="${CSS.escape(id)}"]`);
  if (card) card.remove();
}

async function sendGameLogUpload(token, removedIds) {
  const status = $("gamelog-upload-status");
  if (!native || !native.uploadGameLog) {
    if (status) status.textContent = "Upload runs in the Windows app.";
    return;
  }
  if (!token) {
    if (status) status.textContent = "Could not load screenshot crops.";
    return;
  }
  if (status) status.textContent = "Uploading Game.log…";
  try {
    const result = await native.uploadGameLog({ token, removedIds: removedIds || [] });
    if (result && result.repreview) {
      if (status) status.textContent = result.error || "Review screenshot crops again before sending.";
      await startGameLogUpload();
      return;
    }
    if (result && result.error) {
      if (status) status.textContent = result.error;
      return;
    }
    if (status) status.textContent = result && result.id
      ? `Queued as upload ${result.id}. Thank you for your contribution to making this tool better.`
      : "Queued.";
  } catch (err) {
    if (status) status.textContent = err && err.message ? err.message : "Upload failed.";
  }
}

async function startGameLogUpload() {
  const status = $("gamelog-upload-status");
  hideGameLogCropPreview();
  if (!native || !native.beginGameLogUploadPreview || !native.uploadGameLog) {
    if (status) status.textContent = "Upload runs in the Windows app.";
    return;
  }
  let preview;
  try {
    preview = await native.beginGameLogUploadPreview();
  } catch (err) {
    if (status) status.textContent = err && err.message ? err.message : "Could not load screenshot crops.";
    return;
  }
  if (!preview || preview.error || !preview.token) {
    if (status) status.textContent = (preview && preview.error) || "Could not load screenshot crops.";
    return;
  }
  gameLogCropPreview.token = String(preview.token);
  const crops = Array.isArray(preview.crops) ? preview.crops : [];
  if (crops.length) {
    if (status) status.textContent = "Review screenshot crops before sending.";
    renderGameLogCropPreview(crops);
    return;
  }
  const token = gameLogCropPreview.token;
  hideGameLogCropPreview();
  await sendGameLogUpload(token, []);
}

async function confirmGameLogUpload() {
  const token = gameLogCropPreview.token;
  const removedIds = Array.from(gameLogCropPreview.omitted);
  hideGameLogCropPreview();
  await sendGameLogUpload(token, removedIds);
}

function cancelGameLogUpload() {
  hideGameLogCropPreview();
  const status = $("gamelog-upload-status");
  if (status) status.textContent = "Upload cancelled.";
}

function bindUi() {
  window.SentryOptions.bind(showTab, persist);
  document.addEventListener("click", (event) => {
    const link = event.target && event.target.closest && event.target.closest("[data-external]");
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute("href") || "";
    if (native && native.openExternal) native.openExternal(href);
  }, true);
  document.querySelectorAll(".settings-tabs [role='tab']").forEach((btn) => {
    btn.addEventListener("click", () => showTab(btn.dataset.tab));
  });
  if ($("btn-notices")) $("btn-notices").addEventListener("click", openNotices);
  $("btn-close").addEventListener("click", () => {
    if (native && native.closeSettings) native.closeSettings();
    else window.close();
  });
  $("opacity").addEventListener("input", async (event) => {
    const pct = Number(event.target.value);
    $("opacity-val").textContent = `${pct}%`;
    if (native) await native.setOpacity(pct / 100);
    await persist({ opacity: pct / 100 });
  });
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const preset = PRESETS[btn.dataset.preset];
      if (!preset) return;
      // Density only: do not setSize/setBounds. User resize stays sticky.
      await persist({ density: preset.density });
    });
  });
  $("search-citizens-only").addEventListener("change", (event) => persist({ searchCitizensOnly: event.target.checked }));
  if ($("after-open")) $("after-open").addEventListener("change", (event) => persist(afterOpenPatch(event.target.value)));
  $("scanner").addEventListener("change", (event) => {
    if (!state.readerAllowed) {
      event.target.checked = false;
      return;
    }
    persist({ scannerEnabled: event.target.checked });
    if (event.target.checked && isLinuxPlatform()) requestCaptureSources();
  });
  // name reader engine select (IRIS default, Tesseract fallback).
  if ($("name-reader-engine")) {
    const engineSelect = $("name-reader-engine");
    const applyEngine = () => persist({ nameReaderEngine: engineSelect.value });
    engineSelect.addEventListener("change", applyEngine);
  }
  $("source").addEventListener("change", (event) => {
    const id = event.target.value;
    const label = (event.target.selectedOptions[0] && event.target.selectedOptions[0].textContent) || "";
    persist({ captureSourceId: id, captureSourceName: label });
  });
  if (isLinuxPlatform() && $("source-repick")) {
    $("source-repick-row").hidden = false;
    $("source-repick").addEventListener("click", () => {
      captureSourcesListed = false;
      refreshSources({ repick: true }).catch(() => {});
    });
  }
  if (isLinuxPlatform()) {
    $("source").addEventListener("focus", () => requestCaptureSources());
    $("source").addEventListener("mousedown", () => requestCaptureSources());
  }
  if ($("always-on-top")) $("always-on-top").addEventListener("change", (event) => persist({ alwaysOnTop: event.target.checked }));
  if ($("hud-enabled")) $("hud-enabled").addEventListener("change", (event) => {
    if (!hudOverlayOk()) {
      event.target.checked = false;
      persist({ hudEnabled: false });
      return;
    }
    persist({ hudEnabled: event.target.checked });
  });
  if ($("hud-editor-hotkey")) {
    $("hud-editor-hotkey").addEventListener("change", (event) => {
      persist({ hudEditorHotkey: String(event.target.value || "").trim() });
    });
  }
  if ($("open-at-login")) $("open-at-login").addEventListener("change", (event) => persist({ openAtLogin: event.target.checked }));
  if ($("game-log-enabled")) $("game-log-enabled").addEventListener("change", (event) => persist({ gameLogEnabled: event.target.checked }));
  if ($("game-log-path")) $("game-log-path").addEventListener("change", (event) => persist({ gameLogPath: event.target.value }));
  if ($("game-log-debug-forward")) $("game-log-debug-forward").addEventListener("change", (event) => persist({ gameLogDebugForward: event.target.checked === true }));
  if ($("game-telemetry-enabled")) $("game-telemetry-enabled").addEventListener("change", (event) => persist({ gameTelemetryEnabled: event.target.checked }));
  bindTelemetrySource();
  bindTelemetryWarnings();
  if ($("btn-delete-debug-logs")) $("btn-delete-debug-logs").addEventListener("click", onDeleteDebugLogs);
  bindDataPrivacy();
  bindOverlayConfigTab();
  if ($("party-filter")) $("party-filter").addEventListener("change", (event) => persist(window.SentryQuickBar ? SentryQuickBar.partyPatch(event.target.value) : { partyFilter: event.target.value }));
  if ($("color-by-reputation")) $("color-by-reputation").addEventListener("change", (event) => persist({ colorByReputation: event.target.checked }));
  if ($("stow-removes-ships")) $("stow-removes-ships").addEventListener("change", (event) => persist({
    hideStowedShips: event.target.checked,
    stowRemovesShips: event.target.checked,
  }));
  if ($("contacts-layout-overlay")) {
    $("contacts-layout-overlay").addEventListener("change", (event) => {
      persist({ contactsDisplayModeOverlay: ContactModel.normalizeContactsDisplayModeOverlay(event.target.value) });
    });
  }
  if ($("contacts-layout-classic")) {
    $("contacts-layout-classic").addEventListener("change", (event) => {
      persist({ contactsDisplayModeClassic: ContactModel.normalizeContactsDisplayModeClassic(event.target.value) });
    });
  }
  if ($("reduce-animation")) $("reduce-animation").addEventListener("change", (event) => persist({ reduceAnimation: event.target.checked === true }));
  if ($("show-org-activities")) $("show-org-activities").addEventListener("change", (event) => persist({ showOrgActivities: event.target.checked === true }));
  if ($("show-org-group-avatars")) $("show-org-group-avatars").addEventListener("change", (event) => persist({ showOrgGroupAvatars: event.target.checked === true }));
  if ($("event-log-time-mode")) {
    $("event-log-time-mode").addEventListener("change", (event) => persist({ eventLogTimeMode: event.target.value }));
  }
  if ($("btn-goto-contacts-layout")) {
    $("btn-goto-contacts-layout").addEventListener("click", () => showTab("contacts"));
  }
  if ($("drawer-side")) {
    $("drawer-side").addEventListener("change", (event) => persist({ drawerSide: event.target.value }));
  }
  if ($("btn-pick-log")) $("btn-pick-log").addEventListener("click", async () => {
    if (!native || !native.pickGameLog) return;
    const picked = await native.pickGameLog();
    if (picked && $("game-log-path")) $("game-log-path").value = picked;
  });
  if ($("btn-upload-log")) $("btn-upload-log").addEventListener("click", () => startGameLogUpload());
  if ($("btn-upload-log-confirm")) $("btn-upload-log-confirm").addEventListener("click", () => confirmGameLogUpload());
  if ($("btn-upload-log-cancel")) $("btn-upload-log-cancel").addEventListener("click", () => cancelGameLogUpload());
  if ($("gamelog-crop-list")) {
    $("gamelog-crop-list").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-remove-crop]");
      if (!btn) return;
      omitGameLogCrop(btn.getAttribute("data-remove-crop"));
    });
  }
  document.querySelectorAll("input[data-shared-origin]").forEach((el) => el.addEventListener("change", () => {
    const next = { ...(state.settings.sharedOriginContacts || {}) };
    if (el.checked) delete next[el.dataset.sharedOrigin];
    else next[el.dataset.sharedOrigin] = false;
    persist({ sharedOriginContacts: next });
  }));
  if ($("auto-open-targeted")) $("auto-open-targeted").addEventListener("change", (event) => persist({ autoOpenTargeted: event.target.checked }));
  if ($("contacts-scale")) {
    $("contacts-scale").addEventListener("input", async (event) => {
      const pct = Number(event.target.value);
      if ($("contacts-scale-val")) $("contacts-scale-val").textContent = `${pct}%`;
      await persist({ contactsTextScale: pct / 100 });
    });
  }
  if ($("updates-mode")) $("updates-mode").addEventListener("change", (event) => {
    let mode = event.target.value;
    if (mode === "auto" && !updateApplyOk()) { mode = "ask"; event.target.value = "ask"; }
    persist(updatesModePatch(mode));
  });
  if ($("update-channel")) $("update-channel").addEventListener("change", (event) => {
    const channel = event.target.value === "testing" ? "testing" : "stable";
    event.target.value = channel;
    renderDevReleaseWarning(channel);
    persist({ updateChannel: channel });
    if (native && native.checkUpdate) {
      native.checkUpdate().then((updateState) => renderUpdate(updateState)).catch(() => {});
    }
  });
  // release picker. Picking a release stores it (main-process
  // gate rejects unlisted tags); "Follow channel (latest)" clears the pin.
  if ($("update-release")) $("update-release").addEventListener("change", async (event) => {
    if (!native || !native.selectRelease) return;
    const tag = String(event.target.value || "");
    const result = await native.selectRelease(tag).catch(() => null);
    if (result && result.ok === false) {
      event.target.value = (state.settings.updateTarget && state.settings.updateTarget.tag) || "";
      const err = $("update-release-error");
      if (err) {
        err.hidden = false;
        err.textContent = "That release is not in the current list. Refresh the list and try again.";
      }
      return;
    }
    if (native.checkUpdate) {
      native.checkUpdate().then((updateState) => renderUpdate(updateState)).catch(() => {});
    }
  });
  if ($("btn-refresh-releases")) $("btn-refresh-releases").addEventListener("click", () => refreshReleaseList(true));
  if ($("contacts-auto-open")) {
    $("contacts-auto-open").addEventListener("change", (event) => persist({ contactsAutoOpen: event.target.checked }));
  }
  if ($("contacts-falloff")) {
    $("contacts-falloff").addEventListener("change", (event) => persist({ contactsFalloffMs: Number(event.target.value) }));
  }
  $("citizen-fields").addEventListener("click", onFieldClick);
  $("org-fields").addEventListener("click", onFieldClick);
  $("citizen-fields").addEventListener("change", onFieldToggle);
  $("org-fields").addEventListener("change", onFieldToggle);
  $("reset-citizen").addEventListener("click", () => persist({ citizenBriefFields: BriefFields.defaults("citizen") }).then(renderBriefLists));
  $("reset-org").addEventListener("click", () => persist({ orgBriefFields: BriefFields.defaults("organization") }).then(renderBriefLists));
  if ($("contact-columns")) {
    $("contact-columns").addEventListener("click", onContactColumnClick);
    $("contact-columns").addEventListener("change", onContactColumnToggle);
  }
  if ($("ship-columns")) {
    $("ship-columns").addEventListener("click", onShipColumnClick);
    $("ship-columns").addEventListener("change", onShipColumnToggle);
  }
  $("btn-navcom").addEventListener("click", async () => {
    if (!native) return;
    if (state.signedIn) await native.navcomLogout();
    else await native.navcomLogin();
    await syncNavcom();
    applyForm();
  });
  $("btn-check-update").addEventListener("click", async () => {
    const now = $("update-now");
    if (!native) {
      if (now) now.textContent = "Update checks run in the Windows app.";
      return;
    }
    if (now) now.textContent = "Checking for updates…";
    const updateState = await native.checkUpdate();
    renderUpdate(updateState);
    if (!now) return;
    if (updateState.error) {
      now.textContent = updateState.error;
      return;
    }
    if (updateState.available || updateState.downloading || updateState.verifying || updateState.downloaded) {
      return;
    }
    now.dataset.flash = "1";
    now.textContent = "You are on the latest overlay.";
    setTimeout(() => {
      delete now.dataset.flash;
      now.textContent = `This build is ${(updateState.current) || "unknown"}.`;
    }, 2800);
  });
  $("btn-send-logs").addEventListener("click", async () => {
    const status = $("log-status");
    if (!native || !native.sendLogs) {
      if (status) status.textContent = "Log forwarding runs in the Windows app.";
      return;
    }
    if (status) status.textContent = "Sending diagnostic log…";
    try {
      const result = await native.sendLogs({ note: "manual send from options" });
      if (result && result.error) {
        if (status) status.textContent = result.error;
        return;
      }
      if (status) status.textContent = result && result.id
        ? `Sent. Report id ${result.id}.`
        : "Sent.";
    } catch (err) {
      const raw = String((err && err.message) || err || "Send failed.");
      const friendly = /too many log reports/i.test(raw)
        ? "Too many log reports just now. Wait a few minutes and send again."
        : raw.replace(/^Error invoking remote method 'logs:send':\s*/i, "");
      if (status) status.textContent = friendly;
    }
  });
  // 0.1.138 (ticket 1038): dev-only same-session diagnostic. The block is
  // hidden unless the dev setting is already on; the check itself never
  // uploads and never shows the entity id.
  const sessionToggle = $("telemetry-session-check");
  if (sessionToggle) {
    sessionToggle.addEventListener("change", (event) => persist({ telemetrySessionCheck: event.target.checked === true }));
    if ($("btn-session-check")) {
      $("btn-session-check").addEventListener("click", async () => {
        const status = $("session-check-status");
        if (status) status.textContent = "Checking…";
        try {
          const result = await native.telemetrySessionCheck();
          if (!result || !result.answer) {
            if (status) status.textContent = "unknown";
            return;
          }
          const label = result.answer === "yes"
            ? "Same game session: yes"
            : result.answer === "no"
              ? "Same game session: no"
              : "Same game session: unknown";
          if (status) status.textContent = `${label} (${result.reason || ""})`;
        } catch {
          if (status) status.textContent = "Same game session: unknown (check failed)";
        }
      });
    }
  }
  bindFactoryDefault();
}

// Factory reset is under About & support.
// Opened by the red button; content comes from factoryResetPlan(); the red
// "Erase and restart" button stays disabled until the exact string is typed;
// Cancel is the default focus; Esc and a backdrop click cancel without
// running anything; confirm calls factoryResetRun and shows "Restarting...".
function fdEl(id) {
  return document.getElementById(id);
}

function fdIsOpen() {
  const modal = fdEl("factory-default-modal");
  return Boolean(modal && !modal.hidden);
}

function fdSetStatus(text) {
  const status = fdEl("fd-modal-status");
  if (status) status.textContent = String(text || "");
}

function fdClearStatus() {
  fdSetStatus("");
}

function fdSyncEraseButton() {
  const input = fdEl("fd-confirm-input");
  const erase = fdEl("fd-btn-erase");
  const FDM = window.FactoryDefaultModal;
  if (!erase || !FDM) return;
  const ready = input ? FDM.confirmReady(input.value) : false;
  erase.disabled = !ready;
}

function fdRenderPlan(plan) {
  const body = fdEl("fd-modal-body");
  const FDM = window.FactoryDefaultModal;
  if (!body || !FDM) return;
  const content = FDM.buildModalContent(plan);
  const parts = [];
  if (content.hasDeleteItems) {
    parts.push(`<p>${FDM.escapeHtml(content.deleteNote)}</p>`);
    parts.push(`<ul class="fd-list">${content.deleteItemsHtml}</ul>`);
  } else {
    parts.push(`<p>${FDM.escapeHtml(content.deleteNote)} nothing is currently stored that matches the erase list.</p>`);
  }
  if (content.keepCount > 0) {
    parts.push(`<p>${FDM.escapeHtml(content.keepNote)}</p>`);
    parts.push(`<ul class="fd-list">${content.keepItemsHtml}</ul>`);
  }
  parts.push(`<p>${FDM.escapeHtml(content.afterNote)}</p>`);
  body.innerHTML = parts.join("");
}

async function openFactoryDefault() {
  const modal = fdEl("factory-default-modal");
  const input = fdEl("fd-confirm-input");
  const erase = fdEl("fd-btn-erase");
  const cancel = fdEl("fd-btn-cancel");
  if (!modal) return;
  fdClearStatus();
  if (input) input.value = "";
  if (erase) erase.disabled = true;
  fdRenderPlan({ delete: [], keep: [] });
  modal.hidden = false;
  // Default focus is Cancel; the plan loads in the background.
  if (cancel) cancel.focus();
  if (!native || !native.factoryResetPlan) {
    fdRenderPlan({ delete: [], keep: [] });
    fdSetStatus("The factory reset runs in the full Overlay app.");
    return;
  }
  try {
    const plan = await native.factoryResetPlan();
    // The modal may have been closed while the plan loaded.
    if (!fdIsOpen()) return;
    fdRenderPlan(plan);
    fdSyncEraseButton();
  } catch (err) {
    if (!fdIsOpen()) return;
    fdRenderPlan({ delete: [], keep: [] });
    fdSetStatus(String((err && err.message) || err || "Could not read the local data list."));
  }
}

function closeFactoryDefault() {
  const modal = fdEl("factory-default-modal");
  if (!modal) return;
  modal.hidden = true;
  const input = fdEl("fd-confirm-input");
  if (input) input.value = "";
  const erase = fdEl("fd-btn-erase");
  if (erase) erase.disabled = true;
  fdClearStatus();
}

async function runFactoryDefaultConfirm() {
  const FDM = window.FactoryDefaultModal;
  if (!FDM) return;
  const input = fdEl("fd-confirm-input");
  const erase = fdEl("fd-btn-erase");
  const cancel = fdEl("fd-btn-cancel");
  if (!FDM.confirmReady(input ? input.value : "")) return;
  // Disable everything; show "Restarting...".
  if (erase) erase.disabled = true;
  if (cancel) cancel.disabled = true;
  if (input) input.disabled = true;
  fdSetStatus(FDM.RESTARTING_TEXT);
  let result;
  try {
    result = native && native.factoryResetRun
      ? await native.factoryResetRun(FDM.CONFIRM_STRING)
      : { ok: false, error: "The factory reset runs in the full Overlay app." };
  } catch (err) {
    result = { ok: false, error: String((err && err.message) || err) };
  }
  const view = FDM.runResultView(result);
  if (view.ok) {
    // The app restarts; keep the modal open showing "Restarting...".
    fdSetStatus(view.message);
    return;
  }
  // Error path: show the message plus what was deleted; re-enable Cancel.
  fdSetStatus(view.message);
  if (cancel) cancel.disabled = false;
  if (input) input.disabled = false;
  if (erase) erase.disabled = true;
}

function bindFactoryDefault() {
  const openBtn = fdEl("btn-factory-default");
  const modal = fdEl("factory-default-modal");
  const input = fdEl("fd-confirm-input");
  const erase = fdEl("fd-btn-erase");
  const cancel = fdEl("fd-btn-cancel");
  if (openBtn) openBtn.addEventListener("click", () => { openFactoryDefault(); });
  if (cancel) cancel.addEventListener("click", () => { closeFactoryDefault(); });
  if (erase) erase.addEventListener("click", () => { runFactoryDefaultConfirm(); });
  if (input) {
    input.addEventListener("input", () => { fdSyncEraseButton(); });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && window.FactoryDefaultModal && window.FactoryDefaultModal.confirmReady(input.value)) {
        event.preventDefault();
        runFactoryDefaultConfirm();
      }
    });
  }
  if (modal) {
    // Clicking the backdrop (outside the card) cancels.
    modal.addEventListener("mousedown", (event) => {
      if (event.target === modal) closeFactoryDefault();
    });
    // Esc cancels; keep focus inside the dialog while it is open.
    document.addEventListener("keydown", (event) => {
      if (!fdIsOpen()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeFactoryDefault();
        return;
      }
      if (event.key === "Tab") {
        const focusables = [fdEl("fd-btn-cancel"), fdEl("fd-confirm-input"), fdEl("fd-btn-erase")]
          .filter((el) => el && !el.disabled);
        if (!focusables.length) return;
        const active = document.activeElement;
        const idx = focusables.indexOf(active);
        event.preventDefault();
        const next = event.shiftKey
          ? focusables[(idx <= 0 ? focusables.length : idx) - 1]
          : focusables[(idx + 1) % focusables.length];
        if (next) next.focus();
      }
    });
  }
}

function onFieldClick(event) {
  const move = event.target.closest("[data-move]");
  if (!move) return;
  const row = event.target.closest(".field-row");
  if (!row) return;
  const kind = row.dataset.kind;
  const index = Number(row.dataset.index);
  const delta = Number(move.dataset.move);
  changeFields(kind, (list) => BriefFields.move(list, index, delta));
}

function onFieldToggle(event) {
  const box = event.target.closest("[data-toggle]");
  if (!box) return;
  const row = event.target.closest(".field-row");
  if (!row) return;
  const kind = row.dataset.kind;
  const id = box.getAttribute("data-toggle");
  changeFields(kind, (list) => BriefFields.setEnabled(list, id, box.checked));
}

function hookRendererErrors() {
  if (!native || !native.appendLog) return;
  window.addEventListener("error", (event) => {
    native.appendLog({
      level: "error",
      source: "settings",
      message: event && event.error && event.error.stack ? event.error.stack : (event && event.message),
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    native.appendLog({
      level: "error",
      source: "settings",
      message: event && event.reason ? event.reason : "unhandledrejection",
    });
  });
}

function requestedTab() {
  const hash = String(window.location.hash || "").replace(/^#/, "");
  const query = new URLSearchParams(window.location.search).get("tab");
  const raw = hash || query || "appearance";
  const name = TAB_ALIASES[raw] || raw;
  if (!document.querySelector(`.settings-panel[data-panel="${CSS.escape(name)}"]`)) return "appearance";
  return name;
}

function renderAbout() {
  const el = $("about-text");
  if (!el) return;
  el.innerHTML = "";
  const p1 = document.createElement("p");
  p1.textContent = "SENTRY Overlay is free software under the GNU GPL v3 (GPL-3.0-only), with no warranty. Source: https://github.com/Wild-Knight-Squadron/SENTRY-Overlay. Name reading is based on IRIS by Niteb1rd (GPL-3.0).";
  el.appendChild(p1);

  const p2 = document.createElement("p");
  p2.textContent = "SENTRY Overlay is an unofficial fan project and is not affiliated with Cloud Imperium Games or Roberts Space Industries. Star Citizen and Roberts Space Industries are trademarks of their owners.";
  el.appendChild(p2);

  const p3 = document.createElement("p");
  p3.textContent = "Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.";
  el.appendChild(p3);
}

function openNotices() {
  if (native && native.openNotices) {
    native.openNotices();
  } else if (native && native.invoke) {
    native.invoke("about:open-notices");
  }
}

async function init() {
  hookRendererErrors();
  bindUi();
  bindShareGroupForm();
  if (native && native.onSettingsTab) native.onSettingsTab((tab) => showTab(String(tab || "appearance")));
  showTab(requestedTab());
  if (native) {
    state.settings = await native.getSettings();
    if (window.SentryApi && SentryApi.applySettings) SentryApi.applySettings(state.settings);
    native.onSettings((next) => {
      state.settings = next;
      if (window.SentryApi && SentryApi.applySettings) SentryApi.applySettings(next);
      applyForm();
      if (Boolean(next.signedIn) !== state.signedIn) syncNavcom();
    });
    native.onUpdate(renderUpdate);
    renderUpdate(await native.getUpdate());
  } else if (bus) {
    bus.onmessage = (event) => {
      if (event.data && event.data.type === "settings" && event.data.settings) {
        state.settings = event.data.settings;
        applyForm();
      }
    };
  }
  applyForm();
  paintReleaseActionNote();
  if (shouldRefreshSourcesOnInit()) await refreshSources();
  else paintLinuxSourcePlaceholder();
  await syncNavcom();
  refreshReleaseList(false);
  requestAnimationFrame(fitWindow);
}

init();

if (typeof module !== "undefined" && module.exports) {
  module.exports.releaseChoiceTag = releaseChoiceTag;
  module.exports.releaseChoiceLabel = releaseChoiceLabel;
  module.exports.releaseOptionsHtml = releaseOptionsHtml;
  module.exports.releaseActionNote = releaseActionNote;
  module.exports.RELEASE_FOLLOW_LABEL = RELEASE_FOLLOW_LABEL;
}
