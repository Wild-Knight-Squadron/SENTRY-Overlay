// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/* (OPT-138-21): listReleaseChoices - the release picker's
 * data layer. Only published releases with a version-shaped tag, a package
 * for this install type and an allowlisted SHA256SUMS asset are offered.
 * Cached 10 minutes; a fetch error serves the last good list stale; a
 * rate-limited response suppresses retries for 15 minutes. isAllowedChoice
 * refuses any tag that was not in the last returned list. */

const assert = require("assert");
const { spawnSync } = require("child_process");
const path = require("path");
const {
  ALLOWED_HOSTS,
  listReleaseChoices,
  isAllowedChoice,
  RELEASE_CHOICES_CACHE_MS,
  RELEASE_RATE_LIMIT_SUPPRESS_MS,
  RELEASE_CHOICES_MAX,
  parseReleaseVersionTag,
} = require("../src/main/updater-lib");

/* ---- Main-process file stays syntactically valid ---- */

const check = spawnSync(process.execPath, ["--check", path.join(__dirname, "../src/main/updater-lib.js")], { encoding: "utf8" });
assert.strictEqual(check.status, 0, `updater-lib.js failed node --check\n${check.stderr || check.stdout}`);

/* ---- Constants ---- */

assert.strictEqual(RELEASE_CHOICES_CACHE_MS, 10 * 60 * 1000);
assert.strictEqual(RELEASE_RATE_LIMIT_SUPPRESS_MS, 15 * 60 * 1000);
assert.strictEqual(RELEASE_CHOICES_MAX, 15);

/* ---- Version tag parsing ---- */

assert.strictEqual(parseReleaseVersionTag("v0.1.137"), "0.1.137");
assert.strictEqual(parseReleaseVersionTag("0.1.137"), "0.1.137");
assert.strictEqual(parseReleaseVersionTag("0.1.137-rc2"), "0.1.137-rc2");
assert.strictEqual(parseReleaseVersionTag("v0.2.0-beta.1"), "0.2.0-beta.1");
assert.strictEqual(parseReleaseVersionTag("work-branch"), null);
assert.strictEqual(parseReleaseVersionTag("1093"), null);
assert.strictEqual(parseReleaseVersionTag(""), null);
assert.strictEqual(parseReleaseVersionTag(null), null);
assert.strictEqual(parseReleaseVersionTag("0.1"), null);

/* ---- Fictional releases fixture ---- */

function asset(name, host) {
  const base = host || "github.com";
  return {
    name,
    browser_download_url: `https://${base}/o/r/releases/download/${name.startsWith("v") ? name.split("-rc")[0] : name}/${name}`,
  };
}

const goodAppImageRelease = (tag, opts) => {
  const o = opts || {};
  return {
    tag_name: tag,
    draft: o.draft === true,
    prerelease: o.prerelease === true,
    body: o.body || "notes",
    published_at: o.publishedAt || "2026-12-01T00:00:00Z",
    assets: o.assets === null ? [] : [
      asset(`${tag}-SENTRY-Overlay.AppImage`),
      asset(`${tag}-SENTRY-Overlay-win.zip`),
      asset("SHA256SUMS.txt"),
    ],
  };
};

const fixtureReleases = () => [
  // newest valid prerelease
  goodAppImageRelease("v0.1.138-rc1", { prerelease: true, publishedAt: "2026-12-05T00:00:00Z", body: "rc1 notes" }),
  // draft: never offered
  goodAppImageRelease("v0.1.139", { draft: true, publishedAt: "2026-12-08T00:00:00Z" }),
  // no checksum asset at all: refused
  {
    tag_name: "v0.1.137-rc3",
    prerelease: true,
    published_at: "2026-12-04T00:00:00Z",
    assets: [asset("v0.1.137-rc3-SENTRY-Overlay.AppImage")],
  },
  // release with checksums but no asset for this install type (only Windows zip):
  // appimage install must refuse it
  {
    tag_name: "v0.1.136-win-only",
    prerelease: false,
    published_at: "2026-12-03T00:00:00Z",
    assets: [
      asset("v0.1.136-win-only-SENTRY-Overlay-win.zip"),
      asset("SHA256SUMS.txt"),
    ],
  },
  // non-version tag: refused
  goodAppImageRelease("work-branch-nightly", { publishedAt: "2026-12-02T00:00:00Z" }),
  // oldest valid stable
  goodAppImageRelease("v0.1.135", { publishedAt: "2026-11-20T00:00:00Z" }),
  // valid stable release
  goodAppImageRelease("v0.1.137", { publishedAt: "2026-12-01T00:00:00Z" }),
];

/* ---- Valid releases come back, newest first, channels right ---- */

{
  const fetcher = () => fixtureReleases();
  const list = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesA" });
  assert.strictEqual(list.length, 3, `expected 3 valid choices, got ${list.length}: ${list.map((c) => c.tag).join(",")}`);
  assert.deepStrictEqual(
    list.map((c) => c.tag),
    ["v0.1.138-rc1", "v0.1.137", "v0.1.135"],
    "newest first (prerelease of a newer core outranks the older stable)",
  );
  assert.deepStrictEqual(
    list.map((c) => c.channel),
    ["testing", "stable", "stable"],
  );
  assert.strictEqual(list.stale, false);
  assert.strictEqual(list.error, "");
  const rc = list[0];
  assert.strictEqual(rc.version, "0.1.138-rc1");
  assert.strictEqual(rc.publishedAt, "2026-12-05T00:00:00Z");
  assert.strictEqual(rc.notes, "rc1 notes");
  assert.strictEqual(rc.downgrade, false, "no installed version -> no downgrade flag");
  // Every choice shape is complete.
  for (const c of list) {
    assert.ok(typeof c.tag === "string" && c.tag);
    assert.ok(typeof c.version === "string" && c.version);
    assert.ok(["stable", "testing"].includes(c.channel));
    assert.ok(typeof c.publishedAt === "string");
    assert.ok(typeof c.notes === "string");
    assert.ok(typeof c.downgrade === "boolean");
  }
}

/* ---- Drafts, missing sums, wrong install type, non-version tags refused ---- */

{
  const list = listReleaseChoices({ fetcher: () => fixtureReleases(), installType: "windows", repo: "SynthOrg/RelChoicesB" });
  const tags = list.map((c) => c.tag);
  assert.ok(!tags.includes("v0.1.139"), "draft never offered");
  assert.ok(!tags.includes("v0.1.137-rc3"), "release without any checksum asset refused");
  assert.ok(!tags.includes("work-branch-nightly"), "non-version tag refused");
}

{
  // The Windows-only release IS valid for a windows install (zip + sums).
  const list = listReleaseChoices({ fetcher: () => fixtureReleases(), installType: "windows", repo: "SynthOrg/RelChoicesC" });
  assert.ok(list.some((c) => c.tag === "v0.1.136-win-only"), "windows install accepts a zip-only release");
  assert.ok(!list.some((c) => c.tag === "v0.1.137-rc3"), "windows install also needs checksums");
}

{
  // Package-manager install types hand off and need only the sums asset.
  const list = listReleaseChoices({ fetcher: () => fixtureReleases(), installType: "deb", repo: "SynthOrg/RelChoicesD" });
  assert.ok(list.length >= 3, `deb handoff lists every checksummed release, got ${list.length}`);
  assert.ok(!list.some((c) => c.tag === "v0.1.139"), "draft still refused for deb");
  assert.ok(!list.some((c) => c.tag === "v0.1.137-rc3"), "sums-less release still refused for deb");
}

/* ---- Cap at 15 entries ---- */

{
  const many = [];
  for (let i = 0; i < 20; i += 1) {
    many.push(goodAppImageRelease(`v0.2.${i}`, { publishedAt: `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z` }));
  }
  const list = listReleaseChoices({ fetcher: () => many, installType: "appimage", repo: "SynthOrg/RelChoicesCap", now: 1766000000000 });
  assert.strictEqual(list.length, 15, "at most 15 entries");
  assert.ok(list[0].version >= list[1].version, "still newest first");
}

/* ---- Cache: a hit within 10 minutes makes no second fetch ---- */

{
  let calls = 0;
  const fetcher = () => { calls += 1; return fixtureReleases(); };
  const base = 1765000000000;
  const a = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesCache", now: base });
  const b = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesCache", now: base + 1 });
  const c = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesCache", now: base + RELEASE_CHOICES_CACHE_MS - 1 });
  assert.strictEqual(calls, 1, `one fetch for cache hits, got ${calls}`);
  assert.deepStrictEqual(a.map((x) => x.tag), b.map((x) => x.tag));
  assert.deepStrictEqual(b.map((x) => x.tag), c.map((x) => x.tag));
  assert.strictEqual(c.stale, false, "cache hit is not stale");
  // After the cache window a second fetch happens.
  const d = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesCache", now: base + RELEASE_CHOICES_CACHE_MS });
  assert.strictEqual(calls, 2, "cache expiry refetches");
  assert.strictEqual(d.stale, false);
}

/* ---- Cache is per repo+installType ---- */

{
  const byType = { appimage: fixtureReleases(), windows: fixtureReleases() };
  let calls = 0;
  const fetcher = () => { calls += 1; return byType.appimage; };
  const base = 1765000000000;
  listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesKey", now: base });
  listReleaseChoices({ fetcher, installType: "windows", repo: "SynthOrg/RelChoicesKey", now: base });
  assert.strictEqual(calls, 2, "different install types fetch separately");
  listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesKey", now: base + 1 });
  assert.strictEqual(calls, 2, "same type+install cache hit");
}

/* ---- Error after a good list returns it with stale: true ---- */

{
  let calls = 0;
  const fetcher = () => {
    calls += 1;
    if (calls === 1) return fixtureReleases();
    throw new Error("network down");
  };
  const base = 1765000000000;
  const good = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesStale", now: base });
  assert.strictEqual(good.length, 3);
  const afterExpiry = base + RELEASE_CHOICES_CACHE_MS + 1;
  const stale = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesStale", now: afterExpiry });
  assert.strictEqual(stale.stale, true, "error after a good list serves it stale");
  assert.strictEqual(stale.error, "fetch failed");
  assert.deepStrictEqual(stale.map((c) => c.tag), good.map((c) => c.tag), "last good list preserved");
  // Another failing call keeps serving the same stale list.
  const still = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesStale", now: afterExpiry + 1 });
  assert.strictEqual(still.stale, true);
  assert.deepStrictEqual(still.map((c) => c.tag), good.map((c) => c.tag));
}

/* ---- Error with no previous list: empty list with error set ---- */

{
  const fetcher = () => { throw new Error("unreachable"); };
  const list = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesErr", now: 1765000000000 });
  assert.deepStrictEqual([...list], []);
  assert.strictEqual(list.error, "fetch failed");
  assert.strictEqual(list.stale, false, "empty list is not marked stale");
}

/* ---- Missing fetcher: empty list, error set ---- */

{
  const list = listReleaseChoices({ installType: "appimage", repo: "SynthOrg/RelChoicesNoFetcher", now: 1765000000000 });
  assert.deepStrictEqual([...list], []);
  assert.strictEqual(list.error, "fetch failed");
}

/* ---- Rate limit: response body, thrown error and suppression window ---- */

for (const [rateLabel, rateLimited] of [
  ["Body403", () => ({ status: 403, message: "API rate limit exceeded for 203.0.113.9." })],
  ["Body429", () => ({ status: 429, message: "Too Many Requests" })],
  ["BodyMsg", () => ({ message: "You have exceeded a rate limit" })],
  ["Throw", () => { throw Object.assign(new Error("rate limited"), { status: 403 }); }],
  ["String", () => "403 API rate limit exceeded"],
]) {
  let calls = 0;
  const fetcher = () => { calls += 1; return rateLimited(); };
  const base = 1765000000000;
  const repo = "SynthOrg/RelChoicesRate" + rateLabel;
  const first = listReleaseChoices({ fetcher, installType: "appimage", repo, now: base });
  assert.strictEqual(calls, 1);
  assert.deepStrictEqual([...first], [], "rate-limited first call yields an empty list");
  assert.strictEqual(first.error, "rate limited");
  // Suppressed inside the 15-minute window: no second fetch.
  const second = listReleaseChoices({ fetcher, installType: "appimage", repo, now: base + 60 * 1000 });
  assert.strictEqual(calls, 1, `rate limit suppresses retries, got ${calls} fetches`);
  assert.deepStrictEqual([...second], []);
  assert.strictEqual(second.error, "rate limited");
  const almostDone = listReleaseChoices({ fetcher, installType: "appimage", repo, now: base + RELEASE_RATE_LIMIT_SUPPRESS_MS - 1 });
  assert.strictEqual(calls, 1, "still suppressed just before the window ends");
  assert.deepStrictEqual([...almostDone], []);
  // After the window a retry is allowed.
  const retry = listReleaseChoices({ fetcher, installType: "appimage", repo, now: base + RELEASE_RATE_LIMIT_SUPPRESS_MS });
  assert.strictEqual(calls, 2, "retry allowed after the suppression window");
}

/* ---- Rate limit after a good list: stale list kept during suppression ---- */

{
  let calls = 0;
  const fetcher = () => {
    calls += 1;
    if (calls === 1) return fixtureReleases();
    return { status: 403, message: "API rate limit exceeded" };
  };
  const base = 1765000000000;
  const good = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesRateThenGood", now: base });
  const rateLimited = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesRateThenGood", now: base + RELEASE_CHOICES_CACHE_MS + 1 });
  assert.strictEqual(rateLimited.stale, true, "good list served stale while rate limited");
  assert.strictEqual(rateLimited.error, "rate limited");
  assert.deepStrictEqual(rateLimited.map((c) => c.tag), good.map((c) => c.tag));
  const suppressed = listReleaseChoices({ fetcher, installType: "appimage", repo: "SynthOrg/RelChoicesRateThenGood", now: base + RELEASE_CHOICES_CACHE_MS + 2 * 60 * 1000 });
  assert.strictEqual(calls, 2, "no retry inside the suppression window");
  assert.strictEqual(suppressed.stale, true);
}

/* ---- Downgrade flag from the installed version ---- */

{
  const list = listReleaseChoices({
    repo: "SynthOrg/RelChoicesDowngrade",
    fetcher: () => fixtureReleases(),
    installType: "appimage",
    now: 1765000000000,
    currentVersion: "0.1.137-rc2",
  });
  const byTag = new Map(list.map((c) => [c.tag, c]));
  assert.strictEqual(byTag.get("v0.1.138-rc1").downgrade, false, "newer prerelease is not a downgrade");
  assert.strictEqual(byTag.get("v0.1.137").downgrade, false, "0.1.137 > 0.1.137-rc2: upgrade, not downgrade");
  assert.strictEqual(byTag.get("v0.1.135").downgrade, true, "older stable is a downgrade offer");
}

/* ---- isAllowedChoice: refuses any unlisted tag ---- */

{
  const list = listReleaseChoices({ fetcher: () => fixtureReleases(), installType: "appimage", repo: "SynthOrg/RelChoicesAllowed", now: 1765000000000 });
  assert.strictEqual(isAllowedChoice({ tag: "v0.1.137" }, list), true);
  assert.strictEqual(isAllowedChoice({ tag: "v0.1.138-rc1" }, list), true);
  assert.strictEqual(isAllowedChoice({ tag: "v0.1.139" }, list), false, "draft tag refused");
  assert.strictEqual(isAllowedChoice({ tag: "v0.1.137-rc3" }, list), false, "sums-less tag refused");
  assert.strictEqual(isAllowedChoice({ tag: "work-branch-nightly" }, list), false, "non-version tag refused");
  assert.strictEqual(isAllowedChoice({ tag: "v9.9.9" }, list), false, "never-listed tag refused");
  assert.strictEqual(isAllowedChoice(null, list), false);
  assert.strictEqual(isAllowedChoice({}, list), false);
  assert.strictEqual(isAllowedChoice({ tag: "" }, list), false);
  assert.strictEqual(isAllowedChoice({ tag: "v0.1.137" }, null), false, "no list refuses everything");
  assert.strictEqual(isAllowedChoice({ tag: "v0.1.137" }, []), false, "empty list refuses everything");
  assert.strictEqual(isAllowedChoice({ tag: "v0.1.137" }, "v0.1.137"), false, "non-array list refuses");
}

/* ---- Install-path use: the refusal is the gate, not the picker ---- */

{
  // Simulates the install path: only tags that came back from the picker
  // may be installed, even if the caller knows the tag exists upstream.
  const list = listReleaseChoices({ fetcher: () => fixtureReleases(), installType: "appimage", repo: "SynthOrg/RelChoicesGate", now: 1765000000000 });
  assert.strictEqual(isAllowedChoice({ tag: "v0.1.139" }, list), false, "draft refused at the install gate");
  assert.strictEqual(isAllowedChoice(list[1], list), true, "a choice from the list passes the gate");
}

/* ---- Empty release list ---- */

{
  const list = listReleaseChoices({ fetcher: () => [], installType: "appimage", repo: "SynthOrg/RelChoicesEmpty", now: 1765000000000 });
  assert.deepStrictEqual([...list], []);
  assert.strictEqual(list.stale, false);
  assert.strictEqual(list.error, "");
}

console.log("release choices tests ok");
console.log("# done test_release_choices.js");
