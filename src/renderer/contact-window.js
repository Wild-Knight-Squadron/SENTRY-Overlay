// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

(async function bootContactWindow() {
  const closeBtn = document.getElementById("btn-close");
  if (closeBtn) closeBtn.addEventListener("click", () => window.close());
  const native = window.sentryOverlay;

  function installAuth(user) {
    window.SentryAuth = {
      ready: Promise.resolve(),
      user: user || null,
      loginUrl() { return "#navcom-login"; },
      async login() {
        if (!native || !native.navcomLogin) return;
        await native.navcomLogin();
        if (window.ContactReport && typeof window.ContactReport.reset === "function") {
          window.ContactReport.reset();
        }
        await applyAuth();
        if (window.ContactReport && typeof window.ContactReport.boot === "function") {
          window.ContactReport.boot();
        }
      },
    };
    document.dispatchEvent(new CustomEvent("sentry-auth", { detail: window.SentryAuth }));
  }

  async function applyAuth() {
    const settings = native ? await native.getSettings() : {};
    const sentryApi = window.SentryApi || (typeof SentryApi !== "undefined" ? SentryApi : null);
    if (sentryApi && sentryApi.applySettings) sentryApi.applySettings(settings);
    else if (sentryApi && settings.apiBase) sentryApi.setBase(settings.apiBase);
    const signedIn = Boolean(settings && settings.signedIn);
    let user = null;
    if (signedIn && sentryApi && typeof sentryApi.me === "function") {
      try {
        const me = await sentryApi.me();
        user = (me && me.user) || (me && me.authenticated ? me.user : null);
      } catch {
        user = null;
      }
    }
    if (signedIn && !user) user = { overlaySession: true };
    installAuth(user);
  }

  try {
    await applyAuth();
  } catch {
    installAuth(null);
  }
  if (window.ContactReport && typeof window.ContactReport.boot === "function") {
    window.ContactReport.boot();
  }
})();
