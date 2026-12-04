# System Monitor (Menu Bar + Process Killer) & Native Touch Bar Replacement — Design

**Date:** 2026-12-03
**App:** MOUSE FIX (`nova-mouse`)
**Target:** macOS (Apple Silicon `arm64`)

## 1. Overview & Architecture

Integrate a modern Glass/Neon system monitor (Network Up/Down, CPU, RAM) and a native Touch Bar Dock replacement (replacing **Pock**) directly into **MOUSE FIX**, without disturbing the existing mouse/keyboard/Copilot event engine (`native/nova-handler.swift`).

- **Process Isolation**:
  - `native/nova-handler` stays untouched for low-latency `CGEventTap` mouse/keyboard/Copilot interception.
  - `native/nova-bar` (new Swift `arm64` `.accessory` helper) handles:
    1. **Menu Bar (`NSStatusBar`)**: 3 clickable Retina `NSStatusItem`s (`↓/↑ Network`, `CPU %`, `RAM %`) with tabular numerals and dynamic load colors.
    2. **Touch Bar (`DFRFoundation`)**: Native `arm64` replacement for Pock showing pinned Dock apps (`com.apple.dock`), currently running non-pinned `.regular` apps with indicator dots, and 3 right-pinned monitor pills (`Net`, `CPU`, `RAM`).
    3. **Native C/Mach Telemetry**: 1-second sampler using `getifaddrs` (`AF_LINK` counters on `en*`) and `host_statistics64` (`HOST_CPU_LOAD_INFO`, `HOST_VM_INFO64`).
  - **Electron (`main.js`) + React (`src/components/MonitorPopover.jsx`)**:
    - Supervises `nova-bar` over newline-delimited JSON `stdin`/`stdout`.
    - Displays a borderless glassmorphic popover window anchored under the clicked Menu Bar module (or centered at the top when tapped on the Touch Bar).
    - Lists Top 25 processes by CPU or Memory (`lib/process-manager.js`) only while the popover is open, with safe `SIGTERM`/`SIGKILL` termination and protection for critical macOS and self PIDs.

## 2. Menu Bar & Touch Bar UX

- **Menu Bar Order (left-to-right)**: `[ ↓/↑ Red ] [ CPU % ] [ RAM % ]`
  - **Network**: 2 stacked lines (`↓` cyan `#22d3ee`, `↑` neon green `#34d399`).
  - **CPU**: dynamic color bar (`<50%` cyan/blue, `50-80%` amber, `>80%` rose).
  - **RAM**: dynamic color bar (`<65%` violet, `65-85%` amber, `>85%` rose).
- **Touch Bar Layout**:
  - **Scrollable Dock Area (left/flex)**: Pinned Dock icons in exact Dock order + vertical divider + open non-pinned apps. Running apps show a `4pt` indicator dot underneath (bright cyan when frontmost, soft white in background). Tap opens or activates/unhides the app.
  - **Pinned Monitors (right)**: Compact `Net`, `CPU`, and `RAM` tactile pills. Tapping any pill opens the same screen popover on that tab.

## 3. Popover, Safety & MOUSE FIX Integration

- **Popover (`#/popover`)**:
  - Tabs: **CPU**, **Memoria**, **Red**.
  - **CPU / Memoria**: Search filter + Top 25 processes with PID, `% CPU`, `RAM MB`, **Matar** (`SIGTERM`), and 2-step **Forzar** (`SIGKILL`).
  - **Red**: Live `↓`/`↑` cards, 60-second dual SVG sparkline, session totals, and active interface (`en0`).
- **Critical Process Protection**:
  - PIDs `<= 100`, critical system daemons (`kernel_task`, `launchd`, `WindowServer`, `loginwindow`, `TouchBarServer`, `ControlStrip`, `Dock`, `Finder`, etc.), and self PIDs (`MOUSE FIX`, `nova-handler`, `nova-bar`) are marked as protected and cannot be killed.
- **MOUSE FIX Controls & Pock Transition**:
  - Settings `showMenuBarMonitor` and `enableTouchBar` (default `true`) persisted in `button-config.json` and exposed in the main UI and Tray menu.
  - Detects if `Pock` is running when `enableTouchBar` is enabled and offers a 1-click **"Cerrar Pock y activar"** action.
