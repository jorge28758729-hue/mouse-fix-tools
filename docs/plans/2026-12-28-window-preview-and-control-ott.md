# Window Preview & Control_OTT (TV) + Alarm Dismissal Implementation Plan

> **For Antigravity:** REQUIRED SUB-SKILL: Load executing-plans to implement this plan task-by-task.

**Goal:** Add Windows taskbar-style hover window previews for open apps on the floating bar, and add a `Control_OTT` (`https://10.100.22.124:8080/api/channels`) TV alarm button with red alert + sound, a "FALLAS ACTIVAS" popover view, and temporary per-incident alarm dismissal for both Zabbix and Control_OTT.

**Architecture:**
1. **Window Preview:** `FloatingTopBar.jsx` sends `bar-show-window-preview` after a ~200ms hover delay on open window buttons; `main.js` captures the matching window thumbnail via `desktopCapturer` (matching `window:<hwnd>:0` or title fallback) and displays `preview.html` in a non-focusable, click-through `BrowserWindow`.
2. **Control_OTT Service + Dismissal:** `lib/control-ott-service.js` polls `GET /api/channels` (self-signed HTTPS allowed, no auth), extracts active failures (`status` not in `OK`/`PENDING`/`CHECKING`/`ENFOCANDO`), and supports `dismissProblem(incidentKey)` and `restoreDismissed()` with automatic cleanup when an incident resolves. `lib/zabbix-service.js` gets symmetrical `dismissProblem(eventid)` and `restoreDismissed()`.
3. **UI + Sound:** `FloatingTopBar.jsx` renders the `TV` button next to `ZBX` (red pulsing when `hasAlert`), plays a Web Audio API alert tone when new visible failures appear, and `MonitorPopover.jsx` adds the `tv` tab ("FALLAS ACTIVAS") plus per-alarm "Quitar" and "Restaurar ocultas" controls in both `zabbix` and `tv` tabs. `FloatingBarTab.jsx` adds Control_OTT settings.

**Tech Stack:** Electron 41, React 19, Tailwind CSS, Lucide Icons, Node.js `https` / `node:test`.

---

### Task 1: Add temporary per-incident alarm dismissal to `lib/zabbix-service.js`

**Files:**
- Modify: `lib/zabbix-service.js:289-466`
- Test: `tests/zabbix-service.test.js`

**Step 1: Read `tests/zabbix-service.test.js` to follow its exact mock/test style, then write failing tests for `dismissProblem` and `restoreDismissed`**

Add tests verifying:
- `dismissProblem(eventid)` hides that problem from `problems`, decrements `totalProblems`/`criticalCount`, updates `hasAlert`, and increments `dismissedCount`.
- `restoreDismissed()` restores all hidden active problems.
- When a dismissed problem disappears from Zabbix on a subsequent `refresh()` (resolved) and later returns with the same `eventid`, it is no longer dismissed.

**Step 2: Run test to verify it fails**

Run: `node --test tests/zabbix-service.test.js`
Expected: FAIL (`dismissProblem is not a function`).

**Step 3: Implement dismissal tracking in `lib/zabbix-service.js`**

- Add `const dismissedEventIds = new Set();` and `let rawProblems = [];` inside `createZabbixService`.
- Add `recomputeVisibleProblems()` helper that prunes `dismissedEventIds` not present in `rawProblems`, computes `visible = rawProblems.filter(p => !dismissedEventIds.has(String(p.eventid)))`, updates `state.problems`, `state.totalProblems`, `state.criticalCount`, `state.hasAlert`, and `state.dismissedCount = rawProblems.length - visible.length`.
- Add `dismissProblem(eventid)` and `restoreDismissed()` methods that call `recomputeVisibleProblems()` and `emitUpdate()`, returning `getState()`.
- Include `dismissedCount` in `getState()`.

**Step 4: Run tests to verify pass**

Run: `node --test tests/zabbix-service.test.js`
Expected: PASS.

**Step 5: Commit**

```bash
git add lib/zabbix-service.js tests/zabbix-service.test.js
git commit -m "feat(zabbix): support temporary per-incident alarm dismissal"
```

---

### Task 2: Create `lib/control-ott-service.js` with unit tests

**Files:**
- Create: `lib/control-ott-service.js`
- Create: `tests/control-ott-service.test.js`

**Step 1: Write failing tests in `tests/control-ott-service.test.js`**

Test:
- `normalizeControlOttUrl('https://10.100.22.124:8080/')` → `'https://10.100.22.124:8080/api/channels'`.
- `extractActiveFailures(channels)` filters out `OK`, `PENDING`, `CHECKING`, `ENFOCANDO` and returns structured failure objects `{ incidentKey, name, status, lastCheck, url, profiles }`.
- `createControlOttService` with injected fetcher:
  - Updates `totalProblems`, `hasAlert`, `failures`, `totalChannels`.
  - `dismissProblem(incidentKey)` hides that failure, updates `hasAlert` and `dismissedCount`.
  - Auto-clears dismissed key when channel returns to `OK` on next refresh, and re-alerts if it fails again later.
  - `restoreDismissed()` restores all hidden failures.

**Step 2: Run test to verify it fails**

Run: `node --test tests/control-ott-service.test.js`
Expected: FAIL (`Cannot find module '../lib/control-ott-service'`).

**Step 3: Implement `lib/control-ott-service.js`**

- Export `normalizeControlOttUrl`, `extractActiveFailures`, `createControlOttService`.
- Default config: `enabled: true`, `url: 'https://10.100.22.124:8080'`, `allowInsecureTls: true`, `pollIntervalSec: 15`, `soundEnabled: true`.
- Uses Node `http`/`https` with `rejectUnauthorized: !allowInsecureTls` and 8s timeout.
- Supports `configure`, `refresh`, `testConnection`, `startPolling`, `stopPolling`, `getState`, `dismissProblem`, `restoreDismissed`.

**Step 4: Run test to verify it passes**

Run: `node --test tests/control-ott-service.test.js`
Expected: PASS.

**Step 5: Commit**

```bash
git add lib/control-ott-service.js tests/control-ott-service.test.js
git commit -m "feat(control-ott): add Control_OTT polling and alarm dismissal service"
```

---

### Task 3: Wire `preview.html`, window preview IPC, Control_OTT & Zabbix dismissal IPC in `main.js`, `preload.js`, and `package.json`

**Files:**
- Create: `preview.html`
- Modify: `package.json` (`build.files`)
- Modify: `preload.js`
- Modify: `main.js`

**Step 1: Create `preview.html`**

- Lightweight Liquid Glass card (`320x230`) displaying header (app icon, process name, window title) + `<img>` thumbnail or clean "Ventana minimizada / sin vista previa" fallback.
- Listens to `window.electronAPI?.onPreviewData` or URL query/IPC `preview-data` sent via `webContents.send('preview-data', data)` (plus `preload` or direct query? Note: `previewWindow` has `contextIsolation: true`, so either pass `preload: path.join(__dirname, 'preload.js')` or use `executeJavaScript` / `loadFile` with query for metadata and `webContents.send` via `preload.js`). Using `preload.js` with `onPreviewData` is cleanest and avoids URL length limits for base64 PNG thumbnails!

**Step 2: Update `preload.js`**

- Add:
  - `showWindowPreview: (payload) => ipcRenderer.send('bar-show-window-preview', payload)`
  - `hideWindowPreview: () => ipcRenderer.send('bar-hide-window-preview')`
  - `onPreviewData: (cb) => { ... }`
  - `dismissZabbixProblem: (eventid) => ipcRenderer.invoke('zabbix-dismiss', eventid)`
  - `restoreZabbixProblems: () => ipcRenderer.invoke('zabbix-restore')`
  - `getControlOttState`, `getControlOttConfig`, `saveControlOttConfig`, `testControlOttConnection`, `refreshControlOtt`, `dismissControlOttProblem`, `restoreControlOttProblems`, `onControlOttUpdate`, `openExternalUrl` (if not already present — check if `openExternal` exists).

**Step 3: Update `main.js`**

- Add `previewWindow` lifecycle + `bar-show-window-preview` / `bar-hide-window-preview` handlers using `desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 320, height: 200 } })`. Match `source.id` against `hwnd` (`window:${hwnd}:` or numeric match) with title fallback. Position above/below/beside the floating bar within display `workArea`.
- Instantiate `controlOttService = createControlOttService({ onUpdate })` broadcasting `control-ott-update` to `popoverWindow` and `floatingBarWindow`.
- Initialize `controlOttService` in `app.whenReady()` (defaulting to `{ enabled: true, url: 'https://10.100.22.124:8080', allowInsecureTls: true, pollIntervalSec: 15, soundEnabled: true }` when not yet saved in config).
- Register IPC handlers for `zabbix-dismiss`, `zabbix-restore`, and all `control-ott-*` channels.
- Stop `controlOttService` on `will-quit`.

**Step 4: Update `package.json`**

- Add `"preview.html"` to `build.files`.

**Step 5: Run full test suite and lint**

Run: `npm test`
Expected: All existing + new tests PASS.

**Step 6: Commit**

```bash
git add preview.html preload.js main.js package.json
git commit -m "feat(electron): wire window preview IPC and Control_OTT service"
```

---

### Task 4: Floating Bar Hover Preview, TV Button & Alarm Sound in `src/components/FloatingTopBar.jsx`

**Files:**
- Modify: `src/components/FloatingTopBar.jsx`

**Step 1: Add window preview hover logic**

- Keep a `previewTimerRef` so hovering an open window button triggers `showWindowPreview` after 200ms (and cancels `hideBarTooltip`).
- On `onMouseLeave`, `onClick`, or `onContextMenu`, clear `previewTimerRef` and call `hideWindowPreview()`.

**Step 2: Add `controlOttState` subscription and Web Audio API alert sound**

- Subscribe to `getControlOttState()` and `onControlOttUpdate()`.
- Track previous visible `incidentKey` set in a `useRef`. When `controlOttState` updates with at least one **new** `incidentKey` (not present in the previous set) and `soundEnabled !== false`, play a clean double-tone alert via `AudioContext` (880Hz → 660Hz, ~0.18s each, gentle gain).

**Step 3: Add `TV` button next to `ZBX`**

- Render when `controlOttState?.enabled !== false`.
- Use `Tv` icon from `lucide-react`.
- Red pulsing style (`bg-rose-500/30 border-rose-400/80 text-rose-100 animate-pulse`) when `controlOttState?.hasAlert`, amber on `lastError`, emerald/neutral when OK.
- Label: `controlOttState?.hasAlert ? \`TV ${controlOttState.totalProblems}\` : 'TV'`.
- On click: `window.electronAPI?.openMonitorPopover?.('tv')`.

**Step 4: Build check**

Run: `npm run build`
Expected: Vite build succeeds with 0 errors.

**Step 5: Commit**

```bash
git add src/components/FloatingTopBar.jsx
git commit -m "feat(bar): add window hover preview, TV alarm button, and alert sound"
```

---

### Task 5: `MonitorPopover.jsx` (TV Tab + Dismiss/Restore Alarms) & `FloatingBarTab.jsx` (Control_OTT Config)

**Files:**
- Modify: `src/components/MonitorPopover.jsx`
- Modify: `src/components/FloatingBarTab.jsx`

**Step 1: Update `MonitorPopover.jsx`**

- Subscribe to `getControlOttState()` and `onControlOttUpdate()`.
- Add `'tv'` tab button (`Tv` icon + `TV` + red dot when `controlOttState?.hasAlert`).
- In `'zabbix'` tab:
  - Add `Restaurar ocultas (N)` button in header when `zabbixState?.dismissedCount > 0`.
  - Add `Quitar` (`X`) button on each problem card calling `dismissZabbixProblem(p.eventid)`.
- Add `'tv'` tab view:
  - Header showing `Control_OTT — Fallas Activas`, status (`N Falla(s) activa(s)` / `Todo operativo` / `Error`), refresh button, `Restaurar ocultas (N)` button when `dismissedCount > 0`, and button to open `controlOttState.url` in browser.
  - List of `controlOttState.failures` showing channel name, status badge (`PANTALLA_NEGRA`, `SIN_AUDIO`, `SIN_BITRATE`, etc.), `lastCheck` time, and `Quitar` (`X`) button calling `dismissControlOttProblem(f.incidentKey)`.

**Step 2: Update `FloatingBarTab.jsx`**

- Add `Control_OTT (TV)` settings card below Zabbix: toggle enabled, URL (`https://10.100.22.124:8080`), poll interval (s), sound alert toggle, allow self-signed HTTPS toggle, Test & Save buttons.

**Step 3: Run tests, lint, and build**

Run: `npm test; npm run build`
Expected: All tests pass and Vite build succeeds.

**Step 4: Commit**

```bash
git add src/components/MonitorPopover.jsx src/components/FloatingBarTab.jsx
git commit -m "feat(ui): add Control_OTT TV popover tab, settings, and alarm dismissal"
```
