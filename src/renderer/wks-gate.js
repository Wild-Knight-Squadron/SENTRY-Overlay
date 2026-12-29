// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Wild Knight Squadron membership gate.
 * Uses NAVCOM-ID /auth/me orgs (sid WILDKNIGHT), not RSI citizen memberships.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.WksGate = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const WKS_ORG_SID = "WILDKNIGHT";

  function pushList(out, arr) {
    if (Array.isArray(arr)) {
      for (const item of arr) out.push(item);
    }
  }

  function membershipList(briefOrMe) {
    if (!briefOrMe || typeof briefOrMe !== "object") return [];
    const out = [];
    pushList(out, briefOrMe.memberships);
    pushList(out, briefOrMe.orgs);
    if (briefOrMe.user && typeof briefOrMe.user === "object") {
      pushList(out, briefOrMe.user.memberships);
      pushList(out, briefOrMe.user.orgs);
    }
    if (briefOrMe.profile && typeof briefOrMe.profile === "object") {
      pushList(out, briefOrMe.profile.memberships);
      pushList(out, briefOrMe.profile.orgs);
    }
    return out;
  }

  function meHandle(me) {
    const user = me && me.user ? me.user : me;
    return String((user && (user.rsi_handle || user.handle || user.display_name)) || "").trim();
  }

  function isWksMember(briefOrMe) {
    return membershipList(briefOrMe).some((m) => {
      if (!m) return false;
      const sid = String(m.organization_sid || m.sid || "").toUpperCase();
      if (sid !== WKS_ORG_SID) return false;
      const vis = String(m.visibility || "visible").toLowerCase();
      return vis !== "hidden" && vis !== "redacted";
    });
  }

  return { WKS_ORG_SID, membershipList, meHandle, isWksMember };
});
