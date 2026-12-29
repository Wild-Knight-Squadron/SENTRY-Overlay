// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

// REP-139-33 (): reputation API client - batching, 5-minute cache,
// 429/Retry-After handling, graceful fallback. Fixture-mode: a stub server
// answers the contract shapes with fictional players only.

// Acceptance:
// - 120 targets produce 3 POST requests (batches of at most 50).
// - a second lookup hits the cache (zero new requests); negative results
// and "unavailable" entries are cached too (>= 5 min TTL).
// - 404 and 429 (with Retry-After) are handled without throwing; the
// client waits out Retry-After before its bounded retry.
// - communityReputation.enabled false makes ZERO requests, no cache growth,
// and every entry point resolves "unavailable".
// - an old-API response without the new fields yields "unavailable".
// - in-flight requests are de-duplicated (concurrent callers share one).
// - the main.js wiring uses the existing overlayApiRequest helper and the
// settings overlayConfig gate (no hard-coded host anywhere).

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  createReputationClient,
  normalizeTarget,
  validatePublicResult,
  BATCH_MAX,
  CACHE_TTL_MS,
} = require("../src/main/reputation-client");

// ─── fixtures (fictional only) ───

const rep = (over) => Object.assign({
  score: 72, confidence: "medium", quorum_met: true, sample_size: 14,
  attributed_count: 11, anonymous_count: 3, org_diversity: 8,
  calculated_at: "2026-12-20T10:00:00Z",
}, over || {});

const pubObj = (id, over) => ({
  schema: "sentry.reputation.public.v1",
  target: { type: "citizen", id },
  reputation: rep(over && over.rep),
  tags: {
    playstyle: [{ tag_id: "pvp", label: "PvP", count: 9, anonymous_count: 1 }],
    conduct: [{ tag_id: "honorable", label: "Honorable", polarity: "positive", count: 6, anonymous_count: 0 }],
  },
  summary: "11 attributed across 8 orgs, 3 anonymous",
  notice: "community-reported disclaimer",
});

// Below quorum: score null, quorum_met false, confidence none, empty tags.
const belowQuorum = (id) => pubObj(id, {
  rep: { score: null, confidence: "none", quorum_met: false, sample_size: 1,
    attributed_count: 1, anonymous_count: 0, org_diversity: 1 },
});

// ─── stub server ───

function makeStub() {
  const state = {
    requests: [],           // {method, path, body}
    sleeps: [],             // ms passed to sleep()
    respond: null,          // (req) -> response object
  };
  state.respond = (req) => {
    if (req.method === "POST" && req.path === "/api/v1/public/reputation/batch") {
      const targets = (req.body && req.body.targets) || [];
      return {
        ok: true, status: 200,
        data: {
          results: targets.map((t) => pubObj(t.id)),
          missing: [],
        },
        headers: {},
      };
    }
    return { ok: false, status: 404, data: {}, headers: {} };
  };
  const request = async (spec) => {
    state.requests.push({ method: spec.method, path: spec.path, body: spec.body });
    return state.respond(spec);
  };
  const sleep = async (ms) => { state.sleeps.push(ms); };
  return { state, request, sleep };
}

function makeClient(enabled, stub) {
  let t = 1_000_000;
  const client = createReputationClient({
    request: stub.request,
    isEnabled: () => enabled,
    now: () => t,
    sleep: stub.sleep,
  });
  return { client, advance: (ms) => { t += ms; } };
}

const targets = (n, prefix) => Array.from({ length: n }, (_, i) => ({
  type: "citizen", id: `${prefix || "SynthPilot"}${String(i).padStart(3, "0")}`,
}));

// ─── 1. batching: 120 targets -> 3 requests of <= 50 ───

(async () => {
  assert.strictEqual(BATCH_MAX, 50, "batch cap is 50");
  {
    const stub = makeStub();
    const { client } = makeClient(true, stub);
    const out = await client.lookupPublic(targets(120));
    assert.strictEqual(out.size, 120, "every target answered");
    assert.strictEqual(stub.state.requests.length, 3, "120 targets -> 3 batch requests");
    for (const req of stub.state.requests) {
      assert.strictEqual(req.method, "POST");
      assert.strictEqual(req.path, "/api/v1/public/reputation/batch");
      assert.ok(req.body.targets.length <= 50, `batch size <= 50 (got ${req.body.targets.length})`);
      assert.ok(req.body.targets.every((t) => t.type === "citizen" && typeof t.id === "string"));
    }
    const sizes = stub.state.requests.map((r) => r.body.targets.length);
    assert.deepStrictEqual(sizes, [50, 50, 20], "batches are 50/50/20");
    for (const entry of out.values()) {
      assert.strictEqual(entry.status, "available");
      assert.strictEqual(entry.result.reputation.score, 72);
      assert.strictEqual(entry.result.notice, "community-reported disclaimer",
        "wording comes from the response, not hard-coded");
    }
  }

  // ─── 2. cache: second lookup hits it; TTL >= 5 min; negatives cached ───
  {
    const stub = makeStub();
    const { client, advance } = makeClient(true, stub);
    const list = targets(10, "SynthCache");
    const first = await client.lookupPublic(list);
    assert.strictEqual(stub.state.requests.length, 1, "one request for the first lookup");
    const second = await client.lookupPublic(list);
    assert.strictEqual(stub.state.requests.length, 1, "second lookup hits the cache (no new request)");
    assert.deepStrictEqual([...second.keys()].sort(), [...first.keys()].sort());

    // Below-quorum and "unavailable" results are cached too.
    stub.state.respond = (req) => {
      const t = (req.body && req.body.targets) || [];
      return {
        ok: true, status: 200,
        data: { results: t.map((x) => belowQuorum(x.id)), missing: t.slice(1, 2) },
        headers: {},
      };
    };
    const neg = await client.lookupPublic(targets(5, "SynthNeg"));
    assert.strictEqual(stub.state.requests.length, 2);
    for (const entry of neg.values()) {
      if (entry.status === "available") {
        assert.strictEqual(entry.result.reputation.score, null, "below quorum shows no number");
        assert.strictEqual(entry.result.reputation.quorumMet, false);
        assert.strictEqual(entry.result.reputation.confidence, "none");
      } else {
        assert.strictEqual(entry.status, "unavailable");
      }
    }
    const neg2 = await client.lookupPublic(targets(5, "SynthNeg"));
    assert.strictEqual(stub.state.requests.length, 2, "negative results are cached");

    // TTL: still cached just under 5 min, expired just over.
    advance(CACHE_TTL_MS - 1000);
    await client.lookupPublic(targets(5, "SynthNeg"));
    assert.strictEqual(stub.state.requests.length, 2, "cache lives at least 5 minutes");
    advance(2000);
    await client.lookupPublic(targets(5, "SynthNeg"));
    assert.strictEqual(stub.state.requests.length, 3, "cache expires after 5 minutes");
  }

  // ─── 3. in-flight de-duplication ───
  {
    const stub = makeStub();
    const { client } = makeClient(true, stub);
    const list = targets(4, "SynthFlight");
    const [a, b] = await Promise.all([client.lookupPublic(list), client.lookupPublic(list)]);
    assert.strictEqual(stub.state.requests.length, 1, "concurrent callers share one in-flight request");
    assert.strictEqual(a.size, 4);
    assert.strictEqual(b.size, 4);
    // The joining caller gets real entries (the shared promise resolves to a
    // batch Map; the join must pick its own entry out of it).
    for (const entry of b.values()) {
      assert.strictEqual(entry.status, "available", "joining caller receives available entries");
      assert.strictEqual(entry.result.reputation.score, 72);
    }
    // A join that starts after the first lookup is already in flight also
    // receives proper entries (not a raw Map).
    const stub2 = makeStub();
    let gate = null;
    stub2.state.respond = (req) => new Promise((resolve) => {
      gate = resolve;
      stub2.state.respondDone = () => resolve({
        ok: true, status: 200,
        data: { results: ((req.body && req.body.targets) || []).map((t) => pubObj(t.id)), missing: [] },
        headers: {},
      });
    });
    const c2 = makeClient(true, stub2).client;
    const first = c2.lookupPublic(targets(2, "SynthJoin"));
    const second = c2.lookupPublic(targets(2, "SynthJoin"));
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(stub2.state.requests.length, 1, "second caller joins the in-flight batch");
    if (stub2.state.respondDone) stub2.state.respondDone();
    const [r1, r2] = await Promise.all([first, second]);
    assert.strictEqual(r2.size, 2, "joining caller gets one entry per target");
    for (const entry of r2.values()) {
      assert.strictEqual(entry.status, "available");
      assert.ok(entry.result && entry.result.reputation, "entry is a result object, not a Map");
    }
    assert.strictEqual(r1.size, 2);
  }

  // ─── 4. 404: feature off on the server -> unavailable, no throw ───
  {
    const stub = makeStub();
    stub.state.respond = () => ({ ok: false, status: 404, data: {}, headers: {} });
    const { client } = makeClient(true, stub);
    const out = await client.lookupPublic(targets(3, "Synth404"));
    assert.strictEqual(out.size, 3);
    for (const entry of out.values()) {
      assert.strictEqual(entry.status, "unavailable");
      assert.strictEqual(entry.reason, "unavailable");
    }
    // Cached as unavailable.
    await client.lookupPublic(targets(3, "Synth404"));
    assert.strictEqual(stub.state.requests.length, 1, "404 result cached as unavailable");
  }

  // ─── 5. 429: Retry-After honored, bounded retry, no throw ───
  {
    const stub = makeStub();
    let calls = 0;
    stub.state.respond = () => {
      calls += 1;
      if (calls === 1) {
        return { ok: false, status: 429, data: {}, headers: { "retry-after": "30" } };
      }
      return { ok: true, status: 200, data: { results: [pubObj("SynthPilot000")], missing: [] }, headers: {} };
    };
    const { client } = makeClient(true, stub);
    const out = await client.lookupPublic([{ type: "citizen", id: "SynthPilot000" }]);
    assert.strictEqual(calls, 2, "one retry after honoring Retry-After");
    assert.ok(stub.state.sleeps.includes(30000), `waited out Retry-After 30s (slept: ${stub.state.sleeps.join(",")})`);
    assert.strictEqual(out.get("citizen\u0000SynthPilot000").status, "available");
  }
  {
    // 429 twice: the bounded retry gives up -> unavailable, never throws.
    const stub = makeStub();
    stub.state.respond = () => ({ ok: false, status: 429, data: {}, headers: {} });
    const { client } = makeClient(true, stub);
    const out = await client.lookupPublic([{ type: "citizen", id: "SynthPilot001" }]);
    assert.strictEqual(out.get("citizen\u0000SynthPilot001").status, "unavailable");
    assert.strictEqual(stub.state.requests.length, 2, "at most one retry");
  }
  {
    // A client-level hold blocks the NEXT lookup until Retry-After passes.
    const stub = makeStub();
    let calls = 0;
    stub.state.respond = () => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 429, data: {}, headers: { "retry-after": "20" } };
      return { ok: true, status: 200, data: { results: [pubObj("SynthPilot002")], missing: [] }, headers: {} };
    };
    const { client } = makeClient(true, stub);
    await client.lookupPublic([{ type: "citizen", id: "SynthPilot002" }]);
    const sleepsBefore = stub.state.sleeps.length;
    await client.lookupPublic([{ type: "citizen", id: "SynthPilot003" }]);
    assert.ok(stub.state.sleeps.length > sleepsBefore, "the 429 hold applies to later requests too");
  }

  // ─── 6. disabled: zero requests, no cache growth, everything unavailable ───
  {
    const stub = makeStub();
    const { client } = makeClient(false, stub);
    const out = await client.lookupPublic(targets(120, "SynthOff"));
    assert.strictEqual(stub.state.requests.length, 0, "disabled makes zero requests");
    assert.strictEqual(out.size, 120);
    for (const entry of out.values()) {
      assert.strictEqual(entry.status, "unavailable");
      assert.strictEqual(entry.reason, "disabled");
    }
    assert.strictEqual(client.cacheSize(), 0, "disabled never caches");
    const signed = await client.lookupSigned({ type: "citizen", id: "SynthOff000" }, "private");
    assert.strictEqual(signed.status, "unavailable");
    assert.strictEqual(await client.lookupBreakdown({ type: "citizen", id: "SynthOff000" }, "private"), null);
    assert.strictEqual(stub.state.requests.length, 0, "signed/breakdown also inert while disabled");
    // Turning it on later works.
    const on = makeClient(true, stub);
    const outOn = await on.client.lookupPublic(targets(2, "SynthOn"));
    assert.strictEqual(stub.state.requests.length, 1, "enabling the feature starts requesting");
    assert.strictEqual(outOn.size, 2);
  }

  // ─── 7. old-API response without the new fields -> unavailable ───
  {
    const stub = makeStub();
    stub.state.respond = () => ({
      ok: true, status: 200,
      data: { results: [{ target: { type: "citizen", id: "SynthPilot000" }, reputation: { score: 72 } }], missing: [] },
      headers: {},
    });
    const { client } = makeClient(true, stub);
    const out = await client.lookupPublic([{ type: "citizen", id: "SynthPilot000" }]);
    assert.strictEqual(out.get("citizen\u0000SynthPilot000").status, "unavailable",
      "a response missing schema/confidence/quorum is unavailable");
  }
  {
    // Garbage JSON-ish bodies never throw.
    const stub = makeStub();
    stub.state.respond = () => ({ ok: true, status: 200, data: "not-an-object", headers: {} });
    const { client } = makeClient(true, stub);
    const out = await client.lookupPublic([{ type: "citizen", id: "SynthPilot004" }]);
    assert.strictEqual(out.get("citizen\u0000SynthPilot004").status, "unavailable");
  }
  {
    // A throwing request helper is swallowed too.
    const stub = makeStub();
    const { client } = makeClient(true, stub);
    const boom = createReputationClient({
      request: () => { throw new Error("network down"); },
      isEnabled: () => true,
      sleep: stub.sleep,
    });
    const out = await boom.lookupPublic([{ type: "citizen", id: "SynthPilot005" }]);
    assert.strictEqual(out.get("citizen\u0000SynthPilot005").status, "unavailable");
  }

  // ─── 8. signed-in views: one target at a time, never bulk ───
  {
    const stub = makeStub();
    stub.state.respond = (req) => {
      if (req.method === "GET" && /^\/api\/v1\/reputation\/target\/citizen\/[^/?]+(\?|\/)/.test(req.path)) {
        const id = decodeURIComponent(req.path.split("/")[5]);
        return {
          ok: true, status: 200,
          data: Object.assign(pubObj(id), {
            view: "private", trust_rules_applied: 3,
            your_entries: { public: null, private: { entry_id: "e1", visibility: "private", anonymous: false, score: 80, tag_ids: ["pvp"], updated_at: "2026-12-20T09:00:00Z" } },
          }),
          headers: {},
        };
      }
      return { ok: false, status: 404, data: {}, headers: {} };
    };
    const { client } = makeClient(true, stub);
    const one = await client.lookupSigned({ type: "citizen", id: "SynthPilotA" }, "private");
    assert.strictEqual(one.status, "available");
    assert.strictEqual(one.view, "private");
    assert.strictEqual(one.trustRulesApplied, 3);
    assert.ok(one.yourEntries && one.yourEntries.private);
    // Second signed lookup: cache hit.
    await client.lookupSigned({ type: "citizen", id: "SynthPilotA" }, "private");
    assert.strictEqual(stub.state.requests.length, 1, "signed lookups cached per target+view");
    // Different view -> different entry, new request.
    await client.lookupSigned({ type: "citizen", id: "SynthPilotA" }, "combined");
    assert.strictEqual(stub.state.requests.length, 2, "per-view cache keys");
    // Junk target -> unavailable, no request.
    const junk = await client.lookupSigned({ type: "spaceship", id: "x" }, "private");
    assert.strictEqual(junk.status, "unavailable");
    assert.strictEqual(stub.state.requests.length, 2, "junk targets never request");
  }
  {
    // Breakdown route: one GET, unavailable on 404.
    const stub = makeStub();
    let bdCalls = 0;
    stub.state.respond = (req) => {
      if (/\/breakdown\?view=/.test(req.path) && req.path.includes("SynthPilotB")) {
        bdCalls += 1;
        return {
          ok: true, status: 200,
          data: {
            view: "combined", score: 66, confidence: "low", sample_size: 9,
            weight_classes: [{ id: "same_org_downweighted", label: "Same org downweighted", count: 2 }],
            attributed_count: 7, org_diversity: 5, anonymous_count: null,
            quorum_met: true, tag_counts: { pvp: 4 }, calculated_at: "2026-12-20T10:00:00Z",
          },
          headers: {},
        };
      }
      return { ok: false, status: 404, data: {}, headers: {} };
    };
    const { client } = makeClient(true, stub);
    const bd = await client.lookupBreakdown({ type: "citizen", id: "SynthPilotB" }, "combined");
    assert.ok(bd, "breakdown parsed");
    assert.strictEqual(bd.score, 66);
    assert.strictEqual(bd.anonymousCount, null, "small anonymous bucket stays null");
    assert.strictEqual(bd.weightClasses.length, 1);
    const bd2 = await client.lookupBreakdown({ type: "citizen", id: "SynthPilotB" }, "combined");
    assert.strictEqual(bdCalls, 1, "breakdown cached");
    const bd404 = await client.lookupBreakdown({ type: "citizen", id: "SynthPilotC" }, "combined");
    // 0.1.139 (REP-139-38, ): a 404 breakdown now resolves the
    // not_found marker so the detail view can hide the section; every other
    // failure still resolves null.
    assert.ok(bd404 && bd404.unavailable === true && bd404.reason === "not_found",
      "404 breakdown resolves the not_found marker");
  }

  // ─── 9. unit shapes ───
  {
    assert.deepStrictEqual(normalizeTarget({ type: "citizen", id: "SynthPilotA" }),
      { type: "citizen", id: "SynthPilotA" });
    assert.strictEqual(normalizeTarget({ type: "citizen", id: "" }), null);
    assert.strictEqual(normalizeTarget({ type: "pilot", id: "x" }), null);
    assert.strictEqual(normalizeTarget(null), null);
    // Unknown extra keys are ignored (forward compatible).
    const v = validatePublicResult(Object.assign(pubObj("SynthPilotA"), { future_field: 1 }));
    assert.ok(v && v.reputation.score === 72);
    // Score out of range -> rejected.
    assert.strictEqual(validatePublicResult(pubObj("x", { rep: { score: 101 } })), null);
    assert.strictEqual(validatePublicResult({ schema: "other.v1" }), null);
  }

  // ─── 10. main.js wiring: existing helper + settings gate, no host ───
  {
    const root = path.join(__dirname, "..");
    const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
    const modJs = fs.readFileSync(path.join(root, "src/main/reputation-client.js"), "utf8");
    // REP-139-34 ( ported on the combined draft): the client is now
    // wired into main.js behind the community reputation setting (off by
    // default), using the existing overlayApiRequest helper. Pin the
    // "wired" state here so a regression that drops the wiring (or starts
    // sending requests without the setting gate) fails loudly.
    assert.ok(mainJs.includes("const reputationClient = createReputationClient({"),
      "main.js wires the reputation client");
    assert.ok(mainJs.includes("request: (spec) => overlayApiRequest(spec)"),
      "requests go through the existing authenticated/anonymous helper");
    assert.ok(mainJs.includes("OverlayConfig.normalize(settings.overlayConfig)"),
      "the enable gate reads the shared settings model");
    // No hard-coded host in the client module (base URL comes from settings).
    assert.ok(!/https?:\/\//.test(modJs.replace(/^\/\*\*[\s\S]*?\*\//, "")),
      "no URL in the client module body (base URL comes from settings)");
    assert.ok(!modJs.includes("fetch("), "the client module never fetches on its own");
    // The batch route is the only bulk path; signed views are one at a time.
    assert.ok(modJs.includes("/api/v1/public/reputation/batch"), "batch route present");
    assert.ok(modJs.includes("/api/v1/reputation/target/"), "signed target route present");
  }

  console.log("# done test_reputation_client.js");
})().catch((err) => { console.error(err); process.exit(1); });
