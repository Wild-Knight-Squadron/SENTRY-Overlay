# Overlay UI split: control panel vs game overlay

This note is the agreed split for SENTRY Overlay. The main window and its
sister windows are a normal desktop control panel. A separate dedicated
overlay is drawn over the game. The two surfaces must not be mixed again:
the control panel must stay opaque and clickable, and the game overlay must
stay its own click-through layer.

Version 0.1.137 already landed the first half of this split (opaque main
window, no legacy Interact / click-through mode on that window, an **Overlay:
Enabled / Disabled** button, and z-order that keeps the control panel on
top while it is focused). This document describes the target layout, what
is already true, and what is left for later. It does not change the name
reader or the intel / Game.log data flows.

Version 0.1.138 renamed the overlay's edit mode to
**config mode** in every user-visible place. The code names (`gameHudEditor`,
`hud:interact`, `hud:set-editor`) stay as internal identifiers and IPC
aliases; the new names are `overlayConfigMode`, `hud:config-mode`,
`data-mode="config"` and `is-config`.

## 1. Control panel

The **control panel** is the Overlay app you drive with the mouse and
keyboard. It is meant to live on a **second monitor**, away from the game.

Rules:

- Always opaque, always interactive. No transparent click-through chrome,
  no `setIgnoreMouseEvents` on the main window, no leftover legacy
  Interact toggle, hotkey, or saved setting that can put it back into
  overlay mode.
- Keep existing styling and accessible labels as the chrome evolves.
- **Keep control panel on top** is opt-in (already a setting, default off).
  It affects only the control panel and its sister windows: when on, they
  stay on top of other windows; when off, they are normal top-level windows
  and clicking another window raises it in front. Hover, focus and blur never
  change z-order. The in-game overlay is separate: while it is enabled it
  always stays on top of the game window (the name-reader HUD layer with it).
  **Keep overlay on top** in Overlay Configuration is the only switch for
  that, and it is editable only while the overlay is enabled and config
  mode is on.
- Sister windows (Options, Search, Data, Events, Battle, contact report,
  login) are also normal opaque desktop windows. They are clickable and
  can be placed on the same second monitor or another one.
- Minimize / close still hide the panel to the tray; they must not turn
  the panel into an overlay.

### Layout

The main window already hosts in-window panels, and that should remain
the default way to work:

| Panel | Role in the control panel |
| --- | --- |
| Contacts | Live player and ship list, filters, notes, quick bar |
| Search | Citizen / org search and briefs |
| Data | What Overlay takes in and sends out (intel streams, sources) |
| Events | Narrative / nearby activity log |
| Options | Settings (opens as a sister window today; can stay detachable) |
| Battle | Battle track |

A short **Control panel** label in the main chrome marks this window as
the desktop app, not the in-game overlay. The **Overlay: Enabled /
Disabled** chip stays in the chrome and only shows or hides the game
overlay. The **Log** and **Reader** chips stay on the control panel:
they start or stop data sources; they are not overlay widgets.

### Sister windows vs tabs

Keep a tool as an **in-window tab** when it is part of everyday play
(Contacts, Search, Data, Events, Options, Battle). Keep or add a
**detachable sister window** when someone may want that tool on its own
monitor or next to the panel:

| Surface | Today | Target |
| --- | --- | --- |
| Main window (`contacts.html`) | Control panel with the tabs above | Same; remains the home window |
| Classic contacts window | Separate contacts list | Keep as an optional sister window; do not put it over the game |
| Search window | Sister window | Keep detachable; also reachable as a tab |
| Options / settings | Sister window | Keep detachable |
| Data / intel streams | Sister window + tab | Keep both |
| Events / narrative log | Sister window + tab | Keep both |
| Battle track | Sister window + tab | Keep both |
| Contact report | Sister window | Stay a sister window (a short form, not a tab) |
| NAVCOM / login | Sister window | Stay a sister window |
| Interact chip | Retired | Must not return |
| Name-reader HUD (`hudWindow`) | Separate glass capture HUD over the game | Stays a capture / OCR surface, **not** a control-panel tab and **not** a user-placed overlay widget in this pass. Do not fold it into the grid until a later design that keeps the reader working. |
| In-game grid (`gameHudWindow`) | Dedicated game overlay | See below |

Do not merge the name reader or the data-flow plumbing into the widget
grid in a low-risk refresh. Those pipelines stay where they are.

## 2. Dedicated game overlay

The **game overlay** is a separate window drawn over the Star Citizen
window (or, on Linux, over the primary display / last known game bounds).
It is the only surface that may be transparent and click-through.

It is **not** the main window. Toggling it must not hide, fade, or punch
holes in the control panel.

Today the overlay is an opt-in beta grid (`ingame-hud.html` +
`hud-layout.js`) with two widget types: a compact **contacts** chip stack
and an **intel feed** toast stack. The target is a Discord-style overlay
grid: a locked play mode that never steals the mouse, and a config mode
for arranging widgets.

### Overlay widgets vs control-panel tools

| Widget (on the game) | Source in the control panel | Notes |
| --- | --- | --- |
| Contacts strip | Contacts tab | Compact, click-through in play mode |
| Intel feed toasts | Events / intel feed | Already fade on a timer |
| (Later) Search peek, party, battle, data status | Matching tabs | Add only when layout, opacity, and persistence are in place |
| Name-reader tags | Reader chip + capture HUD | Stay on the reader HUD until a dedicated follow-up |

Widgets show information. Editing lists, writing notes, signing in, and
changing settings stay on the control panel.

## 3. Overlay grid and config mode

Config mode already exists and should be kept, then extended.

- **Unlock.** The config mode hotkey (default **Ctrl+Shift+S**,
  remappable) enters config mode only when the overlay is enabled; the
  overlay then becomes directly interactable so widgets can be arranged.
  The Options **Overlay Configuration** tab (**Turn config mode on** /
  **Turn config mode off**) can also turn it on, which is the reliable
  path on Linux if the hotkey is not available. The hotkey must never
  toggle click-through or focus on the control panel.
- **Visuals.** Config mode raises widget opacity by 20% relative (saved
  times 1.2, capped at fully opaque) without overwriting the saved value,
  shows an 8 px grid, and shows a **Config mode** badge. Play mode shows
  neither the grid nor the badge.
- **Drag and snap.** Widgets move and resize on a grid (8 px snap today).
  Positions are stored as fractions of the host rectangle so they survive
  resolution and aspect-ratio changes. The gear on a widget opens
  **Widget settings** (Opacity and Size).
- **Lock.** Pressing the hotkey again, pressing **Esc**, clicking
  **Done** in the overlay's Overlay Configuration window, or **Turn
  config mode off** in Options returns to play mode: the grid and badge
  hide, widget opacity drops back to the saved value, and the overlay is
  click-through again. Disabling the overlay forces play mode.
- **Per-widget opacity.** The gear on a widget opens **Widget settings**
  (Opacity and Size). Intel toasts also fade over their lifetime. There
  is no global control that makes the main window transparent.
- **Overlay Configuration.** The same panel is mounted in the overlay
  window (config mode only; drag the header; position stored as fractions
  and kept inside the overlay bounds) and in the Options **Overlay
  Configuration** tab. Settings are shared. The old small catalog box is
  gone; widget add/remove lives in the panel's **Widgets** section
  (**Contact chips**, **Intel feed**).
- **Name tags.** Drawn at the detected name, never interactive. Types
  (Global chat, Party, Target, Nearby names) have their own on/off and
  stored fields (main org, extra orgs, intel tags, reputation, org
  activities). Config mode also draws four sample names so those settings
  can be previewed; play mode has none.

## 4. Persistence

- **Overlay enabled** (`hudEnabled`) is already persisted and must match
  the chrome button at startup.
- **Layout** is saved as fractions of the current host, keyed **per monitor and resolution** (optional
  display id plus the game client area's width × height). Moving from, say, a 1080p game window to an
  ultrawide no longer clobbers the 1080p layout: switching to a known
  resolution restores that key's layout, and a resolution the Overlay
  has never seen starts from the default layout for its size without
  overwriting any other key. The single fractional `hudLayout` remains
  the fallback for installs that predate the book, and is seeded into a
  keyed entry on first load.
- Retired main-window overlay settings (`clickThrough`, the legacy
  Interact hotkey, and similar) must keep being stripped on load and must
  not be written back. The overlay is always click-through in play mode
  with no option for it, so the legacy `hudClickThrough`,
  `hudPlayClickThrough` and `overlayClickThrough` keys are stripped too
  and never written back; config mode is the only way the overlay
  captures the mouse.

## 5. Windows and Wayland constraints

**Windows**

- The game overlay can attach to the Star Citizen HWND and follow that
  window. Exclusive fullscreen will cover any external overlay; the
  supported path is borderless or windowed.
- Fully transparent pixels are click-through even without
  `setIgnoreMouseEvents`. The control panel must not use a transparent
  background or a zero-alpha window color.
- HWND attach, Smart App Control, and code signing stay out of this
  layout work. Unsigned builds may still be blocked by Smart App Control.

**Linux (X11 and Wayland)**

- The game overlay can still be enabled. On X11 and XWayland (including
  Wine and Proton) it follows the game window when window-detection tools
  are available. If detection is not possible, it falls back to a chosen
  monitor or the primary display, and Options says so.
- **X11** can usually honor always-on-top for the control panel. Z-order
  should still be applied only through the existing main-window policy
  (the opt-in keep-on-top setting), never via mouse-move handlers.
- **Wayland** does not give Overlay a reliable way to attach to a foreign
  game window or to force global always-on-top across compositors. The
  control panel should remain a normal, opaque window the compositor
  treats like any other app. The overlay window should stay a separate
  surface and degrade gracefully when the compositor ignores stacking
  requests. The config mode hotkey may not work; use Options →
  **Overlay Configuration** → **Turn config mode on**.
- Frameless move on Linux already uses cursor-follow plus
  `-webkit-app-region`; do not reintroduce click-through on that path.

## 6. What this pass changes, and what waits

Low-risk work that this note already supports (copy and chrome, not new
pipelines):

- Name the main window a control panel in the chrome, Options, and docs.
- Point usage docs at this split, including that the in-game grid can be
  enabled on Linux and follows the game window when window detection is
  available.
- Keep the Overlay chip’s accessible name, and make its tooltip say that
  it toggles the in-game grid, not this window.

Left for later:

- A fuller Discord-style widget catalog (search peek, battle, data
  status, and any later reader widget).
- Live z-order verification on a real Windows, X11, and Wayland session.
- Code signing / Smart App Control.

The name reader and the intel / Game.log data flows must keep working
unchanged while that later work lands.
