// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/* : update channel selection (Stable vs Testing), host allowlist,
 * SHA256SUMS refusal, website-manifest fallback and downgrade prompt. */

const assert = require("assert");
const path = require("path");
const { spawnSync } = require("child_process");
const {
  ALLOWED_HOSTS,
  WEBSITE_HOST,
  UPDATE_CHANNELS,
  getUpdateChannel,
  allowedUrl,
  isSha256,
  cmpVersion,
  isPrerelease,
  pickLatestRelease,
  needsDowngradePrompt,
  findAssetBySuffix,
  githubReleasePayload,
  githubPayloadDigest,
  githubPackageManagerVerified,
  cmpChannelVersion,
  hasPrereleaseSuffix,
  verifyAgainstSums,
  selectUpdatePayload,
} = require("../src/main/updater-lib");

/* ---- Main-process files stay syntactically valid ---- */

for (const rel of ["../src/main/updater.js", "../src/main/updater-lib.js", "../src/main/main.js", "../src/main/preload.js"]) {
  const result = spawnSync(process.execPath, ["--check", path.join(__dirname, rel)], { encoding: "utf8" });
  assert.strictEqual(result.status, 0, `${rel} failed node --check\n${result.stderr || result.stdout}`);
}

/* ---- Channel normalization: stable is the default ---- */

assert.deepStrictEqual([...UPDATE_CHANNELS], ["stable", "testing"]);
assert.strictEqual(getUpdateChannel(null), "stable");
assert.strictEqual(getUpdateChannel({}), "stable");
assert.strictEqual(getUpdateChannel({ updateChannel: "stable" }), "stable");
assert.strictEqual(getUpdateChannel({ updateChannel: "testing" }), "testing");
assert.strictEqual(getUpdateChannel({ updateChannel: "weird" }), "stable");
assert.strictEqual(getUpdateChannel({ updateChannel: 42 }), "stable");

/* ---- Host allowlist ---- */

assert.ok(ALLOWED_HOSTS.includes(WEBSITE_HOST));
assert.ok(ALLOWED_HOSTS.includes("api.github.com"));
assert.ok(ALLOWED_HOSTS.includes("github.com"));
assert.ok(ALLOWED_HOSTS.includes("objects.githubusercontent.com"));
// : the GitHub release asset redirect target must be allowlisted.
assert.ok(ALLOWED_HOSTS.includes("release-assets.githubusercontent.com"));
assert.strictEqual(ALLOWED_HOSTS.length, 5);

assert.ok(allowedUrl("https://sentry.wildknightsquadron.com/downloads/overlay-latest.json"));
assert.ok(allowedUrl("https://api.github.com/repos/foo/bar/releases"));
assert.ok(allowedUrl("https://github.com/org/repo/releases/download/v1/app.tar.gz"));
assert.ok(allowedUrl("https://objects.githubusercontent.com/release-asset/app.tar.gz"));
assert.ok(allowedUrl("https://release-assets.githubusercontent.com/release-asset/app.tar.gz"), "release asset redirect target allowed");

assert.strictEqual(allowedUrl("https://evil.example/malicious"), false);
assert.strictEqual(allowedUrl("https://github.com.evil.example/x"), false);
assert.strictEqual(allowedUrl("http://github.com/x"), false, "HTTPS only");
assert.strictEqual(allowedUrl("http://sentry.wildknightsquadron.com/x"), false);
assert.strictEqual(allowedUrl("not a url"), false);
assert.strictEqual(allowedUrl("https://objects.githubusercontent.com/x", [WEBSITE_HOST]), false);

/* ---- Prerelease detection ---- */

assert.strictEqual(isPrerelease({ prerelease: true }), true);
assert.strictEqual(isPrerelease({ prerelease: false }), false);
assert.strictEqual(isPrerelease({}), false);
assert.strictEqual(isPrerelease(null), false);

/* ---- Channel selection ---- */

const releases = [
  { tag_name: "0.1.138-rc1", prerelease: true },
  { tag_name: "0.1.137-rc2", prerelease: true },
  { tag_name: "0.1.137-rc1", prerelease: true },
  { tag_name: "0.1.136", prerelease: false },
  { tag_name: "0.1.135", prerelease: false },
];

const stablePick = pickLatestRelease("stable", () => releases);
assert.ok(stablePick);
assert.strictEqual(stablePick.tag_name, "0.1.136", "stable never selects a prerelease");

const testingPick = pickLatestRelease("testing", () => releases);
assert.ok(testingPick);
assert.strictEqual(testingPick.tag_name, "0.1.138-rc1", "testing selects the newest prerelease");

assert.strictEqual(pickLatestRelease("stable", () => []), null);
assert.strictEqual(
  pickLatestRelease("stable", () => [
    { tag_name: "0.2.0-rc1", prerelease: true },
    { tag_name: "0.1.900-rc9", prerelease: true },
  ]),
  null,
  "all-prerelease list has no stable",
);
assert.strictEqual(
  pickLatestRelease("stable", () => [
    { tag_name: "0.1.135", prerelease: false },
    { tag_name: "0.1.137", prerelease: false },
    { tag_name: "0.1.136", prerelease: false },
  ]).tag_name,
  "0.1.137",
  "stable picks the highest non-prerelease, not list order",
);

/* ---- Downgrade prompt (Testing -> Stable) ---- */

assert.strictEqual(needsDowngradePrompt("0.1.137-rc2", "0.1.136"), true);
assert.strictEqual(needsDowngradePrompt("0.1.136", "0.1.137"), false);
assert.strictEqual(needsDowngradePrompt("0.1.136", "0.1.136"), false);
assert.strictEqual(needsDowngradePrompt("", "0.1.136"), false);
// Semver regression (supervisor correction): a user on 0.1.137-rc2 who
// switches to Stable while stable is 0.1.137 gets an UPGRADE offer, not a
// downgrade prompt (0.1.137-rc2 < 0.1.137).
assert.strictEqual(hasPrereleaseSuffix("0.1.137-rc2"), true);
assert.strictEqual(hasPrereleaseSuffix("0.1.137"), false);
assert.ok(cmpVersion("0.1.137-rc2", "0.1.137") < 0, "prerelease ranks below the release");
assert.strictEqual(needsDowngradePrompt("0.1.137-rc2", "0.1.137"), false, "no downgrade prompt for rc2 -> stable release");
assert.ok(cmpVersion("0.1.137", "0.1.137-rc2") > 0, "stable release over its rc is an upgrade offer");

/* ---- Asset selection + payload ---- */

const release = {
  tag_name: "0.1.137-rc2",
  body: "notes",
  prerelease: true,
  assets: [
    { name: "SENTRY-Overlay-0.1.137-rc2.AppImage", browser_download_url: "https://github.com/o/r/releases/download/v/SENTRY-Overlay-0.1.137-rc2.AppImage" },
    { name: "SENTRY-Overlay-0.1.137-rc2.deb", browser_download_url: "https://github.com/o/r/releases/download/v/SENTRY-Overlay-0.1.137-rc2.deb" },
    { name: "SENTRY-Overlay-0.1.137-rc2.rpm", browser_download_url: "https://github.com/o/r/releases/download/v/SENTRY-Overlay-0.1.137-rc2.rpm" },
    { name: "SENTRY-Overlay-0.1.137-rc2-win.zip", browser_download_url: "https://github.com/o/r/releases/download/v/SENTRY-Overlay-0.1.137-rc2-win.zip" },
    { name: "SENTRY-Overlay-0.1.137-rc2.tar.gz", browser_download_url: "https://github.com/o/r/releases/download/v/SENTRY-Overlay-0.1.137-rc2.tar.gz" },
    { name: "SHA256SUMS.txt", browser_download_url: "https://github.com/o/r/releases/download/v/SHA256SUMS.txt" },
    { name: "evil.txt", browser_download_url: "https://evil.example/SHA256SUMS.txt" },
  ],
};

const appimage = findAssetBySuffix(release, [".AppImage"], ALLOWED_HOSTS);
assert.ok(appimage);
assert.ok(appimage.url.endsWith(".AppImage"));
assert.ok(/SHA256SUMS\.txt$/.test(appimage.sha256sumsUrl), "sums file resolved");

assert.strictEqual(findAssetBySuffix(release, [".dmg"], ALLOWED_HOSTS), null);
assert.strictEqual(findAssetBySuffix(null, [".AppImage"], ALLOWED_HOSTS), null);
assert.strictEqual(findAssetBySuffix({ tag_name: "x", assets: [] }, [".AppImage"], ALLOWED_HOSTS), null);

const payloadAppImage = githubReleasePayload(release, "appimage", ALLOWED_HOSTS);
assert.ok(payloadAppImage);
assert.strictEqual(payloadAppImage.version, "0.1.137-rc2");
assert.strictEqual(payloadAppImage.channel, "github");
assert.strictEqual(payloadAppImage.prerelease, true);
assert.strictEqual(payloadAppImage.kind, "appimage");
assert.ok(payloadAppImage.url.endsWith(".AppImage"));
assert.ok(payloadAppImage.sha256sumsUrl.endsWith("SHA256SUMS.txt"));

const payloadWin = githubReleasePayload(release, "windows", ALLOWED_HOSTS);
assert.ok(payloadWin);
assert.strictEqual(payloadWin.kind, "zip");

const payloadDeb = githubReleasePayload(release, "deb", ALLOWED_HOSTS);
assert.ok(payloadDeb);
assert.strictEqual(payloadDeb.mode, "package-manager", "deb hands off, no overwrite");
assert.ok(payloadDeb.command);
assert.strictEqual(payloadDeb.url, undefined, "no download url for package-manager installs");

const payloadRpm = githubReleasePayload(release, "rpm", ALLOWED_HOSTS);
assert.ok(payloadRpm);
assert.strictEqual(payloadRpm.mode, "package-manager");
assert.ok(payloadRpm.command);

assert.strictEqual(githubReleasePayload(null, "appimage", ALLOWED_HOSTS), null);

/* Asset off the allowlist must not be selected. */
const evilRelease = {
  tag_name: "9.9.9",
  assets: [
    { name: "SENTRY-Overlay-9.9.9.AppImage", browser_download_url: "https://evil.example/SENTRY-Overlay-9.9.9.AppImage" },
  ],
};
const evilPayload = githubReleasePayload(evilRelease, "appimage", ALLOWED_HOSTS);
assert.ok(evilPayload, "payload still exists");
assert.strictEqual(evilPayload.url, undefined, "off-allowlist asset is not used");
assert.strictEqual(evilPayload.mode, "download");

/* ---- SHA256SUMS verification: refuse on mismatch or missing ---- */
/* : verifyAgainstSums/githubPayloadDigest now AWAIT the fetcher and
 * return a Promise, so these calls collect Promises resolved in the async IIFE
 * at the bottom of this file (sumsGateChecks). */

const digest = "ab".repeat(32);
const sumsText = `# comment\n${digest}  SENTRY-Overlay-0.1.136.AppImage\n0000000000000000000000000000000000000000000000000000000000000000  other.zip\n`;
const sumsUrl = "https://github.com/o/r/releases/download/v/SHA256SUMS.txt";
const assetUrl = "https://github.com/o/r/releases/download/v/SENTRY-Overlay-0.1.136.AppImage";

const sumsGateChecks = [
  [verifyAgainstSums(assetUrl, "", sumsUrl, () => sumsText, ALLOWED_HOSTS), digest, "matching sums entry verifies"],
  [verifyAgainstSums(assetUrl, digest, sumsUrl, () => sumsText, ALLOWED_HOSTS), digest, "inline digest is accepted"],
  [verifyAgainstSums(assetUrl, "cd".repeat(32), sumsUrl, () => sumsText, ALLOWED_HOSTS), null, "inline digest contradicting sums is refused"],
  [verifyAgainstSums(assetUrl, "", sumsUrl, () => sumsText, ALLOWED_HOSTS), digest, "matching sums entry verifies (repeat)"],
  [verifyAgainstSums(assetUrl, "", "", () => sumsText, ALLOWED_HOSTS), null, "missing sums file refuses"],
  [verifyAgainstSums(assetUrl, "", "https://evil.example/SHA256SUMS.txt", () => sumsText, ALLOWED_HOSTS), null, "off-allowlist sums file refuses"],
  [verifyAgainstSums(assetUrl, "", sumsUrl, () => { throw new Error("unreachable"); }, ALLOWED_HOSTS), null, "fetch failure refuses"],
  [verifyAgainstSums(assetUrl, "", sumsUrl, () => "notahash  SENTRY-Overlay-0.1.136.AppImage\n", ALLOWED_HOSTS), null, "malformed sums refuses"],
];
assert.ok(isSha256(digest));
assert.ok(!isSha256("abc"));

/* ---- Website manifest fallback stays intact ---- */

const manifest = {
  version: "0.1.136",
  url: "https://sentry.wildknightsquadron.com/downloads/overlay.zip",
  sha256: "ab".repeat(32),
  linux: {
    appimage: {
      url: "https://sentry.wildknightsquadron.com/downloads/overlay.AppImage",
      sha256: "cd".repeat(32),
    },
  },
};
const manifestPayload = selectUpdatePayload(manifest, "appimage");
assert.strictEqual(manifestPayload.version, "0.1.136");
assert.strictEqual(manifestPayload.mode, "apply");
assert.strictEqual(manifestPayload.kind, "appimage");
assert.strictEqual(manifestPayload.sha256, "cd".repeat(32));

const badManifest = {
  version: "0.1.136",
  linux: {
    appimage: {
      url: "https://evil.example/overlay.AppImage",
      sha256: "cd".repeat(32),
    },
  },
};
const fallbackPayload = selectUpdatePayload(badManifest, "appimage");
assert.strictEqual(fallbackPayload.mode, "download", "off-host manifest asset falls back to download notice");

/* ---- cmpVersion sanity for channel ordering ---- */

assert.ok(cmpChannelVersion("0.1.138-rc1", "0.1.136") > 0);
assert.ok(cmpVersion("0.1.135", "0.1.136") < 0);
assert.strictEqual(cmpVersion("0.1.136", "0.1.136"), 0);

// Testing-channel ordering: core numerics first, prerelease tie-break only
// on the identical core (0.1.138-rc1 > 0.1.136; 0.1.137-rc2 < 0.1.137).
assert.ok(cmpChannelVersion("0.1.138-rc1", "0.1.136") > 0);
assert.ok(cmpChannelVersion("0.1.137-rc2", "0.1.137") < 0);
assert.ok(cmpChannelVersion("0.1.137-rc1", "0.1.137-rc2") < 0);
assert.strictEqual(cmpChannelVersion("0.1.136", "0.1.136"), 0);

/* ---- GitHub payload digest gate: every mode verified, refuse on bad sums ---- */

const verifiedDigest = "ef".repeat(32);
const goodSums = `${verifiedDigest}  SENTRY-Overlay-0.1.136.AppImage\n`;

// Download-mode GitHub asset with a verified sums file: offer with digest.
const dlPayload = {
  version: "0.1.136",
  mode: "download",
  url: assetUrl,
  sha256: "",
  sha256sumsUrl: sumsUrl,
};
// : the gate now returns a Promise; collect the checks and resolve
// them in the async IIFE at the bottom of this file.
const digestGateChecks = [
  [githubPayloadDigest(dlPayload, () => goodSums, ALLOWED_HOSTS), verifiedDigest, "download-mode asset with verified sums is offered"],
  [githubPayloadDigest({ ...dlPayload, sha256sumsUrl: "" }, () => goodSums, ALLOWED_HOSTS), null, "missing sums refuses download mode"],
  [githubPayloadDigest({ ...dlPayload, sha256sumsUrl: "" }, () => "", ALLOWED_HOSTS), null, "no sums url at all refuses"],
  [githubPayloadDigest({ ...dlPayload, sha256: "ab".repeat(32) }, () => goodSums, ALLOWED_HOSTS), null, "contradicting sums refuse"],
  [githubPayloadDigest({ version: "0.1.136", mode: "download", url: assetUrl, sha256: verifiedDigest, sha256sumsUrl: "" }, () => "", ALLOWED_HOSTS), verifiedDigest, "verified inline digest accepted"],
  [githubPayloadDigest({ version: "9", mode: "download", url: "https://evil.example/a.tar.gz", sha256: "", sha256sumsUrl: sumsUrl }, () => goodSums, ALLOWED_HOSTS), null, "off-host asset refused"],
];

/* ---- Package-manager payload: needs an allowlisted SHA256SUMS ---- */

assert.strictEqual(githubPackageManagerVerified(payloadDeb, ALLOWED_HOSTS), true, "deb handoff accepted when the release publishes sums");
assert.strictEqual(payloadDeb.sha256sumsUrl.endsWith("SHA256SUMS.txt"), true, "sums url recorded for package-manager payload");
const noSumsRelease = {
  tag_name: "9.9.9",
  assets: [
    { name: "SENTRY-Overlay-9.9.9.deb", browser_download_url: "https://github.com/o/r/releases/download/v/SENTRY-Overlay-9.9.9.deb" },
  ],
};
const payloadDebNoSums = githubReleasePayload(noSumsRelease, "deb", ALLOWED_HOSTS);
assert.strictEqual(githubPackageManagerVerified(payloadDebNoSums, ALLOWED_HOSTS), false, "deb offer without sums is refused");
assert.strictEqual(githubPackageManagerVerified({ ...payloadDeb, sha256sumsUrl: "https://evil.example/SHA256SUMS.txt" }, ALLOWED_HOSTS), false, "off-host sums url refused");
assert.strictEqual(githubPackageManagerVerified({ version: "9", mode: "download" }, ALLOWED_HOSTS), false, "not a package-manager payload");

/* ---- Renderer wiring: the downgrade confirm action is reachable ---- */

const fsx = require("fs");
for (const rel of ["../src/renderer/app.js", "../src/renderer/contacts.js"]) {
  const src = fsx.readFileSync(path.join(__dirname, rel), "utf8");
  assert.ok(src.includes("acceptUpdateDowngrade"), `${rel} calls acceptUpdateDowngrade`);
  assert.ok(src.includes("checkUpdate"), `${rel} re-checks after confirming`);
  assert.ok(/Confirm downgrade/.test(src), `${rel} shows a Confirm downgrade action`);
  assert.ok(/Install downgrade/.test(src), `${rel} shows an Install downgrade action once accepted`);
}
const appSrc = fsx.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
const confirmBranch = appSrc.slice(appSrc.indexOf("avail.downgrade"));
assert.ok(/acceptUpdateDowngrade/.test(confirmBranch.slice(0, confirmBranch.indexOf("mode === \"download\""))), "confirm branch precedes the plain download branch (no website link for downgrades)");
// Supervisor correction 3: after acceptance the button runs the normal
// install action for that mode, never acceptUpdateDowngrade again.
assert.ok(!/avail.downgrade\s*\)\s*\{[^}]*acceptUpdateDowngrade/.test(appSrc) || /avail.downgrade\s*&&\s*!avail.downgradeAccepted/.test(appSrc), "app.js only re-confirms while the downgrade is unaccepted");
assert.ok(/avail.downgrade\s*&&\s*!avail.downgradeAccepted/.test(appSrc), "app.js Install downgrade path skips re-confirm once accepted");
const contactsSrc = fsx.readFileSync(path.join(__dirname, "../src/renderer/contacts.js"), "utf8");
assert.ok(/avail.downgrade\s*&&\s*!avail.downgradeAccepted/.test(contactsSrc), "contacts.js Install downgrade path skips re-confirm once accepted");

/* ---- Accepted downgrade runs the verified path (supervisor correction 3) ---- */

const Module = require("module");
const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "electron") {
    return {
      app: {
        getVersion: () => "0.1.137",
        getPath: (name) => (name === "userData" ? path.join(require("os").tmpdir(), "sentry-t929-updates") : ""),
        quit: () => {},
      },
      BrowserWindow: { getAllWindows: () => [] },
    };
  }
  return origLoad.apply(this, arguments);
};
const { OverlayUpdater } = require("../src/main/updater");
Module._load = origLoad;

const installed = "0.1.137";
const downgradeSums = "ab".repeat(32);
const downgradeRelease = {
  tag_name: "0.1.136",
  body: "notes",
  prerelease: false,
  assets: [
    { name: "SENTRY-Overlay-0.1.136.AppImage", browser_download_url: "https://github.com/o/r/releases/download/v/SENTRY-Overlay-0.1.136.AppImage" },
    { name: "SHA256SUMS.txt", browser_download_url: "https://github.com/o/r/releases/download/v/SHA256SUMS.txt" },
  ],
};
const sumsBody = `${downgradeSums}  SENTRY-Overlay-0.1.136.AppImage\n`;

function makeUpdater(overrides) {
  const u = new OverlayUpdater();
  u.getVersion = () => installed;
  u.detectInstall = () => "appimage";
  // : no updateTarget in the base settings -> resolveTarget stays a
  // no-op; the target-path tests override this.
  u.getSettings = () => ({});
  u.appImageTarget = () => ({ ok: true, reason: "", appImage: path.join(require("os").tmpdir(), "sentry-t929-app", "SENTRY Overlay.AppImage"), dir: path.join(require("os").tmpdir(), "sentry-t929-app") });
  const destDir = fsx.mkdtempSync(path.join(require("os").tmpdir(), "sentry-t929-dl-"));
  u.destOverride = (avail) => path.join(destDir, `sentry-overlay-${avail.version}.AppImage.partial`);
  u.injectedDigest = () => ({ digest: "ab".repeat(32) });
  u.fetchGithub = (url) => {
    if (/releases$/.test(url)) return Promise.resolve([downgradeRelease]);
    if (/SHA256SUMS/.test(url)) return sumsBody;
    return Promise.resolve(null);
  };
  u.getJson = async () => { throw new Error("manifest must not be consulted"); };
  u.onBroadcast = () => {};
  Object.assign(u, overrides || {});
  return u;
}

(async () => {
  // : resolve the collected SHA256SUMS gate checks (the gate now
  // awaits the fetcher and returns a Promise).
  for (const [promise, expected, label] of sumsGateChecks) {
    assert.strictEqual(await Promise.resolve(promise), expected, label);
  }
  for (const [promise, expected, label] of digestGateChecks) {
    assert.strictEqual(await Promise.resolve(promise), expected, label);
  }

  // (a) Accepted downgrade with an apply payload starts the verified
  // download and sets applySupported, with no auto-apply.
  {
    // Set the auto-apply hooks BEFORE accepting, so the verified download
    // that acceptDowngrade() triggers runs with auto-apply enabled. If the
    // !avail.downgrade guard in download() were removed, apply() would fire
    // here and this test would fail.
    let autoApplied = false;
    const u = makeUpdater({
      injectedDigest: () => ({ digest: downgradeSums, skipWrite: true }),
      shouldAutoApply: () => { autoApplied = true; return true; },
      apply: async () => { autoApplied = true; },
    });
    await u.check();
    assert.ok(u.state.available, "unaccepted downgrade is offered");
    assert.strictEqual(u.state.available.downgrade, true);
    assert.strictEqual(u.state.available.downgradeAccepted, false);
    assert.strictEqual(u.state.applySupported, false, "unaccepted downgrade does not offer apply");
    assert.strictEqual(u.state.downloaded, false);
    assert.strictEqual(autoApplied, false, "unaccepted downgrade never auto-applies");
    const accepted = await u.acceptDowngrade();
    assert.strictEqual(accepted, true);
    assert.strictEqual(u.state.available.downgrade, true, "accepted downgrade keeps the downgrade flag");
    assert.strictEqual(u.state.available.downgradeAccepted, true);
    assert.strictEqual(u.state.applySupported, true, "accepted apply payload offers apply");
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(u.state.downloaded, true, "accepted downgrade completes the verified download");
    assert.ok(u.state.available.version === "0.1.136");
    assert.strictEqual(autoApplied, false, "accepted downgrade is never auto-applied");
  }

  // (b) Checksum mismatch on an accepted downgrade is refused.
  {
    const u = makeUpdater({
      injectedDigest: () => ({ digest: "cd".repeat(32), skipWrite: true }),
    });
    await u.check();
    await u.acceptDowngrade();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(u.state.downloaded, false, "mismatched digest refuses the accepted downgrade");
    assert.ok(/hash mismatch/.test(u.state.error || ""), `error recorded: ${u.state.error}`);
  }

  // (c) Without acceptance the confirmed path never runs: no download.
  {
    const u = makeUpdater({
      injectedDigest: () => ({ digest: downgradeSums, skipWrite: true }),
    });
    await u.check();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(u.state.downloaded, false, "unaccepted downgrade does not download");
    assert.strictEqual(u.state.applySupported, false);
  }
})().then(() => {
  console.log("accepted downgrade path tests ok");
  console.log("update channel tests ok");
  console.log("# done test_t929_update_channel.js");
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
