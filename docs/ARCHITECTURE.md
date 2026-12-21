# SENTRY Overlay architecture and developer guide

This guide is for developers and UI contributors. It describes the 0.1.138 code
layout, how the Overlay windows talk to each other, where to make UI changes,
how to run the checks, and which SENTRY API and NAVCOM-ID documentation the
Overlay relies on. For end-user instructions see `docs/USAGE.md`; for planned
work see `docs/ROADMAP.md`.

## 1. The big picture

SENTRY Overlay is an Electron desktop app (Electron 31.7.7) for Windows and
Linux. It runs as its own process and never injects into Star Citizen.

- **Main process** (`src/main/`): Node.js side. Owns windows, settings files,
  Game.log reading, the optional local Star Citizen telemetry reader, updates,
  NAVCOM-ID sign-in, and all network requests to SENTRY.
- **Preload scripts** (also in `src/main/`, see section 3): the only bridge
  between the UI and the main process.
- **Renderer / UI** (`src/renderer/`): plain HTML, CSS, and JavaScript. There is
  no UI framework and no bundler; each window loads its HTML file directly and
  pulls in its scripts with `<script>` tags.

There is no `src/preload/` folder. The preload scripts live next to the main
process code in `src/main/`.

## 2. Folder map

| Path | Contents |
| --- | --- |
| `src/main/main.js` | App entry point (`package.json` `"main"`). Creates every window, registers the IPC handlers, and wires the modules below. |
| `src/main/preload.js` | Preload for most windows. Exposes `window.sentryOverlay`. Sandboxed windows cannot load local files, so the shared bridge is inlined here. |
| `src/main/preload-shared.js` | The shared bridge implementation (`createSentryOverlayApi`). Keep it in sync with `preload.js`; `scripts/test_data_flow_popout_sandbox.js` checks that both expose the same API. |
| `src/main/settings-preload.js` | Preload for the Options view. Adds the Game.log upload calls, which only Options may use. |
| `src/main/navcom-login-preload.js`, `src/main/linux-login-preload.js` | Small preloads for the NAVCOM-ID sign-in windows. |
| `src/main/settings-defaults.js`, `settings-security.js`, `overlay-config.js` | Settings defaults, which settings the UI may see or change, and the in-game overlay configuration. |
| `src/main/updater.js`, `updater-lib.js`, `install-type.js` | Update checks, update channels (Stable / Testing), release picker, and install-type detection. |
| `src/main/navcom-login.js`, `device-login.js`, `linux-auth-handoff.js`, `session-account.js` | NAVCOM-ID sign-in, the device-code fallback, the Linux browser handoff, and the signed-in account. |
| `src/main/gamelog.js`, `gamelog-watchdog.js`, `archive-reader.js`, `parsepack.js` | Game.log tailing, parsing, and archived logs. |
| `src/main/sc-telemetry.js`, `sc-telemetry-wire.js`, `telemetry-settings.js`, `telemetry-state.js`, `telemetry-warnings.js` | Optional local-only Star Citizen telemetry reader and its local warnings (off by default). |
| `src/main/game-window.js`, `linux-game-window.js`, `win32-game.js`, `game-process.js` | Finding and following the Star Citizen window. |
| `src/main/window-policy.js`, `view-teardown.js`, `win-drag.js` | Window behaviour, cleanup, and dragging frameless windows. |
| `src/renderer/*.html` | One HTML file per window or view (section 4). |
| `src/renderer/styles.css` | Main stylesheet, loaded by every window. |
| `src/renderer/overlay-config-panel.css`, `name-tags.css`, `data-view.css` | Styles for Overlay Configuration, name tags, and the Data view. |
| `src/renderer/api.js` | Renderer-side SENTRY API client (`SentryApi`). Sends requests through the bridge; it never holds the session secret. |
| `src/renderer/iris-reader/` | IRIS 2.2 name reader (WebAssembly) glue and worker. |
| `src/renderer/vendor/tesseract/` | Vendored Tesseract.js (fallback name reader). |
| `native/iris-wasm/` | Rust source for the IRIS WebAssembly module and the model files (`models/MODELS.md`). |
| `scripts/` | Unit tests (`test_*.js`), license and notice tools, packaging helpers. |
| `packaging/` | Linux packaging, apt/rpm repository, and AUR files. |
| `docs/` | User, build, release, and design documentation. |

## 3. Windows and how they communicate

### Windows and views

| Surface | Created in | Loads | Notes |
| --- | --- | --- | --- |
| **Control panel** (main window) | `controlWindow` | `contacts.html` | Opaque, clickable desktop window meant for a second monitor. Hosts the drawer views below. |
| **Drawer views** inside the control panel | `hudDrawerView` (a `BrowserView` attached to the control panel) | `settings.html` (Options), `index.html` (Search), `feed-window.html` (Feed), `narrative-log.html` (Events), `intel-streams.html` (Data / Streams), `battle-track.html` (Battle) | One drawer at a time, opened with `openHudDrawer(name, file)`. Options uses `settings-preload.js`. |
| **In-game overlay** (HUD) | `gameHudWindow` | `ingame-hud.html` | Separate frameless, transparent, click-through window over the game. Draws widgets and name tags. |
| **Name reader host** | `readerHostWindow` | `reader.html` | Hidden window that runs screen capture and OCR. |
| Contacts (classic), report, notices, Data flow pop-out | separate `BrowserWindow`s | `contacts.html`, report pages, `notices.html`, `intel-streams.html` | Sister windows of the control panel. The Data flow pop-out is sandboxed. |
| NAVCOM-ID sign-in | login window | NAVCOM-ID pages | Uses the login preloads. |

The split between the control panel and the in-game overlay is a design rule:
see `docs/ui-split.md`.

### The IPC bridge

Renderer code never gets Node.js or Electron APIs directly. Every window runs
with `contextIsolation: true`, and the preload exposes one object,
`window.sentryOverlay`, through `contextBridge`.

1. **UI → main (request/response).** A renderer calls a method on
   `window.sentryOverlay`, for example `window.sentryOverlay.getSettings()`.
   The preload turns it into `ipcRenderer.invoke("<channel>")`, and the matching
   `ipcMain.handle("<channel>", ...)` in the main process answers.
2. **Main → UI (events).** The main process pushes updates with
   `webContents.send("<channel>", payload)`. The preload wraps these as
   subscription methods such as `onSettings`, `onOverlayConfig`, `onHudTags`,
   `onHudState`, `onContacts`, `onUpdate`, `onMyShipState`, and
   `onGameTelemetryWarnings`.
3. **Window to window.** Renderers do not talk to each other directly. When one
   view changes something (for example a setting or the overlay
   configuration), it asks the main process, and the main process saves it and
   broadcasts the change to every view that shows it (`settings:changed`,
   `overlayConfig:changed`, `hud:tags`, `hud:state`, `contacts:updated`,
   `ui:windows`). This is how the Overlay Configuration panel in Options and the
   one inside the in-game overlay stay in sync.

IPC channels are named `<area>:<action>`. The main areas are `contacts`, `hud`,
`window`, `update`, `settings`, `data`, `capture`, `reader`, `navcom`,
`narrative`, `gamelog`, `feed`, `data-flow`, `overlayConfig`, `hudLayout`,
`game-telemetry`, `factoryReset`, and `api`. To find the handler for a bridge
method, search `src/main/preload-shared.js` for the method name, then search
`src/main/` for the channel string.

### Security boundaries to keep

- Do not turn off `contextIsolation` or expose `ipcRenderer` directly to a
  renderer.
- The session secret stays in the main process. Renderers only learn whether
  the user is signed in.
- All SENTRY network requests go through the main process
  (`api:request` → `overlayApiRequest`), which applies timeouts, retries, and
  rate-limit backoff.
- Name tags and cached lookups are cleared on sign-out. Do not reintroduce
  signed-in data into the UI after sign-out.

## 4. UI entry points

| UI area | HTML | JavaScript | CSS |
| --- | --- | --- | --- |
| Control panel (Contacts, chrome, drawers) | `contacts.html` | `contacts.js`, `quick-bar.js`, `contact-model.js`, `api.js` and helpers | `styles.css` |
| Search | `index.html` | `app.js`, `typeahead.js`, `brief-fields.js` | `styles.css` |
| Options / Settings (tabs: Appearance, Windows & HUD, Overlay Configuration, Profile brief, Account & Updates, Game telemetry, Data & Privacy, About) | `settings.html` | `settings.js`, `overlay-config-panel.js`, `data-privacy.js`, `factory-default-modal.js` | `styles.css`, `overlay-config-panel.css` |
| In-game overlay, widgets, config mode | `ingame-hud.html` | `ingame-hud.js`, `hud-layout.js`, `intel-feed.js`, `overlay-config-panel.js`, `warning-toasts.js` | `styles.css`, `overlay-config-panel.css`, `name-tags.css` |
| Name tags | `ingame-hud.html` | `name-tags.js`, `name-tag-info.js`, `name-tag-type.js`, `name-tag-samples.js` | `name-tags.css` |
| Data view and Data flow pop-out | `intel-streams.html` | `intel-streams.js`, `data-view.js`, `data-flow.js`, `df-fit.js` | `data-view.css` |
| Events | `narrative-log.html` | `narrative-log.js`, `narrative-map.js` | `styles.css` |
| Feed | `feed-window.html` | `feed-window.js` | `styles.css` |
| Battle | `battle-track.html` | `battle-track-window.js`, `battle-track.js` | `styles.css` |

Script tags load files with a version query (`?v=0.1.138`) for cache busting.
Keep that query in step with `package.json` when the version changes.

Tips for UI work:

- Reuse the existing CSS classes and variables in `styles.css` before adding new
  ones, and check both the drawer view and any pop-out window that shares the
  same markup.
- User-visible text belongs in the HTML or the renderer scripts; keep labels
  consistent with `docs/USAGE.md`.
- The in-game overlay must stay click-through in play mode. Only config mode
  accepts mouse input on that window.
- Test on both Windows and Linux (Wayland), and at the ultrawide resolutions
  players use.

## 5. Running and checking your work

```bash
npm install                                 # or npm ci for the exact lockfile versions
npm start                                   # run the Overlay
npm test                                    # every scripts/test_*.js file; keeps going after a failure
node scripts/test_renderer_syntax.js        # renderer syntax check (also part of npm test)
node scripts/license-headers.js --check .   # GPL-3.0-only headers on source files
node scripts/gen-notice.js --check          # NOTICE is up to date
```

There is no separate lint script. Packaging commands are in `README.md` and
`docs/BUILD.md`; the IRIS WebAssembly module is built with
`npm run build:iris-wasm`.

When you change UI behaviour, add or update a test in `scripts/` and update
`docs/USAGE.md` and `CHANGELOG.md` if users will notice the change.

## 6. SENTRY API and NAVCOM-ID

The Overlay talks to the public SENTRY API at
`https://sentry.wildknightsquadron.com`. Public documentation:

| Topic | Link |
| --- | --- |
| SENTRY documentation home | https://sentry.wildknightsquadron.com/docs/ |
| Public API overview | https://sentry.wildknightsquadron.com/docs/api.html and https://sentry.wildknightsquadron.com/api.html |
| Interactive API reference | https://sentry.wildknightsquadron.com/api/v1/docs |
| OpenAPI description | https://sentry.wildknightsquadron.com/api/v1/openapi.json |
| Authenticated API (personal tokens) | https://sentry.wildknightsquadron.com/docs/secure-api.html |
| Overlay guide | https://sentry.wildknightsquadron.com/docs/overlay.html and https://sentry.wildknightsquadron.com/overlay.html |
| Privacy | https://sentry.wildknightsquadron.com/privacy.html |
| NAVCOM-ID | https://navcom.ai |

Endpoints the Overlay uses, grouped by area (see `src/renderer/api.js` and
`src/main/main.js`):

- **Public lookups (no sign-in):** `GET /api/v1/search`,
  `GET /api/v1/citizens/{handle}`, `GET /api/v1/orgs/{sid}`, `GET /api/v1/media/...`.
- **Account:** `GET /api/v1/auth/me` to check the signed-in session.
- **Intel (signed in):** `/api/v1/intel/...` for notes, tags, lists, groups,
  contact reports, battle tracks, the feed, and last-seen locations.
- **Overlay services (signed in):** `/api/v1/overlay/...` for the intel stream
  (subscriptions, presence, events), Game.log upload helpers, the geid map,
  "my data" counts and deletion, and opt-in debug uploads.

Personal API tokens described in the authenticated API docs are for scripts and
tools. The Overlay itself uses a NAVCOM-ID session, not a personal token.

### NAVCOM-ID sign-in flow

1. The user chooses **Sign in with NAVCOM-ID** (Options → Account).
2. The Overlay opens a NAVCOM-ID sign-in window on **navcom.ai**. On Windows the
   Discord authorization stays in that window; on Linux it opens in the system
   browser and returns through a local handoff or the `sentry-overlay://` link.
3. If the browser cannot finish sign-in, the device-code fallback shows a short
   code and asks the user to approve it on navcom.ai.
4. After approval, the main process keeps the session and the UI shows the
   signed-in state. The user stays signed in across restarts until sign-out.
5. On sign-out the session is cleared, name tags are removed from the screen,
   and local lookup caches are deleted.

Public SENTRY data can be searched without signing in. Private notes, tags,
reputation, and the name reader need sign-in.

## 7. Local Star Citizen telemetry boundary

The optional Game telemetry reader (off by default) reads Star Citizen's own
local telemetry stream on the user's computer only. It is read-only and
decode-only. Telemetry data must never be shared, uploaded, or streamed to any
server, computer, or other player. Any change in this area must keep that
boundary. See `docs/EAC-AND-TOS.md`.
