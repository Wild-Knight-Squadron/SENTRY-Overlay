// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Pure URL parsing / pickup helpers for the Overlay NAVCOM-ID sign-in flow.
 *
 * Split out of navcom-login.js (, SPLIT-07B plan C11 first step):
 * no Electron APIs, no Discord handlers and no injected browser scripts —
 * only URL strings in, plain values out. navcom-login.js re-exports these
 * names so existing callers are unchanged.
 */

function overlayLoginUrl(apiBase) {
  return `${String(apiBase || "").replace(/\/+$/, "")}/oauth/login?client=overlay`;
}

function pickupUrl(apiBase) {
  return `${String(apiBase || "").replace(/\/+$/, "")}/api/v1/auth/pickup`;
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

module.exports = {
  isOAuthPath,
  isOverlayDoneUrl,
  isOverlayProtocolUrl,
  looksLikeAbsoluteUrl,
  nestedHttpsFromOverlayProtocol,
  overlayLoginUrl,
  parseHttpUrl,
  pickupFromAnyUrl,
  pickupFromOverlayProtocol,
  pickupFromUrl,
  pickupUrl,
  protocolOf,
  sameHttpUrl,
  shouldOpenInLoginWindow,
  urlFromArgv,
  urlFromNavArgs,
};