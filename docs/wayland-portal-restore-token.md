# Portal restore token (persist_mode) investigation - ticket 1070

Question from the ticket: can Electron 31 / Chromium reuse an xdg-desktop-portal
restore token (persist_mode) within or across runs, so the share dialog stops
appearing every launch?

## What the portal supports

- xdg-desktop-portal's ScreenCast interface has a `restore_token` and a
  `persist_mode` ("explicitRevocation" / "restore") on the CreateSession
  request. A session created with `persist_mode=restore` and a remembered
  restore token can be re-granted without a user prompt - but only by a
  client that asks for it.
- Chromium's PipeWire capturer (the WebRTCPipeWireCapturer feature this app
  enables) does not expose an API to pass a restore token or persist_mode.
  The prompt comes from the portal session Chromium opens internally when
  getDisplayMedia resolves on Wayland. There is no Electron
  (setDisplayMediaRequestHandler options) or Chromium flag in the 31.x line
  to attach a restore token to that internal session.
- Electron's own restore-token work (the `restore_token` support in
  session.setDisplayMediaRequestHandler callbacks) landed for the system
  picker path, not for Chromium's internal PipeWire capturer path, and even
  there it is per-session, not cross-launch, in 31.x.

## Conclusion

Not possible on Electron 31.7.7 without an Electron/Chromium upgrade: the app
cannot ask the portal to restore a previously granted capture. The saved
captureSourceId ("window:portal:0") is a placeholder and cannot be restored,
matching the ticket's cause analysis. No Electron upgrade was done in this
ticket (the ticket says not to).

What this ticket does instead: it removes the prompts that are ours to remove -
no capture is opened while the game is closed (launch and game-close cases),
and a track that ends with the game gone idles instead of re-prompting. When
the game is running, the user picks the window once per game session at most
(the kept-stream logic already prevents a second dialog for toggles within
KEEP_STREAM_MS).

If KDE offers "Allow restoring on future sessions" in its share dialog, that
is the portal/KDE side remembering; it does not help until a client can pass
the token back, which needs the Electron upgrade noted above.
