// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");

const NavcomLogin = require("../src/main/navcom-login");

const api = "https://sentry.wildknightsquadron.com";
const overlay = NavcomLogin.overlayLoginUrl(api);

assert.strictEqual(overlay, `${api}/oauth/login?client=overlay`);
assert.strictEqual(NavcomLogin.pickupUrl(api + "/"), `${api}/api/v1/auth/pickup`);
assert.strictEqual(NavcomLogin.loginPartition(), "sentry-navcom-login");
assert.strictEqual(NavcomLogin.isPersistentPartition(NavcomLogin.loginPartition()), false);
assert.ok(NavcomLogin.isPersistentPartition("persist:sentry-navcom"));

const linuxLogin = NavcomLogin.loginWindowOptions({
  platform: "linux",
  parent: { id: "overlay" },
  preload: "/tmp/navcom-login-preload.js",
  partition: "sentry-navcom-login",
});
assert.strictEqual(linuxLogin.parent, undefined, "Linux login is unparented (Wayland blank+crash)");
assert.strictEqual(linuxLogin.show, false, "login waits for ready-to-show");
assert.strictEqual(linuxLogin.webPreferences.sandbox, false, "login sandbox:false like other Overlay windows");
assert.strictEqual(linuxLogin.webPreferences.backgroundThrottling, false, "login must not throttle OAuth paint on Wayland");
assert.strictEqual(linuxLogin.webPreferences.partition, "sentry-navcom-login");
assert.ok(linuxLogin.webPreferences.preload.includes("navcom-login-preload.js"));

const win32Login = NavcomLogin.loginWindowOptions({
  platform: "win32",
  parent: { id: "overlay" },
  preload: "/tmp/navcom-login-preload.js",
  partition: "sentry-navcom-login",
});
assert.strictEqual(win32Login.parent.id, "overlay", "Windows login stays parented");
assert.strictEqual(win32Login.show, false);
assert.strictEqual(win32Login.webPreferences.sandbox, false);

assert.ok(!Object.prototype.hasOwnProperty.call(
  NavcomLogin.loginWindowOptions({ platform: "linux" }),
  "parent"
), "Linux options omit parent key");

assert.strictEqual(
  NavcomLogin.pickupFromUrl(`${api}/oauth/done?pickup=abc123`),
  "abc123"
);
assert.strictEqual(NavcomLogin.pickupFromUrl(`${api}/oauth/done`), "");
assert.ok(NavcomLogin.isOverlayDoneUrl(`${api}/oauth/done`));
assert.ok(!NavcomLogin.isOverlayDoneUrl("https://navcom.ai/login"));
assert.strictEqual(NavcomLogin.pickupFromUrl(`${api}/oauth/callback?code=x`), "");
assert.strictEqual(NavcomLogin.pickupFromUrl("https://navcom.ai/login"), "");
assert.strictEqual(NavcomLogin.pickupFromUrl("not a url"), "");

assert.strictEqual(NavcomLogin.loginWindowTarget(overlay, overlay), "");
assert.strictEqual(
  NavcomLogin.loginWindowTarget(`${api}/oauth/callback?code=x&state=y`, overlay),
  ""
);
assert.strictEqual(
  NavcomLogin.loginWindowTarget(`${api}/oauth/done?pickup=abc123`, overlay),
  ""
);
assert.strictEqual(
  NavcomLogin.loginWindowTarget("https://navcom.ai/login?next=/oauth/resume/x", overlay),
  "",
  "Overlay Sign in correctly opens navcom.ai; do not bounce it"
);
assert.strictEqual(
  NavcomLogin.loginWindowTarget("https://discord.com/oauth2/authorize?client_id=1", overlay),
  ""
);

assert.strictEqual(
  NavcomLogin.loginWindowTarget(`${api}/`, overlay),
  overlay
);
assert.strictEqual(
  NavcomLogin.loginWindowTarget(`${api}/intel.html`, overlay),
  overlay
);
assert.strictEqual(
  NavcomLogin.loginWindowTarget(`${api}/login`, overlay),
  overlay
);
assert.strictEqual(
  NavcomLogin.loginWindowTarget(`${api}/oauth/login?next=/intel.html`, overlay),
  overlay
);
assert.strictEqual(
  NavcomLogin.loginWindowTarget(`${api}/oauth/login`, overlay),
  overlay
);

assert.ok(NavcomLogin.shouldOpenInLoginWindow("https://discord.com/login"));
assert.ok(!NavcomLogin.shouldOpenInLoginWindow("mailto:x@example.com"));
assert.ok(!NavcomLogin.shouldOpenInLoginWindow("discord://-/oauth2/authorize?client_id=1"));

assert.strictEqual(
  NavcomLogin.urlFromNavArgs([{ url: "https://example.com/a" }]),
  "https://example.com/a"
);
assert.strictEqual(
  NavcomLogin.urlFromNavArgs([{}, "https://example.com/b"]),
  "https://example.com/b"
);
assert.strictEqual(
  NavcomLogin.urlFromNavArgs([{ redirectURL: "https://example.com/c" }]),
  "https://example.com/c"
);
assert.strictEqual(
  NavcomLogin.urlFromNavArgs([{ url: "discord://-/oauth2/authorize?client_id=1" }]),
  "discord://-/oauth2/authorize?client_id=1"
);
assert.strictEqual(
  NavcomLogin.urlFromNavArgs([
    { url: "discord://-/oauth2/authorize?client_id=1" },
    "https://discord.com/oauth2/authorize?client_id=1",
  ]),
  "https://discord.com/oauth2/authorize?client_id=1"
);

assert.ok(NavcomLogin.isDiscordAppProtocol("discord://-/oauth2/authorize?client_id=1"));
assert.ok(NavcomLogin.isDiscordAppProtocol("discord-ptb://-/login"));
assert.ok(NavcomLogin.isAppProtocolUrl("discord://-/"));
assert.ok(NavcomLogin.isAppProtocolUrl("mailto:x@example.com"));
assert.ok(!NavcomLogin.isAppProtocolUrl("https://discord.com/login"));
assert.ok(!NavcomLogin.isAppProtocolUrl("about:blank"));

assert.strictEqual(
  NavcomLogin.discordHttpsFromAppUrl("discord://-/oauth2/authorize?client_id=1&response_type=code"),
  "https://discord.com/oauth2/authorize?client_id=1&response_type=code"
);
assert.strictEqual(
  NavcomLogin.discordHttpsFromAppUrl("discord://oauth2/authorize?client_id=1"),
  "https://discord.com/oauth2/authorize?client_id=1"
);
assert.strictEqual(
  NavcomLogin.discordHttpsFromAppUrl("discord:///oauth2/authorize?client_id=1"),
  "https://discord.com/oauth2/authorize?client_id=1"
);
assert.strictEqual(
  NavcomLogin.discordHttpsFromAppUrl("discord://discord.com/oauth2/authorize?client_id=1"),
  "https://discord.com/oauth2/authorize?client_id=1"
);
assert.strictEqual(
  NavcomLogin.discordHttpsFromAppUrl("discord://-/login?redirect_to=%2Foauth2%2Fauthorize"),
  "https://discord.com/login?redirect_to=%2Foauth2%2Fauthorize"
);
assert.strictEqual(
  NavcomLogin.discordHttpsFromAppUrl("discord-ptb://-/oauth2/authorize?client_id=1"),
  "https://ptb.discord.com/oauth2/authorize?client_id=1"
);
assert.strictEqual(
  NavcomLogin.discordHttpsFromAppUrl("discord-canary://-/oauth2/authorize?client_id=1"),
  "https://canary.discord.com/oauth2/authorize?client_id=1"
);
assert.strictEqual(
  NavcomLogin.discordHttpsFromAppUrl("discord://https://discord.com/oauth2/authorize?client_id=1"),
  "https://discord.com/oauth2/authorize?client_id=1"
);
assert.strictEqual(NavcomLogin.discordHttpsFromAppUrl("discord://-/"), "");
assert.strictEqual(NavcomLogin.discordHttpsFromAppUrl("discord://"), "");
assert.strictEqual(NavcomLogin.discordHttpsFromAppUrl("mailto:x@example.com"), "");

assert.strictEqual(
  NavcomLogin.loginNavigationDecision(
    "discord://-/oauth2/authorize?client_id=1",
    overlay
  ).action,
  "rewrite"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(
    "discord://-/oauth2/authorize?client_id=1",
    overlay
  ).url,
  "https://discord.com/oauth2/authorize?client_id=1"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision("discord://-/", overlay).action,
  "deny-protocol"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(
    "discord://-/oauth2/authorize?client_id=1",
    overlay,
    "https://discord.com/oauth2/authorize?client_id=1"
  ).action,
  "deny-protocol"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision("mailto:x@example.com", overlay).action,
  "deny-protocol"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(
    "https://discord.com/oauth2/authorize?client_id=1",
    overlay
  ).action,
  "allow"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision("https://navcom.ai/login?next=/oauth/resume/x", overlay).action,
  "allow"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(`${api}/oauth/callback?code=x&state=y`, overlay).action,
  "allow"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(`${api}/oauth/done?pickup=abc123`, overlay).action,
  "pickup"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(`${api}/oauth/done?pickup=abc123`, overlay).pickup,
  "abc123"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(`${api}/intel.html`, overlay).action,
  "bounce"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(`${api}/oauth/login?client=overlay`, overlay).action,
  "allow"
);

assert.ok(NavcomLogin.isDiscordNativeHandoffUrl("https://discord.com/handoff"));
assert.ok(NavcomLogin.isDiscordNativeHandoffUrl("https://discord.com/open"));
assert.ok(!NavcomLogin.isDiscordNativeHandoffUrl("https://discord.com/oauth2/authorize?client_id=1"));
assert.strictEqual(
  NavcomLogin.discordWebAuthorizeUrl("https://discord.com/oauth2/authorize?client_id=1&response_type=code"),
  "https://discord.com/oauth2/authorize?client_id=1&response_type=code"
);
assert.strictEqual(
  NavcomLogin.discordWebAuthorizeUrl("discord://-/oauth2/authorize?client_id=1"),
  "https://discord.com/oauth2/authorize?client_id=1"
);
assert.strictEqual(
  NavcomLogin.discordHandoffEscapeUrl(
    "https://discord.com/handoff",
    "https://discord.com/oauth2/authorize?client_id=1"
  ),
  "https://discord.com/oauth2/authorize?client_id=1"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(
    "https://discord.com/handoff",
    overlay,
    "https://discord.com/handoff",
    "https://discord.com/oauth2/authorize?client_id=1"
  ).action,
  "rewrite"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(
    "https://discord.com/handoff",
    overlay,
    "https://discord.com/handoff",
    "https://discord.com/oauth2/authorize?client_id=1"
  ).url,
  "https://discord.com/oauth2/authorize?client_id=1"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(
    "https://discord.com/handoff",
    overlay,
    "https://discord.com/oauth2/authorize?client_id=1"
  ).action,
  "deny-protocol"
);
assert.ok(NavcomLogin.shouldBlockDiscordRpc("ws://127.0.0.1:6463/"));
assert.ok(NavcomLogin.shouldBlockDiscordRpc("http://127.0.0.1:6472/rpc"));
assert.ok(!NavcomLogin.shouldBlockDiscordRpc("https://discord.com/oauth2/authorize"));
assert.ok(NavcomLogin.isDiscordNativeOpenDelay(120000));
assert.ok(NavcomLogin.isDiscordNativeOpenDelay(10000));
assert.ok(!NavcomLogin.isDiscordNativeOpenDelay(30000), "do not collapse Overlay's own 30s watcher");
assert.ok(!NavcomLogin.isDiscordNativeOpenDelay(250));
assert.ok(!/Electron/i.test(NavcomLogin.overlayLoginUserAgent("Mozilla/5.0 Electron/31.7.7 Chrome/126.0.0.0")));
assert.ok(NavcomLogin.discordBrowserForceScript().includes("setTimeout"));
assert.ok(NavcomLogin.discordBrowserForceScript().includes("WebSocket"));
assert.ok(NavcomLogin.discordBrowserForceScript().includes("Location"));

assert.ok(NavcomLogin.shouldInjectDiscordBrowserFallback("https://discord.com/authorize"));
assert.ok(NavcomLogin.shouldInjectDiscordBrowserFallback("https://ptb.discord.com/oauth2/authorize?client_id=1"));

assert.strictEqual(
  NavcomLogin.pickupFromOverlayProtocol("sentry-overlay://oauth/done?pickup=abc123"),
  "abc123"
);
assert.strictEqual(
  NavcomLogin.pickupFromOverlayProtocol("sentry-overlay:///oauth/done?pickup=abc123"),
  "abc123"
);
assert.strictEqual(
  NavcomLogin.pickupFromAnyUrl("sentry-overlay://https://sentry.wildknightsquadron.com/oauth/done?pickup=abc123"),
  "abc123"
);
assert.strictEqual(
  NavcomLogin.pickupFromOverlayProtocol("sentry-overlay://oauth/done"),
  ""
);
assert.strictEqual(
  NavcomLogin.urlFromArgv(["--foo", "sentry-overlay://oauth/done?pickup=from-argv"]),
  "sentry-overlay://oauth/done?pickup=from-argv"
);
assert.strictEqual(
  NavcomLogin.urlFromArgv(["https://sentry.wildknightsquadron.com/oauth/done?pickup=from-https"]),
  "https://sentry.wildknightsquadron.com/oauth/done?pickup=from-https"
);
assert.strictEqual(NavcomLogin.urlFromArgv(["https://example.com/"]), "");
assert.strictEqual(
  NavcomLogin.loginNavigationDecision("sentry-overlay://oauth/done?pickup=abc123", overlay).action,
  "pickup"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision("sentry-overlay://oauth/done?pickup=abc123", overlay).pickup,
  "abc123"
);

const privileged = NavcomLogin.privilegedDiscordSchemes();
assert.ok(privileged.some((item) => item.scheme === "discord"));
assert.ok(privileged.some((item) => item.scheme === "sentry-overlay"));
assert.ok(NavcomLogin.registerPrivilegedDiscordSchemes({
  registerSchemesAsPrivileged(list) {
    assert.ok(list.some((item) => item.scheme === "discord"));
  },
}));
const protoMapped = NavcomLogin.discordProtocolResponse("discord://-/oauth2/authorize?client_id=1&response_type=code");
assert.strictEqual(
  protoMapped.https,
  "https://discord.com/oauth2/authorize?client_id=1&response_type=code"
);
assert.ok(protoMapped.response, "discord: returns a real response");
assert.strictEqual(protoMapped.response.status, 200, "discord: iframe probes get inert 200 stub (not 302 hop)");
assert.notStrictEqual(protoMapped.response.status, 204, "discord: empty 204 blacks Linux Overlay");
const protoHop = NavcomLogin.discordProtocolResponse(
  "discord://-/oauth2/authorize?client_id=1&response_type=code",
  { hop: true }
);
assert.strictEqual(protoHop.response.status, 200);
assert.ok(
  /Continue Discord sign-in/.test(NavcomLogin.discordProtocolHopHtml(protoHop.https)),
  "opt-in hop HTML targets https Discord"
);
assert.ok(
  /discord\.com\/oauth2\/authorize/.test(NavcomLogin.discordProtocolHopHtml(protoMapped.https))
);
assert.ok(
  NavcomLogin.shouldLoadDiscordHttpsFromProtocolNotify("discord://-/oauth2/authorize?client_id=1", protoMapped.https),
  "main-frame still on discord: → loadURL https"
);
assert.ok(
  !NavcomLogin.shouldLoadDiscordHttpsFromProtocolNotify(
    "https://discord.com/oauth2/authorize?client_id=1",
    protoMapped.https
  ),
  "already on Discord https → do not reload main frame (iframe probe)"
);
assert.ok(
  NavcomLogin.shouldLoadDiscordHttpsFromProtocolNotify("about:blank", protoMapped.https)
);
const protoStub = NavcomLogin.discordProtocolResponse("discord://-/");
assert.strictEqual(protoStub.https, "");
assert.notStrictEqual(protoStub.response.status, 204, "unmapped discord: still not empty 204");
assert.ok(
  NavcomLogin.discordWebAuthorizeUrl("https://discord.com/api/v10/oauth2/authorize?client_id=1"),
  "NAVCOM redirects via /api/v10/oauth2/authorize"
);
assert.ok(NavcomLogin.shouldInjectDiscordBrowserFallback("https://discord.com/api/v10/oauth2/authorize?client_id=1"));
assert.strictEqual(
  NavcomLogin.discordHttpsFromAppUrl("discord://-/api/v10/oauth2/authorize?client_id=1"),
  "https://discord.com/api/v10/oauth2/authorize?client_id=1"
);

let handled = [];
let notified = [];
const detachProtocol = NavcomLogin.installDiscordProtocolHandlers({
  handle(scheme, fn) {
    handled.push(scheme);
    const res = fn({ url: `${scheme}://-/oauth2/authorize?client_id=1` });
    assert.ok(res);
    assert.notStrictEqual(res.status, 204, `${scheme}: must not return empty 204`);
  },
  unhandle() {},
}, (url, https) => { notified.push({ url, https }); });
assert.ok(handled.includes("discord"));
assert.ok(handled.includes("discord-ptb"));
assert.ok(notified.some((row) => /discord/.test(row.url) && /https:\/\//.test(row.https || "")), "notify receives https rewrite");
detachProtocol();
assert.ok(NavcomLogin.registerOverlayProtocolClient({
  setAsDefaultProtocolClient(scheme) {
    assert.strictEqual(scheme, "sentry-overlay");
    return true;
  },
}));

assert.ok(NavcomLogin.isDiscordWebUrl("https://discord.com/login"));
assert.ok(NavcomLogin.shouldInjectDiscordBrowserFallback("https://discord.com/login"));
assert.ok(NavcomLogin.shouldInjectDiscordBrowserFallback("https://discord.com/oauth2/authorize?client_id=1"));
assert.ok(NavcomLogin.shouldInjectDiscordBrowserFallback("https://discord.com/handoff"));
assert.ok(!NavcomLogin.shouldInjectDiscordBrowserFallback("https://navcom.ai/login"));
assert.ok(!NavcomLogin.shouldInjectDiscordBrowserFallback(`${api}/oauth/login?client=overlay`));

assert.ok(NavcomLogin.isDiscordBrowserFallbackLabel("Continue in browser"));
assert.ok(NavcomLogin.isDiscordBrowserFallbackLabel("Continue in your browser"));
assert.ok(NavcomLogin.isDiscordBrowserFallbackLabel("Continue in a browser"));
assert.ok(NavcomLogin.isDiscordBrowserFallbackLabel("Continue with browser"));
assert.ok(NavcomLogin.isDiscordBrowserFallbackLabel("Log in with your browser instead"));
assert.ok(NavcomLogin.isDiscordBrowserFallbackLabel("Having trouble? Continue in browser"));
assert.ok(NavcomLogin.isDiscordBrowserFallbackLabel("Having trouble?"));
assert.ok(NavcomLogin.isDiscordBrowserFallbackLabel("Having trouble logging in?"));
assert.ok(NavcomLogin.isDiscordBrowserFallbackLabel("Didn't work? Continue in browser"));
assert.ok(NavcomLogin.isDiscordBrowserFallbackLabel("Open Discord in your browser"));
assert.ok(NavcomLogin.isDiscordBrowserFallbackLabel("It's taking too long"));
assert.ok(!NavcomLogin.isDiscordBrowserFallbackLabel("Open Discord"));
assert.ok(!NavcomLogin.isDiscordBrowserFallbackLabel("Open Discord app"));
assert.ok(!NavcomLogin.isDiscordBrowserFallbackLabel("Try again"));
assert.ok(!NavcomLogin.isDiscordBrowserFallbackLabel("Authorize"));
assert.ok(!NavcomLogin.isDiscordBrowserFallbackLabel("Allow"));
assert.ok(!NavcomLogin.isDiscordBrowserFallbackLabel("Sign in"));
assert.ok(NavcomLogin.isDiscordNativeHandoffText("Opening Discord"));
assert.ok(NavcomLogin.isDiscordNativeHandoffText("Launching Discord"));
assert.ok(!NavcomLogin.isDiscordNativeHandoffText("Continue in browser"));


const forceScript = NavcomLogin.discordBrowserForceScript();
assert.ok(forceScript.includes("mapDiscordHttps"), "force script rewrites discord:→https instead of swallowing");
assert.ok(forceScript.includes("readyState: 3") || forceScript.includes("readyState:3"), "RPC WebSocket block must not throw");
const script = NavcomLogin.discordBrowserFallbackScript();
assert.ok(script.includes("querySelectorAll"));
assert.ok(script.includes("continue in"));
assert.ok(script.includes("MutationObserver"));
assert.ok(script.includes("setInterval"));
assert.ok(script.includes("shadowRoot"));
assert.ok(script.includes("__sentryOverlayDiscordForce"));
assert.ok(script.includes("setTimeout"));
assert.ok(script.includes("8000"));
assert.ok(script.includes("msLaunchUri"));
assert.ok(script.includes(String(NavcomLogin.DISCORD_BROWSER_FALLBACK_DURATION_MS)));
assert.ok(script.includes(String(NavcomLogin.DISCORD_BROWSER_FALLBACK_INTERVAL_MS)));
assert.ok(NavcomLogin.DISCORD_BROWSER_FALLBACK_DURATION_MS >= 15000);
assert.ok(NavcomLogin.DISCORD_BROWSER_FALLBACK_INTERVAL_MS <= 500);

const discordWc = new EventEmitter();
discordWc.getURL = () => "https://discord.com/login";
let discordRuns = 0;
const detachFallback = NavcomLogin.attachDiscordBrowserFallback(discordWc, {
  execute: () => {
    discordRuns += 1;
    return "";
  },
});
assert.ok(discordRuns >= 1, "inject continue-in-browser immediately on Discord login");
const afterAttach = discordRuns;
detachFallback();
discordWc.emit("did-finish-load");
assert.strictEqual(discordRuns, afterAttach, "detach Discord fallback watcher");

const sentryWc = new EventEmitter();
sentryWc.getURL = () => overlay;
let sentryRuns = 0;
NavcomLogin.attachDiscordBrowserFallback(sentryWc, {
  execute: () => {
    sentryRuns += 1;
    return "";
  },
});
sentryWc.emit("dom-ready");
assert.strictEqual(sentryRuns, 0, "do not inject Discord fallback on NAVCOM/SENTRY pages");

const frame = NavcomLogin.navigationTarget({ url: "discord://-/", isMainFrame: false });
assert.strictEqual(frame.url, "discord://-/");
assert.strictEqual(frame.isMainFrame, false);

const wc = new EventEmitter();
wc.getURL = () => "https://sentry.wildknightsquadron.com/intel.html";
const seen = [];
const detach = NavcomLogin.attachNavigationWatch(wc, (url) => seen.push(url));
for (const name of NavcomLogin.NAV_EVENTS) {
  assert.ok(
    NavcomLogin.NAV_EVENTS.includes(name),
    "login window watches " + name
  );
  wc.emit(name, {}, `${api}/oauth/done?pickup=${name}`);
}
wc.emit("did-finish-load");
assert.ok(seen.includes(`${api}/oauth/done?pickup=will-navigate`));
assert.ok(seen.includes(`${api}/oauth/done?pickup=did-navigate-in-page`));
assert.ok(seen.includes(`${api}/intel.html`));
detach();
wc.emit("will-navigate", {}, `${api}/oauth/done?pickup=after-detach`);
assert.ok(!seen.includes(`${api}/oauth/done?pickup=after-detach`));

const mainJs = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
assert.ok(mainJs.includes('require("./navcom-login")'), "main uses navcom-login helper");
assert.ok(mainJs.includes("NavcomLogin.loginPartition()"), "login window uses helper partition");
assert.ok(mainJs.includes("NavcomLogin.loginWindowOptions"), "login uses Linux-safe window options helper");
assert.ok(mainJs.includes("ready-to-show"), "login shows after ready-to-show");
assert.ok(!/partition:\s*"persist:sentry-navcom"/.test(mainJs), "do not persist SENTRY-Web cookies for Overlay login");
assert.ok(mainJs.includes("setWindowOpenHandler"), "OAuth popups stay in the login window");
assert.ok(mainJs.includes("clearStorageData"), "clear in-memory login storage each sign-in");
assert.ok(mainJs.includes("will-navigate"), "watch will-navigate in addition to redirects");
assert.ok(mainJs.includes("will-frame-navigate"), "deny discord: in iframes too");
assert.ok(mainJs.includes("loginNavigationDecision"), "protocol vs stay-in-window decisions");
assert.ok(mainJs.includes("discordBrowserForceScript"), "force in-browser Discord before Continue in browser exists");
assert.ok(mainJs.includes("navcom-login-preload.js"), "document-start Discord force preload");
assert.ok(mainJs.includes("installDiscordWebHandoffBlocks"), "block Discord localhost RPC");
assert.ok(mainJs.includes("overlayLoginUserAgent"), "strip Electron from login UA");
assert.ok(mainJs.includes("forced Discord in-browser OAuth"));
assert.ok(fs.existsSync(path.join(__dirname, "../src/main/navcom-login-preload.js")), "login preload exists");
assert.ok(mainJs.includes("did-fail-load"), "recover when discord: fails to load");
assert.ok(mainJs.includes("blocked Discord app protocol"), "log Discord protocol intercept");
assert.ok(mainJs.includes("registerPrivilegedDiscordSchemes"), "register discord: before app ready");
assert.ok(mainJs.includes("registerOverlayProtocolClient"), "register sentry-overlay protocol client");
assert.ok(mainJs.includes("requestSingleInstanceLock"), "second instance delivers overlay protocol URLs");
assert.ok(mainJs.includes("installDiscordProtocolHandlers"), "session-level discord: handler");
assert.ok(mainJs.includes("pickupFromAnyUrl"), "https and sentry-overlay pickup");
assert.ok(!mainJs.includes("choose Continue in browser if Discord asks"), "do not tell the user to hunt Continue in browser");

const manyWc = new EventEmitter();
manyWc.getURL = () => "https://discord.com/oauth2/authorize?client_id=1";
let manyRuns = 0;
const detachMany = NavcomLogin.attachDiscordBrowserFallback(manyWc, {
  intervalMs: 20,
  durationMs: 80,
  execute: () => {
    manyRuns += 1;
    return manyRuns === 2 ? "click" : "";
  },
});
assert.ok(manyRuns >= 1, "first inject does not wait 12s");

function later(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

later(90)
  .then(() => {
    assert.ok(manyRuns >= 3, "repeat continue-in-browser inject while Discord interstitial is up");
    const afterLoop = manyRuns;
    detachMany();
    return later(40).then(() => {
      assert.strictEqual(manyRuns, afterLoop, "detach stops fallback loop");
      
assert.strictEqual(
  NavcomLogin.canonicalDiscordAuthorizeUrl("https://discord.com/api/v10/oauth2/authorize?client_id=1&response_type=code"),
  "https://discord.com/oauth2/authorize?client_id=1&response_type=code"
);
assert.strictEqual(
  NavcomLogin.canonicalDiscordAuthorizeUrl("https://discord.com/oauth2/authorize?client_id=1"),
  "https://discord.com/oauth2/authorize?client_id=1"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(
    "https://discord.com/api/v10/oauth2/authorize?client_id=1&response_type=code",
    overlay
  ).action,
  "rewrite"
);
assert.strictEqual(
  NavcomLogin.loginNavigationDecision(
    "https://discord.com/api/v10/oauth2/authorize?client_id=1&response_type=code",
    overlay
  ).url,
  "https://discord.com/oauth2/authorize?client_id=1&response_type=code"
);
assert.ok(NavcomLogin.isNavcomDiscordStartUrl("https://navcom.ai/login/discord?next=/oauth/resume/x"));
assert.ok(!NavcomLogin.isNavcomDiscordStartUrl("https://navcom.ai/login"));



// --- 0.1.92 Linux: system-browser handoff (no in-window Discord intercept) ---
assert.strictEqual(NavcomLogin.prefersBrowserHandoff("linux"), true);
assert.strictEqual(NavcomLogin.prefersBrowserHandoff("win32"), true);
assert.strictEqual(NavcomLogin.prefersExternalDiscordOAuth("linux"), true);
assert.strictEqual(NavcomLogin.prefersExternalDiscordOAuth("win32"), true);
assert.ok(NavcomLogin.isDiscordOAuthNavigation("https://discord.com/oauth2/authorize?client_id=1"));
assert.ok(NavcomLogin.isDiscordOAuthNavigation("discord://-/oauth2/authorize?client_id=1"));
assert.ok(!NavcomLogin.isDiscordOAuthNavigation("https://navcom.ai/login"));

assert.strictEqual(
  NavcomLogin.discordExternalAuthorizeUrl(
    "https://discord.com/api/v10/oauth2/authorize?client_id=1&response_type=code",
    ""
  ),
  "https://discord.com/oauth2/authorize?client_id=1&response_type=code"
);
assert.strictEqual(
  NavcomLogin.discordExternalAuthorizeUrl("discord://-/oauth2/authorize?client_id=9&response_type=code", ""),
  "https://discord.com/oauth2/authorize?client_id=9&response_type=code"
);

const linuxDecision = NavcomLogin.loginNavigationDecision(
  "https://discord.com/api/v10/oauth2/authorize?client_id=1&response_type=code",
  overlay,
  "https://navcom.ai/login",
  "",
  { platform: "linux" }
);
assert.strictEqual(linuxDecision.action, "rewrite", "in-window Discord decision unused on Linux; no external intercept");
assert.strictEqual(linuxDecision.url, "https://discord.com/oauth2/authorize?client_id=1&response_type=code");

const winRewrite = NavcomLogin.loginNavigationDecision(
  "https://discord.com/api/v10/oauth2/authorize?client_id=1&response_type=code",
  overlay,
  "https://navcom.ai/login",
  "",
  { platform: "win32" }
);
assert.strictEqual(winRewrite.action, "rewrite");
assert.strictEqual(winRewrite.url, "https://discord.com/oauth2/authorize?client_id=1&response_type=code");

const linuxNavcom = NavcomLogin.loginNavigationDecision(
  "https://navcom.ai/login/discord?next=/x",
  overlay,
  overlay,
  "",
  { platform: "linux" }
);
assert.strictEqual(linuxNavcom.action, "allow", "NAVCOM page is not bounced");

const html = NavcomLogin.continueInBrowserHtml();
assert.ok(/Continue in your browser/i.test(html));
assert.ok(/Open browser again/i.test(html));
assert.ok(/Cancel/i.test(html));
assert.ok(html.includes("linux-login-cancel"));
assert.ok(html.includes("linux-login-open"));
assert.ok(!/>\s*Discord\s*</i.test(html), "continue page must not be titled bare Discord");
assert.ok(/^data:text\/html/.test(NavcomLogin.continueInBrowserDataUrl()));

assert.ok(!mainJs.includes("openDiscordExternally"));
assert.ok(mainJs.includes("prefersBrowserHandoff"));
assert.ok(mainJs.includes("linux-auth-handoff"));
assert.ok(mainJs.includes("linux-login-preload.js"));
assert.ok(mainJs.includes("{ platform: process.platform }"));

console.log("navcom login tests passed");
console.log("# done test_navcom_login.js");
    });
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
