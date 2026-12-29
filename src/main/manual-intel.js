// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Build associate / unmap / party-ship / hostile events.
 *
 * Class fill is only the user's own locally observed hull class from the
 * contact book. An IPC-passed class is ignored unless it matches that local
 * book class. Any field sourced from another user's share (including class)
 * is blanked before the row can leave the PC.
 */

function isShareOnlyRef(contactBook, ref) {
  return Boolean(contactBook && typeof contactBook.isShareOnly === "function"
    && contactBook.isShareOnly(ref || {}));
}

function localObservedClass(contactBook, handle, entityId) {
  if (!contactBook) return "";
  if (handle && isShareOnlyRef(contactBook, { handle })) return "";
  if (entityId && isShareOnlyRef(contactBook, { entityId })) return "";
  if (entityId && typeof contactBook.classIsShareSourced === "function"
      && contactBook.classIsShareSourced(entityId)) return "";
  const ship = typeof contactBook.shipById === "function" ? contactBook.shipById(entityId) : null;
  if (!ship || ship.classSource !== "local") return "";
  return String((ship.className || ship.shipClass) || "").trim();
}

function resolvedShipClass(contactBook, body, entityId) {
  const bookClass = localObservedClass(contactBook, body.handle, entityId);
  if (!bookClass) return "";
  const ipcClass = String(body.shipClass || body.className || "").trim();
  if (ipcClass && ipcClass !== bookClass) return "";
  return bookClass;
}

function buildManualIntelEvent(type, payload, deps) {
  const body = payload && typeof payload === "object" ? { ...payload } : {};
  const contactBook = deps && deps.contactBook;
  const ContactModel = deps && deps.ContactModel;
  const entityId = body.entityId || body.shipId || "";
  const rawColor = body.color
    || (contactBook && contactBook.groupColorFor
      ? contactBook.groupColorFor({ handle: body.handle, entityId })
      : "")
    || (contactBook && contactBook.pairColor ? contactBook.pairColor(entityId) : "")
    || "";
  const color = ContactModel && typeof ContactModel.isUsableAssocColor === "function"
    ? (ContactModel.isUsableAssocColor(rawColor) ? rawColor : "")
    : rawColor;
  const shareOnly = isShareOnlyRef(contactBook, { handle: body.handle, entityId });
  if (shareOnly) {
    body.location = "";
    body.main_org = "";
    body.display_name = "";
    body.avatar_url = "";
  }
  const shipClass = resolvedShipClass(contactBook, body, entityId);
  return {
    type,
    handle: body.handle || "",
    entityId,
    shipId: entityId,
    shipClass,
    className: shipClass,
    action: body.action || "",
    all: Boolean(body.all),
    color,
    location: body.location || "",
    display_name: body.display_name || "",
    avatar_url: body.avatar_url || "",
    main_org: body.main_org || "",
    associated_handles: Array.isArray(body.associated_handles) ? body.associated_handles : [],
    associated_ships: Array.isArray(body.associated_ships) ? body.associated_ships : [],
    ts: Date.now(),
    via: type,
    source: "gamelog",
  };
}

module.exports = {
  buildManualIntelEvent,
  localObservedClass,
  resolvedShipClass,
};
