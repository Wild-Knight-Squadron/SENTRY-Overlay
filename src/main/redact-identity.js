// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Client-side identity scrub for debug Game.log upload and stream.
 * Replaces home-directory paths, the OS account name, and the machine
 * hostname before those lines leave the process. Callers must run this
 * on every outbound debug-log payload.
 */

const os = require("os");

const USER_TOKEN = "<user>";
const HOST_TOKEN = "<host>";
// Bare-word replacement (OS account name / hostname outside a path) only
// runs for names that cannot be ordinary Game.log vocabulary. Paths are
// always scrubbed structurally, whatever the name is.
const MIN_TOKEN_LEN = 3;
const SKIP_HOSTS = new Set(["localhost", "localhost.localdomain", "127.0.0.1"]);
// Default / generic OS account and host names that also appear as plain words
// in Game.log ("User Login Success", "Player", "Server", "Client", "Steam"...).
// Replacing them would break server-side parsing and they identify nobody.
const COMMON_WORDS = new Set([
  "user", "users", "admin", "administrator", "owner", "guest", "default", "public",
  "player", "players", "gamer", "game", "games", "gaming", "steam", "steamuser", "deck",
  "steamdeck", "home", "root", "test", "testing", "star", "citizen", "server", "client",
  "local", "system", "windows", "linux", "ubuntu", "fedora", "debian", "arch", "archlinux",
  "bazzite", "nobara", "manjaro", "mint", "pop-os", "cachyos", "nobody", "wine",
  "proton", "desktop", "laptop", "computer", "pc", "workstation", "main", "dev", "live", "ptu",
]);

// Names that must survive bare-word replacement, e.g. the signed-in RSI handle
// when it equals the OS account name (very common). Replacing it would rewrite
// the player's own handle in kill/login lines and break attribution.
let protectedNames = new Set();

function setProtectedNames(names) {
  const next = new Set();
  for (const n of Array.isArray(names) ? names : [names]) {
    const v = String(n == null ? "" : n).trim().toLowerCase();
    if (v) next.add(v);
  }
  protectedNames = next;
}

function isProtectedWord(value, extra) {
  const v = String(value || "").trim().toLowerCase();
  if (!v || v.length < MIN_TOKEN_LEN) return true;
  if (SKIP_HOSTS.has(v) || COMMON_WORDS.has(v) || protectedNames.has(v)) return true;
  if (extra && extra.has(v)) return true;
  return false;
}

function escapeRe(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function firstNonEmpty(...values) {
  for (const value of values) {
    const s = String(value == null ? "" : value).trim();
    if (s) return s;
  }
  return "";
}

function readOsIdentity() {
  let username = "";
  let homedir = "";
  let hostname = "";
  try { username = os.userInfo().username || ""; } catch { /* ignore */ }
  try { homedir = os.homedir() || ""; } catch { /* ignore */ }
  try { hostname = os.hostname() || ""; } catch { /* ignore */ }
  return { username, homedir, hostname };
}

function normalizeIdentity(overrides) {
  const explicit = overrides && typeof overrides === "object";
  const env = explicit && Object.prototype.hasOwnProperty.call(overrides, "env")
    ? (overrides.env || {})
    : (explicit ? {} : (process.env || {}));
  const live = explicit
    ? {
      username: overrides.username != null ? overrides.username : "",
      homedir: overrides.homedir != null ? overrides.homedir : "",
      hostname: overrides.hostname != null ? overrides.hostname : "",
    }
    : readOsIdentity();
  const keep = new Set();
  const rawKeep = explicit && overrides.keep != null ? overrides.keep : [];
  for (const n of Array.isArray(rawKeep) ? rawKeep : [rawKeep]) {
    const v = String(n == null ? "" : n).trim().toLowerCase();
    if (v) keep.add(v);
  }
  return {
    username: firstNonEmpty(live.username, env.USERNAME, env.USER, env.LOGNAME),
    homedir: firstNonEmpty(live.homedir, env.USERPROFILE, env.HOME),
    hostname: firstNonEmpty(live.hostname, env.COMPUTERNAME, env.HOSTNAME),
    keep,
  };
}

function homePlaceholder(homedir, variant) {
  const raw = String(variant || homedir || "");
  if (/^[A-Za-z]:[\\/]/.test(raw) || /(?:^|[\\/])Users[\\/]/i.test(raw)) {
    const sep = raw.includes("/") && !raw.includes("\\") ? "/" : "\\";
    return `C:${sep}Users${sep}${USER_TOKEN}`;
  }
  if (raw.includes("\\") && !raw.includes("/")) return `\\home\\${USER_TOKEN}`;
  return `/home/${USER_TOKEN}`;
}

function replaceInsensitive(s, value, replacement) {
  const v = String(value || "").trim();
  if (v.length < MIN_TOKEN_LEN) return s;
  return s.replace(new RegExp(escapeRe(v), "gi"), replacement);
}

function replaceWord(s, value, replacement, keep) {
  const v = String(value || "").trim();
  if (isProtectedWord(v, keep)) return s;
  return s.replace(new RegExp(`(?<![A-Za-z0-9])${escapeRe(v)}(?![A-Za-z0-9_])`, "gi"), replacement);
}

function pathVariants(value) {
  const raw = String(value || "").trim().replace(/[\\/]+$/, "");
  if (!raw) return [];
  const out = [raw];
  if (raw.includes("\\")) out.push(raw.replace(/\\/g, "/"));
  if (raw.includes("/")) out.push(raw.replace(/\//g, "\\"));
  return Array.from(new Set(out)).sort((a, b) => b.length - a.length);
}

function replaceHomeDir(s, homedir) {
  let next = s;
  for (const variant of pathVariants(homedir)) {
    next = replaceInsensitive(next, variant, homePlaceholder(homedir, variant));
  }
  return next;
}

function redactGenericPaths(line) {
  let s = String(line ?? "");

  // Windows + Wine drive-letter profiles: [path]<name>, \\?\[path]<name>
  s = s.replace(
    /((?:\\\\\?\\)?[A-Za-z]:[\\/]+)Users([\\/]+)([^\\/:*?"<>|\r\n]+)/gi,
    (_, root, sep) => `${root}Users${sep}${USER_TOKEN}`,
  );

  // WSL mount of a Windows profile: /mnt/c/Users/<name>
  s = s.replace(
    /(\/mnt\/[a-z]\/)Users(\/)([^/\s"'`]+)/gi,
    (_, root, sep) => `${root}Users${sep}${USER_TOKEN}`,
  );

  // Linux home: /home/<name>
  s = s.replace(
    /(^|[^A-Za-z0-9_])\/home\/([^/\\\s"'`:]+)(?=\/|$|[\s"'`])/g,
    (m, pre) => `${pre}/home/${USER_TOKEN}`,
  );

  // Wine/Proton prefixes: .../drive_c/users/<name> and ...\drive_c\users\<name>
  s = s.replace(
    /(drive_c[\\/]+users[\\/]+)([^\\/\s:*?"<>|]+)(?=[\\/]|$)/gi,
    (_, pre) => `${pre}${USER_TOKEN}`,
  );

  // Wine Z: mapping of a Linux home: [path]<name>
  s = s.replace(
    /([A-Za-z]:[\\/]+)home([\\/]+)([^\\/\s:*?"<>|]+)(?=[\\/]|$)/gi,
    (_, root, sep) => `${root}home${sep}${USER_TOKEN}`,
  );

  return s;
}

function redactEnvTokens(line) {
  let s = String(line ?? "");
  s = s.replace(/%USERNAME%/gi, USER_TOKEN);
  s = s.replace(/%USERPROFILE%/gi, `C:\\Users\\${USER_TOKEN}`);
  s = s.replace(/%HOMEPATH%/gi, `\\Users\\${USER_TOKEN}`);
  s = s.replace(/%COMPUTERNAME%/gi, HOST_TOKEN);
  return s;
}

function redactIdentity(line, identity) {
  const id = normalizeIdentity(identity);
  let s = String(line ?? "");
  s = replaceHomeDir(s, id.homedir);
  s = redactGenericPaths(s);
  s = redactEnvTokens(s);
  const host = String(id.hostname || "");
  if (host) {
    s = replaceWord(s, host, HOST_TOKEN, id.keep);
    const shortHost = host.split(".")[0];
    if (shortHost && shortHost !== host) s = replaceWord(s, shortHost, HOST_TOKEN, id.keep);
  }
  s = replaceWord(s, id.username, USER_TOKEN, id.keep);
  return s;
}

function redactOutboundText(text, identity) {
  return redactIdentity(String(text ?? ""), identity);
}

module.exports = {
  USER_TOKEN,
  HOST_TOKEN,
  COMMON_WORDS,
  setProtectedNames,
  normalizeIdentity,
  redactIdentity,
  redactOutboundText,
  redactGenericPaths,
};
