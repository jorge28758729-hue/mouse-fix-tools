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
  const res = { x, y, width, height, isMaximized: Boolean(bounds.isMaximized) };
  if (bounds.v !== undefined) res.v = Number(bounds.v);
  return res;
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
