// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  detectInstallType,
  updateModeFor,
  updateApplySupported,
  packageManagerCommands,
  writeInstallTypeMarker,
  normalizeInstallType,
} = require("../src/main/install-type");
const afterPack = require("./after-pack");
const {
  selectUpdatePayload,
  formatUpdateNotice,
  isValidApplyPayload,
  allowedUrl,
} = require("../src/main/updater-lib");

{
  assert.strictEqual(normalizeInstallType("DEB"), "deb");
  assert.strictEqual(normalizeInstallType("tar.gz"), "tarball");
  assert.strictEqual(normalizeInstallType("pacman"), "aur");
  assert.strictEqual(normalizeInstallType("nope"), "");
}

{
  assert.strictEqual(detectInstallType({ platform: "win32", env: {} }), "windows");
  assert.strictEqual(detectInstallType({
    platform: "linux",
    env: { APPIMAGE: "/tmp/sentry-overlay.AppImage" },
    execPath: "/tmp/.mount/sentry-overlay",
  }), "appimage");
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-marker-"));
  writeInstallTypeMarker(dir, "aur");
  assert.strictEqual(fs.readFileSync(path.join(dir, "install-type"), "utf8").trim(), "aur");
  assert.strictEqual(detectInstallType({
    platform: "linux",
    env: {},
    resourcesPath: dir,
    execPath: "/opt/sentry-overlay/sentry-overlay",
    execFileSync() { throw new Error("should not query"); },
  }), "aur");
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-marker-"));
  writeInstallTypeMarker(dir, "deb");
  assert.strictEqual(detectInstallType({
    platform: "linux",
    env: {},
    resourcesPath: dir,
    execPath: "/opt/SENTRY Overlay/sentry-overlay",
  }), "deb");
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-marker-"));
  writeInstallTypeMarker(dir, "tarball");
  const type = detectInstallType({
    platform: "linux",
    env: {},
    resourcesPath: dir,
    execPath: "/opt/SENTRY Overlay/sentry-overlay",
    execFileSync(cmd, args) {
      if (cmd === "dpkg" && args[0] === "-S") return "sentry-overlay: /opt/SENTRY Overlay/sentry-overlay\n";
      throw new Error(`unexpected ${cmd}`);
    },
  });
  assert.strictEqual(type, "deb", "dpkg -S overrides leftover tarball marker");
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-marker-"));
  writeInstallTypeMarker(dir, "tarball");
  const type = detectInstallType({
    platform: "linux",
    env: {},
    resourcesPath: dir,
    execPath: "/opt/SENTRY Overlay/sentry-overlay",
    execFileSync(cmd, args) {
      if (cmd === "dpkg") {
        const err = new Error("not found");
        err.stdout = "";
        throw err;
      }
      if (cmd === "rpm" && args[0] === "-qf") return "sentry-overlay-0.1.93-1.x86_64\n";
      throw new Error(`unexpected ${cmd}`);
    },
  });
  assert.strictEqual(type, "rpm", "rpm -qf overrides leftover tarball marker");
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-marker-"));
  writeInstallTypeMarker(dir, "tarball");
  assert.strictEqual(detectInstallType({
    platform: "linux",
    env: {},
    resourcesPath: dir,
    execPath: "/opt/sentry-overlay/sentry-overlay",
    execFileSync() {
      const err = new Error("not packaged");
      err.stdout = "file is not owned by any package";
      throw err;
    },
  }), "tarball");
}

{
  assert.strictEqual(updateModeFor("windows"), "apply");
  assert.strictEqual(updateModeFor("appimage"), "apply");
  assert.strictEqual(updateModeFor("deb"), "package-manager");
  assert.strictEqual(updateModeFor("rpm"), "package-manager");
  assert.strictEqual(updateModeFor("aur"), "package-manager");
  assert.strictEqual(updateModeFor("tarball"), "download");
  assert.strictEqual(updateApplySupported("win32"), true);
  assert.strictEqual(updateApplySupported("linux"), false);
  assert.strictEqual(updateApplySupported("linux", "appimage"), true);
  assert.strictEqual(updateApplySupported("linux", "deb"), false);
}

{
  assert.strictEqual(
    packageManagerCommands("deb").command,
    "sudo apt update && sudo apt upgrade sentry-overlay"
  );
  assert.strictEqual(
    packageManagerCommands("rpm", { commandExists: (name) => name === "dnf" }).command,
    "sudo dnf upgrade sentry-overlay"
  );
  assert.strictEqual(
    packageManagerCommands("rpm", { commandExists: (name) => name === "zypper" }).command,
    "sudo zypper up sentry-overlay"
  );
  const aur = packageManagerCommands("aur");
  assert.strictEqual(aur.command, "paru -Syu sentry-overlay-bin");
  assert.strictEqual(aur.altCommand, "yay -Syu sentry-overlay-bin");
}

{
  const sha = "a".repeat(64);
  const manifest = {
    version: "0.1.94",
    url: "https://sentry.wildknightsquadron.com/downloads/sentry-overlay-0.1.94-win-x64.zip",
    sha256: sha,
    notes: "n",
    linux: {
      appimage: {
        url: "https://sentry.wildknightsquadron.com/downloads/sentry-overlay-0.1.94-linux-x64.AppImage",
        sha256: "b".repeat(64),
      },
      deb: {
        url: "https://sentry.wildknightsquadron.com/downloads/sentry-overlay-0.1.94-linux-x64.deb",
        sha256: "c".repeat(64),
      },
      rpm: {
        url: "https://sentry.wildknightsquadron.com/downloads/sentry-overlay-0.1.94-linux-x64.rpm",
        sha256: "d".repeat(64),
      },
      tarball: {
        url: "https://sentry.wildknightsquadron.com/downloads/sentry-overlay-0.1.94-linux-x64.tar.gz",
        sha256: "e".repeat(64),
      },
    },
  };

  const win = selectUpdatePayload(manifest, "windows");
  assert.strictEqual(win.mode, "apply");
  assert.strictEqual(win.kind, "zip");
  assert.strictEqual(win.url, manifest.url);
  assert.ok(isValidApplyPayload(win));

  const appimage = selectUpdatePayload(manifest, "appimage");
  assert.strictEqual(appimage.mode, "apply");
  assert.strictEqual(appimage.kind, "appimage");
  assert.strictEqual(appimage.url, manifest.linux.appimage.url);
  assert.ok(isValidApplyPayload(appimage));

  const deb = selectUpdatePayload(manifest, "deb");
  assert.strictEqual(deb.mode, "package-manager");
  assert.ok(deb.notice.includes("Version 0.1.94 is available. Update with your package manager:"));
  assert.ok(deb.notice.includes("sudo apt update && sudo apt upgrade sentry-overlay"));
  assert.ok(!isValidApplyPayload(deb));

  const rpm = selectUpdatePayload(manifest, "rpm", { commandExists: (name) => name === "dnf" });
  assert.ok(rpm.notice.includes("sudo dnf upgrade sentry-overlay"));

  const aur = selectUpdatePayload(manifest, "aur");
  assert.ok(aur.notice.includes("paru -Syu sentry-overlay-bin"));
  assert.ok(aur.notice.includes("yay -Syu sentry-overlay-bin"));

  const tarball = selectUpdatePayload(manifest, "tarball");
  assert.strictEqual(tarball.mode, "download");
  assert.ok(tarball.notice.includes(manifest.linux.tarball.url));
}

{
  const oldWindows = selectUpdatePayload({
    version: "0.1.94",
    url: "https://sentry.wildknightsquadron.com/downloads/sentry-overlay-0.1.94-win-x64.zip",
    sha256: "f".repeat(64),
  }, "windows");
  assert.strictEqual(oldWindows.mode, "apply");
  assert.ok(isValidApplyPayload(oldWindows));

  const appimageFallback = selectUpdatePayload({
    version: "0.1.94",
    url: "https://sentry.wildknightsquadron.com/downloads/sentry-overlay-0.1.94-win-x64.zip",
    sha256: "f".repeat(64),
  }, "appimage");
  assert.strictEqual(appimageFallback.mode, "download");
  assert.ok(!isValidApplyPayload(appimageFallback));
  assert.ok(allowedUrl("https://sentry.wildknightsquadron.com/downloads/x.zip"));
  assert.ok(!allowedUrl("http://sentry.wildknightsquadron.com/downloads/x.zip"));
}

{
  assert.strictEqual(afterPack.markerForTargets(["deb"]), "deb");
  assert.strictEqual(afterPack.markerForTargets(["rpm"]), "rpm");
  assert.strictEqual(afterPack.markerForTargets(["tar.gz"]), "tarball");
  assert.strictEqual(afterPack.markerForTargets(["appimage"]), "appimage");
  assert.strictEqual(afterPack.markerForTargets(["appimage", "deb", "rpm", "tar.gz"]), "tarball");
}

{
  const notice = formatUpdateNotice({
    version: "0.1.94",
    mode: "package-manager",
    command: "sudo apt update && sudo apt upgrade sentry-overlay",
  });
  assert.strictEqual(
    notice,
    "Version 0.1.94 is available. Update with your package manager: sudo apt update && sudo apt upgrade sentry-overlay"
  );
}

console.log("install-type tests ok");

// Package-managed marker wins over a leaked APPIMAGE env (no self-update for deb/rpm/aur).
{
  for (const type of ["deb", "rpm", "aur"]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-marker-"));
    writeInstallTypeMarker(dir, type);
    const detected = detectInstallType({
      platform: "linux",
      env: { APPIMAGE: "/tmp/other.AppImage" },
      resourcesPath: dir,
      execPath: "/opt/SENTRY Overlay/sentry-overlay",
      execFileSync() { throw new Error("should not query"); },
    });
    assert.strictEqual(detected, type);
    assert.strictEqual(updateApplySupported("linux", detected), false);
    const payload = selectUpdatePayload({
      version: "9.9.9",
      url: "https://sentry.wildknightsquadron.com/downloads/x.zip",
      sha256: "a".repeat(64),
      linux: { appimage: { url: "https://sentry.wildknightsquadron.com/downloads/x.AppImage", sha256: "b".repeat(64) } },
    }, detected, { commandExists: () => true });
    assert.strictEqual(payload.mode, "package-manager");
    assert.strictEqual(isValidApplyPayload(payload), false);
  }
  // tarball marker + APPIMAGE env -> appimage (AppImage build shares the linux-unpacked marker)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-marker-"));
  writeInstallTypeMarker(dir, "tarball");
  assert.strictEqual(detectInstallType({
    platform: "linux",
    env: { APPIMAGE: "/tmp/sentry.AppImage" },
    resourcesPath: dir,
    execPath: "/tmp/.mount_x/sentry-overlay",
    execFileSync() { throw new Error("should not query"); },
  }), "appimage");
}

// AppImage target writability + notice fallback.
{
  const { appImageUpdateTarget, appImageNoticePayload } = require("../src/main/updater-lib");
  assert.strictEqual(appImageUpdateTarget({}).ok, false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentry-appimage-"));
  const file = path.join(dir, "sentry.AppImage");
  fs.writeFileSync(file, "x");
  const ok = appImageUpdateTarget({ APPIMAGE: file });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.dir, dir);
  const denied = appImageUpdateTarget({ APPIMAGE: file }, {
    statSync: fs.statSync,
    accessSync() { const e = new Error("EACCES"); e.code = "EACCES"; throw e; },
  });
  assert.strictEqual(denied.ok, false);
  assert.ok(/not writable/.test(denied.reason));
  const notice = appImageNoticePayload({ version: "0.1.110", notes: "n" }, denied.reason);
  assert.strictEqual(notice.mode, "download");
  assert.strictEqual(isValidApplyPayload(notice), false);
  assert.ok(notice.notice.includes("0.1.110"));
}

// Windows payload keeps the top-level manifest fields verbatim.
{
  const manifest = {
    version: "0.1.93",
    url: "https://sentry.wildknightsquadron.com/downloads/sentry-overlay-0.1.93-win-x64.zip",
    sha256: "C".repeat(64),
    notes: "n",
    linux: { appimage: { url: "https://sentry.wildknightsquadron.com/downloads/a.AppImage", sha256: "d".repeat(64) } },
  };
  const win = selectUpdatePayload(manifest, "windows");
  assert.strictEqual(win.url, manifest.url);
  assert.strictEqual(win.sha256, "c".repeat(64));
  assert.strictEqual(win.kind, "zip");
  assert.strictEqual(isValidApplyPayload(win), true);
}

console.log("install-type hardening tests passed");
console.log("# done test_install_type.js");
