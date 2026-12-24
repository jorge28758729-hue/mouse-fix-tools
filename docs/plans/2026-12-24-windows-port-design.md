# MOUSE FIX — Windows 11 Port Design (`windows` branch)

**Date:** 2026-12-24
**Branch:** `windows`
**Target OS:** Windows 11 (running under Panda Adaptive Defense 360 in Zero-Trust / Lock mode without admin exclusions)

## 1. Constraints & Verification
- **Panda Adaptive Defense 360** blocks newly compiled unsigned `.exe` binaries (`Editor: None`).
- **Verified allowed:**
  - `electron.exe` (`v41.1.1`)
  - `powershell.exe` (Microsoft-signed) with `Add-Type` (in-memory C# / Win32 P/Invoke)
  - `SetWindowsHookEx` (`WH_MOUSE_LL` and `WH_KEYBOARD_LL`) inside `powershell.exe`
  - Built-in signed Windows utilities & CIM/WMI (`tasklist`, `taskkill`, `Get-CimInstance Win32_Battery`, `Win32_LogicalDisk`, `Get-NetAdapterStatistics`)

## 2. Architecture

### A. Native Input & Window Helper (`native/nova-handler.ps1`)
Replaces `native/nova-handler.swift` using Microsoft-signed `powershell.exe` + `Add-Type` C# Win32 P/Invoke, communicating with `main.js` over `stdin`/`stdout` JSON lines:
- **Mouse & Keyboard Hooks (`WH_MOUSE_LL`, `WH_KEYBOARD_LL`)**:
  - Intercepts extra mouse buttons (`XBUTTON1`, `XBUTTON2`, `MBUTTON`) and keyboard shortcuts.
  - Supports click, double-click, hold, and 4-direction movement gestures.
  - Detects Copilot physical key (`Win + Shift + F23` / `Win + C`) without breaking standard shortcuts.
- **Selective Smart Scroll (`Raw Input` / `WM_INPUT`)**:
  - Distinguishes external discrete mice from Precision Touchpad so wheel inversion applies only to external mice.
- **Action Execution (`SendInput` / Win32)**:
  - Keyboard shortcut playback, Task View (`Win+Tab`), Show Desktop (`Win+D`), Windows Search (`Win+S`), Screenshot (`Win+Shift+S`), system volume (`keybd_event` / `SendInput` media keys), and app launching.
- **Desktop Wallpaper Parenting (`WorkerW`)**:
  - Attaches the Electron wallpaper `BrowserWindow` (`HWND`) behind desktop icons using `Progman` → `WorkerW` `SetParent`.

### B. System Tray & System Monitor (`main.js` + `MonitorPopover.jsx` + `lib/process-manager.js`)
- **System Tray (`Tray`)**: Replaces macOS `NSStatusBar` modules. Live tooltip with CPU, RAM, Network, and Battery; click opens `MonitorPopover.jsx` positioned above the taskbar.
- **Metrics Collector**:
  - CPU & RAM via Node `os.cpus()`, `os.totalmem()`, `os.freemem()`.
  - Network (`↓`/`↑` bytes/s), Battery (`%`, charging state), and Disk (`C:` used/free GB) via PowerShell/CIM polling.
- **Process Manager (`lib/process-manager.js`)**:
  - Lists top processes via `tasklist /FO CSV /NH` (or PowerShell `Get-Process`) and terminates via `taskkill /PID <pid>` / `/F`.
  - Protects critical Windows processes (`PID <= 4`, `System`, `smss.exe`, `csrss.exe`, `wininit.exe`, `services.exe`, `lsass.exe`, `svchost.exe`, `dwm.exe`, `explorer.exe`, `electron.exe`, `powershell.exe`).

### C. Video Wallpapers (Electron `BrowserWindow` + `WorkerW`)
- Replaces `native/nova-wallpaper.swift` with a borderless, transparent/frameless `BrowserWindow` rendering `<video autoplay loop muted>` HTML5, parented to `WorkerW` behind desktop icons.
- Reuses `lib/wallpaper-catalog.js` and `src/components/WallpaperTab.jsx`.

### D. Tendedero (Clipboard History)
- Keeps Electron `clipboard` image/text capture and UI display; removes Touch Bar integration.

### E. macOS Removal
- Removes `native/nova-bar*`, `native/nova-wallpaper.swift`, `native/nova-handler.swift`, `TrackpadTab.jsx` / `lib/trackpad-gestures.js`, Touch Bar settings, `Pock.app`, `eqMac`, `Mac Sai`, and macOS Accessibility/Automation checks.
- Updates `package.json` build scripts for Windows (`electron-builder --win`).
