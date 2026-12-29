// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// TEL-138-01 (): sc-telemetry reader tests.
// Acceptance:
// - in-process grpc-js mock serving fixture bytes: frames received, then
// reconnect after the mock stops and restarts
// - non-loopback host throws
// - port closed: backoff caps at 30 s, no busy loop (fake timers)
// - stop() closes the call and timers (no leaked handles)
// - read-only: no trigger path anywhere in the reader source

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const grpc = require("@grpc/grpc-js");
const {
  ScTelemetryReader,
  createReader,
  backoffDelayMs,
  assertLoopbackHost,
  LOOPBACK_HOST,
  DEFAULT_PORT,
  TELEMETRY_METHOD,
  STATES,
} = require("../src/main/sc-telemetry");

// ---------------------------------------------------------------------------
// Synthetic fixture frames. Made up for tests only: tiny made-up byte blobs,
// no game schema, no player data.
// ---------------------------------------------------------------------------
const FIXTURE_FRAMES = [
  Buffer.from([0x01, 0x00, 0x2a, 0x7f]),
  Buffer.from([0x02, 0xde, 0xad, 0xbe, 0xef]),
  Buffer.from([0x03, 0x00]),
];

function waitFor(predicate, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const h = setInterval(() => {
      let value;
      try {
        value = predicate();
      } catch (err) {
        clearInterval(h);
        reject(err);
        return;
      }
      if (value) {
        clearInterval(h);
        resolve(value);
        return;
      }
      if (Date.now() - started > timeoutMs) {
        clearInterval(h);
        reject(new Error(`timeout waiting for ${label}`));
      }
    }, 10);
  });
}

// ---------------------------------------------------------------------------
// In-process mock game server (identity serializers, server-streaming).
// ---------------------------------------------------------------------------
const SERVICE_DEF = {
  [TELEMETRY_METHOD]: {
    path: TELEMETRY_METHOD,
    requestStream: false,
    responseStream: true,
    requestSerialize: () => Buffer.alloc(0),
    requestDeserialize: (value) => value,
    responseSerialize: (value) => (Buffer.isBuffer(value) ? value : Buffer.alloc(0)),
    responseDeserialize: (value) => value,
  },
};

class MockGameServer {
  constructor() {
    this.server = new grpc.Server();
    this.boundPort = 0;
    this.streams = [];
    this.server.addService(SERVICE_DEF, {
      [TELEMETRY_METHOD]: (stream) => {
        const entry = {
          call: stream,
          ended: false,
          write: (frame) => {
            stream.write(frame);
          },
          end: () => {
            if (!entry.ended) {
              entry.ended = true;
              stream.end();
            }
          },
        };
        this.streams.push(entry);
        if (this.challenge && stream.metadata.get("authorization")[0] !== "Bearer fixture value") {
          stream.emit("error", { code: grpc.status.UNAUTHENTICATED, details: "passphrase required" });
        } else {
          stream.sendMetadata(new grpc.Metadata());
        }
      },
    });
  }

  async listen(port) {
    const target = port === undefined ? `${LOOPBACK_HOST}:0` : `${LOOPBACK_HOST}:${port}`;
    const bound = await new Promise((resolve, reject) => {
      this.server.bindAsync(target, grpc.ServerCredentials.createInsecure(), (err, p) =>
        err ? reject(err) : resolve(p)
      );
    });
    this.boundPort = bound;
    return bound;
  }

  writeFrame(frame) {
    for (const stream of this.streams) {
      if (!stream.ended) stream.write(frame);
    }
  }

  endAllStreams() {
    for (const stream of this.streams) stream.end();
  }

  async shutdown() {
    // Cancel every live call first: grpc-js tryShutdown does NOT end open
    // streams, so a live call keeps the server socket alive (a zombie the
    // client can silently reconnect to) and forceShutdown alone can hang
    // with no live calls. Cancelling first makes the port free for the
    // restart deterministically.
    for (const stream of this.streams) {
      if (!stream.ended) {
        stream.ended = true;
        try {
          stream.call.cancel();
        } catch (_err) {
          // Already closed; ignore.
        }
      }
    }
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      this.server.tryShutdown(() => done());
      setTimeout(() => {
        this.server.forceShutdown(() => done());
      }, 1000).unref?.();
    });
    this.streams = [];
  }
}

// ---------------------------------------------------------------------------
// Fake timers for the backoff-cap check.
// ---------------------------------------------------------------------------
function makeFakeTimers() {
  const pending = new Map();
  let seq = 0;
  let now = 0;
  return {
    setTimeout: (fn, ms) => {
      seq += 1;
      pending.set(seq, { fn, ms, at: now + ms });
      return seq;
    },
    clearTimeout: (id) => {
      pending.delete(id);
    },
    /** Run the earliest scheduled callback; returns its delay or null. */
    advanceToNext() {
      let earliestId = null;
      let earliestAt = Infinity;
      for (const [id, entry] of pending) {
        if (entry.at < earliestAt) {
          earliestAt = entry.at;
          earliestId = id;
        }
      }
      if (earliestId === null) return null;
      const entry = pending.get(earliestId);
      pending.delete(earliestId);
      now = entry.at;
      entry.fn();
      return entry.ms;
    },
    get pendingCount() {
      return pending.size;
    },
    get now() {
      return now;
    },
  };
}

// ---------------------------------------------------------------------------
// Pure checks first (no network).
// ---------------------------------------------------------------------------

// Non-loopback host is rejected, everywhere it can be supplied.
{
  assert.throws(() => new ScTelemetryReader({ host: "192.0.2.15" }), /loopback-only/);
  assert.throws(() => new ScTelemetryReader({ host: "localhost" }), /loopback-only/);
  assert.throws(() => new ScTelemetryReader({ host: "::1" }), /loopback-only/);
  assert.throws(() => assertLoopbackHost("198.51.100.10"), /loopback-only/);
  assert.doesNotThrow(() => assertLoopbackHost(LOOPBACK_HOST));
  assert.throws(() => createReader({ port: 0 }), /valid port/);
  assert.throws(() => createReader({ port: -1 }), /valid port/);
  assert.throws(() => createReader({ port: 70000 }), /valid port/);
  const ok = createReader({ port: 12345 });
  assert.strictEqual(ok.state(), STATES.OFF);
  ok.dispose();
}

// Default port and method are the game's, and the reader is loopback-fixed.
assert.strictEqual(DEFAULT_PORT, 2942);
assert.strictEqual(LOOPBACK_HOST, "127.0.0.1");
assert.ok(TELEMETRY_METHOD.includes("TelemetryStream"));

// Read-only: the reader source has no trigger/action path at all.
{
  const src = fs.readFileSync(
    path.join(__dirname, "..", "src", "main", "sc-telemetry.js"),
    "utf8"
  );
  assert.ok(!/ListTriggerableActions/i.test(src), "reader must not reference ListTriggerableActions");
  assert.ok(!/TriggerGameAction/i.test(src), "reader must not reference TriggerGameAction");
  const quoted = src.match(/"\/[A-Za-z0-9_.]*\/[A-Za-z0-9_.]*"/g) || [];
  assert.ok(quoted.length >= 1, "expected the telemetry method path literal");
  for (const m of quoted) {
    assert.strictEqual(m, `"${TELEMETRY_METHOD}"`, `only the telemetry method may appear, saw ${m}`);
  }
}

// Backoff schedule: 1 s doubling, capped at 30 s.
{
  assert.strictEqual(backoffDelayMs(0), 1000);
  assert.strictEqual(backoffDelayMs(1), 2000);
  assert.strictEqual(backoffDelayMs(4), 16000);
  assert.strictEqual(backoffDelayMs(5), 30000, "capped at 30 s");
  assert.strictEqual(backoffDelayMs(6), 30000);
  assert.strictEqual(backoffDelayMs(50), 30000, "never exceeds the cap");
}

// ---------------------------------------------------------------------------
// Backoff chain against a closed port, driven entirely by fake timers.
// The reader is pointed at a port nothing listens on; every connect attempt
// fails fast (ECONNREFUSED), and the only thing that may advance time is the
// fake timer, so the delay sequence proves the cap and the absence of a busy
// loop (exactly one pending timer per step).
// ---------------------------------------------------------------------------
(async () => {
  const clocks = makeFakeTimers();
  const reader = createReader({
    port: 1, // loopback port 1: nothing listens here in a test environment
    backoffBaseMs: 1000,
    backoffMaxMs: 30000,
    setTimeout: clocks.setTimeout,
    clearTimeout: clocks.clearTimeout,
  });
  const delays = [];
  reader.start();
  // First attempt is a real (failed) connect; wait for the first fake timer.
  await waitFor(() => clocks.pendingCount === 1, 15000, "first retry scheduled");
  for (let i = 0; i < 10; i += 1) {
    const d = clocks.advanceToNext();
    if (d === null) break;
    delays.push(d);
    // The connect attempt after the timer fires is async (socket error);
    // give the real loop a moment, then the next fake timer appears.
    try {
      await waitFor(() => clocks.pendingCount === 1, 15000, "next retry scheduled");
    } catch (err) {
      throw err;
    }
  }
  assert.ok(delays.length >= 8, `expected a full retry chain, saw ${delays.length} steps`);
  assert.deepStrictEqual(delays.slice(0, 5), [1000, 2000, 4000, 8000, 16000]);
  assert.strictEqual(delays[5], 30000);
  assert.strictEqual(delays[6], 30000);
  assert.strictEqual(delays[7], 30000, "cap holds forever");
  for (const d of delays) {
    assert.ok(d >= 1000 && d <= 30000, `delay ${d} outside 1 s .. 30 s`);
  }
  assert.strictEqual(reader.state(), STATES.ERROR, "closed port keeps the reader in error/backoff");
  reader.stop();
  assert.strictEqual(clocks.pendingCount, 0, "stop() clears the retry timer");
  assert.strictEqual(reader._timer, null);
  reader.dispose();

  // -----------------------------------------------------------------------
  // Real loopback connection against the in-process mock.
  // -----------------------------------------------------------------------
  const mock = new MockGameServer();
  const port = await mock.listen();
  const mockReader = createReader({ port });
  const frames = [];
  const stateSeq = [];
  mockReader.on("frame", (f) => frames.push(Buffer.from(f)));
  mockReader.on("state", (s) => stateSeq.push(s));

  mockReader.start();
  await waitFor(() => stateSeq.includes(STATES.CONNECTING), 5000, "connecting state");
  await waitFor(() => mockReader.state() === STATES.WAITING_FOR_SPAWN, 5000, "metadata before frames");

  // Frames arrive (the player spawned): receiving. Wait until the server
  // registered the call before writing, or the writes race the handler.
  await waitFor(() => mock.streams.length >= 1, 10000, "server saw the call");
  for (const f of FIXTURE_FRAMES) mock.writeFrame(f);
  await waitFor(() => frames.length === FIXTURE_FRAMES.length, 10000, "fixture frames");
  assert.deepStrictEqual(frames, FIXTURE_FRAMES, "frames come out as raw bytes, in order");
  await waitFor(() => mockReader.state() === STATES.RECEIVING, 5000, "receiving state");
  assert.ok(stateSeq.includes(STATES.RECEIVING));

  // The game exits: stream ends -> backoff -> (after restart) reconnect.
  const streamsBefore = mock.streams.length;
  mock.endAllStreams();
  await waitFor(() => mockReader.state() === STATES.ERROR, 10000, "error state after stream end");

  // Restart the mock on the same port; the reader must reconnect.
  await mock.shutdown();
  const mock2 = new MockGameServer();
  await mock2.listen(port);

  frames.length = 0;
  // The reader only reaches RECEIVING when a frame arrives, and the mock only
  // writes after seeing a call: wait for the reconnected call, then write.
  // Waiting for RECEIVING first would deadlock (nothing would ever write).
  await waitFor(() => mock2.streams.length >= 1, 45000, "reconnect after restart");
  await waitFor(() => mockReader.state() === STATES.WAITING_FOR_SPAWN || frames.length >= 1 || mockReader.state() === STATES.RECEIVING, 5000, "reconnect state");
  mock2.writeFrame(FIXTURE_FRAMES[1]);
  await waitFor(() => frames.length >= 1, 10000, "frame after reconnect");
  assert.deepStrictEqual(frames, [FIXTURE_FRAMES[1]]);
  assert.ok(mock2.streams.length >= 1, "server saw a new call after restart");
  assert.ok(streamsBefore >= 1);

  // stop(): state off, call and channel gone, no timers.
  mockReader.stop();
  assert.strictEqual(mockReader.state(), STATES.OFF);
  assert.strictEqual(mockReader._call, null);
  assert.strictEqual(mockReader._channel, null);
  assert.strictEqual(mockReader._timer, null);
  assert.strictEqual(mockReader.isRunning(), false);
  // stop() again is a no-op and does not throw.
  mockReader.stop();
  mockReader.dispose();

  await mock2.shutdown();

  const auth = new MockGameServer();
  auth.challenge = true;
  const secured = createReader({ port: await auth.listen(), backoffBaseMs: 50 });
  try {
    assert.strictEqual(secured.authenticate("fixture value"), false, "no unsolicited credentials");
    secured.start();
    await waitFor(() => secured.state() === STATES.AUTH_REQUIRED, 5000, "challenge");
    assert.strictEqual(secured._timer, null, "no scheduled retry after rejection");
    assert.strictEqual(secured.authenticate("invalid\nvalue"), false);
    assert.strictEqual(secured.authenticate("wrong"), true);
    await waitFor(() => secured.state() === STATES.AUTH_REQUIRED, 5000, "rejected passphrase");
    assert.strictEqual(secured.authenticate("fixture value"), true);
    await waitFor(() => secured.state() === STATES.WAITING_FOR_SPAWN, 5000, "accepted passphrase");
    const accepted = auth.streams.at(-1);
    accepted.write(FIXTURE_FRAMES[0]);
    await waitFor(() => secured.state() === STATES.RECEIVING, 5000, "authenticated frames");
    accepted.end();
    await waitFor(() => secured.state() === STATES.AUTH_REQUIRED, 5000, "fresh challenge after reconnect");
    assert.deepStrictEqual(auth.streams.at(-1).call.metadata.get("authorization"), []);
    assert.strictEqual(auth.streams.length, 4);
  } finally {
    secured.dispose();
    await auth.shutdown();
  }

  console.log("ok");
  console.log("# done test_sc_telemetry_reader.js");
})().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  console.log("# done test_sc_telemetry_reader.js");
  process.exitCode = 1;
});
