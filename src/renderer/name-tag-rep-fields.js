// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.139 REP-139-34: info-field picker entries for the community
 * reputation name-tag fields. Pure module (same UMD pattern as
 * name-tag-info.js): it lists the two new selectable info fields with
 * plain descriptions, keeps them unchecked by default for every
 * name-reader type, and maps a picker toggle to the per-type field patch
 * the shared model accepts. No drawing, no DOM, no network: the Overlay
 * Configuration field picker (OPT-138-11) consumes this.
 *
 * Exports:
 * FIELD_IDS - the new info-field ids, in draw order
 * FIELD_LABELS - id -> display label
 * FIELD_DESCRIPTIONS - id -> plain description (picker hint text)
 * DEFAULT_UNCHECKED - true: the fields are never in a type's
 * default field list (off by default)
 * isDefaultChecked(typeId, fields) - false for any type/fields (the
 * model defaults never contain the new ids)
 * checklist(fields) - the full field list with checked flags,
 * checked fields first in draw order
 * togglePatch(typeId, fields, fieldId, checked) - the nested
 * overlayConfig patch for one checkbox
 * (null when not allowed)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.NameTagRepFields = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // Mirrors src/main/overlay-config.js TYPE_IDS.
  const TYPE_IDS = Object.freeze(["globalChat", "party", "target", "nearby"]);

  // The REP-139-34 fields, in draw order (they come after the OPT-138-09
  // fields in the shared model FIELD_IDS).
  const FIELD_IDS = Object.freeze(["communityReputation", "communityTags"]);
  const FIELD_LABELS = Object.freeze({
    communityReputation: "Community reputation",
    communityTags: "Community tags",
  });
  const FIELD_DESCRIPTIONS = Object.freeze({
    communityReputation: "Community reputation score for players you see in game. Off until you turn community reputation on.",
    communityTags: "Community conduct and playstyle tags for players you see in game. Off until you turn community reputation on.",
  });

  // The fields are unchecked by default for every name-reader type: the
  // model's per-type default field lists never contain them.
  const DEFAULT_UNCHECKED = true;

  function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function fieldsOf(fields) {
    return (Array.isArray(fields) ? fields : []).filter(
      (field) => typeof field === "string" && field,
    );
  }

  /** True when the field is checked for the type right now. */
  function isChecked(fields, fieldId) {
    return fieldsOf(fields).indexOf(fieldId) !== -1;
  }

  /**
 * The new fields are never part of a type's default field list, so they
 * are unchecked by default for every type, whatever the saved fields
 * are (an empty list, the defaults, or junk).
 */
  function isDefaultChecked(typeId, fields) {
    if (!TYPE_IDS.includes(typeId)) return false;
    return false;
  }

  /**
 * checklist(fields): every REP-139-34 field with its checked flag.
 * Checked fields come first in draw order; unchecked fields follow in
 * FIELD_IDS order (same shape as the OPT-138-11 checklist).
 */
  function checklist(fields) {
    const on = fieldsOf(fields).filter((field) => FIELD_IDS.includes(field));
    const rest = FIELD_IDS.filter((field) => on.indexOf(field) === -1);
    return on.concat(rest).map((field) => ({ field, checked: on.indexOf(field) !== -1 }));
  }

  /**
 * togglePatch(typeId, fields, fieldId, checked): the nested
 * overlayConfig patch for one picker checkbox, or null when not
 * allowed:
 * - unknown type, unknown field or a non-boolean checked -> null;
 * - checking a field appends it to the type's current field order
 * (draw order preserved for everything else);
 * - unchecking removes the field; unchecking the last remaining
 * field is refused here (the OPT-138-11 Add info remember path
 * owns that transition).
 */
  function togglePatch(typeId, fields, fieldId, checked) {
    if (!TYPE_IDS.includes(typeId)) return null;
    if (!FIELD_IDS.includes(fieldId)) return null;
    if (typeof checked !== "boolean") return null;
    const current = fieldsOf(fields).filter((field) => {
      // Keep the pre-existing (OPT-138-09) fields in their order; the
      // new fields only appear through this picker.
      return typeof field === "string" && field;
    });
    const has = current.indexOf(fieldId) !== -1;
    if (checked) {
      if (has) return null; // already on: no change
      return {
        overlayConfig: {
          nameReader: { types: { [typeId]: { fields: current.concat([fieldId]) } } },
        },
      };
    }
    if (!has) return null; // already off: no change
    if (current.length === 1) return null; // last-field removal is the remember path
    return {
      overlayConfig: {
        nameReader: { types: { [typeId]: { fields: current.filter((field) => field !== fieldId) } } },
      },
    };
  }

  return {
    TYPE_IDS,
    FIELD_IDS,
    FIELD_LABELS,
    FIELD_DESCRIPTIONS,
    DEFAULT_UNCHECKED,
    isDefaultChecked,
    checklist,
    togglePatch,
  };
});