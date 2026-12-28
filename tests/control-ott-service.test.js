const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
  DEFAULT_CONTROL_OTT_URL,
  normalizeControlOttUrl,
  extractActiveFailures,
  createControlOttService,
} = require('../lib/control-ott-service');

function startMockOttServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      handler(req, res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('normalizeControlOttUrl normalizes base URLs and /api/channels endpoints', () => {
  assert.equal(
    normalizeControlOttUrl('https://10.100.22.124:8080/'),
    'https://10.100.22.124:8080/api/channels'
  );
  assert.equal(
    normalizeControlOttUrl('https://10.100.22.124:8080'),
    'https://10.100.22.124:8080/api/channels'
  );
  assert.equal(
    normalizeControlOttUrl('https://10.100.22.124:8080/api/channels'),
    'https://10.100.22.124:8080/api/channels'
  );
  assert.equal(normalizeControlOttUrl('10.100.22.124:8080'), 'https://10.100.22.124:8080/api/channels');
  assert.equal(normalizeControlOttUrl(''), '');
  assert.ok(DEFAULT_CONTROL_OTT_URL.includes('10.100.22.124:8080'));
});

test('extractActiveFailures filters out OK, PENDING, CHECKING, ENFOCANDO', () => {
  const failures = extractActiveFailures([
    { name: '002 / NEXTV', status: 'OK', last_check: 1700000000 },
    { name: '003 / PEND', status: 'PENDING', last_check: 1700000000 },
    { name: '004 / CHK', status: 'CHECKING', last_check: 1700000000 },
    { name: '005 / FOC', status: 'ENFOCANDO', last_check: 1700000000 },
    { name: '352 / EUROCHANNEL', status: 'PANTALLA_NEGRA', last_check: 1700000100, url: 'https://vivo.playme.com.ar' },
    { name: '400 / CINE', status: 'SIN_AUDIO', last_check: 1700000200 },
  ]);

  assert.equal(failures.length, 2);
  assert.deepEqual(failures[0], {
    incidentKey: '352 / EUROCHANNEL::PANTALLA_NEGRA',
    name: '352 / EUROCHANNEL',
    status: 'PANTALLA_NEGRA',
    lastCheck: 1700000100,
    url: 'https://vivo.playme.com.ar',
  });
  assert.equal(failures[1].incidentKey, '400 / CINE::SIN_AUDIO');
});

test('createControlOttService polls /api/channels and supports temporary dismiss and restore', async (t) => {
  let channels = [
    { name: '002 / NEXTV', status: 'OK', last_check: 1700000000 },
    { name: '352 / EUROCHANNEL', status: 'PANTALLA_NEGRA', last_check: 1700000100 },
    { name: '400 / CINE', status: 'SIN_AUDIO', last_check: 1700000200 },
  ];

  const mock = await startMockOttServer((req, res) => {
    if (req.url === '/api/channels') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ channels }));
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  t.after(() => mock.close());

  const updates = [];
  const svc = createControlOttService({ onUpdate: (s) => updates.push(s) });
  svc.configure({ enabled: true, url: mock.baseUrl, allowInsecureTls: true, pollIntervalSec: 15 });

  let state = await svc.refresh();
  assert.equal(updates.length, 1);
  assert.equal(state.connected, true);
  assert.equal(state.totalChannels, 3);
  assert.equal(state.totalProblems, 2);
  assert.equal(state.dismissedCount, 0);
  assert.equal(state.hasAlert, true);

  state = svc.dismissProblem('352 / EUROCHANNEL::PANTALLA_NEGRA');
  assert.equal(state.totalProblems, 1);
  assert.equal(state.dismissedCount, 1);
  assert.equal(state.hasAlert, true);
  assert.equal(state.failures[0].name, '400 / CINE');

  state = svc.dismissProblem('400 / CINE::SIN_AUDIO');
  assert.equal(state.totalProblems, 0);
  assert.equal(state.dismissedCount, 2);
  assert.equal(state.hasAlert, false);

  state = svc.restoreDismissed();
  assert.equal(state.totalProblems, 2);
  assert.equal(state.dismissedCount, 0);
  assert.equal(state.hasAlert, true);

  // Dismiss one, resolve it, then fail again -> auto-clears and re-alerts
  svc.dismissProblem('352 / EUROCHANNEL::PANTALLA_NEGRA');
  channels = [
    { name: '002 / NEXTV', status: 'OK', last_check: 1700000000 },
    { name: '352 / EUROCHANNEL', status: 'OK', last_check: 1700000300 },
    { name: '400 / CINE', status: 'SIN_AUDIO', last_check: 1700000200 },
  ];
  state = await svc.refresh();
  assert.equal(state.dismissedCount, 0);
  assert.equal(state.totalProblems, 1);

  channels = [
    { name: '002 / NEXTV', status: 'OK', last_check: 1700000000 },
    { name: '352 / EUROCHANNEL', status: 'PANTALLA_NEGRA', last_check: 1700000400 },
    { name: '400 / CINE', status: 'SIN_AUDIO', last_check: 1700000200 },
  ];
  state = await svc.refresh();
  assert.equal(state.totalProblems, 2);
  assert.equal(state.dismissedCount, 0);
});
