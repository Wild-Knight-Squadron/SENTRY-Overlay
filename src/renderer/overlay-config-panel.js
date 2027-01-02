// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.138 (OPT-138-10): one shared "Overlay Configuration" panel component.
 *
 * UMD renderer module (same pattern as hud-layout.js / intel-tags.js): it
 * runs in the browser and under plain node unit tests. It draws the
 * overlay-related settings from the shared model (OPT-138-06 overlayConfig
 * plus the mirrored hudEnabled / hudFeedTtlMs / configMode view fields) and
 * talks only through the injected api { get, patch, onChange }. It must not
 * know where it is mounted: the in-overlay Overlay Configuration window and
 * the control-panel Options tab both mount it later, unchanged.
 *
 * Exports:
 * TYPE_LABELS - detection type id -> display label
 * FIELD_IDS - info-field ids in default draw order
 * FIELD_LABELS - info-field id -> display label
 * ANCHORS_3X3 - the 3x3 anchor grid layout ("" = centre, name)
 * ANCHOR_LABELS - anchor id -> display label
 * LAYOUT_LABELS - layout id -> display label
 * SAMPLE_NAME - the fictional preview name (no player data)
 * FEED_TTL_OPTIONS - intel feed toast lifetime choices (ms -> label)
 * REP_VIEWS - community reputation view ids (public|private|combined)
 * REP_VIEW_LABELS - community reputation view id -> display label
 * REP_SIGNED_OUT_HINT - the hint shown while private/combined need a session
 * ON_TOP_HINT - the hint shown while the on-top switch is disabled
 * renderHtml(view, state) - pure: panel markup string from the model view
 * and the component state (open blocks, lastFields)
 * changeFromEvent(view, path, value, extra, state) - pure: patch for
 * overlayConfig:patch (null when not allowed)
 * changeFromState(state, typeId, change) - pure: state-only transition
 * ({ patch, state } or null); used for the block
 * toggle and the Add info remember path
 * mount(rootEl, api, opts) - event delegation on rootEl; re-renders on
 * every onChange without losing focus of the edited
 * control. opts (optional, 0.1.138 ticket 1084):
 * { onAddWidget, onRemoveWidget } are called with the
 * widget type id after a successful widget add/remove
 * patch, so a host that owns the widget layout (the
 * in-overlay Overlay Configuration window) can mirror
 * the change into its layout.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OverlayConfigPanel = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // Detection types in display order (mirrors src/main/overlay-config.js).
  const TYPE_IDS = ["globalChat", "party", "target", "nearby"];
  const TYPE_LABELS = Object.freeze({
    globalChat: "Global chat",
    party: "Party",
    target: "Target",
    nearby: "Nearby names",
  });

  // Intel feed toast lifetime. Mirrors game-window.js FEED_TTL_OPTIONS.
  const FEED_TTL_OPTIONS = Object.freeze([
    { ms: 8000, label: "8 seconds" },
    { ms: 60000, label: "1 minute" },
    { ms: 180000, label: "3 minutes" },
    { ms: 300000, label: "5 minutes" },
    { ms: 600000, label: "10 minutes" },
  ]);
  const DEFAULT_FEED_TTL_MS = 180000;

  // Overlay widget catalog. Mirrors HudLayout TYPES / DEFAULT_ITEMS:
  // id === type for both widgets; "contacts" and "feed" are the only types.
  const WIDGET_TYPES = Object.freeze(["contacts", "feed"]);
  const WIDGET_LABELS = Object.freeze({
    contacts: "Contact chips",
    feed: "Intel feed",
  });

  // Community reputation views (0.1.139, REP-139-36). Mirrors
  // src/main/overlay-config.js communityReputation.view: private and
  // combined need a NAVCOM-ID session.
  const REP_VIEWS = Object.freeze(["public", "private", "combined"]);
  const REP_VIEW_LABELS = Object.freeze({
    public: "Public",
    private: "Private",
    combined: "Combined",
  });
  const REP_SIGNED_OUT_HINT = "Sign in with NAVCOM-ID to use private or combined reputation";
  const REP_MAX_TAGS_MIN = 1;
  const REP_MAX_TAGS_MAX = 10;

  const ON_TOP_HINT = "Turn on config mode to change this";

  // Info fields (OPT-138-11): ids and display labels mirror the shared
  // model src/main/overlay-config.js FIELD_IDS. Issue appends the
  // nameplate-colour Stance field (unchecked by default like the rest).
  const FIELD_IDS = Object.freeze([
    "mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities",
    "rank", "party", "ship", "mapped", "nLinks", "time", "location",
    "stance",
  ]);
  const FIELD_LABELS = Object.freeze({
    mainOrg: "Main org",
    rank: "Org rank", party: "Party membership", ship: "Piloting",
    mapped: "Linked ships", nLinks: "Link count", time: "Last seen", location: "Location",
    auxOrgs: "Aux orgs",
    intelTags: "Intel tags",
    reputation: "Reputation",
    orgActivities: "Org activities",
    // Issue : the nameplate-colour Stance field.
    stance: "Stance",
  });

  // 3x3 anchor picker. "" is the centre cell: the name itself, not
  // clickable. Row-major order top to bottom.
  const ANCHORS_3X3 = Object.freeze([
    ["topLeft", "top", "topRight"],
    ["left", "", "right"],
    ["bottomLeft", "bottom", "bottomRight"],
  ]);
  const ANCHOR_LABELS = Object.freeze({
    top: "Top", bottom: "Bottom", left: "Left", right: "Right",
    topLeft: "Top left", topRight: "Top right",
    bottomLeft: "Bottom left", bottomRight: "Bottom right",
  });

  const LAYOUT_LABELS = Object.freeze({ stacked: "Stacked", inline: "Inline" });

  // Mirrors src/main/overlay-config.js ALLOWED_ANCHORS / ALLOWED_LAYOUTS.
  const ALLOWED_ANCHORS = Object.freeze([
    "top", "bottom", "left", "right", "topLeft", "topRight", "bottomLeft", "bottomRight",
  ]);
  const ALLOWED_LAYOUTS = Object.freeze(["stacked", "inline"]);

  // Fictional sample name for the live preview (no player data; see the
  // ticket test-data rule and ui-fixture.js).
  const SAMPLE_NAME = "SynthPilotA";
  const SAMPLE_LINES = Object.freeze([
    "SynthOrg Main",
    "Intel: salvage",
    "Rep 80",
  ]);
  // Issue : the observed-stance field has its own sample text (the
  // other SAMPLE_LINES would run out for a longer field list).
  const SAMPLE_LINES_BY_FIELD = Object.freeze({
    stance: "Ally",
  });

  const GAP_MIN = 0;
  const GAP_MAX = 24;
  const GAP_STEP = 1;

  // Mirrors src/main/overlay-config.js DEFAULT_TYPE_FIELDS: the order a
  // type gets when "Add info" turns on without a remembered choice (e.g.
  // a migrated empty slot book). The component mirrors the model
  // constants on purpose (same pattern as TYPE_IDS / FIELD_IDS).
  const DEFAULT_TYPE_FIELDS = Object.freeze({
    globalChat: Object.freeze(["mainOrg"]),
    party: Object.freeze(["mainOrg", "intelTags"]),
    target: Object.freeze(["mainOrg", "auxOrgs", "intelTags", "reputation", "orgActivities"]),
    nearby: Object.freeze(["mainOrg"]),
  });

  function boolOr(value, fallback) {
    return value === true || value === false ? value : fallback;
  }

  function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function esc(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
 * The on-top switch follows the OPT-138-04 policy: editable only while
 * the overlay is enabled AND config mode is on. The view carries the
 * same truthiness rule as window-policy.overlayOnTopEditable (Boolean
 * on both inputs), so no policy import is needed in the renderer.
 */
  function onTopEditable(view) {
    return Boolean(view && view.hudEnabled) && Boolean(view && view.configMode);
  }

  function configOf(view) {
    return isPlainObject(view && view.config) ? view.config : {};
  }

  function typeEnabled(view, typeId) {
    const config = configOf(view);
    const nameReader = isPlainObject(config.nameReader) ? config.nameReader : {};
    const types = isPlainObject(nameReader.types) ? nameReader.types : {};
    const type = isPlainObject(types[typeId]) ? types[typeId] : {};
    return boolOr(type.enabled, false);
  }

  function widgetList(view) {
    const config = configOf(view);
    const raw = Array.isArray(config.widgets) ? config.widgets : [];
    return raw.filter((item) => WIDGET_TYPES.includes(item));
  }

  function communityRepOf(view) {
    const config = configOf(view);
    return isPlainObject(config.communityReputation) ? config.communityReputation : {};
  }

  function typeConfigOf(view, typeId) {
    const config = configOf(view);
    const nameReader = isPlainObject(config.nameReader) ? config.nameReader : {};
    const types = isPlainObject(nameReader.types) ? nameReader.types : {};
    return isPlainObject(types[typeId]) ? types[typeId] : {};
  }

  /** The type's saved field order, filtered to known field ids. */
  function typeFields(view, typeId) {
    const raw = typeConfigOf(view, typeId).fields;
    const fields = Array.isArray(raw) ? raw : [];
    return fields.filter((field) => FIELD_IDS.includes(field));
  }

  /**
 * The full checklist state: every known field with checked = in-order.
 * In-order fields come first (draw order), unchecked fields after in
 * FIELD_IDS order. While "Add info" is off the checked set is the
 * remembered lastFields from the component state.
 */
  function fieldChecklist(view, state, typeId) {
    const on = typeFields(view, typeId);
    const checked = on.length ? on : (lastFields(state, typeId) || []);
    const rest = FIELD_IDS.filter((field) => !checked.includes(field));
    return checked.concat(rest).map((field) => ({ field, checked: checked.includes(field) }));
  }

  function typeAnchor(view, typeId) {
    const anchor = typeConfigOf(view, typeId).anchor;
    return typeof anchor === "string" && anchor ? anchor : "top";
  }

  function typeLayout(view, typeId) {
    const layout = typeConfigOf(view, typeId).layout;
    return layout === "inline" ? "inline" : "stacked";
  }

  function typeGapPx(view, typeId) {
    const n = Number(typeConfigOf(view, typeId).gapPx);
    if (!Number.isFinite(n)) return 4;
    return Math.min(GAP_MAX, Math.max(GAP_MIN, Math.trunc(n)));
  }

  // Issue : the small stance marker switch (off by default).
  function typeStanceMarker(view, typeId) {
    return typeConfigOf(view, typeId).stanceMarker === true;
  }

  function blockState(state, typeId) {
    const src = isPlainObject(state) ? state : {};
    const blocks = isPlainObject(src.blocks) ? src.blocks : {};
    return isPlainObject(blocks[typeId]) ? blocks[typeId] : {};
  }

  function isOpen(state, typeId) {
    return blockState(state, typeId).open === true;
  }

  /** Remembered field choice while "Add info" is off (component state). */
  function lastFields(state, typeId) {
    const remembered = blockState(state, typeId).lastFields;
    if (!Array.isArray(remembered)) return null;
    const fields = remembered.filter((field) => FIELD_IDS.includes(field));
    return fields.length ? fields : null;
  }

  /** Fields that must be checked for this type right now. */
  function displayFields(view, state, typeId) {
    const fields = typeFields(view, typeId);
    if (fields.length) return fields;
    const remembered = lastFields(state, typeId);
    return remembered || [];
  }

  function renderAnchorPicker(view, state, typeId) {
    const anchor = typeAnchor(view, typeId);
    const disabled = !typeEnabled(view, typeId);
    const cells = [];
    for (const row of ANCHORS_3X3) {
      for (const cell of row) {
        if (!cell) {
          cells.push('<span class="ocp-anchor-center" aria-hidden="true"></span>');
          continue;
        }
        const selected = cell === anchor;
        cells.push(
          `<button type="button" class="ocp-anchor${selected ? " ocp-anchor-selected" : ""}"` +
          ` data-oc="overlayConfig.nameReader.types.${typeId}.anchor"` +
          ` data-anchor="${cell}" aria-label="${esc(ANCHOR_LABELS[cell])}"` +
          ` aria-pressed="${selected ? "true" : "false"}"${disabled ? " disabled" : ""}` +
          `>${esc(ANCHOR_LABELS[cell])}</button>`
        );
      }
    }
    return '<div class="ocp-anchor-grid" data-ocp-anchor-grid="' + esc(typeId) + '">' + cells.join("") + "</div>";
  }

  function renderFieldList(view, state, typeId) {
    const typeOff = disabledType(view, typeId);
    const checklist = fieldChecklist(view, state, typeId);
    const checkedCount = checklist.filter((entry) => entry.checked).length;
    // The checked entries come first in draw order: checked index i is
    // first when i === 0 and last when i === checkedCount - 1.
    let checkedIndex = 0;
    const rows = checklist.map((entry) => {
      const field = entry.field;
      const label = FIELD_LABELS[field];
      let moveButtons = "";
      if (entry.checked) {
        const upDisabled = checkedIndex === 0;
        const downDisabled = checkedIndex === checkedCount - 1;
        checkedIndex += 1;
        moveButtons =
          `<span class="ocp-field-actions">` +
          `<button type="button" class="ocp-btn" data-oc="overlayConfig.nameReader.types.${typeId}.fields.move" data-field="${esc(field)}" data-dir="up" aria-label="Move ${esc(label)} up"${upDisabled ? " disabled" : ""}>Up</button>` +
          `<button type="button" class="ocp-btn" data-oc="overlayConfig.nameReader.types.${typeId}.fields.move" data-field="${esc(field)}" data-dir="down" aria-label="Move ${esc(label)} down"${downDisabled ? " disabled" : ""}>Down</button>` +
          "</span>";
      }
      return (
        '<div class="ocp-field-row" data-ocp-field="' + esc(field) + '">' +
        `<label class="ocp-field-label"><input type="checkbox" data-oc="overlayConfig.nameReader.types.${typeId}.fields" data-field="${esc(field)}"${entry.checked ? " checked" : ""}${typeOff ? " disabled" : ""}>` +
        `<span class="ocp-label">${esc(label)}</span></label>` +
        moveButtons + "</div>"
      );
    }).join("");
    return '<div class="ocp-field-list" data-ocp-field-list="' + esc(typeId) + '">' + rows + "</div>";
  }

  function renderPreview(view, state, typeId) {
    // The preview follows the model: Add info off (empty fields) draws
    // only the name, whatever is remembered in the component state.
    const fields = typeFields(view, typeId);
    const anchor = typeAnchor(view, typeId);
    const layout = typeLayout(view, typeId);
    const gap = typeGapPx(view, typeId);
    const lines = fields
      .map((field, index) => SAMPLE_LINES_BY_FIELD[field] || SAMPLE_LINES[index % SAMPLE_LINES.length])
      .map((text) => `<span class="ocp-preview-line">${esc(text)}</span>`);
    const body = lines.length
      ? '<span class="ocp-preview-info" style="gap:' + gap + 'px"' +
        (layout === "inline" ? " data-inline" : " data-stacked") + ">" + lines.join("") + "</span>"
      : '<span class="ocp-preview-info ocp-preview-info-empty">Name only</span>';
    return (
      '<div class="ocp-preview ocp-preview-' + esc(anchor) + '" data-ocp-preview="' + esc(typeId) + '">' +
      '<span class="ocp-preview-name">' + esc(SAMPLE_NAME) + "</span>" + body + "</div>"
    );
  }

  function disabledType(view, typeId) {
    return !typeEnabled(view, typeId);
  }

  function renderTypeBlock(view, state, typeId) {
    const config = configOf(view);
    const nameReader = isPlainObject(config.nameReader) ? config.nameReader : {};
    const masterOn = boolOr(nameReader.enabled, true);
    const open = isOpen(state, typeId);
    const typeOn = typeEnabled(view, typeId);
    // The Add info switch and the info controls follow the MODEL fields:
    // off (empty fields) draws only the name; the remembered choice lives
    // in component state and only feeds the restore path.
    const modelFields = typeFields(view, typeId);
    const addInfo = modelFields.length > 0;
    const fields = addInfo ? modelFields : [];
    const gap = typeGapPx(view, typeId);
    const layout = typeLayout(view, typeId);
    const locked = !masterOn;
    const parts = [];
    parts.push(
      '<div class="ocp-type-block" data-ocp-type-block="' + esc(typeId) + '"' +
      (open ? "" : " data-collapsed") + ">"
    );
    parts.push(
      '<button type="button" class="ocp-type-toggle" data-ocp-type-toggle="' + esc(typeId) + '"' +
      ' aria-expanded="' + (open ? "true" : "false") + '">' +
      esc(TYPE_LABELS[typeId]) + "</button>"
    );
    parts.push(
      '<div class="ocp-type-body"' + (open ? "" : " hidden") + '>'
    );
    // (a) Add info switch. Off = the type draws only the name; the old
    // choice is remembered in component state (lastFields). This switch
    // is a component-state control (data-ocp-add-info), never a model path.
    parts.push(
      '<div class="ocp-row" data-ocp-row="' + esc(typeId) + '.addInfo">' +
      `<label class="ocp-row-type-label">` +
      `<input type="checkbox" data-ocp-add-info="${esc(typeId)}"${addInfo ? " checked" : ""}${locked || !typeOn ? " disabled" : ""}>` +
      `<span class="ocp-label">Add info</span></label>` +
      (typeOn ? "" : '<div class="ocp-hint" data-ocp-hint="' + esc(typeId) + '.addInfo">Turn on this type first</div>') +
      "</div>"
    );
    if (addInfo) {
      // (b) field checklist with up/down order buttons.
      parts.push(renderFieldList(view, state, typeId));
      // (c) 3x3 anchor picker.
      parts.push(renderAnchorPicker(view, state, typeId));
      // (d) Stacked / Inline selector.
      const layoutOptions = Object.keys(LAYOUT_LABELS).map((id) => (
        `<option value="${esc(id)}"${id === layout ? " selected" : ""}>${esc(LAYOUT_LABELS[id])}</option>`
      )).join("");
      parts.push(
        '<div class="ocp-row" data-ocp-row-layout="' + esc(typeId) + '">' +
        '<label class="ocp-label" for="ocp-layout-' + esc(typeId) + '">Layout</label>' +
        `<select id="ocp-layout-${esc(typeId)}" data-oc="overlayConfig.nameReader.types.${typeId}.layout"${locked || !typeOn ? " disabled" : ""}>${layoutOptions}</select>` +
        "</div>"
      );
      // (e) gap slider 0-24 px.
      parts.push(
        '<div class="ocp-row" data-ocp-row-gap="' + esc(typeId) + '">' +
        '<label class="ocp-label" for="ocp-gap-' + esc(typeId) + '">Gap</label>' +
        `<input type="range" min="${GAP_MIN}" max="${GAP_MAX}" step="${GAP_STEP}" value="${gap}"` +
        ` data-oc="overlayConfig.nameReader.types.${typeId}.gapPx"${locked || !typeOn ? " disabled" : ""}>` +
        `<span class="ocp-gap-value" data-ocp-gap-value="${esc(typeId)}">${gap} px</span>` +
        "</div>"
      );
      // (f) Issue : the small stance marker switch (per type, off by
      // default). A plain checkbox row on the model path; changeFromEvent
      // maps it to a per-type { stanceMarker } patch.
      const markerOn = typeStanceMarker(view, typeId);
      parts.push(
        '<div class="ocp-row" data-ocp-row-stance-marker="' + esc(typeId) + '">' +
        checkboxRow(
          `overlayConfig.nameReader.types.${typeId}.stanceMarker`,
          "Stance marker",
          markerOn,
          locked || !typeOn,
          "Show a small coloured dot next to the name from the nameplate colour (needs the name reader)."
        ) +
        "</div>"
      );
    }
    // Live preview: mock name + sample info lines at the chosen anchor
    // and layout. Plain HTML/CSS, no overlay needed.
    parts.push(renderPreview(view, state, typeId));
    parts.push("</div></div>");
    return parts.join("");
  }

  // ─── pure markup ───

  function checkboxRow(path, label, checked, disabled, hint) {
    const attrs = disabled ? " disabled" : "";
    const hintHtml = hint
      ? `<div class="ocp-hint" data-ocp-hint="${esc(path)}"${disabled ? "" : " hidden"}>${esc(hint)}</div>`
      : "";
    return (
      `<label class="ocp-row" data-ocp-row="${esc(path)}">` +
      `<input type="checkbox" data-oc="${esc(path)}"${checked ? " checked" : ""}${attrs}>` +
      `<span class="ocp-label">${esc(label)}</span>` +
      hintHtml +
      `</label>`
    );
  }

  function renderOverlaySection(view) {
    const config = configOf(view);
    const hudEnabled = boolOr(view && view.hudEnabled, false);
    const onTop = boolOr(config.onTop, true);
    const editable = onTopEditable(view);
    const parts = [];
    parts.push('<section class="ocp-section" data-ocp-section="overlay">');
    parts.push('<h3 class="ocp-heading">Overlay</h3>');
    parts.push(checkboxRow("hudEnabled", "Enable in-game HUD", hudEnabled, false, ""));
    parts.push(checkboxRow("overlayConfig.onTop", "Keep overlay on top", onTop, !editable, ON_TOP_HINT));
    const ttl = Number(view && view.hudFeedTtlMs) || DEFAULT_FEED_TTL_MS;
    const options = FEED_TTL_OPTIONS.map((opt) => (
      `<option value="${opt.ms}"${opt.ms === ttl ? " selected" : ""}>${esc(opt.label)}</option>`
    )).join("");
    parts.push(
      '<div class="ocp-row" data-ocp-row="hudFeedTtlMs">' +
      '<label class="ocp-label" for="ocp-feed-ttl">Intel feed toast lifetime</label>' +
      `<select id="ocp-feed-ttl" data-oc="hudFeedTtlMs">${options}</select>` +
      "</div>"
    );
    const widgets = widgetList(view);
    const widgetRows = WIDGET_TYPES.map((typeId) => {
      const present = widgets.includes(typeId);
      const label = WIDGET_LABELS[typeId];
      const control = present
        ? `<button type="button" class="ocp-btn" data-oc="overlayConfig.widgets.remove" data-widget="${typeId}">Remove</button>`
        : `<button type="button" class="ocp-btn" data-oc="overlayConfig.widgets.add" data-widget="${typeId}">Add</button>`;
      const state = present ? "shown" : "hidden";
      return (
        `<div class="ocp-row" data-ocp-widget="${typeId}">` +
        `<span class="ocp-label">${esc(label)}</span>` +
        `<span class="ocp-widget-state" data-ocp-widget-state="${typeId}">${state}</span>` +
        `<span class="ocp-widget-actions">${control}</span>` +
        "</div>"
      );
    }).join("");
    parts.push(
      '<div class="ocp-row" data-ocp-row="overlayConfig.widgets">' +
      '<span class="ocp-label">Widgets</span>' +
      "</div>" + widgetRows
    );
    parts.push("</section>");
    return parts.join("");
  }

  function renderNameReaderSection(view, state) {
    const config = configOf(view);
    const nameReader = isPlainObject(config.nameReader) ? config.nameReader : {};
    const masterOn = boolOr(nameReader.enabled, true);
    const parts = [];
    parts.push('<section class="ocp-section" data-ocp-section="nameReader">');
    parts.push('<h3 class="ocp-heading">Name reader overlay</h3>');
    parts.push(checkboxRow("overlayConfig.nameReader.enabled", "Show name tags", masterOn, false, ""));
    for (const typeId of TYPE_IDS) {
      const label = TYPE_LABELS[typeId];
      const on = typeEnabled(view, typeId);
      const disabled = !masterOn;
      parts.push(
        '<div class="ocp-row ocp-row-type">' +
        `<label class="ocp-row-type-label"${disabled ? " data-ocp-disabled" : ""}>` +
        `<input type="checkbox" data-oc="overlayConfig.nameReader.types.${typeId}.enabled"${on ? " checked" : ""}${disabled ? " disabled" : ""}>` +
        `<span class="ocp-label">${esc(label)}</span>` +
        "</label>" +
        "</div>"
      );
      // Per-type info block: fields, order, anchor, layout, gap, preview.
      parts.push(renderTypeBlock(view, state, typeId));
    }
    parts.push("</section>");
    return parts.join("");
  }

  function renderCommunityReputationSection(view) {
    const rep = communityRepOf(view);
    const enabled = boolOr(rep.enabled, false);
    const signedIn = Boolean(view && view.signedIn);
    const viewId = REP_VIEWS.includes(rep.view) ? rep.view : "public";
    const parts = [];
    parts.push('<section class="ocp-section" data-ocp-section="communityReputation">');
    parts.push('<h3 class="ocp-heading">Community reputation</h3>');
    parts.push('<p class="ocp-hint">Show community reputation for players you see in game. Off by default.</p>');
    parts.push(checkboxRow("overlayConfig.communityReputation.enabled", "Enable community reputation", enabled, false, ""));
    // The view selector is only usable while the feature is on; private and
    // combined additionally need a NAVCOM-ID session.
    const selectDisabled = !enabled || !signedIn;
    const options = REP_VIEWS.map((id) => {
      const needsSignIn = id !== "public" && !signedIn;
      return `<option value="${esc(id)}"${id === viewId ? " selected" : ""}${needsSignIn ? " disabled" : ""}>${esc(REP_VIEW_LABELS[id])}${needsSignIn ? " (sign in required)" : ""}</option>`;
    }).join("");
    parts.push(
      '<div class="ocp-row" data-ocp-row="overlayConfig.communityReputation.view">' +
      '<label class="ocp-label" for="ocp-rep-view">View</label>' +
      `<select id="ocp-rep-view" data-oc="overlayConfig.communityReputation.view"${selectDisabled ? " disabled" : ""}>${options}</select>` +
      "</div>"
    );
    parts.push('<div class="ocp-hint" data-ocp-hint="overlayConfig.communityReputation.view"' + (signedIn ? " hidden" : "") + '>' + esc(REP_SIGNED_OUT_HINT) + '</div>');
    parts.push(checkboxRow("overlayConfig.communityReputation.showScore", "Show reputation score", boolOr(rep.showScore, true), !enabled, ""));
    parts.push(checkboxRow("overlayConfig.communityReputation.showConfidence", "Show confidence", boolOr(rep.showConfidence, true), !enabled, ""));
    parts.push(checkboxRow("overlayConfig.communityReputation.showPlaystyleTags", "Show playstyle tags", boolOr(rep.showPlaystyleTags, true), !enabled, ""));
    parts.push(checkboxRow("overlayConfig.communityReputation.showConductTags", "Show conduct tags", boolOr(rep.showConductTags, true), !enabled, ""));
    const maxTags = Number(rep.maxTags) || 3;
    parts.push(
      '<div class="ocp-row" data-ocp-row="overlayConfig.communityReputation.maxTags">' +
      '<label class="ocp-label" for="ocp-rep-max-tags">Maximum tags</label>' +
      `<input id="ocp-rep-max-tags" type="number" min="${REP_MAX_TAGS_MIN}" max="${REP_MAX_TAGS_MAX}" step="1" data-oc="overlayConfig.communityReputation.maxTags" value="${esc(maxTags)}"${!enabled ? " disabled" : ""}>` +
      "</div>"
    );
    parts.push("</section>");
    return parts.join("");
  }

  function renderErrorBox(message) {
    if (!message) return '<div class="ocp-error" data-ocp-error hidden></div>';
    return `<div class="ocp-error" data-ocp-error>${esc(message)}</div>`;
  }

  /**
 * renderHtml(view): pure markup string for the whole panel. A missing or
 * late view renders the Loading state. Every control carries data-oc
 * with the model path it edits.
 */
  function renderHtml(view, state) {
    if (!isPlainObject(view)) {
      return '<div class="ocp ocp-loading" data-ocp-loading>Loading</div>';
    }
    const error = typeof view.error === "string" && view.error ? view.error : "";
    return (
      '<div class="ocp" data-ocp-panel>' +
      renderOverlaySection(view) +
      renderNameReaderSection(view, state) +
      renderCommunityReputationSection(view) +
      renderErrorBox(error) +
      "</div>"
    );
  }

  // ─── pure patch mapping ───

  /**
 * changeFromEvent(view, path, value): the patch for overlayConfig:patch,
 * or null when the change is not allowed:
 * - "hudEnabled" -> { hudEnabled: <bool> }
 * - "hudFeedTtlMs" -> { hudFeedTtlMs: <number> }
 * - "overlayConfig.onTop" -> { overlayConfig: { onTop } };
 * null while the view is not editable (on-top outside config mode)
 * - "overlayConfig.widgets.add/remove" -> { overlayConfig: { widgets } }
 * with data-widget; add is idempotent, remove drops the id
 * - "overlayConfig.nameReader.enabled" -> nested patch, master only
 * - "overlayConfig.nameReader.types.<t>.enabled" -> nested patch; null
 * while the master is off (the switch is disabled then)
 * OPT-138-11 per-type info paths (value/extra carry the control data):
 * - "overlayConfig.nameReader.types.<t>.fields" (checkbox, extra.field
 * is the field id) -> nested patch toggling the field in the draw
 * order. Removing the last field is refused here (null): use
 * changeFromState("removeLastField") so the order is remembered.
 * - "overlayConfig.nameReader.types.<t>.fields.move" (extra.field and
 * extra.dir = "up"|"down") -> nested patch with the field swapped;
 * null at the ends of the list (the buttons are disabled then)
 * - "overlayConfig.nameReader.types.<t>.anchor" (extra.anchor) ->
 * nested patch; null for the centre cell (the name itself)
 * - "overlayConfig.nameReader.types.<t>.layout" -> nested patch
 * - "overlayConfig.nameReader.types.<t>.gapPx" -> nested patch, the
 * value clamped to 0..24
 * - "overlayConfig.nameReader.types.<t>.toggle" and the Add info
 * switch are component-state paths: changeFromEvent returns null
 * for them; use changeFromState (see above)
 * Community reputation (0.1.139, REP-139-36):
 * - "overlayConfig.communityReputation.enabled" -> nested patch
 * - "overlayConfig.communityReputation.view" -> nested patch; null
 * for unknown views and for private/combined while signed out
 * - "overlayConfig.communityReputation.showScore/showConfidence/
 * showPlaystyleTags/showConductTags" -> nested boolean patches
 * - "overlayConfig.communityReputation.maxTags" -> nested patch,
 * the value truncated and refused outside 1..10
 * - any other path -> null
 */
  function changeFromEvent(view, path, value, extra, state) {
    if (!isPlainObject(view)) return null;
    if (typeof path !== "string" || !path) return null;
    // Keep old callers working: extra may be a widget type string.
    const extraObj = isPlainObject(extra) ? extra : {};
    const widgetType = typeof extra === "string" ? extra : extraObj.widgetType || extraObj.widget;
    if (path === "hudEnabled") {
      if (typeof value !== "boolean") return null;
      return { hudEnabled: value };
    }
    if (path === "hudFeedTtlMs") {
      const ms = Number(value);
      if (!FEED_TTL_OPTIONS.some((opt) => opt.ms === ms)) return null;
      return { hudFeedTtlMs: ms };
    }
    if (path === "overlayConfig.onTop") {
      if (typeof value !== "boolean") return null;
      if (!onTopEditable(view)) return null;
      return { overlayConfig: { onTop: value } };
    }
    if (path === "overlayConfig.widgets.add" || path === "overlayConfig.widgets.remove") {
      if (!WIDGET_TYPES.includes(widgetType)) return null;
      const widgets = widgetList(view);
      const has = widgets.includes(widgetType);
      if (path === "overlayConfig.widgets.add" && has) return null;
      if (path === "overlayConfig.widgets.remove" && !has) return null;
      const next = path === "overlayConfig.widgets.add"
        ? widgets.concat([widgetType])
        : widgets.filter((item) => item !== widgetType);
      return { overlayConfig: { widgets: next } };
    }
    if (path === "overlayConfig.nameReader.enabled") {
      if (typeof value !== "boolean") return null;
      return { overlayConfig: { nameReader: { enabled: value } } };
    }
    // Community reputation (0.1.139, REP-139-36).
    if (path === "overlayConfig.communityReputation.enabled") {
      if (typeof value !== "boolean") return null;
      return { overlayConfig: { communityReputation: { enabled: value } } };
    }
    if (path === "overlayConfig.communityReputation.view") {
      if (!REP_VIEWS.includes(value)) return null;
      // private and combined are only usable while signed in; a signed-out
      // user keeps public (the option is disabled in the UI anyway).
      if (value !== "public" && !Boolean(view && view.signedIn)) return null;
      return { overlayConfig: { communityReputation: { view: value } } };
    }
    if (path === "overlayConfig.communityReputation.showScore"
      || path === "overlayConfig.communityReputation.showConfidence"
      || path === "overlayConfig.communityReputation.showPlaystyleTags"
      || path === "overlayConfig.communityReputation.showConductTags") {
      if (typeof value !== "boolean") return null;
      const leaf = path.split(".")[2];
      return { overlayConfig: { communityReputation: { [leaf]: value } } };
    }
    if (path === "overlayConfig.communityReputation.maxTags") {
      const n = Math.trunc(Number(value));
      if (!Number.isFinite(n) || n < REP_MAX_TAGS_MIN || n > REP_MAX_TAGS_MAX) return null;
      return { overlayConfig: { communityReputation: { maxTags: n } } };
    }
    const typeMatch = /^overlayConfig\.nameReader\.types\.([a-zA-Z]+)\.enabled$/.exec(path);
    if (typeMatch) {
      const typeId = typeMatch[1];
      if (!TYPE_IDS.includes(typeId)) return null;
      if (typeof value !== "boolean") return null;
      const config = configOf(view);
      const nameReader = isPlainObject(config.nameReader) ? config.nameReader : {};
      if (!boolOr(nameReader.enabled, true)) return null;
      return { overlayConfig: { nameReader: { types: { [typeId]: { enabled: value } } } } };
    }
    // OPT-138-11: per-type info paths. `state` is the component state
    // (open blocks + lastFields); it only feeds the Add-info remember path.
    const infoMatch = /^overlayConfig\.nameReader\.types\.([a-zA-Z]+)\.(fields|toggle|anchor|layout|gapPx|stanceMarker)(\.move|\.remember)?$/.exec(path);
    if (infoMatch) {
      const typeId = infoMatch[1];
      const leaf = infoMatch[2];
      const sub = infoMatch[3] || "";
      if (!TYPE_IDS.includes(typeId)) return null;
      if (leaf === "toggle") return null; // component state, never a patch
      const config = configOf(view);
      const nameReader = isPlainObject(config.nameReader) ? config.nameReader : {};
      if (!boolOr(nameReader.enabled, true)) return null;
      const typeLeaf = (leafPatch) => ({
        overlayConfig: { nameReader: { types: { [typeId]: leafPatch } } },
      });
      if (leaf === "fields") {
        if (sub === ".remember") {
          // The Add info switch is component state (remember path):
          // changeFromEvent never patches it.
          return null;
        }
        if (sub === ".move") {
          const field = extraObj.field;
          if (!FIELD_IDS.includes(field)) return null;
          const dir = extraObj.dir;
          if (dir !== "up" && dir !== "down") return null;
          const fields = typeFields(view, typeId);
          const index = fields.indexOf(field);
          if (index === -1) return null;
          const nextIndex = dir === "up" ? index - 1 : index + 1;
          // First up and last down are no-ops (the buttons are disabled).
          if (nextIndex < 0 || nextIndex >= fields.length) return null;
          const next = fields.slice();
          [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
          return typeLeaf({ fields: next });
        }
        // Checkbox toggle: add or drop one field in the draw order.
        const field = extraObj.field;
        if (!FIELD_IDS.includes(field)) return null;
        const fields = typeFields(view, typeId);
        const has = fields.includes(field);
        let next;
        if (has) {
          if (fields.length === 1) {
            // Removing the last field is the Add info remember path
            // (changeFromState "removeLastField"), not a plain patch.
            return null;
          }
          next = fields.filter((item) => item !== field);
        } else {
          // Checked fields rejoin the remembered order when Add info is
          // off; otherwise the field is appended to the current order.
          const remembered = lastFields(state, typeId);
          next = remembered && remembered.includes(field)
            ? remembered.filter((item) => item !== field).concat([field])
            : fields.concat([field]);
        }
        return typeLeaf({ fields: next });
      }
      if (leaf === "anchor") {
        const anchor = extraObj.anchor;
        if (typeof anchor !== "string" || !anchor) return null;
        if (!ALLOWED_ANCHORS.includes(anchor)) return null;
        return typeLeaf({ anchor });
      }
      if (leaf === "layout") {
        if (typeof value !== "string" || !ALLOWED_LAYOUTS.includes(value)) return null;
        return typeLeaf({ layout: value });
      }
      if (leaf === "gapPx") {
        const n = Number(value);
        if (!Number.isFinite(n)) return null;
        const clamped = Math.min(GAP_MAX, Math.max(GAP_MIN, Math.trunc(n)));
        return typeLeaf({ gapPx: clamped });
      }
      // Issue : the small stance marker switch (per type, off by default).
      if (leaf === "stanceMarker") {
        if (typeof value !== "boolean") return null;
        return typeLeaf({ stanceMarker: value });
      }
    }
    return null;
  }

  /**
 * changeFromState(state, typeId, change): component-state transitions
 * that never (only) go through the model. Returns { patch, state } or
 * null when the change is not allowed:
 * - change "toggle": open/close the block; patch null.
 * - change "addInfo" with { on: true }: restore the remembered
 * lastFields (patch sets them as the type's fields). Not allowed
 * when nothing was remembered.
 * - change "addInfo" with { on: false }: empty the fields and
 * remember the current order in the state.
 * - change "removeLastField": the last checked field was removed;
 * empty the fields and remember the order.
 */
  function changeFromState(state, typeId, change, options) {
    if (!TYPE_IDS.includes(typeId)) return null;
    const src = isPlainObject(state) ? state : {};
    const blocks = isPlainObject(src.blocks) ? src.blocks : {};
    const block = isPlainObject(blocks[typeId]) ? blocks[typeId] : {};
    const opts = isPlainObject(options) ? options : {};
    if (change === "toggle") {
      return {
        patch: null,
        state: { ...src, blocks: { ...blocks, [typeId]: { ...block, open: block.open !== true } } },
      };
    }
    if (change === "addInfo") {
      if (typeof opts.on !== "boolean") return null;
      if (opts.on) {
        const remembered = Array.isArray(block.lastFields)
          ? block.lastFields.filter((field) => FIELD_IDS.includes(field))
          : [];
        // No remembered choice (e.g. a migrated empty slot book): fall
        // back to the type's default field order so the switch always
        // has something to restore.
        const restore = remembered.length
          ? remembered
          : (DEFAULT_TYPE_FIELDS[typeId] || []).slice();
        if (!restore.length) return null;
        return {
          patch: { overlayConfig: { nameReader: { types: { [typeId]: { fields: restore } } } } },
          state: { ...src, blocks: { ...blocks, [typeId]: { ...block, lastFields: null } } },
        };
      }
      // Turn off: the caller passes the current fields to remember.
      const current = Array.isArray(opts.current) ? opts.current : [];
      return {
        patch: { overlayConfig: { nameReader: { types: { [typeId]: { fields: [] } } } } },
        state: { ...src, blocks: { ...blocks, [typeId]: { ...block, lastFields: current.slice() } } },
      };
    }
    if (change === "removeLastField") {
      const current = Array.isArray(opts.current) ? opts.current : [];
      return {
        patch: { overlayConfig: { nameReader: { types: { [typeId]: { fields: [] } } } } },
        state: { ...src, blocks: { ...blocks, [typeId]: { ...block, lastFields: current.slice() } } },
      };
    }
    return null;
  }

  // ─── mounting ───

  function findControl(rootEl, path) {
    if (!rootEl || typeof rootEl.querySelector !== "function") return null;
    return rootEl.querySelector(`[data-oc="${path}"]`);
  }

  function findWidgetRow(rootEl, typeId) {
    if (!rootEl || typeof rootEl.querySelector !== "function") return null;
    return rootEl.querySelector(`[data-ocp-widget="${typeId}"]`);
  }

  function setValue(control, value) {
    if (!control) return;
    if (control.type === "checkbox") control.checked = Boolean(value);
    else if (typeof control.value !== "undefined") control.value = String(value);
  }

  function setWidgetRow(rootEl, typeId, present) {
    const row = findWidgetRow(rootEl, typeId);
    if (!row) return;
    const state = row.querySelector(`[data-ocp-widget-state="${typeId}"]`);
    const actions = row.querySelector(".ocp-widget-actions");
    if (state) state.textContent = present ? "shown" : "hidden";
    // The button is rebuilt from the root's own document when available so
    // the component stays host-agnostic (and testable without a DOM).
    const doc = (rootEl && typeof rootEl.ownerDocument !== "undefined" && rootEl.ownerDocument)
      || (typeof document !== "undefined" ? document : null);
    if (!actions || !doc || typeof doc.createElement !== "function") return;
    const button = actions.querySelector("button");
    if (!button) return;
    const next = doc.createElement("button");
    next.type = "button";
    next.className = "ocp-btn";
    next.setAttribute("data-oc", present
      ? "overlayConfig.widgets.remove" : "overlayConfig.widgets.add");
    next.setAttribute("data-widget", typeId);
    next.textContent = present ? "Remove" : "Add";
    if (button.replaceWith) button.replaceWith(next);
    else if (typeof actions.replaceChild === "function") actions.replaceChild(next, button);
  }

  /**
 * Patch one control in place (never replacing the node being edited) so
 * focus and in-progress interaction survive the onChange re-render.
 */
  function syncControls(rootEl, view, state) {
    if (!isPlainObject(view) || !rootEl) return;
    setValue(findControl(rootEl, "hudEnabled"), boolOr(view.hudEnabled, false));
    const onTopControl = findControl(rootEl, "overlayConfig.onTop");
    const editable = onTopEditable(view);
    if (onTopControl) {
      setValue(onTopControl, boolOr(configOf(view).onTop, true));
      if (editable) onTopControl.disabled = false;
      else onTopControl.disabled = true;
    }
    const hint = rootEl.querySelector('[data-ocp-hint="overlayConfig.onTop"]');
    if (hint) {
      if (editable) hint.hidden = true;
      else { hint.hidden = false; hint.textContent = ON_TOP_HINT; }
    }
    setValue(findControl(rootEl, "hudFeedTtlMs"),
      Number(view.hudFeedTtlMs) || DEFAULT_FEED_TTL_MS);
    const widgets = widgetList(view);
    for (const typeId of WIDGET_TYPES) {
      setWidgetRow(rootEl, typeId, widgets.includes(typeId));
    }
    const master = boolOr(configOf(view).nameReader && configOf(view).nameReader.enabled, true);
    setValue(findControl(rootEl, "overlayConfig.nameReader.enabled"), master);
    for (const typeId of TYPE_IDS) {
      const control = findControl(rootEl, `overlayConfig.nameReader.types.${typeId}.enabled`);
      if (!control) continue;
      const on = typeEnabled(view, typeId);
      setValue(control, on);
      control.disabled = !master;
      // OPT-138-11: the per-type block follows the saved model values.
      const addInfo = rootEl.querySelector(`[data-ocp-add-info="${typeId}"]`);
      if (addInfo) {
        setValue(addInfo, typeFields(view, typeId).length > 0);
        addInfo.disabled = !master || !on;
      }
      const layout = rootEl.querySelector(`[data-oc="overlayConfig.nameReader.types.${typeId}.layout"]`);
      if (layout) {
        layout.value = typeLayout(view, typeId);
        layout.disabled = !master || !on;
      }
      const gap = rootEl.querySelector(`[data-oc="overlayConfig.nameReader.types.${typeId}.gapPx"]`);
      if (gap) {
        gap.value = String(typeGapPx(view, typeId));
        gap.disabled = !master || !on;
        const gapValue = rootEl.querySelector(`[data-ocp-gap-value="${typeId}"]`);
        if (gapValue) gapValue.textContent = `${typeGapPx(view, typeId)} px`;
      }
      // Anchor picker: mark the saved anchor.
      const anchor = typeAnchor(view, typeId);
      const grid = rootEl.querySelector(`[data-ocp-anchor-grid="${typeId}"]`);
      if (grid) {
        for (const cell of grid.children) {
          const cellAnchor = cell.getAttribute("data-anchor");
          if (!cellAnchor) continue;
          const selected = cellAnchor === anchor;
          if (cell.className !== undefined) {
            cell.className = selected ? "ocp-anchor ocp-anchor-selected" : "ocp-anchor";
          }
          if (cell.setAttribute) {
            cell.setAttribute("aria-pressed", selected ? "true" : "false");
            if (!master || !on) cell.setAttribute("disabled", "disabled");
            else cell.removeAttribute("disabled");
          }
        }
      }
      // Field checklist: checked states + move-button disabled ends.
      const list = rootEl.querySelector(`[data-ocp-field-list="${typeId}"]`);
      if (list) {
        const checklist = fieldChecklist(view, state, typeId);
        const checkedCount = checklist.filter((entry) => entry.checked).length;
        let checkedIndex = 0;
        for (const row of list.children) {
          const field = row.getAttribute("data-ocp-field");
          if (!field) continue;
          const entry = checklist.find((item) => item.field === field);
          if (!entry) continue;
          const checkbox = row.querySelector(`[data-oc="overlayConfig.nameReader.types.${typeId}.fields"]`);
          if (checkbox) {
            checkbox.checked = entry.checked;
            checkbox.disabled = !master || !on;
          }
          const up = row.querySelector('[data-dir="up"]');
          const down = row.querySelector('[data-dir="down"]');
          if (entry.checked) {
            if (up) up.disabled = checkedIndex === 0;
            if (down) down.disabled = checkedIndex === checkedCount - 1;
            checkedIndex += 1;
          }
        }
      }
    }
    // Community reputation section (0.1.139, REP-139-36).
    const rep = communityRepOf(view);
    const repEnabled = boolOr(rep.enabled, false);
    setValue(findControl(rootEl, "overlayConfig.communityReputation.enabled"), repEnabled);
    const signedIn = Boolean(view && view.signedIn);
    const repView = findControl(rootEl, "overlayConfig.communityReputation.view");
    if (repView) {
      const viewId = REP_VIEWS.includes(rep.view) ? rep.view : "public";
      repView.value = viewId;
      // While signed out only public is usable; private/combined are disabled
      // options (and the whole selector is disabled while the feature is off).
      for (const opt of repView.options || []) {
        if (opt.value !== "public") opt.disabled = !signedIn;
        const label = REP_VIEW_LABELS[opt.value] || opt.value;
        opt.textContent = signedIn ? label : `${label} (sign in required)`;
      }
      repView.disabled = !repEnabled || !signedIn;
    }
    const repHint = rootEl.querySelector('[data-ocp-hint="overlayConfig.communityReputation.view"]');
    if (repHint) repHint.hidden = signedIn;
    for (const leaf of ["showScore", "showConfidence", "showPlaystyleTags", "showConductTags"]) {
      const control = findControl(rootEl, `overlayConfig.communityReputation.${leaf}`);
      if (!control) continue;
      setValue(control, boolOr(rep[leaf], true));
      control.disabled = !repEnabled;
    }
    const maxTagsControl = findControl(rootEl, "overlayConfig.communityReputation.maxTags");
    if (maxTagsControl) {
      maxTagsControl.value = String(Number(rep.maxTags) || 3);
      maxTagsControl.disabled = !repEnabled;
    }
    const errorBox = rootEl.querySelector("[data-ocp-error]");
    if (errorBox) {
      if (typeof view.error === "string" && view.error) {
        errorBox.textContent = view.error;
        errorBox.hidden = false;
      } else {
        errorBox.hidden = true;
        errorBox.textContent = "";
      }
    }
  }

  function errorText(err) {
    if (!err) return "Could not save the change.";
    if (typeof err === "string") return err;
    if (typeof err.message === "string" && err.message) return err.message;
    return "Could not save the change.";
  }

  /**
 * mount(rootEl, api, opts): render into rootEl and wire event delegation.
 * api = { get, patch, onChange }: the three preload functions. onChange
 * receives the new view; the panel re-renders in place. opts is optional
 * and may carry { onAddWidget, onRemoveWidget } callbacks (ticket 1084):
 * after a successful widgets add/remove patch they are called with the
 * widget type id so a host owning the widget layout can mirror it.
 * While a model view is missing (get has not resolved yet) the Loading
 * state shows.
 * When api.patch rejects (or throws) the panel shows a one-line error
 * and re-fetches the authoritative view through api.get.
 * Returns { destroy } to detach every listener and subscription.
 */
  function mount(rootEl, api, opts) {
    const bridge = api && typeof api === "object" ? api : {};
    const hooks = opts && typeof opts === "object" ? opts : {};
    let destroyed = false;
    let currentView = null;
    // Component state (OPT-138-11): which type blocks are open and the
    // remembered field choice per type while "Add info" is off. Never
    // stored in the model (the model drops unknown keys on purpose).
    let panelState = { blocks: {} };
    // A rejected patch shows its one-line error until the next successful
    // patch; the re-fetch after a rejection refreshes the values but keeps
    // the error visible.
    let pendingError = "";

    /** A stable string for the open/closed skeleton of every block. */
    function blockShape(state) {
      return TYPE_IDS.map((typeId) => (isOpen(state, typeId) ? "1" : "0")).join("");
    }

    function renderView(view) {
      currentView = view;
      if (!rootEl) return;
      if (!isPlainObject(view)) {
        // Late/absent model: Loading state, no controls to sync.
        if (typeof rootEl.innerHTML === "string" || typeof rootEl.innerHTML !== "undefined") {
          rootEl.innerHTML = renderHtml(null, panelState);
        }
        return;
      }
      // Re-render only when the markup skeleton is missing or a block
      // opened/closed; otherwise patch the existing nodes so the control
      // being edited keeps focus.
      const existing = rootEl.querySelector("[data-ocp-panel]");
      const shape = rootEl.getAttribute ? rootEl.getAttribute("data-ocp-shape") : null;
      const nextShape = blockShape(panelState);
      if (!existing || shape !== nextShape) {
        rootEl.innerHTML = renderHtml(view, panelState);
        if (rootEl.setAttribute) rootEl.setAttribute("data-ocp-shape", nextShape);
      }
      syncControls(rootEl, view, panelState);
    }

    /** Apply a state transition; re-render when it changed the shape. */
    function applyStateChange(typeId, change, options) {
      if (destroyed) return;
      const next = changeFromState(panelState, typeId, change, options);
      if (!next) return;
      const shapeBefore = blockShape(panelState);
      panelState = isPlainObject(next.state) ? next.state : panelState;
      if (next.patch) {
        applyPatch(next.patch);
      } else if (blockShape(panelState) !== shapeBefore) {
        renderView(currentView);
      }
    }

    async function applyPatch(patch, widgetHook, widgetType) {
      if (destroyed || !bridge.patch) return;
      try {
        const nextView = await bridge.patch(patch);
        if (destroyed) return;
        pendingError = "";
        renderView(isPlainObject(nextView) ? nextView : currentView);
        fireChange();
        // 0.1.138 (ticket 1084): a successful widget add/remove also fires
        // the host callback (layout mirror) when one was supplied.
        if (widgetHook && typeof hooks[widgetHook] === "function") {
          try { hooks[widgetHook](widgetType); } catch { /* host problem */ }
        }
      } catch (err) {
        if (destroyed) return;
        pendingError = errorText(err);
        renderView(isPlainObject(currentView)
          ? { ...currentView, error: pendingError }
          : { error: pendingError });
        // Re-fetch the authoritative view so the controls show the real
        // stored values; the error stays until the next successful patch.
        if (typeof bridge.get === "function") {
          try {
            const fresh = await bridge.get();
            if (destroyed) return;
            renderView(isPlainObject(fresh)
              ? { ...fresh, error: pendingError }
              : currentView);
            fireChange();
          } catch { /* keep the error visible */ }
        }
      }
    }

    function fireChange() {
      if (destroyed || typeof hooks.onView !== "function") return;
      try { hooks.onView(currentView); } catch { /* host problem */ }
    }

    function onRootClick(event) {
      const target = event && event.target;
      if (!target || !rootEl || !rootEl.contains || !rootEl.contains(target)) return;
      const closest = typeof target.closest === "function" ? target.closest.bind(target) : null;
      if (!closest) return;
      // The block toggle is a component-state control.
      const toggle = closest("button[data-ocp-type-toggle]");
      if (toggle) {
        const typeId = toggle.getAttribute("data-ocp-type-toggle");
        if (typeId) applyStateChange(typeId, "toggle");
        return;
      }
      const button = closest("button[data-oc]");
      if (!button) return;
      const path = button.getAttribute("data-oc");
      if (!path) return;
      // Field move buttons: data-field + data-dir.
      if (/\.fields\.move$/.test(path)) {
        const patch = changeFromEvent(currentView, path, true, {
          field: button.getAttribute("data-field"),
          dir: button.getAttribute("data-dir"),
        }, panelState);
        if (patch) applyPatch(patch);
        return;
      }
      if (path.endsWith(".anchor")) {
        const patch = changeFromEvent(currentView, path, true, {
          anchor: button.getAttribute("data-anchor"),
        }, panelState);
        if (patch) applyPatch(patch);
        return;
      }
      // Widget add/remove: the old 4th-argument string form.
      const widgetType = button.getAttribute("data-widget");
      const patch = changeFromEvent(currentView, path, true, widgetType, panelState);
      if (!patch) return;
      const widgetHook = path === "overlayConfig.widgets.add" ? "onAddWidget"
        : path === "overlayConfig.widgets.remove" ? "onRemoveWidget" : null;
      applyPatch(patch, widgetHook, widgetType);
    }

    function onRootInput(event) {
      const control = event && event.target;
      if (!control || !control.getAttribute) return;
      // The Add info switch: component-state remember path.
      const addInfoType = control.getAttribute("data-ocp-add-info");
      if (addInfoType) {
        const on = Boolean(control.checked);
        applyStateChange(addInfoType, "addInfo", {
          on,
          current: typeFields(currentView, addInfoType),
        });
        return;
      }
      const path = control.getAttribute("data-oc");
      if (!path) return;
      const value = control.type === "checkbox" ? Boolean(control.checked) : control.value;
      if (/\.fields$/.test(path)) {
        const typeIdMatch = /^overlayConfig\.nameReader\.types\.([a-zA-Z]+)\./.exec(path);
        if (!typeIdMatch) return;
        const typeId = typeIdMatch[1];
        const field = control.getAttribute("data-field");
        const fields = typeFields(currentView, typeId);
        // Unchecking the last field remembers the order (state path).
        if (value === false && fields.length === 1 && fields.includes(field)) {
          applyStateChange(typeId, "removeLastField", { current: fields });
          return;
        }
        const patch = changeFromEvent(currentView, path, value, { field }, panelState);
        if (patch) applyPatch(patch);
        return;
      }
      const patch = changeFromEvent(currentView, path, value, null, panelState);
      if (patch) applyPatch(patch);
    }

    if (rootEl && typeof rootEl.addEventListener === "function") {
      rootEl.addEventListener("click", onRootClick);
      rootEl.addEventListener("input", onRootInput);
      rootEl.addEventListener("change", onRootInput);
    }

    renderView(null);
    if (typeof bridge.get === "function") {
      Promise.resolve()
        .then(() => bridge.get())
        .then((view) => {
          if (destroyed) return;
          renderView(isPlainObject(view) ? view : null);
          fireChange();
        })
        .catch(() => {
          if (destroyed) return;
          renderView(isPlainObject(currentView)
            ? { ...currentView, error: "Could not load overlay settings." }
            : { error: "Could not load overlay settings." });
        });
    }

    const off = typeof bridge.onChange === "function" ? bridge.onChange(renderView) : null;

    return {
      destroy() {
        if (destroyed) return;
        destroyed = true;
        if (rootEl && typeof rootEl.removeEventListener === "function") {
          rootEl.removeEventListener("click", onRootClick);
          rootEl.removeEventListener("input", onRootInput);
          rootEl.removeEventListener("change", onRootInput);
        }
        if (typeof off === "function") {
          try { off(); } catch { /* host problem */ }
        }
      },
    };
  }

  return {
    TYPE_IDS,
    TYPE_LABELS,
    FIELD_IDS,
    FIELD_LABELS,
    ANCHORS_3X3,
    ANCHOR_LABELS,
    LAYOUT_LABELS,
    ALLOWED_ANCHORS,
    ALLOWED_LAYOUTS,
    SAMPLE_NAME,
    FEED_TTL_OPTIONS,
    DEFAULT_FEED_TTL_MS,
    WIDGET_TYPES,
    WIDGET_LABELS,
    REP_VIEWS,
    REP_VIEW_LABELS,
    REP_SIGNED_OUT_HINT,
    ON_TOP_HINT,
    onTopEditable,
    renderHtml,
    changeFromEvent,
    changeFromState,
    mount,
  };
});
