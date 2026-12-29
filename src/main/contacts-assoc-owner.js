// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const LogParse = require("../renderer/log-parse");
const { isPlausibleHandle } = LogParse;

const ASSOC_SHIP_ID_RE = /^\d{1,20}$/;
const OWNER_LOCAL = "local";
const SHARED_OWNER_PREFIX = "shared:";
const RESERVED_LOCAL_HANDLE = "local";

function isValidAssocShipId(id) {
  return ASSOC_SHIP_ID_RE.test(String(id || "").trim());
}

function isReservedHandle(handle) {
  return String(handle || "").trim().toLowerCase() === RESERVED_LOCAL_HANDLE;
}

function isSharedAssocEv(ev) {
  if (!ev || typeof ev !== "object") return false;
  const src = String(ev.source || "").toLowerCase();
  return src === "intel-stream" || Boolean(ev.senderHandle);
}

function isIntelStreamOrigin(ev) {
  return Boolean(ev && String(ev.source || "").toLowerCase() === "intel-stream");
}

function classSourceIsLocal(source) {
  return String(source || "") === "local";
}

function isSharedOwner(owner) {
  return String(owner || "").toLowerCase().startsWith(SHARED_OWNER_PREFIX);
}

function sharedOwnerKey(senderHandle) {
  const raw = String(senderHandle || "").trim();
  if (!isPlausibleHandle(raw)) return "";
  return `${SHARED_OWNER_PREFIX}${raw.toLowerCase()}`;
}

function migrateAssocOwner(rawOwner) {
  if (rawOwner == null || !String(rawOwner).trim()) return OWNER_LOCAL;
  const lower = String(rawOwner).trim().toLowerCase();
  if (lower === OWNER_LOCAL) return OWNER_LOCAL;
  if (lower.startsWith(SHARED_OWNER_PREFIX)) {
    const sender = lower.slice(SHARED_OWNER_PREFIX.length);
    return sender ? `${SHARED_OWNER_PREFIX}${sender}` : OWNER_LOCAL;
  }
  return `${SHARED_OWNER_PREFIX}${lower}`;
}

function senderFromOwner(owner, rawOwner, rawSender) {
  if (rawSender && String(rawSender).trim()) return String(rawSender).trim();
  const raw = String(rawOwner || "").trim();
  const lower = raw.toLowerCase();
  if (raw && !lower.startsWith(SHARED_OWNER_PREFIX) && lower !== OWNER_LOCAL) return raw;
  const key = String(owner || "");
  if (key.toLowerCase().startsWith(SHARED_OWNER_PREFIX)) return key.slice(SHARED_OWNER_PREFIX.length);
  return "";
}

function sanitizeAssocExtra(extra) {
  if (!extra || typeof extra !== "object") return {};
  const out = { ...extra };
  delete out.fromDisk;
  delete out.owner;
  return out;
}

function originIsSharedAssoc(ev, extra, disk) {
  if (disk && disk.fromDisk) return isSharedOwner(disk.owner);
  return isSharedAssocEv(extra) || isSharedAssocEv(ev);
}

function assocOwnerFrom(ev, extra, disk) {
  if (disk && disk.fromDisk && disk.owner != null) return String(disk.owner);
  const src = extra && typeof extra === "object" ? extra : ev;
  if (isSharedAssocEv(src) || isSharedAssocEv(ev)) {
    return sharedOwnerKey((src && src.senderHandle) || (ev && ev.senderHandle));
  }
  return OWNER_LOCAL;
}

module.exports = {
  ASSOC_SHIP_ID_RE,
  OWNER_LOCAL,
  SHARED_OWNER_PREFIX,
  isValidAssocShipId,
  isReservedHandle,
  isSharedAssocEv,
  isIntelStreamOrigin,
  classSourceIsLocal,
  isSharedOwner,
  sharedOwnerKey,
  migrateAssocOwner,
  senderFromOwner,
  sanitizeAssocExtra,
  originIsSharedAssoc,
  assocOwnerFrom,
};
