// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const yml = fs.readFileSync(path.join(root, "electron-builder.yml"), "utf8");
const pkg = require("../package.json");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const win32 = fs.readFileSync(path.join(root, "src/main/win32-game.js"), "utf8");
const winDrag = fs.readFileSync(path.join(root, "src/main/win-drag.js"), "utf8");
const preload = fs.readFileSync(path.join(root, "src/main/preload-shared.js"), "utf8");

assert.strictEqual(pkg.version, "0.1.143");
const runner = fs.readFileSync(path.join(root, "scripts/run-unit-tests.js"), "utf8");
assert.ok(runner.includes("continuing:"), "npm test keeps running after a failed file");
assert.ok(!/\bbreak\b/.test(runner), "test runner must not stop the suite loop early");
assert.ok(pkg.scripts["pack:win"].includes("--win zip --x64"), "Windows zip pack unchanged");
assert.ok(pkg.scripts["pack:win"].includes("CSC_IDENTITY_AUTO_DISCOVERY=false"), "Windows pack still disables auto cert discovery");
assert.ok(pkg.scripts["pack:linux"].includes("AppImage"), "pack:linux builds AppImage");
assert.ok(pkg.scripts["pack:linux"].includes("deb"), "pack:linux also builds deb");
assert.ok(pkg.scripts["pack:linux"].includes("rpm"), "pack:linux also builds rpm");
assert.ok(pkg.scripts["pack:linux"].includes("tar.gz"), "pack:linux also builds tar.gz");

assert.ok(yml.includes("artifactName: sentry-overlay-${version}-win-${arch}.${ext}"), "Windows artifact name unchanged");
assert.ok(yml.includes("artifactName: sentry-overlay-${version}-linux-x64.${ext}"), "Linux artifact name");
assert.ok(/target:\s*\n\s+- target: zip/.test(yml) || yml.includes("target: zip"), "Windows zip target");
assert.ok(yml.includes("AppImage"), "linux AppImage target");
assert.ok(yml.includes("target: deb") || yml.includes("- target: deb"), "linux deb target");
assert.ok(yml.includes("target: rpm") || yml.includes("- target: rpm"), "linux rpm target");
assert.ok(yml.includes("tar.gz"), "linux tar.gz target");
assert.ok(yml.includes("sentry-overlay"), "protocol scheme present");
assert.ok(/protocols:[\s\S]*schemes:\s*\n\s+- sentry-overlay/.test(yml), "protocols → desktop x-scheme-handler/sentry-overlay");
assert.ok(!yml.includes("x-scheme-handler/sentry-overlay"), "no linux.mimeTypes duplicate of the protocol MimeType");
assert.ok(yml.includes("after-remove-deb.tpl") && yml.includes("after-remove-rpm.tpl"), "postrm keeps /usr/bin link on upgrade");
assert.ok(yml.includes("libasound2") && yml.includes("alsa-lib"), "Electron libasound dependency declared");
assert.ok(yml.includes("maintainer:"), "deb maintainer so pack:linux can build .deb");
assert.ok(yml.includes("!src/main/ui-fixture.js"), "screenshot fixture is not packed");
assert.ok(yml.includes("after-install-deb.tpl"), "deb afterInstall writes install-type marker");
assert.ok(yml.includes("after-install-rpm.tpl"), "rpm afterInstall writes install-type marker");
assert.ok(yml.includes("icon: icons/linux") || yml.includes("icons/linux"), "linux hicolor icon set");
assert.ok(yml.includes("icon: icons/icon.ico"), "Windows ico unchanged");
assert.ok(!/linux:[\s\S]*target:\s*\n\s+- target: dir/.test(yml), "linux dir unpack is not the shippable target");

assert.ok(win32.includes('if (platform !== "win32")'), "win32 finder stubs off Windows");
assert.ok(mainJs.includes("hudAttachSupported"), "HUD attach gated");
assert.ok(mainJs.includes("in-game HUD skipped (unsupported platform)"), "skip log when HUD unsupported");
assert.ok(mainJs.includes("startCursorMove") || winDrag.includes("startCursorMove"), "Linux-safe drag path");
assert.ok(winDrag.includes("cursorDragPosition"), "cursor drag math");
assert.ok(preload.includes("window:end-move"), "preload exposes endMove");
assert.ok(preload.includes("hudAttachSupported"), "preload reports HUD platform gate");
assert.ok(mainJs.includes("updateApplySupported"), "updater apply gated by install type");
assert.ok(mainJs.includes("detectInstallType"), "main reports install type");
assert.ok(preload.includes("detectInstallType") || preload.includes("installType"), "preload exposes install type");

const changelog = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
assert.ok(changelog.includes("0.1.86"), "changelog bumped");
assert.ok(/Linux/i.test(changelog.split("## 0.1.86")[1].split("## 0.1.85")[0]), "changelog notes Linux build");
assert.ok(/Windows-only/i.test(changelog.split("## 0.1.86")[1].split("## 0.1.85")[0]), "changelog notes HUD Windows-only");
assert.ok(changelog.includes("0.1.88"), "0.1.88 changelog");
assert.ok(/getSources|portal|PipeWire|xdg-desktop-portal/i.test(changelog.split("## 0.1.88")[1].split("## 0.1.87")[0]), "0.1.88 notes Linux portal skip");
assert.ok(/unparent|parent/i.test(changelog.split("## 0.1.88")[1].split("## 0.1.87")[0]), "0.1.88 notes login unparent");
assert.ok(changelog.includes("0.1.89"), "0.1.89 changelog retained");
assert.ok(changelog.includes("0.1.90"), "0.1.90 changelog retained");
assert.ok(changelog.includes("0.1.91"), "0.1.91 changelog");
const notes091 = changelog.split("## 0.1.91")[1].split("## 0.1.90")[0];
assert.ok(/discord:/i.test(notes091), "0.1.91 notes discord:");
assert.ok(/openExternal|system browser|Continue in your browser/i.test(notes091), "0.1.91 notes system browser Discord");
assert.ok(/Linux/i.test(notes091), "0.1.91 notes Linux");
assert.ok(changelog.includes("0.1.92"), "0.1.92 changelog");
const notes092 = changelog.split("## 0.1.92")[1].split("## 0.1.91")[0];
assert.ok(/handoff/i.test(notes092), "0.1.92 notes handoff");
assert.ok(/127\.0\.0\.1|loopback|auth\/handoff/i.test(notes092), "0.1.92 notes loopback poll");
assert.ok(/Linux/i.test(notes092), "0.1.92 notes Linux");
assert.ok(/Windows/i.test(notes092), "0.1.92 notes Windows unchanged");
assert.ok(changelog.includes("0.1.93"), "0.1.93 changelog");
const notes093 = changelog.split("## 0.1.93")[1].split("## 0.1.92")[0];
assert.ok(/AppImage|deb|rpm|tar\.gz|AUR/i.test(notes093), "0.1.93 notes Linux distro channels");
assert.ok(/overlay-latest\.json|linux/i.test(notes093), "0.1.93 notes linux overlay-latest section");
assert.ok(/Windows/i.test(notes093), "0.1.93 notes Windows updater unchanged");
assert.ok(mainJs.includes("prefersBrowserHandoff"), "main Linux browser-handoff gate");
assert.ok(mainJs.includes("linux-auth-handoff"), "main uses linux handoff module");
assert.ok(mainJs.includes("overlayHandoffLoginUrl"), "main opens sentry-api login in the system browser");
assert.ok(!mainJs.includes("openDiscordExternally"), "0.1.91 Discord intercept removed");
assert.ok(mainJs.includes("continueInBrowserDataUrl") || mainJs.includes("Continue in your browser"), "main shows continue-in-browser page");
assert.ok(mainJs.includes("linux-login-preload.js"), "continue page can Cancel / Open browser again");
assert.ok(mainJs.includes("shouldLoadDiscordHttpsFromProtocolNotify"), "main still guards protocol notify loadURL on Windows");
assert.ok(mainJs.includes("challenges.cloudflare.com") || mainJs.includes("hcaptcha"), "login allows captcha popups");

assert.ok(fs.existsSync(path.join(root, "docs/LINUX.md")), "dual-maintain pack notes");
const linuxMd = fs.readFileSync(path.join(root, "docs/LINUX.md"), "utf8");
assert.ok(/xdg-desktop-portal/i.test(linuxMd), "LINUX.md documents portal skip");
assert.ok(/ELECTRON_OZONE_PLATFORM_HINT/.test(linuxMd), "LINUX.md says do not force ozone hint");
assert.ok(/apt install sentry-overlay|sentry-overlay.sources/.test(linuxMd), "LINUX.md apt repo install");
assert.ok(/dnf install sentry-overlay/.test(linuxMd), "LINUX.md dnf install");
assert.ok(/zypper install sentry-overlay/.test(linuxMd), "LINUX.md zypper install");
assert.ok(/sentry-overlay-bin/.test(linuxMd), "LINUX.md AUR package");
assert.ok(/APPIMAGE/.test(linuxMd), "LINUX.md AppImage self-update");
assert.ok(!/ELECTRON_OZONE_PLATFORM_HINT\s*=/.test(mainJs), "do not force ELECTRON_OZONE_PLATFORM_HINT in main");

assert.ok(fs.existsSync(path.join(root, "packaging/aur/PKGBUILD")), "AUR PKGBUILD");
assert.ok(fs.existsSync(path.join(root, "packaging/aur/.SRCINFO")), "AUR .SRCINFO");
assert.ok(fs.existsSync(path.join(root, "packaging/repo/build-apt-repo.sh")), "apt repo script");
assert.ok(fs.existsSync(path.join(root, "packaging/repo/build-rpm-repo.sh")), "rpm repo script");
assert.ok(fs.existsSync(path.join(root, "packaging/repo/sentry-overlay.repo")), "dnf/zypper repo file");
assert.ok(fs.existsSync(path.join(root, "packaging/repo/sentry-overlay.sources")), "deb822 apt sources");
assert.ok(fs.existsSync(path.join(root, "scripts/bump-aur.sh")), "AUR bump script");
const pkgbuild = fs.readFileSync(path.join(root, "packaging/aur/PKGBUILD"), "utf8");
assert.ok(pkgbuild.includes("sentry-overlay-bin"), "AUR pkgname");
assert.ok(pkgbuild.includes("printf 'aur"), "AUR writes install-type marker");
assert.ok(/gtk3/.test(pkgbuild) && /nss/.test(pkgbuild) && /alsa-lib/.test(pkgbuild), "AUR electron runtime deps");
const sources = fs.readFileSync(path.join(root, "packaging/repo/sentry-overlay.sources"), "utf8");
assert.ok(sources.includes("Signed-By: /usr/share/keyrings/sentry-overlay.gpg"), "deb822 Signed-By");
assert.ok(sources.includes("https://sentry.wildknightsquadron.com/repo/apt"), "apt URI");

const settingsJs = fs.readFileSync(path.join(root, "src/renderer/settings.js"), "utf8");
assert.ok(settingsJs.includes("shouldRefreshSourcesOnInit"), "settings gates getSources at init");
assert.ok(settingsJs.includes("xdg-desktop-portal") || settingsJs.includes("PipeWire"), "settings comments why Linux skips getSources");
assert.ok(/if \(shouldRefreshSourcesOnInit\(\)\) await refreshSources\(\)/.test(settingsJs), "Linux settings init skips refreshSources");
assert.ok(settingsJs.includes("requestCaptureSources"), "Linux can still list sources from capture UI");
assert.ok(settingsJs.includes('native.platform === "linux"'), "settings uses preload platform");

assert.ok(mainJs.includes("loginWindowOptions"), "login uses helper window options");
assert.ok(/loginWindowOptions[\s\S]{0,500}ready-to-show/.test(mainJs), "login waits for ready-to-show");
assert.ok(!/new BrowserWindow\(\{\s*width: 720,\s*height: 780,\s*parent: controlWindow/.test(mainJs), "login is not hardcoded parented");

console.log("linux compat pack tests passed");
console.log("# done test_linux_compat.js");

// Wayland name-reader capture (portal returns one picked window, odd/empty name).
{
  const mainSrc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.ok(mainSrc.includes("function isWaylandSession"), "main detects Wayland");
  assert.ok(mainSrc.includes("waylandPortalSource"), "main caches the portal-picked source");
  assert.ok(/types: \["window"\],\s*thumbnailSize: \{ width: 16/.test(mainSrc), "Wayland asks portal once for a window with a real thumbnail");
  assert.ok(mainSrc.includes("WebRTCPipeWireCapturer"), "PipeWire capturer enabled on Linux");
  assert.ok(/if \(isWaylandSession\(\)\) return \[\];/.test(mainSrc), "chrome-rects must not re-open the portal every OCR tick");
  const set = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "settings.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "settings.html"), "utf8");
  assert.ok(html.includes("Pick window again") && set.includes("repick: true"), "Linux shows Pick window again");
}

// Reader health diagnostics ( follow-up): a reader that reads nothing must still leave a trace.
{
  const ocrSrc = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "ocr.js"), "utf8");
  const appSrc = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.ok(ocrSrc.includes("[reader] stream ok") && ocrSrc.includes("getDisplayMedia failed"), "reader logs which capture path worked/failed");
  assert.ok(/black=\$\{stats\.black\}/.test(ocrSrc) && ocrSrc.includes("ocrChars="), "reader logs frames/black/ocr counts");
  // 0.1.141 (READER-1, ticket 1422): the diag frame upload is gone; the
  // periodic health line (counts only) stays in ocr.js.
  assert.ok(ocrSrc.includes("[reader]") && ocrSrc.includes("maybeDiag"), "reader health line still reports");
  assert.ok(!appSrc.includes("diag-frame") && !appSrc.includes("onDiag"), "no diag frame upload remains");
  assert.ok(appSrc.includes("[reader] start failed"), "reader start failure is logged");
}
