// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * Overlay settings / API guard.
 * Session tokens stay in the main process. Renderer settings payloads never
 * include them. apiBase may only be the allowlisted SENTRY origin.
 */

const path = require("path");
const { fileURLToPath } = require("url");

const PRODUCTION_API_BASE = "https://sentry.wildknightsquadron.com";
const ALLOWED_API_BASES = Object.freeze([PRODUCTION_API_BASE]);
const ALLOWED_METHODS = Object.freeze(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
const MAX_PATH_CHARS = 2048;
const MAX_BODY_CHARS = 6 * 1024 * 1024;
const SECRET_KEYS = Object.freeze(["sessionToken", "sessionTokenEnc", "sessionAccountId"]);

function allowedOrigins() {
  return ALLOWED_API_BASES.slice();
}

function normalizeApiBase(value) {
  const raw = String(value == null ? "" : value).trim();
  if (!raw) return "";
  let url;
  try {
    url = new URL(raw);
  } catch {
    return "";
  }
  if (url.protocol !== "https:") return "";
  if (url.username || url.password) return "";
  if (url.port && url.port !== "443") return "";
  const host = String(url.hostname || "").toLowerCase();
  if (!host) return "";
  return `https://${host}`;
}

function isAllowedApiBase(value) {
  return allowedOrigins().includes(normalizeApiBase(value));
}

function allowedApiBaseOrDefault(value) {
  const n = normalizeApiBase(value);
  return isAllowedApiBase(n) ? n : PRODUCTION_API_BASE;
}

function coerceApiBase(requested, previous) {
  if (requested != null && String(requested).trim()) {
    const n = normalizeApiBase(requested);
    if (isAllowedApiBase(n)) return n;
  }
  return allowedApiBaseOrDefault(previous);
}

// : the release picker target. Only a version-shaped release tag
// (optional "v" prefix) is a valid stored target; anything else clears it.
// The tag is still checked against the fetched release list before the
// updater offers that release (isAllowedChoice / findTargetedRelease).
const UPDATE_TARGET_TAG_RE = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.]+)*$/i;

function normalizeUpdateTarget(value) {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const tag = String(value.tag || "").trim();
  if (!UPDATE_TARGET_TAG_RE.test(tag)) return null;
  return { tag };
}

function publicSettings(settings) {
  const src = settings && typeof settings === "object" ? settings : {};
  const out = { ...src };
  for (const key of SECRET_KEYS) delete out[key];
  out.signedIn = Boolean(src.sessionToken);
  return out;
}

// 0.1.138 (OPT-138-06): a renderer settings patch may never carry a raw
// overlayConfig object. The shared model is only written through the
// validated overlayConfig:patch route; any overlayConfig key found in a
// generic settings patch is refused here and stripped by the caller.
function patchAllowsOverlayConfig(patch) {
  return !patch || typeof patch !== "object" || !Object.prototype.hasOwnProperty.call(patch, "overlayConfig");
}

function sanitizeApiPath(path) {
  const raw = String(path == null ? "" : path).trim();
  if (!raw || raw.length > MAX_PATH_CHARS) return "";
  if (raw.includes("\\") || raw.includes("\0")) return "";
  const cut = raw.split("#")[0];
  const pathOnly = cut.split("?")[0];
  if (pathOnly.includes("..") || /%2e/i.test(pathOnly)) return "";
  let url;
  try {
    url = new URL(cut, PRODUCTION_API_BASE + "/");
  } catch {
    return "";
  }
  if (!isAllowedApiBase(url.origin)) return "";
  if (url.username || url.password) return "";
  if (!url.pathname.startsWith("/api/")) return "";
  return url.pathname + url.search;
}

function overlayRequestPlan(spec, ctx) {
  const path = sanitizeApiPath(spec && spec.path);
  if (!path) return { error: "invalid path", status: 400 };
  const method = String((spec && spec.method) || "GET").toUpperCase();
  if (!ALLOWED_METHODS.includes(method)) return { error: "invalid method", status: 405 };
  const origin = allowedApiBaseOrDefault(ctx && ctx.apiBase);
  if (!isAllowedApiBase(origin)) return { error: "invalid api base", status: 400 };

  const headers = { Accept: "application/json" };
  const token = String((ctx && ctx.token) || "");
  if (token) headers.Authorization = `Bearer ${token}`;

  let body;
  if (method !== "GET" && method !== "HEAD" && spec && Object.prototype.hasOwnProperty.call(spec, "body")) {
    if (spec.body != null && spec.body !== "") {
      headers["Content-Type"] = "application/json";
      body = typeof spec.body === "string" ? spec.body : JSON.stringify(spec.body);
      if (String(body).length > MAX_BODY_CHARS) return { error: "body too large", status: 413 };
    }
  }

  return {
    url: `${origin}${path}`,
    method,
    headers,
    body,
    redirect: "manual",
  };
}

function fileUrlPath(raw) {
  const text = String(raw || "");
  if (!text) return "";
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return "";
  }
  if (parsed.protocol !== "file:") return "";
  try {
    return path.normalize(fileURLToPath(parsed));
  } catch {
    return "";
  }
}

function isSettingsHtmlUrl(raw, packagedFileUrl) {
  const expected = fileUrlPath(packagedFileUrl);
  const got = fileUrlPath(raw);
  if (!expected || !got) return false;
  if (process.platform === "win32") {
    return got.toLowerCase() === expected.toLowerCase();
  }
  return got === expected;
}

function senderUrl(event) {
  const frame = event && event.senderFrame;
  if (frame && frame.url) return String(frame.url);
  const wc = event && event.sender;
  if (wc && typeof wc.getURL === "function") {
    try { return String(wc.getURL() || ""); } catch { return ""; }
  }
  return "";
}

function isLiveWebContents(wc) {
  if (!wc) return false;
  try {
    if (typeof wc.isDestroyed === "function" && wc.isDestroyed()) return false;
  } catch {
    return false;
  }
  return true;
}

function isSettingsUploadSender(event, ctx) {
  const wc = event && event.sender;
  if (!isLiveWebContents(wc)) return false;
  if (!isSettingsHtmlUrl(senderUrl(event), ctx && ctx.settingsHtmlUrl)) return false;
  const drawer = ctx && ctx.hudDrawerView;
  if (ctx && ctx.hudDrawerName === "settings" && drawer && isLiveWebContents(drawer.webContents) && wc === drawer.webContents) {
    return true;
  }
  const settingsWin = ctx && ctx.settingsWindow;
  if (settingsWin && isLiveWebContents(settingsWin.webContents) && wc === settingsWin.webContents) {
    return true;
  }
  return false;
}

function responseHeaders(res) {
  const get = (name) => {
    if (!res || !res.headers) return "";
    if (typeof res.headers.get === "function") return String(res.headers.get(name) || "");
    return String(res.headers[name] || res.headers[String(name).toLowerCase()] || "");
  };
  return {
    "x-sentry-busy": get("x-sentry-busy"),
    "retry-after": get("retry-after"),
    "cf-ray": get("cf-ray"),
    "content-type": get("content-type"),
  };
}

module.exports = {
  PRODUCTION_API_BASE,
  ALLOWED_API_BASES,
  ALLOWED_METHODS,
  MAX_PATH_CHARS,
  MAX_BODY_CHARS,
  SECRET_KEYS,
  normalizeApiBase,
  isAllowedApiBase,
  allowedApiBaseOrDefault,
  coerceApiBase,
  normalizeUpdateTarget,
  publicSettings,
  patchAllowsOverlayConfig,
  sanitizeApiPath,
  overlayRequestPlan,
  isSettingsHtmlUrl,
  senderUrl,
  isSettingsUploadSender,
  responseHeaders,
};
