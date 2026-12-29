// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const { app, BrowserWindow } = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const path = require("path");
const { spawn } = require("child_process");
const { pipeline } = require("stream/promises");
const {
  cmpVersion,
  sidecarPath,
  readSidecar,
  writeSidecar,
  buildApplyScript,
  updateApplySupported,
  detectInstallType,
  updateModeFor,
  isSha256,
  isValidApplyPayload,
  selectUpdatePayload,
  appImageUpdateTarget,
  appImageNoticePayload,
  getUpdateChannel,
  needsDowngradePrompt,
  pickLatestRelease,
  githubReleasePayload,
  githubPayloadDigest,
  githubPackageManagerVerified,
  cmpChannelVersion,
  releasesListUrl,
  ALLOWED_HOSTS,
  GITHUB_REPO,
} = require("./updater-lib");

const MANIFEST_URL = "https://sentry.wildknightsquadron.com/downloads/overlay-latest.json";
const CHECK_MS = 15 * 60 * 1000;
// : cap on redirect hops so a redirect loop fails fast instead of
// recursing forever.
const MAX_REDIRECTS = 5;

function currentVersion() {
  return app.getVersion();
}

// GitHub API + release asset fetch (). Redirects are followed only
// when the target stays on the allowlist, over HTTPS, and within the hop
// limit; anything else is refused. : release-assets.githubusercontent.com
// (the GitHub release asset redirect target) is on the allowlist, and the
// hop cap turns a redirect loop into a bounded failure.
function fetchGithub(url) {
  return new Promise((resolve, reject) => {
    // correction: step() returns a Promise that resolves to the
    // final body (or rejects). The redirect path AWAITS the recursive call,
    // so an allowed redirect is actually followed and a loop ends with the
    // hop-cap error instead of a TypeError or a premature undefined resolve.
    const step = (u, hops) => {
      if (hops > MAX_REDIRECTS) {
        return Promise.reject(new Error("too many redirects"));
      }
      return new Promise((res2, rej2) => {
        const req = https.get(u, { headers: { "User-Agent": "sentry-overlay-updater/0.1" } }, (res) => {
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            let next;
            try { next = new URL(res.headers.location, u).toString(); }
            catch { rej2(new Error("bad redirect")); return; }
            if (!allowedGithubUrl(next)) { rej2(new Error("redirect host not allowed")); return; }
            step(next, hops + 1).then(res2, rej2);
            return;
          }
          if (res.statusCode !== 200) {
            res.resume();
            rej2(new Error(`HTTP ${res.statusCode}`));
            return;
          }
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            try { res2(JSON.parse(text)); }
            catch { res2(text); }
          });
        });
        req.on("error", rej2);
        req.setTimeout(20000, () => { req.destroy(new Error("timeout")); });
      });
    };
    if (!allowedGithubUrl(url)) { reject(new Error("host not allowed")); return; }
    step(url, 0).then(resolve, reject);
  });
}

function allowedGithubUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && ALLOWED_HOSTS.includes(parsed.hostname);
  } catch {
    return false;
  }
}

// pickLatestRelease in updater-lib is synchronous and takes a fetcher; the
// updater fetches over the network, so await the promise here. Reuse the lib
// helpers so the selection rules stay in one place.
const {
  isPrerelease: libIsPrerelease,
  cmpChannelVersion: libCmpChannelVersion,
  findTargetedRelease,
  RELEASE_CHOICES_CACHE_MS,
} = require("./updater-lib");

// : the release list the update:select-release gate uses is cached
// briefly, so the check-then-select pair cannot be gamed by selecting a tag
// between two fetches. Same repo+installType key as the picker cache.
const TARGET_LIST_CACHE_MS = 60 * 1000;
const targetListCaches = new Map();

async function pickLatestReleaseAsync(channel, fetcher, repo) {
  const releases = await fetcher(`https://api.github.com/repos/${repo || GITHUB_REPO}/releases`);
  const list = Array.isArray(releases) ? releases : [];
  if (!list.length) return null;
  const usable = list.filter((r) => r && r.tag_name);
  if (!usable.length) return null;
  if (channel === "testing") {
    return usable.reduce((best, r) => (libCmpChannelVersion(r.tag_name, best.tag_name) > 0 ? r : best), usable[0]);
  }
  const stable = usable.filter((r) => !libIsPrerelease(r));
  if (!stable.length) return null;
  return stable.reduce((best, r) => (libCmpChannelVersion(r.tag_name, best.tag_name) > 0 ? r : best), stable[0]);
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "sentry-overlay-updater/0.1" } }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        getJson(res.headers.location).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`manifest HTTP ${res.statusCode}`));
        return;
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
        catch (err) { reject(err); }
      });
    });
    req.on("error", reject);
    req.setTimeout(20000, () => { req.destroy(new Error("timeout")); });
  });
}

function downloadAndHash(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    // correction: step() returns a Promise that resolves to the
    // final digest (or rejects). The redirect path AWAITS the recursive
    // call, so an allowed redirect is actually followed and a loop ends
    // with the hop-cap error instead of a TypeError or a premature
    // undefined resolve.
    const step = (u, hops) => {
      if (hops > MAX_REDIRECTS) {
        return Promise.reject(new Error("too many redirects"));
      }
      return new Promise((res2, rej2) => {
        const file = fs.createWriteStream(dest);
        const hash = crypto.createHash("sha256");
        const req = https.get(u, { headers: { "User-Agent": "sentry-overlay-updater/0.1" } }, (res) => {
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            // : close the partial file and drop it BEFORE
            // following the redirect, so the next step's WriteStream never
            // races a pending unlink on the same path.
            res.resume();
            new Promise((done) => file.close(() => done()))
              .then(() => new Promise((done) => fs.unlink(dest, () => done())))
              .then(() => {
                let next;
                try { next = new URL(res.headers.location, u).toString(); }
                catch { rej2(new Error("bad redirect")); return; }
                if (!allowedGithubUrl(next)) { rej2(new Error("redirect host not allowed")); return; }
                step(next, hops + 1).then(res2, rej2);
              })
              .catch(rej2);
            return;
          }
          if (res.statusCode !== 200) {
            file.close();
            fs.unlink(dest, () => {});
            res.resume();
            rej2(new Error(`download HTTP ${res.statusCode}`));
            return;
          }
          const total = Number(res.headers["content-length"] || 0);
          let got = 0;
          res.on("data", (chunk) => {
            hash.update(chunk);
            got += chunk.length;
            if (onProgress && total) onProgress(got / total);
          });
          pipeline(res, file).then(() => res2(hash.digest("hex"))).catch(rej2);
        });
        req.on("error", rej2);
        req.setTimeout(120000, () => { req.destroy(new Error("timeout")); });
      });
    };
    if (!allowedGithubUrl(url)) { reject(new Error("host not allowed")); return; }
    step(url, 0).then(resolve, reject);
  });
}

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(file);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function currentInstallType() {
  return detectInstallType();
}

class OverlayUpdater {
  constructor() {
    const installType = currentInstallType();
    this.state = {
      current: "",
      checking: false,
      downloading: false,
      verifying: false,
      available: null,
      downloaded: false,
      error: "",
      progress: 0,
      installType,
      updateMode: updateModeFor(installType),
      applySupported: updateApplySupported(),
    };
    this.timer = null;
    this.pendingZip = null;
    this.pendingFile = null;
    this.shouldAutoApply = null;
    this.getSettings = null;
    this.downgradeAccepted = "";
    this.fetchGithub = fetchGithub;
    this.getJson = getJson;
    this.applying = false;
    this.lastProgressAt = 0;
    this.injectedDigest = null;
    this.onBroadcast = null;
    // DEV-NEXT-DBG-1: optional local debug hook (main sets it; only writes to
    // the local overlay log while localDebugLogging is on). Never uploads.
    this.onDebug = null;
    this.getVersion = currentVersion;
    this.appImageTarget = appImageUpdateTarget;
    // : hook so the gate can test the target tag against the
    // fetched release list (stubbed in tests; production uses the fetch).
    this.listTargetReleases = async (tag) => {
      const releases = await this.fetchGithub(releasesListUrl(GITHUB_REPO));
      return Array.isArray(releases) ? releases : [];
    };
    this.state.current = String((typeof this.getVersion === "function" ? this.getVersion() : currentVersion()) || "");
  }

  broadcast() {
    if (typeof this.onBroadcast === "function") {
      try { this.onBroadcast(this.state); } catch { /* test hook */ }
      return;
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("update:state", this.state);
    }
  }

  // DEV-NEXT-DBG-1: local debug detail for updater decisions. The hook is set
  // by main and gated on localDebugLogging; without it this is a no-op.
  debug(message) {
    if (typeof this.onDebug === "function") {
      try { this.onDebug(String(message)); } catch { /* test hook */ }
    }
  }

  start() {
    setTimeout(() => { this.check().catch(() => {}); }, 4000);
    this.timer = setInterval(() => { this.check().catch(() => {}); }, CHECK_MS);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
 * True when settings carry a valid updateTarget and the targeted release
 * is offered by GitHub right now (version-shaped tag, package for this
 * install type, allowlisted SHA256SUMS). The fetch result is cached for
 * TARGET_LIST_CACHE_MS. Any failure (unreachable GitHub, tag not in the
 * list) falls back to the normal channel behavior; the stored target is
 * never silently dropped here - clearing happens in the select handler.
 */
  async resolveTarget(installType, now) {
    const cfg = typeof this.getSettings === "function" ? this.getSettings() : null;
    const raw = cfg && cfg.updateTarget;
    const tag = raw && typeof raw === "object" ? String(raw.tag || "").trim() : "";
    if (!tag) return null;
    const key = String(installType || "");
    const at = Number.isFinite(now) ? now : Date.now();
    let entry = targetListCaches.get(key) || null;
    if (!entry || at - entry.fetchedAt > TARGET_LIST_CACHE_MS) {
      let releases = [];
      try {
        releases = await this.listTargetReleases(tag);
      } catch {
        releases = [];
      }
      entry = { releases: Array.isArray(releases) ? releases : [], fetchedAt: at };
      targetListCaches.set(key, entry);
    }
    const release = findTargetedRelease(entry.releases, tag, installType, ALLOWED_HOSTS);
    return release;
  }

  refreshInstallType() {
    const installType = typeof this.detectInstall === "function" ? this.detectInstall() : currentInstallType();
    this.state.installType = installType;
    this.state.updateMode = updateModeFor(installType);
    this.state.applySupported = updateApplySupported(undefined, installType);
    return installType;
  }

  async check() {
    if (this.state.checking || this.state.downloading || this.state.verifying) {
      return this.state;
    }
    this.state.checking = true;
    this.state.error = "";
    this.broadcast();
    this.debug("update check started");
    try {
      const installType = this.refreshInstallType();
      const channel = getUpdateChannel(this.getSettings ? this.getSettings() : null);
      let payload = null;
      let usedGithub = false;
      let githubUnreachable = false;

      if (channel === "stable" || channel === "testing") {
        try {
          // : with a release target set and offered by GitHub, the
          // offered update is exactly that release (even when older: that is
          // a downgrade, offered through the existing confirmation and never
          // auto-applied). Checksum verification stays mandatory below.
          const targetRelease = await this.resolveTarget(installType);
          const release = targetRelease || (await pickLatestReleaseAsync(channel, this.fetchGithub, GITHUB_REPO));
          if (release) {
            payload = githubReleasePayload(release, installType, ALLOWED_HOSTS);
            usedGithub = Boolean(payload);
            if (usedGithub) {
              // SHA-256 is required for every GitHub-sourced payload, in
              // every mode (Joe's scope, reply 3029). A bad checksum refuses
              // the offer; only unreachable GitHub falls back to the website
              // manifest, never a failing verification.
              if (payload.mode === "package-manager") {
                if (!githubPackageManagerVerified(payload, ALLOWED_HOSTS)) {
                  throw new Error("checksum verification failed");
                }
              } else if (payload.url) {
                const verified = await githubPayloadDigest(payload, this.fetchGithub, ALLOWED_HOSTS);
                if (!verified) throw new Error("checksum verification failed");
                payload.sha256 = verified;
              } else {
                // No allowlisted asset and no package-manager handoff: there
                // is nothing verifiable to offer from this release.
                throw new Error("checksum verification failed");
              }
            }
          }
        } catch (err) {
          if (err && /checksum verification failed/.test(String(err.message || ""))) throw err;
          githubUnreachable = true; /* fall through to the website manifest */
        }
      }

      // Fallback (and the default channel): the public website manifest.
      if (!payload && githubUnreachable) {
        const manifest = await this.getJson(MANIFEST_URL);
        payload = selectUpdatePayload(manifest, installType);
      }

      // Channel switch (Testing -> Stable): the latest stable may be lower
      // than the installed test build. Never downgrade silently; offer it as
      // an explicit prompt in the renderer. Once the user accepts, the
      // confirmed version still runs the normal verified path (target check,
      // digest verification, download) but is never auto-applied.
      const installed = typeof this.getVersion === "function" ? String(this.getVersion() || "") : String(currentVersion() || "");
      // Applies to GitHub payloads and to the website-manifest fallback alike.
      if (payload && needsDowngradePrompt(installed, payload.version)) {
        payload.downgrade = true;
        payload.downgradeAccepted = this.downgradeAccepted === String(payload.version);
        const pinnedNote = payload.downgrade
          && typeof this.getSettings === "function"
          && this.getSettings()
          && this.getSettings().updateTarget;
        payload.notice = pinnedNote
          ? `Your selected release is ${payload.version}, lower than the installed build. Confirm the downgrade to install it.`
          : payload.downgradeAccepted
            ? `Downgrade to ${payload.version} confirmed. Install it only after confirming again when ready.`
            : `Version ${payload.version} is the latest of the selected channel and is lower than your installed build. Confirm the downgrade to install it.`;
        if (!payload.downgradeAccepted) {
          this.debug(`version ${payload.version} is lower than the installed build: offered for confirmation, never auto-applied`);
          this.state.available = payload;
          this.state.updateMode = payload.mode;
          this.state.applySupported = false;
          this.state.downloaded = false;
          this.pendingZip = null;
          this.pendingFile = null;
          this.state.checking = false;
          this.broadcast();
          return this.state;
        }
        // Accepted: fall through to the normal verified path below so the
        // confirmed version is downloaded and checked. The version is lower
        // than the installed build, so the upgrade offer gate skips it and
        // apply() refuses auto-apply for downgrade payloads.
      }

      if (payload.mode === "apply" && payload.kind === "appimage") {
        const target = this.appImageTarget(process.env);
        if (!target.ok) payload = appImageNoticePayload(payload, target.reason);
      }
      const version = String(payload.version || "");
      if (!version) {
        throw new Error("invalid update manifest");
      }
      if (payload.mode === "apply" && !isValidApplyPayload(payload)) {
        throw new Error("invalid update manifest");
      }
      // A confirmed downgrade is offered even though its version is lower
      // than the installed build, so it skips the upgrade offer gate below.
      if (payload.downgrade || cmpChannelVersion(version, installed) > 0) {
        this.debug(`update ${version} offered (mode ${payload.mode}${payload.downgrade ? ", downgrade" : ""})`);
        this.state.available = payload;
        this.state.updateMode = payload.mode;
        this.state.applySupported = payload.mode === "apply";
        if (payload.mode !== "apply") {
          this.state.downloaded = false;
          this.pendingZip = null;
          this.pendingFile = null;
        } else {
          const pending = this.pendingFile || this.pendingZip;
          const samePayload = pending && pending.includes(version) && this.state.downloaded;
          if (!samePayload) {
            this.download().catch((err) => {
              this.state.downloading = false;
              this.state.verifying = false;
              this.state.error = err.message || "download failed";
              if (payload.kind === "appimage" && err && /^(EACCES|EPERM|EROFS|ENOSPC)$/.test(err.code || "")) {
                this.state.available = appImageNoticePayload(payload, err.message);
                this.state.updateMode = "download";
                this.state.applySupported = false;
              }
              this.broadcast();
            });
          }
        }
      } else {
        this.debug("check finished: no update offered");
        this.state.available = null;
        this.state.downloaded = false;
        this.pendingZip = null;
        this.pendingFile = null;
      }
    } catch (err) {
      this.state.error = err.message || "update check failed";
      this.debug(`check failed: ${this.state.error}`);
    }
    this.state.checking = false;
    this.broadcast();
    return this.state;
  }

  async acceptDowngrade() {
    const avail = this.state.available;
    if (!avail || !avail.downgrade) return false;
    if (avail.downgradeAccepted) return true;
    // Remember the explicit confirmation so the next check keeps offering
    // this version as an installable (never auto-applied) downgrade.
    this.downgradeAccepted = String(avail.version || "");
    await this.check();
    return true;
  }

  downloadDest(avail) {
    if (typeof this.destOverride === "function") {
      const dest = this.destOverride(avail);
      if (dest) return dest;
    }
    const kind = avail && avail.kind;
    if (kind === "appimage") {
      const appImage = process.env.APPIMAGE;
      if (!appImage) throw new Error("APPIMAGE path is missing");
      return path.join(path.dirname(appImage), `.sentry-overlay-${avail.version}.AppImage.partial`);
    }
    const dir = path.join(app.getPath("userData"), "updates");
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `sentry-overlay-${avail.version}.zip`);
  }

  async download() {
    const avail = this.state.available;
    if (!avail) return;
    if (this.state.downloading || this.state.verifying) return;
    if (avail.mode !== "apply") return;
    if (this.state.downloaded && this.pendingFile && this.pendingFile.includes(avail.version)) return;
    this.state.downloading = true;
    this.state.verifying = false;
    this.state.downloaded = false;
    const dest = this.downloadDest(avail);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    this.state.progress = 0;
    this.lastProgressAt = 0;
    this.broadcast();

    let digest = "";
    const injected = typeof this.injectedDigest === "function" ? this.injectedDigest(avail, dest) : null;
    if (injected) {
      digest = injected.digest;
      this.state.progress = 1;
    } else {
      const existingOk = fs.existsSync(dest)
        && readSidecar(dest) === avail.sha256
        && fs.statSync(dest).size > 1024 * 1024;
      if (existingOk) {
        digest = avail.sha256;
        this.state.progress = 1;
      } else {
        digest = await downloadAndHash(avail.url, dest, (p) => {
          this.state.progress = p;
          const now = Date.now();
          if (now - this.lastProgressAt >= 250 || p >= 0.99) {
            this.lastProgressAt = now;
            this.broadcast();
          }
        });
      }
    }
    this.state.downloading = false;
    this.state.verifying = false;
    this.state.progress = 1;
    if (digest !== avail.sha256) {
      try { fs.unlinkSync(dest); } catch { /* ignore */ }
      try { fs.unlinkSync(sidecarPath(dest)); } catch { /* ignore */ }
      throw new Error("update hash mismatch");
    }
    writeSidecar(dest, digest);
    this.pendingFile = dest;
    this.pendingZip = avail.kind === "zip" ? dest : this.pendingZip;
    this.state.downloaded = true;
    this.debug(`download ${avail.version} verified`);
    this.broadcast();
    // A confirmed downgrade is never auto-applied, whatever the
    // autoApplyUpdates setting says (Joe's scope, reply 3029).
    const autoApply = !avail.downgrade && typeof this.shouldAutoApply === "function" && this.shouldAutoApply();
    this.debug(autoApply
      ? `auto-apply decision: apply ${avail.version} now`
      : (avail.downgrade
        ? "auto-apply decision: downgrade waits for an explicit install"
        : "auto-apply decision: wait for the user"));
    if (autoApply) {
      this.apply().catch((err) => {
        this.state.error = err.message || "auto-update failed";
        this.broadcast();
      });
    }
  }

  async applyAppImage() {
    const target = this.appImageTarget(process.env);
    if (!target.ok) throw new Error(target.reason);
    const appImage = target.appImage;
    const pending = this.pendingFile;
    const avail = this.state.available;
    if (!pending || !fs.existsSync(pending) || !avail || avail.kind !== "appimage") {
      throw new Error("no update downloaded");
    }
    // Re-verify right before replacing the running AppImage.
    const digest = await hashFile(pending);
    if (digest !== String(avail.sha256 || "").toLowerCase()) {
      try { fs.unlinkSync(pending); } catch { /* ignore */ }
 try { fs.unlinkSync(sidecarPath(pending)); } catch { /* ignore */ }
      this.pendingFile = null;
      this.state.downloaded = false;
      throw new Error("update hash mismatch");
    }
    // pending lives in the same folder as $APPIMAGE, so rename() is atomic.
    fs.chmodSync(pending, 0o755);
    fs.renameSync(pending, appImage);
 try { fs.unlinkSync(sidecarPath(pending)); } catch { /* ignore */ }
    this.pendingFile = null;
    const env = { ...process.env };
    for (const key of ["APPIMAGE", "APPDIR", "ARGV0", "OWD"]) delete env[key];
    // Wait for this process to exit (single-instance lock) before relaunching.
    spawn("/bin/sh", [
      "-c",
      'while kill -0 "$1" 2>/dev/null; do sleep 0.5; done; exec "$2"',
      "sentry-overlay-relaunch",
      String(process.pid),
      appImage,
    ], {
      detached: true,
      stdio: "ignore",
      cwd: target.dir,
      env,
    }).unref();
    app.quit();
  }

  async apply() {
    if (this.applying) return;
    this.debug(`apply started: ${this.state.available ? this.state.available.version : "unknown version"}`);
    const installType = this.refreshInstallType();
    if (!this.state.downloaded || !this.pendingFile) {
      throw new Error("no update downloaded");
    }
    if (!updateApplySupported(undefined, installType)) {
      throw new Error("install-and-restart is not supported for this install type");
    }
    this.applying = true;
    this.state.error = "";
    this.broadcast();
    if (installType === "appimage") {
      try {
        await this.applyAppImage();
      } catch (err) {
        this.applying = false;
        this.state.error = (err && err.message) || "AppImage update failed";
        this.state.available = appImageNoticePayload(this.state.available, this.state.error);
        this.state.updateMode = "download";
        this.state.applySupported = false;
        this.broadcast();
        throw err;
      }
      return;
    }
    const exe = process.execPath;
    const appDir = path.dirname(exe);
    const updatesDir = path.join(app.getPath("userData"), "updates");
    fs.mkdirSync(updatesDir, { recursive: true });
    const extractDir = path.join(updatesDir, `extract-${Date.now()}`);
    const script = path.join(updatesDir, "apply.vbs");
    const exePath = path.join(appDir, "SENTRY Overlay.exe");
    const logPath = path.join(updatesDir, "apply.log");
    fs.writeFileSync(script, buildApplyScript(this.pendingFile, extractDir, appDir, exePath, logPath), "utf8");
    spawn("wscript.exe", ["//B", "//Nologo", script], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    }).unref();
    app.quit();
  }

  // (DEV-NEXT-UPD-2): "When an update is ready" was switched to
  // "Install automatically" while a ready update is already downloaded:
  // apply it now, with the same guards as the post-download auto-apply
  // (never a downgrade, apply must be supported). main.js calls this only
  // on the not-true -> true transition of autoApplyUpdates. Returns true
  // when the apply started.
  autoApplyReady() {
    if (this.applying) return false;
    if (!this.state.downloaded || !this.pendingFile) return false;
    if (this.state.available && this.state.available.downgrade) return false;
    if (this.state.applySupported === false) return false;
    if (typeof this.shouldAutoApply !== "function" || !this.shouldAutoApply()) return false;
    this.apply().catch((err) => {
      this.state.error = (err && err.message) || "auto-update failed";
      this.broadcast();
    });
    return true;
  }
}

module.exports = {
  OverlayUpdater,
  // correction: exported for the behavioral redirect tests
  // (fetchGithub and downloadAndHash were module-private before).
  fetchGithub,
  downloadAndHash,
  cmpVersion,
  currentVersion,
  getUpdateChannel,
  needsDowngradePrompt,
  updateApplySupported,
  detectInstallType,
  sidecarPath,
  readSidecar,
  writeSidecar,
  buildApplyScript,
};
