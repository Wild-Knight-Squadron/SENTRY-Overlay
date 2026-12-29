// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/* OPT-138-22: release picker in Account & Updates.
 * - settings-security normalizes the updateTarget setting.
 * - updater-lib findTargetedRelease refuses unlisted/non-installable tags.
 * - updater.check() offers exactly the targeted release; an older target is
 * a downgrade that needs the existing confirmation and is never auto-applied.
 * - main.js wiring: update:list-releases / update:select-release handlers,
 * settings:set cannot pin or clear updateTarget, preload exposes the bridge.
 * - settings.html carries the picker controls. */

const assert = require("assert");
const fsx = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const Module = require("module");

const {
  ALLOWED_HOSTS,
  listReleaseChoices,
  findTargetedRelease,
} = require("../src/main/updater-lib");
const SettingsSecurity = require("../src/main/settings-security");

/* ---- Main-process files stay syntactically valid ---- */

for (const rel of ["../src/main/updater-lib.js", "../src/main/updater.js", "../src/main/main.js", "../src/main/settings-security.js", "../src/main/preload-shared.js"]) {
  const result = spawnSync(process.execPath, ["--check", path.join(__dirname, rel)], { encoding: "utf8" });
  assert.strictEqual(result.status, 0, `${rel} failed node --check\n${result.stderr || result.stdout}`);
}

/* ---- settings-security: updateTarget validation ---- */

assert.deepStrictEqual(SettingsSecurity.normalizeUpdateTarget({ tag: "v0.1.137" }), { tag: "v0.1.137" });
assert.deepStrictEqual(SettingsSecurity.normalizeUpdateTarget({ tag: "0.1.138-rc1" }), { tag: "0.1.138-rc1" });
assert.strictEqual(SettingsSecurity.normalizeUpdateTarget({ tag: "work-branch" }), null);
assert.strictEqual(SettingsSecurity.normalizeUpdateTarget({ tag: "0.1" }), null);
assert.strictEqual(SettingsSecurity.normalizeUpdateTarget({ tag: "" }), null);
assert.strictEqual(SettingsSecurity.normalizeUpdateTarget({}), null);
assert.strictEqual(SettingsSecurity.normalizeUpdateTarget(null), null);
assert.strictEqual(SettingsSecurity.normalizeUpdateTarget("0.1.137"), null, "a bare string is not a target");
assert.deepStrictEqual(SettingsSecurity.normalizeUpdateTarget({ tag: "0.1.137", extra: 1 }), { tag: "0.1.137" }, "extra keys are dropped");

/* ---- Fictional releases fixture (unique repo key: caches are per repo+type) ---- */

function asset(name) {
  return { name, browser_download_url: `https://github.com/o/r1094/releases/download/v/${name}` };
}
const rel1094 = (tag, opts) => {
  const o = opts || {};
  return {
    tag_name: tag,
    draft: o.draft === true,
    prerelease: o.prerelease === true,
    body: o.body || "notes",
    published_at: o.publishedAt || "2026-12-01T00:00:00Z",
    assets: [asset(`${tag}-SENTRY-Overlay.AppImage`), asset("SHA256SUMS.txt")],
  };
};
const RELEASES = () => [
  rel1094("0.1.138-rc1", { prerelease: true, publishedAt: "2026-12-05T00:00:00Z" }),
  rel1094("0.1.137", { publishedAt: "2026-12-01T00:00:00Z" }),
  rel1094("0.1.135", { publishedAt: "2026-11-20T00:00:00Z" }),
  rel1094("0.1.136", { draft: true }),
  { tag_name: "work-branch-nightly", assets: [asset("x"), asset("SHA256SUMS.txt")] },
];

/* ---- findTargetedRelease gate ---- */

{
  const releases = RELEASES();
  assert.ok(findTargetedRelease(releases, "0.1.137", "appimage", ALLOWED_HOSTS), "listed tag resolves");
  assert.strictEqual(findTargetedRelease(releases, "v0.1.999", "appimage", ALLOWED_HOSTS), null, "unlisted tag refused");
  assert.strictEqual(findTargetedRelease(releases, "work-branch-nightly", "appimage", ALLOWED_HOSTS), null, "non-version tag refused");
  assert.strictEqual(findTargetedRelease(releases, "0.1.136", "appimage", ALLOWED_HOSTS), null, "draft refused");
  assert.strictEqual(findTargetedRelease(releases, "", "appimage", ALLOWED_HOSTS), null);
  assert.strictEqual(findTargetedRelease(null, "0.1.137", "appimage", ALLOWED_HOSTS), null);
  // A deb release without a deb asset still passes the gate: the package-manager
  // handoff is offered when the release publishes an allowlisted SHA256SUMS.
  assert.ok(findTargetedRelease(releases, "0.1.137", "deb", ALLOWED_HOSTS), "package-manager handoff counts as offered");
  const noSums = [{ tag_name: "0.1.900", assets: [asset("0.1.900-SENTRY-Overlay.AppImage")] }];
  assert.strictEqual(findTargetedRelease(noSums, "0.1.900", "appimage", ALLOWED_HOSTS), null, "missing sums refuses");
}

/* ---- list IPC shape with the stub fetcher (refresh skips the cache hit) ---- */

{
  let fetches = 0;
  const fetcher = () => { fetches += 1; return RELEASES(); };
  const opts = { fetcher, repo: "SynthOrg/RelPickerIPC", installType: "appimage", currentVersion: "0.1.137" };
  const list = listReleaseChoices(opts);
  assert.strictEqual(list.length, 3);
  assert.deepStrictEqual(list.map((c) => c.tag), ["0.1.138-rc1", "0.1.137", "0.1.135"]);
  // Cache hit: no fetch.
  listReleaseChoices(opts);
  assert.strictEqual(fetches, 1, "fresh cache serves without a fetch");
  // Refresh list: fetch again.
  const refreshed = listReleaseChoices({ ...opts, refresh: true });
  assert.strictEqual(fetches, 2, "refresh forces a fetch");
  assert.deepStrictEqual(refreshed.map((c) => c.tag), list.map((c) => c.tag));
  // The downgrade flag is relative to the installed build: v0.1.135 on a
  // 0.1.137 install is a downgrade.
  assert.strictEqual(list.find((c) => c.tag === "0.1.135").downgrade, true, "0.1.135 on 0.1.137 is a downgrade");
}

/* ---- Updater behavior: target offered exactly, downgrade confirmation ---- */

const osx = require("os");

const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "electron") {
    return {
      app: {
        getVersion: () => "0.1.137",
        getPath: (name) => (name === "userData" ? path.join(osx.tmpdir(), "sentry-t1094-updates") : ""),
        quit: () => {},
      },
      BrowserWindow: { getAllWindows: () => [] },
    };
  }
  return origLoad.apply(this, arguments);
};
const { OverlayUpdater } = require("../src/main/updater");
Module._load = origLoad;

// The offered version is tracked from the target settings each block sets
// (the sums fetch happens before state.available exists).
let offeredVersion = "";

function makeUpdater(overrides) {
  const u = new OverlayUpdater();
  u.getVersion = () => "0.1.137";
  u.detectInstall = () => "appimage";
  u.appImageTarget = () => ({
    ok: true,
    reason: "",
    appImage: path.join(osx.tmpdir(), "sentry-t1094-app", "SENTRY Overlay.AppImage"),
    dir: path.join(osx.tmpdir(), "sentry-t1094-app"),
  });
  const destDir = fsx.mkdtempSync(path.join(osx.tmpdir(), "sentry-t1094-dl-"));
  u.destOverride = (avail) => path.join(destDir, `sentry-overlay-${avail.version}.AppImage.partial`);
  u.injectedDigest = () => ({ digest: "ab".repeat(32) });
  u.fetchGithub = (url) => {
    if (/releases$/.test(url)) return Promise.resolve(RELEASES());
    if (/SHA256SUMS/.test(url)) {
      // : verifyAgainstSums now AWAITS the fetcher, so both a
      // plain string and a Promise are accepted; keep the plain string here
      // to pin the sync-return path still works.
      const line = `${"ab".repeat(32)}  ${offeredVersion}-SENTRY-Overlay.AppImage\n`;
      return line;
    }
    // Asset download: the bytes hash to "ab".repeat(32), matching the
    // injected digest and the sums fixture.
    return Promise.resolve(Buffer.from("ab".repeat(32), "hex"));
  };
  u.getJson = async () => { throw new Error("manifest must not be consulted"); };
  u.onBroadcast = () => {};
  Object.assign(u, overrides || {});
  // Wrap getSettings AFTER the overrides so the tracker sees the block's
  // settings (the sums fetch happens before state.available exists, so the
  // offered version must come from the settings, not the state).
  const innerGetSettings = u.getSettings;
  u.getSettings = () => {
    const s = (typeof innerGetSettings === "function" ? innerGetSettings.call(u) : null) || {};
    offeredVersion = s.updateTarget && s.updateTarget.tag
      ? String(s.updateTarget.tag).replace(/^v/i, "")
      : "0.1.137"; // default channel stable pick in this fixture
    return s;
  };
  return u;
}

// The injected digest and the sums fixture agree on "ab".repeat(32) for
// whichever version is on offer, so verification passes in every block.

(async () => {
  // (a) Target older than the running version: check() offers that release
  // as a downgrade; the existing confirmation is required; never auto-applied.
  {
    let autoApplied = false;
    const u = makeUpdater({
      getSettings: () => ({ updateTarget: { tag: "0.1.135" } }),
      shouldAutoApply: () => { autoApplied = true; return true; },
      apply: async () => { autoApplied = true; },
    });
    await u.check();
    assert.ok(u.state.available, "the targeted release is offered");
    assert.strictEqual(u.state.available.version, "0.1.135", "the offered update is exactly the targeted release");
    assert.strictEqual(u.state.available.downgrade, true);
    assert.strictEqual(u.state.available.downgradeAccepted, false);
    assert.strictEqual(u.state.applySupported, false, "unaccepted targeted downgrade does not offer apply");
    assert.strictEqual(u.state.downloaded, false, "unaccepted targeted downgrade does not download");
    assert.strictEqual(autoApplied, false, "unaccepted targeted downgrade never auto-applies");

    const accepted = await u.acceptDowngrade();
    assert.strictEqual(accepted, true);
    assert.strictEqual(u.state.available.version, "0.1.135");
    assert.strictEqual(u.state.available.downgradeAccepted, true);
    assert.strictEqual(u.state.applySupported, true, "accepted targeted downgrade offers apply");
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(u.state.downloaded, true, "accepted targeted downgrade completes the verified download");
    assert.strictEqual(autoApplied, false, "accepted targeted downgrade is never auto-applied");
  }

  // (a2) A targeted downgrade is never auto-applied even with no channel
  // fallback in sight: the auto-apply guard is the downgrade flag itself.
  {
    let autoApplied = false;
    const u = makeUpdater({
      getSettings: () => ({ updateTarget: { tag: "0.1.135" } }),
      shouldAutoApply: () => { autoApplied = true; return true; },
      apply: async () => { autoApplied = true; },
    });
    await u.check();
    await u.acceptDowngrade();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(u.state.downloaded, true);
    assert.strictEqual(autoApplied, false, "download() must not auto-apply a downgrade payload");
  }

  // (b) Target listed and newer than the running version: normal upgrade offer.
  {
    const u = makeUpdater({
      getSettings: () => ({ updateTarget: { tag: "0.1.138-rc1" } }),
    });
    await u.check();
    assert.ok(u.state.available);
    assert.strictEqual(u.state.available.version, "0.1.138-rc1");
    assert.ok(!u.state.available.downgrade, "a newer targeted release is not a downgrade");
  }

  // (c) Target not in the fetched list: falls back to the channel behavior.
  {
    const u = makeUpdater({
      getSettings: () => ({ updateTarget: { tag: "v0.1.999" } }),
    });
    await u.check();
    assert.ok(!u.state.available || u.state.available.version === "0.1.138-rc1",
      "an unlisted target falls back to the channel latest");
  }

  // (d) No target: channel behavior unchanged (default channel is stable).
  {
    const u = makeUpdater({ getSettings: () => ({}) });
    u.getVersion = () => "0.1.135";
    await u.check();
    assert.ok(u.state.available);
    assert.strictEqual(u.state.available.version, "0.1.137", "the default stable channel is unaffected by the picker");
  }
})().then(() => {
  console.log("release picker behavior tests ok");

  /* ---- main.js wiring (source-level) ---- */

  const mainSrc = fsx.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.ok(mainSrc.includes('ipcMain.handle("update:list-releases"'), "main.js exposes update:list-releases");
  assert.ok(mainSrc.includes('ipcMain.handle("update:select-release"'), "main.js exposes update:select-release");
  const selectBody = mainSrc.slice(mainSrc.indexOf('ipcMain.handle("update:select-release"'));
  assert.ok(selectBody.slice(0, 2400).includes("not-listed"), "unlisted tag is refused with not-listed");
  assert.ok(selectBody.slice(0, 2400).includes("settings.updateTarget = null"), "clearing the pin stores null");
  // settings:set must not accept updateTarget from a generic patch.
  const setBody = mainSrc.slice(mainSrc.indexOf('ipcMain.handle("settings:set"'), mainSrc.indexOf('ipcMain.handle("settings:open"'));
  assert.ok(setBody.includes('hasOwnProperty.call(patch, "updateTarget")) delete next.updateTarget'),
    "settings:set strips updateTarget (only update:select-release writes it)");
  assert.ok(setBody.includes("normalizeUpdateTarget(next.updateTarget)"),
    "settings:set normalizes a stored updateTarget");
  // DEFAULT_SETTINGS carries the key.
  const defaultsBody = mainSrc.slice(0, mainSrc.indexOf("const DEFAULT_SETTINGS")) + mainSrc.slice(mainSrc.indexOf("const DEFAULT_SETTINGS"), mainSrc.indexOf("};", mainSrc.indexOf("const DEFAULT_SETTINGS")));
  assert.ok(defaultsBody.includes("updateTarget: null"), "DEFAULT_SETTINGS.updateTarget is null");

  /* ---- preload bridge ---- */

  const preloadSrc = fsx.readFileSync(path.join(__dirname, "../src/main/preload-shared.js"), "utf8");
  assert.ok(preloadSrc.includes('listReleases: (opts) => ipcRenderer.invoke("update:list-releases"'), "preload exposes listReleases");
  assert.ok(preloadSrc.includes('selectRelease: (tag) => ipcRenderer.invoke("update:select-release"'), "preload exposes selectRelease");

  /* ---- settings.html picker controls ---- */

  const html = fsx.readFileSync(path.join(__dirname, "../src/renderer/settings.html"), "utf8");
  assert.ok(html.includes('id="update-release"'), "settings.html has the Release select");
  assert.ok(html.includes("Follow channel (latest)"), "first entry is Follow channel (latest)");
  assert.ok(html.includes('id="btn-refresh-releases"'), "settings.html has Refresh list");
  assert.ok(html.includes('id="update-release-loading"'), "loading line present");
  assert.ok(html.includes("Could not reach GitHub. Showing the last list."), "error line present");
  assert.ok(html.includes("Releases are the published builds from the official releases page. Git branches are not offered."), "picker note present");

  /* ---- renderer pure helpers ---- */

  const rendererSrc = fsx.readFileSync(path.join(__dirname, "../src/renderer/settings.js"), "utf8");
  assert.ok(rendererSrc.includes("native.listReleases"), "settings.js pulls the list through the bridge");
  assert.ok(rendererSrc.includes("native.selectRelease"), "settings.js selects through the bridge");
  const label = (function () {
    // Slice the pure label helper out and run it standalone.
    const start = rendererSrc.indexOf("function releaseChoiceLabel(");
    const end = rendererSrc.indexOf("function releaseOptionsHtml(");
    const body = rendererSrc.slice(start, end);
    const tagFn = rendererSrc.slice(rendererSrc.indexOf("function releaseChoiceTag("), start);
    // eslint-disable-next-line no-new-func
    const fn = new Function(`${tagFn}\n${body}\nreturn releaseChoiceLabel;`);
    return fn();
  })();
  // Timezone-independent: compute the expected date part with the same local
  // formatter the helper uses (supervisor fix for TZ=America/Chicago).
  const expectedDate = new Date("2026-12-08T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  assert.strictEqual(
    label({ tag: "v0.1.137", channel: "stable", publishedAt: "2026-12-08T12:00:00Z" }),
    `v0.1.137 (stable, ${expectedDate})`,
    "picker labels match the ticket format",
  );
  assert.ok(/^v0\.1\.137 \(stable, [A-Z][a-z]{2} \d{1,2}\)$/.test(label({ tag: "v0.1.137", channel: "stable", publishedAt: "2026-12-08T12:00:00Z" })), "label shape is tag (channel, Mon D)");
  assert.strictEqual(label({ tag: "v0.1.138-rc1", channel: "testing" }), "v0.1.138-rc1 (development release)", "no published date, no date part");
  assert.strictEqual(label(null), "", "junk choice yields an empty label");

  const note = (function () {
    const start = rendererSrc.indexOf("function releaseActionNote(");
    const end = rendererSrc.indexOf("/* refresh the release list");
    const body = rendererSrc.slice(start, end);
    // eslint-disable-next-line no-new-func
    return new Function(`${body}\nreturn releaseActionNote;`)();
  })();
  assert.ok(/package manager/.test(note("deb")));
  assert.ok(/download link/.test(note("tarball")));
  assert.strictEqual(note("appimage"), "");
  assert.strictEqual(note("windows"), "");

  console.log("# done test_release_picker.js");
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
