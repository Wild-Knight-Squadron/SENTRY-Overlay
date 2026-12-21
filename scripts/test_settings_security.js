// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const Guard = require("../src/main/settings-security");

const prod = "https://sentry.wildknightsquadron.com";
assert.strictEqual(Guard.PRODUCTION_API_BASE, prod);
assert.deepStrictEqual(Guard.ALLOWED_API_BASES.slice(), [prod]);
assert.strictEqual(Guard.normalizeApiBase(`${prod}/`), prod);
assert.strictEqual(Guard.normalizeApiBase("HTTPS://SENTRY.WILDKNIGHTSQUADRON.COM"), prod);
assert.strictEqual(Guard.normalizeApiBase(`${prod}#frag`), prod);
assert.ok(Guard.isAllowedApiBase(prod));
assert.ok(Guard.isAllowedApiBase(`${prod}/`));
assert.ok(!Guard.isAllowedApiBase("http://sentry.wildknightsquadron.com"));
assert.ok(!Guard.isAllowedApiBase("https://evil.example"));
assert.ok(!Guard.isAllowedApiBase("https://sentry.wildknightsquadron.com.evil.example"));
assert.ok(!Guard.isAllowedApiBase("https://user:pass@sentry.wildknightsquadron.com"));
assert.ok(!Guard.isAllowedApiBase("https://staging.example"));
assert.ok(!Guard.isAllowedApiBase("https://localhost"));
assert.ok(!Guard.isAllowedApiBase(""));
assert.strictEqual(Guard.allowedApiBaseOrDefault("https://evil.example"), prod);
assert.strictEqual(Guard.coerceApiBase("https://evil.example", prod), prod);
assert.strictEqual(Guard.coerceApiBase(`${prod}/`, "https://evil.example"), prod);
assert.strictEqual(Guard.coerceApiBase("", "https://evil.example"), prod);

const published = Guard.publicSettings({
  apiBase: prod,
  opacity: 0.9,
  sessionToken: "secret-token",
  sessionTokenEnc: "enc",
  sessionAccountId: "acct-42",
  lastQuery: "SynthPilotA",
});
assert.strictEqual(published.sessionToken, undefined);
assert.strictEqual(published.sessionTokenEnc, undefined);
assert.strictEqual(published.sessionAccountId, undefined);
assert.ok(!Object.prototype.hasOwnProperty.call(published, "sessionToken"));
assert.ok(!Object.prototype.hasOwnProperty.call(published, "sessionTokenEnc"));
assert.ok(!Object.prototype.hasOwnProperty.call(published, "sessionAccountId"));
assert.ok(Guard.SECRET_KEYS.includes("sessionAccountId"));
assert.strictEqual(published.signedIn, true);
assert.strictEqual(published.apiBase, prod);
assert.strictEqual(published.lastQuery, "SynthPilotA");
assert.strictEqual(Guard.publicSettings({ opacity: 1 }).signedIn, false);
assert.ok(!String(JSON.stringify(published)).includes("secret-token"));

assert.strictEqual(Guard.sanitizeApiPath("/api/v1/auth/me"), "/api/v1/auth/me");
assert.strictEqual(
  Guard.sanitizeApiPath("/api/v1/search?query=SynthPilotA"),
  "/api/v1/search?query=SynthPilotA"
);
assert.strictEqual(Guard.sanitizeApiPath("/api/v1/foo#leak"), "/api/v1/foo");
assert.strictEqual(Guard.sanitizeApiPath("/oauth/login?client=overlay"), "");
assert.strictEqual(Guard.sanitizeApiPath("https://evil.example/api/v1/auth/me"), "");
assert.strictEqual(Guard.sanitizeApiPath("//evil.example/api/v1/auth/me"), "");
assert.strictEqual(Guard.sanitizeApiPath("/api/v1/../secrets"), "");
assert.strictEqual(Guard.sanitizeApiPath("/api/../oauth/login"), "");
assert.strictEqual(
  Guard.sanitizeApiPath("/api/v1/search?query=foo..bar"),
  "/api/v1/search?query=foo..bar"
);
assert.strictEqual(Guard.sanitizeApiPath("not-a-path"), "");

const plan = Guard.overlayRequestPlan(
  { path: "/api/v1/auth/me", method: "GET", headers: { Authorization: "Bearer stolen" } },
  { apiBase: "https://evil.example", token: "main-secret" }
);
assert.strictEqual(plan.url, `${prod}/api/v1/auth/me`);
assert.strictEqual(plan.headers.Authorization, "Bearer main-secret");
assert.strictEqual(plan.redirect, "manual");
assert.ok(!plan.error);

const rejected = Guard.overlayRequestPlan(
  { path: "https://evil.example/api/v1/auth/me" },
  { apiBase: prod, token: "main-secret" }
);
assert.strictEqual(rejected.error, "invalid path");
assert.ok(!rejected.headers);

const noTok = Guard.overlayRequestPlan(
  { path: "/api/v1/search?query=a" },
  { apiBase: prod, token: "" }
);
assert.ok(!noTok.headers.Authorization);

const posted = Guard.overlayRequestPlan(
  { path: "/api/v1/intel/notes/1", method: "PATCH", body: { body: "hi" } },
  { apiBase: prod, token: "t" }
);
assert.strictEqual(posted.method, "PATCH");
assert.strictEqual(posted.body, JSON.stringify({ body: "hi" }));
assert.strictEqual(posted.headers["Content-Type"], "application/json");

const badMethod = Guard.overlayRequestPlan(
  { path: "/api/v1/auth/me", method: "CONNECT" },
  { apiBase: prod, token: "t" }
);
assert.strictEqual(badMethod.error, "invalid method");

const root = path.join(__dirname, "..");
const mainJs = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
const preload = [
  fs.readFileSync(path.join(root, "src/main/preload.js"), "utf8"),
  fs.readFileSync(path.join(root, "src/main/preload-shared.js"), "utf8"),
].join("\n");
const apiJs = fs.readFileSync(path.join(root, "src/renderer/api.js"), "utf8");

assert.ok(mainJs.includes("pickupFromAnyUrl"), "NAVCOM pickup remains in main");
assert.ok(mainJs.includes("discordBrowserForceScript"), "Discord 0.1.84 in-browser OAuth remains");
assert.ok(mainJs.includes('require("./settings-security")'), "main uses settings-security");
assert.ok(mainJs.includes("publicSettings"), "settings IPC uses publicSettings");
assert.ok(mainJs.includes("coerceApiBase"), "settings:set allowlists apiBase");
{
  const loadStart = mainJs.indexOf("function loadSettings()");
  const loadEnd = mainJs.indexOf("function readSessionToken");
  assert.ok(loadStart >= 0 && loadEnd > loadStart, "loadSettings is present");
  const loadFn = mainJs.slice(loadStart, loadEnd);
  const apiIdx = loadFn.indexOf("allowedApiBaseOrDefault(settings.apiBase)");
  const saveIdx = loadFn.indexOf("saveSettings()");
  assert.ok(apiIdx >= 0, "loadSettings allowlists apiBase");
  assert.ok(saveIdx >= 0, "loadSettings may rewrite settings.json");
  assert.ok(apiIdx < saveIdx, "apiBase allowlist runs before any loadSettings write");
}
assert.ok(mainJs.includes("overlayRequestPlan"), "main plans API requests");
assert.ok(mainJs.includes('ipcMain.handle("api:request"'), "renderer API goes through main");
assert.ok(!/ipcMain\.handle\(\s*"navcom:token"/.test(mainJs), "navcom:token IPC is removed");
assert.ok(!preload.includes("navcomToken"), "preload does not expose navcomToken");
assert.ok(preload.includes("apiRequest"), "preload exposes apiRequest");
assert.ok(apiJs.includes("native.apiRequest"), "SentryApi uses main-process API proxy");
assert.ok(!/authToken\s*=/.test(apiJs), "renderer API does not keep an auth token");
assert.ok(!/Bearer \$\{authToken\}/.test(apiJs), "renderer API does not attach Bearer tokens");

const rendererDir = path.join(root, "src/renderer");
for (const name of fs.readdirSync(rendererDir)) {
  if (!name.endsWith(".js")) continue;
  const body = fs.readFileSync(path.join(rendererDir, name), "utf8");
  assert.ok(!body.includes("navcomToken"), "renderer must not call navcomToken: " + name);
}

{
  const { pathToFileURL } = require("url");
  const packaged = pathToFileURL(path.join(root, "src/renderer/settings.html")).href;
  const packagedSrc = fs.readFileSync(path.join(root, "src/main/settings-security.js"), "utf8");
  const urlFn = packagedSrc.slice(packagedSrc.indexOf("function fileUrlPath"), packagedSrc.indexOf("function senderUrl"));
  assert.ok(urlFn.includes("fileURLToPath"), "Options URL check uses the packaged file path");
  assert.ok(!/settings\\.html\$/.test(urlFn), "suffix regex must not come back");
  assert.ok(!urlFn.includes("settings.html$"), "pathname suffix check must not come back");

  assert.ok(Guard.isSettingsHtmlUrl(packaged, packaged), "packaged settings.html is accepted");
  assert.ok(Guard.isSettingsHtmlUrl(`${packaged}?embed=1#privacy`, packaged), "query and hash on packaged settings.html are accepted");
  assert.ok(!Guard.isSettingsHtmlUrl(packaged), "missing packaged URL fails closed");
  assert.ok(!Guard.isSettingsHtmlUrl(packaged, ""), "empty packaged URL fails closed");
  assert.ok(!Guard.isSettingsHtmlUrl("https://sentry.wildknightsquadron.com/settings.html", packaged), "https settings.html suffix is refused");
  assert.ok(!Guard.isSettingsHtmlUrl("https://evil.example/settings.html", packaged), "https evil settings.html is refused");
  assert.ok(!Guard.isSettingsHtmlUrl("file:///tmp/settings.html", packaged), "other file:// settings.html is refused");
  assert.ok(!Guard.isSettingsHtmlUrl(packaged.replace(/settings\.html$/i, "contacts.html"), packaged), "other packaged html is refused");
  const suffixSneak = packaged.replace(/settings\.html$/i, "not/settings.html");
  assert.ok(!Guard.isSettingsHtmlUrl(suffixSneak, packaged), "path suffix settings.html is refused");

  const wc = { getURL: () => `${packaged}?embed=1`, isDestroyed: () => false };
  const contacts = { getURL: () => pathToFileURL(path.join(root, "src/renderer/contacts.html")).href, isDestroyed: () => false };
  const ctx = { hudDrawerName: "settings", hudDrawerView: { webContents: wc }, settingsWindow: null, settingsHtmlUrl: packaged };
  assert.ok(Guard.isSettingsUploadSender({ sender: wc }, ctx), "settings drawer may upload");
  assert.ok(Guard.isSettingsUploadSender({ sender: wc, senderFrame: { url: packaged } }, ctx), "settings frame URL is accepted");
  assert.ok(!Guard.isSettingsUploadSender({ sender: contacts }, ctx), "Contacts webContents is refused");
  assert.ok(!Guard.isSettingsUploadSender({ sender: wc }, { hudDrawerName: "events", hudDrawerView: { webContents: wc }, settingsHtmlUrl: packaged }), "non-Options drawer is refused");
  assert.ok(!Guard.isSettingsUploadSender({ sender: { getURL: () => packaged, isDestroyed: () => false } }, ctx), "unknown window loading settings.html is refused");
  assert.ok(!Guard.isSettingsUploadSender({ sender: wc }, { ...ctx, settingsHtmlUrl: undefined }), "upload without packaged URL fails closed");

  const httpsWc = { getURL: () => "https://evil.example/settings.html", isDestroyed: () => false };
  assert.ok(!Guard.isSettingsUploadSender({ sender: httpsWc }, {
    hudDrawerName: "settings",
    hudDrawerView: { webContents: httpsWc },
    settingsHtmlUrl: packaged,
  }), "navigated https settings.html sender is refused");

  const otherFileWc = { getURL: () => "file:///tmp/settings.html", isDestroyed: () => false };
  assert.ok(!Guard.isSettingsUploadSender({ sender: otherFileWc }, {
    hudDrawerName: "settings",
    hudDrawerView: { webContents: otherFileWc },
    settingsHtmlUrl: packaged,
  }), "other file:// settings.html sender is refused");
}

{
  const openHud = mainJs.slice(mainJs.indexOf("function openHudDrawer"), mainJs.indexOf("function reloadOverlayChrome"));
  const harden = mainJs.slice(mainJs.indexOf("function hardenRendererContents"), mainJs.indexOf("function createDataFlowWindow"));
  const urlFn = fs.readFileSync(path.join(root, "src/main/settings-security.js"), "utf8");
  const urlBody = urlFn.slice(urlFn.indexOf("function fileUrlPath"), urlFn.indexOf("function senderUrl"));

  function assertOptionsHardened(src) {
    assert.ok(src.includes("hardenRendererContents(hudDrawerView.webContents"), "Options drawer is hardened");
  }
  function assertNoSuffixCheck(src) {
    assert.ok(src.includes("fileURLToPath"), "Options URL check uses the packaged file path");
    assert.ok(!/settings\\.html\$/.test(src), "suffix regex must not come back");
    assert.ok(!src.includes("settings.html$"), "pathname suffix check must not come back");
  }

  assertOptionsHardened(openHud);
  assert.ok(openHud.includes("allowFileUrl"), "Options hardening allows only packaged settings.html");
  assert.ok(openHud.includes("packagedSettingsHtmlUrl()"), "Options allow-list is the packaged settings.html URL");
  assert.ok(/file === ["']settings.html["']/.test(openHud) && openHud.includes("hardenRendererContents"), "hardening is tied to the Options file");
  assert.ok(harden.includes('wc.on("will-navigate"'), "will-navigate is watched");
  assert.ok(harden.includes("preventDefault"), "foreign navigation is denied");
  assert.ok(harden.includes("isSettingsHtmlUrl"), "packaged settings.html may stay loaded");
  assert.ok(harden.includes("setWindowOpenHandler"), "new windows are denied");
  assert.ok(harden.includes("openHttpsExternal"), "https externals open outside the drawer");
  assert.ok(harden.includes('action: "deny"'), "window.open never creates a renderer");
  assertNoSuffixCheck(urlBody);

  assert.throws(
    () => assertOptionsHardened(openHud.replace("hardenRendererContents(hudDrawerView.webContents", "skipHarden(")),
    /Options drawer is hardened/,
  );
  assert.throws(
    () => assertNoSuffixCheck(`${urlBody}\nreturn /(?:^|\\/)settings.html$/i.test(String(raw));`),
    /suffix regex must not come back|pathname suffix check must not come back/,
  );
}

{
  const settingsJs = fs.readFileSync(path.join(root, "src/renderer/settings.js"), "utf8");
  const settingsHtml = fs.readFileSync(path.join(root, "src/renderer/settings.html"), "utf8");
  const externalCount = (settingsHtml.match(/data-external/g) || []).length;
  assert.ok(externalCount >= 2, "Options has data-external links");
  const bindUi = settingsJs.slice(settingsJs.indexOf("function bindUi"), settingsJs.indexOf("function requestedTab") >= 0 ? settingsJs.indexOf("function requestedTab") : settingsJs.length);
  assert.ok(bindUi.includes("[data-external]"), "Options intercepts data-external clicks");
  assert.ok(bindUi.includes("preventDefault"), "Options clicks do not navigate");
  assert.ok(bindUi.includes("openExternal"), "Options externals go through shell.openExternal");
  const mutantClicks = bindUi.replace("[data-external]", "[data-skip-external]");
  assert.ok(!mutantClicks.includes("[data-external]"), "mutant: removing the Options link interceptor is detected");
}

console.log("settings security tests passed");
console.log("# done test_settings_security.js");
