// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// (DEV-NEXT-UPD-2): the Options -> Updates "Install and restart"
// button state, as one pure decision shared by the renderer (settings.js)
// and the unit tests. The button is shown only when the update is
// downloaded and ready and it is not an unconfirmed downgrade:
// - downloaded true and applySupported not false -> shown ("apply"),
// - a downgrade is only ready once confirmed on the Search or Contacts
// update banner (downgradeAccepted), never from settings,
// - deb/rpm/aur/tarball installs report applySupported false, so the
// button stays hidden there exactly as before.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SentryUpdateButton = factory();
})(globalThis, function () {
  "use strict";

  const READY_LABEL = "Install and restart";

  function buttonState(current) {
    const state = current && typeof current === "object" ? current : {};
    const avail = state.available && typeof state.available === "object" ? state.available : null;
    const downloaded = state.downloaded === true;
    const applyOk = state.applySupported !== false;
    const unconfirmedDowngrade = Boolean(avail && avail.downgrade) && !avail.downgradeAccepted;
    if (downloaded && applyOk && !unconfirmedDowngrade) {
      return { hidden: false, action: "apply", label: READY_LABEL };
    }
    return { hidden: true, action: null, label: READY_LABEL };
  }

  return { buttonState, READY_LABEL };
});
