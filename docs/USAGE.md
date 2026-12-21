# SENTRY Overlay — usage

## Install (Windows)

1. Download the Windows zip (`sentry-overlay-<version>-win-x64.zip`) from https://sentry.wildknightsquadron.com/overlay.html, or from the [GitHub Releases](https://github.com/Wild-Knight-Squadron/SENTRY-Overlay/releases) page. The stable release is 0.1.137; 0.1.138 is a pre-release for testing.
2. Unzip to a folder you control (for example `Documents\SENTRY Overlay`).
3. Run `SENTRY Overlay.exe`.
4. Windows SmartScreen may warn on the first launch of an unsigned build. Choose **More info → Run anyway** only if you downloaded it from sentry.wildknightsquadron.com.

There is no installer and nothing is written into Star Citizen.

## Install (Linux)

1. Download the Linux AppImage (`sentry-overlay-<version>-linux-x64.AppImage`) (or the `.deb` / `.rpm` / tarball) from the Overlay page, or install from the apt/dnf/zypper/AUR channels in `docs/LINUX.md`.
2. `chmod +x` the AppImage and run it. Package installs provide `sentry-overlay` on `PATH`.
3. Classic Overlay works: contacts, search, settings, feed, login/NAVCOM-ID. Drag the title bar / HUD chrome to move frameless windows.
4. **The in-game grid overlay** is toggled from **Overlay: Enabled / Disabled** on the main window (also in Options). On Windows it follows the Star Citizen window. On Linux it follows the game window when window detection is available; otherwise it uses a chosen monitor (or the primary display) and Options says so. In play mode it is always click-through. The main Overlay window is always opaque and clickable. If the config mode hotkey is not available, use Options → **Overlay Configuration** → **Turn config mode on**.

`sentry-overlay://` is registered for NAVCOM return where the desktop supports it. See `docs/LINUX.md`.

## Search

- Type at least two characters and press Enter. Search defaults to **citizens only**. Use **All** next to the box (or Settings) to include organizations.
- Clear the box and press Enter to close briefs and show your global intel feed (same stream as SENTRY-Web). Typing again returns to search. Footer **Feed** opens that stream in its own window; while that window is open, empty-search stays on search results.
- Click a result for the brief: avatar, title, enlisted date, public orgs (main org highlighted), and links out to SENTRY / RSI. On a citizen brief, click an org block to open that org’s profile.
- `/` focuses the search box.

## Display

The main Overlay window is a **control panel**: opaque, clickable, and meant for a second monitor, away from the game. The in-game overlay is a separate layer. See `docs/ui-split.md`.

- Drag the top bar to move the control panel.
- The ⚙ on the title bar opens a **separate options window**. Tabs: Appearance, Windows & HUD, Overlay Configuration, Profile brief, Account & Updates, Game telemetry, Data & Privacy, About.
  - **Game telemetry** is an optional, off-by-default reader for Star Citizen's local telemetry on your computer, so Overlay can show your ship and local warnings. It is never shared, uploaded, or streamed.
  - **About** shows the Overlay license, copyright, and third-party notices.
- The control panel’s main window is Contacts, with **Search**, **Data**, **Events**, **Options**, and **Battle** in the chrome. Double-click a player (or right-click **Open in SENTRY Search**) to open Search on that handle. **Data** / **Streams** (signed in) opens Intel Streams: who you allow to subscribe to your feed, and which senders you subscribe to. Destinations search citizens, orgs, and groups (avatar + type icon); the table shows entity type and × removes a destination. Sharing to an org or group offers your stream to those members. When someone adds you as a destination, they appear in your **Sources** list within a couple of seconds (they do not have to have Forward on yet). Org/group destination rows show how many members are overlay-active and on your shard. Source checkboxes are off-limits off-shard unless you right-click **Force enable**. Overlay only forwards events when Forward is on and a PU `shardId` is known (or the receiver force-enabled).
- **Opacity** 25–100%.
- **Compact** is a tight contacts list. **Standard** is a vertical dossier. **Wide** is a horizontal intel board. Resize freely — portrait stacks, landscape goes left-to-right.
- **Brief** tab: pick which SENTRY-API fields appear on citizen and organization profiles, and the order they render.

## In-game overlay (beta)

Opt-in, off by default. Toggle it with **Overlay: Enabled / Disabled** on the control panel, or from **Enable in-game HUD** in Options. This is a dedicated overlay over the game, not the control panel.

- Enables a **separate transparent window**. On Windows it follows the Star Citizen game window (external composited window, not an in-process overlay). On Linux it follows the game window when window detection is available; otherwise it uses a chosen monitor or the primary display. Wine/Proton HWND attach is not implemented; see `docs/LINUX.md` for the KDE Plasma Wayland always-on-top approach.
- Star Citizen must run **borderless or windowed**. Exclusive fullscreen is unsupported; Windows will cover any external overlay.
- While you are playing, the overlay is **always click-through**. It never steals the mouse. While it is enabled it stays on top of the game unless you turn **Keep overlay on top** off in config mode.
- **Config mode** is how you edit the overlay. See the section below.
- Intel toasts fade after the configured lifetime (default 3 minutes; set under Overlay Configuration).
- Layout is saved as fractions of the game window, keyed per monitor and resolution, so it survives resolution and aspect changes. Each widget has its own opacity and size in config mode. See `docs/ui-split.md`.
- The control panel and its sister windows (Contacts, Search, Data, Events, Options, Battle) are normal desktop windows: clickable, focusable, and movable to another monitor. Close them to the tray if you only want the in-game overlay; leave the app running.

A previously customized classic click-through hotkey is reused as the config mode hotkey.

## Config mode

Config mode is the only overlay mode besides normal play.

**Ways in**

1. **Ctrl+Shift+S** (labelled **Config mode hotkey** in Windows & HUD; remappable). Does nothing while the overlay is off, and does nothing to the control panel.
2. Options → **Overlay Configuration** → **Turn config mode on**. The button is disabled with **Turn on the in-game HUD first** until the overlay is enabled. While config mode is on it reads **Turn config mode off**. The status line is **Overlay is off**, **Overlay on: play mode**, or **Overlay on: config mode**.

On Linux, especially Wayland, the hotkey may not work. Use the Options tab.

**What you see**

- Widgets are 20% more opaque than their saved value (capped at fully opaque). The saved opacity is not overwritten.
- An 8 px grid.
- A **Config mode** badge.
- The **Overlay Configuration** window (drag the header; **Done** leaves config mode).
- Four sample name tags labelled **Sample names** (see Name tags).
- Widget chrome: move, resize, gear (**Widget settings**: Opacity and Size), and remove.

**Ways out:** the hotkey again, **Esc**, **Done**, **Turn config mode off**, or turning the overlay off.

## Overlay Configuration

The same panel is in the overlay window (config mode) and in Options → **Overlay Configuration**. A change in one place shows in the other.

Windows & HUD and Input details each have **Open Overlay Configuration**, which switches to that tab. Windows & HUD’s hint: overlay-only settings (widget membership, name reader tags and their fields, overlay position) live in the Overlay Configuration tab. Input details: **Name tags on screen are configured in Options, Overlay Configuration.**

The panel itself:

- **Enable in-game HUD**
- **Keep overlay on top** (only while the overlay is on and config mode is on; otherwise **Turn on config mode to change this**)
- **Intel feed toast lifetime**: 1 minute, 3 minutes, 5 minutes, 10 minutes
- **Widgets**: **Contact chips** and **Intel feed**, each **Add** or **Remove** (shown / hidden). In the Options tab those buttons work while config mode is on.
- **Name reader overlay**: **Show name tags**, then per-type switches **Global chat**, **Party**, **Target**, **Nearby names** (type switches are disabled while Show name tags is off)

You can also use the config mode hotkey in the game.

## Name tags

Name tags are drawn on the in-game overlay at the detected name. They never capture the mouse, including in config mode.

**Show name tags** is the master switch. Each type has its own switch. A type that is off still records contacts; it does not draw a tag.

Each type draws these fields, in the order stored for that type (a field with no data is skipped):

| Type (Options label) | Default on? | Default fields | Default place of the name |
| --- | --- | --- | --- |
| Global chat | on | main org | above the detected name |
| Party | on | main org, intel tags | above the detected name |
| Target | on | main org, extra orgs, intel tags, reputation, org activities | to the right of the detected name |
| Nearby names | off | main org | above the detected name |

The info block sits to the right of the name, or to the left if there is no room. Stacked layout is one line per field; inline joins them with a middle dot.

In config mode the overlay also draws four sample names so you can see the current settings before a real tag appears: SynthPilotA (Global chat), SynthPilotB (Party), SynthTarget (Target), SynthNearby (Nearby names). A type that is off (or Show name tags off) is dimmed with **off**. Samples are made up, never stored, and never sent. Play mode has no samples; real tags still draw in config mode.

## Update channel (0.1.138)

Options → Account & Updates → **Update channel**.

- **Stable (default)** offers the newest verified full release. Pre-release builds are never offered on Stable.
- **Testing (pre-release builds)** also offers GitHub pre-releases, such as 0.1.138.
- Switching from Testing back to Stable offers the newest stable build. If that is a lower version than the one installed, it is only installed after you confirm the downgrade.
- Every update is checked against its published SHA-256 before it is applied.

Builds that are older than 0.1.138 do not have this setting. To try a pre-release from an older build, download it from the GitHub Releases page.

## Release picker

Options → Account & Updates → **Release**.

- **Follow channel (latest)** (the empty choice) tracks **Update channel** (Stable or Testing).
- The list is published Overlay builds only. Git branches are not offered.
- **Refresh list** reloads it. **Loading releases…** shows while that runs. If the list cannot be loaded, Overlay keeps showing the last list it had.
- Picking a build pins that version. A lower version needs confirmation and is never installed automatically. Package-managed installs still update through the package manager; picking a release shows which version that install should provide.

## Factory default

Options → Account & Updates → **Factory default**. The hint: **Erases all Overlay settings and local data on this computer and restarts the Overlay as if freshly installed.**

1. Click **Factory default...**
2. The dialog is **Erase everything and restart?**
3. **This will delete:** lists only local Overlay data that is actually present, with a size:
   - Your Overlay settings, window layouts and the saved sign-in
   - Contacts you have seen
   - Game.log reading progress
   - Archived Game.log reading progress
   - Queued diagnostic uploads
   - Search and profile cache
   - Overlay log
   - Downloaded game-rule cache
4. **This will NOT change:**
   - Star Citizen files and Game.log
   - The installed Overlay program and downloaded update files
   - Everything stored on the SENTRY servers (your account, notes, tags, reputation you posted, Share Group memberships, intel you shared)
5. Type **FACTORY DEFAULT** exactly (including case). **Erase and restart** stays disabled until that matches.
6. **Cancel**, Esc, or a click outside the card closes the dialog and changes nothing. Cancel is focused when it opens.
7. After a successful erase: **Restarting...**, then a fresh Overlay, signed out, with first-run defaults. **Start with the system** is turned off.

## Name reader (optional)

1. Set Star Citizen to **borderless windowed**.
2. Open the **Data** tab. On the **Name reader** row, click the gear (⚙), then **Capture source and chat region…**. That opens the **Input details** panel (it is not one of the Options tabs).
   - Turn on **Enable name reader**.
   - 0.1.138: **Name reader engine** chooses **IRIS (default)** or **Tesseract (fallback)**. The change applies while the reader is running. If IRIS cannot start, the reader uses Tesseract for that session.
3. Choose the Star Citizen window in **Capture source**.
4. Tags appear near detected text. Which types draw is set in Options → **Overlay Configuration**; see Name tags for the fields each type shows. Sign in with NAVCOM-ID to use the name reader; intel tags and reputation on a tag need that sign-in. Nothing shown on a tag is sent anywhere.
5. Contacts opens as its own overlay (default when the reader starts). It lists last-seen handles, main org, reputation, tags, and notes. Add typed filters (dates are before/after/between; reputation is over/under/equal). Fall-off drops a name after it has not been seen for the chosen time. Right-click a player or ship: **Ignore** hides it until Overlay restarts; **Pin** / **Unpin** keeps it at the top of the sort; **Make Note** (signed in) writes a SENTRY intel note; **Add debug notes** stores your feedback plus matching Game.log lines and reader crops to go out with **Upload Game.log**. Crops can show other players' names and chat; you can preview each crop and remove any you do not want to send.
6. Turn the toggle **off** when you are done. That unloads capture and OCR completely. The Contacts window stays until you close it.

The reader is experimental. 3D world nameplates, motion blur, and tiny HUD text will be missed or misread. Prefer the search box when you need a reliable brief.

Scanning slows down on its own when the captured window is not in front or the picture is not changing, and chat crops on ultrawide screens are downscaled before OCR. Debug screenshots (opt-in) are rate-limited and capped.

## NAVCOM-ID

Options → Account → Sign in with NAVCOM-ID. The popup opens **navcom.ai** (NAVCOM-ID), not SENTRY-Web. On Windows, Discord authorization stays in that Overlay window (web Discord). On Linux, Overlay opens Discord authorize in your system browser and shows “Continue in your browser…” in the popup (OAuth returns via `sentry-overlay://`). Overlay blocks the Discord app handoff so the popup can finish in seconds instead of waiting on Discord’s open-app interstitial. After you approve SENTRY, Overlay keeps you signed in across restarts until you sign out. Briefs, search rows, and name-reader tags can then show your private reputation and note counts. Public SENTRY data does not require sign-in.

## Signing out

Sign out from Options → Account. Signing out clears the name tags from the in-game overlay and deletes the local citizen and org lookup caches for that account. Public SENTRY data can still be searched while signed out.

## Game.log

Settings can **Upload Game.log** (signed in). Overlay tails the last 2 MB for live intel; the upload snapshot is up to 25 MB. Before POST it fetches SENTRY-API’s conservative drop-list (`GET /api/v1/overlay/gamelog/drop-patterns`) and strips only those known-useless engine lines. Lines never seen before, and any identifying datapoint, stay. A distilled identifying-line copy is stored with the upload.

## Updates

- The overlay checks for a new build on startup and every 15 minutes, on the **Update channel** you chose (see above).
- Settings → **Check for updates** runs a check immediately. If you are current, the note in Settings clears on its own.
- A green banner appears **only** when a newer version is published. **Install and restart** applies it after verifying the SHA-256 from the SENTRY site (Windows zip and Linux AppImage). Debian/RPM/AUR installs show the package-manager command instead; tarball installs show a download link.
- 0.1.0 does not contain the updater — install 0.1.1 from the Overlay page once.

## Close / unload

- Close (×) stops the reader if it was running, then exits.
- Minimize hides the control panel; the HUD (if the reader is on) stays up until you turn the reader off or quit.

## Party members and the shard name map (0.1.112)

Star Citizen's Game.log lists party members only by a numeric game id (geid), not
by name. The Overlay remembers which geid belongs to which RSI handle whenever
Game.log puts them on the same line (your login line, connection lines), and never
shows the geid itself. Players appear in Players only once their RSI handle is known.

* **0.1.113: off by default, two-way.** Pairs carry the server (shard) id. The map
  is mainly for naming players in the Overlay and may also be used for service
  analytics and for monitoring activity on a server. Once you turn the geid map on (Options > Data &
  Privacy), the Overlay sends SENTRY the geid, RSI handle and server (shard) id it saw,
  downloads the server's name list once when you join a server, then only new names
  (about every 15 seconds), and checks in again when you switch servers. Pairs are dropped 1 hour after
  their last update. A party
  member appears with the party mark as soon as their name is known. Turn it off and
  the Overlay neither sends nor downloads; SENTRY refuses both for your account.
* **0.1.114: self-only mode, on by default, separate from the full map.** If you
  share intel with anyone, or anyone shares with you, your Overlay tells SENTRY your
  own game ID, handle and current server so intel and names reach the right people.
  It never sends other players' pairs. Only people you share intel with on the same
  server can read it, and it is not part of the full map. It stops when you have no
  shares and is deleted 1 hour after the last update. It may also be used for service
  analytics and for monitoring activity on a server. Switch, count and Delete are in
  Options > Data & Privacy.
* **Intel routing.** When intel sharing is on, your Overlay reports which server you're
  on so shared intel only goes to people you share with on the same server. Leaving a
  server clears it on SENTRY at once.

## Data view pop-out

The Data view has a **Pop out** button. It opens the same live diagram (inputs,
identity tracker, outputs, and the "Show inputs from all shards" checkbox) in a
second desktop window you can move to another monitor. Position and size are
remembered on this PC. Close the window or click **Dock** to put it back in the
Data drawer. The pop-out never starts screen capture.

## Events view

**Events** (next to Data) is a local narrative of what is happening **in game**:
party changes, hangar and travel, nearby players and ships, combat, missions with
a title, ship links, and shared intel you already receive when Intel sharing is
on. Login, the name reader, and repeated "you are nearby" noise are omitted.
Nearby sightings show once, then again if place or ship changes (or after 10
minutes). Each row is Source, Event type,
Narrative, Timestamp. Source is your own handle for local Game.log events, or
the sharing player's handle (and their org/group when known) for shared intel.
Event timestamps are relative ("9 minutes ago") or exact 24-hour local time
(Options > Appearance); hover a time to see the other form. Source, Event type
and Timestamp columns can be toggled in that view (remembered on this PC); the
narrative is always shown and wraps onto a second line if needed. Rows are
oldest-first by the event's own timestamp (same idea as a Game.log tail). Filter
by event type. The list stays in memory (about 500 lines) and is not written to
disk. Auto-scroll pauses when you scroll up.
It is display-only and does not change what is shared or sent to SENTRY.

## Org avatars on grouped players

When Contacts is grouped by org, each org header can show that org's avatar
(Options > Appearance, on by default). Logos come from the org record SENTRY
already returns. They load in the background, are held in memory for the app
session only (not cached on disk), and fall back to initials when missing.

## Data view: inputs from other servers

In the Data view, under Inputs, "Shared with you" lists the people who share intel
with you. By default it lists only the people on **your own server**. Tick **Show
inputs from all shards** (under Inputs) to list everyone, on every server. The choice
is remembered on this PC. It only changes what is listed: counters and what you receive
stay the same. Intel from someone on another server still only arrives if Force receive
is on for them. Until the Overlay knows which server you are on (Game.log not read yet),
nobody is hidden.

## Data & Privacy (0.1.113)

Options > Data & Privacy has two sections. **Core sharing and uploads**: lookups,
the Players list, intel sharing, contacts and reports, health reports, and the geid
map, each with what is sent, what it is tied to, how long it is kept, a switch where
one applies, and counts and delete for your own submissions. **Debug data
(opt-in)**: debug screenshots, debug Game.log, other telemetry, and forwarded client
logs, each off by default with a count and a Delete button (with a confirm step).
Held items (legal hold) are kept and shown as held. Turning a debug option off also
clears that type from the local upload queue.

**Who is responsible for your data.** SENTRY Overlay is part of NAVCOM / SENTRY, operated by the NAVCOM team. For privacy questions or requests about your data, contact **privacy@navcom.ai**.

**Opt-in defaults.** The name reader is off by default, and the optional local Star Citizen telemetry reader is off by default. Nothing is read by either one until you turn it on.

**Local Star Citizen telemetry (0.1.138).** Options > Game telemetry can turn on a read-only reader for Star Citizen's local telemetry stream. It is off by default. When you turn it on, it reads that stream only on your own computer (local-only), and only if you have switched the telemetry service on in Star Citizen yourself. It only reads and decodes the stream; it never triggers game actions. What it reads is used only to show your ship and local warnings on your own screen. It is never shared, uploaded, or streamed to any server, computer, or other player.

## Lookup cache and archived Game.logs (0.1.125)

Citizen and org lookups are kept on your PC for an hour (10 minutes for a name
SENTRY does not know). Every Overlay window shares them. They are saved in the
Overlay's own data folder for the signed-in account and are deleted when you sign
out. Refresh always fetches fresh data. Intel (notes, tags, reports) is kept in
memory for 2 minutes only, and your own edits replace it at once.

**Read archived Game.logs** (Options > Data & Privacy, off by default) also reads
the older Game.log copies in Star Citizen's `LIVE/logbackups` folder, newest first,
back 1–12 weeks (3 by default). It runs after the current Game.log history and
pauses while new lines arrive. What it finds only fills your local contact history:
nothing from it is shared, forwarded, uploaded or added to Global Identity Mapping,
and names found only there are looked up when you open them. Progress is saved per
file and shows as "Archive: file i/n X%" in the Data view Debug card.
