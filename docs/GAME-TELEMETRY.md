# Game telemetry and local warnings

In 0.1.139, open **Options → Game telemetry** in the control panel. This reader is independent of **Reader & inputs**, which controls screen recognition and Game.log. Both readers default to off. Game telemetry is read-only and is never shared, uploaded or streamed elsewhere.

## Set up the local reader

1. Start Star Citizen. On builds with the in-game switch, open **Options → Comms, FOIP, VR & Head Tracking**. Set **Game Telemetry** to **Yes** and keep **Local Services Access** on **Local Only**. Leave actions and debug information off.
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
| 2 | Running game | SENTRY looks for the running Star Citizen installation. |
| 3 | Game.log | The directory containing the configured Game.log, even if log tailing is off. No log lines are read for this lookup. |
| 4 | No folder detected | Try the default local telemetry port with the saved game setting unknown. |

A manual folder stays selected if it becomes unreadable. Correct it or choose **Auto-detect**. Process visibility can be limited by permissions, containers or custom Wine drive mappings. For multiple channels or multiple running clients, select the intended folder explicitly and check the port.

While enabled, SENTRY checks again about every 15 seconds. A folder or port change replaces the old reader. An older scan cannot restart a reader after the switch turns off. A port is only used for a local connection.

### What SENTRY reads

SENTRY reads the selected installation's saved telemetry setting and local port. It opens those files read-only and never changes the game configuration.

Missing or unrecognized enable flags mean **unknown**. The saved value is evidence about the selected installation. The game may override it at runtime. SENTRY uses the game's default local telemetry port if no port setting is present. A malformed or out-of-range explicit port or nonlocal legacy address without a higher-priority port stops the connection.

Use the local telemetry port shown in the panel to check the selected installation. No game file edits are needed for normal setup.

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

The reader connects only to this computer. The passphrase is used once for the current prompt, is not saved, and is never sent anywhere except the local game service. Only enter a passphrase when you recognize the installation and port. SENTRY never invokes in-game actions.

SENTRY ignores passphrase settings in the game files. The input clears on submission. The passphrase is never broadcast to windows, and SENTRY never retries with a previous value. Rejected authentication pauses retries until another attempt or refresh. Raw frames and game configuration stay local. The ship panel and warning pop-ups receive local display data. The separate SENTRY data-sharing switches do not upload this stream.

## Issue #6 — Saving survival and ship warnings

Open **Options → Game telemetry → Survival and ship warnings**. Each switch saves independently. Enter all thresholds as percentages. Existing preferences convert automatically for display. Edit a threshold and leave the field to commit it. The changes apply with the reader on or off. Restarting SENTRY retains the choices.

| Warning | Default | Unit |
| --- | --- | --- |
| Low oxygen, low hunger, low thirst | On at 25% each | Percent from 0 to 100. Enter 20 for 20%. |
| Low hydrogen fuel | On at 20% | Whole percent from 0 to 100. Enter 20 for 20%. |
| Hit, missile, downed | On | Event or warning light, no threshold |
| Unbreathable air, radiation | Off | Condition, no threshold |

Zero is valid. A blank threshold restores its default. Values outside the range are clamped. Disabling an alert clears its pending condition and toast. If an older build already overwrote your choices, set them once more after upgrading. SENTRY cannot reconstruct values that were lost on disk.

### Why the switches used to reset

In 0.1.138, a live warning payload replaced the saved preferences when main returned settings. The renderer saw either a null value or a nested object and fell back to defaults. Saving a second checkbox could then overwrite the first choice.

SENTRY keeps live notifications separate from saved preferences. Editing one field preserves the other choices. The settings form keeps its inputs mounted during live updates, so a refresh does not erase a partially typed threshold.

If a problem remains, report the overlay version, OS, game channel, detection source, displayed status, whether the local telemetry port is custom and the shortest reproduction steps. Redact paths containing usernames. Never attach the passphrase, full profile, raw telemetry or unredacted game files.
