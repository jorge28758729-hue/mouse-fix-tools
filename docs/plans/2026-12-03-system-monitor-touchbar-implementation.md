# System Monitor & Native Touch Bar Replacement Implementation Plan

> **For Antigravity:** REQUIRED SUB-SKILL: Load executing-plans to implement this plan task-by-task.

**Goal:** Add a modern Glass/Neon Menu Bar system monitor (Network Up/Down, CPU, RAM) with an interactive process-killer popover, plus a native Apple Silicon Swift Touch Bar Dock + monitor replacement for Pock inside MOUSE FIX.

**Architecture:** `native/nova-handler.swift` remains untouched for mouse/Copilot events. A new Swift `arm64` helper (`native/nova-bar.swift` + `native/nova-bar-bridge.h`) handles `NSStatusBar`, `DFRFoundation` Touch Bar, and 1-second C/Mach telemetry, communicating with Electron (`main.js`) via JSON over `stdin`/`stdout`. Electron renders a frameless React glassmorphic popover (`src/components/MonitorPopover.jsx`) powered by `lib/process-manager.js`.

**Tech Stack:** Swift 6 / AppKit / CoreGraphics / Mach / DFRFoundation, Node.js (`node:test`), Electron 41, React 19, Tailwind CSS v4, Framer Motion.

---

### Task 1: Safe Process Manager (`lib/process-manager.js`) with TDD
**Files:**
- Create: `tests/process-manager.test.js`
- Create: `lib/process-manager.js`

**Verification:**
- Run `node --test tests/process-manager.test.js` (fail first, then pass after implementation).
- Covers `parsePsOutput`, `isProtectedProcess`, `killProcessSafe` validation/protection + live `sleep` termination, and byte/speed formatting.

---

### Task 2: Native Swift `arm64` Helper (`native/nova-bar-bridge.h`, `native/nova-bar.swift`)
**Files:**
- Create: `native/nova-bar-bridge.h`
- Create: `native/nova-bar.swift`
- Output: `native/nova-bar`

**Verification:**
- Compile with `swiftc -O -import-objc-header native/nova-bar-bridge.h -F "$(xcrun --show-sdk-path)/System/Library/PrivateFrameworks" -framework AppKit -framework Foundation -framework CoreGraphics -framework DFRFoundation native/nova-bar.swift -o native/nova-bar`
- Verify `file native/nova-bar` outputs `arm64`.
- Smoke test `--menu-bar=false --touch-bar=false` JSON output (`ready` + `metrics`) and clean `{"cmd":"quit"}` exit `0`.

---

### Task 3: Electron Main & Preload Integration (`main.js`, `preload.js`)
**Files:**
- Modify: `main.js`
- Modify: `preload.js`

**Verification:**
- Spawns/monitors `nova-bar`, buffers JSON lines, manages `popoverWindow` (`#/popover`), handles IPC for `get-processes`, `kill-process`, `get-system-metrics`, `set-bar-settings`, `check-pock-status`, `quit-pock`, `hide-popover`, and updates Tray menu.

---

### Task 4: Glassmorphic Popover & Dashboard Controls (`src/`)
**Files:**
- Create: `src/components/MonitorPopover.jsx`
- Modify: `src/main.jsx`
- Modify: `src/index.css`
- Modify: `src/App.jsx`

**Verification:**
- `npm run build` succeeds.
- `npx eslint src/` reports 0 errors and 0 warnings.

---

### Task 5: Packaging & Final Verification (`package.json`)
**Files:**
- Modify: `package.json`

**Verification:**
- `npm test` passes.
- `npm run build:native` passes.
- `npm run build` passes.
- `npx eslint src/` passes.
