// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/* (GitHub ): Testing-channel updater checksum/redirect failure.
 *
 * Covers:
 * (a) GitHub release asset redirect to release-assets.githubusercontent.com
 * is allowed (allowlist + real redirect follow in downloadAndHash).
 * (b) Redirects to non-allowlisted hosts are refused (fetchGithub and
 * downloadAndHash), and redirect loops are bounded.
 * (c) Async checksum fetch and verification: githubPayloadDigest and
 * verifyAgainstSums await an async fetcher (the production fetchGithub
 * shape), for both the Testing and the Stable channel payloads, on a
 * real OverlayUpdater check(). */

const assert = require("assert");
const path = require("path");
const osx = require("os");
const fsx = require("fs");
const http = require("http");
const { spawnSync } = require("child_process");
const crypto = require("crypto");

/* ---- Main-process files stay syntactically valid ---- */

for (const rel of ["../src/main/updater.js", "../src/main/updater-lib.js"]) {
  const result = spawnSync(process.execPath, ["--check", path.join(__dirname, rel)], { encoding: "utf8" });
  assert.strictEqual(result.status, 0, `${rel} failed node --check\n${result.stderr || result.stdout}`);
}

const {
  ALLOWED_HOSTS,
  githubPayloadDigest,
  verifyAgainstSums,
  githubReleasePayload,
  getUpdateChannel,
} = require("../src/main/updater-lib");

/* ---- (a) The GitHub release asset redirect host is allowlisted ---- */

assert.ok(ALLOWED_HOSTS.includes("release-assets.githubusercontent.com"), "asset redirect host on allowlist");
assert.strictEqual(ALLOWED_HOSTS.length, 5);
// HTTPS-only and exact-host rules stay intact for the new host.
assert.ok(ALLOWED_HOSTS.includes("release-assets.githubusercontent.com"));

/* ---- (b)+(c) Real-transport redirect tests against a local server ---- */

// downloadAndHash and fetchGithub live in updater.js and are not exported,
// so the transport behaviour is proven two ways: (1) source-level wiring
// assertions, and (2) the pure allowlist gate they use. The pure gate is
// exercised through updater-lib's allowedUrl.

// (1) Source wiring: the redirect handlers must route through the
// allowlist gate and the hop cap instead of following blindly.
const updaterSrc = fsx.readFileSync(path.join(__dirname, "../src/main/updater.js"), "utf8");
{
  const fetchBlock = updaterSrc.slice(updaterSrc.indexOf("function fetchGithub("), updaterSrc.indexOf("function allowedGithubUrl("));
  assert.ok(fetchBlock.includes("MAX_REDIRECTS"), "fetchGithub enforces a redirect hop cap");
  assert.ok(fetchBlock.includes("allowedGithubUrl(next)"), "fetchGithub allowlists each redirect target");
  assert.ok(fetchBlock.includes("redirect host not allowed"), "fetchGithub keeps the refusal message");

  const dlBlock = updaterSrc.slice(updaterSrc.indexOf("function downloadAndHash("), updaterSrc.indexOf("function hashFile("));
  assert.ok(dlBlock.includes("allowedGithubUrl(next)"), "downloadAndHash allowlists each redirect target");
  assert.ok(dlBlock.includes("MAX_REDIRECTS"), "downloadAndHash enforces a redirect hop cap");
  // The old unbounded blind recursion must be gone.
  assert.ok(!/downloadAndHash\(res\.headers\.location/.test(dlBlock), "no blind redirect recursion left");
}

// (2) Pure gate: the exact host rules the redirect check applies.
const { allowedUrl } = require("../src/main/updater-lib");
assert.strictEqual(allowedUrl("https://release-assets.githubusercontent.com/asset/zip"), true);
assert.strictEqual(allowedUrl("https://evil.example/asset/zip"), false, "off-allowlist redirect refused");
assert.strictEqual(allowedUrl("http://release-assets.githubusercontent.com/asset/zip"), false, "HTTPS only");

/* ---- (c) Async checksum fetch: async fetcher must be awaited ---- */

const digest = "ab".repeat(32);
const sumsText = `${digest}  SENTRY-Overlay-0.1.138-rc1.AppImage\n`;
const sumsUrl = "https://github.com/o/r/releases/download/v/SHA256SUMS.txt";
const assetUrl = "https://github.com/o/r/releases/download/v/SENTRY-Overlay-0.1.138-rc1.AppImage";

// The production fetcher serves the sums file for the release on offer.
function sumsFor(version) {
  return Promise.resolve(`${digest}  SENTRY-Overlay-${version}.AppImage\n`);
}

// An async fetcher returning a Promise (the production shape) must be
// awaited: verifyAgainstSums resolves to the digest, never to a Promise.
{
  const result = verifyAgainstSums(assetUrl, "", sumsUrl, (url) => Promise.resolve(sumsText), ALLOWED_HOSTS);
  assert.ok(result && typeof result.then === "function", "verifyAgainstSums returns a Promise with an async fetcher");
  result.then((verified) => {
    assert.strictEqual(verified, digest, "async sums fetch verifies");

    // The async gate githubPayloadDigest must await the same way.
    const payload = {
      version: "0.1.138-rc1",
      mode: "download",
      url: assetUrl,
      sha256: "",
      sha256sumsUrl: sumsUrl,
    };
    const gated = githubPayloadDigest(payload, (url) => Promise.resolve(sumsText), ALLOWED_HOSTS);
    assert.ok(gated && typeof gated.then === "function", "githubPayloadDigest returns a Promise with an async fetcher");
    return gated.then((offered) => {
      assert.strictEqual(offered, digest, "async digest gate offers the verified digest");

      // A rejected async fetch refuses (never throws unhandled, never offers).
      return githubPayloadDigest(payload, () => Promise.reject(new Error("offline")), ALLOWED_HOSTS);
    }).then((offered) => {
      assert.strictEqual(offered, null, "rejected async sums fetch refuses");

      // Inline-digest-only payload with no sums file: offered as-is.
      return githubPayloadDigest(
        { version: "0.1.138-rc1", mode: "download", url: assetUrl, sha256: digest, sha256sumsUrl: "" },
        () => Promise.resolve(""),
        ALLOWED_HOSTS,
      );
    }).then((offered) => {
      assert.strictEqual(offered, digest, "inline digest accepted with async fetcher");
      console.log("async checksum gate tests ok");
    });
  }).catch((err) => { console.error(err); process.exit(1); });
}

/* ---- (c) End-to-end check(): Testing and Stable channels verify an
 * async-served SHA256SUMS and offer the payload (no checksum failure). ---- */

const Module = require("module");
const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "electron") {
    return {
      app: {
        getVersion: () => "0.1.135",
        getPath: () => "",
        quit: () => {},
      },
      BrowserWindow: { getAllWindows: () => [] },
    };
  }
  return origLoad.apply(this, arguments);
};
const { OverlayUpdater } = require("../src/main/updater");
Module._load = origLoad;

function makeRelease(version, prerelease) {
  return {
    tag_name: version,
    prerelease,
    assets: [
      { name: `SENTRY-Overlay-${version}.AppImage`, browser_download_url: `https://github.com/o/r/releases/download/v/${version}/SENTRY-Overlay-${version}.AppImage` },
      { name: "SHA256SUMS.txt", browser_download_url: `https://github.com/o/r/releases/download/v/SHA256SUMS.txt` },
    ],
  };
}

function makeUpdater(channel, releases) {
  const u = new OverlayUpdater();
  u.getVersion = () => "0.1.135";
  u.detectInstall = () => "appimage";
  u.getSettings = () => ({ updateChannel: channel });
  u.appImageTarget = () => ({ ok: true, reason: "", appImage: path.join(osx.tmpdir(), "sentry-t1391-app", "SENTRY Overlay.AppImage"), dir: path.join(osx.tmpdir(), "sentry-t1391-app") });
  const destDir = fsx.mkdtempSync(path.join(osx.tmpdir(), "sentry-t1391-dl-"));
  u.destOverride = (avail) => path.join(destDir, `sentry-overlay-${avail.version}.AppImage.partial`);
  u.injectedDigest = () => ({ digest, skipWrite: true });
  // Production-shaped fetcher: ALWAYS returns a Promise, sums included.
  u.fetchGithub = (url) => {
    if (/releases$/.test(url)) return Promise.resolve(releases);
    if (/SHA256SUMS/.test(url)) {
      // The sums entry must name the asset of the release actually on offer
      // (the channel pick), not always releases[0].
      const picked = releases.find((r) => {
        if (!r || !r.tag_name) return false;
        if (channel === "stable") return r.prerelease !== true;
        return true;
      }) || releases[0];
      return sumsFor(picked.tag_name);
    }
    // Asset download: bytes that hash to the fixture digest.
    return Promise.resolve(Buffer.from(digest, "hex"));
  };
  u.getJson = async () => { throw new Error("manifest must not be consulted"); };
  u.onBroadcast = () => {};
  return u;
}

(async () => {
  // Testing channel: newest prerelease is offered, sums verified async.
  {
    const u = makeUpdater("testing", [makeRelease("0.1.138-rc1", true)]);
    await u.check();
    assert.strictEqual(u.state.error, "", `no error, got: ${u.state.error}`);
    assert.ok(u.state.available, "testing payload offered");
    assert.strictEqual(u.state.available.version, "0.1.138-rc1");
    assert.strictEqual(u.state.available.sha256, digest, "verified digest carried into the payload");
    assert.ok(!/checksum verification failed/.test(u.state.error || ""));
  }

  // Stable channel: newest non-prerelease is offered, sums verified async.
  {
    const u = makeUpdater("stable", [
      makeRelease("0.1.137-rc1", true),
      makeRelease("0.1.136", false),
    ]);
    await u.check();
    assert.strictEqual(u.state.error, "", `no error, got: ${u.state.error}`);
    assert.ok(u.state.available, "stable payload offered");
    assert.strictEqual(u.state.available.version, "0.1.136");
    assert.strictEqual(u.state.available.sha256, digest);
  }

  // A checksum mismatch on the async sums path still refuses, even with a
  // pinned update target whose release carries an inline digest that
  // contradicts the served sums (GitHub was reachable, so no manifest
  // fallback; the offer must be refused, not downgraded).
  {
    const u = makeUpdater("testing", [makeRelease("0.1.138-rc1", true)]);
    u.getSettings = () => ({ updateChannel: "testing", updateTarget: { tag: "0.1.138-rc1" } });
    const realFetch = u.fetchGithub;
    u.fetchGithub = (url) => {
      if (/releases$/.test(url)) {
        // Inline digest on the asset (digest_sha256) equals our fixture
        // digest; the served sums below contradict it.
        const r = makeRelease("0.1.138-rc1", true);
        r.assets[0].digest_sha256 = digest;
        return Promise.resolve([r]);
      }
      // Sums that contradict the inline digest (entry for the asset carries
      // a different hash than digest_sha256).
      if (/SHA256SUMS/.test(url)) {
        return Promise.resolve(`0000000000000000000000000000000000000000000000000000000000000000  SENTRY-Overlay-0.1.138-rc1.AppImage\n`);
      }
      return realFetch(url);
    };
    await u.check();
    assert.ok(/checksum verification failed/.test(u.state.error || ""), `mismatch refuses: ${u.state.error}`);
    assert.strictEqual(u.state.available, null, "no payload offered on checksum mismatch");
  }

  console.log("end-to-end async verification tests ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

/* ---- (a)+(b) Behavioral redirect tests: real https.get stubbed ---- */

// downloadAndHash and fetchGithub are module-private; load updater.js in a
// vm with a stubbed https.get so the redirect logic runs for real (the
// supervisor's independent check did the same). The stub serves scripted
// responses per host+path and records every request it served.
const vm = require("vm");

function loadUpdaterWithHttpsStub(script) {
  const updaterSrc = fsx.readFileSync(path.join(__dirname, "../src/main/updater.js"), "utf8");
  const requests = [];
  // The response streams MUST be created in the vm realm: a host-realm
  // Readable piped through the vm's stream/promises pipeline silently
  // writes nothing (cross-realm stream internals). The sandbox exposes a
  // makeRes factory the script callback uses.
  const sandbox = {
    require: (name) => {
      if (name === "https") return httpsStub;
      if (name === "electron") return { app: { getVersion: () => "0.1.135", getPath: () => "" }, BrowserWindow: { getAllWindows: () => [] } };
      // Relative requires inside updater.js resolve against src/main, not
      // against this test file's directory.
      if (name.startsWith("./") || name.startsWith("../")) {
        return require(path.resolve(__dirname, "../src/main", name));
      }
      return require(name);
    },
    module: { exports: {} },
    exports: {},
    console,
    Buffer,
    URL,
    process,
  };
  sandbox.global = sandbox;
  vm.createContext(sandbox);
  // A vm-realm response factory: same-realm Readable so pipeline works.
  vm.runInContext(`
    globalThis.__makeRes = function (statusCode, headers, body) {
      const { Readable } = require("stream");
      const res = new Readable({ read() {} });
      res.statusCode = statusCode;
      res.headers = headers;
      process.nextTick(() => {
        if (body) res.push(Buffer.from(body));
        res.push(null);
      });
      return res;
    };
  `, sandbox);
  const httpsStub = {
    get(u, opts, cb) {
      const parsed = new URL(u);
      requests.push({ url: u, host: parsed.hostname, path: parsed.pathname });
      const responder = script(parsed, sandbox.__makeRes);
      const req = {
        on(ev, fn) { (this._h || (this._h = {}))[ev] = fn; },
        setTimeout() {},
        destroy(err) { if (err && this._h && this._h.error) process.nextTick(() => this._h.error(err)); },
      };
      if (responder && typeof responder.error === "string") {
        const msg = responder.error;
        process.nextTick(() => { if (req._h && req._h.error) req._h.error(new Error(msg)); });
        return req;
      }
      process.nextTick(() => {
        if (typeof cb === "function") cb(responder);
      });
      return req;
    },
  };
  vm.runInContext(updaterSrc, sandbox);
  return { fetchGithub: sandbox.module.exports.fetchGithub, downloadAndHash: sandbox.module.exports.downloadAndHash, requests };
}

const ASSET_BODY = "overlay-zip-bytes";

(async () => {
  // (a) fetchGithub follows a github.com -> release-assets.githubusercontent.com
  // redirect and completes.
  {
    const { fetchGithub, requests } = loadUpdaterWithHttpsStub((parsed, makeRes) => {
      if (parsed.hostname === "github.com") {
        return makeRes(302, { location: "https://release-assets.githubusercontent.com/api/asset/1" });
      }
      if (parsed.hostname === "release-assets.githubusercontent.com") {
        return makeRes(200, {}, '{"ok":true}');
      }
      return makeRes(404, {});
    });
    const out = await fetchGithub("https://github.com/o/r/releases/download/v/asset.json");
    // Cross-realm: the object was created inside the vm context, so compare
    // primitives, never deepStrictEqual against a host object.
    assert.strictEqual(out && out.ok, true, "fetchGithub follows the asset redirect");
    assert.strictEqual(requests.length, 2, "two requests: original + redirect target");
    assert.strictEqual(requests[1].host, "release-assets.githubusercontent.com", "redirect target requested");
  }

  // (a) downloadAndHash follows the same redirect and writes the file.
  {
    const destDir = fsx.mkdtempSync(path.join(osx.tmpdir(), "sentry-t1391-redirect-"));
    const dest = path.join(destDir, "asset.zip");
    const { downloadAndHash, requests } = loadUpdaterWithHttpsStub((parsed, makeRes) => {
      if (parsed.hostname === "github.com") {
        return makeRes(302, { location: "https://release-assets.githubusercontent.com/api/asset/1" });
      }
      if (parsed.hostname === "release-assets.githubusercontent.com") {
        return makeRes(200, { "content-length": String(ASSET_BODY.length) }, ASSET_BODY);
      }
      return makeRes(404, {});
    });
    const hash = await downloadAndHash("https://github.com/o/r/releases/download/v/asset.zip", dest);
    assert.strictEqual(hash, crypto.createHash("sha256").update(ASSET_BODY).digest("hex"), "downloaded bytes hash correctly after the redirect");
    assert.strictEqual(requests.length, 2, "download followed the redirect");
    assert.ok(fsx.existsSync(dest), "the downloaded file exists after the redirect");
  }

  // (b) A redirect loop between two allowed hosts ends with the hop cap,
  // never a TypeError.
  {
    const { fetchGithub } = loadUpdaterWithHttpsStub((parsed, makeRes) => {
      if (parsed.hostname === "github.com") {
        return makeRes(302, { location: "https://api.github.com/loop" });
      }
      if (parsed.hostname === "api.github.com") {
        return makeRes(302, { location: "https://github.com/loop" });
      }
      return makeRes(404, {});
    });
    let err = null;
    try { await fetchGithub("https://github.com/loop"); } catch (e) { err = e; }
    assert.ok(err, "the loop rejects");
    assert.ok(!(err instanceof TypeError), `loop rejects with a plain Error, not a TypeError: ${err}`);
    assert.strictEqual(err.message, "too many redirects", `hop-cap error, got: ${err.message}`);
  }
  {
    const destDir = fsx.mkdtempSync(path.join(osx.tmpdir(), "sentry-t1391-loop-"));
    const dest = path.join(destDir, "asset.zip");
    const { downloadAndHash } = loadUpdaterWithHttpsStub((parsed, makeRes) => {
      if (parsed.hostname === "github.com") {
        return makeRes(302, { location: "https://api.github.com/loop" });
      }
      if (parsed.hostname === "api.github.com") {
        return makeRes(302, { location: "https://github.com/loop" });
      }
      return makeRes(404, {});
    });
    let err = null;
    try { await downloadAndHash("https://github.com/loop", dest); } catch (e) { err = e; }
    assert.ok(err, "the download loop rejects");
    assert.ok(!(err instanceof TypeError), `loop rejects with a plain Error, not a TypeError: ${err}`);
    assert.strictEqual(err.message, "too many redirects", `hop-cap error, got: ${err.message}`);
  }

  // (b) Non-allowlisted redirect hosts are still refused.
  {
    const { fetchGithub } = loadUpdaterWithHttpsStub((parsed, makeRes) => {
      if (parsed.hostname === "github.com") {
        return makeRes(302, { location: "https://evil.example/asset.json" });
      }
      return makeRes(404, {});
    });
    let err = null;
    try { await fetchGithub("https://github.com/o/r/releases/download/v/asset.json"); } catch (e) { err = e; }
    assert.ok(err, "off-allowlist redirect refuses");
    assert.strictEqual(err.message, "redirect host not allowed", `refusal message, got: ${err && err.message}`);
  }
  {
    const destDir = fsx.mkdtempSync(path.join(osx.tmpdir(), "sentry-t1391-refuse-"));
    const dest = path.join(destDir, "asset.zip");
    const { downloadAndHash } = loadUpdaterWithHttpsStub((parsed, makeRes) => {
      if (parsed.hostname === "github.com") {
        return makeRes(302, { location: "https://evil.example/asset.zip" });
      }
      return makeRes(404, {});
    });
    let err = null;
    try { await downloadAndHash("https://github.com/o/r/releases/download/v/asset.zip", dest); } catch (e) { err = e; }
    assert.ok(err, "off-allowlist download redirect refuses");
    assert.strictEqual(err.message, "redirect host not allowed", `refusal message, got: ${err && err.message}`);
  }

  console.log("behavioral redirect tests ok");

  console.log("# done test_updater_redirect_fix.js");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});