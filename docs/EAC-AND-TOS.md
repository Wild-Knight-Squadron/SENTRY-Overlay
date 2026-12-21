# Overlay, Easy Anti-Cheat, and CIG Terms

SENTRY Overlay is a **standalone program** that runs on your own computer. It is designed so it never has to touch the Star Citizen process.

## What the Overlay does

- Draws its own windows as ordinary desktop windows. Classic Overlay windows are normal desktop windows on Windows and Linux. The optional **in-game HUD** (beta) is a frameless transparent always-on-top window that tracks the Star Citizen window rectangle from outside the game process (Windows: poll `GetWindowRect` / equivalent). Linux builds leave HUD attach off.
- Calls the public SENTRY HTTPS API (`/api/v1/search`, `/citizens/{handle}`, `/orgs/{sid}`).
- Name tags from the optional name reader are drawn in the in-game overlay window, an ordinary desktop window on top of the game; they are not drawn inside the game process.
- If you enable the optional name reader, it uses the operating system's window/desktop capture API (the same family of APIs OBS and Xbox Game Bar use) and reads pixels of the captured window **on your own computer**. The text recognition (OCR) runs inside this app, on your device. The new name reader runs entirely on the device; nothing about the capture pipeline requires a server.

## What the Overlay does not do

- No injection of any kind into `StarCitizen.exe` — no DLL injection, no overlay hooks into the game's render loop.
- No `ReadProcessMemory`; no reading of the game's memory; no writing to the game.
- No DirectX / Vulkan present hooks.
- No packet inspection.
- No driver of any kind shipped or loaded.
- No keyboard or mouse hooks into the game.

In short: the Overlay reads pixels of a window the operating system is already displaying, on your PC. It does not interact with the game process.

## Why borderless windowed is required

Exclusive fullscreen owns the display. A non-injected overlay cannot paint on top of it. That is a Windows limitation, not a missing cheat. Use **borderless windowed** in Star Citizen's graphics settings.

## Use at your own risk

We cannot know how Easy Anti-Cheat or Cloud Imperium treat any tool, now or after a future change; detections can change at any time. OS-level capture of a game window is, in our belief, in the same class as streaming software, but **this is not legal advice and it is not a guarantee**. Use the Overlay, and especially the optional name reader, at your own risk. Search-only mode never captures the game.

## Local Star Citizen telemetry (optional, off by default)

The Overlay has an optional **Game telemetry** reader. It is **off by default**.

- It is **read-only** and **decode-only**: it connects only to Star Citizen's own local telemetry service on your own computer (loopback-only) and reads the telemetry stream the game provides. It never sends commands to the game and never triggers any game action.
- It works only if you switch Star Citizen's telemetry service on yourself in the game's settings. The Overlay never changes any game setting for you.
- Everything it reads stays on your computer. It is never shared, uploaded, or streamed to any server, computer, or other player.
- Turning it off closes the local connection; nothing keeps reading in the background.

## Toggle off = unload

When the name reader is off:

- media tracks are stopped
- the OCR worker is terminated
- the transparent HUD window is destroyed

No capture loop continues in the background.

## Not affiliated

SENTRY and this overlay are NAVCOM / SENTRY, operated by the NAVCOM team. Not affiliated with Cloud Imperium Games or Roberts Space Industries.
