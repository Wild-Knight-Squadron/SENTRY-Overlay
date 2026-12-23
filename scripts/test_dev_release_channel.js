// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/* 0.1.139 development release:
 * (a) Options -> Updates labels the former "Testing (pre-release builds)"
 *     choice "Development release" and carries a warning, hidden until the
 *     development release channel is selected. The stored key stays
 *     "testing" so existing settings.json files keep working.
 * (b) The updater never installs a lower release without confirmation:
 *     GitHub tags carry a "v" prefix, and the downgrade confirmation covers
 *     both GitHub payloads and the website-manifest fallback. */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

/* ---- (a) Rename and note in Options ---- */
const html = read("src/renderer/settings.html");
assert.ok(html.includes('<option value="testing">Development release</option>'), "channel option reads Development release");
assert.ok(html.includes('<option value="stable">Stable (default)</option>'), "stable option unchanged");
assert.ok(!/Testing (pre-release builds)/.test(html), "old Testing (pre-release builds) label removed");
const warnTag = html.match(/<p[^>]*id="dev-release-warning"[^>]*>[\s\S]*?<\/p>/);
assert.ok(warnTag, "development release warning element exists");
assert.ok(/\shidden[\s>]/.test(warnTag[0].slice(0, warnTag[0].indexOf(">") + 1)), "warning starts hidden");
assert.ok(warnTag[0].includes("Note: Development releases are early builds for rapid iteration and bug fixing. Features may be unfinished, change between builds, or be less stable than the Stable release. Your privacy and data-sharing settings still apply."), "note describes early development builds and says privacy settings still apply");
assert.ok(/role="note"/.test(warnTag[0]), "note uses role=note");
assert.ok(!/role="alert"/.test(warnTag[0]), "note is not announced as an alert");
assert.ok(!/security or legal review/.test(warnTag[0]), "old review wording removed");
assert.ok(!/<strong>Warning:<\/strong>/.test(warnTag[0]), "Warning label removed");
assert.ok(/\.dev-release-warning\s*\{/.test(read("src/renderer/options.css")), "warning has visible styling");

const settingsJs = read("src/renderer/settings.js");
assert.ok(/function renderDevReleaseWarning\(channel\)\s*\{[\s\S]*?warn\.hidden = channel !== "testing";/.test(settingsJs), "warning shown exactly when development release is selected");
assert.ok(/\$\("update-channel"\)\.value = updateChannelOf\(state\.settings\);\s*renderDevReleaseWarning\(updateChannelOf\(state\.settings\)\);/.test(settingsJs), "warning follows the saved channel on load");
assert.ok(/event\.target\.value = channel;\s*renderDevReleaseWarning\(channel\);/.test(settingsJs), "warning follows the channel selection immediately");
assert.ok(/development release/.test(settingsJs), "release picker labels development releases");

const lib = require("../src/main/updater-lib");
assert.strictEqual(lib.getUpdateChannel({ updateChannel: "testing" }), "testing", "saved testing key still selects the development release channel");
assert.strictEqual(lib.getUpdateChannel({ updateChannel: "stable" }), "stable");
assert.strictEqual(lib.getUpdateChannel({}), "stable", "missing key stays Stable");

/* ---- (b) Version comparison ignores a leading tag "v" ---- */
assert.strictEqual(lib.needsDowngradePrompt("0.1.139", "v0.1.137"), true, "v-prefixed lower tag is a downgrade");
assert.strictEqual(lib.needsDowngradePrompt("0.1.139", "v0.1.139"), false, "same version is not a downgrade");
assert.strictEqual(lib.needsDowngradePrompt("0.1.137", "v0.1.139"), false, "newer tag is not a downgrade");
assert.ok(lib.cmpChannelVersion("v0.1.137", "0.1.139") < 0, "v0.1.137 < 0.1.139");
assert.ok(lib.cmpChannelVersion("v0.1.139", "v0.1.138") > 0, "tags still order among themselves");
assert.ok(lib.cmpVersion("0.1.137-rc2", "0.1.137") < 0, "prerelease suffix still ranks below the release");

/* ---- (b) End-to-end check(): no silent downgrade on either path ---- */
const origLoad = Module._load;
Module._load = function patchedLoad(request) {
  if (request === "electron") {
    return { app: { getVersion: () => "0.1.139", getPath: () => "/tmp", quit: () => {} }, BrowserWindow: { getAllWindows: () => [] } };
  }
  return origLoad.apply(this, arguments);
};
const { OverlayUpdater } = require("../src/main/updater");
Module._load = origLoad;

const digest = "ab".repeat(32);
const base = "https://github.com/Wild-Knight-Squadron/SENTRY-Overlay/releases/download/";
function rel(v, pre) {
  return {
    tag_name: "v" + v,
    prerelease: pre,
    assets: [
      { name: "sentry-overlay-" + v + "-win-x64.zip", browser_download_url: base + "v" + v + "/sentry-overlay-" + v + "-win-x64.zip" },
      { name: "SHA256SUMS", browser_download_url: base + "v" + v + "/SHA256SUMS" },
    ],
  };
}

function makeUpdater(channel, githubMode, installed) {
  const u = new OverlayUpdater();
  u.getVersion = () => installed;
  u.detectInstall = () => "windows";
  u.getSettings = () => ({ updateChannel: channel });
  u.injectedDigest = () => ({ digest, skipWrite: true });
  u.destOverride = (a) => path.join(require("os").tmpdir(), "sentry-devrelease-dl", a.version + ".zip");
  u.shouldAutoApply = () => true;
  u.applied = [];
  u.apply = async () => { u.applied.push(u.state.available && u.state.available.version); };
  u.fetchGithub = (url) => {
    if (githubMode === "fail") return Promise.reject(new Error("offline"));
    if (/releases$/.test(url)) return Promise.resolve([rel("0.1.139", true), rel("0.1.138", true), rel("0.1.137", false)]);
    if (githubMode === "older") {
      // GitHub reachable but only older releases listed.
    }
    if (/SHA256SUMS/.test(url)) {
      const v = (url.match(/v(\d+\.\d+\.\d+)\//) || [])[1];
      return Promise.resolve(digest + "  sentry-overlay-" + v + "-win-x64.zip\n");
    }
    return Promise.resolve(Buffer.from(digest, "hex"));
  };
  if (githubMode === "older") {
    u.fetchGithub = (url) => {
      if (/releases$/.test(url)) return Promise.resolve([rel("0.1.138", true), rel("0.1.137", false)]);
      if (/SHA256SUMS/.test(url)) {
        const v = (url.match(/v(\d+\.\d+\.\d+)\//) || [])[1];
        return Promise.resolve(digest + "  sentry-overlay-" + v + "-win-x64.zip\n");
      }
      return Promise.resolve(Buffer.from(digest, "hex"));
    };
  }
  u.manifestCalls = 0;
  u.getJson = async () => {
    u.manifestCalls += 1;
    return { version: "0.1.137", url: "https://sentry.wildknightsquadron.com/downloads/sentry-overlay-0.1.137-win-x64.zip", sha256: digest };
  };
  u.onBroadcast = () => {};
  return u;
}

const settle = () => new Promise((r) => setTimeout(r, 80));

(async () => {
  // GitHub path, Stable: installed 0.1.139, latest stable v0.1.137 -> confirm, never auto-apply.
  for (const channel of ["stable", "testing"]) {
    const u = makeUpdater(channel, "older", "0.1.139");
    await u.check();
    await settle();
    assert.ok(u.state.available, channel + ": older GitHub release surfaced for confirmation");
    assert.strictEqual(u.state.available.downgrade, true, channel + ": GitHub payload flagged as downgrade");
    assert.strictEqual(u.state.downloaded, false, channel + ": downgrade not downloaded before confirmation");
    assert.deepStrictEqual(u.applied, [], channel + ": downgrade not auto-applied");

    // Website-manifest fallback (GitHub unreachable): same guard.
    const f = makeUpdater(channel, "fail", "0.1.139");
    await f.check();
    await settle();
    assert.strictEqual(f.manifestCalls, 1, channel + ": website manifest consulted");
    assert.ok(f.state.available, channel + ": fallback offer surfaced for confirmation");
    assert.strictEqual(f.state.available.version, "0.1.137");
    assert.strictEqual(f.state.available.downgrade, true, channel + ": website-manifest payload flagged as downgrade");
    assert.strictEqual(f.state.downloaded, false, channel + ": fallback downgrade not downloaded before confirmation");
    assert.deepStrictEqual(f.applied, [], channel + ": fallback downgrade not auto-applied");
  }

  // Development release channel on 0.1.137 picks the newest development release (0.1.139) as an upgrade.
  {
    const u = makeUpdater("testing", "ok", "0.1.137");
    await u.check();
    await settle();
    assert.ok(u.state.available, "development release offered to 0.1.137");
    assert.strictEqual(u.state.available.version, "v0.1.139");
    assert.ok(!u.state.available.downgrade, "upgrade is not a downgrade");
  }

  // Stable channel on 0.1.137 is offered nothing newer (v0.1.137 is latest stable).
  {
    const u = makeUpdater("stable", "ok", "0.1.137");
    await u.check();
    await settle();
    assert.strictEqual(u.state.available, null, "stable on 0.1.137 has no update");
  }

  console.log("development release rename, warning and downgrade guard tests ok");
  console.log("# done test_dev_release_channel.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
