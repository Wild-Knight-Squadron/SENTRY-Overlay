// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

function send(action) {
  try {
    ipcRenderer.send(`linux-login:${action}`);
  } catch {
    /* preload without ipc */
  }
}

contextBridge.exposeInMainWorld("sentryLinuxLogin", {
  cancel: () => send("cancel"),
  openAgain: () => send("open-again"),
  deviceCode: () => send("device"),
});

function bind() {
  const cancel = document.getElementById("linux-login-cancel");
  const open = document.getElementById("linux-login-open");
  const err = document.getElementById("linux-login-error");
  if (cancel) cancel.addEventListener("click", () => send("cancel"));
  if (open) open.addEventListener("click", () => send("open-again"));
  const device = document.getElementById("linux-login-device");
  const box = document.getElementById("linux-login-device-box");
  const devUrl = document.getElementById("linux-login-device-url");
  const devCode = document.getElementById("linux-login-device-code");
  const devStatus = document.getElementById("linux-login-device-status");
  if (device) device.addEventListener("click", () => send("device"));
  try {
    // Device-code fallback (0.1.99): textContent only, never HTML.
    ipcRenderer.on("linux-login:device", (_event, payload) => {
      const p = payload && typeof payload === "object" ? payload : {};
      if (box) box.hidden = false;
      if (devUrl) devUrl.textContent = p.url ? String(p.url) : "";
      if (devCode) devCode.textContent = p.code ? String(p.code) : "";
      if (devStatus) devStatus.textContent = p.status ? String(p.status) : "";
      if (device) device.textContent = p.again ? "Get a new code" : "Sign in with a code instead";
    });
  } catch {
    /* ignore */
  }
  try {
    ipcRenderer.on("linux-login:status", (_event, payload) => {
      if (!err) return;
      err.textContent = payload && payload.error ? String(payload.error) : "";
    });
  } catch {
    /* ignore */
  }
}

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", bind, { once: true });
} else {
  bind();
}
