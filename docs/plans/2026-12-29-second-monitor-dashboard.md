# Second Monitor Dashboard Implementation Plan

> **For Antigravity:** REQUIRED SUB-SKILL: Load executing-plans to implement this plan task-by-task.

**Goal:** Build a frameless, resizable, multi-widget dashboard window (`#/dashboard`) for MOUSE FIX designed for a second monitor, with free-form grid resizing/reordering, multi-city Weather widgets, and click-to-expand fullscreen views for all 11 modules.

**Architecture:** A new React route `#/dashboard` in `src/main.jsx` backed by a dedicated `BrowserWindow` in `main.js` with geometry and layout persistence in `userData`. A new `lib/dashboard-store.js` manages layout/window persistence, `lib/weather-service.js` is extended with city search (`searchCities`) and per-city forecast (`getWeatherForCity`), and modular React components under `src/components/dashboard/` render the customizable 12-column grid, drag-to-reorder & corner-drag-to-resize cards, compact summaries, and fullscreen module views.

**Tech Stack:** Electron 41, React 19, Vite 8, Tailwind CSS v4, Framer Motion, Lucide React, Node `node:test`.

---

### Task 1: Dashboard Persistence Store (`lib/dashboard-store.js`)

**Files:**
- Create: `lib/dashboard-store.js`
- Test: `tests/dashboard-store.test.js`

**Step 1: Write the failing test**

Create `tests/dashboard-store.test.js`:
```javascript
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createDashboardStore, DEFAULT_WIDGETS } = require('../lib/dashboard-store');

test('dashboard-store returns default widgets and bounds when no file exists', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-dash-'));
  const store = createDashboardStore(path.join(tmpDir, 'dashboard.json'));
  const cfg = store.getConfig();
  assert.ok(Array.isArray(cfg.widgets));
  assert.equal(cfg.widgets.length, DEFAULT_WIDGETS.length);
  assert.equal(cfg.bounds, null);
});

test('dashboard-store saves and clamps widget colSpan/rowSpan and bounds', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-dash-'));
  const filePath = path.join(tmpDir, 'dashboard.json');
  const store = createDashboardStore(filePath);

  const saved = store.saveConfig({
    bounds: { x: 1920, y: 0, width: 1280, height: 800, isMaximized: true },
    widgets: [
      { id: 'weather-1', type: 'weather', colSpan: 99, rowSpan: 0, config: { city: 'Madrid' } },
      { id: 'ping-1', type: 'ping', colSpan: 1, rowSpan: 10 },
    ],
  });

  assert.equal(saved.widgets[0].colSpan, 12);
  assert.equal(saved.widgets[0].rowSpan, 1);
  assert.equal(saved.widgets[0].config.city, 'Madrid');
  assert.equal(saved.widgets[1].colSpan, 2);
  assert.equal(saved.widgets[1].rowSpan, 6);
  assert.equal(saved.bounds.x, 1920);
  assert.equal(saved.bounds.isMaximized, true);

  const reloaded = createDashboardStore(filePath).getConfig();
  assert.deepEqual(reloaded, saved);
});
```

**Step 2: Run test to verify it fails**

Run: `node --test tests/dashboard-store.test.js`
Expected: FAIL with `Cannot find module '../lib/dashboard-store'`

**Step 3: Write minimal implementation**

Create `lib/dashboard-store.js`:
```javascript
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_WIDGETS = [
  { id: 'system-1', type: 'system', colSpan: 4, rowSpan: 2, config: {} },
  { id: 'weather-1', type: 'weather', colSpan: 4, rowSpan: 2, config: {} },
  { id: 'clock-1', type: 'clock', colSpan: 4, rowSpan: 2, config: {} },
  { id: 'zabbix-1', type: 'zabbix', colSpan: 4, rowSpan: 2, config: {} },
  { id: 'ott-1', type: 'ott', colSpan: 4, rowSpan: 2, config: {} },
  { id: 'ping-1', type: 'ping', colSpan: 4, rowSpan: 2, config: {} },
  { id: 'gmail-1', type: 'gmail', colSpan: 4, rowSpan: 2, config: {} },
  { id: 'tendedero-1', type: 'tendedero', colSpan: 4, rowSpan: 2, config: {} },
  { id: 'bolsa-1', type: 'bolsa', colSpan: 4, rowSpan: 2, config: {} },
  { id: 'wifi-1', type: 'wifi', colSpan: 3, rowSpan: 1, config: {} },
  { id: 'remote-1', type: 'remote', colSpan: 3, rowSpan: 1, config: {} },
];

function clamp(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeWidgets(list) {
  if (!Array.isArray(list)) return DEFAULT_WIDGETS.map((w) => ({ ...w, config: { ...w.config } }));
  return list
    .filter((w) => w && typeof w.id === 'string' && typeof w.type === 'string')
    .map((w) => ({
      id: w.id,
      type: w.type,
      colSpan: clamp(w.colSpan, 2, 12, 4),
      rowSpan: clamp(w.rowSpan, 1, 6, 2),
      config: w.config && typeof w.config === 'object' ? { ...w.config } : {},
    }));
}

function sanitizeBounds(bounds) {
  if (!bounds || typeof bounds !== 'object') return null;
  const width = clamp(bounds.width, 640, 7680, 1200);
  const height = clamp(bounds.height, 480, 4320, 800);
  const x = Number.isFinite(Number(bounds.x)) ? Math.round(Number(bounds.x)) : 0;
  const y = Number.isFinite(Number(bounds.y)) ? Math.round(Number(bounds.y)) : 0;
  return { x, y, width, height, isMaximized: Boolean(bounds.isMaximized) };
}

function createDashboardStore(filePath) {
  let state = {
    bounds: null,
    widgets: sanitizeWidgets(null),
  };

  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      state = {
        bounds: sanitizeBounds(parsed.bounds),
        widgets: sanitizeWidgets(parsed.widgets),
      };
    }
  } catch {}

  function persist() {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
  }

  function getConfig() {
    return {
      bounds: state.bounds ? { ...state.bounds } : null,
      widgets: state.widgets.map((w) => ({ ...w, config: { ...w.config } })),
    };
  }

  function saveConfig(partial = {}) {
    state = {
      bounds: partial.bounds !== undefined ? sanitizeBounds(partial.bounds) : state.bounds,
      widgets: partial.widgets !== undefined ? sanitizeWidgets(partial.widgets) : state.widgets,
    };
    persist();
    return getConfig();
  }

  return { getConfig, saveConfig };
}

module.exports = { DEFAULT_WIDGETS, createDashboardStore };
```

**Step 4: Run test to verify it passes**

Run: `node --test tests/dashboard-store.test.js`
Expected: PASS (2 tests passing)

**Step 5: Commit**

```bash
git add lib/dashboard-store.js tests/dashboard-store.test.js
git commit -m "feat(dashboard): add dashboard layout and bounds persistence store"
```

---

### Task 2: Extend `lib/weather-service.js` with Multi-City Search & Forecast

**Files:**
- Modify: `lib/weather-service.js`
- Test: `tests/weather-service.test.js`

**Step 1: Write the failing test**

Add tests in `tests/weather-service.test.js` verifying `formatOpenMeteoResponse` preserves `timezone` and `utcOffsetSeconds`, and `searchCities` / `getWeatherForCity` exist on `createWeatherService()`:
```javascript
test('formatOpenMeteoResponse includes timezone and hourly entries for rest of day', () => {
  const sample = {
    timezone: 'America/Argentina/Buenos_Aires',
    utc_offset_seconds: -10800,
    current: { temperature_2m: 24.4, weather_code: 1, is_day: 1 },
    hourly: {
      time: ['2026-12-29T12:00', '2026-12-29T15:00'],
      temperature_2m: [25.1, 27.6],
      weather_code: [0, 2],
      precipitation_probability: [0, 15],
    },
    daily: {
      time: ['2026-12-29'],
      weather_code: [1],
      temperature_2m_max: [28.2],
      temperature_2m_min: [18.4],
      precipitation_probability_max: [15],
    },
  };
  const formatted = formatOpenMeteoResponse(sample, 'Buenos Aires');
  assert.equal(formatted.timezone, 'America/Argentina/Buenos_Aires');
  assert.equal(formatted.utcOffsetSeconds, -10800);
  assert.equal(formatted.daily[0].hourly.length, 2);
});
```

**Step 2: Run test to verify it fails**

Run: `node --test tests/weather-service.test.js`
Expected: FAIL (`formatted.timezone` is `undefined`)

**Step 3: Implement in `lib/weather-service.js`**

- In `formatOpenMeteoResponse(data, city)`: include `timezone: data?.timezone || null` and `utcOffsetSeconds: typeof data?.utc_offset_seconds === 'number' ? data.utc_offset_seconds : null`, plus `windSpeed: Math.round(Number(cur.wind_speed_10m ?? 0))` and `humidity: Math.round(Number(cur.relative_humidity_2m ?? 0))` when present.
- In `createWeatherService()`:
  - Add `cityCache = new Map()` keyed by `${lat.toFixed(2)},${lon.toFixed(2)}` (15-min TTL).
  - Add `getWeatherForCity({ lat, lon, name, force = false })`: if `lat`/`lon` are missing, delegate to `getWeather(force)`; otherwise fetch Open-Meteo with `&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day&hourly=temperature_2m,weather_code,precipitation_probability&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=10`.
  - Add `searchCities(query)`: queries `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=8&language=es&format=json` and returns normalized `{ id, name, country, admin1, lat, lon, timezone }[]`.

**Step 4: Run test to verify it passes**

Run: `node --test tests/weather-service.test.js`
Expected: PASS

**Step 5: Commit**

```bash
git add lib/weather-service.js tests/weather-service.test.js
git commit -m "feat(weather): add timezone metadata, city search, and per-city forecast"
```

---

### Task 3: Electron Dashboard Window & IPC (`main.js` & `preload.js`)

**Files:**
- Modify: `main.js`
- Modify: `preload.js`

**Step 1: Add `dashboardStore` and `dashboardWindow` lifecycle in `main.js`**

- Require `createDashboardStore` from `./lib/dashboard-store` and initialize `dashboardStore = createDashboardStore(path.join(app.getPath('userData'), 'dashboard-config.json'))`.
- Create `createDashboardWindow()`:
  - Uses saved `bounds` from `dashboardStore.getConfig()`, or defaults to `1200x800` centered on the secondary display (`screen.getAllDisplays().find(d => d.id !== screen.getPrimaryDisplay().id)`) if available.
  - Frameless `BrowserWindow` (`frame: false, backgroundColor: '#09090d', minWidth: 720, minHeight: 520, show: false`), loads `loadAppPage(dashboardWindow, '/dashboard')`.
  - Saves `bounds` on `move`, `resize`, `maximize`, `unmaximize` (debounced 300ms).
- Add IPC handlers:
  - `dashboard-open`, `dashboard-hide`, `dashboard-minimize`, `dashboard-toggle-maximize`, `dashboard-move-to-display` (moves/maximizes onto next display using `screen.getAllDisplays()`).
  - `dashboard-get-config`, `dashboard-save-config`.
  - `weather-search-cities` -> `weatherService.searchCities(query)`.
  - `weather-get-city` -> `weatherService.getWeatherForCity(payload)`.
- Forward live events (`metrics-update`, `ping-update`, `zabbix-update`, `control-ott-update`, `gmail-update`, `weather-update`, `tendedero-updated`, `bolsa-updated`, `reminders-update`, `countdown-update`) to `dashboardWindow` whenever it exists and `!dashboardWindow.isDestroyed()`.

**Step 2: Expose APIs in `preload.js`**

Add `openDashboard`, `hideDashboard`, `minimizeDashboard`, `toggleMaximizeDashboard`, `moveDashboardToOtherMonitor`, `getDashboardConfig`, `saveDashboardConfig`, `searchWeatherCities`, `getWeatherForCity`, and `onDashboardMaximized`.

**Step 3: Verify syntax and existing tests**

Run: `npm test`
Expected: All existing tests pass.

**Step 4: Commit**

```bash
git add main.js preload.js
git commit -m "feat(dashboard): add frameless second-monitor window and IPC handlers"
```

---

### Task 4: Dashboard Shell, Edit Mode, Drag-to-Reorder & Corner-Resize Grid

**Files:**
- Create: `src/components/dashboard/widgetRegistry.js`
- Create: `src/components/dashboard/DashboardWindow.jsx`
- Create: `src/components/dashboard/WidgetCard.jsx`
- Create: `src/components/dashboard/AddWidgetModal.jsx`
- Modify: `src/main.jsx` (route `#/dashboard` to `<DashboardWindow />`)

**Step 1: Define widget catalog in `src/components/dashboard/widgetRegistry.js`**

Register all 11 module types (`system`, `weather`, `clock`, `zabbix`, `ott`, `ping`, `gmail`, `tendedero`, `bolsa`, `wifi`, `remote`) with `id`, `title`, `icon`, `accentColor`, `defaultColSpan`, `defaultRowSpan`, and `allowMultiple` (`true` for `weather`, `false` for singleton modules).

**Step 2: Build `WidgetCard.jsx`**

- Renders `glass-card` with header (icon, title/subtitle, quick expand button) and body.
- Outside Edit Mode: clicking the card triggers `onExpand(widget)` (ignoring clicks on interactive controls inside the card via `e.stopPropagation()`).
- In Edit Mode:
  - Drag & drop reorder (`draggable`, `onDragStart`, `onDragOver`, `onDrop`).
  - Remove button (`✕`).
  - Bottom-right resize handle (`onMouseDown` -> tracks delta X/Y against grid cell dimensions, snaps `colSpan` 2–12 and `rowSpan` 1–6 in real time with a `colSpan × rowSpan` badge, persists on `mouseup`).

**Step 3: Build `DashboardWindow.jsx` & `AddWidgetModal.jsx`**

- Custom frameless titlebar (`-webkit-app-region: drag`) with non-drag buttons:
  - **Monitor 2** button (moves/maximizes to secondary display)
  - **+ Agregar** button (opens `AddWidgetModal`, allowing adding any missing module or adding another **Clima** widget)
  - **Editar Diseño** toggle button
  - **Minimizar / Maximizar / Cerrar** buttons
- 12-column CSS Grid (`grid-template-columns: repeat(12, minmax(0, 1fr))`, `grid-auto-rows: 130px`, `gap-3`).
- `AnimatePresence` transition between the Grid View and the Fullscreen Module View (with `← Volver al Dashboard` header + `Escape` key handler).

**Step 4: Wire `#/dashboard` in `src/main.jsx`**

**Step 5: Verify build**

Run: `npm run build`
Expected: Vite production build succeeds with 0 errors.

**Step 6: Commit**

```bash
git add src/main.jsx src/components/dashboard/
git commit -m "feat(dashboard): add customizable grid shell with drag-reorder and corner resize"
```

---

### Task 5: Compact & Fullscreen Module Views (All 11 Modules + Multi-City Weather)

**Files:**
- Create: `src/components/dashboard/widgets/WeatherWidget.jsx`
- Create: `src/components/dashboard/widgets/SystemWidget.jsx`
- Create: `src/components/dashboard/widgets/ZabbixWidget.jsx`
- Create: `src/components/dashboard/widgets/OttWidget.jsx`
- Create: `src/components/dashboard/widgets/PingWidget.jsx`
- Create: `src/components/dashboard/widgets/GmailWidget.jsx`
- Create: `src/components/dashboard/widgets/TendederoWidget.jsx`
- Create: `src/components/dashboard/widgets/BolsaWidget.jsx`
- Create: `src/components/dashboard/widgets/ClockWidgetCard.jsx`
- Create: `src/components/dashboard/widgets/WifiWidget.jsx`
- Create: `src/components/dashboard/widgets/RemoteWidget.jsx`
- Create: `src/components/dashboard/widgets/index.js`

**Step 1: Implement `WeatherWidget.jsx` (Compact + Fullscreen + City Picker)**

- **Compact:** Shows configured city name (or "Tu ubicación"), live local time for `timezone`, current temp, emoji, condition, min/max, and a gear/city button to open inline city search (`searchWeatherCities`).
- **Fullscreen:**
  - Live ticking clock (`Intl.DateTimeFormat` using the city's `timezone`) with seconds and full date.
  - Current weather hero card (temp, condition, humidity, wind, min/max).
  - **"Resto del día"** horizontal/grid hourly breakdown filtering today's `hourly` entries from the current local hour onward.
  - **Próximos días** 10-day forecast list.
  - City switcher in the fullscreen header.

**Step 2: Implement the remaining 10 widgets (Compact summary + Fullscreen complete controls)**

Each widget receives `{ widget, isFullscreen, onUpdateConfig }` and uses `window.electronAPI` + live IPC listeners:
- `SystemWidget`: CPU/RAM/Net gauges + Fullscreen process list with search, sort, Kill, and Trim Chrome RAM.
- `ZabbixWidget`: Active problem count/top alerts + Fullscreen full problem list, dismiss/restore, refresh, server config form & test.
- `OttWidget`: Channel/incident summary + Fullscreen full incident list, dismiss/restore, refresh, config & test.
- `PingWidget`: Target latencies + Fullscreen multi-target latency chart, add/start/stop/remove target.
- `GmailWidget`: Unread count & latest subjects + Fullscreen inbox list, dismiss/restore, refresh, IMAP/credentials config.
- `TendederoWidget`: Recent capture thumbnails + Fullscreen full gallery, copy, delete, clear all, send to Bolsa.
- `BolsaWidget`: Queue count & status + Fullscreen add files, LAN peer list & send, Cloud send/cancel/download by code, config.
- `ClockWidgetCard`: Live clock + next reminder/timer + Fullscreen reminders CRUD, countdown timer controls.
- `WifiWidget`: Connected SSID & signal + Fullscreen scan networks, connect/disconnect, Windows Wi-Fi settings.
- `RemoteWidget`: Server ON/OFF & PIN + Fullscreen toggle, regenerate PIN, connection URL.

**Step 3: Verify build & lint**

Run: `npm run build; npm run lint`
Expected: Build succeeds; no new lint errors.

**Step 4: Commit**

```bash
git add src/components/dashboard/widgets/
git commit -m "feat(dashboard): implement compact and fullscreen views for all 11 modules"
```

---

### Task 6: Entry Points in `FloatingTopBar.jsx` & `App.jsx` + Final Verification

**Files:**
- Modify: `src/components/FloatingTopBar.jsx`
- Modify: `src/App.jsx`

**Step 1: Add Dashboard launch button**

- Add a Monitor/LayoutDashboard icon button in `FloatingTopBar.jsx` calling `window.electronAPI?.openDashboard?.()`.
- Add a **"Abrir Dashboard (Monitor 2)"** button in `App.jsx` header/topbar controls.

**Step 2: Run full test suite & production build**

Run: `npm test; npm run build`
Expected: All tests in `tests/*.test.js` pass and `vite build` succeeds cleanly.

**Step 3: Commit**

```bash
git add src/components/FloatingTopBar.jsx src/App.jsx
git commit -m "feat(dashboard): add launch buttons in floating top bar and main window"
```
