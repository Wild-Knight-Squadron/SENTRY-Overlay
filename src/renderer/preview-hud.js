// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

(function (root) {
  function isEmbed() {
    try {
      return new URLSearchParams(root.location.search).get("embed") === "1";
    } catch {
      return false;
    }
  }

  function isClassicSurface() {
    try {
      const q = new URLSearchParams(root.location.search);
      if (q.get("classic") === "1" || q.get("popout") === "1") return true;
      const pane = String(q.get("pane") || "").toLowerCase();
      return pane === "ships" || pane === "players";
    } catch {
      return false;
    }
  }

  function apply(settings) {
    const embed = isEmbed();
    const classic = isClassicSurface();
    // Glass Overlay / drawers only. Classic BrowserWindows keep OS-style chrome.
    const preview = !classic;
    // The main window is always opaque and interactive. Click-through /
    // play mode belonged only to the old glass main-window overlay and is gone.
    const play = false;
    const body = root.document && root.document.body;
    if (!body) return { preview, embed, play, classic };
    const opaque = true;
    body.classList.toggle("contacts-classic", classic);
    body.classList.toggle("hud-preview", preview || embed);
    body.classList.toggle("hud-embed", embed);
    body.classList.toggle("hud-play", false);
    body.classList.toggle("hud-interact", preview);
    body.classList.toggle("hud-opaque", preview || embed);
    if (classic) {
      body.classList.remove("hud-preview", "hud-play", "hud-interact", "hud-opaque");
      body.removeAttribute("data-clickthrough");
    } else {
      body.setAttribute("data-clickthrough", "false");
    }
    const density = ["compact", "standard", "wide"].includes(settings && settings.density)
      ? settings.density
      : "standard";
    body.dataset.density = density;
    const html = root.document.documentElement;
    if (html) {
      html.dataset.density = density;
      html.classList.toggle("hud-opaque", (preview || embed) && opaque);
    }
    const cap = root.document.getElementById("hud-caption");
    if (cap) {
      const hudOn = Boolean(settings && settings.hudEnabled);
      cap.hidden = !preview || !hudOn;
      cap.textContent = hudOn
        ? "Ctrl+Shift+S edits the game overlay"
        : "";
    }
    const chrome = root.document.getElementById("hud-chrome");
    if (chrome) chrome.hidden = !preview;
    const nav = root.document.getElementById("hud-nav");
    if (nav) {
      // Search / Share / Options stay on Overlay chrome in play and Interact.
      nav.hidden = !preview;
      if (preview) {
        nav.querySelectorAll("[data-hud-panel]").forEach((btn) => {
          const name = btn.getAttribute("data-hud-panel");
          if (name === "search" || name === "streams" || name === "settings" || name === "events") btn.hidden = false;
        });
      }
    }
    const overlayChip = root.document.getElementById("hud-overlay-chip");
    if (overlayChip) {
      overlayChip.hidden = !preview || classic;
    }
    return { preview, embed, play, classic };
  }


  function isChromeControl(el) {
    if (!el || !el.closest) return false;
    return Boolean(el.closest("button, a, input, select, textarea, label, .nav-sq, [data-no-drag]"));
  }

  function isDragRegion(el) {
    if (!el || !el.closest) return false;
    return Boolean(el.closest("[data-win-drag], .titlebar-drag, .hud-drag"));
  }

  function bindWindowDrag() {
    const doc = root.document;
    if (!doc || doc.documentElement.getAttribute("data-win-drag-bound")) return;
    doc.documentElement.setAttribute("data-win-drag-bound", "1");
    const native = () => root.sentryOverlay;
    const platform = (native() && native().platform) || "";
    if (platform) doc.documentElement.setAttribute("data-platform", platform);

    function stopMove() {
      const api = native();
      if (api && typeof api.endMove === "function") api.endMove();
    }

    doc.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      if (isChromeControl(event.target)) return;
      const api = native();
      if (!api || typeof api.startMove !== "function") return;
      const onStrip = isDragRegion(event.target);
      const onBar = event.target.closest && event.target.closest(".titlebar, .hud-chrome, .hud-chrome-row");
      if (!onStrip && !onBar) return;
      if (event.preventDefault) event.preventDefault();
      api.startMove();
    });
    doc.addEventListener("mouseup", stopMove);
    if (root.addEventListener) {
      root.addEventListener("blur", stopMove);
    }
  }

  bindWindowDrag();

  root.SentryPreviewHud = { apply, isEmbed, isClassicSurface, bindWindowDrag };
})(typeof window !== "undefined" ? window : globalThis);

if (typeof module !== "undefined") {
  module.exports = typeof window !== "undefined" && window.SentryPreviewHud
    ? window.SentryPreviewHud
    : { apply() {}, isEmbed() { return false; }, isClassicSurface() { return false; } };
}
