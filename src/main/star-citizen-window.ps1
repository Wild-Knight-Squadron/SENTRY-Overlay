# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
# This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
# No warranty is provided.
# See the LICENSE file for the full license text.
$ErrorActionPreference = "SilentlyContinue"
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class SentryGameWin32 {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  public static extern int GetWindowThreadProcessId(IntPtr hWnd, out int lpdwProcessId);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern IntPtr OpenProcess(int dwDesiredAccess, bool bInheritHandle, int dwProcessId);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool QueryFullProcessImageName(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref int lpdwSize);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  private const int PROCESS_QUERY_INFORMATION = 0x0400;
  private const int PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

  [StructLayout(LayoutKind.Sequential)] public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }
  [StructLayout(LayoutKind.Sequential)] public struct POINT {
    public int X;
    public int Y;
  }

  public static string GetProcessName(IntPtr hWnd) {
    int pid = 0;
    GetWindowThreadProcessId(hWnd, out pid);
    if (pid == 0) return "";
    IntPtr hProc = OpenProcess(PROCESS_QUERY_INFORMATION, false, pid);
    if (hProc == IntPtr.Zero) hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (hProc == IntPtr.Zero) return "";
    try {
      var sb = new StringBuilder(1024);
      int size = sb.Capacity;
      if (QueryFullProcessImageName(hProc, 0, sb, ref size)) return sb.ToString();
      return "";
    } finally {
      CloseHandle(hProc);
    }
  }

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool CloseHandle(IntPtr hObject);

  public static string GetTitle(IntPtr hWnd) {
    var sb = new StringBuilder(512);
    GetWindowText(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }

  public static string Esc(string s) {
    if (s == null) return "";
    return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
  }

  public static string Describe(long hwnd) {
    var h = (IntPtr)hwnd;
    RECT wr;
    if (!GetWindowRect(h, out wr)) return "{\"ok\":false}";

    // Get client area using GetClientRect (returns dimensions)
    // and ClientToScreen to find client area top-left in screen coords
    RECT cr;
    int cLeft = 0, cTop = 0;
    int cWidth = 0, cHeight = 0;

    if (GetClientRect(h, out cr)) {
      POINT topLeft = new POINT { X = 0, Y = 0 };
      if (ClientToScreen(h, ref topLeft)) {
        cLeft = topLeft.X;
        cTop = topLeft.Y;
      }
      cWidth = cr.Right - cr.Left;
      cHeight = cr.Bottom - cr.Top;
    }

    bool vis = IsWindowVisible(h);
    bool min = IsIconic(h);
    bool fg = GetForegroundWindow() == h;
    int w = wr.Right - wr.Left;
    int ht = wr.Bottom - wr.Top;

    // Window class name (first 256 chars) and real title from the window.
    var className = new StringBuilder(256);
    GetClassName(h, className, className.Capacity);
    string cls = className.ToString();
    string title = GetTitle(h);
    string proc = GetProcessName(h);
    string procName = "";
    if (!string.IsNullOrEmpty(proc)) {
      int slash = Math.Max(proc.LastIndexOf('\\'), proc.LastIndexOf('/'));
      procName = slash >= 0 ? proc.Substring(slash + 1) : proc;
    }

    return "{\"ok\":true,\"hwnd\":" + hwnd
      + ",\"x\":" + wr.Left + ",\"y\":" + wr.Top
      + ",\"width\":" + w + ",\"height\":" + ht
      + ",\"visible\":" + vis.ToString().ToLower()
      + ",\"minimized\":" + min.ToString().ToLower()
      + ",\"foreground\":" + fg.ToString().ToLower()
      + ",\"processName\":\"" + Esc(procName) + "\""
      + ",\"title\":\"" + Esc(title) + "\""
      + ",\"windowClass\":\"" + Esc(cls) + "\""
      + (cWidth > 0 && cHeight > 0
        ? ",\"clientArea\":{\"x\":" + cLeft + ",\"y\":" + cTop + ",\"width\":" + cWidth + ",\"height\":" + cHeight + "}"
        : "")
      + "}";
  }

  // EnumWindows fallback: find a visible top-level window whose class is the
  // real game class (SDL_app) or whose title looks like the game window.
  // Used when the Get-Process StarCitizen lookup misses.
  public static long FindByClassOrTitle(string gameClass, string titleHint) {
    long result = 0;
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      var cls = new StringBuilder(256);
      GetClassName(hWnd, cls, cls.Capacity);
      string clsName = cls.ToString();
      if (string.Equals(clsName, gameClass, StringComparison.OrdinalIgnoreCase)) {
        result = hWnd.ToInt64();
        return false;
      }
      return true;
    }, IntPtr.Zero);
    if (result != 0) return result;

    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      var title = new StringBuilder(512);
      GetWindowText(hWnd, title, title.Capacity);
      string t = title.ToString();
      if (t.Length > 0 && t.IndexOf(titleHint, StringComparison.OrdinalIgnoreCase) >= 0) {
        var cls = new StringBuilder(256);
        GetClassName(hWnd, cls, cls.Capacity);
        string clsName = cls.ToString();
        // Never hand back a browser, wiki or launcher window: require the
        // real game class or a non-browser process owning the title match.
        if (string.Equals(clsName, gameClass, StringComparison.OrdinalIgnoreCase)) {
          result = hWnd.ToInt64();
          return false;
        }
        int pid = 0;
        GetWindowThreadProcessId(hWnd, out pid);
        if (pid != 0) {
          IntPtr hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
          if (hProc != IntPtr.Zero) {
            try {
              var sb = new StringBuilder(1024);
              int size = sb.Capacity;
              if (QueryFullProcessImageName(hProc, 0, sb, ref size)) {
                string procName = sb.ToString();
                int slash = Math.Max(procName.LastIndexOf('\\'), procName.LastIndexOf('/'));
                string baseName = slash >= 0 ? procName.Substring(slash + 1) : procName;
                if (string.Equals(baseName, "starcitizen.exe", StringComparison.OrdinalIgnoreCase)) {
                  result = hWnd.ToInt64();
                  return false;
                }
              }
            } finally {
              CloseHandle(hProc);
            }
          }
        }
      }
      return true;
    }, IntPtr.Zero);
    return result;
  }
}
"@

$interval = 250
if ($args.Count -gt 0) {
  $parsed = 0
  if ([int]::TryParse([string]$args[0], [ref]$parsed) -and $parsed -ge 80) { $interval = $parsed }
}

while ($true) {
  $found = $null

  # Method 1: enumerate StarCitizen processes and find one with a valid window
  $procs = Get-Process -Name StarCitizen -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
  if ($procs) {
    $hwnd = $procs.MainWindowHandle.ToInt64()
    $result = [SentryGameWin32]::Describe($hwnd)
    if ($result -and $result -ne '{"ok":false}') {
      $found = $result
    }
  }

  # Method 2 (fallback): EnumWindows by the real game window class, with the
  # title as a secondary signal. Only used when the process lookup misses.
  if (-not $found) {
    $fallbackHwnd = [SentryGameWin32]::FindByClassOrTitle("SDL_app", "Star Citizen")
    if ($fallbackHwnd -ne 0) {
      $result = [SentryGameWin32]::Describe($fallbackHwnd)
      if ($result -and $result -ne '{"ok":false}') {
        $found = $result
      }
    }
  }

  if ($found) {
    Write-Output $found
  } else {
    Write-Output '{"ok":false}'
  }

  [Console]::Out.Flush()
  Start-Sleep -Milliseconds $interval
}