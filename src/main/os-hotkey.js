// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
// This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
// No warranty is provided.
// See the LICENSE file for the full license text.
"use strict";

/**
 * OS-level Ctrl+Shift+S for click-through toggle.
 * Electron globalShortcut (RegisterHotKey via Chromium) loses to exclusive
 * fullscreen Star Citizen. This registers Windows RegisterHotKey on a
 * message-only window and a WH_KEYBOARD_LL hook so the combo still fires
 * while the overlay is click-through (setIgnoreMouseEvents).
 * No admin helper. Unregister on quit.
 */

const WH_KEYBOARD_LL = 13;
const WM_KEYDOWN = 0x0100;
const WM_SYSKEYDOWN = 0x0104;
const WM_HOTKEY = 0x0312;
const VK_SHIFT = 0x10;
const VK_CONTROL = 0x11;
const VK_S = 0x53;
const MOD_CONTROL = 0x0002;
const MOD_SHIFT = 0x0004;
const MOD_NOREPEAT = 0x4000;
const WS_POPUP = 0x80000000;
const HWND_MESSAGE = -3;
const HOTKEY_ID = 0x5e53;

let onToggle = null;
let lastFire = 0;
let koffi = null;
let user32 = null;
let kernel32 = null;
let hookHandle = null;
let hookProcRef = null;
let wndProcRef = null;
let hotkeyHwnd = null;
let classAtom = 0;
let hotkeyRegistered = false;
let GetAsyncKeyState = null;
let CallNextHookEx = null;
let DefWindowProcW = null;
let UnregisterHotKeyFn = null;
let UnhookWindowsHookEx = null;
let DestroyWindow = null;

function isWin() {
  return process.platform === "win32";
}

function fireToggle() {
  const now = Date.now();
  if (now - lastFire < 160) return;
  lastFire = now;
  if (typeof onToggle === "function") {
    try { onToggle(); } catch (err) {
      console.error("os-hotkey toggle failed", err && err.message);
    }
  }
}

function loadWin() {
  if (!isWin()) return false;
  if (user32) return true;
  try {
    koffi = require("koffi");
  } catch (err) {
    console.error("os-hotkey: koffi unavailable", err && err.message);
    return false;
  }
  try {
    user32 = koffi.load("user32.dll");
    kernel32 = koffi.load("kernel32.dll");
  } catch (err) {
    console.error("os-hotkey: load user32 failed", err && err.message);
    return false;
  }
  return true;
}

function installLowLevelHook() {
  const HOOKPROC = koffi.proto("intptr __stdcall HOOKPROC(int nCode, uintptr wParam, uintptr lParam)");
  const SetWindowsHookExW = user32.func("void * __stdcall SetWindowsHookExW(int idHook, HOOKPROC *lpfn, void *hmod, uint32 dwThreadId)");
  CallNextHookEx = user32.func("intptr __stdcall CallNextHookEx(void *hhk, int nCode, uintptr wParam, uintptr lParam)");
  UnhookWindowsHookEx = user32.func("bool __stdcall UnhookWindowsHookEx(void *hhk)");
  GetAsyncKeyState = user32.func("int16 __stdcall GetAsyncKeyState(int vKey)");
  const GetModuleHandleW = kernel32.func("void * __stdcall GetModuleHandleW(void *lpModuleName)");
  const KBDLLHOOKSTRUCT = koffi.struct("KBDLLHOOKSTRUCT", {
    vkCode: "uint32",
    scanCode: "uint32",
    flags: "uint32",
    time: "uint32",
    dwExtraInfo: "uintptr",
  });

  function vkDown(vk) {
    try { return (GetAsyncKeyState(vk) & 0x8000) !== 0; } catch { return false; }
  }

  function hookProc(nCode, wParam, lParam) {
    try {
      if (nCode >= 0 && (Number(wParam) === WM_KEYDOWN || Number(wParam) === WM_SYSKEYDOWN)) {
        let vk = 0;
        try {
          const info = koffi.decode(lParam, KBDLLHOOKSTRUCT);
          vk = info && info.vkCode;
        } catch {
          vk = 0;
        }
        if (vk === VK_S && vkDown(VK_CONTROL) && vkDown(VK_SHIFT)) {
          fireToggle();
          return 1;
        }
      }
    } catch {
      /* still pass through */
    }
    return CallNextHookEx(hookHandle, nCode, wParam, lParam);
  }

  hookProcRef = koffi.register(hookProc, HOOKPROC);
  const hmod = GetModuleHandleW(null);
  hookHandle = SetWindowsHookExW(WH_KEYBOARD_LL, hookProcRef, hmod, 0);
  return Boolean(hookHandle);
}

function hwndMessageParent() {
  try {
    const buf = Buffer.alloc(8);
    buf.writeBigInt64LE(BigInt(HWND_MESSAGE));
    return buf;
  } catch {
    return null;
  }
}

function installRegisterHotKey() {
  const WNDPROC = koffi.proto("intptr __stdcall WNDPROC(void *hwnd, uint32 msg, uintptr wParam, intptr lParam)");
  DefWindowProcW = user32.func("intptr __stdcall DefWindowProcW(void *hWnd, uint32 Msg, uintptr wParam, intptr lParam)");
  const RegisterClassExW = user32.func("uint16 __stdcall RegisterClassExW(void *lpwcx)");
  const CreateWindowExW = user32.func("void * __stdcall CreateWindowExW(uint32 dwExStyle, str16 lpClassName, str16 lpWindowName, uint32 dwStyle, int x, int y, int nWidth, int nHeight, void *hWndParent, void *hMenu, void *hInstance, void *lpParam)");
  DestroyWindow = user32.func("bool __stdcall DestroyWindow(void *hWnd)");
  const RegisterHotKey = user32.func("bool __stdcall RegisterHotKey(void *hWnd, int id, uint32 fsModifiers, uint32 vk)");
  UnregisterHotKeyFn = user32.func("bool __stdcall UnregisterHotKey(void *hWnd, int id)");
  const GetModuleHandleW = kernel32.func("void * __stdcall GetModuleHandleW(void *lpModuleName)");

  const WNDCLASSEXW = koffi.struct("WNDCLASSEXW", {
    cbSize: "uint32",
    style: "uint32",
    lpfnWndProc: "void *",
    cbClsExtra: "int32",
    cbWndExtra: "int32",
    hInstance: "void *",
    hIcon: "void *",
    hCursor: "void *",
    hbrBackground: "void *",
    lpszMenuName: "str16",
    lpszClassName: "str16",
    hIconSm: "void *",
  });

  wndProcRef = koffi.register((hwnd, msg, wParam, lParam) => {
    if (Number(msg) === WM_HOTKEY) {
      fireToggle();
      return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
  }, WNDPROC);

  const hInstance = GetModuleHandleW(null);
  const className = "SentryOverlayHotkey";
  const cls = {
    cbSize: koffi.sizeof(WNDCLASSEXW),
    style: 0,
    lpfnWndProc: wndProcRef,
    cbClsExtra: 0,
    cbWndExtra: 0,
    hInstance,
    hIcon: null,
    hCursor: null,
    hbrBackground: null,
    lpszMenuName: null,
    lpszClassName: className,
    hIconSm: null,
  };
  const clsPtr = koffi.alloc(WNDCLASSEXW, cls);
  classAtom = RegisterClassExW(clsPtr);
  const parent = hwndMessageParent();
  hotkeyHwnd = CreateWindowExW(
    0,
    className,
    "SentryOverlayHotkey",
    WS_POPUP,
    0, 0, 0, 0,
    parent,
    null,
    hInstance,
    null,
  );
  if (!hotkeyHwnd) {
    hotkeyHwnd = CreateWindowExW(
      0,
      className,
      "SentryOverlayHotkey",
      WS_POPUP,
      0, 0, 0, 0,
      null,
      null,
      hInstance,
      null,
    );
  }
  if (!hotkeyHwnd) return false;
  const mods = MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT;
  hotkeyRegistered = Boolean(RegisterHotKey(hotkeyHwnd, HOTKEY_ID, mods, VK_S));
  if (!hotkeyRegistered) {
    hotkeyRegistered = Boolean(RegisterHotKey(hotkeyHwnd, HOTKEY_ID, MOD_CONTROL | MOD_SHIFT, VK_S));
  }
  return hotkeyRegistered;
}

function unregister() {
  try {
    if (hotkeyRegistered && UnregisterHotKeyFn && hotkeyHwnd) {
      UnregisterHotKeyFn(hotkeyHwnd, HOTKEY_ID);
    }
  } catch { /* ignore */ }
  hotkeyRegistered = false;
  try {
    if (hotkeyHwnd && DestroyWindow) DestroyWindow(hotkeyHwnd);
  } catch { /* ignore */ }
  hotkeyHwnd = null;
  try {
    if (hookHandle && UnhookWindowsHookEx) UnhookWindowsHookEx(hookHandle);
  } catch { /* ignore */ }
  hookHandle = null;
  try {
    if (koffi && hookProcRef) koffi.unregister(hookProcRef);
  } catch { /* ignore */ }
  hookProcRef = null;
  try {
    if (koffi && wndProcRef) koffi.unregister(wndProcRef);
  } catch { /* ignore */ }
  wndProcRef = null;
}

function register(callback) {
  onToggle = callback;
  unregister();
  onToggle = callback;
  if (!loadWin()) return { ok: false, method: "none" };
  const methods = [];
  try {
    if (installRegisterHotKey()) methods.push("RegisterHotKey");
  } catch (err) {
    console.error("os-hotkey RegisterHotKey failed", err && err.message);
  }
  try {
    if (installLowLevelHook()) methods.push("WH_KEYBOARD_LL");
  } catch (err) {
    console.error("os-hotkey WH_KEYBOARD_LL failed", err && err.message);
  }
  return { ok: methods.length > 0, method: methods.join("+") || "none" };
}

module.exports = {
  register,
  unregister,
  isWin,
  HOTKEY: "Control+Shift+S",
  VK_S,
  MOD_CONTROL,
  MOD_SHIFT,
  WH_KEYBOARD_LL,
};
