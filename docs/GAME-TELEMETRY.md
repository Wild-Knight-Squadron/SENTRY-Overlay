# Game telemetry and local warnings

This guide covers the changes for [issue #5](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay/issues/5) and [issue #6](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay/issues/6) in the 0.1.139 source. The 0.1.138 download predates these fixes.

## Set up the local reader

1. Start Star Citizen. On builds with the in-game switch, open **Options → Comms, FOIP, VR & Head Tracking**. Set **Game Telemetry** to **Yes** and keep **Local Services Access** on **Local Only**. Leave actions and debug information off. See the [RSI Telemetry API guide](https://developers.robertsspaceindustries.com/sc/sdk/5.0.0/telemetry/).
2. In SENTRY, open **Options → Game telemetry**. Choose **Refresh** to inspect the selected folder and local port. This also works with the reader off.
3. Check the channel. If SENTRY found the wrong installation, choose **Browse…** or enter the full folder path and choose **Apply**. Use the folder containing Game.log, such as `D:\Games\StarCitizen\LIVE` or `/home/pilot/Games/StarCitizen/PTU`. On Linux use a host path for manual entry.
4. Turn on **Read local game telemetry**. If the game requests authentication, copy the **Game Telemetry Passphrase** from Star Citizen, enter it in SENTRY and choose **Connect**. Use only the game's telemetry passphrase. Keep it out of screenshots and issue reports.
5. Check for **Receiving**. Frames can arrive in menus. Ship data and alerts need the corresponding game state.

The switch defaults to off. Turning it off cancels the stream, retries and scheduled discovery, clears live ship and warning data, and keeps your preferences. **Auto-detect** clears the saved manual folder and checks again. **Refresh** keeps the folder. Neither button starts a stream while the switch is off.

### Older builds

Use the legacy setup only when the game build requires it and has no telemetry switch.

- On Windows, run `setx GRPC_CLIENT_SERVER_ENABLED true` once. Fully quit the RSI Launcher, including its tray icon, and reopen it.
- On Linux with Wine or Proton, set `GRPC_CLIENT_SERVER_ENABLED=true` under `HKCU\Environment` in the game's prefix, then restart the launcher.
- Leave `GRPC_CLIENT_SERVER_EXTERNAL` unset. Remote access is unnecessary. A launcher environment setting may leave the saved game setting **unknown**.

## Issue #5 — Finding the installation and reporting connection status

In 0.1.138 the reader tried the default port without checking the selected installation. The status mapper treated every failed or pending connection as proof that telemetry was off. A separate first-frame bug could skip decoding before the state and decoder had been initialized.

The reader now chooses the first available source in this order.

| Priority | Source | Selection |
| --- | --- | --- |
| 1 | Selected | The saved local folder. A Bin64 folder resolves to its parent. A parent installation with a LIVE subfolder can resolve to LIVE. Choose PTU or another channel directly to override it. |
| 2 | Running game | Windows queries the StarCitizen process path. Linux checks matching process names, executable links, launch arguments and working directories under /proc, including Wine and Proton paths. |
| 3 | Game.log | The directory containing the configured Game.log, even if log tailing is off. No log lines are read for this lookup. |
| 4 | No folder detected | Try the default loopback port with the saved game setting unknown. |

A manual folder stays selected if it becomes unreadable. Correct it or choose **Auto-detect**. Process visibility can be limited by permissions, containers or custom Wine drive mappings. For multiple channels or multiple running clients, select the intended folder explicitly and check the port.

While enabled, SENTRY checks again about every 15 seconds. A folder or port change replaces the old reader. An older scan cannot restart a reader after the switch turns off. A port is only used for a local connection. The selected folder does not bind the reader to a particular process if another program owns that port.

### What SENTRY reads

The discovery code checks these files in the channel folder. It opens small regular files read-only, with a 1 MiB limit per file. It never runs configuration commands, expands XML entities, changes the game configuration or reads process memory.

| File | Relevant settings |
| --- | --- |
| `USER/Client/0/Profiles/default/attributes.xml` | `GameTelemetryEnabled` as an attribute or a name/value entry. A recognized profile value takes precedence over the configuration file. |
| `user.cfg` (case insensitive) | `server.game.telemetry.enabled`, then `grpc.client.server.enabled`. Accepted flags include 1/0, true/false, yes/no and on/off. |
| Same configuration file | Port precedence is `server.game.telemetry.port`, `grpc.client.server.port`, then a local `grpc.client.server.address` with a port. Underscore spellings such as `GRPC_CLIENT_SERVER_PORT` are also recognized in this file. |

Missing or unrecognized enable flags mean **unknown**. The saved value is evidence about the selected installation. The game may override it at runtime. SENTRY uses the game's default local telemetry port if no port setting is present. A malformed or out-of-range explicit port or nonlocal legacy address without a higher-priority port stops the connection. Valid ports are decimal integers from 1 through 65535.

For example, a test installation with the following two lines and no profile override should show **Game setting on** and the custom local telemetry port from the file. This is a test fixture. No edits to a real installation are needed for normal setup.

```ini
server.game.telemetry.enabled = 1
grpc.client.server.port = <custom local telemetry port>
```

### Status and troubleshooting

| SENTRY shows | Meaning and next step |
| --- | --- |
| Off | The SENTRY reader is off. The warning controls still save. |
| Checking installation… | SENTRY is looking for the channel and configuration. |
| Game not running | The process check found no game. Launch the game or check process visibility. |
| Not enabled in game | A recognized game setting explicitly says off. Confirm the channel, enable telemetry in the game and refresh. |
| Invalid local telemetry port | Check the selected installation's saved port or legacy address. SENTRY will not silently try a different port. |
| Connecting… | A local connection attempt is in progress. |
| Connection failed · retrying | Confirm the game service is on, the port matches and the correct channel is selected. The reader retries with backoff up to 30 seconds. Refresh to retry sooner. |
| Game telemetry passphrase required | The service needs a valid passphrase. If the prompt returns, recopy the current value. Regenerating it or reconnecting may require re-entry. |
| Waiting for spawn | The service opened the stream and no frame has arrived yet. Wait for game data. |
| Receiving | A frame arrived. Enter the relevant game state to see player or ship readings. |

A live response, including an authentication challenge, takes priority over a stale file or process result. A connection error alone never produces **Not enabled in game**.

### Privacy and authentication

The reader connects only to this computer's local telemetry port, disables gRPC proxy routing and calls only `GameTelemetryService/TelemetryStream`. It never invokes in-game actions. The local connection uses the game's unencrypted loopback service. Only enter a passphrase when you recognize the installation and port.

SENTRY ignores passphrase settings in the game files. Only the packaged Settings view can submit a passphrase, and only for the current authentication challenge. The input clears on submission. The reader uses the value once as gRPC authorization metadata. It never writes it to settings, broadcasts it to windows or retries with a previous value. Rejected authentication pauses retries until another attempt or refresh. Raw frames and game configuration stay local. The ship panel and warning pop-ups receive local display data. The separate SENTRY data-sharing switches do not upload this stream.

## Issue #6 — Saving survival and ship warnings

Open **Options → Game telemetry → Survival and ship warnings**. Each checkbox saves independently. Edit a threshold and leave the field to commit it. The changes apply with the reader on or off. Restarting SENTRY retains the choices.

| Warning | Default | Unit |
| --- | --- | --- |
| Low oxygen, low hunger, low thirst | On at 0.25 each | Fraction from 0 to 1. For example, 0.20 means 20%. |
| Low hydrogen fuel | On at 20 | Whole percent from 0 to 100. Enter 20 for 20%. |
| Hit, missile, downed | On | Event or warning light, no threshold |
| Unbreathable air, radiation | Off | Condition, no threshold |

Zero is valid. A blank threshold restores its default. Values outside the range are clamped. Disabling an alert clears its pending condition and toast. If an older build already overwrote your choices, set them once more after upgrading. SENTRY cannot reconstruct values that were lost on disk.

### Why the switches used to reset

In 0.1.138, a live warning payload replaced the saved preferences when main returned settings. The renderer saw either a null value or a nested object and fell back to defaults. Saving a second checkbox could then overwrite the first choice.

The merged contact UI already separated the settings payload. This follow-up completes the main-window migration and prevents competing edits from replacing the book. The settings form keeps its inputs mounted during live updates, so a refresh does not erase a partially typed threshold.

| Interface | Data contract |
| --- | --- |
| `settings.json` and `gameTelemetryWarnings` in `settings:get`, `settings:set` replies and `settings:changed` broadcasts | Flat preferences keyed by warning ID. Each entry has `enabled` and `threshold`. A change submits only the edited field and main merges it into the latest saved book. |
| `gameTelemetryWarningState` in renderer settings | Local runtime snapshot with book, active toasts and enabled flag, or null when off. Never persisted. Both the main window and HUD use this field. |
| Dedicated `game-telemetry:warnings` event and `game-telemetry:warnings:get` | The existing runtime envelope remains compatible. It is independent of the preferences map. |

## Verification

Run these from a checkout with the dependencies installed.

```sh
node scripts/test_telemetry_discovery.js
node scripts/test_game_telemetry_switch.js
node scripts/test_sc_telemetry_reader.js
node scripts/test_telemetry_warning_settings.js
node scripts/test_telemetry_warnings.js
npm test
```

The discovery tests use temporary folders, simulated Windows process output and Linux /proc fixtures. They cover source priority, Wine paths, missing files, read-only configuration, ports, switching readers and stopping during discovery. The reader tests use a real loopback gRPC test server for frames, disconnects, authentication rejection, recovery and credential-free reconnects. The warning integration test runs the production settings handlers and renderer functions with desktop services stubbed, checks window and drawer broadcasts, changes all nine switches and reloads JSON from disk in both telemetry modes.

### Live verification checklist

Run this on Windows and Linux with Wine or Proton before publishing a build. Automated fixtures cannot validate every launcher, permission model or game version.

1. Start with the reader off. Use **Auto-detect** with the game closed and a configured Game.log. Confirm the fallback folder and **Off**. Enable the reader and confirm **Game not running** when the process is absent.
2. Start the game and refresh. Verify the running game's channel and port. Use **Browse…** and then a typed path to override it. Confirm **Refresh** keeps the override, a restart retains it, and **Auto-detect** clears it.
3. Compare the relevant game files before and after an isolated SENTRY scan with the game closed. Their contents must match. For a custom port use a separate test folder and local test service. Confirm a malformed port blocks connection and correcting it allows a new reader.
4. With the game running, verify the distinction between a saved off flag, a failed connection and a passphrase prompt. Authenticate if required. Confirm **Receiving** and check the ship display in a vehicle. Turn the reader off and confirm live data disappears.
5. With telemetry off, uncheck low oxygen and low thirst in quick succession, enable radiation, set oxygen to 0 and fuel to 37. Change another setting, reopen the panel and restart SENTRY. Confirm all five values. Repeat with telemetry on, then change a threshold while status updates arrive. Confirm other choices survive.
6. Trigger a local warning in a controlled test session. Confirm the main window and HUD agree, disabling the warning clears it, and neither a broadcast nor a restart restores the old checkbox state.

If a problem remains, report the overlay version, OS, game channel, detection source, displayed status and port, and the shortest reproduction steps. Redact paths containing usernames. Never attach the passphrase, full profile, raw telemetry or unredacted game files.
