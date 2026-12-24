# MOUSE FIX — Windows 11 Port Implementation Plan

> **For Antigravity:** REQUIRED SUB-SKILL: Load executing-plans to implement this plan task-by-task.

**Goal:** Port MOUSE FIX to Windows 11 on the `windows` branch, running cleanly under Panda Adaptive Defense 360 (no unsigned `.exe` compilation), with System Tray monitor, Electron WebView video wallpapers (`WorkerW`), adapted Tendedero, and all macOS-only features removed.

**Architecture:** Electron (`main.js`, `preload.js`, React/Tailwind `src/`) remains the UI and orchestration layer. Native Windows input hooks (`WH_MOUSE_LL`, `WH_KEYBOARD_LL`, `Raw Input`), `SendInput`, and `WorkerW` wallpaper parenting run inside Microsoft-signed `powershell.exe` via `Add-Type` C# (`native/nova-handler.ps1`) over `stdin`/`stdout` JSON. System metrics and process management use Node `os` plus signed Windows tools (`tasklist`, `taskkill`, PowerShell CIM).

**Tech Stack:** Electron 41, React 19, Tailwind CSS v4, Node.js 24 (`node:test`), PowerShell + Win32 P/Invoke (`Add-Type`).

---

### Task 1: Windows Process Manager (`lib/process-manager.js`)

**Files:**
- Modify: `lib/process-manager.js`
- Modify: `tests/process-manager.test.js`

**Step 1:** Update `tests/process-manager.test.js` to test Windows `tasklist /FO CSV /NH` parsing (or PowerShell process JSON parsing), Windows `PROTECTED_NAMES` (`System`, `csrss.exe`, `wininit.exe`, `lsass.exe`, `dwm.exe`, `explorer.exe`, `electron.exe`, `powershell.exe`), `pid <= 4` protection, and `killProcessSafe` using `taskkill`.
**Step 2:** Run `npm.cmd test` to verify failing/updated tests.
**Step 3:** Implement Windows process listing and `taskkill` termination in `lib/process-manager.js`.
**Step 4:** Run `npm.cmd test` and verify all `process-manager` tests pass.
**Step 5:** Commit.

---

### Task 2: Windows Native Input & WorkerW Helper (`native/nova-handler.ps1`)

**Files:**
- Create: `native/nova-handler.ps1`

**Step 1:** Implement `Add-Type` C# Win32 class in `native/nova-handler.ps1` with:
- `SetWindowsHookEx(WH_MOUSE_LL)` & `SetWindowsHookEx(WH_KEYBOARD_LL)`
- `RegisterRawInputDevices` (`RIDEV_INPUTSINK`) to distinguish external mouse vs. Precision Touchpad for selective wheel inversion
- `SendInput` for keyboard shortcuts and Windows system actions (`task-view`, `show-desktop`, `search`, `screenshot`, `volume-up`, `volume-down`, `volume-mute`)
- `WorkerW` `SetParent` helper (`attachWallpaper` / `detachWallpaper`)
- `stdin` JSON command loop + `stdout` JSON event emitter (`button-down`, `button-up`, `mouse-move`, `copilot-button`, `key-down`).
**Step 2:** Smoke-test `powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nova-handler.ps1` for clean startup and `stdin` `{"type":"ping"}` / `exit` under Panda.
**Step 3:** Commit.

---

### Task 3: Windows System Metrics Collector (`lib/windows-metrics.js`)

**Files:**
- Create: `lib/windows-metrics.js`
- Create: `tests/windows-metrics.test.js`

**Step 1:** Write unit tests in `tests/windows-metrics.test.js` for CPU delta calculation, RAM stats, network speed delta (`Get-NetAdapterStatistics`), battery (`Win32_Battery`), and disk (`Win32_LogicalDisk`) parsing.
**Step 2:** Run `node --test tests/windows-metrics.test.js` (expect FAIL).
**Step 3:** Implement `lib/windows-metrics.js` exposing `collectWindowsMetrics()` returning the exact object shape consumed by `MonitorPopover.jsx` and Tray tooltip.
**Step 4:** Run `node --test tests/windows-metrics.test.js` (expect PASS).
**Step 5:** Commit.

---

### Task 4: Electron Main Process, System Tray, Tendedero & WebView Wallpaper (`main.js`, `wallpaper.html`, `preload.js`)

**Files:**
- Create: `wallpaper.html`
- Modify: `main.js`
- Modify: `preload.js`

**Step 1:** Create `wallpaper.html` with a fullscreen muted looping `<video>` element controlled via query/IPC (`src`, `volume`, `muted`, `play`, `pause`).
**Step 2:** Update `main.js`:
- Remove `nova-bar`, `nova-wallpaper.swift`, `trackpad-gestures`, `Pock`, `Tendedero.app` pgrep/osascript, `open-mac-sai`, `open-accessibility-settings`, and macOS `osascript` actions.
- Spawn `native/nova-handler.ps1` via `powershell.exe` and handle its JSON events.
- Wire `lib/windows-metrics.js` to update `latestMetrics`, `networkHistory`, `MonitorPopover`, and the System `Tray` tooltip/menu.
- Implement WebView `BrowserWindow` wallpaper lifecycle + `attachWallpaper` (`WorkerW`).
- Implement `list-apps` scanning Windows Start Menu `.lnk` files and `open-app` via `shell.openPath` / `explorer.exe`.
- Keep Tendedero clipboard monitoring via Electron `clipboard` (without Touch Bar).
**Step 3:** Clean up `preload.js` (remove `checkPockStatus`, `quitPock`, `openMacSai`, `openAccessibilitySettings`, `setTrackpadGestures`).
**Step 4:** Commit.

---

### Task 5: React UI Cleanup for Windows (`src/App.jsx`, `src/components/MonitorPopover.jsx`)

**Files:**
- Modify: `src/App.jsx`
- Modify: `src/components/MonitorPopover.jsx`
- Delete: `src/components/TrackpadTab.jsx`, `lib/trackpad-gestures.js`, `tests/trackpad-gestures.test.js`, `native/nova-bar.swift`, `native/nova-bar-bridge.h`, `native/nova-wallpaper.swift`, `native/nova-handler.swift`, `native/nova-bar`, `native/nova-handler`, `native/nova-wallpaper`

**Step 1:** Update `src/App.jsx` to remove Trackpad tab, Touch Bar toggle, Pock/Tendedero.app warnings, macOS Accessibility banner, and update system action labels to Windows equivalents (`Win+Tab`, `Win+D`, `Win+S`, `Win+Shift+S`, System Tray).
**Step 2:** Update `src/components/MonitorPopover.jsx` to remove `openMacSai` click handler and macOS-specific labels.
**Step 3:** Remove unused macOS-only files from the `windows` branch.
**Step 4:** Run `npm.cmd run build` and `npm.cmd test` to verify zero build or test errors.
**Step 5:** Commit.

---

### Task 6: Windows Packaging Config & End-to-End Smoke Test (`package.json`)

**Files:**
- Modify: `package.json`

**Step 1:** Update `package.json` scripts (`build:native` removed or no-op, `dist` uses `electron-builder --win`) and `build` config (`win` target `nsis`/`portable`, `extraResources` includes `native/nova-handler.ps1`).
**Step 2:** Run `npm.cmd test`, `npm.cmd run build`, and launch Electron briefly to verify System Tray, `nova-handler.ps1`, and metrics polling work under Panda.
**Step 3:** Commit.
