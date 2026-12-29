// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const fs = require("fs");
const {
  detectInstallType,
  normalizeInstallType,
  updateApplySupported,
  updateModeFor,
  packageManagerCommands,
} = require("./install-type");

// Update source allowlist (). The website host stays the default
// update source; the GitHub hosts cover the public releases repo API and the
// release asset redirects. HTTPS only, verified with SHA-256.
const ALLOWED_HOST = "sentry.wildknightsquadron.com";
const ALLOWED_HOSTS = Object.freeze([
  ALLOWED_HOST,
  "api.github.com",
  "github.com",
  "objects.githubusercontent.com",
  // : GitHub release assets redirect here; without it the asset
  // download (and the redirect-following sums fetch) failed with
  // "redirect host not allowed".
  "release-assets.githubusercontent.com",
]);
const OVERLAY_PAGE = "https://sentry.wildknightsquadron.com/overlay.html";
const WEBSITE_HOST = ALLOWED_HOST;
const GITHUB_REPO = "Wild-Knight-Squadron/SENTRY-Overlay";
const UPDATE_CHANNELS = Object.freeze(["stable", "testing"]);

function getUpdateChannel(settings) {
  const raw = settings && settings.updateChannel != null ? String(settings.updateChannel) : "";
  return UPDATE_CHANNELS.includes(raw) ? raw : "stable";
}

function letterRank(raw) {
  const s = String(raw || "").toLowerCase().replace(/[^a-z]/g, "");
  if (!s) return 0;
  if (s.length === 1) return s.charCodeAt(0) - 96;
  return 0;
}

function versionTokens(value) {
  // Release tags are "v0.1.137" while the installed version is "0.1.137".
  // A leading "v" must not count as a letter suffix, or a lower tagged
  // release compares as newer than the installed build.
  const raw = String(value || "0").toLowerCase().replace(/^\s*v(?=\d)/, "");
  const tokens = [];
  const re = /(\d+)|([a-z]+)/g;
  let m;
  while ((m = re.exec(raw))) {
    if (m[1]) tokens.push(parseInt(m[1], 10) || 0);
    else tokens.push(letterRank(m[2]));
  }
  return tokens.length ? tokens : [0];
}

/**
 * True when the version string carries a prerelease suffix (anything after
 * the third dot-separated numeric part, e.g. "0.1.137-rc2" or "1.2.3-a.1").
 */
function hasPrereleaseSuffix(value) {
  return /\d+\.\d+\.\d+[-+]/.test(String(value || ""));
}

function cmpVersion(a, b) {
  // Semver rule first: a prerelease ranks BELOW the matching numeric
  // release (0.1.137-rc2 < 0.1.137). Legacy letter suffixes (0.1.40a)
  // keep ranking above the plain release.
  const aPre = hasPrereleaseSuffix(a);
  const bPre = hasPrereleaseSuffix(b);
  if (aPre !== bPre) return aPre ? -1 : 1;
  const pa = versionTokens(a);
  const pb = versionTokens(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const left = pa[i] || 0;
    const right = pb[i] || 0;
    if (left > right) return 1;
    if (left < right) return -1;
  }
  return 0;
}

/**
 * Ordering for the Testing channel: highest semver across all releases.
 * Core numeric parts decide first; a prerelease only loses to the identical
 * core release (0.1.138-rc1 > 0.1.136, 0.1.137-rc2 < 0.1.137). Legacy
 * letter suffixes (0.1.40a) keep ranking above the plain release.
 */
function cmpChannelVersion(a, b) {
  const core = (v) => versionTokens(String(v || "").split(/[-+]/)[0]);
  const ca = core(a);
  const cb = core(b);
  const len = Math.max(ca.length, cb.length);
  for (let i = 0; i < len; i += 1) {
    const left = ca[i] || 0;
    const right = cb[i] || 0;
    if (left > right) return 1;
    if (left < right) return -1;
  }
  const aPre = hasPrereleaseSuffix(a);
  const bPre = hasPrereleaseSuffix(b);
  if (aPre && !bPre) return -1;
  if (!aPre && bPre) return 1;
  return cmpVersion(a, b);
}

function sidecarPath(zipPath) {
  return `${zipPath}.sha256`;
}

function readSidecar(zipPath) {
  try {
    return fs.readFileSync(sidecarPath(zipPath), "utf8").trim().toLowerCase();
  } catch {
    return "";
  }
}

function writeSidecar(zipPath, digest) {
  fs.writeFileSync(sidecarPath(zipPath), String(digest || "").toLowerCase(), "utf8");
}

function vbsQuote(value) {
  return String(value).replace(/"/g, '""');
}

function vbsLiteral(value) {
  return `"${vbsQuote(value)}"`;
}

/**
 * Windows apply helper. The previous script slept ~1.6s then robocopy + Run,
 * which races Electron still holding SENTRY Overlay.exe and swallows failures
 * via On Error Resume Next. Wait until the exe unlocks, retry the copy, verify
 * the payload landed, then relaunch with retries. Optional log under userData/updates.
 */
function buildApplyScript(zipPath, extractDir, appDir, exePath, logPath) {
  const zip = vbsQuote(zipPath);
  const extract = vbsQuote(extractDir);
  const app = vbsQuote(appDir);
  const exe = vbsQuote(exePath);
  const log = vbsQuote(logPath || "");
  const zipPs = String(zipPath || "").replace(/'/g, "''");
  const extractPs = String(extractDir || "").replace(/'/g, "''");
  return [
    "On Error Resume Next",
    "Dim sh, fso, logPath, payload, rc, attempt, copied, launched, ts, wmi, procs",
    'Set sh = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    `logPath = "${log}"`,
    "Sub LogLine(msg)",
    "  On Error Resume Next",
    "  If logPath = \"\" Then Exit Sub",
    "  Set ts = fso.OpenTextFile(logPath, 8, True)",
    '  If Err.Number = 0 Then ts.WriteLine Now & " " & msg',
    "  If Not ts Is Nothing Then ts.Close",
    "  Set ts = Nothing",
    "  Err.Clear",
    "End Sub",
    "Function OverlayStillRunning()",
    "  On Error Resume Next",
    "  OverlayStillRunning = False",
    '  Set wmi = GetObject("winmgmts:\\\\.\\root\\cimv2")',
    "  If wmi Is Nothing Then Exit Function",
    '  Set procs = wmi.ExecQuery("Select ProcessId from Win32_Process Where Name=""SENTRY Overlay.exe""")',
    "  If Err.Number <> 0 Then",
    "    Err.Clear",
    "    Exit Function",
    "  End If",
    "  If procs.Count > 0 Then OverlayStillRunning = True",
    "End Function",
    'LogLine "apply start; waiting for previous Overlay.exe to exit"',
    "WScript.Sleep 3500",
    "For attempt = 1 To 80",
    "  If OverlayStillRunning() = False Then",
    '    LogLine "process gone after wait attempt " & attempt',
    "    Exit For",
    "  End If",
    "  WScript.Sleep 500",
    "Next",
    `If fso.FolderExists("${extract}") Then fso.DeleteFolder "${extract}", True`,
    `fso.CreateFolder "${extract}"`,
    'LogLine "extracting zip"',
    `sh.Run "tar.exe -xf ""${zip}"" -C ""${extract}""", 0, True`,
    `If fso.FileExists("${extract}\\SENTRY Overlay.exe") = False Then`,
    `  sh.Run "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command Expand-Archive -LiteralPath '${zipPs}' -DestinationPath '${extractPs}' -Force", 0, True`,
    "End If",
    `payload = "${extract}"`,
    `If fso.FileExists(payload & "\\SENTRY Overlay.exe") = False Then`,
    "  If fso.FolderExists(payload) Then",
    "    Set folder = fso.GetFolder(payload)",
    "    For Each subf In folder.SubFolders",
    '      If fso.FileExists(subf.Path & "\\SENTRY Overlay.exe") Then payload = subf.Path',
    "    Next",
    "  End If",
    "End If",
    `If fso.FileExists(payload & "\\SENTRY Overlay.exe") = False Then`,
    '  LogLine "extract failed: payload exe missing"',
    "  WScript.Quit 1",
    "End If",
    "copied = False",
    "For attempt = 1 To 5",
    '  LogLine "copy attempt " & attempt & " from " & payload',
    `  rc = sh.Run("robocopy """ & payload & """ ""${app}"" /E /IS /IT /R:8 /W:2 /NFL /NDL /NJH /NJS /nc /ns /np", 0, True)`,
    "  If rc < 8 Then",
    "    copied = True",
    '    LogLine "robocopy ok rc=" & rc',
    "    Exit For",
    "  End If",
    '  LogLine "robocopy failed rc=" & rc',
    "  WScript.Sleep 1000",
    "Next",
    "If copied = False Then",
    `  sh.Run "cmd.exe /d /c xcopy /e /y /q """ & payload & "\\*"" ""${app}\\""", 0, True`,
    `  If fso.FileExists("${exe}") Then copied = True`,
    "End If",
    `If fso.FileExists("${exe}") = False Then`,
    '  LogLine "copy verify failed: exe missing"',
    "  WScript.Quit 2",
    "End If",
    `If fso.FileExists(payload & "\\SENTRY Overlay.exe") Then`,
    `  If fso.GetFile("${exe}").Size < 1024 Then`,
    '    LogLine "copy verify failed: dest exe too small"',
    "    WScript.Quit 3",
    "  End If",
    "End If",
    'LogLine "copy verified"',
    "launched = False",
    `sh.CurrentDirectory = "${app}"`,
    "For attempt = 1 To 8",
    "  Err.Clear",
    `  sh.Run """${exe}""", 1, False`,
    "  If Err.Number = 0 Then",
    "    launched = True",
    '    LogLine "relaunch ok attempt " & attempt',
    "    Exit For",
    "  End If",
    '  LogLine "relaunch failed attempt " & attempt & " err=" & Err.Number',
    "  WScript.Sleep 750",
    "Next",
    "If launched = False Then",
    `  sh.Run "cmd.exe /c start """" /d ""${app}"" ""${exe}""", 0, False`,
    '  LogLine "relaunch fallback via cmd start"',
    "End If",
    'LogLine "apply done"',
  ].join("\r\n");
}

function allowedUrl(url, hosts) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const allow = hosts || ALLOWED_HOSTS;
    return allow.includes(parsed.hostname);
  } catch {
    return false;
  }
}

function isSha256(value) {
  return /^[a-f0-9]{64}$/.test(String(value || "").toLowerCase());
}

function linuxSection(manifest) {
  return manifest && manifest.linux && typeof manifest.linux === "object" ? manifest.linux : {};
}

function assetFrom(entry, hosts) {
  if (!entry || typeof entry !== "object") return null;
  const url = String(entry.url || "");
  const sha256 = String(entry.sha256 || "").toLowerCase();
  if (!allowedUrl(url, hosts) || !isSha256(sha256)) return null;
  return { url, sha256 };
}

function formatUpdateNotice(spec) {
  const info = spec && typeof spec === "object" ? spec : {};
  const version = String(info.version || "");
  const mode = String(info.mode || "");
  const command = String(info.command || "");
  const altCommand = String(info.altCommand || "");
  if (mode === "package-manager") {
    const head = `Version ${version} is available. Update with your package manager:`;
    if (command && altCommand) return `${head} ${command} / ${altCommand}`;
    if (command) return `${head} ${command}`;
    return head;
  }
  if (mode === "download") {
    const link = info.downloadUrl || OVERLAY_PAGE;
    return `Version ${version} is available. Download: ${link}`;
  }
  return `Version ${version} is available.`;
}

function selectUpdatePayload(manifest, installType, opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const version = String((manifest && manifest.version) || "");
  const notes = (manifest && manifest.notes) || "";
  const type = normalizeInstallType(installType) || "tarball";
  const linux = linuxSection(manifest);
  const mode = updateModeFor(type);

  if (type === "windows") {
    return {
      version,
      url: String((manifest && manifest.url) || ""),
      sha256: String((manifest && manifest.sha256) || "").toLowerCase(),
      notes,
      mode: "apply",
      kind: "zip",
      notice: formatUpdateNotice({ version, mode: "apply" }),
    };
  }

  if (type === "appimage") {
    const asset = assetFrom(linux.appimage);
    if (asset) {
      return {
        version,
        url: asset.url,
        sha256: asset.sha256,
        notes,
        mode: "apply",
        kind: "appimage",
        notice: formatUpdateNotice({ version, mode: "apply" }),
      };
    }
    return {
      version,
      url: OVERLAY_PAGE,
      sha256: "",
      notes,
      mode: "download",
      kind: "appimage",
      downloadUrl: OVERLAY_PAGE,
      notice: `Version ${version} is available. Download the Linux AppImage from ${OVERLAY_PAGE}`,
    };
  }

  if (type === "deb" || type === "rpm" || type === "aur") {
    const cmds = packageManagerCommands(type, options);
    return {
      version,
      url: "",
      sha256: "",
      notes,
      mode: "package-manager",
      kind: type,
      command: cmds.command,
      altCommand: cmds.altCommand,
      notice: formatUpdateNotice({
        version,
        mode: "package-manager",
        command: cmds.command,
        altCommand: cmds.altCommand,
      }),
    };
  }

  const asset = assetFrom(linux.tarball);
  const downloadUrl = asset ? asset.url : OVERLAY_PAGE;
  return {
    version,
    url: asset ? asset.url : downloadUrl,
    sha256: asset ? asset.sha256 : "",
    notes,
    mode: "download",
    kind: "tarball",
    downloadUrl,
    notice: formatUpdateNotice({ version, mode: "download", downloadUrl }),
  };
}

function appImageUpdateTarget(env, fsImpl) {
  const e = env || process.env;
  const fsx = fsImpl || fs;
  const appImage = String((e && e.APPIMAGE) || "");
  if (!appImage || !appImage.startsWith("/")) return { ok: false, reason: "APPIMAGE path is missing" };
  let st;
  try {
    st = fsx.statSync(appImage);
  } catch {
    return { ok: false, reason: "AppImage file not found" };
  }
  if (!st.isFile()) return { ok: false, reason: "AppImage path is not a file" };
  const dir = appImage.slice(0, appImage.lastIndexOf("/")) || "/";
  try {
    fsx.accessSync(dir, fs.constants.W_OK);
    fsx.accessSync(appImage, fs.constants.W_OK);
  } catch {
    return { ok: false, reason: `AppImage folder is not writable (${dir})`, appImage, dir };
  }
  return { ok: true, appImage, dir };
}

// AppImage self-update needs a writable folder next to $APPIMAGE (download +
// atomic rename). When that is not possible, fall back to a download notice.
function appImageNoticePayload(payload, reason) {
  const base = payload && typeof payload === "object" ? payload : {};
  const version = String(base.version || "");
  return {
    version,
    url: OVERLAY_PAGE,
    sha256: "",
    notes: base.notes || "",
    mode: "download",
    kind: "appimage",
    downloadUrl: OVERLAY_PAGE,
    reason: reason || "",
    notice: `Version ${version} is available. Download the Linux AppImage from ${OVERLAY_PAGE}`
      + (reason ? ` (automatic update unavailable: ${reason})` : ""),
  };
}

function isValidApplyPayload(payload) {
  return Boolean(
    payload
    && payload.mode === "apply"
    && allowedUrl(payload.url)
    && isSha256(payload.sha256)
  );
}

/* ---- GitHub Releases channel helpers () ---- */

function fetchGithubReleases(fetcher, repo) {
  if (typeof fetcher !== "function") return [];
  try {
    const json = fetcher("https://api.github.com/repos/" + (repo || GITHUB_REPO) + "/releases");
    if (!json) return [];
    return Array.isArray(json) ? json : [];
  } catch {
    return [];
  }
}

function isPrerelease(entry) {
  return Boolean(entry && entry.prerelease === true);
}

/**
 * Pick the latest release for the given channel.
 * "stable" — latest non-prerelease (strict: a prerelease is never stable).
 * "testing" — highest semver across all releases, prereleases allowed.
 * Returns null when no matching release is found.
 */
function pickLatestRelease(channel, fetcher, repo) {
  const releases = fetchGithubReleases(fetcher, repo).filter((r) => r && r.tag_name);
  if (!releases.length) return null;
  if (channel === "testing") {
    return releases.reduce((best, r) => (cmpChannelVersion(r.tag_name, best.tag_name) > 0 ? r : best), releases[0]);
  }
  const stable = releases.filter((r) => !isPrerelease(r));
  if (!stable.length) return null;
  return stable.reduce((best, r) => (cmpVersion(r.tag_name, best.tag_name) > 0 ? r : best), stable[0]);
}

/**
 * True when the installed version is newer than the channel's latest: the
 * user switched Testing -> Stable and the offer is an explicit downgrade.
 * Uses the same channel ordering as the pickers (core numerics first, so
 * 0.1.138-rc1 > 0.1.136, but 0.1.137-rc2 < 0.1.137).
 */
function needsDowngradePrompt(installedVersion, latestVersion) {
  return cmpChannelVersion(String(installedVersion || ""), String(latestVersion || "")) > 0;
}

/**
 * URL of the release's SHA256SUMS file when one is attached and on the
 * allowlist. Empty string otherwise.
 */
function findSumsUrl(release, hosts) {
  if (!release || !Array.isArray(release.assets)) return "";
  for (const a of release.assets) {
    const name = String((a && a.name) || "");
    if (/sha256sums|sha256sum|checksums?/i.test(name) && allowedUrl(String(a.browser_download_url || ""), hosts)) {
      return String(a.browser_download_url || "");
    }
  }
  return "";
}

/**
 * Find the release asset whose name ends with one of the suffixes (first
 * suffix that matches wins), plus the URL of the release's SHA256SUMS file
 * when one is attached. Asset URLs must be on the allowlist.
 */
function findAssetBySuffix(release, suffixes, hosts) {
  if (!release || !Array.isArray(release.assets)) return null;
  const sumsUrl = findSumsUrl(release, hosts);
  for (const suf of suffixes) {
    for (const a of release.assets) {
      if (!a) continue;
      const url = String(a.browser_download_url || a.url || "");
      const name = String(a.name || "");
      if (!name.toLowerCase().endsWith(String(suf).toLowerCase())) continue;
      if (!allowedUrl(url, hosts)) continue;
      return {
        url,
        sha256: String(a.digest_sha256 || "").toLowerCase(),
        name,
        size: Number(a.size) || 0,
        sha256sumsUrl: sumsUrl,
      };
    }
  }
  return null;
}

/**
 * Build the update payload for a GitHub release and the current install type.
 * deb/rpm/aur hand off to the package manager (no file overwrite); AppImage,
 * Windows zip and tarballs keep the download/apply modes of the website path.
 * Every asset URL is allowlist-checked; a missing SHA-256 leaves the payload
 * unverified so the caller must refuse it unless SHA256SUMS verifies it.
 */
function githubReleasePayload(release, installType, hosts, opts) {
  if (!release || !release.tag_name) return null;
  const options = opts && typeof opts === "object" ? opts : {};
  const type = normalizeInstallType(installType) || "tarball";
  const version = String(release.tag_name);
  const notes = String(release.body || "").replace(/<[^>]*>/g, "").slice(0, 4096);
  const prerelease = isPrerelease(release);

  let asset = null;
  let assetKind = "tarball";
  if (type === "appimage") {
    asset = findAssetBySuffix(release, [".AppImage"], hosts);
    if (asset) assetKind = "appimage";
  } else if (type === "windows") {
    asset = findAssetBySuffix(release, [".zip"], hosts);
    if (asset) assetKind = "zip";
  } else if (type !== "deb" && type !== "rpm" && type !== "aur") {
    asset = findAssetBySuffix(release, [".tar.gz", ".tgz", ".zip"], hosts);
    if (asset) assetKind = "tarball";
  }

  const mode = updateModeFor(type);
  const payload = {
    version,
    notes,
    mode,
    kind: assetKind,
    channel: "github",
    prerelease,
  };

  if (type === "deb" || type === "rpm" || type === "aur") {
    // Package-manager installs: hand off, never overwrite package-managed files.
    const cmds = packageManagerCommands(type, {});
    payload.command = cmds.command;
    payload.altCommand = cmds.altCommand;
    // The handoff does not download a file, but the release must still
    // publish SHA256SUMS or the caller refuses the offer ( scope).
    const sumsUrl = findSumsUrl(release, hosts);
    if (sumsUrl) payload.sha256sumsUrl = sumsUrl;
    payload.notice = formatUpdateNotice({
      version,
      mode: "package-manager",
      command: cmds.command,
      altCommand: cmds.altCommand,
    });
    return payload;
  }

  if (asset) {
    payload.url = asset.url;
    payload.sha256 = asset.sha256;
    payload.assetName = asset.name;
    payload.sha256sumsUrl = asset.sha256sumsUrl || "";
    payload.notice = formatUpdateNotice({ version, mode });
    return payload;
  }

  // No matching asset: fall back to the overlay page download notice.
  payload.mode = "download";
  payload.downloadUrl = OVERLAY_PAGE;
  payload.notice = formatUpdateNotice({ version, mode: "download", downloadUrl: OVERLAY_PAGE });
  return payload;
}

/**
 * Pure gate for every GitHub-sourced payload that points at a release asset
 * (any mode). Joe's scope: verify every download against the release's
 * SHA256SUMS before install; refuse on mismatch or missing sums. A verified
 * inline digest counts; otherwise the release's SHA256SUMS file must carry a
 * valid entry (and must not contradict the inline digest). Returns the digest
 * to offer, or null to refuse. Only used when GitHub itself was reachable:
 * the website-manifest fallback stays for unreachable GitHub, never for a
 * bad checksum.
 */
function githubPayloadDigest(payload, fetcher, hosts) {
  if (!payload || !payload.url || !allowedUrl(payload.url, hosts)) return null;
  const inline = String(payload.sha256 || "").toLowerCase();
  const sumsUrl = String(payload.sha256sumsUrl || "");
  // : the production fetcher is async, so every branch is awaited.
  return Promise.resolve().then(async () => {
    if (isSha256(inline)) {
      if (!sumsUrl) return inline;
      const verified = await verifyAgainstSums(payload.url, inline, sumsUrl, fetcher, hosts);
      if (!verified) return null;
      return verified;
    }
    if (!sumsUrl) return null;
    return verifyAgainstSums(payload.url, "", sumsUrl, fetcher, hosts);
  });
}

/**
 * Package-manager handoff payloads have no download URL of their own; the
 * offer is only valid when the release publishes an allowlisted SHA256SUMS
 * file (Joe's scope: refuse on missing sums).
 */
function githubPackageManagerVerified(payload, hosts) {
  return Boolean(
    payload
    && payload.mode === "package-manager"
    && payload.sha256sumsUrl
    && allowedUrl(payload.sha256sumsUrl, hosts)
  );
}

/**
 * Verify an asset digest against the release's SHA256SUMS file. Refuses when
 * the sums file is missing, off the allowlist, or has no valid entry for the
 * asset. Returns the verified lowercase digest, or null (refuse) on any
 * mismatch or missing data.
 */
function verifyAgainstSums(assetUrl, actualDigest, sumsUrl, fetcher, hosts) {
  if (!sumsUrl || typeof fetcher !== "function") return null;
  if (!allowedUrl(sumsUrl, hosts)) return null;
  // : await the fetcher so an async fetcher (the production
  // fetchGithub) resolves before the sums text is parsed; a returned
  // Promise must never be treated as sums text.
  return Promise.resolve().then(async () => {
    let sumsText;
    try {
      sumsText = await fetcher(sumsUrl);
    } catch {
      return null;
    }
    if (!sumsText) return null;
    const base = String(assetUrl || "").split("/").pop();
    for (const line of String(sumsText).split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const parts = trimmed.split(/\s+/);
      if (parts.length < 2) continue;
      const hash = String(parts[0] || "").toLowerCase();
      const fname = String(parts[parts.length - 1] || "").replace(/^\*+/, "");
      if (fname !== base || !isSha256(hash)) continue;
      if (actualDigest && isSha256(actualDigest)
        && String(actualDigest).toLowerCase() !== hash) return null;
      return hash;
    }
    return null;
  });
}

/* ---- Release choices for the release picker () ---- */

// The picker list is cached in memory for 10 minutes; a rate-limited
// response suppresses retries for 15 minutes (GitHub rate-limit safety).
const RELEASE_CHOICES_CACHE_MS = 10 * 60 * 1000;
const RELEASE_RATE_LIMIT_SUPPRESS_MS = 15 * 60 * 1000;
const RELEASE_CHOICES_MAX = 15;
// A tag is offered only when it parses as a version: optional "v" prefix,
// three numeric parts, optional prerelease/build suffix (0.1.137-rc2).
const RELEASE_TAG_RE = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.]+)*$/i;

// Per repo+installType cache: { choices, fetchedAt, rateLimitedUntil }.
const releaseChoiceCaches = new Map();

function parseReleaseVersionTag(tag) {
  const s = String(tag || "").trim();
  if (!RELEASE_TAG_RE.test(s)) return null;
  return s.replace(/^v/i, "");
}

function releasesListUrl(repo) {
  return "https://api.github.com/repos/" + (repo || GITHUB_REPO) + "/releases";
}

/**
 * True when a fetcher result (returned value or thrown error) says the API
 * is rate limiting us. Covers GitHub's 403/429 bodies and message text.
 */
function looksRateLimited(value) {
  if (!value) return false;
  if (typeof value === "string") return /rate limit/i.test(value);
  if (typeof value === "object") {
    if (Number(value.status) === 403 || Number(value.status) === 429) return true;
    return /rate limit/i.test(String(value.message || ""));
  }
  return false;
}

/**
 * Checksum source requirement: the release must publish an allowlisted
 * SHA256SUMS asset. A bare inline digest is not enough for the picker (the
 * install path still verifies against the sums file, scope).
 */
function releaseHasChecksumSource(payload, hosts) {
  return Boolean(
    payload
    && payload.sha256sumsUrl
    && allowedUrl(payload.sha256sumsUrl, hosts)
  );
}

/**
 * True when the release actually offers a package for this install type:
 * download/apply payloads need an allowlisted asset URL; package-manager
 * handoffs need the allowlisted SHA256SUMS asset. The overlay-page fallback
 * (no matching asset) never counts.
 */
function releaseHasPackageForInstall(release, installType, hosts) {
  const payload = githubReleasePayload(release, installType, hosts);
  if (!payload) return false;
  if (payload.mode === "package-manager") return releaseHasChecksumSource(payload, hosts);
  if (!payload.url || !allowedUrl(payload.url, hosts)) return false;
  return releaseHasChecksumSource(payload, hosts);
}

function buildReleaseChoices(releases, installType, hosts, currentVersion) {
  const choices = [];
  for (const r of Array.isArray(releases) ? releases : []) {
    if (!r || typeof r !== "object") continue;
    if (r.draft === true) continue; // drafts are never offered
    const tag = String(r.tag_name || "");
    if (!tag) continue;
    const version = parseReleaseVersionTag(tag);
    if (!version) continue; // non-version tags hold no verified binaries
    const payload = githubReleasePayload(r, installType, hosts);
    if (!payload) continue;
    if (!releaseHasPackageForInstall(r, installType, hosts)) continue;
    choices.push({
      tag,
      version,
      channel: isPrerelease(r) ? "testing" : "stable",
      publishedAt: String(r.published_at || r.created_at || ""),
      notes: String(payload.notes || ""),
      downgrade: currentVersion ? needsDowngradePrompt(String(currentVersion), version) : false,
    });
  }
  choices.sort((a, b) => cmpChannelVersion(b.version, a.version));
  return choices.slice(0, RELEASE_CHOICES_MAX);
}

/**
 * Find the release entry for a stored updateTarget tag ().
 * The tag is not trusted from settings alone: it must match a release in
 * the fetched list, have a version-shaped tag and carry a package for this
 * install type plus an allowlisted SHA256SUMS asset. Returns null when the
 * tag is unlisted or the release offers nothing installable/verifiable.
 */
function findTargetedRelease(releaseList, tag, installType, hosts) {
  const want = String(tag || "");
  if (!want || !Array.isArray(releaseList)) return null;
  for (const r of releaseList) {
    if (!r || typeof r !== "object") continue;
    if (r.draft === true) continue;
    if (String(r.tag_name || "") !== want) continue;
    if (!parseReleaseVersionTag(want)) return null;
    if (!releaseHasPackageForInstall(r, installType, hosts)) return null;
    return r;
  }
  return null;
}

function markChoiceList(list, meta) {
  const out = Array.isArray(list) ? list.slice() : [];
  out.stale = Boolean(meta && meta.stale);
  out.error = String((meta && meta.error) || "");
  return out;
}

/**
 * List the releases the Overlay may offer, newest first, at most 15.
 * Only published releases whose tag parses as a version and that carry a
 * package for this install type plus an allowlisted SHA256SUMS asset are
 * included; drafts and non-version tags never appear. Prereleases report
 * channel "testing", everything else "stable".
 *
 * The result is an array with two extra properties: stale (true when the
 * list is the last good one served after a fetch error) and error (set when
 * no fresh list could be fetched). The list is cached in memory for
 * RELEASE_CHOICES_CACHE_MS (10 minutes); on a fetch error the last good
 * list comes back with stale: true, otherwise an empty list with error set.
 * A rate-limited response suppresses retries for
 * RELEASE_RATE_LIMIT_SUPPRESS_MS (15 minutes).
 *
 * Options: { fetcher, repo, installType, hosts, now, currentVersion, refresh }.
 * currentVersion is optional and only feeds the per-choice downgrade flag.
 * refresh () skips a fresh-cache hit so the picker's "Refresh list"
 * button always fetches; rate-limit suppression still applies.
 */
function listReleaseChoices(options) {
  const opts = options && typeof options === "object" ? options : {};
  const repo = String(opts.repo || GITHUB_REPO);
  const installType = opts.installType != null ? String(opts.installType) : "";
  const hosts = Array.isArray(opts.hosts) && opts.hosts.length ? opts.hosts : ALLOWED_HOSTS;
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const key = repo + "::" + installType;
  const cache = releaseChoiceCaches.get(key) || null;

  // Fresh cache hit: no fetch at all (unless the picker asked to refresh).
  if (opts.refresh !== true
    && cache && Number.isFinite(cache.fetchedAt) && now - cache.fetchedAt < RELEASE_CHOICES_CACHE_MS) {
    return markChoiceList(cache.choices, { stale: false, error: "" });
  }
  // Rate-limit suppression window: do not retry until it passes.
  if (cache && Number.isFinite(cache.rateLimitedUntil) && now < cache.rateLimitedUntil) {
    const hadList = Boolean(cache.choices && cache.choices.length);
    return markChoiceList(cache.choices || [], { stale: hadList, error: "rate limited" });
  }

  let json = null;
  try {
    json = typeof opts.fetcher === "function" ? opts.fetcher(releasesListUrl(repo)) : null;
  } catch (err) {
    json = err instanceof Error ? { message: err.message, status: err.status } : { message: String(err) };
  }

  if (looksRateLimited(json)) {
    const entry = cache || { choices: [] };
    entry.rateLimitedUntil = now + RELEASE_RATE_LIMIT_SUPPRESS_MS;
    releaseChoiceCaches.set(key, entry);
    const hadList = Boolean(entry.choices && entry.choices.length);
    return markChoiceList(entry.choices || [], { stale: hadList, error: "rate limited" });
  }

  if (!Array.isArray(json)) {
    // Fetch error or unexpected shape: keep the last good list, marked stale.
    const hadList = Boolean(cache && cache.choices && cache.choices.length);
    return markChoiceList(cache ? cache.choices : [], { stale: hadList, error: "fetch failed" });
  }

  const choices = buildReleaseChoices(json, installType, hosts, opts.currentVersion);
  releaseChoiceCaches.set(key, { choices, fetchedAt: now });
  return markChoiceList(choices, { stale: false, error: "" });
}

/**
 * Refuse any tag the install path was not handed: the choice must match a
 * tag in the last list returned by listReleaseChoices. Anything else
 * (missing tag, junk input, unlisted tag) is refused.
 */
function isAllowedChoice(choice, list) {
  if (!choice || typeof choice !== "object") return false;
  if (!Array.isArray(list)) return false;
  const tag = String(choice.tag || "");
  if (!tag) return false;
  for (const c of list) {
    if (c && String(c.tag || "") === tag) return true;
  }
  return false;
}

module.exports = {
  ALLOWED_HOST,
  ALLOWED_HOSTS,
  WEBSITE_HOST,
  GITHUB_REPO,
  UPDATE_CHANNELS,
  getUpdateChannel,
  needsDowngradePrompt,
  fetchGithubReleases,
  isPrerelease,
  pickLatestRelease,
  findAssetBySuffix,
  githubReleasePayload,
  githubPayloadDigest,
  githubPackageManagerVerified,
  listReleaseChoices,
  isAllowedChoice,
  findTargetedRelease,
  RELEASE_CHOICES_CACHE_MS,
  RELEASE_RATE_LIMIT_SUPPRESS_MS,
  RELEASE_CHOICES_MAX,
  parseReleaseVersionTag,
  cmpChannelVersion,
  hasPrereleaseSuffix,
  verifyAgainstSums,
  OVERLAY_PAGE,
  cmpVersion,
  sidecarPath,
  readSidecar,
  writeSidecar,
  buildApplyScript,
  vbsLiteral,
  updateApplySupported,
  detectInstallType,
  updateModeFor,
  allowedUrl,
  isSha256,
  formatUpdateNotice,
  selectUpdatePayload,
  isValidApplyPayload,
  appImageUpdateTarget,
  appImageNoticePayload,
  releasesListUrl,
};
