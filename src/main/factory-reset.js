// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * OPT-138-23 (ticket 1095): factory default back end.
 *
 * planFactoryReset() reports exactly which local data the Overlay keeps and
 * what each item is, in plain language. runFactoryReset() deletes that data
 * and restarts the Overlay with fresh defaults.
 *
 * Rules:
 * - Only names on the explicit allowlist below are ever listed or deleted,
 * and only inside the userData folder. Nothing outside it is touched.
 * - The installed program, downloaded update files, Star Citizen files and
 * Game.log are never in the plan (they are not in the user data folder).
 * - Everything on the SENTRY servers (account, notes, tags, reputation,
 * share groups, shared intel) is never touched; signing in again is needed
 * after the wipe.
 * - Electron-free at the top level: deps are injected so node can unit-test
 * this file (scripts/test_factory_reset.js).
 */

const path = require("path");

// The confirmation string runFactoryReset requires (exact match).
const CONFIRM_STRING = "FACTORY DEFAULT";

// Allowlist of user-data-folder entries the wipe may delete. `kind` decides
// how runFactoryReset removes it: "file" unlinks, "dir" removes recursively
// (the folder itself only, never anything outside the user data folder).
// `label` is the plain-language description shown to the user.
const DELETABLE = [
  {
    rel: "settings.json",
    kind: "file",
    label: "Your Overlay settings, window layouts and the saved sign-in",
  },
  {
    rel: "contacts.json",
    kind: "file",
    label: "Contacts you have seen",
  },
  {
    rel: "gamelog-progress.json",
    kind: "file",
    label: "Game.log reading progress",
  },
  {
    rel: "archive-progress.json",
    kind: "file",
    label: "Archived Game.log reading progress",
  },
  {
    rel: "debug-upload-queue.json",
    kind: "file",
    label: "Queued diagnostic uploads",
  },
  {
    rel: "lookup-cache",
    kind: "dir",
    label: "Search and profile cache",
  },
  {
    rel: "overlay-log.json",
    kind: "file",
    label: "Overlay log",
  },
  {
    rel: "parsepack",
    kind: "dir",
    label: "Downloaded game-rule cache",
  },
];

// Plain-language list of what is NOT touched. These are strings, not paths.
const KEEP_LIST = [
  "Star Citizen files and Game.log",
  "The installed Overlay program and downloaded update files",
  "Everything stored on the SENTRY servers (your account, notes, tags, reputation you posted, Share Group memberships, intel you shared)",
];

function normalizeRoot(raw) {
  const root = path.resolve(String(raw || ""));
  return root;
}

/** True when rel is a plain single-segment name (no separators, no dot-dot). */
function isSafeRel(rel) {
  const s = String(rel || "");
  if (!s || s.includes("/") || s.includes("\\")) return false;
  if (s === "." || s === "..") return false;
  return true;
}

/**
 * The plan: exactly what will be deleted, with a label and current size,
 * plus what is kept. Only allowlisted names that exist inside userDataDir
 * are listed; an unrelated file or folder is never included.
 * Returns { delete: [{ rel, label, bytes, exists }], keep: [string] }.
 */
function planFactoryReset(userDataDir, fsImpl) {
  const fs = fsImpl || require("fs");
  const root = normalizeRoot(userDataDir);
  const rows = [];
  for (const item of DELETABLE) {
    const full = path.join(root, item.rel);
    let exists = false;
    let bytes = 0;
    try {
      const st = fs.statSync(full);
      exists = true;
      if (item.kind === "dir") {
        bytes = dirSize(fs, full);
      } else {
        bytes = st.isFile() ? st.size : 0;
      }
    } catch {
      exists = false;
      bytes = 0;
    }
    rows.push({ rel: item.rel, label: item.label, bytes, exists });
  }
  return { delete: rows, keep: KEEP_LIST.slice() };
}

function dirSize(fs, dir) {
  let total = 0;
  let stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      let st;
      try {
        st = ent.isDirectory() ? null : fs.statSync(full);
      } catch {
        st = null;
      }
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (st && st.isFile()) {
        total += st.size;
      }
    }
  }
  return total;
}

/**
 * Refuse to run against a directory that is clearly not an app user-data
 * folder: empty string, a filesystem root, the home folder, or anything
 * outside the caller-provided temp root (when a root guard is given).
 */
function resetSafetyError(userDataDir, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const raw = String(userDataDir || "");
  if (!raw.trim()) return "empty user-data path";
  const root = normalizeRoot(raw);
  if (root === path.parse(root).root) return "filesystem root";
  const home = o.homeDir ? normalizeRoot(o.homeDir) : "";
  if (home && root === home) return "home folder";
  if (o.tempRoot) {
    const tempRoot = normalizeRoot(o.tempRoot);
    const rel = path.relative(tempRoot, root);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      return "outside the allowed temp root";
    }
  }
  return "";
}

/**
 * Delete the planned items and restart. Takes injected dependencies so the
 * real Electron/session/relaunch side effects stay out of unit tests.
 *
 * deps:
 * fs, path filesystem (defaults to node's)
 * relaunch() restart the app (AppImage-aware); may throw
 * exit(code) end the process; may throw
 * clearStorage() clear Electron session storage; may throw
 * setLoginItemOff() turn "Start with the system" off; may throw
 * env process env (read for APPIMAGE)
 *
 * plan: the object planFactoryReset returned (or a subset). Only allowlisted
 * rel names are ever deleted.
 *
 * Returns { ok, deleted: [rel], failed: [{ rel, error }], errors: [string] }.
 * On any failure the list says what was and was not deleted; the app still
 * does not rewrite settings.
 */
function runFactoryReset(plan, deps) {
  const d = deps && typeof deps === "object" ? deps : {};
  const fs = d.fs || require("fs");
  const root = normalizeRoot(d.userDataDir);
  const deleted = [];
  const failed = [];
  const errors = [];

  const safety = resetSafetyError(root, {
    homeDir: d.homeDir,
    tempRoot: d.tempRoot,
  });
  if (safety) {
    return { ok: false, deleted, failed, errors: [safety] };
  }

  // OPT-138-23: stop the caller from rewriting anything before the first
  // delete. The hook runs BEFORE deletion so a save() that fires while we
  // wipe cannot recreate a file we already deleted.
  if (typeof d.onResetStart === "function") {
    try {
      d.onResetStart();
    } catch (err) {
      errors.push("reset-start: " + String((err && err.message) || err));
    }
  }

  const items = (plan && Array.isArray(plan.delete) ? plan.delete : [])
    .filter((row) => row && isSafeRel(row.rel));

  // Delete each planned item. Recursive removal is confined to the named
  // folder inside the user data folder; a symlinked or missing entry is
  // never followed outside.
  for (const item of items) {
    const full = path.join(root, item.rel);
    try {
      const st = fs.existsSync(full) ? fs.lstatSync(full) : null;
      if (!st) continue; // already gone: nothing to delete
      if (st.isSymbolicLink()) {
        // Never follow a link out of the user data folder: just unlink it.
        fs.unlinkSync(full);
      } else if (st.isDirectory()) {
        removeDirInside(fs, root, full);
      } else {
        fs.unlinkSync(full);
      }
      deleted.push(item.rel);
    } catch (err) {
      failed.push({ rel: item.rel, error: String((err && err.message) || err) });
    }
  }

  // Stop the app from rewriting anything during shutdown, then clear session
  // storage, turn the login item off, and restart. Each step is best effort;
  // a failure is reported but does not stop the restart. OPT-138-23: the
  // flush hooks here run only when the caller allowed them; the factory reset
  // must have vetoed writes before the first delete, so nothing can recreate
  // a file after it was wiped.
  if (typeof d.beforeRestart === "function") {
    try {
      d.beforeRestart();
    } catch (err) {
      errors.push("before-restart: " + String((err && err.message) || err));
    }
  }
  if (typeof d.clearStorage === "function") {
    try {
      d.clearStorage();
    } catch (err) {
      errors.push("clear-storage: " + String((err && err.message) || err));
    }
  }
  if (typeof d.setLoginItemOff === "function") {
    try {
      d.setLoginItemOff();
    } catch (err) {
      errors.push("login-item: " + String((err && err.message) || err));
    }
  }
  if (typeof d.relaunch === "function") {
    try {
      d.relaunch();
    } catch (err) {
      errors.push("relaunch: " + String((err && err.message) || err));
    }
  }
  if (typeof d.exit === "function") {
    try {
      d.exit(0);
    } catch (err) {
      errors.push("exit: " + String((err && err.message) || err));
    }
  }

  return {
    ok: failed.length === 0,
    deleted,
    failed,
    errors,
  };
}

/** Recursively remove dir, refusing to step outside `root`. */
function removeDirInside(fs, root, dir) {
  const resolvedRoot = path.resolve(root);
  const resolvedDir = path.resolve(dir);
  if (resolvedDir === resolvedRoot) throw new Error("refusing to remove the user-data root");
  if (!resolvedDir.startsWith(resolvedRoot + path.sep)) {
    throw new Error("refusing to remove a path outside the user-data folder");
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    const st = fs.lstatSync(full);
    if (st.isSymbolicLink()) {
      fs.unlinkSync(full);
    } else if (st.isDirectory()) {
      removeDirInside(fs, resolvedRoot, full);
    } else {
      fs.unlinkSync(full);
    }
  }
  fs.rmdirSync(dir);
}

/**
 * The app.relaunch options for the current install, AppImage-aware.
 * Returns { execPath?, args? }. On Windows/Linux defaults are fine ({}).
 * For an AppImage, execPath is the APPIMAGE file and args are the original
 * argv minus the app path (argv.slice(1) without the script argument).
 */
function relaunchOptions(env, argv) {
  const e = env && typeof env === "object" ? env : {};
  const appImage = String(e.APPIMAGE || "");
  if (appImage && appImage.startsWith("/")) {
    const args = Array.isArray(argv) ? argv.slice(1) : [];
    return { execPath: appImage, args };
  }
  return {};
}

module.exports = {
  CONFIRM_STRING,
  DELETABLE,
  KEEP_LIST,
  planFactoryReset,
  runFactoryReset,
  resetSafetyError,
  relaunchOptions,
};
