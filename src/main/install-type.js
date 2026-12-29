// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const INSTALL_TYPES = Object.freeze(["appimage", "windows", "deb", "rpm", "aur", "tarball"]);
const BAKED_TYPES = Object.freeze(["appimage", "windows", "deb", "rpm", "aur"]);
const PACKAGE_MANAGED_TYPES = Object.freeze(["deb", "rpm", "aur"]);
const MARKER_NAME = "install-type";

function normalizeInstallType(value) {
  const type = String(value || "").trim().toLowerCase();
  if (INSTALL_TYPES.includes(type)) return type;
  if (type === "tar.gz" || type === "targz" || type === "tar.xz" || type === "tar.bz2") return "tarball";
  if (type === "pacman") return "aur";
  return "";
}

function readMarkerFile(filePath, readFileSync) {
  try {
    return normalizeInstallType(readFileSync(filePath, "utf8"));
  } catch {
    return "";
  }
}

function markerCandidates(resourcesPath, execPath) {
  const out = [];
  if (resourcesPath) {
    out.push(path.join(resourcesPath, MARKER_NAME));
    out.push(path.join(resourcesPath, "package-type"));
  }
  if (execPath) {
    const appDir = path.dirname(execPath);
    out.push(path.join(appDir, "resources", MARKER_NAME));
    out.push(path.join(appDir, "resources", "package-type"));
    out.push(path.join(appDir, MARKER_NAME));
  }
  return out;
}

function readInstallTypeMarker(opts) {
  const readFileSync = opts.readFileSync || fs.readFileSync;
  for (const filePath of markerCandidates(opts.resourcesPath, opts.execPath)) {
    const type = readMarkerFile(filePath, readFileSync);
    if (type) return type;
  }
  return "";
}

function runQuery(cmd, args, execFileSyncFn) {
  try {
    return String(execFileSyncFn(cmd, args, {
      encoding: "utf8",
      timeout: 2500,
      stdio: ["ignore", "pipe", "pipe"],
    }) || "");
  } catch (err) {
    return String((err && err.stdout) || "");
  }
}

function queryDebPackage(execPath, execFileSyncFn) {
  if (!execPath) return "";
  const out = runQuery("dpkg", ["-S", execPath], execFileSyncFn);
  if (!out || /no path found|not found/i.test(out)) return "";
  const line = out.split("\n").find((row) => row.includes(":")) || out;
  if (/sentry-overlay/i.test(line) || line.includes(":")) return "deb";
  return "";
}

function queryRpmPackage(execPath, execFileSyncFn) {
  if (!execPath) return "";
  const out = runQuery("rpm", ["-qf", execPath], execFileSyncFn);
  if (!out || /not owned|not installed|not found/i.test(out)) return "";
  if (/sentry-overlay/i.test(out) || (out.trim() && !/^error/i.test(out))) return "rpm";
  return "";
}

function detectInstallType(opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const platform = options.platform == null ? process.platform : options.platform;
  const env = options.env || process.env;
  const execPath = options.execPath == null ? process.execPath : options.execPath;
  const resourcesPath = options.resourcesPath == null ? process.resourcesPath : options.resourcesPath;
  const execFileSyncFn = options.execFileSync || execFileSync;

  if (platform === "win32") return "windows";

  // A package-manager marker (deb/rpm/aur) always wins, even if APPIMAGE leaked
  // into the environment from a parent process: self-update must never run for
  // package-managed installs.
  const marker = readInstallTypeMarker({
    resourcesPath,
    execPath,
    readFileSync: options.readFileSync,
  });
  if (PACKAGE_MANAGED_TYPES.includes(marker)) return marker;
  if (env && env.APPIMAGE) return "appimage";
  if (BAKED_TYPES.includes(marker)) return marker;

  const deb = queryDebPackage(execPath, execFileSyncFn);
  if (deb) return deb;
  const rpm = queryRpmPackage(execPath, execFileSyncFn);
  if (rpm) return rpm;

  return "tarball";
}

function updateModeFor(installType) {
  const type = normalizeInstallType(installType) || detectInstallType();
  if (type === "windows" || type === "appimage") return "apply";
  if (type === "deb" || type === "rpm" || type === "aur") return "package-manager";
  return "download";
}

function updateApplySupported(platform, installType) {
  const os = platform == null ? process.platform : platform;
  if (os === "win32") return true;
  if (installType != null) return normalizeInstallType(installType) === "appimage";
  return detectInstallType({ platform: os }) === "appimage";
}

function commandExists(name, execFileSyncFn) {
  const bin = String(name || "");
  if (!/^[a-zA-Z0-9._+-]+$/.test(bin)) return false;
  const run = execFileSyncFn || execFileSync;
  try {
    const out = run("sh", ["-c", `command -v ${bin}`], {
      encoding: "utf8",
      timeout: 1500,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return Boolean(String(out || "").trim());
  } catch {
    return false;
  }
}

function packageManagerCommands(installType, opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const exists = options.commandExists || ((name) => commandExists(name, options.execFileSync));
  const type = normalizeInstallType(installType);
  if (type === "deb") {
    return {
      command: "sudo apt update && sudo apt upgrade sentry-overlay",
      altCommand: "",
    };
  }
  if (type === "rpm") {
    const hasDnf = exists("dnf");
    const hasZypper = exists("zypper");
    if (hasZypper && !hasDnf) {
      return { command: "sudo zypper up sentry-overlay", altCommand: "" };
    }
    if (hasDnf && hasZypper) {
      return {
        command: "sudo dnf upgrade sentry-overlay",
        altCommand: "sudo zypper up sentry-overlay",
      };
    }
    return { command: "sudo dnf upgrade sentry-overlay", altCommand: "" };
  }
  if (type === "aur") {
    return {
      command: "paru -Syu sentry-overlay-bin",
      altCommand: "yay -Syu sentry-overlay-bin",
    };
  }
  return { command: "", altCommand: "" };
}

function writeInstallTypeMarker(destDir, type) {
  const normalized = normalizeInstallType(type) || "tarball";
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, MARKER_NAME);
  fs.writeFileSync(dest, `${normalized}\n`, "utf8");
  return dest;
}

module.exports = {
  INSTALL_TYPES,
  PACKAGE_MANAGED_TYPES,
  MARKER_NAME,
  normalizeInstallType,
  detectInstallType,
  updateModeFor,
  updateApplySupported,
  packageManagerCommands,
  commandExists,
  writeInstallTypeMarker,
  readInstallTypeMarker,
};
