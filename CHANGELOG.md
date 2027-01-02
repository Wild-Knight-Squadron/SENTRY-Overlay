# Changelog

## 0.1.143 (Development Release)

> **Development release warning.** This build may not be stable and may not have passed a complete security or legal review. On development builds, local debug logging and the SENTRY debug uploads (debug Game.log, parser unknowns, client log forwarding) are enabled by default; you can turn them off in Options (Data & Privacy), and a stored choice always wins. Star Citizen telemetry is not part of this and stays strictly local: it is never uploaded, shared or streamed elsewhere. This development release ships a Linux AppImage and a Windows ZIP.

- **Name tag stance from nameplate colours (port of SENTRY HUD 0.1.9).** The IRIS name reader now samples each detected nameplate's text colour from the captured frame and maps it to a stance: red reads Hostile, green reads Ally, white reads Neutral. Unknown or ambiguous colours give no stance. The stance is offered as an optional **Stance** field on name tags (off by default for every detection type) and as an optional small stance marker beside the name (also off by default, reusing the existing Overlay tone colours). While a plate is held, an unreadable sample keeps the last readable colour so the stance does not flicker; the local in-memory lookup is cleared when the reader stops. Stance data stays on this computer: no captured frame, colour or stance is added to any upload, and Star Citizen telemetry stays strictly local. (SENTRY-Overlay-Source issue 382)
- **Faster first detection and steady-frame retries (port of the SENTRY HUD reader pacing).** On the IRIS engine with the game focused, the reader now runs a cheap whole-frame change check about every second — a byte hash of the full captured frame plus padded per-plate region hashes — so a newly appeared nameplate gets its first read within about a second even while the rest of the picture is steady, and a plate moving in flight counts as a change even when the frame around it does not. A nameplate the finder detected but the reader could not read a name from is retried at a fixed 1500 ms cadence for up to 15 seconds, then normal backoff resumes; a plate that was read but is not yet confirmed keeps being re-read on a steady picture (at the confirmation/stale limits) until it confirms. The slower unfocused, black-frame and empty-frame pacing, the Tesseract fallback, the 5 s tag hold, and chat reading are unchanged; a faster interval you set is honored. Everything stays local: frames and reads are never uploaded, shared or streamed. (SENTRY-Overlay-Source issue 381)
- **Hardened pre-publish scanner.** The pre-publish export scanner and the docs scrubber were hardened after a full review: archive member and header metadata, zip local-header and central-directory gaps, trailing bytes after compressed streams, nested packages and embedded payloads are all scanned; compressed content is decoded and scanned only where it was actually consumed, and anything the scanner cannot parse or decode fails closed (redacted) instead of passing. The docs scrubber keeps a narrow keep list so intended dotted identifiers, configuration keys and license contacts survive export while internal hosts, non-allowlisted e-mail domains and www hosts are still scrubbed. (SENTRY-Overlay-Source issue 372)

## 0.1.142 (Development Release)

> **Development release warning.** This build may not be stable and may not have passed a complete security or legal review. On development builds, local debug logging and the SENTRY debug uploads (debug Game.log, parser unknowns, client log forwarding) are enabled by default; you can turn them off in Options (Data & Privacy), and a stored choice always wins. Star Citizen telemetry is not part of this and stays strictly local: it is never uploaded, shared or streamed elsewhere.

- **Multiple in-game contact list widgets (step 1 of 4).** The in-game overlay layout can now hold several contact widgets, each bound to one of your saved contact views (name, filters, ordered fields, sort and row limit) and drawn with its own position, size and opacity; the widget set is the same on every monitor while placements stay per monitor. The original main contacts widget keeps its id, placement and content and can carry an optional custom name. A saved view can be converted into its own widget and then renders only there; legacy layouts and saved views migrate unchanged. Widget settings, view bindings and filtered contacts stay strictly local on this device. (SENTRY-Overlay-Source issue 376)
- **Share pickers hide groups you cannot share into.** Sharing pickers (the Share Group dropdown, typeahead fields, the instant local suggestions and the default prefill, including the battle track share fields) no longer offer Share Groups the server marks as closed for sharing, and no longer offer groups you have ignored, instead of greying them out. Citizens and organizations are unaffected, existing shares are never cleared, and when the picker list cannot be loaded the typeahead still works without offering groups of unknown permission; groups you can no longer share into that an item is already shared with stay on that item until you remove them yourself. Mentions can still name any group.

- **Wrapped names read as one handle (port of the SENTRY HUD reader, follow-up to the 0.1.6 reader port).** When the IRIS plate finder sees a nameplate with two or more text rows — a player name wrapped onto two lines — the world pass now also reads the rows joined as one strip spanning the full plate, top cap to bottom ink. The joined read is accepted only when it is a plausible handle and its confidence margin is at least the best single row, so single-line names and weak joined reads behave exactly as before. Everything stays local: frames, reads and observed names are never uploaded, shared or streamed.

## 0.1.141 — stable release

- **Stable release of the 0.1.140 code.** 0.1.141 is the same code as the 0.1.140 Development release, rebuilt as a stable build under a new version number. There are no code changes. The stable build does not turn on local debug logging or the SENTRY debug uploads (debug Game.log, parser unknowns, client log forwarding) by default; a choice saved in Options always wins. Star Citizen telemetry is not part of this and stays strictly local: it is never uploaded, shared or streamed.
- **Full package set.** Windows zip, Linux AppImage, deb, rpm and tar.gz.
- **Changes since the last stable release (0.1.137).** Everything listed under 0.1.138, 0.1.139 and 0.1.140 below, including the IRIS 2.2 name reader and its world-nameplate reading, update channels, the redesigned Options and Contacts, optional local-only Star Citizen telemetry, the Windows capture fix, and the removal of reader debug and OCR tuning.

## 0.1.140 (Development Release)

- **IRIS name reader reads the world, not just chat (port of the SENTRY HUD reader, parts 1-4).** The IRIS engine now reads every detected nameplate in the captured frame in the same pass as the chat crops: a plate finder locates 3D world nameplates, each is cropped and read separately with cached models, and only plausible handle-shaped results with a clear confidence margin are accepted. Per-plate contact-code-like filters drop non-handle candidates. The port keeps the HUD source's proven behavior (see `src/renderer/iris-reader/confirm.js` and `name-rules.js`).
- **Moving plates keep their confirmed names.** A plate whose confirmed name is still on screen keeps showing it, even when the frame around it changes; a plate that disappears clears. Nearby unconfirmed plates are matched to the confirmed one by proximity instead of blinking off and re-reading.
- **Flickering names settle.** Single-character misreads (one character off an already-read name) no longer spawn stray tags: reads within one character of each other coalesce into a majority consensus before a name is shown, and a plate stays confirmed while the majority supports it. Unconfirmed plates re-read at a bounded pace (no faster than every 1.5 s on unchanged frames), so a hard-to-read plate keeps trying without burning capture time.
- **Renderer hardening on the classic windows.** The control panel, the name-reader host, the Contacts window, the contact report window and the in-game overlay all block in-window navigation, block webview attach and deny window.open before their first page load. The sign-in windows keep their own guards and are unchanged.
- **Name-tag updates come only from the reader host.** The in-game overlay accepts tag payloads only from the name-reader host window; any other window that sends on the same channel is refused and nothing is drawn.
- **Control panel no longer drops behind other windows.** With **Keep control panel on top** OFF, the control panel and its sister windows behave like normal windows: using the panel (tabs, toggles, filters) no longer pushes it behind the other windows on the same monitor. An explicit pin / unpin still applies immediately, and with the setting ON the windows stay on top exactly as before.
- **Reader debug and OCR tuning removed from Options.** The reader debug capture setting, the reader debug budget, the diag frame upload and the OCR tuning sample upload are removed from Options, the Data view and the quick bar. Ordinary local debug logging and the counts-only reader health line stay.

## 0.1.139 — published Development release (December 22, 2026)

- **Capture targets Star Citizen (Windows fix).** The name reader's screen capture no longer falls back to the first listed window — on some setups that was Discord, which showed the yellow Windows capture outline. Capture now targets the Star Citizen window. A saved capture source is trusted only while its window name still matches the saved source name — a saved id whose window is now a different app (a reused window handle) is treated as stale, and a saved source for another app does not keep capture on that app while Star Citizen is listed; Star Citizen is selected instead. When Star Citizen is not in the window list and no saved source matches, the reader skips the capture and asks you to pick a capture source instead of capturing another app; a saved source you chose in Options is honored while Star Citizen is absent. On Linux/Wayland the share-dialog placeholder (“Window picked in share dialog”) keeps its previous behavior — a fresh install still selects and saves it, so the single share dialog can still start the reader — while the first-window fallback stays gone on Windows and X11.

- **Development build debug defaults.** Development builds and the Development release channel now enable local debug logging and the three SENTRY debug uploads (debug Game.log, parser unknowns, client log forwarding) by default. A stored choice in Options always wins, and switching back to Stable returns keys you never set to their stable defaults (off) without writing them into your saved settings. The Development release warning now discloses both. Star Citizen telemetry is not part of this and stays strictly local: it is never uploaded, shared or streamed.

- **Development release channel.** Options → Updates → **Update channel** now calls the former Testing (pre-release builds) choice **Development release**. Selecting it shows a warning that a development release may not be stable or have passed a complete security or legal review. The saved setting is unchanged, so existing choices carry over.
- **Updater downgrade guard.** A release tag such as v0.1.137 is now compared correctly with the installed version, so an older release is never installed without confirmation. The downgrade confirmation also applies when the update check falls back to the website manifest.
- **Options** now groups desktop, in-game and account settings. Find a setting with Ctrl+F. Roster and in-flight changes update the active views, and the Columns shortcut opens the table controls.
- **Contacts** now opens on a compact roster. Combine players and ships, separate them, or focus on one type. Save filtered views with their own columns and show several lists in flight. Table keeps the detailed layout available.
- **Manual links** lets you associate several players with several ships, remove a single pair or undo a change. A manual link is distinct from a pilot event reported by Game.log.
- **Reader & inputs** puts capture and engine selection in Options. IRIS 2.2 is the default and Tesseract remains available. Fixed startup for both engines. Use Name labels to choose the details beside detected names.
- **Game telemetry** can find the running game on Windows and Linux with Wine or Proton. Choose a folder manually or use Game.log as a fallback. Connection states are clearer and the first frame now reaches the decoder. Authentication uses a one-use passphrase when requested.
- **Survival and ship warnings** retain switches and thresholds after rapid edits and restarts, including when telemetry is off. [Game telemetry](docs/GAME-TELEMETRY.md) is optional, off by default, read-only and never shared, uploaded or streamed elsewhere.
- **Testing updates** now follow release asset redirects before checking the download. Checksum verification remains required.
- **In-game overlay hides while the game is closed (Linux).** With the in-game overlay enabled, it now hides as soon as it starts when Star Citizen is not running (including on Linux/Wayland sessions where the game window cannot be tracked), and shows again when the game opens. The overlay's own processes no longer count as the game running.

## 0.1.138 — 2026-12-21

- **Open source under GPL-3.0-only.** The Overlay source is licensed under the GNU General Public License v3.0 only (`LICENSE`), with the license named in `package.json`, license headers on source files, `docs/THIRD-PARTY-NOTICES.md` listing the third-party components and their licenses, and a `CONTRIBUTING.md` for contributors.
- **IRIS 2.2 name reader is the default (test release).** This build reads names with the IRIS 2.2 reader by default so it can be tested in real play. Settings → **Name reader engine** switches between **IRIS (default)** and **Tesseract (fallback)**; the change applies while the reader is running. If IRIS cannot start, the reader falls back to Tesseract for that session.
- **Update channel.** Settings → Account & Updates → **Update channel** chooses **Stable (default)**, which follows the newest verified full release, or **Testing (pre-release builds)**, which also follows GitHub pre-releases. Switching back to Stable asks for confirmation before installing a lower version. 0.1.138 itself is published as a GitHub pre-release; 0.1.137 stays the latest stable release.
- **Redesigned Options and Overlay Configuration.** Options is reorganized into clear sections, and the Overlay Configuration window and tab share one panel for the in-game overlay, its widgets, and the name tag settings.
- **Local-only Star Citizen telemetry.** Optional telemetry (off by default) reads Star Citizen's own local telemetry stream on your computer (local-only) to show your ship and local warnings. It is read-only and stays on your computer: it is never shared, uploaded, or streamed to any server, computer, or other player.
- **Playtest bug fixes.** Fixes from playtesting: the leftover **Interact** button is removed from the Contacts overlay; on Linux/Wayland the name reader no longer opens the screen-share dialog while Star Citizen is closed, and does not reopen it when the capture ends after the game has closed; the config mode hotkey works on Linux/Wayland through the desktop shortcut portal; the in-game overlay follows the game window on Linux; the Data flow pop-out shows your current settings and shares and stays in sync; the Kill feed row is removed from the Data flow diagram; and inputs are grouped by the org that shares them.
- **Name tag privacy and labels.** Signing out clears the name tags from the screen and clears the local lookup caches. Org activity lines on a tag name the org they belong to and use neutral styling. The usage docs and Settings note that sign-in is required for intel tags and reputation on a tag, and that nothing shown on a tag is sent anywhere.

- **Config mode.** While the in-game overlay is on, config mode is the only way to edit it. Widgets become 20% more opaque (saved opacity times 1.2, capped at fully opaque; the saved value is not changed). An 8 px grid appears, and a small **Config mode** badge is shown. Play mode hides the grid and the badge, lowers widget opacity back, and never captures the mouse. Turn config mode on with **Ctrl+Shift+S** (remappable) or with **Turn config mode on** on the Options **Overlay Configuration** tab. Press the hotkey again, press Esc, or click **Done** to return to play. The overlay must be enabled first; disabling it forces play mode.
- **Play is always click-through; the overlay stays on top while it is on.** There is no click-through option. **Keep overlay on top** (on by default) can be changed only while the overlay is enabled and config mode is on; the hint is **Turn on config mode to change this**. That switch is separate from the control panel’s own Keep on top / Pin setting.
- **Overlay Configuration.** The same settings panel lives in two places and stays in sync: a draggable **Overlay Configuration** window inside the overlay (config mode only) and the Options **Overlay Configuration** tab. The window header is **Overlay Configuration**; **Done** leaves config mode. The panel has **Enable in-game HUD**, **Keep overlay on top**, **Intel feed toast lifetime** (1 / 3 / 5 / 10 minutes), **Widgets** (**Contact chips** and **Intel feed**, each **Add** / **Remove**, shown or hidden), and **Name reader overlay** (**Show name tags**, then **Global chat**, **Party**, **Target**, **Nearby names**). Windows & HUD and the input settings point here with **Open Overlay Configuration**.
- **Name tags.** Name tags are drawn at the detected name on the in-game overlay and never capture the mouse. Each type can be turned on or off. The fields each type can show are main org, extra orgs, intel tags, reputation, and org activities, in that type’s stored order. Defaults: Global chat and Nearby names show main org (Nearby names starts off); Party shows main org and intel tags; Target shows all five and sits to the right of the name. Info sits to the right of the name (or to the left if there is no room). In config mode, four sample names (SynthPilotA, SynthPilotB, SynthTarget, SynthNearby) preview those settings live, labelled **Sample names**; a type that is off is dimmed with **off**. Samples are not stored and are not sent anywhere. Play mode has no samples.
- **Release picker.** Options → Account & Updates → **Release**. **Follow channel (latest)** tracks the Update channel. Pick a published build from the list, or **Refresh list**. Git branches are not offered. A lower version needs confirmation and is never installed automatically.
- **Factory default.** Options → Account & Updates → **Factory default...**. The dialog is **Erase everything and restart?** You must type **FACTORY DEFAULT** (exact, including case) before **Erase and restart** is enabled. **Cancel**, Esc, or a click outside closes it without changing anything. Only local Overlay data that is actually present is listed under **This will delete:** (settings and window layouts and the saved sign-in; contacts; Game.log reading progress; archived Game.log reading progress; queued diagnostic uploads; search and profile cache; Overlay log; downloaded game-rule cache). **This will NOT change:** Star Citizen files and Game.log; the installed Overlay program and downloaded update files; everything stored on the SENTRY servers (account, notes, tags, reputation you posted, Share Group memberships, intel you shared). After a successful erase the Overlay restarts signed out, with first-run defaults.

## 0.1.137 — 2026-12-01 (F31 release candidate)

- **Main window is always opaque and clickable.** The Overlay app window no longer starts in a transparent click-through “overlay mode” on Windows. The Interact toggle, its button, its hotkey, and the saved click-through setting are gone; old settings migrate safely and cannot put the window back into that mode.
- **Overlay: Enabled / Disabled** replaces Interact on the main chrome. Green means the in-game grid overlay (a separate click-through window over the game, or over the primary display on Linux) is on; red means it is off. The button persists and follows the real overlay state at startup.
- **Keep on top is opt-in (default off).** The main window and its sister windows are normal top-level windows by default: clicking another window raises it in front. A one-time migration turns the old inherited default-on value off until you opt in; an explicit on value is kept after that. Turn it on from the Options checkbox (Keep on top) or the Pin button on the main window chrome; both stay in sync and survive restart. When on, the main window and sister windows stay on top. Hover, focus and blur never change z-order. The in-game overlay and the name-reader HUD (while enabled) stay topmost regardless.
- **Control panel vs game overlay.** The main window is labeled as a control panel (meant for a second monitor). Options and usage docs describe the split; the Overlay chip tooltip says it toggles the in-game grid, not this window. The design note is `docs/ui-split.md`.

- **Name reader keeps reading global-chat names.** The scan loop recreates a recycled OCR worker and reschedules itself, and a ~30 s watchdog recycles both workers when no pass completes. The user's screen share is never touched by the watchdog.
- **Capture stalls recover.** An ended or inactive screen share, a mute that lasts ~30 s, or a frame clock frozen for ~30 s while Star Citizen is focused restarts the capture with a "capture stalled" reader-health line. Restarts back off and are capped at 6 per hour; after that the reader-stuck HUD shows.
- **Retoggling the reader does not re-prompt.** Turning the reader off keeps the live screen share for up to 10 minutes, and turning it back on reuses it, so the Wayland share dialog is not shown again. A share that ended, or a different source, asks once.
- **No stray Contacts window from the Data Streams pop-out.** Toggling the name reader from that pop-out does not open Contacts.
- **Debug upload queue is hard-capped.** `debug-upload-queue.json` stays at or under 2 MB (oldest debug crops dropped first), is written asynchronously with bursts coalesced, and an over-size queue from an older build is trimmed on start.
- **Game.log tail survives an in-place rewrite.** A rewrite that shrinks the file resets the live tail to the start without an in-flight read undoing it, and saved progress never points past the end of the file.
- **Telemetry is accepted again.** Queued telemetry is sent in the shape the API already accepts, split into small batches, so a 0.1.137 client should get HTTP 200 without an API change. A 422 is logged with its reason and not retried. The API also accepts the older per-item `count` field from 0.1.136 clients.
- **Name reader keeps scanning after the chat-worker recycle.** The earlier recycle, called from the chat pass, terminated the world OCR worker after 80 jobs or 8 minutes and never recreated it. The next scan then returned when the world worker was missing, so scanning stopped while the reader still looked running. Recycle now only touches the worker that pass owns (chat recycles chat; world recycles world) and never while a recognize is in flight. A missing world worker is recreated and the next scan is scheduled. A start-generation token drops stale ticks and late creates (their worker is terminated). Failed creates retry with capped backoff (at most 60 per hour) and a rate-limited log line. `start` reschedules in `try/finally` if the first create rejects. Create waits up to 90s, recognize up to 90s, and terminate (including recycle) up to 2s. A terminate slower than 2s stays counted until it settles, then the count drops so a healthy ~3s recycle can create again. A late create is terminated and never becomes a second live worker for that kind. A recognize that hits the deadline terminates that worker and keeps the in-flight count until the job ends. A create or terminate that never settles is abandoned after about 2× its deadline so one replacement can start; the hard ceiling is 2 real workers per kind (1 live plus at most 1 abandoned). An abandoned item that later resolves is terminated and its slot is freed. Hitting the ceiling degrades that kind and is the only time the overlay sets "reader stuck, reload the overlay" (rate-limited log, no names, UI scan-state via the reader-host status path). That stuck flag clears when occupancy drops back below the ceiling, on stop/start, and on overlay reload (the reader host reports `readerStuck: false`; main merges that as a real clear, not a sticky true). After a forever hang, that kind holds 2 real workers for the rest of the session (memory cost). Failure and no-worker paths emit a rate-limited health line with no names. The 1-world + 1-chat cap still holds while both are healthy; both are gone after stop when terminate settles.

## 0.1.136 — 2026-10-30

- **Name reader no longer runs away with memory and CPU.** The reader reuses its canvases, downscales ultrawide chat crops before OCR, waits longer between passes when the picture has not changed or Star Citizen is not in front, and recycles the two Tesseract workers after a stretch of work. Debug screenshot uploads are rate-limited and capped (size and count); a capture over the size cap is downscaled or dropped, never truncated. Overlay log lines are written in the background in batches and flushed on quit, crash, and `app.exit`. Contact fall-off stays display-only; only a flood past the cap can drop unused rows (self, party, pinned, hostile, and rows with notes or edits stay). False-positive marks are not capped. Lookup caches are true LRU. Search / Data / Battle drawers destroy their BrowserView when they close. Optional performance numbers (`mem_mb`, `cpu_pct`) still only leave the PC when **Other telemetry (usage and performance)** is on.

## 0.1.135 — 2026-10-25

- **Split-vertical list height.** Opening Events, Data, Search, Options, Debug or Battle no longer cuts the Players/Ships list to about half the window. The list fills the remaining height and the click-through hint stays at the bottom.
- **View menu.** Overlay View no longer has "A window for each". That option, its extra Ships window, and the path that opened it are gone. A saved `windows` value becomes Combined on load (written once to settings.json). The first option is labelled Combined; the stored value stays `combined`.
- **Party join/leave stays on Events only.** Party-diff extras are written to the local Events view only. Extra upload or forward arguments are ignored, and the row's source stays `party-diff`.
- **Upload-parity check.** The Events upload-parity test compares against the vendored 0.1.133 parser snapshot in `scripts/fixtures/`.
- **Events filters persist.** Observed and the checkbox filters are saved locally in settings.json across restarts (wording fix for 0.1.134).
- **Battle list does not reopen closed tracks.** Clicking an inactive Battle track opens it read-only. Reopen is a button on that view, and only when the API says you can. A reopen-cap error stays on the same view. Open SENTRY-Web stays available on closed tracks.
- **Quantum arrival no longer dumps Game.log.** Item-navigation "arrived at final destination" lines now read the ship, GEID and AUTH flag. Events shows a short sentence such as "Drake Ironclad Assault (…0214) finished a quantum jump" (or "You arrived at … in your …" when this client is the authority). "Final destination" is never treated as a place. A leftover raw-log fragment in any Events sentence is replaced with a generic line and counted as a parse-miss in the debug log.
- **NOT AUTH arrivals do not inherit your last route.** A destination is used only when it is on that line or was remembered for that ship's GEID (15-minute expiry). Your own calculated route is cleared after your AUTH arrival and on shard or session change, so a 5-hour-old Hurston route cannot mark an unrelated ship or upload that place.
- **Shared arrivals never say "You".** Received intel uses the sender or observed identity, or "Someone".
- **Oversize Game.log lines.** Destination and raw-log regexes are bounded. The tailer truncates lines over 8 KB before parsing and counts them in the debug log. Parse-miss writes are a count and event type only (no shared text) and at most one summary line per minute.
- **OnOwnerRemoved props are not players.** Salvage-wreck / bed instance names such as `Wreckage_Pipes_Medium_06-266` and `bed_hospital_1_a-005` no longer become contacts. Only the first `id = N name = X` pair (the child / attached entity) is considered; parent and zone-host names are ignored. `Bed_` is rejected on every handle check (as since 0.1.98). `Wreckage_` / `Salvage_` / `Debris_` / `Pipes_` / `Null_` and the -NNN prop-instance shape (3+ digits) are rejected on OnOwnerRemoved / presence-handle events, including those shared by older clients and the upload filter, so `Player[Wreckage_…]` cannot be uploaded. Shared party, chat, quantum-peer, ship-link and pilot events still use the general handle check, so real handles such as salvage_synthqueen or Debris_SynthDan can arrive that way; the trade-off is that an older client could still share a wreck-prefixed name on those event kinds. NullSynthSector, NullSynthify, BedSynthivere, SalvageSynth, SalvageSynthKing, PipesSynth, WreckageSynth57 and SynthAce_Spades-77 still parse. Hex blobs are rejected at 12+ characters on parse, contacts, and upload, so OnOwnerRemoved `c0ffee01` is kept.

## 0.1.134 — 2026-10-25

- **Richer Events narratives.** Each Events row now includes ship, place and owner when those details are known, so you can see who did what, where, and in which ship.
- **Timestamp is first.** The time column is on the left. Newest events appear at the top.
- **Party join and leave.** Events lists when someone joins or leaves your party as the roster changes.
- **Link events follow your share list.** When Intel sharing is on, player and ship link or unlink events you make are sent to the people on your share list, the same way other shared intel is.
- **Optional Observed column.** Turn on Observed to see a short observed-id hint when one is known. It is display-only and saved locally in settings.json across restarts.
- **Searchable checkbox filters.** Filter Events by Source, Event type and Observed with searchable checkbox menus. The button shows how many are selected. **Clear filters** resets them. Filter selections are saved locally in settings.json across restarts.
- **Area intel is hidden in Overlay split-vertical.** The Area intel pane is removed from Overlay split-vertical only, so Events has the space. Other layouts still show it. Saved layouts still load. Collection is unchanged.

## 0.1.133 — 2026-10-24

- **The Overlay no longer floods SENTRY with intel uploads.** One client could send dozens of event POSTs every few seconds (and a burst of comments) with no pause between retries, which backed up uploads. Uploads and comments now share one per-host cap of 4 requests in flight at once (`apiMaxInflight`, hard-capped at 4). Queued intel is sent as one batched POST (`/api/v1/overlay/intel-stream/events/batch`, at most 50 items and 80 events per item, and at most 40 nearby-ship / 20 kill / 20 vehicle-destruction / 20 mission-member rows per item) instead of one POST per Game.log tick. Order is kept. Each event gets a stable `event_id` when it is queued, so if a send times out after SENTRY already stored it, a retry is ignored as a duplicate.
- **Retries wait.** A 5xx, 429 or network error uses the limiter's own full-jitter backoff (1 to 60 seconds). A server-directed pause (`Retry-After` or `RateLimit`) can last up to 300 seconds. Several failures in a row pause for a full minute. A successful reply resets those failure counts and still honours those headers. Intel-upload 400, 404, 413 and 422 drop that batch only and pause further intel uploads (lookups and comments are not paused; those batches are not resent). 401 signs the Overlay out and stops uploading, but a 401 for an older token after you have signed in again does not drop the new session. Intel uploads are bound to the signed-in account id from the existing who-am-I check (`GET /api/v1/auth/me`), not the session token. The stored key is prefixed (`id:` or `handle:`) so a numeric id cannot be mistaken for a handle. A who-am-I reply is applied only to the token it was fetched with, so a late restore or refresh cannot release the hold or save the wrong id after you have already signed in as someone else. A batch waiting for a host slot is kept when the same account signs in again (for example SynthKite with a new token), including after a 503; a difference only in handle letter case or spaces does not drop it. That waiting batch is dropped on an account change, logout, or turning Intel sharing off. Until the account id is known, nothing is sent. Events queued during the first lookup stay if that lookup resolves for the same session. Only the account-check retries go through the shared host limiter. Binder failures (not successes) inform the limiter. The account-check timeout grows from 15 seconds to 60 seconds. Retries start at 30 seconds, then back off with jitter to 10 minutes (honouring `Retry-After`). Turning Intel sharing off and on again does not start another account check while one is already in flight for that same session, and still honours that `Retry-After`. Data & Privacy and the Data view show a note while that account check is retrying (not while sharing is off). A sign-in that gets a 401 holds sharing until the next sign-in. Signing in as a different account — including after logout — clears the queue and drops any in-flight batch so those events cannot go out under the new name. A later 503 or network error does not resend them as the new account. 403 pauses uploads. Turning Intel sharing off, or signing out, clears the queue; a failed send is never put back if sharing is already off.
- **Intel sharing still has to be on.** Nothing is sent when Intel sharing is off. The Overlay re-checks that switch after it has a request slot and immediately before the network send. Turning it off drops anything still queued, including a batch that was waiting for a slot. Starting up, reconnecting or changing server does not dump the whole backlog at once — leftover events are paced through the same cap.
- **Example.** If SynthKite has sharing on and 200 nearby-player rows queue up, they leave as one batched request, not 200. If SENTRY answers 503 with `Retry-After: 12`, the Overlay waits the 12 seconds (not a third of a second) before trying again.

## 0.1.132 — 2026-10-24

- **Events shows only things that happen in-game.** Login, session-connected, comms "X connected", name-reader hits, loot markers, and empty lines such as "You are nearby" / "You were seen" / "Mission updated" (no title) / "You — activity" are no longer listed. Your own "You are at …" line appears only when your place actually changes. Nearby player and ship sightings show the first time that session, then again if their place or ship changes, or after 10 minutes if nothing changed. "Joined server …" only when the shard id changes; "New game session" once per real new Game.log session. Repeated collisions for the same ship within about a minute collapse into one row (for example "Cutlass collision (x4)"). Party snapshots only emit real join/leave/leader changes. Linking or unlinking a player and a ship is listed, including when another sharing player (for example SynthKite) sends that link — Source is their handle. Contact lists and sharing are unchanged; this is display-only.
- **Events throttle maps stay bounded.** Local sighting, identical-text, and party-member maps are an LRU of 2,000 entries each. Shared events use a separate LRU (also 2,000, and at most 200 entries per sender) so a shared flood cannot push out your own rows. Entries expire after their cooldown.
- **Shared party and shard lines do not drive your local Events state.** A shared "X joined party" cannot hide your own later join row. Shared shard events are ignored (they do not add "Joined server").
- **A local ship link takes ownership.** If someone shared a player↔ship link first, linking that player yourself clears their "via …" stamp, including after restart and even if they still have a shared link on another ship. A later shared link does not put the stamp back.
- **Shared associate / unmap is stamped and capped.** Every link stores an owner (`local`, or `shared:<sender>`). Shared vs local is decided from the event's origin, never from the owner string, so a sharer whose handle is `local` cannot be treated as you. Incoming events cannot set `fromDisk` or `owner` — those fields are only used when loading `contacts.json`. A shared sender must be a plausible RSI handle (no `:` or other non-handle characters); `shared:x` is not treated as sender `x`. A shared unmap may remove only links that same sender created — never your own, a manual link, or another sender's. Shared "unmap all" is ignored. Shared links that name you, or that use a ship id that is not 1–20 digits, are dropped. Each sender may keep 200 active shared links; they expire after 24 hours unless that sender asserts them again; each poll and each ingest batch also caps how many shared links are accepted. Events only lists shared link/unlink rows that the contact book actually applied. Existing `contacts.json` links with no owner stamp stay local; a previously stamped sender handle is stored as `shared:<sender>`. The handle `local` is reserved and is never treated as the local player.

## 0.1.131 — 2026-10-24

- **Data view pop-out.** Pop the live data-flow diagram into its own desktop window (move it to another monitor) and dock it back. Same live data as the in-app diagram, including "Show inputs from all shards". Position and size are remembered. Closing the pop-out returns it to the Data drawer. Same Electron security as other Overlay windows; no screen capture.
- **Org avatars on grouped player list.** When Contacts is grouped by org, each org header can show that org's avatar (Options > Appearance, on by default, remembered). Avatars come from the org record SENTRY already returns, load in the background, are held in memory for the app session only (not cached on disk), and fall back to initials when missing. Images are fetched in the main process and shown as data URLs so the renderer does not need extra image hosts.
- **Events view.** A local narrative of what is happening around you (party, travel, hangar, nearby players and ships, shared intel you already receive). Each row is Source, Event type, Narrative, Timestamp. Source is the local player's handle for Game.log, or the sharing player's handle (and org/group when known) for shared intel. Event type is a short label (Party join, Quantum travel, Hangar exit). Timestamp is relative ("9 minutes ago", auto-updating) or exact 24-hour local time; the choice is in Options and hovering shows the other form. Source, Event type and Timestamp columns are optional and remembered; the narrative is always shown and wraps (it is not cut off). Rows are oldest-first by the event's own timestamp (Game.log / log-tail order); late shared or history-derived lines insert in place. Filter by type, in-memory cap, auto-scroll that pauses when you scroll up. Display-only: nothing new is shared or sent to SENTRY, and the log is not written to disk. Turning Intel sharing off clears shared (non-local) rows from this list.
- **Pop-out and Events pages stay on their own files.** The data-flow pop-out blocks in-window navigation, new windows, and `<webview>` tags, and opens https links in the system browser only. Events and Data pages declare a tight Content-Security-Policy. Org avatar lookups only accept ids matching `[A-Za-z0-9_-]{1,32}`. Data-page avatars (citizen and org) load through the main-process in-memory cache as `data:` URLs so the tight CSP does not need remote `img-src`. Mention pickers on Search, Contact report, Intel, Battle, the in-game HUD and the name reader use the same cache; `data:` avatars must be base64 PNG/JPEG/WebP/GIF.
- **Ship parts are no longer counted as ships (FP report #4).** Ship detection (`ship-hull`, `ship-bracket`, and presence) now skips ship components such as radar (`RADR_*`), displays/MFDs, seats (`*_Seat_*`), turrets, `SCItem_*` and similar, and skips Game.log itemport/attachment lines (`Failed to attach to itemport`, `Parent:`/`ItemportId:`). Example: `RADR_Display` inside an RSI Mantis pilot seat showed up as a ship. Test added in `scripts/test_log_parse.js`.

## 0.1.130 — 2026-10-23

- **No more freeze or heavy disk use at start-up.** The contacts file was being rewritten in full for every chunk of Game.log history read at launch, which could freeze the Overlay and cause a lot of disk writes with a large Game.log. Changes are now saved together, at most every 3 seconds, and once more when you quit. The file is written to a temporary copy first and then swapped in, so an interrupted write cannot damage it.
- **No repeated history restarts at launch.** The Overlay asks to start reading Game.log several times while it starts. Asking again for the file it is already reading now does nothing, instead of throwing away the history read and starting it over.
- **Old party markers no longer stick.** A party marker saved on your PC expires after 30 minutes without that player being seen, and starting a new Game.log session clears the party. Your own row no longer shows "in party" because of an old saved marker on another player.
- **New "Clear party" menu item** in the Contacts window (Players view). It forgets the current party and leaves every other contact as it is.

## 0.1.129 — 2026-10-22

- **Your own row is no longer shown as "in party"** when you are in a party. Only your party mates are marked.
- **Global chat options apply live.** Switching "Read global chat" or "Include global chat contacts" now takes effect on the running reader straight away. You no longer have to restart the reader.
- **The in-game HUD no longer steals focus in window mode.** Clicking a button in the Overlay window used to bring Star Citizen to the front. The HUD now only changes focus when you enter or leave its editor, so overlay mode behaves as before.
- **Game-internal names are no longer taken as players.** Names that look like code variables (for example `m_` followed by camel case) are rejected as player handles, so they cannot be shown or shared as contacts.
- **Fixed a stuck shared-intel poll.** If a whole page of shared intel was for another server, the Overlay kept asking for the same page. It now moves on.
- **New "Show inputs from all shards" checkbox in the Data view** (off by default, remembered on this PC). Off: Inputs list only the people who share with you and are on your own server. On: everyone who shares with you, on every server, as before. This only changes what the list shows, not what is received or sent.
## 0.1.128 — 2026-10-19

- **"Last seen in-game" replaces Location.** The Contacts list now has a "Last seen in-game" column for players and ships, on by default. It shows the newest place a player or ship was seen in the game, how long ago, and where that came from: your log (this PC's Game.log), shared (another player's shared sighting) or report (a contact report you can see). With no place it shows "unknown". It never shows the RSI profile location.
- **RSI location is its own column**, off by default. Turn it on under Columns if you want it.
- Existing installs get the new columns once, in the old Location column's place. All your other column choices are kept, and filters on Location move to "Last seen in-game".
- Contact-report places are only looked up while Intel sharing is on (off by default) and you are signed in. SENTRY only answers with reports you can see, and turning sharing off clears them right away. Players known only from archived Game.logs are never looked up.

## 0.1.127 — 2026-10-18

- **More from Game.log.** The Overlay now reads lines it used to skip: a party member linked to your quantum jump, crime and restricted-area notices, party changes (new leader, new member, invite expired), the hangar queue, the station traffic control you talk to, which hangar a ship was retrieved to, and missions (shared missions, who joined or left, result and contract).
- **Quantum-linked players are party members.** A player whose quantum jump is linked to yours is shown as a party member and grouped under Party.
- **Location column on by default** for players and ships, also for existing installs (once). If you turn it off, it stays off.
- **Better locations.** Players keep their own last place, kills and ship destruction fill in where they happened, split hangar lines are read, places have friendly names (New Babbage), your row and your current ship follow you, quantum travel shows "In quantum to …", and older places show "Last known: … (12m ago)".
- **Mission members can be shared.** With intel sharing on (off by default), who joined or left your shared mission is sent to SENTRY with their game ID, and their name when it is already known. The mission itself is not sent. Old and archived log lines are never shared.

## 0.1.126 — 2026-10-17

- **Quick bar.** One row of buttons under the tab buttons that changes with the view and fits a 400px window. Contacts (Players): filter box, Sort (last seen, reputation worst first or best first, name, org, times seen), Party (all, hide party, party only), Show (all, flagged, recent), Org and Pause feed. Ships: filter box, Sort, Party, Stowed, Unnamed and Pause feed. Search: Scope (citizens, orgs, all), Recent, From contacts, Refresh and Pin. Data: View (inputs, outputs, sharers, all), Online only, Group by org, Collapse all and a read-only status pill. Battle: Range, Mine only, Pause and Clear. Density, Clear session, Pinned only and Columns are under ⋯. Intel sharing, Global Identity Mapping, archive reading and debug switches are never on the quick bar.
- Quick bar (v3): the bar above the Contacts list always shows the Contacts controls, even when Data, Search or Battle is open. Each of those panes now has its own bar at the top (Data: View, Online, By org, Collapse all, status). In Data the bar sits outside the diagram, so it never scales and the diagram fits the space below it.
- Quick bar: the ⋯ menu no longer gets stuck open. ⋯ toggles it, and it closes on an outside click, on Esc and after choosing an item.
- Contacts: new "Group by" button (⊞) for Players and Ships: None, Org, Reputation (Hostile < 33, Neutral 33–66, Friendly > 66, Unknown) or Party. Right-click for the full list. Remembered per list, and groups have collapsible headers with counts. Sorting applies within each group.
- Quick bar (v4): on Players and Ships, the sort, filter, group and action buttons now start at the left edge. The search box follows them, and ⋯ stays at the far right.
- Data view: when the window is too small for the full diagram at the smallest readable size, it switches to tabs (Inputs, Tracker, Outputs). Each tab shows one column with a scroll bar. It switches back once the full diagram fits again, with a small margin so it does not flicker. The last tab is remembered, and the quick bar, Intel sharing collapse and status legend stay in place.
- **Reputation colors are a smooth gradient.** Rows go from red at 0 through blue at 50 to green at 100, with every score in between blended. "Color by reputation" is now on by default. The quick bar sorts by reputation instead of filtering on a fixed threshold.
- **Intel sharing collapses in the Data view.** Click the empty part of the Intel sharing card to hide or show all your destinations. When collapsed, the card shows how many destinations are hidden. The Overlay remembers how you left it, and the diagram refits to the window.
- **Better defaults for new installs.** Tail Game.log (local only), Color by reputation, Show org activities, Show tags on global chat, Hide stowed ships, Close search results after opening a profile and Group sharers by org are now on for installs that never saved these options. Any choice you saved is kept. Ships no longer show "Times seen" by default. Intel sharing, Global Identity Mapping, archived Game.logs, every debug upload and the in-game HUD stay off.
- **Fewer duplicate options.** Party filtering is one setting (show all, hide party, party only) shared by the quick bar, Options and the Data view, so "Hide party" and "Party only" can no longer both be on. Options › Search has one "After opening a profile" choice (keep, shrink or close the list), Updates has one choice (install automatically, ask me, don't notify me), and the hotkey is labeled "Interact hotkey".

- **The Data view diagram shrinks to fit the window.** The data sources diagram now scales down to fit a smaller Data window instead of being cut off or stacked. It never grows above its normal size and never shrinks so far that its smallest text drops below 9.5px. Below that it stays at that size and you can scroll. The smallest Data view text (labels, chips, column headings, the Identity Tracker title) is now 12px, so the diagram can shrink to about 79% and row names stay easy to read.
- **Old logs no longer change your current shard.** When the optional archived Game.log reading (or the background read of older Game.log lines) found a shard in an old log, the Overlay could switch your current shard to it. Old and archived lines now only add history entries with their own time and their own shard. Your current shard, location, party and session come only from the live Game.log. If you start the Overlay mid-session, the shard named earlier in today's Game.log is used once that part has been read, unless a live line has already named one.

## 0.1.125 — 2026-10-16

- **Fewer repeat lookups.** Citizen and org lookups are kept for an hour on your PC and shared by every Overlay window, so the same name is not fetched again and again. A name SENTRY does not know is kept for 10 minutes. Refresh always fetches fresh data. The saved lookups belong to the signed-in account and are removed when you sign out.
- **Your intel stays current.** Notes, tags and reports are kept for only 2 minutes, in memory only. Your own edits show at once.
- **Optional: read archived Game.logs.** A new Data & Privacy option, off by default, also reads the older logs Star Citizen keeps in its logbackups folder, newest first, back 3 weeks by default. What it finds only fills your contact history on this PC. Nothing from it is shared, sent or added to Global Identity Mapping, and names found only there are looked up when you open them. Progress shows in the Data view Debug card.

## 0.1.124 — 2026-10-16

- **Fast start with a large Game.log.** The Overlay now starts reading at the end of Game.log. Lines written while it runs are handled at once, as before. Older lines are read slowly in the background and pause whenever new lines arrive, so the window stays responsive.
- **Old log entries stay on your PC.** Game.log history only fills your local contacts. Nothing older than 20 minutes, by the time in the log line, is shared or sent to SENTRY.
- **Shared intel keeps its original time.** Every shared item carries the time it was written to Game.log. Contacts are ordered by that time, and an older item never moves a contact above one with newer activity.
- **Gentler SENTRY lookups.** Contacts on screen are looked up first. Lookups for older contacts use a small separate budget, skip names already looked up or on the way, and wait when SENTRY asks the Overlay to slow down.
- **Picks up where it left off.** The Overlay remembers how far it read each Game.log, so a restart does not read the same history again. A new Game.log starts fresh.
- **History progress in the Data view.** The Debug card shows "Game.log: reading history X%" while the background read runs.

## 0.1.123 — 2026-10-16

- **Share destination search is close to instant.** Matches from your recent destinations, your Share Groups, the people who share with you and your current contacts show as soon as you type. SENTRY's results are added a moment later, without the list jumping around.
- **Faster SENTRY search.** Citizen and org searches for share destinations are much faster on SENTRY's side. Typing quickly cancels the older searches instead of queueing them, and avatars load in the background without holding up the list.

## 0.1.122 — 2026-10-16

- **Global Identity Mapping moves into the Identity tracker.** The Global Identity Mapping tile now sits in the middle with Players and Ships. It shows the number of entities tracked, including players with no handle yet. The Identity tracker card keeps the total events per minute.
- **Global Identity Mapping database tiles.** A new input tile shows names received from SENTRY, and a new output tile shows pairs pushed to SENTRY. Each shows the session total, events per minute and the last time. Direct lines link input, middle and output, and they only animate on real events.
- **One switch for Global Identity Mapping.** All three tiles share the same switch: turning it off on any of them turns it off everywhere. Still off by default.

## 0.1.121 — 2026-10-16

- **Identity tracker in the Data view.** The middle card is now the Identity tracker. Every input flows into it and every output pulls from it. It shows events per minute and how many players and ships are tracked, including players known only by a game ID with no handle yet. Players and Ships are tiles inside it, each with its own events per minute and a breakdown by source (Game.log, global chat, nearby, shared and so on). The separate Players list and Ships list outputs are gone.
- **Your own name is shared whenever you share.** "Show my name to people I share with" no longer has its own switch. While Intel sharing is on, the people you share with see your name instead of a game ID.
- **Global Identity Mapping.** "Help put names on party members (two-way)" is now Global Identity Mapping, in its own tile at the bottom of the Data view. It shows how many game ID–handle pairs your Overlay pushed and how many names it received this session, with the last time for each. Still off by default.
- **No more "Intel sharing · SENTRY uploads" tile.** The Intel sharing switch now heads the Sending group. Queued items and upload errors show on each destination.
- **Live events per minute on every tile.** Every input and output tile in the Data view shows a live events-per-minute figure based on real activity: 0 when idle, "off" when its switch is off. SENTRY lookups also show how many lookups ran this session.
- **Name reader is the parent of its screen sources.** In the Data view, Name reader is one input with Global chat and HUD / scan names nested inside it. Turning off Name reader turns off everything under it. Each sub-source keeps its own switch, and both levels show events per minute. Global chat players are still always looked up.
- **No more "Local chat" input.** Star Citizen has no local chat. Names the name reader picks up from party, org or friend chat tags now count under HUD / scan names. Intel from older Overlays tagged "local chat" is read the same way.

## 0.1.120 — 2026-10-16

- **Source tags are a "Sources" field.** The tag that says where a contact came from is now the Sources field in Appearance and follows your field order. It no longer sits in front of the handle or ship name.
- **Org activity chips (Appearance, off by default).** Show an org's activities as colored chips on contact rows and brief cards: red for harmful ones (Piracy, Smuggling, Infiltration), green for helpful ones (Medical, Security, Bounty Hunting), blue for the rest (Trading, Resources, Exploration and so on). Each activity has its own color.
- **Org and group counts no longer count you.** "1 online / 1 on your server" under an org or Share Group destination means someone other than you.
- **Adding a share destination works again.** Clicking a suggestion or pressing Enter now adds it (Share Groups included), and you get a message: added, already a destination, or why it failed. Suggestions and destinations show the citizen / org / Share Group icon and the avatar when there is one.
- **Everyone who shares with you is listed.** SENTRY now remembers who you share with and who has shared with you. Inputs list them all with online / offline status, online first and then A to Z, with a new "Online only" filter.
- **Outputs show when nobody would receive.** Intel sharing, destinations and the lists show an idle state with real counts when no one is online to receive, instead of looking active. SENTRY uploads show their real state.
- **Clearer game ID options.** "Show my name to people I share with" and "Help put names on party members (two-way)" replace the two "geid names" options, with plain-language tooltips.
- **Collapsible groups.** The Debug group and org groups in Inputs collapse when you click the empty part of the card. They start expanded and remember how you left them.
- **Each card's ⚙ opens its own options.** A small panel next to the card shows only the options for that source or output (its switch, its filters, Force receive, org filter, destinations, debug types). Close it by clicking outside or pressing Esc. Cards with nothing extra to set have no ⚙.
- **Debug outputs show real activity.** Each debug type shows how many items were sent this session, when the last one went, how many are waiting and how many failed, and the flow only moves when something is actually sent. Types that are off show as off.

## 0.1.119 — 2026-10-16

- **New Data view.** The Share and Intel buttons are replaced by one Data view. Inputs (your Game.log, chats, party, name reader, nearby ships, kill feed, and everyone who shares with you) are on the left, outputs (your Players and Ships lists, intel sharing, SENTRY uploads, destinations, geid modes and debug uploads) are on the right, and an animated flow shows what is moving. Each row has an on/off valve, live status, a Fix button when something is wrong and a tooltip explaining it.
- **Where every contact came from.** Contacts show source chips (e.g. `SynthHoot:Global chat` for shared intel, `Party` for your own) with first and last seen on hover.
- **Filters per sharer.** Set which kinds of shared intel you accept from each sharer, or from everyone with the default filter. Your old "Add shared intel seen in ..." switches carry over unchanged.
- **Group sharers by org**, with one valve and filter for the whole org.
- **New sharers on your server are shown by default.** You can still switch any sharer off. Your own intel sharing and geid sharing stay off until you turn them on.
- **Intel is never re-shared.** Intel you received from someone else is never passed on, and SENTRY refuses uploads that carry it.
- **Association events.** Ship-to-player links you make are shared tagged "Association", and receivers can filter them.
- **All debug uploads are off by default, health reports included.** Existing users are switched off once unless they turned health reports on themselves. Game.log lines and parser unknowns are now separate switches.
- **Options has 5 tabs** instead of 8, and a new "Reduce animation" switch. Global chat lookups always run regardless of filters.

## 0.1.118 — 2026-10-15

- **Shared intel says where it was seen.** Each shared player or ship now carries where the sender saw it: global chat, local chat, party, HUD / scan, nearby ships, kill feed, or other game log events. Hover a shared contact to see, for example, "shared by SynthPilotA, seen in global chat".
- **Your source settings apply to shared intel.** Options has new "Add shared intel seen in ..." switches next to "Add global chat to Contacts". Shared intel is added to your Contacts only if at least one of its sources is switched on; global chat follows "Add global chat to Contacts". Intel from older Overlay versions has no source and follows the new "Accept shared intel with unknown source" switch (on by default).
- **Global chat players are always looked up.** With the global chat options off, names in global chat (and shared players your settings keep off the list) are still looked up in SENTRY and cached, so their profiles are ready if they show up nearby. The switches only control what is added to Contacts and the HUD.
- Data & Privacy now says shared intel includes where it was seen.

## 0.1.114 — 2026-10-15

- **Your own game ID while you share intel (on by default).** If you share intel with anyone, or anyone shares with you, your Overlay tells SENTRY your own game ID, handle and current server so intel and names reach the right people. It only ever sends your own, from your own login line and the server your Overlay detected, never other players'. Only people you share intel with on the same server can see it, and it is not added to the full geid map. This stops when you have no shares. Deleted 1 hour after the last update. It may also be used for service analytics and for monitoring activity on a server. Options > Data & Privacy has the switch, a count and a Delete button. The full two-way geid map stays a separate opt-in, off by default.
- **Intel stays on your server.** When intel sharing is on, your Overlay reports which server you're on so shared intel only goes to people you share with on the same server. When you leave a server, the Overlay now tells SENTRY straight away, and intel queued from your old server is no longer delivered (except from senders you chose to always receive). Placeholder server names such as "unknown" or "local_shard" never count as a server.

## 0.1.113 — 2026-10-15

- **New Options > Data & Privacy tab.** One place to see what the Overlay sends to SENTRY and gets back from it and from other users. The top section, Core sharing and uploads, covers lookups, the Players list, intel sharing and Game.log intel (still opt-in and off by default, and you can switch it here), contacts, notes and reports, health reports, and the geid map. For each it says what is sent, what it is tied to and how long it is kept, and where it applies it shows a switch and how much of your own data is on our servers. You can delete your own wrong-contact reports and geid map contributions, and ask us to erase your health reports.
- **geid map is off by default and works both ways.** If you turn it on, your Overlay adds the game-ID, RSI handle and server (shard) ID pairs it sees to the shared map, and uses the map for your current server to name players. Nothing is looked up across servers. Pairs show which server players were on; the map is mainly for naming players in the Overlay and may also be used for service analytics and for monitoring activity on a server. While it is off, the Overlay neither sends nor downloads, and SENTRY refuses both for your account. You can't download without contributing. It starts off for everyone, including 0.1.112 users, until you turn it on. Each pair is dropped 1 hour after it was last updated, on SENTRY and in the Overlay. Intel sharing no longer controls this.
- **Debug uploads, each with its own opt-in.** At the bottom of the tab: debug screenshots, debug Game.log (including unknown-line samples), other telemetry (usage and performance), and forwarding Overlay client logs after a crash or error. All are off by default. Each one shows what it is tied to, how long it is kept, a live count of what you have on our servers (log lines, screenshots, reports, events), and a Delete button that asks you to confirm first. Items under a legal hold are kept and shown as "held". Turning an option off stops new uploads and clears anything of that type still waiting on your PC.
- **Health reports vs. other telemetry.** Health reports (start/stop, update results, errors, crashes) stay on unless you turn them off. Feature-usage, option, upload and performance counts are now sent only if you opt in.
- **Shard detection fix.** Your own entry (and anything seen before Star Citizen named the server) now gets the shard once it is known, instead of showing "unknown". Placeholder `local_shard` values are never used as a shard.

## 0.1.112 — 2026-10-15

- **Party members get names.** Star Citizen's Game.log lists party members only by a game id, not by name, so after joining someone else's party the Overlay could count your party but not show who was in it. The Overlay now remembers which id belongs to which player whenever Game.log puts the two together, and SENTRY shares those names with every signed-in Overlay user on the same server. When a party member's name becomes known, they appear in Players with the party mark. Players are only listed once their RSI handle is known; the game ids are never shown.
- **What is shared, and when.** Only with intel sharing on (off by default) does the Overlay send SENTRY the id, RSI handle and server id it saw. Reading names other Overlay users shared works for every signed-in user. The Overlay fetches the server's name list once when you join a server (and again when you switch servers), then only new names.

## 0.1.111 — 2026-10-13

- **Name reader for everyone.** The global-chat name reader is no longer a staff preview: every signed-in Overlay user can turn it on in Options > Reader or with the Reader button. It stays off until you turn it on, your system still asks you to share the game window, and name lookups still need NAVCOM-ID sign-in. Signed-out users now see "Sign in with NAVCOM-ID to use the name reader" instead of "Coming soon". Intel sharing is unchanged: opt-in and off by default.

## 0.1.110 — 2026-10-13

- **Name reader confirms names again while SENTRY is busy.** In 0.1.109 a burst of upload or org errors on a busy SENTRY paused every name lookup for up to 5 minutes without saying so, so names were read but never added to Players. Each kind of traffic (lookups, uploads, posts, heartbeats, debug logs) now waits on its own, so upload trouble never pauses lookups. Waits still follow SENTRY's requested time or double from 2 seconds up to 5 minutes, a burst of parallel errors counts as one, and the first success ends the wait. Names skipped during a wait are queued and checked again, and the log says when a wait starts and ends.
- **Debug logs never get in the way, and are never lost.** Health reports, debug lines and unknown game-log lines are the lowest priority. They are saved to a queue on disk (it survives restarts, and repeats are merged so it stays small), and are sent in small batches only when everything else is quiet and healthy, with their own wait if SENTRY is busy. When SENTRY reports how many requests are left in the current minute, the Overlay keeps enough for its normal lookups, intel, contacts and heartbeats and only uses what is spare for debug uploads; without that information it simply waits as above. They never hold up lookups, Players, the intel feed, contacts or sign-in.

## 0.1.109 — 2026-10-13

- **Org activities.** Org briefs show the org's RSI primary and secondary activity (for example Security and Resources), read from SENTRY. New orgs show "not fetched yet" until SENTRY refreshes them. Both are on by default and can be moved or hidden in brief fields.
- **Much gentler on SENTRY when it is busy.** When SENTRY is overloaded or asks the Overlay to slow down, every upload, heartbeat and lookup now waits together: it follows the wait time SENTRY asks for, or else waits 2 seconds and doubles each time up to 5 minutes, instead of retrying right away. Unknown game-log lines are merged and sent in one small batch every 30 seconds, with a cap on how many are held.
- **Only one Overlay runs at a time.** Starting the Overlay again brings the open one to the front and the second copy closes immediately.
- **Recent changes show what changed.** The Recent changes list now lists each changed field (including activity changes) with old and new values, instead of a blank "field" row.

## 0.1.108 — 2026-10-13

- **Names read cleanly are now confirmed.** A rate limit on log uploads paused every name lookup, and a failed spelling check could throw away a good read. Neither happens now. Text glued onto the front of a name ("onsSynthArgos") is stripped using the form seen in other frames.
- **No more second Overlay window at launch.** Since 0.1.105 the name reader opened the classic Contacts window every time the Overlay started with the reader on. It now opens only when you turn the reader on yourself. The hidden reader window has no UI, is never shown, and comes back hidden if something closes it.
- **New players show up once SENTRY learns them.** If the name reader sees a name SENTRY has no record of yet (in 2 or more frames), it asks SENTRY to fetch it from RSI. It checks again after 30s, 1m and 2m, then every 5 minutes for up to an hour, and adds the player as soon as the record is complete. Names that don't exist on RSI are dropped.

## 0.1.107 — 2026-10-13

- **Name reader reads chat over hazard stripes and yellow backgrounds.** Each frame now uses one of several image clean-ups in turn (brightest colour, darkest colour, and a local-contrast pass), so names over striped or yellow scenery are no longer lost.
- **No more made-up names.** A misread name now always resolves to the player's real RSI handle (for example "SynthAlfa" -> SynthA1fa), never to the misread spelling. The reader tries the name exactly as read first, then look-alike letter fixes (1/l/I, 0/O), and adds an underscore only where there was a visible gap. A fix is only accepted when exactly one real player matches. If two real players match, the reader waits until the same spelling has been seen in at least two frames.
- Common English words are still never treated as names.

## 0.1.104 — 2026-10-13

- **Name reader resumes after restart.** If the name reader was left on, the Overlay now restarts the capture once sign-in confirms reader access. Previously the toggle showed "on" after a relaunch but nothing was captured or read until it was switched off and on again. On Linux/Wayland this means the window-share dialog appears at launch when the reader is on.

## 0.1.103 — 2026-10-13

- **Reader diagnostics when no frames arrive.** If the captured stream delivers no usable frames (stalled or stale Wayland/PipeWire source), the reader now still writes its `[reader]` health line (`empty=` count) and, with reader debug capture on, uploads the summary. Reader start failures are uploaded too (`diag-start`) when debug capture is on. Previously both cases left nothing on the server.

## 0.1.102 — 2026-10-13

- **Higher reader capture resolution.** The name reader now captures the game window at up to 5120 px wide / 2160 px tall (was 1280×720), keeping the window's aspect ratio. The world/HUD scan still runs on a ≤1280×720 copy; only the chat pass uses full resolution.
- **Extra chat OCR pass.** A second OCR worker reads the chat panel each tick (cropped, enlarged, colour-agnostic). Expect somewhat more CPU while the name reader is on. Nothing new is sent or shared.
- **Any resolution and aspect ratio.** The chat search area, enlargement and padding are computed from the game's 16:9 HUD area (centred on 21:9/32:9, full width on 16:10), with no fixed pixel offsets. Small screens (1280×720, 1366×768) get up to 4× enlargement and lower binarisation cuts; 4K and 5120×1440 crop first and stay within a fixed OCR pixel budget (≈4.5 MP per pass, ~1.3 MP once the chat panel is tracked).
- **Name reader reads global chat again (Linux ultrawide, busy cockpit backgrounds).** Root causes found on a real 3417×1426 Plasma screenshot: (1) capture was capped at 1280×720, so ~16 px chat text became ~6 px and OCR returned nothing; (2) the OCR whitelist had no `:`, so the `[GLOBAL] handle:` pattern could never match; (3) chat lines on a busy background come back with line confidence ~0 and were dropped by the 70 % gate; (4) the `[GLOBAL]` tag is often misread (`IGLDBALI`, `[GLOBAL!`, `jonspencer)`). The reader now captures up to 3840×2160, keeps the world/HUD pass at the old size, and runs a separate chat pass: crop the left chat area at full resolution, upscale, binarise on the brightest channel (any tag colour: orange, blue, green, red, yellow; white handles), OCR with `:` allowed, fuzzy tag match, per-word confidence, and follows the chat panel once found. Wrapped message lines are ignored. Optional `readerChatRegion` setting `{x,y,w,h}` overrides the search area. `[reader]` health lines now include `chatNames` and `chatRegion`.
- **Name reader health in the Overlay log.** The reader now logs which capture path worked (`getUserMedia` / `getDisplayMedia`) or failed, the stream size, and every 60 s a `[reader]` line with frames, black frames, average brightness, OCR character count, names read and errors. Saved locally in `overlay-log.json`.
- **Reader debug capture uploads a frame when nothing is read.** Previously debug capture only uploaded per parsed name, so a reader seeing black frames, the wrong window or unreadable text sent nothing. With debug capture on and no names in a 60 s window, Overlay uploads one downscaled frame plus the `[reader]` summary (shows as `diag-frame` in reader shots).

## 0.1.101 — 2026-10-13

- **Friendly ship names for new and variant ships.** Ship labels now resolve 4.10.x hulls and entity variants instead of showing raw ids such as `AEGS_Sabre_Raven_EX` or `RSI_Constellation_Andromeda_GS` (now "Aegis Sabre Raven EX", "RSI Constellation Mk IV Andromeda"). Names table refreshed from the game localization (adds Sabre Raven EX, S-65 Stingray, Skylark, Constellation Mk V, ATLS IKTI Akuma; Constellation Mk IV naming; fixes `,P`-flagged keys such as Zeus Wikelo specials). AI/NPC crews (`_PU_AI_*`, `_AI_Super_*`), `_GS` refresh hulls, wrecks, ATC managers, seats/turrets/dashboards/docking tubes and spawn tags map to the base ship; a few entity ids that differ from their localization key are aliased (Railen, Syulen, Pisces, Spirit, Mk V Centaurus, M80).
- **Readable fallback for unknown ships.** Anything still unknown shows as "Manufacturer Ship Variant" with underscores removed (e.g. `DRAK_Newship_Mk2_PU_AI_CRIM` → "Drake Newship Mk II").
- **Area intel nearby ships** now use friendly names (previously always raw, because the names table was not loaded in that window).
- **Linux/Wayland name reader: empty capture list after the share dialog.** On Plasma/Wayland the xdg-desktop-portal returns only the window you picked, and every `desktopCapturer.getSources` call started a new portal session (Options list, reader start, display-media handler and the per-tick overlay-mask check each asked again), with `window`+`screen` types and no thumbnail, so the picked window was lost and the list came back empty. Overlay now asks the portal once for a window (with a real thumbnail so the PipeWire stream is negotiated), keeps that source for the session, accepts it whatever its name, enables `WebRTCPipeWireCapturer`, and stops re-querying on every OCR tick. Options shows a **Pick window again** button on Linux and a clear message if the dialog was cancelled.

## 0.1.100 — 2026-10-13

- **One sign-in method at a time.** The browser path and the code path no longer run together in one window. Choosing **Sign in with a code instead** stops the browser handoff poller and closes the local sign-in listener, so a browser tab that finishes on its own can no longer close the window or sign you in behind the code. **Open browser again** restarts the browser path and stops the code poller. The system browser opens only on the browser path.
- **Code with no wait.** A device code is fetched in the background as soon as the sign-in window opens and refreshed automatically before it gets stale (about 60 s), so the code shows instantly.
- **No false "failed".** Network errors, 499/5xx and rate limits on code start are retried quietly with backoff ("Getting a code…"). Only a real decline or expiry is shown as final.
- **Pickup retries.** The final token exchange retries 429/5xx/network errors with backoff (honouring Retry-After) instead of closing the window; a real failure keeps the window open with the error.
- **Instant sign-out.** Sign-out clears the session and updates the UI first, closes any open sign-in window (stopping its listeners and pollers), then uploads pending telemetry and calls the server logout in the background with a short timeout.
- **Handoff poll backs off on 429** (Retry-After, else doubling up to 15 s) instead of a fixed 2 s. New `scripts/test_signin_0100.js`.

## 0.1.99 — 2026-10-11

- **One-window NAVCOM-ID sign-in.** Sign in still opens your system browser exactly once (no Overlay popup, no embedded Discord page), but NAVCOM-ID now goes straight to Discord instead of showing its own "Sign in with Discord" page first. Click **Authorize** on Discord and the tab lands on a "You're signed in" page you can close. The return path is unchanged and follows RFC 8252: a one-time local return address on your own computer (`/done`, random port) with a one-time code, the in-memory handoff secret (only its hash travels), and NAVCOM-ID authorization code + PKCE with state/nonce checks on the server. NAVCOM-ID's own page now shows only for errors, blocked accounts, or when an app asks for a choice. Older Overlays (0.1.97/0.1.98) get the direct-to-Discord step too because it is decided on the server.
- **Sign in with a code instead (device-code fallback, RFC 8628 style).** The "Continue in your browser…" window has a new **Sign in with a code instead** button for when the browser on this PC can't finish sign-in. Overlay shows a short code (like `BCDF-GHJK`) and `NAVCOM-ID/device`; open that on your phone or any browser, sign in with Discord, enter the code, and approve. Overlay checks every few seconds and signs in when you approve. Codes last about 10 minutes, work once, and all limits (code entry attempts, polling speed, brute-force lockout, blocked accounts) are enforced by NAVCOM-ID and SENTRY-API, not the Overlay. Overlay only shows `NAVCOM-ID` addresses and never logs the poll token or pickup. New `src/main/device-login.js`, tested by `scripts/test_device_login.js`.

## 0.1.98 — 2026-10-10

- **New Game.log intel, collected and shown on your PC (parsepack 2026.10.10-1, now 2026.10.10-2).** Overlay now reads other players' party display names and name tags (leader changes and leave notices), nearby ships (ATC), your own place names and quantum route start and destination, and kills or ship destruction if the game logs them again. They are shown in **Contacts → Area intel**, which is kept in memory only. Train co-riders in your carriage now show up as contacts.
- **Sent only when you turn on intel sharing.** These events go to SENTRY, and on to the people you share with, only through the normal intel-sharing path. That needs you signed in with **Share intel** turned on (the Share window toggle, formerly "Forward"). Sharing is still **off by default**. With it off, nothing from this release leaves your PC. Any events queued before you turn sharing off are dropped, not sent later, and parsepack rule-hit counts for the new `intel:*` rules stay local too. All of these uploads now go through one gate (`src/main/intel-gate.js`), and `scripts/test_intel_gate.js` checks that nothing is sent with sharing off. Missions and friend activity are parsed only for local use and are never uploaded. User and computer name scrubbing and the Game.log debug opt-in are unchanged.
- **Fewer duplicates.** Quantum-calibration and party/crew notices are counted once instead of 3-4 times. A name-only HUD toast (often an invite or friend sender) no longer marks that player as in your party. Jurisdiction echoes no longer repeat location updates.
- **Party view follows your current party.** Overlay now reads the 4.x party lifecycle lines (accept invitation, leave group, "You have left the party", "You have joined", disband, leadership transfer) and your own party-marker events. Joining, switching or leaving a party resets the party view, so it shows only current members, and late notices about the party you just left no longer wipe the new one. Contacts → Area intel shows the current party size and leader. `scripts/test_party_lifecycle.js` replays a synthetic session (and, when given, real logs) and checks the party state at each step.
- **Field names and engine tokens are never shown as players.** Stricter handle check (RSI handle shape, 3-60 letters/digits/`_`/`-`) plus a denylist: log keys such as `ownerId` / `locationId`, camelCase `…Id`/`…Guid` field names, entity instance names such as `PartyMemberMarker_<id>` or `<Class>_<12-digit id>`, GUIDs, hex and numeric-only strings are rejected everywhere a handle is extracted and before anything is uploaded. SENTRY-API applies the same check on ingest, and parsepack 2026.10.10-2 tightens the OnOwnerRemoved rules. `scripts/test_handle_falsepositives.js` covers the reported cases.
- SENTRY-API accepts the new kinds `ship-nearby`, `kill` and `vehicle-destruction` with an allowlist for extra fields. Overlay 0.1.97 already works with the new parsepack. It does not know the new kinds and simply does not send them.

## 0.1.97 — 2026-10-10

- **Windows NAVCOM-ID sign-in opens in your system browser (fixes blank Discord popup).** Windows now uses the same secure handoff as Linux 0.1.92+: Overlay opens sentry-api `/oauth/login?client=overlay&handoff=&hc=&port=` in the default browser, listens on a local port on your own computer (`/done`), and polls `POST /api/v1/auth/handoff`. Only the hash of the in-memory secret is in the URL; the local one-time code, NAVCOM-ID PKCE, and Discord state checks are unchanged, and no tokens travel in URLs. Overlay shows "Continue in your browser…" with Cancel and Open browser again. 0.1.82–0.1.96 rendered Discord OAuth inside the Overlay login window, where the Discord page could stay blank and never return to NAVCOM-ID.

## 0.1.96 — 2026-10-08

- **Game.log off-PC sends stay opt-in.** Local "Tail Game.log for extra intel" no longer posts unknown-line samples to SENTRY. Parser-debug samples, the verbose stream, and the one-time Upload button remain the only paths that can send Game.log text, and all require an explicit user action (toggle or click). Fresh installs and upgrades still default every automatic send off; the legacy `verboseLogForward` key is still dropped on load.
- **Overlay telemetry.** When signed in, Overlay posts operational events to `POST /api/v1/overlay/telemetry` with the existing NAVCOM-ID session. Payload is schema-limited (no free text): `app_version`, OS family, and events for app start/stop, errors/crashes, feature usage counts, and upload stats. Identity scrubbing runs on the payload. The client does not store or send server-side relay credentials.
- **Batched Game.log debug stream.** Verbose-tail uses a bounded in-memory queue, flushes every few seconds or at a line/byte cap, drops oldest lines when full (dropped count is reported), and retries 429/5xx with jittered exponential backoff that honors `Retry-After`. Retries are capped. The one-time Game.log upload and **Delete my uploaded debug logs** are unchanged.


## 0.1.95 — 2026-10-04

- **Delete uploaded debug logs (Options → Contacts).** Next to **Send Game.log lines to SENTRY for parser debugging**, **Delete my uploaded debug logs** previews then permanently deletes that citizen's uploaded debug Game.log inbox and verbose-tail data via `GET` / `DELETE` `/api/v1/overlay/debug-logs`. 200 body is `{files_deleted, lines_deleted, bytes_deleted, held_kept, deleted_at}` (`deleted_at` is null on GET). Uses the existing Overlay user session (401 if signed out; API tokens that are not a user session are 403). 429 shows `Retry-After`. Confirm shows counts first. Deleting does not change the opt-in; if it is still on, Overlay suggests turning it off to stop future uploads. Same control on Windows and Linux.
- **Client-side identity scrub on debug Game.log upload and stream.** Before verbose-tail, the one-time Game.log upload, or parsepack unknown samples leave the client, Overlay replaces Windows user-profile paths, `%USERPROFILE%`, OneDrive home paths, Linux home paths, and Wine/Proton user paths with `<user>`, and replaces the machine hostname and OS account name wherever they appear. Session IDs, bearer tokens, cookies, and API keys were already masked. Bare-word replacement of the account name / hostname skips generic names that are also Game.log words (`User`, `Player`, `deck`, `steamdeck`, …), names shorter than 3 characters, and your own in-game handle, so parsing and kill/login attribution keep working; paths are always scrubbed. Only log content (`lines`, `hits`, `skips`) is scrubbed in verbose-tail; the handle, shard and version metadata are sent unchanged. If the server keeps older uploads it cannot confirm as yours (`legacy_unverified_kept`), Overlay says so and points to support.
- **Share Groups are never shown as public.** SENTRY-API now shows a Share Group (and anything shared to it) only to its owner and members. Overlay copy follows: the "Public" visibility option is now **Members only**, "Public Share Groups you are in" is now **Share Groups you are in**, and chips say `members only`. The API value `visibility: "public"` is unchanged, so older Overlay builds keep working; they just still show the old wording.

## 0.1.94 — 2026-10-01

- **Game.log debug forwarding is opt-in and off by default.** Before this, the overlay switched on Game.log line forwarding to SENTRY automatically for every signed-in org member. Now only a new Options toggle, **Send Game.log lines to SENTRY for parser debugging**, turns it on. The toggle has a description of what it sends and what it does not send. Membership no longer enables it. The old auto-set `verboseLogForward` value is dropped on first launch, so every existing install starts with it off. "Tail Game.log for extra intel" and the one-time Game.log upload are unchanged.

## 0.1.93 — 2026-09-28

- Linux distribution channels: AppImage, deb, rpm, and tar.gz (x64). Official apt and rpm repos, plus AUR `sentry-overlay-bin`.
- Runtime install-type detection (AppImage, Windows, deb, rpm, AUR, tarball) selects update behavior. Build-time `resources/install-type` markers plus `dpkg -S` / `rpm -qf` fallbacks.
- AppImage self-updates from `overlay-latest.json` `linux.appimage` (sha256 verify, atomic replace next to `$APPIMAGE`, relaunch). Windows zip updater is unchanged (top-level `url` / `sha256`).
- deb/rpm/AUR: no self-update; non-blocking notice with the package-manager command. Tarball: notice with the download link.
- `overlay-latest.json` gains a backward-compatible `linux` section `{appimage,deb,rpm,tarball}`.
- Hardening: a deb/rpm/AUR marker always beats a leaked `APPIMAGE` env (no self-update for package-managed installs); AppImage update falls back to a download notice when the AppImage folder is not writable, re-verifies sha256 right before the atomic rename, and relaunches after the old process exits.
- Packaging: deb depends on `libasound2`, rpm uses rich deps (Fedora + openSUSE names, `alsa-lib`); postrm/%postun keep `/usr/bin/sentry-overlay` on upgrade; single desktop `MimeType`; deb marker repack keeps root:root ownership; rpm repo script fails if `rpm --addsign` fails; `.repo` uses the armored key.


## 0.1.92 — 2026-09-26

- Linux: **NAVCOM-ID sign-in is a system-browser handoff.** 0.1.91 opened only the Discord authorization page via `shell.openExternal` after Overlay had already loaded `/oauth/login` → NAVCOM-ID in partition `sentry-navcom-login`. The Discord state cookie stayed in Electron, so Firefox’s callback failed “Discord sign-in failed security check.” Even if it passed, sentry-api landed on `/oauth/done?pickup=` in Firefox and nothing reached Overlay (`sentry-overlay://` is not registered for plain AppImages on Plasma). Overlay now generates `handoff` / `secret` / `hc`, listens on a local port on your own computer (`/done`), `openExternal`s `/oauth/login?client=overlay&handoff=&hc=&port=`, and polls `POST /api/v1/auth/handoff` (202 pending / 200 pickup / 403). The local return only triggers an immediate poll. Continue in your browser… has Cancel and Open browser again; timeout clears errors. Secret stays in memory. Windows in-window Discord path unchanged.


## 0.1.91 — 2026-09-24

- Linux: **stop showing Discord inside the Overlay BrowserWindow.** The blank/black Discord-titled window on 0.1.90 still appeared as soon as Log in with Discord was clicked (in-window Discord + stub/watchdog/system-browser fallback was not enough). NAVCOM login stays in Overlay; when navigation would go to the Discord authorization page or `discord:`, Overlay immediately `shell.openExternal`s the canonical `Discord authorization?…` URL, shows **Continue in your browser…** in the popup (never a blank window titled Discord), and completes OAuth via `sentry-overlay://`. Windows Discord path unchanged (in-window web Discord).


## 0.1.90 — 2026-09-24

- Linux: NAVCOM-ID Discord sign-in blank hang after 0.1.89 (blank **as soon as** Log in with Discord — authorize UI never appeared). A screenshot showed a window titled **Discord** with an empty body — Discord https loaded, but Overlay kept reloading the main frame. Discord's authorize SPA probes `discord:` from hidden iframes (`frame-src` includes `discord:`). 0.1.89's protocol notify `loadURL(https)` on every probe interrupted SPA boot. Fix: inert HTML stub for `discord:` probes; only `loadURL` when the main frame is still on `discord:` / blank; rewrite `discord:`→https in-page; soft RPC WebSocket block (no throw); allow CF/hCaptcha popups; `backgroundThrottling: false`; blank-UI watchdog with system-browser fallback via `sentry-overlay://`. Force canonical the Discord authorization page in the same window on Discord OAuth start. Windows same code path. 0.1.88 Wayland unparent retained.

## 0.1.89 — 2026-09-24

- Linux: NAVCOM-ID Discord sign-in no longer hangs on a black/blank popup. The in-process `discord:` handler used to return an empty HTTP 204; when Discord navigated the login window onto that scheme, Linux left a dead document. Overlay now redirects (or HTML-hops) `discord:` / `discord-ptb:` / … to the matching the Discord authorization page authorize or login URL, and still blocks desktop RPC + forces the in-browser continuation. Windows Discord path unchanged.

## 0.1.88 — 2026-09-21

- Linux (Plasma/Wayland): Options no longer enumerates capture sources (`desktopCapturer.getSources`) at Settings init. That call opened the xdg-desktop-portal/PipeWire share picker on launch even though the name reader is off and Account/login do not need it. Sources still list when the user opens the capture dropdown or enables the name reader.
- Linux: NAVCOM-ID login window is unparented, `show: false` until `ready-to-show`, and uses `sandbox: false` like other Overlay windows. Parenting the OAuth popup to Overlay on Wayland produced a blank window and crash. Windows still parents the login window.

## 0.1.87 — 2026-09-20

- Options → Account → Share Groups: owned groups show current citizen and organization members. **Edit members** opens the same removable chip picker as create (click a chip or × to remove; typeahead for citizens/orgs). **Save** updates the group; **Cancel** closes without saving. Organization chips show a clear remove affordance.

## 0.1.86 — 2026-09-20

- Linux x64 build is a first-class pack target: AppImage (public download) plus optional `.deb`, with `sentry-overlay://` registered. Windows zip pack and auto-updater apply path are unchanged.
- Classic Overlay (contacts, settings, search, feed, NAVCOM-ID) runs on Linux. Frameless windows move with a Linux-safe cursor-follow path; `-webkit-app-region` stays as backup.
- In-game HUD remains Windows-only. Non-Windows builds disable `hudEnabled`, never spawn the PowerShell HWND tracker, and explain the gate in Options → Overlay.

## 0.1.85 — 2026-09-18

- Session token stays in the Overlay main process. `settings:get` / `settings:changed` no longer include `sessionToken`, and `navcom:token` is removed. Overlay API calls go through main, which attaches `Authorization`.
- `apiBase` on Options save is allowlisted to the SENTRY service. Other origins are rejected.

## 0.1.84 — 2026-09-17

- Discord NAVCOM-ID sign-in does not wait Discord’s ~1–2 minute “Opening Discord…” timer. Overlay blocks `discord:` and desktop RPC, forces Discord’s in-page web continuation immediately (the Continue in browser button is often missing until that timer), and jumps `/handoff` back to https authorize. `sentry-overlay://oauth/done?pickup=` is registered for a future NAVCOM return after Discord.exe.

## 0.1.83 — 2026-09-17

- Discord NAVCOM-ID sign-in stays in the Overlay login window (web Discord). Overlay blocks `discord:` app handoff so Windows Discord does not complete OAuth in the system browser and expire the request.

## 0.1.82 — 2026-09-17

- Sign in with NAVCOM-ID uses a fresh login window (no saved website cookies) and finishes Overlay sign-in after NAVCOM-ID approval, instead of leaving you on the SENTRY website inside the popup.

## 0.1.81 — 2026-09-16

- Separate Overlay and classic contacts view options; restore classic window close control; remove Interact from classic windows.

## 0.1.80 — 2026-09-15

- Contacts view (players + ships, just players, just ships, or a window for each) is on the Contacts window itself — glass HUD and classic chrome — so it does not take hunting through Options tabs. The same setting remains on Options → Contacts, now at the top of that tab.
- Overlay chrome Options still opens Display. That tab links to Contacts view; in-game HUD editor still has **Contact chips** (HUD placement, not list layout).


## 0.1.79 — 2026-09-14

- Contacts view (Options → Contacts): Players + ships in one stacked list, just players, just ships, or a window for each. Combined no longer requires flipping Players/Ships tabs. “A window for each” opens a separate classic Ships window; closing Players or Ships does not reset the other or the setting.
- Battle tracker **Add as enemy** uses the same red as the non-friendly composition pane.
- Overlay intel feed: live contact reports and battle tracks are clickable and open that id in the Battle Tracker drawer.


## 0.1.78 — 2026-09-14

- Classic Overlay windows (Contacts, Search, Share, Options, Feed, reports, ships) are normal desktop windows: not always-on-top, never click-through / ignore-mouse, always focusable.
- Interact grid (glass Interact / in-game HUD editor) no longer covers or steals hits from classic windows. Empty editor grid forwards mouse.
- Overlay chrome always offers Search, Share, and Options (glass HUD play and Interact). Debug tooling appears when available.


## 0.1.77 — 2026-09-14

- Mentions in Overlay intel feed notes, brief-card notes, and contact reports are clickable and open that citizen/org in Overlay Search (in-app profile), not an external browser.
- Brief-card note editor matches the glass HUD: stacked view/edit, Share with block (dropdown + chips + typeahead), auto-growing note field instead of the browser resize handle, and a Save / Cancel / Delete action row.


## 0.1.76 — 2026-09-14

- Restore the live glass HUD from 0.1.74. GitHub `main` had drifted to the older multi-window theme; Share Group + in-game HUD PRs merged onto that stale base and shipped as 0.1.75, which visually regressed. Public downloads rolled back to 0.1.74.
- Share Group / Share with on the glass UI: eligible Share Groups in citizen/org/group typeaheads, Share with chips on notes and contact reports, Account → Share Groups create/list/delete/default.
- In-game HUD beta opt-in, default off: external transparent Electron HWND-tracking overlay attached to `StarCitizen.exe`. No DirectX/Vulkan injection. Play HUD is always click-through; editor hotkey defaults to Ctrl+Shift+S. Glass overlay remains the primary desktop UI (drawers, keep-on-top, Interact).
- Windows auto-update apply/relaunch: wait until `SENTRY Overlay.exe` unlocks, retry copy, verify the payload, relaunch with retries, and write `userData/updates/apply.log`.


## 0.1.75 — 2026-09-14

- Recalled. Share Group / Share with UI parity with SENTRY-Web and in-game HUD beta shipped on stale multi-window `main`. Restored in 0.1.76 on the glass 0.1.74 base.


## 0.1.56 — 2026-08-28

- Overlay Debug window adds Entities (tracked players/ships across overlay senders) and Parsepack (local rule hit counters) tabs.
- Entities API lists occupancy-window contacts without applying the intel share graph. Parsepack snapshot is local-only.
- Debug chip is shown only when signed in with org SID WILDKNIGHT on NAVCOM-ID (`/auth/me` orgs). Signed out hides it.
- Debug Users, Events, and Entities lists honor the Contacts fall-off window.
- Keep overlay on top can be turned off (on by default).


## 0.1.54 — 2026-08-28

- Parsepack interpreter compiles JSON regex rules (never `eval`). Seed pack equals hardcoded `parseLine` + `DEFAULT_DROP_CONTAINS` so offline still works. Manifest fetch on start and when intel ACK says stale; only changed chunks download.
- Live Game.log tail reports unmatched non-ignore lines as unknown fingerprints (`POST /overlay/parsepack/unknowns`) and rule hits (`POST /overlay/parsepack/hits`). Distill upload is no longer the only unknown path.
- Shard: Join PU `shard[…]`, Update Shard Id, and SessionIDManager `pub_use…` ids stamp every forwarded intel event. Events queue until shard is known; blank shard is never sent.
- New keep parsers: AccountLoginCharacterStatus_Character, Expect Incoming Connection, SetVehicleSpawningInformations, Get player instance info, Player entered carriage, Calculate Route / Quantum Drive Arrived.
- New ignore: CPU Particle Limit, Gateway Schedule Unretrievable, CreationRefusedEntity, DuplicatedItemPorts, StatObjLoad, XT_Fire, CObjectiveMarkerComponent::RemoveFromPlayerDataBank, BuildingBlocks, Subsumption Error.
- Parse-context scratchpad of typed IDs (reject `4294967295`, `classCrc`, nil UUID). Vehicle TTL 90m, GEID session, inventory 20m. Delayed identify: VehicleEntityId then later `Class_12digit` emits ship + held facts (Hornet `900000000215`).
- Intel-stream KINDS add inventory, session, loot, equipment, vehicles (location already present; HUD jurisdiction also emits `location`). **API must allow those kinds** — live schema on 2026-08-28 still omits them.
- Contacts ingest inventory / session / vehicles / location. WKS-only Overlay Debug window (citizens memberships `organization_sid=WILDKNIGHT`): active users + god-view events.
- Do not pack a zip until SENTRY-API lands matching parsepack + debug + intel-stream kind endpoints.


## 0.1.53 — 2026-08-27

- Ship contacts now record **sources** the same way players do: local Game.log is `gamelog`; forwarded intel uses the sender handle. Fall-off still applies.
- Overlay intel feed uses SENTRY-Web card chrome (shared `intel-feed.js` renderer).

## 0.1.52 — 2026-08-27

- Opening Search / Streams / Feed / Options does not resize the Contacts window. Density `setSize` only applies to the window that requested it. Saving contact-list options (columns, hide stowed, etc.) no longer snaps Contacts back to the Search 400×640 size.
- Titlebar Search, Streams, Feed, and Options stay highlighted while that sub-window is open.

## 0.1.51 — 2026-08-27

- Contacts: party from HUD invite handle + party-marker stream-out. **FPS weapon** column from `weapon_attach_hand_*`. **Corpse nearby** status when someone has lootable access to that player.

## 0.1.50 — 2026-08-27

- Contacts titlebar has Search, Streams, Feed, and Options on the main bar (hamburger drawer was not reachable after 0.1.49).
- Double-click a player, or right-click **Open in SENTRY Search**, opens Search (creates the window if needed) and loads that citizen.

## 0.1.49 — 2026-08-27

- Contacts is the main overlay window; Search / Streams / Feed / Options open from the hamburger drawer.
- After update, windows restore last position, size, and which panels were open.
- Hide stowed ships: stow no longer deletes the hull; toggling the option shows or hides immediately.
- Forwarded intel ships keep entity id / class so a sender's hulls appear on the receiver.
- Same-shard compare treats Join-PU `pub_use…_123_070` and Update-Shard `123_070` as the same PU.
- Sources table shows intel event counts. Ship list has column picker (times seen, sources, party, status).
- Status column from last Game.log event (KIA / stowed / crew). Party-only filter.
- Game.log: no kill/incap/headshot tags in the dumps compared. Keep parsers for lootable-access (`lost lootable access to [Handle]`), party marker stream-out, weapon-hand `AttachmentReceived`, HUD party invite/join/create. Cosmetic attachments stay drop-listed. Pending pack — no zip.
- Game.log keep parsers: ContextEstablisher Remote Change State Success (playerGEID, session, nodeId); OnRequestFetchVehicles (playerGEID + locationId); Inventory Mgmt Request Handle / Process (handle + playerGEID). Pending pack — do not ship a zip from this ticket.

## 0.1.48 — 2026-08-27

- Intel Streams: new destinations show up immediately as **Sources** on the receiver even if the sender has not heartbeated (Forward off). Overlay refreshes presence every 2s and on window focus. The sources list no longer depends on whether the sender is currently marked overlay-active.

## 0.1.47 — 2026-08-26

- Intel Streams: allowing an org or group fans the stream out as a source to those members. Destinations show overlay-active and same-shard member counts. Source receive checkboxes lock off-shard; right-click **Force enable** overrides the shard gate.

## 0.1.46 — 2026-08-26

- Intel Streams destinations: live citizen/org/group search (avatars + type icons), type column, × removes the allow row. Hotfix pack.

## 0.1.45 — 2026-08-26

- Hotfix: packaged app crashed on launch (`Cannot find module '../package.json'`). Main process now loads version from `../../package.json` (repo root), which exists in the asar.

## 0.1.44 — 2026-08-26

- Intel streams: Overlay + SENTRY-API framework to strip Game.log / reader hits into `sentry.overlay.intel-event.v1`, stamp PU `shardId`, heartbeat, allow/subscribe, and route events only to same-shard subscribers. Contacts **Streams** window (sources/destinations).
- OCR weekly 2026-08-26: ignore HUD/MFD/mission tokens from this week's votes; drop run-on OCR and short mixed-case mush; allow 4-letter handles; skip mission HUD + compass; ingest bottom-right nameplates; larger debug crop for that corner.
- Game.log keep parsers: InventoryManagementRequest / Inventory Token Flow (handle, playerGEID, container entity); Channel Connection Complete; ContextEstablisher Send/Delivery (playerGEID, session, nodeId). UpdateNotificationItem as comm-array enter/leave. Running parse context stamps last Join-PU / Update Shard Id `shardId` onto later events. `session` is launcher/auth-like, not a PU server; not copied onto other events. KB: `docs/gamelog-kb.md`.

## 0.1.43 — 2026-08-23

- HUD miss TTL: 404/stub 10 minutes; 5xx/429 ~60s (120s while `X-Sentry-Busy` / Retry-After). Skip new HUD citizen lookups while the API is marked busy.
- Pack-go follow-up to the OCR flood; no fetch-task rebuild.

## 0.1.42 — 2026-08-23

- Name reader is staff preview only. Everyone else sees **Coming soon** (no allowlist in the UI).
- OCR: world/HUD tokens only next to the reticle (or screen center), 4+ characters, Tesseract confidence ≥ 70; drop the word-level fallback that turned random HUD text into player lookups.
- Overlay HUD citizen lookups use `fetch=0` (no synchronous RSI fetch). API 404 / stub results post OCR-tuning `false_positive` samples. Lookups are single-flight with intel cache.
- Contacts right-click **False positive** reports the same OCR-tuning sample as SENTRY-Web, session-ignores that handle, and skips HUD for the rest of the session.
- Pack includes pending Overlay work already in the tree (0.1.41 queue: Game.log drop-list, contact-report compose, contacts context menu, capture rematch).
- Game.log upload: larger log files upload without the request being rejected.
- Optional Contacts setting (off by default): remove a ship from the list when Game.log reports it was stowed.

## 0.1.41 — 2026-08-23

- Contacts list right-click: Ignore (session), Pin/Unpin, Make Note (signed-in → SENTRY intel), Add debug notes (Game.log lines + reader crops on next Game.log upload).
- Game.log upload: fetch conservative drop-list from SENTRY-API `GET /overlay/gamelog/drop-patterns`, strip known-useless engine lines, keep unseen/identifying lines, distill filtered text, 25 MB cap.
- Name reader: no crash when `#scan-state` is missing; rematch capture sources by window name; Electron display-capture permission + getDisplayMedia fallback.
- Add Contact Report uses SENTRY-Web compose markup/calendar; catalog load uses `window.SentryApi` (no relative `file://` fetch); GET without Content-Type.
- Empty search + Enter shows global intel feed; footer **Feed** opens a live feed window.
- Auto-update: `cmpVersion` treats `0.1.40a` / `0.1.40-a` / the equivalent four-part version with revision 1 as the same hotfix rank so 0.1.40 clients see this zip.

## 0.1.40a — 2026-08-23

- Add Contact Report overlay window uses the SENTRY-Web compose markup and calendar (same JS/CSS as the website form).
- Name reader: do not crash when `#scan-state` is missing; rematch capture sources by window name; Electron display-capture permission + getDisplayMedia fallback.
- Contacts list: right-click Ignore (session), Pin/Unpin (stays on top of sort), Make Note (signed-in players → SENTRY intel), and Add debug notes (Game.log lines + reader crops packed for the next Game.log upload).
- Game.log upload: Overlay fetches a conservative drop-list from SENTRY-API (`GET /overlay/gamelog/drop-patterns`) and strips those known-useless engine lines before POST. Unseen lines and identifying datapoints are kept. Distill still runs on the filtered text. Cap remains 25 MB.
- Hotfix: Add Contact Report catalog load uses `window.SentryApi` and never fetches a relative `file://` URL when the API base is missing (was “Failed to fetch”). GET no longer sends `Content-Type`.
- Empty search + Enter shows the global intel feed in place of results/briefs; typing a query returns to search. Footer **Feed** opens a live intel-feed window. While that window is open, empty-search does not swap the results pane. Both views pick up new events without a manual refresh.
- Auto-update: 0.1.40 clients compare versions numerically only, so manifest `0.1.40-a` looked equal to `0.1.40`. Publish `overlay-latest.json` as the equivalent four-part version with revision 1 (same zip). New `cmpVersion` treats `0.1.40a` / `0.1.40-a` / the equivalent four-part version with revision 1 as the same hotfix rank.

## 0.1.40 — 2026-08-20

- Add Contact Report uses the Overlay NAVCOM-ID session (token already on disk). The dead “Log in with NAVCOM-ID” link in that window now starts Overlay login. Options no longer has a Reports tab.
- Contacts button on the main Overlay window toggles the contacts window closed if it is already open.
- Contact report **When it happened** defaults to now; picker cannot go into the future.

## 0.1.39 — 2026-08-20

- Game.log: SHUD observer (armistice / monitored / jurisdiction); Channel Disconnect drops that player from Contacts; `OnOwnerRemoved` last-seen only if the entity is already a known ship; docking-tube monitor (hull class + reserved vehicle id); PU `shardId` from Join PU / Update Shard Id.
- Game.log class names map to player-facing labels from `global.ini` (340 vehicles / 9325 items).
- Name reader: ignore Overlay chrome pixels (black-out Overlay window rects; mask the whole frame if capture source is Overlay); skip global-chat crops unless include-global is on; charset corrections (`synthocr-garbled` → `SynthOcr-Canonical`).
- Overlay UI: drop “Reader off”; Add Contact Report on the main window; compact contact-report cards.

## 0.1.38 — 2026-08-20

- Reader-debug captures include Overlay **Capture source** (dropdown name). Not clamped to Star Citizen yet.

## 0.1.37 — 2026-08-19

- NAVCOM-ID session token is encrypted at rest in Overlay settings (Windows DPAPI via Electron safeStorage). Plaintext tokens are migrated on the next save.

## 0.1.36 — 2026-08-19

- Game.log upload success line: “Queued as upload N. Thank you for your contribution to making this tool better.”

## 0.1.35 — 2026-08-19

- Open citizen/org briefs refresh intel every 8 seconds while you are signed in, so notes, tags, and reputation from other SENTRY users appear without reloading the card.

## 0.1.34 — 2026-08-19

- Organization briefs paginate the member list (6–8 per page) instead of cutting off after 16. Next/Prev load further SENTRY membership pages when the org is larger than one API page.

## 0.1.33 — 2026-08-19

- Upload Game.log for analysis: if the path is missing, the file picker opens instead of showing a bare “Not Found”. HTTP failures show `SENTRY <status>: …`.

## 0.1.32 — 2026-08-19

- Tags view shows own + org + incoming tags (same combined list as SENTRY-Web). Org-inherited chips such as CVBG12 / Fuller0079 now appear. Edit tags stays personal (`own`) only.

## 0.1.31 — 2026-08-19

- Overlay no longer shows “Partial results — fetch still running.” The brief spinner is the only in-progress indicator.

## 0.1.30 — 2026-08-19

- Options → Contacts: Upload Game.log for analysis (latest ~2 MB). SENTRY stores it so an analysis ticket can be filed before any parser change is committed.

## 0.1.29 — 2026-08-19

- Game.log: hull spawn lines (e.g. `DRAK_Ironclad_…`) count as ships even without bracketed ids. `Player[handle]` and ship-channel joins (`Anvil Arrow : SynthPilotA`) map a handle onto Contacts. Docking-tube parts are ignored so they do not spawn duplicate "ships".

## 0.1.28 — 2026-08-19

- Send diagnostic logs no longer surfaces an Electron IPC error when the API rate-limits. The Options status line asks you to wait. One diagnostic POST per 5 minutes (auto reports and signed-in manual sends are separate quotas).

## 0.1.27 — 2026-08-19

- Brief options split tags into **Tags view** (chips only) and **Edit tags** (chip-input). Saved "Tags" settings keep both on.

## 0.1.26 — 2026-08-19

- Contacts layout (tab / columns / rows / windows) moved to Options → Contacts.
- Ships window opens beside Contacts instead of covering it, and is destroyed when you leave Windows layout. Closing it returns to Tab. The Contacts render loop no longer re-opens or focuses that window.

## 0.1.25 — 2026-08-19

- Game.log lines older than 15 minutes are ignored (hard-coded).
- Contacts layout: tab, split columns, split rows, or a separate ships window.

## 0.1.24 — 2026-08-19

- Contacts can tail Star Citizen `Game.log` (off by default) and split Players / Ships.
- Log + Reader toggles on the main overlay and Contacts. Hide-party filter. Ships share a color with linked pilots.
- Game.log path lives in Options → Contacts (Browse or default LIVE/PTU path).

## 0.1.23 — 2026-08-19

- Brief tags render as chips. Edit is a chip-input (Enter or comma to add, × to remove).
- Minimize and close send the overlay to the tray. Quit from the tray icon.
- Options → Display: start with the system (off by default).

## 0.1.22 — 2026-08-19

- Brief field order in Options applies immediately on the open citizen/org card. Fields render in that order instead of being split into two columns.

## 0.1.21 — 2026-08-19

- Contacts window gear opens Options on the Contacts tab.

## 0.1.20 — 2026-08-19

- Brief options split notes into **Note feed** (existing notes) and **Add note** (composer) for citizens and organizations. Saved settings that had a single Notes field keep both on.

## 0.1.19 — 2026-08-19

- Contacts overlay no longer shows the empty-state hint (“Turn on the name reader…”). Compact table + close only.

## 0.1.18 — 2026-08-19

- Options → Reader wording: “global chat” instead of “global names”.
- Name reader finds the ship/player reticle anywhere on screen (white, red, cyan, or green) instead of assuming the target is in the center. Red reticles mark the nearby handle as hostile.

## 0.1.17 — 2026-08-19

- Profile cards show a spinner next to the name while `finalized=false`. The status line no longer says “Profile still fetching — refreshing…”.
- Click-through (Ctrl+Shift+S) and the name-reader HUD no longer hit-test the mouse, so the cursor is not captured over those windows.
- Name reader only paints a HUD tag after SENTRY returns a real citizen (HTTP non-404, not a stub). Environment words such as Elevator are ignored.
- Optional reader debug capture (Options → Reader, off by default) crops each OCR name-hit and forwards it to SENTRY-API for human review.

## 0.1.16 — 2026-08-19
- Install and restart no longer extracts the zip on the UI thread. The helper extracts after the app quits, so the overlay does not freeze when an update is ready or applied.
- Update zips are hashed while they download. A matching `.sha256` sidecar is reused instead of hashing 115 MB again.
- Name-reader HUD is fully transparent and click-through; only handle/org/rep/tag chips paint.
- Overlay click-through mode (Ctrl+Shift+S) sends mouse events to Star Citizen.
- Search and briefs skip the stale cache and poll every 5s while `finalized=false`.
- Name reader ignores location text (e.g. Stanton Gateway), treats `[GLOBAL]` chat separately, looks up ship-serial-shaped tokens, and can auto-open a targeted player brief.
- Brief options: reputation slider, reputation value (`Rep: 50`, not editable), tags, and notes are separate sortable fields. Notes edit in place. Compact mode uses `[Save Intel]` text links.
- Reader tag slots (signed in): drag org / tags / reputation onto top, right, bottom, left.
- Contacts window is compact by default (table + close). Fall-off, columns, and text size live in Options → Contacts.

## 0.1.15 — 2026-08-18
- Contacts is a separate always-on-top window (titlebar button, or auto-open when the name reader starts).
- Table of last-seen reader handles with customizable columns, typed filters (dates before/after/between, reputation over/under/equal), and contact fall-off.
- Click a row to open that citizen brief on the main overlay.

## 0.1.14 — 2026-08-18
- Update zip is hashed in a worker thread. An already-downloaded zip is reused on the next launch instead of downloading and hashing 115 MB again on the UI thread (that was the freeze when Install and restart appeared, including after reopen).
- Diagnostic send always includes at least one line and keeps a short on-disk ring buffer so the button is not empty.
- Overlay briefs can add/edit/delete notes, set reputation, and edit tags while signed in.
- NAVCOM email-code login during overlay OAuth keeps the resume path (cookie backup) so the first OTP does not dump you on the NAVCOM home page.

## 0.1.13 — 2026-08-18
- Display: the option for showing pending lookups in search results was renamed to “Show pending fetches in search results”.
- NAVCOM-ID stay signed in across overlay restarts. The session token is no longer wiped when other options are saved. The login window reuses a persisted browser profile so NAVCOM does not ask again unless you signed out.
- Signed-in briefs no longer show “Private notes / reputation — sign in”. If you are signed in and there is no intel, the chip says “No private notes / reputation”. After you sign in, the open brief reloads private intel immediately.

## 0.1.12 — 2026-08-18
- Options window is placed entirely inside the visible work area (shifts left or clamps if it would open off-screen).
- Check for updates no longer freezes the UI when a zip finishes: progress is throttled, the banner shows Verifying… while the hash runs, and the hash yields so the window can keep painting. Install and restart appears after verify.
- Settings → Updates can send a diagnostic log to SENTRY-API (`POST /api/v1/overlay/logs`). Updater errors auto-forward. Tokens are stripped.

## 0.1.11 — 2026-08-18
- Brief options: removed Stub record as a displayable field (retired from saved settings too).
- Options window titlebar (SENTRY / Options) stays fixed so the window can always be dragged while scrolling tabs.


## 0.1.10 — 2026-08-18
- Show note previews on citizen/org briefs when signed in (not just a count chip).
- Newly added brief fields (e.g. Private intel) inherit product defaults for existing settings files.


## 0.1.9 — 2026-08-18

- New SENTRY mark: cyan hexagonal shield with a visor slit (replaces the letter-S tile). Used as the Windows app icon, in-window brand, and site favicon.

## 0.1.8 — 2026-08-18

- Settings (gear) opens a separate options window instead of replacing the overlay. Same cyan/navy style; the window sizes to its content.
- Options are split into tabs: Display, Brief, Reader, Updates, Account.
- Brief tab: choose any SENTRY-API field for citizen and organization profiles, and reorder them. Avatar/name stay at the top.
- Install and restart no longer runs a visible `cmd` / `ping` against a local port. Apply uses a hidden `wscript` helper.

## 0.1.7 — 2026-08-18

- Sign in with NAVCOM-ID from Settings. Private notes, tags, and reputation appear on briefs, search rows, and name-reader tags.
- Unauthenticated search and briefs stay the same.

## 0.1.6 — 2026-08-18

- Citizen profile org chips and org rows are clickable and open that organization’s brief.
- Search-result type marks: single-head silhouette for a citizen, three-head silhouette for an organization (replaces C / O letters).

## 0.1.5 — 2026-08-18

- Install and restart: extract with `tar` (no PowerShell window), `rmdir /s /q` fallback, robocopy apply, hidden cmd. Still never reuses `updates\extract`.
- One-click repair script on the Overlay page for people stuck on 0.1.2/0.1.3: clears leftover `extract\resources` then you can Install again.
- Optional auto-install (off by default). Relaunch restores the last search query and last profile.
- Optional: close the result list after clicking a profile (off by default).
- Optional: shrink the result list so the profile stays in view when the window is short (off by default).
- Pending fetch rows are hidden by default; Settings can show them.

## 0.1.4 — 2026-08-18

- In-app Install and restart no longer reuses `updates\\extract`. A leftover `resources` folder (or Windows file lock) was throwing ENOTEMPTY on rmdir.
- Extract now goes to a unique `extract-<timestamp>` directory. Leftover extract trees are renamed aside if they cannot be deleted.
- If you are on 0.1.2/0.1.3 and Install fails: delete `%AppData%\\Roaming\\sentry-overlay\\updates\\extract` and retry, or install this zip from the Overlay page. Later updates from 0.1.4 do not need that cleanup.

## 0.1.3 — 2026-08-18

- Update banner is fully hidden until a newer build exists (`hidden` no longer overridden by flex).
- “You are on the latest overlay” stays in Settings and clears after a few seconds instead of occupying the main status strip.
- Search defaults to citizens only (toggle next to the box, persisted). SENTRY API accepts optional `type=citizen|organization` without changing legacy `/search?query=`.
- Standard is a vertical dossier. Wide is a landscape intel board (more fields, org table). Compact stays a tight contacts list.
- Layout follows window aspect: portrait stacks, landscape arranges left-to-right.

## 0.1.2 — 2026-08-18

- Compact is a dense contacts-list mode (tight rows, smaller chrome), not only a smaller window.
- Name-reader tag placement: above, below, left, right. “Over name” removed.
- Stylized scrollbars.
- Update banner only appears when a newer build is ready, with Install and restart. No idle “Checking for updates…” text.
- Settings option to hide update notifications (off by default). Manual Check for updates still works.

## 0.1.1 — 2026-08-18

- Auto-update: checks the published `overlay-latest.json` manifest on startup and every 15 minutes.
- Settings → Check for updates. Soft banner when a newer build is ready.
- Install and restart replaces the app from the published zip after SHA-256 verification (HTTPS host allowlist only).
- 0.1.0 users must install 0.1.1 once by hand; later updates apply in-app.

## 0.1.0 — 2026-08-18

- First public overlay: frameless always-on-top window styled after NAVCOM-ID (cyan / navy).
- Search citizens and organizations through the public SENTRY API and show a compact brief (avatar, identity, enlisted/title, public orgs, org description).
- Window opacity slider and Compact / Standard / Wide size presets (window is also freely resizable).
- Optional name reader: OS desktop/window capture + OCR. Unauthenticated tags show handle + main org only. Placement: above / below / over the detected text.
- Turning the name reader off destroys the HUD window, stops capture tracks, and terminates the OCR worker.
- NAVCOM-ID sign-in control present but disabled (waits on NAVCOM-ID staff-approved client). Private notes / reputation remain locked.
- Download, changelog, and usage docs published at the Overlay download page
