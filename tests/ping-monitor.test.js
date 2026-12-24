const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizePingTarget, isValidPingTarget, parseWindowsPingOutput, createPingMonitor } = require('../lib/ping-monitor');

test('isValidPingTarget accepts valid IPs and hostnames and rejects shell metacharacters', () => {
  assert.equal(normalizePingTarget('https://www.google.com/search'), 'www.google.com');
  assert.equal(isValidPingTarget('8.8.8.8'), true);
  assert.equal(isValidPingTarget('www.google.com'), true);
  assert.equal(isValidPingTarget('https://www.google.com/'), true);
  assert.equal(isValidPingTarget('192.168.1.1'), true);
  assert.equal(isValidPingTarget('8.8.8.8 & calc'), false);
  assert.equal(isValidPingTarget(''), false);
});

test('parseWindowsPingOutput parses Spanish and English ping.exe replies and timeouts', () => {
  const esOk = 'Respuesta desde 8.8.8.8: bytes=32 tiempo=14ms TTL=117';
  assert.deepEqual(parseWindowsPingOutput(esOk), { ok: true, ms: 14 });

  const enLess1 = 'Reply from 127.0.0.1: bytes=32 time<1ms TTL=128';
  assert.deepEqual(parseWindowsPingOutput(enLess1), { ok: true, ms: 1 });

  const timeout = 'Tiempo de espera agotado para esta solicitud.';
  assert.deepEqual(parseWindowsPingOutput(timeout), { ok: false, ms: null });
});

test('createPingMonitor computes min, max, avg, jitter, lossPct, and history', () => {
  const mon = createPingMonitor();
  mon.recordSample({ ok: true, ms: 10 }, 1000);
  mon.recordSample({ ok: true, ms: 20 }, 2000);
  mon.recordSample({ ok: false, ms: null }, 3000);
  mon.recordSample({ ok: true, ms: 30 }, 4000);

  const s = mon.getState();
  assert.equal(s.sent, 4);
  assert.equal(s.received, 3);
  assert.equal(s.lost, 1);
  assert.equal(s.lossPct, 25);
  assert.equal(s.minMs, 10);
  assert.equal(s.maxMs, 30);
  assert.equal(s.avgMs, 20);
  assert.equal(s.jitterMs, 10);
  assert.equal(s.lastMs, 30);
  assert.equal(s.history.length, 4);
});
