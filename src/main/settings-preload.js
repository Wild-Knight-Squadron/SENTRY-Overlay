// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const { contextBridge, ipcRenderer } = require("electron");
const { createSentryOverlayApi } = require("./preload-shared");

contextBridge.exposeInMainWorld("sentryOverlay", createSentryOverlayApi(ipcRenderer, {
  pickTelemetryFolder: () => ipcRenderer.invoke("game-telemetry:pick"),
  scanTelemetry: () => ipcRenderer.invoke("game-telemetry:scan"),
  authenticateTelemetry: (id, passphrase) => ipcRenderer.invoke("game-telemetry:authenticate", id, passphrase),
  beginGameLogUploadPreview: () => ipcRenderer.invoke("gamelog:begin-upload-preview"),
  uploadGameLog: (opts) => ipcRenderer.invoke("gamelog:upload", opts || {}),
}));
