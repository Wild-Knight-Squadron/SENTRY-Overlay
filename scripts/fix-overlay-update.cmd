REM SPDX-License-Identifier: GPL-3.0-only
REM Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
REM This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
REM No warranty is provided.
REM See the LICENSE file for the full license text.
@echo off
setlocal EnableExtensions
title SENTRY Overlay update repair
echo.
echo SENTRY Overlay — clear leftover updater files
echo This only deletes AppData update extract folders. It does not touch Star Citizen.
echo.
taskkill /IM "SENTRY Overlay.exe" /F >nul 2>&1
ping -n 3 127.0.0.1 >nul
set "UPD=%APPDATA%\sentry-overlay\updates"
if exist "%UPD%\extract" rmdir /s /q "%UPD%\extract"
for /d %%D in ("%UPD%\extract*") do rmdir /s /q "%%D"
echo.
echo Leftover extract folders cleared.
echo Reopen SENTRY Overlay and click Install and restart, or unzip the latest download over the app folder.
echo.
pause
