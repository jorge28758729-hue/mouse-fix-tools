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
