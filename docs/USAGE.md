# SENTRY Overlay — usage

## Install (Windows)

1. Open **Releases** in the public SENTRY-Overlay repository and download the Windows ZIP for the published build you want. This guide describes 0.1.143.
2. Unzip to a folder you control (for example `Documents\SENTRY Overlay`).
3. Run `SENTRY Overlay.exe`.
4. If SmartScreen warns about an unsigned build, verify the source and compare the archive with the release checksum before running it.

There is no installer and nothing is written into Star Citizen.

## Install (Linux)

1. Download the Linux AppImage (`sentry-overlay-<version>-linux-x64.AppImage`) (or the `.deb` / `.rpm` / tarball) from the published release, or install from the apt/dnf/zypper/AUR channels in `docs/LINUX.md`.
2. `chmod +x` the AppImage and run it. Package installs provide `sentry-overlay` on `PATH`.
3. The control panel supports contacts, search, settings, feed, login/NAVCOM-ID. Drag the title bar / HUD chrome to move frameless windows.
4. **The in-game grid overlay** is toggled from **Overlay: Enabled / Disabled** on the main window (also in Options). On Windows it follows the Star Citizen window. On Linux it follows the game window when window detection is available; otherwise it uses a chosen monitor (or the primary display) and Options says so. In play mode it is always click-through. The main Overlay window is always opaque and clickable. If the config mode hotkey is not available, use Options → **Overlay Configuration** → **Turn config mode on**.

`sentry-overlay://` is registered for NAVCOM return where the desktop supports it. See `docs/LINUX.md`.

## Search

- Type at least two characters and press Enter. Search defaults to **citizens only**. Use **All** next to the box (or Settings) to include organizations.
- Clear the box and press Enter to close briefs and show your global intel feed (same stream as SENTRY-Web). Typing again returns to search. Footer **Feed** opens that stream in its own window; while that window is open, empty-search stays on search results.
- Click a result for the brief: avatar, title, enlisted date, public orgs (main org highlighted), and links out to SENTRY / RSI. On a citizen brief, click an org block to open that org’s profile.
- `/` focuses the search box.

## Control panel and Options

The control panel is a clickable desktop window. Drag the title bar to move it. Use **Contacts**, **Search**, **Data**, **Events**, **Options** or **Battle** to switch tools. The gear opens the Options drawer inside the control panel. Choose Contacts to return to the roster.

Use **Find** or **Ctrl+F** to jump to a setting. A wide drawer shows all categories down the left. In a narrow drawer, select the current category at the top to switch pages. Use the arrow keys and Enter to choose a page or Esc to close the list.

| Group | Options page | What to do there |
| --- | --- | --- |
| Desktop | Control panel | Start at login, keep windows on top, adjust opacity, drawer position, row spacing and event times. |
| Desktop | Roster & ships | Choose a saved view or group all contacts. Set when sightings expire and which ships appear. |
| Desktop | Contact table | Change table layouts, party filtering, text size, colors and columns. |
| Desktop | Search & profiles | Choose search behavior and reorder profile fields. |
| In game | In-game HUD | Turn on the HUD and set the shortcut for arranging widgets. |
| In game | Overlay Configuration | Enter config mode, place widgets and choose name tag fields. |
| In game | In-flight lists | Choose main rail grouping, row count and link names. Turn saved lists on or off independently. |
| In game | Reader & inputs | Choose capture source, reading engine and Game.log. Expand the upload section for separate debugging controls. |
| In game | Game telemetry | Find your local game installation and configure survival and ship warnings. |
| SENTRY | Account & groups | Sign in or manage Share Groups. |
| SENTRY | Data & Privacy | Review sharing, uploads and data controls. |
| SENTRY | Updates | Check for updates or choose a channel and release. |
| SENTRY | About & support | Read notices, send diagnostic logs or expand the reset controls. |

Share pickers only offer Share Groups you can actually share into. Groups closed to you by their owner, or groups you have ignored, never appear in the Share Group dropdown, the typeahead fields, the instant suggestions or the default selection; existing shares you already set are never cleared by this. Mentions can still name any group.

**Roster & ships** and **In-flight lists** share preferences with the control panel. Switching the desktop to a saved view uses its filters and fields. Choose **All contacts** to change desktop grouping again. Use **Views** to edit filters and **In flight** to order fields. The **Contact table** page changes the detailed grid separately.

### Players, ships and saved views

1. Start in **Roster**. Choose **Combined**, **Separate**, **Players** or **Ships**. Use the hull identifier to distinguish ships of the same model. **Table** keeps the detailed grid, sorting and context menus.
2. Use **Manual links** when Game.log misses an association. Check the player and hull intersection for each pair. A player can link to multiple hulls and a hull to multiple players. Clear one check to remove that pair or use **Undo**. A link records an association. It does not promote a crew member to pilot or replace a timed control event.
3. In **Views**, create a list, choose its fields and add rules. For example, match an organization and a nested **Any** group containing party membership or an escort tag. Create a second view for low reputation. A filter can use a field hidden from the list. **Players in other views** keeps only contacts one chosen view lists, or drops everyone it lists, or picks **All other views** for contacts in no other view. The rule combines with the rules above and is shared by the desktop list, the HUD rails, the preview and name labels. If the chosen view is deleted, the rule stays off until you pick another target.
4. Use **In flight** to choose the lists shown on the HUD. Use **Name labels** to choose fields, spacing and placement beside detected names. Turn the HUD on to see them in play.

### Game telemetry

Open **Options → Game telemetry**. This optional reader starts off. **Auto-detect** looks for the running game on Windows and Linux with Wine or Proton, then falls back to the configured Game.log. **Browse…** or **Apply** selects a channel folder. **Refresh** checks it without changing the choice. Enable telemetry in the game and in SENTRY. If prompted, enter the game's passphrase. SENTRY uses it for one connection attempt. SENTRY never saves it.

Warning switches and thresholds save independently even with telemetry off. All telemetry remains local and read-only. It is never shared, uploaded or streamed elsewhere. See [Game telemetry and local warnings](GAME-TELEMETRY.md) for status messages, troubleshooting and checks.

## In-game overlay (beta)

Opt-in, off by default. Toggle it with **Overlay: Enabled / Disabled** on the control panel, or from **Enable in-game HUD** in Options. This is a dedicated overlay over the game, not the control panel.

- Enables a **separate transparent window**. On Windows it follows the Star Citizen game window (external composited window, not an in-process overlay). On Linux it follows the game window when window detection is available; otherwise it uses a chosen monitor or the primary display. Wine/Proton HWND attach is not implemented; see `docs/LINUX.md` for the KDE Plasma Wayland always-on-top approach.
- Star Citizen must run **borderless or windowed**. Exclusive fullscreen is unsupported; Windows will cover any external overlay.
- While you are playing, the overlay is **always click-through**. It never steals the mouse. While it is enabled it stays on top of the game unless you turn **Keep overlay on top** off in config mode.
- **Config mode** is how you edit the overlay. See the section below.
- Intel toasts fade after the configured lifetime (default 3 minutes; set under Overlay Configuration).
- Layout is saved as fractions of the game window, keyed per monitor and resolution, so it survives resolution and aspect changes. Each widget has its own opacity and size in config mode. See `docs/ui-split.md`.
- The control panel and its drawers stay on the desktop. Close them to the tray if you only want the in-game overlay; leave the app running.

A previously customized classic click-through hotkey is reused as the config mode hotkey.

## Config mode

Config mode is the only overlay mode besides normal play.

**Ways in**

1. **Ctrl+Shift+S** (labelled **Config mode hotkey** in In-game HUD; remappable). Does nothing while the overlay is off, and does nothing to the control panel.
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

Both **In-game HUD** and **Reader & inputs** have an **Open Overlay Configuration** button. It opens the shared panel for widgets and name tags.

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

**Stance** is an optional field (off by default for every type). It shows the stance observed from the nameplate's text colour: a red plate reads **Hostile**, green reads **Ally**, white reads **Neutral**. If the colour cannot be read — the plate is off-screen, too small, blurred or an ambiguous colour — no stance is shown for that name; the field is simply skipped, and the last readable colour is kept while the plate stays held, so the stance does not flicker. The observed stance is kept only in memory on this computer, keyed by the confirmed handle, and is cleared when the name reader stops. It is never uploaded, shared or stored. A separate off-by-default option per type adds a small stance marker beside the name, using the existing Overlay tone colours.

In config mode the overlay also draws four sample names so you can see the current settings before a real tag appears: SynthPilotA (Global chat), SynthPilotB (Party), SynthTarget (Target), SynthNearby (Nearby names). A type that is off (or Show name tags off) is dimmed with **off**. Samples are made up, never stored, and never sent. Play mode has no samples; real tags still draw in config mode.

## Update channel

Options → Updates → **Update channel**.

- **Stable (default)** offers the newest verified full release. Development releases are never offered on Stable.
- **Development release** also offers GitHub development releases (published as pre-releases), such as 0.1.138 and 0.1.139. While it is selected, Options shows a warning: development releases are for rapid iteration and bug fixing, and a development release may not be stable or have passed a complete security or legal review. On development builds, local debug logging and debug uploads to SENTRY are enabled by default; you can turn them off in Options (Data & Privacy). A stored choice always wins, and switching back to Stable returns any you never set to their stable defaults (off) without writing them into your saved settings. Star Citizen telemetry is not part of this: it stays strictly local and is never uploaded, shared or streamed.
- Switching from Development release back to Stable offers the newest stable build. If that is a lower version than the one installed, it is only installed after you confirm the downgrade.
- Development release follows release download redirects. Every update must match its published SHA-256 before installation.

Builds that are older than 0.1.138 do not have this setting. To try a development release from an older build, download it from the GitHub Releases page.

## Release picker

Options → Updates → **Release**.

- **Follow channel (latest)** (the empty choice) tracks **Update channel** (Stable or Development release).
- The list is published Overlay builds only. Git branches are not offered.
- **Refresh list** reloads it. **Loading releases…** shows while that runs. If the list cannot be loaded, Overlay keeps showing the last list it had.
- Picking a build pins that version. A lower version needs confirmation and is never installed automatically. Package-managed installs still update through the package manager; picking a release shows which version that install should provide.

## Factory default

Options → About & support → Reset this installation → **Factory default**. The hint: **Erases all Overlay settings and local data on this computer and restarts the Overlay as if freshly installed.**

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
2. Sign in with NAVCOM-ID and open **Options → Reader & inputs**. The gear on the Name reader row in Data also leads here.
3. Choose the Star Citizen window under **Capture source**. On Linux, approve the system window picker when prompted. Use **Pick window again** to change a portal selection.
4. **Name reader engine** defaults to **IRIS (default)**. Select **Tesseract (fallback)** to change engines. Check **Enable name reader**. If IRIS fails to initialize, the reader can fall back to Tesseract for the session.
5. Turn on the in-game HUD and **Show name tags** under **Overlay Configuration**. Use **Contacts → Name labels** to select details for each type. Sign in with NAVCOM-ID to use the name reader. Intel tags and reputation on a tag need that sign-in. Nothing shown on a tag is sent anywhere.
6. Turn the reader off to stop capture and unload OCR. The control panel remains available.

**Debug uploads are separate.** If you use **Add debug notes**, the optional Game.log upload can include notes and screenshot crops showing names and chat. You can preview each crop and remove any you do not want to send.

The reader is experimental. 3D world nameplates, motion blur, and tiny HUD text will be missed or misread. Prefer the search box when you need a reliable brief. On the IRIS engine the world pass reads each detected nameplate on its own and only accepts plausible handle-shaped results; a name wrapped onto two lines is also read as one joined strip across the whole plate, so it is drawn as a single handle instead of two fragments, and a joined read only wins when it is at least as confident as the best single line. A name you already see stays on the tag while the plate is still there, single-character misreads settle to a majority reading before a tag is drawn, and a hard-to-read plate keeps re-reading at a bounded pace instead of flickering. This behavior is ported from the SENTRY HUD reader (SENTRY-HUD-Source).

Scanning slows down on its own when the captured window is not in front or the picture is not changing, and chat crops on ultrawide screens are downscaled before OCR. On the IRIS engine with the game focused, the reader also runs a cheap whole-frame change check about every second, so a newly appeared nameplate gets its first read within about a second even while the rest of the picture is steady; a plate you can see but the reader cannot read yet keeps retrying at a fixed pace instead of dropping out, and a plate the reader has seen but not yet confirmed keeps being re-read on a steady picture until it confirms or goes stale. Debug screenshots (opt-in) are rate-limited and capped.

## NAVCOM-ID

Options → Account & groups → Sign in with NAVCOM-ID. The popup opens NAVCOM-ID. On Windows, Discord authorization stays in that Overlay window (web Discord). On Linux, Overlay opens Discord authorize in your system browser and shows “Continue in your browser…” in the popup (OAuth returns via `sentry-overlay://`). Overlay blocks the Discord app handoff so the popup can finish in seconds instead of waiting on Discord’s open-app interstitial. After you approve SENTRY, Overlay keeps you signed in across restarts until you sign out. Briefs, search rows, and name-reader tags can then show your private reputation and note counts. Public SENTRY data does not require sign-in.

## Signing out

Sign out from Options → Account & groups. Signing out clears the name tags from the in-game overlay and deletes the local citizen and org lookup caches for that account. Public SENTRY data can still be searched while signed out.

## Game.log

**Options → Reader & inputs → Game.log uploads and debugging** includes **Upload Game.log** (signed in). Overlay tails the last 2 MB for live intel; the upload snapshot is up to 25 MB. Before POST it fetches SENTRY-API’s conservative drop-list (`GET /api/v1/overlay/gamelog/drop-patterns`) and strips only those known-useless engine lines. Lines never seen before, and any identifying datapoint, stay. A distilled identifying-line copy is stored with the upload.

## Updates

- The overlay checks for a new build on startup and every 15 minutes, on the **Update channel** you chose (see above).
- Options → Updates → **Check for updates** runs a check immediately. If you are current, the note in Settings clears on its own.
- A green banner appears **only** when a newer version is published. **Install and restart** applies it after verifying the SHA-256 from the SENTRY site (Windows zip and Linux AppImage). Debian/RPM/AUR installs show the package-manager command instead; tarball installs show a download link.
- 0.1.0 does not contain the updater — install 0.1.1 from the Overlay page once.

## Close / unload

Closing or minimizing the main control panel hides it to the tray. Use the tray menu to restore it or quit. Turn off the name reader to stop capture. Turn off the HUD separately to hide the in-game display.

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
(Options > Control panel); hover a time to see the other form. Source, Event type
and Timestamp columns can be toggled in that view (remembered on this PC); the
narrative is always shown and wraps onto a second line if needed. Rows are
oldest-first by the event's own timestamp (same idea as a Game.log tail). Filter
by event type. The list stays in memory (about 500 lines) and is not written to
disk. Auto-scroll pauses when you scroll up.
It is display-only and does not change what is shared or sent to SENTRY.

## Org avatars on grouped players

When Contacts is grouped by org, each org header can show that org's avatar
(Options > Contact table, on by default). Logos come from the org record SENTRY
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

**Who is responsible for your data.** SENTRY Overlay is part of NAVCOM / SENTRY, operated by the NAVCOM team. For privacy questions or requests about your data, use the privacy contact on the NAVCOM site.

**Opt-in defaults.** The name reader and Game telemetry are off by default. A manual telemetry folder check does not start the live reader. See [Game telemetry](GAME-TELEMETRY.md).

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
