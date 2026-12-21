// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Overlay NAVCOM-ID sign-in helpers.
 *
 * Sign in starts at sentry-api `/oauth/login?client=overlay` and correctly
 * opens **navcom.ai** (NAVCOM-ID) in the Overlay BrowserWindow — not
 * SENTRY-Web. Overlay does not own the NAVCOM chooser UI
 * (that page is server-side). Complete only after sentry-api redirects to
 * `/oauth/done?pickup=` (or `sentry-overlay://oauth/done?pickup=` if
 * NAVCOM later issues that return).
 *
 * A persistent partition can reuse SENTRY-Web cookies/HTML cache and turn
 * the popup into a website session. Keep an in-memory partition and bounce
 * stray same-origin SENTRY-Web pages back to `/oauth/login?client=overlay`.
 * Never bounce navcom.ai, Discord https, `/oauth/callback`, or `/oauth/done`.
 *
 * **Linux (0.1.92+):** Do **not** load sentry-api / navcom.ai / Discord in
 * Overlay. Sign-in opens the system browser at
 * `/oauth/login?client=overlay&handoff=&hc=&port=` and Overlay polls
 * `POST /api/v1/auth/handoff` while a loopback `127.0.0.1:<port>/done`
 * waiter can trigger an immediate poll. Pickup redeems through the same
 * `/oauth/done?pickup=` path as Windows. 0.1.91 opened only Discord
 * authorize via `openExternal`; navcom.ai cookies stayed in the Electron
 * partition and the Firefox callback failed the security check. 0.1.88–0.1.90
 * tried in-window Discord (unparent, inert stub, blank watchdog).
 *
 * **Windows (0.1.97+):** same system-browser handoff as Linux. 0.1.82–0.1.96
 * kept Discord web OAuth in the Overlay login window (blank popup). Legacy notes: Discord's
 * authorize/login page always tries `discord:` so Windows will launch
 * Discord.exe. Register `discord:` as an in-process scheme, deny OS handoff,
 * block Discord RPC on localhost:6463-6472, and force Discord's own in-page
 * continuation immediately. Prefer an inert HTML stub for discord: iframe
 * probes; only loadURL https when the main frame is still on discord:/blank.
 */

const LOGIN_PARTITION = "sentry-navcom-login";
const OVERLAY_PROTOCOL = "sentry-overlay:";
const DISCORD_BROWSER_FALLBACK_DURATION_MS = 30000;
const DISCORD_BROWSER_FALLBACK_INTERVAL_MS = 250;

const NAV_EVENTS = [
  "will-redirect",
  "will-navigate",
  "did-navigate",
  "did-navigate-in-page",
  "did-redirect-navigation",
  "did-frame-navigate",
  "did-start-navigation",
];

const DISCORD_APP_SCHEMES = [
  "discord",
  "discord-ptb",
  "discord-canary",
  "discord-development",
  "com.hammerandchisel.discord",
];

const DISCORD_APP_PROTOCOL_RE = /^(discord(?:-ptb|-canary|-development)?|com\.hammerandchisel\.discord):/i;
const INTERNAL_WEB_PROTOCOLS = new Set(["http:", "https:", "about:", "blob:", "data:"]);

function overlayLoginUrl(apiBase) {
  return `${String(apiBase || "").replace(/\/+$/, "")}/oauth/login?client=overlay`;
}

function pickupUrl(apiBase) {
  return `${String(apiBase || "").replace(/\/+$/, "")}/api/v1/auth/pickup`;
}

function loginPartition() {
  return LOGIN_PARTITION;
}

function overlayProtocol() {
  return OVERLAY_PROTOCOL;
}

function isPersistentPartition(name) {
  return String(name || "").startsWith("persist:");
}

function looksLikeAbsoluteUrl(value) {
  return typeof value === "string" && /^[a-z][a-z0-9+.-]*:/i.test(value);
}

function urlFromNavArgs(args) {
  const list = Array.isArray(args) ? args : [args];
  let fallback = "";
  for (const arg of list) {
    const candidates = [];
    if (typeof arg === "string") candidates.push(arg);
    if (arg && typeof arg === "object") {
      if (typeof arg.url === "string") candidates.push(arg.url);
      if (typeof arg.redirectURL === "string") candidates.push(arg.redirectURL);
    }
    for (const value of candidates) {
      if (!value) continue;
      if (/^https?:\/\//i.test(value)) return value;
      if (!fallback && looksLikeAbsoluteUrl(value)) fallback = value;
    }
  }
  return fallback;
}

function protocolOf(value) {
  const raw = String(value || "").trim();
  try {
    return new URL(raw).protocol.toLowerCase();
  } catch {
    const match = raw.match(/^([a-z][a-z0-9+.-]*):/i);
    return match ? `${match[1].toLowerCase()}:` : "";
  }
}

function parseHttpUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url;
  } catch {
    return null;
  }
}

function isOAuthPath(url, name) {
  const parsed = typeof url === "string" ? parseHttpUrl(url) : url;
  if (!parsed) return false;
  return new RegExp(`/oauth/${name}/?$`, "i").test(parsed.pathname);
}

function pickupFromUrl(value) {
  const parsed = parseHttpUrl(value);
  if (!parsed || !isOAuthPath(parsed, "done")) return "";
  return String(parsed.searchParams.get("pickup") || "").trim();
}

function isOverlayProtocolUrl(value) {
  return /^sentry-overlay:/i.test(String(value || "").trim());
}

function nestedHttpsFromOverlayProtocol(value) {
  const raw = String(value || "").trim();
  const match = raw.match(/^sentry-overlay:(?:\/\/)?(https?:\/\/\S+)$/i);
  return match ? match[1] : "";
}

function pickupFromOverlayProtocol(value) {
  const nested = nestedHttpsFromOverlayProtocol(value);
  if (nested) return pickupFromUrl(nested);
  const raw = String(value || "").trim();
  if (!isOverlayProtocolUrl(raw)) return "";
  const rest = raw.replace(/^sentry-overlay:[/]*/i, "").replace(/^\/+/, "");
  try {
    const url = new URL(`https://overlay.invalid/${rest}`);
    if (!/\/oauth\/done\/?$/i.test(`/${url.pathname}`.replace(/\/+/g, "/"))) return "";
    return String(url.searchParams.get("pickup") || "").trim();
  } catch {
    return "";
  }
}

function pickupFromAnyUrl(value) {
  return pickupFromUrl(value) || pickupFromOverlayProtocol(value);
}

function isOverlayDoneUrl(value) {
  if (pickupFromOverlayProtocol(value)) return true;
  const parsed = parseHttpUrl(value);
  return Boolean(parsed && isOAuthPath(parsed, "done"));
}

function urlFromArgv(argv) {
  const list = Array.isArray(argv) ? argv : [];
  for (const arg of list) {
    const value = String(arg || "").trim();
    if (!value) continue;
    if (pickupFromAnyUrl(value)) return value;
    if (isOverlayProtocolUrl(value)) return value;
    const parsed = parseHttpUrl(value);
    if (parsed && (isOAuthPath(parsed, "done") || isOAuthPath(parsed, "callback"))) return value;
  }
  return "";
}

function sameHttpUrl(a, b) {
  const left = parseHttpUrl(a);
  const right = parseHttpUrl(b);
  if (!left || !right) return false;
  return left.origin === right.origin
    && left.pathname === right.pathname
    && left.search === right.search;
}

function shouldOpenInLoginWindow(value) {
  return Boolean(parseHttpUrl(value));
}

function isDiscordWebHost(hostname) {
  return /^(?:ptb\.|canary\.|www\.)?discord(?:app)?\.com$/i.test(String(hostname || ""));
}

function isDiscordWebUrl(value) {
  const parsed = parseHttpUrl(value);
  return Boolean(parsed && isDiscordWebHost(parsed.hostname));
}

function isDiscordAppProtocol(value) {
  return DISCORD_APP_PROTOCOL_RE.test(String(value || "").trim());
}

function isAppProtocolUrl(value) {
  const protocol = protocolOf(value);
  return Boolean(protocol) && !INTERNAL_WEB_PROTOCOLS.has(protocol) && protocol !== OVERLAY_PROTOCOL;
}

function discordHttpsHostForProtocol(protocolName) {
  const name = String(protocolName || "").toLowerCase().replace(/:$/, "");
  if (name === "discord-ptb") return "ptb.discord.com";
  if (name === "discord-canary") return "canary.discord.com";
  return "discord.com";
}

/**
 * Map `discord://-/oauth2/authorize?...` (and similar app-protocol URLs)
 * back to the web Discord authorize/login URL so Electron never hands the
 * OAuth redirect to the installed Discord app.
 */
function discordHttpsFromAppUrl(value) {
  const raw = String(value || "").trim();
  const match = raw.match(/^(discord(?:-ptb|-canary|-development)?|com\.hammerandchisel\.discord):(?:\/\/)?(.*)$/i);
  if (!match) return "";
  const host = discordHttpsHostForProtocol(match[1]);
  let rest = String(match[2] || "");
  if (/^https?:\/\//i.test(rest)) {
    const parsed = parseHttpUrl(rest);
    return parsed && isDiscordWebHost(parsed.hostname) ? parsed.href : "";
  }
  rest = rest.replace(/^\/+/, "");
  rest = rest.replace(/^-(?:\/|$)/, "");
  rest = rest.replace(/^\/+/, "");
  if (!rest) return "";
  if (/^(?:ptb\.|canary\.|www\.)?discord(?:app)?\.com(?:[/:?]|$)/i.test(rest)) {
    const parsed = parseHttpUrl(`https://${rest}`);
    return parsed && isDiscordWebHost(parsed.hostname) ? parsed.href : "";
  }
  if (/^(oauth2|login|handoff|authorize|register|invite|app)\b/i.test(rest)) {
    return `https://${host}/${rest}`;
  }
  if (/^api\/v\d+\/oauth2\/(authorize|token|token\/revoke)\b/i.test(rest)) {
    return `https://${host}/${rest}`;
  }
  return "";
}

function overlayLoginUserAgent(value) {
  const raw = String(value || "");
  const stripped = raw
    .replace(/\s*Electron\/[\w.+-]+/gi, "")
    .replace(/\s*SENTRY Overlay\/[\w.+-]+/gi, "")
    .trim();
  return stripped || raw;
}

/**
 * NAVCOM-ID login BrowserWindow options.
 *
 * Windows keeps the Overlay parent so the OAuth popup stays grouped.
 * Linux (Plasma/Wayland) must not parent: a child window is blank and can
 * crash. show:false + ready-to-show and sandbox:false match other Overlay
 * windows (0.1.82–84 OAuth hardening). Do not force
 * ELECTRON_OZONE_PLATFORM_HINT here.
 */
function loginWindowOptions(opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const platform = options.platform == null
    ? (typeof process !== "undefined" ? process.platform : "")
    : options.platform;
  const parent = options.parent;
  const preload = options.preload;
  const partition = options.partition;
  const webPreferences = {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: false,
    // Wayland/Plasma: throttling a show:false OAuth popup can leave Discord
    // painted as a black titled window after ready-to-show .
    backgroundThrottling: false,
    partition,
  };
  if (preload) webPreferences.preload = preload;
  const out = {
    width: Number(options.width) > 0 ? Number(options.width) : 720,
    height: Number(options.height) > 0 ? Number(options.height) : 780,
    modal: false,
    autoHideMenuBar: true,
    backgroundColor: "#0d1b2a",
    show: false,
    webPreferences,
  };
  if (String(platform) !== "linux" && parent) out.parent = parent;
  return out;
}

function isDiscordAuthorizePath(pathname) {
  const path = String(pathname || "").toLowerCase();
  return path === "/oauth2/authorize"
    || path.startsWith("/oauth2/authorize/")
    || path === "/api/oauth2/authorize"
    || path.startsWith("/api/oauth2/authorize/")
    || /^\/api\/v\d+\/oauth2\/authorize\/?$/.test(path)
    || path.startsWith("/api/v") && path.includes("/oauth2/authorize")
    || path === "/authorize"
    || path.startsWith("/authorize/");
}

function isDiscordNativeHandoffUrl(value) {
  const parsed = parseHttpUrl(value);
  if (!parsed || !isDiscordWebHost(parsed.hostname)) return false;
  const path = parsed.pathname.toLowerCase();
  return path === "/handoff"
    || path.startsWith("/handoff/")
    || path === "/open"
    || path.startsWith("/open/")
    || path === "/app"
    || path.startsWith("/app/");
}

function discordWebAuthorizeUrl(value) {
  const fromApp = discordHttpsFromAppUrl(value);
  const href = fromApp || String(value || "").trim();
  const parsed = parseHttpUrl(href);
  if (!parsed || !isDiscordWebHost(parsed.hostname)) return "";
  if (isDiscordAuthorizePath(parsed.pathname)) return parsed.href;
  if ((/^\/login\/?$/i.test(parsed.pathname) || parsed.pathname.toLowerCase().startsWith("/login/"))
    && /oauth2\/authorize/i.test(parsed.search)) {
    return parsed.href;
  }
  const redirectTo = parsed.searchParams.get("redirect_to") || parsed.searchParams.get("redirectTo") || "";
  if (redirectTo && /oauth2\/authorize/i.test(redirectTo)) {
    try {
      const inner = new URL(redirectTo, parsed.origin);
      if (isDiscordWebHost(inner.hostname) && isDiscordAuthorizePath(inner.pathname)) return inner.href;
    } catch {
 /* ignore */
    }
  }
  return "";
}

function authorizeUrlFromHandoff(value) {
  const parsed = parseHttpUrl(value);
  if (!parsed) return "";
  for (const key of ["redirect_to", "redirectTo", "redirect_uri", "url", "return_to"]) {
    const raw = parsed.searchParams.get(key);
    if (!raw) continue;
    const found = discordWebAuthorizeUrl(raw);
    if (found) return found;
  }
  return "";
}

/**
 * Prefer the public web authorize URL Discord actually paints:
 * https://discord.com/oauth2/authorize?... (not /api/vN/..., not discord:).
 * NAVCOM redirects through /api/v10/oauth2/authorize first; staying there or
 * hitting discord: left Overlay on a blank titled window the moment maintainer
 * clicked Log in with Discord .
 */
function canonicalDiscordAuthorizeUrl(value) {
  const fromApp = discordHttpsFromAppUrl(value);
  const href = fromApp || String(value || "").trim();
  const parsed = parseHttpUrl(href);
  if (!parsed || !isDiscordWebHost(parsed.hostname)) return "";
  const path = parsed.pathname || "";
  const isAuthorize = isDiscordAuthorizePath(path)
    || /\/oauth2\/authorize\/?$/i.test(path);
  if (!isAuthorize) {
    // /login?redirect_to=/oauth2/authorize... already handled by discordWebAuthorizeUrl
    return discordWebAuthorizeUrl(href) || "";
  }
  const host = discordHttpsHostForProtocol(
    /ptb/i.test(parsed.hostname) ? "discord-ptb"
      : /canary/i.test(parsed.hostname) ? "discord-canary"
        : "discord"
  );
  const q = parsed.search || "";
  return `https://${host}/oauth2/authorize${q}`;
}

function rememberDiscordAuthorizeUrl(value, previous) {
  const found = canonicalDiscordAuthorizeUrl(value) || discordWebAuthorizeUrl(value);
  return found || previous || "";
}

function isNavcomDiscordStartUrl(value) {
  const parsed = parseHttpUrl(value);
  if (!parsed) return false;
  if (!/(?:^|\.)navcom\.ai$/i.test(parsed.hostname)) return false;
  return /^\/login\/discord\/?$/i.test(parsed.pathname);
}

function discordHandoffEscapeUrl(currentUrl, rememberedAuthorizeUrl) {
  const remembered = discordWebAuthorizeUrl(rememberedAuthorizeUrl) || String(rememberedAuthorizeUrl || "").trim();
  if (isDiscordNativeHandoffUrl(currentUrl)) {
    return authorizeUrlFromHandoff(currentUrl) || remembered || "";
  }
  const fromApp = discordHttpsFromAppUrl(currentUrl);
  if (fromApp) return discordWebAuthorizeUrl(fromApp) || fromApp;
  return "";
}

function shouldBlockDiscordRpc(value) {
  return /^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\]):(646[3-9]|647[0-2])(?:[/?#]|$)/i.test(String(value || ""));
}

function isDiscordNativeOpenDelay(ms) {
  const delay = Number(ms);
  if (!Number.isFinite(delay)) return false;
  return (delay >= 8000 && delay <= 20000) || (delay >= 50000 && delay <= 180000);
}

function privilegedDiscordSchemes() {
  // registerSchemesAsPrivileged is all-or-nothing and may reject dotted
  // iOS-style schemes; keep Windows `discord:` + Overlay return working.
  return ["discord", "discord-ptb", "discord-canary", "discord-development", "sentry-overlay"].map((scheme) => ({
    scheme,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      bypassCSP: true,
    },
  }));
}

function registerPrivilegedDiscordSchemes(protocolApi) {
  if (!protocolApi || typeof protocolApi.registerSchemesAsPrivileged !== "function") return false;
  protocolApi.registerSchemesAsPrivileged(privilegedDiscordSchemes());
  return true;
}

function registerOverlayProtocolClient(appApi, options) {
  if (!appApi || typeof appApi.setAsDefaultProtocolClient !== "function") return false;
  const opts = options || {};
  try {
    if (opts.defaultApp && opts.execPath && opts.scriptPath) {
      return Boolean(appApi.setAsDefaultProtocolClient("sentry-overlay", opts.execPath, [opts.scriptPath]));
    }
    return Boolean(appApi.setAsDefaultProtocolClient("sentry-overlay"));
  } catch {
    return false;
  }
}

/**
 * Build the in-process response for a `discord:` (etc.) request.
 *
 * Discord authorize pages probe `discord:` from hidden iframes (CSP frame-src
 * lists `discord:`). A 302/HTML hop here is fine for an iframe, but callers
 * must NOT loadURL the main BrowserWindow on every probe — that reloads the
 * Discord SPA mid-boot and leaves a blank window titled "Discord"
 * ( on 0.1.89). Always return a dark inert HTML stub (never empty
 * 204 — that blanked main-frame discord: navigations on 0.1.88). Main-frame
 * recovery uses will-navigate rewrite + guarded notify loadURL.
 */
function discordProtocolStubHtml() {
  return "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title></title></head>"
    + "<body style=\"background:#0d1b2a;margin:0\"></body></html>";
}

function discordProtocolHopHtml(httpsUrl) {
  const https = String(httpsUrl || "").trim();
  const escapeAttr = (value) => String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<!DOCTYPE html><html><head><meta charset="utf-8">`
    + `<meta http-equiv="refresh" content="0;url=${escapeAttr(https)}">`
    + `<title>Continue Discord sign-in</title></head>`
    + `<body style="background:#0d1b2a;color:#9fb3c8;font:14px sans-serif;padding:24px">`
    + `Continuing Discord sign-in in Overlay…`
    + `<script>location.replace(${JSON.stringify(https)})</script>`
    + `</body></html>`;
}

function discordProtocolResponse(requestUrl, options) {
  const url = String(requestUrl || "").trim();
  const https = discordHttpsFromAppUrl(url);
  const opts = options && typeof options === "object" ? options : {};
  // Default: inert stub so iframe probes do not navigate. Opt into hop only
  // when the caller knows this is a main-frame recovery document.
  const hop = Boolean(opts.hop) && Boolean(https);
  const html = hop ? discordProtocolHopHtml(https) : discordProtocolStubHtml();
  if (typeof Response === "function") {
    return {
      https: https || "",
      response: new Response(html, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    };
  }
  return {
    https: https || "",
    response: {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: html,
    },
  };
}

/**
 * True when the login BrowserWindow main frame still needs a discord:→https
 * recovery loadURL. False when Discord https is already showing (iframe probe).
 */
function shouldLoadDiscordHttpsFromProtocolNotify(currentUrl, mappedHttps) {
  const mapped = String(mappedHttps || "").trim();
  if (!mapped) return false;
  const current = String(currentUrl || "").trim();
  if (!current || current === "about:blank") return true;
  if (isDiscordAppProtocol(current) || isOverlayProtocolUrl(current)) return true;
  if (isDiscordWebUrl(current)) return false;
  return true;
}

function installDiscordProtocolHandlers(protocolApi, onRequest) {
  if (!protocolApi || typeof protocolApi.handle !== "function") return () => {};
  const notify = typeof onRequest === "function" ? onRequest : () => {};
  for (const scheme of DISCORD_APP_SCHEMES) {
    try {
      if (typeof protocolApi.unhandle === "function") {
        try { protocolApi.unhandle(scheme); } catch { /* not registered */ }
      }
      protocolApi.handle(scheme, (request) => {
        const url = request && request.url ? String(request.url) : "";
        const built = discordProtocolResponse(url);
        try { notify(url, built.https || ""); } catch { /* ignore */ }
        return built.response;
      });
    } catch {
      /* scheme already handled or invalid on this Electron */
    }
  }
  return () => {
    for (const scheme of DISCORD_APP_SCHEMES) {
      try {
        if (typeof protocolApi.unhandle === "function") protocolApi.unhandle(scheme);
      } catch {
 /* ignore */
      }
    }
  };
}

function installDiscordWebHandoffBlocks(ses, onBlocked) {
  if (!ses || !ses.webRequest || typeof ses.webRequest.onBeforeRequest !== "function") return () => {};
  const notify = typeof onBlocked === "function" ? onBlocked : () => {};
  const listener = (details, callback) => {
    const url = details && details.url ? String(details.url) : "";
    if (shouldBlockDiscordRpc(url)) {
      try { notify(url); } catch { /* ignore */ }
      callback({ cancel: true });
      return;
    }
    callback({});
  };
  try {
    ses.webRequest.onBeforeRequest({
      urls: [
        "*://127.0.0.1/*",
        "*://localhost/*",
        "*://[::1]/*",
        "ws://127.0.0.1:*/*",
        "ws://localhost:*/*",
        "wss://127.0.0.1:*/*",
        "wss://localhost:*/*",
      ],
    }, listener);
  } catch {
    return () => {};
  }
  return () => {
    try { ses.webRequest.onBeforeRequest(null); } catch { /* ignore */ }
  };
}

/**
 * Runs at document-start. Discord's "Continue in browser" control is often
 * not in the DOM until the native-open timer (~1–2 min) fires, so do not
 * wait for a clickable label. Block discord: / RPC, and collapse that timer
 * so Discord's own in-page continuation runs immediately.
 */
function installDiscordBrowserForce() {
  if (globalThis.__sentryOverlayDiscordForce) return "ready";
  globalThis.__sentryOverlayDiscordForce = true;
  const blocked = (u) => /^(discord(?:-ptb|-canary|-development)?|com\.hammerandchisel\.discord):/i.test(String(u || ""));
  const rpc = (u) => /^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\]):(646[3-9]|647[0-2])(?:[/?#]|$)/i.test(String(u || ""));
  const nativeDelay = (ms) => {
    const delay = Number(ms);
    return (delay >= 8000 && delay <= 20000) || (delay >= 50000 && delay <= 180000);
  };
  function mapDiscordHttps(value) {
    const raw = String(value || "").trim();
    const match = raw.match(/^(discord(?:-ptb|-canary|-development)?|com\.hammerandchisel\.discord):(?:\/\/)?(.*)$/i);
    if (!match) return "";
    const scheme = String(match[1] || "").toLowerCase();
    let host = "discord.com";
    if (scheme === "discord-ptb") host = "ptb.discord.com";
    else if (scheme === "discord-canary") host = "canary.discord.com";
    let rest = String(match[2] || "");
    if (/^https?:\/\//i.test(rest)) return rest;
    rest = rest.replace(/^\/+/, "").replace(/^-(?:\/|$)/, "").replace(/^\/+/, "");
    if (!rest) return "";
    if (/^(?:ptb\.|canary\.|www\.)?discord(?:app)?\.com(?:[/:?]|$)/i.test(rest)) {
      return `https://${rest}`;
    }
    if (/^(oauth2|login|handoff|authorize|register|invite|app|api)\b/i.test(rest)) {
      return `https://${host}/${rest}`;
    }
    return "";
  }
  function remember(url) {
    try {
      const href = String(url || "");
      if (blocked(href) || /oauth2\/authorize/i.test(href)) globalThis.__sentryOverlayBlockedDiscord = href;
    } catch {
 /* ignore */
    }
  }
  try {
    const proto = Location.prototype;
    ["assign", "replace"].forEach((method) => {
      const orig = proto[method];
      if (typeof orig !== "function") return;
      proto[method] = function (url) {
        remember(url);
        if (blocked(url)) {
          const https = mapDiscordHttps(url);
          if (https) return orig.call(this, https);
          return;
        }
        return orig.call(this, url);
      };
    });
    const desc = Object.getOwnPropertyDescriptor(proto, "href");
    if (desc && desc.set && desc.get) {
      Object.defineProperty(proto, "href", {
        configurable: true,
        enumerable: true,
        get() { return desc.get.call(this); },
        set(v) {
          remember(v);
          if (blocked(v)) {
            const https = mapDiscordHttps(v);
            if (https) return desc.set.call(this, https);
            return;
          }
          return desc.set.call(this, v);
        },
      });
    }
  } catch {
    /* Location may be frozen */
  }
  try {
    const rawOpen = globalThis.open;
    globalThis.open = function (url) {
      remember(url);
      if (blocked(url) || rpc(url)) return null;
      return rawOpen.apply(this, arguments);
    };
  } catch {
 /* ignore */
  }
  try {
    const rawTimeout = globalThis.setTimeout.bind(globalThis);
    globalThis.setTimeout = function (fn, delay) {
      const rest = Array.prototype.slice.call(arguments, 2);
      if (typeof fn === "function" && nativeDelay(delay)) return rawTimeout(fn, 0, ...rest);
      return rawTimeout(fn, delay, ...rest);
    };
  } catch {
 /* ignore */
  }
  try {
    const RawWS = globalThis.WebSocket;
    if (RawWS) {
      const Wrapped = function (url, protocols) {
        if (rpc(url)) {
          // Do not throw — an uncaught RPC probe can abort Discord's SPA boot
          // and leave Overlay on a blank titled Discord window .
          const closed = {
            readyState: 3,
            close() {},
            send() {},
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent() { return false; },
          };
          return closed;
        }
        return protocols === undefined ? new RawWS(url) : new RawWS(url, protocols);
      };
      Wrapped.prototype = RawWS.prototype;
      globalThis.WebSocket = Wrapped;
    }
  } catch {
 /* ignore */
  }
  try {
    document.addEventListener("click", (event) => {
      const a = event.target && event.target.closest && event.target.closest("a[href]");
      if (a && blocked(a.href)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
  } catch {
 /* ignore */
  }
  try {
    if (typeof navigator !== "undefined" && navigator.msLaunchUri) {
      navigator.msLaunchUri = function (_url, _ok, fail) {
        if (typeof fail === "function") fail();
      };
    }
  } catch {
 /* ignore */
  }
  return "forced";
}

function discordBrowserForceScript() {
  return `(${installDiscordBrowserForce.toString()})()`;
}

function shouldInjectDiscordBrowserFallback(value) {
  const parsed = parseHttpUrl(value);
  if (!parsed || !isDiscordWebHost(parsed.hostname)) return false;
  const path = parsed.pathname.toLowerCase();
  return path === "/login"
    || path.startsWith("/login/")
    || path.startsWith("/oauth2/")
    || /\/oauth2\//.test(path)
    || path.startsWith("/handoff")
    || path === "/open"
    || path === "/authorize"
    || path.startsWith("/authorize/")
    || path.startsWith("/app");
}

function isDiscordBrowserFallbackLabel(text) {
  const label = String(text || "").replace(/\s+/g, " ").trim();
  if (!label || label.length > 120) return false;
  if (/^(authorize|allow|sign in|open discord( app)?|try again|launch discord)$/i.test(label)) return false;
  if (/open (the )?discord( app)?$/i.test(label) && !/browser/i.test(label)) return false;
  if (/try again/i.test(label) && !/browser/i.test(label)) return false;
  if (/having trouble/i.test(label)) return true;
  if (/didn'?t work|taking too long|can'?t open discord|use (the )?(web )?browser/i.test(label)) return true;
  return /continue in (a |your )?browser|continue with (your )?browser|open (discord )?in (your |a )?browser|open discord in (your )?browser|use (the )?browser instead|log in with (your )?browser|already have an account\?.*browser|don'?t have (the )?discord( app)?.*browser|having trouble.*browser/i.test(label);
}

function isDiscordNativeHandoffText(text) {
  const label = String(text || "").replace(/\s+/g, " ").trim();
  if (!label || label.length > 160) return false;
  return /opening discord|launching discord|open the discord app|return to (the )?(app|discord)|waiting for discord|launch app to (auth|continue|sign)/i.test(label);
}

function discordBrowserFallbackScript() {
  return `(() => {
    const force = (${installDiscordBrowserForce.toString()})();
    const matchLabel = ${isDiscordBrowserFallbackLabel.toString()};
    const matchHandoff = ${isDiscordNativeHandoffText.toString()};
    const durationMs = ${DISCORD_BROWSER_FALLBACK_DURATION_MS};
    function nodeLabel(el) {
      if (!el) return "";
      const parts = [];
      try { parts.push(el.getAttribute("aria-label") || ""); } catch (err) { /* ignore */ }
      try { parts.push(el.getAttribute("title") || ""); } catch (err) { /* ignore */ }
      try { parts.push(el.innerText || ""); } catch (err) { /* ignore */ }
      try { parts.push(el.textContent || ""); } catch (err) { /* ignore */ }
      return parts.join(" ").replace(/\\s+/g, " ").trim();
    }
    function collect(root, out) {
      if (!root) return out;
      const nodes = root.querySelectorAll ? root.querySelectorAll("a, button, [role='button'], [role='link'], span, div") : [];
      for (const el of nodes) {
        out.push(el);
        if (el.shadowRoot) collect(el.shadowRoot, out);
      }
      if (root.shadowRoot) collect(root.shadowRoot, out);
      return out;
    }
    function activate(el) {
      const href = (el.href || (el.getAttribute && el.getAttribute("href")) || "").trim();
      if (/^https?:\\/\\//i.test(href) && !/^discord/i.test(href)) {
        window.location.href = href;
        return "navigate";
      }
      const target = (el.closest && el.closest("a, button, [role='button'], [role='link']")) || el;
      try { target.click(); return "click"; } catch (err) { /* ignore */ }
      return "";
    }
    function dismissHandoff() {
      if (!document.body) return "";
      const all = collect(document.documentElement, []);
      let hid = "";
      for (const el of all) {
        const text = nodeLabel(el);
        if (!matchHandoff(text) || text.length > 80) continue;
        const overlay = (el.closest && el.closest("[role='dialog'], [class*='modal'], [class*='layer'], [class*='overlay']")) || el;
        if (!overlay || overlay === document.body || overlay === document.documentElement) continue;
        try { overlay.style.setProperty("display", "none", "important"); hid = "hide"; } catch (err) { /* ignore */ }
      }
      if (hid) {
        try {
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        } catch (err) { /* ignore */ }
      }
      return hid;
    }
    function pick() {
      const nodes = collect(document.documentElement, []);
      for (const el of nodes) {
        const text = nodeLabel(el);
        if (!matchLabel(text)) continue;
        const result = activate(el);
        if (result) return result;
      }
      return dismissHandoff();
    }
    if (window.__sentryOverlayDiscordFallback) {
      return window.__sentryOverlayDiscordFallback.pick() || force || "";
    }
    const started = Date.now();
    const api = { pick };
    window.__sentryOverlayDiscordFallback = api;
    const first = pick();
    const obs = new MutationObserver(() => { pick(); });
    try { obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true }); } catch (err) { /* ignore */ }
    const timer = setInterval(() => {
      if (Date.now() - started > durationMs) {
 try { obs.disconnect(); } catch (err) { /* ignore */ }
 try { clearInterval(timer); } catch (err) { /* ignore */ }
        return;
      }
      pick();
    }, ${DISCORD_BROWSER_FALLBACK_INTERVAL_MS});
    setTimeout(function sentryOverlayDiscordStop() {
 try { obs.disconnect(); } catch (err) { /* ignore */ }
 try { clearInterval(timer); } catch (err) { /* ignore */ }
    }, durationMs);
    return first || force || "";
  })()`;
}

function attachDiscordBrowserFallback(webContents, hooks) {
  if (!webContents) return () => {};
  const execute = hooks && typeof hooks.execute === "function" ? hooks.execute : null;
  const onClicked = hooks && typeof hooks.onClicked === "function" ? hooks.onClicked : null;
  if (!execute) return () => {};
  const intervalMs = hooks && Number(hooks.intervalMs) > 0
    ? Number(hooks.intervalMs)
    : DISCORD_BROWSER_FALLBACK_INTERVAL_MS;
  const durationMs = hooks && Number(hooks.durationMs) > 0
    ? Number(hooks.durationMs)
    : DISCORD_BROWSER_FALLBACK_DURATION_MS;
  let timer = null;
  let stopAt = 0;
  let loopUrl = "";
  let lastResult = "";
  const pageUrl = () => {
    try { return webContents.getURL && webContents.getURL(); } catch { return ""; }
  };
  const run = () => {
    const href = pageUrl();
    if (!shouldInjectDiscordBrowserFallback(href)) return;
    Promise.resolve(execute(discordBrowserForceScript()))
      .then((forced) => {
        if (forced && onClicked && forced !== lastResult && forced !== "ready") {
          lastResult = forced;
          onClicked(forced);
        }
        return execute(discordBrowserFallbackScript());
      })
      .then((result) => {
        if (result && onClicked && result !== lastResult) {
          lastResult = result;
          onClicked(result);
        }
      })
      .catch(() => {});
  };
  const stopLoop = () => {
    if (!timer) return;
    try { clearInterval(timer); } catch { /* ignore */ }
    timer = null;
    loopUrl = "";
  };
  const ensureLoop = () => {
    const href = pageUrl() || "";
    if (!shouldInjectDiscordBrowserFallback(href)) {
      stopLoop();
      return;
    }
    if (href !== loopUrl) {
      loopUrl = href;
      stopAt = Date.now() + durationMs;
      lastResult = "";
    }
    run();
    if (timer) return;
    timer = setInterval(() => {
      if (Date.now() > stopAt) {
        stopLoop();
        return;
      }
      if (!shouldInjectDiscordBrowserFallback(pageUrl())) {
        stopLoop();
        return;
      }
      run();
    }, intervalMs);
  };
  const events = [
    "dom-ready",
    "did-finish-load",
    "did-navigate",
    "did-navigate-in-page",
    "did-frame-finish-load",
    "did-start-navigation",
    "did-start-loading",
  ];
  for (const eventName of events) {
    try { webContents.on(eventName, ensureLoop); } catch { /* ignore */ }
  }
  ensureLoop();
  return () => {
    stopLoop();
    for (const eventName of events) {
      try { webContents.removeListener(eventName, ensureLoop); } catch { /* ignore */ }
    }
  };
}

/**
 * If the login window fell onto a SENTRY-Web page (intel feed, `/login`
 * SPA, or `/oauth/login` without client=overlay), return the Overlay start
 * URL. Leave navcom.ai, Discord, and `/oauth/callback` + `/oauth/done` alone.
 */
function loginWindowTarget(currentUrl, overlayStartUrl) {
  const current = parseHttpUrl(currentUrl);
  const start = parseHttpUrl(overlayStartUrl);
  if (!current || !start || current.origin !== start.origin) return "";
  if (isOAuthPath(current, "done") || isOAuthPath(current, "callback")) return "";
  if (isOAuthPath(current, "login") && current.searchParams.get("client") === "overlay") return "";
  return start.href;
}

function navigationTarget(event, url, extra) {
  let href = typeof url === "string" ? url : "";
  let isMainFrame = true;
  if (extra && typeof extra === "object" && typeof extra.isMainFrame === "boolean") {
    isMainFrame = extra.isMainFrame;
  } else if (typeof extra === "boolean") {
    isMainFrame = extra;
  }
  if (event && typeof event === "object") {
    if (!href && typeof event.url === "string") href = event.url;
    if (typeof event.isMainFrame === "boolean") isMainFrame = event.isMainFrame;
  }
  if (!href) href = urlFromNavArgs([event, url, extra]);
  return { url: href, isMainFrame };
}

/**
 * Overlay must not paint Discord (or navcom.ai) in a login BrowserWindow.
 * Sign-in is a system-browser handoff on Linux (0.1.92+) and Windows (0.1.97+).
 * The in-window Discord path below is legacy (other platforms only).
 */
function prefersBrowserHandoff(platform) {
  // 0.1.97 (Windows blank Discord popup, SynthHoot 2026-10-10): Windows uses the
  // same system-browser handoff as Linux. Discord's web OAuth never renders
  // reliably inside the hardened Overlay login window.
  const p = String(platform || "");
  return p === "linux" || p === "win32";
}

function prefersExternalDiscordOAuth(platform) {
  // Kept as an alias: Linux/Windows never show Discord inside Overlay.
  return prefersBrowserHandoff(platform);
}

/**
 * HTML shown in the Overlay login popup while the system browser owns OAuth.
 * Title must not be bare "Discord".
 */
function continueInBrowserHtml() {
  const btn = "background:#1b3a4b;color:#e8eef5;border:1px solid #3d5a6c;border-radius:6px;padding:8px 12px;cursor:pointer";
  const ghost = "background:transparent;color:#9fb3c8;border:1px solid #3d5a6c;border-radius:6px;padding:8px 12px;cursor:pointer";
  return "<!DOCTYPE html><html><head><meta charset=\"utf-8\">"
    + "<title>SENTRY Overlay — Continue in your browser</title></head>"
    + "<body style=\"background:#0d1b2a;color:#9fb3c8;font:15px/1.45 sans-serif;padding:24px 28px;margin:0\">"
    + "<h2 style=\"color:#e8eef5;margin:0 0 12px\">Continue in your browser…</h2>"
    + "<p>Sign-in opened once in your browser and goes straight to Discord. Click <strong>Authorize</strong> there, then come back here.</p>"
    + "<p id=\"linux-login-error\" style=\"color:#f2b8b5;min-height:1.3em;margin:6px 0\"></p>"
    + "<p style=\"display:flex;gap:10px;flex-wrap:wrap\">"
    + `<button type="button" id="linux-login-open" style="${btn}">Open browser again</button>`
    + `<button type="button" id="linux-login-device" style="${btn}">Sign in with a code instead</button>`
    + `<button type="button" id="linux-login-cancel" style="${ghost}">Cancel</button>`
    + "</p>"
    + "<div id=\"linux-login-device-box\" hidden style=\"border-top:1px solid #3d5a6c;margin-top:14px;padding-top:12px\">"
    + "<p style=\"margin:0 0 6px\">On your phone or any browser, go to</p>"
    + "<p id=\"linux-login-device-url\" style=\"color:#e8eef5;font-size:18px;margin:0 0 8px;user-select:all\"></p>"
    + "<p style=\"margin:0 0 6px\">sign in, and enter this code:</p>"
    + "<p id=\"linux-login-device-code\" style=\"color:#e8eef5;font:600 28px/1.2 monospace;letter-spacing:3px;margin:0 0 8px;user-select:all\"></p>"
    + "<p id=\"linux-login-device-status\" style=\"min-height:1.3em;margin:0\"></p>"
    + "</div>"
    + "</body></html>";
}

function continueInBrowserDataUrl() {
  return `data:text/html;charset=utf-8,${encodeURIComponent(continueInBrowserHtml())}`;
}

/**
 * True when navigation is Discord OAuth (https authorize/login/handoff or
 * discord: app protocol) — the Linux openExternal trigger.
 */
function isDiscordOAuthNavigation(value) {
  const raw = String(value || "").trim();
  if (!raw) return false;
  if (isDiscordAppProtocol(raw)) return true;
  if (canonicalDiscordAuthorizeUrl(raw) || discordWebAuthorizeUrl(raw)) return true;
  if (isDiscordNativeHandoffUrl(raw)) return true;
  if (shouldInjectDiscordBrowserFallback(raw)) return true;
  return false;
}

/**
 * Canonical https://discord.com/oauth2/authorize?… (or best available Discord
 * https) to open in the system browser on Linux.
 */
function discordExternalAuthorizeUrl(value, rememberedAuthorizeUrl) {
  const remembered = canonicalDiscordAuthorizeUrl(rememberedAuthorizeUrl)
    || discordWebAuthorizeUrl(rememberedAuthorizeUrl)
    || String(rememberedAuthorizeUrl || "").trim();
  const canonical = canonicalDiscordAuthorizeUrl(value);
  if (canonical) return canonical;
  const fromApp = discordHttpsFromAppUrl(value);
  if (fromApp) {
    return canonicalDiscordAuthorizeUrl(fromApp)
      || discordWebAuthorizeUrl(fromApp)
      || (remembered && /^https?:\/\//i.test(remembered) ? remembered: "")
      || fromApp;
  }
  const web = discordWebAuthorizeUrl(value);
  if (web) return canonicalDiscordAuthorizeUrl(web) || web;
  if (isDiscordNativeHandoffUrl(value)) {
    const escape = authorizeUrlFromHandoff(value) || remembered;
    if (escape) return canonicalDiscordAuthorizeUrl(escape) || escape;
  }
  if (isDiscordWebUrl(value) && shouldInjectDiscordBrowserFallback(value)) {
    if (remembered && /^https?:\/\/[^\s]+discord/i.test(remembered)) {
      return canonicalDiscordAuthorizeUrl(remembered) || remembered;
    }
    return String(value || "").trim();
  }
  if (remembered && isDiscordOAuthNavigation(value) && /^https?:\/\//i.test(remembered)) {
    return canonicalDiscordAuthorizeUrl(remembered) || remembered;
  }
  return "";
}

/**
 * Decide how the Overlay login BrowserWindow should treat a navigation.
 * Pickup / bounce rules are unchanged.
 *
 * Linux no longer uses this in-window path (system-browser handoff).
 *
 * Windows: Discord app protocols are rewritten to https://discord.com or
 * denied so Discord.exe never takes OAuth. Waiting UIs (`/handoff`, `/open`)
 * jump back to the https authorize URL. `sentry-overlay://oauth/done?pickup=`
 * completes the same pickup path.
 */
function loginNavigationDecision(value, overlayStartUrl, currentUrl, rememberedAuthorizeUrl, options) {
  const raw = String(value || "").trim();
  if (!raw) return { action: "ignore" };
  const overlayPickup = pickupFromOverlayProtocol(raw);
  if (overlayPickup) return { action: "pickup", pickup: overlayPickup, url: raw };
  const nestedHttps = nestedHttpsFromOverlayProtocol(raw);
  if (nestedHttps) {
    return loginNavigationDecision(nestedHttps, overlayStartUrl, currentUrl, rememberedAuthorizeUrl, options);
  }
  const pickup = pickupFromUrl(raw);
  if (pickup) return { action: "pickup", pickup, url: raw };
  if (isOverlayDoneUrl(raw)) return { action: "done", url: raw };
  const bounce = loginWindowTarget(raw, overlayStartUrl);
  if (bounce) return { action: "bounce", url: bounce };
  const remembered = rememberDiscordAuthorizeUrl(currentUrl, rememberedAuthorizeUrl);
  // Windows: force canonical https authorize in the same window.
  const canonical = canonicalDiscordAuthorizeUrl(raw);
  if (canonical) {
    if (currentUrl && sameHttpUrl(currentUrl, canonical)) {
      return { action: "deny-protocol", url: raw, https: canonical };
    }
    if (!sameHttpUrl(raw, canonical)) {
      return { action: "rewrite", url: canonical, from: raw };
    }
  }
  const escape = discordHandoffEscapeUrl(raw, remembered || canonical)
    || (isDiscordNativeHandoffUrl(raw) ? (remembered || canonical) : "");
  if (escape && !sameHttpUrl(raw, escape)) {
    if (currentUrl && sameHttpUrl(currentUrl, escape)) {
      return { action: "deny-protocol", url: raw, https: escape };
    }
    return { action: "rewrite", url: escape, from: raw };
  }
  const rewritten = discordHttpsFromAppUrl(raw);
  if (rewritten) {
    if (currentUrl && sameHttpUrl(currentUrl, rewritten)) {
      return { action: "deny-protocol", url: raw, https: rewritten };
    }
    return { action: "rewrite", url: rewritten, from: raw };
  }
  if (isAppProtocolUrl(raw) || isDiscordAppProtocol(raw) || isOverlayProtocolUrl(raw)) {
    return { action: "deny-protocol", url: raw };
  }
  if (parseHttpUrl(raw)) return { action: "allow", url: raw };
  return { action: "ignore" };
}

function attachNavigationWatch(webContents, onUrl) {
  if (!webContents || typeof onUrl !== "function") return () => {};
  const handle = (...args) => {
    const url = urlFromNavArgs(args);
    if (url) onUrl(url);
  };
  for (const eventName of NAV_EVENTS) {
    try {
      webContents.on(eventName, handle);
    } catch {
      /* Electron build without this event */
    }
  }
  const onLoad = () => {
    try {
      const url = webContents.getURL && webContents.getURL();
      if (url) onUrl(url);
    } catch {
      /* window already destroyed */
    }
  };
  try {
    webContents.on("did-finish-load", onLoad);
  } catch {
 /* ignore */
  }
  return () => {
    for (const eventName of NAV_EVENTS) {
      try {
        webContents.removeListener(eventName, handle);
      } catch {
 /* ignore */
      }
    }
    try {
      webContents.removeListener("did-finish-load", onLoad);
    } catch {
 /* ignore */
    }
  };
}

module.exports = {
  DISCORD_APP_SCHEMES,
  DISCORD_BROWSER_FALLBACK_DURATION_MS,
  DISCORD_BROWSER_FALLBACK_INTERVAL_MS,
  LOGIN_PARTITION,
  NAV_EVENTS,
  OVERLAY_PROTOCOL,
  authorizeUrlFromHandoff,
  canonicalDiscordAuthorizeUrl,
  attachDiscordBrowserFallback,
  attachNavigationWatch,
  continueInBrowserDataUrl,
  continueInBrowserHtml,
  discordBrowserFallbackScript,
  discordBrowserForceScript,
  discordExternalAuthorizeUrl,
  discordHandoffEscapeUrl,
  discordHttpsFromAppUrl,
  discordProtocolHopHtml,
  discordProtocolResponse,
  discordProtocolStubHtml,
  discordWebAuthorizeUrl,
  installDiscordBrowserForce,
  installDiscordProtocolHandlers,
  installDiscordWebHandoffBlocks,
  isAppProtocolUrl,
  isDiscordAppProtocol,
  isDiscordBrowserFallbackLabel,
  isDiscordNativeHandoffText,
  isDiscordNativeHandoffUrl,
  isDiscordNativeOpenDelay,
  isDiscordOAuthNavigation,
  isDiscordWebUrl,
  isNavcomDiscordStartUrl,
  isOverlayDoneUrl,
  isOverlayProtocolUrl,
  isPersistentPartition,
  loginNavigationDecision,
  loginPartition,
  loginWindowOptions,
  loginWindowTarget,
  navigationTarget,
  nestedHttpsFromOverlayProtocol,
  overlayLoginUrl,
  overlayLoginUserAgent,
  overlayProtocol,
  parseHttpUrl,
  prefersBrowserHandoff,
  pickupFromAnyUrl,
  pickupFromOverlayProtocol,
  pickupFromUrl,
  pickupUrl,
  prefersExternalDiscordOAuth,
  privilegedDiscordSchemes,
  protocolOf,
  registerOverlayProtocolClient,
  registerPrivilegedDiscordSchemes,
  rememberDiscordAuthorizeUrl,
  sameHttpUrl,
  shouldBlockDiscordRpc,
  shouldInjectDiscordBrowserFallback,
  shouldLoadDiscordHttpsFromProtocolNotify,
  shouldOpenInLoginWindow,
  urlFromArgv,
  urlFromNavArgs,
};
