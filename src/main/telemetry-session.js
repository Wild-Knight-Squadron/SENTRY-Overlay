// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const { discover } = require("./telemetry-discovery");
const { createReader, STATES } = require("./sc-telemetry");

// One active endpoint. An asynchronous scan cannot revive a stopped reader
// or supersede a more recent path selection.
function createSession({ onFrame, onReset, onChange, scan = discover, open = createReader }) {
  let generation = 0;
  let timer = null;
  let info = null;
  let reader = null;
  let challenge = 0;

  function closeReader() {
    if (!reader) return;
    const old = reader;
    reader = null;
    old.dispose();
    onReset();
  }

  function stop() {
    generation++;
    clearTimeout(timer);
    info = null;
    closeReader();
  }

  async function refresh({ gameTelemetryEnabled, gameTelemetryInstallPath, gameLogPath }, force = false) {
    const settings = { gameTelemetryEnabled, gameTelemetryInstallPath, gameLogPath };
    const ticket = ++generation;
    clearTimeout(timer);
    const result = await scan(settings).catch(() => ({
      source: "default",
      folder: "",
      unreadable: true,
      running: null,
      enabled: null,
      port: null,
    }));
    if (ticket !== generation) return;
    const changed = JSON.stringify(info) !== JSON.stringify(result);
    const switched = !info || info.port !== result.port || info.folder !== result.folder;
    const newGame = info && info.running !== result.running;
    info = result;
    const retry = [STATES.AUTH_REQUIRED, STATES.ERROR].includes(reader?.state()) && (newGame || force);
    if (switched || retry || gameTelemetryEnabled !== true) closeReader();
    if (settings.gameTelemetryEnabled === true) {
      if (!reader && info.port !== null) {
        reader = open({ port: info.port });
        reader.on("state", (state) => {
          if (!reader) return;
          if (state === STATES.AUTH_REQUIRED) challenge++;
          if (state === STATES.ERROR || state === STATES.AUTH_REQUIRED) onReset();
          onChange();
        });
        reader.on("frame", onFrame);
        reader.start();
      }
      timer = setTimeout(() => refresh(settings), 15000);
      timer.unref();
    }
    if (changed) onChange();
  }

  function snapshot() {
    const state = reader ? reader.state() : STATES.OFF;
    return { info, state, challenge: state === STATES.AUTH_REQUIRED ? challenge : null };
  }

  function authenticate(id, passphrase) {
    return Boolean(reader && id === challenge && reader.authenticate(passphrase));
  }

  return { refresh, stop, snapshot, authenticate };
}

module.exports = { createSession };
