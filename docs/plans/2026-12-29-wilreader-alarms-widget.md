# WilReader Alarms Widget Implementation Plan

> **For Antigravity:** REQUIRED SUB-SKILL: Load executing-plans to implement this plan task-by-task.

**Goal:** Integrate real-time alarm monitoring from the WilReader server (`http://172.20.2.23:5000`, `/var/www/html/control/app.py`) into MOUSE FIX as a customizable Dashboard widget (compact + fullscreen views), with desktop/sound alerts and local + server-side alarm omission.

**Architecture:** A new `lib/wilreader-service.js` authenticates with WilReader's Flask-Login session (`POST /login`), polls `/api/streams`, `/api/streams_status`, `/api/settings/alarm_globals`, and `/api/alarms/history`, evaluates the exact same alarm rules as WilReader (`no_bitrate`, `cc_errors`, `BLACK_SCREEN`, `CONGELADO`, `SILENT`, `TIMEOUT`), and supports temporary local dismiss/restore plus optional server-side `POST /api/stream/<id>/toggle_alarms`. `main.js` & `preload.js` wire IPC + live `wilreader-update` broadcasts + optional sound/notification alerts, and `src/components/dashboard/widgets/WilreaderWidget.jsx` renders the compact card and fullscreen view.

**Tech Stack:** Electron 41, Node `http`/`https`, `node:test`, React 19, Tailwind CSS v4, Lucide React.

---

## Verified WilReader Server Details (`172.20.2.23:5000`)

- **App location on server:** `/var/www/html/control/app.py` (Flask + Flask-Login + SQLite `history.db`)
- **Authentication:** `POST /login` (`application/x-www-form-urlencoded`, fields `username`, `password`) -> sets Flask session cookie (`Set-Cookie: session=...; remember_token=...`). Protected endpoints return `302 -> /login` when unauthenticated; the service automatically re-authenticates once on `302`/`401`.
- **Endpoints:**
  - `GET /api/streams` — stream list (`id`, `name`, `status`, `alarms_enabled`, `alarm_triggers`, `provider_id`, `ird_ip`, `ird_comment`, `comment`, `favorite`).
  - `GET /api/streams_status` — map `{ [stream_id]: { bitrate, cc_errors, cc_errors_delta, video_health, audio_health } }`.
  - `GET /api/settings/alarm_globals` — returns `{ global_cc_threshold }` (default `10`).
  - `GET /api/alarms/history?period=hour|today|yesterday` — returns `alarms_log` rows enriched with `stream_name`, `ird_ip`, `comment` (`timestamp_start`, `timestamp_end`, `reason`).
  - `POST /api/stream/<stream_id>/toggle_alarms` — toggles `alarms_enabled` on WilReader server.
- **Exact Alarm Conditions (mirroring `app.py` lines 1270–1320):**
  - Ignored if `stream.status === 'paused'` or `stream.alarms_enabled === false`.
  - `no_bitrate`: `bitrate === 0` -> `"Sin Bitrate"` (critical)
  - `cc_errors`: `cc_errors_delta > ccThreshold` -> `"Errores de Continuidad (N)"` (warning/high)
  - `black_screen`: `video_health === 'BLACK_SCREEN'` -> `"Video: PANTALLA NEGRA"` (critical)
  - `frozen_video`: `video_health === 'CONGELADO'` -> `"Video: CONGELADO"` (high)
  - `video_health === 'TIMEOUT'` (only when `bitrate === 0`) or other non-`OK`/`UNKNOWN`/`PAUSED` -> `"Video: ..."`
  - `silent_audio`: `audio_health === 'SILENT'` -> `"Audio: SILENCIOSO"` (medium)
  - `audio_health === 'TIMEOUT'` (only when `bitrate === 0`) or other non-`OK`/`NO_PID`/`UNKNOWN`/`PAUSED` -> `"Audio: ..."`

---

### Task 1: WilReader Service & Alarm Evaluator (`lib/wilreader-service.js`)

**Files:**
- Create: `lib/wilreader-service.js`
- Test: `tests/wilreader-service.test.js`

**Step 1: Write the failing unit tests**

Create `tests/wilreader-service.test.js` covering:
1. `normalizeWilreaderUrl` normalizes `172.20.2.23:5000`, `http://172.20.2.23:5000/`, etc.
2. `evaluateWilreaderAlarms(streams, statusesMap, ccThreshold)` detects:
   - `Sin Bitrate` (`bitrate === 0`)
   - `Errores de Continuidad (N)` (`cc_errors_delta > ccThreshold`)
   - `Video: PANTALLA NEGRA` (`video_health === 'BLACK_SCREEN'`)
   - `Video: CONGELADO` (`video_health === 'CONGELADO'`)
   - `Audio: SILENCIOSO` (`audio_health === 'SILENT'`)
   - Skips paused streams (`status === 'paused'`) and streams with `alarms_enabled === false` or disabled triggers.
3. `createWilreaderService`:
   - Authenticates via mock HTTP `POST /login` (cookie jar), fetches `/api/streams`, `/api/streams_status`, `/api/alarms/history`, and re-authenticates automatically if a `302 -> /login` is returned.
   - Supports `dismissAlarm(alarmKey)` (temporarily hides alarm until resolved or restored), `restoreDismissed()`, and `toggleStreamAlarms(streamId)` (`POST /api/stream/<id>/toggle_alarms`).

**Step 2: Run test to verify it fails**

Run: `node --test tests/wilreader-service.test.js`
Expected: FAIL (`Cannot find module '../lib/wilreader-service'`).

**Step 3: Implement `lib/wilreader-service.js`**

- Default config: `{ enabled: true, url: 'http://172.20.2.23:5000', username: '', password: '', pollIntervalSec: 10, soundEnabled: true, notifyEnabled: true }`.
- Cookie-aware HTTP/HTTPS client with automatic login on `302 /login` or `401`.
- Computes `alarmKey = "${streamId}::${reasons.join('|')}"` and severity (`critical` for Sin Bitrate / Pantalla Negra, `high` for Congelado / CC Errors, `medium` for Silencioso).
- Exposes `{ configure, refresh, testConnection, startPolling, stopPolling, getState, dismissAlarm, restoreDismissed, fetchHistory, toggleStreamAlarms }`.

**Step 4: Run tests to verify they pass**

Run: `node --test tests/wilreader-service.test.js`
Expected: PASS (all tests passing).

**Step 5: Commit**

```bash
git add lib/wilreader-service.js tests/wilreader-service.test.js
git commit -m "feat(wilreader): add WilReader service with Flask login, alarm evaluation, and dismiss/restore"
```

---

### Task 2: Electron Main Process & Preload Integration (`main.js` & `preload.js`)

**Files:**
- Modify: `main.js`
- Modify: `preload.js`

**Step 1: Wire `wilreaderService` in `main.js`**

- Require `createWilreaderService` and `DEFAULT_WILREADER_URL` from `./lib/wilreader-service`.
- Store `wilreader` config in `config.json` (encrypting `password` with Electron `safeStorage` when available, matching `bolsa` / `gmail` pattern).
- On `wilreaderService` update:
  - Broadcast `wilreader-update` to `dashboardWindow`, `popoverWindow`, and `floatingBarWindow`.
  - If `notifyEnabled` and a brand-new `alarmKey` appears (not in previous active set and not dismissed), trigger an Electron desktop `Notification` (`WilReader: <streamName> — <reasons>`).
- Add IPC handlers:
  - `wilreader-get-state`
  - `wilreader-get-config` (returns config without exposing raw encrypted blob; masks or passes password for form)
  - `wilreader-save-config`
  - `wilreader-test-connection`
  - `wilreader-refresh`
  - `wilreader-dismiss` (`alarmKey`)
  - `wilreader-restore`
  - `wilreader-get-history` (`period`: `'hour' | 'today' | 'yesterday'`)
  - `wilreader-toggle-stream-alarms` (`streamId`)
- Cleanly `stopPolling()` on `before-quit`.

**Step 2: Expose APIs in `preload.js`**

Add under `window.electronAPI`:
- `getWilreaderState`, `getWilreaderConfig`, `saveWilreaderConfig`, `testWilreaderConnection`, `refreshWilreader`, `dismissWilreaderAlarm`, `restoreWilreaderAlarms`, `getWilreaderHistory`, `toggleWilreaderStreamAlarms`, `onWilreaderUpdate`.

**Step 3: Verify syntax & test suite**

Run: `node -c main.js; node -c preload.js; npm test`
Expected: 0 syntax errors, all tests pass.

**Step 4: Commit**

```bash
git add main.js preload.js
git commit -m "feat(wilreader): wire WilReader service, IPC handlers, notifications, and preload APIs"
```

---

### Task 3: Dashboard Widget (`WilreaderWidget.jsx`) & Registry

**Files:**
- Create: `src/components/dashboard/widgets/WilreaderWidget.jsx`
- Modify: `src/components/dashboard/widgets/index.js`
- Modify: `src/components/dashboard/widgetRegistry.js`
- Modify: `lib/dashboard-store.js` (optional: keep in catalog so user can enable via **+ Agregar** or **Widgets Dashboard**)

**Step 1: Register `wilreader` in `widgetRegistry.js` and `widgets/index.js`**

- `type: 'wilreader'`, `title: 'WilReader Alarmas'`, `description: 'Alarmas en vivo de señales TS: sin tráfico, pantalla negra, congelado, CC y audio.'`, `icon: Radio` (or `ShieldAlert`), `accentColor: '#f43f5e'`, `defaultColSpan: 4`, `defaultRowSpan: 2`, `allowMultiple: false`.

**Step 2: Build `WilreaderWidget.jsx` (Compact + Fullscreen)**

- **Compact view (`!isFullscreen`):**
  - Connection status dot + total monitored streams + active alarm count badge (red/amber/emerald).
  - Top 3–4 active alarms showing stream name, severity color, reason pills (`Sin Bitrate`, `PANTALLA NEGRA`, `CC (42)`, `CONGELADO`, `SILENCIOSO`), and a quick `×` **Omitir** button (`data-no-expand="true"`).
  - Plays subtle WebAudio alert tone when a new alarm arrives (if `soundEnabled`).
- **Fullscreen view (`isFullscreen`):**
  - Header with status summary (`Activas`, `Omitidas`, `Señales OK`), **Actualizar**, **Restaurar omitidas (N)**, **Abrir WilReader en navegador** (`http://172.20.2.23:5000`), and **Configuración** toggle.
  - Collapsible **Configuración** panel: URL (`http://172.20.2.23:5000`), Usuario WilReader, Contraseña WilReader, Intervalo (seg), toggles de Alerta Sonora / Notificación de escritorio, **Probar conexión** y **Guardar**.
  - Filter bar: search by stream name/IRD/comment + filter chips (`Todas`, `Sin Bitrate`, `Pantalla Negra`, `Continuidad (CC)`, `Congelado`, `Silencio`).
  - Tabs:
    1. **Alarmas Activas:** Full list with stream name, bitrate, CC delta, video/audio health badges, IRD IP/comment, **Omitir localmente** (`dismissWilreaderAlarm`), and **Silenciar en servidor** (`toggleWilreaderStreamAlarms`).
    2. **Historial (`Última hora` / `Hoy` / `Ayer`):** Loads `/api/alarms/history?period=...` showing start/end time, stream, and reason.

**Step 3: Build & verify**

Run: `npm run build; npm test`
Expected: Vite build succeeds cleanly; all unit tests pass.

**Step 4: Commit**

```bash
git add src/components/dashboard/widgets/WilreaderWidget.jsx src/components/dashboard/widgets/index.js src/components/dashboard/widgetRegistry.js
git commit -m "feat(wilreader): add WilReader Alarms dashboard widget (compact and fullscreen)"
```

---

### Task 4: Optional FloatingTopBar Alert Pill + Final Packaging

**Files:**
- Modify: `src/components/FloatingTopBar.jsx` (optional compact alert badge when WilReader has active alarms)

**Step 1: Add compact alert indicator (if desired)**

- Subscribe to `onWilreaderUpdate` in `FloatingTopBar.jsx` and show a small pulsing badge when `wilreaderState.hasAlert` is true, clicking opens the Dashboard.

**Step 2: Final Verification & Portable Build**

Run: `npm test; npm run build`
Expected: All tests pass and `dist/` builds cleanly.
(When user confirms, run `npx electron-builder --win portable`.)
