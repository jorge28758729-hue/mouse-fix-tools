# Video Wallpaper (`nova-wallpaper`) Implementation Plan

> **For Antigravity:** REQUIRED SUB-SKILL: Load executing-plans to implement this plan task-by-task.

**Goal:** Add a macOS desktop video wallpaper feature to MOUSE FIX with local video selection, a curated downloadable catalog, hardware-accelerated playback via a native Swift helper, and smart pause on fullscreen/low battery.

**Architecture:** A dedicated Swift binary (`native/nova-wallpaper.swift`) creates borderless `NSWindow` instances at `CGWindowLevelForKey(.desktopWindow)` with `AVQueuePlayer` + `AVPlayerLooper` (muted) and monitors fullscreen apps and battery state. Electron (`main.js` + `lib/wallpaper-catalog.js`) manages persistence, catalog downloads to `userData/wallpapers/`, and helper lifecycle, while a new **Fondo** tab in React (`src/components/WallpaperTab.jsx` + `src/App.jsx`) provides the UI.

**Tech Stack:** Swift (`AppKit`, `AVFoundation`, `CoreGraphics`, `IOKit`), Electron (`main.js`, `preload.js`, `dialog`, `ipcMain`), Node.js (`https`, `fs`, `node:test`), React + Tailwind CSS v4 + `lucide-react`.

---

### Task 1: Native Swift Wallpaper Helper (`native/nova-wallpaper.swift`) & Build Config

**Files:**
- Create: `native/nova-wallpaper.swift`
- Modify: `package.json:13,33-42`

**Step 1: Create `native/nova-wallpaper.swift`**
Implement:
- `NSApplication` in `.prohibited` activation policy (no Dock icon, no menu bar).
- `DesktopWindowController` managing one `NSWindow` per `NSScreen` at `Int(CGWindowLevelForKey(.desktopWindow))`, `ignoresMouseEvents = true`, `collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]`, `isOpaque = true`, `backgroundColor = .black`.
- `AVQueuePlayer` + `AVPlayerLooper` + `AVPlayerLayer` (`isMuted = true`, `preventsDisplaySleepDuringVideoPlayback = false`).
- `videoGravity` mapping: `"fill"` -> `.resizeAspectFill`, `"fit"` -> `.resizeAspect`, `"stretch"` -> `.resize`.
- `stdin` background reader thread parsing JSON lines:
  - `{"cmd":"set_video","path":"...","gravity":"fill|fit|stretch","smartPause":true|false}`
  - `{"cmd":"pause"}`
  - `{"cmd":"resume"}`
  - `{"cmd":"stop"}`
  - `{"cmd":"quit"}`
- Smart pause timer (every 2.5s when `smartPause == true` and not manually paused):
  - Check battery via `IOPSGetPowerSourceDescription` + `ProcessInfo.processInfo.isLowPowerModeEnabled` (pause if on battery and `<= 20%`, or low power mode).
  - Check fullscreen via `CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)` for normal-layer windows (`kCGWindowLayer == 0`) covering >= 98% of any screen's bounds (excluding own PID and Dock/WindowServer).
- Emit JSON status lines to `stdout`: `{"type":"status","status":"playing|paused|stopped|error","reason":"ok|fullscreen_app|low_battery|manual|file_error","message":"..."}`.

**Step 2: Update `package.json`**
- Update `scripts.build:native` to also compile `native/nova-wallpaper.swift` -> `native/nova-wallpaper` with `-framework AppKit -framework AVFoundation -framework CoreGraphics -framework IOKit -framework Foundation`.
- Add `{ "from": "native/nova-wallpaper", "to": "nova-wallpaper" }` to `build.extraResources`.

**Step 3: Compile and verify**
Run: `npm run build:native`
Expected: Command exits with code 0 and creates `native/nova-wallpaper`.

**Step 4: Commit**
```bash
git add native/nova-wallpaper.swift package.json
git commit -m "feat: add native Swift nova-wallpaper helper"
```

---

### Task 2: Wallpaper Catalog & Download Manager (`lib/wallpaper-catalog.js`)

**Files:**
- Create: `lib/wallpaper-catalog.js`
- Test: `tests/wallpaper-catalog.test.js`

**Step 1: Write failing tests in `tests/wallpaper-catalog.test.js`**
Test:
- `getCatalogWithStatus(wallpapersDir)` marks items as `downloaded: true` when `<id>.mp4` exists and is non-empty, `false` otherwise.
- `isValidVideoFile(filePath)` accepts `.mp4`, `.mov`, `.m4v` (case-insensitive) and rejects `.txt`, `.jpg`, empty strings.
- `sanitizeWallpaperConfig(raw)` normalizes `enabled`, `videoPath`, `gravity` (`fill|fit|stretch`), `smartPause`, `activeCatalogId`.
- `downloadCatalogItem(id, destDir, options)` downloads via a mocked/local HTTP server, writes atomically via `.tmp` -> `.mp4`, reports progress callbacks, and cleans up `.tmp` on HTTP error.
- `deleteCatalogItem(id, destDir)` removes `<id>.mp4` if present and returns `{ deleted: true }`.

**Step 2: Run tests to verify they fail**
Run: `node --test tests/wallpaper-catalog.test.js`
Expected: FAIL (`Cannot find module '../lib/wallpaper-catalog'`).

**Step 3: Implement `lib/wallpaper-catalog.js`**
- Curated `WALLPAPER_CATALOG` array (6–8 verified, working, royalty-free direct `.mp4` loop URLs with `id`, `title`, `category`, `duration`, `accent`, `url`).
- `isValidVideoFile`, `sanitizeWallpaperConfig`, `getCatalogWithStatus`, `downloadCatalogItem` (with redirect following up to 5 hops, timeout, progress callback, `.tmp` cleanup on error), `deleteCatalogItem`.

**Step 4: Run tests to verify they pass**
Run: `node --test tests/wallpaper-catalog.test.js`
Expected: PASS (all tests passing).

**Step 5: Commit**
```bash
git add lib/wallpaper-catalog.js tests/wallpaper-catalog.test.js
git commit -m "feat: add wallpaper catalog and download manager with tests"
```

---

### Task 3: Electron Main Process & Preload Integration (`main.js`, `preload.js`)

**Files:**
- Modify: `main.js`
- Modify: `preload.js`

**Step 1: Add wallpaper helper lifecycle & config defaults in `main.js`**
- Import `lib/wallpaper-catalog.js` helpers.
- Add `wallpaper` default config in `loadConfig()`.
- Add `startWallpaperHelper()`, `sendWallpaperCommand()`, `stopWallpaperHelper()` mirroring `startBarHelper()` / `before-quit` cleanup.
- Auto-start wallpaper on `app.whenReady()` if `config.wallpaper.enabled && config.wallpaper.videoPath && fs.existsSync(config.wallpaper.videoPath)`.
- Add IPC handlers:
  - `get-wallpaper-state`
  - `select-local-wallpaper` (uses `dialog.showOpenDialog` filtered to `mp4`, `mov`, `m4v`)
  - `set-wallpaper-config`
  - `get-wallpaper-catalog`
  - `download-catalog-wallpaper` (streams progress via `mainWindow.webContents.send('wallpaper-download-progress', ...)`)
  - `delete-catalog-wallpaper`

**Step 2: Expose wallpaper IPC in `preload.js`**
- Add `getWallpaperState`, `selectLocalWallpaper`, `setWallpaperConfig`, `getWallpaperCatalog`, `downloadCatalogWallpaper`, `deleteCatalogWallpaper`, `onWallpaperStatus`, `onWallpaperDownloadProgress`.

**Step 3: Verify syntax & existing tests**
Run: `npm test`
Expected: All unit tests pass.

**Step 4: Commit**
```bash
git add main.js preload.js
git commit -m "feat: integrate nova-wallpaper lifecycle and IPC in Electron"
```

---

### Task 4: Wallpaper Tab UI (`src/components/WallpaperTab.jsx` & `src/App.jsx`)

**Files:**
- Create: `src/components/WallpaperTab.jsx`
- Modify: `src/App.jsx`

**Step 1: Create `src/components/WallpaperTab.jsx`**
- Master toggle (Activar / Desactivar fondo de video) + live status pill (`Reproduciendo`, `Pausado por pantalla completa`, `Pausado por batería baja`, `Detenido`, `Error`).
- Active video card + **"Elegir video de tu Mac..."** button (`.mp4`, `.mov`, `.m4v`).
- Display mode selector (`Llenar`, `Ajustar`, `Estirar`) + **Pausa inteligente** toggle.
- Curated **Catálogo de Videos** grid:
  - Shows title, category, duration, visual gradient card.
  - Actions: **Descargar y usar** (with live `%` progress bar), **Usar** (if already downloaded), **En uso** badge, and **Eliminar** trash button for cached downloads.

**Step 2: Add tab switcher in `src/App.jsx`**
- Add `activeSection` state (`'mouse' | 'wallpaper'`).
- Render a compact segmented tab bar (`Mouse & Barra` | `Fondo de Video`) in the header/top area.
- Render `<WallpaperTab />` when `activeSection === 'wallpaper'`.

**Step 3: Build & lint**
Run: `npm run build && npm run lint`
Expected: Vite build succeeds; check for any lint issues in our new/modified files.

**Step 4: Commit**
```bash
git add src/components/WallpaperTab.jsx src/App.jsx
git commit -m "feat: add video wallpaper tab and catalog UI"
```

---

### Task 5: End-to-End Verification

**Files:**
- Verify all modified/created files.

**Step 1: Run full verification suite**
Run: `npm test && npm run build:native && npm run build`
Expected: All tests pass, `native/nova-wallpaper` compiles cleanly, `dist/` builds cleanly.

**Step 2: Verify catalog URLs are reachable**
Run a quick check on the catalog URLs in `lib/wallpaper-catalog.js` to confirm HTTP 200 / valid `video/mp4` content-type.
