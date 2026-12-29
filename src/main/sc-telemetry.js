// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * TEL-138-01 (): local telemetry reader for the Star Citizen gRPC stream.
 *
 * The game (4.10.3 LIVE and later) serves a server-streaming gRPC endpoint on
 * the loopback interface of this PC. This module opens that stream, re-emits
 * raw frames as they arrive, and reconnects with capped exponential backoff
 * when the stream ends (the game exited) or the connection fails.
 *
 * Privacy and scope rules (ticket ):
 * - The host is FIXED to the loopback address; any other host is rejected.
 * - Read-only: the only method this module can call is the telemetry stream
 * method. There is no code path for any game-action RPC (listing or
 * triggering in-game actions), and none may be added.
 * - Frames are raw bytes. Decoding (and any field like aUEC balance or raw
 * entity ids) belongs to later tickets, never to this reader's exports.
 * - Nothing runs until start() is called; stop() closes the call and the
 * timers so no handles leak.
 *
 * Events:
 * "frame" (Buffer) one raw telemetry frame
 * "state" (string) off | connecting | waiting-for-spawn | receiving | error | authentication-required
 */

const { EventEmitter } = require("events");

// gRPC generic-client plumbing (no .proto files, identity serializers).
let grpc = null;
function loadGrpc() {
  if (!grpc) {
    grpc = require("@grpc/grpc-js");
  }
  return grpc;
}

// The game serves this one method (sc.game.telemetry.v1.GameTelemetryService /
// METHOD_STREAM from sc_telemetry/config.py). Server-streaming.
const TELEMETRY_METHOD = "/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream";

// Fixed loopback host. Never configurable: the reader only talks to the game
// on this PC.
const LOOPBACK_HOST = "127.0.0.1";

const DEFAULT_PORT = 2942;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 30000;

const STATES = Object.freeze({
  OFF: "off",
  CONNECTING: "connecting",
  WAITING_FOR_SPAWN: "waiting-for-spawn",
  RECEIVING: "receiving",
  ERROR: "error",
  AUTH_REQUIRED: "authentication-required",
});

function assertLoopbackHost(host) {
  if (host !== LOOPBACK_HOST) {
    throw new Error(
      `sc-telemetry reader is loopback-only; refusing host ${JSON.stringify(String(host))}`
    );
  }
}

function assertPort(port) {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) {
    throw new Error(`sc-telemetry reader needs a valid port; got ${JSON.stringify(String(port))}`);
  }
  return p;
}

// Identity serializers: frames come out as raw bytes.
function serializeIdentity(value) {
  return Buffer.isBuffer(value) ? value : Buffer.alloc(0);
}

function deserializeIdentity(buffer) {
  return Buffer.isBuffer(buffer) ? buffer : Buffer.alloc(0);
}

/**
 * Capped exponential backoff schedule. delay(n) = min(base * 2^n, max).
 * Pure; exported for tests (fake-timer checks of the 30 s cap).
 */
function backoffDelayMs(attempt, baseMs = BACKOFF_BASE_MS, maxMs = BACKOFF_MAX_MS) {
  const n = Math.max(0, Math.floor(Number(attempt) || 0));
  const delay = baseMs * 2 ** n;
  return Math.min(delay, maxMs);
}

class ScTelemetryReader extends EventEmitter {
  /**
 * @param {object} [opts]
 * @param {string} [opts.host] must be "127.0.0.1" (fixed; default)
 * @param {number} [opts.port] default 2942
 * @param {number} [opts.backoffBaseMs] default 1000
 * @param {number} [opts.backoffMaxMs] default 30000
 * @param {function} [opts.setTimeout] injectable for tests (fake timers)
 * @param {function} [opts.clearTimeout] injectable for tests (fake timers)
 */
  constructor(opts) {
    super();
    const o = opts || {};
    const host = o.host === undefined ? LOOPBACK_HOST : o.host;
    assertLoopbackHost(host);
    const port = o.port === undefined ? DEFAULT_PORT : assertPort(o.port);
    this._host = host;
    this._port = port;
    this._backoffBaseMs =
      Number(o.backoffBaseMs) > 0 ? Number(o.backoffBaseMs) : BACKOFF_BASE_MS;
    this._backoffMaxMs =
      Number(o.backoffMaxMs) > 0 ? Number(o.backoffMaxMs) : BACKOFF_MAX_MS;
    this._setTimeout = typeof o.setTimeout === "function" ? o.setTimeout : setTimeout;
    this._clearTimeout = typeof o.clearTimeout === "function" ? o.clearTimeout : clearTimeout;

    this._state = STATES.OFF;
    this._running = false;
    this._call = null;
    this._channel = null;
    this._timer = null;
    this._attempts = 0;
    this._disposed = false;
  }

  state() {
    return this._state;
  }

  isRunning() {
    return this._running;
  }

  /** Begin connecting. Idempotent while running. */
  start() {
    if (this._disposed) {
      throw new Error("sc-telemetry reader is disposed");
    }
    if (this._running) return;
    this._running = true;
    this._attempts = 0;
    this._connect();
  }

  /**
 * Stop reading: cancel the in-flight call, clear timers, drop the channel,
 * go to "off". Idempotent.
 */
  stop() {
    if (!this._running && this._state === STATES.OFF) return;
    this._running = false;
    this._clearTimer();
    this._teardownCall();
    this._setState(STATES.OFF);
  }

  /** Stop and release the reader permanently (test/dispose helper). */
  dispose() {
    this.stop();
    this._disposed = true;
    this.removeAllListeners();
  }

  _setState(next) {
    if (this._state === next) return;
    this._state = next;
    this.emit("state", next);
  }

  _clearTimer() {
    if (this._timer !== null) {
      this._clearTimeout(this._timer);
      this._timer = null;
    }
  }

  _teardownCall() {
    const call = this._call;
    this._call = null;
    if (call) {
      try {
        call.cancel();
      } catch (_err) {
        // A call that is already finished can throw on cancel; ignore.
      }
    }
    if (this._channel) {
      const channel = this._channel;
      this._channel = null;
      try {
        channel.close();
      } catch (_err) {
        // Channel already closed; ignore.
      }
    }
  }

  _scheduleRetry() {
    if (!this._running || this._timer !== null) return;
    const delay = backoffDelayMs(this._attempts, this._backoffBaseMs, this._backoffMaxMs);
    this._attempts += 1;
    this._setState(STATES.ERROR);
    this._timer = this._setTimeout(() => {
      this._timer = null;
      if (this._running) this._connect();
    }, delay);
  }

  // A passphrase is accepted only for a challenged call and used once.
  // Reconnects start anonymously, even after a successful session.
  authenticate(passphrase) {
    if (!this._running || this._state !== STATES.AUTH_REQUIRED ||
        typeof passphrase !== "string" || !/^[ -~]{1,128}$/.test(passphrase)) return false;
    this._connect(passphrase);
    return true;
  }

  _connect(passphrase) {
    if (!this._running) return;
    this._clearTimer();
    this._teardownCall();
    this._setState(STATES.CONNECTING);

    let g;
    try {
      g = loadGrpc();
    } catch (_err) {
      this._scheduleRetry();
      return;
    }

    const address = `${this._host}:${this._port}`;
    let client;
    try {
      client = new g.Client(address, g.credentials.createInsecure(), { "grpc.enable_http_proxy": 0, "grpc.enable_retries": 0 });
    } catch (_err) {
      this._scheduleRetry();
      return;
    }
    this._channel = client;

    let stream;
    try {
      const metadata = new g.Metadata();
      if (passphrase) metadata.set("authorization", "Bearer " + passphrase);
      stream = client.makeServerStreamRequest(
        TELEMETRY_METHOD,
        serializeIdentity,
        deserializeIdentity,
        Buffer.alloc(0),
        metadata,
        {}
      );
    } catch (_err) {
      this._scheduleRetry();
      return;
    }
    this._call = stream;

    stream.on("metadata", () => {
      if (this._call === stream && this._state === STATES.CONNECTING) this._setState(STATES.WAITING_FOR_SPAWN);
    });
    stream.on("data", (frame) => {
      if (this._call !== stream || !Buffer.isBuffer(frame)) return;
      this._setState(STATES.RECEIVING);
      this.emit("frame", frame);
    });

    stream.on("error", (err) => {
      // Connection-level errors (game not up yet, game exited mid-stream).
      // The stream ends after this; retry with backoff.
      if (this._call !== stream) return;
      this._teardownCall();
      if (err && err.code === g.status.UNAUTHENTICATED) {
        this._setState(STATES.AUTH_REQUIRED);
        return;
      }
      this._scheduleRetry();
    });

    stream.on("end", () => {
      if (this._call !== stream) return;
      // The game ended the stream (it exited). Reconnect after backoff.
      this._teardownCall();
      this._scheduleRetry();
    });
  }
}

module.exports = {
  ScTelemetryReader,
  createReader: (opts) => new ScTelemetryReader(opts),
  backoffDelayMs,
  assertLoopbackHost,
  LOOPBACK_HOST,
  DEFAULT_PORT,
  TELEMETRY_METHOD,
  STATES,
};
