// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { DEFAULT_PORT } = require("./sc-telemetry");
const files = fs.promises;
const MAX_CONFIG = 1024 * 1024;

function localPath(input, platform = process.platform) {
  if (typeof input !== "string") return "";
  const s = input.trim().replace(/^"(.+)"$/, "$1");
  if (s.length > 4096 || /[\x00-\x1f]/.test(s)) return "";
  if (platform === "win32") {
    return /^[a-z]:[\\/]/i.test(s) && !s.slice(2).includes(":") ? path.win32.normalize(s) : "";
  }
  return /^\/(?!\/)/.test(s) ? path.posix.normalize(s) : "";
}

function channelFolder(input, platform = process.platform) {
  const p = platform === "win32" ? path.win32 : path.posix;
  let folder = localPath(input, platform);
  if (!folder) return "";
  if (/^(Game\.log|StarCitizen\.exe)$/i.test(p.basename(folder))) folder = p.dirname(folder);
  return /^Bin64$/i.test(p.basename(folder)) ? p.dirname(folder) : folder;
}

// Keep process detection independent of window tracking (including Wayland).
// Only an exact game process may supply a directory. No environment inspection.
async function windowsGame(run = promisify(execFile)) {
  const script = [
    "[Console]::OutputEncoding = [Text.UTF8Encoding]::new()",
    "$p = Get-Process -Name StarCitizen -ErrorAction SilentlyContinue | Select-Object -First 1",
    "if ($p) { Write-Output ('running|' + $p.Path) } else { Write-Output 'absent' }",
  ].join("; ");
  const exe = path.win32.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const { stdout } = await run(exe, ["-NoProfile", "-NonInteractive", "-Command", script], {
    timeout: 5000,
    windowsHide: true,
    maxBuffer: 16384,
  });
  const line = stdout.trim();
  if (!line.startsWith("running|")) return { running: line === "absent" ? false : null, folder: "" };
  const file = line.slice(8);
  return { running: true, folder: /[\\/]StarCitizen\.exe$/i.test(file) ? channelFolder(file, "win32") : "" };
}

async function wineFolder(arg, cwd) {
  const target = arg.replace(/\\/g, "/");
  if (target.startsWith("/")) return channelFolder(target, "linux");
  if (/^[a-z]:\//i.test(target)) {
    const drive = target[0].toLowerCase();
    const rel = target.slice(3);
    // Custom Wine drives often have no drive_c component in cwd.
    if (/\/Bin64\/?$/i.test(cwd)) return channelFolder(cwd);
    if (cwd && path.basename(cwd).toLowerCase() === path.basename(path.dirname(path.dirname(rel))).toLowerCase())
      return channelFolder(cwd);
    // Wine commonly puts cwd under the same prefix as the executable.
    const prefix = /^(.*)\/drive_c(?:\/|$)/.exec(cwd);
    if (prefix) {
      const mount = await files.realpath(path.join(prefix[1], "dosdevices", drive + ":")).catch(() => "");
      if (mount || drive === "c") return channelFolder(path.join(mount || path.join(prefix[1], "drive_c"), rel));
    }
    if (drive === "z") return channelFolder("/" + rel);
  }
  if (/\/Bin64\/?$/i.test(cwd)) return channelFolder(cwd);
  if (/^(\.\/)?(Bin64\/)?StarCitizen\.exe$/i.test(target) && cwd) return channelFolder(path.join(cwd, target));
  return "";
}

async function linuxGame(proc = "/proc") {
  const ids = (await files.readdir(proc)).filter((id) => /^\d+$/.test(id));
  let running = false;
  for (let i = 0; i < ids.length; i += 24) {
    const matches = await Promise.all(
      ids.slice(i, i + 24).map(async (id) => {
        const root = path.join(proc, id);
        const comm = await files.readFile(path.join(root, "comm"), "utf8").catch(() => "");
        const game = /^StarCitizen(?:\.exe)?$/i.test(comm.trim());
        if (!game && !/^(wine(64)?(-preloader)?|proton)$/i.test(comm.trim())) return "";
        const link = (name) => files.readlink(path.join(root, name)).catch(() => "");
        const exe = await link("exe");
        if (/\/StarCitizen\.exe$/i.test(exe)) return channelFolder(exe);
        const cmd = await files.readFile(path.join(root, "cmdline"), "utf8").catch(() => "");
        const args = cmd
          .split("\0")
          .slice(0, 5)
          .map((s) => s.replace(/^"(.+)"$/, "$1"));
        const arg = args.find((s) => /^(?:.*[\\/])?StarCitizen\.exe$/i.test(s) && !s.startsWith("-"));
        if (!game && !arg) return "";
        running = true;
        return wineFolder(arg || "", await link("cwd"));
      }),
    );
    const folder = matches.find(Boolean);
    if (folder) return { running: true, folder };
  }
  return { running, folder: "" };
}

async function runningGame() {
  try {
    if (process.platform === "win32") return await windowsGame();
    if (process.platform === "linux") return await linuxGame();
  } catch {
    /* Process discovery can be restricted. Keep the log and manual fallbacks. */
  }
  return { running: null, folder: "" };
}

// Read only small regular files at named paths. Never execute cfg commands,
// expand variables or XML entities, or return the original file contents.
async function readConfig(filename) {
  let file;
  try {
    file = await files.open(filename, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_CONFIG) return "";
    const buffer = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) return "";
      offset += bytesRead;
    }
    return buffer.toString("utf8");
  } catch {
    return "";
  } finally {
    if (file) await file.close();
  }
}

function flag(s) {
  if (/^(1|true|yes|on)$/i.test(s)) return true;
  if (/^(0|false|no|off)$/i.test(s)) return false;
  return null;
}

function parseConfig(cfg, xml) {
  const fields = new Map();
  for (const line of cfg.split(/\r?\n/)) {
    if (line.length > 4096) continue;
    const m = /^\s*([\w.]+)\s*=(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase().replace(/_/g, ".");
    if (
      !/^(?:server\.game\.telemetry\.(?:enabled|port)|grpc\.client\.server\.(?:enabled|port|address))$/.test(key)
    )
      continue;
    fields.set(
      key,
      m[2]
        .split(/;|#|\/\/|--/, 1)[0]
        .trim()
        .replace(/^(['"])(.*)\1$/, "$2")
        .trim(),
    );
  }
  const profile = xml.replace(/<!--[\s\S]*?-->/g, "");
  const attr = /\bGameTelemetryEnabled\s*=\s*["']([^"']*)["']/i.exec(profile);
  const tag = /<[^<>]*\bname\s*=\s*["']GameTelemetryEnabled["'][^<>]*>/i.exec(profile);
  const value = attr || (tag && /\bvalue\s*=\s*["']([^"']*)["']/i.exec(tag[0]));
  const enabled =
    flag(value?.[1]) ??
    flag(fields.get("server.game.telemetry.enabled")) ??
    flag(fields.get("grpc.client.server.enabled"));
  // A legacy address may supply a port. The host is never used.
  const address = fields.get("grpc.client.server.address");
  const raw =
    fields.get("server.game.telemetry.port") ??
    fields.get("grpc.client.server.port") ??
    (address === undefined ? undefined : (/^(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)$/i.exec(address)?.[1] ?? ""));
  const port = raw === undefined ? DEFAULT_PORT : /^\d{1,5}$/.test(raw) && +raw > 0 && +raw <= 65535 ? +raw : null;
  return { enabled, port, customPort: raw !== undefined };
}

async function discover(settings, detect = runningGame) {
  const game = await detect();
  const manual = channelFolder(settings.gameTelemetryInstallPath);
  const log = /[\\/]Game\.log$/i.test(settings.gameLogPath || "") ? channelFolder(settings.gameLogPath) : "";
  let folder = manual || game.folder || log;
  const source = manual ? "manual" : game.folder ? "game" : log ? "log" : "default";
  const result = { source, folder, running: game.running, enabled: null, port: DEFAULT_PORT, customPort: false };
  if (!folder) return result;
  try {
    let names = await files.readdir(folder);
    const live = names.find((n) => /^LIVE$/i.test(n));
    if (live && !names.some((n) => /^(Bin64|Game\.log|user\.cfg)$/i.test(n))) {
      folder = path.join(folder, live);
      names = await files.readdir(folder);
    }
    const cfg = names.find((n) => /^user\.cfg$/i.test(n));
    const [text, xml] = await Promise.all([
      cfg ? readConfig(path.join(folder, cfg)) : "",
      readConfig(path.join(folder, "USER", "Client", "0", "Profiles", "default", "attributes.xml")),
    ]);
    return { ...result, folder, ...parseConfig(text, xml) };
  } catch {
    return { ...result, unreadable: true };
  }
}

module.exports = { localPath, channelFolder, windowsGame, linuxGame, parseConfig, discover };
