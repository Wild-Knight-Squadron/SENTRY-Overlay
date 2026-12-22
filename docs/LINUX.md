# Linux packaging

SENTRY Overlay ships **Windows zip** plus **Linux x64** AppImage, `.deb`, `.rpm`, and `.tar.gz` from the same tree. Maintain both platforms.

## License

The SENTRY Overlay client is licensed **GPL-3.0-only** (SPDX). License files (`LICENSE`, `NOTICE`, and `THIRD-PARTY-NOTICES.md` when present) are installed under `/usr/share/licenses/` by the Linux packages; the corresponding source is published as `sentry-overlay-<version>-source.tar.gz` from the same downloads location as the binary tarball, per the GPL-3.0 written-source offer.

## Pack

```bash
npm run pack:win     # dist/sentry-overlay-<ver>-win-x64.zip  (auto-updater payload)
npm run pack:linux   # dist/sentry-overlay-<ver>-linux-x64.AppImage
                     # dist/sentry-overlay-<ver>-linux-x64.deb
                     # dist/sentry-overlay-<ver>-linux-x64.rpm
                     # dist/sentry-overlay-<ver>-linux-x64.tar.gz
```

The Linux pack host needs `fakeroot`, `dpkg-deb`, and `rpmbuild`. electron-builder's bundled fpm 1.9.3 cannot build rpms with rpmbuild ≥ 4.20 (Debian 13, Fedora 41+: "File not found … BUILDROOT"). On those hosts install a current fpm (`gem install --user-install fpm`, ≥ 1.16) and run `USE_SYSTEM_FPM=true npm run pack:linux` with it on `PATH`.

Windows zip artifact name, `pack:win` flags (`CSC_IDENTITY_AUTO_DISCOVERY=false`, zip x64), and the top-level `overlay-latest.json` Windows fields stay unchanged.

Linux packages install as `sentry-overlay`. Deb/rpm land in `/opt/SENTRY Overlay` with `/usr/bin/sentry-overlay`. The `.desktop` file registers `x-scheme-handler/sentry-overlay` and hicolor icons. AUR `sentry-overlay-bin` installs the tarball under `/opt/sentry-overlay`.

A build-time `resources/install-type` marker is written per target when possible (`afterPack`, deb/rpm `afterInstall`, AUR `package()`). At runtime a `deb`/`rpm`/`aur` marker always wins (self-update never runs for package-managed installs), then `APPIMAGE`, then any other marker, then `dpkg -S` / `rpm -qf` on the executable.

## Install

For the repository commands below, set `SENTRY_REPO` to the trusted HTTPS repository base from the official Overlay installation page, including the `/repo` path and no trailing slash. Verify the signing key before importing it. You can also download an individual release package.

```bash
: "${SENTRY_REPO:?Set SENTRY_REPO to the official package repository base}"
```

### Debian / Ubuntu (apt repo)

```bash
sudo mkdir -p /usr/share/keyrings
curl -fsSL "${SENTRY_REPO}/sentry-overlay.gpg" \
  | sudo tee /usr/share/keyrings/sentry-overlay.gpg >/dev/null
curl -fsSL "${SENTRY_REPO}/sentry-overlay.sources" \
  | sudo tee /etc/apt/sources.list.d/sentry-overlay.sources >/dev/null
sudo apt update
sudo apt install sentry-overlay
```

`packaging/repo/sentry-overlay.sources` is the deb822 snippet (`Signed-By: /usr/share/keyrings/sentry-overlay.gpg`). Suite `stable`, component `main`, arch `amd64`.

When building the apt or rpm repo trees, `packaging/repo/build-apt-repo.sh` and `packaging/repo/build-rpm-repo.sh` accept a `SOURCE_TARBALL` argument (or env var) and place the source tarball next to the packages in the output tree, listing it in `SHA256SUMS` when `PUBLISH=1`.

### Fedora / RHEL (dnf)

```bash
sudo rpm --import "${SENTRY_REPO}/sentry-overlay.asc"
sudo curl -fsSL -o /etc/yum.repos.d/sentry-overlay.repo "${SENTRY_REPO}/sentry-overlay.repo"
sudo dnf install sentry-overlay
```

### openSUSE (zypper)

```bash
sudo rpm --import "${SENTRY_REPO}/sentry-overlay.asc"
sudo zypper addrepo "${SENTRY_REPO}/sentry-overlay.repo"
sudo zypper install sentry-overlay
```

### Arch (AUR)

Install `sentry-overlay-bin` with your AUR helper. The package uses the published x64 tarball.

```bash
paru -S sentry-overlay-bin
# or
yay -S sentry-overlay-bin
```

Templates live in `packaging/aur/` (`PKGBUILD`, `.SRCINFO`, desktop file, icon). After publishing a tarball:

```bash
scripts/bump-aur.sh <version> <binary-tarball-sha256> <source-tarball-sha256>
```

The AUR package declares `GPL-3.0-only`, installs the license files under `/usr/share/licenses/`, and carries both the binary and the source tarball with their own sha256 slots.

### AppImage

```bash
chmod +x sentry-overlay-*-linux-x64.AppImage
./sentry-overlay-*-linux-x64.AppImage
```

### Tarball

```bash
mkdir -p /opt/sentry-overlay
tar --strip-components=1 -xf sentry-overlay-*-linux-x64.tar.gz -C /opt/sentry-overlay
ln -s /opt/sentry-overlay/sentry-overlay /usr/bin/sentry-overlay
```

Star Citizen exclusive-fullscreen overlay attach remains Windows-only. On Linux the in-game overlay is supported: it follows the game window on X11/XWayland (including Wine/Proton) when X11 tools are available, and otherwise paints over a chosen monitor. See the always-on-top section below.

## Updates

| Install | How updates apply |
| --- | --- |
| Windows zip | Unchanged. Overlay downloads the zip from top-level `overlay-latest.json` (`url` / `sha256`), verifies, Install and restart. |
| AppImage | Self-update. Downloads `linux.appimage` next to `$APPIMAGE`, verifies sha256 (again right before replacing), atomic rename, relaunch after the old process exits. If the AppImage folder is not writable, shows a download notice instead. |
| deb | No self-update. Notice: `sudo apt update && sudo apt upgrade sentry-overlay` |
| rpm (dnf) | No self-update. Notice: `sudo dnf upgrade sentry-overlay` |
| rpm (zypper) | No self-update. Notice: `sudo zypper up sentry-overlay` |
| AUR | No self-update. Notice: `paru -Syu sentry-overlay-bin` / `yay -Syu sentry-overlay-bin` |
| tarball | No self-update. Notice with the download link from `linux.tarball.url`. |

This example shows the shape of `overlay-latest.json`. The download base and checksums are placeholders, not published assets.

```json
{
  "version": "0.1.139",
  "url": "<download-base>/sentry-overlay-0.1.139-win-x64.zip",
  "sha256": "<windows zip>",
  "notes": "",
  "linux": {
    "appimage": { "url": "<download-base>/sentry-overlay-0.1.139-linux-x64.AppImage", "sha256": "<appimage>" },
    "deb": { "url": "<download-base>/sentry-overlay-0.1.139-linux-x64.deb", "sha256": "<deb>" },
    "rpm": { "url": "<download-base>/sentry-overlay-0.1.139-linux-x64.rpm", "sha256": "<rpm>" },
    "tarball": { "url": "<download-base>/sentry-overlay-0.1.139-linux-x64.tar.gz", "sha256": "<tarball>" }
  }
}
```

## Publisher repo trees

After `npm run pack:linux`, sign and publish static repos (do not run these in CI without the signing key):

```bash
export GPG_KEY_ID=<key-id>
packaging/repo/build-apt-repo.sh   # dist/repo/apt  →  /repo/apt/
packaging/repo/build-rpm-repo.sh   # dist/repo/rpm  →  /repo/rpm/
```

Also publish the public key as `${SENTRY_REPO}/sentry-overlay.gpg` (binary, for apt `Signed-By`) and `${SENTRY_REPO}/sentry-overlay.asc` (armored, for `rpm --import` / dnf `gpgkey`), plus `sentry-overlay.repo` and `sentry-overlay.sources` under `/repo/`. `build-rpm-repo.sh` fails if `rpm --addsign` fails unless `ALLOW_UNSIGNED_RPM=1`. Tools needed on the publisher host: `gpg`, plus `reprepro` or `apt-ftparchive` for apt, and `createrepo_c` (or `createrepo`) plus `rpm --addsign` for rpm.

## Runtime split

| Surface | Windows | Linux |
| --- | --- | --- |
| Classic Overlay (contacts, search, settings, feed, NAVCOM-ID) | yes | yes |
| Frameless window move | user32 caption drag | cursor-follow + `-webkit-app-region` |
| In-game overlay / `StarCitizen.exe` HWND attach | yes (opt-in beta) | overlay grid can be enabled; window follow works on X11/XWayland, HWND attach and native-Wayland always-on-top are Windows-only |
| Auto-install from `overlay-latest.json` | Windows zip | AppImage only; others use the package manager / download notice |

Wine/Proton HWND attach is **not** implemented. The game overlay can be enabled on Linux from **Overlay: Enabled / Disabled** on the control panel. In play mode it is always click-through. On X11 and XWayland (including Wine and Proton) it follows the game window when window detection is available; otherwise it uses a chosen monitor or the primary display, and Options says so. The main Overlay window itself is a normal opaque, clickable control panel, meant for a second monitor. See `docs/ui-split.md`.

**Config mode.** The overlay's config mode (grid, **Config mode** badge, Overlay Configuration window, sample name tags) is entered with **Ctrl+Shift+S** when that hotkey is available, or from Options → **Overlay Configuration** → **Turn config mode on**. On Wayland the hotkey may not work; use the Options tab. The overlay must be enabled first. **Done**, Esc, the hotkey again, or **Turn config mode off** returns to play.

## Plasma / Wayland

- Opening Options or signing in must **not** trigger the xdg-desktop-portal share picker. `desktopCapturer.getSources` is skipped on Settings init; it runs only when the user opens the Reader capture dropdown or enables the name reader.
- Wayland name reader: the portal returns exactly one source (the picked window), name may be empty. Main calls `getSources` once (`types: ["window"]`, 16×16 thumbnail), caches it for the session (`waylandPortalSource`), and reuses it for the list, the display-media handler and reader start. `capture:chrome-rects` must not call `getSources` on Wayland. **Pick window again** (Options) re-opens the portal. The PipeWire session is not restorable across restarts, so expect one prompt per launch when the reader is on.
- NAVCOM-ID login is an unparented BrowserWindow (`show: false` until `ready-to-show`). Do not parent it to Overlay on Wayland (blank popup + crash).
- NAVCOM-ID Discord sign-in: never empty `discord:` 204 (0.1.88). Do not `loadURL` the main login window on every `discord:` iframe probe (0.1.89 blank titled Discord). Prefer inert stub + guarded https recovery; `backgroundThrottling: false`.
- **0.1.91 Linux Discord OAuth (superseded):** Do not show Discord inside the Overlay BrowserWindow. 0.1.91 `openExternal`’d only the Discord authorize URL after Overlay had already started NAVCOM in-partition; Firefox then failed the Discord security check.
- **0.1.92+ Linux NAVCOM-ID:** Overlay never loads `/oauth/login` in Electron. Sign-in opens the system browser at sentry-api `/oauth/login?client=overlay&handoff=&hc=&port=`, listens on a local port on your own computer (`/done`), and polls `POST /api/v1/auth/handoff`. Overlay shows “Continue in your browser…” with Cancel and Open browser again. Windows uses the same handoff since 0.1.97.
- Do **not** set `ELECTRON_OZONE_PLATFORM_HINT` as a forced default without an explicit go-ahead.

### Always-on-top in-game overlay on Plasma / Wayland (spike)

Goal: show the in-game overlay on Linux like the Windows and Discord overlays
(always on top of the game, click-through in play, input only in interact
mode). Target: KDE Plasma on Wayland, Star Citizen under Wine/Proton (an
XWayland window), borderless windowed, ultrawide 3440x1440.

**Verified here (unit-level only):**

- `package.json` pins Electron 31.7.7. Electron only started using native
  Wayland by default in 38.2; before that, an Electron app on a Wayland
  session runs under **XWayland** unless it is launched with
  `--ozone-platform=wayland`/`auto` or `ELECTRON_OZONE_PLATFORM_HINT`.
  So today the overlay window is already an XWayland window on Plasma
  Wayland, managed by KWin like any other X11 client. A Star Citizen window
  under Wine/Proton is an XWayland window too.
- The ozone platform is chosen by Electron **before** the JS entry point
  runs (Electron maintainers, electron/electron PR #35630), so
  `app.commandLine.appendSwitch` in main.js cannot switch the platform.
  A hidden JS setting therefore cannot move the overlay to XWayland; if
  forcing XWayland is ever wanted it belongs on the command line
  (`--ozone-platform=x11` in the launcher or the `.desktop` file).
- The spike prototype behind the hidden setting `overlayWaylandXwayland`
  (default `false`, strict-true only) does one real, testable thing when on:
  on a Wayland session it logs the session detection, the overlay window's
  stacking calls (`setAlwaysOnTop(true, "screen-saver")`), and the resolved
  X11 tool list (`LinuxGameWindow.getAvailableTools()` is async; the old
  synchronous read always logged `tools=unknown`). With the setting on, the
  screen-saver level is also re-applied explicitly after every tracker sync,
  which is where game restore/refocus lands, so the stacking call is visible
  in the log after the game window comes back. With the setting off (the
  default) none of these log lines are written: both spike log sites are
  gated on the hidden setting.
- Pure policy helpers in `src/main/window-policy.js` describe the strategy
  for the wiring and the unit tests: `linuxOverlayWaylandMode` (session
  detection), `linuxOverlayXwaylandRequested` (strict-true spike opt-in),
  `linuxOverlayAlwaysOnTopPlan` (topmost + screen-saver level),
  `linuxOverlayInputPlan` (play click-through; on Linux the interact window
  takes input on the whole window, see the implementation section below)
  and `linuxOverlayKwinRule` (rule shape, see below).
- The KWin rule shape `linuxOverlayKwinRule` matches on the app's WM_CLASS
  **plus** the overlay window's title. WM_CLASS on Electron/X11 is per app
  (from the app name or `--class`), not per window, so a class-only match
  would hit every Overlay window. The rule matches class `sentry-overlay`
  and the game HUD window's title. The title must survive the page load:
  a page load replaces the window title from the document `<title>`, so the
  game HUD window re-pins its title after `did-finish-load` and blocks
  `page-title-updated` (Linux only; no Windows change). With the hidden
  spike setting on, the real title after load is logged so the rule match
  can be confirmed from the log (with the setting off the log is
  unchanged). Nothing installs a rule; installing the rule stays a
  follow-up ticket with the user's consent.
- Windows code paths are unchanged; the default behavior (setting off) is
  unchanged.

**Not verified (needs a KDE Plasma Wayland + Proton session):**

- Does KWin keep an XWayland window at the screen-saver level
  (`_NET_WM_STATE_ABOVE`) above a borderless Wine/Proton window?
- Does focus or stacking change when the game gets focus (focus stealing,
  game minimize/restore)?
- Click-through behavior, multi-monitor, fractional scaling on a real
  session.
- A KDE tester must flip the hidden setting and confirm from the log and
  the screen what happens. None of the above was observed here.

**Recommended next step:**

- Run the spike on a real KDE Plasma Wayland + Wine/Proton session with the
  hidden setting on; collect the log lines and the observed stacking.
- If KWin does not keep the overlay above the game, build the follow-up
  ticket for the per-user KWin window rule (keep above, accept no focus,
  skip taskbar and switcher), installed and removed by the app with the
  user's consent. The rule shape and its match (app class + window title)
  are described in `linuxOverlayKwinRule`; nothing writes to the user's
  config today.
- **Electron upgrade risk:** moving to Electron 38.2 or later would switch
  the app to native Wayland by default, and always-on-top is not honored
  for normal (non-layer-shell) Wayland windows. That upgrade would break
  always-on-top unless the app is launched with `--ozone-platform=x11` (or
  the KWin rule path is in place). Record this before any Electron bump.
- wlr layer-shell: needs a native helper (Electron has none). Cost estimate
  only: a small Rust/C helper process speaking the layer-shell protocol,
  plus IPC to drive it from the overlay - a new dependency and a new failure
  surface, not worth it while the XWayland path works. KDE does not use wlr
  anyway.

### Implementation: the chosen approach, wired

The approach chosen in the spike is implemented as the Linux overlay window policy:

- **Always on top.** `applyHudLayerChrome` asks the policy for the z-order
  call (`linuxOverlayZOrderCall`): the HUD layer always requests
  `setAlwaysOnTop(true, "screen-saver")` and visible-on-all-workspaces, same
  as Windows. On a Wayland session the overlay window is already an XWayland
  window (the Electron 31.7.7 pin), so KWin manages it like any other X11
  client; whether KWin keeps it above a borderless Wine/Proton window is not
  verified yet (spike section above). The KWin keep-above rule shape stays
  described as data only; nothing writes to the user's config.
- **Click-through in play, input in interact mode.**
  `applyGameHudIgnoreMouse` routes through `linuxOverlayInputCalls`:
  play mode always ignores mouse events (the game keeps the mouse). On
  Linux the interact window takes input on the **whole** window, not just
  the chrome: Electron's `setIgnoreMouseEvents` `forward` option works only
  on Windows and macOS, so a click-through window gets no mouse-move events
  and the renderer would never see the hover that flips `overChrome`. The
  window is focusable in interact mode so widgets can be edited. The
  existing focusable-change guard (`gameHudFocusableChange`) is unchanged:
  focusability flips only when it actually changes, the layer shows with
  `showInactive`, and no focus/blur path touches z-order, so hovering the
  overlay or changing settings never steals the game's focus.
- **Clear message and monitor fallback.** Options (Windows & HUD tab) shows
  a session report (`linuxOverlaySessionReport`) instead of the old
  "Windows-only" framing: on X11/XWayland the overlay follows the game
  window when X11 tools are available; on a Wayland session the report says
  the overlay runs under XWayland and asks for screen-saver-level
  always-on-top, and that whether KWin keeps it above a borderless
  Proton window is not verified yet. When window tracking is unavailable
  the report names the monitor the overlay paints over (the earlier monitor-note
  wording), so the monitor note is never lost. The report is carried in the
  settings payload (`hudSessionReport`) and recomputed on every settings
  broadcast.
- **Windows unchanged.** All helpers are Linux-only; on Windows the report
  is empty and the existing notes and z-order paths run as before.

Manual check notes for KDE Plasma Wayland (a tester must run these; they are
not verifiable in this Linux CI environment):

1. Start Star Citizen borderless windowed under Proton (XWayland window),
   ultrawide 3440x1440. Enable the overlay: it should stay above the game
   window, click-through in play (mouse reaches the game), and
   Ctrl+Shift+S should enter interact mode (widgets editable, overlay
   focusable, input taken on the whole window) and leave it with Esc.
2. Hover the overlay in play mode and change any Overlay setting: the game
   must keep the keyboard/mouse focus (no focus steal).
3. On a session without X11 tools: confirm the Options note names the
   monitor the overlay paints over and says window tracking is unavailable.
4. With the hidden `overlayWaylandXwayland` setting on (settings file) and a
   restart on a Wayland session: confirm the spike log lines appear (detection,
   stacking re-apply) and the overlay still stays above the borderless game.
5. Game minimize/restore: the overlay hides while waiting and returns on
   re-attach (existing behavior, unchanged).

