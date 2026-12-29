// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const {
  parseConfig,
  discover,
  channelFolder,
  windowsGame,
  linuxGame,
  localPath,
} = require("../src/main/telemetry-discovery");
const { createSession } = require("../src/main/telemetry-session");

async function processTests(root) {
  const win = "D:\\Games Here\\StarCitizen\\PTU";
  assert.equal(channelFolder(win + "\\Game.log", "win32"), win);
  assert.equal(localPath("\\\\remote\\share", "win32"), "");
  assert.equal(localPath("//remote/share", "linux"), "");
  assert.equal(localPath("relative", "linux"), "");
  const probe = (stdout) =>
    windowsGame(async (file, argv, opts) => {
      assert.match(file, /powershell\.exe$/i);
      assert.ok(argv.includes("-NoProfile") && opts.timeout > 0);
      return { stdout };
    });
  assert.deepEqual(await probe("running|" + win + "\\Bin64\\StarCitizen.exe\r\n"), { running: true, folder: win });
  assert.deepEqual(await probe("running|"), { running: true, folder: "" });
  assert.deepEqual(await probe("absent"), { running: false, folder: "" });
  if (process.platform !== "linux") return;
  const proc = path.join(root, "proc");
  const pid = path.join(proc, "114");
  await fs.mkdir(pid, { recursive: true });
  await fs.writeFile(path.join(pid, "comm"), "RSI Launcher\n");
  await fs.writeFile(path.join(pid, "cmdline"), "/game/Bin64/StarCitizen.exe\0");
  assert.equal((await linuxGame(proc)).running, false);
  await fs.writeFile(path.join(pid, "comm"), "StarCitizen.exe\n");
  assert.equal((await linuxGame(proc)).folder, "/game");
  await fs.writeFile(path.join(pid, "comm"), "wine64\n");
  await fs.writeFile(path.join(pid, "cmdline"), "wine64\0Z:\\mnt\\Games Here\\LIVE\\Bin64\\StarCitizen.exe\0-foo");
  assert.equal((await linuxGame(proc)).folder, "/mnt/Games Here/LIVE");
  await fs.symlink("/prefix/pfx/drive_c/Games/LIVE/Bin64", path.join(pid, "cwd"));
  await fs.writeFile(path.join(pid, "cmdline"), "wine64\0C:\\Games\\LIVE\\Bin64\\StarCitizen.exe\0");
  assert.equal((await linuxGame(proc)).folder, "/prefix/pfx/drive_c/Games/LIVE");
  await fs.writeFile(path.join(pid, "cmdline"), "wine64\0--launcher=StarCitizen.exe\0");
  assert.equal((await linuxGame(proc)).running, false);
  await fs.symlink("/native/PTU/Bin64/StarCitizen.exe", path.join(pid, "exe"));
  assert.equal((await linuxGame(proc)).folder, "/native/PTU");
}

async function configTests(root) {
  assert.deepEqual(parseConfig("", ""), { enabled: null, port: 2942, customPort: false });
  assert.equal(parseConfig("server.game.telemetry.enabled=1", "").enabled, true);
  assert.deepEqual(parseConfig("GRPC_CLIENT_SERVER_ENABLED=true\nGRPC_CLIENT_SERVER_ADDRESS=127.0.0.1:4294", ""), {
    enabled: true,
    port: 4294,
    customPort: true,
  });
  for (const bad of ["0", "65536", "1.5", "-3", "", "0x100", "1e3", "host:4000"]) {
    assert.equal(parseConfig("grpc.client.server.port=" + bad, "").port, null);
  }
  assert.equal(parseConfig("grpc.client.server.address=other:3000", "").port, null);
  assert.equal(parseConfig("", '<Attr value="0" name="GameTelemetryEnabled" />').enabled, false);
  assert.equal(parseConfig("", '<!-- GameTelemetryEnabled="0" -->').enabled, null);
  const folder = path.join(root, "LIVE");
  const profile = path.join(folder, "USER", "Client", "0", "Profiles", "default");
  await fs.mkdir(profile, { recursive: true });
  const cfg =
    "\ufeffserver.game.telemetry.enabled = 0\r\n; grpc.client.server.port=2\r\n" +
    '# grpc.client.server.port = 1\nGrpc.Client.Server.Port = "5151" // custom\n' +
    "server.game.telemetry.passphrase = fixture-secret\n-- grpc.client.server.port=23\n";
  const xml = '<Attributes GameTelemetryEnabled="1" GameTelemetryPassphrase="fixture-secret"/>';
  const cfgPath = path.join(folder, "USER.cfg");
  const xmlPath = path.join(profile, "attributes.xml");
  await fs.writeFile(cfgPath, cfg);
  await fs.writeFile(xmlPath, xml);
  const absent = async () => ({ running: false, folder: "" });
  const running = async () => ({ running: true, folder });
  const viaLog = { gameLogPath: path.join(folder, "Game.log") };
  const fromLog = await discover(viaLog, absent);
  assert.deepEqual(fromLog, {
    source: "log",
    running: false,
    folder,
    enabled: true,
    port: 5151,
    customPort: true,
  });
  assert.equal((await discover({ gameLogPath: path.join(root, "Game.log") }, running)).source, "game");
  const manual = await discover({ ...viaLog, gameTelemetryInstallPath: root }, running);
  assert.equal(manual.source, "manual");
  assert.equal(manual.folder, folder);
  assert.equal(manual.port, 5151);
  assert.equal(
    (await discover({ gameTelemetryInstallPath: path.join(root, "missing") }, running)).unreadable,
    true,
  );
  assert.equal((await discover({}, absent)).source, "default");
  assert.equal(await fs.readFile(cfgPath, "utf8"), cfg);
  assert.equal(await fs.readFile(xmlPath, "utf8"), xml);
  assert.deepEqual((await fs.readdir(folder)).sort(), ["USER", "USER.cfg"]);
  await fs.writeFile(cfgPath, "grpc.client.server.port=1111\n" + " ".repeat(1024 * 1024));
  assert.equal((await discover(viaLog, absent)).port, 2942);
}

async function sessionTests() {
  const ports = [];
  let reset = 0;
  let next = { folder: "A", port: 3344, running: true };
  let latest;
  const session = createSession({
    scan: async () => next,
    open: (opts) => {
      ports.push(opts.port);
      const r = new EventEmitter();
      latest = r;
      r.start = () => r.emit("state", "connecting");
      r.state = () => r.current;
      r.authenticate = () => true;
      r.dispose = () => {
        r.removeAllListeners();
        r.closed = true;
      };
      return r;
    },
    onFrame() {},
    onReset() {
      reset++;
    },
    onChange() {},
  });
  const on = { gameTelemetryEnabled: true };
  await session.refresh({});
  assert.equal(ports.length, 0);
  await session.refresh(on);
  await session.refresh(on);
  assert.deepEqual(ports, [3344]);
  const old = latest;
  old.current = "authentication-required";
  old.emit("state", old.current);
  const id = session.snapshot().challenge;
  assert.equal(session.authenticate(id, "fixture"), true);
  next = { ...next, port: 4433 };
  await session.refresh(on);
  assert.ok(old.closed && reset > 0);
  assert.equal(old.listenerCount("frame"), 0);
  latest.current = "authentication-required";
  latest.emit("state", latest.current);
  assert.equal(session.authenticate(id, "fixture"), false);
  assert.deepEqual(ports, [3344, 4433]);
  next = { ...next, port: null };
  await session.refresh(on);
  assert.ok(latest.closed);
  let finish;
  next = new Promise((resolve) => {
    finish = resolve;
  });
  const pending = session.refresh(on);
  session.stop();
  finish({ folder: "B", port: 5555 });
  await pending;
  assert.deepEqual(ports, [3344, 4433]);
  assert.equal(session.snapshot().info, null);
}

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sentry-telemetry-"));
  try {
    await processTests(root);
    await configTests(root);
    await sessionTests();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
  console.log("# done test_telemetry_discovery.js");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
