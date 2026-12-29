// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * 0.1.133: /auth/me replies bind only to the token they were fetched with.
 * Failed lookups retry; logout cancels the retry.
 */
const assert = require("assert");
const SessionAccount = require("../src/main/session-account");
const IntelGate = require("../src/main/intel-gate");

function makeClock() {
  let now = 1_000;
  const timers = [];
  let nextId = 1;
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = { id: nextId++, at: now + Math.max(0, Number(ms) || 0), fn };
      timers.push(id);
      return id;
    },
    clearTimeout(id) {
      const idx = timers.indexOf(id);
      if (idx >= 0) timers.splice(idx, 1);
    },
    async advance(ms, opts) {
      now += Math.max(0, Number(ms) || 0);
      const due = timers.filter((row) => row.at <= now).sort((a, b) => a.at - b.at);
      for (const row of due) {
        const idx = timers.indexOf(row);
        if (idx >= 0) timers.splice(idx, 1);
        const result = row.fn();
        if (!opts || opts.wait !== false) await result;
      }
    },
  };
}

function makeCtx() {
  let token = "tok-A";
  let accountId = "";
  const notes = [];
  let saved = 0;
  return {
    notes,
    saved: () => saved,
    getToken: () => token,
    setToken: (next) => { token = next; },
    setAccountId: (id) => { accountId = id; },
    getAccountId: () => accountId,
    noteSession: (t, account) => { notes.push({ token: t, account }); },
    save: () => { saved += 1; },
  };
}

async function main() {
  const kite = { authenticated: true, user: { id: "42", rsi_handle: "SynthKite" } };
  const other = { authenticated: true, user: { id: "99", rsi_handle: "SynthOther" } };

  {
    const ctx = makeCtx();
    const ok = SessionAccount.applySessionAccount(kite, "tok-A", ctx);
    assert.strictEqual(ok.applied, true);
    assert.strictEqual(ok.id, "id:42");
    assert.strictEqual(ctx.getAccountId(), "id:42");
    assert.strictEqual(ctx.saved(), 1);
  }

  // R1: restored as A, A's lookup is slow, then the user signs in as B.
  // A's late reply must not release the hold under B's token.
  {
    const ctx = makeCtx();
    ctx.noteSession("tok-A");
    ctx.setToken("tok-B");
    const late = SessionAccount.applySessionAccount(kite, "tok-A", ctx);
    assert.strictEqual(late.ignored, "token-changed");
    assert.strictEqual(late.applied, false);
    assert.strictEqual(ctx.getAccountId(), "");
    assert.strictEqual(ctx.saved(), 0);
    const now = SessionAccount.applySessionAccount(other, "tok-B", ctx);
    assert.strictEqual(now.applied, true);
    assert.strictEqual(now.id, "id:99");
  }

  // R2: a late refreshWksMember reply for A must not save A's id next to B's token.
  {
    const ctx = makeCtx();
    SessionAccount.applySessionAccount(kite, "tok-A", ctx);
    assert.strictEqual(ctx.getAccountId(), "id:42");
    ctx.setToken("tok-B");
    ctx.setAccountId("");
    const late = SessionAccount.applySessionAccount(kite, "tok-A", ctx);
    assert.strictEqual(late.ignored, "token-changed");
    assert.strictEqual(ctx.getAccountId(), "", "late A reply does not write A's id next to B");
  }

  // Recovery after an outage resumes; logout cancels the retry.
  {
    const clock = makeClock();
    let token = "tok-A";
    let accountId = "";
    let calls = 0;
    const notes = [];
    const pauses = [];
    const binder = SessionAccount.createAccountBinder({
      getToken: () => token,
      setAccountId: (id) => { accountId = id; },
      noteSession: (t, account) => { notes.push({ token: t, account }); },
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      fetchMe: async (used) => {
        calls += 1;
        if (calls === 1) return { ok: false, status: 503, me: null, usedToken: used };
        return { ok: true, status: 200, me: kite, usedToken: used };
      },
      onPaused: (on) => { pauses.push(on); },
    });
    const first = await binder.bind("tok-A");
    assert.strictEqual(first.applied, false);
    assert.strictEqual(first.held, true);
    assert.ok(binder.paused(), "failed lookup pauses intel sharing");
    assert.deepStrictEqual(pauses, [true]);
    await clock.advance(SessionAccount.AUTH_RETRY_MIN_MS);
    assert.strictEqual(accountId, "id:42", "retry after the outage binds the account");
    assert.strictEqual(binder.paused(), false);
    assert.ok(pauses.includes(false));
    assert.ok(calls >= 2);

    calls = 0;
    accountId = "";
    const again = await binder.bind("tok-A");
    assert.strictEqual(again.held, true);
    assert.ok(binder.paused());
    token = "";
    binder.cancelRetry();
    await clock.advance(SessionAccount.AUTH_RETRY_MAX_MS);
    assert.strictEqual(calls, 1, "retry stops on logout");
    assert.strictEqual(accountId, "");
    assert.strictEqual(binder.paused(), false);
  }

  {
    const wait = SessionAccount.authRetryWaitMs(1, 45000, () => 0);
    assert.ok(wait >= 45000, "Retry-After is honoured");
    assert.ok(wait <= SessionAccount.AUTH_RETRY_MAX_MS);
    const cap = SessionAccount.authRetryWaitMs(8, 0, () => 1);
    assert.strictEqual(cap, SessionAccount.AUTH_RETRY_MAX_MS);
  }

  {
    const clock = makeClock();
    const { up } = (() => {
      const settings = { intelStreamEnabled: true, sessionToken: "tok-A", gameLogEnabled: true };
      return {
        up: IntelGate.createIntelUploader({
          getSettings: () => settings,
          getShard: () => "pub_test_10000001_1",
          post: () => ({ ok: true }),
          now: clock.now,
          setTimeout: clock.setTimeout,
          clearTimeout: clock.clearTimeout,
          eager: false,
        }),
      };
    })();
    SessionAccount.bindRestoredIdentity(up.noteSession.bind(up), "tok-A", "id:42");
    assert.strictEqual(up.accountId(), "id:42");
    assert.ok(up.accountHeld());
  }

  // Q: a late throw / timeout / stale-200 for A's lookup must not cancel B.
  async function qLateA(kind) {
    const clock = makeClock();
    let token = "tok-A";
    let accountId = "";
    const calls = [];
    let finishA;
    const binder = SessionAccount.createAccountBinder({
      getToken: () => token,
      setAccountId: (id) => { accountId = id; },
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      fetchMe: async (used) => {
        calls.push(used);
        if (used === "tok-A" && calls.filter((t) => t === "tok-A").length === 1) {
          if (kind === "throw") throw new Error("lookup failed");
          if (kind === "timeout") return new Promise(() => {});
          return new Promise((resolve) => {
            finishA = () => resolve({ ok: true, status: 200, me: kite, usedToken: used });
          });
        }
        if (used === "tok-B" && calls.filter((t) => t === "tok-B").length === 1) {
          return { ok: false, status: 503, me: null, usedToken: used };
        }
        return { ok: true, status: 200, me: other, usedToken: used };
      },
    });
    const pendingA = binder.bind("tok-A");
    token = "tok-B";
    const b = await binder.bind("tok-B");
    assert.strictEqual(b.held, true);
    assert.strictEqual(binder.retryToken(), "tok-B");
    assert.ok(binder.hasTimer(), "B scheduled a retry");
    if (kind === "timeout") {
      await clock.advance(SessionAccount.bindFetchMs(0));
    } else if (kind === "stale-200") {
      finishA();
    }
    const lateA = await pendingA;
    assert.ok(lateA.held || lateA.ignored === "token-changed", kind);
    assert.strictEqual(binder.retryToken(), "tok-B", `${kind}: B's retry survives`);
    assert.ok(binder.hasTimer(), `${kind}: B's retry timer is still set`);
    await clock.advance(SessionAccount.AUTH_RETRY_MIN_MS);
    assert.strictEqual(accountId, "id:99", `${kind}: B binds`);
  }
  await qLateA("throw");
  await qLateA("timeout");
  await qLateA("stale-200");

  // Timer: logout cancels the retry.
  {
    const clock = makeClock();
    let token = "tok-A";
    let calls = 0;
    const binder = SessionAccount.createAccountBinder({
      getToken: () => token,
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      fetchMe: async (used) => {
        calls += 1;
        return { ok: false, status: 503, me: null, usedToken: used };
      },
    });
    await binder.bind("tok-A");
    assert.ok(binder.hasTimer());
    token = "";
    binder.cancelRetry();
    assert.strictEqual(binder.hasTimer(), false);
    assert.strictEqual(binder.paused(), false);
    await clock.advance(SessionAccount.AUTH_RETRY_MAX_MS);
    assert.strictEqual(calls, 1, "logout cancels the retry");
  }

  // Timer: an account change cancels the previous retry.
  {
    const clock = makeClock();
    let token = "tok-A";
    const calls = [];
    const binder = SessionAccount.createAccountBinder({
      getToken: () => token,
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      fetchMe: async (used) => {
        calls.push(used);
        if (used === "tok-B") {
          return { ok: true, status: 200, me: other, usedToken: used };
        }
        return { ok: false, status: 503, me: null, usedToken: used };
      },
    });
    await binder.bind("tok-A");
    assert.ok(binder.hasTimer());
    token = "tok-B";
    const b = await binder.bind("tok-B");
    assert.strictEqual(b.applied, true);
    assert.strictEqual(binder.hasTimer(), false, "account change cancels A's retry");
    await clock.advance(SessionAccount.AUTH_RETRY_MAX_MS);
    assert.deepStrictEqual(calls, ["tok-A", "tok-B"]);
  }

  // Timer: repeated failures never double-schedule.
  {
    const clock = makeClock();
    let calls = 0;
    const binder = SessionAccount.createAccountBinder({
      getToken: () => "tok-A",
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      fetchMe: async (used) => {
        calls += 1;
        return { ok: false, status: 503, me: null, usedToken: used };
      },
    });
    await binder.bind("tok-A");
    await binder.bind("tok-A");
    assert.ok(binder.hasTimer());
    await clock.advance(SessionAccount.AUTH_RETRY_MIN_MS);
    assert.strictEqual(calls, 3, "repeated failures never double-schedule");
  }

  // Sharing-off stops retries; turning it back on resumes. 401 clears the hint.
  {
    const clock = makeClock();
    let token = "tok-A";
    let sharing = true;
    let calls = 0;
    const pauses = [];
    const binder = SessionAccount.createAccountBinder({
      getToken: () => token,
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      sharingOn: () => sharing,
      onPaused: (on) => { pauses.push(on); },
      fetchMe: async (used) => {
        calls += 1;
        if (calls === 3) return { ok: false, status: 401, me: { authenticated: false }, usedToken: used };
        return { ok: false, status: 503, me: null, usedToken: used };
      },
    });
    await binder.bind("tok-A");
    assert.ok(binder.paused());
    assert.ok(binder.hasTimer());
    sharing = false;
    binder.noteSharing(false);
    assert.strictEqual(binder.hasTimer(), false);
    assert.strictEqual(binder.paused(), false, "hint is hidden while sharing is off");
    await clock.advance(SessionAccount.AUTH_RETRY_MIN_MS);
    assert.strictEqual(calls, 1, "no retry while sharing is off");
    sharing = true;
    binder.noteSharing(true);
    assert.ok(binder.hasTimer());
    assert.ok(binder.paused(), "hint returns when sharing is on and a retry is pending");
    await clock.advance(SessionAccount.AUTH_RETRY_MIN_MS);
    assert.strictEqual(calls, 2, "retry resumes when sharing is turned back on");
    await binder.bind("tok-A");
    assert.strictEqual(calls, 3);
    assert.strictEqual(binder.paused(), false, "401 clears the sharing-paused hint");
    assert.strictEqual(binder.hasTimer(), false, "401 leaves nothing retrying");
  }

  // Binder request timeout reports 0 to the limiter and schedules a retry.
  {
    const clock = makeClock();
    const limiterNotes = [];
    const binder = SessionAccount.createAccountBinder({
      getToken: () => "tok-A",
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      fetchTimeoutMs: SessionAccount.BIND_FETCH_MS,
      limiter: {
        acquire: async () => true,
        release() {},
        noteResult(status) { limiterNotes.push(Number(status) || 0); },
      },
      fetchMe: () => new Promise(() => {}),
    });
    const pending = binder.bind("tok-A");
    await clock.advance(SessionAccount.BIND_FETCH_MS);
    const timed = await pending;
    assert.strictEqual(timed.held, true);
    assert.ok(limiterNotes.includes(0), "timeout is reported to the limiter");
    assert.ok(binder.hasTimer());
    assert.ok(binder.paused());
  }

  // U: timeout grows 15s → 30s → 60s so a slow but working /auth/me eventually binds.
  {
    assert.strictEqual(SessionAccount.bindFetchMs(0), SessionAccount.BIND_FETCH_MS);
    assert.strictEqual(SessionAccount.bindFetchMs(1), 30 * 1000);
    assert.strictEqual(SessionAccount.bindFetchMs(2), SessionAccount.BIND_FETCH_MAX_MS);
    assert.strictEqual(SessionAccount.bindFetchMs(8), SessionAccount.BIND_FETCH_MAX_MS);
    const clock = makeClock();
    let accountId = "";
    const timeouts = [];
    const binder = SessionAccount.createAccountBinder({
      getToken: () => "tok-A",
      setAccountId: (id) => { accountId = id; },
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      fetchMe: async (used, extra) => {
        timeouts.push(Number(extra && extra.timeoutMs) || 0);
        if ((extra && extra.timeoutMs) < 20000) return new Promise(() => {});
        return { ok: true, status: 200, me: kite, usedToken: used };
      },
    });
    const pending = binder.bind("tok-A");
    await clock.advance(SessionAccount.bindFetchMs(0));
    assert.strictEqual((await pending).held, true);
    assert.strictEqual(timeouts[0], SessionAccount.BIND_FETCH_MS);
    assert.strictEqual(accountId, "", "a 15s cap never binds a slower /auth/me");
    await clock.advance(SessionAccount.AUTH_RETRY_MIN_MS);
    assert.strictEqual(timeouts[1], 30 * 1000, "second attempt grows the timeout");
    assert.strictEqual(accountId, "id:42", "slow but working server eventually binds");
  }

  // V: 2xx is not reported to the limiter; empty body is a failure, not a 200.
  {
    const notes = [];
    const binder = SessionAccount.createAccountBinder({
      getToken: () => "tok-A",
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      random: () => 0,
      limiter: { acquire: async () => true, release() {}, noteResult(status) { notes.push(Number(status) || 0); } },
      fetchMe: async (used) => ({ ok: true, status: 200, me: kite, usedToken: used }),
    });
    const ok = await binder.bind("tok-A");
    assert.strictEqual(ok.applied, true);
    assert.ok(!notes.includes(200), "2xx must not inform the limiter");
  }
  {
    const clock = makeClock();
    const notes = [];
    const binder = SessionAccount.createAccountBinder({
      getToken: () => "tok-A",
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      limiter: { acquire: async () => true, release() {}, noteResult(status) { notes.push(Number(status) || 0); } },
      fetchMe: async (used) => ({ ok: true, status: 200, me: null, usedToken: used }),
    });
    const empty = await binder.bind("tok-A");
    assert.strictEqual(empty.held, true);
    assert.ok(notes.includes(0), "empty body is a failure");
    assert.ok(!notes.includes(200), "empty body is not reported as 200");
  }

  // W: Retry-After due time is kept across a sharing off/on toggle.
  {
    const clock = makeClock();
    let sharing = true;
    let calls = 0;
    const binder = SessionAccount.createAccountBinder({
      getToken: () => "tok-A",
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      sharingOn: () => sharing,
      fetchMe: async (used) => {
        calls += 1;
        if (calls === 1) return { ok: false, status: 503, me: null, usedToken: used, retryAfterMs: 45000 };
        return { ok: true, status: 200, me: kite, usedToken: used };
      },
    });
    await binder.bind("tok-A");
    assert.ok(binder.hasTimer());
    sharing = false;
    binder.noteSharing(false);
    await clock.advance(20000);
    sharing = true;
    binder.noteSharing(true);
    assert.ok(binder.hasTimer());
    await clock.advance(20000);
    assert.strictEqual(calls, 1, "Retry-After due time is kept across the toggle");
    await clock.advance(5000);
    assert.strictEqual(calls, 2, "retry fires at the original Retry-After due time");
  }

  // W': sharing toggle while a retry is in flight must not start another /auth/me
  // and must not ignore Retry-After. These fail if noteSharing re-arms blindly.
  async function flushMicro() {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  }
  {
    const clock = makeClock();
    let sharing = true;
    let calls = 0;
    let current = 0;
    let peak = 0;
    let finish;
    const binder = SessionAccount.createAccountBinder({
      getToken: () => "tok-A",
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      sharingOn: () => sharing,
      fetchMe: (used) => {
        calls += 1;
        current += 1;
        peak = Math.max(peak, current);
        const done = (value) => {
          current -= 1;
          return value;
        };
        if (calls === 1) {
          return Promise.resolve(done({
            ok: false, status: 503, me: null, usedToken: used, retryAfterMs: 600000,
          }));
        }
        if (calls === 2) {
          return new Promise((resolve) => {
            finish = (value) => resolve(done(value));
          });
        }
        return Promise.resolve(done({ ok: true, status: 200, me: kite, usedToken: used }));
      },
    });
    await binder.bind("tok-A");
    assert.strictEqual(calls, 1);
    await clock.advance(600000, { wait: false });
    await flushMicro();
    assert.strictEqual(calls, 2, "retry is in flight");
    assert.ok(binder.inFlight());
    assert.strictEqual(peak, 1, "exactly 1 concurrent /auth/me before toggles");
    for (let i = 0; i < 10; i += 1) {
      sharing = false;
      binder.noteSharing(false);
      sharing = true;
      binder.noteSharing(true);
    }
    await clock.advance(1, { wait: false });
    await flushMicro();
    assert.strictEqual(calls, 2, "toggle off/on N times does not start a new lookup");
    assert.strictEqual(peak, 1, "exactly 1 concurrent /auth/me");
    assert.ok(binder.inFlight(), "original retry is still the in-flight lookup");
    assert.strictEqual(binder.hasTimer(), false, "toggle while in flight does not re-arm a timer");

    finish({ ok: false, status: 503, me: null, usedToken: "tok-A", retryAfterMs: 600000 });
    await flushMicro();
    assert.strictEqual(calls, 2);
    // Regression (also passes on d3e6 / without the in-flight token guard):
    // a scheduled Retry-After is kept across a toggle.
    assert.ok(binder.hasTimer(), "Retry-After is scheduled after the in-flight failure");
    sharing = false;
    binder.noteSharing(false);
    sharing = true;
    binder.noteSharing(true);
    await clock.advance(100000);
    assert.strictEqual(calls, 2, "regression: next attempt waits for Retry-After");
    await clock.advance(500000);
    assert.strictEqual(calls, 3, "regression: retry runs only after Retry-After");
  }
  {
    // Regression (also passes on d3e6): success clears retryToken, so a
    // later toggle does not start another lookup.
    const clock = makeClock();
    let sharing = true;
    let calls = 0;
    const binder = SessionAccount.createAccountBinder({
      getToken: () => "tok-A",
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      sharingOn: () => sharing,
      fetchMe: async (used) => {
        calls += 1;
        if (calls === 1) return { ok: false, status: 503, me: null, usedToken: used };
        return { ok: true, status: 200, me: kite, usedToken: used };
      },
    });
    await binder.bind("tok-A");
    await clock.advance(SessionAccount.AUTH_RETRY_MIN_MS);
    assert.strictEqual(calls, 2);
    assert.strictEqual(binder.hasTimer(), false);
    assert.strictEqual(binder.retryToken(), "");
    sharing = false;
    binder.noteSharing(false);
    sharing = true;
    binder.noteSharing(true);
    await clock.advance(SessionAccount.AUTH_RETRY_MAX_MS);
    assert.strictEqual(calls, 2, "regression: toggle after success does not trigger an extra lookup");
  }

  // W'': an older token still in flight must not drop the new session's retry.
  {
    const clock = makeClock();
    let token = "tok-A";
    let sharing = true;
    let accountId = "";
    let bCalls = 0;
    const binder = SessionAccount.createAccountBinder({
      getToken: () => token,
      setAccountId: (id) => { accountId = id; },
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      sharingOn: () => sharing,
      fetchMe: (used) => {
        if (used === "tok-A") return new Promise(() => {});
        bCalls += 1;
        if (bCalls === 1) {
          return Promise.resolve({ ok: false, status: 503, me: null, usedToken: used });
        }
        return Promise.resolve({ ok: true, status: 200, me: kite, usedToken: used });
      },
    });
    binder.bind("tok-A");
    await flushMicro();
    assert.ok(binder.inFlight(), "old-token lookup is in flight");
    token = "tok-B";
    const firstB = await binder.bind("tok-B");
    assert.strictEqual(firstB.held, true);
    assert.strictEqual(binder.retryToken(), "tok-B");
    assert.ok(binder.hasTimer());
    assert.ok(binder.paused(), "retrying hint is on after the new session's first fail");
    sharing = false;
    binder.noteSharing(false);
    sharing = true;
    binder.noteSharing(true);
    assert.ok(binder.hasTimer(), "W'': new session retry is re-armed while old lookup is in flight");
    await clock.advance(SessionAccount.AUTH_RETRY_MIN_MS);
    assert.strictEqual(accountId, "id:42", "W'': new session binds after recovery");
    assert.strictEqual(binder.paused(), false, "W'': hint clears");
  }

  // T-2: retryDueAt is consumed when either timer fires, so the next retry
  // is not blocked by a stale long Retry-After due time.
  {
    const clock = makeClock();
    let calls = 0;
    let finish2;
    const binder = SessionAccount.createAccountBinder({
      getToken: () => "tok-A",
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      fetchMe: (used) => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve({
            ok: false, status: 503, me: null, usedToken: used, retryAfterMs: 600000,
          });
        }
        if (calls === 2) {
          return new Promise((resolve) => { finish2 = resolve; });
        }
        return Promise.resolve({ ok: true, status: 200, me: kite, usedToken: used });
      },
    });
    await binder.bind("tok-A");
    assert.ok(binder.retryDueAt() > clock.now());
    await clock.advance(600000, { wait: false });
    await flushMicro();
    assert.strictEqual(binder.retryDueAt(), 0, "T-2: scheduleRetry timer consumes retryDueAt");
    assert.strictEqual(calls, 2);
    assert.ok(binder.inFlight());
    finish2({ ok: false, status: 503, me: null, usedToken: "tok-A" });
    await flushMicro();
    const afterFire = binder.retryDueAt();
    assert.ok(afterFire > clock.now(), "T-2: a new short backoff is scheduled");
    assert.ok(afterFire - clock.now() <= 60 * 1000, "T-2: next due is the short backoff, not the stale 600s");
    await clock.advance(60 * 1000);
    assert.strictEqual(calls, 3, "T-2: next retry is not blocked by a stale due time");
  }
  {
    const clock = makeClock();
    let sharing = true;
    let calls = 0;
    const binder = SessionAccount.createAccountBinder({
      getToken: () => "tok-A",
      setAccountId: () => {},
      noteSession: () => {},
      save: () => {},
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      random: () => 0,
      sharingOn: () => sharing,
      fetchMe: (used) => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve({
            ok: false, status: 503, me: null, usedToken: used, retryAfterMs: 45000,
          });
        }
        return new Promise(() => {});
      },
    });
    await binder.bind("tok-A");
    sharing = false;
    binder.noteSharing(false);
    sharing = true;
    binder.noteSharing(true);
    await clock.advance(45000, { wait: false });
    await flushMicro();
    assert.strictEqual(binder.retryDueAt(), 0, "T-2: noteSharing timer consumes retryDueAt");
    assert.strictEqual(calls, 2);
    assert.ok(binder.inFlight());
  }

  console.log("test_session_account ok");
  console.log("# done test_session_account.js");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
