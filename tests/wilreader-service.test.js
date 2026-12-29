const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {
  DEFAULT_WILREADER_URL,
  normalizeWilreaderUrl,
  evaluateWilreaderAlarms,
  createWilreaderService,
} = require('../lib/wilreader-service');

test('normalizeWilreaderUrl normalizes host, port, and trailing slashes', () => {
  assert.equal(normalizeWilreaderUrl('172.20.2.23:5000'), 'http://172.20.2.23:5000');
  assert.equal(normalizeWilreaderUrl('http://172.20.2.23:5000/'), 'http://172.20.2.23:5000');
  assert.equal(normalizeWilreaderUrl('https://172.20.2.23:5000/api/streams'), 'https://172.20.2.23:5000');
  assert.equal(normalizeWilreaderUrl(''), '');
  assert.ok(DEFAULT_WILREADER_URL.includes('172.20.2.23:5000'));
});

test('evaluateWilreaderAlarms detects no_bitrate, cc_errors, black_screen, frozen, silent, and skips paused/disabled', () => {
  const streams = [
    { id: 1, name: '001 / TN', status: 'running', alarms_enabled: true, alarm_triggers: { no_bitrate: true, cc_errors: true, black_screen: true, frozen_video: true, silent_audio: true } },
    { id: 2, name: '002 / C5N', status: 'running', alarms_enabled: true, alarm_triggers: { black_screen: true } },
    { id: 3, name: '003 / TELEFE', status: 'running', alarms_enabled: true, alarm_triggers: { cc_errors: true, frozen_video: true, silent_audio: true } },
    { id: 4, name: '004 / PAUSED', status: 'paused', alarms_enabled: true },
    { id: 5, name: '005 / MUTED', status: 'running', alarms_enabled: false },
  ];

  const statuses = {
    '1': { bitrate: 0, cc_errors_delta: 0, video_health: 'TIMEOUT', audio_health: 'TIMEOUT' },
    '2': { bitrate: 3500, cc_errors_delta: 0, video_health: 'BLACK_SCREEN', audio_health: 'OK' },
    '3': { bitrate: 4200, cc_errors_delta: 25, video_health: 'CONGELADO', audio_health: 'SILENT' },
    '4': { bitrate: 0, cc_errors_delta: 99, video_health: 'BLACK_SCREEN', audio_health: 'SILENT' },
    '5': { bitrate: 0, cc_errors_delta: 99, video_health: 'BLACK_SCREEN', audio_health: 'SILENT' },
  };

  const alarms = evaluateWilreaderAlarms(streams, statuses, 10);
  assert.equal(alarms.length, 3);

  assert.equal(alarms[0].streamId, 1);
  assert.equal(alarms[0].severity, 'critical');
  assert.ok(alarms[0].reasons.includes('Sin Bitrate'));

  assert.equal(alarms[1].streamId, 2);
  assert.equal(alarms[1].severity, 'critical');
  assert.ok(alarms[1].reasons.includes('Video: PANTALLA NEGRA'));

  assert.equal(alarms[2].streamId, 3);
  assert.ok(alarms[2].reasons.includes('Errores de Continuidad (25)'));
  assert.ok(alarms[2].reasons.includes('Video: CONGELADO'));
  assert.ok(alarms[2].reasons.includes('Audio: SILENCIOSO'));
});

test('createWilreaderService authenticates with Flask login, polls alarms, and supports dismiss/restore and toggleStreamAlarms', async () => {
  let authed = false;
  let toggledId = null;

  const server = http.createServer((req, res) => {
    if (req.url === '/login' && req.method === 'POST') {
      authed = true;
      res.writeHead(302, {
        Location: '/',
        'Set-Cookie': 'session=mock-session-123; Path=/; HttpOnly',
      });
      res.end();
      return;
    }

    const cookie = req.headers.cookie || '';
    if (!authed || !cookie.includes('session=mock-session-123')) {
      res.writeHead(302, { Location: '/login?next=' + encodeURIComponent(req.url) });
      res.end('Redirecting');
      return;
    }

    if (req.url === '/api/streams') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([
        { id: 10, name: '010 / HBO', status: 'running', alarms_enabled: true, ird_ip: '10.0.0.10' },
        { id: 11, name: '011 / ESPN', status: 'running', alarms_enabled: true, ird_ip: '10.0.0.11' },
      ]));
      return;
    }

    if (req.url === '/api/streams_status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        '10': { bitrate: 0, cc_errors_delta: 0, video_health: 'OK', audio_health: 'OK' },
        '11': { bitrate: 5100, cc_errors_delta: 0, video_health: 'OK', audio_health: 'OK' },
      }));
      return;
    }

    if (req.url === '/api/settings/alarm_globals') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ global_cc_threshold: 10 }));
      return;
    }

    if (req.url.startsWith('/api/alarms/history')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([
        { id: 1, stream_id: 10, stream_name: '010 / HBO', reason: 'Sin Bitrate', timestamp_start: '2026-12-29T15:00:00Z', timestamp_end: null },
      ]));
      return;
    }

    if (req.url === '/api/stream/10/toggle_alarms' && req.method === 'POST') {
      toggledId = 10;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, new_status: false }));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const svc = createWilreaderService();
    svc.configure({
      enabled: true,
      url: baseUrl,
      username: 'admin',
      password: 'secret',
    });

    const state = await svc.refresh();
    assert.equal(state.connected, true);
    assert.equal(state.totalStreams, 2);
    assert.equal(state.totalProblems, 1);
    assert.equal(state.alarms[0].streamName, '010 / HBO');

    const dismissed = svc.dismissAlarm(state.alarms[0].alarmKey);
    assert.equal(dismissed.totalProblems, 0);
    assert.equal(dismissed.dismissedCount, 1);

    const restored = svc.restoreDismissed();
    assert.equal(restored.totalProblems, 1);
    assert.equal(restored.dismissedCount, 0);

    const hist = await svc.fetchHistory('hour');
    assert.equal(hist.length, 1);
    assert.equal(hist[0].stream_name, '010 / HBO');

    const toggleRes = await svc.toggleStreamAlarms(10);
    assert.equal(toggledId, 10);
    assert.equal(toggleRes.success, true);
  } finally {
    server.close();
  }
});
